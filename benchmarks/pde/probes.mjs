// Diagnostic edits to the two printed fixtures only. Keep the public wrapper,
// tick loops and output contract. These are timing controls, not IR rules.
function edit(text, pattern, count, replacement) {
  if ([...text.matchAll(pattern)].length !== count)
    throw Error('Unexpected emission for ' + pattern);
  return text.replace(pattern, replacement);
}

export function probe(kind, make, text) {
  const heat = text.includes('_thetaMethod =');
  if (['reuse', 'clear', 'combined'].includes(kind)) {
    make = make.map(original => {
      let scratch;
      return (x, n, output) => {
        if (output) return original(x, n, output);
        if (scratch?._count !== n) scratch = original(x, n);
        else if (kind === 'clear') scratch._cells.fill(0);
        return scratch;
      };
    });
  }
  if (kind === 'checks' || kind === 'combined') {
    text = guardProbe('indices', text);
    if (heat) text = guardProbe('agree', text);
  }
  if (kind === 'locals' || kind === 'combined') {
    // Optimistic control for the remaining host-visible fallback.
    text = edit(text, /\(v\d+_prev_boxed \? \(\+v\d+\._cells\[[^\]]+\]\) : \(\+(v\d+_prev)\)\)/g,
      3, '$1');
  }
  return [make, text];
}

// Isolate output storage while keeping the production allocation path.
// The ticks control is for unbudgeted calls only.
export function copyProbe(kind, text) {
  const fill = /(_SYS\.arrays\.make\[\d+\]\(0, v\d+), true\)/g;
  const fast = /  if \(!\('_store' in (v\d+)\)\) return \1\._cells;\n/g;
  if (kind !== 'plainCopy') text = edit(text, fill, 1, '$1)');
  if (kind === 'typed') {
    // Only the heat fixture consumes the list internally with indexed reads.
    if (!text.includes('_thetaMethod =')) throw Error('Cannot expose a typed array');
    return text;
  }
  text = edit(text, fast, 1, '');
  if (kind === 'copy' || kind === 'plainCopy') return text;
  return edit(text, /const v\d+ = (v\d+)\._count;\n[^]*?return v\d+;/g, 1,
    (copy, array) => {
      if (kind === 'ticks')
        return edit(copy, /_SYS\.tick\([^)]+\), /g, 1, '');
      const k = copy.match(/for \(let (v\d+)_b/)[1];
      return edit(copy, /\(\+v\d+\._cells\[[^\]]+\]\)/g, 1,
        '(+' + array + '._cells[' + k + '])');
    });
}

// Give each diagnostic the same wrapper around the production maker.
// In check mode poison reused cells and count distinct buffers per call.
export function scratchProbe(kind, sys) {
  const seen = new Set();
  let fills = 0;
  const make = sys.arrays.make.map(original => (x, n, output, slot) => {
    if (!slot) return original(x, n, output);
    if (kind === 'fresh') slot = undefined;
    else if (kind === 'zero') slot.cells?.fill(0);
    else if (kind === 'poison') {
      if ((fills < 2) !== (slot.cells === undefined))
        throw Error('Expected fresh slots only on the first step');
      slot.cells?.fill(NaN);
    }
    const a = original(x, n, output, slot);
    if (kind === 'poison') {
      seen.add(a._cells);
      if (++fills === 20) {
        if (seen.size !== 2) throw Error('Expected two work buffers');
        seen.clear();
        fills = 0;
      }
    }
    return a;
  });
  return Object.create(sys, { arrays: { value: { ...sys.arrays, make } } });
}

// These inputs have positive indices and compatible dimensions. Apply
// each edit to the compiler output with the ordinary makers and scratch.
export function guardProbe(kind, text) {
  if (kind === 'lists' || kind === 'indices')
    text = edit(text, /_at\((v\d+), (\w+)\)/g, 2, '$1[$2 - 1]');
  if (kind === 'cells' || kind === 'indices')
    text = edit(text, /\[(\w+) > 0 \? \1 - 1 : v\d+\._cells.length \+ \1\]/g, 13, '[$1 - 1]');
  if (kind === 'agree')
    text = edit(text, /_agree\(\w+, \w+\)/g, 2, '0');
  return text;
}

// Isolated benchmark bundles only. The omissions would break host hooks,
// budgets and state tracking in a general runner.
export function omitProbe(mode, source) {
  if (mode === '--omit-guards')
    return edit(source, /(function privateRealCells\([^{}]*?\) \{)\s*if \(\s*ce\.arrayAllocation[^;{}]*\)\s*return undefined;/g, 1, '$1');
  if (mode === '--omit-tracking')
    return edit(source, /  nextSerial\(ce\);\n  noteObjectConstructed\(ce\);\n  return \{ _cells: cells,/g, 1,
      '  return { _cells: cells,');
  if (mode === '--omit-before')
    return edit(source, /before\?\.\(\);\s*if \(local\)/g, 1, 'if (local)');
  if (mode === '--omit-after')
    return edit(source, /sync\?\.after\(\);\s*return cells;/g, 1, 'return cells;');
  if (mode === '--omit-event')
    return edit(source, /ce\._noteStateEvent\(\{ kind: 'object-store' \}\);/g, 1, '');
  if (mode === '--omit-boundary')
    return omitProbe('--omit-after', omitProbe('--omit-before', source));
  throw Error('Unknown omission');
}
