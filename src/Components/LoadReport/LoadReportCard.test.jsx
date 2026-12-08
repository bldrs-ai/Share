import React from 'react'
import {act, fireEvent, render, screen, within} from '@testing-library/react'
import {ThemeCtx} from '../../theme/Theme.fixture'
import LoadReportCard, {COPY_CONFIRM_MS} from './LoadReportCard'


const LINES = [
  'Share v1.0.1132, 214 MB heap before load',
  'Conway v1.379.1190',
  'Model: tower.ifc — IFC4, 38.1 MB',
  'Location: 46.9000° N, 8.2500° E, 402 m (IfcSite)',
  'Parsing: 3.201s, +210.512000 MB heap',
  'Total: 4.000s | vertices=3 triangles=1 units=mm',
  'JS Heap: 74.132 → 277.202 MiB',
  'Source: network download (GitHub); cached in this browser',
  'Warnings: 2 · Errors: 1',
  '  2× warning: AXIS2_PLACEMENT_3D produced a non-finite transform (NaN/Inf basis column) - a near-zero axis',
  '  1× error: CDT Exception (hemisphere: 0)',
  'Bounds: 0.120 × 0.086 × 0.021 m',
]
// The JS Heap line's samples in bytes, as the store's loadReportHeap holds
// them: 74.132425 and 277.201571 MiB.
const HEAP = {startBytes: 77733482, endBytes: 290666915}


/**
 * @param {object} [heap] the card's `heap` prop
 * @return {object} the render
 */
function renderCard(heap = HEAP) {
  return render(<ThemeCtx><LoadReportCard lines={LINES} heap={heap}/></ThemeCtx>)
}


describe('LoadReport/LoadReportCard', () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  it('lays the report out as the mocks do: model, geometry, stages, Total, heap, notes', () => {
    renderCard()
    const summary = screen.getByTestId('LoadReportCard-Summary')
    expect(within(summary).getByText('Model').nextSibling).toHaveTextContent('tower.ifc — IFC4, 38.1 MB')
    expect(within(summary).getByText('Location').nextSibling).toHaveTextContent('46.9000° N, 8.2500° E, 402 m (IfcSite)')
    expect(within(summary).getByText('Units').nextSibling).toHaveTextContent('millimeters')
    // Under Units, though the report writes it last.
    const labels = within(summary).getAllByRole('term').map((term) => term.textContent)
    expect(labels).toEqual(['Model', 'Location', 'Units', 'Bounds'])
    expect(within(summary).getByText('Bounds').nextSibling).toHaveTextContent('0.120 × 0.086 × 0.021 m')
    expect(screen.getByTestId('LoadReportCard-Geometry')).toHaveTextContent('1 triangles, 3 vertices')
    const stages = screen.getAllByTestId('LoadReportCard-Stage')
    expect(stages.map((row) => row.textContent)).toEqual(['Parsing3.201s'])
    expect(stages[0]).toHaveAttribute('title', LINES[4])
    expect(screen.getByTestId('LoadReportCard-Total')).toHaveTextContent('Total4.000s')
    expect(screen.getByTestId('LoadReportCard-Heap')).toHaveTextContent('JS Heap74.132 → 277.202 MiB')
    expect(screen.getByTestId('LoadReportCard-Notes')).toHaveTextContent(LINES[7])
    // The host line is the full report's only.
    expect(screen.queryByText(LINES[0])).toBeNull()
  })

  it('shows the heap in bytes when its unit is pressed, and in MiB again', () => {
    renderCard()
    const heap = screen.getByTestId('LoadReportCard-Heap')
    const toBytes = within(heap).getByRole('button', {name: 'MiB, show in bytes'})
    expect(toBytes).toHaveTextContent('MiB')
    fireEvent.click(toBytes)
    expect(heap).toHaveTextContent(
      `JS Heap${HEAP.startBytes.toLocaleString()} → ${HEAP.endBytes.toLocaleString()} B`)
    const toMib = within(heap).getByRole('button', {name: 'B, show in MiB'})
    fireEvent.click(toMib)
    expect(heap).toHaveTextContent('JS Heap74.132 → 277.202 MiB')
    // Both units are drawn with a dashed underline, so they read as pressable.
    expect(within(heap).getByRole('button')).toHaveStyle({textDecorationStyle: 'dashed'})
  })

  it('draws the heap\'s unit as plain text when it has no bytes to show', () => {
    renderCard(null)
    const heap = screen.getByTestId('LoadReportCard-Heap')
    expect(heap).toHaveTextContent('JS Heap74.132 → 277.202 MiB')
    expect(within(heap).queryByRole('button')).toBeNull()
  })

  it('counts warnings and errors on one line, their messages behind Details', () => {
    renderCard()
    const block = screen.getByTestId('LoadReportCard-Diagnostics')
    expect(screen.getByTestId('LoadReportCard-DiagnosticsSummary')).toHaveTextContent('Warnings: 2 · Errors: 1')
    const toggle = within(block).getByRole('button', {name: 'Details'})
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('LoadReportCard-Details')).toBeNull()
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const details = screen.getByRole('list', {name: 'Warnings and errors'})
    expect(toggle).toHaveAttribute('aria-controls', details.id)
    // Whole, not cut with an ellipsis.
    expect(within(details).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '2× warning: AXIS2_PLACEMENT_3D produced a non-finite transform (NaN/Inf basis column) - a near-zero axis',
      '1× error: CDT Exception (hemisphere: 0)',
    ])
    fireEvent.click(toggle)
    expect(screen.queryByTestId('LoadReportCard-Details')).toBeNull()
  })

  it('shows every line verbatim under Full report', () => {
    renderCard()
    const toggle = screen.getByTestId('LoadReportCard-FullToggle')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('LoadReportText')).toBeNull()
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const full = screen.getByRole('region', {name: 'Full load report'})
    expect(full.textContent).toBe(LINES.join('\n'))
    expect(toggle).toHaveAttribute('aria-controls', full.id)
    fireEvent.click(toggle)
    expect(screen.queryByTestId('LoadReportText')).toBeNull()
  })

  it('copies the whole report, says so, then says Copy report again', async () => {
    jest.useFakeTimers()
    const writeText = jest.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText}})
    renderCard()
    const copy = screen.getByTestId('LoadReportCard-Copy')
    expect(copy).toHaveTextContent('Copy report')
    await act(async () => {
      fireEvent.click(copy)
      // The clipboard's promise settles before the label changes.
      await Promise.resolve()
    })
    expect(writeText).toHaveBeenCalledWith(LINES.join('\n'))
    expect(copy).toHaveTextContent('Report copied')
    act(() => {
      jest.advanceTimersByTime(COPY_CONFIRM_MS)
    })
    expect(copy).toHaveTextContent('Copy report')
    delete navigator.clipboard
  })
})
