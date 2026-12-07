# The new app shell (`interface-200`, `?feature=shell2`)

**Status:** spec, 2026-12-06. Slices 1 (the flag and the empty frame), 2 (the panel host, with Notes), 3 (the top bar), 4 (the bottom bar's right side), 5 (the path dropdown), 6 (the Sessions drawer and the Bldrs menu), 7 (the bld chip and the chat), 8 (the Apps drawer) and 9 (Present mode) built. Epic [#2460](https://github.com/bldrs-ai/Share/issues/2460); stories #2461–#2469 (§8). Snapshot [`design/reqs/interface-200.md`](../reqs/interface-200.md), reconciliation [`design/reqs/interface-200-triage.md`](../reqs/interface-200-triage.md).

**Source of truth for layout and behaviour:** the owner's mocks, a private canvas ("Workspace design refresh": the Main, Mobile and Stages boards, https://claude.ai/artifact/QrjenJhs1CjmJvsZjhAJjT). They are the spec for what the user sees and how it moves. They are not source to copy: the mocks are hand-built HTML with literal colours and fake data, and Share builds the same thing out of its own components, store and theme. Where this doc and the mocks disagree on layout, the mocks win and this doc gets fixed. Where they disagree on what Share can do today, this doc wins: §4 says what is real.

**Visual tokens:** the Bldrs Share Design System ([artifact](https://claude.ai/artifact/L3BEdyTwah4ZDHV98hS85Q)) and the shipped theme in `src/theme/`. §3.3 maps each mock colour to its token.


## 1. Framing

Today's viewer chrome grew by accretion: a left NavTree/Versions drawer, right Notes/Properties drawers, a ControlsGroup and OperationsGroup floating over the canvas, a BottomBar, and under `?feature=workspace` a ProjectsDrawer, a TopBar and an Apps rail (`src/Containers/RootLandscape.jsx`). A phone gets a different arrangement again (`TabbedPanels`). Each piece made sense when it landed; together they cover the model and behave differently from one another.

The owner's new interface replaces all of it with one shell:

- **Two thin bars.** A top bar says where you are and what you can open; a bottom bar holds what you do to the view and the selection, plus bld. Both float as capsules over the canvas, with nothing between them but the model.
- **Panels open beside the model, never over it by surprise.** One host for every panel: floating or pinned as a column on a desktop, a sheet on a phone.
- **Sessions on the left.** One drawer for switching work.
- **The next step is one move away.** `/` opens bld from anywhere; Vision holds every view tool; the path is also search and the tree.
- **Chrome gets out of the way.** Present mode hides both bars; each comes back at its edge, and Escape brings both back.

It is one shell for desktop and phone: the same regions, the same store state and the same components, with the phone variant of a region chosen inside that region (§2), not a second tree.

The shell is chrome. It does not own the features it reaches: sessions, search, the assistant, notes, display and sharing keep their epics, and §4 class (c) names what the mocks show that isn't built anywhere yet.


## 2. Regions

Sizes are the mocks'. The phone breakpoint is `useIsMobile()` (`width <= MOBILE_WIDTH`, 500px); the phone E2E viewport is 390×844 (`src/tests/e2e/formFactor.ts`).

### 2.1 Top bar

| | Desktop | Phone |
|---|---|---|
| Height | ~40px of capsules, floating; the header itself is `pointer-events: none` so the canvas between capsules stays live | 52px, 44px targets |
| Left | **Sessions** capsule: drawer toggle, and while the drawer is closed a tag for the current session (§4 (c) until sessions exist) | Sessions toggle |
| After it | **Path** capsule: source chip, format chip, model crumb, element crumb, `+N` more models; then **Properties** (dropdown) in a capsule of its own, as the Main board has it | Path nav: crumbs, with Properties after them, stretched to the actions |
| Right | **Notes** (only for a GitHub model; "N new" badge), roster, **Profile**, **Share** (disabled until the model is hosted), **Apps** | **Share**, **Profile**, **More** (Notes, Apps, sign in / out, Present mode) |

- **Left-justified** (Follow-up A, #2484). The row is not centred: the path's group takes the width the other two leave (a 240px basis, the mocks' breadcrumb region) and holds the path at its left end, so the path starts beside Sessions and grows with its crumbs, and the actions sit at the right end. A phone's path capsule stretches to the actions.
- **Notes' icon** is an issue's (GitHub's open-issue ring and dot, `AdjustOutlined`), in the top bar and in a phone's More menu: Notes are issues. The old shell's NotesControl keeps its speech bubble. The mocks draw a speech bubble; a wider change of the shell's icons is a separate question the owner raised.

- **Source chip.** For a GitHub model it opens Versions as a panel host tenant, hash `v`: the commit list drawn as the mocks' Versions menu (`VersionsPanel` hosted, `VersionsList`; Follow-up C). For a local file it says "Save to GitHub to keep versions" and offers Save. For Drive, URL and hosted (`/share/v/p/`) models it names the source. Built in slice 3 without the local file's Save: the Save dialog lives inside `SaveModelControl`, which the new shell doesn't mount yet, so the chip only names the source and says how to keep versions; the Save offer comes with the slice that hosts Open and Save. A desktop affordance: the phone's path has crumbs and Properties only.
- **Format chip.** Shows the format the user opened (IFC, STEP, GLB, …: the route's extension, since `model.type` is `glb` for a GLB cache hit) and opens the load report: the mocks' card hanging from the chip (`LoadReportCard`, Follow-up C: model, location, units, geometry, stage times, Total and the heap, the notes, then the full log and Copy report). The mocks' Source row waits for a report line that says it.
- **Model crumb.** `model?.name` where the loader extracted one, else the file name (`TopBar.jsx` and `app/modelDisplayName.js#labelForModelPath`).
- **Element crumb.** The selected element's decoded `Name`, else `Type: expressID` with the type prettified (`utils/ifc.js#prettyType`, `Properties/itemProperties.js#entityTypeName`). Same rules as `TopBar.jsx` today.
- **Properties dropdown.** 320px wide, at most 420px tall, with a Pin that moves it into the panel host (§2.4). Disabled while nothing is selected (the mocks' hint, "Select an element first"); pinned, its button minimizes and restores the pinned panel, and Unpin returns it to the dropdown. On a phone it opens a sheet.
- **Profile on a phone.** The Mobile board drops it, but its menu holds what has no other home yet (Count my visits, which must stay there, `analytics-consent.md`; the theme; Manage Profile; Clear Local Cache) and its control owns the login dialog that `#login:` and More's Sign in open, so the phone keeps it beside Share.

### 2.2 Path dropdown (search and the tree)

Opening the path (click the crumbs, or the search icon) drops one panel under it:

- A search field (the mocks' `scopeq`, a combobox), a **list / tree** switch, Close.
- **Tree mode:** Structure / Type tabs at the top, then an "Up to parent" row, then the tree as a listbox rooted at the selected element.
- **List mode:** search results.
- Keys: Up/Down move, Enter accepts, Left/Right collapse/expand, Escape closes. A phone opens in tree mode with no autofocus (the keyboard would cover the tree).
- Accepting a row closes the dropdown (the mocks' `acceptSug`); slice 5 lets a shift-click add to the selection and stay open. Size: 320px wide, at most 420px tall (the mocks), a phone's full width.
- Type names are prettified everywhere (`IfcBuildingStorey` → Storey).
- Rows (Follow-up C): one line each, the depth's indent (14px; a phone's 16px), a caret column that a leaf keeps empty, the name, then the element's kind in the secondary ink (its prettified IFC type; in the Type tab a type's element count). The selected row has the selection's wash, a hovered row the hover wash.

The mocks also show "N matches" as the first row while typing, and accepted rows becoming find chips in the bottom bar. Those are search behaviour, §4 (c).

### 2.3 Bottom bar

| | Desktop | Phone |
|---|---|---|
| Height | ~36px of capsules | 52px |
| Left | **bld chip**: the `/` key cap where a chip's icon goes, then the last reply's summary (the key cap alone before any); with the chat open, the usage meter (a bare 44×4 track) and the model button | bld chip: the bld mark and its name |
| Right | **set chips** (the selection; finds), **tool chips** for tools that are on, the **Vision** eye | selection chip, Vision with a count badge |

- **The bld chip's meter** (Follow-up A) is the plan's allowance (D6): a track filled to the share used, in the window nearest its cap as the relay reports it, with its sentence ("N% of your free AI credits used") as its name and tooltip and no number drawn. It opens the usage card: the sentence, the bar, and once the credits are used up the tier's next step (the out-of-credits dialog). The used-up state stays inside the chip: a full track in the theme's error colour (low: warning), the words in the tooltip and the card. The mocks draw no used-up state. Their card's Day / Week / Month rows and resets wait for data (§4 (c)).

- **Vision menu:** Isolate, Hide, Cut, Walk, Display, a divider, Present mode (§2.8). Click only, no hover-open. The toggles (Isolate, Hide, Walk) leave it open, so several can be set; Cut and Display open their card and close it (the mocks' rule).
- **Cut and Display** open a card above the bar on a desktop and a sheet on a phone. Both host today's controls unchanged (§8 Slice 4, "As built"): the Cut card and sheet show `CutPlaneMenu`'s rows, not the Mobile board's switches, since a switch per plane is a change to the cut-plane control, not to where it's hosted.
- **Selection chip** (Follow-up G, #2498): one element's chip says its name, the same string its menu's first line shows (the top bar's element crumb, §2.1: an unnamed element is its type and id, "Wall: 123"), cut with an ellipsis past 160px (120px on a phone) with the whole name in the tooltip; several are "Selected N" on a desktop and "N" on a phone. It is tinted with the scene's selection cyan: `palette.primary.sceneHighlight`, the value the viewer's selection material is set from, at the alpha of the theme's `secondary.selected` wash (stronger while hovered or open), so the chip and the selected element read as one thing.
- **Selection chip menu:** Isolate, Hide, Mention in chat, Clear on a desktop (the mocks' Cut/Wireframe per set, Share "just these parts", Export GLB are §4 (c)); Properties, Isolate, Hide, Mention in chat, Clear on a phone. Mention in chat is offered for one element.
- **A selection chip into the chat** (Follow-up G): on a desktop the chip of one element can be dragged, as a copy, into the chat's composer, where it lands at the insertion point under the pointer as an element mention (§2.6); the bottom-bar chip stays and the selection doesn't change. A drop anywhere else does nothing, and a drag doesn't open a closed chat. Mention in chat does the same without a drag (the keyboard's and a phone's way): it opens the chat and inserts the mention at the composer's caret, the end if it has none.
- **Tool chips:** one per tool that is on (isolation, hidden elements, cut planes, walk). Clicking turns the tool off.
- **Planned, not built: selection chips pinned** ([#2487](https://github.com/bldrs-ai/Share/issues/2487), §8 "Planned: #2487"). The name is built (above); a chip can be pinned, so it stays after the selection moves on, and the pinned chips sit beside the active one, with a short prefix or mark on the active one. Open questions D16–D18.
- **Planned, not built: a selection chip dragged into Notes** ([#2488](https://github.com/bldrs-ai/Share/issues/2488), §8 "Planned: #2488"). The chat's half is built (above). Dropped in a note, a chip will become the note's element chip; a new issue (a note) can be opened from a chip. This is separate from a placemark, which marks a point.

### 2.4 Panels

One header for every panel. A floating panel shows **Pin** and **Close**. A pinned panel becomes a column on the right with **Minimize / Restore** and **Unpin**. Width is resizable, clamped to 180–560px, and the resize handle takes Left/Right in 16px steps. The right-hand stack, pinned and floating, shares one width, as the mocks' single `wRight` does, so the column keeps one edge.

The pinned column is drawn over the canvas's right edge; the canvas is not resized. The mocks narrow the model area instead, but the viewer follows only window resizes (`viewer/three/context/context.js#setupWindowRescale`; post-processing sizes itself from the window) and CadView keeps it at the window's size on purpose, so narrowing it is viewer work, not shell chrome. Until that lands, a pinned panel covers the model's right edge as the old shell's drawers do.

On a phone a panel is a bottom sheet at 46% or 100% of the height, one at a time, titled (Properties, Notes, Apps, Cut planes, Display, bld).

On a desktop, pinning, unpinning, minimizing and restoring keep a panel's tenant mounted, so its local state (a half-typed note, a chat draft) survives: `PanelHost` draws every open panel from one keyed list under one parent, pinned first, and hides a minimized body instead of unmounting it. Crossing the phone/desktop breakpoint swaps `PanelHost` for `PanelSheet` and does remount the tenant; that is out of scope here, except for the chat, which is never a remounted tenant: its `BotChat` is portalled once into one DOM node that moves between the desktop frame and the phone sheet (Slice 7, "As built"), so a draft, the scroll and a reply in flight cross the breakpoint too.

Tenants: Notes, Properties (pinned), Versions, Apps (phone), Cut and Display (phone), bld (phone; a desktop's chat is its own frame, §2.6).

Notes is drawn as the mocks draw it, with one change the owner made on 2026-12-06: the list's items are GitHub issues, and the list ends with a blue + that starts a new issue where the mocks have a message composer and a send. An issue opens in place, inside its own row, and its thread is comments, with a comment composer and send at the end. Desktop panel and phone sheet draw the same body (`Notes/HostedNotes.jsx`; Follow-up B).

### 2.5 Sessions drawer

A left column, 264px, beside the bars and panels; it covers the canvas's left edge, since the viewer follows window resizes only (§2.4; Slice 6, "As built"). Header "Sessions" with collapse, New session and search. Project groups (uppercase label, collapse, a More menu with New project and Delete) and a fixed Recents group. The current session lists its models indented, with Export GLB and Save per model and "Add model". The foot is the Bldrs mark menu: About, Help, Shortcuts, Pricing and News. The mocks also show Sign up while signed out; it is left out until sign-up exists as its own screen (§4's Sign up row).

On a phone it slides in full screen and closes on a pick.

The drawer lists projects and their models from `store/WorkspaceSlice.js`, which is what `ProjectsDrawer.jsx` lists today (D8, decided), and, since Follow-up E (#2494), a Sessions group above them: each saved chat of this sign-in on this device, newest first, labelled with the summary the bld chip shows for it and its model's name, the open one marked current, with New session in the header. That supersedes D8 in part: D8 said the drawer lists only projects and models "until sessions exist"; the owner then chose that, for now, a session is a saved chat (§8 "Follow-up E"), so the drawer lists those too, while the projects and Recents stay as they are, as the way to open a model without a chat. Session marks (working, input, unread), a model count per session and its models listed under it still need sessions as the workspace's documents (`workspace-sessions.md`; §4 (c)).

**The owner's framing (2026-12-06):** the Sessions drawer and the workspace's ProjectsDrawer are one drawer with a different grouping. Without sessions it lists models grouped by project plus a default Recents group. Once sessions exist as data, models are no longer listed on their own: each session row shows a model count and expands to an indented sub-list of the models it uses. The grouping is one seam, `Components/Workspace/groupByProject.js`, which both drawers draw from; a session grouping is a second function over the same rows (Slice 6, "As built").

### 2.6 Chat

Bottom-left, 440px, resizable from 304px (where its header fits; Follow-up D) to 560px, and as tall as the space between the bars (Follow-up H, #2501). Pin, minimize, and full-scene (a veil over the model). Escape leaves full-scene, then closes. `/` opens the chat from anywhere outside an input. The mocks' usage card (Day / Week / Month and resets) and attachments are §4 (c).

Drawn as the mocks draw it (Follow-up A, #2484): one header, the frame's, with the title `bld` and the chat's controls (Settings, Full scene, Pin, Minimize, Close on a desktop; Settings, Full height, Close on a phone), and no second header inside. There is no New chat in it (Follow-up E, #2494): the Sessions drawer's New session starts a chat, and the one that was open stays saved. Bubbles with a small author line ("You", "bld"): the user's on the right on the page's paper, bld's on the left on the workspace paper, at most 86% of the list wide. A rated reply's thumbs up and down are inside its bubble, in a row under the text, always shown (Follow-up H). A line in the empty list ("Ask about this model."). The composer is one rounded field, "Ask about this model", with Send (a return arrow) inside it: on a desktop drawn only while there is text (Enter sends either way), on a phone always drawn and disabled while empty. Stop takes Send's place while a reply streams.

The composer holds element mentions (Follow-up G, #2498): a selection chip dropped on it, or put there by Mention in chat, is an inline chip with the element's name and the look of the assistant's element chips (no wash). It is part of the text: the caret steps over it, Backspace and Delete take it whole, undo puts it back, and it survives the draft and a chat switch. In the message it is written as the assistant writes the elements it names, `[Wand-036](ref:g…)`, with a stable ref (`model-edit.md` §5) where the model gives one; so the assistant reads it as that element, and once sent it is the assistant's element chip, which selects and frames its element. Shift+Enter is a new line; paste is plain text.

The chat is drawn under `assist`, which `shell2` implies (D10, §5). On a desktop it is its own frame, not a `PanelHost` tenant: bottom-left floating, a left column when pinned, the whole space between the bars in full scene. A phone shows it as the `bld` sheet. Like every panel it is drawn over the canvas; the canvas is not resized (§2.4). Slice 7, "As built", has the details.

Its frame (Follow-up D, #2493, the owner's words of 2026-12-06): floating, the chat is frameless. The bubbles and the composer sit over the model on their own fills, and the space between them is the model's. The mocks' glass frame, a rounded backing a little larger than the chat with the header at its top, is drawn only while the pointer is over the chat, focus is inside it, a resize drag is under way or the settings view is open; minimized, on a screen with no hover and in full scene the header stays drawn. The header holds, in both floating states, an opacity slider and an on/off switch for what is behind the chat: in a window a paper backing behind the messages and composer, off by default; in full scene the veil over the model, on by default. One slider value, a switch per state. Pinned, the chat is a framed panel like the panel host's pinned ones: an opaque column, its header always drawn with Minimize and Unpin, no glass and no opacity control. In full scene the messages and composer use the scene's whole width, left of an open right panel, the Cut/Display card and a floating Apps drawer, side by side with them.

### 2.7 Apps

A 280px drawer from the top bar's Apps button: running apps with Stop, available apps, search. Pinned, it becomes a full-height column on the right, or a collapsed 46px app bar holding the Apps button. A phone shows Apps as a sheet.

As built (Slice 8): a running app keeps running until its Stop, whatever happens to the drawer. Its frame is never inside the drawer; it is rendered once, under one parent, and laid over the drawer's slot by CSS, because an iframe reloads whenever its element is removed or moved. The pinned column and the app bar are on the right edge, outside the panel stack (§2.4 and Slice 8 give the rule).

### 2.8 Present mode

One mode hides both bars (D1, decided 2026-12-06): **Present mode**, a ticked toggle after a divider in the Vision menu on both form factors, and in a phone's More menu. Entering closes every dropdown hanging from a bar; panels, the Sessions drawer, the chat, the Cut/Display card and Apps stay as they are. A desktop peeks a bar with the pointer at its edge; a phone peeks one with a handle at its edge. Escape brings both bars back, as the last step of the Escape ladder before the canvas's own (§3.4), and so does unticking Present mode in the Vision or More menu of a peeked bar. Entering says once, through the app's snackbar, how to leave. Per page, not in links (§3.5). §3.2 gives the timings; Slice 9, "As built", the details.


## 3. Behaviours

### 3.1 Control stages

The Stages board names six stages every control is in: **Hidden** (not offered here), **Disabled** (offered, can't act yet: Share before the model is hosted), **Enabled**, **Active** (its panel or tool is open: tinted with the selected wash), **Peek** (a hidden bar shown for the moment), **Focused** (keyboard focus ring). When the workspace reveals itself to someone who arrived on a link is [#2449](https://github.com/bldrs-ai/Share/issues/2449) (what a link recipient sees, and the workspace's progressive reveal); this shell gives each control its stage and does not decide when a stage changes.

`UIEnabledSlice`'s flags (`isSearchEnabled`, `isOpenEnabled`, `isLoginEnabled`, `isAppsEnabled`, `isShareEnabled`, `isNotesEnabled`, `isPropertiesEnabled`, `isNavTreeEnabled`, `isVersionsEnabled`) put a control in Hidden, exactly as they hide today's controls.

### 3.2 Timings and motion

| What | Value |
|---|---|
| Bar hide / show | `transform` over `280ms cubic-bezier(0.4, 0, 0.2, 1)`. A transform, so nothing reflows and the canvas never resizes |
| Desktop edge zone | 20px from the top or bottom edge peeks the hidden bar |
| Peek holds while | the pointer is on the bar or on anything hanging from it (a menu, a card), or an `INPUT` in it has focus |
| Phone | while a bar is hidden, a handle at its edge (top centre, bottom centre; a 44px target) peeks it; a tap on the scene clears peeks and open menus. Entering Present mode closes the bars' menus and the path first |
| `prefers-reduced-motion` | every transition is 0s |

### 3.3 Tokens

| Mock | Token |
|---|---|
| Selected / active wash (`#00f0ff40`) | `theme.palette.secondary.selected` |
| The selection chip's wash (Follow-up G) | `theme.palette.primary.sceneHighlight` at `shellLayout.js` `SELECTION_WASH_ALPHA` (`selectionChipState.js#selectionWash`) |
| Capsule fill | `theme.palette.secondary.workspacePaper` |
| Hairline | `theme.palette.secondary.workspaceEdge` / `workspaceBorder` |
| Radius | `theme.shape.borderRadius` |
| Icon ink (`rgba(0,0,0,0.54)`) | `theme.palette.action.active` (Follow-up A: the shell's icon buttons, menu rows and the chip's meter) |
| Icon sizes (16/18/20px desktop, 22px phone) | `shellLayout.js` `ICON_SIZE_*`, picked by button size (`shellIconSize`) |

No literal colours in the shell. A value the theme doesn't settle is a question for the owner, not an invention (CLAUDE.md, the Design System row). The dark theme's values for the new chrome are open (D2).

### 3.4 Keyboard

- `app/shortcutKeys.js` owns `window.onkeydown` for canvas targets (Delete, Escape, H, U, I, R; WASD/Q/E move the camera). The shell must not take those keys.
- `/` (open chat) is a `keydown` listener added with `addEventListener`, skipped when the target is an input, textarea, select or contenteditable, or is inside a dialog, menu or listbox, so it neither replaces `onkeydown` nor eats a slash typed in search. It ignores a `/` held with Ctrl, Meta or Alt (Shift is allowed: some layouts need it for `/`), one mid-composition and one another handler already took (`defaultPrevented`). Mounted only under `assist`.
- Escape closes the last thing opened (menu, card, dropdown, panel), then leaves full-scene chat, then closes the chat, then does what it does today on the canvas. As built, this is not one global ladder: each step is a native listener on its own element (the view card and its menus in slice 4, the Sessions drawer in slice 6, the chat's frame and its moved session node in slice 7) and acts only while focus is inside that element. It skips an Escape already `defaultPrevented` and prevents and stops the one it takes, so the steps nest by DOM position, not by what was opened last; "closes the last thing opened" holds only where the last thing opened has focus. The one window-level step is full scene's (slice 7): while the chat is in full scene, an Escape that reached `window` untaken (focus on `body` after a click on the veil) leaves full scene. Then the canvas: `app/shortcutKeys.js` acts only on keys aimed at the canvas.
- Slice 8 adds two such steps, each on its own element: the floating Apps drawer and a phone's Apps sheet. They are focus-scoped like the rest, so with the chat and the drawer both open an Escape closes the one that holds focus, whichever was opened last; a pinned Apps column takes no Escape. Keys pressed inside an app's frame belong to the app's document and never reach the page, so no step sees them.
- Slice 9 adds Present mode as the last step before the canvas: a listener on `document`, below which every element's step stops the Escape it takes, and above `window`, where the canvas's `onkeydown` is, so leaving Present mode never also deselects. Full scene's window-level step still comes first: while the chat is in full scene, Present mode leaves the Escape to it.
- A drawer or dropdown opened from a toggle moves focus into itself, and gives it back to the toggle when it closes; Escape on the toggle closes it too. The Sessions drawer's rules are in Slice 6, "As built".
- Every capsule control is a button with an `aria-label`, reachable by Tab, with a visible focus ring.

### 3.5 Hash state and links

Every panel and dialog that has a hash prefix today keeps it, through `hooks/useHashState.js` (as `ControlButtonWithHashState` in `Components/Buttons.jsx` does): `about`, `apps`, `bot`, `c` (camera), `cp` (cut planes), `help`, `i` (notes), `ic` (comment), `login`, `m` (placemark), `n` (nav tree), `open`, `p` (properties), `s` (search), `share`, `v` (versions). A link made in the old shell opens the same thing in the new one and the reverse.

The shell adds nothing to the one restore step (CLAUDE.md; `model-display-controls.md` §6.5). Whether a bar is hidden, which panel is pinned and how wide are per-page chrome state, not view terms: they are not in links and not per model. A link recipient, signed out or without a workspace, sees the same model view with the shell's default chrome.


## 4. What is real: (a) / (b) / (c)

- **(a)** exists in Share today; the shell re-hosts it.
- **(b)** doesn't exist, and is chrome or small glue this epic builds.
- **(c)** doesn't exist and is feature behaviour another epic owns. The shell leaves a slot or hides the control until that lands.

| Mock element | Class | Where it is today, or who owns it |
|---|---|---|
| Model and element crumbs | a | `src/Containers/TopBar.jsx`, `app/modelDisplayName.js`, `utils/ifc.js#prettyType` |
| Source chip → Versions | a | `Components/Versions/VersionsPanel.jsx` (GitHub only) |
| Format chip → load report | a | `Components/LoadReport/LoadReportControl.jsx` |
| Properties | a | `Components/Properties/PropertiesPanel.jsx`, `PropertiesControl` (hash `p`) |
| Notes, placemarks | a | `Components/Notes/NotesPanel.jsx`, `NotesControl.jsx` (fetches issues and writes markers), `Components/Markers/MarkerControl` |
| Profile menu | a | `Components/Profile/ProfileControl.jsx`. The full menu stays: "Count my visits" must stay in the Profile menu (`analytics-consent.md`) |
| Share | a | `Components/Share/ShareControl.jsx` |
| Search field | a | `Components/Search/SearchBar.jsx` (whole-model results) |
| Tree, Structure / Type | a | `Components/NavTree/NavTreePanel.jsx` (its own Spatial Structure / Element Types toggle) |
| Isolate, Hide, Clear, Walk | a | `Components/ElementsControl.jsx` (`viewer.isolator`, `noteUserDisplayChange()`), `Components/Walk/` |
| Cut card | a | `Components/CutPlane/CutPlaneMenu.jsx` |
| Display card | a | `Components/Residency/ResidencyControl.jsx` (the Display menu) |
| Projects and models list | a | `store/WorkspaceSlice.js`, `Containers/ProjectsDrawer.jsx` |
| About, Pricing, News | a | `Components/Workspace/LogoMenu.jsx`, `Components/About/` (first-visit open via `privacy/firstTime.js`) |
| Chat, meter, model picker | a | `Components/Bot/BotChat.jsx`, `CreditsMeter.jsx` + `meterView.js`, `BotSettings.tsx`'s model menu, `assistModelChoice.js` |
| Apps | a | `store/AppsSlice.js`, `Components/Apps/AppsPanel`, `AppsListing`, `AppsRail.jsx`, `useAppsRail.js` |
| Drop a file to open | a | `app/dragAndDrop.js#handleFileDrop` in `ViewerContainer` (inside CadView, unaffected) |
| The frame, bars, capsules, dropdown primitive, panel host, sheets, hide/peek, `/` key, tool chips, stages | b | this epic |
| Element-rooted tree with "Up to parent" | b | this epic: a `rootId` prop on `NavTreePanel` (it always roots at `rootElement` today) |
| Session tokens in the chat | b | this epic (slice 7, built): `Components/Bot/assistUsage.js` sums the `{type: 'usage'}` events `src/assist/loop.ts` emits, per conversation |
| Session rows as saved chats: the Sessions group, its labels and model names, the current mark, New session, delete | b | this epic (Follow-up E, #2494, built): `Components/Bot/assistSessions.js` (the index), `assistForward.js` (start, switch, delete), `SessionsDrawer.jsx#SessionsGroup`. A saved chat, on the device, per sign-in; not the workspace's session document |
| Sign up in the Profile and Bldrs menus | b | this epic: Auth0's sign-up screen (today Sign up exists only as a GitHub sign-up link). Not one parameter on today's flow: sign-in goes straight to a GitHub or Google connection (`/popup-auth?connection=…`), which skips Universal Login, so `screen_hint: 'signup'` would show nothing and the first sign-in already creates the account. Left out of slice 3 |
| Sessions as the workspace's documents (`workspace-sessions.md`): marks (working, input, unread), the current-session tag in the top bar, a session's models listed under it, sessions across devices | c | `open-200` [#2193](https://github.com/bldrs-ai/Share/issues/2193), [#1662](https://github.com/bldrs-ai/Share/issues/1662); `assist-310` [#1672](https://github.com/bldrs-ai/Share/issues/1672), [#2194](https://github.com/bldrs-ai/Share/issues/2194) |
| Models added from chat, Place, `+N` models, drop's "this session or a new one" | c | `open-210` [#1251](https://github.com/bldrs-ai/Share/issues/1251); `assist-310` #1672 |
| Image and model attachments in chat | c | `assist-310` (#1659; no story yet) |
| Roster, sessions started from a note | c | `assist-400` [#1660](https://github.com/bldrs-ai/Share/issues/1660); `share-201` |
| Per-set ops (Cut, Wireframe per selection or find) | c | `view-140` [#1705](https://github.com/bldrs-ai/Share/issues/1705) |
| Share "just these parts", Export GLB of a set | c | `share-200` [#2144](https://github.com/bldrs-ai/Share/issues/2144) |
| Find chips, "N matches", suggestions, scoped results | c | `search-320` #1658: [#1699](https://github.com/bldrs-ai/Share/issues/1699), [#1254](https://github.com/bldrs-ai/Share/issues/1254), [#1668](https://github.com/bldrs-ai/Share/issues/1668), [#1669](https://github.com/bldrs-ai/Share/issues/1669) |
| Day / Week / Month usage and resets | c | `assist-310`: the `ai-chat` relay returns one reading (`reservation.standing.identity` `{used, limit}`); the per-window numbers stay in `netlify/functions/_lib/aiLedger.js` |
| Notes "N new" read state | c | `notes-100` [#670](https://github.com/bldrs-ai/Share/issues/670) |


## 5. The flag and rollout

**Flag:** `shell2` in `src/FeatureFlags.js`, `isActive: false`. Its own flag rather than a reuse of `workspace`, so the new shell burns in and rolls back without moving the workspace features that already ship under `workspace`.

**`shell2` implies `workspace`.** The new shell is the workspace's chrome, and the sessions drawer reads workspace state. Add `workspace: ['shell2']` to `FEATURE_IMPLICATIONS` in **both** `src/FeatureFlags.js` and `src/hooks/useExistInFeature.js` (the second is a hand-kept mirror). What `workspace` turns on, checked by reading each reader:

- `utils/backgroundSessionsMode.js#singleModelReason`: background sessions and eviction. Wanted.
- `RootLandscape`, `BottomBar`, `ControlsGroup`, `OperationsGroup`: not mounted under `shell2`.
- `SideDrawer`: full height and the centre-edge border. Only reached through panels the shell re-hosts; check each in its slice.
- `NotesPanel`: the workspace list layout on a desktop. Wanted.
- `useAppsRail`: the rail is shown only under `workspace`. Wanted for slice 8, which gives it a `shell2` branch: there the bar is the pinned Apps drawer collapsed (Slice 8, "As built").

None breaks. **Caveat:** implications fire only for URL flags (`isFeatureEnabled` checks a static `isActive`, the URL, then implying URL flags). When `shell2` goes default-on through `isActive`, `workspace` must go default-on with it, or `shell2Mode.js` must turn it on itself (D14).

**`shell2` implies `assist`** (D10, decided 2026-12-06; slice 7). `assist: ['bot', 'shell2']` in both mirrors. **Known gap**, the same as `workspace`'s: `?feature=shell2,disableShell2` renders the old shell but still gets `assist` through the implication, so the old shell's assistant button and panel show. To be settled at rollout step 2. The bld chip, the chat and `/` still read `assist`, not `shell2`, so the gate is tested with the feature mocked off (`BldChip.test.jsx`, `ShellMounts.chat.test.jsx`, `ShellRoot.chat.test.jsx`). What `assist` turns on under `shell2`, checked by reading each reader:

- `Containers/CadView.jsx` (`installAssistDevHook`): builds the in-memory tool registry and `window.__bldrsAssistTools` for Playwright and the console. No network, no SDK.
- `Components/ViewCube/ViewCube.jsx`: counts an open chat as a right drawer and moves aside by `rightDrawerWidth`. The new chat is on the left, so the move is spurious; the same move already happens for Notes and Properties under `shell2`. Found, not changed (Slice 7, "As built").
- `Containers/BottomBar.jsx`, `TabbedPanels.jsx`, `NotesAndPropertiesDrawer.jsx`: old shell, not mounted under `shell2`.
- New in slice 7: `Shell/BottomBar2.jsx` (the bld chip), `Shell/ShellMounts.jsx#ChatMounts` (`/`, the `bot` hash, the phone sheet sync, the `BotChat` owner) and `Shell/ShellRoot.jsx` (the desktop chat frame).

Nothing loads the AI SDK or calls the relay because the flag is on: the runtime loads on the first send, as before (`ChatPanel.spec.ts` watches the requests from load to that send). **Caveat:** the same as `workspace`'s. When `shell2` goes default-on through `isActive`, `assist` must go default-on with it, or `shell2Mode.js` must turn it on itself, or the bld chip disappears (D14).

**Mode predicate.** One place decides, on the `spaModelNav` pattern (`utils/spaModelNavMode.js#modelPageLoadReason`): `src/utils/shell2Mode.js` exports `shell2Reason()` and `isShell2On()`, reading the static kill switch first, then the URL kill switch, then the flag. A hook computes it synchronously from `useSearchParams` rather than through `useExistInFeature`, which starts `false` and sets in an effect, so flag-on would mount `RootLandscape` for one render and flash the old shell.

**Rollout:**

1. Burn in behind `?feature=shell2` while slices land. Flag off is unchanged; every existing spec passes untouched.
2. Default-on, with `disableShell2` as the kill switch (`?feature=disableShell2` per session; `isActive: true` on it is the prod rollback, read before any URL flag), the same inverted shape as `disableSpaModelNav`. Gate: every story's E2E green on both form factors and the owner's sign-off on a deploy preview.
3. Delete the old shell: `RootLandscape`, `TopBar`, `BottomBar`, `ControlsGroup`, `OperationsGroup`, `TabbedPanels`, `RightSideDrawers`, `NavTreeAndVersionsDrawer`, `NotesAndPropertiesDrawer`, `ProjectsDrawer`, `AppsRail`, their tests and specs, and the flag. Its own PR, after the default-on has held.


## 6. Proposed directory: `src/Containers/Shell/`

New containers go in `src/Containers/Shell/`:

- **Layering.** `tools/lint/layers.cjs` names the base, engine, model, loader, session and viewer directories; everything else is the UI layer. `src/Containers/` is UI in `design/tracks/open-t200/layering.md`, so the shell needs no new zone and no allowlist entry.
- **Specs live with containers.** `src/tests/e2e/README.md` puts container specs in `src/Containers/`; a subdirectory keeps the shell's specs beside its code.
- **It survives the old shell's deletion.** Step 3 of the rollout deletes files in `src/Containers/` by name; a separate directory makes that diff a clean list and keeps the new files from being mistaken for old ones.
- Components small enough to reuse outside the shell (`BarDropdown`, `PanelHeader`) still live here until a second user appears; then they move to `src/Components/`.

Store state is one new slice, `src/store/ShellSlice.js`, composed in `store/useStore.js`. It is per page, not per model: `session/modelStateFields.js` makes per-model fields opt-in, and none of the shell's fields opt in.


## 7. Open decisions

Owner: the owner decides each; the proposal is this doc's.

| # | Decision | Proposal |
|---|---|---|
| D1 | A keyboard way back to a hidden bar | **Decided 2026-12-06:** one Present mode hiding both bars; Escape returns; the edge peek and the phone handle stay |
| D2 | Dark theme values for the new chrome | **Decided 2026-12-06:** the MUI dark theme as it stands; no separate values |
| D3 | How a model added from chat is placed | `open-210` decides (#1251) |
| D4 | The roster | Hidden until `assist-400` / `share-201` give it data |
| D5 | Pro-plan state in the model picker | Today's `BotSettings` behaviour until `assist-310` changes it |
| D6 | The bld chip's meter: plan allowance or context window | **Decided 2026-12-06:** plan allowance, as `CreditsMeter` shows today |
| D7 | Where the ViewCube toggle, Help and Shortcuts go (the mocks drop them) | **Decided 2026-12-06,** as proposed, for now: ViewCube in the Display card; Help and Shortcuts in the Bldrs menu |
| D8 | What the Sessions drawer lists until sessions exist | **Decided 2026-12-06,** as proposed: projects and their models (today's ProjectsDrawer list). **Superseded in part** by Follow-up E (#2494): a Sessions group of saved chats sits above them (§2.5) |
| D9 | Model tabs (`open-210`'s plan) or the mocks' `+N` | `+N`; `open-210` revisits with several models |
| D10 | Does `shell2` imply `assist` | **Decided 2026-12-06:** yes, `assist: ['bot', 'shell2']` in both mirrors (§5). The bld chip, the chat and `/` still read `assist` |
| D11 | Profile menu entries the mock leaves out (Manage Profile, Manage Subscription / Upgrade, "Use my usage to improve Bldrs", "Count my visits") | Keep them all; "Count my visits" must stay (`analytics-consent.md`) |
| D12 | #1676 (assistant panel placement) overlaps slice 7 | Close #1676 in favour of slice 7 once it lands, if `assist-310` agrees |
| D13 | #1670 re-homes Versions; this shell answers it only under `shell2` | Leave #1670 open until the old shell is deleted |
| D14 | `workspace` and `assist` at default-on (§5 caveats) | Flip `workspace` and `assist` default-on in the same PR |
| D15 | What a link recipient sees while #2449 decides progressive reveal | Every control Enabled; no reveal |
| D16 | Selection chips (#2487): how many before they overflow, and where the rest go | Up to three on a desktop and one on a phone, then a `+N` chip with a menu of the rest |
| D17 | Selection chips (#2487): a chip for a selection of several elements: what it is named | The first element's name and `+N` ("Wall A +3"); the generic name when none has one. Until pins land, Follow-up G keeps the count ("Selected N", a phone's "N") |
| D18 | Selection chips (#2487): are pins per model, saved with the session, or in links | Per model, kept for the page's life like the rest of the chrome; saved with sessions once those exist (`open-200`); not in links until `share-200` decides |
| D19 | Dragging a chip (#2488): its keyboard and phone equivalent | **Chat built in Follow-up G:** "Mention in chat" in the chip's menu (the owner's brief named it), inserting the mention at the composer's caret. A note's row waits for Notes' half |


## 8. Slices

Each slice is one PR and one story. Each ends with its E2E green on desktop and phone through `describeMobileAndDesktop` and with flag-off unchanged. Every slice inherits these rules, so they are said once:

- Tokens only (§3.3); no literal colours, radii or font sizes.
- Every control by keyboard and touch (§3.4); 44px targets on a phone.
- Hash prefixes kept (§3.5); `is*Enabled` flags respected (§3.1).
- Unit tests next to the code (`*.test.jsx`); E2E specs in `src/Containers/Shell/` (`*.spec.ts`), using `visitWithWorkspace` and `waitForModel` (`src/tests/e2e/workspace.ts`, `utils.ts`) with `?feature=shell2` added. Specs must not value-import mocks (`src/tests/e2e/README.md`).
- **Stop and ask** if a slice needs to change a feature's behaviour rather than where it's hosted, if a flag-off spec has to change, or if a token is missing.

| # | Story | Slice |
|---|---|---|
| 1 | [#2461](https://github.com/bldrs-ai/Share/issues/2461) | Flag and empty frame |
| 2 | [#2462](https://github.com/bldrs-ai/Share/issues/2462) | Panel host and Notes |
| 3 | [#2463](https://github.com/bldrs-ai/Share/issues/2463) | Top bar: path, Properties, Profile, Share |
| 4 | [#2464](https://github.com/bldrs-ai/Share/issues/2464) | Bottom bar: Vision, tool and selection chips |
| 5 | [#2465](https://github.com/bldrs-ai/Share/issues/2465) | Path dropdown: search and the tree |
| 6 | [#2466](https://github.com/bldrs-ai/Share/issues/2466) | Sessions drawer and the Bldrs menu |
| 7 | [#2467](https://github.com/bldrs-ai/Share/issues/2467) | bld chip and chat |
| 8 | [#2468](https://github.com/bldrs-ai/Share/issues/2468) | Apps drawer |
| 9 | [#2469](https://github.com/bldrs-ai/Share/issues/2469) | Present mode: hide the bars |
| A | [#2484](https://github.com/bldrs-ai/Share/issues/2484) | Follow-up A: top bar, bld chat and bld chip as the mocks draw them |
| D | [#2493](https://github.com/bldrs-ai/Share/issues/2493) | Follow-up D: the bld chat's frame (frameless floating, framed when pinned, opacity always, full width in full scene) |
| Planned | [#2487](https://github.com/bldrs-ai/Share/issues/2487) | Selection chips named after their element, and pinned (not built) |
| Planned | [#2488](https://github.com/bldrs-ai/Share/issues/2488) | A selection chip dragged into the chat or Notes (not built) |

### Slice 1: Flag and empty frame (#2461)

**Add:**

- `src/utils/shell2Mode.js`: `shell2Reason()` returns `'killSwitchStatic' | 'killSwitchUrl' | 'flag' | null` (static `disableShell2` first, as `spaModelNavMode.js` does, though the kill switch itself is added at rollout step 2; the predicate is written for it now), `isShell2On()`.
- `src/Containers/Shell/useShell2.js`: `useShell2()` computes `isShell2On()` from `useSearchParams()` during render, so the first render already knows.
- `src/Containers/Shell/ShellRoot.jsx`: props `{pathPrefix, branch, selectWithShiftClickEvents, deselectItems}`, the same four as `RootLandscape`. Layout: a row of `[SessionsSlot][Main]`, where `Main` stacks the canvas area with `TopBar2` absolutely positioned at its top, `BottomBar2` at its bottom and a `PanelSlot` on its right. `height: isMobile ? ${vh}px : 100vh` as `RootLandscape` does.
- `src/Containers/Shell/TopBar2.jsx`, `BottomBar2.jsx`: empty capsules (`Capsule.jsx`, a `Paper` with `workspacePaper`, the hairline and the theme radius), `data-testid`s for each region. Bar heights are in `shellLayout.js`.
- `src/Containers/Shell/ShellSwitch.jsx`: `useShell2() ? <ShellRoot/> : <RootLandscape/>`, the choice as its own component so a unit test can say RootLandscape never rendered under the flag, not even once.
- `src/Containers/Shell/ShellMounts.jsx`: the must-mount pieces below, outside `Main` (whose `pointer-events: none` they would inherit).
- `src/Components/Notes/useNotesSync.js`: NotesControl's notes fetch, markers and hash selection, moved out of the control unchanged (planned for slice 2, needed here: a placemark link's marker comes from that fetch, so without it the slice's placemark E2E cannot pass).
- `src/Containers/Shell/ShellRoot.spec.ts`.

**Change:**

- `src/FeatureFlags.js`: the `shell2` entry with a comment pointing here; `workspace: ['shell2']` in `FEATURE_IMPLICATIONS`.
- `src/hooks/useExistInFeature.js`: the same implication.
- `src/Containers/CadView.jsx` at the `RootLandscape` mount (line ~3505): `<ShellSwitch .../>`, same props.
- `src/FeatureFlags.js#isFeatureEnabled`: an optional query string to read instead of `window.location.search`, so `useShell2` can pass the router's (a MemoryRouter keeps the two apart in unit tests). Both `FEATURE_IMPLICATIONS` are exported for the test that they agree.
- `src/Components/Notes/NotesControl.jsx`: calls `useNotesSync()` and draws its button.

**Must mount in `ShellRoot`,** or flag-on breaks features: `DebugDock`, `WalkSession`, `AlertDialogAndSnackbar`, `LoadingBackdrop` (from `RootLandscape`); `CameraControl` (invisible, keeps `#c:` in sync) and `MarkerControl` with the `viewer.context`, model and post-processor props `OperationsGroup` passes; the first-visit About (`AboutControl`'s `isFirst()` logic, which `LogoMenu` owns under `workspace`; the shell mirrors `LogoMenu`'s dialog and close; slice 6 keeps this mount as `AboutMount`, which the Bldrs menu opens too); `NotesControl`'s fetch (`useNotesSync`, gated on `isNotesEnabled` as `OperationsGroup` gates the control) with the `i` hash kept in step, so a placemark link puts its marker down. A cold link's `#c:` is applied by `CadView#bindRoot` with or without `CameraControl`; what needs `CameraControl` is a `#c:` reached without a load (Back, Forward, a same-page link).

Two more invisible effects live in the old shell's controls and are mounted here too, each with a hook that the old control and `ShellMounts` both call (as `useNotesSync` is):

- The `refreshAuth` listener, `src/Components/Profile/useRefreshAuthListener.js`, moved unchanged out of `ProfileControl`. A popup sign-in (the anonymous-limit dialog, the reauth modal) ends in the popup, which sets `refreshAuth` and closes; this listener is the only place the page takes the token and tracks the subscription. Without it a popup sign-in never completes under `shell2`. Slice 3 (#2463) mounts `ProfileControl` in the top bar on both form factors, which calls the same hook, and removed `ShellMounts`' mount, or the token would be fetched and the subscription tracked twice per sign-in.
- Recording the opened model in the workspace, `src/Components/Workspace/useRecordOpenedModel.js`, moved unchanged out of `ProjectsDrawer`. It lists the model under Ungrouped, or adds it to the project an armed "Add model" capture names and disarms the capture. Without it nothing lists an opened model and an armed capture is never consumed. It stays in `ShellMounts` after slice 6 (#2466): the Sessions drawer lists what it records but is unmounted while closed.

**Hashes not served until their slice.** With `?feature=shell2`, after slice 1 only `c`, `i` and `m` are live: `c` through `CameraControl` and the load, `m` and the notes fetch behind `i` through `useNotesSync`. (`about` also opens the first-visit dialog on load, because the store opens About for an `#about:` link; its menu and hash writes came with slice 6.) Every other prefix in §3.5 does nothing until the slice that owns its control lands:

| Prefix | Back in | Why that slice |
|---|---|---|
| `p` | slice 3 (live) | `PropertiesButton`; the hash is written by `ShellMounts#PropertiesSync` |
| `login` | slice 3 (live) | `ProfileControl` in the top bar owns the login dialog |
| `share` | slice 3 (live) | `ShareControl`, hosted unchanged (gated for a local file). It writes `share:`; a link carrying it opens nothing, in the old shell too (`Share/hashState.js#isVisibleInitially`) |
| `cp` | slice 4 (live) | Applied and cleared as in the old shell (CadView's view-terms step on load; `CutPlaneMenu` on a toggle, Clear all or drag), now with `CutPlaneMenu` mounted by `Shell/ViewTools.jsx`; the Cut chip shows a cold link's planes |
| `n`, `s` | slice 5 (live) | The path dropdown: `s` while it shows the search results, `n` while it shows the tree. Written by `ShellMounts#SearchHashSync` and `#NavTreeHashSync` (the dropdown is drawn only while open), from the same store flags the old shell's controls keep, so a link opens the same thing in either shell |
| `about`, `help` | slice 6 (live) | `ShellMounts#AboutMount` and `#HelpMount` draw the dialogs and write the hashes; the Bldrs menu only flips `isAboutVisible` / `isHelpVisible`, since it is drawn only while the drawer is open. The old shell never wrote `help:` (HelpControl only reads it); the new shell does, so a closed Help leaves the URL |
| `bot` | slice 7 (live) | `ShellMounts#ChatMounts` writes it from `isBotVisible` while the chat is open, under `assist`; a cold `#bot:` link opens the chat (the store reads it, as in the old shell) |
| `apps` | slice 8 (live) | `ShellMounts#AppsMounts` writes it from `isAppsVisible` (the drawer open, floating or pinned, or the phone's sheet; not the collapsed app bar, which is Apps closed). The top bar's Apps button, the app bar and More only flip the flag. A cold `#apps:` link opens the floating drawer or the sheet (AppsSlice reads it, as in the old shell) |
| `v` | slice 3 (live) | The GitHub source chip opens `VersionsPanel` as a panel host tenant; `ShellMounts#VersionsSync` writes the hash. Under `shell2` only: #1670 still owns re-homing Versions in the old shell (D13) |
| `open` | slice 3 (live) | `ShellMounts#OpenDialogMount` renders the Open dialog and writes the hash, because the alert's "Open" action and ShareControl's local-file "Open a file" already open it and only the old shell's button rendered it. Since slice 6 the Sessions drawer's "Add model" opens it the same way; the mount stays in `ShellMounts`. |
| `ic` | slice 2, by implication | A comment lives in the Notes panel; no slice says so. |

**Unit tests:** `shell2Mode.test.js` (each reason, the static kill switch beating a URL flag); `ShellRoot.test.jsx` (renders the regions; does not render `RootLandscape`); the implication in both mirrors (a test that the two `FEATURE_IMPLICATIONS` agree, if none exists).

**E2E** (`ShellRoot.spec.ts`, `describeMobileAndDesktop`): with `?feature=shell2`, the frame's test ids are visible and `RootLandscape-RootStack` is absent; the model loads; the canvas takes the pointer between capsules; an alert and the loading backdrop show; a `#c:` link restores the camera, cold and on the same page; a placemark link (`#m:…;i:`, opened cold so Notes starts open) shows its marker; a first visit gets About. Without the flag, `RootLandscape-RootStack` is present.

**Stop and ask** if any existing spec changes, or if a must-mount piece depends on `RootLandscape`'s DOM.

### Slice 2: Panel host and Notes (#2462)

**Add:**

- `src/store/ShellSlice.js`: `openPanels: string[]`, `pinnedPanels: string[]`, `panelWidths: {[id]: number}`, `minimizedPanels: string[]`, `sheetHeight: 'half' | 'full'`; actions `openPanel(id, isPhone)`, `closePanel(id)`, `pinPanel(id)`, `unpinPanel(id)`, `setPanelWidth(id, px)` (clamps to 180–560), `toggleMinimized(id)`, `setSheetHeight(h)`. Phone: `openPanel` replaces any open sheet. `panelWidths` is keyed by column, not panel: the right-hand stack's one width is `panelWidths.right` (§2.4), and the chat and Apps take keys of their own.
- `src/Containers/Shell/PanelHeader.jsx`: title, Pin/Unpin, Minimize/Restore, Close; props `{id, title, isPinned, isMinimized}`.
- `src/Containers/Shell/PanelHost.jsx` (desktop: floating stack and the pinned column, resize handle with 16px arrow steps) and `PanelSheet.jsx` (phone: half/full, drag handle). A panel registry maps ids to `{title, render}` so later slices add tenants without editing the host.
- Notes tenant: `NotesPanel` in the host; a Notes button in `TopBar2` (only for a GitHub model, as `NotesControl` decides today) that toggles `isNotesVisible`. `NotesControl`'s fetch-and-markers work is already `useNotesSync`, mounted by `ShellMounts` since slice 1, and that mount keeps writing hash `i` through `useHashState`: slice 3 moves a phone's Notes into the More menu, which is mounted only while open, so the hash can't live in the button. The feature's flag and `openPanels` are kept in step both ways by `Shell/usePanelSync.js` (whichever changed wins), mounted beside `useNotesSync`; the registry is `Shell/panels.jsx`.
- The notes fetch still runs only while Notes is open, as it does in the old shell (`useNotesSync`), so notes' placemarks appear once Notes has been opened, not before. Fetching with the panel closed is a Notes behaviour change and stays with #670.

**Unit tests:** `ShellSlice.test.js` (clamp, phone replace, pin/unpin), `PanelHost.test.jsx`.

**E2E** (`PanelHost.spec.ts`): desktop opens Notes floating, pins it, resizes by keyboard, unpins, closes; phone opens the sheet, goes full, closes. `#i:` opens Notes cold.

**Stop and ask** if `NotesPanel` needs a behaviour change to live outside `SideDrawer`.

### Follow-up B: Notes as issues (#2485)

The owner compared the build with the mocks on 2026-12-06: "notes: adopt yours, with the change that top-level items are issues, not comments, so a blue + button instead of a send, to initiate a new item. once a top-level item is activated, its thread is comments."

**As built:**

- **One body for both form factors.** `panels.jsx` renders `<NotesPanel isHosted/>`, and `isHosted` returns `Notes/HostedNotes.jsx` before any of the old shell's layout. The old shell never passes the prop, so its drawers, `TabbedPanels` and the workspace drawer render exactly as before. Header, pin, float, resize and the phone sheet stay the host's (`PanelHeader`, `PanelHost`, `PanelSheet`).
- **The list.** One bordered row per issue on the panel body's padding (`NOTES_BODY_PAD`, gap `NOTES_ROW_GAP`). A row's head is one button: avatar (`NOTE_AVATAR_DESKTOP` 20px, `NOTE_AVATAR_PHONE` 32px), author, when it was written, and the issue's title under them. Under the head, chips at the mocks' placemark chip's size (`NOTE_CHIP_HEIGHT`): **Placemark** when the issue has a marker (the pin keeps the active and inactive marker colours), **View** when its body carries a camera link (the old footer's camera button), and a grey "N comments" while the row is closed. The when-text is `Notes/noteWhen.js`, in the mocks' words ("10 min ago", "1 h ago", "Yesterday", "2 days ago", then a date).
- **The blue +.** After the last row, where the mocks put the composer, a composer-shaped row says "New issue" and ends with the blue + (`NoteAccentButton`, the theme's accent). It opens the old create-note flow (`isCreateNoteVisible`) in place of the row: Title, an optional Description, Cancel and a blue + named "Create issue", which calls the same `createIssue`. Focus moves into the title. Signed out, the + shows the old shell's "Please login to create notes." with Cancel. There is no comment composer at the list level. `useNotesSync` refetches the list when the form closes, but not while an issue's thread is open with markers down (that guard keeps a thread's comment markers from being replaced by the list's). The old shell only offers the form with no issue open; the hosted list keeps an open thread beside it, so after a create with a thread open the hosted form reads the list again itself (`NoteCardCreate#createHostedIssue`, `useNotesSync#issuesToNotes`, the same mapping). Only the list is written: the open thread and its markers stay as they were, and the new issue's own placemarks (the form has no placemark control; only a placemark link typed into the description) are read with the rest once the thread closes and `useNotesSync` refetches.
- **An opened issue.** The head toggles: it selects the issue as the old card's body did (`selectCard`: `selectedNoteId`, `#i:<id>`, the camera it carries) and, on an open issue, closes it as the old NotesNavBar's back button did (`deselectCard`: clears the selected placemark and the `ic` term). The open row takes the selected wash and shows the body (markdown and its placemark links, as before), a row of actions, then its thread, inside the same row, behind the mocks' left rule (`NOTE_THREAD_RULE`). The other rows stay listed. A link or a placemark that opens an issue scrolls its row into view.
- **The thread is comments.** Each comment is author, when and its text, with its own actions. At the end, the comment composer: one field, Place mark (the old temporary placemark toggle) and the blue send, "Post comment", on the old `createComment`. Signed out it says "Please login to leave comments."; a locked issue says "The note is locked."
- **Everything else stays reachable.** Edit and delete stay in the author's ⋮ menu at the row's (or comment's) top right; editing swaps the text for a field and shows Add placemark, Save and Cancel in the actions row, on a closed row as well as an open one (editing counts as open for the actions row; it doesn't open the issue, which would also move the camera). A closed row in edit mode doesn't show Share: Share copies the page's URL, which names an issue only while it is open (review of #2491). Open in GitHub uses the row's own issue number, so it stays. Share copies the issue's link (or a comment's, with its `ic` term) and Open in GitHub opens it, both on an open issue and on each comment. Take screenshot stays behind `?feature=screenshot`.
- **Data flow unchanged.** The comments fetch and its markers moved verbatim from `Notes.jsx` into `Notes/useNoteComments.js`, which both lists call, so the old and new panels read and write the same store fields and hash terms. NoteCard, NoteFooter, NoteCardCreate, NoteContent, NoteBodyEdit and NoteMenu each take `isHosted` (NoteMenu a `buttonSize`) and draw the new layout from their own handlers (`Notes/NoteRow.jsx` lays out a row); the old render paths are untouched. No analytics added.

**Decisions the spec left open, made here (owner may revisit):**

- An issue's row shows its title, not its body: issues carry both, and bodies often hold raw placemark and camera links. The body shows once the issue is open.
- The new-issue form keeps its description in its own state, not in the store's `body` that the old form shares with the comment box, so a new issue's description never appears in an open issue's comment composer.
- Comments render as author and time over the text, not the mocks' one-line "**Name**: text", since a comment is markdown that can run to paragraphs and carries its own actions.
- The open issue's actions (Share, Open in GitHub) and each comment's sit in a row under the text, as small icon buttons; on a closed row only the chips show.
- Edit on a closed issue edits it in place rather than opening it first: opening also selects it, moves the camera to the view it carries and writes `#i:`, none of which an edit asks for.
- No Enter-to-send: the comment field is multiline, as the old one is, and posts with the send button.
- Copy: the signed-out and locked messages are the old shell's words ("Please login to create notes.", "Please login to leave comments.", "The note is locked."), so they still say "notes" where the new labels say "issue". The empty list says "No issues yet."

**Invented or mapped values:** the mocks' 13px and 12px text are the theme's `body2` (16px; the theme has no smaller size, as for the rest of the shell), the grey 12px when-text is `text.secondary`; `#00f0ff40` is `secondary.selected`; the row's 0.12 ring `secondary.workspaceEdge`; the composer's and thread rule's 0.26 outline `action.disabled`; the chips' `#eeeeee` `action.selected`; the composer's white `background.paper`; the + and send `accent.main` on `accent.contrastText`, hover `accent.dark`. Buttons are 26px on a desktop (`PANEL_BUTTON_DESKTOP`) and 44px on a phone, where the chips are 44px tall too.

**Unit tests:** `Notes/HostedNotes.test.jsx` (the list and the +, no list-level comment composer; creating an issue; signed out +; opening and closing an issue in place with its thread and composer; posting a comment; signed out thread; Save and Cancel, and no Share, when editing a closed issue with no chips; the list read again after a create with a thread and markers open, the thread and markers kept), `Notes/noteWhen.test.js`.

**E2E** (`Notes/HostedNotes.spec.ts`, desktop and phone): signed in, open Notes, rows stacked in the panel and the + after the last (boxes), start an issue (focus in the title, the POST and its payload, the form closes), open the first issue (thread inside the row's box, comments, the composer's send enabled once typed), post a comment (the POST to that issue's comments and its body, the composer empties, the comment joins the thread and is still there once the thread is read again), close it (the closed row counts the new comment), then edit the closed row from its ⋮ menu (Save and Cancel present, no Share, Cancel leaves editing) and open it (Share present); a `#i:<id>` link opened cold shows that issue open with its thread and the signed-out line.

**Changed in the GitHub mock** (`__mocks__/api-handlers-github.ts`, review of #2491): a new comment used to get an empty 201, which `NoteCardCreate#createNewComment` can't read (it throws on `res.data`), so no E2E could post one. The mock now answers with the comment, as GitHub does, and until the page reloads its comments read lists the posted comments and its issues read counts them. A post reads the thread again and closing a thread reads the list again, so without that the comment would vanish from the thread and the count from the row.

**Found, not changed:**

- The old shell's create form keeps the description in the store's `body` after creating a note, where its comment box picks it up. Left as is in the old shell.
- The mocks' New dots, unread count, `@bld` mentions and session chips have no data behind them in Notes today (no read state; no link from an issue to a session), so they are not drawn.
- The mocks' placemark chip names its element (`1 Roof deck`); a note's marker carries coordinates, not an element, so the chip says "Placemark".
- The old NotesNavBar's previous and next have no counterpart: every issue stays listed, so another issue is one click away.
- `Connections/RecentFilesList.jsx` has its own private relative-time formatter with other wording; `noteWhen.js` is separate rather than a change to it.

### Slice 3: Top bar (#2463)

**Add:** `BarDropdown.jsx` (anchor, `open`, `onClose`, Escape, outside click, focus return; the one dropdown every bar menu uses), `PathCapsule.jsx` (source chip, format chip, crumbs; crumb logic extracted from `TopBar.jsx` into `src/Containers/Shell/pathCrumbs.js`, used by both until the old bar goes), `PropertiesButton.jsx` (320×≤420 dropdown with Pin → panel host, hash `p`), `MoreMenu.jsx` (phone). Right capsules: `ProfileControl`, `ShareControl` (Disabled until hosted).

**As built:**

- `BarDropdown` is a portalled, non-modal MUI `Popper` (the bars' `pointer-events: none` would otherwise reach it) with a `ClickAwayListener` on pointer down that ignores the anchor (whose click is the toggle). Escape is handled on the dropdown itself and stops there; focus moves inside on open and back to the anchor on Escape. `role` is `dialog`, or `presentation` for a menu with a `MenuList` inside.
- Properties, Versions: panel tenants (`panels.jsx`), synced by `ShellMounts#PropertiesSync` and `#VersionsSync`, which also write the `p` and `v` hashes, mounted while `isPropertiesEnabled` / `isVersionsEnabled` (the old shell's mount conditions; PropertiesControl also needed a selection, but its hash writer is now kept for as long as Properties is enabled). On a desktop Properties is in the host only while pinned. Both tenants render their old content: `PropertiesPanel`'s body without its title bar (`PropertiesBody`, extracted), and `VersionsPanel` unchanged, which still draws its own title row (Refresh, Close) under the host's header.
- The load report's dialog is `LoadReportControl#LoadReportDialog`, extracted; the format chip opens it and is disabled while `LoadReportControl` would hide its "i".
- `ProfileControl` and `ShareControl` are hosted unchanged, their toolbar buttons sized to the capsule. `ProfileControl` is mounted once per form factor (on a phone too, §2.1), so its refreshAuth listener runs once.
- No Apps placeholder: slice 8 adds the button, and a control that does nothing isn't shipped. No Sign up (§4, class b row).

**Unit tests:** `pathCrumbs.test.js` (named, anonymous, no selection, the sources, the format), `BarDropdown.test.jsx`, `TopBar2.test.jsx` (crumbs, chips, Properties dropdown and Pin, flags, the More menu, one refreshAuth listener), `ShellMounts.test.jsx` (the `p` and `v` hashes and syncs).

**E2E** (`TopBar2.spec.ts`): select an element, see its crumb; open Properties, pin it; open the load report from the format chip; phone: Properties from the path, Notes from More; a GitHub model's source chip opens Versions; cold `#p:`, `#v:` and `#login:` links.

**Stop and ask** if `TopBar.spec.ts` (flag off) would need to change for the extraction.

### Slice 4: Bottom bar (#2464)

**Add:** `VisionMenu.jsx` (on `BarDropdown`), `ToolChips.jsx` (selectors `isTempIsolationModeOn`, `hiddenElements`, cut planes, `walkMode`), `SelectionChip.jsx` (`selectedElements`), `ViewCard.jsx` (desktop card above the bar; phone sheet via the panel host) hosting `CutPlaneMenu` and the Display menu (`ResidencyControl`). Actions go through the same calls as `ElementsControl.jsx`, each followed by `noteUserDisplayChange()`. Clear calls the `deselectItems` prop.

**Unit tests:** chip visibility from store state (`viewToolsState.test.js`, `BottomBar2.test.jsx`); the Vision menu's items by `isModelReady`; the owners' hosting and syncs (`ViewTools.test.jsx`); each owner's hosted mode beside it (`CutPlaneMenu.hosted.test.jsx`, `ResidencyControl.hosted.test.jsx`).

**E2E** (`BottomBar2.spec.ts`): a canvas pick, Isolate from the selection chip, the tool chip (a phone: the badge and the ticked row) and the `#d:iso=` term appear, turn it off; Hide and show again (also with another element selected, from the Vision menu's ticked Hide); add a cut plane from the Cut card (a phone: sheet), see its chip and `#cp:`, clear it; `#cp:` cold shows the chip; the Display card's grid switch on the grid fixture, drawn before the card ever opens; Walk on and off.

**Stop and ask** if `CutPlaneMenu` or `ResidencyControl` can't render outside their menu anchor without a behaviour change.

**As built:**

- **Owners stay mounted; their rows move.** `CutPlaneMenu` and `ResidencyControl` carry effects that must run with their menus closed: the clipper bound to the model and a dragged plane written to `#cp:` (`CutPlaneMenu`); the residency controller and motion driver, a `#d:` link's display applied on load, and the grid overlay (`ResidencyControl`). Before this slice none of them ran under `shell2`: a grid model showed no grid and a `#d:color=src` link didn't recolour. Each gained an `isHosted` mode (no button) with a `hostEl` it portals its unchanged rows into; `Shell/ViewTools.jsx`, mounted by `ShellMounts`, mounts both under `ElementsControl`'s conditions (`CutPlaneMenu` only outside isolation, as `ElementsControl` unmounts it then; `ResidencyControl` always). The card body, on the desktop card or the phone sheet, hands its element over through `Shell/viewHosts.jsx` (a context `ShellRoot` provides). Their state lives in the always-mounted owner, so opening, closing, switching cards or crossing from card to sheet never resets it. Flag off, both render exactly as before.
- **The card.** `ShellSlice` gains `viewCard` (`'cut' | 'display' | null`). A desktop draws `ViewCard` above the bar's right end (left of a right-hand panel while one is open); it does not close on a pointer down outside, so the user can drag a plane or add another, and closes from its Close or Escape (focus back to the eye). A phone shows panels `cut` and `display` in the host, kept in step with `viewCard` by `usePanelSync`. Isolating closes the Cut card, since its owner unmounts then.
- **Actions.** `Components/elementsActions.js` holds `ElementsControl`'s isolator calls, each followed by `noteUserDisplayChange()` where `ElementsControl` called it, and `elementToolsState` (its offer conditions); `ElementsControl` now calls them. `WalkControl#toggleWalk` is the person button's action. Tool chips turn a tool off with the old control's own action (`Shell/viewToolsState.js#turnToolOff`; the Cut chip is Clear all).
- **Which tools are on** (`viewToolsState.js#onTools`): isolation; hidden elements and cut planes only outside isolation, as `ElementsControl` hides Show all and the cut-plane menu then (a chip for either would do nothing); walk, placing or walking. Desktop: a chip each. Phone: the eye's badge counts them (and its name says the count), and the Vision rows are ticked (Cut says "N on").
- **Stages.** Rows the old shell would not offer are in the Disabled stage with the reason as a second line (`aria-disabled`, still reachable by the arrow keys through `disabledItemsFocusable`): Isolate and Hide without a selection or before the model is ready; Hide and Cut during isolation; Cut and Walk before the model is ready; Display when neither the Display menu (`ResidencyControl`'s `onOfferChange`) nor the ViewCube switch has anything. Walk is left out where the viewer has no walk controller, as `WalkControl` is.
- **Hide** is a checkbox of "something is hidden": ticked, activating it is Show all, whatever is selected (so a phone, whose selection chip menu is the only other place for Hide, can still reach it); unticked with a selection, it hides the selection. Hiding more while some are already hidden is the selection chip's Hide.
- **Cut waits for the model.** The Cut row is disabled until the model is ready, where the old shell's Section button was not.
- **ViewCube (D7).** A "View cube" switch in the Display card, under `ElementsControl`'s conditions (not during isolation or a walk). CadView still mounts the widget whenever the store says so, so before this slice a stored "shown" left a cube under `shell2` that only its own close could hide.
- **Selection chip.** Desktop "Selected N", phone "N" (44px); the menu's first line names a single element by the top bar's element crumb. Isolate and Hide leave it open, Clear and Properties close it. (Follow-up G names one element's chip after it and tints it; see there.)
- **No nested portals.** Neither card hosts a `Menu`, `Select` or `Popover` (the Display menu's controls are radios, switches and sliders), and the card doesn't close on an outside pointer down anyway; the two bar menus hold only rows.

### Slice 5: Path dropdown (#2465)

**Add:** `PathDropdown.jsx` (search field via `SearchBar` with `fullWidth`, `takeFocus` off on a phone; list/tree switch; Close; hashes `s`, `n`). **Change:** `NavTreePanel` gains an optional `rootId` (default: today's root) and the shell renders an "Up to parent" row above it. Structure/Type uses `NavTreePanel`'s existing toggle, moved to the top in the shell.

**Unit tests:** `NavTreePanel` with `rootId`; up-to-parent at the root is disabled.

**E2E** (`PathDropdown.spec.ts`): search a name, select a hit; tree mode, step up, select a node; phone opens tree mode without the keyboard.

**Stop and ask** if scoping results to the subtree turns out to be needed for the slice to make sense; that is #1669/#1699.

**As built:**

- **State is the old flags.** The dropdown is open on the results while `isSearchBarVisible` and on the tree while `isNavTreeVisible` (`Shell/pathDropdownState.js`), each counted only while `isSearchEnabled` / `isNavTreeEnabled` is on. The shell's own actions set one and clear the other; a link carrying both opens the tree and both hashes stay until the user switches or closes. `CadView#resetState` (a model change, Clear) clears both, so it closes the dropdown as it closed the old search bar and drawer. The hash writers are in `ShellMounts`, under the old controls' mount conditions, because the dropdown is drawn only while open; a cold link's flags are set by the slices' `isVisibleInitially`, the same read in both shells, so there is no shell-only branch.
- **Opening.** The crumbs and a search icon are one button (`TopBar2-PathButton`, the capsule's height: 44px on a phone). A desktop opens the results with the field focused; a phone opens the tree and focuses nothing that brings up the keyboard (BarDropdown focuses its paper). Each falls back to the other mode where its feature is off; with both off the crumbs are text, as before. A second click on the path closes it.
- **Mounted once.** `PathDropdown` is mounted in `TopBar2` outside the two form factors' layouts and hangs from whichever path button is drawn (`PathCapsule`'s `crumbsRef`). Inside `PathCapsule` it would remount when a resize crosses the breakpoint (the capsule moves between parents) and lose the typed text. The header (switch, `SearchBar`, Close) stays at one place across the list/tree switch, so `SearchBar`'s typed text survives it; the tree's expansion is the store's. `PathDropdown.test.jsx` checks the switch and the breakpoint keep the same field, its text, the root and the expansion.
- **Search is `SearchBar`, unchanged.** Hosted with `fullWidth` and `takeFocus` on a desktop's results only, and without `onCancel`/`onSuccess`, so a blur doesn't close the dropdown and a search keeps it open on its results. Results are `searchIndex.search(q)`, the call `CadView#applySearchQuery` selects from, so the list holds exactly what the search selected; labelled as the tree labels them, with the type prettified. A hit is selected through the tree's funnel (`selectWithShiftClickEvents`, the same arguments a tree row passes). At most 200 are drawn, with a line saying how many there are (a type search can match thousands); only those are labelled.
- **A hit per occurrence.** The index holds ids only, and a STEP tree repeats a reused part's NAUO ids under each occurrence of its sub-assembly (`step-occurrence-selection.md`). So each id is looked up in the tree and every node that has it is a hit (`pathDropdownState.js#searchHits`), keyed by its occurrence path and selected through it, as that occurrence's tree row is; a hit shows as selected by the rule the tree's rows use. An IFC id has one node, so nothing changes there. The search itself still selects by id, so after a search every occurrence's hit shows selected.
- **Nested popups.** `SearchBar`'s Autocomplete popup is portalled, but it is a React descendant of the dropdown, so picking a suggestion doesn't count as a click outside; Escape closes the popup first (MUI stops it there) and the dropdown on the next press. Both are unit-tested.
- **The tree.** `NavTreePanel` gains four optional props, all off in the old shell: `rootId` (a `NavTree/treeRoot.js` key: an IFC expressID, or `o:` plus a STEP occurrence path, since STEP ids repeat across a reused part's occurrences; an unknown key falls back to the model's root), `isHosted` (no Panel title, Close or toggle; arrow keys move between rows, Right opens then steps in, Left closes then steps out; the types tree's names prettified; an ARIA `tree` of `treeitem` rows with `aria-level`, `aria-selected`, and `aria-expanded` on rows with children), `navigationMode` (the host's Structure / Type) and `rowMinHeight` (hosted only; a phone gets the 44px touch target, as the list's item size and not only the row's CSS, so the virtualized list scrolls to the row it draws). The Structure / Type tabs are the shell's, driving that prop.
- **The root.** Follows the selection (the STEP occurrence, else the first picked anchor) until the user moves it: "Up to parent", or a shift-click, which keeps the dropdown open on the root it was made on (`pathDropdownState.js#pathTreeRoot`). Each open, and each switch to the tree, follows the selection again; so does a model change, since the user's root is held with the tree it was chosen in. Following, rather than reading the selection once at open, is what makes a cold `/<element>#n:` link, which opens the tree before the selection lands, end rooted at the element as an in-app open does. Selecting without shift closes the dropdown, so the root never jumps under the pointer. Each new root is opened (added to `expandedElements`, nothing closed), so stepping up shows the element among its siblings. The Type tab ignores the root and has no Up row.
- **Accepting.** A click or Enter on a hit or a tree row selects it and closes the dropdown (the mocks); a shift-click adds to the selection and leaves it open. The tree's eye and expand toggles don't accept.
- **Focus.** Closing by Close, by Escape or by accepting a row gives focus back to the path button. A pointer down outside leaves it: the user has moved on to what they pressed.
- **History.** Opening the dropdown adds two history entries, from the `s` / `n` hash writers it shares with the old shell; #2479 records those duplicate entries.
- **Not built.** The mocks' combobox keys from the field (Up/Down through the suggestions) are `SearchBar`'s Autocomplete's own today; Tab moves from the field into the list. Suggestions, scoped results, "N matches" and find chips stay with #1658.

**Decisions the spec left open, made here (owner may revisit):**

- "Up to parent" at the model's root is shown in the Disabled stage, as §8's unit test says; the mocks hide it there.
- The dropdown closes on a pointer down outside it (BarDropdown), a canvas pick included; the old shell's tree drawer stayed open beside the canvas.
- A phone's dropdown is the full width, `min(420px, 60vh)` tall, so the scene shows under it.

**Found and fixed on main:** selecting a single row after a search cleared the selection, in both old shells and so in the dropdown's hits, which go through the same funnel. That was a bug on main, issue #2476, fixed by PR #2477; `PathDropdown.spec.ts` now asserts that a picked hit is then the selection, alone, in the store and the scene.

### Follow-up C: model tree, load report and Versions (#2486)

The owner compared the build with the mocks on 2026-12-06 and asked for the mocks' model tree ("navtree: adopt yours"), load report ("Load report, adopt yours") and Versions ("Versions, adopt yours"). Layout and look only: the same store fields, hashes, data and navigation, and the old shell renders each surface exactly as before.

**As built:**

- **Tree rows.** `NavTreePanel` gains one more hosted-only prop, `rowLayout` (`{indent, caretWidth, iconSize}`), which the path dropdown passes; with it each row is `NavTreeNode`'s `HostedNavTreeNode`: the depth's indent (`PATH_TREE_INDENT`, 14px; `PATH_TREE_INDENT_PHONE`, 16px), a caret button in a fixed column (`PATH_TREE_CARET_WIDTH` 18px; 36px on a phone) that a leaf keeps empty so names line up, then the row: the name on one line, ellipsized, and the kind after it. The kind is `getVisibleNodes`' new `hasKinds`: an IFC node's `type` prettified, a Type-tab group's element count, nothing for STEP and scene-graph nodes (their `type` is not a name a user knows). Rows are one line, so a desktop now passes `rowMinHeight` too (`PATH_ROW_HEIGHT`, 28px), which is the virtualized list's item size, as a phone's 44px already was. The selected row's wash is `secondary.selected`; hover is `action.hover`. The row keeps every test hook, handler and `data-*` attribute, the label's `NavTreeNodeLabelId` (what `RenderRow` measures), the eye, and slice 5's keyboard, ARIA tree, root, search and selection sync. Without `rowLayout` a hosted row is drawn as before.
- **The search row.** The dropdown's header is one field: `background.default` with an inset hairline, holding the Results / Tree switch (a desktop's two halves share one outline, as the mocks' segmented control; a phone keeps two 44px buttons), `SearchBar` with its outline removed by the host's styles and the placeholder "Search in this model", and Close. The Structure / Type tabs are 26px on a desktop, the chosen one in the primary ink and medium weight over a 2px rule in the same ink. "Up to parent" puts its arrow in the caret column, so the parent's name lines up with the rows'.
- **Load report.** The format chip opens `LoadReport/LoadReportCard.jsx` in a `BarDropdown` (348px, `LOAD_REPORT_WIDTH`; no taller than the viewport less `LOAD_REPORT_VIEWPORT_MARGIN`, so on a short window the card scrolls inside and Copy report stays reachable), so Escape, a pointer down outside and the focus return are every bar menu's, and a second click closes it. The modal dialog stays the old shell's. `LoadReport/loadReportLayout.js` places each line and changes none: the Model line's text (the last one: a load writes the format's subset first and the header's fuller line once it parses), the Location line's (`model/earthFrame.js`), the Total line's model summary (`vertices=`, `triangles=`, `units=`, read into a Geometry and a Units row, each value running to the next ` key=` so ShareIfcLoader's `units=0.3048 m` stays whole, the counts grouped in the reader's locale), stages (a label without a colon, an optional frozen bar, a time) with their own time text in a right-aligned monospace column and the whole line as the row's tooltip, Total with a rule above its time, Memory (Total's `start → end MB heap`), then every other line as a note (warnings, health, engine source, preview, renderer). The host and engine lines are in the full report only. "Full report" shows every line verbatim (`LoadReportText`, kept); "Copy report" copies them and says "Report copied" for 2s instead of a snackbar. Nothing reaches Sentry or the console that didn't before.
- **Versions.** `VersionsPanel` gains `isHosted`, which the tenant passes: no title bar of its own (the host's header has the title and Close), and `Versions/VersionsList.jsx`: a header line ("Versions", the route's ref on the right, a pinned sha shortened), then a `menuitemradio` row per commit in a `MenuList` (so Up and Down move): a radio dot, the message's first line (medium weight on the version on screen; the whole message is the tooltip) over the author and when (`versionRows.js#commitWhen`: "2 hours ago", "Yesterday", "Last week", then the date), "Latest." before the newest, the 7-character sha, and a check on the current row. While an older version is on screen, "Back to the latest version" follows, which is the old title bar's Refresh (`navigateToMain`). The row click is the timeline's (`navigateToCommit`), and which row is current is the timeline's rule (`versionRows.js#currentCommitIndex`; the timeline keeps its own copy). The list keeps the `timeline-list` test id.

**Unit tests:** `loadReportLayout.test.js` (every kind of line, the later Model line winning, a Total without a heap or summary, a stage after Total), `LoadReportCard.test.jsx` (the rows, Full report verbatim, Copy), `versionRows.test.js` (current row, sha, title, the relative dates), `VersionsList.test.jsx` (rows, current, the way back, loading and error), `VersionsPanel.test.jsx` (hosted: no title bar, back to main), `NavTreePanel.hosted.test.jsx` (indent, caret column, kinds, the Type tab's counts, and no change without `rowLayout` or outside the hosted tree).

**E2E:** `PathDropdownTree.spec.ts` (the field's parts in one row inside it, the indent between a storey's name and its element's, a leaf's empty caret column, one-line rows at 28px and 44px, the kind beside the name, the selected and hover washes, a picked row selected); `LoadReport/loadReportCard.spec.ts` (desktop: the card under the chip at 348px, the times' one right edge, Full report equal to the store's lines, Copy report into the clipboard, Escape back to the chip; a phone has no format chip); `Versions/VersionsList.spec.ts` (from a `#v:` link on both: the rows' parts left to right and on two lines, the check, opening the older version, back to the latest). `TopBar2.test.jsx` and `TopBar2.spec.ts` open Full report before reading the log.

**Decisions the spec left open, made here (owner may revisit):**

- The mocks' Versions is a menu hanging from the source chip; it stays a panel host tenant (§2.1, slice 3), drawn as that menu's content. The header line repeats "Versions" under the host's title, as the mocks' menu has it.
- The tree keeps the eye where an element can be hidden, where the mocks draw a cube for "in the scene"; the eye shows on exactly those rows, and taking it away would take Hide out of the tree.
- The selected row keeps a wash (the selection's); the mocks have none, only the highlighted row's. Hover uses the theme's hover, so the two don't read the same.
- The Type tab's element rows show no kind; the mocks' desktop puts the container's name there, the Mobile board nothing. The container isn't on the types map's elements.
- A type's kind is `prettyType`'s ("Building Storey"), not the mocks' shorter names ("Storey").
- The card's Full report starts collapsed, as the mocks'; the stage rows show the stage's time and keep its heap delta in the tooltip and the full report.
- The search field's placeholder is "Search in this model" whatever the tree is rooted at: the search is the whole model's (#1658 owns scoped search), so it never says "in this element". To fit it, the host moves Autocomplete's clear button to the input's right edge and keeps only its width free.
- Type sizes are the theme's (`body2`, `caption`), not the mocks' 13px and 12px; monospace is the old dialog's (`monospace`), as the theme has no monospace token.

**Found, not changed:**

- A phone has no load report in the new shell: the format chip is a desktop affordance and the Mobile board draws no report. The old shell's "i" is not mounted under `shell2`; the snackbar's expando shows the lines during the grace period only.
- The mocks' Source row ("This device, cached copy of an uploaded file") has no line in today's report, so the card doesn't draw it.
- The mocks' "You" for the signed-in user's own commits needs their GitHub login beside the commit's author; useVersions keeps only the author's name.
- `VersionsPanel#navigateToMain` goes to `main`, not the repository's default branch (its own TODO), so "Back to the latest version" does too.
- The old panel showed "Error: error" for a failed fetch (a literal, not the error); the hosted list says "The versions could not be loaded." The old panel is left as it is.

### Slice 6: Sessions drawer (#2466)

**Add:** `SessionsDrawer.jsx` (264px column; phone full screen, closes on pick), `SessionsToggle.jsx`, `BldrsMenu.jsx` (About with the first-visit logic moved from slice 1's mount, Pricing, News; Help and Shortcuts per D7; Sign up was planned here and left out, "As built"). Data: `WorkspaceSlice` projects and models plus a Recents group, reusing the list logic in `ProjectsDrawer.jsx` (extract shared pieces rather than copy).

**Unit tests:** grouping, Recents, collapse.

**E2E** (`SessionsDrawer.spec.ts`): open, open another model from it (in-app open), collapse; phone closes on pick.

**Stop and ask** if anything needs sessions as data (§4 (c)).

**As built:**

- **What stays in `ShellMounts`.** The drawer is drawn only while open and a phone's closes on a pick, so everything that must run or show with it closed stays in the always-mounted `ShellMounts`, each mounted once: `ModelRecorder` (`useRecordOpenedModel`: a model opened by a link, a drop or the Open dialog is still listed and an armed "Add model" capture consumed), `OpenDialogMount` (the Open dialog and the `open` hash; "Add model" only arms the capture and sets `isOpenModelVisible`), and three dialog mounts the Bldrs menu flips flags for: `AboutMount` (About for the first visit, an `#about:` link and the menu, writing the `about` hash as AboutControl did; slice 1's `FirstVisitAbout` grown), `HelpMount` (HelpControl's `HelpDialog`, the `help` hash) and `ShortcutsMount` (`ShortcutsControl`'s dialog, now exported; `ShellSlice.isShortcutsVisible`). Nothing in the drawer or the menu owns a hash; the drawer's one effect is focus on open and close ("Keyboard" below).
- **One grouping seam and one set of row actions, shared with ProjectsDrawer.** `Components/Workspace/groupByProject.js` turns the workspace's data into groups and rows: projects in their stored order (collapse is `WorkspaceSlice.expandedProjectIds`, shared with ProjectsDrawer and persisted), and Recents, which is ProjectsDrawer's Ungrouped, in the order each caller names (`recentsOrder`: newest first here, the store's oldest-first order in ProjectsDrawer, as before). ProjectsDrawer draws its project groups and its Ungrouped list from it (no search and no Ungrouped collapse there, so nothing changes); a session grouping will be a second function (the owner's framing, §2.5). What a row does is one hook, `Components/Workspace/useWorkspaceDrawerActions.js`: open a model in-app, "Add model" (arm the capture, show the Open dialog), file into a project. The one difference is a named option: ProjectsDrawer's Ungrouped rows keep an armed capture (`isCaptureKept`), as they always have; every Sessions drawer row disarms. Also extracted from ProjectsDrawer, unchanged: `NewProjectDialog.jsx`, `workspaceModelLabel.js`, `ProjectsDrawer#useRemoveWorkspaceEntries` (a removal closes the model no entry holds, #2455; exported from ProjectsDrawer.jsx rather than moved, because its `setModelPath` call is the one `routes/modelOpenWriter.test.js` allows, by that file's name, so the hook moves with the old shell's deletion), and `useRecordOpenedModel#currentModelPathOf`; LogoMenu's `MARKETING_LINKS` is exported for the Bldrs menu.
- **The drawer.** `SessionsDrawer.jsx`, in `ShellRoot`'s sessions slot. Header: "Sessions" and a collapse button that closes it. A search field under it filters by model name, keeping every model of a project whose name matches; while searching every group shown is expanded and the group collapse buttons are disabled. Project groups: an uppercase label that is the collapse button, a More menu (New project, Delete project), model rows (open in-app with `navigateToModel` after disarming a capture, as ProjectsDrawer's rows; a Remove button), and "Add model" while `isOpenEnabled`. Recents: collapsible (`ShellSlice.isRecentsCollapsed`), each row with a menu (Add to each project, Remove), shown only while it has models. The model on screen is marked (`aria-current`, the selected wash). The foot is the Bldrs menu.
- **Both form factors are one element.** A desktop draws a 264px positioned column (it paints over the canvas, as ProjectsDrawer does); a phone draws it `position: fixed` over the whole screen at `zIndex.drawer` (BarDropdown's menus and MUI dialogs still go over it). The same element either way, and the search text (`ShellSlice.sessionsQuery`) and collapse state are store state, so a resize across the breakpoint or a close and reopen keeps them (`SessionsDrawer.test.jsx` resizes the real window). A phone closes on a model pick and on "Add model".
- **Keyboard.** The toggle is a disclosure button: `aria-expanded`, and `aria-controls` naming the drawer only while it is open, since the drawer is not in the DOM while closed. On open, on both form factors, focus moves to the drawer's collapse button, its first control (not the search field, whose keyboard would cover a phone's list); the toggle comes after the drawer in the DOM, so with focus left on it Tab would walk away from the drawer. On a close by Escape (in the drawer or on the toggle), by the toggle or by the collapse button, and on a phone's close on a model pick, focus goes to the toggle. On a phone, "Add model" gives the toggle focus before the Open dialog opens, so the dialog hands it back there on close rather than to the removed row; on a desktop the drawer stays and the row gets it back.
- **Escape and outside clicks.** Escape anywhere inside closes the drawer and focuses the toggle, and Escape on the toggle closes an open drawer. The menus inside are BarDropdowns, portalled but React descendants of the drawer, and stop their own Escape, so one press closes one thing; New project is a MUI Dialog, whose Escape MUI stops. A pointer down elsewhere in the drawer closes an open menu. All unit-tested on the real structure.
- **The toggle.** `SessionsToggle.jsx` in the top bar's Sessions capsule (`TopBar2-Sessions`, kept), at the capsule's height, Active and `aria-expanded` while open ("Keyboard" above). No current-session tag (§4 (c)). The drawer starts closed on both form factors and its open state is per page, not persisted (§3.5).
- **The Bldrs menu.** `BldrsMenu.jsx`, a BarDropdown from the mark (its tooltip carries the version, as LogoMenu's): About, Help, Shortcuts (D7), then Pricing and News, LogoMenu's origin-relative links in a new tab. No Sign up (§4's Sign up row).
- **The canvas.** Over it, not beside it: the column moves `ShellRoot-Main` (bars, panels) right, but the viewer follows window resizes only (§2.4), so the drawer covers the canvas's left 264px, as ProjectsDrawer does under `workspace`.

**Decisions the spec left open, made here (owner may revisit):**

- Help opens its dialog straight away. HelpControl first shows the onboarding overlay, which points at the old shell's Open and Share buttons by test id; the new shell has no Open button.
- HelpControl's `isHelpTooltipsVisible` effect is not mounted: it forces TooltipIconButtons' tooltips open, and the new shell's own buttons are ShellIconButtons, so it would label only the hosted Profile and Share.
- The new shell writes `help:` while Help is open; the old shell only read it.
- "New project" is also a row at the top of the list while there are no projects: each project's More menu has it, which leaves no way to make the first one.
- Recents is ProjectsDrawer's Ungrouped (the models opened outside a project), newest first by when each was first recorded (reopening one doesn't move it). It isn't the Open dialog's Recents tab (`connections/persistence.ts`).
- Model rows keep ProjectsDrawer's Remove, and Recents rows its Add to project and Remove, flattened into one menu; the mocks show neither. Without them a shell2 user couldn't tidy the list.
- The mocks' per-model Export GLB and Save belong to the current session's model list, which needs sessions as data (§4 (c)); not built.
- Escape in the search field closes the drawer rather than clearing the text first.
- Every model row disarms an armed "Add model" capture before opening, Recents rows included; ProjectsDrawer's Ungrouped rows don't, which lets a still-armed capture adopt a model that is already listed.
- The first-visit About writes `#about:`, so it adds a history entry as it opens and another as it closes, as the old non-workspace shell's `AboutControl` does (the workspace shell's `LogoMenu` writes no hash).
- A first visit carrying `#help:` shows both About and Help.
- The Shortcuts dialog keeps its title, "Guides", from the old dialog.

**After review:**

- **An armed "Add model" expires within the page too.** The capture's 10-minute TTL (`workspace/persistence.ts#CAPTURE_TTL_MS`) was applied only by `loadWorkspaceCapture`, at page load, and an in-app open never reloads. `useRecordOpenedModel` now applies it where it consumes a capture: an expired one is disarmed and the model listed under Ungrouped (Recents). The hook is shared with the old shell, so this is a fix for both. What remains: cancelling the Open dialog still leaves the capture armed (by design, ProjectsDrawer.jsx says why), so a different model opened within the TTL, by any surface, is still filed into the arming project.

### Follow-up E: sessions are saved chats (#2494)

The owner: "remove new chat from the panel. that should be accomplished with new session instead", and "for now sessions can just be saved chats.. the same summary label (most recent msg) that you see on the chip, use that for the session as well. clicking on an inactive session replaces the active chat with it, saving the old one to its own session". Asked, the owner chose that the drawer lists every saved chat with its model's name, and that a click on one about another model opens that model and shows the chat. This is a first, smaller step toward the session as the workspace's document (`workspace-sessions.md`); nothing here is named `WorkspaceSession`, `ModelSession` or `WorkerEngine`.

**As built:**

- **A saved chat is a log.** The assistant already kept one conversation per (sign-in scope, model) in `localStorage` (`assistLog.js`, keyed by `assistSessionKey.js`). A key now takes an optional third part, a session id (`s-<uuid>`, `newAssistSessionId`), so a model has many logs. A model's first chat keeps the old two-part key, so every conversation saved before this is its model's first saved chat with no data moved. `isAssistLogKey` accepts both shapes and still refuses the lock name, so the expiry sweep keeps finding every log.
- **The index** (`Components/Bot/assistSessions.js`): what the drawer reads without parsing every log. One `localStorage` item per saved chat (`bldrs.assist.chats.v1|row|<scope>|<log key>`: model route, the route it was shown on, label, last used, expiry) and one per model for its active chat (`…|active|<scope>|<model route>`; none means the first). Never one shared list: two tabs writing at once each write their own row, so the last writer wins on a row and no chat is lost. A log with no row (one saved before this, or written while storage refused the row) is adopted when the drawer opens; rows whose log has gone are swept with the logs. Storage that is full or blocked keeps the page's rows and pointers in memory, as `assistLog.js` keeps its log; a corrupt row is dropped. `assistSessionList` tells readers of a change, including another tab's (`storage` events).
- **Start, switch, delete** (`assistForward.js`). `startNewAssistSession` points the model at a new key and, on the model on screen, stops what the old chat was doing and shows an empty chat. `switchAssistSession` points the chat's model at it; on this model the chat is replaced in place (its messages, its history for the next turn, its paused turn), and for another model it answers `otherModel` and the drawer opens that model, whose chat then attaches to the pointer. `deleteAssistSession` clears a log and its row; deleting the open one leaves an empty chat on its model. All three are refused while an undo runs, as New chat was disabled then.
- **What follows the saved chat.** The draft (`assistDraft.js`'s key names the saved chat), the token count (`assistUsage.js` is per conversation, and each saved chat has its own), a paused turn and its forwarding (the forwarder's session is the log on screen; a paused turn is sent only while its own chat is shown, and its route check now compares the log key, not just the model).
- **A switch while a reply streams** does what New chat did: the turn is aborted and its reply lands nowhere. The old chat keeps it as interrupted, with `stoppedBy: 'chat'`, so going back to it says "Stopped when you switched chats. Ask again to carry on." rather than the page-closed notice.
- **The label** is `chatState.js#sessionSummary`, which is `replySummary` (the chip's line) when the chat has a reply, else "You: " and the user's newest message's first line, the mocks' prefix. Since Follow-up H both read a link as its text (an element chip as its label), and a label stored with a link's markup before that is read as text (`storedSessionLabel`). The chip and the open chat's row use the same function over the same messages, and the open row is labelled live from the chat. A chat with neither is not listed.
- **The drawer.** A "Sessions" group at the top of `SessionsDrawer.jsx`, collapsible (`ShellSlice.isSavedChatsCollapsed`), newest first, drawn only under `assist`. A row: the label, and the model's name beside it (`sessionModelName`: the workspace's label for the route it was shown on, else the model route's last segment). The open chat is marked (`aria-current`). The search filters by label and model name (`groupByProject.js#groupSessions`). A row menu holds Delete session. New session is an icon button in the header, before Collapse: it starts an empty chat on the model on screen, opens the chat with focus in its input, and closes a phone's drawer. A click on another row shows it and opens the chat (a phone's drawer closes); one about another model opens it with `navigateToModel` after disarming a capture, as the model rows do.
- **A chat that can't be reopened.** The route a chat was shown on is recorded when it is written on screen. A chat adopted from before this, never shown since, has none, so its row says "Open <model> to see this chat" in a snackbar instead of guessing a route. A dropped local file's route is recorded like any other; reopening it goes the way a Recents row for it goes.
- **A sign-in change.** As before, the signed-out chat is carried into the account. If the account's active chat on that model already has messages, the carried chat becomes a new saved chat instead of writing over it.
- **The old shell** keeps its own New chat, which clears the chat in place, and never writes a pointer, so with the flag off a user still sees one chat per model.

**Decisions the spec left open, made here (owner may revisit):**

- Saved chats expire with their logs: 48 hours after their last use (`assistLog.js`'s `LOG_MAX_AGE_MS`, unchanged). No count limit: each log keeps its 1M-character cap, and a write that fails falls back to page memory.
- Before a reply the row says "You: …"; the chip still says "Ask bld" (Slice 7) until a reply.
- The model's name is beside the label, not under it, to keep rows one line at 264px.
- New session is an icon button with a label, where the mocks put it; the input gets focus on a phone too, as asked.
- The Sessions group can be collapsed like Recents.
- The module is `assistSessions.js` ("saved chats" in its comments) to stay clear of `WorkspaceSession` and `ModelSession`; UI copy says "Sessions" and "New session" as the mocks do.

**Found, not changed:**

- Rows are adopted (logs saved before this, or written without a row) when the drawer opens, not at page load.
- Nothing reports a saved chat that couldn't be stored: the log's own fallback never did, and storage limits are a browser condition, not something to fix (CLAUDE.md's routing). Nothing about saved chats goes to Sentry or GA.

**Tests:** `assistSessions.test.js` (keys, newest first, a kept route, scopes, expiry and corrupt rows, adoption, the pointer, forget, change notices, storage failure, the sweep); `assistForward.sessions.test.js` (New session, a switch on this model and to another, "You:" and scopes, the recorded route, adoption of a pre-sessions log, delete, a switch while streaming, a paused turn only in its own chat, refusals during an undo); `chatState.test.js` (`sessionSummary`); `SessionsDrawer.sessions.test.jsx` (rows, the current mark, search, delete, New session, a click on this model and on another, the unreopenable chat); `ChatPanel.test.jsx` (no New chat in either header). E2E, desktop and phone: `SessionsDrawer.sessions.spec.ts` (a reply; New session gives an empty chat and the drawer lists the first under the chip's summary; a click brings it back; a chat about another model opens it and shows its chat; no New chat in the header) and `ChatPanel.spec.ts`'s header test.

### Slice 7: bld chip and chat (#2467)

**Add:** `BldChip.jsx` (only where `useExistInFeature('assist')`; summary of the last reply; with the chat open, `CreditsMeter` and the model menu from `BotSettings`), `ChatPanel.jsx` (440px, resize, pin, minimize, full-scene veil with opacity; hosts `BotChat`'s session as it is attached today, keyed per model route; hash `bot`), `useSlashKey.js` (`addEventListener('keydown')`, skips inputs). Session tokens: a small reducer over the loop's `usage` events.

**Unit tests:** `useSlashKey` (skips inputs, ignores modifiers), chip states.

**E2E** (`ChatPanel.spec.ts`, `assist` on, relay mocked as the existing Bot specs do): `/` opens, a reply shows in the chip, Escape closes; phone sends with the button.

**Stop and ask** if the hosted stream doesn't report usage (session tokens then wait), or if `BotChat` can't be hosted without changing its session handling.

**As built:**

- **Gate.** `assist`, which `shell2` implies (D10, §5). `BottomBar2` draws the chip, `ShellRoot` the desktop frame and `ShellMounts` the chat's mounts only where `useExistInFeature('assist')` is true.
- **What stays in `ShellMounts`.** `ChatMounts`: the `bot` hash (`useHashState`), `/` (`useSlashKey`), leaving full scene when the chat closes, the sync for the form factor (a phone's `usePanelSync` between `isBotVisible` and the `chat` sheet; a desktop closes a `chat` sheet left open), and `ChatSession`, the one owner of `BotChat`. The chip and the frames only flip store flags.
- **One `BotChat`, moved, never remounted.** `ChatSession` portals `<BotChat isHosted/>` once into a detached `div` it keeps for its life, and moves that `div` into whichever host is registered last (`chatHost.jsx`, the `viewHosts.jsx` shape): the desktop frame's body or the phone sheet's (`ChatPanelBody.jsx`). Portalling into each host instead would remount `BotChat` on every pin, minimize, full-scene change and breakpoint crossing, losing the draft, the settings view and a streaming reply. A DOM move resets scroll offsets, so `ChatSession` tracks the message list's offset (a capture-phase scroll listener) and restores it after each move. `ChatPanel.test.jsx` holds the same input element, draft, Stop button and growing reply across every layout step with the real `BotChat`; `ChatPanel.spec.ts` does the same in a browser, plus the scroll (a band of the scroll range, since the browser's scroll anchoring moves the offset on a reflow).
- **`BotChat`'s session handling is unchanged.** It is hosted with its module-level session (`assistState.js`) as it is attached today. Two additions, both inert outside the shell: `isHosted` (a desktop drops the Send button, since Enter sends, and the inline meter, which the chip shows; a phone keeps both and disables Send while empty), and feeding each `usage` event to `assistUsage.js`.
- **The desktop frame.** `ChatPanel.jsx`, one `Paper` (`role=region`, "bld") whose placement follows the store: floating bottom-left (then `CHAT_FLOAT_HEIGHT`, 560px; since Follow-up H the full height between the bars, `shellLayout.js#chatFloatHeight`; resizable width), pinned as a full-height left column, or full scene between the bars with a veil at `chatVeilOpacity` (slider in the header). Header: Full scene, Minimize/Restore and Pin/Unpin (not in full scene), Close. Follow-up D (#2493) made the floating frame frameless, the pinned one a framed panel without Full scene, and the full-scene chat as wide as the space left of the right-hand panels; its "As built" has the current frame. `PanelHost#ResizeHandle` is exported and gained `column`, `edge` and `defaultWidth`; the chat's width is `panelWidths.chat`, 440px by default (`ShellSlice#chatWidthOf`). `BotChat`'s own title row (New chat, settings, close) stays under the frame's header, as VersionsPanel's does in the panel host. (Since gone: Follow-up A moved New chat and Settings into the frame's header, and Follow-up E removed New chat from it.)
- **The phone.** The `bld` sheet in `PanelSheet` (registry entry `chat`). The chip is a 44px target and its tap opens the sheet without focusing the input, so no keyboard jumps up.
- **The chip.** `BldChip.jsx`: "bld", the `/` key cap on a desktop, and the opening line of the newest reply (`chatState.js#replySummary`: Markdown marks stripped, cut at `BLD_SUMMARY_MAX_CHARS`), or "Ask bld". With the chat open on a desktop the summary gives way to `CreditsMeter` (only once the relay has reported credits, and not with the user's own key; its "more" reopens `QuotaLimitDialog` with no refusal, so no funnel event) and a model chip that opens `BotSettings`, unchanged, in a `BarDropdown`, applied on its OK. Clicking the chip while open closes the chat.
- **Session tokens.** `Components/Bot/assistUsage.js` sums the loop's `usage` events per conversation; the frame shows "N tokens in this chat" once there is a count for the chat on screen: under the desktop header since Follow-up D, drawn with it, and above the messages in the phone sheet. A new chat starts again (since Follow-up E, New session; a switch to a saved chat shows that chat's count, kept per conversation for the page); a reload starts again. A stopped turn's tokens are not counted: the loop sends `usage` when a send finishes, and an aborted one doesn't. The sum is one conversation's, in page memory, so going back to a model whose chat was earlier shows 0 until its next reply.
- **Escape.** A native listener on the frame (and on the moved node, for the phone sheet) runs `ChatPanel#handleChatEscape`: it skips an Escape already `defaultPrevented` (a select menu, a dropdown, a dialog inside took it), leaves full scene if on, else closes the chat and focuses the chip. Native listeners because the menus are portals: a React handler would see a portalled menu's Escape too. These act only while focus is inside the chat (§3.4). In full scene a click on the veil or the space beside the chat leaves focus on `body`, so `DesktopChat` also adds a `window` `keydown` listener (with `addEventListener`) while full scene is on, running the same step: an Escape one of the chat's own listeners took never reaches it (prevented and stopped), one a menu took is prevented and left alone, and the listener goes when full scene ends or the frame unmounts. A later step (Apps' drawer, slice 8; Present mode, slice 9) adds its own native listener on its own element, calls `preventDefault` on the Escape it takes, and skips one already prevented; the chat's step then leaves it alone. Nothing inside `BotChat` handles Escape today. If something does later, note that whether React's listener for it (on the portal's container) or the native one on the session node runs first depends on the order they were attached, which follows mount order: give it a native listener on its own element and `preventDefault`, as above.
- **A draft survives a close.** `BotChat` unmounts whenever the chat closes (Escape, Close, the chip, a phone's sheet replaced by another), so its input's text is kept outside it, in `Components/Bot/assistDraft.js`: page memory only (never stored, never reported), keyed by the model route and sign-in scope `BotChat` attaches its session under, read when `BotChat` mounts and written on each change, emptied by a send and by New chat. Reopened on another model, the input is empty; back on the first, its draft is there. Since Follow-up E the key also names the saved chat, so each saved chat keeps its own draft and New session starts with an empty input. This is in `BotChat`, so the old shell's drawer keeps an unsent draft across a close too; nothing else of the old shell changes. Keeping `BotChat` mounted while closed was the alternative, refused: its effects would still run detached (a refusal's credits dialog opening over the page, a paused turn sent on a key change).
- **The message list's scroll.** A moved list loses its offset, and `BotChat`'s own scroll to the newest message does nothing while it is detached or hidden. So `ChatSession` decides after each move: a list on screen for the first time since the chat opened, or with a new message or paused notice since it was last on screen (a reply that came in while minimized or closed), goes to its newest message; otherwise (pin, full scene, a resize, the breakpoint, minimize and restore with nothing new) it keeps the user's offset, as before.
- **Not through the panel host.** The `chat` registry entry is `isPhoneOnly`, which `PanelHost` skips. Crossing from a phone to a desktop with the chat open leaves `chat` in `openPanels` until `DesktopChatSync` closes it; without the skip, the host drew a body for it in that frame, which registered as the newest chat host and moved `BotChat` into the right-hand column and back.
- **Enter while an IME composes** commits the candidate and does not send (`event.nativeEvent.isComposing`), in both shells.
- **Z-order.** The chat paints before the panel slot, so right panels, the view card, the bars, poppers and dialogs paint over it, its veil included.

**Decisions the spec left open, made here (owner may revisit):**

- The chip's summary is the reply's first line, not a model-written summary.
- `/` with Shift is allowed (layouts that need it); with Ctrl, Meta or Alt it isn't. `/` is also skipped inside a dialog, menu or listbox.
- Full scene is desktop only; a phone's sheet already goes to 100%.
- Minimize works on the floating chat too (the header row only), not just pinned.
- The veil blocks the canvas while in full scene; its default opacity is 0.85 (`CHAT_VEIL_OPACITY_DEFAULT`). Since Follow-up D the veil can be switched off, and the canvas is then reachable between the bubbles.
- Invented sizes, in `shellLayout.js`: floating height 560 (gone since Follow-up H: the floating chat is the height between the bars), veil slider 96 (144 and shrinking to 36 since Follow-up D, the mocks'), chip max width 360, meter 200, summary 80 characters, settings dropdown 320, key cap 18.
- Pinned is a left column (the chat lives bottom-left; the right column is the panel host's).
- The chip's model chip hosts the whole `BotSettings`, the user's key included, and applies on OK, as it does in `BotChat`.
- A phone's chip shows no meter or model chip; `BotChat` keeps its inline meter there.
- Closing the chat leaves full scene, so it reopens floating or pinned.

**Known limits:**

- Escape during an IME composition: the chat's step skips a keydown with `isComposing`, but Safari has been reported to send the composition-ending Escape with `isComposing` false, which would close the chat. Not verified.
- `/` typed with AltGr (layouts where `/` is on AltGr) is ignored, since AltGr reports as Ctrl+Alt and a held Ctrl or Alt means another shortcut.

**Found, not changed:**

- ViewCube moves aside for an open chat by `rightDrawerWidth` (§5), though the chat is on the left. Under `shell2` it already does so for Notes and Properties, whose widths it doesn't know either; a fix belongs with the panel host's widths, not this slice.
- The chip says "Ask bld" after a reload until `BotChat` has first mounted, because the saved conversation is restored only when `BotChat` mounts (`assistState.js`).

### Follow-up A: top bar, bld chat and bld chip (#2484)

The owner compared the build with the mocks on 2026-12-06 and asked for the top bar, the chat and the chip to adopt them. Task 6, the icons' weight, was added the same day.

**As built:**

- **Top bar, left-justified.** `TopBar2.jsx`'s row is `justify-content: flex-start`; the desktop path group is `flex: 1 1 PATH_GROUP_BASIS` (240px, the mocks' breadcrumb region) and holds the path at its left end, so the path starts one gap after Sessions and the actions sit at the right end. A phone's path capsule already stretched (`PathCapsule`), so a phone looks as before. `TopBar2.spec.ts` asserts it by bounding boxes on both form factors.
- **Notes' icon** (`NotesButton.jsx#NotesIcon`, `AdjustOutlined`), also in More's Notes row. The old shell's `NotesControl` is unchanged.
- **One chat header.** Hosted (`isHosted`, passed only by `ChatPanel.jsx#ChatSession`), `BotChat` draws no `Panel` and so no "AI Assistant" row. Its New chat and Settings move into the frame's header (`chatHeaderActions.jsx`; Follow-up E has since removed New chat, and `hostedNewChatRequests` with it): the desktop `ChatHeader`, and a phone sheet's `PanelHeader` through the chat's new `actions` entry in `panels.jsx`. They reach `BotChat` through `Components/Bot/assistChatView.js`: hosted, `BotChat` reads its settings view from `hostedSettingsView` instead of its own state, and serves each New chat request (`hostedNewChatRequests`, a count) once, clearing its input as the old button did; one asked for while an undo waits is dropped, as the old button was disabled then. The settings view is reset when the chat closes, as the old panel's close did. The desktop header's order is the mocks': Full scene, Pin, Minimize, with New chat and Settings before them and Close after (the mocks have no Close; the build keeps it).
- **The mocks' messages and composer.** Hosted bubbles are `Components/Bot/HostedMessage.jsx` (author line, alignment, the workspace hairline; the body keeps BotChat's test ids). Ratings, task chips and the paused notice are as before. (Since Follow-up H a rating's thumbs are drawn inside the reply's bubble, always shown, not in a hover-revealed row under it.) The composer is one rounded field on `background.paper` with the return-arrow Send inside; slice 7's behaviour stands: the draft per model (`assistDraft.js`), the newest message on open (`ChatSession`), the IME rule (one `inputKeyDown` for both shells), Escape and focus.
- **The chip's parts.** Desktop: the `/` key cap first (monospace, the mocks' place for the chip's icon), the summary while closed, nothing else before a reply; open, the meter track, a 14px hairline and the model button (label to 150px, a caret-up), whose dropdown is `BotSettings` as before. The open chip is in the selected wash at medium weight. Phone: the bld mark and its name. The old chip's `CreditsMeter` in a 200px box is gone from the chip: its sentence and its "more" link wrapped under the chip, drawn in red over the bar, in the used-up state (the owner's screenshot). `BldChip.jsx#UsageMeter` now draws a 44×4 track (`meterFill`: `action.active`, then `warning.main` when low and `error.main` when used up) whose name and tooltip are the sentence; it opens a usage card (`BarDropdown`, "AI credits") with the sentence, the bar and, used up, the tier's next step, which opens `QuotaLimitDialog` with no refusal as before.
- **Icons' weight (task 6).** Most shell icons carry the global `.icon-share` (40px, `primary.contrastText`), which the old shell is drawn with and which is unchanged. `ShellIconButton` now sizes and inks its icon with a `& svg` rule (a class and a type, so it beats `.icon-share` and MUI's own SvgIcon class, one class each): `shellLayout.js#shellIconSize` picks the mocks' glyph by the button's size (20px in the 32px top bar buttons, 18px in the 28px bottom bar ones, 16px in 26px panel header buttons, 22px in 44px targets), in `action.active`; an active button keeps its ink. An `iconSize` prop overrides. Every shell icon button follows, including ones in files this PR doesn't edit (the path dropdown's list/tree and Close, the Apps drawer's, the Sessions drawer's, the Vision eye). The top bar's hosted Profile and Share buttons get the same through `TopBar2.jsx#hostedButtonSx`, and a phone's More rows 20px through `MoreMenu`.

**Tests:** `ShellIconButton.test.jsx` (size per group, ink, an active button's ink left alone; it reads the button's own `svg` rule, since jsdom's computed style takes the last matching rule, not the most specific); `ChatPanel.test.jsx` (one header and its buttons, the phone sheet's, the settings toggle, bubbles and the empty line, Send only with text on a desktop; the old tests now press the header's New chat and Settings; since Follow-up E they start a saved chat instead, and the header test checks New chat is gone); `BldChip.test.jsx` (the key cap alone, the bare meter and its name, the used-up state inside the chip and in the card, `meterFill`, the phone chip). E2E: `TopBar2.spec.ts` (left-justified by boxes, a top bar icon at 20px or 22px, Notes' icon) and `ChatPanel.spec.ts` (one header, bubbles and composer; the chip's parts, the used-up state from a mocked refusal kept inside the bottom bar, the card), on desktop and phone.

**Decisions the spec left open, made here (owner may revisit):**

- The used-up state: the mocks draw none, so the chip keeps a full track in the theme's error colour, with the words in its tooltip and the card rather than drawn on the bar.
- The usage card is titled "AI credits", the meter's own word (`meterView.js`), not the mocks' "Token usage": the meter is the plan's credits (D6), not tokens. It has one reading, not Day / Week / Month (§4 (c)). The chat's session tokens stay in the chat, not in the card (above the messages then; under the header since Follow-up D).
- New chat and Settings stay in the header (the mocks have neither): the brief keeps every action reachable. (New chat was removed by Follow-up E at the owner's word; New session replaces it.) Settings opens `BotSettings` inside the chat as before; the chip's model button opens it too.
- A phone's chip drops the summary, as the Mobile board's does; the summary shows on a desktop only.
- The header stayed drawn all the time on the frame's selected wash; the mocks' "glass" strip that shows only on hover was not built. Follow-up D (#2493) built it.
- The composer has no "+" button: adding a model or an image to the chat has nothing behind it yet (§4 (c), attachments).

**Invented or mapped values:** the mocks' 30px top bar buttons stay the build's 32px (the capsule height), and the 26px bottom bar ones its 28px; icon ink `rgba(0,0,0,0.54)` → `action.active`; bubble and composer hairlines (0.12 and 0.26 in the mocks) → `workspaceEdge`; user bubble `rgba(255,255,255,0.94)` → `background.paper`; bld bubble `rgba(245,245,245,0.92)` → `workspacePaper`; meter track `rgba(16,16,16,0.12)` → `workspaceEdge`; the key cap's mono font → the browser's `monospace`; the 6px/10px bubble padding → theme spacing 0.75/1.25.

**Found, not changed:**

- The meter's percent lags the user's own last turn by one reply, since the relay reports the spend before the reply that carries it (`meterView.js`). Pre-existing, and the same in the old panel.
- `PanelHeader.jsx` gained the tenant `actions` slot; it is shared with every panel, so another PR touching it will meet this line.

### Follow-up D: the bld chat's frame (#2493)

The owner looked at production on 2026-12-06: the floating chat was an ordinary panel (a header on the selected wash, opaque paper over the model). They asked for it frameless as the mocks draw it, a normal framed panel when pinned, the opacity control always in the floating frame, and a full-scene chat as wide as the space it has, sharing it with open right panels.

**As built:**

- **One decision, `chatState.js#chatFrameView`.** From the layout (pinned, minimized, full scene), the two switches and what the user is doing (pointer over the chat, focus inside it, a resize drag, the settings view open, a screen that can hover), it says whether the chat is framed, whether the header and the glass are drawn, whether the opacity control is, and what is behind the chat (nothing, the backing, the veil). `ChatPanel.jsx#DesktopChat` draws from it; the frame is still one element in every state, so `BotChat` is never remounted.
- **Floating: frameless.** The frame (`ChatPanel`) has no paper and `pointer-events: none`; BotChat's surfaces take them back (`CHAT_SURFACES_SELECTOR`: a bubble, a reply's rating row (inside its bubble since Follow-up H), a task chip, the paused notice, the composer, the settings view; the resize handle), and the header group takes them for itself, hidden or not, as the mocks' header strip does. A click or drag in the space between and beside the bubbles reaches the model; a bubble's text still selects, and a wheel or touch over a bubble scrolls the list (the browser scrolls the nearest scrolling ancestor of what is under the pointer).
- **The list's scrollbar** (review round 1). The list takes no pointer, so a press on its native scrollbar would go to the model too. `useScrollbarReach` listens to `pointermove` and `pointerup` on `window` (capture, passive) while the chat is frameless, and hands the list the pointer (`data-scrollbar-reach` on the frame) while the pointer is over its gutter, the strip between its `clientWidth` and its border box, and for a drag begun there. The scrollbar is the browser's own, pressed and dragged as anywhere else; off the gutter the list gives the pointer back. Where scrollbars overlay the content and take no width (macOS by default, touch screens, a headless browser) there is no gutter, nothing changes, and the list scrolls by the wheel, a trackpad or touch over a bubble. The composer and the settings view carry the float shadow over the hairline; the bubbles keep their fills and hairline. Checked over the sample model in the day and night themes.
- **The glass and the header.** `ChatPanel-Glass` is the frame's own box (the section's bounds, so the header sits at its top): the workspace paper at `CHAT_GLASS_ALPHA` with a `CHAT_GLASS_BLUR` blur, the workspace border and the float shadow. It and the header group fade in (`transitions.duration.shortest`, none under reduced motion) while `chatFrameView` says so. What reveals them is heard on native listeners on the frame (`useFrameAttention`): `pointerenter`/`pointerleave` (which reach a `pointer-events: none` ancestor of a bubble, so the empty space doesn't reveal it), `focusin`/`focusout` (BotChat is a DOM child of the frame but a React child of `ChatSession`, so React's events never get here), and a `pointerdown` on the resize handle until the pointer is up. The settings view keeps them drawn because its select menus portal to `body`, outside the frame, where focus would otherwise drop the header under an open menu. `useMediaQuery('(hover: none)')` keeps them drawn on a screen with no hover; minimized keeps them drawn.
- **The opacity control** (`OpacityControl`): the mocks' "Opacity" slider and "Opacity on" switch (a ring and a dot, `role="switch"`), in the floating header in both states. One value, `chatVeilOpacity`; the switch acts on the windowed backing (`ShellSlice#isChatBackingOn`, off by default) or the full-scene veil (`isChatVeilOn`, on by default). Both are page memory, as `chatVeilOpacity` is. The slider takes 144px and shrinks to 36px before the title does, and is dimmed (`action.disabledOpacity`) while its switch is off. A windowed chat narrower than `CHAT_SLIDER_MIN_CHAT_WIDTH` (352px) drops the slider and keeps the switch; only then may the title truncate (review round 1).
- **The chat's floor** (review round 1). The chat has its own minimum width, `ShellSlice#CHAT_WIDTH_MIN`, 304px, instead of the panels' 180px: the floating header without the slider (the switch and six icon buttons, each 26px with the theme's 5px button margin on each side, the title, the padding and gaps; `shellLayout.js` has the sum) fits there, and at 180px its trailing buttons ran out of the frame and past the resize handle. `setPanelWidth` and `chatWidthOf` keep the chat to it, and the resize handle reports it (`ResizeHandle`'s new `minWidth`). The pinned header (five buttons) fits at the floor too, and the full-scene header (no Pin or Minimize) keeps its slider down to the full-scene floor. Tooltips are the mocks': "Backing on. Click to see the scene behind the chat" and the rest; the slider's title says "Backing opacity N%" in a window, "Opacity N%" in full scene. The slider is now named "Opacity", not "Veil opacity".
- **The backing** (`ChatPanel-Backing`): the workspace paper at the slider's opacity, below the header row, behind the messages and the composer, drawn all the time while its switch is on (the header still shows only on hover or focus). It takes the pointer.
- **Pinned: a framed panel.** The workspace paper, the column's border, and the pinned panels' header treatment (`PanelHeader.jsx`: the workspace paper and a hairline under it), with Settings, Minimize, Unpin and Close (New chat too until Follow-up E removed it) in the pinned panels' order; no Full scene, glass or opacity control, as the mocks' pinned chat. Minimized it is its header.
- **Full scene: the full width.** The frame spans the scene between the bars as before, with the veil over it; the column (`ChatPanel-Column`) ends `chatState.js#chatFullSceneRight` px from the right edge: the right-hand stack's width from the store (`panelWidths.right`, plus a floating panel's margins, or flush for a pinned column), a floating Apps drawer's (`appsOverlayWidth`), and the Cut/Display card's reach, which is measured (`useViewCardReserve`): the card is as wide as its content and keeps no width in the store. It follows a panel's resize as the store changes. A pinned Apps column already ends the scene, and an open Sessions drawer starts it, so neither needs anything. Past `CHAT_FULL_SCENE_MIN_WIDTH` (320px) the chat stops narrowing and the panel overlaps it, as it paints over the chat. The header, title at its left and the controls at its right, spans the column, on the glass fill so it reads with the veil off; a 4px inset and BotChat's own padding keep the bubbles off the edge. The veil still takes the pointer; with it switched off, the space between the bubbles is the model's, as in a window.
- **The session tokens** ride with the header (under its row, `ChatTokens` exported from `ChatPanelBody.jsx`, which takes `hasTokens` so the phone sheet keeps them above the messages): with no panel behind the messages, the frame is where a line of small text reads.
- **The phone** is unchanged: the `bld` sheet is framed and has no opacity control.

**Tests:** `chatState.test.js` (`chatFrameView`'s states and every reveal cause; `chatFullSceneRight`), `ShellSlice.test.js` (the two switches' defaults; the chat's floor), `ChatPanel.test.jsx` "drops the slider below its width…" (the slider by width, the switch kept, the floor), `ChatPanel.test.jsx` "the frame" (frameless and its pointer rules, hover, focus in BotChat's input and on a header button, the settings view, a resize drag, minimized, a screen with no hover, pinned framed and its header's buttons, the backing by its switch at the slider's value, a switch per state, the full-scene margin for a floating and a pinned panel and a resize). E2E (`ChatPanel.spec.ts`): desktop, the header hidden until focus or hover, no paper behind the chat, a point beside a bubble reaching the canvas, a wheel over a bubble scrolling the list, Tab reaching the slider, the backing drawn by its switch and taking that point, pinned framed at the scene's left edge; full scene veiled with the switch on, the composer across the scene by bounding boxes, and with Notes open the composer ending at Notes' left edge and using the space; phone, the framed sheet with no opacity control. After review: a press on the list's scrollbar and a drag scroll it while a point beside a bubble still reaches the canvas, in a browser launched without Playwright's `--hide-scrollbars` (headless Chromium hides scrollbars, so the default one has no gutter to press); and at the chat's floor, one step below the slider's width, at it, pinned at the floor and in full scene at its floor on a narrow desktop with Notes open, every header control inside the frame by bounding boxes, the switch drawn and the slider only from its width. Two existing assertions changed with the change: the veil click moved off the corner (the header is there now) to the empty list half way down, and the slider's name.

**Decisions the spec left open, made here (owner may revisit):**

- The empty space of a frameless chat is the model's, as in the mocks: clicks, drags and a wheel there reach the canvas, and only a wheel over a bubble scrolls the list.
- A backing or veil that is drawn takes the pointer, so a click on paper is not sent to a model the user can't see. The mocks' backing passes it through.
- The header strip takes the pointer while hidden, as the mocks' does, so moving onto it reveals it.
- The full-scene header is always drawn, as before and as the mocks draw it, and on the glass fill so it reads with the veil off.
- The settings view keeps the glass and the header drawn, and draws on its own paper, since a form over the model doesn't read.
- Pinned drops Full scene, as the mocks' pinned chat does, and keeps Settings and Close (and New chat, until Follow-up E removed it).
- The session tokens are under the header, not in the bld chip's usage card (the mocks' place): the card opens only once the relay reports credits, so with the user's own key the tokens would have nowhere to show.
- Floating minimize still hides the composer too (slice 7's header-only minimize); the mocks keep the composer.
- The full-scene floor is 320px.
- The chat's own floor is 304px, where the header without the slider fits with the title whole; Follow-up E removed New chat from this header, which would let it go to about 264px; the floor has not been lowered yet (#2497).

**Invented or mapped values:** the mocks' glass `#f5f5f5a0` → `workspacePaper` at `CHAT_GLASS_ALPHA` 0.63; its outline `rgba(16,16,16,0.26)` → `workspaceBorder`; its shadow `0 0 12px rgba(0,0,0,0.12)` → `theme.shadows[3]`, a floating panel's; the 0.12s fade → `transitions.duration.shortest`; the switch's 0.54 ink → `action.active`, its 14px ring, 7px dot and 1.5px stroke as constants; the dimmed slider's 0.35 → `action.disabledOpacity`; the backing's `#f5f5f5` → `workspacePaper`; the full-scene inset 4px → `BAR_INSET`; the floor 320px is invented; the chat's 304px floor and the slider's 352px width are sums of the header's parts.

**Found, not changed:**

- The Cut/Display card's width is not in the store, so the full-scene chat measures it from the DOM. Keeping its width with the panel host's would let both read one value.
- The pinned chat is drawn over the canvas's left edge, as before (§2.4).

### Slice 8: Apps drawer (#2468)

**Add:** `AppsDrawer.jsx` (280px; running with Stop, available, search; pinned column or collapsed 46px bar), the Apps button in `TopBar2` (hash `apps`), the phone sheet tenant. Reuse `AppsSlice`, `AppsPanel`, `AppsListing`, `useAppsRail`.

**E2E** (`AppsDrawer.spec.ts`): open, start an app, pin, collapse, stop.

**Stop and ask** if the app iframe reloads when the drawer moves between floating and pinned (that would lose app state).

**As built:**

- **State.** Open or closed is AppsSlice's `isAppsVisible`, the flag the `apps` hash and both shells already share. `ShellSlice.isAppsPinned` says how a desktop draws it, and `ShellSlice.appsQuery` holds the search, so a close, a pin or a resize keeps the text. `Shell/appsState.js#appsMode` turns the two flags, the Apps kill switch and the form factor into one of five modes, and every reader goes through it: `closed`, `floating`, `pinned` (open and pinned), `collapsed` (pinned and closed: the app bar) and `sheet` (a phone). The old shell's Apps rail is the drawer's collapsed form in the same way, so "collapsed" means Apps is closed, and the hash goes. Neither field is per model (§6), and neither is in links (§3.5).
- **A running app's frame has one parent for its whole life.** An iframe reloads when its element is removed and put back, or moved to another parent, in every browser. So neither slice 7's move of one node between hosts nor slice 4's portal into each host works for it. `Shell/AppFrames.jsx`, mounted by `ShellMounts#AppsMounts`, renders each running app's frame once (today's `AppIFrame`, unchanged), under one `div` that never changes, for as long as the app runs. A view that shows the app (the floating drawer, the pinned column, the phone sheet) draws an empty slot and registers it (`Shell/appFrameHost.jsx`, chatHost's register-by-ref shape). AppFrames places the selected app's frame `position: fixed` over the newest slot, and keeps it there with a `ResizeObserver` on the slot plus the window's `resize`. The drawer and the column sit against the window's right edge and the sheet against its bottom, so a slot moves without resizing only when the window resizes. Every other running app's frame, and the selected one while no view shows it, gets `visibility: hidden`. The app's document keeps running, and the hidden frame leaves the tab order and the accessibility tree. A hidden frame keeps the size it last had, so hiding it doesn't resize the app's document. Only Stop (`AppsSlice#closeRunningApp`) or a page reload ends an app.
- **Proof.** `AppsDrawer.test.jsx` runs the real `ShellRoot` with the real `AppsMounts`. After each of close, reopen, pin, collapse, expand, unpin, Back, reopen, the phone breakpoint, the sheet closed and reopened, and back to a desktop, it checks by identity (`===`, not a structural `toEqual`, which a fresh identical iframe would pass) that the iframe is the same element under the same parent and still connected, and reads a `MutationObserver`'s records with `takeRecords()` (its callback would run only in a microtask the synchronous walk never yields to): no record removed the frame or a node holding it, and none added an iframe anywhere. Each check was shown red: `<AppFrames>` keyed on the form factor fails the identity check at the breakpoint, and so does the mutation check on its own; the iframe moved to another parent at the second slot fails the parent check at reopen, and so does the mutation check on its own. `AppsDrawer.spec.ts` checks the same in a browser, inside the app's own document: a value typed into the Events Logger, a mark set on its window, and a count of the frame's later `load` events. All three must survive close, reopen, pin, collapse, expand, the breakpoint both ways, unpin, and Back to the listing with the app reopened from its Running row; and on a phone, the sheet closed, a crossing to a desktop and back, and the sheet reopened. The spec also checks that the frame's box matches the slot's wherever it is shown.
- **How the old shell keeps an app alive, found while building this.** The old desktop drawer (`AppsSideDrawer` in a `SideDrawer`) is hidden with `display: none` when it closes, so the selected app's frame stays alive through a close. Back (`AppPanel`'s, to the listing) unmounts it. Picking another app changes the same frame's `src`, which reloads it. A phone's `TabbedPanels` unmounts Apps when it closes, and crossing the breakpoint swaps `RightSideDrawers` for `TabbedPanels`; both reload the frame. "Running" there is a list of names for the Apps rail, and only the selected app has a frame. Not changed: flag off is untouched.
- **Several running apps.** Each running app has its own frame and message channel (`AppIFrame` opens one on the frame's load, `AppsMessagesHandler.js`), and Back leaves it running. Under the old shell only the selected app ever has a frame. The registry holds one app today, so this shows only once there are more.
- **The drawer.** `Shell/AppsDrawer.jsx`, drawn in `ShellRoot-AppsSlot`, the row's last column, on a desktop only. Floating: 280px, from the top bar's Apps button down to the bottom bar, raised and inset by `BAR_INSET`, with a header in PanelHeader's look: Apps, Pin, Close. Pinned: the same element (so pinning remounts nothing) as a full-height column with a 40px header that lines up with the top bar: Apps, Unpin, Collapse. Its body (`AppsDrawerBody`, shared with the phone sheet) is either the apps or the selected app, as the old drawer shows `AppsPanel` or `AppPanel` by `selectedApp`. The apps are the search (`Search apps`), Running (each row opens its app, with Stop), and Available: today's `AppsListing` through `AppsPanel`'s new `isHosted` mode, filtered by the same search (`Components/Apps/appsQuery.js`, the one rule for both lists). The selected app shows Back to apps, its name, Stop and the slot.
- **The app bar.** While collapsed, a 46px bar on the right edge holds the Apps button, the docked apps and Unpin. The docked apps are pinned apps, then running ones: `useAppsRail`'s list, which the old Apps rail and the ViewCube's inset share, so the listing's per-app pins (`pinnedApps.js`, persisted) are what the bar docks. Picking one opens the column on that app. Unpin closes Apps. The top bar drops its Apps button while the bar holds it. `useAppsRail` gains a `shell2` branch: there the bar shows whenever Apps is pinned and closed, docked apps or not, because it also holds the button. The ViewCube therefore insets itself by the bar too, and it already moves aside by the old drawer's width while Apps is open.
- **The right edge.** Apps is nearest the edge. The pinned column and the app bar are a slot in `ShellRoot`'s row, so main ends left of them, with its bars, the panel stack, the Cut/Display card and a full-scene chat. A floating drawer is drawn over main's right edge, and the panel slot and the card move left by its width while it is open (`appsState.js#appsOverlayWidth`), so a floating Notes sits beside it, never under it. Over the canvas, never narrowing it (§2.4).
- **Z-order.** The Apps slot comes after main and AppFrames comes after the slot, so a frame paints over the drawer that frames it and over main. BarDropdown's menus (the path dropdown, Profile, More), MUI dialogs, the snackbar and a phone's Sessions drawer sit on z-index layers above it.
- **The Apps button.** `Shell/AppsButton.jsx`: last in the top bar's right capsule on a desktop. While pinned it collapses the column; while collapsed it is drawn in the app bar instead. A phone has Apps in More, between Notes and Sign in. It carries `aria-expanded` and `aria-controls`, and it flips `isAppsVisible` only. Everything of Apps is gone while `isAppsEnabled`, the Apps kill switch, is off: the button, the More item, the drawer, the bar, the sheet tenant, the frames and the hash writer.
- **Focus.** Opening moves focus in: to the search on a desktop, and to the list on a phone, so no keyboard comes up over the sheet. An app's view focuses Back. Close and Escape give focus back to the top bar's Apps button. Collapse gives it to the app bar's Apps button, and Unpin from the bar to the top bar's. The phone sheet's Escape gives it to More (`MoreMenu#MORE_BUTTON_ID`, new).
- **Escape** (§3.4). A native listener on the floating drawer, and one on a phone's Apps body, follow slice 7's rule: skip an Escape already `defaultPrevented`, take the rest with `preventDefault` and `stopPropagation`. The drawer holds no menu or select of its own, so its step stands alone. A pinned column takes no Escape (decision below). Keys inside an app's frame never reach the page.
- **Phone.** The `apps` sheet in `PanelSheet` (registry entry `apps`, gated on `isAppsEnabled`), kept in step with `isAppsVisible` by `AppsMounts#PhoneAppsSync`. A desktop closes an `apps` sheet carried over a resize (`DesktopAppsSync`, DesktopChatSync's rule), so Apps moves to its drawer still open. Rows, Back and Stop are 44px targets.
- **Not through the panel host.** The `apps` registry entry is `isPhoneOnly`, as slice 7 made `chat`, and `PanelHost` skips it. Crossing from a phone to a desktop with the sheet open leaves `apps` in `openPanels` until `DesktopAppsSync` closes it; without the skip, the host drew the Apps body for that commit, and its app slot, registered newest, took the running app's frame for that frame. `AppsDrawer.test.jsx` ("never draws Apps in the desktop panel host") renders a desktop with `apps` still the open panel and checks that no `HostedPanel-apps` was ever added and that only the drawer's slot was; with the flag removed both fail.

**Decisions the spec left open, made here (owner may revisit):**

- A pinned column does not close on Escape (Collapse and Unpin are its ways out), as a pinned panel doesn't. A floating drawer does.
- Collapsed is Apps closed: the `apps` hash goes, and a reload opens nothing. Pinned is per page, so a reload starts unpinned.
- The pinned column and the app bar are outermost, at the window's edge, with the panel stack left of them. A floating drawer also pushes the panel stack and the Cut/Display card left, rather than floating over them.
- The floating drawer spans the space between the bars (an app needs height), rather than taking a height from its content.
- The drawer is the spec's fixed 280px, not resizable, so it takes no `panelWidths` key.
- Every running app keeps its frame until Stop, and Back leaves an app running. The old shell keeps only the selected app's frame.
- Unpin from the app bar closes Apps. Unpin from the column floats it, still open.
- The app bar lists docked apps as icons only. Stop lives in the drawer, and the old rail's close badge isn't carried over.
- The pinned header is the top bar's 40px (`TOP_BAR_HEIGHT_DESKTOP`) so the column's header lines up with the bar. The floating header is a panel's 30px.
- Named sizes, in `shellLayout.js`: `APPS_DRAWER_WIDTH` 280 and `APP_BAR_WIDTH` 46 (the spec's), `APPS_ROW_HEIGHT` (the Sessions drawer's 28px row), `APP_ICON_SIZE` 27 (the old rail's icon). The header's gap is `PANEL_HEADER_GAP`, the panel header's.
- Escape is focus-scoped for the drawer too (§3.4): an Escape with focus on the canvas or on the Apps button does not close a floating drawer, only one with focus inside it does. The owner may want a global order instead (close the last thing opened wherever focus is), which would be a change to every step, not this one.

**Found, not changed:**

- The ViewCube's inset for an open Apps drawer is the old shell's `appsDrawerWidth` (370px), wider than the 280px drawer. The cube clears the drawer with room to spare, the same over-estimate slice 7 noted for the panel stack.
- Where a narrow desktop window makes the floating chat (bottom-left) reach the floating Apps drawer (right), the app's frame paints over the chat. A full-scene chat's veil is also under a floating drawer, as it is under the right-hand panels.
- `IframeIntegration.spec.ts` (#1386) stays skipped; nothing here touches it.
- A link made in the new shell with `#apps:` opens Apps in the old shell because both read the same flag (`AppsSlice` reads `#apps:` initially), not because a test opens one in the other.
- The ViewCube insets itself for a cold `#apps:` link even while Apps is disabled (`isAppsEnabled` off), since its inset reads `isAppsVisible` without the kill switch. Pre-existing: the old shell does the same.

### Slice 9: Present mode (#2469)

The spec planned a hide toggle per bar (`hiddenBars`, "Hide top bar" and "Hide bottom bar" rows). The owner replaced it on 2026-12-06 (D1): one Present mode hiding both bars, Escape returns, the edge peek and the phone handle stay. What follows is what was built.

**Add:** `ShellSlice` gains `isPresentMode` and `peekBars`; `useBarPeek.js` (20px edge zone, holds while hovered, while a child menu is open, or while an input inside has focus); the transform with §3.2's timing and `prefers-reduced-motion`; phone handles and the scene-tap clear. A Present mode row in the Vision and More menus.

**Unit tests:** `useBarPeek` rules; the slice's state; the Escape ladder with the real `ShellRoot`.

**E2E** (`HideBars.spec.ts`): enter Present mode, peek (desktop edge, phone handle), leave (Escape, the menu row); the panel's and the chat's boxes held through all three; the shell root unscrolled and an app's frame on its slot on every frame of the slide back; the app's document not reloaded.

**As built:**

- **State.** `ShellSlice.isPresentMode` and `ShellSlice.peekBars` (`{top, bottom}`). Per page, like the rest of the chrome: not per model, not in links, not persisted, so a reload starts with both bars shown (§3.5). Entering and leaving both drop every peek; `setPeekBar` does nothing outside Present mode and keeps the object when nothing changes, so a pointer moving inside the zone re-renders nothing.
- **Entering.** A Present mode row after a divider in the Vision menu, on both form factors, and after a divider in a phone's More menu: a `menuitemcheckbox`, ticked while on, that closes its menu. Entering closes every dropdown hanging from a bar (`BarDropdown`, which knows it is in a bar through `presentModeState.js#BarEdgeContext`, closes when Present mode starts), which covers the bars' menus, Properties, the path dropdown and the bld chip's settings. Panels, the Sessions drawer, the chat, the Cut/Display card and Apps stay as they are. Focus was on the row and goes to the body with its menu. One snackbar line says how to leave, through the app's existing snackbar (`setSnackMessage`): "Press Esc to leave Present mode" on a desktop, "Tap a handle to bring the bars back" on a phone.
- **Hiding.** Each bar's own element, and nothing above it, gets `transform: translateY(-100%)` (top) or `translateY(100%)` (bottom) over `SHELL_MOTION_MS` with the theme's `easeInOut`; `prefers-reduced-motion` drops the transition (`presentModeState.js#barHideProps`). At rest the transform is `none`, since any transform makes the bar the containing block of a fixed descendant, and an app's frame is fixed over its slot (Slice 8): no ancestor of `ShellMounts` or of an Apps slot is ever transformed, and `HideBars.spec.ts` checks the frame's box stays on its slot's through Present mode. Nothing reflows: the panel slot, the floating chat, the Cut/Display card and the floating Apps drawer stay where the bars' heights put them, and the E2E checks the open panel's box (and the chat's on a desktop) is the same before, in and after Present mode. The bars are absolutely positioned, so even `display: none` on them wouldn't move anything; what the check catches is a layout that reads Present mode and closes the gap (tried: a panel slot at `top: 0` in Present mode fails it). The canvas is outside the shell's layout and follows the window, so the E2E's check on its box guards only against a 3D re-render. A hidden, unpeeked bar is `inert`. React 18.2 doesn't know the attribute and warns on a boolean, so it is passed as the empty string; this takes the bar's controls out of the tab order and the accessibility tree (the E2E tabs through the page and never lands in a bar).
- **Desktop peek** (`useBarPeek.js`, mounted by `PresentMode.jsx`). A `pointermove` listener on `window`, only while Present mode is on: within `PEEK_EDGE_ZONE` (20px) of main's top or bottom, across main only, peeks that bar. The peek holds while the pointer is in the bar's layout box (read from offsets, so a bar still sliding counts; the bar's row is `pointer-events: none`, so the event target there is the canvas, not the bar), or on something hanging from it, or while a dropdown hanging from it is open, or while an `INPUT` in either has focus. Dropdowns hanging from a bar carry `data-shell-bar-menu` (they hold while open); the Cut/Display card carries `data-shell-bar-hang` (it holds only while the pointer is on it, since it stays open while the user works the canvas). A pointer with a button down (`event.buttons`: an orbit or a cut-plane drag sweeping into the zone) peeks nothing; a peek already open isn't dropped by a drag, since the zone lies inside the bar's own box and so holds it. Once nothing holds it, the peek ends `PEEK_LEAVE_DELAY_MS` (600ms) after the release; the hold is looked at again when the delay runs out, so a menu closing or an input losing focus without the pointer moving still ends it.
- **Phone handles** (`PresentMode.jsx#PeekHandle`). While a bar is hidden and unpeeked, a button at its edge (top centre, bottom centre), a `TOUCH_TARGET` hit area around the phone sheet's grip, named "Show the top bar" or "Show the bottom bar". A tap peeks that bar. A pointer down on the scene (`#viewer-container`) clears both peeks; open bar menus close on the same tap through `BarDropdown`'s click-away.
- **Leaving.** Escape, or unticking Present mode in the Vision or More menu of a peeked bar (the phone's way out, and the pointer's). Escape is the ladder's last step before the canvas's (§3.4): `presentModeState.js#handlePresentEscape` listens on `document`, bubble phase, only while Present mode is on. Every earlier step (a dropdown, the card, the chat, the floating Apps drawer, a dialog) is on an element below `document` and stops the Escape it takes; one only `preventDefault`ed is skipped too. The canvas's handler is `window.onkeydown` (`app/shortcutKeys.js`), and `window` is after `document` on the way up, so stopping the Escape there keeps it from deselecting. No change under `src/app/` was needed. One earlier step is on `window` itself, full scene's (slice 7's review round: while the chat is in full scene, an untaken Escape that reaches `window` leaves full scene, so a click on the veil still lets Escape out); while it listens, Present mode stands aside, so with focus on the body the first Escape leaves full scene and the second Present mode. A listener on `window` would have run after `onkeydown`, and a capturing one before every element's step; `ShellRoot.present.test.jsx` shows both orders failing. The E2E focuses the canvas, presses Escape and checks the selection is unchanged. Leaving by Escape flushes the render, then focuses the Vision eye (`VISION_BUTTON_ID`); without the flush the eye is still in an inert bar and refuses focus. An Escape that belongs to an IME composition (`isComposing`, or `keyCode` 229) is left alone.
- **Focus into a bar never scrolls.** The eye is focused while its bar is still translated below the root's bottom edge, sliding back. The root `Stack` is `overflow: hidden`, which clips but can still be scrolled, and a plain `focus()` scrolls it to show the eye: `scrollTop` 36 on the first frame, easing to 0 over the slide, so the bottom bar appeared at once and the top bar, panels, chat, card, drawer and Apps column jumped up and settled (the review's finding; an app's fixed frame, which doesn't scroll, came off its slot meanwhile). So every `focus()` the shell sends into a bar passes `{preventScroll: true}`: the eye here, a `BarDropdown`'s or the path dropdown's return to its anchor, the Cut/Display card's return, the chat's to the bld chip, the Apps drawer's and the Sessions toggle's. Only the eye's can land on a bar mid-slide today, since a hidden bar is inert and refuses focus and a peeked one is in place while its menus are open; the rest carry it so a later path can't bring the jump back. `/` focuses the chat's input, which is in no bar. `HideBars.spec.ts` samples the root's scroll, and the app frame against its slot, on every frame for 400ms after the Escape.
- **Outside main, untouched.** The pinned Apps column and the collapsed app bar are the row's last column, outside main and its bars, with their own header and Apps button, so they stay in Present mode. The floating chat (bottom-left) and the Cut/Display card stay where they are above the empty strip the bottom bar left; they do not drop. The ViewCube is CadView's, placed against the viewer's corner, not against a bar, so Present mode doesn't move it.
- **Flag off.** Everything here is mounted by `ShellRoot` or a shell bar, so without `shell2` there is no listener, no reader of the state and no DOM; `ShellRoot.present.test.jsx` forces the state on under the old shell and checks the canvas still takes Escape.

**Decisions the spec left open, made here (owner may revisit):**

- The peek's delay is 600ms (`PEEK_LEAVE_DELAY_MS`), counted from the moment nothing holds the bar any more.
- The handles' grip is the phone sheet's (40×4px, `PRESENT_HANDLE_WIDTH`, `PRESENT_HANDLE_HEIGHT`) inside a 44px target, with the theme's `action.disabled` colour.
- A phone peek has no timer: it ends on a tap on the scene, or on leaving Present mode.
- A desktop doesn't clear a peek on a click in the scene; the pointer moving away does.
- Present mode joins More only where More is drawn anyway (Notes, Apps or sign-in on): Present mode alone doesn't make the menu worth drawing, since the Vision menu offers it on a phone too.
- The More row and the Vision row are the same toggle: either one, on a peeked bar, brings both bars back.
- The icon is `SlideshowOutlined`.
- Leaving from a menu row leaves focus on the body with the menu; only Escape sends it to the eye, as §2.8 asks.
- An Escape typed in a panel's text field that nothing else takes leaves Present mode. The cue promises "Press Esc", and a way back that silently fails while focus is in a field is worse than an Escape the field didn't use. The owner may prefer it skip editable targets, as `/` does.

**Found, not changed:**

- On a phone the app's snackbar sits bottom-centre over the bottom handle, so the cue covers that handle for its five seconds unless closed (the E2E closes it). The snackbar's placement is the app's, used by every message.
- The Profile menu is ProfileControl's own MUI `Menu`, not a `BarDropdown`: it is never open when Present mode starts (the Vision or More row is), but on a peeked top bar the pointer on it doesn't hold the peek once it leaves the bar's box. A `BarDropdown` for Profile is a change to ProfileControl.
- A pointer that leaves the window from inside an edge zone leaves its bar peeked until the pointer next moves over the page.
- A dialog or menu opened from a peeked bar outlives the bar's slide-away: once the pointer leaves, the bar hides and goes inert under it, so when it closes, focus can't return to its button and lands on the body. The review saw it with the Share dialog; Profile's menu is the item above. Holding a peek for MUI menus and dialogs is out of this slice.
- The entry cue goes through the app's one snackbar, so a load's snackbar line can hide it, and it is said again on every entry.
- On a phone an orbit drag on the scene starts with a pointer down there, so it clears the peeks like a tap.
- While Present mode is on, the one Escape that leaves it stops at `document`, so `window` listeners other than the canvas's don't see it either: Street View's placing step (`WalkController#onKeyDown`) cancels on the next Escape, not this one.

### Follow-up G: the selection chip's name and wash, and mentions in the chat (#2498)

The owner looked at a preview with one wall selected on 2026-12-07: the chip should read "Wand-036", not "Selected 1", in the scene's cyan wash, and it should drag into the chat's text input, landing where the cursor is and staying a chip with the same label but no colour, while the bottom-bar chip stays. A first slice of #2487 (the name) and #2488 (the chat's half).

**As built:**

- **The name** (`SelectionChip.jsx`, `selectionChipState.js#selectionChipLabel`): one element, the element crumb's label, the string the card's first line shows, so the two can't disagree (an unnamed element: "Wall: 123", the crumb's fallback; one whose properties haven't arrived yet keeps "Selected 1"). Cut at `SELECTION_CHIP_LABEL_MAX_DESKTOP` / `_PHONE` (160 / 120px) with the name in the tooltip and accessible name ("The selection: Wand-036"). Several: "Selected N", a phone's "N", as before.
- **The wash** (`selectionChipState.js#selectionWash`): `alpha(palette.primary.sceneHighlight, SELECTION_WASH_ALPHA)`, 0.25 at rest and `SELECTION_WASH_ALPHA_ACTIVE` (0.4) hovered or open. `sceneHighlight` is the one value `viewerTheme.js#applySelectionMaterials` and `ShareViewer#setHighlightColor` put on the selection material, so the chip follows the scene's colour by construction; the theme's `secondary.selected` is a second literal of the same cyan and is not used. The label is `text.primary` on it: on the capsule's paper about 13.8:1 (Day) and 7.6:1 (Night) at rest, 13.0:1 and 5.1:1 at the stronger wash; the unit test holds the stronger wash above 4.5:1 in both themes.
- **The composer** (`Components/Bot/MentionInput.jsx`, `mentionDom.js`): hosted only, replacing the `InputBase`; the old shell's composer is unchanged. A contenteditable whose chips are `contenteditable="false"` nodes, so the browser keeps each whole (caret, Backspace, Delete, undo) and IME is its own; inserts go through `execCommand('insertHTML')` so they are undoable. It is uncontrolled while typing: each `input` is read back to text and handed to BotChat's `setInput`, and an outside value (the draft on mount, a send's '', a paused turn given back, another saved chat's draft) is written in. It keeps the old field's surface: `role="textbox"`, the "Message the assistant" name, a `placeholder` drawn while empty, and a `value` property (read: the text; set, then a `change` event: as on an `<input>`). Enter goes to BotChat's send, Shift+Enter is a line break, paste is plain text (a pasted `[label](ref:…)` becomes a chip, and a copy writes chips that way). A chip's look is a clone of a hidden MUI `Chip` drawn with `RefChip`'s own props (`REF_CHIP_SX`), with "Element: " for screen readers before the label.
- **The message text** (`chatMentions.js`): a mention is `[label](ref:<ref>)`, the syntax the assistant already writes (#1673, `tools/refLinks.js`). So the composer's value, the draft (`assistDraft.js`, unchanged), the saved chat and what a send hands the assistant stay one plain string; the user's bubble (`HostedMessage.jsx` → `MentionText.jsx`) draws each mention with `RefChip`, which selects and frames its element; and the assistant's instructions (`tools/assistInstructions.js`) say a user's `ref:` link names the element they mean and its ref goes to the tools as written. A label loses `[`, `]` and line breaks and is cut at 80 characters; a name path's parentheses are percent-encoded in the target.
- **The ref** (`selectionChipState.js#selectionMention`): `g<GlobalId>` when the element carries a canonical GlobalId that resolves to it now (a fresh IFC parse; `model-edit.md` §5); else the ref the tools return for the selection (`viewTools.js#selectionRefs`, now exported: `n` on a scene graph, `o` for a STEP occurrence, `e` otherwise), as the assistant's own chips are on the same load. On a GLB cache hit the search index has no GlobalIds (§5.1), so a mention there is an `e` ref. Never a bare express id.
- **The drag** (desktop): the chip's button is `draggable` for one element and sets only `application/x-bldrs-element` (`MENTION_MIME`), so no other field takes the drop. The composer accepts it on `dragover` (and moves the caret under the pointer as it goes, so the drop point shows), then inserts at `caretRangeFromPoint`, else the caret, else the end, with a space either side unless one is there. Text dragged in from elsewhere lands as plain text; files are left to the page.
- **Mention in chat** (`chatMentions.js#requestMention`): the request waits in page memory until the composer takes it, at once if mounted or when the chat opens; the chat is opened with `openChat({focus: true})` and the settings view left. A phone's sheet mounts the composer before it is drawn, and Chrome keeps no focus or caret in content not laid out, so the composer waits for the frame it is drawn in (at most 60) before inserting; focus then puts the caret after the mention.
- **Privacy:** nothing about a mention (label, ref, text) goes to analytics or Sentry; chats stay in page memory and the device as before.

**Tests:** unit: `chatMentions.test.js` (label rules, the ref check, write and parse, the requests), `mentionDom.test.js` (render and read back, insert at a caret, the whole chip going with its node), `selectionChipState.test.js` (the label rule for one, several and unnamed; the wash's one source and its contrast in both themes; the ref, `g` and its fallbacks), `BotChat.mention.test.jsx` (a requested mention inserted and focused, taken on mount, kept in the draft, sent as its `ref:` text, Shift+Enter, paste, the sent chip selecting), `BottomBar2.test.jsx` (the name on both form factors, the unnamed fallback, the new menu row), `assistInstructions.test.js`. E2E `SelectionChipMention.spec.ts`, desktop and phone: the name and the wash against the scene's selection material; a desktop drag between two typed words (word, chip, word), Backspace and undo, a phone's Mention in chat; the bottom chip and selection unchanged; send; the sent chip selects the element. `ChatPanel.spec.ts` now reads the composer's text with `toHaveText` (a contenteditable has no `value` for Playwright).

**Decisions the spec left open, made here (owner may revisit):**

- Several elements keep the count ("Selected N"), not D17's "Wall A +3", which belongs with pins.
- One element's name shows on a phone too, cut at 120px; the bar still fits the bld chip and the eye at 390px.
- Only a chip of one element can be dragged or mentioned; a mention of several waits for D17.
- The mention's ref prefers `g<GlobalId>` and falls back to the tools' ref when that doesn't resolve on this load, rather than refusing the mention.
- Shift+Enter is a new line (the old single-line field sent on it).
- A `[label](ref:…)` link typed or pasted by hand also becomes a chip: it is the same text.
- The assistant's instructions gained one line about the user's mentions; they are shared with the old shell, where no mention can be made.

**Found, not changed:**

- On a GLB cache hit an IFC element's mention is an `e` ref, which a re-exported model would not resolve; it waits for §5.1's GlobalId in the artifact.
- A mention is resolved against the model that is open when it is clicked, as the assistant's chips are; in a chat restored on another model it renders disabled.

### Follow-up H: chat nits: labels read as text, full-height chat, thumbs in the bubble (#2501)

The owner looked at the #2500 preview on a desktop on 2026-12-07: a saved chat's label in the Sessions drawer showed markup, `[Together](ref:e…`, where the reply opened with an element chip; the floating chat was a fixed, short window that cut its upper bubbles off while the screen above was free ("default size for the chat ought to be 100% height"); and a reply's thumbs sat under its bubble, hidden until hover, leaving a large gap ("it'll be more useful if it is [part of the text bubble] and helps with the otherwise large gap"). Flag off is unchanged.

**As built:**

- **Labels read as text** (`chatState.js`). `linksAsText` reads an element chip (`[Together](ref:…)`, the assistant's ref links and the user's mentions) as its label through `chatMentions.js#parseMentions`, the parser the user's bubble draws its chips from, then any other Markdown link as its text and an image as its alt text. `replySummary` (the bld chip's line) applies it to the first line before taking off line marks and emphasis (a URL or ref can hold `_` and `~`), and `sessionSummary`'s "You: " line applies it too; the cut at `maxChars` comes after, so a label is never cut inside markup. The chip and the Sessions row get it by construction, since both read these functions.
- **Labels stored before this.** The row label is computed when a chat changes and stored in its index row (`assistSessions.js` `summary`), so a chat saved before this fix and not touched since keeps its markup in storage, often cut by the ellipsis (`[Together](ref:e…`). It is read as text, not rewritten: `assistForward.js#listSavedAssistChats`, what the drawer lists from, passes each label through `chatState.js#storedSessionLabel` (`linksAsText`, then a link the ellipsis cut in its target or its text reads as its text and the ellipsis). The stored row is rewritten with the fixed label the next time its chat changes. The row's shape is unchanged.
- **Full height** (`ChatPanel.jsx`, `shellLayout.js#chatFloatHeight`). The floating, windowed chat is as tall as the scene between the bars less `BAR_INSET` above and below (the expression that was its `maxHeight`), anchored to the bottom bar as before, so its top lands one inset under the top bar. `CHAT_FLOAT_HEIGHT` (560) is gone. Minimized it is still its header (`auto`); pinned and full scene are unchanged. There is no stored or vertical-resize height, and none was added. A short chat now sits by the composer: a spacer before the message list's first item takes the free space (`::before`, `flex: 1 1 auto`; not `justify-content: flex-end`, which would leave an overflowing list's top out of scroll reach), so the empty space is above the bubbles, as in a chat, and it is the model's as before: the frame is still `pointer-events: none` but for its surfaces, and a click there reaches the canvas. The frame is still painted before the panels, the bars and every portal, so at its new height the hover glass and header sit under the top bar's menus and the path dropdown as they did.
- **Thumbs in the bubble** (`HostedMessage.jsx` `footer`, `BotChat.jsx`). Hosted (the new shell's `isHosted`), a rated reply's `ReplyFeedback` is passed to its `HostedMessage` as `footer` and drawn inside the bubble, in a row under the text (`HostedMessage-Footer`, a negative left margin so the glyphs line up with the text), with `alwaysShown`, so it is visible without a hover on every form factor. There is no `BotChat-ReplyGroup` in the new shell any more, so the space the hover row kept under each reply is gone and consecutive bubbles are the list's gap apart. Which replies are rated (`assistFeedback.js#ratableReplyIds`: a turn's last finished reply, not an error, a notice or a streaming reply), the selected state, the keyboard order (text, then Good reply, Bad reply), the names and what `submitFeedback` records are unchanged. The note a thumb opens is `ReplyFeedback`'s own, so it now opens inside the bubble, which widens to the bubble's widest (86% of the list) while the note is open (`:has([data-testid="Feedback-Note"])`) so a short reply's note keeps its room. The old shell keeps `REPLY_GROUP_SX`'s hover-revealed group under the bubble.
- **The phone.** The chat is the `bld` panel sheet (half the screen by default, Full height in its header), not the floating window, so its size is unchanged. Its thumbs are in the bubble as on a desktop.
- **The mock** draws no thumbs; the row uses `ReplyFeedback`'s existing small icon buttons and the bubble's own padding.

**Decisions the spec left open, made here (owner may revisit):**

- A stored label is sanitized on read rather than rewritten in storage, so the drawer reads nothing it didn't before and no write happens while it renders.
- A short floating chat sits at the bottom, by the composer, with the empty space above it; before, its bubbles started under the header.
- The feedback note opens inside the bubble, which widens to its widest while the note is open.
- The user's "You: " label reads links as text but keeps its emphasis marks as typed, as before; only replies lose them.

**Found, not changed:**

- At full height the frameless chat's resize handle (`[role="separator"]`, its right edge) runs the height between the bars and takes the pointer along that strip, as it did along 560px before.
- The phone's chat sheet opens at half height like every panel sheet; making the chat's sheet full height by default would be a change to the shared sheet.
- `storedSessionLabel` is idempotent on labels written since; a hand-typed label that ends in a literal `[` and an ellipsis would lose the bracket.

**Invented or mapped values:** the footer's top margin `mt: 0.25` (2px) and its `ml: -0.75` / `mb: -0.5` offsets, which take back the small icon buttons' own 5px padding so the glyphs line up with the text and the bubble's bottom padding stays even.

**Tests:** unit: `chatState.test.js` "links read as their text (Follow-up H)" (an element ref link, a plain link and an image read as text; a reply that opens with a chip; a user mention; a cut after stripping; text with no link unchanged; stored labels, cut ones included), `assistForward.sessions.test.js` (a row stored with markup is listed as text and not rewritten), `ChatPanel.test.jsx` (the floating height expression and minimized `auto`; thumbs inside the hosted bubble, always shown, only on the rated reply, and the old shell's group unchanged). E2E `ChatPanel.nits.spec.ts`, desktop and phone: a reply that opens with an element chip labels the Sessions row (and on a desktop the bld chip) by its text with no `[` or `](ref:`; on a desktop the frame spans from one inset under the top bar to one inset over the bottom bar by bounding boxes, and a point above the bubbles is the canvas and a click there reaches it, on a phone the chat is the bld sheet as before; the thumbs inside the reply's bubble and visible with no hover, the gap after a rated reply equal to the gap before it, and a thumb's rating stored. The scripted relay gained `SCRIPT.mentionFirstPrompt`, whose reply opens with the chip.

### Planned: #2487, selection chips pinned (not built)

The name is built (Follow-up G). Still planned: with a short prefix or mark while it is the active selection and the name alone otherwise; an element with no name is "Selection <serial>", the serial counting up per page. A pin on the chip (its menu, or a pin button on hover) keeps it after the selection moves on; clicking a pinned chip selects its element again. Pinned chips sit with the active one in the bottom bar's right group. Built on `SelectionChip.jsx`; no change to selection itself. Open: D16 (overflow), D17 (several elements), D18 (where pins live).

### Planned: #2488, a selection chip dragged into Notes (not built)

The chat's half is built (Follow-up G). Still planned: a selection chip dragged into a note's editor becomes the note's element chip, keyed by the same ref the chat's mention carries (`[label](ref:…)`, `Components/Bot/chatMentions.js`), never an expressID; from a chip's menu a new issue (a note) can be opened with the chip in its body, and the menu gains a note's row beside Mention in chat (D19). It is separate from a placemark: a chip names an element, a placemark marks a point.

## 9. Related

- `design/new/conversational-cad.md`: the workspace plan this shell replaces in the UI (§2, §3.1) and the UI epic rule (§7.1).
- `design/reqs/workspace.md`: the workspace UX decisions, incl. the one restore step and link recipients.
- `design/new/ai-workspace.md`: the assistant's runtime behind the bld chip.
- `design/tracks/open-t200/layering.md`: the layers the shell sits in.
