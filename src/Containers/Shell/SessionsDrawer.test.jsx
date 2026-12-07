import React, {ReactElement} from 'react'
import {useLocation} from 'react-router-dom'
import {act, cleanup, fireEvent, render, screen, waitForElementToBeRemoved, within} from '@testing-library/react'
import {navToDefault, navigateToModel} from '../../app/navigate'
import Dialog from '../../Components/Dialog'
import modelKeyOfPath from '../../routes/modelKeyOfPath'
import {getModelSessionHost} from '../../session/modelSession'
import ShareMock from '../../ShareMock'
import {PANEL_WIDTH_MIN} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import SessionsDrawer from './SessionsDrawer'
import SessionsToggle, {SESSIONS_TOGGLE_ID} from './SessionsToggle'
import {
  RESIZE_STEP,
  SESSIONS_DRAWER_WIDTH,
  SESSIONS_DRAWER_WIDTH_MAX,
  SESSIONS_DRAWER_WIDTH_MIN,
  TOUCH_TARGET,
} from './shellLayout'


// The in-app open is navigate.js's own, tested there; here it only has to
// be the call the drawer makes, with the router's navigate. The removals'
// navigation home is the real one, spied, so a test can read where the
// router went.
jest.mock('../../app/navigate', () => {
  const actual = jest.requireActual('../../app/navigate')
  return {
    defaultModelPathname: actual.defaultModelPathname,
    navToDefault: jest.fn(actual.navToDefault),
    navigateToModel: jest.fn(),
  }
})
// The page's session host, as ProjectsDrawer.test.jsx fakes it: a removal
// closes the model its last entry named (#2455).
jest.mock('../../session/modelSession', () => {
  const host = {closeRemoved: jest.fn(() => false), close: jest.fn()}
  return {getModelSessionHost: () => host}
})


const ROUTE = '/share/v/gh/org/repo/main/box.ifc'
const BOX = {id: 'm1', label: 'box.ifc', path: '/share/v/gh/org/repo/main/box.ifc'}
const WALL = {id: 'm2', label: 'wall.ifc', path: '/share/v/gh/org/repo/main/wall.ifc'}
const MAPLE = {id: 'p1', name: 'Maple Street', models: [BOX, WALL]}
const RECENT = {id: 'u1', label: 'recent.ifc', path: '/share/v/gh/org/repo/main/recent.ifc'}
const DESKTOP_WIDTH = 1280
const PHONE_WIDTH = 390


/**
 * The router's location, drawn so a test can read it.
 *
 * @return {ReactElement}
 */
function LocationProbe() {
  const location = useLocation()
  return <output data-testid='location'>{location.pathname}</output>
}


/**
 * The Open dialog as ShellMounts mounts it, without its tabs: an MUI dialog
 * on `isOpenModelVisible`, so it takes focus and hands it back on close as
 * the real one does.
 *
 * @return {ReactElement}
 */
function OpenDialogStandIn() {
  const isOpen = useStore((state) => state.isOpenModelVisible)
  const setIsOpen = useStore((state) => state.setIsOpenModelVisible)
  return (
    <Dialog headerText='Open' isDialogDisplayed={isOpen} setIsDialogDisplayed={setIsOpen}>
      <span>Open a model</span>
    </Dialog>
  )
}


/**
 * The drawer with its toggle, as the shell has them: the drawer in the
 * sessions slot, then the toggle in the top bar, then ShellMounts' Open
 * dialog.
 *
 * @return {object} the render
 */
