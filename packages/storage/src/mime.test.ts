import { describe, expect, it } from 'vitest';
import { checkContent, isAccepted, looksLikeMarkup, normalizeMime, sniff } from './index.js';

const b = (...xs: number[]) => new Uint8Array(xs);
const t = (s: string) => new TextEncoder().encode(s);

export const PNG = b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13);
export const JPEG = b(0xff, 0xd8, 0xff, 0xe0, 0, 16);
export const GIF = t('GIF89a\x01\x00');
export const WEBP = t('RIFF\x10\x00\x00\x00WEBPVP8 ');
export const PDF = t('%PDF-1.7\n');

describe('normalizeMime', () => {
  it('lowercases and drops parameters', () => {
    expect(normalizeMime('Image/PNG; charset=binary')).toBe('image/png');
    expect(normalizeMime('text/plain')).toBe('text/plain');
  });
  it('refuses what is not type/subtype', () => {
    for (const v of ['', 'png', 'image/', '/png', 'image/png/x', 'image /png', 'a/b c']) expect(normalizeMime(v)).toBeNull();
  });
});

describe('isAccepted', () => {
  it('exact and wildcard', () => {
    expect(isAccepted('image/png', ['image/png'])).toBe(true);
    expect(isAccepted('image/png', [' IMAGE/PNG '])).toBe(true);
    expect(isAccepted('image/gif', ['image/*'])).toBe(true);
    expect(isAccepted('text/plain', ['image/*'])).toBe(false);
  });
  it('a wildcard never reaches SVG or HTML; only the exact name does', () => {
    expect(isAccepted('image/svg+xml', ['image/*'])).toBe(false);
    expect(isAccepted('text/html', ['text/*'])).toBe(false);
    expect(isAccepted('image/svg+xml', ['image/svg+xml'])).toBe(true);
  });
});

describe('sniff', () => {
  it('recognises the common formats', () => {
    expect(sniff(PNG)).toBe('image/png');
    expect(sniff(JPEG)).toBe('image/jpeg');
    expect(sniff(GIF)).toBe('image/gif');
    expect(sniff(t('GIF87a'))).toBe('image/gif');
    expect(sniff(WEBP)).toBe('image/webp');
    expect(sniff(PDF)).toBe('application/pdf');
    expect(sniff(t('hello'))).toBeNull();
    expect(sniff(b(0x89, 0x50))).toBeNull();
    expect(sniff(t('RIFF\x10\x00\x00\x00WAVE'))).toBeNull();
  });
});

describe('looksLikeMarkup', () => {
  it.each(['<html>', '<!DOCTYPE html>', '  \n<svg xmlns="x">', '﻿<script>', '<?xml version="1.0"?>', '<!-- x -->', '</x>', '<IMG src=x onerror=alert(1)>'])(
    'flags %j',
    (s) => expect(looksLikeMarkup(t(s))).toBe(true),
  );
  it('flags UTF-16-ish NUL-padded markup', () => {
    expect(looksLikeMarkup(t('<\u0000s\u0000v\u0000g\u0000'))).toBe(true);
  });
  it('leaves plain text alone', () => {
    for (const s of ['hello', '<3 you', '< not a tag', '', 'a <b>']) expect(looksLikeMarkup(t(s))).toBe(false);
  });
});

describe('checkContent (spoofed MIME)', () => {
  it('a declared image/pdf must carry its signature', () => {
    expect(checkContent('image/png', PNG)).toBe('ok');
    expect(checkContent('image/png', JPEG)).toBe('mismatch');
    expect(checkContent('image/png', t('<html><script>alert(1)</script>'))).toBe('mismatch');
    expect(checkContent('image/jpeg', t('<svg onload=alert(1)>'))).toBe('mismatch');
    expect(checkContent('application/pdf', t('not a pdf'))).toBe('mismatch');
    expect(checkContent('image/webp', t('RIFF\x10\x00\x00\x00WAVE'))).toBe('mismatch');
    expect(checkContent('image/gif', new Uint8Array())).toBe('mismatch');
  });
  it('markup is refused under a non-markup type', () => {
    expect(checkContent('text/plain', t('<html><script>x</script>'))).toBe('mismatch');
    expect(checkContent('application/octet-stream', t('<svg/onload=alert(1)>'))).toBe('mismatch');
    expect(checkContent('text/plain', t('just text'))).toBe('ok');
  });
  it('markup is fine when markup was declared (and accepted explicitly)', () => {
    expect(checkContent('image/svg+xml', t('<svg></svg>'))).toBe('ok');
  });
});
