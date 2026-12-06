import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { parseLedger, renderLedger, mergeFindings, LEDGER_PREAMBLE } from './ledger.mjs';

const ctx = { day: '2026-10-23', appVersion: 'v9' };
const f = (over = {}) => ({
  key: '電話|顧客欄', title: '電話欄を何度も直す', where: '顧客欄', category: '電話',
  evidenceSlipIds: [101, 102], ...over,
});
const row = (over = {}) => ({
  id: 'UX-001', title: '電話欄を何度も直す', where: '顧客欄', category: '電話',
  first: '2026-10-20', last: '2026-10-22', days: 2, status: '新', version: 'v8',
  evidence: ['101'], ...over,
});

describe('LEDGER.md', () => {
  // 実台帳は毎日行が増える。件数は断言せず「読めて・往返で 1 字も変わらない」ことだけを守る
  const md = readFileSync(new URL('../../../docs/ux-findings/LEDGER.md', import.meta.url), 'utf8');
  it('実台帳が読めて往返不変・前文つき', () => {
    expect(md.length).toBeGreaterThan(LEDGER_PREAMBLE.length); // 母数: 本当に読めている
    expect(renderLedger(parseLedger(md))).toBe(md);
    expect(md.startsWith(LEDGER_PREAMBLE)).toBe(true);
  });
  it('0 件の台帳は前文＋表頭だけ', () => {
    expect(parseLedger(renderLedger([]))).toEqual([]);
  });
});

describe('往返', () => {
  it('render → parse → render が不変（依据空・複数を含む）', () => {
    const entries = [row(), row({ id: 'UX-004', where: '甲', evidence: [], status: '大王不采纳' }), row({ id: 'UX-005', where: '乙', evidence: ['101', 'abcdef01'] })];
    const md = renderLedger(entries);
    expect(parseLedger(md)).toEqual(entries);
    expect(renderLedger(parseLedger(md))).toBe(md);
  });
  it('preamble 差し替えでも往返、parse は前文を無視', () => {
    const md = renderLedger([row()], { preamble: '別の説明 | UX-999\n\n' });
    expect(parseLedger(md)).toEqual([row()]);
    expect(renderLedger(parseLedger(md), { preamble: '別の説明 | UX-999\n\n' })).toBe(md);
  });
});

