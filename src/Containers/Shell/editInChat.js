import {hostedSettingsView} from '../../Components/Bot/assistChatView'
import {requestMention} from '../../Components/Bot/chatMentions'
import {openChat} from './chatState'
import {selectionMention} from './selectionChipState'


/**
 * The new shell's Edit pencil (create-310; design/new/model-edit.md §6g,
 * "Edit in chat"): on the selection's chip and on the selected row of the
 * tree. A click starts an edit request to the assistant: it opens the chat
 * with `Edit <mention>: ` at the composer's caret and the caret after it,
 * so the user types what to do ("move it up 50 mm") and sends it. The
 * assistant's edit tools (tools/editTools.js) do the edit, each through the
 * approval card. The pencil itself edits nothing.
 *
 * The rules (when the pencil is offered, what it inserts) are here, not in
 * the components that draw it (DESIGN.md §"Controllers are not
 * components"): SelectionChip and NavTreeNode only ask `canEditInChat` and
 * call `editInChat`.
 */


/** The text either side of the element's mention in the composer */
export const EDIT_TEMPLATE = Object.freeze({before: 'Edit ', after: ': '})


/**
 * Offered while the assistant could carry out an edit of the selection: an
 * edit context is installed (`?feature=edit`, a model the backend can edit,
 * no isolation, its saved edits replayed: session/edit/modelEditing.js)
 * and one element is selected. The caller adds its own conditions (the chat is
 * on, the row is the selection's).
 *
 * @param {object} state the store's
 * @return {boolean}
 */
export function canEditInChat(state) {
  return Boolean(state.editContext) && (state.selectedElements ?? []).length === 1
}


/**
 * Open the chat with an edit request about the selection.
 *
 * @param {object} state the store's, read now
 * @param {string} name the element's name as the chip or row shows it
 * @return {boolean} false when the selection can't be mentioned (no single
 *   element, a name or ref the mention rules refuse); nothing happened then
 */
export function editInChat(state, name) {
  if (!canEditInChat(state)) {
    return false
  }
  const mention = selectionMention(state, name)
  if (!mention) {
    return false
  }
  // The composer is drawn only in the chat's message view.
  hostedSettingsView.set(false)
  requestMention(mention, EDIT_TEMPLATE)
  openChat({focus: true})
  return true
}
