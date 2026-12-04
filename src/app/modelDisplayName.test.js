import {addRecentFileEntry, loadAllRecentFiles, setPendingModelNameUpdate} from '../connections/persistence'
import {labelForModelPath, recordRecentModelTitle} from './modelDisplayName'


describe('app/modelDisplayName', () => {
  beforeEach(() => localStorage.clear())

  // Owner's preview test of #2448: a model dropped on the canvas and left
  // mid-load, for a sample, was listed under the sample's name. The name
  // read from a model went to whichever entry the last open had marked.
  it('records a model\'s name on its own recents entry, not on the entry of an open left before its model was up', () => {
    const dropped = '/share/v/local-only/0a1b2c3d.ifc'
    addRecentFileEntry({id: '0a1b2c3d.ifc', source: 'local', name: 'mine.ifc', lastModifiedUtc: null, sharePath: dropped})
    setPendingModelNameUpdate('0a1b2c3d.ifc')

    // The sample opened meanwhile, whose name is read first.
    recordRecentModelTitle('/share/v/gh/org/repo/main/sample.step', 'Sample_Assembly')
    expect(labelForModelPath(dropped)).toBe('mine.ifc')

    // The dropped model, shown at last: its own name, once.
    recordRecentModelTitle(dropped, 'Dropped Building')
    expect(labelForModelPath(dropped)).toBe('Dropped Building')
    recordRecentModelTitle(dropped, 'Something else')
    expect(loadAllRecentFiles().find((entry) => entry.id === '0a1b2c3d.ifc').modelTitle).toBe('Dropped Building')
  })
})
