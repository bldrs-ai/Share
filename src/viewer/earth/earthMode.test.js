import {EarthOffReason, earthOffReason, isEarthOn} from './earthMode'


const mockFlags = [{name: 'earth', isActive: false}, {name: 'disableEarth', isActive: false}]
let mockUrlFlags = new Set()
jest.mock('../../FeatureFlags', () => ({
  get flags() {
    return mockFlags
  },
  // As FeatureFlags.js does: the static value ORed with the URL's.
  isFeatureEnabled: (name) => mockFlags.find((f) => f.name === name)?.isActive === true || mockUrlFlags.has(name),
}))


describe('viewer/earth/earthMode', () => {
  beforeEach(() => {
    mockFlags[0].isActive = false
    mockFlags[1].isActive = false
    mockUrlFlags = new Set()
  })

  it('is off by default, and on with ?feature=earth', () => {
    expect(earthOffReason()).toBe(EarthOffReason.FLAG_OFF)
    mockUrlFlags.add('earth')
    expect(earthOffReason()).toBeNull()
    expect(isEarthOn()).toBe(true)
  })

  it('turns off for a session with ?feature=disableEarth', () => {
    mockUrlFlags = new Set(['earth', 'disableEarth'])
    expect(earthOffReason()).toBe(EarthOffReason.KILL_SWITCH)
    expect(isEarthOn()).toBe(false)
  })

  it('rolls back for everyone, over a ?feature=earth link and a default-on earth', () => {
    mockFlags[0].isActive = true
    mockFlags[1].isActive = true
    mockUrlFlags.add('earth')
    expect(earthOffReason()).toBe(EarthOffReason.ROLLBACK)
    expect(isEarthOn()).toBe(false)
  })
})
