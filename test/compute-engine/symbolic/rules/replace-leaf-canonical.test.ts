import { ComputeEngine } from '../../../../src/compute-engine';

// A rule applied to a canonical symbol or number literal gives a canonical
// replacement, as the same rule applied to a canonical call does (CE-3627).
const ce = new ComputeEngine();

describe('A rule applied to a canonical symbol or number', () => {
  test('a symbol at the root', () => {
    const r = ce
      .parse('x')
      .replace({ match: 'x', replace: ['Pair', 1, ['Add', 1, 1]] })!;
    expect(r.json).toEqual(['Tuple', 1, 2]);
    expect(r.isCanonical).toBe(true);
  });

  test('a negative number at the root', () => {
    const r = ce
      .parse('-3')
      .replace({ match: ['Negate', '_a'], replace: ['Add', '_a', 1] })!;
    expect(r.json).toEqual(4);
    expect(r.isCanonical).toBe(true);
  });

  test('a rational at the root', () => {
    const r = ce.expr(['Rational', 3, 2]).replace({
      match: ['Divide', '_a', '_b'],
      replace: ['Pair', '_a', '_b'],
    })!;
    expect(r.json).toEqual(['Tuple', 3, 2]);
    expect(r.isCanonical).toBe(true);
  });

  test('a symbol in a canonical call, with a recursive replace', () => {
    const r = ce
      .parse('f(x)')
      .replace({ match: 'x', replace: ['Add', 1, 1] }, { recursive: true })!;
    expect(r.json).toEqual(['f', 2]);
    expect(r.isCanonical).toBe(true);
  });

  test('a symbol in a structural call keeps the structural form', () => {
    const r = ce
      .box(['Add', 'x', 1], { form: 'structural' })
      .replace({ match: 'x', replace: ['Add', 1, 1] }, { recursive: true })!;
    expect(r.json).toEqual(['Add', ['Add', 1, 1], 1]);
    expect(r.isCanonical).toBe(false);
  });

  test('a number in a raw call keeps the structural form', () => {
    const r = ce
      .parse('1+2', { form: 'raw' })
      .replace({ match: 1, replace: ['Multiply', 1, 1] }, { recursive: true })!;
    expect(r.json).toEqual(['Add', ['Multiply', 1, 1], 2]);
    expect(r.isCanonical).toBe(false);
  });

  test('a symbol in a canonical sum, whose operator is lazy', () => {
    const r = ce
      .parse('x+1')
      .replace({ match: 'x', replace: ['Add', 1, 1] }, { recursive: true })!;
    expect(r.json).toEqual(3);
    expect(r.isCanonical).toBe(true);
  });

  test('a lazy operator without a canonical handler keeps the replacement as written', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('g', {
      lazy: true,
      signature: '(any) -> any',
      evaluate: (ops) => ops[0],
    });
    const r = ce2
      .box(['g', 'x'])
      .replace({ match: 'x', replace: ['Add', 1, 1] }, { recursive: true })!;
    expect(r.json).toEqual(['g', ['Add', 1, 1]]);
    expect(r.isCanonical).toBe(true);
  });

  test('a symbol held by Hold keeps the replacement as written', () => {
    const r = ce
      .box(['Hold', 'x'])
      .replace({ match: 'x', replace: ['Add', 1, 1] }, { recursive: true })!;
    expect(r.json).toEqual(['Hold', ['Add', 1, 1]]);
    expect(r.isCanonical).toBe(true);
  });

  test('a radical, whose rules apply to its structural form', () => {
    const r = ce
      .parse('\\sqrt{2}')
      .replace({ match: ['Sqrt', '_a'], replace: ['Add', '_a', 1] })!;
    expect(r.json).toEqual(3);
    expect(r.isCanonical).toBe(true);
  });

  test('a complex number, whose rules apply to its structural form', () => {
    const r = ce.parse('2+3i').replace({
      match: ['Complex', '_a', '_b'],
      replace: ['Pair', '_a', ['Add', '_b', 1]],
    })!;
    expect(r.json).toEqual(['Tuple', 2, 4]);
    expect(r.isCanonical).toBe(true);
  });
});

