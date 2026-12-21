# Where an app's code lives

**Status: comparison, 2026-12-20. The general choice is undecided; Railing is the first app outside this repo.** Track `apps-t300` ([#2225](https://github.com/bldrs-ai/Share/issues/2225)) owns the bridge and the sandbox this depends on; see [apps-t300.md](../tracks/apps-t300.md).

An app is a page that Share shows in the Apps drawer's iframe and talks to over a message port (`src/Components/Apps/`). The page can come from three places. The Railing app is the case that raised the question. It was first written in this repo and now lives in [bldrs-ai/aec-tools](https://github.com/bldrs-ai/aec-tools), a toolbench of such apps, served from that repo's own origin (GitHub Pages).

## The three options

| | In the Share repo | Separate repo in bldrs-ai | Third-party repo |
|---|---|---|---|
| Where it's served from | Share's own site, same origin | A Bldrs-controlled host: its own Netlify site, or built and copied into Share's deploy | Its own host, e.g. GitHub Pages |
| Isolation headers | No issue | No issue today (see below) | No issue today (see below) |
| Trust | Reviewed like any Share code | First-party, reviewed by the same people | Unreviewed code; what it may do rests on its permissions |
| Permissions | Can be implicit | Should be declared, but can be granted broadly | Must be declared per app and enforced |
| Adding an app | A pull request to Share | A new repo plus a registry entry | A registry entry or manifest URL |
| Release cadence | Ships with Share's deploys | Its own, unless copied into Share's deploy | Whenever its author publishes |
| CI, secrets, shared actions | Share's own | The org's shared actions and secrets are available | None of Bldrs'; the author's own |
| Breakage | Caught by Share's tests | Can be caught: Share's CI can run against the app, or the app's CI against Share | Bridge changes can break it silently; needs a versioned bridge |
| Tests | Share's Jest and Playwright runs | The app's own, with the option of a cross-repo run | The app's own; Share tests the bridge against a stand-in |
| Shared code | Can import Share modules | Bridge, plus an org package if one is published | Bridge only, or a small public client library |
| Works offline or in previews | Yes | Yes if copied into the deploy; otherwise only if its host is reachable | Only if its host is reachable |
| Who can build one | People with access to Share | Org members | Anyone |
| Cost to Share's repo | Every app adds code, tests and CI time | One registry entry | One registry entry |
| Best for | Core tools and the reference example | Bldrs' own apps that shouldn't weigh on Share | Niche or customer-specific tools |

## The choice inside the middle option

A separate bldrs-ai repo can be served two ways:

- **Copied into Share's deploy at build time.** At runtime it behaves like the first column: same origin, works in deploy previews. Its releases are tied back to Share's.
- **Served from its own origin.** Releases are independent, and it exercises the same origin check and permissions a third-party app needs.

## Isolation headers

Share's pages send `Cross-Origin-Opener-Policy: same-origin-allow-popups` and no `Cross-Origin-Embedder-Policy` (`netlify.toml`; the Google Picker iframe is why). With no embedder policy, a cross-origin app page loads in the Apps iframe without any header of its own, so a static host such as GitHub Pages works.

Checked on 2026-12-20 in the Playwright build: the Railing page, served as `https://bldrs-ai.github.io/aec-tools/railing/` by a route in the test, loaded in the drawer, solved, and opened its piece in the viewer. This was the test build and a routed origin, not production and the live Pages site.

If Share ever turns an embedder policy on, every app outside its origin needs a matching header or a credentialless frame. That is a cost of turning it on, to be counted then.

## What the bridge has

- **Origin.** The host posts the port to the frame with the registry entry's URL as the target origin (`AppsMessagesHandler.js`), so only a page of that origin can receive it. Every message on the port then comes from that app, and no per-message origin check is needed. The app accepts the port from whatever page embeds it: all it sends back is what the user asked to show.
- **Permissions.** A registry entry lists what its app may do (`permissions` in `AppsRegistry.json`), and the host refuses anything else. `openModel`, which replaces the open model, is the first and only one. Its reply is the load's outcome, not the navigation's: `{ok: true}` only once the new model is on screen, and a fixed reason when the load fails or does not finish in a minute (`openedModelOutcome.js`). The two older reads (`getLoadedFile`, `getSelectedElements`) are open to every registry app; they should move behind permissions before an unreviewed app is listed.
- **The app's own manifest is not trusted.** aec-tools apps carry an `app.json` with the permissions they want. Share grants from its own registry entry only.

## What it still lacks

- A version number on the bridge, so a change to it can't break an outside app silently.
- Permissions on the two reads, as above.
- A way to add an app without a pull request to Share (a manifest URL).

## Examples to keep

One of each is useful in general. The Event Logger (`public/widgets/event-logger.html`) is the in-repo example and the stand-in Share's own tests drive the bridge with (`Components/Apps/AppOpenModel.spec.ts`). Railing is the example outside the repo; its own tests live with it.
