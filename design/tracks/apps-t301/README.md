# `apps-t301`: Portal guest renderers in the viewer (NetGL), Earth first

> **Snapshot, 2026-12-01.** Status, progress and open decisions live in the track issue, [#2405](https://github.com/bldrs-ai/Share/issues/2405). This page changes only when the track's work items do ([tracks rubric](../tracks-rubric.md) §"Docs in the repo").

**Primary:** `apps` (`apps-300`, `assist-320`: apps that draw into the viewer). **Also serves:** `view-310` (the Earth layer, [#2403](https://github.com/bldrs-ai/Share/issues/2403)), `open-310` (VoxCity, [#2399](https://github.com/bldrs-ai/Share/issues/2399)), `open-320` (CityGML and CityJSON, [#2402](https://github.com/bldrs-ai/Share/issues/2402)). **Related tracks:** `apps-t300` ([#2225](https://github.com/bldrs-ai/Share/issues/2225), the tool surface and sandbox), `view-t100` ([#2300](https://github.com/bldrs-ai/Share/issues/2300), the render loop), `open-t200` ([#2315](https://github.com/bldrs-ai/Share/issues/2315), one viewer for the page).

## Why

An Earth under the model has been asked for many times. It is a View feature to the user, but building it means hosting another renderer, Cesium, inside Share's view, and that is the same thing apps need to draw into the viewer rather than only call its tools. [Portal/NetGL](https://github.com/pablo-mayrgundter/portal) does it at the GL layer: the guest's WebGL calls are recorded, sent over a transport (same page or a cross-origin iframe) and replayed into Share's canvas, where Share decides which pixels they may touch. celestiary runs Cesium's Earth, Moon and Mars this way in production.

So the Earth is one track with two customers: `view-310` now, and sandboxed apps (`apps-t300`'s bridge gives an app the viewer's operations; this track gives it pixels).

## End state

- Any loaded model that is placed on Earth exposes one east-north-up frame on WGS84, whatever its format.
- Share's render loop hosts NetGL guests: a guest's frame is replayed inside Share's paint, under render on demand, composed with the model by a screen policy Share owns.
- Cesium's Earth is the first guest, loaded only when turned on, from its own origin, with its camera driven by Share's.
- An app in a sandboxed iframe can be a guest under `apps-t300`'s grants and budgets.

## Work items

A picked-up item is a sub-issue of #2405 (linked below); the rest are lines there until picked up.

| Work item | What becomes possible | Evidence that proves it |
|---|---|---|
| [#2412](https://github.com/bldrs-ai/Share/issues/2412) A model's place on Earth as one frame | The Earth layer, and later measurement and export, place any georeferenced model from one frame: IFC's `IfcSite` first, then its map conversion, VoxCity corners, a CityJSON/CityGML CRS. | Agreement with Cesium's own ECEF and ENU values to a millimetre; each factor of the composition shown to matter; a surveyed point on a Swiss LV95 IFC within 0.5 m once the map conversion lands. |
| A NetGL host in Share's render loop | A guest draws into Share's canvas, after the model, repainting only while it has work. | An E2E with a three.js test guest: its pixels appear, and paints stop when it is idle. Perf panel frame time with and without it. |
| The Cesium guest | The Earth under a model (`view-310`, [#2404](https://github.com/bldrs-ai/Share/issues/2404)). | That story's E2E; the build output has no Cesium in Share's chunks. |
| Footprint clipping | The Earth's own buildings don't show through the model. | A pixel test: no tile building drawn inside the footprint. |
| Apps as guests | A sandboxed app draws into the viewer under grants. | A design section, and a test that an ungranted iframe's frames are refused. |

## Docs that govern it

- [earth.md](earth.md): how the Earth layer works and why.
- portal-netgl [DESIGN.md](https://github.com/pablo-mayrgundter/portal/blob/main/packages/portal-netgl/DESIGN.md): composition modes, findings from Cesium, lessons from celestiary's Cesium layers, open problems.
- [city-models.md](../../new/city-models.md): the city formats that are the first georeferenced content beyond IFC.
