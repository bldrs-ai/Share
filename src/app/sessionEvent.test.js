import {parseSessionEventReport} from '../privacy/sessionEventReport'
import {VISITOR_KEY} from '../privacy/visitorId'
import {_resetPageSessionForTests, pageSession} from './modelOpenCount'
import {
  SESSION_EVENTS,
  SESSION_EVENT_PATH,
  reportEngineEviction,
  reportSessionEvent,
  sessionEventReport,
} from './sessionEvent'


const PROD = {hostname: 'bldrs.ai', isWebdriver: false, enableInPreview: false}
const DESKTOP_NAV = {userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0'}


/** @return {object} a navigator whose sendBeacon records what it was given */
function beaconNav() {
  return {...DESKTOP_NAV, sendBeacon: jest.fn(() => true)}
}


describe('app/sessionEvent', () => {
  beforeEach(() => {
    _resetPageSessionForTests()
    localStorage.removeItem(VISITOR_KEY)
  })
  afterEach(() => {
    localStorage.removeItem(VISITOR_KEY)
  })

  it('builds an event\'s report: its fields in their enums, the device type and the page session', () => {
    expect(sessionEventReport(SESSION_EVENTS.SESSION_RESTARTED, {reason: 'count', open_kind: 'in_app'}, {nav: DESKTOP_NAV}))
      .toEqual({event: 'session_restarted', reason: 'count', open_kind: 'in_app', form_factor: 'desktop',
        session_id: pageSession()})
    expect(sessionEventReport('engine_spawned', {}, {nav: DESKTOP_NAV})).toBeNull()
  })

  it('sends each event to its function in production, as the function will accept it', () => {
    for (const [event, fields] of [
      [SESSION_EVENTS.ENGINE_EVICTED, {reason: 'bytes', tier: 'loading', format: 'step', size_class: '>=1GB', live_engines: '2'}],
      [SESSION_EVENTS.SESSION_RESTARTED, {reason: 'restage', open_kind: 'page'}],
    ]) {
      const nav = beaconNav()
      expect(reportSessionEvent(event, fields, {...PROD, nav})).toBe(true)
      expect(nav.sendBeacon).toHaveBeenCalledTimes(1)
      const [path, body] = nav.sendBeacon.mock.calls[0]
      expect(path).toBe(SESSION_EVENT_PATH)
      expect(JSON.parse(body)).toMatchObject({event, ...fields})
      expect(parseSessionEventReport(body)).not.toBeNull()
    }
  })

  it('sends nothing off GA\'s hosts: dev, E2E and unit tests count nothing', () => {
    for (const env of [{...PROD, hostname: 'localhost'}, {...PROD, isWebdriver: true}]) {
      const nav = beaconNav()
      expect(reportSessionEvent(SESSION_EVENTS.SESSION_RESTARTED, {reason: 'count', open_kind: 'page'}, {...env, nav})).toBe(false)
      expect(nav.sendBeacon).not.toHaveBeenCalled()
    }
  })

  it('sends the engine host\'s eviction params as engine_evicted, the live engine count bucketed', () => {
    const nav = beaconNav()
    expect(reportEngineEviction({reason: 'count', tier: 'noArtifact', format: 'ifc', size_class: '<10MB', live_engines: 5},
      {...PROD, nav})).toBe(true)
    expect(JSON.parse(nav.sendBeacon.mock.calls[0][1])).toMatchObject({
      event: 'engine_evicted', reason: 'count', tier: 'noArtifact', format: 'ifc', size_class: '<10MB', live_engines: '4+',
    })
  })
})
