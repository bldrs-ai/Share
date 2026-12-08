import type {KeyStore} from './keyStore'


/**
 * localStorage name of a provider's key: one item per provider. Not the old
 * chat's `openrouter_api_key` (`Components/Bot/legacyKey.js` deletes that name
 * at every startup, so a key kept under it would be deleted on the next load).
 */
export const DEVICE_KEY_PREFIX = 'bldrs.assist.key.'


/**
 * A key store that remembers keys on this device (ai-workspace.md §"Key
 * custody", the owner's 2026-12-08 default: remembered until the user
 * forgets it, a visible Forget beside the field). Reads localStorage once at
 * creation, so a reload or a new tab has the key; every change is written
 * through. Memory is the working copy: when storage is missing, blocked or
 * full, the key just lives in this tab until it closes, and nothing throws.
 *
 * Storage at rest does not stop script running in the page from reading the
 * key (XSS); it only keeps the key from needing re-entry. The key still goes
 * nowhere but the transport's own provider (keyStore.ts).
 *
 * Another tab's change (a key saved or forgotten there) arrives as a
 * `storage` event, so a Forget in one tab does not leave a stale key sending
 * from another.
 *
 * @param storage a Storage, or undefined for `globalThis.localStorage` (read
 *   inside a try: merely touching it throws in some sandboxed frames)
 * @return the store, with `dispose` to detach the cross-tab listener
 */
export function createDeviceKeyStore(storage?: Storage | null): KeyStore & {dispose: () => void} {
  const store = storage === undefined ? defaultStorage() : storage
  const keys = new Map<string, string>()
  const listeners = new Set<() => void>()
  const notify = () => listeners.forEach((cb) => cb())

  const read = (provider: string): string | null => {
    try {
      const value = store?.getItem(DEVICE_KEY_PREFIX + provider)?.trim()
      return value ? value : null
    } catch {
      return null
    }
  }
  const write = (provider: string, key: string | null) => {
    try {
      if (key === null) {
        store?.removeItem(DEVICE_KEY_PREFIX + provider)
      } else {
        store?.setItem(DEVICE_KEY_PREFIX + provider, key)
      }
    } catch {
      // Blocked or full: the key stays in memory for this tab.
    }
  }
  const forget = (provider: string) => {
    // Storage first: a key must not survive a Forget because memory was empty.
    write(provider, null)
    if (keys.delete(provider)) {
      notify()
    }
  }

  const onStorage = (event: StorageEvent) => {
    if (event.storageArea !== store || !event.key?.startsWith(DEVICE_KEY_PREFIX)) {
      return
    }
    const provider = event.key.slice(DEVICE_KEY_PREFIX.length)
    const next = read(provider)
    if ((keys.get(provider) ?? null) === next) {
      return
    }
    if (next === null) {
      keys.delete(provider)
    } else {
      keys.set(provider, next)
    }
    notify()
  }
  const hasWindow = typeof window !== 'undefined'
  if (hasWindow) {
    window.addEventListener('storage', onStorage)
  }

  // Startup read. The provider ids are whatever is stored under the prefix;
  // enumerating can throw like any other storage call.
  try {
    for (let i = 0; store && i < store.length; i++) {
      const name = store.key(i)
      if (name?.startsWith(DEVICE_KEY_PREFIX)) {
        const provider = name.slice(DEVICE_KEY_PREFIX.length)
        const value = read(provider)
        if (value !== null) {
          keys.set(provider, value)
        }
      }
    }
  } catch {
    // Unreadable storage: start with no remembered keys.
  }

  return {
    get: (provider) => keys.get(provider) ?? null,
    set: (provider, key) => {
      const trimmed = key.trim()
      if (trimmed === '') {
        forget(provider)
        return
      }
      keys.set(provider, trimmed)
      write(provider, trimmed)
      notify()
    },
    forget,
    subscribe: (cb) => {
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
      }
    },
    dispose: () => {
      if (hasWindow) {
        window.removeEventListener('storage', onStorage)
      }
    },
  }
}


/** @return localStorage, or null when this page may not touch it */
function defaultStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}
