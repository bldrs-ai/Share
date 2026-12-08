import {DEVICE_KEY_PREFIX, createDeviceKeyStore} from './deviceKeyStore'
import {OPENROUTER_KEY_ID} from './keyStore'


const NAME = DEVICE_KEY_PREFIX + OPENROUTER_KEY_ID


describe('assist/deviceKeyStore', () => {
  let stores
  const make = (storage) => {
    const store = createDeviceKeyStore(storage)
    stores.push(store)
    return store
  }

  beforeEach(() => {
    stores = []
    localStorage.clear()
  })

  afterEach(() => {
    stores.forEach((s) => s.dispose())
  })

  it('writes a trimmed key through to localStorage under one name', () => {
    const store = make()
    store.set(OPENROUTER_KEY_ID, '  sk-or-1  ')
    expect(store.get(OPENROUTER_KEY_ID)).toBe('sk-or-1')
    expect(localStorage.getItem(NAME)).toBe('sk-or-1')
  })

  it('a store made later (a reload, a new tab) reads the key at startup', () => {
    make().set(OPENROUTER_KEY_ID, 'sk-or-1')
    expect(make().get(OPENROUTER_KEY_ID)).toBe('sk-or-1')
  })

  it('does not read the old chat\'s plaintext name, which startup deletes', () => {
    localStorage.setItem('openrouter_api_key', 'sk-or-old')
    expect(make().get(OPENROUTER_KEY_ID)).toBe(null)
  })

  it('forget and an empty key remove it from storage and memory, and tell subscribers', () => {
    const store = make()
    const changes = jest.fn()
    store.subscribe(changes)
    store.set(OPENROUTER_KEY_ID, 'sk-or-1')
    store.forget(OPENROUTER_KEY_ID)
    expect(store.get(OPENROUTER_KEY_ID)).toBe(null)
    expect(localStorage.getItem(NAME)).toBe(null)
    store.set(OPENROUTER_KEY_ID, 'sk-or-2')
    store.set(OPENROUTER_KEY_ID, '  ')
    expect(localStorage.getItem(NAME)).toBe(null)
    expect(make().get(OPENROUTER_KEY_ID)).toBe(null)
    expect(changes).toHaveBeenCalledTimes(4)
  })

  it('forget clears storage even when this tab\'s memory never had the key', () => {
    localStorage.setItem(NAME, 'sk-or-other-tab')
    const store = make()
    localStorage.setItem(NAME, 'sk-or-written-after-start')
    store.forget(OPENROUTER_KEY_ID)
    expect(localStorage.getItem(NAME)).toBe(null)
  })

  it('keeps the key in memory for the tab when storage throws, and never throws', () => {
    const boom = () => {
      throw new Error('blocked')
    }
    const blocked = {getItem: boom, setItem: boom, removeItem: boom, key: boom, length: 1}
    const store = make(blocked)
    expect(store.get(OPENROUTER_KEY_ID)).toBe(null)
    expect(() => store.set(OPENROUTER_KEY_ID, 'sk-or-1')).not.toThrow()
    expect(store.get(OPENROUTER_KEY_ID)).toBe('sk-or-1')
    expect(() => store.forget(OPENROUTER_KEY_ID)).not.toThrow()
    expect(store.get(OPENROUTER_KEY_ID)).toBe(null)
  })

  it('works with no storage at all', () => {
    const store = make(null)
    store.set(OPENROUTER_KEY_ID, 'sk-or-1')
    expect(store.get(OPENROUTER_KEY_ID)).toBe('sk-or-1')
  })

  it('follows another tab\'s save and Forget', () => {
    const store = make()
    const changes = jest.fn()
    store.subscribe(changes)
    localStorage.setItem(NAME, 'sk-or-from-tab-b')
    window.dispatchEvent(new StorageEvent('storage', {key: NAME, storageArea: localStorage}))
    expect(store.get(OPENROUTER_KEY_ID)).toBe('sk-or-from-tab-b')
    localStorage.removeItem(NAME)
    window.dispatchEvent(new StorageEvent('storage', {key: NAME, storageArea: localStorage}))
    expect(store.get(OPENROUTER_KEY_ID)).toBe(null)
    expect(changes).toHaveBeenCalledTimes(2)
  })

  it('the key goes to no other storage', () => {
    make().set(OPENROUTER_KEY_ID, 'sk-or-secret')
    expect(JSON.stringify({...sessionStorage})).not.toContain('sk-or-secret')
    expect(document.cookie).not.toContain('sk-or-secret')
  })
})
