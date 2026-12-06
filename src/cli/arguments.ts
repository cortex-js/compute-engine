import { parseArgs, type ParseArgsConfig } from 'node:util';

import { defaultPoolSize } from '../compute-engine/kernel-pool.js';

import type {
  CheckOptions,
  CliOptions,
  DiagnosticsFormat,
  DocOptions,
  FormatOptions,
  InputFormat,
  McpOptions,
  OutputMode,
} from './types.js';

/**
 * The option table of `parseArgs`. `@types/node` 20, which the VS Code
 * extension uses for its own type check, does not export
 * `ParseArgsOptionsConfig`, so the type is read from `ParseArgsConfig`.
 */
type ParseArgsOptionsConfig = NonNullable<ParseArgsConfig['options']>;

export class CliUsageError extends Error {}

const DEFAULT_TIME_LIMIT = 10_000;
const DEFAULT_DOC_LIMIT = 10;
const DEFAULT_MCP_HOST = '127.0.0.1';
const DEFAULT_MCP_PORT = 8000;
const DEFAULT_MCP_PATH = '/mcp';

export function parseCliArguments(
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env
): CliOptions {
  const parsed = parseOptions(
    args,
    {
      'eval': { type: 'string', short: 'e' },
      'help': { type: 'boolean', short: 'h' },
      'version': { type: 'boolean', short: 'v' },
      'json': { type: 'boolean' },
      'epsil': { type: 'boolean' },
      'latex': { type: 'boolean' },
      'from': { type: 'string' },
      'fancy-symbols': { type: 'boolean' },
      'diagnostics': { type: 'string' },
      'no-color': { type: 'boolean' },
      'time-limit': { type: 'string' },
      'compile': { type: 'boolean' },
      'workers': { type: 'string' },
    },
    true
  );

  const { values, positionals } = parsed;
  const evalSource = typeof values.eval === 'string' ? values.eval : undefined;
  const timeLimit =
    typeof values['time-limit'] === 'string' ? values['time-limit'] : undefined;
  if (positionals.length > 1)
    throw new CliUsageError('Expected at most one Epsil source file.');
  if (evalSource !== undefined && positionals.length > 0)
    throw new CliUsageError('The --eval option cannot be used with a file.');
  const outputs = (['json', 'epsil', 'latex'] as const).filter(
    (x) => values[x] === true
  );
  if (outputs.length > 1)
    throw new CliUsageError(
      'The --json, --epsil and --latex output options are mutually exclusive.'
    );

  const outputMode: OutputMode = outputs[0] ?? 'value';
  // The Unicode notations are a property of the Epsil source output: the
  // value mode prints the engine's own textual form and the JSON mode is
  // MathJSON, so the flag has no effect there and is refused rather than
  // silently ignored.
  if (values['fancy-symbols'] === true && values.epsil !== true)
    throw new CliUsageError('The --fancy-symbols option requires --epsil.');

  const workers = parseWorkers(values.workers);
  // The kernel pool serves the asynchronous evaluation of an interpreted
  // Epsil program. A compiled program and a LaTeX expression do not take
  // that route, so the option is refused there rather than silently ignored.
  if (workers > 0 && values.compile === true)
    throw new CliUsageError(
      'The --workers option cannot be used with --compile.'
    );
  if (workers > 0 && values.from === 'latex')
    throw new CliUsageError(
      'The --workers option cannot be used with "--from latex".'
    );

  return {
    eval: evalSource,
    file: positionals[0],
    help: values.help === true,
    version: values.version === true,
    outputMode,
    inputFormat: parseInputFormat(values.from),
    fancySymbols: values['fancy-symbols'] === true,
    diagnosticsFormat: parseDiagnosticsFormat(values.diagnostics),
    color: values['no-color'] !== true && env.NO_COLOR === undefined,
    timeLimit: parseTimeLimit(timeLimit),
    compile: values.compile === true,
    workers,
  };
}

export function parseCheckArguments(
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env
): CheckOptions {
  const parsed = parseOptions(
    args,
    {
      'eval': { type: 'string', short: 'e' },
      'json': { type: 'boolean' },
      'effects': { type: 'boolean' },
      'no-color': { type: 'boolean' },
    },
    true
  );

  const { values, positionals } = parsed;
  const evalSource = typeof values.eval === 'string' ? values.eval : undefined;
  if (positionals.length > 1)
    throw new CliUsageError('Expected at most one Epsil source file.');
  if (evalSource !== undefined && positionals.length > 0)
    throw new CliUsageError('The --eval option cannot be used with a file.');

  return {
    eval: evalSource,
    file: positionals[0],
    json: values.json === true,
    effects: values.effects === true,
    color: values['no-color'] !== true && env.NO_COLOR === undefined,
  };
}

