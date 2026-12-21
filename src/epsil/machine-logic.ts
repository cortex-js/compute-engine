import {
  Proposition,
  hasTruthTableRow,
  truthTableBits,
} from '../compute-engine/symbolic/logic-utils.js';
import {
  findMinimalCover,
  quineMcCluskey,
} from '../compute-engine/library/logic-analysis.js';

type Truth = Proposition | boolean;
function formula(x: unknown): Truth {
  if (typeof x === 'boolean' || x instanceof Proposition) return x;
  throw new TypeError('Expected a proposition.');
}

function connective(op: string, terms: Truth[]): Truth {
  if (op === 'And' || op === 'Or') {
    const unit = op === 'And';
    if (terms.includes(!unit)) return !unit;
    const args = terms.flatMap((t) =>
      typeof t === 'boolean' ? [] : t.operator === op ? t.ops : [t]
    );
    if (!args.length) return unit;
    if (args.length === 1) return args[0];
    return new Proposition(op, args);
  }
  const result = new Proposition(op, terms);
  if (terms.every((t) => typeof t === 'boolean'))
    return hasTruthTableRow(result, [], true) ?? invalid();
  return result;
}

function invalid(): never {
  throw new TypeError('Unsupported propositional formula.');
}

function variables(x: Truth, limit: number) {
  const names = new Set<string>();
  function collect(t: Truth) {
    if (typeof t === 'boolean') return;
    if (t.name) names.add(t.name);
    else t.ops.forEach(collect);
  }
  collect(formula(x));
  if (names.size > limit) invalid();
  return [...names].sort();
}

function atom(name: string) {
  if (!name) invalid();
  return new Proposition('Symbol', [], name);
}

// Both forms use the same bit columns and cover selection as the library.
// For clauses, cover the false rows and negate each selected literal.
function cover(x: Truth, dnf: boolean, minimal: boolean) {
  const names = variables(x, 12);
  const bits = truthTableBits(x, names) ?? invalid();
  const rows: number[] = [];
  for (let i = 0; i < 2 ** names.length; i++)
    if (Boolean(bits[i >>> 5] & (1 << (i & 31))) === dnf) rows.push(i);
  const primes = quineMcCluskey(rows, names.length, undefined);
  const terms = minimal ? findMinimalCover(primes, rows) : primes;
  const result = terms.map(({ ones, dontCares }) => {
    const literals: Truth[] = [];
    for (const [i, name] of names.entries()) {
      const mask = 1 << (names.length - 1 - i);
      if (!(mask & dontCares))
        literals.push(
          Boolean(ones & mask) === dnf
            ? atom(name)
            : new Proposition('Not', [atom(name)])
        );
    }
    return connective(dnf ? 'And' : 'Or', literals);
  });
  return minimal ? connective(dnf ? 'Or' : 'And', result) : result;
}

// Direct distribution preserves the written terms (unlike a minimum cover).
function normal(x: Truth, outer: 'And' | 'Or'): Truth {
  const inner = outer === 'And' ? 'Or' : 'And';
  if (
    typeof x === 'boolean' ||
    x.name ||
    (x.operator === 'Not' && x.ops[0] instanceof Proposition && x.ops[0].name)
  )
    return x;
  if (x.operator === 'Implies')
    return normal(
      connective('Or', [connective('Not', [x.ops[0]]), x.ops[1]]),
      outer
    );
  if (x.operator === outer)
    return connective(
      outer,
      x.ops.map((t) => normal(t, outer))
    );
  if (x.operator !== inner) return invalid();
  let terms: Truth[][] = [[]];
  for (const arg of x.ops) {
    const t = normal(arg, outer);
    const items =
      t instanceof Proposition && t.operator === outer ? t.ops : [t];
    terms = terms.flatMap((row) => items.map((item) => [...row, item]));
  }
  return connective(
    outer,
    terms.map((row) => connective(inner, row))
  );
}

export const machineLogic = {
  Symbol: (name: string, ...parts: (string | number)[]) =>
    atom(name + parts.join('')),
  uniqueWitness(xs: unknown[], predicate: (x: unknown) => boolean) {
    let seen = false;
    for (const x of xs)
      if (predicate(x)) {
        if (seen) return false;
        seen = true;
      }
    return seen;
  },
  logical(and: boolean, ...terms: (() => unknown)[]) {
    const args: Truth[] = [];
    for (const term of terms) {
      const x = term();
      const value = x === undefined ? false : formula(x);
      if (value === !and) return value;
      args.push(value);
    }
    return connective(and ? 'And' : 'Or', args);
  },
  Implies: (a: Truth, b: Truth) =>
    connective('Implies', [formula(a), formula(b)]),
  Equivalent: (a: Truth, b: Truth) =>
    connective('Equivalent', [formula(a), formula(b)]),
  Xor: (...args: Truth[]) => connective('Xor', args.map(formula)),
  Nand: (...args: Truth[]) => connective('Nand', args.map(formula)),
  Nor: (...args: Truth[]) => connective('Nor', args.map(formula)),
  Boole: function boole(x: unknown): unknown {
    return Array.isArray(x)
      ? x.map(boole)
      : typeof x === 'boolean'
        ? Number(x)
        : invalid();
  },
  IsSatisfiable: (x: Truth) =>
    hasTruthTableRow(x, variables(x, 20), true) ?? invalid(),
  IsTautology: (x: Truth) =>
    !(hasTruthTableRow(x, variables(x, 20), false) ?? invalid()),
  TruthTable(x: Truth) {
    const names = variables(x, 10);
    const bits = truthTableBits(x, names) ?? invalid();
    return [
      [...names, 'Result'],
      ...Array.from({ length: 2 ** names.length }, (_, i) => [
        ...names.map((_, j) => Boolean(i & (1 << (names.length - 1 - j)))),
        Boolean(bits[i >>> 5] & (1 << (i & 31))),
      ]),
    ];
  },
  Tail: (x: Proposition) => (x instanceof Proposition ? x.ops : invalid()),
  PrimeImplicants: (x: Truth) => cover(x, true, false),
  PrimeImplicates: (x: Truth) => cover(x, false, false),
  MinimalDNF: (x: Truth) => cover(x, true, true),
  MinimalCNF: (x: Truth) => cover(x, false, true),
  ToCNF: (x: Truth) => normal(formula(x), 'And'),
  ToDNF: (x: Truth) => normal(formula(x), 'Or'),
};
