import { describe, expect, it } from 'vitest';
import {
  orderStatusAlert,
  mergeTerminalOverviews,
  codeKindLabelKey, codeRemaining, connectedDispatchCandidate, liveCodes, newlyRegisteredTerminals, noConnectedOcrTerminal,
  fieldAwaitingTerminal, fieldBannerState, isYesterday, ocrBannerState, ocrSlotState, sortTerminals, terminalStatusKind, terminalWhen,
} from './counterTerminals';
import type { FieldTerminalStatus, OcrTerminalStatus } from '../api/counterTerminals';

describe('terminalStatusKind — 登録済み端末の状態の札（草稿 v2）', () => {
  it('使える端末は接続中／待機', () => {
    expect(terminalStatusKind({ status: 'ACTIVE', connected: true })).toBe('connected');
    expect(terminalStatusKind({ status: 'ACTIVE', connected: false })).toBe('waiting');
  });
  it('🔴 作廃済みは接続していても「作廃済み」（もう入れない）', () => {
    expect(terminalStatusKind({ status: 'REVOKED', connected: true })).toBe('revoked');
    expect(terminalStatusKind({ status: 'REVOKED', connected: false })).toBe('revoked');
  });
});

describe('sortTerminals — 使える端末（名前順）→ 作廃済み（新しい順）', () => {
  it('並び', () => {
    const rows = [
      { id: '1', status: 'REVOKED', name: 'A', revokedAt: '2026-10-18T10:00:00' },
      { id: '2', status: 'ACTIVE', name: 'OCR iPad（予備）', revokedAt: null },
      { id: '3', status: 'REVOKED', name: 'B', revokedAt: '2026-10-19T09:00:00' },
      { id: '4', status: 'ACTIVE', name: 'OCR iPad（受付）', revokedAt: null },
    ];
    expect(sortTerminals(rows).map((r) => r.id)).toEqual(['4', '2', '3', '1']);
  });
});

describe('codeRemaining / liveCodes — 6 桁の残り時間（10 分有効）', () => {
  const now = Date.parse('2026-10-19T09:00:00');
  it('「m:ss」。切れた・読めないものは null（画面から消す）', () => {
    expect(codeRemaining('2026-10-19T09:09:12', now)).toBe('9:12');
    expect(codeRemaining('2026-10-19T09:00:05', now)).toBe('0:05');
    expect(codeRemaining('2026-10-19T09:00:00', now)).toBeNull();
    expect(codeRemaining('2026-10-19T08:59:00', now)).toBeNull();
    expect(codeRemaining(null, now)).toBeNull();
    expect(codeRemaining('garbage', now)).toBeNull();
  });
  it('期限内だけを期限の近い順に', () => {
    const codes = [
      { id: 'a', expiresAt: '2026-10-19T09:08:00' },
      { id: 'b', expiresAt: '2026-10-19T08:58:00' },
      { id: 'c', expiresAt: '2026-10-19T09:02:00' },
    ];
    expect(liveCodes(codes, now).map((c) => c.id)).toEqual(['c', 'a']);
  });
});

describe('newlyRegisteredTerminals — 「新しい端末が登録されました」の知らせ', () => {
  const rows = [{ id: 'a', status: 'ACTIVE' }, { id: 'b', status: 'ACTIVE' }, { id: 'c', status: 'REVOKED' }];
  it('🔴 初めての読み込みでは何も知らせない（開いた瞬間に全部を「新しい」と言わない）', () => {
    expect(newlyRegisteredTerminals(null, rows)).toEqual([]);
  });
  it('前に無かった使える端末だけ', () => {
    expect(newlyRegisteredTerminals(new Set(['a']), rows).map((r) => r.id)).toEqual(['b']);
    expect(newlyRegisteredTerminals(new Set(['a', 'b']), rows)).toEqual([]);
  });
});

