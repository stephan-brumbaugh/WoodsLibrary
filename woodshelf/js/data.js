// Loads the catalogue: live from the Google Sheet (JSONP through the Visualization API, so no CORS
// setup is needed), falling back to the snapshot in data/catalogue.json.
import { CONFIG } from './config.js';
import { estimateSkill, topicKind } from './skill.js';

const ID_RE = /\/d\/([A-Za-z0-9_-]{10,})|[?&]id=([A-Za-z0-9_-]{10,})/;
export const driveId = url => { const m = ID_RE.exec(String(url || '')); return m ? (m[1] || m[2]) : ''; };
const SKILL_COLS = ['skill level', 'skill', 'complexity', 'difficulty'];

let gvSeq = 0;
/** One tab of the Sheet as an array of {header: value} objects. */
function gviz(tab) {
  return new Promise((resolve, reject) => {
    const cb = `__gv${Date.now()}_${gvSeq++}`;
    const s = document.createElement('script');
    const timer = setTimeout(() => { cleanup(); reject(new Error(`Timed out reading the "${tab}" tab`)); }, CONFIG.liveTimeoutMs);
    function cleanup() { clearTimeout(timer); delete window[cb]; s.remove(); }
    window[cb] = res => {
      cleanup();
      if (!res || res.status === 'error') return reject(new Error((res?.errors || []).map(e => e.detailed_message || e.message).join('; ') || 'Sheet error'));
      const heads = res.table.cols.map(c => String(c.label || '').trim().toLowerCase());
      const rows = [];
      for (const r of res.table.rows) {
        const o = {};
        let any = false;
        r.c.forEach((cell, i) => {
          if (!heads[i] || !cell) return;
          const v = cell.v ?? cell.f;
          if (v !== null && v !== undefined && v !== '') { o[heads[i]] = v; any = true; }
        });
        if (any) rows.push(o);
      }
      resolve(rows);
    };
    const range = `A${CONFIG.headerRow}:Z`;
    s.src = `https://docs.google.com/spreadsheets/d/${CONFIG.spreadsheetId}/gviz/tq?sheet=${encodeURIComponent(tab)}&range=${range}&headers=1&tqx=responseHandler:${cb}`;
    s.onerror = () => { cleanup(); reject(new Error(`Could not load the "${tab}" tab (is the Sheet shared "Anyone with the link"?)`)); };
    document.head.append(s);
  });
}

const pick = (o, ...names) => { for (const n of names) if (o[n] !== undefined && o[n] !== '') return o[n]; return null; };
const num = v => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : String(v); };

async function loadLive() {
  const [fr, tr] = await Promise.all([gviz(CONFIG.filesTab), gviz(CONFIG.topicsTab)]);
  const files = [];
  for (const r of fr) {
    const name = pick(r, 'file');
    const id = String(pick(r, 'drive file id') || '').trim() || driveId(pick(r, 'file link'));
    if (!name || !id) continue;
    files.push({ id, name: String(name), folder: String(pick(r, 'folder') || ''), type: String(pick(r, 'type') || ''),
      pages: num(pick(r, 'pdf pages')), contentsPages: String(pick(r, 'contents pdf pages') || ''), status: String(pick(r, 'catalogue status') || ''),
      url: String(pick(r, 'file link') || ''), modified: String(pick(r, 'modified (utc)') || ''), skill: String(pick(r, ...SKILL_COLS) || '') });
  }
  const topics = [];
  for (const r of tr) {
    const t = pick(r, 'topic / project');
    const id = driveId(pick(r, 'file link'));
    if (!t || !id) continue;
    topics.push([id, String(t), num(pick(r, 'printed page')), num(pick(r, 'pdf page')), num(pick(r, 'contents pdf page')), String(pick(r, 'source') || ''), String(pick(r, ...SKILL_COLS) || '')]);
  }
  if (!files.length) throw new Error('The Files tab came back empty');
  return { files, topics };
}

