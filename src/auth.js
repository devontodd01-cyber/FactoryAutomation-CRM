// Minimal Supabase Auth (email + password) for Axis CRM.
// Keeps the session in localStorage and refreshes the access token before it expires.
import React, { useEffect, useState } from "react";

const SUPABASE_URL = "https://untsjmmqtfasejkwjnlf.supabase.co";
const ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVudHNqbW1xdGZhc2Vqa3dqbmxmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzM3OTc3NDksImV4cCI6MjA4OTM3Mzc0OX0.dqBbwFHC1tsPEtl9KD_qNUvhGW0H33NFj19h6MFeqAo";
const KEY = "axis-fa-session";

let session = null;
try { session = JSON.parse(localStorage.getItem(KEY) || "null"); } catch { session = null; }

const listeners = new Set();
function save(s) {
  session = s;
  try { s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY); } catch {}
  listeners.forEach((fn) => fn(s));
}

// Token used on every database / API call.
export function authToken() {
  return session?.access_token || ANON;
}

async function tokenRequest(grant, body) {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=${grant}`, {
    method: "POST",
    headers: { apikey: ANON, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error_description || j.msg || j.message || `Sign-in failed (${r.status})`);
  return { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Math.floor(Date.now() / 1000) + (j.expires_in || 3600), email: j.user?.email };
}

export async function signIn(email, password) {
  save(await tokenRequest("password", { email, password }));
}

export function signOut() {
  const t = session?.access_token;
  save(null);
  if (t) fetch(`${SUPABASE_URL}/auth/v1/logout`, { method: "POST", headers: { apikey: ANON, Authorization: `Bearer ${t}` } }).catch(() => {});
}

export async function changePassword(password) {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    method: "PUT",
    headers: { apikey: ANON, Authorization: `Bearer ${authToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.msg || j.message || "Could not change password"); }
}

let refreshing = null;
async function refresh() {
  if (!session?.refresh_token) return;
  if (!refreshing) {
    refreshing = tokenRequest("refresh_token", { refresh_token: session.refresh_token })
      .then((s) => save({ ...s, email: s.email || session?.email }))
      .catch(() => save(null))
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}

// Refresh when the token is within 5 minutes of expiry; check every minute and when the tab regains focus.
async function keepFresh() {
  if (session && session.expires_at - Date.now() / 1000 < 300) await refresh();
}
setInterval(keepFresh, 60 * 1000);
if (typeof window !== "undefined") {
  window.addEventListener("focus", keepFresh);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) keepFresh(); });
}

function useSession() {
  const [s, setS] = useState(session);
  useEffect(() => { listeners.add(setS); keepFresh(); return () => listeners.delete(setS); }, []);
  return s;
}

const box = { minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#0f1724", fontFamily: "system-ui, sans-serif", padding: 16 };
const card = { width: "100%", maxWidth: 360, background: "#162032", border: "1px solid #24324a", borderRadius: 10, padding: 24, color: "#e6edf7" };
const input = { width: "100%", boxSizing: "border-box", padding: "10px 12px", marginTop: 6, marginBottom: 14, borderRadius: 6, border: "1px solid #2c3d5a", background: "#0f1724", color: "#e6edf7", fontSize: 16 };
const btn = { width: "100%", padding: "10px 12px", borderRadius: 6, border: 0, background: "#3fb6a8", color: "#0f1724", fontWeight: 600, fontSize: 15, cursor: "pointer" };

function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr("");
    try { await signIn(email.trim(), password); } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <div style={box}>
      <form onSubmit={submit} style={card}>
        <div style={{ fontFamily: "monospace", letterSpacing: "0.2em", fontSize: 13, marginBottom: 18 }}>AXIS <span style={{ color: "#8aa0bd" }}>CRM</span></div>
        <div style={{ fontSize: 18, fontWeight: 600, marginBottom: 16 }}>Sign in</div>
        <label style={{ fontSize: 12, color: "#8aa0bd" }}>Email</label>
        <input style={input} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <label style={{ fontSize: 12, color: "#8aa0bd" }}>Password</label>
        <input style={input} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        {err && <div style={{ color: "#ff8a8a", fontSize: 13, marginBottom: 12 }}>{err}</div>}
        <button style={btn} disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
    </div>
  );
}

