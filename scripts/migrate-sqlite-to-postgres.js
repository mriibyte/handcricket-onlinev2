// One-time import of a local legacy data/arena.db into DATABASE_URL.
const Database = require("better-sqlite3");
const { Pool } = require("pg");
const db = require("../db");
const path = require("path");

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL first.");
  const sqlitePath = process.env.SQLITE_PATH || path.join(__dirname, "..", "data", "arena.db");
  const source = new Database(sqlitePath, { readonly: true });
  await db.init();
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false },
  });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const tables = [
      ["users", ["id","username","name","pass_hash","created_at"]],
      ["sessions", ["token","user_id","created_at"]],
      ["stats", ["user_id","played","wins","losses","ties","runs","best"]],
      ["matches", ["id","user_id","opponent","vs_bot","difficulty","you_runs","opp_runs","outcome","margin","margin_type","played_at"]],
      ["friendships", ["id","user_low_id","user_high_id","requested_by","status","created_at","updated_at"]],
      ["challenges", ["id","challenger_id","challenged_id","room_code","team_id","mode","settings_json","status","created_at","expires_at","responded_at"]],
    ];
    for (const [table, columns] of tables) {
      const rows = source.prepare("SELECT * FROM " + table).all();
      for (const row of rows) {
        const values = columns.map((column) => {
          if (table === "matches" && column === "vs_bot") return !!row[column];
          return row[column] ?? null;
        });
        const placeholders = columns.map((_,i) => "$" + (i+1)).join(",");
        await client.query(
          "INSERT INTO " + table + " (" + columns.join(",") + ") VALUES (" + placeholders + ") ON CONFLICT DO NOTHING",
          values
        );
      }
      console.log("Imported " + rows.length + " " + table);
    }
    for (const table of ["users","matches","friendships"]) {
      const idColumn = table === "users" ? "id" : "id";
      await client.query(
        "SELECT setval(pg_get_serial_sequence('" + table + "','" + idColumn + "'), COALESCE((SELECT MAX(" + idColumn + ") FROM " + table + "),1), true)"
      );
    }
    await client.query("COMMIT");
    console.log("SQLite import complete.");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
    source.close();
    await db.close();
  }
}
main().catch((error) => { console.error(error); process.exit(1); });
