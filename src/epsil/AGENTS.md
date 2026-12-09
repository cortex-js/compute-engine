# Epsil: where to read

Pointers only. The rules are in the root `AGENTS.md`.

- Lowering and runtime invariants: `docs/EPSIL-LANGUAGE-MODEL.md`. Imports and
  bindings: `docs/SCOPING-MODEL.md` ("Import views"). Effects:
  `docs/EFFECTS-MODEL.md`.
- Open Epsil work: `docs/epsil/ROADMAP.md`; the maintainer index is
  `docs/epsil/README.md`.
- `src/epsil/docs/` is the public language documentation. The cortexjs.io site
  copies it, so edit a page here, never in `~/dev/cortexjs.io/docs/epsil/`. Run
  each example a page shows against the current source before you write its
  result.
- Diagnostic and decline messages follow `CODING-STYLEGUIDE.md`, "Messages for
  the user". `vscode-epsil/test/lsp.test.mjs` and
  `test/consumer/epsil-cli-smoke.mjs` compare message text.
- Tests: `test/epsil/`. The editor features (`completion.ts`, `hover.ts`,
  `signature-help.ts`) also reach users through `vscode-epsil/`.
