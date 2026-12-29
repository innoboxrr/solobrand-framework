# @solobrand/db

## 0.2.20

### Patch Changes

- @solobrand/core@0.2.20

## 0.2.19

### Patch Changes

- Updated dependencies [f3f491f]
  - @solobrand/core@0.2.19

## 0.2.18

### Patch Changes

- @solobrand/core@0.2.18

## 0.2.17

### Patch Changes

- @solobrand/core@0.2.17

## 0.2.16

### Patch Changes

- @solobrand/core@0.2.16

## 0.2.15

### Patch Changes

- @solobrand/core@0.2.15

## 0.2.14

### Patch Changes

- @solobrand/core@0.2.14

## 0.2.13

### Patch Changes

- @solobrand/core@0.2.13

## 0.2.12

### Patch Changes

- @solobrand/core@0.2.12

## 0.2.11

### Patch Changes

- @solobrand/core@0.2.11

## 0.2.10

### Patch Changes

- @solobrand/core@0.2.10

## 0.2.9

### Patch Changes

- 06290e8: `d1From(env, binding)`: the D1 the environment holds under that binding, or null for anything else (an R2 bucket never comes out of it). The template's DatabaseServiceProvider reads its database through it instead of `app.env[binding]`, which `sb verify --strict` now refuses (an environment read by a name it cannot tell from the bucket's); `sb upgrade` changes it in an app of the template's shape.
  - @solobrand/core@0.2.9

## 0.2.8

### Patch Changes

- @solobrand/core@0.2.8

## 0.2.7

### Patch Changes

- @solobrand/core@0.2.7

## 0.2.6

### Patch Changes

- @solobrand/core@0.2.6

## 0.2.5

### Patch Changes

- @solobrand/core@0.2.5

## 0.2.4

### Patch Changes

- @solobrand/core@0.2.4

## 0.2.3

### Patch Changes

- @solobrand/core@0.2.3

## 0.2.2

### Patch Changes

- @solobrand/core@0.2.2

## 0.2.1

### Patch Changes

- @solobrand/core@0.2.1

## 0.2.0

### Patch Changes

- @solobrand/core@0.2.0

## 0.1.71

### Patch Changes

- @solobrand/core@0.1.71

## 0.1.70

### Patch Changes

- @solobrand/core@0.1.70

## 0.1.69

### Patch Changes

- @solobrand/core@0.1.69

## 0.1.68

### Patch Changes

- @solobrand/core@0.1.68

## 0.1.67

### Patch Changes

- @solobrand/core@0.1.67

## 0.1.66

### Patch Changes

- @solobrand/core@0.1.66

## 0.1.65

### Patch Changes

- @solobrand/core@0.1.65

## 0.1.64

### Patch Changes

- @solobrand/core@0.1.64

## 0.1.63

### Patch Changes

- @solobrand/core@0.1.63

## 0.1.62

### Patch Changes

- @solobrand/core@0.1.62

## 0.1.61

### Patch Changes

- @solobrand/core@0.1.61

## 0.1.60

### Patch Changes

- @solobrand/core@0.1.60

## 0.1.59

### Patch Changes

- Updated dependencies [8afdea6]
  - @solobrand/core@0.1.59

## 0.1.58

### Patch Changes

- @solobrand/core@0.1.58

## 0.1.57

### Patch Changes

- @solobrand/core@0.1.57

## 0.1.56

### Patch Changes

- @solobrand/core@0.1.56

## 0.1.55

### Patch Changes

- @solobrand/core@0.1.55

## 0.1.54

### Patch Changes

- @solobrand/core@0.1.54

## 0.1.53

### Patch Changes

- @solobrand/core@0.1.53

## 0.1.52

### Patch Changes

- @solobrand/core@0.1.52

## 0.1.51

### Patch Changes

- @solobrand/core@0.1.51

## 0.1.50

### Patch Changes

- @solobrand/core@0.1.50

## 0.1.49

### Patch Changes

- @solobrand/core@0.1.49

## 0.1.48

### Patch Changes

- @solobrand/core@0.1.48

## 0.1.47

### Patch Changes

- @solobrand/core@0.1.47

## 0.1.46

### Patch Changes

- @solobrand/core@0.1.46

## 0.1.45

### Patch Changes

- @solobrand/core@0.1.45

## 0.1.44

### Patch Changes

- @solobrand/core@0.1.44

