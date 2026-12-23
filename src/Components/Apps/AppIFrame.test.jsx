import React from 'react'
import {cleanup, fireEvent, render} from '@testing-library/react'
import useStore from '../../store/useStore'
import AppIFrame, {APP_SANDBOX} from './AppIFrame'


/**
 * @param {string} action
 * @return {HTMLIFrameElement}
 */
function frameFor(action) {
  const {container} = render(<AppIFrame itemJson={{appName: 'App', action}}/>)
  return container.querySelector('iframe')
}


describe('Apps/AppIFrame sandbox', () => {
  afterEach(cleanup)

  it('sandboxes an app on another origin with exactly the three granted tokens', () => {
    const frame = frameFor('https://bldrs-ai.github.io/bio-tools/xenobot/index.html')
    expect(frame.getAttribute('sandbox')).toBe(APP_SANDBOX)
    expect(APP_SANDBOX.split(' ').sort()).toEqual(['allow-downloads', 'allow-same-origin', 'allow-scripts'])
  })

  it('leaves a built-in app on Share\'s own origin unsandboxed', () => {
    expect(frameFor('/widgets/event-logger.html').hasAttribute('sandbox')).toBe(false)
  })

  it('leaves an absolute URL on Share\'s own origin unsandboxed', () => {
    expect(frameFor(`${window.location.origin}/widgets/event-logger.html`).hasAttribute('sandbox')).toBe(false)
  })

  it('sandboxes a URL it cannot place', () => {
    expect(frameFor('data:text/html,hi').hasAttribute('sandbox')).toBe(true)
  })
})


describe('Apps/AppIFrame bridge', () => {
  const realChannel = globalThis.MessageChannel
  const APP = {appName: 'Maker', action: 'https://bldrs-ai.github.io/aec-tools/railing/', permissions: ['openModel']}
  let warn
  let ports

  beforeEach(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    ports = []
    globalThis.MessageChannel = class {
      /** */
      constructor() {
        this.port1 = {onmessage: null, postMessage: jest.fn(), close: jest.fn()}
        this.port2 = {}
        ports.push(this.port1)
      }
    }
    useStore.setState({appModelIds: {Maker: ['made.obj']}})
  })

  afterEach(() => {
    cleanup()
    globalThis.MessageChannel = realChannel
    useStore.setState({appModelIds: {}})
    warn.mockRestore()
  })

  it('posts no new port, and revokes, when the frame navigates', () => {
    const {container, rerender} = render(<AppIFrame itemJson={APP}/>)
    const iframe = container.querySelector('iframe')
    const post = jest.fn()
    Object.defineProperty(iframe, 'contentWindow', {value: {postMessage: post}})
    fireEvent.load(iframe)
    expect(post).toHaveBeenCalledTimes(1)
    expect(useStore.getState().appModelIds).toEqual({Maker: ['made.obj']})
    // A new object for the same app must not count as a new frame.
    rerender(<AppIFrame itemJson={{...APP, permissions: ['openModel']}}/>)

    fireEvent.load(iframe)
    expect(post).toHaveBeenCalledTimes(1)
    expect(ports).toHaveLength(1)
    expect(ports[0].close).toHaveBeenCalledTimes(1)
    expect(useStore.getState().appModelIds).toEqual({})
  })
})
