// Edit mode (open the site with ?edit). Arrange bookcases, add decorations, then Export layout.json
// and commit it to the repository. Nothing here writes to GitHub or Google Drive.
import Sortable from '../vendor/sortable.esm.js';
import { CONFIG } from './config.js';
import { el } from './shelf.js';
import { PRESETS } from './themes.js';
import { newKey, serializeLayout, buildLayout } from './layout.js';

let S, redraw, selected = new Set(), lastClicked = null, sortables = [];
const DRAFT = 'ws-layout-draft';

export function startEditor(state, { renderCases }) {
  S = state;
  S.editing = true;
  document.body.classList.add('editing');
  redraw = () => { renderCases(); afterRender(); drawPanel(); };
  const host = document.querySelector('#cases');
  host.addEventListener('click', onItemClick, true);
  document.addEventListener('keydown', onKey);
  redraw();
}

/* ───────── helpers ───────── */
const allItems = () => S.layout.cases.flatMap(c => c.items);
const caseOf = key => S.layout.cases.find(c => c.items.some(i => i._key === key));
const itemOf = key => allItems().find(i => i._key === key);
function changed() { saveDraft(); redraw(); }
function saveDraft() {
  try { localStorage.setItem(DRAFT, JSON.stringify(serializeLayout(S.layout))); } catch {}
  S.usingDraft = true;
}

function afterRender() {
  sortables.forEach(s => s.destroy());
  sortables = [];
  document.querySelectorAll('#cases .bc-rows').forEach(rows => {
    sortables.push(Sortable.create(rows, {
      group: 'cases', animation: 150, draggable: '[data-key]', ghostClass: 'sortable-ghost',
      onEnd: e => {
        const byKey = new Map(allItems().map(i => [i._key, i]));
        const moved = e.item.dataset.key;
        for (const c of S.layout.cases) {
          const rowsEl = document.querySelector(`#cases .bc-rows[data-case="${CSS.escape(c.id)}"]`);
          c.items = [...rowsEl.querySelectorAll(':scope > [data-key]')].map(n => byKey.get(n.dataset.key)).filter(Boolean);
        }
        if (selected.has(moved) && selected.size > 1) {
          // Bring the rest of the selection along, in their current order.
          const group = allItems().filter(i => selected.has(i._key));
          for (const c of S.layout.cases) c.items = c.items.filter(i => !selected.has(i._key) || i._key === moved);
          const tc = caseOf(moved);
          const at = tc.items.findIndex(i => i._key === moved);
          tc.items.splice(at, 1, ...group);
        }
        for (const i of allItems()) delete i.auto;
        changed();
      },
    }));
  });
  document.querySelectorAll('#cases [data-key]').forEach(n => n.classList.toggle('sel', selected.has(n.dataset.key)));
  // Per-bookcase controls
  document.querySelectorAll('#cases .case-wrap').forEach(w => {
    const c = S.layout.cases[Number(w.dataset.caseIndex)];
    w.querySelector('.case-meta').replaceChildren(caseControls(c, Number(w.dataset.caseIndex)));
  });
}

function onItemClick(e) {
  const n = e.target.closest('[data-key]');
  if (!n || e.target.closest('.case-meta')) return;
  e.preventDefault(); e.stopPropagation();
  const key = n.dataset.key;
  if (e.shiftKey && lastClicked && caseOf(lastClicked) === caseOf(key)) {
    const items = caseOf(key).items;
    const a = items.findIndex(i => i._key === lastClicked), b = items.findIndex(i => i._key === key);
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) selected.add(items[i]._key);
  } else if (e.metaKey || e.ctrlKey) {
    selected.has(key) ? selected.delete(key) : selected.add(key);
  } else { selected.clear(); selected.add(key); }
  lastClicked = key;
  document.querySelectorAll('#cases [data-key]').forEach(x => x.classList.toggle('sel', selected.has(x.dataset.key)));
  drawPanel();
}

