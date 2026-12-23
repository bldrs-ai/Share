import {deleteUploadFromOPFS, saveDnDFileToOpfs} from '../OPFS/utils'
import {addRecentFileEntry, setPendingModelNameUpdate} from '../connections/persistence'
import {registerInMemoryUpload} from '../loader/inMemoryUploads'
import useStore from '../store/useStore'
import {navigateToInMemoryModel, navigateToModel} from './navigate'
import modelKeyOfPath from '../routes/modelKeyOfPath'
import {getModelSessionHost, resetModelSessionHostForTest} from '../session/modelSession'
import {canOpenGeneratedModel, openGeneratedModel, registerModelNavigator, routeToAppModel} from './openGeneratedModel'


jest.mock('../OPFS/utils', () => ({
  checkOPFSAvailability: jest.fn(() => Promise.resolve(true)),
  deleteUploadFromOPFS: jest.fn(() => Promise.resolve()),
  saveDnDFileToOpfs: jest.fn((file, type, onWritten) => onWritten(`stored.${type}`)),
}))
jest.mock('../connections/persistence', () => ({
  addRecentFileEntry: jest.fn(),
  setPendingModelNameUpdate: jest.fn(),
}))
jest.mock('../loader/inMemoryUploads', () => ({registerInMemoryUpload: jest.fn(() => 'held.step')}))
jest.mock('./navigate', () => ({navigateToModel: jest.fn(), navigateToInMemoryModel: jest.fn()}))


describe('app/openGeneratedModel', () => {
  const navigate = jest.fn()
  const file = new File(['ISO-10303-21;'], 'Bracket.step')
  let unregister

  beforeEach(() => {
    jest.clearAllMocks()
    useStore.setState({isOpfsAvailable: true})
    unregister = registerModelNavigator(navigate, '/share')
  })
  afterEach(() => unregister())

  it('opens a generated file as a drop does: stored, in recents, at its local-only path', async () => {
    await expect(openGeneratedModel(file, 'step')).resolves.toBe('stored.step')
    expect(saveDnDFileToOpfs).toHaveBeenCalledWith(file, 'step', expect.any(Function), expect.any(Function))
    expect(navigateToModel).toHaveBeenCalledWith('/share/v/local-only/stored.step', navigate)
    expect(addRecentFileEntry).toHaveBeenCalledWith(expect.objectContaining({id: 'stored.step', source: 'local', name: 'Bracket.step'}))
  })

  // Recents keeps a few entries per source: an app's models must not push
  // the user's own files out.
  it('leaves Recents alone for a model that is not to be listed, and still opens it', async () => {
    await expect(openGeneratedModel(file, 'step', {isListedInRecents: false})).resolves.toBe('stored.step')
    expect(navigateToModel).toHaveBeenCalledWith('/share/v/local-only/stored.step', navigate)
    expect(addRecentFileEntry).not.toHaveBeenCalled()
    expect(setPendingModelNameUpdate).not.toHaveBeenCalled()
  })

  it('holds it in memory without OPFS', async () => {
    useStore.setState({isOpfsAvailable: false})
    await expect(openGeneratedModel(file, 'step')).resolves.toBe('held.step')
    expect(registerInMemoryUpload).toHaveBeenCalledWith(file, 'step')
    expect(navigateToInMemoryModel).toHaveBeenCalledWith('/share/v/local-only/held.step', navigate)
  })

  it('opens nothing, and deletes the stored copy, when stopped during the write', async () => {
    await expect(openGeneratedModel(file, 'step', {shouldCommit: () => false})).resolves.toBeNull()
    expect(deleteUploadFromOPFS).toHaveBeenCalledWith('stored.step')
    expect(navigateToModel).not.toHaveBeenCalled()
    expect(addRecentFileEntry).not.toHaveBeenCalled()
  })

  it('calls beforeOpen once, right before it navigates, on either path, and never when stopped', async () => {
    const order = []
    navigateToModel.mockImplementationOnce(() => order.push('navigate'))
    const beforeOpen = jest.fn(() => order.push('beforeOpen'))
    await openGeneratedModel(file, 'step', {beforeOpen})
    expect(order).toEqual(['beforeOpen', 'navigate'])
    useStore.setState({isOpfsAvailable: false})
    await openGeneratedModel(file, 'step', {beforeOpen})
    expect(beforeOpen).toHaveBeenCalledTimes(2)
    await openGeneratedModel(file, 'step', {beforeOpen, shouldCommit: () => false})
    useStore.setState({isOpfsAvailable: true})
    await openGeneratedModel(file, 'step', {beforeOpen, shouldCommit: () => false})
    expect(beforeOpen).toHaveBeenCalledTimes(2)
  })

  it('opens nothing from memory either when stopped', async () => {
    useStore.setState({isOpfsAvailable: false})
    await expect(openGeneratedModel(file, 'step', {shouldCommit: () => false})).resolves.toBeNull()
    expect(registerInMemoryUpload).not.toHaveBeenCalled()
  })

  it('refuses without a mounted viewer, and an old unregister leaves a newer registration', async () => {
    const second = registerModelNavigator(jest.fn(), '/share')
    unregister()
    expect(canOpenGeneratedModel()).toBe(true)
    second()
    expect(canOpenGeneratedModel()).toBe(false)
    await expect(openGeneratedModel(file, 'step')).rejects.toThrow('no viewer is mounted')
  })

  describe('routeToAppModel', () => {
    const PATH = '/share/v/app/events/pyramid.obj'
    afterEach(() => resetModelSessionHostForTest())

    it('closes the session held for the address, and no other, before it navigates', () => {
      // Whether a left session is kept is the host's (the workspace); that a
      // kept one then shows the new model is AppLiveModel.spec.ts's, in the
      // new shell. Here: which session is asked to close, and when.
      const close = jest.spyOn(getModelSessionHost(), 'close')
      navigateToInMemoryModel.mockImplementationOnce(() => expect(close).toHaveBeenCalledTimes(1))

      routeToAppModel('/v/app/events/pyramid.obj')

      expect(close).toHaveBeenCalledWith(modelKeyOfPath(PATH))
      expect(close).toHaveBeenCalledTimes(1)
      expect(navigateToInMemoryModel).toHaveBeenCalledWith(PATH, navigate)
    })

    it('with nothing kept, just navigates', () => {
      routeToAppModel('/v/app/events/pyramid.obj')
      expect(navigateToInMemoryModel).toHaveBeenCalledWith(PATH, navigate)
    })
  })
})
