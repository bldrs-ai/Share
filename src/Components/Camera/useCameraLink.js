import {useEffect} from 'react'
import {useLocation} from 'react-router-dom'
import {useModelSwitch} from '../../store/modelSwitch'
import useStore from '../../store/useStore'
import {applyCameraOnLocation, startCameraLink} from './cameraActions'


/**
 * The connector for the page's camera link: hands the viewer's camera
 * controls to the store, applies a `#c:` the location changes to (Back, a
 * note's camera), and keeps the live camera link running, where after the
 * user's own first camera move the `#c:` token follows the camera for the
 * session (liveCameraLink.js). It decides nothing: what to apply and when
 * to write are `cameraActions.js` and `liveCameraLink.js`. A link's camera
 * at a model switch is the switch step's (CadView#bindRoot), not this hook's.
 *
 * Mounted once, by `Containers/ViewerLinks.jsx` from CadView, so neither
 * shell's mounts carry a copy (DESIGN.md §"Controllers are not components").
 * It does nothing until there is a viewer.
 */
export default function useCameraLink() {
  const setCameraControls = useStore((state) => state.setCameraControls)
  const viewer = useStore((state) => state.viewer)
  // The open (Share.jsx sets a new route result per open; routes/modelOpen.ts),
  // which the live link below is started for.
  const modelPath = useStore((state) => state.modelPath)
  const location = useLocation()
  const cameraControls = viewer?.context?.getCameraControls()
  // Whether a commit's URL is another model's than the last commit's
  // (store/modelSwitch.js, "Effects across a model switch"). Recorded by this
  // hook's last effect.
  const modelSwitch = useModelSwitch()

  useEffect(() => {
    if (!cameraControls) {
      return
    }
    setCameraControls(cameraControls)
    applyCameraOnLocation(location, cameraControls, modelSwitch)
  }, [location, cameraControls, setCameraControls, modelSwitch])

  // Keyed on the controls and the open, not the location: the live link stays
  // live across navigations within an open (selecting an element changes the
  // path), and starts over (waiting for a new first move) with each open.
  // A viewer per open gave each open new controls; one viewer for the page
  // (utils/singleViewerMode.js, on by default since open-t200 slice 2e) keeps
  // the controls, and keyed on them alone the link stayed started for the
  // page's first open, whose `modelPath` check then refused every write for
  // any model opened after it (its burn-in, spaModelHistory.spec.ts).
  useEffect(() => {
    if (!cameraControls) {
      return undefined
    }
    return startCameraLink(cameraControls, modelPath)
  }, [cameraControls, viewer, modelPath])

  // LAST of this hook's effects, every commit (store/modelSwitch.js).
  useEffect(() => modelSwitch.record())
}
