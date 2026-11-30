// Vercel Serverless Function (Node runtime) — lives at /api/ingest-report
//
// This is the first real piece of the "MillPulse sync agent" — the local
// script running on a machine's PC (see millpulse-sync.ps1, delivered
// alongside this file, not part of this repo) reads that machine's
// VPanel/DMS systemreport.txt off disk and POSTs the raw text here on a
// schedule (Task Scheduler, daily @ 3am). This endpoint parses it with the
// EXACT SAME parser Mill Diagnostics / Fleet's manual-paste box uses
// (ported straight from App.js — extractSystemReportBlock / splitReports /
// parseReportBody / the new-format DMS parser / parseVPanelReport) and
// upserts into `mill_reports`, the same table manual entry writes to. One
// parser, three entry paths (paste, OCR, this).
//
// It ALSO upserts into `diagnostic_reports` — the richer table Mill
// Diagnostics' "Run Diagnosis + Save" writes to. Fleet's Graph view only
// unlocks the full chart set (origin drift, magazine offset drift, raw
// P1/P2, angle-offset range) once a serial has 2+ diagnostic_reports rows
// (see FleetSerialTrendGraphs / mergeTrendPoints in App.js) — before this,
// an auto-synced machine was stuck showing only the 3 flat-column charts
// (gradient, A/B gap, base tool length) until someone manually pasted its
// reports into Mill Diagnostics. Now every auto-synced report seeds both
// tables, so the full graph builds itself with no manual step.
//
// Auth: a shared secret, NOT the Supabase service key — this endpoint is a
// public URL that unattended scripts on customer PCs call unattended, so it
// gets its own narrow, write-only credential rather than the DB master key.
// Required env vars (add in Vercel → Settings → Environment Variables):
//   SUPABASE_URL           — already set (same as the rest of AXISCRM)
//   SUPABASE_SERVICE_KEY    — already set (same as send-customer-report.js)
//   INGEST_API_KEY          — NEW. Generate any long random string and set it
//                             here AND in millpulse-sync.ps1's $API_KEY.
//
// Request:  POST /api/ingest-report
//           header  x-ingest-key: <INGEST_API_KEY>
//           body    { "rawText": "<< SYSTEM REPORT >> ... << END >>", "sourcePath": "C:\\...\\systemreport.txt" (optional, logging only),
//                     "applogText": "<applog.txt from the same folder>" (optional, 2026-09-24) }
// Response: { ok: true, results: [ { serial, model, correctionCount, action: "inserted"|"duplicate"|"error", error? } ] }

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const INGEST_API_KEY = process.env.INGEST_API_KEY;
const HEADERS = {
  apikey: SUPABASE_SERVICE_KEY,
  Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
  "Content-Type": "application/json",
};

// Automatic ("no-click") fleet notification -- see check-and-notify.js for
// the full rules. Required here (not just called over HTTP) so the daily
// 3am / on-startup sync agent run is what actually drives it, in-process,
// with nothing extra to schedule.
const { checkAndNotifySerial } = require("./check-and-notify");
const { sendPushAll, customerNameFor } = require("./_push");

// VPanel applog.txt (optional, sent by the sync agent when one sits in the
// same folder as systemreport.txt). Parsed into a compact event summary
// for Fleet's "crash / spindle overcurrent between calibrations" warnings,
// and stored raw for the 🧾 App Log pane. Never emails anyone.
const applog = require("./_applog");
const APPLOG_MAX_CHARS = 1500000; // keep the newest ~1.5 MB of text

// ── New-machine heads-up (2026-09-25) ────────────────────────────────────
// First time a serial ever reaches mill_reports through the sync agent,
// email Devon so new installs don't slip by unnoticed.
async function serialAlreadyKnown(serial) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/mill_reports?serial=eq.${encodeURIComponent(serial)}&select=serial&limit=1`, { headers: HEADERS });
  if (!r.ok) throw new Error(`mill_reports lookup failed (${r.status})`);
  const rows = await r.json().catch(() => []);
  return Array.isArray(rows) && rows.length > 0;
}

async function notifyDevonNewMachine({ serial, model, correctionCount, labName, labEmail, computerName, sourcePath, host, proto, hasApplog, assignment, servicePc }) {
  if (!process.env.RESEND_API_KEY || !process.env.DEVON_EMAIL) return;
  const machineLine = `${model ? model + " " : ""}SN ${serial}`;
  const who = servicePc ? "your service PC" : ((labName && labName.trim()) || "unnamed lab");
  const fleetUrl = host ? `${proto || "https"}://${host}/` : null;
  const text =
    `A machine synced to MillPulse for the first time.\n\n`
    + `Machine: ${model || "Unknown model"}\n`
    + `Serial #: ${serial}\n`
    + `Lab (typed at install): ${who}\n`
    + `Contact email: ${(labEmail && labEmail.trim()) || "none given"}\n`
    + `PC name: ${(computerName && computerName.trim()) || "unknown (older MillPulse agent)"}\n`
    + `Calibration #: ${correctionCount != null ? correctionCount : "—"}\n`
    + `App log: ${hasApplog ? "received" : "not found next to systemreport.txt"}\n`
    + `Report file: ${sourcePath || "—"}\n\n`
    + (assignment && assignment.action === "created"
        ? `Customer: NEW customer "${assignment.company}" was created automatically and this machine is assigned to it. Check the contact details in Customers.\n\n`
        : assignment && assignment.action === "linked"
          ? `Customer: assigned to your existing customer "${assignment.company}" (matched by lab name).\n\n`
          : `Customer: not assigned (${(assignment && (assignment.skipped || assignment.error)) || "unknown"}). Assign it in Fleet.\n\n`)
    + `It's at the top of Fleet under 🆕 NEW / NEEDS SETUP for its first week.`
    + (fleetUrl ? `\n\n${fleetUrl}` : "");
  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.FROM_EMAIL || "AXISCRM Reports <onboarding@resend.dev>",
      to: process.env.DEVON_EMAIL,
      subject: `🆕 New machine synced — ${machineLine} — ${who}`,
      text,
    }),
  });
}

