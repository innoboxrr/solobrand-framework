/**
 * Autopost (P24-262): publish to the owner's social networks through SoloBrand's services, with
 * the app's token (`services.call`). docs/apps-services.md §Autopost in brandai is the contract.
 *
 *   const social = socialService(client);
 *   const targets = await social.targets();            // the connected accounts
 *   const text = await social.compose({ about, platforms: ['instagram'] });   // metered, may be off
 *   const sent = await social.post({ targets: [{ account_id: 7 }], caption, media, ref: 'listing-42' });
 *
 * Every answer is checked before it is returned (`platform.bad_response` otherwise), and a post is
 * checked here first with the contract's limits: a bad one never leaves the app. SoloBrand is still
 * the authority (it answers 422 `invalid_input` with `detail: 'not_publishable'` and per-field
 * errors, already worded for people, and creates nothing when one fails). The error's
 * `params.detail` says which case it is: `no_social_accounts` (409), `direct_posting_off` (403 for
 * `when: 'now'`), `service_not_linked`, `not_publishable`.
 *
 * Runtime-pure (Workers): the platform client, nothing else.
 */
import { err, ok, type Result } from '@solobrand/core';
import { appError } from './client.js';
import type { PlatformClient, ServiceCallOptions } from './index.js';

export const SOCIAL_POST_SERVICE = 'social.post';
export const SOCIAL_COMPOSE_SERVICE = 'social.compose';

export const SOCIAL_PLATFORMS = ['instagram', 'facebook', 'x', 'linkedin', 'threads', 'pinterest', 'tiktok'] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];
export const SOCIAL_PLACEMENTS = ['feed', 'story', 'reel'] as const;
export type SocialPlacement = (typeof SOCIAL_PLACEMENTS)[number];

/** The contract's limits (a post over any of them is refused before it is sent). */
export const SOCIAL_LIMITS = { targets: 20, caption: 5000, hashtags: 30, media: 10, ref: 100, about: 6000, maxHashtags: 30 } as const;

export interface SocialTarget {
  readonly account_id: number;
  readonly platform: SocialPlatform;
  readonly name: string;
  readonly placements: readonly SocialPlacement[];
}

export interface SocialPlacementFormat {
  readonly media: readonly ('image' | 'video')[];
  readonly width: number | null;
  readonly height: number | null;
  readonly min_ratio: number | null;
  readonly max_ratio: number | null;
  readonly video_min_sec: number | null;
  readonly video_max_sec: number | null;
  readonly image_max_mb: number | null;
  readonly video_max_mb: number | null;
}

export interface SocialFormat {
  readonly caption_max: number;
  readonly max_images: number;
  readonly placements: Readonly<Partial<Record<SocialPlacement, SocialPlacementFormat>>>;
}

export interface SocialComposeInput {
  /** The app's data about what is published (a listing, a product): ≤ 6000 bytes as JSON. */
  readonly about: Readonly<Record<string, unknown>>;
  readonly platforms: readonly SocialPlatform[];
  readonly locale?: 'es' | 'en';
  readonly tone?: string;
  /** 0–30. */
  readonly max_hashtags?: number;
}

export interface SocialComposed {
  readonly captions: Readonly<Partial<Record<SocialPlatform, { readonly caption: string; readonly hashtags: readonly string[] }>>>;
  readonly usage: unknown;
  readonly credits: unknown;
}

export interface SocialPostInput {
  /** 1–20 accounts, each with its placement (default `feed`). */
  readonly targets: readonly { readonly account_id: number; readonly placement?: SocialPlacement }[];
  /** ≤ 5000 characters. */
  readonly caption?: string;
  /** ≤ 30, without `#`. */
  readonly hashtags?: readonly string[];
  /** ≤ 10 public https URLs. */
  readonly media?: readonly string[];
  /** Default `draft`. `now` needs the owner's «direct posting» switch for this app. */
  readonly when?: 'draft' | 'schedule' | 'now';
  /** ISO 8601; required with `schedule`. */
  readonly scheduled_at?: string;
  /** IANA time zone. */
  readonly timezone?: string;
  /** The entity's id (`listing-42`): the same ref twice does not post twice. */
  readonly ref?: string;
}

export interface SocialPostResult {
  readonly platform: SocialPlatform;
  readonly placement: SocialPlacement;
  readonly account_ids: readonly number[];
  readonly ok: boolean;
  readonly post_id: string | null;
  readonly status: SocialPostStatus;
  readonly scheduled_at: string | null;
  readonly reason: string | null;
  readonly message: string | null;
}

