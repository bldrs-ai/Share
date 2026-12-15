import {Locator, Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, openLinkCold, pauseViewerRendering, setIsReturningUser} from '../../tests/e2e/utils'


/**
 * #2546: hide inside an isolation (model-display-controls.md §6.3d). Rules
 * sit on tree nodes and the nearest one wins, so a hide made inside an
 * isolation is drawn as hidden there, survives the isolation's end, and
 * Show all clears it and the isolation. A cold link of the state shows the
 * same set. (#2545 had taken the eyes off during an isolation; they are live
 * again.)
 *
 * Old shell: the NavTree eye and the H key. `?feature=shell2`: the
 * selection chip's Hide. Each on IFC (`index.ifc`) and STEP (`index.step`),
 * both the Bldrs logo: seven `Together` elements (IFC) or leaf occurrences
 * (STEP) under the storey or assembly `Thing`, one batched instance each.
 */
const IFC = {
  label: 'IFC',
  // Project / Build / Every / Thing (the storey).
  thingPath: '/share/v/p/index.ifc/89/112/139/154',
}
const STEP = {
  label: 'STEP',
  thingPath: '/share/v/p/index.step',
}
const SHELL2 = '?feature=shell2'
const THING = 'Thing'
const LEAF = 'Together'
const LEAF_COUNT = 7
const TWO_LOADS_TIMEOUT_MS = 120_000


/**
 * @param page Playwright page
 * @return how many batched instances the scene draws: what the user sees
 */
function drawnInstances(page: Page): Promise<number> {
  return page.evaluate(() => {
    let drawn = 0
    /* eslint-disable @typescript-eslint/no-explicit-any */
    ;(window as any).useStore.getState().viewer.isolator.ifcModel.traverse((obj: any) => {
      if (obj.isBatchedMesh && obj.instanceParents) {
        for (let batchId = 0; batchId < obj.instanceParents.length; batchId++) {
          drawn += obj.getVisibleAt(batchId) ? 1 : 0
        }
      }
    })
    /* eslint-enable @typescript-eslint/no-explicit-any */
    return drawn
  })
}


/**
 * @param page Playwright page
 * @return whether the store says an isolation is on
 */
function isIsolating(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return Boolean((window as any).useStore.getState().isTempIsolationModeOn)
  })
}


/**
 * @param page Playwright page
 * @return the link's `#d:` token, or null
 */
function displayToken(page: Page): string | null {
  const token = new URL(page.url()).hash.substring(1).split(';').find((part) => part.startsWith('d:'))
  return token ? token.substring(2) : null
}


/**
 * Open the old shell's NavTree down to the leaves.
 *
 * @param page Playwright page
 * @return the panel, the Thing row and the leaf rows
 */
async function openNavTree(page: Page) {
  const panel = page.getByTestId('NavTreePanel')
  if (!await panel.isVisible()) {
    await page.getByTestId('control-button-navigation').click()
  }
  await expect(panel).toBeVisible()
  for (const label of ['Bldrs', 'Build', 'Every', THING]) {
    const row = panel.locator(`[data-node-label="${label}"]`).first()
    if (await row.getAttribute('data-is-expanded') === 'false') {
      await row.getByTestId('NavTreeNodeToggle').click()
    }
  }
  const leaves = panel.locator(`[data-node-label="${LEAF}"]`)
  await expect(leaves).toHaveCount(LEAF_COUNT)
  return {panel, thing: panel.locator(`[data-node-label="${THING}"]`).first(), leaves}
}


/**
 * On a phone the open panel covers the bottom buttons, so it is closed
 * before any of them is used.
 *
 * @param page Playwright page
 */
async function closeNavTree(page: Page) {
  if (await page.getByTestId('NavTreePanel').isVisible()) {
    await page.getByTestId('control-button-navigation').click()
  }
  await expect(page.getByTestId('NavTreePanel')).not.toBeVisible()
}


/**
 * Open the `shell2` path dropdown's tree on the model crumb, down to the
 * leaves.
 *
 * @param page Playwright page
 * @param isMobile the leg's form factor
 * @return the dropdown
 */
async function openPathTree(page: Page, isMobile: boolean): Promise<Locator> {
  await page.getByTestId('TopBar2-PathButton-model').click()
  const dropdown = page.getByTestId('PathDropdown')
  await expect(dropdown).toBeVisible()
  const showTree = dropdown.getByTestId('PathDropdown-ShowTree')
  if (!isMobile && await showTree.isVisible()) {
    await showTree.click()
  }
  for (const label of ['Bldrs', 'Build', 'Every', THING]) {
    const row = dropdown.locator(`[data-node-label="${label}"]`).first()
    await expect(row).toBeVisible()
    if (await row.getAttribute('data-is-expanded') === 'false') {
      await row.getByTestId('NavTreeNodeToggle').click()
    }
  }
  await expect(dropdown.locator(`[data-node-label="${LEAF}"]`).first()).toBeVisible()
  return dropdown
}


