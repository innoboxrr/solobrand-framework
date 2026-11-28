import type { CoreTokens } from './contracts.js';
import { token } from './errors.js';

export const tokens: CoreTokens = {
  app: token('core.app'),
  config: token('core.config'),
  events: token('core.events'),
  i18n: token('core.i18n'),
  clock: token('core.clock'),
  logger: token('core.logger'),
};
