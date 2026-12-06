import { describe, it, expect } from 'vitest';
import { applyTranscribedToChanges, buildCounterChanges, changesAfterAutofillHeld, counterAutoTranscribeApplies, counterChangesFor, readCounterDeclaredForChanges } from './counterChanges';

const personal = (d: Record<string, unknown>) => JSON.stringify({ declared: { party: 'PERSONAL', ...d } });
const corporate = (c: Record<string, unknown>) => JSON.stringify({ declared: { party: 'CORPORATE', company: c } });

describe('buildCounterChanges（BOARD #43: 今回の受付の食い違いを 1 枚に）', () => {
  it('3 項目とも違えば 3 行、前後と行方が付く（個人の住所はマスタへ行かない）', () => {
    const rows = buildCounterChanges({
      submittedJson: personal({ name: '架空 太郎', phone: '090-1234-5678', address: '神奈川県架空市4-5-6' }),
      master: { name: '架空 太朗', phone: '045-000-1111', address: '神奈川県架空市1-2-3' },
      fill: { filled: [], kept: ['phone'] },
    });
    expect(rows).toEqual([
      { field: 'phone', before: '045-000-1111', after: '090-1234-5678', outcome: 'kept' },
      { field: 'name', before: '架空 太朗', after: '架空 太郎', outcome: 'kept' },
      { field: 'address', before: '神奈川県架空市1-2-3', after: '神奈川県架空市4-5-6', outcome: 'slipOnly' },
    ]);
  });

  it('空欄の電話を埋めた便は「未登録 → 新しい番号・登録した」', () => {
    const rows = buildCounterChanges({
      submittedJson: personal({ phone: '090-1234-5678' }),
      master: { phone: '' },
      fill: { filled: ['phone'], kept: [] },
    });
    expect(rows).toEqual([{ field: 'phone', before: '', after: '090-1234-5678', outcome: 'filled' }]);
  });

  it('書き戻す前は pending', () => {
    const rows = buildCounterChanges({
      submittedJson: personal({ phone: '090-1234-5678' }),
      master: { phone: '045-000-1111' },
    });
    expect(rows[0].outcome).toBe('pending');
  });

  it('同じ値（ハイフン・空白・全角の違いだけ）は載せない', () => {
    expect(buildCounterChanges({
      submittedJson: personal({ name: '架空　太郎', phone: '０９０１２３４５６７８' }),
      master: { name: '架空 太郎', phone: '090-1234-5678' },
    })).toEqual([]);
  });

  it('申告が空の項目は載せない（「→ 空」を毎回鳴らさない）', () => {
    expect(buildCounterChanges({
      submittedJson: personal({ name: '', phone: '' }),
      master: { name: '架空 太郎', phone: '090-1234-5678', address: 'どこか' },
    })).toEqual([]);
  });

  it('マスタの値を知らない項目（undefined）は比べない —— 推測で「変わった」と言わない', () => {
    expect(buildCounterChanges({
      submittedJson: personal({ phone: '090-1234-5678' }),
      master: {},
    })).toEqual([]);
  });

  it('氏名が片方を含むだけでも載せる（別人の弾窓は黙るが、前後を見せるのはこちらの仕事）', () => {
    const rows = buildCounterChanges({
      submittedJson: personal({ name: '佐藤 健一' }),
      master: { name: '佐藤' },
    });
    expect(rows).toEqual([{ field: 'name', before: '佐藤', after: '佐藤 健一', outcome: 'kept' }]);
  });

  it('法人は会社の名前・電話・所在地で比べ、所在地は書き戻しの結果に従う', () => {
    const rows = buildCounterChanges({
      submittedJson: corporate({ name: '架空商事', phone: '03-0000-0000', address: '東京都架空区1' }),
      master: { name: '架空商事', phone: '03-0000-0000', address: '' },
      fill: { filled: ['address'], kept: [] },
    });
    expect(rows).toEqual([{ field: 'address', before: '', after: '東京都架空区1', outcome: 'filled' }]);
  });

  it('壊れた JSON・申告なしは空（受付が続かないことはない）', () => {
    expect(buildCounterChanges({ submittedJson: '{', master: { phone: '1' } })).toEqual([]);
    expect(buildCounterChanges({ submittedJson: null, master: { phone: '1' } })).toEqual([]);
    expect(readCounterDeclaredForChanges('[]')).toEqual({ corporate: false, name: '', phone: '', address: '' });
  });
});

describe('counterChangesFor（顧客を選び直したら別の客の前後を出さない）', () => {
  const state = { customerId: 7, rows: [{ field: 'phone' as const, before: '', after: '1', outcome: 'filled' as const }] };
  it('同じ顧客なら出す', () => expect(counterChangesFor(state, 7)).toHaveLength(1));
  it('別の顧客・顧客なし・カードなしは空', () => {
    expect(counterChangesFor(state, 8)).toEqual([]);
    expect(counterChangesFor(state, null)).toEqual([]);
    expect(counterChangesFor(null, 7)).toEqual([]);
  });
});

