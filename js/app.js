import { CONFIG } from './config.js';
import { loadCatalogue, norm } from './data.js';
import { fetchLayout, buildLayout } from './layout.js';
import { el, renderItem, scaledBookcase, coverImg, generatedCover } from './shelf.js';
import { resolveTheme, themeStyle, themeClasses } from './themes.js';

export const state = {
  cat: null,          // {files, entries, source, warning, generated}
  layout: null,       // {cases:[...]}
  view: 'arranged',   // 'arranged' | 'spine' | 'cover'
  hits: null,         // Set of file ids matching the current search, or null
  editing: false,
  fits: [],
};

const $ = s => document.querySelector(s);
const SKILLS = ['Beginner', 'Intermediate', 'Advanced'];
const COLLECTIONS = { book: 'Books & guides', magazine: 'Magazines', plan: 'Plans', manual: 'Tool manuals', poster: 'Posters & charts', cnc: 'CNC files', other: 'Other' };

/* ───────────── Boot ───────────── */
async function boot() {
  document.title = CONFIG.siteTitle;
  $('#brand-name').textContent = CONFIG.siteTitle;
  $('#hero-title').textContent = CONFIG.siteTitle;
  $('#tagline').textContent = CONFIG.tagline;
  try {
    try { const v = localStorage.getItem('ws-view'); if (v) state.view = v; } catch {}
    const [cat, saved] = await Promise.all([loadCatalogue(), fetchLayout()]);
    state.cat = cat;
    let draft = null;
    if (new URLSearchParams(location.search).has('edit')) {
      try { draft = JSON.parse(localStorage.getItem('ws-layout-draft') || 'null'); } catch {}
    }
    state.layout = buildLayout(draft || saved, cat.files);
    state.savedLayout = saved;
    state.usingDraft = !!draft;
    renderStats();
    renderSource();
    renderCases();
    setupFinder();
    setupTooltip();
    setupLightbox();
    window.addEventListener('hashchange', route);
    route();
    if (new URLSearchParams(location.search).has('edit')) {
      const { startEditor } = await import('./editor.js');
      startEditor(state, { renderCases });
    }
  } catch (e) {
    console.error(e);
    $('#cases').replaceChildren(el('p', { class: 'load-error' }, `The catalogue could not be loaded. ${e.message}`));
  } finally {
    document.body.classList.remove('loading');
  }
}

function renderStats() {
  const { files, entries } = state.cat;
  const projects = entries.filter(e => e.kind === 'project').length;
  const by = k => [...files.values()].filter(f => f.kind === k).length;
  $('#stats').replaceChildren(...[
    `${by('magazine')} magazines`, `${by('book')} books`, `${by('plan') + by('cnc')} plans & files`, `${projects.toLocaleString()} projects listed`,
  ].map(t => el('span', {}, t)));
}

function renderSource() {
  const c = state.cat;
  const msg = c.source === 'live' ? 'Catalogue read live from the Google Sheet.'
    : `Catalogue from the saved snapshot${c.generated ? ` (${c.generated})` : ''}.`;
  $('#source-note').textContent = msg;
  if (c.warning) $('#source-warn').textContent = c.warning;
}

/* ───────────── Bookcases ───────────── */
export function renderCases() {
  const host = $('#cases');
  const nav = $('#case-nav');
  state.fits = [];
  host.replaceChildren();
  nav.replaceChildren();
  const viewOverride = state.view === 'arranged' || state.editing ? null : state.view;
  state.layout.cases.forEach((c, idx) => {
    const t = resolveTheme(state.layout.site || {}, { preset: c.theme });
    const rows = el('div', { class: 'bc-rows', 'data-case': c.id });
    const ctx = { files: state.cat.files, shelfDisplay: c.display, viewOverride, rowH: t.rowHeight, editable: state.editing };
    for (const it of c.items) { const n = renderItem(it, ctx); if (n) rows.append(n); }
    const count = c.items.filter(i => i.kind === 'file').length;
    const root = el('section', { class: themeClasses(t), style: themeStyle(t), 'aria-label': c.title },
      el('header', { class: 'bc-crown' }, el('div', { class: 'bc-nameplate' }, c.title), c.description ? el('p', { class: 'bc-desc' }, c.description) : null),
      rows);
    const sc = scaledBookcase(root);
    const wrap = el('div', { class: 'case-wrap', id: `case-${c.id}`, 'data-case-index': idx },
      el('div', { class: 'case-meta' }, el('span', {}, `${count} item${count === 1 ? '' : 's'}`)), sc.sizer);
    host.append(wrap);
    state.fits.push(sc.fit);
    nav.append(el('a', { href: `#case-${c.id}`, onclick: e => { e.preventDefault(); wrap.scrollIntoView({ behavior: 'smooth' }); } }, c.title));
  });
  requestAnimationFrame(fitAll);
  applyHits();
}
function fitAll() { for (const f of state.fits) f(); }
window.addEventListener('resize', () => { clearTimeout(fitAll.t); fitAll.t = setTimeout(fitAll, 120); });

