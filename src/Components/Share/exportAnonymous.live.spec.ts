import {expect, test} from '@playwright/test'
import {clickGate, dismissLoadSnackbar} from '../../tests/e2e/export'
import {resetGlbLogs, waitForGlbLog} from '../../tests/e2e/glbLogs'
import {
  HTTP_UNAUTHORIZED,
  CACHE_HIT_AFTER_READY_MS,
  LIVE_TEST_TIMEOUT_MS,
  openLiveModel,
  opfsContainers,
  reloadLiveModel,
  requireLive,
  setReturningVisitor,
  waitForArtifactWritten,
  skipAllWithoutTarget,
} from '../../tests/e2e/live/liveSession'


/**
 * Live smoke, anonymous visitor: §8 step 2's anonymous arm, step 3's
 * no-token probe, and the cache half of steps 4 and 9 that needs no
 * account. Needs only `LIVE_BASE_URL`, so these are also the specs that run
 * against a local build to prove the selectors (design/new/live-browser-smoke.md
 * §"What ran where").
 */
// How long the anonymous gate check waits for the GLB artifact to land
// before clicking. The writer's own budget in liveSession.ts is the same
// order; past it the button would still read "Preparing GLB…".
const ARTIFACT_SETTLE_MS = 120_000


test.describe('Live smoke: anonymous', () => {
  skipAllWithoutTarget()

  test('Export is gated for an anonymous visitor, and its help leads to login (step 2)', async ({page, context}, testInfo) => {
    test.setTimeout(LIVE_TEST_TIMEOUT_MS)
    const {target} = requireLive(testInfo)
    await setReturningVisitor(context, target)
    await openLiveModel(page)

    // Since Share#1964 the Save dialog opens for an anonymous visitor, on
    // its Export tab, and Export GLB is the gate. Until that deploys, the
    // hourly prod run still meets the older shape (#1838: Save itself gated),
    // so both are accepted. Drop the `gated-save` branch once #1964 is live.
    if (await page.getByTestId('gated-save').count() > 0) {
      await clickGate(page, 'gated-save')
      await expect(page.getByTestId('gated-help')).toContainText('Log in to one of your connectors')
    } else {
      await page.getByTestId('control-button-save').click()
      await expect(page.getByTestId('export-section')).toBeVisible()
      // Settle the tab before clicking the gate, as the other export specs
      // do: the GLB artifact landing re-lays the tab out under the gate (its
      // label and size line), and the "Loaded" snackbar paints above the
      // dialog. Either one, arriving between clickGate's hit test and its
      // click, took the click — live run 46487945291 saw the same gate node
      // with no click on it. Read off the button, not
      // waitForArtifactWritten, which skips without OPFS and would drop this
      // gate check on WebKit and mobile-iphone (Codex on Share#2398). With no
      // OPFS no artifact arrives, so there is nothing to wait for.
      if (await page.evaluate(() => typeof navigator.storage?.getDirectory === 'function')) {
        await expect(page.getByTestId('export-glb-button')).toHaveText('Export GLB', {timeout: ARTIFACT_SETTLE_MS})
      }
      await dismissLoadSnackbar(page)
      // Counted on the node itself, so a failure below can say whether the
      // click reached the gate, and whether the gate is still that node
      // (mobile-pixel, live runs 46076192823 and 46473994136: no help, and
      // nothing said why).
      await page.getByTestId('gated-export-anonymous').evaluate((el) => {
        el.setAttribute('data-smoke-gate', 'clicked-0')
        let clicks = 0
        el.addEventListener('click', () => el.setAttribute('data-smoke-gate', `clicked-${++clicks}`))
      })
      await clickGate(page, 'gated-export-anonymous')
      try {
        await expect(page.getByTestId('gated-help')).toContainText('Log in to export')
      } catch (err) {
        const state = await page.evaluate(() => {
          const gate = document.querySelector('[data-testid="gated-export-anonymous"]')
          const button = document.querySelector('[data-testid="export-glb-button"]')
          const box = gate?.getBoundingClientRect()
          const atCentre = box ? document.elementFromPoint(box.x + (box.width / 2), box.y + (box.height / 2)) : null
          const cover = atCentre === null || gate === null || gate.contains(atCentre) ? 'the gate' :
            `${atCentre.tagName}${atCentre.getAttribute('data-testid') ? `[${atCentre.getAttribute('data-testid')}]` : ''}` +
            `.${String(atCentre.className).split(' ')[0]}`
          return `gate ${gate === null ? 'gone' : `present, ${gate.getAttribute('data-smoke-gate') ?? 'a NEW node (remounted)'}`}; ` +
            `at its centre now: ${cover}; ` +
            `button "${button?.textContent?.trim() ?? 'none'}"; popovers ${document.querySelectorAll('.MuiPopover-root').length}; ` +
            `dialogs ${document.querySelectorAll('[role="dialog"]').length}; focus ${document.activeElement?.tagName ?? 'none'}`
        })
        throw new Error(`${(err as Error).message}\n\nAfter the click: ${state}`)
      }
    }
    await page.getByTestId('gated-help-action').click()
    await expect(page.getByTestId('login-with-github')).toBeVisible()
  })

  test('pro-module answers a request with no token 401, and no module (step 3)', async ({request}, testInfo) => {
    const {target} = requireLive(testInfo, {functions: true})
    const response = await request.get(`${target.baseUrl}/.netlify/functions/pro-module?name=glbExport`)
    expect(response.status()).toBe(HTTP_UNAUTHORIZED)
    // The handler's own phrase, not just the status: Netlify answers some
    // statuses itself (design/new/netlify-functions-testing.md §"Live smoke").
    const body = await response.text()
    expect(JSON.parse(body).error).toBe('missing_auth0_token')
  })

  test('the GLB cache is written gzipped and hit on reload (steps 4 and 9, cache half)', async ({page, context}, testInfo) => {
    test.setTimeout(LIVE_TEST_TIMEOUT_MS)
    const {target} = requireLive(testInfo)
    await setReturningVisitor(context, target)
    const glbLogs = await openLiveModel(page)
    await waitForArtifactWritten(page, glbLogs)

    // The control for exportNoCompressionStream.live.spec.ts: with the
    // engine's own CompressionStream the artifact is the v3 gzipped
    // container, so a v2 there can only be the fallback.
    expect(await page.evaluate(() => typeof CompressionStream)).toBe('function')
    const containers = await opfsContainers(page)
    expect(containers.length).toBeGreaterThan(0)
    expect(containers.map((c) => [c.version, c.codec])).toEqual(containers.map(() => [3, 'gzip']))

    resetGlbLogs(glbLogs)
    await reloadLiveModel(page)
    await waitForGlbLog(glbLogs, 'cache HIT', CACHE_HIT_AFTER_READY_MS)
  })
})
