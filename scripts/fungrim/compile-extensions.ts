// Run with npx tsx scripts/fungrim/compile-extensions.ts. These optional
// rules have a fixed direction. A binder disappears, or a proved inequality
// becomes True. Neither kind goes through the cost-based equation orienter.
import { readFileSync, writeFileSync } from 'node:fs';
import { compileGuards, wildcardize } from './compile-rules.js';
import type { Entry } from './load.js';
import type { CompiledFungrimRule } from '../../src/compute-engine/fungrim/types.js';

const selection = {
  fibonacci: ['1eb5e7', '3bb7e4', '5eb446', '82373a', 'ac4d13', 'fdfdcc'],
  stirling_numbers: ['255576'],
  sine: ['906569', '4039ec', 'c47a86'],
  sinc: ['122e3d', 'd6c29e', '20f069'],
  log: ['4986ed'],
  digamma_function: ['24d810'],
  factorials: ['fa3b53'],
};

function compile(entry: Entry): CompiledFungrimRule {
  const { id, variables, assumptions, formula, heads, topics } = entry;
  const guards = compileGuards(assumptions, variables);
  if ('error' in guards) throw Error(id + ': ' + guards.error);
  const common = {
    id: 'fungrim:' + id,
    purpose: 'simplify',
    target: 'simplify',
    guards: guards.guards,
    heads,
    topics,
  } as const;
  if (!Array.isArray(formula)) throw Error(id);
  if (entry.class === 'inequality')
    return {
      ...common,
      class: 'inequality',
      match: wildcardize(formula, variables),
      replace: 'True',
    };

  const [op, lhs, rhs] = formula;
  if (entry.class !== 'representation' || op !== 'Equal') throw Error(id);
  // The selected identities have one binder, no nested scopes and no
  // occurrence of the bound variable on the right.
  const index = lhs[0] === 'Limit' ? lhs[1][2] : lhs[2][1];
  if (typeof index !== 'string' || variables.includes(index))
    throw Error(id);
  const rename = (x: unknown): unknown =>
    Array.isArray(x) ? x.map(rename) : x === index ? '_index' : x;
  if (JSON.stringify(rename(rhs)) !== JSON.stringify(rhs)) throw Error(id);
  return {
    ...common,
    class: 'representation',
    match: wildcardize(rename(lhs), variables),
    replace: wildcardize(rhs, variables),
  };
}

export function compileExtensions(): CompiledFungrimRule[] {
  return Object.entries(selection).flatMap(([topic, ids]) => {
    const { entries }: { entries: Entry[] } = JSON.parse(
      readFileSync('data/fungrim/corpus/' + topic + '.json', 'utf8')
    );
    return ids.map((id) => {
      const entry = entries.find((e) => e.id === id);
      if (!entry) throw Error(id);
      return compile(entry);
    });
  });
}

if (process.argv[1]?.endsWith('/compile-extensions.ts'))
  writeFileSync(
    'src/compute-engine/fungrim/extensions.json',
    JSON.stringify(compileExtensions(), null, 2) + '\n'
  );
