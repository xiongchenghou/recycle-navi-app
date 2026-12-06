import { describe, expect, it } from 'vitest';
import { createDeadline } from './deadline';

function clock(start = 1_000_000) {
  let t = start;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

describe('Deadline', () => {
  it('reports the remaining budget', () => {
    const c = clock();
    const d = createDeadline(110_000, c.now);
    expect(d.remaining()).toBe(110_000);
    c.advance(10_000);
    expect(d.remaining()).toBe(100_000);
  });

  it('never reports a negative remaining', () => {
    const c = clock();
    const d = createDeadline(1_000, c.now);
    c.advance(5_000);
    expect(d.remaining()).toBe(0);
  });

  it('expires exactly at zero remaining', () => {
    const c = clock();
    const d = createDeadline(1_000, c.now);
    c.advance(999);
    expect(d.expired()).toBe(false);
    c.advance(1);
    expect(d.remaining()).toBe(0);
    expect(d.expired()).toBe(true);
  });

  it('clamp() returns the smaller of preferred and remaining', () => {
    const c = clock();
    const d = createDeadline(10_000, c.now);
    expect(d.clamp(45_000)).toBe(10_000);
    expect(d.clamp(3_000)).toBe(3_000);
  });

  it('clamp() never returns a negative value', () => {
    const c = clock();
    const d = createDeadline(1_000, c.now);
    c.advance(9_000);
    expect(d.clamp(5_000)).toBe(0);
  });

  it('grant() hands out an independent child budget', () => {
    const c = clock();
    const parent = createDeadline(100_000, c.now);
    const child = parent.grant(25_000);
    expect(child.remaining()).toBe(25_000);
    c.advance(30_000);
    // 子は使い切っていても、親はまだ残っている
    expect(child.expired()).toBe(true);
    expect(parent.remaining()).toBe(70_000);
  });

  it('grant() cannot outlive its parent', () => {
    const c = clock();
    const parent = createDeadline(10_000, c.now);
    const child = parent.grant(25_000);
    expect(child.remaining()).toBe(10_000);
  });

  it('remembers the total it was created with', () => {
    const d = createDeadline(110_000, clock().now);
    expect(d.totalMs).toBe(110_000);
  });
});