/** The latest metrics SoloBrand fetched for one publication (null where the network gives none). */
export interface SocialPostMetrics {
  readonly fetched_at: string | null;
  readonly impressions: number | null;
  readonly reach: number | null;
  readonly engagements: number | null;
  readonly likes: number | null;
  readonly comments_count: number | null;
  readonly shares: number | null;
  readonly saves: number | null;
  readonly clicks: number | null;
  readonly video_views: number | null;
  readonly engagement_rate: number | null;
}

/** One account a listed post went to: its state there, its link and its metrics. */
export interface SocialPublication {
  readonly account_id: number | null;
  readonly account_name: string | null;
  /** `pending`, `publishing`, `published`, `failed`… as SoloBrand reports it. */
  readonly status: string;
  readonly url: string | null;
  readonly published_at: string | null;
  readonly error: string | null;
  readonly metrics: SocialPostMetrics | null;
}

/** A post this app made, as `social.post {op:'list'}` returns it (P24-267). */
export interface SocialListedPost {
  readonly post_id: string;
  /** The `ref` the app sent (`listing-42-…`). */
  readonly ref: string;
  readonly platform: SocialPlatform | null;
  readonly placement: SocialPlacement | null;
  readonly status: SocialPostStatus;
  readonly caption: string | null;
  readonly hashtags: readonly string[];
  readonly media: readonly string[];
  readonly scheduled_at: string | null;
  readonly published_at: string | null;
  readonly publications: readonly SocialPublication[];
}

export interface SocialListInput {
  /** Only posts whose ref starts with this (`listing-42-`); all of the app's when absent. */
  readonly ref_prefix?: string;
  /** 1–100, 50 by default. */
  readonly limit?: number;
  /** A `post_id`: the page after it (older posts). */
  readonly before?: string | number;
}

/** A reply already sent (or drafted by SoloBrand's AI, waiting for a person) under a comment. */
export interface SocialCommentReply {
  readonly id: number;
  readonly content: string;
  /** `draft`, `sent` or `failed`. */
  readonly status: string;
  /** `manual`, `agent` or `suggested`. */
  readonly source: string;
  readonly sent_at: string | null;
}

/** A comment on one of this app's posts (P24-268). */
export interface SocialComment {
  readonly comment_id: number;
  readonly post_id: string;
  readonly ref: string;
  readonly platform: SocialPlatform | null;
  readonly post_url: string | null;
  /** `comment` or `reply`. */
  readonly type: string;
  readonly parent_id: number | null;
  readonly author_name: string | null;
  readonly author_avatar_url: string | null;
  readonly content: string | null;
  readonly is_read: boolean;
  readonly created_at: string | null;
  readonly replies: readonly SocialCommentReply[];
}

export interface SocialCommentsInput {
  readonly ref_prefix?: string;
  readonly post_id?: string | number;
  readonly unread_only?: boolean;
  readonly limit?: number;
  readonly before?: number;
}

export interface SocialService {
  targets(options?: ServiceCallOptions): Promise<Result<readonly SocialTarget[]>>;
  formats(options?: ServiceCallOptions): Promise<Result<Readonly<Partial<Record<SocialPlatform, SocialFormat>>>>>;
  compose(input: SocialComposeInput, options?: ServiceCallOptions): Promise<Result<SocialComposed>>;
  post(input: SocialPostInput, options?: ServiceCallOptions): Promise<Result<readonly SocialPostResult[]>>;
  /** This app's posts, newest first, with each network's link and latest metrics (P24-267). */
  list(input?: SocialListInput, options?: ServiceCallOptions): Promise<Result<readonly SocialListedPost[]>>;
  /** The comments on this app's posts, newest first, with what was answered (P24-268). */
  comments(input?: SocialCommentsInput, options?: ServiceCallOptions): Promise<Result<readonly SocialComment[]>>;
  /** Answers one comment on this app's posts, as a person wrote it. Needs direct posting on (`platform.forbidden` otherwise). */
  reply(input: { readonly comment_id: number; readonly content: string }, options?: ServiceCallOptions): Promise<Result<{ readonly response_id: number; readonly status: string }>>;
}

type Obj = Readonly<Record<string, unknown>>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPlatform = (v: unknown): v is SocialPlatform => typeof v === 'string' && (SOCIAL_PLATFORMS as readonly string[]).includes(v);
const isPlacement = (v: unknown): v is SocialPlacement => typeof v === 'string' && (SOCIAL_PLACEMENTS as readonly string[]).includes(v);
const isId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const bad = () => err(appError('unavailable', 'platform.bad_response'));

