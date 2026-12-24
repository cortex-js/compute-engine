/**
 * The record of what the compiler can do in each configuration
 * (`src/compute-engine/compilation/ir/capabilities.ts`), and the rule that the
 * lowering tests a field of it, never the name of a target or a mode.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import ts from 'typescript';

import {
  CAPABILITIES,
  capabilitiesOf,
} from '../../../src/compute-engine/compilation/ir/capabilities.js';

const IR = join(__dirname, '../../../src/compute-engine/compilation/ir');

/** The fields that are `true` in a configuration. */
const has = (record: object): string =>
  Object.entries(record)
    .filter(([, v]) => v === true)
    .map(([k]) => k)
    .join(' ');

describe('the capabilities of a target in a mode', () => {
  test('each configuration', () => {
    const table = Object.entries(CAPABILITIES).flatMap(([target, modes]) =>
      Object.entries(modes).map(
        ([mode, can]) =>
          `${target}/${mode}: ${can.numbers}, ${can.handlerTarget}, ${has(can)}`
      )
    );
    expect(table).toEqual([
      'javascript/strict: double, javascript, runtimeLengths dynamicLists records hostProgram sumValues objects closedIntegrals quadrature fullRuntime',
      'javascript/complex: double, javascript, complex runtimeLengths dynamicLists records hostProgram sumValues closedIntegrals quadrature fullRuntime',
      'javascript/bigint: bigint, javascript, runtimeLengths dynamicLists records hostProgram closedIntegrals quadrature',
      'javascript/interval: interval, interval-javascript, runtimeLengths quadrature',
      'glsl/strict: double, glsl, shader shaderInputs closedIntegrals',
      'glsl/complex: double, glsl, complex shader closedIntegrals',
    ]);
  });

  test('a target has no record for a mode that it does not have', () => {
    expect(capabilitiesOf('glsl', 'bigint')).toBeUndefined();
    expect(capabilitiesOf('glsl', 'interval')).toBeUndefined();
    expect(capabilitiesOf('javascript')).toBe(CAPABILITIES.javascript.strict);
  });
});

/** The places of a file that name a target or a mode: an identifier with the
 *  name of one, or a comparison (`===`, `switch`) of a mode or a target. */
function modeNames(file: string, source: string): string[] {
  const names = new Set(['javascript', 'glsl', 'interval', 'bigint', 'strict']);
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const report = (n: ts.Node) =>
    found.push(
      `${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${n.getText()}`
    );
  /** `n` reads a mode or a target: `options.mode ?? 'strict'`. */
  const readsMode = (n: ts.Node): boolean =>
    ((ts.isIdentifier(n) || ts.isPropertyAccessExpression(n)) &&
      /\.(mode|target|handlerTarget)$|^mode$/.test(n.getText())) ||
    (ts.isParenthesizedExpression(n) && readsMode(n.expression)) ||
    (ts.isBinaryExpression(n) &&
      n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken &&
      readsMode(n.left));
  const visit = (n: ts.Node): void => {
    if (ts.isIdentifier(n) && names.has(n.text)) report(n);
    if (
      ts.isBinaryExpression(n) &&
      /^[!=]==?$/.test(n.operatorToken.getText()) &&
      (readsMode(n.left) || readsMode(n.right))
    )
      report(n);
    if (ts.isSwitchStatement(n) && readsMode(n.expression)) report(n);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

describe('the lowering tests no name of a target or a mode', () => {
  test('the check finds each form', () => {
    const forms = [
      'if (bigint) f();',
      'if (options.javascript) f();',
      "if (options.mode === 'complex') f();",
      "if ((options.mode ?? 'strict') === 'strict') f();",
      "if (cx.can.handlerTarget !== 'glsl') f();",
      "if ('glsl' === cx.can.handlerTarget) f();",
      "switch (options.mode) { case 'complex': f(); }",
    ];
    for (const form of forms) expect(modeNames('x.ts', form)).toHaveLength(1);
    expect(modeNames('x.ts', "if (can.numbers === 'bigint') f();")).toEqual([]);
  });

  test('lower*.ts', () => {
    const files = readdirSync(IR).filter((x) => /^lower.*\.ts$/.test(x));
    expect(files).toContain('lower.ts');
    const found = files.flatMap((f) =>
      modeNames(f, readFileSync(join(IR, f), 'utf8'))
    );
    expect(found).toEqual([]);
  });
});
