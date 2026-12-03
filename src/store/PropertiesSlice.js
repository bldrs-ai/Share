import {isVisibleInitially} from '../Components/Properties/hashState'
import {propertiesModelState} from '../session/modelStateFields'


/**
 * Properties store
 *
 * @param {Function} set
 * @param {Function} get
 * @return {object} Zustand slice.
 */
export default function createPropertiesSlice(set, get) {
  return {
    // Per model (session/modelStateFields.js#propertiesModelState).
    ...propertiesModelState(),
    setIsPropertiesEnabled: (is) => set(() => ({isPropertiesEnabled: is})),

    isPropertiesVisible: isVisibleInitially(),
    setIsPropertiesVisible: (is) => set(() => ({isPropertiesVisible: is})),
    toggleIsPropertiesVisible: () =>
      set((state) => ({isPropertiesVisible: !state.isPropertiesVisible})),
  }
}
