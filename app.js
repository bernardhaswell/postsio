/* The site itself: four layouts of one library, the pages that open from them, and the posting queue.
   Springs, rubber band and drag come from UI Moments (MIT, see interaction.js). The stretching tab pill follows
   Affect UI's segmented control and the tooltip timing its tooltip (MIT, github.com/flohoeller/affectui). */
'use strict';
const $ = id => document.getElementById(id), root = document.documentElement;
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches, moving = () => !calm;
const touch = matchMedia('(pointer:coarse)').matches;
const LAYOUTS = {stack: ['Stack', 'Home'], queue: ['Queue', 'Posting days'], gallery: ['Gallery', 'See them all'], spot: ['Spotlight', 'One at a time']};
const COLOURS = {rose: 'Rose', dream: 'Blue', neon: 'Neon', riptide: 'Riptide', hot: 'Hot', fever: 'Fever'};
const KINDS = {posts: 'Posts', reports: 'Reports'}, SHOW = {todo: 'To post', used: 'Used', fav: 'Favourites', all: 'All'};
const ABOUT = {posts: 'Drafts with their image, text and first reply, ready to copy.', reports: 'Outlook articles, ready to move to Substack.'};
let lib, quiet = 0;                    // until this time a tap is the end of a swipe or drag, not a tap

/* ---------- what this device remembers ---------- */
const design = {v: 'stack', own: {stack: 'neon', queue: 'dream', gallery: 'rose', spot: 'riptide'}};   // each layout keeps its own colour
{
  const kept = store('posts-design');
  if (LAYOUTS[kept?.v]) design.v = kept.v;
  for (const v in design.own) if (COLOURS[kept?.own?.[v]]) design.own[v] = kept.own[v];
}
let used = store('posts-used') || {}, queue = store('posts-queue') || [];
const favs = new Set(store('posts-fav') || []);
const S = {tab: 'posts', set: 'all', topic: 'all', show: 'todo', spot: 0, sel: null, stale: false};
const setQueue = list => { queue = list; store('posts-queue', queue); };
function paint() {
  root.dataset.g = design.own[design.v];
  document.querySelector('[name=theme-color]').content = getComputedStyle(root).getPropertyValue('--bg').trim();
}
paint();

const post = id => lib.posts.find(p => p.id === id), report = id => lib.reports.find(r => r.id === id), findItem = id => post(id) || report(id);
const today = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-');
};
const niceDate = d => /^\d{4}-\d\d-\d\d$/.test(d) ? new Date(d + 'T12:00').toLocaleDateString('en-GB', {day: 'numeric', month: 'short'}) : '';
const usedOn = p => used[p.id] !== undefined ? used[p.id] : p.posted || '';     // a date, or '' when not used
const left = set => lib.posts.filter(p => p.set === set && !usedOn(p)).length;
function mark(id, value) {
  used[id] = value;
  store('posts-used', used);
  S.stale = true;
  const p = post(id), on = !!usedOn(p);
  document.querySelectorAll(`.shot[data-p="${id}"]`).forEach(e => e.classList.toggle('used', on));
  document.querySelectorAll(`[data-mark="${id}"]`).forEach(e => e.classList.toggle('ok', on));
  document.querySelectorAll(`[data-when="${id}"]`).forEach(e => { e.textContent = when(p); });
  setRoll('left-' + p.set, left(p.set));
}
const when = p => usedOn(p) ? `Used${niceDate(usedOn(p)) ? ' on ' + niceDate(usedOn(p)) : ''}` : 'Not used yet';
function takeMarks() {                 // #marks-used~queue~favourites carries them over from another device
  const m = location.hash.match(/^#marks-([\w.-]*)(?:~([\w.-]*)~([\w.-]*))?$/);
  if (!m) return;
  const [u, q, f] = [m[1], m[2], m[3]].map(s => (s || '').split('.').filter(post));
  for (const id of u) used[id] ||= today();
  store('posts-used', used);
  setQueue([...queue, ...q.filter(id => !queue.includes(id))].filter(id => !u.includes(id)));
  f.forEach(id => favs.add(id));
  store('posts-fav', [...favs]);
  history.replaceState(null, '', location.pathname);
  S.stale = true;
  toast(`Brought over ${u.length} used and ${q.length} queued`);
}

/* Same count as X: links are 23, most Latin text is 1, the rest (such as the euro sign) is 2. */
function xLength(text) {
  let n = 0;
  const rest = text.replace(/https?:\/\/\S+/g, () => { n += 23; return ''; });
  for (const c of rest) {
    const p = c.codePointAt(0);
    n += p <= 4351 || (p >= 8192 && p <= 8205) || (p >= 8208 && p <= 8223) || (p >= 8242 && p <= 8247) ? 1 : 2;
  }
  return n;
}
const link = (url, text) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;
const withLinks = text => text.split(/(https:\/\/\S+)/).map((part, i) =>
  i % 2 ? link(part, part.replace(/^https:\/\/(www\.)?/, '').replace(/^([^/]+\/).{6,}$/, '$1…')) : esc(part)).join('');
function markdown(text) {
  const inline = s => s.split(/(\[[^\]]+\]\(https:\/\/[^)\s]+\)|\*\*[^*]+\*\*)/).map(p => {
    const a = p.match(/^\[([^\]]+)\]\((https:.+)\)$/);
    return a ? link(a[2], a[1]) : p.startsWith('**') ? `<b>${esc(p.slice(2, -2))}</b>` : esc(p);
  }).join('');
  return text.split(/\n\n+/).map(b => b.startsWith('## ') ? `<h3>${inline(b.slice(3))}</h3>`
    : b.startsWith('- ') ? `<ul>${b.split(/^- /m).slice(1).map(l => `<li>${inline(l.trim())}</li>`).join('')}</ul>`
    : `<p>${inline(b)}</p>`).join('');
}

/* ---------- pictures ---------- */
/* An open page can be older than the site. When a file is gone, get the new list and use that. */
async function load(p, what) {
  try { return await openBlob(p[what]); }
  catch {
    await refresh();
    return openBlob((findItem(p.id) || p)[what]);
  }
}
const thumbs = new Map();              // path: address once opened, or the promise of it
function thumb(p) {
  const path = p.thumb.path;
  if (!thumbs.has(path)) thumbs.set(path, load(p, 'thumb').then(b => { const u = URL.createObjectURL(b); thumbs.set(path, u); return u; })
    .catch(e => { thumbs.delete(path); throw e; }));
  return thumbs.get(path);
}
const full = new Map();                // the last few full images, as {blob, url}
function fullImage(p) {
  const path = p.image.path, got = full.get(path) || load(p, 'image').then(blob => ({blob, url: URL.createObjectURL(blob)}))
    .catch(e => { full.delete(path); throw e; });
  full.delete(path); full.set(path, got);
  if (full.size > 6) { const [old, was] = full.entries().next().value; full.delete(old); was.then(f => URL.revokeObjectURL(f.url), () => {}); }
  return got;
}
const watch = view => new IntersectionObserver(list => list.forEach(async e => {
  if (!e.isIntersecting) return;
  e.target.watcher.unobserve(e.target);
  const p = findItem(e.target.dataset.id);
  try { const u = p && await thumb(p); if (u && !e.target.src) e.target.src = u; }   // the full picture may have come first
  catch { e.target.alt = 'Image didn’t load'; e.target.src = 'data:,'; }
}), {root: view, rootMargin: '600px'});
const watchers = {page: watch($('page')), app: watch(null)};
/* Every picture in the markup is <img data-id>. One opened before shows at once, the rest when they come near. */
new MutationObserver(() => document.querySelectorAll('img[data-id]:not([src])').forEach(i => {
  if (i.watcher) return;
  const p = findItem(i.dataset.id), known = p && thumbs.get(p.thumb.path);
  if (typeof known === 'string') { i.src = known; return; }
  i.watcher = i.closest('#page') ? watchers.page : watchers.app;
  i.watcher.observe(i);
})).observe(document.body, {childList: true, subtree: true});
async function sharpen(box, p) {       // the small picture first, then the full one in its place
  try {
    const {url} = await fullImage(p), i = new Image();
    i.src = url;
    await i.decode();
    const img = box.querySelector('.frame1 img');
    if (img?.dataset.id === p.id) img.src = url;
  } catch { toast('The full image didn’t load'); }
}

