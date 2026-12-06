import { describe, expect, it } from 'vitest';
import { API_BACKOFF, backoffDelay, SCAN_BACKOFF } from './backoff';

describe('backoffDelay', () => {
  const plain = { baseMs: 2000, capMs: 8000, jitterRatio: 0 };

  it('doubles per attempt', () => {
    expect(backoffDelay(0, plain)).toBe(2000);
    expect(backoffDelay(1, plain)).toBe(4000);
    expect(backoffDelay(2, plain)).toBe(8000);
  });

  it('is capped', () => {
    expect(backoffDelay(3, plain)).toBe(8000);
    expect(backoffDelay(50, plain)).toBe(8000);
  });

  it('treats a negative attempt as the first one', () => {
    expect(backoffDelay(-3, plain)).toBe(2000);
  });

  it('applies jitter symmetrically around the nominal delay', () => {
    const opts = { baseMs: 1000, capMs: 30000, jitterRatio: 0.2 };
    expect(backoffDelay(0, { ...opts, random: () => 0 })).toBe(800);
    expect(backoffDelay(0, { ...opts, random: () => 1 })).toBe(1200);
    expect(backoffDelay(0, { ...opts, random: () => 0.5 })).toBe(1000);
  });

  it('never leaves the jitter band and is never negative', () => {
    const opts = { baseMs: 1500, capMs: 30000, jitterRatio: 0.9 };
    for (let i = 0; i < 500; i++) {
      const d = backoffDelay(i % 6, opts);
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThanOrEqual(30000 * 1.9);
    }
  });

  it('returns whole milliseconds', () => {
    const d = backoffDelay(1, { baseMs: 1500, capMs: 30000, jitterRatio: 0.33, random: () => 0.777 });
    expect(Number.isInteger(d)).toBe(true);
  });
});

describe('the two named profiles', () => {
  it('scan retries are 2s / 4s / 8s (the plan’s figures)', () => {
    expect(backoffDelay(0, SCAN_BACKOFF)).toBe(2000);
    expect(backoffDelay(1, SCAN_BACKOFF)).toBe(4000);
    expect(backoffDelay(2, SCAN_BACKOFF)).toBe(8000);
  });

  it('api retries start at 1.5s and cap at 30s', () => {
    const noJitter = { ...API_BACKOFF, jitterRatio: 0 };
    expect(backoffDelay(0, noJitter)).toBe(1500);
    expect(backoffDelay(1, noJitter)).toBe(3000);
    expect(backoffDelay(2, noJitter)).toBe(6000);
    expect(backoffDelay(3, noJitter)).toBe(12000);
    expect(backoffDelay(4, noJitter)).toBe(24000);
    expect(backoffDelay(5, noJitter)).toBe(30000);
  });
});
