---
'@solobrand/actions': minor
---

Credits in the action runner (M4): an action that spends credits (`credits: metered|fixed` with its `services`) runs for the app's end users (MCP, assistant, flows) only under a daily cap per principal that the app's owner sets (`setCreditCap(db, '*' | action, { daily, perCall })`); without one it answers `credit_cap_missing` and is not listed, past it `credit_cap_reached`. `d1CreditGate(db)` holds the credits atomically before running and gives them back if the run fails.