/* ───────────── Search ───────────── */
function parseQuery(q) {
  const phrases = [];
  q = q.replace(/"([^"]+)"/g, (_, p) => { phrases.push(norm(p)); return ' '; });
  const words = norm(q).split(' ').filter(w => w.length > 1 || /\d/.test(w)).map(stem);
  return { phrases, words };
}
const stem = w => w.length > 4 && w.endsWith('ies') ? w.slice(0, -3) + 'y' : w.length > 4 && /(ches|shes|xes|ses)$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
const matches = (text, { phrases, words }) => words.every(w => text.includes(w)) && phrases.every(p => text.includes(p));

function filters() {
  return { skill: $('#f-skill').value, coll: $('#f-coll').value, hideColumns: $('#f-hidecols').checked };
}

export function search(q) {
  const f = filters();
  const pq = parseQuery(q);
  if (!pq.words.length && !pq.phrases.length && !f.skill && !f.coll) return null;
  const groups = new Map();
  const add = (file, e) => {
    let g = groups.get(file.id);
    if (!g) groups.set(file.id, g = { file, entries: [], contents: [], nameMatch: false, score: 0 });
    if (e) { g.entries.push(e); g.score += e.kind === 'project' ? 3 : e.kind === 'column' ? 0.5 : 1.5; }
    return g;
  };
  const any = pq.words.length || pq.phrases.length;
  for (const e of state.cat.entries) {
    if (f.coll && e.file.kind !== f.coll) continue;
    if (f.hideColumns && e.kind === 'column') continue;
    if (f.skill && e.skill !== f.skill) continue;
    if (any && !matches(norm(e.topic), pq)) continue;
    add(e.file, e);
  }
  if (any) for (const file of state.cat.files.values()) {
    if (f.coll && file.kind !== f.coll) continue;
    if (matches(file.norm, pq) && !f.skill) { const g = add(file); g.nameMatch = true; g.score += 2; }
    for (const c of file.contents || []) {
      if (matches(norm(c.text), pq)) { const g = add(file); g.contents.push(c); g.score += 0.5; }
    }
  }
  const list = [...groups.values()].sort((a, b) => b.score - a.score || a.file.sort.localeCompare(b.file.sort, undefined, { numeric: true }));
  return { q, pq, list, entryCount: list.reduce((n, g) => n + g.entries.length, 0) };
}

export function pageRef(e) {
  const bits = [];
  if (e.printed !== null && e.printed !== undefined && e.printed !== '') bits.push(`p. ${e.printed}`);
  if (e.pdf !== null && e.pdf !== undefined && e.pdf !== '') bits.push(`PDF p. ${e.pdf}`);
  if (!bits.length && e.contentsPdf) bits.push(`listed on contents, PDF p. ${e.contentsPdf}`);
  return bits.join(' · ');
}

function skillBadge(e) {
  if (!e.skill) return null;
  return el('span', { class: `skill sk-${e.skill.toLowerCase()}`, title: e.skillEstimated ? 'Estimated from the title — not checked' : 'From the catalogue' }, e.skill + (e.skillEstimated ? '*' : ''));
}

function highlight(text, pq) {
  const terms = [...pq.words, ...pq.phrases].filter(Boolean);
  if (!terms.length) return text;
  const re = new RegExp(`(${terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[^a-z0-9]+')).join('|')})`, 'ig');
  const out = []; let last = 0;
  String(text).replace(re, (m, _g, off) => { out.push(text.slice(last, off), el('mark', {}, m)); last = off + m.length; return m; });
  out.push(text.slice(last));
  return out;
}

let shown = 30;
function runSearch(push = true) {
  const q = $('#q').value.trim();
  const res = search(q);
  const panel = $('#results');
  if (push) {
    const p = new URLSearchParams(location.search);
    q ? p.set('q', q) : p.delete('q');
    history.replaceState(null, '', `${location.pathname}${p.toString() ? '?' + p : ''}${location.hash}`);
  }
  if (!res) { panel.hidden = true; state.hits = null; applyHits(); return; }
  state.hits = new Set(res.list.map(g => g.file.id));
  applyHits();
  shown = 30;
  drawResults(res);
}

