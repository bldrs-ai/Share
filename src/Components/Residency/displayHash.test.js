/* eslint-disable no-magic-numbers */
import {
  HASH_PREFIX_DISPLAY,
  mergeDisplayTerms,
  modelDisplayParams,
  readModelDisplayHash,
  writeModelDisplayHash,
} from './displayHash'
import {ColorMode} from '../../viewer/display/colorMode'
import {RESIDENCY_DEFAULT} from '../../viewer/display/residencyMode'
import {ShadingMode} from '../../viewer/display/shadingMode'
import {ResidencyMetric} from '../../model/ResidencyController'


const {AUTO, SOURCE} = ColorMode
const {SHADED, WIREFRAME} = ShadingMode
const {MEMORY, DISTANCE, OCCUPANCY} = ResidencyMetric

/**
 * A location double that emulates the browser's `hash` normalization:
 * assigning a non-empty value without a leading `#` stores it with one
 * (as `location.hash = 'd:…'` becomes `#d:…`), and an empty value clears it.
 * Without this, `getHashParams`' `substring(1)` would eat the first token's
 * leading character after `addHashParams` writes a bare string.
 *
 * @param {string} [initial] initial hash (with or without `#`)
 * @return {object} location-like `{hash}`
 */
function loc(initial = '') {
  let value = initial && !initial.startsWith('#') ? `#${initial}` : initial
  return {
    get hash() {
      return value
    },
    set hash(next) {
      value = next && !next.startsWith('#') ? `#${next}` : next
    },
  }
}


/**
 * A full appearance, defaults filled in — what the Display menu resolves to.
 *
 * @param {object} [patch] axes to move off their defaults
 * @return {object} `{color, shading, residency}`
 */
function appearance(patch = {}) {
  return {color: AUTO, shading: SHADED, residency: {...RESIDENCY_DEFAULT}, ...patch}
}


describe('modelDisplayParams', () => {
  it('emits nothing for the default display (auto + shaded + fully resident)', () => {
    expect(modelDisplayParams(appearance())).toEqual({})
    // …and nothing for an appearance with no axes set at all.
    expect(modelDisplayParams()).toEqual({})
  })

  it('emits only the non-default axes', () => {
    expect(modelDisplayParams(appearance({color: SOURCE}))).toEqual({color: 'src'})
    expect(modelDisplayParams(appearance({shading: WIREFRAME}))).toEqual({wire: '1'})
    expect(modelDisplayParams(appearance({residency: {percent: 40, metric: MEMORY}})))
      .toEqual({res: '40.memory'})
    expect(modelDisplayParams(appearance({
      color: SOURCE,
      shading: WIREFRAME,
      residency: {percent: 40, metric: MEMORY},
    }))).toEqual({color: 'src', wire: '1', res: '40.memory'})
  })

  it('drops the metric suffix when the metric is the default', () => {
    expect(modelDisplayParams(appearance({residency: {percent: 40, metric: RESIDENCY_DEFAULT.metric}})))
      .toEqual({res: '40'})
  })

  it('emits a non-default metric even at full residency', () => {
    // Inert on screen (nothing is being evicted at 100%), but it is still a
    // choice the user made in the menu, so the link has to carry it.
    expect(modelDisplayParams(appearance({residency: {percent: 100, metric: DISTANCE}})))
      .toEqual({res: '100.distance'})
  })

  it('emits 0% as a STRING so it survives the encoder', () => {
    // getEncodedParam writes a bare key for a falsy value, so a numeric 0
    // would come out as `res` with no `=0` and read back as unset.
    expect(modelDisplayParams(appearance({residency: {percent: 0, metric: RESIDENCY_DEFAULT.metric}})))
      .toEqual({res: '0'})
  })
})


