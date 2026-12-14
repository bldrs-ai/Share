import React from 'react'
import {act, fireEvent, render, screen, waitFor, renderHook} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import {MockModel} from '../../utils/IfcMock.test'
import useStore from '../../store/useStore'
import Properties, {PROPERTIES_LOADING_MESSAGE} from './Properties'


test('Properties for single element', async () => {
  const testLabel = 10
  const {result} = renderHook(() => useStore((state) => state))
  await act(() => {
    result.current.setSelectedElement({expressID: 10})
    result.current.setModel(new MockModel)
  })

  const {getByText} = render(
    <ShareMock>
      <Properties/>
    </ShareMock>)
  await waitFor(() => screen.getByText(testLabel))
  expect(getByText(testLabel)).toBeInTheDocument()
})


/**
 * The panel awaits the engine for every selection, and an earlier selection's
 * answer can arrive AFTER a later one's: a deep container's read takes longer,
 * and under ?feature=engineWorker each read is a round trip to the worker, so
 * clicking down the NavTree while it loads queues them up. The late answer
 * must not replace what is on screen for the current selection.
 */
test('a slow answer for an earlier selection does not overwrite the current one', async () => {
  let releaseFirst
  const firstHeld = new Promise((resolve) => {
    releaseFirst = resolve
  })
  const lines = {
    1: {expressID: 1, Name: {type: 1, value: 'Earlier selection'}},
    2: {expressID: 2, Name: {type: 1, value: 'Current selection'}},
  }
  const model = {
    getItemProperties: async (id) => {
      if (id === 1) {
        await firstHeld
      }
      return structuredClone(lines[id])
    },
    getPropertySets: () => Promise.resolve([]),
  }
  const {result} = renderHook(() => useStore((state) => state))
  await act(() => {
    result.current.setModel(model)
    result.current.setSelectedElement({expressID: 1})
  })
  render(
    <ShareMock>
      <Properties/>
    </ShareMock>)
  await act(() => {
    result.current.setSelectedElement({expressID: 2})
  })
  expect(await screen.findByText('Current selection')).toBeInTheDocument()
  await act(async () => {
    releaseFirst()
    await firstHeld
  })
  // Let the released read finish building its (discarded) table.
  const SETTLE_MS = 50
  await act(() => new Promise((resolve) => setTimeout(resolve, SETTLE_MS)))
  expect(screen.getByText('Current selection')).toBeInTheDocument()
  expect(screen.queryByText('Earlier selection')).not.toBeInTheDocument()
})


// TODO(pablo):
/*
test('Properties for testObj', async () => {
  const testLabel = 'Test node label'
  const {getByText} = render(mockRoutes(
      <Properties
        model={new MockModel}
        element={testObj} />,
  ))
  await waitFor(() => screen.getByText(testLabel))
  expect(getByText(testLabel)).toBeInTheDocument()
})
*/


/**
 * A created element's id is minted clear of the tree's and the geometry's
 * ids, not of every entity in the source, so the source can hold another
 * entity under it. The panel shows what the selection carries and reads
 * nothing by that id.
 */
test('a created element shows its own properties, not the source entity under its id', async () => {
  const CREATED_ID = 2010
  const getItemProperties = jest.fn(() => Promise.resolve(
    {expressID: CREATED_ID, Name: {type: 1, value: 'A source shape definition'}}))
  const getPropertySets = jest.fn(() => Promise.resolve([]))
  const createdElement = (id) => (id === CREATED_ID ? {ref: 'g0', props: {}} : null)
  await act(() => {
    useStore.setState({
      model: {getItemProperties, getPropertySets},
      editContext: {backend: {createdElement}},
      selectedElement: {expressID: CREATED_ID, Name: {type: 1, value: 'Box'}},
    })
  })
  render(
    <ShareMock>
      <Properties/>
    </ShareMock>)
  expect(await screen.findByText('Box')).toBeInTheDocument()
  expect(screen.queryByText('A source shape definition')).not.toBeInTheDocument()
  expect(getItemProperties).not.toHaveBeenCalled()
  expect(getPropertySets).not.toHaveBeenCalled()
  await act(() => {
    useStore.setState({editContext: null, selectedElement: null})
  })
})


/**
 * A model whose element 1 is named 'Element' and carries the given property
 * sets, each `{expressID, Name}` (enough for a set's table).
 *
 * @param {Array<string>} setNames
 * @return {MockModel}
 */
function modelWithSets(setNames) {
  const FIRST_SET_ID = 50
  const model = new MockModel({1: {expressID: 1, Name: {type: 1, value: 'Element'}}})
  model.getPropertySets = () => Promise.resolve(
    setNames.map((name, i) => ({expressID: FIRST_SET_ID + i, Name: {type: 1, value: name}})))
  return model
}


