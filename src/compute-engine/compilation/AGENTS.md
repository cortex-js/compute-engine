# Compilation: where to read

Pointers only. The rules on compiled code (caveats, shapes settled at compile
time, run-time checks, declines) are in the root `AGENTS.md` and apply here in
full.

- Contract: `docs/COMPILATION-MODEL.md`. Start with "Caveats of compiled code"
  and its "Known limitations" list, "Shapes are settled at compile time" and
  "Fail closed"; then the section for the construct you touch (compile modes,
  user functions, records, collections, GPU `At`).
- Broadcast lengths: `docs/BROADCAST-MODEL.md`. Random draws across targets:
  `docs/RANDOMNESS-MODEL.md`. Overview: `ARCHITECTURE.md`, "Compilation".
- The pipeline is in `ir/`; the target adapters are `ir/adapter*.ts`. What each
  target can do in each mode is `ir/capabilities.ts`.
- Tests start in `test/compute-engine/compilation/`. Other suites check emitted
  code too: after a change to emitted code, search `test/` for the text that
  changed, or run the full suite (`BUILD.md`).
