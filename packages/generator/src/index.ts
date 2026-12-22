export type * from './contracts.js';
export { MANIFEST_PATH } from './contracts.js';

export {
  parseSpec,
  validateSpec,
  specError,
  specFields,
  modelFields,
  parseFieldSpec,
  canonicalJson,
  generatorMessages,
  renderMessage,
  appSpecSchema,
  ACTIONS,
  USER_MODEL,
  RESERVED_COLUMNS,
  FIELD_TYPES,
  MODIFIERS,
  PASS_THROUGH_RULES,
  type SpecIssue,
  type FieldType,
  type ParsedField,
  type FieldParse,
  type FieldIssue,
  type DefaultValue,
  type GeneratorMessageKey,
  declareScopes,
  unscopedActions,
  type ScopeAsideReason,
  type ScopePlan,
} from './spec/index.js';

export {
  discoverAppPlugins,
  appPluginsPiece,
  APP_COMPOSITION,
  WEB_COMPOSITION,
  SHARED_COMPOSITION,
  COMPOSITION_FILES,
  type DiscoveredPlugins,
} from './plugins/index.js';

export {
  generate,
  generateWith,
  composeAppPlugins,
  type ComposeReport,
  collectFiles,
  planFiles,
  orphanPath,
  ORPHANS_DIR,
  BROKEN_FILE,
  scanHuecos,
  mapHuecos,
  emptyHuecos,
  restoreHuecos,
  huecoBodies,
  toLf,
  withEolOf,
  MemoryFileSystem,
  memoryFileSystem,
  joinPath,
  listFiles,
  isSafeRelativePath,
  isConfined,
  writeUnder,
  type ConfinedFileSystem,
  type EngineOptions,
  type EngineReport,
  type OrphanHueco,
  type PlannedFile,
  type Hueco,
  type HuecoProblem,
  type HuecoScan,
} from './engine/index.js';

export { adopt, adoptWith, editedFiles, assertAdopted, resolve, resolveWith, type AdoptResult, type AdoptRefusal, type ResolveResult, type ResolveRefusal } from './ownership/adopt.js';
export { OWNERSHIP_CONTRACT, PROTECTED_PATHS, PROTECTED_EXCEPT, BASE_DIR, MERGES_DIR, protectedPattern, isProtectedPath, basePath, mergePath, ownershipState, baseHash, type OwnershipState } from './ownership/ownership.js';
export { sha256, skeletonHash, specHash, manifestEntry, buildManifest, serializeManifest, parseManifest, generatorVersion, GENERATOR_VERSION } from './manifest/index.js';

export { huecosReport, applyEdits, applyEditsWith, HUECOS_CONTRACT, type HuecosReport, type HuecosFile, type HuecoInfo, type Edit, type EditIssue, type EditRefusal, type EditResult } from './checks/index.js';
export { verify, verifyWith, guard, guardWith, audit, fix, fixWith, AUDITED_DIRS, HAND_MARK, type VerifyOptions, firstDifference, readSpec, SPEC_PATH, lintHuecos, unbalancedBraces, codeOf, LINTED_FILE, type FixReport, type CheckFinding } from './checks/index.js';

export { registeredPieces, piecesOf, PIECE_MODULES } from './pieces/registry.js';
export { actionsBaselineFor, readActionsBaseline, ACTIONS_BASELINE_PATH } from './checks/semantic.js';
