// Generate the reviewable catalog from a fresh Core and the standalone
// planner. Run with node --import tsx scripts/epsil-library.ts [--json|--selection|--coverage].
import { basename } from 'node:path';
import { ComputeEngine, compileHostProgram, parseEpsil } from '../src/epsil.js';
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
import { BoxedFunction } from '../src/compute-engine/boxed-expression/boxed-function.js';
import {
  armHasValueParam,
  instantiateArms,
  overloadArms,
  resolveOverload,
  triStateSelect,
} from '../src/compute-engine/boxed-expression/overload.js';
import { couldBeUnkeyedCollectionOperand } from '../src/compute-engine/collection-utils.js';
import { machineAlternatives, resultStorage, valueCases } from '../src/compute-engine/library/machine-alternatives.js';
import { standardListProviders } from '../src/compute-engine/compilation/javascript-list-providers.js';
import { valueContract } from '../src/epsil/machine-value-contract.js';
import { scalarArmBarriers, scalarDefinitionBarriers } from '../src/epsil/machine-catalog.js';
import { isUnownedLibraryFunction, resolveLibraryNames } from '../src/epsil/resolve-library-names.js';
import {
  compileEpsil,
  compileHostProgram as prepareHost,
} from '../src/epsil/compile-program.js';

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
      return [
        { kind: 'replay', source: 'length("👩‍🔬a")', expected: 2 },
        { kind: 'replay', source: 'length([1,2,3])', expected: 3 },
      ];
    case 'Take':
      return [
        { kind: 'replay', source: 'take("abc",2)', expected: 'ab' },
        { kind: 'replay', source: 'take([1,2,3],2)', expected: [1, 2] },
      ];
    case 'Rest':
      return [
        { kind: 'replay', source: 'rest("abc")', expected: 'bc' },
        { kind: 'replay', source: 'rest([1,2])', expected: [2] },
      ];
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
    // The standard loader installs no scalar-v1 families. Shape alone
    // cannot certify a handler or turn a union into an overload set.
    const barriers = scalarDefinitionBarriers(def);
    if (!def.evaluate) barriers.push('no-handler');
    if (def.canonical) barriers.push('canonical');
    if (def.evaluateAsync) barriers.push('async-handler');
    if (def.readsRandomFrame) barriers.push('random-frame');
    if (def.operands) barriers.push('operand-roles');
    if (typeof signature !== 'string' && signature.kind === 'union')
      barriers.push('union');
    const armBarriers = arms.map((arm) =>
      typeof arm !== 'string' && arm.kind === 'signature'
        ? scalarArmBarriers(arm)
        : ['not-signature']
    );
    const compatible = !barriers.length && armBarriers.every((b) => !b.length);
    const alternatives = (machineAlternatives(def) ?? []).map((contract) => ({
      ...contract,
      available: standardListProviders.supports(contract),
    }));
    const contract = valueContract(def);
    const attested = !!valueCases(def);
    const barrier = typeof contract === 'string' ? contract : undefined;
    operators.push({
      library,
      name,
      form,
      witnesses,
      resultStorage: resultStorage(def),
      valueV1: {
        attested,
        status: barrier ? 'incompatible' : attested ? 'attested' : 'unattested',
        barrier,
        layouts: typeof contract === 'string' ? [] : [...contract.values()],
      },
      scalarV1: {
        attested: false,
        status: compatible ? 'unattested' : 'incompatible',
        barriers,
        armBarriers,
      },
      alternatives,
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

// Compile-only fixtures exercise overloads without invoking effects or
// assuming a particular signature order. Core supplies the arm identity.
type Probe = { kind: 'probe'; source: string };

function probes(name: string, form: string): Probe[] {
  if (!form.startsWith('name:')) return [];
  const pair = (tail = '') => ['"abc"' + tail, '[3,1,2]' + tail];
  const points = '[[1,2],[2,4],[3,6]]';
  const columns = '[1,2,3],[2,4,6]';
  const argumentsFor = (): string[] => {
    switch (name) {
      case 'Most':
      case 'RandomShuffle':
      case 'Reverse':
        return pair();
      case 'ChunkBy':
        return pair(',x=>x');
      case 'Chunk':
      case 'Combinations':
      case 'DeleteAt':
      case 'Drop':
      case 'RandomChoice':
      case 'RandomSample':
      case 'RotateLeft':
      case 'RotateRight':
      case 'SlidingWindow':
        return pair(',2');
      case 'Permutations':
        return [...pair(',2'), '3,2'];
      case 'Join':
        return ['"ab","cd"', '[1,2],[3]'];
      case 'Ordering':
        return ['[3,1,2]', '[3,1,2],by(x=>-x)'];
      case 'ReplaceAt':
        return ['[3,1,2],2,4', '[[1,2],[3,4]],1,2,5'];
      case 'Slice':
        return [...pair(',1..2'), ...pair(',1,2')];
      case 'Unique':
        return [...pair(), ...pair(',(x,y)=>x==y')];
      case 'StringReplace':
        return ['"abc","ab","xy"'];
      case 'StringSplit':
        return ['"a,b",","'];
      case 'LinearRegression':
      case 'PolynomialFit': {
        const degree = name === 'PolynomialFit' ? ',1' : '';
        return [points, columns].flatMap((xs) => [xs + degree, xs + degree + ',x']);
      }
      default:
        return [];
    }
  };
  return argumentsFor().map((args) => ({
    kind: 'probe',
    source: form.slice(5) + '(' + args + ')',
  }));
}

// Only credit the outer Core call. A nested service cannot exercise
// this arm. Core may resolve a qualified call that the compiler declines.
// As in Core result typing, distinguish validation from cold resolution.
function resolveExample(name: string, witness: Witness | Probe) {
  const ce = new ComputeEngine({ precision: 'machine' });
  if (witness.kind === 'real') ce.declare('offset', 'real');
  const { source } = witness;
  const [parsed, diagnostics] = parseEpsil(source, undefined, {
    isLibraryFunction: (n) => isUnownedLibraryFunction(ce, n),
    typeNames: [...ce._typeResolver.names],
  });
  if (diagnostics.some((d) => d.severity === 'error')) return { reason: 'parse' };
  const root = ce.box(resolveLibraryNames(parsed, source, ce));
  const call = root instanceof BoxedFunction && root.operator === 'Program'
    ? root.op1
    : root;
  if (call.operator !== name)
    return { reason: 'different-head', head: call.operator };
  if (!(call instanceof BoxedFunction) || !call.isValid)
    return { reason: 'invalid-call' };
  const def = call.operatorDefinition;
  const binding = ce.lookupDefinition(name);
  if (!def || !binding || !('operator' in binding) || binding.operator !== def)
    return { reason: 'different-definition' };
  const sig = def.signature.type;
  if (typeof sig !== 'string' && sig.kind === 'signature')
    return { arm: { index: 0, evidence: 'single' } };
  const arms = overloadArms(sig);
  if (!arms) return { reason: 'not-overloads' };
  const policies = {
    lazy: def.lazy,
    threadable: def._mapsEveryOperand,
    couldBeUnkeyedCollection: couldBeUnkeyedCollectionOperand,
  };
  const checked = call._resolvedOverload;
  const { selected, undecidedResults } =
    checked ?? resolveOverload(ce, call.ops, arms, policies);
  if (!selected) return { reason: 'unresolved' };
  if (arms.some(armHasValueParam)) {
    if (def.lazy) return { reason: 'value-dispatch' };
    const ground = instantiateArms(arms, call.ops, policies, ce._typeResolver);
    const verdict = triStateSelect(call.ops, ground);
    if (verdict.kind !== 'selected') return { reason: 'value-dispatch' };
    return { arm: { index: verdict.index, evidence: 'value' } };
  }
  if (undecidedResults?.length) return { reason: 'undecided' };
  const index = arms.indexOf(selected);
  if (index < 0) return { reason: 'unresolved' };
  return { arm: { index, evidence: checked ? 'validation' : 'typing' } };
}

// Compile the same source under each policy. Never run a program to
// classify admission. A refusal belongs to the whole witness, not the
// operator family. Keep its diagnostic and range for inspection.
export function coverage(inventory: ReturnType<typeof libraryInventory>) {
  return inventory.operators.map(({ name, witnesses, arms, ...definition }) => {
    const fixtures = [...witnesses, ...probes(name, definition.form)];
    const observations = fixtures.map((witness) => {
      const { source } = witness;
      const inputs: Record<string, 'real'> =
        witness.kind === 'real' ? { offset: 'real' } : {};
      const standalone = compileEpsil(source, {
        structured: true,
        inspectSelection: true,
        inputs,
      });
      const scalar = compileHostProgram(source, { inputs });
      const script = prepareHost(source, { inputs, policy: 'script' });
      const prelude = prepareHost(source, { inputs, policy: 'prelude' });
      return {
        source,
        kind: witness.kind,
        ...resolveExample(name, witness),
        standalone: standalone.kind === 'compiled'
          ? { kind: standalone.kind, selection: standalone.program.selection }
          : standalone,
        scalarHost: scalar.kind === 'compiled' ? { kind: scalar.kind } : scalar,
        script: script.kind === 'compiled' ? { kind: script.kind } : script,
        prelude: prelude.kind === 'compiled' ? { kind: prelude.kind } : prelude,
      };
    });
    return {
      name,
      ...definition,
      arms: arms.map((signature, index) => {
        const cases = observations.filter((o) => o.arm?.index === index);
        function outcome(profile: 'standalone' | 'scalarHost' | 'script' | 'prelude') {
          const kinds = new Set(cases.map((c) => c[profile].kind));
          if (kinds.size > 1) return 'mixed';
          return cases[0]?.[profile].kind ?? 'untested';
        }
        return {
          signature,
          index,
          profiles: {
            standalone: outcome('standalone'),
            scalarHost: outcome('scalarHost'),
            script: outcome('script'),
            prelude: outcome('prelude'),
          },
          cases,
        };
      }),
      unresolved: observations.filter((o) => !o.arm),
    };
  });
}

if (basename(process.argv[1] ?? '') === 'epsil-library.ts') {
  const inventory = libraryInventory();
  if (process.argv.includes('--coverage'))
    process.stdout.write(
      JSON.stringify({ operators: coverage(inventory), values: inventory.values }, null, 2) + '\n'
    );
  else if (process.argv.includes('--selection'))
    process.stdout.write(JSON.stringify(selections(inventory), null, 2) + '\n');
  else if (process.argv.includes('--json'))
    process.stdout.write(JSON.stringify(inventory, null, 2) + '\n');
  else process.stdout.write(catalog(inventory));
}
