import {appsLinkInitially, isVisibleInitially} from './hashState'


describe('Apps/hashState', () => {
  afterEach(() => {
    window.location.hash = ''
  })

  it.each([
    ['', false, []],
    ['#apps:', true, [{name: '', state: ''}]],
    ['#apps:railing', true, [{name: 'railing', state: ''}]],
    ['#c:1,2,3;apps:railing~a6_u9,events;i:4', true, [{name: 'railing', state: 'a6_u9'}, {name: 'events', state: ''}]],
    // The repo path form reserved for apps outside the registry.
    ['#apps:bldrs-ai/aec-tools/railing', true, [{name: 'bldrs-ai/aec-tools/railing', state: ''}]],
    ['#apps:%E0%A4%A', true, [{name: '', state: ''}]],
    ['#share:', false, []],
  ])('reads %j as open %s on %j', (hash, isOpen, entries) => {
    window.location.hash = hash
    expect(isVisibleInitially()).toBe(isOpen)
    expect(appsLinkInitially()).toEqual(entries)
  })
})
