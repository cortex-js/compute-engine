import {
  CodeActionKind,
  CompletionItemKind,
  createConnection,
  DiagnosticSeverity,
  DidChangeConfigurationNotification,
  DocumentHighlightKind,
  InlayHintKind,
  InsertTextFormat,
  LSPErrorCodes,
  MarkupKind,
  ProposedFeatures,
  ResponseError,
  SymbolKind,
  TextDocuments,
  TextDocumentSyncKind,
  type CodeAction,
  type CompletionItem,
  type CompletionList,
  type Diagnostic,
  type DocumentHighlight,
  type DocumentSymbol,
  type InitializeParams,
  type InitializeResult,
  type InlayHint,
  type Location,
  type Range,
  type SignatureHelp,
  type SymbolInformation,
  type TextEdit,
  type WorkspaceEdit,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve as resolvePath } from 'node:path';

// The engine is bundled from source: esbuild resolves the repo's
// `.js`-suffixed TypeScript imports the same way the repo's own build does.
import { checkSource, parseSource } from '../../src/cli/check.js';
import { nodeModuleHost } from '../../src/cli/module-host.js';
import type { ImportResolver } from '../../src/compute-engine/global-types.js';
import type { EffectSummary } from '../../src/epsil/static-diagnostics.js';
import { describeName } from '../../src/cli/doc.js';
import {
  diagnosticToJson,
  sourceLocation,
  type JsonDiagnostic,
} from '../../src/cli/format.js';
import { compile } from '../../src/compute-engine/compilation/compile-expression.js';
import {
  ComputeEngine,
  createEpsilModuleChecker,
  type EpsilModuleChecker,
  type EpsilModuleHost,
  epsilCompletions,
  epsilIdioms,
  epsilSignatureHelp,
  formatEpsil,
  type EpsilIdiom,
  resolveLibraryNames,
  type EpsilCompletionItem,
} from '../../src/epsil.js';
import type { MathJsonExpression } from '../../src/math-json/types.js';
import {
  operand,
  operands,
  operator,
  stringValue,
  symbol,
} from '../../src/math-json/utils.js';
import { parseType } from '../../src/common/type/parse.js';
import { isValidTypeName } from '../../src/common/type/utils.js';
import { isReservedTypeName } from '../../src/common/type/instantiate.js';
import {
  definitionSitesByOffset,
  type DefinitionSite,
} from '../../src/epsil/definition-sites.js';
import {
  documentBindings,
  isNameVisibleAt,
  occurrenceAt,
  protocolFunctionMembers,
  unresolvedLabels,
  type BindingGroup,
  type BindingKind,
  type Occurrence,
  type ProtocolFunctionMember,
  type ProtocolMemberDeclaration,
} from '../../src/epsil/occurrences.js';
import {
  binderSitesOf,
  definedOutsideProgram,
  namesOfSource,
} from '../../src/epsil/resolve-library-names.js';
import { canonicalLibraryName } from '../../src/epsil/library-names.js';
import { ERROR_EXPLANATIONS } from '../../src/epsil/error-explanations.js';
import { HARD_RESERVED_WORDS } from '../../src/epsil/reserved-words.js';
import type { ParsingDiagnostic } from '../../src/epsil/diagnostics.js';
import { tokenize } from '../../src/epsil/lexer.js';
import { epsilHover } from '../../src/epsil/hover.js';
import { epsilInlayHints } from '../../src/epsil/inlay-hints.js';
import type { Token } from '../../src/epsil/tokens.js';

/** Idle time before a modified document is re-checked. */
const DEBOUNCE_MS = 300;

// `createConnection()` picks its transport from the command line
// (`--node-ipc`, `--stdio`, `--socket=…`), so the same bundle serves the
// VS Code client and a plain stdio harness.
const connection = createConnection(ProposedFeatures.all);
const documents = new TextDocuments(TextDocument);

let hasConfigurationCapability = false;
let hasRelatedInformationCapability = false;
let hasCodeDescriptionCapability = false;
let hasHierarchicalSymbolCapability = false;
let hasInsertReplaceCapability = false;
let hasSnippetCapability = false;
let hasNoActiveParameterCapability = false;
let diagnosticsEnabled = true;

/** Where the extended error explanations are hosted — one section per
 * documented code, anchored by the code itself. The page is generated from
 * `ERROR_EXPLANATIONS` (the registry behind `epsil doc <code>`) into
 * `src/epsil/docs/errors.md` by `npm run doc`, so the link target and the
 * CLI print the same text. */
const ERROR_DOCS_URL = 'https://epsil.dev/errors/';

/** Pending debounce timer, per document URI. */
const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** Newest document version scheduled or validated, per document URI. */
const pendingVersion = new Map<string, number>();

/** A published diagnostic paired with its source fixits (absolute offsets
 * into the text that was checked), kept so `onCodeAction` can serve them as
 * quick fixes. */
type PublishedEntry = {
  diagnostic: Diagnostic;
  start: number;
  end: number;
  fixits: { start: number; end: number; value: string }[];
  /** The renderer's notes, kept structured so the hover can render them as
   * markdown. They are deliberately NOT part of `Diagnostic.message`, which
   * stays a one-line headline on the plain-text surfaces (see `toEntry`). */
  notes: NonNullable<JsonDiagnostic['notes']>;
};
/** The entries behind the last publish, per document URI, stamped with the
 * document version they were computed from — a version mismatch means the
 * offsets no longer apply. `effects` maps the source offset of a top-level
 * function's name to the effects the check inferred for it, read by the
 * hover of that name. */
const published = new Map<
  string,
  {
    version: number;
    entries: PublishedEntry[];
    effects: Map<number, EffectSummary>;
  }
>();

connection.onInitialize((params: InitializeParams): InitializeResult => {
  hasConfigurationCapability =
    params.capabilities.workspace?.configuration === true;
  // A diagnostic's notes may point at a SECOND place in the file (the
  // definition of the function whose call failed). A client that supports
  // related information gets those as navigable entries; one that does not
  // gets them folded into the message, so the explanation is never lost.
  hasRelatedInformationCapability =
    params.capabilities.textDocument?.publishDiagnostics?.relatedInformation ===
    true;
  // A client with this capability renders a diagnostic's code as a link to
  // `codeDescription.href` (VS Code shows it as the clickable code in the
  // pop-over and the Problems panel).
  hasCodeDescriptionCapability =
    params.capabilities.textDocument?.publishDiagnostics
      ?.codeDescriptionSupport === true;
  // With this capability the outline is served as a TREE (a function's local
  // declarations nest under it); without it, as a flat symbol list.
  hasHierarchicalSymbolCapability =
    params.capabilities.textDocument?.documentSymbol
      ?.hierarchicalDocumentSymbolSupport === true;
  // With this capability a completion edit carries both the range to insert
  // over (the word before the cursor) and the range to replace (the whole
  // word under the cursor), and the client picks one.
  hasInsertReplaceCapability =
    params.capabilities.textDocument?.completion?.completionItem
      ?.insertReplaceSupport === true;
  // A client with this capability takes a completion as a snippet (a call
  // with its argument fields); without it, an item inserts its plain text.
  hasSnippetCapability =
    params.capabilities.textDocument?.completion?.completionItem
      ?.snippetSupport === true;
  // With this capability (LSP 3.18) an `activeParameter` of `null` means
  // that no parameter is active. The protocol types of this package predate
  // it.
  hasNoActiveParameterCapability =
    (
      params.capabilities.textDocument?.signatureHelp?.signatureInformation as
        { noActiveParameterSupport?: boolean } | undefined
    )?.noActiveParameterSupport === true;
  return {
    capabilities: {
      textDocumentSync: TextDocumentSyncKind.Incremental,
      codeActionProvider: {
        codeActionKinds: [
          CodeActionKind.QuickFix,
          CodeActionKind.RefactorRewrite,
        ],
      },
      hoverProvider: true,
      definitionProvider: true,
      referencesProvider: true,
      documentHighlightProvider: true,
      documentSymbolProvider: true,
      renameProvider: { prepareProvider: true },
      completionProvider: {},
      signatureHelpProvider: { triggerCharacters: ['(', ','] },
      documentFormattingProvider: true,
      inlayHintProvider: true,
    },
  };
});

connection.onInitialized(() => {
  if (hasConfigurationCapability) {
    void connection.client.register(
      DidChangeConfigurationNotification.type,
      undefined
    );
  }
  void refreshConfiguration();
});

connection.onDidChangeConfiguration(() => {
  void refreshConfiguration();
});

documents.onDidOpen((event) => {
  schedule(event.document);
  scheduleImporters(event.document.uri);
});
documents.onDidChangeContent((event) => {
  schedule(event.document);
  scheduleImporters(event.document.uri);
});

/** An edit of a module, or the close of its tab (its text is then read from
 * the disk), can change the problems of the programs that import it: each
 * other open document whose last check read the module is checked again. */
function scheduleImporters(uri: string): void {
  if (!uri.startsWith('file:')) return;
  const path = fileURLToPath(uri);
  const id = moduleIdOf(uri);
  for (const other of documents.all()) {
    if (other.uri === uri) continue;
    const read = modulesRead.get(other.uri);
    if (read?.has(path) === true || (id !== undefined && read?.has(id)))
      schedule(other);
  }
}

documents.onDidClose((event) => {
  const uri = event.document.uri;
  const timer = timers.get(uri);
  if (timer !== undefined) clearTimeout(timer);
  timers.delete(uri);
  pendingVersion.delete(uri);
  published.delete(uri);
  modulesRead.delete(uri);
  void connection.sendDiagnostics({ uri, diagnostics: [] });
  // The closed document is still in `documents` here: the checks run after
  // the debounce, when it is gone.
  scheduleImporters(uri);
  // A document opened again looks up the real path of its file again.
  moduleIds.delete(uri);
});

connection.onHover(({ textDocument, position }) => {
  const document = documents.get(textDocument.uri);
  if (document === undefined) return null;

  const text = document.getText();
  const offset = document.offsetAt(position);
  const word = identifierAt(text, offset);
  const binding =
    word === undefined ? undefined : bindingAt(textDocument.uri, position);

  // Diagnostics first — an error under the cursor is what the reader is
  // asking about — then what the hovered name is. The editor stacks the raw
  // diagnostic headline (plain text) and this hover in one pop-over; the
  // sections built here carry the diagnostic's NOTES, which the headline
  // deliberately omits (see `toEntry` and `diagnosticMarkdown`). When the
  // symbol hover below already captions the hovered name's declaration, the
  // diagnostic's own "defined here" quote of that same declaration is elided
  // rather than shown twice.
  const symbolHover =
    word === undefined
      ? undefined
      : describeSymbol(
          word.name,
          text,
          textDocument.uri,
          binding?.group,
          effectsFor(textDocument.uri, document.version),
          word.start
        );
  const sections = diagnosticHovers(
    textDocument.uri,
    document,
    offset,
    text,
    symbolHover === undefined ? undefined : word?.name
  );
  if (symbolHover !== undefined) sections.push(symbolHover);
  if (sections.length === 0) return null;

  return {
    contents: {
      kind: MarkupKind.Markdown,
      value: sections.join('\n\n---\n\n'),
    },
    // Anchor to the hovered name when there is one; for a hover served only
    // by a diagnostic, let the client pick its default range.
    ...(word === undefined
      ? {}
      : {
          range: {
            start: document.positionAt(word.start),
            end: document.positionAt(word.end),
          },
        }),
  };
});

