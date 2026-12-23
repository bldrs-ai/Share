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

## What a registry entry says

One entry in `AppsRegistry.json` per app, reviewed in this repo:

| Field | Meaning |
|---|---|
| `appName` | The app's key inside Share. Test ids, the pinned-apps list and the running list key on it. Never shown when the entry has a `name`. |
| `id` | The app's short name in a link (`#apps:railing`): lower-case letters, digits and hyphens, unique in the registry, and never a `/`. Once shared it is not renamed. |
| `name` | The name shown in the listing, the app's header and its labels. |
| `description` | One line on what the app does, shown on its row and matched by the search. |
| `action` | The page the frame loads. The row's source line is derived from it (`appInfo.js#appSource`): "Built in" for Share's own origin, `owner/repo` for a GitHub Pages project site, the host otherwise. |
| `icon` | A square image, usually on the app's own origin. If it is missing or fails to load, the tile shows the app's initial (`AppIcon.jsx`). |
| `permissions` | What the app may do, as above. The row names each grant it has words for ("Opens models"). |

## An app's link

The `apps` token says Apps is open, which apps run, and where each one is:

| Link | Means |
|---|---|
| `#apps:` | The listing, nothing running. |
| `#apps:railing` | Railing is open. |
| `#apps:railing~across=7_up=12` | Railing is open, in the state it reported. |
| `#apps:railing~across=7_up=12,events` | The same, with the Event Logger running beside it. |
| `#apps:,events` | The listing, with the Event Logger running. |

Entries are separated by `,`. The first is the app Apps is open on, empty for the listing; the rest are the other running apps in the order they were opened. An entry is the app's `id`, then optionally `~` and the app's state. `appsLink.js` holds the grammar, both ways.

The slice reads the token when the page starts (`AppsSlice`, `appsListState.js#findApp`), so every listed app is running and the first is open, in either shell. From then on the token follows the store through the page's panel-hash table (`app/panelHashTable.js`, the entry's `value`): opening an app, Back, Stop, an app reporting its state and closing Apps each update it. An id is matched whatever its case, the `appName` is accepted too, and an entry that names no listed app is dropped, so a link to one alone opens the listing. Closing Apps removes the whole token; the apps keep running in the page, and the link names them again when Apps opens.

### An app's state

The state is the app's own: text of at most 512 characters that only the app reads. The app reports it over the bridge (`{action: 'setState', state}`), Share keeps it per running app (`AppsSlice#appStates`), writes it into the link percent-encoded (but for `=`), and hands it back on the port as the app's page starts (`{action: 'state', response: {state}}`, after `theme`; also in reply to `getState`). Share never reads into it. The page may start because a link was opened, because the app was reloaded, or because the old shell, which mounts only the open app's frame, came back to it; in each case the app is where it was.

Three rules keep the link usable:

