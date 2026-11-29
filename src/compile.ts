// Entry point for the `@cortex-js/compute-engine/compile` sub-path.
// The compilation of mathematical expressions.

export const version = '{{SDK_VERSION}}';

// The compile() function — takes an Expression and produces code
export {
  compile,
  canCompile,
} from './compute-engine/compilation/compile-expression.js';
export type { CanCompileResult } from './compute-engine/compilation/compile-expression.js';

// The references of a compile result (the option `references`): the key of
// the literal of a function value, and the error of a stale reference.
export {
  functionLiteralKey,
  StaleReferenceError,
} from './compute-engine/compilation/references.js';

// Types
export type {
  CompilationOptions,
  CompilationResult,
  ComplexResult,
  RunnerListInput,
  CompiledColor,
  CompiledColorSpace,
  CompiledReference,
  CompiledValue,
  CompiledRunner,
  ExpressionRunner,
  LambdaRunner,
  CompileDiagnostic,
  CompileDiagnosticKind,
  ParallelLoopFallbackReason,
  StorageHint,
  StorageKind,
} from './compute-engine/compilation/types.js';
