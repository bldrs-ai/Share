import {useMemo} from 'react'
import useStore from '../../store/useStore'
import {displaySections} from './displayState'


/**
 * The Display menu's sections for the shown model (displayState.js), read
 * from the store. Recomputed only when one of their inputs changes: the
 * colour check builds the model's palette, too dear for every render of the
 * Vision menu.
 *
 * @return {object} see displayState.js#displaySections
 */
export default function useDisplaySections() {
  const model = useStore((state) => state.model)
  const viewer = useStore((state) => state.viewer)
  const residencyController = useStore((state) => state.residencyController)
  const motionResidencyDriver = useStore((state) => state.motionResidencyDriver)
  const gridAxes = useStore((state) => state.gridAxes)
  return useMemo(
    () => displaySections({model, viewer, residencyController, motionResidencyDriver, gridAxes}),
    [model, viewer, residencyController, motionResidencyDriver, gridAxes])
}
