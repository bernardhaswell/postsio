/* Getting files, opening them when they are encrypted, and remembering the key on this device. */
'use strict';
const locked = document.body.dataset.mode === 'locked';
let key = null;

function store(name, value) {
  try {
    if (value === undefined) return JSON.parse(localStorage.getItem(name));
    localStorage.setItem(name, JSON.stringify(value));
  } catch { return null; }
}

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
let stamp;
async function fetchLibrary() {        // null when nothing changed since last time
  const text = await (await get('library.json', true)).text();
  if (text === stamp) return null;
  const data = locked ? await openLibrary(JSON.parse(text)) : JSON.parse(text);
  stamp = text;
  return data;
}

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
