/** What each expression of a program reads and changes: the variables, the
 * parts of the objects and arrays, the console and the seeded random numbers.
 * A function has one summary, in terms of its parameters. Each call gives the
 * parameters the objects of its arguments. */
import type { MathJsonExpression as Node } from '../math-json/types.js';
import { operands, operator, stringValue } from '../math-json/utils.js';
import { initializer, type MachineFacts } from './machine-facts.js';
import { mathHeads } from './machine-math.js';
import type { EpsilSiteBinding } from './program-sites.js';

/** The index of the variable that holds an object, or `*` when it is not
 * known. */
type Root = number | '*';

/** A variable, by its index, or another state:
 * - `any`: what a function that is not known can read and change;
 * - `<root>.<field>`: a field of an object, or its elements for `[]`. */
type State = number | 'console' | 'random' | 'any' | `${Root}.${string}`;

/** What the computation of an expression reads and changes. */
export type Touch = {
  readonly reads: ReadonlySet<State>;
  readonly writes: ReadonlySet<State>;
};

/** A call of a function of the program. In a `callback`, a library operator
 * makes the call: each parameter can receive a part of any argument. */
type Use = { callee: Node; args: readonly Node[]; callback?: boolean };

type Summary = { reads: Set<State>; writes: Set<State>; uses: Set<Use> };

type Plan = {
  facts: MachineFacts;
  bindings: readonly (EpsilSiteBinding & { mutable: boolean; owner: Node })[];
  layouts: ReadonlyMap<string, unknown>;
  methods: ReadonlyMap<string, ReadonlyMap<string, Node>>;
  getters: ReadonlyMap<Node, string>;
  /** What each call of its function gives to a parameter. */
  received: (index: number) => { node: Node }[] | undefined;
  /** Whether no value of the expression holds a list or an object. */
  isScalar: (n: Node) => boolean;
  /** Whether the program sets the seed of its random numbers. */
  seeded: boolean;
};

export type MachineEffects = ReturnType<typeof machineEffects>;

export const NOTHING: Touch = { reads: new Set(), writes: new Set() };

const RANDOM = new Set(
  `Random RandomChoice RandomShuffle RandomSample RandomPrime
  RandomExpression`.split(/\s+/)
);

/** The position of the function that a library operator calls. The operand of
 * `Partition` can also be a size. */
export const CALLBACK_POSITION: ReadonlyMap<string, number> = new Map([
  ...['Map', 'Tabulate', 'Fold'].map((x) => [x, 0] as const),
  ...`Filter Scan FlatMap TakeWhile DropWhile CountIf ChunkBy GroupBy MaxBy
  MinBy Reduce Find IndexWhere All Any Partition`
    .split(/\s+/)
    .map((x) => [x, 1] as const),
]);

function partsOf(state: State): [root: string, field: string] | undefined {
  if (typeof state === 'number') return undefined;
  const dot = state.indexOf('.');
  return dot < 0 ? undefined : [state.slice(0, dot), state.slice(dot + 1)];
}

export function merge(touches: readonly Touch[]) {
  const reads = new Set<State>();
  const writes = new Set<State>();
  for (const touch of touches) {
    for (const x of touch.reads) reads.add(x);
    for (const x of touch.writes) writes.add(x);
  }
  return { reads, writes };
}

/** The variables, or the parts of a value, that `Assign` or `AddTo` writes. */
function targetsOf(write: Node): readonly Node[] {
  const [target] = operands(write);
  return operator(target) === 'Tuple' ? operands(target) : [target];
}

