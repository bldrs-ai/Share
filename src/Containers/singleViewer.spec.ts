/* eslint-disable no-magic-numbers */
// Page-context reads of the app's dev handles (`window.store`), untyped in the
// test's TypeScript, as background.spec.ts does.
/* eslint-disable @typescript-eslint/no-explicit-any */
import {Page, expect, test} from '@playwright/test'
import {MIN_MODEL_EDGE_FRACTION, edgeFraction} from '../tests/e2e/canvasFrame'
import {watchEngineWorkers} from '../tests/e2e/engineWorker'
import {describeMobileAndDesktop} from '../tests/e2e/formFactor'
import {setupVirtualPathIntercept} from '../tests/e2e/models'
import {
  BOX_LINK,
  BOX_PATH,
  WALL_LINK,
  WALL_PATH,
  dropGlbArtifacts,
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
import {captureRenderedFrame, homepageSetup, setIsReturningUser} from '../tests/e2e/utils'


/**
 * One viewer across switches (open-t200 slice 2d, #2325;
 * design/tracks/open-t200/layering.md §7 "2c–2e", engine-worker.md §5.2a "Its
 * slices"), on by default since slice 2e: a switch detaches and closes A and
 * attaches B into the same viewer (Containers/viewer.js#keptViewer). The last
 * describe is the way back: the kill switch and the prod rollback build a
 * viewer per open again and hold the cap at one.
 *
 * A → B → C, each a hosted fixture opened from the search bar, in one
 * document. Before leaving A the user makes what a viewer that outlives the
 * model must let go of: a cut plane (its MeshClipper and arrows), or an
 * isolation (the isolator's subsets), with the pointer over the model (the
 * hover pool and overlay) and an element selected (the selection subsets).
 * Then, at C:
 *   - the same viewer and canvas, one viewer built in the page, and no idle
 *     main-thread engine (a worker-route page has no `IfcAPI`);
 *   - A's and B's model `WeakRef`s cleared after forced GCs;
 *   - the renderer's resource counts (`renderer.info.memory`) and the camera
 *     equal to a fresh page's C: C framed by its own fit, not A's camera;
 *   - A's cut plane and isolation absent.
 * And a lost and restored WebGL context still draws C and picks in it.
 *
 * The page's first model is `index.ifc` with an element in the path, so the
 * isolation has a selection to isolate. A cut plane and an isolation are two
 * tests: the cut-plane menu is not shown while isolating
 * (Components/ElementsControl.jsx), and isolating takes the planes away.
 */
const THREE_LOADS_TIMEOUT_MS = 150_000
const A_PATH = '/share/v/p/index.ifc/81/621'
// Camera poses match to this many scene units: the same fit of the same
// model's bounds, from wherever the camera was.
const CAMERA_TOLERANCE = 1e-3


/** What C looks like in the viewer, for the fresh-page comparison. */
type Shown = {
  memory: {geometries: number, textures: number},
  position: number[],
  target: number[],
  planes: number,
  clippingPlanes: number,
  isIsolating: boolean,
  storeIsolating: boolean,
  storeCutPlanes: number,
}


/**
 * @param page
 * @return C as the viewer and store show it
 */
function shown(page: Page): Promise<Shown> {
  return page.evaluate(() => {
    const w = window as any
    const s = w.store.getState()
    const viewer = s.viewer
    const controls = viewer.context.getCameraControls()
    const position = controls.getPosition(new (controls.getPosition().constructor)())
    const target = controls.getTarget(new (controls.getTarget().constructor)())
    const memory = viewer.context.getRenderer().info.memory
    return {
      memory: {geometries: memory.geometries, textures: memory.textures},
      position: position.toArray(),
      target: target.toArray(),
      planes: viewer.clipper.planes.length,
      clippingPlanes: viewer.context.getRenderer().clippingPlanes.length + viewer.context.getClippingPlanes().length,
      isIsolating: viewer.isolator.tempIsolationModeOn === true,
      storeIsolating: s.isTempIsolationModeOn === true,
      storeCutPlanes: (s.cutPlanes ?? []).length,
    }
  })
}


/**
 * Hold on to the viewer and its canvas, to compare after the switches.
 *
 * @param page
 */
async function rememberViewer(page: Page) {
  await page.evaluate(() => {
    const w = window as any
    const viewer = w.store.getState().viewer
    w.__firstViewer = {viewer, canvas: viewer.context.getDomElement()}
  })
}


/**
 * Rest the pointer on the model's middle, so the hover pick runs on it.
 *
 * @param page
 */
async function hoverModel(page: Page) {
  const box = await page.locator('#viewer-container canvas').first().boundingBox()
  if (!box) {
    throw new Error('no canvas')
  }
  await page.mouse.move(box.x + (box.width / 2), box.y + (box.height / 2))
  await page.mouse.move(box.x + (box.width / 2) + 4, box.y + (box.height / 2) + 4)
}


/**
 * Open B, then C, from the search bar, remembering each model left weakly.
 *
 * @param page
 */
async function switchToBThenC(page: Page) {
  await rememberShownModel(page, 'A')
  await rememberModelWeakly(page, 'A')
  await openFromSearchBar(page, BOX_LINK, BOX_PATH)
  await waitForModelOtherThan(page, 'A')
  await waitForModelSettled(page)
  await rememberShownModel(page, 'B')
  await rememberModelWeakly(page, 'B')
  await openFromSearchBar(page, WALL_LINK, WALL_PATH)
  await waitForModelOtherThan(page, 'B')
  await waitForModelSettled(page)
}


/**
 * The same viewer, canvas and engines as at A, A and B collected, and C as a
 * fresh page shows it.
 *
 * @param page
 * @param workers from watchEngineWorkers
 */
async function expectOneViewerAndAFreshC(page: Page, workers: {closed: boolean}[]) {
  expect(await isSameDocument(page), 'the switches must not load a page').toBe(true)
  const same = await page.evaluate(() => {
    const w = window as any
    const viewer = w.store.getState().viewer
    return {
      viewer: viewer === w.__firstViewer.viewer,
      canvas: viewer.context.getDomElement() === w.__firstViewer.canvas,
      canvasOnPage: w.__firstViewer.canvas.isConnected === true,
      counts: w.__bldrsViewerCounts(),
      leaseKinds: w.__bldrsEngineHost.snapshot().map((row: any) => row.kind).sort(),
    }
  })
  expect(same.viewer, 'the same viewer').toBe(true)
  expect(same.canvas, 'the same canvas').toBe(true)
  expect(same.canvasOnPage, 'still on the page').toBe(true)
  expect(same.counts, 'one viewer built, and a root attached per model').toEqual({builds: 1, attaches: 3})
  expect(same.leaseKinds, 'C\'s worker, and no idle main-thread engine').toEqual(['worker'])
  expect(workers.length, 'each model started an engine worker of its own').toBe(3)
  expect(workers.filter((w) => !w.closed).length, 'only C\'s runs').toBe(1)
  expect(await modelsStillReachableAfterGc(page), 'A\'s and B\'s models must be garbage-collected').toEqual([])

  const atC = await shown(page)
  expect(atC.planes, 'no cut plane from A').toBe(0)
  expect(atC.clippingPlanes, 'and no clipping plane on the renderer').toBe(0)
  expect(atC.storeCutPlanes, 'or in the store').toBe(0)
  expect(atC.isIsolating, 'no isolation from A').toBe(false)
  expect(atC.storeIsolating, 'or in the store').toBe(false)

  // A fresh page of C, in this context, so the same build and storage: its
  // artifact dropped first, so it parses as C did here rather than opening
  // from the cache.
  const fresh = await page.context().newPage()
  try {
    await dropGlbArtifacts(page)
    await fresh.goto(WALL_PATH, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(fresh)
    const freshC = await shown(fresh)
    expect(atC.memory, 'the renderer holds what a fresh page of C holds').toEqual(freshC.memory)
    atC.position.forEach((v, i) => expect(Math.abs(v - freshC.position[i]), `camera position ${i}`)
      .toBeLessThan(CAMERA_TOLERANCE))
    atC.target.forEach((v, i) => expect(Math.abs(v - freshC.target[i]), `camera target ${i}`)
      .toBeLessThan(CAMERA_TOLERANCE))
  } finally {
    await fresh.close()
  }
}


describeMobileAndDesktop('open-t200 2d: one viewer across switches', () => {
  test.beforeEach(async ({page, context}) => {
    test.setTimeout(THREE_LOADS_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(context)
    await setupVirtualPathIntercept(page, BOX_PATH, 'box.ifc')
    await setupVirtualPathIntercept(page, WALL_PATH, '')
  })

  test('A → B → C after a cut plane in A: one viewer, A and B collected, C as a fresh page shows it',
    async ({page}) => {
      const workers = watchEngineWorkers(page)
      await page.goto(A_PATH, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await markDocument(page)
      await rememberViewer(page)
      await page.getByTestId('control-button-cut-plane').click()
      await page.getByTestId('menu-item-plan').click()
      await expect.poll(async () => (await shown(page)).planes, {message: 'A has a cut plane'}).toBe(1)
      await hoverModel(page)

      await switchToBThenC(page)
      await expectOneViewerAndAFreshC(page, workers)
    })

  test('A → B → C after an isolation in A: one viewer, A and B collected, C as a fresh page shows it',
    async ({page}) => {
      const workers = watchEngineWorkers(page)
      await page.goto(A_PATH, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await markDocument(page)
      await rememberViewer(page)
      // The canvas takes the shortcut keys (app/shortcutKeys.js).
      await page.locator('#viewer-container canvas').first().focus()
      await page.keyboard.press('KeyI')
      await expect.poll(async () => (await shown(page)).isIsolating, {message: 'A is isolated'}).toBe(true)
      await hoverModel(page)

      await switchToBThenC(page)
      await expectOneViewerAndAFreshC(page, workers)
    })

  // At C, the next model's bind has replaced most of what a detach step
  // clears (the isolator's model, the clipper's MeshClipper), so a step left
  // out is masked there. While B is still loading nothing has replaced them:
  // A must already be collectable.
  for (const made of ['a cut plane', 'an isolation']) {
    test(`A is collected while B is still loading, after ${made} in A`, async ({page}) => {
      await holdLoadAtIndex(page, 2)
      await page.goto(A_PATH, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      if (made === 'a cut plane') {
        await page.getByTestId('control-button-cut-plane').click()
        await page.getByTestId('menu-item-plan').click()
        await expect.poll(async () => (await shown(page)).planes, {message: 'A has a cut plane'}).toBe(1)
      } else {
        await page.locator('#viewer-container canvas').first().focus()
        await page.keyboard.press('KeyI')
        await expect.poll(async () => (await shown(page)).isIsolating, {message: 'A is isolated'}).toBe(true)
      }
      await hoverModel(page)
      await rememberModelWeakly(page, 'A')
      await openFromSearchBar(page, BOX_LINK, BOX_PATH)
      await waitForHeldLoad(page)
      expect(await modelsStillReachableAfterGc(page), 'A\'s model must be garbage-collected while B loads').toEqual([])
      await page.evaluate(() => (window as any).__bldrsTestReleaseHeldPump())
      await waitForModelSettled(page)
    })
  }

  // The formats that do not take the IFC path: a STEP model, and mesh models
  // (convertToShareModel: under the flag each has a manager of its own,
  // ShareIfcManager.js#makeMeshModelManager). Leaving one must leave nothing
  // of it in the viewer: no retainer, and nothing it wrote on the viewer
  // answering for the next model (a PDB's properties reader did, review of
  // #2437; loader/loadersWriteNoViewer.test.js is the static half).
  for (const {format, path} of [
    {format: 'STEP', path: '/share/v/p/index.step'},
    {format: 'PDB', path: '/share/v/gh/bldrs-ai/test-models/main/pdb/caffeine.pdb'},
    {format: 'OBJ', path: '/share/v/gh/bldrs-ai/test-models/main/obj/cut-plane-pick.obj'},
    {format: 'GLB', path: '/share/v/gh/bldrs-ai/test-models/main/glb/NamedScene.glb'},
  ]) {
    test(`a ${format} model left for B is collected, and leaves nothing on the viewer`, async ({page}) => {
      if (path.startsWith('/share/v/gh/')) {
        await setupVirtualPathIntercept(page, path, '')
      }
      await page.goto(path, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await rememberViewer(page)
      await hoverModel(page)
      await rememberShownModel(page, 'A')
      await rememberModelWeakly(page, 'A')
      await openFromSearchBar(page, BOX_LINK, BOX_PATH)
      await waitForModelOtherThan(page, 'A')
      await waitForModelSettled(page)
      expect(await page.evaluate(async () => {
        const w = window as any
        const viewer = w.store.getState().viewer
        return {
          isSame: viewer === w.__firstViewer.viewer,
          props: (await viewer.getProperties(0, 0)) ?? null,
        }
        // Bites for the PDB leg, whose loader wrote its reader onto the viewer
        // (review of #2437); for the others the WeakRef below is the check.
      }), 'the same viewer, which answers no properties of its own').toEqual({isSame: true, props: null})
      expect(await modelsStillReachableAfterGc(page), `the ${format} model must be garbage-collected`).toEqual([])
    })
  }

  test('a lost and restored WebGL context still draws C and picks in it', async ({page}) => {
    await page.goto(A_PATH, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await switchToBThenC(page)
    const drawnBefore = edgeFraction(await captureRenderedFrame(page))
    expect(drawnBefore, 'C is on screen').toBeGreaterThan(MIN_MODEL_EDGE_FRACTION)

    await page.evaluate(() => new Promise<void>((resolve) => {
      const canvas = (window as any).store.getState().viewer.context.getDomElement()
      const lose = canvas.getContext('webgl2').getExtension('WEBGL_lose_context')
      canvas.addEventListener('webglcontextlost', () => setTimeout(() => lose.restoreContext(), 100), {once: true})
      canvas.addEventListener('webglcontextrestored', () => resolve(), {once: true})
      lose.loseContext()
    }))

    await expect.poll(async () => edgeFraction(await captureRenderedFrame(page)), {
      message: 'C draws again after the restore', timeout: 20_000,
    }).toBeGreaterThan(MIN_MODEL_EDGE_FRACTION)
    // A pick: a double-click on one of C's two walls selects it. They stand
    // either side of the middle, which is a gap, so try a point on each.
    const box = await page.locator('#viewer-container canvas').first().boundingBox()
    if (!box) {
      throw new Error('no canvas')
    }
    let picked: unknown[] = []
    for (const [fx, fy] of [[0.4, 0.4], [0.6, 0.6], [0.4, 0.6], [0.6, 0.4]]) {
      await page.mouse.dblclick(box.x + (box.width * fx), box.y + (box.height * fy))
      picked = await page.waitForFunction(() => {
        const ids = (window as any).store.getState().selectedElements ?? []
        return ids.length > 0 ? ids : null
      }, null, {timeout: 2_000}).then((handle) => handle.jsonValue(), () => [])
      if (picked.length > 0) {
        break
      }
    }
    expect(picked.length, 'the pick selects an element of C').toBeGreaterThan(0)

    // And the restored viewer is kept for the next open, which draws in it.
    await rememberShownModel(page, 'C')
    await openFromSearchBar(page, BOX_LINK, BOX_PATH)
    await waitForModelOtherThan(page, 'C')
    await waitForModelSettled(page)
    expect(await page.evaluate(() => (window as any).__bldrsViewerCounts().builds), 'still one viewer').toBe(1)
    await expect.poll(async () => edgeFraction(await captureRenderedFrame(page)), {
      message: 'the next model draws in the restored viewer',
    }).toBeGreaterThan(MIN_MODEL_EDGE_FRACTION)
  })

  // A context that has not come back by the next open is given up there
  // (Containers/viewer.js#keptViewer), and that open builds a viewer, as a
  // viewer per open always did: a new canvas in the container, the store's
  // viewer the live one, the model drawn.
  test('a WebGL context still lost at the next open is given up, and that open builds a viewer', async ({page}) => {
    await page.goto(A_PATH, {waitUntil: 'domcontentloaded'})
    await waitForModelSettled(page)
    await rememberViewer(page)
    await page.evaluate(() => new Promise<void>((resolve) => {
      const canvas = (window as any).store.getState().viewer.context.getDomElement()
      canvas.addEventListener('webglcontextlost', () => resolve(), {once: true})
      canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()
    }))
    await rememberShownModel(page, 'A')
    await openFromSearchBar(page, BOX_LINK, BOX_PATH)
    await waitForModelOtherThan(page, 'A')
    await waitForModelSettled(page)
    expect(await page.evaluate(() => {
      const w = window as any
      const viewer = w.store.getState().viewer
      const canvas = viewer.context.getDomElement()
      return {
        builds: w.__bldrsViewerCounts().builds,
        isNewViewer: viewer !== w.__firstViewer.viewer,
        isLive: viewer.isDisposed === false,
        isCanvasShown: document.getElementById('viewer-container')?.contains(canvas) === true,
        isOldCanvasGone: w.__firstViewer.canvas.isConnected === false,
      }
    })).toEqual({builds: 2, isNewViewer: true, isLive: true, isCanvasShown: true, isOldCanvasGone: true})
    await expect.poll(async () => edgeFraction(await captureRenderedFrame(page)), {
      message: 'B draws in the new viewer',
    }).toBeGreaterThan(MIN_MODEL_EDGE_FRACTION)
  })
})


/**
 * The way back (open-t200 slice 2e; utils/singleViewerMode.js): the session
 * kill switch, `?feature=disableSingleViewer`, and the prod rollback, the
 * static `disableSingleViewer` deployed `isActive: true`, each build a viewer
 * per open again, as before 2d, and force cap 1
 * (utils/backgroundSessionsMode.js#NO_SINGLE_VIEWER). The rollback is played
 * by setting the static flag in the page (BaseRoutes.jsx's test hook), on a
 * link that still names `singleViewer`, which it must beat. It is set after
 * the page's first build, which is why that leg reads the switch, not the
 * page load: the predicate is read at each open.
 */
describeMobileAndDesktop('open-t200 2e: the kill switch and the rollback build a viewer per open', () => {
  test.beforeEach(async ({page, context}) => {
    test.setTimeout(THREE_LOADS_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(context)
    await setupVirtualPathIntercept(page, BOX_PATH, 'box.ifc')
  })

  for (const {name, query, isRollback} of [
    {name: 'the kill switch, ?feature=disableSingleViewer', query: '?feature=disableSingleViewer', isRollback: false},
    {name: 'the static rollback, over a ?feature=singleViewer link', query: '?feature=singleViewer', isRollback: true},
  ]) {
    test(`${name}: a switch builds a viewer, and the cap is one`, async ({page}) => {
      await page.goto(`${A_PATH}${query}`, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await markDocument(page)
      if (isRollback) {
        await page.evaluate(() => {
          const flag = (window as any).__bldrsStaticFlags.find((f: any) => f.name === 'disableSingleViewer')
          flag.isActive = true
        })
      }
      await rememberViewer(page)
      expect(await page.evaluate(() => (window as any).__bldrsEngineHost.limits()), 'one live model, for want of one viewer')
        .toMatchObject({maxLiveOwners: 1, mode: expect.stringContaining('off:noSingleViewer')})
      await rememberShownModel(page, 'A')
      await openFromSearchBar(page, BOX_LINK, BOX_PATH)
      await waitForModelOtherThan(page, 'A')
      await waitForModelSettled(page)
      expect(await isSameDocument(page), 'an in-app switch, not a page load').toBe(true)
      expect(await page.evaluate(() => {
        const w = window as any
        const viewer = w.store.getState().viewer
        return {
          builds: w.__bldrsViewerCounts().builds,
          isNewViewer: viewer !== w.__firstViewer.viewer,
          isOldCanvasGone: w.__firstViewer.canvas.isConnected === false,
          isOldViewerDisposed: w.__firstViewer.viewer.isDisposed === true,
          // A viewer per open builds its idle main-thread engine with it
          // (Containers/viewer.js#initViewer); one viewer for the page has none.
          hasViewerLease: w.__bldrsEngineHost.snapshot().some((row: any) => row.owner === 'viewer'),
        }
      }), 'B in a viewer of its own, A\'s disposed').toEqual({
        builds: 2, isNewViewer: true, isOldCanvasGone: true, isOldViewerDisposed: true, hasViewerLease: true,
      })
    })
  }
})
