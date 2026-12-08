# @solobrand/http

## 0.1.28

### Patch Changes

- @solobrand/core@0.1.28
- @solobrand/validation@0.1.28

## 0.1.27

### Patch Changes

- @solobrand/core@0.1.27
- @solobrand/validation@0.1.27

## 0.1.26

### Patch Changes

- @solobrand/core@0.1.26
- @solobrand/validation@0.1.26

## 0.1.25

### Patch Changes

- Updated dependencies
  - @solobrand/core@0.1.25
  - @solobrand/validation@0.1.25

## 0.1.24

### Patch Changes

- @solobrand/core@0.1.24
- @solobrand/validation@0.1.24

## 0.1.23

### Patch Changes

- @solobrand/core@0.1.23
- @solobrand/validation@0.1.23

## 0.1.22

### Patch Changes

- @solobrand/core@0.1.22
- @solobrand/validation@0.1.22

## 0.1.21

### Patch Changes

- @solobrand/core@0.1.21
- @solobrand/validation@0.1.21

## 0.1.20

### Patch Changes

- @solobrand/core@0.1.20
- @solobrand/validation@0.1.20

## 0.1.19

### Patch Changes

- @solobrand/core@0.1.19
- @solobrand/validation@0.1.19

## 0.1.18

### Patch Changes

- @solobrand/core@0.1.18
- @solobrand/validation@0.1.18

## 0.1.17

### Patch Changes

- @solobrand/core@0.1.17
- @solobrand/validation@0.1.17

## 0.1.16

### Patch Changes

- @solobrand/core@0.1.16
- @solobrand/validation@0.1.16

## 0.1.15

### Patch Changes

- @solobrand/core@0.1.15
- @solobrand/validation@0.1.15

## 0.1.14

### Patch Changes

- @solobrand/core@0.1.14
- @solobrand/validation@0.1.14

## 0.1.13

### Patch Changes

- @solobrand/core@0.1.13
- @solobrand/validation@0.1.13

## 0.1.12

### Patch Changes

- @solobrand/core@0.1.12
- @solobrand/validation@0.1.12

## 0.1.11

### Patch Changes

- @solobrand/core@0.1.11
- @solobrand/validation@0.1.11

## 0.1.10

### Patch Changes

- Updated dependencies [d5e9eda]
  - @solobrand/core@0.1.10
  - @solobrand/validation@0.1.10

## 0.1.9

### Patch Changes

- @solobrand/core@0.1.9
- @solobrand/validation@0.1.9

## 0.1.8

### Patch Changes

- @solobrand/core@0.1.8
- @solobrand/validation@0.1.8

## 0.1.7

### Patch Changes

- @solobrand/core@0.1.7
- @solobrand/validation@0.1.7

## 0.1.6

### Patch Changes

- Updated dependencies [6232093]
  - @solobrand/core@0.1.6
  - @solobrand/validation@0.1.6

## 0.1.5

### Patch Changes

- @solobrand/core@0.1.5
- @solobrand/validation@0.1.5

## 0.1.4

### Patch Changes

- @solobrand/core@0.1.4
- @solobrand/validation@0.1.4

## 0.1.3

### Patch Changes

- `.bodyLimit(bytes)` on a route (#19): that route's own cap for `ctx.body()`, raised or lowered, at most `MAX_ROUTE_BODY` (16 MiB). Every other route keeps the kernel's `maxBody` (1 MiB by default).
  - @solobrand/core@0.1.3
  - @solobrand/validation@0.1.3

## 0.1.2

### Patch Changes

- @solobrand/core@0.1.2
- @solobrand/validation@0.1.2

## 0.1.1

### Patch Changes

- `rateLimitMigration` and `slidingRateLimitMigration`: the rate limiters' tables as framework migrations (`CREATE TABLE IF NOT EXISTS`, so a table made by `ensureTable()` migrates cleanly).
- @solobrand/core@0.1.1
- @solobrand/validation@0.1.1

## 0.1.0

First public release of the SoloBrand framework. Start a new app with `npx @solobrand/cli new my-app`.
