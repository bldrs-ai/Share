import {appNameInitially, isVisibleInitially} from './hashState'


describe('Apps/hashState', () => {
  afterEach(() => {
    window.location.hash = ''
  })

  it.each([
    ['', false, undefined],
    ['#apps:', true, undefined],
    ['#apps:railing', true, 'railing'],
    ['#c:1,2,3;apps:railing;i:4', true, 'railing'],
    // The repo path form reserved for apps outside the registry.
    ['#apps:bldrs-ai/aec-tools/railing', true, 'bldrs-ai/aec-tools/railing'],
    ['#apps:%E0%A4%A', true, undefined],
    ['#share:', false, undefined],
  ])('reads %j as open %s on %s', (hash, isOpen, appName) => {
    window.location.hash = hash
    expect(isVisibleInitially()).toBe(isOpen)
    expect(appNameInitially()).toBe(appName)
  })
})