// ── Service PCs (2026-09-28) ─────────────────────────────────────────────
// Devon's own PC(s) hold report copies from many customers' machines he has
// serviced, so the lab name typed on them is HIS, not the machine owner's.
// Any sync whose lab name matches SERVICE_LAB_NAMES (Vercel env var, comma
// separated, matched ignoring case/spacing/punctuation) is treated as a
// service-PC sync: the report is saved and diagnosed as usual, but
//   - no lab_name / lab_email is written (so it can't become the machine's
//     "reported as" name or its customer-notify email),
//   - no customer auto-assign,
//   - no automatic customer email.
function isServiceLabName(labName) {
  const list = String(process.env.SERVICE_LAB_NAMES || "").split(",").map((x) => normCompany(x)).filter(Boolean);
  const key = normCompany(labName);
  return !!key && list.includes(key);
}

// ── Auto-assign a customer (2026-09-27) ──────────────────────────────────
// A synced machine with no customer gets linked to one, using the lab name
// typed into MillPulse Setup: an existing customer with the same name
// (ignoring case/punctuation/spacing) is reused, otherwise a new customer
// is created. A machine that already has a customer is never touched, so a
// manual assignment in Fleet always wins.
const normCompany = (x) => String(x || "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "");

async function autoAssignCustomer(serial, labName, labEmail, computerName) {
  const name = typeof labName === "string" ? labName.trim() : "";
  if (!name) return { skipped: "no lab name entered at install" };

  const mRes = await fetch(`${SUPABASE_URL}/rest/v1/machines?serial=eq.${encodeURIComponent(serial)}&select=serial,customer_id`, { headers: HEADERS });
  if (!mRes.ok) throw new Error(`machines lookup failed (${mRes.status})`);
  const mRows = await mRes.json().catch(() => []);
  if (mRows[0] && mRows[0].customer_id != null) return { skipped: "already assigned" };

  const cRes = await fetch(`${SUPABASE_URL}/rest/v1/customers?select=id,company`, { headers: HEADERS });
  if (!cRes.ok) throw new Error(`customers lookup failed (${cRes.status})`);
  const customers = await cRes.json().catch(() => []);
  const key = normCompany(name);
  let customer = key ? customers.find((c) => normCompany(c.company) === key) : null;
  let action = "linked";

  if (!customer) {
    const email = typeof labEmail === "string" && labEmail.trim() ? labEmail.trim() : null;
    const today = new Date().toISOString().slice(0, 10);
    const ins = await fetch(`${SUPABASE_URL}/rest/v1/customers`, {
      method: "POST",
      headers: { ...HEADERS, Prefer: "return=representation" },
      body: JSON.stringify({
        company: name,
        email,
        notes: `Added automatically by MillPulse on ${today} (machine ${serial}${computerName ? `, PC ${computerName}` : ""}). Name/email as typed at install; check contact details.`,
      }),
    });
    if (!ins.ok) {
      const data = await ins.json().catch(() => null);
      throw new Error((data && (data.message || data.hint)) || `customer create failed (${ins.status})`);
    }
    const created = await ins.json().catch(() => []);
    customer = Array.isArray(created) ? created[0] : created;
    if (!customer || customer.id == null) throw new Error("customer create returned no id");
    action = "created";
  }

  // Upsert on serial: only customer_id is sent, so an existing nickname stays.
  const up = await fetch(`${SUPABASE_URL}/rest/v1/machines?on_conflict=serial`, {
    method: "POST",
    headers: { ...HEADERS, Prefer: "return=minimal,resolution=merge-duplicates" },
    body: JSON.stringify({ serial, customer_id: customer.id }),
  });
  if (!up.ok) {
    const data = await up.json().catch(() => null);
    throw new Error((data && (data.message || data.hint)) || `machine assign failed (${up.status})`);
  }
  return { action, customerId: customer.id, company: customer.company || name };
}

async function saveApplog(serial, text, anchor, sourcePath) {
  const trimmed = text.length > APPLOG_MAX_CHARS ? text.slice(text.length - APPLOG_MAX_CHARS).replace(/^[^\n]*\n/, "") : text;
  const prevRes = await fetch(`${SUPABASE_URL}/rest/v1/mill_applogs?serial=eq.${encodeURIComponent(serial)}&select=summary`, { headers: HEADERS });
  if (!prevRes.ok) throw new Error(`mill_applogs read failed (${prevRes.status}) -- has mill_applogs.sql been run?`);
  const prevRows = await prevRes.json().catch(() => []);
  const previous = prevRows[0] && prevRows[0].summary ? prevRows[0].summary : null;
  const summary = applog.buildSummary(trimmed, previous, anchor);
  const r = await fetch(`${SUPABASE_URL}/rest/v1/mill_applogs?on_conflict=serial`, {
    method: "POST",
    headers: { ...HEADERS, Prefer: "return=minimal,resolution=merge-duplicates" },
    body: JSON.stringify({ serial, raw_text: trimmed, summary, source_path: sourcePath || null, updated_at: new Date().toISOString() }),
  });
  if (!r.ok) {
    const data = await r.json().catch(() => null);
    throw new Error((data && (data.message || data.hint)) || `mill_applogs upsert failed (${r.status})`);
  }
  let toolGrip = null;
  try { toolGrip = await toolGripReview(serial, summary); }
  catch (e) { console.error(`tool grip review failed for ${serial}:`, e.message || e); toolGrip = { error: e.message || String(e) }; }
  return { events: summary.events.length, calibrations: summary.calibrations.length, toolGrip };
}

// 📏 Tool grip review (2026-11-22, Devon): note every 101E tool break and every
// tool that comes back 0.3 mm+ shorter than it was picked up (101E trips ~0.5 mm) (bur pushed up
// into the spindle). When one tool does it 3+ times in 14 days, email Devon
// once (never the customer). Deduped per machine + tool for 14 days via a
// fleet_alerts row (check_key tool_grip_<n>).
const GRIP_MIN_EVENTS = 3, GRIP_DAYS = 14;
async function toolGripReview(serial, summary) {
  const sinceTs = new Date(Date.now() - GRIP_DAYS * 864e5).toISOString().slice(0, 19).replace("T", " ");
  const by = {};
  for (const e of (summary && summary.events) || []) {
    if ((e.kind !== "tool_break" && e.kind !== "tool_slip") || e.tool == null || e.ts < sinceTs) continue;
    (by[e.tool] = by[e.tool] || []).push(e);
  }
  const hot = Object.entries(by).filter(([, list]) => list.length >= GRIP_MIN_EVENTS).sort((a, b) => b[1].length - a[1].length);
  if (!hot.length) return null;
  const out = [];
  for (const [tool, list] of hot) {
    const key = `tool_grip_${tool}`;
    const since = new Date(Date.now() - GRIP_DAYS * 864e5).toISOString();
    const prev = await fetch(`${SUPABASE_URL}/rest/v1/fleet_alerts?serial=eq.${encodeURIComponent(serial)}&check_key=eq.${key}&created_at=gte.${encodeURIComponent(since)}&select=id`, { headers: HEADERS });
    const prevRows = prev.ok ? await prev.json().catch(() => []) : [];
    if (Array.isArray(prevRows) && prevRows.length) { out.push({ tool: +tool, skipped: "already emailed in the last 14 days" }); continue; }
    if (!process.env.RESEND_API_KEY) { out.push({ tool: +tool, skipped: "no RESEND_API_KEY" }); continue; }
    const mm = (um) => (typeof um === "number" ? `${um >= 0 ? "-" : "+"}${(Math.abs(um) / 1000).toFixed(2)} mm` : "no length change logged");
    const breaks = list.filter(e => e.kind === "tool_break").length, slips = list.length - breaks;
    const worst = Math.max(0, ...list.map(e => (typeof e.drop_um === "number" ? e.drop_um : 0)));
    const label = `Tool ${tool}: ${list.length} tool-length drops in ${GRIP_DAYS} days`;
    const lines = list.slice(-12).map(e => `  ${e.ts}  ${e.kind === "tool_break" ? "101E tool break" : "pushed up (no error)"}  ${mm(e.drop_um)}${e.took != null ? `  (${e.took} -> ${e.ret})` : ""}`).join("\n");
    const nameRes = await fetch(`${SUPABASE_URL}/rest/v1/mill_reports?serial=eq.${encodeURIComponent(serial)}&select=model,lab_name,correction_count&order=correction_count.desc&limit=1`, { headers: HEADERS });
    const latest = (nameRes.ok ? (await nameRes.json().catch(() => []))[0] : null) || {};
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.FROM_EMAIL || "AXISCRM Reports <onboarding@resend.dev>",
        to: "factoryautomation@outlook.com",
        subject: `📏 Tool grip: ${latest.lab_name || serial} — tool ${tool} — ${latest.model || ""} SN ${serial}`.replace(/\s+/g, " "),
        text: `${label} (${breaks} with a 101E error, ${slips} without). Worst: ${mm(worst)}.\n`
          + `The machine measures each tool when it picks it up and again when it puts it back. `
          + `Coming back 0.3 mm+ shorter (the machine raises 101E at about 0.5 mm), then full length at the next pickup, usually means the bur is being pushed up into the spindle under load (collet / grip), not breaking.\n\n`
          + `${lines}\n\nNothing was sent to the customer.\nFleet: https://axiscrm.vercel.app/?fleet=${encodeURIComponent(serial)}`,
      }),
    });
    if (!r.ok) throw new Error(`tool grip email failed (${r.status})`);
    await fetch(`${SUPABASE_URL}/rest/v1/fleet_alerts`, {
      method: "POST", headers: { ...HEADERS, Prefer: "return=minimal" },
      body: JSON.stringify({ serial, check_key: key, label, cause: `${breaks} tool breaks (101E) + ${slips} drops of 0.3 mm or more, worst ${mm(worst)}`,
        action: "Check collet / spindle grip and tool " + tool + " shank", correction_count: latest.correction_count ?? null, status: "review",
        sent_to: null, triggered_by: "auto", confirm_token: require("crypto").randomBytes(24).toString("hex") }),
    });
    out.push({ tool: +tool, emailed: true, events: list.length });
  }
  return out;
}