/** `value.items` of `social.post {op:'targets'}`, checked; null when it is not that shape. */
export function readSocialTargets(v: unknown): SocialTarget[] | null {
  if (!isObj(v) || !Array.isArray(v['items'])) return null;
  const out: SocialTarget[] = [];
  for (const item of v['items'] as unknown[]) {
    if (!isObj(item) || !isId(item['account_id']) || !isPlatform(item['platform']) || typeof item['name'] !== 'string' || !Array.isArray(item['placements'])) return null;
    const placements = (item['placements'] as unknown[]).filter(isPlacement);
    out.push({ account_id: item['account_id'], platform: item['platform'], name: item['name'], placements });
  }
  return out;
}

function readPlacementFormat(v: unknown): SocialPlacementFormat | null {
  if (!isObj(v) || !Array.isArray(v['media'])) return null;
  const media = (v['media'] as unknown[]).filter((m): m is 'image' | 'video' => m === 'image' || m === 'video');
  return {
    media,
    width: num(v['width']),
    height: num(v['height']),
    min_ratio: num(v['min_ratio']),
    max_ratio: num(v['max_ratio']),
    video_min_sec: num(v['video_min_sec']),
    video_max_sec: num(v['video_max_sec']),
    image_max_mb: num(v['image_max_mb']),
    video_max_mb: num(v['video_max_mb']),
  };
}

/** `value.formats` of `social.post {op:'formats'}`, checked (unknown platforms and placements dropped). */
export function readSocialFormats(v: unknown): Partial<Record<SocialPlatform, SocialFormat>> | null {
  if (!isObj(v) || !isObj(v['formats'])) return null;
  const out: Partial<Record<SocialPlatform, SocialFormat>> = {};
  for (const [platform, f] of Object.entries(v['formats'])) {
    if (!isPlatform(platform)) continue;
    if (!isObj(f) || num(f['caption_max']) === null || num(f['max_images']) === null || !isObj(f['placements'])) return null;
    const placements: Partial<Record<SocialPlacement, SocialPlacementFormat>> = {};
    for (const [placement, pf] of Object.entries(f['placements'])) {
      if (!isPlacement(placement)) continue;
      const read = readPlacementFormat(pf);
      if (read === null) return null;
      placements[placement] = read;
    }
    out[platform] = { caption_max: num(f['caption_max']) ?? 0, max_images: num(f['max_images']) ?? 0, placements };
  }
  return out;
}

/** The value of `social.compose`, checked. */
export function readSocialComposed(v: unknown): SocialComposed | null {
  if (!isObj(v) || !isObj(v['captions'])) return null;
  const captions: Partial<Record<SocialPlatform, { caption: string; hashtags: string[] }>> = {};
  for (const [platform, c] of Object.entries(v['captions'])) {
    if (!isPlatform(platform)) continue;
    if (!isObj(c) || typeof c['caption'] !== 'string' || !Array.isArray(c['hashtags'])) return null;
    captions[platform] = { caption: c['caption'], hashtags: (c['hashtags'] as unknown[]).filter((h): h is string => typeof h === 'string') };
  }
  return { captions, usage: v['usage'] ?? null, credits: v['credits'] ?? null };
}

/**
 * A post's state in SoloBrand's Publishing (its `ScheduledPostStatus`): `draft` and `scheduled` as
 * created, `publishing`/`published`/`partially_published` once `now` went out (or the same `ref`
 * was already sent), `failed`, `cancelled`.
 */
export const SOCIAL_POST_STATUSES = ['draft', 'scheduled', 'publishing', 'published', 'partially_published', 'failed', 'cancelled'] as const;
export type SocialPostStatus = (typeof SOCIAL_POST_STATUSES)[number];
const isPostStatus = (v: unknown): v is SocialPostStatus => typeof v === 'string' && (SOCIAL_POST_STATUSES as readonly string[]).includes(v);

