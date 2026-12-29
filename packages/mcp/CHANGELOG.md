# @solobrand/mcp

## 0.2.20

### Patch Changes

- eea70e5: A person's approval in the app's MCP: a change an assistant asks for is approved in the app, on “Your connections”, and then the assistant runs it. What needs nobody says so: `approval: "none"` in the action, or `policy.approval` in the model. An API token that writes through a model's own route gets 403 until then; the assistant uses the app's MCP.
- Updated dependencies [eea70e5]
  - @solobrand/actions@0.2.20
  - @solobrand/generator@0.2.20
  - @solobrand/http@0.2.20
  - @solobrand/auth@0.2.20
  - @solobrand/platform@0.2.20
  - @solobrand/core@0.2.20
  - @solobrand/db@0.2.20

## 0.2.19

### Patch Changes

- Updated dependencies [6f4c532]
- Updated dependencies [f3f491f]
- Updated dependencies [7e4ff44]
- Updated dependencies [7edc88b]
  - @solobrand/http@0.2.19
  - @solobrand/core@0.2.19
  - @solobrand/actions@0.2.19
  - @solobrand/generator@0.2.19
  - @solobrand/auth@0.2.19
  - @solobrand/db@0.2.19
  - @solobrand/platform@0.2.19

## 0.2.18

### Patch Changes

- Updated dependencies [0f4b726]
- Updated dependencies [0c1191f]
  - @solobrand/http@0.2.18
  - @solobrand/generator@0.2.18
  - @solobrand/actions@0.2.18
  - @solobrand/auth@0.2.18
  - @solobrand/platform@0.2.18
  - @solobrand/core@0.2.18
  - @solobrand/db@0.2.18

## 0.2.17

### Patch Changes

- Updated dependencies [b006aad]
  - @solobrand/actions@0.2.17
  - @solobrand/generator@0.2.17
  - @solobrand/auth@0.2.17
  - @solobrand/core@0.2.17
  - @solobrand/db@0.2.17
  - @solobrand/http@0.2.17
  - @solobrand/platform@0.2.17

## 0.2.16

### Patch Changes

- Updated dependencies [9ecda6c]
- Updated dependencies [a7c6808]
  - @solobrand/auth@0.2.16
  - @solobrand/actions@0.2.16
  - @solobrand/platform@0.2.16
  - @solobrand/generator@0.2.16
  - @solobrand/core@0.2.16
  - @solobrand/db@0.2.16
  - @solobrand/http@0.2.16

## 0.2.15

### Patch Changes

- @solobrand/actions@0.2.15
- @solobrand/auth@0.2.15
- @solobrand/core@0.2.15
- @solobrand/db@0.2.15
- @solobrand/generator@0.2.15
- @solobrand/http@0.2.15
- @solobrand/platform@0.2.15

## 0.2.14

### Patch Changes

- 275ff6d: Default scopes, so an app's own MCP is never on with nothing behind it (P26-22-F2). `sb scopes [--write]` and the 0.2.14 codemod declare `<module>:read` / `<module>:write` in app.json for the actions an assistant could use, and list what a person must decide (the team, money, people's data, buyers, models with no owner). `mcp.settings.get` answers `serves`, and `mcp.settings.set` refuses to turn the door on with no scoped action (`conflict`, `no_scoped_actions`). `sb verify` says when actions are waiting for a scope, and `--strict` refuses a hand route with `auth:token` and no `scope:<x>`.
- Updated dependencies [275ff6d]
- Updated dependencies [2f4ff7c]
  - @solobrand/generator@0.2.14
  - @solobrand/auth@0.2.14
  - @solobrand/http@0.2.14
  - @solobrand/actions@0.2.14
  - @solobrand/platform@0.2.14
  - @solobrand/core@0.2.14
  - @solobrand/db@0.2.14

## 0.2.13

### Patch Changes

- Updated dependencies [9b256ae]
  - @solobrand/actions@0.2.13
  - @solobrand/auth@0.2.13
  - @solobrand/generator@0.2.13
  - @solobrand/platform@0.2.13
  - @solobrand/core@0.2.13
  - @solobrand/db@0.2.13
  - @solobrand/http@0.2.13