function onKey(e) {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  if (e.key === 'Escape') { selected.clear(); redraw(); }
  else if (!selected.size || e.metaKey || e.ctrlKey) return;
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSelected(); }
  else if (e.key.toLowerCase() === 's') setDisplay('spine');
  else if (e.key.toLowerCase() === 'c') setDisplay('cover');
  else if (e.key === 'Enter') insert([{ kind: 'break' }]);
}

function insert(newItems) {
  const locals = newItems.map(n => ({ ...n, _key: newKey() }));
  let c, at;
  if (selected.size) {
    const lastKey = [...allItems()].filter(i => selected.has(i._key)).at(-1)._key;
    c = caseOf(lastKey); at = c.items.findIndex(i => i._key === lastKey) + 1;
  } else { c = S.layout.cases[0]; at = 0; }
  c.items.splice(at, 0, ...locals);
  selected = new Set(locals.map(l => l._key)); lastClicked = locals.at(-1)._key;
  changed();
}
function removeSelected() {
  const files = allItems().filter(i => selected.has(i._key) && i.kind === 'file').length;
  for (const c of S.layout.cases) c.items = c.items.filter(i => !selected.has(i._key) || i.kind === 'file');
  selected.clear();
  if (files) toast('Catalogue files can’t be removed from the shelves — move them to another bookcase instead.');
  changed();
}
function setDisplay(d) {
  for (const i of allItems()) if (selected.has(i._key) && i.kind === 'file') { if (d === 'default') delete i.display; else i.display = d; }
  changed();
}
function moveSelectedTo(caseId) {
  const target = S.layout.cases.find(c => c.id === caseId);
  const group = allItems().filter(i => selected.has(i._key));
  for (const c of S.layout.cases) c.items = c.items.filter(i => !selected.has(i._key));
  target.items.push(...group);
  changed();
  document.getElementById(`case-${caseId}`)?.scrollIntoView({ behavior: 'smooth' });
}
function sortCase(c, how) {
  const files = S.cat.files;
  const key = i => { const f = files.get(i.id); return how === 'title' ? f.title.replace(/^(the|a|an)\s+/i, '') : f.sort; };
  // Sort files inside each shelf section; labels, breaks, spaces and decorations stay where they are.
  const out = []; let seg = [];
  const flush = () => { const fs = seg.filter(i => i.kind === 'file').sort((a, b) => key(a).localeCompare(key(b), undefined, { numeric: true })); let j = 0; for (const it of seg) out.push(it.kind === 'file' ? fs[j++] : it); seg = []; };
  for (const it of c.items) { if (it.kind === 'break') { flush(); out.push(it); } else seg.push(it); }
  flush();
  c.items = out;
  changed();
}

/* ───────── bookcase controls ───────── */
function caseControls(c, idx) {
  const n = S.layout.cases.length;
  const title = el('input', { value: c.title, 'aria-label': 'Bookcase name', class: 'ed-title' });
  title.addEventListener('change', () => { c.title = title.value.trim() || c.title; changed(); });
  const theme = el('select', { 'aria-label': 'Wood' }, ...Object.entries(PRESETS).map(([k, p]) => el('option', { value: k, selected: k === c.theme }, p.label)));
  theme.addEventListener('change', () => { c.theme = theme.value; changed(); });
  const disp = el('select', { 'aria-label': 'Default display' }, el('option', { value: 'spine', selected: c.display === 'spine' }, 'Spines out'), el('option', { value: 'cover', selected: c.display !== 'spine' }, 'Covers out'));
  disp.addEventListener('change', () => { c.display = disp.value; changed(); });
  const folder = el('input', { value: c.folder ?? '', placeholder: 'Drive folder for new files', title: 'New files from this Drive folder (and its subfolders) are added to the end of this bookcase', class: 'ed-folder' });
  folder.addEventListener('change', () => { c.folder = folder.value.trim(); changed(); });
  const move = d => { const arr = S.layout.cases; [arr[idx], arr[idx + d]] = [arr[idx + d], arr[idx]]; changed(); };
  const sort = el('select', { 'aria-label': 'Sort' }, el('option', { value: '' }, 'Sort…'), el('option', { value: 'issue' }, 'by issue / filename'), el('option', { value: 'title' }, 'by title'));
  sort.addEventListener('change', () => sort.value && sortCase(c, sort.value));
  const del = el('button', { class: 'ed-btn', disabled: c.items.some(i => i.kind === 'file'), title: 'Only empty bookcases can be removed', onclick: () => { S.layout.cases.splice(idx, 1); changed(); } }, 'Remove');
  return el('div', { class: 'ed-case' }, title, theme, disp, sort, folder,
    el('button', { class: 'ed-btn', disabled: idx === 0, onclick: () => move(-1), 'aria-label': 'Move bookcase up' }, '↑'),
    el('button', { class: 'ed-btn', disabled: idx === n - 1, onclick: () => move(1), 'aria-label': 'Move bookcase down' }, '↓'), del);
}