/* ---------- icons and moving parts ---------- */
const P = {copy: '<rect x="7" y="7" width="10" height="10" rx="2.6"/><path d="M13 7V5.4A2.4 2.4 0 0 0 10.6 3H5.4A2.4 2.4 0 0 0 3 5.4v5.2A2.4 2.4 0 0 0 5.4 13H7"/>', check: '<path d="m4 10.5 4 4 8-9"/>',
  heart: '<path d="M10 16.6S3 12.7 3 7.8A3.7 3.7 0 0 1 10 6a3.7 3.7 0 0 1 7 1.8c0 4.9-7 8.8-7 8.8Z"/>', list: '<path d="M7.5 5H17M7.5 10H17M7.5 15H17M3.4 5h.1M3.4 10h.1M3.4 15h.1"/>', plus: '<path d="M10 4v12M4 10h12"/>', back: '<path d="m12 4-6 6 6 6"/>', next: '<path d="m8 4 6 6-6 6"/>',
  dots: '<path d="M4.5 10h.1M10 10h.1M15.5 10h.1" stroke-width="3"/>', lock: '<rect x="4" y="9" width="12" height="8" rx="2.4"/><path d="M6.8 9V6.6a3.2 3.2 0 0 1 6.4 0V9"/>', filter: '<path d="M3 6h14M6 10h8M8.6 14h2.8"/>', down: '<path d="M10 3v9m-4-3.6 4 4 4-4M4 16.5h12"/>', x: '<path d="m5 5 10 10M15 5 5 15"/>', grip: '<path d="M4 7.5h12M4 12.5h12"/>',
  search: '<circle cx="8.8" cy="8.8" r="5.3"/><path d="m12.8 12.8 4.2 4.2"/>', out: '<path d="M7 5h8v8M15 5 5 15"/>', send: '<path d="M4 7h10l-3-3M16 13H6l3 3"/>', up: '<path d="M10 16V5m-4.5 4.5L10 5l4.5 4.5M4 2.5h12"/>', ring: '<circle cx="10" cy="10" r="6.6"/>'};
const svg = n => `<svg viewBox="0 0 20 20" aria-hidden="true">${P[n]}</svg>`;
const swap = (a, b) => `<span class="swap">${svg(a)}${svg(b)}</span>`;
const say = (a, b) => `<span class="say"><span>${a}</span><span>${b}</span></span>`;
const spin = '<svg class="spin" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8"/><path d="m6.4 10.3 2.5 2.5 4.8-5.4"/></svg>';

