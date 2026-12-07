// Deep imports through conway's `./src/*` export map (stepFormat.js takes the
// same route). These are the parsers the engine's own open uses
// (`compat/web-ifc/ifc_api_model_passthrough_factory.js`), already in the
// bundle through ConwayEngine, so checking adds no code.
import ModelFormatDetector, {
  ModelFormatType,
  describeUnrecognizedModel,
} from '@bldrs-ai/conway/src/format_detection/model_format_detector'
import ParsingBuffer from '@bldrs-ai/conway/src/parsing/parsing_buffer'
import {ParseResult} from '@bldrs-ai/conway/src/step/parsing/step_parser'
import IfcStepParser from '@bldrs-ai/conway/src/ifc/ifc_step_parser'
import Ifc4x3StepParser from '@bldrs-ai/conway/src/ifc/ifc4x3_step_parser'
import {selectIfcSchemaKindForHeader} from '@bldrs-ai/conway/src/ifc/ifc_schema_selection'
import AP214StepParser from '@bldrs-ai/conway/src/AP214E3_2010/ap214_step_parser'


/**
 * Parse ISO-10303-21 text with conway's own parsers, without opening it as a
 * model: for text the assistant wrote (`tools/createTools.js`), so that a
 * mistake comes back to the agent as a precise reason, and never reaches the
 * user as a failed load.
 *
 * Conway's index is lazy: `parseDataToModel` checks each record's framing,
 * not its contents. So after it, this walks every entity and reads every
 * attribute, which is where a wrong argument count, a dangling `#ref` or a
 * wrongly typed value shows. An unknown entity name is not indexed at all;
 * it shows as a record the walk never reaches.
 *
 * A pass is not a promise that the model renders: geometry is built only on
 * the real open. It is the part the agent can fix from a message.
 */


/** Most attribute problems listed: enough to fix a pattern, small enough for a tool result. */
const MAX_PROBLEMS = 12
const MAX_EXCERPT_CHARS = 200
// A record's head: `#12 = IFCWALL(` or `#12=(` for a complex entity.
const RECORD_HEAD = /#(\d+)\s*=\s*([A-Za-z0-9_]*)\s*\(/g


/**
 * @param {Uint8Array} bytes the file's bytes
 * @return {object} `{ok: true, format, entities}` or `{ok: false, format?,
 *   stage, message, byte?, line?, excerpt?, problems?}`. `format` is 'ifc' or
 *   'step'; `stage` is 'header', 'data' or 'entities'.
 */
export function checkPart21Parse(bytes) {
  const detected = ModelFormatDetector.detect(new ParsingBuffer(bytes))
  if (detected === undefined) {
    // Conway's own reason, e.g. "STEP header syntax error at byte 117".
    return {ok: false, stage: 'header', message: describeUnrecognizedModel(bytes)}
  }
  const format = detected === ModelFormatType.IFC ? 'ifc' : 'step'
  const text = new TextDecoder().decode(bytes)
  const at = (byte) => ({byte, ...lineAt(text, byte)})

  let parser = format === 'ifc' ? IfcStepParser.Instance : AP214StepParser.Instance
  let input = new ParsingBuffer(bytes)
  let [header, headerResult] = parser.parseHeader(input)
  if (headerResult !== ParseResult.COMPLETE) {
    return {ok: false, format, stage: 'header', message: `header ${resultName(headerResult)}`, ...at(input.cursor)}
  }
  // IFC4X3 has its own schema, so its own parser (conway's routing).
  if (format === 'ifc' && safeSchemaKind(header) === 'ifc4x3') {
    parser = Ifc4x3StepParser.Instance
    input = new ParsingBuffer(bytes);
    [header, headerResult] = parser.parseHeader(input)
  }
  const [dataResult, model] = parser.parseDataToModel(input)
  if (dataResult !== ParseResult.COMPLETE || !model) {
    return {ok: false, format, stage: 'data', message: `DATA section ${resultName(dataResult)}`,
      ...at(input.cursor)}
  }

  const seen = new Set()
  const problems = []
  for (const entity of model) {
    seen.add(entity.expressID)
    if (problems.length < MAX_PROBLEMS) {
      const problem = attributeProblem(entity)
      if (problem) {
        problems.push(problem)
      }
    }
  }
  for (const match of text.matchAll(RECORD_HEAD)) {
    const id = Number(match[1])
    // A complex entity (`#5=(A() B())`) has no name before its paren.
    if (!seen.has(id) && match[2] !== '' && problems.length < MAX_PROBLEMS) {
      problems.push({id, type: match[2].toUpperCase(),
        message: `unknown entity type ${match[2].toUpperCase()} in this schema`})
      seen.add(id)
    }
  }
  if (problems.length > 0) {
    return {ok: false, format, stage: 'entities',
      message: `${problems.length}${problems.length === MAX_PROBLEMS ? '+' : ''} entities could not be read`,
      problems}
  }
  return {ok: true, format, entities: seen.size}
}


