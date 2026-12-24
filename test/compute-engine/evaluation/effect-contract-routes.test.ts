import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

/**
 * The effect contract of a function (`docs/EFFECTS-MODEL.md`,
 * "Definition-annotation check", "Dependency order", "Scope is opt-in") on
 * every route that defines a function. All the routes read one rule,
 * `checkEffectContract()` (`boxed-expression/effects-inference.ts`), so the
 * rows of a table that state the same contract must agree.
 *
 * Each row is a contract, and each character of a row is the outcome for one
 * body, in the order of `BODIES`:
 *
 * - `x`: refused
 * - `.`: accepted (for a route whose definition is not read back)
 * - `-`: accepted, the signature states no effects
 * - `p`, `r`, `s`, `a`: accepted, the effects of the signature are `pure`,
 *   `random`, `scope`, `any`
 */

/** `w` is a variable outside the function, and `gLater` has no definition. */
const BODIES: [name: string, mathjson: unknown, epsil: string][] = [
  ['pure', ['Add', 'n', 1], 'n + 1'],
  ['random', ['Random', ['Range', 1, 'n']], 'random(1..n)'],
  ['unresolved', ['gLater', 'n'], 'gLater(n)'],
  [
    'unresolved and random',
    ['Add', ['gLater', 'n'], ['Random', ['Range', 1, 'n']]],
    'gLater(n) + random(1..n)',
  ],
  [
    'recursive',
    ['If', ['Less', 'n', 1], 0, ['f', ['Add', 'n', -1]]],
    '0 if n < 1 else f(n - 1)',
  ],
  [
    'recursive and random',
    [
      'If',
      ['Less', 'n', 1],
      ['Random', ['Range', 1, 3]],
      ['f', ['Add', 'n', -1]],
    ],
    'random(1..3) if n < 1 else f(n - 1)',
  ],
  ['write', ['Block', ['Assign', 'w', 'n'], 'n'], 'do { w = n; n }'],
  [
    'unresolved and write',
    ['Block', ['Assign', 'w', 'n'], ['gLater', 'n']],
    'do { w = n; gLater(n) }',
  ],
];

const CONTRACTS = ['none', 'bare', 'pure', 'random', 'scope'] as const;
type Contract = (typeof CONTRACTS)[number];

const signature = (c: Contract) =>
  c === 'bare' ? '(integer) -> integer' : `(integer) ${c} -> integer`;
const declaredType = (c: Contract) =>
  c === 'none' ? 'function' : signature(c);
/** A literal that states nothing. */
const plain = (body: unknown) => ['Function', body, 'n'];
/** A literal that states the contract itself. */
const stating = (body: unknown, c: Contract) =>
  c === 'none' ? plain(body) : plain(['Typed', body, { str: signature(c) }]);

type Route = (ce: any, body: unknown, contract: Contract) => unknown;

