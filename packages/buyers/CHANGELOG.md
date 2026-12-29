# @solobrand/buyers

## 0.2.20

### Patch Changes

- Updated dependencies [eea70e5]
  - @solobrand/http@0.2.20
  - @solobrand/auth@0.2.20
  - @solobrand/platform@0.2.20
  - @solobrand/core@0.2.20
  - @solobrand/db@0.2.20

## 0.2.19

### Patch Changes

- Updated dependencies [6f4c532]
- Updated dependencies [f3f491f]
- Updated dependencies [7edc88b]
  - @solobrand/http@0.2.19
  - @solobrand/core@0.2.19
  - @solobrand/auth@0.2.19
  - @solobrand/db@0.2.19
  - @solobrand/platform@0.2.19

## 0.2.18

### Patch Changes

- Updated dependencies [0f4b726]
  - @solobrand/http@0.2.18
  - @solobrand/auth@0.2.18
  - @solobrand/platform@0.2.18
  - @solobrand/core@0.2.18
  - @solobrand/db@0.2.18

## 0.2.17

### Patch Changes

- @solobrand/auth@0.2.17
- @solobrand/core@0.2.17
- @solobrand/db@0.2.17
- @solobrand/http@0.2.17
- @solobrand/platform@0.2.17

## 0.2.16

### Patch Changes

- Updated dependencies [9ecda6c]
  - @solobrand/auth@0.2.16
  - @solobrand/platform@0.2.16
  - @solobrand/core@0.2.16
  - @solobrand/db@0.2.16
  - @solobrand/http@0.2.16

## 0.2.15

### Patch Changes

- @solobrand/auth@0.2.15
- @solobrand/core@0.2.15
- @solobrand/db@0.2.15
- @solobrand/http@0.2.15
- @solobrand/platform@0.2.15

## 0.2.14

### Patch Changes

- Updated dependencies [2f4ff7c]
  - @solobrand/auth@0.2.14
  - @solobrand/http@0.2.14
  - @solobrand/platform@0.2.14
  - @solobrand/core@0.2.14
  - @solobrand/db@0.2.14

## 0.2.13

### Patch Changes

- 9b256ae: Screen actions can set declared cookies and take a file as their body (P26-22-P6). `cookies: ["sb_cart"]` lets the action's code call `call.cookie(name, value, { maxAge })`; only its screen route writes it (`HttpOnly; Secure; SameSite=Lax; Path=/`), only on success, never into the audit or the idempotency store, and every other surface ignores it. A framework cookie (`FRAMEWORK_COOKIES`, now one list in @solobrand/auth that buyers re-exports), a `__Host-`/`__Secure-` name or a non-token name is refused, so opening or closing a session never becomes an action. `binary: { types, max_bytes }` with one `binary` input field makes the body the file: only `surfaces: ["ui"]`, a POST or PUT, types from `BINARY_TYPES` (what @solobrand/storage proves by the bytes: no markup, nothing executable), a cap of up to 16 MiB enforced while reading (a larger Content-Length is 413 unread), the type checked by the bytes before the code runs (`ActionFile.type`), and only its type, size and sha256 kept. Its other fields come in the query string, so none may be `secret`.
- Updated dependencies [9b256ae]
  - @solobrand/auth@0.2.13
  - @solobrand/platform@0.2.13
  - @solobrand/core@0.2.13
  - @solobrand/db@0.2.13
  - @solobrand/http@0.2.13

## 0.2.12

### Patch Changes

- Updated dependencies
  - @solobrand/auth@0.2.12
  - @solobrand/platform@0.2.12
  - @solobrand/core@0.2.12
  - @solobrand/db@0.2.12
  - @solobrand/http@0.2.12

## 0.2.11

### Patch Changes

- @solobrand/auth@0.2.11
- @solobrand/core@0.2.11
- @solobrand/db@0.2.11
- @solobrand/http@0.2.11
- @solobrand/platform@0.2.11

## 0.2.10

### Patch Changes

- @solobrand/auth@0.2.10
- @solobrand/core@0.2.10
- @solobrand/db@0.2.10
- @solobrand/http@0.2.10
- @solobrand/platform@0.2.10

## 0.2.9

### Patch Changes