/** `value.posts` of `social.post {op:'create'}`, checked. */
export function readSocialPosts(v: unknown): SocialPostResult[] | null {
  if (!isObj(v) || !Array.isArray(v['posts'])) return null;
  const out: SocialPostResult[] = [];
  for (const p of v['posts'] as unknown[]) {
    if (!isObj(p) || !isPlatform(p['platform']) || !Array.isArray(p['account_ids']) || typeof p['ok'] !== 'boolean') return null;
    const status = p['status'];
    if (!isPostStatus(status)) return null;
    out.push({
      platform: p['platform'],
      placement: isPlacement(p['placement']) ? p['placement'] : 'feed',
      account_ids: (p['account_ids'] as unknown[]).filter(isId),
      ok: p['ok'],
      post_id: p['post_id'] === null || p['post_id'] === undefined ? null : String(p['post_id']),
      status,
      scheduled_at: str(p['scheduled_at']),
      reason: str(p['reason']),
      message: str(p['message']),
    });
  }
  return out;
}

const METRIC_KEYS = ['impressions', 'reach', 'engagements', 'likes', 'comments_count', 'shares', 'saves', 'clicks', 'video_views', 'engagement_rate'] as const;

function readMetrics(v: unknown): SocialPostMetrics | null {
  if (!isObj(v)) return null;
  const out: Record<string, number | string | null> = { fetched_at: str(v['fetched_at']) };
  for (const k of METRIC_KEYS) out[k] = num(v[k]);
  return out as unknown as SocialPostMetrics;
}

/** `value.posts` of `social.post {op:'list'}`, checked; null when it is not that shape. */
export function readSocialListed(v: unknown): SocialListedPost[] | null {
  if (!isObj(v) || !Array.isArray(v['posts'])) return null;
  const out: SocialListedPost[] = [];
  for (const p of v['posts'] as unknown[]) {
    if (!isObj(p) || !isId(p['post_id']) || typeof p['ref'] !== 'string' || !isPostStatus(p['status']) || !Array.isArray(p['publications'])) return null;
    const publications: SocialPublication[] = [];
    for (const x of p['publications'] as unknown[]) {
      if (!isObj(x) || typeof x['status'] !== 'string') return null;
      publications.push({
        account_id: isId(x['account_id']) ? x['account_id'] : null,
        account_name: str(x['account_name']),
        status: x['status'],
        url: HTTPS(x['url']) ? (x['url'] as string) : null,
        published_at: str(x['published_at']),
        error: str(x['error']),
        metrics: readMetrics(x['metrics']),
      });
    }
    out.push({
      post_id: String(p['post_id']),
      ref: p['ref'],
      platform: isPlatform(p['platform']) ? p['platform'] : null,
      placement: isPlacement(p['placement']) ? p['placement'] : null,
      status: p['status'],
      caption: str(p['caption']),
      hashtags: Array.isArray(p['hashtags']) ? (p['hashtags'] as unknown[]).filter((h): h is string => typeof h === 'string') : [],
      media: Array.isArray(p['media']) ? (p['media'] as unknown[]).filter((m): m is string => HTTPS(m)) : [],
      scheduled_at: str(p['scheduled_at']),
      published_at: str(p['published_at']),
      publications,
    });
  }
  return out;
}

/** `value.comments` of `social.post {op:'comments'}`, checked; null when it is not that shape. */
export function readSocialComments(v: unknown): SocialComment[] | null {
  if (!isObj(v) || !Array.isArray(v['comments'])) return null;
  const out: SocialComment[] = [];
  for (const c of v['comments'] as unknown[]) {
    if (!isObj(c) || !isId(c['comment_id']) || !isId(c['post_id']) || typeof c['ref'] !== 'string' || typeof c['type'] !== 'string' || !Array.isArray(c['replies'])) return null;
    const replies: SocialCommentReply[] = [];
    for (const r of c['replies'] as unknown[]) {
      if (!isObj(r) || !isId(r['id']) || typeof r['content'] !== 'string' || typeof r['status'] !== 'string') return null;
      replies.push({ id: r['id'], content: r['content'], status: r['status'], source: str(r['source']) ?? 'manual', sent_at: str(r['sent_at']) });
    }
    out.push({
      comment_id: c['comment_id'],
      post_id: String(c['post_id']),
      ref: c['ref'],
      platform: isPlatform(c['platform']) ? c['platform'] : null,
      post_url: HTTPS(c['post_url']) ? (c['post_url'] as string) : null,
      type: c['type'],
      parent_id: isId(c['parent_id']) ? c['parent_id'] : null,
      author_name: str(c['author_name']),
      author_avatar_url: HTTPS(c['author_avatar_url']) ? (c['author_avatar_url'] as string) : null,
      content: str(c['content']),
      is_read: c['is_read'] === true,
      created_at: str(c['created_at']),
      replies,
    });
  }
  return out;
}