// ── Parser, ported 1:1 from App.js (extractSystemReportBlock through xGap) ──

function extractSystemReportBlock(rawText) {
  const startTok = "<< SYSTEM REPORT >>";
  const s = rawText.indexOf(startTok);
  if (s === -1) throw new Error('No "<< SYSTEM REPORT >>" marker found in this text.');
  const afterStart = s + startTok.length;
  const endTok = "<< END >>";
  const e = rawText.indexOf(endTok, afterStart);
  return rawText.slice(afterStart, e === -1 ? undefined : e);
}

function splitReports(rawText) {
  const legacyTok = "<< SYSTEM REPORT >>";
  const newTok = "# << SystemReport >>";
  const startTok = rawText.indexOf(legacyTok) !== -1 ? legacyTok : newTok;
  const indices = [];
  let idx = rawText.indexOf(startTok);
  while (idx !== -1) {
    indices.push(idx);
    idx = rawText.indexOf(startTok, idx + startTok.length);
  }
  if (indices.length <= 1) return [rawText];
  const chunks = [];
  for (let i = 0; i < indices.length; i++) {
    const start = indices[i];
    const stop = i + 1 < indices.length ? indices[i + 1] : rawText.length;
    chunks.push(rawText.slice(start, stop));
  }
  return chunks;
}