describe('terminalWhen / codeKindLabelKey', () => {
  const now = new Date(2026, 9, 19, 12, 0);
  it('今日なら時刻だけ、別の日は M/D、読めなければ null（「いつ」を捏造しない）', () => {
    expect(terminalWhen('2026-10-19T08:31:12', now)).toEqual({ today: true, clock: '08:31' });
    expect(terminalWhen('2026-10-02T17:05:00', now)).toEqual({ today: false, date: '10/2', clock: '17:05' });
    expect(terminalWhen(null, now)).toBeNull();
    expect(terminalWhen('x', now)).toBeNull();
  });
  it('種類の札', () => {
    expect(codeKindLabelKey('TODAY')).toBe('counterTerminals.codeKind.TODAY');
    expect(codeKindLabelKey('REKEY')).toBe('counterTerminals.codeKind.REKEY');
    expect(codeKindLabelKey('REGISTER')).toBe('counterTerminals.codeKind.REGISTER');
  });
});

describe('mergeTerminalOverviews（OCR と外場を 1 枚に）', () => {
  const ov = (purpose: string, name: string, requireRegistered = false) => ({
    purpose, requireRegistered,
    terminals: [{ id: `${purpose}-1`, purpose, name, status: 'ACTIVE', connected: false }],
    todayOnly: [{ id: `${purpose}-t`, name: `臨時${name}`, connected: true }],
    openCodes: [{ id: `${purpose}-c`, purpose, kind: 'TODAY' as const, expiresAt: '2099-01-01T00:00:00Z' }],
  });
  it('🔴 行ごとに用途を持つ（今日だけの端末にも付ける —— 切るときに用途が要る）', () => {
    const m = mergeTerminalOverviews([ov('OCR', '受付'), ov('FIELD', '外場1')], null);
    expect(m.terminals.map((r) => [r.name, r.purpose])).toEqual([['受付', 'OCR'], ['外場1', 'FIELD']]);
    expect(m.todayOnly.map((d) => [d.name, d.purpose])).toEqual([['臨時受付', 'OCR'], ['臨時外場1', 'FIELD']]);
    expect(m.openCodes.map((c) => c.purpose)).toEqual(['OCR', 'FIELD']);
  });
  it('「未登録の端末を通さない」は 1 つ（読めた方の値）', () => {
    expect(mergeTerminalOverviews([ov('OCR', 'a', true), ov('FIELD', 'b', true)], null).requireRegistered).toBe(true);
    expect(mergeTerminalOverviews([null, ov('FIELD', 'b', true)], null).requireRegistered).toBe(true);
  });
  it('🔴 片方が読めなかったら、その用途は前の値を残す（端末が消えたように見せない）', () => {
    const prev = mergeTerminalOverviews([ov('OCR', '受付'), ov('FIELD', '外場1', true)], null);
    const m = mergeTerminalOverviews([ov('OCR', '受付2'), null], prev);
    expect(m.terminals.map((r) => r.name)).toEqual(['受付2', '外場1']);
    expect(m.todayOnly).toHaveLength(2);
    expect(m.requireRegistered).toBe(false);
    expect(mergeTerminalOverviews([null, null], prev)).toEqual(prev);
    expect(mergeTerminalOverviews([null, null], null).terminals).toEqual([]);
  });
});

describe('ocrBannerState — 開単頁の帯（大王 2026-10-20 問答卡・D 窓 草稿 v2 ①〜⑥）', () => {
  const status = (over: Partial<OcrTerminalStatus> = {}): OcrTerminalStatus =>
    ({ live: true, registered: 0, connected: [], offline: [], code: { code: '482915', kind: 'REGISTER', expiresAt: '2026-10-20T10:10:00' }, ...over });
  const at = (terminalStatus: OcrTerminalStatus | null, liveOpen: boolean | null = true, testOpen = false) =>
    ocrBannerState({ liveOpen, testOpen, terminalStatus });

  it('① 営業前は青（10-19 のまま）', () => {
    expect(at(null, false)).toBe('pre');
    expect(at(status(), false)).toBe('pre');
  });
  it('🔴 ② 営業中・登録 0 台・つながり 0 → 黄（none）。③ 登録はあるがつながっていない → 黄（off）', () => {
    expect(at(status())).toBe('none');
    expect(at(status({ registered: 2, offline: [{ name: '受付1' }, { name: '受付2' }] }))).toBe('off');
  });
  it('⑥ 1 台でもつながっていれば出さない（今日だけの端末でも）', () => {
    expect(at(status({ registered: 1, connected: [{ name: '受付1', registeredTerminalId: 't1' }] }))).toBeNull();
    expect(at(status({ registered: 0, connected: [{ name: '臨時', todayId: 'd1' }] }))).toBeNull();
  });
  it('🔴 テスト開始中・判らない間（回が読めない・状況が読めない・後端はまだ閉じていると言う）は出さない', () => {
    expect(at(status(), true, true)).toBeNull();
    expect(at(status(), null)).toBeNull();
    expect(at(null)).toBeNull();
    expect(at(status({ live: false }))).toBeNull();
  });
  it('noConnectedOcrTerminal は黄色が出ている時だけ真（営業前の青では偽 —— 「OCR へ渡す」は今までどおり「今日の受付」へ）', () => {
    expect(noConnectedOcrTerminal({ liveOpen: true, testOpen: false, terminalStatus: status() })).toBe(true);
    expect(noConnectedOcrTerminal({ liveOpen: true, testOpen: false, terminalStatus: status({ registered: 1 }) })).toBe(true);
    expect(noConnectedOcrTerminal({ liveOpen: false, testOpen: false, terminalStatus: status() })).toBe(false);
    expect(noConnectedOcrTerminal({ liveOpen: true, testOpen: true, terminalStatus: status() })).toBe(false);
  });
});

