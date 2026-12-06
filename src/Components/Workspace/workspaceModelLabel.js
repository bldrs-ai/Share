import {labelForModelPath} from '../../app/modelDisplayName'


/**
 * A workspace list row's name for a model entry, resolved at render rather
 * than read from the stored label: a model's name can arrive after it was
 * recorded (the loader back-fills modelTitle into recents), and entries
 * captured before that resolution existed would otherwise stay stuck
 * showing a storage id. The stored label is the fallback.
 *
 * Shared by ProjectsDrawer and the new shell's Sessions drawer.
 *
 * @param {{path: string, label: string}} model A WorkspaceSlice model entry
 * @return {string}
 */
export default function workspaceModelLabel(model) {
  return labelForModelPath(model.path) || model.label
}
