import {ReactElement} from 'react'
import useModelEditSession from './useModelEditSession'


/**
 * Connects the page's `?feature=edit` and viewer to the model sessions'
 * editing (useModelEditSession.js), and draws nothing. CadView mounts it
 * once, beside the shell; the edit context itself is the model session's
 * (session/edit/modelEditing.js), so the old shell's Edit menu, the new
 * shell's pencils, the keys and the assistant's edit tools all find the
 * same one in the store.
 *
 * @return {ReactElement|null}
 */
export default function EditSession() {
  useModelEditSession()
  return null
}
