import {flags} from '../FeatureFlags'
import {
  SingleModelReason,
  backgroundSessionsMode,
  isBackgroundSessionsOn,
  singleModelReason,
} from './backgroundSessionsMode'


// The cap's one predicate (engine-worker.md §5.2, "The cap: one predicate";
// open-t200 slice 1b declares it, and nothing widens the cap until 3b).
describe('utils/backgroundSessionsMode', () => {
  let originalLocation
  const setSearch = (search) => {
    Object.defineProperty(window, 'location', {writable: true, value: {...originalLocation, search}})
  }
  /**
   * @param {string} name
   * @param {boolean} isActive
   * @param {Function} body
   */
  const withStaticFlag = (name, isActive, body) => {
    const flag = flags.find((f) => f.name === name)
    const was = flag.isActive
    flag.isActive = isActive
    try {
      body()
    } finally {
      flag.isActive = was
    }
  }
  beforeEach(() => {
    originalLocation = window.location
  })
  afterEach(() => {
    Object.defineProperty(window, 'location', {writable: true, value: originalLocation})
  })

  it('declares disableBackgroundSessions off by default', () => {
    expect(flags.find((f) => f.name === 'disableBackgroundSessions')?.isActive).toBe(false)
  })

  it('is single-model outside workspace, which is the default', () => {
    setSearch('')
    expect(singleModelReason()).toBe(SingleModelReason.NO_WORKSPACE)
    expect(isBackgroundSessionsOn()).toBe(false)
    expect(backgroundSessionsMode()).toBe('off:noWorkspace')
  })

  it('allows background sessions under ?feature=workspace, and the kill switch takes it back', () => {
    setSearch('?feature=workspace')
    expect(singleModelReason()).toBeNull()
    expect(backgroundSessionsMode()).toBe('on')
    setSearch('?feature=workspace,disableBackgroundSessions')
    expect(singleModelReason()).toBe(SingleModelReason.KILL_SWITCH)
  })

  it('reads its reasons in order: the rollback, page loads, no workspace, the kill switch', () => {
    setSearch('?feature=disableSpaModelNav,disableBackgroundSessions')
    expect(singleModelReason()).toBe(SingleModelReason.PAGE_LOADS)
    withStaticFlag('disableBackgroundSessions', true, () => {
      expect(singleModelReason()).toBe(SingleModelReason.ROLLBACK)
    })
    setSearch('?feature=disableBackgroundSessions')
    expect(singleModelReason()).toBe(SingleModelReason.NO_WORKSPACE)
  })

  it('the static rollback beats a ?feature=workspace link', () => {
    setSearch('?feature=workspace')
    withStaticFlag('disableBackgroundSessions', true, () => {
      expect(singleModelReason()).toBe(SingleModelReason.ROLLBACK)
      expect(backgroundSessionsMode()).toBe('off:rollback')
    })
  })
})
