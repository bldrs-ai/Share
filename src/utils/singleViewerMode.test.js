import {flags} from '../FeatureFlags'
import {ViewerPerOpenReason, isSingleViewerOn, viewerPerOpenReason} from './singleViewerMode'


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

  it('declares singleViewer off until 2e, with disableSingleViewer as its off-switch', () => {
    expect(flags.find((f) => f.name === 'singleViewer')?.isActive).toBe(false)
    expect(flags.find((f) => f.name === 'disableSingleViewer')?.isActive).toBe(false)
  })

  it('builds a viewer per open by default, and keeps one under ?feature=singleViewer', () => {
    setSearch('')
    expect(viewerPerOpenReason()).toBe(ViewerPerOpenReason.FLAG_OFF)
    expect(isSingleViewerOn()).toBe(false)
    setSearch('?feature=singleViewer')
    expect(viewerPerOpenReason()).toBeNull()
    expect(isSingleViewerOn()).toBe(true)
  })

  it('?feature=disableSingleViewer takes it back, even with the flag named', () => {
    setSearch('?feature=singleViewer,disableSingleViewer')
    expect(viewerPerOpenReason()).toBe(ViewerPerOpenReason.KILL_SWITCH)
    expect(isSingleViewerOn()).toBe(false)
  })

  it('with singleViewer on in FeatureFlags.js, the kill switch still takes it back', () => {
    withStaticFlag('singleViewer', true, () => {
      setSearch('')
      expect(isSingleViewerOn()).toBe(true)
      setSearch('?feature=disableSingleViewer')
      expect(viewerPerOpenReason()).toBe(ViewerPerOpenReason.KILL_SWITCH)
    })
  })

  it('the static rollback beats every URL and the static flag', () => {
    withStaticFlag('singleViewer', true, () => {
      withStaticFlag('disableSingleViewer', true, () => {
        setSearch('?feature=singleViewer')
        expect(viewerPerOpenReason()).toBe(ViewerPerOpenReason.ROLLBACK)
        expect(isSingleViewerOn()).toBe(false)
      })
    })
  })
})
