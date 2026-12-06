import React, {ReactElement} from 'react'
import RootLandscape from '../RootLandscape'
import ShellRoot from './ShellRoot'
import useShell2 from './useShell2'


/**
 * CadView's one shell mount point: the new shell under `?feature=shell2`
 * (design/new/interface-shell.md §5), RootLandscape otherwise, with the
 * same props either way. Its own component so the choice is testable apart
 * from CadView; with the flag off it renders exactly the RootLandscape
 * CadView rendered before.
 *
 * @property {string} pathPrefix App path prefix
 * @property {string} branch For version
 * @property {Function} selectWithShiftClickEvents For multi-select by NavTree
 * @property {Function} deselectItems deselects currently selected element
 * @return {ReactElement}
 */
export default function ShellSwitch({pathPrefix, branch, selectWithShiftClickEvents, deselectItems}) {
  const props = {pathPrefix, branch, selectWithShiftClickEvents, deselectItems}
  return useShell2() ? <ShellRoot {...props}/> : <RootLandscape {...props}/>
}
