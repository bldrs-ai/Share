import {setTag} from '@sentry/react'
import {
  OpenKind, modelOpenKind, modelViewerKind, resetModelOpenReportForTest, tagModelOpen,
} from './reportModelOpen'


jest.mock('@sentry/react', () => ({setTag: jest.fn()}))


describe('utils/reportModelOpen', () => {
  let originalLocation
  const setSearch = (search) => {
    Object.defineProperty(window, 'location', {writable: true, value: {...originalLocation, search}})
  }

  beforeEach(() => {
    originalLocation = window.location
    resetModelOpenReportForTest()
    setTag.mockClear()
  })

  afterEach(() => {
    Object.defineProperty(window, 'location', {writable: true, value: originalLocation})
  })

  it('the page\'s first open is `page`, every later one `in_app`, and a reload keeps its open\'s kind', () => {
    const a = {filepath: '/index.ifc'}
    const b = {filepath: '/box.ifc'}
    // A return to A is a new route result, so a new open (routes/modelOpen.ts).
    const aAgain = {filepath: '/index.ifc'}
    expect(modelOpenKind(a)).toBe(OpenKind.PAGE)
    // The same route result again: a theme or view-settings reload.
    expect(modelOpenKind(a)).toBe(OpenKind.PAGE)
    expect(modelOpenKind(b)).toBe(OpenKind.IN_APP)
    expect(modelOpenKind(aAgain)).toBe(OpenKind.IN_APP)
    expect(modelOpenKind(b)).toBe(OpenKind.IN_APP)
  })

  it('no route, no kind', () => {
    expect(modelOpenKind(null)).toBeUndefined()
    expect(modelOpenKind({filepath: '/index.ifc'})).toBe(OpenKind.PAGE)
  })

  it('tags Sentry with the open\'s kind, the page\'s nav mode and its viewer, closed values only', () => {
    setSearch('')
    expect(tagModelOpen({filepath: '/a/private/name.ifc'})).toBe(OpenKind.PAGE)
    expect(setTag.mock.calls).toEqual([['model_open', 'page'], ['model_nav', 'in-app'], ['model_viewer', 'built']])

    setTag.mockClear()
    setSearch('?feature=disableSpaModelNav')
    expect(tagModelOpen({filepath: '/b.ifc'})).toBe(OpenKind.IN_APP)
    expect(setTag.mock.calls).toEqual([
      ['model_open', 'in_app'], ['model_nav', 'page-load:disableSpaModelNav'], ['model_viewer', 'built']])
  })

  // open-t200 slice 2e: a failure in a kept viewer tells itself apart from one
  // in a viewer built for the open, and from a viewer per open.
  it('model_viewer: kept or built under one viewer, the reason under a viewer per open', () => {
    setSearch('')
    expect(modelViewerKind(true)).toBe('kept')
    expect(modelViewerKind(false)).toBe('built')
    tagModelOpen({filepath: '/a.ifc'}, {isViewerKept: true})
    expect(setTag).toHaveBeenCalledWith('model_viewer', 'kept')

    setSearch('?feature=disableSingleViewer')
    expect(modelViewerKind(true)).toBe('per-open:disableSingleViewer')
    expect(modelViewerKind(false)).toBe('per-open:disableSingleViewer')
  })

  it('never throws into a load', () => {
    setTag.mockImplementation(() => {
      throw new Error('sentry down')
    })
    try {
      expect(tagModelOpen({filepath: '/a.ifc'})).toBe(OpenKind.PAGE)
    } finally {
      setTag.mockReset()
    }
  })
})
