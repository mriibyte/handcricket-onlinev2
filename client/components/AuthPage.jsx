import React, { useEffect, useState } from "react";
import { api, setToken } from "../api.js";
import { Logo } from "./Logo.jsx";
import { IconLogin, IconShield } from "./icons.jsx";

const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID;

export default function AuthPage({ onAuthed, onGuest }) {
  const [tab, setTab] = useState("login");
  const [username, setUsername] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [googleCredential, setGoogleCredential] = useState("");
  const [googleUsername, setGoogleUsername] = useState("");
  const [needsUsername, setNeedsUsername] = useState(false);
  const [linkingGoogle, setLinkingGoogle] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (linkingGoogle) {
        const signedIn = await api("/login", { method: "POST", body: { username, password } });
        setToken(signedIn.token);
        try {
          const linked = await api("/auth/google/link", {
            method: "POST",
            body: { credential: googleCredential },
          });
          onAuthed({ token: signedIn.token, user: linked.user });
        } catch (linkError) {
          setToken(null);
          throw linkError;
        }
        return;
      }
      const path = tab === "login" ? "/login" : "/signup";
      const d = await api(path, { method: "POST", body: { username, password, name } });
      onAuthed(d);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const googleSignIn = async (credential, chosenUsername = "") => {
    setError("");
    setBusy(true);
    try {
      const d = await api("/auth/google", {
        method: "POST",
        body: { credential, username: chosenUsername },
      });
      if (d.needsUsername) {
        setGoogleCredential(credential);
        setNeedsUsername(true);
        setError(d.error || "Choose a username for your Arena profile.");
      } else if (d.needsAccountLink) {
        setGoogleCredential(credential);
        setLinkingGoogle(true);
        setTab("login");
        setError(d.error || "Sign in to your existing account to link Google.");
      } else {
        onAuthed(d);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!GOOGLE_CLIENT_ID) return undefined;

    let cancelled = false;
    const mountGoogleButton = () => {
      if (cancelled || !window.google?.accounts?.id) return;
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: (response) => googleSignIn(response.credential),
      });
      const mount = document.getElementById("google-signin-button");
      if (mount) {
        window.google.accounts.id.renderButton(mount, {
          theme: "filled_black", size: "large", shape: "rect",
          text: "continue_with", width: 300,
        });
      }
    };

    if (window.google?.accounts?.id) {
      mountGoogleButton();
      return () => { cancelled = true; };
    }

    const script = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
    script?.addEventListener("load", mountGoogleButton);
    return () => {
      cancelled = true;
      script?.removeEventListener("load", mountGoogleButton);
    };
  }, []);

  return (
    <div className="auth-wrap">
      <div className="auth-brand">
        <Logo big />
        <p className="auth-tag">One hand. Six numbers. Nerves of steel.</p>
      </div>

      <form className="card auth-card" onSubmit={submit}>
        <div id="google-signin-button" style={{ display: needsUsername || linkingGoogle ? "none" : "flex", justifyContent: "center", marginBottom: 18 }} />
        {linkingGoogle && (
          <div className="field">
            <div className="field-label">Link Google to your existing account</div>
            <p className="auth-tag">Sign in with your current Arena username and password. Your existing stats and friends will be kept.</p>
          </div>
        )}
        {needsUsername && (
          <div className="field">
            <div className="field-label">Choose your Arena username</div>
            <input
              className="input mono"
              value={googleUsername}
              onChange={(e) => setGoogleUsername(e.target.value)}
              placeholder="e.g. six_machine"
              maxLength={16}
              autoCapitalize="none"
              required
            />
            <button
              type="button"
              className="btn btn-primary btn-block"
              disabled={busy || !googleUsername.trim()}
              onClick={() => googleSignIn(googleCredential, googleUsername)}
            >
              Continue with Google
            </button>
          </div>
        )}
        <div className="field-label" style={{ textAlign: "center", marginBottom: 14 }}>
          {GOOGLE_CLIENT_ID ? "OR USE YOUR ARENA ACCOUNT" : "SIGN IN TO YOUR ARENA ACCOUNT"}
        </div>

        {!linkingGoogle && <div className="auth-tabs">
          <button type="button" className={`tab ${tab === "login" ? "is-on" : ""}`} onClick={() => { setTab("login"); setError(""); }}>
            Sign in
          </button>
          <button type="button" className={`tab ${tab === "signup" ? "is-on" : ""}`} onClick={() => { setTab("signup"); setError(""); }}>
            Create account
          </button>
        </div>}

        <div className="field">
          <div className="field-label">Username</div>
          <input className="input mono" value={username} onChange={(e) => setUsername(e.target.value)}
            placeholder="e.g. six_machine" autoComplete="username" autoCapitalize="none" maxLength={16} required />
        </div>

        {tab === "signup" && (
          <div className="field">
            <div className="field-label">Display name <span className="opt">(optional)</span></div>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Rohan" maxLength={20} />
          </div>
        )}

        <div className="field">
          <div className="field-label">Password</div>
          <input className="input mono" type="password" value={password} onChange={(e) => setPassword(e.target.value)}
            placeholder={tab === "signup" ? "4+ characters" : "••••••••"}
            autoComplete={tab === "signup" ? "new-password" : "current-password"} required />
        </div>

        {error && <div className="error shake">{error}</div>}
        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? "…" : linkingGoogle ? "Sign in & link Google" : tab === "login" ? (<>Sign in <IconLogin /></>) : (<>Create account <IconShield /></>)}
        </button>
      </form>

      <button className="guest-link" onClick={onGuest}>Skip — play as guest</button>
      <p className="auth-foot">Google sign-in or username and password. Your stats, friends and match history stay with your account.</p>

      <main className="seo-content">
        <section aria-labelledby="seo-title">
          <p className="seo-kicker">THE GULLY CLASSIC, ONLINE</p>
          <h1 id="seo-title">Play Hand Cricket Online with Friends</h1>
          <p>
            Hand Cricket Arena brings the familiar hand-cricket game to your browser.
            Create a private room and invite a friend for a real-time match, practise
            against a computer-controlled bot, or team up for a team-room match.
            No app installation is needed to play in your browser.
          </p>
        </section>

        <section aria-labelledby="seo-modes-title">
          <h2 id="seo-modes-title">Multiplayer, bot matches and team rooms</h2>
          <ul>
            <li><strong>Play with friends:</strong> create a private room and share its room code.</li>
            <li><strong>Play solo:</strong> choose a bot difficulty and take on a computer opponent.</li>
            <li><strong>Play as a team:</strong> signed-in players can create team rooms, invite friends and rotate batters and bowlers.</li>
            <li><strong>Keep your record:</strong> create an account to save career stats and browse match history.</li>
          </ul>
        </section>

        <section aria-labelledby="seo-rules-title">
          <h2 id="seo-rules-title">How to play online hand cricket</h2>
          <p>
            The toss uses an even-or-odd call and secret numbers from 1 to 10.
            During an innings, both players secretly choose a number from 1 to 6.
            If the numbers match, the batter is out. If they differ, the batter
            scores the number they selected. The innings ends when the overs are
            complete, the batting side is all out, or the chase reaches its target.
            The higher total wins.
          </p>
        </section>

        <section aria-labelledby="seo-faq-title">
          <h2 id="seo-faq-title">Hand Cricket Arena FAQ</h2>
          <h3>Can I play hand cricket online with a friend?</h3>
          <p>Yes. Create a private multiplayer room and share its room code so your friend can join.</p>
          <h3>Can I play hand cricket alone?</h3>
          <p>Yes. Choose Play vs Bot to play a singleplayer match against one of three bot difficulty levels.</p>
          <h3>Do I need an account?</h3>
          <p>No. Guest play is available. An account is needed for saved career statistics, match history, friends and team-room features.</p>
          <h3>How are runs and wickets decided?</h3>
          <p>Both sides choose from 1 to 6. Matching numbers mean a wicket; different numbers score the batter's chosen number of runs.</p>
        </section>
      </main>
    </div>
  );
}
