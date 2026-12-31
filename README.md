<div align="center">
    <img alt="Compute Engine. A calculation on graph paper expands 3(x + 2) + 2x to 3x + 6 + 2x and simplifies it to 5x + 6." src="assets/compute-engine.jpg?raw=true"/>
</div>

# Compute Engine

The Compute Engine is a JavaScript and TypeScript library for symbolic math and
numeric evaluation. It parses LaTeX into [MathJSON](https://epsil.dev/math-json/),
a JSON format for mathematical notation, and serializes expressions to LaTeX or
MathASCII.

The engine also runs [Epsil](#epsil-language-and-tools), an experimental language
for scientific computing. Use Epsil from JavaScript, the command line, or an AI
assistant connected through MCP.

[Graph Paper](https://graph-paper.io/) uses the Compute Engine to evaluate
notebook calculations and compile expressions for interactive plots.

[Compute Engine documentation](https://epsil.dev/compute-engine/) ·
[Epsil language guide](https://epsil.dev/)

## Installation

```bash
npm install @cortex-js/compute-engine
```

## Quick Start

```js
import { parse, simplify, evaluate, N } from "@cortex-js/compute-engine";

console.log(JSON.stringify(parse("x + 1").json));
// ["Add","x",1]

simplify("x + x + 1").print();
// 2x + 1

evaluate("\\frac{1}{3} + \\frac{1}{6}").print();
// 1/2

N("\\sqrt{2}").print();
// 1.4142135623730950488
```

These functions use a shared `ComputeEngine` instance created on first use. Use
`getDefaultEngine()` to configure it, or create your own instance for isolated
configurations.

## More JavaScript Examples

### Expanding and Substituting

```js
import { parse, expand } from "@cortex-js/compute-engine";

expand("(x + 1)^2").print();
// x^2 + 2x + 1

const expr = parse("x^2 + 2x + 1");
expr.subs({ x: 3 }).evaluate().print();
// 16
```

### Solving Equations

```js
import { solve, parse } from "@cortex-js/compute-engine";

const roots = solve("x^2 - 5x + 6 = 0", "x");
console.log(roots?.map((root) => root.re).sort((a, b) => a - b));
// [ 2, 3 ]

const system = parse("\\begin{cases}x+y=5\\\\x-y=1\\end{cases}");
const solution = system.solve(["x", "y"]);
console.log(solution.x.json, solution.y.json);
// 3 2
```

### Inspecting Expressions

Use type guards such as `isNumber()`, `isSymbol()`, and `isFunction()` before
accessing specialized properties. Use `sym()` to check a symbol’s name directly.

```js
import { parse, isNumber, isFunction, sym } from "@cortex-js/compute-engine";

const fraction = parse("\\frac{5}{2}");
if (isNumber(fraction)) {
  console.log(fraction.toString(), fraction.isInteger);
  // 5/2 false
}

console.log(sym(parse("x")) === "x");
// true

const sum = parse("2x + 3y");
if (isFunction(sum)) {
  console.log(sum.operator, sum.ops.map((term) => term.toString()));
  // Add [ '2x', '3y' ]
}
```

## Epsil Language and Tools

Epsil translates programs into MathJSON for the Compute Engine to evaluate. From
JavaScript, import `executeEpsil()` from `@cortex-js/compute-engine/epsil`.

```js
import { ComputeEngine, executeEpsil } from "@cortex-js/compute-engine/epsil";

const ce = new ComputeEngine();
const { value } = executeEpsil(ce, `
  let x = 1/2
  if (x < 1) { x + 1 } else { 0 }
`);
console.log(value.toString());
// 3/2
```

### CLI and REPL

The package also installs an `epsil` command:

```sh
# Start an interactive session
npx epsil

# Evaluate source text or a file
npx epsil -e 'Simplify(2 + 2x)'
npx epsil program.epsil

# Epsil programs can also be piped over stdin
printf '1/2 + 1' | npx epsil
```

The interactive session preserves declarations between inputs and supports
persistent history, multiline input, `.load`, `.clear`, `.ast`, and `.time`. Run
`epsil --help` for output formats and execution-limit options.

### MCP Server for AI Assistants

The `epsil` command includes a
[Model Context Protocol](https://modelcontextprotocol.io) server. It gives AI
assistants tools to evaluate, check, parse, and serialize math expressions, along
with library documentation and tested examples. Use the `claude` CLI to add it
to Claude Code.

```sh
claude mcp add epsil -- npx -y @cortex-js/compute-engine mcp
```

For URL-based clients, start the server with Streamable HTTP.

```sh
npx -y @cortex-js/compute-engine mcp --transport streamable-http
```

See the [MCP server guide](https://epsil.dev/mcp/) for ChatGPT setup and
HTTPS deployment options.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for reporting issues, building and testing,
and submitting changes.

## Related Projects

<dl>
  <dt><a href="https://epsil.dev/math-json/">MathJSON</a></dt>
  <dd>A lightweight mathematical notation interchange format</dd>  
  <dt><a href="https://mathlive.io/mathfield/">MathLive</a> (on <a href="https://github.com/arnog/mathlive">GitHub</a>)</dt>
  <dd>A Web Component for math input.</dd>  
</dl>

## Support the Project

- <span style='font-size:1.5em'>🌟</span> Star the GitHub repo (it really helps)
- <span style='font-size:1.5em'>💬</span> Ask questions and give feedback on our
  [Discord server](https://discord.gg/yhmvVeJ4Hd)
- <span style='font-size:1.5em'>📨</span> Drop a line to arno@arno.org

## License

This project is licensed under the [MIT License](LICENSE).