const API_ROUTES: Record<string, Route> = {
  'ce.assign, literal': (ce, b, c) => ce.assign('f', ce.box(stating(b, c))),
  'ce.declare then ce.assign': (ce, b, c) => {
    ce.declare('f', declaredType(c));
    return ce.assign('f', ce.box(plain(b)));
  },
  'ce.declare, type and value': (ce, b, c) =>
    ce.declare('f', { type: declaredType(c), value: ce.box(plain(b)) }),
  'ce.declare, value only': (ce, b, c) =>
    ce.declare('f', { value: ce.box(stating(b, c)) }),
  'ce.declare, evaluate and signature': (ce, b, c) =>
    ce.declare('f', {
      ...(c === 'none' ? {} : { signature: signature(c) }),
      evaluate: ce.box(plain(b)),
    }),
  'ce.declare, evaluate only': (ce, b, c) =>
    ce.declare('f', { evaluate: ce.box(stating(b, c)) }),
  'Declare, type and value': (ce, b, c) =>
    ce.box(['Declare', 'f', { str: declaredType(c) }, plain(b)]).evaluate(),
  'Declare, unknown': (ce, b, c) =>
    ce.box(['Declare', 'f', { str: 'unknown' }, stating(b, c)]).evaluate(),
  'Declare, function': (ce, b, c) =>
    ce.box(['Declare', 'f', { str: 'function' }, stating(b, c)]).evaluate(),
  'Assign': (ce, b, c) => ce.box(['Assign', 'f', stating(b, c)]).evaluate(),
  'DefineFunction': (ce, b, c) =>
    ce.box(['DefineFunction', 'f', stating(b, c)]).evaluate(),
  'DefineFunction, second clause': (ce, b, c) => {
    const str = { str: 'string' };
    ce.box([
      'DefineFunction',
      'f',
      [
        'Function',
        ['Typed', 'x', { str: '(string) -> string' }],
        ['Typed', 'x', str],
      ],
    ]).evaluate();
    const body = c === 'none' ? b : ['Typed', b, { str: signature(c) }];
    return ce
      .box([
        'DefineFunction',
        'f',
        ['Function', body, ['Typed', 'n', { str: 'integer' }]],
      ])
      .evaluate();
  },
  'DefineFunction, local': (ce, b, c) =>
    ce.box(['Block', ['DefineFunction', 'f', stating(b, c)], 7]).evaluate(),
};

const specifier = (c: Contract) =>
  c === 'none' || c === 'bare' ? '' : `${c} `;

const EPSIL_ROUTES: Record<string, (body: string, c: Contract) => string> = {
  'function': (b, c) =>
    `function f(n: integer) ${specifier(c)}-> integer { ${b} }`,
  'let': (b, c) =>
    c === 'none'
      ? `let f = (n) => ${b}`
      : `let f: (integer) ${specifier(c)}-> integer = (n) => ${b}`,
  'local function': (b, c) =>
    `function h(k: integer) scope { function f(n: integer) ${specifier(c)}-> integer { ${b} }; 7 }\nh(1)`,
  'member of an implementation': (b, c) =>
    `protocol P { function f(self: Self, n: integer) -> integer }\ntype string is P { function f(self, n: integer) ${specifier(c)}-> integer { ${b} } }`,
};

/** `x` when `message` is the refusal of an effect contract. Any other error
 * is a mistake in this test. */
function refusal(message: string): string {
  if (/effects|scope/.test(message)) return 'x';
  throw new Error(`Not an effect refusal: ${message}`);
}

function engine(): any {
  const ce: any = new ComputeEngine();
  ce.declare('w', { type: 'integer', value: 0 });
  return ce;
}

function apiOutcome(route: string, body: unknown, c: Contract): string {
  const ce = engine();
  try {
    const result: any = API_ROUTES[route](ce, body, c);
    const json =
      result !== undefined && result !== ce ? JSON.stringify(result.json) : '';
    if (json?.includes('Error')) return refusal(json);
  } catch (e) {
    return refusal((e as Error).message);
  }
  const def = ce.lookupDefinition('f');
  if (def === undefined) return '.';
  const type = String(def.value?.type ?? def.operator?.signature);
  const effects = /\) (pure|random|scope|any) ->/.exec(type)?.[1];
  return effects?.[0] ?? '-';
}

function epsilOutcome(route: string, body: string, c: Contract): string {
  const { diagnostics } = executeEpsil(
    new ComputeEngine(),
    `let w: integer = 0\n${EPSIL_ROUTES[route](body, c)}\n"done"`
  );
  const error = diagnostics.find((d) => d.severity === 'error');
  return error === undefined ? '.' : refusal(error.message);
}

const table = (outcome: (i: number, c: Contract) => string): string =>
  CONTRACTS.map(
    (c) => `${c.padEnd(6)} ${BODIES.map((_, i) => outcome(i, c)).join('')}`
  ).join('\n');

const rows = (...lines: string[]) => lines.join('\n');