export function machineEffects({
  facts,
  bindings,
  layouts,
  methods,
  getters,
  received,
  isScalar,
  seeded,
}: Plan) {
  const { parents, references } = facts;

  /** The index of a name that the program binds. */
  function ownName(n: Node): number | undefined {
    const index = references.get(n);
    return index === undefined || bindings[index].kind === 'library'
      ? undefined
      : index;
  }

  function isParameter(index: number): boolean {
    return bindings[index].form === 'parameter';
  }

  const functions = [...parents.keys()].filter(
    (n) => operator(n) === 'Function'
  );

  let allValues: Node[] | undefined;
  /** The functions of the program that can be a value: all of them, without
   * the ones that the program only calls by their name. */
  function functionValues(): Node[] {
    return (allValues ??= functions.filter((f) => {
      const parent = parents.get(f);
      if (!parent || operator(parent) !== 'DefineFunction') return true;
      const uses = facts.completeUses(operands(parent)[0]);
      return !uses?.every((x) => operator(x));
    }));
  }

  /** The functions that a call of a name can run. Undefined for a function that
   * the host gives. */
  function calleesOf(index: number): Node[] | undefined {
    const known = functionsOf(index);
    if (known || ['unresolved', 'external'].includes(bindings[index].kind))
      return known;
    return functionValues();
  }

  /** The functions of the program that the value of `n` can be or can hold.
   * Undefined when that is not known. */
  function functionsIn(
    n: Node,
    seen: Set<Node | number> = new Set()
  ): Node[] | undefined {
    const head = operator(n);
    if (head === 'Function') return [n];
    // `std::cos` is a function of the library.
    if (head === 'Module') return [];
    if (!head) {
      const index = ownName(n);
      return index === undefined ? [] : functionsOf(index, seen);
    }
    // The type of an argument of a function with no declared type can be
    // unknown: `1 + 1` in `f(1 + 1)`.
    if (isScalar(n) || (mathHeads.has(head) && ownName(n) === undefined))
      return [];
    if (
      ['List', 'Tuple', 'Dictionary', 'KeyValuePair', 'Typed'].includes(head) ||
      layouts.has(head)
    )
      return operands(n).flatMap((x) => functionsIn(x, seen) ?? []);
    const index = ownName(n);
    const callees = index === undefined ? undefined : functionsOf(index, seen);
    if (!callees?.length) return undefined;
    // A call of a function that gives a function. A recursive call adds none.
    const results = callees
      .filter((f) => !seen.has(f))
      .flatMap((f) => {
        seen.add(f);
        return tailsOf(operands(f)[0]).map((x) => functionsIn(x, seen));
      });
    return results.includes(undefined)
      ? undefined
      : results.flatMap((x) => x ?? []);
  }

  /** The expressions that can give the value of `n`. */
  function tailsOf(n: Node): readonly Node[] {
    const args = operands(n);
    switch (operator(n)) {
      case 'Typed':
        return tailsOf(args[0]);
      case 'Block':
        return args.slice(-1).flatMap(tailsOf);
      case 'If':
        return args.slice(1).flatMap(tailsOf);
      case 'Match':
        return args.slice(1).flatMap((x) => tailsOf(operands(x).at(-1)!));
    }
    return [n];
  }

  const held = new Map<number, Node[] | undefined>();
  function functionsOf(
    index: number,
    seen: Set<Node | number> = new Set()
  ): Node[] | undefined {
    if (held.has(index)) return held.get(index);
    if (seen.has(index)) return [];
    const isOuter = seen.size === 0;
    seen.add(index);
    const { kind, form, name } = bindings[index];
    let result: Node[] | undefined;
    if (kind === 'unresolved') result = methodsOf(name);
    else if (form === 'type') result = [];
    else {
      const values =
        form === 'parameter'
          ? received(index)?.map((x) => x.node)
          : valuesOf(index);
      const found = values?.map((x) => functionsIn(x, seen));
      if (found?.length && !found.includes(undefined))
        result = [...new Set(found.flatMap((x) => x ?? []))];
    }
    // The result of an inner search can lack a function of the outer one.
    if (isOuter) held.set(index, result);
    return result;
  }

  function methodsOf(name: string): Node[] | undefined {
    const cases = methods.get(name);
    return cases && [...cases.values()];
  }

  /** The functions that a `MemberCall` can run: a method, or a function that a
   * field holds. */
  function memberCallees(n: Node): Node[] {
    return methodsOf(stringValue(operands(n)[1]) ?? '') ?? functionValues();
  }

  /** The values that the program gives to a variable or to a part of it. The
   * variable can be a part of a pattern: the value is then the whole one. */
  function valuesOf(index: number): Node[] {
    const values: Node[] = [];
    for (const name of facts.matched(index)) {
      if (operator(name)) continue;
      let n = name;
      let parent = parents.get(n);
      const isPart = (x: Node): boolean =>
        ['Tuple', 'List', 'Typed'].includes(operator(x)) ||
        (['At', 'Field'].includes(operator(x)) && operands(x)[0] === n);
      while (
        parent &&
        (isPart(parent) || bindings[index].form === 'pattern') &&
        operator(parent) !== 'MatchCase'
      ) {
        n = parent;
        parent = parents.get(n);
      }
      if (!parent || operands(parent)[0] !== n) continue;
      const head = operator(parent);
      if (head === 'DefineFunction' || head === 'Assign')
        values.push(operands(parent)[1]);
      else if (head === 'Declare') {
        const value = initializer(parent);
        if (value !== undefined) values.push(value);
      } else if (head === 'Element') values.push(operands(parent)[1]);
      else if (head === 'MatchCase') {
        const match = parents.get(parent);
        if (match) values.push(operands(match)[0]);
      }
    }
    return values;
  }

  /** Whether the program changes a part of a value. */
  const writesParts = [...parents.keys()].some(
    (n) =>
      operator(n) === 'Swap' ||
      (['Assign', 'AddTo'].includes(operator(n)) &&
        targetsOf(n).some((x) => ['At', 'Field'].includes(operator(x))))
  );

  /** The variables whose objects the value of `n` can hold. */
  function rootsOf(n: Node, seen: Set<Node | number> = new Set()): Set<Root> {
    const result = new Set<Root>();
    const add = (x: Node): void => {
      for (const root of rootsOf(x, seen)) result.add(root);
    };
    const head = operator(n);
    if (head === 'Function' || mathHeads.has(head) || isScalar(n))
      return result;
    const index = ownName(n);
    if (!head) {
      if (index === undefined || seen.has(index)) return result;
      seen.add(index);
      result.add(index);
      if (isParameter(index)) return result;
      const values = valuesOf(index);
      if (!values.length) result.add('*');
      values.forEach(add);
      return result;
    }
    const args = operands(n);
    if (head === 'At' || head === 'Field' || head === 'Typed') {
      add(args[0]);
      return result;
    }
    const callees = index === undefined ? undefined : functionsOf(index);
    if (index !== undefined && !layouts.has(head)) {
      if (!callees) result.add('*');
      for (const f of callees ?? []) {
        if (seen.has(f)) continue;
        seen.add(f);
        for (const root of resultRoots(f, seen)) {
          const position = root === '*' ? undefined : positions(f).get(root);
          if (position !== undefined) {
            if (args[position] !== undefined) add(args[position]);
          } else if (root === '*' || isInside(n, bindings[root].owner))
            // A variable of `f` holds an object that is new at each call.
            result.add(root);
        }
      }
      return result;
    }
    args.forEach(add);
    return result;
  }

  /** The objects in the result of a function. */
  function resultRoots(f: Node, seen: Set<Node | number>): Set<Root> {
    return new Set(
      tailsOf(operands(f)[0]).flatMap((x) => [...rootsOf(x, seen)])
    );
  }

  const allPositions = new Map<Node, Map<number, number>>();
  /** The position of each parameter of a function. */
  function positions(f: Node): Map<number, number> {
    let result = allPositions.get(f);
    if (!result) {
      result = new Map();
      for (const [i, param] of operands(f).slice(1).entries()) {
        let name = param;
        while (['Typed', 'Optional'].includes(operator(name)))
          name = operands(name)[0];
        const index = references.get(name);
        if (index !== undefined) result.set(index, i);
      }
      allPositions.set(f, result);
    }
    return result;
  }

  const summaries = new Map<Node, Summary>();
  /** What `n` itself touches, with the body of each function literal in it,
   * and the functions that it uses. */
  function summary(n: Node): Summary {
    const known = summaries.get(n);
    if (known) return known;
    const parts = operands(n).map(summary);
    const result: Summary = { ...merge(parts), uses: new Set() };
    for (const part of parts) for (const x of part.uses) result.uses.add(x);
    addOwn(n, result);
    summaries.set(n, result);
    return result;
  }

  function addOwn(n: Node, { reads, writes, uses }: Summary): void {
    const head = operator(n);
    const args = operands(n);
    function callAny(): void {
      reads.add('any');
      writes.add('any');
    }
    function call(
      callees: readonly Node[] | undefined,
      given: readonly Node[],
      callback = false
    ): void {
      if (!callees) callAny();
      for (const callee of callees ?? [])
        uses.add({ callee, args: given, callback });
    }
    function touchPart(set: Set<State>, object: Node, field: string): void {
      for (const root of rootsOf(object)) set.add(`${root}.${field}`);
    }
    /** Write the part `target` of an object. */
    function writePart(target: Node): void {
      const isField = operator(target) === 'Field';
      const [object, name] = operands(target);
      if (operator(object) === 'Field' && !isField) writePart(object);
      else touchPart(writes, object, (isField && stringValue(name)) || '[]');
    }

    const index = ownName(n);
    if (index !== undefined) {
      if (bindings[index].mutable) reads.add(index);
      const parent = parents.get(n) ?? '';
      const isStage = operator(parent) === 'Pipe' && operands(parent)[0] !== n;
      if (head) {
        if (layouts.has(head)) return;
        // The piped value can take the place of any parameter.
        const given = isStage ? [operands(parent)[0], ...args] : args;
        call(calleesOf(index), given, isStage);
        return;
      }
      // A function of the program that receives this function calls it, and
      // its own summary holds the call.
      if (
        ownName(parent) === undefined &&
        !['DefineFunction', 'Declare'].includes(operator(parent))
      ) {
        const others = operands(parent).filter((x) => x !== n);
        call(functionsOf(index) ?? [], others, true);
      }
      if (writesParts && operator(parent) !== 'Field')
        touchPart(reads, n, '[]');
      return;
    }
    switch (head) {
      case '':
        return;
      case 'Assign':
      case 'AddTo':
        for (let target of targetsOf(n)) {
          if (['At', 'Field'].includes(operator(target))) writePart(target);
          while (['At', 'Field', 'Typed'].includes(operator(target)))
            target = operands(target)[0];
          const name = references.get(target);
          if (name !== undefined) writes.add(name);
        }
        return;
      case 'Swap':
        touchPart(writes, args[0], '[]');
        return;
      case 'Print':
        writes.add('console');
        return;
      case 'MemberCall':
        call(memberCallees(n), [args[0], ...args.slice(2)]);
        return;
      case 'Apply':
        call(functionsIn(args[0]) ?? functionValues(), args.slice(1));
        return;
      case 'Field':
        if (writesParts) touchPart(reads, args[0], stringValue(args[1]) ?? '');
        call(methodsOf(getters.get(n) ?? '') ?? [], args.slice(0, 1));
        return;
    }
    if (RANDOM.has(head)) {
      if (seeded) writes.add('random');
      return;
    }
    const position = CALLBACK_POSITION.get(head);
    const callback = position === undefined ? undefined : args[position];
    if (callback === undefined || isScalar(callback)) return;
    const name = ownName(callback);
    const others = args.filter((x) => x !== callback);
    if (name !== undefined && !functionsOf(name))
      call(calleesOf(name), others, true);
    else if (operator(callback))
      call(functionsIn(callback) ?? functionValues(), others, true);
  }

  function isInside(n: Node, outer: Node): boolean {
    for (let x: Node | undefined = n; x; x = parents.get(x))
      if (x === outer) return true;
    return false;
  }

  /** Whether a variable is new each time `n` is computed: `n` declares it, or
   * a function literal in `n` does. The summary of a function has none of its
   * own variables. So any other variable is around `n`, or belongs to a
   * function that ended: a closure that it made keeps the variable. */
  function isLocal(index: number, n: Node): boolean {
    const { owner } = bindings[index];
    if (isInside(owner, n)) return true;
    const declaration = facts.definition(index);
    return declaration !== undefined && isInside(declaration, n);
  }

  /** The states that remain outside `n`. `keep` is a function whose
   * parameters stay in its summary. */
  function outside(
    states: ReadonlySet<State>,
    n: Node,
    keep?: Node
  ): Set<State> {
    const result = new Set<State>();
    for (const x of states) {
      const parts = partsOf(x);
      const index = typeof x === 'number' ? x : parts ? Number(parts[0]) : NaN;
      if (Number.isNaN(index)) result.add(x);
      else if (parts && isParameter(index)) {
        const { owner } = bindings[index];
        if (owner === keep || (owner !== n && isInside(n, owner)))
          result.add(x);
        else
          for (const root of receivedRoots(index, n))
            result.add(`${root}.${parts[1]}`);
      } else if (!isLocal(index, n)) result.add(x);
    }
    return result;
  }

  /** The objects outside `n` that a parameter can hold, when its function is
   * in `n` or is not around `n`. A function literal can receive any object. */
  function receivedRoots(index: number, n: Node): Root[] {
    const given = received(index);
    if (!given) return ['*'];
    return given
      .flatMap((x) => [...rootsOf(x.node)])
      .flatMap((root): Root[] => {
        if (root === '*') return [root];
        if (isParameter(root))
          return isInside(n, bindings[root].owner) ? [root] : ['*'];
        return isLocal(root, n) ? [] : [root];
      });
  }

  /** The summary of a function, with the objects of the arguments of a call
   * in place of its parameters. */
  function applied({ callee, args, callback }: Use): Touch {
    const touch = functionTouches.get(callee) ?? NOTHING;
    const given = (states: ReadonlySet<State>): Set<State> => {
      const result = new Set<State>();
      for (const x of states) {
        const parts = partsOf(x);
        const position = parts && positions(callee).get(Number(parts[0]));
        if (!parts || position === undefined) {
          result.add(x);
          continue;
        }
        const isAny =
          callback ||
          args.some((y) => ['Spread', 'NamedArgument'].includes(operator(y)));
        // With no argument, the parameter has its default value.
        for (const arg of isAny ? args : args.slice(position, position + 1))
          for (const root of rootsOf(arg)) result.add(`${root}.${parts[1]}`);
      }
      return result;
    };
    return { reads: given(touch.reads), writes: given(touch.writes) };
  }

  function expanded(n: Node, keep?: Node): Touch {
    const own = summary(n);
    const { reads, writes } = merge([own, ...[...own.uses].map(applied)]);
    return {
      reads: outside(reads, n, keep),
      writes: outside(writes, n, keep),
    };
  }

  // A function can call itself, so the summaries grow until none changes.
  const functionTouches = new Map<Node, Touch>();
  for (let isStable = false; !isStable;) {
    isStable = true;
    for (const f of functions) {
      const before = functionTouches.get(f) ?? NOTHING;
      const after = expanded(f, f);
      functionTouches.set(f, after);
      if (
        after.reads.size !== before.reads.size ||
        after.writes.size !== before.writes.size
      )
        isStable = false;
    }
  }

  const touched = new Map<Node, Touch>();
  /** Everything that a computation of `n` can read and change. */
  function touch(n: Node): Touch {
    let result = touched.get(n);
    if (!result) touched.set(n, (result = expanded(n)));
    return result;
  }

  const allObjects = new Map<string, Set<string>>();
  /** The roots of the objects that `root` can hold. Two parameters hold the
   * same object when a call gives it to both. */
  function objectsOf(root: string): Set<string> {
    let result = allObjects.get(root);
    if (!result) {
      result = new Set([root]);
      // The set grows during the loop, which then also reads the new roots.
      for (const x of result) {
        if (x === '*' || !isParameter(Number(x))) continue;
        const given = received(Number(x));
        if (!given) result.add('*');
        for (const { node } of given ?? [])
          for (const y of rootsOf(node)) result.add(String(y));
      }
      allObjects.set(root, result);
    }
    return result;
  }

  function isSame(a: State, b: State): boolean {
    if (a === b || a === 'any' || b === 'any') return true;
    const [x, y] = [partsOf(a), partsOf(b)];
    if (!x || !y || x[1] !== y[1]) return false;
    const [p, q] = [objectsOf(x[0]), objectsOf(y[0])];
    return p.has('*') || q.has('*') || [...p].some((root) => q.has(root));
  }

  /** The states of `a` that are also in `b`. */
  function shared(a: ReadonlySet<State>, b: ReadonlySet<State>): Set<State> {
    return new Set([...a].filter((x) => [...b].some((y) => isSame(x, y))));
  }

  function meets(a: ReadonlySet<State>, b: ReadonlySet<State>): boolean {
    return shared(a, b).size > 0;
  }

  /** Whether the order of two computations can change a result. */
  function interferes(a: Touch, b: Touch): boolean {
    return (
      meets(a.writes, b.writes) ||
      meets(a.writes, b.reads) ||
      meets(a.reads, b.writes)
    );
  }

  /** What the computation of `parts` can read and change during that of `n`,
   * which holds them or calls the functions that hold them. */
  function touchDuring(n: Node, parts: readonly Node[]): Touch {
    const all = touch(n);
    const { reads, writes } = merge(parts.map(touch));
    return {
      reads: shared(all.reads, reads),
      writes: shared(all.writes, writes),
    };
  }

  return {
    functions,
    touch,
    touchDuring,
    interferes,
    functionValues,
    functionsIn,
    calleesOf,
    memberCallees,
  };
}
