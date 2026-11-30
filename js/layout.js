// Turns layout.json + the catalogue into bookcases. Files that layout.json doesn't mention yet
// (for example ones the Drive scanner just added) are appended to the bookcase for their folder.
import { CONFIG } from './config.js';

let keySeq = 0;
export const newKey = () => `k${++keySeq}`;

export async function fetchLayout() {
  try {
    const r = await fetch('layout.json', { cache: 'no-cache' });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

const byFolder = (cases, folder) => {
  let best = null;
  for (const c of cases) {
    if (c.folder === undefined || c.folder === null) continue;
    if ((c.folder === '' || folder === c.folder || folder.startsWith(c.folder + '/') || folder.startsWith(c.folder))
      && (!best || c.folder.length > best.folder.length)) best = c;
  }
  return best;
};

/** Returns {cases:[{id,title,folder,theme,display,description,items:[...]}]} with _key on every item. */
export function buildLayout(saved, files) {
  const cases = (saved?.cases?.length ? saved.cases : []).map(c => ({ ...c, items: (c.items || []).map(i => ({ ...i })) }));
  const placed = new Set();
  for (const c of cases) {
    c.items = c.items.filter(i => i.kind !== 'file' || (files.has(i.id) && !placed.has(i.id) && placed.add(i.id)));
  }
  const unplaced = [...files.values()].filter(f => !placed.has(f.id))
    .sort((a, b) => a.folder.localeCompare(b.folder) || a.sort.localeCompare(b.sort, undefined, { numeric: true }));
  const fresh = !cases.length; // no saved layout: lay out by the default bookcases
  for (const f of unplaced) {
    let c = fresh ? null : byFolder(cases, f.folder);
    if (!c) {
      const def = byFolder(CONFIG.defaultCases, f.folder) || CONFIG.defaultCases.find(d => d.folder === '');
      c = cases.find(x => x.id === def.id);
      if (!c) { c = { ...def, items: [] }; insertInDefaultOrder(cases, c); }
    }
    c.items.push({ kind: 'file', id: f.id, auto: true });
  }
  for (const c of cases) for (const i of c.items) i._key = newKey();
  return { version: 1, site: saved?.site || {}, cases };
}

function insertInDefaultOrder(cases, c) {
  const order = CONFIG.defaultCases.map(d => d.id);
  const idx = order.indexOf(c.id);
  const at = cases.findIndex(x => { const j = order.indexOf(x.id); return j > idx || j === -1; });
  if (idx === -1 || at === -1) cases.push(c); else cases.splice(at, 0, c);
}

/** Clean copy for layout.json. */
export function serializeLayout(layout) {
  return {
    version: 1,
    saved: new Date().toISOString(),
    site: layout.site || {},
    cases: layout.cases.map(c => ({
      id: c.id, title: c.title, folder: c.folder ?? '', theme: c.theme, display: c.display,
      ...(c.description ? { description: c.description } : {}),
      items: c.items.map(({ _key, auto, ...rest }) => rest),
    })),
  };
}