describe('mergeFindings', () => {
  it('新 key: 次の番号（最大+1・欠番再利用なし）・状態 新', () => {
    const r = mergeFindings([row({ id: 'UX-001' }), row({ id: 'UX-007', where: '別', })], [f({ key: 'x|y', where: '新欄', category: 'x' })], ctx);
    const n = r.entries.find((e) => e.where === '新欄');
    expect(n).toMatchObject({ id: 'UX-008', status: '新', first: ctx.day, last: ctx.day, days: 1, version: 'v9', evidence: ['101', '102'] });
    expect(r.toReport).toEqual([n]);
  });
  it('空台帳 → UX-001', () => {
    expect(mergeFindings([], [f()], ctx).entries[0].id).toBe('UX-001');
  });
  it('既存 新 は 最近/天数/版本/依据 更新・toReport', () => {
    const r = mergeFindings([row()], [f({ evidenceSlipIds: [200] })], ctx);
    expect(r.entries[0]).toMatchObject({ last: ctx.day, days: 3, version: 'v9', evidence: ['200'], status: '新', first: '2026-10-20' });
    expect(r.toReport).toHaveLength(1);
  });
  it('反复 も同様', () => {
    const r = mergeFindings([row({ status: '反复' })], [f()], ctx);
    expect(r.toReport).toHaveLength(1);
    expect(r.entries[0].status).toBe('反复');
  });
  it('同じ日を 2 回流しても天数は増えない', () => {
    const once = mergeFindings([row()], [f()], ctx).entries;
    const twice = mergeFindings(once, [f()], ctx).entries;
    expect(twice[0].days).toBe(3);
  });
  it('大王已采纳: 更新するが状態維持・toReport に入れない', () => {
    const r = mergeFindings([row({ status: '大王已采纳' })], [f()], ctx);
    expect(r.entries[0]).toMatchObject({ status: '大王已采纳', last: ctx.day, days: 3, version: 'v9' });
    expect(r.toReport).toEqual([]);
  });
  it('大王不采纳: 最近/天数だけ更新・toReport に入れない', () => {
    const r = mergeFindings([row({ status: '大王不采纳' })], [f()], ctx);
    expect(r.entries[0]).toMatchObject({ status: '大王不采纳', last: ctx.day, days: 3 });
    expect(r.toReport).toEqual([]);
  });
  it('已修好 が再出現 → 反复・toReport', () => {
    const r = mergeFindings([row({ status: '已修好' })], [f()], ctx);
    expect(r.entries[0].status).toBe('反复');
    expect(r.toReport).toHaveLength(1);
  });
  it('今日見えない行はそのまま', () => {
    const other = row({ id: 'UX-002', where: '他', category: '他' });
    const r = mergeFindings([other], [f()], ctx);
    expect(r.entries.find((e) => e.id === 'UX-002')).toEqual(other);
  });
  it('key は保存せず category|where から再計算（findings.key は使わない）', () => {
    const r = mergeFindings([row()], [f({ key: 'でたらめ' })], ctx);
    expect(r.entries).toHaveLength(1);
  });
  it('依据は最大 3 件', () => {
    const r = mergeFindings([], [f({ evidenceSlipIds: [1, 2, 3, 4, 5] })], ctx);
    expect(r.entries[0].evidence).toEqual(['1', '2', '3']);
  });
  it('slip の無い trace は 8 桁 hex を許す', () => {
    const r = mergeFindings([], [f({ evidenceSlipIds: ['0123abcd'] })], ctx);
    expect(r.entries[0].evidence).toEqual(['0123abcd']);
  });
  it('入力を破壊しない', () => {
    const input = [row()];
    const snap = JSON.stringify(input);
    mergeFindings(input, [f()], ctx);
    expect(JSON.stringify(input)).toBe(snap);
  });
});

describe('資料守卫（依据・セル）', () => {
  it('依据に中国語名・氏名を入れると mergeFindings が投げる', () => {
    expect(() => mergeFindings([], [f({ evidenceSlipIds: ['田中太郎'] })], ctx)).toThrow();
    expect(() => mergeFindings([], [f({ evidenceSlipIds: ['ABCDEF01'] })], ctx)).toThrow();
    expect(() => mergeFindings([], [f({ evidenceSlipIds: ['12ab'] })], ctx)).toThrow();
  });
  it('renderLedger も投げる', () => {
    expect(() => renderLedger([row({ evidence: ['田中'] })])).toThrow();
  });
  it('| や改行を含むセルは投げる', () => {
    expect(() => renderLedger([row({ title: 'a|b' })])).toThrow();
    expect(() => renderLedger([row({ where: 'a\nb' })])).toThrow();
    expect(() => mergeFindings([], [f({ title: 'a|b' })], ctx)).toThrow();
  });
  it('不正な状態は投げる', () => {
    expect(() => renderLedger([row({ status: '謎' })])).toThrow();
  });
});

