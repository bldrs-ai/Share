import React from 'react'
import {act, cleanup, render, waitFor} from '@testing-library/react'
import {useNavigate} from 'react-router-dom'
import ShareMock from '../ShareMock'
import PageConnectors from './PageConnectors'


// Codex review on #1946 (the test moved here from CadView with the hook): the
// gate was read once at mount, but the connector stays mounted across
// navigation. The real hook must follow the URL both ways.
describe('app/PageConnectors: the Assist dev hook follows the URL', () => {
  afterEach(cleanup)

  it('installs while ?feature=assist is in the URL, without a remount', async () => {
    let navigateTo = null
    const RouterDriver = () => {
      navigateTo = useNavigate()
      return null
    }
    const {unmount} = render(
      <ShareMock initialEntries={['/index.ifc']}>
        <RouterDriver/>
        <PageConnectors appPrefix=''/>
      </ShareMock>)
    expect(window.__bldrsAssistTools).toBeUndefined()

    await act(() => navigateTo('/index.ifc?feature=assist'))
    await waitFor(() => expect(window.__bldrsAssistTools).toBeDefined())
    expect(window.__bldrsAssistTools.list().map(({name}) => name)).toContain('view.select')

    await act(() => navigateTo('/index.ifc'))
    await waitFor(() => expect(window.__bldrsAssistTools).toBeUndefined())

    await act(() => navigateTo('/index.ifc?feature=assist'))
    await waitFor(() => expect(window.__bldrsAssistTools).toBeDefined())
    unmount()
    expect(window.__bldrsAssistTools).toBeUndefined()
  })
})