const HTTPS = (u: unknown): boolean => {
  if (typeof u !== 'string' || u.length > 2048) return false;
  try {
    return new URL(u).protocol === 'https:';
  } catch {
    return false;
  }
};
const REF = /^[A-Za-z0-9:._-]{1,100}$/;

/** The contract's checks on a post, per field (`targets.0.account_id`, `media.2`…): empty when it is fine. */
export function checkSocialPost(input: SocialPostInput): Record<string, string[]> {
  const errors: Record<string, string[]> = {};
  const add = (field: string, code: string) => void (errors[field] ??= []).push(code);
  const targets = Array.isArray(input.targets) ? input.targets : [];
  if (targets.length === 0 || targets.length > SOCIAL_LIMITS.targets) add('targets', 'count');
  targets.forEach((t, i) => {
    if (!isObj(t) || !isId(t.account_id)) add(`targets.${i}.account_id`, 'invalid');
    if (isObj(t) && t.placement !== undefined && !isPlacement(t.placement)) add(`targets.${i}.placement`, 'invalid');
  });
  if (input.caption !== undefined && (typeof input.caption !== 'string' || [...input.caption].length > SOCIAL_LIMITS.caption)) add('caption', 'too_long');
  if (input.hashtags !== undefined) {
    if (!Array.isArray(input.hashtags) || input.hashtags.length > SOCIAL_LIMITS.hashtags) add('hashtags', 'count');
    else input.hashtags.forEach((h, i) => (typeof h !== 'string' || h === '' || h.startsWith('#') || /\s/.test(h)) && add(`hashtags.${i}`, 'invalid'));
  }
  if (input.media !== undefined) {
    if (!Array.isArray(input.media) || input.media.length > SOCIAL_LIMITS.media) add('media', 'count');
    else input.media.forEach((m, i) => !HTTPS(m) && add(`media.${i}`, 'not_https'));
  }
  const when = input.when ?? 'draft';
  if (when !== 'draft' && when !== 'schedule' && when !== 'now') add('when', 'invalid');
  if (when === 'schedule' && (typeof input.scheduled_at !== 'string' || Number.isNaN(Date.parse(input.scheduled_at)))) add('scheduled_at', 'required');
  if (input.scheduled_at !== undefined && when !== 'schedule') add('scheduled_at', 'only_with_schedule');
  if (input.timezone !== undefined && (typeof input.timezone !== 'string' || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(input.timezone))) add('timezone', 'invalid');
  if (input.ref !== undefined && (typeof input.ref !== 'string' || !REF.test(input.ref))) add('ref', 'invalid');
  return errors;
}

/** The contract's checks on a compose request, per field. */
export function checkSocialCompose(input: SocialComposeInput): Record<string, string[]> {
  const errors: Record<string, string[]> = {};
  const add = (field: string, code: string) => void (errors[field] ??= []).push(code);
  if (!isObj(input.about)) add('about', 'invalid');
  else if (new TextEncoder().encode(JSON.stringify(input.about)).length > SOCIAL_LIMITS.about) add('about', 'too_large');
  if (!Array.isArray(input.platforms) || input.platforms.length === 0 || !input.platforms.every(isPlatform)) add('platforms', 'invalid');
  if (input.locale !== undefined && input.locale !== 'es' && input.locale !== 'en') add('locale', 'invalid');
  if (input.tone !== undefined && (typeof input.tone !== 'string' || input.tone.length > 200)) add('tone', 'invalid');
  if (input.max_hashtags !== undefined && (!Number.isInteger(input.max_hashtags) || input.max_hashtags < 0 || input.max_hashtags > SOCIAL_LIMITS.maxHashtags)) add('max_hashtags', 'invalid');
  return errors;
}

const refused = (errors: Record<string, string[]>) => err(appError('validation_failed', 'platform.invalid_input', { errors }));

