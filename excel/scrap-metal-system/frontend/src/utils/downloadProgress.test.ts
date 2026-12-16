import { describe, expect, it } from 'vitest';
import { downloadProgressLabel } from './downloadProgress';

describe('downloadProgressLabel', () => {
  it('全体が分かれば割合と大きさ、分からなければ届いた分だけ', () => {
    expect(downloadProgressLabel({ loaded: 524_288, total: 1_048_576 })).toBe('50%（0.5 / 1.0MB）');
    expect(downloadProgressLabel({ loaded: 1_048_575, total: 1_048_576 })).toContain('99%');   // 終わる前に 100% と言わない
    expect(downloadProgressLabel({ loaded: 524_288 })).toBe('0.5MB');
    expect(downloadProgressLabel({ loaded: 524_288, total: 0 })).toBe('0.5MB');
  });
});
