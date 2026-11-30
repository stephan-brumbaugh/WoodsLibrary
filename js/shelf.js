// Bookcase rendering, adapted from Ex Libris' shelf-render.js for catalogue files.
import { coverSources } from './data.js';

const REF_ROW = 250; // spine widths are in px at this row height

export function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'style' && typeof v === 'object') {
      for (const [sk, sv] of Object.entries(v)) {
        if (sv === undefined || sv === null) continue;
        if (sk.startsWith('--')) n.style.setProperty(sk, sv); else n.style[sk] = sv;
      }
    } else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(n.dataset, v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c)));
  return n;
}

export function generatedCover(f, extraClass = '') {
  const s = f.spine || {};
  const t = f.series && f.issue ? f.series : f.title;
  return el('div', { class: `gen-cover ${extraClass}${t.length > 70 ? ' gc-xlong' : t.length > 38 ? ' gc-long' : ''}`, style: { '--c': s.color || '#5a3a24', '--t': s.text || '#f4ecd8' } },
    el('div', { class: 'gc-frame' },
      el('div', { class: 'gc-title' }, t),
      f.series && f.issue ? el('div', { class: 'gc-series' }, f.issue) : null,
      f.author ? el('div', { class: 'gc-author' }, f.author) : el('div', { class: 'gc-author' }, f.type || '')));
}

/**
 * Cover <img>. Tries the first source; if that fails, shows a generated cover straight away and keeps
 * trying the other sources (repo copy, Drive thumbnail with one delayed retry since Drive throttles
 * bursts, Drive image server) in the background, swapping the picture in if one loads.
 */
export function coverImg(f, w = 400, extraClass = '') {
  const srcs = coverSources(f, w);
  if (!srcs.length) return generatedCover(f, extraClass);
  const img = el('img', { src: srcs[0], alt: f.title, loading: 'lazy', decoding: 'async', draggable: 'false', referrerpolicy: 'no-referrer', class: extraClass || null });
  const attempts = [];
  srcs.forEach((u, i) => {
    if (i > 0) attempts.push({ u, wait: 0 });
    if (/google/.test(u)) attempts.push({ u: u + (u.includes('?') ? '&' : '?') + 'r=1', wait: 1500 + Math.random() * 3000 });
  });
  img.addEventListener('error', () => {
    const gen = generatedCover(f, extraClass);
    img.dispatchEvent(new Event('coverfail'));
    img.replaceWith(gen);
    const next = () => {
      const a = attempts.shift();
      if (!a) return;
      setTimeout(() => {
        const probe = new Image();
        probe.referrerPolicy = 'no-referrer';
        probe.onload = () => { if (!gen.isConnected) return; img.src = a.u; gen.dispatchEvent(new Event('coverok', { bubbles: true })); gen.replaceWith(img); };
        probe.onerror = next;
        probe.src = a.u;
      }, a.wait);
    };
    next();
  }, { once: true });
  return img;
}

