# CE-2870 — Reduce startup work inside executeEpsil

Keep the string API. Profile Tycho's v74 prelude on fresh engines and
remove repeated work within one load, starting with the most expensive
walks. For example, program sites and library name resolution both collect
bindings. Share a result only when the input tree, scope and binding rules
are identical. Where a pass repeatedly searches a source range, index it
once within the pass. Preserve the order and ranges of diagnostics.

Each call still parses in the receiving engine, checks in a temporary
scope and installs definitions in statement order. Keep host hooks,
calculation settings, deadlines, type identities and closures local to
that engine. No global cache, serialized program or new host API. A
prepared program would require tracking the parser's host dependencies
(including LaTeX callbacks), and would leave the first load in a worker
unchanged.

Compare the first evaluator after imports, medians of five fresh
evaluators, isolated prelude execution and the arithmetic control using
the Tycho instrument. Check arithmetic and circle output on every load.
Run targeted Epsil tests including name resolution, diagnostics and
engine isolation. Keep only optimizations with a measured benefit.
