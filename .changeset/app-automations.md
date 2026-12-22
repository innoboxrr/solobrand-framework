---
'@solobrand/actions': patch
'@solobrand/platform': patch
'@solobrand/plugins': patch
'@solobrand/react': patch
'@solobrand/cli': patch
---

Automations inside the app: "when this happens, run that action", made on its screens by whoever manages it (`<Automations />` and `@solobrand/actions/automations`). They run as the person who made them, through the same gates, audit and credit caps as every other surface. Only actions declared `autonomy: auto` run alone; any other change waits for that person's click. New apps are born with the page mounted. In an existing app nothing changes until you copy `app/automations.ts`, its provider, routes and page from a new app. `platformProvider` now also tells the app of each event it emits (`platform.event_emitted` on `app.events`), and `runPluginTasks` of each cron tick (`schedule.tick`).