export function parseFormatArguments(
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  verb = 'Formatting'
): FormatOptions {
  const parsed = parseOptions(
    args,
    {
      'check': { type: 'boolean' },
      'write': { type: 'boolean' },
      'no-color': { type: 'boolean' },
      // `epsil fix` only.
      ...(verb === 'Fixing'
        ? {
            pipes: { type: 'boolean' as const },
            loops: { type: 'boolean' as const },
          }
        : {}),
    },
    true
  );
  const { values, positionals } = parsed;
  const check = values.check === true;
  const write = values.write === true;
  if (check && write)
    throw new CliUsageError(
      'The --check and --write options exclude each other.'
    );
  if (write && positionals.length === 0)
    throw new CliUsageError('The --write option needs a file.');
  // The standard input cannot be rewritten, and it can be read once.
  if (write && positionals.includes('-'))
    throw new CliUsageError(
      'The --write option cannot rewrite the standard input; write ./- for a file named "-".'
    );
  if (positionals.filter((f) => f === '-').length > 1)
    throw new CliUsageError('The standard input can be given once.');
  if (!check && !write && positionals.length > 1)
    throw new CliUsageError(`${verb} several files needs --write or --check.`);
  return {
    files: positionals,
    check,
    write,
    pipes: values.pipes === true,
    loops: values.loops === true,
    color: values['no-color'] !== true && env.NO_COLOR === undefined,
  };
}

export function parseDocArguments(args: readonly string[]): DocOptions {
  const parsed = parseOptions(
    args,
    {
      json: { type: 'boolean' },
      limit: { type: 'string' },
    },
    true
  );

  const { values, positionals } = parsed;
  const query = positionals.join(' ').trim();
  if (query.length === 0)
    throw new CliUsageError(
      'Expected a symbol name or search keywords, e.g. "epsil doc Sin".'
    );

  return {
    query,
    json: values.json === true,
    limit: parseDocLimit(
      typeof values.limit === 'string' ? values.limit : undefined
    ),
  };
}

export function parseMcpArguments(
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env
): McpOptions {
  const parsed = parseOptions(
    args,
    {
      'time-limit': { type: 'string' },
      'transport': { type: 'string' },
      'host': { type: 'string' },
      'port': { type: 'string' },
      'path': { type: 'string' },
      'allow-origin': { type: 'string', multiple: true },
      'auth-token-env': { type: 'string' },
      'workers': { type: 'string' },
    },
    false
  );

  const { values } = parsed;
  const timeLimit = values['time-limit'];
  const transport = parseMcpTransport(values.transport);
  const host = parseMcpHost(values.host);
  const port = parseMcpPort(values.port);
  const path = parseMcpPath(values.path);
  const allowedOrigins = parseMcpOrigins(values['allow-origin']);
  const authToken = parseMcpAuthToken(values['auth-token-env'], env);

  if (
    transport === 'stdio' &&
    (values.host !== undefined ||
      values.port !== undefined ||
      values.path !== undefined ||
      values['allow-origin'] !== undefined ||
      values['auth-token-env'] !== undefined)
  )
    throw new CliUsageError(
      '--host, --port, --path, --allow-origin and --auth-token-env require ' +
        '"--transport streamable-http".'
    );

  if (transport === 'streamable-http' && !isLoopbackHost(host) && !authToken)
    throw new CliUsageError(
      'A non-loopback --host requires --auth-token-env <name>.'
    );

  return {
    timeLimit: parseTimeLimit(
      typeof timeLimit === 'string' ? timeLimit : undefined
    ),
    transport,
    host,
    port,
    path,
    allowedOrigins,
    authToken,
    workers: parseWorkers(values.workers),
  };
}

function parseMcpAuthToken(
  name: unknown,
  env: NodeJS.ProcessEnv
): string | undefined {
  if (name === undefined) return undefined;
  if (typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(name))
    throw new CliUsageError(
      '--auth-token-env must name an environment variable.'
    );
  const token = env[name];
  if (token === undefined || token.length === 0)
    throw new CliUsageError(
      `--auth-token-env ${name} names an empty or undefined variable.`
    );
  if (token.trim() !== token)
    throw new CliUsageError(
      `--auth-token-env ${name} names a value with leading or trailing whitespace.`
    );
  return token;
}

/** Whether `host` names a loopback listener or browser origin. */
export function isLoopbackHost(host: string): boolean {
  const normalized = host.replace(/^\[(.*)\]$/u, '$1').toLowerCase();
  return (
    normalized === 'localhost' ||
    normalized === '::1' ||
    normalized === '0:0:0:0:0:0:0:1' ||
    /^127(?:\.\d{1,3}){3}$/u.test(normalized)
  );
}

function parseMcpTransport(value: unknown): McpOptions['transport'] {
  if (value === undefined || value === 'stdio') return 'stdio';
  if (value === 'streamable-http') return value;
  throw new CliUsageError(
    '--transport must be `"stdio"` or `"streamable-http"`.'
  );
}

function parseMcpHost(value: unknown): string {
  if (value === undefined) return DEFAULT_MCP_HOST;
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.trim() !== value ||
    /[/?#\s]/u.test(value)
  )
    throw new CliUsageError('--host must be a hostname or IP address.');
  return value;
}

function parseMcpPort(value: unknown): number {
  if (value === undefined) return DEFAULT_MCP_PORT;
  if (typeof value !== 'string' || !/^\d+$/u.test(value))
    throw new CliUsageError('--port must be an integer from 0 to 65535.');
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result > 65_535)
    throw new CliUsageError('--port must be an integer from 0 to 65535.');
  return result;
}