/** The LSP kind of each kind of completion item. */
const COMPLETION_KINDS: Record<
  EpsilCompletionItem['kind'],
  CompletionItemKind
> = {
  'fixit': CompletionItemKind.Text,
  'variable': CompletionItemKind.Variable,
  'function': CompletionItemKind.Function,
  'type': CompletionItemKind.Class,
  'library-function': CompletionItemKind.Function,
  'library-constant': CompletionItemKind.Constant,
  'keyword': CompletionItemKind.Keyword,
  'value': CompletionItemKind.Value,
  'latex-command': CompletionItemKind.Keyword,
};

// The types of the declarations that write none (`let a = 5` shows `: number`
// after `a`), from `epsilInlayHints()`. A double-click on a hint writes it
// as the type annotation.
connection.languages.inlayHint.on(({ textDocument, range }): InlayHint[] => {
  const document = documents.get(textDocument.uri);
  if (document === undefined) return [];
  hoverEngine ??= new ComputeEngine();
  const start = document.offsetAt(range.start);
  const end = document.offsetAt(range.end);
  const text = document.getText();
  return epsilInlayHints(hoverEngine, text, {
    resolveImport: importResolverOf(hoverEngine, text, textDocument.uri),
  })
    .filter((hint) => start <= hint.offset && hint.offset <= end)
    .map((hint) => {
      const position = document.positionAt(hint.offset);
      return {
        position,
        label: `: ${hint.type}`,
        kind: InlayHintKind.Type,
        textEdits: [
          {
            range: { start: position, end: position },
            newText: `: ${hint.type}`,
          },
        ],
      };
    });
});

// The items come from `epsilCompletions()`, the function Tycho's editor
// calls too. Its `range` becomes each item's text edit, so that the client
// replaces the word being typed, and its order is kept through `sortText`.
// A client with `insertReplaceSupport` also gets the whole word under the
// cursor (`range[0]` to `replaceEnd`) as the range to replace. An item with a
// `snippet` (a call with its argument fields) is sent as a snippet to a
// client with `snippetSupport`. A fix-it (`edits`) is sent with its edit that
// holds the cursor on one line as the text edit, as LSP requires, its other
// edits as `additionalTextEdits`, which must not overlap it, and the text of
// that edit before the cursor as `filterText`, so that the client keeps it.
// The fix-it is offered at the position of the request only: a character
// typed after it no longer matches that `filterText`, and the client drops
// the item until it asks again. A fix-it with no such edit, or with
// overlapping edits, is not sent.
connection.onCompletion(({ textDocument, position }): CompletionList => {
  const document = documents.get(textDocument.uri);
  if (document === undefined) return { isIncomplete: false, items: [] };
  hoverEngine ??= new ComputeEngine();
  const text = document.getText();
  const offset = document.offsetAt(position);
  const result = epsilCompletions(hoverEngine, text, offset, {
    resolveImport: importResolverOf(hoverEngine, text, textDocument.uri),
  });
  const range = {
    start: document.positionAt(result.range[0]),
    end: document.positionAt(result.range[1]),
  };
  const replace = {
    start: range.start,
    end: document.positionAt(result.replaceEnd),
  };
  const toEdit = ([start, end, newText]: [number, number, string]) => ({
    range: {
      start: document.positionAt(start),
      end: document.positionAt(end),
    },
    newText,
  });
  // The list is incomplete: the client asks again at each character typed.
  // A word of three characters or more also finds library names by a term
  // of their description (`adj` gives `conjugateTranspose`), which the list
  // of a shorter word does not hold, so filtering that list on the client
  // would never show them.
  const items = result.items.flatMap((item, index): CompletionItem[] => {
    const common = {
      label: item.label,
      kind: COMPLETION_KINDS[item.kind],
      ...(item.detail === undefined ? {} : { detail: item.detail }),
      ...(item.documentation === undefined
        ? {}
        : { documentation: item.documentation }),
      sortText: String(index).padStart(5, '0'),
      // A library name found by what it does (`adj` gives
      // `conjugateTranspose`) is kept by the client by the term it matched.
      ...(item.matchedTerm === undefined
        ? {}
        : { filterText: item.matchedTerm }),
    };
    if (item.edits !== undefined) {
      const main = item.edits.find(
        ([start, end]) =>
          start <= offset &&
          offset <= end &&
          !/[\n\r]/.test(text.slice(start, end))
      );
      if (main === undefined) return [];
      const others = item.edits.filter((e) => e !== main);
      if (others.some(([start, end]) => start < main[1] && main[0] < end))
        return [];
      return [
        {
          ...common,
          filterText: text.slice(main[0], offset),
          textEdit: toEdit(main),
          ...(others.length === 0
            ? {}
            : { additionalTextEdits: others.map(toEdit) }),
        },
      ];
    }
    const snippet = hasSnippetCapability ? item.snippet : undefined;
    const newText = snippet ?? item.insertText ?? item.label;
    return [
      {
        ...common,
        ...(snippet === undefined
          ? {}
          : { insertTextFormat: InsertTextFormat.Snippet }),
        textEdit: hasInsertReplaceCapability
          ? { insert: range, replace, newText }
          : { range, newText },
      },
    ];
  });
  return { isIncomplete: true, items };
});

// The signatures come from `epsilSignatureHelp()`, the function Tycho's
// editor calls too. A parameter label is its `[start, end]` range in the
// signature label. Each signature carries its own active parameter, so the
// arms of an overload set highlight the parameter of the argument at the
// cursor in each arm. An argument that matches no parameter (`-1`) is sent as
// `null` to a client that declares `noActiveParameterSupport`. Otherwise it
// is sent as an index past the last parameter: VS Code highlights none, but
// the protocol reads an index out of range as 0, so another client may
// highlight the first parameter.
connection.onSignatureHelp(
  ({ textDocument, position }): SignatureHelp | null => {
    const document = documents.get(textDocument.uri);
    if (document === undefined) return null;
    hoverEngine ??= new ComputeEngine();
    const text = document.getText();
    const result = epsilSignatureHelp(
      hoverEngine,
      text,
      document.offsetAt(position),
      {
        resolveImport: importResolverOf(hoverEngine, text, textDocument.uri),
      }
    );
    if (result === null) return null;
    const activeParameter = (index: number, parameterCount: number): number =>
      index >= 0
        ? index
        : hasNoActiveParameterCapability
          ? (null as unknown as number)
          : parameterCount;
    const active = result.signatures[result.activeSignature];
    return {
      signatures: result.signatures.map((signature) => ({
        label: signature.label,
        parameters: signature.parameters.map((parameter) => ({
          label: parameter.range,
        })),
        activeParameter: activeParameter(
          signature.activeParameter,
          signature.parameters.length
        ),
        ...(signature.documentation === undefined
          ? {}
          : { documentation: signature.documentation }),
      })),
      activeSignature: result.activeSignature,
      activeParameter: activeParameter(
        result.activeParameter,
        active.parameters.length
      ),
    };
  }
);

documents.listen(connection);
connection.listen();

/**
 * Re-read `epsil.diagnostics.enable` and bring every open document in line
 * with it: publish fresh diagnostics when enabled, clear them when not.
 */
async function refreshConfiguration(): Promise<void> {
  diagnosticsEnabled = await readDiagnosticsEnabled();
  for (const document of documents.all()) {
    if (diagnosticsEnabled) {
      schedule(document);
      continue;
    }
    const timer = timers.get(document.uri);
    if (timer !== undefined) clearTimeout(timer);
    timers.delete(document.uri);
    published.delete(document.uri);
    void connection.sendDiagnostics({ uri: document.uri, diagnostics: [] });
  }
}

async function readDiagnosticsEnabled(): Promise<boolean> {
  if (!hasConfigurationCapability) return true;
  try {
    const value = await connection.workspace.getConfiguration({
      section: 'epsil.diagnostics.enable',
    });
    return typeof value === 'boolean' ? value : true;
  } catch {
    // A client that advertises the capability but fails the request should
    // not silently lose diagnostics.
    return true;
  }
}

function schedule(document: TextDocument): void {
  const uri = document.uri;
  pendingVersion.set(uri, document.version);

  const timer = timers.get(uri);
  if (timer !== undefined) clearTimeout(timer);

  if (!diagnosticsEnabled) {
    timers.delete(uri);
    return;
  }

  timers.set(
    uri,
    setTimeout(() => {
      timers.delete(uri);
      validate(uri);
    }, DEBOUNCE_MS)
  );
}

function validate(uri: string): void {
  if (!diagnosticsEnabled) return;
  const document = documents.get(uri);
  if (document === undefined) return;

  const version = document.version;
  // A newer version was scheduled while this one waited out the debounce.
  if ((pendingVersion.get(uri) ?? version) > version) return;

  const text = document.getText();

  let entries: PublishedEntry[];
  let effects: Map<number, EffectSummary>;
  try {
    // `checkSource()` parses and canonicalizes but never evaluates, and
    // builds a fresh engine per call — canonicalization can retype symbols,
    // so a shared engine would leak state between validations.
    const read = new Set<string>();
    modulesRead.set(uri, read);
    const result = checkSource(text, uri, {
      effects: true,
      moduleHost: {
        resolve: (specifier, referrer) => {
          const found = editorModuleHost.resolve(specifier, referrer);
          // A module that is not found yet is recorded by its path: when
          // its file is created, the program is checked again.
          if ('id' in found) read.add(found.id);
          else if (referrer !== undefined)
            read.add(
              resolvePath(
                dirname(
                  referrer.startsWith('file:')
                    ? fileURLToPath(referrer)
                    : referrer
                ),
                specifier
              )
            );
          return found;
        },
        read: (id) => {
          read.add(id);
          return editorModuleHost.read!(id);
        },
      },
    });
    entries = result.diagnostics.map((x) => toEntry(x, text, document));
    effects = new Map(
      (result.effects ?? []).map((x) => [x.range[0], x] as const)
    );
  } catch (error) {
    // A check that throws is a bug in the engine, not in the user's program:
    // report it in place of diagnostics rather than going silent.
    connection.console.error(
      `Epsil check failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`
    );
    return;
  }

  // The document may have changed while we were checking it.
  const current = documents.get(uri);
  if (current === undefined || current.version !== version) return;

  published.set(uri, { version, entries, effects });
  void connection.sendDiagnostics({
    uri,
    version,
    diagnostics: entries.map((e) => e.diagnostic),
  });
}