function renderDrawer() {
  return render(
    <ShareMock initialEntries={[ROUTE]}>
      <SessionsDrawer/>
      <SessionsToggle size={TOUCH_TARGET}/>
      <OpenDialogStandIn/>
      <LocationProbe/>
    </ShareMock>,
  )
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


/**
 * @param {string} label
 * @return {HTMLElement} the drawer's row (its button) with this label
 */
function rowNamed(label) {
  const rows = screen.getAllByTestId('SessionsDrawer-Session')
    .filter((row) => within(row).getByTestId('SessionsDrawer-RowLabel').textContent === label)
  expect(rows).toHaveLength(1)
  return rows[0]
}


/**
 * @param {HTMLElement} group
 * @return {Array<string>} the labels of its session rows, in order
 */
function labelsIn(group) {
  return within(group).queryAllByTestId('SessionsDrawer-Session')
    .map((row) => within(row).getByTestId('SessionsDrawer-RowLabel').textContent)
}


/**
 * Pick an item from a row's menu.
 *
 * @param {string} label the row's
 * @param {string} item the menu item's name
 */
async function chooseFromMenu(label, item) {
  fireEvent.click(screen.getByRole('button', {name: `Actions for ${label}`}))
  await armClickAway()
  fireEvent.click(screen.getByRole('menuitem', {name: item}))
}


/** Wait out ClickAwayListener's arming (BarDropdown.test.jsx says why). */
async function armClickAway() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}


