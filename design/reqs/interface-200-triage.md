# Interface 200 triage

**Reconciliation date:** 2026-12-06. **Evidence commit:** [`a24a9f0`](https://github.com/bldrs-ai/Share/commit/a24a9f0a88f4f7b28ba0266bee8be1cf60770a54). **Result:** epic and nine stories created; no existing issue was retitled, reparented, closed or commented on; no runtime acceptance is claimed.

The [scope snapshot](interface-200.md) has the motivation and the story list, and [interface-shell.md](../new/interface-shell.md) the spec. This record keeps the evidence behind them. Tasks, progress and open decisions live in [#2460](https://github.com/bldrs-ai/Share/issues/2460) and its stories. The [rubric](ux-rubric.md) sets the procedure.

## The owner's decisions

Recorded from the owner's brief for this epic (2026-12-06):

- **Code and group.** `interface-200`, in a new **Interface** verb group. The shell is chrome that hosts every group's features rather than a verb of its own, and it is MLP work: it builds out the basics people already use rather than unlocking a first paying customer.
- **One shell, two form factors.** The same regions, state and components on desktop and phone, with the phone variant chosen inside each region.
- **Behind its own flag.** `?feature=shell2`, off by default, implying `workspace`; the old shell is untouched with the flag off and is deleted after the new one has been default-on.
- **Layout and behaviour from the mocks.** The private canvas's Main, Mobile and Stages boards are the spec for what the user sees; they are not source to copy.
- **Chrome only.** Behaviour the mocks show that Share lacks stays with the epic that owns it, and the shell hides that control until it lands.

The decisions the owner has not made yet are D1–D15 in [interface-shell.md §7](../new/interface-shell.md#7-open-decisions), and the main ones are on #2460.

## Epic, tier and aliases

No `interface-*` or `shell2` issue existed: `GET search/issues` with `repo:bldrs-ai/Share is:issue` and the terms `interface-200`, `"interface 200"`, `shell2`, `"new shell"`, `"app shell"`, `"bottom bar"`, `"top bar"`, `"hide bar"`, `vision menu` and `breadcrumb` found none that is this epic (searched after #2460 was created, so the hits that remain are its own stories and the issues in the crosswalk below; the others were notes, cut-plane, export and Sentry work). #2460 was created as `interface-200: The new app shell`, labelled `epic` and `enhancement` like #1657, #1659 and #2192. Its stories are labelled `story` and `enhancement` and share the `interface-200:` prefix, so the family is greppable. The code is new; there are no aliases.

## Crosswalk

How the existing workspace, search and assistant stories meet the new shell. None moves: each keeps its epic, and the shell story that hosts its surface is named.

| Existing issue | What it owns | Meets |
|---|---|---|
| [#1663](https://github.com/bldrs-ai/Share/issues/1663) (closed) `open-200` top bar | Today's workspace top bar and breadcrumb | #2463 rebuilds the bar; its crumb rules are reused |
| [#1665](https://github.com/bldrs-ai/Share/issues/1665) (closed) `open-200` | Profile, Share and Apps moved to the top bar | #2463 keeps them in the right capsules |
| [#1992](https://github.com/bldrs-ai/Share/issues/1992), [#1993](https://github.com/bldrs-ai/Share/issues/1993) (closed) `open-200` | Workspace layout; the Apps rail | #2461 frame; #2468 Apps drawer |
| [#2193](https://github.com/bldrs-ai/Share/issues/2193) `open-200` | Browse a project's models and sessions | #2466 hosts the list; sessions as data stay here |
| [#1662](https://github.com/bldrs-ai/Share/issues/1662) `open-200` | Keep projects, models and sessions across reloads | #2466 reads it |
| [#2449](https://github.com/bldrs-ai/Share/issues/2449) `open-200` | What a link recipient sees; progressive reveal | Every story's link rule; D15 |
| [#1668](https://github.com/bldrs-ai/Share/issues/1668), [#1669](https://github.com/bldrs-ai/Share/issues/1669), [#1699](https://github.com/bldrs-ai/Share/issues/1699), [#1254](https://github.com/bldrs-ai/Share/issues/1254) `search-320` | Dropdown tree with type-to-filter, scope, find, search by name | #2465 hosts today's search and tree; these add to it |
| [#1670](https://github.com/bldrs-ai/Share/issues/1670) `search-320` | Versions re-home when the NavTree drawer retires | #2463's source chip answers it under `shell2` only (D13) |
| [#1672](https://github.com/bldrs-ai/Share/issues/1672), [#2194](https://github.com/bldrs-ai/Share/issues/2194) `assist-310` | Start and resume a session | #2466 and #2467 host them |
| [#1676](https://github.com/bldrs-ai/Share/issues/1676) `assist-310` (droppable) | The view stays uncluttered with the assistant open | Overlaps #2467 (D12) |
| [#1251](https://github.com/bldrs-ai/Share/issues/1251) `open-210` | A session's models together | The `+N` crumb and Place (D3, D9) |
| [#1989](https://github.com/bldrs-ai/Share/issues/1989) (closed) `open-200` | Workspace shell aligned with the design system | The tokens in interface-shell.md §3.3 continue it |
| [#2425](https://github.com/bldrs-ai/Share/issues/2425) (no epic) | Hovering a bottom-bar control tints the model | A bug in today's bar; #2464 must not carry it over |

## Out of scope, and who owns it

| Mock element | Owner |
|---|---|
| Sessions as data: rows, marks, the current-session tag, New session | `open-200` #2193, #1662; `assist-310` #1672, #2194 |
| Models added from chat, Place, `+N`, drop's "this session or a new one" | `open-210` #1251; `assist-310` #1672 |
| Image and model attachments in chat | `assist-310` #1659 (no story yet) |
| Roster, sessions started from a note | `assist-400` [#1660](https://github.com/bldrs-ai/Share/issues/1660); `share-201` |
| Per-set Cut and Wireframe | `view-140` #1705 |
| Share "just these parts", Export GLB of a set | `share-200` #2144 |
| Find chips, "N matches", suggestions, scoped results | `search-320` #1699, #1254, #1668, #1669 |
| Day / Week / Month usage and resets | `assist-310`: needs the `ai-chat` relay to send more than its one reading |
| Notes "N new" read state | `notes-100` [#670](https://github.com/bldrs-ai/Share/issues/670) |

## Milestones

No GitHub milestone was set on #2460 or its stories, and no existing milestone was edited. The roadmap row is ⬜, phase AI ([roadmap §3.1](../roadmap.md#interface)).

## Milestone hypothesis

- **Milestone hypothesis:** MLP (the 2xx band). One shell that keeps the model in view and puts the next step one move away should make people who already open models come back and do more with them, rather than bring in first paying users.
- **Metric:** a leading indicator of return use: the share of visitors who open a second model or come back within 7 days, counted through the existing cookieless reports (`model_open_count`, `design/new/model-open-counts.md`), never with model names.
- **Test:** a holdout behind `shell2` once it can be default-on: a random share of sessions keeps the old shell. Withholding is acceptable because both shells reach the same features.
- **Current estimate:** not instrumented yet. The report carries no shell field today, so one would be added before the holdout.
