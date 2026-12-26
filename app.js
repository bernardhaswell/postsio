'use strict';
{
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const locked = document.body.dataset.mode === 'locked';
const touch = matchMedia('(pointer:coarse)').matches;
const view = {set: '', topic: '', state: 'todo', q: ''};
let lib, used = {}, key = null, shown = [], current = null;
const scrollBack = {};

/* ---------- small helpers ---------- */
let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), 1900);
}
function store(name, value) {
  try {
    if (value === undefined) return JSON.parse(localStorage.getItem(name));
    localStorage.setItem(name, JSON.stringify(value));
  } catch { return null; }
}
const today = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-');
};
const niceDate = d => /^\d{4}-\d\d-\d\d$/.test(d)
  ? new Date(d + 'T12:00').toLocaleDateString('en-GB', {day: 'numeric', month: 'short'}) : '';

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

/* ---------- files, encrypted or not ---------- */
const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
async function get(path, fresh) {
  const r = await fetch(path, fresh ? {cache: 'no-cache'} : {});
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r;
}
async function openBlob(file) {
  const r = await get(file.path);
  if (!file.key) return new Blob([await r.arrayBuffer()], {type: file.type});
  const k = await crypto.subtle.importKey('raw', bytes(file.key), 'AES-GCM', false, ['decrypt']);
  return new Blob([await crypto.subtle.decrypt({name: 'AES-GCM', iv: bytes(file.iv)}, k, await r.arrayBuffer())], {type: file.type});
}
const thumbs = new Map();
const thumb = p => thumbs.get(p.thumb.path) || thumbs.set(p.thumb.path, load(p, 'thumb').then(URL.createObjectURL)
  .catch(e => { thumbs.delete(p.thumb.path); throw e; })).get(p.thumb.path);

/* An open page can be older than the site. When a file is gone, get the new list and use that. */
async function load(p, kind) {
  try { return await openBlob(p[kind]); }
  catch {
    await refresh();
    return openBlob((findItem(p.id) || p)[kind]);
  }
}
let stamp, refreshing;
async function fetchLibrary() {        // null when nothing changed since last time
  const text = await (await get('library.json', true)).text();
  if (text === stamp) return null;
  const data = locked ? await openLibrary(JSON.parse(text)) : JSON.parse(text);
  stamp = text;
  return data;
}
const findItem = id => [...lib.posts, ...lib.reports].find(p => p.id === id) || null;
const refresh = () => refreshing ||= (async () => {
  let next;
  try { next = await fetchLibrary(); }
  catch (e) { if (e.name === 'OperationError') location.reload(); throw e; }   // the password was changed
  if (!next) return;
  adopt(next);
  shown = shown.map(p => findItem(p.id)).filter(Boolean);
  current = current && findItem(current.id);
  draw();
})().finally(() => { refreshing = null; });

/* ---------- lock ---------- */
function keyShelf(action) {            // remembers the opened key on this device; it can't be exported
  return new Promise((done, fail) => {
    const open = indexedDB.open('posts-library', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('keys', 'readwrite'), r = action(tx.objectStore('keys'));
      tx.oncomplete = () => { open.result.close(); done(r.result); };
      tx.onerror = () => fail(tx.error);
    };
  });
}
async function keyFromPassword(password, lock) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  const wrap = await crypto.subtle.deriveKey({name: 'PBKDF2', hash: 'SHA-256', salt: bytes(lock.salt), iterations: lock.rounds},
    base, {name: 'AES-GCM', length: 256}, false, ['decrypt']);
  const raw = await crypto.subtle.decrypt({name: 'AES-GCM', iv: bytes(lock.iv)}, wrap, bytes(lock.private));
  return crypto.subtle.importKey('pkcs8', raw, {name: 'RSA-OAEP', hash: 'SHA-256'}, false, ['decrypt']);
}
async function openLibrary(box) {
  const raw = await crypto.subtle.decrypt({name: 'RSA-OAEP'}, key, bytes(box.key));
  const k = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name: 'AES-GCM', iv: bytes(box.iv)}, k, bytes(box.data))));
}
async function startLocked() {
  try {
    key = await keyShelf(s => s.get('key'));
    if (key) { return start(await fetchLibrary()); }
  } catch { key = null; }
  $('lock').hidden = false;
  $('unlock').onsubmit = async e => {
    e.preventDefault();
    const button = e.target.querySelector('button');
    button.disabled = true;
    $('lock-say').textContent = 'Opening…';
    try {
      const lock = await (await get('lock.json', true)).json();
      try { key = await keyFromPassword($('lock-pass').value.trim(), lock); }
      catch { $('lock-say').textContent = 'That password didn’t work. Try again.'; $('lock-pass').select(); return; }
      const data = await fetchLibrary();
      if ($('lock-keep').checked) await keyShelf(s => s.put(key, 'key')).catch(() => {});
      $('lock-pass').value = '';
      $('lock').hidden = true;
      start(data);
    } catch { $('lock-say').textContent = 'Couldn’t load the library. Check your connection and try again.'; }
    finally { button.disabled = false; }
  };
}

