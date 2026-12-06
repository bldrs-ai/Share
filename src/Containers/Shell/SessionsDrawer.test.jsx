import React from 'react'
import {act, cleanup, fireEvent, render, screen, waitForElementToBeRemoved, within} from '@testing-library/react'
import {navToDefault, navigateToModel} from '../../app/navigate'
import {getModelSessionHost} from '../../session/modelSession'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import SessionsDrawer from './SessionsDrawer'
import SessionsToggle, {SESSIONS_TOGGLE_ID} from './SessionsToggle'
import {SESSIONS_DRAWER_WIDTH, TOUCH_TARGET} from './shellLayout'


// The in-app open is navigate.js's own, tested there; here it only has to
// be the call the drawer makes, with the router's navigate.
jest.mock('../../app/navigate', () => ({
  defaultModelPathname: (appPrefix) => `${appPrefix}/v/p/index.ifc`,
  navToDefault: jest.fn(),
  navigateToModel: jest.fn(),
}))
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
 * The drawer with its toggle, as the shell has them (the toggle in the top
 * bar, the drawer in the sessions slot).
 *
 * @return {object} the render
 */
function renderDrawer() {
  return render(
    <ShareMock initialEntries={[ROUTE]}>
      <SessionsToggle size={TOUCH_TARGET}/>
      <SessionsDrawer/>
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


  it('draws nothing while closed, and the toggle opens and closes it', () => {
    useStore.setState({isSessionsDrawerOpen: false})
    renderDrawer()
    expect(screen.queryByTestId('SessionsDrawer')).toBeNull()
    const toggle = screen.getByRole('button', {name: 'Sessions'})
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(toggle)
    expect(screen.getByRole('navigation', {name: 'Sessions'})).toBeInTheDocument()
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(toggle).toHaveAttribute('aria-controls', 'SessionsDrawer')
    fireEvent.click(toggle)
    expect(screen.queryByTestId('SessionsDrawer')).toBeNull()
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

  it('lists the projects with their models, the model on screen marked, and Recents', () => {
    renderDrawer()
    const project = screen.getByRole('group', {name: 'Maple Street'})
    expect(within(project).getByTestId('SessionsDrawer-Model-m1')).toHaveTextContent('box.ifc')
    expect(within(project).getByTestId('SessionsDrawer-Model-m1')).toHaveAttribute('aria-current', 'page')
    expect(within(project).getByTestId('SessionsDrawer-Model-m2')).not.toHaveAttribute('aria-current')
    const recents = screen.getByRole('group', {name: 'Recents'})
    expect(within(recents).getByTestId('SessionsDrawer-Recent-u1')).toHaveTextContent('recent.ifc')
  })

  it('collapses and expands a project, keeping the state in the store ProjectsDrawer shares', () => {
    renderDrawer()
    fireEvent.click(screen.getByRole('button', {name: 'Collapse Maple Street'}))
    expect(screen.queryByTestId('SessionsDrawer-Model-m1')).toBeNull()
    expect(useStore.getState().expandedProjectIds).toEqual([])
    fireEvent.click(screen.getByRole('button', {name: 'Expand Maple Street'}))
    expect(screen.getByTestId('SessionsDrawer-Model-m1')).toBeInTheDocument()
  })

  it('collapses Recents', () => {
    renderDrawer()
    fireEvent.click(screen.getByRole('button', {name: 'Collapse Recents'}))
    expect(screen.queryByTestId('SessionsDrawer-Recent-u1')).toBeNull()
    expect(useStore.getState().isRecentsCollapsed).toBe(true)
  })

  it('opens a model with the in-app open, disarming an Add model capture first, and stays open on a desktop', () => {
    useStore.setState({workspaceCapture: {projectId: 'p1', armedPathname: ROUTE, armedAtMs: 0}})
    renderDrawer()
    fireEvent.click(screen.getByTestId('SessionsDrawer-Model-m2'))
    expect(navigateToModel).toHaveBeenCalledTimes(1)
    expect(navigateToModel.mock.calls[0][0]).toBe(WALL.path)
    expect(typeof navigateToModel.mock.calls[0][1]).toBe('function')
    expect(useStore.getState().workspaceCapture).toBeNull()
    expect(screen.getByTestId('SessionsDrawer')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('SessionsDrawer-Recent-u1'))
    expect(navigateToModel.mock.calls[1][0]).toBe(RECENT.path)
  })

  it('closes on a pick on a phone, with 44px rows', () => {
    resizeTo(PHONE_WIDTH)
    renderDrawer()
    const row = screen.getByTestId('SessionsDrawer-Model-m2')
    expect(getComputedStyle(row.parentElement).height).toBe(`${TOUCH_TARGET}px`)
    fireEvent.click(row)
    expect(navigateToModel.mock.calls[0][0]).toBe(WALL.path)
    expect(screen.queryByTestId('SessionsDrawer')).toBeNull()
  })

  it('moves focus into a phone\'s drawer when it opens, not a desktop\'s', () => {
    resizeTo(PHONE_WIDTH)
    renderDrawer()
    expect(screen.getByRole('button', {name: 'Collapse sessions'})).toHaveFocus()
    cleanup()
    resizeTo(DESKTOP_WIDTH)
    renderDrawer()
    expect(screen.getByRole('button', {name: 'Collapse sessions'})).not.toHaveFocus()
  })

  it('Add model arms the capture on this route and opens the Open dialog', () => {
    renderDrawer()
    fireEvent.click(screen.getByTestId('SessionsDrawer-AddModel-p1'))
    expect(useStore.getState().workspaceCapture).toMatchObject({projectId: 'p1', armedPathname: ROUTE})
    expect(useStore.getState().isOpenModelVisible).toBe(true)
  })

  it('offers no Add model where the Open dialog isn\'t mounted (isOpenEnabled off)', () => {
    useStore.setState({isOpenEnabled: false})
    renderDrawer()
    expect(screen.queryByTestId('SessionsDrawer-AddModel-p1')).toBeNull()
  })

  it('removes a model and closes it as ProjectsDrawer does', () => {
    renderDrawer()
    fireEvent.click(screen.getByRole('button', {name: 'Remove model wall.ifc'}))
    expect(useStore.getState().workspaceProjects[0].models).toEqual([BOX])
    expect(getModelSessionHost().closeRemoved).toHaveBeenCalled()
  })

  it('the model on screen removed: goes to the home model', () => {
    getModelSessionHost().closeRemoved.mockReturnValueOnce(true)
    renderDrawer()
    fireEvent.click(screen.getByRole('button', {name: 'Remove model box.ifc'}))
    expect(navToDefault).toHaveBeenCalledWith(expect.any(Function), '/share')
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
    expect(getModelSessionHost().closeRemoved).toHaveBeenCalled()
  })

  it('offers New project as a row while there are no projects', () => {
    useStore.setState({workspaceProjects: []})
    renderDrawer()
    fireEvent.click(screen.getByTestId('SessionsDrawer-NewProject'))
    expect(screen.getByTestId('projects-new-name')).toBeInTheDocument()
  })

  it('a recent\'s menu files it into a project or removes it', async () => {
    renderDrawer()
    fireEvent.click(screen.getByRole('button', {name: 'Actions for recent.ifc'}))
    await armClickAway()
    fireEvent.click(screen.getByRole('menuitem', {name: 'Add to Maple Street'}))
    expect(useStore.getState().ungroupedModels).toEqual([])
    expect(useStore.getState().workspaceProjects[0].models.map((m) => m.id)).toEqual(['m1', 'm2', 'u1'])

    act(() => useStore.setState({ungroupedModels: [RECENT], workspaceProjects: [MAPLE]}))
    fireEvent.click(screen.getByRole('button', {name: 'Actions for recent.ifc'}))
    await armClickAway()
    fireEvent.click(screen.getByRole('menuitem', {name: 'Remove'}))
    expect(useStore.getState().ungroupedModels).toEqual([])
  })

  it('searches the names, showing matches open and the collapse buttons disabled', () => {
    useStore.setState({expandedProjectIds: []})
    renderDrawer()
    fireEvent.change(screen.getByRole('textbox', {name: 'Search sessions'}), {target: {value: 'WALL'}})
    expect(screen.getByTestId('SessionsDrawer-Model-m2')).toBeInTheDocument()
    expect(screen.queryByTestId('SessionsDrawer-Model-m1')).toBeNull()
    expect(screen.queryByRole('group', {name: 'Recents'})).toBeNull()
    expect(screen.getByTestId('SessionsDrawer-Project-p1-Toggle')).toBeDisabled()

    fireEvent.change(screen.getByRole('textbox', {name: 'Search sessions'}), {target: {value: 'nothing'}})
    expect(screen.getByText('No matches')).toBeInTheDocument()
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

  it('Escape closes it and gives focus back to the toggle', () => {
    renderDrawer()
    const field = screen.getByRole('textbox', {name: 'Search sessions'})
    act(() => field.focus())
    fireEvent.keyDown(field, {key: 'Escape'})
    expect(screen.queryByTestId('SessionsDrawer')).toBeNull()
    expect(document.getElementById(SESSIONS_TOGGLE_ID)).toHaveFocus()
  })

  it('the collapse button closes it', () => {
    renderDrawer()
    fireEvent.click(screen.getByRole('button', {name: 'Collapse sessions'}))
    expect(screen.queryByTestId('SessionsDrawer')).toBeNull()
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
