/** Autopost (P24-262): the app's side of social.post / social.compose, checked both ways. */
import { err, ok, type Result } from '@solobrand/core';
import { describe, expect, it } from 'vitest';
import { appError } from './client.js';
import type { PlatformClient } from './index.js';
import { checkSocialPost, socialService } from './social.js';

function client(answer: (service: string, input: Readonly<Record<string, unknown>>) => Result<unknown>, waited: (id: string) => Result<unknown> = () => err(appError('unavailable', 'platform.pending'))) {
  const calls: { service: string; input: Readonly<Record<string, unknown>> }[] = [];
  const waits: string[] = [];
  const c = {
    services: {
      async call(service: string, input: Readonly<Record<string, unknown>>) {
        calls.push({ service, input });
        return answer(service, input);
      },
      async wait(id: string) {
        waits.push(id);
        return waited(id);
      },
    },
  } as unknown as PlatformClient;
  return { c, calls, waits };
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

  it('a slow post (SoloBrand answers pending after ~8 s) is waited for, not read as a bad answer', async () => {
    const POSTS = { status: 'succeeded', operation_id: '80', posts: [{ platform: 'facebook', placement: 'feed', account_ids: [90], ok: true, post_id: 115, status: 'scheduled', scheduled_at: '2026-12-15T05:22:19+00:00', reason: null, message: 'ok' }] };
    const { c, waits } = client(() => ok({ status: 'pending', operation_id: '80' }), () => ok(POSTS));
    const r = await socialService(c).post({ targets: [{ account_id: 90 }], caption: 'Casa', media: ['https://cdn.example.com/a.jpg'], when: 'now', ref: 'listing-5' });
    expect(waits).toEqual(['80']);
    expect(r).toMatchObject({ ok: true, value: [{ platform: 'facebook', post_id: '115', status: 'scheduled' }] });

    // Still running when the wait ends: platform.pending (call again later), never a bad answer.
    const still = await socialService(client(() => ok({ status: 'pending', operation_id: 81 })).c).compose({ about: { title: 'Casa' }, platforms: ['facebook'] });
    expect(still).toMatchObject({ ok: false, error: { messageKey: 'platform.pending' } });
    // A pending answer with no operation id cannot be waited for: a bad answer.
    expect(await socialService(client(() => ok({ status: 'pending' })).c).targets()).toMatchObject({ ok: false, error: { messageKey: 'platform.bad_response' } });
    // The failed operation keeps its detail.
    const failed = await socialService(client(() => ok({ status: 'pending', operation_id: '82' }), () => err(appError('conflict', 'platform.conflict', { params: { detail: 'no_social_accounts' } }))).c).targets();
    expect(failed).toMatchObject({ ok: false, error: { params: { detail: 'no_social_accounts' } } });
  });

  it('a post sent now comes back published (the real answer of SoloBrand, call 90): every Publishing state is read, an unknown one is not', async () => {
    const PUBLISHED = { posts: [{ ok: true, reason: null, status: 'published', message: 'Esa publicación ya existía; no se creó otra.', post_id: 115, platform: 'facebook', placement: 'feed', account_ids: [91], scheduled_at: '2026-12-15T05:22:19+00:00' }] };
    const r = await socialService(client(() => ok(PUBLISHED)).c).post({ targets: [{ account_id: 91 }], caption: 'Casa', media: ['https://cdn.example.com/a.jpg'], when: 'now', ref: 'listing-5' });
    expect(r).toMatchObject({ ok: true, value: [{ post_id: '115', status: 'published' }] });
    for (const status of ['publishing', 'partially_published', 'cancelled']) {
      const one = await socialService(client(() => ok({ posts: [{ ...PUBLISHED.posts[0], status }] })).c).post({ targets: [{ account_id: 91 }], media: [] });
      expect(one).toMatchObject({ ok: true, value: [{ status }] });
    }
    const odd = await socialService(client(() => ok({ posts: [{ ...PUBLISHED.posts[0], status: 'exploded' }] })).c).post({ targets: [{ account_id: 91 }], media: [] });
    expect(odd).toMatchObject({ ok: false, error: { messageKey: 'platform.bad_response' } });
  });

  it('list: this app\'s posts with each network\'s link and metrics, checked; a bad prefix never leaves the app', async () => {
    const LISTED = { posts: [{ post_id: 115, ref: 'listing-5-ab12', platform: 'facebook', placement: 'feed', status: 'published', caption: 'Casa', hashtags: ['Renta'], media: ['https://cdn.example.com/a.jpg', 'javascript:alert(1)'], scheduled_at: '2026-12-15T05:22:19+00:00', published_at: '2026-12-15T05:22:25+00:00', publications: [{ account_id: 91, account_name: 'RenoGrove', status: 'published', url: 'https://www.facebook.com/1/posts/2', published_at: '2026-12-15T05:22:25+00:00', error: null, metrics: { fetched_at: '2026-12-15T06:00:00+00:00', reach: 120, likes: 7, comments_count: 3, engagement_rate: 4.2 } }] }] };
    const { c, calls } = client(() => ok(LISTED));
    const r = await socialService(c).list({ ref_prefix: 'listing-5-', limit: 20 });
    expect(calls[0]?.input).toEqual({ op: 'list', ref_prefix: 'listing-5-', limit: 20 });
    expect(r).toMatchObject({ ok: true, value: [{ post_id: '115', ref: 'listing-5-ab12', status: 'published', media: ['https://cdn.example.com/a.jpg'], publications: [{ account_id: 91, url: 'https://www.facebook.com/1/posts/2', metrics: { reach: 120, likes: 7, comments_count: 3, shares: null, engagement_rate: 4.2 } }] }] });
    // A link that is not https is dropped, never shown.
    const evil = await socialService(client(() => ok({ posts: [{ ...LISTED.posts[0], publications: [{ ...LISTED.posts[0]!.publications[0], url: 'javascript:alert(1)' }] }] })).c).list();
    expect(evil.ok && evil.value[0]?.publications[0]?.url).toBeNull();
    const none = client(() => ok(LISTED));
    expect(await socialService(none.c).list({ ref_prefix: 'listing 5' })).toMatchObject({ ok: false, error: { messageKey: 'platform.invalid_input' } });
    expect(none.calls).toHaveLength(0);
    expect(await socialService(client(() => ok({ posts: [{ post_id: 'x' }] })).c).list()).toMatchObject({ ok: false, error: { messageKey: 'platform.bad_response' } });
  });

  it('remove: only with the person\'s yes; goes as op delete with a numeric id and the answer is checked', async () => {
    const { c, calls } = client(() => ok({ deleted: { post_id: 115, deleted_on: ['facebook', 7], left_on_network: [{ platform: 'instagram', url: 'https://www.instagram.com/p/1' }, 'x'] } }));
    const s = socialService(c);
    expect(await s.remove({ post_id: '115', confirmed: true })).toEqual(ok({ post_id: '115', deleted_on: ['facebook'], left_on_network: [{ platform: 'instagram', url: 'https://www.instagram.com/p/1' }] }));
    expect(calls[0]?.input).toEqual({ op: 'delete', post_id: 115, confirmed: true });
    expect(await s.remove({ post_id: 'x', confirmed: true })).toMatchObject({ ok: false, error: { messageKey: 'platform.invalid_input' } });
    expect(await s.remove({ post_id: 115, confirmed: false as unknown as true })).toMatchObject({ ok: false, error: { messageKey: 'platform.invalid_input' } });
    expect(calls).toHaveLength(1);
    expect(await socialService(client(() => ok({ deleted: { post_id: 115 } })).c).remove({ post_id: 115, confirmed: true })).toMatchObject({ ok: false, error: { messageKey: 'platform.bad_response' } });
  });

  it('comments and reply: the comments on this app\'s posts, checked; a reply goes as interaction_id and is checked before it leaves', async () => {
    const COMMENTS = { comments: [{ comment_id: 9, post_id: 115, ref: 'listing-5-ab12', platform: 'facebook', post_url: 'https://www.facebook.com/1/posts/2', type: 'comment', parent_id: null, author_name: 'Laura', author_avatar_url: 'http://insecure/a.png', content: '¿Sigue disponible?', is_read: false, created_at: '2026-12-15T10:00:00+00:00', replies: [{ id: 4, content: 'Sí', status: 'sent', source: 'manual', sent_at: '2026-12-15T10:05:00+00:00' }] }] };
    const { c, calls } = client((_s, input) => ok(input['op'] === 'reply' ? { reply: { response_id: 5, status: 'sent' } } : COMMENTS));
    const s = socialService(c);
    const list = await s.comments({ ref_prefix: 'listing-5-', unread_only: true });
    expect(calls[0]?.input).toEqual({ op: 'comments', ref_prefix: 'listing-5-', unread_only: true });
    expect(list).toMatchObject({ ok: true, value: [{ comment_id: 9, post_id: '115', author_name: 'Laura', author_avatar_url: null, replies: [{ id: 4, status: 'sent' }] }] });
    expect(await s.reply({ comment_id: 9, content: '  Sí, ¿te marco?  ' })).toEqual(ok({ response_id: 5, status: 'sent' }));
    expect(calls[1]?.input).toEqual({ op: 'reply', interaction_id: 9, content: 'Sí, ¿te marco?' });
    expect(await s.reply({ comment_id: 9, content: '   ' })).toMatchObject({ ok: false, error: { messageKey: 'platform.invalid_input' } });
    expect(calls).toHaveLength(2);
    expect(await socialService(client(() => ok({ comments: [{ comment_id: 'x' }] })).c).comments()).toMatchObject({ ok: false, error: { messageKey: 'platform.bad_response' } });
  });

  it('autoReply, setAutoReply, series and stopSeries: checked both ways (P24-269, P24-270)', async () => {
    const { c, calls } = client((_s, input) => {
      if (input['op'] === 'autoreply') return ok({ ai_ready: false, ai_reason: 'not_opted_in', accounts: [{ account_id: 91, platform: 'facebook', name: 'RenoGrove', enabled: true, config: { goal: 'contact', goal_dm: '¿Tu teléfono?', evil: 'x' }, private_replies: true }] });
      if (input['op'] === 'set_autoreply') return ok({ account: { account_id: 91, enabled: true, config: { goal: 'visit' } } });
      if (input['op'] === 'series') return ok({ series: [{ series_id: 3, ref: 'listing-5-ab', platform: 'facebook', placement: 'feed', status: 'active', stopped_reason: null, weekdays: [1], time: '09:00', timezone: 'America/Mexico_City', until: null, count: 8, runs: 1, next_run_at: '2026-12-21T15:00:00+00:00', last_error: null, caption: 'Casa' }] });
      if (input['op'] === 'stop_series') return ok({ stopped: 1 });
      return ok({ posts: [{ platform: 'facebook', placement: 'feed', account_ids: [91], ok: true, post_id: null, series_id: 3, status: 'series', scheduled_at: '2026-12-21T15:00:00+00:00', reason: null, message: 'ok' }] });
    });
    const s = socialService(c);
    expect(await s.autoReply()).toEqual(ok({ ai_ready: false, ai_reason: 'not_opted_in', accounts: [{ account_id: 91, platform: 'facebook', name: 'RenoGrove', enabled: true, config: { goal: 'contact', goal_dm: '¿Tu teléfono?' }, private_replies: true }] }));
    expect(await s.setAutoReply({ account_id: 91, enabled: true, config: { goal: 'visit' } })).toEqual(ok({ account_id: 91, enabled: true, config: { goal: 'visit' } }));
    expect(await s.setAutoReply({ account_id: 91, config: { goal: 'sell' as 'visit' } })).toMatchObject({ ok: false, error: { messageKey: 'platform.invalid_input' } });
    expect(await s.series({ ref_prefix: 'listing-5-' })).toMatchObject({ ok: true, value: [{ series_id: 3, weekdays: [1], time: '09:00', count: 8, runs: 1 }] });
    expect(await s.stopSeries({ ref_prefix: 'listing-5-', reason: 'sold' })).toEqual(ok({ stopped: 1 }));
    expect(await s.stopSeries({})).toMatchObject({ ok: false, error: { messageKey: 'platform.invalid_input' } });
    const repeated = await s.post({ targets: [{ account_id: 91 }], caption: 'Casa', when: 'schedule', scheduled_at: '2026-12-21T15:00:00Z', repeat: { weekdays: [1], time: '09:00', count: 8 } });
    expect(repeated).toMatchObject({ ok: true, value: [{ status: 'series', series_id: 3 }] });
    expect(await s.post({ targets: [{ account_id: 91 }], repeat: { weekdays: [8], time: '9am' } })).toMatchObject({ ok: false, error: { errors: { 'repeat.weekdays': ['invalid'], 'repeat.time': ['invalid'] } } });
    expect(calls.map((x) => x.input['op'])).toEqual(['autoreply', 'set_autoreply', 'series', 'stop_series', 'create']);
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
