import React from 'react'
import {act, render, screen} from '@testing-library/react'
import useStore from '../../store/useStore'
import {ThemeCtx} from '../../theme/Theme.fixture'
import {registerSelectionFunnel} from '../../tools/selectionFunnel'
import {loadFixture, makeStoreFunnel} from '../../tools/tools.fixture'
import modelIdentity from '../../routes/modelIdentity'
import MentionText from './MentionText'
import RefChip, {RefChipModelContext} from './RefChip'


jest.mock('../../viewer/ShareViewer', () => ({}))
jest.mock('postprocessing', () => ({BlendFunction: {SCREEN: 1}}))


describe('Components/Bot/RefChip', () => {
  let unregister

  beforeEach(async () => {
    await loadFixture()
    unregister = registerSelectionFunnel(makeStoreFunnel())
  })

  afterEach(() => {
    unregister()
  })

  // CadView stores the model and tree before the isolator has taken the model
  // (scene-graph name paths wait on it) and raises isModelReady after. A chip
  // rendered in that window must enable once it flips, not stay disabled.
  it('is disabled while the model is not ready, and enables when it becomes ready', () => {
    useStore.setState({isModelReady: false})
    render(<RefChip refText='e102'>Window 1</RefChip>, {wrapper: ThemeCtx})
    expect(screen.getByTestId('BotChat-RefChip-Disabled')).toBeInTheDocument()
    act(() => {
      useStore.setState({isModelReady: true})
    })
    expect(screen.getByTestId('BotChat-RefChip')).toHaveAttribute('href', expect.stringContaining('#sel:e102'))
  })

  // A session of several models (interface-shell.md "Follow-up F"): a reply
  // about another of its models keeps its chips, but they never select by a
  // ref that names an element of that model in the one on screen.
  it('is disabled with a reason when its reply was about another model, and enabled for this one', () => {
    useStore.setState({isModelReady: true})
    const here = modelIdentity(useStore.getState().modelPath)
    const {unmount} = render(
      <RefChipModelContext.Provider value='https://bldrs.ai/another.ifc'>
        <RefChip refText='e102'>Window 1</RefChip>
      </RefChipModelContext.Provider>, {wrapper: ThemeCtx})
    expect(screen.getByTestId('BotChat-RefChip-Disabled')).toBeInTheDocument()
    expect(screen.queryByTestId('BotChat-RefChip')).toBeNull()
    expect(screen.getByLabelText(/another model of this session/)).toBeInTheDocument()
    unmount()
    render(
      <RefChipModelContext.Provider value={here}>
        <RefChip refText='e102'>Window 1</RefChip>
      </RefChipModelContext.Provider>, {wrapper: ThemeCtx})
    expect(screen.getByTestId('BotChat-RefChip')).toHaveAttribute('href', expect.stringContaining('#sel:e102'))
  })
  // The user's own mentions (#2498) follow the same rule as a reply's chips.
  it('draws a user\'s mention of another model\'s element disabled, and of this one enabled', () => {
    useStore.setState({isModelReady: true})
    const here = modelIdentity(useStore.getState().modelPath)
    const {unmount} = render(<MentionText text='see [Window 1](ref:e102)' modelRoute='https://bldrs.ai/another.ifc'/>,
      {wrapper: ThemeCtx})
    expect(screen.getByTestId('BotChat-RefChip-Disabled')).toBeInTheDocument()
    expect(screen.queryByTestId('BotChat-RefChip')).toBeNull()
    unmount()
    render(<MentionText text='see [Window 1](ref:e102)' modelRoute={here}/>, {wrapper: ThemeCtx})
    expect(screen.getByTestId('BotChat-RefChip')).toHaveAttribute('href', expect.stringContaining('#sel:e102'))
  })
})
