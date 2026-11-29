// One shared IndexedDB for the library feature set (INDEXER_PLAN.md): the
// visited log store (visitedLog.ts), the thumbnail-cache ledger
// (thumbCache.ts) and the FS Access data-root handle (dataRoot.ts) live in
// the same database because all are extension-wide and none may touch the
// capped chrome.storage.local (§8.1).
//
// Version history: 1 = visited store; 2 = + thumbs ledger store; 3 =
// + handles store (the §7.1 data-root directory handle, which only IndexedDB
// can persist). Upgrade is idempotent (each store is created only when
// missing), so an older build's database upgrades in place and a newer
// build's open() is a no-op.

export const LIBRARY_DB_NAME = "nhdw-library";
export const LIBRARY_DB_VERSION = 3;
export const VISITED_STORE_NAME = "visited";
export const THUMBS_STORE_NAME = "thumbs";
export const HANDLES_STORE_NAME = "handles";

export function openLibraryDb(): Promise<IDBDatabase> {
    if (typeof indexedDB === "undefined") {
        return Promise.reject(new Error("This context has no IndexedDB; library stores are unavailable here."));
    }
    return new Promise((resolve, reject) => {
        const open = indexedDB.open(LIBRARY_DB_NAME, LIBRARY_DB_VERSION);
        open.onupgradeneeded = () => {
            const db = open.result;
            if (!db.objectStoreNames.contains(VISITED_STORE_NAME)) {
                db.createObjectStore(VISITED_STORE_NAME, { keyPath: "key" });
            }
            if (!db.objectStoreNames.contains(THUMBS_STORE_NAME)) {
                db.createObjectStore(THUMBS_STORE_NAME, { keyPath: "key" });
            }
            if (!db.objectStoreNames.contains(HANDLES_STORE_NAME)) {
                db.createObjectStore(HANDLES_STORE_NAME, { keyPath: "name" });
            }
        };
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error || new Error("could not open the library database"));
    });
}

/** Promise wrapper for one IDBRequest (same shape as visitedLog's helper). */
export function idbRequestToPromise<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("IndexedDB request failed"));
    });
}

// ---- stored handles (§7.1): FileSystemDirectoryHandle objects persist in
// IndexedDB; chrome.storage cannot hold them. One named handle today.

interface StoredHandle {
    name: string;
    handle: any;
    addedAt: number;
}

export async function getStoredHandle(name: string): Promise<any | null> {
    const db = await openLibraryDb();
    try {
        const tx = db.transaction(HANDLES_STORE_NAME, "readonly");
        const row = await idbRequestToPromise(tx.objectStore(HANDLES_STORE_NAME).get(name) as IDBRequest<StoredHandle | undefined>);
        return row && row.handle ? row.handle : null;
    } finally {
        db.close();
    }
}

export async function putStoredHandle(name: string, handle: any): Promise<void> {
    const db = await openLibraryDb();
    try {
        const tx = db.transaction(HANDLES_STORE_NAME, "readwrite");
        await idbRequestToPromise(tx.objectStore(HANDLES_STORE_NAME).put({ name, handle, addedAt: Date.now() }));
    } finally {
        db.close();
    }
}

export async function clearStoredHandle(name: string): Promise<void> {
    const db = await openLibraryDb();
    try {
        const tx = db.transaction(HANDLES_STORE_NAME, "readwrite");
        await idbRequestToPromise(tx.objectStore(HANDLES_STORE_NAME).delete(name));
    } finally {
        db.close();
    }
}
