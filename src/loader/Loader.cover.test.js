/* eslint-disable no-magic-numbers, require-await */
// Gap-filling tests for Loader.js. These complement Loader.test.js (which
// does end-to-end load tests against real fixture files) by targeting the
// unit-level error paths and small helpers that the main tests don't
// reach. Axios and the OPFS utilities are mocked so we can force specific
// error shapes.

import {captureException, captureMessage} from '@sentry/react'
import axios from 'axios'
import {getConwayDirectLogs} from '../../tools/jest/conwayDirectLogCapture'
import {
  deleteFileFromOPFS,
  doesFileExistInOPFS,
  doesUploadExistInOPFS,
  downloadToOPFS,
  downloadModel,
  getModelFromOPFS,
} from '../OPFS/utils'
import {UploadNotInBrowserError} from '../OPFS/messages'
import ShareIfcLoader from './ShareIfcLoader'
import {addModelToRoot, createModelRoot} from '../model/loadEvents'
import {Group} from 'three'
import {ConwayEngine} from '../engine/ConwayEngine'
import {installTestEngineHost} from '../engine/engineHost.fixture'
import {constructUploadedBlobPath, NotFoundError} from './Loader'
import {loadForTest, makeTestState} from './load.fixture'
import {dereferenceAndProxyDownloadContents} from './urls'
import {gtagEvent} from '../privacy/analytics'


jest.mock('axios')
jest.mock('../privacy/analytics', () => ({...jest.requireActual('../privacy/analytics'), gtagEvent: jest.fn()}))
jest.mock('@sentry/react', () => ({
  ...jest.requireActual('@sentry/react'),
  captureMessage: jest.fn(),
  captureException: jest.fn(),
}))

// Mock OPFS utils so we can steer the isOpfsAvailable=true path without
// needing a real worker or cache.
jest.mock('../OPFS/utils', () => ({
  getModelFromOPFS: jest.fn(),
  downloadToOPFS: jest.fn(),
  downloadModel: jest.fn(),
  doesFileExistInOPFS: jest.fn(),
  doesUploadExistInOPFS: jest.fn(),
  writeBase64Model: jest.fn(),
  deleteFileFromOPFS: jest.fn(),
  readModelByPathFromOPFS: jest.fn(),
}))

// Mock urls.js so we can force specific dereference results (and avoid
// parseUrl's real MSW expectations).
jest.mock('./urls', () => ({
  dereferenceAndProxyDownloadContents: jest.fn(),
  gitHubFileCommit: jest.fn(() => Promise.resolve(null)),
}))


/**
 * Build a minimal viewer stub that satisfies the non-IFC path through
 * load(): `viewer.IFC.loader.ifcManager`, a `.type` slot for the loader to tag, and a `viewer.ifcLoader`
 * placeholder so `findLoader`'s `case 'ifc'` arm can set `.type` on it
 * before any IFC-specific test wires a real ShareIfcLoader.
 *
 * @return {object}
 */
function makeViewerStub() {
  return {
    IFC: {
      type: null,
      addIfcModel: jest.fn(),
      loader: {
        ifcManager: {state: {models: []}},
      },
    },
    ifcLoader: {type: null},
  }
}


/**
 * Viewer whose Conway API can optionally parse an OPFS File via
 * OpenModelStream. Parse rejects after Loader has hashed so the
 * hash/buffering spies stay observable.
 *
 * @param {object} [opts]
 * @param {boolean} [opts.streamOpen]
 * @return {object}
 */
function makeIfcViewer({streamOpen = false} = {}) {
  const ifcAPI = {
    OpenModel: jest.fn(() => {
      throw new Error('open failed')
    }),
    StreamAllMeshes: jest.fn(),
    GetCoordinationMatrix: jest.fn().mockResolvedValue(new Array(16).fill(0)),
    getStatistics: jest.fn().mockReturnValue({
      getGeometryMemory: () => 0,
      getGeometryTime: () => 0,
      getVersion: () => 'IFC4',
      getLoadStatus: () => 'SUCCESS',
      getOriginatingSystem: () => 'test',
      getPreprocessorVersion: () => '1.0',
      getParseTime: () => 0,
      getTotalTime: () => 0,
    }),
    getConwayVersion: () => '1.0.0',
  }
  if (streamOpen) {
    ifcAPI.OpenModelStream = jest.fn(() => {
      throw new Error('stream open failed')
    })
    ifcAPI.ExtractGeometryBatchAsync = jest.fn()
  }
  const ifc = {
    type: null,
    ifcLastError: null,
    addIfcModel: jest.fn(),
    loader: {
      parse: jest.fn(),
      ifcManager: {
        state: {models: []},
        applyWebIfcConfig: jest.fn().mockResolvedValue(),
        setupCoordinationMatrix: jest.fn(),
        ifcAPI,
      },
    },
    context: {
      items: {ifcModels: []},
      fitToFrame: jest.fn(),
    },
  }
  return {
    IFC: ifc,
    ifcLoader: new ShareIfcLoader(withViewerEngine(ifc, ifcAPI)),
  }
}


// Part-21 header fixtures. `canOpenFromStore` decides the store path by handing
// conway's own `ModelFormatDetector` the file's first 64 KiB, so these need
// real headers: filler bytes detect as no format and buffer for a reason the
// test did not intend to exercise. Note that the trailing `DATA;` and
// `END-ISO-10303-21;` are load-bearing, not decoration — conway's header
// parser only reports a schema once it has reached `ENDSEC;` then `DATA;`, so
// trimming the fixture to the header alone would silently flip every
// store-path test below to the buffering path.
/**
 * @param {string} schema the FILE_SCHEMA value, e.g. 'IFC4'
 * @return {string} a minimal ISO-10303-21 header declaring it
 */
function part21(schema) {
  return `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('t','',(''),(''),'','','');
FILE_SCHEMA(('${schema}'));
ENDSEC;
DATA;
ENDSEC;
END-ISO-10303-21;
`
}


const IFC_SOURCE = part21('IFC4')
const STEP_SOURCE = part21('AUTOMOTIVE_DESIGN')


/** MockBlob with an arrayBuffer() that yields the given bytes. */
class MockFile {
  /** @param {ArrayBuffer|Uint8Array|string} content */
  constructor(content) {
    this.content = content
  }

  /** @return {Uint8Array} */
  bytes_() {
    if (typeof this.content === 'string') {
      return new TextEncoder().encode(this.content)
    }
    if (this.content instanceof Uint8Array) {
      return this.content
    }
    return new Uint8Array(this.content)
  }

  /** @return {number} */
  get size() {
    return this.bytes_().byteLength
  }

