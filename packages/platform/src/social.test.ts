/** Autopost (P24-262): the app's side of social.post / social.compose, checked both ways. */
import { err, ok, type Result } from '@solobrand/core';
import { describe, expect, it } from 'vitest';
import { appError } from './client.js';
import type { PlatformClient } from './index.js';
import { checkSocialPost, socialService } from './social.js';

function client(answer: (service: string, input: Readonly<Record<string, unknown>>) => Result<unknown>) {
  const calls: { service: string; input: Readonly<Record<string, unknown>> }[] = [];
  const c = {
    services: {
      async call(service: string, input: Readonly<Record<string, unknown>>) {
        calls.push({ service, input });
        return answer(service, input);
      },
    },
  } as unknown as PlatformClient;
  return { c, calls };
}

const TARGETS = { items: [{ account_id: 7, platform: 'instagram', name: 'Mi Inmobiliaria', placements: ['feed', 'story', 'odd'] }] };

describe('socialService', () => {
  it('targets and formats: the op on social.post, the answer checked (unknown values dropped, bad shapes refused)', async () => {
    const { c, calls } = client((_s, input) =>
      ok(input['op'] === 'targets' ? TARGETS : { formats: { instagram: { caption_max: 2200, max_images: 10, placements: { feed: { media: ['image', 'video'], width: 1080, height: 1350, min_ratio: 0.8, max_ratio: 1.91 } } }, myspace: {} } }),
    );
    const s = socialService(c);
    expect(await s.targets()).toEqual(ok([{ account_id: 7, platform: 'instagram', name: 'Mi Inmobiliaria', placements: ['feed', 'story'] }]));
    const f = await s.formats();
    expect(f.ok && f.value.instagram?.placements.feed?.width).toBe(1080);
    expect(f.ok && 'myspace' in f.value).toBe(false);
    expect(calls.map((x) => [x.service, x.input['op']])).toEqual([
      ['social.post', 'targets'],
      ['social.post', 'formats'],
    ]);
    const broken = socialService(client(() => ok({ items: [{ account_id: 'x' }] })).c);
    expect(await broken.targets()).toMatchObject({ ok: false, error: { messageKey: 'platform.bad_response' } });
  });

  it('no connected accounts: the 409 with detail no_social_accounts comes through as is', async () => {
    const s = socialService(client(() => err(appError('unavailable', 'platform.unavailable', { params: { detail: 'no_social_accounts' } }))).c);
    expect(await s.targets()).toMatchObject({ ok: false, error: { params: { detail: 'no_social_accounts' } } });
  });

  it('post: draft by default, create op, results checked; a bad post never leaves the app', async () => {
    const { c, calls } = client(() =>
      ok({ posts: [{ platform: 'instagram', placement: 'feed', account_ids: [7], ok: true, post_id: 991, status: 'draft', scheduled_at: null, reason: null, message: null }] }),
    );
    const s = socialService(c);
    const r = await s.post({ targets: [{ account_id: 7 }], caption: 'Casa en venta', hashtags: ['casa'], media: ['https://cdn.example.com/a.jpg'], ref: 'listing-42' });
    expect(r).toEqual(ok([{ platform: 'instagram', placement: 'feed', account_ids: [7], ok: true, post_id: '991', status: 'draft', scheduled_at: null, reason: null, message: null }]));
    expect(calls[0]?.input).toMatchObject({ op: 'create', when: 'draft', ref: 'listing-42' });

    const refused = await s.post({ targets: [{ account_id: 0, placement: 'wall' as never }], hashtags: ['#casa'], media: ['http://x.test/a.jpg'], when: 'schedule' });
    expect(refused).toMatchObject({ ok: false, error: { code: 'validation_failed' } });
    expect(!refused.ok && refused.error.errors).toEqual({
      'targets.0.account_id': ['invalid'],
      'targets.0.placement': ['invalid'],
      'hashtags.0': ['invalid'],
      'media.0': ['not_https'],
      scheduled_at: ['required'],
    });
    expect(calls).toHaveLength(1);
  });

  it('the contract limits: 20 targets, 5000 characters, 30 hashtags, 10 media, ref pattern', () => {
    const many = Array.from({ length: 21 }, (_, i) => ({ account_id: i + 1 }));
    expect(checkSocialPost({ targets: many })).toEqual({ targets: ['count'] });
    expect(checkSocialPost({ targets: [{ account_id: 1 }], caption: 'é'.repeat(5001) })).toEqual({ caption: ['too_long'] });
    expect(checkSocialPost({ targets: [{ account_id: 1 }], caption: 'é'.repeat(5000) })).toEqual({});
    expect(checkSocialPost({ targets: [{ account_id: 1 }], hashtags: Array.from({ length: 31 }, () => 'a') })).toEqual({ hashtags: ['count'] });
    expect(checkSocialPost({ targets: [{ account_id: 1 }], media: Array.from({ length: 11 }, () => 'https://x.test/a.jpg') })).toEqual({ media: ['count'] });
    expect(checkSocialPost({ targets: [{ account_id: 1 }], ref: 'listing 42' })).toEqual({ ref: ['invalid'] });
    expect(checkSocialPost({ targets: [{ account_id: 1 }], when: 'schedule', scheduled_at: '2026-12-20T10:00:00-06:00', timezone: 'America/Mexico_City' })).toEqual({});
  });

  it('compose: checked first (about ≤ 6000 bytes, known platforms, 0–30 hashtags), then the captions checked', async () => {
    const { c, calls } = client(() => ok({ captions: { instagram: { caption: 'Hola', hashtags: ['casa'] } }, usage: { tokens: 10 }, credits: 1 }));
    const s = socialService(c);
    expect(await s.compose({ about: { title: 'Casa' }, platforms: ['instagram'], locale: 'es' })).toEqual(ok({ captions: { instagram: { caption: 'Hola', hashtags: ['casa'] } }, usage: { tokens: 10 }, credits: 1 }));
    expect(calls[0]?.service).toBe('social.compose');
    const tooBig = await s.compose({ about: { text: 'x'.repeat(6001) }, platforms: ['instagram'], max_hashtags: 31 });
    expect(!tooBig.ok && tooBig.error.errors).toEqual({ about: ['too_large'], max_hashtags: ['invalid'] });
    expect(calls).toHaveLength(1);
  });
});
