/* eslint-disable no-magic-numbers */
// Page-context reads of the app's dev handles (`window.store`,
// `window.__bldrsModelSessions`), untyped in the test's TypeScript, as
// singleViewer.spec.ts does.
/* eslint-disable @typescript-eslint/no-explicit-any */
import {Page, expect, test} from '@playwright/test'
import {SEARCH_BAR_PLACEHOLDER_TEXT} from '../Components/Search/component'
import {watchEngineWorkers} from '../tests/e2e/engineWorker'
import {describeMobileAndDesktop} from '../tests/e2e/formFactor'
import {setupVirtualPathIntercept} from '../tests/e2e/models'
import {
  BOX_LINK,
  BOX_PATH,
  HOME_PATH,
  WALL_LINK,
  WALL_PATH,
  isSameDocument,
  markDocument,
  modelsStillReachableAfterGc,
  openFromSearchBar,
  rememberModelWeakly,
  rememberShownModel,
  waitForModelOtherThan,
  waitForModelSettled,
} from '../tests/e2e/modelSwitch'
import {homepageSetup, setIsReturningUser} from '../tests/e2e/utils'
import {ensureProjectsDrawerOpen} from '../tests/e2e/workspace'


/**
 * Cap N under `?feature=workspace` (open-t200 slice 3b;
 * design/tracks/open-t200/layering.md §7 "3b"): a model left for another is
 * kept in the background, a return to it shows it again without a load, with
 * its selection, hidden elements and display overrides, and the session
 * host's scene count holds the models kept to `maxScenes`, mesh models among
 * them, which hold no engine.
 *
 * The models are hosted fixtures opened from the search bar, in one
 * document; the feature rides from one open to the next in the query.
 */
const FOUR_LOADS_TIMEOUT_MS = 180_000
const WORKSPACE = '?feature=workspace'
const GLB_PATH = '/share/v/gh/bldrs-ai/test-models/main/glb/NamedScene.glb'
const GLB_LINK = 'https://github.com/bldrs-ai/test-models/main/glb/NamedScene.glb'


/**
 * @param page
 * @return the session host's sessions, as its test-build snapshot has them
 */