function parseFieldValue(raw) {
  const v = raw.trim();
  if (v === "") return "";
  if (v.includes(",")) {
    const parts = v.split(",").map((p) => p.trim());
    if (parts.every((p) => /^-?\d+(\.\d+)?$/.test(p))) return parts.map((p) => parseFloat(p));
    return v;
  }
  if (/^-?\d+(\.\d+)?$/.test(v)) return parseFloat(v);
  return v;
}

function parseReportBody(body) {
  const lines = body.split("\n").map((l) => l.replace(/\r$/, "")).filter((l) => l.trim() !== "");
  const root = {};
  const stack = [{ indent: -1, obj: root, lastKey: null }];
  for (const line of lines) {
    const indent = line.length - line.trimStart().length;
    const trimmed = line.trim();
    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) stack.pop();
    const parent = stack[stack.length - 1];
    const colonIdx = trimmed.indexOf(":");
    const key = colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx).trim();
    const valuePart = colonIdx === -1 ? "" : trimmed.slice(colonIdx + 1).trim();
    if (key === "" && colonIdx !== -1) {
      const lastKey = parent.lastKey;
      if (lastKey != null) {
        const existing = parent.obj[lastKey];
        const entry = parseFieldValue(valuePart);
        if (Array.isArray(existing) && existing._isLogList) {
          existing.push(entry);
        } else {
          const list = [existing, entry];
          list._isLogList = true;
          parent.obj[lastKey] = list;
        }
      }
      continue;
    }
    if (colonIdx === -1 || valuePart === "") {
      const child = {};
      parent.obj[key] = child;
      parent.lastKey = key;
      stack.push({ indent, obj: child, lastKey: null });
    } else {
      parent.obj[key] = parseFieldValue(valuePart);
      parent.lastKey = key;
    }
  }
  return root;
}

const DWX_THRESHOLDS_STUB = {}; // getProfile() below only needs a shape; full thresholds live in App.js
function getProfile() { return { thresholds: DWX_THRESHOLDS_STUB, thresholdsValidated: false }; }

const NEW_FMT_MARKER = "# << SystemReport >>";
function isNewFormat(text) { return text.indexOf(NEW_FMT_MARKER) !== -1; }

function parseInlineObjNF(s) {
  const out = {};
  const inner = s.trim().replace(/^\{/, "").replace(/\}$/, "");
  for (const part of inner.split(",")) {
    const [k, v] = part.split(":").map((x) => (x == null ? x : x.trim()));
    if (!k) continue;
    const n = parseFloat(v);
    out[k] = Number.isNaN(n) ? v : n;
  }
  return out;
}
function parseInlineArrNF(s) {
  const inner = s.trim().replace(/^\[/, "").replace(/\]$/, "");
  if (!inner.trim()) return [];
  return inner.split(",").map((x) => { const n = parseFloat(x.trim()); return Number.isNaN(n) ? x.trim() : n; });
}

function parseNewFormatTree(rawText) {
  const mi = rawText.indexOf(NEW_FMT_MARKER);
  const body = mi === -1 ? rawText : rawText.slice(mi + NEW_FMT_MARKER.length);
  const lines = body.split("\n").map((l) => l.replace(/\r$/, "")).filter((l) => l.trim() !== "");
  const root = {};
  const stack = [{ indent: -1, obj: root }];
  for (const line of lines) {
    const indent = line.length - line.trimStart().length;
    const trimmed = line.trim();
    const ci = trimmed.indexOf(":");
    if (ci === -1) continue;
    const key = trimmed.slice(0, ci).trim();
    const val = trimmed.slice(ci + 1).trim();
    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) stack.pop();
    const parent = stack[stack.length - 1].obj;
    if (val === "") {
      const child = {};
      parent[key] = child;
      stack.push({ indent, obj: child });
    } else if (val.startsWith("{")) {
      parent[key] = parseInlineObjNF(val);
    } else if (val.startsWith("[")) {
      parent[key] = parseInlineArrNF(val);
    } else {
      const n = parseFloat(val);
      const looksNumeric = !Number.isNaN(n) && /^-?[\d.]+$/.test(val);
      parent[key] = looksNumeric ? n : val;
    }
  }
  return root;
}

