/* eslint-disable no-magic-numbers */
import {captureException} from '@sentry/react'
import {DEFAULT_MAX_RESULT_CHARS, ToolError, createRegistry} from '../assist'
import {carryAssistTurnToNextModel} from '../Components/Bot/assistForward'
import {readUploadStartFromOPFS} from '../OPFS/utils'
import {getInMemoryUpload} from '../loader/inMemoryUploads'
import {MAX_PART_ENTRY_CHARS, embedPartInStep} from '../model/cad/partStepHeader'
import useStore from '../store/useStore'
import {canOpenGeneratedModel, openGeneratedModel} from '../app/openGeneratedModel'
import {CadBuildError, cadService} from '../model/cad/cadService'
import {createCadToolProvider, partFileStem} from './cadTools'


jest.mock('@sentry/react', () => ({captureException: jest.fn()}))
jest.mock('../app/openGeneratedModel', () => ({
  canOpenGeneratedModel: jest.fn(() => true),
  openGeneratedModel: jest.fn(() => Promise.resolve('blob-id.step')),
}))
jest.mock('../OPFS/utils', () => ({readUploadStartFromOPFS: jest.fn(() => Promise.resolve(null))}))
jest.mock('../loader/inMemoryUploads', () => ({getInMemoryUpload: jest.fn(() => undefined)}))
jest.mock('../Components/Bot/assistForward', () => ({carryAssistTurnToNextModel: jest.fn(() => true)}))
jest.mock('../model/cad/cadService', () => {
  const actual = jest.requireActual('../model/cad/cadService')
  const build = jest.fn()
  return {...actual, cadService: () => ({build})}
})


const tree = {op: 'box', size: [10, 20, 30]}

/**
 * @param {string} [name]
 * @return {object} the tool
 */
function tool(name = 'cad.buildPart') {
  return createCadToolProvider().tools().find((t) => t.name === name)
}

const SMLIB_HEADER = 'ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((\'smlibwasm model\'),\'2;1\');\nENDSEC;\nDATA;\nENDSEC;\n'


