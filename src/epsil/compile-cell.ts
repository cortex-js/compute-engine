/** Private machine-precision cell experiment. Only this adapter owns state. */
import { writtenName } from '../common/program-names.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  operand,
  operands,
  operator,
  stringValue,
  symbol,
} from '../math-json/utils.js';
import type { ComputeEngine } from '../compute-engine.js';
import { canonicalLibraryName } from './library-names.js';
import { compileTree } from './compile-program.js';
import type { Binding, ProgramFrame } from './program-frame.js';
import type { EpsilProgramSites } from './program-sites.js';

type Diagnostic = { error: string; range: [number, number] };
type Event =
  | { kind: 'print' }
  | { kind: 'write'; slot: Binding }
  | { kind: 'error'; diagnostic: Diagnostic };

class UnsupportedCell extends Error {
  readonly range?: [number, number];

  constructor(message: string, at?: Node | { start: number; end: number }) {
    super(message);
    if (typeof at === 'object') {
      if ('start' in at && 'end' in at) this.range = [at.start, at.end];
      else if ('sourceOffsets' in at) this.range = at.sourceOffsets;
    }
  }
}

type Options = {
  inputs?: Record<string, 'real'>;
  expose?: readonly string[];
};

export function compileCell(
  source: string,
  frame: ProgramFrame,
  { inputs = {}, expose }: Options = {}
) {
  const types = [...frame.bindings()]
    .filter((b) => b.kind === 'type')
    .map((b) => b.name);
  const names = Object.keys(inputs);
  const required = new Set<Binding>();
  const slots = new Map<Binding, string>();
  const locals = new Map<string, Binding>();
  const events: Event[] = [];
  let finalError: string | undefined;
  let nothing = false;

  function prepare(ast: Node, sites: EpsilProgramSites, ce: ComputeEngine) {
    const statements = operands(ast);
    const declarations = new Map<Node, Binding[]>();
    const captures = new Map<Node, Map<number, Binding>>();
    const reserved = new Set([...names, ...sites.bindings.map((b) => b.name)]);
    for (const statement of statements) {
      const head = operator(statement);
      if (!['DeclareType', 'DefineFunction', 'Declare'].includes(head))
        continue;
      const name = symbol(operand(statement, 1));
      if (!name || locals.has(name) || names.includes(name))
        throw new UnsupportedCell(
          'Expected distinct named declarations.',
          statement
        );
      if (
        head !== 'DeclareType' &&
        (ce.lookupDefinition(writtenName(name)) || canonicalLibraryName(name))
      )
        throw new UnsupportedCell(
          'A cell cannot shadow a library name.',
          statement
        );
      if (head === 'Declare') {
        const options = operands(statement).at(-1);
        const constant = operands(options).some(
          (pair) => symbol(operand(pair, 1)) === 'constant'
        );
        locals.set(name, { kind: 'real', name, constant });
      } else {
        const dependencies: Binding[] = [];
        declarations.set(statement, dependencies);
        captures.set(statement, new Map());
        if (
          head === 'DeclareType' &&
          stringValue(operand(statement, 2)) !== 'real'
        )
          throw new UnsupportedCell(
            'Only direct real aliases are supported.',
            statement
          );
        locals.set(name, {
          name,
          node: statement,
          dependencies,
          captures: captures.get(statement),
          kind: head === 'DeclareType' ? 'type' : 'function',
        });
      }
    }
    for (const name of expose ?? [])
      if (!locals.has(name))
        throw new UnsupportedCell(`Unknown exposed declaration \`${name}\`.`);

    // The scope walk distinguishes a parameter from a captured read, even
    // when a surrounding cell already defines a value with that spelling.
    for (const site of sites.sites) {
      const { kind, name } = sites.bindings[site.binding];
      if (kind === 'local' || kind === 'library' || site.role === 'definition')
        continue;
      if (kind === 'external') {
        if (site.role !== 'read' || site.deferred)
          throw new UnsupportedCell(
            'A function cannot capture a host input.',
            site
          );
        continue;
      }
      const local = locals.get(name);
      const binding = local ?? frame.lookup(name);
      if (!binding) {
        if (site.role === 'reference') continue;
        throw new UnsupportedCell(`Unresolved cell binding \`${name}\`.`, site);
      }
      if (!local) required.add(binding);
      if (site.deferred) {
        const deps = declarations.get(statements[site.statement]);
        if (!deps || binding.kind === 'type' || site.role !== 'read')
          throw new UnsupportedCell(
            'Unsupported capture or nonlocal write.',
            site
          );
        if (!deps.includes(binding)) deps.push(binding);
        if (binding.kind === 'real')
          captures.get(statements[site.statement])!.set(site.start, binding);
      }
    }

    // A type in an annotation need not have a name site in this cell.
    function annotations(node: Node, deps?: Binding[]) {
      const head = operator(node);
      if (head === 'Typed' || head === 'Declare') {
        const name = stringValue(operand(node, 2));
        if (name && name !== 'real') {
          const alias = locals.get(name) ?? frame.lookup(name);
          if (alias?.kind !== 'type')
            throw new UnsupportedCell('Expected a real annotation.', node);
          if (!locals.has(name)) required.add(alias);
          if (deps && !deps.includes(alias)) deps.push(alias);
        }
      }
      for (const child of operands(node)) {
        if (operator(child) === 'Assign')
          throw new UnsupportedCell(
            'Only top-level writes are supported.',
            child
          );
        annotations(child, deps);
      }
    }
    for (const statement of statements)
      annotations(statement, declarations.get(statement));

    function reserveNames(node: Node) {
      const name = symbol(node);
      if (name) reserved.add(name);
      for (const child of operands(node)) reserveNames(child);
    }
    // A function can call a helper from its defining cell. Traverse those
    // identities before allocating capture names. Set iteration visits new
    // dependencies once, even when several functions share the same helper.
    for (const dep of required) {
      if (dep.kind === 'real') {
        slots.set(dep, dep.name);
        continue;
      }
      reserveNames(dep.node);
      for (const capture of dep.dependencies) {
        if (capture.kind === 'real') continue;
        if (
          locals.has(capture.name) ||
          names.includes(capture.name) ||
          frame.lookup(capture.name) !== capture
        )
          throw new UnsupportedCell('A captured definition is shadowed.');
        required.add(capture);
      }
    }

    // Bring in only the referenced definitions. A capture that is hidden
    // here gets a private input, never the new value with the same name.
    const definitions: Node[] = [];
    let next = 0;
    for (const dep of required) {
      if (dep.kind === 'real') continue;
      for (const capture of dep.dependencies) {
        if (capture.kind !== 'real' || slots.has(capture)) continue;
        let key: string;
        do key = `epsilCapture${next++}`;
        while (reserved.has(key));
        slots.set(capture, key);
      }
      definitions.push(importNode(dep.node, dep.captures, slots));
    }

    // Each top-level effect occupies one ordered row of the same scalar
    // output stream. A write is visible before the next service runs.
    const body: Node[] = [];
    const lastValue = statements.filter((s) => !declarations.has(s)).at(-1);
    nothing = lastValue === undefined;
    for (const [index, statement] of statements.entries()) {
      const head = operator(statement);
      const last = statement === lastValue;
      if (head === 'RuntimeError') {
        const error = stringValue(operand(statement, 1));
        if (!error || operands(statement).length !== 1)
          throw new UnsupportedCell(
            'Expected a literal error code.',
            statement
          );
        if (last) finalError = error;
        else {
          const { start, end } = sites.statements[index];
          events.push({
            kind: 'error',
            diagnostic: { error, range: [start, end] },
          });
          body.push(['Print', 0]);
        }
        continue;
      }
      body.push(statement);
      if (head === 'Print') events.push({ kind: 'print' });
      if (head === 'Declare' || head === 'Assign') {
        const name = symbol(operand(statement, 1));
        const slot = name && (locals.get(name) ?? frame.lookup(name));
        if (!slot || slot.kind !== 'real')
          throw new UnsupportedCell('Expected a real variable.', statement);
        if (head === 'Assign' && slot.constant)
          throw new UnsupportedCell('Cannot assign to a constant.', statement);
        events.push({ kind: 'write', slot });
        body.push(['Print', name]);
      }
      if (last && ['Declare', 'Assign', 'Print'].includes(head)) nothing = true;
    }
    if (nothing || finalError) body.push(0);
    const tree: Node = ['Program', ...definitions, ...body];
    return { tree, slots: [...slots.values()], reserved };
  }

  try {
    const result = compileTree(source, inputs, false, { types, prepare });
    if (result.kind !== 'compiled') return result;
    const core = result.program;
    const dependencies = [...required];
    const outputs = [...locals.values()].filter(
      (b) => !expose || expose.includes(b.name)
    );
    const captures = new Set(
      outputs.flatMap((b) => (b.kind === 'function' ? b.dependencies : []))
    );
    const prints = events.some((e) => e.kind === 'print');
    return {
      kind: 'compiled' as const,
      program: {
        code: core.code,
        link(
          destination: ProgramFrame,
          { print }: { print?: (n: number) => void } = {}
        ) {
          destination.validate(dependencies);
          if (prints && typeof print !== 'function')
            throw new TypeError('Missing print service.');
          return {
            run(values: Record<string, number> = {}) {
              const args: Record<string, number> = Object.create(null);
              for (const name of names) {
                if (!Object.hasOwn(values, name))
                  throw new TypeError(`Missing program input \`${name}\`.`);
                args[name] = values[name];
              }
              destination.validate(dependencies);
              for (const [slot, key] of slots)
                args[key] = destination.read(slot);
              const writes: { name: string; value: number }[] = [];
              const diagnostics: Diagnostic[] = [];
              let index = 0;
              const runner = core.link({
                print(value) {
                  const event = events[index++];
                  if (event.kind === 'print') {
                    // The generated entry still holds the slots it read at
                    // entry. A nested writer would invalidate those reads.
                    const version = destination.version;
                    print!(value);
                    if (destination.version !== version)
                      throw new Error(
                        'A print callback changed the program frame.'
                      );
                  } else if (event.kind === 'error') {
                    const { error, range } = event.diagnostic;
                    diagnostics.push({ error, range: [...range] });
                  } else {
                    const { slot } = event;
                    if (outputs.includes(slot) || required.has(slot)) {
                      destination.write(slot, value);
                      writes.push({ name: slot.name, value });
                    } else if (captures.has(slot))
                      destination.write(slot, value, false);
                  }
                },
              });
              for (const slot of locals.values()) {
                if (slot.kind === 'real') {
                  if (captures.has(slot) || outputs.includes(slot))
                    destination.reset(slot);
                } else if (outputs.includes(slot)) destination.publish(slot);
              }
              const number = runner.run(args);
              const value = finalError
                ? { error: finalError }
                : nothing
                  ? undefined
                  : number;
              return { value, writes, diagnostics };
            },
          };
        },
      },
    };
  } catch (e) {
    if (!(e instanceof UnsupportedCell)) throw e;
    return {
      kind: 'declined' as const,
      message: e.message,
      range: e.range ?? [0, source.length],
    };
  }
}

// Imported offsets belong to another source. Retain them only long enough
// to identify captured reads. A decline in a specialization then points to
// the consuming cell, never an unrelated span in its source.
function importNode(
  node: Node,
  captures: ReadonlyMap<number, Binding> | undefined,
  slots: Map<Binding, string>
): Node {
  if (
    typeof node === 'object' &&
    'sourceOffsets' in node &&
    node.sourceOffsets
  ) {
    const binding = captures?.get(node.sourceOffsets[0]);
    if (binding && symbol(node) === binding.name) return slots.get(binding)!;
  }
  const head = operator(node);
  if (!head) {
    if (typeof node !== 'object' || !('sourceOffsets' in node)) return node;
    const { sourceOffsets: _offsets, ...leaf } = node;
    return leaf;
  }
  const args = operands(node).map((child) =>
    importNode(child, captures, slots)
  );
  return [head, ...args];
}