function spineEl(f, rowH) {
  const s = f.spine;
  const w = Math.max(12, Math.round(s.w * rowH / REF_ROW));
  const fs = Math.max(8, Math.min(16, Math.round(w * 0.42)));
  const small = Math.max(7, Math.min(11, Math.round(w * 0.27)));
  const spine = el('div', {
    class: `spine sp-${s.style} sp-v${s.v}${w < 24 ? ' sp-narrow' : ''}`,
    style: { '--w': `${w}px`, '--hr': s.h, '--c': s.color, '--t': s.text, '--fs': `${fs}px`, '--fs-s': `${small}px` },
  });
  const mainTitle = f.series && f.issue ? f.series : f.title;
  const foot = f.issue || (f.author ? f.author.split(/[ ,]+/).filter(Boolean).pop() : '');
  spine.append(...[
    el('span', { class: 'sp-top' }),
    el('span', { class: 'sp-cols' }, el('span', { class: 'sp-title' }, mainTitle)),
    foot ? el('span', { class: 'sp-foot' }, el('span', { class: f.issue ? 'sp-num' : 'sp-author' }, w < 20 && f.issue ? f.issue.replace(/^(No\. |#)/, '') : foot)) : null,
    el('span', { class: 'sp-bottom' })].filter(Boolean));
  return spine;
}

function coverEl(f) {
  const hr = Math.min(0.95, (f.spine?.h || 0.85) + 0.04);
  const c = el('div', { class: 'cover', style: { '--hr': hr } });
  const img = coverImg(f, 400);
  if (!img.tagName || img.tagName !== 'IMG') c.classList.add('cover-gen');
  c.append(img);
  // If the image fails later and is swapped for a generated cover, keep the 2:3 box.
  if (img.tagName === 'IMG') {
    img.addEventListener('coverfail', () => c.classList.add('cover-gen'));
    c.addEventListener('coverok', () => c.classList.remove('cover-gen'));
  }
  return c;
}

export const effectiveDisplay = (item, shelfDisplay, viewOverride) =>
  viewOverride === 'spine' || viewOverride === 'cover' ? viewOverride
    : item.display === 'spine' || item.display === 'cover' ? item.display
    : shelfDisplay === 'spine' ? 'spine' : 'cover';

/**
 * item: {kind:'file'|'decor'|'label'|'break'|'space', ...}
 * ctx:  {files: Map, shelfDisplay, viewOverride, rowH, editable}
 */
export function renderItem(item, ctx) {
  const { rowH = REF_ROW, editable = false } = ctx;
  const common = { 'data-key': item._key, 'data-kind': item.kind };
  if (item.kind === 'file') {
    const f = ctx.files.get(item.id);
    if (!f) return null;
    if (item.cover) f.coverOverride = item.cover;
    const disp = effectiveDisplay(item, ctx.shelfDisplay, ctx.viewOverride);
    const inner = disp === 'cover' ? coverEl(f) : spineEl(f, rowH);
    const label = `${f.title}${f.author ? ' — ' + f.author : ''}`;
    const attrs = { ...common, class: `item book is-${disp}`, 'data-file-id': f.id, title: label };
    if (editable) return el('div', attrs, inner);
    return el('a', { ...attrs, href: `#file/${f.id}`, 'aria-label': label }, inner);
  }
  if (item.kind === 'decor') {
    const img = el('img', { src: item.src, alt: item.caption || '', loading: 'lazy', draggable: 'false' });
    const body = el('figure', { class: 'decor-fig' }, img, item.caption ? el('figcaption', {}, item.caption) : null);
    const cls = `item decor dz-${item.size || 'm'}${item.raise ? ' decor-raised' : ''}`;
    const style = item.raise ? { '--raise': item.raise / 100 } : null;
    if (item.link && !editable) return el('a', { ...common, class: cls, style, href: item.link, target: '_blank', rel: 'noopener' }, body);
    return el('div', { ...common, class: cls, style, 'data-media': editable ? null : item.src, tabindex: editable ? null : '0', role: editable ? null : 'button', 'aria-label': editable ? null : `View ${item.caption || 'picture'} full size` }, body);
  }
  if (item.kind === 'space') {
    const w = Math.round((item.width || 40) * rowH / REF_ROW);
    return el('div', { ...common, class: 'item space', style: { width: `${w}px` } }, editable ? el('span', { class: 'space-hint' }, '↔') : null);
  }
  if (item.kind === 'label') return el('div', { ...common, class: `item label lb-${item.size || 'plaque'}` }, el('span', { class: 'lb-inner' }, item.text || ''));
  if (item.kind === 'break') return el('div', { ...common, class: `break${item.size === 'row' ? ' break-row' : ''}` }, editable ? el('span', { class: 'break-hint' }, item.size === 'row' ? 'empty shelf' : 'new shelf ↵') : null);
  return null;
}

/** Fixed layout: lay the case out at one width so shelf endings are kept, then scale to fit. */
export function scaledBookcase(root) {
  const sizer = el('div', { class: 'bc-sizer' }, root);
  let scale = 1;
  const fit = () => {
    root.style.transform = '';
    const natural = root.offsetWidth;
    const avail = sizer.parentElement?.clientWidth;
    scale = natural && avail ? Math.min(1, avail / natural) : 1;
    root.style.transform = scale < 1 ? `scale(${scale})` : '';
    sizer.style.width = `${Math.round(natural * scale)}px`;
    sizer.style.height = `${Math.round(root.offsetHeight * scale)}px`;
    return scale;
  };
  if ('ResizeObserver' in window) new ResizeObserver(() => { sizer.style.height = `${Math.round(root.offsetHeight * scale)}px`; }).observe(root);
  return { sizer, fit };
}