describe('tools/cadTools', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    cadService().build.mockResolvedValue({
      step: SMLIB_HEADER, volume: 6000.0004, bboxMin: [-5, -10, -15], bboxMax: [5, 10, 15],
      valid: true, buildMs: 12, loadMs: 300,
    })
  })

  it('asks the user first: it stores a file and replaces the model on screen', () => {
    expect(tool().annotations).toEqual({mutatesDocument: true})
  })

  it('builds the tree, opens the STEP file under the part\'s name, and reports the solid', async () => {
    const result = await tool().run({name: 'Spacer', tree}, {})
    expect(cadService().build).toHaveBeenCalledWith(tree, 'Spacer')
    const [file, type] = openGeneratedModel.mock.calls[0]
    expect(type).toBe('step')
    expect(file.name).toBe('Spacer.step')
    // jsdom's File has no text(); its size is the STEP text's, part entry included
    const stepBytes = embedPartInStep(SMLIB_HEADER, {name: 'Spacer', tree}).step.length
    expect(file.size).toBe(stepBytes)
    expect(result.content).toEqual({
      file: 'Spacer.step', volumeMm3: 6000, bboxMin: [-5, -10, -15], bboxMax: [5, 10, 15],
      sizeMm: [10, 20, 30], valid: true, editable: true, stepBytes, buildMs: 12,
    })
  })

  it('refuses a bad tree with the path of the node at fault, before the kernel loads', async () => {
    const run = tool().run({name: 'X', tree: {op: 'box', size: [1, 1]}}, {})
    await expect(run).rejects.toMatchObject({
      code: 'invalid_input', message: expect.stringMatching(/^The part tree is not valid: tree: box needs size/)})
    expect(cadService().build).not.toHaveBeenCalled()
  })

  it('passes a kernel refusal back as rejected, with the kernel\'s reason, and opens nothing', async () => {
    cadService().build.mockRejectedValue(new CadBuildError('fillet: the radius is too large', 'ModelingError'))
    const run = tool().run({name: 'X', tree}, {})
    await expect(run).rejects.toEqual(new ToolError('rejected',
      'The kernel could not build the part: fillet: the radius is too large. Nothing was opened.'))
    expect(openGeneratedModel).not.toHaveBeenCalled()
  })

  it('reports a kernel that would not load as not ready, and to Sentry as a warning', async () => {
    const error = new CadBuildError('The CAD kernel failed: x', 'load')
    cadService().build.mockRejectedValue(error)
    await expect(tool().run({name: 'X', tree}, {})).rejects.toMatchObject({code: 'not_ready'})
    expect(captureException).toHaveBeenCalledWith(error,
      {level: 'warning', fingerprint: ['cad-kernel-load'], tags: {cad: 'kernel_load'}})
  })

  it('sends neither a kernel refusal nor a timeout to Sentry: both are about the tree', async () => {
    cadService().build.mockRejectedValueOnce(new CadBuildError('fillet: too large', 'ModelingError'))
    await expect(tool().run({name: 'X', tree}, {})).rejects.toMatchObject({code: 'rejected'})
    cadService().build.mockRejectedValueOnce(new CadBuildError('ran past', 'timeout'))
    await expect(tool().run({name: 'X', tree}, {})).rejects.toMatchObject({code: 'not_ready'})
    expect(captureException).not.toHaveBeenCalled()
  })

  it('opens nothing when the user stopped the reply while it built', async () => {
    await expect(tool().run({name: 'X', tree}, {shouldCommit: () => false})).rejects.toMatchObject({code: 'rolled_back'})
    expect(openGeneratedModel).not.toHaveBeenCalled()
  })

  it('passes the stop check on, and opens nothing when it says no after the store', async () => {
    let calls = 0
    const shouldCommit = () => ++calls === 1
    openGeneratedModel.mockImplementationOnce((file, type, options) => Promise.resolve(options.shouldCommit() ? 'id' : null))
    await expect(tool().run({name: 'X', tree}, {shouldCommit})).rejects.toMatchObject({code: 'rolled_back'})
    expect(calls).toBe(2)
  })

  it('from the chat, carries its turn to the part it opens; from the dev hook, carries nothing', async () => {
    // The chat's loop passes the turn's signal (assist/loop.ts runTool); a
    // switch to another model would stop the turn otherwise (codex on #2577).
    await tool().run({name: 'X', tree}, {signal: new AbortController().signal})
    const {beforeOpen} = openGeneratedModel.mock.calls[0][2]
    expect(carryAssistTurnToNextModel).not.toHaveBeenCalled()
    beforeOpen()
    expect(carryAssistTurnToNextModel).toHaveBeenCalledTimes(1)
    await tool().run({name: 'X', tree}, {})
    openGeneratedModel.mock.calls[1][2].beforeOpen()
    expect(carryAssistTurnToNextModel).toHaveBeenCalledTimes(1)
  })

  it('keeps the part\'s name and tree in the file it opens, and says it can be edited', async () => {
    const result = await tool().run({name: 'Bracket', tree}, {})
    const expected = embedPartInStep(SMLIB_HEADER, {name: 'Bracket', tree}).step
    expect(result.content).toMatchObject({editable: true, stepBytes: expected.length})
    expect(openGeneratedModel.mock.calls[0][0].size).toBe(expected.length)
  })

  describe('cad.part', () => {
    const built = embedPartInStep(SMLIB_HEADER, {name: 'Bracket', tree}).step
    afterEach(() => useStore.setState({modelPath: null}))

    it('is a read: it runs without asking', () => {
      expect(tool('cad.part').annotations).toEqual({readOnly: true})
    })

    it('reads the tree back from the stored file of the part on screen', async () => {
      useStore.setState({modelPath: {isUploadedFile: true, filepath: 'abc.step'}})
      readUploadStartFromOPFS.mockResolvedValueOnce(built)
      const result = await tool('cad.part').run({})
      expect(result.content).toEqual({part: {name: 'Bracket', tree}})
      expect(result.echo).toBe('Read the part tree of Bracket')
      expect(readUploadStartFromOPFS).toHaveBeenCalledWith('abc.step', expect.any(Number))
    })

    it('reads a part held in memory (no OPFS) without asking OPFS', async () => {
      useStore.setState({modelPath: {isUploadedFile: true, filepath: 'held.step'}})
      getInMemoryUpload.mockReturnValueOnce({slice: () => ({text: () => Promise.resolve(built)})})
      expect((await tool('cad.part').run({})).content.part.name).toBe('Bracket')
      expect(readUploadStartFromOPFS).not.toHaveBeenCalled()
    })

    it('answers null with the reason for any other model', async () => {
      for (const modelPath of [null, {isUploadedFile: false, filepath: 'x.step'}, {isUploadedFile: true, filepath: 'x.ifc'}]) {
        useStore.setState({modelPath})
        expect((await tool('cad.part').run({})).content).toEqual({part: null, reason: expect.stringContaining('not built by')})
      }
      // A STEP file with no part in its header, or one gone from storage.
      useStore.setState({modelPath: {isUploadedFile: true, filepath: 'abc.step'}})
      readUploadStartFromOPFS.mockResolvedValueOnce(SMLIB_HEADER)
      expect((await tool('cad.part').run({})).content.part).toBeNull()
      readUploadStartFromOPFS.mockResolvedValueOnce(null)
      expect((await tool('cad.part').run({})).content.part).toBeNull()
    })

    it('hands back the largest part the header keeps, within the registry\'s result cap (codex on #2579)', async () => {
      // The longest name partFileStem allows, and a polygon tree as close to
      // the entry cap as it gets: the largest part `editable: true` promises.
      const name = 'Ø'.repeat(120)
      // Two extrusions, so each polygon stays within partTree's point cap.
      const polygon = (n) => ({op: 'extrude', depth: 1, profile: {type: 'polygon',
        points: Array.from({length: n}, (_, i) => [Number((Math.cos(i / n * 2 * Math.PI) * 123.456).toFixed(3)),
          Number((Math.sin(i / n * 2 * Math.PI) * 123.456).toFixed(3))])}})
      const treeOf = (n) => ({op: 'union', children: [polygon(n), polygon(n)]})
      let n = 3
      while (embedPartInStep(SMLIB_HEADER, {name, tree: treeOf(n + 1)}).isEmbedded) {
        n++
      }
      expect(embedPartInStep(SMLIB_HEADER, {name, tree: treeOf(n)}).step.length - SMLIB_HEADER.length)
        .toBeGreaterThan(MAX_PART_ENTRY_CHARS - 100)
      useStore.setState({modelPath: {isUploadedFile: true, filepath: 'big.step'}})
      readUploadStartFromOPFS.mockResolvedValueOnce(embedPartInStep(SMLIB_HEADER, {name, tree: treeOf(n)}).step)
      const registry = createRegistry([createCadToolProvider()])
      const result = await registry.call('cad.part', {})
      expect(result.content.part).toEqual({name, tree: treeOf(n)})
      expect(JSON.stringify({content: result.content, echo: result.echo}).length).toBeLessThan(DEFAULT_MAX_RESULT_CHARS)
    })

    it('is not ready when storage can\'t be read', async () => {
      useStore.setState({modelPath: {isUploadedFile: true, filepath: 'abc.step'}})
      readUploadStartFromOPFS.mockRejectedValueOnce(new Error('SecurityError'))
      await expect(tool('cad.part').run({})).rejects.toMatchObject({code: 'not_ready'})
    })
  })

  it('is not ready without a mounted viewer to open the part in', async () => {
    canOpenGeneratedModel.mockReturnValueOnce(false)
    await expect(tool().run({name: 'X', tree}, {})).rejects.toMatchObject({code: 'not_ready'})
  })

  it('makes the name safe as a file name and inside a STEP string', () => {
    expect(partFileStem('L-bracket / v2: "final"')).toBe('L-bracket  v2 final')
    expect(partFileStem('Bob\'s part')).toBe('Bobs part')
    expect(partFileStem('///')).toBe('Part')
  })
})
