import {modelPathFromPathname} from './modelPath'


const WORKSPACE_PROJECTS_KEY = 'bldrs:workspace-projects'
const WORKSPACE_PROJECTS_VERSION = 1
const WORKSPACE_CAPTURE_KEY = 'bldrs:workspace-capture'
const WORKSPACE_UI_KEY = 'bldrs:workspace-ui'
const MS_PER_MINUTE = 60_000
/**
 * Armed captures expire after this long: at page load (loadWorkspaceCapture)
 * and, for a capture armed in this page, where the recorder consumes it
 * (Components/Workspace/useRecordOpenedModel.js), since an in-app open
 * never reloads.
 */
const CAPTURE_TTL_MINUTES = 10
export const CAPTURE_TTL_MS = CAPTURE_TTL_MINUTES * MS_PER_MINUTE


/** A model reference inside a project — path is the in-app navigate path */
export interface WorkspaceModelRef {
  id: string
  /** Display label, usually the model filename */
  label: string
  /** In-app navigate path, e.g. /share/v/gh/owner/repo/main/file.ifc */
  path: string
  /**
   * Archived in the new shell's Sessions drawer (`?feature=shell2`,
   * design/new/interface-shell.md "Follow-up W", #2547): hidden there until
   * its group shows archived rows or a search finds it. Stored only while
   * true; a ref written before it existed has none and reads as not
   * archived (normalizeContents). The old shell's ProjectsDrawer ignores it.
   */
  archived?: boolean
}


export interface WorkspaceProject {
  id: string
  name: string
  models: WorkspaceModelRef[]
}


/** Models the user has open but hasn't filed under a project yet */
export interface WorkspaceContents {
  projects: WorkspaceProject[]
  ungrouped: WorkspaceModelRef[]
}


interface WorkspaceProjectsStore {
  version: number
  projects: WorkspaceProject[]
  ungrouped?: WorkspaceModelRef[]
}


/**
 * Load the persisted workspace. Tier-1 persistence per
 * design/new/conversational-cad.md §2.2: localStorage only, the same
 * durability class as recents. A version mismatch drops the store rather
 * than migrating — acceptable while the flag is off by default.
 * `ungrouped` is read defensively so stores written before it existed
 * still load.
 *
 * @return Parsed contents, empty on absence/corruption.
 */
export function loadWorkspaceContents(): WorkspaceContents {
  const empty = {projects: [], ungrouped: []}
  try {
    const raw = localStorage.getItem(WORKSPACE_PROJECTS_KEY)
    if (!raw) {
      return empty
    }
    const parsed = JSON.parse(raw) as WorkspaceProjectsStore
    if (parsed.version !== WORKSPACE_PROJECTS_VERSION || !Array.isArray(parsed.projects)) {
      return empty
    }
    return normalizeContents({
      projects: parsed.projects,
      ungrouped: Array.isArray(parsed.ungrouped) ? parsed.ungrouped : [],
    })
  } catch {
    return empty
  }
}


/**
 * Self-heal stored model refs: early builds recorded raw pathnames, so
 * an element selection (`…/Momentum.ifc/88/111/153/3768/199961`) minted
 * a phantom "model" per element. Normalizing to the model's own route
 * and dropping the resulting duplicates on load repairs those stores in
 * place — a project's copy of a model wins over an Ungrouped copy, and
 * the first ref wins within a list.
 *
 * @param contents Parsed store contents.
 * @return Contents with element-path refs collapsed onto their models.
 */
function normalizeContents(contents: WorkspaceContents): WorkspaceContents {
  // Deliberately per-list: the same model may be filed under two
  // projects (`addWorkspaceModel` only touches its target), so a shared
  // seen-set across projects would silently drop it from all but the
  // first on the next load.
  const dedupWithin = (models: WorkspaceModelRef[], seen: Set<string>) =>
    models.flatMap((model) => {
      const path = modelPathFromPathname(model.path)
      if (seen.has(path)) {
        return []
      }
      seen.add(path)
      return [readArchived(path === model.path ? model : {...model, path})]
    })
  const projects = contents.projects.map(
    (p) => ({...p, models: dedupWithin(p.models, new Set<string>())}))
  // Ungrouped is the leftovers bin, so it drops anything now filed —
  // the same rule `addUngroupedModel` applies when recording.
  const filed = new Set(projects.flatMap((p) => p.models.map((m) => m.path)))
  return {projects, ungrouped: dedupWithin(contents.ungrouped, filed)}
}


/**
 * The archived flag's migration (Follow-up W, #2547): no version bump,
 * since a mismatch drops the whole store (loadWorkspaceContents). A ref
 * without the field, or with anything but `true`, reads as not archived,
 * and loses the field, so one shape holds in memory.
 *
 * @param model A stored model ref
 * @return The ref with `archived` only when it is true
 */
function readArchived(model: WorkspaceModelRef): WorkspaceModelRef {
  if (model.archived === true) {
    return model
  }
  if (!Object.prototype.hasOwnProperty.call(model, 'archived')) {
    return model
  }
  const rest = {...model}
  delete rest.archived
  return rest
}


/** @param contents The workspace to persist */
export function saveWorkspaceContents(contents: WorkspaceContents): void {
  try {
    localStorage.setItem(
      WORKSPACE_PROJECTS_KEY,
      JSON.stringify({
        version: WORKSPACE_PROJECTS_VERSION,
        projects: contents.projects,
        ungrouped: contents.ungrouped,
      }),
    )
  } catch {
    // localStorage may be full or unavailable
  }
}