function drawResults(res) {
  const panel = $('#results');
  panel.hidden = false;
  const head = el('div', { class: 'res-head' },
    el('h2', {}, res.list.length ? `${res.list.length} publication${res.list.length === 1 ? '' : 's'} · ${res.entryCount} matching entr${res.entryCount === 1 ? 'y' : 'ies'}` : 'Nothing found'),
    el('button', { class: 'btn-ghost', onclick: () => { $('#q').value = ''; runSearch(); } }, 'Clear'));
  const list = el('ol', { class: 'res-list' });
  for (const g of res.list.slice(0, shown)) list.append(resultGroup(g, res.pq));
  const more = res.list.length > shown ? el('button', { class: 'btn-ghost more', onclick: () => { shown += 30; drawResults(res); } }, `Show more (${res.list.length - shown} left)`) : null;
  const tips = !res.list.length ? el('p', { class: 'res-tip' }, 'Try a shorter word (“table” instead of “tables”), a different spelling, or clear the filters. The catalogue only lists contents pages and titles, so a project mentioned only inside an article will not show up.') : null;
  panel.replaceChildren(head, list, more || '', tips || '',
    el('p', { class: 'res-foot' }, 'Skill levels marked * are estimated from titles. “p.” is the page printed in the publication; “PDF p.” is the page in the PDF file.'));
}

function resultGroup(g, pq) {
  const f = g.file;
  const items = el('ul', { class: 'res-entries' });
  const MAX = 8;
  g.entries.slice(0, MAX).forEach(e => items.append(el('li', {},
    el('a', { href: `#file/${f.id}/${e.i}` }, highlight(e.topic, pq)), ' ', el('span', { class: 'pg' }, pageRef(e)), ' ', skillBadge(e) || '')));
  if (g.entries.length > MAX) items.append(el('li', { class: 'more-note' }, el('a', { href: `#file/${f.id}` }, `+ ${g.entries.length - MAX} more in this publication`)));
  for (const c of g.contents.slice(0, 2)) items.append(el('li', { class: 'contents-hit' }, `Mentioned in the contents text on PDF p. ${c.page ?? '?'} (article page not confirmed)`));
  if (!g.entries.length && !g.contents.length && g.nameMatch) items.append(el('li', { class: 'more-note' }, 'Title match'));
  return el('li', { class: 'res-group' },
    el('a', { class: 'res-thumb', href: `#file/${f.id}`, 'aria-label': f.title }, coverImg(f, 160)),
    el('div', { class: 'res-body' },
      el('h3', {}, el('a', { href: `#file/${f.id}` }, highlight(f.title, pq))),
      el('p', { class: 'res-meta' }, [COLLECTIONS[f.kind], f.author, f.pages ? `${f.pages} pages` : ''].filter(Boolean).join(' · '), ' · ',
        el('a', { href: f.url, target: '_blank', rel: 'noopener' }, 'Open in Drive ↗')),
      items));
}

function applyHits() {
  document.querySelectorAll('.bc .item.book').forEach(n => {
    const on = !state.hits || state.hits.has(n.dataset.fileId);
    n.classList.toggle('dim', !on);
    n.classList.toggle('hit', !!state.hits && on);
  });
}

/* ───────────── Random plan ───────────── */
function surprise() {
  const f = filters();
  const pool = state.cat.entries.filter(e => e.kind === 'project' && (!f.skill || e.skill === f.skill) && (!f.coll || e.file.kind === f.coll));
  if (!pool.length) return openModal(el('div', { class: 'book-card plan-card' }, closeBtn(), el('p', {}, 'No projects match those filters.')));
  const e = pool[Math.floor(Math.random() * pool.length)];
  showPlan(e, pool.length);
}

function showPlan(e, poolSize) {
  const f = e.file;
  const card = el('article', { class: 'book-card plan-card' }, closeBtn(),
    el('div', { class: 'bk-cover' }, coverImg(f, 600)),
    el('div', { class: 'bk-body' },
      el('p', { class: 'eyebrow' }, 'Try this project'),
      el('h2', {}, e.topic),
      el('p', { class: 'bk-sub' }, 'in ', el('a', { href: `#file/${f.id}/${e.i}` }, f.title)),
      el('div', { class: 'plan-facts' }, skillBadge(e) || el('span', { class: 'skill' }, 'Skill not estimated'), pageRef(e) ? el('span', { class: 'pg' }, pageRef(e)) : null),
      e.skillEstimated && e.skill ? el('p', { class: 'fine' }, '* Skill level is a guess from the title. Look the plan over before you start.') : null,
      el('div', { class: 'bk-actions' },
        el('a', { class: 'btn-pub primary', href: f.url, target: '_blank', rel: 'noopener' }, 'Open in Drive ↗'),
        el('button', { class: 'btn-pub', onclick: surprise }, 'Another one'),
        el('a', { class: 'btn-pub', href: `#file/${f.id}/${e.i}` }, 'See the whole contents')),
      el('p', { class: 'fine' }, `Picked at random from ${poolSize.toLocaleString()} matching projects.`)));
  openModal(card);
}

