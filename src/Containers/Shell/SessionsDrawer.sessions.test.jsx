import React from 'react'
import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react'
import {navigateToModel} from '../../app/navigate'
import {
  assistCurrentSession,
  attachAssistSession,
  resetAssistForward,
  submitTurn,
} from '../../Components/Bot/assistForward'
import {assistEmptySessionList} from '../../Components/Bot/assistEmptySessions'
import {openAssistLog} from '../../Components/Bot/assistLog'
import {
  assistSessionKey,
  isEmptyAssistSessionKey,
  newAssistSessionId,
  parseAssistSessionKey,
} from '../../Components/Bot/assistSessionKey'
import {
  activeAssistSession,
  noteAssistSession,
  readAssistSessionRow,
  resetAssistSessionMemory,
} from '../../Components/Bot/assistSessions'
import {assistChat, resetAssistChat} from '../../Components/Bot/assistState'
import modelKeyOfPath from '../../routes/modelKeyOfPath'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import SessionsDrawer from './SessionsDrawer'
import SessionsToggle from './SessionsToggle'
import {TOUCH_TARGET} from './shellLayout'


/**
 * The Sessions drawer with chats (design/new/interface-shell.md "Follow-up
 * E" and "Follow-up F", #2494, #2497): sessions grouped by project, the open
 * one's models under it, New, Add model, moving and deleting. Its rows
 * without chats are SessionsDrawer.test.jsx's.
 */


jest.mock('../../app/navigate', () => {
  const actual = jest.requireActual('../../app/navigate')
  return {
    defaultModelPathname: actual.defaultModelPathname,
    navToDefault: jest.fn(),
    navigateToModel: jest.fn(),
  }
})
// Signed out and settled, so the chats are listed under the anonymous scope.
const mockAuth = {isAuthenticated: false, isLoading: false, user: null}
jest.mock('../../Auth0/Auth0Proxy', () => ({
  useAuth0: () => mockAuth,
}))
// In-app model navigation, on unless a test turns on the rollback.
let mockIsSpaModelNavOn = true
jest.mock('../../utils/spaModelNavMode', () => ({
  ...jest.requireActual('../../utils/spaModelNavMode'),
  isSpaModelNavOn: () => mockIsSpaModelNavOn,
}))
jest.mock('../../session/modelSession', () => {
  const host = {closeRemoved: jest.fn(() => false), close: jest.fn()}
  return {getModelSessionHost: () => host}
})


/* eslint-disable no-magic-numbers */
const ROUTE = '/share/v/gh/org/repo/main/box.ifc'
const BOX_ID = 'https://example.com/box.ifc'
const WALL_ID = 'https://example.com/wall.ifc'
const WALL_PATH = '/share/v/gh/org/repo/main/wall.ifc'
const HOME_PATH = '/share/v/p/index.ifc'
const MAPLE = {id: 'p1', name: 'Maple Street', models: [{id: 'm1', label: 'box.ifc', path: ROUTE}]}
const SCOPE = 'anonymous'
const DESKTOP_WIDTH = 1280
const PHONE_WIDTH = 390
const FAR = Date.now() + (24 * 3600 * 1000)


/**
 * @param {string} modelRoute
 * @param {string} summary
 * @param {number} updatedAt
 * @param {?string} path
 * @param {boolean} [isFirst] the model's first chat (the two-part key)
 * @return {string} the saved chat's key
 */
function seed(modelRoute, summary, updatedAt, path, isFirst = false) {
  const key = assistSessionKey({modelRoute, scope: SCOPE, sessionId: isFirst ? null : newAssistSessionId()})
  // Its log, as a chat leaves one: the page's first attach sweeps rows
  // whose log is missing.
  const log = openAssistLog(key)
  log.begin(`conversation-${summary}`)
  const seq = log.appendTurn({text: 'question'})
  log.settle(seq, 'answered')
  log.appendShown(seq, [{id: `u${seq}`, kind: 'user', text: 'question'}, {id: `a${seq}`, kind: 'assistant', text: summary}])
  noteAssistSession(key, {summary, updatedAt, expiresAt: FAR, ...(path ? {path} : {})})
  return key
}


/** @return {object} the render */
function renderDrawer() {
  return render(
    <ShareMock initialEntries={[`${ROUTE}?feature=shell2`]}>
      <SessionsDrawer/>
      <SessionsToggle size={TOUCH_TARGET}/>
    </ShareMock>,
  )
}


/** @param {number} width */
function resizeTo(width) {
  act(() => {
    window.innerWidth = width
    window.dispatchEvent(new Event('resize'))
  })
}


/**
 * @param {string} name a group's: a project's name, or Recents
 * @return {Array<Array<string>>} its session rows, each [label, model count's name]
 */
function rowsIn(name) {
  const group = screen.queryByRole('group', {name})
  if (!group) {
    return []
  }
  return within(group).queryAllByTestId('SessionsDrawer-Session').map((row) => [
    within(row).getByTestId('SessionsDrawer-RowLabel').textContent,
    countOf(row),
  ])
}


/**
 * A row's model count, as read: a session's is the button beside its row
 * that shows or hides its models (Follow-up W, #2547), named "Show 2 models
 * of <label>"; a model row's is inside its button, named "1 model".
 *
 * @param {HTMLElement} row the row's button
 * @return {string} "1 model", "2 models"
 */
function countOf(row) {
  const name = within(row.parentElement).getByTestId('SessionsDrawer-ModelCount').getAttribute('aria-label')
  return name.match(/\d+ models?/)[0]
}


/**
 * @param {string} label
 * @return {HTMLElement} the session row with this label
 */
function sessionNamed(label) {
  const rows = screen.getAllByTestId('SessionsDrawer-Session')
    .filter((row) => within(row).getByTestId('SessionsDrawer-RowLabel').textContent === label)
  expect(rows).toHaveLength(1)
  return rows[0]
}


/** @return {Array<string>} the open session's models' names, as listed under it */
function openSessionModels() {
  return screen.queryAllByTestId('SessionsDrawer-SessionModel')
    .map((row) => within(row).getByTestId('SessionsDrawer-RowLabel').textContent)
}


