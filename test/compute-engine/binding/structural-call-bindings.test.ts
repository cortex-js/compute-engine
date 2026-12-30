import { ComputeEngine } from '../../../src/compute-engine.js';
import { executeEpsil, executeEpsilAsync } from '../../../src/epsil.js';

describe('A structural call keeps the scope of its head', () => {
  test.each(['sync', 'async'])('a capture keeps nested calls (%s)', async (mode) => {
    for (const body of ['g(y)', 'cos(g(y))', '2*g(y)']) {
      const ce = new ComputeEngine();
      const source = `function takePart(u, g) { match u { sin(a) => a } }
let r = takePart(sin(${body}), z => z^2)
[r === ${body}, r - (${body}), takePart(sin(g(y)), z => z^2) === y^2]`;
      const result = mode === 'sync'
        ? executeEpsil(ce, source)
        : await executeEpsilAsync(ce, source);
      expect(result.value.json).toEqual(['List', 'True', 0, 'False']);
    }
  });

  test('only a new call sees a local definition', () => {
    const ce = new ComputeEngine();
    const call = ce.expr(['g', 'y']);
    const subject = ce.expr(['Sin', call]);
    ce.pushScope();
    try {
      ce.assign('g', ['Function', ['Square', 'z'], 'z']);
      expect(ce.expr(['g', 'y']).evaluate().toString()).toBe('y^2');
      expect(subject.structural.canonical.isSame(subject)).toBe(true);
      expect(subject.match(['Sin', '_a'])?._a.evaluate().isSame(call)).toBe(true);
    } finally {
      ce.popScope();
    }
  });
});