function toEntry(
  diagnostic: ParsingDiagnostic,
  text: string,
  document: TextDocument
): PublishedEntry {
  // `diagnosticToJson()` is the CLI's pure renderer: it turns the
  // code/argument tuple into a human-readable message and normalizes the
  // offsets (and carries the fixits through). Reusing it keeps the editor's
  // wording identical to `epsil check`.
  const json = diagnosticToJson(diagnostic, text);
  const start = Math.max(0, Math.min(json.start, text.length));
  const end = Math.max(start, Math.min(json.end, text.length));

  // A note is either prose (the callee's signature) or a pointer at a second
  // place in the file (where that callee was defined). For a full-capability
  // client, notes are NOT folded into the message: the message stays a
  // one-line headline on every plain-text surface (hover top block, peek,
  // Problems panel), pointers become navigable related information, and the
  // notes render in full in the hover's markdown section (see
  // `diagnosticMarkdown`). A client without the related-information
  // capability gets every note folded into the message instead, so the
  // explanation is never lost. This leans on one assumption: a client that
  // advertises related information also implements hover — true of every
  // mainstream LSP client — since the hover is the prose notes' only home.
  const notes = json.notes ?? [];
  const located = notes.filter(
    (note): note is typeof note & { start: number; end: number } =>
      note.start !== undefined && note.end !== undefined
  );
  const folded = hasRelatedInformationCapability ? [] : notes;
  const message = [
    json.message,
    ...folded.map((note) =>
      note.line === undefined
        ? `note: ${note.message}`
        : // Folded for want of the capability: the place it points at has to
          // be named in words, since there is no link to follow.
          `note: ${note.message} (line ${note.line})`
    ),
  ].join('\n');

  const relatedInformation = hasRelatedInformationCapability
    ? located.map((note) => ({
        location: {
          uri: document.uri,
          range: {
            start: document.positionAt(Math.min(note.start, text.length)),
            end: document.positionAt(Math.min(note.end, text.length)),
          },
        },
        message: note.message,
      }))
    : [];

  return {
    diagnostic: {
      severity: severityOf(diagnostic.severity),
      range: {
        start: document.positionAt(start),
        end: document.positionAt(end),
      },
      message,
      code: json.code,
      // A code with an extended explanation becomes a clickable link to its
      // section of the hosted reference. Gated on the registry, so a code
      // without an entry is never a dead link.
      ...(hasCodeDescriptionCapability &&
      ERROR_EXPLANATIONS[json.code] !== undefined
        ? { codeDescription: { href: `${ERROR_DOCS_URL}#${json.code}` } }
        : {}),
      source: 'epsil',
      ...(relatedInformation.length === 0 ? {} : { relatedInformation }),
    },
    start,
    end,
    fixits: json.fixits ?? [],
    notes,
  };
}

//
// ─── Hover ──────────────────────────────────────────────────────────────────

/** Longest declaration quoted in a hover, in characters. */
const HOVER_DECLARATION_LENGTH = 200;

/**
 * The markdown renderings of the published diagnostics that cover `offset`.
 *
 * This is the hover-only rich layer. `Diagnostic.message` is rendered by the
 * editor as plain text everywhere it appears (hover top block, peek,
 * Problems panel), so it is kept to a one-line headline; a diagnostic's
 * NOTES — the callee's signature, the definition it points at — appear only
 * here, as markdown: quoted names as code spans, the definition's source
 * line syntax-highlighted. A diagnostic without notes contributes nothing —
 * its headline, already on screen in the plain block, is the whole story.
 */
function diagnosticHovers(
  uri: string,
  document: TextDocument,
  offset: number,
  text: string,
  describedName?: string
): string[] {
  const state = published.get(uri);
  // The stored offsets are relative to the text that was checked; after an
  // edit they no longer apply (a re-check is already scheduled).
  if (state === undefined || state.version !== document.version) return [];
  return state.entries
    .filter(
      (entry) =>
        entry.start <= offset &&
        // Half-open, matching the published LSP range — the position just
        // past the underline is NOT covered; a zero-width diagnostic still
        // hovers at its anchor.
        (offset < entry.end || offset === entry.start)
    )
    .map((entry) => diagnosticMarkdown(entry, text, describedName))
    .filter((section) => section !== '');
}

/** One diagnostic's hover-only details: each note as a paragraph — and when
 * a note points at a second place in the file (the definition of the
 * callee), the source line it points at, quoted in a highlighted code block.
 * The message itself is NOT restated: the editor already shows it verbatim
 * in the plain block it stacks above this hover. A "defined here" note for
 * `describedName` — the name whose own declaration hover is already part of
 * this pop-over — is skipped, not shown twice. A diagnostic carrying a quick
 * fix closes with a preview: the source as it would read once the fix is
 * applied. */
function diagnosticMarkdown(
  entry: PublishedEntry,
  text: string,
  describedName?: string
): string {
  const sections: string[] = [];
  for (const note of entry.notes) {
    if (note.start === undefined || note.line === undefined) {
      sections.push(`*note:* ${proseMarkdown(note.message)}`);
      continue;
    }
    // A "defined here" pointer is captioned the way the declaration hover
    // captions its quote, so the two read in one voice; other located notes
    // (the redefinition diagnostics' "is first declared here" / "is first
    // defined here" pointers, for instance) keep their own wording.
    const definedHere = /^`([^`]+)` is defined here$/.exec(note.message);
    if (definedHere !== null && definedHere[1] === describedName) continue;
    sections.push(
      definedHere === null
        ? `*note:* ${proseMarkdown(note.message)} (line ${note.line}):`
        : `Declaration of \`${definedHere[1]}\` (line ${note.line}):`,
      codeBlock(clip(lineAt(text, note.start)))
    );
  }
  const preview = fixPreview(entry, text);
  if (preview !== undefined)
    sections.push(
      `*fix:* ${proseMarkdown(fixTitle(entry))}:`,
      codeBlock(preview)
    );
  return sections.join('\n\n');
}

/** Longest fix preview quoted in a hover, in lines. */
const FIX_PREVIEW_LINES = 8;

/**
 * The source as it would read after this diagnostic's quick fix — the
 * contiguous span from the first to the last line the edits touch,
 * post-edit, each line trimmed and clipped — or `undefined` when the
 * diagnostic carries no fixits. The fixits are a SERIES that applies
 * together (see the quick-fix section), and the entries behind a hover are
 * version-guarded, so the offsets are valid for `text` by construction; an
 * out-of-range edit is treated as "no preview" rather than quoting garbage.
 */
function fixPreview(entry: PublishedEntry, text: string): string | undefined {
  if (entry.fixits.length === 0) return undefined;
  // Ascending by start; at an equal start, the WIDER edit first, so that the
  // back-to-front application below never applies an edit whose region a
  // later-processed edit has already rewritten (a zero-width insertion at
  // the start of a replaced range must land after the replacement).
  const ascending = [...entry.fixits].sort(
    (a, b) => a.start - b.start || b.end - a.end
  );

  // Track the edited region's bounds in the FIXED text's coordinates: each
  // edit lands at its original offset shifted by the length change of the
  // edits before it. `last` is INCLUSIVE — for a pure deletion (empty
  // value), the affected point is the join where the deleted text was.
  let delta = 0;
  let from = Infinity;
  let last = 0;
  for (const edit of ascending) {
    if (edit.start < 0 || edit.start > edit.end || edit.end > text.length)
      return undefined;
    const at = edit.start + delta;
    from = Math.min(from, at);
    last = Math.max(last, at + Math.max(0, edit.value.length - 1));
    delta += edit.value.length - (edit.end - edit.start);
  }

  // Apply back-to-front so the earlier edits' offsets stay valid.
  let fixed = text;
  for (const edit of [...ascending].reverse())
    fixed = fixed.slice(0, edit.start) + edit.value + fixed.slice(edit.end);

  const firstLine = sourceLocation(fixed, from).line;
  const lastLine = sourceLocation(fixed, Math.max(from, last)).line;
  // Same line-break rules as `sourceLocation`, which numbered the lines.
  const lines = fixed
    .split(/\r\n|[\n\r\u2028\u2029]/)
    .slice(firstLine - 1, lastLine)
    .map((line) => clip(line.trim()));
  return lines.length > FIX_PREVIEW_LINES
    ? [...lines.slice(0, FIX_PREVIEW_LINES), '…'].join('\n')
    : lines.join('\n');
}

/**
 * Diagnostic prose as markdown. The renderer quotes names and types in
 * backticks, which markdown turns into real code spans; everything OUTSIDE a
 * quoted span is escaped, so a bare `*` cannot start emphasis and a bare
 * `<...>` cannot be dropped as unsupported HTML. Newlines become hard breaks.
 */
function proseMarkdown(prose: string): string {
  return prose
    .split(/(`[^`\n]*`)/)
    .map((run, i) =>
      // Odd indices are the captured code spans, kept verbatim.
      i % 2 === 1 ? run : run.replace(/[\\`*_{}[\]<>#|!~]/g, '\\$&')
    )
    .join('')
    .replaceAll('\n', '\\\n');
}

/** The full source line containing `offset`, trimmed. `sourceLocation` is
 * the CLI renderer's own offset-to-line resolver, so the line quoted here is
 * split by the same line-break rules (CRLF, lone CR, U+2028/U+2029) that
 * produced the diagnostic's `line` — and the offset is clamped into range. */
function lineAt(text: string, offset: number): string {
  return (sourceLocation(text, offset).text ?? '').trim();
}

/** The 1-based line number of `offset` in `text`, by the same line-break
 * rules as `lineAt`. */
function lineNumberAt(text: string, offset: number): number {
  return sourceLocation(text, offset).line;
}

/** `code` shortened to what a hover should quote at most. */
function clip(code: string): string {
  return code.length > HOVER_DECLARATION_LENGTH
    ? `${code.slice(0, HOVER_DECLARATION_LENGTH - 1)}…`
    : code;
}

/**
 * The engine consulted for hovers. Cached: constructing one costs ~10ms and
 * every use below is read-only — `describeName()` of an unknown name declares
 * nothing, and a `{ form: 'raw' }` parse boxes without binding, so it declares
 * nothing either. Anything that CANONICALIZES needs its own engine instead:
 * canonicalizing `x + 1` declares `x` as a `number` in the engine it runs in,
 * and that declaration would then make a free `x` in another document look
 * library-defined. `checkSource()` and `parseOf()` therefore each construct a
 * fresh engine per call.
 */
let hoverEngine: ComputeEngine | undefined;

/**
 * The host of the Epsil file modules that a document imports: a specifier
 * is a path relative to the document (`nodeModuleHost()`), and the source
 * of a module open in the editor is its text in the editor, saved or not.
 * A document with no file location resolves its specifiers from the
 * working folder of the server.
 */
