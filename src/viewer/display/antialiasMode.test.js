/* eslint-disable no-magic-numbers */
import Cookies from 'js-cookie'
import {
  ANTIALIASING_OFF,
  AntialiasMode,
  AntialiasingOffReason,
  DEFAULT_ANTIALIASING,
  antialiasingOffReason,
  antialiasingOrDefault,
  decodeAntialiasing,
  defaultAntialiasing,
  encodeAntialiasing,
  getAntialiasing,
  isMethodActive,
  multisampleSamplesFor,
  resetAntialiasingForTest,
  setAntialiasing,
} from './antialiasMode'


const mockFlags = {rollback: false, kill: false}
jest.mock('../../FeatureFlags', () => ({
  get flags() {
    return [{name: 'disableAntialiasing', isActive: mockFlags.rollback}]
  },
  isFeatureEnabled: (name) => name === 'disableAntialiasing' && mockFlags.kill,
}))


describe('viewer/display/antialiasMode (#2525)', () => {
  const savedOptIn = process.env.ANTIALIASING_IS_OPT_IN
  afterEach(() => {
    mockFlags.rollback = false
    mockFlags.kill = false
    resetAntialiasingForTest()
    Cookies.remove('preferences.antialiasing')
    if (savedOptIn === undefined) {
      delete process.env.ANTIALIASING_IS_OPT_IN
    } else {
      process.env.ANTIALIASING_IS_OPT_IN = savedOptIn
    }
    delete globalThis.__bldrsAntialiasingOptIn
  })

  it('defaults to edge smoothing at rest and multisampling off', () => {
    expect(DEFAULT_ANTIALIASING).toEqual({multisample: 'off', post: 'rest'})
    expect(getAntialiasing()).toEqual(DEFAULT_ANTIALIASING)
  })

  it('runs a method Always, At rest only at rest, and Off never', () => {
    expect(isMethodActive(AntialiasMode.ALWAYS, false)).toBe(true)
    expect(isMethodActive(AntialiasMode.REST, true)).toBe(true)
    expect(isMethodActive(AntialiasMode.REST, false)).toBe(false)
    expect(isMethodActive(AntialiasMode.OFF, true)).toBe(false)
  })

  it('fills a partial or malformed setting from the default', () => {
    expect(antialiasingOrDefault({post: 'always'})).toEqual({multisample: 'off', post: 'always'})
    expect(antialiasingOrDefault({multisample: 'sometimes', post: 7})).toEqual(DEFAULT_ANTIALIASING)
    expect(antialiasingOrDefault(null)).toEqual(DEFAULT_ANTIALIASING)
  })

  it('asks for 4 samples, capped by MAX_SAMPLES, and none under 2', () => {
    expect(multisampleSamplesFor(16)).toBe(4)
    expect(multisampleSamplesFor(2)).toBe(2)
    expect(multisampleSamplesFor(1)).toBe(0)
    expect(multisampleSamplesFor(undefined)).toBe(0)
  })

  it('round-trips the cookie form, and reads junk as nothing', () => {
    const value = {multisample: 'always', post: 'off'}
    expect(decodeAntialiasing(encodeAntialiasing(value))).toEqual(value)
    expect(decodeAntialiasing('m=nope')).toBeNull()
    expect(decodeAntialiasing(undefined)).toBeNull()
  })

  it('keeps the user\'s setting in a cookie for the device', () => {
    setAntialiasing({multisample: 'rest'})
    expect(Cookies.get('preferences.antialiasing')).toBe('m=rest;p=rest')
    // A new page: the cookie is read back.
    resetAntialiasingForTest()
    expect(getAntialiasing()).toEqual({multisample: 'rest', post: 'rest'})
  })

  it('keeps it for the page when the cookie can\'t be written', () => {
    const set = jest.spyOn(Cookies, 'set').mockImplementation(() => {
      throw new Error('blocked')
    })
    try {
      expect(setAntialiasing({post: 'always'})).toEqual({multisample: 'off', post: 'always'})
      expect(getAntialiasing()).toEqual({multisample: 'off', post: 'always'})
    } finally {
      set.mockRestore()
    }
  })

  it('is both off under the kill switch or the rollback, whatever was kept', () => {
    setAntialiasing({multisample: 'always', post: 'always'})
    mockFlags.kill = true
    expect(antialiasingOffReason()).toBe(AntialiasingOffReason.KILL_SWITCH)
    expect(getAntialiasing()).toEqual(ANTIALIASING_OFF)
    mockFlags.rollback = true
    expect(antialiasingOffReason()).toBe(AntialiasingOffReason.ROLLBACK)
    mockFlags.kill = false
    expect(getAntialiasing()).toEqual(ANTIALIASING_OFF)
  })

  it('starts both off in the Playwright build until the page opts in', () => {
    process.env.ANTIALIASING_IS_OPT_IN = 'true'
    expect(defaultAntialiasing()).toEqual(ANTIALIASING_OFF)
    expect(getAntialiasing()).toEqual(ANTIALIASING_OFF)
    globalThis.__bldrsAntialiasingOptIn = true
    expect(defaultAntialiasing()).toEqual(DEFAULT_ANTIALIASING)
  })
})
