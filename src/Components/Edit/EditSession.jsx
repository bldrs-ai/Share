import {ReactElement} from 'react'
import useModelEditSession from './useModelEditSession'


/**
 * Runs the model's edit session (useModelEditSession.js) and draws nothing.
 * CadView mounts it once, under `?feature=edit`, beside the shell, so the
 * old shell's Edit menu, the new shell's pencils, the keys and the
 * assistant's edit tools all find the same context.
 *
 * @return {ReactElement|null}
 */
export default function EditSession() {
  useModelEditSession()
  return null
}
