if (process.platform === 'win32') require('./windows-test-account.cjs');

module.exports = {
  rootDir: require('node:path').resolve(__dirname, '..'),
  prettierPath: require.resolve('prettier-2'),
  verbose: false,
  // The `node` environment, with a global object that is not a contextified
  // proxy: engine code reads globals such as `Math` in its inner loops, and
  // those reads were 5 to 10 times slower in the stock environment. See the
  // comment in the file.
  testEnvironment: '<rootDir>/config/jest-environment.cjs',
  // Twelve workers on the 18-core development machine (Apple M5 Max, 6 + 12
  // cores with no efficiency cores). Measured full-suite times, on a smaller
  // suite: 163 s with 6 workers, 88 s with 12, 84 s with 16, 89 s with 18;
  // the suite of 2026-11-13 takes 197–199 s with 12. More than 12 workers
  // gave almost nothing, because the slowest test files take 45–52 s alone
  // and 75–83 s under contention, and they set the minimum run time. Twelve
  // also leaves 6 cores for the other sessions that share the machine.
  // A continuous-integration runner has 4 cores: six workers there made
  // tests with a time limit run about eight times slower than alone and
  // fail. `CI` is set by GitHub Actions; `'100%'` is one worker per core.
  // A local run has at most one worker for each 5 GB of memory: a worker of
  // the full suite holds up to about 1.9 GB, and the other sessions of the
  // machine need the rest. That is 12 on the 64 GB machine and 6 on univac
  // (32 GB).
  maxWorkers: process.env.CI
    ? '100%'
    : Math.max(2, Math.min(12, Math.floor(require('os').totalmem() / 5e9))),
  // A worker is replaced, between two test files, when its heap holds more
  // than 1.5 GB. The heap of a worker grows with the files it has run (up to
  // 4 GB); without a limit the 12 workers held 30–32 GB, and with the memory
  // of the other sessions the 64 GB machine ran out: macOS compressed memory,
  // and a worker that read a compressed page stopped, up to 270 times the
  // time of the file alone, which failed tests with a time limit. Measured on
  // the full suite, two runs each: 292–332 s with 30–40 such stalls without
  // the limit, 197–199 s with none with it (about 40 worker replacements).
  // The limit applies to every run, however it is started (`npm test`,
  // `npx jest`, `npx jest --ci`): this file cannot tell how many test files
  // a run selects, and a run without the limit can exhaust the memory of the
  // machine. With a limit, Jest runs even one test file in a worker, so a
  // `debugger` statement stops only under `-i` (`--runInBand`), which runs
  // the files in the main process whatever this limit says.
  workerIdleMemoryLimit: '1500MB',
  // The time limit of an asynchronous test that does not name its own. Jest's
  // default is 5 s. The full suite takes 88 s on the development machine and
  // 1,700 to 2,600 s on a CI runner, so an asynchronous test that takes a
  // fraction of a second here, such as the first test of a file, which makes a
  // new engine, can pass 5 s there and fail with no defect. A local run of the
  // whole suite has the same limit: with every worker busy and other sessions
  // on the machine, such a test can wait longer than 5 s for a core.
  // `CE_FULL_SUITE` marks such a run: `scripts/test.sh` sets it for its
  // `test`, `coverage` and `snapshot` variants, whatever Jest arguments
  // follow. Every
  // other local run (`bash scripts/test.sh <name>`, `npx jest -- <path>`)
  // keeps the default, so that an asynchronous test that becomes slow still
  // fails during development. A test that names its own
  // limit keeps it, also when that limit is shorter than this one. A
  // synchronous test never fails on this limit: Jest cannot interrupt it, and
  // counts it as passed when it returns.
  testTimeout: process.env.CI || process.env.CE_FULL_SUITE ? 60_000 : 5_000,
  collectCoverageFrom: ['src/**/*.ts'],
  coverageReporters: ['lcov'],
  coverageDirectory: '<rootDir>/coverage',
  //   coverageThreshold: {
  //     global: {
  //       lines: 90,
  //       statements: 90,
  //     },
  //   },
  // Include untested source files in the coverage denominator.
  roots: ['<rootDir>/test', '<rootDir>/src'],
  // The patterns hold no `<rootDir>`; `roots` already limits the search to the
  // repository. On Windows, Jest resolves a pattern that holds `<rootDir>` as
  // a path, which writes every separator as `\`, and then turns each `\` back
  // into `/` except before `$()+.?^{}`; the glob reads such a `\` as an
  // escape. So a root such as `…\.claude\worktrees\wt-x` (a worktree) and a
  // `/` before a glob character (`**/?(*.)`) both match no file there.
  testMatch: [
    '**/test/**/__tests__/**/*.?([mc])[jt]s?(x)',
    '**/test/**/*.+(spec|test).?([mc])[jt]s?(x)',
  ],
  setupFilesAfterEnv: ['<rootDir>/test/jest-config.ts'],
  // The silent reporter prints only failure details — no per-test lines, but
  // also no final counts, so a full-suite run that fails can end with nothing
  // after the last failure block (and `jest | tail`/`| grep` pipes lose the
  // exit code too). The built-in `summary` reporter adds exactly one
  // unambiguous `Test Suites:/Tests:/Snapshots:` block at the end of every
  // run, pass or fail.
  reporters: ['jest-silent-reporter', 'summary'],
  // Source imports carry explicit `.js` extensions (nodenext-style) that
  // resolve to `.ts` files under bundler resolution. Strip the extension so
  // jest's resolver finds the TypeScript sources.
  moduleNameMapper: { '^(\\.{1,2}/.*)\\.js$': '$1' },
  // Babel removes the types and converts each module to CommonJS. It does not
  // check types (`npm run typecheck` does) and does not need the TypeScript
  // compiler. The options are given here, and no Babel configuration file is
  // read.
  // - `allowDeclareFields`: a class field with no initializer (`x: number;`)
  //   stays a field, as the TypeScript compiler emits it for the `es2022`
  //   target of `tsconfig.json`. Without it Babel 7 removes the field.
  // - The CommonJS conversion assigns each export to `exports`, so a test can
  //   replace an export of a module with `jest.spyOn(module, 'name')`.
  // - `import()` becomes a `require()` in a promise: Jest runs each file as
  //   CommonJS, where a real `import()` needs `--experimental-vm-modules`.
  // The preset and the plugins are resolved here: Babel would resolve a bare
  // name from the directory where Jest was started. The key of the transform
  // cache does not hold the version of a Babel package: after a change of
  // one, clear the cache with `jest --clearCache`.
  transform: {
    '^.+\\.(ts|js)$': [
      'babel-jest',
      {
        babelrc: false,
        configFile: false,
        presets: [
          [
            require.resolve('@babel/preset-typescript'),
            { allowDeclareFields: true },
          ],
        ],
        plugins: [
          require.resolve('@babel/plugin-transform-dynamic-import'),
          require.resolve('@babel/plugin-transform-modules-commonjs'),
        ],
      },
    ],
  },
};
