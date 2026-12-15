import React, {ReactElement, useEffect, useState} from 'react'
import {createPortal} from 'react-dom'
import {
  Box,
  Button,
  Divider,
  FormControlLabel,
  Popover,
  Radio,
  RadioGroup,
  Slider,
  Stack,
  Switch,
  Typography,
} from '@mui/material'
import {Visibility as ResidencyIcon} from '@mui/icons-material'
import {TooltipIconButton} from '../Buttons'
import useStore from '../../store/useStore'
import {ResidencyMetric} from '../../model/ResidencyController'
import {MotionResidencyMode} from '../../viewer/residency/MotionResidency'
import {ColorMode} from '../../viewer/display/colorMode'
import {RESIDENCY_FULL} from '../../viewer/display/residencyMode'
import {ShadingMode} from '../../viewer/display/shadingMode'
import {VOLUME_OPACITY_MAX, isDefaultVolume} from '../../viewer/display/volumeMode'
import {resolvedAppearance} from '../../viewer/display/DisplayController'
import {isLookOn} from '../../model/lookMode'
import {setRenderPanelShown} from '../../viewer/debugPanels'
import LookChoice from './LookChoice'
import {remountKeyOf} from '../remountKey'
import {useIsMobile} from '../Hooks'
import {antialiasingOffReason, getAntialiasing} from '../../viewer/display/antialiasMode'
import AntialiasingSection from './AntialiasingSection'
import {hasDisplaySection} from './displayState'
import useDisplaySections from './useDisplaySections'
import {
  changeAntialiasing,
  commitDisplayChange,
  dragMotionResidency,
  dragResidency,
  dragVolume,
  readGridNow,
  resetVolume,
  setColorMode,
  setGridShown,
  setMotionAuto,
  setMotionMetric,
  setResidencyMetric,
  setShadingMode,
} from './displayActions'


/**
 * ResidencyControl — the model-display popover behind the "eyeball" button.
 *
 * It only renders and calls actions (#2613; DESIGN.md §"Controllers are not
 * components"). The display it shows is the model session's: the override
 * stack (a per-model field, store/DisplaySlice.js its projection), and the
 * residency controller, motion driver and grid records the session's display
 * upkeep keeps (session/display/modelDisplay.js). A `#d:` link is applied by
 * the one restore step (displayActions.js#applyDisplayTerms), whether or not
 * this is mounted. Its handlers are displayActions.js; which sections it
 * shows, and whether it is offered at all, is displayState.js.
 *
 * Sections, all scoped to the whole model, in the order they render:
 *   - **Grid** (view-140, Share#2421) — the model's IfcGrid axes as lines,
 *     off by default (#2535). First, the owner's order (#2535: the new
 *     shell's card puts its View cube switch above it, so Grid is second
 *     there). Shown only for a model whose engine has at least one grid axis
 *     to draw, read from the engine once the model is ready and the page
 *     idle (or at once when the menu opens); a GLB cache hit has no engine
 *     and offers none (viewer/display/gridMode.js).
 *   - **Shading** (view-140 S4) — Shaded vs Wireframe. Gated on
 *     `displayControls`, which is default-on; the gate stays because S5's
 *     scoped controls land behind it. First because it's the coarsest choice:
 *     wireframe changes what you're looking at, color only changes how the
 *     surfaces are tinted.
 *   - **Color** (view-140 S2) — Auto (Share-assigned) vs Source. Auto-coloring
 *     (#1626) repaints colorless STEP/CAD models from a palette and until now
 *     was invisible and irreversible; this is the disclosure + the off switch.
 *   - **Residency** (B2 / #1613) — a slider (100% = whole model … 0% = fully
 *     evicted) plus the priority metric that orders what survives in between.
 *     Doubles as the instrumentation surface for picking a default policy.
 *   - **While moving** (B3; on by default, `?feature=disableMotionResidency`
 *     hides it and builds no driver) — the same slider and metric for while
 *     the camera moves, plus Auto (on by default), which picks the percent
 *     from measured GPU frame time. The Residency section
 *     above becomes the at-rest setting and keeps its default and behaviour;
 *     the camera coming to rest always restores it. Shown only where the
 *     Residency section is, since it drives the same controller.
 *   - **Antialiasing** (#2525) — Multisampling and Edge smoothing, each Off,
 *     At rest or Always. Unlike the sections above it is a DEVICE preference
 *     (viewer/display/antialiasMode.js), kept in a cookie and never in
 *     `#d:`, so the menu shows the page's copy rather than the override
 *     stack. Shown for every model a viewer shows, so the menu is offered
 *     for every loaded model.
 *   - **Render** (last; with the §6e look on) — Neutral vs Flat (LookChoice.jsx,
 *     #2535: moved here from the Profile menu), then Render..., the look
 *     panel.
 *
 * One popover with sections rather than a button each: they answer adjacent
 * questions ("how does it look" / "how much of it do I see") and the bottom
 * bar is already tight on mobile — design/new/model-display-controls.md §9.5,
 * which flagged three sections as the point to revisit. It's crowded but
 * still coherent; a fourth axis (opacity, hidden) should force the split.
 *
 * Two hosts, one component:
 * - The old shell (ElementsControl): the button and its Popover.
 * - The new shell (`isHosted`, Containers/Shell/ViewTools.jsx; design/new/
 *   interface-shell.md Slice 4): no button. Mounted while the Display card
 *   is open, the same sections drawn into `hostEl`, the card's body (a
 *   phone's sheet); `onHostClose` closes the card where the menu would close
 *   itself (Render...).
 *
 * @property {boolean} [isHosted] Drawn by the new shell, without a button
 * @property {HTMLElement|null} [hostEl] Where the new shell wants the
 *   sections now
 * @property {Function} [onHostClose] Hosted: close the card
 * @return {ReactElement|null}
 */
