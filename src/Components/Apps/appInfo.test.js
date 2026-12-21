import {appGrants, appMeta, appSource, appTitle} from './appInfo'


const BASE = 'https://share.example'

describe('appInfo', () => {
  it('titles an app by its display name, and by its id when it has none', () => {
    expect(appTitle({appName: 'ExampleApp', name: 'Events Logger'})).toBe('Events Logger')
    expect(appTitle({appName: 'Railing'})).toBe('Railing')
  })

  it('names the source from the page the frame loads', () => {
    expect(appSource({action: '/widgets/event-logger.html'}, BASE)).toBe('Built in')
    expect(appSource({action: `${BASE}/widgets/x.html`}, BASE)).toBe('Built in')
    expect(appSource({action: 'https://bldrs-ai.github.io/aec-tools/railing/'}, BASE)).toBe('bldrs-ai/aec-tools')
    // A user site has no repo segment to name.
    expect(appSource({action: 'https://someone.github.io/'}, BASE)).toBe('someone.github.io')
    expect(appSource({action: 'https://apps.example.org/tool/'}, BASE)).toBe('apps.example.org')
    expect(appSource({action: 'http://['}, BASE)).toBe('')
  })

  it('lists only the permissions it has words for', () => {
    expect(appGrants({permissions: ['openModel', 'somethingNew']})).toEqual(['Opens models'])
    expect(appGrants({})).toEqual([])
  })

  it('joins the source and the grants into the row\'s last line', () => {
    expect(appMeta({action: '/w.html', permissions: ['openModel']})).toBe('Built in · Opens models')
    expect(appMeta({action: 'https://apps.example.org/'})).toBe('apps.example.org')
  })
})
