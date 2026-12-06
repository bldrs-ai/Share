import React from 'react'
import {cleanup, fireEvent, render} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import TopBar2 from './TopBar2'


describe('TopBar2 Notes button', () => {
  let initial


  beforeAll(() => {
    initial = useStore.getState()
  })

  afterEach(() => {
    cleanup()
    useStore.setState(initial, true)
  })


  it('is in the actions capsule only while Notes is enabled (a GitHub model)', () => {
    useStore.setState({isNotesEnabled: false})
    const first = render(<ShareMock><TopBar2/></ShareMock>)
    expect(first.queryByRole('button', {name: 'Notes'})).toBeNull()
    first.unmount()

    useStore.setState({isNotesEnabled: true})
    const {getByRole, getByTestId} = render(<ShareMock><TopBar2/></ShareMock>)
    expect(getByTestId('TopBar2-Actions').contains(getByRole('button', {name: 'Notes'}))).toBe(true)
  })

  it('toggles Notes\' own flag and says whether it is on', () => {
    useStore.setState({isNotesEnabled: true, isNotesVisible: false})
    const {getByRole} = render(<ShareMock><TopBar2/></ShareMock>)
    const button = getByRole('button', {name: 'Notes'})
    expect(button).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(button)
    expect(useStore.getState().isNotesVisible).toBe(true)
    expect(button).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(button)
    expect(useStore.getState().isNotesVisible).toBe(false)
  })
})
