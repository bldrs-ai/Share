/**
 * The toolbenches Share lists apps from (design/tracks/apps-t300.md
 * §"Toolbench sources"). A toolbench is a static site that publishes
 * `<base>apps.json`, a list of app manifests (toolbenchManifest.js), and
 * serves each app at `<base><id>/`.
 *
 * Adding a source is a change to this list, reviewed like any other: a
 * listed toolbench's apps run in Share's Apps drawer (sandboxed, see
 * AppIFrame.jsx), so the list is the trust boundary, not the manifest.
 *
 * `base` must be https and end in a slash.
 *
 * bldrs-ai/aec-tools (same manifest schema, a railing app with the
 * `openModel` permission) is deliberately not listed yet: its apps.json had
 * not been confirmed live when this list was written, and `openModel` has no
 * bridge action to grant (apps-t300 follow-up).
 */
export const TOOLBENCH_SOURCES = [
  {id: 'bio-tools', base: 'https://bldrs-ai.github.io/bio-tools/'},
]
