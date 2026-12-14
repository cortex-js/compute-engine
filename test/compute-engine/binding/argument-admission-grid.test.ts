import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';

/**
 * The admission of an argument at an annotated parameter of a function
 * literal, checked against two properties of the static type of a call.
 * The standard run covers every route and call form. The nightly run
 * checks every combination of route and form.
 *
 * (a) a call typed `error` evaluates to an error: compiled code declines on
 *     that type, and the static check reports it;
 * (b) a call that evaluates to a value (not an error, not held) has a type
 *     that the value matches.
 *
 * For an argument that is a symbol with no value, the call boxed before the
 * symbol is assigned evaluates, after the assignment, to the value of the
 * same call boxed after it.
 *
 * The cells are computed, not pinned: a new special admission of the value
 * route that a static check does not copy fails here.
 */

type Json = unknown;

const PARAMS: (string | undefined)[] = [
  'real',
  'integer',
  'number',
  'string',
  'boolean',
  'tuple<real, real>',
  'list<real>',
  'real | list<real>',
  'U',
  'any',
  'value',
  'broadcastable<real>',
  undefined,
];

const VALUES: [string, Json][] = [
  ['3', 3],
  ['2.5', 2.5],
  ['NaN', 'NaN'],
  ['(1, 2)', ['Tuple', 1, 2]],
  ['(NaN, NaN)', ['Tuple', 'NaN', 'NaN']],
  ['(1, 2, 3)', ['Tuple', 1, 2, 3]],
  ['[1, 2]', ['List', 1, 2]],
  ['[]', ['List']],
  ['"ab"', "'ab'"],
  ['True', 'True'],
  ['Missing', 'Missing'],
  ['Nothing', 'Nothing'],
];

/** A symbol with no value, its declared type, and values of that type to
 * assign after the call is boxed. */
const SYMBOLS: [string | undefined, Json[]][] = [
  // Each undeclared symbol gets its own first assignment.
  [undefined, [3]],
  [undefined, [['List', 1, 2]]],
  [undefined, ["'ab'"]],
  ['real', [2.5]],
  ['string', ["'ab'"]],
  ['real | list<real>', [2.5, ['List', 1, 2]]],
  ['U', [2.5, ['List', 1, 2]]],
  ['list<real>', [['List', 1, 2]]],
];

/** The forms of a call: the full call of a one-parameter literal; the
 * argument at the second parameter beside a mapped `broadcastable<real>`
 * first parameter given `[1, 2]`; the partial call (the argument at the
 * first of two parameters); the call that completes that partial call. */
type Form = 'full' | 'beside a map' | 'partial' | 'completed';
const FORMS: Form[] = ['full', 'beside a map', 'partial', 'completed'];
type Route = 'direct' | 'Apply' | 'assigned' | 'declared value';
const ROUTES: Route[] = ['direct', 'Apply', 'assigned', 'declared value'];

const CALLS: [Form, Route][] =
  process.env.CE_NIGHTLY === '1'
    ? FORMS.flatMap((form) => ROUTES.map((route): [Form, Route] => [form, route]))
    : [
        ['full', 'direct'],
        ['full', 'Apply'],
        ['full', 'assigned'],
        ['full', 'declared value'],
        ['beside a map', 'assigned'],
        ['partial', 'Apply'],
        ['completed', 'declared value'],
      ];

/**
 * Current exceptions to the admission properties. Each pattern matches:
 * `param | form | route | argument | (property) detail`.
 */
const KNOWN: [RegExp, string][] = [
  [
    /\| \(b\) typed .*, value .*NaN.*: /,
    'NaN, or a NaN point, at a numeric or a point parameter is accepted, and the type of the call (the parameter type) has no nan member',
  ],
  [
    /\| \(b\) typed .*, value .*"Missing".*: /,
    'Missing at a numeric or a point parameter makes the call Missing, and the type of the call has no missing member',
  ],
  [
    /\| \(b\) typed list<nothing\^2>, value \["Nothing","Nothing"\]: list<nothing>$/,
    'the type of a list of Nothing has no dimension, so it does not match the dimensioned type of the call',
  ],
  [
    /^(real|number|real \| list<real>|U|broadcastable<real>) \| [^|]+ \| [^|]+ \| symbol: - := .* \| \(d\) /,
    'at a parameter that admits every real number, a symbol with no declared type is bound (ERROR-MODEL.md, "A symbolic argument whose type does not decide"), and a later value outside the parameter type is not checked in that result',
  ],
  [
    / \| beside a map \| [^|]+ \| symbol: - := .* \| \(d\) /,
    'beside a map, a symbol with no declared type is bound in each cell (ERROR-MODEL.md, "Not in this rule"), and a later value outside the parameter type is not checked in that result',
  ],
  [
    /^integer \| beside a map \| (assigned|declared value) \| symbol: real := 2\.5 \| \(d\) /,
    'beside a map, a name that holds the literal binds a symbol typed real at integer in each cell, and a later value is not checked in that result',
  ],
];

const isKnown = (failure: string) =>
  KNOWN.some(([pattern]) => pattern.test(failure));

const param = (p: string | undefined): Json =>
  p === undefined ? 'x' : ['Typed', 'x', `'${p}'`];

