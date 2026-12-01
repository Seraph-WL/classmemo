import type { ListeningBook } from './listening-book';

const storeName = 'books';
const currentKey = 'current';

async function access<T>(mode: IDBTransactionMode, perform: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('classmemo-english-listening', 1);
    open.onupgradeneeded = () => open.result.createObjectStore(storeName);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    const tx = db.transaction(storeName, mode);
    const request = perform(tx.objectStore(storeName));
    return await new Promise<T>((resolve, reject) => {
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error || Error('本机存储操作中断。'));
    });
  } finally { db.close(); }
}

export const loadListeningBook = () =>
  access<ListeningBook | undefined>('readonly', store => store.get(currentKey));

// Replace the last book in one transaction, retaining it if writing an audio blob fails.
export const saveListeningBook = (book: ListeningBook) =>
  access('readwrite', store => store.put(book, currentKey));

export const removeListeningBook = () =>
  access('readwrite', store => store.delete(currentKey));