## 0.2.12

### Patch Changes

- Updated dependencies
  - @solobrand/auth@0.2.12
  - @solobrand/platform@0.2.12
  - @solobrand/actions@0.2.12
  - @solobrand/generator@0.2.12
  - @solobrand/core@0.2.12
  - @solobrand/db@0.2.12
  - @solobrand/http@0.2.12

## 0.2.11

### Patch Changes

- @solobrand/actions@0.2.11
- @solobrand/auth@0.2.11
- @solobrand/core@0.2.11
- @solobrand/db@0.2.11
- @solobrand/generator@0.2.11
- @solobrand/http@0.2.11
- @solobrand/platform@0.2.11

## 0.2.10

### Patch Changes

- Updated dependencies [2cc1f21]
  - @solobrand/generator@0.2.10
  - @solobrand/actions@0.2.10
  - @solobrand/auth@0.2.10
  - @solobrand/core@0.2.10
  - @solobrand/db@0.2.10
  - @solobrand/http@0.2.10
  - @solobrand/platform@0.2.10

## 0.2.9

### Patch Changes

- Updated dependencies [06290e8]
- Updated dependencies [aba8856]
- Updated dependencies [4210f26]
  - @solobrand/db@0.2.9
  - @solobrand/generator@0.2.9
  - @solobrand/actions@0.2.9
  - @solobrand/auth@0.2.9
  - @solobrand/platform@0.2.9
  - @solobrand/core@0.2.9
  - @solobrand/http@0.2.9

## 0.2.8

### Patch Changes

- Updated dependencies [ab21b85]
  - @solobrand/generator@0.2.8
  - @solobrand/actions@0.2.8
  - @solobrand/auth@0.2.8
  - @solobrand/core@0.2.8
  - @solobrand/db@0.2.8
  - @solobrand/http@0.2.8
  - @solobrand/platform@0.2.8

## 0.2.7

### Patch Changes

- Updated dependencies [063e596]
- Updated dependencies [a78142f]
  - @solobrand/generator@0.2.7
  - @solobrand/platform@0.2.7
  - @solobrand/actions@0.2.7
  - @solobrand/auth@0.2.7
  - @solobrand/core@0.2.7
  - @solobrand/db@0.2.7
  - @solobrand/http@0.2.7

## 0.2.6

### Patch Changes

