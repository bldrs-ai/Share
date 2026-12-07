/* eslint-disable no-magic-numbers */
import {MultisampleUnavailable, ViewerAntialiasing} from './antialiasing'


const mockFlags = {kill: false}
jest.mock('../FeatureFlags', () => ({
  flags: [],
  isFeatureEnabled: (name) => name === 'disableAntialiasing' && mockFlags.kill,
}))


/** @return {object} the CustomPostProcessor surface antialiasing drives */
function fakePostProcessor() {
  return {
    samples: 0,
    msActive: false,
    edge: null,
    builds: 0,
    disposes: 0,
    setMultisample(samples, active) {
      this.samples = samples
      this.msActive = active
    },
    setEdgeSmoothingActive(active, onReady) {
      if (!this.edge) {
        this.edge = {enabled: false, onReady}
        this.builds++
      }
      this.edge.enabled = active
      return true
    },
    getEdgePass() {
      return this.edge
    },
    renderPass: {onFailed: null},
    getRenderPass() {
      return this.renderPass
    },
    disposeEdgeSmoothing() {
      if (this.edge) {
        this.edge = null
        this.disposes++
      }
    },
  }
}


/**
 * @param {object} [opts]
 * @return {object} a ViewerAntialiasing on fakes, and the fakes
 */
function setup({maxSamples = 4} = {}) {
  const pp = fakePostProcessor()
  const overlay = {invalidate: jest.fn()}
  const paint = jest.fn()
  const tag = jest.fn()
  const report = jest.fn()
  const aa = new ViewerAntialiasing(pp, {maxSamples, getHoverOverlay: () => overlay, paint, tag, report})
  return {aa, pp, overlay, paint, tag, report}
}


describe('ViewerAntialiasing (#2525)', () => {
  afterEach(() => {
    mockFlags.kill = false
  })

  it('builds nothing and paints nothing with both off', () => {
    const s = setup()
    s.aa.setSetting({multisample: 'off', post: 'off'})
    expect(s.pp.samples).toBe(0)
    expect(s.pp.builds).toBe(0)
    expect(s.paint).not.toHaveBeenCalled()
  })

  it('turns Always on at once, dropping the hover cache and painting', () => {
    const s = setup()
    s.aa.setSetting({multisample: 'always', post: 'always'})
    expect(s.pp.samples).toBe(4)
    expect(s.pp.msActive).toBe(true)
    expect(s.pp.edge.enabled).toBe(true)
    expect(s.overlay.invalidate).toHaveBeenCalled()
    expect(s.paint).toHaveBeenCalledTimes(1)
    // Moving changes nothing for Always.
    s.aa.setAtRest(false)
    expect(s.pp.msActive && s.pp.edge.enabled).toBe(true)
    expect(s.paint).toHaveBeenCalledTimes(1)
  })

  it('runs At rest only at rest, keeping samples and pass through the move, and paints each switch', () => {
    const s = setup()
    s.aa.setSetting({multisample: 'rest', post: 'rest'})
    s.paint.mockClear()
    s.overlay.invalidate.mockClear()
    for (let cycle = 0; cycle < 10; cycle++) {
      s.aa.setAtRest(false)
      expect(s.pp.msActive).toBe(false)
      expect(s.pp.edge.enabled).toBe(false)
      // The target's samples stay asked for: no reallocation per cycle.
      expect(s.pp.samples).toBe(4)
      s.aa.setAtRest(true)
      expect(s.pp.msActive).toBe(true)
      expect(s.pp.edge.enabled).toBe(true)
    }
    expect(s.pp.builds).toBe(1)
    expect(s.paint).toHaveBeenCalledTimes(20)
    expect(s.overlay.invalidate).toHaveBeenCalledTimes(20)
  })

  it('takes edge smoothing out, and frees the samples, when set Off', () => {
    const s = setup()
    s.aa.setSetting({multisample: 'always', post: 'always'})
    s.aa.setSetting({multisample: 'off', post: 'off'})
    expect(s.pp.edge).toBeNull()
    expect(s.pp.disposes).toBe(1)
    expect(s.pp.samples).toBe(0)
  })

  it('never multisamples on a device without samples, and says why', () => {
    const s = setup({maxSamples: 1})
    expect(s.aa.multisampleUnavailable()).toBe(MultisampleUnavailable.NO_SAMPLES)
    s.aa.setSetting({multisample: 'always', post: 'off'})
    expect(s.pp.samples).toBe(0)
    expect(s.pp.msActive).toBe(false)
    expect(setup({maxSamples: 8}).aa.getSamples()).toBe(4)
  })

  it('paints again when SMAA\'s lookup textures have decoded', () => {
    const s = setup()
    s.aa.setSetting({multisample: 'off', post: 'always'})
    s.paint.mockClear()
    s.pp.edge.onReady()
    expect(s.paint).toHaveBeenCalledTimes(1)
  })

  it('tags Sentry with the setting, or the kill switch', () => {
    const s = setup()
    s.aa.setSetting({multisample: 'rest', post: 'always'})
    expect(s.tag).toHaveBeenLastCalledWith('antialiasing', 'ms:rest,post:always')
    const none = setup({maxSamples: 0})
    none.aa.setSetting({multisample: 'always', post: 'off'})
    expect(none.tag).toHaveBeenLastCalledWith('antialiasing', 'ms:noSamples,post:off')
    mockFlags.kill = true
    s.aa.setSetting({multisample: 'off', post: 'off'})
    expect(s.tag).toHaveBeenLastCalledWith('antialiasing', 'off:disableAntialiasing')
  })

  it('does nothing once disposed', () => {
    const s = setup()
    s.aa.dispose()
    s.aa.setSetting({multisample: 'always', post: 'always'})
    expect(s.pp.samples).toBe(0)
    expect(s.paint).not.toHaveBeenCalled()
  })

  it('turns multisampling off, and reports one warning, when a target fails its framebuffer check', () => {
    const s = setup()
    s.aa.setSetting({multisample: 'always', post: 'off'})
    const error = new Error('incomplete')
    s.pp.renderPass.onFailed(error)
    expect(s.aa.multisampleUnavailable()).toBe(MultisampleUnavailable.INCOMPLETE)
    expect(s.pp.samples).toBe(0)
    expect(s.pp.msActive).toBe(false)
    expect(s.report).toHaveBeenCalledTimes(1)
    expect(s.report).toHaveBeenCalledWith(error, expect.objectContaining({
      level: 'warning', fingerprint: ['antialiasing', 'multisample-incomplete']}))
    expect(s.tag).toHaveBeenLastCalledWith('antialiasing', 'ms:incomplete,post:off')
    // The setting itself is kept: another device may still multisample.
    expect(s.aa.getSetting().multisample).toBe('always')
  })

  it('tells its listeners when multisampling becomes unavailable, after falling back', () => {
    const s = setup()
    s.aa.setSetting({multisample: 'always', post: 'off'})
    const seen = []
    const kept = jest.fn((reason) => seen.push([reason, s.pp.msActive]))
    const removed = jest.fn()
    s.aa.onUnavailableChange(() => {
      throw new Error('a broken listener')
    })
    s.aa.onUnavailableChange(kept)
    s.aa.onUnavailableChange(removed)()
    s.pp.renderPass.onFailed(new Error('incomplete'))
    // Told once, with the fallback already applied, past a listener that threw.
    expect(seen).toEqual([[MultisampleUnavailable.INCOMPLETE, false]])
    expect(removed).not.toHaveBeenCalled()
  })
})