// Wraps the app: shows the login screen until there is a session.
async function isTeamMember() {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/fa_team_members?select=id&limit=1`, {
    headers: { apikey: ANON, Authorization: `Bearer ${authToken()}` },
  });
  if (!r.ok) return false;
  const rows = await r.json().catch(() => []);
  return rows.length > 0;
}

function NoAccess({ email }) {
  return (
    <div style={box}>
      <div style={card}>
        <div style={{ fontFamily: "monospace", letterSpacing: "0.2em", fontSize: 13, marginBottom: 18 }}>AXIS <span style={{ color: "#8aa0bd" }}>CRM</span></div>
        <div style={{ fontSize: 18, fontWeight: 600, marginBottom: 10 }}>No access</div>
        <div style={{ fontSize: 14, color: "#8aa0bd", marginBottom: 18 }}>{email} doesn't have access to the Factory Automation CRM. Ask Devon if you need it.</div>
        <button style={btn} onClick={signOut}>Sign out</button>
      </div>
    </div>
  );
}

// Wraps the app: login screen until signed in, then checks FA team membership.
export function AuthGate({ children }) {
  const s = useSession();
  const [member, setMember] = useState(null);
  useEffect(() => {
    if (!s) { setMember(null); return; }
    let live = true;
    isTeamMember().then((ok) => live && setMember(ok)).catch(() => live && setMember(false));
    return () => { live = false; };
  }, [s?.access_token ? s.email : null]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s) return <Login />;
  if (member === null) return <div style={box} />;
  if (!member) return <NoAccess email={s.email} />;
  return children;
}

export function currentEmail() { return session?.email || ""; }

// Top-bar account button: shows who is signed in, change password, sign out.
export function AccountButton() {
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault(); setMsg("");
    if (pw.length < 8) return setMsg("Use at least 8 characters.");
    if (pw !== pw2) return setMsg("Passwords don't match.");
    setBusy(true);
    try { await changePassword(pw); setMsg("✓ Password changed."); setPw(""); setPw2(""); }
    catch (x) { setMsg(x.message); } finally { setBusy(false); }
  };
  const overlay = { position: "fixed", inset: 0, background: "rgba(0,0,0,.55)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 };
  return (
    <>
      <button onClick={() => { setOpen(true); setMsg(""); }} title="Account" style={{ background: "none", border: "1px solid rgba(0,200,255,0.3)", borderRadius: 6, color: "var(--ac)", fontSize: 16, width: 38, height: 36, cursor: "pointer" }}>👤</button>
      {open && (
        <div style={overlay} onClick={() => setOpen(false)}>
          <form onClick={(e) => e.stopPropagation()} onSubmit={save} style={card}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <div style={{ fontSize: 16, fontWeight: 600 }}>Account</div>
              <button type="button" onClick={() => setOpen(false)} style={{ background: "none", border: 0, color: "#8aa0bd", fontSize: 18, cursor: "pointer" }}>✕</button>
            </div>
            <div style={{ fontSize: 13, color: "#8aa0bd", marginBottom: 16 }}>Signed in as {currentEmail()}</div>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Change password</div>
            <label style={{ fontSize: 12, color: "#8aa0bd" }}>New password</label>
            <input style={input} type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
            <label style={{ fontSize: 12, color: "#8aa0bd" }}>Repeat new password</label>
            <input style={input} type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
            {msg && <div style={{ fontSize: 13, marginBottom: 12, color: msg.startsWith("✓") ? "#6ee7b7" : "#ff8a8a" }}>{msg}</div>}
            <button style={btn} disabled={busy}>{busy ? "Saving…" : "Save new password"}</button>
            <button type="button" onClick={signOut} style={{ ...btn, marginTop: 10, background: "transparent", color: "#ff8a8a", border: "1px solid rgba(255,138,138,.4)" }}>Sign out</button>
          </form>
        </div>
      )}
    </>
  );
}
