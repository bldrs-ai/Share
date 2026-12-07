/* eslint-disable no-magic-numbers */
import {createRegistry} from '../assist'
import {isGeneratedModelPath, registerUploadOpener} from '../app/uploadOpener'
import useStore from '../store/useStore'
import {
  LOAD_WAIT_MS, MAX_ATTEMPTS, checkPart21, createCreateToolProvider, fileStem, resetAttemptsForTest,
} from './createTools'


/**
 * @param {string} schema FILE_SCHEMA's value
 * @param {string} [data] the DATA section's records
 * @return {string} a whole Part-21 file
 */
function part21(schema, data = '#1=CARTESIAN_POINT(\'\',(0.,0.,0.));') {
  return [
    'ISO-10303-21;',
    'HEADER;',
    'FILE_DESCRIPTION((\'a test\'),\'2;1\');',
    'FILE_NAME(\'t\',\'2026-12-07T00:00:00\',(\'\'),(\'\'),\'\',\'\',\'\');',
    `FILE_SCHEMA(('${schema}'));`,
    'ENDSEC;',
    'DATA;',
    data,
    'ENDSEC;',
    'END-ISO-10303-21;',
  ].join('\n')
}

const STEP = part21('AUTOMOTIVE_DESIGN')
const OBJ = 'o Tri\nv 0 0 0\nv 10 0 0\nv 0 10 0\nf 1 2 3\n'
const IFC = part21('IFC4', '#1=IFCPROJECT(\'0YvctVUKr0kugbFTf53O9L\',$,\'P\',$,$,$,$,$,$);')


/**
 * jsdom's File has no `text()`.
 *
 * @param {File} file
 * @return {Promise<string>}
 */
function readText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsText(file)
  })
}


/**
 * @param {Promise} promise
 * @return {Promise<object>} what it rejected with
 */
async function rejection(promise) {
  try {
    await promise
  } catch (e) {
    return e
  }
  throw new Error('expected a rejection')
}


