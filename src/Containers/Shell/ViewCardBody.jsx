import React, {ReactElement} from 'react'
import {Box, FormControlLabel, Switch, Typography} from '@mui/material'
import {VIEW_CARD_CUT} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import {hasDisplaySection} from '../../Components/Residency/displayState'
import useDisplaySections from '../../Components/Residency/useDisplaySections'
import {useHostRef} from './viewHosts'


/**
 * A card's body, on a desktop card or a phone sheet: the element its
 * content's owner draws into (viewHosts.jsx), plus, in Display, the
 * ViewCube switch, first (#2535), above the Display menu's rows.
 *
 * The ViewCube switch is here per open decision D7 (§7): the old shell's
 * toggle is ElementsControl's view-cube button, which the new shell doesn't
 * mount, while CadView still mounts the widget whenever the store says it
 * is shown. Offered under ElementsControl's conditions: not during
 * isolation or a walk, when CadView doesn't draw the widget.
 *
 * @property {string} card VIEW_CARD_CUT or VIEW_CARD_DISPLAY
 * @return {ReactElement}
 */
export default function ViewCardBody({card}) {
  const isDisplayOffered = hasDisplaySection(useDisplaySections())
  const cutRef = useHostRef('cut')
  const displayRef = useHostRef('display')
  const isViewCubeVisible = useStore((state) => state.isViewCubeVisible)
  const toggleIsViewCubeVisible = useStore((state) => state.toggleIsViewCubeVisible)
  const canToggleViewCube = useStore((state) => !state.isTempIsolationModeOn && state.walkMode === 'off')
  if (card === VIEW_CARD_CUT) {
    return <Box ref={cutRef} data-testid='ViewCard-CutBody'/>
  }
  // View cube first, then the Display menu's rows, whose first is Grid (the
  // owner's order, #2535: View cube, then Grid, then the rest as they were).
  return (
    <>
      {canToggleViewCube && (
        <Box sx={{px: 2, pt: 1}}>
          <FormControlLabel
            control={
              <Switch
                size='small'
                checked={isViewCubeVisible}
                onChange={toggleIsViewCubeVisible}
                data-testid='ViewCard-ViewCube'
              />
            }
            label='View cube'
          />
        </Box>
      )}
      <Box ref={displayRef} data-testid='ViewCard-DisplayBody'/>
      {(!isDisplayOffered && !canToggleViewCube) && (
        <Typography variant='body2' color='text.secondary' sx={{p: 2}}>
          Nothing to adjust here now.
        </Typography>
      )}
    </>
  )
}
