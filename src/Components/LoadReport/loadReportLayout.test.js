/* eslint-disable no-magic-numbers */
// Dates, counts and sha lengths are fixture data.
import {loadReportLayout} from './loadReportLayout'


// A report in load-log-format.md's shape, one line of each kind.
const REPORT = [
  'Share v1.0.1132, 214 MB heap before load',
  'Model: tower.ifc — IFC, 38.1 MB',
  'Conway v1.379.1190',
  'Model: tower.ifc — IFC4, 38.1 MB, Revit 2024',
  'Location: 46.9000° N, 8.2500° E, 402 m (IfcSite)',
  'Download: 2.145s, +40.001234 MB heap',
  'Preview: first mesh 0.275s, 539 emitted',
  'Parsing: 3.201s, +210.512000 MB heap',
  'Geometry [0%........56%] 41.004s, +388.250000 MB heap',
  'Engine source I/O: sync access handle, 12 reads, 3 MB, 0.500s',
  'Total: 46.310s | vertices=8797336 triangles=11573421 units=m',
  'JS Heap: 214.000 → 852.000 MiB',
  'Warnings: 3 · Errors: 1',
  '  3× warning: No units defined.',
  '  1× error: CDT Exception (hemisphere: 0)',
  'Health: stray geometry excluded from view framing (2 meshes)',
  'Bounds: 41.3 × 12.0 × 9.6 m',
]


describe('LoadReport/loadReportLayout', () => {
  it('places each kind of line, leaving the lines\' own text as it is', () => {
    const layout = loadReportLayout(REPORT)
    // The header's fuller Model line wins over the format's first one.
    expect(layout.model).toBe('tower.ifc — IFC4, 38.1 MB, Revit 2024')
    expect(layout.location).toBe('46.9000° N, 8.2500° E, 402 m (IfcSite)')
    expect(layout.stages.map(({label, time}) => [label, time])).toEqual([
      ['Download', '2.145s'],
      ['Parsing', '3.201s'],
      ['Geometry', '41.004s'],
    ])
    expect(layout.stages[0].rest).toBe('+40.001234 MB heap')
    expect(layout.stages[2].line).toBe(REPORT[8])
    expect(layout.total).toEqual({time: '46.310s', line: REPORT[10]})
    expect(layout.heap).toEqual({start: '214.000', end: '852.000', unit: 'MiB', line: REPORT[11]})
    expect(layout.geometry).toBe(`${(11573421).toLocaleString()} triangles, ${(8797336).toLocaleString()} vertices`)
    expect(layout.units).toBe('meters')
    // Written after Total, once the model is framed; shown under Units.
    expect(layout.bounds).toBe('41.3 × 12.0 × 9.6 m')
    // The counts line, and the messages under it without their indent.
    expect(layout.diagnostics).toEqual({
      summary: 'Warnings: 3 · Errors: 1',
      details: ['3× warning: No units defined.', '1× error: CDT Exception (hemisphere: 0)'],
    })
    // Lines with a colon in their label are notes, not stages; the host and
    // engine lines are the full report's only.
    expect(layout.notes).toEqual([REPORT[6], REPORT[9], REPORT[15]])
  })

  it('has no Location, Bounds, heap or diagnostics a report doesn\'t write', () => {
    // A STEP report: no Location line (#2550).
    const layout = loadReportLayout(['Model: part.stp — AP214, 1.0 MB', 'Total: 1.000s | units=m'])
    expect(layout.location).toBeNull()
    expect(layout.bounds).toBeNull()
    expect(layout.heap).toBeNull()
    expect(layout.diagnostics).toBeNull()
  })

  it('takes an indented line for a listed message only under the warnings line', () => {
    const layout = loadReportLayout(['  2× warning: stray', 'Warnings: 2 · Errors: 0', '  2× warning: kept'])
    expect(layout.notes).toEqual(['  2× warning: stray'])
    expect(layout.diagnostics.details).toEqual(['2× warning: kept'])
  })

  it('reads a Total line without a heap or a summary', () => {
    const layout = loadReportLayout(['Total: 1.000s'])
    expect(layout.total).toEqual({time: '1.000s', line: 'Total: 1.000s'})
    expect(layout.geometry).toBeNull()
    expect(layout.units).toBeNull()
  })

  it('names units it doesn\'t know as the loader wrote them, and a count it couldn\'t read as ?', () => {
    const layout = loadReportLayout(['Total: 1.000s | vertices=? units=0.3048 m'])
    expect(layout.geometry).toBe('? vertices')
    // ShareIfcLoader writes a factor unit with a space; it is kept whole.
    expect(layout.units).toBe('0.3048 m')
  })

  it('keeps a spaced value whole when another field follows it', () => {
    const layout = loadReportLayout(
      ['Total: 1.000s | vertices=12 units=0.3048 m triangles=4 engineWasmMb=7'])
    expect(layout.units).toBe('0.3048 m')
    expect(layout.geometry).toBe('4 triangles, 12 vertices')
    expect(layout.total.time).toBe('1.000s')
  })

  it('makes a stage-shaped line after Total a note', () => {
    const layout = loadReportLayout(['Total: 1.000s', 'Fixups: 0.100s'])
    expect(layout.stages).toEqual([])
    expect(layout.notes).toEqual(['Fixups: 0.100s'])
  })

  it('is empty for no report', () => {
    expect(loadReportLayout(undefined)).toEqual(
      {
        model: null, location: null, bounds: null, stages: [], total: null, heap: null,
        diagnostics: null, geometry: null, units: null, notes: [],
      })
  })
})
