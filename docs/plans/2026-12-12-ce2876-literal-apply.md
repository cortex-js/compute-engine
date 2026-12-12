# CE-2876 — Union parameters in literal Apply

Use the same rule for an immediately applied function literal and a named
function on JavaScript (option C, approved 2026-12-12). Extend the literal
case of [R4](../COMPILATION-MODEL.md#L1568) using CE-2544's proof for a
declared union. Naming the function should have no effect on that proof.

At each call, check the argument against the original declaration before
specializing the body. Use the proven shape for operations and type tests
in the body. Preserve the interpreter's binding and broadcasting rules.
Decline if the proof fails or the shape remains unresolved. Leave host
input rules, inferred annotations, GLSL, interval-js and bigint unchanged.

## Verification

- Compare named and literal calls with the interpreter for both numeric
  unions in the Tycho reproduction, with constant folding off.
- Check a list argument at `real | list<real>` with a body that takes its
  length. The list must bind whole. Check explicit broadcasting separately.
- Keep declines for an input of type `real | list<real>` and an argument
  whose shape is known but whose type does not prove the union.
- Update R4 with the implementation. Verify the Tycho instrument and
  measure the original animation separately against its 50 ms deadline.
