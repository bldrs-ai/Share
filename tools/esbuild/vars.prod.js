export default {
  APPS_IS_ENABLED: true,

  // Auth
  AUTH0_DOMAIN: 'bldrs.us.auth0.com',
  OAUTH2_CLIENT_ID: null,
  // TODO(pablo): using null in prod to return to window.location.origin
  OAUTH2_REDIRECT_URI: null,

  // served from bldrs.ai in prod, separate server in local dev
  CORS_PROXY_HOST: null,
  CORS_PROXY_PATH: '/.netlify/functions/proxy-handler',

  // GitHub
  // TODO(pablo): maybe remove? not using anymore
  GITHUB_API_TOKEN: null,
  GITHUB_BASE_URL: 'https://git.bldrs.dev/p/gh',
  GITHUB_BASE_URL_UNAUTHENTICATED: 'https://api.github.com',


  NODE_ENV: 'production',

  // Monitoring
  SENTRY_DSN: null,
  SENTRY_ENVIRONMENT: null,

  // Share
  OPFS_IS_ENABLED: true,
  THEME_IS_ENABLED: true,
  // The §6e look (src/model/lookMode.js) is on by default; only the
  // Playwright build makes it opt-in (vars.playwright.js).
  LOOK_IS_OPT_IN: false,
  // Antialiasing's default (viewer/display/antialiasMode.js) applies; only
  // the Playwright build makes it opt-in (vars.playwright.js).
  ANTIALIASING_IS_OPT_IN: false,

  // API_KEYS
  GOOGLE_API_KEY: null,
  GOOGLE_OAUTH2_CLIENT_ID: null,
  GOOGLE_APP_ID: null,

  // GitHub OAuth App (browser-side public client id; secret stays in
  // the Netlify Functions). See netlify/functions/gh-oauth-{exchange,
  // refresh}.js and src/connections/github/GitHubProvider.ts.
  GH_OAUTH_CLIENT_ID: null,

  // OpenRouter
  OPENROUTER_BASE_URL: 'https://openrouter.ai',

  // Testing
  MSW_IS_ENABLED: false,
  // Off for performance in prod
  // https://threejs.org/docs/#api/en/renderers/WebGLRenderer.preserveDrawingBuffer
  // https://stackoverflow.com/a/40098594
  THREE_PDB_IS_ENABLED: false,
  PLATFORM: 'web',
  FORCE_SINGLE_THREAD: 'false',

  // Esbuild hot-reload
  ESBUILD_WATCH: false,

  // Measurement tools (design/new/offscreen-rendering.md §5b,
  // tools/spikes/offscreen/README.md): `?feature=mainThreadTrace` and the
  // /spike/offscreen/ replay page. Left out of every build unless this is
  // set, e.g. `MEASUREMENT_TOOLS=true bun run build-prod`; the README says how
  // to turn it on for a deploy preview.
  MEASUREMENT_TOOLS: false,
}
