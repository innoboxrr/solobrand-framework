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
  pluginModule,
  pluginTablePrefix,
  settingRule,
  PLUGIN_ID,
  PLUGIN_SCHEMA_URL,
  THEME_SCHEMA_URL,
  type Localized,
  type ManifestIssue,
  type ManifestResult,
  type PluginManifest,
  type ThemeManifest,
} from './manifest.js';
export { resolvePlugins, type ResolveContext, type Resolution } from './resolve.js';
export { satisfies, isRange, isVersion, parseVersion, compareVersions, type Version } from './semver.js';
export { createSecretBox, isStrongAppKey, type SecretBox } from './secrets.js';
export { createPluginRegistry, createPluginStatesTable, STATES_TABLE, type PluginRegistry, type PluginState, type PluginSettingsView, type RegistryOptions } from './registry.js';
export { checkPluginMessages, definePlugins, defineAppPlugin, type AppPluginEntry, type CompositionInput, type PluginInput, type PluginMessages, type PluginSet, type ThemeInput } from './compose.js';
export { pluginsProvider, pluginGate, pluginsToken, type PluginsProviderOptions } from './provider.js';
export { pluginsMessages } from './messages.js';
export { contractsToken, createContractRegistry, defineContract, provide, type Contract, type ContractRegistry, type Implementation, type Provision } from './contracts.js';