const fileModuleHost = nodeModuleHost(process.cwd());
const editorModuleHost: EpsilModuleHost = {
  resolve: (specifier, referrer) => fileModuleHost.resolve(specifier, referrer),
  read: (id) => {
    for (const document of documents.all())
      if (moduleIdOf(document.uri) === id) return document.getText();
    return fileModuleHost.read!(id);
  },
};

/** The identity of the module that the document `uri` is (the real path of
 * its file, as `nodeModuleHost()` gives it), or `undefined` for a document
 * with no file. Memoized by URI: one system call per document. */
const moduleIds = new Map<string, string | undefined>();
function moduleIdOf(uri: string): string | undefined {
  if (!uri.startsWith('file:')) return undefined;
  if (!moduleIds.has(uri)) {
    let id: string | undefined;
    try {
      id = realpathSync(fileURLToPath(uri));
    } catch {
      // A document whose file is not on the disk: not a module.
    }
    // A document whose file does not exist yet is looked up again later.
    if (id === undefined) return undefined;
    moduleIds.set(uri, id);
  }
  return moduleIds.get(uri);
}

/** The identities of the modules that the last check of each document
 * read: an edit of one of them checks the document again. */
const modulesRead = new Map<string, Set<string>>();

/** The module checker of each engine: an interface scope belongs to the
 * engine that checked it. */
const moduleCheckers = new WeakMap<ComputeEngine, EpsilModuleChecker>();

/** The module checker of the engine `engine`. */
function moduleCheckerOf(engine: ComputeEngine): EpsilModuleChecker {
  let checker = moduleCheckers.get(engine);
  if (checker === undefined) {
    checker = createEpsilModuleChecker(engine, editorModuleHost);
    moduleCheckers.set(engine, checker);
  }
  return checker;
}

/** The resolver of the imports of `text`, the document `uri`, on the engine
 * `engine`: each imported name of a file module that passes its checks
 * has the type that the static check gives it. `undefined` when the text
 * imports nothing. */
function importResolverOf(
  engine: ComputeEngine,
  text: string,
  uri: string
): ImportResolver | undefined {
  if (!/\bimport\b/.test(text)) return undefined;
  try {
    return moduleCheckerOf(engine).check(text, { url: uri }).resolveImport;
  } catch (error) {
    connection.console.error(
      `Epsil module check failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`
    );
    return undefined;
  }
}

/**
 * The lexed and parsed views of the document a hover or navigation request is
 * being served for, memoized so that moving the mouse across one buffer does
 * not re-lex and re-parse it per pixel. Keyed by the text itself — an edit
 * produces different text and therefore a miss — and one entry deep, since
 * requests arrive in runs on a single document.
 */
let hoverCache: {
  text: string;
  tokens?: Token[];
  parse?: {
    ast: MathJsonExpression | null;
    errors: number;
    engine: ComputeEngine;
  };
  sites?: Map<number, DefinitionSite>;
  /** Keyed by the names that `import all` brings, which an edit of a module
   * changes while the text stays the same. */
  bindings?: Map<string, BindingGroup[]>;
  protocolMembers?: Map<string, ProtocolFunctionMember>;
  latexReferences?: { names: Set<string>; complete: boolean };
} = { text: '' };

function cacheFor(text: string): typeof hoverCache {
  if (hoverCache.text !== text) hoverCache = { text };
  return hoverCache;
}

/** The document's tokens. The lexer never throws — a malformed run becomes an
 * `ERROR` token — so this needs no guard. */
function tokensOf(text: string): Token[] {
  const cache = cacheFor(text);
  cache.tokens ??= tokenize(text);
  return cache.tokens;
}

/** The document's raw AST with its error count. The PARSER can throw (a
 * `#error` pragma), which is reported as "no tree, one error" — hovers then
 * know no declarations and a rename knows to refuse. */
function parseOf(text: string): {
  ast: MathJsonExpression | null;
  errors: number;
  engine: ComputeEngine;
} {
  const cache = cacheFor(text);
  if (cache.parse === undefined) {
    // Match diagnostics' LaTeX-aware parser configuration so navigation and
    // rename do not reject a document diagnostics accepted.
    //
    // A fresh engine per parse, same rule as `renderView()`: `parseSource`
    // injects a CANONICAL LaTeX parse, which declares and types the symbols a
    // `$…$` island mentions. Sharing `hoverEngine` here would carry those
    // declarations across documents, and a free `x` in one document would then
    // be refused a rename because another document's island made the engine
    // report `x` as library-defined. Only one construction per edit: this
    // result is memoized by document text.
    //
    // The engine is kept with the tree: `bindingsOf()` asks it which
    // variables a library call binds, and the answer depends on what the
    // engine defines, so it must be the engine that parsed the document.
    const engine = new ComputeEngine();
    const { ast, diagnostics } = parseSource(text, undefined, engine);
    cache.parse = {
      ast,
      errors: diagnostics.filter((d) => d.severity === 'error').length,
      engine,
    };
  }
  return cache.parse;
}

/** Where the document declares each of its names. */
function sitesOf(text: string): Map<number, DefinitionSite> {
  const cache = cacheFor(text);
  if (cache.sites === undefined) {
    const { ast } = parseOf(text);
    cache.sites = ast === null ? new Map() : definitionSitesByOffset(ast);
  }
  return cache.sites;
}

/** Every symbol occurrence in the document, resolved to its binding —
 * computed on the raw AST, which is the only tree carrying source offsets on
 * each written symbol. Best-effort on a recovered parse: what parsed,
 * resolves. `imported` has the names that `import all` brings
 * (`importAllNames()`); without it, those names are free. */
function bindingsOf(text: string, imported?: ImportAllNames): BindingGroup[] {
  const cache = cacheFor(text);
  cache.bindings ??= new Map();
  const key = JSON.stringify([...(imported ?? [])]);
  let bindings = cache.bindings.get(key);
  if (bindings === undefined) {
    const { ast, engine } = parseOf(text);
    bindings = resolveBindings(
      ast,
      engine,
      text,
      protocolMembersOf(text),
      imported
    );
    cache.bindings.set(key, bindings);
  }
  return bindings;
}

/** The names that each source of an `import all` exports, by specifier:
 * `undefined` for a source that does not resolve. */
type ImportAllNames = ReadonlyMap<string, readonly string[] | undefined>;

/** Whether an `import all` brings `name`. */
function bringsName(imported: ImportAllNames, name: string): boolean {
  return [...imported.values()].some((names) => names?.includes(name));
}

/** The names that the `import all` statements of `text`, the document `uri`,
 * bring. The modules are checked only when the document has such a
 * statement. */
function importAllNames(text: string, uri: string): ImportAllNames {
  const names = new Map<string, readonly string[] | undefined>();
  const { ast } = parseOf(text);
  if (ast === null) return names;
  const statements = operator(ast) === 'Program' ? operands(ast) : [ast];
  const specifiers = statements
    .filter(
      (statement) =>
        operator(statement) === 'Import' &&
        operands(statement).some((item) => symbol(item) === 'All')
    )
    .map((statement) => stringValue(operand(statement, 1)));
  if (specifiers.length === 0) return names;
  hoverEngine ??= new ComputeEngine();
  const resolver = importResolverOf(hoverEngine, text, uri);
  for (const specifier of specifiers)
    if (specifier !== null)
      names.set(specifier, namesOfSource(resolver, specifier));
  return names;
}

/**
 * The binding groups of `text`, whose raw tree is `ast`, parsed by `engine`.
 *
 * A library call that binds a variable (`sum(k^2, k, 1, 3)` binds `k`,
 * `limit(sin(h)/h, 0)` binds `h`) gets a scope of its own, so that an outer
 * `let k` and the index of the sum are two bindings, as they are when the
 * program runs. Without the option, the resolver reads such a variable as a
 * use of the enclosing scope, and a highlight or a rename of the `let k`
 * would also take the `k` of the sum. The callback is the one of the
 * library-name resolution pass (`resolveLibraryNames()`), so the editor and
 * the runner agree on which names a call binds. It asks the engine what the
 * callee defines, so the engine must be the one that parsed the document:
 * a LaTeX island declares its symbols in it.
 */
function resolveBindings(
  ast: MathJsonExpression | null,
  engine: ComputeEngine,
  text: string,
  members: ReadonlyMap<string, ProtocolFunctionMember>,
  imported?: ImportAllNames
): BindingGroup[] {
  return documentBindings(ast, text, {
    lexicalTargets: true,
    defined: definedOutsideProgram(engine),
    exportedNames: (specifier) => imported?.get(specifier) ?? [],
    binderSites: (node, isBound, declarationOf) =>
      binderSitesOf(engine, node, text, members, isBound, declarationOf),
  });
}

/** The function members that the top-level `protocol` statements of the
 * document declare, by name. */
function protocolMembersOf(text: string): Map<string, ProtocolFunctionMember> {
  const cache = cacheFor(text);
  if (cache.protocolMembers === undefined) {
    const { ast } = parseOf(text);
    cache.protocolMembers =
      ast === null ? new Map() : protocolFunctionMembers(ast);
  }
  return cache.protocolMembers;
}

/**
 * The identifier at `offset`, or `undefined` when there is no name there.
 *
 * Resolved through the LEXER rather than by scanning characters, so the word
 * a hover looks up is exactly the word the parser would have read — and, more
 * to the point, so that text which merely LOOKS like a name is not one. A
 * comment is trivia and produces no token, and the contents of a string are
 * inside a `STRING` token, so `// see Length` and `"call Length first"` both
 * resolve to nothing instead of popping up the library's `Length`.
 */
function identifierAt(
  text: string,
  offset: number
): { name: string; start: number; end: number } | undefined {
  for (const token of tokensOf(text)) {
    if (token.start > offset) return undefined;
    // Half-open, plus the position just past the token: hovering the boundary
    // after a name still means that name.
    if (offset > token.end) continue;
    if (token.type !== 'SYMBOL' && token.type !== 'VERBATIM_SYMBOL') continue;
    return {
      name: token.value ?? token.text,
      start: token.start,
      end: token.end,
    };
  }
  return undefined;
}

/**
 * The hover for a name: what this document declares it to be, or — failing
 * that — what the library says it is.
 *
 * The document is consulted FIRST because a program's own declaration shadows
 * a library name of the same spelling; showing the library's `Length` for a
 * file that declares its own would describe something the reader is not
 * looking at. A free name at `start` that calls a protocol function member
 * of the document (see `protocolMemberAt()`) shows that member, for the
 * same reason, and the library function the call falls back to. A name that
 * `import all` brings has no declaration in the document `uri`: the hover
 * shows its definition in the module.
 */
