# VS Code extension: where to read

Pointers only. The rules are in the root `AGENTS.md`.

- Build, run and test: `DEVELOPMENT.md`. The extension bundles the engine from
  `../src`, so a change in `src/epsil/` reaches the editor on the next build.
- `README.md` is the Marketplace page, written for users: put no developer or
  agent notes there.
- Open work: `VSCODE_EPSIL_ROADMAP.md`.
- Tests: `npm test` here builds, then runs `test/dap.test.mjs` and
  `test/lsp.test.mjs`. The LSP test compares message text.
- The release packages `epsil.vsix` (`BUILD.md`, release step 8).
  `.vscodeignore` keeps this file and the developer notes out of the package.
