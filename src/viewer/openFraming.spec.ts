/* eslint-disable no-magic-numbers */
// Page-context reads of the app's dev handles (`window.store`), untyped in the
// test's TypeScript, as singleViewer.spec.ts does.
/* eslint-disable @typescript-eslint/no-explicit-any */
import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../tests/e2e/formFactor'
import {setupVirtualPathIntercept} from '../tests/e2e/models'
import {
  BOX_LINK,
  BOX_PATH,
  isSameDocument,
  markDocument,
  openFromSearchBar,
  rememberShownModel,
  waitForModelOtherThan,
  waitForModelSettled,
} from '../tests/e2e/modelSwitch'
import {homepageSetup, setIsReturningUser} from '../tests/e2e/utils'


/**
 * Every open is framed from a new viewer's camera (viewer/rootAttachment.js,
 * IfcCamera#goHome), with one viewer for the page as with a viewer per open.
 *
 * The end-of-load fit and the load's camera follow keep the camera's
 * direction and only dolly it to the model, so the direction a model is seen
 * from is the camera's when its root is attached. A new viewer's is the home
 * pose, a three-quarter view from above. Since one viewer for the page went on
 * by default (#2438) the camera outlived the model, and the next open was
 * framed from wherever the last one was left: the owner's report was the
 * Samples tab in order (Robot_hand's sample link carries a `#c:` pose from
 * below), then Back to the jet engine, which came up seen from below and
 * behind, its cutaway turned away so most of its parts looked missing.
 *
 * Each test opens A on a fresh page (the first load's framing: from above,
 * along the home direction), opens B in the app, moves B's camera the way a
 * `#c:` link does (a new history entry carrying the pose, as following a link
 * or a note does), and goes Back to A, which must come up as A's first load
 * did. Both orders, so the STEP and the IFC side each take the switch.
 */
const SWITCH_TIMEOUT_MS = 120_000
const STEP_PATH = '/share/v/gh/bldrs-ai/test-models/main/step/nist/as1-oc-214.stp'
const STEP_LINK = 'https://github.com/bldrs-ai/test-models/main/step/nist/as1-oc-214.stp'
// The home pose's direction (IfcCamera's HOME_POSITION - HOME_TARGET).
const HOME_DIRECTION = [1, 1, 1].map((v) => v / Math.sqrt(3))
// The link's: from below and behind, far from the home direction.
const LINK_DIRECTION = [-0.3, -0.5, -0.8]
// Directions match to this; poses to this fraction of the camera's distance.
const DIRECTION_TOLERANCE = 1e-3
const POSE_TOLERANCE = 1e-3
const MAX_BACKS = 6


type Pose = {position: number[], target: number[]}


/**
 * @param page
 * @return the camera's settled pose
 */
function poseOf(page: Page): Promise<Pose> {
  return page.evaluate(() => {
    const controls = (window as any).store.getState().viewer.context.getCameraControls()
    const position = controls.getPosition(new (controls.getPosition().constructor)())
    const target = controls.getTarget(new (controls.getTarget().constructor)())
    return {position: position.toArray(), target: target.toArray()}
  })
}


/**
 * @param pose
 * @return the unit vector from the target to the camera
 */
function directionOf(pose: Pose): number[] {
  const d = pose.position.map((v, i) => v - pose.target[i])
  const length = Math.hypot(...d)
  return d.map((v) => v / length)
}


/**
 * @param pose
 * @return the camera's distance from its target
 */
function distanceOf(pose: Pose): number {
  return Math.hypot(...pose.position.map((v, i) => v - pose.target[i]))
}


/**
 * @param actual
 * @param expected
 * @param what
 */
function expectDirection(actual: number[], expected: number[], what: string) {
  actual.forEach((v, i) => expect(Math.abs(v - expected[i]), `${what}, axis ${i}: ${actual} vs ${expected}`)
    .toBeLessThan(DIRECTION_TOLERANCE))
}


/**
 * Follow a `#c:` link to a pose of B's from below, in the app: a new history
 * entry, whose location change CameraControl applies to the camera.
 *
 * The token is written as the app writes one (Camera/cameraActions.js
 * #cameraUrlParams: three decimals here), or applying it writes its own
 * rounding back as one more entry each time Back reaches it.
 *
 * @param page
 */
async function followLinkPoseFromBelow(page: Page) {
  const at = await poseOf(page)
  const length = Math.hypot(...LINK_DIRECTION)
  const position = at.target.map((v, i) => v + (distanceOf(at) * LINK_DIRECTION[i] / length))
  const token = `c:${[...position, ...at.target].map((v) => String(Number(v.toFixed(3)))).join(',')}`
  await page.evaluate((hash) => {
    window.location.hash = hash
  }, token)
  await expect.poll(async () => directionOf(await poseOf(page))[1], {timeout: 10_000})
    .toBeLessThan(0)
}


describeMobileAndDesktop('An open is framed from a new viewer\'s camera, after a switch too', () => {
  test.beforeEach(async ({page, context}) => {
    test.setTimeout(SWITCH_TIMEOUT_MS)
    await homepageSetup(page)
    await setIsReturningUser(context)
    await setupVirtualPathIntercept(page, STEP_PATH, '')
    await setupVirtualPathIntercept(page, BOX_PATH, 'box.ifc')
  })

  for (const {name, aPath, bLink, bPath} of [
    {name: 'a STEP assembly, after an IFC left at a link\'s pose', aPath: STEP_PATH, bLink: BOX_LINK, bPath: BOX_PATH},
    {name: 'an IFC, after a STEP assembly left at a link\'s pose', aPath: BOX_PATH, bLink: STEP_LINK, bPath: STEP_PATH},
  ]) {
    test(`${name}: Back to it frames it as its first load did`, async ({page}) => {
      await page.goto(aPath, {waitUntil: 'domcontentloaded'})
      await waitForModelSettled(page)
      await markDocument(page)
      const first = await poseOf(page)
      // The first load: a three-quarter view from above.
      expectDirection(directionOf(first), HOME_DIRECTION, 'the first load\'s view')

      await rememberShownModel(page, 'A')
      await openFromSearchBar(page, bLink, bPath)
      await waitForModelOtherThan(page, 'A')
      await followLinkPoseFromBelow(page)

      // Back past the link's entries (applying a pose can write its rounded
      // token as one more) and B's own, to A.
      await rememberShownModel(page, 'B')
      for (let i = 0; i < MAX_BACKS && !new URL(page.url()).pathname.endsWith(aPath); i++) {
        await page.goBack()
      }
      await expect(page).toHaveURL(new RegExp(aPath))
      await waitForModelOtherThan(page, 'B')
      expect(await isSameDocument(page), 'Back must switch in the app, not load a page').toBe(true)

      const back = await poseOf(page)
      expectDirection(directionOf(back), HOME_DIRECTION, 'A after Back, seen from')
      const tolerance = POSE_TOLERANCE * distanceOf(first)
      back.position.forEach((v, i) => expect(Math.abs(v - first.position[i]), `camera position ${i}`)
        .toBeLessThan(tolerance))
      back.target.forEach((v, i) => expect(Math.abs(v - first.target[i]), `camera target ${i}`)
        .toBeLessThan(tolerance))
    })
  }
})