function describeSymbol(
  name: string,
  text: string,
  uri: string,
  group?: BindingGroup,
  effects?: Map<number, EffectSummary>,
  start?: number
): string | undefined {
  const declared = declarationHover(group, text, effects);
  if (declared !== undefined) return declared;
  if (group?.kind === 'import' && start !== undefined)
    return importHover(text, uri, start);
  if (group?.kind === 'free' && start !== undefined) {
    const members = protocolMemberAt(text, name, start);
    if (members !== undefined) {
      // The call falls back to the library function of this spelling when
      // no implementation of the member applies to its first argument.
      const library = canonicalLibraryName(name);
      hoverEngine ??= new ComputeEngine();
      const twin =
        library !== undefined &&
        hoverEngine.lookupDefinition(library) !== undefined &&
        'operator' in hoverEngine.lookupDefinition(library)!
          ? library
          : undefined;
      return [
        ...members.flatMap((member) => [
          `Function member of the protocol \`${member.protocol}\`:`,
          codeBlock(clip(`function ${name}${member.signature}`)),
        ]),
        ...(twin === undefined
          ? []
          : [
              `When no implementation applies to the first argument, the call is the library function \`${twin}\`.`,
            ]),
      ].join('\n\n');
    }
  }
  return libraryHover(name);
}

/** The hover of the imported name at `offset`: its type and its `///` comment
 * in the module, from `epsilHover()`. */
function importHover(
  text: string,
  uri: string,
  offset: number
): string | undefined {
  hoverEngine ??= new ComputeEngine();
  const hover = epsilHover(hoverEngine, text, offset, {
    resolveImport: importResolverOf(hoverEngine, text, uri),
  });
  if (hover === null) return undefined;
  const { name, kind, detail, description } = hover;
  const code =
    kind === 'type'
      ? (detail ?? `type ${name}`)
      : detail === undefined
        ? name
        : `${name}: ${detail}`;
  return [codeBlock(clip(code)), `*${kind}*`, ...(description ?? [])].join(
    '\n\n'
  );
}

/**
 * The declarations of the function member named `name` by the top-level
 * `protocol` statements of the document that end at or before `offset`, or
 * `undefined` when there is none. The library-name resolution pass
 * (`resolveLibraryNames()`) does not rewrite a free occurrence of `name` at
 * or after the first such statement to the library function, so the
 * occurrence calls the protocol's dispatcher instead. A name that the engine
 * defines under that exact spelling (the constant `e`) is not a member here:
 * the resolution pass leaves it alone and it keeps the engine's meaning.
 */
function protocolMemberAt(
  text: string,
  name: string,
  offset: number
): ProtocolMemberDeclaration[] | undefined {
  const member = protocolMembersOf(text).get(name);
  if (member === undefined || offset < member.from) return undefined;
  hoverEngine ??= new ComputeEngine();
  if (hoverEngine.lookupDefinition(name) !== undefined) return undefined;
  return member.declarations.filter((d) => offset >= d.from);
}

/** The effect summaries of the last check of `uri`, keyed by the offset of
 * each defined name — or `undefined` when that check was of another version
 * of the document, since its offsets would then point at the wrong text. */
function effectsFor(
  uri: string,
  version: number
): Map<number, EffectSummary> | undefined {
  const state = published.get(uri);
  return state === undefined || state.version !== version
    ? undefined
    : state.effects;
}

/** The hover line for a function's inferred effects: the labels, `pure` when
 * there are none, and whether the author declared them or the engine read
 * them off the body. Nothing when the check could not infer them. */
function effectsLine(entry: EffectSummary | undefined): string | undefined {
  if (entry === undefined || entry.effects === undefined) return undefined;
  const labels =
    entry.effects === 'any'
      ? '`any`'
      : entry.effects.length === 0
        ? '`pure`'
        : entry.effects.map((x) => `\`${x}\``).join(', ');
  return `Effects: ${labels} *(${entry.declared ? 'declared' : 'inferred'})*`;
}

/**
 * What this document declares `name` to be, quoted from the source: the
 * header of a `function` definition, or the declaring statement otherwise.
 *
 * Parse-only — no canonicalization and nothing evaluated — so it works on a
 * buffer that does not yet run, and reports what is WRITTEN rather than what
 * the engine would infer.
 */
function declarationHover(
  group: BindingGroup | undefined,
  text: string,
  effects?: Map<number, EffectSummary>
): string | undefined {
  if (group === undefined || group.kind === 'free') return undefined;
  const definition = group.occurrences.find((o) => o.role === 'definition');
  if (definition === undefined) return undefined;
  const site = sitesOf(text).get(definition.start);
  if (site === undefined) return undefined;

  const quoted = text
    .slice(site.header[0], site.header[1])
    .replaceAll(/\s+/g, ' ')
    .trim();
  if (quoted === '') return undefined;

  const sections = [
    // Caption the quote: without it, hovering a USE of `x` pops up a bare
    // `let x` with nothing saying that this is where `x` was declared.
    `Declaration of \`${group.name}\` (line ${lineNumberAt(text, site.name[0])}):`,
    codeBlock(clip(quoted)),
  ];
  // The effects the last check inferred for this definition (a top-level
  // function), keyed by the name's offset — the same key `sitesOf` uses.
  const effectsNote = effectsLine(effects?.get(definition.start));
  if (effectsNote !== undefined) sections.push(effectsNote);
  // The doc comment written before the definition (`///` lines or a
  // `/** … *\/` block) — markdown, shown below the quoted header exactly as
  // the library's description is shown below its signature.
  if (site.description !== undefined) sections.push(site.description);
  return sections.join('\n\n');
}

/**
 * What the library says `name` is — the same entry `epsil doc <name>` prints
 * (`describeName`), rendered as markdown so the editor and the CLI cannot
 * drift apart on wording.
 */
function libraryHover(name: string): string | undefined {
  hoverEngine ??= new ComputeEngine();
  const entry = describeName(hoverEngine, name);
  if (entry === undefined) return undefined;

  const shape = entry.signature ?? entry.type;
  const sections = [
    codeBlock(shape === undefined ? entry.id : `${entry.id}: ${shape}`),
    `*${entry.kind}*`,
  ];
  if (entry.value !== undefined) sections.push(`value: \`${entry.value}\``);
  if (entry.description !== undefined) sections.push(...entry.description);
  if (entry.url !== undefined) sections.push(`[Documentation](${entry.url})`);
  return sections.join('\n\n');
}

/** A fenced Epsil code block — `epsil` is the language the extension
 * registers, so the hover gets the editor's own syntax highlighting. The
 * fence outgrows any backtick run in the quoted code (which can be an
 * arbitrary source line), so the code cannot close the fence early. */
function codeBlock(code: string): string {
  const backticks = code.match(/`+/g) ?? [];
  const fence = '`'.repeat(
    Math.max(3, ...backticks.map((run) => run.length + 1))
  );
  return [`${fence}epsil`, code, fence].join('\n');
}

//
// ─── Navigation: definition, references, highlights, outline, rename ────────
//
// All five are served from ONE analysis: `bindingsOf(text)` resolves every
// symbol occurrence in the raw AST to its binding, scope-aware (see
// `src/epsil/occurrences.ts`). A cursor position is first snapped to a name
// token by the LEXER (`identifierAt` — same rule as the hover, so comments
// and string contents are never names), then matched to the occurrence at
// that token's span.
//

/** The binding group under the cursor, with everything the handlers need.
 * `undefined` when the cursor is not on a resolved name occurrence — being
 * on a TOKEN is not enough: `number` in a type annotation lexes as a symbol
 * but is no occurrence (annotations are strings to the resolver). */
function bindingAt(
  uri: string,
  position: { line: number; character: number }
):
  | {
      document: TextDocument;
      text: string;
      word: { name: string; start: number; end: number };
      groups: BindingGroup[];
      group: BindingGroup;
      imported: ImportAllNames;
    }
  | undefined {
  const document = documents.get(uri);
  if (document === undefined) return undefined;
  const text = document.getText();
  const word = identifierAt(text, document.offsetAt(position));
  if (word === undefined) return undefined;
  let imported = importAllNames(text, uri);
  let groups = bindingsOf(text, imported);
  let found = occurrenceAt(groups, word.start);
  // A declaration of a name that `import all` brings is the error
  // `import-conflict`, and joins the group of the import. Without that name in
  // the import, the group has the kind and the uses of the declaration, those
  // in type annotations included.
  if (
    bringsName(imported, word.name) &&
    groups.some(
      (group) =>
        group.kind === 'import' &&
        group.name === word.name &&
        group.occurrences.some((o) => o.role === 'definition')
    )
  ) {
    imported = new Map(
      [...imported].map(([specifier, names]) => [
        specifier,
        names?.filter((name) => name !== word.name),
      ])
    );
    groups = bindingsOf(text, imported);
    found = occurrenceAt(groups, word.start);
    // A use that the declaration does not bind, as in `let area = area(2)`,
    // reads the imported name.
    if (found?.group.kind === 'free')
      found = { ...found, group: { ...found.group, kind: 'import' } };
  }
  if (found === undefined || found.group.name !== word.name) return undefined;
  return { document, text, word, groups, group: found.group, imported };
}

function rangeOf(document: TextDocument, span: Occurrence): Range {
  return {
    start: document.positionAt(span.start),
    end: document.positionAt(span.end),
  };
}

connection.onDefinition(({ textDocument, position }): Location | null => {
  const at = bindingAt(textDocument.uri, position);
  if (at === undefined) return null;
  // The first definition occurrence: a multi-clause function's first clause.
  // A free name — undeclared, or a library builtin — has no source to go to.
  const definition = at.group.occurrences.find((o) => o.role === 'definition');
  if (definition === undefined) return null;
  return { uri: textDocument.uri, range: rangeOf(at.document, definition) };
});

connection.onReferences(
  ({ textDocument, position, context }): Location[] | null => {
    const at = bindingAt(textDocument.uri, position);
    if (at === undefined) return null;
    return at.group.occurrences
      .filter((o) => context.includeDeclaration || o.role !== 'definition')
      .map((o) => ({ uri: textDocument.uri, range: rangeOf(at.document, o) }));
  }
);

connection.onDocumentHighlight(
  ({ textDocument, position }): DocumentHighlight[] | null => {
    const at = bindingAt(textDocument.uri, position);
    if (at === undefined) return null;
    return at.group.occurrences.map((o) => ({
      range: rangeOf(at.document, o),
      kind:
        o.role === 'read'
          ? DocumentHighlightKind.Read
          : DocumentHighlightKind.Write,
    }));
  }
);

//
// ─── Outline ────────────────────────────────────────────────────────────────

/** The outline's kind for a binding — the bindings that are NOT listed
 * (parameters, loop and match-pattern variables, free names) return
 * `undefined`. */
function outlineKind(group: BindingGroup): SymbolKind | undefined {
  if (group.kind === 'function') return SymbolKind.Function;
  if (group.kind === 'variable') return SymbolKind.Variable;
  if (group.kind === 'type') return SymbolKind.Struct;
  return undefined;
}

