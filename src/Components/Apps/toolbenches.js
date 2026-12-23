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
 * `base` must be https and end in a slash. `grants` is what Share allows
 * each app, by its manifest id: `{xenobot: ['openModel']}`. An app not named
 * is granted nothing, whatever its manifest asks for.
 *
 * bldrs-ai/aec-tools is not listed: its Railing app is a built-in entry in
 * AppsRegistry.json.
 */
export const TOOLBENCH_SOURCES = [
  {id: 'bio-tools', base: 'https://bldrs-ai.github.io/bio-tools/', grants: {}},
]
