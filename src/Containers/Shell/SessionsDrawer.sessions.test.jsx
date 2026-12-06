import React from 'react'
import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react'
import {navigateToModel} from '../../app/navigate'
import {
  assistCurrentSession,
  attachAssistSession,
  resetAssistForward,
} from '../../Components/Bot/assistForward'
import {openAssistLog} from '../../Components/Bot/assistLog'
import {assistSessionKey, newAssistSessionId} from '../../Components/Bot/assistSessionKey'
import {
  activeAssistSession,
  noteAssistSession,
  resetAssistSessionMemory,
} from '../../Components/Bot/assistSessions'
import {assistChat, resetAssistChat} from '../../Components/Bot/assistState'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import SessionsDrawer from './SessionsDrawer'
import SessionsToggle from './SessionsToggle'
import {TOUCH_TARGET} from './shellLayout'


/**
 * The Sessions drawer's "Sessions" group, the saved chats (design/new/
 * interface-shell.md "Follow-up E", #2494). The rest of the drawer is
 * SessionsDrawer.test.jsx's.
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
jest.mock('../../session/modelSession', () => {
  const host = {closeRemoved: jest.fn(() => false), close: jest.fn()}
  return {getModelSessionHost: () => host}
})


/* eslint-disable no-magic-numbers */
const ROUTE = '/share/v/gh/org/repo/main/box.ifc'
const BOX_ID = 'https://example.com/box.ifc'
const WALL_ID = 'https://example.com/wall.ifc'
const WALL_PATH = '/share/v/gh/org/repo/main/wall.ifc'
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


/** @return {HTMLElement} the Sessions group, once drawn */
async function sessionsGroup() {
  return await screen.findByRole('group', {name: 'Sessions'})
}


/**
 * @param {HTMLElement} group
 * @return {Array<Array<string>>} each row's [label, model name]
 */
