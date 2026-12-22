import {bridgeAppFrame} from './appFrameBridge'


/**
 * @return {object} a frame element and the bridge's two collaborators
 */
function setup() {
  const iframe = document.createElement('iframe')
  iframe.setAttribute('src', 'https://bldrs-ai.github.io/aec-tools/railing/')
  const channels = []
  const open = jest.fn(() => {
    const channel = {dispose: jest.fn()}
    channels.push(channel)
    return channel
  })
  const onNavigated = jest.fn()
  const bridge = bridgeAppFrame(iframe, {open, onNavigated})
  const load = () => iframe.dispatchEvent(new Event('load'))
  return {iframe, bridge, open, onNavigated, channels, load}
}


describe('Apps/appFrameBridge', () => {
  let warn

  beforeEach(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => warn.mockRestore())

  it('opens one channel on the first load of the page Share set', () => {
    const {bridge, open, onNavigated, channels, load} = setup()
    expect(open).not.toHaveBeenCalled()
    load()
    expect(open).toHaveBeenCalledTimes(1)
    expect(bridge.channel()).toBe(channels[0])
    expect(onNavigated).not.toHaveBeenCalled()
  })

  // The frame's location can't be read across origins, so any further load of
  // the same src is the frame going somewhere Share didn't send it.
  it('closes the channel and opens no other once the frame navigates', () => {
    const {bridge, open, onNavigated, channels, load} = setup()
    load()
    load()
    expect(channels[0].dispose).toHaveBeenCalledTimes(1)
    expect(bridge.channel()).toBeNull()
    expect(onNavigated).toHaveBeenCalledTimes(1)
    // Also when it comes back.
    load()
    expect(open).toHaveBeenCalledTimes(1)
    expect(onNavigated).toHaveBeenCalledTimes(2)
  })

  it('opens again when Share sets another src', () => {
    const {iframe, bridge, open, onNavigated, channels, load} = setup()
    load()
    load()
    iframe.setAttribute('src', 'https://bldrs-ai.github.io/bio-tools/xenobot/')
    load()
    expect(open).toHaveBeenCalledTimes(2)
    expect(bridge.channel()).toBe(channels[1])
    expect(onNavigated).toHaveBeenCalledTimes(1)
  })

  it('closes and stops listening on dispose', () => {
    const {bridge, open, channels, load} = setup()
    load()
    bridge.dispose()
    expect(channels[0].dispose).toHaveBeenCalledTimes(1)
    load()
    expect(open).toHaveBeenCalledTimes(1)
  })
})
