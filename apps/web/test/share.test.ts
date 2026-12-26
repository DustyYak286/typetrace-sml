import { describe, expect, it } from 'vitest';
import { decodeShare, encodeShare, followShare } from '../src/state/share';

describe('share links', () => {
  it('round-trips code, declaration and step', () => {
    const state = { source: 'fun f x = x + 1\nval y = f 2 (* ünïcödé *)\n', dec: 1, step: 7 };
    const hash = encodeShare(state);
    expect(hash.startsWith('#code=')).toBe(true);
    expect(decodeShare(hash)).toEqual(state);
  });

  it('leaves defaults out of the link', () => {
    const hash = encodeShare({ source: 'val x = 1', dec: 0, step: 1 });
    expect(hash).not.toContain('dec=');
    expect(hash).not.toContain('step=');
    expect(decodeShare(hash)).toEqual({ source: 'val x = 1', dec: 0, step: 1 });
  });

  it('rejects hashes without valid code', () => {
    expect(decodeShare('')).toBeNull();
    expect(decodeShare('#')).toBeNull();
    expect(decodeShare('#step=3')).toBeNull();
  });

  it('ignores malformed numbers', () => {
    const hash = encodeShare({ source: 'val x = 1', dec: 0, step: 1 });
    expect(decodeShare(`${hash}&dec=-4&step=abc`)).toEqual({
      source: 'val x = 1',
      dec: 0,
      step: 1,
    });
  });

  it('survives being pasted with a leading # missing', () => {
    const hash = encodeShare({ source: 'val x = 1', dec: 2, step: 3 });
    expect(decodeShare(hash.slice(1))?.step).toBe(3);
  });
});

describe('following a share link', () => {
  const hash = encodeShare({ source: 'val x = 1\nval y = x', dec: 1, step: 3 });

  it('goes to the linked declaration and step even when the code is the same', () => {
    expect(followShare(hash, 'val x = 1\nval y = x')).toEqual({ source: null, dec: 1, step: 3 });
  });

  it('loads the linked code when it differs', () => {
    expect(followShare(hash, 'val z = 2')).toEqual({
      source: 'val x = 1\nval y = x',
      dec: 1,
      step: 3,
    });
  });

  it('ignores a hash that is not a link', () => {
    expect(followShare('#step=3', 'val z = 2')).toBeNull();
  });
});
