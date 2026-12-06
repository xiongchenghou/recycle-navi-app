import { describe, expect, it } from 'vitest';
import {
  buildReleaseNotes, buildStampOf, historyByDate, jstToday, monthDayOf, navNoticeMode, noteText, notesNewSince, parseAckIds,
  parseReleaseNote, parseReleaseNotesFile, releaseNoteProblems, splitNotes, unseenNoteIds, type ReleaseNote,
} from './releaseNotes';

/**
 * 「今回の更新内容」の判断（大王 2026-11-19）。以前の知らせは「新しい版が在る」としか言わなかった。
 * ここの例は全部作り物（実際の更新ではない）。
 */
const NOW = Date.parse('2026-11-19T15:40:00+09:00');
const note = (id: string, over: Partial<ReleaseNote> = {}): ReleaseNote => ({
  id, date: `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}`, area: 'slip', visible: true, ja: `日 ${id}`, zh: `中 ${id}`, ...over,
});
const raw = (over: Record<string, unknown> = {}) => ({ date: '2026-11-19', area: 'slip', visible: true, ja: '品名の候補が 2 字で出ます', zh: '品名候选框打两个字就出结果', ...over });

describe('1 ファイルの検査', () => {
  it('正しい形は不備なし・読める', () => {
    expect(releaseNoteProblems('20261119-product-suggest', raw())).toEqual([]);
    expect(parseReleaseNote('20261119-product-suggest', raw())).toMatchObject({ id: '20261119-product-suggest', area: 'slip', visible: true });
  });

  it.each([
    ['ファイル名の形が違う', 'Product-Suggest', raw()],
    ['date がファイル名と違う', '20261118-x', raw()],
    ['area が一覧に無い', '20261119-x', raw({ area: 'somewhere' })],
    ['visible が真偽でない', '20261119-x', raw({ visible: 'yes' })],
    ['見える変更なのに中文が無い', '20261119-x', raw({ zh: undefined })],
    ['見える変更なのに日本語が空', '20261119-x', raw({ ja: '' })],
    ['長すぎる', '20261119-x', raw({ zh: '长'.repeat(61) })],
    ['改行が入っている', '20261119-x', raw({ ja: '一行目\n二行目' })],
    ['object でない', '20261119-x', ['a']],
  ])('🔴 %s → 不備として言い、配る一覧には載せない', (_name, id, body) => {
    expect(releaseNoteProblems(id, body).length).toBeGreaterThan(0);
    expect(parseReleaseNote(id, body)).toBeNull();
  });

  it('後台の修正（visible:false）は文が無くてもよい', () => {
    expect(releaseNoteProblems('20261119-internal', { date: '2026-11-19', area: 'other', visible: false })).toEqual([]);
  });
});

describe('配る一覧を組む', () => {
  it('🔴 書き損じの 1 枚は外すだけで、他は配る（配布を止めない）', () => {
    const { notes, skipped } = buildReleaseNotes([
      { id: '20261119-a', raw: raw() },
      { id: '20261119-broken', raw: { date: 'x' } },
    ], NOW);
    expect(notes.map(n => n.id)).toEqual(['20261119-a']);
    expect(skipped).toEqual(['20261119-broken']);
  });

  it('45 日より前は載せない・新しい順に並ぶ', () => {
    const { notes } = buildReleaseNotes([
      { id: '20261001-old', raw: raw({ date: '2026-10-01' }) },
      { id: '20261005-edge', raw: raw({ date: '2026-10-05' }) },
      { id: '20261119-b', raw: raw() },
      { id: '20261119-a', raw: raw() },
    ], NOW);
    expect(notes.map(n => n.id)).toEqual(['20261119-b', '20261119-a', '20261005-edge']);
  });

  it('JST の今日（UTC では前日の時刻でも）', () => {
    expect(jstToday(Date.parse('2026-11-18T16:00:00Z'))).toBe('2026-11-19');
  });
});

describe('取ってきた一覧を読む', () => {
  it('形が合えば読む・壊れた行は飛ばす', () => {
    const got = parseReleaseNotesFile({ notes: [{ id: '20261119-a', ...raw() }, { id: 5 }, { id: '20261119-bad', date: 'x' }] });
    expect(got?.map(n => n.id)).toEqual(['20261119-a']);
  });

  it.each([[null], ['<!doctype html>'], [{ notes: 'x' }], [[]]])('🔴 %j は null（この機能より前の配布・index.html が返った）', (v) => {
    expect(parseReleaseNotesFile(v)).toBeNull();
  });
});