- Updated dependencies [06290e8]
  - @solobrand/db@0.2.9
  - @solobrand/auth@0.2.9
  - @solobrand/platform@0.2.9
  - @solobrand/core@0.2.9
  - @solobrand/http@0.2.9

## 0.2.8

### Patch Changes

- @solobrand/auth@0.2.8
- @solobrand/core@0.2.8
- @solobrand/db@0.2.8
- @solobrand/http@0.2.8
- @solobrand/platform@0.2.8

## 0.2.7

### Patch Changes

- Updated dependencies [a78142f]
  - @solobrand/platform@0.2.7
  - @solobrand/auth@0.2.7
  - @solobrand/core@0.2.7
  - @solobrand/db@0.2.7
  - @solobrand/http@0.2.7

## 0.2.6

### Patch Changes

- Updated dependencies [6467a2e]
- Updated dependencies [d20fa59]
  - @solobrand/platform@0.2.6
  - @solobrand/auth@0.2.6
  - @solobrand/core@0.2.6
  - @solobrand/db@0.2.6
  - @solobrand/http@0.2.6

## 0.2.5

### Patch Changes

- 1d4e926: An app's buyers can connect their own assistant to its MCP by OAuth, signing in with the mailed link or Google they already use; they only see buyer actions that declare a scope, over their own rows and with their own credit cap. Nothing to mount: `buyersProvider` and `appMcp({ oauth: true })` find each other. Behaviour change: an action with `who: { buyer: true, scope }` is now for buyers only; if your team runs it too, add `user: true` (or a `permission`) and check `call.principal.kind`. Blocking a buyer also ends their connections.
- Updated dependencies [f30b5c6]
- Updated dependencies [1d4e926]
  - @solobrand/auth@0.2.5
  - @solobrand/platform@0.2.5
  - @solobrand/core@0.2.5
  - @solobrand/db@0.2.5
  - @solobrand/http@0.2.5

## 0.2.4

### Patch Changes

- Updated dependencies [b3bc0fe]
  - @solobrand/platform@0.2.4
  - @solobrand/auth@0.2.4
  - @solobrand/core@0.2.4
  - @solobrand/db@0.2.4
  - @solobrand/http@0.2.4

## 0.2.3

### Patch Changes

- @solobrand/auth@0.2.3
- @solobrand/core@0.2.3
- @solobrand/db@0.2.3
- @solobrand/http@0.2.3
- @solobrand/platform@0.2.3

## 0.2.2

### Patch Changes

- @solobrand/auth@0.2.2
- @solobrand/core@0.2.2
- @solobrand/db@0.2.2
- @solobrand/http@0.2.2
- @solobrand/platform@0.2.2

## 0.2.1

### Patch Changes

- @solobrand/auth@0.2.1
- @solobrand/core@0.2.1
- @solobrand/db@0.2.1
- @solobrand/http@0.2.1
- @solobrand/platform@0.2.1

## 0.2.0

### Patch Changes

- Updated dependencies [9b6c309]
- Updated dependencies [a32c178]
- Updated dependencies [145af01]
- Updated dependencies [311a7cd]
  - @solobrand/http@0.2.0
  - @solobrand/platform@0.2.0
  - @solobrand/auth@0.2.0
  - @solobrand/core@0.2.0
  - @solobrand/db@0.2.0

## 0.1.71

### Patch Changes

- Updated dependencies [8304768]
  - @solobrand/platform@0.1.71
  - @solobrand/auth@0.1.71
  - @solobrand/core@0.1.71
  - @solobrand/db@0.1.71
  - @solobrand/http@0.1.71

## 0.1.70

### Patch Changes

- Updated dependencies [a78f9c2]
  - @solobrand/platform@0.1.70
  - @solobrand/auth@0.1.70
  - @solobrand/core@0.1.70
  - @solobrand/db@0.1.70
  - @solobrand/http@0.1.70

## 0.1.69

### Patch Changes

- Updated dependencies [7ba0d61]
- Updated dependencies [323d117]
  - @solobrand/platform@0.1.69
  - @solobrand/auth@0.1.69
  - @solobrand/core@0.1.69
  - @solobrand/db@0.1.69
  - @solobrand/http@0.1.69

## 0.1.68

### Patch Changes