function literal(p: string | undefined, form: Form): Json {
  if (form === 'full') return ['Function', 'x', param(p)];
  if (form === 'beside a map')
    return ['Function', 'x', ['Typed', 'a', "'broadcastable<real>'"], param(p)];
  return ['Function', 'x', param(p), ['Typed', 'y', "'real'"]];
}

function args(form: Form, arg: Json): Json[] {
  return form === 'beside a map' ? [['List', 1, 2], arg] : [arg];
}

/** The call that completes the partial call `call` with the argument `2`,
 * for the form `completed`. */
const complete = (form: Form, call: Json): Json =>
  form === 'completed' ? [call, 2] : call;

let counter = 0;
/** The call of `lit` over `callArgs` on `route`, with a fresh name. */
function callOf(ce: ComputeEngine, route: Route, lit: Json, callArgs: Json[]) {
  if (route === 'direct') return [lit, ...callArgs];
  if (route === 'Apply') return ['Apply', lit, ...callArgs];
  const name = `f_${++counter}`;
  if (route === 'assigned') ce.assign(name, ce.box(lit as never));
  else ce.declare(name, { value: ce.box(lit as never) } as never);
  return [name, ...callArgs];
}

/** An error, or a value that holds one (a list with a failed cell). */
const isError = (x: Expression) => x.operator === 'Error' || !x.isValid;

/** True when the value is the call left as it is: a held call. */
function isHeld(v: Expression, call: Json): boolean {
  const head = Array.isArray(call) ? call[0] : undefined;
  return (
    v.operator === 'Apply' || (typeof head === 'string' && v.operator === head)
  );
}

/**
 * Check properties (a) and (b) of the call `json`, and return its value
 * (`undefined` when boxing or evaluating throws). Property (b) is checked
 * for a value with no unknown: the type of a symbol with no value is not a
 * type of its later value, and property (d) checks such a value.
 */
function checkCell(
  ce: ComputeEngine,
  json: Json,
  failures: string[],
  key: string
): Expression | undefined {
  let x: Expression;
  let v: Expression;
  try {
    x = ce.box(json as never);
    v = x.evaluate();
  } catch (e) {
    failures.push(`${key} | (t) throws: ${(e as Error).message.slice(0, 80)}`);
    return undefined;
  }
  const type = x.type.toString();
  if (type === 'error' && !isError(v))
    failures.push(`${key} | (a) typed error, value ${v.toString()}`);
  else if (
    !isError(v) &&
    !isHeld(v, json) &&
    v.unknowns.length === 0 &&
    !v.type.matches(x.type)
  )
    failures.push(
      `${key} | (b) typed ${type}, value ${v.toString()}: ${v.type.toString()}`
    );
  return v;
}

/** Two values that are the same, or two errors. */
const sameOutcome = (a: Expression, b: Expression) =>
  (isError(a) && isError(b)) || a.isSame(b);

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declareType('U', 'real | list<real>', { alias: true });
  return ce;
}

describe('THE ADMISSION OF AN ARGUMENT AT AN ANNOTATED PARAMETER', () => {
  for (const p of PARAMS)
    test(`parameter ${p ?? '(no annotation)'}`, () => {
      const ce = engine();
      const failures: string[] = [];
      for (const [form, route] of CALLS) {
        const lit = literal(p, form);
        for (const [label, arg] of VALUES) {
          const key = `${p ?? '-'} | ${form} | ${route} | ${label}`;
          checkCell(
            ce,
            complete(form, callOf(ce, route, lit, args(form, arg))),
            failures,
            key
          );
        }
        for (const [stype, assigned] of SYMBOLS) {
          const s = `s_${++counter}`;
          if (stype !== undefined) ce.declare(s, stype);
          const key = `${p ?? '-'} | ${form} | ${route} | symbol: ${stype ?? '-'}`;
          const json = complete(form, callOf(ce, route, lit, args(form, s)));
          // (c) the call boxed before the assignment, and (d) the value
          // that the call gave before the assignment, evaluated after it,
          // give what the call boxed after the assignment gives.
          const before = ce.box(json as never);
          const early = checkCell(ce, json, failures, key);
          if (early === undefined) continue;
          for (const value of assigned) {
            ce.assign(s, ce.box(value as never));
            const tag = `${key} := ${JSON.stringify(value)}`;
            try {
              const fresh = ce.box(json as never).evaluate();
              const later = before.evaluate();
              if (!sameOutcome(later, fresh))
                failures.push(
                  `${tag} | (c) boxed before ${later.toString()}, boxed after ${fresh.toString()}`
                );
              // A residual function reads the symbol when it is called:
              // compare the two functions at one point.
              const at = (f: Expression) =>
                f.operator === 'Function'
                  ? ce.box(['Apply', f, 2] as never).evaluate()
                  : f.evaluate();
              const settled = at(early);
              if (!sameOutcome(settled, at(fresh)))
                failures.push(
                  `${tag} | (d) the early value ${early.toString()} gives ${settled.toString()}, the call gives ${fresh.toString()}`
                );
            } catch (e) {
              failures.push(
                `${tag} | (t) throws: ${(e as Error).message.slice(0, 80)}`
              );
            }
          }
        }
      }
      const unknown = failures.filter((f) => !isKnown(f));
      expect(unknown).toEqual([]);
    });
});
