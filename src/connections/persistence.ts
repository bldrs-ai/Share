import type {Connection, Source} from './types'


const CONNECTIONS_KEY = 'bldrs:connections'
const SOURCES_KEY = 'bldrs:sources'
const RECENT_FILES_KEY = 'bldrs:recent-files'
const RECENT_FILES_VERSION = 1
const PENDING_MODEL_UPDATE_KEY = 'bldrs:pending-model-update'
const MAX_RECENT_PER_SOURCE = 4

/** Legacy key — migrated to RECENT_FILES_KEY on first load */
const LEGACY_GDRIVE_KEY = 'bldrs:recent-gdrive-files'


export type RecentFileSource = 'local' | 'google-drive' | 'github'


export interface RecentFileEntry {
  /**
   * Dedup key: fileId (google-drive) | sharePath (github) | OPFS storage
   * id, `<blob-uuid>.<ext>` (local). For local entries this — not `name` —
   * is what `/v/local-only/` navigation and `Loader#load` resolve against OPFS.
   */
  id: string
  source: RecentFileSource
  /** Original filename — used as tooltip and display fallback */
  name: string
  /** Extracted IFC model name — preferred for display when available */
  modelTitle?: string
  mimeType?: string
  /**
   * Epoch ms. Entries written by drag-and-drop before #1682 hold an
   * ISO-8601 string instead; `RecentFilesList` coerces on read so those
   * still render, but nothing should write one.
   */
  lastModifiedUtc?: number | null
  /** Navigate path for local (/v/local-only/[storage-id]) and github (/v/gh/...) */
  sharePath?: string
  /** google-drive only */
  connectionId?: string
  /** google-drive only — same as id, kept for clarity */
  fileId?: string
}


interface RecentFilesStore {
  version: number
  files: RecentFileEntry[]
}


interface LegacyRecentFile {
  fileId: string
  name: string
  mimeType: string
  lastModifiedUtc: number | null
  connectionId: string
  modelTitle?: string
}


/**
 * Persist connections to localStorage.
 * Status is forced to 'disconnected' so tokens are re-validated on next load.
 */
export function saveConnections(connections: Connection[]): void {
  const safe = connections.map((c) => ({
    ...c,
    status: 'disconnected' as const,
  }))
  try {
    localStorage.setItem(CONNECTIONS_KEY, JSON.stringify(safe))
  } catch {
    // localStorage may be full or unavailable
  }
}


/**
 * Load persisted connections. All will have status 'disconnected'.
 *
 * @return Parsed connections array.
 */
export function loadConnections(): Connection[] {
  try {
    const raw = localStorage.getItem(CONNECTIONS_KEY)
    if (!raw) {
      return []
    }
    return JSON.parse(raw)
  } catch {
    return []
  }
}


/** Persist sources to localStorage. */
export function saveSources(sources: Source[]): void {
  try {
    localStorage.setItem(SOURCES_KEY, JSON.stringify(sources))
  } catch {
    // localStorage may be full or unavailable
  }
}


/**
 * Load persisted sources.
 *
 * @return Parsed sources array.
 */
export function loadSources(): Source[] {
  try {
    const raw = localStorage.getItem(SOURCES_KEY)
    if (!raw) {
      return []
    }
    return JSON.parse(raw)
  } catch {
    return []
  }
}


/** Clear all persisted connections and sources. */
export function clearAll(): void {
  localStorage.removeItem(CONNECTIONS_KEY)
  localStorage.removeItem(SOURCES_KEY)
}


// ---------------------------------------------------------------------------
// Unified recent files store
// ---------------------------------------------------------------------------

/**
 * @return The versioned recent files store, migrating from legacy format if needed.
 */
function loadStore(): RecentFilesStore {
  try {
    const raw = localStorage.getItem(RECENT_FILES_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as RecentFilesStore
      if (parsed.version === RECENT_FILES_VERSION) {
        return parsed
      }
      return {version: RECENT_FILES_VERSION, files: []}
    }
    return migrateFromLegacy()
  } catch {
    return {version: RECENT_FILES_VERSION, files: []}
  }
}


/**
 * One-time migration from the old bldrs:recent-gdrive-files key.
 *
 * @return Migrated store (empty if migration fails or nothing to migrate).
 */
function migrateFromLegacy(): RecentFilesStore {
  const store: RecentFilesStore = {version: RECENT_FILES_VERSION, files: []}
  try {
    const raw = localStorage.getItem(LEGACY_GDRIVE_KEY)
    if (raw) {
      const old = JSON.parse(raw) as LegacyRecentFile[]
      store.files = old.map((f) => ({
        id: f.fileId,
        source: 'google-drive' as const,
        name: f.name,
        modelTitle: f.modelTitle,
        mimeType: f.mimeType,
        lastModifiedUtc: f.lastModifiedUtc,
        connectionId: f.connectionId,
        fileId: f.fileId,
      }))
      localStorage.removeItem(LEGACY_GDRIVE_KEY)
      saveStore(store)
    }
  } catch {
    // Migration failed — start fresh
  }
  return store
}


/** @param store The store to persist */
function saveStore(store: RecentFilesStore): void {
  try {
    localStorage.setItem(RECENT_FILES_KEY, JSON.stringify(store))
  } catch {
    // localStorage may be full or unavailable
  }
}


