import React, {ReactElement} from 'react'
import {TITLE_APPS} from '../../Components/Apps/component'
import NotesPanel from '../../Components/Notes/NotesPanel'
import {PropertiesBody} from '../../Components/Properties/PropertiesPanel'
import VersionsPanel from '../../Components/Versions/VersionsPanel'
import {PANEL_COLUMN_LEFT, VIEW_CARD_CUT, VIEW_CARD_DISPLAY} from '../../store/ShellSlice'
import useStore from '../../store/useStore'
import {AppsDrawerBody} from './AppsDrawer'
import ChatPanelBody from './ChatPanelBody'
import ChatHeaderActions from './chatHeaderActions'
import {CHAT_TITLE} from './chatState'
import {LOAD_REPORT_TITLE, LoadReportSheetBody, PANEL_LOAD_REPORT, hasLoadReport} from './PathChips'
import {PinnedTreeBody, TREE_PANEL_TITLE} from './PathDropdown'
import {PANEL_TREE} from './pathDropdownState'
import ViewCardBody from './ViewCardBody'


/** The Notes panel's id in `openPanels` and the registry. */
export const PANEL_NOTES = 'notes'


/** The Properties panel's id (§2.4: a tenant only once pinned, on a desktop). */
export const PANEL_PROPERTIES = 'properties'


/** The pinned tree's id (Follow-up X, #2552; pathDropdownState.js). */
export {PANEL_TREE}


/** The Versions panel's id (the GitHub source chip opens it, §2.1). */
export const PANEL_VERSIONS = 'versions'


/**
 * The phone's load report sheet (Follow-up AG, #2595; PathChips.jsx). A
 * desktop's report is the format chip's card, never a panel.
 */
export {PANEL_LOAD_REPORT}


/** The phone's Cut planes sheet (§2.3: the desktop's Cut card). */
export const PANEL_CUT = VIEW_CARD_CUT


/** The phone's Display sheet (§2.3: the desktop's Display card). */
export const PANEL_DISPLAY = VIEW_CARD_DISPLAY


/**
 * The chat's phone sheet (§2.4, §2.6). A desktop draws the chat in its own
 * frame (ChatPanel.jsx) and never in the host (ShellMounts#DesktopChatSync).
 */
export const PANEL_CHAT = 'chat'


/**
 * The phone's Apps sheet (§2.4, §2.7). A desktop draws Apps as its own
 * drawer (AppsDrawer.jsx) and never in the host (ShellMounts#AppsMounts).
 */
export const PANEL_APPS = 'apps'


/**
 * NavTreeAndVersionsDrawer's gate: a GitHub route (`repo` set). The home
 * model's `/share/v/p/` route enables Versions but has no repo. One
 * definition for the registry and ShellMounts#VersionsSync.
 *
 * @param {object} state Store state
 * @return {boolean}
 */
export function isVersionsPanelEnabled(state) {
  return state.isVersionsEnabled && state.modelPath?.repo !== undefined
}


/**
 * The panel host's tenants (design/new/interface-shell.md §2.4, Slice 2):
 * id → `{title, render, isEnabled, isPhoneOnly, actions}`. PanelHost and PanelSheet draw whatever
 * `openPanels` names from here, so a later slice adds a tenant with an
 * entry and a usePanelSync call, without editing the host.
 *
 * - `title`: the header's title, and the panel's accessible name.
 * - `render()`: the panel's body, under the shared header (PanelHeader).
 * - `isEnabled(state)`: a store selector; while it is false the panel is
 *   not drawn even if open, as the old shell's drawers gate each panel on
 *   its `is*Enabled` flag (§3.1). Notes: NotesAndPropertiesDrawer and
 *   OperationsGroup gate on `isNotesEnabled` (a GitHub model).
 * - `isPhoneOnly` (optional): drawn as a phone's sheet only; the desktop
 *   host (PanelHost) never draws it.
 * - `actions(size)` (optional): the tenant's own buttons in its header
 *   (PanelHeader), before the shared ones.
 * - `column` (optional): PANEL_COLUMN_LEFT for a desktop's left column
 *   (LeftPanelHost), which neither the right-hand stack (PanelHost) nor a
 *   phone's sheet (PanelSheet) draws. `render` gets the shell's props
 *   there (`pathPrefix`, `selectWithShiftClickEvents`).
 */
