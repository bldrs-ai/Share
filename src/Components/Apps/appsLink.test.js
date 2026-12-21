import {formatAppsLink, parseAppsLink} from './appsLink'


describe('Apps/appsLink', () => {
  it.each([
    [[{name: '', state: ''}], ''],
    [[{name: 'railing', state: ''}], 'railing'],
    [[{name: 'railing', state: 'a6.5_u9'}], 'railing~a6.5_u9'],
    [[{name: 'railing', state: 'a6.5_u9'}, {name: 'events', state: ''}], 'railing~a6.5_u9,events'],
    [[{name: '', state: ''}, {name: 'events', state: 'n'}], ',events~n'],
  ])('writes %j as %j, and reads it back', (entries, value) => {
    expect(formatAppsLink(entries)).toBe(value)
    expect(parseAppsLink(value)).toEqual(entries)
  })

  it('a state can hold any text, the grammar\'s own separators included', () => {
    const state = 'a,b;c:d~e f/é#=%3D'
    const value = formatAppsLink([{name: 'railing', state}, {name: 'events', state: ''}])
    // Nothing in the value can end the entry, or the hash's token, early.
    expect(value).not.toMatch(/[;: #]/)
    expect(value.split(',')).toHaveLength(2)
    expect(parseAppsLink(value)).toEqual([{name: 'railing', state}, {name: 'events', state: ''}])
  })

  it('a state that does not decode is dropped, and its app still named', () => {
    expect(parseAppsLink('railing~%E0%A4%A,events')).toEqual([
      {name: 'railing', state: ''},
      {name: 'events', state: ''},
    ])
  })
})