describe('ocrSlotState — 標籤行の OCR の格（大王 2026-11-03 問答卡 A・格は常に在る）', () => {
  const status = (over: Partial<OcrTerminalStatus> = {}): OcrTerminalStatus =>
    ({ live: true, registered: 0, connected: [], offline: [], code: null, ...over });
  const one = { registered: 1, connected: [{ name: '受付1', registeredTerminalId: 't1' }] };
  const at = (terminalStatus: OcrTerminalStatus | null, o: { liveOpen?: boolean | null; testOpen?: boolean; justConnected?: string | null } = {}) =>
    ocrSlotState({ liveOpen: o.liveOpen === undefined ? true : o.liveOpen, testOpen: o.testOpen ?? false, terminalStatus, justConnected: o.justConnected ?? null });

  it('黄・青は帯の判断（ocrBannerState）のまま', () => {
    expect(at(null, { liveOpen: false })).toBe('pre');
    expect(at(status())).toBe('none');
    expect(at(status({ registered: 2, offline: [{ name: '受付1' }] }))).toBe('off');
  });
  it('🔴 つながった直後は緑（just）・その後は平常（ok）', () => {
    expect(at(status(one), { justConnected: '受付1' })).toBe('just');
    expect(at(status(one))).toBe('ok');
  });
  it('🔴 テスト中は灰（黄にも緑にもしない）・判らない間は灰（idle）', () => {
    expect(at(status(), { testOpen: true })).toBe('test');
    expect(at(status(one), { testOpen: true, justConnected: '受付1' })).toBe('test');
    expect(at(status(), { liveOpen: null })).toBe('idle');
    expect(at(null)).toBe('idle');
    expect(at(status({ live: false }))).toBe('idle');
  });
});

describe('connectedDispatchCandidate — 案内の枠の間につながった平板の行', () => {
  const rows = [
    { id: 'old', registeredTerminalId: 't1', joinedAt: '2026-10-20T08:00:00' },
    { id: 'new', registeredTerminalId: 't1', joinedAt: '2026-10-20T09:30:00' },
    { id: 'd1', registeredTerminalId: null, joinedAt: '2026-10-20T09:00:00' },
  ];
  it('登録端末は登録簿の id で、同じ端末の行が複数なら新しく入った方', () => {
    expect(connectedDispatchCandidate([{ name: '受付1', registeredTerminalId: 't1' }], rows)?.id).toBe('new');
  });
  it('今日だけは行 id で', () => {
    expect(connectedDispatchCandidate([{ name: '臨時', todayId: 'd1' }], rows)?.id).toBe('d1');
  });
  it('まだ一覧に行が無ければ null（次の問いで替える）', () => {
    expect(connectedDispatchCandidate([{ name: '受付9', registeredTerminalId: 't9' }], rows)).toBeNull();
    expect(connectedDispatchCandidate([], rows)).toBeNull();
  });
});

