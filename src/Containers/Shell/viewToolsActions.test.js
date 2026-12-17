import useStore from '../../store/useStore'
import {TOOL_CUT, TOOL_HIDE, TOOL_ISOLATE, TOOL_WALK} from './viewToolsState'
import {pressHide, pressIsolate, toggleTool, turnToolOff} from './viewToolsActions'


const mockNoteUserDisplayChange = jest.fn()
jest.mock('../../Components/Share/viewLink', () => ({
  ...jest.requireActual('../../Components/Share/viewLink'),
  noteUserDisplayChange: () => mockNoteUserDisplayChange(),
}))
const mockClearPlanes = jest.fn()
jest.mock('../../Components/CutPlane/cutPlaneActions', () => ({
  clearPlanes: (...args) => mockClearPlanes(...args),
}))


describe('viewToolsActions', () => {
  describe('turnToolOff', () => {
    let initial
    let viewer
    let walkController

    beforeAll(() => {
      initial = useStore.getState()
    })

    beforeEach(() => {
      jest.clearAllMocks()
      viewer = {
        isolator: {
          toggleIsolationMode: jest.fn(), resetTempIsolation: jest.fn(), unHideAllElements: jest.fn(),
          hideSelectedElements: jest.fn(), setIsolationOn: jest.fn(), setHidesOn: jest.fn(),
        },
      }
      walkController = {mode: 'walking', exit: jest.fn(), startPlacing: jest.fn()}
      useStore.setState({viewer, walkController})
    })

    afterAll(() => {
      useStore.setState(initial, true)
    })

    // Ends it, drawn or switched off (#2609): never the toggle, which would
    // isolate the selection while the isolation is off.
    it('ends the isolation and notes the user\'s display change', () => {
      turnToolOff(TOOL_ISOLATE)
      expect(viewer.isolator.resetTempIsolation).toHaveBeenCalledTimes(1)
      expect(viewer.isolator.toggleIsolationMode).not.toHaveBeenCalled()
      expect(mockNoteUserDisplayChange).toHaveBeenCalledTimes(1)
    })

    it('shows every hidden element and notes the change, as Show all', () => {
      turnToolOff(TOOL_HIDE)
      expect(viewer.isolator.unHideAllElements).toHaveBeenCalledTimes(1)
      expect(mockNoteUserDisplayChange).toHaveBeenCalledTimes(1)
    })

    it('clears the cut planes with the Cut menu\'s Clear all action', () => {
      turnToolOff(TOOL_CUT)
      expect(mockClearPlanes).toHaveBeenCalledTimes(1)
      expect(mockNoteUserDisplayChange).not.toHaveBeenCalled()
    })

    it('stops walking, as the person button does', () => {
      turnToolOff(TOOL_WALK)
      expect(walkController.exit).toHaveBeenCalledTimes(1)
      expect(walkController.startPlacing).not.toHaveBeenCalled()
    })
  })


  // #2609: a press on the chip's body.
  describe('toggleTool', () => {
    let initial
    let viewer

    beforeAll(() => {
      initial = useStore.getState()
    })

    beforeEach(() => {
      jest.clearAllMocks()
      viewer = {isolator: {setIsolationOn: jest.fn(), setHidesOn: jest.fn(), resetTempIsolation: jest.fn()}}
      useStore.setState({viewer, walkController: {mode: 'walking', exit: jest.fn(), startPlacing: jest.fn()}})
    })

    afterAll(() => {
      useStore.setState(initial, true)
    })

    it('switches a drawn isolation off and one that is off back on, noting each change', () => {
      useStore.setState({isIsolationOff: false})
      toggleTool(TOOL_ISOLATE)
      expect(viewer.isolator.setIsolationOn).toHaveBeenLastCalledWith(false)
      useStore.setState({isIsolationOff: true})
      toggleTool(TOOL_ISOLATE)
      expect(viewer.isolator.setIsolationOn).toHaveBeenLastCalledWith(true)
      expect(viewer.isolator.resetTempIsolation).not.toHaveBeenCalled()
      expect(mockNoteUserDisplayChange).toHaveBeenCalledTimes(2)
    })

    it('switches the hides off and back on', () => {
      useStore.setState({isHidingOff: false})
      toggleTool(TOOL_HIDE)
      expect(viewer.isolator.setHidesOn).toHaveBeenLastCalledWith(false)
      useStore.setState({isHidingOff: true})
      toggleTool(TOOL_HIDE)
      expect(viewer.isolator.setHidesOn).toHaveBeenLastCalledWith(true)
    })

    it('stops walking, as its remove does', () => {
      const {walkController} = useStore.getState()
      toggleTool(TOOL_WALK)
      expect(walkController.exit).toHaveBeenCalledTimes(1)
    })
  })


  // #2609: the Vision menu's Isolate and Hide rows.
  describe('pressIsolate and pressHide', () => {
    let initial
    let viewer

    beforeAll(() => {
      initial = useStore.getState()
    })

    beforeEach(() => {
      jest.clearAllMocks()
      viewer = {
        isolator: {
          toggleIsolationMode: jest.fn(), setIsolationOn: jest.fn(), setHidesOn: jest.fn(),
          hideSelectedElements: jest.fn(),
        },
      }
      useStore.setState({
        viewer, isTempIsolationModeOn: false, isIsolationOff: false, hiddenElements: {}, isHidingOff: false,
      })
    })

    afterAll(() => {
      useStore.setState(initial, true)
    })

    // Break-it: let pressIsolate switch only a drawn isolation, and the row
    // isolates the selection over one that is off.
    it('isolates the selection with none held, and switches one held, drawn or off', () => {
      pressIsolate()
      expect(viewer.isolator.toggleIsolationMode).toHaveBeenCalledTimes(1)
      useStore.setState({isIsolationOff: true})
      pressIsolate()
      expect(viewer.isolator.setIsolationOn).toHaveBeenLastCalledWith(true)
      expect(viewer.isolator.toggleIsolationMode).toHaveBeenCalledTimes(1)
    })

    it('hides the selection with none held, and switches hides held, on or off', () => {
      pressHide()
      expect(viewer.isolator.hideSelectedElements).toHaveBeenCalledTimes(1)
      useStore.setState({hiddenElements: {12: true}})
      pressHide()
      expect(viewer.isolator.setHidesOn).toHaveBeenLastCalledWith(false)
      useStore.setState({hiddenElements: {}, isHidingOff: true})
      pressHide()
      expect(viewer.isolator.setHidesOn).toHaveBeenLastCalledWith(true)
      expect(viewer.isolator.hideSelectedElements).toHaveBeenCalledTimes(1)
    })
  })
})