- **A state change is not a history step.** Which app is open is one (`appsListState.js#appsHashStep`, the hook's `stepKey`); a state change rewrites the current entry in place, so Back doesn't walk keystrokes.
- **Reports settle before they are written.** An app reports as its fields are typed into. The channel waits 300 ms after the last report before it reaches the store, since Safari refuses `history.replaceState` past 100 calls in 30 seconds. A frame that goes away flushes what is waiting.
- **A state is refused whole or kept whole.** A report that is not a string, or is too long, gets `{ok: false, error: 'unsupported state'}` and the earlier state stays. A link's state over the limit is dropped and its app still opens.

A state is input from a link anyone can edit, so an app parses it as untrusted text. It is also in the URL, which is logged and shared: an app must not put anything private in it. The apps listed today hold only their own inputs.

The id is a registry field so the link stays short for the apps the drawer lists. An app that is not in the registry cannot be opened by a link today. The form reserved for it is the app's repo path, `#apps:<owner>/<repo>/<app>` (for the toolbench, `bldrs-ai/aec-tools/railing`): an id never holds a `/`, so the two cannot collide. Opening one needs what "What it still lacks" lists first (a manifest to read the entry from, and a decision on what an unreviewed app may do), so today such a link opens the listing.

## An app's live model

An app that makes a model can keep it in the viewer, following the app's inputs (Share#2665). The app sends `openModel` with `live: true`; without it `openModel` is the one-off hand-over it was, stored on the device as a dropped file is.

- **The address names the app.** The page goes to `/share/v/app/<id>/<name>.<ext>` (`routes/localOnly.ts#APP_MODEL_ROUTE`, `routes.ts#processAppModel`), with the app open in the hash as usual. Nothing is stored and no recents entry is made: the app makes the model again from its state, which is in the link, so the address opens for anyone. Share's own Share dialog is offered for it, ungated, where a local-only file's is not.
- **The page holds the newest model, one per app** (`Components/Apps/appModels.js`, an owner with the page's lifetime). A load of the address takes it from there (`CadView` passes it to the loader as `source.file`), and waits for it when there is none: a link opened cold starts the app, the channel asks it (`{action: 'modelWanted'}`, sent after `state`), and the app answers with its `openModel`. The address alone, with no `apps:` term, starts the app too. An app that isn't listed, may not open a model, or makes nothing in 30 seconds ends the load with a dialog that says so.
- **The link keeps the app's term while the model shows**, Apps open or not, the app running or stopped from its menu (`appsListState.js#isAppsInLink`, `#liveModelApp`; `AppsSlice#closeRunningApp` keeps that app's state): the model is made from the app's state, so a link copied with Apps closed must still hold it. Opened, such a link shows Apps open, since the app has to run. A live model's file name is limited to letters, digits, `.`, `_` and `-`, because it is a segment of the address.
- **A change made while another model shows goes back to the app's address**, and closes any session the workspace kept for it first (`openGeneratedModel.js#routeToAppModel`): a kept session would show the scene of the model before. An app's state must hold every input its model is made from, or a recipient's copy differs; the Event Logger's holds its pyramid height for that reason.
- **An in-place update keeps the view** (`routes/modelOpen.ts#isInPlaceUpdate`): the camera stays where the user has it instead of being framed again, the loading dimmer stays off, and the last frame is held over the canvas until the new model is drawn (`viewer/heldFrame.js`), because a run of the session starts from an empty root. So an edit reads as a change to the model. The held frame comes down by itself after 5 s if no model is placed.
- **A change replaces the model in place.** The first showing is a navigation, so one step Back returns to the model that was open. After that the page is already on the address, so `showAppModel` bumps `appModelReloads` and `Share.jsx`, the one writer of `modelPath`, sets a copy of the route result. The copy keeps its open number (`routes/modelOpen.ts#sameOpenAgain`), so an edit is not a new open in any count, makes no history entry, and loads without the status bar's lines (`privacy/analytics.js#isQuietModelLoad`).
- **One transfer at a time.** The reply to `openModel` is the load's outcome, so an app waits for it before sending the next and sends only the newest (the aec-tools kit's `liveModel` does this, and gives the app a status to show: updating, live, failed).
- **The host says it can.** As a channel opens, Share sends `{action: 'capabilities', response: {liveModel: true}}` before `state` (`AppsMessagesHandler.js#HOST_CAPABILITIES`). A Share from before this would take a live `openModel` as a plain one and store a file per edit, so the kit sends one only to a host that announced it.
- **The app's switch decides when.** Railing starts with "Live in viewer" off, so opening the app never replaces the user's model unasked. The switch is part of the app's state, so a link made with it on shows the piece at once.

What it does not do yet: an update rebuilds the scene, so the tree and Properties close and the camera stays where it is; the model is counted as a hosted one in analytics; only `obj` is accepted; and nothing shows progress in the viewer during an update beyond the app's own status, which is enough for the small models apps make today.

## Pins

A row's pin keeps an app at hand, per browser (`pinnedApps.js`, localStorage). A pinned app is listed first, in both shells and on a phone, and on a desktop it gives a closed Apps its bar: the old shell's rail (`AppsRail.jsx`) and the new shell's app bar (`AppsDrawer.jsx#AppBar`), each docking pinned apps and then running ones. Unpinning the last app removes the bar. The rules are one set of pure functions (`appsListState.js`: `listedApps`, `dockedApps`, `hasPinnedApps`, `isAppsRailShown`), the user's actions another (`appsActions.js`), and both shells draw the same list (`AppsList.jsx`).

## Theme

The host tells an app Share's theme, `day` or `night`, on the port: `{action: 'theme', response: {mode}}` as the channel opens and again on each change, and the same shape in reply to `getTheme`. "System" is never sent; Share has resolved it. The message is information: the host styles nothing inside the frame, so an app may follow it, keep its own look, or let its user override it. The toolbench kit (bldrs-ai/aec-tools, `kit/`) follows it by default, with a stored override and an author's lock winning over it. The in-repo Events Logger follows it by hand.

## For app authors

The author-facing guide, with the bridge's messages, the kit's styles and how to run and publish an app, is [apps/README.md in bldrs-ai/aec-tools](https://github.com/bldrs-ai/aec-tools/blob/main/apps/README.md). This file stays the record of Share's side: where an app's code lives, what the host enforces and why.

## What it still lacks

- A link that keeps the running apps while Apps is closed (the token goes with the drawer today).
- A version number on the bridge, so a change to it can't break an outside app silently. `capabilities` covers additions; a breaking change still has no signal.
- Permissions on the two reads, as above.
- A way to add an app without a pull request to Share (a manifest URL).

## Examples to keep

One of each is useful in general. The Event Logger (`public/widgets/event-logger.html`) is the in-repo example and the stand-in Share's own tests drive the bridge with (`Components/Apps/AppOpenModel.spec.ts`). Railing is the example outside the repo; its own tests live with it.
