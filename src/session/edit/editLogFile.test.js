/* eslint-disable no-magic-numbers */
import {translation} from './editBackend.fixture'
import {
  EDIT_LOG_FORMAT,
  EDIT_LOG_VERSION,
  FRAME_CHANGED_REASON,
  MAX_EDIT_LOG_CHARS,
  MAX_EDIT_LOG_OPS,
  editFrameOf,
  isSameEditFrame,
  parseEditLog,
  replayEditLog,
  serializeEditLog,
} from './editLogFile'
import {EditLayer, EditOpKind, makeEditOp} from './editOps'


const WALL = 'g2O2Fr$t4X7Zf8NOew3FLOH'
const DOOR = 'g1hOSvn6df7F8_7GcBWlRGQ'
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
const FRAME = {applied: translation([-2600000, 0, -1200000]), offset: null}
const document = (fields) => makeEditOp({layer: EditLayer.DOCUMENT, ...fields})
const del = (...targets) => document({kind: EditOpKind.DELETE, targets})
const move = (target) => document({kind: EditOpKind.TRANSFORM, targets: [target], payload: {matrix: translation([1, 0, 0])}})
const header = (fields = {}) =>
  JSON.stringify({format: EDIT_LOG_FORMAT, version: EDIT_LOG_VERSION, frame: FRAME, ...fields})


