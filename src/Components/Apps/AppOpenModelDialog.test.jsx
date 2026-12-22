import React from 'react'
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react'
import useStore from '../../store/useStore'
import AppOpenModelDialog from './AppOpenModelDialog'
import {askToReplaceModel} from './openModelGate'


describe('Apps/AppOpenModelDialog', () => {
  let initial

  beforeAll(() => {
    initial = useStore.getState()
  })

  beforeEach(() => useStore.setState({runningApps: [{appName: 'Maker', name: 'Model Maker'}]}))

  afterEach(() => {
    cleanup()
    useStore.setState(initial, true)
  })

  const ask = () => {
    let request
    act(() => {
      request = askToReplaceModel('Maker')
    })
    return request
  }

  it('draws nothing until an app asks, then names the app', () => {
    render(<AppOpenModelDialog/>)
    expect(screen.queryByRole('dialog')).toBeNull()
    ask()
    expect(screen.getByRole('dialog').textContent).toContain('Model Maker wants to open its model in the viewer.')
    expect(screen.getByRole('dialog').textContent).toContain('Replace the open model?')
  })

  it.each([
    ['Replace', /^button-dialog-main-action$/, true],
    ['the close button', /^button-close-dialog-/, false],
  ])('answers from %s', async (_, testId, expected) => {
    render(<AppOpenModelDialog/>)
    const request = ask()
    fireEvent.click(screen.getByTestId(testId))
    expect(await request.answer).toBe(expected)
  })
})