const EXPECTED: Record<string, string> = {
  'ce.assign, literal': rows(
    'none   -raa-rxx',
    'bare   -raa-rxx',
    'pure   pxpxpxxx',
    'random rrrrrrxx',
    'scope  sxsxsxss'
  ),
  'ce.declare then ce.assign': rows(
    'none   ------xx',
    'bare   ------xx',
    'pure   pxpxpxxx',
    'random rrrrrrxx',
    'scope  sxsxsxss'
  ),
  'ce.declare, type and value': rows(
    'none   ------xx',
    'bare   ------xx',
    'pure   pxpxpxxx',
    'random rrrrrrxx',
    'scope  sxsxsxss'
  ),
  'ce.declare, value only': rows(
    'none   -raa-rxx',
    'bare   -raa-rxx',
    'pure   pxpxpxxx',
    'random rrrrrrxx',
    'scope  sxsxsxss'
  ),
  'ce.declare, evaluate and signature': rows(
    'none   -raa-rxx',
    'bare   -raa-rxx',
    'pure   pxpxpxxx',
    'random rrrrrrxx',
    'scope  sxsxsxss'
  ),
  'ce.declare, evaluate only': rows(
    'none   -raa-rxx',
    'bare   -raa-rxx',
    'pure   pxpxpxxx',
    'random rrrrrrxx',
    'scope  sxsxsxss'
  ),
  'Declare, type and value': rows(
    'none   ------xx',
    'bare   ------xx',
    'pure   pxpxpxxx',
    'random rrrrrrxx',
    'scope  sxsxsxss'
  ),
  'Declare, unknown': rows(
    'none   -raaaaxx',
    'bare   -raaaaxx',
    'pure   pxpxpxxx',
    'random rrrrrrxx',
    'scope  sxsxsxss'
  ),
  'Declare, function': rows(
    'none   ------xx',
    'bare   ------xx',
    'pure   -x-x-xxx',
    'random ------xx',
    'scope  -x-x-x--'
  ),
  'Assign': rows(
    'none   -raa-rxx',
    'bare   -raa-rxx',
    'pure   pxpxpxxx',
    'random rrrrrrxx',
    'scope  sxsxsxss'
  ),
  'DefineFunction': rows(
    'none   -raa-rxx',
    'bare   -raa-rxx',
    'pure   pxpxpxxx',
    'random rrrrrrxx',
    'scope  sxsxsxss'
  ),
  'DefineFunction, second clause': rows(
    'none   -raa-rxx',
    'bare   -raa-rxx',
    'pure   -x-x-xxx',
    'random rrrrrrxx',
    'scope  sxsxsxss'
  ),
  'DefineFunction, local': rows(
    'none   ........',
    'bare   ........',
    'pure   .x.x.xxx',
    'random ......xx',
    'scope  .x.x.x..'
  ),
  'Epsil function': rows(
    'none   ......xx',
    'bare   ......xx',
    'pure   .x.x.xxx',
    'random ......xx',
    'scope  .x.x.x..'
  ),
  'Epsil let': rows(
    'none   ........',
    'bare   ........',
    'pure   .x.x.xxx',
    'random ......xx',
    'scope  .x.x.x..'
  ),
  'Epsil local function': rows(
    'none   ........',
    'bare   ........',
    'pure   .x.x.xxx',
    'random ......xx',
    'scope  .x.x.x..'
  ),
  'Epsil member of an implementation': rows(
    'none   ........',
    'bare   ........',
    'pure   .x.x.xxx',
    'random ......xx',
    'scope  .x.x.x..'
  ),
};

describe('effect contract of a function, on every route', () => {
  test.each(Object.keys(API_ROUTES))('%s', (route) => {
    expect(table((i, c) => apiOutcome(route, BODIES[i][1], c))).toEqual(
      EXPECTED[route]
    );
  });
  test.each(Object.keys(EPSIL_ROUTES))('Epsil: %s', (route) => {
    expect(table((i, c) => epsilOutcome(route, BODIES[i][2], c))).toEqual(
      EXPECTED[`Epsil ${route}`]
    );
  });
});
