import {ModelSessionHost} from '../session/modelSession'
import {storeStatePort} from '../store/statePort'
import {RootBinding} from './rootBinding'


/**
 * @return {object} a viewer double: what the binding calls, recorded
 */
function makeViewer() {
  let attached = null
  return {
    attach: jest.fn((root) => {
      attached = root
      return Promise.resolve()
    }),
    detach: jest.fn((root) => {
      if (root !== attached) {
        return null
      }
      attached = null
      return {camera: null, planes: [], visibility: null}
    }),
    get attached() {
      return attached
    },
  }
}


describe('Containers/RootBinding', () => {
  let host
  beforeEach(() => {
    host = new ModelSessionHost({
      onForget: () => undefined,
      makeReport: () => null,
      engineHost: {acquire: jest.fn(), portFor: jest.fn()},
    })
  })

  afterEach(() => {
    window.ondblclick = null
    window.onkeydown = null
  })

  it('shows the session\'s root with the store as its state, and takes it down when the session closes', () => {
    const session = host.open('A')
    const viewer = makeViewer()
    const binding = new RootBinding(session, viewer)
    const ondblclick = () => null
    binding.bindWindowHandler('ondblclick', ondblclick)
    expect(viewer.attach).toHaveBeenCalledWith(session.root, expect.objectContaining({statePort: storeStatePort}))
    expect(window.ondblclick).toBe(ondblclick)
    expect(binding.isFor(session, viewer)).toBe(true)

    host.open('B')

    expect(viewer.detach).toHaveBeenCalledWith(session.root)
    expect(viewer.attached).toBeNull()
    expect(window.ondblclick).toBeNull()
    expect(binding.isFor(session, viewer)).toBe(false)
    expect(session.viewState).toEqual({camera: null, planes: [], visibility: null})
  })

  it('takes the root down before a new run frees it, and a new binding shows it again', () => {
    const session = host.open('A')
    const viewer = makeViewer()
    const binding = new RootBinding(session, viewer)
    let attachedAtFree = 'unset'
    session.onClosing(() => {
      attachedAtFree = viewer.attached
    })
    session.beginLoad({isAbortable: true})
    // The binding listened first, so the root was detached by the time any
    // later listener (and the session's dispose after them) ran.
    expect(attachedAtFree).toBeNull()
    expect(binding.isFor(session, viewer)).toBe(false)
    new RootBinding(session, viewer)
    expect(viewer.attached).toBe(session.root)
  })

  it('leaves a window handler alone once something else has replaced it', () => {
    const session = host.open('A')
    const binding = new RootBinding(session, makeViewer())
    binding.bindWindowHandler('onkeydown', () => 'A')
    const ofB = () => 'B'
    window.onkeydown = ofB
    binding.unbind()
    binding.unbind()
    expect(window.onkeydown).toBe(ofB)
    // Unbound, it binds nothing more.
    binding.bindWindowHandler('ondblclick', () => 'late')
    expect(window.ondblclick).toBeNull()
  })
})