function normalizeNewToLegacy(tree) {
  const rac = tree.RotaryAxisCorrection || {};
  const sections = {};
  // See App.js's copy of this function for why this can't just be `|| null`
  // -- an empty "SerialNumber:" line parses to {} (object), not undefined,
  // and {} is truthy, so it was flowing through as a literal object that
  // got stringified into the two characters "{}" in mill_reports.serial.
  sections.MODEL = typeof tree.Model === "string" && tree.Model ? tree.Model : null;
  sections["SERIAL NUMBER"] = typeof tree.SerialNumber === "string" && tree.SerialNumber ? tree.SerialNumber : null;
  const legacyRac = {};
  legacyRac["CORRECTION COUNT"] = typeof rac.CorrectionCount === "number" ? rac.CorrectionCount : null;
  legacyRac["BASE TOOL LENGTH"] = typeof rac.BaseToolLength === "number" ? rac.BaseToolLength : null;
  if (rac.SpindleGradient) legacyRac["SPINDLE GRADIENT"] = { X: rac.SpindleGradient.x, Y: rac.SpindleGradient.y };
  const conv = (ax) => {
    if (!ax) return null;
    const out = {};
    if (ax.P1) out.P1 = [ax.P1.x, ax.P1.y, ax.P1.z];
    if (ax.P2) out.P2 = [ax.P2.x, ax.P2.y, ax.P2.z];
    if (ax["AngleOffset(Base)"]) out["ANGLE OFFSET (BASE)"] = ax["AngleOffset(Base)"];
    return out;
  };
  if (rac["A-AXIS"]) legacyRac["A-AXIS"] = conv(rac["A-AXIS"]);
  if (rac["B-AXIS"]) legacyRac["B-AXIS"] = conv(rac["B-AXIS"]);
  if (rac.CorrectionBasePoint) {
    legacyRac["CORRECTION BASE POINT"] = [rac.CorrectionBasePoint.x, rac.CorrectionBasePoint.y, rac.CorrectionBasePoint.z];
  }
  sections["ROTARY AXIS CORRECTION"] = legacyRac;
  // The new format exposes the same touch-off/magazine calibration point as
  // AutomaticToolChanger.ToolSensorPositionOffset instead of a top-level
  // "MAGAZINE POSITION OFFSET" field -- confirmed it's the same physical
  // value by comparing captured reports (it matches RotaryAxisCorrection's
  // RotaryUnitOffset exactly in every sample seen). Map it across so
  // magOffset below (and Fleet's magazine trend chart) populate correctly
  // for DMS-format machines synced through this endpoint, instead of
  // silently baking in nulls. Keep in sync by hand with the matching fix in
  // src/App.js and api/_fleetDiagnose.js -- this file has its own standalone
  // copy of the parser (no shared import between the CRA frontend and these
  // serverless functions).
  const atcSrc = tree.AutomaticToolChanger || {};
  const tsOffset = atcSrc.ToolSensorPositionOffset;
  sections["AUTOMATIC TOOL CHANGER"] = tsOffset
    ? { "MAGAZINE POSITION OFFSET": [tsOffset.x, tsOffset.y, tsOffset.z] }
    : {};
  return sections;
}

function parseVPanelReportNew(rawText) {
  const text = (rawText || "").trim();
  if (!text) throw new Error("Empty report text");
  const tree = parseNewFormatTree(text);
  const sections = normalizeNewToLegacy(tree);
  const model = sections.MODEL || null;
  const serial = sections["SERIAL NUMBER"] || null;
  const rac = sections["ROTARY AXIS CORRECTION"] || {};
  return {
    model, serial, sections, rac,
    correctionCount: typeof rac["CORRECTION COUNT"] === "number" ? rac["CORRECTION COUNT"] : null,
  };
}

function parseVPanelReport(rawText) {
  const text = (rawText || "").trim();
  if (!text) throw new Error("Empty report text");
  if (isNewFormat(text) && text.indexOf("<< SYSTEM REPORT >>") === -1) {
    return parseVPanelReportNew(text);
  }
  const block = extractSystemReportBlock(text);
  const sections = parseReportBody(block);
  const model = sections.MODEL || null;
  const serial = sections["SERIAL NUMBER"] || null;
  const rac = sections["ROTARY AXIS CORRECTION"] || {};
  return {
    model, serial, sections, rac,
    correctionCount: typeof rac["CORRECTION COUNT"] === "number" ? rac["CORRECTION COUNT"] : null,
  };
}

function yGap(pointObj) {
  const p1 = pointObj.P1, p2 = pointObj.P2;
  if (!Array.isArray(p1) || !Array.isArray(p2) || p1.length < 2 || p2.length < 2) return null;
  return Math.abs(p2[1] - p1[1]);
}
function xGap(pointObj) {
  const p1 = pointObj.P1, p2 = pointObj.P2;
  if (!Array.isArray(p1) || !Array.isArray(p2) || p1.length < 1 || p2.length < 1) return null;
  return Math.abs(p2[0] - p1[0]);
}

// ── Raw-metric extractors, ported 1:1 from App.js (used by buildRawMetrics
// below, the same helper Mill Diagnostics' "Save All" calls) ───────────────
function num(v) { return typeof v === "number" && !Number.isNaN(v) ? v : null; }
function triplet(v) { return Array.isArray(v) && v.length >= 3 ? [num(v[0]), num(v[1]), num(v[2])] : [null, null, null]; }

function extractOrigin(sections, rac) {
  const candidates = [
    rac && rac["CORRECTION BASE POINT"],
    rac && rac["BASE POINT"],
    rac && rac["ORIGIN"],
    sections && sections["CORRECTION BASE POINT"],
    sections && sections["BASE POINT"],
    sections && sections["ORIGIN"],
    sections && sections["WORK ORIGIN"],
  ];
  for (const c of candidates) {
    if (Array.isArray(c)) return triplet(c);
    if (c && typeof c === "object" && ("X" in c || "Y" in c || "Z" in c)) {
      return [num(c.X), num(c.Y), num(c.Z)];
    }
  }
  return [null, null, null];
}

