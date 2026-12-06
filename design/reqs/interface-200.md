# Interface 200

**Epic:** [interface-200: The new app shell · #2460](https://github.com/bldrs-ai/Share/issues/2460) · **Scope snapshot: 2026-12-06**

## Motivation

Share's chrome grew by accretion: drawers on both sides, control groups floating over the canvas, a bottom bar, and under `?feature=workspace` a projects drawer, a top bar and an apps rail. A phone gets a different arrangement again. Each piece made sense when it landed, but together they cover the model and behave differently from one another. The owner has designed one shell to replace them, the same on desktop and phone: two thin bars at the edges, panels that open beside the model, sessions on the left, bld one key away, and bars that move aside when the user wants more of the view.

The journey is **open a model → see where you are in the top bar → search or browse from the path → change the view and act on the selection from the bottom bar → open a panel beside the model → switch work from the Sessions drawer → ask bld with `/` → hide the bars to see more**. The shell hosts features and owns none of them: what each control does stays with its epic. Layout and behaviour come from the owner's private mocks; the spec is [interface-shell.md](../new/interface-shell.md).

## UX stories

#2460 has nine stories as direct sub-issues, one per slice, in build order:

| Story | User goal |
|---|---|
| [Turn on the new shell with ?feature=shell2 · #2461](https://github.com/bldrs-ai/Share/issues/2461) | Try the new frame without changing anyone else's view. |
| [Open panels beside the model, or as sheets on a phone · #2462](https://github.com/bldrs-ai/Share/issues/2462) | Every panel opens one way, without covering the model by surprise. |
| [See where I am in the top bar, with Properties, Profile and Share · #2463](https://github.com/bldrs-ai/Share/issues/2463) | Always know what's in view and act on it from one place. |
| [Reach view tools and the selection from the bottom bar · #2464](https://github.com/bldrs-ai/Share/issues/2464) | Isolate, hide, cut or walk in one move, and see which tools are on. |
| [Search and browse from the path · #2465](https://github.com/bldrs-ai/Share/issues/2465) | Finding a part and seeing where it sits are the same move. |
| [Switch work from the Sessions drawer · #2466](https://github.com/bldrs-ai/Share/issues/2466) | Move between pieces of work without losing the place. |
| [Chat with bld from the bottom bar · #2467](https://github.com/bldrs-ai/Share/issues/2467) | The assistant is one key away and out of the way otherwise. |
| [Run apps from the Apps drawer · #2468](https://github.com/bldrs-ai/Share/issues/2468) | An app runs beside the model without taking it over. |
| [Hide the bars to see more of the model · #2469](https://github.com/bldrs-ai/Share/issues/2469) | The chrome gets out of the way without being lost. |

## Linked, not owned here

- **`open-200`** ([#1657](https://github.com/bldrs-ai/Share/issues/1657)) owns projects, models and sessions as data; the drawer here lists what it provides. What a link recipient sees is its [#2449](https://github.com/bldrs-ai/Share/issues/2449).
- **`search-320`** ([#1658](https://github.com/bldrs-ai/Share/issues/1658)) owns suggestions, scoped results and find chips; the path dropdown hosts today's search.
- **`assist-310`** ([#1659](https://github.com/bldrs-ai/Share/issues/1659)) owns the assistant, its usage numbers and attachments; **`open-210`** ([#2192](https://github.com/bldrs-ai/Share/issues/2192)) owns several models in one view.
- **`view-140`** ([#1705](https://github.com/bldrs-ai/Share/issues/1705)) owns display controls and per-set operations; **`share-200`** ([#2144](https://github.com/bldrs-ai/Share/issues/2144)) owns sharing a part.

**Milestone:** MLP (the 2xx band, the owner's choice of code). This snapshot makes no claim that the milestone is right; the hypothesis and its metric are in the [triage record](interface-200-triage.md), with the crosswalk and what's out of scope. Current tasks, progress and open decisions live in [#2460](https://github.com/bldrs-ai/Share/issues/2460) and its stories. Revise this dated snapshot only when the motivation or the story list changes; Git history keeps earlier versions.
