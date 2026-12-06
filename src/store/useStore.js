import create from 'zustand'
import createAppsSlice from './AppsSlice'
import createBotSlice from './BotSlice'
import createBrowserSlice from './BrowserSlice'
import createConnectionsSlice from './ConnectionsSlice'
import createCutPlanesSlice from './CutPlanesSlice'
import createDisplaySlice from './DisplaySlice'
import createEditSlice from './EditSlice'
import createIFCSlice from './IFCSlice'
import createIsolatorSlice from './IfcIsolatorSlice'
import createNavTreeSlice from './NavTreeSlice'
import createNotesSlice from './NotesSlice'
import createOnboardingSlice from './OnboardingSlice'
import createOpenSlice from './OpenSlice'
import createPropertiesSlice from './PropertiesSlice'
import createRepositorySlice from './RepositorySlice'
import createSearchSlice from './SearchSlice'
import createShareSlice from './ShareSlice'
import createShellSlice from './ShellSlice'
import createSideDrawerSlice from './SideDrawerSlice'
import createSourcesSlice from './SourcesSlice'
import createUIEnabledSlice from './UIEnabledSlice'
import createUISlice from './UISlice'
import createVersionsSlice from './VersionsSlice'
import createWalkSlice from './WalkSlice'
import createWorkspaceSlice from './WorkspaceSlice'
import createViewCubeSlice from './ViewCubeSlice'
import {withModelProjection} from './modelProjection'


// The per-model fields are a projection of the bound model session's state
// (open-t200 slice 3a; store/modelProjection.js): the middleware writes them
// to that session and the store together, through both the slices' `set` and
// `useStore.setState`.
const useStore = create(withModelProjection((set, get) => ({
  ...createAppsSlice(set, get),
  ...createBotSlice(set, get),
  ...createBrowserSlice(set, get),
  ...createConnectionsSlice(set, get),
  ...createCutPlanesSlice(set, get),
  ...createDisplaySlice(set, get),
  ...createEditSlice(set, get),
  ...createIFCSlice(set, get),
  ...createIsolatorSlice(set, get),
  ...createNavTreeSlice(set, get),
  ...createNotesSlice(set, get),
  ...createOnboardingSlice(set, get),
  ...createOpenSlice(set, get),
  ...createPropertiesSlice(set, get),
  ...createRepositorySlice(set, get),
  ...createShareSlice(set, get),
  ...createShellSlice(set, get),
  ...createSearchSlice(set, get),
  ...createSideDrawerSlice(set, get),
  ...createSourcesSlice(set, get),
  ...createUIEnabledSlice(set, get),
  ...createUISlice(set, get),
  ...createVersionsSlice(set, get),
  ...createWalkSlice(set, get),
  ...createWorkspaceSlice(set, get),
  ...createViewCubeSlice(set, get),
})))

// Expose the store on `window` for console-based debugging of user-
// reported issues — `window.useStore.getState().viewer`,
// `window.useStore.getState().model.getItemProperties(<id>)`, etc.
// Zustand stores are safe to expose: `getState()` is read-only on the
// returned snapshot, and direct mutation via `setState` is already
// reachable through the React tree anyway. Skipped under jsdom so
// unit tests don't accidentally leak state across files.
if (typeof window !== 'undefined' && typeof window.document !== 'undefined' &&
    !(typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent))) {
  window.useStore = useStore
}

export default useStore
