# `apps-t300`: App sandbox + MCP bridge

> **Snapshot, 2026-11-19.** Status, progress and open decisions live in the track issue, [#2225](https://github.com/bldrs-ai/Share/issues/2225). This page changes only when the track's work items do ([tracks rubric](tracks-rubric.md) §"Docs in the repo").

**Primary:** `apps` (`apps-300` Public API + IDE, `apps-310` Bldrs Integrate). **Also serves:** `assist-310` (the in-page agent, #1659), `assist-320` (the AI-apps toolbelt), `create-310` (agent write tools, #1919). **Related tracks:** `assist-t300` (the agent runtime that calls these tools), `create-t300` (the edit substrate that write tools append to). Was T11.

## Why

The viewer's operations should be one contract that every consumer drives: the in-page agent today, sandboxed toolbelt apps next, and the public API after that. Without it each consumer reaches into the viewer its own way. The prototype bot eval'd code, and `WidgetApi` bypasses the selection funnel ([ai-workspace.md](../new/ai-workspace.md) §9). The contract is MCP-shaped, so the same registry can later be served over a postMessage bridge or outside the page without being redesigned (D8).

## End state

- One typed tool registry in `src/assist/` holds the viewer's operations:
  - read tools (`model.*`);
  - view tools with undo (`view.*`);
  - sharing (`share.*`);
  - later, write tools that append to the op log (`create-310`).

  Each tool declares an approval policy.
- Sandboxed iframe apps call that registry over a postMessage bridge. The calls are limited by per-app tool grants, and the app's origin and provenance are checked.
- The same surface is reachable from outside the page, as MCP for external apps and a CLI.

## Work items

These are the sub-issues of #2225.

| Work item | What becomes possible | Evidence that proves it |
|---|---|---|
| [#1674](https://github.com/bldrs-ai/Share/issues/1674) `apps-t300`: viewer tool surface v0 | The agent can drive the remaining v0 view operations: `view.show` (unhide by refs), `view.explode`, `highlight`, `cutPlane`, `display`, `screenshot` (opt-in) and `notes.*`. It can also name a STEP occurrence unambiguously, and the registry ships in its own bundle entry. | Each tool has unit tests, and an E2E through the `?feature=assist` dev hook on desktop and mobile. The STEP ref contract has one table-driven test over the STEP fixture shapes. The build output shows `src/assist/` in its own chunk. |
| [#1386](https://github.com/bldrs-ai/Share/issues/1386) Integration in iframe does not work anymore | An embedding page can load and drive a model in Share's iframe again, which is the precondition for the sandbox bridge. | The iframe integration suite (disabled since #809) is re-enabled and passes in CI. |

Three pieces of planned work have no issue yet. They stay as lines on #2225 until someone picks them up, and become sub-issues then:
- the sandbox security model for toolbelt apps: origin isolation, tool permissions and provenance;
- the postMessage bridge from a sandboxed app to the registry;
- an external transport, so apps outside the page (an MCP server) and a CLI can reach the registry. Which transport is still an open decision on #2225.

**Landed:**
- the tool contract, the registry and its approval policy, and the v0 `model.*` / `view.*` / `share.*` tools (#1946);
- the read-only analysis tools `model.quantities`, `model.measure` and `model.spatial` (#2219).

## Toolbench sources

Apps are not only built in. A **toolbench** is a static site (bldrs-ai/bio-tools, bldrs-ai/aec-tools) that publishes `<base>apps.json` and serves each app at `<base><id>/`. Share lists the apps of the toolbenches named in `src/Components/Apps/toolbenches.js`; that list, reviewed like any change, is the trust boundary. Only bio-tools is listed; aec-tools' Railing app is a built-in entry in `AppsRegistry.json` ([app-packaging.md](../new/app-packaging.md)).

**Grant rule.** A manifest's `permissions` are what the app **requested**; what it is **granted** is only what Share says: its `AppsRegistry.json` entry for a built-in, and for a toolbench app the source's `grants` in `toolbenches.js`, keyed by app id. bio-tools is granted nothing. A toolbench publishing a new manifest therefore can't give itself anything. There are two grants: `openModel` and `readModel` (`getLoadedFile`, `getSelectedElements`), so a bio-tools app can neither replace the open model nor learn about it. What each grant allows, the refusal shapes and when a hidden or declined app is refused are in [app-packaging.md](../new/app-packaging.md) §"Permissions".

**Lazy rule.** Share fetches a toolbench's `apps.json` only when there is a reason to show a toolbench app, never on a plain page load. A toolbench is a third-party host (github.io today), so each fetch tells it the visitor's IP; the owner's decision is that a visitor who never opens Apps sends nothing there, the same stance as [analytics-consent.md](../new/analytics-consent.md) (no third-party request the visitor didn't ask for). The three reasons, as plain functions in `toolbenchTriggers.js#shouldLoadToolbenchApps`: (1) the Apps panel (old shell) or drawer (shell2) is open; (2) the page's `apps:` link names an app that is not a built-in; (3) a pinned app (`pinnedAppNames`, persisted locally) is not a built-in, so a docked toolbench app still comes back after a reload. All three go through one idempotent loader, `toolbenchActions.js#ensureToolbenchApps`: the first trigger starts the fetch and sets `AppsSlice#toolbenchStatus` to `loading` synchronously; later triggers see `loading` or `loaded` and do nothing, so repeated opens, a hash and a pin make one request per source per page. A load where every source failed is `failed` and is retried by the next open of the Apps UI, never in a loop. While loading, the listing shows the built-ins at once plus a "Loading more apps..." line; A link's toolbench app waits for the list (`AppsSlice#pendingAppLinks`, which keeps it in the URL meanwhile) and opens, with its state, when the list arrives, unless the user has picked something else; a name no list has, or any waiting name when every list fails, is dropped.

**Flow.** `useToolbenchApps` (mounted once in `app/PageConnectors`, a connector only) evaluates the trigger and calls `ensureToolbenchApps`, which runs `toolbenchActions.js#loadToolbenchApps`: fetch each source's `apps.json` (no credentials, 8 s timeout), validate it, and store the result in `AppsSlice#toolbenchApps`. `appsListState.js#mergeApps` merges the built-ins and the toolbench apps for every listing, bar and link, so the shells can't disagree. A source that fails is left out, silently to the user; the built-ins stay.

**Manifest contract** (`toolbenchManifest.js`; the toolbench builds `dist/apps.json` as `[{id, ...app.json}]`):

| Field | Rule |
|---|---|
| `id` | the app's folder, `[a-z0-9][a-z0-9_-]*` |
| `name` | required; becomes the entry's `appName`, the key in `#apps:`, pins and rows. A name already taken is listed as `Name (source)`; a second collision is dropped |
| `description`, `icon` | optional; `icon` is a path inside the app's folder |
| `entry` | a path inside the app's folder, default `index.html`; nothing that leaves the folder or the origin |
| `bridge` | the bridge version; only `1` is listed, any other is skipped |
| `permissions` | strings, carried on the entry as `requested`; grants nothing (see the grant rule above) |

A bad manifest is skipped and counted; the rest of the list stands. `base` must be https. The entry is `{id, appName, description, action: base + id + '/' + entry, icon, image, source, permissions, requested, bridge}`; `permissions` is Share's grant, and an `id` already taken is dropped.

**Sandbox and origin rules.** A frame whose `action` is on another origin gets `sandbox="allow-scripts allow-same-origin allow-downloads"` (`AppIFrame.jsx#APP_SANDBOX`; each token is justified there). `allow-same-origin` is safe only because the app is cross-origin to Share, so it keeps its own origin and never Share's. No top navigation, popups, forms or modals; add `allow-popups` when an app needs one. A built-in app on Share's own origin is unchanged. The bridge (`AppsMessagesHandler.js`) posts its `init` port to the frame's exact origin, only on the first load of the page Share set, and closes it when the frame navigates. What that does and doesn't guarantee, and the confirmation before `openModel` replaces a model, are in [app-packaging.md](../new/app-packaging.md) §"What the bridge has".

**Reported conditions.** (None new from the lazy rule: the fetch's only failure path is the one below.) A toolbench that is down, blocked or serving junk is not reported to Sentry: the cause is usually the visitor's network, nobody could act on it per visit, and browser GA is off. It stays in the console. If a toolbench's health matters, watch it from the toolbench's own repo (an uptime check), not from every visitor's page.

**Not built.** An origin per toolbench, caching the list for offline.

## Design and code

- [ai-workspace.md](../new/ai-workspace.md):
  - §9 is the client library and tool surface (D7, D8);
  - §11 is the Create seam, a remote tool provider;
  - §16 defers the sandbox and MCP security section until `assist-320` starts.
- [step-occurrence-selection.md](../new/step-occurrence-selection.md): the occurrence refs that #1674's ref contract extends.
- [workspace-sessions.md](../new/workspace-sessions.md): refs that name a model, once several share a session.
- Code at [`0af98b3e`](https://github.com/bldrs-ai/Share/tree/0af98b3e25c825a11365c3c5661074a9126b3fd8):
  - [`src/assist/`](https://github.com/bldrs-ai/Share/tree/0af98b3e25c825a11365c3c5661074a9126b3fd8/src/assist): contract, registry and policy;
  - [`src/viewer/tools/`](https://github.com/bldrs-ai/Share/tree/0af98b3e25c825a11365c3c5661074a9126b3fd8/src/viewer/tools): the viewer's tools and host;
  - [`src/WidgetApi/`](https://github.com/bldrs-ai/Share/tree/0af98b3e25c825a11365c3c5661074a9126b3fd8/src/WidgetApi): the old iframe API, which seeds the bridge.
