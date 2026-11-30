// Require a signed-in Axis CRM team member (Supabase user JWT in Authorization header).
// Returns the user's email, or sends 401/403 and returns null.
const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE = process.env.SUPABASE_SERVICE_KEY;

async function requireTeamUser(req, res) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!token) { res.status(401).json({ error: 'Sign in required' }); return null; }
  const u = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SERVICE, Authorization: `Bearer ${token}` } });
  if (!u.ok) { res.status(401).json({ error: 'Session expired — sign in again' }); return null; }
  const user = await u.json();
  const m = await fetch(`${SUPABASE_URL}/rest/v1/fa_team_members?id=eq.${user.id}&select=id`, {
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` },
  });
  const rows = m.ok ? await m.json() : [];
  if (!rows.length) { res.status(403).json({ error: 'Not an Axis CRM team member' }); return null; }
  return user.email;
}

module.exports = { requireTeamUser };