/** Autopost over the app's platform client. */
export function socialService(client: PlatformClient): SocialService {
  // SoloBrand holds a call ~8 s and then answers `{ status: 'pending', operation_id }` (a post that
  // adapts several photos takes longer): wait for that operation instead of reading the pending
  // answer as a bad one — the post was made, and the person must not be told SoloBrand never answered.
  const call = async (service: string, input: Obj, options?: ServiceCallOptions): Promise<Result<unknown>> => {
    const r = await client.services.call(service, input, options);
    if (!r.ok || !isObj(r.value) || r.value['status'] !== 'pending') return r;
    const id = r.value['operation_id'];
    if ((typeof id !== 'string' && typeof id !== 'number') || String(id) === '') return bad();
    return client.services.wait(String(id));
  };
  return {
    async targets(options) {
      const r = await call(SOCIAL_POST_SERVICE, { op: 'targets' }, options);
      if (!r.ok) return r;
      const items = readSocialTargets(r.value);
      return items === null ? bad() : ok(items);
    },
    async formats(options) {
      const r = await call(SOCIAL_POST_SERVICE, { op: 'formats' }, options);
      if (!r.ok) return r;
      const formats = readSocialFormats(r.value);
      return formats === null ? bad() : ok(formats);
    },
    async compose(input, options) {
      const errors = checkSocialCompose(input);
      if (Object.keys(errors).length > 0) return refused(errors);
      const r = await call(SOCIAL_COMPOSE_SERVICE, { ...input }, options);
      if (!r.ok) return r;
      const composed = readSocialComposed(r.value);
      return composed === null ? bad() : ok(composed);
    },
    async post(input, options) {
      const errors = checkSocialPost(input);
      if (Object.keys(errors).length > 0) return refused(errors);
      const r = await call(SOCIAL_POST_SERVICE, { op: 'create', ...input, when: input.when ?? 'draft' }, options);
      if (!r.ok) return r;
      const posts = readSocialPosts(r.value);
      return posts === null ? bad() : ok(posts);
    },
    async list(input = {}, options) {
      const errors: Record<string, string[]> = {};
      if (input.ref_prefix !== undefined && !REF.test(input.ref_prefix)) errors['ref_prefix'] = ['invalid'];
      if (input.limit !== undefined && (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100)) errors['limit'] = ['invalid'];
      const before = input.before === undefined ? undefined : Number(input.before);
      if (before !== undefined && !isId(before)) errors['before'] = ['invalid'];
      if (Object.keys(errors).length > 0) return refused(errors);
      const r = await call(SOCIAL_POST_SERVICE, { op: 'list', ...(input.ref_prefix !== undefined ? { ref_prefix: input.ref_prefix } : {}), ...(input.limit !== undefined ? { limit: input.limit } : {}), ...(before !== undefined ? { before } : {}) }, options);
      if (!r.ok) return r;
      const posts = readSocialListed(r.value);
      return posts === null ? bad() : ok(posts);
    },
    async comments(input = {}, options) {
      const errors: Record<string, string[]> = {};
      if (input.ref_prefix !== undefined && !REF.test(input.ref_prefix)) errors['ref_prefix'] = ['invalid'];
      if (input.limit !== undefined && (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100)) errors['limit'] = ['invalid'];
      const postId = input.post_id === undefined ? undefined : Number(input.post_id);
      if (postId !== undefined && !isId(postId)) errors['post_id'] = ['invalid'];
      if (input.before !== undefined && !isId(input.before)) errors['before'] = ['invalid'];
      if (Object.keys(errors).length > 0) return refused(errors);
      const r = await call(
        SOCIAL_POST_SERVICE,
        {
          op: 'comments',
          ...(input.ref_prefix !== undefined ? { ref_prefix: input.ref_prefix } : {}),
          ...(postId !== undefined ? { post_id: postId } : {}),
          ...(input.unread_only === true ? { unread_only: true } : {}),
          ...(input.limit !== undefined ? { limit: input.limit } : {}),
          ...(input.before !== undefined ? { before: input.before } : {}),
        },
        options,
      );
      if (!r.ok) return r;
      const comments = readSocialComments(r.value);
      return comments === null ? bad() : ok(comments);
    },
    async reply(input, options) {
      const errors: Record<string, string[]> = {};
      if (!isId(input.comment_id)) errors['comment_id'] = ['invalid'];
      const content = typeof input.content === 'string' ? input.content.trim() : '';
      if (content === '') errors['content'] = ['required'];
      else if (content.length > 2000) errors['content'] = ['too_long'];
      if (Object.keys(errors).length > 0) return refused(errors);
      const r = await call(SOCIAL_POST_SERVICE, { op: 'reply', interaction_id: input.comment_id, content }, options);
      if (!r.ok) return r;
      const v = isObj(r.value) && isObj(r.value['reply']) ? r.value['reply'] : null;
      if (v === null || !isId(v['response_id']) || typeof v['status'] !== 'string') return bad();
      return ok({ response_id: v['response_id'], status: v['status'] });
    },
  };
}
