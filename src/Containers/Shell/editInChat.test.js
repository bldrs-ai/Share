import useStore from '../../store/useStore'
import {resetMentionRequests, takeMentionRequests} from '../../Components/Bot/chatMentions'
import {loadFixture} from '../../tools/tools.fixture'
import {EDIT_TEMPLATE, canEditInChat, editInChat} from './editInChat'


jest.mock('../../viewer/ShareViewer', () => ({}))
jest.mock('postprocessing', () => ({BlendFunction: {SCREEN: 1}}))


// The fixture's wall (tools.fixture.js makeTree).
const WALL_ID = 100
// Any non-null object stands for an installed context: these rules only
// ask whether there is one (the model session installs it, session/edit/modelEditing.js).
const CONTEXT = {backend: {}}


describe('Containers/Shell/editInChat', () => {
  beforeEach(async () => {
    await loadFixture()
    resetMentionRequests()
    useStore.setState({
      editContext: CONTEXT, isBotVisible: false, isChatMinimized: true,
      selectedElements: [`${WALL_ID}`], selectedAnchorIds: [`${WALL_ID}`],
      selectedElement: {expressID: WALL_ID},
    })
  })

  afterEach(() => {
    resetMentionRequests()
    useStore.setState({editContext: null, isBotVisible: false, selectedElements: [], selectedAnchorIds: []})
  })

  it('is offered for one selected element of a model with an edit context', () => {
    expect(canEditInChat(useStore.getState())).toBe(true)
    expect(canEditInChat({...useStore.getState(), editContext: null})).toBe(false)
    expect(canEditInChat({...useStore.getState(), selectedElements: ['100', '102']})).toBe(false)
    expect(canEditInChat({...useStore.getState(), selectedElements: []})).toBe(false)
  })

  it('opens the chat with Edit <mention>: for the composer', () => {
    expect(editInChat(useStore.getState(), 'Wall A')).toBe(true)
    expect(takeMentionRequests()).toEqual([{label: 'Wall A', ref: 'e100', ...EDIT_TEMPLATE}])
    const {isBotVisible, isChatMinimized} = useStore.getState()
    expect(isBotVisible).toBe(true)
    expect(isChatMinimized).toBe(false)
  })

  it('does nothing without a context, or without a name to mention', () => {
    useStore.setState({editContext: null})
    expect(editInChat(useStore.getState(), 'Wall A')).toBe(false)
    useStore.setState({editContext: CONTEXT})
    expect(editInChat(useStore.getState(), '')).toBe(false)
    expect(takeMentionRequests()).toEqual([])
    expect(useStore.getState().isBotVisible).toBe(false)
  })
})