- Updated dependencies [4b1a875]
  - @solobrand/platform@0.1.68
  - @solobrand/auth@0.1.68
  - @solobrand/core@0.1.68
  - @solobrand/db@0.1.68
  - @solobrand/http@0.1.68

## 0.1.67

### Patch Changes

- Updated dependencies [1cef43a]
  - @solobrand/platform@0.1.67
  - @solobrand/auth@0.1.67
  - @solobrand/core@0.1.67
  - @solobrand/db@0.1.67
  - @solobrand/http@0.1.67

## 0.1.66

### Patch Changes

- Updated dependencies [c3b9326]
  - @solobrand/platform@0.1.66
  - @solobrand/auth@0.1.66
  - @solobrand/core@0.1.66
  - @solobrand/db@0.1.66
  - @solobrand/http@0.1.66

## 0.1.65

### Patch Changes

- @solobrand/auth@0.1.65
- @solobrand/core@0.1.65
- @solobrand/db@0.1.65
- @solobrand/http@0.1.65
- @solobrand/platform@0.1.65

## 0.1.64

### Patch Changes

- @solobrand/auth@0.1.64
- @solobrand/core@0.1.64
- @solobrand/db@0.1.64
- @solobrand/http@0.1.64
- @solobrand/platform@0.1.64

## 0.1.63

### Patch Changes

- @solobrand/auth@0.1.63
- @solobrand/core@0.1.63
- @solobrand/db@0.1.63
- @solobrand/http@0.1.63
- @solobrand/platform@0.1.63

## 0.1.62

### Patch Changes

- Updated dependencies [ea562f7]
  - @solobrand/platform@0.1.62
  - @solobrand/auth@0.1.62
  - @solobrand/http@0.1.62
  - @solobrand/core@0.1.62
  - @solobrand/db@0.1.62

## 0.1.61

### Patch Changes

- @solobrand/auth@0.1.61
- @solobrand/core@0.1.61
- @solobrand/db@0.1.61
- @solobrand/http@0.1.61
- @solobrand/platform@0.1.61

## 0.1.60

### Patch Changes

- @solobrand/auth@0.1.60
- @solobrand/core@0.1.60
- @solobrand/db@0.1.60
- @solobrand/http@0.1.60
- @solobrand/platform@0.1.60

## 0.1.59

### Patch Changes

- Updated dependencies [8afdea6]
  - @solobrand/core@0.1.59
  - @solobrand/auth@0.1.59
  - @solobrand/db@0.1.59
  - @solobrand/http@0.1.59
  - @solobrand/platform@0.1.59

## 0.1.58

### Patch Changes

- @solobrand/auth@0.1.58
- @solobrand/core@0.1.58
- @solobrand/db@0.1.58
- @solobrand/http@0.1.58
- @solobrand/platform@0.1.58

## 0.1.57

### Patch Changes

- @solobrand/auth@0.1.57
- @solobrand/core@0.1.57
- @solobrand/db@0.1.57
- @solobrand/http@0.1.57
- @solobrand/platform@0.1.57

## 0.1.56

### Patch Changes

- @solobrand/auth@0.1.56
- @solobrand/core@0.1.56
- @solobrand/db@0.1.56
- @solobrand/http@0.1.56
- @solobrand/platform@0.1.56

## 0.1.55

### Patch Changes

- @solobrand/auth@0.1.55
- @solobrand/core@0.1.55
- @solobrand/db@0.1.55
- @solobrand/http@0.1.55
- @solobrand/platform@0.1.55

## 0.1.54

### Patch Changes

- @solobrand/auth@0.1.54
- @solobrand/core@0.1.54
- @solobrand/db@0.1.54
- @solobrand/http@0.1.54
- @solobrand/platform@0.1.54

## 0.1.53

### Patch Changes

- @solobrand/auth@0.1.53
- @solobrand/core@0.1.53
- @solobrand/db@0.1.53
- @solobrand/http@0.1.53
- @solobrand/platform@0.1.53

## 0.1.52

### Patch Changes

- @solobrand/auth@0.1.52
- @solobrand/core@0.1.52
- @solobrand/db@0.1.52
- @solobrand/http@0.1.52
- @solobrand/platform@0.1.52

## 0.1.51

### Patch Changes

