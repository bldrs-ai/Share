import {useEffect} from 'react'
import debug from '../../utils/debug'
import {requestPaint} from '../../viewer/three/renderDemand'
import useStore from '../../store/useStore'
import {writeSelectedPlaceMarkHash} from './placemarkActions'
import {PlacemarkHandlers, bindPlaceMark, markerGroupsOf} from './placemarkHandlers'


/**
 * The connector for the viewer's PlaceMark: gives each viewer context its
 * PlaceMark (released with the context), keeps the markers' visibility in
 * step with the Notes panel, hands the model over as what a marker is
 * dropped on, and keeps the URL showing the selected marker. It draws
 * nothing and decides nothing: the hash is `placemarkActions.js`, the
 * markers' placement and selection `placemarkHandlers.js`.
 *
 * Mounted once, by `Containers/ViewerLinks.jsx` from CadView. `binding` is
 * null until the viewer and a shown model exist (the controls this replaces
 * were drawn only then); a PlaceMark is released when it goes back to null,
 * as the load of the next model begins.
 *
 * @param {{context: object, oppositeObjects: Array, postProcessor: object}|null} binding
 */
export default function usePlacemarks(binding) {
  const context = binding?.context ?? null
  const oppositeObjects = binding?.oppositeObjects ?? null
  const postProcessor = binding?.postProcessor ?? null
  // eslint-disable-next-line new-cap
  const {createPlaceMark} = PlacemarkHandlers()
  const placeMark = useStore((state) => state.placeMark)
  const isNotesVisible = useStore((state) => state.isNotesVisible)
  const selectedPlaceMarkId = useStore((state) => state.selectedPlaceMarkId)
  const markers = useStore((state) => state.markers)
  const cameraHash = useStore((state) => state.cameraHash)
  const forceMarkerNoteSync = useStore((state) => state.forceMarkerNoteSync)
  const isBound = binding !== null

  useEffect(() => {
    if (!isBound) {
      return
    }
    writeSelectedPlaceMarkHash({
      selectedPlaceMarkId,
      markers,
      cameraHash,
      // A temporary marker is in the PlaceMark's own group map, not the
      // store's markers. Read, not a dependency: a new PlaceMark alone
      // mustn't rewrite the location.
      isTemporaryMarker: (id) => {
        const current = useStore.getState().placeMark
        return !!current && !!markerGroupsOf(current).get(id)
      },
    })
    // forceMarkerNoteSync is a trigger: a re-selection of the same marker.
  }, [isBound, cameraHash, selectedPlaceMarkId, markers, forceMarkerNoteSync])


  // Toggle visibility of all placemarks based on isNotesVisible
  useEffect(() => {
    if (!placeMark) {
      return
    }
    placeMark.getPlacemarks().forEach((placemark_) => {
      placemark_.visible = isNotesVisible
    })
    // `visible` and the colours are no change the render-on-demand
    // hooks see (viewer/three/renderDemandHooks.js).
    requestPaint()
  }, [isNotesVisible, placeMark])


  // One PlaceMark per viewer context, released with it. A PlaceMark binds
  // its context's canvas, camera and scene for life (PlaceMark.js), and the
  // viewer is re-created in-app: on a theme change (CadView.jsx#onModelPath
  // registers initViewer as a theme listener) and on every model load. This
  // effect used to create one PlaceMark and keep it forever, so after the
  // first re-creation markers were drawn into, and raycast against, the
  // disposed viewer, which the store's PlaceMark kept reachable (#2017).
  //
  // So: a new context gets a new PlaceMark, and the old one is released
  // when its context changes or the binding goes null (while each model
  // loads: the binding waits for `isModelReady`). The store's `markers` are
  // put down on the new one by the placement effect in PlacemarkHandlers,
  // which runs again for a new `placeMark`.
  useEffect(() => {
    if (!context) {
      if (isBound) {
        debug().error('usePlacemarks: context is undefined')
      }
      return undefined
    }
    // Its per-frame upkeep runs in the viewer's own loop (PlaceMark#update,
    // ThreeContext#onFrame) until it is disposed. On a theme change the
    // first PlaceMark for the new context is short-lived: it renders while
    // the store still has the old model and `isModelReady`, and is released
    // when the reload takes the binding down a moment later. Wasted work
    // (a pass of marker textures), not a leak.
    return bindPlaceMark(createPlaceMark, {context, oppositeObjects, postProcessor})
    // Keyed on the context alone: the model and post-processor are read at
    // creation, and a model that changes under the same context is handed
    // over by the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [context])


  // Shift-click and double-click drop a marker on these objects (the model).
  const oppositeObject = oppositeObjects?.[0]
  useEffect(() => {
    if (placeMark && oppositeObject) {
      placeMark.setObjects(oppositeObjects)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeMark, oppositeObject])
}
