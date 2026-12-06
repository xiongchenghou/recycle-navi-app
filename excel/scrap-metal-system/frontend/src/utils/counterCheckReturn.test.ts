import { describe, it, expect } from 'vitest';
import { counterCheckNotice } from './counterCheckReturn';

const json = (o: unknown) => JSON.stringify(o);

describe('客がどうやって本人確認を通したかを PC で受け取る（便6 段6）', () => {
  it('🔴 証明書を読めた便は何も鳴らさない —— 毎回鳴る報せは読まれなくなる', () => {
    const n = counterCheckNotice(json({ idDocument: { name: '山田' }, declared: {} }), true);
    expect(n.method).toBe('ID_PRESENTED');
    expect(n.messageKey).toBeNull();
  });

  it('🔴 証明書を読めていない便は第④種として一行出す（職業と年齢つき）', () => {
    const n = counterCheckNotice(json({ declared: { occupation: '会社員', age: '48' } }), true);
    expect(n.method).toBe('DECLARATION_AND_SIGNATURE');
    expect(n.messageKey).toBe('slip.counterCheck.declaration');
    expect(n.params).toEqual({ occupation: '会社員', age: '48' });
  });

  it('🔴 署名が無ければ第④種と名乗らない（申告だけでは規則 15 条 1 項 4 号を満たさない）', () => {
    const n = counterCheckNotice(json({ declared: { occupation: '会社員', age: '48' } }), false);
    expect(n.method).toBe('UNKNOWN');
    expect(n.messageKey).toBeNull();
  });

  it('壊れた JSON・空を推測で埋めない', () => {
    for (const bad of ['', null, undefined, '{', 'null', '"x"', '[]']) {
      const n = counterCheckNotice(bad as string | null | undefined, true);
      expect(n.method).toBe('UNKNOWN');
      expect(n.messageKey).toBeNull();
    }
  });

  it('職業・年齢が空でも報せは出す（出せなかった事実のほうが大事）', () => {
    const n = counterCheckNotice(json({ declared: {} }), true);
    expect(n.messageKey).toBe('slip.counterCheck.declaration');
    expect(n.params).toEqual({ occupation: '', age: '' });
  });

  it('前後の空白は落とす（画面に空白だけの値を出さない）', () => {
    const n = counterCheckNotice(json({ declared: { occupation: '  建設業 ', age: ' 62 ' } }), true);
    expect(n.params).toEqual({ occupation: '建設業', age: '62' });
  });

  it('idDocument が null で送られて来た便は「読めていない」側（Jackson の non_null で消える形と揃える）', () => {
    const n = counterCheckNotice(json({ idDocument: null, declared: { occupation: '農業', age: '70' } }), true);
    expect(n.method).toBe('DECLARATION_AND_SIGNATURE');
  });

  /** 司機直接署名（Q-21）: サーバが作った申告の来歴。申告の頁を通っていないので第④種と名乗らない（A 審 c2） */
  it('🔴 司機直接署名（declarationSource.kind=REUSED_FRONT_DIRECT）は「申告＋署名」と報せない', () => {
    const body = { declared: { contact: { id: 31, name: '架空 一郎' } },
      declarationSource: { kind: 'REUSED_FRONT_DIRECT', driverName: '架空 一郎', companyName: '架空運送' } };
    const signed = counterCheckNotice(json(body), true);
    expect(signed.method).toBe('REUSED_FRONT_SIGNATURE_ONLY');
    expect(signed.method).not.toBe('DECLARATION_AND_SIGNATURE');
    expect(signed.messageKey).toBeNull();
    // 署名の有無に関わらず第④種の報せは出さない（署名が無い便を確認済みとも言わないが、④とも名乗らない）
    const unsigned = counterCheckNotice(json(body), false);
    expect(unsigned.method).toBe('REUSED_FRONT_SIGNATURE_ONLY');
    expect(unsigned.messageKey).toBeNull();
  });

  it('他の来歴（MANUAL など）は従来どおり読まれる', () => {
    const n = counterCheckNotice(json({ declarationSource: { kind: 'MANUAL' }, declared: { occupation: '会社員', age: '40' } }), true);
    expect(n.method).toBe('DECLARATION_AND_SIGNATURE');
  });
});

describe('B2: 氏名と署名だけの便（来歴 NAME_SIGN）', () => {
  it('第④種「申告＋署名」と名乗らず、報せも出さない', () => {
    const n = counterCheckNotice(JSON.stringify({ declarationSource: { kind: 'NAME_SIGN' }, declared: { name: '架空 花子' } }), true);
    expect(n.method).toBe('NAME_SIGNATURE_ONLY');
    expect(n.messageKey).toBeNull();
  });
});
