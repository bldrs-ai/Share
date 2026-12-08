import React from 'react'
import {act, fireEvent, render, screen} from '@testing-library/react'
import useStore from '../../store/useStore'
import ShareMock from '../../ShareMock'
import EarthCredits, {safeHref, safeImageSrc} from './EarthCredits'
import EarthControl, {EARTH_LAYERS_SEEN_KEY} from './EarthControl'


const OSM = {text: '© OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright'}


/**
 * A viewer with the Earth API the control reads (ShareViewer#earthState).
 *
 * @param {object} state
 * @return {object}
 */
function fakeViewer(state) {
  const listeners = new Set()
  const viewer = {
    state,
    earthState: () => viewer.state,
    onEarthChange: (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    setEarthShown: jest.fn((shown) => {
      viewer.state = {...viewer.state, shown}
      listeners.forEach((fn) => fn())
    }),
  }
  return viewer
}


afterEach(() => {
  act(() => useStore.setState({viewer: null, modelPath: null}))
})


describe('Components/Earth/EarthControl', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('is absent while the model has no Earth under it', () => {
    act(() => useStore.setState({viewer: fakeViewer({available: false, shown: true, credits: []})}))
    render(<ShareMock><EarthControl/></ShareMock>)
    expect(screen.queryByTestId('control-button-layers')).toBeNull()
  })

  it('badges the button until opened, then hides the Earth from its switch', () => {
    const viewer = fakeViewer({available: true, shown: true, credits: [OSM]})
    act(() => useStore.setState({viewer, modelPath: {kind: 'provider', provider: 'github'}}))
    render(<ShareMock><EarthControl/></ShareMock>)
    const badge = screen.getByTestId('earth-layers-badge').querySelector('.MuiBadge-badge')
    expect(badge.className).not.toMatch(/invisible/)
    fireEvent.click(screen.getByTestId('control-button-layers'))
    expect(badge.className).toMatch(/invisible/)
    expect(window.localStorage.getItem(EARTH_LAYERS_SEEN_KEY)).toBe('true')
    expect(screen.getByText(/Turn it off here/)).toBeInTheDocument()
    // Not one of Share's own public files: the providers' notice.
    expect(screen.getByTestId('earth-provider-notice')).toBeInTheDocument()
    expect(screen.getByRole('link', {name: OSM.text})).toHaveAttribute('href', OSM.href)
    const toggle = screen.getByTestId('earth-layer-switch')
    expect(toggle).toBeChecked()
    fireEvent.click(toggle)
    expect(viewer.setEarthShown).toHaveBeenCalledWith(false)
    expect(screen.getByTestId('earth-layer-switch')).not.toBeChecked()
  })


  it('leaves the providers\' notice out for one of Share\'s own public files', () => {
    act(() => useStore.setState({
      viewer: fakeViewer({available: true, shown: true, credits: [OSM]}),
      modelPath: {kind: 'file', filepath: '/index.ifc'},
    }))
    render(<ShareMock><EarthControl/></ShareMock>)
    fireEvent.click(screen.getByTestId('control-button-layers'))
    expect(screen.getByTestId('earth-layers-popover')).toBeInTheDocument()
    expect(screen.queryByTestId('earth-provider-notice')).toBeNull()
  })
})


describe('Components/Earth/EarthCredits', () => {
  it('shows the credits on the canvas only while the Earth is drawn', () => {
    const viewer = fakeViewer({available: true, shown: true, credits: [OSM, {text: 'Cesium'}]})
    act(() => useStore.setState({viewer}))
    render(<ShareMock><EarthCredits/></ShareMock>)
    expect(screen.getByTestId('earth-credits')).toHaveTextContent('© OpenStreetMap contributors · Cesium')
    act(() => viewer.setEarthShown(false))
    expect(screen.queryByTestId('earth-credits')).toBeNull()
  })

  it('shows a logo-only credit as its logo, linked', () => {
    const cesium = {img: 'data:image/png;base64,AAAA', href: 'https://cesium.com/'}
    act(() => useStore.setState({viewer: fakeViewer({available: true, shown: true, credits: [OSM, cesium]})}))
    render(<ShareMock><EarthCredits/></ShareMock>)
    const logo = screen.getByRole('img', {name: 'cesium.com'})
    expect(logo).toHaveAttribute('src', cesium.img)
    expect(logo.closest('a')).toHaveAttribute('href', 'https://cesium.com/')
    expect(screen.getByTestId('earth-credits')).not.toHaveTextContent('https://cesium.com')
  })

  it('takes only https or data-URI images as logos', () => {
    expect(safeImageSrc('https://cesium.com/logo.png')).toBe('https://cesium.com/logo.png')
    expect(safeImageSrc('http://cesium.com/logo.png')).toBeNull()
    expect(safeImageSrc('javascript:alert(1)')).toBeNull()
    expect(safeImageSrc('data:text/html,<script>')).toBeNull()
  })

  it('follows only http(s) links from the guest', () => {
    expect(safeHref('https://www.openstreetmap.org/copyright')).toBe('https://www.openstreetmap.org/copyright')
    expect(safeHref('javascript:alert(1)')).toBeNull()
    expect(safeHref(undefined)).toBeNull()
  })
})
