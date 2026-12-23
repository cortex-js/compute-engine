// Generate the reviewable catalog from a fresh Core and the standalone
// planner. Run with node --import tsx scripts/epsil-library.ts [--json|--selection].
import { basename } from 'node:path';
import { ComputeEngine } from '../src/epsil.js';
import { typeToString } from '../src/common/type/serialize.js';
import { isValidOperatorDef } from '../src/compute-engine/boxed-expression/utils.js';
import { getStandardLibrary } from '../src/compute-engine/library/library.js';
import {
  ENGINE_BOUND_SPELLINGS,
  ENGINE_INTERNAL_NAMES,
  GRAMMAR_CONSTRUCTS,
  LITERAL_CONSTRUCTORS,
  RELATION_NOTATIONS,
  epsilNameOf,
  lowercaseSpelling,
} from '../src/epsil/library-names.js';
import { OPERATORS } from '../src/epsil/operators.js';
import { HARD_RESERVED_WORDS } from '../src/epsil/reserved-words.js';
import { scalarArities } from '../src/epsil/machine-math.js';
import { planServices } from '../src/epsil/machine-services.js';
import { compileEpsil } from '../src/epsil/compile-program.js';

function sourceForm(name: string) {
  const spelling = epsilNameOf(name);
  if (spelling) return 'name:' + spelling;
  if (ENGINE_INTERNAL_NAMES.has(name) || name.startsWith('_')) return 'internal';
  const symbols = OPERATORS.filter((op) => op.name === name);
  if (symbols.length) return 'operator:' + symbols.map((op) => op.symbol).join(',');
  if (GRAMMAR_CONSTRUCTS.has(name)) return 'grammar';
  if (LITERAL_CONSTRUCTORS.has(name)) return 'literal';
  if (RELATION_NOTATIONS.has(name)) return 'relation';
  if (name.length === 1) return 'canonical:' + name;
  const word = lowercaseSpelling(name);
  if (word && HARD_RESERVED_WORDS.has(word)) return 'keyword:' + word;
  if (word && ENGINE_BOUND_SPELLINGS.has(word)) return 'engine-bound:' + word;
  throw new Error('Classify Epsil syntax for ' + name);
}

// Expectations for the coverage test only. Empty cases leave the operation
// untested here, even if other suites exercise it.
type Witness =
  | { kind: 'real'; source: string; inputs: number[] }
  | { kind: 'replay'; source: string; expected: unknown }
  | { kind: 'decline'; source: string; reference: string; message: string };

function examples(name: string): Witness[] {
  switch (name) {
    case 'Sort':
      return [
        { kind: 'replay', source: 'sort([10,2,2,-1])', expected: [-1, 2, 2, 10] },
        { kind: 'replay', source: 'sort([2.5,1.25])', expected: [1.25, 2.5] },
        { kind: 'replay', source: 'sort("cba")', expected: 'abc' },
        {
          kind: 'replay',
          source: 'sort(["pear","fig","apple"],s=>length(s))',
          expected: ['fig', 'pear', 'apple'],
        },
        {
          kind: 'decline',
          source: 'std::sort([2,1])',
          reference: '[1,2]',
          message: 'Unsupported program operation `Module`.',
        },
        {
          kind: 'decline',
          source: 'sort([3,x,1])',
          reference: 'Sort([3,x,1])',
          message: 'Unresolved machine binding `x`.',
        },
        {
          kind: 'decline',
          source: 'sort([x+1,x])',
          reference: '[x,x + 1]',
          message: 'Unresolved machine binding `x`.',
        },
        {
          kind: 'decline',
          source: 'sort(["pear","fig","apple"],length)',
          reference: '["fig","pear","apple"]',
          message: 'Unsupported machine signature for Length.',
        },
      ];
    case 'Length':
      return [{ kind: 'replay', source: 'length("👩‍🔬a")', expected: 2 }];
    case 'ToUpperCase':
      return [{ kind: 'replay', source: 'toUpperCase("straße")', expected: 'STRASSE' }];
    case 'And':
      return [
        { kind: 'replay', source: 'false and true', expected: false },
        {
          kind: 'decline',
          source: '[true,false] and [true,true]',
          reference: '[True,False]',
          message: 'Cannot select branches with a list condition.',
        },
      ];
    default:
      return [];
  }
}

