import { useState, useEffect, useCallback, useRef, createContext, useContext } from "react";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ReferenceLine, ReferenceArea, ComposedChart, Scatter, Customized } from "recharts";
import { unzipSync, strFromU8 } from "fflate";

import { authToken, AccountButton } from "./auth";
const SUPABASE_URL = "https://untsjmmqtfasejkwjnlf.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVudHNqbW1xdGZhc2Vqa3dqbmxmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzM3OTc3NDksImV4cCI6MjA4OTM3Mzc0OX0.dqBbwFHC1tsPEtl9KD_qNUvhGW0H33NFj19h6MFeqAo";

const db = {
  async get(table) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}?order=created_at.asc`, {
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}` }
    });
    return r.json();
  },
  async insert(table, data) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, {
      method: "POST",
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}`, "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify(data)
    });
    return r.json();
  },
  async update(table, id, data) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}?id=eq.${id}`, {
      method: "PATCH",
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}`, "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify(data)
    });
    return r.json();
  },
  async delete(table, id) {
    await fetch(`${SUPABASE_URL}/rest/v1/${table}?id=eq.${id}`, {
      method: "DELETE",
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}` }
    });
  },
  async getWhere(table, col, val) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${col}=eq.${encodeURIComponent(val)}`, {
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}` }
    });
    return r.json();
  },
  async upsert(table, data, onConflict) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}?on_conflict=${onConflict}`, {
      method: "POST",
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}`, "Content-Type": "application/json", Prefer: "return=representation,resolution=merge-duplicates" },
      body: JSON.stringify(data)
    });
    // PostgREST returns 4xx with a JSON error body on failure (e.g. a missing
    // column → PGRST204). fetch() does NOT throw on those, so surface it here,
    // otherwise callers silently treat a failed write as success.
    if (!r.ok) {
      let detail = '';
      try { const e = await r.json(); detail = e.message || e.details || JSON.stringify(e); } catch { detail = `HTTP ${r.status}`; }
      throw new Error(detail);
    }
    return r.json();
  },
  // Fetch a single column across a table, deduped and sorted. Selecting only
  // the one column keeps the payload small even with many saved reports.
  async distinctColumn(table, col) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}?select=${col}`, {
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}` }
    });
    const rows = await r.json();
    if (!Array.isArray(rows)) return [];
    const vals = rows.map(x => x && x[col]).filter(v => v != null && String(v).trim() !== '');
    return [...new Set(vals)].sort((a, b) => String(a).localeCompare(String(b)));
  }
};

const storage = {
  async upload(file, jobId) {
    const ext = file.name.split('.').pop();
    const path = `${jobId}/${Date.now()}.${ext}`;
    const r = await fetch(`${SUPABASE_URL}/storage/v1/object/job-photos/${path}`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}`, 'Content-Type': file.type },
      body: file
    });
    if (!r.ok) throw new Error('Upload failed');
    return `${SUPABASE_URL}/storage/v1/object/public/job-photos/${path}`;
  },
  async list(jobId) {
    const r = await fetch(`${SUPABASE_URL}/storage/v1/object/list/job-photos`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix: `${jobId}/`, limit: 50 })
    });
    const files = await r.json();
    if (!Array.isArray(files)) return [];
    return files.map(f => `${SUPABASE_URL}/storage/v1/object/public/job-photos/${jobId}/${f.name}`);
  },
  async delete(url) {
    const path = url.split('/job-photos/')[1];
    await fetch(`${SUPABASE_URL}/storage/v1/object/job-photos/${path}`, {
      method: 'DELETE',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}` }
    });
  },
  async uploadFile(file) {
    const safeName = Date.now() + '_' + file.name.replace(/[^a-zA-Z0-9._-]/g,'_');
    const path = `refs/${safeName}`;
    const r = await fetch(`${SUPABASE_URL}/storage/v1/object/job-photos/${path}`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}`, 'Content-Type': file.type },
      body: file
    });
    if (!r.ok) throw new Error('Upload failed');
    return { url: `${SUPABASE_URL}/storage/v1/object/public/job-photos/${path}`, name: file.name, size: file.size, path };
  },
  async deleteFile(path) {
    await fetch(`${SUPABASE_URL}/storage/v1/object/job-photos/${path}`, {
      method: 'DELETE',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}` }
    });
  }
};

const PDF_JOBS = [
  { customer: "Aurum Equipment", equipment: "Meditherm Gold30700802", date: "2026-02-03", notes: "Meditherm gold30700802\nFuse", status: "Complete" },
  { customer: "Schell", equipment: "SN 910500638", date: "2026-01-22", notes: "910500638\nDecent no concerns", status: "Complete" },
  { customer: "Schell", equipment: "SN 910000147", date: "2026-01-22", notes: "910000147\nNoisy z axis ballscrew. Needs replacing.\nNew collet, supplied by customer\nY bs dirty.", status: "Complete" },
  { customer: "Schell", equipment: "SN 9106000681", date: "2026-01-22", notes: "9106000681\nNoisy y belt. Lubricated.\nAll other serviced.\nNoisy x bs. Needs replacing", status: "Complete" },
  { customer: "Schell", equipment: "450i", date: "2026-01-22", notes: "450i\nTool alignments out. Holder shifted.\nAligned, tightened and calibrated. Tested crown", status: "Complete" },
  { customer: "Schell", equipment: "350iPlus SN2022-S3709", date: "2026-01-21", notes: "350iplus sn2022-s3709\nAdjust medentika holder, over clamped. New one ordered\nZero clamp full service\nX tension, grease\nZ tension. Greased\nCollet maintenance.\nChecked tool pockets\nScratched x, 50 microns.\nChiller bypassed", status: "Complete" },
  { customer: "Evergreen Hans", equipment: "52DCI SN ZES1575", date: "2026-01-15", notes: "52dci sn ZES1575\nFailing calibrations. And clamp bearing fault.\nBad cont. Tested in rotary axis. 2Mohms\nNew collet\nBs cleaned and lube\nDice", status: "Complete" },
  { customer: "Evergreen Hans", equipment: "51D SN ZDA1995", date: "2026-01-15", notes: "51d sn ZDA1995\nVacuum low, dusty inside. Oil and water in air lines.\nDamaged y axis left cover. Replaced.\nAdjusted x waycover.\nReseat xyz bs\nRecommend x bs.\nRecommend a axis rebuild, backlash\nCollet replaced\nDice good", status: "Complete" },
  { customer: "Hitech", equipment: "Select – Loader", date: "2026-01-12", notes: "Select\nLoader issues.\nLower motor loose.\nPerhaps crimped, zipped tie cable.\nCalibration off. Helped alot.\nTop left switch replaced due to lever bending. $800 charge", status: "Complete" },
  { customer: "Core3d", equipment: "Imes 150N04", date: "2026-01-08", notes: "Imes 150n04\nB axis sensor not reading.\nDirty\nCalibration due to values being way out", status: "Complete" },
  { customer: "Aurum Equipment", equipment: "Bego Meditherm 307 377", date: "2026-01-07", notes: "Bego meditherm 307 377\nThermocouple.\n3 hours", status: "Complete" },
  { customer: "Aurum Equipment", equipment: "EP5000 875530", date: "2026-01-06", notes: "Ep5000, 875530\nVacuum and heater failure. Err20\nLower vacuum seal. Heater power cable. #748474", status: "Complete" },
  { customer: "Core3d", equipment: "150i No1", date: "2025-12-29", notes: "150i no1\nBack to smaller last purchased make of coolant pump", status: "Complete" },
  { customer: "Refurbished Units", equipment: "DWX52DCI SN KEW0159", date: "2025-12-20", notes: "Dwx52dci sn kew0159\nB gear\nA gear\nXyz bs\nSpindle\nLoader upgrade", status: "Complete" },
  { customer: "Core3d", equipment: "360Pro+", date: "2025-12-18", notes: "360pro+\nSpindle replacement\nOld 91520\nNew 91517\nGreased belts", status: "Complete" },
  { customer: "Protec CB", equipment: "Imes350ProPlus 701041", date: "2025-12-12", notes: "Imes350proplus 701041\nNew belts, red.\nFull cali.\nOil build up on z belt. Need to check again if rtv sealant has kept it clean", status: "Complete" },
  { customer: "Protec CB", equipment: "52DC No5 ZCZ0173", date: "2025-12-12", notes: "52dc no5 zcz0173\nZ Bs\nX bs\nCollet. A gear\nRepeatability xyz\nLoader clean and cali\nBetter but small mismatch line.\nDice is good. Suggested manual correction for now.", status: "Complete" },
  { customer: "Protec CB", equipment: "52D ZDY1683 No6", date: "2025-12-11", notes: "52d zdy1683 NO6\nNew collet\nBoth white clamps.\nAdjust x,y bs seating\nGood dice good crowns", status: "Complete" },
  { customer: "Protec CB", equipment: "PM7 252 – Denture Right No2/3/7", date: "2025-12-11", notes: "Pm7 252 (denture right.)\nFingers. 3 sets.\nNo2\nNo3\nNo7", status: "Complete" },
  { customer: "Protec CB", equipment: "PM7 834 – Denture Right", date: "2025-12-11", notes: "Pm7 834 (denture right)\nPreventative maintenance.\nJust needed clean and lube.\nDid Loader test", status: "Complete" },
  { customer: "Protec CB", equipment: "DWX52D ZEM2776 No1", date: "2025-12-10", notes: "Dwx52d ZEM2776 (NO1)\nXYZ BS NEW\nA GEAR\nB backlash\nTwist.\nDice good.\nGood crowns", status: "Complete" },
  { customer: "Refurbished Units", equipment: "DWX52D ZDJ0203", date: "2025-12-09", notes: "Dwx52d zdj0203\nXyz BS\nFA AXIS\nStandard B axis", status: "Complete" },
  { customer: "Rema Dents", equipment: "DWC50 ZBL1400", date: "2025-12-03", notes: "Dwc50.ZBL1400", status: "Complete" },
  { customer: "Core3d", equipment: "150N02", date: "2025-12-01", notes: "150n02\nFull service.\nZ belt.\nNew spindle\nNew touch setter\n3 new tools sockets.\nClean and lubricant\nNew coolant good pump", status: "Complete" },
  { customer: "Trosvic Seattle", equipment: "350i Pro Loader 697804/1", date: "2025-11-28", notes: "350i pro loader. 697804/1\nDust eaten through alot of mechanical components.\nZ axis ballscrew noisy. Repeatability good.\nX axis ballscrew had to be adjust on ballnut. Recommend new xyz ballscrew.\nNew belts.\nAlignments.\nNew collet\nFull calibration incl. 5 axis\nMain door missing rail.\nZero clamp system worn for dust. (replaced seals.)\nPc slow boot up", status: "Complete" },
  { customer: "Trosvic Seattle", equipment: "52DCI KFD0656", date: "2025-11-27", notes: "Kfd0656\n52dci\nReplaced traverser with Refurbished unit. Too many issues with existing one.\nXyz ballscrews\nCollet\nAxis adjustment.\nNeeds full rotary axis replacement/Rebuild\nNeeds new calibration pins x2\nSend with tools. And 350 parts", status: "Complete" },
  { customer: "Trosvic Seattle", equipment: "52DCI KFD0673", date: "2025-11-26", notes: "Kfd0673\n52dci\nRebuilt existing traverser. Loose and alignments.\nXyz ballscrews\nY axis limit switch\nRotary adjustments.\nRepeatability issues shown by dice.\nAlignment of axis needed\nNeeds full rotary axis replacement/Rebuild", status: "Complete" },
  { customer: "Vhf", equipment: "R5 ID 923345704", date: "2025-11-24", notes: "R5 ID 923345704\nShipped out 2 x e5\nReceived r5.\nMissing some screws from the back\nIonizer faulty.\n2.3vdc output at nozzles\nWent through power supply.\nTested nozzles. Suspect cables.\nReplaced cables with nozzles. 28vdc\nSlight oil residue around nozzles and z axis bellows.\nReassembled with covers. Adjust door.\nInstalled csk screws for back panel.\nArranged pickup/delivery", status: "Complete" },
  { customer: "Aurum Equipment", equipment: "P500 400232", date: "2025-11-19", notes: "P500 400232\nHead not moving. (hinge loose) and switch damaged - adjusted)\nNo Vacuum. Cleaned seal and reseat.", status: "Complete" },
  { customer: "Aurum Equipment", equipment: "Radwell Vacuum Seal Kits (Order)", date: "2025-11-19", notes: "Ordered radwell vacuum seal kits\nArrive mid dec. Mid Jan", status: "Complete" },
  { customer: "Centre St Denture", equipment: "53DC", date: "2025-11-18", notes: "53dc\nEarlier tro assembly\nRigid couplings\nToday z axis BS and touch setter switch\nX axis BS sounds bad.\nCalibration done.\n25nov\nSpace tape side of spindle for alignment", status: "Complete" },
  { customer: "Aurum Equipment", equipment: "P300 200097", date: "2025-11-17", notes: "P300 200097\nNo power,\nPower supply replacement.\nBroken vacuum fitting\nPlatform seal cleanup\nGlue power supply cable", status: "Complete" },
  { customer: "Core3d", equipment: "150No1 – Spindle Swap", date: "2025-11-13", notes: "150no1\nSwapped spindle with no2.\nNew coolant pump", status: "Complete" },
  { customer: "Core3d", equipment: "150N03", date: "2025-11-13", notes: "150n03\nPcb fuses\nAnd coolant pump", status: "Complete" },
  { customer: "FA Machines", equipment: "DWX52D ZDJ0203 – Storage", date: "2025-11-06", notes: "Storage. Swap out ready.\nZdj0203\nXyz balls.\nSwitches\nA/b gears\nWhite fixture clamps.\nRefurbished spindle\nTested with dice and Zr.", status: "Complete" },
  { customer: "Core3d", equipment: "PM7 – DICP Error", date: "2025-11-05", notes: "Pm7 dicp error and lagging.\nMade backup\nReset database\nInput tool info", status: "Complete" },
  { customer: "Core3d", equipment: "Furnace No8", date: "2025-11-03", notes: "Furnace no8\nThermocouple value 0.3\nElements 0.2", status: "Complete" },
  { customer: "Core3d", equipment: "OM2 Left – Spindle", date: "2025-11-03", notes: "Om2 left\nSpindle noisy, failing", status: "Complete" },
  { customer: "Anvarda", equipment: "SN 9105001087", date: "2025-10-29", notes: "9105001087\nNeeds y axis ballscrew\nSuspect z.\nSuspect x", status: "Complete" },
  { customer: "Anvarda", equipment: "SN 910500750", date: "2025-10-29", notes: "910500750\nPm, bad quality.\nZ ballscrew replaced\nY ballscrew replaced\nZ belt replaced.\nCleaned and tensioner all.", status: "Complete" },
  { customer: "Bc Perio", equipment: "350iPlus", date: "2025-10-28", notes: "350iplus service.\nMicro contactors failed needed smacking.\nRelay board didnt work. Need to return with new relays.\nDid service. Good condition. Over heat error. Suspect dirty temp sensor.\nCleaned.", status: "Complete" },
  { customer: "Kh Dental", equipment: "52DCI", date: "2025-10-28", notes: "52dci\nBad quality.\nDamaged y axis cover. Noisy y axis ballscrew.\nReplaced and calibrated", status: "Complete" },
  { customer: "Core3d", equipment: "DWX51 No3 – Spindle", date: "2025-10-20", notes: "Dwx51 no3 spindle fault\nRebuilt.", status: "Complete" },
  { customer: "Aurum Equipment", equipment: "P300 – Vacuum Fitting", date: "2025-10-20", notes: "P300 vacuum fitting", status: "Complete" },
  { customer: "Aurum Equipment", equipment: "Grinder/Plate Sander – Moe", date: "2025-10-20", notes: "Grinder/plate sander for moe\nSwitch fail", status: "Complete" },
  { customer: "Core3d", equipment: "150No4 – Networking", date: "2025-10-20", notes: "150no4 networking issues.\nSetup one drive access for all 150is", status: "Complete" },
  { customer: "Ocean", equipment: "52DCI ZER1510", date: "2025-10-17", notes: "52dci ZER1510\nRebuild.\nNewish spindle supplied earlier.\nXyz BS\nX switch\nZ Switch\nA gear - free (warranty)\nA Twist", status: "Complete" },
  { customer: "Protec Ortho", equipment: "350 No2", date: "2025-10-15", notes: "350no2\nX axis ballscrew from no0\nXyz grey belts", status: "Complete" },
  { customer: "Protec Ortho", equipment: "350 No1 701157", date: "2025-10-15", notes: "350no1 701157\nZ axis pulley flange worn off\nNew pulley. (grey)\nZ grey belt\nX red and black\nY red and black", status: "Complete" },
  { customer: "Protec Ortho", equipment: "350i No0 660555/1", date: "2025-10-15", notes: "350i no0 660555/1\nNew x axis ballscrew (got swapped to no2 due to parts waiting)\nRefurbished spindle (seized)\nNew z belt (grey)\nNew x belt (grey)\nPc shut off half way through job", status: "Complete" },
  { customer: "Core3d", equipment: "Imes 150i No1 – New Spindle", date: "2025-10-14", notes: "Imes 150I number one new spindle.\nNew a axis cable", status: "Complete" },
  { customer: "Core3d", equipment: "PM7 – Disconnect Error", date: "2025-10-14", notes: "Pm7 disconnect error.\nMainboard com board\n48v power supply", status: "Complete" },
];

function isArchived(job) {
  if (job.status !== 'Complete') return false;
  if (!job.date) return false;
  const completed = new Date(job.date);
  const now = new Date();
  const diffDays = (now - completed) / (1000 * 60 * 60 * 24);
  return diffDays > 30;
}

const PRIORITY_CONFIG = {
  Urgent: { color: 'var(--rd)', bg: 'var(--rdd)', border: 'rgba(255,77,106,0.3)', icon: '🔴' },
  High:   { color: 'var(--am)', bg: 'var(--amd)', border: 'rgba(255,176,32,0.3)',  icon: '🟡' },
  Normal: { color: 'var(--txm)', bg: 'transparent', border: 'var(--bdr)',          icon: '⚪' },
  Low:    { color: 'var(--txd)', bg: 'transparent', border: 'var(--bdr)',          icon: '🔵' },
};

function PriorityBadge({ p }) {
  const cfg = PRIORITY_CONFIG[p] || PRIORITY_CONFIG.Normal;
  if (p === 'Normal' || !p) return null;
  return (
    <span style={{
      fontFamily:"'IBM Plex Mono',monospace", fontSize:9, letterSpacing:1,
      padding:'2px 7px', borderRadius:2, fontWeight:500, textTransform:'uppercase',
      display:'inline-block', whiteSpace:'nowrap',
      color: cfg.color, background: cfg.bg, border: `1px solid ${cfg.border}`
    }}>{cfg.icon} {p}</span>
  );
}

function isFollowupOverdue(job) {
  if (!job.followup || !job.followup_date) return false;
  return new Date(job.followup_date) < new Date();
}

function daysUntilFollowup(job) {
  if (!job.followup || !job.followup_date) return null;
  const diff = new Date(job.followup_date) - new Date();
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}


// ── Theme: light by default; dark kept as an option (topbar toggle). ──
const THEME = (() => { try { return localStorage.getItem('axis-theme') || 'light'; } catch { return 'light'; } })();
if (typeof document !== 'undefined') document.documentElement.dataset.theme = THEME;
const CH = THEME === 'dark'
  ? { bg: '#0a0c10', grid: '#1e2a3a', axis: '#5a6a80', zero: '#8a9ab0', tipBg: '#161b24', tipBdr: '#243040', tipTx: '#d0dae8' }
  : { bg: '#ffffff', grid: '#e3e8ee', axis: '#6b7785', zero: '#94a3b8', tipBg: '#ffffff', tipBdr: '#d9e0e8', tipTx: '#1b2430' };
const toggleTheme = () => { try { localStorage.setItem('axis-theme', THEME === 'dark' ? 'light' : 'dark'); } catch {} location.reload(); };

const styles = `
  @import url('https://fonts.googleapis.com/css2?family=Rajdhani:wght@500;600;700&family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@300;400;500&display=swap');
  *{margin:0;padding:0;box-sizing:border-box;}
  :root{
    --bg:#f3f5f8;--sur:#ffffff;--sur2:#f7f9fb;--sur3:#eef2f6;
    --bdr:#d9e0e8;--bdr2:#c6d0db;
    --ac:#0284c7;--ac2:#0369a1;--acd:rgba(2,132,199,0.08);
    --am:#b45309;--amd:rgba(217,119,6,0.12);
    --gr:#15803d;--grd:rgba(22,163,74,0.10);
    --rd:#dc2626;--rdd:rgba(220,38,38,0.08);
    --tx:#1b2430;--txd:#5b6776;--txm:#3f4b5a;
    --sw:200px;
    --bnav-h:62px;
    color-scheme:light;
  }
  [data-theme="dark"]{
    --bg:#0a0c10;--sur:#0f1218;--sur2:#161b24;--sur3:#1c2230;
    --bdr:#1e2a3a;--bdr2:#243040;
    --ac:#00c8ff;--ac2:#0084a8;--acd:rgba(0,200,255,0.08);
    --am:#ffb020;--amd:rgba(255,176,32,0.10);
    --gr:#22d47a;--grd:rgba(34,212,122,0.10);
    --rd:#ff4d6a;--rdd:rgba(255,77,106,0.10);
    --tx:#d0dae8;--txd:#5a6a80;--txm:#8a9ab0;
    color-scheme:dark;
  }
  /* Light v2 (2026-11-01): a touch darker + more colour — navy bars, tinted cards */
  :root:not([data-theme="dark"]){
    --bg:#d8e0ea;--sur:#f4f7fa;--sur2:#e8eef4;--sur3:#dfe7ef;
    --bdr:#bac6d3;--bdr2:#a6b4c4;--txd:#4f5d6e;--txm:#334155;
    --acd:rgba(2,132,199,0.12);
  }
  :root:not([data-theme="dark"]) .topbar, :root:not([data-theme="dark"]) .sidebar, :root:not([data-theme="dark"]) .bnav{
    --tx:#ffffff;--txm:#dbe5f1;--txd:#9fb6d1;--ac:#38bdf8;--ac2:#0ea5e9;--acd:rgba(56,189,248,0.16);
    --am:#fbbf24;--rd:#f87171;--gr:#4ade80;
    --sur2:rgba(255,255,255,0.07);--bdr:rgba(255,255,255,0.12);--bdr2:rgba(255,255,255,0.26);
    color:var(--tx);
  }
  :root:not([data-theme="dark"]) .topbar{background:linear-gradient(90deg,#172b45,#23436b);border-bottom-color:#0f1f33;}
  :root:not([data-theme="dark"]) .sidebar{background:#1d3352;border-right-color:#12243b;}
  :root:not([data-theme="dark"]) .bnav{background:linear-gradient(90deg,#172b45,#23436b);border-top-color:#0f1f33;}
  :root:not([data-theme="dark"]) .ni:hover{color:#fff;}
  :root:not([data-theme="dark"]) .kc{border-width:1px;}
  :root:not([data-theme="dark"]) .kc::before{height:4px;}
  :root:not([data-theme="dark"]) .kc.bl{background:linear-gradient(160deg,#d6e9fb,var(--sur) 65%);}
  :root:not([data-theme="dark"]) .kc.am{background:linear-gradient(160deg,#fbe7c6,var(--sur) 65%);}
  :root:not([data-theme="dark"]) .kc.gr{background:linear-gradient(160deg,#d3f2dd,var(--sur) 65%);}
  :root:not([data-theme="dark"]) .kc.rd{background:linear-gradient(160deg,#fbd9d9,var(--sur) 65%);}
  :root:not([data-theme="dark"]) .panel{box-shadow:0 1px 3px rgba(16,24,40,.10);}
  :root:not([data-theme="dark"]) .ph{background:linear-gradient(90deg,#e1eaf4,var(--sur));border-bottom-color:var(--bdr);}
  :root:not([data-theme="dark"]) .bp{color:#fff;}
  :root:not([data-theme="dark"]) .bp:hover{background:var(--ac2);}
  :root:not([data-theme="dark"]) .topbar, :root:not([data-theme="dark"]) .sidebar{box-shadow:0 1px 3px rgba(16,24,40,.06);}
  .theme-toggle{background:none;border:1px solid var(--bdr2);border-radius:6px;color:var(--txm);font-size:16px;width:38px;height:36px;display:flex;align-items:center;justify-content:center;cursor:pointer;flex-shrink:0;}
  html,body{background:var(--bg);font-family:'IBM Plex Sans',sans-serif;color:var(--tx);min-height:100vh;-webkit-text-size-adjust:100%;overflow-x:hidden;max-width:100vw;}
  .app{display:flex;flex-direction:column;min-height:100vh;min-height:100dvh;overflow-x:hidden;max-width:100vw;}
  .topbar{height:52px;background:var(--sur);border-bottom:1px solid var(--bdr);display:flex;align-items:center;padding:0 16px;gap:8px;position:sticky;top:0;z-index:20;}
  .logo{font-family:'Rajdhani',sans-serif;font-weight:700;font-size:17px;letter-spacing:2px;color:var(--ac);white-space:nowrap;}
  .logo-sub{font-family:'IBM Plex Mono',monospace;font-size:9px;color:var(--txd);letter-spacing:2px;}
  .topbar-spacer{flex:1;}
  .btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:0 14px;height:36px;border-radius:4px;font-size:12px;font-weight:600;letter-spacing:.5px;cursor:pointer;border:1px solid;font-family:'Rajdhani',sans-serif;text-transform:uppercase;white-space:nowrap;-webkit-tap-highlight-color:transparent;touch-action:manipulation;}
  .bp{background:var(--ac);color:#000;border-color:var(--ac);}
  .bp:hover{background:#33d4ff;}
  .bg{background:transparent;color:var(--txm);border-color:var(--bdr2);}
  .bg:hover{color:var(--tx);border-color:var(--ac);}
  .bd{background:var(--rdd);color:var(--rd);border-color:rgba(255,77,106,0.3);}
  .bimport{background:rgba(255,176,32,0.15);color:var(--am);border-color:rgba(255,176,32,0.4);}
  .bimport:hover{background:rgba(255,176,32,0.25);}
  .bfollowup{background:rgba(34,212,122,0.12);color:var(--gr);border-color:rgba(34,212,122,0.3);}
  .bfollowup:hover{background:rgba(34,212,122,0.22);}
  .bs{height:30px;padding:0 9px;font-size:10px;}
  .body{display:flex;flex:1;}
  .sidebar{width:var(--sw);background:var(--sur);border-right:1px solid var(--bdr);display:flex;flex-direction:column;position:fixed;top:52px;bottom:0;left:0;z-index:4;overflow-y:auto;}
  .nl{font-family:'IBM Plex Mono',monospace;font-size:9px;color:var(--txd);letter-spacing:2px;padding:14px 14px 6px;text-transform:uppercase;}
  .ni{display:flex;align-items:center;gap:10px;padding:10px 14px;font-size:13px;font-weight:500;color:var(--txm);cursor:pointer;transition:all .15s;border-left:2px solid transparent;min-height:44px;}
  .ni:hover{background:var(--sur2);color:var(--tx);}
  .ni.active{background:var(--acd);color:var(--ac);border-left-color:var(--ac);}
  .sf{margin-top:auto;padding:14px;border-top:1px solid var(--bdr);}
  .up{display:flex;align-items:center;gap:8px;padding:8px;background:var(--sur2);border-radius:4px;border:1px solid var(--bdr);}
  .ua{width:26px;height:26px;border-radius:50%;background:var(--ac2);font-family:'Rajdhani',sans-serif;font-weight:700;font-size:11px;color:white;display:flex;align-items:center;justify-content:center;}
  .main{margin-left:var(--sw);flex:1;padding:20px;padding-bottom:30px;min-width:0;}
  .kgrid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:20px;}
  .kc{background:var(--sur);border:1px solid var(--bdr);border-radius:6px;padding:14px 16px;position:relative;overflow:hidden;cursor:pointer;transition:border-color .15s;}
  .kc:hover{border-color:var(--bdr2);}
  .kc.selected{border-color:var(--ac);}
  .kc::before{content:'';position:absolute;top:0;left:0;right:0;height:2px;}
  .kc.bl::before{background:var(--ac);}
  .kc.am::before{background:var(--am);}
  .kc.gr::before{background:var(--gr);}
  .kc.rd::before{background:var(--rd);}
  .kl{font-family:'IBM Plex Mono',monospace;font-size:9px;color:var(--txd);letter-spacing:2px;text-transform:uppercase;margin-bottom:6px;}
  .kv{font-family:'Rajdhani',sans-serif;font-size:30px;font-weight:700;line-height:1;}
  .kc.bl .kv{color:var(--ac);}
  .kc.am .kv{color:var(--am);}
  .kc.gr .kv{color:var(--gr);}
  .kc.rd .kv{color:var(--rd);}
  .ks{font-size:11px;color:var(--txd);margin-top:4px;}
  .panel{background:var(--sur);border:1px solid var(--bdr);border-radius:6px;overflow:hidden;margin-bottom:16px;}
  .ph{padding:12px 16px;border-bottom:1px solid var(--bdr);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}
  .pt{font-family:'Rajdhani',sans-serif;font-weight:600;font-size:13px;letter-spacing:1px;text-transform:uppercase;}
  .pa{font-family:'IBM Plex Mono',monospace;font-size:10px;color:var(--ac);cursor:pointer;}
  .tbl{width:100%;overflow-x:auto;}
  .tr{display:grid;align-items:center;padding:10px 16px;border-bottom:1px solid var(--bdr);transition:background .1s;}
  .tr:not(.hdr){cursor:pointer;}
  .tr:not(.hdr):hover{background:var(--sur2);}
  .tr.hdr{padding:8px 16px;}
  .cl{font-family:'IBM Plex Mono',monospace;font-size:9px;color:var(--txd);letter-spacing:2px;text-transform:uppercase;}
  .ci{font-family:'IBM Plex Mono',monospace;font-size:11px;color:var(--ac);}
  .cm{font-size:13px;font-weight:500;}
  .cs{font-size:11px;color:var(--txd);margin-top:1px;}
  .cd{font-size:12px;color:var(--txm);}
  .cn{font-family:'IBM Plex Mono',monospace;font-size:10px;color:var(--txm);}
  .cv{font-family:'Rajdhani',sans-serif;font-weight:600;font-size:14px;}
  .st{font-family:'IBM Plex Mono',monospace;font-size:9px;letter-spacing:1px;padding:2px 7px;border-radius:2px;font-weight:500;text-transform:uppercase;display:inline-block;white-space:nowrap;}
  .st.Dispatched{background:var(--acd);color:var(--ac);border:1px solid rgba(0,200,255,0.2);}
  .st.InProgress{background:var(--amd);color:var(--am);border:1px solid rgba(255,176,32,0.2);}
  .st.Complete{background:var(--grd);color:var(--gr);border:1px solid rgba(34,212,122,0.2);}
  .st.Pending{background:rgba(90,106,128,0.15);color:var(--txd);border:1px solid var(--bdr);}
  .st.Available{background:var(--grd);color:var(--gr);border:1px solid rgba(34,212,122,0.2);}
  .st.Busy{background:var(--amd);color:var(--am);border:1px solid rgba(255,176,32,0.2);}
  .st.Offline{background:rgba(90,106,128,0.15);color:var(--txd);border:1px solid var(--bdr);}
  .st.Archived{background:rgba(90,106,128,0.12);color:#4a5a70;border:1px solid var(--bdr);}
  .mbg{position:fixed;inset:0;width:100vw;background:rgba(0,0,0,0.80);z-index:50;display:flex;align-items:center;justify-content:center;padding:16px;-webkit-overflow-scrolling:touch;overflow:hidden;}
  .modal{background:var(--sur);border:1px solid var(--bdr2);border-radius:8px;width:100%;max-width:500px;max-height:90vh;overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch;box-sizing:border-box;}
  .mh{padding:14px 18px;border-bottom:1px solid var(--bdr);display:flex;align-items:center;justify-content:space-between;position:sticky;top:0;background:var(--sur);z-index:1;}
  .mt{font-family:'Rajdhani',sans-serif;font-weight:600;font-size:15px;letter-spacing:1px;text-transform:uppercase;}
  .mc{background:none;border:none;color:var(--txd);font-size:24px;cursor:pointer;line-height:1;width:44px;height:44px;display:flex;align-items:center;justify-content:center;-webkit-tap-highlight-color:transparent;}
  .mc:hover{color:var(--tx);}
  .mb{padding:16px;}
  .mf{padding:12px 16px;border-top:1px solid var(--bdr);display:flex;gap:10px;justify-content:flex-end;position:sticky;bottom:0;background:var(--sur);}
  .fg{margin-bottom:14px;}
  .fl{font-family:'IBM Plex Mono',monospace;font-size:9px;color:var(--txd);letter-spacing:1px;text-transform:uppercase;margin-bottom:5px;display:block;}
  .fi,.fsl,.fta{width:100%;background:var(--sur2);border:1px solid var(--bdr);border-radius:4px;padding:10px 12px;color:var(--tx);font-family:'IBM Plex Sans',sans-serif;font-size:16px;-webkit-appearance:none;appearance:none;}
  .fi:focus,.fsl:focus,.fta:focus{outline:none;border-color:var(--ac);}
  .fsl{cursor:pointer;}
  .fta{resize:vertical;min-height:70px;font-size:16px;}
  .fr{display:grid;grid-template-columns:1fr 1fr;gap:12px;}
  .tgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px;padding:14px;}
  .tc{background:var(--sur2);border:1px solid var(--bdr);border-radius:6px;padding:14px;}
  .tav{width:38px;height:38px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-family:'Rajdhani',sans-serif;font-weight:700;font-size:13px;border:2px solid;flex-shrink:0;}
  .tav.Available{background:var(--grd);color:var(--gr);border-color:rgba(34,212,122,0.3);}
  .tav.Busy{background:var(--amd);color:var(--am);border-color:rgba(255,176,32,0.3);}
  .tav.Offline{background:rgba(90,106,128,0.15);color:var(--txd);border-color:var(--bdr);}
  .cg{display:grid;grid-template-columns:repeat(7,1fr);gap:2px;padding:14px;}
  .cdl{font-family:'IBM Plex Mono',monospace;font-size:9px;color:var(--txd);text-align:center;padding:4px 0;letter-spacing:1px;}
  .cd2{min-height:72px;background:var(--sur2);border:1px solid var(--bdr);border-radius:4px;padding:5px;cursor:pointer;transition:border-color .15s;}
  .cd2:hover{border-color:var(--bdr2);}
  .cd2.today{border-color:var(--ac);}
  .cd2.has-note{border-color:rgba(255,176,32,0.4);}
  .cdn{font-family:'IBM Plex Mono',monospace;font-size:9px;color:var(--txm);margin-bottom:3px;}
  .cdn.tn{color:var(--ac);font-weight:700;}
  .cj{font-size:8px;padding:1px 4px;border-radius:2px;margin-bottom:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
  .cj.Dispatched{background:var(--acd);color:var(--ac);}
  .cj.InProgress{background:var(--amd);color:var(--am);}
  .cj.Pending{background:rgba(90,106,128,0.15);color:var(--txd);}
  .cj.Complete{background:var(--grd);color:var(--gr);}
  .note-dot{width:5px;height:5px;border-radius:50%;background:var(--am);display:inline-block;margin-left:3px;vertical-align:middle;flex-shrink:0;}
  .empty{padding:40px;text-align:center;color:var(--txd);font-size:13px;}
  .ei{font-size:28px;margin-bottom:10px;}
  .loading{display:flex;align-items:center;justify-content:center;padding:40px;color:var(--txd);font-family:'IBM Plex Mono',monospace;font-size:12px;gap:10px;}
  .spin{width:14px;height:14px;border:2px solid var(--bdr2);border-top-color:var(--ac);border-radius:50%;animation:spin .7s linear infinite;flex-shrink:0;}
  .toast{position:fixed;bottom:80px;left:50%;transform:translateX(-50%);background:var(--sur2);border:1px solid var(--bdr2);border-radius:6px;padding:9px 18px;font-family:'IBM Plex Mono',monospace;font-size:11px;z-index:200;white-space:pre-wrap;max-width:min(92vw,440px);text-align:center;line-height:1.45;pointer-events:none;}
  .toast.bad{border-color:rgba(255,77,106,0.55);color:#ff8fa3;}
  .g2{display:grid;grid-template-columns:1fr 1fr;gap:14px;}
  .job-card{background:var(--sur);border:1px solid var(--bdr);border-radius:8px;padding:14px;margin-bottom:10px;position:relative;overflow:hidden;}
  .job-card::before{content:'';position:absolute;left:0;top:0;bottom:0;width:3px;}
  .job-card.InProgress::before{background:var(--am);}
  .job-card.Dispatched::before{background:var(--ac);}
  .job-card.Pending::before{background:var(--txd);}
  .job-card.Complete::before{background:var(--gr);}
  .job-card.Urgent::before{background:var(--rd);}
  .job-card-header{display:flex;align-items:flex-start;justify-content:space-between;margin-bottom:8px;gap:8px;}
  .job-card-id{font-family:'IBM Plex Mono',monospace;font-size:10px;color:var(--ac);margin-bottom:3px;}
  .job-card-customer{font-size:15px;font-weight:600;line-height:1.3;}
  .job-card-equip{font-size:12px;color:var(--txd);margin-top:2px;}
  .job-card-meta{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;}
  .job-card-tag{font-family:'IBM Plex Mono',monospace;font-size:10px;color:var(--txm);background:var(--sur2);padding:3px 8px;border-radius:3px;border:1px solid var(--bdr);}
  .job-card-actions{display:flex;gap:8px;margin-top:10px;padding-top:10px;border-top:1px solid var(--bdr);}
  .bnav{display:none;position:fixed;bottom:0;left:0;right:0;background:var(--sur);border-top:1px solid var(--bdr);z-index:30;padding-bottom:env(safe-area-inset-bottom,8px);}
  .bnav-inner{display:flex;justify-content:space-around;}
  .bnav-item{display:flex;flex-direction:column;align-items:center;gap:2px;padding:8px 4px 4px;cursor:pointer;flex:1;position:relative;min-height:52px;-webkit-tap-highlight-color:transparent;}
  .bnav-icon{font-size:20px;line-height:1;}
  .bnav-label{font-family:'IBM Plex Mono',monospace;font-size:8px;color:var(--txd);letter-spacing:.5px;text-transform:uppercase;}
  .bnav-item.active .bnav-icon{filter:drop-shadow(0 0 4px var(--ac));}
  .bnav-item.active .bnav-label{color:var(--ac);}
  .bnav-badge{position:absolute;top:4px;right:6px;background:var(--rd);color:white;font-size:9px;font-weight:700;font-family:'IBM Plex Mono',monospace;padding:1px 5px;border-radius:8px;min-width:16px;text-align:center;}
  .mob-section{display:flex;align-items:center;justify-content:space-between;margin:14px 0 8px;}
  .mob-section-title{font-family:'Rajdhani',sans-serif;font-weight:600;font-size:13px;letter-spacing:1px;text-transform:uppercase;color:var(--txm);}
  .mob-section-count{font-family:'IBM Plex Mono',monospace;font-size:10px;color:var(--ac);}
  .mob-kpi-row{display:flex;gap:8px;margin-bottom:14px;overflow-x:auto;padding-bottom:2px;-webkit-overflow-scrolling:touch;}
  .mob-kpi-row::-webkit-scrollbar{display:none;}
  .mob-kpi{background:var(--sur);border:1px solid var(--bdr);border-radius:6px;padding:10px 12px;flex-shrink:0;min-width:80px;position:relative;overflow:hidden;cursor:pointer;transition:border-color .15s;-webkit-tap-highlight-color:transparent;}
  .mob-kpi.selected{border-color:var(--ac);box-shadow:0 0 0 1px var(--ac);}
  .mob-kpi::before{content:'';position:absolute;top:0;left:0;right:0;height:2px;}
  .mob-kpi.bl::before{background:var(--ac);}
  .mob-kpi.am::before{background:var(--am);}
  .mob-kpi.rd::before{background:var(--rd);}
  .mob-kpi.gr::before{background:var(--gr);}
  .mob-kpi .kl{font-size:8px;}
  .mob-kpi .kv{font-size:22px;}
  .mob-kpi.bl .kv{color:var(--ac);}
  .mob-kpi.am .kv{color:var(--am);}
  .mob-kpi.rd .kv{color:var(--rd);}
  .mob-kpi.gr .kv{color:var(--gr);}
  .filter-bar{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;padding:8px 12px;background:var(--sur);border:1px solid var(--bdr);border-radius:6px;}
  .filter-label{font-family:'IBM Plex Mono',monospace;font-size:10px;color:var(--ac);letter-spacing:1px;}
  .filter-clear{font-family:'IBM Plex Mono',monospace;font-size:10px;color:var(--txd);cursor:pointer;padding:4px 10px;border:1px solid var(--bdr);border-radius:3px;min-height:32px;-webkit-tap-highlight-color:transparent;}
  .detail-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:16px;}
  .detail-label{font-family:'IBM Plex Mono',monospace;font-size:9px;color:var(--txd);letter-spacing:2px;text-transform:uppercase;margin-bottom:4px;}
  .detail-value{font-size:13px;color:var(--tx);}
  .import-modal{background:var(--sur);border:1px solid var(--bdr2);border-radius:8px;width:100%;max-width:620px;max-height:90vh;overflow-y:auto;}
  .import-row{display:grid;grid-template-columns:24px 1fr 100px 80px;align-items:center;gap:8px;padding:8px 14px;border-bottom:1px solid var(--bdr);font-size:12px;}
  .import-row:hover{background:var(--sur2);}
  .import-check{width:18px;height:18px;accent-color:var(--ac);cursor:pointer;}
  .cal-note-panel{background:var(--sur);border:1px solid var(--bdr2);border-radius:8px;padding:16px;margin-top:12px;}
  .cal-note-header{display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;}
  .cal-note-date{font-family:'Rajdhani',sans-serif;font-weight:700;font-size:14px;letter-spacing:1px;color:var(--ac);}
  .cal-note-close{background:none;border:none;color:var(--txd);font-size:22px;cursor:pointer;line-height:1;padding:0;width:44px;height:44px;display:flex;align-items:center;justify-content:center;-webkit-tap-highlight-color:transparent;}
  .cal-note-ta{width:100%;background:var(--sur2);border:1px solid var(--bdr);border-radius:4px;padding:10px 12px;color:var(--tx);font-family:'IBM Plex Sans',sans-serif;font-size:16px;resize:vertical;min-height:100px;line-height:1.6;}
  .cal-note-ta:focus{outline:none;border-color:var(--ac);}
  .cal-note-actions{display:flex;gap:8px;margin-top:10px;justify-content:flex-end;flex-wrap:wrap;}
  .cal-note-saved{font-family:'IBM Plex Mono',monospace;font-size:10px;color:var(--gr);align-self:center;margin-right:auto;}
  .focus-panel{background:linear-gradient(135deg,rgba(0,200,255,0.06) 0%,rgba(255,176,32,0.04) 100%);border:1px solid var(--bdr2);border-radius:8px;margin-bottom:16px;overflow:hidden;}
  .focus-header{padding:12px 16px;border-bottom:1px solid var(--bdr);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}
  .focus-title{font-family:'Rajdhani',sans-serif;font-weight:700;font-size:14px;letter-spacing:2px;text-transform:uppercase;color:var(--ac);}
  .focus-date{font-family:'IBM Plex Mono',monospace;font-size:10px;color:var(--txd);}
  .focus-body{display:grid;grid-template-columns:1fr 1fr;}
  .focus-col{padding:12px 14px;}
  .focus-col:first-child{border-right:1px solid var(--bdr);}
  .focus-col-title{font-family:'IBM Plex Mono',monospace;font-size:9px;color:var(--txd);letter-spacing:2px;text-transform:uppercase;margin-bottom:8px;}
  .focus-item{display:flex;align-items:flex-start;gap:8px;padding:8px;border-radius:5px;margin-bottom:6px;border:1px solid var(--bdr);background:var(--sur);cursor:pointer;transition:border-color .15s;-webkit-tap-highlight-color:transparent;}
  .focus-item:hover{border-color:var(--bdr2);}
  .focus-item.urgent{border-color:rgba(255,77,106,0.3);background:var(--rdd);}
  .focus-item.high{border-color:rgba(255,176,32,0.25);background:var(--amd);}
  .focus-item.overdue{border-color:rgba(255,77,106,0.4);background:rgba(255,77,106,0.08);}
  .focus-item-dot{width:8px;height:8px;border-radius:50%;flex-shrink:0;margin-top:4px;}
  .focus-item-dot.urgent{background:var(--rd);}
  .focus-item-dot.high{background:var(--am);}
  .focus-item-dot.followup{background:var(--gr);}
  .focus-item-dot.overdue{background:var(--rd);}
  .focus-item-info{flex:1;min-width:0;}
  .focus-item-customer{font-size:12px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
  .focus-item-sub{font-size:10px;color:var(--txd);margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
  .focus-empty{padding:14px;text-align:center;color:var(--txd);font-size:11px;font-family:'IBM Plex Mono',monospace;}
  .followup-pill{display:inline-flex;align-items:center;gap:4px;font-family:'IBM Plex Mono',monospace;font-size:9px;padding:2px 7px;border-radius:10px;border:1px solid;white-space:nowrap;}
  .followup-pill.due{color:var(--am);border-color:rgba(255,176,32,0.3);background:var(--amd);}
  .followup-pill.overdue{color:var(--rd);border-color:rgba(255,77,106,0.3);background:var(--rdd);}
  .followup-pill.done{color:var(--gr);border-color:rgba(34,212,122,0.3);background:var(--grd);}
  .followup-card{background:var(--sur);border:1px solid var(--bdr);border-radius:8px;padding:14px;margin-bottom:10px;position:relative;overflow:hidden;}
  .followup-card::before{content:'';position:absolute;left:0;top:0;bottom:0;width:3px;}
  .followup-card.overdue::before{background:var(--rd);}
  .followup-card.today::before{background:var(--am);}
  .followup-card.upcoming::before{background:var(--ac);}
  @keyframes spin{to{transform:rotate(360deg);}}

  /* ── Voice Log Panel ── */
  .vl-overlay{position:fixed;inset:0;background:rgba(0,0,0,0.87);z-index:60;display:flex;align-items:flex-end;justify-content:center;}
  .vl-panel{background:var(--sur);border:1px solid var(--bdr2);border-radius:16px 16px 0 0;width:100%;max-width:600px;max-height:92vh;overflow-y:auto;padding-bottom:env(safe-area-inset-bottom,16px);}
  .vl-header{padding:16px 18px;border-bottom:1px solid var(--bdr);display:flex;align-items:center;justify-content:space-between;}
  .vl-title{font-family:'Rajdhani',sans-serif;font-weight:700;font-size:17px;letter-spacing:2px;text-transform:uppercase;color:var(--ac);}
  .vl-body{padding:18px;}
  .vl-mic-wrap{display:flex;flex-direction:column;align-items:center;gap:14px;padding:16px 0;}
  .vl-mic-btn{width:80px;height:80px;border-radius:50%;border:none;cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:34px;transition:all .2s;-webkit-tap-highlight-color:transparent;touch-action:manipulation;}
  .vl-mic-btn.idle{background:rgba(0,200,255,0.12);border:2px solid rgba(0,200,255,0.3);}
  .vl-mic-btn.idle:hover,.vl-mic-btn.idle:active{background:rgba(0,200,255,0.22);}
  .vl-mic-btn.recording{background:var(--rdd);border:2px solid var(--rd);animation:vl-pulse 1.5s ease-in-out infinite;}
  .vl-mic-btn.processing{background:rgba(255,176,32,0.12);border:2px solid rgba(255,176,32,0.3);cursor:not-allowed;}
  @keyframes vl-pulse{0%,100%{box-shadow:0 0 0 0 rgba(255,77,106,0.5);}50%{box-shadow:0 0 0 18px rgba(255,77,106,0);}}
  .vl-status{font-family:'IBM Plex Mono',monospace;font-size:10px;color:var(--txd);letter-spacing:2px;text-transform:uppercase;text-align:center;}
  .vl-status.recording{color:var(--rd);}
  .vl-status.processing{color:var(--am);}
  .vl-transcript{width:100%;background:var(--sur2);border:1px solid var(--bdr);border-radius:6px;padding:12px;color:var(--tx);font-family:'IBM Plex Sans',sans-serif;font-size:15px;resize:vertical;min-height:100px;line-height:1.6;margin-bottom:12px;box-sizing:border-box;}
  .vl-transcript:focus{outline:none;border-color:var(--ac);}
  .vl-tips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:14px;}
  .vl-tip{font-family:'IBM Plex Mono',monospace;font-size:9px;color:var(--txd);background:var(--sur2);border:1px solid var(--bdr);border-radius:4px;padding:5px 9px;letter-spacing:.5px;cursor:pointer;-webkit-tap-highlight-color:transparent;transition:all .15s;}
  .vl-tip:active,.vl-tip:hover{border-color:var(--ac);color:var(--ac);}
  .vl-result{background:linear-gradient(135deg,rgba(0,200,255,0.06),rgba(34,212,122,0.04));border:1px solid var(--bdr2);border-radius:8px;padding:14px;margin-bottom:14px;}
  .vl-result-row{display:flex;justify-content:space-between;align-items:center;padding:7px 0;border-bottom:1px solid var(--bdr);gap:10px;}
  .vl-result-row:last-child{border-bottom:none;}
  .vl-result-label{font-family:'IBM Plex Mono',monospace;font-size:9px;color:var(--txd);letter-spacing:2px;text-transform:uppercase;flex-shrink:0;}
  .vl-result-value{font-size:13px;color:var(--tx);text-align:right;font-weight:500;}
  .vl-actions{display:flex;gap:10px;}
  .vl-actions .btn{flex:1;height:50px;font-size:13px;}
  .vl-divider{display:flex;align-items:center;gap:10px;margin:12px 0;color:var(--txd);font-family:'IBM Plex Mono',monospace;font-size:9px;letter-spacing:2px;}
  .vl-divider::before,.vl-divider::after{content:'';flex:1;height:1px;background:var(--bdr);}

  /* ── Diagnostics Panel ── */
  .diag-report-card{background:var(--sur2);border:1px solid var(--bdr);border-radius:6px;padding:12px;margin-bottom:10px;}
  .diag-report-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;}
  .diag-ta{width:100%;background:var(--sur3);border:1px solid var(--bdr);border-radius:4px;padding:10px 12px;color:var(--tx);font-family:'IBM Plex Mono',monospace;font-size:11px;resize:vertical;min-height:120px;line-height:1.5;}
  .diag-ta:focus{outline:none;border-color:var(--ac);}
  .diag-meta{display:flex;gap:10px;flex-wrap:wrap;margin-top:8px;font-family:'IBM Plex Mono',monospace;font-size:10px;color:var(--txd);}
  .diag-flag{border-radius:6px;padding:10px 12px;margin-bottom:8px;border:1px solid;}
  .diag-flag.bad{background:var(--rdd);border-color:rgba(255,77,106,0.35);}
  .diag-flag.ok{background:var(--grd);border-color:rgba(34,212,122,0.3);}
  .diag-flag.info{background:var(--sur2);border-color:var(--bdr);}
  .diag-flag-title{font-family:'Rajdhani',sans-serif;font-weight:700;font-size:13px;letter-spacing:.5px;margin-bottom:3px;}
  .diag-flag.bad .diag-flag-title{color:var(--rd);}
  .diag-flag.ok .diag-flag-title{color:var(--gr);}
  .diag-flag-desc{font-size:12px;color:var(--tx);line-height:1.5;margin-bottom:4px;}
  .diag-flag-action{font-size:11px;color:var(--txm);font-style:italic;}
  .diag-dice-grid{display:grid;grid-template-columns:100px repeat(2,1fr);gap:8px;align-items:center;}

  /* ── RESPONSIVE ── */
  @media(max-width:900px){
    .kgrid{grid-template-columns:repeat(2,1fr);}
    .g2{grid-template-columns:1fr;}
    .focus-body{grid-template-columns:1fr;}
    .focus-col:first-child{border-right:none;border-bottom:1px solid var(--bdr);}
    .fr{grid-template-columns:1fr;}
  }
  @media(max-width:640px){
    :root{--sw:0px;}
    .sidebar{display:none;}
    .main{margin-left:0;padding:12px;padding-bottom:calc(var(--bnav-h) + env(safe-area-inset-bottom,8px) + 8px);}
    .bnav{display:block;}
    .topbar{padding:0 12px;gap:6px;}
    .logo-sub{display:none;}
    .topbar-overdue{font-size:9px;padding:4px 8px;}
    .kgrid{display:none;}
    .desktop-table{display:none;}
    .mobile-cards{display:block;}
    .mbg{padding:0;align-items:flex-end;}
    .modal{max-width:100%;max-height:92vh;border-radius:16px 16px 0 0;border-left:none;border-right:none;border-bottom:none;}
    .import-modal{max-width:100%;max-height:92vh;border-radius:16px 16px 0 0;border-left:none;border-right:none;border-bottom:none;}
    .mh{padding:14px 16px;}
    .mb{padding:14px;}
    .mf{padding:12px 14px;gap:8px;}
    .mf .btn{flex:1;height:44px;font-size:13px;}
    .detail-grid{grid-template-columns:1fr;}
    .fr{grid-template-columns:1fr;}
    .btn{min-height:40px;}
    .ni{min-height:48px;}
    .focus-body{grid-template-columns:1fr;}
    .focus-col:first-child{border-right:none;border-bottom:1px solid var(--bdr);}
  }
  @media(min-width:641px){
    .mobile-cards{display:none;}
    .mob-kpi-row{display:none;}
    .mob-section{display:none;}
    .filter-bar{display:none;}
    .mobile-only{display:none;}
  }
  @media(max-width:640px){
    .desktop-only{display:none !important;}
  }
`;

function StBadge({s}){return <span className={"st "+(s||'Pending').replace(' ','')}>{s||'Pending'}</span>;}
function Toast({toast}){
  if (!toast || !toast.text) return null;
  return <div className={`toast${toast.kind === 'bad' ? ' bad' : ''}`}>{toast.text}</div>;
}
function Loading(){return <div className="loading"><div className="spin"/>Loading...</div>;}

function Modal({title,onClose,onSave,saveLabel,children}){
  return(
    <div className="mbg" onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div className="modal">
        <div className="mh"><div className="mt">{title}</div><button className="mc" onClick={onClose}>×</button></div>
        <div className="mb">{children}</div>
        <div className="mf"><button className="btn bg" onClick={onClose}>Cancel</button><button className="btn bp" onClick={onSave}>{saveLabel||'Save'}</button></div>
      </div>
    </div>
  );
}

// ── Voice Log Component ───────────────────────────────────────────────────────
function VoiceLog({ onClose, onJobCreated }) {
  const [mode, setMode] = useState('idle');
  const [transcript, setTranscript] = useState('');
  const [parsed, setParsed] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const recognitionRef = useRef(null);

  const WEBHOOK = 'https://axis-plaud-webhook.vercel.app/api/plaud-webhook';
  const SECRET = 'axisdevon2026';
  const tips = ['New job, ','Reminder, ','Quote for ','Parts needed: ','Follow up ','Edit job, '];

  const startRecording = () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    setMode('recording');
    setTranscript('');
    if (!SR) return;
    const rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-CA';
    let final = '';
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) final += e.results[i][0].transcript + ' ';
        else interim = e.results[i][0].transcript;
      }
      setTranscript(final + interim);
    };
    rec.onerror = () => { setMode('idle'); setTranscript(final); };
    rec.onend = () => { setTranscript(t => t || final); };
    rec.start();
    recognitionRef.current = rec;
  };

  const stopRecording = () => {
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    setMode('idle');
  };

  const processTranscript = async () => {
    const text = transcript.trim();
    if (!text) return;
    setMode('processing');
    setErrorMsg('');
    try {
      const res = await fetch(WEBHOOK, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-webhook-secret': SECRET },
        body: JSON.stringify({ transcript: text })
      });
      const data = await res.json();
      if (data.success) {
        setParsed({ job_id: data.job_id, customer: data.customer || 'Unknown', machine: data.machine || '—', status: data.status || 'Pending', transcript: text });
        setMode('result');
        onJobCreated && onJobCreated();
      } else {
        throw new Error(data.error || 'Processing failed');
      }
    } catch (err) {
      setErrorMsg(err.message);
      setMode('error');
    }
  };

  const reset = () => { setMode('idle'); setTranscript(''); setParsed(null); setErrorMsg(''); };

  return (
    <div className="vl-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="vl-panel">
        <div className="vl-header">
          <div>
            <div className="vl-title">🎙 Voice Log</div>
            <div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:9,color:'var(--txd)',letterSpacing:2,marginTop:2}}>SPEAK → AXIS CRM</div>
          </div>
          <button className="mc" onClick={onClose}>×</button>
        </div>
        <div className="vl-body">

          {mode === 'result' && parsed && (<>
            <div style={{textAlign:'center',marginBottom:16}}>
              <div style={{fontSize:40,marginBottom:8}}>✅</div>
              <div style={{fontFamily:"'Rajdhani',sans-serif",fontWeight:700,fontSize:16,color:'var(--gr)',letterSpacing:1}}>JOB CREATED IN AXIS</div>
            </div>
            <div className="vl-result">
              <div className="vl-result-row"><div className="vl-result-label">Customer</div><div className="vl-result-value">{parsed.customer}</div></div>
              <div className="vl-result-row"><div className="vl-result-label">Machine</div><div className="vl-result-value" style={{color:'var(--ac)'}}>{parsed.machine}</div></div>
              <div className="vl-result-row"><div className="vl-result-label">Status</div><div className="vl-result-value"><StBadge s={parsed.status}/></div></div>
              <div className="vl-result-row"><div className="vl-result-label">Job ID</div><div className="vl-result-value" style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:11,color:'var(--txd)'}}>{parsed.job_id}</div></div>
            </div>
            <div style={{fontSize:12,color:'var(--txd)',lineHeight:1.6,background:'var(--sur2)',padding:'10px 12px',borderRadius:6,border:'1px solid var(--bdr)',marginBottom:14,fontStyle:'italic'}}>
              "{parsed.transcript}"
            </div>
            <div className="vl-actions">
              <button className="btn bg" onClick={reset}>+ Another</button>
              <button className="btn bp" onClick={onClose}>Done ✓</button>
            </div>
          </>)}

          {mode === 'error' && (<>
            <div style={{textAlign:'center',padding:'20px 0'}}>
              <div style={{fontSize:36,marginBottom:10}}>⚠️</div>
              <div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:11,color:'var(--rd)',letterSpacing:1,marginBottom:16,lineHeight:1.5}}>{errorMsg}</div>
            </div>
            <div className="vl-actions">
              <button className="btn bg" onClick={reset}>Try Again</button>
              <button className="btn bg" onClick={onClose}>Close</button>
            </div>
          </>)}

          {(mode === 'idle' || mode === 'recording' || mode === 'processing') && (<>
            <div className="vl-mic-wrap">
              <button
                className={`vl-mic-btn ${mode === 'recording' ? 'recording' : mode === 'processing' ? 'processing' : 'idle'}`}
                onClick={mode === 'recording' ? stopRecording : mode === 'idle' ? startRecording : undefined}
                disabled={mode === 'processing'}
              >
                {mode === 'recording' ? '⏹' : mode === 'processing' ? '⏳' : '🎙'}
              </button>
              <div className={`vl-status ${mode}`}>
                {mode === 'recording' ? '● RECORDING — TAP TO STOP' : mode === 'processing' ? 'PROCESSING WITH AI...' : 'TAP MIC TO SPEAK'}
              </div>
            </div>

            <div className="vl-divider">OR TYPE YOUR COMMAND</div>

            <div className="vl-tips">
              {tips.map(t => <div key={t} className="vl-tip" onClick={() => setTranscript(p => p + t)}>{t.trim()}</div>)}
            </div>

            <textarea
              className="vl-transcript"
              placeholder={'Say or type your command...\n\n"New job, Astro Dental Lab, Roland DWX-51, poor milling quality"\n"Reminder, quote Centre St Denture on DWX-53DC"\n"Replaced spindle bearing, follow up Thursday"'}
              value={transcript}
              onChange={e => setTranscript(e.target.value)}
            />

            <div className="vl-actions">
              <button className="btn bg" onClick={onClose}>Cancel</button>
              <button className="btn bp" onClick={processTranscript} disabled={!transcript.trim() || mode === 'processing'}>
                {mode === 'processing' ? '⏳ Processing...' : '⚡ Log to Axis'}
              </button>
            </div>
          </>)}

        </div>
      </div>
    </div>
  );
}

// ── Daily Focus Panel ─────────────────────────────────────────────────────────
function DailyFocusPanel({ jobs, onEditJob, calNotes, onSaveNote }) {
  const today = new Date();
  const todayKey = today.toISOString().split('T')[0];
  const dateStr = today.toLocaleDateString('en-CA', { weekday:'long', month:'short', day:'numeric' });
  const [editingNote, setEditingNote] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const taRef = useRef(null);

  useEffect(() => { setNoteText(calNotes[todayKey]?.note_text || ''); }, [calNotes, todayKey]);

  const openNote = () => { setNoteText(calNotes[todayKey]?.note_text || ''); setEditingNote(true); setSaved(false); setTimeout(() => taRef.current?.focus(), 50); };
  const handleSave = async () => { setSaving(true); await onSaveNote(todayKey, noteText); setSaving(false); setSaved(true); setTimeout(() => { setSaved(false); setEditingNote(false); }, 1200); };

  const priorityJobs = jobs.filter(j => !isArchived(j) && j.status !== 'Complete' && (j.priority === 'Urgent' || j.priority === 'High')).sort((a,b) => { const order = { Urgent:0, High:1 }; return (order[a.priority]??2) - (order[b.priority]??2); }).slice(0, 5);
  const followupJobs = jobs.filter(j => j.followup && j.status !== 'Complete').sort((a,b) => new Date(a.followup_date||'9999') - new Date(b.followup_date||'9999')).slice(0, 5);
  const overdueFollowups = followupJobs.filter(isFollowupOverdue);
  const upcomingFollowups = followupJobs.filter(j => !isFollowupOverdue(j));
  const existingNote = calNotes[todayKey]?.note_text?.trim();

  return (
    <div className="focus-panel">
      <div className="focus-header">
        <div><div className="focus-title">⚡ Daily Focus</div><div className="focus-date">{dateStr}</div></div>
        <div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--txd)',textAlign:'right'}}>
          <div style={{color: overdueFollowups.length > 0 ? 'var(--rd)' : 'var(--txd)'}}>{overdueFollowups.length > 0 ? `⚠ ${overdueFollowups.length} overdue` : '✓ No overdue'}</div>
          <div style={{marginTop:2}}>{priorityJobs.length} priority</div>
        </div>
      </div>
      <div style={{borderBottom:'1px solid var(--bdr)',padding:'10px 14px'}}>
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:editingNote?8:existingNote?6:0}}>
          <div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:9,color:'var(--txd)',letterSpacing:2,textTransform:'uppercase'}}>📝 Today's Note</div>
          {!editingNote && <button className="btn bg bs" style={{height:26,fontSize:10}} onClick={openNote}>{existingNote ? '✏️ Edit' : '+ Add Note'}</button>}
        </div>
        {editingNote ? (
          <div>
            <textarea ref={taRef} style={{width:'100%',background:'var(--sur2)',border:'1px solid var(--ac)',borderRadius:4,padding:'8px 10px',color:'var(--tx)',fontFamily:"'IBM Plex Sans',sans-serif",fontSize:14,resize:'vertical',minHeight:70,lineHeight:1.6,boxSizing:'border-box'}}
              value={noteText} onChange={e => { setNoteText(e.target.value); setSaved(false); }}
              onKeyDown={e => { if((e.ctrlKey||e.metaKey)&&e.key==='Enter') handleSave(); if(e.key==='Escape'){setEditingNote(false);} }}
              placeholder="What's on for today..."/>
            <div style={{display:'flex',gap:8,marginTop:6,alignItems:'center'}}>
              {saved && <span style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--gr)'}}>✓ Saved</span>}
              <div style={{flex:1}}/>
              {noteText && <button className="btn bd bs" style={{height:30}} onClick={()=>{setNoteText('');onSaveNote(todayKey,'');}}>Clear</button>}
              <button className="btn bg bs" style={{height:30}} onClick={()=>setEditingNote(false)}>Cancel</button>
              <button className="btn bp bs" style={{height:30}} onClick={handleSave} disabled={saving}>{saving?'Saving...':'Save'}</button>
            </div>
          </div>
        ) : existingNote ? (
          <div onClick={openNote} style={{fontSize:13,color:'var(--tx)',lineHeight:1.6,whiteSpace:'pre-wrap',cursor:'pointer',padding:'6px 8px',borderRadius:4,border:'1px solid var(--bdr)',background:'var(--sur2)',transition:'border-color .15s'}}
            onMouseEnter={e=>e.currentTarget.style.borderColor='var(--ac)'} onMouseLeave={e=>e.currentTarget.style.borderColor='var(--bdr)'}>{existingNote}</div>
        ) : null}
      </div>
      <div className="focus-body">
        <div className="focus-col">
          <div className="focus-col-title">🔴 Priority Jobs</div>
          {priorityJobs.length === 0 && <div className="focus-empty">✅ Clear</div>}
          {priorityJobs.map(j => (
            <div key={j.id} className={`focus-item ${j.priority==='Urgent'?'urgent':'high'}`} onClick={() => onEditJob(j)}>
              <div className={`focus-item-dot ${j.priority==='Urgent'?'urgent':'high'}`}/>
              <div className="focus-item-info"><div className="focus-item-customer">{j.customer}</div><div className="focus-item-sub">{j.equipment || '—'}</div></div>
              <PriorityBadge p={j.priority}/>
            </div>
          ))}
        </div>
        <div className="focus-col">
          <div className="focus-col-title">📞 Follow-ups</div>
          {followupJobs.length === 0 && <div className="focus-empty">✅ Clear</div>}
          {overdueFollowups.map(j => (
            <div key={j.id} className="focus-item overdue" onClick={() => onEditJob(j)}>
              <div className="focus-item-dot overdue"/>
              <div className="focus-item-info"><div className="focus-item-customer">{j.customer}</div><div className="focus-item-sub">{j.followup_note || j.equipment || '—'}</div></div>
              <div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:9,color:'var(--rd)',flexShrink:0}}>{Math.abs(daysUntilFollowup(j))}d over</div>
            </div>
          ))}
          {upcomingFollowups.map(j => {
            const days = daysUntilFollowup(j);
            return (
              <div key={j.id} className="focus-item" onClick={() => onEditJob(j)}>
                <div className="focus-item-dot followup"/>
                <div className="focus-item-info"><div className="focus-item-customer">{j.customer}</div><div className="focus-item-sub">{j.followup_note || j.equipment || '—'}</div></div>
                <div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:9,color:days<=1?'var(--am)':'var(--txd)',flexShrink:0}}>{days===0?'Today':days===1?'Tmrw':`${days}d`}</div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function FollowupPill({ job }) {
  if (!job.followup) return null;
  const overdue = isFollowupOverdue(job);
  const days = daysUntilFollowup(job);
  if (overdue) return <span className="followup-pill overdue">📞 {Math.abs(days)}d overdue</span>;
  if (days === 0) return <span className="followup-pill due">📞 Today</span>;
  if (days === 1) return <span className="followup-pill due">📞 Tomorrow</span>;
  return <span className="followup-pill due">📞 {days}d</span>;
}

function ImportModal({onClose, onImport, existingJobs}) {
  const [selected, setSelected] = useState(() => new Set(PDF_JOBS.map((_,i)=>i)));
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const existingNotes = new Set(existingJobs.map(j => j.notes));
  const alreadyImported = (job) => existingNotes.has(job.notes);
  const available = PDF_JOBS.filter((_,i)=>!alreadyImported(PDF_JOBS[i]));
  const toggleAll = () => { const avail = PDF_JOBS.map((_,i)=>i).filter(i=>!alreadyImported(PDF_JOBS[i])); if(selected.size === avail.length) setSelected(new Set()); else setSelected(new Set(avail)); };
  const toggle = (i) => { const next = new Set(selected); next.has(i) ? next.delete(i) : next.add(i); setSelected(next); };
  const doImport = async () => { const toImport = [...selected].map(i => PDF_JOBS[i]); setImporting(true); await onImport(toImport, setProgress); setImporting(false); onClose(); };
  return (
    <div className="mbg" onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div className="import-modal">
        <div className="mh"><div><div className="mt">Import PDF Jobs</div><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--txd)',marginTop:2}}>{PDF_JOBS.length} jobs from export</div></div><button className="mc" onClick={onClose}>×</button></div>
        <div style={{padding:'10px 14px',borderBottom:'1px solid var(--bdr)',display:'flex',alignItems:'center',gap:12}}>
          <input type="checkbox" className="import-check" checked={selected.size===available.length&&available.length>0} onChange={toggleAll}/>
          <span style={{fontSize:12,color:'var(--txm)',fontFamily:"'IBM Plex Mono',monospace"}}>{selected.size} of {available.length} selected</span>
        </div>
        <div style={{maxHeight:'50vh',overflowY:'auto'}}>
          <div className="import-row" style={{background:'var(--sur3)',fontFamily:"'IBM Plex Mono',monospace",fontSize:9,color:'var(--txd)',letterSpacing:1}}><div/><div>CUSTOMER / EQUIP</div><div>DATE</div><div>STATUS</div></div>
          {PDF_JOBS.map((job, i) => {
            const done = alreadyImported(job);
            return (
              <div key={i} className="import-row" style={{opacity: done ? 0.4 : 1, pointerEvents: done ? 'none' : 'auto'}} onClick={()=>!done&&toggle(i)}>
                <input type="checkbox" className="import-check" checked={selected.has(i)} onChange={()=>toggle(i)} onClick={e=>e.stopPropagation()} disabled={done}/>
                <div><div style={{fontWeight:500,color:'var(--tx)'}}>{job.customer}</div><div style={{color:'var(--txd)',fontSize:11,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{job.equipment}</div></div>
                <div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--txm)'}}>{job.date}</div>
                <div>{done ? <span style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:9,color:'var(--gr)'}}>✓</span> : <StBadge s={job.status}/>}</div>
              </div>
            );
          })}
        </div>
        {importing && (<div style={{padding:'12px 14px',borderTop:'1px solid var(--bdr)'}}><div style={{background:'var(--sur2)',borderRadius:4,overflow:'hidden',height:4,marginBottom:8}}><div style={{width:`${Math.round((progress/selected.size)*100)}%`,background:'var(--ac)',height:'100%',transition:'width .2s'}}/></div><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--txd)',textAlign:'center'}}>Importing {progress}/{selected.size}...</div></div>)}
        <div className="mf"><button className="btn bg" onClick={onClose} disabled={importing}>Cancel</button><button className="btn bp" onClick={doImport} disabled={importing||selected.size===0}>{importing ? 'Importing...' : `Import ${selected.size}`}</button></div>
      </div>
    </div>
  );
}

function JobDetailModal({job,onClose,onEdit}){
  const [photos,setPhotos]=useState([]);
  const [uploading,setUploading]=useState(false);
  const [lightbox,setLightbox]=useState(null);
  const fileRef=useRef(null);
  useEffect(()=>{ if(job?.id) storage.list(job.id).then(setPhotos).catch(()=>setPhotos([])); },[job?.id]);
  const handleUpload=async(e)=>{ const files=[...e.target.files]; if(!files.length) return; setUploading(true); try{ const urls=await Promise.all(files.map(f=>storage.upload(f,job.id))); setPhotos(p=>[...p,...urls]); }catch{ alert('Upload failed.'); } setUploading(false); e.target.value=''; };
  const handleDelete=async(url)=>{ if(!window.confirm('Delete photo?')) return; await storage.delete(url); setPhotos(p=>p.filter(x=>x!==url)); };
  const days = daysUntilFollowup(job);
  const overdueFollowup = isFollowupOverdue(job);
  return(
    <div className="mbg" onClick={onClose}>
      <div className="modal" onClick={e=>e.stopPropagation()}>
        <div className="mh"><div><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:11,color:'var(--ac)',marginBottom:3}}>{job.job_id}</div><div className="mt">{job.customer}</div></div><button className="mc" onClick={onClose}>×</button></div>
        <div className="mb">
          <div className="detail-grid">
            <div><div className="detail-label">Equipment</div><div className="detail-value" style={{fontWeight:500}}>{job.equipment||'—'}</div></div>
            <div><div className="detail-label">Status</div><StBadge s={job.status}/></div>
            <div><div className="detail-label">Technician</div><div className="detail-value">{job.technician||'Unassigned'}</div></div>
            <div><div className="detail-label">Date</div><div className="detail-value" style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:11}}>{job.date||'—'}</div></div>
            <div><div className="detail-label">Amount</div><div className="detail-value" style={{fontFamily:"'Rajdhani',sans-serif",fontWeight:700,fontSize:18,color:'var(--ac)'}}>{job.amount?'$'+job.amount:'—'}</div></div>
            <div><div className="detail-label">Priority</div><div className="detail-value">{job.priority ? <PriorityBadge p={job.priority}/> : 'Normal'}</div></div>
          </div>
          {job.followup && (<div style={{borderTop:'1px solid var(--bdr)',paddingTop:14,marginBottom:14}}><div className="detail-label" style={{marginBottom:8}}>Follow-up</div><div style={{background:overdueFollowup?'var(--rdd)':'var(--amd)',border:`1px solid ${overdueFollowup?'rgba(255,77,106,0.3)':'rgba(255,176,32,0.3)'}`,borderRadius:6,padding:'10px 12px'}}><div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:4}}><span style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:overdueFollowup?'var(--rd)':'var(--am)'}}>📞 {overdueFollowup ? `OVERDUE ${Math.abs(days)}d` : days===0?'Due Today':days===1?'Due Tomorrow':`Due ${days}d`}</span><span style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:9,color:'var(--txd)'}}>{job.followup_date}</span></div>{job.followup_note && <div style={{fontSize:12,color:'var(--tx)',lineHeight:1.5}}>{job.followup_note}</div>}</div></div>)}
          <div style={{borderTop:'1px solid var(--bdr)',paddingTop:14,marginBottom:14}}><div className="detail-label" style={{marginBottom:8}}>Notes</div><div style={{fontSize:13,color:job.notes?'var(--tx)':'var(--txd)',lineHeight:1.7,minHeight:50,background:'var(--sur2)',padding:'10px 12px',borderRadius:4,border:'1px solid var(--bdr)',whiteSpace:'pre-wrap'}}>{job.notes||'No notes.'}</div></div>
          <div style={{borderTop:'1px solid var(--bdr)',paddingTop:14}}>
            <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:10}}><div className="detail-label">Photos ({photos.length})</div><button className="btn bp bs" onClick={()=>fileRef.current?.click()} disabled={uploading}>{uploading?'Uploading...':'📷 Add'}</button><input ref={fileRef} type="file" accept="image/*" capture="environment" multiple style={{display:'none'}} onChange={handleUpload}/></div>
            {photos.length===0&&!uploading&&<div style={{padding:'16px',textAlign:'center',color:'var(--txd)',fontSize:12,background:'var(--sur2)',borderRadius:6,border:'1px solid var(--bdr)'}}>No photos yet</div>}
            {uploading&&<div style={{padding:'16px',textAlign:'center',color:'var(--ac)',fontSize:12}}>⏳ Uploading...</div>}
            <div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:6}}>
              {photos.map((url,i)=>(<div key={i} style={{position:'relative',paddingBottom:'100%',borderRadius:6,overflow:'hidden',border:'1px solid var(--bdr)'}}><img src={url} alt="" style={{position:'absolute',inset:0,width:'100%',height:'100%',objectFit:'cover',cursor:'pointer'}} onClick={()=>setLightbox(url)}/><button onClick={()=>handleDelete(url)} style={{position:'absolute',top:4,right:4,background:'rgba(0,0,0,0.7)',border:'none',color:'white',borderRadius:3,width:24,height:24,cursor:'pointer',fontSize:14,display:'flex',alignItems:'center',justifyContent:'center'}}>×</button></div>))}
            </div>
          </div>
        </div>
        <div className="mf"><button className="btn bg" onClick={onClose}>Close</button>{onEdit&&<button className="btn bp" onClick={()=>onEdit(job)}>✏️ Edit</button>}</div>
      </div>
      {lightbox&&(<div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.95)',zIndex:100,display:'flex',alignItems:'center',justifyContent:'center',padding:20}} onClick={()=>setLightbox(null)}><img src={lightbox} alt="" style={{maxWidth:'100%',maxHeight:'100%',objectFit:'contain',borderRadius:6}}/><button style={{position:'absolute',top:20,right:20,background:'rgba(255,255,255,0.1)',border:'none',color:'white',fontSize:24,cursor:'pointer',borderRadius:4,width:44,height:44,display:'flex',alignItems:'center',justifyContent:'center'}} onClick={()=>setLightbox(null)}>×</button></div>)}
    </div>
  );
}

function JobCard({j,onEdit,onDelete}){
  const statusClass=(j.status||'Pending').replace(' ','');
  return(
    <div className={"job-card "+(j.priority==='Urgent'?'Urgent':statusClass)}>
      <div className="job-card-header">
        <div style={{flex:1,minWidth:0}}><div className="job-card-id">{j.job_id}</div><div className="job-card-customer">{j.customer||'—'}</div><div className="job-card-equip">{j.equipment||'—'}</div></div>
        <div style={{display:'flex',flexDirection:'column',gap:4,alignItems:'flex-end',flexShrink:0}}><StBadge s={j.status}/>{j.priority && j.priority !== 'Normal' && <PriorityBadge p={j.priority}/>}</div>
      </div>
      <div className="job-card-meta">{j.technician&&<span className="job-card-tag">👤 {j.technician}</span>}{j.date&&<span className="job-card-tag">📅 {j.date}</span>}{j.amount&&<span className="job-card-tag">💰 ${j.amount}</span>}<FollowupPill job={j}/></div>
      {j.notes&&<div style={{fontSize:11,color:'var(--txd)',marginTop:8,fontStyle:'italic',borderLeft:'2px solid var(--bdr)',paddingLeft:8,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{j.notes}</div>}
      <div className="job-card-actions"><button className="btn bg bs" style={{flex:1,height:40}} onClick={()=>onEdit(j)}>✏️ Edit</button><button className="btn bd bs" style={{height:40,width:44}} onClick={()=>onDelete(j.id)}>🗑</button></div>
    </div>
  );
}

function MobileDashboard({jobs,onEditJob,onDeleteJob,onNewJob}){
  const today=new Date().toISOString().split('T')[0];
  const [filter,setFilter]=useState(null);
  const active=jobs.filter(j=>['In Progress','Dispatched'].includes(j.status));
  const todayJobs=jobs.filter(j=>j.date===today);
  const pending=jobs.filter(j=>j.status==='Pending');
  const urgent=jobs.filter(j=>j.priority==='Urgent'&&j.status!=='Complete');
  const toggleFilter=(f)=>setFilter(prev=>prev===f?null:f);
  const filteredJobs=filter==='active'?active:filter==='today'?todayJobs:filter==='pending'?pending:filter==='urgent'?urgent:null;
  const filterLabel=filter==='active'?'Active':filter==='today'?'Today':filter==='pending'?'Pending':filter==='urgent'?'Urgent':null;
  return(<>
    <div className="mob-kpi-row">
      <div className={"mob-kpi am"+(filter==='active'?' selected':'')} onClick={()=>toggleFilter('active')}><div className="kl">Active</div><div className="kv">{active.length}</div></div>
      <div className={"mob-kpi bl"+(filter==='today'?' selected':'')} onClick={()=>toggleFilter('today')}><div className="kl">Today</div><div className="kv">{todayJobs.length}</div></div>
      <div className={"mob-kpi rd"+(filter==='pending'?' selected':'')} onClick={()=>toggleFilter('pending')}><div className="kl">Pending</div><div className="kv">{pending.length}</div></div>
      <div className={"mob-kpi gr"+(filter==='urgent'?' selected':'')} onClick={()=>toggleFilter('urgent')}><div className="kl">Urgent</div><div className="kv">{urgent.length}</div></div>
    </div>
    <button className="btn bp" style={{width:'100%',justifyContent:'center',height:48,fontSize:14,marginBottom:14}} onClick={onNewJob}>+ New Job</button>
    {filter&&filteredJobs&&<><div className="filter-bar"><div className="filter-label">▸ {filterLabel} ({filteredJobs.length})</div><div className="filter-clear" onClick={()=>setFilter(null)}>✕ Clear</div></div>{filteredJobs.map(j=><JobCard key={j.id} j={j} onEdit={onEditJob} onDelete={onDeleteJob}/>)}{!filteredJobs.length&&<div className="empty"><div className="ei">✅</div>No {filterLabel.toLowerCase()} jobs</div>}</>}
    {!filter&&<>{active.length>0&&<><div className="mob-section"><div className="mob-section-title">Active</div><div className="mob-section-count">{active.length}</div></div>{active.map(j=><JobCard key={j.id} j={j} onEdit={onEditJob} onDelete={onDeleteJob}/>)}</>}{todayJobs.filter(j=>!active.includes(j)).length>0&&<><div className="mob-section"><div className="mob-section-title">Scheduled Today</div><div className="mob-section-count">{todayJobs.length}</div></div>{todayJobs.filter(j=>!['In Progress','Dispatched'].includes(j.status)).map(j=><JobCard key={j.id} j={j} onEdit={onEditJob} onDelete={onDeleteJob}/>)}</>}{!active.length&&!todayJobs.length&&<div className="empty" style={{marginTop:20}}><div className="ei">✅</div>No active jobs today</div>}</>}
  </>);
}

function DashJobTile({j,onClick}){
  const sc=(j.status||'Pending').replace(' ','');
  const border=sc==='InProgress'?'var(--am)':sc==='Dispatched'?'var(--ac)':sc==='Complete'?'var(--gr)':'var(--txd)';
  return(
    <div onClick={()=>onClick(j)} style={{background:'var(--sur)',border:`1px solid ${j.priority==='Urgent'?'rgba(255,77,106,0.3)':j.priority==='High'?'rgba(255,176,32,0.25)':'var(--bdr)'}`,borderRadius:8,padding:'12px 14px',cursor:'pointer',position:'relative',overflow:'hidden',transition:'border-color .15s'}}
      onMouseEnter={e=>e.currentTarget.style.borderColor=border} onMouseLeave={e=>e.currentTarget.style.borderColor=j.priority==='Urgent'?'rgba(255,77,106,0.3)':j.priority==='High'?'rgba(255,176,32,0.25)':'var(--bdr)'}>
      <div style={{position:'absolute',left:0,top:0,bottom:0,width:3,background:j.priority==='Urgent'?'var(--rd)':j.priority==='High'?'var(--am)':border}}/>
      <div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:9,color:'var(--ac)',letterSpacing:1,marginBottom:4}}>{j.job_id}</div>
      <div style={{fontSize:13,fontWeight:600,marginBottom:2,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{j.customer||'—'}</div>
      <div style={{fontSize:11,color:'var(--txd)',marginBottom:8,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{j.equipment||'—'}</div>
      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:4}}><StBadge s={j.status}/>{j.priority && j.priority !== 'Normal' && <PriorityBadge p={j.priority}/>}</div>
      {j.date&&<div style={{fontSize:10,color:'var(--txm)',fontFamily:"'IBM Plex Mono',monospace",marginTop:4}}>📅 {j.date}</div>}
      {j.followup&&<div style={{marginTop:6}}><FollowupPill job={j}/></div>}
    </div>
  );
}

function useDragResize(defaultWidth=280, min=180, max=520){
  const [width, setWidth] = useState(defaultWidth);
  const dragging = useRef(false);
  const startX = useRef(0);
  const startW = useRef(defaultWidth);
  const onMouseDown = useCallback((e) => { dragging.current = true; startX.current = e.clientX; startW.current = width; document.body.style.cursor = 'col-resize'; document.body.style.userSelect = 'none'; }, [width]);
  useEffect(() => {
    const onMove = (e) => { if (!dragging.current) return; const delta = startX.current - e.clientX; setWidth(Math.min(max, Math.max(min, startW.current + delta))); };
    const onUp = () => { dragging.current = false; document.body.style.cursor = ''; document.body.style.userSelect = ''; };
    window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
    return () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  }, [min, max]);
  return { width, onMouseDown };
}

function CalendarNotePanel({ dateStr, note, onSave, onClose }) {
  const [text, setText] = useState(note?.note_text || '');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const taRef = useRef(null);
  useEffect(() => { setText(note?.note_text || ''); setSaved(false); setTimeout(() => taRef.current?.focus(), 50); }, [dateStr, note]);
  const fmt = (ds) => { const [y, m, d] = ds.split('-').map(Number); return new Date(y, m-1, d).toLocaleDateString('en-CA', { weekday:'long', month:'long', day:'numeric' }); };
  const handleSave = async () => { setSaving(true); await onSave(dateStr, text); setSaving(false); setSaved(true); setTimeout(() => setSaved(false), 2000); };
  return (
    <div className="cal-note-panel">
      <div className="cal-note-header"><div><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:9,color:'var(--txd)',letterSpacing:2,textTransform:'uppercase',marginBottom:3}}>📝 Day Note</div><div className="cal-note-date">{fmt(dateStr)}</div></div><button className="cal-note-close" onClick={onClose}>×</button></div>
      <textarea ref={taRef} className="cal-note-ta" placeholder="Note for this day... (Ctrl+Enter to save)" value={text} onChange={e=>{setText(e.target.value);setSaved(false);}} onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter')handleSave();if(e.key==='Escape')onClose();}}/>
      <div className="cal-note-actions">{saved && <span className="cal-note-saved">✓ Saved</span>}{text && <button className="btn bd bs" onClick={()=>{setText('');onSave(dateStr,'');}}>Clear</button>}<button className="btn bg bs" onClick={onClose}>Close</button><button className="btn bp bs" onClick={handleSave} disabled={saving}>{saving?'Saving...':'Save'}</button></div>
    </div>
  );
}

function DashCalendar({ jobs, calNotes }) {
  const now = new Date();
  const [vd, setVd] = useState(new Date(now.getFullYear(), now.getMonth(), 1));
  const dim = new Date(vd.getFullYear(), vd.getMonth()+1, 0).getDate();
  const fd = new Date(vd.getFullYear(), vd.getMonth(), 1).getDay();
  const days = ['Su','Mo','Tu','We','Th','Fr','Sa'];
  const dateKey = (d) => `${vd.getFullYear()}-${String(vd.getMonth()+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
  const jobsFor = d => jobs.filter(j => j.date === dateKey(d));
  const hasNote = d => calNotes[dateKey(d)]?.note_text?.trim();
  const cells = [...Array(fd).fill(null), ...Array.from({length:dim}, (_,i) => i+1)];
  return (
    <div style={{background:'var(--sur)',border:'1px solid var(--bdr)',borderRadius:6,overflow:'hidden',display:'flex',flexDirection:'column',height:'100%'}}>
      <div style={{padding:'10px 14px',borderBottom:'1px solid var(--bdr)',display:'flex',alignItems:'center',justifyContent:'space-between',flexShrink:0}}>
        <div style={{fontFamily:"'Rajdhani',sans-serif",fontWeight:600,fontSize:12,letterSpacing:1,textTransform:'uppercase',color:'var(--txm)'}}>{vd.toLocaleString('default',{month:'long',year:'numeric'})}</div>
        <div style={{display:'flex',gap:4}}><button className="btn bg bs" onClick={()=>setVd(new Date(vd.getFullYear(),vd.getMonth()-1,1))}>‹</button><button className="btn bg bs" onClick={()=>setVd(new Date(now.getFullYear(),now.getMonth(),1))}>●</button><button className="btn bg bs" onClick={()=>setVd(new Date(vd.getFullYear(),vd.getMonth()+1,1))}>›</button></div>
      </div>
      <div style={{flex:1,overflow:'auto',padding:'6px'}}>
        <div style={{display:'grid',gridTemplateColumns:'repeat(7,1fr)',gap:2,marginBottom:2}}>{days.map(d=><div key={d} style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:8,color:'var(--txd)',textAlign:'center',padding:'2px 0'}}>{d}</div>)}</div>
        <div style={{display:'grid',gridTemplateColumns:'repeat(7,1fr)',gap:2}}>
          {cells.map((d,i) => {
            if (!d) return <div key={'e'+i}/>;
            const isToday = d===now.getDate()&&vd.getMonth()===now.getMonth()&&vd.getFullYear()===now.getFullYear();
            const dj = jobsFor(d); const note = hasNote(d);
            return (<div key={d} style={{minHeight:48,background:isToday?'rgba(0,200,255,0.06)':'var(--sur2)',border:`1px solid ${isToday?'var(--ac)':note?'rgba(255,176,32,0.35)':'var(--bdr)'}`,borderRadius:3,padding:'3px 2px'}}>
              <div style={{display:'flex',alignItems:'center',justifyContent:'center',gap:2}}><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:8,color:isToday?'var(--ac)':'var(--txm)',fontWeight:isToday?700:400}}>{d}</div>{note && <div style={{width:4,height:4,borderRadius:'50%',background:'var(--am)',flexShrink:0}}/>}</div>
              {dj.slice(0,2).map(j=>(<div key={j.id} style={{fontSize:7,padding:'1px 2px',borderRadius:2,marginBottom:1,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',background:j.status==='In Progress'?'var(--amd)':j.status==='Dispatched'?'var(--acd)':j.status==='Complete'?'var(--grd)':'rgba(90,106,128,0.15)',color:j.status==='In Progress'?'var(--am)':j.status==='Dispatched'?'var(--ac)':j.status==='Complete'?'var(--gr)':'var(--txd)'}}>{j.customer}</div>))}
              {dj.length>2&&<div style={{fontSize:7,color:'var(--txd)',textAlign:'center'}}>+{dj.length-2}</div>}
            </div>);
          })}
        </div>
      </div>
    </div>
  );
}

function Dashboard({jobs, onEditJob, calNotes, onSaveNote}){
  const [viewJob,setViewJob]=useState(null);
  const boardJobs=jobs.filter(j=>!(['Invoiced','Paid'].includes(j.invoice_status)));
  const groups=[
    {label:'Pending',color:'var(--txd)',jobs:boardJobs.filter(j=>j.status==='Pending')},
    {label:'Dispatched',color:'var(--ac)',jobs:boardJobs.filter(j=>j.status==='Dispatched')},
    {label:'In Progress',color:'var(--am)',jobs:boardJobs.filter(j=>j.status==='In Progress')},
    {label:'Complete',color:'var(--gr)',jobs:boardJobs.filter(j=>j.status==='Complete')},
  ];
  const {width: calWidth, onMouseDown: onDragStart} = useDragResize(260, 180, 480);
  return(<>
    <DailyFocusPanel jobs={jobs} onEditJob={(j)=>{setViewJob(null);onEditJob(j);}} calNotes={calNotes} onSaveNote={onSaveNote}/>
    <div style={{display:'flex',gap:0,alignItems:'flex-start'}}>
      <div style={{flex:1,minWidth:0,paddingRight:10}}>
        {groups.map(g=>(
          <div key={g.label} style={{marginBottom:18}}>
            <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:8}}><div style={{width:3,height:14,borderRadius:2,background:g.color}}/><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--txm)',letterSpacing:2,textTransform:'uppercase'}}>{g.label}</div><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:g.color}}>{g.jobs.length}</div></div>
            {g.jobs.length===0&&<div style={{padding:'10px 14px',background:'var(--sur)',border:'1px solid var(--bdr)',borderRadius:6,fontSize:12,color:'var(--txd)'}}>No {g.label.toLowerCase()} jobs</div>}
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(190px,1fr))',gap:8}}>{g.jobs.map(j=><DashJobTile key={j.id} j={j} onClick={setViewJob}/>)}</div>
          </div>
        ))}
      </div>
      <div className="desktop-only" style={{display:'flex',alignItems:'stretch'}}>
        <div onMouseDown={onDragStart} style={{width:8,flexShrink:0,cursor:'col-resize',display:'flex',alignItems:'center',justifyContent:'center',alignSelf:'stretch',marginRight:4}} title="Drag to resize">
          <div style={{width:3,height:60,borderRadius:3,background:'var(--bdr2)',transition:'background 0.15s'}} onMouseEnter={e=>e.currentTarget.style.background='var(--ac)'} onMouseLeave={e=>e.currentTarget.style.background='var(--bdr2)'}/>
        </div>
        <div style={{width:calWidth,flexShrink:0,position:'sticky',top:0,height:'calc(100vh - 120px)'}}><DashCalendar jobs={jobs} calNotes={calNotes}/></div>
      </div>
    </div>
    {viewJob&&<JobDetailModal job={viewJob} onClose={()=>setViewJob(null)} onEdit={(j)=>{setViewJob(null);onEditJob(j);}}/>}
  </>);
}

function JobFormModal({job,customers,technicians,onSave,onClose}){
  const [f,setF]=useState(job?{...job}:{job_id:'JO-'+Date.now().toString().slice(-4),status:'Pending',priority:'Normal',invoice_status:'Not Invoiced',followup:false});
  return(
    <Modal title={job?.id?'Edit Job':'New Job'} onClose={onClose} onSave={()=>onSave(f)} saveLabel={job?.id?'Save':'Create Job'}>
      <div className="fr"><div className="fg"><label className="fl">Job ID</label><input className="fi" value={f.job_id||''} onChange={e=>setF({...f,job_id:e.target.value})}/></div><div className="fg"><label className="fl">Status</label><select className="fsl" value={f.status||'Pending'} onChange={e=>setF({...f,status:e.target.value})}><option>Pending</option><option>Dispatched</option><option>In Progress</option><option>Complete</option></select></div></div>
      <div className="fg"><label className="fl">Customer</label><select className="fsl" value={f.customer||''} onChange={e=>setF({...f,customer:e.target.value})}><option value="">Select customer...</option>{[...customers].sort((a,b)=>(a.company||'').localeCompare(b.company||'')).map(c=><option key={c.id}>{c.company}</option>)}</select></div>
      <div className="fg"><label className="fl">Equipment</label><input className="fi" placeholder="e.g. DWX-52D" value={f.equipment||''} onChange={e=>setF({...f,equipment:e.target.value})}/></div>
      <div className="fr"><div className="fg"><label className="fl">Technician</label><select className="fsl" value={f.technician||''} onChange={e=>setF({...f,technician:e.target.value})}><option value="">Unassigned</option>{technicians.map(t=><option key={t.id}>{t.name}</option>)}</select></div><div className="fg"><label className="fl">Priority</label><select className="fsl" value={f.priority||'Normal'} onChange={e=>setF({...f,priority:e.target.value})} style={{color:f.priority==='Urgent'?'var(--rd)':f.priority==='High'?'var(--am)':f.priority==='Low'?'var(--txd)':'var(--tx)',borderColor:f.priority==='Urgent'?'rgba(255,77,106,0.4)':f.priority==='High'?'rgba(255,176,32,0.3)':'var(--bdr)'}}><option value="Low">🔵 Low</option><option value="Normal">⚪ Normal</option><option value="High">🟡 High</option><option value="Urgent">🔴 Urgent</option></select></div></div>
      <div className="fr"><div className="fg"><label className="fl">Date</label><input className="fi" type="date" value={f.date||''} onChange={e=>setF({...f,date:e.target.value})}/></div><div className="fg"><label className="fl">Amount ($)</label><input className="fi" type="number" value={f.amount||''} onChange={e=>setF({...f,amount:e.target.value})}/></div></div>
      <div className="fg"><label className="fl">Invoice Status</label><select className="fsl" value={f.invoice_status||'Not Invoiced'} onChange={e=>setF({...f,invoice_status:e.target.value})}><option>Not Invoiced</option><option>Invoiced</option><option>Paid</option><option>Overdue</option></select></div>
      <div className="fg"><label className="fl">Notes</label><textarea className="fta" value={f.notes||''} onChange={e=>setF({...f,notes:e.target.value})}/></div>
      <div style={{borderTop:'1px solid var(--bdr)',paddingTop:14,marginTop:4}}>
        <label style={{display:'flex',alignItems:'center',gap:10,cursor:'pointer',marginBottom:f.followup?12:0,minHeight:44}}><input type="checkbox" checked={!!f.followup} onChange={e=>setF({...f,followup:e.target.checked,followup_date:e.target.checked?(f.followup_date||new Date(Date.now()+86400000*3).toISOString().split('T')[0]):null})} style={{width:20,height:20,accentColor:'var(--gr)',cursor:'pointer'}}/><span style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:11,color:'var(--gr)',letterSpacing:.5}}>📞 NEEDS FOLLOW-UP</span></label>
        {f.followup && (<div style={{background:'rgba(34,212,122,0.05)',border:'1px solid rgba(34,212,122,0.2)',borderRadius:6,padding:12,marginTop:4}}><div className="fr"><div className="fg" style={{marginBottom:0}}><label className="fl">Follow-up Date</label><input className="fi" type="date" value={f.followup_date||''} onChange={e=>setF({...f,followup_date:e.target.value})}/></div><div className="fg" style={{marginBottom:0}}><label className="fl">Reason</label><input className="fi" placeholder="e.g. Call re: quote..." value={f.followup_note||''} onChange={e=>setF({...f,followup_note:e.target.value})}/></div></div></div>)}
      </div>
    </Modal>
  );
}

function Followups({ jobs, onEdit, loading }) {
  const [viewJob, setViewJob] = useState(null);
  const followupJobs = jobs.filter(j => j.followup && j.status !== 'Complete' && !isArchived(j)).sort((a,b) => new Date(a.followup_date||'9999') - new Date(b.followup_date||'9999'));
  const overdue = followupJobs.filter(isFollowupOverdue);
  const today = followupJobs.filter(j => !isFollowupOverdue(j) && daysUntilFollowup(j) === 0);
  const upcoming = followupJobs.filter(j => !isFollowupOverdue(j) && daysUntilFollowup(j) > 0);
  const renderGroup = (label, items, cardClass) => {
    if (!items.length) return null;
    return (<div style={{marginBottom:20}}>
      <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:10}}><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--txm)',letterSpacing:2,textTransform:'uppercase'}}>{label}</div><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:cardClass==='overdue'?'var(--rd)':cardClass==='today'?'var(--am)':'var(--ac)'}}>{items.length}</div></div>
      {items.map(j => { const days = daysUntilFollowup(j); return (
        <div key={j.id} className={`followup-card ${cardClass}`} onClick={() => setViewJob(j)} style={{cursor:'pointer'}}>
          <div style={{display:'flex',alignItems:'flex-start',justifyContent:'space-between',gap:10}}>
            <div style={{flex:1,minWidth:0}}><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:9,color:'var(--ac)',marginBottom:3}}>{j.job_id}</div><div style={{fontSize:15,fontWeight:600,marginBottom:2}}>{j.customer}</div><div style={{fontSize:12,color:'var(--txd)',marginBottom:8}}>{j.equipment||'—'}</div>{j.followup_note && <div style={{fontSize:13,color:'var(--tx)',background:'var(--sur2)',padding:'8px 10px',borderRadius:4,border:'1px solid var(--bdr)',lineHeight:1.5}}>📞 {j.followup_note}</div>}</div>
            <div style={{textAlign:'right',flexShrink:0}}><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:11,fontWeight:700,color:cardClass==='overdue'?'var(--rd)':cardClass==='today'?'var(--am)':'var(--ac)',marginBottom:6}}>{cardClass==='overdue'?`${Math.abs(days)}d over`:cardClass==='today'?'Today':`${days}d`}</div><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--txd)',marginBottom:6}}>{j.followup_date}</div><StBadge s={j.status}/></div>
          </div>
          <div style={{display:'flex',gap:8,marginTop:12,paddingTop:10,borderTop:'1px solid var(--bdr)'}}><button className="btn bfollowup bs" style={{flex:1,height:40}} onClick={e=>{e.stopPropagation();onEdit(j);}}>✏️ Edit Job</button><button className="btn bg bs" style={{height:40}} onClick={e=>{e.stopPropagation();onEdit({...j,followup:false,followup_date:null,followup_note:null});}}>✓ Done</button></div>
        </div>
      ); })}
    </div>);
  };
  return (<>
    <div className="panel"><div className="ph"><div style={{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}}><div className="pt">Follow-ups</div>{overdue.length > 0 && <span style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:9,color:'var(--rd)',background:'var(--rdd)',border:'1px solid rgba(255,77,106,0.3)',padding:'2px 7px',borderRadius:3}}>⚠ {overdue.length} OVERDUE</span>}</div><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--txd)'}}>{followupJobs.length} total</div></div>
      <div style={{padding:14}}>{loading ? <Loading/> : <>{!followupJobs.length && <div className="empty"><div className="ei">✅</div>No follow-ups needed.</div>}{renderGroup('⚠ Overdue', overdue, 'overdue')}{renderGroup('📅 Due Today', today, 'today')}{renderGroup('📆 Upcoming', upcoming, 'upcoming')}</>}</div>
    </div>
    {viewJob && <JobDetailModal job={viewJob} onClose={()=>setViewJob(null)} onEdit={(j)=>{setViewJob(null);onEdit(j);}}/>}
  </>);
}

function Jobs({jobs,customers,technicians,onAdd,onEdit,onDelete,loading}){
  const [editJob,setEditJob]=useState(null);
  const [showForm,setShowForm]=useState(false);
  const [viewJob,setViewJob]=useState(null);
  const [search,setSearch]=useState('');
  const [clientFilter,setClientFilter]=useState('');
  const clients=[...new Set(jobs.map(j=>j.customer).filter(Boolean))].sort();
  const filtered=[...jobs].reverse().filter(j=>{ const q=search.toLowerCase(); const ms=!q||(j.customer||'').toLowerCase().includes(q)||(j.equipment||'').toLowerCase().includes(q)||(j.notes||'').toLowerCase().includes(q)||(j.job_id||'').toLowerCase().includes(q); const mc=!clientFilter||j.customer===clientFilter; return ms&&mc; });
  const save=(f)=>{editJob?.id?onEdit({...f}):onAdd({...f});setShowForm(false);setEditJob(null);};
  const openEdit=(j)=>{setEditJob(j);setShowForm(true);};
  const openNew=()=>{setEditJob(null);setShowForm(true);};
  return(<>
    <div className="panel desktop-table">
      <div className="ph"><div className="pt">Jobs ({filtered.length}{filtered.length!==jobs.length?` of ${jobs.length}`:''})</div><button className="btn bp bs" onClick={openNew}>+ New Job</button></div>
      <div style={{padding:'10px 14px',borderBottom:'1px solid var(--bdr)',display:'flex',gap:8,flexWrap:'wrap'}}><input className="fi" placeholder="🔍 Search jobs, equipment, notes..." value={search} onChange={e=>setSearch(e.target.value)} style={{marginBottom:0,flex:2,minWidth:160}}/><select className="fsl" value={clientFilter} onChange={e=>setClientFilter(e.target.value)} style={{flex:1,minWidth:120,marginBottom:0}}><option value="">All clients</option>{clients.map(c=><option key={c}>{c}</option>)}</select></div>
      {loading?<Loading/>:<div className="tbl">
        <div className="tr hdr" style={{gridTemplateColumns:'90px 1fr 110px 90px 80px 100px 80px 70px'}}><div className="cl">ID</div><div className="cl">Customer/Equip</div><div className="cl">Tech</div><div className="cl">Date</div><div className="cl">Amount</div><div className="cl">Priority</div><div className="cl">Status</div><div className="cl">Act.</div></div>
        {filtered.map(j=>(<div key={j.id} className="tr" style={{gridTemplateColumns:'90px 1fr 110px 90px 80px 100px 80px 70px',borderLeft:j.priority==='Urgent'?'2px solid var(--rd)':j.priority==='High'?'2px solid var(--am)':'2px solid transparent'}} onClick={()=>setViewJob(j)}><div className="ci">{j.job_id}</div><div><div className="cm">{j.customer||'—'}</div><div className="cs">{j.equipment||'—'}</div>{j.followup&&<FollowupPill job={j}/>}</div><div className="cd">{j.technician||'—'}</div><div className="cn">{j.date||'—'}</div><div className="cv">{j.amount?'$'+j.amount:'—'}</div><div><PriorityBadge p={j.priority}/></div><div><StBadge s={j.status}/></div><div style={{display:'flex',gap:4}} onClick={e=>e.stopPropagation()}><button className="btn bg bs" onClick={()=>openEdit(j)}>✏️</button><button className="btn bd bs" onClick={()=>onDelete(j.id)}>🗑</button></div></div>))}
        {!filtered.length&&<div className="empty"><div className="ei">📋</div>{search||clientFilter?'No jobs match.':'No jobs yet!'}</div>}
      </div>}
    </div>
    <div className="mobile-cards">
      <div style={{display:'flex',gap:8,marginBottom:12}}><input className="fi" placeholder="🔍 Search..." value={search} onChange={e=>setSearch(e.target.value)} style={{marginBottom:0,flex:1}}/></div>
      <button className="btn bp" style={{width:'100%',height:48,fontSize:14,justifyContent:'center',marginBottom:14}} onClick={openNew}>+ New Job</button>
      {loading?<Loading/>:filtered.map(j=><JobCard key={j.id} j={j} onEdit={openEdit} onDelete={onDelete}/>)}
      {!loading&&!filtered.length&&<div className="empty"><div className="ei">📋</div>{search?'No match.':'No jobs yet!'}</div>}
    </div>
    {showForm&&<JobFormModal job={editJob} customers={customers} technicians={technicians} onSave={save} onClose={()=>{setShowForm(false);setEditJob(null);}}/>}
    {viewJob&&<JobDetailModal job={viewJob} onClose={()=>setViewJob(null)} onEdit={(j)=>{setViewJob(null);openEdit(j);}}/>}
  </>);
}

function Customers({customers,jobs,onAdd,onEdit,onDelete,loading}){
  const [form,setForm]=useState(null);
  const [f,setF]=useState({});
  const [search,setSearch]=useState('');
  const [expanded,setExpanded]=useState(null);
  const [viewJob,setViewJob]=useState(null);
  const filtered=[...customers].sort((a,b)=>(a.company||'').localeCompare(b.company||'')).filter(c=>(c.company||'').toLowerCase().includes(search.toLowerCase())||(c.contact||'').toLowerCase().includes(search.toLowerCase()));
  const open=(c)=>{setF(c?{...c}:{});setForm(c||{});};
  const save=()=>{form?.id?onEdit({...f}):onAdd({...f});setForm(null);};
  return(<>
    <div className="panel">
      <div className="ph"><div className="pt">Customers ({customers.length})</div><button className="btn bp bs" onClick={()=>open(null)}>+ New</button></div>
      <div style={{padding:'10px 14px',borderBottom:'1px solid var(--bdr)'}}><input className="fi" placeholder="🔍 Search customers..." value={search} onChange={e=>setSearch(e.target.value)} style={{marginBottom:0}}/></div>
      {loading?<Loading/>:<>
        <div className="desktop-table tbl">
          <div className="tr hdr" style={{gridTemplateColumns:'1fr 130px 60px 70px'}}><div className="cl">Company/Contact</div><div className="cl">Phone</div><div className="cl">Jobs</div><div className="cl">Act.</div></div>
          {filtered.map(c=>{ const cJobs=jobs.filter(j=>j.customer===c.company); const isOpen=expanded===c.id; return(<>
            <div key={c.id} className="tr" style={{gridTemplateColumns:'1fr 130px 60px 70px',background:isOpen?'var(--sur2)':''}} onClick={()=>setExpanded(isOpen?null:c.id)}><div><div className="cm">{c.company||'—'}</div><div className="cs">{c.contact||''}</div></div><div className="cn">{c.phone||'—'}</div><div style={{fontFamily:"'Rajdhani',sans-serif",fontWeight:600,color:'var(--ac)'}}>{cJobs.length}</div><div style={{display:'flex',gap:4}} onClick={e=>e.stopPropagation()}><button className="btn bg bs" onClick={()=>open(c)}>✏️</button><button className="btn bd bs" onClick={()=>onDelete(c.id)}>🗑</button></div></div>
            {isOpen&&<div key={c.id+'-jobs'} style={{background:'var(--sur3)',borderBottom:'1px solid var(--bdr)',padding:'0 0 8px 0'}}><div style={{padding:'8px 14px 4px',fontFamily:"'IBM Plex Mono',monospace",fontSize:9,color:'var(--txd)',letterSpacing:2,textTransform:'uppercase'}}>Job History — {c.company}</div>{cJobs.length===0&&<div style={{padding:'10px 14px',fontSize:12,color:'var(--txd)'}}>No jobs.</div>}{cJobs.map(j=>(<div key={j.id} style={{display:'grid',gridTemplateColumns:'90px 1fr 90px 80px',alignItems:'center',padding:'8px 14px',borderTop:'1px solid var(--bdr)',cursor:'pointer',transition:'background .1s'}} onClick={()=>setViewJob(j)} onMouseEnter={e=>e.currentTarget.style.background='var(--sur2)'} onMouseLeave={e=>e.currentTarget.style.background=''}><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:11,color:'var(--ac)'}}>{j.job_id}</div><div><div style={{fontSize:12,fontWeight:500}}>{j.equipment||'—'}</div></div><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--txm)'}}>{j.date||'—'}</div><StBadge s={j.status}/></div>))}</div>}
          </>);})}
          {!customers.length&&<div className="empty"><div className="ei">🏢</div>No customers yet.</div>}
        </div>
        <div className="mobile-cards" style={{padding:12}}>
          {filtered.map(c=>{ const cJobs=jobs.filter(j=>j.customer===c.company); const isOpen=expanded===c.id; return(
            <div key={c.id} style={{background:'var(--sur2)',border:'1px solid var(--bdr)',borderRadius:8,marginBottom:10,overflow:'hidden'}}>
              <div style={{padding:'12px 14px',display:'flex',alignItems:'center',justifyContent:'space-between'}} onClick={()=>setExpanded(isOpen?null:c.id)}><div><div style={{fontSize:15,fontWeight:600}}>{c.company||'—'}</div>{c.contact&&<div style={{fontSize:12,color:'var(--txd)',marginTop:2}}>{c.contact}</div>}{c.phone&&<div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:11,color:'var(--txm)',marginTop:2}}>📞 {c.phone}</div>}</div><div style={{display:'flex',flexDirection:'column',alignItems:'flex-end',gap:8}}><div style={{fontFamily:"'Rajdhani',sans-serif",fontWeight:700,fontSize:18,color:'var(--ac)'}}>{cJobs.length} jobs</div><div style={{display:'flex',gap:6}}><button className="btn bg bs" onClick={e=>{e.stopPropagation();open(c);}}>✏️</button><button className="btn bd bs" onClick={e=>{e.stopPropagation();onDelete(c.id);}}>🗑</button></div></div></div>
              {isOpen&&cJobs.map(j=>(<div key={j.id} style={{padding:'10px 14px',borderTop:'1px solid var(--bdr)',background:'var(--sur3)',display:'flex',alignItems:'center',justifyContent:'space-between',gap:8}} onClick={()=>setViewJob(j)}><div style={{flex:1,minWidth:0}}><div style={{fontSize:12,fontWeight:500,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{j.equipment||j.job_id}</div><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--txd)',marginTop:2}}>{j.date||'—'}</div></div><StBadge s={j.status}/></div>))}
            </div>
          );})}
          {!customers.length&&<div className="empty"><div className="ei">🏢</div>No customers yet.</div>}
        </div>
      </>}
    </div>
    {viewJob&&<JobDetailModal job={viewJob} onClose={()=>setViewJob(null)}/>}
    {form!==null&&(<Modal title={form?.id?'Edit Customer':'New Customer'} onClose={()=>setForm(null)} onSave={save} saveLabel={form?.id?'Save':'Add Customer'}>
      <div className="fg"><label className="fl">Company Name</label><input className="fi" value={f.company||''} onChange={e=>setF({...f,company:e.target.value})}/></div>
      <div className="fr"><div className="fg"><label className="fl">Contact Name</label><input className="fi" value={f.contact||''} onChange={e=>setF({...f,contact:e.target.value})}/></div><div className="fg"><label className="fl">Phone</label><input className="fi" value={f.phone||''} onChange={e=>setF({...f,phone:e.target.value})}/></div></div>
      <div className="fg"><label className="fl">Email</label><input className="fi" type="email" value={f.email||''} onChange={e=>setF({...f,email:e.target.value})}/></div>
      <div className="fg"><label className="fl">Address</label><textarea className="fta" style={{minHeight:55}} value={f.address||''} onChange={e=>setF({...f,address:e.target.value})}/></div>
      <div className="fg"><label className="fl">Notes</label><textarea className="fta" value={f.notes||''} onChange={e=>setF({...f,notes:e.target.value})}/></div>
    </Modal>)}
  </>);
}

function Technicians({technicians,onAdd,onEdit,onDelete,loading}){
  const [form,setForm]=useState(null);
  const [f,setF]=useState({});
  const open=(t)=>{setF(t?{...t}:{status:'Available'});setForm(t||{});};
  const save=()=>{const ini=(f.name||'').split(' ').map(w=>w[0]).join('').toUpperCase().slice(0,2);form?.id?onEdit({...f,initials:ini}):onAdd({...f,initials:ini});setForm(null);};
  return(<>
    <div className="panel"><div className="ph"><div className="pt">Technicians ({technicians.length})</div><button className="btn bp bs" onClick={()=>open(null)}>+ Add</button></div>
      {loading?<Loading/>:<div className="tgrid">{technicians.map(t=>(<div key={t.id} className="tc"><div style={{display:'flex',alignItems:'center',gap:10,marginBottom:10}}><div className={"tav "+(t.status||'Offline')}>{(t.initials||(t.name||'?').substring(0,2)).toUpperCase()}</div><div><div style={{fontSize:13,fontWeight:500}}>{t.name}</div><StBadge s={t.status}/></div></div><div style={{fontSize:11,color:'var(--txd)',marginBottom:3,fontFamily:"'IBM Plex Mono',monospace"}}>📧 {t.email||'—'}</div><div style={{fontSize:11,color:'var(--txd)',marginBottom:3,fontFamily:"'IBM Plex Mono',monospace"}}>📞 {t.phone||'—'}</div><div style={{display:'flex',gap:6,marginTop:10}}><button className="btn bg bs" style={{flex:1,height:40}} onClick={()=>open(t)}>✏️ Edit</button><button className="btn bd bs" style={{height:40}} onClick={()=>onDelete(t.id)}>🗑</button></div></div>))}{!technicians.length&&<div className="empty" style={{gridColumn:'1/-1'}}><div className="ei">👷</div>No technicians yet.</div>}</div>}
    </div>
    {form!==null&&(<Modal title={form?.id?'Edit Technician':'New Technician'} onClose={()=>setForm(null)} onSave={save} saveLabel={form?.id?'Save':'Add'}>
      <div className="fr"><div className="fg"><label className="fl">Full Name</label><input className="fi" value={f.name||''} onChange={e=>setF({...f,name:e.target.value})}/></div><div className="fg"><label className="fl">Status</label><select className="fsl" value={f.status||'Available'} onChange={e=>setF({...f,status:e.target.value})}><option>Available</option><option>Busy</option><option>Offline</option></select></div></div>
      <div className="fr"><div className="fg"><label className="fl">Email</label><input className="fi" type="email" value={f.email||''} onChange={e=>setF({...f,email:e.target.value})}/></div><div className="fg"><label className="fl">Phone</label><input className="fi" value={f.phone||''} onChange={e=>setF({...f,phone:e.target.value})}/></div></div>
      <div className="fg"><label className="fl">Current Job</label><input className="fi" value={f.current_job||''} onChange={e=>setF({...f,current_job:e.target.value})}/></div>
    </Modal>)}
  </>);
}

function Schedule({ jobs, calNotes, onSaveNote }) {
  const now = new Date();
  const [vd, setVd] = useState(new Date(now.getFullYear(), now.getMonth(), 1));
  const [selectedDate, setSelectedDate] = useState(null);
  const [search, setSearch] = useState('');
  const searchRef = useRef(null);
  const dim = new Date(vd.getFullYear(), vd.getMonth()+1, 0).getDate();
  const fd = new Date(vd.getFullYear(), vd.getMonth(), 1).getDay();
  const days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const dateKey = (d) => `${vd.getFullYear()}-${String(vd.getMonth()+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
  const jobsFor = d => jobs.filter(j => j.date === dateKey(d));
  const noteFor = (key) => calNotes[key];
  const hasNote = d => calNotes[dateKey(d)]?.note_text?.trim();
  const cells = [...Array(fd).fill(null), ...Array.from({length:dim}, (_,i) => i+1)];
  const handleDayClick = (d) => { const key = dateKey(d); setSelectedDate(prev => prev === key ? null : key); setSearch(''); };
  const q = search.trim().toLowerCase();
  const searchResults = q ? (() => {
    const matched = [];
    jobs.forEach(j => { if((j.customer||'').toLowerCase().includes(q)||(j.equipment||'').toLowerCase().includes(q)||(j.notes||'').toLowerCase().includes(q)||(j.job_id||'').toLowerCase().includes(q)) matched.push({ date: j.date, job: j, noteText: null }); });
    Object.entries(calNotes).forEach(([date, note]) => { if((note.note_text||'').toLowerCase().includes(q)){ if(!matched.find(m=>m.date===date&&!m.noteText)) matched.push({date,job:null,noteText:note.note_text}); else matched.filter(m=>m.date===date).forEach(m=>{m.noteText=note.note_text;}); } });
    return matched.filter(m=>m.date).sort((a,b)=>b.date.localeCompare(a.date));
  })() : [];
  const highlight = (text, q) => { if(!q||!text) return text; const idx=text.toLowerCase().indexOf(q); if(idx===-1) return text; return <>{text.slice(0,idx)}<mark style={{background:'rgba(0,200,255,0.25)',color:'var(--ac)',borderRadius:2,padding:'0 2px'}}>{text.slice(idx,idx+q.length)}</mark>{text.slice(idx+q.length)}</>; };
  const groupedResults = searchResults.reduce((acc,m)=>{ if(!acc[m.date]) acc[m.date]={jobs:[],noteText:null}; if(m.job) acc[m.date].jobs.push(m.job); if(m.noteText) acc[m.date].noteText=m.noteText; return acc; },{});
  const fmtDate = (ds) => { const [y,mo,d]=ds.split('-').map(Number); return new Date(y,mo-1,d).toLocaleDateString('en-CA',{weekday:'short',month:'short',day:'numeric'}); };
  return (
    <div className="panel">
      <div className="ph"><div className="pt">{vd.toLocaleString('default',{month:'long',year:'numeric'})}</div><div style={{display:'flex',gap:6,alignItems:'center'}}><button className="btn bg bs" onClick={()=>setVd(new Date(vd.getFullYear(),vd.getMonth()-1,1))}>‹</button><button className="btn bg bs" onClick={()=>setVd(new Date(now.getFullYear(),now.getMonth(),1))}>●</button><button className="btn bg bs" onClick={()=>setVd(new Date(vd.getFullYear(),vd.getMonth()+1,1))}>›</button></div></div>
      <div style={{padding:'10px 12px',borderBottom:'1px solid var(--bdr)',display:'flex',gap:8}}><input ref={searchRef} className="fi" placeholder="🔍 Search all dates..." value={search} onChange={e=>{setSearch(e.target.value);setSelectedDate(null);}} style={{marginBottom:0,flex:1}}/>{search&&<button className="btn bg bs" onClick={()=>{setSearch('');searchRef.current?.focus();}}>✕</button>}</div>
      {q ? (
        <div style={{padding:12}}>
          {Object.keys(groupedResults).length===0 ? <div className="empty"><div className="ei">🔍</div>No matches for "{search}"</div> : (<>
            <div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:9,color:'var(--txd)',letterSpacing:2,marginBottom:10}}>{Object.keys(groupedResults).length} date{Object.keys(groupedResults).length!==1?'s':''} matched</div>
            {Object.entries(groupedResults).map(([date,{jobs:mj,noteText}])=>(<div key={date} style={{background:'var(--sur2)',border:'1px solid var(--bdr)',borderRadius:6,marginBottom:8,overflow:'hidden'}}><div style={{padding:'8px 12px',borderBottom:(mj.length||noteText)?'1px solid var(--bdr)':'none',display:'flex',alignItems:'center',justifyContent:'space-between',cursor:'pointer',background:'var(--sur3)'}} onClick={()=>{setSearch('');setSelectedDate(date);setVd(new Date(date.slice(0,7)+'-01'));}}><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:11,color:'var(--ac)',fontWeight:700}}>{fmtDate(date)}</div><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:9,color:'var(--txd)'}}>open ›</div></div>{mj.map(j=>(<div key={j.id} style={{padding:'8px 12px',borderBottom:'1px solid var(--bdr)',display:'flex',justifyContent:'space-between',gap:8,alignItems:'center'}}><div style={{flex:1,minWidth:0}}><div style={{fontSize:13,fontWeight:600}}>{highlight(j.customer||'—',q)}</div><div style={{fontSize:11,color:'var(--txd)',marginTop:1}}>{highlight(j.equipment||'',q)}</div></div><StBadge s={j.status}/></div>))}{noteText&&<div style={{padding:'8px 12px',fontSize:12,color:'var(--txm)',display:'flex',gap:6}}><span style={{color:'var(--am)',flexShrink:0}}>📝</span><span style={{lineHeight:1.5}}>{highlight(noteText.slice(0,160),q)}</span></div>}</div>))}
          </>)}
        </div>
      ) : (<>
        <div className="cg">
          {days.map(d=><div key={d} className="cdl">{d.slice(0,2)}</div>)}
          {cells.map((d,i) => {
            if (!d) return <div key={"e"+i}/>;
            const isToday=d===now.getDate()&&vd.getMonth()===now.getMonth()&&vd.getFullYear()===now.getFullYear();
            const key=dateKey(d); const isSelected=selectedDate===key; const dj=jobsFor(d); const note=hasNote(d);
            return (<div key={d} className={"cd2 "+(isToday?'today ':'')+(note?'has-note ':'')} style={{border:isSelected?'1px solid var(--ac)':isToday?'1px solid var(--ac)':note?'1px solid rgba(255,176,32,0.4)':'1px solid var(--bdr)',background:isSelected?'rgba(0,200,255,0.08)':isToday?'rgba(0,200,255,0.04)':'var(--sur2)',cursor:'pointer'}} onClick={()=>handleDayClick(d)}>
              <div style={{display:'flex',alignItems:'center',gap:2,marginBottom:2}}><div className={"cdn "+(isToday?'tn':'')}>{d}</div>{note&&<div style={{width:5,height:5,borderRadius:'50%',background:'var(--am)',flexShrink:0}}/>}</div>
              {dj.map(j=><div key={j.id} className={"cj "+(j.status||'Pending').replace(' ','')} title={j.customer}>{j.customer||j.job_id}</div>)}
            </div>);
          })}
        </div>
        {selectedDate && (<div style={{padding:'0 12px 12px'}}><CalendarNotePanel dateStr={selectedDate} note={noteFor(selectedDate)} onSave={onSaveNote} onClose={()=>setSelectedDate(null)}/></div>)}
      </>)}
    </div>
  );
}

function Files({files, onUpload, onDelete, uploading, msg}) {
  const [viewing, setViewing] = useState(null);
  const [search, setSearch] = useState('');
  const [show, setShow] = useState('all');          // all | files | notes
  const [notes, setNotes] = useState([]);           // ref_notes (2026-11-10): titled notes kept with the PDFs
  const [editing, setEditing] = useState(null);     // { id?, title, body }
  const [saving, setSaving] = useState(false);
  const fileRef = useRef(null);
  useEffect(() => { db.get('ref_notes').then(r => setNotes(Array.isArray(r) ? r : [])).catch(() => setNotes([])); }, []);
  const say = (t) => msg && msg(t);
  const saveNote = async () => {
    const title = (editing.title || '').trim(), body = editing.body || '';
    if (!title && !body.trim()) return say('⚠️ Add a title or some text first.');
    setSaving(true);
    try {
      const data = { title: title || body.trim().split('\n')[0].slice(0, 60), body, updated_at: new Date().toISOString() };
      const r = editing.id ? await db.update('ref_notes', editing.id, data) : await db.insert('ref_notes', data);
      const rec = Array.isArray(r) ? r[0] : r;
      if (!rec?.id) throw new Error();
      setNotes(p => editing.id ? p.map(n => n.id === rec.id ? rec : n) : [...p, rec]);
      setEditing(null); say('📝 Note saved.');
    } catch { say('⚠️ Could not save the note.'); }
    setSaving(false);
  };
  const deleteNote = async (n) => {
    if (!window.confirm(`Delete the note "${n.title || 'Untitled'}"?`)) return;
    try { await db.delete('ref_notes', n.id); setNotes(p => p.filter(x => x.id !== n.id)); setEditing(null); say('🗑 Note deleted.'); }
    catch { say('⚠️ Delete failed.'); }
  };
  const q = search.toLowerCase();
  const items = [
    ...(show !== 'notes' ? files.filter(f => (f.name || '').toLowerCase().includes(q)).map(f => ({ kind: 'file', key: 'f' + f.id, when: f.created_at, f })) : []),
    ...(show !== 'files' ? notes.filter(n => `${n.title} ${n.body}`.toLowerCase().includes(q)).map(n => ({ kind: 'note', key: 'n' + n.id, when: n.updated_at || n.created_at, n })) : []),
  ].sort((a, b) => new Date(b.when || 0) - new Date(a.when || 0));
  const fmt = (bytes) => { if(!bytes) return '—'; if(bytes<1024) return bytes+' B'; if(bytes<1024*1024) return Math.round(bytes/1024)+' KB'; return (bytes/(1024*1024)).toFixed(1)+' MB'; };
  const day = (d) => d ? new Date(d).toLocaleDateString('en-CA') : '—';
  const preview = (b) => (b || '').replace(/\s+/g, ' ').trim().slice(0, 90);
  const open = (it) => it.kind === 'file' ? setViewing(it.f) : setEditing({ ...it.n });
  const seg = (k, label) => <button key={k} className={`btn bs ${show === k ? 'bp' : 'bg'}`} style={{height:30}} onClick={() => setShow(k)}>{label}</button>;
  return (<>
    <div className="panel">
      <div className="ph"><div className="pt">Files &amp; Notes</div><div style={{display:'flex',gap:8}}><button className="btn bg" onClick={()=>setEditing({ title:'', body:'' })}>📝 New note</button><button className="btn bimport" onClick={()=>fileRef.current?.click()} disabled={uploading}>{uploading?'⏳ Uploading...':'⬆ Upload PDF'}</button></div><input ref={fileRef} type="file" accept="application/pdf" multiple style={{display:'none'}} onChange={e=>onUpload([...e.target.files]).then(()=>e.target.value='')}/></div>
      <div style={{padding:'10px 12px',borderBottom:'1px solid var(--bdr)',display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
        <input className="fi" placeholder="🔍 Search files and notes..." value={search} onChange={e=>setSearch(e.target.value)} style={{marginBottom:0,flex:'1 1 200px'}}/>
        <div style={{display:'flex',gap:4}}>{seg('all',`All ${files.length + notes.length}`)}{seg('files',`📄 Files ${files.length}`)}{seg('notes',`📝 Notes ${notes.length}`)}</div>
      </div>
      <div className="desktop-table tbl">
        <div className="tr hdr" style={{gridTemplateColumns:'28px 1fr 80px 90px 70px'}}><div className="cl"/><div className="cl">Name / Title</div><div className="cl">Size</div><div className="cl">Updated</div><div className="cl">Act.</div></div>
        {items.map(it => (<div key={it.key} className="tr" style={{gridTemplateColumns:'28px 1fr 80px 90px 70px'}} onClick={()=>open(it)}>
          <div style={{fontSize:18}}>{it.kind === 'file' ? '📄' : '📝'}</div>
          <div style={{minWidth:0}}>
            <div className="cm" style={{overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{it.kind === 'file' ? (it.f.name || 'Unnamed') : (it.n.title || 'Untitled note')}</div>
            {it.kind === 'note' && it.n.body && <div className="cs" style={{overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{preview(it.n.body)}</div>}
          </div>
          <div className="cn">{it.kind === 'file' ? fmt(it.f.size) : 'Note'}</div>
          <div className="cn">{day(it.when)}</div>
          <div style={{display:'flex',gap:4}} onClick={e=>e.stopPropagation()}>
            <button className="btn bg bs" onClick={()=>open(it)}>{it.kind === 'file' ? '👁' : '✏️'}</button>
            <button className="btn bd bs" onClick={()=>it.kind === 'file' ? onDelete(it.f) : deleteNote(it.n)}>🗑</button>
          </div>
        </div>))}
        {!items.length&&!uploading&&<div className="empty"><div className="ei">📁</div>{search?'No match.':'No files or notes yet.'}</div>}
        {uploading&&<Loading/>}
      </div>
      <div className="mobile-cards" style={{padding:12}}>
        {items.map(it=>(<div key={it.key} onClick={()=>open(it)} style={{background:'var(--sur2)',border:'1px solid var(--bdr)',borderRadius:8,padding:'12px 14px',marginBottom:10,display:'flex',alignItems:'center',gap:12,cursor:'pointer'}}>
          <div style={{fontSize:28,flexShrink:0}}>{it.kind === 'file' ? '📄' : '📝'}</div>
          <div style={{flex:1,minWidth:0}}>
            <div style={{fontSize:13,fontWeight:600,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{it.kind === 'file' ? (it.f.name||'Unnamed') : (it.n.title || 'Untitled note')}</div>
            <div style={{fontSize:11,color:'var(--txd)',marginTop:3,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{it.kind === 'file' ? fmt(it.f.size) : (preview(it.n.body) || day(it.when))}</div>
          </div>
          <div style={{display:'flex',gap:6,flexShrink:0}} onClick={e=>e.stopPropagation()}>
            <button className="btn bg bs" style={{height:40}} onClick={()=>open(it)}>{it.kind === 'file' ? '👁' : '✏️'}</button>
            <button className="btn bd bs" style={{height:40}} onClick={()=>it.kind === 'file' ? onDelete(it.f) : deleteNote(it.n)}>🗑</button>
          </div>
        </div>))}
        {!items.length&&!uploading&&<div className="empty"><div className="ei">📁</div>No files or notes yet.</div>}
        {uploading&&<Loading/>}
      </div>
    </div>
    {viewing&&(<div className="mbg" onClick={()=>setViewing(null)}><div style={{background:'var(--sur)',border:'1px solid var(--bdr2)',borderRadius:8,width:'100%',maxWidth:860,height:'88vh',display:'flex',flexDirection:'column'}} onClick={e=>e.stopPropagation()}><div className="mh"><div className="mt" style={{fontSize:13}}>{viewing.name}</div><div style={{display:'flex',gap:8}}><a href={viewing.url} target="_blank" rel="noreferrer" className="btn bg bs" style={{textDecoration:'none'}}>⬇</a><button className="mc" onClick={()=>setViewing(null)}>×</button></div></div><div style={{flex:1,overflow:'hidden'}}><iframe src={viewing.url+'#toolbar=1&navpanes=0'} style={{width:'100%',height:'100%',border:'none'}} title={viewing.name}/></div></div></div>)}
    {editing&&(<div className="mbg" onClick={()=>!saving&&setEditing(null)}><div style={{background:'var(--sur)',border:'1px solid var(--bdr2)',borderRadius:8,width:'100%',maxWidth:760,maxHeight:'90vh',display:'flex',flexDirection:'column'}} onClick={e=>e.stopPropagation()}>
      <div className="mh"><div className="mt" style={{fontSize:13}}>{editing.id ? '📝 Edit note' : '📝 New note'}</div><button className="mc" onClick={()=>!saving&&setEditing(null)}>×</button></div>
      <div style={{padding:'14px 16px',display:'flex',flexDirection:'column',gap:10,flex:1,minHeight:0}}>
        <input className="fi" autoFocus={!editing.id} placeholder="Title (e.g. DWX-53DC spindle swap procedure)" value={editing.title} onChange={e=>setEditing(n=>({...n,title:e.target.value}))} style={{marginBottom:0,fontSize:16,fontWeight:600}}/>
        <textarea className="fi" placeholder="Write your note..." value={editing.body} onChange={e=>setEditing(n=>({...n,body:e.target.value}))} style={{marginBottom:0,flex:1,minHeight:'45vh',resize:'vertical',fontSize:14,lineHeight:1.5}}/>
        {editing.id && <div style={{fontSize:11,color:'var(--txd)'}}>Last saved {new Date(editing.updated_at || editing.created_at).toLocaleString('en-CA')}</div>}
      </div>
      <div style={{display:'flex',gap:8,padding:'12px 16px',borderTop:'1px solid var(--bdr)'}}>
        {editing.id && <button className="btn bd" onClick={()=>deleteNote(editing)}>🗑 Delete</button>}
        <button className="btn bg" style={{marginLeft:'auto'}} onClick={()=>setEditing(null)} disabled={saving}>Cancel</button>
        <button className="btn bp" onClick={saveNote} disabled={saving}>{saving ? 'Saving…' : 'Save note'}</button>
      </div>
    </div></div>)}
  </>);
}

function Archive({jobs,onEdit,onDelete,loading}){
  const [viewJob,setViewJob]=useState(null);
  const [search,setSearch]=useState('');
  const [clientFilter,setClientFilter]=useState('');
  const archived=jobs.filter(isArchived);
  const clients=[...new Set(archived.map(j=>j.customer).filter(Boolean))].sort();
  const filtered=[...archived].sort((a,b)=>new Date(b.date)-new Date(a.date)).filter(j=>{ const q=search.toLowerCase(); const ms=!q||(j.customer||'').toLowerCase().includes(q)||(j.equipment||'').toLowerCase().includes(q)||(j.job_id||'').toLowerCase().includes(q); const mc=!clientFilter||j.customer===clientFilter; return ms&&mc; });
  return(<>
    <div className="panel">
      <div className="ph"><div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}}><div className="pt">Archive</div><span style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:9,color:'var(--txd)',background:'var(--sur2)',border:'1px solid var(--bdr)',padding:'2px 7px',borderRadius:3}}>30+ DAYS</span></div><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--txd)'}}>{filtered.length} jobs</div></div>
      <div style={{padding:'10px 12px',borderBottom:'1px solid var(--bdr)',display:'flex',gap:8,flexWrap:'wrap'}}><input className="fi" placeholder="🔍 Search archive..." value={search} onChange={e=>setSearch(e.target.value)} style={{marginBottom:0,flex:2,minWidth:140}}/><select className="fsl" value={clientFilter} onChange={e=>setClientFilter(e.target.value)} style={{flex:1,minWidth:120,marginBottom:0}}><option value="">All clients</option>{clients.map(c=><option key={c}>{c}</option>)}</select></div>
      <div className="desktop-table tbl">
        <div className="tr hdr" style={{gridTemplateColumns:'90px 1fr 110px 90px 80px 70px'}}><div className="cl">ID</div><div className="cl">Customer/Equip</div><div className="cl">Tech</div><div className="cl">Date</div><div className="cl">Amount</div><div className="cl">Act.</div></div>
        {loading?<Loading/>:filtered.map(j=>(<div key={j.id} className="tr" style={{gridTemplateColumns:'90px 1fr 110px 90px 80px 70px',opacity:.8}} onClick={()=>setViewJob(j)}><div className="ci" style={{color:'var(--txd)'}}>{j.job_id}</div><div><div className="cm" style={{color:'var(--txm)'}}>{j.customer||'—'}</div><div className="cs">{j.equipment||'—'}</div></div><div className="cd">{j.technician||'—'}</div><div className="cn">{j.date||'—'}</div><div className="cv" style={{color:'var(--txm)'}}>{j.amount?'$'+j.amount:'—'}</div><div style={{display:'flex',gap:4}} onClick={e=>e.stopPropagation()}><button className="btn bg bs" onClick={()=>onEdit(j)}>✏️</button><button className="btn bd bs" onClick={()=>onDelete(j.id)}>🗑</button></div></div>))}
        {!filtered.length&&!loading&&<div className="empty"><div className="ei">🗄</div>{search||clientFilter?'No match.':'No archived jobs yet.'}</div>}
      </div>
      <div className="mobile-cards" style={{padding:12}}>
        {loading?<Loading/>:filtered.map(j=>(<div key={j.id} style={{background:'var(--sur2)',border:'1px solid var(--bdr)',borderRadius:8,padding:'12px 14px',marginBottom:10,opacity:.85,cursor:'pointer'}} onClick={()=>setViewJob(j)}><div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:8}}><div style={{flex:1,minWidth:0}}><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--txd)',marginBottom:3}}>{j.job_id}</div><div style={{fontSize:14,fontWeight:600,color:'var(--txm)'}}>{j.customer||'—'}</div><div style={{fontSize:11,color:'var(--txd)',marginTop:2}}>{j.equipment||'—'}</div></div><div style={{textAlign:'right',flexShrink:0}}><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--txd)',marginBottom:4}}>{j.date||'—'}</div>{j.amount&&<div style={{fontFamily:"'Rajdhani',sans-serif",fontWeight:700,fontSize:16,color:'var(--txm)'}}>${j.amount}</div>}</div></div></div>))}
        {!loading&&!filtered.length&&<div className="empty"><div className="ei">🗄</div>No archived jobs.</div>}
      </div>
    </div>
    {viewJob&&<JobDetailModal job={viewJob} onClose={()=>setViewJob(null)} onEdit={onEdit}/>}
  </>);
}

// ════════════════════════════════════════════════════════════════════════════
// VPanel Report Parser — matches the REAL raw report format (confirmed
// against actual exports from DWX-51D/52D/52DCi). This is NOT YAML:
// section headers have no colon, leaf fields do ("KEY: value"), and values
// are bare comma-separated numbers for coordinate triplets / offset tables.
// ════════════════════════════════════════════════════════════════════════════

function extractSystemReportBlock(rawText) {
  const startTok = "<< SYSTEM REPORT >>";
  const s = rawText.indexOf(startTok);
  if (s === -1) throw new Error('No "<< SYSTEM REPORT >>" marker found in this text.');
  const afterStart = s + startTok.length;
  const endTok = "<< END >>";
  const e = rawText.indexOf(endTok, afterStart);
  return rawText.slice(afterStart, e === -1 ? undefined : e);
}

// Splits a pasted blob that may contain several concatenated reports (and/or
// trailing "<< SERVICE TOOL INFORMATION >>" blocks) into one chunk per report.
// Handles both the legacy "<< SYSTEM REPORT >>" marker and the newer DMS
// "# << SystemReport >>" marker (a blob won't mix the two in practice).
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

// Indentation-tree parser for a single extracted report body. Section
// headers (no colon, or "KEY:" with nothing after it) become nested
// objects; "KEY: value" lines become leaves. Continuation lines with an
// empty key (FATAL ERROR LOG's "     : 102E, 0000" rows) get folded into
// an array under the most recently-set key at that indent level.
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

// ────────────────────────────────────────────────────────────────────────────
// Diagnostic rule set — dictated directly by the shop's own calibration
// technician (Aug 2026) from real machine-side experience, not inferred from
// the report format. Order of priority, in the technician's own words:
//
//  1. Gradient (X or Y) magnitude > 0.001, and STABLE (not bouncing per #2)
//     → spindle misalignment.
//  2. Gradient (X or Y) bouncing ≥0.0005 between consecutive reports —
//     regardless of whether it's inside or outside the ±0.001 tolerance —
//     → collet wear (replace the collet). Takes priority over #1 for the
//     same axis: a bouncing-and-out-of-tolerance gradient is collet wear,
//     not misalignment.
//  3. Origin drift: any single axis (X, Y, or Z) bouncing ≥100 units between
//     consecutive reports → flag that specific axis. Independent of gradient
//     — this is measured regardless of gradient status.
//  4. A/B-axis P1/P2 gap (A = Y-gap, B = X-gap):
//       stable and > 100 units            → axis alignment issue
//       bouncing ≥100 units               → ballscrew wear (not repeating) —
//                                            A-gap → Y-axis, B-gap → X-axis
//     Confirmed via real correction logs (two different machines/models):
//     gradient is computed downstream of the A/B P1/P2 points, so if
//     gradient is ALSO flagged at the same time the gap is bouncing,
//     address the ballscrew FIRST, then re-check gradient.
//  5. Magazine offset bouncing ≥100 units, disambiguated by which axis
//     bounced: X or Y axis → misaligned axis (that axis specifically). Z
//     axis → ballscrew fault. NOT gated on gradient: the magazine offset
//     reading is captured as its own self-contained first step (pick up
//     calibration pin → measure a cylinder on the magazine → put tool away →
//     re-grab tool to measure the rest of the machine's positions), fully
//     decoupled from the rotary positioning gradient is derived from.
//  6. Base tool length bouncing ≥100 units, while BOTH the Z origin axis and
//     the magazine Z-axis value stay clean → bad tool setter switch (the
//     switch itself is at fault, not a mechanical Z-axis problem).
//  7. Angle offset — A-axis and B-axis independently, using AngleOffset(Base)
//     with index 0 excluded (fixed baseline, not a real measured point):
//       range (max − min) of the remaining values > 200 units, OR
//       any two ADJACENT values differing by > 50 units
//     → bad A-axis / bad B-axis (whichever array tripped it). Not gated on
//     gradient.
// ────────────────────────────────────────────────────────────────────────────
const DWX_THRESHOLDS = {
  priorityOrder: [
    // Bounce checks first — these represent active wear and take priority
    // over the corresponding stable/magnitude check on the same metric.
    "spindle_gradient_x_drift",
    "spindle_gradient_y_drift",
    "a_axis_p1_p2_gap_drift",
    "b_axis_p1_p2_gap_drift",
    // Stable/magnitude checks.
    "spindle_gradient_x_collet_wear",
    "spindle_gradient_y_collet_wear",
    "a_axis_p1_p2_gap",
    "b_axis_p1_p2_gap",
    // Independent axis/positional checks.
    "origin_x_drift",
    "origin_y_drift",
    "origin_z_drift",
    "magazine_offset_drift",
    "base_tool_length_drift",
    // Angle-offset bounce (new, 2026-09-23) outranks the same-metric
    // single-report range check, same convention as gradient/gap above.
    "a_axis_angle_offset_drift",
    "b_axis_angle_offset_drift",
    "a_axis_angle_offset",
    "b_axis_angle_offset",
  ],
  aAxisP1P2YGapMax: 100,
  bAxisP1P2XGapMax: 100,
  spindleGradientXColletWearMax: 0.001,
  spindleGradientYColletWearMax: 0.001,
  // Rate-of-change ("bounce") triggers — a value can sit safely inside its
  // hard tolerance but still be moving unusually fast report-to-report,
  // which is itself the diagnostic signal (see rule 2 above). Threshold =
  // max allowed |value[n] − value[n-1]| between two consecutive saved
  // reports for the same machine.
  //
  // Tightened 2026-09-23 per Devon (shop owner): A/B-axis gap, origin,
  // magazine offset, and base tool length bounce tolerances all dropped
  // 100 -> 50 units. (The A/B-axis gap STABLE/magnitude tolerance above --
  // aAxisP1P2YGapMax / bAxisP1P2XGapMax -- is unchanged at 100; only the
  // report-to-report jump tolerance got tighter.)
  spindleGradientXStepMax: 0.0005,
  spindleGradientYStepMax: 0.0005,
  aAxisP1P2YGapStepMax: 50,
  bAxisP1P2XGapStepMax: 50,
  originAxisStepMax: 50,
  magazineOffsetStepMax: 50,
  baseToolLengthStepMax: 50,
  angleOffsetRangeMax: 200,
  angleOffsetAdjacentDiffMax: 50,
  // NEW 2026-09-23: AngleOffset(Base) RANGE moving >=100 units between
  // consecutive reports signals that axis is wearing and not repeating.
  // Separate from angleOffsetRangeMax above (that's "is this ONE report's
  // curve too spread out"; this is "did the spread change a lot since last
  // time").
  angleOffsetRangeStepMax: 100,
};

const MACHINE_PROFILES = {
  "DWX-52DCi": { thresholds: DWX_THRESHOLDS, thresholdsValidated: true },
  "DWX-52D":   { thresholds: DWX_THRESHOLDS, thresholdsValidated: true },
  "DWX-53DC":  { thresholds: DWX_THRESHOLDS, thresholdsValidated: false },
  "DWX-51D":   { thresholds: DWX_THRESHOLDS, thresholdsValidated: false },
};
const DEFAULT_PROFILE = { thresholds: DWX_THRESHOLDS, thresholdsValidated: false };
function getProfile(model) { return MACHINE_PROFILES[model] || DEFAULT_PROFILE; }

// ════════════════════════════════════════════════════════════════════════════
// NEWER REPORT FORMAT — "# << SystemReport >>" (DMS export, e.g. DWX-53DC).
// This is a YAML-ish format: mixed-case keys, inline "{x: .., y: .., z: ..}"
// objects, and "[..]" arrays. It's structurally different from the all-caps
// "<< SYSTEM REPORT >>" format, so it gets its own parser, then a normalizer
// that maps it into the SAME section tree the existing diagnostics consume —
// so every downstream check, trend extractor, and chart works unchanged.
// ════════════════════════════════════════════════════════════════════════════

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

// Map the new-format tree into the legacy section tree the diagnostics expect.
function normalizeNewToLegacy(tree) {
  const rac = tree.RotaryAxisCorrection || {};
  const sections = {};
  // tree.Model / tree.SerialNumber come back as an EMPTY OBJECT ({}), not a
  // missing value, when the source line has nothing after the colon (e.g.
  // "SerialNumber:" with no value -- the tree-builder above can't tell that
  // apart from a real nested section like "FIRMWARE VERSION" and creates an
  // empty child object either way). `|| null` doesn't catch that, since {}
  // is truthy -- it was flowing through as a literal object, then getting
  // stringified into the two characters "{}" wherever it landed (Fleet,
  // mill_reports.serial), creating a bogus machine card. Only accept an
  // actual non-empty string.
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
  // magazine_offset_drift (and the Z-clean gate on base_tool_length_drift)
  // work on DMS-format machines too, instead of silently no-op'ing.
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
  const profile = getProfile(model);
  const rac = sections["ROTARY AXIS CORRECTION"] || {};
  const atc = sections["AUTOMATIC TOOL CHANGER"] || {};
  return {
    model, serial, profile, sections, rac, atc,
    correctionCount: typeof rac["CORRECTION COUNT"] === "number" ? rac["CORRECTION COUNT"] : null,
    archiveKey: `${model || "UNKNOWN_MODEL"}_${serial || "UNKNOWN_SERIAL"}`,
  };
}

function parseVPanelReport(rawText) {
  const text = (rawText || "").trim();
  if (!text) throw new Error("Empty report text");
  // Route by format: newer DMS "# << SystemReport >>" vs legacy all-caps.
  if (isNewFormat(text) && text.indexOf("<< SYSTEM REPORT >>") === -1) {
    return parseVPanelReportNew(text);
  }
  const block = extractSystemReportBlock(text);
  const sections = parseReportBody(block);
  const model = sections.MODEL || null;
  const serial = sections["SERIAL NUMBER"] || null;
  const profile = getProfile(model);
  const rac = sections["ROTARY AXIS CORRECTION"] || {};
  const atc = sections["AUTOMATIC TOOL CHANGER"] || {};
  return {
    model, serial, profile, sections, rac, atc,
    correctionCount: typeof rac["CORRECTION COUNT"] === "number" ? rac["CORRECTION COUNT"] : null,
    archiveKey: `${model || "UNKNOWN_MODEL"}_${serial || "UNKNOWN_SERIAL"}`,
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

// ── Rule 1 / 2 — Spindle Gradient (X and Y, each independently) ─────────────
// Hard-tolerance (magnitude) check: |value| > 0.001 → flagged. On its own,
// while stable, this reads as spindle misalignment (rule 1). The companion
// *Drift check right below it is what determines whether "stable" is true.
function diagnoseGradientHard(r, axis) {
  const grad = r.rac["SPINDLE GRADIENT"];
  if (!grad || typeof grad[axis] !== "number") return null;
  const v = grad[axis];
  const threshold = axis === "X" ? r.profile.thresholds.spindleGradientXColletWearMax : r.profile.thresholds.spindleGradientYColletWearMax;
  return { check: `spindle_gradient_${axis.toLowerCase()}_collet_wear`, axis, currentValue: v, threshold, flagged: Math.abs(v) > threshold, thresholdsValidatedForModel: r.profile.thresholdsValidated };
}
function diagnoseSpindleGradientXHard(r) { return diagnoseGradientHard(r, "X"); }
function diagnoseSpindleGradientYHard(r) { return diagnoseGradientHard(r, "Y"); }

// Bounce (rate-of-change) check: |value[n] − value[n-1]| ≥ 0.0005 between
// consecutive reports for the SAME machine, regardless of whether the
// magnitude is inside or outside the ±0.001 hard tolerance. This is collet
// wear (rule 2) and takes priority over the hard-tolerance check above for
// the same axis — see the priority-note pass in diagnoseReport().
function diagnoseGradientDrift(r, axis, previousValue) {
  const grad = r.rac["SPINDLE GRADIENT"];
  if (!grad || typeof grad[axis] !== "number") return null;
  const v = grad[axis];
  const threshold = axis === "X" ? r.profile.thresholds.spindleGradientXStepMax : r.profile.thresholds.spindleGradientYStepMax;
  const result = { check: `spindle_gradient_${axis.toLowerCase()}_drift`, axis, currentValue: v, previousValue: previousValue ?? null, delta: null, threshold, flagged: false, thresholdsValidatedForModel: r.profile.thresholdsValidated };
  if (previousValue != null) {
    result.delta = v - previousValue;
    result.flagged = Math.abs(result.delta) >= threshold;
  }
  return result;
}
function diagnoseSpindleGradientXDrift(r, previousGradientX) { return diagnoseGradientDrift(r, "X", previousGradientX); }
function diagnoseSpindleGradientYDrift(r, previousGradientY) { return diagnoseGradientDrift(r, "Y", previousGradientY); }

// ── Rule 4 — A/B-axis P1/P2 gap (A = Y-gap, B = X-gap) ───────────────────────
// Stable/magnitude check: gap > 100 units → axis alignment issue.
function diagnoseAxisGap(r, axisKey, gapFn, checkKey, thresholdKey) {
  const ax = r.rac[axisKey];
  if (!ax) return null;
  const gap = gapFn(ax);
  if (gap == null) return null;
  const threshold = r.profile.thresholds[thresholdKey];
  return { check: checkKey, gap, threshold, flagged: gap > threshold, thresholdsValidatedForModel: r.profile.thresholdsValidated };
}
function diagnoseAAxisGap(r) { return diagnoseAxisGap(r, "A-AXIS", yGap, "a_axis_p1_p2_gap", "aAxisP1P2YGapMax"); }
function diagnoseBAxisGap(r) { return diagnoseAxisGap(r, "B-AXIS", xGap, "b_axis_p1_p2_gap", "bAxisP1P2XGapMax"); }

// Bounce check: gap moving ≥100 units between consecutive reports → ballscrew
// wear (not repeating) — A-gap → Y-axis ballscrew, B-gap → X-axis ballscrew.
// Confirmed via real correction logs that gradient is computed downstream of
// these P1/P2 points, so when gradient is ALSO flagged at the same time, the
// ballscrew gets addressed first (see the priority-note pass below).
function diagnoseAxisGapDrift(r, axisKey, gapFn, previousGap, checkKey, thresholdKey) {
  const ax = r.rac[axisKey];
  if (!ax) return null;
  const gap = gapFn(ax);
  if (gap == null) return null;
  const threshold = r.profile.thresholds[thresholdKey];
  const result = { check: checkKey, gap, previousGap: previousGap ?? null, delta: null, threshold, flagged: false, thresholdsValidatedForModel: r.profile.thresholdsValidated };
  if (previousGap != null) {
    result.delta = gap - previousGap;
    result.flagged = Math.abs(result.delta) >= threshold;
  }
  return result;
}
function diagnoseAAxisGapDrift(r, previousAGap) { return diagnoseAxisGapDrift(r, "A-AXIS", yGap, previousAGap, "a_axis_p1_p2_gap_drift", "aAxisP1P2YGapStepMax"); }
function diagnoseBAxisGapDrift(r, previousBGap) { return diagnoseAxisGapDrift(r, "B-AXIS", xGap, previousBGap, "b_axis_p1_p2_gap_drift", "bAxisP1P2XGapStepMax"); }

// ── Rule 3 — Origin drift, per axis (X / Y / Z independently) ───────────────
// Any single axis bouncing ≥100 units between consecutive reports → flag
// that axis. Not gated on gradient — measured regardless.
function diagnoseOriginAxisDrift(r, previousOrigin, idx, axisLabel, checkKey) {
  const origin = extractOrigin(r.sections || {}, r.rac);
  const v = origin[idx];
  if (v == null) return null;
  const threshold = r.profile.thresholds.originAxisStepMax;
  const prevV = Array.isArray(previousOrigin) ? previousOrigin[idx] : null;
  const result = { check: checkKey, axis: axisLabel, currentValue: v, previousValue: prevV ?? null, delta: null, threshold, flagged: false, thresholdsValidatedForModel: r.profile.thresholdsValidated };
  if (prevV != null) {
    result.delta = v - prevV;
    result.flagged = Math.abs(result.delta) >= threshold;
  }
  return result;
}
function diagnoseOriginXDrift(r, previousOrigin) { return diagnoseOriginAxisDrift(r, previousOrigin, 0, "X", "origin_x_drift"); }
function diagnoseOriginYDrift(r, previousOrigin) { return diagnoseOriginAxisDrift(r, previousOrigin, 1, "Y", "origin_y_drift"); }
function diagnoseOriginZDrift(r, previousOrigin) { return diagnoseOriginAxisDrift(r, previousOrigin, 2, "Z", "origin_z_drift"); }

// ── Rule 5 — Magazine offset bounce, dual-cause ──────────────────────────────
// Any axis of the magazine position offset bouncing ≥100 units between
// consecutive reports → axis misalignment OR ballscrew wear (not
// disambiguated). Deliberately NOT gated on gradient: the magazine offset
// reading is captured as a self-contained first step in the calibration
// sequence (pick up calibration pin → measure a cylinder on the magazine →
// put tool away → re-grab tool to measure the rest of the machine's
// positions) with no rotary positioning involved, so it has no mechanical
// path back to the gradient reading.
function diagnoseMagazineOffsetDrift(r, previousMagazineOffset) {
  const current = r.atc["MAGAZINE POSITION OFFSET"];
  if (!Array.isArray(current)) return null;
  const threshold = r.profile.thresholds.magazineOffsetStepMax;
  const axisNames = ["X", "Y", "Z"];
  const result = {
    check: "magazine_offset_drift", currentMagazineOffset: current,
    previousMagazineOffset: previousMagazineOffset ?? null,
    delta: null, flaggedAxes: [], threshold, flagged: false,
    thresholdsValidatedForModel: r.profile.thresholdsValidated,
  };
  if (!Array.isArray(previousMagazineOffset)) return result;
  const delta = {};
  current.forEach((v, i) => { delta[axisNames[i] || i] = v - (previousMagazineOffset[i] ?? v); });
  result.delta = delta;
  result.flaggedAxes = Object.entries(delta).filter(([, d]) => Math.abs(d) >= threshold).map(([axis]) => axis);
  result.flagged = result.flaggedAxes.length > 0;
  return result;
}

// ── Rule 6 — Base tool length bounce → bad tool setter switch ───────────────
// Bouncing ≥100 units while BOTH the Z-origin axis and the magazine Z-axis
// value stay clean (< 100 units of their own movement) isolates the cause to
// the tool setter switch itself, since every other Z-related reading is
// stable. If either Z reference also moved, the bounce is more likely
// explained by real Z-axis movement rather than a switch fault, so this does
// NOT get flagged as a tool-setter issue in that case.
function diagnoseBaseToolLengthDrift(r, previousBaseToolLength, previousOrigin, previousMagazineOffset) {
  const current = r.rac["BASE TOOL LENGTH"];
  if (typeof current !== "number") return null;
  const threshold = r.profile.thresholds.baseToolLengthStepMax;
  const result = {
    check: "base_tool_length_drift", currentValue: current,
    previousValue: previousBaseToolLength ?? null, delta: null,
    threshold, flagged: false, bounceObservedButZDirty: false,
    thresholdsValidatedForModel: r.profile.thresholdsValidated,
  };
  if (previousBaseToolLength == null) return result;
  result.delta = current - previousBaseToolLength;
  const bounced = Math.abs(result.delta) >= threshold;
  if (!bounced) return result;

  const origin = extractOrigin(r.sections || {}, r.rac);
  const originZ = origin[2];
  const originZPrev = Array.isArray(previousOrigin) ? previousOrigin[2] : null;
  const originZClean = originZ == null || originZPrev == null || Math.abs(originZ - originZPrev) < r.profile.thresholds.originAxisStepMax;

  const mag = r.atc["MAGAZINE POSITION OFFSET"];
  const magZ = Array.isArray(mag) ? mag[2] : null;
  const magZPrev = Array.isArray(previousMagazineOffset) ? previousMagazineOffset[2] : null;
  const magZClean = magZ == null || magZPrev == null || Math.abs(magZ - magZPrev) < r.profile.thresholds.magazineOffsetStepMax;

  if (originZClean && magZClean) {
    result.flagged = true;
  } else {
    result.bounceObservedButZDirty = true;
  }
  return result;
}

// ── Rule 7 — Angle offset, A and B independently ─────────────────────────────
// Using AngleOffset(Base), with index 0 excluded (it's a fixed baseline, not
// a real measured point): range (max − min) of the remaining values > 200
// units, OR any two ADJACENT values differing by > 50 units → bad A/B axis.
// Not gated on gradient.
function diagnoseAxisAngleOffset(r, axisKey, axisLabel, checkKey) {
  const ax = r.rac[axisKey];
  const rawCurve = ax && ax["ANGLE OFFSET (BASE)"];
  if (!Array.isArray(rawCurve) || rawCurve.length < 2) return null;
  const trimmed = rawCurve.slice(1).filter(v => typeof v === "number" && !Number.isNaN(v));
  if (trimmed.length < 2) return null;
  const range = Math.max(...trimmed) - Math.min(...trimmed);
  let maxAdjacentDiff = 0;
  for (let i = 1; i < trimmed.length; i++) maxAdjacentDiff = Math.max(maxAdjacentDiff, Math.abs(trimmed[i] - trimmed[i - 1]));
  const rangeThreshold = r.profile.thresholds.angleOffsetRangeMax;
  const adjacentThreshold = r.profile.thresholds.angleOffsetAdjacentDiffMax;
  return {
    check: checkKey, axis: axisLabel, curve: rawCurve, trimmedCurve: trimmed,
    range, rangeThreshold, maxAdjacentDiff, adjacentThreshold,
    flagged: range > rangeThreshold || maxAdjacentDiff > adjacentThreshold,
    thresholdsValidatedForModel: r.profile.thresholdsValidated,
  };
}
function diagnoseAAxisAngleOffset(r) { return diagnoseAxisAngleOffset(r, "A-AXIS", "A", "a_axis_angle_offset"); }
function diagnoseBAxisAngleOffset(r) { return diagnoseAxisAngleOffset(r, "B-AXIS", "B", "b_axis_angle_offset"); }

// Reads just the current report's own angle-offset range for a given axis
// (same trim/range math as diagnoseAxisAngleOffset above, without the
// adjacent-diff part) -- used both by the drift check below and by the
// prev-state tracking in runDiagnosis()/diagnoseFleetHistory() so each
// report's range gets carried forward as "previous" for the next one.
function currentAngleOffsetRange(r, axisKey) {
  const ax = r.rac[axisKey];
  const rawCurve = ax && ax["ANGLE OFFSET (BASE)"];
  if (!Array.isArray(rawCurve) || rawCurve.length < 2) return null;
  const trimmed = rawCurve.slice(1).filter(v => typeof v === "number" && !Number.isNaN(v));
  return trimmed.length >= 2 ? Math.max(...trimmed) - Math.min(...trimmed) : null;
}

// NEW (Devon, 2026-09-23) — report-to-report bounce on the angle-offset
// RANGE itself: if the curve's range moved >=100 units since the previous
// report, that axis is wearing and not repeating position-to-position.
// Separate from the single-report range/adjacent-diff check above (that one
// asks "is THIS report's curve too spread out"; this one asks "did the
// spread change a lot since last time"). Not gated on gradient.
function diagnoseAxisAngleOffsetDrift(r, axisKey, axisLabel, checkKey, previousRange) {
  const range = currentAngleOffsetRange(r, axisKey);
  if (range == null) return null;
  const threshold = r.profile.thresholds.angleOffsetRangeStepMax;
  const result = { check: checkKey, axis: axisLabel, currentRange: range, previousRange: previousRange ?? null, delta: null, threshold, flagged: false, thresholdsValidatedForModel: r.profile.thresholdsValidated };
  if (previousRange != null) {
    result.delta = range - previousRange;
    result.flagged = Math.abs(result.delta) >= threshold;
  }
  return result;
}
function diagnoseAAxisAngleOffsetDrift(r, previousRange) { return diagnoseAxisAngleOffsetDrift(r, "A-AXIS", "A", "a_axis_angle_offset_drift", previousRange); }
function diagnoseBAxisAngleOffsetDrift(r, previousRange) { return diagnoseAxisAngleOffsetDrift(r, "B-AXIS", "B", "b_axis_angle_offset_drift", previousRange); }

const DIAGNOSTIC_CHECKS = {
  spindle_gradient_x_drift: (r, prev) => diagnoseSpindleGradientXDrift(r, prev.gradientX),
  spindle_gradient_y_drift: (r, prev) => diagnoseSpindleGradientYDrift(r, prev.gradientY),
  a_axis_p1_p2_gap_drift: (r, prev) => diagnoseAAxisGapDrift(r, prev.aGap),
  b_axis_p1_p2_gap_drift: (r, prev) => diagnoseBAxisGapDrift(r, prev.bGap),
  spindle_gradient_x_collet_wear: (r) => diagnoseSpindleGradientXHard(r),
  spindle_gradient_y_collet_wear: (r) => diagnoseSpindleGradientYHard(r),
  a_axis_p1_p2_gap: (r) => diagnoseAAxisGap(r),
  b_axis_p1_p2_gap: (r) => diagnoseBAxisGap(r),
  origin_x_drift: (r, prev) => diagnoseOriginXDrift(r, prev.origin),
  origin_y_drift: (r, prev) => diagnoseOriginYDrift(r, prev.origin),
  origin_z_drift: (r, prev) => diagnoseOriginZDrift(r, prev.origin),
  magazine_offset_drift: (r, prev) => diagnoseMagazineOffsetDrift(r, prev.magazineOffset),
  base_tool_length_drift: (r, prev) => diagnoseBaseToolLengthDrift(r, prev.baseToolLength, prev.origin, prev.magazineOffset),
  a_axis_angle_offset: (r) => diagnoseAAxisAngleOffset(r),
  b_axis_angle_offset: (r) => diagnoseBAxisAngleOffset(r),
  a_axis_angle_offset_drift: (r, prev) => diagnoseAAxisAngleOffsetDrift(r, prev.aAngleOffsetRange),
  b_axis_angle_offset_drift: (r, prev) => diagnoseBAxisAngleOffsetDrift(r, prev.bAngleOffsetRange),
};

// Cross-check pass: within the SAME metric, a bounce flag outranks its
// stable/magnitude sibling (rule 2 over rule 1, ballscrew-bounce over
// alignment-magnitude). Across metrics, per rule 4's confirmed resolution,
// a bouncing A/B gap outranks a flagged gradient — ballscrew gets addressed
// first, then gradient gets re-checked. These are annotated onto the result
// objects as `priorityNote` rather than suppressing either flag, so both
// stay visible on the report.
function annotateDiagnosticPriority(results) {
  const byKey = {};
  for (const r of results) byKey[r.check] = r;
  const pair = (hardKey, driftKey, hardCause, driftCause) => {
    const hard = byKey[hardKey], drift = byKey[driftKey];
    if (hard && hard.flagged && drift && drift.flagged) {
      hard.priorityNote = `Also bouncing report-to-report — treat as ${driftCause}, not ${hardCause}. See the accompanying rapid-change flag.`;
    }
  };
  pair("spindle_gradient_x_collet_wear", "spindle_gradient_x_drift", "spindle misalignment", "collet wear");
  pair("spindle_gradient_y_collet_wear", "spindle_gradient_y_drift", "spindle misalignment", "collet wear");
  pair("a_axis_p1_p2_gap", "a_axis_p1_p2_gap_drift", "a Y-axis alignment issue", "Y-axis ballscrew wear");
  pair("b_axis_p1_p2_gap", "b_axis_p1_p2_gap_drift", "an X-axis alignment issue", "X-axis ballscrew wear");
  pair("a_axis_angle_offset", "a_axis_angle_offset_drift", "a bad A-axis (curve spread)", "the A-axis wearing and not repeating");
  pair("b_axis_angle_offset", "b_axis_angle_offset_drift", "a bad B-axis (curve spread)", "the B-axis wearing and not repeating");

  const gradientFlagged = ["spindle_gradient_x_collet_wear", "spindle_gradient_y_collet_wear", "spindle_gradient_x_drift", "spindle_gradient_y_drift"]
    .some(k => byKey[k] && byKey[k].flagged);
  const gapDriftFlags = ["a_axis_p1_p2_gap_drift", "b_axis_p1_p2_gap_drift"].map(k => byKey[k]).filter(g => g && g.flagged);
  if (gradientFlagged && gapDriftFlags.length) {
    for (const g of gapDriftFlags) g.priorityOverGradient = true;
    for (const k of ["spindle_gradient_x_collet_wear", "spindle_gradient_y_collet_wear", "spindle_gradient_x_drift", "spindle_gradient_y_drift"]) {
      const g = byKey[k];
      if (g && g.flagged) g.priorityNote = "The A/B-axis gap is also bouncing — address the ballscrew wear FIRST, then re-check this gradient reading (gradient is computed downstream of the A/B calibration points).";
    }
  }
  return results;
}

function diagnoseReport(r, prev = {}) {
  const order = r.profile.thresholds.priorityOrder;
  const results = [];
  for (const name of order) {
    const fn = DIAGNOSTIC_CHECKS[name];
    if (!fn) continue;
    const out = fn(r, prev);
    if (out) results.push(out);
  }
  return annotateDiagnosticPriority(results);
}

function diagnoseDice3B9B(diceEntry) {
  const b3 = diceEntry?.bottomWidth?.[1];
  const b9 = diceEntry?.bottomWidth?.[3];
  if (b3 == null || b3 === "" || b9 == null || b9 === "") return null;
  const v3 = parseFloat(b3), v9 = parseFloat(b9);
  if (Number.isNaN(v3) || Number.isNaN(v9)) return null;
  const gap = Math.abs(v3 - v9);
  const threshold = 0.05;
  return { check: "dice_3b_9b_bottom_width", v3, v9, gap, threshold, flagged: gap > threshold, thresholdNotValidated: true };
}

const CHECK_INFO = {
  spindle_gradient_x_collet_wear: { label: "Spindle Misalignment X Axis", cause: "Magnitude over ±0.001. If stable report-to-report (see the accompanying rapid-change flag) this points to spindle misalignment.", action: "Re-align the spindle. If it's also bouncing, replace the collet first — see the rapid-change flag." },
  spindle_gradient_y_collet_wear: { label: "Spindle Misalignment Y Axis", cause: "Magnitude over ±0.001. If stable report-to-report (see the accompanying rapid-change flag) this points to spindle misalignment.", action: "Re-align the spindle. If it's also bouncing, replace the collet first — see the rapid-change flag." },
  spindle_gradient_x_drift: { label: "Replace Collet", cause: "Moved ≥0.0005 since the previous report — regardless of whether it's inside or outside the ±0.001 tolerance. This is the signature of collet wear, not progressive misalignment.", action: "Replace the collet." },
  spindle_gradient_y_drift: { label: "Replace Collet", cause: "Moved ≥0.0005 since the previous report — regardless of whether it's inside or outside the ±0.001 tolerance. This is the signature of collet wear, not progressive misalignment.", action: "Replace the collet." },
  a_axis_p1_p2_gap: { label: "Y Axis Misalignment", cause: "Stable and over 100 units — Y-axis alignment issue.", action: "Inspect/re-align the Y-axis." },
  b_axis_p1_p2_gap: { label: "X Axis Misalignment", cause: "Stable and over 100 units — X-axis alignment issue.", action: "Inspect/re-align the X-axis." },
  a_axis_p1_p2_gap_drift: { label: "Y Axis Ballscrew", cause: "Bouncing ≥50 units between reports — Y-axis ballscrew wear (not repeating), not alignment.", action: "Inspect the Y-axis ballscrew for wear/backlash." },
  b_axis_p1_p2_gap_drift: { label: "X Axis Ballscrew", cause: "Bouncing ≥50 units between reports — X-axis ballscrew wear (not repeating), not alignment.", action: "Inspect the X-axis ballscrew for wear/backlash." },
  origin_x_drift: { label: "X Axis Ballscrew", cause: "Origin X moved ≥50 units since the previous report.", action: "Inspect the X-axis ballscrew for wear/backlash." },
  origin_y_drift: { label: "Y Axis Ballscrew", cause: "Origin Y moved ≥50 units since the previous report.", action: "Inspect the Y-axis ballscrew for wear/backlash." },
  origin_z_drift: { label: "Z Axis Ballscrew", cause: "Origin Z moved ≥50 units since the previous report.", action: "Inspect the Z-axis ballscrew for wear/backlash." },
  magazine_offset_drift: { label: "Magazine Offset", cause: "Magazine offset bouncing ≥50 units between reports. X or Y axis bouncing points to that axis being misaligned; Z axis bouncing points to a ballscrew fault.", action: "If X or Y is flagged, inspect/re-align that axis. If Z is flagged, inspect the ballscrew for wear/backlash." },
  base_tool_length_drift: { label: "Tool Sensor", cause: "Bouncing ≥50 units between reports while the Z origin and magazine Z-axis value both stay clean — isolates the fault to the tool setter switch itself.", action: "Inspect/replace the tool setter switch." },
  a_axis_angle_offset: { label: "Bad A Axis", cause: "AngleOffset(Base) curve (excluding the fixed index-0 baseline) has a range over 200 units or an adjacent-value jump over 50 units — bad A-axis.", action: "Inspect the A-axis." },
  b_axis_angle_offset: { label: "Bad B Axis", cause: "AngleOffset(Base) curve (excluding the fixed index-0 baseline) has a range over 200 units or an adjacent-value jump over 50 units — bad B-axis.", action: "Inspect the B-axis." },
  a_axis_angle_offset_drift: { label: "A Axis Wear (Not Repeating)", cause: "AngleOffset(Base) range moved ≥100 units since the previous report — the A-axis is wearing and not repeating position-to-position.", action: "Inspect the A-axis for wear." },
  b_axis_angle_offset_drift: { label: "B Axis Wear (Not Repeating)", cause: "AngleOffset(Base) range moved ≥100 units since the previous report — the B-axis is wearing and not repeating position-to-position.", action: "Inspect the B-axis for wear." },
  dice_3b_9b_bottom_width: { label: "DICE 3B/9B Bottom Width Y-Pair", cause: "Most reliable physical signal for A-axis/Y-axis origin mismatch — the error is only fully expressed at full-depth engagement.", action: "If elevated alongside a flagged A-axis gap, proceed toward an A-axis rebuild." },
};

const DICE_COLS = {
  height: ['Pos 1  B', 'Pos 3  A', 'Pos 6  B', 'Pos 9  A'],
  topWidth: ['1T X', '3T Y', '6T X', '9T Y'],
  bottomWidth: ['1B X', '3B Y', '6B X', '9B Y'],
};

function emptyDiceEntry(label) {
  return { id: Date.now() + Math.random(), label: label || '', height: ['', '', '', ''], topWidth: ['', '', '', ''], bottomWidth: ['', '', '', ''] };
}

function DiceRunGrid({ label, cols, values, onChange }) {
  return (
    <div style={{marginBottom:12}}>
      <div className="cl" style={{marginBottom:5}}>{label}</div>
      <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:6}}>
        {cols.map((c, i) => (
          <div key={c}>
            <div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:9,color:'var(--txd)',marginBottom:3,textAlign:'center'}}>{c}</div>
            <input className="fi" style={{marginBottom:0,textAlign:'center'}} inputMode="decimal" placeholder="—" value={values[i]} onChange={e => onChange(i, e.target.value)}/>
          </div>
        ))}
      </div>
    </div>
  );
}

function DiceEntryCard({ entry, onChangeLabel, onChangeCell, onRemove, removable }) {
  return (
    <div className="diag-report-card">
      <div className="diag-report-head">
        <input className="fi" style={{marginBottom:0,maxWidth:260}} placeholder="Label (optional — e.g. before repair, after repair)" value={entry.label} onChange={e => onChangeLabel(e.target.value)}/>
        {removable && <button className="btn bd bs" onClick={onRemove}>🗑</button>}
      </div>
      <DiceRunGrid label="Height (mm)" cols={DICE_COLS.height} values={entry.height} onChange={(i, v) => onChangeCell('height', i, v)}/>
      <DiceRunGrid label="Top Width (mm)" cols={DICE_COLS.topWidth} values={entry.topWidth} onChange={(i, v) => onChangeCell('topWidth', i, v)}/>
      <DiceRunGrid label="Bottom Width (mm)" cols={DICE_COLS.bottomWidth} values={entry.bottomWidth} onChange={(i, v) => onChangeCell('bottomWidth', i, v)}/>
    </div>
  );
}

function DiagFlagCard({ checkKey, data }) {
  const info = CHECK_INFO[checkKey] || { label: checkKey, cause: '', action: '' };
  const cls = data.flagged ? 'bad' : 'ok';
  return (
    <div className={`diag-flag ${cls}`}>
      <div className="diag-flag-title">{data.flagged ? '⚠ ' : '✓ '}{info.label}{!data.thresholdsValidatedForModel && <span style={{color:'var(--txd)',fontWeight:400,fontSize:10,marginLeft:6}}>(unvalidated for this model)</span>}</div>
      <div className="diag-flag-desc">{info.cause}</div>
      {data.flagged && info.action && <div className="diag-flag-action">→ {info.action}</div>}
      {data.priorityNote && <div className="diag-flag-action" style={{color:'var(--am)'}}>⚑ {data.priorityNote}</div>}
      <div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--txd)',marginTop:6}}>
        {(checkKey === 'spindle_gradient_x_collet_wear' || checkKey === 'spindle_gradient_y_collet_wear') && <>{data.axis}: {data.currentValue} (threshold ±{data.threshold})</>}
        {(checkKey === 'spindle_gradient_x_drift' || checkKey === 'spindle_gradient_y_drift') && <>{data.axis}: {data.currentValue}{data.previousValue!=null && <>, previous: {data.previousValue}, Δ {data.delta>0?'+':''}{data.delta?.toFixed(6)}</>} (step threshold ±{data.threshold})</>}
        {(checkKey === 'origin_x_drift' || checkKey === 'origin_y_drift' || checkKey === 'origin_z_drift') && <>{data.axis}: {data.currentValue}{data.previousValue!=null && <>, previous: {data.previousValue}, Δ {data.delta>0?'+':''}{data.delta?.toFixed(1)}</>} (step threshold {data.threshold})</>}
        {checkKey === 'magazine_offset_drift' && <>current: [{(data.currentMagazineOffset||[]).join(', ')}]{data.previousMagazineOffset && <> · previous: [{data.previousMagazineOffset.join(', ')}]</>} {data.flaggedAxes && data.flaggedAxes.length > 0 && <>· axis "{data.flaggedAxes.join(', ')}" bounced</>} (threshold {data.threshold})</>}
        {checkKey === 'base_tool_length_drift' && <>current: {data.currentValue}{data.previousValue!=null && <>, previous: {data.previousValue}, Δ {data.delta>0?'+':''}{data.delta?.toFixed(3)}</>} (threshold {data.threshold}){data.bounceObservedButZDirty && <> · bounce observed, but Z origin/magazine also moved — not attributed to the switch</>}</>}
        {(checkKey === 'a_axis_angle_offset' || checkKey === 'b_axis_angle_offset') && <>curve: [{(data.curve||[]).join(', ')}] (index 0 excluded from checks) · range: {data.range?.toFixed(1)} (max {data.rangeThreshold}) · max adjacent Δ: {data.maxAdjacentDiff?.toFixed(1)} (max {data.adjacentThreshold})</>}
        {checkKey === 'a_axis_p1_p2_gap' && <>gap: {data.gap} (threshold {data.threshold})</>}
        {checkKey === 'b_axis_p1_p2_gap' && <>gap: {data.gap} (threshold {data.threshold})</>}
        {(checkKey === 'a_axis_p1_p2_gap_drift' || checkKey === 'b_axis_p1_p2_gap_drift') && <>gap: {data.gap}{data.previousGap!=null && <>, previous: {data.previousGap}, Δ {data.delta>0?'+':''}{data.delta?.toFixed(1)}</>} (step threshold {data.threshold})</>}
        {checkKey === 'dice_3b_9b_bottom_width' && <>3B: {data.v3}mm · 9B: {data.v9}mm · gap: {data.gap.toFixed(3)}mm (threshold {data.threshold}mm{data.thresholdNotValidated?', not validated':''})</>}
      </div>
    </div>
  );
}

function DiagnosticReportCard({ raw, report, diagnostics, diceCheck, index, onChangeRaw, onRemove }) {
  const [showRaw, setShowRaw] = useState(false);
  const flaggedCount = diagnostics.filter(d=>d.flagged).length + (diceCheck?.flagged ? 1 : 0);
  return (
    <div className="diag-report-card">
      <div className="diag-report-head">
        <div>
          <div style={{fontFamily:"'Rajdhani',sans-serif",fontWeight:700,fontSize:14}}>{report.model || 'Unknown model'} · {report.serial || 'Unknown serial'}</div>
          <div className="diag-meta">
            <span>Correction Count: {report.correctionCount ?? '—'}</span>
            {flaggedCount > 0 ? <span style={{color:'var(--rd)'}}>⚠ {flaggedCount} flagged</span> : <span style={{color:'var(--gr)'}}>✓ clean</span>}
          </div>
        </div>
        <div style={{display:'flex',gap:6}}>
          <button className="btn bg bs" onClick={()=>setShowRaw(s=>!s)}>{showRaw?'Hide raw':'View raw'}</button>
          {onRemove && <button className="btn bd bs" onClick={onRemove}>🗑</button>}
        </div>
      </div>
      {showRaw && (
        index === -1
          ? <textarea className="diag-ta" value={raw} readOnly placeholder="" style={{opacity:0.7}}/>
          : <textarea className="diag-ta" value={raw} onChange={e=>onChangeRaw(index, e.target.value)} placeholder="Paste raw VPanel SystemReport text here..."/>
      )}
      {showRaw && index === -1 && <div style={{fontSize:10,color:'var(--txd)',fontFamily:"'IBM Plex Mono',monospace",marginTop:4}}>Read-only — this report was auto-split out of a box with multiple concatenated reports.</div>}
      <div style={{marginTop:10}}>
        {diagnostics.length === 0 && <div style={{fontSize:11,color:'var(--txd)',fontFamily:"'IBM Plex Mono',monospace"}}>No applicable checks found for this report/model.</div>}
        {diagnostics.map(d => <DiagFlagCard key={d.check} checkKey={d.check} data={d}/>)}
        {diceCheck && <DiagFlagCard checkKey="dice_3b_9b_bottom_width" data={diceCheck}/>}
      </div>
    </div>
  );
}

function extractCheck(diagArr, checkKey) {
  return (diagArr || []).find(d => d.check === checkKey) || null;
}

// ── Raw-metric extractors for trending ────────────────────────────────────────
// These read from a saved report's `parsed` sections (the full section tree
// stored at save time), so we can trend raw values over correction count —
// not just the pass/fail diagnostic flags. All are defensive: they return null
// when a field is absent (e.g. DWX-51D reports that lack certain tables), so a
// missing value shows as a gap in the line rather than crashing the chart.

function num(v) { return typeof v === 'number' && !Number.isNaN(v) ? v : null; }
function triplet(v) { return Array.isArray(v) && v.length >= 3 ? [num(v[0]), num(v[1]), num(v[2])] : [null, null, null]; }

// The XYZ origin / base point can appear under a few different header names
// depending on model/firmware. Look for whichever exists and return its triplet.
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
    // Some formats nest X/Y/Z as leaf fields under an object header
    if (c && typeof c === 'object' && ('X' in c || 'Y' in c || 'Z' in c)) {
      return [num(c.X), num(c.Y), num(c.Z)];
    }
  }
  return [null, null, null];
}

// Range (max - min) of an axis's ANGLE OFFSET (BASE) curve — a single scalar
// proxy for how much the offset table is spread/drifting this cycle. Works for
// either axis; returns null if that axis has no offset table (e.g. DWX-51D, or
// a B-axis that doesn't publish one). Index 0 is excluded — it's a fixed
// baseline point, not a real measured value (see diagnoseAxisAngleOffset).
function axisOffsetRange(rac, axisKey) {
  const ax = rac && rac[axisKey];
  const curve = ax && ax["ANGLE OFFSET (BASE)"];
  if (!Array.isArray(curve) || curve.length < 2) return null;
  const nums = curve.slice(1).filter(v => typeof v === 'number' && !Number.isNaN(v));
  if (nums.length < 2) return null;
  return Math.max(...nums) - Math.min(...nums);
}
function angleOffsetRange(rac) { return axisOffsetRange(rac, "A-AXIS"); }
function bAxisOffsetRange(rac) { return axisOffsetRange(rac, "B-AXIS"); }

// ── Mean-centering + normalisation for drift charts ──────────────────────────
// Absolute origin coordinates (e.g. 89818) say nothing at a glance; what matters
// is whether the value wanders. Two steps:
//   1. Re-express each axis as deviation from that axis's own mean (0 = average)
//   2. Normalise ALL axes by ONE shared divisor onto a fixed ±scale window
// Sharing the divisor is deliberate: per-axis scaling would make every line fill
// the chart equally and hide the fact that (say) Z drifts 5x more than X.
function centerAndNormalize(points, keys, scale = 10, suffix = 'Norm') {
  const means = {};
  for (const k of keys) {
    const vals = points.map(p => p[k]).filter(v => typeof v === 'number' && !Number.isNaN(v));
    means[k] = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  }
  // Largest absolute deviation across every axis = the shared divisor.
  let maxDev = 0;
  for (const p of points) {
    for (const k of keys) {
      if (typeof p[k] === 'number' && means[k] != null) {
        maxDev = Math.max(maxDev, Math.abs(p[k] - means[k]));
      }
    }
  }
  const out = points.map(p => {
    const o = { ...p };
    for (const k of keys) {
      if (typeof p[k] === 'number' && means[k] != null) {
        const dev = p[k] - means[k];
        o[k + suffix] = maxDev === 0 ? 0 : (dev / maxDev) * scale;
        o[k + 'RawDev'] = dev; // keep the true deviation for the tooltip
      } else {
        o[k + suffix] = null;
        o[k + 'RawDev'] = null;
      }
    }
    return o;
  });
  return { data: out, maxDev };
}

// Symmetric domain around 0 for charts that keep REAL units (e.g. gradients,
// where 0.001 is a meaningful diagnostic threshold, not an arbitrary scale).
// Ensures 0 sits dead center and that the tolerance band is always visible even
// when the data hugs one side.
function symmetricRealDomain(points, keys, minHalfSpan = 0) {
  let max = 0;
  for (const p of points) {
    for (const k of keys) {
      const v = p[k];
      if (typeof v === 'number' && !Number.isNaN(v)) max = Math.max(max, Math.abs(v));
    }
  }
  const half = Math.max(max * 1.25, minHalfSpan);
  return half === 0 ? [-1, 1] : [-half, half];
}

// ────────────────────────────────────────────────────────────────────────────
// ERROR OVERLAY: applog/errorlog → dots on the correction-count trend line
// ────────────────────────────────────────────────────────────────────────────
// Decoded from the DWX-53DC / DWX-52D service notes (Error Codes, pp.35-42).
// severity: 'stop' = emergency stop (red), 'error' = error occurred (amber),
// 'info' = benign/self-clearing (grey). subsystem drives the plain-English note.
const ERROR_CODE_TABLE = {
  "1000": { sev: "stop",  sub: "Limit switch not found",       hint: "Axis limit switch, wiring, or motor. Suffix = axis (01=X,02=Y,04=Z,08=A,10=B)." },
  "1001": { sev: "stop",  sub: "NVRAM cannot be accessed",     hint: "Main board fault." },
  "1006": { sev: "error", sub: "Axis position shifted",        hint: "Ball screw dirty/worn, hard milling, or rotary unit. Suffix = axis (0201=X,0202=Y,0204=Z,0208=A,0210=B)." },
  "1017": { sev: "error", sub: "Cover opened",                 hint: "Milling/tool/adapter cover switch opened or misadjusted." },
  "1018": { sev: "stop",  sub: "Chucking sensor not found",    hint: "ATC limit switch, wiring, or ATC unit." },
  "101C": { sev: "stop",  sub: "Milling bur sensor not found", hint: "Bur sensor pressed, wiring, or sensor fault." },
  "101D": { sev: "error", sub: "Milling bur cannot be released", hint: "Bur/collet fixed together, worn collet, dirty stocker, or ATC unit. Suffix = tool #." },
  "101E": { sev: "error", sub: "Milling bur might be broken",  hint: "Broken or worn bur, or inadequate milling conditions. Suffix = tool #." },
  "101F": { sev: "error", sub: "Bur chucking slipped out",     hint: "Bur rubbing wall, worn bur, welded bur, or loose collet." },
  "1020": { sev: "error", sub: "Milling bur too long",         hint: "Wrong bur or holder not seated." },
  "1021": { sev: "error", sub: "Milling bur too short",        hint: "Wrong bur or holder not seated." },
  "1022": { sev: "error", sub: "Milling bur not found",        hint: "No bur in stocker, wrong stocker setting, or magazine miscorrection (run auto-correction). Suffix = stocker #." },
  "1023": { sev: "error", sub: "Milling data error (count)",   hint: "RML-1 parameter count out of range or transfer overload." },
  "1024": { sev: "error", sub: "Milling data error (range)",   hint: "RML-1 parameter out of range or transfer overload." },
  "1025": { sev: "error", sub: "Milling data error (command)", hint: "Unsupported RML-1 command or transfer overload." },
  "1029": { sev: "stop",  sub: "Spindle overload",             hint: "10× normal overload. Bur rubbing/worn/welded, bad conditions, or spindle fault." },
  "102A": { sev: "stop",  sub: "Spindle overcurrent",          hint: "Load >5A. Bur rubbing wall, worn/welded bur, COLD GREASE (warm up), or spindle fault." },
  "102B": { sev: "stop",  sub: "Spindle motor too hot",        hint: "Motor reached 85°C. Conditions, material, spindle, or thermistor board." },
  "102C": { sev: "stop",  sub: "Spindle comms error",          hint: "Spindle motor wiring / spindle / main board." },
  "102D": { sev: "stop",  sub: "Spindle cannot turn",          hint: "Cold grease, motor wiring, or spindle/motor fault." },
  "102E": { sev: "error", sub: "Mechanical part collided",     hint: "Bur hit ATC magazine or rotary unit, OR metal contact during auto-correction (loose screw)." },
  "102F": { sev: "stop",  sub: "Ionizer not working",          hint: "Replace the ionizer." },
  "1030": { sev: "error", sub: "Dust collector issue",         hint: "Collector off/underpowered, or dust filter needs replacing." },
  "1031": { sev: "stop",  sub: "Control board comms error",    hint: "Changer / temp-humidity / acceleration sensor board comms." },
  "1038": { sev: "error", sub: "No milling bur selected",      hint: "Spindle rotation attempted without tool, or milling-data problem." },
  "103B": { sev: "error", sub: "Auto-correction not finished", hint: "Milling started before correction completed." },
  "103D": { sev: "error", sub: "Bur cannot reach position",    hint: "Bur holder position, or milling-data Z out of range." },
  "1049": { sev: "stop",  sub: "Adapter cannot be released",   hint: "Adapter return failed, adapter sensor, or clamp leaf spring." },
  "104A": { sev: "stop",  sub: "Adapter cannot be grasped",    hint: "Adapter acquisition failed, adapter sensor, or clamp leaf spring." },
  "104B": { sev: "error", sub: "Adapter not found",            hint: "No adapter, missing/dirty barcode label, or dirty/broken barcode sensor." },
  "104C": { sev: "error", sub: "All stockers full",            hint: "Adapter in use could not be returned." },
  "104D": { sev: "error", sub: "Duplicate adapter ID",         hint: "Two adapters share an ID, or dirty barcode label/sensor." },
  "104E": { sev: "stop",  sub: "L-limit switch not found",     hint: "L-axis obstruction, assembly, limit switch, or motor." },
  "104F": { sev: "stop",  sub: "L-axis position shifted",      hint: "L-axis out of sync, assembly, limit switch, or ball screw." },
  "1050": { sev: "error", sub: "Barcode read failed",          hint: "Missing/dirty label, dirty sensor, or adapter not seated." },
  "105F": { sev: "error", sub: "Air pressure fault",           hint: "Insufficient (or excessive, -0001) air pressure: regulator, air bulb, sensor, path, or leak." },
};

function decodeErrorCode(raw) {
  // raw like "102A-0000" or "1006-0210"
  const [main, param] = String(raw).split("-");
  const entry = ERROR_CODE_TABLE[main] || { sev: "error", sub: "Unknown code", hint: "Not in service-note table." };
  return { code: raw, main, param: param || "0000", ...entry };
}

// ── Severity label for the lookup panel (SEV_COLOR is defined below, reused) ──
const SEV_LABEL = { stop: 'STOP', error: 'ERROR', info: 'INFO' };

// Quick error-code reference. Read-only, driven off ERROR_CODE_TABLE. Type a
// code (e.g. "102A", "102a", or full "102A-0000" — suffix ignored) to filter;
// matches on code OR words in the subsystem/hint so "spindle" also works.
// Built to be used one-handed on a phone while a customer is on the line.
function ErrorCodeLookup() {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(true);

  const codes = Object.entries(ERROR_CODE_TABLE); // [ [main, entry], ... ]
  const query = q.trim().toLowerCase();
  const mainQuery = query.split('-')[0]; // ignore any -0000 suffix the caller typed

  const results = !query
    ? codes
    : codes.filter(([main, e]) =>
        main.toLowerCase().includes(mainQuery) ||
        e.sub.toLowerCase().includes(query) ||
        e.hint.toLowerCase().includes(query)
      );

  // If the typed code is an exact 4-char match, float it to the very top.
  results.sort((a, b) => {
    const ax = a[0].toLowerCase() === mainQuery ? 0 : 1;
    const bx = b[0].toLowerCase() === mainQuery ? 0 : 1;
    return ax - bx;
  });

  return (
    <div style={{
      border:'1px solid var(--bdr)', borderRadius:8, background:'var(--sur2)',
      marginBottom:16, overflow:'hidden',
    }}>
      <div
        onClick={()=>setOpen(o=>!o)}
        style={{
          display:'flex', alignItems:'center', justifyContent:'space-between',
          padding:'11px 14px', cursor:'pointer', userSelect:'none',
          background:'var(--sur)', borderBottom: open ? '1px solid var(--bdr)' : 'none',
        }}
      >
        <div style={{fontFamily:"'Rajdhani',sans-serif",fontWeight:700,fontSize:15,color:'var(--txm)'}}>
          🔎 Error-Code Lookup
        </div>
        <div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:11,color:'var(--txd)'}}>
          {open ? '▲' : '▼'} {ERROR_CODE_TABLE ? Object.keys(ERROR_CODE_TABLE).length : 0} codes
        </div>
      </div>

      {open && (
        <div style={{padding:14}}>
          <input
            value={q}
            onChange={e=>setQ(e.target.value)}
            placeholder="Type a code (102A) or a word (spindle, ballscrew, adapter)…"
            autoComplete="off" autoCorrect="off" autoCapitalize="characters" spellCheck={false}
            style={{
              width:'100%', boxSizing:'border-box', height:46,
              fontFamily:"'IBM Plex Mono',monospace", fontSize:16,
              padding:'0 14px', borderRadius:8, border:'1.5px solid var(--bdr)',
              background:'var(--bg)', color:'var(--txl)', outline:'none', marginBottom:12,
            }}
          />
          {q.trim() && (
            <div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10.5,color:'var(--txd)',marginBottom:10}}>
              {results.length} match{results.length===1?'':'es'}
            </div>
          )}
          <div style={{display:'flex',flexDirection:'column',gap:8,maxHeight:460,overflowY:'auto'}}>
            {results.length === 0 && (
              <div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:12,color:'var(--txd)',padding:'8px 2px'}}>
                No match. Codes not in the service-note table show as “Unknown code” when parsed from a report.
              </div>
            )}
            {results.map(([main, e]) => {
              const c = SEV_COLOR[e.sev] || SEV_COLOR.error;
              return (
                <div key={main} style={{
                  display:'flex', gap:12, alignItems:'flex-start',
                  padding:'11px 12px', borderRadius:8,
                  background:'var(--bg)', border:`1px solid var(--bdr)`,
                  borderLeft:`4px solid ${c}`,
                }}>
                  <div style={{minWidth:58}}>
                    <div style={{fontFamily:"'IBM Plex Mono',monospace",fontWeight:700,fontSize:16,color:'var(--txl)',letterSpacing:0.5}}>
                      {main}
                    </div>
                    <div style={{
                      display:'inline-block', marginTop:4, padding:'1px 6px', borderRadius:4,
                      fontFamily:"'IBM Plex Mono',monospace", fontSize:9, fontWeight:600,
                      color:c, background:`${c}22`, letterSpacing:1,
                    }}>
                      {SEV_LABEL[e.sev] || 'ERROR'}
                    </div>
                  </div>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{fontFamily:"'Rajdhani',sans-serif",fontWeight:700,fontSize:15,color:'var(--txm)',marginBottom:3}}>
                      {e.sub}
                    </div>
                    <div style={{fontFamily:"'IBM Plex Sans',sans-serif",fontSize:12.5,color:'var(--txd)',lineHeight:1.5}}>
                      {e.hint}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// Parse an applog (tab-separated VPanel activity log). Returns error events,
// each tagged with the correction count that was active when it occurred — so
// it can be plotted as a dot on the existing correction-count X-axis.
//
// The machine's correction counter advances on each successful AutomaticCorrection.
// We walk the log in order, count those, and stamp every ERROR with the running
// count. `finalCorr` (from the system report's CorrectionCount) anchors the tail
// so the last window lines up with the plotted trend points.
function parseApplogErrors(applogText, finalCorr) {
  if (!applogText || typeof applogText !== "string") return [];
  const lines = applogText.split(/\r?\n/);

  // First pass: count successful corrections so we can back-calculate the
  // starting corr number (finalCorr − totalSuccessfulCorrectionsInLog).
  let totalCorr = 0;
  for (const ln of lines) {
    if (/END AutomaticCorrection\t\(1=SEQ_RESULT_SUCCESS\)/.test(ln)) totalCorr++;
  }
  let running = (typeof finalCorr === "number" ? finalCorr - totalCorr : 0);

  const events = [];
  for (const ln of lines) {
    const parts = ln.split("\t");
    if (parts.length < 3) continue;
    const [date, time] = parts;

    // An error line: col 3 == "ERROR" with a code in col 4, OR an EVENTLOG
    // error that carries position coords. Grab code + coords if present.
    const errIdx = parts.indexOf("ERROR");
    if (errIdx !== -1 && parts[errIdx + 1] && /^[0-9A-F]{4}-[0-9A-F]{4}$/.test(parts[errIdx + 1])) {
      const code = parts[errIdx + 1];
      const coordMatch = ln.match(/\(X=([^)]+)\)/);
      events.push({
        ts: `${date} ${time}`,
        corr: running,
        ...decodeErrorCode(code),
        coords: coordMatch ? coordMatch[1] : null,
      });
    }

    if (/END AutomaticCorrection\t\(1=SEQ_RESULT_SUCCESS\)/.test(ln)) running++;
  }

  // Collapse echo rows: the plain ERROR line and its EVENTLOG twin log the same
  // fault within a second or two. Treat same-code events ≤3s apart as one.
  const toSec = (ts) => {
    const m = ts.match(/(\d+):(\d+):(\d+)/);
    return m ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : 0;
  };
  const deduped = [];
  for (const e of events) {
    const last = deduped[deduped.length - 1];
    if (last && last.code === e.code && last.ts.slice(0,10) === e.ts.slice(0,10) &&
        Math.abs(toSec(e.ts) - toSec(last.ts)) <= 3) {
      continue; // echo of the event we just recorded
    }
    deduped.push(e);
  }
  // Recurrence: same code ≥3× inside one corr window is worth calling out.
  const windowCounts = {};
  for (const e of deduped) {
    const wk = e.corr + "|" + e.main;
    windowCounts[wk] = (windowCounts[wk] || 0) + 1;
  }
  for (const e of deduped) {
    e.recurCount = windowCounts[e.corr + "|" + e.main];
    e.recurring = e.recurCount >= 3;
  }
  return deduped;
}

// Turn parsed error events into Recharts scatter points aligned to the trend's
// correction-count axis. Jitters the Y so stacked errors at one corr are visible;
// the real payload keeps the true data for the tooltip.
function errorMarkersForChart(errorEvents, yValue) {
  return (errorEvents || []).map((e, i) => ({
    corr: e.corr,
    // park dots along a fixed rail near the bottom of each chart's range
    _errY: yValue,
    _err: e,
  }));
}

const SEV_COLOR = { stop: "#ff4d6a", error: "#ffb020", info: "#5a6a80" };

// Custom hover card for an error dot — explains WHY it was flagged.
function ErrorDotTooltip({ e }) {
  if (!e) return null;
  return (
    <div style={{background:'var(--sur2)',border:`1px solid ${SEV_COLOR[e.sev]}`,borderRadius:6,padding:'9px 11px',fontFamily:"'IBM Plex Mono',monospace",fontSize:11,maxWidth:260,lineHeight:1.5}}>
      <div style={{color:SEV_COLOR[e.sev],fontWeight:700,marginBottom:3}}>{e.code} · {e.sub}</div>
      <div style={{color:'var(--txm)',marginBottom:5}}>{e.ts} · at corr {e.corr}</div>
      <div style={{color:'var(--tx)'}}>{e.hint}</div>
      {e.coords && <div style={{color:'var(--txd)',marginTop:5}}>pos: X={e.coords}</div>}
      {e.recurring && <div style={{color:'var(--rd)',marginTop:5}}>⚠ Recurred {e.recurCount}× in this correction window — area of concern.</div>}
      {!e.recurring && e.sev==='info' && <div style={{color:'var(--txd)',marginTop:5}}>Self-clearing; flagged for context only.</div>}
    </div>
  );
}

function trendPointsFromHistory(history) {
  return history
    .filter(row => row.correction_count != null)
    .map(row => {
      // ── Three-tier resolution, best source first ──────────────────────────
      // 1. raw_metrics / diagnostics  — written by Save All (richest, cheapest)
      // 2. parsed                     — older saves that stored the tree only
      // 3. raw_text (live parse)      — CSV-imported rows that have nothing but
      //                                 the original report text. Parsing here
      //                                 means imported data trends immediately
      //                                 with no backfill step.
      let sections = row.parsed && Object.keys(row.parsed).length ? row.parsed : null;
      let liveReport = null;

      const needsLiveParse =
        (!row.raw_metrics || Object.keys(row.raw_metrics || {}).length === 0) &&
        !sections &&
        typeof row.raw_text === 'string' && row.raw_text.trim() !== '';

      if (needsLiveParse) {
        try {
          liveReport = parseVPanelReport(row.raw_text);
          sections = liveReport.sections;
        } catch { /* unparseable (e.g. a correction event log) — leave nulls */ }
      }
      sections = sections || {};
      const rac = sections["ROTARY AXIS CORRECTION"] || {};
      const atc = sections["AUTOMATIC TOOL CHANGER"] || {};
      const rm = row.raw_metrics && Object.keys(row.raw_metrics).length ? row.raw_metrics : null;

      // Gradients / gaps: prefer the saved diagnostics array, else derive from
      // whatever section tree we ended up with (stored or live-parsed).
      const diag = row.diagnostics || [];
      const gx = extractCheck(diag, 'spindle_gradient_x_collet_wear');
      const gy = extractCheck(diag, 'spindle_gradient_y_collet_wear');
      const ag = extractCheck(diag, 'a_axis_p1_p2_gap');
      const bg = extractCheck(diag, 'b_axis_p1_p2_gap');

      const grad = rac["SPINDLE GRADIENT"] || {};
      const gradientX = gx ? gx.currentValue : num(grad.X);
      const gradientY = gy ? gy.currentValue : num(grad.Y);
      const aGap = ag ? ag.gap : (rac["A-AXIS"] ? yGap(rac["A-AXIS"]) : null);
      const bGap = bg ? bg.gap : (rac["B-AXIS"] ? xGap(rac["B-AXIS"]) : null);

      // Raw P1/P2 points behind the gap checks — same component the gap uses
      // (A-axis travels Y, B-axis travels X), so a chart of these two lines
      // shows WHICH point is moving when the gap trend line above changes.
      const aAxisPts = rac["A-AXIS"] || {};
      const bAxisPts = rac["B-AXIS"] || {};
      const aP1Y = Array.isArray(aAxisPts.P1) ? num(aAxisPts.P1[1]) : null;
      const aP2Y = Array.isArray(aAxisPts.P2) ? num(aAxisPts.P2[1]) : null;
      const bP1X = Array.isArray(bAxisPts.P1) ? num(bAxisPts.P1[0]) : null;
      const bP2X = Array.isArray(bAxisPts.P2) ? num(bAxisPts.P2[0]) : null;

      const origin = rm && rm.origin ? rm.origin : extractOrigin(sections, rac);
      const mag = rm && rm.magOffset ? rm.magOffset : triplet(atc["MAGAZINE POSITION OFFSET"]);
      const baseTL = rm && rm.baseToolLength != null ? rm.baseToolLength : num(rac["BASE TOOL LENGTH"]);
      const aOffRange = rm && rm.angleOffsetRange != null ? rm.angleOffsetRange : angleOffsetRange(rac);
      const bOffRange = rm && rm.bAxisOffsetRange != null ? rm.bAxisOffsetRange : bAxisOffsetRange(rac);

      return {
        corr: row.correction_count,
        gradientX,
        gradientY,
        aGap,
        bGap,
        aP1Y, aP2Y, bP1X, bP2X,
        originX: origin[0], originY: origin[1], originZ: origin[2],
        magX: mag[0], magY: mag[1], magZ: mag[2],
        baseToolLength: baseTL,
        angleOffsetRange: aOffRange,
        bAxisOffsetRange: bOffRange,
      };
    })
    .sort((a, b) => a.corr - b.corr);
}

// Build the raw_metrics object saved alongside each report so future trends
// don't depend on re-deriving from the full section tree.
function buildRawMetrics(report) {
  const rac = report.rac || {};
  const atc = report.atc || {};
  return {
    origin: extractOrigin(report.sections || {}, rac),
    magOffset: triplet(atc["MAGAZINE POSITION OFFSET"]),
    baseToolLength: num(rac["BASE TOOL LENGTH"]),
    angleOffsetRange: angleOffsetRange(rac),
    bAxisOffsetRange: bAxisOffsetRange(rac),
  };
}

// Draws error dots directly onto the plot using Recharts' internal axis maps,
// bypassing <Scatter> (which some Recharts versions won't render with a custom
// shape). Recharts passes xAxisMap/yAxisMap to any <Customized> child; each
// map's `scale` converts a data value to a pixel coordinate. We register hover
// hit-areas and drive a local tooltip so hovering a dot explains the "why".
function ErrorDotsLayer(props) {
  const { xAxisMap, yAxisMap, markers, onHover, onLeave } = props;
  if (!markers || !markers.length || !xAxisMap || !yAxisMap) return null;
  const xAxis = xAxisMap[Object.keys(xAxisMap)[0]];
  const yAxis = yAxisMap[Object.keys(yAxisMap)[0]];
  // scale can live directly on the axis or (rarely) be rebuilt from domain+range;
  // bail gracefully rather than throwing if neither is present.
  const xScale = xAxis && (xAxis.scale || (xAxis.axis && xAxis.axis.scale));
  const yScale = yAxis && (yAxis.scale || (yAxis.axis && yAxis.axis.scale));
  if (typeof xScale !== 'function' || typeof yScale !== 'function') return null;

  return (
    <g>
      {markers.map((m, i) => {
        const cx = xScale(m.corr);
        const cy = yScale(m._errY);
        if (cx == null || cy == null || isNaN(cx) || isNaN(cy)) return null;
        const e = m._err;
        const r = e.recurring ? 6 : 4.5;
        const col = SEV_COLOR[e.sev];
        return (
          <g key={i}
             onMouseEnter={(ev) => onHover && onHover(e, ev)}
             onMouseMove={(ev) => onHover && onHover(e, ev)}
             onMouseLeave={() => onLeave && onLeave()}
             style={{ cursor: 'pointer' }}>
            <circle cx={cx} cy={cy} r={r + 6} fill="transparent" />
            {e.recurring && <circle cx={cx} cy={cy} r={r + 3} fill={col} fillOpacity={0.2} />}
            <circle cx={cx} cy={cy} r={r} fill={col} stroke={CH.bg} strokeWidth={1.5} />
          </g>
        );
      })}
    </g>
  );
}

// Rate-of-change ("drift") detection for trend charts — independent of the
// absolute hard-tolerance bands (toleranceBand/refLines above). A metric can
// sit safely inside tolerance but still be moving unusually fast between
// consecutive saved reports; that's an early-warning signal worth its own
// marker. `points` must be sorted by corr ascending (every caller here
// already sorts before this runs).
function driftSteps(points, key, threshold) {
  const withVal = (points || []).filter(p => p[key] != null);
  const out = [];
  for (let i = 1; i < withVal.length; i++) {
    const delta = withVal[i][key] - withVal[i - 1][key];
    if (Math.abs(delta) > threshold) {
      out.push({ corr: withVal[i].corr, value: withVal[i][key], prevValue: withVal[i - 1][key], delta });
    }
  }
  return out;
}
// Just the most recent step — what to show as a glanceable "is this thing
// drifting right now" status. Returns null if the latest step is calm (or
// there isn't enough history yet), even if an older step once tripped it.
function latestDriftStep(points, key, threshold) {
  const withVal = (points || []).filter(p => p[key] != null);
  if (withVal.length < 2) return null;
  const last = withVal[withVal.length - 1];
  const prev = withVal[withVal.length - 2];
  const delta = last[key] - prev[key];
  return Math.abs(delta) > threshold ? { corr: last.corr, value: last[key], prevValue: prev[key], delta } : null;
}

// For metrics with no established physical hard tolerance to derive a step
// threshold from (raw P1/P2 points, base tool length, angle-offset range —
// unlike gradient or A/B gap, which have DWX_THRESHOLDS to work from), the
// drift threshold is computed relative to that metric's OWN observed range
// for this machine: any single step bigger than DRIFT_RANGE_PERCENT of the
// full history's spread counts as "moving around more than usual". Self-
// calibrating per machine/metric instead of needing a hand-picked number for
// every raw unit in the report.
const DRIFT_RANGE_PERCENT = 0.25;
function relativeDriftThreshold(points, key) {
  const vals = (points || []).map(p => p[key]).filter(v => v != null);
  if (vals.length < 3) return Infinity; // not enough history yet to judge "unusual"
  const range = Math.max(...vals) - Math.min(...vals);
  return range > 0 ? range * DRIFT_RANGE_PERCENT : Infinity;
}

// Builds both the chart's triangle markers and the "is this drifting right
// now" banner list from a list of {key, color, threshold, label} specs —
// keeps each chart's drift wiring to a few lines instead of repeating the
// driftSteps/latestDriftStep calls per line.
function buildDrift(points, specs) {
  const markers = [], latest = [];
  for (const s of specs) {
    driftSteps(points, s.key, s.threshold).forEach(m => markers.push({ ...m, color: s.color }));
    const l = latestDriftStep(points, s.key, s.threshold);
    if (l) latest.push({ ...l, color: s.color, label: s.label });
  }
  return { markers, latest };
}

// Origin/magazine charts are pre-normalized onto a shared ±10 scale so X/Y/Z
// can plot together despite having different raw units — but "moved
// unusually fast" should be judged on the RAW deviation (real units), then
// displayed at the matching normalized Y position so the triangle lands on
// the actual plotted line.
function driftOnNormalizedChart(nd, axisKey, color, label, fixedThreshold) {
  const rawKey = axisKey + 'RawDev', normKey = axisKey + 'Norm';
  const threshold = fixedThreshold != null ? fixedThreshold : relativeDriftThreshold(nd, rawKey);
  const markers = driftSteps(nd, rawKey, threshold).map(s => {
    const pt = nd.find(p => p.corr === s.corr);
    return pt && pt[normKey] != null ? { corr: s.corr, value: pt[normKey], color } : null;
  }).filter(Boolean);
  const latestRaw = latestDriftStep(nd, rawKey, threshold);
  return { markers, latest: latestRaw ? { ...latestRaw, color, label } : null };
}

// Small amber summary row, shown right above whichever chart it applies to —
// same "is this metric moving unusually fast right now" status as the
// triangles show historically, just surfaced as text so it doesn't require
// hovering the chart to notice.
function DriftBanner({ latest, note }) {
  if (!latest || !latest.length) return null;
  return (
    <div style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap',background:'var(--sur2)',border:'1px solid rgba(255,176,32,0.35)',borderRadius:6,padding:'9px 12px',marginBottom:10,fontFamily:"'IBM Plex Mono',monospace",fontSize:10.5}}>
      <span style={{color:'var(--am)'}}>▲ Rate-of-change warning:</span>
      {latest.map((d, i) => (
        <span key={i} style={{color:d.color}}>
          {d.label} {d.delta>0?'+':''}{Math.abs(d.delta) < 1 ? d.delta.toFixed(5) : d.delta.toFixed(2)} since last report (cc {d.corr})
        </span>
      ))}
      {note && <span style={{color:'var(--txd)',marginLeft:'auto'}}>{note}</span>}
    </div>
  );
}

// Draws drift-step markers as small triangles, distinct in shape from the
// round applog-error dots ErrorDotsLayer draws — so a chart can show both
// "this crossed the hard line" (circles, applog-driven) and "this jumped
// unusually fast" (triangles, drift-driven) without visually colliding.
function DriftDotsLayer({ xAxisMap, yAxisMap, markers }) {
  if (!markers || !markers.length || !xAxisMap || !yAxisMap) return null;
  const xAxis = xAxisMap[Object.keys(xAxisMap)[0]];
  const yAxis = yAxisMap[Object.keys(yAxisMap)[0]];
  const xScale = xAxis && (xAxis.scale || (xAxis.axis && xAxis.axis.scale));
  const yScale = yAxis && (yAxis.scale || (yAxis.axis && yAxis.axis.scale));
  if (typeof xScale !== 'function' || typeof yScale !== 'function') return null;
  return (
    <g>
      {markers.map((m, i) => {
        const cx = xScale(m.corr);
        const cy = yScale(m.value);
        if (cx == null || cy == null || isNaN(cx) || isNaN(cy)) return null;
        const s = 5.5;
        return (
          <polygon
            key={i}
            points={`${cx},${cy - s} ${cx - s},${cy + s} ${cx + s},${cy + s}`}
            fill={m.color || '#ffb020'}
            stroke={CH.bg}
            strokeWidth={1.2}
          />
        );
      })}
    </g>
  );
}

// One color per axis, held constant across every trend chart (Mill Diagnostics
// AND Fleet) so X/Y/Z/A/B always mean the same thing at a glance no matter
// which chart you're looking at.
const AXIS_COLOR = { X: '#f472b6', Y: '#ffb020', Z: '#3b82f6', A: '#a78bfa', B: '#22d47a' };

// Service notes (2026-11-05): Fleet wraps a machine's graphs in this provider so every
// TrendChart draws a purple marker at each note's position (e.g. 207.5 = between cc 207 and 208).
const FleetNotesCtx = createContext([]);
// Correction count -> date it first came in (2026-11-14): shown in the graph
// tooltip ("Corr 350 · Nov 3, 2026"). Built from created_at (first seen), not
// report_date, which gets bumped on every re-sync.
const CorrDatesCtx = createContext({});
const corrDateMap = (...lists) => {
  const m = {};
  for (const list of lists) for (const r of (list || [])) {
    const cc = r?.correction_count, d = r?.created_at;
    if (cc == null || !d) continue;
    if (!m[cc] || new Date(d) < new Date(m[cc])) m[cc] = d;
  }
  return m;
};
const fmtCorrDate = d => { const x = new Date(d); return x.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' }) + ' · ' + x.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' }); };
const noteShort = t => (t || '').length > 22 ? t.slice(0, 21) + '…' : (t || '');

function TrendChart({ title, data, lines, refLines, yFormat, yDomain, hideYTicks, zeroLine, subtitle, yTicks, tooltipFormatter, toleranceBand, errorMarkers, driftMarkers }) {
  const serviceNotes = useContext(FleetNotesCtx);
  const corrDates = useContext(CorrDatesCtx);
  const [hovered, setHovered] = useState(null); // {e, x, y} for the error tooltip
  const wrapRef = useRef(null);

  const hasErrors = errorMarkers && errorMarkers.length > 0;

  // Build the plotted markers: give each a rail Y (inside the visible domain,
  // near the bottom) and fan same-corr events apart so each is hoverable.
  let markers = [];
  if (hasErrors) {
    let yLo, yHi;
    if (Array.isArray(yDomain) && typeof yDomain[0] === 'number' && typeof yDomain[1] === 'number') {
      yLo = yDomain[0]; yHi = yDomain[1];
    } else {
      const vals = data.flatMap(d => lines.map(l => d[l.key])).filter(v => typeof v === 'number');
      yLo = vals.length ? Math.min(...vals) : 0;
      yHi = vals.length ? Math.max(...vals) : 1;
    }
    const rail = yLo + (yHi - yLo) * 0.06; // just above the floor
    const byCorr = {};
    errorMarkers.forEach(m => { (byCorr[m.corr] = byCorr[m.corr] || []).push(m); });
    Object.values(byCorr).forEach(group => {
      const n = group.length;
      group.forEach((m, i) => {
        const spread = n > 1 ? (i - (n - 1) / 2) * 0.16 : 0;
        markers.push({ corr: m.corr + spread, _errY: rail, _err: m });
      });
    });
  }

  const handleHover = (e, ev) => {
    const rect = wrapRef.current ? wrapRef.current.getBoundingClientRect() : null;
    setHovered({ e, x: rect ? ev.clientX - rect.left : 0, y: rect ? ev.clientY - rect.top : 0 });
  };

  return (
    <div ref={wrapRef} style={{background:'var(--sur2)',border:'1px solid var(--bdr)',borderRadius:6,padding:'12px 14px',marginBottom:14,position:'relative'}}>
      <div className="cl" style={{marginBottom:subtitle?2:8}}>{title}</div>
      {subtitle && <div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:9,color:'var(--txd)',marginBottom:8}}>{subtitle}</div>}
      <div style={{width:'100%',height:190}}>
        <ResponsiveContainer>
          <LineChart data={data} margin={{top:5,right:14,left:hideYTicks?-24:0,bottom:5}}>
            <CartesianGrid strokeDasharray="3 3" stroke={CH.grid}/>
            {toleranceBand && (
              <ReferenceArea y1={toleranceBand[0]} y2={toleranceBand[1]} fill="#22d47a" fillOpacity={0.07} stroke="none"/>
            )}
            <XAxis dataKey="corr" type="number" domain={['dataMin','dataMax']} stroke={CH.axis} tick={{fontSize:10,fontFamily:"IBM Plex Mono, monospace"}} label={{value:'Correction Count',position:'insideBottom',offset:-3,fontSize:9,fill:'#5a6a80'}} allowDuplicatedCategory={false}/>
            <YAxis
              stroke={CH.axis}
              tick={hideYTicks ? false : {fontSize:10,fontFamily:"IBM Plex Mono, monospace"}}
              tickFormatter={yFormat}
              domain={yDomain || ['auto','auto']}
              ticks={yTicks}
              axisLine={!hideYTicks}
            />
            <Tooltip
              contentStyle={{background:CH.tipBg,border:`1px solid ${CH.tipBdr}`,color:CH.tipTx,fontSize:11,fontFamily:"IBM Plex Mono, monospace"}}
              labelFormatter={v=>`Corr ${v}${corrDates[v] ? ' · ' + fmtCorrDate(corrDates[v]) : ''}`}
              formatter={tooltipFormatter || ((v)=>typeof v==='number'?v.toFixed(1):v)}
            />
            <Legend wrapperStyle={{fontSize:10,fontFamily:"IBM Plex Mono, monospace"}}/>
            {zeroLine && <ReferenceLine y={0} stroke={CH.zero} strokeWidth={1.5}/>}
            {(refLines||[]).map((rl,i) => <ReferenceLine key={i} y={rl.y} stroke="#ff4d6a" strokeDasharray="4 4" label={{value:rl.label,fontSize:9,fill:'#ff4d6a',position:'right'}}/>)}
            {(serviceNotes||[]).map((n,i) => n.kind === 'reset'
              ? <ReferenceLine key={'reset'+n.id} x={Number(n.after_cc)} stroke="#dc2626" strokeWidth={2} strokeDasharray="2 3" label={{value:`↺ ${n.note}`,fontSize:9,fill:'#dc2626',position:'insideTopLeft',offset:4}}/>
              : <ReferenceLine key={'note'+n.id} x={Number(n.after_cc)} stroke="#8b5cf6" strokeWidth={2} strokeDasharray="6 3" label={{value:`📝 ${noteShort(n.note)}`,fontSize:9,fill:'#8b5cf6',position:'insideTopRight',offset:4+(i%3)*12}}/>)}
            {lines.map(l => <Line key={l.key} type="monotone" dataKey={l.key} name={l.name} stroke={l.color} dot={{r:3}} connectNulls/>)}
            {hasErrors && (
              <Customized component={(cp) => (
                <ErrorDotsLayer {...cp} markers={markers} onHover={handleHover} onLeave={() => setHovered(null)} />
              )}/>
            )}
            {driftMarkers && driftMarkers.length > 0 && (
              <Customized component={(cp) => (
                <DriftDotsLayer {...cp} markers={driftMarkers} />
              )}/>
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
      {hovered && (
        <div style={{position:'absolute',left:Math.min(hovered.x+12, (wrapRef.current?.offsetWidth||400)-270),top:Math.max(hovered.y-10,4),pointerEvents:'none',zIndex:20}}>
          <ErrorDotTooltip e={hovered.e}/>
        </div>
      )}
    </div>
  );
}

// ── Trend chart windowing — shared by TrendCharts (Mill Diagnostics) and
// FleetTrendCharts (Fleet). A machine with a lot of calibration history
// crowds every chart on this page if every point plots at once, so both
// default to just the most recent 10 and offer a way to zoom out. `points`
// is always sorted ascending by correction count (every caller already
// guarantees that), so slicing off the END keeps the N most recent
// calibrations while preserving ascending order for the chart/drift math.
const TREND_WINDOW_OPTIONS = [10, 25, 50, 'All'];
function windowTrendPoints(points, windowSize) {
  if (windowSize === 'All' || points.length <= windowSize) return points;
  return points.slice(-windowSize);
}
function TrendWindowControl({ windowSize, setWindowSize, total, shown }) {
  return (
    <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',marginBottom:14}}>
      <span style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10.5,color:'var(--txd)'}}>
        Showing last {shown} of {total} calibration{total===1?'':'s'}
      </span>
      <div style={{display:'flex',gap:4,marginLeft:'auto'}}>
        {TREND_WINDOW_OPTIONS.map(opt => (
          <button
            key={opt}
            className={`btn bs ${windowSize===opt?'bp':''}`}
            onClick={()=>setWindowSize(opt)}
          >
            {opt}
          </button>
        ))}
      </div>
    </div>
  );
}

function TrendCharts({ history, applogText, points: providedPoints }) {
  // `points`, when passed, is a pre-built points array (e.g. a merge of two
  // history sources — see mergeTrendPoints) and takes priority over deriving
  // one from `history` here.
  const allPoints = providedPoints || trendPointsFromHistory(history);
  const [windowSize, setWindowSize] = useState(10);
  if (allPoints.length < 2) {
    return <div style={{fontSize:11,color:'var(--txd)',fontFamily:"'IBM Plex Mono',monospace",padding:'6px 2px 14px'}}>Need at least 2 saved reports for this serial to plot a trend.</div>;
  }
  const points = windowTrendPoints(allPoints, windowSize);
  // Parse applog errors and align them to the correction-count axis. finalCorr
  // = the highest corr we have a report for, which anchors the log's tail.
  const finalCorr = points.length ? points[points.length - 1].corr : null;
  const errorEvents = parseApplogErrors(applogText, finalCorr);
  // Only keep events that land within the plotted corr range, so a dot always
  // sits under a real stretch of line rather than floating off the axis.
  const minCorr = points[0].corr, maxCorr = points[points.length-1].corr;
  const errorMarkers = errorEvents.filter(e => e.corr >= minCorr && e.corr <= maxCorr);
  const stopCount = errorMarkers.filter(e=>e.sev==='stop').length;
  const recurCount = errorMarkers.filter(e=>e.recurring).length;
  // Which optional metrics actually have data across the loaded history?
  // Hide a chart entirely if every point is null (e.g. a metric the model's
  // report format doesn't include) rather than showing an empty axis.
  const has = (keys) => points.some(p => keys.some(k => p[k] != null));

  return (
    <div style={{marginBottom:4}}>
      {allPoints.length > 10 && (
        <TrendWindowControl windowSize={windowSize} setWindowSize={setWindowSize} total={allPoints.length} shown={points.length}/>
      )}
      {errorMarkers.length > 0 && (
        <div style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap',background:'var(--sur2)',border:'1px solid var(--bdr)',borderRadius:6,padding:'9px 12px',marginBottom:14,fontFamily:"'IBM Plex Mono',monospace",fontSize:10.5}}>
          <span style={{color:'var(--txm)'}}>Error overlay:</span>
          <span style={{display:'flex',alignItems:'center',gap:5,color:'var(--rd)'}}><span style={{width:8,height:8,borderRadius:'50%',background:'var(--rd)'}}/>{stopCount} emergency stop</span>
          <span style={{display:'flex',alignItems:'center',gap:5,color:'var(--am)'}}><span style={{width:8,height:8,borderRadius:'50%',background:'var(--am)'}}/>{errorMarkers.filter(e=>e.sev==='error').length} error</span>
          <span style={{display:'flex',alignItems:'center',gap:5,color:'var(--txd)'}}><span style={{width:8,height:8,borderRadius:'50%',background:'var(--txd)'}}/>{errorMarkers.filter(e=>e.sev==='info').length} info</span>
          {recurCount > 0 && <span style={{color:'var(--rd)'}}>⚠ {recurCount} recurring — hover the ringed dots</span>}
          <span style={{color:'var(--txd)',marginLeft:'auto'}}>hover any dot for the why</span>
        </div>
      )}
      {(() => {
        const TOL = 0.001;
        const STEP_X = DWX_THRESHOLDS.spindleGradientXStepMax;
        const STEP_Y = DWX_THRESHOLDS.spindleGradientYStepMax;
        // Force 0 to the centre and guarantee the ±0.001 band is always on-screen
        // with room to breathe, even when the data hugs one side.
        const dom = symmetricRealDomain(points, ['gradientX','gradientY'], TOL * 1.6);
        const { markers, latest } = buildDrift(points, [
          {key:'gradientX',color:AXIS_COLOR.X,threshold:STEP_X,label:'Gradient X'},
          {key:'gradientY',color:AXIS_COLOR.Y,threshold:STEP_Y,label:'Gradient Y'},
        ]);
        return (
          <>
            <DriftBanner latest={latest} note="bounce ≥0.0005 → collet wear, even if still inside ±0.001"/>
            <TrendChart
              title="Spindle Gradient X / Y"
              subtitle={`0 centred · green band = within ±0.001 tolerance · dots = errors · ▲ = single-step change > ${STEP_X}`}
              data={points}
              lines={[{key:'gradientX',color:AXIS_COLOR.X,name:'Gradient X'},{key:'gradientY',color:AXIS_COLOR.Y,name:'Gradient Y'}]}
              refLines={[{y:TOL,label:'+0.001'},{y:-TOL,label:'−0.001'}]}
              toleranceBand={[-TOL, TOL]}
              yDomain={dom}
              zeroLine
              yFormat={v=>v.toFixed(4)}
              tooltipFormatter={(v)=>typeof v==='number'?v.toFixed(6):v}
              errorMarkers={errorMarkers}
              driftMarkers={markers}
            />
          </>
        );
      })()}
      {(() => {
        const STEP_A = DWX_THRESHOLDS.aAxisP1P2YGapStepMax;
        const STEP_B = DWX_THRESHOLDS.bAxisP1P2XGapStepMax;
        const { markers, latest } = buildDrift(points, [
          {key:'aGap',color:AXIS_COLOR.A,threshold:STEP_A,label:'A-gap'},
          {key:'bGap',color:AXIS_COLOR.B,threshold:STEP_B,label:'B-gap'},
        ]);
        return (
          <>
            <DriftBanner latest={latest} note="bouncing ≥100 units → ballscrew wear, even if inside the 100-unit stable threshold"/>
            <TrendChart
              title="A/B-Axis P1/P2 Gap"
              subtitle={`A = Y-gap · B = X-gap · green band = within threshold (100) · dots = errors · ▲ = single-step change ≥ ${STEP_A}`}
              data={points}
              lines={[
                {key:'aGap',color:AXIS_COLOR.A,name:'A-axis Y-gap'},
                {key:'bGap',color:AXIS_COLOR.B,name:'B-axis X-gap'},
              ]}
              refLines={[{y:100,label:'threshold 100'}]}
              toleranceBand={[0, 100]}
              errorMarkers={errorMarkers}
              driftMarkers={markers}
            />
          </>
        );
      })()}
      {has(['originX','originY','originZ']) && (() => {
        const { data: nd, maxDev } = centerAndNormalize(points, ['originX','originY','originZ'], 10);
        const results = ['originX','originY','originZ'].map((k,i) => driftOnNormalizedChart(nd, k, [AXIS_COLOR.X,AXIS_COLOR.Y,AXIS_COLOR.Z][i], ['Origin X','Origin Y','Origin Z'][i], DWX_THRESHOLDS.originAxisStepMax));
        const markers = results.flatMap(r => r.markers);
        const latest = results.map(r => r.latest).filter(Boolean);
        return (
          <>
            <DriftBanner latest={latest} note={`▲ = single-step change ≥ ${DWX_THRESHOLDS.originAxisStepMax} units on that axis`}/>
            <TrendChart
              title="XYZ Origin Drift"
              subtitle={`normalised ±10 scale · 0 = axis average · full scale = ${Math.round(maxDev)} units`}
              data={nd}
              lines={[
                {key:'originXNorm',color:AXIS_COLOR.X,name:'X'},
                {key:'originYNorm',color:AXIS_COLOR.Y,name:'Y'},
                {key:'originZNorm',color:AXIS_COLOR.Z,name:'Z'},
              ]}
              yDomain={[-10, 10]}
              yTicks={[-10,-5,0,5,10]}
              zeroLine
              tooltipFormatter={(v, name, props) => {
                const key = props && props.dataKey ? props.dataKey.replace('Norm','RawDev') : null;
                const realDev = key && props.payload ? props.payload[key] : null;
                return realDev != null ? `${realDev > 0 ? '+' : ''}${Math.round(realDev)} units` : (typeof v === 'number' ? v.toFixed(1) : v);
              }}
              errorMarkers={errorMarkers}
              driftMarkers={markers}
            />
          </>
        );
      })()}
      {has(['magX','magY','magZ']) && (() => {
        const { data: nd, maxDev } = centerAndNormalize(points, ['magX','magY','magZ'], 10);
        const results = ['magX','magY','magZ'].map((k,i) => driftOnNormalizedChart(nd, k, [AXIS_COLOR.X,AXIS_COLOR.Y,AXIS_COLOR.Z][i], ['Magazine X','Magazine Y','Magazine Z'][i], DWX_THRESHOLDS.magazineOffsetStepMax));
        const markers = results.flatMap(r => r.markers);
        const latest = results.map(r => r.latest).filter(Boolean);
        return (
          <>
            <DriftBanner latest={latest} note={`▲ = single-step change ≥ ${DWX_THRESHOLDS.magazineOffsetStepMax} units on that axis — axis misalignment or ballscrew wear`}/>
            <TrendChart
              title="Magazine Position Offset Drift"
              subtitle={`normalised ±10 scale · 0 = axis average · full scale = ${Math.round(maxDev)} units`}
              data={nd}
              lines={[
                {key:'magXNorm',color:AXIS_COLOR.X,name:'X'},
                {key:'magYNorm',color:AXIS_COLOR.Y,name:'Y'},
                {key:'magZNorm',color:AXIS_COLOR.Z,name:'Z'},
              ]}
              yDomain={[-10, 10]}
              yTicks={[-10,-5,0,5,10]}
              zeroLine
              tooltipFormatter={(v, name, props) => {
                const key = props && props.dataKey ? props.dataKey.replace('Norm','RawDev') : null;
                const realDev = key && props.payload ? props.payload[key] : null;
                return realDev != null ? `${realDev > 0 ? '+' : ''}${Math.round(realDev)} units` : (typeof v === 'number' ? v.toFixed(1) : v);
              }}
              errorMarkers={errorMarkers}
              driftMarkers={markers}
            />
          </>
        );
      })()}
      {has(['baseToolLength']) && (() => {
        const { markers, latest } = buildDrift(points, [
          {key:'baseToolLength',color:'#00c8ff',threshold:DWX_THRESHOLDS.baseToolLengthStepMax,label:'Base Tool Length'},
        ]);
        return (
          <>
            <DriftBanner latest={latest} note={`▲ = single-step change ≥ ${DWX_THRESHOLDS.baseToolLengthStepMax} units — bad tool setter switch if Z origin/magazine-Z stay clean`}/>
            <TrendChart
              title="Base Tool Length"
              data={points}
              lines={[{key:'baseToolLength',color:'#00c8ff',name:'Base Tool Length'}]}
              yFormat={v=>v.toFixed(3)}
              errorMarkers={errorMarkers}
              driftMarkers={markers}
            />
          </>
        );
      })()}
      {has(['angleOffsetRange','bAxisOffsetRange']) && (() => {
        const { markers, latest } = buildDrift(points, [
          {key:'angleOffsetRange',color:AXIS_COLOR.A,threshold:DWX_THRESHOLDS.angleOffsetRangeMax,label:'A-axis offset range'},
          {key:'bAxisOffsetRange',color:AXIS_COLOR.B,threshold:DWX_THRESHOLDS.angleOffsetRangeMax,label:'B-axis offset range'},
        ]);
        return (
          <>
            <DriftBanner latest={latest} note={`▲ = single-step change ≥ ${DWX_THRESHOLDS.angleOffsetRangeMax} units · index 0 excluded from the underlying curve`}/>
            <TrendChart
              title="A/B-Axis Angle Offset Range (max − min of BASE curve, index 0 excluded)"
              data={points}
              lines={[
                {key:'angleOffsetRange',color:AXIS_COLOR.A,name:'A-axis offset range'},
                {key:'bAxisOffsetRange',color:AXIS_COLOR.B,name:'B-axis offset range'},
              ]}
              errorMarkers={errorMarkers}
              driftMarkers={markers}
            />
          </>
        );
      })()}
    </div>
  );
}
// ============================================================================
// Fleet view - live fleet monitoring from the mill_reports table (MillPulse).
// Drop this component into App.jsx and wire it with the 3 edits in FLEET_WIRING.md.
// It reuses the existing `db` helper, `msg` toast, and diag-* / card styles.
// ============================================================================
// ============================================================================
// Fleet view - live fleet monitoring from the mill_reports table (MillPulse).
// Drop this component into App.jsx and wire it with the 3 edits in FLEET_WIRING.md.
// It reuses the existing `db` helper, `msg` toast, and diag-* / card styles.
// ============================================================================

// Fleet's `mill_reports` rows are already flat numeric columns (no parsed
// section tree / raw_metrics like the diagnostic_reports table), so this is a
// lightweight sibling to trendPointsFromHistory() rather than a reuse of it —
// it maps straight onto the same point shape TrendChart expects. Origin /
// magazine-offset / angle-offset-range aren't selected into the Fleet query,
// so they come through null and their charts are simply skipped by has().
function fleetTrendPoints(history) {
  return (history || [])
    .filter(r => r.correction_count != null)
    .map(r => ({
      corr: r.correction_count,
      gradientX: num(r.spindle_gradient_x),
      gradientY: num(r.spindle_gradient_y),
      aGap: num(r.a_y_gap),
      bGap: num(r.b_x_gap),
      originX: null, originY: null, originZ: null,
      magX: null, magY: null, magZ: null,
      baseToolLength: num(r.base_tool_length),
      angleOffsetRange: null, bAxisOffsetRange: null,
    }))
    .sort((a, b) => a.corr - b.corr);
}

// Same chart set as the Mill Diagnostics page's TrendCharts, cut down to the
// metrics Fleet actually has on hand (gradient, A/B gap, base tool length —
// no applog for the error-dot overlay, no origin/magazine/offset-range data).
function FleetTrendCharts({ history }) {
  const allPoints = fleetTrendPoints(history);
  const [windowSize, setWindowSize] = useState(10);
  if (allPoints.length < 2) {
    return <div style={{fontSize:11,color:'var(--txd)',fontFamily:"'IBM Plex Mono',monospace",padding:'6px 2px 14px'}}>Need at least 2 saved reports for this serial to plot a trend.</div>;
  }
  const points = windowTrendPoints(allPoints, windowSize);
  const has = (keys) => points.some(p => keys.some(k => p[k] != null));

  return (
    <div style={{marginBottom:4}}>
      {allPoints.length > 10 && (
        <TrendWindowControl windowSize={windowSize} setWindowSize={setWindowSize} total={allPoints.length} shown={points.length}/>
      )}
      {has(['gradientX','gradientY']) && (() => {
        const TOL = 0.001;
        const STEP_X = DWX_THRESHOLDS.spindleGradientXStepMax;
        const STEP_Y = DWX_THRESHOLDS.spindleGradientYStepMax;
        const dom = symmetricRealDomain(points, ['gradientX','gradientY'], TOL * 1.6);
        const { markers, latest } = buildDrift(points, [
          {key:'gradientX',color:AXIS_COLOR.X,threshold:STEP_X,label:'Gradient X'},
          {key:'gradientY',color:AXIS_COLOR.Y,threshold:STEP_Y,label:'Gradient Y'},
        ]);
        return (
          <>
            <DriftBanner latest={latest} note="bounce ≥0.0005 → collet wear, even if still inside ±0.001"/>
            <TrendChart
              title="Spindle Gradient X / Y"
              subtitle={`0 centred · green band = within ±0.001 tolerance · ▲ = single-step change > ${STEP_X}`}
              data={points}
              lines={[{key:'gradientX',color:AXIS_COLOR.X,name:'Gradient X'},{key:'gradientY',color:AXIS_COLOR.Y,name:'Gradient Y'}]}
              refLines={[{y:TOL,label:'+0.001'},{y:-TOL,label:'−0.001'}]}
              toleranceBand={[-TOL, TOL]}
              yDomain={dom}
              zeroLine
              yFormat={v=>v.toFixed(4)}
              tooltipFormatter={(v)=>typeof v==='number'?v.toFixed(6):v}
              driftMarkers={markers}
            />
          </>
        );
      })()}
      {has(['aGap','bGap']) && (() => {
        const STEP_A = DWX_THRESHOLDS.aAxisP1P2YGapStepMax;
        const STEP_B = DWX_THRESHOLDS.bAxisP1P2XGapStepMax;
        const { markers, latest } = buildDrift(points, [
          {key:'aGap',color:AXIS_COLOR.A,threshold:STEP_A,label:'A-gap'},
          {key:'bGap',color:AXIS_COLOR.B,threshold:STEP_B,label:'B-gap'},
        ]);
        return (
          <>
            <DriftBanner latest={latest} note="bouncing ≥100 units → ballscrew wear, even if inside the 100-unit stable threshold"/>
            <TrendChart
              title="A/B-Axis P1/P2 Gap"
              subtitle={`A = Y-gap · B = X-gap · green band = within threshold (100) · ▲ = single-step change ≥ ${STEP_A}`}
              data={points}
              lines={[
                {key:'aGap',color:AXIS_COLOR.A,name:'A-axis Y-gap'},
                {key:'bGap',color:AXIS_COLOR.B,name:'B-axis X-gap'},
              ]}
              refLines={[{y:100,label:'threshold 100'}]}
              toleranceBand={[0, 100]}
              driftMarkers={markers}
            />
          </>
        );
      })()}
      {has(['baseToolLength']) && (() => {
        const { markers, latest } = buildDrift(points, [
          {key:'baseToolLength',color:'#00c8ff',threshold:DWX_THRESHOLDS.baseToolLengthStepMax,label:'Base Tool Length'},
        ]);
        return (
          <>
            <DriftBanner latest={latest} note={`▲ = single-step change ≥ ${DWX_THRESHOLDS.baseToolLengthStepMax} units — bad tool setter switch if Z origin/magazine-Z stay clean`}/>
            <TrendChart
              title="Base Tool Length"
              data={points}
              lines={[{key:'baseToolLength',color:'#00c8ff',name:'Base Tool Length'}]}
              yFormat={v=>v.toFixed(3)}
              driftMarkers={markers}
            />
          </>
        );
      })()}
    </div>
  );
}

// Fleet cards only have the flat columns synced into `mill_reports` (that's
// what fleetTrendPoints above builds). Mill Diagnostics keeps a much richer
// history for the same serial in `diagnostic_reports` — the full parsed
// report tree that trendPointsFromHistory / TrendCharts were built for. A
// serial can have BOTH: e.g. an old report saved once through Mill
// Diagnostics years ago, plus the current live Fleet sync. Those are two
// different corr values from two different tables describing the SAME
// physical machine's history, so they need to end up on ONE chart, not have
// one silently hide the other.
//
// mergeTrendPoints combines both point arrays keyed by correction count.
// diagPoints go in first (they're richer — origin/magazine/angle-offset data
// Fleet's flat columns don't carry), then fleetPoints fill in any field that's
// still null (including whole corr values Mill Diagnostics never saw). This
// is what fixes the bug where a machine with 2 old diagnostic_reports rows
// (e.g. a 2024 factory-default AUTOSAVE at corr 0) showed ONLY those stale
// points and hid the real, current Fleet-synced corrections (corr 3/363/364)
// entirely — the old exclusive either/or branch always preferred
// diagnostic_reports whenever it had >=2 rows, with no way to also plot
// what Fleet's live sync had.
function mergeTrendPoints(diagPoints, fleetPoints) {
  const byCorr = new Map();
  const put = (p) => {
    if (!p || p.corr == null) return;
    const existing = byCorr.get(p.corr);
    if (!existing) { byCorr.set(p.corr, { ...p }); return; }
    const merged = { ...existing };
    for (const k of Object.keys(p)) {
      if (merged[k] == null && p[k] != null) merged[k] = p[k];
    }
    byCorr.set(p.corr, merged);
  };
  (diagPoints || []).forEach(put);
  (fleetPoints || []).forEach(put);
  return Array.from(byCorr.values()).sort((a, b) => a.corr - b.corr);
}

// When a Fleet card is switched to Graph view, fetch the richer
// diagnostic_reports history for this serial and merge it with Fleet's own
// live-synced mill_reports history into one combined, correctly-scaled
// trend, rendered with the same TrendCharts component Mill Diagnostics uses.
// Pre-reset history toggle (2026-11-15, Devon): after a Fleet reset the graph
// starts fresh, but the archived reports can be switched back on for viewing
// (nothing is restored). A red ↺ line marks where the reset happened.
function FleetSerialTrendGraphs({ serial, fleetHistory }) {
  const [archived, setArchived] = useState(null);   // { mill: [], diag: [], resetAt, topCc } or null
  const [showOld, setShowOld] = useState(false);
  const notes = useContext(FleetNotesCtx);
  useEffect(() => {
    let cancelled = false; setArchived(null); setShowOld(false);
    fetch(`${SUPABASE_URL}/rest/v1/mill_history_archive?serial=eq.${encodeURIComponent(serial)}&restored_at=is.null&select=source,row_data,archived_at&order=archived_at.desc`,
      { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}` } })
      .then(r => r.ok ? r.json() : []).then(rows => {
        if (cancelled || !Array.isArray(rows) || !rows.length) return;
        const seenCc = new Set();
        const mill = rows.filter(r => r.source === 'mill_reports').map(r => r.row_data)
          .filter(r => { const k = r.correction_count; if (seenCc.has(k)) return false; seenCc.add(k); return true; }); // newest reset wins
        const seenD = new Set();
        const diag = rows.filter(r => r.source === 'diagnostic_reports').map(r => r.row_data)
          .filter(r => { const k = r.correction_count; if (seenD.has(k)) return false; seenD.add(k); return true; });
        const topCc = Math.max(...mill.map(r => Number(r.correction_count)).filter(n => !isNaN(n)));
        setArchived({ mill, diag, resetAt: rows[0].archived_at, topCc: isFinite(topCc) ? topCc : null });
      }).catch(() => {});
    return () => { cancelled = true; };
  }, [serial]);
  const mergeByCc = (live, old) => {
    const have = new Set((live || []).map(r => r.correction_count));
    return [...(live || []), ...(old || []).filter(r => !have.has(r.correction_count))]
      .sort((a, b) => (a.correction_count ?? 0) - (b.correction_count ?? 0));
  };
  const history = showOld && archived ? mergeByCc(fleetHistory, archived.mill) : fleetHistory;
  const marker = showOld && archived?.topCc != null
    ? [{ id: 'reset', kind: 'reset', after_cc: archived.topCc - 0.5, note: `reset ${new Date(archived.resetAt).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}` }]
    : [];
  return (
    <div>
      {archived && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 8px', fontSize: 11, color: 'var(--txd)' }}>
          <button className={`btn bs ${showOld ? 'bp' : 'bg'}`} style={{ height: 26, fontSize: 10 }} onClick={e => { e.stopPropagation(); setShowOld(v => !v); }}>
            {showOld ? '🙈 Hide pre-reset history' : '👁 Show pre-reset history'}
          </button>
          <span>{showOld ? `Showing ${archived.mill.length} archived report${archived.mill.length === 1 ? '' : 's'} from before the reset — view only.` : `Reset ${new Date(archived.resetAt).toLocaleDateString('en-CA')} · ${archived.mill.length} older report${archived.mill.length === 1 ? '' : 's'} archived.`}</span>
        </div>
      )}
      <FleetNotesCtx.Provider value={[...(notes || []), ...marker]}>
        <FleetSerialTrendGraphsInner key={showOld ? 'all' : 'fresh'} serial={serial} fleetHistory={history} extraDiag={showOld && archived ? archived.diag : null} mergeByCc={mergeByCc} />
      </FleetNotesCtx.Provider>
    </div>
  );
}

function FleetSerialTrendGraphsInner({ serial, fleetHistory, extraDiag, mergeByCc }) {
  const [diagHistory, setDiagHistory] = useState(null); // null = still loading
  const [loadError, setLoadError] = useState(false);
  // Everything the lookup actually did, so we can show it on screen instead
  // of guessing blind at why a serial did/didn't get the full chart set.
  const [debug, setDebug] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setDiagHistory(null);
    setLoadError(false);
    setDebug(null);
    (async () => {
      const dbg = { fleetSerial: serial, exactRows: null, totalDiagSerials: null, fuzzyMatch: null, fuzzyRows: null, error: null };
      try {
        // Exact match first — the common case, and cheapest (one request).
        let rows = await db.getWhere('diagnostic_reports', 'serial', serial);
        dbg.exactRows = Array.isArray(rows) ? rows.length : `non-array response: ${JSON.stringify(rows).slice(0,120)}`;
        // Fleet's serial comes from mill_reports (auto-synced from the machine)
        // while diagnostic_reports rows come from whatever got typed/saved on
        // the Mill Diagnostics page — two different entry paths into two
        // different tables, so a case difference or stray space between them
        // is enough to make the exact match above come up empty even when the
        // machine genuinely has saved history. If that happened, re-check
        // case-insensitively / trimmed against every serial Mill Diagnostics
        // has on file, and re-query using whichever one actually matches.
        if (!Array.isArray(rows) || rows.length === 0) {
          const allSerials = await db.distinctColumn('diagnostic_reports', 'serial');
          dbg.totalDiagSerials = allSerials.length;
          const norm = (s) => String(s || '').trim().toLowerCase();
          const match = allSerials.find(s => norm(s) === norm(serial));
          dbg.fuzzyMatch = match || null;
          if (match && match !== serial) {
            rows = await db.getWhere('diagnostic_reports', 'serial', match);
            dbg.fuzzyRows = Array.isArray(rows) ? rows.length : `non-array response: ${JSON.stringify(rows).slice(0,120)}`;
          }
        }
        if (cancelled) return;
        const sorted = Array.isArray(rows)
          ? [...rows].sort((a, b) => (a.correction_count ?? 0) - (b.correction_count ?? 0))
          : [];
        setDiagHistory(extraDiag && mergeByCc ? mergeByCc(sorted, extraDiag) : sorted);
        setDebug(dbg);
      } catch (e) {
        dbg.error = (e && e.message) ? e.message : String(e);
        if (!cancelled) { setLoadError(true); setDiagHistory([]); setDebug(dbg); }
      }
    })();
    return () => { cancelled = true; };
  }, [serial]);

  const fallbackNote = (text) => (
    <div style={{ fontSize: 10.5, color: 'var(--txd)', fontFamily: "'IBM Plex Mono',monospace", padding: '2px 2px 10px' }}>
      {text}
    </div>
  );

  // Always-on debug line — shows on every outcome (loading excluded), so a
  // screenshot of any state answers "what did the lookup actually find"
  // instead of us having to guess from the rendered chart count alone.
  const debugLine = debug && (
    <div style={{ fontSize: 9.5, color: 'var(--txd)', opacity: 0.65, fontFamily: "'IBM Plex Mono',monospace", padding: '2px 2px 8px', wordBreak: 'break-all' }}>
      debug: fleet_serial=[{debug.fleetSerial}] · exact_match_rows={String(debug.exactRows)}
      {debug.totalDiagSerials != null && ` · diagnostic_reports_total_serials=${debug.totalDiagSerials}`}
      {debug.fuzzyMatch !== null && debug.fuzzyMatch !== undefined && ` · fuzzy_match=[${debug.fuzzyMatch}]_rows=${String(debug.fuzzyRows)}`}
      {debug.totalDiagSerials != null && !debug.fuzzyMatch && ` · no_fuzzy_match_found`}
      {debug.error && ` · ERROR=${debug.error}`}
    </div>
  );

  if (diagHistory === null) {
    return <div style={{fontSize:11,color:'var(--txd)',fontFamily:"'IBM Plex Mono',monospace",padding:'6px 2px 14px'}}>Loading Mill Diagnostics history for {serial}…</div>;
  }

  if (loadError) {
    return (
      <div>
        {debugLine}
        {fallbackNote(`⚠ Couldn't load Mill Diagnostics history for ${serial} — showing live Fleet sync data instead.`)}
        <CorrDatesCtx.Provider value={corrDateMap(fleetHistory)}><FleetTrendCharts history={fleetHistory} /></CorrDatesCtx.Provider>
      </div>
    );
  }

  // Build points from BOTH sources and merge — this is the fix. Previously
  // this branched exclusively on diagHistory.length, so a serial with old
  // diagnostic_reports rows never saw its live Fleet-synced corrections
  // plotted at all (and vice versa). Now every corr value either source has
  // ends up on the one combined trend.
  const diagPoints = trendPointsFromHistory(diagHistory);
  const fleetPoints = fleetTrendPoints(fleetHistory);
  const merged = mergeTrendPoints(diagPoints, fleetPoints);

  if (merged.length >= 2) {
    // Same chart set as the Mill Diagnostics page: gradients, A/B gap, raw
    // A/B P1/P2, XYZ origin drift, magazine offset drift, base tool length,
    // and A/B angle offset range — any chart with no data across the merged
    // history (e.g. origin drift, when diagHistory is empty) is skipped
    // automatically by TrendCharts's own has() checks.
    return (
      <div>
        {debugLine}
        {diagHistory.length < 2 && fallbackNote(`Only ${diagHistory.length} Mill Diagnostics ${diagHistory.length === 1 ? 'entry' : 'entries'} found for serial "${serial}" (checked for case/spacing differences too) — showing Fleet's live sync data merged in. Run more reports through 🩺 Mill Diagnostics to unlock the full chart set (origin drift, magazine offset, raw P1/P2, angle-offset range).`)}
        <CorrDatesCtx.Provider value={corrDateMap(fleetHistory, diagHistory)}><TrendCharts points={merged} /></CorrDatesCtx.Provider>
      </div>
    );
  }

  return (
    <div>
      {debugLine}
      {fallbackNote(`Not enough saved history for serial "${serial}" yet — need at least 2 reports (Mill Diagnostics and/or Fleet sync, combined) to plot a trend.`)}
    </div>
  );
}

// Manual entry into Fleet writes straight into `mill_reports` — the same
// table the MillPulse sync agent writes to — using the same VPanel report
// parser Mill Diagnostics uses. Only the fields derivable from the raw
// report text are filled in; firmware/spindle-hours/total-work-time/
// recent-errors come from the agent's own local telemetry, not the report
// text itself, so those stay null on a manually-added row (Fleet's card and
// table already render '—' for anything null).
function buildMillReportRow(report, rawText) {
  const rac = report.rac || {};
  const grad = rac["SPINDLE GRADIENT"] || {};
  return {
    serial: report.serial,
    model: report.model,
    correction_count: report.correctionCount,
    spindle_gradient_x: typeof grad.X === 'number' ? grad.X : null,
    spindle_gradient_y: typeof grad.Y === 'number' ? grad.Y : null,
    a_y_gap: rac["A-AXIS"] ? yGap(rac["A-AXIS"]) : null,
    b_x_gap: rac["B-AXIS"] ? xGap(rac["B-AXIS"]) : null,
    base_tool_length: typeof rac["BASE TOOL LENGTH"] === 'number' ? rac["BASE TOOL LENGTH"] : null,
    report_date: new Date().toISOString(),
    // mill_reports has a NOT NULL raw_systemreport column — the sync agent
    // always stores the original report text there, so a manually-added row
    // needs to too, or the insert is rejected outright.
    raw_systemreport: rawText,
  };
}

// Optional client-side OCR for "I'm standing at the machine, no laptop, and
// MillPulse isn't installed yet — let me just photograph the screen." Loaded
// from a CDN at RUNTIME rather than as an npm dependency, on purpose: this
// app gets edited by replacing App.js from a phone via GitHub's web editor,
// so anything that would also require touching package.json (and keeping a
// lockfile in sync) adds real friction to that workflow. A <script> tag is a
// one-file change like everything else here. First scan in a session
// downloads the OCR engine (a few MB); the browser caches it after that.
let tesseractLoadPromise = null;
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (tesseractLoadPromise) return tesseractLoadPromise;
  tesseractLoadPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    s.onload = () => resolve(window.Tesseract);
    s.onerror = () => { tesseractLoadPromise = null; reject(new Error('Could not load the OCR engine — check your connection and try again')); };
    document.head.appendChild(s);
  });
  return tesseractLoadPromise;
}

// Runs OCR on a photo and hands back the raw recognized text — same shape
// splitReports()/parseVPanelReport() already expect from a paste. onProgress
// is optional, called with (status, 0..1) while Tesseract works so the UI
// can show something other than a frozen button during the several seconds
// this takes on a phone.
async function ocrImageToText(file, onProgress) {
  const Tesseract = await loadTesseract();
  const { data } = await Tesseract.recognize(file, 'eng', {
    logger: (m) => { if (onProgress && m && m.status) onProgress(m.status, typeof m.progress === 'number' ? m.progress : null); },
  });
  return data.text;
}

// Fleet shows whichever row has is_latest=true (falling back to the highest
// correction_count only if none is flagged) — so after a manual save we need
// to make sure exactly one row per serial carries that flag, even if the
// manually-entered report is newer than whatever the sync agent last saw, or
// older (e.g. backfilling a report from before the agent was installed).
async function reconcileLatestFlag(serial) {
  const rows = await db.getWhere('mill_reports', 'serial', serial);
  if (!Array.isArray(rows) || !rows.length) return;
  const maxCC = Math.max(...rows.map(r => (typeof r.correction_count === 'number' ? r.correction_count : -Infinity)));
  const headers = { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}`, 'Content-Type': 'application/json' };
  await fetch(`${SUPABASE_URL}/rest/v1/mill_reports?serial=eq.${encodeURIComponent(serial)}&correction_count=neq.${maxCC}`, {
    method: 'PATCH', headers, body: JSON.stringify({ is_latest: false }),
  });
  await fetch(`${SUPABASE_URL}/rest/v1/mill_reports?serial=eq.${encodeURIComponent(serial)}&correction_count=eq.${maxCC}`, {
    method: 'PATCH', headers, body: JSON.stringify({ is_latest: true }),
  });
}

// Links a Fleet serial to a row in the existing dispatch-CRM `customers`
// table (the same one the Customers tab manages — this doesn't create a
// second customer list, just points a machine at one). Local draft state so
// typing/selecting doesn't fire a save on every keystroke; the Save button
// only appears once something's actually changed.
// Same matching rule as the server's auto-assign (api/ingest-report.js):
// ignore case, spacing and punctuation, "&" == "and".
const normCompanyName = (x) => String(x || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
const NEW_CUSTOMER = '__new__';

function MachineOwnerEditor({ serial, owner, customers, onSave, reportedLab, reportedEmail, onCreateCustomer }) {
  // When the machine has no customer yet but its PC reported a lab name
  // (typed at MillPulse install), pre-pick the matching customer — or, if
  // there isn't one, pre-pick "➕ New customer" with that name — so
  // assigning it is a single 💾 Save tap. (2026-09-28)
  const labName = (reportedLab || '').trim();
  const unassigned = owner?.customer_id == null;
  const match = labName ? customers.find(c => normCompanyName(c.company) === normCompanyName(labName)) : null;
  const suggestedId = unassigned && labName ? (match ? match.id : NEW_CUSTOMER) : '';
  const initialId = owner?.customer_id ?? suggestedId;

  const [customerId, setCustomerId] = useState(initialId);
  const [nickname, setNickname] = useState(owner?.nickname ?? '');
  const [newName, setNewName] = useState(labName);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setCustomerId(owner?.customer_id ?? suggestedId);
    setNickname(owner?.nickname ?? '');
    setNewName(labName);
  }, [owner, serial, labName, suggestedId]);
  const dirty = (owner?.customer_id ?? '') !== customerId || (owner?.nickname ?? '') !== nickname;
  const isSuggestion = unassigned && customerId !== '' && customerId === suggestedId;
  // `customers` arrives in whatever order it loaded from the DB — sort it
  // here (case-insensitive) so the assign dropdown is always A→Z regardless
  // of what order the caller's own list happens to be in.
  const sortedCustomers = [...customers].sort((a, b) =>
    (a.company || '').localeCompare(b.company || '', undefined, { sensitivity: 'base', numeric: true })
  );
  const monoHint = { fontSize: 10, color: 'var(--txd)', fontFamily: "'IBM Plex Mono',monospace" };
  const save = async () => {
    setSaving(true);
    try {
      let id = customerId || null;
      if (customerId === NEW_CUSTOMER) {
        const name = newName.trim();
        if (!name) { setSaving(false); return; }
        const created = await onCreateCustomer(name, reportedEmail, serial);
        if (!created || created.id == null) { setSaving(false); return; }
        id = created.id;
      }
      await onSave(serial, id, nickname.trim() || null);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', background: 'var(--sur2)', border: `1px solid ${isSuggestion ? 'var(--am)' : 'var(--bdr)'}`, borderRadius: 6, padding: '8px 10px', marginBottom: 12 }} onClick={e => e.stopPropagation()}>
      <span style={monoHint}>OWNER</span>
      <select
        className="fsl" style={{ maxWidth: 240, margin: 0 }}
        value={customerId}
        onChange={e => setCustomerId(e.target.value === NEW_CUSTOMER ? NEW_CUSTOMER : (e.target.value ? Number.isNaN(Number(e.target.value)) ? e.target.value : Number(e.target.value) : ''))}
      >
        <option value="">— Unassigned —</option>
        <option value={NEW_CUSTOMER}>➕ New customer{labName ? `: "${labName}"` : '…'}</option>
        {sortedCustomers.map(c => <option key={c.id} value={c.id}>{c.company}</option>)}
      </select>
      {customerId === NEW_CUSTOMER && (
        <input
          className="fi" style={{ maxWidth: 200, margin: 0 }}
          placeholder="New customer name"
          value={newName}
          onChange={e => setNewName(e.target.value)}
        />
      )}
      <input
        className="fi" style={{ maxWidth: 180, margin: 0 }}
        placeholder="Nickname (optional)"
        value={nickname}
        onChange={e => setNickname(e.target.value)}
      />
      {dirty && (
        <button
          className="btn bp bs"
          disabled={saving || (customerId === NEW_CUSTOMER && !newName.trim())}
          onClick={save}
        >
          {saving ? '⏳' : customerId === NEW_CUSTOMER ? '💾 Create & assign' : '💾 Save'}
        </button>
      )}
      {isSuggestion && (
        <span style={{ ...monoHint, color: 'var(--am)', flexBasis: '100%' }}>
          {customerId === NEW_CUSTOMER
            ? `✨ No customer named "${labName}" yet — tap Create & assign to add it${reportedEmail ? ` (email ${reportedEmail})` : ''}, or pick an existing one.`
            : `✨ Matched the lab name this PC reported ("${labName}") — tap Save to assign.`}
        </span>
      )}
    </div>
  );
}

// ── App log (VPanel applog.txt) events — parsed server-side by
// api/_applog.js during sync, stored in mill_applogs.summary. Kinds with
// alert:true raise the Fleet card badge when they happen between the last
// two calibrations (or since the latest one). Keep in sync with KIND_INFO
// in api/_applog.js.
const APPLOG_KIND_INFO = {
  collision:           { icon: '💥', label: 'Crash (mechanical collision)', alert: true },
  spindle_overcurrent: { icon: '⚡', label: 'Spindle overcurrent',          alert: true },
  axis_error:          { icon: '⚠',  label: 'Axis error',                   alert: true },
  tool_break:          { icon: '🔨', label: 'Tool break (length check)',    alert: true },
  tool_not_detected:   { icon: '❔', label: 'Tool not detected',            alert: false },
  correction_failed:   { icon: '✖',  label: 'Calibration failed',           alert: false },
  spindle_replacement: { icon: '🔧', label: 'Spindle replacement',          alert: false },
  spindle_run_in:      { icon: '🔄', label: 'Spindle run-in',               alert: false },
};
// Tool length change measured pickup -> put-back (2026-11-22), e.g. " · −2.19 mm".
const dropTxt = (e) => (e && typeof e.drop_um === 'number' ? ` · ${e.drop_um >= 0 ? '−' : '+'}${(Math.abs(e.drop_um) / 1000).toFixed(2)} mm` : '');
// 📏 Tool grip (2026-11-29, Devon): only 101E errors count. 3+ in the last N
// days on one machine -> point to collet / spindle clamping. Returns
// { total, tools: [{ tool, n, worst, last }] } or null below the limit.
const GRIP_MIN_101E = 3;
function toolGripSummary(summary, days = 14) {
  if (!summary || !Array.isArray(summary.events)) return null;
  const since = new Date(Date.now() - days * 864e5);
  const pad = (n) => String(n).padStart(2, '0');
  const sinceTs = `${since.getFullYear()}-${pad(since.getMonth() + 1)}-${pad(since.getDate())} 00:00:00`;
  const by = {};
  let total = 0;
  for (const e of summary.events) {
    if (e.kind !== 'tool_break' || e.ts < sinceTs) continue;
    total++;
    const k = e.tool ?? '?';
    const t = by[k] || (by[k] = { tool: k, n: 0, worst: 0, last: '' });
    t.n++;
    if (typeof e.drop_um === 'number' && e.drop_um > t.worst) t.worst = e.drop_um;
    if (e.ts > t.last) t.last = e.ts;
  }
  if (total < GRIP_MIN_101E) return null;
  return { total, tools: Object.values(by).sort((a, b) => b.n - a.n) };
}
// A machine counts as 🆕 for this many days after its first sync (or until
// it's assigned an owner, whichever is later). ⏸ = the sync agent hasn't
// reported in for more than STALE_SYNC_DAYS (it runs nightly).
const NEW_MACHINE_DAYS = 7;
// Local-calendar bucket for a sync timestamp.
function syncBucket(ts) {
  if (!ts) return 'NEVER SYNCED';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return 'NEVER SYNCED';
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(new Date()) - startOf(d)) / 86400000);
  if (days <= 0) return 'TODAY';
  if (days === 1) return 'YESTERDAY';
  if (days < 7) return 'THIS WEEK';
  return 'EARLIER';
}
// "07:42" for today, "Sep 27 07:42" otherwise (local time).
function syncTimeLabel(ts) {
  if (!ts) return null;
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return null;
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return syncBucket(ts) === 'TODAY' ? time : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
}
const STALE_SYNC_DAYS = 3;
const applogKind = (k) => APPLOG_KIND_INFO[k] || { icon: '•', label: k, alert: false };
const calLabel = (cc, ts) => (cc != null ? `cal #${cc}` : `cal ${String(ts || '').slice(0, 10)}`);

// Group a machine's app-log events into calibration windows, newest first:
// [{ fromCc, fromTs, toCc, toTs, events, isOpen }] — isOpen = after the
// latest calibration (not recalibrated yet).
function applogWindows(summary) {
  if (!summary || !Array.isArray(summary.events)) return [];
  const cals = Array.isArray(summary.calibrations) ? summary.calibrations : [];
  const groups = new Map();
  for (const e of summary.events) {
    const key = e.after_ts || 'before';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(e);
  }
  const out = [];
  for (const [key, events] of groups) {
    const i = cals.findIndex(c => c.ts === key);
    const from = i >= 0 ? cals[i] : null;
    const to = i >= 0 ? cals[i + 1] || null : cals[0] || null;
    out.push({ fromCc: from?.cc ?? null, fromTs: from?.ts ?? null, toCc: to?.cc ?? null, toTs: to?.ts ?? null, events, isOpen: i >= 0 && !to });
  }
  return out.sort((a, b) => String(b.fromTs || '').localeCompare(String(a.fromTs || '')));
}

// Alert-worthy events between the last two calibrations or since the
// latest one — what the collapsed Fleet card badges.
function recentApplogAlerts(summary) {
  if (!summary || !Array.isArray(summary.events)) return [];
  const cals = Array.isArray(summary.calibrations) ? summary.calibrations : [];
  const since = cals.length >= 2 ? cals[cals.length - 2].ts : (cals[0]?.ts || '');
  return summary.events.filter(e => applogKind(e.kind).alert && e.ts > since);
}

// 🔔 Phone alerts (2026-11-20): subscribe this device to push notifications for
// new corrections. Public VAPID key — safe in the browser; the private one is a
// Vercel secret used by api/_push.js.
const PUSH_PUBLIC_KEY = 'BLz9qT2TkWnSO4Gded2MgaMd617xv5IEtiJd2qG4Y0QYTUzCy6_T5eo89dz4xDIxuHKcU_eIh5OfyBn5ThNNBuk';
const b64ToBytes = (b64) => { const p = '='.repeat((4 - b64.length % 4) % 4); const raw = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...raw].map(c => c.charCodeAt(0))); };
function PushToggle({ msg }) {
  const supported = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!supported) return;
    navigator.serviceWorker.ready.then(r => r.pushManager.getSubscription()).then(sub => setOn(!!sub)).catch(() => {});
  }, [supported]);
  if (!supported) return null;
  const rest = (path, opts = {}) => fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...opts, headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}`, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const enable = async () => {
    setBusy(true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { msg && msg('Notifications are blocked — allow them for Axis CRM in your phone settings', 'bad'); return; }
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(PUSH_PUBLIC_KEY) });
      const j = sub.toJSON();
      const r = await rest('push_subscriptions?on_conflict=endpoint', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, device: navigator.userAgent.slice(0, 200) }) });
      if (!r.ok) throw new Error(`save failed (${r.status})`);
      setOn(true); msg && msg('🔔 Phone alerts on — sending a test…');
      fetch('/api/push-test', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken()}` }, body: '{}' }).catch(() => {});
    } catch (e) { msg && msg('Could not turn on alerts: ' + e.message, 'bad'); }
    finally { setBusy(false); }
  };
  const disable = async () => {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) { await rest(`push_subscriptions?endpoint=eq.${encodeURIComponent(sub.endpoint)}`, { method: 'DELETE' }); await sub.unsubscribe(); }
      setOn(false); msg && msg('🔕 Phone alerts off for this device');
    } catch (e) { msg && msg('Could not turn off alerts: ' + e.message, 'bad'); }
    finally { setBusy(false); }
  };
  return (
    <span style={{ display: 'inline-flex', gap: 6 }}>
      <button className={`btn bs ${on ? 'bp' : 'bg'}`} disabled={busy} onClick={on ? disable : enable}
        title="Get a phone notification for every new correction; tap it to open that machine">
        {busy ? '…' : on ? '🔔 Alerts on' : '🔕 Phone alerts'}
      </button>
      {on && <button className="btn bs bg" disabled={busy} onClick={() => fetch('/api/push-test', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken()}` }, body: '{}' }).then(() => msg && msg('Test sent'))}>Test</button>}
    </span>
  );
}

function Fleet({ msg }) {
  const [rows, setRows] = useState([]);
  // Service notes per machine, drawn on its trend graphs (table fleet_notes).
  const [notesBySerial, setNotesBySerial] = useState({});
  const [noteDraft, setNoteDraft] = useState({ at: '', text: '' });
  const loadNotes = useCallback(async () => {
    try {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/fleet_notes?select=*&order=after_cc.asc`, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}` } });
      const list = r.ok ? await r.json() : [];
      const m = {}; for (const n of list) (m[n.serial] = m[n.serial] || []).push(n);
      setNotesBySerial(m);
    } catch { setNotesBySerial({}); }
  }, []);
  useEffect(() => { loadNotes(); }, [loadNotes]);
  const addNote = async (serial) => {
    const text = noteDraft.text.trim(); const at = Number(noteDraft.at);
    if (!text || !noteDraft.at) return msg && msg('Pick where it goes and type the note', 'bad');
    const r = await fetch(`${SUPABASE_URL}/rest/v1/fleet_notes`, {
      method: 'POST', headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ serial, after_cc: at, note: text }),
    });
    if (!r.ok) return msg && msg('Could not save note' + (r.status === 404 ? ' — notes table not set up yet' : ''), 'bad');
    setNoteDraft({ at: '', text: '' }); msg && msg('Note added to the graph'); loadNotes();
  };
  const delNote = async (n) => {
    if (!window.confirm(`Delete this note?\n\n"${n.note}"`)) return;
    await fetch(`${SUPABASE_URL}/rest/v1/fleet_notes?id=eq.${n.id}`, { method: 'DELETE', headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}` } });
    loadNotes();
  };
  const [loading, setLoading] = useState(true);
  const deepSerial = (() => { try { return (new URLSearchParams(window.location.search).get('fleet') || '').toUpperCase() || null; } catch { return null; } })();
  const [openSerial, setOpenSerial] = useState(deepSerial);
  // Reset history after a rebuild (2026-11-01): old rows are archived server-side
  // (reset_machine_history) so the machine starts fresh; undo_machine_reset restores.
  const [resetTarget, setResetTarget] = useState(null); // { serial, name, count }
  const [resetBusy, setResetBusy] = useState(false);
  const [lastReset, setLastReset] = useState(null);     // { serial, name } for the Undo banner
  const rpc = async (fn, serial) => {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_serial: serial }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.message || `HTTP ${r.status}`);
    return j;
  };
  const doReset = async () => {
    if (!resetTarget) return;
    setResetBusy(true);
    try {
      const j = await rpc('reset_machine_history', resetTarget.serial);
      msg && msg(`${resetTarget.name}: history reset (${(j.fleet_rows || 0) + (j.diag_rows || 0)} report(s) archived)`);
      setLastReset({ serial: resetTarget.serial, name: resetTarget.name });
      setResetTarget(null);
      await load();
    } catch (e) {
      msg && msg('Reset failed: ' + e.message, 'bad');
    } finally { setResetBusy(false); }
  };
  const undoReset = async () => {
    if (!lastReset) return;
    try {
      const j = await rpc('undo_machine_reset', lastReset.serial);
      msg && msg(`${lastReset.name}: history restored (${j.restored || 0} report(s))`);
      setLastReset(null);
      await load();
    } catch (e) { msg && msg('Undo failed: ' + e.message, 'bad'); }
  };
  const [trendView, setTrendView] = useState('graph'); // 'graph' | 'table' | 'report' — shared since only one card opens at a time
  const [search, setSearch] = useState(deepSerial || '');
  // Arrived from a phone alert: scroll to that machine, then tidy the URL.
  useEffect(() => {
    if (!deepSerial || loading) return;
    const t = setTimeout(() => {
      document.getElementById(`fleet-${deepSerial}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      try { window.history.replaceState(null, '', window.location.pathname); } catch {}
    }, 300);
    return () => clearTimeout(t);
  }, [deepSerial, loading]);
  const [showAdd, setShowAdd] = useState(false);
  const [addText, setAddText] = useState('');
  const [addBusy, setAddBusy] = useState(false);
  const addFileRef = useRef(null);
  const [scanBusy, setScanBusy] = useState(false);
  const [scanStatus, setScanStatus] = useState('');
  const scanRef = useRef(null);
  // Which customer (from the existing dispatch-CRM `customers` table) owns
  // each serial. `machineOwners` is the `machines` table — deliberately named
  // apart from the `machines` local var below (the grouped-by-serial fleet
  // list) so the two don't collide.
  const [machineOwners, setMachineOwners] = useState([]);
  const [customers, setCustomers] = useState([]);
  // Fleet-issue notification history — one row per "📣 Notify Customer"
  // send, from the fleet_alerts table (see fleet_alerts.sql). Absent table
  // (not yet created in Supabase) just comes back empty via .catch(), so
  // this is safe to load before that migration has been run.
  const [alerts, setAlerts] = useState([]);
  const [notifyingSerial, setNotifyingSerial] = useState(null);
  // Full diagnostic_reports history for the WHOLE fleet (raw_text only --
  // re-parsed client-side through the exact same diagnoseReport() engine
  // Mill Diagnostics uses, so Fleet's card can never disagree with Mill
  // Diagnostics about what's flagged for the same two reports). Replaces
  // the old mill_reports-only fleetDiagnose()/topRecommendation() pair,
  // which could only see gradient + A/B gap -- origin drift, magazine
  // offset, base tool length, and angle-offset all need the raw report
  // text, not the flat mill_reports columns. Fetched eagerly here (not
  // lazily per-card like FleetSerialTrendGraphs) so the collapsed card's
  // badge/recommendation -- visible without expanding anything -- is
  // always current. Only the last 2 rows per serial actually get used (see
  // diagBySerial/diagnoseFleetHistory below), but Supabase can't do "last 2
  // per group" in one request, so this pulls full history; if a very large
  // fleet ever makes this slow, that's the place to add a server-side view.
  const [diagReportRows, setDiagReportRows] = useState([]);
  // App log summaries (mill_applogs.summary) for the whole fleet — small
  // JSON, loaded eagerly for the card badges. Raw log text is fetched
  // lazily per machine when the 📄 Report view opens (can be ~1.5 MB).
  const [applogBySerial, setApplogBySerial] = useState({});
  const [applogRaw, setApplogRaw] = useState({}); // serial -> { text, updated_at } | { error }
  const [applogErrorsOnly, setApplogErrorsOnly] = useState(false);
  // Hidden machines (2026-10-31): mill_fleet_latest leaves out machines hidden
  // from the Axis Inbox hub, and machines with no new correction count in 30
  // days. null = view unavailable, so nothing gets hidden.
  const [visibleSerials, setVisibleSerials] = useState(null);
  const [showHidden, setShowHidden] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // pull every report, newest first; we group by serial client-side
      const [r, ownersData, customersData, alertsData, diagData, applogData] = await Promise.all([
        (async () => {
          // pc_name / last_synced_at come from the 2026-09-25 migration
          // (millpulse_applog_and_tracking.sql). If it hasn't been run yet,
          // PostgREST rejects the unknown columns -- retry without them so
          // Fleet keeps working either way.
          const base = 'serial,model,correction_count,firmware_main,spindle_gradient_x,spindle_gradient_y,a_y_gap,b_x_gap,base_tool_length,spindle_hours,total_work_time,report_date,recent_errors,is_latest,created_at,lab_name,lab_email';
          const hdrs = { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}` } };
          const url = (cols) => `${SUPABASE_URL}/rest/v1/mill_reports?select=${cols}&order=serial.asc,correction_count.asc`;
          const first = await fetch(url(base + ',pc_name,last_synced_at'), hdrs);
          if (first.ok) return first.json();
          return fetch(url(base), hdrs).then(res => res.json());
        })(),
        db.get('machines').catch(() => []),
        db.get('customers').catch(() => []),
        db.get('fleet_alerts').catch(() => []),
        fetch(
          `${SUPABASE_URL}/rest/v1/diagnostic_reports?select=serial,correction_count,raw_text&order=serial.asc,correction_count.asc`,
          { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}` } }
        ).then(res => res.json()).catch(() => []),
        fetch(
          `${SUPABASE_URL}/rest/v1/mill_applogs?select=serial,summary,updated_at`,
          { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}` } }
        ).then(res => (res.ok ? res.json() : [])).catch(() => []),
        fetch(
          `${SUPABASE_URL}/rest/v1/mill_fleet_latest?select=serial`,
          { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}` } }
        ).then(res => (res.ok ? res.json() : null)).catch(() => null),
      ]).then(([a, b, c, d, e, f, vis]) => {
        setVisibleSerials(Array.isArray(vis) ? new Set(vis.map(v => v.serial)) : null);
        return [a, b, c, d, e, f];
      });
      const applogMap = {};
      for (const a of (Array.isArray(applogData) ? applogData : [])) applogMap[a.serial] = a;
      setApplogBySerial(applogMap);
      setRows(Array.isArray(r) ? r : []);
      setMachineOwners(Array.isArray(ownersData) ? ownersData : []);
      setCustomers(Array.isArray(customersData) ? customersData : []);
      setAlerts(Array.isArray(alertsData) ? alertsData : []);
      setDiagReportRows(Array.isArray(diagData) ? diagData : []);
    } catch (e) {
      msg && msg('Failed to load fleet: ' + e.message, 'bad');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [msg]);

  // "➕ New customer" from the owner dropdown — created with the lab name /
  // email the PC reported, then added to Fleet's list so it shows at once.
  const createCustomerFromLab = async (company, email, serial) => {
    try {
      const r = await db.insert('customers', {
        company,
        email: email || null,
        notes: `Added from Fleet on ${new Date().toISOString().slice(0, 10)} for machine ${serial} (lab name reported by MillPulse). Check contact details.`,
      });
      const row = Array.isArray(r) ? r[0] : r;
      if (!row || row.id == null) throw new Error('no id returned');
      setCustomers(prev => [...prev, row]);
      return row;
    } catch (e) {
      msg && msg('⚠️ Could not create customer — ' + e.message, 'bad');
      return null;
    }
  };

  const saveMachineOwner = async (serial, customerId, nickname) => {
    try {
      await db.upsert('machines', { serial, customer_id: customerId, nickname }, 'serial');
      setMachineOwners(prev => [...prev.filter(m => m.serial !== serial), { serial, customer_id: customerId, nickname }]);
      msg && msg('✅ Saved');
    } catch (e) {
      msg && msg('⚠️ Could not save owner — ' + e.message, 'bad');
    }
  };

  // Fires the "📣 Notify Customer" flow: emails the exact issue + fix shown
  // on this card (api/send-fleet-alert.js builds and sends it, then logs a
  // fleet_alerts row), and logs it to Fleet's own alerts state so the badge
  // appears immediately without waiting on a reload. `rec` is the same
  // {check,label,cause,action} object topRecommendation() already computed
  // for this card, passed in from the click handler below — so the email
  // can never say something different from what's on screen.
  //
  // `toEmail`/`toName` are resolved by the caller (see the button below):
  // the lab-entered contact email — captured at install time, often the
  // actual technician rather than whoever's on the customer record — wins
  // over the linked customer's email when both exist. `customerId` is only
  // used for logging the alert against a customer when one happens to be
  // linked; it's fine for it to be null (an unassigned machine can still
  // get notified straight at its lab-entered contact email).
  const notifyCustomer = async (serial, toEmail, toName, customerId, correctionCount, rec) => {
    if (!rec) { msg && msg('⚠️ No specific recommendation to send yet for this reading', 'bad'); return; }
    if (!toEmail) { msg && msg('⚠️ No email to notify — add a contact email at install time, or link a customer with an email', 'bad'); return; }
    setNotifyingSerial(serial);
    try {
      const r = await fetch('/api/send-fleet-alert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken()}` },
        body: JSON.stringify({
          serial, toEmail, toName, customerId: customerId || null, correctionCount,
          checkKey: rec.check, label: rec.label, cause: rec.cause, action: rec.action,
        }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'Send failed');
      msg && msg(`✅ Notified ${data.sentTo}`);
      if (data.alert) setAlerts(prev => [...prev, data.alert]);
      else load();
    } catch (e) {
      msg && msg('⚠️ ' + e.message, 'bad');
    } finally {
      setNotifyingSerial(null);
    }
  };

  useEffect(() => { load(); }, [load]);

  // Parses whatever's in the paste box (one or several concatenated reports —
  // same splitReports() Mill Diagnostics uses for a multi-report paste),
  // upserts each into mill_reports, reconciles the is_latest flag per serial
  // touched, then reloads so the new/updated machine shows up immediately.
  const saveManualReports = async () => {
    const text = addText.trim();
    if (!text) return;
    setAddBusy(true);
    const chunks = splitReports(text);
    let ok = 0, fail = 0, lastErr = '';
    const touchedSerials = new Set();
    // Only a NEW calibration (correction_count higher than anything already
    // saved for that serial) may trigger auto-notify -- re-pasting an old
    // report never emails anyone. Same rule ingest-report.js uses for syncs.
    const priorMaxCC = {};
    for (const r of (Array.isArray(rows) ? rows : [])) {
      if (typeof r.correction_count === 'number' && (priorMaxCC[r.serial] == null || r.correction_count > priorMaxCC[r.serial])) priorMaxCC[r.serial] = r.correction_count;
    }
    const newReportSerials = new Set();
    for (const chunk of chunks) {
      try {
        const report = parseVPanelReport(chunk);
        if (!report.serial) throw new Error('No serial number found in this report');
        if (report.correctionCount == null) throw new Error('No correction count found in this report');
        if (priorMaxCC[report.serial] == null || report.correctionCount > priorMaxCC[report.serial]) newReportSerials.add(report.serial);
        await db.upsert('mill_reports', buildMillReportRow(report, chunk), 'serial,correction_count');
        // Also seed diagnostic_reports (same table/shape Mill Diagnostics'
        // "Save All" writes, and every auto-synced report gets via
        // api/ingest-report.js) -- Fleet's card now runs the FULL
        // diagnostic engine (origin drift, magazine offset, base tool
        // length, angle offset, not just gradient/gap), which needs a
        // report's raw text to re-parse, not just mill_reports' flat
        // columns. Without this, a manually-pasted machine would show as
        // "clean" on Fleet no matter what it actually reads. Best-effort,
        // same reasoning as ingest-report.js: the well-tested mill_reports
        // write must never fail because of this one.
        try {
          await db.upsert('diagnostic_reports', {
            model: report.model,
            serial: report.serial,
            correction_count: report.correctionCount,
            raw_text: chunk,
            parsed: report.sections,
            raw_metrics: buildRawMetrics(report),
            diagnostics: [],
          }, 'serial,correction_count');
        } catch (diagErr) {
          console.error(`diagnostic_reports save failed for ${report.serial} corr ${report.correctionCount}:`, diagErr.message || diagErr);
        }
        touchedSerials.add(report.serial);
        ok++;
      } catch (e) {
        fail++; lastErr = e.message || String(e);
      }
    }
    for (const serial of touchedSerials) {
      try { await reconcileLatestFlag(serial); } catch { /* non-fatal — Fleet still falls back to max correction_count */ }
      // Manually-pasted reports never go through api/ingest-report.js (that
      // only sees the sync agent's POSTs), so the automatic-notify check
      // has to be fired from here too, or a machine backfilled/added by
      // hand would never get auto-notified even after 2 flagged reports in
      // a row. Best-effort -- this never blocks the "✅ Added" message
      // below, and if it fails, the next real sync still catches it.
      if (!newReportSerials.has(serial)) continue; // old report re-pasted -> no notify
      try {
        await fetch('/api/check-and-notify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken()}` },
          body: JSON.stringify({ serial }),
        });
      } catch { /* best-effort — see comment above */ }
    }
    setAddBusy(false);
    if (ok) {
      setAddText('');
      setShowAdd(false);
      msg && msg(`✅ Added ${ok} report${ok !== 1 ? 's' : ''} to Fleet${touchedSerials.size > 1 ? ` across ${touchedSerials.size} serials` : ''}${fail ? ` (${fail} failed — ${lastErr})` : ''}`);
      load();
    } else {
      msg && msg(`⚠️ Nothing saved — ${lastErr || 'no valid reports found in the pasted text'}`, 'bad');
    }
  };

  // Photograph the machine's VPanel screen instead of typing/pasting — feeds
  // the exact same paste box and Save flow above, it's just prefilled by OCR
  // instead of by hand. Deliberately does NOT auto-save: OCR on a photo of a
  // small monospace report — glare, angle, tiny decimals — is good enough to
  // save typing but not reliable enough to trust blind, so the recognized
  // text lands in the editable textarea for a look before it's saved.
  const handleScanFile = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setScanBusy(true);
    setScanStatus('starting…');
    try {
      const text = await ocrImageToText(f, (status, progress) => {
        setScanStatus(`${status}${typeof progress === 'number' ? ` ${Math.round(progress * 100)}%` : ''}`);
      });
      if (!text || !text.trim()) throw new Error('No text recognized in that photo — try again with less glare, better focus, and the report filling more of the frame');
      setAddText(t => (t.trim() ? t + '\n' : '') + text);
      msg && msg('📷 Text extracted — check it against the screen below before saving');
    } catch (err) {
      msg && msg('⚠️ Scan failed — ' + (err.message || String(err)), 'bad');
    } finally {
      setScanBusy(false);
      setScanStatus('');
    }
  };

  // group rows by serial -> { latest, history[] } (computed each render)
  const bySerial = {};
  for (const row of rows) {
    (bySerial[row.serial] = bySerial[row.serial] || []).push(row);
  }
  // Owner lookup: serial -> machines-table row -> customers-table row. Both
  // come from the existing dispatch-CRM `customers` table (same one the
  // Customers tab manages) — Fleet just links a serial to one, it doesn't
  // duplicate customer creation.
  const ownerBySerial = {};
  for (const m of machineOwners) ownerBySerial[m.serial] = m;
  const customerById = {};
  for (const c of customers) customerById[c.id] = c;
  // Most recent notification (any status) per serial, for the badge on each
  // card. `alerts` isn't guaranteed sorted, so pick by created_at rather
  // than assuming array order.
  const alertBySerial = {};
  for (const a of alerts) {
    const cur = alertBySerial[a.serial];
    if (!cur || new Date(a.created_at || a.sent_at || 0) > new Date(cur.created_at || cur.sent_at || 0)) {
      alertBySerial[a.serial] = a;
    }
  }

  // Sort key mirrors exactly what's displayed on each card (customer name,
  // falling back to a manual nickname, falling back to the raw serial) so
  // the on-screen alphabetical order always matches what's typed into the
  // search box below. Previously this sorted on customer.company alone, so
  // any machine linked only by a nickname (no linked customer) fell back to
  // serial-number order instead of its displayed name — that's what made
  // the list look unsorted. `sensitivity:'base'` makes it case-insensitive.
  const allMachines = Object.entries(bySerial).map(([serial, list]) => {
    const sorted = [...list].sort((a, b) => (a.correction_count || 0) - (b.correction_count || 0));
    const latest = sorted.find(x => x.is_latest) || sorted[sorted.length - 1];
    const owner = ownerBySerial[serial] || null;
    const customer = owner && owner.customer_id != null ? customerById[owner.customer_id] || null : null;
    // New-machine / sync tracking (2026-09-25):
    //   firstSeen  -- earliest created_at of any row for this serial
    //   lastSynced -- latest last_synced_at (only the sync agent sets it, so
    //                 manually-pasted machines never count as "stopped")
    //   pcName     -- Windows computer name the agent reported
    //   lastActivity -- newest report_date/last_synced_at: when this machine
    //                   last sent (or was pasted) a report. Fleet sorts by it.
    let firstSeen = null, lastSynced = null, pcName = null, pcAt = '', lastActivity = null;
    for (const x of sorted) {
      for (const t of [x.report_date, x.last_synced_at]) if (t && (!lastActivity || t > lastActivity)) lastActivity = t;
      if (x.created_at && (!firstSeen || x.created_at < firstSeen)) firstSeen = x.created_at;
      if (x.last_synced_at && (!lastSynced || x.last_synced_at > lastSynced)) lastSynced = x.last_synced_at;
      if (x.pc_name && String(x.last_synced_at || x.created_at || '') >= pcAt) { pcName = x.pc_name; pcAt = String(x.last_synced_at || x.created_at || ''); }
    }
    const DAY = 86400000;
    const isRecent = firstSeen && (Date.now() - new Date(firstSeen).getTime()) < NEW_MACHINE_DAYS * DAY;
    const isNew = !!(isRecent || !owner); // new this week, or never assigned a customer/nickname
    const staleDays = lastSynced ? Math.floor((Date.now() - new Date(lastSynced).getTime()) / DAY) : null;
    return { serial, latest, history: sorted, owner, customer, firstSeen, lastSynced, pcName, isNew, isRecent, staleDays, lastActivity };
  }).sort((a, b) => {
    // Most recent sync first (2026-09-28, Devon: "see who's come in this
    // morning"). Ties / never-synced fall back to name A→Z.
    const byTime = String(b.lastActivity || '').localeCompare(String(a.lastActivity || ''));
    if (byTime) return byTime;
    const aName = a.customer?.company || a.owner?.nickname || a.serial;
    const bName = b.customer?.company || b.owner?.nickname || b.serial;
    return aName.localeCompare(bName, undefined, { sensitivity: 'base', numeric: true }) || a.serial.localeCompare(b.serial);
  });

  // Type-to-find: filters on the same displayed name plus the raw serial,
  // so searching either the customer name or the machine's serial works.
  const machines = (() => {
    const q = search.trim().toLowerCase();
    if (!q) return (showHidden || !visibleSerials) ? allMachines : allMachines.filter(m => visibleSerials.has(m.serial));
    return allMachines.filter(({ serial, owner, customer, pcName, latest }) => {
      const name = (customer?.company || owner?.nickname || serial || '').toLowerCase();
      return name.includes(q) || (serial || '').toLowerCase().includes(q)
        || (pcName || '').toLowerCase().includes(q) || (latest?.lab_name || '').toLowerCase().includes(q);
    });
  })();

  // Per-serial diagnostic_reports history (the whole fleet's raw_text rows,
  // fetched in load() above), grouped + sorted ascending by
  // correction_count -- same grouping pattern as bySerial/mill_reports
  // above. Only the last 2 rows per serial actually get used (see
  // diagnoseFleetHistory/latestDiagFor below).
  const diagBySerial = {};
  for (const row of diagReportRows) {
    (diagBySerial[row.serial] = diagBySerial[row.serial] || []).push(row);
  }
  for (const serial of Object.keys(diagBySerial)) {
    diagBySerial[serial].sort((a, b) => (a.correction_count || 0) - (b.correction_count || 0));
  }

  // Runs the FULL diagnostic engine (diagnoseReport/DIAGNOSTIC_CHECKS --
  // the same one Mill Diagnostics uses) across an ascending run of
  // diagnostic_reports rows for one serial, re-parsing each row's raw_text
  // and tracking prev-state between consecutive reports exactly like Mill
  // Diagnostics' own runDiagnosis() loop does. This is what replaced the
  // old, mill_reports-only fleetDiagnose() -- that one could only ever see
  // gradient + A/B gap (the only checks the flat mill_reports columns
  // support); this sees everything, including origin drift, magazine
  // offset, base tool length, and angle offset, because it has the actual
  // report text to re-parse instead of 4 flat columns. Returns one entry
  // per row, same ascending order: [{ correctionCount, model, diagnostics }].
  const diagnoseFleetHistory = (rowsForSerial) => {
    const out = [];
    let prevGradientX = null, prevGradientY = null, prevMagOffset = null, prevBaseToolLength = null,
      prevAGap = null, prevBGap = null, prevOrigin = null, prevAAngleOffsetRange = null, prevBAngleOffsetRange = null;
    for (const row of rowsForSerial) {
      let r;
      try { r = parseVPanelReport(row.raw_text); } catch { continue; }
      const diag = diagnoseReport(r, {
        gradientX: prevGradientX, gradientY: prevGradientY,
        magazineOffset: prevMagOffset, baseToolLength: prevBaseToolLength,
        aGap: prevAGap, bGap: prevBGap, origin: prevOrigin,
        aAngleOffsetRange: prevAAngleOffsetRange, bAngleOffsetRange: prevBAngleOffsetRange,
      });
      out.push({ correctionCount: r.correctionCount, model: r.model, diagnostics: diag });
      const grad = r.rac["SPINDLE GRADIENT"];
      if (grad && typeof grad.X === "number") prevGradientX = grad.X;
      if (grad && typeof grad.Y === "number") prevGradientY = grad.Y;
      const mo = r.atc["MAGAZINE POSITION OFFSET"];
      if (Array.isArray(mo)) prevMagOffset = mo;
      if (typeof r.rac["BASE TOOL LENGTH"] === "number") prevBaseToolLength = r.rac["BASE TOOL LENGTH"];
      const aGapNow = r.rac["A-AXIS"] ? yGap(r.rac["A-AXIS"]) : null;
      if (aGapNow != null) prevAGap = aGapNow;
      const bGapNow = r.rac["B-AXIS"] ? xGap(r.rac["B-AXIS"]) : null;
      if (bGapNow != null) prevBGap = bGapNow;
      const originNow = extractOrigin(r.sections || {}, r.rac);
      if (originNow.some(v => v != null)) prevOrigin = originNow;
      const aRangeNow = currentAngleOffsetRange(r, "A-AXIS");
      if (aRangeNow != null) prevAAngleOffsetRange = aRangeNow;
      const bRangeNow = currentAngleOffsetRange(r, "B-AXIS");
      if (bRangeNow != null) prevBAngleOffsetRange = bRangeNow;
    }
    return out;
  };

  // Latest full-engine diagnostics for a serial, from its last 2
  // diagnostic_reports rows (this report vs. the one before it -- deeper
  // history isn't needed for "what's flagged right now"). Returns null if
  // this serial has no diagnostic_reports rows yet (e.g. a fresh sync that
  // hasn't landed, or -- before this change shipped -- a manually-pasted
  // report with no matching diagnostic_reports row; see saveManualReports).
  const latestDiagFor = (serial) => {
    const hist = (diagBySerial[serial] || []).slice(-2);
    if (!hist.length) return null;
    const computed = diagnoseFleetHistory(hist);
    return computed.length ? computed[computed.length - 1] : null;
  };

  // Raw text of the most recent report pulled off this machine, exactly as
  // it came off the mill (highest correction_count row in diagBySerial) --
  // powers the 📄 Report view below. Same source diagnoseFleetHistory reads,
  // so "what you can read" and "what got diagnosed" are always the same
  // report. Returns null before any report has synced for this serial.
  const latestRawReportFor = (serial) => {
    const hist = diagBySerial[serial] || [];
    if (!hist.length) return null;
    return hist[hist.length - 1];
  };

  // Raw applog.txt for one machine, fetched the first time its 📄 Report
  // view opens (kept out of load() — it can be ~1.5 MB per machine).
  const loadApplogRaw = useCallback(async (serial) => {
    try {
      const res = await fetch(
        `${SUPABASE_URL}/rest/v1/mill_applogs?serial=eq.${encodeURIComponent(serial)}&select=raw_text,updated_at`,
        { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${authToken()}` } }
      );
      const data = res.ok ? await res.json() : [];
      setApplogRaw(prev => ({ ...prev, [serial]: data[0] ? { text: data[0].raw_text || '', updated_at: data[0].updated_at } : { text: null } }));
    } catch (e) {
      setApplogRaw(prev => ({ ...prev, [serial]: { error: e.message || String(e) } }));
    }
  }, []);
  useEffect(() => {
    if (openSerial && trendView === 'report' && !applogRaw[openSerial]) loadApplogRaw(openSerial);
  }, [openSerial, trendView, applogRaw, loadApplogRaw]);

  // Auto-close the loop: an alert only ever gets marked 'resolved' here, once
  // a FRESH mill_reports row (correction_count higher than the one that
  // triggered the alert) comes in AND that specific check no longer flags —
  // never just because the customer clicked "I've completed this" (that only
  // gets it to 'customer_confirmed', from api/confirm-fleet-alert.js). This
  // is what "how would Fleet know?" actually resolves to: the next real sync
  // report is the proof, not anyone's say-so.
  useEffect(() => {
    if (loading) return;
    const openAlerts = alerts.filter(a => a.status === 'sent' || a.status === 'customer_confirmed' || a.status === 'no_contact' || a.status === 'review');
    if (!openAlerts.length) return;
    let cancelled = false;
    (async () => {
      for (const alert of openAlerts) {
        const m = allMachines.find(x => x.serial === alert.serial);
        if (!m || !m.latest) continue;
        if ((m.latest.correction_count ?? -1) <= (alert.correction_count ?? -1)) continue; // no fresher report yet
        const latestDiag = latestDiagFor(alert.serial);
        const stillFlagged = latestDiag ? latestDiag.diagnostics.some(d => d.check === alert.check_key && d.flagged) : false;
        if (stillFlagged || cancelled) continue;
        try {
          const resolvedAt = new Date().toISOString();
          await db.update('fleet_alerts', alert.id, { status: 'resolved', resolved_at: resolvedAt });
          if (!cancelled) setAlerts(prev => prev.map(a => (a.id === alert.id ? { ...a, status: 'resolved', resolved_at: resolvedAt } : a)));
        } catch { /* best-effort — will just retry on the next load */ }
      }
    })();
    return () => { cancelled = true; };
  }, [rows, diagReportRows, alerts, loading]);

  // Badge chip list for a serial's card, from the full engine (was:
  // mill_reports-only, gradient/gap only).
  const flags = (serial) => {
    const latestDiag = latestDiagFor(serial);
    if (!latestDiag) return [];
    return latestDiag.diagnostics.filter(d => d.flagged).map(d => (CHECK_INFO[d.check] || {}).label || d.check);
  };

  // Highest-priority ACTIONABLE flag for a machine, from the exact same
  // rule engine (diagnoseReport → DIAGNOSTIC_CHECKS priorityOrder) Mill
  // Diagnostics uses — so the "recommended fix" shown on the collapsed
  // Fleet card can never say something different from what the expanded
  // Mill Diagnostics view would say for the same two reports.
  const topRecommendation = (serial) => {
    const latestDiag = latestDiagFor(serial);
    if (!latestDiag) return null;
    const order = getProfile(latestDiag.model).thresholds.priorityOrder;
    for (const key of order) {
      const hit = latestDiag.diagnostics.find(d => d.check === key && d.flagged);
      if (hit) {
        const info = CHECK_INFO[key] || {};
        // Magazine offset can bounce on more than one axis at once, and
        // X/Y vs. Z disambiguate to two different causes -- so unlike most
        // other checks it can't use a single static label. Build it from
        // whichever axis(es) actually bounced: X or Y -> that axis is
        // misaligned; Z -> ballscrew fault.
        let label = info.label || key;
        let action = hit.priorityNote || info.action || '';
        if (key === "magazine_offset_drift" && Array.isArray(hit.flaggedAxes) && hit.flaggedAxes.length) {
          const parts = hit.flaggedAxes.map(axis => axis === "Z"
            ? { label: "Z Axis Ballscrew", action: "Inspect the ballscrew for wear/backlash." }
            : { label: `${axis} Axis Misalignment`, action: `Inspect/re-align the ${axis}-axis.` });
          label = parts.map(p => p.label).join(", ");
          if (!hit.priorityNote) action = parts.map(p => p.action).join(" ");
        }
        return { check: key, label, action, cause: info.cause || '' };
      }
    }
    return null;
  };

  const fleetFlagged = machines.filter(m => flags(m.serial).length > 0).length;
  const newCount = machines.filter(m => m.isNew).length;
  const staleCount = machines.filter(m => m.staleDays != null && m.staleDays > STALE_SYNC_DAYS).length;

  return (
    <div>
      <div className="pt">🛠 Fleet Monitoring</div>
      {lastReset && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', margin: '0 0 12px', border: '1px solid var(--bdr)', borderRadius: 6, background: 'var(--sur2)', fontSize: 12 }}>
          <span>↺ <b>{lastReset.name}</b> ({lastReset.serial}) history was reset — it shows up again with its next report.</span>
          <button className="btn bs bg" style={{ marginLeft: 'auto', height: 26, fontSize: 10 }} onClick={undoReset}>↩ Undo</button>
          <button className="btn bs bg" style={{ height: 26, fontSize: 10 }} onClick={() => setLastReset(null)}>✕</button>
        </div>
      )}
      {resetTarget && (
        <Modal
          title="Reset machine history"
          saveLabel={resetBusy ? 'Resetting…' : 'Yes, reset history'}
          onClose={() => !resetBusy && setResetTarget(null)}
          onSave={() => !resetBusy && doReset()}
        >
          <p style={{ margin: '0 0 10px', fontSize: 14 }}>
            You're about to reset the history for <b>{resetTarget.name}</b> ({resetTarget.serial}). <b>Are you sure?</b>
          </p>
          <p style={{ margin: '0 0 10px', fontSize: 13, color: 'var(--txm)' }}>
            Its {resetTarget.count} report(s) and trend graphs will be cleared so it starts fresh as a new machine (e.g. after a rebuild).
            It drops off Fleet until its next report comes in.
          </p>
          <p style={{ margin: 0, fontSize: 12, color: 'var(--txd)' }}>
            The old history is archived, not deleted — you can undo right after.
          </p>
        </Modal>
      )}
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', margin: '4px 0 16px', flexWrap: 'wrap' }}>
        <input
          className="fi"
          placeholder="🔍 Find customer or serial…"
          value={search}
          onChange={e => setSearch(e.target.value)}
          style={{ marginBottom: 0, flex: '1 1 220px', minWidth: 160, maxWidth: 320 }}
        />
        <div className="diag-meta" style={{ margin: 0 }}>
          {loading ? 'loading…' : `${machines.length} machine(s)${search.trim() ? ` of ${allMachines.length}` : ''} · ${fleetFlagged} flagged${newCount ? ` · 🆕 ${newCount} new` : ''}${staleCount ? ` · ⏸ ${staleCount} not syncing` : ''}`}
        </div>
        {visibleSerials && allMachines.length > visibleSerials.size && (
          <button className={`btn bs ${showHidden ? 'bp' : ''}`} onClick={() => setShowHidden(h => !h)}
            title="Hidden from the Axis Inbox hub, or no new correction count in 30 days. Each comes back with its next new correction count.">
            {showHidden ? '🙈 Hide inactive' : `👁 Show hidden (${allMachines.filter(m => !visibleSerials.has(m.serial)).length})`}
          </button>
        )}
        <span style={{ marginLeft: 'auto' }}><PushToggle msg={msg} /></span>
        <button className={`btn bs ${showAdd ? 'bp' : ''}`} onClick={() => setShowAdd(s => !s)}>
          {showAdd ? '✕ Cancel' : '➕ Add Report'}
        </button>
        <button className="btn" onClick={load}>↻ Refresh</button>
      </div>

      {showAdd && (
        <div style={{background:'var(--sur2)',border:'1px solid var(--bdr)',borderRadius:6,padding:'12px 14px',marginBottom:16}}>
          <div className="cl" style={{marginBottom:6}}>Manually add a report to Fleet</div>
          <div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10.5,color:'var(--txd)',marginBottom:10,lineHeight:1.5}}>
            Paste one or more raw VPanel system reports (same text you'd paste into Mill Diagnostics), load a .txt file, or scan the machine's screen with your camera. Saves straight into Fleet — works for a brand-new serial that's never synced, or to backfill/add a report for one already here. Firmware, spindle hours, total work time, and recent-errors aren't in the report text itself, so those stay blank on a manually-added row.
          </div>
          <textarea
            className="fi"
            style={{minHeight:140,fontFamily:"'IBM Plex Mono',monospace",fontSize:11,marginBottom:10}}
            placeholder="Paste system report text here…"
            value={addText}
            onChange={e => setAddText(e.target.value)}
          />
          <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
            <button className="btn bs" disabled={scanBusy} onClick={() => scanRef.current?.click()}>
              {scanBusy ? `🔎 ${scanStatus || 'reading…'}` : '📷 Scan Report'}
            </button>
            <input
              ref={scanRef} type="file" accept="image/*" capture="environment" style={{display:'none'}}
              onChange={handleScanFile}
            />
            <button className="btn bs" onClick={() => addFileRef.current?.click()}>⬆ Load .txt file</button>
            <input
              ref={addFileRef} type="file" accept=".txt,text/plain" style={{display:'none'}}
              onChange={e => {
                const f = e.target.files?.[0];
                if (!f) return;
                const rd = new FileReader();
                rd.onload = () => setAddText(t => (t.trim() ? t + '\n' : '') + String(rd.result));
                rd.readAsText(f);
                e.target.value = '';
              }}
            />
            <button className="btn bp bs" disabled={addBusy || scanBusy || !addText.trim()} onClick={saveManualReports} style={{marginLeft:'auto'}}>
              {addBusy ? '⏳ Saving…' : '💾 Save to Fleet'}
            </button>
          </div>
          {addText.trim() && (
            <div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--am)',marginTop:8,lineHeight:1.4}}>
              ⚠ Especially after a camera scan: check the text above against the machine's screen before saving — OCR can misread small decimals.
            </div>
          )}
        </div>
      )}

      {!loading && machines.length === 0 && search.trim() && (
        <div className="diag-flag info">
          <div className="diag-flag-title">No match for "{search.trim()}"</div>
          <div className="diag-flag-desc">
            Try a different spelling, or clear the search to see all {allMachines.length} machine(s).
          </div>
        </div>
      )}

      {!loading && machines.length === 0 && !search.trim() && (
        <div className="diag-flag info">
          <div className="diag-flag-title">No reports yet</div>
          <div className="diag-flag-desc">
            Install MillPulse on a machine PC and run a sync, or use "➕ Add Report" above to enter one manually.
          </div>
        </div>
      )}

      {machines.map(({ serial, latest, history, owner, customer, firstSeen, lastSynced, pcName, isNew, isRecent, staleDays, lastActivity }, idx) => {
        // Day dividers (TODAY / YESTERDAY / THIS WEEK / EARLIER) so the
        // morning's syncs are grouped at the top.
        const sectionStyle = { fontFamily: "'Rajdhani',sans-serif", fontWeight: 700, fontSize: 12, letterSpacing: '.5px', color: 'var(--txm)', margin: idx === 0 ? '0 0 6px' : '14px 0 6px' };
        const bucket = syncBucket(lastActivity);
        const prevBucket = idx > 0 ? syncBucket(machines[idx - 1].lastActivity) : null;
        const sectionHeader = bucket !== prevBucket
          ? <div key={`hdr-${bucket}`} style={{ ...sectionStyle, color: bucket === 'TODAY' ? 'var(--gn, #3fe0b0)' : sectionStyle.color }}>
              {bucket} ({machines.filter(m => syncBucket(m.lastActivity) === bucket).length})
            </div>
          : null;
        const f = flags(serial);
        const isBad = f.length > 0;
        const open = openSerial === serial;
        const rec = topRecommendation(serial);
        const displayName = customer?.company || (owner?.nickname) || serial;
        const alert = alertBySerial[serial];
        // The lab-entered contact email (from MillPulse Setup at install
        // time) wins over the linked customer's email on file -- that
        // customer record is often a billing/office contact, not
        // necessarily whoever actually runs this specific machine. Falls
        // back to the customer's email when no lab email was ever given,
        // and works even for an unassigned machine (no customer at all) as
        // long as a lab email came through.
        const notifyEmail = latest?.lab_email || customer?.email || null;
        const notifyName = customer?.company || latest?.lab_name || serial;
        return [sectionHeader, (
          <div key={serial} id={`fleet-${serial}`} className="diag-report-card">
            <div
              className="diag-report-head"
              style={{ cursor: 'pointer' }}
              onClick={() => setOpenSerial(open ? null : serial)}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span style={{ fontFamily: "'Rajdhani',sans-serif", fontWeight: 700, fontSize: 15 }}>
                  {displayName}
                </span>
                <span className="diag-meta" style={{ margin: 0 }}>
                  {customer && `${serial} · `}{owner?.nickname && customer && `${owner.nickname} · `}{latest?.model || '—'} · cc {latest?.correction_count ?? '—'} · fw {latest?.firmware_main || '—'}
                </span>
                {!customer && <span style={{fontSize:9,color:'var(--txd)',fontFamily:"'IBM Plex Mono',monospace",border:'1px solid var(--bdr)',borderRadius:4,padding:'1px 6px'}}>unassigned</span>}
                {isRecent && firstSeen && (
                  <span style={{fontSize:9,color:'var(--am)',fontFamily:"'IBM Plex Mono',monospace",border:'1px solid var(--am)',borderRadius:4,padding:'1px 6px'}}>
                    🆕 first synced {String(firstSeen).slice(0, 10)}
                  </span>
                )}
                {pcName && (
                  <span style={{fontSize:9,color:'var(--txd)',fontFamily:"'IBM Plex Mono',monospace",border:'1px solid var(--bdr)',borderRadius:4,padding:'1px 6px'}}>
                    🖥 {pcName}
                  </span>
                )}
                {syncTimeLabel(lastActivity) && (
                  <span style={{fontSize:9,color:'var(--txd)',fontFamily:"'IBM Plex Mono',monospace",border:'1px solid var(--bdr)',borderRadius:4,padding:'1px 6px'}}>
                    🔄 {syncTimeLabel(lastActivity)}
                  </span>
                )}
                {staleDays != null && staleDays > STALE_SYNC_DAYS && (
                  <span
                    title="The MillPulse agent syncs nightly. Check the PC is on, still has MillPulse installed, and can reach the internet."
                    style={{fontSize:9,color:'var(--rd)',fontFamily:"'IBM Plex Mono',monospace",border:'1px solid var(--rd)',borderRadius:4,padding:'1px 6px'}}
                  >
                    ⏸ no sync in {staleDays} days (last {String(lastSynced).slice(0, 10)})
                  </span>
                )}
                {/* Lab name typed into MillPulse Setup's install GUI (opt-in when
                    enabling automatic sync) -- only useful before a customer is
                    linked, since once linked the customer's actual name takes
                    over as the display name above. Just a hint for picking the
                    right customer in the OWNER dropdown below, not authoritative. */}
                {!customer && latest?.lab_name && (
                  <span style={{fontSize:9,color:'var(--txd)',fontFamily:"'IBM Plex Mono',monospace",border:'1px solid var(--bdr)',borderRadius:4,padding:'1px 6px'}}>
                    reported as "{latest.lab_name}"{latest?.lab_email && ` · ${latest.lab_email}`}
                  </span>
                )}
                {alert && (
                  <span
                    title={`${alert.label} · ${(alert.sent_at || '').slice(0, 10)}`}
                    style={{
                      fontSize: 9, fontFamily: "'IBM Plex Mono',monospace", border: '1px solid var(--bdr)', borderRadius: 4, padding: '1px 6px',
                      color: alert.status === 'resolved' ? 'var(--gr)' : alert.status === 'customer_confirmed' ? 'var(--am)' : 'var(--txd)',
                    }}
                  >
                    {alert.status === 'sent' && `🔔 notified ${(alert.sent_at || '').slice(0, 10)}`}
                    {alert.status === 'customer_confirmed' && '⏳ customer says done — awaiting sync'}
                    {alert.status === 'resolved' && `✔ resolved ${(alert.resolved_at || '').slice(0, 10)}`}
                    {alert.status === 'no_contact' && '⚠ flagged — no contact email, not sent'}
                    {alert.status === 'review' && `🔎 flagged — emailed to you ${(alert.created_at || '').slice(0, 10)}, not sent to customer`}
                  </span>
                )}
                {/* App-log warning: crash / spindle overcurrent / axis error /
                    tool break between the last two calibrations (or since the
                    latest one). Fleet-only -- never emails a customer. */}
                {(() => {
                  const recent = recentApplogAlerts(applogBySerial[serial]?.summary);
                  if (!recent.length) return null;
                  const counts = {};
                  recent.forEach(e => { counts[e.kind] = (counts[e.kind] || 0) + 1; });
                  const w = recent[recent.length - 1];
                  const cals = applogBySerial[serial]?.summary?.calibrations || [];
                  const next = cals.find(c => c.ts > w.ts);
                  const where = next
                    ? `between ${calLabel(w.after_cc, w.after_ts)} → ${calLabel(next.cc, next.ts)}`
                    : `since ${calLabel(w.after_cc, w.after_ts)} (not recalibrated yet)`;
                  return (
                    <span
                      title={recent.map(e => `${e.ts} ${applogKind(e.kind).label}${e.code ? ' ' + e.code : ''}${e.tool != null ? ' · tool ' + e.tool : ''}${dropTxt(e)}`).join('\n')}
                      style={{ fontSize: 9, fontFamily: "'IBM Plex Mono',monospace", border: '1px solid var(--rd)', borderRadius: 4, padding: '1px 6px', color: 'var(--rd)' }}
                    >
                      {Object.entries(counts).map(([k, n]) => `${applogKind(k).icon} ${n > 1 ? n + '× ' : ''}${applogKind(k).label}`).join(' · ')} {where}
                    </span>
                  );
                })()}
                {/* 📏 Tool grip (2026-11-29): 3+ 101E errors in 14 days -> collet /
                    spindle clamping. Fleet-only. */}
                {(() => {
                  const grip = toolGripSummary(applogBySerial[serial]?.summary);
                  if (!grip) return null;
                  return (
                    <span
                      title="3 or more 101E tool-length errors in the last 14 days (the machine trips at about 0.5 mm short). Points to the bur pushing up in the spindle: check collet / spindle clamping."
                      style={{ fontSize: 9, fontFamily: "'IBM Plex Mono',monospace", border: '1px solid var(--am, #d97706)', borderRadius: 4, padding: '1px 6px', color: 'var(--am, #d97706)' }}
                    >
                      📏 {grip.total}× 101E in 14d — check collet / clamping ({grip.tools.slice(0, 3).map(g => `tool ${g.tool}: ${g.n}×${g.worst ? `, worst −${(g.worst / 1000).toFixed(2)} mm` : ''}`).join(' · ')})
                    </span>
                  );
                })()}
              </div>
              <span
                className={`diag-flag-title`}
                style={{ margin: 0, fontSize: 12, color: isBad ? 'var(--rd)' : 'var(--gr)' }}
              >
                {isBad ? `⚠ ${f.join(', ')}` : '✓ clean'}
              </span>
            </div>

            {/* latest key metrics */}
            <div className="diag-meta">
              <span>Spindle X: {fmtNum(latest?.spindle_gradient_x)}</span>
              <span>Spindle Y: {fmtNum(latest?.spindle_gradient_y)}</span>
              <span>A-gap: {latest?.a_y_gap ?? '—'}</span>
              <span>B-gap: {latest?.b_x_gap ?? '—'}</span>
              <span>Base tool: {latest?.base_tool_length ?? '—'}</span>
              <span>Spindle hrs: {latest?.spindle_hours || '—'}</span>
            </div>

            {rec && (
              <div className="diag-flag-action" style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span>→ {rec.label}: {rec.action}</span>
                {notifyEmail && (
                  <span style={{ marginLeft: 'auto', fontSize: 9, color: 'var(--txd)', fontFamily: "'IBM Plex Mono',monospace" }}>
                    to {notifyEmail}{latest?.lab_email && customer?.email && latest.lab_email !== customer.email && ' (lab contact)'}
                  </span>
                )}
                {notifyEmail && (
                  <button
                    className="btn bs"
                    style={{ height: 24, fontSize: 10 }}
                    disabled={notifyingSerial === serial}
                    onClick={(e) => { e.stopPropagation(); notifyCustomer(serial, notifyEmail, notifyName, customer?.id, latest?.correction_count, rec); }}
                  >
                    {notifyingSerial === serial ? '⏳' : (alert && alert.status !== 'resolved' && alert.status !== 'no_contact' && alert.status !== 'review') ? '🔁 Re-notify' : '📣 Notify Customer'}
                  </button>
                )}
              </div>
            )}

            {open && (
              <div style={{ marginTop: 12 }}>
                <MachineOwnerEditor
                  serial={serial} owner={owner} customers={customers} onSave={saveMachineOwner}
                  reportedLab={latest?.lab_name} reportedEmail={latest?.lab_email} onCreateCustomer={createCustomerFromLab}
                />

                {/* trend across correction counts — graph or table */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                  <div style={{ fontFamily: "'Rajdhani',sans-serif", fontWeight: 700, fontSize: 12, letterSpacing: '.5px', color: 'var(--txm)' }}>
                    TREND · {history.length} report(s)
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className={`btn bs ${trendView === 'graph' ? 'bp' : 'bg'}`}
                      style={{ height: 26, fontSize: 10 }}
                      onClick={(e) => { e.stopPropagation(); setTrendView('graph'); }}
                    >
                      📈 Graph
                    </button>
                    <button
                      className={`btn bs ${trendView === 'table' ? 'bp' : 'bg'}`}
                      style={{ height: 26, fontSize: 10 }}
                      onClick={(e) => { e.stopPropagation(); setTrendView('table'); }}
                    >
                      📋 Table
                    </button>
                    <button
                      className={`btn bs ${trendView === 'report' ? 'bp' : 'bg'}`}
                      style={{ height: 26, fontSize: 10 }}
                      onClick={(e) => { e.stopPropagation(); setTrendView('report'); }}
                    >
                      📄 Report
                    </button>
                    <button
                      className="btn bs bg"
                      style={{ height: 26, fontSize: 10, color: 'var(--rd)' }}
                      title="Rebuilt machine? Start its history fresh"
                      onClick={(e) => { e.stopPropagation(); setResetTarget({ serial, name: customer?.company || owner?.nickname || serial, count: history.length }); }}
                    >
                      ↺ Reset
                    </button>
                  </div>
                </div>

                {(() => {
                  const ccs = [...new Set(history.map(h => h.correction_count).filter(c => c != null))].sort((a, b) => a - b);
                  const opts = ccs.map((c, i) => ({ v: ccs[i + 1] != null ? (c + ccs[i + 1]) / 2 : c + 0.5, label: ccs[i + 1] != null ? `Between ${c} → ${ccs[i + 1]}` : `After ${c} (latest)` })).reverse();
                  const notes = notesBySerial[serial] || [];
                  const where = v => { const lo = ccs.filter(c => c < v).pop(), hi = ccs.find(c => c > v); return lo != null && hi != null ? `${lo} → ${hi}` : lo != null ? `after ${lo}` : `before ${hi ?? '?'}`; };
                  return (
                    <div onClick={e => e.stopPropagation()} style={{ margin: '4px 0 12px', padding: '10px 12px', border: '1px solid var(--bdr)', borderLeft: '3px solid #8b5cf6', borderRadius: 6, background: 'var(--sur2)' }}>
                      <div style={{ fontFamily: "'Rajdhani',sans-serif", fontWeight: 700, fontSize: 12, letterSpacing: '.5px', color: '#8b5cf6', marginBottom: 6 }}>📝 SERVICE NOTES · shown on the graphs</div>
                      {notes.map(n => (
                        <div key={n.id} style={{ display: 'flex', gap: 8, alignItems: 'baseline', fontSize: 12, padding: '3px 0' }}>
                          <span style={{ fontFamily: "'IBM Plex Mono',monospace", fontSize: 10, color: '#8b5cf6', whiteSpace: 'nowrap' }}>cc {where(Number(n.after_cc))}</span>
                          <span style={{ flex: 1 }}>{n.note}</span>
                          <span style={{ fontSize: 10, color: 'var(--txd)', whiteSpace: 'nowrap' }}>{new Date(n.created_at).toLocaleDateString()}</span>
                          <button className="btn bs bg" style={{ height: 22, fontSize: 10, padding: '0 6px' }} onClick={() => delNote(n)}>✕</button>
                        </div>
                      ))}
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: notes.length ? 6 : 0 }}>
                        <select className="fi" style={{ marginBottom: 0, flex: '0 1 190px', height: 34, fontSize: 12, padding: '0 8px' }} value={noteDraft.at} onChange={e => setNoteDraft(d => ({ ...d, at: e.target.value }))}>
                          <option value="">Where on the graph…</option>
                          {opts.map(o => <option key={o.v} value={o.v}>{o.label}</option>)}
                        </select>
                        <input className="fi" style={{ marginBottom: 0, flex: '1 1 200px', height: 34, fontSize: 13 }} placeholder="e.g. Y axis ballscrew adjusted" value={noteDraft.text}
                          onChange={e => setNoteDraft(d => ({ ...d, text: e.target.value }))} onKeyDown={e => e.key === 'Enter' && addNote(serial)} />
                        <button className="btn bs bp" style={{ height: 32 }} onClick={() => addNote(serial)}>+ Add note</button>
                      </div>
                    </div>
                  );
                })()}

                {trendView === 'graph' && (
                  <FleetNotesCtx.Provider value={notesBySerial[serial] || []}>
                    <FleetSerialTrendGraphs serial={serial} fleetHistory={history} />
                  </FleetNotesCtx.Provider>
                )}

                {trendView === 'table' && (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: "'IBM Plex Mono',monospace", fontSize: 11 }}>
                    <thead>
                      <tr style={{ color: 'var(--txd)', textAlign: 'left' }}>
                        <th style={{ padding: '4px 8px' }}>cc</th>
                        <th style={{ padding: '4px 8px' }}>Spindle X</th>
                        <th style={{ padding: '4px 8px' }}>Spindle Y</th>
                        <th style={{ padding: '4px 8px' }}>A-gap</th>
                        <th style={{ padding: '4px 8px' }}>B-gap</th>
                        <th style={{ padding: '4px 8px' }}>Base tool</th>
                        <th style={{ padding: '4px 8px' }}>Date</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.map((h, i) => {
                        const prev = history[i - 1];
                        const xOver = h.spindle_gradient_x != null && Math.abs(h.spindle_gradient_x) > DWX_THRESHOLDS.spindleGradientXColletWearMax;
                        const xDrift = prev && h.spindle_gradient_x != null && prev.spindle_gradient_x != null
                          && Math.abs(h.spindle_gradient_x - prev.spindle_gradient_x) >= DWX_THRESHOLDS.spindleGradientXStepMax;
                        const yOver = h.spindle_gradient_y != null && Math.abs(h.spindle_gradient_y) > DWX_THRESHOLDS.spindleGradientYColletWearMax;
                        const yDrift = prev && h.spindle_gradient_y != null && prev.spindle_gradient_y != null
                          && Math.abs(h.spindle_gradient_y - prev.spindle_gradient_y) >= DWX_THRESHOLDS.spindleGradientYStepMax;
                        return (
                          <tr key={h.correction_count} style={{ borderTop: '1px solid var(--bdr)' }}>
                            <td style={{ padding: '4px 8px', color: h.is_latest ? 'var(--ac)' : 'var(--tx)' }}>
                              {h.correction_count}{h.is_latest ? ' •' : ''}
                            </td>
                            <td style={{ padding: '4px 8px', color: xDrift ? 'var(--am)' : (xOver ? 'var(--rd)' : 'var(--tx)') }} title={xDrift ? `Bounced ${(h.spindle_gradient_x - prev.spindle_gradient_x).toFixed(5)} since previous report — collet wear` : (xOver ? 'Stable but over ±0.001 — spindle misalignment' : undefined)}>
                              {fmtNum(h.spindle_gradient_x)}{xDrift ? ' ▲' : ''}
                            </td>
                            <td style={{ padding: '4px 8px', color: yDrift ? 'var(--am)' : (yOver ? 'var(--rd)' : 'var(--tx)') }} title={yDrift ? `Bounced ${(h.spindle_gradient_y - prev.spindle_gradient_y).toFixed(5)} since previous report — collet wear` : (yOver ? 'Stable but over ±0.001 — spindle misalignment' : undefined)}>
                              {fmtNum(h.spindle_gradient_y)}{yDrift ? ' ▲' : ''}
                            </td>
                            <td style={{ padding: '4px 8px', color: (h.a_y_gap != null && h.a_y_gap > DWX_THRESHOLDS.aAxisP1P2YGapMax) ? 'var(--rd)' : 'var(--tx)' }}>
                              {h.a_y_gap ?? '—'}
                            </td>
                            <td style={{ padding: '4px 8px', color: (h.b_x_gap != null && h.b_x_gap > DWX_THRESHOLDS.bAxisP1P2XGapMax) ? 'var(--rd)' : 'var(--tx)' }}>
                              {h.b_x_gap ?? '—'}
                            </td>
                            <td style={{ padding: '4px 8px' }}>{h.base_tool_length ?? '—'}</td>
                            <td style={{ padding: '4px 8px', color: 'var(--txd)' }}>
                              {(h.report_date || '').slice(0, 10) || '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                )}

                {trendView === 'report' && (() => {
                  const rawRow = latestRawReportFor(serial);
                  const logState = applogRaw[serial];
                  const paneStyle = {
                    margin: 0, padding: 10, height: 420, overflow: 'auto',
                    background: 'var(--bg)', border: '1px solid var(--bdr)',
                    borderRadius: 6, fontFamily: "'IBM Plex Mono',monospace", fontSize: 10.5,
                    lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: 'var(--tx)',
                  };
                  const paneHead = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 6, minHeight: 24 };
                  const headTxt = { fontFamily: "'IBM Plex Mono',monospace", fontSize: 10, color: 'var(--txd)' };
                  const copyBtn = (text) => (
                    <button
                      className="btn bg bs"
                      style={{ height: 24, fontSize: 10 }}
                      onClick={async (e) => {
                        e.stopPropagation();
                        try { await navigator.clipboard.writeText(text || ''); } catch { /* clipboard unavailable — no-op */ }
                      }}
                    >
                      📋 Copy
                    </button>
                  );
                  const isBadLine = (ln) => /ERROR|MECHANICAL COLLISION|SEQ_RESULT_(?!SUCCESS)/.test(ln);
                  const logLines = logState?.text ? logState.text.split(/\r?\n/) : [];
                  const shownLines = applogErrorsOnly ? logLines.filter(isBadLine) : logLines;
                  return (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                      {/* System report pane */}
                      <div style={{ flex: '1 1 320px', minWidth: 0 }}>
                        <div style={paneHead}>
                          <span style={headTxt}>📄 System report{rawRow ? ` · cc ${rawRow.correction_count}` : ''}</span>
                          {rawRow && copyBtn(rawRow.raw_text)}
                        </div>
                        {rawRow ? (
                          <pre style={paneStyle}>{rawRow.raw_text}</pre>
                        ) : (
                          <div style={{ ...headTxt, fontSize: 11, padding: '8px 0' }}>
                            No saved report text for this machine yet — the next sync (or a paste into Fleet's ➕ Add Report) will populate this view.
                          </div>
                        )}
                      </div>
                      {/* App log pane */}
                      <div style={{ flex: '1 1 320px', minWidth: 0 }}>
                        <div style={paneHead}>
                          <span style={headTxt}>
                            🧾 App log{logState?.updated_at ? ` · synced ${String(logState.updated_at).slice(0, 10)}` : ''}
                          </span>
                          <div style={{ display: 'flex', gap: 6 }}>
                            {logState?.text && (
                              <button
                                className={`btn bs ${applogErrorsOnly ? 'bp' : 'bg'}`}
                                style={{ height: 24, fontSize: 10 }}
                                onClick={(e) => { e.stopPropagation(); setApplogErrorsOnly(v => !v); }}
                              >
                                ⚠ Errors only
                              </button>
                            )}
                            {logState?.text && copyBtn(logState.text)}
                          </div>
                        </div>
                        {!logState && <div style={{ ...headTxt, fontSize: 11, padding: '8px 0' }}>⏳ Loading app log…</div>}
                        {logState?.error && <div style={{ ...headTxt, fontSize: 11, padding: '8px 0', color: 'var(--rd)' }}>Couldn't load app log: {logState.error}</div>}
                        {logState && !logState.error && !logState.text && (
                          <div style={{ ...headTxt, fontSize: 11, padding: '8px 0' }}>
                            No app log for this machine yet — it arrives with the next sync from a PC running the updated MillPulse agent.
                          </div>
                        )}
                        {logState?.text && (
                          <pre
                            style={paneStyle}
                            ref={(el) => { if (el && !el.dataset.scrolled) { el.scrollTop = el.scrollHeight; el.dataset.scrolled = '1'; } }}
                          >
                            {shownLines.map((ln, i) => (
                              <div key={i} style={isBadLine(ln) ? { color: 'var(--rd)', fontWeight: 600 } : undefined}>{ln || ' '}</div>
                            ))}
                          </pre>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* App log events grouped by calibration window (newest first). */}
                {(() => {
                  const windows = applogWindows(applogBySerial[serial]?.summary);
                  if (!windows.length) return null;
                  return (
                    <div style={{ marginTop: 12 }}>
                      <div style={{ fontFamily: "'Rajdhani',sans-serif", fontWeight: 700, fontSize: 12, letterSpacing: '.5px', marginBottom: 6, color: 'var(--txm)' }}>
                        APP LOG EVENTS BETWEEN CALIBRATIONS
                      </div>
                      {windows.slice(0, 8).map((w, wi) => {
                        const hasAlert = w.events.some(e => applogKind(e.kind).alert);
                        return (
                          <div key={wi} style={{ borderLeft: `3px solid ${hasAlert ? 'var(--rd)' : 'var(--bdr)'}`, padding: '4px 10px', marginBottom: 8 }}>
                            <div style={{ fontFamily: "'IBM Plex Mono',monospace", fontSize: 10.5, color: 'var(--txm)', marginBottom: 3 }}>
                              {w.fromTs
                                ? (w.isOpen
                                    ? `Since ${calLabel(w.fromCc, w.fromTs)} (${String(w.fromTs).slice(0, 10)}) — not recalibrated yet`
                                    : `${calLabel(w.fromCc, w.fromTs)} → ${calLabel(w.toCc, w.toTs)} (${String(w.fromTs).slice(0, 10)} → ${String(w.toTs).slice(0, 10)})`)
                                : `Before first logged calibration`}
                            </div>
                            <div className="diag-meta" style={{ flexDirection: 'column', gap: 2 }}>
                              {w.events.map((e, i) => (
                                <span key={i} style={applogKind(e.kind).alert ? { color: 'var(--rd)' } : undefined}>
                                  {e.ts} — {applogKind(e.kind).icon} {applogKind(e.kind).label}{e.code ? ` (${e.code})` : ''}{e.tool != null ? ` · tool ${e.tool}` : ''}{dropTxt(e)}
                                </span>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}

                {/* recent error codes from the latest report */}
                {Array.isArray(latest?.recent_errors) && latest.recent_errors.length > 0 && (
                  <div style={{ marginTop: 12 }}>
                    <div style={{ fontFamily: "'Rajdhani',sans-serif", fontWeight: 700, fontSize: 12, letterSpacing: '.5px', marginBottom: 6, color: 'var(--txm)' }}>
                      RECENT ERRORS
                    </div>
                    <div className="diag-meta" style={{ flexDirection: 'column', gap: 3 }}>
                      {latest.recent_errors.slice(0, 8).map((e, i) => (
                        <span key={i}>{e.date} {e.time} — {e.code}</span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )];
      })}
    </div>
  );
}

// small helper - format the tiny gradient numbers readably
function fmtNum(v) {
  if (v == null) return '—';
  if (typeof v !== 'number') return String(v);
  return v.toFixed(6).replace(/0+$/, '').replace(/\.$/, '') || '0';
}

function Diagnostics({ msg }) {
  const [reportTexts, setReportTexts] = useState(['']);
  const [diceEntries, setDiceEntries] = useState([emptyDiceEntry('')]);
  const [results, setResults] = useState(null);
  const [saving, setSaving] = useState(false);
  const [historySerial, setHistorySerial] = useState('');
  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [serialList, setSerialList] = useState([]);
  const [applogText, setApplogText] = useState(null);
  const applogRef = useRef(null);
  const folderRef = useRef(null);
  const zipRef = useRef(null);
  const [dragOver, setDragOver] = useState(false);
  const [autoSave, setAutoSave] = useState(() => {
    try { const v = localStorage.getItem('axis_autosave'); return v === null ? true : v === '1'; } catch { return true; }
  });
  const toggleAutoSave = () => setAutoSave(v => { const nv = !v; try { localStorage.setItem('axis_autosave', nv ? '1' : '0'); } catch {} return nv; });

  const loadSerialList = useCallback(async () => {
    try {
      const serials = await db.distinctColumn('diagnostic_reports', 'serial');
      setSerialList(serials);
    } catch { /* non-fatal — dropdown just stays empty */ }
  }, []);

  useEffect(() => { loadSerialList(); }, [loadSerialList]);

  const addReportBox = () => setReportTexts(t => [...t, '']);
  const removeReportBox = (i) => setReportTexts(t => t.length > 1 ? t.filter((_, idx) => idx !== i) : t);
  const updateReportBox = (i, val) => setReportTexts(t => t.map((x, idx) => idx === i ? val : x));

  // Classify a dropped file by its CONTENT, not its name — filenames vary but
  // the format is unmistakable. Order matters: test the report marker FIRST,
  // because report bodies contain words like BEGIN/END that would otherwise
  // trip the applog test. Handles both the DWX-53DC format (<< SystemReport >>,
  // camelCase) and the older DWX-52D format (<< SYSTEM REPORT >>, UPPERCASE).
  const classifyFile = (name, text) => {
    if (/<<\s*SYSTEM\s*REPORT\s*>>/i.test(text) || /^\s*(MODEL|Model):\s/m.test(text) || /^\s*SERIAL\s*NUMBER:\s/mi.test(text)) return 'report';
    // errorlog: date time code rows, separator can be TAB (53DC) or SPACE (52D)
    const lines = text.split(/\r?\n/).filter(l => l.trim());
    const codeRows = lines.filter(l => /^\d{4}\/\d{2}\/\d{2}[\t ]+\d{2}:\d{2}:\d{2}[\t ]+[0-9A-F]{4}-[0-9A-F]{4}/.test(l));
    if (lines.length && codeRows.length / lines.length > 0.6) return 'errorlog';
    // applog: tab-separated VPanel activity with these hallmark tokens
    if (/AutomaticCorrection|EVENTLOG|SEQ_RESULT|\tBEGIN\t|\tEND\t/.test(text)) return 'applog';
    // fall back to filename hints if content was ambiguous
    const n = name.toLowerCase();
    if (n.includes('applog')) return 'applog';
    if (n.includes('error')) return 'errorlog';
    if (n.includes('systemreport') || n.includes('system report') || n.includes('report')) return 'report';
    return 'unknown';
  };

  // Take a .zip, a folder, or loose files. Everything is normalized to a list
  // of {name, text} entries: zips are expanded in-browser (so nested paths like
  // autosave/ don't matter), loose files are read directly. Then each entry is
  // classified and routed — reports → diagnosis boxes, applog/errorlog → dots.
  const ingestFolder = async (fileList) => {
    const dropped = Array.from(fileList);
    if (!dropped.length) { msg && msg('⚠️ Nothing to load.'); return; }
    const readText = (f) => new Promise((res) => { const rd = new FileReader(); rd.onload = () => res(String(rd.result)); rd.onerror = () => res(''); rd.readAsText(f); });
    const readBytes = (f) => new Promise((res) => { const rd = new FileReader(); rd.onload = () => res(new Uint8Array(rd.result)); rd.onerror = () => res(null); rd.readAsArrayBuffer(f); });

    // Build a flat list of {name, text} from whatever was dropped.
    const entries = [];
    for (const f of dropped) {
      const isZip = /\.zip$/i.test(f.name) || f.type === 'application/zip' || f.type === 'application/x-zip-compressed';
      if (isZip) {
        try {
          const bytes = await readBytes(f);
          const unzipped = unzipSync(bytes);
          for (const [path, data] of Object.entries(unzipped)) {
            if (path.endsWith('/')) continue;                 // directory entry
            if (path.startsWith('__MACOSX/') || path.split('/').pop().startsWith('._')) continue; // macOS resource forks
            if (/\.(dat|bin|png|jpg|jpeg|pdf|ini)$/i.test(path)) continue; // skip binaries
            if (path.split('/').pop().startsWith('.')) continue; // skip dotfiles
            entries.push({ name: path, text: strFromU8(data) });
          }
        } catch (e) {
          msg && msg(`⚠️ Couldn't read ${f.name} — ${e.message || 'bad zip'}`);
        }
      } else if (/\.(dat|bin|png|jpg|jpeg|pdf|ini)$/i.test(f.name)) {
        continue; // skip obvious binaries in a folder drop
      } else {
        entries.push({ name: f.name, text: await readText(f) });
      }
    }
    if (!entries.length) { msg && msg('⚠️ No readable text files found.'); return; }

    const reportChunks = [];
    let appLog = null, errLog = null;
    const counts = { report: 0, applog: 0, errorlog: 0, unknown: 0 };

    for (const { name, text } of entries) {
      if (!text.trim()) continue;
      const kind = classifyFile(name, text);
      counts[kind] = (counts[kind] || 0) + 1;
      if (kind === 'report') {
        splitReports(text).forEach(c => c.trim() && reportChunks.push(c));
      } else if (kind === 'applog') {
        appLog = appLog ? appLog + '\n' + text : text;
      } else if (kind === 'errorlog') {
        errLog = errLog ? errLog + '\n' + text : text;
      }
    }

    // Serial sanity check across all reports so a mixed-machine folder is caught.
    const serials = new Set();
    reportChunks.forEach(c => { try { const p = parseVPanelReport(c); if (p.serial) serials.add(p.serial); } catch {} });
    if (serials.size > 1) {
      msg && msg(`⚠️ Folder has ${serials.size} different serials (${[...serials].join(', ')}) — expected one machine. Loaded anyway; check before saving.`);
    }

    if (reportChunks.length) setReportTexts(reportChunks);
    if (appLog) setApplogText(appLog);
    // If only an errorlog came (no applog), fall back to it for the overlay —
    // it has codes+timestamps but no position coords, still enough for dots.
    else if (errLog) setApplogText(errLog);

    const serialLabel = serials.size === 1 ? ` · serial ${[...serials][0]}` : serials.size > 1 ? ` · ${serials.size} serials` : '';
    const overlayLabel = appLog ? ' + applog' : errLog ? ' + errorlog' : '';

    if (autoSave && reportChunks.length) {
      // Hands-off path: diagnose straight off the parsed chunks (no wait on
      // state) — runDiagnosis then auto-saves, and each row files under its own
      // serial. The graph shows whichever serial you then Fetch in History.
      msg && msg(`📂 Loaded ${counts.report} report${counts.report !== 1 ? 's' : ''}${overlayLabel}${serialLabel} — diagnosing & saving…`);
      runDiagnosis(reportChunks);
    } else {
      msg && msg(`📂 Loaded ${counts.report} report${counts.report !== 1 ? 's' : ''}${overlayLabel}${serialLabel}. Hit Run Diagnosis.`);
    }
  };

  const addDiceEntry = () => setDiceEntries(d => [...d, emptyDiceEntry('')]);
  const removeDiceEntry = (id) => setDiceEntries(d => d.length > 1 ? d.filter(x => x.id !== id) : d);
  const updateDiceLabel = (id, label) => setDiceEntries(d => d.map(x => x.id === id ? { ...x, label } : x));
  const updateDiceCell = (id, group, i, val) => setDiceEntries(d => d.map(x => {
    if (x.id !== id) return x;
    const arr = [...x[group]]; arr[i] = val;
    return { ...x, [group]: arr };
  }));

  // Reset every piece of per-machine state so the next machine starts clean.
  // Important for correctness, not just tidiness: cross-report checks
  // (Gradient Y sign-flip, magazine/base-tool drift) compare each report
  // against the PREVIOUS one in the batch. Leaving another machine's reports
  // in the boxes would compare across machines and raise false flags.
  const clearAll = () => {
    setReportTexts(['']);
    setDiceEntries([emptyDiceEntry('')]);
    setResults(null);
    setHistory([]);
    setHistorySerial('');
    setHistoryLoaded(false);
    msg && msg('🧹 Cleared — ready for next machine.');
  };

  const runDiagnosis = (explicitTexts) => {
    const source = Array.isArray(explicitTexts) ? explicitTexts : reportTexts;
    const errors = [];
    const pairs = [];
    source.forEach((raw, idx) => {
      if (!raw.trim()) return;
      const chunks = splitReports(raw);
      chunks.forEach((chunk, ci) => {
        try { pairs.push({ raw: chunk, parsed: parseVPanelReport(chunk) }); }
        catch (e) { errors.push({ index: idx, error: chunks.length > 1 ? `(report ${ci + 1} in box ${idx + 1}) ${e.message}` : e.message }); }
      });
    });
    if (!pairs.length) {
      msg && msg('⚠️ No valid reports to parse.');
      setResults({ perReport: [], errors });
      return;
    }
    // Group by serial FIRST, then sort each machine's reports by correction
    // count. Cross-report checks (Gradient Y sign-flip, magazine/base-tool
    // drift) compare each report to the previous one, so the "previous" must
    // always be the SAME machine — otherwise pasting two machines produces
    // false flags from comparing one machine's values against another's.
    const bySerial = new Map();
    for (const p of pairs) {
      const key = p.parsed.serial || '__UNKNOWN__';
      if (!bySerial.has(key)) bySerial.set(key, []);
      bySerial.get(key).push(p);
    }
    const lastDiceEntry = diceEntries[diceEntries.length - 1];
    // DICE applies to the most recent report overall (highest correction count)
    const allSorted = [...pairs].sort((a, b) => (a.parsed.correctionCount ?? -Infinity) - (b.parsed.correctionCount ?? -Infinity));
    const diceTargetRaw = allSorted.length ? allSorted[allSorted.length - 1].raw : null;

    const perReport = [];
    for (const [, group] of bySerial) {
      group.sort((a, b) => (a.parsed.correctionCount ?? Infinity) - (b.parsed.correctionCount ?? Infinity));
      let prevGradientX = null, prevGradientY = null, prevMagOffset = null, prevBaseToolLength = null, prevAGap = null, prevBGap = null, prevOrigin = null,
        prevAAngleOffsetRange = null, prevBAngleOffsetRange = null;
      for (const { raw, parsed: r } of group) {
        const diag = diagnoseReport(r, {
          gradientX: prevGradientX, gradientY: prevGradientY,
          magazineOffset: prevMagOffset, baseToolLength: prevBaseToolLength,
          aGap: prevAGap, bGap: prevBGap, origin: prevOrigin,
          aAngleOffsetRange: prevAAngleOffsetRange, bAngleOffsetRange: prevBAngleOffsetRange,
        });
        const grad = r.rac["SPINDLE GRADIENT"];
        if (grad && typeof grad.X === "number") prevGradientX = grad.X;
        if (grad && typeof grad.Y === "number") prevGradientY = grad.Y;
        const mo = r.atc["MAGAZINE POSITION OFFSET"];
        if (Array.isArray(mo)) prevMagOffset = mo;
        if (typeof r.rac["BASE TOOL LENGTH"] === "number") prevBaseToolLength = r.rac["BASE TOOL LENGTH"];
        const aGapNow = r.rac["A-AXIS"] ? yGap(r.rac["A-AXIS"]) : null;
        if (aGapNow != null) prevAGap = aGapNow;
        const bGapNow = r.rac["B-AXIS"] ? xGap(r.rac["B-AXIS"]) : null;
        if (bGapNow != null) prevBGap = bGapNow;
        const originNow = extractOrigin(r.sections || {}, r.rac);
        if (originNow.some(v => v != null)) prevOrigin = originNow;
        const aRangeNow = currentAngleOffsetRange(r, "A-AXIS");
        if (aRangeNow != null) prevAAngleOffsetRange = aRangeNow;
        const bRangeNow = currentAngleOffsetRange(r, "B-AXIS");
        if (bRangeNow != null) prevBAngleOffsetRange = bRangeNow;
        const diceCheck = raw === diceTargetRaw ? diagnoseDice3B9B(lastDiceEntry) : null;
        perReport.push({ raw, report: r, diagnostics: diag, diceCheck });
      }
    }
    // Warn if the batch spans multiple machines — usually unintended.
    const distinctSerials = [...bySerial.keys()].filter(k => k !== '__UNKNOWN__');
    if (distinctSerials.length > 1) {
      msg && msg(`⚠️ ${distinctSerials.length} different machines in this batch — compared separately.`);
    }
    setResults({ perReport, errors });
    if (errors.length) msg && msg(`⚠️ ${errors.length} report(s) failed to parse — see console/edit raw.`);
    // Auto-save: the serial travels with each report, so saveAll files every
    // row under its own machine regardless of how many serials are in the batch.
    // We pass perReport explicitly because React state won't have updated yet.
    if (autoSave && perReport.length) {
      saveAll(perReport, distinctSerials.length);
    }
    return perReport;
  };

  const saveAll = async (explicitList, serialCount) => {
    const list = Array.isArray(explicitList) ? explicitList : results?.perReport;
    if (!list?.length) return;
    setSaving(true);
    let ok = 0, fail = 0, lastErr = '';
    const savedSerials = new Set();
    for (const { raw, report, diagnostics, diceCheck } of list) {
      try {
        await db.upsert('diagnostic_reports', {
          model: report.model,
          serial: report.serial,
          correction_count: report.correctionCount,
          raw_text: raw,
          parsed: report.sections,
          diagnostics,
          raw_metrics: buildRawMetrics(report),
          dice: diceCheck ? diceEntries : null,
        }, 'serial,correction_count');
        ok++; if (report.serial) savedSerials.add(report.serial);
      } catch (e) { fail++; lastErr = e.message || String(e); }
    }
    setSaving(false);
    if (fail) {
      msg && msg(`⚠️ Saved ${ok}, ${fail} failed — ${lastErr}`);
      console.error('Diagnostic save error:', lastErr);
    } else {
      const nS = savedSerials.size;
      msg && msg(`✅ Saved ${ok} report${ok !== 1 ? 's' : ''}${nS > 1 ? ` across ${nS} serials` : ''}`);
    }
    if (ok) loadSerialList();
  };

  const loadHistory = async (serialArg) => {
    const serial = (typeof serialArg === 'string' ? serialArg : historySerial).trim();
    if (!serial) return;
    setHistoryLoading(true);
    setHistoryLoaded(true);
    try {
      const rows = await db.getWhere('diagnostic_reports', 'serial', serial);
      const sorted = Array.isArray(rows) ? [...rows].sort((a, b) => (a.correction_count ?? 0) - (b.correction_count ?? 0)) : [];
      setHistory(sorted);
    } catch {
      msg && msg('⚠️ History fetch failed.');
      setHistory([]);
    }
    setHistoryLoading(false);
  };

  const loadFromHistory = (row) => {
    setReportTexts(t => {
      const emptyIdx = t.findIndex(x => !x.trim());
      if (emptyIdx !== -1) return t.map((x, i) => i === emptyIdx ? (row.raw_text || '') : x);
      return [...t, row.raw_text || ''];
    });
    msg && msg('📥 Loaded into report boxes — hit Run Diagnosis.');
  };

  return (
    <>
      <div className="panel">
        <div className="ph">
          <div className="pt">🩺 Report Diagnostics</div>
          <div style={{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}}>
            <div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--txd)'}}>paste VPanel reports · DICE cross-check · flagged findings</div>
            <button
              className="btn bd bs"
              title="Clear all reports, DICE entries and results — start a new machine"
              onClick={() => {
                const hasWork = reportTexts.some(t => t.trim()) || results || history.length > 0;
                if (hasWork && !window.confirm('Clear all reports, DICE entries, results and history for this machine?')) return;
                clearAll();
              }}
            >🧹 Clear / New Machine</button>
          </div>
        </div>
        <div style={{padding:14}}>
          {/* Quick error-code reference — for looking up a code a customer reports
              on the phone. Read-only, sits above the report intake. */}
          <ErrorCodeLookup />
          {/* One-drop intake: a whole machine folder (up to 5 reports + applog
              + errorlog). Files are classified by content and routed — reports
              to the boxes below, applog to the error-dot overlay. */}
          <div
            onDragOver={e=>{e.preventDefault();setDragOver(true);}}
            onDragLeave={e=>{e.preventDefault();setDragOver(false);}}
            onDrop={e=>{e.preventDefault();setDragOver(false); const items=e.dataTransfer?.files; if(items&&items.length) ingestFolder(items);}}
            onClick={()=>zipRef.current?.click()}
            style={{
              border:`1.5px dashed ${dragOver?'var(--ac)':'var(--bdr)'}`,
              background:dragOver?'rgba(0,200,255,0.06)':'var(--sur2)',
              borderRadius:8, padding:'18px 16px', marginBottom:16, cursor:'pointer',
              textAlign:'center', transition:'all .15s',
            }}
          >
            <div style={{fontFamily:"'Rajdhani',sans-serif",fontWeight:700,fontSize:15,color:dragOver?'var(--ac)':'var(--txm)',marginBottom:3}}>
              📂 Drop the machine .zip or folder here
            </div>
            <div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10.5,color:'var(--txd)',lineHeight:1.5}}>
              zip / folder with any number of reports (incl. autosave/) + applog + errorlog · auto-sorted · <span onClick={e=>{e.stopPropagation();zipRef.current?.click();}} style={{color:'var(--ac)',textDecoration:'underline',cursor:'pointer'}}>pick a .zip</span> or <span onClick={e=>{e.stopPropagation();folderRef.current?.click();}} style={{color:'var(--ac)',textDecoration:'underline',cursor:'pointer'}}>a folder</span>
            </div>
            <input
              ref={folderRef} type="file" multiple
              webkitdirectory="" directory=""
              style={{display:'none'}}
              onChange={e=>{ if(e.target.files?.length) ingestFolder(e.target.files); e.target.value=''; }}
            />
            <input
              ref={zipRef} type="file" accept=".zip,application/zip"
              style={{display:'none'}}
              onChange={e=>{ if(e.target.files?.length) ingestFolder(e.target.files); e.target.value=''; }}
            />
          </div>
          {reportTexts.map((raw, i) => (
            <div key={i} className="diag-report-card">
              <div className="diag-report-head">
                <div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--txd)',letterSpacing:1,textTransform:'uppercase'}}>Report {i+1}</div>
                {reportTexts.length > 1 && <button className="btn bd bs" onClick={()=>removeReportBox(i)}>🗑</button>}
              </div>
              <textarea
                className="diag-ta"
                placeholder="Paste one raw VPanel report here — or several concatenated (each starting with << SYSTEM REPORT >>), they'll be auto-split on Run Diagnosis."
                value={raw}
                onChange={e => updateReportBox(i, e.target.value)}
              />
            </div>
          ))}
          <div style={{display:'flex',gap:8,marginBottom:16}}>
            <button className="btn bg bs" onClick={addReportBox}>+ Add Another Report</button>
          </div>

          <div style={{borderTop:'1px solid var(--bdr)',paddingTop:16,marginBottom:16}}>
            <div className="detail-label" style={{marginBottom:10}}>DICE Measurement (last run applies to the most recent report by Correction Count)</div>
            {diceEntries.map(entry => (
              <DiceEntryCard
                key={entry.id}
                entry={entry}
                onChangeLabel={(label) => updateDiceLabel(entry.id, label)}
                onChangeCell={(group, i, val) => updateDiceCell(entry.id, group, i, val)}
                onRemove={() => removeDiceEntry(entry.id)}
                removable={diceEntries.length > 1}
              />
            ))}
            <button className="btn bg bs" onClick={addDiceEntry}>+ Add DICE Run</button>
            <div style={{fontSize:10,color:'var(--txd)',marginTop:8,fontFamily:"'IBM Plex Mono',monospace",lineHeight:1.5}}>
              Bottom Width Y 3B/9B pair is the most reliable physical signal for A-axis/Y-axis origin mismatch — flagged when the gap exceeds 0.05mm (not independently validated; adjust based on your own data).
            </div>
          </div>

          <div style={{display:'flex',gap:8,alignItems:'center'}}>
            <button className="btn bp" style={{flex:1}} onClick={runDiagnosis}>▶ Run Diagnosis{autoSave ? ' + Save' : ''}</button>
            {/* Manual Save appears only when auto-save is off, or as a re-save
                fallback if an auto-save failed and results are still in memory. */}
            {!autoSave && results?.perReport?.length > 0 && <button className="btn bimport" onClick={()=>saveAll()} disabled={saving}>{saving ? '⏳ Saving...' : '☁ Save All'}</button>}
            <button
              onClick={toggleAutoSave}
              title={autoSave ? 'Auto-save is ON — each diagnosis saves automatically. Click to switch to manual.' : 'Auto-save is OFF — you save manually. Click to enable auto-save.'}
              style={{
                display:'flex',alignItems:'center',gap:6,padding:'0 12px',height:38,
                background:autoSave?'rgba(34,212,122,0.12)':'var(--sur2)',
                border:`1px solid ${autoSave?'var(--gr)':'var(--bdr)'}`,borderRadius:6,cursor:'pointer',
                fontFamily:"'IBM Plex Mono',monospace",fontSize:10.5,color:autoSave?'var(--gr)':'var(--txd)',whiteSpace:'nowrap',
              }}
            >
              <span style={{width:8,height:8,borderRadius:'50%',background:autoSave?'var(--gr)':'var(--txd)'}}/>
              auto-save {autoSave?'ON':'OFF'}
            </button>
          </div>
        </div>
      </div>

      {results && (
        <div className="panel">
          <div className="ph"><div className="pt">Results</div><div style={{display:'flex',alignItems:'center',gap:10}}><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--txd)'}}>{results.perReport.length} report{results.perReport.length!==1?'s':''} parsed{results.errors.length?`, ${results.errors.length} failed`:''}</div><button className="btn bd bs" onClick={()=>{ if(window.confirm('Clear all reports, DICE entries, results and history for this machine?')) clearAll(); }}>🧹 Clear</button></div></div>
          <div style={{padding:14}}>
            {results.errors.map(e => (
              <div key={e.index} className="diag-flag bad"><div className="diag-flag-title">⚠ Report {e.index+1} failed to parse</div><div className="diag-flag-desc">{e.error}</div></div>
            ))}
            {results.perReport.length === 0 && !results.errors.length && <div className="empty"><div className="ei">📋</div>Paste a report above and run diagnosis.</div>}
            {results.perReport.map((pr, i) => (
              <DiagnosticReportCard
                key={i}
                index={reportTexts.indexOf(pr.raw)}
                raw={pr.raw}
                report={pr.report}
                diagnostics={pr.diagnostics}
                diceCheck={pr.diceCheck}
                onChangeRaw={updateReportBox}
              />
            ))}
          </div>
        </div>
      )}

      <div className="panel">
        <div className="ph"><div className="pt">History</div></div>
        <div style={{padding:14}}>
          <div style={{display:'flex',gap:8,marginBottom:historyLoaded?14:0,flexWrap:'wrap'}}>
            <input className="fi" style={{marginBottom:0,flex:1,minWidth:140}} placeholder="Serial number, e.g. ZDU0527" value={historySerial} onChange={e=>setHistorySerial(e.target.value)} onKeyDown={e=>e.key==='Enter'&&loadHistory()}/>
            {serialList.length > 0 && (
              <select
                className="fsl"
                style={{marginBottom:0,flex:'0 1 170px',minWidth:130}}
                value={serialList.includes(historySerial) ? historySerial : ''}
                onChange={e => { const s = e.target.value; if (s) { setHistorySerial(s); loadHistory(s); } }}
              >
                <option value="">Saved serials ({serialList.length})…</option>
                {serialList.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            )}
            <button className="btn bg" onClick={()=>loadHistory()} disabled={!historySerial.trim()}>Fetch</button>
          </div>
          {!historyLoading && history.length > 0 && (
            <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:14,flexWrap:'wrap'}}>
              <button className="btn bp bs" onClick={()=>applogRef.current?.click()}>{applogText?'✓ Applog loaded — replace':'⬆ Add applog (overlay errors)'}</button>
              {applogText && <button className="btn bs" onClick={()=>setApplogText(null)}>Clear</button>}
              <span style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--txd)'}}>plots each error as a dot on the correction axis</span>
              <input ref={applogRef} type="file" accept=".txt,text/plain" style={{display:'none'}} onChange={e=>{const f=e.target.files?.[0]; if(!f)return; const rd=new FileReader(); rd.onload=()=>setApplogText(String(rd.result)); rd.readAsText(f); e.target.value='';}}/>
            </div>
          )}
          {historyLoading && <Loading/>}
          {!historyLoading && historyLoaded && history.length === 0 && <div className="empty"><div className="ei">📭</div>No saved reports for this serial yet.</div>}
          {!historyLoading && history.length > 0 && <CorrDatesCtx.Provider value={corrDateMap(history)}><TrendCharts history={history} applogText={applogText}/></CorrDatesCtx.Provider>}
          {!historyLoading && history.map(row => {
            const flaggedCount = (row.diagnostics||[]).filter(d=>d.flagged).length + (Array.isArray(row.dice) && row.dice.length ? (diagnoseDice3B9B(row.dice[row.dice.length-1])?.flagged?1:0) : 0);
            return (
              <div key={row.id} className="diag-report-card" style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:10}}>
                <div>
                  <div style={{fontFamily:"'Rajdhani',sans-serif",fontWeight:700,fontSize:13}}>{row.model} · corr {row.correction_count ?? '—'}</div>
                  <div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:flaggedCount?'var(--rd)':'var(--gr)',marginTop:2}}>{flaggedCount ? `⚠ ${flaggedCount} flagged` : '✓ clean'} · saved {row.created_at ? new Date(row.created_at).toLocaleDateString('en-CA') : '—'}</div>
                </div>
                <button className="btn bg bs" onClick={()=>loadFromHistory(row)}>Load →</button>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

// ── Pritidenta Disc Inventory ─────────────────────────────────────────────────
// Editable grid of Priti multidisc stock: shade (columns) × thickness (rows),
// plus loose "extras" rows (Shade guide, ptc RINGS). Each cell upserts to
// Supabase keyed on (shade, thickness). Zero cells flag red, ≤ lowThreshold amber.
const PRITI_SHADES = ['A1','A2','A3','A3.5','B1','B2','B3','C1','C2','OM1','OM2'];
const PRITI_THICKNESSES = ['14mm','16mm','18mm','20mm','25mm','30mm'];
const PRITI_EXTRAS = [
  { shade: 'Shade guide', label: 'Shade guide' },
  { shade: 'ptc RINGS',   label: 'ptc RINGS' },
];
// Seed values transcribed from the 2026-06-29 stock photo. Blank cells = 0.
const PRITI_SEED = {
  '14mm': { A1:5, A2:5, A3:3, 'A3.5':2, B1:5, B2:3, B3:2, C1:2, C2:2, OM1:2, OM2:2 },
  '16mm': { A1:6, A2:6, A3:3, 'A3.5':2, B1:5, B2:3, B3:2, C1:2, C2:2, OM1:2, OM2:2 },
  '18mm': { A1:3, A2:3, A3:2, 'A3.5':1, B1:2, B2:2, B3:1, C1:2, C2:2, OM1:2, OM2:2 },
  '20mm': { A1:3, A2:3, A3:2, 'A3.5':1, B1:2, B2:2, B3:1, C1:2, C2:1, OM1:1, OM2:1 },
  '25mm': { A1:1, A2:1, A3:1, 'A3.5':1, B1:1, B2:1, B3:1, C1:1, C2:0, OM1:0, OM2:0 },
  '30mm': {},
};
const PRITI_EXTRAS_SEED = { 'Shade guide': 10, 'ptc RINGS': 3 };
function cellKey(shade, thickness) { return `${shade}__${thickness}`; }

function Pritidenta({ msg }) {
  const [qty, setQty] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(new Set());
  const [lowThreshold, setLowThreshold] = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await db.get('priti_inventory');
      const map = {};
      if (Array.isArray(rows)) rows.forEach(r => { map[cellKey(r.shade, r.thickness)] = r.qty; });
      setQty(map);
    } catch { msg && msg('⚠️ Could not load inventory.'); }
    setLoading(false);
  }, [msg]);

  useEffect(() => { load(); }, [load]);

  const getQ = (shade, thickness) => {
    const k = cellKey(shade, thickness);
    if (k in qty) return qty[k];
    if (thickness === '-') return PRITI_EXTRAS_SEED[shade] ?? 0;
    return PRITI_SEED[thickness]?.[shade] ?? 0;
  };

  const setCell = (shade, thickness, val) => {
    const k = cellKey(shade, thickness);
    const n = val === '' ? 0 : Math.max(0, parseInt(val, 10) || 0);
    setQty(prev => ({ ...prev, [k]: n }));
    setDirty(prev => new Set(prev).add(k));
  };

  const bump = (shade, thickness, delta) => {
    setCell(shade, thickness, Math.max(0, getQ(shade, thickness) + delta));
  };

  const saveAll = async () => {
    setSaving(true);
    let ok = 0, fail = 0;
    const payload = [];
    PRITI_THICKNESSES.forEach(t => PRITI_SHADES.forEach(s => {
      payload.push({ shade: s, thickness: t, qty: getQ(s, t) });
    }));
    PRITI_EXTRAS.forEach(e => payload.push({ shade: e.shade, thickness: '-', qty: getQ(e.shade, '-') }));
    let err = '';
    try {
      await db.upsert('priti_inventory', payload, 'shade,thickness');
      ok = payload.length;
      setDirty(new Set());
    } catch (e) { fail = payload.length; err = e.message || String(e); }
    setSaving(false);
    msg && msg(fail ? `⚠️ Save failed — ${err}` : `✅ Saved ${ok} cells.`);
  };

  const cellStyle = (q) => {
    if (q === 0) return { background: 'var(--rdd)', color: 'var(--rd)', borderColor: 'rgba(255,77,106,0.3)' };
    if (q <= lowThreshold) return { background: 'var(--amd)', color: 'var(--am)', borderColor: 'rgba(255,176,32,0.3)' };
    return { background: 'var(--sur2)', color: 'var(--tx)', borderColor: 'var(--bdr)' };
  };

  const totalDiscs = PRITI_THICKNESSES.reduce((sum, t) => sum + PRITI_SHADES.reduce((s2, sh) => s2 + getQ(sh, t), 0), 0);
  const emptyCount = PRITI_THICKNESSES.reduce((c, t) => c + PRITI_SHADES.filter(sh => getQ(sh, t) === 0).length, 0);
  const lowCount = PRITI_THICKNESSES.reduce((c, t) => c + PRITI_SHADES.filter(sh => { const q = getQ(sh, t); return q > 0 && q <= lowThreshold; }).length, 0);

  return (
    <>
      <div className="kgrid" style={{gridTemplateColumns:'repeat(3,1fr)'}}>
        <div className="kc bl"><div className="kl">Total Discs</div><div className="kv">{totalDiscs}</div></div>
        <div className="kc am"><div className="kl">Low (≤{lowThreshold})</div><div className="kv">{lowCount}</div></div>
        <div className="kc rd"><div className="kl">Out of Stock</div><div className="kv">{emptyCount}</div></div>
      </div>

      <div className="panel">
        <div className="ph">
          <div className="pt">🦷 Pritidenta Disc Inventory</div>
          <div style={{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}}>
            <label style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--txd)',display:'flex',alignItems:'center',gap:6}}>
              Low ≤
              <input className="fi" style={{marginBottom:0,width:56,padding:'4px 8px',textAlign:'center'}} type="number" min="0" value={lowThreshold} onChange={e=>setLowThreshold(Math.max(0, parseInt(e.target.value,10)||0))}/>
            </label>
            <button className="btn bimport" onClick={saveAll} disabled={saving}>{saving ? '⏳ Saving...' : `☁ Save${dirty.size?` (${dirty.size})`:''}`}</button>
          </div>
        </div>
        {loading ? <Loading/> : (
          <div style={{overflowX:'auto',padding:'4px 0'}}>
            <table style={{borderCollapse:'separate',borderSpacing:4,minWidth:'100%',padding:'8px 12px'}}>
              <thead>
                <tr>
                  <th style={{position:'sticky',left:0,background:'var(--sur)',zIndex:1,textAlign:'left',padding:'6px 10px',fontFamily:"'IBM Plex Mono',monospace",fontSize:9,color:'var(--txd)',letterSpacing:1}}>MM \ SHADE</th>
                  {PRITI_SHADES.map(s => (
                    <th key={s} style={{padding:'6px 4px',fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--ac)',minWidth:52,textAlign:'center'}}>{s}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {PRITI_THICKNESSES.map(t => (
                  <tr key={t}>
                    <td style={{position:'sticky',left:0,background:'var(--sur)',zIndex:1,padding:'4px 10px',fontFamily:"'Rajdhani',sans-serif",fontWeight:700,fontSize:13,color:'var(--txm)'}}>{t}</td>
                    {PRITI_SHADES.map(s => {
                      const q = getQ(s, t);
                      return (
                        <td key={s} style={{padding:0}}>
                          <input
                            className="fi"
                            style={{marginBottom:0,width:52,textAlign:'center',padding:'8px 2px',fontFamily:"'Rajdhani',sans-serif",fontWeight:700,fontSize:15,...cellStyle(q)}}
                            inputMode="numeric"
                            value={q}
                            onChange={e => setCell(s, t, e.target.value.replace(/[^0-9]/g,''))}
                            onFocus={e => e.target.select()}
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="panel">
        <div className="ph"><div className="pt">Extras</div></div>
        <div style={{padding:14,display:'flex',gap:14,flexWrap:'wrap'}}>
          {PRITI_EXTRAS.map(e => {
            const q = getQ(e.shade, '-');
            return (
              <div key={e.shade} style={{background:'var(--sur2)',border:'1px solid var(--bdr)',borderRadius:6,padding:'12px 14px',display:'flex',alignItems:'center',gap:12,minWidth:200}}>
                <div style={{flex:1}}><div style={{fontSize:13,fontWeight:600}}>{e.label}</div><div style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:9,color:'var(--txd)',marginTop:2}}>{e.shade==='ptc RINGS'?'packs':'units'}</div></div>
                <button className="btn bg bs" style={{width:36,height:36}} onClick={()=>bump(e.shade,'-',-1)}>−</button>
                <input className="fi" style={{marginBottom:0,width:60,textAlign:'center',padding:'8px 2px',fontFamily:"'Rajdhani',sans-serif",fontWeight:700,fontSize:16,...cellStyle(q)}} inputMode="numeric" value={q} onChange={ev=>setCell(e.shade,'-',ev.target.value.replace(/[^0-9]/g,''))} onFocus={ev=>ev.target.select()}/>
                <button className="btn bg bs" style={{width:36,height:36}} onClick={()=>bump(e.shade,'-',1)}>+</button>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

// ── Customer Reports ─────────────────────────────────────────────────────────
// Simplified, customer-facing monthly status reports — a scaled-down cousin
// of Fleet/Mill Diagnostics, not a login-gated dashboard. Devon picks a
// customer + month, previews the generated report (charts + plain-language
// summary, built server-side in api/send-customer-report.js from the SAME
// mill_reports data and threshold logic as the rest of the app), then sends
// it by email. Every send gets logged to `customer_reports` so past reports
// stay browsable here — nothing about this depends on the customer visiting
// any link at all.
function CustomerReports({ msg }) {
  const [customers, setCustomers] = useState([]);
  const [archive, setArchive] = useState([]);
  const [loading, setLoading] = useState(true);
  const [customerId, setCustomerId] = useState('');
  const [month, setMonth] = useState(() => {
    // Default to LAST month — "this month" isn't over yet, and a report
    // covering a still-in-progress month would look incomplete.
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [previewHtml, setPreviewHtml] = useState('');
  const [previewMeta, setPreviewMeta] = useState(null);
  const [busy, setBusy] = useState(false);
  const [viewArchived, setViewArchived] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [c, a] = await Promise.all([db.get('customers'), db.get('customer_reports')]);
      setCustomers(Array.isArray(c) ? c : []);
      setArchive(Array.isArray(a) ? [...a].sort((x, y) => new Date(y.sent_at) - new Date(x.sent_at)) : []);
    } catch (e) {
      msg && msg('Failed to load: ' + e.message, 'bad');
    } finally {
      setLoading(false);
    }
  }, [msg]);
  useEffect(() => { load(); }, [load]);

  const callApi = async (mode) => {
    // customers.id is a uuid in this database (see fleet_alerts.sql's notes
    // on the same column) -- Number(uuidString) is NaN, and JSON.stringify
    // silently turns NaN into null, so this was sending customerId: null on
    // every single request no matter what was selected. That's why Preview
    // and Send always 400'd with "customerId and month are required" --
    // the server was right, it just never actually received one. Pass the
    // uuid straight through as a string instead of coercing it.
    const r = await fetch('/api/send-customer-report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken()}` },
      body: JSON.stringify({ customerId, month, mode }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || `${mode} failed`);
    return data;
  };

  const runPreview = async () => {
    if (!customerId) { msg && msg('⚠️ Pick a customer first', 'bad'); return; }
    setBusy(true);
    setPreviewHtml('');
    try {
      const data = await callApi('preview');
      setPreviewHtml(data.html);
      setPreviewMeta(data);
    } catch (e) {
      msg && msg('⚠️ ' + e.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const runSend = async () => {
    if (!customerId) return;
    const cust = customers.find(c => c.id === customerId);
    if (!window.confirm(`Send this report to ${cust?.email || 'this customer'}?`)) return;
    setBusy(true);
    try {
      const data = await callApi('send');
      msg && msg(`✅ Sent to ${data.sentTo}`);
      setPreviewHtml('');
      setPreviewMeta(null);
      load();
    } catch (e) {
      msg && msg('⚠️ ' + e.message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="pt">📧 Customer Reports</div>
      <div style={{ background: 'var(--sur2)', border: '1px solid var(--bdr)', borderRadius: 6, padding: '12px 14px', marginBottom: 16 }}>
        <div className="cl" style={{ marginBottom: 8 }}>Generate a monthly status report</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <select className="fsl" style={{ minWidth: 200, margin: 0 }} value={customerId} onChange={e => { setCustomerId(e.target.value); setPreviewHtml(''); setPreviewMeta(null); }}>
            <option value="">Select customer…</option>
            {[...customers].sort((a, b) => (a.company || '').localeCompare(b.company || '')).map(c => <option key={c.id} value={c.id}>{c.company}</option>)}
          </select>
          <input type="month" className="fi" style={{ margin: 0, maxWidth: 160 }} value={month} onChange={e => { setMonth(e.target.value); setPreviewHtml(''); setPreviewMeta(null); }} />
          <button className="btn bs" disabled={busy || !customerId} onClick={runPreview}>{busy ? '⏳' : '👁 Preview'}</button>
          <button className="btn bp bs" disabled={busy || !customerId || !previewHtml} onClick={runSend}>{busy ? '⏳' : '📤 Send to Customer'}</button>
        </div>
        {previewMeta && (
          <div style={{ fontSize: 10, color: 'var(--txd)', fontFamily: "'IBM Plex Mono',monospace", marginTop: 6 }}>
            {previewMeta.machineCount} machine(s) for {previewMeta.customer} — review before sending.
          </div>
        )}
      </div>

      {previewHtml && (
        <div style={{ background: '#fff', borderRadius: 8, padding: 16, marginBottom: 20, overflow: 'auto' }}>
          <div dangerouslySetInnerHTML={{ __html: previewHtml }} />
        </div>
      )}

      <div className="cl" style={{ margin: '20px 0 10px' }}>SENT HISTORY</div>
      {loading && <div className="diag-meta">loading…</div>}
      {!loading && archive.length === 0 && <div className="diag-meta">No reports sent yet.</div>}
      {archive.map(a => {
        const cust = customers.find(c => c.id === a.customer_id);
        const open = viewArchived?.id === a.id;
        return (
          <div key={a.id} className="diag-report-card">
            <div className="diag-report-head" style={{ cursor: 'pointer' }} onClick={() => setViewArchived(open ? null : a)}>
              <div>
                <div style={{ fontFamily: "'Rajdhani',sans-serif", fontWeight: 700, fontSize: 14 }}>{cust?.company || `Customer #${a.customer_id}`}</div>
                <div className="diag-meta">{(a.report_month || '').slice(0, 7)} · sent to {a.sent_to || '—'} · {(a.sent_at || '').slice(0, 10)}</div>
              </div>
              <span style={{ fontSize: 11, color: a.status === 'sent' ? 'var(--gr)' : 'var(--rd)' }}>{a.status}</span>
            </div>
            {open && (
              <div style={{ background: '#fff', borderRadius: 8, padding: 16, marginTop: 10 }}>
                <div dangerouslySetInnerHTML={{ __html: a.html_body }} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ── App ───────────────────────────────────────────────────────────────────────
export default function App(){
  // ?fleet=SERIAL (from a phone alert) opens Fleet on that machine (2026-11-20)
  const [page,setPage]=useState(()=>{ try { return new URLSearchParams(window.location.search).get('fleet') ? 'Fleet' : 'Dashboard'; } catch { return 'Dashboard'; } });
  const [jobs,setJobs]=useState([]);
  const [customers,setCustomers]=useState([]);
  const [technicians,setTechnicians]=useState([]);
  const [files,setFiles]=useState([]);
  const [calNotes,setCalNotes]=useState({});
  const [loading,setLoading]=useState({jobs:true,customers:true,technicians:true});
  const [fileUploading,setFileUploading]=useState(false);
  const [toast,setToast]=useState(null);
  const [jobForm,setJobForm]=useState(null);
  const [showJobForm,setShowJobForm]=useState(false);
  const [showImport,setShowImport]=useState(false);
  const [showVoiceLog,setShowVoiceLog]=useState(false);

  // Error toasts ('bad') often carry a real Postgrest/DB error message, not
  // just a short status word — give those more time on screen (and the CSS
  // above now wraps + caps width instead of clipping a long line off-screen)
  // so a save failure is actually readable instead of flashing by unseen.
  const msg=useCallback((m,kind)=>{setToast({text:m,kind});setTimeout(()=>setToast(null),kind==='bad'?6000:2500);},[]);

  const load=useCallback(async()=>{
    try{ const [j,c,t,f]=await Promise.all([db.get('jobs'),db.get('customers'),db.get('technicians'),db.get('ref_files')]); setJobs(j||[]);setCustomers(c||[]);setTechnicians(t||[]);setFiles(f||[]); }catch{msg('⚠️ Could not connect.');}
    setLoading({jobs:false,customers:false,technicians:false});
  },[msg]);

  const loadCalNotes=useCallback(async()=>{ try{ const notes=await db.get('calendar_notes'); if(Array.isArray(notes)){const map={};notes.forEach(n=>{map[n.date]=n;});setCalNotes(map);} }catch{} },[]);

  useEffect(()=>{load();loadCalNotes();},[load,loadCalNotes]);

  const saveCalNote=useCallback(async(dateStr,text)=>{ try{ const existing=calNotes[dateStr]; if(existing?.id){ await db.update('calendar_notes',existing.id,{note_text:text}); setCalNotes(prev=>({...prev,[dateStr]:{...existing,note_text:text}})); }else{ const r=await db.insert('calendar_notes',{date:dateStr,note_text:text}); const rec=Array.isArray(r)?r[0]:r; if(rec?.id) setCalNotes(prev=>({...prev,[dateStr]:rec})); } }catch{msg('⚠️ Note save failed.');} },[calNotes,msg]);

  const addJob=async(f)=>{try{const r=await db.insert('jobs',{job_id:f.job_id,customer:f.customer,equipment:f.equipment,technician:f.technician,status:f.status,priority:f.priority,date:f.date,amount:f.amount,invoice_status:f.invoice_status,notes:f.notes,followup:f.followup||false,followup_date:f.followup_date||null,followup_note:f.followup_note||null});setJobs(p=>[...p,...(Array.isArray(r)?r:[r])]);msg('✅ Job saved!');}catch{msg('⚠️ Save failed.');}};
  const editJob=async(f)=>{try{await db.update('jobs',f.id,{job_id:f.job_id,customer:f.customer,equipment:f.equipment,technician:f.technician,status:f.status,priority:f.priority,date:f.date,amount:f.amount,invoice_status:f.invoice_status,notes:f.notes,followup:f.followup||false,followup_date:f.followup_date||null,followup_note:f.followup_note||null});setJobs(p=>p.map(x=>x.id===f.id?{...x,...f}:x));msg('✅ Updated!');}catch{msg('⚠️ Update failed.');}};
  const delJob=async(id)=>{if(!window.confirm('Delete this job?'))return;try{await db.delete('jobs',id);setJobs(p=>p.filter(x=>x.id!==id));msg('🗑 Deleted.');}catch{msg('⚠️ Delete failed.');}};

  const addCust=async(f)=>{try{const r=await db.insert('customers',{company:f.company,contact:f.contact,phone:f.phone,email:f.email,address:f.address,notes:f.notes});setCustomers(p=>[...p,...(Array.isArray(r)?r:[r])]);msg('✅ Customer saved!');}catch{msg('⚠️ Save failed.');}};
  const editCust=async(f)=>{try{await db.update('customers',f.id,{company:f.company,contact:f.contact,phone:f.phone,email:f.email,address:f.address,notes:f.notes});setCustomers(p=>p.map(x=>x.id===f.id?{...x,...f}:x));msg('✅ Updated!');}catch{msg('⚠️ Update failed.');}};
  const delCust=async(id)=>{if(!window.confirm('Delete?'))return;try{await db.delete('customers',id);setCustomers(p=>p.filter(x=>x.id!==id));msg('🗑 Deleted.');}catch{msg('⚠️ Delete failed.');}};

  const addTech=async(f)=>{try{const r=await db.insert('technicians',{name:f.name,initials:f.initials,email:f.email,phone:f.phone,status:f.status,current_job:f.current_job});setTechnicians(p=>[...p,...(Array.isArray(r)?r:[r])]);msg('✅ Saved!');}catch{msg('⚠️ Save failed.');}};
  const editTech=async(f)=>{try{await db.update('technicians',f.id,{name:f.name,initials:f.initials,email:f.email,phone:f.phone,status:f.status,current_job:f.current_job});setTechnicians(p=>p.map(x=>x.id===f.id?{...x,...f}:x));msg('✅ Updated!');}catch{msg('⚠️ Update failed.');}};
  const delTech=async(id)=>{if(!window.confirm('Delete?'))return;try{await db.delete('technicians',id);setTechnicians(p=>p.filter(x=>x.id!==id));msg('🗑 Deleted.');}catch{msg('⚠️ Delete failed.');}};

  const handleImport=async(toImport,setProgress)=>{ let count=0;const newJobs=[]; for(const job of toImport){ try{ const jobId='PDF-'+Date.now().toString().slice(-5)+'-'+Math.floor(Math.random()*100); const r=await db.insert('jobs',{job_id:jobId,customer:job.customer,equipment:job.equipment,technician:'',status:job.status||'Complete',priority:'Normal',date:job.date,amount:null,invoice_status:'Not Invoiced',notes:job.notes,followup:false,followup_date:null,followup_note:null}); if(Array.isArray(r))newJobs.push(...r);else if(r?.id)newJobs.push(r); count++;setProgress(count);await new Promise(res=>setTimeout(res,80)); }catch{} } setJobs(p=>[...p,...newJobs]);msg(`✅ Imported ${count} jobs!`); };

  const uploadFiles=async(fileList)=>{ setFileUploading(true); try{ for(const file of fileList){ const {url,name,size,path}=await storage.uploadFile(file); const r=await db.insert('ref_files',{name,url,size,storage_path:path}); const rec=Array.isArray(r)?r[0]:r; if(rec?.id) setFiles(p=>[...p,rec]); } msg(`✅ ${fileList.length} file${fileList.length>1?'s':''} uploaded!`); }catch{msg('⚠️ Upload failed.');} setFileUploading(false); };
  const deleteFile=async(f)=>{ if(!window.confirm(`Delete "${f.name}"?`))return; try{ if(f.storage_path)await storage.deleteFile(f.storage_path); await db.delete('ref_files',f.id); setFiles(p=>p.filter(x=>x.id!==f.id));msg('🗑 Deleted.'); }catch{msg('⚠️ Delete failed.');} };

  const followupCount=jobs.filter(j=>j.followup&&j.status!=='Complete'&&!isArchived(j)).length;
  const overdueFollowupCount=jobs.filter(j=>j.followup&&j.status!=='Complete'&&!isArchived(j)&&isFollowupOverdue(j)).length;
  const activeCount=jobs.filter(j=>['In Progress','Dispatched'].includes(j.status)).length;
  const archiveCount=jobs.filter(isArchived).length;

  const openMobileJobEdit=(j)=>{setJobForm(j);setShowJobForm(true);};
  const openMobileJobNew=()=>{setJobForm(null);setShowJobForm(true);};
  const saveMobileJob=(f)=>{jobForm?.id?editJob({...f}):addJob({...f});setShowJobForm(false);setJobForm(null);};

  const handleVoiceJobCreated = useCallback(() => {
    setTimeout(() => load(), 1500);
    msg('🎙 Voice log processed!');
  }, [load, msg]);

  const bnavItems = [
    { page:'Dashboard', icon:'▣', label:'Home' },
    { page:'Jobs',      icon:'◈', label:'Jobs', badge: activeCount },
    { page:'Follow-ups',icon:'📞',label:'Follow', badge: followupCount, badgeColor: overdueFollowupCount?'var(--rd)':'var(--am)' },
    { page:'Schedule',  icon:'◎', label:'Schedule' },
    { page:'Diagnostics', icon:'🩺', label:'Diag' },
    { page:'Fleet', icon:'🛠', label:'Fleet' },
    { page:'CustomerReports', icon:'📧', label:'Reports' },
  ];

  return(<>
    <style>{styles}</style>
    <div className="app">
      <div className="topbar">
        <div><div className="logo">⊞ AXISCRM</div><div className="logo-sub">CAD·CAM FIELD OPS</div></div>
        <div className="topbar-spacer"/>
        {overdueFollowupCount > 0 && (
          <div onClick={()=>setPage('Follow-ups')} className="topbar-overdue" style={{display:'flex',alignItems:'center',gap:6,padding:'5px 10px',background:'var(--rdd)',border:'1px solid rgba(255,77,106,0.3)',borderRadius:4,cursor:'pointer',fontFamily:"'IBM Plex Mono',monospace",fontSize:10,color:'var(--rd)',whiteSpace:'nowrap'}}>
            ⚠ {overdueFollowupCount} overdue
          </div>
        )}
        <AccountButton/>
        <button className="theme-toggle" onClick={toggleTheme} title="Light / dark">{THEME==='dark'?'☀️':'🌙'}</button>
        <button
          onClick={()=>setShowVoiceLog(true)}
          title="Voice Log"
          style={{background:'none',border:'1px solid rgba(0,200,255,0.3)',borderRadius:6,color:'var(--ac)',fontSize:18,width:38,height:36,display:'flex',alignItems:'center',justifyContent:'center',cursor:'pointer',transition:'all .15s',flexShrink:0,WebkitTapHighlightColor:'transparent'}}
          onMouseEnter={e=>{e.currentTarget.style.background='rgba(0,200,255,0.12)';e.currentTarget.style.borderColor='var(--ac)';}}
          onMouseLeave={e=>{e.currentTarget.style.background='none';e.currentTarget.style.borderColor='rgba(0,200,255,0.3)';}}
        >🎙</button>
        <button className="btn bimport desktop-only" onClick={()=>setShowImport(true)} style={{fontSize:11}}>⬇ Import PDF</button>
        {page==='Jobs'&&<button className="btn bp desktop-only" onClick={openMobileJobNew}>+ New Job</button>}
      </div>

      <div className="body">
        <div className="sidebar">
          <div className="nl">Operations</div>
          <div className={"ni "+(page==='Dashboard'?'active':'')} onClick={()=>setPage('Dashboard')}>▣ Dashboard</div>
          <div className={"ni "+(page==='Jobs'?'active':'')} onClick={()=>setPage('Jobs')}>◈ Jobs</div>
          <div className={"ni "+(page==='Follow-ups'?'active':'')} onClick={()=>setPage('Follow-ups')} style={{position:'relative'}}>📞 Follow-ups{followupCount>0&&<span style={{marginLeft:'auto',fontFamily:"'IBM Plex Mono',monospace",fontSize:9,background:overdueFollowupCount?'var(--rdd)':'var(--sur2)',border:`1px solid ${overdueFollowupCount?'rgba(255,77,106,0.3)':'var(--bdr)'}`,padding:'1px 6px',borderRadius:3,color:overdueFollowupCount?'var(--rd)':'var(--txd)'}}>{followupCount}</span>}</div>
          <div className={"ni "+(page==='Schedule'?'active':'')} onClick={()=>setPage('Schedule')}>◎ Schedule</div>
          <div className="nl">Resources</div>
          <div className={"ni "+(page==='Customers'?'active':'')} onClick={()=>setPage('Customers')}>◻ Customers</div>
          <div className={"ni "+(page==='Technicians'?'active':'')} onClick={()=>setPage('Technicians')}>◑ Technicians</div>
          <div className={"ni "+(page==='Files'?'active':'')} onClick={()=>setPage('Files')}>◫ Files</div>
          <div className="nl">Diagnostics</div>
          <div className={"ni "+(page==='Diagnostics'?'active':'')} onClick={()=>setPage('Diagnostics')} style={{color:page==='Diagnostics'?undefined:'var(--ac)'}}>🩺 Mill Diagnostics</div>
          <div className={"ni "+(page==='Fleet'?'active':'')} onClick={()=>setPage('Fleet')} style={{color:page==='Fleet'?undefined:'var(--ac)'}}>🛠 Fleet</div>
          <div className={"ni "+(page==='CustomerReports'?'active':'')} onClick={()=>setPage('CustomerReports')} style={{color:page==='CustomerReports'?undefined:'var(--ac)'}}>📧 Customer Reports</div>
          <div className="nl">Inventory</div>
          <div className={"ni "+(page==='Pritidenta'?'active':'')} onClick={()=>setPage('Pritidenta')}>🦷 Pritidenta</div>
          <div className="nl">History</div>
          <div className={"ni "+(page==='Archive'?'active':'')} onClick={()=>setPage('Archive')}>◧ Archive{archiveCount>0&&<span style={{marginLeft:'auto',fontFamily:"'IBM Plex Mono',monospace",fontSize:9,background:'var(--sur2)',border:'1px solid var(--bdr)',padding:'1px 6px',borderRadius:3,color:'var(--txd)'}}>{archiveCount}</span>}</div>
          <div className="ni" onClick={()=>setShowVoiceLog(true)} style={{color:'var(--ac)',borderLeft:'2px solid rgba(0,200,255,0.3)',marginTop:8}}>🎙 Voice Log</div>
          <div className="sf"><div className="up"><div className="ua">AD</div><div><div style={{fontSize:12,fontWeight:500}}>Admin</div><div style={{fontSize:10,color:'var(--txd)',fontFamily:"'IBM Plex Mono',monospace"}}>DISPATCH MGR</div></div></div></div>
        </div>

        <div className="main">
          {page==='Dashboard'&&<><Dashboard jobs={jobs.filter(j=>!isArchived(j))} onEditJob={openMobileJobEdit} calNotes={calNotes} onSaveNote={saveCalNote}/><MobileDashboard jobs={jobs.filter(j=>!isArchived(j))} onEditJob={openMobileJobEdit} onDeleteJob={delJob} onNewJob={openMobileJobNew}/></>}
          {page==='Jobs'&&<Jobs jobs={jobs.filter(j=>!isArchived(j))} customers={customers} technicians={technicians} loading={loading.jobs} onAdd={addJob} onEdit={editJob} onDelete={delJob}/>}
          {page==='Follow-ups'&&<Followups jobs={jobs} onEdit={editJob} loading={loading.jobs}/>}
          {page==='Schedule'&&<Schedule jobs={jobs.filter(j=>!isArchived(j))} calNotes={calNotes} onSaveNote={saveCalNote}/>}
          {page==='Customers'&&<Customers customers={customers} jobs={jobs} loading={loading.customers} onAdd={addCust} onEdit={editCust} onDelete={delCust}/>}
          {page==='Technicians'&&<Technicians technicians={technicians} loading={loading.technicians} onAdd={addTech} onEdit={editTech} onDelete={delTech}/>}
          {page==='Files'&&<Files files={files} onUpload={uploadFiles} onDelete={deleteFile} uploading={fileUploading} msg={msg}/>}
          {page==='Diagnostics'&&<Diagnostics msg={msg}/>}
           {page==='Fleet'&&<Fleet msg={msg}/>}
          {page==='CustomerReports'&&<CustomerReports msg={msg}/>}
          {page==='Pritidenta'&&<Pritidenta msg={msg}/>}
          {page==='Archive'&&<Archive jobs={jobs} onEdit={editJob} onDelete={delJob} loading={loading.jobs}/>}
        </div>
      </div>

      <nav className="bnav">
        <div className="bnav-inner">
          {bnavItems.map(item=>(
            <div key={item.page} className={"bnav-item "+(page===item.page?'active':'')} onClick={()=>setPage(item.page)}>
              <div className="bnav-icon">{item.icon}</div>
              {item.badge>0&&<span className="bnav-badge" style={item.badgeColor?{background:item.badgeColor}:{}}>{item.badge}</span>}
              <div className="bnav-label">{item.label}</div>
            </div>
          ))}
          <div className="bnav-item" onClick={()=>setShowVoiceLog(true)}>
            <div className="bnav-icon" style={{filter:'drop-shadow(0 0 4px rgba(0,200,255,0.5))'}}>🎙</div>
            <div className="bnav-label" style={{color:'var(--ac)'}}>Voice</div>
          </div>
        </div>
      </nav>

      {showJobForm&&<JobFormModal job={jobForm} customers={customers} technicians={technicians} onSave={saveMobileJob} onClose={()=>{setShowJobForm(false);setJobForm(null);}}/>}
      {showImport&&<ImportModal onClose={()=>setShowImport(false)} onImport={handleImport} existingJobs={jobs}/>}

      {showVoiceLog&&<VoiceLog onClose={()=>setShowVoiceLog(false)} onJobCreated={handleVoiceJobCreated}/>}

      <Toast toast={toast}/>
    </div>
  </>);
}
