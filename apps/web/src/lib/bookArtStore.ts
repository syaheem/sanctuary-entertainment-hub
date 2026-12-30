const DB_NAME = 'sanctuary_book_art_v1'
const STORE_NAME = 'arts'
const DB_VERSION = 1

export type BookArtKind = 'image' | 'video'

export interface StoredBookArtRecord {
  bookId: string
  kind: BookArtKind
  fileName: string
  mimeType: string
  blob: Blob
  updatedAt: string
}

export interface BookArtMeta {
  bookId: string
  kind: BookArtKind
  fileName: string
  mimeType: string
  updatedAt: string
  size: number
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

export async function saveBookArtFromBlob(
  bookId: string,
  blob: Blob,
  meta: { kind: BookArtKind; fileName: string; mimeType: string; updatedAt?: string },
): Promise<void> {
  const db = await openArtDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const record: StoredBookArtRecord = {
        bookId,
        kind: meta.kind,
        fileName: meta.fileName,
        mimeType: meta.mimeType,
        blob,
        updatedAt: meta.updatedAt || new Date().toISOString(),
      }
      tx.objectStore(STORE_NAME).put(record)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save book art'))
    })
  } finally {
    db.close()
  }
}

export async function saveBookArt(
  bookId: string,
  file: File,
): Promise<{ kind: BookArtKind; fileName: string; mimeType: string }> {
  const isVideo =
    file.type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(file.name)
  const kind: BookArtKind = isVideo ? 'video' : 'image'
  const mimeType = file.type || (isVideo ? 'video/mp4' : 'image/png')
  const updatedAt = new Date().toISOString()

  await saveBookArtFromBlob(bookId, file, { kind, fileName: file.name, mimeType, updatedAt })

  return { kind, fileName: file.name, mimeType }
}

export async function getBookArtRecord(bookId: string): Promise<StoredBookArtRecord | null> {
  if (typeof indexedDB === 'undefined') return null
  const db = await openArtDb()
  try {
    const record = await new Promise<StoredBookArtRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).get(bookId)
      req.onsuccess = () => resolve(req.result as StoredBookArtRecord | undefined)
      req.onerror = () => reject(req.error ?? new Error('Failed to load book art'))
    })
    return record && record.blob ? record : null
  } finally {
    db.close()
  }
}

export async function getBookArt(bookId: string): Promise<LoadedBookArt | null> {
  const record = await getBookArtRecord(bookId)
  if (!record) return null
  const url = URL.createObjectURL(record.blob)
  return {
    kind: record.kind,
    url,
    fileName: record.fileName,
    revoke: () => URL.revokeObjectURL(url),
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

export async function listBookArtMeta(): Promise<BookArtMeta[]> {
  if (typeof indexedDB === 'undefined') return []
  const db = await openArtDb()
  try {
    const all = await new Promise<StoredBookArtRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).getAll()
      req.onsuccess = () => resolve((req.result as StoredBookArtRecord[]) || [])
      req.onerror = () => reject(req.error ?? new Error('Failed to list book art metadata'))
    })
    return all
      .filter((r) => r && r.bookId && r.blob)
      .map((r) => ({
        bookId: r.bookId,
        kind: r.kind,
        fileName: r.fileName,
        mimeType: r.mimeType,
        updatedAt: r.updatedAt || '',
        size: r.blob.size,
      }))
  } finally {
    db.close()
  }
}
