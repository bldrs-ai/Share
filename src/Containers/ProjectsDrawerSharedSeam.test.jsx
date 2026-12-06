import React from 'react'
import {act, fireEvent, render, screen, within} from '@testing-library/react'
import {navigateToModel} from '../app/navigate'
import ShareMock from '../ShareMock'
import useStore from '../store/useStore'
import ProjectsDrawer from './ProjectsDrawer'


// The two old-shell behaviours the shared seam with the new shell's Sessions
// drawer (groupByProject.js, useWorkspaceDrawerActions.js) has to keep, which
// ProjectsDrawer.test.jsx doesn't pin. Kept apart from it so that suite stays
// as it was when the seam was shared (interface-200 slice 6, #2466).
jest.mock('../app/navigate', () => ({
  defaultModelPathname: (appPrefix) => `${appPrefix}/v/p/index.ifc`,
  navToDefault: jest.fn(),
  navigateToModel: jest.fn(),
}))
jest.mock('../Components/Hooks', () => ({useIsMobile: jest.fn(() => false)}))


const FIRST = {id: 'u1', label: 'first.ifc', path: '/share/v/gh/o/r/main/first.ifc'}
const LAST = {id: 'u2', label: 'last.ifc', path: '/share/v/gh/o/r/main/last.ifc'}


describe('ProjectsDrawer, through the seam it shares with the Sessions drawer', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    localStorage.clear()
    act(() => {
      useStore.setState({
        workspaceProjects: [{id: 'p1', name: 'Maple Street', models: []}],
        workspaceCapture: null,
        expandedProjectIds: [],
        isWorkspaceDrawerCollapsed: false,
        // Off a model route below, so the recorder adds nothing to these.
        ungroupedModels: [FIRST, LAST],
      })
    })
  })

  it('lists Ungrouped in the store\'s order, the first recorded first', () => {
    render(<ShareMock initialEntries={['/share']}><ProjectsDrawer/></ShareMock>)
    const rows = within(screen.getByTestId('ungrouped-section')).getAllByTestId(/^ungrouped-model-/)
    expect(rows.map((row) => row.dataset.testid)).toEqual(['ungrouped-model-u1', 'ungrouped-model-u2'])
  })

  it('opens an Ungrouped row leaving an armed Add model capture armed', () => {
    act(() => useStore.getState().armWorkspaceCapture('p1', '/share'))
    render(<ShareMock initialEntries={['/share']}><ProjectsDrawer/></ShareMock>)
    fireEvent.click(screen.getByTestId('ungrouped-model-u2'))
    expect(navigateToModel.mock.calls.map((call) => call[0])).toEqual([LAST.path])
    expect(useStore.getState().workspaceCapture).toMatchObject({projectId: 'p1'})
  })
})
