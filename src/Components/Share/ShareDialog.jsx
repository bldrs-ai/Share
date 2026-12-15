import React, {ReactElement, useState, useEffect, useRef, createRef} from 'react'
import {Helmet} from 'react-helmet-async'
import {QRCode} from 'react-qr-code'
import {useLocation} from 'react-router-dom'
import {Box, IconButton, InputAdornment, Stack, TextField, Typography} from '@mui/material'
import {useAuth0} from '../../Auth0/Auth0Proxy'
import useStore from '../../store/useStore'
import {addCameraUrlParams} from '../Camera/CameraControl'
import {removeCameraUrlParams} from '../Camera/hashState'
import {addPlanesToHashState, removePlanesFromHashState} from '../CutPlane/hashState'
import {HASH_PREFIX_DISPLAY, writeModelDisplayHash} from '../Residency/displayHash'
import {writeVisibilityHash} from '../Residency/visibilityHash'
import {resolvedAppearance} from '../../viewer/display/DisplayController'
import {removeHashParams} from '../../utils/location'
import {MODEL_ACTIONS, MODEL_GATES, gtagEvent, modelContentId, modelRouteSource} from '../../privacy/analytics'
import {trackModelActionWhenAuthSettled} from '../../app/modelActionTracking'
import Dialog from '../Dialog'
import Toggle from '../Toggle'
import ShareSaveRows from './ShareSaveRows'
import {
  ShareOutlined as ShareIcon,
  ContentCopy as ContentCopyIcon,
} from '@mui/icons-material'


/**
 * The ShareDialog component lets the user control what state is
 * included in the shared URL and assists in copying the URL to
 * clipboard.
 *
 * Each toggle owns one hash token: cut planes `cp:`, camera `c:`, and
 * display settings `d:` (the Display menu's color / shading / residency, and
 * what's hidden or isolated — design/new/model-display-controls.md §6). They all follow the same shape:
 * flip the state AND mutate `window.location` in the handler, because the URL
 * shown in the TextField and the QR code is read during render and
 * `window.location` isn't reactive.
 *
 * @property {boolean} isDialogDisplayed Passed to Dialog to be controlled
 * @property {Function} setIsDialogDisplayed Passed to Dialog to be controlled
 * @property {boolean} [isSaveOffered] Offer Save to GitHub and Export GLB
 *   under the switches (the new shell's, ShareControl)
 * @return {ReactElement}
 */
