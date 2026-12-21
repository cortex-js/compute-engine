import { ProgramFrame, type Binding } from '../../src/epsil/program-frame.js';

describe('Epsil program frames', () => {
  const a: Binding = { kind: 'real', name: 'a' };
  const f: Binding = {
    kind: 'function',
    name: 'f',
    node: ['Function', 'a'],
    dependencies: [a],
  };

  test('replaying a declaration preserves links until its identity changes', () => {
    const frame = new ProgramFrame();
    frame.publish(f);
    expect(() => frame.read(a)).toThrow('uninitialized');
    frame.write(a, 3);
    frame.write(a, 5);
    frame.validate([a, f]);
    expect(frame.read(a)).toBe(5);
    frame.publish({ ...f, node: ['Function', 7], dependencies: [] });
    expect(() => frame.validate([f])).toThrow('stale');
  });

  test('forks retain shadowed captures and isolate subsequent writes', () => {
    const frame = new ProgramFrame();
    const shadow = { ...a };
    frame.write(a, 0);
    frame.publish(f);
    frame.write(shadow, 42);
    const copy = frame.fork();
    copy.validate([shadow, f]);
    expect([...copy.bindings()]).toEqual([shadow, f]);
    expect(() => copy.validate([a])).toThrow('stale');
    expect(copy.read(a)).toBe(0);
    copy.write(shadow, 11);
    expect(copy.read(shadow)).toBe(11);
    expect(frame.read(shadow)).toBe(42);
  });
});