  /**
   * @param {number} start
   * @param {number} [end]
   * @return {MockFile}
   */
  slice(start, end = this.size) {
    return new MockFile(this.bytes_().subarray(start, end))
  }

  /** @return {Promise<ArrayBuffer>} */
  async arrayBuffer() {
    const bytes = this.bytes_()
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  }
}


/**
 * The loader's arguments, with a real ConwayEngine wrapping `ifcAPI` (a stub)
 * on the viewer's IFC namespace, as Containers/viewer.js gives ShareIfc its
 * own, so Loader.js#canOpenFromStore sees it; and an engine host that makes
 * every load's engine over the same stub (installTestEngineHost), since the
 * host makes each load's engine (open-t200 slice 1b).
 *
 * @param {object} ifc the `viewer.IFC` stub
 * @param {object} ifcAPI the Conway IfcAPI stub
 * @return {object} `{ifc}`
 */
function withViewerEngine(ifc, ifcAPI) {
  ifc.engine = new ConwayEngine({ifcAPI})
  installTestEngineHost({ifcAPI})
  return {ifc}
}

describe('Loader exported helpers', () => {
  describe('NotFoundError', () => {
    it('is an Error subclass with name "NotFoundError"', () => {
      const err = new NotFoundError('missing')
      expect(err).toBeInstanceOf(Error)
      expect(err).toBeInstanceOf(NotFoundError)
      expect(err.name).toBe('NotFoundError')
      expect(err.message).toBe('missing')
    })

    it('has a stack trace', () => {
      expect(typeof new NotFoundError('x').stack).toBe('string')
    })
  })


  describe('constructUploadedBlobPath', () => {
    // jsdom window.location defaults to http://localhost/
    it('produces a blob URL using the current window.location origin and the final path segment', () => {
      const blobPath = constructUploadedBlobPath('abcd-1234')
      expect(blobPath.startsWith('blob:http://localhost')).toBe(true)
      expect(blobPath.endsWith('/abcd-1234')).toBe(true)
    })

    it('uses only the final path segment when given a nested path', () => {
      const blobPath = constructUploadedBlobPath('folder/sub/file-uuid')
      expect(blobPath.endsWith('/file-uuid')).toBe(true)
      expect(blobPath.includes('folder/sub')).toBe(false)
    })

    // codex on #2442: an authenticated Drive file arrives as CadView's
    // object URL; `new URL` gives it protocol `blob:` and no hostname.
    it('returns an object URL as it is (an authenticated Drive file)', () => {
      const objectUrl = 'blob:https://share.example/9f1c2b7e-1111-4222-8333-444455556666'
      expect(constructUploadedBlobPath(objectUrl)).toBe(objectUrl)
    })

    it('takes the origin off a route\'s download URL, not the page', () => {
      expect(constructUploadedBlobPath('https://share.example:8080/share/v/u/abcd-1234.ifc'))
        .toBe('blob:https://share.example:8080/abcd-1234.ifc')
    })
  })
})


// `ShareIfcLoader#parse` logs the parse failure through the `[conwayDirect]`
// channel before rethrowing, so every rejection-based case below emits one by
// design. The jest setup buffers that channel instead of printing it
// (PLAYBOOK §"Keep the test console clean" move 2); assert on the buffer
// rather than ignoring it, so a diagnostic that is NOT one of these induced
// failures fails the test instead of passing unnoticed.
const EXPECTED_LOADER_ERRORS = /open failed|is not a function/i


/**
 * Every `[conwayDirect]` line a test produced must be one of the failures that
 * test induced. Call from an afterEach.
 *
 * This is a NEGATIVE guard only — it catches an unexpected diagnostic, and an
 * empty buffer passes it by running zero assertions. That is correct here (most
 * tests induce no parse failure and should log nothing) but it means this
 * cannot notice the diagnostic disappearing. {@link expectInducedLoaderError}
 * is the positive half; the two are not interchangeable.
 */
function expectOnlyInducedLoaderErrors() {
  for (const {text} of getConwayDirectLogs()) {
    expect(text).toMatch(EXPECTED_LOADER_ERRORS)
  }
}


/**
 * A `[conwayDirect]` diagnostic was actually captured for this test, and it is
 * one of the failures the test induced.
 *
 * Call from the five tests whose mocked parse throws. Without it the suite has
 * no assertion that the channel emits at all: `ShareIfcLoader#parse` logs
 * through `conwayDirectError` and then rethrows, so the rejection these tests
 * await is raised by the rethrow and satisfied whether or not anything was
 * logged. Silence the channel — or break the jest capture — and every one of
 * them stays green while the diagnostic it exists to protect is gone.
 * (codex, PR #1789.)
 */
function expectInducedLoaderError() {
  const logs = getConwayDirectLogs()
  expect(logs.length).toBeGreaterThan(0)
  expect(logs.some(({text}) => EXPECTED_LOADER_ERRORS.test(text))).toBe(true)
}


