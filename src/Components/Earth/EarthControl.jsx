import React, {ReactElement, useRef, useState} from 'react'
import {Badge, Box, FormControlLabel, Popover, Stack, Switch, Typography} from '@mui/material'
import {Layers as LayersIcon} from '@mui/icons-material'
import {MODEL_ROUTE_KINDS, modelRouteSource} from '../../privacy/analytics'
import useStore from '../../store/useStore'
import {TooltipIconButton} from '../Buttons'
import {CreditText} from './EarthCredits'
import useEarthState from './useEarthState'


// Set once the user has opened the layers pop-out, so the badge that points
// it out shows until then and not after (a UI preference, as ViewCube's).
export const EARTH_LAYERS_SEEN_KEY = 'earthLayersSeen'


/**
 * The layers control (view-310, #2403): shown only while the grounded model
 * has the Earth under it (viewer/earth/earthLayer.js). The Earth loads on its
 * own, so a blue badge points the button out until it's first opened; the
 * pop-out says the map can be hidden, has its switch, and the map's credits.
 * For a model that isn't one of Share's own public files it adds that the map
 * providers see the place being viewed, and links their notices.
 *
 * @return {?ReactElement}
 */
export default function EarthControl() {
  const {state, viewer} = useEarthState()
  const modelPath = useStore((s) => s.modelPath)
  const anchorRef = useRef(null)
  const [isOpen, setIsOpen] = useState(false)
  const [isSeen, setIsSeen] = useState(() => readSeen())
  if (!viewer || !state.available) {
    return null
  }
  const isPublicModel = modelRouteSource(modelPath ?? null).routeKind === MODEL_ROUTE_KINDS.PROJECT
  const onClick = () => {
    setIsOpen(!isOpen)
    if (!isSeen) {
      setIsSeen(true)
      writeSeen()
    }
  }
  return (
    <Box ref={anchorRef}>
      <Badge
        variant='dot'
        invisible={isSeen}
        overlap='rectangular'
        data-testid='earth-layers-badge'
        sx={{'& .MuiBadge-badge': {bgcolor: 'accent.main', top: 10, right: 10}}}
      >
        <TooltipIconButton
          title='Layers'
          onClick={onClick}
          icon={<LayersIcon className='icon-share'/>}
          selected={isOpen}
          variant='control'
          color='success'
          size='small'
          placement='left'
          dataTestId='control-button-layers'
        />
      </Badge>
      <Popover
        open={isOpen}
        anchorEl={anchorRef.current}
        onClose={() => setIsOpen(false)}
        anchorOrigin={{vertical: 'top', horizontal: 'left'}}
        transformOrigin={{vertical: 'top', horizontal: 'right'}}
        slotProps={{paper: {'data-testid': 'earth-layers-popover', 'sx': {p: 2, maxWidth: 300}}}}
      >
        <Stack spacing={1}>
          <Typography variant='overline'>Layers</Typography>
          <FormControlLabel
            control={
              <Switch
                checked={state.shown}
                onChange={(e) => viewer.setEarthShown(e.target.checked)}
                inputProps={{'data-testid': 'earth-layer-switch'}}
              />
            }
            label='Earth'
          />
          <Typography variant='body2'>
            This model has a place on Earth, so the map loads under it. Turn it off here.
          </Typography>
          {!isPublicModel && (
            <Typography variant='caption' data-testid='earth-provider-notice'>
              The map comes from the providers below. They see the area being viewed, not the model.
              Read their notices before using the map with a private model.
            </Typography>
          )}
          {state.credits.length > 0 && (
            <Typography variant='caption' component='div' data-testid='earth-layers-credits'>
              {state.credits.map((credit, i) => (
                <div key={i}><CreditText credit={credit}/></div>
              ))}
            </Typography>
          )}
        </Stack>
      </Popover>
    </Box>
  )
}


/** @return {boolean} */
function readSeen() {
  try {
    return window.localStorage.getItem(EARTH_LAYERS_SEEN_KEY) === 'true'
  } catch {
    return false
  }
}


/** Remember the pop-out was opened. */
function writeSeen() {
  try {
    window.localStorage.setItem(EARTH_LAYERS_SEEN_KEY, 'true')
  } catch {
    // Storage blocked: the badge shows again next visit.
  }
}
