import React from 'react'
import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import AppIcon from './AppIcon'
import AppPanel from './AppPanel'
import AppsListing from './AppsListing'
import AppsRegistry from './AppsRegistry.json'
import {appMeta, appTitle} from './appInfo'


// The frame's bridge is AppsMessagesHandler.test.js's; here it would only
// need a MessageChannel jsdom doesn't have.
jest.mock('./AppIFrame', () => ({
  __esModule: true,
  default: ({itemJson}) => <div data-testid='frame' data-app={itemJson.appName}/>,
}))


const APP = AppsRegistry[0]

describe('the old shell\'s Apps listing and app panel', () => {
  let initial

  beforeAll(() => {
    initial = useStore.getState()
  })

  beforeEach(() => {
    useStore.setState({appsQuery: '', selectedApp: null, runningApps: [], pinnedAppNames: [], appReloads: {}})
  })

  afterEach(() => {
    // Before the store is put back, so no mounted tree re-renders outside act.
    cleanup()
    useStore.setState(initial, true)
  })


  it('lists each app as a row: its own name, what it does, and its source and grants', () => {
    render(<ShareMock><AppsListing/></ShareMock>)
    for (const app of AppsRegistry) {
      const row = screen.getByTestId(`AppsListing-App-${app.appName}`)
      const open = within(row).getByRole('button', {name: appTitle(app)})
      expect(open).toHaveAccessibleDescription(`${app.description} ${appMeta(app)}`)
      expect(within(row).getByTestId(`AppRow-Meta-${app.appName}`)).toHaveTextContent(appMeta(app))
    }
    // The registry's ids stay out of the UI where an app has a name.
    expect(appTitle(APP)).not.toBe(APP.appName)
    expect(screen.queryByText(APP.appName)).toBeNull()
  })

  it('gives every app an icon of its own, not one shared mark', () => {
    const icons = AppsRegistry.map((app) => app.icon)
    expect(new Set(icons).size).toBe(AppsRegistry.length)
  })

  it('opens an app from its row, and marks it running with no Stop in the listing', () => {
    render(<ShareMock><AppsListing/></ShareMock>)
    const row = screen.getByTestId(`AppsListing-App-${APP.appName}`)
    expect(within(row).queryByText('Running')).toBeNull()
    fireEvent.click(within(row).getByRole('button', {name: appTitle(APP)}))
    expect(useStore.getState().selectedApp).toBe(APP)
    act(() => useStore.getState().setSelectedApp(null))
    expect(within(row).getByText('Running')).toBeInTheDocument()
    // One trailing control per row, and it is the pin.
    expect(within(row).getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(
      [appTitle(APP), `Pin ${appTitle(APP)} to the Apps bar`])
    expect(screen.queryByRole('button', {name: /stop/i})).toBeNull()
  })

  it('pins from the row', () => {
    render(<ShareMock><AppsListing/></ShareMock>)
    const pin = screen.getByTestId(`app-pin-${APP.appName}`)
    expect(pin).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(pin)
    expect(useStore.getState().pinnedAppNames).toEqual([APP.appName])
    expect(screen.getByRole('button', {name: `Unpin ${appTitle(APP)}`})).toHaveAttribute('aria-pressed', 'true')
  })

  it('filters by the search, on the name, the id or the description, and says when nothing matches', () => {
    render(<ShareMock><AppsListing/></ShareMock>)
    const search = screen.getByRole('textbox', {name: 'Search apps'})
    fireEvent.change(search, {target: {value: 'logger'}})
    expect(screen.getByTestId(`AppsListing-App-${APP.appName}`)).toBeInTheDocument()
    expect(screen.queryByTestId(`AppsListing-App-${AppsRegistry[1].appName}`)).toBeNull()
    fireEvent.change(search, {target: {value: 'zzz'}})
    expect(screen.getByTestId('AppsListing-NoMatch')).toHaveTextContent('No apps match.')
  })


  describe('AppIcon', () => {
    it('shows the app\'s initial when it has no icon or the icon fails to load', () => {
      const {rerender} = render(<ShareMock><AppIcon app={{appName: 'x', name: 'railing'}} size={40}/></ShareMock>)
      expect(screen.getByTestId('AppIcon-x')).toHaveTextContent('R')
      rerender(<ShareMock><AppIcon app={{appName: 'x', name: 'railing', icon: 'https://apps.example/i.svg'}} size={40}/></ShareMock>)
      const img = screen.getByTestId('AppIcon-x')
      expect(img.tagName).toBe('IMG')
      fireEvent.error(img)
      expect(screen.getByTestId('AppIcon-x')).toHaveTextContent('R')
      expect(screen.getByTestId('AppIcon-x')).toHaveAttribute('data-fallback')
    })
  })


  describe('AppPanel', () => {
    const openPanel = () => {
      act(() => useStore.getState().setSelectedApp(APP))
      return render(<ShareMock><AppPanel itemJson={APP}/></ShareMock>)
    }

    it('heads the app with Back, its name and its menu, over a frame with no padding around it', () => {
      openPanel()
      const header = screen.getByTestId('AppPanel-Header')
      expect(within(header).getByRole('heading', {name: appTitle(APP)})).toBeInTheDocument()
      const frame = screen.getByTestId('frame')
      expect(getComputedStyle(frame.parentElement).padding).toBe('')
      fireEvent.click(within(header).getByRole('button', {name: 'Back'}))
      expect(useStore.getState().selectedApp).toBeNull()
      // Back leaves it running.
      expect(useStore.getState().runningApps).toEqual([APP])
    })

    it('keeps Stop and Reload in the app\'s menu: Reload replaces the frame, Stop ends the app', () => {
      openPanel()
      const frame = screen.getByTestId('frame')
      fireEvent.click(screen.getByRole('button', {name: `${appTitle(APP)} options`}))
      expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Reload', 'Open in a new tab', 'Stop'])
      fireEvent.click(screen.getByRole('menuitem', {name: 'Reload'}))
      expect(useStore.getState().appReloads).toEqual({[APP.appName]: 1})
      // A new element, which for an iframe is a new document.
      expect(screen.getByTestId('frame')).not.toBe(frame)
      expect(useStore.getState().runningApps).toEqual([APP])

      fireEvent.click(screen.getByRole('button', {name: `${appTitle(APP)} options`}))
      fireEvent.click(screen.getByRole('menuitem', {name: 'Stop'}))
      expect(useStore.getState().runningApps).toEqual([])
      expect(useStore.getState().selectedApp).toBeNull()
    })

    it('opens the app\'s own page in a new tab, with no opener', () => {
      const open = jest.spyOn(window, 'open').mockImplementation(() => null)
      try {
        openPanel()
        fireEvent.click(screen.getByRole('button', {name: `${appTitle(APP)} options`}))
        fireEvent.click(screen.getByRole('menuitem', {name: 'Open in a new tab'}))
        expect(open).toHaveBeenCalledWith(new URL(APP.action, window.location.href).href, '_blank', 'noopener')
      } finally {
        open.mockRestore()
      }
    })
  })
})