function axisOffsetRange(rac, axisKey) {
  const ax = rac && rac[axisKey];
  const curve = ax && ax["ANGLE OFFSET (BASE)"];
  if (!Array.isArray(curve) || curve.length < 2) return null;
  const nums = curve.slice(1).filter((v) => typeof v === "number" && !Number.isNaN(v));
  if (nums.length < 2) return null;
  return Math.max(...nums) - Math.min(...nums);
}
function angleOffsetRange(rac) { return axisOffsetRange(rac, "A-AXIS"); }
function bAxisOffsetRange(rac) { return axisOffsetRange(rac, "B-AXIS"); }

// Same helper App.js's Mill Diagnostics "Save All" button calls before
// writing to diagnostic_reports -- keeping this identical means an
// auto-synced row and a manually-saved row store raw_metrics in exactly the
// same shape, so TrendCharts can't tell (and doesn't need to care) which
// path a given correction count came in through.
function buildRawMetrics(report) {
  const rac = report.rac || {};
  const atc = (report.sections && report.sections["AUTOMATIC TOOL CHANGER"]) || {};
  return {
    origin: extractOrigin(report.sections || {}, rac),
    magOffset: triplet(atc["MAGAZINE POSITION OFFSET"]),
    baseToolLength: num(rac["BASE TOOL LENGTH"]),
    angleOffsetRange: angleOffsetRange(rac),
    bAxisOffsetRange: bAxisOffsetRange(rac),
  };
}

// Same shape App.js's buildMillReportRow() writes for a manual paste — see
// the comment there for why raw_systemreport is required (NOT NULL column).
//
// `labName` is new: the lab/customer name typed into MillPulse Setup's
// install GUI (see millpulse-sync.ps1's $LabName), passed through here so
// Fleet has a hint for who this unlinked machine belongs to before Devon
// manually assigns a customer. Deliberately only added to the row when
// truthy -- the upsert below uses resolution=merge-duplicates, which
// PostgREST implements as an UPDATE SET of only the keys present in the
// JSON body, so omitting lab_name here means an existing value in the
// column is left alone rather than getting clobbered back to null by a
// sync that didn't have a lab name configured (e.g. an older install, or a
// manual paste through the App.js UI which never sends this field at all).
// `labEmail` follows the identical reasoning -- the optional contact email
// captured at install time, only set on the row when actually provided.
function buildMillReportRow(report, rawText, labName, labEmail, computerName) {
  const rac = report.rac || {};
  const grad = rac["SPINDLE GRADIENT"] || {};
  const row = {
    serial: report.serial,
    model: report.model,
    correction_count: report.correctionCount,
    spindle_gradient_x: typeof grad.X === "number" ? grad.X : null,
    spindle_gradient_y: typeof grad.Y === "number" ? grad.Y : null,
    a_y_gap: rac["A-AXIS"] ? yGap(rac["A-AXIS"]) : null,
    b_x_gap: rac["B-AXIS"] ? xGap(rac["B-AXIS"]) : null,
    base_tool_length: typeof rac["BASE TOOL LENGTH"] === "number" ? rac["BASE TOOL LENGTH"] : null,
    report_date: new Date().toISOString(),
    raw_systemreport: rawText,
  };
  if (typeof labName === "string" && labName.trim()) row.lab_name = labName.trim();
  if (typeof labEmail === "string" && labEmail.trim()) row.lab_email = labEmail.trim();
  // Sync tracking (2026-09-25): only this endpoint (the sync agent) sets
  // these, so Fleet can tell auto-synced machines apart from manually
  // pasted ones and flag a PC that has stopped syncing.
  row.last_synced_at = new Date().toISOString();
  if (typeof computerName === "string" && computerName.trim()) row.pc_name = computerName.trim();
  return row;
}

// Mirrors App.js's Diagnostics.saveAll() write to diagnostic_reports for a
// manual "Run Diagnosis + Save" -- same table, same on_conflict target, same
// column shapes, just triggered by an automatic sync instead of Devon
// pasting into Mill Diagnostics.
//
// `diagnostics` (the per-check flagged/clean array Mill Diagnostics computes
// when a report goes through Run Diagnosis) is deliberately left as `[]`
// here rather than re-implementing that whole rule engine server-side: every
// chart that reads a diagnostic_reports row already falls back to computing
// the same raw value straight from `rac`/`parsed` whenever a matching check
// isn't found in `diagnostics` (see trendPointsFromHistory in App.js), so an
// empty array costs nothing for the trend charts -- only the historical
// "flagged" badge in Mill Diagnostics' own report browser won't show for a
// row that came in this way.
function buildDiagnosticReportRow(report, rawText) {
  return {
    serial: report.serial,
    model: report.model,
    correction_count: report.correctionCount,
    raw_text: rawText,
    parsed: report.sections || {},
    raw_metrics: buildRawMetrics(report),
    diagnostics: [],
  };
}

// Retries without the 2026-09-25 tracking columns if the migration hasn't
// been run yet, so a missing column can never break syncing.
async function upsertMillReport(row) {
  try {
    return await upsertMillReportRaw(row);
  } catch (e) {
    if (!/pc_name|last_synced_at/.test(e.message || "")) throw e;
    const { pc_name, last_synced_at, ...rest } = row;
    console.error("mill_reports tracking columns missing -- run millpulse_applog_and_tracking.sql. Saving without them.");
    return upsertMillReportRaw(rest);
  }
}

