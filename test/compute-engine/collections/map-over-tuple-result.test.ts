import { ComputeEngine } from '../../../src/compute-engine';

/**
 * `Map` over a TUPLE source yields an ordered `list` of the lambda's results —
 * value and type — matching `Reverse`/`Take`/`Drop`/`Filter`, which all demote
 * a tuple to a list (ruled 2026-09-14).
 *
 * Before the ruling, `Map` over a tuple was inconsistent three ways:
 *   - the type depended on whether the lambda's result type was derivable: an
 *     assigned-symbol lambda ECHOED the source type (`tuple<integer, …>`, and
 *     worse, the SOURCE's element types — a mapped predicate was typed
 *     `tuple<integer, …>` while holding booleans), while an inline lambda fell
 *     to the abstract `collection` top;
 *   - the materialized container depended on the type: an indexed (tuple) type
 *     rebuilt a `List`, a `collection` type rebuilt a `Set`;
 *   - the `Set` rebuild DEDUPLICATED, so `Map(x ↦ 0, (1, 2))` collapsed to one
 *     element — a wrong count, not just a wrong container.
 *
 * The type is the single driver of both the dedup and the rebuilt head, so
 * typing the result `list<R>` fixes the value too: an indexed type rebuilds a
 * `List` and does not deduplicate.
 */

describe('Map over a tuple yields an ordered list', () => {
  // A tuple is a value, not a collection: `Map` refuses it with
  // `incompatible-type`, and `ListFrom` is the explicit conversion
  // (`docs/plans/2026-11-29-tuple-as-value.md`, item 7). The tests below
  // keep the ruling above for the list that `ListFrom` gives.
  const REFUSED = /incompatible-type/;

  test('type is list<R> whether the lambda is inline or an assigned symbol', () => {
    // Inline lambda: the result element type is derivable.
    const ce1 = new ComputeEngine();
    const inline = ce1.function('Map', [
      ce1.parse('x \\mapsto x + 10'),
      ce1.function('Tuple', [1, 2, 3]),
    ]);
    expect(inline.isValid).toBe(false);
    const listed = ce1.function('Map', [
      ce1.parse('x \\mapsto x + 10'),
      ce1.function('ListFrom', [ce1.function('Tuple', [1, 2, 3])]),
    ]);
    expect(listed.evaluate().type.toString()).toBe('vector<integer^3>');

    // Assigned-symbol lambda: a bare-symbol callback with a known signature
    // types the elements from that signature's result type. `ce.assign`
    // infers `(unknown) -> number` for `x ↦ x + 10`, so the elements are
    // `number`, and the shape is an ordered `list`, never the tuple type.
    // The source type is copied only when the callback is unknown (user
    // decision 2026-09-27).
    const ce2 = new ComputeEngine();
    ce2.assign('g', ce2.parse('x \\mapsto x + 10'));
    expect(
      ce2.parse('\\mathrm{Map}(g, (1, 2, 3))').evaluate().toString()
    ).toMatch(REFUSED);
    expect(
      ce2
        .box(['Map', 'g', ['ListFrom', ['Tuple', 1, 2, 3]]])
        .evaluate()
        .type.toString()
    ).toBe('vector<3>');
  });

  test('value is an ordered list, whichever route builds it', () => {
    // Parse route (lazy, held operands).
    const ce1 = new ComputeEngine();
    ce1.assign('g', ce1.parse('x \\mapsto x + 10'));
    expect(ce1.parse('\\mathrm{Map}(g, (1, 2, 3))').evaluate().toString()).toMatch(
      REFUSED
    );

    // Pre-boxed route (`ce.function` with bound operands).
    const ce2 = new ComputeEngine();
    ce2.assign('g', ce2.parse('x \\mapsto x + 10'));
    expect(
      ce2
        .function('Map', [
          ce2.symbol('g'),
          ce2.function('ListFrom', [ce2.function('Tuple', [1, 2, 3])]),
        ])
        .evaluate()
        .toString()
    ).toBe('[11,12,13]');
  });

  test('the result keeps every element — no set deduplication', () => {
    const ce = new ComputeEngine();
    // A constant callback maps two distinct elements onto one value. A set
    // rebuild would collapse them to `Set(0)`; a list keeps both.
    const r = ce
      .function('Map', [
        ce.parse('x \\mapsto 0'),
        ce.function('ListFrom', [ce.function('Tuple', [1, 2])]),
      ])
      .evaluate();
    expect(r.toString()).toBe('[0,0]');
    expect(r.type.toString()).toBe('vector<2>');
  });

  test('a predicate over a tuple is refused', () => {
    const ce = new ComputeEngine();
    ce.assign('p', ce.parse('x \\mapsto x > 0'));
    const r = ce.parse('\\mathrm{Map}(p, (1, 2, 3))').evaluate();
    expect(r.toString()).toMatch(REFUSED);
  });

  test('a bare `tuple`-typed source is refused too, both lambda forms', () => {
    // The bare `tuple` spelling (`ce.declare('t', 'tuple')`) reaches the type
    // handler as the primitive string `'tuple'`, not a structured tuple type.
    // It gets the same refusal, or the result would depend on how the tuple
    // was declared.
    const ce1 = new ComputeEngine();
    ce1.declare('t', 'tuple');
    expect(
      ce1.box(['Map', ['Function', ['Add', 'x', 10], 'x'], 't']).isValid
    ).toBe(false);

    const ce2 = new ComputeEngine();
    ce2.declare('t', 'tuple');
    ce2.assign('g', ce2.parse('x \\mapsto x + 10'));
    expect(ce2.box(['Map', 'g', 't']).isValid).toBe(false);
  });

  test('a list source is unchanged — still a vector/list, both lambda forms', () => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.parse('x \\mapsto x + 10'));
    // A list source keeps its kind and dimensions (`vector` of 3). The
    // elements are typed from the callback's inferred signature
    // `(unknown) -> number`, so `vector<3>` (`vector<number^3>`), not the
    // source's `integer`: the source type is copied only when the callback
    // is unknown (user decision 2026-09-27).
    expect(
      ce
        .parse('\\mathrm{Map}(g, \\lbrack 1, 2, 3 \\rbrack)')
        .evaluate()
        .type.toString()
    ).toBe('vector<3>');
  });
});
