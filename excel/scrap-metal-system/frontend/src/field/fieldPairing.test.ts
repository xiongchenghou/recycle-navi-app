import { describe, expect, it } from 'vitest';
import {
  canConnectPairing, codeAfterJoin, formatPairingCountdown, lockRemainingSec, pairingBanner, pairingKeySize,
  pairingKeypadEnabled, pressPairingKey, settlePairingView, tabsWithLocalEdits, unsentVehicleNos, viewAfterJoin, viewAfterKey,
  ENTRY_POLL_MS, canSubmitEntryName, entryPolls, initialPairingView, isEntryView, normalizeEntryName, viewAfterEntry,
  type PairingView,
} from './fieldPairing';
import type { FieldRow, FieldTab } from './fieldModel';

const input: PairingView = { kind: 'input', notice: null };

describe('鍵盤', () => {
  it('6 桁で止まる・⌫ で 1 桁消す', () => {
    let c = '';
    for (const k of ['4', '8', '2', '6', '1', '7', '9'] as const) c = pressPairingKey(c, k);
    expect(c).toBe('482617');
    expect(pressPairingKey(c, 'back')).toBe('48261');
    expect(pressPairingKey('', 'back')).toBe('');
  });
  it('「接続」は 6 桁・つながっている・待たされていないときだけ', () => {
    expect(canConnectPairing(input, '48261', true)).toBe(false);
    expect(canConnectPairing(input, '482617', true)).toBe(true);
    expect(canConnectPairing(input, '482617', false)).toBe(false);
    expect(canConnectPairing({ kind: 'busy' }, '482617', true)).toBe(false);
    expect(canConnectPairing({ kind: 'unknown' }, '482617', true)).toBe(false);
    expect(canConnectPairing({ kind: 'locked', retryAtMs: 10_000 }, '482617', true)).toBe(false);
  });
  it('秒数の無い待ちは鍵盤を止めない（出口を残す）', () => {
    expect(pairingKeypadEnabled({ kind: 'locked', retryAtMs: null })).toBe(true);
    expect(canConnectPairing({ kind: 'locked', retryAtMs: null }, '482617', true)).toBe(true);
    expect(pairingKeypadEnabled({ kind: 'locked', retryAtMs: 1 })).toBe(false);
  });
});

describe('返事 → 画面', () => {
  it('違った・班が終わった・待ち・不明・つながった', () => {
    expect(viewAfterJoin({ kind: 'joined' }, 0)).toBe('joined');
    expect(viewAfterJoin({ kind: 'bad' }, 0)).toEqual({ kind: 'input', notice: 'bad' });
    expect(viewAfterJoin({ kind: 'ended' }, 0)).toEqual({ kind: 'input', notice: 'ended' });
    expect(viewAfterJoin({ kind: 'unknown' }, 0)).toEqual({ kind: 'unknown' });
    expect(viewAfterJoin({ kind: 'locked', retryAfterSec: 292 }, 1000)).toEqual({ kind: 'locked', retryAtMs: 293_000 });
  });
  it('秒数が来ない・0・数でないときは時間を作らない', () => {
    for (const s of [null, 0, -3, Number.NaN]) {
      expect(viewAfterJoin({ kind: 'locked', retryAfterSec: s }, 1000)).toEqual({ kind: 'locked', retryAtMs: null });
    }
  });
  it('格子は結果不明のときだけ送った数字を残す', () => {
    expect(codeAfterJoin({ kind: 'unknown' }, '482617')).toBe('482617');
    expect(codeAfterJoin({ kind: 'bad' }, '482617')).toBe('');
    expect(codeAfterJoin({ kind: 'locked', retryAfterSec: 5 }, '482617')).toBe('');
  });
});

describe('待ちの数え', () => {
  const v: PairingView = { kind: 'locked', retryAtMs: 300_000 };
  it('残り秒と m:ss', () => {
    expect(lockRemainingSec(v, 8_000)).toBe(292);
    expect(formatPairingCountdown(292)).toBe('4:52');
    expect(formatPairingCountdown(5)).toBe('0:05');
    expect(lockRemainingSec({ kind: 'locked', retryAtMs: null }, 0)).toBeNull();
  });
  it('0 になったら ① へ戻る・秒数の無い待ちは勝手に戻さない', () => {
    expect(settlePairingView(v, 299_999)).toBe(v);
    expect(settlePairingView(v, 300_000)).toEqual({ kind: 'input', notice: null });
    const n: PairingView = { kind: 'locked', retryAtMs: null };
    expect(settlePairingView(n, 9e12)).toBe(n);
  });
});

describe('帯は 1 本', () => {
  it('強い順', () => {
    expect(pairingBanner({ kind: 'busy' }, false)).toBe('busy');
    expect(pairingBanner({ kind: 'unknown' }, false)).toBe('unknown');
    expect(pairingBanner({ kind: 'locked', retryAtMs: null }, false)).toBe('locked');
    expect(pairingBanner({ kind: 'input', notice: 'bad' }, false)).toBe('offline');
    expect(pairingBanner({ kind: 'input', notice: 'bad' }, true)).toBe('bad');
    expect(pairingBanner({ kind: 'input', notice: 'ended' }, true)).toBe('ended');
    expect(pairingBanner(input, true)).toBeNull();
  });
  it('打ったら ③⑤ の帯を下ろす', () => {
    expect(viewAfterKey({ kind: 'input', notice: 'bad' })).toEqual(input);
    const u: PairingView = { kind: 'unknown' };
    expect(viewAfterKey(u)).toBe(u);
  });
});