describe('load() with isOpfsAvailable=false (axios path)', () => {
  afterEach(expectOnlyInducedLoaderErrors)

  let viewer
  let onProgress
  let setOpfsFile

  beforeEach(() => {
    axios.get.mockReset()
    dereferenceAndProxyDownloadContents.mockReset()
    downloadToOPFS.mockReset()
    downloadModel.mockReset()

    viewer = makeViewerStub()
    onProgress = jest.fn()
    setOpfsFile = jest.fn()
  })


  it('downloads via axios when OPFS is not available', async () => {
    // Path is http-hosted → goes through dereferenceAndProxyDownloadContents.
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'https://example.com/cube.stl',
      '',
      false,
      false,
    ])
    // STL is binary, so axios returns an ArrayBuffer.
    const stlContent = new Uint8Array([0, 1, 2, 3]).buffer
    axios.get.mockResolvedValue({data: stlContent})

    // Trigger the axios path. The test will throw inside readModel (since
    // four bytes aren't a real STL), so we just assert that axios was
    // called with the dereferenced URL and responseType:'arraybuffer'.
    await expect(
      loadForTest('https://example.com/cube.stl', viewer, onProgress, false, setOpfsFile, ''),
    ).rejects.toThrow()

    expect(axios.get).toHaveBeenCalledTimes(1)
    const [url, options] = axios.get.mock.calls[0]
    expect(url).toBe('https://example.com/cube.stl')
    expect(options.responseType).toBe('arraybuffer')
  })


  it('requests text when the format is text-based', async () => {
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'https://example.com/model.obj',
      '',
      false,
      false,
    ])
    axios.get.mockResolvedValue({data: 'v 0 0 0\nv 1 0 0\nv 0 1 0\n'})

    // OBJ is text; we only care that axios was called with
    // responseType:'text'. The load itself may succeed or fail depending
    // on downstream parsing — either way is acceptable for this branch.
    try {
      await loadForTest('https://example.com/model.obj', viewer, onProgress, false, setOpfsFile, '')
    } catch (_) {
      // ignore
    }

    expect(axios.get.mock.calls[0][1].responseType).toBe('text')
  })


  it('converts a 404 from axios into NotFoundError', async () => {
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'https://example.com/missing.obj',
      '',
      false,
      false,
    ])
    axios.get.mockRejectedValue({
      response: {status: 404, data: 'not found'},
    })

    await expect(
      loadForTest('https://example.com/missing.obj', viewer, onProgress, false, setOpfsFile, ''),
    ).rejects.toBeInstanceOf(NotFoundError)
  })


  it('wraps non-404 axios server errors with the status in the message', async () => {
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'https://example.com/boom.obj',
      '',
      false,
      false,
    ])
    axios.get.mockRejectedValue({
      response: {status: 500, data: 'oops'},
    })

    await expect(
      loadForTest('https://example.com/boom.obj', viewer, onProgress, false, setOpfsFile, ''),
    ).rejects.toThrow(/status\(500\)/)
  })


  it('throws a "no response" error when axios reports a request without a response', async () => {
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'https://example.com/dead.obj',
      '',
      false,
      false,
    ])
    axios.get.mockRejectedValue({request: {}}) // no response field

    await expect(
      loadForTest('https://example.com/dead.obj', viewer, onProgress, false, setOpfsFile, ''),
    ).rejects.toThrow(/No response received/)
  })


  it('throws a generic "failed to fetch" error on an unspecific axios failure', async () => {
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'https://example.com/weird.obj',
      '',
      false,
      false,
    ])
    axios.get.mockRejectedValue(new Error('cold'))

    await expect(
      loadForTest('https://example.com/weird.obj', viewer, onProgress, false, setOpfsFile, ''),
    ).rejects.toThrow(/Failed to fetch/)
  })


  it('reports download progress through onProgress when axios fires onDownloadProgress', async () => {
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'https://example.com/cube.stl',
      '',
      false,
      false,
    ])
    axios.get.mockImplementation(async (_url, options) => {
      // Simulate axios reporting progress mid-download.
      options.onDownloadProgress({loaded: 1024 * 1024 * 2.5})
      return {data: new ArrayBuffer(8)}
    })

    await expect(
      loadForTest('https://example.com/cube.stl', viewer, onProgress, false, setOpfsFile, ''),
    ).rejects.toThrow() // readModel will still fail on junk bytes

    // "2.50 MB" is the megabyte-formatted progress message.
    expect(onProgress).toHaveBeenCalledWith('2.50 MB')
  })
})


