# Security policy

SoloBrand handles authentication, sessions, tokens, file storage and personal data for the
apps built on it. We treat a vulnerability in the framework as a vulnerability in every one
of those apps.

## Reporting a vulnerability

**Do not open a public issue.** Report it privately through GitHub:
**Security → Report a vulnerability** on
[innoboxrr/solobrand-framework](https://github.com/innoboxrr/solobrand-framework/security/advisories/new).

Please include:

- the affected package(s) and version(s) (`@solobrand/auth@0.3.1`, …);
- what an attacker can do, and what they need first (an account? a victim's click?);
- a minimal reproduction: a request, a test, or an `app.json` + steps;
- whether you believe it is being exploited.

You can write in English or Spanish.

## What happens next

| When | What |
|---|---|
| ≤ 2 business days | we acknowledge the report |
| ≤ 7 days | we confirm (or not) and give a severity (CVSS) and a plan |
| ≤ 30 days for high/critical, ≤ 90 otherwise | a fixed release on every supported line |
| at release | a GitHub Security Advisory (CVE requested when it applies), credit to you unless you prefer otherwise |

Every fix ships with the test that would have caught it (see `CONTRIBUTING.md`: every
security rule has a test). Fixes are released as patch versions and the changeset starts
with “Security:”.

We ask that you give us a reasonable chance to release a fix before disclosing, and that you
do not access data that is not yours, degrade service for others, or test against apps you
do not own. Good-faith research under these rules is welcome and we will not pursue it.

## Supported versions

| Version | Security fixes |
|---|---|
| latest `0.x` minor | ✅ |
| older `0.x` | ❌ — upgrade (`npx sb upgrade`) |

From 1.0 the support windows in [`RELEASING.md`](RELEASING.md#support-and-lts-from-10)
apply (current major + 12 months after the next one, LTS majors 3 years).

## Scope

In scope: everything published as `@solobrand/*` and the code the generator (`sb`) writes
into an app — including defaults (headers, cookies, CSRF, CORS, rate limits, password
hashing, token scopes, policies that are closed by default), the dev MCP server and the
release pipeline in this repository.

Out of scope: vulnerabilities in an app's own code inside its huecos, in Cloudflare Workers
itself (report to Cloudflare), or that need a compromised developer machine or deploy
credentials.

## Supply chain

- Packages are published only by the `release` workflow, from `main`, with
  [npm provenance](https://docs.npmjs.com/generating-provenance-statements): every version
  links to the commit and workflow run that built it. A `@solobrand/*` version without
  provenance was not published by us — please report it.
- Runtime packages have very few dependencies, each justified in its commit.
- Verify an install with `npm audit signatures`.