/**
 * Format Document: the whole program in the Epsil style, as `epsil format`
 * writes it. The style is fixed, so the editor's tab size and other options
 * are ignored. A program with a syntax error is left as it is: its
 * diagnostics are already shown.
 */
connection.onDocumentFormatting(({ textDocument }): TextEdit[] | null => {
  const document = documents.get(textDocument.uri);
  if (document === undefined) return null;
  const source = document.getText();
  const result = formatEpsil(source);
  if (!result.ok) {
    // A defect of the formatter, not of the program: say why nothing changed.
    const failed = result.diagnostics.find(
      (d) => d.message[0] === 'format-failed'
    );
    if (failed !== undefined)
      void connection.window.showWarningMessage(
        `Epsil: the document was not formatted (${failed.message[1]}).`
      );
    return [];
  }
  if (!result.changed) return [];
  return [
    {
      range: {
        start: document.positionAt(0),
        end: document.positionAt(source.length),
      },
      newText: result.text,
    },
  ];
});

connection.onDocumentSymbol(
  ({ textDocument }): DocumentSymbol[] | SymbolInformation[] | null => {
    const document = documents.get(textDocument.uri);
    if (document === undefined) return null;
    const text = document.getText();

    type Entry = DocumentSymbol & {
      span: [number, number];
      scope: [number, number];
      container: boolean;
    };
    const entries: Entry[] = [];
    for (const group of bindingsOf(text)) {
      const kind = outlineKind(group);
      const definition = group.occurrences.find((o) => o.role === 'definition');
      if (kind === undefined || definition === undefined) continue;
      const span = group.declaration ?? [definition.start, definition.end];
      entries.push({
        name: group.name,
        kind,
        span,
        scope: group.scope,
        container: kind === SymbolKind.Function,
        range: {
          start: document.positionAt(span[0]),
          end: document.positionAt(span[1]),
        },
        selectionRange: rangeOf(document, definition),
        children: [],
      });
    }
    // Source order; at an equal start the WIDER span first, so a container
    // precedes its contents when nesting below.
    entries.sort((a, b) => a.span[0] - b.span[0] || b.span[1] - a.span[1]);

    if (!hasHierarchicalSymbolCapability)
      return entries.map(({ name, kind, range }) => ({
        name,
        kind,
        location: { uri: textDocument.uri, range },
      }));

    // Nest by lexical scope, not declaration range. A multi-clause function's
    // display range crosses every clause, including unrelated top-level
    // declarations between them. Only functions are outline containers.
    const roots: DocumentSymbol[] = [];
    // Every container seen so far, in source order, rather than a stack that is
    // unwound: a multi-clause function is a SINGLE entry, so once it were popped
    // it could never be pushed back — and a declaration between two of its
    // clauses does pop it, orphaning the locals of every later clause. The
    // parent is instead searched for per entry, which needs no re-push.
    const containers: {
      span: [number, number];
      enclosingScope: [number, number];
      symbol: DocumentSymbol;
    }[] = [];
    for (const entry of entries) {
      const { span, scope, container, ...symbol } = entry;
      // The innermost container whose display range encloses this entry's SCOPE.
      // Entries are sorted by start, so among the containers that enclose it the
      // last one is the innermost. A declaration sharing the container's own
      // enclosing scope is a sibling, even when the container's widened display
      // range surrounds it.
      let parent: (typeof containers)[number] | undefined;
      for (let i = containers.length - 1; i >= 0; i--) {
        const candidate = containers[i];
        if (
          (scope[0] !== candidate.enclosingScope[0] ||
            scope[1] !== candidate.enclosingScope[1]) &&
          candidate.span[0] <= scope[0] &&
          scope[1] <= candidate.span[1]
        ) {
          parent = candidate;
          break;
        }
      }
      (parent === undefined ? roots : parent.symbol.children!).push(symbol);
      if (container) containers.push({ span, enclosingScope: scope, symbol });
    }
    return roots;
  }
);

//
// ─── Rename ─────────────────────────────────────────────────────────────────

/** Names referenced by embedded LaTeX. Those MathJSON nodes lack individual
 * Epsil offsets, so rename cannot edit them; collecting their names lets an
 * unrelated rename proceed while a potentially incomplete one fails closed. */
function latexReferences(text: string): {
  names: Set<string>;
  complete: boolean;
} {
  const cache = cacheFor(text);
  if (cache.latexReferences !== undefined) return cache.latexReferences;

  const names = new Set<string>();
  let complete = true;
  const visit = (node: MathJsonExpression | null): void => {
    if (node === null) return;
    const leaf = symbol(node);
    if (leaf !== null) names.add(leaf);
    const head = operator(node);
    if (typeof head === 'string' && head !== '') names.add(head);
    else if (typeof head === 'object') visit(head);
    for (const op of operands(node)) visit(op);
  };

  hoverEngine ??= new ComputeEngine();
  for (const token of tokensOf(text)) {
    if (token.type !== 'LATEX_ISLAND' || token.island === undefined) continue;
    try {
      const parsed = hoverEngine.parse(
        text.slice(token.island.start, token.island.end),
        // Canonicalization may erase a written reference (`x - x` -> `0`).
        // Rename safety needs every source symbol, not the simplified value.
        // `form: 'raw'` neither binds nor canonicalizes, so it also writes
        // nothing into the shared engine — the legacy `{ canonical: false }`
        // spelling means the same thing at runtime but is not on the typed
        // surface of `ComputeEngine`.
        { form: 'raw' }
      );
      if (parsed.errors.length > 0) complete = false;
      visit(parsed.json);
    } catch {
      complete = false;
    }
  }
  cache.latexReferences = { names, complete };
  return cache.latexReferences;
}

/** Why this binding cannot be renamed, or `undefined` when it can. */
function renameRefusal({
  group,
  groups,
  text,
  imported,
}: {
  group: BindingGroup;
  groups: BindingGroup[];
  text: string;
  imported: ImportAllNames;
}): string | undefined {
  if (
    group.kind === 'import' &&
    !group.occurrences.some((o) => o.role === 'definition')
  )
    return (
      `Cannot rename \`${group.name}\`: \`import all\` brings it from a ` +
      'module, and this file does not declare it.'
    );
  const latex = latexReferences(text);
  if (!latex.complete)
    return 'Cannot rename while a LaTeX island cannot be analyzed safely.';
  if (latex.names.has(group.name))
    return (
      `Cannot rename \`${group.name}\`: it is referenced inside a LaTeX ` +
      'island, whose source spelling is not tracked by rename.'
    );
  if (group.kind === 'type') {
    // The uses of a type name live in type TEXT (annotations, declarations,
    // member signatures), which the resolver finds by lexing the source. A
    // rename is safe only when that search accounted for every spelling of
    // the name, so it is checked against the token stream: a name token the
    // resolver gave to NO binding — a position in the type grammar it does
    // not know, a sum-type variant spelled like the type — refuses the
    // rename rather than leaving that spelling behind.
    const stray = unaccountedSpelling(group.name, text, groups);
    if (stray !== undefined)
      return (
        `Cannot rename the type \`${group.name}\`: the use of that name on ` +
        `line ${lineNumberAt(text, stray)} could not be resolved, so it might ` +
        'not be renamed with it.'
      );
  }
  if (group.kind === 'free') {
    // A free use of a protocol function member names the member, whose
    // declaration and implementations rename does not track, as it does not
    // track a qualified `P.member`.
    for (const o of group.occurrences) {
      const member = protocolMemberAt(text, group.name, o.start)?.[0];
      if (member !== undefined)
        return `Cannot rename \`${group.name}\`: it names a function member of the protocol \`${member.protocol}\`, which rename does not track.`;
    }
    // An undeclared name CAN be renamed (all its free uses rename together),
    // but a library builtin cannot — its definition is not in this file.
    hoverEngine ??= new ComputeEngine();
    if (describeName(hoverEngine, group.name) !== undefined)
      return `Cannot rename \`${group.name}\`: it is defined by the library, not by this file.`;
    // The names of a module that does not resolve are not known, so a free
    // name can be one of them.
    for (const [specifier, names] of imported)
      if (names === undefined)
        return (
          `Cannot rename \`${group.name}\`: this file does not declare it, ` +
          `and it can be a name of \`"${specifier}"\`, whose names could ` +
          'not be read.'
        );
  }
  // A named-argument label the resolver tied to its parameter is one of the
  // group's occurrences and is renamed with it. A label it could NOT tie to
  // one parameter records the parameters it could name (those of a
  // multi-clause or reassigned callee's literals, or any parameter when the
  // callee is an alias); the rename is refused when this parameter is among
  // them. A label of a library or undeclared callee names nothing here.
  if (
    group.kind === 'parameter' &&
    unresolvedLabels(parseOf(text).ast, groups).some(
      (label) =>
        label.name === group.name &&
        (label.candidates === 'any' || label.candidates.includes(group))
    )
  )
    return (
      `Cannot rename the parameter \`${group.name}\`: a call site passes an ` +
      `argument by that name (\`${group.name}: …\`) to a function whose ` +
      'parameters could not be resolved, so the label might not be renamed ' +
      'with it.'
    );
  return undefined;
}

/** The offset of a token spelling `name` that no binding group of `groups`
 * owns, or `undefined` when every spelling is accounted for. A name followed
 * by `:` is skipped: it is a label — a tuple field, a record key, a named
 * argument — and never a use of a type. */
function unaccountedSpelling(
  name: string,
  text: string,
  groups: readonly BindingGroup[]
): number | undefined {
  const owned = new Set<number>();
  for (const group of groups)
    for (const o of group.occurrences) owned.add(o.start);
  const tokens = tokensOf(text);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.type !== 'SYMBOL' && token.type !== 'VERBATIM_SYMBOL') continue;
    if ((token.value ?? token.text) !== name || owned.has(token.start))
      continue;
    const next = tokens[i + 1];
    if (next?.type === 'OPERATOR' && next.text === ':') continue;
    return token.start;
  }
  return undefined;
}

connection.onPrepareRename(({ textDocument, position }) => {
  const at = bindingAt(textDocument.uri, position);
  if (at === undefined) return null;
  const refusal = renameRefusal(at);
  if (refusal !== undefined)
    throw new ResponseError(LSPErrorCodes.RequestFailed, refusal);
  // Same gate as the rename itself: on a broken parse the occurrence list is
  // incomplete, so the rename WILL be refused — better to say so before the
  // user is offered an edit box and types a name.
  if (parseOf(at.text).errors > 0)
    throw new ResponseError(
      LSPErrorCodes.RequestFailed,
      'Cannot rename while the file has parse errors.'
    );
  return {
    range: {
      start: at.document.positionAt(at.word.start),
      end: at.document.positionAt(at.word.end),
    },
    placeholder: at.word.name,
  };
});