async function upsertMillReportRaw(row) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/mill_reports?on_conflict=serial,correction_count`, {
    method: "POST",
    headers: { ...HEADERS, Prefer: "return=representation,resolution=merge-duplicates" },
    body: JSON.stringify(row),
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error((data && (data.message || data.hint)) || `Supabase insert failed (${r.status})`);
  return data;
}

async function upsertDiagnosticReport(row) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/diagnostic_reports?on_conflict=serial,correction_count`, {
    method: "POST",
    headers: { ...HEADERS, Prefer: "return=representation,resolution=merge-duplicates" },
    body: JSON.stringify(row),
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error((data && (data.message || data.hint)) || `Supabase insert failed (${r.status})`);
  return data;
}

// Highest correction_count already saved in diagnostic_reports for this
// serial (null if none). Used to tell a genuinely NEW calibration apart from
// the sync agent re-sending the same unchanged systemreport.txt (it re-POSTs
// every 3am / every boot whether or not anything changed).
async function maxSavedCorrectionCount(serial) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/diagnostic_reports?serial=eq.${encodeURIComponent(serial)}&select=correction_count&order=correction_count.desc&limit=1`, { headers: HEADERS });
  if (!r.ok) throw new Error(`Supabase select failed (${r.status}): diagnostic_reports max correction_count`);
  const rows = await r.json().catch(() => []);
  return Array.isArray(rows) && rows.length && typeof rows[0].correction_count === "number" ? rows[0].correction_count : null;
}

async function reconcileLatestFlag(serial) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/mill_reports?serial=eq.${encodeURIComponent(serial)}&select=correction_count`, { headers: HEADERS });
  const rows = await r.json().catch(() => []);
  if (!Array.isArray(rows) || !rows.length) return;
  const maxCC = Math.max(...rows.map((x) => (typeof x.correction_count === "number" ? x.correction_count : -Infinity)));
  await fetch(`${SUPABASE_URL}/rest/v1/mill_reports?serial=eq.${encodeURIComponent(serial)}&correction_count=neq.${maxCC}`, {
    method: "PATCH", headers: HEADERS, body: JSON.stringify({ is_latest: false }),
  });
  await fetch(`${SUPABASE_URL}/rest/v1/mill_reports?serial=eq.${encodeURIComponent(serial)}&correction_count=eq.${maxCC}`, {
    method: "PATCH", headers: HEADERS, body: JSON.stringify({ is_latest: true }),
  });
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  try {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_KEY are not configured on the server.");
    if (!INGEST_API_KEY) throw new Error("INGEST_API_KEY is not configured on the server — set it in Vercel env vars first.");
    const providedKey = req.headers["x-ingest-key"];
    if (!providedKey || providedKey !== INGEST_API_KEY) {
      return res.status(401).json({ error: "Missing or invalid x-ingest-key header." });
    }

    const body = req.body || {};
    const { rawText, sourcePath, applogText, computerName } = body;
    const servicePc = isServiceLabName(body.labName);
    const labName = servicePc ? "" : body.labName;
    const labEmail = servicePc ? "" : body.labEmail;
    if (!rawText || typeof rawText !== "string" || !rawText.trim()) {
      return res.status(400).json({ error: "rawText is required (the raw systemreport.txt contents)." });
    }

    const chunks = splitReports(rawText);
    const results = [];
    const touchedSerials = new Set();
    // Serials that got a NEW calibration in this POST (correction_count higher
    // than anything already saved). Only these are checked for auto-notify --
    // an unchanged re-send never emails anyone. (Set 2026-09-23 per Devon:
    // "going forward, only new reports notify".)
    const newReportSerials = new Set();
    // Newest report per serial in this POST -- its CorrectionCount + Date
    // anchor the applog's calibration numbering.
    const anchorBySerial = {};
    // Serials seen for the very first time in this POST -> Devon heads-up.
    const brandNew = {};
    for (const chunk of chunks) {
      try {
        const report = parseVPanelReport(chunk);
        // A blank "SERIAL NUMBER:" line parses to {} (truthy) -- treat anything
        // that isn't a real serial string as missing. (2026-11-20: was saving
        // serial "{}" and emailing "New machine synced — SN [object Object]".)
        if (typeof report.serial !== "string" || !report.serial.trim()) throw new Error("No serial number found in this report");
        report.serial = report.serial.trim();
        if (report.correctionCount == null) throw new Error("No correction count found in this report");
        let isNewCalibration = false;
        try {
          const maxCC = await maxSavedCorrectionCount(report.serial);
          isNewCalibration = maxCC == null || report.correctionCount > maxCC;
        } catch (lookupErr) {
          // Can't tell -> treat as NOT new. Missing one auto-notify is safer
          // than emailing a customer about an old report.
          console.error(`new-report check failed for ${report.serial}:`, lookupErr.message || lookupErr);
        }
        if (!touchedSerials.has(report.serial) && !brandNew[report.serial]) {
          try {
            if (!(await serialAlreadyKnown(report.serial))) brandNew[report.serial] = { model: report.model, correctionCount: report.correctionCount };
          } catch (lookupErr) {
            // Can't tell -> don't claim it's new.
            console.error(`new-machine check failed for ${report.serial}:`, lookupErr.message || lookupErr);
          }
        } else if (brandNew[report.serial] && report.correctionCount > brandNew[report.serial].correctionCount) {
          brandNew[report.serial].correctionCount = report.correctionCount;
        }
        await upsertMillReport(buildMillReportRow(report, chunk, labName, labEmail, computerName));
        touchedSerials.add(report.serial);
        const prevAnchor = anchorBySerial[report.serial];
        if (!prevAnchor || report.correctionCount > prevAnchor.cc) {
          anchorBySerial[report.serial] = { cc: report.correctionCount, date: applog.reportDate(chunk) };
        }
        // Best-effort: mill_reports (Fleet's live view) is the well-tested
        // path and must never fail because of this. If diagnostic_reports
        // has drifted from what's expected here (e.g. a schema change), log
        // it and move on rather than failing the whole ingest.
        try {
          await upsertDiagnosticReport(buildDiagnosticReportRow(report, chunk));
          // Only once it's actually in diagnostic_reports -- that's what
          // check-and-notify re-parses, so a failed save must not trigger it.
          if (isNewCalibration && !servicePc) newReportSerials.add(report.serial);
        } catch (diagErr) {
          console.error(`diagnostic_reports save failed for ${report.serial} corr ${report.correctionCount}:`, diagErr.message || diagErr);
        }
        results.push({ serial: report.serial, model: report.model, correctionCount: report.correctionCount, action: "ok" });
      } catch (e) {
        results.push({ error: e.message || String(e) });
      }
    }
    for (const serial of touchedSerials) {
      try { await reconcileLatestFlag(serial); } catch { /* non-fatal */ }
    }

    // App log: only attached when this POST was for exactly one machine
    // (the applog has no serial of its own -- it belongs to whichever
    // machine's systemreport.txt sits in the same folder). Best-effort:
    // a bad/missing applog never fails the report ingest.
    let applogResult = null;
    if (typeof applogText === "string" && applogText.trim()) {
      if (touchedSerials.size === 1) {
        const serial = [...touchedSerials][0];
        try {
          applogResult = { serial, ...(await saveApplog(serial, applogText, anchorBySerial[serial], sourcePath)) };
        } catch (appErr) {
          console.error(`applog save failed for ${serial}:`, appErr.message || appErr);
          applogResult = { serial, error: appErr.message || String(appErr) };
        }
      } else {
        applogResult = { skipped: `applog ignored: report covered ${touchedSerials.size} serials, can't tell which machine it belongs to` };
      }
    }

    // Auto-assign unowned machines to a customer from the typed lab name.
    // Runs before auto-notify so a brand-new lab's contact is on file.
    // Best-effort: never fails the ingest.
    const customerAssign = {};
    for (const serial of touchedSerials) {
      try {
        customerAssign[serial] = servicePc
          ? { skipped: "synced from your service PC (SERVICE_LAB_NAMES) — assign manually" }
          : await autoAssignCustomer(serial, labName, labEmail, computerName);
      } catch (assignErr) {
        console.error(`customer auto-assign failed for ${serial}:`, assignErr.message || assignErr);
        customerAssign[serial] = { error: assignErr.message || String(assignErr) };
      }
    }

    // New-machine heads-up to Devon -- best-effort, never fails the ingest.
    for (const [serial, info] of Object.entries(brandNew)) {
      try {
        await notifyDevonNewMachine({
          serial, ...info, labName, labEmail, computerName, sourcePath, assignment: customerAssign[serial], servicePc,
          host: req.headers.host, proto: req.headers["x-forwarded-proto"] || "https",
          hasApplog: !!(applogResult && applogResult.serial === serial && !applogResult.error),
        });
      } catch (mailErr) {
        console.error(`new-machine email failed for ${serial}:`, mailErr.message || mailErr);
      }
    }

    // Automatic customer notification (see api/check-and-notify.js for what
    // "automatic" means: 2 consecutive flagged syncs, same checks Fleet's
    // card already flags today, no duplicate sends, Devon gets his own
    // heads-up email). Deliberately best-effort and never allowed to fail
    // the ingest itself -- a sync agent retrying on a 500 because of an
    // email problem would be worse than skipping the auto-notify check this
    // one time and letting the next scheduled sync retry it naturally.
    const proto = req.headers["x-forwarded-proto"] || "https";
    const notifyResult = {};
    for (const serial of newReportSerials) {
      try {
        notifyResult[serial] = await checkAndNotifySerial(serial, { host: req.headers.host, proto });
      } catch (notifyErr) {
        console.error(`auto-notify check failed for ${serial}:`, notifyErr.message || notifyErr);
      }
    }

    // Phone push to Devon (2026-11-20): one per NEW correction (re-sends never
    // notify) and one per brand-new machine. Tap opens that machine in Fleet.
    try {
      for (const [serial, info] of Object.entries(brandNew)) {
        await sendPushAll({ serial, tag: `new-${serial}`, title: `🆕 New machine connected: ${serial}`,
          body: `${info.model || 'Unknown model'} · correction #${info.correctionCount}${labName ? ` · ${labName}` : ''}` });
      }
      for (const serial of newReportSerials) {
        if (brandNew[serial]) continue;
        const r = results.filter(x => x.serial === serial).sort((a, b) => b.correctionCount - a.correctionCount)[0];
        const who = await customerNameFor(serial);
        const n = notifyResult[serial] || {};
        const flag = n.review || n.sent ? '⚠ Flagged — still there 3 corrections on. ' : '';
        await sendPushAll({ serial, title: `${serial}${who ? ` · ${who}` : ''}`,
          body: `${flag}New correction #${r ? r.correctionCount : '?'}${r && r.model ? ` · ${r.model}` : ''}. Tap to open the report.` });
      }
    } catch (pushErr) {
      console.error('push notify failed:', pushErr.message || pushErr);
    }

    return res.status(200).json({ ok: true, sourcePath: sourcePath || null, results, newCalibrations: [...newReportSerials], applog: applogResult, newMachines: Object.keys(brandNew), customerAssign, servicePc });
  } catch (e) {
    return res.status(500).json({ error: e.message || String(e) });
  }
};
