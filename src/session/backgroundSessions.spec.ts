/* eslint-disable no-magic-numbers */
// Page-context reads of the app's dev handles (`window.store`,
// `window.__bldrsModelSessions`), untyped in the test's TypeScript, as
// singleViewer.spec.ts does.
/* eslint-disable @typescript-eslint/no-explicit-any */
import {Page, expect, test} from '@playwright/test'
import {SEARCH_BAR_PLACEHOLDER_TEXT} from '../Components/Search/component'
import {watchEngineWorkers} from '../tests/e2e/engineWorker'
import {describeMobileAndDesktop} from '../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../tests/e2e/models'
import {
  BOX_LINK,
  BOX_PATH,
  HOME_PATH,
  WALL_LINK,
  WALL_PATH,
  holdCacheWrite,
  holdLoadAtIndex,
  isSameDocument,
  markDocument,
  modelsStillReachableAfterGc,
  openFromSearchBar,
  rememberModelWeakly,
  rememberShownModel,
  waitForHeldLoad,
  waitForModelOtherThan,
  waitForModelSettled,
} from '../tests/e2e/modelSwitch'
import {homepageSetup, setIsReturningUser} from '../tests/e2e/utils'
import {ensureProjectsDrawerOpen} from '../tests/e2e/workspace'


/**
 * Cap N under `?feature=workspace` (open-t200 slice 3b;
 * design/tracks/open-t200/layering.md §7 "3b"): a model left for another is
 * kept in the background, and the session host's scene count holds the
 * models kept to `maxScenes`, mesh models among them, which hold no engine.
 *
 * Slice 3b-ii (decision 12, option D): a model left, even mid-load, finishes
 * its load and GLB write in the background, then rests (its engine and scene
 * dropped, its state kept), and a return is a GLB cache-hit run of it with
 * its selection, hides, display and camera. Since Share#2451 the model left
 * just before is the exception: it stays live, so swapping back and forth
 * between two models resumes each way, and a third model lets it rest. A
 * mesh model writes no artifact,
 * so it never rests: a return shows it again without a load (3b-i's resume).
 *
 * Slice 4 (layering.md §7 "4"): over the scene count a session goes dormant
 * (the same drop as a rest, for the count) instead of closing;
 * `disableSessionEviction` puts 3b's close back.
 *
 * The models are hosted fixtures opened from the search bar, in one
 * document; the feature rides from one open to the next in the query.
 */
const FOUR_LOADS_TIMEOUT_MS = 180_000
const WORKSPACE = '?feature=workspace'
// Every model left rests once cached, the model left just before included
// (`disableSwapKeep`, Share#2451). By default that one is kept live for a
// swap back, so a test of a return FROM REST between two models would never
// see the rest. These tests are about what the rest and the cache-hit return
// keep, not about which model rests, so they take the flag; the default is
// tested on its own ('kept for a swap back', below).
const REST_ON_LEAVE = '?feature=workspace,disableSwapKeep'
const GLB_PATH = '/share/v/gh/bldrs-ai/test-models/main/glb/NamedScene.glb'
const GLB_LINK = 'https://github.com/bldrs-ai/test-models/main/glb/NamedScene.glb'
const STL_PATH = '/share/v/gh/bldrs-ai/test-models/main/stl/slotted_disk.stl'
const STL_LINK = 'https://github.com/bldrs-ai/test-models/main/stl/slotted_disk.stl'
const OBJ_PATH = '/share/v/gh/bldrs-ai/test-models/main/obj/cut-plane-pick.obj'
const OBJ_LINK = 'https://github.com/bldrs-ai/test-models/main/obj/cut-plane-pick.obj'
// NIST's AS1: two copies of an l-bracket sub-assembly, each holding three
// nut-bolt sub-assemblies, so one nut part is placed six times, and a copy's
// rows share their NAUO ids with the other's (design/new/step-occurrence-selection.md).
const STEP_PATH = '/share/v/gh/bldrs-ai/test-models/main/step/nist/as1-colorless.stp'
const STEP_NAME = 'as1-colorless'
// A STEP parse behind a Conway wasm boot, as Properties.stepCacheHit.spec.ts
// waits for one.
const STEP_READY_TIMEOUT_MS = 60_000
// A GLB write on a fixture takes well under this; a rest follows at once.
const REST_TIMEOUT_MS = 30_000


/**
 * @param page
 * @return the session host's sessions, as its test-build snapshot has them
 */
function sessions(page: Page): Promise<{
  id: number, modelKey: string, path: string, loadState: string, stage: string, isActive: boolean, hasScene: boolean,
  leases: number,
}[]> {
  return page.evaluate(() => (window as any).__bldrsModelSessions())
}


/**
 * Open a fixture from the search bar and wait until it is the model shown.
 *
 * @param page
 * @param left the name the model shown now was remembered as
 * @param link
 * @param path
 */
async function openNext(page: Page, left: string, link: string, path: string) {
  await openFromSearchBar(page, link, path)
  await waitForModelOtherThan(page, left)
  await waitForModelSettled(page)
}


/**
 * Pick an element as a user's double-click does, and wait for the
 * selection: where the camera looks on screen (the end-of-load fit aims it at
 * the model's middle, which the workspace's drawer can put away from the
 * canvas's own), or near it for a model with a hole there.
 *
 * @param page
 * @return the anchors selected
 */
async function pickMiddle(page: Page): Promise<string[]> {
  const point = await page.evaluate(() => {
    const viewer = (window as any).store.getState().viewer
    const controls = viewer.context.getCameraControls()
    const target = controls.getTarget(new (controls.getPosition().constructor)())
    const ndc = target.project(viewer.context.getCamera())
    const rect = viewer.context.getDomElement().getBoundingClientRect()
    return {x: rect.left + ((ndc.x + 1) / 2 * rect.width), y: rect.top + ((1 - ndc.y) / 2 * rect.height)}
  })
  const selected = () => page.evaluate(() => ((window as any).store.getState().selectedAnchorIds ?? []).map(String))
  for (const [dx, dy] of [[0, 0], [0, 30], [30, 0], [-30, 0], [0, -30], [0, 60], [60, 0]]) {
    await page.mouse.dblclick(point.x + dx, point.y + dy)
    try {
      await expect.poll(async () => (await selected()).length, {timeout: 2000}).toBeGreaterThan(0)
      return await selected()
    } catch {
      // A miss: the next point.
    }
  }
  throw new Error('no pick near the middle selected anything')
}


/**
 * @param page
 * @return what the model's state and the viewer say of the selection, the
 *   hides and the display overrides
 */
function modelView(page: Page) {
  return page.evaluate(() => {
    const s = (window as any).store.getState()
    const viewer = s.viewer
    return {
      anchors: (s.selectedAnchorIds ?? []).map(String),
      elements: (s.selectedElements ?? []).map(String),
      hidden: Object.keys(s.hiddenElements ?? {}).filter((id) => s.hiddenElements[id]).sort(),
      overrides: s.displayOverrides,
      sceneSelected: viewer.getSelectedIds().map(String).sort(),
      sceneHidden: (viewer.isolator?.hiddenIds ?? []).map(String).sort(),
    }
  })
}


/**
 * @param page
 * @return the URL's `#d:` set, or null
 */
function displayTerm(page: Page): Promise<string | null> {
  return page.evaluate(() => location.hash.substring(1).split(';').find((set) => set.startsWith('d:')) ?? null)
}


/**
 * @param page
 * @return the camera's position, to the centimetre
 */
function cameraPosition(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const controls = (window as any).store.getState().viewer.context.getCameraControls()
    return controls.getPosition().toArray().map((v: number) => Math.round(v * 100) / 100)
  })
}


/**
 * @param page
 * @return the dolly range and the perspective camera's clip planes, which a
 *   model's fit sizes to it (three/cameraLimits.js)
 */
function cameraLimits(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const viewer = (window as any).store.getState().viewer
    const controls = viewer.context.getCameraControls()
    const camera = viewer.IFC.context.ifcCamera.perspectiveCamera
    return [controls.minDistance, controls.maxDistance, camera.near, camera.far]
  })
}


/**
 * How far a fit of the model shown would move the camera, as a fraction of
 * its distance to the target: about 0 for a camera the end-of-load placement
 * framed. camera-controls answers a transition's end pose at once
 * (`getPosition`'s `receiveEndValue`), so nothing waits for it.
 *
 * @param page
 * @return the move
 */
function refitMove(page: Page): Promise<number> {
  return page.evaluate(() => {
    const {viewer, model} = (window as any).store.getState()
    const controls = viewer.context.getCameraControls()
    const before = controls.getPosition()
    const distance = before.distanceTo(controls.getTarget())
    viewer.context.fitModelToFrame(model)
    return controls.getPosition().distanceTo(before) / distance
  })
}


/**
 * @param page
 * @return how many `.glb` artifacts OPFS holds: a GLB write is done once its
 *   artifact is there
 */
