import { describe, expect, it } from 'vitest';
import { releaseNoteProblems } from './releaseNotes';

/**
 * `frontend/release-notes/*.json`（操作員に見せる更新内容・大王 2026-11-19）の形を全ファイル検査する。
 * 崩れた 1 枚は配布では黙って外れるだけなので、ここで PR の段階で止める。
 */
const files = import.meta.glob('../../release-notes/*.json', { eager: true, import: 'default' }) as Record<string, unknown>;

describe('release-notes の全ファイル', () => {
  const entries = Object.entries(files).map(([path, raw]) => ({ id: path.replace(/^.*\//, '').replace(/\.json$/, ''), raw }));

  it('母数: 1 枚以上読めている（glob の空振りで緑にしない）', () => {
    expect(entries.length).toBeGreaterThanOrEqual(1);
    expect(entries.map(e => e.id)).toContain('20261119-update-notes-in-banner');
  });

  it('どのファイルも形が正しい', () => {
    const bad = entries.map(e => ({ id: e.id, problems: releaseNoteProblems(e.id, e.raw) })).filter(e => e.problems.length > 0);
    expect(bad).toEqual([]);
  });
});
