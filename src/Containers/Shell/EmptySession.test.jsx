import React from 'react'
import {act, fireEvent, render} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import {LANDING_OFF} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import {assistCurrentSession, submitTurn} from '../../Components/Bot/assistForward'
import {putEmptyAssistSession, resetEmptyAssistSessions} from '../../Components/Bot/assistEmptySessions'
import EmptySession from './EmptySession'


jest.mock('../../Components/Bot/assistForward', () => ({
  ...jest.requireActual('../../Components/Bot/assistForward'),
  submitTurn: jest.fn(),
}))
jest.mock('../../Auth0/Auth0Proxy', () => ({
  ...jest.requireActual('../../Auth0/Auth0Proxy'),
  useAuth0: () => ({isAuthenticated: false, isLoading: false, user: null}),
}))


const entryFor = (key) => ({
  key, scope: 's', projectId: null, heldPrompt: null, conversationId: `c-${key}`,
  joinRoute: null, joinGeneration: null, backdropRoute: null,
})
const KEY_A = 'bldrs.assist.empty|e-a'
const KEY_B = 'bldrs.assist.empty|e-b'
const show = (key) => act(() => assistCurrentSession.set({...assistCurrentSession.get(), key}))


describe('EmptySession', () => {
  beforeEach(() => {
    act(() => {
      useStore.setState({landingStage: LANDING_OFF})
      putEmptyAssistSession(entryFor(KEY_A))
      putEmptyAssistSession(entryFor(KEY_B))
    })
  })

  afterEach(() => {
    act(() => resetEmptyAssistSessions())
    submitTurn.mockClear()
  })

  it('gives each empty session its own prompt box, so a draft is never sent into another', () => {
    show(KEY_A)
    const {getByTestId} = render(<ShareMock><EmptySession/></ShareMock>)
    fireEvent.change(getByTestId('Landing-PromptInput'), {target: {value: 'draft for A'}})
    expect(getByTestId('Landing-PromptInput')).toHaveValue('draft for A')

    show(KEY_B)
    const input = getByTestId('Landing-PromptInput')
    expect(input).toHaveValue('')

    fireEvent.change(input, {target: {value: 'for B'}})
    fireEvent.keyDown(input, {key: 'Enter'})
    expect(submitTurn).toHaveBeenCalledTimes(1)
    expect(submitTurn).toHaveBeenCalledWith('for B')
  })
})
