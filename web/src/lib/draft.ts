// Keep the existing database name so saved episodes remain accessible.
export async function draft(key: string, valueToStore?: object) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('cab-news', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('episodes')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  try {
    const value = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction('episodes', valueToStore !== undefined ? 'readwrite' : 'readonly')
      const store = tx.objectStore('episodes')
      const req = valueToStore !== undefined ? store.put(valueToStore, key) : store.get(key)
      tx.oncomplete = () => resolve(req.result)
      tx.onabort = () => reject(tx.error)
    })
    return value
  } finally {
    db.close()
  }
}
