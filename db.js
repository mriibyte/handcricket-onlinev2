// PostgreSQL persistence for Hand Cricket Arena.
// DATABASE_URL must point to a managed PostgreSQL database (Neon, Render, etc.).
const { Pool } = require("pg");
const crypto = require("crypto");

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && !/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL)
    ? { rejectUnauthorized: false }
    : false,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

async function init() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGSERIAL PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      pass_hash TEXT,
      google_sub TEXT UNIQUE,
      email TEXT,
      avatar_url TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS stats (
      user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      played INTEGER NOT NULL DEFAULT 0,
      wins INTEGER NOT NULL DEFAULT 0,
      losses INTEGER NOT NULL DEFAULT 0,
      ties INTEGER NOT NULL DEFAULT 0,
      runs INTEGER NOT NULL DEFAULT 0,
      best INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS matches (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      opponent TEXT NOT NULL,
      vs_bot BOOLEAN NOT NULL DEFAULT FALSE,
      difficulty TEXT,
      you_runs INTEGER NOT NULL,
      opp_runs INTEGER NOT NULL,
      outcome TEXT NOT NULL CHECK (outcome IN ('win','loss','tie')),
      margin INTEGER,
      margin_type TEXT,
      played_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_matches_user ON matches(user_id, id DESC);
    CREATE TABLE IF NOT EXISTS friendships (
      id BIGSERIAL PRIMARY KEY,
      user_low_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_high_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      requested_by BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(user_low_id, user_high_id)
    );
    CREATE INDEX IF NOT EXISTS idx_friendships_users ON friendships(user_low_id, user_high_id, status);
    CREATE TABLE IF NOT EXISTS challenges (
      id TEXT PRIMARY KEY,
      challenger_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      challenged_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      room_code TEXT NOT NULL,
      team_id TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'team',
      settings_json TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL,
      responded_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS idx_challenges_recipient ON challenges(challenged_id, status, created_at DESC);
  `);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}
function verifyPassword(password, stored) {
  try {
    const [salt, hash] = String(stored || "").split(":");
    if (!salt || !hash) return false;
    return crypto.timingSafeEqual(Buffer.from(hash, "hex"), crypto.scryptSync(password, salt, 64));
  } catch { return false; }
}
function newToken() { return crypto.randomBytes(32).toString("hex"); }
function normalizeUsername(raw) { return String(raw || "").trim().toLowerCase(); }
function publicUser(row) {
  return row ? {
    id: Number(row.id), username: row.username, name: row.name,
    email: row.email || null, avatarUrl: row.avatar_url || null,
  } : null;
}
async function createSession(userId) {
  const token = newToken();
  await pool.query("INSERT INTO sessions(token,user_id) VALUES($1,$2)", [token, userId]);
  return token;
}

async function signup({ username, name, password }) {
  username = normalizeUsername(username);
  name = String(name || "").trim().slice(0, 20) || username;
  if (!/^[a-z0-9_]{3,16}$/.test(username)) return { ok:false, error:"Username must be 3–16 chars: letters, numbers, underscore." };
  if (String(password || "").length < 4) return { ok:false, error:"Password must be at least 4 characters." };
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const inserted = await client.query(
      "INSERT INTO users(username,name,pass_hash) VALUES($1,$2,$3) RETURNING id,username,name,email,avatar_url",
      [username,name,hashPassword(password)]
    );
    const user = publicUser(inserted.rows[0]);
    await client.query("INSERT INTO stats(user_id) VALUES($1)", [user.id]);
    const token = newToken();
    await client.query("INSERT INTO sessions(token,user_id) VALUES($1,$2)", [token,user.id]);
    await client.query("COMMIT");
    return { ok:true, token, user };
  } catch (e) {
    await client.query("ROLLBACK");
    if (e.code === "23505") return { ok:false, error:"That username is taken." };
    throw e;
  } finally { client.release(); }
}

async function login({ username, password }) {
  const r = await pool.query("SELECT * FROM users WHERE username=$1", [normalizeUsername(username)]);
  const row = r.rows[0];
  if (!row || !row.pass_hash || !verifyPassword(password, row.pass_hash)) return { ok:false, error:"Wrong username or password." };
  const token = await createSession(row.id);
  return { ok:true, token, user:publicUser(row) };
}

async function googleLogin({ sub, email, name, picture, username }) {
  const existing = await pool.query("SELECT * FROM users WHERE google_sub=$1", [sub]);
  if (existing.rows[0]) {
    const token = await createSession(existing.rows[0].id);
    return { ok:true, token, user:publicUser(existing.rows[0]), isNew:false };
  }

  // Never silently create a second account when this verified email already
  // belongs to a password account. Ask the user to authenticate and link it.
  if (email) {
    const byEmail = await pool.query("SELECT id FROM users WHERE lower(email)=lower($1)", [email]);
    if (byEmail.rows[0]) {
      return { ok:false, needsAccountLink:true, error:"An account with this email already exists. Sign in with its password to link Google." };
    }
  }

  const normalized = normalizeUsername(username);
  if (!/^[a-z0-9_]{3,16}$/.test(normalized)) {
    return { ok:false, needsUsername:true, suggestedUsername: normalizeUsername((email || "").split("@")[0]).replace(/[^a-z0-9_]/g,"").slice(0,16).slice(0,16) || "player", error:"Choose a username (3–16 letters, numbers or underscores)." };
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const conflict = await client.query("SELECT id FROM users WHERE username=$1", [normalized]);
    if (conflict.rows.length) {
      await client.query("ROLLBACK");
      return { ok:false, needsUsername:true, error:"That username is already taken. Choose another." };
    }
    const inserted = await client.query(
      "INSERT INTO users(username,name,pass_hash,google_sub,email,avatar_url) VALUES($1,$2,NULL,$3,$4,$5) RETURNING id,username,name,email,avatar_url",
      [normalized, String(name || normalized).slice(0,20), sub, email, picture || null]
    );
    const user = publicUser(inserted.rows[0]);
    await client.query("INSERT INTO stats(user_id) VALUES($1)", [user.id]);
    const token = newToken();
    await client.query("INSERT INTO sessions(token,user_id) VALUES($1,$2)", [token,user.id]);
    await client.query("COMMIT");
    return { ok:true, token, user, isNew:true };
  } catch (e) {
    await client.query("ROLLBACK");
    if (e.code === "23505") return { ok:false, needsUsername:true, error:"That username or Google account is already registered. Sign in to the existing account." };
    throw e;
  } finally { client.release(); }
}

async function linkGoogle(userId, profile) {
  try {
    const r = await pool.query(
      "UPDATE users SET google_sub=$1,email=$2,avatar_url=$3 WHERE id=$4 AND (google_sub IS NULL OR google_sub=$1) RETURNING id,username,name,email,avatar_url",
      [profile.sub,profile.email,profile.picture || null,userId]
    );
    if (!r.rows[0]) return { ok:false,error:"This Google account is already linked to another player." };
    return { ok:true,user:publicUser(r.rows[0]) };
  } catch (error) {
    if (error.code === "23505") return { ok:false,error:"This Google account is already linked to another player." };
    throw error;
  }
}
async function userForToken(token) {
  if (!token) return null;
  const r = await pool.query(
    "SELECT u.id,u.username,u.name,u.email,u.avatar_url FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=$1",
    [String(token)]
  );
  return publicUser(r.rows[0]);
}
async function logout(token) { if (token) await pool.query("DELETE FROM sessions WHERE token=$1",[String(token)]); }

async function getStats(userId) {
  await pool.query("INSERT INTO stats(user_id) VALUES($1) ON CONFLICT(user_id) DO NOTHING",[userId]);
  const [sr,mr] = await Promise.all([
    pool.query("SELECT * FROM stats WHERE user_id=$1",[userId]),
    pool.query("SELECT outcome FROM matches WHERE user_id=$1 ORDER BY id DESC LIMIT 10",[userId])
  ]);
  const s=sr.rows[0], recent=mr.rows;
  let streakType=null, streakCount=0;
  for (const m of recent) {
    if (streakType===null) { streakType=m.outcome; streakCount=1; }
    else if (m.outcome===streakType) streakCount++;
    else break;
  }
  return {
    played:s.played,wins:s.wins,losses:s.losses,ties:s.ties,runs:s.runs,best:s.best,
    winRate:s.played?Math.round(s.wins/s.played*100):0,
    streak:streakType?`${streakType[0].toUpperCase()}${streakCount}`:"—",
    last10Wins:recent.filter(m=>m.outcome==="win").length
  };
}
async function getMatches(userId, limit=25) {
  const r=await pool.query(
    "SELECT id,opponent,vs_bot,difficulty,you_runs,opp_runs,outcome,margin,margin_type,played_at FROM matches WHERE user_id=$1 ORDER BY id DESC LIMIT $2",
    [userId,Math.max(1,Math.min(100,Number(limit)||25))]
  );
  return r.rows.map(m=>({
    id:Number(m.id),opponent:m.opponent,vsBot:m.vs_bot,difficulty:m.difficulty,
    youRuns:m.you_runs,oppRuns:m.opp_runs,outcome:m.outcome,margin:m.margin,
    marginType:m.margin_type,playedAt:m.played_at
  }));
}
function pairFor(a,b) { return {low:Math.min(Number(a),Number(b)),high:Math.max(Number(a),Number(b))}; }
async function searchUsers(userId, query) {
  const q=String(query||"").trim().toLowerCase();
  if(q.length<2)return [];
  const r=await pool.query(
    "SELECT id,username,name FROM users WHERE id<>$1 AND (username LIKE $2 OR lower(name) LIKE $2) ORDER BY username LIMIT 20",
    [userId,`%${q}%`]
  );
  return r.rows.map(u=>({id:Number(u.id),username:u.username,name:u.name}));
}
async function friendshipStatus(a,b) {
  const {low,high}=pairFor(a,b);
  const r=await pool.query("SELECT status,requested_by FROM friendships WHERE user_low_id=$1 AND user_high_id=$2",[low,high]);
  return r.rows[0]?{status:r.rows[0].status,requestedBy:Number(r.rows[0].requested_by)}:null;
}
async function getFriends(userId) {
  const r=await pool.query(`
    SELECT u.id,u.username,u.name,f.id AS friendship_id,f.status,f.requested_by
    FROM friendships f JOIN users u ON u.id=CASE WHEN f.user_low_id=$1 THEN f.user_high_id ELSE f.user_low_id END
    WHERE f.user_low_id=$1 OR f.user_high_id=$1 ORDER BY u.name
  `,[userId]);
  return r.rows.map(x=>({id:Number(x.id),friendshipId:Number(x.friendship_id),username:x.username,name:x.name,status:x.status,requestedBy:Number(x.requested_by)}));
}
async function sendFriendRequest(userId,otherId) {
  otherId=Number(otherId);
  if(!otherId||otherId===Number(userId))return {ok:false,error:"User not found."};
  const target=await pool.query("SELECT id FROM users WHERE id=$1",[otherId]);
  if(!target.rows.length)return {ok:false,error:"User not found."};
  const {low,high}=pairFor(userId,otherId);
  const existing=await pool.query("SELECT * FROM friendships WHERE user_low_id=$1 AND user_high_id=$2",[low,high]);
  if(existing.rows[0]){
    const f=existing.rows[0];
    if(f.status==="pending"&&Number(f.requested_by)!==Number(userId)){
      await pool.query("UPDATE friendships SET status='accepted',updated_at=NOW() WHERE id=$1",[f.id]);
      return {ok:true,status:"accepted"};
    }
    return {ok:false,error:f.status==="accepted"?"Already friends.":"Request already sent."};
  }
  await pool.query("INSERT INTO friendships(user_low_id,user_high_id,requested_by,status) VALUES($1,$2,$3,'pending')",[low,high,userId]);
  return {ok:true,status:"pending"};
}
async function respondFriendRequest(userId,friendshipId,accept) {
  const r=await pool.query("SELECT * FROM friendships WHERE id=$1",[friendshipId]);
  const f=r.rows[0];
  if(!f||f.status!=="pending"||(Number(f.user_low_id)!==Number(userId)&&Number(f.user_high_id)!==Number(userId)))return {ok:false,error:"Request not found."};
  if(accept)await pool.query("UPDATE friendships SET status='accepted',updated_at=NOW() WHERE id=$1",[f.id]);
  else await pool.query("DELETE FROM friendships WHERE id=$1",[f.id]);
  return {ok:true};
}
async function removeFriend(userId,otherId) {
  const {low,high}=pairFor(userId,otherId);
  await pool.query("DELETE FROM friendships WHERE user_low_id=$1 AND user_high_id=$2",[low,high]);
  return {ok:true};
}
async function createChallenge({id,challengerId,challengedId,roomCode,teamId="B",settings={}}) {
  const status=await friendshipStatus(challengerId,challengedId);
  if(!status||status.status!=="accepted")return {ok:false,error:"You can only challenge accepted friends."};
  const challengeId=String(id||newToken());
  await pool.query(
    "INSERT INTO challenges(id,challenger_id,challenged_id,room_code,team_id,settings_json,expires_at) VALUES($1,$2,$3,$4,$5,$6,NOW()+INTERVAL '30 minutes')",
    [challengeId,challengerId,challengedId,String(roomCode),teamId,JSON.stringify(settings||{})]
  );
  return {ok:true,id:challengeId};
}
async function getChallenges(userId) {
  const r=await pool.query(`
    SELECT c.*,cu.username AS challenger_username,cu.name AS challenger_name,
      tu.username AS challenged_username,tu.name AS challenged_name
    FROM challenges c JOIN users cu ON cu.id=c.challenger_id JOIN users tu ON tu.id=c.challenged_id
    WHERE (c.challenger_id=$1 OR c.challenged_id=$1) AND c.status='pending' AND c.expires_at>NOW()
    ORDER BY c.created_at DESC
  `,[userId]);
  return r.rows.map(x=>({
    id:x.id,roomCode:x.room_code,teamId:x.team_id,mode:x.mode,status:x.status,
    settings:JSON.parse(x.settings_json||"{}"),expiresAt:x.expires_at,
    challenger:{id:Number(x.challenger_id),username:x.challenger_username,name:x.challenger_name},
    challenged:{id:Number(x.challenged_id),username:x.challenged_username,name:x.challenged_name},
    incoming:Number(x.challenged_id)===Number(userId)
  }));
}
async function respondChallenge(userId,challengeId,accept) {
  const r=await pool.query("UPDATE challenges SET status=$1,responded_at=NOW() WHERE id=$2 AND challenged_id=$3 AND status='pending' RETURNING room_code,team_id",
    [accept?"accepted":"declined",String(challengeId),userId]);
  if(!r.rows[0])return {ok:false,error:"Challenge not found or expired."};
  return {ok:true,accepted:!!accept,roomCode:r.rows[0].room_code,teamId:r.rows[0].team_id};
}
async function cancelChallenge(userId,challengeId) {
  await pool.query("UPDATE challenges SET status='cancelled',responded_at=NOW() WHERE id=$1 AND challenger_id=$2 AND status='pending'",[String(challengeId),userId]);
  return {ok:true};
}
async function recordResult(userId,{winner,youAreP1,youRuns,oppRuns,vsBot,opponent,difficulty,margin=null,marginType=null}) {
  const outcome=winner===null?"tie":(winner===(youAreP1?"p1":"p2")?"win":"loss");
  const runs=Math.max(0,youRuns|0);
  const client=await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("INSERT INTO stats(user_id) VALUES($1) ON CONFLICT(user_id) DO NOTHING",[userId]);
    await client.query(`
      UPDATE stats SET played=played+1,wins=wins+$2,losses=losses+$3,ties=ties+$4,
        runs=runs+$5,best=GREATEST(best,$5) WHERE user_id=$1
    `,[userId,outcome==="win"?1:0,outcome==="loss"?1:0,outcome==="tie"?1:0,runs]);
    await client.query(`
      INSERT INTO matches(user_id,opponent,vs_bot,difficulty,you_runs,opp_runs,outcome,margin,margin_type)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
    `,[userId,String(opponent||"Unknown").slice(0,40),!!vsBot,difficulty||null,runs,Math.max(0,oppRuns|0),outcome,margin===null?null:Math.max(0,margin|0),marginType||null]);
    await client.query("COMMIT");
    return {outcome,vsBot};
  } catch(e) { await client.query("ROLLBACK"); throw e; }
  finally { client.release(); }
}

async function close() { await pool.end(); }
module.exports = {
  init, close, signup, login, googleLogin, linkGoogle, userForToken, logout,
  getStats, getMatches, recordResult, searchUsers, getFriends, sendFriendRequest,
  respondFriendRequest, removeFriend, createChallenge, getChallenges,
  respondChallenge, cancelChallenge,
};
