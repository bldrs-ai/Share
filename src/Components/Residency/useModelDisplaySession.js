import {useEffect} from 'react'
import {useTheme} from '@mui/material/styles'
import {getModelSessionHost} from '../../session/modelSession'
import useStore from '../../store/useStore'


/**
 * The connector between the page and its model sessions' display upkeep
 * (#2613; DESIGN.md §"Controllers are not components", "Connector"). It
 * decides nothing about a model: each `ModelSession` builds, applies and
 * takes out its own residency controller, motion driver and grid
 * (session/display/modelDisplay.js). This only hands the owner what is the
 * page's: the viewer, whose camera, frame loop and scene those use, and the
 * grid lines' colour, the theme's mid-grey. A theme change builds a new
 * viewer under `disableSingleViewer`, and either change hands the next one
 * over.
 *
 * Share.jsx calls it once for the page, beside CadView, for both shells.
 */
export default function useModelDisplaySession() {
  const viewer = useStore((state) => state.viewer)
  const gridColor = useTheme().palette.grey?.[500] ?? null
  useEffect(() => getModelSessionHost().attachDisplayView({viewer, gridColor}), [viewer, gridColor])
}