/* ───────────── File card (#file/ID or #file/ID/entryIndex) ───────────── */
function route() {
  const m = /^#file\/([^/]+)(?:\/(\d+))?/.exec(location.hash);
  if (!m) { closeModal(false); return; }
  const f = state.cat.files.get(decodeURIComponent(m[1]));
  if (!f) return;
  fileCard(f, m[2] ? Number(m[2]) : null);
}

function fileCard(f, focusIdx) {
  const showCols = el('input', { type: 'checkbox', id: 'fc-cols' });
  const filter = el('input', { type: 'search', placeholder: 'Filter this contents list', class: 'fc-filter' });
  const list = el('ol', { class: 'fc-list' });
  const draw = () => {
    const q = parseQuery(filter.value);
    list.replaceChildren();
    for (const e of f.entries) {
      if (!showCols.checked && e.kind === 'column' && e.i !== focusIdx) continue;
      if ((q.words.length || q.phrases.length) && !matches(norm(e.topic), q)) continue;
      list.append(el('li', { class: `${e.kind === 'column' ? 'is-col' : ''}${e.i === focusIdx ? ' focus' : ''}`, 'data-i': e.i },
        el('span', { class: 'fc-topic' }, e.topic), el('span', { class: 'fc-right' }, skillBadge(e) || '', el('span', { class: 'pg' }, pageRef(e)))));
    }
    if (!list.children.length) list.append(el('li', { class: 'empty' }, f.entries.length ? 'No entries match.' : 'No contents captured for this file yet.'));
  };
  showCols.addEventListener('change', draw);
  filter.addEventListener('input', draw);
  draw();
  const files = orderedFiles();
  const pos = files.indexOf(f.id);
  const nav = (d) => { const id = files[pos + d]; if (id) location.hash = `#file/${id}`; };
  const facts = el('dl', { class: 'bk-facts' },
    ...[['Collection', COLLECTIONS[f.kind]], ['Folder', f.folder.replace(/^Woodworking\/?/, '') || 'Woodworking'], ['File', f.name],
      ['Type', f.type], ['PDF pages', f.pages], ['Contents read from', f.contentsPages ? `PDF p. ${f.contentsPages}` : ''], ['Catalogue status', f.status]]
      .filter(([, v]) => v !== null && v !== undefined && v !== '').flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, String(v))]));
  const card = el('article', { class: 'book-card', 'aria-label': f.title }, closeBtn(),
    el('div', { class: 'bk-cover' }, coverImg(f, 600)),
    el('div', { class: 'bk-body' },
      el('h2', {}, f.title),
      f.author ? el('p', { class: 'bk-author' }, f.author) : null,
      el('div', { class: 'bk-actions' }, el('a', { class: 'btn-pub primary', href: f.url, target: '_blank', rel: 'noopener' }, 'Open in Google Drive ↗')),
      /review|could not|not identified|pending/i.test(f.status) ? el('p', { class: 'bk-where' }, `Note: ${f.status}.`) : null,
      facts,
      el('h3', { class: 'fc-h' }, `Contents (${f.entries.length})`),
      el('div', { class: 'fc-tools' }, filter, el('label', {}, showCols, ' show regular columns & front matter')),
      list,
      el('p', { class: 'fine' }, '“p.” = page printed in the publication. “PDF p.” = page in the PDF. Skill levels marked * are estimated from titles.')),
    el('div', { class: 'bk-nav' },
      el('button', { disabled: pos <= 0, onclick: () => nav(-1) }, '← Previous'),
      el('span', {}, pos >= 0 ? `${pos + 1} of ${files.length}` : ''),
      el('button', { disabled: pos < 0 || pos >= files.length - 1, onclick: () => nav(1) }, 'Next →')));
  openModal(card, true);
  const fl = list.querySelector('.focus');
  if (fl) requestAnimationFrame(() => { list.scrollTop = fl.offsetTop - list.offsetTop - list.clientHeight / 3; });
}

