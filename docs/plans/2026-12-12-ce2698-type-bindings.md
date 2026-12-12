# CE-2698 — Bind names in reflected type values

When `type(v)` observes a nominal type, retain the declaration while
producing canonical text. Use a visible alias when available. Where a
spelling would resolve to another declaration or none, carry its binding
on the type value. Disambiguate repeated names within one compound type
before building the table. Keep registry keys out of displayed text.

Use these bindings when interpreting the type value, including membership
and semantic equality. Preserve the existing text comparison and hash for
`Same` and the current scope rules for explicitly parsed type text.
Keep bindings through copying and substitution. Check serialization
separately. Plain text alone cannot recover a private declaration in a
different scope.

Keep [module visibility](2026-12-10-ce2178-2-epsil-module-types.md#L89)
unchanged. Resolving a name inside a type value adds no name to the
caller's scope or to the module's exports.

## Verification

- Run the issue example. Check that the reflected types match the private
  square and the aliased point and that the protocol test stays true.
- Check that the caller cannot import or construct the private square.
- Use two modules declaring distinct types named `Point`. Compare their
  reflected types across scopes and inside one tuple. Check that each
  matches its own declaration even when the caller declares another `Point`.
- Check copies, substitutions, and serialization for loss of bindings or
  accidental rebinding. Keep ordinary type text and hashes stable.
