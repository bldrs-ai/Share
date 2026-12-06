import React, {ReactElement} from 'react'
import {Box} from '@mui/material'
import NotesPanel from '../../Components/Notes/NotesPanel'
import {PropertiesBody} from '../../Components/Properties/PropertiesPanel'
import VersionsPanel from '../../Components/Versions/VersionsPanel'
import useStore from '../../store/useStore'


/** The Notes panel's id in `openPanels` and the registry. */
export const PANEL_NOTES = 'notes'


/** The Properties panel's id (§2.4: a tenant only once pinned, on a desktop). */
export const PANEL_PROPERTIES = 'properties'


/** The Versions panel's id (the GitHub source chip opens it, §2.1). */
export const PANEL_VERSIONS = 'versions'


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
 * id → `{title, render, isEnabled}`. PanelHost and PanelSheet draw whatever
 * `openPanels` names from here, so a later slice adds a tenant with an
 * entry and a usePanelSync call, without editing the host.
 *
 * - `title`: the header's title, and the panel's accessible name.
 * - `render()`: the panel's body, under the shared header (PanelHeader).
 * - `isEnabled(state)`: a store selector; while it is false the panel is
 *   not drawn even if open, as the old shell's drawers gate each panel on
 *   its `is*Enabled` flag (§3.1). Notes: NotesAndPropertiesDrawer and
 *   OperationsGroup gate on `isNotesEnabled` (a GitHub model).
 */
export const PANELS = {
  [PANEL_NOTES]: {
    title: 'Notes',
    // Under `shell2` (which implies `workspace`) NotesPanel already draws
    // its desktop list without a title bar, the header being the shell's;
    // on a phone its title row shows only NotesNavBar (PanelTitle hides
    // the title and close there). Hosted unchanged.
    render: () => <NotesPanel/>,
    isEnabled: (state) => state.isNotesEnabled,
  },
  [PANEL_PROPERTIES]: {
    title: 'Properties',
    // PropertiesPanel's content without its own title bar (the header is
    // the shell's). On a desktop Properties is a dropdown from the top bar
    // and is here only while pinned; on a phone it is the sheet
    // (Shell/PropertiesButton.jsx, ShellMounts#PropertiesSync).
    render: () => (
      <Box sx={{p: 1}}>
        <PropertiesBody/>
      </Box>
    ),
    isEnabled: (state) => state.isPropertiesEnabled,
  },
  [PANEL_VERSIONS]: {
    title: 'Versions',
    render: () => <VersionsTenant/>,
    isEnabled: isVersionsPanelEnabled,
  },
}


/**
 * VersionsPanel hosted unchanged, with the props NavTreeAndVersionsDrawer
 * gives it: the route's file path, and its branch (CadView passes
 * `modelPath.branch` down as RootLandscape's `branch`).
 *
 * VersionsPanel draws its own title bar (Refresh, and Close on a desktop)
 * under the host's header. Kept: dropping it is a change to VersionsPanel,
 * not to where it is hosted.
 *
 * @return {ReactElement}
 */
function VersionsTenant() {
  const modelPath = useStore((state) => state.modelPath)
  return <VersionsPanel filePath={modelPath.filepath} currentRef={modelPath.branch}/>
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