export function libraryInventory() {
  const ce = new ComputeEngine({ precision: 'machine' });
  const definitions = getStandardLibrary('all').flatMap((library) => {
    const tables = library.definitions ?? [];
    return (Array.isArray(tables) ? tables : [tables]).flatMap((table) =>
      Object.entries(table).map(([name, entry]) => ({
        library: library.name,
        name,
        operator: isValidOperatorDef(entry),
      }))
    );
  });
  const names = definitions.filter((d) => d.operator).map((d) => d.name);
  // Query membership only. A bare head has no checked arguments and
  // cannot tell us which overloads pass or survive fusion.
  const candidates = planServices(names, {
    evaluation: new Map(),
    checked: new Map(),
    references: new Map(),
    derivatives: new Map(),
    standard: new Map(),
    key: (_, name) => name,
    integerExponent: () => false,
    callArity: () => 'dynamic',
  });
  const operators = [];
  const values = [];
  for (const { library, name, operator } of definitions) {
    const binding = ce.lookupDefinition(name);
    if (!operator) {
      if (!binding || !('value' in binding)) throw new Error('Expected value ' + name);
      values.push({ library, name });
      continue;
    }
    if (!binding || !('operator' in binding))
      throw new Error('Expected operator ' + name);
    const def = binding.operator;
    const signature = def.signature.type;
    const arms =
      typeof signature !== 'string' &&
      (signature.kind === 'intersection' || signature.kind === 'union')
        ? signature.types
        : [signature];
    const service = candidates.get(name);
    const form = sourceForm(name);
    const witnesses = examples(name);
    // Only generate calls for the unary scalar kernels. These fractions
    // lie within the domains of log, sqrt and inverse trig.
    if (
      service?.math &&
      form.startsWith('name:') &&
      scalarArities(service.name).includes(1)
    )
      witnesses.push({
        kind: 'real',
        source: form.slice(5) + '(offset)',
        inputs: [0.375, 0.75],
      });
    operators.push({
      library,
      name,
      form,
      witnesses,
      evaluation: def.operands ? 'roles' : def.lazy ? 'lazy' : 'eager',
      candidate: service?.math
        ? 'math'
        : service?.tensor
          ? 'tensor'
          : service ? 'service' : 'unlisted',
      signature: String(def.signature),
      arms: arms.map((arm) => typeToString(arm)),
    });
  }
  return { operators, values };
}

export function catalog(inventory: ReturnType<typeof libraryInventory>) {
  return [
    'library\tname\tform\tevaluation\tcandidate\tstandaloneCases\tsignature',
    ...inventory.operators.map((row) =>
      [
        row.library,
        row.name,
        row.form,
        row.evaluation,
        row.candidate,
        row.witnesses.map((w) => w.kind).join(',') || 'untested',
        row.signature,
      ].join('\t')
    ).sort(),
    ...inventory.values.map(({ library, name }) =>
      [library, name, 'value', '-', '-', '-', '-'].join('\t')
    ).sort(),
  ].join('\n') + '\n';
}

// Keep observed selections separate from the signature baseline. Each
// witness can involve other calls and more than one implementation.
export function selections(inventory: ReturnType<typeof libraryInventory>) {
  return inventory.operators.flatMap(({ name, witnesses }) =>
    witnesses.map(({ source, kind }) => {
      const result = compileEpsil(source, {
        structured: true,
        inspectSelection: true,
        inputs: kind === 'real' ? { offset: 'real' } : {},
      });
      return result.kind === 'compiled'
        ? {
            name,
            source,
            kind: result.kind,
            services: result.program.services,
            selection: result.program.selection,
          }
        : { name, source, ...result };
    })
  );
}

if (basename(process.argv[1] ?? '') === 'epsil-library.ts') {
  const inventory = libraryInventory();
  if (process.argv.includes('--selection'))
    process.stdout.write(JSON.stringify(selections(inventory), null, 2) + '\n');
  else if (process.argv.includes('--json'))
    process.stdout.write(JSON.stringify(inventory, null, 2) + '\n');
  else process.stdout.write(catalog(inventory));
}