export default function ResidencyControl({isHosted, hostEl, onHostClose}) {
  const model = useStore((state) => state.model)
  // Remounted for each model object. MUI keeps closures from the FIRST
  // render of a mounted Popover for its whole life: useModal memoizes
  // `handleClose` and `isTopModal` over its first props, `children` and
  // `onClose` among them, and those reach this component's render scope and
  // its `model`. So without a remount the first model shown stayed reachable
  // after an in-app switch (open-205, #2019; found by heap snapshot, and
  // residencyControlRetention.test.jsx). A theme change reloads the model
  // into a new object, so it remounts too, which is invisible: the menu is
  // closed while the profile menu is open.
  return (
    <ResidencyMenu
      key={remountKeyOf(model)}
      isHosted={isHosted}
      hostEl={hostEl}
      onHostClose={onHostClose}
    />
  )
}


/**
 * The display menu for the store's model. See ResidencyControl, whose props
 * these are.
 *
 * @return {ReactElement|null}
 */
function ResidencyMenu({isHosted = false, hostEl = null, onHostClose}) {
  const model = useStore((state) => state.model)
  const viewer = useStore((state) => state.viewer)
  const displayOverrides = useStore((state) => state.displayOverrides)
  const autoPercent = useStore((state) => state.motionAutoPercent)
  const [anchorEl, setAnchorEl] = useState(null)
  const sectionsOffered = useDisplaySections()
  const {showGrid, gridPending, showShading, showColor, showAntialiasing} = sectionsOffered
  const controller = sectionsOffered.residency
  const motionDriver = sectionsOffered.motion
  const volumeFound = sectionsOffered.volume

  // Every axis is read off the override stack, falling back to the model's
  // live state where there is one, so a freshly loaded (default auto-colored)
  // model shows Auto without the store having to seed an override.
  const appearance = resolvedAppearance(model, Object.values(displayOverrides))
  const {color: colorMode, shading: shadingMode, residency, motionResidency, volume} = appearance
  const {percent, metric} = residency
  const isMotionAuto = motionResidency.mode === MotionResidencyMode.AUTO
  const gridOn = appearance.grid

  // Antialiasing (#2525): the device's setting, read again at each remount
  // (one per model) from the page's copy, so both hosts and a rebuilt viewer
  // agree. What this menu shows of it, not state of the model.
  const isMobile = useIsMobile()
  const [antialiasing, setAntialiasingShown] = useState(() => getAntialiasing())
  const viewerAntialiasing = viewer?.antialiasing ?? null
  // Multisampling can become unavailable while the menu is open (the first
  // multisampled paint failing its framebuffer check), so the row follows it
  // rather than read it at render (ViewerAntialiasing#onUnavailableChange).
  const [multisampleUnavailable, setMultisampleUnavailable] =
    useState(() => viewerAntialiasing?.multisampleUnavailable?.() ?? null)
  useEffect(() => {
    setMultisampleUnavailable(viewerAntialiasing?.multisampleUnavailable?.() ?? null)
    return viewerAntialiasing?.onUnavailableChange?.(
      (reason) => setMultisampleUnavailable(reason ?? null))
  }, [viewerAntialiasing])

  if (!hasDisplaySection(sectionsOffered)) {
    return null
  }

  const onSlider = (event, value) => dragResidency(value)
  const onMetric = (event) => setResidencyMetric(event.target.value)
  const onMotionSlider = (event, value) => dragMotionResidency(value)
  const onMotionAuto = (event) => setMotionAuto(event.target.checked)
  const onMotionMetric = (event) => setMotionMetric(event.target.value)
  const onColorMode = (event) => setColorMode(event.target.value)
  const onShadingMode = (event) => setShadingMode(event.target.value)
  const onGrid = (event) => setGridShown(event.target.checked)
  const onVolumeWindow = (event, value) => dragVolume({window: value})
  const onVolumeOpacity = (event, value) => dragVolume({opacity: value})
  const onAntialiasing = (patch) => setAntialiasingShown(changeAntialiasing(antialiasing, patch))

  const sections = (
    <Stack spacing={1} sx={{p: 2, width: '16em'}}>
      {/* First (the owner, #2535): a grid is a model's reference, read before
          how it is drawn. */}
      {(showGrid || gridPending) &&
        <>
          <Typography variant='subtitle2'>Grid</Typography>
          <FormControlLabel
            control={
              <Switch
                size='small'
                checked={gridOn}
                onChange={onGrid}
                disabled={!showGrid}
                data-testid='grid-toggle'
              />
            }
            label='Show grid'
          />
        </>}

      {(showGrid || gridPending) && (volumeFound || showShading || showColor || controller) && <Divider/>}

      {volumeFound &&
        <VolumeSection
          info={volumeFound.info}
          volume={volume}
          onWindow={onVolumeWindow}
          onOpacity={onVolumeOpacity}
          onCommitted={commitDisplayChange}
          onReset={resetVolume}
        />}

      {showShading &&
        <>
          <Typography variant='subtitle2'>Shading</Typography>
          <RadioGroup
            value={shadingMode}
            onChange={onShadingMode}
            data-testid='shading-mode-group'
          >
            <FormControlLabel
              value={ShadingMode.SHADED}
              control={<Radio size='small'/>}
              label='Shaded'
              data-testid='shading-mode-shaded'
            />
            <FormControlLabel
              value={ShadingMode.WIREFRAME}
              control={<Radio size='small'/>}
              label='Wireframe'
              data-testid='shading-mode-wireframe'
            />
          </RadioGroup>
        </>}

      {showShading && showColor && <Divider/>}

      {/*
        * "Share-assigned" is the whole point of the label — a user
        * looking at a rainbow jet engine has no way to learn the colors
        * are synthetic unless the control says so.
        */}
      {showColor &&
        <>
          <Typography variant='subtitle2'>Color</Typography>
          <RadioGroup
            value={colorMode}
            onChange={onColorMode}
            data-testid='color-mode-group'
          >
            <FormControlLabel
              value={ColorMode.AUTO}
              control={<Radio size='small'/>}
              label='Auto (Share-assigned)'
              data-testid='color-mode-auto'
            />
            <FormControlLabel
              value={ColorMode.SOURCE}
              control={<Radio size='small'/>}
              label='Source'
              data-testid='color-mode-source'
            />
          </RadioGroup>
        </>}

      {(showShading || showColor) && controller && <Divider/>}

      {controller &&
        <>
          <Typography variant='subtitle2'>
            {motionDriver ? 'Residency at rest' : 'Residency'}: {percent}%
          </Typography>
          <Slider
            value={percent}
            onChange={onSlider}
            onChangeCommitted={commitDisplayChange}
            min={0}
            max={RESIDENCY_FULL}
            data-testid='residency-slider'
          />
          <Typography variant='caption'>Priority</Typography>
          <RadioGroup
            value={metric}
            onChange={onMetric}
            data-testid='residency-metric-group'
          >
            <FormControlLabel
              value={ResidencyMetric.OCCUPANCY}
              control={<Radio size='small'/>}
              label='Screen occupancy'
              data-testid='residency-metric-occupancy'
            />
            <FormControlLabel
              value={ResidencyMetric.MEMORY}
              control={<Radio size='small'/>}
              label='Memory budget'
              data-testid='residency-metric-memory'
            />
            <FormControlLabel
              value={ResidencyMetric.DISTANCE}
              control={<Radio size='small'/>}
              label='Distance from selection'
              data-testid='residency-metric-distance'
            />
          </RadioGroup>
          <Box>
            <Typography variant='caption'>
              {controller.instanceCount.toLocaleString()} parts under control
            </Typography>
          </Box>
        </>}

      {/*
        * While moving (B3). Under Auto the slider is disabled and shows
        * what Auto last settled on, so the menu doubles as the readout
        * for tuning the policy, as the at-rest slider does for B2.
        */}
      {controller && motionDriver &&
        <>
          <Divider/>
          <Typography variant='subtitle2' data-testid='motion-residency-label'>
            While moving: {isMotionAuto ?
              `Auto${autoPercent === null ? '' : ` (${autoPercent}%)`}` :
              `${motionResidency.percent}%`}
          </Typography>
          <FormControlLabel
            control={
              <Switch
                size='small'
                checked={isMotionAuto}
                onChange={onMotionAuto}
                data-testid='motion-residency-auto'
              />
            }
            label='Auto (frame budget)'
          />
          <Slider
            value={isMotionAuto && autoPercent !== null ? autoPercent : motionResidency.percent}
            onChange={onMotionSlider}
            onChangeCommitted={commitDisplayChange}
            disabled={isMotionAuto}
            min={0}
            max={RESIDENCY_FULL}
            data-testid='motion-residency-slider'
          />
          <Typography variant='caption'>Priority while moving</Typography>
          <RadioGroup
            value={motionResidency.metric}
            onChange={onMotionMetric}
            data-testid='motion-residency-metric-group'
          >
            <FormControlLabel
              value={ResidencyMetric.OCCUPANCY}
              control={<Radio size='small'/>}
              label='Screen occupancy'
              data-testid='motion-residency-metric-occupancy'
            />
            <FormControlLabel
              value={ResidencyMetric.MEMORY}
              control={<Radio size='small'/>}
              label='Memory budget'
              data-testid='motion-residency-metric-memory'
            />
            <FormControlLabel
              value={ResidencyMetric.DISTANCE}
              control={<Radio size='small'/>}
              label='Distance from selection'
              data-testid='motion-residency-metric-distance'
            />
          </RadioGroup>
        </>}

      {showAntialiasing &&
        <>
          {(volumeFound || showShading || showColor || showGrid || gridPending || controller) && <Divider/>}
          <AntialiasingSection
            setting={antialiasing}
            onChange={onAntialiasing}
            offReason={antialiasingOffReason()}
            multisampleUnavailable={multisampleUnavailable}
            isMobile={isMobile}
          />
        </>}

      {/* Last: the look's Neutral / Flat (#2535, moved from the Profile
          menu) and the Render panel (look tuning) in the debug dock. */}
      {isLookOn() &&
        <>
          <Divider/>
          <LookChoice/>
          <Button
            variant='text'
            size='small'
            onClick={() => {
              // Hosted, the card is the menu: close it for the dock, as the
              // old menu's close does.
              if (isHosted) {
                onHostClose()
              } else {
                setAnchorEl(null)
              }
              setRenderPanelShown(true)
            }}
            sx={{justifyContent: 'flex-start', textTransform: 'none'}}
            data-testid='display-render'
          >
            Render...
          </Button>
        </>}
    </Stack>
  )

  if (isHosted) {
    return hostEl ? createPortal(sections, hostEl) : null
  }

  return (
    <>
      <TooltipIconButton
        title='Display'
        icon={<ResidencyIcon className='icon-share'/>}
        onClick={(event) => {
          // Open: the grid's switch should not wait for the idle read.
          readGridNow()
          setAnchorEl(event.currentTarget)
        }}
        placement='top'
        variant='solid'
        selected={anchorEl !== null || percent < RESIDENCY_FULL ||
          colorMode === ColorMode.SOURCE || shadingMode === ShadingMode.WIREFRAME ||
          !isDefaultVolume(volume) || (showGrid && gridOn)}
        dataTestId='control-button-residency'
      />
      <Popover
        open={anchorEl !== null}
        anchorEl={anchorEl}
        onClose={() => setAnchorEl(null)}
        // Opens UPWARD from the bottom bar (popover bottom pinned to the
        // button top). MUI flips/repositions if it would overflow the
        // viewport, so it stays on-screen on mobile.
        anchorOrigin={{vertical: 'top', horizontal: 'center'}}
        transformOrigin={{vertical: 'bottom', horizontal: 'center'}}
      >
        {sections}
      </Popover>
    </>
  )
}


