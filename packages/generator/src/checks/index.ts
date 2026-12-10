export { verify, verifyWith, guard, guardWith, audit, fix, fixWith, AUDITED_DIRS, HAND_MARK, type FixReport, type VerifyOptions } from './checks.js';
export { firstDifference, readSpec, SPEC_PATH, type CheckFinding } from './support.js';
export { lintHuecos, unbalancedBraces, codeOf, LINTED_FILE } from './lint.js';
export { huecosReport, applyEdits, applyEditsWith, HUECOS_CONTRACT, type HuecosReport, type HuecosFile, type HuecoInfo, type Edit, type EditIssue, type EditRefusal, type EditResult } from './huecos-report.js';