describe('load() error/edge paths with OPFS enabled', () => {
  afterEach(expectOnlyInducedLoaderErrors)

  let viewer
  let onProgress
  let setOpfsFile

  beforeEach(() => {
    axios.get.mockReset()
    dereferenceAndProxyDownloadContents.mockReset()
    downloadToOPFS.mockReset()
    downloadModel.mockReset()
    deleteFileFromOPFS.mockReset()
    doesFileExistInOPFS.mockReset()

    viewer = makeViewerStub()
    onProgress = jest.fn()
    setOpfsFile = jest.fn()
  })


  it('clears the previous load\'s glbArtifact before anything can fail', async () => {
    // The Export section reads this slot to find the OPFS file to download.
    // A load that fails (or that never produces an artifact) must not leave
    // the PREVIOUS model's artifact behind, or the dialog offers a download
    // of a model the user has navigated away from
    // (design/new/glb-export-premium.md §1.2).
    const state = makeTestState()
    state.set({glbArtifact: {
      cacheKeyArgs: {ns1: 'gh-old', ns2: 'repo', ns3: 'main', sourcePath: 'old.ifc', sourceHash: 'sha'},
      schemaVer: '0.0.0',
      writtenAt: 1,
    }})
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'http:// bad.ifc',
      '',
      false,
      false,
    ])

    await expect(
      loadForTest('http:// bad.ifc', viewer, onProgress, true, setOpfsFile, '', {state}),
    ).rejects.toThrow()

    expect(state.get('glbArtifact')).toBeNull()
  })


  it('throws a descriptive error on an unparseable URL', async () => {
    // Path has a valid extension so findLoader passes, but the string
    // is not a legal URL — `new URL(path)` inside the OPFS branch throws
    // and the error is re-wrapped as "Invalid URL path".
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'http:// bad.ifc',
      '',
      false,
      false,
    ])

    await expect(
      loadForTest('http:// bad.ifc', viewer, onProgress, true, setOpfsFile, ''),
    ).rejects.toThrow(/Invalid URL path/)
  })


  it('routes non-github hosts through downloadToOPFS with the url host', async () => {
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'https://example.com/cube.stl',
      '',
      false,
      false,
    ])
    downloadToOPFS.mockResolvedValue(new MockFile(new Uint8Array(4)))

    // Will still fail inside readModel — we just want to hit the branch
    // and assert the downloadToOPFS args.
    await expect(
      loadForTest('https://example.com/cube.stl', viewer, onProgress, true, setOpfsFile, ''),
    ).rejects.toThrow()

    expect(downloadToOPFS).toHaveBeenCalledTimes(1)
    const args = downloadToOPFS.mock.calls[0]
    expect(args[0]).toBe('https://example.com/cube.stl') // path
    expect(args[2]).toBe('example.com') // pathUrl.host
  })


  it('skips dereferenceAndProxyDownloadContents for locally hosted files when OPFS is disabled', async () => {
    // A path with a leading slash and no http: prefix is "locally hosted"
    // (e.g. served by the dev static server). Loader.js skips the
    // dereference step and feeds the path straight to axios.
    axios.get.mockRejectedValue(new Error('no fixture needed'))

    await expect(
      loadForTest('/index.obj', viewer, onProgress, false, setOpfsFile, ''),
    ).rejects.toThrow()

    expect(dereferenceAndProxyDownloadContents).not.toHaveBeenCalled()
    expect(axios.get).toHaveBeenCalledTimes(1)
    expect(axios.get.mock.calls[0][0]).toBe('/index.obj')
  })


  it('falls back to direct fetch when OPFS download throws (resilience)', async () => {
    // Regression: a Safari InvalidStateError (or any other OPFS failure)
    // used to surface as "Failed to parse model" with no recovery, even
    // though we still had a perfectly good URL to fetch from. Now OPFS is
    // treated as a best-effort cache — on any error in that path, we fall
    // through to the same axios fetch the non-OPFS branch uses.
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'https://raw.example.com/owner/repo/main/model.ifc',
      'abc123sha',
      false,
      false,
    ])
    downloadModel.mockRejectedValue(
      new Error('Error getting file handle for foo: InvalidStateError'))
    axios.get.mockResolvedValue({data: new ArrayBuffer(64)})

    // readModel will still fail on junk bytes; we're asserting the
    // download attempt fell through to axios, not that the model parsed.
    await expect(
      loadForTest('https://github.com/owner/repo/blob/main/model.ifc',
        viewer, onProgress, true, setOpfsFile, ''),
    ).rejects.toThrow()

    expect(downloadModel).toHaveBeenCalledTimes(1)
    expect(axios.get).toHaveBeenCalledTimes(1)
    expect(axios.get.mock.calls[0][0]).toBe('https://raw.example.com/owner/repo/main/model.ifc')
  })


  it('evicts a truncated GitHub part-21 OPFS hit and re-fetches', async () => {
    // GitHub cache HIT keys off remote sha + OPFS existence. A prefix
    // written under that sha (truncate(0) then crash) is otherwise served
    // forever; Conway then reports every tail ref as "not in the index".
    const truncated = new MockFile(
      'ISO-10303-21;\nHEADER;\nFILE_SCHEMA((\'AUTOMOTIVE_DESIGN\'));\nENDSEC;\nDATA;\n#1=X();\n')
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'https://raw.githubusercontent.com/owner/repo/main/Arty_Z7.stp',
      'abc123sha',
      true,
      false,
    ])
    doesFileExistInOPFS.mockResolvedValue(true)
    downloadModel.mockResolvedValue(truncated)
    axios.get.mockResolvedValue({data: new ArrayBuffer(64)})

    await expect(
      loadForTest('https://github.com/owner/repo/blob/main/Arty_Z7.stp',
        viewer, onProgress, true, setOpfsFile, ''),
    ).rejects.toThrow()

    expect(deleteFileFromOPFS).toHaveBeenCalledTimes(1)
    expect(axios.get).toHaveBeenCalledTimes(1)
    expect(axios.get.mock.calls[0][0]).toBe(
      'https://raw.githubusercontent.com/owner/repo/main/Arty_Z7.stp')
  })


  it('does not evict a GitHub OBJ whose header mentions ISO-10303-21', async () => {
    const obj = new MockFile('# exported from ISO-10303-21 STEP\nv 0 0 0\n')
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'https://raw.githubusercontent.com/owner/repo/main/model.obj',
      'abc123sha',
      true,
      false,
    ])
    doesFileExistInOPFS.mockResolvedValue(true)
    downloadModel.mockResolvedValue(obj)

    await loadForTest('https://github.com/owner/repo/blob/main/model.obj',
      viewer, onProgress, true, setOpfsFile, '')

    expect(deleteFileFromOPFS).not.toHaveBeenCalled()
    expect(axios.get).not.toHaveBeenCalled()
  })


  describe('a hosted or external OPFS source that is empty or truncated', () => {
    // Hosted `/share/v/p/index.ifc` resolves to an absolute same-origin URL,
    // so it takes the external branch, keyed `<file>.<host>` under
    // BldrsLocalStorage/V1/Projects. The host never changes, so a 0-byte
    // entry left there was served on every load ("OpenModel returned -1:
    // empty file") until the guard stopped being GitHub-only.
    const url = 'https://example.com/models/index.obj'
    const objText = 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'

    beforeEach(() => {
      dereferenceAndProxyDownloadContents.mockResolvedValue([url, '', false, false])
    })

    it('evicts a 0-byte entry under its own key and loads from the network', async () => {
      downloadToOPFS.mockResolvedValue(new MockFile(''))
      axios.get.mockResolvedValue({data: objText})

      const model = await loadForTest(url, viewer, onProgress, true, setOpfsFile, '')

      expect(model).toBeDefined()
      expect(deleteFileFromOPFS).toHaveBeenCalledTimes(1)
      expect(deleteFileFromOPFS).toHaveBeenCalledWith(
        '/models/index.obj', 'example.com', 'BldrsLocalStorage', 'V1', 'Projects')
      expect(axios.get).toHaveBeenCalledTimes(1)
      expect(axios.get.mock.calls[0][0]).toBe(url)
      // The store must not keep a handle to the evicted entry, or a later
      // "Save" would write the empty file.
      expect(setOpfsFile).toHaveBeenCalledWith(null)
      expect(setOpfsFile).not.toHaveBeenCalledWith(expect.any(MockFile))
    })

    it('evicts a truncated part-21 entry and re-fetches', async () => {
      const ifcUrl = 'https://example.com/index.ifc'
      dereferenceAndProxyDownloadContents.mockResolvedValue([ifcUrl, '', false, false])
      downloadToOPFS.mockResolvedValue(new MockFile(
        'ISO-10303-21;\nHEADER;\nFILE_SCHEMA((\'IFC4\'));\nENDSEC;\nDATA;\n#1=IFCWALL();\n'))
      axios.get.mockResolvedValue({data: new ArrayBuffer(64)})

      // The re-fetched junk still fails to parse; what matters is the
      // eviction and that the bytes came from the network, not OPFS.
      await expect(loadForTest(ifcUrl, viewer, onProgress, true, setOpfsFile, '')).rejects.toThrow()

      expect(deleteFileFromOPFS).toHaveBeenCalledWith(
        '/index.ifc', 'example.com', 'BldrsLocalStorage', 'V1', 'Projects')
      expect(axios.get).toHaveBeenCalledTimes(1)
      expect(axios.get.mock.calls[0][0]).toBe(ifcUrl)
    })

    it('keeps a locally hosted 0-byte entry from being served too', async () => {
      downloadToOPFS.mockResolvedValue(new MockFile(''))
      axios.get.mockResolvedValue({data: objText})

      await loadForTest('/index.obj', viewer, onProgress, true, setOpfsFile, '')

      expect(deleteFileFromOPFS).toHaveBeenCalledWith(
        '/index.obj', 'bldrs-ai', 'BldrsLocalStorage', 'V1', 'Projects')
      expect(axios.get).toHaveBeenCalledTimes(1)
    })

    describe('Sentry reports for the OPFS condition a load fell back from', () => {
      const downloadError = (condition, status) => Object.assign(
        new Error('downloadModelToOPFS: HTTP for /models/private-tower.obj https://example.com/models/private-tower.obj'),
        {opfsCondition: condition, opfsStatus: status, opfsKind: 'external'})

      beforeEach(() => {
        captureMessage.mockClear()
        captureException.mockClear()
        gtagEvent.mockClear()
      })

      it('counts an eviction once in GA, after the re-fetch succeeded, and not in Sentry', async () => {
        downloadToOPFS.mockResolvedValue(new MockFile(''))
        axios.get.mockResolvedValue({data: objText})
        gtagEvent.mockClear()

        await loadForTest(url, viewer, onProgress, true, setOpfsFile, '')

        const opfsEvents = gtagEvent.mock.calls.filter(([name]) => name.startsWith('opfs_'))
        expect(opfsEvents).toEqual([['opfs_source_evicted', {kind: 'external', condition: 'evicted'}]])
        expect(captureMessage).not.toHaveBeenCalled()
        expect(JSON.stringify(opfsEvents)).not.toMatch(/example\.com|index\.obj/)
      })

      it('warns once for a hosted 404 that the direct fetch then got past', async () => {
        downloadToOPFS.mockRejectedValue(downloadError('http-error', 404))
        axios.get.mockResolvedValue({data: objText})

        await loadForTest(url, viewer, onProgress, true, setOpfsFile, '')

        expect(captureMessage).toHaveBeenCalledTimes(1)
        const [, context] = captureMessage.mock.calls[0]
        expect(context.level).toBe('warning')
        expect(context.fingerprint).toEqual(['opfs-source', 'download-failed', 'http-error', 'external'])
        expect(context.tags).toMatchObject({kind: 'external', condition: 'http-error', http_status: '404'})
        expect(gtagEvent.mock.calls.filter(([name]) => name.startsWith('opfs_'))).toEqual([])
        // The worker's text names the file and URL; none of it may reach Sentry.
        expect(JSON.stringify(captureMessage.mock.calls)).not.toMatch(/private-tower|example\.com/)
      })

      it('sends no message when the load fails outright after a failed download', async () => {
        downloadToOPFS.mockRejectedValue(downloadError('http-error', 404))
        axios.get.mockRejectedValue({response: {status: 404}})

        await expect(loadForTest(url, viewer, onProgress, true, setOpfsFile, '')).rejects.toThrow(NotFoundError)

        // CadView's captureException owns this load; a message here would be
        // a second event for one failure.
        expect(captureMessage).not.toHaveBeenCalled()
      })

      it('sends no message when the re-fetch after an eviction fails', async () => {
        downloadToOPFS.mockResolvedValue(new MockFile(''))
        axios.get.mockRejectedValue({response: {status: 404}})

        await expect(loadForTest(url, viewer, onProgress, true, setOpfsFile, '')).rejects.toThrow(NotFoundError)

        expect(captureMessage).not.toHaveBeenCalled()
      })

      it('sends no message when the direct fetch succeeds but readModel then throws', async () => {
        // "Recovered" means a model came out. Junk bytes that fail to parse
        // end in CadView's captureException, so a message here would make one
        // failure two events.
        const ifcUrl = 'https://example.com/index.ifc'
        dereferenceAndProxyDownloadContents.mockResolvedValue([ifcUrl, '', false, false])
        downloadToOPFS.mockResolvedValue(new MockFile(''))
        axios.get.mockResolvedValue({data: new ArrayBuffer(64)})

        await expect(loadForTest(ifcUrl, viewer, onProgress, true, setOpfsFile, '')).rejects.toThrow()

        expect(axios.get).toHaveBeenCalledTimes(1)
        expect(captureMessage).not.toHaveBeenCalled()
      })

      it('sends no message when the direct fetch succeeds but its bytes fail the LFS check', async () => {
        downloadToOPFS.mockRejectedValue(downloadError('http-error', 404))
        axios.get.mockResolvedValue({data: 'version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 12345\n'})

        await expect(loadForTest(url, viewer, onProgress, true, setOpfsFile, '')).rejects.toThrow(/Git LFS/)

        expect(captureMessage).not.toHaveBeenCalled()
      })

      it('counts a no-move download once in GA when the model loads', async () => {
        const file = new MockFile(objText)
        file.opfsNotCachedKind = 'external'
        downloadToOPFS.mockResolvedValue(file)
        gtagEvent.mockClear()

        await loadForTest(url, viewer, onProgress, true, setOpfsFile, '')

        expect(gtagEvent.mock.calls.filter(([name]) => name === 'opfs_not_cached'))
          .toEqual([['opfs_not_cached', {kind: 'external', condition: 'move-unavailable'}]])
        expect(captureMessage).not.toHaveBeenCalled()
      })

      it('counts nothing for a no-move download whose readModel throws', async () => {
        // CadView's captureException owns this load; a GA count of a load that
        // never succeeded would be a second event for it.
        const ifcUrl = 'https://example.com/index.ifc'
        dereferenceAndProxyDownloadContents.mockResolvedValue([ifcUrl, '', false, false])
        const file = new MockFile(
          'ISO-10303-21;\nHEADER;\nFILE_SCHEMA((\'IFC4\'));\nENDSEC;\nDATA;\n#1=IFCWALL();\nENDSEC;\nEND-ISO-10303-21;\n')
        file.opfsNotCachedKind = 'external'
        downloadToOPFS.mockResolvedValue(file)
        gtagEvent.mockClear()

        await expect(loadForTest(ifcUrl, viewer, onProgress, true, setOpfsFile, '')).rejects.toThrow()

        expect(deleteFileFromOPFS).not.toHaveBeenCalled()
        expect(gtagEvent.mock.calls.filter(([name]) => name === 'opfs_not_cached')).toEqual([])
      })

      it('sends nothing for an OPFS failure that is not one of these conditions', async () => {
        downloadToOPFS.mockRejectedValue(new Error('Error getting file handle for /x: boom'))
        axios.get.mockResolvedValue({data: objText})

        await loadForTest(url, viewer, onProgress, true, setOpfsFile, '')

        expect(captureMessage).not.toHaveBeenCalled()
      })
    })

    it('does not evict an external OBJ whose header mentions ISO-10303-21', async () => {
      downloadToOPFS.mockResolvedValue(new MockFile(`# exported from ISO-10303-21 STEP\n${objText}`))

      await loadForTest(url, viewer, onProgress, true, setOpfsFile, '')

      expect(deleteFileFromOPFS).not.toHaveBeenCalled()
      expect(axios.get).not.toHaveBeenCalled()
    })

    it('never evicts an upload, whose OPFS entry is the only copy', async () => {
      getModelFromOPFS.mockReset()
      getModelFromOPFS.mockResolvedValue(new MockFile(''))
      dereferenceAndProxyDownloadContents.mockResolvedValue([
        'blob:http://localhost/uuid.obj', '', false, false,
      ])

      await expect(loadForTest('12345678-1234-4abc-9def-123456789abc.obj',
        viewer, onProgress, true, setOpfsFile, '')).rejects.toThrow()

      expect(deleteFileFromOPFS).not.toHaveBeenCalled()
      expect(axios.get).not.toHaveBeenCalled()
    })
  })


  it('still throws when an uploaded file fails in OPFS (no fallback URL)', async () => {
    // Uploaded files only exist in OPFS — there's no remote URL to fall
    // back to. The resilience fix MUST re-throw rather than try axios
    // against a blob: URL that may already be revoked.
    getModelFromOPFS.mockReset()
    getModelFromOPFS.mockRejectedValue(new Error('OPFS read failed'))
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'blob:http://localhost/uuid.stl', '', false, false,
    ])

    const uuidPath = '12345678-1234-4abc-9def-123456789abc.stl'

    await expect(
      loadForTest(uuidPath, viewer, onProgress, true, setOpfsFile, ''),
    ).rejects.toThrow(/OPFS read failed/)

    expect(axios.get).not.toHaveBeenCalled()
  })


  describe('an upload whose OPFS read fails (#1955)', () => {
    const storageId = '12345678-1234-4abc-9def-123456789abc.ifc'
    // What CadView passes for `/share/v/new/<id>`: routes.ts resolves the id
    // against the origin. A hosted `/share/v/p/<id>` resolves to the SAME
    // string, which is why provenance has to come from the route.
    const routeDownloadUrl = `http://localhost/${storageId}`
    const uploadRoute = {isUploadedRoute: true}
    // The shape the worker reports for a missing upload folder (SHARE-1NR).
    const workerError = new Error(
      `Folder ${storageId} not found: NotFoundError: A requested file or directory could not be found`)

    beforeEach(() => {
      getModelFromOPFS.mockReset()
      getModelFromOPFS.mockRejectedValue(workerError)
      doesUploadExistInOPFS.mockReset()
      dereferenceAndProxyDownloadContents.mockResolvedValue([
        `blob:http://localhost/${storageId}`, '', false, false,
      ])
    })

    it('throws UploadNotInBrowserError when OPFS confirms the upload is absent', async () => {
      doesUploadExistInOPFS.mockResolvedValue(false)
      const err = await loadForTest(routeDownloadUrl, viewer, onProgress, true, setOpfsFile, '', uploadRoute)
        .catch((e) => e)
      expect(err).toBeInstanceOf(UploadNotInBrowserError)
      expect(err.storageId).toBe(storageId)
      // Probed by the storage id, not the rewritten blob: path.
      expect(doesUploadExistInOPFS).toHaveBeenCalledWith(storageId)
      expect(axios.get).not.toHaveBeenCalled()
    })

    // The read failed for some other reason while the entry is there: a real
    // OPFS defect, which must keep its own error so it still reaches Sentry.
    it('keeps the original error when the upload is present', async () => {
      doesUploadExistInOPFS.mockResolvedValue(true)
      const err = await loadForTest(routeDownloadUrl, viewer, onProgress, true, setOpfsFile, '', uploadRoute)
        .catch((e) => e)
      expect(err).toBe(workerError)
    })

    it('keeps the original error when the probe itself cannot look', async () => {
      doesUploadExistInOPFS.mockRejectedValue(new DOMException('denied', 'SecurityError'))
      const err = await loadForTest(routeDownloadUrl, viewer, onProgress, true, setOpfsFile, '', uploadRoute)
        .catch((e) => e)
      expect(err).toBe(workerError)
    })

    // A hosted model NAMED `<uuid>.ifc` (`/share/v/p/` or `/share/v/gh/`)
    // trips the loader's testUuid heuristic, so it too takes the upload
    // branch and fails its OPFS read. That's a misclassification, not a
    // missing upload: it must keep its error (and reach Sentry), never be
    // re-labelled "not in this browser" (codex review on #1956).
    it('does not reclassify a hosted UUID-named file the route did not mark as an upload', async () => {
      doesUploadExistInOPFS.mockResolvedValue(false)
      const err = await loadForTest(routeDownloadUrl, viewer, onProgress, true, setOpfsFile, '')
        .catch((e) => e)
      expect(err).toBe(workerError)
      expect(doesUploadExistInOPFS).not.toHaveBeenCalled()
    })
  })


  it('reads an uploaded file out of OPFS via getModelFromOPFS', async () => {
    // A valid RFC-4122-ish UUID (3rd group starts with [1-5], 4th with
    // [89abAB]) triggers the "uploaded file" branch in load():
    //   - isUploadedFile = true
    //   - constructUploadedBlobPath rewrites the path to a blob: URL
    //   - in the OPFS arm, getModelFromOPFS is called instead of
    //     downloadModel / downloadToOPFS.
    getModelFromOPFS.mockReset()
    getModelFromOPFS.mockResolvedValue(new MockFile(new Uint8Array(4)))

    // After constructUploadedBlobPath, path starts with "blob:" which is
    // neither "http" nor a locally-hosted path — load() falls through
    // to the dereference call before the OPFS branch. Feed it a value.
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'blob:http://localhost/uuid.stl',
      '',
      false,
      false,
    ])

    const uuidPath = '12345678-1234-4abc-9def-123456789abc.stl'

    await expect(
      loadForTest(uuidPath, viewer, onProgress, true, setOpfsFile, ''),
    ).rejects.toThrow() // readModel still fails on junk bytes

    expect(getModelFromOPFS).toHaveBeenCalledTimes(1)
  })


  it('reads an uploaded OPFS file only once so SHA-1 shares the parse buffer', async () => {
    // wantGlb is default-on. Non-GitHub sources hash the bytes for the
    // GLB cache key; that used to be a second arrayBuffer() of the same
    // File (~860 MB on PSB). The parse buffer is the hash input.
    const file = new MockFile(new Uint8Array(4))
    const spy = jest.spyOn(file, 'arrayBuffer')
    getModelFromOPFS.mockReset()
    getModelFromOPFS.mockResolvedValue(file)
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'blob:http://localhost/uuid.stl',
      '',
      false,
      false,
    ])

    const uuidPath = '12345678-1234-4abc-9def-123456789abc.stl'

    await expect(
      loadForTest(uuidPath, viewer, onProgress, true, setOpfsFile, ''),
    ).rejects.toThrow()

    expect(spy).toHaveBeenCalledTimes(1)
  })


  it('does not arrayBuffer an uploaded IFC when OpenModelStream can take the File', async () => {
    const file = new MockFile(IFC_SOURCE)
    const arrayBufferSpy = jest.spyOn(file, 'arrayBuffer')
    const sliceSpy = jest.spyOn(file, 'slice')
    getModelFromOPFS.mockReset()
    getModelFromOPFS.mockResolvedValue(file)
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'blob:http://localhost/uuid.ifc',
      '',
      false,
      false,
    ])

    await expect(
      loadForTest(
        '12345678-1234-4abc-9def-123456789abc.ifc',
        makeIfcViewer({streamOpen: true}),
        onProgress, true, setOpfsFile, ''),
    ).rejects.toThrow()

    expect(arrayBufferSpy).not.toHaveBeenCalled()
    expect(sliceSpy).toHaveBeenCalled()
    expect(onProgress).toHaveBeenCalledWith('Hashing model...')
    // The parse this test induced also emitted its diagnostic.
    expectInducedLoaderError()
  })


  it('buffers an uploaded STEP file on the main-thread engine rather than offering it to the store open', async () => {
    // Conway's store-backed STEP open needs a store that reads synchronously
    // (conway#757), which the main-thread engine's Blob store cannot, and a
    // refused store open still reserves the model handle — so handing it a
    // STEP file burns handle 0 on a model that never opens and the buffered
    // retry parses as handle 1. Every Share call site that passes the
    // scene-level id 0 then addresses a model Conway does not have, which is
    // how a STEP model's cached GLB ended up with no NavTree and no
    // Properties (#1776). The engine worker takes the File instead
    // (canOpenFromStore.test.js).
    const file = new MockFile(STEP_SOURCE)
    const arrayBufferSpy = jest.spyOn(file, 'arrayBuffer')
    getModelFromOPFS.mockReset()
    getModelFromOPFS.mockResolvedValue(file)
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'blob:http://localhost/uuid.stp',
      '',
      false,
      false,
    ])

    await expect(
      loadForTest(
        '12345678-1234-4abc-9def-123456789abc.stp',
        makeIfcViewer({streamOpen: true}),
        onProgress, true, setOpfsFile, ''),
    ).rejects.toThrow()

    expect(arrayBufferSpy).toHaveBeenCalledTimes(1)
    expect(onProgress).toHaveBeenCalledWith('Buffering model bytes...')
    expect(onProgress).not.toHaveBeenCalledWith('Hashing model...')
    // The parse this test induced also emitted its diagnostic.
    expectInducedLoaderError()
  })


  it('keeps the store open for IFC content carrying a STEP suffix', async () => {
    // The suffix is not the format. `findLoader` takes `loader.type` from the
    // filename, so a suffix test would deny this file the windowed parse and
    // buffer its whole source — on a large mislabelled model that is exactly
    // the hundreds-of-MB allocation M3 removed. FILE_SCHEMA says IFC4, conway's
    // own sniff will agree, so the store path is both safe and worth taking.
    const file = new MockFile(IFC_SOURCE)
    const arrayBufferSpy = jest.spyOn(file, 'arrayBuffer')
    getModelFromOPFS.mockReset()
    getModelFromOPFS.mockResolvedValue(file)
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'blob:http://localhost/uuid.step',
      '',
      false,
      false,
    ])

    await expect(
      loadForTest(
        '12345678-1234-4abc-9def-123456789abc.step',
        makeIfcViewer({streamOpen: true}),
        onProgress, true, setOpfsFile, ''),
    ).rejects.toThrow()

    expect(arrayBufferSpy).not.toHaveBeenCalled()
    expect(onProgress).toHaveBeenCalledWith('Hashing model...')
    // The parse this test induced also emitted its diagnostic.
    expectInducedLoaderError()
  })


  it('buffers a part-21 file that declares no schema name', async () => {
    // Unknown format buffers rather than gambling: a wrong "yes" burns a model
    // handle and caches a GLB with no NavTree, a wrong "no" costs one load's
    // memory win. Every real part-21 file carries FILE_SCHEMA well inside
    // conway's 64 KiB sniff window, so this is a corrupt-file path.
    //
    // The entry is PRESENT here but empty — the case a bare "is FILE_SCHEMA in
    // the header?" guard waves through. conway's detector matches quoted
    // entries with `'([^']+)'`, so an empty pair yields no entry and no
    // format, and this buffers.
    const file = new MockFile('ISO-10303-21;\nHEADER;\nFILE_SCHEMA((\'\'));\nENDSEC;\n')
    const arrayBufferSpy = jest.spyOn(file, 'arrayBuffer')
    getModelFromOPFS.mockReset()
    getModelFromOPFS.mockResolvedValue(file)
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'blob:http://localhost/uuid.ifc',
      '',
      false,
      false,
    ])

    await expect(
      loadForTest(
        '12345678-1234-4abc-9def-123456789abc.ifc',
        makeIfcViewer({streamOpen: true}),
        onProgress, true, setOpfsFile, ''),
    ).rejects.toThrow()

    expect(arrayBufferSpy).toHaveBeenCalledTimes(1)
    expect(onProgress).toHaveBeenCalledWith('Buffering model bytes...')
    // The parse this test induced also emitted its diagnostic.
    expectInducedLoaderError()
  })


  it('hashes the single parse buffer when store-open is unavailable', async () => {
    const file = new MockFile(IFC_SOURCE)
    const arrayBufferSpy = jest.spyOn(file, 'arrayBuffer')
    getModelFromOPFS.mockReset()
    getModelFromOPFS.mockResolvedValue(file)
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'blob:http://localhost/uuid.ifc',
      '',
      false,
      false,
    ])

    await expect(
      loadForTest(
        '12345678-1234-4abc-9def-123456789abc.ifc',
        makeIfcViewer({streamOpen: false}),
        onProgress, true, setOpfsFile, ''),
    ).rejects.toThrow()

    expect(arrayBufferSpy).toHaveBeenCalledTimes(1)
    expect(onProgress).toHaveBeenCalledWith('Buffering model bytes...')
    // The parse this test induced also emitted its diagnostic.
    expectInducedLoaderError()
  })


  // TODO: Loader.js tags errors with `isOutOfMemory` by calling
  // `isOutOfMemoryError(err)` from src/utils/oom.js, which is message-
  // sniffing based. The refactor should confirm the OOM shapes it looks
  // for still match the engine (Conway) we're actually using.
  it('tags out-of-memory errors from the IFC loader with isOutOfMemory', async () => {
    // Build a viewer with a Conway IfcAPI whose OpenModel throws an
    // OOM. newIfcLoader's hot-patched parse catches, tags, and
    // rethrows. The error message must match one of the heuristics
    // in src/utils/oom.js.
    //
    // Slice 5b moved the parse off wit-three's `loader.parse` and
    // onto Conway's `ifcAPI.OpenModel` — the OOM throw site moved
    // with it.
    const oomErr = new RangeError('WebAssembly: out of memory')
    const ifcViewer = {
      IFC: {
        type: null,
        ifcLastError: null,
        addIfcModel: jest.fn(),
        loader: {
          // Replaced below with a real ShareIfcLoader so the OOM
          // throw from `OpenModel` flows through our parse path.
          parse: jest.fn().mockRejectedValue(oomErr),
          ifcManager: {
            state: {models: []},
            applyWebIfcConfig: jest.fn().mockResolvedValue(),
            setupCoordinationMatrix: jest.fn(),
            ifcAPI: {
              OpenModel: jest.fn(() => {
                throw oomErr
              }),
              StreamAllMeshes: jest.fn(),
              GetCoordinationMatrix: jest.fn().mockResolvedValue(new Array(16).fill(0)),
              getStatistics: jest.fn().mockReturnValue({
                getGeometryMemory: () => 0,
                getGeometryTime: () => 0,
                getVersion: () => 'IFC4',
                getLoadStatus: () => 'SUCCESS',
                getOriginatingSystem: () => 'test',
                getPreprocessorVersion: () => '1.0',
                getParseTime: () => 0,
                getTotalTime: () => 0,
              }),
              getConwayVersion: () => '1.0.0',
            },
          },
        },
        context: {
          items: {ifcModels: []},
          fitToFrame: jest.fn(),
        },
      },
    }
    // Slice 5d.1: install ShareIfcLoader at the viewer-level slot.
    // The OOM-throwing OpenModel is on
    // `ifcViewer.IFC.loader.ifcManager.ifcAPI` (set above);
    // ShareIfcLoader.parse calls into it and surfaces the OOM the
    // same way `newIfcLoader.parse` did pre-5d.1.
    ifcViewer.ifcLoader = new ShareIfcLoader(withViewerEngine(ifcViewer.IFC, ifcViewer.IFC.loader.ifcManager.ifcAPI))

    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'https://example.com/model.ifc',
      '',
      false,
      false,
    ])
    // Complete part-21 (it ends in END-ISO-10303-21;): a bare prefix on
    // the external path is now evicted as truncated before it reaches the
    // OOM-throwing OpenModel this test is about.
    downloadToOPFS.mockResolvedValue(new MockFile('ISO-10303-21;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n'))

    try {
      await loadForTest('https://example.com/model.ifc', ifcViewer, onProgress, true, setOpfsFile, '')
      throw new Error('expected load() to reject')
    } catch (err) {
      expect(err.isOutOfMemory).toBe(true)
      expect(ifcViewer.IFC.ifcLastError).toBe(oomErr)
    }
  })


  it('rejects a second IFC load into a root that already holds a model', async () => {
    // Prime the viewer as if a model were already loaded, then kick off a
    // load for an .ifc file. findLoader will call newIfcLoader(viewer) to
    // hot-patch `viewer.IFC.parse`; that patched parse function is what
    // we want to exercise — not the normal happy path.
    const ifcLoaderBase = {
      type: null,
      addIfcModel: jest.fn(),
      ifcLastError: null,
      loader: {
        ifcManager: {
          state: {models: []},
          applyWebIfcConfig: jest.fn().mockResolvedValue(),
          setupCoordinationMatrix: jest.fn(),
          ifcAPI: {
            GetCoordinationMatrix: jest.fn().mockResolvedValue([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
            getStatistics: jest.fn().mockReturnValue({
              getGeometryMemory: () => 0,
              getGeometryTime: () => 0,
              getVersion: () => 'IFC4',
              getLoadStatus: () => 'SUCCESS',
              getOriginatingSystem: () => 'test',
              getPreprocessorVersion: () => '1.0',
              getParseTime: () => 0,
              getTotalTime: () => 0,
            }),
            getConwayVersion: () => '1.0.0',
          },
        },
        parse: jest.fn(),
      },
      context: {
        items: {ifcModels: []},
        fitToFrame: jest.fn(),
      },
    }
    // Already-loaded model under the load's root → the guard fires.
    const root = createModelRoot()
    addModelToRoot(root, new Group())
    const primedViewer = {IFC: ifcLoaderBase}
    // Slice 5d.1: install ShareIfcLoader at the viewer-level slot.
    // The "model already present" guard lives inside
    // ShareIfcLoader.parse — it inspects the root's models
    // (model/loadEvents.js#modelsOfRoot), which we've pre-populated
    // above so the guard fires immediately.
    primedViewer.ifcLoader = new ShareIfcLoader(withViewerEngine(primedViewer.IFC, primedViewer.IFC.loader.ifcManager.ifcAPI))

    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'https://example.com/model.ifc',
      '',
      false,
      false,
    ])
    downloadToOPFS.mockResolvedValue(new MockFile('FAKE IFC CONTENT'))

    // The guard throws, then load() catches, surfaces ifcLastError,
    // then the outer null-check throws again. We only need one of those
    // rejections to reach us.
    await expect(
      loadForTest('https://example.com/model.ifc', primedViewer, onProgress, true, setOpfsFile, '', {root}),
    ).rejects.toThrow(/Model cannot be loaded|already present/)
  })


  it('falls back to Filetype.guessType when the filename has no valid extension', async () => {
    // A path with no recognized extension forces findLoader's catch
    // block: getValidExtension throws FilenameParseError, and the
    // recovery path calls Filetype.guessType(path). guessType does an
    // axios HEAD fetch of the first bytes of the file, which we
    // intercept here to return a byte-string analyzeHeaderStr will
    // recognize as "obj" (three leading `v X Y Z` lines).
    dereferenceAndProxyDownloadContents.mockResolvedValue([
      'https://example.com/file',
      '',
      false,
      false,
    ])
    downloadToOPFS.mockResolvedValue(new MockFile('v 0 0 0\nv 1 0 0\nv 0 1 0\n'))

    // analyzeHeader decodes the ArrayBuffer as UTF-8 and matches on the
    // header string, so the returned data has to be an ArrayBuffer whose
    // bytes decode to OBJ-like content.
    const headerBytes = new TextEncoder().encode('v 0 0 0\nv 1 0 0\nv 0 1 0\n').buffer
    axios.get.mockResolvedValue({data: headerBytes})

    // load() will go through the fallback, resolve to 'obj', and
    // succeed (or fail downstream — we only care that guessType fired).
    try {
      await loadForTest('https://example.com/file', viewer, onProgress, true, setOpfsFile, '')
    } catch (_) {
      // ignore — downstream parse may still fail
    }

    // axios.get must have been called with the Range header, that's
    // guessType's signature.
    expect(axios.get).toHaveBeenCalledTimes(1)
    const [, options] = axios.get.mock.calls[0]
    expect(options.headers.Range).toMatch(/^bytes=0-\d+$/)
  })
})
