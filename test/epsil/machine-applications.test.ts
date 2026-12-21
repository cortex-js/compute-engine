import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComputeEngine } from '../../src/compute-engine.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';

describe('Standalone machine applications', () => {
  test.each([
    ['graph-algorithms', 64],
    ['bioinformatics', 42],
    ['calendar-and-scheduling', 89],
    ['monkey-interpreter', 30],
    ['text-and-data', 47],
    ['data-structures', 56],
    ['logic-and-sets', 120],
    ['orbital-mechanics', 56],
    ['hashes-and-ciphers', 40],
    ['error-correcting-codes', 83],
  ] as const)('%s runs twice without boxing or logging failures', (name, count) => {
    const source = readFileSync(join(__dirname, 'applications', name + '.epsil'), 'utf8');
    const result = compileEpsil(source, { structured: true });
    if (result.kind !== 'compiled') throw Error(result.message);
    expect(result.program.services).toEqual(['log']);
    const box = jest.spyOn(ComputeEngine.prototype, 'box');
    try {
      const log = jest.fn();
      const entry = result.program.link({ log });
      for (let i = 0; i < 2; i++)
        expect(entry.run()).toBe(count + ' passed, 0 failed');
      expect(log).not.toHaveBeenCalled();
      expect(box).not.toHaveBeenCalled();
    } finally {
      box.mockRestore();
    }
  });
});
