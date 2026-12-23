import AppsRegistry from './AppsRegistry.json'
import {matchesAppQuery} from './appsQuery'


const APP = AppsRegistry.find((app) => app.appName === 'ExampleApp')


describe('matchesAppQuery', () => {
  it('matches every app on an empty or blank query', () => {
    expect(matchesAppQuery(APP, '')).toBe(true)
    expect(matchesAppQuery(APP, '   ')).toBe(true)
    expect(matchesAppQuery(APP)).toBe(true)
  })

  it('matches the name or the description, ignoring case and surrounding space', () => {
    expect(matchesAppQuery({appName: 'ExampleApp', description: 'Events Logger'}, ' exampleapp ')).toBe(true)
    expect(matchesAppQuery({appName: 'ExampleApp', description: 'Events Logger'}, 'LOGGER')).toBe(true)
    expect(matchesAppQuery({appName: 'ExampleApp', description: 'Events Logger'}, 'viewer')).toBe(false)
  })

  it('matches the display name as well as the id', () => {
    const app = {appName: 'ExampleApp', name: 'Events Logger', description: 'Try the messages'}
    expect(matchesAppQuery(app, 'events log')).toBe(true)
    expect(matchesAppQuery(app, 'exampleapp')).toBe(true)
  })

  it('does not throw on an entry without a description', () => {
    expect(matchesAppQuery({appName: 'Bare'}, 'bare')).toBe(true)
    expect(matchesAppQuery({appName: 'Bare'}, 'x')).toBe(false)
  })
})