describe('何が新しいか（id の差）', () => {
  const latest = [note('20261119-c'), note('20261119-b', { visible: false, ja: '', zh: '' }), note('20261117-a')];

  it('🔴 この画面が持っていない id だけが今回の更新（何日置きっぱなしでも間の便が全部出る）', () => {
    expect(notesNewSince(latest, ['20261117-a']).map(n => n.id)).toEqual(['20261119-c', '20261119-b']);
    expect(notesNewSince(latest, [])).toHaveLength(3);
    expect(notesNewSince(latest, latest.map(n => n.id))).toEqual([]);
  });

  it('見える変更と後台の修正の件数に分ける（后台修正合成一句）', () => {
    const { shown, hiddenCount } = splitNotes(latest);
    expect(shown.map(n => n.id)).toEqual(['20261119-c', '20261117-a']);
    expect(hiddenCount).toBe(1);
  });
});

describe('読み込み直した後の「更新済み」', () => {
  it('🔴 この端末で初めて（記録なし）は何も知らせない', () => {
    expect(unseenNoteIds(['20261119-a'], null)).toEqual([]);
  });
  it('見せ終わっていない id だけ', () => {
    expect(unseenNoteIds(['20261119-b', '20261119-a'], ['20261119-a'])).toEqual(['20261119-b']);
    expect(unseenNoteIds(['20261119-a'], ['20261119-a', '20261001-gone'])).toEqual([]);
  });
  it('保存値: 無い・壊れている・形が違うは null', () => {
    expect(parseAckIds(null)).toBeNull();
    expect(parseAckIds('{')).toBeNull();
    expect(parseAckIds('{"a":1}')).toBeNull();
    expect(parseAckIds('[1]')).toBeNull();
    expect(parseAckIds('["x"]')).toEqual(['x']);
    expect(parseAckIds('[]')).toEqual([]);
  });
});

describe('菜单栏の会社ロゴの席の顔', () => {
  const base = { newer: false, updatedCount: 0, updatedSeen: false, updatedPopOpen: false };
  it('何も無ければロゴのまま', () => {
    expect(navNoticeMode(base)).toBe('idle');
  });
  it('🔴 新しい版が在れば何より先（「更新済み」が残っていても）', () => {
    expect(navNoticeMode({ ...base, newer: true, updatedCount: 2 })).toBe('newer');
  });
  it('🔴 「更新済み」はまだ開いていない間と、開いた小窓が出ている間だけ・閉じたらロゴへ戻る', () => {
    expect(navNoticeMode({ ...base, updatedCount: 2 })).toBe('updated');
    expect(navNoticeMode({ ...base, updatedCount: 2, updatedSeen: true, updatedPopOpen: true })).toBe('updated');
    expect(navNoticeMode({ ...base, updatedCount: 2, updatedSeen: true })).toBe('idle');
  });
});

describe('回看（近 30 日・日付ごと）', () => {
  const latest = [note('20261119-b'), note('20261119-a'), note('20261117-x', { visible: false }), note('20261117-c'), note('20261015-old'), note('20261119-notyet')];
  const running = ['20261119-b', '20261119-a', '20261117-x', '20261117-c', '20261015-old'];

  it('見える変更だけ・新しい日が上・同じ日はまとめる', () => {
    expect(historyByDate(latest, running, NOW)).toEqual([
      { date: '2026-11-19', notes: [latest[0], latest[1]] },
      { date: '2026-11-17', notes: [latest[3]] },
    ]);
  });

  it('🔴 この画面がまだ持っていない更新は回看に出さない（読み込み直す前に「入った」と言わない）', () => {
    const ids = historyByDate(latest, running, NOW).flatMap(g => g.notes.map(n => n.id));
    expect(ids).not.toContain('20261119-notyet');
  });

  it('30 日より前は出さない', () => {
    const ids = historyByDate(latest, running, NOW).flatMap(g => g.notes.map(n => n.id));
    expect(ids).not.toContain('20261015-old');
  });
});

describe('表示の小物', () => {
  const n = note('20261119-a', { ja: '日本語', zh: '中文', en: 'English' });
  it('画面の言語の句・英語が無ければ日本語', () => {
    expect(noteText(n, 'zh-CN')).toBe('中文');
    expect(noteText(n, 'ja-JP')).toBe('日本語');
    expect(noteText(n, 'en-US')).toBe('English');
    expect(noteText({ ...n, en: undefined }, 'en-US')).toBe('日本語');
  });
  it('月日・焼いた時刻', () => {
    expect(monthDayOf('2026-11-09')).toEqual({ m: 11, d: 9 });
    expect(monthDayOf('x')).toBeNull();
    expect(buildStampOf('b2026-11-19.1540.g12ab-34c')).toEqual({ m: 11, d: 19, hh: '15', mm: '40' });
    expect(buildStampOf('dev')).toBeNull();
    expect(buildStampOf(undefined)).toBeNull();
  });
});
