---
"@solobrand/plugins": patch
"@solobrand/cli": patch
---

P24-127: a plugin's scheduled tasks. `defineAppPlugin({ scheduled: [{ name, every: 'every_5_minutes' | 'hourly' | 'daily', run(app, at) }] })`; the app's cron calls `runPluginTasks(app, plugins, controller, { dailyCron: PRUNE_CRON })` and a task runs only when due and while its plugin is active (one failing is logged as `plugins.task_failed` and never stops the rest). Plugins add no crons: they ride the app's two. `sb new`'s `src/worker.ts` has the call; codemod 0.1.29 adds it to an app's worker before its `ctx.waitUntil(Promise.all(jobs)…)`, keeping the app's own jobs.
