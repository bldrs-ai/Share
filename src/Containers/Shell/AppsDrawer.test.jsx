import React from 'react'
import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react'
import AppsRegistry from '../../Components/Apps/AppsRegistry.json'
import {appMeta, appTitle} from '../../Components/Apps/appInfo'
import ShareMock from '../../ShareMock'
import PanelHashes from '../../app/PanelHashes'
import useStore from '../../store/useStore'
import {APPS_BUTTON_ID, APP_BAR_BUTTON_ID} from './AppsButton'
import {MORE_BUTTON_ID} from './MoreMenu'
import ShellRoot from './ShellRoot'
import {
  APPS_DRAWER_WIDTH,
  APPS_DRAWER_WIDTH_MAX,
  APPS_DRAWER_WIDTH_MIN,
  APP_BAR_WIDTH,
  BAR_INSET,
  RESIZE_STEP,
  TOUCH_TARGET,
} from './shellLayout'


// Only Apps' always-mounted part runs here (the real AppsMounts, with its
// phone sheet sync and AppFrames); ShellMounts.test.jsx
// covers the rest, which needs a live viewer.
jest.mock('./ShellMounts', () => {
  const actual = jest.requireActual('./ShellMounts')
  // Called as the mock component's own body, so its hooks are the mock's.
  const appsMounts = actual.AppsMounts
  return {
    __esModule: true,
    ...actual,
    default: (props) => appsMounts(props),
  }
})


const APP = AppsRegistry[0]
const TITLE = appTitle(APP)
const DESKTOP_WIDTH = 1280
const PHONE_WIDTH = 390
const props = {
  pathPrefix: '/share/v/p',
  branch: 'main',
  selectWithShiftClickEvents: jest.fn(),
  deselectItems: jest.fn(),
}


/**
 * Resize the window, as a real one does: useIsMobile follows `resize`.
 *
 * @param {number} width
 */
function resizeTo(width) {
  act(() => {
    window.innerWidth = width
    window.dispatchEvent(new Event('resize'))
  })
}


/** @return {HTMLElement} the app's row in the listing */
function appRow() {
  return screen.getByTestId(`AppsDrawer-App-${APP.appName}`)
}


/** @return {HTMLElement} the app's open button, in its row */
function availableOpen() {
  return within(appRow()).getByRole('button', {name: TITLE})
}


/** Stop the open app from its menu, the only place Stop is. */
function stopFromMenu() {
  fireEvent.click(screen.getByRole('button', {name: `${TITLE} options`}))
  fireEvent.click(screen.getByRole('menuitem', {name: 'Stop'}))
}


/** @return {object} the render of the whole shell */
function renderShell() {
  return render(<ShareMock><PanelHashes/><ShellRoot {...props}/></ShareMock>)
}


/** @return {HTMLElement} the top bar's Apps button */
function topBarApps() {
  return within(screen.getByTestId('TopBar2-Actions')).getByRole('button', {name: 'Apps'})
}


/** @return {HTMLIFrameElement|null} the running app's iframe */
function appIframe() {
  return screen.queryByTestId(`AppFrame-${APP.appName}`)?.querySelector('iframe') ?? null
}


