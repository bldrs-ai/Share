import {loadForTest} from './load.fixture'


jest.mock('../OPFS/utils', () => ({
  ...jest.requireActual('../OPFS/utils'),
  downloadModel: jest.fn(),
  doesFileExistInOPFS: jest.fn(),
  writeBase64Model: jest.fn(),
  getModelFromOPFS: jest.fn(),
  downloadToOPFS: jest.fn(),
}))

jest.mock('./urls', () => ({
  dereferenceAndProxyDownloadContents: jest.fn(),
  gitHubFileCommit: jest.fn(() => Promise.resolve(null)),
}))


import * as OPFSUtils from '../OPFS/utils'
import {dereferenceAndProxyDownloadContents, gitHubFileCommit} from './urls'


const EPOCH_MS = 1663842627000
const MOCK_BLOB_AB = new ArrayBuffer(8)


/**
 * @return {object}
 */
function makeMockViewer() {
  return {
    IFC: {
      type: 'ifc',
      addIfcModel: jest.fn(),
      loader: {
        parse: jest.fn().mockResolvedValue({
          modelID: 0,
          loadStats: {},
          children: [],
          geometry: undefined,
          isObject3D: true,
        }),
        ifcManager: {
          state: {models: []},
          applyWebIfcConfig: jest.fn().mockResolvedValue(),
          parse: jest.fn().mockResolvedValue({
            modelID: 0,
            loadStats: {},
            children: [],
            geometry: undefined,
            isObject3D: true,
          }),
          setupCoordinationMatrix: jest.fn(),
          ifcAPI: {
            // Slice 5b: parse routes through Conway directly. Empty
            // OpenModel + no-op StreamAllMeshes is enough for the
            // load-pipeline shape these tests verify.
            OpenModel: jest.fn(() => 0),
            StreamAllMeshes: jest.fn(() => {}),
            GetCoordinationMatrix: jest.fn().mockResolvedValue([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
            getStatistics: jest.fn().mockReturnValue({
              getGeometryMemory: jest.fn().mockReturnValue(1024), // eslint-disable-line no-magic-numbers
              getGeometryTime: jest.fn().mockReturnValue(100), // eslint-disable-line no-magic-numbers
              getVersion: jest.fn().mockReturnValue('IFC4'),
              getLoadStatus: jest.fn().mockReturnValue('SUCCESS'),
              getOriginatingSystem: jest.fn().mockReturnValue('Test'),
              getPreprocessorVersion: jest.fn().mockReturnValue('1.0'),
              getParseTime: jest.fn().mockReturnValue(50), // eslint-disable-line no-magic-numbers
              getTotalTime: jest.fn().mockReturnValue(150), // eslint-disable-line no-magic-numbers
            }),
            getConwayVersion: jest.fn().mockReturnValue('1.0.0'),
            properties: {
              getItemProperties: jest.fn(),
              getPropertySets: jest.fn(),
              getSpatialStructure: jest.fn(),
              getIfcType: jest.fn(),
            },
          },
        },
      },
      context: {
        items: {ifcModels: []},
        fitToFrame: jest.fn(),
      },
    },
    // Slice 5d.1: production wires `viewer.ifcLoader` to a
    // ShareIfcLoader. This test exercises the GitHub-fetch /
    // lastModified plumbing — not the IFC parse itself — so a
    // ShareIfcLoader-shaped stub with a settable `.type` and a
    // `.parse` that resolves the loadedModel shape is enough.
    ifcLoader: {
      type: null,
      parse: jest.fn().mockResolvedValue({
        modelID: 0,
        loadStats: {},
        children: [],
        geometry: undefined,
        isObject3D: true,
      }),
    },
  }
}


describe('Loader GitHub lastModifiedGithub integration', () => {
  let mockViewer
  // The page's recents ledger, which the load reaches through `ctx.env`
  // (connections/persistence.ts#recentsLedger; open-t200 slice 3a).
  let recents

  beforeEach(() => {
    jest.clearAllMocks()
    mockViewer = makeMockViewer()
    recents = {loadAll: jest.fn(() => []), updateLastModified: jest.fn()}

    // Fake blob that returns empty array buffer for model parsing
    const mockFile = Object.assign(
      new Blob(['not-part-21'], {type: 'application/octet-stream'}),
      {arrayBuffer: jest.fn().mockResolvedValue(MOCK_BLOB_AB)},
    )

    // downloadModel calls onLastModifiedGithub synchronously then resolves
    OPFSUtils.downloadModel.mockImplementation(
      (_url, _sha, _fp, _commit, _owner, _repo, _branch, _setFile, _onProgress, onLastModifiedGithub) => {
        if (onLastModifiedGithub) {
          onLastModifiedGithub(EPOCH_MS)
        }
        return Promise.resolve(mockFile)
      },
    )

    OPFSUtils.doesFileExistInOPFS.mockResolvedValue(true)

    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'https://github.com/owner/repo/raw/main/model.ifc',
      'sha123',
      false,
      false,
    ])
  })

  it('updates the recents entry\'s lastModified with correct sharePath and epoch ms', async () => {
    await loadForTest(
      'https://github.com/owner/repo/main/model.ifc',
      mockViewer,
      jest.fn(),
      true,
      jest.fn(),
      'token123',
      {recents},
    )

    expect(recents.updateLastModified).toHaveBeenCalledWith(
      '/share/v/gh/owner/repo/main/model.ifc',
      EPOCH_MS,
    )
  })

  it('hands the OPFS worker the commit the page asked for, so the worker asks GitHub nothing', async () => {
    const commit = {hash: 'commit123', date: EPOCH_MS}
    gitHubFileCommit.mockResolvedValue(commit)
    await loadForTest(
      'https://github.com/owner/repo/main/model.ifc',
      mockViewer,
      jest.fn(),
      true,
      jest.fn(),
      'token123',
      {recents},
    )

    // The question useGithubLastModified asks too (net/github/keptReads.js).
    expect(gitHubFileCommit).toHaveBeenCalledWith('owner', 'repo', 'main', 'model.ifc', 'token123')
    expect(OPFSUtils.downloadModel.mock.calls[0][3]).toBe(commit)
  })

  it('leaves the recents entry alone when onLastModifiedGithub is not fired', async () => {
    OPFSUtils.downloadModel.mockImplementation(
      (_url, _sha, _fp, _commit, _owner, _repo, _branch, _setFile, _onProgress, _onLastModifiedGithub) =>
        Promise.resolve(
          Object.assign(
            new Blob(['not-part-21'], {type: 'application/octet-stream'}),
            {arrayBuffer: jest.fn().mockResolvedValue(MOCK_BLOB_AB)},
          ),
        ),
    )

    await loadForTest(
      'https://github.com/owner/repo/main/model.ifc',
      mockViewer,
      jest.fn(),
      true,
      jest.fn(),
      'token123',
      {recents},
    )

    expect(recents.updateLastModified).not.toHaveBeenCalled()
  })
})
