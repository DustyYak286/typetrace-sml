import { describe, expect, it } from 'vitest';
import { droppedFromRequired } from './ratchet.js';

describe('droppedFromRequired', () => {
  const base = ['a.sml', 'b.sml'];

  it('accepts the same list or a longer one', () => {
    expect(droppedFromRequired(base, base)).toEqual([]);
    expect(droppedFromRequired(base, ['a.sml', 'b.sml', 'c.sml'])).toEqual([]);
    // Order does not matter, only membership.
    expect(droppedFromRequired(base, ['c.sml', 'b.sml', 'a.sml'])).toEqual([]);
  });

  it('names every file the base branch requires and the new list lacks', () => {
    expect(droppedFromRequired(base, ['b.sml', 'c.sml'])).toEqual(['a.sml']);
    expect(droppedFromRequired(base, [])).toEqual(['a.sml', 'b.sml']);
  });
});
