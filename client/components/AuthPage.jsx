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
    </div>
  );
}
