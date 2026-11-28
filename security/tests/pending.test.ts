/**
 * Threats whose defense has not landed on main yet. Each todo becomes a real attack test
 * as soon as the owning front pushes (see THREAT-MODEL.md for the IDs).
 */
import { describe, it } from 'vitest';

describe('F3 auth gate (T-AC-4/6)', () => {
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

describe('F4 generator (T-GE-3/4, T-AC-1/7)', () => {
  it.todo('T-GE-3: generate() refuses to write a path outside the root (app name with / or ..)');
  it.todo('T-AC-1: a generated app answers 404 to another user for show/update/destroy (end to end, needs generate + testing)');
  it.todo('T-GE-4: guard flags an edit outside a hueco (authorize changed to true)');
  it.todo('T-AC-7: only actions listed in policy.public get authorize() → true');
});

describe('F6 react (T-BR-6, T-BR-7)', () => {
  it.todo('T-BR-6: no dangerouslySetInnerHTML in packages/react/src; links refuse javascript:');
  it.todo('T-BR-7: post-login redirect only to same-origin relative paths');
});