/**
 * @param {string} label the row's
 * @param {string} item the menu item's name
 */
async function chooseFromMenu(label, item) {
  fireEvent.click(screen.getByRole('button', {name: `Actions for ${label}`}))
  fireEvent.click(await screen.findByRole('menuitem', {name: item}))
}


/**
 * Move a session from its menu's Move to project fly-out (Follow-up W,
 * #2547): to a project by its name, or by "Remove from <project>" or "New
 * project".
 *
 * @param {string} label the row's
 * @param {string} item a project's name, or the fly-out's other items'
 */
async function moveFromMenu(label, item) {
  fireEvent.click(screen.getByRole('button', {name: `Actions for ${label}`}))
  fireEvent.click(await screen.findByRole('menuitem', {name: 'Move to project'}))
  const submenu = await screen.findByRole('menu', {name: 'Move to project'})
  const target = within(submenu).queryByRole('menuitemradio', {name: item}) ??
    within(submenu).getByRole('menuitem', {name: item})
  fireEvent.click(target)
}


/**
 * The app moves to a model: the address, the store's model, and the chat
 * attaching to it as the store listener and the panel do.
 *
 * @param {string} modelRoute
 * @param {string} path
 */
async function showModel(modelRoute, path) {
  await act(async () => {
    window.history.pushState({}, '', path)
    useStore.setState({modelPath: {downloadUrl: modelRoute}})
    await attachAssistSession({modelRoute, scope: SCOPE})
  })
}


