import React from 'react'
import {act, fireEvent, render, screen, waitForElementToBeRemoved, within} from '@testing-library/react'
import ShareMock from '../ShareMock'
import useStore from '../store/useStore'
import {ID_RESIZE_HANDLE_X} from '../Components/SideDrawer/HorizonResizerButton'
import {navToDefault, navigateToModel} from '../app/navigate'
import {getModelSessionHost} from '../session/modelSession'
import modelKeyOfPath from '../routes/modelKeyOfPath'
import {useIsMobile} from '../Components/Hooks'
import ProjectsDrawer from './ProjectsDrawer'
import {CONTROL_MARGIN, CONTROL_SIZE, TOP_BAR_HEIGHT} from './layoutConstants'


// navigateToModel does a full page load; the real one would tear down
// jsdom's location. Its own suite covers the query-preserving behaviour.
jest.mock('../app/navigate', () => ({
  defaultModelPathname: (appPrefix) => `${appPrefix}/v/p/index.ifc`,
  navToDefault: jest.fn(),
  navigateToModel: jest.fn(),
}))
// The page's session host: a removal closes the model its last entry named
// (#2455), by its session key. Its closeRemoved answers true for the key of
// the path on screen.
jest.mock('../session/modelSession', () => {
  const host = {shownPath: null, closeRemoved: jest.fn(), close: jest.fn()}
  return {getModelSessionHost: () => host}
})
jest.mock('../Components/Hooks', () => ({useIsMobile: jest.fn(() => false)}))


