import {flags} from '../FeatureFlags'
import {ViewerPerOpenReason, isSingleViewerOn, viewerMode, viewerPerOpenReason} from './singleViewerMode'


// The single viewer's one predicate (layering.md §7 "2c–2e"; engine-worker.md
// §5.2a "Its slices").
describe('utils/singleViewerMode', () => {
  let originalLocation
  const setSearch = (search) => {
    Object.defineProperty(window, 'location', {writable: true, value: {...originalLocation, search}})
  }
  /**
   * Run `body` with a static flag forced, and put it back after.
   *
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

  it('declares singleViewer on since 2e, with disableSingleViewer as its off-switch', () => {
    expect(flags.find((f) => f.name === 'singleViewer')?.isActive).toBe(true)
    expect(flags.find((f) => f.name === 'disableSingleViewer')?.isActive).toBe(false)
  })

  it('keeps one viewer by default, and on a link that still names singleViewer', () => {
    setSearch('')
    expect(viewerPerOpenReason()).toBeNull()
    expect(isSingleViewerOn()).toBe(true)
    expect(viewerMode()).toBe('single')
    setSearch('?feature=singleViewer')
    expect(viewerPerOpenReason()).toBeNull()
  })

  it('?feature=disableSingleViewer, the session kill switch, builds a viewer per open', () => {
    setSearch('?feature=disableSingleViewer')
    expect(viewerPerOpenReason()).toBe(ViewerPerOpenReason.KILL_SWITCH)
    expect(isSingleViewerOn()).toBe(false)
    expect(viewerMode()).toBe('per-open:disableSingleViewer')
    // Even with the flag named too: a burn-in link carried into a session
    // that reloaded with the kill switch.
    setSearch('?feature=singleViewer,disableSingleViewer')
    expect(viewerPerOpenReason()).toBe(ViewerPerOpenReason.KILL_SWITCH)
  })

  it('a static singleViewer: false is not the rollback: a URL still opts back in', () => {
    withStaticFlag('singleViewer', false, () => {
      setSearch('')
      expect(viewerPerOpenReason()).toBe(ViewerPerOpenReason.FLAG_OFF)
      expect(viewerMode()).toBe('per-open:flagOff')
      setSearch('?feature=singleViewer')
      expect(isSingleViewerOn()).toBe(true)
    })
  })

  it('the static rollback beats every URL and the static flag', () => {
    withStaticFlag('disableSingleViewer', true, () => {
      setSearch('')
      expect(viewerPerOpenReason()).toBe(ViewerPerOpenReason.ROLLBACK)
      expect(viewerMode()).toBe('per-open:rollback')
      setSearch('?feature=singleViewer')
      expect(viewerPerOpenReason()).toBe(ViewerPerOpenReason.ROLLBACK)
      expect(isSingleViewerOn()).toBe(false)
    })
  })
})