function glbArtifactCount(page: Page): Promise<number> {
  return page.evaluate(async () => {
    let count = 0
    const walk = async (dir: any) => {
      for await (const [name, handle] of dir.entries()) {
        if (handle.kind === 'directory') {
          await walk(handle)
        } else if (name.includes('.glb')) {
          count++
        }
      }
    }
    await walk(await navigator.storage.getDirectory())
    return count
  })
}


/**
 * Wait until the session opened `nth` (0 = first) is at rest: its load and
 * GLB write done, its engine and scene dropped.
 *
 * @param page
 * @param nth
 */
async function waitForRest(page: Page, nth: number) {
  await expect.poll(async () => {
    const row = (await sessions(page))[nth]
    return row && {loadState: row.loadState, hasScene: row.hasScene}
  }, {message: `session ${nth} at rest`, timeout: REST_TIMEOUT_MS}).toEqual({loadState: 'cached', hasScene: false})
}


/**
 * Push an entry for `url` and one back to where the page is, then go Back
 * to the first: what a Back to an entry with its own terms does.
 *
 * @param page
 * @param url
 */
async function backTo(page: Page, url: string) {
  await page.evaluate((to) => {
    const at = `${location.pathname}${location.search}${location.hash}`
    const idx = window.history.state?.idx ?? 0
    window.history.pushState({usr: null, key: 'pushed-to', idx: idx + 1}, '', to)
    window.history.pushState({usr: null, key: 'pushed-at', idx: idx + 2}, '', at)
    window.history.back()
  }, url)
}


/**
 * @param page
 * @return the cut planes' axes, in the clipper and in the store, and the
 *   store's active flag (the Section menu's state)
 */
function cutState(page: Page): Promise<{scene: string[], store: string[], isActive: boolean}> {
  return page.evaluate(() => {
    const s = (window as any).store.getState()
    return {
      scene: (s.viewer.clipper?.planes ?? []).map((plane: any) => plane.direction).sort(),
      store: (s.cutPlanes ?? []).map((plane: any) => plane.direction).sort(),
      isActive: s.isCutPlaneActive === true,
    }
  })
}


/**
 * Open the Section menu. On a phone under `workspace` the ProjectsDrawer's
 * container lies over the canvas controls, and intercepts a pointer click on
 * the Section button (not this slice's to fix; reported on #2445), so the
 * click goes to the button itself, as its handler receives a tap.
 *
 * @param page
 */
async function openSectionMenu(page: Page) {
  await page.getByTestId('control-button-cut-plane').dispatchEvent('click')
  await expect(page.getByTestId('menu-cut-plane')).toBeVisible()
}


/**
 * Remove a model's Ungrouped entry, as the user does: the row's menu, then
 * Remove. On a phone the drawer opens full width over the canvas, so it is
 * put away again after.
 *
 * @param page
 * @param label the row's text
 */
async function removeFromUngrouped(page: Page, label: string) {
  await ensureProjectsDrawerOpen(page)
  const row = page.locator('[data-testid^="ungrouped-model-"]').filter({hasText: label})
  const testId = await row.getAttribute('data-testid')
  await page.getByTestId(`ungrouped-menu-${(testId as string).replace('ungrouped-model-', '')}`).click()
  await page.getByTestId('ungrouped-remove').click()
  await expect(row, `${label}'s entry gone`).toHaveCount(0)
  // Full width only on a phone (ProjectsDrawer.spec.ts).
  if ((await page.getByTestId('ProjectsDrawer').boundingBox())?.width === page.viewportSize()?.width) {
    await page.getByTestId('projects-collapse-toggle').click()
  }
}


/**
 * Open the NavTree and expand it down to the row of a STEP occurrence.
 *
 * @param page
 * @param path the occurrence's NAUO ids, root to leaf
 * @return the occurrence's row
 */
async function treeRowAt(page: Page, path: number[]) {
  const panel = page.getByTestId('NavTreePanel')
  if (!await panel.isVisible()) {
    await page.getByTestId('control-button-navigation').click()
  }
  await expect(panel).toBeVisible()
  // From the root's own row, whose path is empty.
  for (let depth = 0; depth < path.length; depth++) {
    const row = panel.locator(`[data-occurrence-path="${path.slice(0, depth).join('/')}"]`)
    if (await row.getAttribute('data-is-expanded') === 'false') {
      await row.getByTestId('NavTreeNodeToggle').click()
    }
  }
  const row = panel.locator(`[data-occurrence-path="${path.join('/')}"]`)
  await expect(row).toHaveCount(1)
  return row
}


/**
 * Open box.ifc (A) cold through a link with its own camera, cut, selection,
 * hide and display (`#c:`, `#cp:`, `#sel:`, `#d:`), then the wall (B), and
 * wait for A to rest: A's session kept with that view, its GLB written.
 *
 * @param page
 * @return the link's pose, A's project id the link selected, and the
 *   element it hid
 */
async function openALinkedThenB(page: Page): Promise<{linkPose: number[], rootId: string, hiddenId: string}> {
  // Ids for the link, from a first visit: the project, and a pick.
  await page.goto(`${BOX_PATH}${REST_ON_LEAVE}`, {waitUntil: 'domcontentloaded'})
  await waitForModelSettled(page)
  const hiddenId = (await pickMiddle(page))[0]
  const rootId = await page.evaluate(() => String((window as any).store.getState().rootElement.expressID))
  expect(hiddenId, 'the hide names another element than the selection').not.toBe(rootId)

  const linkPose = [5, 6, 7]
  await page.goto(`${BOX_PATH}${REST_ON_LEAVE}#c:${linkPose.join(',')},0,0,0;cp:x=0;sel:e${rootId};d:wire=1,hide=e${hiddenId}`,
    {waitUntil: 'domcontentloaded'})
  await waitForModelSettled(page)
  await markDocument(page)
  await rememberShownModel(page, 'A')
  await expect.poll(() => modelView(page), {message: 'the link\'s selection and hide'})
    .toEqual(expect.objectContaining({anchors: [rootId], hidden: [hiddenId], sceneHidden: [hiddenId]}))
  await expect.poll(() => cutState(page), {message: 'the link\'s cut'}).toEqual({scene: ['x'], store: ['x'], isActive: true})
  expect(Object.values((await modelView(page)).overrides).map((override: any) => override.appearance.shading),
    'the link\'s display').toEqual(['wireframe'])
  await expect.poll(() => cameraPosition(page), {message: 'the link\'s camera'}).toEqual(linkPose)

  await openNext(page, 'A', WALL_LINK, WALL_PATH)
  await rememberShownModel(page, 'B')
  await waitForRest(page, 0)
  return {linkPose, rootId, hiddenId}
}


/**
 * Close the NavTree, which covers the scene on a phone.
 *
 * @param page
 */
async function closeTree(page: Page) {
  if (await page.getByTestId('NavTreePanel').isVisible()) {
    await page.getByTestId('control-button-navigation').click()
  }
  await expect(page.getByTestId('NavTreePanel')).not.toBeVisible()
}


/**
 * Which of a STEP model's leaf occurrences the scene draws, by occurrence
 * path: each leaf row's instances, resolved by its path on the model shown,
 * and read off the batches as drawn. By path, not instance id, so a model
 * loaded again is compared by what the user sees, whatever its batches
 * number.
 *
 * @param page
 * @return the leaves' '.'-joined paths, drawn and not, sorted
 */
function leafOccurrences(page: Page): Promise<{shown: string[], hidden: string[]}> {
  return page.evaluate(() => {
    const {viewer, rootElement} = (window as any).store.getState()
    const drawn = new Map()
    viewer.isolator.ifcModel.traverse((obj: any) => {
      if (obj.isBatchedMesh && obj.instanceOccurrenceIds) {
        for (let batchId = 0; batchId < obj.instanceOccurrenceIds.length; batchId++) {
          drawn.set(obj.instanceOccurrenceIds[batchId], obj.getVisibleAt(batchId))
        }
      }
    })
    const shown: string[] = []
    const hidden: string[] = []
    const visit = (node: any) => {
      const children = node.children ?? []
      if (children.length === 0 && Array.isArray(node.occurrencePath) && node.occurrencePath.length > 0) {
        const ids = viewer.getInstanceIdsForOccurrencePath(0, node.occurrencePath)
        if (ids.length > 0) {
          (ids.some((id: number) => drawn.get(id) === true) ? shown : hidden).push(node.occurrencePath.join('.'))
        }
      }
      children.forEach(visit)
    }
    visit(rootElement)
    return {shown: shown.sort(), hidden: hidden.sort()}
  })
}


/**
 * Back to the STEP model from the ProjectsDrawer's list, as a user returns.
 *
 * @param page
 * @param left the name the model shown now was remembered as
 */
async function backToStepFromDrawer(page: Page, left: string) {
  await ensureProjectsDrawerOpen(page)
  await page.locator('[data-testid^="ungrouped-model-"]').filter({hasText: STEP_NAME}).click()
  await waitForModelOtherThan(page, left)
  await waitForModelSettled(page)
}


