import { describe, expect, it } from 'vitest';
import type { Result } from '@solobrand/core';
import { beginIdentity, completeIdentity, IDENTITY_COOKIE, type IdentityServices } from './index.js';

type Call = { service: string; input: Readonly<Record<string, unknown>> };

function platform(answers: Record<string, Result<unknown>>): IdentityServices & { calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    services: {
      async call<O>(service: string, input: Readonly<Record<string, unknown>>): Promise<Result<O>> {
        calls.push({ service, input });
        return answers[service] as Result<O>;
      },
    },
  };
}

const CODE = 'a'.repeat(48);

function cookieValue(setCookie: string): string {
  return setCookie.split(';')[0]!.split('=').slice(1).join('=');
}

describe('identity (P24-35)', () => {
  it('begins with a fresh state remembered in a __Host- cookie and sends the visitor to Google', async () => {
    const p = platform({ 'identity.login': { ok: true, value: { url: 'https://solobrand.ai/apps/identity/start/x' } } });
    const r = await beginIdentity(p, { provider: 'google', returnTo: 'https://sbapp-7.solobrand.site/auth/vuelta' });

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.redirectTo).toBe('https://solobrand.ai/apps/identity/start/x');
    expect(r.value.setCookie).toMatch(new RegExp(`^${IDENTITY_COOKIE}=[A-Za-z0-9_-]{43}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=900$`));
    expect(p.calls[0]).toEqual({ service: 'identity.login', input: { provider: 'google', return_to: 'https://sbapp-7.solobrand.site/auth/vuelta', state: cookieValue(r.value.setCookie) } });
  });

  it('an email sign-in needs the address and only says the link went out', async () => {
    const p = platform({ 'identity.login': { ok: true, value: { sent: true } } });
    expect((await beginIdentity(p, { provider: 'email', returnTo: 'https://a.b/x' })).ok).toBe(false);

    const r = await beginIdentity(p, { provider: 'email', returnTo: 'https://a.b/x', email: 'ana@example.com' });
    expect(r.ok && r.value.sent && r.value.redirectTo === null).toBe(true);
    expect(p.calls[0]!.input['email']).toBe('ana@example.com');
  });

  it('completes only with the state of THIS browser and redeems the code once', async () => {
    const p = platform({
      'identity.verify': { ok: true, value: { email: 'ana@example.com', email_verified: true, name: 'Ana', provider: 'google', sub: 's1', status: 'succeeded', operation_id: '9' } },
    });
    const state = 'S'.repeat(43);
    const url = `https://sbapp-7.solobrand.site/auth/vuelta?sb_identity_code=${CODE}&state=${state}`;

    const ajeno = await completeIdentity(p, new Request(url, { headers: { cookie: `${IDENTITY_COOKIE}=${'T'.repeat(43)}` } }));
    expect(!ajeno.ok && ajeno.error.code).toBe('invalid_state');
    expect(p.calls).toHaveLength(0);

    const r = await completeIdentity(p, new Request(url, { headers: { cookie: `${IDENTITY_COOKIE}=${state}` } }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.identity).toEqual({ email: 'ana@example.com', emailVerified: true, name: 'Ana', provider: 'google', sub: 's1' });
    expect(Object.keys(r.value.identity)).not.toContain('operation_id');
    expect(r.value.clearCookie).toContain('Max-Age=0');
    expect(p.calls).toEqual([{ service: 'identity.verify', input: { code: CODE, state } }]);
  });

  it('a visitor who cancelled or whose email is not verified never gets an identity', async () => {
    const p = platform({});
    const state = 'S'.repeat(43);
    const r = await completeIdentity(p, new Request(`https://a.b/x?sb_identity_error=email_not_verified&state=${state}`, { headers: { cookie: `${IDENTITY_COOKIE}=${state}` } }));
    expect(!r.ok && r.error.messageKey).toBe('auth.identity.email_not_verified');
    expect(p.calls).toHaveLength(0);
  });

  it("passes SoloBrand's refusal through (a used or expired code)", async () => {
    const p = platform({ 'identity.verify': { ok: false, error: { code: 'validation_failed', status: 422, messageKey: 'apps.identity.code_used' } } });
    const state = 'S'.repeat(43);
    const r = await completeIdentity(p, new Request(`https://a.b/x?sb_identity_code=${CODE}&state=${state}`, { headers: { cookie: `${IDENTITY_COOKIE}=${state}` } }));
    expect(!r.ok && r.error.messageKey).toBe('apps.identity.code_used');
  });
});