- 886a6b3: An assistant inside the app: `<Assistant />` (`@solobrand/react`) talks to `appAssistant` (`@solobrand/mcp/assistant`), which uses the app's actions with the session of whoever is signed in. Reads run by themselves; every change is shown first and waits for a click. The owner pays each answer in credits, with the same daily cap per person, and turns it on apart from the MCP. New apps are born with it mounted and off. `sb upgrade` mounts it in an existing app too.
- ff6c114: `sb upgrade` wires door B's OAuth, the assistant and the automations into an existing app that has the two doors: its routes, its providers, its panel and its `app.json`, next to the app's own lines. If the door for assistants (the app's own MCP) is already on, after upgrading people can also connect to it by signing in (OAuth), not only with a key. Nothing else is switched on, and what does not fit is left alone and told. `appMcp(...).wiring` gives `appAssistant` the same actions and the same team as door B.
- Updated dependencies [6467a2e]
- Updated dependencies [d20fa59]
- Updated dependencies [cba3d90]
  - @solobrand/actions@0.2.6
  - @solobrand/platform@0.2.6
  - @solobrand/generator@0.2.6
  - @solobrand/auth@0.2.6
  - @solobrand/core@0.2.6
  - @solobrand/db@0.2.6
  - @solobrand/http@0.2.6

## 0.2.5

### Patch Changes

- f30b5c6: The app's own MCP (door B) can be connected by signing in: OAuth 2.1 with PKCE, dynamic client registration, a consent page that lists the actions each scope opens, one-hour access tokens, rotating refresh tokens and a page to end connections. New apps are born with it mounted, and still off until the owner turns the door on. In an existing app nothing changes until you add `oauth: true` to `appMcp` and mount its routes: copy them from a new app's `app/routes/solobrand.ts` and its `app.json`. `tokens.revokeAll(userId)` and any password change also end a person's OAuth connections.
- 1d4e926: An app's buyers can connect their own assistant to its MCP by OAuth, signing in with the mailed link or Google they already use; they only see buyer actions that declare a scope, over their own rows and with their own credit cap. Nothing to mount: `buyersProvider` and `appMcp({ oauth: true })` find each other. Behaviour change: an action with `who: { buyer: true, scope }` is now for buyers only; if your team runs it too, add `user: true` (or a `permission`) and check `call.principal.kind`. Blocking a buyer also ends their connections.
- 327a588: The app's own MCP speaks protocol 2026-07-28 (no `initialize`, `server/discover`, per-request metadata and matching headers) on the same `/mcp` that keeps serving 2025-11-25 and older clients. Nothing to change in the app.
- Updated dependencies [a79c41b]
- Updated dependencies [f30b5c6]
- Updated dependencies [1d4e926]
  - @solobrand/actions@0.2.5
  - @solobrand/generator@0.2.5
  - @solobrand/auth@0.2.5
  - @solobrand/core@0.2.5
  - @solobrand/db@0.2.5
  - @solobrand/http@0.2.5

## 0.2.4

### Patch Changes

- Updated dependencies [b3bc0fe]
  - @solobrand/actions@0.2.4
  - @solobrand/generator@0.2.4
  - @solobrand/auth@0.2.4
  - @solobrand/core@0.2.4
  - @solobrand/db@0.2.4
  - @solobrand/http@0.2.4

## 0.2.3

### Patch Changes

- Updated dependencies [7e80069]
  - @solobrand/actions@0.2.3
  - @solobrand/generator@0.2.3
  - @solobrand/auth@0.2.3
  - @solobrand/core@0.2.3
  - @solobrand/db@0.2.3
  - @solobrand/http@0.2.3

## 0.2.2

### Patch Changes

- Updated dependencies [e4c25de]
  - @solobrand/actions@0.2.2
  - @solobrand/generator@0.2.2
  - @solobrand/auth@0.2.2
  - @solobrand/core@0.2.2
  - @solobrand/db@0.2.2
  - @solobrand/http@0.2.2

## 0.2.1

### Patch Changes

- Updated dependencies [9388fcc]
  - @solobrand/generator@0.2.1
  - @solobrand/actions@0.2.1
  - @solobrand/auth@0.2.1
  - @solobrand/core@0.2.1
  - @solobrand/db@0.2.1
  - @solobrand/http@0.2.1

## 0.2.0

### Minor Changes

- 119822d: `sb new` is born with the two doors to the app's actions (M12): `app/routes/solobrand.ts` mounts the manifest `/.well-known/solobrand.json`, SoloBrand's signed door `POST /api/solobrand/actions` (it answers 503 until SoloBrand sets the app's own `SOLOBRAND_ACTIONS_KEY`) and the app's own MCP at `/mcp`, born off (its switch lives in the app's D1, so a clone is off too). app.json declares them public and exempt from the action lock. `capabilities.mcp` no longer publishes `enabled`: an off door is not announced, SoloBrand reads the switch through the signed channel. The generated `app/actions.generated.ts` imports `formRequestAction` only when the app has CRUD.
- bc4a17e: The app's own MCP, door B (M11): `@solobrand/mcp/runtime` (Workers, no Node) serves `POST /mcp` — stateless Streamable HTTP, JSON-RPC `initialize`, `ping`, `tools/list`, `tools/call` — with the app's registered actions as tools, through the same `ActionRunner` as the screen (owner filter, permission, validation, audit, idempotency, credits per person and day, two-step yes for `confirm`). Phase 1 credential: the app's API token `sb_<id>_…` and its scopes. Off when the app is born and in every clone (`sb_mcp_settings` in the app's D1, per audience `team`/`customers`); the owner turns it on with `setMcpAudience`. `capability(ctx)` is `capabilities.mcp` of `/.well-known/solobrand.json`.
- 23b6178: The owner's console for the app's MCP (P4): `mcpSettingsOperations()` gives door A two signed operations, `mcp.settings.get` (the switch, the credit caps and what still needs one) and `mcp.settings.set` (caps and switch in one call, checked whole before anything is written, never turning an audience on while an MCP action that spends credits has no cap, and never customers without the team). `capabilities.mcp` in `/.well-known/solobrand.json` no longer announces whether the door is on: `mcpCapability()` is synchronous and stateless, `{ version, endpoint, auth }`.

### Patch Changes

- Updated dependencies [c724985]
- Updated dependencies [9b6c309]
- Updated dependencies [f7b71a6]
- Updated dependencies [a32c178]
- Updated dependencies [9544571]
- Updated dependencies [145af01]
- Updated dependencies [94c5b70]
- Updated dependencies [119822d]
- Updated dependencies [7a7ee43]
- Updated dependencies [c533cb4]
- Updated dependencies [68b3ed8]
- Updated dependencies [06b0655]
- Updated dependencies [9d1f9ba]
- Updated dependencies [311a7cd]
  - @solobrand/generator@0.2.0
  - @solobrand/actions@0.2.0
  - @solobrand/http@0.2.0
  - @solobrand/auth@0.2.0
  - @solobrand/core@0.2.0
  - @solobrand/db@0.2.0

## 0.1.71

### Patch Changes

- @solobrand/generator@0.1.71
- @solobrand/core@0.1.71

## 0.1.70

### Patch Changes

- @solobrand/generator@0.1.70
- @solobrand/core@0.1.70

## 0.1.69

### Patch Changes

- @solobrand/generator@0.1.69
- @solobrand/core@0.1.69

## 0.1.68

### Patch Changes

- @solobrand/generator@0.1.68
- @solobrand/core@0.1.68

## 0.1.67

### Patch Changes

- @solobrand/generator@0.1.67
- @solobrand/core@0.1.67

## 0.1.66

### Patch Changes

- @solobrand/generator@0.1.66
- @solobrand/core@0.1.66

## 0.1.65

### Patch Changes

- @solobrand/core@0.1.65
- @solobrand/generator@0.1.65

## 0.1.64

### Patch Changes

- @solobrand/core@0.1.64
- @solobrand/generator@0.1.64

## 0.1.63

### Patch Changes

- Updated dependencies [46b3688]
  - @solobrand/generator@0.1.63
  - @solobrand/core@0.1.63

## 0.1.62

### Patch Changes

- @solobrand/generator@0.1.62
- @solobrand/core@0.1.62

## 0.1.61

### Patch Changes

- @solobrand/core@0.1.61
- @solobrand/generator@0.1.61

## 0.1.60

### Patch Changes

- @solobrand/core@0.1.60
- @solobrand/generator@0.1.60

## 0.1.59

### Patch Changes

- 8afdea6: Security: zod ^4.6.7 (GHSA-mrhx-c7xc-m3w5, memory exhaustion while validating oversized constrained collections; no zod 3 is patched). `ConfigSection` schemas are zod 4 types, so codemod 0.1.59 moves the app's own `zod` to ^4.6.7. `@solobrand/react` accepts react-router-dom `^6.28.0 || ^7.18.7` (6.x has unpatched advisories, among them an open redirect through `\` in `<Link>`/`useNavigate`), and `sb new` writes 7.18.7; an existing app moves when it is ready. cross-spawn fixed in the lockfile.
- Updated dependencies [8afdea6]
  - @solobrand/core@0.1.59
  - @solobrand/generator@0.1.59

## 0.1.58

### Patch Changes

- @solobrand/generator@0.1.58
- @solobrand/core@0.1.58

## 0.1.57

### Patch Changes

- Updated dependencies [d3ca44c]
  - @solobrand/generator@0.1.57
  - @solobrand/core@0.1.57

## 0.1.56

### Patch Changes

- Updated dependencies [744011a]
  - @solobrand/generator@0.1.56
  - @solobrand/core@0.1.56

## 0.1.55

### Patch Changes

- Updated dependencies [dc1ff86]
  - @solobrand/generator@0.1.55
  - @solobrand/core@0.1.55

## 0.1.54

### Patch Changes

- Updated dependencies [72a6a98]
  - @solobrand/generator@0.1.54
  - @solobrand/core@0.1.54

## 0.1.53

### Patch Changes

- Updated dependencies [44b924d]
  - @solobrand/generator@0.1.53
  - @solobrand/core@0.1.53

## 0.1.52

### Patch Changes

- @solobrand/core@0.1.52
- @solobrand/generator@0.1.52

## 0.1.51

### Patch Changes

- Updated dependencies [4b2ad1e]
  - @solobrand/generator@0.1.51
  - @solobrand/core@0.1.51

## 0.1.50

### Patch Changes

- Updated dependencies [b1532d2]
  - @solobrand/generator@0.1.50
  - @solobrand/core@0.1.50

## 0.1.49

### Patch Changes

- Updated dependencies [ced1704]
  - @solobrand/generator@0.1.49
  - @solobrand/core@0.1.49

## 0.1.48

### Patch Changes

- Updated dependencies [5dde1dd]
  - @solobrand/generator@0.1.48
  - @solobrand/core@0.1.48

## 0.1.47

### Patch Changes

- Updated dependencies [cc1264b]
  - @solobrand/generator@0.1.47
  - @solobrand/core@0.1.47

## 0.1.46

### Patch Changes

- @solobrand/core@0.1.46
- @solobrand/generator@0.1.46

## 0.1.45

### Patch Changes

- @solobrand/generator@0.1.45
- @solobrand/core@0.1.45

## 0.1.44

### Patch Changes

- Updated dependencies [10359d4]
  - @solobrand/generator@0.1.44
  - @solobrand/core@0.1.44

## 0.1.43

### Patch Changes

- @solobrand/generator@0.1.43
- @solobrand/core@0.1.43

## 0.1.42

### Patch Changes

- @solobrand/generator@0.1.42
- @solobrand/core@0.1.42

## 0.1.41

### Patch Changes

- @solobrand/generator@0.1.41
- @solobrand/core@0.1.41

## 0.1.40

### Patch Changes

- Updated dependencies [4e57402]
  - @solobrand/generator@0.1.40
  - @solobrand/core@0.1.40

## 0.1.39

### Patch Changes

- @solobrand/generator@0.1.39
- @solobrand/core@0.1.39

## 0.1.38

### Patch Changes

- @solobrand/generator@0.1.38
- @solobrand/core@0.1.38

## 0.1.37

### Patch Changes

- Updated dependencies [5c59d77]
  - @solobrand/generator@0.1.37
  - @solobrand/core@0.1.37

## 0.1.36

### Patch Changes

- Updated dependencies [dfbeb8b]
  - @solobrand/core@0.1.36
  - @solobrand/generator@0.1.36

## 0.1.35

### Patch Changes

- Updated dependencies [e4a12ce]
  - @solobrand/generator@0.1.35
  - @solobrand/core@0.1.35

## 0.1.34

### Patch Changes

- @solobrand/generator@0.1.34
- @solobrand/core@0.1.34

## 0.1.33

### Patch Changes

- @solobrand/core@0.1.33
- @solobrand/generator@0.1.33

## 0.1.32

### Patch Changes

- @solobrand/generator@0.1.32
- @solobrand/core@0.1.32

## 0.1.31

### Patch Changes

- @solobrand/core@0.1.31
- @solobrand/generator@0.1.31

## 0.1.30

### Patch Changes

- Updated dependencies [7e4f376]
  - @solobrand/generator@0.1.30
  - @solobrand/core@0.1.30

## 0.1.29

### Patch Changes

- @solobrand/generator@0.1.29
- @solobrand/core@0.1.29

## 0.1.28

### Patch Changes

- Updated dependencies [6483e86]
  - @solobrand/generator@0.1.28
  - @solobrand/core@0.1.28

## 0.1.27

### Patch Changes

- Updated dependencies [c64b2c5]
  - @solobrand/generator@0.1.27
  - @solobrand/core@0.1.27

## 0.1.26

### Patch Changes

- Updated dependencies [d2c5c45]
  - @solobrand/generator@0.1.26
  - @solobrand/core@0.1.26

## 0.1.25

### Patch Changes

- Updated dependencies
  - @solobrand/core@0.1.25
  - @solobrand/generator@0.1.25

## 0.1.24

### Patch Changes

- @solobrand/core@0.1.24
- @solobrand/generator@0.1.24

## 0.1.23

### Patch Changes

- @solobrand/core@0.1.23
- @solobrand/generator@0.1.23

## 0.1.22

### Patch Changes

- @solobrand/core@0.1.22
- @solobrand/generator@0.1.22

## 0.1.21

### Patch Changes

- Updated dependencies [22913f0]
  - @solobrand/generator@0.1.21
  - @solobrand/core@0.1.21

## 0.1.20

### Patch Changes

- @solobrand/core@0.1.20
- @solobrand/generator@0.1.20

## 0.1.19

### Patch Changes

- @solobrand/core@0.1.19
- @solobrand/generator@0.1.19

## 0.1.18

### Patch Changes

- @solobrand/core@0.1.18
- @solobrand/generator@0.1.18

## 0.1.17

### Patch Changes

- Updated dependencies [78a8d33]
  - @solobrand/generator@0.1.17
  - @solobrand/core@0.1.17

## 0.1.16

### Patch Changes

- @solobrand/core@0.1.16
- @solobrand/generator@0.1.16

## 0.1.15

### Patch Changes

- Updated dependencies [bfaab4b]
  - @solobrand/generator@0.1.15
  - @solobrand/core@0.1.15

## 0.1.14

### Patch Changes

- Updated dependencies [8075af5]
  - @solobrand/generator@0.1.14
  - @solobrand/core@0.1.14

## 0.1.13

### Patch Changes

- @solobrand/generator@0.1.13
- @solobrand/core@0.1.13

## 0.1.12

### Patch Changes

- @solobrand/core@0.1.12
- @solobrand/generator@0.1.12

## 0.1.11

### Patch Changes

- Updated dependencies [24381bd]
  - @solobrand/generator@0.1.11
  - @solobrand/core@0.1.11

## 0.1.10

### Patch Changes

- Updated dependencies [d5e9eda]
  - @solobrand/core@0.1.10
  - @solobrand/generator@0.1.10

## 0.1.9

### Patch Changes

- Updated dependencies [688bf90]
  - @solobrand/generator@0.1.9
  - @solobrand/core@0.1.9

## 0.1.8

### Patch Changes

- @solobrand/core@0.1.8
- @solobrand/generator@0.1.8

## 0.1.7

### Patch Changes

- Updated dependencies [84015a9]
- Updated dependencies [1c7ca9b]
- Updated dependencies [4ef3271]
- Updated dependencies [20d0a0c]
  - @solobrand/generator@0.1.7
  - @solobrand/core@0.1.7

## 0.1.6

### Patch Changes

- Updated dependencies [6232093]
  - @solobrand/core@0.1.6
  - @solobrand/generator@0.1.6

## 0.1.5

### Patch Changes

- Updated dependencies [77dd07f]
  - @solobrand/generator@0.1.5
  - @solobrand/core@0.1.5

## 0.1.4

### Patch Changes

- Updated dependencies [cc26c50]
  - @solobrand/generator@0.1.4
  - @solobrand/core@0.1.4

## 0.1.3

### Patch Changes

- @solobrand/core@0.1.3
- @solobrand/generator@0.1.3

## 0.1.2

### Patch Changes

- @solobrand/core@0.1.2
- @solobrand/generator@0.1.2

## 0.1.1

### Patch Changes

- @solobrand/core@0.1.1
- @solobrand/generator@0.1.1

## 0.1.0

First public release of the SoloBrand framework. Start a new app with `npx @solobrand/cli new my-app`.