/* ---------- used marks ---------- */
const usedOn = p => used[p.id] !== undefined ? used[p.id] : p.posted || '';   // a date, or '' when not used
function mark(p, on) {
  used[p.id] = on ? today() : '';
  store('posts-used', used);
  draw();
}
function takeMarks() {                 // #marks-… carries marks over from another device
  const m = location.hash.match(/^#marks-([\w.-]+)$/);
  if (!m || locked && !lib) return;
  const ids = m[1].split('.').filter(id => lib.posts.some(p => p.id === id));
  for (const id of ids) used[id] ||= today();
  store('posts-used', used);
  history.replaceState(null, '', location.pathname);
  toast(`${ids.length} used posts added`);
}

/* ---------- library ---------- */
const inState = p => view.state === 'all' || !!usedOn(p) === (view.state === 'used');
const inWords = p => view.q.toLowerCase().split(/\s+/).every(w => p.find.includes(w));
const inTopic = p => !view.topic || p.topics.includes(view.topic);
const inSet = p => !view.set || p.set === view.set;
const button = (on, value, html) => `<button type="button" data-v="${esc(value)}" aria-pressed="${on}">${html}</button>`;

function drawLibrary() {
  const {posts, sets} = lib;
  $('sets').innerHTML = [{id: '', name: 'All posts'}, ...sets].map(s => {
    const all = posts.filter(p => !s.id || p.set === s.id), left = all.filter(p => !usedOn(p)).length;
    return button(view.set === s.id, s.id, `<b>${esc(s.name)}</b><span>${left === all.length ? all.length : `${left} of ${all.length} left`}</span>`);
  }).join('');
  const scope = posts.filter(p => inSet(p) && inWords(p));
  $('state').innerHTML = [['todo', 'To post'], ['used', 'Used'], ['all', 'All']].map(([v, n]) =>
    button(view.state === v, v, n)).join('');
  const topics = lib.topics.filter(t => t === view.topic || scope.some(p => p.topics.includes(t)));
  $('topics').innerHTML = topics.map(t => button(view.topic === t, t, esc(t))).join('');

  const hits = scope.filter(p => inTopic(p) && inState(p));
  shown = sets.flatMap(s => hits.filter(p => p.set === s.id));
  $('grid').innerHTML = sets.map(s => {
    const list = hits.filter(p => p.set === s.id);
    return !list.length ? '' : `<section><h2>${esc(s.name)}<small>${list.length}</small></h2>
      ${view.set && s.notes ? `<details><summary>Notes on this set</summary><div class="md">${markdown(s.notes)}</div></details>` : ''}
      <ul class="cards">${list.map(card).join('')}</ul></section>`;
  }).join('') || nothing(scope);
  document.querySelectorAll('.shot img').forEach(i => watcher.observe(i));
  $('foot').innerHTML = `<span>${posts.length} posts. Numbers show the suggested order in each set. Used marks stay on this device.</span>
    <button class="quiet" id="carry" type="button">Copy marks for another device</button>`;
}
function nothing(scope) {
  const other = scope.filter(inTopic).length;
  return `<div class="empty"><h2>${view.state === 'used' && !view.q ? 'Nothing used yet' : 'No posts here'}</h2>
    <p>${view.state === 'used' && !view.q ? 'Posts you mark as used move here.' : other ? `${other} under another tab.` : 'Try another word or topic.'}</p>
    ${other || view.q || view.topic ? '<button class="quiet" id="reset" type="button">Show all posts</button>' : ''}</div>`;
}
const card = p => `<li class="${usedOn(p) ? 'done' : ''}"><a href="#${p.id}"><span class="shot"><img alt="" data-id="${p.id}">${
  usedOn(p) ? '<span class="tick">Used</span>' : ''}</span><strong>${esc(p.title)}</strong><em>No. ${p.order}</em></a></li>`;
const watcher = new IntersectionObserver(list => list.forEach(async e => {
  if (!e.isIntersecting) return;
  watcher.unobserve(e.target);
  const p = findItem(e.target.dataset.id);
  try { e.target.src = await thumb(p); await e.target.decode(); e.target.classList.add('on'); }
  catch { e.target.alt = 'Image didn’t load'; e.target.classList.add('on'); }
}), {rootMargin: '600px'});

/* ---------- one post ---------- */
async function copy(text, said) {
  try { await navigator.clipboard.writeText(text); toast(said); }
  catch { toast('Couldn’t copy. Select the text instead.'); }
}
async function save(name, blob, what) {
  const file = new File([blob], name, {type: blob.type});
  try {
    if (touch && navigator.canShare?.({files: [file]})) { await navigator.share({files: [file]}); return; }
  } catch (e) { if (e.name !== 'AbortError') toast(what + ' wasn’t saved'); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  toast(what + ' saved');
}
function drawPost(p) {
  const list = shown.includes(p) ? shown : lib.posts.filter(q => q.set === p.set);
  const i = list.indexOf(p), set = lib.sets.find(s => s.id === p.set), date = usedOn(p);
  const nav = (q, label, d) => `<a class="nav" aria-label="${label}" ${q ? `href="#${q.id}"` : 'aria-disabled="true"'}><svg viewBox="0 0 20 20"><path d="${d}"/></svg></a>`;
  const box = (id, name, text, count) => `<section class="box"><div><h2>${name}${count}</h2><button class="primary" type="button" id="${id}">Copy</button></div><p class="words">${withLinks(text)}</p></section>`;
  const n = xLength(p.text);
  $('post').innerHTML = `
    <div class="bar"><a class="back" href="#library">Posts</a><span>${i + 1} of ${list.length}</span>
      ${nav(list[i - 1], 'Previous post', 'm12.5 4-6 6 6 6')}${nav(list[i + 1], 'Next post', 'm7.5 4 6 6-6 6')}</div>
    <div class="sheet">
      <button class="big" id="big" type="button" aria-label="See the image full size"></button>
      <div class="info">
        <h1>${esc(p.title)}</h1>
        <p class="tags">${esc([`No. ${p.order} in ${set.name}`, ...p.topics.filter(t => t !== set.name)].join(', '))}</p>
        <div class="acts">
          <button class="primary" type="button" id="save" disabled>Save image</button>
          <button class="second" type="button" id="copy-image" disabled>Copy image</button>
          <a class="second" href="https://x.com/compose/post" target="_blank" rel="noopener noreferrer">Open X</a>
          <button class="second" type="button" id="use">${date ? 'Mark as not used' : 'Mark as used'}</button>
        </div>
        ${date ? `<p class="tags">Used${niceDate(date) ? ' on ' + niceDate(date) : ''}.</p>` : ''}
        ${box('copy-text', 'Post', p.text, `<small class="${n > 280 ? 'over' : ''}">${n} of 280</small>`)}
        ${box('copy-reply', 'First reply', p.reply, '')}
        <section class="notes"><h2>What this makes public</h2><p>${esc(p.public)}</p>
        ${p.weak ? `<h2>Weak spots</h2>${p.weak.split('\n\n').map(w => `<p>${esc(w)}</p>`).join('')}` : ''}</section>
      </div>
    </div>`;
  $('copy-text').onclick = () => copy(p.text, 'Post copied');
  $('copy-reply').onclick = () => copy(p.reply, 'First reply copied');
  $('use').onclick = () => { mark(p, !date); toast(date ? 'Back in To post' : 'Marked as used'); };
  showImage(p);
}
let full = {};
async function showImage(p) {
  if (full.path !== p.image.path) {
    if (full.url) URL.revokeObjectURL(full.url);
    full = {path: p.image.path};
    const quick = await thumb(p).catch(() => '');
    if (current !== p) return;
    if (quick && !full.url) $('big').innerHTML = `<img alt="" src="${quick}">`;
    try {
      const blob = await load(p, 'image');
      if (current !== p) return;
      full = {path: p.image.path, blob, url: URL.createObjectURL(blob)};
    } catch { full = {}; if (current === p) toast('The full image didn’t load'); return; }
  }
  if (!full.url) return;
  const {blob, url} = full;
  $('big').innerHTML = `<img alt="${esc(p.title)}" src="${url}">`;
  $('big').onclick = () => zoom(url, p.title, $('big'));
  $('save').disabled = $('copy-image').disabled = false;
  $('save').onclick = () => save(p.id + '.png', blob, 'Image');
  $('copy-image').onclick = async () => {
    try { await navigator.clipboard.write([new ClipboardItem({'image/png': blob})]); toast('Image copied'); }
    catch { toast('Couldn’t copy the image. Use Save image.'); }
  };
}
let zoomFrom = null;
function zoom(url, alt, from) {
  zoomFrom = from;
  $('zoom').innerHTML = `<img alt="${esc(alt)}" src="${url}"><button type="button">Close</button>`;
  $('zoom').hidden = false;
  $('zoom').scrollTo(0, 0);
  document.body.style.overflow = 'hidden';
  $('zoom').querySelector('button').focus();
}
function closeZoom() { $('zoom').hidden = true; $('zoom').innerHTML = ''; document.body.style.overflow = ''; zoomFrom?.focus({preventScroll: true}); }
$('zoom').onclick = closeZoom;

/* ---------- reports ---------- */
const thousands = n => n.toLocaleString('en-GB');
function drawReports() {
  $('grid').innerHTML = lib.reports.length ? `<ul class="reports">${lib.reports.map(r => `<li><a href="#${r.id}"><span class="cover"><img alt="" data-id="${r.id}"></span>
    <span class="about"><strong>${esc(r.title)}</strong><span>${esc(r.summary)}</span>
    <small>${esc([niceDate(r.date), r.article ? `${thousands(r.words)} words` : 'first version', r.article && `${r.exhibits} exhibits`].filter(Boolean).join(', '))}</small></span></a></li>`).join('')}</ul>`
    : '<div class="empty"><h2>No reports yet</h2><p>They appear here when they are ready.</p></div>';
  document.querySelectorAll('.cover img').forEach(i => watcher.observe(i));
  $('foot').innerHTML = '<span>Drafts to read, ready to move to Substack.</span>';
}
let sheet = {};
async function drawReport(r) {
  const file = r.article || r.html;
  if (sheet.path === file.path) return;              // already on screen, keep the reader's place
  dropSheet();
  sheet = {path: file.path, urls: []};
  const mine = sheet, i = lib.reports.indexOf(r);
  const nav = (q, label, d) => `<a class="nav" aria-label="${label}" ${q ? `href="#${q.id}"` : 'aria-disabled="true"'}><svg viewBox="0 0 20 20"><path d="${d}"/></svg></a>`;
  $('report').innerHTML = `<div class="bar"><a class="back" href="#reports">Reports</a>
    ${nav(lib.reports[i - 1], 'Previous report', 'm12.5 4-6 6 6 6')}${nav(lib.reports[i + 1], 'Next report', 'm7.5 4 6 6-6 6')}
    ${r.article ? '<button class="primary" type="button" id="open-move">Copy</button>' : ''}</div><p class="wait">Opening…</p>`;
  try {
    const text = await (await load(r, r.article ? 'article' : 'html')).text();
    if (sheet !== mine) return;
    if (r.article) showArticle(r, JSON.parse(text)); else showFrame(r, text);
  } catch {
    if (sheet !== mine) return;
    sheet = {};
    const p = $('report').querySelector('.wait');
    if (p) p.textContent = 'The report didn’t load. Go back and try again.';
  }
}
function dropSheet() {
  (sheet.urls || []).forEach(u => URL.revokeObjectURL(u));
  sheet = {};
  $('report').innerHTML = '';
}
function showFrame(r, text) {                        // the first version, until its article arrives
  const frame = document.createElement('iframe');
  frame.title = r.title;
  frame.setAttribute('sandbox', 'allow-same-origin allow-popups allow-popups-to-escape-sandbox');   // no scripts
  frame.srcdoc = text;
  frame.onload = () => {
    const doc = frame.contentDocument;
    doc.querySelectorAll('a[href^="http"]').forEach(a => { a.target = '_blank'; a.rel = 'noopener noreferrer'; });
    const fit = () => { frame.style.height = doc.body.offsetHeight + 'px'; };
    new ResizeObserver(fit).observe(doc.body);
    fit();
  };
  $('report').querySelector('.wait').replaceWith(frame);
}

/* An article: read it here, then move it to Substack. Substack takes headings, bold, lists,
   quotes and links from a paste but has no tables, so every exhibit is a picture. */
function showArticle(r, art) {
  const pics = art.blocks.filter(b => b.type === 'exhibit'), blobs = new Map();
  const blob = e => blobs.get(e.n) || blobs.set(e.n, openBlob(e.image).catch(err => { blobs.delete(e.n); throw err; })).get(e.n);
  const at = n => pics.find(e => e.n === +n), doneKey = 'moved-' + r.id, done = new Set(store(doneKey) || []), mine = sheet;
  const row = (id, name) => `<li data-step="${id}"><span title="${esc(name)}">${esc(name)}</span><button type="button" data-do="${id}">Copy</button></li>`;
  const desk = document.createElement('div');
  desk.className = 'desk has';
  desk.innerHTML = `<article class="article"><h1>${esc(art.title)}</h1><p class="deck">${esc(art.deck)}</p>${art.blocks.map(b => b.html || `<figure class="pic" data-n="${b.n}">
      <button class="see" type="button" data-see="${b.n}" aria-label="See exhibit ${b.n} full size"><img width="${b.w}" height="${b.h}" alt="Exhibit ${b.n}. ${esc(b.title)}"></button>
      <div><button type="button" data-do="${b.n}">Copy image</button><button type="button" data-save="${b.n}">Save</button></div></figure>`).join('')}</article>
    <aside class="move" id="move" aria-label="Move to Substack"><button class="shut" type="button">Close</button><h2>Move to Substack</h2>
      <p>Paste the text first. Marks like [Exhibit 1] show where each picture goes. Click a mark, delete it and paste the picture there.</p>
      <ol>${row('title', 'Title')}${row('deck', 'Subtitle')}${row('text', 'All the text')}</ol>
      <div class="go"><button class="primary" type="button" id="next-pic"></button></div>
      <ol class="many">${pics.map(e => row(e.n, `${e.n}. ${e.title}`)).join('')}</ol>
      <div class="go"><button class="second" type="button" id="all-pics">Save all ${pics.length} pictures</button>
        <button class="second" type="button" id="all-in-one">Copy text and pictures together</button></div></aside>`;
  desk.querySelectorAll('.article a[href^="http"]').forEach(a => { a.target = '_blank'; a.rel = 'noopener noreferrer'; });
  $('report').querySelector('.wait').replaceWith(desk);

  const see = new IntersectionObserver(list => list.forEach(async x => {
    if (!x.isIntersecting) return;
    see.unobserve(x.target);
    const img = x.target.querySelector('img');
    try {
      const url = URL.createObjectURL(await blob(at(x.target.dataset.n)));
      if (sheet !== mine) return URL.revokeObjectURL(url);
      mine.urls.push(url); img.src = url; img.classList.add('on');
    } catch { x.target.querySelector('div').prepend('The picture didn’t load. '); }
  }), {rootMargin: '1200px'});
  desk.querySelectorAll('.pic').forEach(f => see.observe(f));

  const nextPic = () => pics.find(e => !done.has(String(e.n)));
  const marks = () => {
    desk.querySelectorAll('[data-step]').forEach(l => l.classList.toggle('ok', done.has(l.dataset.step)));
    const e = nextPic();
    $('next-pic').textContent = e ? `Copy picture ${e.n} of ${pics.length}` : 'Start the pictures again';
  };
  const tick = id => { done.add(String(id)); store(doneKey, [...done]); marks(); };
  marks();

  const clean = html => html.replace(/ (target|rel|class|style)="[^"]*"/g, '');
  const body = figure => art.blocks.map(b => b.html ? clean(b.html) : figure(b)).join('\n');
  const mark = e => `[Exhibit ${e.n}: ${e.title}]`;
  const asText = html => { const d = new DOMParser().parseFromString(html.replace(/<\/(p|li|h\d|blockquote)>/g, '$&\n\n'), 'text/html'); return d.body.textContent.replace(/\n{3,}/g, '\n\n').trim(); };
  async function put(items, said, id) {
    try { await navigator.clipboard.write([new ClipboardItem(items)]); if (id) tick(id); toast(said); return true; }
    catch { toast('Couldn’t copy. Try once more.'); return false; }
  }
  const rich = html => ({'text/html': new Blob([html], {type: 'text/html'}), 'text/plain': new Blob([asText(html)], {type: 'text/plain'})});
  const act = async id => {
    if (id === 'title' || id === 'deck') { await copy(art[id], id === 'title' ? 'Title copied' : 'Subtitle copied'); return tick(id); }
    if (id === 'text') return put(rich(body(e => `<p>${esc(mark(e))}</p>`)), 'Text copied', id);
    return put({'image/png': blob(at(id))}, `Picture ${id} copied`, id);
  };
  const dataUrl = b => new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = no; f.readAsDataURL(b); });

  desk.onclick = async e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.do) await act(b.dataset.do);
    else if (b.dataset.save) await save(fileName(at(b.dataset.save)), await blob(at(b.dataset.save)), 'Picture');
    else if (b.dataset.see) { const url = b.querySelector('img').src; if (url) zoom(url, b.querySelector('img').alt, b); }
    else if (b.id === 'next-pic') {
      let n = nextPic();
      if (!n) { pics.forEach(x => done.delete(String(x.n))); store(doneKey, [...done]); marks(); return; }
      if (await act(String(n.n))) {
        desk.querySelectorAll('.pic.next').forEach(f => f.classList.remove('next'));
        const f = desk.querySelector(`.pic[data-n="${n.n}"]`);
        f.classList.add('next');
        f.scrollIntoView({block: 'center'});
        const list = desk.querySelector('.many'), line = desk.querySelector(`[data-step="${n.n}"]`);
        list.scrollTop = line.offsetTop - list.offsetTop - 60;
      }
    } else if (b.id === 'all-pics') {
      b.disabled = true;
      try { await saveAll(r, await Promise.all(pics.map(async x => new File([await blob(x)], fileName(x), {type: 'image/png'})))); }
      catch { toast('The pictures didn’t save'); }
      b.disabled = false;
    } else if (b.id === 'all-in-one') {
      b.disabled = true;
      const made = Promise.all(pics.map(async x => [x.n, await dataUrl(await blob(x))])).then(l => {
        const src = new Map(l);
        return new Blob([body(x => `<p><img src="${src.get(x.n)}" alt="${esc(`Exhibit ${x.n}. ${x.title}`)}"></p>`)], {type: 'text/html'});
      });
      await put({'text/html': made, 'text/plain': new Blob([asText(body(x => `<p>${esc(mark(x))}</p>`))], {type: 'text/plain'})}, 'Text and pictures copied');
      b.disabled = false;
    } else if (b.classList.contains('shut')) $('move').classList.remove('up');
  };
  $('open-move').onclick = () => $('move').classList.toggle('up');
}
const fileName = e => e.file.split('/').pop();
async function saveAll(r, files) {
  try { if (touch && navigator.canShare?.({files})) { await navigator.share({files}); return; } }
  catch (e) { if (e.name === 'AbortError') return; }
  await save(r.id.replace('report-', '') + '-exhibits.zip', await zip(files), 'Pictures');
}
/* A plain zip without compression: pictures are compressed already. */
async function zip(files) {
  const table = Array.from({length: 256}, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n >>> 0; });
  const parts = [], index = []; let at = 0;
  for (const f of files) {
    const data = new Uint8Array(await f.arrayBuffer()), name = new TextEncoder().encode(f.name);
    let crc = ~0; for (const x of data) crc = table[(crc ^ x) & 255] ^ crc >>> 8; crc = ~crc >>> 0;
    const common = [[20, 2], [0x800, 2], [0, 2], [0, 2], [0x5c21, 2], [crc, 4], [data.length, 4], [data.length, 4], [name.length, 2], [0, 2]];
    const head = pack([[0x04034b50, 4], ...common]);
    parts.push(head, name, data);
    index.push(pack([[0x02014b50, 4], [20, 2], ...common, [0, 2], [0, 2], [0, 2], [0, 4], [at, 4]]), name);
    at += head.length + name.length + data.length;
  }
  const size = index.reduce((n, p) => n + p.length, 0);
  return new Blob([...parts, ...index, pack([[0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [size, 4], [at, 4], [0, 2]])], {type: 'application/zip'});
}
function pack(fields) {
  const out = new Uint8Array(fields.reduce((n, f) => n + f[1], 0)), v = new DataView(out.buffer); let i = 0;
  for (const [x, n] of fields) { if (n === 2) v.setUint16(i, x, true); else v.setUint32(i, x, true); i += n; }
  return out;
}