/**
 * Load all recent file entries across all sources.
 *
 * @return All recent entries.
 */
export function loadAllRecentFiles(): RecentFileEntry[] {
  return loadStore().files
}


/**
 * Load recent entries for a specific source.
 *
 * @param source The source to filter by.
 * @return Entries for the given source.
 */
export function loadRecentFilesBySource(source: RecentFileSource): RecentFileEntry[] {
  return loadStore().files.filter((f) => f.source === source)
}


/**
 * Load recent entries for a specific Google Drive connection.
 *
 * @param connectionId The connection ID to filter by.
 * @return Entries for the given connection.
 */
export function loadRecentFilesByConnectionId(connectionId: string): RecentFileEntry[] {
  return loadStore().files.filter((f) => f.connectionId === connectionId)
}


/**
 * Prepend an entry to the recent list, deduplicating by id+source and capping
 * at MAX_RECENT_PER_SOURCE entries per source.
 *
 * @param entry The entry to add.
 */
export function addRecentFileEntry(entry: RecentFileEntry): void {
  const store = loadStore()
  const withoutDupe = store.files.filter(
    (f) => !(f.id === entry.id && f.source === entry.source),
  )
  const withNew = [entry, ...withoutDupe]
  const counts = new Map<RecentFileSource, number>()
  store.files = withNew.filter((f) => {
    const count = counts.get(f.source) ?? 0
    if (count >= MAX_RECENT_PER_SOURCE) {
      return false
    }
    counts.set(f.source, count + 1)
    return true
  })
  saveStore(store)
}


/**
 * Remove the entries of one source whose ids are listed. Re-reads the store
 * at call time rather than taking a snapshot, so an entry added while the
 * caller was off doing async work (e.g. the OPFS existence sweep in
 * `pruneLocalRecents.js`) is not clobbered.
 *
 * @param source The source the ids belong to.
 * @param ids Entry ids to drop.
 */
export function removeRecentFileEntries(source: RecentFileSource, ids: string[]): void {
  if (ids.length === 0) {
    return
  }
  const drop = new Set(ids)
  const store = loadStore()
  store.files = store.files.filter((f) => !(f.source === source && drop.has(f.id)))
  saveStore(store)
}


/**
 * Remove every entry of one source.
 *
 * @param source The source to clear.
 */
export function clearRecentFilesBySource(source: RecentFileSource): void {
  const store = loadStore()
  store.files = store.files.filter((f) => f.source !== source)
  saveStore(store)
}


/**
 * Update the modelTitle of a recent entry by id.
 * No-op if no matching entry exists.
 *
 * @param id The entry id to update.
 * @param modelTitle The model title to set.
 */
export function updateRecentFileModelTitle(id: string, modelTitle: string): void {
  const store = loadStore()
  store.files = store.files.map((f) => f.id === id ? {...f, modelTitle} : f)
  saveStore(store)
}


/**
 * Update the lastModifiedUtc of a recent entry by id.
 * No-op if no matching entry exists.
 *
 * @param id The entry id to update.
 * @param lastModifiedUtc Milliseconds since epoch.
 */
export function updateRecentFileLastModified(id: string, lastModifiedUtc: number): void {
  const store = loadStore()
  store.files = store.files.map((f) => f.id === id ? {...f, lastModifiedUtc} : f)
  saveStore(store)
}


/**
 * The recents ledger as the loader takes it (`ctx.env.recents`,
 * loader/loadContext.js#LoadEnv): the loader reads an upload's real name from
 * it and stamps a GitHub model's last-modified time into it, but imports no
 * UI to do so (open-t200 slice 3a, design/tracks/open-t200/layering.md §4.3).
 */
export const recentsLedger = Object.freeze({
  loadAll: loadAllRecentFiles,
  updateLastModified: updateRecentFileLastModified,
})


/**
 * Store the id of the file currently being opened so its model name can be
 * back-filled after the IFC loads.
 *
 * @param id The entry id (fileId for GDrive, filename for local, sharePath for GitHub).
 */
export function setPendingModelNameUpdate(id: string): void {
  try {
    localStorage.setItem(PENDING_MODEL_UPDATE_KEY, id)
  } catch {
    // localStorage may be unavailable
  }
}


/**
 * Clear the pending model name update if it is for `id`, the recents entry
 * of the model whose name has just been read.
 *
 * The pending id is one slot for the next model to load, set where an open
 * starts (a drop, the Open dialog, the GitHub browser). It used to be taken
 * by whichever model's name came next, so an open left before its model was
 * up gave its entry the next model's name: a dropped model, left mid-load
 * for a sample, was listed under the sample's name in the drawer and Recents
 * (owner's preview test of #2448). Taken only by its own model, it waits for
 * that model, or for the next open to replace it.
 *
 * @param id The recents entry id of the model shown.
 * @return Whether the pending update was for it (and is now cleared).
 */
export function takePendingModelNameUpdate(id: string): boolean {
  try {
    if (localStorage.getItem(PENDING_MODEL_UPDATE_KEY) !== id) {
      return false
    }
    localStorage.removeItem(PENDING_MODEL_UPDATE_KEY)
    return true
  } catch {
    return false
  }
}