describe('tools/createTools', () => {
  let registry
  let unregister
  let opened

  /**
   * A stand-in for ViewerContainer's opener: records the file, then plays
   * the route and the load the way the store sees them — the route is set,
   * the reporter clears the result as it begins, then sets its own.
   *
   * @param {Function} settle (storageId) => the store writes the load makes
   * @return {Function} the opener
   */
  function opener(settle) {
    return async (file, type) => {
      const storageId = `uuid-${opened.length}.${type}`
      opened.push({file, type, text: await readText(file)})
      useStore.setState({modelPath: {kind: 'file', isUploadedFile: true, filepath: `/${storageId}`}})
      setTimeout(() => {
        useStore.setState({loadResult: null, isModelReady: false})
        settle(storageId)
      }, 0)
      return {storageId}
    }
  }

  beforeEach(() => {
    opened = []
    resetAttemptsForTest()
    registry = createRegistry([createCreateToolProvider()])
    useStore.setState({
      modelPath: {kind: 'file', isUploadedFile: false, filepath: '/index.ifc'},
      loadResult: {status: 'success', summaryLine: 'Loaded index.ifc'},
      loadReportLines: ['old report'],
      isModelReady: true,
    })
  })

  afterEach(() => {
    unregister?.()
    unregister = null
    registry.dispose()
    jest.useRealTimers()
  })


  it('opens the text as a typed upload and returns the load report once the model is ready', async () => {
    unregister = registerUploadOpener(opener(() => {
      useStore.setState({loadResult: {status: 'success', summaryLine: 'Loaded bracket.step'},
        loadReportLines: ['Parse 0.1s', 'Total 0.2s | 3 products']})
      // Success alone isn't enough: the tool waits for the tree.
      setTimeout(() => useStore.setState({isModelReady: true}), 0)
    }))
    const result = await registry.call('create.fromText', {format: 'step', text: STEP, name: 'bracket'})
    // Returned only once the tree was ready, so the model.* tools see it.
    expect(useStore.getState().isModelReady).toBe(true)
    expect(opened).toHaveLength(1)
    expect(opened[0].type).toBe('step')
    expect(opened[0].file.name).toBe('bracket.step')
    expect(opened[0].text).toBe(STEP)
    expect(result.content).toEqual({
      file: 'bracket.step', format: 'step', schema: 'AUTOMOTIVE_DESIGN', bytes: STEP.length,
      entities: 1, status: 'loaded', report: ['Parse 0.1s', 'Total 0.2s | 3 products'],
    })
    expect(result.echo).toBe('Created bracket.step')
    // Marked, so a failure of this model stays out of Sentry (loadFailure.js).
    expect(isGeneratedModelPath(useStore.getState().modelPath)).toBe(true)
  })

  it('opens OBJ as an obj upload, counting its vertices and faces', async () => {
    unregister = registerUploadOpener(opener(() => {
      useStore.setState({loadResult: {status: 'success', summaryLine: 'Loaded'}, isModelReady: true,
        loadReportLines: ['Total 0.1s']})
    }))
    const result = await registry.call('create.fromText', {format: 'obj', text: OBJ, name: 'tri'})
    expect(opened).toEqual([expect.objectContaining({type: 'obj', text: OBJ})])
    expect(opened[0].file.name).toBe('tri.obj')
    expect(result.content).toEqual({file: 'tri.obj', format: 'obj', bytes: OBJ.length, vertices: 3, faces: 1,
      status: 'loaded', report: ['Total 0.1s']})
  })

  it('refuses OBJ with a bad face before opening anything, naming the line', async () => {
    unregister = registerUploadOpener(opener(() => {}))
    const error = await rejection(registry.call('create.fromText', {format: 'obj', text: OBJ.replace('f 1 2 3', 'f 1 2 4')}))
    expect(error.code).toBe('load_failed')
    expect(error.message).toMatch(/OBJ text does not parse: face reference "4" points at v 4.* at line 5: f 1 2 4/)
    expect(error.details).toEqual(expect.objectContaining({line: 5, attempt: 1, retry: true}))
    expect(opened).toHaveLength(0)
  })

  it('refuses text conway can\'t parse before opening anything, saying where', async () => {
    unregister = registerUploadOpener(opener(() => {}))
    const broken = STEP.replace('(0.,0.,0.));', '(0.,0.,0.);')
    const error = await rejection(registry.call('create.fromText', {format: 'step', text: broken}))
    expect(error.code).toBe('load_failed')
    expect(error.message).toMatch(/does not parse: DATA section syntax error at line \d+: #1=CARTESIAN_POINT/)
    expect(error.details).toEqual(expect.objectContaining({stage: 'data', attempt: 1, maxAttempts: MAX_ATTEMPTS,
      retry: true}))
    expect(opened).toHaveLength(0)
  })

  it('counts failed attempts, and on the last tells the agent to stop and suggest a workaround', async () => {
    unregister = registerUploadOpener(opener(() => {}))
    const broken = STEP.replace('(0.,0.,0.));', '(0.,0.,0.);')
    for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt++) {
      const error = await rejection(registry.call('create.fromText', {format: 'step', text: broken}))
      expect(error.message).toMatch(new RegExp(`Fix the text and call again: attempt ${attempt} of ${MAX_ATTEMPTS}`))
    }
    const last = await rejection(registry.call('create.fromText', {format: 'step', text: broken}))
    expect(last.details).toEqual(expect.objectContaining({attempt: MAX_ATTEMPTS, retry: false}))
    expect(last.message).toMatch(/do not call create_fromText again/)
    expect(last.message).toMatch(/suggest a workaround/)
    // The next request starts its own count.
    const next = await rejection(registry.call('create.fromText', {format: 'step', text: broken}))
    expect(next.details.attempt).toBe(1)
  })

  it('a success starts the count again', async () => {
    const broken = STEP.replace('(0.,0.,0.));', '(0.,0.,0.);')
    unregister = registerUploadOpener(opener(() => {
      useStore.setState({loadResult: {status: 'success', summaryLine: 'Loaded'}, isModelReady: true})
    }))
    await rejection(registry.call('create.fromText', {format: 'step', text: broken}))
    await registry.call('create.fromText', {format: 'step', text: STEP})
    const error = await rejection(registry.call('create.fromText', {format: 'step', text: broken}))
    expect(error.details.attempt).toBe(1)
  })

  it('returns load_failed when text that parses does not load, and clears the error from the screen', async () => {
    unregister = registerUploadOpener(opener(() => {
      useStore.setState({loadResult: {status: 'error', summaryLine: 'Failed: no geometry'},
        loadReportLines: ['Geometry failed: no geometry']})
    }))
    const error = await rejection(registry.call('create.fromText', {format: 'ifc', text: IFC}))
    expect(error.code).toBe('load_failed')
    expect(error.message).toMatch(/parsed, but did not load: Failed: no geometry/)
    expect(error.details).toEqual(expect.objectContaining({
      file: 'generated.ifc', format: 'ifc', schema: 'IFC4', report: ['Geometry failed: no geometry'], attempt: 1,
    }))
    // The report's error line is gone (the failure path showed no alert either).
    expect(useStore.getState().loadResult).toBe(null)
  })

  it('says the model is still loading when the load outlasts the wait', async () => {
    jest.useFakeTimers()
    // Navigated, and no load has reported yet.
    unregister = registerUploadOpener(() => Promise.resolve({storageId: 'slow.step'}))
    const call = registry.call('create.fromText', {format: 'step', text: STEP})
    // Up to the wait's timer being set (jest 29.3 has no advanceTimersByTimeAsync).
    for (let i = 0; i < 10; i++) {
      await Promise.resolve()
    }
    jest.advanceTimersByTime(LOAD_WAIT_MS - 1)
    await Promise.resolve()
    let settled = false
    call.then(() => {
      settled = true
    })
    await Promise.resolve()
    expect(settled).toBe(false)
    jest.advanceTimersByTime(1)
    const result = await call
    expect(result.content.status).toBe('loading')
  })

  it('reports a quota refusal as rejected, without waiting for a load', async () => {
    unregister = registerUploadOpener(() => Promise.resolve({refused: true}))
    const error = await rejection(registry.call('create.fromText', {format: 'step', text: STEP}))
    expect(error.code).toBe('rejected')
  })

  it('is not_ready with no viewer mounted', async () => {
    const error = await rejection(registry.call('create.fromText', {format: 'step', text: STEP}))
    expect(error.code).toBe('not_ready')
  })

  it('checks the text before opening anything', async () => {
    unregister = registerUploadOpener(opener(() => {}))
    const error = await rejection(registry.call('create.fromText', {format: 'step', text: IFC}))
    expect(error.code).toBe('invalid_input')
    expect(error.details).toEqual({schema: 'IFC4', expectedFormat: 'ifc', attempt: 1, maxAttempts: MAX_ATTEMPTS,
      retry: true})
    expect(opened).toHaveLength(0)
  })

  it('is a view-state tool that runs without approval', () => {
    expect(registry.list().map(({name, policy}) => [name, policy])).toEqual([['create.fromText', 'runWithUndo']])
  })


  describe('checkPart21', () => {
    it('returns the schema of a whole file whose format matches', () => {
      expect(checkPart21(STEP, 'step')).toBe('AUTOMOTIVE_DESIGN')
      expect(checkPart21(`\uFEFF\n  ${IFC}\n`, 'ifc')).toBe('IFC4')
    })

    it.each([
      ['no ISO-10303-21 opening', 'HEADER;ENDSEC;END-ISO-10303-21;', /start with "ISO-10303-21;"/],
      ['a reply cut off before the end', STEP.slice(0, -20), /cut off/],
      ['no FILE_SCHEMA', STEP.replace(/FILE_SCHEMA.*\n/, ''), /needs FILE_SCHEMA/],
      ['a schema of the other format', part21('IFC2X3'), /'IFC2X3', which is IFC/],
    ])('refuses %s', (_, text, message) => {
      expect(() => checkPart21(text, 'step')).toThrow(message)
    })
  })


  describe('fileStem', () => {
    it.each([
      [undefined, 'generated'],
      ['bracket', 'bracket'],
      ['bracket.step', 'bracket'],
      ['../../etc/passwd', 'passwd'],
      ['Wall <script>', 'Wall script'],
      ['...', 'generated'],
      ['x'.repeat(100), 'x'.repeat(64)],
    ])('%s → %s', (name, stem) => {
      expect(fileStem(name)).toBe(stem)
    })
  })
})