/* rolling numbers: every digit is a strip of 0 to 9 that slides */
const strip = '<b>0</b><b>1</b><b>2</b><b>3</b><b>4</b><b>5</b><b>6</b><b>7</b><b>8</b><b>9</b>';
const digits = n => [...String(n)].map(d => `<span style="transform:translateY(-${d}em)">${strip}</span>`).join('');
const roll = (name, n) => `<span class="roll" role="img" data-n="${name}" data-v="${n}" aria-label="${n}">${digits(n)}</span>`;
function setRoll(name, n) {
  document.querySelectorAll(`[data-n="${name}"]`).forEach(el => {
    if (el.dataset.v === String(n)) return;
    if (el.dataset.v.length !== String(n).length) el.innerHTML = digits(n);
    else [...String(n)].forEach((d, i) => { el.children[i].style.transform = `translateY(-${d}em)`; });
    el.dataset.v = n; el.setAttribute('aria-label', n);
  });
}
/* letters scramble, then settle one by one */
function decode(el) {
  if (!el || calm) return;
  const text = el.textContent, pool = 'abcdefghikmnopqrstuvxyz0123456789'; let f = 0;
  el.setAttribute('aria-label', text);
  const tick = setInterval(() => {
    const done = Math.floor(f++ / 2.2);
    el.textContent = [...text].map((c, i) => i < done || c === ' ' ? c : pool[Math.random() * pool.length | 0]).join('');
    if (done >= text.length) { clearInterval(tick); el.textContent = text; }
  }, 34);
}
/* one element grows into another: from is on screen now, to() finds it after the change */
function vt(change, from, to) {
  if (!document.startViewTransition || calm) { change(); return; }
  document.querySelectorAll('[style*="view-transition"]').forEach(e => { e.style.viewTransitionName = ''; });
  if (from) from.style.viewTransitionName = 'hero';
  const t = document.startViewTransition(() => { if (from) from.style.viewTransitionName = ''; change(); const el = to && to(); if (el) el.style.viewTransitionName = 'hero'; });
  t.ready.catch(() => {});
  t.finished.finally(() => document.querySelectorAll('[style*="view-transition"]').forEach(e => { e.style.viewTransitionName = ''; }));
}
/* a new colour spreads from the button */
function wipe(change, from) {
  if (!document.startViewTransition || calm) return change();
  const b = from.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2, r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  root.classList.add('wipe'); const t = document.startViewTransition(change);
  t.ready.then(() => root.animate({clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`]}, {duration: 620, easing: 'cubic-bezier(.4,0,.2,1)', pseudoElement: '::view-transition-new(root)'})).catch(() => {});
  t.finished.finally(() => root.classList.remove('wipe'));
}

/* ---------- pieces ---------- */
const shot = (p, big) => `<span class="shot ${usedOn(p) ? 'used' : ''}" data-p="${p.id}"><img data-id="${p.id}" alt="${big ? esc(p.title) : ''}"><span class="tag">Used</span></span>`;
const at = i => `background-position:${(i * 37 + 12) % 100}% ${(i * 53 + 20) % 100}%`;
const tile = (p, i) => `<button class="tile" style="--i:${i}" data-open="${p.id}">${shot(p)}<strong>${esc(p.title)}</strong></button>`;
const poster = (r, i, tag = 'button') => `<${tag} class="poster" style="--i:${i};${at(i)}" ${tag === 'button' ? `data-open="${r.id}"` : ''}><h3>${r.version ? `<span class="version">${esc(r.version)}</span>` : ''}${esc(r.title)}</h3><small>${r.words.toLocaleString('en-GB')} words, ${r.exhibits} charts and tables</small></${tag}>`;
const tabs = (name, items, now) => `<div class="tabs" role="group" data-tabs="${name}"><i class="still"></i>${Object.entries(items).map(([k, n]) => `<button data-tab="${k}" aria-pressed="${k === now}">${esc(n)}</button>`).join('')}</div>`;
const icon = (act, name, label) => `<button class="ic" data-act="${act}" data-tip="${label}" aria-label="${label}">${svg(name)}</button>`;
const queueBtn = () => `<button class="ic count" data-act="queue" data-tip="Queue" aria-label="Open the queue">${svg('list')}<span class="badge">${roll('queue', queue.length)}</span></button>`;
const designBtn = () => '<button class="look" data-act="design" aria-haspopup="true"><i></i><span>Design</span></button>';
const homeBar = first => `<div class="bar">${first || ''}<span class="sp"></span>${icon('search', 'search', 'Search')}${queueBtn()}${designBtn()}</div>`;
const copyBtn = (what, id, label, hit) => `<button class="btn ${hit ? 'hit' : ''}" data-copy="${what}" data-id="${id}">${swap('copy', 'check')}${say(label, 'Copied')}</button>`;
const saveBtn = id => `<button class="btn saver" data-save-image="${id}">${spin}<span class="dl">${svg('down')}</span><span>Save image</span></button>`;
const openX = `<a class="btn" href="https://x.com/compose/post" target="_blank" rel="noopener noreferrer">${svg('out')}Open X</a>`;
const heart = id => `<button class="ic heart" data-fav="${id}" aria-pressed="${favs.has(id)}" data-tip="Favourite" aria-label="Favourite">${svg('heart')}</button>`;
const add = id => `<button class="ic ${queue.includes(id) ? 'ok' : ''}" data-add="${id}" data-tip="Queue it" aria-label="Add to the queue, or take it off">${swap('plus', 'check')}</button>`;
const showing = p => S.show === 'all' || (S.show === 'fav' ? favs.has(p.id) : !!usedOn(p) === (S.show === 'used'));
const chosen = () => lib.posts.filter(p => (S.set === 'all' || p.set === S.set) && (S.topic === 'all' || p.topics.includes(S.topic)) && showing(p));
const setNames = () => Object.fromEntries(lib.sets.map(s => [s.id, s.name])), allSets = () => ({all: 'All', ...setNames()});
const nothing = () => `<p class="none">${{todo: 'Nothing left to post here.', used: 'Nothing used here yet. Posts you mark as used show up in this list.', fav: 'No favourites here yet. Tap the heart on a post to keep it.', all: 'No posts match.'}[S.show]}</p>`;
const tiles = list => `<div class="grid stagger" data-list>${list.map(tile).join('') || nothing()}</div>`;
const posters = () => `<div class="grid posters stagger" data-list>${lib.reports.map((r, i) => poster(r, i)).join('')}</div>`;

/* ---------- the queue ---------- */
const row = id => { const p = post(id); return `<li class="row ${S.sel === id ? 'sel' : ''}" data-row="${id}"><div class="under"><button data-use="${id}">${svg('check')}Used</button><button data-drop="${id}">${svg('x')}Remove</button></div>
  <div class="face"><button class="open" data-open="${id}">${shot(p)}<strong>${esc(p.title)}</strong></button><button class="ic" data-more="${id}" aria-label="More">${svg('dots')}</button><span class="grip" aria-hidden="true">${svg('grip')}</span></div></li>`; };
const queueList = () => queue.length ? `<ul class="rows" data-list>${queue.map(row).join('')}</ul><button class="btn hold" data-act="clear"><span>Hold to clear the queue</span>${svg('check')}</button>`
  : '<p class="none">Nothing queued. Tap the plus on a post to line it up.</p>';
const nextCard = () => {
  const p = post(queue[0]);
  if (!p) return `<div class="idle"><h2>Nothing queued</h2><p>Line up a few posts, then work through them here.</p>${lib.posts.some(x => !usedOn(x)) ? '<button class="btn hit" data-act="fill">Line up the next five</button>' : ''}</div>`;
  return `<div class="in"><button data-open="${p.id}" aria-label="Open the post">${shot(p)}</button><div><h2>${esc(p.title)}</h2><p>${esc(setNames()[p.set])}</p></div></div>
    <div class="steps">${copyBtn('text', p.id, 'Copy post')}${saveBtn(p.id)}${openX}${copyBtn('reply', p.id, 'First reply')}</div><button class="btn hit" data-act="posted">${svg('check')}Posted, next one</button>`;
};
function drawQueue() {
  document.querySelectorAll('[data-queue]').forEach(e => { e.innerHTML = queueList(); });
  if ($('next')) { $('next').innerHTML = nextCard(); $('upnext').hidden = !queue.length; }
  setRoll('queue', queue.length);
  if (queue[0] && design.v === 'queue') fullImage(post(queue[0])).catch(() => {});     // ready to save when it's tapped
}
function fill() {                      // the next in the suggested order, one set after the other
  const lines = lib.sets.map(s => lib.posts.filter(p => p.set === s.id && !usedOn(p) && !queue.includes(p.id))), list = [];
  for (let i = 0; list.length < 5 && lines.some(l => l[i]); i++) for (const l of lines) if (l[i] && list.length < 5) list.push(l[i].id);
  setQueue([...queue, ...list]);
  drawQueue(); syncAdd(); pulse();
}
const syncAdd = () => document.querySelectorAll('[data-add]').forEach(b => b.classList.toggle('ok', queue.includes(b.dataset.add)));
const pulse = () => document.querySelectorAll('.badge').forEach(b => { b.classList.remove('pulse'); b.offsetWidth; b.classList.add('pulse'); });
function enqueue(id) {
  const has = queue.includes(id);
  setQueue(has ? queue.filter(x => x !== id) : [...queue, id]);
  drawQueue(); syncAdd(); pulse();
  if (has) toast('Taken off the queue');
}
function drop(id, use) {
  const old = [...queue], was = used[id], rows = document.querySelectorAll(`[data-row="${id}"]`);
  if (use) mark(id, today());
  setQueue(queue.filter(x => x !== id));
  setRoll('queue', queue.length); syncAdd();
  let n = 0;
  rows.forEach(r => {
    if (calm || !r.offsetHeight) return;
    n++; r.style.pointerEvents = 'none';
    r.animate([{opacity: 1}, {opacity: 0}], {duration: 180, fill: 'forwards'}).finished
      .then(() => r.animate([{height: r.offsetHeight + 'px', marginBottom: '8px'}, {height: 0, marginBottom: 0}], {duration: 240, easing: 'cubic-bezier(.3,0,.1,1)', fill: 'forwards'}).finished).then(drawQueue);
  });
  if (!n) drawQueue();
  toast(use ? 'Marked as used' : 'Removed', () => { setQueue(old); if (use) mark(id, was === undefined ? '' : was); drawQueue(); syncAdd(); });
}

/* ---------- the four layouts ---------- */
const reel = () => S.tab === 'reports' ? lib.reports : chosen();
const V = {
  gallery: () => `<div class="v-gallery"><section class="hero">${homeBar()}<h1>${KINDS[S.tab]}</h1><p>${ABOUT[S.tab]}</p></section>
    <div class="tools">${tabs('tab', KINDS, S.tab)}<button class="btn" data-act="filter" ${S.tab === 'reports' ? 'hidden' : ''}>${svg('filter')}Filter</button></div><div id="main">${S.tab === 'reports' ? posters() : tiles(chosen())}</div></div>`,
  stack: () => `<div class="v-stack">${homeBar()}<h1>Library</h1><div class="pile stagger">${[...lib.sets, {id: 'reports', name: 'Reports'}].map((s, i) => {
    const isR = s.id === 'reports', l = isR ? lib.reports : lib.posts.filter(p => p.set === s.id);
    return `<button class="leaf" style="--i:${i};${at(i)}" data-set="set-${s.id}"><h2>${esc(s.name)}</h2><p>${isR ? `${l.length} articles` : `${roll('left-' + s.id, left(s.id))} of ${l.length} to post`}</p><span class="fan">${l.slice(0, 3).map(x => `<img data-id="${x.id}" alt="">`).join('')}</span></button>`; }).join('')}</div></div>`,
  spot: () => { const l = reel(); return `<div class="v-spot"><div class="hero"></div>${homeBar(tabs('tab', KINDS, S.tab))}
    ${S.tab === 'posts' ? `<div class="mid">${tabs('set', allSets(), S.set)}</div>` : ''}<div class="reel" tabindex="0" aria-label="Swipe through" data-list>${l.map((x, i) => `<button data-open="${x.id}">${S.tab === 'posts' ? shot(x) : poster(x, i, 'span')}</button>`).join('')}</div><div class="now" id="now"></div></div>`; },
  queue: () => `<div class="v-queue"><div class="side">${homeBar('<h1>Queue</h1>')}<section class="next hero" id="next">${nextCard()}</section>
    <section class="list" id="upnext" ${queue.length ? '' : 'hidden'}><h2>Up next <span>${roll('queue', queue.length)}</span></h2><div data-queue>${queueList()}</div></section>
    <section class="list"><h2>Add more</h2><div class="picks">${tabs('tab', KINDS, S.tab)}<div id="pickset">${pickSet()}</div></div><div id="main">${pickList()}</div></section></div>
    <aside class="pane"><div class="frame" id="pane"></div></aside></div>`
};
const pickSet = () => S.tab === 'posts' ? tabs('set', allSets(), S.set) : '';
const pickList = () => S.tab === 'reports' ? `<ul data-list>${lib.reports.map((r, i) => `<li class="row"><div class="face"><button class="open" data-open="${r.id}"><span class="shot poster" style="${at(i)}"></span><strong>${esc(r.title)}${r.version ? `<span class="version">${esc(r.version)}</span>` : ''}</strong></button></div></li>`).join('')}</ul>`
  : `<ul data-list>${chosen().map(p => `<li class="row"><div class="face"><button class="open" data-open="${p.id}">${shot(p)}<strong>${esc(p.title)}</strong></button>${add(p.id)}</div></li>`).join('')}</ul>${chosen().length ? '' : nothing()}`;
const wide = () => design.v === 'queue' && matchMedia('(min-width:960px)').matches;

function draw(hello) {
  paint();
  S.stale = false;
  $('app').innerHTML = V[design.v]();
  if (!hello) $('app').querySelectorAll('.stagger').forEach(e => e.classList.remove('stagger'));
  glide(true);
  if (design.v === 'spot') startReel();
  if (design.v === 'queue') { S.sel = post(S.sel) ? S.sel : queue[0] || lib.posts[0].id; drawPane(); drawQueue(); }
  if (hello) decode($('app').querySelector('h1:not(#spott)'));
}
function drawMain(hello) {
  const m = $('main');
  if (!m) return draw();
  if (design.v === 'queue') { $('pickset').innerHTML = pickSet(); glide(true); }
  m.innerHTML = design.v === 'queue' ? pickList() : S.tab === 'reports' ? posters() : tiles(chosen());
  if (!hello) m.querySelectorAll('.stagger').forEach(e => e.classList.remove('stagger'));
}
function glide(still) {                // the highlight slides to the pressed tab
  document.querySelectorAll('.tabs').forEach(t => {
    const b = t.querySelector('[aria-pressed=true]'), i = t.querySelector('i');
    if (!b) return;
    if (still || !t.dataset.set) i.classList.add('still');
    i.dataset.dir = b.offsetLeft >= parseFloat(i.style.left || 0) ? 'right' : 'left'; i.style.left = b.offsetLeft + 'px'; i.style.right = t.scrollWidth - b.offsetLeft - b.offsetWidth + 'px';
    if (t.scrollWidth > t.clientWidth + 2) { i.style.right = 'auto'; i.style.width = b.offsetWidth + 'px'; t.scrollTo({left: b.offsetLeft - t.clientWidth / 2 + b.offsetWidth / 2, behavior: still ? 'auto' : 'smooth'}); }
    else i.style.width = '';
    t.dataset.set = 1; requestAnimationFrame(() => requestAnimationFrame(() => i.classList.remove('still')));
  });
}

/* carousel: the middle card is the biggest */
let measure = () => {};
function startReel() {
  const r = document.querySelector('.reel'), l = [...r.children], items = reel(); let now = -1, wait = 0, mids = [], w = 1;
  S.spot = Math.max(0, Math.min(l.length - 1, S.spot));
  const tell = i => {
    if (i === now) return;
    now = S.spot = i;
    const x = items[i], n = String(i + 1).padStart(2, '0');
    if (!$('spotn')) $('now').innerHTML = `<h1 id="spott"></h1><p id="spotn">${roll('spot', n)} of ${l.length}</p><div class="do"></div>`;
    $('spott').textContent = x.title; setRoll('spot', n);
    $('now').querySelector('.do').innerHTML = S.tab === 'posts' ? heart(x.id) + copyBtn('text', x.id, 'Copy post', true) + add(x.id) : `<button class="btn hit" data-open="${x.id}">Read it</button>`;
  };
  const step = () => {
    wait = 0;
    const mid = r.scrollLeft + r.clientWidth / 2; let best = 0, near = 1e9;
    l.forEach((c, i) => {
      const d = (mids[i] - mid) / w, a = Math.min(Math.abs(d), 2);
      if (Math.abs(d) < near) { near = Math.abs(d); best = i; }
      if (a === 2 && c.far) return;    // off screen already
      c.far = a === 2;
      c.style.transform = calm ? '' : `translateX(${-Math.max(-2, Math.min(2, d)) * 5}%) scale(${1 - Math.min(a, 1.3) * .17}) rotate(${Math.max(-1, Math.min(1, d)) * 2.2}deg)`;
      c.style.zIndex = 9 - Math.round(a * 3);
    });
    tell(best);
  };
  measure = () => { if (!l.length || !r.isConnected) return; w = l[0].offsetWidth; mids = l.map(c => c.offsetLeft + w / 2); l.forEach(c => { c.far = false; }); step(); };
  r.onscroll = () => { wait = wait || requestAnimationFrame(step); };
  r.onkeydown = e => { const k = {ArrowLeft: -1, ArrowRight: 1}[e.key]; if (k) { e.preventDefault(); l[Math.max(0, Math.min(l.length - 1, S.spot + k))].scrollIntoView({inline: 'center', block: 'nearest', behavior: 'smooth'}); } };
  if (!l.length) { $('now').innerHTML = `<h1>${{todo: 'All posted', used: 'Nothing used yet', fav: 'No favourites yet', all: 'Nothing here'}[S.show]}</h1>`; return; }
  r.scrollLeft = l[S.spot].offsetLeft + l[S.spot].offsetWidth / 2 - r.clientWidth / 2;
  measure();
}

/* ---------- pages that open from a card ---------- */
let shown = '', seq = [];              // the open page, and the list its arrows walk through
const spots = {};                      // how far each page was scrolled, for coming back
const arrows = id => { const i = seq.indexOf(id); return [[-1, 'back', 'Previous'], [1, 'next', 'Next']].map(([d, n, label]) =>
  `<button class="ic" data-step="${d}" data-tip="${label}" aria-label="${label}" ${seq[i + d] ? '' : 'disabled'}>${svg(n)}</button>`).join(''); };
const topBar = (mid = '') => `<div class="bar">${`<button class="ic" data-act="back" data-tip="Back" aria-label="Back">${svg('x')}</button>`}<span class="sp"></span>${mid}</div>`;
const postBody = p => { const n = xLength(p.text); return `<div class="post"><button class="frame1" data-zoom="${p.id}" style="${at(p.order)}" aria-label="See the image full size">${shot(p, true)}</button><div><h1>${esc(p.title)}</h1>
  <p class="meta">${esc([`No. ${p.order} in ${setNames()[p.set]}`, ...p.topics.filter(t => t !== setNames()[p.set])].join(', '))}. <span data-when="${p.id}">${when(p)}</span></p>
  <div class="acts">${copyBtn('text', p.id, 'Copy post', true)}${saveBtn(p.id)}${openX}<button class="btn" data-copy-image="${p.id}">${swap('copy', 'check')}${say('Copy image', 'Copied')}</button>
    <button class="btn ${usedOn(p) ? 'ok' : ''}" data-mark="${p.id}">${swap('ring', 'check')}${say('Mark used', 'Used')}</button><span class="pair">${heart(p.id)}${add(p.id)}</span></div>
  <section class="text"><h2>Post <small class="${n > 280 ? 'over' : ''}">${n} of 280</small></h2><p>${withLinks(p.text)}</p></section>
  <section class="text"><h2>First reply <button class="ic" data-copy="reply" data-id="${p.id}" data-tip="Copy" aria-label="Copy the first reply">${swap('copy', 'check')}</button></h2><p>${withLinks(p.reply)}</p></section>
  <section class="notes"><h2>What this makes public</h2><p>${esc(p.public)}</p>${p.weak ? `<h2>Weak spots</h2>${p.weak.split('\n\n').map(w => `<p>${esc(w)}</p>`).join('')}` : ''}</section></div></div>`; };
const setList = id => tiles(lib.posts.filter(p => p.set === id && showing(p)));
const page = {
  post: p => topBar(arrows(p.id) + queueBtn()) + postBody(p),
  report: r => `${topBar(`${arrows(r.id)}<button class="btn" id="open-move" type="button">Move to Substack</button>`)}<section class="cover hero"><h1>${esc(r.title)}</h1><p>${esc(r.deck)}</p>${r.version ? `<p><span class="version">${esc(r.version)}</span></p>` : ''}</section><div class="desk" id="desk"><p class="none">Opening…</p></div>`,
  set: s => { const isR = s === 'reports', set = lib.sets.find(x => x.id === s); return `<div class="setpage">${topBar(isR ? '' : queueBtn())}<section class="cover hero"><h1>${isR ? 'Reports' : esc(set.name)}</h1></section>
    ${isR ? posters() : `<div class="tools">${tabs('show', SHOW, S.show)}</div>${set.notes ? `<details><summary>Notes on this set</summary><div class="md">${markdown(set.notes)}</div></details>` : ''}<div id="setlist" data-of="${s}">${setList(s)}</div>`}</div>`; },
  search: () => `${topBar()}<div class="find"><label>${svg('search')}<input id="q" type="search" placeholder="Search posts and reports" aria-label="Search posts and reports" autocomplete="off" enterkeyhint="search" value="${esc(S.q || '')}"></label></div><div id="hits">${hits()}</div>`
};
function hits() {
  const words = (S.q || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return '<p class="none">Try a company, a chip or a year. Used posts are searched too.</p>';
  const match = x => words.every(w => x.find.includes(w)), posts = lib.posts.filter(match), reports = lib.reports.filter(match);
  return `${reports.length ? `<div class="grid posters" data-list>${reports.map((r, i) => poster(r, i)).join('')}</div>` : ''}${posts.length ? `<div class="grid" data-list>${posts.map(tile).join('')}</div>` : ''}` || '<p class="none">Nothing has all of those words. Try fewer.</p>';
}
function route() {
  const h = location.hash.slice(1), set = h === 'reports' ? 'set-reports' : h;
  return findItem(h) || h === 'search' || set === 'set-reports' || lib.sets.some(s => 'set-' + s.id === set) ? set : '';
}
const kind = id => post(id) ? 'post' : report(id) ? 'report' : id === 'search' ? 'search' : 'set';
function render(id, back) {
  const el = $('page'), k = id && kind(id);
  if (shown) spots[shown] = el.scrollTop;
  shown = id;
  dropSheet(); closeDialog(); closeMenu(); closeZoom();
  el.style.transform = el.style.borderRadius = '';
  el.hidden = !id; document.body.style.overflow = id ? 'hidden' : ''; $('app').inert = !!id;
  if (!id) { el.innerHTML = ''; if (S.stale) { S.stale = false; design.v === 'spot' ? draw() : design.v !== 'stack' && drawMain(); } return; }
  if ((k === 'post' || k === 'report') && !seq.includes(id)) seq = (k === 'post' ? lib.posts.filter(p => p.set === post(id).set) : lib.reports).map(x => x.id);
  el.dataset.kind = k;
  el.innerHTML = page[k](k === 'set' ? id.slice(4) : findItem(id));
  if (back) el.querySelectorAll('.stagger').forEach(e => e.classList.remove('stagger'));
  glide(true);
  el.scrollTop = back && spots[id] || 0;
  if (k === 'post') sharpen(el, post(id));
  if (k === 'report') drawReport(report(id)).then(() => { if (back && shown === id) el.scrollTop = spots[id] || 0; });
  if (k !== 'search') el.focus({preventScroll: true});
}

const grown = () => $('page').querySelector('.frame1 .shot,.cover');
const source = id => [...(shown ? $('page') : $('app')).querySelectorAll(`[data-open="${id}"],[data-set="${id}"]`)].find(e => { const b = e.getBoundingClientRect(); return b.width && b.bottom > 0 && b.top < innerHeight; });
const face = el => el && (el.querySelector('.shot') || el);
function open(id, el) {
  if (wide() && post(id) && !shown) {
    S.sel = id;
    document.querySelectorAll('.row').forEach(r => r.classList.toggle('sel', r.dataset.row === id));
    vt(drawPane, face(el), () => $('pane').querySelector('.shot'));
    return;
  }
  history.pushState({n: (history.state?.n || 0) + 1}, '', '#' + id);
  if (id === 'search') { render(id); $('q').focus(); return; }          // the phone keyboard opens only straight from the tap
  vt(() => render(id), face(el), grown);
}
function back() {
  if (history.state?.n) return history.back();
  history.replaceState(null, '', '#library');
  leave();
}
function leave(plain) {                // the address changed: show what it says
  const id = route(), old = shown;
  if (id === old) return;
  const go = () => render(id, true);
  if (plain) go(); else vt(go, old && grown(), () => old && face(source(old)) || (id && !old ? grown() : null));
}
function step(d) {
  const id = seq[seq.indexOf(shown) + d];
  if (!id) return;
  history.replaceState(history.state, '', '#' + id);
  vt(() => render(id), null, null);
}
addEventListener('popstate', e => { if (!lib) return; takeMarks(); leave(e.hasUAVisualTransition); if (S.stale && !shown) { S.stale = false; draw(); } });
function drawPane() { const p = post(S.sel); if (p && $('pane')) { $('pane').innerHTML = postBody(p); $('pane').scrollTop = 0; if (wide()) sharpen($('pane'), p); } }
/* on a phone, pull a page down from its top and it shrinks back into its card */
{
  const el = $('page'); let y0 = null, dy = 0, last = [], pulling = false;
  const pull = springValue([0], ([y]) => { el.style.transform = y ? `translateY(${y * .55}px) scale(${1 - Math.min(y, 400) / 2600})` : ''; el.style.borderRadius = y > 1 ? `${Math.min(36, y / 3)}px` : ''; }, moving);
  el.addEventListener('touchstart', e => { y0 = el.scrollTop <= 0 && e.touches.length === 1 && !e.target.closest('.move,input') ? e.touches[0].clientY : null; pulling = false; last = []; }, {passive: true});
  el.addEventListener('touchmove', e => { if (y0 === null) return; dy = e.touches[0].clientY - y0; if (!pulling && dy < 8) { if (dy < -4) y0 = null; return; } pulling = true; if (e.cancelable) e.preventDefault(); last.push([dy, e.timeStamp]); if (last.length > 5) last.shift(); pull.set([Math.max(0, dy)]); }, {passive: false});
  const end = () => { if (!pulling) return; pulling = false; const v = last.length > 1 ? (last.at(-1)[0] - last[0][0]) / Math.max(.008, (last.at(-1)[1] - last[0][1]) / 1000) : 0; quiet = Date.now() + 80; if (dy + v * .15 > 150) back(); else pull.to([0], [v]); };
  el.addEventListener('touchend', end); el.addEventListener('touchcancel', end);
}

/* ---------- full size picture ---------- */
let zoomFrom = null;
function zoom(url, alt, from) {
  zoomFrom = from;
  $('zoom').innerHTML = `<img alt="${esc(alt)}" src="${url}"><button type="button">Close</button>`;
  $('zoom').hidden = false;
  $('zoom').scrollTo(0, 0);
  $('zoom').querySelector('button').focus();
}
function closeZoom() { if ($('zoom').hidden) return; $('zoom').hidden = true; $('zoom').innerHTML = ''; zoomFrom?.focus({preventScroll: true}); }
$('zoom').onclick = closeZoom;

/* ---------- notices sit on top of each other ---------- */
let toasts = [];
function toast(text, undo) {
  const el = document.createElement('div'); el.className = 'toast new'; el.innerHTML = `<span>${esc(text)}</span>${undo ? '<button>Undo</button>' : ''}`;
  const pile = () => toasts.forEach((t, k) => { t.style.setProperty('--k', k); t.style.opacity = k > 2 ? 0 : ''; });
  const bye = () => { el.classList.add('out'); toasts = toasts.filter(t => t !== el); pile(); setTimeout(() => el.remove(), 320); };
  if (undo) el.querySelector('button').onclick = () => { undo(); bye(); };
  const slide = springValue([0], ([x]) => { el.style.setProperty('--x', x + 'px'); }, moving); let x0 = 0;
  bindDrag(el, {horizontal: true, start: e => { if (e.target.closest('button')) return false; x0 = e.clientX; }, move: e => slide.set([e.clientX - x0]), end: (e, {vx}) => { const x = slide.value[0]; if (Math.abs(x + vx * .15) > 110) { slide.to([x < 0 ? -460 : 460], [vx]); bye(); } else slide.to([0], [vx]); }});
  toasts.unshift(el); $('toasts').append(el); pile(); el.offsetWidth; el.classList.remove('new'); setTimeout(bye, undo ? 5200 : 3000);
}

/* ---------- menus grow out of the button that opened them ---------- */
let menuFrom = null, subs = null, openSub = null;
function popup(from, html, cls) {
  const m = $('menu'), b = from.getBoundingClientRect(); menuFrom = from; openSub = null;
  m.className = cls; m.innerHTML = html;
  m.hidden = false; m.style.animation = 'none'; const w = m.offsetWidth, h = m.offsetHeight, up = b.bottom + h + 20 > innerHeight && b.top > h;
  const x = Math.max(10, Math.min(innerWidth - w - 10, b.right - w)), y = up ? b.top - h - 8 : b.bottom + 8;
  m.style.left = x + 'px'; m.style.top = up ? 'auto' : y + 'px'; m.style.bottom = up ? innerHeight - b.top + 8 + 'px' : 'auto'; m.style.maxHeight = up ? '' : innerHeight - y - 10 + 'px'; m.style.transformOrigin = `${b.left + b.width / 2 - x}px ${up ? '100%' : '0'}`; m.style.animation = '';
}
function menu(from, items) {
  subs = items;
  popup(from, items.map((x, i) => `<div data-item="${i}"><button ${x.sub ? 'aria-expanded="false"' : ''} class="${x.on ? 'on' : ''}">${x.icon || ''}<span>${esc(x.name)}</span>${x.sub ? svg('next') : ''}</button></div>`).join(''), 'plain');
}
function closeMenu() { $('menu').hidden = true; menuFrom = null; openSub = null; }
function showSub(i) {
  if (openSub === i) return; openSub = i; const m = $('menu'); m.querySelectorAll('.sub').forEach(s => s.remove()); m.querySelectorAll('[aria-expanded]').forEach(b => b.setAttribute('aria-expanded', 'false'));
  const x = subs[i]; if (!x?.sub) return; const d = m.children[i]; d.firstElementChild.setAttribute('aria-expanded', 'true');
  const s = document.createElement('div'); s.className = 'sub'; s.innerHTML = x.sub.map((y, j) => `<button data-sub="${i}-${j}" class="${y.on ? 'on' : ''}"><span>${esc(y.name)}</span></button>`).join(''); d.append(s);
  if (innerWidth > 700 && s.getBoundingClientRect().right > innerWidth - 8) s.classList.add('left');
}
/* safe triangle: heading for the open submenu keeps it open, even across other items */
let last = null, later = 0;
$('menu').addEventListener('pointermove', e => {
  if (e.pointerType !== 'mouse' || innerWidth <= 700 || !$('menu').classList.contains('plain')) return;
  const item = e.target.closest('[data-item]'), here = {x: e.clientX, y: e.clientY}, s = $('menu').querySelector('.sub'); clearTimeout(later);
  if (item && !e.target.closest('.sub') && +item.dataset.item !== openSub) {
    const go = () => showSub(+item.dataset.item);
    if (s && last && toward(last, here, s.getBoundingClientRect(), s.classList.contains('left'))) later = setTimeout(go, 260); else go();
  }
  last = here;
});
function toward(a, p, box, left) {
  const ex = left ? box.right : box.left, B = {x: ex, y: box.top - 12}, C = {x: ex, y: box.bottom + 12}, A = {x: a.x + (left ? 4 : -4), y: a.y};
  const side = (u, v) => (v.x - u.x) * (p.y - u.y) - (v.y - u.y) * (p.x - u.x), d = [side(A, B), side(B, C), side(C, A)];
  return p.x !== a.x && (d.every(n => n >= 0) || d.every(n => n <= 0));
}
$('menu').addEventListener('click', e => {
  const sub = e.target.closest('[data-sub]'), item = e.target.closest('[data-item]'), b = e.target.closest('button');
  if (sub) { const [i, j] = sub.dataset.sub.split('-'), run = subs[i].sub[j].run; closeMenu(); run(); }
  else if (item) { const x = subs[+item.dataset.item]; if (x.sub) showSub(openSub === +item.dataset.item && innerWidth <= 700 ? -1 : +item.dataset.item); else { closeMenu(); x.run(); } }
  else if (b?.dataset.layout) setLayout(b.dataset.layout);
  else if (b?.dataset.colour) setColour(b.dataset.colour, b);
  else if (b?.dataset.act === 'carry') { closeMenu(); carry(); }
  else if (b?.dataset.act === 'lock') lockNow();
});
const pick = (name, items) => Object.entries(items).map(([k, label]) => ({name: label, on: S[name] === k, run() { S[name] = k; drawMain(true); }}));
const filters = () => [{name: 'Set', sub: pick('set', allSets())}, {name: 'Topic', sub: pick('topic', {all: 'All', ...Object.fromEntries([...lib.topics].sort().map(t => [t, t]))})}, {name: 'Show', sub: pick('show', SHOW)},
  {name: 'Clear filters', run() { Object.assign(S, {set: 'all', topic: 'all', show: 'todo'}); drawMain(true); }}];

/* ---------- the design menu ---------- */
const mini = {stack: '<rect x="8" y="4" width="40" height="22" rx="5"/><rect x="8" y="13" width="40" height="22" rx="5"/><rect x="8" y="22" width="40" height="18" rx="5" class="hot"/>',
  queue: '<rect x="8" y="4" width="40" height="15" rx="5" class="hot"/><rect x="8" y="23" width="40" height="7" rx="3.5"/><rect x="8" y="33" width="40" height="7" rx="3.5"/>',
  gallery: '<rect x="8" y="4" width="18" height="17" rx="4" class="hot"/><rect x="30" y="4" width="18" height="17" rx="4"/><rect x="8" y="24" width="18" height="17" rx="4"/><rect x="30" y="24" width="18" height="17" rx="4"/>',
  spot: '<rect x="2" y="10" width="14" height="24" rx="4"/><rect x="40" y="10" width="14" height="24" rx="4"/><rect x="16" y="4" width="24" height="36" rx="5" class="hot"/>'};
const panel = () => `<h3>Layout</h3><div class="lays">${Object.entries(LAYOUTS).map(([k, [name, what]]) => `<button data-layout="${k}" aria-pressed="${design.v === k}"><svg viewBox="0 0 56 44" aria-hidden="true">${mini[k]}</svg><b>${name}</b><small>${what}</small></button>`).join('')}</div>
  <h3>Colour</h3><div class="cols">${Object.entries(COLOURS).map(([k, name]) => `<button data-colour="${k}" aria-pressed="${design.own[design.v] === k}"><i style="background-image:url(img/${k}-small.jpg)"></i>${name}</button>`).join('')}</div>
  <div class="more"><button data-act="carry">${svg('send')}Take marks and queue to another device</button>${locked ? `<button data-act="lock">${svg('lock')}Lock</button>` : ''}</div>`;
const pressed = (name, k) => $('menu').querySelectorAll(`[data-${name}]`).forEach(b => b.setAttribute('aria-pressed', b.dataset[name] === k));
function setLayout(v) {                // the menu stays open, so several can be tried in a row
  if (v === design.v) return;
  design.v = v; store('posts-design', design);
  Object.assign(S, {set: 'all', topic: 'all', spot: 0});
  pressed('layout', v); pressed('colour', design.own[v]);
  vt(() => { scrollTo(0, 0); draw(true); });
}
function setColour(k, from) {
  design.own[design.v] = k; store('posts-design', design);
  pressed('colour', k);
  const big = new Image();             // have the picture ready before it spreads
  big.src = `img/${k}.jpg`;
  big.decode().catch(() => {}).then(() => { if (design.own[design.v] === k) wipe(paint, from); });
}
function carry() {
  const ids = [lib.posts.filter(usedOn).map(p => p.id), queue, [...favs]];
  if (!ids.flat().length) return toast('Nothing to take over yet');
  copy(`${location.href.split('#')[0]}#marks-${ids.map(l => l.join('.')).join('~')}`, null, 'Link copied. Open it on the other device.');
}
async function lockNow() { await keyShelf(s => s.delete('key')).catch(() => {}); location.reload(); }

/* ---------- copy and save ---------- */
const flash = b => { b.classList.add('ok'); setTimeout(() => b.classList.remove('ok'), 1600); };
async function copy(text, b, said) {
  try { await navigator.clipboard.writeText(text); } catch { toast('Couldn’t copy. Select the text instead.'); return false; }
  if (b) flash(b);
  if (said && !b?.querySelector('.say')) toast(said);
  return true;
}
async function copyImage(p, b) {
  try { await navigator.clipboard.write([new ClipboardItem({'image/png': fullImage(p).then(f => f.blob)})]); flash(b); }
  catch { toast('Couldn’t copy the image. Use Save image.'); }
}
async function save(name, blob, what, silent) {       // true once it's saved or shared
  const file = new File([blob], name, {type: blob.type});
  if (touch && navigator.canShare?.({files: [file]})) {
    try { await navigator.share({files: [file]}); return true; }
    catch (e) { if (e.name !== 'AbortError') toast(e.name === 'NotAllowedError' ? 'It’s ready now. Tap once more.' : what + ' wasn’t saved'); return false; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  if (!silent) toast(what + ' saved');
  return true;
}
async function saveImage(p, b) {       // the spinner closes into a circle and draws its tick
  if (b.classList.contains('busy')) return;
  b.classList.add('busy');
  let ok = false;
  try { ok = await save(p.id + '.png', (await fullImage(p)).blob, 'The image', true); } catch { toast('The image didn’t load. Try again.'); }
  b.classList.remove('busy');
  if (ok) { b.classList.add('fin'); setTimeout(() => b.classList.remove('fin'), 1900); }
}

/* ---------- dialog ---------- */
function dialog(html) {
  $('dialog').innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`; $('dialog').hidden = false;
  const s = $('dialog').firstElementChild; let y0 = 0;
  const drop = springValue([0], ([y]) => { s.style.transform = y ? `translateY(${y}px)` : ''; }, moving);
  bindDrag(s.querySelector('header'), {start: e => { if (e.target.closest('button')) return false; y0 = e.clientY; s.style.animation = 'none'; }, move: e => drop.set([rubberBand(e.clientY - y0, 0, 900, 30)]), end: (e, {vy}) => { if (drop.value[0] + vy * .15 > 130) closeDialog(); else drop.to([0], [vy]); }});
  s.querySelector('[data-act=shut]').focus({preventScroll: true});
}
const closeDialog = () => { $('dialog').hidden = true; $('dialog').innerHTML = ''; };

/* ---------- taps and keys ---------- */
const ACT = {
  queue: () => dialog(`<header><h2>Queue</h2><button class="ic" data-act="shut" aria-label="Close">${svg('x')}</button></header><div data-queue>${queueList()}</div>`),
  shut: closeDialog, back, fill,
  search: () => open('search'),
  filter: b => menu(b, filters()),
  design: b => popup(b, panel(), 'panel'),
  posted: () => { if (queue[0]) drop(queue[0], true); }
};
function tab(b) {
  const t = b.parentElement, name = t.dataset.tabs, k = b.dataset.tab;
  t.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b));
  glide();
  if (S[name] === k) return;
  S[name] = k;
  if (name === 'show') { S.stale = true; const l = $('setlist'); l.innerHTML = setList(l.dataset.of); return; }
  S.spot = 0;
  if (design.v === 'spot') { setTimeout(() => vt(() => draw()), 240); return; }
  drawMain(true);
  if (design.v === 'gallery') {
    const h = document.querySelector('.v-gallery h1');
    h.textContent = KINDS[S.tab]; decode(h);
    document.querySelector('.v-gallery .hero p').textContent = ABOUT[S.tab];
    document.querySelector('[data-act=filter]').hidden = S.tab === 'reports';
  }
}
document.addEventListener('click', e => {
  if (Date.now() < quiet) { e.preventDefault(); return; }
  if (!$('menu').hidden && !e.target.closest('#menu')) { const same = menuFrom?.contains(e.target) || $('menu').className === 'panel' && e.target.closest('[data-act=design]'); closeMenu(); if (same) return; }
  if (e.target === $('dialog')) return closeDialog();
  const b = e.target.closest('button'); if (!b || b.closest('#menu,.toast,#desk,#zoom,#lock')) return; const d = b.dataset;
  if (d.tab) tab(b);
  else if (d.open) { const l = b.closest('[data-list]'); seq = l ? [...l.querySelectorAll('[data-open]')].map(x => x.dataset.open) : []; closeDialog(); open(d.open, b.isConnected ? b : null); }
  else if (d.set) open(d.set, b);
  else if (d.step) step(+d.step);
  else if (d.copy) copy(post(d.id)[d.copy], b, d.copy === 'reply' ? 'First reply copied' : 'Post copied');
  else if (d.copyImage) copyImage(post(d.copyImage), b);
  else if (d.saveImage) saveImage(post(d.saveImage), b);
  else if (d.fav) { const on = !favs.has(d.fav); on ? favs.add(d.fav) : favs.delete(d.fav); store('posts-fav', [...favs]); S.stale = true; document.querySelectorAll(`[data-fav="${d.fav}"]`).forEach(x => x.setAttribute('aria-pressed', on)); }
  else if (d.add) enqueue(d.add);
  else if (d.mark) { const on = !usedOn(post(d.mark)); mark(d.mark, on ? today() : ''); if (on && queue.includes(d.mark)) { setQueue(queue.filter(x => x !== d.mark)); drawQueue(); syncAdd(); } }
  else if (d.use) drop(d.use, true); else if (d.drop) drop(d.drop);
  else if (d.more) menu(b, [{name: 'Copy post', icon: svg('copy'), run: () => copy(post(d.more).text, null, 'Post copied')}, {name: 'Post this next', icon: svg('up'), run: () => { setQueue([d.more, ...queue.filter(x => x !== d.more)]); drawQueue(); }},
    {name: 'Mark as used', icon: svg('check'), run: () => drop(d.more, true)}, {name: 'Remove', icon: svg('x'), run: () => drop(d.more)}]);
  else if (d.zoom) fullImage(post(d.zoom)).then(f => zoom(f.url, post(d.zoom).title, b), () => toast('The full image didn’t load'));
  else ACT[d.act]?.(b);
});
document.addEventListener('input', e => { if (e.target.id === 'q') { S.q = e.target.value; $('hits').innerHTML = hits(); } });
document.addEventListener('keydown', e => {
  if (!lib || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Escape') { if (!$('menu').hidden) closeMenu(); else if (!$('zoom').hidden) closeZoom(); else if (!$('dialog').hidden) closeDialog(); else if (shown) back(); return; }
  if (e.target.tagName === 'INPUT' || !$('zoom').hidden || !$('dialog').hidden) return;
  if (/^(post|report)$/.test(shown && kind(shown)) && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) step(e.key === 'ArrowLeft' ? -1 : 1);
  if (e.key === '/' && !shown) { e.preventDefault(); open('search'); }
});

/* ---------- rows: swipe for actions, grip to lift and reorder, hold to clear ---------- */
const W = 168, ENDS = ['pointerup', 'pointercancel', 'pointerleave']; let g = null;
document.addEventListener('pointerdown', e => {
  const h = e.target.closest('.hold');
  if (h) {
    if (h.classList.contains('done')) return;
    const from = Date.now(), label = h.querySelector('span'), shiver = calm ? null : label.animate([{translate: '0'}, {translate: '-.8px'}, {translate: '.8px'}, {translate: '0'}], {duration: 110, iterations: Infinity, delay: 1100});
    h.classList.add('down');
    const t = setTimeout(() => { stop(); h.classList.add('done'); vibrateOnTouch(e); quiet = Date.now() + 400; setTimeout(() => { const old = queue; setQueue([]); drawQueue(); syncAdd(); toast('Queue cleared', () => { setQueue(old); drawQueue(); syncAdd(); }); }, 750); }, 2000);
    const stop = () => { clearTimeout(t); shiver?.cancel(); h.classList.remove('down'); ENDS.forEach(n => h.removeEventListener(n, up)); };
    const up = () => { stop(); if (Date.now() - from < 500) { label.textContent = 'Keep holding'; setTimeout(() => { label.textContent = 'Hold to clear the queue'; }, 1300); } };
    ENDS.forEach(n => h.addEventListener(n, up)); return;
  }
  const r = e.target.closest('[data-row]'); document.querySelectorAll('.face[data-out]').forEach(f => { if (!r || !r.contains(f)) { f.spring.to([0]); delete f.dataset.out; setTimeout(() => f.dataset.out || f.parentElement?.classList.remove('out'), 520); } });
  if (!r || e.target.closest('.under') || e.button) return;
  const f = r.querySelector('.face'), grip = e.target.closest('.grip');
  g = {r, f, x: e.clientX, y: e.clientY, from: f.dataset.out ? -W : 0, mode: grip ? 'lift' : null, id: e.pointerId, trail: [[e.clientX, e.timeStamp]]};
  g.spring = f.spring = f.spring || springValue([g.from], ([x]) => { f.style.transform = x ? `translateX(${x}px)` : ''; }, moving); f.spring.stop();
  if (grip) { e.preventDefault(); r.setPointerCapture(e.pointerId); r.classList.add('lift'); vibrateOnTouch(e); g.all = [...r.parentElement.children]; g.i = g.to = g.all.indexOf(r); g.h = r.offsetHeight + 8; }
});
document.addEventListener('pointermove', e => {
  if (!g || e.pointerId !== g.id) return; const dx = e.clientX - g.x, dy = e.clientY - g.y;
  if (g.mode === 'lift') { g.r.style.transform = `translateY(${dy}px)`; const to = Math.max(0, Math.min(g.all.length - 1, g.i + Math.round(dy / g.h)));
    if (to !== g.to || !g.set) { g.set = 1; g.to = to; g.all.forEach((x, i) => { if (x === g.r) return; x.style.transition = 'transform .22s'; const s = i > g.i && i <= to ? -1 : i < g.i && i >= to ? 1 : 0; x.style.transform = s ? `translateY(${s * g.h}px)` : ''; }); } return; }
  if (!g.mode) { if (Math.abs(dy) > 9 && Math.abs(dy) > Math.abs(dx)) { g = null; return; } if (Math.abs(dx) < 9) return; g.mode = 'swipe'; g.f.classList.add('drag'); g.r.classList.add('out'); try { g.r.setPointerCapture(e.pointerId); } catch {} }
  const x = rubberBand(g.from + dx, -W, 0, 46); g.now = x; g.spring.set([x]);   // past the end it stretches like rubber
  g.trail.push([e.clientX, e.timeStamp]); while (g.trail.length > 2 && e.timeStamp - g.trail[1][1] > 90) g.trail.shift();
});
const release = e => {
  if (!g || e.pointerId !== g.id) return; const k = g; g = null;
  if (k.mode === 'swipe') {
    const a = k.trail[0], z = k.trail.at(-1), v = e.timeStamp - z[1] > 90 ? 0 : (z[0] - a[0]) / Math.max(.008, (z[1] - a[1]) / 1000), out = k.now + v * .12 < -W / 2;
    quiet = Date.now() + 60; k.f.classList.remove('drag'); k.spring.to([out ? -W : 0], [v]);   // a flick carries its speed into the spring
    if (out) k.f.dataset.out = 1; else { delete k.f.dataset.out; setTimeout(() => k.f.dataset.out || k.r.classList.remove('out'), 520); }
  } else if (k.mode === 'lift') {
    quiet = Date.now() + 60; k.r.style.transition = 'transform .2s'; k.r.style.transform = `translateY(${(k.to - k.i) * k.h}px)`; k.r.classList.remove('lift');
    const id = k.r.dataset.row; setTimeout(() => { const q = queue.filter(x => x !== id); q.splice(k.to, 0, id); setQueue(q); drawQueue(); }, 200);
  }
};
document.addEventListener('pointerup', release); document.addEventListener('pointercancel', release);

/* the first tooltip waits, the next ones don't */
let tipT = 0, tipOff = 0;
if (matchMedia('(hover:hover)').matches) document.addEventListener('pointerover', e => {
  const b = e.target.closest('[data-tip]'), t = $('tip'); clearTimeout(tipT);
  if (!b) { if (t.classList.contains('on')) { t.classList.remove('on'); tipOff = Date.now(); } return; }
  const show = () => { if (!b.isConnected) return; const r = b.getBoundingClientRect(); t.textContent = b.dataset.tip; t.style.left = Math.max(44, Math.min(innerWidth - 44, r.left + r.width / 2)) + 'px'; t.style.top = r.bottom + 6 + 'px'; t.classList.add('on'); };
  if (t.classList.contains('on') || Date.now() - tipOff < 400) show(); else tipT = setTimeout(show, 550);
});

/* ---------- opening the library ---------- */
function adopt(data) {
  lib = data;
  const names = setNames();
  for (const p of lib.posts) p.find = [p.title, p.text, p.reply, p.public, p.weak, p.topics.join(' '), names[p.set]].join(' ').toLowerCase();
  for (const r of lib.reports) r.find = [r.title, r.deck, r.summary].join(' ').toLowerCase();
  if (queue.some(id => !post(id))) setQueue(queue.filter(post));
}
let refreshing;
const refresh = () => refreshing ||= (async () => {
  let next;
  try { next = await fetchLibrary(); }
  catch (e) { if (e.name === 'OperationError') location.reload(); throw e; }   // the password was changed
  if (!next) return;
  const reading = shown && report(shown)?.article.path, y = scrollY;
  adopt(next);
  draw();
  scrollTo(0, y);
  if (shown && !(reading && report(shown)?.article.path === reading)) { const id = route(); if (id !== shown) history.replaceState(history.state, '', '#library'); render(id, true); }
})().finally(() => { refreshing = null; });
document.addEventListener('visibilitychange', () => { if (lib && !document.hidden) refresh().catch(() => {}); });
function start(data) {
  adopt(data);
  takeMarks();
  draw(true);
  const id = route();
  if (id) { seq = []; render(id); }
}
$('unlock').onsubmit = async e => {
  e.preventDefault();
  const form = e.target, b = form.querySelector('button'), said = $('lock-say');
  b.disabled = true;
  said.textContent = 'Opening…';
  try {
    const lock = await (await get('lock.json', true)).json();
    try { key = await keyFromPassword($('lock-pass').value.trim(), lock); }
    catch {
      said.textContent = 'That password didn’t work. Try again.';
      form.classList.remove('shake'); form.offsetWidth; form.classList.add('shake');
      $('lock-pass').select();
      return;
    }
    const data = await fetchLibrary();
    if ($('lock-keep').checked) await keyShelf(s => s.put(key, 'key')).catch(() => {});
    $('lock-pass').value = '';
    $('lock-pass').blur();
    vt(() => { $('lock').hidden = true; start(data); });
  } catch { said.textContent = 'Couldn’t load the library. Check your connection and try again.'; }
  finally { b.disabled = false; }
};
async function startLocked() {
  try {
    key = await keyShelf(s => s.get('key'));
    if (key) return start(await fetchLibrary());
  } catch { key = null; stamp = undefined; }
  $('lock').hidden = false;
  decode($('lock').querySelector('h1'));
}
addEventListener('resize', () => { glide(true); measure(); });
if (locked) startLocked();
else fetchLibrary().then(start).catch(() => { document.body.textContent = 'The library didn’t load. Refresh to try again.'; });