describe('session/edit/editLogFile', () => {
  describe('editFrameOf', () => {
    it('reads both halves of the frame off the model, and null for a half it lacks', () => {
      expect(editFrameOf({userData: {appliedCoordination: IDENTITY, coordinationOffset: [1, 2, 3]}}))
        .toEqual({applied: IDENTITY, offset: [1, 2, 3]})
      expect(editFrameOf({userData: {appliedCoordination: IDENTITY}})).toEqual({applied: IDENTITY, offset: null})
      expect(editFrameOf({userData: {}})).toEqual({applied: null, offset: null})
      expect(editFrameOf(null)).toEqual({applied: null, offset: null})
    })

    it('reads a malformed stamp as none', () => {
      expect(editFrameOf({userData: {appliedCoordination: [1, 2], coordinationOffset: [NaN, 0, 0]}}))
        .toEqual({applied: null, offset: null})
    })
  })


  describe('isSameEditFrame', () => {
    it('compares number for number, and a missing half only equals a missing half', () => {
      expect(isSameEditFrame(FRAME, {applied: [...FRAME.applied], offset: null})).toBe(true)
      expect(isSameEditFrame(FRAME, {applied: translation([-2600000, 0, -1200001]), offset: null})).toBe(false)
      expect(isSameEditFrame(FRAME, {...FRAME, offset: [0, 0, 0]})).toBe(false)
      expect(isSameEditFrame({applied: null, offset: null}, {})).toBe(true)
    })
  })


  describe('serializeEditLog and parseEditLog', () => {
    it('round-trip the ops and the frame, as the same canonical ops', () => {
      const rename = document({kind: EditOpKind.SET_PROPERTY, targets: [DOOR], payload: {key: 'Name', value: 'Front'}})
      const ops = [del(WALL), move(DOOR), rename]
      const {ok, text} = serializeEditLog(ops, FRAME)
      expect(ok).toBe(true)
      expect(text.split('\n')).toHaveLength(4)
      const parsed = parseEditLog(text)
      expect(parsed.ok).toBe(true)
      expect(parsed.frame).toEqual(FRAME)
      expect(parsed.ops).toEqual(ops)
      // Canonical: frozen copies, ready for applyEditOp.
      expect(Object.isFrozen(parsed.ops[1].payload.matrix)).toBe(true)
    })

    it('an empty log is a header alone', () => {
      const {text} = serializeEditLog([], {applied: null, offset: null})
      expect(parseEditLog(text)).toEqual({ok: true, frame: {applied: null, offset: null}, ops: []})
    })

    it('refuse to write a log past either cap', () => {
      const one = del(WALL)
      expect(serializeEditLog(new Array(MAX_EDIT_LOG_OPS + 1).fill(one), FRAME).ok).toBe(false)
      const long = document({kind: EditOpKind.SET_PROPERTY, targets: [WALL], payload: {key: 'Note', value: 'x'.repeat(MAX_EDIT_LOG_CHARS)}})
      expect(serializeEditLog([long], FRAME)).toEqual({ok: false, reason: 'the log is too large to save'})
    })
  })


  describe('parseEditLog on text it did not write', () => {
    const line = JSON.stringify(del(WALL))

    it.each([
      ['not text', null, 'not text'],
      ['too long', 'x'.repeat(MAX_EDIT_LOG_CHARS + 1), 'too large'],
      ['too many lines', `${header()}${'\n{}'.repeat(MAX_EDIT_LOG_OPS + 1)}`, 'too many edits'],
      ['a line that is not JSON', `${header()}\n{oops`, 'line 2 is not JSON'],
      ['no header', line, 'not an edit log'],
      ['an empty file', '', 'line 1 is not JSON'],
      ['a null header', 'null', 'not an edit log'],
      ['another version', `${header({version: 2})}\n${line}`, 'unknown version 2'],
      ['no frame', `${header({frame: undefined})}\n${line}`, 'the header has no valid frame'],
      ['a frame half that is not one', `${header({frame: {applied: [1, 2, 3], offset: null}})}`, 'the header has no valid frame'],
      ['a frame half left out', `${header({frame: {applied: null}})}`, 'the header has no valid frame'],
    ])('refuses %s', (name, text, reason) => {
      expect(parseEditLog(text)).toEqual({ok: false, reason})
    })

    it('refuses the whole file for one op that fails the op check, naming its line', () => {
      const withBatchId = JSON.stringify({...del(WALL), kind: EditOpKind.CREATE, payload: {batchId: 4}})
      const parsed = parseEditLog(`${header()}\n${line}\n${withBatchId}`)
      expect(parsed.ok).toBe(false)
      expect(parsed.reason).toMatch(/^line 3: per-load id "batchId"/)
      expect(parseEditLog(`${header()}\n${JSON.stringify({...del(WALL), extra: 1})}`).reason)
        .toMatch(/^line 2: .*unknown key "extra"/)
      expect(parseEditLog(`${header()}\n[]`).ok).toBe(false)
    })

    it('refuses a view op: only document edits are saved', () => {
      const view = makeEditOp({kind: EditOpKind.DELETE, layer: EditLayer.VIEW, targets: [WALL]})
      expect(parseEditLog(`${header()}\n${JSON.stringify(view)}`))
        .toEqual({ok: false, reason: 'line 2: only document edits are saved'})
    })
  })


  describe('replayEditLog', () => {
    it('applies every op in order and counts them', () => {
      const ops = [del(WALL), move(DOOR)]
      const seen = []
      const apply = (op) => {
        seen.push(op)
        return {ok: true}
      }
      expect(replayEditLog({frame: FRAME, ops}, {apply, frame: FRAME})).toEqual({applied: 2, skipped: []})
      expect(seen).toEqual(ops)
    })

    it('reports an op the model refuses with its reason, and still tries the ones after it', () => {
      const ops = [del(WALL), del(DOOR), move(DOOR)]
      const apply = jest.fn((op) => (op === ops[1] ? {ok: false, reason: 'unresolved'} : {ok: true}))
      expect(replayEditLog({frame: FRAME, ops}, {apply, frame: FRAME}))
        .toEqual({applied: 2, skipped: [{op: ops[1], reason: 'unresolved'}]})
      expect(apply).toHaveBeenCalledTimes(3)
    })

    it('over another frame, skips the ops that place by a matrix and applies the rest', () => {
      const create = document({kind: EditOpKind.CREATE, payload: {generator: 'extrusion'}})
      const copyInPlace = document({kind: EditOpKind.DUPLICATE, targets: [DOOR]})
      const copyMoved = document({kind: EditOpKind.DUPLICATE, targets: [DOOR], payload: {matrix: translation([1, 0, 0])}})
      const ops = [del(WALL), move(DOOR), create, copyInPlace, copyMoved]
      const apply = jest.fn(() => ({ok: true}))
      const moved = {applied: translation([0, 0, 5]), offset: null}
      const result = replayEditLog({frame: FRAME, ops}, {apply, frame: moved})
      expect(result.applied).toBe(2)
      expect(result.skipped).toEqual([ops[1], ops[2], ops[4]].map((op) => ({op, reason: FRAME_CHANGED_REASON})))
      expect(apply.mock.calls.map(([op]) => op)).toEqual([ops[0], ops[3]])
    })

    it('lets a throw from apply through: the scene is then unknown and the replay stops', () => {
      const apply = jest.fn(() => {
        throw new Error('backend')
      })
      expect(() => replayEditLog({frame: FRAME, ops: [del(WALL), del(DOOR)]}, {apply, frame: FRAME})).toThrow('backend')
      expect(apply).toHaveBeenCalledTimes(1)
    })
  })
})
