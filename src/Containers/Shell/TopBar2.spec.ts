import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {waitForModelReady} from '../../tests/e2e/models'
import {homepageSetup, openLinkCold, returningUserVisitsHomepageWaitForModel} from '../../tests/e2e/utils'
import {NEWER_VERSION, VERSION_HISTORY_PATH, versionCommits, versionContents} from '../../tests/fixtures/versionHistory'


/**
 * interface-200 slice 3 (#2463; design/new/interface-shell.md §2.1, §8
 * "Slice 3"): under `?feature=shell2` the top bar says where you are and
 * holds Properties, Profile and Share.
 *
 * - The path names the model and the selected element.
 * - Desktop: Properties is a dropdown under its button that pins into the
 *   panel host; the format chip opens the load report; a GitHub model's
 *   source chip opens Versions.
 * - Phone: Properties opens as a sheet from the path; Notes from More.
 * - `#p:`, `#v:` and `#login:` links open what they did in the old shell,
 *   and Share keeps its `share` hash.
 *
 * Every test checks the new shell is mounted first, so none of them passes
 * on a build where the flag does nothing.
 */

const SHELL2 = '?feature=shell2'
const HOME_MODEL = '/share/v/p/index.ifc'
// 'Together' (IfcBuildingElementProxy, expressID 396) in the home model, as
// TopBar.spec.ts selects it.
const TOGETHER_PATH = `${HOME_MODEL}/89/112/139/154/396`
const TOUCH_TARGET = 44
const PROPERTIES_WIDTH = 320
const PROPERTIES_MAX_HEIGHT = 420
// One device pixel of rounding in a box measurement.
const BOX_TOLERANCE = 1
// A hash term, alone or after another (utils/location.js joins with `;`).
const PROPERTIES_HASH = /[#;]p:/
const VERSIONS_HASH = /[#;]v:/
const NOTES_HASH = /[#;]i:/

const githubPath = `/share/v/gh/bldrs-ai/test-models/main/${VERSION_HISTORY_PATH}`
// The mocks' glyphs (shellLayout.js ICON_SIZE_TOP_DESKTOP, ICON_SIZE_PHONE),
// mirrored: 20px in the desktop top bar's buttons, 22px in a phone's.
const ICON_TOP_DESKTOP = 20
const ICON_PHONE = 22
// The gap between the bar's groups, and the bar's own inset (BAR_INSET).
const BAR_INSET = 4


type ShellWindow = Window & {
  store?: {
    getState: () => {
      isPropertiesVisible: boolean
      openPanels: string[]
      pinnedPanels: string[]
    }
  }
}


/** @return Properties' flag and the shell's panels, read off the page */
async function panelState(page: Page) {
  return await page.evaluate(() => {
    const state = (window as unknown as ShellWindow).store?.getState()
    return {
      isPropertiesVisible: state?.isPropertiesVisible,
      openPanels: state?.openPanels,
      pinnedPanels: state?.pinnedPanels,
    }
  })
}


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
}


/** @return the element's box, failing the test if it has none */
async function boxOf(page: Page, testId: string) {
  const box = await page.getByTestId(testId).boundingBox()
  if (!box) {
    throw new Error(`${testId} has no box`)
  }
  return box
}


/**
 * Serve the version-history fixture's GitHub calls, as ShowVersion.spec.ts
 * does, for a load that reaches GitHub before MSW controls the page.
 *
 * @param page
 */
async function routeVersionFixture(page: Page) {
  await page.context().route(
    /^https:\/\/api\.github\.com(?:\.[\w-]+)?\/repos\/bldrs-ai\/test-models\/(?:commits|contents\/.*)(?:\?.*)?$/,
    async (route) => {
      const url = new URL(route.request().url())
      const path = decodeURIComponent(url.pathname)
      if (path.endsWith('/commits') && url.searchParams.get('path')?.replace(/^\//, '') === VERSION_HISTORY_PATH) {
        await route.fulfill({json: versionCommits(false)})
      } else if (path.endsWith(`/contents/${VERSION_HISTORY_PATH}`)) {
        const contents = versionContents(url.searchParams.get('ref'), false)
        await route.fulfill(contents ? {json: contents} : {status: 404, json: {message: 'Not Found'}})
      } else {
        await route.fallback()
      }
    },
  )
}


describeMobileAndDesktop('TopBar2 (?feature=shell2)', (ff) => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
  })


  test('the path names the model, and the element once one is selected', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    const path = page.getByTestId('TopBar2-Path')
    await expect(path.getByTestId('TopBar2-Crumb-model')).toHaveText('Bldrs')
    await expect(path.getByTestId('TopBar2-Crumb-element')).toHaveCount(0)

    await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
    await expectShell2(page)
    await expect(path.getByTestId('TopBar2-Crumb-model')).toHaveText('Bldrs')
    await expect(path.getByTestId('TopBar2-Crumb-element')).toHaveText('Together')
    if (ff.isMobile) {
      const pathBox = await boxOf(page, 'TopBar2-Path')
      expect(pathBox.height).toBeGreaterThanOrEqual(TOUCH_TARGET)
    } else {
      await expect(path.getByTestId('TopBar2-Source')).toHaveText('hosted')
      await expect(path.getByTestId('TopBar2-Format')).toHaveText('IFC')
    }
  })


  if (!ff.isMobile) {
    test('Properties drops down from its button, pins into the host, and unpins back', async ({page}) => {
      await returningUserVisitsHomepageWaitForModel(page, SHELL2)
      await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
      await expectShell2(page)
      const button = page.getByTestId('TopBar2-Properties')
      await button.click()

      const dropdown = page.getByRole('dialog', {name: 'Properties'})
      await expect(dropdown).toBeVisible()
      await expect(dropdown.locator('tr').filter({hasText: 'Name'}).first()).toContainText('Together')
      await expect(page).toHaveURL(PROPERTIES_HASH)
      const dropdownBox = await dropdown.boundingBox()
      const buttonBox = await button.boundingBox()
      expect(Math.abs((dropdownBox?.width ?? 0) - PROPERTIES_WIDTH)).toBeLessThanOrEqual(BOX_TOLERANCE)
      expect(dropdownBox?.height ?? Infinity).toBeLessThanOrEqual(PROPERTIES_MAX_HEIGHT + BOX_TOLERANCE)
      // Under its button.
      expect(dropdownBox?.y ?? 0).toBeGreaterThanOrEqual((buttonBox?.y ?? 0) + (buttonBox?.height ?? 0))

      await dropdown.getByRole('button', {name: 'Pin Properties'}).click()
      const panel = page.getByRole('region', {name: 'Properties'})
      await expect(panel).toHaveAttribute('data-pinned', 'true')
      await expect(panel.locator('tr').filter({hasText: 'Name'}).first()).toContainText('Together')
      await expect(dropdown).toHaveCount(0)
      expect(await panelState(page)).toMatchObject({
        isPropertiesVisible: true, openPanels: ['properties'], pinnedPanels: ['properties'],
      })

      await panel.getByRole('button', {name: 'Unpin Properties'}).click()
      await expect(panel).toHaveCount(0)
      await expect(dropdown).toBeVisible()

      await page.keyboard.press('Escape')
      await expect(dropdown).toHaveCount(0)
      await expect(button).toBeFocused()
      await expect(page).not.toHaveURL(PROPERTIES_HASH)
      expect(await panelState(page)).toMatchObject({isPropertiesVisible: false, openPanels: []})
    })

    test('the format chip opens the load report', async ({page}) => {
      await returningUserVisitsHomepageWaitForModel(page, SHELL2)
      await expectShell2(page)
      const chip = page.getByTestId('TopBar2-Format')
      await expect(chip).toBeEnabled()
      await chip.click()
      // The card (Follow-up C) shows the full report one expand away.
      await page.getByTestId('LoadReportCard-FullToggle').click()
      const report = page.getByTestId('LoadReportText')
      await expect(report).toBeVisible()
      await expect(report).toContainText('Total:')
    })

    test('a GitHub model\'s source chip opens Versions', async ({page}) => {
      await routeVersionFixture(page)
      await returningUserVisitsHomepageWaitForModel(page, SHELL2)
      await page.goto(`${githubPath}${SHELL2}`)
      await waitForModelReady(page)
      await expectShell2(page)
      const chip = page.getByTestId('TopBar2-Source')
      await expect(chip).toHaveText('github')
      await chip.click()
      const panel = page.getByRole('region', {name: 'Versions'})
      await expect(panel).toBeVisible()
      await expect(panel.getByTestId('timeline-list').getByText(NEWER_VERSION.message, {exact: true})).toBeVisible()
      await expect(page).toHaveURL(VERSIONS_HASH)
      await expect(chip).toHaveAttribute('aria-pressed', 'true')

      await chip.click()
      await expect(panel).toHaveCount(0)
      await expect(page).not.toHaveURL(VERSIONS_HASH)
    })
  } else {
    test('Properties opens as a sheet from the path', async ({page}) => {
      await returningUserVisitsHomepageWaitForModel(page, SHELL2)
      await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}`)
      await expectShell2(page)
      const button = page.getByTestId('TopBar2-Path').getByRole('button', {name: 'Properties'})
      const buttonBox = await button.boundingBox()
      expect(Math.min(buttonBox?.width ?? 0, buttonBox?.height ?? 0)).toBeGreaterThanOrEqual(TOUCH_TARGET)
      await button.click()

      const sheet = page.getByTestId('PanelSheet')
      await expect(sheet).toHaveAttribute('data-panel', 'properties')
      await expect(sheet).toHaveAccessibleName('Properties')
      await expect(sheet.locator('tr').filter({hasText: 'Name'}).first()).toContainText('Together')
      await expect(page).toHaveURL(PROPERTIES_HASH)

      await sheet.getByRole('button', {name: 'Close Properties'}).click()
      await expect(sheet).toHaveCount(0)
      await expect(page).not.toHaveURL(PROPERTIES_HASH)
    })

    test('Notes opens from the More menu', async ({page}) => {
      await returningUserVisitsHomepageWaitForModel(page, SHELL2)
      await expectShell2(page)
      await expect(page.getByTestId('TopBar2-Notes')).toHaveCount(0)
      const more = page.getByRole('button', {name: 'More'})
      const moreBox = await more.boundingBox()
      expect(Math.min(moreBox?.width ?? 0, moreBox?.height ?? 0)).toBeGreaterThanOrEqual(TOUCH_TARGET)
      await more.click()
      const notes = page.getByRole('menu', {name: 'More'}).getByRole('menuitem', {name: 'Notes'})
      const notesBox = await notes.boundingBox()
      expect(notesBox?.height ?? 0).toBeGreaterThanOrEqual(TOUCH_TARGET)
      await notes.click()

      const sheet = page.getByTestId('PanelSheet')
      await expect(sheet).toHaveAttribute('data-panel', 'notes')
      await expect(sheet.getByTestId('NotesPanel')).toBeVisible()
      await expect(page).toHaveURL(NOTES_HASH)
      await expect(page.getByRole('menu', {name: 'More'})).toHaveCount(0)
    })
  }


  test('a #p: link opens Properties cold', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}#p:`)
    await expectShell2(page)
    const shown = ff.isMobile ?
      page.getByTestId('PanelSheet') :
      page.getByRole('dialog', {name: 'Properties'})
    await expect(shown).toBeVisible()
    await expect(shown.locator('tr').filter({hasText: 'Name'}).first()).toContainText('Together')
  })

  // The Open dialog has no button in the new shell until the Sessions
  // drawer (slice 6); ShareControl and the load alert open it, and
  // ShellMounts renders it.
  test('an #open: link opens the Open dialog cold', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await openLinkCold(page, `${TOGETHER_PATH}${SHELL2}#open:`)
    await expectShell2(page)
    await expect(page.getByTestId('dialog-open-model-tabs-stack')).toBeVisible()
  })

  test('a #v: link opens Versions cold on a GitHub model', async ({page}) => {
    await routeVersionFixture(page)
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await openLinkCold(page, `${githubPath}${SHELL2}#v:`)
    await expectShell2(page)
    const panel = page.getByRole('region', {name: 'Versions'})
    await expect(panel).toBeVisible()
    await expect(panel.getByTestId('timeline-list').getByText(NEWER_VERSION.message, {exact: true})).toBeVisible()
  })

  // Share's dialog writes `share:` but a link with it opens nothing, in the
  // old shell too (Share/hashState.js#isVisibleInitially is false), so the
  // hash is checked from the click; `login:` does open its dialog.
  test('Share writes its hash as before, and a #login: link opens the login dialog', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    await page.getByTestId('TopBar2-Actions').getByTestId('control-button-share').click()
    await expect(page.getByTestId('textfield-link')).toBeVisible()
    await expect(page).toHaveURL(/[#;]share:/)

    await openLinkCold(page, `${HOME_MODEL}${SHELL2}#login:`)
    await expectShell2(page)
    await expect(page.getByTestId('login-with-github')).toBeVisible()
  })

  test('Profile and Share are in the right capsule, Profile with its full menu', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    const actions = page.getByTestId('TopBar2-Actions')
    await expect(actions.getByTestId('control-button-share')).toBeVisible()
    const profile = actions.getByTestId('control-button-profile')
    if (ff.isMobile) {
      const box = await profile.boundingBox()
      expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(TOUCH_TARGET)
    }
    await profile.click()
    await expect(page.getByTestId('menu-visit-counting')).toBeVisible()
    await page.getByTestId('menu-open-login-dialog').click()
    await expect(page.getByTestId('login-with-github')).toBeVisible()
    await expect(page).toHaveURL(/[#;]login:/)
  })


  // Follow-up A (#2484): the bar is left-justified, as the mocks lay it out.
  test('the bar is left-justified: the path starts beside Sessions, the actions at the right end', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    const bar = await boxOf(page, 'TopBar2')
    const sessions = await boxOf(page, 'TopBar2-Sessions')
    const path = await boxOf(page, 'TopBar2-Path')
    const actions = await boxOf(page, 'TopBar2-Actions')
    // Sessions at the left edge, the path one gap after it.
    expect(Math.abs(sessions.x - (bar.x + BAR_INSET))).toBeLessThanOrEqual(BOX_TOLERANCE)
    expect(Math.abs(path.x - (sessions.x + sessions.width + BAR_INSET))).toBeLessThanOrEqual(BOX_TOLERANCE)
    // The actions at the right edge.
    expect(Math.abs((actions.x + actions.width) - (bar.x + bar.width - BAR_INSET))).toBeLessThanOrEqual(BOX_TOLERANCE)
    if (ff.isMobile) {
      // The Mobile board's path stretches to the actions.
      expect(Math.abs(actions.x - (path.x + path.width + BAR_INSET))).toBeLessThanOrEqual(BOX_TOLERANCE)
    } else {
      // A short path doesn't fill its group: room is left after it, before
      // the actions, rather than on both sides of a centred path.
      expect(actions.x - (path.x + path.width)).toBeGreaterThan(BAR_INSET * 2)
    }
  })

  // Follow-up A, task 6: the icons at the mocks' size and ink.
  test('a top bar icon is the mocks\' size', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell2(page)
    const icon = page.getByTestId('TopBar2-SessionsToggle').locator('svg')
    const box = await icon.boundingBox()
    const size = ff.isMobile ? ICON_PHONE : ICON_TOP_DESKTOP
    expect(box?.width).toBeCloseTo(size, 0)
    expect(box?.height).toBeCloseTo(size, 0)
    // The hosted Share button's icon too.
    const share = await page.getByTestId('TopBar2-Actions').getByTestId('control-button-share').locator('svg').boundingBox()
    expect(share?.width).toBeCloseTo(size, 0)
  })

  // Follow-up J (#2507): Notes is a capsule of its own, just left of the
  // Profile and Share capsule, with the placemark icon (the owner reversed
  // Follow-up A's issue icon), and opens Notes.
  test('Notes shows the placemark icon, in a capsule of its own, and opens Notes', async ({page}) => {
    await routeVersionFixture(page)
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await page.goto(`${githubPath}${SHELL2}`)
    await waitForModelReady(page)
    await expectShell2(page)
    if (ff.isMobile) {
      await page.getByRole('button', {name: 'More'}).click()
      const notes = page.getByRole('menu', {name: 'More'}).getByRole('menuitem', {name: 'Notes'})
      await expect(notes.getByTestId('PlaceIcon')).toBeVisible()
      await expect(notes.getByTestId('AdjustOutlinedIcon')).toHaveCount(0)
      await notes.click()
      await expect(page.getByTestId('PanelSheet')).toHaveAttribute('data-panel', 'notes')
    } else {
      const notes = page.getByTestId('TopBar2-Notes')
      await expect(notes.getByTestId('PlaceIcon')).toBeVisible()
      await expect(notes.getByTestId('AdjustOutlinedIcon')).toHaveCount(0)
      // Outside the Profile and Share capsule, one gap to its left.
      await expect(page.getByTestId('TopBar2-Actions').getByTestId('TopBar2-Notes')).toHaveCount(0)
      const capsule = await boxOf(page, 'TopBar2-NotesCapsule')
      const actions = await boxOf(page, 'TopBar2-Actions')
      expect(Math.abs((capsule.x + capsule.width + BAR_INSET) - actions.x)).toBeLessThanOrEqual(BOX_TOLERANCE)
      await notes.click()
      await expect(page.getByRole('region', {name: 'Notes'})).toBeVisible()
      await expect(notes).toHaveAttribute('aria-pressed', 'true')
    }
    await expect(page).toHaveURL(NOTES_HASH)
  })
})
