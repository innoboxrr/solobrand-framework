/** Host part `api` 1.0.0: the API client and how its failures read (web/src/modules/support.ts). */
import { hostCheck, type HostApi } from '@solobrand/plugins';
import { api, errorsOf, translate, useFailure } from '../web/src/modules/support.js';

export { api, errorsOf, translate, useFailure };
export type { Errors, Page } from '../web/src/modules/support.js';

hostCheck<HostApi>({ api, errorsOf, translate, useFailure });
