/* eslint-disable no-magic-numbers */
import {captureException} from '@sentry/react'
import {ToolError} from '../assist'
import {carryAssistTurnToNextModel} from '../Components/Bot/assistForward'
import {canOpenGeneratedModel, openGeneratedModel} from '../app/openGeneratedModel'
import {CadBuildError, cadService} from '../model/cad/cadService'
import {createCadToolProvider, partFileStem} from './cadTools'


jest.mock('@sentry/react', () => ({captureException: jest.fn()}))
jest.mock('../app/openGeneratedModel', () => ({
  canOpenGeneratedModel: jest.fn(() => true),
  openGeneratedModel: jest.fn(() => Promise.resolve('blob-id.step')),
}))
jest.mock('../Components/Bot/assistForward', () => ({carryAssistTurnToNextModel: jest.fn(() => true)}))
jest.mock('../model/cad/cadService', () => {
  const actual = jest.requireActual('../model/cad/cadService')
  const build = jest.fn()
  return {...actual, cadService: () => ({build})}
})


const tree = {op: 'box', size: [10, 20, 30]}

/** @return {object} the tool */
function tool() {
  return createCadToolProvider().tools().find((t) => t.name === 'cad.buildPart')
}


describe('tools/cadTools', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    cadService().build.mockResolvedValue({
      step: 'ISO-10303-21;', volume: 6000.0004, bboxMin: [-5, -10, -15], bboxMax: [5, 10, 15],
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
    // jsdom's File has no text(); its size is the STEP text's
    expect(file.size).toBe('ISO-10303-21;'.length)
    expect(result.content).toEqual({
      file: 'Spacer.step', volumeMm3: 6000, bboxMin: [-5, -10, -15], bboxMax: [5, 10, 15],
      sizeMm: [10, 20, 30], valid: true, stepBytes: 13, buildMs: 12,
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