/**
 * Whether the program means the same after the rename: the renamed text,
 * parsed and resolved again, has the same binding groups as the current
 * text, with `cooked` in place of the old name at the renamed group.
 *
 * The checks of the rename handler compare scopes and names, which is enough
 * for the bindings of the program itself. A library call that binds a
 * variable without writing it chooses that variable BY NAME: in
 * `limit(sin(h)/h, 0)`, the engine takes the implicit variable among the
 * names that the first operand reads, never a library name (`Pi`), and the
 * first in sorted order when there are several (`limit(sin(x)/x + y, 0)`
 * binds `x`). A rename of such a variable to `Pi`, or to `z`, makes the call
 * bind another name or none, and the value changes. The renamed program is
 * resolved like the current one, and any difference in the groups refuses
 * the rename. An explicit binder (`sum(k^2, k, 1, 3)`) names its variable in
 * an operand, so its groups do not change and the rename goes through.
 *
 * `spelling` is the new name as typed (a verbatim spelling with its
 * backticks), which the edits insert; `cooked` is the name it means, which
 * the resolver gives to the group.
 */
function renameKeepsBindings(
  at: {
    text: string;
    groups: BindingGroup[];
    group: BindingGroup;
    imported: ImportAllNames;
  },
  spelling: string,
  cooked: string
): boolean {
  const renamed = at.group.occurrences;
  let text = at.text;
  for (let i = renamed.length - 1; i >= 0; i--)
    text =
      text.slice(0, renamed[i].start) + spelling + text.slice(renamed[i].end);
  // The offset in the renamed text of an offset of the current text that is
  // not inside a renamed span: each renamed span before it moves it by the
  // difference of the lengths.
  const moved = (offset: number): number => {
    let shift = 0;
    for (const o of renamed)
      if (o.end <= offset) shift += spelling.length - (o.end - o.start);
    return offset + shift;
  };
  // The scope is part of the signature: in `limit(limit(K/(K + M), 0), 0)`
  // the inner limit binds `K` and the outer one `M`; after a rename of `K`
  // to `N`, the inner one binds `M` and the outer one `N`, with the same
  // kinds and the same spans, and only the scopes tell the two apart.
  const signature = (
    name: string,
    kind: BindingKind,
    scope: readonly [number, number],
    visibleFrom: number,
    spans: readonly { start: number; end: number; role: string }[]
  ): string =>
    `${name} ${kind} ${scope[0]}-${scope[1]}@${visibleFrom} ${spans
      .map((o) => `${o.role}:${o.start}-${o.end}`)
      .join(' ')}`;
  const movedScope = (group: BindingGroup): [number, number] => [
    moved(group.scope[0]),
    moved(group.scope[1]),
  ];
  const expected = at.groups
    .map((group) =>
      group === at.group
        ? signature(
            cooked,
            group.kind,
            movedScope(group),
            moved(group.visibleFrom),
            group.occurrences.map((o) => {
              const start = moved(o.start);
              return { start, end: start + spelling.length, role: o.role };
            })
          )
        : signature(
            group.name,
            group.kind,
            movedScope(group),
            moved(group.visibleFrom),
            group.occurrences.map((o) => ({
              start: moved(o.start),
              end: moved(o.end),
              role: o.role,
            }))
          )
    )
    .sort();
  const engine = new ComputeEngine();
  const { ast, diagnostics } = parseSource(text, undefined, engine);
  if (ast === null || diagnostics.some((d) => d.severity === 'error'))
    return false;
  const actual = resolveBindings(
    ast,
    engine,
    text,
    protocolFunctionMembers(ast),
    at.imported
  )
    .map((group) =>
      signature(
        group.name,
        group.kind,
        group.scope,
        group.visibleFrom,
        group.occurrences
      )
    )
    .sort();
  return (
    expected.length === actual.length &&
    expected.every((line, i) => line === actual[i])
  );
}

connection.onRenameRequest(
  ({ textDocument, position, newName }): WorkspaceEdit | null => {
    const at = bindingAt(textDocument.uri, position);
    if (at === undefined) return null;
    const refusal = renameRefusal(at);
    if (refusal !== undefined)
      throw new ResponseError(LSPErrorCodes.RequestFailed, refusal);

    // On a broken parse the occurrence list is incomplete (whatever failed to
    // parse resolved nothing), and an incomplete rename corrupts the program.
    if (parseOf(at.text).errors > 0)
      throw new ResponseError(
        LSPErrorCodes.RequestFailed,
        'Cannot rename while the file has parse errors.'
      );

    // The new name must lex as ONE symbol token — plain or verbatim — covering
    // the whole input. A verbatim spelling must also be well-formed: the lexer
    // RECOVERS an unterminated `` `foo `` into a symbol token, but inserting
    // that raw spelling would leave an unterminated name in the program.
    const spelling = newName.trim();
    const tokens = tokenize(spelling).filter((t) => t.type !== 'EOF');
    const token =
      tokens.length === 1 &&
      tokens[0].start === 0 &&
      tokens[0].end === spelling.length &&
      (tokens[0].type === 'SYMBOL' ||
        (tokens[0].type === 'VERBATIM_SYMBOL' &&
          spelling.length >= 3 &&
          spelling.endsWith('`')))
        ? tokens[0]
        : undefined;
    if (token === undefined)
      throw new ResponseError(
        LSPErrorCodes.RequestFailed,
        `\`${newName}\` is not a valid symbol name.`
      );
    // The checks below run on the COOKED name — `∞` lexes as the literal
    // `Infinity` and must be caught by what it MEANS, not how it is typed. An
    // underscore-only plain spelling is the discard wildcard in pattern
    // position: renaming a binding to `_` would orphan its uses.
    const cooked = token.value ?? token.text;
    if (token.type === 'SYMBOL' && /^_+$/.test(cooked))
      throw new ResponseError(
        LSPErrorCodes.RequestFailed,
        `\`${spelling}\` is the discard wildcard, not a name.`
      );
    if (token.type === 'SYMBOL' && HARD_RESERVED_WORDS.has(cooked))
      throw new ResponseError(
        LSPErrorCodes.RequestFailed,
        `\`${cooked}\` is a reserved word. The verbatim form \`\`${cooked}\`\` can spell it.`
      );
    if (cooked === at.group.name) return null;

    // A TYPE name obeys the type grammar, which is narrower than the symbol
    // grammar: a plain ASCII identifier, not one of the words the grammar
    // reserves (`where`, `Self`), and not the name of a builtin type — the
    // declaration would be refused when the program runs. It must also not be
    // spelled already by a name no binding owns — a generic parameter
    // (`function f<T>(x: Point)` would become `x: T`), or a builtin type name
    // in an annotation — since the renamed uses would be captured by it, and
    // the capture check below only knows the names that have a binding group.
    if (at.group.kind === 'type') {
      const refuseType = (why: string): never => {
        throw new ResponseError(
          LSPErrorCodes.RequestFailed,
          `\`${spelling}\` cannot name a type: ${why}.`
        );
      };
      if (token.type !== 'SYMBOL' || !isValidTypeName(cooked))
        refuseType(
          'a type name is a plain identifier (letters, digits and `_`)'
        );
      if (isReservedTypeName(cooked))
        refuseType('the type grammar reserves that word');
      let builtin = true;
      try {
        parseType(cooked);
      } catch {
        builtin = false;
      }
      if (builtin) refuseType('it is the name of a builtin type');
      if (unaccountedSpelling(cooked, at.text, at.groups) !== undefined)
        refuseType(
          'this file already uses that name as a type parameter or a type, ' +
            'and the renamed uses would refer to it'
        );
    }

    // Renaming a FREE name to a library name would silently rebind every use
    // to the library's meaning (`x` → `Pi` turns `x + 1` into π + 1). A BOUND
    // group is safe: its binder shadows the library inside its scope.
    if (at.group.kind === 'free') {
      // Renaming a FREE name to a protocol function member rebinds each use
      // after the `protocol` statement to the member's dispatcher.
      for (const o of at.group.occurrences) {
        const member = protocolMemberAt(at.text, cooked, o.start)?.[0];
        if (member !== undefined)
          throw new ResponseError(
            LSPErrorCodes.RequestFailed,
            `\`${cooked}\` is a function member of the protocol \`${member.protocol}\`; renaming \`${at.group.name}\` to it would change what the program means.`
          );
      }
      hoverEngine ??= new ComputeEngine();
      if (describeName(hoverEngine, cooked) !== undefined)
        throw new ResponseError(
          LSPErrorCodes.RequestFailed,
          `\`${cooked}\` is a library name; renaming \`${at.group.name}\` to it would change what the program means.`
        );
    }

    // Refuse a rename that would change what any occurrence binds to — in
    // either direction: the new name already visible at a renamed occurrence
    // would capture it, and an existing use of the new name inside the renamed
    // binding's scope would be captured by it. Deliberately over-approximate
    // (scope spans, not exact shadowing): declining a safe rename costs a
    // manual edit; performing an unsafe one corrupts the program.
    const conflict = new ResponseError(
      LSPErrorCodes.RequestFailed,
      `\`${cooked}\` is already in use in an overlapping scope; renaming would change what it refers to.`
    );
    for (const o of at.group.occurrences)
      if (isNameVisibleAt(at.groups, cooked, o.start)) throw conflict;
    // A second import of a name is the error `import-conflict`. A name that
    // `import all` brings and that the file does not use has no group, and
    // the renamed alias would have the kind of that import, so neither the
    // test above nor `renameKeepsBindings()` finds it.
    if (at.group.kind === 'import' && bringsName(at.imported, cooked))
      throw conflict;
    const visibleFrom = Math.max(at.group.scope[0], at.group.visibleFrom);
    for (const other of at.groups)
      if (other !== at.group && other.name === cooked)
        for (const o of other.occurrences)
          if (o.start >= visibleFrom && o.start < at.group.scope[1])
            throw conflict;

    if (!renameKeepsBindings(at, spelling, cooked))
      throw new ResponseError(
        LSPErrorCodes.RequestFailed,
        `Renaming \`${at.group.name}\` to \`${cooked}\` would change which ` +
          'variable or other declaration a name refers to.'
      );

    return {
      changes: {
        [textDocument.uri]: at.group.occurrences.map((o) => ({
          range: rangeOf(at.document, o),
          // The spelling as typed: a verbatim occurrence being renamed to a
          // plain name loses its backticks (the span covers them).
          newText: spelling,
        })),
      },
    };
  }
);

//
// ─── Quick fixes ────────────────────────────────────────────────────────────
//
// A diagnostic's `fixits` are a SERIES of edits that together address it (not
// alternatives), so each fixit-carrying diagnostic becomes ONE quick fix
// applying all of its edits. Per the diagnostic contract, a warning's fixit
// is always safe (marked preferred); an error's is a best guess.
//