export default function ShareDialog({isDialogDisplayed, setIsDialogDisplayed, isSaveOffered = false}) {
  const model = useStore((state) => state.model)
  const isModelReady = useStore((state) => state.isModelReady)
  const viewer = useStore((state) => state.viewer)
  const cameraControls = useStore((state) => state.cameraControls)
  const isCutPlaneActive = useStore((state) => state.isCutPlaneActive)
  const displayOverrides = useStore((state) => state.displayOverrides)
  const hiddenElements = useStore((state) => state.hiddenElements)
  const isolatedElements = useStore((state) => state.isolatedElements)
  // In the store, like the camera's: the live view link reads both
  // (Share/viewLink.js), and stops following the planes or the display while
  // its switch is off.
  const isPlaneInUrl = useStore((state) => state.isPlaneInUrl)
  const setIsPlaneInUrl = useStore((state) => state.setIsPlaneInUrl)
  const [isLinkCopied, setIsLinkCopied] = useState(false)
  // In the store, not the dialog's state: the live camera link reads it too
  // (Camera/liveCameraLink.js), and stops following the camera while it's off.
  const isCameraInUrl = useStore((state) => state.isCameraInUrl)
  const setIsCameraInUrl = useStore((state) => state.setIsCameraInUrl)
  // Default ON, like the camera: the Display menu's choices are part of "what
  // the sender was looking at" (model-display-controls §6), and the `#d:`
  // token is empty for a model nobody has touched, so leaving it on costs
  // the common share link nothing.
  const isDisplayInUrl = useStore((state) => state.isDisplayInUrl)
  const setIsDisplayInUrl = useStore((state) => state.setIsDisplayInUrl)
  // False when the hidden / isolated state is past the link's size cap and
  // was left out (visibilityHash's VISIBILITY_TERMS_MAX_CHARS).
  const [isVisibilityInUrl, setIsVisibilityInUrl] = useState(true)

  const urlTextFieldRef = createRef()
  // Read by the share-tracking effect without being one of its deps, so a
  // sign-in while the dialog is open doesn't count a second share.
  const {isAuthenticated} = useAuth0()
  const isAuthenticatedRef = useRef(isAuthenticated)
  isAuthenticatedRef.current = isAuthenticated
  const location = useLocation()
  // What a `#d:` token would carry right now — the Display menu resolved off
  // the override stack, the same source the Display menu shows.
  const appearance = resolvedAppearance(model, Object.values(displayOverrides))

  useEffect(() => {
    if (viewer?.clipper && isDialogDisplayed) {
      if (isCameraInUrl) {
        addCameraUrlParams(cameraControls)
      } else {
        removeCameraUrlParams()
      }

      // Session state now (store `isPlaneInUrl`), so the dialog no longer
      // turns it on when it finds planes: a user who switched it off keeps it
      // off.
      if (isCutPlaneActive && isPlaneInUrl) {
        addPlanesToHashState(location, viewer, model)
      }
    }
  }, [cameraControls, isCameraInUrl, isCutPlaneActive, isDialogDisplayed, isPlaneInUrl, location, model, viewer, viewer?.clipper])

  // Display state (`#d:`) gets its own effect rather than another branch of
  // the one above, which is gated on `viewer?.clipper` — the clipper has
  // nothing to do with the Display menu, and a model can carry display
  // choices long before one exists.
  useEffect(() => {
    // Gated on a ready model, not just an open dialog: the one restore step
    // seeds the override stack from `#d:` (displayActions.js
    // #applyDisplayTerms, #2613) before it raises `isModelReady`, a load's
    // and a return's alike, whether or not a Display menu is mounted, so
    // before that the stack can still be empty and the resolved appearance
    // all-defaults. Writing it would strip an incoming permalink's token
    // before the app ever read it, and the shared display would be lost on
    // arrival.
    if (!isDialogDisplayed || !model || !isModelReady) {
      return
    }
    if (isDisplayInUrl) {
      writeDisplayState()
    } else {
      removeHashParams(window.location, HASH_PREFIX_DISPLAY)
    }
    // `appearance` is a fresh object every render; the axis values inside it
    // are what matter, and they only move when the overrides or the model do.
    // Hidden / isolated state is read off the isolator, and moves with these.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayOverrides, hiddenElements, isolatedElements, isDialogDisplayed, isDisplayInUrl, isModelReady, model])

  // Track when share dialog is opened
  useEffect(() => {
    if (model && isDialogDisplayed) {
      gtagEvent('share', {
        method: 'url',
        content_type: model.type || 'unknown',
        item_id: window.location.path,
      })
      // The normalized twin of `share` (design/new/quotas.md §"Analytics:
      // normalized tier events"): the dialog opening, link and QR code shown,
      // is the completed share, the ungated counterpart of share_gated on a
      // local file. Not the Copy Link click: a QR share never copies.
      // The route is read now; the tier once auth settles, through the ref:
      // a returning user can click Share while Auth0 is still restoring the
      // session, and this effect won't re-run when it lands (codex review
      // on Share#1976, round 2; app/modelActionTracking.js).
      // The model's content_id is snapshotted with the route (same helper as
      // real_model_open's), so "distinct models shared" can be counted.
      const {modelPath} = useStore.getState()
      trackModelActionWhenAuthSettled(MODEL_ACTIONS.SHARE, {
        gate: MODEL_GATES.NONE,
        ...modelRouteSource(modelPath),
        contentId: modelContentId(modelPath),
        getIsAuthenticated: () => isAuthenticatedRef.current,
      })
    }
  }, [isDialogDisplayed, model])


  /**
   * Write every `#d:` term: the Display menu's, then hide / isolate. In
   * place, as the live view link writes them (Share/viewLink.js): the dialog
   * re-writes on every display change while it's open, and none of those is
   * a step for Back.
   */
  function writeDisplayState() {
    writeModelDisplayHash(window.location, appearance, {inPlace: true})
    setIsVisibilityInUrl(writeVisibilityHash(window.location, viewer, {inPlace: true}))
  }


  const onCopy = () => {
    setIsLinkCopied(true)
    navigator.clipboard.writeText(window.location)
    urlTextFieldRef.current.select()
  }


  const toggleCameraIncluded = () => {
    if (isCameraInUrl) {
      setIsCameraInUrl(false)
      removeCameraUrlParams()
    } else {
      setIsCameraInUrl(true)
      addCameraUrlParams(cameraControls)
    }
    if (isLinkCopied) {
      setIsLinkCopied(false)
    }
  }


  // Mutating the hash here rather than leaving it to the effect above is
  // load-bearing, exactly as it is for the camera: `window.location` isn't
  // reactive, so the URL the TextField and the QR code render is read during
  // the render this setState triggers — which happens before the effect runs.
  const toggleDisplayIncluded = () => {
    if (isDisplayInUrl) {
      setIsDisplayInUrl(false)
      removeHashParams(window.location, HASH_PREFIX_DISPLAY)
    } else {
      setIsDisplayInUrl(true)
      writeDisplayState()
    }
    if (isLinkCopied) {
      setIsLinkCopied(false)
    }
  }


  const togglePlaneIncluded = () => {
    if (isPlaneInUrl) {
      removePlanesFromHashState(location)
    } else {
      addPlanesToHashState(location, viewer, model)
    }
    setIsPlaneInUrl(!isPlaneInUrl)
  }


  return (
    <Dialog
      headerIcon={<ShareIcon className='icon-share'/>}
      headerText='Share'
      isDialogDisplayed={isDialogDisplayed}
      setIsDialogDisplayed={setIsDialogDisplayed}
      actionTitle='Copy Link'
      actionIcon={<ContentCopyIcon className='icon-share'/>}
      actionCb={onCopy}
    >
      <Stack spacing={1}>
        <Helmet>
          <title>Share Model</title>
        </Helmet>
        <Box>
          <QRCode
            style={{
              height: 'auto',
              maxWidth: '82%',
              marginBottom: '18px',
              borderRadius: '6px',
            }}
            value={String(window.location)}
            viewBox={`0 0 100 100`}
            data-testid='img-qrcode'
          />
        </Box>
        <TextField
          value={String(window.location)}
          inputRef={urlTextFieldRef}
          variant='outlined'
          multiline
          size='small'
          rows={1}
          InputProps={{
            readOnly: true,
            endAdornment: (
              <InputAdornment position='end'>
                <IconButton
                  onClick={onCopy}
                  edge='end'
                  size='small'
                >
                  <ContentCopyIcon size='inherit' sx={{width: '16px', height: '16px'}}/>
                </IconButton>
              </InputAdornment>
            ),
          }}
          data-testid='textfield-link'
        />
        <Stack spacing={0}>
          {isCutPlaneActive &&
           <Stack
             direction='row'
             justifyContent='space-around'
             alignItems='center'
           >
             <Typography>Cutplane position</Typography>
             <Toggle
               onChange={togglePlaneIncluded}
               checked={isPlaneInUrl}
               data-testid='toggle-cutplane'
             />
           </Stack>
          }
          <Stack
            direction='row'
            justifyContent='space-around'
            alignItems='center'
          >
            <Typography>Camera position</Typography>
            <Toggle
              onChange={toggleCameraIncluded}
              checked={isCameraInUrl}
              data-testid='toggle-camera'
            />
          </Stack>
          <Stack
            direction='row'
            justifyContent='space-around'
            alignItems='center'
          >
            <Typography>Display settings</Typography>
            <Toggle
              onChange={toggleDisplayIncluded}
              checked={isDisplayInUrl}
              data-testid='toggle-display'
            />
          </Stack>
          {isDisplayInUrl && !isVisibilityInUrl &&
            <Typography variant='caption' data-testid='visibility-too-large'>
              Too many hidden or isolated parts for a link; it opens with the model&apos;s default visibility.
            </Typography>}
        </Stack>
        {isSaveOffered && <ShareSaveRows onLeave={() => setIsDialogDisplayed(false)}/>}
      </Stack>
    </Dialog>
  )
}