/**
 * An armed "record the next model I open into this project" intent.
 * `armedPathname` is the location at arm time, so a dialog dismissed
 * without navigating can be told apart from one that navigated.
 */
export interface WorkspaceCapture {
  projectId: string
  armedPathname: string
  armedAtMs: number
}


/**
 * Load the armed capture, if any. This has to survive a full page load:
 * opening a model calls `navigateToModel`, which reloads the document
 * (freeing viewer memory), so in-memory state is gone by the time the
 * opened model's route renders.
 *
 * A capture older than CAPTURE_TTL_MS is dropped — otherwise an "Add
 * model" abandoned days ago would silently adopt an unrelated model the
 * next time one is opened.
 *
 * @return The armed capture, or null when absent/expired/corrupt.
 */
export function loadWorkspaceCapture(): WorkspaceCapture | null {
  try {
    const raw = localStorage.getItem(WORKSPACE_CAPTURE_KEY)
    if (!raw) {
      return null
    }
    const parsed = JSON.parse(raw) as WorkspaceCapture
    if (typeof parsed?.projectId !== 'string' || typeof parsed?.armedAtMs !== 'number') {
      return null
    }
    if (Date.now() - parsed.armedAtMs > CAPTURE_TTL_MS) {
      localStorage.removeItem(WORKSPACE_CAPTURE_KEY)
      return null
    }
    return parsed
  } catch {
    return null
  }
}


/** @param capture The capture to persist, or null to clear */
export function saveWorkspaceCapture(capture: WorkspaceCapture | null): void {
  try {
    if (capture === null) {
      localStorage.removeItem(WORKSPACE_CAPTURE_KEY)
      return
    }
    localStorage.setItem(WORKSPACE_CAPTURE_KEY, JSON.stringify(capture))
  } catch {
    // localStorage may be full or unavailable
  }
}


/** Drawer/tree UI state that should outlive a reload */
export interface WorkspaceUiState {
  /** Projects whose model list is expanded */
  expandedProjectIds: string[]
  isDrawerCollapsed: boolean
}


const DEFAULT_UI_STATE: WorkspaceUiState = {
  expandedProjectIds: [],
  isDrawerCollapsed: false,
}


/**
 * Load persisted drawer UI state. Toggling a project open or collapsing
 * the drawer is a preference, not a transient — re-doing it after every
 * reload is the kind of small friction that makes a shell feel cheap.
 * Width is deliberately not persisted: it changes at drag frequency.
 *
 * @return Stored UI state, defaults on absence/corruption.
 */
export function loadWorkspaceUiState(): WorkspaceUiState {
  try {
    const raw = localStorage.getItem(WORKSPACE_UI_KEY)
    if (!raw) {
      return {...DEFAULT_UI_STATE}
    }
    const parsed = JSON.parse(raw) as Partial<WorkspaceUiState>
    return {
      expandedProjectIds: Array.isArray(parsed.expandedProjectIds) ? parsed.expandedProjectIds : [],
      isDrawerCollapsed: parsed.isDrawerCollapsed === true,
    }
  } catch {
    return {...DEFAULT_UI_STATE}
  }
}


/**
 * Whether the user has ever expressed a drawer preference. Lets a first
 * visit pick a device-appropriate default without a second flag.
 *
 * @return True once any UI state has been written.
 */
export function hasStoredWorkspaceUiState(): boolean {
  try {
    return localStorage.getItem(WORKSPACE_UI_KEY) !== null
  } catch {
    return false
  }
}


/** @param uiState The UI state to persist */
export function saveWorkspaceUiState(uiState: WorkspaceUiState): void {
  try {
    localStorage.setItem(WORKSPACE_UI_KEY, JSON.stringify(uiState))
  } catch {
    // localStorage may be full or unavailable
  }
}


/**
 * A model's saved edit log (create-300 L3, #1918;
 * design/new/model-edit.md §6f) is one item per model under this prefix,
 * holding the JSONL text `session/edit/editLogFile.js` writes and reads.
 * This module only stores the text; that one validates it.
 *
 * The key ends in the model's identity (`routes/modelIdentity.ts`), which
 * for a private model is its URL: it stays on the device, and is never sent
 * to analytics or Sentry.
 */
const EDIT_LOG_KEY_PREFIX = 'bldrs:edit-log:v1|'


/**
 * @param modelKey The model's identity (routes/modelIdentity.ts)
 * @return The saved text, or null when there is none or storage is unavailable
 */
export function loadEditLogText(modelKey: string): string | null {
  try {
    return localStorage.getItem(EDIT_LOG_KEY_PREFIX + modelKey)
  } catch {
    return null
  }
}


/**
 * @param modelKey The model's identity (routes/modelIdentity.ts)
 * @param text The log's text, or null to forget the model's log
 * @return Whether it was stored: false when storage is full or unavailable
 */
export function saveEditLogText(modelKey: string, text: string | null): boolean {
  try {
    if (text === null) {
      localStorage.removeItem(EDIT_LOG_KEY_PREFIX + modelKey)
    } else {
      localStorage.setItem(EDIT_LOG_KEY_PREFIX + modelKey, text)
    }
    return true
  } catch {
    return false
  }
}


/**
 * @return A collision-safe id for projects and model refs.
 */
export function newWorkspaceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  const base = 36
  const idLen = 10
  return `ws-${Date.now().toString(base)}-${Math.random().toString(base).slice(2, idLen)}`
}
