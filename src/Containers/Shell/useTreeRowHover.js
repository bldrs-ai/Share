import {useEffect, useMemo} from 'react'
import {useIsMobile} from '../../Components/Hooks'
import {createRowHoverPreview, rowPreviewTarget} from '../../Components/NavTree/rowHoverPreview'
import useStore from '../../store/useStore'
import {treeRowHoverLook} from '../../viewer/three/rowHoverLook'
import useShell2 from './useShell2'


/**
 * The tree's row preview for a host of the new shell's tree (#2555;
 * design/new/interface-shell.md Follow-up Y): what NavTreePanel's `rowHover`
 * takes, or null where there is none: a phone (no hover), the old shell,
 * or before the viewer is up.
 *
 * One preview controller per host and model: a switch of model (the tree's
 * root changes), the viewer going, or the host unmounting (the dropdown
 * closing) disposes it, which takes a preview off and cancels one waiting.
 *
 * @return {{enter: Function, leave: Function}|null}
 */
export default function useTreeRowHover() {
  const isMobile = useIsMobile()
  const isShell2 = useShell2()
  const viewer = useStore((state) => state.viewer)
  const rootElement = useStore((state) => state.rootElement)
  const isOn = !isMobile && isShell2 && typeof viewer?.previewTreeRow === 'function'
  const controller = useMemo(() => (isOn ? createRowHoverPreview({
    resolve: (row) => rowPreviewTarget(viewer, row, rootElement),
    show: (target) => viewer.previewTreeRow(target, treeRowHoverLook()),
    clear: () => viewer.clearTreeRowPreview(),
    generation: () => viewer.treeRowPreviewGeneration(),
    currentModel: () => viewer.treeRowPreviewModel(),
  }) : null),
  // rootElement: a new model's tree is a new controller, so the old one's
  // preview and memo go with the old model (and a top-level STEP product's
  // row resolves against its own tree).
  [isOn, viewer, rootElement])
  useEffect(() => () => controller?.dispose(), [controller])
  return controller
}