describeMobileAndDesktop('open-t200 3b: background sessions under workspace', () => {
  test.beforeEach(async ({page, context}) => {
    test.setTimeout(FOUR_LOADS_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(context)
    await setupVirtualPathIntercept(page, BOX_PATH, 'box.ifc')
    await setupVirtualPathIntercept(page, WALL_PATH, '')
    await setupVirtualPathIntercept(page, GLB_PATH, '')
    await setupVirtualPathIntercept(page, STL_PATH, '')
    await setupVirtualPathIntercept(page, OBJ_PATH, '')
    await setupVirtualPathIntercept(page, STEP_PATH, '')
  })

  // Share#2451: comparing two models back and forth. The model left just
  // before is kept live, so each return shows it as it was, with no load and
  // no engine started; a third model lets the other one rest. Red with
  // `disableSwapKeep`: A rests once its GLB is written, and the first return
  // is a cache-hit run.
  test('the model left just before is kept for a swap back; a third model lets the other one rest',
    async ({page}) => {
      const workers = watchEngineWorkers(page)
      await page.goto(`${BOX_PATH}${WORKSPACE}`, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await markDocument(page)
      await rememberShownModel(page, 'A')
      await openNext(page, 'A', WALL_LINK, WALL_PATH)
      await rememberShownModel(page, 'B')

      // Both GLBs written: A's well before B's, past when A would rest.
      await expect.poll(() => glbArtifactCount(page), {message: 'A\'s and B\'s GLBs written', timeout: REST_TIMEOUT_MS})
        .toBe(2)
      expect((await sessions(page))[0], 'A kept live, its scene with it')
        .toEqual(expect.objectContaining({loadState: 'ready', hasScene: true}))

      const isShownAsItWas = (name: string) => page.evaluate((key) => {
        const w = window as any
        return w.store.getState().model === w.__shownModels[key].deref()
      }, name)
      const workersAtB = workers.length
      for (const [shown, link, path] of [['A', BOX_LINK, BOX_PATH], ['B', WALL_LINK, WALL_PATH], ['A', BOX_LINK, BOX_PATH]]) {
        await openNext(page, shown === 'A' ? 'B' : 'A', link, path)
        expect(await isShownAsItWas(shown), `${shown} shown again as it was, not loaded again`).toBe(true)
        expect(await isSameDocument(page), 'an in-app switch').toBe(true)
      }
      expect(workers.length, 'no engine started for any return').toBe(workersAtB)

      // A third model, opened from A: A, left just before it, is the one
      // kept now, and B lets its scene go: it rests, or on a phone, whose
      // scene count is 2, goes dormant first (decision 13).
      await openNext(page, 'A', GLB_LINK, GLB_PATH)
      await expect.poll(async () => {
        const row = (await sessions(page))[1]
        return row && {isLetGo: ['cached', 'dormant'].includes(row.loadState), hasScene: row.hasScene}
      }, {message: 'B let go', timeout: REST_TIMEOUT_MS}).toEqual({isLetGo: true, hasScene: false})
      expect((await sessions(page))[0], 'A kept for a swap back')
        .toEqual(expect.objectContaining({loadState: 'ready', hasScene: true}))
    })

  test('a model left rests once cached; a return is a cache-hit run of it with its selection, `#sel:`, hides, display and camera',
    async ({page}) => {
      const workers = watchEngineWorkers(page)
      await page.goto(`${BOX_PATH}${REST_ON_LEAVE}`, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await markDocument(page)
      await rememberShownModel(page, 'A')

      // In A: a pick, a hide of it (the canvas takes the shortcut keys,
      // app/shortcutKeys.js), and a display override.
      const picked = await pickMiddle(page)
      await page.locator('#viewer-container canvas').first().focus()
      await page.keyboard.press('KeyH')
      await expect.poll(async () => (await modelView(page)).hidden, {message: 'A\'s pick is hidden'}).toEqual(picked)
      await page.evaluate(() => (window as any).store.getState().setDisplayOverride({kind: 'model'}, {shading: 'wireframe'}))
      // The `#d:` term (Residency/LiveDisplayLink.jsx), live since the hide.
      await expect.poll(() => displayTerm(page), {message: 'A\'s #d: term'}).toContain('wire=1')
      const inA = await modelView(page)
      const displayInA = await displayTerm(page)
      const cameraInA = await cameraPosition(page)

      // B: nothing of A's shows. A, once its GLB is written, rests: its
      // engine worker closed, its scene freed.
      await openNext(page, 'A', WALL_LINK, WALL_PATH)
      await rememberShownModel(page, 'B')
      const atB = await modelView(page)
      expect({hidden: atB.hidden, overrides: atB.overrides, sceneHidden: atB.sceneHidden}, 'B starts with nothing of A\'s')
        .toEqual({hidden: [], overrides: {}, sceneHidden: []})
      await waitForRest(page, 0)
      await expect.poll(() => workers[0].closed, {message: 'A\'s engine worker closed'}).toBe(true)
      await pickMiddle(page)
      const workersAtB = workers.length

      // Back to A: a run of the same session from its artifact (no engine
      // started), with A's state put back on the model it brings up.
      await openNext(page, 'B', BOX_LINK, BOX_PATH)
      expect(await isSameDocument(page), 'an in-app switch').toBe(true)
      expect(workers.length, 'a cache hit: no engine started for the return').toBe(workersAtB)
      await expect.poll(() => modelView(page), {message: 'A\'s selection, hides and display, in the state and the scene'})
        .toEqual(inA)
      await expect.poll(() => new URL(page.url()).hash, {message: 'A\'s #sel: term'})
        .toContain(`sel:${inA.anchors.map((id: string) => `e${id}`).join(',')}`)
      await expect.poll(() => displayTerm(page), {message: 'A\'s #d: term'}).toBe(displayInA)
      expect(await cameraPosition(page), 'the camera A was left with').toEqual(cameraInA)
    })

  // Codex on #2448, round 2: a return from rest put the state's hides back
  // but not the isolation the leave kept (`viewState.visibility`), which only
  // a filled root's attach restored, so a model left isolated came back whole.
  test('a model left isolated rests, and a return from rest shows it isolated, its selection kept', async ({page}) => {
    await page.goto(`${BOX_PATH}${REST_ON_LEAVE}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await markDocument(page)
    await rememberShownModel(page, 'A')
    const isolation = () => page.evaluate(() => {
      const isolator = (window as any).store.getState().viewer.isolator
      return {isOn: isolator.tempIsolationModeOn === true, ids: [...(isolator.isolatedIds ?? [])].map(String).sort()}
    })
    // The user's own isolate: a pick, then I (app/shortcutKeys.js).
    const picked = await pickMiddle(page)
    await page.locator('#viewer-container canvas').first().focus()
    await page.keyboard.press('KeyI')
    await expect.poll(isolation, {message: 'A isolated to its pick'}).toEqual({isOn: true, ids: [...picked].sort()})

    await openNext(page, 'A', WALL_LINK, WALL_PATH)
    await rememberShownModel(page, 'B')
    expect((await isolation()).isOn, 'B whole').toBe(false)
    await waitForRest(page, 0)

    await openNext(page, 'B', BOX_LINK, BOX_PATH)
    expect(await isSameDocument(page), 'an in-app switch').toBe(true)
    await expect.poll(isolation, {message: 'A isolated as it was left'}).toEqual({isOn: true, ids: [...picked].sort()})
    expect((await modelView(page)).anchors, 'its selection kept').toEqual(picked)
  })

  test('a return through an entry with its own `#c:`, `#sel:` and `#d:` shows them over the kept state', async ({page}) => {
    await page.goto(`${BOX_PATH}${REST_ON_LEAVE}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await markDocument(page)
    await rememberShownModel(page, 'A')

    // A's kept state: a pick, nothing hidden, and wireframe.
    const picked = await pickMiddle(page)
    await page.evaluate(() => (window as any).store.getState().setDisplayOverride({kind: 'model'}, {shading: 'wireframe'}))
    const rootId = await page.evaluate(() => String((window as any).store.getState().rootElement.expressID))
    expect(picked, 'the link names another selection than the kept one').not.toEqual([rootId])

    await openNext(page, 'A', WALL_LINK, WALL_PATH)
    await rememberShownModel(page, 'B')
    await waitForRest(page, 0)
    const linkPose = [5, 6, 7]
    await backTo(page, `${BOX_PATH}${REST_ON_LEAVE}#c:${linkPose.join(',')},0,0,0;sel:e${rootId};d:wire=0,hide=e${picked[0]}`)
    await waitForModelOtherThan(page, 'B')

    expect(await isSameDocument(page), 'an in-app switch').toBe(true)
    await expect.poll(() => modelView(page), {message: 'the link\'s selection and hides, not the kept ones'})
      .toEqual(expect.objectContaining({anchors: [rootId], hidden: [picked[0]], sceneHidden: [picked[0]]}))
    expect(Object.values((await modelView(page)).overrides).map((override: any) => override.appearance.shading),
      'the link\'s display').toEqual(['shaded'])
    await expect.poll(() => cameraPosition(page), {message: 'the link\'s camera, not the pose A was left at'})
      .toEqual(linkPose)
  })

  // The five tests below came with #2445 (3b-i), where a model left was
  // kept ready and a return showed it again. Since 3b-ii a model left rests
  // once its GLB is written, so each waits for A's rest and its return is a
  // cache-hit run of A's session: the same view-terms step
  // (CadView#applyViewTerms), reached by a load. A return that shows a model
  // again as it was is held by the mesh-model test further down.
  // Codex on #2445, round 4: the session host binds a kept session's state
  // already ready, synchronously, while B's live `#d:` term is still
  // subscribed (Residency/LiveDisplayLink.jsx). It wrote A's kept display
  // over the entry's own `#d:` before the Display menu read it (the restore
  // step's applyDisplayTerms since #2613), so A came
  // back in wireframe under a link that said shaded.
  test('a return through an entry with its own `#d:` shows it while B\'s display term is live', async ({page}) => {
    await page.goto(`${BOX_PATH}${REST_ON_LEAVE}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await markDocument(page)
    await rememberShownModel(page, 'A')
    // A's kept display: wireframe, by the page, so A's own term stays off.
    await page.evaluate(() => (window as any).store.getState().setDisplayOverride({kind: 'model'}, {shading: 'wireframe'}))

    await openNext(page, 'A', WALL_LINK, WALL_PATH)
    await rememberShownModel(page, 'B')
    // B's term live: the user's own hide (app/shortcutKeys.js).
    const pickedInB = await pickMiddle(page)
    await page.locator('#viewer-container canvas').first().focus()
    await page.keyboard.press('KeyH')
    await expect.poll(() => displayTerm(page), {message: 'B\'s #d: term, live'}).toContain(`hide=e${pickedInB[0]}`)

    await waitForRest(page, 0)
    await page.evaluate(({path}) => {
      const at = `${location.pathname}${location.search}${location.hash}`
      const idx = window.history.state?.idx ?? 0
      window.history.pushState({usr: null, key: 'link-a', idx: idx + 1}, '', `${path}#d:wire=0`)
      window.history.pushState({usr: null, key: 'back-at-b', idx: idx + 2}, '', at)
      window.history.back()
    }, {path: `${BOX_PATH}${REST_ON_LEAVE}`})
    await waitForModelOtherThan(page, 'B')
    await waitForModelSettled(page)

    expect(await isSameDocument(page), 'an in-app switch').toBe(true)
    expect(Object.values((await modelView(page)).overrides).map((override: any) => override.appearance.shading),
      'the link\'s display, not the kept one').toEqual(['shaded'])
    expect(await displayTerm(page), 'the link\'s #d: term, as it came').toBe('d:wire=0')
  })

  // Codex on #2445, round 5: a search in B, then A's route with no query.
  // The URL becomes A's one commit before A's session is bound (Share sets
  // the model path after CadView's effects), so the `[searchParams]` effect
  // took the query's going for the user clearing it within B, and cleared
  // the selection B was being left with, in B's session: B came back with
  // none (store/modelSwitch.js, "Effects across a model switch").
  test('a search in B, then A by a URL with no `?q=`: each comes back with the selection it was left with', async ({page}) => {
    await page.goto(`${BOX_PATH}${REST_ON_LEAVE}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await markDocument(page)
    await rememberShownModel(page, 'A')
    const picked = await pickMiddle(page)

    await openNext(page, 'A', WALL_LINK, WALL_PATH)
    await rememberShownModel(page, 'B')
    const goBackTo = (url: string) => page.evaluate((target) => {
      const at = `${location.pathname}${location.search}${location.hash}`
      const idx = window.history.state?.idx ?? 0
      window.history.pushState({usr: null, key: `to-${idx + 1}`, idx: idx + 1}, '', target)
      window.history.pushState({usr: null, key: `at-${idx + 2}`, idx: idx + 2}, '', at)
      window.history.back()
    }, url)
    // A search in B, as the search bar makes one: B's own root matches.
    const rootInB = await page.evaluate(() => String((window as any).store.getState().rootElement.expressID))
    await goBackTo(`${WALL_PATH}${REST_ON_LEAVE}&q=${rootInB}`)
    await expect.poll(() => modelView(page).then((view) => view.anchors), {message: 'B\'s search selected'})
      .toEqual([rootInB])
    await expect.poll(() => modelView(page).then((view) => view.sceneSelected.length), {message: 'and painted'})
      .toBeGreaterThan(0)
    const inB = await modelView(page)

    await waitForRest(page, 0)
    await goBackTo(`${BOX_PATH}${REST_ON_LEAVE}`)
    await waitForModelOtherThan(page, 'B')
    await waitForModelSettled(page)
    expect(await isSameDocument(page), 'an in-app switch').toBe(true)
    await expect.poll(() => modelView(page).then((view) => view.anchors), {message: 'the selection A was left with'})
      .toEqual(picked)

    // B again, from the search bar: no query in its URL either.
    await waitForRest(page, 1)
    await openNext(page, 'A', WALL_LINK, WALL_PATH)
    expect(await isSameDocument(page), 'an in-app switch').toBe(true)
    await expect.poll(() => modelView(page).then((view) => ({anchors: view.anchors, sceneSelected: view.sceneSelected})),
      {message: 'the selection B was left with, its search\'s, in the state and the scene'})
      .toEqual({anchors: [rootInB], sceneSelected: inB.sceneSelected})
  })

  // #2453: an open built from a bare model path carried the whole page query
  // forward, the model shown's `?q=` with it, so B opened from the drawer
  // with A's search applied to its own index (routes/pageQuery.ts). A search
  // is a view term of its model: B gets its kept selection, A gets its search
  // back from its own entry, and a link that names its own `?q=` still
  // applies it.
  test('a search in A, then B from the drawer: B opens without it, A has it back, a link\'s own `?q=` applies',
    async ({page}) => {
      await page.goto(`${BOX_PATH}${REST_ON_LEAVE}`, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await markDocument(page)
      await rememberShownModel(page, 'A')
      // A type both models have, which each one's own index answers.
      const typesWithMatches = (): Promise<string[]> => page.evaluate(() => {
        const s = (window as any).store.getState()
        return s.elementTypesMap.map((t: any) => t.name).filter((name: string) => s.searchIndex.search(name).length > 0)
      })
      const matches = (term: string) => page.evaluate((query) =>
        (window as any).store.getState().searchIndex.search(query).map(String).sort(), term)
      const typesInA = await typesWithMatches()

      await openNext(page, 'A', WALL_LINK, WALL_PATH)
      await rememberShownModel(page, 'B')
      const typesInB = await typesWithMatches()
      const term = typesInA.find((name) => typesInB.includes(name))
      expect(term, 'a type both models have').toBeDefined()
      const inB = await matches(term as string)
      expect(await modelView(page).then((view) => view.anchors), 'B is left with no selection').toEqual([])

      // Each return below is to a model at rest, a cache-hit run of its
      // session (3b-ii), so each is remembered again once shown.
      await waitForRest(page, 0)
      await openNext(page, 'B', BOX_LINK, BOX_PATH)
      expect(await isSameDocument(page), 'in-app').toBe(true)
      await rememberShownModel(page, 'A')
      const inA = await matches(term as string)

      // A search in A, as the user makes one.
      await page.getByTestId('control-button-search').or(page.getByTestId('topbar-search-open')).first().click()
      const searchInput = page.getByPlaceholder(SEARCH_BAR_PLACEHOLDER_TEXT)
      await searchInput.fill(term as string)
      await searchInput.press('Enter')
      await expect(page).toHaveURL(new RegExp(`[?&]q=${term}`))
      await expect.poll(() => modelView(page).then((view) => [...view.anchors].sort()), {message: 'A\'s search selected'})
        .toEqual(inA)

      // B from the drawer.
      await waitForRest(page, 1)
      await ensureProjectsDrawerOpen(page)
      await page.locator('[data-testid^="ungrouped-model-"]').filter({hasText: 'cut-plane-pick'}).click()
      await waitForModelOtherThan(page, 'A')
      await waitForModelSettled(page)
      await rememberShownModel(page, 'B')
      expect(await isSameDocument(page), 'in-app').toBe(true)
      const atB = new URL(page.url())
      expect(atB.searchParams.get('q'), 'B\'s URL carries no search').toBeNull()
      expect(atB.searchParams.get('feature'), 'but keeps the page\'s flags')
        .toBe(new URLSearchParams(REST_ON_LEAVE).get('feature'))
      // Settled, and no search applied over B's kept (empty) selection.
      await expect.poll(() => modelView(page).then((view) => ({anchors: view.anchors, sceneSelected: view.sceneSelected})),
        {message: 'the selection B was left with: none'})
        .toEqual({anchors: [], sceneSelected: []})

      // Back to A: its own entry has its search.
      await page.goBack()
      await waitForModelOtherThan(page, 'B')
      await waitForModelSettled(page)
      await rememberShownModel(page, 'A')
      expect(new URL(page.url()).searchParams.get('q'), 'A\'s entry').toBe(term)
      await expect.poll(() => modelView(page).then((view) => [...view.anchors].sort()), {message: 'A\'s search, back'})
        .toEqual(inA)

      // B again, by a link that names its own search: the link's term applies.
      await page.evaluate((target) => {
        const at = `${location.pathname}${location.search}${location.hash}`
        const idx = window.history.state?.idx ?? 0
        window.history.pushState({usr: null, key: 'link-b', idx: idx + 1}, '', target)
        window.history.pushState({usr: null, key: 'back-at-a', idx: idx + 2}, '', at)
        window.history.back()
      }, `${WALL_PATH}${REST_ON_LEAVE}&q=${term}`)
      await waitForModelOtherThan(page, 'A')
      await waitForModelSettled(page)
      await expect.poll(() => modelView(page).then((view) => [...view.anchors].sort()),
        {message: 'the link\'s search, from B\'s index'})
        .toEqual(inB)
    })

  // Codex on #2445, round 6: the URL becomes B's link a commit before A is
  // left, and CameraControl applied the link's `#c:` to the page's camera
  // then, with A still attached. A's leave kept that pose as A's, so A came
  // back at B's link pose (store/modelSwitch.js, "Effects across a model
  // switch"; the link's pose is now applied as B's root is bound).
  test('leaving A through a link to B with its own `#c:`: B at the link\'s pose, and A back at its own', async ({page}) => {
    const pose = () => page.evaluate(() => {
      const controls = (window as any).store.getState().viewer.context.getCameraControls()
      return controls.getPosition().toArray().map((v: number) => Math.round(v * 100) / 100)
    })
    await page.goto(`${BOX_PATH}${REST_ON_LEAVE}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await markDocument(page)
    await rememberShownModel(page, 'A')
    const poseInA = await pose()

    const linkPose = [5, 6, 7]
    expect(poseInA, 'the link names another pose than A\'s').not.toEqual(linkPose)
    await page.evaluate(({path, at}) => {
      const here = `${location.pathname}${location.search}${location.hash}`
      const idx = window.history.state?.idx ?? 0
      window.history.pushState({usr: null, key: 'link-b', idx: idx + 1}, '', `${path}#c:${at.join(',')},0,0,0`)
      window.history.pushState({usr: null, key: 'back-at-a', idx: idx + 2}, '', here)
      window.history.back()
    }, {path: `${WALL_PATH}${REST_ON_LEAVE}`, at: linkPose})
    await waitForModelOtherThan(page, 'A')
    await waitForModelSettled(page)
    await rememberShownModel(page, 'B')
    await expect.poll(pose, {message: 'B at the link\'s pose'}).toEqual(linkPose)

    await waitForRest(page, 0)
    // A again, from the search bar: no `#c:`, so the pose it was left at.
    await openNext(page, 'B', BOX_LINK, BOX_PATH)
    expect(await isSameDocument(page), 'an in-app switch').toBe(true)
    await expect.poll(pose, {message: 'A at the pose it was left at, not B\'s link pose'}).toEqual(poseInA)
  })

  // Codex on #2445, round 3: a return put A's kept planes back in the
  // clipper only, so A showed cut while the Section menu showed no cut, and
  // a click on that axis added a second plane. Before that, the switch's
  // reset took the planes off the scene before the leave's detach kept them,
  // so A came back uncut.
  test('a return with no `#cp:` shows the cut A was left with, in the scene and the Section menu', async ({page}) => {
    await page.goto(`${BOX_PATH}${REST_ON_LEAVE}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await markDocument(page)
    await rememberShownModel(page, 'A')
    await openSectionMenu(page)
    await page.getByTestId('menu-item-plan').click()
    await expect(page.getByTestId('menu-cut-plane')).toBeHidden()
    await expect.poll(() => cutState(page), {message: 'A cut on y'})
      .toEqual({scene: ['y'], store: ['y'], isActive: true})

    await openNext(page, 'A', WALL_LINK, WALL_PATH)
    await rememberShownModel(page, 'B')
    expect(await cutState(page), 'B uncut').toEqual({scene: [], store: [], isActive: false})

    await waitForRest(page, 0)
    await openNext(page, 'B', BOX_LINK, BOX_PATH)
    expect(new URL(page.url()).hash, 'the return names no planes').not.toContain('cp:')
    expect(await isSameDocument(page), 'an in-app switch').toBe(true)
    await expect.poll(() => cutState(page), {message: 'A\'s cut, in the scene and the store'})
      .toEqual({scene: ['y'], store: ['y'], isActive: true})
    await openSectionMenu(page)
    await expect(page.getByTestId('menu-item-plan'), 'the menu shows it').toHaveAttribute('aria-checked', 'true')
    // The user's own action: Plan again takes the cut off, rather than adding
    // a second plane over the one the menu did not know of.
    await page.getByTestId('menu-item-plan').click()
    await expect.poll(() => cutState(page), {message: 'Plan toggles A\'s cut off'})
      .toEqual({scene: [], store: [], isActive: false})
  })

  // Codex on #2445, round 3: the [searchParams] effect ran the query against
  // B's index, before the resume rebuilt A's, and the resume never ran it
  // again. With it, the round-2 rule for `#cp:`: the link's planes over the
  // kept ones.
  test('a return through an entry with its own `?q=` and `#cp:` shows them over the kept selection and cut',
    async ({page}) => {
      await page.goto(`${BOX_PATH}${REST_ON_LEAVE}`, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await markDocument(page)
      await rememberShownModel(page, 'A')

      // A's kept state: a pick, and a cut on y.
      const picked = await pickMiddle(page)
      await openSectionMenu(page)
      await page.getByTestId('menu-item-plan').click()
      await expect.poll(() => cutState(page)).toEqual({scene: ['y'], store: ['y'], isActive: true})
      // The query: the project by its id, which A's own index answers with a
      // selection other than the kept one.
      const rootId = await page.evaluate(() => String((window as any).store.getState().rootElement.expressID))
      const expected = await page.evaluate((term) =>
        (window as any).store.getState().searchIndex.search(term).map(String), rootId)
      expect(expected, 'the query names A\'s project').toEqual([rootId])
      expect(picked, 'the query selects other than the kept pick').not.toEqual(expected)

      await openNext(page, 'A', WALL_LINK, WALL_PATH)
      await rememberShownModel(page, 'B')
      await waitForRest(page, 0)
      await page.evaluate(({path, term}) => {
        const at = `${location.pathname}${location.search}${location.hash}`
        const idx = window.history.state?.idx ?? 0
        window.history.pushState({usr: null, key: 'link-a', idx: idx + 1}, '', `${path}&q=${term}#cp:x=0`)
        window.history.pushState({usr: null, key: 'back-at-b', idx: idx + 2}, '', at)
        window.history.back()
      }, {path: `${BOX_PATH}${REST_ON_LEAVE}`, term: rootId})
      await waitForModelOtherThan(page, 'B')
      await waitForModelSettled(page)

      expect(await isSameDocument(page), 'an in-app switch').toBe(true)
      await expect.poll(() => modelView(page), {message: 'the query\'s selection, from A\'s index'})
        .toEqual(expect.objectContaining({anchors: expected, elements: expected}))
      await expect.poll(() => cutState(page), {message: 'the link\'s cut, not the kept one'})
        .toEqual({scene: ['x'], store: ['x'], isActive: true})
    })

  test('a mesh model, which writes no artifact, is kept ready: a return shows it again without a load, with its camera and range',
    async ({page}) => {
      await page.goto(`${GLB_PATH}${WORKSPACE}`, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await markDocument(page)
      await rememberShownModel(page, 'A')
      const cameraInA = await cameraPosition(page)
      const limitsInA = await cameraLimits(page)

      await openNext(page, 'A', WALL_LINK, WALL_PATH)
      await rememberShownModel(page, 'B')
      const limitsInB = await cameraLimits(page)
      expect((await sessions(page))[0], 'A kept ready, its scene with it')
        .toEqual(expect.objectContaining({loadState: 'ready', hasScene: true}))

      const isAShownAsItWas = () => page.evaluate(() => {
        const w = window as any
        return w.store.getState().model === w.__shownModels.A.deref()
      })
      await openNext(page, 'B', GLB_LINK, GLB_PATH)
      expect(await isAShownAsItWas(), 'A shown again as it was, not loaded again').toBe(true)
      expect(await cameraPosition(page), 'the camera A was left with').toEqual(cameraInA)
      // A resume runs no placement, so nothing refits the range: it comes
      // back with the pose, not left at B's fit (owner's preview test of
      // #2448, a large sample after a small one came back zoomed far in).
      expect(limitsInB, 'B\'s fit sized another range').not.toEqual(limitsInA)
      expect(await cameraLimits(page), 'the dolly range and clip planes A was left with').toEqual(limitsInA)

      // And through an entry with a `#c:` of its own: the link's camera.
      await openNext(page, 'A', WALL_LINK, WALL_PATH)
      const linkPose = [3, 4, 5]
      await backTo(page, `${GLB_PATH}${WORKSPACE}#c:${linkPose.join(',')},0,0,0`)
      await expect.poll(isAShownAsItWas, {message: 'A shown again, not loaded again'}).toBe(true)
      expect(await isSameDocument(page), 'an in-app switch').toBe(true)
      await expect.poll(() => cameraPosition(page), {message: 'the link\'s camera'}).toEqual(linkPose)
    })

  test('a model left mid-load finishes in the background and rests, without holding the next model\'s load',
    async ({page}) => {
      const workers = watchEngineWorkers(page)
      // The page's second load, box.ifc's, held at its index.
      await holdLoadAtIndex(page, 2)
      await page.goto(`${HOME_PATH}${REST_ON_LEAVE}`, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await markDocument(page)
      await rememberShownModel(page, 'home')
      const boxWorker = workers.length
      await openFromSearchBar(page, BOX_LINK, BOX_PATH)
      await waitForHeldLoad(page)

      // Left while held: the wall loads and is shown while box.ifc waits.
      await openNext(page, 'home', WALL_LINK, WALL_PATH)
      await rememberShownModel(page, 'wall')
      const boxRow = async () => (await sessions(page)).find((row) => row.path.includes('box.ifc'))
      expect((await boxRow())?.loadState, 'box.ifc kept, still loading').toBe('loading')
      const boxWorkers = workers.length

      // Let it go: it finishes its load and GLB write in the background, then
      // rests, its engine worker closed.
      await page.evaluate(() => (window as any).__bldrsTestReleaseHeldPump())
      await expect.poll(async () => (await boxRow())?.loadState, {timeout: REST_TIMEOUT_MS}).toBe('cached')
      await expect.poll(() => workers[boxWorker]?.closed, {message: 'box.ifc\'s engine worker closed'}).toBe(true)
      expect(await page.evaluate(() => (window as any).store.getState().isModelReady), 'the wall stayed shown').toBe(true)

      // The return is a cache hit of its artifact: no engine started.
      await openNext(page, 'wall', BOX_LINK, BOX_PATH)
      expect(workers.length, 'no engine started for the return').toBe(boxWorkers)
      expect(await isSameDocument(page)).toBe(true)
    })

  // Owner's preview test of #2448 (a PSB-class 860 MB IFC left mid-load, then
  // a STEP): back on it, the model was cropped and off-centre. The leave had
  // kept the pose of a load not yet framed, which the return put back and
  // left (the kept camera skips the fit). Held at its index here, box.ifc has
  // streamed nothing when it is left, so its camera is still at home.
  test('a model left before its framing is framed on return, not put back where its load had the camera', async ({page}) => {
    await holdLoadAtIndex(page, 2)
    await page.goto(`${HOME_PATH}${REST_ON_LEAVE}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await markDocument(page)
    await rememberShownModel(page, 'home')
    await openFromSearchBar(page, BOX_LINK, BOX_PATH)
    await waitForHeldLoad(page)
    await openNext(page, 'home', WALL_LINK, WALL_PATH)
    await rememberShownModel(page, 'wall')
    await page.evaluate(() => (window as any).__bldrsTestReleaseHeldPump())
    await waitForRest(page, 1)

    await openNext(page, 'wall', BOX_LINK, BOX_PATH)
    expect(await isSameDocument(page), 'an in-app switch').toBe(true)
    expect(await refitMove(page), 'framed: a fit of the model leaves the camera where it is').toBeLessThan(0.01)
  })

  // The view code of a run whose load has resolved waits for a return
  // (LoadJob#whenShown) rather than unwinding: the return goes on from there,
  // with the run's engine, while its GLB write is still to come.
  test('a return to a model loaded in the background, its GLB write still to come, goes on with its run',
    async ({page}) => {
      const workers = watchEngineWorkers(page)
      // box.ifc is the page's second load, and its third write: the wall's
      // goes first, while box.ifc is held.
      await holdLoadAtIndex(page, 2)
      await holdCacheWrite(page, 3)
      await page.goto(`${HOME_PATH}${WORKSPACE}`, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await markDocument(page)
      await rememberShownModel(page, 'home')
      await openFromSearchBar(page, BOX_LINK, BOX_PATH)
      await waitForHeldLoad(page)
      await openNext(page, 'home', WALL_LINK, WALL_PATH)
      await rememberShownModel(page, 'wall')
      const boxRow = async () => (await sessions(page)).find((row) => row.path.includes('box.ifc'))
      const heldId = (await boxRow())?.id

      // Let the load go: it resolves in the background, then waits with its
      // write held (the drawer's "caching").
      await page.evaluate(() => (window as any).__bldrsTestReleaseHeldPump())
      await expect.poll(async () => (await boxRow())?.stage, {message: 'box.ifc loaded, its write to come'})
        .toBe('caching')
      await page.waitForFunction(() => typeof (window as any).__bldrsTestReleaseCacheWrite === 'function')
      const workersAtWall = workers.length

      // Shown and ready with its write still held (waitForModelOtherThan would
      // wait for the write).
      await openFromSearchBar(page, BOX_LINK, BOX_PATH)
      await expect.poll(() => page.evaluate(() => {
        const w = window as any
        const {model, isModelReady} = w.store.getState()
        return Boolean(model) && isModelReady === true && model !== w.__shownModels.wall.deref()
      }), {message: 'box.ifc shown again'}).toBe(true)
      expect(await isSameDocument(page)).toBe(true)
      expect(workers.length, 'the run\'s engine, not a new load\'s').toBe(workersAtWall)
      const shown = (await sessions(page)).find((row) => row.isActive)
      expect({id: shown?.id, loadState: shown?.loadState}, 'the same session, its run ended on screen')
        .toEqual({id: heldId, loadState: 'ready'})

      // Its write runs once let go, and the model, on screen, does not rest.
      await page.evaluate(() => (window as any).__bldrsTestReleaseCacheWrite())
      await expect.poll(async () => (await boxRow())?.stage, {message: 'written, still shown'}).toBe('ready')
    })

  test('a return to a model still loading in the background joins its load, which ends on screen', async ({page}) => {
    const workers = watchEngineWorkers(page)
    await holdLoadAtIndex(page, 2)
    await page.goto(`${HOME_PATH}${WORKSPACE}`, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await markDocument(page)
    await rememberShownModel(page, 'home')
    await openFromSearchBar(page, BOX_LINK, BOX_PATH)
    await waitForHeldLoad(page)
    const boxSession = async () => (await sessions(page)).find((row) => row.path.includes('box.ifc'))
    const heldId = (await page.evaluate(() => (window as any).__bldrsModelSessions()))
      .find((row: any) => row.path.includes('box.ifc')).id

    await openNext(page, 'home', WALL_LINK, WALL_PATH)
    await rememberShownModel(page, 'wall')
    expect((await boxSession())?.loadState).toBe('loading')
    const workersAtWall = workers.length

    // Back while it is still held, then let it go: the same session and run,
    // finishing on screen.
    await openFromSearchBar(page, BOX_LINK, BOX_PATH)
    await page.evaluate(() => (window as any).__bldrsTestReleaseHeldPump())
    await waitForModelOtherThan(page, 'wall')
    expect(await isSameDocument(page)).toBe(true)
    expect(workers.length, 'the held load\'s engine, not a new one').toBe(workersAtWall)
    const shown = (await page.evaluate(() => (window as any).__bldrsModelSessions())).find((row: any) => row.isActive)
    expect(shown.id, 'the same session').toBe(heldId)
    expect(shown.loadState).toBe('ready')
  })

  // Slice 4 (layering.md §7 "4"): over the scene count a session goes
  // dormant, its scene and engine dropped and its state kept, where 3b closed
  // it. A has to be over the count before it rests (3b-ii), so B is held at
  // its index: while the model on screen is not up, a rest waits
  // (ModelSession#scheduleRest_), and C's open finds three scenes.
  test('over the scene count a model goes dormant, its model collected; a return is a cache hit with its selection',
    async ({page}) => {
      const workers = watchEngineWorkers(page)
      // The page's second load, the wall's, held at its index.
      await holdLoadAtIndex(page, 2)
      await page.goto(`${BOX_PATH}${WORKSPACE}`, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await markDocument(page)
      await page.evaluate(() => (window as any).__bldrsEngineHost.setLimits({maxScenes: 2, maxLiveOwners: 2}))
      const row = async (part: string) => (await sessions(page)).find((r) => r.path.includes(part))
      // A's GLB written, so its return can be a cache hit.
      await expect.poll(async () => (await row('box.ifc'))?.stage, {message: 'A\'s artifact written'}).toBe('ready')
      const picked = await pickMiddle(page)
      const inA = await modelView(page)
      await rememberShownModel(page, 'A')
      await rememberModelWeakly(page, 'A')

      // B, held mid-load, then C: three scenes for two, and A, the one that
      // loses least, goes dormant.
      await openFromSearchBar(page, WALL_LINK, WALL_PATH)
      await waitForHeldLoad(page)
      await openNext(page, 'A', GLB_LINK, GLB_PATH)
      await rememberShownModel(page, 'C')
      // What the count counts: a scene, or a run building one (B's, held
      // before its first geometry).
      const withScene = async () => (await sessions(page))
        .filter((r) => r.hasScene || r.loadState === 'loading').length
      expect(await withScene(), 'two scenes, B\'s and C\'s').toBe(2)
      expect(await row('box.ifc'), 'A dormant, not closed')
        .toEqual(expect.objectContaining({loadState: 'dormant', hasScene: false, leases: 0}))
      expect((await sessions(page)).length, 'A kept in the list').toBe(3)
      await expect.poll(() => workers[0].closed, {message: 'A\'s engine worker closed'}).toBe(true)
      // What tells dormant from evicted: an evicted model keeps its scene.
      expect(await modelsStillReachableAfterGc(page), 'A\'s model must be garbage-collected').toEqual([])
      const workersAtC = workers.length

      // Back to A: a cache-hit run of the same session, its selection and
      // `#sel:` put back, and C, the one that loses least now (B is
      // loading), dormant for it.
      await openNext(page, 'C', BOX_LINK, BOX_PATH)
      expect(await isSameDocument(page), 'an in-app switch').toBe(true)
      expect(workers.length, 'a cache hit: no engine started for the return').toBe(workersAtC)
      await expect.poll(async () => (await modelView(page)).anchors, {message: 'A\'s selection'}).toEqual(picked)
      await expect.poll(async () => (await modelView(page)).sceneSelected, {message: 'A\'s selection, in the scene'})
        .toEqual(inA.sceneSelected)
      await expect.poll(() => new URL(page.url()).hash, {message: 'A\'s #sel: term'})
        .toContain(`sel:${picked.map((id: string) => `e${id}`).join(',')}`)
      expect(await row('box.ifc'), 'A shown again').toEqual(expect.objectContaining({loadState: 'ready', isActive: true}))
      expect(await withScene(), 'two scenes again').toBe(2)
      expect((await row('NamedScene.glb'))?.loadState, 'C dormant for A').toBe('dormant')
      expect((await row('cut-plane-pick.ifc'))?.loadState, 'B still loading').toBe('loading')
    })

  // Slice 4: an engine evicted from a background session takes only what the
  // engine answers; the scene stays (layering.md §7 "4", #2328). A's GLB
  // write is held so it cannot rest first, and one engine is the cap, so B's
  // load evicts A's.
  test('an evicted model keeps its scene: a return shows it without a load, and a property read rehydrates its engine',
    async ({page}) => {
      const workers = watchEngineWorkers(page)
      await holdCacheWrite(page, 1)
      await page.goto(`${BOX_PATH}${WORKSPACE}`, {waitUntil: 'domcontentloaded'})
      await page.waitForFunction(() => (window as any).store?.getState?.()?.isModelReady === true)
      await markDocument(page)
      await page.evaluate(() => (window as any).__bldrsEngineHost.setLimits({maxScenes: 3, maxLiveOwners: 1}))
      const picked = await pickMiddle(page)
      await rememberShownModel(page, 'A')
      const row = async (part: string) => (await sessions(page)).find((r) => r.path.includes(part))

      await openNext(page, 'A', WALL_LINK, WALL_PATH)
      await expect.poll(async () => {
        const a = await row('box.ifc')
        return a && {stage: a.stage, hasScene: a.hasScene, leases: a.leases}
      }, {message: 'A evicted, its scene kept'}).toEqual({stage: 'evicted', hasScene: true, leases: 0})
      await expect.poll(() => workers[0].closed, {message: 'A\'s engine worker closed'}).toBe(true)
      const workersAtB = workers.length

      // Back to A: the model left, shown again, its selection with it.
      await openFromSearchBar(page, BOX_LINK, BOX_PATH)
      await expect.poll(() => page.evaluate(() => {
        const w = window as any
        const {model, isModelReady} = w.store.getState()
        return isModelReady === true && model === w.__shownModels.A.deref()
      }), {message: 'A shown again as it was, not loaded again'}).toBe(true)
      expect(await isSameDocument(page), 'an in-app switch').toBe(true)
      expect((await modelView(page)).anchors, 'A\'s selection').toEqual(picked)

      // The first engine read (the kept selection's properties) rehydrates
      // one engine, which every read after it shares.
      await expect.poll(() => workers.length, {message: 'one engine started, for the rehydrate'}).toBe(workersAtB + 1)
      const read = await page.evaluate(async (id) => {
        const model = (window as any).store.getState().model
        const props = await model.engine.properties(Number(id))
        return {isRehydrating: model.engine.isRehydrating === true, expressID: props?.expressID}
      }, picked[0])
      expect(read, 'answered through the rehydrating read model').toEqual({isRehydrating: true, expressID: Number(picked[0])})
      expect(workers.length, 'no second engine for a second read').toBe(workersAtB + 1)
      expect(await row('box.ifc'), 'A ready with its engine again')
        .toEqual(expect.objectContaining({loadState: 'ready', stage: expect.not.stringMatching(/evicted/), leases: 1}))
    })

  // The kill switch (`disableSessionEviction`, slice 4's prod rollback)
  // puts 3b's close back as the scene count's step.
  test('with disableSessionEviction the scene count closes the models over maxScenes, and they are collected',
    async ({page}) => {
      await page.goto(`${GLB_PATH}${WORKSPACE},disableSessionEviction`, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await markDocument(page)
      await page.evaluate(() => (window as any).__bldrsEngineHost.setLimits({maxScenes: 2, maxLiveOwners: 2}))
      const withScene = async () => (await sessions(page)).filter((row) => row.hasScene).length

      // Mesh models: none writes an artifact, so none rests, and only the
      // count bounds them.
      await rememberShownModel(page, 'A')
      await rememberModelWeakly(page, 'A')
      await openNext(page, 'A', STL_LINK, STL_PATH)
      expect(await withScene(), 'A kept beside B').toBe(2)
      await rememberShownModel(page, 'B')
      await openNext(page, 'B', OBJ_LINK, OBJ_PATH)
      expect(await withScene(), 'A closed for C').toBe(2)
      expect((await sessions(page)).map((row) => row.isActive), 'B kept, C shown').toEqual([false, true])
      expect(await isSameDocument(page), 'in-app switches').toBe(true)
      expect(await modelsStillReachableAfterGc(page), 'A\'s model must be garbage-collected').toEqual([])
    })

  // #2455, the owner's decision (a) (2026-12-04, design/reqs/workspace.md
  // "Rules"): removing a model's last drawer entry closes it. A model only
  // switched away from comes back as it was left (the tests above); a closed
  // one reopens from its GLB at the defaults. The issue's steps: open through
  // a link with terms, close every open model, open it again. Recents list a
  // GitHub model only with a GitHub connection, so the reopen is the search
  // bar's, the same `navigateToModel` of the model's bare path.
  test('every model removed from the drawer is closed: the reopen is a cache hit at the defaults, nothing kept of its view',
    async ({page}) => {
      const workers = watchEngineWorkers(page)
      await openALinkedThenB(page)

      // A, in the background, closes at once; B, on screen, as it is left
      // for the home model.
      await removeFromUngrouped(page, 'box.ifc')
      expect((await sessions(page)).map((row) => row.path), 'A closed, not kept').toEqual([WALL_PATH])
      await removeFromUngrouped(page, 'cut-plane-pick')
      await expect(page, 'off to the home model').toHaveURL(new RegExp(HOME_PATH))
      await waitForModelOtherThan(page, 'B')
      await waitForModelSettled(page)
      await rememberShownModel(page, 'home')
      expect(await isSameDocument(page), 'an in-app switch').toBe(true)
      expect((await sessions(page)).map((row) => row.path), 'B closed as it was left, not kept')
        .toEqual([HOME_PATH])
      const workersAtHome = workers.length

      // A again: a new session's load, of the GLB A's leave left in OPFS.
      await openNext(page, 'home', BOX_LINK, BOX_PATH)
      expect(await isSameDocument(page), 'an in-app switch').toBe(true)
      expect(workers.length, 'a cache hit: no engine started for the reopen').toBe(workersAtHome)
      await expect.poll(() => modelView(page), {message: 'no selection, nothing hidden, no display override'})
        .toEqual(expect.objectContaining({anchors: [], hidden: [], overrides: {}, sceneSelected: [], sceneHidden: []}))
      expect(await cutState(page), 'no cut').toEqual({scene: [], store: [], isActive: false})
      expect(await refitMove(page), 'the camera the load framed, not the link\'s pose A was left at').toBeLessThan(0.01)
      expect(new URL(page.url()).hash, 'no terms of A\'s back in the URL').not.toMatch(/cp:|sel:|d:/)
    })

  test('a model removed from the drawer, reopened through a link, shows the link\'s own terms and nothing kept',
    async ({page}) => {
      const workers = watchEngineWorkers(page)
      const {linkPose} = await openALinkedThenB(page)
      await removeFromUngrouped(page, 'box.ifc')
      expect((await sessions(page)).map((row) => row.path), 'A closed').toEqual([WALL_PATH])
      const workersAtB = workers.length

      // A link of its own: a camera and a cut on another axis, nothing else.
      const otherPose = [8, 9, 10]
      expect(otherPose).not.toEqual(linkPose)
      await backTo(page, `${BOX_PATH}${REST_ON_LEAVE}#c:${otherPose.join(',')},0,0,0;cp:y=0`)
      await waitForModelOtherThan(page, 'B')
      await waitForModelSettled(page)
      expect(await isSameDocument(page), 'an in-app switch').toBe(true)
      expect(workers.length, 'a cache hit').toBe(workersAtB)
      await expect.poll(() => cameraPosition(page), {message: 'the link\'s camera'}).toEqual(otherPose)
      await expect.poll(() => cutState(page), {message: 'the link\'s cut, not the one A was closed with'})
        .toEqual({scene: ['y'], store: ['y'], isActive: true})
      expect(await modelView(page), 'none of the selection, hide or display A was closed with')
        .toEqual(expect.objectContaining({anchors: [], hidden: [], overrides: {}, sceneSelected: [], sceneHidden: []}))
    })

  // Codex on #2456, round 2: the home model removed while on screen. The
  // drawer's landing place is the same model, so the removal itself must
  // open it again, as a new session at the defaults.
  test('the home model removed from the drawer while on screen opens again at the defaults, a cache hit',
    async ({page}) => {
      const workers = watchEngineWorkers(page)
      await page.goto(`${HOME_PATH}${WORKSPACE}`, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await markDocument(page)
      await rememberShownModel(page, 'home')
      // Its GLB written, so the reopen can be a cache hit.
      await expect.poll(() => page.evaluate(() => {
        const s = (window as any).store.getState()
        return s.glbArtifact !== null && s.isCacheWriteInFlight !== true
      }), {message: 'the home model\'s GLB written', timeout: REST_TIMEOUT_MS}).toBe(true)
      const sessionBefore = (await sessions(page))[0].id

      // The user's own state on it: a pick, hidden (app/shortcutKeys.js).
      const picked = await pickMiddle(page)
      await page.locator('#viewer-container canvas').first().focus()
      await page.keyboard.press('KeyH')
      await expect.poll(async () => (await modelView(page)).hidden, {message: 'the pick is hidden'}).toEqual(picked)
      const workersBefore = workers.length

      await removeFromUngrouped(page, 'index')
      await waitForModelOtherThan(page, 'home')
      await waitForModelSettled(page)
      expect(await isSameDocument(page), 'an in-app open').toBe(true)
      expect(new URL(page.url()).pathname).toBe(HOME_PATH)
      const rows = await sessions(page)
      expect(rows.map((row) => row.path), 'one session, of the home model').toEqual([HOME_PATH])
      expect(rows[0].id, 'a new session, not the removed one').not.toBe(sessionBefore)
      expect(workers.length, 'a cache hit: no engine started').toBe(workersBefore)
      await expect.poll(() => modelView(page), {message: 'no selection, nothing hidden'})
        .toEqual(expect.objectContaining({anchors: [], hidden: [], sceneSelected: [], sceneHidden: []}))
      expect(new URL(page.url()).hash, 'no terms of the removed view in the URL').not.toMatch(/cp:|sel:|d:/)
    })

  // Review of #2448: a leave kept STEP occurrence hides and isolation with
  // the instance ids of the load it left (viewer/three/visibilityState.js),
  // and a return from rest is a new run of the model. A cache hit's batches
  // carry the ids of the load that wrote its artifact, which is the one the
  // state was kept from, so these held before the fix too; the dormant test
  // below is the return whose ids differ. What comes back is checked by
  // occurrence path, which is what the user sees, a reused nut's six
  // placements apart.
  test('a STEP model left with two of a reused nut\'s occurrences hidden rests, and a return shows just those hidden',
    async ({page}) => {
      await page.goto(`${STEP_PATH}${REST_ON_LEAVE}`, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await markDocument(page)
      await rememberShownModel(page, 'A')
      const whole = await leafOccurrences(page)
      // One nut in each copy of the l-bracket sub-assembly, under different
      // nut-bolt rows: the nut's other four placements stay.
      const hide = [[6217, 1921, 1916], [3810, 1932, 1916]]
      for (const path of hide) {
        await (await treeRowAt(page, path)).getByTestId('hide-icon').click()
      }
      await closeTree(page)
      const hidden = hide.map((path) => path.join('.')).sort()
      await expect.poll(() => leafOccurrences(page), {message: 'just those two nuts hidden'})
        .toEqual({shown: whole.shown.filter((path) => !hidden.includes(path)), hidden})
      const inA = await leafOccurrences(page)

      await openNext(page, 'A', WALL_LINK, WALL_PATH)
      await rememberShownModel(page, 'B')
      await waitForRest(page, 0)

      await backToStepFromDrawer(page, 'B')
      expect(await isSameDocument(page), 'an in-app switch').toBe(true)
      await expect.poll(() => leafOccurrences(page), {message: 'the same two nuts hidden, and no other part'})
        .toEqual(inA)
    })

  test('a STEP model left isolated to one occurrence of a reused nut rests, and a return shows just that one',
    async ({page}) => {
      await page.goto(`${STEP_PATH}${REST_ON_LEAVE}`, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await markDocument(page)
      await rememberShownModel(page, 'A')
      const whole = await leafOccurrences(page)
      // The user's own isolate: the nut's row selected, then I
      // (app/shortcutKeys.js).
      const isolate = [6217, 1927, 1916]
      await (await treeRowAt(page, isolate)).getByTestId('NavTreeNodeLabel').click()
      await closeTree(page)
      await page.locator('#viewer-container canvas').first().focus()
      await page.keyboard.press('KeyI')
      const shown = [isolate.join('.')]
      await expect.poll(() => leafOccurrences(page), {message: 'A isolated to that nut'})
        .toEqual({shown, hidden: whole.shown.filter((path) => !shown.includes(path))})
      const inA = await leafOccurrences(page)

      await openNext(page, 'A', WALL_LINK, WALL_PATH)
      await rememberShownModel(page, 'B')
      await waitForRest(page, 0)

      await backToStepFromDrawer(page, 'B')
      expect(await isSameDocument(page), 'an in-app switch').toBe(true)
      await expect.poll(() => leafOccurrences(page), {message: 'isolated to the same nut, and no other part'})
        .toEqual(inA)
    })

  // The same, for a return that loads the model again: a session that goes
  // dormant over the scene count before its GLB is written has no artifact,
  // so its return parses the file anew, and the worker's geometry arrives in
  // no fixed order. The hides were kept under the first load's instance ids,
  // which named other parts on the second (a nut's hide came back on a bolt,
  // or on another nut, in three runs of four), until the snapshot kept them
  // by occurrence path (viewer/three/visibilityState.js).
  test('a STEP model gone dormant before its GLB is written comes back, parsed again, with the same occurrences hidden',
    async ({page}) => {
      const workers = watchEngineWorkers(page)
      // The page's first artifact write, the STEP model's, held.
      await holdCacheWrite(page, 1)
      await page.goto(`${STEP_PATH}${WORKSPACE}`, {waitUntil: 'domcontentloaded'})
      await waitForModelReady(page, STEP_READY_TIMEOUT_MS)
      await markDocument(page)
      await rememberShownModel(page, 'A')
      // One scene: the next model's sends A dormant.
      await page.evaluate(() => (window as any).__bldrsEngineHost.setLimits({maxScenes: 1, maxLiveOwners: 2}))
      const whole = await leafOccurrences(page)
      const hide = [[6217, 1921, 1916], [3810, 1932, 1916]]
      for (const path of hide) {
        await (await treeRowAt(page, path)).getByTestId('hide-icon').click()
      }
      await closeTree(page)
      const hidden = hide.map((path) => path.join('.')).sort()
      await expect.poll(() => leafOccurrences(page), {message: 'just those two nuts hidden'})
        .toEqual({shown: whole.shown.filter((path) => !hidden.includes(path)), hidden})
      const inA = await leafOccurrences(page)

      await openNext(page, 'A', WALL_LINK, WALL_PATH)
      await rememberShownModel(page, 'B')
      const stepRow = async () => (await sessions(page)).find((row) => row.path.includes(STEP_NAME))
      expect(await stepRow(), 'A dormant, with no artifact written')
        .toEqual(expect.objectContaining({loadState: 'dormant', hasScene: false}))
      const workersAtB = workers.length

      await backToStepFromDrawer(page, 'B')
      expect(await isSameDocument(page), 'an in-app switch').toBe(true)
      expect(workers.length, 'no artifact: an engine parses A again').toBeGreaterThan(workersAtB)
      await expect.poll(() => leafOccurrences(page), {message: 'the same two nuts hidden, and no other part'})
        .toEqual(inA)
    })
})
