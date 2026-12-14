import useStore from '../../store/useStore'
import {TOOL_CUT, TOOL_HIDE, TOOL_ISOLATE, TOOL_WALK, onTools, turnToolOff} from './viewToolsState'


const mockNoteUserDisplayChange = jest.fn()
jest.mock('../../Components/Share/viewLink', () => ({
  ...jest.requireActual('../../Components/Share/viewLink'),
  noteUserDisplayChange: () => mockNoteUserDisplayChange(),
}))
const mockResetState = jest.fn()
jest.mock('../../Components/CutPlane/CutPlaneMenu', () => ({
  __esModule: true,
  default: () => null,
  resetState: (...args) => mockResetState(...args),
}))


const IDLE = {isTempIsolationModeOn: false, hiddenElements: {}, cutPlanes: [], walkMode: 'off'}


describe('viewToolsState', () => {
  describe('onTools', () => {
    it('is empty while no tool is on', () => {
      expect(onTools(IDLE)).toEqual([])
    })

    it('names each tool that is on, in the bar\'s order', () => {
      expect(onTools({
        ...IDLE,
        hiddenElements: {12: true},
        cutPlanes: [{direction: 'x', offset: 0}],
        walkMode: 'walking',
      })).toEqual([TOOL_HIDE, TOOL_CUT, TOOL_WALK])
    })

    it('counts hidden elements only while one is hidden now', () => {
      expect(onTools({...IDLE, hiddenElements: {12: false}})).toEqual([])
      expect(onTools({...IDLE, hiddenElements: {12: false, 13: true}})).toEqual([TOOL_HIDE])
    })

    it('counts placing a walker as walk being on', () => {
      expect(onTools({...IDLE, walkMode: 'placing'})).toEqual([TOOL_WALK])
    })

    it('during isolation leaves out cut planes, as ElementsControl does, and keeps hidden elements (#2546)', () => {
      expect(onTools({
        ...IDLE,
        isTempIsolationModeOn: true,
        hiddenElements: {12: true},
        cutPlanes: [{direction: 'x', offset: 0}],
        walkMode: 'walking',
      })).toEqual([TOOL_ISOLATE, TOOL_HIDE, TOOL_WALK])
    })
  })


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
        isolator: {toggleIsolationMode: jest.fn(), unHideAllElements: jest.fn(), hideSelectedElements: jest.fn()},
      }
      walkController = {mode: 'walking', exit: jest.fn(), startPlacing: jest.fn()}
      useStore.setState({viewer, walkController})
    })

    afterAll(() => {
      useStore.setState(initial, true)
    })

    it('leaves isolation and notes the user\'s display change, as ElementsControl\'s Isolate', () => {
      turnToolOff(TOOL_ISOLATE)
      expect(viewer.isolator.toggleIsolationMode).toHaveBeenCalledTimes(1)
      expect(mockNoteUserDisplayChange).toHaveBeenCalledTimes(1)
    })

    it('shows every hidden element and notes the change, as Show all', () => {
      turnToolOff(TOOL_HIDE)
      expect(viewer.isolator.unHideAllElements).toHaveBeenCalledTimes(1)
      expect(mockNoteUserDisplayChange).toHaveBeenCalledTimes(1)
    })

    it('clears the cut planes as CutPlaneMenu\'s Clear all, with the store\'s setters', () => {
      turnToolOff(TOOL_CUT)
      const {setCutPlaneDirections, setIsCutPlaneActive} = useStore.getState()
      expect(mockResetState).toHaveBeenCalledWith(viewer, setCutPlaneDirections, setIsCutPlaneActive)
      expect(mockNoteUserDisplayChange).not.toHaveBeenCalled()
    })

    it('stops walking, as the person button does', () => {
      turnToolOff(TOOL_WALK)
      expect(walkController.exit).toHaveBeenCalledTimes(1)
      expect(walkController.startPlacing).not.toHaveBeenCalled()
    })
  })
})