describe('SessionsDrawer', () => {
  let initial
  let initialWidth


  beforeAll(() => {
    initial = useStore.getState()
    initialWidth = window.innerWidth
  })

  beforeEach(() => {
    jest.clearAllMocks()
    localStorage.clear()
    resizeTo(DESKTOP_WIDTH)
    useStore.setState({
      isSessionsDrawerOpen: true,
      sessionsQuery: '',
      isRecentsCollapsed: false,
      workspaceProjects: [MAPLE],
      ungroupedModels: [RECENT],
      expandedProjectIds: ['p1'],
      workspaceCapture: null,
      isOpenModelVisible: false,
      isOpenEnabled: true,
      isAboutVisible: false,
      appPrefix: '/share',
    })
  })

  afterEach(() => {
    cleanup()
    useStore.setState(initial, true)
    resizeTo(initialWidth)
  })


  it('draws nothing while closed, and the toggle opens and closes it, saying so with aria-expanded', () => {
    useStore.setState({isSessionsDrawerOpen: false})
    renderDrawer()
    expect(screen.queryByTestId('SessionsDrawer')).toBeNull()
    const toggle = screen.getByRole('button', {name: 'Sessions'})
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).not.toHaveAttribute('aria-controls')
    expect(toggle).not.toHaveAttribute('aria-pressed')
    fireEvent.click(toggle)
    expect(screen.getByRole('navigation', {name: 'Sessions'})).toBeInTheDocument()
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle).toHaveAttribute('aria-controls', 'SessionsDrawer')
    expect(document.getElementById(toggle.getAttribute('aria-controls')))
      .toBe(screen.getByRole('navigation', {name: 'Sessions'}))
    act(() => toggle.focus())
    fireEvent.click(toggle)
    expect(screen.queryByTestId('SessionsDrawer')).toBeNull()
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveFocus()
  })

  it('is a 264px column on a desktop and the whole screen on a phone', () => {
    renderDrawer()
    const drawer = screen.getByTestId('SessionsDrawer')
    expect(getComputedStyle(drawer).position).toBe('relative')
    expect(getComputedStyle(drawer).width).toBe(`${SESSIONS_DRAWER_WIDTH}px`)
    resizeTo(PHONE_WIDTH)
    expect(getComputedStyle(drawer).position).toBe('fixed')
    expect(getComputedStyle(drawer).width).toBe('100vw')
  })

  // Follow-up I (#2506): its right edge resizes it on a desktop, within its
  // own limits, as the chat's edge does; a phone's drawer is the screen.
  it('resizes from its right edge on a desktop, within its limits, and has no handle on a phone', () => {
    renderDrawer()
    const drawer = screen.getByTestId('SessionsDrawer')
    const handle = screen.getByRole('separator', {name: 'Resize Sessions'})
    expect(drawer.contains(handle)).toBe(true)
    expect(handle).toHaveAttribute('aria-valuemin', `${SESSIONS_DRAWER_WIDTH_MIN}`)
    expect(handle).toHaveAttribute('aria-valuemax', `${SESSIONS_DRAWER_WIDTH_MAX}`)
    // A right edge: Right widens.
    fireEvent.keyDown(handle, {key: 'ArrowRight'})
    expect(getComputedStyle(drawer).width).toBe(`${SESSIONS_DRAWER_WIDTH + RESIZE_STEP}px`)
    // Clamped to its own floor, not the panels' 180px (a drag is
    // SessionsDrawer.spec.ts's: jsdom's pointer events carry no clientX).
    const steps = Math.ceil((SESSIONS_DRAWER_WIDTH - PANEL_WIDTH_MIN) / RESIZE_STEP) + 1
    for (let i = 0; i < steps; i++) {
      fireEvent.keyDown(handle, {key: 'ArrowLeft'})
    }
    expect(getComputedStyle(drawer).width).toBe(`${SESSIONS_DRAWER_WIDTH_MIN}px`)
    // And the stored width is the drawer's floor, not the panels' (the
    // handle reports what is stored).
    expect(handle).toHaveAttribute('aria-valuenow', `${SESSIONS_DRAWER_WIDTH_MIN}`)
    resizeTo(PHONE_WIDTH)
    expect(screen.queryByRole('separator', {name: 'Resize Sessions'})).toBeNull()
  })

  // Without a chat (the assistant off here), every workspace model is
  // listed as a session of one model, named after it (interface-shell.md
  // "Follow-up F").
  it('lists each project\'s models and Recents as sessions of one model, with no icon, the one on screen marked', () => {
    renderDrawer()
    const project = screen.getByRole('group', {name: 'Maple Street'})
    expect(labelsIn(project)).toEqual(['box.ifc', 'wall.ifc'])
    const box = rowNamed('box.ifc')
    expect(box).toHaveAttribute('data-model-only', 'true')
    expect(box).toHaveAttribute('aria-current', 'page')
    expect(rowNamed('wall.ifc')).not.toHaveAttribute('aria-current')
    // No leading icon: the label is the row's first child, and the count,
    // with its small model icon, is the only icon in it.
    expect(box.firstElementChild).toHaveAttribute('data-testid', 'SessionsDrawer-RowLabel')
    expect(within(box).getByTestId('SessionsDrawer-ModelCount')).toHaveAccessibleName('1 model')
    expect(box.querySelectorAll('svg')).toHaveLength(1)
    expect(labelsIn(screen.getByRole('group', {name: 'Recents'}))).toEqual(['recent.ifc'])
  })

  it('offers no Add model directly under a project', () => {
    renderDrawer()
    expect(within(screen.getByRole('group', {name: 'Maple Street'})).queryByText('Add model')).toBeNull()
    expect(screen.queryByTestId('SessionsDrawer-AddModel')).toBeNull()
  })

  it('an empty project says so', () => {
    useStore.setState({workspaceProjects: [{id: 'p2', name: 'Oak Lane', models: []}], expandedProjectIds: ['p2']})
    renderDrawer()
    expect(within(screen.getByRole('group', {name: 'Oak Lane'})).getByText('No sessions yet.')).toBeInTheDocument()
  })

  it('collapses and expands a project, keeping the state in the store ProjectsDrawer shares', () => {
    renderDrawer()
    fireEvent.click(screen.getByRole('button', {name: 'Collapse Maple Street'}))
    expect(screen.queryByText('box.ifc')).toBeNull()
    expect(useStore.getState().expandedProjectIds).toEqual([])
    fireEvent.click(screen.getByRole('button', {name: 'Expand Maple Street'}))
    expect(rowNamed('box.ifc')).toBeInTheDocument()
  })

  it('collapses Recents', () => {
    renderDrawer()
    fireEvent.click(screen.getByRole('button', {name: 'Collapse Recents'}))
    expect(screen.queryByText('recent.ifc')).toBeNull()
    expect(useStore.getState().isRecentsCollapsed).toBe(true)
  })

  it('opens a model with the in-app open, disarming an Add model capture first, and stays open on a desktop', () => {
    useStore.setState({workspaceCapture: {projectId: 'p1', armedPathname: ROUTE, armedAtMs: 0}})
    renderDrawer()
    fireEvent.click(rowNamed('wall.ifc'))
    expect(navigateToModel).toHaveBeenCalledTimes(1)
    expect(navigateToModel.mock.calls[0][0]).toBe(WALL.path)
    expect(typeof navigateToModel.mock.calls[0][1]).toBe('function')
    expect(useStore.getState().workspaceCapture).toBeNull()
    expect(screen.getByTestId('SessionsDrawer')).toBeInTheDocument()

    fireEvent.click(rowNamed('recent.ifc'))
    expect(navigateToModel.mock.calls[1][0]).toBe(RECENT.path)
  })

  it('closes on a pick on a phone, with 44px rows, giving focus to the toggle', () => {
    resizeTo(PHONE_WIDTH)
    renderDrawer()
    const row = rowNamed('wall.ifc')
    expect(getComputedStyle(row.parentElement).height).toBe(`${TOUCH_TARGET}px`)
    act(() => row.focus())
    fireEvent.click(row)
    expect(navigateToModel.mock.calls[0][0]).toBe(WALL.path)
    expect(screen.queryByTestId('SessionsDrawer')).toBeNull()
    expect(document.getElementById(SESSIONS_TOGGLE_ID)).toHaveFocus()
  })

  it.each([['desktop', DESKTOP_WIDTH], ['phone', PHONE_WIDTH]])(
    'moves focus into the drawer when it opens, on a %s, to its first control', (name, width) => {
      resizeTo(width)
      useStore.setState({isSessionsDrawerOpen: false})
      renderDrawer()
      const toggle = screen.getByRole('button', {name: 'Sessions'})
      act(() => toggle.focus())
      fireEvent.click(toggle)
      expect(screen.getByRole('button', {name: 'Collapse sessions'})).toHaveFocus()
      expect(screen.getByRole('navigation', {name: 'Sessions'}).contains(document.activeElement)).toBe(true)
    })

  it('deleting a model\'s row removes it and closes it as ProjectsDrawer does, staying on the model on screen', async () => {
    renderDrawer()
    await chooseFromMenu('wall.ifc', 'Delete session')
    expect(useStore.getState().workspaceProjects[0].models).toEqual([BOX])
    expect(getModelSessionHost().closeRemoved.mock.calls).toEqual([[modelKeyOfPath(WALL.path)]])
    expect(navToDefault).not.toHaveBeenCalled()
    expect(screen.getByTestId('location')).toHaveTextContent(ROUTE)
  })

  it('the model on screen deleted: goes to the home model', async () => {
    getModelSessionHost().closeRemoved.mockReturnValueOnce(true)
    renderDrawer()
    await chooseFromMenu('box.ifc', 'Delete session')
    expect(useStore.getState().workspaceProjects[0].models).toEqual([WALL])
    expect(getModelSessionHost().closeRemoved.mock.calls).toEqual([[modelKeyOfPath(BOX.path)]])
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/share\/v\/p\/index\.ifc$/)
    // Not the home model itself, so it isn't closed ahead of the navigation.
    expect(getModelSessionHost().close).not.toHaveBeenCalled()
  })

  it('a project\'s More menu makes a new project and deletes this one', async () => {
    renderDrawer()
    fireEvent.click(screen.getByRole('button', {name: 'More for Maple Street'}))
    await armClickAway()
    fireEvent.click(screen.getByRole('menuitem', {name: 'New project'}))
    fireEvent.change(screen.getByTestId('projects-new-name'), {target: {value: 'Oak Lane'}})
    fireEvent.click(screen.getByTestId('projects-new-create'))
    expect(useStore.getState().workspaceProjects.map((p) => p.name)).toEqual(['Maple Street', 'Oak Lane'])
    // The dialog leaves after its transition, hiding the rest until then.
    await waitForElementToBeRemoved(() => screen.queryByRole('dialog'))

    fireEvent.click(screen.getByRole('button', {name: 'More for Maple Street'}))
    await armClickAway()
    fireEvent.click(screen.getByRole('menuitem', {name: 'Delete project'}))
    expect(useStore.getState().workspaceProjects.map((p) => p.name)).toEqual(['Oak Lane'])
    // Both of its models, the one on screen among them.
    expect(getModelSessionHost().closeRemoved.mock.calls)
      .toEqual([[modelKeyOfPath(BOX.path)], [modelKeyOfPath(WALL.path)]])
  })

  it('offers New project as a row while there are no projects', () => {
    useStore.setState({workspaceProjects: []})
    renderDrawer()
    fireEvent.click(screen.getByTestId('SessionsDrawer-NewProject'))
    expect(screen.getByTestId('projects-new-name')).toBeInTheDocument()
  })

  it('a model\'s row moves it between Recents and the projects, or deletes it', async () => {
    const OAK = {id: 'p2', name: 'Oak Lane', models: []}
    useStore.setState({workspaceProjects: [MAPLE, OAK], expandedProjectIds: ['p1', 'p2']})
    renderDrawer()
    // Its own group isn't offered.
    fireEvent.click(screen.getByRole('button', {name: 'Actions for recent.ifc'}))
    await armClickAway()
    expect(screen.queryByRole('menuitem', {name: 'Move to Recents'})).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', {name: 'Move to Maple Street'}))
    expect(useStore.getState().ungroupedModels).toEqual([])
    expect(useStore.getState().workspaceProjects[0].models.map((m) => m.id)).toEqual(['m1', 'm2', 'u1'])
    await chooseFromMenu('recent.ifc', 'Move to Oak Lane')
    expect(useStore.getState().workspaceProjects[0].models.map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(useStore.getState().workspaceProjects[1].models.map((m) => m.path)).toEqual([RECENT.path])
    expect(labelsIn(screen.getByRole('group', {name: 'Oak Lane'}))).toEqual(['recent.ifc'])
    await chooseFromMenu('recent.ifc', 'Move to Recents')
    expect(useStore.getState().workspaceProjects[1].models).toEqual([])
    expect(useStore.getState().ungroupedModels.map((m) => m.path)).toEqual([RECENT.path])

    await chooseFromMenu('recent.ifc', 'Delete session')
    expect(useStore.getState().ungroupedModels).toEqual([])
    expect(getModelSessionHost().closeRemoved.mock.calls).toEqual([[modelKeyOfPath(RECENT.path)]])
  })

  it('searches the names, showing matches open and the collapse buttons disabled', () => {
    useStore.setState({expandedProjectIds: []})
    renderDrawer()
    fireEvent.change(screen.getByRole('textbox', {name: 'Search sessions'}), {target: {value: 'WALL'}})
    expect(rowNamed('wall.ifc')).toBeInTheDocument()
    expect(screen.queryByText('box.ifc')).toBeNull()
    expect(screen.queryByRole('group', {name: 'Recents'})).toBeNull()
    expect(screen.getByTestId('SessionsDrawer-Project-p1-Toggle')).toBeDisabled()

    fireEvent.change(screen.getByRole('textbox', {name: 'Search sessions'}), {target: {value: 'nothing'}})
    expect(screen.getByText('No sessions match.')).toBeInTheDocument()
  })

  // Lesson of slice 4: the real component on both sides of the breakpoint.
  it('keeps the search text, the field and the collapse state across the breakpoint and a close', () => {
    renderDrawer()
    fireEvent.click(screen.getByRole('button', {name: 'Collapse Recents'}))
    const field = screen.getByRole('textbox', {name: 'Search sessions'})
    fireEvent.change(field, {target: {value: 'box'}})
    resizeTo(PHONE_WIDTH)
    expect(screen.getByRole('textbox', {name: 'Search sessions'})).toBe(field)
    expect(field).toHaveValue('box')
    resizeTo(DESKTOP_WIDTH)
    expect(screen.getByRole('textbox', {name: 'Search sessions'})).toBe(field)

    fireEvent.click(screen.getByRole('button', {name: 'Sessions'}))
    expect(screen.queryByTestId('SessionsDrawer')).toBeNull()
    fireEvent.click(screen.getByRole('button', {name: 'Sessions'}))
    expect(screen.getByRole('textbox', {name: 'Search sessions'})).toHaveValue('box')
    fireEvent.change(screen.getByRole('textbox', {name: 'Search sessions'}), {target: {value: ''}})
    expect(screen.getByRole('button', {name: 'Expand Recents'})).toBeInTheDocument()
  })

  it('Escape on the toggle closes an open drawer, focus staying on the toggle', () => {
    renderDrawer()
    const toggle = screen.getByRole('button', {name: 'Sessions'})
    act(() => toggle.focus())
    fireEvent.keyDown(toggle, {key: 'Escape'})
    expect(screen.queryByTestId('SessionsDrawer')).toBeNull()
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveFocus()
    // Closed, it does nothing.
    fireEvent.keyDown(toggle, {key: 'Escape'})
    expect(screen.queryByTestId('SessionsDrawer')).toBeNull()
  })

  it('Escape closes it and gives focus back to the toggle', () => {
    renderDrawer()
    const field = screen.getByRole('textbox', {name: 'Search sessions'})
    act(() => field.focus())
    fireEvent.keyDown(field, {key: 'Escape'})
    expect(screen.queryByTestId('SessionsDrawer')).toBeNull()
    expect(document.getElementById(SESSIONS_TOGGLE_ID)).toHaveFocus()
  })

  it('the collapse button closes it and gives focus back to the toggle', () => {
    renderDrawer()
    fireEvent.click(screen.getByRole('button', {name: 'Collapse sessions'}))
    expect(screen.queryByTestId('SessionsDrawer')).toBeNull()
    expect(document.getElementById(SESSIONS_TOGGLE_ID)).toHaveFocus()
  })

  // The menu is portalled out of the drawer but is its React descendant, so
  // its Escape would bubble to the drawer's handler if BarDropdown let it.
  it('Escape in a More menu closes the menu only', async () => {
    renderDrawer()
    fireEvent.click(screen.getByRole('button', {name: 'More for Maple Street'}))
    await armClickAway()
    const item = screen.getByRole('menuitem', {name: 'New project'})
    fireEvent.keyDown(item, {key: 'Escape'})
    expect(screen.queryByRole('menuitem', {name: 'New project'})).toBeNull()
    expect(screen.getByTestId('SessionsDrawer')).toBeInTheDocument()
  })

  it('Escape in the New project dialog closes the dialog only', async () => {
    renderDrawer()
    fireEvent.click(screen.getByRole('button', {name: 'More for Maple Street'}))
    await armClickAway()
    fireEvent.click(screen.getByRole('menuitem', {name: 'New project'}))
    fireEvent.keyDown(screen.getByTestId('projects-new-name'), {key: 'Escape'})
    await waitForElementToBeRemoved(() => screen.queryByRole('dialog'))
    expect(screen.getByTestId('SessionsDrawer')).toBeInTheDocument()
  })

  it('a click elsewhere in the drawer closes a More menu', async () => {
    renderDrawer()
    fireEvent.click(screen.getByRole('button', {name: 'More for Maple Street'}))
    await armClickAway()
    fireEvent.pointerDown(screen.getByRole('textbox', {name: 'Search sessions'}))
    expect(screen.queryByRole('menuitem', {name: 'New project'})).toBeNull()
  })

  it('has the Bldrs menu at its foot', () => {
    renderDrawer()
    expect(within(screen.getByTestId('SessionsDrawer-Foot')).getByRole('button', {name: 'Bldrs menu'}))
      .toBeInTheDocument()
  })
})
