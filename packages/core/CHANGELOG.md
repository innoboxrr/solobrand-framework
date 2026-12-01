# @solobrand/core

## 0.1.9

## 0.1.8

## 0.1.7

## 0.1.6

### Patch Changes

- 6232093: A plugin's `lang/es.json` and `lang/en.json` are composed by `sb generate` (Worker: `plugins.messages`, registered by `pluginsProvider`; browser: `messages` on each `webPlugins` entry). Keys must start with the plugin's module and exist in both languages. A text the app already has in its own `lang/` wins. `Translator.has(locale, key)` is new (optional in the contract). Apps that listed plugin texts by hand can drop that wiring after `sb generate`.

## 0.1.5

## 0.1.4

## 0.1.3

## 0.1.2

## 0.1.1

## 0.1.0

First public release of the SoloBrand framework. Start a new app with `npx @solobrand/cli new my-app`.
