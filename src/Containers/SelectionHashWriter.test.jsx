import React from 'react'
import {act, render} from '@testing-library/react'
import {BrowserRouter, useNavigate} from 'react-router-dom'
import useStore from '../store/useStore'
import SelectionHashWriter, {modelFileInPath} from './SelectionHashWriter'


/* eslint-disable no-magic-numbers */


let navigateRef = null
/**
 * Hands the test react-router's navigate, the way an open surface has it.
 *
 * @return {null}
 */
function NavigateGrabber() {
  navigateRef = useNavigate()
  return null
}


describe('Containers/SelectionHashWriter', () => {
  const viewer = {isolator: {ifcModel: {}, _isSceneGraphModel: () => false}}

  beforeEach(() => {
    window.history.replaceState(null, '', '/share/v/p/index.ifc/81/621')
    act(() => useStore.setState({
      viewer,
      model: {name: 'A'},
      isModelReady: true,
      selectedAnchorIds: [621],
      selectedOccurrencePath: null,
    }))
  })

  const renderWriter = () => render(
    <BrowserRouter>
      <NavigateGrabber/>
      <SelectionHashWriter/>
    </BrowserRouter>)

  it('writes a single selection the path no longer names, within its model', () => {
    renderWriter()
    expect(window.location.hash).toBe('')
    act(() => navigateRef('/share/v/p/index.ifc/81/999'))
    expect(window.location.hash).toBe('#sel:e621')
  })

  // open-205 #2021: an in-app open (or a Back) changes the path before the
  // left model and its selection are replaced.
  it('writes nothing into another model\'s URL while the left model is still up', () => {
    renderWriter()
    act(() => navigateRef('/share/v/gh/bldrs-ai/test-models/main/ifc/misc/box.ifc'))
    expect(window.location.hash).toBe('')
    // The next model, ready, writes its own selection again.
    act(() => useStore.setState({model: {name: 'B'}}))
    expect(window.location.hash).toBe('#sel:e621')
  })

  // open-t200 slice 2e's burn-in: with one viewer for the page the viewer is
  // the same object for every model, so keying on it kept the first model's
  // file and wrote nothing for any model after it. A viewer per open
  // (`disableSingleViewer`) gives each model a new viewer as well; the key is
  // the model either way.
  it('writes the next model\'s selection in the same viewer, and keeps doing so after a second switch', () => {
    renderWriter()
    const switchTo = (name, path) => {
      act(() => useStore.setState({isModelReady: false, model: null, selectedAnchorIds: []}))
      act(() => navigateRef(path))
      act(() => useStore.setState({isModelReady: true, model: {name}}))
    }
    for (const [name, path] of [
      ['B', '/share/v/gh/bldrs-ai/test-models/main/ifc/misc/box.ifc'],
      ['C', '/share/v/p/index.step'],
    ]) {
      switchTo(name, path)
      expect(useStore.getState().viewer).toBe(viewer)
      expect(window.location.hash, `nothing selected in ${name} yet`).toBe('')
      act(() => useStore.setState({selectedAnchorIds: [7, 8]}))
      expect(window.location.hash, `${name}'s two rows`).toBe('#sel:e7,e8')
    }
  })

  // #2531: one STEP id under two parents is two things selected, written by
  // occurrence; and a multi-selection's last remaining occurrence is written
  // too, since the path names the first pick, which can be its twin.
  it('writes a STEP multi-selection\'s occurrences, even down to one', () => {
    window.history.replaceState(null, '', '/share/v/p/index.step/1/20/30')
    act(() => useStore.setState({
      selectedAnchorIds: [30],
      selectedOccurrenceRows: [
        {nodeId: 30, occurrencePath: [20, 30], solidExpressId: null},
        {nodeId: 30, occurrencePath: [21, 30], solidExpressId: null},
      ],
    }))
    renderWriter()
    expect(window.location.hash).toBe('#sel:o20.30,o21.30')
    act(() => useStore.setState({
      selectedOccurrenceRows: [{nodeId: 30, occurrencePath: [21, 30], solidExpressId: null}],
    }))
    expect(window.location.hash).toBe('#sel:o21.30')
    act(() => useStore.setState({selectedOccurrenceRows: null, selectedAnchorIds: []}))
  })

  it('names the model by its file, or a Drive route by its file id, whatever element path follows', () => {
    expect(modelFileInPath('/share/v/p/index.ifc/81/621')).toBe('/share/v/p/index.ifc')
    expect(modelFileInPath('/share/v/gh/o/r/main/as1.stp/1/2')).toBe('/share/v/gh/o/r/main/as1.stp')
    expect(modelFileInPath('/share/v/g/1AbC_d-9/12/34')).toBe('/share/v/g/1AbC_d-9')
    expect(modelFileInPath('/share/v/g/https:/drive.google.com/file/d/1AbC_d-9/view'))
      .toBe('/share/v/g/https:/drive.google.com/file/d/1AbC_d-9')
    expect(modelFileInPath('/share/v/g/1AbC')).not.toBe(modelFileInPath('/share/v/g/2XyZ'))
  })
})