connection.onCodeAction((params) => {
  const uri = params.textDocument.uri;
  const document = documents.get(uri);
  if (document === undefined) return [];
  // The rewrites only when the client asks for that kind of action (a save
  // with `codeActionsOnSave` asks for `source.*` only).
  const only = params.context.only;
  const idioms =
    only === undefined ||
    only.some((k) => CodeActionKind.RefactorRewrite.startsWith(k))
      ? idiomActions(uri, document, params.range)
      : [];
  const state = published.get(uri);
  if (state === undefined) return idioms;
  // The stored offsets are relative to the text that was checked; after an
  // edit, they no longer apply (a re-check is already scheduled).
  if (state.version !== document.version) return idioms;

  const rangeStart = document.offsetAt(params.range.start);
  const rangeEnd = document.offsetAt(params.range.end);

  const actions: CodeAction[] = [];
  for (const entry of state.entries) {
    if (entry.fixits.length === 0) continue;
    // Offer the fix when the requested range touches the diagnostic.
    if (entry.end < rangeStart || entry.start > rangeEnd) continue;

    const edits: TextEdit[] = entry.fixits.map((f) => ({
      range: {
        start: document.positionAt(f.start),
        end: document.positionAt(f.end),
      },
      newText: f.value,
    }));
    actions.push({
      title: fixTitle(entry),
      kind: CodeActionKind.QuickFix,
      diagnostics: [entry.diagnostic],
      isPreferred: entry.diagnostic.severity === DiagnosticSeverity.Warning,
      edit: { changes: { [uri]: edits } },
    });
  }
  return [...actions, ...idioms];
});

/**
 * The calls in `range` that `epsil fix` would rewrite, as rewrite actions
 * (the light bulb). They are found when the editor asks, for the calls in
 * the range only: each one costs a parse of the whole document, too much to
 * do for every call on every edit. The replacement is formatted when it is
 * a program of one line by itself.
 */
function idiomActions(
  uri: string,
  document: TextDocument,
  range: Range
): CodeAction[] {
  const text = document.getText();
  hoverEngine ??= new ComputeEngine();
  // Each call checked costs a parse of the document: for a selection wider
  // than one line (Select All), only the calls at its start.
  const start = document.offsetAt(range.start);
  const end =
    range.start.line === range.end.line ? document.offsetAt(range.end) : start;
  let idioms: EpsilIdiom[];
  try {
    idioms = epsilIdioms(text, {
      ce: hoverEngine,
      range: [start, end],
      // The names that the modules export and the types of the imported
      // names, for a document with a file, read by the module checker.
      ...(uri.startsWith('file:')
        ? {
            moduleExports: (specifier: string) =>
              moduleCheckerOf(hoverEngine!).exportsOf(specifier, { url: uri }),
            resolveImport: importResolverOf(hoverEngine, text, uri),
          }
        : {}),
    });
  } catch {
    return [];
  }
  return idioms.map((idiom) => {
    const formatted = formatEpsil(idiom.replacement);
    const value =
      formatted.ok && !formatted.text.trimEnd().includes('\n')
        ? formatted.text.trimEnd()
        : idiom.replacement;
    return {
      title: `Write ${value}`,
      kind: CodeActionKind.RefactorRewrite,
      edit: {
        changes: {
          [uri]: [
            {
              range: {
                start: document.positionAt(idiom.start),
                end: document.positionAt(idiom.end),
              },
              newText: value,
            },
          ],
        },
      },
    };
  });
}

/** A short, action-shaped label for a diagnostic's quick fix. */
function fixTitle(entry: PublishedEntry): string {
  switch (entry.diagnostic.code) {
    case 'mapsto-arrow-expected':
    case 'mapsto-arrow-legacy':
      return 'Use the function arrow "=>"';
    case 'parameter-name-mismatch':
      return "Rename the annotation's parameters to match the lambda";
    default: {
      const [first] = entry.fixits;
      if (entry.fixits.length === 1 && first.start === first.end)
        return `Insert ${JSON.stringify(first.value)}`;
      if (entry.fixits.length === 1)
        return `Replace with ${JSON.stringify(first.value)}`;
      return 'Apply fix';
    }
  }
}

function severityOf(severity: string): DiagnosticSeverity {
  if (severity === 'error') return DiagnosticSeverity.Error;
  if (severity === 'warning') return DiagnosticSeverity.Warning;
  return DiagnosticSeverity.Information;
}

//
// ─── Representation views ───────────────────────────────────────────────────
//
// The `epsil/view` request (custom, client → server) renders a document into
// one of the engine's representations, for the editor's read-only side pane:
//
//   - `ast`        — the MathJSON the parser produced, before canonicalization
//   - `canonical`  — each top-level statement in canonical form
//   - `javascript` / `glsl` — the program compiled by that target
//
// Everything here parses, canonicalizes, or compiles — nothing is ever
// evaluated, so rendering a view cannot run user code.
//

type ViewKind = 'ast' | 'canonical' | keyof typeof COMPILE_TARGETS;

connection.onRequest(
  'epsil/view',
  (params: { uri: string; view: ViewKind }): { content: string } | null => {
    const document = documents.get(params.uri);
    if (document === undefined) return null;
    try {
      return {
        content: renderView(document.getText(), params.uri, params.view),
      };
    } catch (error) {
      // A view that throws is a bug in the engine, not in the user's program:
      // put the failure where the reader is looking instead of going silent.
      const message =
        error instanceof Error ? (error.stack ?? error.message) : String(error);
      return {
        content: [
          '// This view could not be computed (this is a bug in the engine):',
          ...message.split('\n').map((line) => `// ${line}`),
        ].join('\n'),
      };
    }
  }
);

function renderView(text: string, uri: string, view: ViewKind): string {
  // A fresh engine per request, same rule as `validate()`: canonicalization
  // can retype symbols, so a shared engine would leak state between renders.
  const engine = new ComputeEngine();
  const { ast, diagnostics } = parseSource(text, uri, engine);
  const errors = diagnostics.filter((x) => x.severity === 'error');

  if (view === 'ast') {
    const lines = [
      '// MathJSON as parsed — before binding and canonicalization.',
    ];
    if (diagnostics.length > 0)
      lines.push('//', ...diagnosticComments(diagnostics, text));
    lines.push('');
    if (ast === null) lines.push('// The program could not be parsed.');
    // Boxing with `form: 'raw'` neither binds nor canonicalizes; it is how
    // the parser's output serializes to shorthand MathJSON (full-form
    // `{fn: …}` nodes and their `sourceOffsets` collapse away).
    else lines.push(prettyJson(engine.box(ast, { form: 'raw' }).json));
    return lines.join('\n');
  }

  // The views below canonicalize. The recovered AST of a program with parse
  // errors is a guess, and its canonical form would be noise — same policy
  // as `epsil check`, which skips its canonicalization pass on parse errors.
  if (ast === null || errors.length > 0)
    return [
      '// This view needs a program that parses. Fix these first:',
      '//',
      ...diagnosticComments(errors, text),
    ].join('\n');

  resolveLibraryNames(ast, text, engine);
  if (view === 'canonical') return renderCanonical(engine, ast);
  return renderCompiled(engine, ast, view);
}

/** Canonicalize the same Program that the execution and compilation routes use. */
function renderCanonical(
  engine: ComputeEngine,
  ast: MathJsonExpression
): string {
  return [
    '// Canonical MathJSON (nothing evaluated).',
    '',
    prettyJson(engine.box(ast).json),
  ].join('\n');
}

/** The compile targets the views expose. Keys are the names the targets are
 * registered under (what `compile({to})` accepts); `comment` is the line
 * comment the rendered header and error messages must use in that language.
 *
 * `functionBody` marks a target whose `compile()` output is the BODY of a
 * function rather than a standalone program: the last statement is emitted as
 * a bare `return`, which is a syntax error at the top level of a GLSL
 * translation unit. The JavaScript target is the exception — it
 * wraps its own output in an immediately-invoked arrow function, so what it
 * emits runs as written. The view says so in its header instead of silently
 * offering a fragment as a program; wrapping it here is not an option, because
 * the targets' wrapping routes (`compileFunction()`) need declared parameter
 * names and types the view does not have, and decline a declaration body
 * outright. */
const COMPILE_TARGETS = {
  javascript: { title: 'JavaScript', comment: '//', functionBody: false },
  glsl: { title: 'GLSL', comment: '//', functionBody: true },
} as const;

/**
 * The whole program compiled by one of the engine's targets.
 * `fallback: false`: an operator the target has no lowering for should say so
 * here, not be papered over with an interpreter thunk whose source is
 * unprintable.
 */
function renderCompiled(
  engine: ComputeEngine,
  ast: MathJsonExpression,
  target: keyof typeof COMPILE_TARGETS
): string {
  const { title, comment, functionBody } = COMPILE_TARGETS[target];
  const header = `${comment} Compiled to ${title} by the Compute Engine.`;
  try {
    const result = compile(engine.box(ast), { to: target, fallback: false });
    const note = functionBody
      ? [
          `${comment} This is a function BODY — its result leaves through a`,
          `${comment} \`return\`, so it belongs inside a function, not at the`,
          `${comment} top level of a ${title} file.`,
        ]
      : [];
    return [header, ...note, '', result.code, ''].join('\n');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return [
      header,
      '',
      `${comment} This program cannot be compiled to ${title}:`,
      ...message.split('\n').map((line) => `${comment} ${line}`),
    ].join('\n');
  }
}

/** One `// severity, line N: message` comment per diagnostic. */
function diagnosticComments(
  diagnostics: ParsingDiagnostic[],
  text: string
): string[] {
  return diagnostics.map((diagnostic) => {
    const json = diagnosticToJson(diagnostic, text);
    const message = json.message.replaceAll(/\s*\n\s*/g, ' — ');
    return `// ${json.severity}, line ${json.line}: ${message}`;
  });
}

/** Longest line `prettyJson` tries to keep a subtree on. */
const PRETTY_WIDTH = 76;

/**
 * JSON with MathJSON-friendly line breaks: a subtree stays on one line when
 * it fits in `PRETTY_WIDTH` columns, and opens out one operand per line when
 * it does not — unlike `JSON.stringify(x, null, 2)`, which would spread
 * `["Add", "x", 1]` over five lines.
 */
function prettyJson(value: unknown, indent = ''): string {
  const flat = JSON.stringify(value);
  if (
    value === null ||
    typeof value !== 'object' ||
    indent.length + flat.length <= PRETTY_WIDTH
  )
    return flat;

  const inner = indent + '  ';
  if (Array.isArray(value))
    return [
      '[',
      value.map((x) => inner + prettyJson(x, inner)).join(',\n'),
      indent + ']',
    ].join('\n');
  return [
    '{',
    Object.entries(value)
      .map(([k, v]) => `${inner}${JSON.stringify(k)}: ${prettyJson(v, inner)}`)
      .join(',\n'),
    indent + '}',
  ].join('\n');
}