describe('外す前の「まだ送っていない車番」', () => {
  const t = (vehicleNo: string, status: FieldTab['status'], dirtySinceSend = false) => ({ vehicleNo, status, dirtySinceSend }) as FieldTab;
  it('入力中・戻り・送った後に直した台だけ', () => {
    expect(unsentVehicleNos([t('1234', 'input'), t('56', 'back'), t('812', 'sent'), t('9', 'sent', true), t('7', 'new'), t('3', 'lock')]))
      .toEqual(['1234', '56', '9']);
    expect(unsentVehicleNos([])).toEqual([]);
  });
  it('送信済みでも手元にしか無い変更があれば数える', () => {
    expect(unsentVehicleNos([t('812', 'sent'), t('9', 'sent')].map((x, i) => ({ ...x, key: `k${i}` })), new Set(['k0']))).toEqual(['812']);
  });
  it('手元の変更：中身のある新しい行・打ちかけの既存行だけ（空の行は数えない）', () => {
    const row = (key: string, productId: string | null, gross: string) => ({ key, productId, gross }) as FieldRow;
    const tabs = [
      { key: 'a', rows: [] }, { key: 'b', rows: [] }, { key: 'c', rows: [row('c1', 'p', '10')] }, { key: 'd', rows: [] }, { key: 'e', rows: [] },
    ] as unknown as FieldTab[];
    const local = { a: [row('n1', 'p', '')], b: [row('n2', null, '')], d: [row('n3', null, '12')] };
    expect([...tabsWithLocalEdits(tabs, local, ['c1'])].sort()).toEqual(['a', 'c', 'd']);
    expect(tabsWithLocalEdits(tabs, {}, []).size).toBe(0);
  });
});

describe('鍵盤の寸法（草稿の式）', () => {
  it('DT3 の 5 段', () => {
    expect(pairingKeySize(1569, 821)).toMatchObject({ keyH: 140, keyW: 182, tight: false, portrait: false });
    expect(pairingKeySize(1333, 680)).toMatchObject({ keyH: 126, tight: false });
    expect(pairingKeySize(1143, 566)).toMatchObject({ keyH: 102, tight: true });
    expect(pairingKeySize(1000, 480)).toMatchObject({ keyH: 81, keyW: 105, tight: true });
    expect(pairingKeySize(941, 1449)).toMatchObject({ keyH: 150, portrait: true });
  });
});

