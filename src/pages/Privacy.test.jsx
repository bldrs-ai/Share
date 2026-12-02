import fs from 'fs'
import path from 'path'
import React from 'react'
import {render} from '@testing-library/react'
import {HelmetThemeCtx} from '../Share.fixture'
import Privacy from './Privacy'


// The policy has two copies: this page (the SPA's /privacy route, BaseRoutes.jsx)
// and the marketing site's (/privacy/, which wins on bldrs.ai and is the one
// search and the About dialog's link reach).
const MARKETING_POLICY = path.join(__dirname, '../../marketing/src/app/privacy/page.tsx')


/**
 * The marketing source reduced to the text it renders: JSX comments and
 * tags dropped, whitespace collapsed.
 *
 * @return {string}
 */
function marketingPolicyText() {
  return fs.readFileSync(MARKETING_POLICY, 'utf8')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
}


/**
 * @param {Function} getByText from render
 * @param {string} heading the paragraph's bold lead
 * @return {string} the paragraph's text, whitespace collapsed
 */
function paragraph(getByText, heading) {
  return getByText(heading, {selector: 'strong'}).closest('p').textContent.replace(/\s+/g, ' ').trim()
}


describe('Privacy', () => {
  it('renders', () => {
    const {container, getByText} = render(<Privacy/>, {wrapper: HelmetThemeCtx})
    const title = getByText('Privacy Policy')
    expect(title).toBeInTheDocument()
    expect(container).toMatchSnapshot()
  })

  // design/new/analytics-consent.md: no Google Analytics in the browser, and
  // what is measured instead, said plainly.
  it('says there is no in-app tracking, and what each always-on report carries', () => {
    const {getByText} = render(<Privacy/>, {wrapper: HelmetThemeCtx})
    const loads = paragraph(getByText, 'How models load.')
    // codex on #2414: no third-party analytics code; our own reporting code is
    // described, and keeps the visitor id ("Counting visits").
    expect(loads).toMatch(/There is no Google Analytics tag or other third-party analytics code in the app/)
    expect(loads).toMatch(/never includes a model’s name, path, web address or contents/)
    expect(loads).toMatch(/the only model it names is one of our own sample models/)
    expect(loads).toMatch(/lives only while the page is open/)
    // design/new/analytics-consent.md §"The visitor id" (owner, 2026-12-01):
    // what it is, what it's never used for, its lifetime, the opt-out and GPC.
    const visits = paragraph(getByText, 'Counting visits.')
    expect(visits).toMatch(/a random number this site keeps in your browser/)
    expect(visits).toMatch(/never for advertising/)
    expect(visits).toMatch(/Our servers never keep it with your account/)
    // The funnel steps and the Stripe link (owner, 2026-12-01; §"The funnel").
    expect(visits).toMatch(/reach a free-use limit, sign in, or click through to checkout/)
    expect(visits).toMatch(/never your account, sign-in method or email/)
    expect(visits).toMatch(/passed to our payment provider, Stripe, with your payment/)
    expect(visits).toMatch(/not allowed to use them for its own purposes/)
    expect(visits).toMatch(/replaced with a new, unrelated one after 13 months/)
    expect(visits).toMatch(/“Count my visits” in the Profile menu, which deletes the ID/)
    expect(visits).toMatch(/Global Privacy Control, no ID is kept/)
    // design/new/account-usage.md: per-account records, what they hold, how
    // long, the opt-out, and that limit records stay.
    const account = paragraph(getByText, 'Your account’s usage.')
    expect(account).toMatch(/kept with your account/)
    expect(account).toMatch(/never includes a model’s name, path, web address or contents/)
    expect(account).toMatch(/run and improve the service/)
    expect(account).toMatch(/kept for 13 months/)
    expect(account).toMatch(/“Use my usage to improve Bldrs” in the Profile menu/)
    expect(account).toMatch(/free-use limit are kept either way/)
    const limits = paragraph(getByText, 'Free-use limits.')
    expect(limits).toMatch(/used only to apply the free allowance/)
    // What the limit records actually keep (record-load.js stores the model's
    // key and time), and that error reports can carry the page address.
    expect(limits).toMatch(/which model, and when/)
    const errors = paragraph(getByText, 'Error and reliability reports.')
    expect(errors).toMatch(/that page address includes where the model is/)
    // Share#2034: what a failed sign-in adds, and the account id on the
    // browser's own error reports (src/Auth0/reportAuthFailure.js).
    expect(errors).toMatch(/the step that failed, the reason our sign-in provider \(Auth0\) gave and its tracking ID/)
    expect(errors).toMatch(/Error reports carry your account ID .* when you’re signed in/)
    expect(errors).toMatch(/sign-ins that were cancelled or turned back by step and reason only/)
  })

  it('says the same about telemetry as the marketing copy', () => {
    const {getByText} = render(<Privacy/>, {wrapper: HelmetThemeCtx})
    const marketing = marketingPolicyText()
    for (const heading of ['Error and reliability reports.', 'How models load.', 'Counting visits.', 'Your account’s usage.',
      'Free-use limits.']) {
      expect(marketing).toContain(paragraph(getByText, heading))
    }
  })
})
