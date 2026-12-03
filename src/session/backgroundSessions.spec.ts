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
 * Whether the session shown is the one opened `nth` (0 = first): a return
 * to a model at rest is a run of the same session from its artifact (slice
 * 3b-ii), a new model object for that session, not a new session.
 *
 * @param page
 * @param nth
 * @return whether it is
 */
async function isSessionShown(page: Page, nth: number): Promise<boolean> {
  return (await sessions(page)).findIndex((row) => row.isActive) === nth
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

  // Codex on #2445, round 4: the session host binds a kept session's state
  // already ready, synchronously, while B's live `#d:` term is still
  // subscribed (Residency/LiveDisplayLink.jsx). It wrote A's kept display
  // over the entry's own `#d:` before ResidencyControl read it, so A came
  // back in wireframe under a link that said shaded. Under 3b-ii A rests
  // first, so the return is a run of A from its artifact, and the kept
  // display goes back through the view-terms step, under the link's.
  test('a return through an entry with its own `#d:` shows it while B\'s display term is live', async ({page}) => {
    await page.goto(`${BOX_PATH}${WORKSPACE}`, {waitUntil: 'domcontentloaded'})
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
    }, {path: `${BOX_PATH}${WORKSPACE}`})
    await waitForModelOtherThan(page, 'B')
    await waitForModelSettled(page)

    expect(await isSessionShown(page, 0), 'A\'s session again, a run of it from rest').toBe(true)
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
    await page.goto(`${BOX_PATH}${WORKSPACE}`, {waitUntil: 'domcontentloaded'})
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
    await goBackTo(`${WALL_PATH}${WORKSPACE}&q=${rootInB}`)
    await expect.poll(() => modelView(page).then((view) => view.anchors), {message: 'B\'s search selected'})
      .toEqual([rootInB])
    await expect.poll(() => modelView(page).then((view) => view.sceneSelected.length), {message: 'and painted'})
      .toBeGreaterThan(0)
    const inB = await modelView(page)
    await waitForRest(page, 0)

    await goBackTo(`${BOX_PATH}${WORKSPACE}`)
    await waitForModelOtherThan(page, 'B')
    await waitForModelSettled(page)
    expect(await isSessionShown(page, 0), 'A\'s session again, a run of it from rest').toBe(true)
    await rememberShownModel(page, 'A')
    await expect.poll(() => modelView(page).then((view) => view.anchors), {message: 'the selection A was left with'})
      .toEqual(picked)
    await waitForRest(page, 1)

    // B again, from the search bar: no query in its URL either.
    await openNext(page, 'A', WALL_LINK, WALL_PATH)
    expect(await isSessionShown(page, 1), 'B\'s session again, a run of it from rest').toBe(true)
    await expect.poll(() => modelView(page).then((view) => ({anchors: view.anchors, sceneSelected: view.sceneSelected})),
      {message: 'the selection B was left with, its search\'s, in the state and the scene'})
      .toEqual({anchors: [rootInB], sceneSelected: inB.sceneSelected})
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
    await page.goto(`${BOX_PATH}${WORKSPACE}`, {waitUntil: 'domcontentloaded'})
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
    }, {path: `${WALL_PATH}${WORKSPACE}`, at: linkPose})
    await waitForModelOtherThan(page, 'A')
    await waitForModelSettled(page)
    await rememberShownModel(page, 'B')
    await expect.poll(pose, {message: 'B at the link\'s pose'}).toEqual(linkPose)
    await waitForRest(page, 0)

    // A again, from the search bar: no `#c:`, so the pose it was left at.
    await openNext(page, 'B', BOX_LINK, BOX_PATH)
    expect(await isSessionShown(page, 0), 'A\'s session again, a run of it from rest').toBe(true)
    await expect.poll(pose, {message: 'A at the pose it was left at, not B\'s link pose'}).toEqual(poseInA)
  })

  // Codex on #2445, round 3: a return put A's kept planes back in the
  // clipper only, so A showed cut while the Section menu showed no cut, and
  // a click on that axis added a second plane. Before that, the switch's
  // reset took the planes off the scene before the leave's detach kept them,
  // so A came back uncut. Under 3b-ii A rests first: its planes are kept in
  // its view state, and the view-terms step puts them back on the model the
  // return's run builds.
  test('a return with no `#cp:` shows the cut A was left with, in the scene and the Section menu', async ({page}) => {
    await page.goto(`${BOX_PATH}${WORKSPACE}`, {waitUntil: 'domcontentloaded'})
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
    expect(await isSessionShown(page, 0), 'A\'s session again, a run of it from rest').toBe(true)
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
      await page.goto(`${BOX_PATH}${WORKSPACE}`, {waitUntil: 'domcontentloaded'})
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
      }, {path: `${BOX_PATH}${WORKSPACE}`, term: rootId})
      await waitForModelOtherThan(page, 'B')
      await waitForModelSettled(page)

      expect(await isSessionShown(page, 0), 'A\'s session again, a run of it from rest').toBe(true)
      await expect.poll(() => modelView(page), {message: 'the query\'s selection, from A\'s index'})
        .toEqual(expect.objectContaining({anchors: expected, elements: expected}))
      await expect.poll(() => cutState(page), {message: 'the link\'s cut, not the kept one'})
        .toEqual({scene: ['x'], store: ['x'], isActive: true})
    })

  test('a mesh model, which writes no artifact, is kept ready: a return shows it again without a load, at a link\'s `#c:`',
    async ({page}) => {
      await page.goto(`${GLB_PATH}${WORKSPACE}`, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await markDocument(page)
      await rememberShownModel(page, 'A')
      const cameraInA = await cameraPosition(page)

      await openNext(page, 'A', WALL_LINK, WALL_PATH)
      await rememberShownModel(page, 'B')
      expect((await sessions(page))[0], 'A kept ready, its scene with it')
        .toEqual(expect.objectContaining({loadState: 'ready', hasScene: true}))

      const isAShownAsItWas = () => page.evaluate(() => {
        const w = window as any
        return w.store.getState().model === w.__shownModels.A.deref()
      })
      await openNext(page, 'B', GLB_LINK, GLB_PATH)
      expect(await isAShownAsItWas(), 'A shown again as it was, not loaded again').toBe(true)
      expect(await cameraPosition(page), 'the camera A was left with').toEqual(cameraInA)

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

  test('the scene count holds the models kept to maxScenes, and the closed ones are collected', async ({page}) => {
    await page.goto(`${GLB_PATH}${WORKSPACE}`, {waitUntil: 'domcontentloaded'})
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
