import useStore from '../store/useStore'
import {viewToolsOffered} from './elementsActions'


/**
 * @return {object} elementsActions.js#viewToolsOffered for the store now,
 *   re-rendering when one of its inputs changes
 */
export default function useViewToolsOffered() {
  const selectedElements = useStore((state) => state.selectedElements)
  const isModelReady = useStore((state) => state.isModelReady)
  const isTempIsolationModeOn = useStore((state) => state.isTempIsolationModeOn)
  const isIsolationOff = useStore((state) => state.isIsolationOff)
  const hiddenElements = useStore((state) => state.hiddenElements)
  const walkMode = useStore((state) => state.walkMode)
  return viewToolsOffered({selectedElements, isModelReady, isTempIsolationModeOn, isIsolationOff, hiddenElements, walkMode})
}
