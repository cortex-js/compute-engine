import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Reuse the actual scheduler and legality checks for every round.
export const plugin = {
  name: 'licm',
  setup(b) {
    b.onLoad({ filter: /compilation\/ir\/passes\.ts$/ }, ({ path }) => {
      let text = readFileSync(path, 'utf8');
      function change(anchor, sub) {
        if (text.split(anchor).length !== 2)
          throw Error('Pass source changed: ' + anchor);
        text = text.replace(anchor, sub);
      }
      change(
        'n > Math.min(INLINE_SIZE, budget.left)',
        "n > Math.min(globalThis.policy==='inline128' || (globalThis.policy==='target' && /_(beam|cdfOf)$/.test(i.fn)) ? 128 : INLINE_SIZE, budget.left)"
      );
      change(
        'if (!passChecksOn())',
        'if (!passChecksOn() && !globalThis.studyChecks)'
      );
      change(
        'if (options.invariants)',
        `
      if (options.invariants && round===0 &&
          (globalThis.policy==='arms' || globalThis.policy==='summary' || globalThis.policy==='beam'))
        changed = run('experiment',experiment) || changed;
      if (options.invariants && globalThis.policy!=='off')`
      );
      change(
        'const variant = new Set<V>(body.params);',
        `
      if (globalThis.policy==='guaranteed' && (!runs || counted || pureOnly ||
          (loop.k==='loop' && (loop.window || loop.exit!==undefined)))) return [];
      const wanted = globalThis.policy==='costly' && demanded(p,body);
      const variant = new Set<V>(body.params);`
      );
      change(
        'const free = !readsValue(p, x, inBody);',
        'const free = (!wanted || wanted.has(x)) && !readsValue(p, x, inBody);'
      );
      change(
        'if (moved.length > 0) {',
        `if (moved.length > 0) {
      if (globalThis.motionStats) globalThis.motionStats.moves+=moved.length;`
      );
      return {
        loader: 'ts',
        contents:
          'import {demanded,experiment} from ' +
          JSON.stringify(resolve('benchmarks/licm/policies.mjs')) +
          ';\n' +
          text,
      };
    });
  },
};
