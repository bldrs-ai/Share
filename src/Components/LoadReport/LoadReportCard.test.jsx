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
  'Total: 4.000s, 214.000000 → 852.000000 MB heap | vertices=3 triangles=1 units=mm',
  'Warnings & errors (1): No units defined.',
]


/** @return {object} the render */
function renderCard() {
  return render(<ThemeCtx><LoadReportCard lines={LINES}/></ThemeCtx>)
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
    expect(screen.getByTestId('LoadReportCard-Geometry')).toHaveTextContent('1 triangles, 3 vertices')
    const stages = screen.getAllByTestId('LoadReportCard-Stage')
    expect(stages.map((row) => row.textContent)).toEqual([
      'Parsing3.201s',
      'Memory214.000000 → 852.000000 MB heap',
    ])
    expect(stages[0]).toHaveAttribute('title', LINES[4])
    expect(screen.getByTestId('LoadReportCard-Total')).toHaveTextContent('Total4.000s')
    expect(screen.getByTestId('LoadReportCard-Notes')).toHaveTextContent(LINES[6])
    // The host line is the full report's only.
    expect(screen.queryByText(LINES[0])).toBeNull()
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