// The reads that fail only on a malformed record, so are the writer's to fix.
// Everything else a getter throws on valid files too, measured on both
// fixtures and twoRootShells.step: "Function not implemented." (AP214's
// unimplemented getters, thousands of them), a plain-string "not yet
// implemented" (IFC's derived attributes), and "Value in STEP was incorrectly
// typed", which is what a valid `*` reads as where a complex entity
// re-declares an attribute as derived (`NAMED_UNIT(*)` in a unit's
// `dimensions`). A wrong type this misses fails on the real open instead,
// which the tool reports to the agent too.
const MALFORMED_READ = /too few fields|is not in the index/


/**
 * Read each attribute of `entity` and report the first that fails the way
 * only a malformed record does ({@link MALFORMED_READ}).
 *
 * @param {object} entity a conway entity
 * @return {object|null} `{id, type, attribute, message}`
 */
function attributeProblem(entity) {
  for (const name of attributeNames(entity)) {
    try {
      // eslint-disable-next-line no-unused-expressions
      entity[name]
    } catch (e) {
      if (e instanceof Error && MALFORMED_READ.test(e.message)) {
        return {id: entity.expressID, type: entity.constructor.name.toUpperCase(), attribute: name,
          message: e.message}
      }
    }
  }
  return null
}


/**
 * @param {object} entity
 * @return {Array<string>} the getters its generated classes declare, up to
 *   conway's base class (whose own getters are bookkeeping)
 */
function attributeNames(entity) {
  const names = []
  for (let proto = Object.getPrototypeOf(entity); proto && proto !== Object.prototype;
    proto = Object.getPrototypeOf(proto)) {
    if (proto.constructor?.name === 'StepEntityBase') {
      break
    }
    for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(proto))) {
      if (descriptor.get && !names.includes(name)) {
        names.push(name)
      }
    }
  }
  return names
}


/**
 * @param {object} header conway's StepHeader
 * @return {string|null} 'ifc4' or 'ifc4x3', or null when conway can't tell
 */
function safeSchemaKind(header) {
  try {
    return selectIfcSchemaKindForHeader(header)
  } catch {
    return null
  }
}


/**
 * @param {number} result a conway ParseResult
 * @return {string} for a message
 */
function resultName(result) {
  switch (result) {
    case ParseResult.INCOMPLETE: return 'ends early'
    case ParseResult.SYNTAX_ERROR: return 'syntax error'
    case ParseResult.MISSING_TYPE: return 'names an unknown type'
    case ParseResult.INVALID_STEP: return 'is not valid STEP'
    default: return 'could not be parsed'
  }
}


/**
 * @param {string} text
 * @param {number} byte an offset (ASCII text, so also a character offset)
 * @return {{line: number, excerpt: string}} the 1-based line it falls on, and that line
 */
export function lineAt(text, byte) {
  const offset = Math.max(0, Math.min(byte, text.length))
  const start = text.lastIndexOf('\n', offset - 1) + 1
  const end = text.indexOf('\n', offset)
  const line = text.slice(0, start).split('\n').length
  return {line, excerpt: text.slice(start, end === -1 ? undefined : end).slice(0, MAX_EXCERPT_CHARS)}
}