async function loadSnapshot() {
  const r = await fetch('data/catalogue.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error(`data/catalogue.json: HTTP ${r.status}`);
  return r.json();
}

/* ───────── Titles, series and spine looks derived from the filename ───────── */
const PALETTE = ['#5a2a22', '#2f4a3a', '#22324a', '#6b4a1e', '#3d2b4f', '#7a3b1d', '#1f4f4f', '#4a3a2a', '#6e2b3a', '#334155', '#5b5a2a', '#2a3f5f', '#8a5a2b', '#3b3b3b'];
const PALE = ['#e9dfc8', '#d9cbb0', '#cfd8d3', '#e6d3c0'];
function hash(s) { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }

function kindOf(folder) {
  const f = folder.toLowerCase();
  if (f.includes('/manuals')) return 'manual';
  if (f.includes('/posters')) return 'poster';
  if (f.includes('/magazines')) return 'magazine';
  if (f.includes('purchased plans')) return 'plan';
  if (f.includes('cnc')) return 'cnc';
  if (f.includes('books') || f.includes('textbooks')) return 'book';
  return 'other';
}

export function describe(file) {
  let base = file.name.replace(/\.(pdf|epub|mobi|zip|docx?|jpg|png|svg|dxf|ai|stl|crv)$/i, '');
  const kind = kindOf(file.folder);
  let title = base, author = '', series = '', issue = '', sort = base.toLowerCase();
  let m;
  if ((m = /^Fine Woodworking\s+0*(\d+)$/i.exec(base))) { series = 'Fine Woodworking'; issue = `#${m[1]}`; title = `Fine Woodworking ${issue}`; sort = `fww ${m[1].padStart(4, '0')}`; }
  else if ((m = /^Popular Woodworking\s+(\d{4})-(\d{2})\s+No\.?\s*(\d+)/i.exec(base))) {
    series = 'Popular Woodworking'; issue = `No. ${m[3]}`;
    const month = new Date(Number(m[1]), Number(m[2]) - 1, 1).toLocaleString('en-US', { month: 'short' });
    title = `Popular Woodworking ${issue} · ${month} ${m[1]}`; sort = `pw ${m[1]}-${m[2]}`;
  } else if (kind === 'magazine') {
    title = base.replace(/[._,]+/g, ' ').replace(/\bTrue\s?PDF\b|\bFRENCH\b|\bHQ\b/gi, '').replace(/\s{2,}/g, ' ').trim();
    const sm = /^(.*?)[\s(–-]*\b((?:January|February|March|April|May|June|July|August|September|October|November|December|Spring|Summer|Fall|Autumn|Winter|Issue|No|Vol|\d{1,4})\b.*)$/i.exec(title);
    if (sm && sm[1]) { series = sm[1].replace(/[\s(–-]+$/, '').trim(); issue = sm[2].replace(/[()]/g, '').replace(/\s{2,}/g, ' ').trim(); }
  } else if (kind === 'book') {
    const parts = base.split(/\s+-\s+/);
    const last = parts.length > 1 ? parts[parts.length - 1].trim() : '';
    const nameLike = /^by\s/i.test(last) || (last.split(/\s+/).length <= 4 && !/\d|,|&|\band\b|\b(construction|projects?|guide|furniture|woodworking|plans?|press|editors?)\b/i.test(last));
    if (last && nameLike) { parts.pop(); author = last.replace(/^by\s+/i, '').trim(); }
    title = parts.join(' – ');
    title = title.replace(/[_]+/g, ' ');
  } else if (kind === 'poster' && (m = /^CWHI_([A-Za-z]{3})([A-Za-z]{3})(\d{2})_(.+)$/i.exec(base))) {
    // Canadian Woodworking & Home Improvement posters, e.g. CWHI_OctNov17_drill-bit-poster
    title = m[4].replace(/[_-]+/g, ' ').replace(/\bposter\b/i, '').replace(/routerbits/i, 'router bits').replace(/\s{2,}/g, ' ').trim();
    title = title.charAt(0).toUpperCase() + title.slice(1);
    author = `Canadian Woodworking, ${m[1]}/${m[2]} 20${m[3]}`;
  } else if (kind === 'manual') {
    title = base.replace(/[_]+/g, ' ').replace(/Chordless/g, 'Cordless').replace(/\s{2,}/g, ' ').trim();
  } else {
    title = base.replace(/[_]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\s{2,}/g, ' ').trim();
  }
  const h = hash(series || file.name);
  let color = PALETTE[h % PALETTE.length], text = '#f1e7d2', style = ['hard', 'paper', 'plain'][h % 3];
  if (series === 'Fine Woodworking') { color = '#efe8da'; text = '#3b2a1a'; style = 'paper'; }
  else if (series === 'Popular Woodworking') { color = '#9c2f1f'; text = '#f6ead6'; style = 'paper'; }
  else if (kind === 'magazine') style = 'paper';
  else if (kind === 'manual') { color = ['#f2c230', '#e8e2d4', '#1f1f1f', '#b8322a', '#2f5d8a'][h % 5]; text = color === '#f2c230' || color === '#e8e2d4' ? '#1d1a14' : '#f4efe6'; style = 'plain'; }
  else if (kind === 'poster') { color = '#f4efe6'; text = '#2b2118'; style = 'plain'; }
  else if (kind === 'plan') { color = h % 2 ? '#24476b' : '#2d5a7b'; text = '#e8f0f7'; style = 'plain'; }
  else if (kind === 'cnc') { color = PALE[h % PALE.length]; text = '#2b2118'; style = 'plain'; }
  const pages = typeof file.pages === 'number' ? file.pages : 0;
  const w = kind === 'magazine' ? Math.min(30, Math.max(13, 9 + pages * 0.06)) : kind === 'book' ? Math.min(64, Math.max(22, 14 + pages * 0.075)) : Math.min(30, Math.max(14, 12 + pages * 0.25));
  const hr = kind === 'magazine' ? (series === 'Fine Woodworking' ? 0.86 : 0.82) : kind === 'book' ? 0.78 + (h % 17) / 100 : 0.74;
  return { title, author, series, issue, kind, sort, spine: { w, h: hr, color, text, style, v: h % 4 } };
}

/* ───────── Build the in-memory catalogue ───────── */
export async function loadCatalogue() {
  let raw, source, warning = '';
  const wantLive = CONFIG.dataMode === 'live' && !new URLSearchParams(location.search).has('snapshot');
  let snapshot = null;
  const snapP = loadSnapshot().catch(e => { console.warn(e); return null; });
  const coversP = loadLocalCovers();
  if (wantLive) {
    try { raw = await loadLive(); source = 'live'; }
    catch (e) { warning = `Live catalogue unavailable (${e.message}). Showing the saved snapshot.`; console.warn(e); }
  }
  snapshot = await snapP;
  await coversP;
  if (!raw) {
    if (!snapshot) throw new Error(`${warning ? warning + ' ' : ''}The snapshot could not be loaded either.`);
    raw = snapshot; source = 'snapshot';
  }
  const contents = snapshot?.contents || {};

  const files = new Map();
  for (const f of raw.files) {
    if (CONFIG.hiddenTypes.includes(f.type)) continue;
    const d = describe(f);
    files.set(f.id, { ...f, ...d, entries: [], contents: contents[f.id] || [] });
  }
  const entries = [];
  for (const [fid, topic, printed, pdf, contentsPdf, src, skill] of raw.topics) {
    const file = files.get(fid);
    if (!file) continue;
    const e = { i: entries.length, file, topic, printed, pdf, contentsPdf, source: src, kind: topicKind(topic, src, file) };
    const s = skill || file.skill ? { level: normLevel(skill || file.skill), estimated: false } : estimateSkill(topic, file, e.kind);
    e.skill = s.level; e.skillEstimated = s.estimated;
    e.norm = norm(`${topic} ${file.title}`);
    entries.push(e);
    file.entries.push(e);
  }
  for (const f of files.values()) f.norm = norm(`${f.title} ${f.name} ${f.author} ${f.folder}`);
  const generated = source === 'snapshot' ? raw.generated : null;
  return { files, entries, source, warning, generated };
}

function normLevel(s) {
  const t = String(s).toLowerCase();
  if (/begin|easy|novice|1/.test(t)) return 'Beginner';
  if (/adv|hard|expert|3/.test(t)) return 'Advanced';
  if (/inter|medium|2/.test(t)) return 'Intermediate';
  return String(s);
}

export function norm(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Cover image addresses to try, best first. */
export function coverSources(file, w = 400) {
  if (file.coverOverride) return [file.coverOverride];
  const out = [];
  const local = LOCAL_COVERS.get(file.id);
  if (local) out.push(`${CONFIG.localCoversDir}${local}`);
  if (CONFIG.coverUrl && /pdf|epub|jpg|png|mobi/i.test(file.type)) {
    out.push(CONFIG.coverUrl.replace('{id}', encodeURIComponent(file.id)).replace('{w}', w));
    if (CONFIG.coverUrlAlt) out.push(CONFIG.coverUrlAlt.replace('{id}', encodeURIComponent(file.id)).replace('{w}', w));
  }
  return out;
}

/* Covers saved in the repository by the "Fetch covers" GitHub Action (covers/index.json). */
const LOCAL_COVERS = new Map();
export async function loadLocalCovers() {
  if (!CONFIG.localCoversDir) return 0;
  try {
    const r = await fetch(`${CONFIG.localCoversDir}index.json`, { cache: 'no-cache' });
    if (!r.ok) return 0;
    const j = await r.json();
    for (const [id, name] of Object.entries(j.covers || {})) LOCAL_COVERS.set(id, `${name}?v=${j.version || ''}`);
  } catch (e) { console.warn('covers/index.json', e); }
  return LOCAL_COVERS.size;
}