describe('SessionsDrawer: saved chats', () => {
  let initial
  let initialWidth

  beforeAll(() => {
    initial = useStore.getState()
    initialWidth = window.innerWidth
  })

  beforeEach(() => {
    jest.clearAllMocks()
    mockIsSpaModelNavOn = true
    localStorage.clear()
    resetAssistSessionMemory()
    resetAssistForward()
    resetAssistChat()
    resizeTo(DESKTOP_WIDTH)
    useStore.setState({
      isSessionsDrawerOpen: true,
      sessionsQuery: '',
      isRecentsCollapsed: false,
      isOpenModelVisible: false,
      workspaceProjects: [MAPLE],
      ungroupedModels: [],
      expandedProjectIds: ['p1'],
      workspaceCapture: null,
      isOpenEnabled: true,
      isBotVisible: false,
      snackMessage: null,
      appPrefix: '/share',
      modelPath: {downloadUrl: BOX_ID},
    })
  })

  afterEach(() => {
    cleanup()
    window.history.pushState({}, '', '/')
    useStore.setState(initial, true)
    resizeTo(initialWidth)
  })


  it('lists sessions in the project of their first model, else in Recents, newest first, with model counts', async () => {
    seed(BOX_ID, 'Roof is steel', 1000, ROUTE)
    seed(WALL_ID, 'You: how thick?', 3000, WALL_PATH)
    seed(BOX_ID, 'Two doors', 2000, ROUTE)
    renderDrawer()
    // The model on screen's first chat, empty, is the open session: the
    // drawer attaches it, chat opened or not, and lists it named after its
    // model, in its model's row's place after the saved chats: it has never
    // changed, so opening it doesn't move it to the top (#2520).
    await waitFor(() => expect(rowsIn('Maple Street'))
      .toEqual([['Two doors', '1 model'], ['Roof is steel', '1 model'], ['box.ifc', '1 model']]))
    expect(rowsIn('Recents')).toEqual([['You: how thick?', '1 model']])
    // No "Sessions" group any more: projects and Recents group sessions.
    expect(screen.queryByRole('group', {name: 'Sessions'})).toBeNull()
  })

  it('lists the model on screen with no chat as the open session, named after it, its model and Add model under it', async () => {
    renderDrawer()
    await showModel(BOX_ID, ROUTE)
    expect(rowsIn('Maple Street')).toEqual([['box.ifc', '1 model']])
    const row = sessionNamed('box.ifc')
    expect(row).toHaveAttribute('aria-current', 'page')
    expect(row).not.toHaveAttribute('data-model-only')
    expect(row.firstElementChild).toHaveAttribute('data-testid', 'SessionsDrawer-RowLabel')
    expect(openSessionModels()).toEqual(['box.ifc'])
    expect(screen.getByTestId('SessionsDrawer-SessionModel')).toHaveAttribute('aria-current', 'page')
    expect(screen.getByTestId('SessionsDrawer-SessionModel').querySelector('svg')).not.toBeNull()
    expect(screen.getByTestId('SessionsDrawer-AddModel')).toHaveTextContent('Add model')
  })

  it('marks the open session current, labelled live from the chat as the chip is', async () => {
    const first = seed(BOX_ID, 'Roof is steel', 1000, ROUTE, true)
    seed(BOX_ID, 'Two doors', 2000, ROUTE)
    renderDrawer()
    await showModel(BOX_ID, ROUTE)
    expect(assistCurrentSession.get().key).toBe(first)
    const current = screen.getAllByTestId('SessionsDrawer-Session')
      .filter((row) => row.getAttribute('aria-current') === 'page')
    expect(current).toHaveLength(1)
    expect(within(current[0]).getByTestId('SessionsDrawer-RowLabel')).toHaveTextContent('Roof is steel')
    act(() => assistChat.update((chat) => ({...chat,
      messages: [{id: 'u', kind: 'user', text: 'q'}, {id: 'a', kind: 'assistant', text: 'A newer answer'}]})))
    expect(within(current[0]).getByTestId('SessionsDrawer-RowLabel')).toHaveTextContent('A newer answer')
    // Only the open one shows its models.
    expect(openSessionModels()).toEqual(['box.ifc'])
  })

  it('searches the labels and the model names', async () => {
    seed(BOX_ID, 'Roof is steel', 1000, ROUTE)
    seed(WALL_ID, 'Plaster finish', 2000, WALL_PATH)
    renderDrawer()
    await waitFor(() => expect(rowsIn('Recents')).toHaveLength(1))
    fireEvent.change(screen.getByTestId('SessionsDrawer-Search'), {target: {value: 'roof'}})
    expect(rowsIn('Maple Street')).toEqual([['Roof is steel', '1 model']])
    expect(rowsIn('Recents')).toEqual([])
    fireEvent.change(screen.getByTestId('SessionsDrawer-Search'), {target: {value: 'WALL'}})
    expect(rowsIn('Recents')).toEqual([['Plaster finish', '1 model']])
    fireEvent.change(screen.getByTestId('SessionsDrawer-Search'), {target: {value: 'nothing like it'}})
    expect(screen.getByText('No sessions match.')).toBeInTheDocument()
  })

  it('deletes a session from its row menu', async () => {
    const key = seed(WALL_ID, 'Plaster finish', 2000, WALL_PATH)
    seed(BOX_ID, 'Roof is steel', 1000, ROUTE)
    renderDrawer()
    await waitFor(() => expect(rowsIn('Recents')).toHaveLength(1))
    await chooseFromMenu('Plaster finish', 'Delete')
    await waitFor(() => expect(rowsIn('Recents')).toEqual([]))
    expect(rowsIn('Maple Street')).toEqual([['Roof is steel', '1 model'], ['box.ifc', '1 model']])
    expect(localStorage.getItem(key)).toBeNull()
  })

  it('moves a session to a project, and to Recents', async () => {
    seed(WALL_ID, 'Plaster finish', 2000, WALL_PATH)
    renderDrawer()
    await waitFor(() => expect(rowsIn('Recents')).toHaveLength(1))
    await moveFromMenu('Plaster finish', 'Maple Street')
    // Before box.ifc's open session, which has never changed and sits in
    // its model's row's place (#2520).
    await waitFor(() => expect(rowsIn('Maple Street')).toEqual([['Plaster finish', '1 model'], ['box.ifc', '1 model']]))
    expect(rowsIn('Recents')).toEqual([])
    await moveFromMenu('Plaster finish', 'Remove from Maple Street')
    await waitFor(() => expect(rowsIn('Recents')).toEqual([['Plaster finish', '1 model']]))
  })

  it('New and Search are the body\'s first rows; the header has only its title and Collapse', () => {
    renderDrawer()
    const drawer = screen.getByTestId('SessionsDrawer')
    const newRow = screen.getByRole('button', {name: 'New session'})
    expect(newRow).toHaveAttribute('data-testid', 'SessionsDrawer-New')
    expect(newRow).toHaveTextContent('New')
    const top = screen.getByTestId('SessionsDrawer-Top')
    expect(top.contains(newRow)).toBe(true)
    expect(top.contains(screen.getByTestId('SessionsDrawer-Search'))).toBe(true)
    // In the DOM: the header, then New, then Search, then the list.
    const order = [screen.getByRole('button', {name: 'Collapse sessions'}), newRow,
      screen.getByTestId('SessionsDrawer-Search'), screen.getByTestId('SessionsDrawer-List')]
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    expect(within(drawer).getAllByRole('button', {name: 'New session'})).toHaveLength(1)
  })

  it('New starts a session with no model: listed as New session, current, with none of the model on screen', async () => {
    renderDrawer()
    await showModel(BOX_ID, ROUTE)
    const before = assistCurrentSession.get().key
    const focusRequests = useStore.getState().chatFocusRequest
    fireEvent.click(screen.getByRole('button', {name: 'New session'}))
    const key = assistCurrentSession.get().key
    expect(key).not.toBe(before)
    expect(isEmptyAssistSessionKey(key)).toBe(true)
    // The model on screen is not its own: its pointer still names its chat.
    expect(activeAssistSession({scope: SCOPE, modelRoute: BOX_ID})).not.toBe(key)
    // In the open session's group (box.ifc's, in Maple Street), first.
    await waitFor(() => expect(rowsIn('Maple Street')).toEqual([['New session', '0 models'], ['box.ifc', '1 model']]))
    expect(sessionNamed('New session')).toHaveAttribute('aria-current', 'page')
    // The model behind the empty view is a model row again, not marked.
    expect(sessionNamed('box.ifc')).toHaveAttribute('data-model-only')
    expect(sessionNamed('box.ifc')).not.toHaveAttribute('aria-current')
    // No models under it, and Add model opens the Open dialog straight away.
    expect(openSessionModels()).toEqual([])
    fireEvent.click(screen.getByTestId('SessionsDrawer-AddModel'))
    expect(useStore.getState().isOpenModelVisible).toBe(true)
    // The chat isn't opened: the empty view's prompt box is where to type.
    expect(useStore.getState().isBotVisible).toBe(false)
    expect(useStore.getState().chatFocusRequest).toBe(focusRequests)
    expect(screen.getByTestId('SessionsDrawer')).toBeInTheDocument()
    // Nothing stored for it.
    expect(Object.keys(localStorage).some((k) => k.includes(encodeURIComponent(key)) || k.includes(key))).toBe(false)
  })

  it('a session with no model: Move to project and Delete, no Archive; with nothing held it is gone once left', async () => {
    const first = seed(BOX_ID, 'Roof is steel', 1000, ROUTE, true)
    renderDrawer()
    await showModel(BOX_ID, ROUTE)
    fireEvent.click(screen.getByRole('button', {name: 'New session'}))
    fireEvent.click(screen.getByRole('button', {name: 'Actions for New session'}))
    expect(await screen.findByRole('menuitem', {name: 'Move to project'})).toBeInTheDocument()
    expect(screen.getByRole('menuitem', {name: 'Delete'})).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', {name: 'Archive'})).toBeNull()
    // No Export GLB… either (Follow-up AJ, #2598): the row is current, but
    // the model still loaded behind it is the session left, not this one's.
    expect(screen.queryByRole('menuitem', {name: 'Export GLB…'})).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', {name: 'Move to project'}))
    fireEvent.click(within(await screen.findByRole('menu', {name: 'Move to project'}))
      .getByRole('menuitem', {name: 'Remove from Maple Street'}))
    await waitFor(() => expect(rowsIn('Recents')).toEqual([['New session', '0 models']]))
    // Left for another session, with nothing said: no row, no entry.
    fireEvent.click(sessionNamed('Roof is steel'))
    await waitFor(() => expect(assistCurrentSession.get().key).toBe(first))
    expect(rowsIn('Recents')).toEqual([])
    expect(assistEmptySessionList.get()).toEqual([])
  })

  it('a message held in it keeps its row, labelled with it, once left', async () => {
    seed(BOX_ID, 'Roof is steel', 1000, ROUTE, true)
    renderDrawer()
    await showModel(BOX_ID, ROUTE)
    fireEvent.click(screen.getByRole('button', {name: 'New session'}))
    await act(() => submitTurn('which walls are load bearing?'))
    await waitFor(() => expect(sessionNamed('You: which walls are load bearing?')).toHaveAttribute('aria-current', 'page'))
    fireEvent.click(sessionNamed('Roof is steel'))
    await waitFor(() => expect(sessionNamed('Roof is steel')).toHaveAttribute('aria-current', 'page'))
    expect(sessionNamed('You: which walls are load bearing?')).not.toHaveAttribute('aria-current')
    // Back to it: shown again, holding it.
    fireEvent.click(sessionNamed('You: which walls are load bearing?'))
    await waitFor(() => expect(isEmptyAssistSessionKey(assistCurrentSession.get().key)).toBe(true))
    expect(assistChat.get().messages[0]).toMatchObject({kind: 'user', text: 'which walls are load bearing?'})
  })

  it('a project\'s menu: New session first, a session with no model listed in that project', async () => {
    const oak = {id: 'p2', name: 'Oak Lane', models: []}
    useStore.setState({workspaceProjects: [MAPLE, oak], expandedProjectIds: ['p1']})
    renderDrawer()
    await showModel(BOX_ID, ROUTE)
    fireEvent.click(screen.getByRole('button', {name: 'More for Oak Lane'}))
    const items = within(await screen.findByRole('menu', {name: 'More for Oak Lane'})).getAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual(['New session', 'Show', 'Delete project'])
    fireEvent.click(items[0])
    expect(isEmptyAssistSessionKey(assistCurrentSession.get().key)).toBe(true)
    expect(assistEmptySessionList.get()[0].projectId).toBe('p2')
    // Expanded, so its row shows.
    await waitFor(() => expect(rowsIn('Oak Lane')).toEqual([['New session', '0 models']]))
    expect(sessionNamed('New session')).toHaveAttribute('aria-current', 'page')
    expect(rowsIn('Maple Street')).toEqual([['box.ifc', '1 model']])
  })

  it('a model\'s menu: New session first; the model on screen starts a new session holding it', async () => {
    const first = seed(BOX_ID, 'Roof is steel', 1000, ROUTE, true)
    renderDrawer()
    await showModel(BOX_ID, ROUTE)
    // With its saved chat deleted, the model on screen's never-stored
    // session stands in its row's place: the row a user sees as the model.
    await chooseFromMenu('Roof is steel', 'Delete')
    await waitFor(() => expect(rowsIn('Maple Street')).toEqual([['box.ifc', '1 model']]))
    fireEvent.click(screen.getByRole('button', {name: 'Actions for box.ifc'}))
    const items = (await screen.findAllByRole('menuitem')).map((item) => item.textContent)
    // Export GLB… on the model on screen's row (Follow-up AJ, #2598); a
    // hosted model, so no Save to GitHub…, which is a local file's.
    expect(items).toEqual(['New session', 'Export GLB…', 'Move to project', 'Archive', 'Delete'])
    fireEvent.click(screen.getByRole('menuitem', {name: 'New session'}))
    const key = assistCurrentSession.get().key
    expect(key).not.toBe(first)
    expect(parseAssistSessionKey(key)).toMatchObject({modelRoute: BOX_ID})
    expect(readAssistSessionRow(key)).toMatchObject({summary: null})
    expect(navigateToModel).not.toHaveBeenCalled()
    await waitFor(() => expect(rowsIn('Maple Street')).toEqual([['box.ifc', '1 model']]))
    expect(sessionNamed('box.ifc')).toHaveAttribute('aria-current', 'page')
  })

  it('a model row\'s New session for a model not on screen opens it in-app, the session placed where the row is', async () => {
    useStore.setState({ungroupedModels: [{id: 'm2', label: 'wall.ifc', path: WALL_PATH}]})
    renderDrawer()
    await showModel(BOX_ID, ROUTE)
    await chooseFromMenu('wall.ifc', 'New session')
    expect(navigateToModel).toHaveBeenCalledWith(WALL_PATH, expect.any(Function))
    expect(assistEmptySessionList.get()).toMatchObject([{projectId: null, joinRoute: modelKeyOfPath(WALL_PATH)}])
    expect(useStore.getState().isBotVisible).toBe(true)
  })

  it('New lands with the session it was started from while a search hides that one', async () => {
    const oak = {id: 'p2', name: 'Oak Lane', models: []}
    useStore.setState({workspaceProjects: [MAPLE, oak], expandedProjectIds: ['p1', 'p2']})
    const first = seed(BOX_ID, 'Roof is steel', 1000, ROUTE, true)
    renderDrawer()
    await showModel(BOX_ID, ROUTE)
    // Moved out of Maple Street, where its model is filed.
    await moveFromMenu('Roof is steel', 'Oak Lane')
    await waitFor(() => expect(rowsIn('Oak Lane')).toEqual([['Roof is steel', '1 model']]))
    fireEvent.change(screen.getByTestId('SessionsDrawer-Search'), {target: {value: 'nothing like it'}})
    await waitFor(() => expect(screen.queryAllByTestId('SessionsDrawer-Session')).toHaveLength(0))
    fireEvent.click(screen.getByRole('button', {name: 'New session'}))
    const created = assistCurrentSession.get().key
    expect(created).not.toBe(first)
    expect(assistEmptySessionList.get()[0].projectId).toBe('p2')
    fireEvent.change(screen.getByTestId('SessionsDrawer-Search'), {target: {value: ''}})
    await waitFor(() => expect(rowsIn('Oak Lane')).toEqual([['New session', '0 models'], ['Roof is steel', '1 model']]))
  })

  it('on a phone, New closes the drawer and opens nothing over the empty view', async () => {
    resizeTo(PHONE_WIDTH)
    renderDrawer()
    fireEvent.click(await screen.findByRole('button', {name: 'New session'}))
    expect(useStore.getState().isBotVisible).toBe(false)
    expect(screen.queryByTestId('SessionsDrawer')).not.toBeInTheDocument()
  })

  describe('an open chat would cover the empty view, so it is closed', () => {
    it('New closes it', async () => {
      renderDrawer()
      await showModel(BOX_ID, ROUTE)
      useStore.setState({isBotVisible: true})
      fireEvent.click(screen.getByRole('button', {name: 'New session'}))
      expect(isEmptyAssistSessionKey(assistCurrentSession.get().key)).toBe(true)
      expect(useStore.getState().isBotVisible).toBe(false)
    })

    it('a project\'s New session closes it', async () => {
      const oak = {id: 'p2', name: 'Oak Lane', models: []}
      useStore.setState({workspaceProjects: [MAPLE, oak], expandedProjectIds: ['p1']})
      renderDrawer()
      await showModel(BOX_ID, ROUTE)
      useStore.setState({isBotVisible: true})
      fireEvent.click(screen.getByRole('button', {name: 'More for Oak Lane'}))
      fireEvent.click((await screen.findAllByRole('menuitem', {name: 'New session'}))[0])
      expect(isEmptyAssistSessionKey(assistCurrentSession.get().key)).toBe(true)
      expect(useStore.getState().isBotVisible).toBe(false)
    })

    it('a model row\'s New session leaves it open', async () => {
      useStore.setState({ungroupedModels: [{id: 'm2', label: 'wall.ifc', path: WALL_PATH}]})
      renderDrawer()
      await showModel(BOX_ID, ROUTE)
      useStore.setState({isBotVisible: true})
      await chooseFromMenu('wall.ifc', 'New session')
      expect(useStore.getState().isBotVisible).toBe(true)
    })

    it('showing a held empty session again closes it', async () => {
      seed(BOX_ID, 'Roof is steel', 1000, ROUTE, true)
      renderDrawer()
      await showModel(BOX_ID, ROUTE)
      fireEvent.click(screen.getByRole('button', {name: 'New session'}))
      await act(() => submitTurn('which walls are load bearing?'))
      await waitFor(() => expect(sessionNamed('You: which walls are load bearing?')).toHaveAttribute('aria-current', 'page'))
      fireEvent.click(sessionNamed('Roof is steel'))
      await waitFor(() => expect(sessionNamed('Roof is steel')).toHaveAttribute('aria-current', 'page'))
      useStore.setState({isBotVisible: true})
      fireEvent.click(sessionNamed('You: which walls are load bearing?'))
      await waitFor(() => expect(isEmptyAssistSessionKey(assistCurrentSession.get().key)).toBe(true))
      expect(useStore.getState().isBotVisible).toBe(false)
    })
  })

  it('offers New with no model on screen: it needs none', () => {
    useStore.setState({modelPath: null})
    renderDrawer()
    expect(screen.getByRole('button', {name: 'New session'})).toBeEnabled()
  })

  describe('with in-app model navigation off (the disableSpaModelNav rollback)', () => {
    // Every open is a page load there, and a session with no model lives
    // only in page memory, so none is ever started: New is a chat on the
    // model on screen, as before Follow-up Z.
    beforeEach(() => {
      mockIsSpaModelNavOn = false
    })

    it('New starts an empty chat on the model on screen, opened, never a session with no model', async () => {
      const first = seed(BOX_ID, 'Roof is steel', 1000, ROUTE, true)
      renderDrawer()
      await showModel(BOX_ID, ROUTE)
      fireEvent.click(screen.getByRole('button', {name: 'New session'}))
      const key = assistCurrentSession.get().key
      expect(key).not.toBe(first)
      expect(isEmptyAssistSessionKey(key)).toBe(false)
      expect(parseAssistSessionKey(key)).toMatchObject({modelRoute: BOX_ID})
      expect(readAssistSessionRow(key)).toMatchObject({summary: null})
      expect(assistEmptySessionList.get()).toEqual([])
      expect(useStore.getState().isBotVisible).toBe(true)
    })

    it('New needs a model on screen', () => {
      useStore.setState({modelPath: null})
      renderDrawer()
      expect(screen.getByRole('button', {name: 'New session'})).toBeDisabled()
    })

    it('a project\'s New session is a chat on the model on screen, listed in that project', async () => {
      const oak = {id: 'p2', name: 'Oak Lane', models: []}
      useStore.setState({workspaceProjects: [MAPLE, oak], expandedProjectIds: ['p1']})
      renderDrawer()
      await showModel(BOX_ID, ROUTE)
      fireEvent.click(screen.getByRole('button', {name: 'More for Oak Lane'}))
      fireEvent.click(within(await screen.findByRole('menu', {name: 'More for Oak Lane'}))
        .getByRole('menuitem', {name: 'New session'}))
      const key = assistCurrentSession.get().key
      expect(parseAssistSessionKey(key)).toMatchObject({modelRoute: BOX_ID})
      expect(readAssistSessionRow(key)).toMatchObject({projectId: 'p2'})
      expect(assistEmptySessionList.get()).toEqual([])
      await waitFor(() => expect(rowsIn('Oak Lane')).toEqual([['box.ifc', '1 model']]))
    })

    it('a model row\'s New session is offered only for the model on screen, and opens nothing', async () => {
      useStore.setState({ungroupedModels: [{id: 'm2', label: 'wall.ifc', path: WALL_PATH}]})
      renderDrawer()
      await showModel(BOX_ID, ROUTE)
      fireEvent.click(screen.getByRole('button', {name: 'Actions for wall.ifc'}))
      expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent))
        .toEqual(['Move to project', 'Archive', 'Delete'])
      fireEvent.keyDown(screen.getByRole('menu'), {key: 'Escape'})
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
      await chooseFromMenu('box.ifc', 'New session')
      const key = assistCurrentSession.get().key
      expect(parseAssistSessionKey(key)).toMatchObject({modelRoute: BOX_ID})
      expect(assistEmptySessionList.get()).toEqual([])
      expect(navigateToModel).not.toHaveBeenCalled()
    })
  })

  it('Add model joins the next opened model to the open session: same chat, both models under it', async () => {
    useStore.setState({workspaceCapture: {projectId: 'p1', armedPathname: ROUTE, armedAtMs: Date.now()}})
    const key = seed(BOX_ID, 'Roof is steel', 1000, ROUTE, true)
    renderDrawer()
    await showModel(BOX_ID, ROUTE)
    fireEvent.click(screen.getByTestId('SessionsDrawer-AddModel'))
    expect(useStore.getState().isOpenModelVisible).toBe(true)
    // Not filed into a project as well.
    expect(useStore.getState().workspaceCapture).toBeNull()
    await showModel(WALL_ID, WALL_PATH)
    expect(assistCurrentSession.get().key).toBe(key)
    expect(rowsIn('Maple Street')).toEqual([['Roof is steel', '2 models']])
    expect(openSessionModels()).toEqual(['box.ifc', 'wall.ifc'])
    const marked = screen.getAllByTestId('SessionsDrawer-SessionModel')
      .map((row) => row.getAttribute('aria-current'))
    expect(marked).toEqual([null, 'page'])
    // Follow-up I (#2506): both subdued, a part of the session (light,
    // italic, the secondary colour); the one on screen only a mark, the
    // other a button that shows it.
    const [other, onScreen] = screen.getAllByTestId('SessionsDrawer-SessionModel')
    for (const row of [other, onScreen]) {
      const label = within(row).getByTestId('SessionsDrawer-RowLabel')
      expect(getComputedStyle(label).fontStyle).toBe('italic')
      expect(getComputedStyle(label).fontWeight).toBe('300')
      expect(getComputedStyle(row).color).toBe(getComputedStyle(screen.getByTestId('SessionsDrawer-AddModel')).color)
    }
    expect(other.tagName).toBe('BUTTON')
    expect(onScreen.tagName).not.toBe('BUTTON')

    // The first model, clicked: opened in-app, with this session kept on it.
    fireEvent.click(screen.getAllByTestId('SessionsDrawer-SessionModel')[0])
    expect(navigateToModel).toHaveBeenCalledWith(ROUTE, expect.any(Function))
    await showModel(BOX_ID, ROUTE)
    expect(assistCurrentSession.get().key).toBe(key)
  })

  it('on a phone, Add model closes the drawer before the Open dialog opens', async () => {
    resizeTo(PHONE_WIDTH)
    renderDrawer()
    await showModel(BOX_ID, ROUTE)
    fireEvent.click(screen.getByTestId('SessionsDrawer-AddModel'))
    expect(screen.queryByTestId('SessionsDrawer')).toBeNull()
    expect(useStore.getState().isOpenModelVisible).toBe(true)
  })

  it('offers no Add model where the Open dialog isn\'t mounted (isOpenEnabled off)', async () => {
    useStore.setState({isOpenEnabled: false})
    renderDrawer()
    await showModel(BOX_ID, ROUTE)
    expect(screen.queryByTestId('SessionsDrawer-AddModel')).toBeNull()
  })

  it('a session about another model opens that model in-app and the chat, as its active chat', async () => {
    const key = seed(WALL_ID, 'Plaster finish', 2000, WALL_PATH)
    renderDrawer()
    await waitFor(() => expect(rowsIn('Recents')).toHaveLength(1))
    fireEvent.click(sessionNamed('Plaster finish'))
    expect(navigateToModel).toHaveBeenCalledWith(WALL_PATH, expect.any(Function))
    expect(activeAssistSession({scope: SCOPE, modelRoute: WALL_ID})).toBe(key)
    expect(useStore.getState().isBotVisible).toBe(true)
  })

  it('a session about this model is shown in the chat without opening anything', async () => {
    const key = seed(BOX_ID, 'Two doors', 2000, ROUTE)
    renderDrawer()
    await showModel(BOX_ID, ROUTE)
    act(() => {
      fireEvent.click(sessionNamed('Two doors'))
    })
    expect(navigateToModel).not.toHaveBeenCalled()
    expect(assistCurrentSession.get().key).toBe(key)
    expect(useStore.getState().isBotVisible).toBe(true)
  })

  it('says so when a session\'s model can\'t be reopened from here (its route was never seen)', async () => {
    seed(WALL_ID, 'An old chat', 2000, null, true)
    renderDrawer()
    await waitFor(() => expect(rowsIn('Recents')).toHaveLength(1))
    fireEvent.click(sessionNamed('An old chat'))
    expect(navigateToModel).not.toHaveBeenCalled()
    expect(useStore.getState().snackMessage).toEqual({text: 'Open wall.ifc to see this chat', autoDismiss: true})
    expect(useStore.getState().isBotVisible).toBe(false)
  })

  it('opens a session\'s model with no recorded route from the workspace entry that opens it, and keeps that route', async () => {
    // A chat adopted from before sessions recorded a route (the owner's
    // "Open index.ifc to see this chat"): its model is in Recents.
    const home = modelKeyOfPath(HOME_PATH)
    const key = seed(home, 'An old chat', 2000, null, true)
    useStore.setState({ungroupedModels: [{id: 'r1', label: 'index.ifc', path: HOME_PATH}]})
    renderDrawer()
    // One row: the session, its model's own row folded into it.
    await waitFor(() => expect(rowsIn('Recents')).toEqual([['An old chat', '1 model']]))
    fireEvent.click(sessionNamed('An old chat'))
    expect(navigateToModel).toHaveBeenCalledWith(HOME_PATH, expect.any(Function))
    expect(useStore.getState().snackMessage).toBeNull()
    expect(activeAssistSession({scope: SCOPE, modelRoute: home})).toBe(key)
    expect(readAssistSessionRow(key).models).toEqual([{modelRoute: home, path: HOME_PATH}])
  })

  it('attaches the model on screen\'s session when it opens, so it is the open session with Add model, chat opened or not', async () => {
    renderDrawer()
    await waitFor(() => expect(assistCurrentSession.get()).toMatchObject({modelRoute: BOX_ID, scope: SCOPE}))
    expect(sessionNamed('box.ifc')).toHaveAttribute('aria-current', 'page')
    expect(screen.getByTestId('SessionsDrawer-AddModel')).toBeInTheDocument()
  })

  // Follow-up W (#2547): the model count opens and closes a session's model list.
  it('the open session\'s count hides and shows its models and Add model, without opening anything', async () => {
    seed(BOX_ID, 'Roof is steel', 1000, ROUTE, true)
    renderDrawer()
    await showModel(BOX_ID, ROUTE)
    const count = screen.getByRole('button', {name: 'Hide 1 model of Roof is steel'})
    expect(count).toHaveAttribute('aria-expanded', 'true')
    expect(document.getElementById(count.getAttribute('aria-controls'))).toBe(screen.getByTestId('SessionsDrawer-SessionModels'))
    expect(openSessionModels()).toEqual(['box.ifc'])
    fireEvent.click(count)
    expect(openSessionModels()).toEqual([])
    expect(screen.queryByTestId('SessionsDrawer-AddModel')).toBeNull()
    expect(count).toHaveAttribute('aria-expanded', 'false')
    expect(count).toHaveAccessibleName('Show 1 model of Roof is steel')
    // The click opened nothing: no chat, no model.
    expect(useStore.getState().isBotVisible).toBe(false)
    expect(navigateToModel).not.toHaveBeenCalled()
    fireEvent.click(count)
    expect(openSessionModels()).toEqual(['box.ifc'])
    expect(screen.getByTestId('SessionsDrawer-AddModel')).toBeInTheDocument()
  })

  it('another session\'s count shows its models; a click on one shows that session on it', async () => {
    const key = seed(WALL_ID, 'Plaster finish', 2000, WALL_PATH)
    renderDrawer()
    await showModel(BOX_ID, ROUTE)
    expect(openSessionModels()).toEqual(['box.ifc'])
    fireEvent.click(screen.getByRole('button', {name: 'Show 1 model of Plaster finish'}))
    expect(openSessionModels()).toEqual(['box.ifc', 'wall.ifc'])
    // Add model stays the open session's only.
    expect(screen.getAllByTestId('SessionsDrawer-AddModel')).toHaveLength(1)
    const wall = screen.getAllByTestId('SessionsDrawer-SessionModel')[1]
    expect(wall.tagName).toBe('BUTTON')
    fireEvent.click(wall)
    expect(navigateToModel).toHaveBeenCalledWith(WALL_PATH, expect.any(Function))
    await showModel(WALL_ID, WALL_PATH)
    expect(assistCurrentSession.get().key).toBe(key)
  })

  it('Move to project > New project on a session makes the project and moves the session into it', async () => {
    const key = seed(WALL_ID, 'Plaster finish', 2000, WALL_PATH)
    renderDrawer()
    await waitFor(() => expect(rowsIn('Recents')).toHaveLength(1))
    await moveFromMenu('Plaster finish', 'New project')
    fireEvent.change(screen.getByTestId('projects-new-name'), {target: {value: 'Oak Lane'}})
    fireEvent.click(screen.getByTestId('projects-new-create'))
    const oak = useStore.getState().workspaceProjects.find((project) => project.name === 'Oak Lane')
    expect(readAssistSessionRow(key).projectId).toBe(oak.id)
    await waitFor(() => expect(rowsIn('Oak Lane')).toEqual([['Plaster finish', '1 model']]))
    expect(rowsIn('Recents')).toEqual([])
  })

  it('archives the open session: hidden, the model and chat stay; listed by Show > Archived and by a search', async () => {
    const key = seed(BOX_ID, 'Roof is steel', 1000, ROUTE, true)
    renderDrawer()
    await showModel(BOX_ID, ROUTE)
    await chooseFromMenu('Roof is steel', 'Archive')
    await waitFor(() => expect(rowsIn('Maple Street')).toEqual([]))
    expect(readAssistSessionRow(key).archived).toBe(true)
    // Still the session on screen; nothing opened or closed.
    expect(assistCurrentSession.get().key).toBe(key)
    expect(navigateToModel).not.toHaveBeenCalled()
    expect(within(screen.getByRole('group', {name: 'Maple Street'})).getByText('Only archived sessions.'))
      .toBeInTheDocument()

    // A search finds it whatever the toggle says, marked.
    fireEvent.change(screen.getByTestId('SessionsDrawer-Search'), {target: {value: 'roof'}})
    expect(rowsIn('Maple Street')).toEqual([['Roof is steel', '1 model']])
    expect(sessionNamed('Roof is steel')).toHaveAttribute('data-archived', 'true')
    fireEvent.change(screen.getByTestId('SessionsDrawer-Search'), {target: {value: ''}})

    fireEvent.click(screen.getByRole('button', {name: 'More for Maple Street'}))
    fireEvent.click(await screen.findByRole('menuitem', {name: 'Show'}))
    fireEvent.click(await screen.findByRole('menuitemcheckbox', {name: 'Archived'}))
    expect(rowsIn('Maple Street')).toEqual([['Roof is steel', '1 model']])
    expect(within(sessionNamed('Roof is steel')).getByTestId('SessionsDrawer-ArchivedHint')).toBeInTheDocument()

    await chooseFromMenu('Roof is steel', 'Unarchive')
    await waitFor(() => expect(sessionNamed('Roof is steel')).not.toHaveAttribute('data-archived'))
    expect(readAssistSessionRow(key).archived).toBeUndefined()
  })

  // One answer for a row's archived state, whichever record shows it
  // (interface-shell.md "Follow-up W", #2547): a model row and the
  // never-stored session that takes its place read the workspace entry; a
  // stored session its own row.
  describe('an archived row stays archived whichever record shows it', () => {
    const archivedBox = () => useStore.getState().workspaceProjects[0].models[0].archived

    /** Maple Street's Show > Archived on. */
    async function showArchivedInMaple() {
      fireEvent.click(screen.getByRole('button', {name: 'More for Maple Street'}))
      fireEvent.click(await screen.findByRole('menuitem', {name: 'Show'}))
      fireEvent.click(await screen.findByRole('menuitemcheckbox', {name: 'Archived'}))
    }

    /**
     * The app on another model, wall.ifc: its address too, so the drawer,
     * mounted again, reads it as the model on screen.
     */
    async function switchToWall() {
      cleanup()
      await showModel(WALL_ID, WALL_PATH)
      render(
        <ShareMock initialEntries={[`${WALL_PATH}?feature=shell2`]}>
          <SessionsDrawer/>
        </ShareMock>,
      )
    }

    it('an archived model opened again: its session is archived, and Unarchive and Archive write its entry', async () => {
      useStore.setState({workspaceProjects: [{...MAPLE, models: [{...MAPLE.models[0], archived: true}]}]})
      renderDrawer()
      await showModel(BOX_ID, ROUTE)
      const key = assistCurrentSession.get().key
      // Hidden, as the model row it stands in for was.
      await waitFor(() => expect(rowsIn('Maple Street')).toEqual([]))
      expect(within(screen.getByRole('group', {name: 'Maple Street'})).getByText('Only archived sessions.'))
        .toBeInTheDocument()
      fireEvent.change(screen.getByTestId('SessionsDrawer-Search'), {target: {value: 'box'}})
      expect(sessionNamed('box.ifc')).toHaveAttribute('data-archived', 'true')
      expect(sessionNamed('box.ifc')).toHaveAttribute('aria-current', 'page')
      await chooseFromMenu('box.ifc', 'Unarchive')
      await waitFor(() => expect(sessionNamed('box.ifc')).not.toHaveAttribute('data-archived'))
      expect(archivedBox()).toBeUndefined()
      // Written where it is read: no chat stored for it.
      expect(readAssistSessionRow(key)).toBeNull()
      await chooseFromMenu('box.ifc', 'Archive')
      await waitFor(() => expect(sessionNamed('box.ifc')).toHaveAttribute('data-archived', 'true'))
      expect(archivedBox()).toBe(true)
      expect(readAssistSessionRow(key)).toBeNull()
    })

    it('an archived model\'s session, once stored, stays archived; Unarchive clears it and its model', async () => {
      useStore.setState({workspaceProjects: [{...MAPLE, models: [{...MAPLE.models[0], archived: true}]}]})
      renderDrawer()
      await showModel(BOX_ID, ROUTE)
      const key = assistCurrentSession.get().key
      await showArchivedInMaple()
      // A move stores it, as a first message does.
      await moveFromMenu('box.ifc', 'Remove from Maple Street')
      await waitFor(() => expect(readAssistSessionRow(key)).toMatchObject({projectId: null, archived: true}))
      await waitFor(() => expect(within(screen.getByRole('group', {name: 'Recents'}))
        .getByText('Only archived sessions.')).toBeInTheDocument())
      fireEvent.change(screen.getByTestId('SessionsDrawer-Search'), {target: {value: 'box'}})
      expect(rowsIn('Recents')).toEqual([['box.ifc', '1 model']])
      await chooseFromMenu('box.ifc', 'Unarchive')
      await waitFor(() => expect(readAssistSessionRow(key).archived).toBeUndefined())
      // Its model's entry too: else, the empty chat left behind, the model's
      // own row would come back archived.
      expect(archivedBox()).toBeUndefined()
      await switchToWall()
      await waitFor(() => expect(rowsIn('Maple Street')).toEqual([['box.ifc', '1 model']]))
      expect(sessionNamed('box.ifc')).not.toHaveAttribute('data-archived')
    })

    it('an empty session archived, then left: still listed, archived, by Show > Archived and a search', async () => {
      renderDrawer()
      await showModel(BOX_ID, ROUTE)
      // An empty chat on the model: its New session (Follow-up Z).
      await chooseFromMenu('box.ifc', 'New session')
      const key = assistCurrentSession.get().key
      await chooseFromMenu('box.ifc', 'Archive')
      await waitFor(() => expect(readAssistSessionRow(key)).toMatchObject({summary: null, archived: true}))
      await switchToWall()
      // Not its model's row back, unarchived: the archived session, hidden.
      await waitFor(() => expect(within(screen.getByRole('group', {name: 'Maple Street'}))
        .getByText('Only archived sessions.')).toBeInTheDocument())
      expect(rowsIn('Maple Street')).toEqual([])
      fireEvent.change(screen.getByTestId('SessionsDrawer-Search'), {target: {value: 'box'}})
      expect(sessionNamed('box.ifc')).toHaveAttribute('data-archived', 'true')
      fireEvent.change(screen.getByTestId('SessionsDrawer-Search'), {target: {value: ''}})
      await showArchivedInMaple()
      expect(rowsIn('Maple Street')).toEqual([['box.ifc', '1 model']])
      // Unarchived, an empty chat not on screen is no session: its model's
      // row is listed in its place, not archived.
      await chooseFromMenu('box.ifc', 'Unarchive')
      await waitFor(() => expect(readAssistSessionRow(key).archived).toBeUndefined())
      expect(sessionNamed('box.ifc')).not.toHaveAttribute('data-archived')
      expect(sessionNamed('box.ifc')).toHaveAttribute('data-model-only')
    })

    it('Delete on an archived empty session removes it and its model', async () => {
      renderDrawer()
      await showModel(BOX_ID, ROUTE)
      // An empty chat on the model: its New session (Follow-up Z).
      await chooseFromMenu('box.ifc', 'New session')
      const key = assistCurrentSession.get().key
      await chooseFromMenu('box.ifc', 'Archive')
      await switchToWall()
      fireEvent.change(screen.getByTestId('SessionsDrawer-Search'), {target: {value: 'box'}})
      await chooseFromMenu('box.ifc', 'Delete')
      await waitFor(() => expect(readAssistSessionRow(key)).toBeNull())
      expect(useStore.getState().workspaceProjects[0].models).toEqual([])
      expect(screen.getByText('No sessions match.')).toBeInTheDocument()
    })
  })
})