describe('fieldBannerState — 開単頁の外場の帯（大王 2026-10-20・D 窓 草稿 v1 ①〜④）', () => {
  const fs = (over: Partial<FieldTerminalStatus> = {}): FieldTerminalStatus =>
    ({ enabled: true, live: true, registered: 0, connected: [], offline: [], code: null, dismissed: null, ...over });
  const at = (fieldStatus: FieldTerminalStatus | null, liveOpen: boolean | null = true, testOpen = false) =>
    ({ liveOpen, testOpen, fieldStatus });

  it('営業中・外場が開いている・つながっている 0 台: 登録 0 なら ①、あれば ②', () => {
    expect(fieldBannerState(at(fs()))).toBe('none');
    expect(fieldBannerState(at(fs({ registered: 2 })))).toBe('off');
  });

  it('🔴 出さない: 営業前・判らない・テスト中・開関 off・外場の班が無い・つながっている・「今日は外場を使わない」済み・読めない', () => {
    expect(fieldBannerState(at(fs(), false)), '営業前（OCR の青い帯だけ）').toBeNull();
    expect(fieldBannerState(at(fs(), null))).toBeNull();
    expect(fieldBannerState(at(fs(), true, true))).toBeNull();
    expect(fieldBannerState(at(fs({ enabled: false })))).toBeNull();
    expect(fieldBannerState(at(fs({ live: false })))).toBeNull();
    expect(fieldBannerState(at(fs({ connected: [{ name: '外場 DT3' }] })))).toBeNull();
    expect(fieldBannerState(at(fs({ dismissed: { by: 'admin', at: '2026-10-20T10:00:00' } })))).toBeNull();
    expect(fieldBannerState(at(null))).toBeNull();
  });

  it('待っている（緑の帯の前提）は「今日は外場を使わない」済みでも true・つながったら false', () => {
    expect(fieldAwaitingTerminal(at(fs()))).toBe(true);
    expect(fieldAwaitingTerminal(at(fs({ dismissed: { by: 'a', at: '2026-10-20T10:00:00' } })))).toBe(true);
    expect(fieldAwaitingTerminal(at(fs({ connected: [{ name: '外場 DT3' }] })))).toBe(false);
    expect(fieldAwaitingTerminal(at(fs({ enabled: false })))).toBe(false);
    expect(fieldAwaitingTerminal(at(fs(), true, true))).toBe(false);
    expect(fieldAwaitingTerminal(at(null))).toBe(false);
  });

  it('isYesterday: 画面の時計の前日だけ（月初・年初を跨ぐ）', () => {
    const now = new Date(2026, 9, 20, 10, 0);
    expect(isYesterday('2026-10-19T17:40:00', now)).toBe(true);
    expect(isYesterday('2026-10-20T08:00:00', now)).toBe(false);
    expect(isYesterday('2026-10-18T17:40:00', now)).toBe(false);
    expect(isYesterday(null, now)).toBe(false);
    expect(isYesterday('2026-09-30T23:59:00', new Date(2026, 9, 1, 0, 1))).toBe(true);
    expect(isYesterday('2025-12-31T12:00:00', new Date(2026, 0, 1, 9, 0))).toBe(true);
  });
});

describe('orderStatusAlert — ☰ の角の点（大王 2026-11-07 問答卡）', () => {
  const base = { ocr: 'ok' as const, field: null, fieldShown: true, fieldLinkError: false };
  it('平常・緑の 5 秒・灰は点を出さない', () => {
    for (const ocr of ['ok', 'just', 'idle', 'test'] as const) expect(orderStatusAlert({ ...base, ocr })).toBeNull();
  });
  it('OCR が黄（0 台・未接続）なら黄', () => {
    expect(orderStatusAlert({ ...base, ocr: 'none' })).toBe('warn');
    expect(orderStatusAlert({ ...base, ocr: 'off' })).toBe('warn');
  });
  it('外場が黄なら黄。外場の格が出ない店では外場の黄を数えない', () => {
    expect(orderStatusAlert({ ...base, field: 'off' })).toBe('warn');
    expect(orderStatusAlert({ ...base, field: 'none', fieldShown: false })).toBeNull();
  });
  it('外場の同期切れ（橙）は開関に関係なく黄', () => {
    expect(orderStatusAlert({ ...base, fieldShown: false, fieldLinkError: true })).toBe('warn');
  });
  it('OCR 営業前は青。問題が同時にあれば黄が勝つ', () => {
    expect(orderStatusAlert({ ...base, ocr: 'pre' })).toBe('pre');
    expect(orderStatusAlert({ ...base, ocr: 'pre', fieldLinkError: true })).toBe('warn');
  });
});