/**
 * @param page Playwright page
 * @param testId the selection menu's row
 */
async function selectionMenu(page: Page, testId: string) {
  await page.getByTestId('SelectionChip-Button').click()
  await page.getByTestId(testId).click()
  await page.keyboard.press('Escape')
}


for (const model of [IFC, STEP]) {
  describeMobileAndDesktop(`Hide inside an isolation (#2546), ${model.label}`, (ff) => {
    test.beforeEach(async ({page}) => {
      await homepageSetup(page)
      await setIsReturningUser(page.context())
    })

    test('old shell: an eye and H hide inside it; ending it keeps them; a cold link shows the same; Show all clears all',
      async ({page}) => {
        test.setTimeout(TWO_LOADS_TIMEOUT_MS)
        await page.goto(model.thingPath)
        await waitForModelReady(page)
        await pauseViewerRendering(page)
        await expect.poll(() => drawnInstances(page)).toBe(LEAF_COUNT)

        // A hide made before the isolation counts inside it.
        let {thing, leaves} = await openNavTree(page)
        await leaves.nth(0).getByTestId('hide-icon').click()
        await expect.poll(() => drawnInstances(page)).toBe(LEAF_COUNT - 1)

        // Isolate Thing.
        await thing.getByTestId('NavTreeNodeLabel').click()
        await closeNavTree(page)
        await page.getByTestId('Isolate').click()
        await expect.poll(() => isIsolating(page)).toBe(true)
        await expect.poll(() => drawnInstances(page)).toBe(LEAF_COUNT - 1)

        // Inside it: the eyes are live, and one hides a leaf.
        ;({leaves} = await openNavTree(page))
        await expect(leaves.nth(0).getByTestId('unhide-icon')).toBeVisible()
        await leaves.nth(1).getByTestId('hide-icon').click()
        await expect.poll(() => drawnInstances(page)).toBe(LEAF_COUNT - 2)
        await expect(leaves.nth(1).getByTestId('unhide-icon')).toBeVisible()
        // And H hides the selected leaf.
        await leaves.nth(2).getByTestId('NavTreeNodeLabel').click()
        await closeNavTree(page)
        // The keys are the canvas's (app/shortcutKeys.js).
        await page.locator('canvas').focus()
        await page.keyboard.press('KeyH')
        await expect.poll(() => drawnInstances(page)).toBe(LEAF_COUNT - 3)
        expect(await isIsolating(page)).toBe(true)

        // The link carries the isolation and the hides together.
        await expect.poll(() => displayToken(page)).toMatch(/hide=.*iso=/)
        const link = page.url()

        // Ending the isolation keeps every hide.
        await page.getByTestId('Isolate').click()
        await expect.poll(() => isIsolating(page)).toBe(false)
        await expect.poll(() => drawnInstances(page)).toBe(LEAF_COUNT - 3)

        // A cold link shows the sender's set, isolated.
        await openLinkCold(page, link)
        await waitForModelReady(page)
        await expect.poll(() => isIsolating(page)).toBe(true)
        await expect.poll(() => drawnInstances(page)).toBe(LEAF_COUNT - 3)
        ;({leaves} = await openNavTree(page))
        for (const index of [0, 1, 2]) {
          await expect(leaves.nth(index).getByTestId('unhide-icon')).toBeVisible()
        }
        await expect(leaves.nth(3).getByTestId('hide-icon')).toBeVisible()

        // Show all clears the hides and the isolation.
        await closeNavTree(page)
        await page.getByTestId('Show all').click()
        await expect.poll(() => isIsolating(page)).toBe(false)
        await expect.poll(() => drawnInstances(page)).toBe(LEAF_COUNT)
      })

    // Review of #2604, round 4 (L): a show the user made under a hidden
    // container drew its part inside every later isolation, since the
    // isolation was rules in the same space. It is a mask over them now.
    test('old shell: a part shown under a hidden container is not drawn in an isolation of another part',
      async ({page}) => {
        await page.goto(model.thingPath)
        await waitForModelReady(page)
        await pauseViewerRendering(page)
        await expect.poll(() => drawnInstances(page)).toBe(LEAF_COUNT)

        // Hide Thing with its eye, then show two leaves under it with theirs
        // (the second so it can be selected: a hidden element can't be).
        let {thing, leaves} = await openNavTree(page)
        await thing.getByTestId('hide-icon').click()
        await expect.poll(() => drawnInstances(page)).toBe(0)
        await leaves.nth(0).getByTestId('unhide-icon').click()
        await leaves.nth(1).getByTestId('unhide-icon').click()
        await expect.poll(() => drawnInstances(page)).toBe(2)

        // Isolate the second: only it is drawn, not the first.
        await leaves.nth(1).getByTestId('NavTreeNodeLabel').click()
        await closeNavTree(page)
        await page.getByTestId('Isolate').click()
        await expect.poll(() => isIsolating(page)).toBe(true)
        await expect.poll(() => drawnInstances(page)).toBe(1)
        ;({thing, leaves} = await openNavTree(page))
        await expect(leaves.nth(0).getByTestId('unhide-icon')).toBeVisible()

        // Ending it: the first is drawn again, Thing still hidden.
        await closeNavTree(page)
        await page.getByTestId('Isolate').click()
        await expect.poll(() => isIsolating(page)).toBe(false)
        await expect.poll(() => drawnInstances(page)).toBe(2)
        ;({thing, leaves} = await openNavTree(page))
        await expect(thing.getByTestId('unhide-icon')).toBeVisible()
        await expect(leaves.nth(0).getByTestId('hide-icon')).toBeVisible()
        await expect(leaves.nth(2).getByTestId('unhide-icon')).toBeVisible()
      })

    // Review of #2604, round 4 (K): a row shown from outside an isolation
    // joins it, and ends with it, instead of leaving a show rule behind.
    test('old shell: a row shown during an isolation is not drawn in the next isolation',
      async ({page}) => {
        await page.goto(model.thingPath)
        await waitForModelReady(page)
        await pauseViewerRendering(page)
        await expect.poll(() => drawnInstances(page)).toBe(LEAF_COUNT)

        // Isolate one leaf, and show another from its eye.
        let {leaves} = await openNavTree(page)
        await leaves.nth(0).getByTestId('NavTreeNodeLabel').click()
        await closeNavTree(page)
        await page.getByTestId('Isolate').click()
        await expect.poll(() => isIsolating(page)).toBe(true)
        await expect.poll(() => drawnInstances(page)).toBe(1)
        ;({leaves} = await openNavTree(page))
        await leaves.nth(1).getByTestId('unhide-icon').click()
        await expect.poll(() => drawnInstances(page)).toBe(2)

        // End it: everything is drawn.
        await closeNavTree(page)
        await page.getByTestId('Isolate').click()
        await expect.poll(() => isIsolating(page)).toBe(false)
        await expect.poll(() => drawnInstances(page)).toBe(LEAF_COUNT)

        // Isolate a third leaf: only it is drawn.
        ;({leaves} = await openNavTree(page))
        await leaves.nth(2).getByTestId('NavTreeNodeLabel').click()
        await closeNavTree(page)
        await page.getByTestId('Isolate').click()
        await expect.poll(() => isIsolating(page)).toBe(true)
        await expect.poll(() => drawnInstances(page)).toBe(1)
      })

    test('?feature=shell2: the selection chip hides inside it; ending it keeps the hide; Show all clears it',
      async ({page}) => {
        await page.goto(`${model.thingPath}${SHELL2}`)
        await waitForModelReady(page)
        await pauseViewerRendering(page)
        await expect(page.getByTestId('ShellRoot')).toBeVisible()
        await expect.poll(() => drawnInstances(page)).toBe(LEAF_COUNT)

        // Select Thing, and isolate it from the selection chip.
        let tree = await openPathTree(page, ff.isMobile)
        await tree.locator(`[data-node-label="${THING}"]`).first().getByTestId('NavTreeNodeLabel').click()
        await page.keyboard.press('Escape')
        await selectionMenu(page, 'SelectionMenu-Isolate')
        await expect.poll(() => isIsolating(page)).toBe(true)

        // Select a leaf inside it, and hide it from the selection chip.
        tree = await openPathTree(page, ff.isMobile)
        await tree.locator(`[data-node-label="${LEAF}"]`).nth(0).getByTestId('NavTreeNodeLabel').click()
        await page.keyboard.press('Escape')
        await selectionMenu(page, 'SelectionMenu-Hide')
        await expect.poll(() => drawnInstances(page)).toBe(LEAF_COUNT - 1)
        expect(await isIsolating(page)).toBe(true)

        // End the isolation from its tool chip (desktop) or the Vision menu
        // (phone): the hide stays.
        if (ff.isMobile) {
          await page.getByTestId('BottomBar2-VisionButton').click()
          await page.getByRole('menu', {name: 'Vision'}).getByTestId('VisionMenu-Isolate-remove').click()
          await page.keyboard.press('Escape')
        } else {
          await page.getByRole('button', {name: 'Leave isolation'}).click()
        }
        await expect.poll(() => isIsolating(page)).toBe(false)
        await expect.poll(() => drawnInstances(page)).toBe(LEAF_COUNT - 1)

        // Show all, from the Hide chip's remove or the Vision menu's row
        // under Hide (#2609: the chip's body and the Hide row switch the
        // hides off instead).
        if (ff.isMobile) {
          await page.getByTestId('BottomBar2-VisionButton').click()
          await page.getByRole('menu', {name: 'Vision'}).getByTestId('VisionMenu-Hide-remove').click()
          await page.keyboard.press('Escape')
        } else {
          await page.getByRole('button', {name: 'Show hidden elements'}).click()
        }
        await expect.poll(() => drawnInstances(page)).toBe(LEAF_COUNT)
      })
  })
}