describe('#d: round-trip', () => {
  // Read returns only the NON-default axes — the permalink never carries a
  // default, so a default axis comes back unset (the consumer leaves the
  // model at its default). That's the property that keeps links minimal.
  const cases = [
    ['source only', {color: SOURCE}, {color: SOURCE}],
    ['wireframe only', {shading: WIREFRAME}, {shading: WIREFRAME}],
    ['residency percent only', {residency: {percent: 40, metric: RESIDENCY_DEFAULT.metric}},
      {residency: {percent: 40}}],
    ['residency percent + metric', {residency: {percent: 40, metric: MEMORY}},
      {residency: {percent: 40, metric: MEMORY}}],
    ['residency metric only', {residency: {percent: 100, metric: DISTANCE}},
      {residency: {percent: 100, metric: DISTANCE}}],
    ['fully evicted', {residency: {percent: 0, metric: RESIDENCY_DEFAULT.metric}},
      {residency: {percent: 0}}],
    ['all three', {color: SOURCE, shading: WIREFRAME, residency: {percent: 25, metric: MEMORY}},
      {color: SOURCE, shading: WIREFRAME, residency: {percent: 25, metric: MEMORY}}],
    ['manual motion residency', {motionResidency: {mode: 'manual', percent: 25, metric: OCCUPANCY}},
      {motionResidency: {mode: 'manual', percent: 25}}],
    ['manual motion residency + metric', {motionResidency: {mode: 'manual', percent: 0, metric: MEMORY}},
      {motionResidency: {mode: 'manual', percent: 0, metric: MEMORY}}],
    ['auto motion residency, non-default metric', {motionResidency: {mode: 'auto', percent: 60, metric: DISTANCE}},
      {motionResidency: {mode: 'auto', metric: DISTANCE}}],
    ['at rest and in motion together', {residency: {percent: 50, metric: OCCUPANCY},
      motionResidency: {mode: 'manual', percent: 20, metric: OCCUPANCY}},
    {residency: {percent: 50}, motionResidency: {mode: 'manual', percent: 20}}],
  ]
  it.each(cases)('write then read: %s', (_label, patch, expected) => {
    const location = loc()
    writeModelDisplayHash(location, appearance(patch))
    expect(readModelDisplayHash(location)).toEqual(expected)
  })

  it('writes no d: token when everything is default', () => {
    const location = loc()
    writeModelDisplayHash(location, appearance())
    expect(location.hash).not.toContain(`${HASH_PREFIX_DISPLAY}:`)
    expect(readModelDisplayHash(location)).toEqual({})
  })

  it('drops a stale axis when it returns to default while others stay set', () => {
    // Regression (Codex review on #1714): addHashParams MERGES into the
    // existing token, so Source+Wireframe -> Auto+Wireframe kept `color=src`
    // and the shared URL restored the wrong display. The write must set or
    // drop every one of its own keys. Extended to all three axes — with residency in the
    // token there are now two ways for a stale term to survive a write.
    const location = loc()
    const all = {color: SOURCE, shading: WIREFRAME, residency: {percent: 40, metric: MEMORY}}

    writeModelDisplayHash(location, appearance(all))
    writeModelDisplayHash(location, appearance({...all, color: AUTO}))
    expect(location.hash).not.toContain('color')
    expect(readModelDisplayHash(location))
      .toEqual({shading: WIREFRAME, residency: {percent: 40, metric: MEMORY}})

    writeModelDisplayHash(location, appearance(all))
    writeModelDisplayHash(location, appearance({...all, shading: SHADED}))
    expect(location.hash).not.toContain('wire')
    expect(readModelDisplayHash(location))
      .toEqual({color: SOURCE, residency: {percent: 40, metric: MEMORY}})

    writeModelDisplayHash(location, appearance(all))
    writeModelDisplayHash(location, appearance({...all, residency: {...RESIDENCY_DEFAULT}}))
    expect(location.hash).not.toContain('res')
    expect(readModelDisplayHash(location)).toEqual({color: SOURCE, shading: WIREFRAME})
  })

  it('clears the d: token when state returns to default, keeping other tokens', () => {
    const location = loc('#c:1,2,3,4,5,6')
    writeModelDisplayHash(location, appearance({color: SOURCE, residency: {percent: 40}}))
    expect(location.hash).toContain(`${HASH_PREFIX_DISPLAY}:`)
    writeModelDisplayHash(location, appearance())
    // d: gone, camera token untouched.
    expect(location.hash).not.toContain(`${HASH_PREFIX_DISPLAY}:`)
    expect(location.hash).toContain('c:1,2,3,4,5,6')
  })

  it('co-exists with a camera token', () => {
    const location = loc('#c:1,2,3,4,5,6')
    writeModelDisplayHash(location, appearance({color: SOURCE}))
    expect(location.hash).toContain('c:1,2,3,4,5,6')
    expect(readModelDisplayHash(location)).toEqual({color: SOURCE})
  })
})


