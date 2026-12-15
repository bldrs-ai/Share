# Analytics and consent

Status: owner decision, 2026-11-25 (bldrs-ai/Share#2354). **No Google
Analytics in the browser, and nothing asks for consent.** Usage and
performance are measured without anything that needs consent:

- data that carries no identifier following a browser between visits;
- data stored on the device only where a feature the user asked for needs it.

Sentry error monitoring stays on.

**Revised 2026-12-01 (owner): a first-party visitor id, under the CNIL
audience-measurement exemption, one policy in every region.** Removing the
cross-visit id took away the funnel from first arrival to upgrade: GA
counted events but not people, and nothing connected a visit to a later
one. The owner judged that a first-party id kept to the exemption's
conditions is what that funnel needs, and that it is not the cross-site
tracking or ad targeting consent rules exist for. So the reports now carry
a visitor id, with no prompt and an opt-out, everywhere
(§"The visitor id"). Everything else below still holds.

## Where the line is

Under the EU cookie rule (ePrivacy Art. 5(3)) and GDPR, what triggers consent
is not the purpose of the data, nor who receives it, nor whether it is
aggregated later. Two things trigger it:

1. **Storing or reading something on the device** (a cookie, a localStorage
   ID) that isn't strictly necessary for a feature the user asked for.
2. **An identifier that follows a person or browser across visits.** A
   pseudonymous ID such as GA's `_ga` is still personal data, and using it
   for analytics generally needs consent in the EU.

So the dividing question is whether a report carries a cross-visit
identifier or depends on device storage:

| Data | Cross-visit ID or device storage? | Footing |
|---|---|---|
| Each model load: kind of file, size range, source kind, timings, complexity, outcome | No. One random ID kept in page memory only, reset on reload | Always on, legitimate interest |
| Errors and failures (Sentry); browsers that can't run part of the app (`client-capabilities`) | No | Always on, legitimate interest |
| Signed-in usage, keyed by account (in progress, `claude/account-usage`) | The account, not the device; sign-in storage is already strictly necessary | Legitimate interest, disclosed, with a Profile opt-out |
| Free-use limits: account quotas, and the anonymous metering token (AI chat today; `claude/metering-periods` widens it) | Storage strictly necessary for the free allowance the user is using, kept only for the metering period | Necessary for the service. **Limit data is used for limits only**, plus statistics about the limits themselves |
| Interface state the user's own action sets: the News badge's last visit (`bldrs:unseen:news`: the slugs listed at the last visit, no date or time; `src/utils/unseen.js`, interface-shell.md D21) | Device storage, but no identifier: nothing in it tells one browser from another, it never leaves the device and nothing but the badge reads it | No prompt: it is what the badge needs to work, set by the user opening News, like the theme or Recents. Later channels (chats, issues) keep the same shape under their own key |
| Visits and model loads, linked per browser by the visitor id (§"The visitor id") | Yes: a random first-party id in `localStorage`, at most 13 months, never extended | CNIL audience-measurement exemption: first party, our statistics only, never shared or combined, opt-out honored, Global Privacy Control respected. Owner's decision, 2026-12-01, for every region |

Google is not the line, but it adds two things:
- France's CNIL exempts first-party, aggregate audience measurement from
  consent, and GA generally doesn't qualify.
- Consent Mode's cookieless pings send the IP and user agent to Google, and
  some regulators say that needs consent too.

That's why the always-on reports go to our own server, which forwards them
to GA4: under the visitor id since 2026-12-01 (§"The visitor id"), and
under one fixed client id for a report without one.

## The visitor id

**What it is.** A random id, `<uint32>.<unix seconds>` (GA's web client-id
shape: a random word and the second it was drawn), kept in `localStorage`
under `bldrs.visitor` by `src/privacy/visitorId.js`. It is drawn the first
time a report is sent, and only on bldrs.ai ("One origin" below), so dev,
deploy previews, unit tests and E2E store nothing.

**What it's for, and nothing else.** The page puts it in the body of the
cookieless reports (`page_visit`, `model_open_count`). The function takes it
out of the parameters and uses it as the Measurement Protocol `client_id`
in place of the fixed id, so GA counts users, returning visitors and funnels
again. It is not a GA event parameter.

**The exemption's conditions, and how each is met.** CNIL lets audience
measurement run without consent when it is strictly limited. We apply
those limits in every region:

- **First party, our statistics only.** The id is written by our page on
  our origin and read by our functions. It never goes into a third-party
  cookie or script.
- **Never combined with other processing, with one accepted exception.** It
  is never sent with an account to our servers. The account-usage reports,
  record-load, metering and Sentry don't carry it, and none of our stores
  keeps it beside an account key. The reports that carry it are anonymous:
  enums and buckets only (model-open-counts.md, and the funnel steps below).
  The exception is checkout: the id travels in Stripe Checkout's
  `client-reference-id`, so Stripe keeps it with the payment and the
  webhook sends `subscription_started` under it (§"The funnel"). The owner
  accepted that link on 2026-12-01, knowing it is the one place the id
  sits beside a customer. It stretches the exemption's "not combined"
  condition, and is the part to revisit if counsel reads it strictly.
- **Not shared for anyone else's purposes.** GA receives it only from our
  server. That request carries no cookie of Google's, no visitor IP and no
  user agent, so Google can't join it to anything of its own. The GA
  property is set so Google processes it for us only: data sharing settings
  off, Google signals off, the Data Processing Terms accepted, event data
  retention 14 months. Those settings live in GA's admin; the owner sets
  them.
- **Lifetime at most 13 months, never extended.** The draw time is part of
  the id. From the 13-month calendar anniversary of its draw
  (`visitorId.js#visitorIdExpiryS`, in UTC; a 31st ends on the shorter
  month's last day), it is replaced with a fresh one, which isn't linked
  to the old one, and the functions drop it. A visit doesn't extend it.
- **Data kept at most 25 months.** GA's retention is set to 14.
- **An opt-out that works, and is easy to find.** "Count my visits" in the
  Profile menu, signed in or not (`ProfileControl.jsx`). Turning it off deletes the id and stores `off` in its place,
  which is strictly necessary to remember the choice. Reports then go
  under the fixed id again, still counted but linked to nothing.
- **One origin.** `localStorage` is per origin, so an opt-out on bldrs.ai
  couldn't reach www.bldrs.ai or a deploy preview, both of which the report
  senders accept. The id is kept on bldrs.ai only
  (`visitorId.js#VISITOR_ID_HOSTNAMES`). Anywhere else any held one is
  deleted and reports go under the fixed id, so the opt-out there covers
  every place an id can exist.
- **Global Privacy Control is an opt-out.** With
  `navigator.globalPrivacyControl === true`, no id is drawn and any held id
  is deleted.

If storage is unavailable or throws (a private window, blocked site data),
no id is kept and reports go under the fixed id, as before 2026-12-01.

**Why GA and not our own store.** The functional result is the same; GA
already holds the history and the dashboard reads it. The difference
regulators care about is what Google may do with the data. Their rulings
against GA concerned the browser tag: Google's own cookies, the visitor's
IP and user agent, joins to Google accounts, and reuse for Google's
purposes. None of those reach Google here. That is the owner's judgment, on
2026-12-01, and the reason the property settings above are part of the
design, not optional.

**What it doesn't do yet.** The session id stays in page memory, so GA
starts a new session at each reload.

## The funnel

Under the visitor id, GA's funnel runs from first arrival to upgrade (owner,
2026-12-01). Each step is its own event, so a funnel exploration needs no
custom dimension, and none collides with account-usage's per-account `login`
and `begin_checkout`:

| Step | Event | Sent by | Fields |
|---|---|---|---|
| Visited | `page_visit` | `app/pageVisit.js`, once per page load | model-open-counts.md §"Page visits" |
| Opened a model | `model_open_count` | `app/modelOpenCount.js`, once per load | model-open-counts.md |
| Hit a limit | `funnel_limit_reached` | `Open/QuotaLimitDialog`, once per showing (once per refusal for the assistant's, a batch counting each) | `feature`, `tier` |
| Signed in | `funnel_signed_in` | `Auth0/useLoginTracking`, once per sign-in, where `login` is sent | `from` (`gate` or `none`) |
| Upgrade click | `funnel_checkout_started` | `Profile/subscriptionNav`, checkout only (a billing-portal visit is an existing customer) | `from` (the entry point) |
| Subscribed | `subscription_started` | stripe-webhook, under the visitor id read back from the Checkout Session | quotas.md §"Server-side subscription events" |

The three middle steps go through the `funnel-step` function
(`netlify/functions/funnel-step.js`, `src/privacy/funnelStepReport.js`):
page-visit's rules exactly. They are enums only, `form_factor` and the page
`session_id`, the visitor id as GA's client id, and never an account, a
sign-in method or an email. The page maps a value off a list to its
catch-all, so a new caller value is counted as `other` rather than lost.

The same shape, a kind and its enum fields, carries one more report that is
not a funnel step: the model-session events of open-t200 slice 3b
(`engine_evicted`, `model_session_restarted`), through the `session-event`
function (`netlify/functions/session-event.js`,
`src/privacy/sessionEventReport.js`, `app/sessionEvent.js`). Both functions
share one handler (`netlify/functions/_lib/enumReportFunction.js`) and one
parser (`src/privacy/enumReport.js`), and every first-party report is sent
by `app/modelOpenCount.js#sendFirstPartyReport`.

The checkout reference is `app/funnelStep.js#visitorCheckoutReference`: the
visitor id in `gaClientReference.js`'s encoding, in place of the GA cookie
id it carried before #2354. Where no id is kept (counting off, GPC, a host
other than bldrs.ai), no reference is sent and the webhook falls back to its
customer-derived id, flagged as such.

## What runs

- **No GA tag.** `privacy/analytics.js#IS_BROWSER_GA_ON` (re-exported by
  `index/ga.js`) is `false`: `setupGa` never
  injects gtag/js, for anyone. On our own GA hosts (`isOwnGaHost`: prod and
  bldrs' deploy previews) it deletes any leftover `_ga`, `_ga_*` or `_gcl_*`
  on every load, along with the `bldrs.ga.engagement` open history that
  `privacy/engagementTracking.js` kept (it now records nothing while the
  switch is off). GA ran for everyone until 2026-11, and for consenting
  visitors until 2026-11-25. The loader and its tests are kept behind the
  switch for a later opt-in.
- **The inline stub** in `public/index.html` still defines `dataLayer` and
  `gtag`, and still queues a Consent Mode default (all denied). For a
  visitor who accepted under #2051 it still queues a grant and a `config`.
  All of it is inert, since gtag/js never loads. It stays because:
  - `gtagEvent` buffers there;
  - the E2E suite reads that buffer on localhost;
  - a later opt-in would reuse it.
- **`privacy/consent.js`** (the versioned `consentLevel` cookie) and
  `analytics#isAllowed` are kept, but nothing in the UI sets the cookie
  now. A visitor who accepted under #2051 still buffers our events in the
  stub, which is harmless.
- **Always-on load reports:** `model_open_count` (#2355,
  [model-open-counts.md](model-open-counts.md)) sends one report
  per real model open, failed ones included, to `/.netlify/functions/model-open-count`:
  - the fields: kind of file, size bucket, source kind, open kind, outcome,
    timings, complexity, error counts, and a page-memory `session_id`;
  - no file name, path, URL or content id; only our own samples may carry
    a sample id;
  - the function forwards it to GA4 by Measurement Protocol under the
    report's visitor id, or a fixed client id without one.
- **The visitor id** (`privacy/visitorId.js`, §"The visitor id") on
  `model_open_count` and `page_visit`, with "Count my visits" in the
  Profile menu as its opt-out.
- **Sentry** is always on, as before.

## The About dialog

About opens on its own for a first-time visitor and from `#about:` links
(`About/hashState.js`), with one OK. Under the format list it says "Your
models stay on your device." and links the privacy policy
(`AboutDialog#PRIVACY_POLICY_HREF`, `/privacy/`, in a new tab). It offers
no choice: the one setting, "Count my visits", is in the Profile menu, for
everyone, beside the signed-in "Use my usage to improve Bldrs".

## History: what was tried, and why it went

- **#2051 (merged 2026-11-24): consent in the About dialog,** OK or Cancel.
  - Cancel meant "Test only mode": local files and samples only, with
    GitHub, Drive and link models refused.
  - About opened for every visitor without a choice. Right after the
    deploy that was everyone, and any close but OK counted as a decline.
  - Model opens on the dashboard roughly halved within the day. Part of
    that was visibility, since GA saw only consenting visitors. Part was
    real: a blocking dialog came before the first file, and a dismissal
    refused returning visitors' shared links.
- **#2354, first form: a non-blocking banner** with Decline and Accept,
  layered copy, and no close button. Built and reviewed, then dropped:
  - the owner judged that the metrics needed no consent;
  - the restriction on Decline ("tying the service to consent") was the
    weak spot under GDPR's "freely given".
- **What replaced both:** this design. No browser GA; ID-free reports for
  everyone; account-keyed usage for signed-in users; metering kept to
  metering.

The three-level slider and Global Privacy Control preset that came before
#2051's OK/Cancel are in #2051's history.

## Later (owner's call, when the question matters)

- **Anonymous retention** was the open question here. The owner chose the
  CNIL-style first-party id on 2026-12-01 (§"The visitor id"), in every
  region, so no opt-in and no region split. `IS_BROWSER_GA_ON` stays off:
  the id travels through our server, not a GA tag.

## Tests

- `src/privacy/visitorId.test.js`: the draw and its shape, reuse without
  re-stamping, replacement after 13 months, off, Global Privacy Control
  deleting a held id, storage that throws, the switch.
- `src/app/modelOpenCount.test.js`, `src/app/pageVisit.test.js`: the visitor
  id is the only storage write and the report carries it; none with
  counting off or under GPC; the session id is never stored.
- `netlify/functions/_tests/model-open-count.test.js`, `page-visit.test.js`:
  the visitor id is the client id and never a parameter; past 13 months it's
  left out and the count kept; a malformed one refuses the report.
- `Components/Profile/ProfileControl.test.jsx` and
  `Components/Profile/visitCounting.spec.ts` (desktop + mobile): "Count my
  visits" is offered signed out, off is remembered across a reload, on
  forgets it, and GPC holds it off.

- `src/index/ga.test.js`:
  - with the switch off, even a consenting visitor on prod gets no loader,
    and leftover cookies go;
  - cookie cleanup happens only on our own hosts;
  - the loader paths, run with the switch on.
- `src/privacy/consent.test.js`: the cookie and the real inline stub.
- `src/pages/Privacy.test.jsx`:
  - the policy says there's no in-app tracking, and what each always-on
    report carries;
  - the two policy copies say the same about telemetry.
- `Containers/homepageQuietLoad.spec.ts` (desktop + mobile): the homepage
  model loads with no status-bar line.
