import {useEffect} from 'react'
import useStore from '../../store/useStore'
import {createLiveTerm} from '../Share/viewLink'
import {writeDraggedPlanes} from './cutPlaneActions'


/**
 * Connect the viewer's clipper to the model on screen, and a dragged plane to
 * the `#cp:` link: the two effects the Section menu used to run, which meant
 * they ran only while a menu was mounted (#2612). Mounted once, by CadView, so
 * the binding no longer depends on a control being on screen. The menu is
 * unmounted during isolation (ElementsControl; Shell/ViewTools.jsx), and its
 * cleanup took the model out of the clipper then: the planes went with it,
 * and a `#cp:` link opened on an isolated model did not follow a drag.
 *
 * It decides nothing: which planes exist is the model session's
 * (`cutPlanes`, session/modelStateFields.js), changed by
 * cutPlaneActions.js; the clipper draws them. A link's `#cp:` planes are not
 * put up here but by CadView's one view-terms step (applyCutPlaneTerms), at
 * the end of a load and of a return, so a return's kept planes and a link's
 * are decided in one place (codex on #2445, round 3).
 */
export default function useClipperBinding() {
  const model = useStore((state) => state.model)
  const viewer = useStore((state) => state.viewer)

  // Bind the clipper to the current model. The clipper builds a fresh
  // per-model `MeshClipper` (any mesh format — IFC, GLB, …). setModel is
  // synchronous.
  //
  // Capture the plugin instance in `clipper` so the cleanup can call
  // `setModel(null)` even after a viewer swap has replaced
  // `viewer.clipper`. Without this capture, the cleanup throws
  // `TypeError: Cannot read properties of null (reading 'setModel')`
  // during a viewer swap (theme change, model reload), which leaves the
  // LoadingBackdrop stuck and blocks subsequent clicks. The plugin
  // instance itself remains alive via the closure.
  //
  // The cleanup lets go only of the model it bound: the end of a load or a
  // return (CadView#applyViewTerms → applyCutPlaneTerms) may have bound the
  // next model and put its `#cp:` planes up before this effect's cleanup for
  // the last one runs, and a `setModel(null)` then would take them down.
  // `setModel` of the model already bound keeps its planes (Clipper#setModel).
  useEffect(() => {
    const clipper = viewer?.clipper
    if (model && clipper && typeof clipper.setModel === 'function') {
      clipper.setModel(model)
      return () => {
        if (clipper.model === model) {
          clipper.setModel(null)
        }
      }
    }
    return undefined
  }, [model, viewer])

  // A dragged plane goes into the permalink (owner on #2171: a link kept
  // which planes were on but not where, so a new tab replayed every cut at
  // the model centre), and into the store, whose offsets togglePlane
  // rebuilds the other planes from. It is the cut planes' term of the live
  // view link (Share/viewLink.js): a drag is the user's own change, and a
  // stream of moves, written once it settles, in place (writeDraggedPlanes).
  useEffect(() => {
    const clipper = viewer?.clipper
    if (!model || !clipper) {
      return undefined
    }
    const term = createLiveTerm({write: () => writeDraggedPlanes(viewer, model)})
    clipper.onPlaneMoved = term.start
    return () => {
      // A drag's last move still lands in the link if the model goes first.
      term.flush()
      term.dispose()
      if (clipper.onPlaneMoved === term.start) {
        clipper.onPlaneMoved = null
      }
    }
  }, [model, viewer])
}
