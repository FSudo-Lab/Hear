/** Private evidence storage for the local backend: IndexedDB in the browser, memory in tests. */
const mem = new Map<string, Blob>();
const hasIdb = typeof indexedDB !== 'undefined';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('hear-evidence', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function putBlob(id: string, blob: Blob) {
  if (!hasIdb) return void mem.set(id, blob);
  const db = await open();
  await new Promise<void>((res, rej) => {
    const tx = db.transaction('files', 'readwrite');
    tx.objectStore('files').put(blob, id);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

export async function getBlob(id: string): Promise<Blob | null> {
  if (!hasIdb) return mem.get(id) ?? null;
  const db = await open();
  return new Promise((res, rej) => {
    const req = db.transaction('files').objectStore('files').get(id);
    req.onsuccess = () => res((req.result as Blob) ?? null);
    req.onerror = () => rej(req.error);
  });
}
