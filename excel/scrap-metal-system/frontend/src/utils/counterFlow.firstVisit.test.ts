import { describe, expect, it } from 'vitest';
import { counterProgress, nextProfilePage, previousProfilePage, profilePages } from './counterFlow';

// #427: registration is an immediate toggle on confirmation, never a separate page.
describe('registration toggle does not add a profile page', () => {
  for (const kind of ['INDIVIDUAL', 'CORPORATE'] as const) {
    it(`${kind}: first and returning visits have the same page sequence`, () => {
      expect(profilePages(kind, true)).toEqual(profilePages(kind, false));
      expect(profilePages(kind, true)).not.toContain('kind');
      expect(nextProfilePage('scan', kind, true)).toBe('confirm');
      expect(previousProfilePage('confirm', kind, true)).toBe('scan');
      expect(counterProgress('PROFILE', 'scan', kind, true).total)
        .toBe(counterProgress('PROFILE', 'scan', kind, false).total);
    });
  }
  it('preserves the independent signature and detail steps after personal confirmation', () => {
    expect(profilePages('INDIVIDUAL', true)).toEqual(['scan', 'confirm']);
    expect(counterProgress('SIGNATURE', 'confirm', 'INDIVIDUAL', true)).toEqual({ current: 3, total: 4 });
    expect(counterProgress('DETAILS', 'confirm', 'INDIVIDUAL', true)).toEqual({ current: 4, total: 4 });
  });
});
