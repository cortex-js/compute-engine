import { readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { epsilValueText } from '../../src/cli/format';
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { parseEpsil } from '../../src/epsil/parse-epsil';

const DOCS_DIR = join(__dirname, '../../src/epsil/docs');
// The pages: the top-level documents and the generated per-category
// reference pages under `reference/`. A `reference/<category>.intro.md`
// is the hand-written introduction the generator splices into that
// category's page, not a page of its own: its Epsil blocks are tested
// through the generated page.
const DOC_FILES = [DOCS_DIR, join(DOCS_DIR, 'reference')].flatMap((dir) =>
  readdirSync(dir)
    .filter((name) => name.endsWith('.md') && !name.endsWith('.intro.md'))
    .sort()
    .map((name) => join(dir, name))
);

type EpsilBlock = {
  file: string;
  language: 'epsil' | 'epsil-live';
  line: number;
  source: string;
  expectsDiagnostics: boolean;
  expectedOutput?: string;
};

function extractEpsilBlocks(file: string): EpsilBlock[] {
  const markdown = readFileSync(file, 'utf8');
  const blocks: EpsilBlock[] = [];
  const pattern = /```(epsil(?:-live)?)\n([\s\S]*?)\n```/g;

  for (const match of markdown.matchAll(pattern)) {
    const offset = match.index ?? 0;
    const prefix = markdown.slice(0, offset);
    const previousLine = prefix.trimEnd().split('\n').at(-1) ?? '';
    blocks.push({
      file,
      language: match[1] as EpsilBlock['language'],
      line: prefix.split('\n').length,
      source: match[2],
      expectsDiagnostics:
        previousLine.trim() === '<!-- epsil-test: expect-diagnostics -->',
      expectedOutput: [...match[2].matchAll(/^\/\/ ➔ (.+)$/gm)].at(-1)?.[1],
    });
  }

  return blocks;
}

function displayBlock(block: EpsilBlock): string {
  return `${basename(block.file)}:${block.line}`;
}

function routeKey(route: string): string {
  const withoutFragment = route.split('#', 1)[0];
  if (withoutFragment === '/') return withoutFragment;
  return withoutFragment.replace(/\/$/, '');
}

function headingSlug(heading: string): string {
  // An explicit `{#anchor}` attribute wins, as it does in Docusaurus.
  const explicit = heading.match(/\{#([^}\s]+)\}\s*$/);
  if (explicit) return explicit[1];

  return heading
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[`*_~]/g, '')
    .replace(/[^\p{Letter}\p{Number}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
}

function createExecutionEngine(): ComputeEngine {
  const ce = new ComputeEngine();
  // Keep documented print/input examples independent of the host terminal.
  ce.effects = {
    console: { log: () => undefined, readLine: () => undefined },
  };
  return ce;
}

function executeBlock(
  ce: ComputeEngine,
  block: EpsilBlock
): ReturnType<typeof executeEpsil> {
  return executeEpsil(ce, block.source, {
    url: displayBlock(block),
    parseLatex: (latex) => ce.parse(latex).json,
  });
}

function normalizeOutput(output: string): string {
  return output.replace(/\s+/g, '');
}

describe('EPSIL DOCUMENTATION', () => {
  const blocks = DOC_FILES.flatMap(extractEpsilBlocks);

  test('frontmatter slugs are unique and Epsil links resolve', () => {
    const routes = new Map<string, string>();

    for (const file of DOC_FILES) {
      const markdown = readFileSync(file, 'utf8');
      const slug = markdown.match(/^slug:\s*(\S+)\s*$/m)?.[1];
      expect(slug).toBeDefined();

      const key = routeKey(slug!);
      expect(routes.get(key)).toBeUndefined();
      routes.set(key, file);
    }

    const failures: string[] = [];
    const linkPattern =
      /(?:\]\(|<ReadMore\s+path=")(\/epsil\/[^)"\s]*)(?:\)|")/g;

    for (const file of DOC_FILES) {
      const markdown = readFileSync(file, 'utf8');
      for (const match of markdown.matchAll(linkPattern)) {
        const target = match[1];
        const [route, fragment] = target.split('#', 2);
        const targetFile = routes.get(routeKey(route));
        if (targetFile === undefined) {
          failures.push(`${basename(file)}: missing route ${route}`);
          continue;
        }

        if (fragment === undefined || fragment.length === 0) continue;
        const targetMarkdown = readFileSync(targetFile, 'utf8');
        const headings = [
          ...targetMarkdown.matchAll(/^#{1,6}\s+(.+?)\s*$/gm),
        ].map((heading) => headingSlug(heading[1]));
        if (!headings.includes(fragment)) {
          failures.push(
            `${basename(file)}: missing anchor ${target} in ${basename(
              targetFile
            )}`
          );
        }
      }
    }

    expect(failures).toEqual([]);
  });

  test('all Epsil code fences parse unless marked as diagnostic examples', () => {
    const failures: string[] = [];
    // Parsing a block leaves nothing in the engine that changes the parse of
    // another block, so the blocks share one engine.
    const ce = new ComputeEngine();

    for (const block of blocks) {
      let diagnostics: ReturnType<typeof parseEpsil>[1];
      try {
        [, diagnostics] = parseEpsil(block.source, displayBlock(block), {
          parseLatex: (latex) => ce.parse(latex).json,
        });
      } catch (error) {
        if (block.expectsDiagnostics) continue;
        failures.push(`${displayBlock(block)}: ${String(error)}`);
        continue;
      }

      const errors = diagnostics.filter(
        (diagnostic) => diagnostic.severity === 'error'
      );
      if (block.expectsDiagnostics) {
        // A block that parses can show a diagnostic of the static check
        // (`[[1, 2], [3, 4]] + [[1, 2, 3], [4, 5, 6]]`), reported when it
        // runs.
        if (
          errors.length === 0 &&
          !executeBlock(createExecutionEngine(), block).diagnostics.some(
            (d) => d.severity === 'error'
          )
        )
          failures.push(`${displayBlock(block)}: expected a diagnostic`);
      } else if (errors.length > 0) {
        failures.push(
          `${displayBlock(block)}: ${errors
            .map((diagnostic) => JSON.stringify(diagnostic.message))
            .join(', ')}`
        );
      }
    }

    expect(failures).toEqual([]);
  });

  test('live blocks and complete examples execute independently', () => {
    const executable = blocks.filter(
      (block) =>
        block.language === 'epsil-live' ||
        basename(block.file) === 'examples.md' ||
        basename(block.file) === 'library.md' ||
        basename(dirname(block.file)) === 'reference' ||
        basename(block.file) === 'style.md' ||
        basename(block.file) === 'for-agents.md' ||
        basename(block.file) === 'from-python.md' ||
        basename(block.file) === 'from-mathematica.md'
    );
    const failures: string[] = [];
    const sharedEngine = createExecutionEngine();

    for (const block of executable) {
      if (block.expectsDiagnostics) continue;
      // Type and protocol declarations and module operations can change
      // engine registries that survive popScope().
      const ce =
        /\b(?:type|protocol|import|export|declare(?:Type|SumType|Protocol|Conformance)?)\b/i.test(
          block.source
        )
          ? createExecutionEngine()
          : sharedEngine;
      if (ce === sharedEngine) ce.pushScope();
      try {
        const result = executeBlock(ce, block);

        if (result.diagnostics.length > 0) {
          failures.push(
            `${displayBlock(block)}: ${result.diagnostics
              .map((diagnostic) => JSON.stringify(diagnostic.message))
              .join(', ')}`
          );
        }

        const expected = block.expectedOutput;
        if (
          expected === undefined ||
          expected.includes('≈') ||
          expected.includes('…')
        )
          continue;

        let actual = epsilValueText(result.value);
        if (actual.includes('...') && expected.trim().startsWith('[')) {
          actual = `[${[...result.value.each()]
            .map((item) => epsilValueText(item))
            .join(',')}]`;
        }

        if (normalizeOutput(actual) !== normalizeOutput(expected)) {
          failures.push(
            `${displayBlock(block)}: expected ${JSON.stringify(
              expected
            )}, received ${JSON.stringify(actual)}`
          );
        }
      } finally {
        if (ce === sharedEngine) ce.popScope();
      }
    }

    expect(failures).toEqual([]);
  });
});
