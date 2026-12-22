import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

function run(source: string) {
  return executeEpsil(new ComputeEngine(), source).value?.toString();
}

describe('CanonicalForm of a quotation', () => {
  test('MathJSON compares the contents of library Hold as syntax', () => {
    const ce = new ComputeEngine();
    for (const assigned of [false, true]) {
      if (assigned) ce.assign('x', 3);
      const form = ['CanonicalForm', ['Hold', ['Add', 'x', 0]]];
      const literal = ['Hold', 'x'];
      expect(ce.box(['Same', form, literal]).evaluate().json).toBe('True');
      expect(ce.box(['Same', literal, form]).evaluate().json).toBe('True');
      expect(ce.box(form).hash).toBe(ce.box(literal).hash);
    }
  });

  test('distinct bindings of the same name matter outside a quotation', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    const outer = ce.symbol('x');
    const quote = ce.box(['Hold', 'x']);
    ce.pushScope();
    try {
      ce.declare('x', 'integer');
      const inner = ce.symbol('x');
      const innerQuote = ce.box(['Hold', 'x']);
      expect(outer.isSame(inner)).toBe(false);
      expect(quote.isSame(innerQuote)).toBe(false);
      expect(innerQuote.isSame(quote)).toBe(false);
      expect(ce.box(['Same', quote, innerQuote]).evaluate().json).toBe('True');
      expect(
        ce.box(['Same', ['List', quote], ['List', innerQuote]]).evaluate().json
      ).toBe('True');
      expect(quote.hash).toBe(innerQuote.hash);
    } finally {
      ce.popScope();
    }
  });

  test('preserves the name until release, through MathJSON and LaTeX', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 3);
    for (const expr of [
      ce.box(['CanonicalForm', ['Hold', ['Add', 'x', 0]]]),
      ce.parse(
        String.raw`\operatorname{CanonicalForm}(\operatorname{Hold}(x+0))`
      ),
    ]) {
      expect(expr.evaluate().json).toEqual(['Hold', 'x']);
      expect(ce.box(['ReleaseHold', expr]).evaluate().json).toBe(3);
    }
    expect(run('let x=3\ncanonicalForm(Hold(x+0)) === Hold(x)')).toBe('True');
    expect(run('let x=3\ncanonicalForm(Hold(x+0)) === Hold(3)')).toBe('False');
  });

  test('selected forms respect nested quotations', () => {
    const ce = new ComputeEngine();
    const nested = ['Hold', ['Add', 1, 'x']];
    for (const form of ['Order', 'Add']) {
      expect(ce.box(['CanonicalForm', ['Hold', nested], form]).json).toEqual([
        'Hold',
        nested,
      ]);
    }
    expect(run('canonicalForm(Hold(1+x), "Order")')).toBe('Hold(x + 1)');
    expect(run('function Hold(v) { v+5 }\ncanonicalForm(Hold(2+1))')).toBe('8');
  });

  test('a computed quotation can supply the input', async () => {
    const ce = new ComputeEngine();
    ce.assign('h', ce.hold(['Add', 'x', 0]));
    const expr = ce.box(['CanonicalForm', ['Evaluate', 'h']]);
    expect(expr.evaluate().json).toEqual(['Hold', 'x']);
    expect((await expr.evaluateAsync()).json).toEqual(['Hold', 'x']);
    expect(run('let h=Hold(1+x)\ncanonicalForm(evaluate(h), "Order")')).toBe(
      'Hold(x + 1)'
    );
  });

  test('qualified calls preserve the same quotation boundaries', async () => {
    expect(run('let x=3\ncanonicalForm(std::Hold(x+0))')).toBe('Hold(x)');
    expect(run('let h=Hold(x+0)\ncanonicalForm(std::evaluate(h))')).toBe(
      'Hold(x)'
    );
    const ce = new ComputeEngine();
    ce.assign('h', ce.hold(['Add', 'x', 0]));
    const provider = ['Apply', ['Module', 'Evaluate'], 'h'];
    const call = ce.box(['CanonicalForm', provider]);
    expect((await call.evaluateAsync()).json).toEqual(['Hold', 'x']);
    const nested = ['Apply', ['Module', 'Hold'], ['Add', 1, 'x']];
    expect(ce.box(['CanonicalForm', ['Hold', nested], 'Order']).json).toEqual([
      'Hold',
      nested,
    ]);
  });

  test('only the explicit provider runs, exactly once', () => {
    const setup = 'let n=0\nfunction tick() scope { n=n+1; n }\n';
    expect(run(setup + 'let h=canonicalForm(Hold(tick()+0))\n(h,n)')).toBe(
      '(Hold(tick()), 0)'
    );
    expect(
      run(
        setup +
          'function f() scope { tick(); Hold(x+0) }\n' +
          'let h=canonicalForm(evaluate(f()))\n(h,n)'
      )
    ).toBe('(Hold(x), 1)');
  });
});
