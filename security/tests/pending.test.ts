/**
 * Threats whose defense has not landed on main yet. Each todo becomes a real attack test
 * as soon as the owning front pushes (see THREAT-MODEL.md for the IDs).
 */
import { describe, it } from 'vitest';

describe('F3 auth provider/gate (T-AU-2, T-BR-3, T-AC-4/6)', () => {
  it.todo('T-AU-2: the /auth routes answer the same (status, body) for known and unknown emails');
  it.todo('T-BR-3: the combined `auth` middleware never falls back to the cookie when a Bearer header is present');
  it.todo('T-AC-4: Gate denies abilities a policy does not list, and a null user');
  it.todo('T-AC-6: verified middleware → 403 for unverified users');
});

describe('F1 http kernel (T-MT-1, T-RC-1)', () => {
  it.todo('T-MT-1: request-scoped state never leaks between two concurrent requests');
  it.todo('T-RC-1: ctx.body() enforces maxBody on chunked bodies');
});

describe('F8 storage (T-ST-*)', () => {
  it.todo('T-ST-1: put/get/delete refuse ../, %2e%2e, leading /, backslash, NUL and control chars in keys');
  it.todo('T-ST-2: signed URLs: tampered key/expiry rejected, expired rejected, constant-time compare');
  it.todo('T-ST-3: HTML/SVG are never served inline from the app origin');
  it.todo('T-ST-4: list("") is refused');
  it.todo('T-RC-6: maxBytes counted on the stream; accept checks the declared type');
});

describe('F8 platform (T-PL-*)', () => {
  it.todo('T-PL-1: services.call refuses service names with /, .., @, :, %2f, whitespace');
  it.todo('T-PL-2: SOLOBRAND_APP_TOKEN only sent to the configured https origin; redirects not followed');
  it.todo('T-PL-4: oversized or non-JSON platform responses become Result errors');
  it.todo('T-PL-5: events.emit never forwards password/token keys in data');
});

describe('F4 generator (T-GE-*, T-AC-1/2/7)', () => {
  it.todo('T-GE-2: parseSpec refuses model/field/event/scope names that are not identifiers (quotes, newlines, backticks, ${})');
  it.todo('T-GE-3: no generated path escapes the root (app name or model name with / or ..)');
  it.todo('T-GE-1: every non-public generated route has auth; owner column never in rules');
  it.todo('T-AC-1: generated owner policy answers 404 to another user for show/update/destroy');
  it.todo('T-AC-2: generated index is scoped to the owner');
  it.todo('T-AC-7: only actions listed in policy.public get authorize() → true');
});

describe('F6 react (T-BR-6, T-BR-7)', () => {
  it.todo('T-BR-6: no dangerouslySetInnerHTML in packages/react/src; links refuse javascript:');
  it.todo('T-BR-7: post-login redirect only to same-origin relative paths');
});