/* ───────── side panel ───────── */
let panel;
function drawPanel() {
  if (!panel) { panel = el('aside', { class: 'ed-panel', 'aria-label': 'Layout editor' }); document.body.append(panel); }
  const sel = allItems().filter(i => selected.has(i._key));
  const single = sel.length === 1 ? sel[0] : null;
  const caseSel = el('select', {}, ...S.layout.cases.map(c => el('option', { value: c.id }, c.title)));
  const sections = [
    el('div', { class: 'ed-head' }, el('strong', {}, 'Editing the shelves'),
      el('a', { href: location.pathname, class: 'ed-btn', title: 'Leave edit mode (your draft is kept in this browser)' }, 'Exit')),
    el('p', { class: 'ed-note' }, S.usingDraft ? 'Draft saved in this browser. Export layout.json and commit it to publish.' : 'Showing the published layout.json.'),
    el('div', { class: 'ed-row' },
      el('button', { class: 'ed-btn primary', onclick: exportLayout }, 'Export layout.json'),
      el('button', { class: 'ed-btn', onclick: copyLayout }, 'Copy'),
      el('button', { class: 'ed-btn', onclick: discardDraft, title: 'Throw away this browser’s draft and reload layout.json' }, 'Discard draft')),
    el('h3', {}, sel.length ? `${sel.length} selected` : 'Nothing selected'),
    el('p', { class: 'ed-note' }, 'Click to select, Shift-click for a range, Ctrl/⌘-click to add. Drag to move (selected items move together). Keys: S spine · C cover · Enter new shelf · Delete remove.'),
  ];
  if (sel.some(i => i.kind === 'file')) sections.push(el('div', { class: 'ed-row' },
    el('button', { class: 'ed-btn', onclick: () => setDisplay('spine') }, 'Spine'),
    el('button', { class: 'ed-btn', onclick: () => setDisplay('cover') }, 'Cover'),
    el('button', { class: 'ed-btn', onclick: () => setDisplay('default') }, 'Bookcase default')));
  if (sel.length) sections.push(el('div', { class: 'ed-row' }, caseSel, el('button', { class: 'ed-btn', onclick: () => moveSelectedTo(caseSel.value) }, 'Move to end')));
  if (single) sections.push(itemFields(single));
  sections.push(el('h3', {}, sel.length ? 'Insert after selection' : 'Insert at start of first bookcase'),
    el('div', { class: 'ed-row' },
      el('button', { class: 'ed-btn', onclick: () => insert([{ kind: 'break' }]) }, 'New shelf'),
      el('button', { class: 'ed-btn', onclick: () => insert([{ kind: 'break' }, { kind: 'break', size: 'row' }]) }, 'Empty shelf'),
      el('button', { class: 'ed-btn', onclick: () => insert([{ kind: 'space', width: 40 }]) }, 'Space'),
      el('button', { class: 'ed-btn', onclick: () => insert([{ kind: 'label', text: 'Label', size: 'plaque' }]) }, 'Label')),
    el('div', { class: 'ed-decor' }, ...CONFIG.decorations.map(d =>
      el('button', { class: 'ed-decor-btn', title: d.label, onclick: () => insert([{ kind: 'decor', src: d.src, size: 'm' }]) }, el('img', { src: d.src, alt: d.label })))),
    el('div', { class: 'ed-row' }, el('button', { class: 'ed-btn', onclick: () => {
      const src = prompt('Image address (a file in the repo such as decor/my-photo.png, or a full https:// link):');
      if (src) insert([{ kind: 'decor', src: src.trim(), size: 'm' }]);
    } }, 'Other picture…'),
    el('button', { class: 'ed-btn', onclick: addCase }, 'New bookcase')));
  panel.replaceChildren(...sections);
}