describe('the motion residency term', () => {
  it('writes nothing for Auto + occupancy, whatever the inert percent', () => {
    expect(modelDisplayParams(appearance({motionResidency: {mode: 'auto', percent: 30, metric: OCCUPANCY}})))
      .toEqual({})
  })

  it('spells the terms res=, then mres=', () => {
    const location = loc()
    writeModelDisplayHash(location, appearance({
      residency: {percent: 50, metric: OCCUPANCY},
      motionResidency: {mode: 'manual', percent: 20, metric: MEMORY},
    }))
    expect(location.hash).toBe('#d:res=50,mres=20.memory')
  })

  it('drops a junk amount but keeps a good metric, and ignores a bare mres', () => {
    expect(readModelDisplayHash(loc('d:mres=lots.distance'))).toEqual({motionResidency: {metric: DISTANCE}})
    expect(readModelDisplayHash(loc('d:mres=140'))).toEqual({})
    expect(readModelDisplayHash(loc('d:mres'))).toEqual({})
  })
})


describe('readModelDisplayHash tolerance', () => {
  it('returns empty for no token', () => {
    expect(readModelDisplayHash(loc(''))).toEqual({})
    expect(readModelDisplayHash(loc('#c:1,2,3'))).toEqual({})
  })

  it('drops unknown axis values instead of throwing', () => {
    // A hand-edited / future-versioned token: apply what's understood.
    expect(readModelDisplayHash(loc('#d:color=magenta,wire=1')))
      .toEqual({shading: WIREFRAME})
  })

  it('reads explicit defaults too (auto / shaded)', () => {
    expect(readModelDisplayHash(loc('#d:color=auto'))).toEqual({color: AUTO})
    expect(readModelDisplayHash(loc('#d:wire=0'))).toEqual({shading: SHADED})
  })

  it('keeps the half of res it understands', () => {
    expect(readModelDisplayHash(loc('#d:res=40.nonsense'))).toEqual({residency: {percent: 40}})
    expect(readModelDisplayHash(loc('#d:res=abc.memory'))).toEqual({residency: {metric: MEMORY}})
  })

  it('drops an out-of-range or unparseable percent', () => {
    expect(readModelDisplayHash(loc('#d:res=999'))).toEqual({})
    expect(readModelDisplayHash(loc('#d:res=-1'))).toEqual({})
    expect(readModelDisplayHash(loc('#d:res=abc'))).toEqual({})
  })

  it('does not read a bare `res` as a fully evicted model', () => {
    // getObjectParams decodes a keyless term to the NUMBER 0; without the
    // typeof guard `#d:res` would hide the whole model.
    expect(readModelDisplayHash(loc('#d:res'))).toEqual({})
  })
})


describe('sharing #d: with the hide / isolate terms', () => {
  it('a display write keeps the visibility terms, and the reverse', () => {
    const location = loc('#c:1,2,3,4,5,6')
    mergeDisplayTerms(location, {hide: 'e12+e34', iso: 'e5'})
    writeModelDisplayHash(location, appearance({color: SOURCE, shading: WIREFRAME}))
    expect(location.hash).toBe('#c:1,2,3,4,5,6;d:color=src,wire=1,hide=e12+e34,iso=e5')
    writeModelDisplayHash(location, appearance())
    expect(location.hash).toBe('#c:1,2,3,4,5,6;d:hide=e12+e34,iso=e5')
    writeModelDisplayHash(location, appearance({color: SOURCE}))
    mergeDisplayTerms(location, {hide: null, show: '', iso: null})
    expect(location.hash).toBe('#c:1,2,3,4,5,6;d:color=src')
  })

  it('keeps a key it doesn\'t know, after the ones it does', () => {
    const location = loc('#d:future=1,hide=e1')
    mergeDisplayTerms(location, {color: 'src'})
    expect(location.hash).toBe('#d:color=src,hide=e1,future=1')
  })

  it('removes the token once it is empty, and leaves the hash alone when nothing changes', () => {
    const location = loc('#c:1,2,3,4,5,6;d:hide=e1')
    const writes = []
    const spy = {
      get hash() {
        return location.hash
      },
      set hash(next) {
        writes.push(next)
        location.hash = next
      },
    }
    mergeDisplayTerms(spy, {hide: 'e1'})
    expect(writes).toEqual([])
    mergeDisplayTerms(spy, {hide: null})
    expect(location.hash).toBe('#c:1,2,3,4,5,6')
    writes.length = 0
    mergeDisplayTerms(spy, {hide: null})
    expect(writes).toEqual([])
  })
})