describe('parseLedger の堅さ', () => {
  const good = renderLedger([row()]);
  const rowLine = good.split('\n').find((l) => l.startsWith('| UX-'));
  it('スペース無しの行・小文字 ID の行は黙って落とさず投げる', () => {
    expect(() => parseLedger(good.replace(rowLine, rowLine.replace(/ \| /g, '|').replace(/^\| /, '|').replace(/ \|$/, '|')))).toThrow();
    expect(() => parseLedger(good.replace('| UX-001 |', '| ux-001 |'))).toThrow();
  });
  it('| で始まる 10 セル外の行も投げる', () => {
    expect(() => parseLedger(`${good}| 壊れた行 |\n`)).toThrow();
  });
  it('CRLF・行末空白でも LF と同じ結果', () => {
    const entries = [row(), row({ id: 'UX-002', where: '他', evidence: [] })];
    const lf = renderLedger(entries);
    const crlf = lf.replace(/\n/g, '\r\n');
    const trailing = lf.replace(/\n/g, '  \n');
    expect(parseLedger(crlf)).toEqual(parseLedger(lf));
    expect(parseLedger(trailing)).toEqual(parseLedger(lf));
  });
  it('key 重複・ID 重複は投げる', () => {
    expect(() => parseLedger(renderLedger([row(), row({ id: 'UX-002' })]))).toThrow();
    expect(() => parseLedger(renderLedger([row(), row({ where: '他' })]))).toThrow();
  });
});

describe('日付の逆順・その他', () => {
  it('古い日を後から流しても 最近 は戻らず 天数 は増えない・首次 は古い日へ', () => {
    const r = mergeFindings([row({ first: '2026-10-20', last: '2026-10-22', days: 2 })], [f()], { day: '2026-10-18', appVersion: 'v9' });
    expect(r.entries[0]).toMatchObject({ first: '2026-10-18', last: '2026-10-22', days: 2 });
  });
  it('首次と最近の間の日は何も変えない', () => {
    const r = mergeFindings([row()], [f()], { day: '2026-10-21', appVersion: 'v9' });
    expect(r.entries[0]).toMatchObject({ first: '2026-10-20', last: '2026-10-22', days: 2 });
  });
  it('大王不采纳: 依据は更新・版本は不変（確定仕様）', () => {
    const r = mergeFindings([row({ status: '大王不采纳', version: 'v8' })], [f({ evidenceSlipIds: [300] })], ctx);
    expect(r.entries[0]).toMatchObject({ evidence: ['300'], version: 'v8' });
  });
  it('where に | があれば mergeFindings は投げる', () => {
    expect(() => mergeFindings([], [f({ where: 'a|b' })], ctx)).toThrow();
  });
});

describe('客の資料の門（自由文の欄・renderReport と共用の checkString）', () => {
  it('title に電話様式 → mergeFindings が投げる', () => {
    expect(() => mergeFindings([], [f({ title: '090-1234-5678 の客の電話欄を 5 回直した' })], ctx)).toThrow();
  });
  it('where に全角の電話 → 投げる（NFKC）', () => {
    expect(() => mergeFindings([], [f({ where: '顧客欄 ０９０－１２３４－５６７８' })], ctx)).toThrow();
  });
  it('category に 10 桁以上の数字・メール → 投げる', () => {
    expect(() => mergeFindings([], [f({ category: '番号 1234567890' })], ctx)).toThrow();
    expect(() => mergeFindings([], [f({ title: 'a@b.co へ送る' })], ctx)).toThrow();
  });
  it('201 字の title → 投げる・200 字は通る', () => {
    expect(() => mergeFindings([], [f({ title: 'あ'.repeat(201) })], ctx)).toThrow();
    expect(() => mergeFindings([], [f({ title: 'あ'.repeat(200) })], ctx)).not.toThrow();
  });
  it('既存行の上書きでも投げる（新 key でない経路）', () => {
    expect(() => mergeFindings([row()], [f({ title: '03-1234-5678' })], ctx)).toThrow();
  });
  it('renderLedger・parseLedger も投げる（手で台帳を書いた場合）', () => {
    expect(() => renderLedger([row({ title: '090-1234-5678' })])).toThrow();
    const good = renderLedger([row()]);
    expect(() => parseLedger(good.replace('電話欄を何度も直す', '090-1234-5678'))).toThrow();
  });
  it('例外文に値そのものを入れない', () => {
    try { mergeFindings([], [f({ title: '090-1234-5678' })], ctx); } catch (e) { expect(String(e.message)).not.toContain('1234'); return; }
    throw new Error('投げなかった');
  });
});
