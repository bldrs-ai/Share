import React from 'react'
import {cleanup, render} from '@testing-library/react'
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