function rowsOf(group) {
  return within(group).getAllByTestId('SessionsDrawer-Session').map((row) => [
    within(row).getByTestId('SessionsDrawer-RowLabel').textContent,
    within(row).getByTestId('SessionsDrawer-RowDetail').textContent,
  ])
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
    localStorage.clear()
    resetAssistSessionMemory()
    resetAssistForward()
    resetAssistChat()
    resizeTo(DESKTOP_WIDTH)
    useStore.setState({
      isSessionsDrawerOpen: true,
      sessionsQuery: '',
      isRecentsCollapsed: false,
      isSavedChatsCollapsed: false,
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
    useStore.setState(initial, true)
    resizeTo(initialWidth)
  })


  it('lists the saved chats at the top, newest first, each with its label and its model\'s name', async () => {
    seed(BOX_ID, 'Roof is steel', 1000, ROUTE)
    seed(WALL_ID, 'You: how thick?', 3000, WALL_PATH)
    seed(BOX_ID, 'Two doors', 2000, ROUTE)
    renderDrawer()
    const group = await sessionsGroup()
    expect(rowsOf(group)).toEqual([['You: how thick?', 'wall.ifc'], ['Two doors', 'box.ifc'], ['Roof is steel', 'box.ifc']])
    // Above the project groups, which stay.
    const list = screen.getByTestId('SessionsDrawer-List')
    const groups = within(list).getAllByRole('group').map((g) => g.getAttribute('aria-label'))
    expect(groups).toEqual(['Sessions', 'Maple Street'])
  })

  it('lists no Sessions group while there are no saved chats, nor an empty open chat', async () => {
    renderDrawer()
    await act(async () => {
      await attachAssistSession({modelRoute: BOX_ID, scope: SCOPE})
    })
    expect(screen.queryByRole('group', {name: 'Sessions'})).not.toBeInTheDocument()
  })

  it('marks the open chat current, labelled live from the chat as the chip is', async () => {
    const first = seed(BOX_ID, 'Roof is steel', 1000, ROUTE, true)
    seed(BOX_ID, 'Two doors', 2000, ROUTE)
    renderDrawer()
    await act(async () => {
      await attachAssistSession({modelRoute: BOX_ID, scope: SCOPE})
    })
    expect(assistCurrentSession.get().key).toBe(first)
    const group = await sessionsGroup()
    const current = within(group).getAllByTestId('SessionsDrawer-Session')
      .filter((row) => row.getAttribute('aria-current') === 'page')
    expect(current).toHaveLength(1)
    expect(within(current[0]).getByTestId('SessionsDrawer-RowLabel')).toHaveTextContent('Roof is steel')
    act(() => assistChat.update((chat) => ({...chat,
      messages: [{id: 'u', kind: 'user', text: 'q'}, {id: 'a', kind: 'assistant', text: 'A newer answer'}]})))
    expect(within(current[0]).getByTestId('SessionsDrawer-RowLabel')).toHaveTextContent('A newer answer')
  })

  it('searches the labels and the model names', async () => {
    seed(BOX_ID, 'Roof is steel', 1000, ROUTE)
    seed(WALL_ID, 'Plaster finish', 2000, WALL_PATH)
    renderDrawer()
    const group = await sessionsGroup()
    fireEvent.change(screen.getByTestId('SessionsDrawer-Search'), {target: {value: 'roof'}})
    expect(rowsOf(group)).toEqual([['Roof is steel', 'box.ifc']])
    fireEvent.change(screen.getByTestId('SessionsDrawer-Search'), {target: {value: 'WALL'}})
    expect(rowsOf(await sessionsGroup())).toEqual([['Plaster finish', 'wall.ifc']])
    fireEvent.change(screen.getByTestId('SessionsDrawer-Search'), {target: {value: 'nothing like it'}})
    expect(screen.queryByRole('group', {name: 'Sessions'})).not.toBeInTheDocument()
    expect(screen.getByText('No matches')).toBeInTheDocument()
  })

  it('deletes a saved chat from its row menu', async () => {
    const key = seed(WALL_ID, 'Plaster finish', 2000, WALL_PATH)
    seed(BOX_ID, 'Roof is steel', 1000, ROUTE)
    renderDrawer()
    const group = await sessionsGroup()
    fireEvent.click(within(group).getByRole('button', {name: 'Actions for Plaster finish'}))
    fireEvent.click(await screen.findByTestId('SessionsDrawer-SessionMenu-Delete'))
    await waitFor(() => expect(rowsOf(group)).toEqual([['Roof is steel', 'box.ifc']]))
    expect(localStorage.getItem(key)).toBeNull()
  })

  it('New session starts a chat on the model on screen and opens it with its input to be focused', async () => {
    renderDrawer()
    await act(async () => {
      await attachAssistSession({modelRoute: BOX_ID, scope: SCOPE})
    })
    const before = assistCurrentSession.get().key
    const focusRequests = useStore.getState().chatFocusRequest
    fireEvent.click(screen.getByRole('button', {name: 'New session'}))
    expect(assistCurrentSession.get().key).not.toBe(before)
    expect(activeAssistSession({scope: SCOPE, modelRoute: BOX_ID})).toBe(assistCurrentSession.get().key)
    expect(useStore.getState().isBotVisible).toBe(true)
    expect(useStore.getState().chatFocusRequest).not.toBe(focusRequests)
    // A desktop's drawer stays.
    expect(screen.getByTestId('SessionsDrawer')).toBeInTheDocument()
  })

  it('on a phone, New session closes the drawer', async () => {
    resizeTo(PHONE_WIDTH)
    renderDrawer()
    fireEvent.click(await screen.findByRole('button', {name: 'New session'}))
    expect(useStore.getState().isBotVisible).toBe(true)
    expect(screen.queryByTestId('SessionsDrawer')).not.toBeInTheDocument()
  })

  it('offers no New session with no model on screen', () => {
    useStore.setState({modelPath: null})
    renderDrawer()
    expect(screen.getByRole('button', {name: 'New session'})).toBeDisabled()
  })

  it('a chat about another model opens that model in-app and the chat, as its active chat', async () => {
    const key = seed(WALL_ID, 'Plaster finish', 2000, WALL_PATH)
    renderDrawer()
    fireEvent.click(within(await sessionsGroup()).getByTestId('SessionsDrawer-Session'))
    expect(navigateToModel).toHaveBeenCalledWith(WALL_PATH, expect.any(Function))
    expect(activeAssistSession({scope: SCOPE, modelRoute: WALL_ID})).toBe(key)
    expect(useStore.getState().isBotVisible).toBe(true)
  })

  it('a chat about this model is shown in the chat without opening anything', async () => {
    const key = seed(BOX_ID, 'Two doors', 2000, ROUTE)
    renderDrawer()
    await act(async () => {
      await attachAssistSession({modelRoute: BOX_ID, scope: SCOPE})
    })
    const rows = within(await sessionsGroup()).getAllByTestId('SessionsDrawer-Session')
    const twoDoors = rows.find((row) => row.textContent.includes('Two doors'))
    act(() => {
      fireEvent.click(twoDoors)
    })
    expect(navigateToModel).not.toHaveBeenCalled()
    expect(assistCurrentSession.get().key).toBe(key)
    expect(useStore.getState().isBotVisible).toBe(true)
  })

  it('says so when a chat\'s model can\'t be reopened from here (its route was never seen)', async () => {
    seed(WALL_ID, 'An old chat', 2000, null, true)
    renderDrawer()
    fireEvent.click(within(await sessionsGroup()).getByTestId('SessionsDrawer-Session'))
    expect(navigateToModel).not.toHaveBeenCalled()
    expect(useStore.getState().snackMessage).toEqual({text: 'Open wall.ifc to see this chat', autoDismiss: true})
    expect(useStore.getState().isBotVisible).toBe(false)
  })
})