function field(label, input) { return el('label', { class: 'ed-field' }, el('span', {}, label), input); }
function itemFields(it) {
  const box = el('div', { class: 'ed-fields' });
  const bind = (prop, input, conv = v => v) => { input.addEventListener('change', () => { const v = conv(input.type === 'checkbox' ? input.checked : input.value); if (v === '' || v === null) delete it[prop]; else it[prop] = v; changed(); }); return input; };
  if (it.kind === 'file') {
    const f = S.cat.files.get(it.id);
    box.append(el('p', { class: 'ed-note' }, f?.title || it.id),
      field('Cover image (optional)', bind('cover', el('input', { value: it.cover || '', placeholder: 'decor/covers/xyz.jpg or https://…' }))));
  } else if (it.kind === 'decor') {
    box.append(
      field('Picture', bind('src', el('input', { value: it.src || '' }))),
      field('Size', bind('size', el('select', {}, ...['s', 'm', 'l', 'xl'].map(s => el('option', { value: s, selected: (it.size || 'm') === s }, { s: 'Small', m: 'Medium', l: 'Large', xl: 'Full height' }[s]))))),
      field('Caption', bind('caption', el('input', { value: it.caption || '' }))),
      field('Link (optional)', bind('link', el('input', { value: it.link || '', placeholder: 'https://…' }))),
      field('Hang higher (0–100)', bind('raise', el('input', { type: 'range', min: 0, max: 100, value: it.raise || 0 }), v => Number(v) || null)));
  } else if (it.kind === 'label') {
    box.append(field('Text', bind('text', el('input', { value: it.text || '' }))),
      field('Style', bind('size', el('select', {}, ...[['plaque', 'Plaque'], ['sign', 'Big sign'], ['tag', 'Upright tag']].map(([v, l]) => el('option', { value: v, selected: (it.size || 'plaque') === v }, l))))));
  } else if (it.kind === 'space') {
    box.append(field('Width', bind('width', el('input', { type: 'range', min: 10, max: 400, value: it.width || 40 }), Number)));
  }
  return box;
}

function addCase() {
  const title = prompt('Name for the new bookcase:');
  if (!title) return;
  let id = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'case';
  while (S.layout.cases.some(c => c.id === id)) id += '-2';
  S.layout.cases.push({ id, title, folder: null, theme: 'oak', display: 'cover', items: [] });
  changed();
}

function layoutText() { return JSON.stringify(serializeLayout(S.layout), null, 1); }
function exportLayout() {
  const a = el('a', { href: URL.createObjectURL(new Blob([layoutText()], { type: 'application/json' })), download: 'layout.json' });
  document.body.append(a); a.click(); a.remove();
  toast('layout.json downloaded. Upload it to the repository to publish.');
}
async function copyLayout() {
  try { await navigator.clipboard.writeText(layoutText()); toast('Copied. Paste it over layout.json in GitHub.'); }
  catch { toast('Copy was blocked by the browser — use Export instead.'); }
}
function discardDraft() {
  if (!confirm('Throw away the draft in this browser and go back to the published layout.json?')) return;
  try { localStorage.removeItem(DRAFT); } catch {}
  S.layout = buildLayout(S.savedLayout, S.cat.files);
  S.usingDraft = false; selected.clear();
  redraw();
}

function toast(msg) {
  const t = el('div', { class: 'toast' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 4200);
}
