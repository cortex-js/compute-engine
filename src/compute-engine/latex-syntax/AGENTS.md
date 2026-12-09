# LaTeX syntax: where to read

Pointers only. The rules are in the root `AGENTS.md`.

- Pipeline, dictionary and lenient mode: `ARCHITECTURE.md`, "LaTeX syntax".
- Public behavior: the LaTeX syntax guide in
  `~/dev/cortexjs.io/docs/compute-engine/`. A change to parsing or serializing
  updates it, as the root `AGENTS.md` says for public behavior.
- Round-trip and parser corpus: `docs/mathnet/README.md`;
  `npm run check:roundtrip` runs the round-trip check.
- Tests: `test/compute-engine/latex-syntax/`, with snapshots in its
  `__snapshots__/`. Do not change a snapshot to hide a failure.