describe('固定端末の入場 → 画面（viewAfterEntry・草稿 v2）', () => {
  const now = 1_000;
  it('鍵で入れた → 開単へ。登録した直後は「登録しました」を挟む', () => {
    expect(viewAfterEntry({ kind: 'joined', registered: null }, { via: 'key' }, now)).toBe('joined');
    expect(viewAfterEntry({ kind: 'joined', registered: '外場1' }, { via: 'enroll', code: '123456', choice: 'REGISTER', name: '外場1' }, now))
      .toEqual({ kind: 'registered', name: '外場1', then: 'joined' });
    expect(viewAfterEntry({ kind: 'waiting', name: '外場1', registered: '外場1' }, { via: 'enroll', code: '123456', choice: 'REGISTER', name: '外場1' }, now))
      .toEqual({ kind: 'registered', name: '外場1', then: { waitingName: '外場1' } });
  });
  it('🔴 今日だけの待ちは「今日だけ」をもう一度送って聞き直す（コードはまだ使っていない）・鍵の待ちは鍵で', () => {
    expect(viewAfterEntry({ kind: 'waiting', name: null, registered: null }, { via: 'enroll', code: '123456', choice: 'TODAY', name: '臨時：外場' }, now))
      .toEqual({ kind: 'waiting', name: '臨時：外場', retry: { kind: 'today', code: '123456', name: '臨時：外場' } });
    expect(viewAfterEntry({ kind: 'waiting', name: '外場1', registered: null }, { via: 'key' }, now))
      .toEqual({ kind: 'waiting', name: '外場1', retry: { kind: 'key' } });
  });
  it('登録用のコードは B、今日だけのコードは B を飛ばして名前へ（登録は押しても断られる）', () => {
    expect(viewAfterEntry({ kind: 'choose', codeKind: 'REGISTER' }, { via: 'code', code: '123456' }, now)).toEqual({ kind: 'choose', code: '123456' });
    expect(viewAfterEntry({ kind: 'choose', codeKind: 'TODAY' }, { via: 'code', code: '123456' }, now))
      .toEqual({ kind: 'name', code: '123456', choice: 'TODAY', notice: null });
  });
  it('名前の失敗は同じ選択のまま名前に戻る・今日だけのコードで登録しようとしたら今日だけへ', () => {
    const req = { via: 'enroll', code: '123456', choice: 'REGISTER', name: 'x' } as const;
    expect(viewAfterEntry({ kind: 'nameTaken' }, req, now)).toEqual({ kind: 'name', code: '123456', choice: 'REGISTER', notice: 'taken' });
    expect(viewAfterEntry({ kind: 'nameInvalid' }, req, now)).toEqual({ kind: 'name', code: '123456', choice: 'REGISTER', notice: 'invalid' });
    expect(viewAfterEntry({ kind: 'todayOnlyCode' }, req, now)).toEqual({ kind: 'name', code: '123456', choice: 'TODAY', notice: 'todayOnly' });
  });
  it('未登録・網・違う・待ち・結果不明', () => {
    expect(viewAfterEntry({ kind: 'notRegistered' }, { via: 'key' }, now)).toEqual({ kind: 'unregistered' });
    expect(viewAfterEntry({ kind: 'retry' }, { via: 'key' }, now)).toEqual({ kind: 'entering', retrying: true });
    expect(viewAfterEntry({ kind: 'bad' }, { via: 'code', code: '1' }, now)).toEqual({ kind: 'input', notice: 'bad' });
    expect(viewAfterEntry({ kind: 'locked', retryAfterSec: 30 }, { via: 'code', code: '1' }, now)).toEqual({ kind: 'locked', retryAtMs: 31_000 });
    expect(viewAfterEntry({ kind: 'unknown' }, { via: 'code', code: '1' }, now)).toEqual({ kind: 'unknown' });
  });
  it('名前は後端と同じに整える（前後の空白・続く空白）・空と 33 字は送れない', () => {
    expect(normalizeEntryName('  外場　 DT3  ')).toBe('外場 DT3');
    expect(canSubmitEntryName('   ')).toBe(false);
    expect(canSubmitEntryName('外'.repeat(32))).toBe(true);
    expect(canSubmitEntryName('外'.repeat(33))).toBe(false);
  });
  it('入場の画面は 6 桁の鍵盤を出さない・聞き直すのは待ちと網で落ちた鍵だけ', () => {
    expect(isEntryView({ kind: 'input', notice: null })).toBe(false);
    expect(isEntryView({ kind: 'name', code: '1', choice: 'TODAY', notice: null })).toBe(true);
    expect(entryPolls({ kind: 'waiting', name: null, retry: { kind: 'key' } })).toBe(true);
    expect(entryPolls({ kind: 'entering', retrying: true })).toBe(true);
    expect(entryPolls({ kind: 'entering', retrying: false })).toBe(false);
    expect(entryPolls({ kind: 'unregistered' })).toBe(false);
    expect(initialPairingView(true, 'ended')).toEqual({ kind: 'entering', retrying: false });
    expect(initialPairingView(false, 'ended')).toEqual({ kind: 'input', notice: 'ended' });
  });
});

describe('変異検査で見つかった抜け（11-18）', () => {
  it('残り秒は切り上げ・過ぎたら 0（負にしない）・負の秒は 0:00', () => {
    expect(lockRemainingSec({ kind: 'locked', retryAtMs: 1_500 }, 0)).toBe(2);
    expect(lockRemainingSec({ kind: 'locked', retryAtMs: 1_000 }, 5_000)).toBe(0);
    expect(formatPairingCountdown(-5)).toBe('0:00');
  });
  it('待ちの秒は切り上げて時刻にする・無限の秒は時刻を作らない', () => {
    expect(viewAfterJoin({ kind: 'locked', retryAfterSec: 1.2 }, 0)).toEqual({ kind: 'locked', retryAtMs: 2_000 });
    expect(viewAfterJoin({ kind: 'locked', retryAfterSec: Infinity }, 0)).toEqual({ kind: 'locked', retryAtMs: null });
  });
  it('高さ 600 ちょうどは低い画面', () => {
    expect(pairingKeySize(1000, 600).tight).toBe(true);
  });
  it('名前が断られても、選んだ「今日だけ」のまま名前の画面へ戻る', () => {
    const req = { via: 'enroll' as const, code: '123456', choice: 'TODAY' as const, name: 'x' };
    expect(viewAfterEntry({ kind: 'nameTaken' }, req, 0)).toEqual({ kind: 'name', code: '123456', choice: 'TODAY', notice: 'taken' });
    expect(viewAfterEntry({ kind: 'nameInvalid' }, req, 0)).toEqual({ kind: 'name', code: '123456', choice: 'TODAY', notice: 'invalid' });
  });
  it('鍵で入った返事の画面にはコードを持たせない', () => {
    expect(viewAfterEntry({ kind: 'choose', codeKind: 'REGISTER' }, { via: 'key' }, 0)).toEqual({ kind: 'choose', code: '' });
  });
  it('未登録の画面は 6 桁の鍵盤を出さない・聞き直しは 10 秒ごと', () => {
    expect(isEntryView({ kind: 'unregistered' })).toBe(true);
    expect(ENTRY_POLL_MS).toBe(10_000);
  });
});
