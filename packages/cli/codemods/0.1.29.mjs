/** 0.1.29: the plugins' scheduled tasks in the cron (P24-127) and browser errors in the logs (P24-139). */
import clientErrors from './0.1.29-client-errors.mjs';
import pluginTasks from './0.1.29-worker-plugin-tasks.mjs';

export const description = 'src/worker.ts runs the plugins’ scheduled tasks; bootstrap/app.ts and web/src/main.tsx report browser errors';

export default async function (api) {
  await pluginTasks(api);
  await clientErrors(api);
}