describe('Property sets (both shells, #2583)', () => {
  afterEach(() => {
    act(() => useStore.setState({selectedElement: null, model: null}))
  })

  // createPsetsList returned its list wrapped in another array, whose length
  // was always 1, so the heading and its toggle showed with no sets at all.
  it('an element with no sets shows no sets heading', async () => {
    await act(() => useStore.setState({model: modelWithSets([]), selectedElement: {expressID: 1}}))
    render(<ShareMock><Properties/></ShareMock>)
    expect(await screen.findByText('Element')).toBeInTheDocument()
    // Let the (empty) property sets land after the table.
    await waitFor(() => expect(screen.queryByText('Property sets')).not.toBeInTheDocument())
    const SETTLE_MS = 50
    await act(() => new Promise((resolve) => setTimeout(resolve, SETTLE_MS)))
    expect(screen.queryByText('Property sets')).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('an element with a set still shows the heading in the old shell', async () => {
    await act(() => useStore.setState({model: modelWithSets(['Pset_A']), selectedElement: {expressID: 1}}))
    render(<ShareMock><Properties/></ShareMock>)
    expect(await screen.findByText('Property sets')).toBeInTheDocument()
    expect(screen.getByText('Pset_A')).toBeInTheDocument()
  })

  // Every set carried the same literal id pair, so two sets duplicated ids
  // and each summary's aria-controls named the first set's region.
  it('each set\'s ids are unique, and each summary controls its own region', async () => {
    await act(() => useStore.setState({model: modelWithSets(['Pset_A', 'Pset_B']), selectedElement: {expressID: 1}}))
    const {container} = render(<ShareMock><Properties/></ShareMock>)
    await screen.findByText('Pset_B')
    const ids = [...container.querySelectorAll('[id]')].map((el) => el.id)
    expect(new Set(ids).size).toBe(ids.length)
    const summaries = screen.getAllByRole('button', {expanded: false})
      .filter((el) => el.getAttribute('aria-controls'))
    expect(summaries).toHaveLength(2)
    const controlled = summaries.map((el) => el.getAttribute('aria-controls'))
    expect(controlled[0]).not.toBe(controlled[1])
    controlled.forEach((regionId, i) => {
      const region = container.ownerDocument.getElementById(regionId)
      expect(region).not.toBeNull()
      expect(region.getAttribute('aria-labelledby')).toBe(summaries[i].id)
    })
  })
})


describe('Hosted Properties (the new shell, #2583)', () => {
  afterEach(() => {
    act(() => useStore.setState({selectedElement: null, model: null}))
  })

  it('draws no card and no sets heading; sets are sections, the first open', async () => {
    await act(() => useStore.setState({model: modelWithSets(['Pset_A', 'Pset_B']), selectedElement: {expressID: 1}}))
    const {container} = render(<ShareMock><Properties isHosted/></ShareMock>)
    await screen.findByText('Pset_B')
    expect(container.querySelector('.MuiPaper-elevation1')).toBeNull()
    expect(screen.queryByText('Property sets')).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    const sets = screen.getAllByTestId('PropertySet')
    expect(sets).toHaveLength(2)
    // Still open once every effect has run (an effect once closed it on mount).
    const SETTLE_MS = 50
    await act(() => new Promise((resolve) => setTimeout(resolve, SETTLE_MS)))
    expect(screen.getByRole('button', {name: 'Pset_A'})).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', {name: 'Pset_B'})).toHaveAttribute('aria-expanded', 'false')
  })

  it('labels and values are mono, the label at the small size', async () => {
    await act(() => useStore.setState({model: modelWithSets([]), selectedElement: {expressID: 1}}))
    render(<ShareMock><Properties isHosted/></ShareMock>)
    const value = await screen.findByText('Element')
    const label = screen.getByText('Name')
    expect(getComputedStyle(value).fontFamily).toBe('monospace')
    expect(getComputedStyle(label).fontFamily).toBe('monospace')
    expect(getComputedStyle(label).fontSize).toBe('12px')
    expect(getComputedStyle(value).fontSize).toBe('15px')
  })

  it('"Expand all" shows with two sets and opens and closes them all', async () => {
    await act(() => useStore.setState({model: modelWithSets(['Pset_A', 'Pset_B']), selectedElement: {expressID: 1}}))
    render(<ShareMock><Properties isHosted/></ShareMock>)
    const expandAll = await screen.findByRole('button', {name: 'Expand all'})
    fireEvent.click(expandAll)
    await waitFor(() =>
      expect(screen.getByRole('button', {name: 'Pset_B'})).toHaveAttribute('aria-expanded', 'true'))
    expect(screen.getByRole('button', {name: 'Pset_A'})).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByRole('button', {name: 'Collapse all'}))
    await waitFor(() =>
      expect(screen.getByRole('button', {name: 'Pset_A'})).toHaveAttribute('aria-expanded', 'false'))
    expect(screen.getByRole('button', {name: 'Pset_B'})).toHaveAttribute('aria-expanded', 'false')
  })

  it('no "Expand all" with one set', async () => {
    await act(() => useStore.setState({model: modelWithSets(['Pset_A']), selectedElement: {expressID: 1}}))
    render(<ShareMock><Properties isHosted/></ShareMock>)
    await screen.findByText('Pset_A')
    expect(screen.queryByRole('button', {name: /(Expand|Collapse) all/})).not.toBeInTheDocument()
  })

  it('shows one line while the first table is read', async () => {
    let release
    const held = new Promise((resolve) => {
      release = resolve
    })
    const model = modelWithSets([])
    model.getItemProperties = async (id) => {
      await held
      return {expressID: id, Name: {type: 1, value: 'Element'}}
    }
    await act(() => useStore.setState({model, selectedElement: {expressID: 1}}))
    render(<ShareMock><Properties isHosted/></ShareMock>)
    expect(screen.getByText(PROPERTIES_LOADING_MESSAGE)).toBeInTheDocument()
    await act(async () => {
      release()
      await held
    })
    expect(await screen.findByText('Element')).toBeInTheDocument()
    expect(screen.queryByText(PROPERTIES_LOADING_MESSAGE)).not.toBeInTheDocument()
  })
})
