import React from 'react'
import {act, render} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import useStore from '../../store/useStore'
import {CAPTURE_TTL_MS} from '../../workspace/persistence'
import useRecordOpenedModel from './useRecordOpenedModel'


let lastModelPath = 'unset'

/**
 * Renders nothing; only the hook under test.
 *
 * @return {null}
 */
function Host() {
  lastModelPath = useRecordOpenedModel()
  return null
}


describe('useRecordOpenedModel', () => {
  beforeEach(() => {
    localStorage.clear()
    lastModelPath = 'unset'
    act(() => {
      useStore.setState({workspaceProjects: [], workspaceCapture: null, ungroupedModels: []})
    })
  })

  it('lists a model opened with no capture armed under Ungrouped, and returns its path', () => {
    render(<ShareMock initialEntries={['/share/v/gh/o/r/main/shared.ifc']}><Host/></ShareMock>)
    expect(lastModelPath).toBe('/share/v/gh/o/r/main/shared.ifc')
    expect(useStore.getState().ungroupedModels).toEqual([
      expect.objectContaining({label: 'shared.ifc', path: '/share/v/gh/o/r/main/shared.ifc'}),
    ])
  })

  it('strips an element selection from the recorded path', () => {
    render(<ShareMock initialEntries={['/share/v/gh/o/r/main/shared.ifc/88/111']}><Host/></ShareMock>)
    expect(useStore.getState().ungroupedModels.map((m) => m.path)).toEqual(['/share/v/gh/o/r/main/shared.ifc'])
  })

  it('adds the model to the arming project and disarms, when armed for another model', () => {
    act(() => {
      useStore.getState().createWorkspaceProject('A')
    })
    const projectId = useStore.getState().workspaceProjects[0].id
    act(() => {
      useStore.getState().armWorkspaceCapture(projectId, '/share')
    })
    render(<ShareMock initialEntries={['/share/v/new/haus.ifc']}><Host/></ShareMock>)
    expect(useStore.getState().workspaceProjects[0].models).toEqual([
      expect.objectContaining({label: 'haus.ifc', path: '/share/v/new/haus.ifc'}),
    ])
    expect(useStore.getState().workspaceCapture).toBeNull()
    expect(useStore.getState().ungroupedModels).toEqual([])
  })

  it('does nothing off a model route', () => {
    act(() => {
      useStore.getState().createWorkspaceProject('A')
    })
    const projectId = useStore.getState().workspaceProjects[0].id
    act(() => {
      useStore.getState().armWorkspaceCapture(projectId, '/share')
    })
    render(<ShareMock initialEntries={['/share/about']}><Host/></ShareMock>)
    expect(lastModelPath).toBeNull()
    expect(useStore.getState().ungroupedModels).toEqual([])
    expect(useStore.getState().workspaceProjects[0].models).toEqual([])
    expect(useStore.getState().workspaceCapture).not.toBeNull()
  })

  // The capture's TTL at the point of consumption: an in-app open never
  // reloads, so loadWorkspaceCapture's check at page load never sees a
  // capture armed in this page.
  describe('an armed capture\'s age', () => {
    // Any fixed instant: only the age relative to it matters.
    const ARMED_AT_MS = Date.parse('2026-01-01T00:00:00Z')
    let projectId

    beforeEach(() => {
      jest.useFakeTimers()
      jest.setSystemTime(ARMED_AT_MS)
      act(() => {
        useStore.getState().createWorkspaceProject('A')
      })
      projectId = useStore.getState().workspaceProjects[0].id
      act(() => {
        useStore.getState().armWorkspaceCapture(projectId, '/share')
      })
    })

    afterEach(() => {
      jest.useRealTimers()
    })

    it('files the model into the project while the capture is within its TTL', () => {
      jest.setSystemTime(ARMED_AT_MS + CAPTURE_TTL_MS)
      render(<ShareMock initialEntries={['/share/v/new/haus.ifc']}><Host/></ShareMock>)
      expect(useStore.getState().workspaceProjects[0].models.map((m) => m.path)).toEqual(['/share/v/new/haus.ifc'])
      expect(useStore.getState().ungroupedModels).toEqual([])
      expect(useStore.getState().workspaceCapture).toBeNull()
    })

    it('disarms an expired capture and lists the model under Ungrouped instead', () => {
      jest.setSystemTime(ARMED_AT_MS + CAPTURE_TTL_MS + 1)
      render(<ShareMock initialEntries={['/share/v/new/haus.ifc']}><Host/></ShareMock>)
      expect(useStore.getState().workspaceProjects[0].models).toEqual([])
      expect(useStore.getState().ungroupedModels.map((m) => m.path)).toEqual(['/share/v/new/haus.ifc'])
      expect(useStore.getState().workspaceCapture).toBeNull()
      expect(localStorage.getItem('bldrs:workspace-capture')).toBeNull()
    })

    it('disarms an expired capture on the route it was armed on, too', () => {
      act(() => {
        useStore.getState().armWorkspaceCapture(projectId, '/share/v/new/haus.ifc')
      })
      jest.setSystemTime(ARMED_AT_MS + CAPTURE_TTL_MS + 1)
      render(<ShareMock initialEntries={['/share/v/new/haus.ifc']}><Host/></ShareMock>)
      expect(useStore.getState().workspaceCapture).toBeNull()
    })
  })
})
