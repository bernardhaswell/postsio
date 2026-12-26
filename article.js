/* One report: read it, then move it to Substack. Substack takes headings, bold, lists, quotes and
   links from a paste but has no tables, so every exhibit is a picture. */
'use strict';
let sheet = {};
function dropSheet() {
  (sheet.urls || []).forEach(u => URL.revokeObjectURL(u));
  sheet = {};
}
async function drawReport(r) {                       // fills #desk on a page that is already open
  dropSheet();
  const mine = sheet = {path: r.article.path, urls: []};
  try {
    const text = await (await load(r, 'article')).text();
    if (sheet === mine) showArticle(r, JSON.parse(text));
  } catch {
    if (sheet === mine) $('desk').innerHTML = '<p class="none">The report didn’t load. Go back and try again.</p>';
  }
}
function showArticle(r, art) {
  const pics = art.blocks.filter(b => b.type === 'exhibit'), blobs = new Map();
  const blob = e => blobs.get(e.n) || blobs.set(e.n, openBlob(e.image).catch(err => { blobs.delete(e.n); throw err; })).get(e.n);
  const at = n => n === 'cover' ? art.cover : pics.find(e => e.n === +n), doneKey = 'moved-' + r.id, done = new Set(store(doneKey) || []), mine = sheet;
  const row = (id, name) => `<li data-step="${id}"><span title="${esc(name)}">${esc(name)}</span><button type="button" data-do="${id}">Copy</button></li>`;
  const desk = $('desk'), says = e => e.n === 'cover' ? e.title : `Exhibit ${e.n}. ${e.title}`;
  desk.innerHTML = `<article class="article">${[art.cover, ...art.blocks].filter(Boolean).map(b => b.html || `<figure class="pic" data-n="${b.n}">
      <button class="see" type="button" data-see="${b.n}" aria-label="See ${b.n === 'cover' ? 'the cover' : 'exhibit ' + b.n} full size"><img width="${b.w}" height="${b.h}" alt="${esc(says(b))}"></button>
      <div><button type="button" data-do="${b.n}">Copy image</button><button type="button" data-save="${b.n}">Save</button></div></figure>`).join('')}</article>
    <aside class="move" id="move" aria-label="Move to Substack"><button class="shut" type="button">Close</button><h2>Move to Substack</h2>
      <p>Paste the text first. Marks like [Exhibit 1] show where each picture goes. Click a mark, delete it and paste the picture there.</p>
      <ol>${row('title', 'Title')}${row('deck', 'Subtitle')}${row('text', 'All the text')}${art.cover ? row('cover', 'Cover picture') + row('credit', 'Cover caption') : ''}</ol>
      <div class="go"><button class="btn hit" type="button" id="next-pic"></button></div>
      <ol class="many">${pics.map(e => row(e.n, `${e.n}. ${e.title}`)).join('')}</ol>
      <div class="go"><button class="btn" type="button" id="all-pics">Save all ${pics.length} pictures</button>
        <button class="btn" type="button" id="all-in-one">Copy text and pictures together</button></div></aside>`;
  desk.querySelectorAll('.article a[href^="http"]').forEach(a => { a.target = '_blank'; a.rel = 'noopener noreferrer'; });

  const see = new IntersectionObserver(list => list.forEach(async x => {
    if (!x.isIntersecting) return;
    see.unobserve(x.target);
    const img = x.target.querySelector('img');
    try {
      const url = URL.createObjectURL(await blob(at(x.target.dataset.n)));
      if (sheet !== mine) return URL.revokeObjectURL(url);
      mine.urls.push(url); img.src = url; img.classList.add('on');
    } catch { x.target.querySelector('div').prepend('The picture didn’t load. '); }
  }), {root: $('page'), rootMargin: '1200px'});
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
    if (id === 'title' || id === 'deck') { if (await copy(art[id], null, id === 'title' ? 'Title copied' : 'Subtitle copied')) tick(id); return; }
    if (id === 'text') return put(rich(body(e => `<p>${esc(mark(e))}</p>`)), 'Text copied', id);
    if (id === 'credit') { if (await copy(art.cover.title, null, 'Caption copied')) tick(id); return; }
    if (id === 'cover') return put({'image/png': blob(art.cover).then(asPng)}, 'Cover copied', id);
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
        desk.querySelectorAll('.pic.here').forEach(f => f.classList.remove('here'));
        const f = desk.querySelector(`.pic[data-n="${n.n}"]`);
        f.classList.add('here');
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
async function asPng(photo) {                         // the clipboard takes no JPEG
  const bits = await createImageBitmap(photo), c = document.createElement('canvas');
  c.width = bits.width; c.height = bits.height;
  c.getContext('2d').drawImage(bits, 0, 0);
  return new Promise(done => c.toBlob(done, 'image/png'));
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
