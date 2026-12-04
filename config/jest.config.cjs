module.exports = {
  rootDir: require('node:path').resolve(__dirname, '..'),
  prettierPath: require.resolve('prettier-2'),
  verbose: false,
  preset: 'ts-jest',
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
  // The limit applies to a run of the whole suite only (`CI`, or
  // `CE_FULL_SUITE`, see `testTimeout` below): with a limit, Jest never runs
  // a test file in its own process, so a run of one file would start a
  // worker and a `debugger` statement would not stop without `-i`.
  workerIdleMemoryLimit:
    process.env.CI || process.env.CE_FULL_SUITE ? '1500MB' : undefined,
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
  // No `/` comes before a glob character (`?`, `+`, `(`, `{`): on Windows,
  // Jest writes a pattern that holds `<rootDir>` with `\` separators, and a
  // `\` before such a character stays as an escape, so the usual
  // `**/?(*.)+(spec|test)` matches no file there.
  testMatch: [
    '<rootDir>/test/**/__tests__/**/*.?([mc])[jt]s?(x)',
    '<rootDir>/test/**/*.+(spec|test).?([mc])[jt]s?(x)',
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
  transform: {
    '^.+\\.(ts|js)$': [
      'ts-jest',
      {
        useESM: true,
        tsconfig: {
          allowJs: true,
          // TS 6: 'system' module is deprecated; tests run as ESM.
          module: 'esnext',
          // TS 6 dropped @types auto-discovery; the base tsconfig restricts
          // `types` to ["node"], so re-add jest for the test program.
          types: ['node', 'jest'],
        },
      },
    ],
  },
};