export const PANELS = {
  [PANEL_NOTES]: {
    title: 'Notes',
    // The mocks' Notes panel (Follow-up B, #2485): `isHosted` draws
    // HostedNotes, issues with a blue + to start one and an opened issue's
    // thread of comments, under the host's header on a desktop and in the
    // phone sheet. The old shell's NotesPanel is unchanged.
    render: () => <NotesPanel isHosted/>,
    isEnabled: (state) => state.isNotesEnabled,
  },
  [PANEL_PROPERTIES]: {
    title: 'Properties',
    // PropertiesPanel's content without its own title bar (the header is
    // the shell's). On a desktop Properties is a dropdown from the top bar
    // and is here only while pinned; on a phone it is the sheet
    // (Shell/PropertiesButton.jsx, ShellMounts#PropertiesSync). The hosted
    // body, as the dropdown draws it, brings its own padding (#2583).
    render: () => <PropertiesBody isHosted/>,
    isEnabled: (state) => state.isPropertiesEnabled,
  },
  // The pinned tree (Follow-up X, #2552): the path dropdown's tree, pinned
  // from it into the left column, over the chat. Here only while pinned,
  // as Properties is (ShellMounts#DesktopTreeSync); gated as the old
  // shell's tree is, on `isNavTreeEnabled`.
  [PANEL_TREE]: {
    title: TREE_PANEL_TITLE,
    render: ({pathPrefix, selectWithShiftClickEvents} = {}) => (
      <PinnedTreeBody pathPrefix={pathPrefix} selectWithShiftClickEvents={selectWithShiftClickEvents}/>
    ),
    isEnabled: (state) => state.isNavTreeEnabled,
    column: PANEL_COLUMN_LEFT,
  },
  [PANEL_VERSIONS]: {
    title: 'Versions',
    render: () => <VersionsTenant/>,
    isEnabled: isVersionsPanelEnabled,
  },
  // A phone's Cut and Display (§2.3): the desktop card's body as a sheet,
  // kept in step with the store's `viewCard` by ViewTools#PhoneCardSync. A
  // desktop never draws them in the host (ViewTools#DesktopCardSync). No
  // flag gates them: the old shell's Section and Display buttons have none.
  [PANEL_CUT]: {
    title: 'Cut planes',
    render: () => <ViewCardBody card={VIEW_CARD_CUT}/>,
    isEnabled: () => true,
  },
  [PANEL_DISPLAY]: {
    title: 'Display',
    render: () => <ViewCardBody card={VIEW_CARD_DISPLAY}/>,
    isEnabled: () => true,
  },
  // A phone's chat (§2.6), kept in step with `isBotVisible` by
  // ShellMounts#PhoneChatSync, which is mounted only where `assist` is on;
  // so the gate is that mount, not a store flag. The body is the element
  // the one BotChat is moved into (ChatPanel.jsx#ChatSession), so a switch
  // to the desktop frame doesn't remount the chat.
  // `isPhoneOnly`: the desktop host skips it. Were it drawn there for the
  // one frame before DesktopChatSync closes it, its body would register as
  // the newest chat host and BotChat would move into the right-hand column
  // and back (chatHost.jsx).
  // Its header also has the chat's own buttons (`actions`; Follow-up A):
  // the mocks draw one header, so Settings sits in it (no New chat: Follow-up E).
  [PANEL_CHAT]: {
    title: CHAT_TITLE,
    render: () => <ChatPanelBody/>,
    actions: (size) => <ChatHeaderActions size={size}/>,
    isEnabled: () => true,
    isPhoneOnly: true,
  },
  // A phone's Apps (§2.7), kept in step with `isAppsVisible` by
  // ShellMounts#AppsMounts. The body is the desktop drawer's; a running
  // app's frame is not in it but laid over its slot (AppFrames.jsx), so the
  // sheet replaced by another panel, or a resize to a desktop, leaves the
  // app running. Gated on the Apps kill switch, as the old shell's drawers
  // and TabbedPanels gate Apps.
  // `isPhoneOnly`, the chat's rule: a desktop has the drawer. Were the body
  // drawn in the desktop host for the one commit before DesktopAppsSync
  // closes a sheet carried over a resize, its app slot would register as the
  // newest and the running app's frame would be laid over the host for that
  // frame (appFrameHost.jsx).
  [PANEL_APPS]: {
    title: TITLE_APPS,
    render: () => <AppsDrawerBody/>,
    isEnabled: (state) => Boolean(state.isAppsEnabled),
    isPhoneOnly: true,
  },
  // A phone's load report (Follow-up AG, #2595): the desktop card's body
  // as a sheet, opened from the path dropdown's format chip
  // (PathChips.jsx#PhonePathChips). Drawn only while there is a report, as
  // the chip is enabled only then; ShellMounts#LoadReportSheetSync takes it
  // out when a load starts or a desktop takes over, where the chip's card
  // is the report.
  [PANEL_LOAD_REPORT]: {
    title: LOAD_REPORT_TITLE,
    render: () => <LoadReportSheetBody/>,
    isEnabled: hasLoadReport,
    isPhoneOnly: true,
  },
}


/**
 * VersionsPanel, hosted (Follow-up C, #2486: the mocks' Versions list, no
 * title bar of its own under the host's header), with the props
 * NavTreeAndVersionsDrawer gives it: the route's file path, and its branch
 * (CadView passes `modelPath.branch` down as RootLandscape's `branch`).
 *
 * @return {ReactElement}
 */
function VersionsTenant() {
  const modelPath = useStore((state) => state.modelPath)
  return <VersionsPanel filePath={modelPath.filepath} currentRef={modelPath.branch} isHosted/>
}


/**
 * @param {object} state Store state
 * @param {string} id A panel id
 * @return {boolean} the id is registered and its tenant is enabled, so the
 *   host would draw it. One definition for PanelHost and PanelSheet.
 */
export function isPanelOn(state, id) {
  return Boolean(PANELS[id]) && PANELS[id].isEnabled(state)
}


/**
 * @param {string} id A panel id
 * @return {boolean} it is the left column's (PANELS' `column`), drawn by
 *   LeftPanelHost on a desktop and nowhere on a phone
 */
export function isLeftColumnPanel(id) {
  return PANELS[id]?.column === PANEL_COLUMN_LEFT
}


/**
 * @param {object} state Store state
 * @param {string} id A panel id
 * @return {boolean} the desktop's right-hand stack (PanelHost) would draw
 *   it: on, not a phone's tenant and not the left column's. For whatever
 *   keeps clear of that stack (the full-scene chat, the view card).
 */
export function isRightStackPanelOn(state, id) {
  return isPanelOn(state, id) && !PANELS[id].isPhoneOnly && !isLeftColumnPanel(id)
}
