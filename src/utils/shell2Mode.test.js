import {flags, isFeatureEnabled} from '../FeatureFlags'
import {Shell2Reason, isShell2On, shell2Reason} from './shell2Mode'


describe('utils/shell2Mode', () => {
  let originalLocation
  const setSearch = (search) => {
    Object.defineProperty(window, 'location', {writable: true, value: {...originalLocation, search}})
  }
  /**
   * Run `body` with a static flag forced, and put the flag list back after.
   * `disableShell2` does not exist until rollout step 2, so it is pushed for
   * the test and removed again.
   *
   * @param {string} name
   * @param {boolean} isActive
   * @param {Function} body
   */
  const withStaticFlag = (name, isActive, body) => {
    let flag = flags.find((f) => f.name === name)
    const isAdded = !flag
    if (isAdded) {
      flag = {name, isActive: false}
      flags.push(flag)
    }
    const was = flag.isActive
    flag.isActive = isActive
    try {
      body()
    } finally {
      flag.isActive = was
      if (isAdded) {
        flags.splice(flags.indexOf(flag), 1)
      }
    }
  }
  beforeEach(() => {
    originalLocation = window.location
  })
  afterEach(() => {
    Object.defineProperty(window, 'location', {writable: true, value: originalLocation})
  })


  it('declares shell2 off by default', () => {
    expect(flags.find((f) => f.name === 'shell2')?.isActive).toBe(false)
  })

  it('is off on a plain URL and on unrelated flags', () => {
    for (const search of ['', '?feature=workspace', '?feature=shell']) {
      setSearch(search)
      expect(shell2Reason()).toBeNull()
      expect(isShell2On()).toBe(false)
    }
  })

  it('is on with ?feature=shell2, alone or among other flags, in any case', () => {
    for (const search of ['?feature=shell2', '?feature=workspace,shell2', '?feature=Shell2']) {
      setSearch(search)
      expect(shell2Reason()).toBe(Shell2Reason.FLAG)
      expect(isShell2On()).toBe(true)
    }
  })

  it('reads a query string it is given instead of the window\'s', () => {
    setSearch('')
    expect(shell2Reason('?feature=shell2')).toBe(Shell2Reason.FLAG)
    setSearch('?feature=shell2')
    expect(shell2Reason('')).toBeNull()
    expect(isShell2On('?feature=other')).toBe(false)
  })

  it('?feature=disableShell2 keeps the old shell, even with shell2 named', () => {
    for (const search of ['?feature=disableShell2', '?feature=shell2,disableShell2']) {
      setSearch(search)
      expect(shell2Reason()).toBe(Shell2Reason.KILL_SWITCH_URL)
      expect(isShell2On()).toBe(false)
    }
  })

  it('with shell2 on in FeatureFlags.js, the page shows the new shell without a URL flag', () => {
    withStaticFlag('shell2', true, () => {
      setSearch('')
      expect(shell2Reason()).toBe(Shell2Reason.FLAG)
    })
  })

  // The rollback has to beat a URL opt-in, which isFeatureEnabled's OR of
  // static and URL would honour (the trap spaModelNavMode.js documents).
  it('the static kill switch wins over ?feature=shell2 and a static shell2', () => {
    withStaticFlag('disableShell2', true, () => {
      for (const search of ['', '?feature=shell2', '?feature=shell2,workspace']) {
        setSearch(search)
        expect(shell2Reason()).toBe(Shell2Reason.KILL_SWITCH_STATIC)
        expect(isShell2On()).toBe(false)
      }
      withStaticFlag('shell2', true, () => {
        setSearch('?feature=shell2')
        expect(shell2Reason()).toBe(Shell2Reason.KILL_SWITCH_STATIC)
      })
    })
  })

  it('?feature=shell2 turns workspace on too (interface-shell.md §5)', () => {
    setSearch('?feature=shell2')
    expect(isFeatureEnabled('workspace')).toBe(true)
    setSearch('?feature=workspace')
    expect(isFeatureEnabled('shell2')).toBe(false)
  })
})