## 0.1.43

### Patch Changes

- @solobrand/core@0.1.43

## 0.1.42

### Patch Changes

- @solobrand/core@0.1.42

## 0.1.41

### Patch Changes

- @solobrand/core@0.1.41

## 0.1.40

### Patch Changes

- @solobrand/core@0.1.40

## 0.1.39

### Patch Changes

- @solobrand/core@0.1.39

## 0.1.38

### Patch Changes

- @solobrand/core@0.1.38

## 0.1.37

### Patch Changes

- @solobrand/core@0.1.37

## 0.1.36

### Patch Changes

- Updated dependencies [dfbeb8b]
  - @solobrand/core@0.1.36

## 0.1.35

### Patch Changes

- @solobrand/core@0.1.35

## 0.1.34

### Patch Changes

- @solobrand/core@0.1.34

## 0.1.33

### Patch Changes

- @solobrand/core@0.1.33

## 0.1.32

### Patch Changes

- @solobrand/core@0.1.32

## 0.1.31

### Patch Changes

- @solobrand/core@0.1.31

## 0.1.30

### Patch Changes

- @solobrand/core@0.1.30

## 0.1.29

### Patch Changes

- @solobrand/core@0.1.29

## 0.1.28

### Patch Changes

- 6483e86: P24-135: identifiers in English, the interface in each language. `app.json` takes `"naming": "en"` (models pluralized in English whatever the locales: `Contact` → `contacts`; without it the first locale's rule stays, so existing tables never move; `sb new` now writes it) and, per model, `labels` per locale (`title`, `singular`, `fields`, `enum`) that the generated catalogs use instead of the humanized identifier. The schema builder gains `renameColumn(from, to)` in `Schema.table()` (`ALTER TABLE … RENAME COLUMN`), and the schema state follows it: type, default, indexes and other tables' REFERENCES move to the new name.
  - @solobrand/core@0.1.28

## 0.1.27

### Patch Changes

- @solobrand/core@0.1.27

## 0.1.26

### Patch Changes

- @solobrand/core@0.1.26

## 0.1.25

### Patch Changes

- Updated dependencies
  - @solobrand/core@0.1.25

## 0.1.24

### Patch Changes

- @solobrand/core@0.1.24

## 0.1.23

### Patch Changes

- @solobrand/core@0.1.23

## 0.1.22

### Patch Changes

- @solobrand/core@0.1.22

## 0.1.21

### Patch Changes

- @solobrand/core@0.1.21

## 0.1.20

### Patch Changes

- @solobrand/core@0.1.20

## 0.1.19

### Patch Changes

- @solobrand/core@0.1.19

## 0.1.18

### Patch Changes

- @solobrand/core@0.1.18

## 0.1.17

### Patch Changes

- @solobrand/core@0.1.17

## 0.1.16

### Patch Changes

- @solobrand/core@0.1.16

## 0.1.15

### Patch Changes

- @solobrand/core@0.1.15

## 0.1.14

### Patch Changes

- @solobrand/core@0.1.14

## 0.1.13

### Patch Changes

- @solobrand/core@0.1.13

## 0.1.12

### Patch Changes

- @solobrand/core@0.1.12

## 0.1.11

### Patch Changes

- @solobrand/core@0.1.11

## 0.1.10

### Patch Changes

- Updated dependencies [d5e9eda]
  - @solobrand/core@0.1.10

## 0.1.9

### Patch Changes

- @solobrand/core@0.1.9

## 0.1.8

### Patch Changes

- @solobrand/core@0.1.8

## 0.1.7

### Patch Changes

- @solobrand/core@0.1.7

## 0.1.6

### Patch Changes

- Updated dependencies [6232093]
  - @solobrand/core@0.1.6

## 0.1.5

### Patch Changes

- @solobrand/core@0.1.5

## 0.1.4

### Patch Changes

- @solobrand/core@0.1.4

## 0.1.3

### Patch Changes

- @solobrand/core@0.1.3

## 0.1.2

### Patch Changes

- @solobrand/core@0.1.2

## 0.1.1

### Patch Changes

- `Schema.raw(sql)`: one raw SQL statement inside a migration's batch (also in the SQL `sb build` compiles).
- @solobrand/core@0.1.1

## 0.1.0

First public release of the SoloBrand framework. Start a new app with `npx @solobrand/cli new my-app`.
