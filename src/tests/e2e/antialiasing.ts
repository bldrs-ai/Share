import {Page} from '@playwright/test'


/**
 * Start this page's viewer with antialiasing's real default
 * (src/viewer/display/antialiasMode.js#DEFAULT_ANTIALIASING). The Playwright
 * build starts with both methods off unless a spec opts in
 * (`ANTIALIASING_IS_OPT_IN`, tools/esbuild/vars.playwright.js), so call this
 * before the first `goto` in a spec about the default.
 *
 * @param page
 */
export async function withAntialiasing(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as {__bldrsAntialiasingOptIn: boolean}).__bldrsAntialiasingOptIn = true
  })
}