- @solobrand/auth@0.1.51
- @solobrand/core@0.1.51
- @solobrand/db@0.1.51
- @solobrand/http@0.1.51
- @solobrand/platform@0.1.51

## 0.1.50

### Patch Changes

- b1532d2: `sb verify --strict` (SoloBrand's push check) judges every file of app/ as errors (P24-180): a hand route outside `auth`/`buyer` or a FormRequest whose `authorize` returns `true` must be listed in the new app.json `public` (`routes: ["GET /api/health", …]`, `requests: [...]`); the finding prints the exact entry. Routes are named with the group prefixes of their file. `// @public` is gone: app.json is the one place. `@solobrand/buyers` registers a `buyer` middleware (401 `buyers.signed_out` without a buyer), which the checks count as signed in. `sb new`'s app.json lists `GET /api/health`; the golden runs verify and guard with `--strict`.
  - @solobrand/auth@0.1.50
  - @solobrand/core@0.1.50
  - @solobrand/db@0.1.50
  - @solobrand/http@0.1.50
  - @solobrand/platform@0.1.50

## 0.1.49

### Patch Changes

- @solobrand/auth@0.1.49
- @solobrand/core@0.1.49
- @solobrand/db@0.1.49
- @solobrand/http@0.1.49
- @solobrand/platform@0.1.49

## 0.1.48

### Patch Changes

- @solobrand/auth@0.1.48
- @solobrand/core@0.1.48
- @solobrand/db@0.1.48
- @solobrand/http@0.1.48
- @solobrand/platform@0.1.48

## 0.1.47

### Patch Changes

- @solobrand/auth@0.1.47
- @solobrand/core@0.1.47
- @solobrand/db@0.1.47
- @solobrand/http@0.1.47
- @solobrand/platform@0.1.47

## 0.1.46

### Patch Changes

- @solobrand/auth@0.1.46
- @solobrand/core@0.1.46
- @solobrand/db@0.1.46
- @solobrand/http@0.1.46
- @solobrand/platform@0.1.46

## 0.1.45

### Patch Changes

- @solobrand/auth@0.1.45
- @solobrand/core@0.1.45
- @solobrand/db@0.1.45
- @solobrand/http@0.1.45
- @solobrand/platform@0.1.45

## 0.1.44

### Patch Changes

- @solobrand/auth@0.1.44
- @solobrand/core@0.1.44
- @solobrand/db@0.1.44
- @solobrand/http@0.1.44
- @solobrand/platform@0.1.44

## 0.1.43

### Patch Changes

- @solobrand/auth@0.1.43
- @solobrand/core@0.1.43
- @solobrand/db@0.1.43
- @solobrand/http@0.1.43
- @solobrand/platform@0.1.43

## 0.1.42

### Patch Changes

- @solobrand/auth@0.1.42
- @solobrand/core@0.1.42
- @solobrand/db@0.1.42
- @solobrand/http@0.1.42
- @solobrand/platform@0.1.42

## 0.1.41

### Patch Changes

- Updated dependencies [db98092]
  - @solobrand/http@0.1.41
  - @solobrand/auth@0.1.41
  - @solobrand/platform@0.1.41
  - @solobrand/core@0.1.41
  - @solobrand/db@0.1.41

## 0.1.40

### Patch Changes

- @solobrand/auth@0.1.40
- @solobrand/core@0.1.40
- @solobrand/db@0.1.40
- @solobrand/http@0.1.40
- @solobrand/platform@0.1.40

## 0.1.39

### Patch Changes

- Updated dependencies [1d8f92f]
  - @solobrand/http@0.1.39
  - @solobrand/auth@0.1.39
  - @solobrand/platform@0.1.39
  - @solobrand/core@0.1.39
  - @solobrand/db@0.1.39

## 0.1.38

### Patch Changes

- Updated dependencies [924b237]
  - @solobrand/http@0.1.38
  - @solobrand/auth@0.1.38
  - @solobrand/platform@0.1.38
  - @solobrand/core@0.1.38
  - @solobrand/db@0.1.38

## 0.1.37

### Patch Changes

- Updated dependencies [5c59d77]
  - @solobrand/http@0.1.37
  - @solobrand/auth@0.1.37
  - @solobrand/platform@0.1.37
  - @solobrand/core@0.1.37
  - @solobrand/db@0.1.37

## 0.1.36

### Patch Changes

- Updated dependencies [dfbeb8b]
  - @solobrand/core@0.1.36
  - @solobrand/auth@0.1.36
  - @solobrand/db@0.1.36
  - @solobrand/http@0.1.36
  - @solobrand/platform@0.1.36

## 0.1.35

### Patch Changes

- @solobrand/auth@0.1.35
- @solobrand/core@0.1.35
- @solobrand/db@0.1.35
- @solobrand/http@0.1.35
- @solobrand/platform@0.1.35

## 0.1.34

### Patch Changes

- Updated dependencies [9d0f450]
  - @solobrand/platform@0.1.34
  - @solobrand/auth@0.1.34
  - @solobrand/core@0.1.34
  - @solobrand/db@0.1.34
  - @solobrand/http@0.1.34

## 0.1.33

### Patch Changes

- ca9fc5a: P24-137 (framework part): `buyersProvider({ admit })` decides who may become a buyer (a B2B store open only by invitation). It is asked, with the normalized address, only when the address has no buyer yet; refused, the e-mail link answers the usual 202 and sends nothing, and the Google callback creates nothing and lands on `{landing}?access=closed`; a throw counts as no. Existing buyers always get in. `buyerByEmail` is exported.
  - @solobrand/auth@0.1.33
  - @solobrand/core@0.1.33
  - @solobrand/db@0.1.33
  - @solobrand/http@0.1.33
  - @solobrand/platform@0.1.33

## 0.1.32

### Patch Changes

- @solobrand/auth@0.1.32
- @solobrand/core@0.1.32
- @solobrand/db@0.1.32
- @solobrand/http@0.1.32
- @solobrand/platform@0.1.32

## 0.1.31

### Patch Changes

- @solobrand/auth@0.1.31
- @solobrand/core@0.1.31
- @solobrand/db@0.1.31
- @solobrand/http@0.1.31
- @solobrand/platform@0.1.31

## 0.1.30

### Patch Changes

- @solobrand/auth@0.1.30
- @solobrand/core@0.1.30
- @solobrand/db@0.1.30
- @solobrand/http@0.1.30
- @solobrand/platform@0.1.30

## 0.1.29

### Patch Changes

- Updated dependencies [c12d3b0]
  - @solobrand/http@0.1.29
  - @solobrand/auth@0.1.29
  - @solobrand/platform@0.1.29
  - @solobrand/core@0.1.29
  - @solobrand/db@0.1.29

## 0.1.28

### Patch Changes

- Updated dependencies [6483e86]
  - @solobrand/db@0.1.28
  - @solobrand/auth@0.1.28
  - @solobrand/platform@0.1.28
  - @solobrand/core@0.1.28
  - @solobrand/http@0.1.28

## 0.1.27

### Patch Changes

- Updated dependencies [a3934c0]
  - @solobrand/platform@0.1.27
  - @solobrand/auth@0.1.27
  - @solobrand/core@0.1.27
  - @solobrand/db@0.1.27
  - @solobrand/http@0.1.27

## 0.1.26

### Patch Changes

- @solobrand/auth@0.1.26
- @solobrand/core@0.1.26
- @solobrand/db@0.1.26
- @solobrand/http@0.1.26
- @solobrand/platform@0.1.26

## 0.1.25

### Patch Changes

- Updated dependencies
  - @solobrand/core@0.1.25
  - @solobrand/auth@0.1.25
  - @solobrand/db@0.1.25
  - @solobrand/http@0.1.25
  - @solobrand/platform@0.1.25

## 0.1.24

### Patch Changes

- Updated dependencies [28f3a4c]
  - @solobrand/auth@0.1.24
  - @solobrand/platform@0.1.24
  - @solobrand/core@0.1.24
  - @solobrand/db@0.1.24
  - @solobrand/http@0.1.24

## 0.1.23

### Patch Changes

- @solobrand/auth@0.1.23
- @solobrand/core@0.1.23
- @solobrand/db@0.1.23
- @solobrand/http@0.1.23
- @solobrand/platform@0.1.23

## 0.1.22

### Patch Changes

- Updated dependencies [56ab81a]
  - @solobrand/auth@0.1.22
  - @solobrand/platform@0.1.22
  - @solobrand/core@0.1.22
  - @solobrand/db@0.1.22
  - @solobrand/http@0.1.22

## 0.1.21

### Patch Changes

- Updated dependencies [22913f0]
- Updated dependencies [22913f0]
  - @solobrand/auth@0.1.21
  - @solobrand/platform@0.1.21
  - @solobrand/core@0.1.21
  - @solobrand/db@0.1.21
  - @solobrand/http@0.1.21

## 0.1.20

### Patch Changes

- Updated dependencies [df2d27f]
- Updated dependencies [04c77fd]
  - @solobrand/auth@0.1.20
  - @solobrand/platform@0.1.20
  - @solobrand/core@0.1.20
  - @solobrand/db@0.1.20
  - @solobrand/http@0.1.20

## 0.1.19

### Patch Changes

- @solobrand/auth@0.1.19
- @solobrand/core@0.1.19
- @solobrand/db@0.1.19
- @solobrand/http@0.1.19
- @solobrand/platform@0.1.19

## 0.1.18

### Patch Changes

- Updated dependencies [2568d27]
  - @solobrand/platform@0.1.18
  - @solobrand/auth@0.1.18
  - @solobrand/core@0.1.18
  - @solobrand/db@0.1.18
  - @solobrand/http@0.1.18

## 0.1.17

### Patch Changes

- Updated dependencies [78a8d33]
  - @solobrand/platform@0.1.17
  - @solobrand/auth@0.1.17
  - @solobrand/core@0.1.17
  - @solobrand/db@0.1.17
  - @solobrand/http@0.1.17

## 0.1.16

### Patch Changes

- Updated dependencies [80d1797]
  - @solobrand/platform@0.1.16
  - @solobrand/auth@0.1.16
  - @solobrand/core@0.1.16
  - @solobrand/db@0.1.16
  - @solobrand/http@0.1.16

## 0.1.15

### Patch Changes

- Updated dependencies [bfaab4b]
  - @solobrand/platform@0.1.15
  - @solobrand/auth@0.1.15
  - @solobrand/core@0.1.15
  - @solobrand/db@0.1.15
  - @solobrand/http@0.1.15

## 0.1.14

### Patch Changes

- @solobrand/auth@0.1.14
- @solobrand/core@0.1.14
- @solobrand/db@0.1.14
- @solobrand/http@0.1.14
- @solobrand/platform@0.1.14

## 0.1.13

### Patch Changes

- @solobrand/auth@0.1.13
- @solobrand/core@0.1.13
- @solobrand/db@0.1.13
- @solobrand/http@0.1.13
- @solobrand/platform@0.1.13

## 0.1.12

### Patch Changes

- @solobrand/auth@0.1.12
- @solobrand/core@0.1.12
- @solobrand/db@0.1.12
- @solobrand/http@0.1.12
- @solobrand/platform@0.1.12

## 0.1.11

### Patch Changes

- @solobrand/auth@0.1.11
- @solobrand/core@0.1.11
- @solobrand/db@0.1.11
- @solobrand/http@0.1.11
- @solobrand/platform@0.1.11

## 0.1.10

### Patch Changes

- Updated dependencies [d5e9eda]
  - @solobrand/core@0.1.10
  - @solobrand/platform@0.1.10
  - @solobrand/auth@0.1.10
  - @solobrand/db@0.1.10
  - @solobrand/http@0.1.10

## 0.1.9

### Patch Changes

- @solobrand/auth@0.1.9
- @solobrand/core@0.1.9
- @solobrand/db@0.1.9
- @solobrand/http@0.1.9
- @solobrand/platform@0.1.9

## 0.1.8

### Patch Changes

- 0019183: New package: an app's buyers apart from its team. Sign-in by e-mail link or Google through SoloBrand (identity.\*), their own session (`sb_buyer`), `requireBuyer`, blocking, and `user.registered` only when `events.enabled` says so.
- Updated dependencies
  - @solobrand/platform@0.1.8
  - @solobrand/auth@0.1.8
  - @solobrand/core@0.1.8
  - @solobrand/db@0.1.8
  - @solobrand/http@0.1.8
