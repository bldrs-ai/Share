// How many viewers this page has built, and how many roots they have shown:
// the dev-hook counter layering.md §8 ("StrictMode") asks for. React
// StrictMode runs a mount's effects twice in development and in the Playwright
// build, so a page load that builds or binds in an effect body without a guard
// shows two here (Containers/viewerInit.spec.ts). Read through
// `window.__bldrsViewerCounts` in test builds (BaseRoutes.jsx); nothing in the
// app reads it.
export const viewerCounts = {builds: 0, attaches: 0}
