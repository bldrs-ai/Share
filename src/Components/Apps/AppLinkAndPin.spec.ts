import {Locator, Page, expect, test} from '@playwright/test'
import {FormFactor, describeMobileAndDesktop} from '../../tests/e2e/formFactor'
import {
  answerToolbenchesEmpty,
  homepageSetup,
  openLinkCold,
  setIsReturningUser,
  visitHomeModelWithoutServiceWorker,
} from '../../tests/e2e/utils'


/**
 * A link to an open app, and pinning an app, in both shells and on both
 * form factors (Share#2663). One suite body run per shell, since the two
 * are peers over the same actions and conditions
 * (Components/Apps/appsActions.js, appsListState.js): what differs is only
 * how Apps is reached and what each shell names its views, which the
 * `Shell` table below holds.
 *
 * The app opened is the in-repo Events Logger (id `events`), served by the
 * build itself; Railing, which lives on another origin that homepageSetup
 * blocks, is only pinned and listed, never opened.
 */

const HOME_MODEL = '/share/v/p/index.ifc'
const APP = 'ExampleApp'
const APP_ID = 'events'
const APP_TITLE = 'Events Logger'
const OTHER = 'Railing'
const OTHER_TITLE = 'Railing'
// The link's `apps` value lists the open app first, then the others that
// run (Apps/appsLink.js): `apps:events`, `apps:events~<state>`, and
// `apps:,events` for the listing with the app running behind it.
const APP_LINK = /[#;]apps:events([~,;]|$)/
const LISTING_LINK = /[#;]apps:([,;]|$)/
const RUNNING_BEHIND_LISTING_LINK = /[#;]apps:,events(;|$)/
const NO_APPS_LINK = /^[^#]*(#(?!(.*;)?apps:).*)?$/


interface Shell {
  name: string
  search: string
  /** The row test id prefix of this shell's listing */
  rows: string
  /** The Apps bar, and a docked app's button on it */
  bar: string
  docked: (appName: string) => string
  /**
   * The open app's Back button. By its place, not its name, in the old
   * shell: MUI's Tooltip moves a button's name into the tooltip while it
   * shows, which it does when a reload leaves the pointer over the button.
   */
  back: (page: Page) => Locator
  openApps: (page: Page, ff: FormFactor) => Promise<void>
  closeApps: (page: Page, ff: FormFactor) => Promise<void>
}


const SHELLS: Shell[] = [
  {
    name: 'old shell',
    search: '',
    rows: 'AppsListing',
    bar: 'AppsRail',
    docked: (appName) => `apps-rail-open-${appName}`,
    back: (page) => page.getByTestId('AppPanel-Header').getByRole('button').first(),
    openApps: async (page) => {
      await page.getByTestId('control-button-apps').click()
    },
    closeApps: async (page) => {
      await page.getByTestId('control-button-apps').click()
    },
  },
  {
    name: 'new shell',
    search: '?feature=shell2',
    rows: 'AppsDrawer',
    bar: 'AppBar',
    docked: (appName) => `AppBar-${appName}`,
    back: (page) => page.getByRole('button', {name: 'Back to apps'}),
    openApps: async (page, ff) => {
      if (ff.isMobile) {
        await page.getByRole('button', {name: 'More'}).click()
        await page.getByRole('menuitem', {name: 'Apps', exact: true}).click()
      } else {
        await page.getByRole('button', {name: 'Apps', exact: true}).click()
      }
    },
    closeApps: async (page) => {
      await page.getByRole('button', {name: 'Close Apps'}).click()
    },
  },
]


/** @return the app's own document, in whichever shell frames it */
function appDocument(page: Page) {
  return page.frameLocator('iframe[src="/widgets/event-logger.html"]')
}


/** @return a listing row's open button */
function rowButton(page: Page, shell: Shell, appName: string, title: string): Locator {
  return page.getByTestId(`${shell.rows}-App-${appName}`).getByRole('button', {name: title, exact: true})
}


/** @return the app names of the listing's rows, top to bottom */
async function listedNames(page: Page, shell: Shell): Promise<string[]> {
  const ids = await page.locator(`[data-testid^="${shell.rows}-App-"]`)
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-testid') ?? ''))
  return ids.map((id) => id.replace(`${shell.rows}-App-`, ''))
}


for (const shell of SHELLS) {
  describeMobileAndDesktop(`Apps: a link to an app, and pinning (${shell.name})`, (ff) => {
    const home = `${HOME_MODEL}${shell.search}`

    // So `page.route` can answer the toolbenches (answerToolbenchesEmpty).
    test.use({serviceWorkers: 'block'})

    test.beforeEach(async ({page, context}) => {
      await homepageSetup(page)
      await answerToolbenchesEmpty(page)
      await setIsReturningUser(context)
      await visitHomeModelWithoutServiceWorker(page, {search: shell.search})
    })


    test('the link follows the open app, and opening it cold opens that app', async ({page}) => {
      await shell.openApps(page, ff)
      await expect(page).toHaveURL(LISTING_LINK)
      await rowButton(page, shell, APP, APP_TITLE).click()
      await expect(appDocument(page).getByRole('heading', {name: 'Event Logger'})).toBeVisible()
      await expect(page).toHaveURL(APP_LINK)

      // Back to the listing: the link is on the listing, and still says the
      // app runs.
      await shell.back(page).click()
      await expect(page).toHaveURL(RUNNING_BEHIND_LISTING_LINK)

      // Someone else opens the app's link: Apps is open on the app.
      await openLinkCold(page, `${home}#apps:${APP_ID}`)
      await expect(appDocument(page).getByRole('heading', {name: 'Event Logger'})).toBeVisible()
      await expect(page.getByRole('heading', {name: APP_TITLE})).toBeVisible()
      await expect(page).toHaveURL(APP_LINK)
      // And it is running, not only shown: its row says so from the listing.
      await shell.back(page).click()
      await expect(page.getByTestId(`${shell.rows}-App-${APP}`).getByText('Running')).toBeVisible()
    })


    test('the link carries the app\'s own state, and a copy of it reopens the app there', async ({page}) => {
      await shell.openApps(page, ff)
      await rowButton(page, shell, APP, APP_TITLE).click()
      const note = appDocument(page).getByLabel('Note (kept in the link)')
      await expect(note).toHaveValue('')
      const entries = await page.evaluate(() => window.history.length)

      // The app reports its state as it is typed into; the link follows.
      await note.pressSequentially('9 up; half turn')
      await expect(page).toHaveURL(/[#;]apps:events~9%20up%3B%20half%20turn(;|$)/)
      // In place: Back does not walk the keystrokes.
      expect(await page.evaluate(() => window.history.length)).toBe(entries)

      // The copied link, opened cold: the app is open, where it was.
      await openLinkCold(page, page.url())
      await expect(appDocument(page).getByLabel('Note (kept in the link)')).toHaveValue('9 up; half turn')
      await expect(page).toHaveURL(/[#;]apps:events~9%20up%3B%20half%20turn(;|$)/)

      // The state is the running app's, not the open view's: it stays in
      // the link behind the listing, and the app comes back to it.
      await shell.back(page).click()
      await expect(page).toHaveURL(/[#;]apps:,events~9%20up%3B%20half%20turn(;|$)/)
      await rowButton(page, shell, APP, APP_TITLE).click()
      await expect(appDocument(page).getByLabel('Note (kept in the link)')).toHaveValue('9 up; half turn')
    })


    test('a link that lists an app behind the listing starts it running', async ({page}) => {
      await openLinkCold(page, `${home}#apps:,${APP_ID}~kept`)
      const row = page.getByTestId(`${shell.rows}-App-${APP}`)
      await expect(row.getByText('Running')).toBeVisible()
      await expect(page).toHaveURL(/[#;]apps:,events~kept(;|$)/)
      await rowButton(page, shell, APP, APP_TITLE).click()
      await expect(appDocument(page).getByLabel('Note (kept in the link)')).toHaveValue('kept')
    })


    test('a link naming no listed app opens the listing', async ({page}) => {
      await openLinkCold(page, `${home}#apps:not-an-app`)
      await expect(page.getByTestId(`${shell.rows}-App-${APP}`)).toBeVisible()
      await expect(page.locator('iframe[src="/widgets/event-logger.html"]')).toHaveCount(0)
      await expect(page).toHaveURL(LISTING_LINK)
    })


    test('a pinned app leads the listing and stays pinned over a reload', async ({page}) => {
      await shell.openApps(page, ff)
      expect(await listedNames(page, shell)).toEqual([APP, OTHER])
      const pin = page.getByRole('button', {name: `Pin ${OTHER_TITLE} to the Apps bar`})
      await pin.click()
      const unpin = page.getByRole('button', {name: `Unpin ${OTHER_TITLE}`})
      await expect(unpin).toHaveAttribute('aria-pressed', 'true')
      expect(await listedNames(page, shell)).toEqual([OTHER, APP])

      await openLinkCold(page, `${home}#apps:`)
      await expect(page.getByRole('button', {name: `Unpin ${OTHER_TITLE}`})).toHaveAttribute('aria-pressed', 'true')
      expect(await listedNames(page, shell)).toEqual([OTHER, APP])

      await page.getByRole('button', {name: `Unpin ${OTHER_TITLE}`}).click()
      await expect(page.getByRole('button', {name: `Pin ${OTHER_TITLE} to the Apps bar`})).toHaveAttribute('aria-pressed', 'false')
      expect(await listedNames(page, shell)).toEqual([APP, OTHER])
    })


    test('a link with another panel open too shows the one opened last', async ({page}) => {
      // The link's order is the order its author opened the panels in.
      await openLinkCold(page, `${home}#i:;apps:${APP_ID}`)
      await expect(appDocument(page).getByRole('heading', {name: 'Event Logger'})).toBeVisible()
      await expect(page).toHaveURL(APP_LINK)
    })


    if (ff.isMobile) {
      test('a phone has no Apps bar for a pinned app', async ({page}) => {
        await shell.openApps(page, ff)
        await page.getByRole('button', {name: `Pin ${APP_TITLE} to the Apps bar`}).click()
        await openLinkCold(page, home)
        await expect(page.getByTestId(shell.bar)).toHaveCount(0)
      })
    } else {
      test('a pinned app docks on the Apps bar with Apps closed, and opens from it', async ({page}) => {
        // Nothing pinned: closing Apps leaves no bar.
        await shell.openApps(page, ff)
        await shell.closeApps(page, ff)
        await expect(page.getByTestId(shell.bar)).toHaveCount(0)

        await shell.openApps(page, ff)
        await page.getByRole('button', {name: `Pin ${APP_TITLE} to the Apps bar`}).click()
        await shell.closeApps(page, ff)
        const bar = page.getByTestId(shell.bar)
        await expect(bar).toBeVisible()
        await expect(page).toHaveURL(NO_APPS_LINK)

        // The pin is the browser's: the bar is there on the next visit.
        await openLinkCold(page, home)
        await expect(bar).toBeVisible()
        await bar.getByTestId(shell.docked(APP)).click()
        await expect(appDocument(page).getByRole('heading', {name: 'Event Logger'})).toBeVisible()
        await expect(page).toHaveURL(APP_LINK)
        // The open drawer is the bar's expanded form.
        await expect(bar).toHaveCount(0)

        // Unpinned from its row: no bar once Apps closes.
        await shell.back(page).click()
        await page.getByRole('button', {name: `Unpin ${APP_TITLE}`}).click()
        await shell.closeApps(page, ff)
        await expect(bar).toHaveCount(0)
      })
    }
  })
}
