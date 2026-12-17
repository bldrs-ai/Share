import useCameraLink from '../Components/Camera/useCameraLink'
import usePlacemarks from '../Components/Markers/usePlacemarks'
import useStore from '../store/useStore'


/**
 * The page's viewer links, mounted once by CadView for whichever shell draws
 * the controls: the camera's `#c:` link (`useCameraLink`) and the viewer's
 * PlaceMark with its marker hash (`usePlacemarks`). Draws nothing. Neither
 * shell mounts a copy, so the link's lifecycle doesn't depend on where a
 * shell puts its controls (DESIGN.md §"Controllers are not components").
 *
 * Rendered from CadView's JSX, so its effects run before CadView's in every
 * commit, as the controls it replaces (below CadView) did
 * (store/modelSwitch.js).
 *
 * @return {null}
 */
export default function ViewerLinks() {
  const viewer = useStore((state) => state.viewer)
  const isModelReady = useStore((state) => state.isModelReady)
  const model = useStore((state) => state.model)
  useCameraLink()
  usePlacemarks((viewer && isModelReady) ? {
    context: viewer.context ?? null,
    oppositeObjects: [model ?? null],
    postProcessor: viewer.postProcessor ?? null,
  } : null)
  return null
}
