// This is the root of the package for the Epsil language.
// It includes everything that's needed to parse, serialize and execute Epsil.

export * from './math-json/types.js';

// export { Expression } from './public';

//
// 1/ Compute Engine
//
export { ComputeEngine } from './compute-engine.js';

//
// 2/ The Epsil language
//
export { compileHostProgram } from './epsil/host-program.js';
export type {
  HostProgramCompilation,
  HostProgramEnvironment,
  HostProgramOptions,
  HostProgramOutcome,
  HostProgramSite,
} from './epsil/host-program.js';
export { parseEpsil } from './epsil/parse-epsil.js';
export { islandParser } from './epsil/latex-islands.js';
export type { IslandParser } from './epsil/latex-islands.js';
export { serializeEpsil } from './epsil/serialize-epsil.js';
export { formatEpsil } from './epsil/format-epsil.js';
export type {
  FormatEpsilOptions,
  FormatEpsilResult,
} from './epsil/format-epsil.js';
export { fixEpsil, epsilIdioms } from './epsil/fix-epsil.js';
export type {
  EpsilIdiom,
  EpsilIdiomsOptions,
  FixEpsilOptions,
  FixEpsilResult,
} from './epsil/fix-epsil.js';
export type { EpsilNumberFormat } from './epsil/serialize-epsil.js';
export {
  applyEpsilAsync,
  executeEpsil,
  executeEpsilAsync,
} from './epsil/execute-epsil.js';
export {
  binderSitesOf,
  resolveLibraryNames,
} from './epsil/resolve-library-names.js';
export type { BinderSite, ProgramDeclaration } from './epsil/occurrences.js';
export { epsilProgramSites } from './epsil/program-sites.js';
export { programInterface } from './epsil/program-interface.js';
export type {
  ProgramExport,
  ProgramImport,
  ProgramInterface,
} from './epsil/program-interface.js';
export {
  createEpsilModuleChecker,
  createEpsilModuleSession,
  epsilModuleExports,
} from './epsil/modules.js';
export type {
  EpsilModuleChecker,
  EpsilModuleExports,
  EpsilModuleHost,
  EpsilModulePreparation,
  EpsilModulePrepareOptions,
  EpsilModuleResolution,
  EpsilModuleSession,
  EpsilModuleSessionOptions,
} from './epsil/modules.js';
export type {
  EpsilNameSite,
  EpsilProgramSites,
  EpsilSiteBinding,
  EpsilStatementSites,
} from './epsil/program-sites.js';
export { checkEpsil } from './epsil/check-epsil.js';
export { epsilDiagnosticMessage } from './epsil/diagnostic-message.js';
export { epsilCompletions } from './epsil/completion.js';
export type {
  EpsilCompletionItem,
  EpsilCompletions,
} from './epsil/completion.js';
export { epsilInlayHints } from './epsil/inlay-hints.js';
export type { EpsilInlayHint } from './epsil/inlay-hints.js';
export { epsilSignatureHelp } from './epsil/signature-help.js';
export type {
  EpsilSignature,
  EpsilSignatureHelp,
  EpsilSignatureParameter,
} from './epsil/signature-help.js';
export { epsilDefinition, epsilHover } from './epsil/hover.js';
export type { EpsilDefinition, EpsilHover } from './epsil/hover.js';
export { epsilDebugStatements } from './epsil/debug-statements.js';
export type { EpsilDebugStatementSite } from './epsil/debug-statements.js';
export type { CheckEpsilResult } from './epsil/check-epsil.js';
export {
  canonicalLibraryName,
  epsilLibraryNames,
  epsilNameOf,
} from './epsil/library-names.js';
export type {
  ApplyEpsilAsyncOptions,
  ExecuteEpsilOptions,
  ExecuteEpsilAsyncOptions,
  ExecuteEpsilResult,
  EpsilTopValue,
  EpsilTopFunction,
  EpsilStatementReport,
} from './epsil/execute-epsil.js';
export type {
  EpsilDebugHooks,
  EpsilDebugStatement,
} from './compute-engine/types-debug.js';
export type { CancellationCause } from './common/interruptible.js';

export const version = '{{SDK_VERSION}}';
