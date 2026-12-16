import {Page, expect, test} from '@playwright/test'
import {describeMobileAndDesktop} from '../tests/e2e/formFactor'
import {
  homepageSetup,
  openLinkCold,
  returningUserVisitsHomepageWaitForModel,
  setIsReturningUser,
} from '../tests/e2e/utils'


/**
 * The page's panel hashes (#2611; app/panelHashTable.js, app/PanelHashes.jsx):
 * one binding of each panel's store flag to its URL token, mounted once
 * for the page, in the old shell and under `?feature=shell2`. The buttons of
 * each shell only flip the flag, so what is checked here is the user's own
 * action in both: click a panel open and its token is in the URL, with the
 * first panel's still there; close one and only its own goes; and a link
 * with the token opens the panel cold.
 */

const SHELL2 = '?feature=shell2'
const HOME_MODEL = '/share/v/p/index.ifc'
// A hash term, alone or after another (utils/location.js joins with `;`).
const NOTES_HASH = /[#;]i:/
const TREE_HASH = /[#;]n:/
const SEARCH_HASH = /[#;]s:/


/** Fail unless the page shows the shell it was asked for. */
async function expectShell(page: Page, isShell2: boolean) {
  if (isShell2) {
    await expect(page.getByTestId('ShellRoot')).toBeVisible()
    await expect(page.getByTestId('RootLandscape-RootStack')).toHaveCount(0)
  } else {
    await expect(page.getByTestId('RootLandscape-RootStack')).toBeVisible()
    await expect(page.getByTestId('ShellRoot')).toHaveCount(0)
  }
}


describeMobileAndDesktop('Panel hashes', (ff) => {
  test.beforeEach(async ({page}) => {
    await homepageSetup(page)
    await setIsReturningUser(page.context())
  })


  test('the old shell: Notes and Navigation write their tokens, each closes only its own', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page)
    await expectShell(page, false)
    await page.getByTestId('control-button-notes').click()
    await expect(page.getByTestId('NotesPanel')).toBeVisible()
    await expect(page).toHaveURL(NOTES_HASH)

    await page.getByTestId('control-button-navigation').click()
    await expect(page.getByTestId('NavTreePanel')).toBeVisible()
    await expect(page).toHaveURL(TREE_HASH)
    await expect(page).toHaveURL(NOTES_HASH)

    await page.getByTestId('control-button-navigation').click()
    await expect(page).not.toHaveURL(TREE_HASH)
    await expect(page).toHaveURL(NOTES_HASH)
    await page.getByTestId('control-button-notes').click()
    await expect(page).not.toHaveURL(NOTES_HASH)
  })


  test('the old shell: a cold link opens Notes', async ({page}) => {
    await openLinkCold(page, `${HOME_MODEL}#i:`)
    await expectShell(page, false)
    await expect(page.getByTestId('NotesPanel')).toBeVisible()
    await expect(page).toHaveURL(NOTES_HASH)
  })


  test('shell2: the path dropdown and Notes write their tokens, each closes only its own', async ({page}) => {
    await returningUserVisitsHomepageWaitForModel(page, SHELL2)
    await expectShell(page, true)
    // The path's dropdown opens on the tree, whose token is `n`.
    await page.getByTestId('TopBar2-PathButton-model').click()
    await expect(page.getByTestId('PathDropdown')).toBeVisible()
    await expect(page).toHaveURL(TREE_HASH)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('PathDropdown')).toHaveCount(0)
    await expect(page).not.toHaveURL(TREE_HASH)

    // A phone's Notes is in the More menu (PanelHost.spec.ts).
    if (ff.isMobile) {
      await page.getByTestId('TopBar2-More').click()
      await page.getByRole('menuitem', {name: 'Notes'}).click()
    } else {
      await page.getByTestId('TopBar2-Notes').click()
    }
    await expect(page.getByTestId('NotesPanel')).toBeVisible()
    await expect(page).toHaveURL(NOTES_HASH)

    await page.getByTestId('TopBar2-PathButton-model').click()
    await expect(page).toHaveURL(TREE_HASH)
    await expect(page).toHaveURL(NOTES_HASH)
    await page.keyboard.press('Escape')
    await expect(page).not.toHaveURL(TREE_HASH)
    await expect(page).toHaveURL(NOTES_HASH)
  })


  test('shell2: cold links open Notes and the search results', async ({page}) => {
    await openLinkCold(page, `${HOME_MODEL}${SHELL2}#i:`)
    await expectShell(page, true)
    await expect(page.getByTestId('NotesPanel')).toBeVisible()
    await expect(page).toHaveURL(NOTES_HASH)

    await openLinkCold(page, `${HOME_MODEL}${SHELL2}&q=together#s:`)
    await expectShell(page, true)
    await expect(page.getByTestId('PathDropdown')).toBeVisible()
    await expect(page).toHaveURL(SEARCH_HASH)
  })
})