describe('the volume terms', () => {
  it('writes nothing for a volume as it loads', () => {
    expect(modelDisplayParams(appearance({volume: {window: null, opacity: 100}}))).toEqual({})
  })

  it('writes the window in the volume\'s units, joined by _, and the opacity', () => {
    // Negative and fractional ends: why the separator isn't `.`.
    expect(modelDisplayParams(appearance({volume: {window: [-500, 300], opacity: 60}})))
      .toEqual({vw: '-500_300', vo: '60'})
    expect(modelDisplayParams(appearance({volume: {window: [0.125, 0.8], opacity: 100}})))
      .toEqual({vw: '0.125_0.8'})
    // Eight significant figures: a 1-unit window at large values keeps its
    // two ends apart, and float noise past float32's precision is dropped.
    expect(modelDisplayParams(appearance({volume: {window: [10100, 10101], opacity: 100}})))
      .toEqual({vw: '10100_10101'})
    expect(modelDisplayParams(appearance({volume: {window: [0.1 + 0.2, 0.8], opacity: 100}})))
      .toEqual({vw: '0.3_0.8'})
  })

  it.each([
    ['window', {window: [-500, 300], opacity: 100}, {volume: {window: [-500, 300], opacity: 100}}],
    ['opacity', {window: null, opacity: 40}, {volume: {window: null, opacity: 40}}],
    ['both', {window: [0.125, 0.8], opacity: 150}, {volume: {window: [0.125, 0.8], opacity: 150}}],
  ])('round-trips the %s', (_label, volume, expected) => {
    const location = loc()
    writeModelDisplayHash(location, appearance({volume}))
    expect(readModelDisplayHash(location)).toEqual(expected)
  })

  it('drops a malformed term and keeps the other', () => {
    expect(readModelDisplayHash(loc('#d:vw=900_150,vo=60'))).toEqual({volume: {window: null, opacity: 60}})
    expect(readModelDisplayHash(loc('#d:vw=1_2_3,vo=x'))).toEqual({})
    expect(readModelDisplayHash(loc('#d:vw=-10_20,vo=x'))).toEqual({volume: {window: [-10, 20], opacity: 100}})
  })

  it('keeps the hide / isolate terms when it writes', () => {
    const location = loc('#d:hide=e5')
    writeModelDisplayHash(location, appearance({volume: {window: [1, 2], opacity: 100}}))
    expect(location.hash).toBe('#d:vw=1_2,hide=e5')
  })
})


describe('the grid term', () => {
  // #2535: off is the default, so on is what is written.
  it('writes nothing for the grid off, its default, or unset', () => {
    expect(modelDisplayParams(appearance({grid: false}))).toEqual({})
    expect(modelDisplayParams(appearance({}))).toEqual({})
  })

  it('writes grid=1 for the grid on, after the volume terms and before hide', () => {
    expect(modelDisplayParams(appearance({grid: true}))).toEqual({grid: '1'})
    const location = loc('#d:hide=e5')
    writeModelDisplayHash(location, appearance({color: SOURCE, grid: true}))
    expect(location.hash).toBe('#d:color=src,grid=1,hide=e5')
  })

  it('round-trips on, and drops the term when it goes back off', () => {
    const location = loc()
    writeModelDisplayHash(location, appearance({grid: true}))
    expect(readModelDisplayHash(location)).toEqual({grid: true})
    writeModelDisplayHash(location, appearance({grid: false}))
    expect(location.hash).not.toContain('grid')
  })

  it('still reads a grid=0 written while on was the default, as off; no term is unset', () => {
    expect(readModelDisplayHash(loc('#d:grid=0'))).toEqual({grid: false})
    expect(readModelDisplayHash(loc('#d:color=src'))).toEqual({color: SOURCE})
    expect(readModelDisplayHash(loc('#d:grid=yes'))).toEqual({})
    expect(readModelDisplayHash(loc('#d:grid'))).toEqual({})
  })
})
