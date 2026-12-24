/**
 * @solobrand/plugins — plugins and themes inside an app (plugin@1, theme@1).
 *
 * A plugin is a whole module of the app (`plugins/<id>/`), installed by copying its folder
 * and rebuilding, and switched on or off at runtime by the app's administrators. The
 * generator writes the composition (`app/plugins.generated.ts`) from the manifests; the
 * provider gates every plugin route and listener on its state. See docs/es/plugins.md.
 */
export {
  parsePluginManifest,
  parseThemeManifest,
  pluginActionProblems,
  pluginModule,
  pluginTablePrefix,
  settingRule,
  PLUGIN_ID,
  PLUGIN_SCHEMA_URL,
  THEME_SCHEMA_URL,
  type Localized,
  type ManifestIssue,
  type ConsumedContract,
  type ManifestResult,
  type PluginManifest,
  type ThemeManifest,
} from './manifest.js';
export { middlewareUses, missingMiddleware, PLUGIN_LIMIT_FACTORY, type MiddlewareUse, type PluginCode, type PluginLimit } from './limits.js';
export { continuePublicCredits } from './public-credits.js';
export { isExemptibleRoute, LAST_FRAMEWORK_WITHOUT_EXEMPTIONS, pluginExemptions, pluginExempts, type PluginExemption } from './exemptions.js';
export { frameworkFits, PLUGIN_CONTRACT_SAME_AS, resolvePlugins, type ResolveContext, type Resolution } from './resolve.js';
export { satisfies, isRange, isVersion, parseVersion, compareVersions, type Version } from './semver.js';
export { createSecretBox, isStrongAppKey, type SecretBox } from './secrets.js';
export { createPluginRegistry, createPluginStatesTable, PLUGIN_FREE_SERVICES, STATES_TABLE, type PluginRegistry, type PluginState, type PluginSettingsView, type RegistryOptions, type LinkedServices, type ServiceQuota } from './registry.js';
export { runPluginTasks } from './tasks.js';
export { checkScheduled, isDue, DEFAULT_DAILY_CRON, TASK_FREQUENCIES, type PluginTask, type PluginTasksResult, type RunPluginTasksOptions, type SchedulerTick, type TaskFrequency } from './scheduled.js';
export { pluginActionActive, pluginActionRoute, type PluginActionRouteOptions } from './actions.js';
export { checkPluginMessages, definePlugins, defineAppPlugin, pluginAction, type PluginActionHandler, type AppPluginEntry, type CompositionInput, type PluginInput, type PluginMessages, type PluginSet, type ThemeInput } from './compose.js';
export { mountPluginRoutes, pluginsProvider, pluginGate, pluginsToken, registerPluginRoutes, type PluginsProviderOptions } from './provider.js';
export { guardedRouter, PLUGIN_OPEN_PREFIXES, signsIn } from './guarded-routes.js';
export { pluginsMessages } from './messages.js';
export { contractsToken, createContractRegistry, defineContract, provide, type Contract, type ContractRegistry, type Implementation, type Provision } from './contracts.js';
export {
  HOST_PACKAGE,
  HOST_PARTS,
  HOST_PART_NAMES,
  HOST_VERSION,
  exportedNames,
  hostCheck,
  hostPartOfModule,
  isHostPart,
  missingHostExports,
  hostModuleExports,
  parseHostDeclaration,
  type HostApi,
  type HostCurrency,
  type HostDeclaration,
  type HostHttp,
  type HostI18n,
  type HostIssue,
  type HostMedia,
  type HostMediaServer,
  type HostLocalized,
  type HostModule,
  type HostPart,
  type HostPartName,
  type HostPlugins,
  type HostSide,
  type HostTeam,
  type HostTeam11,
} from './host.js';
export { bodyOf, dbOf, fieldError, hostHttp, idParam, invalid, nowIso, parseJson } from './host-http.js';