function sessions(page: Page): Promise<{modelKey: string, isActive: boolean, hasScene: boolean}[]> {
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


describeMobileAndDesktop('open-t200 3b: background sessions under workspace', () => {
  test.beforeEach(async ({page, context}) => {
    test.setTimeout(FOUR_LOADS_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(context)
    await setupVirtualPathIntercept(page, BOX_PATH, 'box.ifc')
    await setupVirtualPathIntercept(page, WALL_PATH, '')
    await setupVirtualPathIntercept(page, GLB_PATH, '')
  })

  test('a return to a kept model shows it again without a load: its selection, `#sel:`, hides and display', async ({page}) => {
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

    // B: nothing of A's shows, and B has a selection of its own.
    await openNext(page, 'A', WALL_LINK, WALL_PATH)
    await rememberShownModel(page, 'B')
    const atB = await modelView(page)
    expect({hidden: atB.hidden, overrides: atB.overrides, sceneHidden: atB.sceneHidden}, 'B starts with nothing of A\'s')
      .toEqual({hidden: [], overrides: {}, sceneHidden: []})
    expect(await sessions(page), 'A kept in the background').toEqual([
      expect.objectContaining({isActive: false, hasScene: true}),
      expect.objectContaining({isActive: true, hasScene: true}),
    ])
    await pickMiddle(page)
    const workersAtB = workers.length

    // Back to A: the same model object, no engine started, and A's state.
    await openNext(page, 'B', BOX_LINK, BOX_PATH)
    expect(await isSameDocument(page), 'an in-app switch').toBe(true)
    expect(await page.evaluate(() => {
      const w = window as any
      return w.store.getState().model === w.__shownModels.A.deref()
    }), 'A shown again as it was, not loaded again').toBe(true)
    expect(workers.length, 'no engine started for the return').toBe(workersAtB)
    await expect.poll(() => modelView(page), {message: 'A\'s selection, hides and display, in the state and the scene'})
      .toEqual(inA)
    // The `#sel:` term (SelectionHashWriter.jsx): the return opened A's path
    // with no element in it, so A's selection is written as its term; and
    // A's `#d:` term as it was.
    await expect.poll(() => new URL(page.url()).hash, {message: 'A\'s #sel: term'})
      .toContain(`sel:${inA.anchors.map((id: string) => `e${id}`).join(',')}`)
    await expect.poll(() => displayTerm(page), {message: 'A\'s #d: term'}).toBe(displayInA)
  })

  // Codex on #2445, round 2: a return through a link or a history entry
  // whose terms differ from what the model was left with. The entry is
  // pushed by hand, as a link's would be, and reached with Back.
  test('a return through an entry with its own `#c:`, `#sel:` and `#d:` shows them over the kept state', async ({page}) => {
    const workers = watchEngineWorkers(page)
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
    const workersAtB = workers.length
    const linkPose = [5, 6, 7]
    await page.evaluate(({path, pose, root, hide}) => {
      const at = `${location.pathname}${location.search}${location.hash}`
      const idx = window.history.state?.idx ?? 0
      window.history.pushState({usr: null, key: 'link-a', idx: idx + 1}, '',
        `${path}#c:${pose.join(',')},0,0,0;sel:e${root};d:wire=0,hide=e${hide}`)
      window.history.pushState({usr: null, key: 'back-at-b', idx: idx + 2}, '', at)
      window.history.back()
    }, {path: `${BOX_PATH}${WORKSPACE}`, pose: linkPose, root: rootId, hide: picked[0]})
    await waitForModelOtherThan(page, 'B')
    await waitForModelSettled(page)

    expect(await isSameDocument(page), 'an in-app switch').toBe(true)
    expect(await page.evaluate(() => {
      const w = window as any
      return w.store.getState().model === w.__shownModels.A.deref()
    }), 'A shown again, not loaded again').toBe(true)
    expect(workers.length, 'no engine started for the return').toBe(workersAtB)
    await expect.poll(() => modelView(page), {message: 'the link\'s selection and hides, not the kept ones'})
      .toEqual(expect.objectContaining({anchors: [rootId], hidden: [picked[0]], sceneHidden: [picked[0]]}))
    // The display's model axes come from ResidencyControl's effect, which
    // runs as the store's model changes from B's back to A's.
    expect(Object.values((await modelView(page)).overrides).map((override: any) => override.appearance.shading),
      'the link\'s display').toEqual(['shaded'])
    await expect.poll(() => page.evaluate(() => {
      const controls = (window as any).store.getState().viewer.context.getCameraControls()
      return controls.getPosition().toArray().map((v: number) => Math.round(v * 100) / 100)
    }), {message: 'the link\'s camera, not the pose A was left at'}).toEqual(linkPose)
  })

  // Codex on #2445, round 4: the session host binds a kept session's state
  // already ready, synchronously, while B's live `#d:` term is still
  // subscribed (Residency/LiveDisplayLink.jsx). It wrote A's kept display
  // over the entry's own `#d:` before ResidencyControl read it, so A came
  // back in wireframe under a link that said shaded.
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

    await page.evaluate(({path}) => {
      const at = `${location.pathname}${location.search}${location.hash}`
      const idx = window.history.state?.idx ?? 0
      window.history.pushState({usr: null, key: 'link-a', idx: idx + 1}, '', `${path}#d:wire=0`)
      window.history.pushState({usr: null, key: 'back-at-b', idx: idx + 2}, '', at)
      window.history.back()
    }, {path: `${BOX_PATH}${WORKSPACE}`})
    await waitForModelOtherThan(page, 'B')
    await waitForModelSettled(page)

    expect(await page.evaluate(() => {
      const w = window as any
      return w.store.getState().model === w.__shownModels.A.deref()
    }), 'A shown again, not loaded again').toBe(true)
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

    await goBackTo(`${BOX_PATH}${WORKSPACE}`)
    await waitForModelOtherThan(page, 'B')
    await waitForModelSettled(page)
    expect(await page.evaluate(() => {
      const w = window as any
      return w.store.getState().model === w.__shownModels.A.deref()
    }), 'A shown again, not loaded again').toBe(true)
    await expect.poll(() => modelView(page).then((view) => view.anchors), {message: 'the selection A was left with'})
      .toEqual(picked)

    // B again, from the search bar: no query in its URL either.
    await openNext(page, 'A', WALL_LINK, WALL_PATH)
    expect(await page.evaluate(() => {
      const w = window as any
      return w.store.getState().model === w.__shownModels.B.deref()
    }), 'B shown again, not loaded again').toBe(true)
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
      await page.goto(`${BOX_PATH}${WORKSPACE}`, {waitUntil: 'domcontentloaded'})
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

      await openNext(page, 'B', BOX_LINK, BOX_PATH)
      expect(await page.evaluate(() => {
        const w = window as any
        return w.store.getState().model === w.__shownModels.A.deref()
      }), 'A shown again, not loaded again').toBe(true)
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
      await ensureProjectsDrawerOpen(page)
      await page.locator('[data-testid^="ungrouped-model-"]').filter({hasText: 'cut-plane-pick'}).click()
      await waitForModelOtherThan(page, 'A')
      await waitForModelSettled(page)
      expect(await page.evaluate(() => {
        const w = window as any
        return w.store.getState().model === w.__shownModels.B.deref()
      }), 'B shown again, not loaded again').toBe(true)
      expect(await isSameDocument(page), 'in-app').toBe(true)
      const atB = new URL(page.url())
      expect(atB.searchParams.get('q'), 'B\'s URL carries no search').toBeNull()
      expect(atB.searchParams.get('feature'), 'but keeps the page\'s flags').toBe('workspace')
      // Settled, and no search applied over B's kept (empty) selection.
      await expect.poll(() => modelView(page).then((view) => ({anchors: view.anchors, sceneSelected: view.sceneSelected})),
        {message: 'the selection B was left with: none'})
        .toEqual({anchors: [], sceneSelected: []})

      // Back to A: its own entry has its search.
      await page.goBack()
      await waitForModelOtherThan(page, 'B')
      await waitForModelSettled(page)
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
      }, `${WALL_PATH}${WORKSPACE}&q=${term}`)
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

    // A again, from the search bar: no `#c:`, so the pose it was left at.
    await openNext(page, 'B', BOX_LINK, BOX_PATH)
    expect(await page.evaluate(() => {
      const w = window as any
      return w.store.getState().model === w.__shownModels.A.deref()
    }), 'A shown again, not loaded again').toBe(true)
    await expect.poll(pose, {message: 'A at the pose it was left at, not B\'s link pose'}).toEqual(poseInA)
  })

  // Codex on #2445, round 3: a return put A's kept planes back in the
  // clipper only, so A showed cut while the Section menu showed no cut, and
  // a click on that axis added a second plane. Before that, the switch's
  // reset took the planes off the scene before the leave's detach kept them,
  // so A came back uncut.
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

    await openNext(page, 'B', BOX_LINK, BOX_PATH)
    expect(new URL(page.url()).hash, 'the return names no planes').not.toContain('cp:')
    expect(await page.evaluate(() => {
      const w = window as any
      return w.store.getState().model === w.__shownModels.A.deref()
    }), 'A shown again, not loaded again').toBe(true)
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
      await page.evaluate(({path, term}) => {
        const at = `${location.pathname}${location.search}${location.hash}`
        const idx = window.history.state?.idx ?? 0
        window.history.pushState({usr: null, key: 'link-a', idx: idx + 1}, '', `${path}&q=${term}#cp:x=0`)
        window.history.pushState({usr: null, key: 'back-at-b', idx: idx + 2}, '', at)
        window.history.back()
      }, {path: `${BOX_PATH}${WORKSPACE}`, term: rootId})
      await waitForModelOtherThan(page, 'B')
      await waitForModelSettled(page)

      expect(await page.evaluate(() => {
        const w = window as any
        return w.store.getState().model === w.__shownModels.A.deref()
      }), 'A shown again, not loaded again').toBe(true)
      await expect.poll(() => modelView(page), {message: 'the query\'s selection, from A\'s index'})
        .toEqual(expect.objectContaining({anchors: expected, elements: expected}))
      await expect.poll(() => cutState(page), {message: 'the link\'s cut, not the kept one'})
        .toEqual({scene: ['x'], store: ['x'], isActive: true})
    })

  test('the scene count holds the models kept to maxScenes, a GLB among them, and the closed ones are collected',
    async ({page}) => {
      await page.goto(`${HOME_PATH}${WORKSPACE}`, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await markDocument(page)
      await page.evaluate(() => (window as any).__bldrsEngineHost.setLimits({maxScenes: 2, maxLiveOwners: 2}))
      const withScene = async () => (await sessions(page)).filter((row) => row.hasScene).length

      await rememberShownModel(page, 'A')
      await rememberModelWeakly(page, 'A')
      await openNext(page, 'A', BOX_LINK, BOX_PATH)
      expect(await withScene(), 'A kept beside B').toBe(2)
      await rememberShownModel(page, 'B')
      await rememberModelWeakly(page, 'B')
      await openNext(page, 'B', WALL_LINK, WALL_PATH)
      expect(await withScene(), 'A closed for C').toBe(2)
      await rememberShownModel(page, 'C')
      await openNext(page, 'C', GLB_LINK, GLB_PATH)
      expect(await withScene(), 'B closed for the GLB').toBe(2)
      expect((await sessions(page)).map((row) => row.isActive), 'C kept, the GLB shown').toEqual([false, true])
      expect(await isSameDocument(page), 'in-app switches').toBe(true)
      expect(await modelsStillReachableAfterGc(page), 'A\'s and B\'s models must be garbage-collected').toEqual([])
    })
})
