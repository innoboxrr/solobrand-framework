// @a-mano — written by `sb new`, the app's from here on (framework wiring).
/**
 * The app's automations: «when this happens, run that action», made on its screens by whoever manages
 * the app (`<Automations />`, /app/automations). They listen to the events app.json, the actions and the
 * plugins declare, and to the cron; each run goes through the same runner and gates as the screen, as the
 * person who made it. What runs alone is what its declaration says (`autonomy: auto`); a change is
 * otherwise prepared and waits for that person.
 */
import { appAutomations, automationEvents } from '@solobrand/actions/automations';
import spec from '../app.json';
import { actions } from './actions.generated.js';
import { plugins } from './plugins.generated.js';

const catalog = [...actions, ...plugins.actions];

export const automations = appAutomations({ actions: catalog, events: automationEvents({ models: spec.models, actions: catalog, plugins: plugins.plugins }) });
