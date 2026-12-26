// Finished files live in IndexedDB on this device only.
let dbp;
const open = () => (dbp ??= new Promise((res, rej) => {
  const r = indexedDB.open('enhance', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('items', { keyPath: 'id' });
    r.result.createObjectStore('files');
  };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
}));

async function tx(mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(['items', 'files'], mode);
    const req = fn(t.objectStore('items'), t.objectStore('files'));
    t.oncomplete = () => res(req?.result);
    t.onerror = t.onabort = () => rej(t.error ?? new Error('Storage is full'));
  });
}

/** item: { id, kind, name, w, h, size, thumb, at } */
export const saveItem = (item, blob) => tx('readwrite', (i, f) => { i.put(item); f.put(blob, item.id); });
export const listItems = async () => (await tx('readonly', (i) => i.getAll())).sort((a, b) => b.at - a.at);
export const getItem = (id) => tx('readonly', (i) => i.get(id));
export const getFile = (id) => tx('readonly', (_, f) => f.get(id));
export const removeItem = (id) => tx('readwrite', (i, f) => { i.delete(id); f.delete(id); });
export const clearItems = () => tx('readwrite', (i, f) => { i.clear(); f.clear(); });
