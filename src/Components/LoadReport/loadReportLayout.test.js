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
  'Total: 46.310s, 214.000000 → 852.000000 MB heap | vertices=8797336 triangles=11573421 units=m',
  'Warnings & errors (3): No units defined. (×3)',
  'Health: stray geometry excluded from view framing (2 meshes)',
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
    expect(layout.total).toEqual({time: '46.310s', memory: '214.000000 → 852.000000 MB heap', line: REPORT[10]})
    expect(layout.geometry).toBe(`${(11573421).toLocaleString()} triangles, ${(8797336).toLocaleString()} vertices`)
    expect(layout.units).toBe('meters')
    // Lines with a colon in their label are notes, not stages; the host and
    // engine lines are the full report's only.
    expect(layout.notes).toEqual([REPORT[6], REPORT[9], REPORT[11], REPORT[12]])
  })

  it('reads a Total line without a heap or a summary', () => {
    const layout = loadReportLayout(['Total: 1.000s'])
    expect(layout.total).toEqual({time: '1.000s', memory: null, line: 'Total: 1.000s'})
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
      ['Total: 1.000s, 2 → 3 MB heap | vertices=12 units=0.3048 m triangles=4 engineWasmMb=7'])
    expect(layout.units).toBe('0.3048 m')
    expect(layout.geometry).toBe('4 triangles, 12 vertices')
    expect(layout.total.memory).toBe('2 → 3 MB heap')
  })

  it('makes a stage-shaped line after Total a note', () => {
    const layout = loadReportLayout(['Total: 1.000s', 'Fixups: 0.100s'])
    expect(layout.stages).toEqual([])
    expect(layout.notes).toEqual(['Fixups: 0.100s'])
  })

  it('is empty for no report', () => {
    expect(loadReportLayout(undefined)).toEqual(
      {model: null, location: null, stages: [], total: null, geometry: null, units: null, notes: []})
  })
})