function parseMcpPath(value: unknown): string {
  if (value === undefined) return DEFAULT_MCP_PATH;
  if (
    typeof value !== 'string' ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    /[?#\s]/u.test(value)
  )
    throw new CliUsageError(
      '--path must be an absolute URL path without a query or fragment.'
    );
  return value;
}

function parseMcpOrigins(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value))
    throw new CliUsageError('--allow-origin must be an HTTP(S) origin.');
  return value.map((origin) => {
    if (typeof origin !== 'string')
      throw new CliUsageError('--allow-origin must be an HTTP(S) origin.');
    let url: URL;
    try {
      url = new URL(origin);
    } catch {
      throw new CliUsageError(
        `Invalid --allow-origin value: ${JSON.stringify(origin)}.`
      );
    }
    if (
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      url.origin !== origin
    )
      throw new CliUsageError(
        `Invalid --allow-origin value: ${JSON.stringify(origin)}.`
      );
    return origin;
  });
}

function parseDiagnosticsFormat(value: unknown): DiagnosticsFormat {
  if (value === undefined) return 'text';
  if (value === 'text' || value === 'json') return value;
  throw new CliUsageError('--diagnostics must be `"text"` or `"json"`.');
}

function parseDocLimit(value: string | undefined): number {
  if (value === undefined) return DEFAULT_DOC_LIMIT;
  if (!/^\d+$/.test(value) || Number(value) < 1)
    throw new CliUsageError('--limit must be a positive integer.');
  return Math.min(Number(value), 100);
}

function parseInputFormat(value: unknown): InputFormat {
  if (value === undefined || value === 'epsil') return 'epsil';
  if (value === 'latex') return 'latex';
  throw new CliUsageError('The --from option must be `"epsil"` or `"latex"`.');
}

/** The largest value of `--workers`. Each worker is a thread, so a larger
 * value is refused rather than started. */
const MAX_WORKERS = 256;

/** The value of `--workers`: an integer from `0` to `MAX_WORKERS`, `0` (the
 * default) for no kernel pool. `auto` is the default size of a kernel pool
 * (`defaultPoolSize()`: the number of cores minus one, from 1 to 8). */
function parseWorkers(value: unknown): number {
  if (value === undefined) return 0;
  if (value === 'auto') return defaultPoolSize();
  if (typeof value !== 'string' || !/^\d+$/.test(value))
    throw new CliUsageError(
      '--workers must be a non-negative integer or `"auto"`.'
    );
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result > MAX_WORKERS)
    throw new CliUsageError(`--workers must be at most ${MAX_WORKERS}.`);
  return result;
}

function parseTimeLimit(value: string | undefined): number {
  if (value === undefined) return DEFAULT_TIME_LIMIT;
  if (!/^\d+$/.test(value))
    throw new CliUsageError('--time-limit must be a non-negative integer.');

  const result = Number(value);
  if (!Number.isSafeInteger(result))
    throw new CliUsageError('--time-limit is too large.');
  return result;
}

/**
 * Parse `args` strictly against `options`, and report a parse error as a
 * `CliUsageError`.
 *
 * The value of a string option may start with a dash: `-e '-5 % 3'` and
 * `--time-limit -1` give the option the next argument, as `--eval=-5 % 3`
 * does. `parseArgs` alone refuses such a value as ambiguous.
 */
function parseOptions(
  args: readonly string[],
  options: ParseArgsOptionsConfig,
  allowPositionals: boolean
): ReturnType<typeof parseArgs> {
  try {
    return parseArgs({
      args: joinOptionValues(args, options),
      allowPositionals,
      strict: true,
      options,
    });
  } catch (error) {
    throw new CliUsageError(messageFromError(error));
  }
}

/**
 * Write each string option that is followed by its value in a separate
 * argument (`-e X`, `--eval X`) as one argument `--eval=X`, so that
 * `parseArgs` takes `X` as the value even when it starts with a dash. As with
 * getopt, a string option always takes the next argument, also one that
 * names an option: `-e --json` evaluates the program `--json`. An option that
 * is the last argument stays as it is, and `parseArgs` reports the missing
 * value. The arguments after `--` stay as they are. A group of short options
 * that ends with a string option (`-he X`) is not joined, so its value cannot
 * start with a dash.
 */
function joinOptionValues(
  args: readonly string[],
  options: ParseArgsOptionsConfig
): string[] {
  const names = new Map<string, string>();
  for (const [name, option] of Object.entries(options)) {
    if (option.type !== 'string') continue;
    names.set(`--${name}`, name);
    if (option.short !== undefined) names.set(`-${option.short}`, name);
  }

  const result: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') {
      result.push(...args.slice(i));
      break;
    }
    const name = names.get(arg);
    if (name !== undefined && i + 1 < args.length) {
      result.push(`--${name}=${args[i + 1]}`);
      i += 1;
    } else result.push(arg);
  }
  return result;
}

function messageFromError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
