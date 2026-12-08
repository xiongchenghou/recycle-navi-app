import { describe, expect, it } from 'vitest';
import { keptSyncedNote, keptTitle } from './ledger';

const row = (no: string | number, st: string, cid = 'c1', prov = '') => ({ 伝票番号: no, clientId: cid, 状態: st, 仮番: prov });

describe('keptTitle — 断網で残した伝票の印刷画面の見出しを台帳の今の状態から出す', () => {
  it('まだ送れていない: 仮番（未同期）', () => {
    expect(keptTitle([row('仮-DXLYG2-002', '未同期')], 'c1', '仮-DXLYG2-002', false)).toBe('仮-DXLYG2-002（未同期）');
  });
  it('補発が済んだ: 正式番号だけ（未同期と書かない）', () => {
    expect(keptTitle([row(39235, '同期済', 'c1', '仮-DXLYG2-002')], 'c1', '仮-DXLYG2-002', false)).toBe('No.39235');
  });
  it('続き伝票 2 枚が済んだ: 両方の番号', () => {
    expect(keptTitle([row(39235, '同期済'), row(39235, '同期済'), row(39236, '同期済')], 'c1', '仮-X', false)).toBe('No.39235・39236');
  });
  it('1 枚でも残っていれば未同期のまま', () => {
    expect(keptTitle([row(39235, '同期済'), row('仮-X-2', '未同期')], 'c1', '仮-X', false)).toBe('仮-X（未同期）');
  });
  it('要確認になった: 要確認', () => {
    expect(keptTitle([row('仮-X', '要確認')], 'c1', '仮-X', false)).toBe('仮-X（要確認）');
  });
  it('別の伝票の行は見ない／台帳に無いときは元の見出し', () => {
    expect(keptTitle([row(1, '同期済', 'other')], 'c1', '仮-X', false)).toBe('仮-X（未同期）');
    expect(keptTitle([], 'c1', 38001, true)).toBe('No.38001（要確認）');
  });
});

describe('keptSyncedNote — 補発が済んだら下の説明も今の本当のことに', () => {
  it('済んだ: 系統に入った番号と、紙は仮番のままでよいこと', () => {
    expect(keptSyncedNote('No.39238')).toBe('No.39238 で系統に入りました。紙は仮番のままで大丈夫です（Web では仮番でも探せます）。');
  });
  it('まだ／要確認: 書き換えない', () => {
    expect(keptSyncedNote('仮-X（未同期）')).toBeUndefined();
    expect(keptSyncedNote('仮-X（要確認）')).toBeUndefined();
  });
});