/* 証件優先・自動転記（大王 2026-09-27 00:4x・裁定表 #352） */
describe('buildCounterChanges —— 証明書で確かめたお客様は「保存で証明書の内容に更新」', () => {
  it('autoFromId なら氏名・個人の住所は fromIdOnSave、電話はこれまでどおり', () => {
    const rows = buildCounterChanges({
      submittedJson: personal({ name: '架空 太郎', phone: '090-1234-5678', address: '神奈川県架空市4-5-6' }),
      master: { name: '架空 太朗', phone: '045-000-1111', address: '神奈川県架空市1-2-3' },
      fill: { filled: [], kept: ['phone'] },
      autoFromId: true,
    });
    expect(rows.map((r) => [r.field, r.outcome])).toEqual([
      ['phone', 'kept'], ['name', 'fromIdOnSave'], ['address', 'fromIdOnSave'],
    ]);
  });

  it('法人は autoFromId でも自動にしない（会社名・所在地は証明書の外）', () => {
    const rows = buildCounterChanges({
      submittedJson: corporate({ name: '架空商事', address: '東京都架空区1' }),
      master: { name: '架空商事（旧）', address: '' },
      fill: { filled: ['address'], kept: [] },
      autoFromId: true,
    });
    expect(rows.map((r) => [r.field, r.outcome])).toEqual([['name', 'kept'], ['address', 'filled']]);
  });
});

describe('counterAutoTranscribeApplies —— 証明書の人が伝票の顧客そのものか', () => {
  it('ONE で同じ人なら真（統合後の受付の customerId でも同じ人）', () => {
    expect(counterAutoTranscribeApplies({ outcome: 'ONE', customerId: 7 }, 7, 7)).toBe(true);
    expect(counterAutoTranscribeApplies({ outcome: 'ONE', customerId: 5 }, 7, 7)).toBe(true);
  });
  it('別人・ONE 以外・顧客なしは偽', () => {
    expect(counterAutoTranscribeApplies({ outcome: 'ONE', customerId: 7 }, 7, 8)).toBe(false);
    expect(counterAutoTranscribeApplies({ outcome: 'AMBIGUOUS', customerId: 7 }, 7, 7)).toBe(false);
    expect(counterAutoTranscribeApplies({ outcome: 'ONE', customerId: 7 }, 7, null)).toBe(false);
    expect(counterAutoTranscribeApplies(null, 7, 7)).toBe(false);
  });
});

describe('applyTranscribedToChanges —— 保存で揃えた結果をカードへ', () => {
  const before = [
    { field: 'phone' as const, before: '045', after: '090', outcome: 'kept' as const },
    { field: 'name' as const, before: '架空 太朗', after: '架空 太郎', outcome: 'fromIdOnSave' as const },
    { field: 'address' as const, before: 'A', after: 'A ', outcome: 'fromIdOnSave' as const },
  ];
  it('揃えた項目は fromId、揃わなかった「保存で更新」は外し、生年月日は新しく行が生える', () => {
    const rows = applyTranscribedToChanges(before, [
      { field: 'name', before: '架空 太朗', after: '架空 太郎' },
      { field: 'birthDate', before: '1980-01-02', after: '1980-01-01' },
    ]);
    expect(rows.map((r) => [r.field, r.outcome])).toEqual([
      ['phone', 'kept'], ['name', 'fromId'], ['birthDate', 'fromId'],
    ]);
  });
  it('カードが無かった便でも結果だけで行を作る', () => {
    expect(applyTranscribedToChanges([], [{ field: 'address', before: '', after: 'B' }]))
      .toEqual([{ field: 'address', before: '', after: 'B', outcome: 'fromId' }]);
  });
});

describe('counterAutoTranscribeApplies（手選びは写さない・09-27 裁定・④）', () => {
  it('🔴 手選びの印が付いた結果では、同じ人でも写した扱いにしない（後端と同じ）', () => {
    expect(counterAutoTranscribeApplies({ outcome: 'ONE', customerId: 7, pickedCustomerId: 7 }, 7, 7)).toBe(false);
    expect(counterAutoTranscribeApplies({ outcome: 'ONE', customerId: 7 }, 7, 7)).toBe(true);
  });
});

describe('changesAfterAutofillHeld（護欄で止めた便・裁定 190〔仮番〕）', () => {
  const onSave = { field: 'name', before: '田中 花子', after: '佐藤 花子', outcome: 'fromIdOnSave' } as const;
  const filled = { field: 'phone', before: '', after: '090-0000-0000', outcome: 'filled' } as const;

  it('🔴「保存で証明書の内容に更新」の行だけ外す（自動では直していないので本当ではない）。ほかの行は残す', () => {
    const next = changesAfterAutofillHeld({ sessionId: 's', customerId: 1, rows: [onSave, filled] });
    expect(next).toEqual({ sessionId: 's', customerId: 1, rows: [filled] });
  });

  it('残りが無ければカードごと閉じる（空のカードを出さない）・カードが無ければ何もしない', () => {
    expect(changesAfterAutofillHeld({ sessionId: 's', customerId: 1, rows: [onSave] })).toBeNull();
    expect(changesAfterAutofillHeld(null)).toBeNull();
  });
});
