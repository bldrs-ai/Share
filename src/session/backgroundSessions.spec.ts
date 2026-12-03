/* eslint-disable no-magic-numbers */
// Page-context reads of the app's dev handles (`window.store`,
// `window.__bldrsModelSessions`), untyped in the test's TypeScript, as
// singleViewer.spec.ts does.
/* eslint-disable @typescript-eslint/no-explicit-any */
import {Page, expect, test} from '@playwright/test'
import {watchEngineWorkers} from '../tests/e2e/engineWorker'
import {describeMobileAndDesktop} from '../tests/e2e/formFactor'
import {setupVirtualPathIntercept} from '../tests/e2e/models'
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


/**
 * Cap N under `?feature=workspace` (open-t200 slice 3b;
 * design/tracks/open-t200/layering.md §7 "3b"): a model left for another is
 * kept in the background, and the session host's scene count holds the
 * models kept to `maxScenes`, mesh models among them, which hold no engine.
 *
 * Slice 3b-ii (decision 12, option D): a model left, even mid-load, finishes
 * its load and GLB write in the background, then rests (its engine and scene
 * dropped, its state kept), and a return is a GLB cache-hit run of it with
 * its selection, hides, display and camera. A mesh model writes no artifact,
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
const GLB_PATH = '/share/v/gh/bldrs-ai/test-models/main/glb/NamedScene.glb'
const GLB_LINK = 'https://github.com/bldrs-ai/test-models/main/glb/NamedScene.glb'
const STL_PATH = '/share/v/gh/bldrs-ai/test-models/main/stl/slotted_disk.stl'
const STL_LINK = 'https://github.com/bldrs-ai/test-models/main/stl/slotted_disk.stl'
const OBJ_PATH = '/share/v/gh/bldrs-ai/test-models/main/obj/cut-plane-pick.obj'
const OBJ_LINK = 'https://github.com/bldrs-ai/test-models/main/obj/cut-plane-pick.obj'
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
  })

  test('a model left rests once cached; a return is a cache-hit run of it with its selection, `#sel:`, hides, display and camera',
    async ({page}) => {
      const workers = watchEngineWorkers(page)
      await page.goto(`${BOX_PATH}${WORKSPACE}`, {waitUntil: 'domcontentloaded'})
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

  test('a return through an entry with its own `#c:`, `#sel:` and `#d:` shows them over the kept state', async ({page}) => {
    await page.goto(`${BOX_PATH}${WORKSPACE}`, {waitUntil: 'domcontentloaded'})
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
    await backTo(page, `${BOX_PATH}${WORKSPACE}#c:${linkPose.join(',')},0,0,0;sel:e${rootId};d:wire=0,hide=e${picked[0]}`)
    await waitForModelOtherThan(page, 'B')

    expect(await isSameDocument(page), 'an in-app switch').toBe(true)
    await expect.poll(() => modelView(page), {message: 'the link\'s selection and hides, not the kept ones'})
      .toEqual(expect.objectContaining({anchors: [rootId], hidden: [picked[0]], sceneHidden: [picked[0]]}))
    expect(Object.values((await modelView(page)).overrides).map((override: any) => override.appearance.shading),
      'the link\'s display').toEqual(['shaded'])
    await expect.poll(() => cameraPosition(page), {message: 'the link\'s camera, not the pose A was left at'})
      .toEqual(linkPose)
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
      await page.goto(`${HOME_PATH}${WORKSPACE}`, {waitUntil: 'domcontentloaded'})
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
    await page.goto(`${HOME_PATH}${WORKSPACE}`, {waitUntil: 'domcontentloaded'})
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
})