function orderedFiles() {
  return state.layout.cases.flatMap(c => c.items.filter(i => i.kind === 'file').map(i => i.id));
}

/* ───────────── Modal plumbing ───────────── */
let modalEl = null, modalFromHash = false;
function closeBtn() { return el('button', { class: 'bk-close', 'aria-label': 'Close', onclick: () => closeModal(true) }, '×'); }
function openModal(content, fromHash = false) {
  if (modalEl) modalEl.remove();
  modalFromHash = fromHash;
  modalEl = el('div', { class: 'modal-backdrop', role: 'dialog', 'aria-modal': 'true', onclick: e => { if (e.target === modalEl) closeModal(true); } }, content);
  document.body.append(modalEl);
  document.body.classList.add('modal-open');
  content.querySelector('.bk-close')?.focus();
}
function closeModal(userAction) {
  if (!modalEl) return;
  modalEl.remove(); modalEl = null;
  document.body.classList.remove('modal-open');
  if (userAction && modalFromHash) history.replaceState(null, '', location.pathname + location.search);
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeModal(true);
  if (modalEl && modalFromHash && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) {
    modalEl.querySelector(`.bk-nav button:${e.key === 'ArrowRight' ? 'last-child' : 'first-child'}`)?.click();
  }
});

/* ───────────── Finder controls ───────────── */
function setupFinder() {
  const sk = $('#f-skill');
  sk.append(...SKILLS.map(s => el('option', { value: s }, s)));
  const co = $('#f-coll');
  const kinds = new Set([...state.cat.files.values()].map(f => f.kind));
  co.append(...Object.entries(COLLECTIONS).filter(([k]) => kinds.has(k)).map(([k, v]) => el('option', { value: k }, v)));
  const p = new URLSearchParams(location.search);
  if (p.get('q')) $('#q').value = p.get('q');
  let t;
  $('#q').addEventListener('input', () => { clearTimeout(t); t = setTimeout(runSearch, 250); });
  $('#finder').addEventListener('submit', e => { e.preventDefault(); runSearch(); });
  for (const s of ['#f-skill', '#f-coll', '#f-hidecols']) $(s).addEventListener('change', () => runSearch());
  $('#surprise').addEventListener('click', surprise);
  document.querySelectorAll('#view-seg button').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.view === state.view));
    b.addEventListener('click', () => {
      state.view = b.dataset.view;
      try { localStorage.setItem('ws-view', state.view); } catch {}
      document.querySelectorAll('#view-seg button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      renderCases();
    });
  });
  if (p.get('q')) runSearch(false);
}

/* ───────────── Spine tooltip & decoration lightbox ───────────── */
function setupTooltip() {
  if (matchMedia('(hover: none)').matches) return;
  const tip = document.body.appendChild(el('div', { class: 'spine-tip', role: 'presentation' }));
  const host = $('#cases');
  host.addEventListener('mouseover', e => {
    const a = e.target.closest('.item.book.is-spine');
    if (!a || state.editing) return;
    const f = state.cat.files.get(a.dataset.fileId);
    if (!f) return;
    a.removeAttribute('title');
    const projects = f.entries.filter(x => x.kind === 'project').slice(0, 3).map(x => x.topic);
    tip.replaceChildren(coverImg(f, 120),
      el('div', {}, el('div', { class: 'tt-title' }, f.title), el('div', { class: 'tt-meta' }, projects.length ? projects.join(' · ') : `${f.entries.length} entries`)));
    const r = a.getBoundingClientRect();
    tip.style.left = `${Math.min(window.innerWidth - 330, Math.max(8, r.left + r.width / 2 - 60))}px`;
    tip.style.top = `${Math.max(8, r.top - 104)}px`;
    tip.classList.add('show');
  });
  host.addEventListener('mouseout', e => { if (e.target.closest('.item.book')) tip.classList.remove('show'); });
  window.addEventListener('scroll', () => tip.classList.remove('show'), { passive: true });
}

function setupLightbox() {
  const open = n => {
    const lb = el('div', { class: 'lightbox', onclick: () => lb.remove() }, el('img', { src: n.dataset.media, alt: '' }), el('button', { 'aria-label': 'Close' }, '×'));
    document.body.append(lb);
  };
  $('#cases').addEventListener('click', e => { const n = e.target.closest('.decor[data-media]'); if (n && !state.editing) open(n); });
  $('#cases').addEventListener('keydown', e => { const n = e.target.closest('.decor[data-media]'); if (n && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(n); } });
}

export { generatedCover };
boot();
