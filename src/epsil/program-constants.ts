/** Literal constants shared by the standalone entry and its numerical helpers. */
import type { ComputeEngine } from '../compute-engine.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  isNumberObject,
  machineValue,
  operand,
  operands,
  operator,
  stringValue,
  symbol,
} from '../math-json/utils.js';
import type { EpsilProgramSites } from './program-sites.js';

/** Only a scalar literal. A constant initializer can itself read live
 * bindings, allocate mutable storage or have an effect. */
export function numericConstant(node: Node): Node | undefined {
  if (operator(node) !== 'Declare') return undefined;
  const parts = operands(node);
  if (!symbol(parts[0]) || (parts.length !== 2 && parts.length !== 3))
    return undefined;
  if (
    parts.length === 3 &&
    !['integer', 'real', 'number'].includes(stringValue(parts[1]) ?? '')
  )
    return undefined;
  const options = parts[parts.length - 1];
  if (operator(options) !== 'Dictionary' || operands(options).length !== 2)
    return undefined;
  const [value, flag] = operands(options);
  if (
    operator(value) !== 'KeyValuePair' ||
    symbol(operand(value, 1)) !== 'value' ||
    operator(flag) !== 'KeyValuePair' ||
    symbol(operand(flag, 1)) !== 'constant' ||
    symbol(operand(flag, 2)) !== 'True'
  )
    return undefined;
  const literal = operand(value, 2);
  return isNumberObject(literal) && Number.isFinite(machineValue(literal))
    ? literal
    : undefined;
}

/** Give separately installed helpers the same literal as the entry.
 * A function statement does not run its body. Follow its reads at the
 * first possible call, including through forward calls and procedures. */
export function installConstants(
  ce: ComputeEngine,
  statements: readonly Node[],
  sites: EpsilProgramSites
): Set<number> {
  const installed = new Set<number>();
  const captures = new Set<number>();
  for (const site of sites.sites) {
    const binding = sites.bindings[site.binding];
    if (
      site.deferred &&
      site.role === 'read' &&
      binding.kind === 'program' &&
      binding.form === 'variable'
    )
      captures.add(site.binding);
  }
  if (captures.size === 0) return installed;

  const functions = new Map<number, number[]>();
  for (const [i, { defines, reads }] of sites.statements.entries())
    if (operator(statements[i]) === 'DefineFunction')
      functions.set(defines[0], reads);

  // Visit each binding once, in order of first use by executable code.
  const first = new Map<number, number>();
  for (const [i, { reads }] of sites.statements.entries()) {
    if (operator(statements[i]) === 'DefineFunction') continue;
    const pending = [...reads];
    while (pending.length) {
      const id = pending.pop()!;
      if (first.has(id)) continue;
      first.set(id, i);
      const dependencies = functions.get(id);
      if (dependencies) pending.push(...dependencies);
    }
  }

  for (const [i, { defines }] of sites.statements.entries()) {
    if (defines.length !== 1 || !captures.has(defines[0])) continue;
    const literal = numericConstant(statements[i]);
    if (literal === undefined) continue;
    const id = defines[0];
    const { name } = sites.bindings[id];
    if ((first.get(id) ?? Infinity) <= i || ce.lookupDefinition(name)) continue;
    ce.declare(name, { value: ce.box(literal), isConstant: true });
    installed.add(id);
  }
  return installed;
}
