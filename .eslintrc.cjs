/* eslint-disable no-magic-numbers */
const {layerOverrides} = require('./tools/lint/layers.cjs')


// The pro-module and Assist fences (the overrides below say why each exists).
// Shared by the fence override and every layer override.
const FENCE_ZONES = [{
  target: './src',
  from: './src/export/pro',
  message: 'src/export/pro is premium code built outside docs/ — ' +
    'load it at runtime via src/export/proModuleLoader.js, never by import',
}, {
  target: './src/assist',
  from: '.',
  except: ['./src/assist', './node_modules'],
  message: 'src/assist must not import from outside src/assist (ai-workspace.md §2.1, D15): ' +
    'the host imports Assist and injects tool providers, never the reverse',
}]


module.exports = {
  // Stop the config cascade at the repo root. Without this ESLint keeps
  // walking up the filesystem and merges every ancestor `.eslintrc` it finds,
  // so anything in a parent directory silently becomes part of this project's
  // lint config — and a plugin named there that this repo cannot resolve makes
  // eslint fail outright rather than degrade, taking `bun run precommit` and the
  // husky hook down with it.
  //
  // Normally there is no ancestor config and this is a no-op, which is why it
  // went unnoticed. It stops being a no-op the moment the checkout is nested
  // inside another one — a `git worktree` under `.claude/worktrees/` for an
  // agent session is how it surfaced, three times independently, each time as
  // an unrunnable commit gate.
  root: true,
  env: {
    browser: true,
    es2021: true,
    node: true,
    jest: true,
  },
  extends: [
    'google',
    'eslint:recommended',
    'plugin:react/recommended',
    'plugin:react-hooks/recommended',
    'plugin:jsx-a11y/recommended',
    'plugin:jsdoc/recommended',
  ],
  // `_pro-modules/` is esbuild BUILD OUTPUT (minified premium bundles, see
  // tools/esbuild/proModules.js). It sits under `netlify/`, which CI lints
  // wholesale (`eslint src netlify tools`), so without this every build makes
  // the lint gate fail on generated code.
  // `playwright-report-live/` and `test-results-live/` are the live smoke
  // run's output (tools/playwright.live.config.js), bundled viewer code.
  ignorePatterns: [
    'tools/playwright-report/**',
    'tools/playwright-report-live/**',
    'tools/test-results-live/**',
    'netlify/functions/_pro-modules/**',
    // Model-written answers the CAD language bench scored, kept as its record:
    // code in the bench's own dialects (SMLib names as globals), not ours.
    'tools/bench/cadLanguage/results/**',
  ],
  overrides: [
    // ESLint 8 lints only `.js` in a directory argument (`eslint src netlify
    // tools`) unless an override names more extensions, so every extension
    // the repo writes code in has to appear in some override's `files` —
    // `.cjs` included, or a require() in tools/jest/setupNodeFetch.cjs goes
    // unchecked by everything below (codex on #2142).
    {
      files: ['*.js', '*.mjs', '*.cjs', '*.jsx'],
    },
    {
      files: ['*.test.js', '*.test.jsx'],
      rules: {
        'no-empty-function': ['error', {allow: ['arrowFunctions']}],
      },
    },
    // Measurement tools (`tools/spikes/**`, open-205 §9.1; offscreen-rendering.md
    // §5b): scene constants and percentiles read better inline than as named
    // constants, and the code is a standalone page, built only with
    // MEASUREMENT_TOOLS (tools/esbuild/vars.prod.js), never part of the app.
    {
      files: ['tools/spikes/**/*.js'],
      rules: {
        'no-magic-numbers': 'off',
      },
    },
    // The source-mode bench (`tools/bench/**`, tools/bench/sourceModes/README.md):
    // a measurement harness run by hand, never part of the app or of CI. Its
    // numbers are poll intervals, timeouts, unit conversions and /proc field
    // offsets, each next to the comment that says what it is.
    {
      files: ['tools/bench/**/*.mjs'],
      rules: {
        'no-magic-numbers': 'off',
      },
    },
    // Vendored IfcContext family (`src/viewer/three/context/**`) — code
    // copied from `web-ifc-viewer/dist/components/context/*` in slice
    // 5d.3. Kept intentionally close to the upstream shape so future
    // fork-side bug fixes are easy to re-apply; loosens jsdoc /
    // magic-number / require-jsdoc rules that would otherwise force a
    // massive cosmetic rewrite. The two intentional patches (Clock
    // shim, light-intensity ×π, Postproduction stub) are inline.
    {
      files: ['src/viewer/three/context/**/*.js'],
      rules: {
        'require-jsdoc': 'off',
        'no-magic-numbers': 'off',
        'jsdoc/require-jsdoc': 'off',
        'jsdoc/require-param-description': 'off',
        'jsdoc/require-returns-description': 'off',
        'jsdoc/require-returns': 'off',
        'valid-jsdoc': 'off',
        'max-len': 'off',
        'no-console': 'off',
        'no-mixed-operators': 'off',
        'no-unused-expressions': 'off',
        'no-var': 'off',
        'no-shadow': 'off',
        'no-tabs': 'off',
      },
    },
    // Vendored Align ADF parser + loader (`src/loader/adf/**`), from
    // pablo-mayrgundter/freality `bio/med/dental/src/` (#17). Upstream is
    // still evolving (a JS port of the MetaStream mesh decoder is next), so
    // it is kept to the upstream shape plus only `eslint --fix`'s mechanical
    // rewrites, which keeps a re-sync to "copy, --fix, diff". A binary
    // parser is all byte offsets and bit widths, hence magic numbers and
    // mixed operators; `== null` is its deliberate null-or-undefined test.
    {
      files: ['src/loader/adf/**/*.js'],
      rules: {
        'require-jsdoc': 'off',
        'no-magic-numbers': 'off',
        'no-mixed-operators': 'off',
        'jsdoc/require-jsdoc': 'off',
        'jsdoc/require-returns': 'off',
        'valid-jsdoc': 'off',
        'no-eq-null': 'off',
        'eqeqeq': ['error', 'always', {null: 'ignore'}],
      },
    },
    // The MetaStream decoder (`src/loader/mts/**`) is Share's own code, but
    // it transcribes a bit-level format: its numbers are field widths, bit
    // offsets and DLL constants, each commented where it matters, and
    // naming every one would bury the correspondence with the DLL that the
    // comments cite (design/new/adf-mts-decoder.md).
    {
      files: ['src/loader/mts/**/*.js'],
      rules: {
        'no-magic-numbers': 'off',
        'no-mixed-operators': 'off',
      },
    },
    // Pro-module import fence (design/new/glb-export-premium.md §4.1).
    // Premium export code under `src/export/pro/` is built as its OWN
    // bundle into `netlify/functions/_pro-modules/` and delivered only to a
    // verified subscriber. The moment any host file imports it, esbuild
    // pulls it into `docs/index.js` and it is public — the exact failure
    // this epic exists to prevent, and one that nothing else would catch
    // (the feature would keep working). Only `tools/esbuild/proModules.js`
    // names the entry, and that is outside `src`.
    //
    // The zone bans the whole of `src` from importing it; the override
    // below re-allows the directory to import itself.
    //
    // Assist import fence (design/new/ai-workspace.md §2.1, D15) is the
    // second zone, in the same rule because an override REPLACES a rule's
    // options rather than merging them: a separate `src/assist/**` override
    // would silently drop the pro-module zone for those files.
    // `src/assist/` is package-shaped and moves to bldrs-ai/Assist once #1675
    // settles; hosts import it and inject tool providers, never the reverse.
    // So nothing under it may import anything outside it except packages
    // (`./node_modules`). The rule resolves each import first, so one that
    // doesn't resolve is skipped — esbuild and tsc fail on those anyway.
    // `src/assist/importBoundary.test.js` lints a violating import to prove
    // the zone fires.
    {
      files: ['src/**/*.js', 'src/**/*.jsx', 'src/**/*.ts', 'src/**/*.tsx'],
      excludedFiles: ['src/export/pro/**'],
      rules: {
        'import/no-restricted-paths': ['error', {zones: FENCE_ZONES}],
      },
    },
    // The layers (design/tracks/open-t200/layering.md §5): more zones of the
    // same rule, for production files, each override repeating the fences
    // above because an override replaces the rule's options. Then one
    // override per allowlisted file (tools/lint/layerAllowlist.json), adding
    // exactly that file's upward imports. tools/lint/layers.cjs has the table.
    ...layerOverrides(FENCE_ZONES),
    // Conway's web-ifc compat surface is named only inside the engine
    // (design/tracks/open-t200/layering.md §4.1, slice 1a): `IfcAPI` and its
    // type codes are the engine's adapters' (ConwayEngine, the worker's
    // handler), and every reader and the loader talk to `Engine`
    // (src/engine/Engine.js) instead. No exception: UI code that needs an IFC
    // type code gets it from a re-export in src/engine, never an entry here,
    // because a second place naming Conway's package is what this prevents.
    // Tests are left out (a test may drive the real engine), and so is
    // Conway's logger and progress log, which are not this surface. The rule
    // does not see a dynamic `import()`: src/engine/conwayImportBoundary.test.js
    // greps for one, and proves this rule fires.
    {
      files: ['src/**/*.js', 'src/**/*.jsx', 'src/**/*.ts', 'src/**/*.tsx'],
      excludedFiles: ['src/engine/**', '**/*.test.*', '**/*.spec.*', '**/*.fixture.*',
        '**/__mocks__/**', 'src/tests/**'],
      rules: {
        'no-restricted-imports': ['error', {
          paths: [{
            name: '@bldrs-ai/conway/web-ifc',
            message: 'Conway\'s IfcAPI is named only in src/engine: read through the model\'s Engine ' +
              '(src/engine/Engine.js; design/tracks/open-t200/layering.md §4.1)',
          }],
          patterns: [{
            group: [
              '@bldrs-ai/conway/src/compat/web-ifc', '@bldrs-ai/conway/src/compat/web-ifc/*',
              '@bldrs-ai/conway/compiled/src/compat/web-ifc', '@bldrs-ai/conway/compiled/src/compat/web-ifc/*',
            ],
            message: 'Conway\'s web-ifc compat surface is named only in src/engine ' +
              '(design/tracks/open-t200/layering.md §4.1)',
          }],
        }],
      },
    },
    // --- TS / TSX
    {
      files: ['*.ts', '*.tsx'],
      parser: '@typescript-eslint/parser',
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        ecmaFeatures: {jsx: true},
        // If you later want type-aware rules, set:
        // project: './tsconfig.json',
        // tsconfigRootDir: __dirname,
      },
      plugins: ['@typescript-eslint'],
      extends: [
        'eslint:recommended',
        'plugin:@typescript-eslint/recommended',
        // For stricter, type-aware rules (requires parserOptions.project):
        // 'plugin:@typescript-eslint/recommended-type-checked',
      ],
      // Optional: turn off/adjust rules that duplicate TS checks or clash
      rules: {
        'jsdoc/require-param-type': 'off',
        'jsdoc/require-returns-type': 'off',
        'jsdoc/no-types': 'error',
        'valid-jsdoc': 'off',
      },
    },
  ],
  parser: '@babel/eslint-parser',
  parserOptions: {
    babelOptions: {
      plugins: [
        '@babel/syntax-import-assertions',
      ],
    },
    ecmaFeatures: {
      jsx: true,
    },
    ecmaVersion: 'latest',
    sourceType: 'module',
  },
  plugins: [
    'import',
    'react',
    'jsx-a11y',
    'jsdoc',
    'eslint-plugin-react-compiler',
  ],
  rules: {
    'arrow-parens': ['error', 'always'],
    'arrow-spacing': ['error', {before: true, after: true}],
    'block-spacing': 'error',
    'brace-style': 'error',
    'comma-style': ['error', 'last'],
    'curly': ['error', 'all'],
    'default-case': 'error',
    'default-param-last': ['error'],
    'eol-last': ['error', 'always'],
    'eqeqeq': ['error', 'always'],
    'func-call-spacing': ['error', 'never'],
    'import/newline-after-import': ['error', {count: 2}],
    // Every imported package must be declared in the root package.json. Under
    // bunfig.toml's isolated linker an undeclared one doesn't resolve at all,
    // but only on the paths that actually run it, so a rarely-run tool or a
    // branch no test reaches fails at its user, not here; ten such imports
    // were found when the linker landed (design/new/toolchain-node-bun.md).
    // `packageDir` pins the check to the root manifest: the nested
    // `{"type": "module"}` package.json files under src/, netlify/ and tools/
    // declare nothing, and the rule would otherwise read the nearest one.
    // App and function code may import only `dependencies` at runtime; tests,
    // specs, fixtures, mocks and build tooling may also use `devDependencies`.
    // Type-only imports (`import type`) are exempt by design, since they're
    // erased before bundling, and @types/* packages belong in devDependencies.
    // jest.mock()/requireActual() paths aren't checked here: jest throws
    // "Cannot find module" for an undeclared package at run time, and every
    // test runs in the gate.
    'import/no-extraneous-dependencies': ['error', {
      packageDir: [__dirname],
      optionalDependencies: false,
      peerDependencies: false,
      devDependencies: [
        '**/*.test.*',
        '**/*.spec.*',
        '**/*.fixture.*',
        '**/__mocks__/**',
        '**/_tests/**',
        'src/tests/**',
        'src/utils/tests.js',
        'tools/**',
        'netlify/cors-proxy.js',
        '.eslintrc.cjs',
        '.dependency-cruiser.js',
      ],
    }],
    // The rule above skips an import it can't resolve, and on the isolated
    // tree an undeclared package is exactly that, so this is the half that
    // catches it (sharp and express in tools, found in review on #2142).
    // Relative paths are checked too: the build and the tests only catch a
    // broken relative import where they reach it, and one nothing reaches is
    // dead code. Five such imports in four unreachable files were found when
    // this rule landed and were fixed or deleted in the follow-up.
    'import/no-unresolved': ['error', {commonjs: true}],
    'indent': ['error', 2, {SwitchCase: 1}],
    'jsdoc/check-param-names': 'off',
    'jsdoc/check-types': 'error',
    'jsdoc/tag-lines': [2, 'any', {startLines: 1}],
    'jsdoc/require-param': 'off',
    'jsdoc/require-param-description': 'off',
    'jsdoc/require-param-type': 'off',
    'jsdoc/require-returns-description': 'off',
    'linebreak-style': ['error', 'unix'],
    'max-len': ['error', 140],
    'no-console': ['error', {allow: ['warn', 'error']}],
    'no-debugger': 'error',
    'no-empty-function': 'error',
    'no-eq-null': 'error',
    'no-eval': 'error',
    'no-implied-eval': 'error',
    'no-invalid-this': 'error',
    'no-irregular-whitespace': ['error'],
    'no-lone-blocks': 'error',
    'no-lonely-if': 'error',
    'no-loop-func': 'error',
    // esbuild lowers syntax to tools/esbuild/common.js's targets but adds no
    // polyfills, so a built-in newer than those targets throws on the browsers
    // they name (SHARE-1XY: `Object.hasOwn is not a function` from
    // part21Formats.js). Use Object.prototype.hasOwnProperty.call instead.
    'no-restricted-properties': ['error', {
      object: 'Object',
      property: 'hasOwn',
      message: 'Not polyfilled for the build targets (SHARE-1XY); use Object.prototype.hasOwnProperty.call.',
    }],
    'no-mixed-operators': 'error',
    'no-magic-numbers': ['error', {
      ignore: [-10, -9, -8, -7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      ignoreArrayIndexes: true,
      ignoreDefaultValues: true,
    }],
    'no-multi-assign': ['error', {ignoreNonDeclaration: true}],
    'no-multiple-empty-lines': ['error', {max: 2, maxEOF: 1}],
    'no-return-assign': 'error',
    'no-shadow': 'error',
    'no-trailing-spaces': ['error'],
    'no-undef-init': 'error',
    'no-unneeded-ternary': 'error',
    'no-unused-expressions': 'error',
    'no-unused-vars': 'error',
    'no-useless-call': 'error',
    'no-useless-computed-key': 'error',
    'no-useless-concat': 'error',
    'no-useless-constructor': 'error',
    'no-useless-return': 'error',
    'prefer-const': 'error',
    'prefer-rest-params': 'off',
    'prefer-template': 'error',
    'quote-props': ['error', 'consistent-as-needed'],
    'react/jsx-closing-bracket-location': 'error',
    'react/jsx-closing-tag-location': 'error',
    'react/jsx-equals-spacing': [2, 'never'],
    'react/jsx-tag-spacing': ['error', {beforeSelfClosing: 'never'}],
    'react/prop-types': 'off',
    'react/self-closing-comp': 'error',
    // 'react-compiler/react-compiler': 'error',
    'require-await': 'error',
    'semi': ['error', 'never'],
    'space-infix-ops': ['error'],
    'valid-jsdoc': 'error',
    'yoda': 'error',
  },
  settings: {
    'react': {version: 'detect'},
    'import/resolver': {
      node: {extensions: ['.js', '.jsx', '.ts', '.tsx']},
      typescript: {}, // so eslint-plugin-import resolves TS paths/aliases
    },
    'jsdoc': {
      tagNamePreference: {
        returns: 'return',
      },
    },
  },
  reportUnusedDisableDirectives: true,
}