/**
 * The Volume section: a volume's window (the range its opacity ramps over,
 * in the volume's units) and its opacity. Shown alone for a volume, which has
 * none of the other sections' choices.
 *
 * @property {object} info what nrrd.js recorded: `{range, defaultWindow, unit}`
 * @property {object} volume the axis value, `{window, opacity}`
 * @property {Function} onWindow `(event, [low, high])` while dragging
 * @property {Function} onOpacity `(event, percent)` while dragging
 * @property {Function} onCommitted on release
 * @property {Function} onReset back to the volume's defaults
 * @return {ReactElement}
 */
function VolumeSection({info, volume, onWindow, onOpacity, onCommitted, onReset}) {
  const [lo, hi] = info.range
  const window = volume.window ?? info.defaultWindow
  // About 256 steps across the range, rounded to a figure that reads well:
  // the texture holds 8 bits, so finer steps change nothing on screen.
  const step = niceStep((hi - lo) / BYTE_LEVELS)
  const unit = info.unit ? ` ${info.unit}` : ''
  const format = (value) => `${Number(value.toPrecision(SHOWN_DIGITS))}`
  // Keep the thumbs a step apart, moving back the one being dragged: equal
  // ends aren't a window (volumeMode.js#volumeOrDefault reads one as "the
  // default", and the slider would jump back to it). `disableSwap` alone lets
  // them meet.
  const onWindowChange = (event, value, activeThumb) => {
    const [low, high] = value
    if (high - low >= step) {
      onWindow(event, value)
    } else if (activeThumb === 0) {
      onWindow(event, [Math.max(lo, high - step), high])
    } else {
      onWindow(event, [low, Math.min(hi, low + step)])
    }
  }
  return (
    <>
      <Typography variant='subtitle2' data-testid='volume-window-label'>
        Window: {format(window[0])} – {format(window[1])}{unit}
      </Typography>
      <Slider
        value={window}
        onChange={onWindowChange}
        onChangeCommitted={onCommitted}
        min={lo}
        max={hi}
        step={step}
        disableSwap
        getAriaLabel={(index) => (index === 0 ? 'Window low' : 'Window high')}
        data-testid='volume-window-slider'
      />
      <Typography variant='subtitle2' data-testid='volume-opacity-label'>
        Opacity: {Math.round(volume.opacity)}%
      </Typography>
      <Slider
        value={volume.opacity}
        onChange={onOpacity}
        onChangeCommitted={onCommitted}
        min={0}
        max={VOLUME_OPACITY_MAX}
        aria-label='Opacity'
        data-testid='volume-opacity-slider'
      />
      <Box>
        <Button size='small' onClick={onReset} data-testid='volume-reset'>Reset</Button>
      </Box>
    </>
  )
}


// The volume texture's 8-bit levels, and the figures the window label shows.
const BYTE_LEVELS = 255
const SHOWN_DIGITS = 4


/**
 * A slider step near `raw`, rounded to 1, 2 or 5 times a power of ten.
 *
 * @param {number} raw
 * @return {number}
 */
function niceStep(raw) {
  if (!(raw > 0)) {
    return 1
  }
  const power = 10 ** Math.floor(Math.log10(raw))
  const scaled = raw / power
  const nice = [1, 2, 5, 10].find((m) => scaled <= m)
  return nice * power
}
