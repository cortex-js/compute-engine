# Issues

One file per open issue, `CE-<n>.md`. The process, the fields and the priority
table are in `docs/ISSUE_TRACKING.md`. `node scripts/issues.mjs` lints the
files, prints the lists and creates a new file (`new`). Each machine takes its
`CE-<n>` numbers, shared with `ROADMAP.md`, from a sequence of its own;
`NEXT-<machine>.md` holds its next number, and `new` takes it and increases it.
