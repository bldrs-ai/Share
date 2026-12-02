# Street View mode: walking a model

Epic `view-250` ([#2433](https://github.com/bldrs-ai/Share/issues/2433)); stories
[#2429](https://github.com/bldrs-ai/Share/issues/2429) drop in and return,
[#2430](https://github.com/bldrs-ai/Share/issues/2430) walk,
[#2431](https://github.com/bldrs-ai/Share/issues/2431) orbit WASD,
[#2432](https://github.com/bldrs-ai/Share/issues/2432) doors. The epic
holds the owner's decisions; this doc says how it's built and why.

## What the user does

Click the person button in the view controls. The cursor carries a person and
a spot of light follows the surface under it. Click to drop it (Esc, or the
button again, cancels). The camera goes to eye height there, in first person.
WASD walks, the mouse looks (pointer lock; a drag where the lock isn't
available), Shift runs, Space jumps, E opens a door in reach. Esc releases the
mouse and keeps walking. The button shows as active while walking, and a click
on it goes back to the orbit camera you left. On a phone: tap to drop, drag to
look, an on-screen stick to walk, buttons to jump and open a door.

In the orbit view, WASD moves the camera along the ground, Q and E move it
down and up, Shift moves faster.

## Where the code is

| File | What |
|---|---|
| `src/viewer/walk/walkPhysics.js` | The walker: gravity, wall sliding, step-up, jump. Pure; given a `castRay`. |
| `src/viewer/walk/walkWorld.js` | What the walker collides with: the pickable models, minus hidden and cut-away geometry, plus a ground plane. |
| `src/viewer/walk/walkScale.js` | The walker's scale per model, and the ground plane's height. |
| `src/viewer/walk/WalkController.js` | Modes (`off`, `placing`, `walking`), keys, look, the drop marker, the camera, doors, orbit WASD. |
| `src/Components/Walk/WalkSession.jsx` | Owns the controller for the viewer's life, keeps the store and the `#w:` term in step, opens a link's walk, draws the hint and touch controls. |
| `src/Components/Walk/WalkControl.jsx` | The person button (in `ElementsControl`). |
| `src/Components/Walk/WalkTouchControls.jsx` | Stick, jump and door buttons on a touch layout. |
| `src/Components/Walk/walkLink.js` | The `#w:` term. |
| `src/store/WalkSlice.js` | `walkMode`, `walkDoorHint`, `walkController`. |

## Decisions

**Rays, not a physics engine.** Walking needs a character controller, not
rigid bodies. The walker is a set of rays: four horizontal probes (just over
a step, mid-body, rail height, head) along the move, five down at the feet for the floor,
one up for a ceiling while jumping, two sideways to find a wall's direction to
slide along, and eight round the body to step back out of a wall met at an
angle. Rays work on every mesh kind through three's own `raycast`, which the
batched models accelerate with their BVHs, and they skip hidden instances as a
pick does. Sliding uses hit points, not face normals, because a BatchedMesh
hit's face normal is in its geometry's space. A capsule shape-cast against
three-mesh-bvh would be tighter; Rapier waits until something needs dynamics.

**The camera.** The vendored camera component updates camera-controls only
while they're enabled, and that update sets the camera's pose every frame. So
walking disables the controls and sets the camera itself, and leaving
re-enables them and restores the pose saved on entry. The near plane is pulled
in to 5 cm while walking and restored. A walk opened from a link has no saved
pose, so leaving it frames the model.

**No motion AO or motion residency while walking.** Both watch camera-controls
`update`. Sending one while walking made motion residency cut instances as the
walker moved, and a cut wall drops out of collision as well as view
(`walkWorld.js` skips what isn't shown): the walker walked through walls. A
walk is slow and close, so a cut also shows as walls popping out beside you.
Walking paints with AO on and every resident instance drawn.

**The ViewCube is hidden while walking**, widget and toggle: its snaps and
drags move camera-controls, which are off then.

**Hover is off while walking** (`ShareViewer#setHoverSuspended`): the pointer
is locked or drives the look, so nothing is being pointed at.

**Where you stand** (owner, #2433). IFC: a drop lands on the model's surface,
or the ground plane off it. Other formats: always the ground plane. The ground
plane is y=0 where the model spans it, else the model's lowest point (where the
viewer draws its ground). It gives way to a model surface just under it
(within two step heights): the top of a ramp or stair down into a basement, so
that's walked down, and once the walker is below the plane the plane is out of
play. A surface well under it (a footing or a garage roof reaching past the
walls) doesn't open a trench beside the building: the plane holds there. (A
first version stopped every downward ray at the plane, which held the owner at
street level over a basement ramp, head into the ceiling. A second let any
geometry below switch the plane off, which made footings into trenches.) A
walker that falls 2 m past the model's lowest point, off an unmodelled edge,
is put back where it last stood. IFC is walked at human size, since Conway scales it
to metres. A non-IFC model under 10 units across has no reliable unit and is
often one part, so it's walked by a walker scaled to it, as if it were 10 m
across.

**Keys** (owner, 2026-12-02). WASD and its neighbours are the camera's in both
modes and took over the old canvas shortcuts: Q no longer adds a cut plane,
Delete (not W) removes the one under the pointer, Esc (not A) deselects. The
Guides dialog lists the new keys. Keys reach the camera only from the canvas,
as the other shortcuts do, or while the mouse is locked to it.

**The link** (owner, 2026-12-02: in v0, for testing). `#w:x,y,z,yaw,pitch`:
feet in scene units, angles in degrees. It follows the live view link's rule
(`Share/viewLink.js`): written when walking starts, after each settle while
walking, removed on leaving, and only while the Share dialog's camera switch
is on; flipping the switch adds or removes it at once. Leaving touches the
link only while it's still this model's: a Back or an in-app open to another
model's link, with its own `#w:`, keeps that term. `#c:` stays the orbit pose. A link with `#w:` opens walking once the
model is ready. A hash change alone doesn't start a walk; a link opens in a new
page load.

**Doors.** A door is an element the NavTree's types (`elementTypesMap`) name
Door (IFC4 `IfcDoor`, IFC2x3 `IfcDoorStandardCase`). Every 150 ms a ray from
the walker's chest looks 1.5 m ahead. Facing a door shows "E: open door". An
open door is hidden, the way H hides an element (`IfcIsolator#hideElementsById`),
so it's plainly passable and every raycast skips it (owner, on the preview: a
passable door still drawn didn't read as open). A hidden door isn't hit by the
probe, so near one E closes the nearest open door. A door closes on E, once
the walker is 4 m from where it was opened, and on leaving walk mode. During
isolation, whose subset owns visibility, an open door stays drawn and is only
made passable. A door opened before isolating is shown again when it closes,
and a door the user hid themselves is never shown by a walk.

**The hint.** One line at the top in glass chrome and the theme's text colour,
so it reads on Day and Night. It fades after 5 s and comes back when there's
something new: the mode or door hint changes, or the mouse is captured or
released.

## Left for later

- A capsule against the BVH, or rays offset to the body's sides: the probes
  run down the walker's centre line, so a thin post can slip past them.
- Swinging an open door from `IfcDoor`'s operation type, rather than hiding it.
  An opened door shows in the hidden elements (Show all brings it back).
- Instances that budgeted residency evicted are not collided with (they aren't
  shown).
- Delete removes the clipper's plane but not the cut plane menu's `#cp:` term.
  The W shortcut it replaces did the same.
- A walk link applied on a hash change (Back, Forward), as `#c:` is.
- Non-IFC units: a STEP model in millimetres larger than 10 units is walked at
  1 unit = 1 m.
