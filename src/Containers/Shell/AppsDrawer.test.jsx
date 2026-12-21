import React from 'react'
import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react'
import AppsRegistry from '../../Components/Apps/AppsRegistry.json'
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
  APPS_ROW_HEIGHT,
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


const APP = AppsRegistry.find((app) => app.appName === 'ExampleApp')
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


/** @return {HTMLElement} the available app's open button, in its row */
function availableOpen() {
  return within(screen.getByTestId(`AppsDrawer-Available-${APP.appName}`)).getByRole('button', {name: APP.appName})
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

    it('docks pinned and running apps on the app bar, and opens the column on one picked there', () => {
      useStore.setState({isAppsPinned: true, runningApps: [APP]})
      renderShell()
      fireEvent.click(within(screen.getByTestId('AppBar')).getByRole('button', {name: APP.appName}))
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
    // Follow-up I (#2506): an available app is a row in the shell's type,
    // with its pin as a shell icon button, not the old shell's image card.
    it('lists an available app as one line, its description the tooltip and the accessible description', () => {
      renderShell()
      fireEvent.click(topBarApps())
      const row = screen.getByTestId(`AppsDrawer-Available-${APP.appName}`)
      expect(within(row).queryByRole('img', {name: APP.name ?? APP.description})).toBeNull()
      expect(row.querySelector(`img[src="${APP.image}"]`)).toBeNull()
      // One line: the row's text is the name alone, never the description.
      expect(row.textContent).toBe(APP.appName)
      const open = within(row).getByRole('button', {name: APP.appName})
      expect(open).toHaveAccessibleDescription(APP.description)
      const pin = within(row).getByRole('button', {name: `Pin ${APP.appName} to the Apps bar`})
      expect(pin).toHaveAttribute('aria-pressed', 'false')
      fireEvent.click(pin)
      expect(useStore.getState().pinnedAppNames).toEqual([APP.appName])
      expect(within(row).getByRole('button', {name: `Unpin ${APP.appName}`})).toHaveAttribute('aria-pressed', 'true')
      fireEvent.click(open)
      expect(useStore.getState().selectedApp).toBe(APP)
    })

    it('ends an available row with an add button that starts the app, after the pin', () => {
      renderShell()
      fireEvent.click(topBarApps())
      const row = screen.getByTestId(`AppsDrawer-Available-${APP.appName}`)
      const buttons = within(row).getAllByRole('button')
      expect(buttons.map((button) => button.getAttribute('aria-label') ?? button.textContent)).toEqual(
        [APP.appName, `Pin ${APP.appName} to the Apps bar`, `Add ${APP.appName}`])
      fireEvent.click(buttons[buttons.length - 1])
      expect(useStore.getState().selectedApp).toBe(APP)
      expect(useStore.getState().runningApps).toEqual([APP])
    })

    it('always shows Running, which reads "No apps running." until an app runs', () => {
      renderShell()
      fireEvent.click(topBarApps())
      expect(screen.getByRole('heading', {name: 'Running'})).toBeInTheDocument()
      expect(screen.getByTestId('AppsDrawer-NoRunning')).toHaveTextContent('No apps running.')
      fireEvent.click(availableOpen())
      fireEvent.click(screen.getByRole('button', {name: 'Back to apps'}))
      expect(screen.getByRole('heading', {name: 'Running'})).toBeInTheDocument()
      expect(screen.queryByTestId('AppsDrawer-NoRunning')).toBeNull()
      fireEvent.click(screen.getByRole('button', {name: `Stop ${APP.appName}`}))
      expect(screen.getByTestId('AppsDrawer-NoRunning')).toHaveTextContent('No apps running.')
    })

    it('puts the search box after both lists, with its placeholder, and "No apps match." for a miss', () => {
      renderShell()
      fireEvent.click(topBarApps())
      const search = screen.getByRole('textbox', {name: 'Search apps'})
      expect(search).toHaveAttribute('placeholder', 'Search more apps')
      const follows = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
      expect(follows(screen.getByRole('heading', {name: 'Running'}), search)).toBe(true)
      expect(follows(screen.getByTestId(`AppsDrawer-Available-${APP.appName}`), search)).toBe(true)
      expect(screen.queryByText('No apps match.')).toBeNull()
      fireEvent.change(search, {target: {value: 'zzz'}})
      const noMatch = screen.getByTestId('AppsDrawer-NoMatch')
      expect(noMatch).toHaveTextContent('No apps match.')
      expect(follows(noMatch, search)).toBe(true)
    })

    it('hides the pin until hover or keyboard focus on a desktop, and always shows it on a phone', () => {
      renderShell()
      fireEvent.click(topBarApps())
      const pin = () => screen.getByTestId(`app-pin-${APP.appName}`)
      // Hidden by opacity, so it stays focusable and named.
      expect(getComputedStyle(pin()).opacity).toBe('0')
      expect(pin()).toHaveAttribute('aria-label', `Pin ${APP.appName} to the Apps bar`)
      act(() => pin().focus())
      expect(document.activeElement).toBe(pin())
      // The row's own rule shows it on hover and when a descendant has
      // keyboard focus.
      const rules = [...document.querySelectorAll('style')].map((el) => el.textContent).join('\n')
      expect(rules).toMatch(/:hover \[data-pin\][^{]*:has\(:focus-visible\) \[data-pin\]\s*\{opacity:1/)
      cleanup()
      useStore.setState({isAppsVisible: false})
      resizeTo(PHONE_WIDTH)
      renderShell()
      fireEvent.click(screen.getByRole('button', {name: 'More'}))
      fireEvent.click(screen.getByRole('menuitem', {name: 'Apps'}))
      expect(getComputedStyle(pin()).opacity).toBe('1')
    })

    it('draws section labels at 12px and rows from the shared constants', () => {
      renderShell()
      fireEvent.click(topBarApps())
      expect(getComputedStyle(screen.getByRole('heading', {name: 'Available'})).fontSize).toBe('12px')
      expect(getComputedStyle(screen.getByTestId(`AppsDrawer-Available-${APP.appName}`)).minHeight).toBe(`${APPS_ROW_HEIGHT}px`)
      cleanup()
      resizeTo(PHONE_WIDTH)
      renderShell()
      fireEvent.click(screen.getByRole('button', {name: 'More'}))
      fireEvent.click(screen.getByRole('menuitem', {name: 'Apps'}))
      expect(getComputedStyle(screen.getByTestId(`AppsDrawer-Available-${APP.appName}`)).minHeight).toBe(`${TOUCH_TARGET}px`)
    })

    it('starts an app from the listing, lists it running with Stop, and filters both lists by the search', () => {
      renderShell()
      fireEvent.click(topBarApps())
      fireEvent.click(availableOpen())
      expect(screen.getByTestId('AppsDrawer-AppSlot')).toHaveAttribute('data-app', APP.appName)
      expect(document.activeElement).toBe(screen.getByRole('button', {name: 'Back to apps'}))
      fireEvent.click(screen.getByRole('button', {name: 'Back to apps'}))
      expect(screen.getByTestId(`AppsDrawer-Running-${APP.appName}`)).toBeInTheDocument()
      expect(screen.getByTestId(`AppsDrawer-Available-${APP.appName}`)).toBeInTheDocument()

      fireEvent.change(screen.getByRole('textbox', {name: 'Search apps'}), {target: {value: 'no such app'}})
      expect(screen.queryByTestId(`AppsDrawer-Running-${APP.appName}`)).toBeNull()
      expect(screen.queryByTestId(`AppsDrawer-Available-${APP.appName}`)).toBeNull()
      expect(screen.getByText('No apps match.')).toBeInTheDocument()

      fireEvent.change(screen.getByRole('textbox', {name: 'Search apps'}), {target: {value: 'logger'}})
      expect(screen.getByTestId(`AppsDrawer-Running-${APP.appName}`)).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', {name: `Stop ${APP.appName}`}))
      expect(screen.queryByTestId(`AppsDrawer-Running-${APP.appName}`)).toBeNull()
      expect(useStore.getState().runningApps).toEqual([])
      expect(appIframe()).toBeNull()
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
        ['reopen app', () => fireEvent.click(screen.getByRole('button', {name: `Open ${APP.appName}`})), true],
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
      fireEvent.click(screen.getByRole('button', {name: `Stop ${APP.appName}`}))
      expect(iframe.isConnected).toBe(false)
    })
  })
})