// A recursive replace in a canonical expression gives the expression that has
// the replacement written in, boxed in its canonical form (CE-3845).
describe('A recursive replace in an operator that holds its operands', () => {
  const recursive = { recursive: true };

  test('the body of a sum', () => {
    const ce = new ComputeEngine();
    const r = ce
      .parse('\\sum_{k=1}^{3} c')
      .replace({ match: 'c', replace: 'd' }, recursive)!;
    expect(r.json).toEqual(['Sum', 'd', ['Limits', 'k', 1, 3]]);
    expect(r.isCanonical).toBe(true);
    ce.assign('d', 5);
    expect(r.evaluate().json).toEqual(15);
  });

  test('the body of an integral', () => {
    const ce = new ComputeEngine();
    const r = ce
      .parse('\\int_0^1 c \\, dx')
      .replace({ match: 'c', replace: ['Add', 'a', 'b'] }, recursive)!;
    expect(r.isCanonical).toBe(true);
    expect(r.json).toEqual(ce.parse('\\int_0^1 a+b \\, dx').json);
    expect(r.evaluate().json).toEqual(['Add', 'a', 'b']);
  });

  test('a bound of an integral', () => {
    const ce = new ComputeEngine();
    const r = ce
      .parse('\\int_0^y t \\, dt')
      .replace({ match: 'y', replace: 2 }, recursive)!;
    expect(r.json).toEqual([
      'Integrate',
      ['Function', ['Block', 't'], 't'],
      ['Limits', 't', 0, 2],
    ]);
    expect(r.isCanonical).toBe(true);
    expect(r.evaluate().json).toEqual(2);
  });

  test('Head and Tail read the replacement as written', () => {
    const ce = new ComputeEngine();
    const rule = { match: 'y', replace: ['Add', 1, 1] as const };
    const head = ce.box(['Head', 'y']).replace(rule, recursive)!;
    expect(head.evaluate().json).toEqual('Add');
    const tail = ce.box(['Tail', 'y']).replace(rule, recursive)!;
    expect(tail.evaluate().json).toEqual(['Sequence', 1, 1]);
  });

  test('an assignment in a block', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Block',
        ['Declare', 't', { str: 'number' }],
        ['Assign', 't', 'y'],
        't',
      ])
      .replace({ match: 'y', replace: 2 }, recursive)!;
    expect(r.isCanonical).toBe(true);
    expect(r.evaluate().json).toEqual(2);
  });

  test('a call that is replaced, visited from right to left', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box(['Sum', ['g', 'c'], ['Limits', 'k', 1, 3]])
      .replace(
        { match: ['g', '_a'], replace: ['Add', '_a', 1, 1] },
        { recursive: true, direction: 'right-left' }
      )!;
    expect(r.json).toEqual(['Sum', ['Add', 'c', 2], ['Limits', 'k', 1, 3]]);
    expect(r.isCanonical).toBe(true);
  });

  test('a call inside Hold keeps a canonical replacement as written', () => {
    const ce = new ComputeEngine();
    const r = ce.box(['Hold', ['f', 3]]).replace(
      {
        match: '_n',
        replace: ce.box(['Add', '_n', 1]),
        condition: ({ _n }) => _n.is(3),
      },
      recursive
    )!;
    expect(r.json).toEqual(['Hold', ['f', ['Add', 3, 1]]]);
    expect(r.isCanonical).toBe(true);
  });

  test('a canonical replacement keeps the function of its calls', () => {
    const ce = new ComputeEngine();
    ce.assign('h', ce.parse('t \\mapsto t + 100'));
    const replace = ce.box(['h', '_a']);
    const e = ce.box(['f', ['g', 'q']]);
    ce.pushScope();
    ce.declare('h', 'function');
    ce.assign('h', ce.parse('t \\mapsto t + 5'));
    const r = e.replace({ match: ['g', '_a'], replace }, recursive)!;
    expect(r.evaluate().json).toEqual(['f', ['Add', 'q', 100]]);
    ce.popScope();
  });

  test('a replacement that calls a function with the name of its holder', () => {
    const ce = new ComputeEngine();
    ce.assign('h', ce.parse('t \\mapsto t + 100'));
    const e = ce.box(['h', ['g', 'x']]);
    ce.pushScope();
    ce.declare('h', 'function');
    ce.assign('h', ce.parse('t \\mapsto t + 5'));
    for (const replace of [['h', '_a'], ce.box(['h', '_a'])]) {
      const r = e.replace({ match: ['g', '_a'], replace } as any, recursive)!;
      expect(r.evaluate().json).toEqual(['Add', 'x', 105]);
    }
    ce.popScope();
  });

  test('a canonical replacement is not captured by a local function', () => {
    const ce = new ComputeEngine();
    ce.assign('h', ce.parse('t \\mapsto t + 100'));
    const replace = ce.box(['h', '_a']);
    const plus5 = ['Function', ['Add', 't', 5], 't'] as const;
    const block = ce.box([
      'Block',
      ['Declare', 'h', { str: 'function' }],
      ['Assign', 'h', plus5],
      ['g', 'q'],
    ]);
    const call = ce.box(['Apply', ['Function', ['g', 'q'], 'h'], plus5]);
    for (const e of [block, call]) {
      const r = e.replace({ match: ['g', '_a'], replace }, recursive)!;
      expect(r.evaluate().json).toEqual(['Add', 'q', 100]);
    }
  });

  test('a local function with the name of a library operator', () => {
    const ce = new ComputeEngine();
    const plus5 = ['Function', ['Add', 't', 5], 't'] as const;
    const block = [
      'Block',
      ['Declare', 'Sin', { str: 'function' }],
      ['Assign', 'Sin', plus5],
      ['g', 'q'],
    ] as const;
    const call = ['Apply', ['Function', ['g', 'q'], 'Sin'], plus5] as const;
    const replace = ce.box(['Sin', '_a']);
    for (const e of [block, call]) {
      const r = ce.box(e).replace({ match: ['g', '_a'], replace }, recursive)!;
      expect(r.evaluate().json).toEqual(['Sin', 'q']);
      const all = ce.box(['ReplaceAll', e, ['Rule', ['g', '_a'], replace]]);
      expect(all.evaluate().json).toEqual(['Sin', 'q']);
    }
  });

  test('a canonical replacement with a block keeps its local variable', () => {
    const ce = new ComputeEngine();
    const block = [
      'Block',
      ['Declare', 'v', { str: 'number' }],
      ['Assign', 'v', '_a'],
      ['Add', 'v', 1],
    ] as const;
    const rule = { match: ['g', '_a'] as const, replace: ce.box(block) };
    const value = (e: any) =>
      ce.box(e).replace(rule, recursive)!.evaluate().json;
    expect(value(['f', ['g', 7]])).toEqual(['f', 8]);
    expect(value(['Add', ['g', 7], 1])).toEqual(9);
    expect(
      ce
        .box(['ReplaceAll', ['f', ['g', 7]], ['Rule', ['g', '_a'], block]])
        .evaluate().json
    ).toEqual(['f', 8]);
  });

  test('a captured part of Hold stays as written', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box(['Hold', ['g', ['f', ['Add', 1, 1]]]])
      .replace({ match: ['g', '_a'], replace: '_a' }, recursive)!;
    expect(r.json).toEqual(['Hold', ['f', ['Add', 1, 1]]]);
    expect(r.isCanonical).toBe(true);
  });

  test('a structural result of a rule function makes the call structural', () => {
    const ce = new ComputeEngine();
    const r = ce.box(['f', 'x']).replace(
      {
        match: 'x',
        replace: () => ce.box(['Add', 1, 1], { form: 'structural' }),
      },
      recursive
    )!;
    expect(r.json).toEqual(['f', ['Add', 1, 1]]);
    expect(r.isCanonical).toBe(false);
  });

  test('a part of a radical', () => {
    const ce = new ComputeEngine();
    const r = ce
      .parse('\\sqrt{2}')
      .replace({ match: 2, replace: ['Add', 1, 2] }, recursive)!;
    expect(r.json).toEqual(['Sqrt', 3]);
    expect(r.isCanonical).toBe(true);
  });

  test('ReplaceAll keeps the replacement of a part of Hold as written', () => {
    const ce = new ComputeEngine();
    const r = ce.box([
      'ReplaceAll',
      ['Hold', ['f', 3]],
      ['Rule', '_n', ['Add', '_n', 1], ['Function', ['Equal', 'n', 3], 'n']],
    ]);
    expect(r.evaluate().json).toEqual(['Hold', ['f', ['Add', 3, 1]]]);
  });
});
