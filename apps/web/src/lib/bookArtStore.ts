const DB_NAME = 'sanctuary_book_art_v1'
const STORE_NAME = 'arts'
const DB_VERSION = 1

export type BookArtKind = 'image' | 'video'

interface StoredBookArtRecord {
  bookId: string
  kind: BookArtKind
  fileName: string
  mimeType: string
  blob: Blob
  updatedAt: string
}

export interface LoadedBookArt {
  kind: BookArtKind
  url: string
  fileName: string
  revoke: () => void
}

function openArtDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'bookId' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Failed to open book art database'))
  })
}

export async function saveBookArt(
  bookId: string,
  file: File,
): Promise<{ kind: BookArtKind; fileName: string; mimeType: string }> {
  const isVideo =
    file.type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(file.name)
  const kind: BookArtKind = isVideo ? 'video' : 'image'
  const mimeType = file.type || (isVideo ? 'video/mp4' : 'image/png')

  const db = await openArtDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const store = tx.objectStore(STORE_NAME)
      const record: StoredBookArtRecord = {
        bookId,
        kind,
        fileName: file.name,
        mimeType,
        blob: file,
        updatedAt: new Date().toISOString(),
      }
      store.put(record)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save book art'))
    })
  } finally {
    db.close()
  }

  return { kind, fileName: file.name, mimeType }
}

export async function getBookArt(bookId: string): Promise<LoadedBookArt | null> {
  if (typeof indexedDB === 'undefined') return null
  const db = await openArtDb()
  try {
    const record = await new Promise<StoredBookArtRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const store = tx.objectStore(STORE_NAME)
      const req = store.get(bookId)
      req.onsuccess = () => resolve(req.result as StoredBookArtRecord | undefined)
      req.onerror = () => reject(req.error ?? new Error('Failed to load book art'))
    })
    if (!record || !record.blob) return null
    const url = URL.createObjectURL(record.blob)
    return {
      kind: record.kind,
      url,
      fileName: record.fileName,
      revoke: () => URL.revokeObjectURL(url),
    }
  } finally {
    db.close()
  }
}

export async function deleteBookArt(bookId: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const db = await openArtDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).delete(bookId)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete book art'))
    })
  } finally {
    db.close()
  }
}

export async function listBookArtIds(): Promise<string[]> {
  if (typeof indexedDB === 'undefined') return []
  const db = await openArtDb()
  try {
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).getAllKeys()
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error ?? new Error('Failed to list book art IDs'))
    })
    return keys.map(String)
  } finally {
    db.close()
  }
}