describe('ProjectsDrawer', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    useIsMobile.mockReturnValue(false)
    getModelSessionHost().shownPath = null
    getModelSessionHost().closeRemoved.mockImplementation((key) =>
      getModelSessionHost().shownPath !== null && key === modelKeyOfPath(getModelSessionHost().shownPath))
    localStorage.clear()
    act(() => {
      useStore.setState({
        workspaceProjects: [],
        workspaceCapture: null,
        isOpenModelVisible: false,
        expandedProjectIds: [],
        isWorkspaceDrawerCollapsed: false,
        ungroupedModels: [],
        appPrefix: null,
        modelPath: null,
      })
    })
  })

  describe('resize', () => {
    // Regression: the drag handlers used to sit on the grip dots alone,
    // so a drag started anywhere else along the edge did nothing.
    it('resizes when the edge is dragged, not just the grip dots', () => {
      render(<ShareMock><ProjectsDrawer/></ShareMock>)
      const edge = screen.getByTestId(ID_RESIZE_HANDLE_X)

      act(() => {
        fireEvent.mouseDown(edge)
      })
      act(() => {
        fireEvent.mouseMove(window, {clientX: 400})
      })

      // jsdom rects are all zero, so width tracks clientX less the grip.
      const clearlyWiderThanInitial = 300
      expect(useStore.getState().workspaceDrawerWidth).toBeGreaterThan(clearlyWiderThanInitial)
    })

    it('collapses when dragged narrower than the minimum', () => {
      render(<ShareMock><ProjectsDrawer/></ShareMock>)
      const edge = screen.getByTestId(ID_RESIZE_HANDLE_X)

      act(() => {
        fireEvent.mouseDown(edge)
      })
      act(() => {
        fireEvent.mouseMove(window, {clientX: 30})
      })

      expect(useStore.getState().isWorkspaceDrawerCollapsed).toBe(true)
    })
  })

  // The drawer butts against the NavTree/Versions control group, so its
  // rows step on the same control grid as those icons.
  it('sizes rows to the control grid', () => {
    act(() => {
      useStore.getState().createWorkspaceProject('A')
    })
    const projectId = useStore.getState().workspaceProjects[0].id
    act(() => {
      useStore.getState().addWorkspaceModel(projectId, {label: 'x.ifc', path: '/share/v/new/x.ifc'})
    })
    render(<ShareMock><ProjectsDrawer/></ShareMock>)

    expect(screen.getByTestId(`project-${projectId}`)).toHaveStyle({
      height: `${CONTROL_SIZE}px`,
      margin: `${CONTROL_MARGIN}px`,
    })
    // Child rows keep the row height and vertical rhythm; only their
    // left margin differs, to indent them under the project.
    const childRow = screen.getByTestId(`project-add-model-${projectId}`)
    expect(childRow).toHaveStyle({height: `${CONTROL_SIZE}px`})
    expect(childRow).toHaveStyle({marginTop: `${CONTROL_MARGIN}px`})
    expect(childRow).toHaveStyle({marginBottom: `${CONTROL_MARGIN}px`})
  })

  it('aligns its header with the top bar, wordmark left of the toggle', () => {
    render(<ShareMock><ProjectsDrawer/></ShareMock>)

    const header = screen.getByTestId('projects-header')
    expect(header).toHaveStyle({height: `${TOP_BAR_HEIGHT}px`})
    expect(within(header).getByText('bldrs.ai')).toBeInTheDocument()
    expect(within(header).getByTestId('projects-collapse-toggle')).toBeInTheDocument()
    // The logo mark lives in the footer, not the header.
    expect(within(header).queryByTestId('workspace-logo-button')).toBeNull()
    expect(screen.getByTestId('workspace-logo-button')).toBeInTheDocument()
  })

  // The design system's paper layer: the persistent header and logo footer
  // sit on workspacePaper, apart from the scrolling list between them.
  it('sets the header and footer on paper bands around the scrolling list', () => {
    render(<ShareMock><ProjectsDrawer/></ShareMock>)

    const paper = 'rgb(245, 245, 245)' // day secondary.workspacePaper: neutral light grey
    const headerBand = screen.getByTestId('projects-header-band')
    expect(headerBand).toHaveStyle({backgroundColor: paper})
    expect(within(headerBand).getByTestId('projects-header')).toBeInTheDocument()
    const footerBand = screen.getByTestId('projects-footer-band')
    expect(footerBand).toHaveStyle({backgroundColor: paper})
    expect(within(footerBand).getByTestId('workspace-logo-button')).toBeInTheDocument()
    // The list sits on an inset grey-paper panel; the frame around it is
    // the side drawers' glass (secondary.backgroundColor, #F5F5F5A0).
    const panel = screen.getByTestId('projects-panel')
    expect(panel).toHaveStyle({backgroundColor: 'rgb(245, 245, 245)'})
    expect(within(panel).getByTestId('projects-scroll')).toBeInTheDocument()
    expect(screen.getByTestId('ProjectsDrawer')).not.toHaveStyle({backgroundColor: 'rgb(245, 245, 245)'})
  })

  // New project adds to the list, so it heads the list rather than
  // riding in the header band; shorter than a control and inset so its
  // edges line up with the rows' icons.
  it('heads the scrolling list with an inset, 36px New project button', () => {
    render(<ShareMock><ProjectsDrawer/></ShareMock>)

    const button = screen.getByTestId('projects-new-button')
    expect(within(screen.getByTestId('projects-scroll')).getByTestId('projects-new-button'))
      .toBe(button)
    expect(within(screen.getByTestId('projects-header-band')).queryByTestId('projects-new-button'))
      .toBeNull()
    const spaceThree = 12
    const spaceFour = 16
    expect(button).toHaveStyle({height: `${CONTROL_SIZE - spaceThree}px`})
    expect(button.parentElement).toHaveStyle({
      paddingLeft: `${CONTROL_MARGIN + spaceFour}px`,
      paddingRight: `${CONTROL_MARGIN + spaceFour}px`,
    })
  })

  describe('collapse', () => {
    it('keeps New project on the rail as a disc that opens the dialog', () => {
      act(() => {
        useStore.getState().setIsWorkspaceDrawerCollapsed(true)
      })
      render(<ShareMock><ProjectsDrawer/></ShareMock>)

      expect(screen.getByTestId('projects-header-band')).toBeInTheDocument()
      expect(screen.getByTestId('projects-footer-band')).toBeInTheDocument()
      expect(screen.queryByTestId('projects-new-name')).toBeNull()
      fireEvent.click(screen.getByTestId('projects-rail-new-button'))
      expect(screen.getByTestId('projects-new-name')).toBeInTheDocument()
    })

    it('collapses to a rail and back, persisting the choice', () => {
      render(<ShareMock><ProjectsDrawer/></ShareMock>)

      expect(screen.getByTestId('projects-new-button')).toBeInTheDocument()

      fireEvent.click(screen.getByTestId('projects-collapse-toggle'))

      // Rail keeps the toggle and the footer logo; the wordmark and
      // project UI are drawer-open affordances.
      expect(screen.queryByTestId('projects-new-button')).toBeNull()
      expect(screen.queryByText('bldrs.ai')).toBeNull()
      expect(screen.getByTestId('projects-collapse-toggle')).toBeInTheDocument()
      expect(screen.getByTestId('projects-logo-open')).toBeInTheDocument()
      expect(JSON.parse(localStorage.getItem('bldrs:workspace-ui')).isDrawerCollapsed).toBe(true)

      fireEvent.click(screen.getByTestId('projects-collapse-toggle'))
      expect(screen.getByTestId('projects-new-button')).toBeInTheDocument()
    })

    // The footer logo is the affordance users reach for; popping the
    // marketing menu off a closed drawer read as the reopen being broken.
    it('reopens from the rail footer logo, which carries the menu only when open', () => {
      act(() => {
        useStore.getState().setIsWorkspaceDrawerCollapsed(true)
      })
      render(<ShareMock><ProjectsDrawer/></ShareMock>)

      expect(screen.queryByTestId('workspace-logo-button')).toBeNull()
      fireEvent.click(screen.getByTestId('projects-logo-open'))

      expect(useStore.getState().isWorkspaceDrawerCollapsed).toBe(false)
      expect(screen.getByTestId('workspace-logo-button')).toBeInTheDocument()
      expect(screen.queryByTestId('projects-logo-open')).toBeNull()
    })

    // Placeholder for the per-project quick-access menu (wireframe 2).
    it('shows one project icon per project on the rail, and reopens to it', () => {
      act(() => {
        useStore.getState().createWorkspaceProject('A')
        useStore.getState().createWorkspaceProject('B')
        useStore.getState().setIsWorkspaceDrawerCollapsed(true)
      })
      render(<ShareMock><ProjectsDrawer/></ShareMock>)

      const [projA, projB] = useStore.getState().workspaceProjects
      expect(screen.getByTestId(`project-rail-${projA.id}`)).toBeInTheDocument()
      expect(screen.getByTestId(`project-rail-${projB.id}`)).toBeInTheDocument()

      fireEvent.click(screen.getByTestId(`project-rail-${projB.id}`))

      expect(useStore.getState().isWorkspaceDrawerCollapsed).toBe(false)
      expect(useStore.getState().expandedProjectIds).toContain(projB.id)
    })

    it('abbreviates project names to two letters, falling back to the icon', () => {
      act(() => {
        // Multi-word, single-word, and nothing to abbreviate.
        useStore.getState().createWorkspaceProject('Maple Street Tower')
        useStore.getState().createWorkspaceProject('Warehouse')
        useStore.getState().createWorkspaceProject('★')
        useStore.getState().setIsWorkspaceDrawerCollapsed(true)
      })
      render(<ShareMock><ProjectsDrawer/></ShareMock>)

      const [multi, single, unabbreviable] = useStore.getState().workspaceProjects
      expect(within(screen.getByTestId(`project-rail-${multi.id}`)).getByText('MS'))
        .toBeInTheDocument()
      expect(within(screen.getByTestId(`project-rail-${single.id}`)).getByText('WA'))
        .toBeInTheDocument()
      expect(within(screen.getByTestId(`project-rail-${unabbreviable.id}`)).queryByText(/\w/))
        .toBeNull()
    })

    // Regression: a static rail paints under the absolutely-positioned
    // 3D canvas, so its tint disappeared while its buttons still showed.
    it('paints above the canvas', () => {
      act(() => {
        useStore.getState().setIsWorkspaceDrawerCollapsed(true)
      })
      render(<ShareMock><ProjectsDrawer/></ShareMock>)
      expect(screen.getByTestId('ProjectsDrawer')).toHaveStyle({position: 'relative'})
    })

    it('starts collapsed when that was the stored preference', () => {
      act(() => {
        useStore.getState().setIsWorkspaceDrawerCollapsed(true)
      })
      render(<ShareMock><ProjectsDrawer/></ShareMock>)
      expect(screen.queryByTestId('projects-new-button')).toBeNull()
    })
  })

  it('persists which projects are expanded', () => {
    render(<ShareMock><ProjectsDrawer/></ShareMock>)

    act(() => {
      useStore.getState().createWorkspaceProject('A')
    })
    const projectId = useStore.getState().workspaceProjects[0].id
    // Created projects start expanded and persisted.
    expect(JSON.parse(localStorage.getItem('bldrs:workspace-ui')).expandedProjectIds)
      .toEqual([projectId])

    fireEvent.click(screen.getByTestId(`project-${projectId}`))
    expect(useStore.getState().expandedProjectIds).toEqual([])
    expect(JSON.parse(localStorage.getItem('bldrs:workspace-ui')).expandedProjectIds).toEqual([])

    fireEvent.click(screen.getByTestId(`project-${projectId}`))
    expect(JSON.parse(localStorage.getItem('bldrs:workspace-ui')).expandedProjectIds)
      .toEqual([projectId])
  })

  // A model recorded before its name was known keeps a storage-id label;
  // resolving at render repairs the display without a migration.
  it('renders a stored storage-id label as the model name', () => {
    localStorage.setItem('bldrs:recent-files', JSON.stringify({
      version: 1,
      files: [{
        id: 'abc-uuid.ifc',
        source: 'local',
        name: 'haus.ifc',
        sharePath: '/share/v/new/abc-uuid.ifc',
      }],
    }))
    act(() => {
      useStore.getState().createWorkspaceProject('A')
    })
    const projectId = useStore.getState().workspaceProjects[0].id
    act(() => {
      useStore.getState().addWorkspaceModel(projectId, {
        label: 'abc-uuid.ifc',
        path: '/share/v/new/abc-uuid.ifc',
      })
    })

    render(<ShareMock><ProjectsDrawer/></ShareMock>)

    expect(screen.getByText('haus.ifc')).toBeInTheDocument()
    expect(screen.queryByText('abc-uuid.ifc')).toBeNull()
  })

  it('creates a project through the New project dialog and persists it', async () => {
    render(<ShareMock><ProjectsDrawer/></ShareMock>)

    fireEvent.click(screen.getByTestId('projects-new-button'))
    fireEvent.change(screen.getByTestId('projects-new-name'), {target: {value: 'Maple Street Tower'}})
    fireEvent.click(screen.getByTestId('projects-new-create'))

    expect(screen.getByText('Maple Street Tower')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('bldrs:workspace-projects')).projects[0].name)
      .toBe('Maple Street Tower')
    // The dialog is done once the project exists (MUI fades it out).
    await waitForElementToBeRemoved(() => screen.queryByTestId('projects-new-create'))
  })

  it('closes the dialog when created with the Enter key', async () => {
    render(<ShareMock><ProjectsDrawer/></ShareMock>)

    fireEvent.click(screen.getByTestId('projects-new-button'))
    fireEvent.change(screen.getByTestId('projects-new-name'), {target: {value: 'Via keyboard'}})
    fireEvent.keyDown(screen.getByTestId('projects-new-name'), {key: 'Enter'})

    await waitForElementToBeRemoved(() => screen.queryByTestId('projects-new-create'))
    expect(useStore.getState().workspaceProjects[0].name).toBe('Via keyboard')
  })

  // A new project is empty; Add model lives inside it, so it has to be
  // reachable without a further click.
  it('opens a newly created project so Add model is visible', () => {
    render(<ShareMock><ProjectsDrawer/></ShareMock>)

    fireEvent.click(screen.getByTestId('projects-new-button'))
    fireEvent.change(screen.getByTestId('projects-new-name'), {target: {value: 'Fresh'}})
    fireEvent.click(screen.getByTestId('projects-new-create'))

    const projectId = useStore.getState().workspaceProjects[0].id
    expect(screen.getByTestId(`project-add-model-${projectId}`)).toBeInTheDocument()
  })

  it('ignores a blank project name', () => {
    render(<ShareMock><ProjectsDrawer/></ShareMock>)

    fireEvent.click(screen.getByTestId('projects-new-button'))
    fireEvent.change(screen.getByTestId('projects-new-name'), {target: {value: '   '}})
    fireEvent.click(screen.getByTestId('projects-new-create'))

    expect(useStore.getState().workspaceProjects).toHaveLength(0)
  })

  it('Add model arms capture for the project and opens the Open dialog', () => {
    render(<ShareMock><ProjectsDrawer/></ShareMock>)

    act(() => {
      useStore.getState().createWorkspaceProject('A')
    })
    const projectId = useStore.getState().workspaceProjects[0].id

    fireEvent.click(screen.getByTestId(`project-add-model-${projectId}`))

    expect(useStore.getState().workspaceCapture.projectId).toBe(projectId)
    expect(useStore.getState().isOpenModelVisible).toBe(true)
  })

  // Regression: OpenModelDialog#openFile closes the dialog synchronously
  // while the OS file picker is still open, so treating "dialog closed"
  // as abandonment disarmed every capture before the model could load.
  it('keeps the capture armed when the Open dialog closes', () => {
    render(<ShareMock><ProjectsDrawer/></ShareMock>)

    act(() => {
      useStore.getState().createWorkspaceProject('A')
    })
    const projectId = useStore.getState().workspaceProjects[0].id
    fireEvent.click(screen.getByTestId(`project-add-model-${projectId}`))
    expect(useStore.getState().workspaceCapture).not.toBeNull()

    act(() => {
      useStore.getState().setIsOpenModelVisible(false)
    })
    expect(useStore.getState().workspaceCapture).not.toBeNull()
  })

  it('records the opened model when a model route renders while armed', () => {
    act(() => {
      useStore.getState().createWorkspaceProject('A')
    })
    const projectId = useStore.getState().workspaceProjects[0].id
    act(() => {
      useStore.getState().armWorkspaceCapture(projectId, '/share')
    })

    // Mounting at the model route stands in for the post-open page load.
    render(
      <ShareMock initialEntries={['/share/v/new/haus.ifc']}>
        <ProjectsDrawer/>
      </ShareMock>,
    )

    const models = useStore.getState().workspaceProjects[0].models
    expect(models).toHaveLength(1)
    expect(models[0]).toMatchObject({label: 'haus.ifc', path: '/share/v/new/haus.ifc'})
    expect(useStore.getState().workspaceCapture).toBeNull()
  })

  // Local uploads route by OPFS storage id, so the raw segment is a UUID.
  it('labels a captured model with its recents display name', () => {
    localStorage.setItem('bldrs:recent-files', JSON.stringify({
      version: 1,
      files: [{
        id: 'e500a57d-d0e1-4d5d-8187-56388a548971.ifc',
        source: 'local',
        name: 'haus.ifc',
        sharePath: '/share/v/new/e500a57d-d0e1-4d5d-8187-56388a548971.ifc',
      }],
    }))
    act(() => {
      useStore.getState().createWorkspaceProject('A')
    })
    const projectId = useStore.getState().workspaceProjects[0].id
    act(() => {
      useStore.getState().armWorkspaceCapture(projectId, '/share')
    })

    render(
      <ShareMock initialEntries={['/share/v/new/e500a57d-d0e1-4d5d-8187-56388a548971.ifc']}>
        <ProjectsDrawer/>
      </ShareMock>,
    )

    expect(useStore.getState().workspaceProjects[0].models[0].label).toBe('haus.ifc')
  })

  it('does not record a non-model route', () => {
    act(() => {
      useStore.getState().createWorkspaceProject('A')
    })
    const projectId = useStore.getState().workspaceProjects[0].id
    act(() => {
      useStore.getState().armWorkspaceCapture(projectId, '/share')
    })

    render(<ShareMock initialEntries={['/share/about']}><ProjectsDrawer/></ShareMock>)

    expect(useStore.getState().workspaceProjects[0].models).toHaveLength(0)
    expect(useStore.getState().workspaceCapture).not.toBeNull()
  })

  // Regression: clicking a listed model used a bare SPA navigate, which
  // dropped ?feature=... and kicked the user out of the workspace shell.
  it('keeps the query string when opening a listed model', () => {
    act(() => {
      useStore.getState().createWorkspaceProject('A')
    })
    const projectId = useStore.getState().workspaceProjects[0].id
    act(() => {
      useStore.getState().addWorkspaceModel(projectId, {
        label: 'x.ifc',
        path: '/share/v/new/x.ifc',
      })
    })
    render(
      <ShareMock initialEntries={['/share/v/p/index.ifc?feature=workspace']}>
        <ProjectsDrawer/>
      </ShareMock>,
    )

    fireEvent.click(screen.getByText('x.ifc'))

    expect(navigateToModel).toHaveBeenCalledWith('/share/v/new/x.ifc', expect.any(Function))
  })

  describe('ungrouped', () => {
    it('lists a model opened with no capture armed, under its own heading', () => {
      render(
        <ShareMock initialEntries={['/share/v/gh/o/r/main/shared.ifc']}>
          <ProjectsDrawer/>
        </ShareMock>,
      )

      expect(screen.getByTestId('ungrouped-section-label')).toBeInTheDocument()
      expect(screen.getByText('shared.ifc')).toBeInTheDocument()
      expect(useStore.getState().ungroupedModels).toHaveLength(1)
    })

    it('has no Ungrouped section when nothing is unfiled', () => {
      // A non-model route, so mounting doesn't file anything itself.
      render(<ShareMock initialEntries={['/share']}><ProjectsDrawer/></ShareMock>)
      expect(screen.queryByTestId('ungrouped-section')).toBeNull()
    })

    // Element selections append numeric path segments; each selection
    // was minting a phantom "model" named by its expressID.
    it('records the model, not the selected element, on element-path routes', () => {
      render(
        <ShareMock initialEntries={['/share/v/gh/o/r/main/shared.ifc/88/111/199961']}>
          <ProjectsDrawer/>
        </ShareMock>,
      )

      const ungrouped = useStore.getState().ungroupedModels
      expect(ungrouped).toHaveLength(1)
      expect(ungrouped[0].path).toBe('/share/v/gh/o/r/main/shared.ifc')
      expect(screen.getByText('shared.ifc')).toBeInTheDocument()
    })

    it('files a model into a project from the row menu', () => {
      act(() => {
        useStore.getState().createWorkspaceProject('Maple Street Tower')
        useStore.getState().addUngroupedModel({label: 'shared.ifc', path: '/share/v/x/shared.ifc'})
      })
      render(<ShareMock initialEntries={['/share']}><ProjectsDrawer/></ShareMock>)

      const projectId = useStore.getState().workspaceProjects[0].id
      const modelId = useStore.getState().ungroupedModels[0].id

      fireEvent.click(screen.getByTestId(`ungrouped-menu-${modelId}`))
      fireEvent.click(screen.getByTestId('ungrouped-add-to-project'))
      fireEvent.click(screen.getByTestId(`ungrouped-add-to-${projectId}`))

      expect(useStore.getState().ungroupedModels).toEqual([])
      expect(useStore.getState().workspaceProjects[0].models.map((m) => m.label))
        .toEqual(['shared.ifc'])
      expect(screen.queryByTestId('ungrouped-section')).toBeNull()
    })

    it('says so when there is no project to file into', () => {
      act(() => {
        useStore.getState().addUngroupedModel({label: 'shared.ifc', path: '/share/v/x/shared.ifc'})
      })
      render(<ShareMock initialEntries={['/share']}><ProjectsDrawer/></ShareMock>)

      const modelId = useStore.getState().ungroupedModels[0].id
      fireEvent.click(screen.getByTestId(`ungrouped-menu-${modelId}`))
      fireEvent.click(screen.getByTestId('ungrouped-add-to-project'))

      expect(screen.getByText('No projects yet')).toBeInTheDocument()
    })
  })

  it('disarms when an already-listed model is clicked', () => {
    render(<ShareMock><ProjectsDrawer/></ShareMock>)

    act(() => {
      useStore.getState().createWorkspaceProject('A')
    })
    const projectId = useStore.getState().workspaceProjects[0].id
    act(() => {
      useStore.getState().addWorkspaceModel(projectId, {label: 'tower.ifc', path: '/share/v/new/tower.ifc'})
      useStore.getState().armWorkspaceCapture('other-project', '/share')
    })

    fireEvent.click(screen.getByText('tower.ifc'))

    expect(useStore.getState().workspaceCapture).toBeNull()
  })

  it('expands a project to list models and removes them', () => {
    render(<ShareMock><ProjectsDrawer/></ShareMock>)

    act(() => {
      useStore.getState().createWorkspaceProject('A')
    })
    const projectId = useStore.getState().workspaceProjects[0].id
    act(() => {
      useStore.getState().addWorkspaceModel(projectId, {label: 'tower.ifc', path: '/share/v/new/tower.ifc'})
    })

    expect(screen.getByText('tower.ifc')).toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('Remove model tower.ifc'))
    expect(screen.queryByText('tower.ifc')).toBeNull()
    expect(useStore.getState().workspaceProjects[0].models).toHaveLength(0)
  })

  // #2455, the owner's decision (a): removing a model's last entry closes
  // its session, so a reopen is at the defaults.
  describe('a removal closes the model', () => {
    it('Remove model closes it, and Remove in Ungrouped closes its own', () => {
      act(() => {
        useStore.getState().createWorkspaceProject('A')
        useStore.getState().addUngroupedModel({label: 'shared.ifc', path: '/share/v/p/shared.ifc'})
      })
      const projectId = useStore.getState().workspaceProjects[0].id
      act(() => {
        useStore.getState().addWorkspaceModel(projectId, {label: 'tower.ifc', path: '/share/v/new/tower.ifc'})
      })
      render(<ShareMock initialEntries={['/share']}><ProjectsDrawer/></ShareMock>)

      fireEvent.click(screen.getByLabelText('Remove model tower.ifc'))
      expect(getModelSessionHost().closeRemoved).toHaveBeenCalledWith(modelKeyOfPath('/share/v/new/tower.ifc'))

      const modelId = useStore.getState().ungroupedModels[0].id
      fireEvent.click(screen.getByTestId(`ungrouped-menu-${modelId}`))
      fireEvent.click(screen.getByTestId('ungrouped-remove'))
      expect(getModelSessionHost().closeRemoved).toHaveBeenLastCalledWith(modelKeyOfPath('/share/v/p/shared.ifc'))
      expect(navToDefault, 'neither was on screen').not.toHaveBeenCalled()
    })

    it('leaves the model open while another entry holds it', () => {
      act(() => {
        useStore.getState().createWorkspaceProject('A')
      })
      const projectId = useStore.getState().workspaceProjects[0].id
      act(() => {
        useStore.getState().addWorkspaceModel(projectId, {label: 'tower.ifc', path: '/share/v/new/tower.ifc'})
        useStore.getState().createWorkspaceProject('B')
      })
      const otherId = useStore.getState().workspaceProjects[1].id
      act(() => {
        useStore.getState().addWorkspaceModel(otherId, {label: 'tower.ifc', path: '/share/v/new/tower.ifc'})
      })
      render(<ShareMock initialEntries={['/share']}><ProjectsDrawer/></ShareMock>)

      // Both projects list it; the first project's row.
      fireEvent.click(screen.getAllByLabelText('Remove model tower.ifc')[0])
      expect(useStore.getState().workspaceProjects.map((project) => project.models.length)).toEqual([0, 1])
      expect(getModelSessionHost().closeRemoved).not.toHaveBeenCalled()
    })

    it('deleting a project closes the models only it held', () => {
      act(() => {
        useStore.getState().createWorkspaceProject('Doomed')
      })
      const projectId = useStore.getState().workspaceProjects[0].id
      act(() => {
        useStore.getState().addWorkspaceModel(projectId, {label: 'a.ifc', path: '/share/v/new/a.ifc'})
        useStore.getState().addWorkspaceModel(projectId, {label: 'b.ifc', path: '/share/v/new/b.ifc'})
        useStore.getState().createWorkspaceProject('Kept')
      })
      const keptId = useStore.getState().workspaceProjects[1].id
      act(() => {
        useStore.getState().addWorkspaceModel(keptId, {label: 'b.ifc', path: '/share/v/new/b.ifc'})
      })
      render(<ShareMock initialEntries={['/share']}><ProjectsDrawer/></ShareMock>)

      fireEvent.click(screen.getByLabelText('Delete project Doomed'))
      expect(getModelSessionHost().closeRemoved.mock.calls.map(([key]) => key))
        .toEqual([modelKeyOfPath('/share/v/new/a.ifc')])
    })

    // Codex on #2456, round 2: the home model's own removal lands on it, so
    // nothing would open it again; a fresh route object for it does.
    it('removing the home model on screen closes it now and opens it again, by a fresh route for the same model', () => {
      const home = '/share/v/p/index.ifc'
      const routeOfHome = {downloadUrl: new URL('http://localhost/index.ifc'), kind: 'file'}
      act(() => {
        useStore.setState({appPrefix: '/share', modelPath: routeOfHome})
      })
      getModelSessionHost().shownPath = home
      render(<ShareMock initialEntries={[home]}><ProjectsDrawer/></ShareMock>)

      const modelId = useStore.getState().ungroupedModels[0].id
      fireEvent.click(screen.getByTestId(`ungrouped-menu-${modelId}`))
      fireEvent.click(screen.getByTestId('ungrouped-remove'))
      // Closed now, before the navigation, which lands on it again.
      expect(getModelSessionHost().close).toHaveBeenCalledWith(modelKeyOfPath(home))
      expect(getModelSessionHost().close.mock.invocationCallOrder[0])
        .toBeLessThan(navToDefault.mock.invocationCallOrder[0])
      expect(navToDefault).toHaveBeenCalledTimes(1)
      const routeAfter = useStore.getState().modelPath
      expect(routeAfter === routeOfHome, 'a fresh route object').toBe(false)
      expect(routeAfter).toEqual(routeOfHome)
    })

    it('removing another model on screen leaves the route to the navigation', () => {
      const routeOfShown = {downloadUrl: new URL('http://localhost/shared.ifc'), kind: 'file'}
      act(() => {
        useStore.setState({appPrefix: '/share', modelPath: routeOfShown})
      })
      getModelSessionHost().shownPath = '/share/v/p/shared.ifc'
      render(<ShareMock initialEntries={['/share/v/p/shared.ifc']}><ProjectsDrawer/></ShareMock>)

      const modelId = useStore.getState().ungroupedModels[0].id
      fireEvent.click(screen.getByTestId(`ungrouped-menu-${modelId}`))
      fireEvent.click(screen.getByTestId('ungrouped-remove'))
      expect(navToDefault).toHaveBeenCalledTimes(1)
      expect(useStore.getState().modelPath === routeOfShown).toBe(true)
      expect(getModelSessionHost().close, 'closed as the navigation leaves it').not.toHaveBeenCalled()
    })

    it('removing the model on screen leaves it for the home model', () => {
      getModelSessionHost().shownPath = '/share/v/p/shared.ifc'
      render(<ShareMock initialEntries={['/share/v/p/shared.ifc']}><ProjectsDrawer/></ShareMock>)

      const modelId = useStore.getState().ungroupedModels[0].id
      fireEvent.click(screen.getByTestId(`ungrouped-menu-${modelId}`))
      fireEvent.click(screen.getByTestId('ungrouped-remove'))
      expect(getModelSessionHost().closeRemoved).toHaveBeenCalledWith(modelKeyOfPath('/share/v/p/shared.ifc'))
      expect(navToDefault).toHaveBeenCalledTimes(1)
    })
  })

  it('deletes a project', () => {
    render(<ShareMock><ProjectsDrawer/></ShareMock>)

    act(() => {
      useStore.getState().createWorkspaceProject('Doomed')
    })
    fireEvent.click(screen.getByLabelText('Delete project Doomed'))
    expect(useStore.getState().workspaceProjects).toHaveLength(0)
  })

  describe('on mobile', () => {
    beforeEach(() => {
      useIsMobile.mockReturnValue(true)
    })

    it('starts collapsed to just the logo, with no rail', () => {
      render(<ShareMock><ProjectsDrawer/></ShareMock>)

      expect(screen.getByTestId('projects-logo-open')).toBeInTheDocument()
      expect(screen.queryByTestId('projects-collapse-toggle')).toBeNull()
      expect(screen.queryByTestId('projects-new-button')).toBeNull()
      // Regression: BottomBar is positioned and later in the DOM, so
      // without this the logo is painted over and the tap never lands.
      expect(screen.getByTestId('ProjectsDrawer')).toHaveStyle({zIndex: '1'})
    })

    it('opens the drawer when the logo is tapped', () => {
      render(<ShareMock><ProjectsDrawer/></ShareMock>)

      fireEvent.click(screen.getByTestId('projects-logo-open'))

      expect(useStore.getState().isWorkspaceDrawerCollapsed).toBe(false)
      expect(screen.getByTestId('projects-new-button')).toBeInTheDocument()
    })

    it('opens full width and without a resize grip', () => {
      act(() => {
        useStore.getState().setIsWorkspaceDrawerCollapsed(false)
      })
      render(<ShareMock><ProjectsDrawer/></ShareMock>)

      expect(screen.getByTestId('ProjectsDrawer')).toHaveStyle({width: '100vw'})
      expect(screen.queryByTestId(ID_RESIZE_HANDLE_X)).toBeNull()
    })

    // The preference is shared with desktop, so an explicit choice wins.
    it('respects a stored open preference instead of forcing collapse', () => {
      act(() => {
        useStore.getState().setIsWorkspaceDrawerCollapsed(false)
      })
      render(<ShareMock><ProjectsDrawer/></ShareMock>)
      expect(screen.getByTestId('projects-new-button')).toBeInTheDocument()
    })
  })
})