describe('AppsDrawer', () => {
  let initial


  beforeAll(() => {
    initial = useStore.getState()
  })

  beforeEach(() => {
    resizeTo(DESKTOP_WIDTH)
    window.history.replaceState(null, '', '/')
    useStore.setState({
      // PanelHashes writes tokens only once the page has a viewer.
      viewer: {},
      isAppsEnabled: true,
      isAppsVisible: false,
      isAppsPinned: false,
      appsQuery: '',
      selectedApp: null,
      runningApps: [],
      pinnedAppNames: [],
      isNotesEnabled: false,
      isLoginEnabled: false,
      isShareEnabled: false,
      openPanels: [],
      pinnedPanels: [],
      minimizedPanels: [],
    })
  })

  afterEach(() => {
    cleanup()
    useStore.setState(initial, true)
    resizeTo(DESKTOP_WIDTH)
  })


  describe('the Apps button', () => {
    // Follow-up J (#2507): the top bar's button is not drawn while the
    // drawer is open; the drawer's Close closes it, and the button is back.
    it('is last in the top bar\'s right capsule and opens the floating drawer, gone while it is open', () => {
      renderShell()
      const button = topBarApps()
      const actions = screen.getByTestId('TopBar2-Actions')
      expect(actions.lastElementChild).toBe(button)
      expect(button).toHaveAttribute('aria-expanded', 'false')
      expect(button).not.toHaveAttribute('aria-controls')
      expect(screen.queryByRole('region', {name: 'Apps'})).toBeNull()
      fireEvent.click(button)
      const drawer = screen.getByRole('region', {name: 'Apps'})
      expect(drawer).toHaveAttribute('data-pinned', 'false')
      expect(within(screen.getByTestId('TopBar2')).queryByRole('button', {name: 'Apps'})).toBeNull()
      expect(document.getElementById(APPS_BUTTON_ID)).toBeNull()
      // The drawer's Close closes it, and the button is back with focus.
      fireEvent.click(screen.getByRole('button', {name: 'Close Apps'}))
      expect(screen.queryByRole('region', {name: 'Apps'})).toBeNull()
      expect(useStore.getState().isAppsVisible).toBe(false)
      expect(document.activeElement).toBe(topBarApps())
    })

    it('moves focus into the drawer as it opens: the search on a desktop', () => {
      renderShell()
      fireEvent.click(topBarApps())
      expect(document.activeElement).toBe(screen.getByRole('textbox', {name: 'Search apps'}))
    })

    // isAppsEnabled is the Apps kill switch: the old shell hides AppsControl
    // behind it, and the new shell hides every part of Apps.
    it('is gone, with the drawer and the bar, while Apps is disabled, even with a link\'s `#apps:`', () => {
      useStore.setState({isAppsEnabled: false, isAppsVisible: true, isAppsPinned: true, runningApps: [APP], selectedApp: APP})
      renderShell()
      expect(within(screen.getByTestId('TopBar2')).queryByRole('button', {name: 'Apps'})).toBeNull()
      expect(screen.queryByRole('region', {name: 'Apps'})).toBeNull()
      expect(screen.queryByTestId('AppBar')).toBeNull()
      // The frames and the hash are ShellMounts' gate (ShellMounts.test.jsx).
      expect(getComputedStyle(screen.getByTestId('ShellRoot-AppsSlot')).width).toBe('0px')
    })

    it('is offered in a phone\'s More menu, which opens the Apps sheet', () => {
      resizeTo(PHONE_WIDTH)
      renderShell()
      expect(within(screen.getByTestId('TopBar2-Actions')).queryByRole('button', {name: 'Apps'})).toBeNull()
      fireEvent.click(screen.getByRole('button', {name: 'More'}))
      fireEvent.click(screen.getByRole('menuitem', {name: 'Apps'}))
      expect(screen.getByTestId('PanelSheet')).toHaveAttribute('data-panel', 'apps')
      expect(useStore.getState().isAppsVisible).toBe(true)
      // A phone's focus goes to the list, not the search: no keyboard over the sheet.
      expect(document.activeElement).toBe(screen.getByTestId('AppsDrawer-List'))
    })
  })


  describe('pin and collapse', () => {
    it('pins to a full-height column that main ends beside, collapses to the 46px app bar holding the Apps button, and back', async () => {
      renderShell()
      fireEvent.click(topBarApps())
      const slot = screen.getByTestId('ShellRoot-AppsSlot')
      expect(getComputedStyle(slot).width).toBe('0px')

      const pin = screen.getByRole('button', {name: 'Pin Apps'})
      fireEvent.click(pin)
      expect(useStore.getState().isAppsPinned).toBe(true)
      expect(screen.getByRole('region', {name: 'Apps'})).toHaveAttribute('data-pinned', 'true')
      expect(getComputedStyle(slot).width).toBe(`${APPS_DRAWER_WIDTH}px`)
      // The same button, relabelled, keeps focus-worthy identity across the pin.
      expect(screen.getByRole('button', {name: 'Unpin Apps'})).toBe(pin)

      fireEvent.click(screen.getByRole('button', {name: 'Collapse Apps'}))
      expect(useStore.getState().isAppsVisible).toBe(false)
      expect(useStore.getState().isAppsPinned).toBe(true)
      expect(screen.queryByRole('region', {name: 'Apps'})).toBeNull()
      const bar = screen.getByTestId('AppBar')
      expect(getComputedStyle(slot).width).toBe(`${APP_BAR_WIDTH}px`)
      // The bar holds the Apps button now, and the top bar doesn't.
      expect(within(screen.getByTestId('TopBar2')).queryByRole('button', {name: 'Apps'})).toBeNull()
      const barApps = within(bar).getByRole('button', {name: 'Apps'})
      expect(barApps.id).toBe(APP_BAR_BUTTON_ID)
      expect(document.activeElement).toBe(barApps)

      fireEvent.click(barApps)
      expect(screen.getByRole('region', {name: 'Apps'})).toHaveAttribute('data-pinned', 'true')
      expect(getComputedStyle(slot).width).toBe(`${APPS_DRAWER_WIDTH}px`)

      // Unpin from the column floats it, still open.
      fireEvent.click(screen.getByRole('button', {name: 'Unpin Apps'}))
      expect(screen.getByRole('region', {name: 'Apps'})).toHaveAttribute('data-pinned', 'false')
      expect(getComputedStyle(slot).width).toBe('0px')

      // Unpin from the bar closes Apps and gives focus to the top bar's button.
      fireEvent.click(screen.getByRole('button', {name: 'Pin Apps'}))
      fireEvent.click(screen.getByRole('button', {name: 'Collapse Apps'}))
      fireEvent.click(within(screen.getByTestId('AppBar')).getByRole('button', {name: 'Unpin Apps'}))
      expect(screen.queryByTestId('AppBar')).toBeNull()
      expect(screen.queryByRole('region', {name: 'Apps'})).toBeNull()
      expect(useStore.getState().isAppsPinned).toBe(false)
      await waitFor(() => expect(document.activeElement).toBe(topBarApps()))
    })

    it('a pinned app keeps the bar when the drawer is unpinned, and the bar\'s Apps button takes focus', async () => {
      useStore.setState({isAppsPinned: true, pinnedAppNames: [APP.appName]})
      renderShell()
      const bar = screen.getByTestId('AppBar')
      const unpin = within(bar).getByRole('button', {name: 'Unpin Apps'})
      unpin.focus()
      fireEvent.click(unpin)
      // Still the bar, for the pinned app, now without the drawer's Unpin.
      expect(screen.getByTestId('AppBar')).toBe(bar)
      expect(within(bar).queryByRole('button', {name: 'Unpin Apps'})).toBeNull()
      expect(within(screen.getByTestId('TopBar2')).queryByRole('button', {name: 'Apps'})).toBeNull()
      await waitFor(() => expect(document.activeElement?.id).toBe(APP_BAR_BUTTON_ID))
    })

    it('docks pinned and running apps on the app bar, and opens the column on one picked there', () => {
      useStore.setState({isAppsPinned: true, runningApps: [APP]})
      renderShell()
      fireEvent.click(within(screen.getByTestId('AppBar')).getByRole('button', {name: TITLE}))
      expect(useStore.getState().isAppsVisible).toBe(true)
      expect(useStore.getState().selectedApp).toBe(APP)
      expect(screen.getByTestId('AppsDrawer-AppSlot')).toHaveAttribute('data-app', APP.appName)
    })

    // The right edge's rule (appsState.js#appsOverlayWidth): Apps nearest
    // it, the panel stack beside it.
    it('moves the panel slot left of a floating drawer, and leaves it where it was for a pinned one', () => {
      renderShell()
      const panelSlot = screen.getByTestId('ShellRoot-PanelSlot')
      expect(getComputedStyle(panelSlot).right).toBe('0px')
      fireEvent.click(topBarApps())
      expect(getComputedStyle(panelSlot).right).toBe(`${APPS_DRAWER_WIDTH + BAR_INSET}px`)
      fireEvent.click(screen.getByRole('button', {name: 'Pin Apps'}))
      // Pinned, the column is a slot of the row and main already ends left of it.
      expect(getComputedStyle(panelSlot).right).toBe('0px')
      expect(screen.getByTestId('ShellRoot-Main').contains(screen.getByRole('region', {name: 'Apps'}))).toBe(false)
    })

    // Follow-up I (#2506): its left edge resizes it, floating or pinned,
    // within its own limits; the panel slot and the row's slot follow.
    it('resizes from its left edge, and the panel slot and the pinned slot follow the width', () => {
      renderShell()
      fireEvent.click(topBarApps())
      const drawer = screen.getByRole('region', {name: 'Apps'})
      const handle = within(drawer).getByRole('separator', {name: 'Resize Apps'})
      expect(handle).toHaveAttribute('aria-valuemin', `${APPS_DRAWER_WIDTH_MIN}`)
      expect(handle).toHaveAttribute('aria-valuemax', `${APPS_DRAWER_WIDTH_MAX}`)
      // A left edge: Left widens.
      fireEvent.keyDown(handle, {key: 'ArrowLeft'})
      const wider = APPS_DRAWER_WIDTH + RESIZE_STEP
      expect(getComputedStyle(drawer).width).toBe(`${wider}px`)
      expect(getComputedStyle(screen.getByTestId('ShellRoot-PanelSlot')).right).toBe(`${wider + BAR_INSET}px`)
      // Pinned keeps the width, and the row's slot takes it.
      fireEvent.click(screen.getByRole('button', {name: 'Pin Apps'}))
      expect(getComputedStyle(drawer).width).toBe(`${wider}px`)
      expect(getComputedStyle(screen.getByTestId('ShellRoot-AppsSlot')).width).toBe(`${wider}px`)
      // Clamped to its own floor.
      for (let i = 0; i < APPS_DRAWER_WIDTH / RESIZE_STEP; i++) {
        fireEvent.keyDown(handle, {key: 'ArrowRight'})
      }
      expect(getComputedStyle(drawer).width).toBe(`${APPS_DRAWER_WIDTH_MIN}px`)
    })
  })


  describe('the `apps` hash', () => {
    it('follows whether Apps is open, and closing drops only its own term', () => {
      window.history.replaceState(null, '', '/#m:1,2,3')
      renderShell()
      expect(window.location.hash).not.toMatch(/apps:/)
      fireEvent.click(topBarApps())
      expect(window.location.hash).toMatch(/[#;]apps:/)
      fireEvent.click(screen.getByRole('button', {name: 'Close Apps'}))
      expect(window.location.hash).not.toMatch(/apps:/)
      expect(window.location.hash).toMatch(/[#;]m:1,2,3/)
    })

    it('stays while pinned open and goes while collapsed, since the bar is Apps closed', () => {
      renderShell()
      fireEvent.click(topBarApps())
      fireEvent.click(screen.getByRole('button', {name: 'Pin Apps'}))
      expect(window.location.hash).toMatch(/[#;]apps:/)
      fireEvent.click(screen.getByRole('button', {name: 'Collapse Apps'}))
      expect(window.location.hash).not.toMatch(/apps:/)
    })

    it('opens Apps from a cold link\'s flag on a desktop (floating) and a phone (the sheet)', () => {
      useStore.setState({isAppsVisible: true})
      const {unmount} = renderShell()
      expect(screen.getByRole('region', {name: 'Apps'})).toHaveAttribute('data-pinned', 'false')
      expect(window.location.hash).toMatch(/[#;]apps:/)
      unmount()
      resizeTo(PHONE_WIDTH)
      renderShell()
      expect(screen.getByTestId('PanelSheet')).toHaveAttribute('data-panel', 'apps')
    })
  })


  describe('Escape', () => {
    it('closes the floating drawer and gives focus back to the Apps button, taking the event', () => {
      renderShell()
      fireEvent.click(topBarApps())
      const search = screen.getByRole('textbox', {name: 'Search apps'})
      const event = new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true})
      act(() => {
        search.dispatchEvent(event)
      })
      expect(event.defaultPrevented).toBe(true)
      expect(screen.queryByRole('region', {name: 'Apps'})).toBeNull()
      expect(document.activeElement).toBe(topBarApps())
      expect(document.activeElement.id).toBe(APPS_BUTTON_ID)
    })

    it('leaves an Escape something inside already took', () => {
      renderShell()
      fireEvent.click(topBarApps())
      const search = screen.getByRole('textbox', {name: 'Search apps'})
      const taker = (event) => event.preventDefault()
      search.addEventListener('keydown', taker)
      act(() => {
        search.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}))
      })
      search.removeEventListener('keydown', taker)
      expect(screen.getByRole('region', {name: 'Apps'})).toBeInTheDocument()
    })

    it('does not close a pinned column', () => {
      useStore.setState({isAppsPinned: true, isAppsVisible: true})
      renderShell()
      fireEvent.keyDown(screen.getByRole('textbox', {name: 'Search apps'}), {key: 'Escape'})
      expect(screen.getByRole('region', {name: 'Apps'})).toBeInTheDocument()
    })

    it('closes a phone\'s Apps sheet and gives focus back to More', () => {
      resizeTo(PHONE_WIDTH)
      renderShell()
      fireEvent.click(screen.getByRole('button', {name: 'More'}))
      fireEvent.click(screen.getByRole('menuitem', {name: 'Apps'}))
      fireEvent.keyDown(screen.getByTestId('AppsDrawer-List'), {key: 'Escape'})
      expect(useStore.getState().isAppsVisible).toBe(false)
      expect(screen.queryByTestId('PanelSheet')).toBeNull()
      expect(document.activeElement.id).toBe(MORE_BUTTON_ID)
    })
  })


  describe('the drawer\'s apps', () => {
    // One row design for both shells (Components/Apps/AppRow.jsx): the
    // app's own icon, its name, what it does, and its source and grants.
    it('lists an app as a row with its name, its description and its source line, opened by the row', () => {
      renderShell()
      fireEvent.click(topBarApps())
      const row = appRow()
      const open = within(row).getByRole('button', {name: TITLE})
      expect(open).toHaveAccessibleDescription(`${APP.description} ${appMeta(APP)}`)
      expect(within(row).getByText(APP.description)).toBeVisible()
      expect(row.querySelector(`img[src="${APP.icon}"]`)).not.toBeNull()
      const pin = within(row).getByRole('button', {name: `Pin ${TITLE} to the Apps bar`})
      expect(pin).toHaveAttribute('aria-pressed', 'false')
      fireEvent.click(pin)
      expect(useStore.getState().pinnedAppNames).toEqual([APP.appName])
      expect(within(row).getByRole('button', {name: `Unpin ${TITLE}`})).toHaveAttribute('aria-pressed', 'true')
      fireEvent.click(open)
      expect(useStore.getState().selectedApp).toBe(APP)
    })

    // Pin, not Stop: a row ends in its pin and nothing else, running or not.
    it('ends every row in its pin alone, and marks a running app on its row with no Running list', () => {
      renderShell()
      fireEvent.click(topBarApps())
      const labels = () => within(appRow()).getAllByRole('button').map((button) => button.getAttribute('aria-label'))
      expect(labels()).toEqual([TITLE, `Pin ${TITLE} to the Apps bar`])
      expect(screen.queryByRole('heading', {name: 'Running'})).toBeNull()
      expect(within(appRow()).queryByText('Running')).toBeNull()
      expect(appRow()).toHaveAttribute('data-running', 'false')

      fireEvent.click(availableOpen())
      fireEvent.click(screen.getByRole('button', {name: 'Back to apps'}))
      expect(within(appRow()).getByText('Running')).toBeVisible()
      expect(appRow()).toHaveAttribute('data-running', 'true')
      expect(labels()).toEqual([TITLE, `Pin ${TITLE} to the Apps bar`])
      expect(screen.queryByRole('button', {name: /stop/i})).toBeNull()
    })

    it('puts the search box before the rows, and says "No apps match." for a miss', () => {
      renderShell()
      fireEvent.click(topBarApps())
      const search = screen.getByRole('textbox', {name: 'Search apps'})
      expect(search).toHaveAttribute('placeholder', 'Search apps')
      const follows = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
      expect(follows(search, appRow())).toBe(true)
      expect(screen.queryByText('No apps match.')).toBeNull()
      fireEvent.change(search, {target: {value: 'zzz'}})
      expect(screen.getByTestId('AppsDrawer-NoMatch')).toHaveTextContent('No apps match.')
      expect(screen.queryByTestId(`AppsDrawer-App-${APP.appName}`)).toBeNull()
      fireEvent.change(search, {target: {value: 'logger'}})
      expect(appRow()).toBeInTheDocument()
    })

    it('always shows the pin, on a desktop and a phone', () => {
      renderShell()
      fireEvent.click(topBarApps())
      const pin = () => screen.getByTestId(`app-pin-${APP.appName}`)
      expect(getComputedStyle(pin()).opacity).not.toBe('0')
      cleanup()
      useStore.setState({isAppsVisible: false})
      resizeTo(PHONE_WIDTH)
      renderShell()
      fireEvent.click(screen.getByRole('button', {name: 'More'}))
      fireEvent.click(screen.getByRole('menuitem', {name: 'Apps'}))
      expect(getComputedStyle(pin()).opacity).not.toBe('0')
      expect(getComputedStyle(pin()).width).toBe(`${TOUCH_TARGET}px`)
    })

    // While it lists the apps the floating drawer hugs its rows; an open
    // app gets the full height between the bars.
    it('is as tall as its list while floating, and fills the space between the bars for an open app', () => {
      renderShell()
      fireEvent.click(topBarApps())
      const drawer = () => getComputedStyle(screen.getByRole('region', {name: 'Apps'}))
      expect(drawer().bottom).toBe('')
      expect(drawer().maxHeight).not.toBe('')
      fireEvent.click(availableOpen())
      expect(drawer().bottom).not.toBe('')
      expect(drawer().maxHeight).toBe('')
      // Pinned, it is the full-height column either way.
      fireEvent.click(screen.getByRole('button', {name: 'Back to apps'}))
      fireEvent.click(screen.getByRole('button', {name: 'Pin Apps'}))
      expect(drawer().bottom).toBe('0px')
    })

    // One header band: the drawer's header is the open app's.
    it('heads an open app in the drawer\'s own header: Back, its name, its menu, then Pin and Close', () => {
      renderShell()
      fireEvent.click(topBarApps())
      const header = screen.getByTestId('ShellAppsDrawer-Header')
      expect(within(header).getByRole('heading', {name: 'Apps'})).toBeInTheDocument()
      fireEvent.click(availableOpen())
      expect(screen.getByTestId('AppsDrawer-AppSlot')).toHaveAttribute('data-app', APP.appName)
      expect(document.activeElement).toBe(screen.getByRole('button', {name: 'Back to apps'}))
      expect(within(header).queryByRole('heading', {name: 'Apps'})).toBeNull()
      expect(within(header).getByRole('heading', {name: TITLE})).toBeInTheDocument()
      expect(within(header).getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(
        ['Back to apps', `${TITLE} options`, 'Pin Apps', 'Close Apps'])
      // No second header under it on a desktop.
      expect(screen.queryByTestId('AppsDrawer-AppHeader')).toBeNull()
      // The slot has no inset: the frame is edge to edge.
      expect(getComputedStyle(screen.getByTestId('AppsDrawer-AppSlot')).margin).toBe('')
    })

    it('keeps Reload and Stop in the app\'s menu: Reload replaces the frame, Stop ends the app', () => {
      renderShell()
      fireEvent.click(topBarApps())
      fireEvent.click(availableOpen())
      const first = appIframe()
      fireEvent.click(screen.getByRole('button', {name: `${TITLE} options`}))
      expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Reload', 'Open in a new tab', 'Stop'])
      fireEvent.click(screen.getByRole('menuitem', {name: 'Reload'}))
      expect(appIframe()).not.toBeNull()
      expect(appIframe()).not.toBe(first)
      expect(useStore.getState().runningApps).toEqual([APP])
      stopFromMenu()
      expect(useStore.getState().runningApps).toEqual([])
      expect(appIframe()).toBeNull()
      // Back at the listing, with the drawer's own title.
      expect(within(screen.getByTestId('ShellAppsDrawer-Header')).getByRole('heading', {name: 'Apps'})).toBeInTheDocument()
      expect(appRow()).toHaveAttribute('data-running', 'false')
    })

    it('gives a phone\'s sheet the app\'s header as a row of its own, at touch size', () => {
      resizeTo(PHONE_WIDTH)
      renderShell()
      fireEvent.click(screen.getByRole('button', {name: 'More'}))
      fireEvent.click(screen.getByRole('menuitem', {name: 'Apps'}))
      fireEvent.click(availableOpen())
      const header = screen.getByTestId('AppsDrawer-AppHeader')
      expect(within(header).getByRole('heading', {name: TITLE})).toBeInTheDocument()
      const back = within(header).getByRole('button', {name: 'Back to apps'})
      expect(getComputedStyle(back).width).toBe(`${TOUCH_TARGET}px`)
      expect(within(header).getByRole('button', {name: `${TITLE} options`})).toBeInTheDocument()
    })

    it('keeps the search text across a close and a reopen', () => {
      renderShell()
      fireEvent.click(topBarApps())
      fireEvent.change(screen.getByRole('textbox', {name: 'Search apps'}), {target: {value: 'logger'}})
      fireEvent.click(screen.getByRole('button', {name: 'Close Apps'}))
      fireEvent.click(topBarApps())
      expect(screen.getByRole('textbox', {name: 'Search apps'})).toHaveValue('logger')
    })
  })


  // panels.jsx's `isPhoneOnly`, as for the chat (ChatPanel.test.jsx). A
  // phone's sheet carried over a resize leaves `apps` in `openPanels` until
  // DesktopAppsSync's effect closes it; drawn in the host for that commit,
  // its body's slot would be the newest and the frame would jump there.
  it('never draws Apps in the desktop panel host, as when a phone\'s Apps sheet crosses to a desktop', () => {
    // The state a crossing can leave for a commit: a desktop, with `apps`
    // still the open panel and an app shown.
    useStore.setState({isAppsVisible: true, runningApps: [APP], selectedApp: APP, openPanels: ['apps']})
    // Every node the commits add, frames that never paint included; read
    // with takeRecords() so none is lost to the observer's microtask.
    const observer = new MutationObserver(() => undefined)
    observer.observe(document.body, {childList: true, subtree: true})
    let records
    try {
      renderShell()
      records = observer.takeRecords()
    } finally {
      observer.disconnect()
    }
    // Added and removed both: an added subtree is read as it is now, so a
    // panel drawn for one commit and gone by the next is found only among
    // the removed nodes, which keep their subtrees.
    const seenMatching = (selector) => [...new Set(records
      .flatMap((record) => [...record.addedNodes, ...record.removedNodes])
      .filter((node) => node.nodeType === Node.ELEMENT_NODE)
      .flatMap((node) => [node, ...node.querySelectorAll('*')])
      .filter((node) => node.matches(selector)))]
    expect(seenMatching('[data-testid="HostedPanel-apps"]'), 'Apps drawn in the panel host').toEqual([])
    // One slot only: the drawer's.
    const slots = seenMatching('[data-testid="AppsDrawer-AppSlot"]')
    expect(slots).toHaveLength(1)
    expect(screen.getByRole('region', {name: 'Apps'}).contains(slots[0])).toBe(true)
    expect(useStore.getState().openPanels).not.toContain('apps')
    expect(useStore.getState().isAppsVisible).toBe(true)
  })


  // The story's acceptance: running apps keep running when the drawer
  // closes. An iframe reloads when its element is removed and put back, or
  // moved to another parent, so the proof is that through every layout
  // change the frame is the same element, under the same parent, and was
  // never taken out of the document.
  describe('a running app\'s frame', () => {
    it('is never removed, moved or replaced across close, float, pin, collapse, Back and the breakpoint', () => {
      renderShell()
      fireEvent.click(topBarApps())
      fireEvent.click(availableOpen())
      const iframe = appIframe()
      expect(iframe).not.toBeNull()
      const parent = iframe.parentElement
      const frames = screen.getByTestId('AppFrames')
      const frame = screen.getByTestId(`AppFrame-${APP.appName}`)
      // Records are delivered to a callback only in a microtask, which this
      // synchronous walk never yields to, and disconnect() drops what is
      // pending; so the records are read with takeRecords() after each step.
      const observer = new MutationObserver(() => undefined)
      observer.observe(document.body, {childList: true, subtree: true})
      // Outside every view of Apps.
      expect(screen.getByTestId('ShellRoot-AppsSlot').contains(frames)).toBe(false)
      expect(frame).toHaveAttribute('data-shown', 'true')

      // Identity, not structure: a fresh iframe equal to the first would pass
      // `toEqual`, and it is exactly what a reload looks like. The step name
      // rides in the compared object, so a failure says which step it was.
      const expectSameFrame = (step) => {
        const current = appIframe()
        expect({step, sameIframe: current === iframe}).toEqual({step, sameIframe: true})
        expect({step, sameParent: current?.parentElement === parent}).toEqual({step, sameParent: true})
        expect({step, connected: iframe.isConnected}).toEqual({step, connected: true})
        // No mutation took the frame (or a node holding it) out, and none
        // added an iframe anywhere: a move appends it elsewhere, a remount
        // adds a new one.
        const records = observer.takeRecords()
        const removedFrame = records.flatMap((record) => [...record.removedNodes])
          .filter((node) => node === iframe || node.contains?.(iframe))
        const addedIframes = records.flatMap((record) => [...record.addedNodes])
          .filter((node) => node.nodeName === 'IFRAME' || Boolean(node.querySelector?.('iframe')))
        expect({step, removedFrame, addedIframes}).toEqual({step, removedFrame: [], addedIframes: []})
      }
      const steps = [
        ['close', () => fireEvent.click(screen.getByRole('button', {name: 'Close Apps'})), false],
        ['reopen', () => fireEvent.click(topBarApps()), true],
        ['pin', () => fireEvent.click(screen.getByRole('button', {name: 'Pin Apps'})), true],
        ['collapse', () => fireEvent.click(screen.getByRole('button', {name: 'Collapse Apps'})), false],
        ['expand', () => fireEvent.click(within(screen.getByTestId('AppBar')).getByRole('button', {name: 'Apps'})), true],
        ['unpin', () => fireEvent.click(screen.getByRole('button', {name: 'Unpin Apps'})), true],
        ['back', () => fireEvent.click(screen.getByRole('button', {name: 'Back to apps'})), false],
        ['reopen app', () => fireEvent.click(availableOpen()), true],
        ['to phone', () => resizeTo(PHONE_WIDTH), true],
        ['sheet closed', () => fireEvent.click(screen.getByRole('button', {name: 'Close Apps'})), false],
        ['sheet reopened', () => {
          fireEvent.click(screen.getByRole('button', {name: 'More'}))
          fireEvent.click(screen.getByRole('menuitem', {name: 'Apps'}))
        }, true],
        ['to desktop', () => resizeTo(DESKTOP_WIDTH), true],
      ]
      try {
        for (const [step, action, isShown] of steps) {
          action()
          expectSameFrame(step)
          expect({step, shown: frame.getAttribute('data-shown')}).toEqual({step, shown: String(isShown)})
        }
      } finally {
        observer.disconnect()
      }

      // Stop is what ends it.
      stopFromMenu()
      expect(iframe.isConnected).toBe(false)
    })
  })
})
