import React from 'react'
import {act, fireEvent, render} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import {LANDING_LEAVING, LANDING_OFF, LANDING_SHOWN} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import {submitTurn} from '../../Components/Bot/assistForward'
import Landing from './Landing'


jest.mock('../../Components/Bot/assistForward', () => ({submitTurn: jest.fn()}))


describe('Landing', () => {
  afterEach(() => {
    act(() => {
      useStore.setState({landingStage: LANDING_OFF, isBotVisible: false, isOpenModelVisible: false})
    })
    submitTurn.mockClear()
  })


  it('renders nothing unless the page was opened at the root', () => {
    const {queryByTestId} = render(<ShareMock><Landing/></ShareMock>)
    expect(queryByTestId('Landing')).toBeNull()
  })

  it('shows the prompt box, the four samples and the socials', () => {
    act(() => useStore.setState({landingStage: LANDING_SHOWN}))
    const {getByTestId, getByText, queryByText} = render(<ShareMock><Landing/></ShareMock>)
    expect(getByTestId('Landing-Prompt')).toBeInTheDocument()
    for (const name of ['Momentum', 'Jetengine', 'Arty', 'Robot_hand']) {
      expect(getByTestId(`Landing-Sample-${name}`)).toBeInTheDocument()
    }
    expect(getByText('@bldrs_ai').closest('a')).toHaveAttribute('href', 'https://x.com/bldrs_ai')
    expect(queryByText(/No data upload/)).toBeNull()
  })

  it('sends a typed prompt to the assistant and leaves', () => {
    act(() => useStore.setState({landingStage: LANDING_SHOWN}))
    const {getByTestId} = render(<ShareMock><Landing/></ShareMock>)
    const input = getByTestId('Landing-PromptInput')
    fireEvent.change(input, {target: {value: '  How many parts?  '}})
    fireEvent.keyDown(input, {key: 'Enter'})
    expect(submitTurn).toHaveBeenCalledWith('How many parts?')
    expect(useStore.getState().isBotVisible).toBe(true)
    expect(useStore.getState().landingStage).toBe(LANDING_LEAVING)
  })

  it('does not send an empty prompt, and Shift+Enter is a new line', () => {
    act(() => useStore.setState({landingStage: LANDING_SHOWN}))
    const {getByTestId} = render(<ShareMock><Landing/></ShareMock>)
    const input = getByTestId('Landing-PromptInput')
    fireEvent.keyDown(input, {key: 'Enter'})
    fireEvent.change(input, {target: {value: 'text'}})
    fireEvent.keyDown(input, {key: 'Enter', shiftKey: true})
    expect(submitTurn).not.toHaveBeenCalled()
    expect(useStore.getState().landingStage).toBe(LANDING_SHOWN)
  })

  it('opens the Open dialog on its local tab from the +', () => {
    act(() => useStore.setState({landingStage: LANDING_SHOWN}))
    const {getByTestId} = render(<ShareMock><Landing/></ShareMock>)
    fireEvent.click(getByTestId('Landing-Add'))
    expect(useStore.getState().isOpenModelVisible).toBe(true)
    expect(useStore.getState().currentTab).toBe(0)
  })
})