/* ---------- moving around ---------- */
let place = null;
function draw() {
  const item = findItem(location.hash.slice(1)), isReport = lib.reports.includes(item);
  const tab = isReport || location.hash === '#reports' ? 'reports' : 'posts', to = item ? item.id : tab, moved = to !== place;
  if (moved && place && !current) scrollBack[place] = scrollY;
  if (moved && !$('zoom').hidden) closeZoom();
  current = item; place = to;
  $('library').hidden = !!item;
  $('post').hidden = !item || isReport;
  $('report').hidden = !isReport;
  if (!isReport) dropSheet();
  for (const id of ['find', 'sets', 'filters']) $(id).hidden = tab === 'reports';
  [...$('tabs').children].forEach(a => a.getAttribute('href') === (tab === 'reports' ? '#reports' : '#library')
    ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  if (isReport) drawReport(item); else if (item) drawPost(item); else if (tab === 'reports') drawReports(); else drawLibrary();
  if (moved) scrollTo(0, item ? 0 : scrollBack[to] || 0);
}
function adopt(data) {
  lib = data;
  lib.reports ||= [];
  for (const p of lib.posts) p.find = [p.title, p.text, p.reply, p.public, p.weak, p.topics.join(' '), lib.sets.find(s => s.id === p.set).name].join(' ').toLowerCase();
}
function start(data) {
  adopt(data);
  used = store('posts-used') || {};
  takeMarks();
  $('lock-now').hidden = !locked;
  draw();
}
const pick = (id, name) => $(id).onclick = e => {
  const b = e.target.closest('button');
  if (!b) return;
  view[name] = name === 'topic' && view.topic === b.dataset.v ? '' : b.dataset.v;
  if (name === 'set') view.topic = '';
  const left = $(id).scrollLeft, value = b.dataset.v;
  drawLibrary();
  $(id).scrollLeft = left;
  [...$(id).children].find(c => c.dataset.v === value)?.focus({preventScroll: true});
};
pick('sets', 'set'); pick('topics', 'topic'); pick('state', 'state');
$('search').oninput = e => { view.q = e.target.value.trim(); drawLibrary(); };
$('grid').addEventListener('click', e => {
  if (e.target.id !== 'reset') return;
  Object.assign(view, {topic: '', state: 'all', q: '', set: ''});
  $('search').value = '';
  drawLibrary();
});
$('foot').addEventListener('click', e => {
  if (e.target.id !== 'carry') return;
  const ids = lib.posts.filter(usedOn).map(p => p.id);
  if (!ids.length) return toast('No used posts yet');
  copy(location.href.split('#')[0] + '#marks-' + ids.join('.'), 'Link copied. Open it on your other device.');
});
$('lock-now').onclick = async () => { await keyShelf(s => s.delete('key')).catch(() => {}); location.reload(); };
addEventListener('hashchange', () => { if (lib) { takeMarks(); draw(); } });
document.addEventListener('visibilitychange', () => {
  if (lib && !document.hidden && $('zoom').hidden) refresh().catch(() => {});
});
addEventListener('keydown', e => {
  if (!lib || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Escape') { if (!$('zoom').hidden) closeZoom(); else if (current) location.hash = lib.reports.includes(current) ? 'reports' : 'library'; }
  if (current && $('zoom').hidden && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'))
    $(lib.reports.includes(current) ? 'report' : 'post').querySelectorAll('.nav')[e.key === 'ArrowLeft' ? 0 : 1].click();
  if (e.key === '/' && place === 'posts' && e.target.tagName !== 'INPUT') { e.preventDefault(); $('search').focus(); }
});

if (locked) startLocked();
else fetchLibrary().then(start)
  .catch(() => { document.body.textContent = 'The library didn’t load. Refresh to try again.'; });
}
