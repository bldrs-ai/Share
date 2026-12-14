import {readFile} from 'node:fs/promises'
import {Page, expect, test} from '@playwright/test'
import {
  EXPORT_TEST_TIMEOUT_MS,
  GLTF_MAGIC,
  clickGate,
  dismissLoadSnackbar,
  dropLocalFile,
  isShell2,
  loadModelAndWaitForArtifact,
  openExportTab,
  routeProModule,
  routeRecordExport,
  selectCompression,
  setSubscriptionTier,
  waitForCodecSizing,
  watchProModuleRequests,
} from '../../tests/e2e/export'
import {describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {waitForModelReady} from '../../tests/e2e/models'
import {rememberShownModel, waitForModelOtherThan} from '../../tests/e2e/modelSwitch'
import {
  auth0Login,
  clearOpfs,
  homepageSetup,
  homepageSetupWithAuth,
  pauseViewerRendering,
  returningUserVisitsHomepageWaitForModel,
  setIsReturningUser,
  setupAuthenticationIntercepts,
} from '../../tests/e2e/utils'


/**
 * interface-200 Follow-up AJ (#2598; design/new/interface-shell.md §8
 * "Follow-up AJ"): Save to GitHub and Export GLB under `?feature=shell2`,
 * which has no Save button. Every entry point opens the old shell's one
 * Save dialog, hosted by ShellMounts, on the tab it names:
 *
 * - a local file's source chip (desktop) and the local-file Share gate's
 *   Save to GitHub… (phone, which has no chips) save it to GitHub, to the
 *   same point Versions/SaveModel.spec.ts reaches: the commit, and the saved
 *   model opened from its new route;
 * - Share's Export GLB… exports a GLB for a Pro user, through the export
 *   helpers' new-shell path (tests/e2e/export.ts#openExportTab);
 * - the Sessions drawer's Export GLB…, on the row of the model on screen,
 *   reaches the Export tab, where a signed-out user meets the same gate as
 *   in the old shell.
 *
 * Each test checks the new shell is mounted first, so none passes on a build
 * where the flag does nothing.
 */

const SHELL2 = 'shell2'
const DROPPED_FILE = 'public/index.ifc'
const SAVED_NAME = 'saved-from-shell2.ifc'
const REPOSITORY = '/repos/cypresstester/test-repo/git'
const SAVED_MODEL = '/share/v/gh/cypresstester/test-repo/'


/** Fail unless the new shell, not the old one, is on the page. */
async function expectShell2(page: Page) {
  await expect(page.getByTestId('ShellRoot')).toBeVisible()
  await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
  expect(await isShell2(page)).toBe(true)
}


describeMobileAndDesktop('Follow-up AJ: Save and Export GLB in the new shell (?feature=shell2)', (ff) => {
  test('saves a local file to GitHub from the source chip (desktop) or Share (phone)', async ({page}) => {
    await homepageSetupWithAuth(page)
    await returningUserVisitsHomepageWaitForModel(page, `?feature=${SHELL2}`)
    await expectShell2(page)
    await auth0Login(page)
    await rememberShownModel(page, 'home')
    await dropLocalFile(page, DROPPED_FILE)
    await expect(page).toHaveURL(/\/share\/v\/local-only\/.+\.ifc/)
    await waitForModelOtherThan(page, 'home')
    await expectShell2(page)

    if (ff.isMobile) {
      // A phone's path has no chips: Share, gated for a local file, offers
      // Save to GitHub… in its help.
      await expect(page.getByTestId('TopBar2-Source')).toHaveCount(0)
      await clickGate(page, 'gated-share')
      await page.getByTestId('share-save-to-github').click()
      await expect(page.getByTestId('gated-help')).toHaveCount(0)
    } else {
      const chip = page.getByTestId('TopBar2-Source')
      await expect(chip).toHaveAttribute('data-source', 'local')
      await chip.click()
    }

    // The old shell's dialog, on its GitHub tab.
    const dialog = page.getByRole('dialog')
    await expect(page.getByTestId('tab-github')).toHaveAttribute('aria-selected', 'true')
    await dialog.getByRole('combobox', {name: 'Organization'}).click()
    await page.getByRole('option', {name: '@cypresstester', exact: true}).click()
    await dialog.getByRole('combobox', {name: 'Repository'}).click()
    await page.getByRole('option', {name: 'test-repo', exact: true}).click()
    await dialog.getByRole('combobox', {name: 'Branch'}).click()
    await page.getByRole('option', {name: 'main', exact: true}).click()
    await dialog.getByRole('textbox', {name: 'Enter file name'}).fill(SAVED_NAME)

    await rememberShownModel(page, 'local')
    const [blob, commit] = await Promise.all([
      page.waitForResponse((response) => response.request().method() === 'POST' &&
        new URL(response.url()).pathname.endsWith(`${REPOSITORY}/blobs`)),
      page.waitForResponse((response) => response.request().method() === 'POST' &&
        new URL(response.url()).pathname.endsWith(`${REPOSITORY}/commits`)),
      dialog.getByRole('button', {name: 'action-button'}).filter({hasText: 'Save model'}).click(),
    ])
    // The dropped file's own bytes went to GitHub.
    expect(blob.ok()).toBe(true)
    const {content} = blob.request().postDataJSON()
    expect(Buffer.from(content, 'base64')).toEqual(await readFile(DROPPED_FILE))
    expect(commit.ok()).toBe(true)
    const {sha} = await commit.json()
    // The saved model opens from its GitHub route, still in the new shell.
    await expect.poll(() => new URL(page.url()).pathname).toBe(`${SAVED_MODEL}${sha}/${SAVED_NAME}`)
    await waitForModelOtherThan(page, 'local')
    await expectShell2(page)
  })

  test('exports a GLB for a Pro user from Share\'s Export GLB…', async ({page}) => {
    test.setTimeout(EXPORT_TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setupAuthenticationIntercepts(page)
    await setIsReturningUser(page.context())
    await clearOpfs(page)
    const proModuleRequests = watchProModuleRequests(page)
    await routeProModule(page)
    await routeRecordExport(page)

    await loadModelAndWaitForArtifact(page, SHELL2)
    await expectShell2(page)
    await pauseViewerRendering(page)
    await setSubscriptionTier(page, 'sharePro')
    await auth0Login(page)

    // The helper takes the new shell's way in: Share, then Export GLB….
    await openExportTab(page)
    await expect(page.getByTestId('share-save-rows')).toHaveCount(0)
    await dismissLoadSnackbar(page)
    await expect(page.getByTestId('export-glb-button')).toBeEnabled()
    await expect(page.getByTestId('gated-export-pro')).toHaveCount(0)

    await waitForCodecSizing(page)
    await selectCompression(page, 'none')
    const downloadPromise = page.waitForEvent('download')
    await page.getByTestId('export-glb-button').click()
    const bytes = await readFile(await (await downloadPromise).path())
    expect(bytes.subarray(0, GLTF_MAGIC.length).toString('ascii')).toBe(GLTF_MAGIC)
    expect(proModuleRequests.filter((url) => url.includes('pro-module')).length).toBeGreaterThan(0)
  })

  test('the Sessions drawer\'s Export GLB… reaches Export, where a signed-out user meets the gate', async ({page}) => {
    test.setTimeout(EXPORT_TEST_TIMEOUT_MS)
    await homepageSetup(page)
    await setupAuthenticationIntercepts(page)
    await setIsReturningUser(page.context())
    await page.goto(`/share/v/p/index.ifc?feature=${SHELL2}`, {waitUntil: 'domcontentloaded'})
    await waitForModelReady(page)
    await expectShell2(page)

    await page.getByTestId('TopBar2-Sessions').getByRole('button', {name: 'Sessions'}).click()
    await expect(page.getByRole('navigation', {name: 'Sessions'})).toBeVisible()
    await page.getByRole('button', {name: 'Actions for index.ifc'}).click()
    const menu = page.getByRole('menu', {name: 'Actions for index.ifc'})
    // A hosted model: Export GLB…, and no Save to GitHub…, a local file's.
    await expect(menu.getByRole('menuitem', {name: 'Save to GitHub…'})).toHaveCount(0)
    const exportItem = menu.getByRole('menuitem', {name: 'Export GLB…'})
    await expect(exportItem).toBeVisible()
    await exportItem.click()

    await expect(page.getByTestId('export-section')).toBeVisible()
    await clickGate(page, 'gated-export-anonymous')
    await expect(page.getByTestId('gated-help')).toContainText('Log in to export')
    await page.getByTestId('gated-help-action').click()
    await expect(page.getByTestId('login-with-github')).toBeVisible()
  })
})
