/** Host part `i18n` 1.0.0: texts in the member's language (web/src/i18n.ts). */
import { hostCheck, type HostI18n } from '@solobrand/plugins';
import { currentLocale, t, useLocale } from '../web/src/i18n.js';

export { currentLocale, t, useLocale };

hostCheck<HostI18n>({ currentLocale, t, useLocale });
