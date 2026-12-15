/* eslint-disable @typescript-eslint/no-explicit-any */
import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../tests/e2e/formFactor'
import {setupVirtualPathIntercept, waitForModelReady} from '../tests/e2e/models'
import {
  homepageSetup,
  openLinkCold,
  returningUserVisitsHomepageWaitForModel,
  setIsReturningUser,
} from '../tests/e2e/utils'


/**
 * The camera and placemark links (#2614; Containers/ViewerLinks.jsx,
 * Camera/useCameraLink.js, Markers/usePlacemarks.js): mounted once by
 * CadView, so the old shell and `?feature=shell2` behave alike though
 * neither mounts them. By the user's own action in each shell:
 * - an orbit puts the live camera in the URL's `#c:` (the Share switch is on
 *   by default), and a cold `#c:` link opens at its pose;
 * - a click on a note's marker writes it into the URL (`m:` with its note),
 *   a cold link with that hash shows the marker selected, and a marker the
 *   user drops (shift-click) writes its own `m:`.
 * The live link's rules in full are liveCameraLink.spec.ts's.
 */
const SHELL2 = '?feature=shell2'
const HOME_PATH = '/share/v/p/index.ifc'
const MODEL_PATH = '/share/v/gh/bldrs-ai/test-models/main/ifc/misc/cut-plane-pick.ifc'
const LINK_TOKEN = 'c:10.6,1.3,0.25,0.6,1.3,0.25'
const TEST_TIMEOUT_MS = 90_000
const WRITE_TIMEOUT_MS = 10_000
const NO_WRITE_SETTLE_MS = 1500
const TOKEN_TOLERANCE = 0.01
const POSE_TOLERANCE = 0.05
const DRAG_PX = 120
const DRAG_STEPS = 12
const MARKER_RENDER_ORDER = 999
const MARKERS_SETTLE_MS = 500
const NOTE_MARKER_HASH = /[#;]m:[-\d.,e]+;i:\d+/

type Pose = {position: number[], target: number[]}


for (const shell of [{name: 'old shell', search: ''}, {name: 'shell2', search: SHELL2}]) {
  describeMobileAndDesktop(`Camera and placemark links, ${shell.name}`, (ff) => {
    test.beforeEach(async ({page, context}) => {
      test.setTimeout(TEST_TIMEOUT_MS)
      page.on('pageerror', (err) => console.warn(`[pageerror] ${err.message}`))
      await homepageSetup(page)
      await setIsReturningUser(context)
      await setupVirtualPathIntercept(page, MODEL_PATH, '')
    })


    test('an orbit puts the live camera in the URL', async ({page}) => {
      await page.goto(`${MODEL_PATH}${shell.search}`)
      await waitForModelReady(page)
      await expect(page.getByTestId(shell.search ? 'ShellRoot' : 'RootLandscape-RootStack')).toBeVisible()
      await page.waitForTimeout(NO_WRITE_SETTLE_MS)
      expect(cameraToken(page.url()), 'the load\'s own framing wrote no #c:').toBeUndefined()
      await orbit(page, ff.isMobile)
      await expect.poll(async () => {
        const token = cameraToken(page.url())
        return token === undefined ? Number.POSITIVE_INFINITY : poseError(tokenPose(token), await livePose(page))
      }, {timeout: WRITE_TIMEOUT_MS, message: 'the URL\'s #c: never matched the live camera'}).toBeLessThan(TOKEN_TOLERANCE)
    })


    test('a cold #c: link opens at its pose', async ({page}) => {
      await page.goto(`${MODEL_PATH}${shell.search}${shell.search ? '&' : '?'}x=1#${LINK_TOKEN}`)
      await waitForModelReady(page)
      await expect.poll(async () => poseError(await livePose(page), tokenPose(LINK_TOKEN)), {
        timeout: WRITE_TIMEOUT_MS,
        message: 'the link\'s camera was not applied',
      }).toBeLessThan(POSE_TOLERANCE)
    })


    test('a marker click writes its hash, and a cold link with it shows the marker selected', async ({page}) => {
      await returningUserVisitsHomepageWaitForModel(page, shell.search)
      await openNotes(page, shell.search !== '', ff.isMobile)
      await waitForMarkersInLiveScene(page)
      const [target] = await markersOnCanvas(page)
      expect(target, 'a note\'s marker is clickable').toBeDefined()
      await page.mouse.move(target.x, target.y)
      await page.mouse.down()
      await page.mouse.up()
      await expect(page).toHaveURL(NOTE_MARKER_HASH)
      const hash = new URL(page.url()).hash
      expect(hash).toContain(`i:${target.id}`)

      // As someone opening the link would: a fresh load.
      await openLinkCold(page, `${HOME_PATH}${shell.search}${hash}`)
      await waitForMarkersInLiveScene(page)
      await expect.poll(() => page.evaluate(() =>
        String((window as any).store.getState().selectedPlaceMarkId))).toBe(target.id)
      expect(new URL(page.url()).hash, 'the link\'s marker stays in the URL').toContain(`i:${target.id}`)
    })


    test('a marker the user drops is in the scene and writes its hash', async ({page}) => {
      await returningUserVisitsHomepageWaitForModel(page, shell.search)
      const aim = await findModelOnCanvas(page)
      // What NoteFooter's "Add placemark" does (togglePlaceMarkActive); the
      // button needs a signed-in note author. The drop is the shift-click.
      await page.evaluate(() => {
        const state = (window as any).store.getState()
        state.placeMark.activate()
        state.setIsPlaceMarkActivated(true)
      })
      const before = await markerCount(page)
      await page.keyboard.down('Shift')
      await page.mouse.move(aim.x, aim.y)
      await page.mouse.down()
      await page.mouse.up()
      await page.keyboard.up('Shift')
      await expect.poll(() => markerCount(page)).toBe(before + 1)
      await expect(page).toHaveURL(/[#;]m:/)
    })
  })
}


/** @return the live scene's marker sprites */
async function markerCount(page: Page): Promise<number> {
  return await page.evaluate((order) => (window as any).store.getState().viewer.context.getScene()
    .children.filter((child: any) => child.isSprite && child.renderOrder === order).length, MARKER_RENDER_ORDER)
}


/** Open Notes with the shell's own button (a phone's is in shell2's More menu). */
async function openNotes(page: Page, isShell2: boolean, isMobile: boolean) {
  if (!isShell2) {
    await page.getByTestId('control-button-notes').click()
  } else if (isMobile) {
    await page.getByTestId('TopBar2-More').click()
    await page.getByRole('menuitem', {name: 'Notes'}).click()
  } else {
    await page.getByTestId('TopBar2-Notes').click()
  }
  await expect(page.getByTestId('NotesPanel')).toBeVisible()
}


/** Wait until the store's PlaceMark has markers, all in the live scene, holding still. */
async function waitForMarkersInLiveScene(page: Page) {
  await page.waitForFunction(({renderOrder, settleMs}) => {
    const w = window as any
    const state = w.store?.getState()
    const scene = state?.viewer?.context.getScene()
    const marks = state?.placeMark?.getPlacemarks() ?? []
    const isPlaced = state?.isModelReady === true && state.isLoadingNotes === false && marks.length > 0 &&
      marks.every((mark: any) => mark.parent === scene) &&
      scene.children.filter((child: any) => child.isSprite && child.renderOrder === renderOrder).length === marks.length
    if (!isPlaced) {
      w.linksSettle = undefined
      return false
    }
    const key = marks.map((mark: any) => String(mark.userData.id)).join()
    if (w.linksSettle?.key !== key) {
      w.linksSettle = {key, since: performance.now()}
      return false
    }
    return performance.now() - w.linksSettle.since > settleMs
  }, {renderOrder: MARKER_RENDER_ORDER, settleMs: MARKERS_SETTLE_MS}, {timeout: 20_000, polling: 100})
}


/** @return the live markers on the canvas and not under a panel, nearest the centre first */
async function markersOnCanvas(page: Page): Promise<{id: string, x: number, y: number}[]> {
  return await page.evaluate(() => {
    const {viewer, placeMark} = (window as any).store.getState()
    const camera = viewer.context.getCamera()
    const canvas = viewer.context.getDomElement()
    const rect = canvas.getBoundingClientRect()
    const found = []
    for (const mark of placeMark.getPlacemarks()) {
      const ndc = mark.position.clone().project(camera)
      if (ndc.z < -1 || ndc.z > 1) {
        continue
      }
      const x = rect.left + ((ndc.x + 1) / 2 * rect.width)
      const y = rect.top + ((1 - ndc.y) / 2 * rect.height)
      if (document.elementFromPoint(x, y) === canvas) {
        found.push({id: String(mark.userData.id), x, y, d: Math.hypot(ndc.x, ndc.y)})
      }
    }
    return found.sort((a, b) => a.d - b.d).map(({id, x, y}) => ({id, x, y}))
  })
}


/** @return the page spot nearest the canvas centre where a ray hits the model */
async function findModelOnCanvas(page: Page): Promise<{x: number, y: number}> {
  const found = await page.evaluate(() => {
    const state = (window as any).store.getState()
    const context = state.viewer.context
    const canvas = context.getDomElement()
    const rect = canvas.getBoundingClientRect()
    const pointer = context.getNormalizedMousePosition()
    const was = {x: pointer.x, y: pointer.y}
    const spots = []
    for (let y = rect.top + 4; y < rect.bottom; y += 8) {
      for (let x = rect.left + 4; x < rect.right; x += 8) {
        spots.push({x, y, d: Math.hypot(x - ((rect.left + rect.right) / 2), y - ((rect.top + rect.bottom) / 2))})
      }
    }
    spots.sort((a, b) => a.d - b.d)
    try {
      for (const {x, y} of spots) {
        if (document.elementFromPoint(x, y) !== canvas) {
          continue
        }
        pointer.x = (((x - rect.left) / rect.width) * 2) - 1
        pointer.y = 1 - (((y - rect.top) / rect.height) * 2)
        if (context.castRay([state.model]).length > 0) {
          return {x, y}
        }
      }
    } finally {
      pointer.x = was.x
      pointer.y = was.y
    }
    return null
  })
  if (!found) {
    throw new Error('no spot on the canvas shows the model')
  }
  return found
}


/** @return the URL's `c:` set, or undefined */
function cameraToken(url: string): string | undefined {
  return new URL(url).hash.substring(1).split(';').find((set) => set.startsWith('c:'))
}


/** @return the live camera's end pose */
async function livePose(page: Page): Promise<Pose> {
  return await page.evaluate(() => {
    const cc = (window as any).store.getState().viewer.context.getCameraControls()
    const p = cc.getPosition()
    const t = cc.getTarget()
    return {position: [p.x, p.y, p.z], target: [t.x, t.y, t.z]}
  })
}


/** @return the pose a `c:` set holds; a lone 0 after the position is a target at the origin */
function tokenPose(token: string): Pose {
  const nums = token.substring('c:'.length).split(',').map(Number)
  return {position: nums.slice(0, 3), target: nums.length >= 6 ? nums.slice(3, 6) : [0, 0, 0]}
}


/** @return worst per-axis difference across position and target */
function poseError(a: Pose, b: Pose): number {
  const all = [...a.position, ...a.target]
  const other = [...b.position, ...b.target]
  return Math.max(...all.map((v, i) => Math.abs(v - other[i])))
}


/** Orbit as the user does: a mouse drag, or CDP touch on a phone. */
async function orbit(page: Page, isTouch: boolean) {
  const start = await page.evaluate(() => {
    const rect = (document.querySelector('canvas') as HTMLCanvasElement).getBoundingClientRect()
    return {x: Math.round(rect.left + (rect.width / 2)), y: Math.round(rect.top + (rect.height / 2))}
  })
  const end = {x: start.x - DRAG_PX, y: start.y + (DRAG_PX / 4)}
  if (!isTouch) {
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(end.x, end.y, {steps: DRAG_STEPS})
    await page.mouse.up()
    return
  }
  const at = (i: number) => ({
    x: start.x + ((end.x - start.x) * i / DRAG_STEPS),
    y: start.y + ((end.y - start.y) * i / DRAG_STEPS),
  })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [start]})
  for (let i = 1; i <= DRAG_STEPS; i++) {
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [at(i)]})
  }
  await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []})
  await cdp.detach()
}
