import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  COUNTER_NAME_OLD_TO_NEW, cleanCounterIdName, counterNameMatchesId, counterNameNeedsEyeCheck, counterProfileGate, counterProfileRowFace,
  foldCounterName,
} from './counterFlow';
import { parseCounterDisplay } from './counterTablet';
import { counterStripNotices } from './counterStrip';
import type { CounterSession } from '../api/counter';

/**
 * 本人確認が要る便の確認頁（大王 2026-10-11 Q 窓）:
 * 「电话号码不填，然后名字叫根本，这个根本跟证件上的名字不一样，必须得修改这两点，如果不修改是不允许让它签名的」
 * 問答卡: 電話・住所は必須・客が本当に無いときは PC で放行／明細がまだ判らない便も厳格／銅なし 1 万円未満と判っている便は従来どおり。
 */
const full = { name: '根本 太郎', address: '合成県合成市1-2', phone: '09012345678', idName: '根本 太郎', strict: true };

describe('証明書の氏名との照合（異体字は同じと見る・後端 CounterDocumentMatch.nameKey と同じ口径）', () => {
  it.each([
    ['渡邉 謙成', '渡辺謙成'], ['渡邊　謙成', '渡辺 謙成'], ['髙橋 一', '高橋 一'], ['山﨑 花子', '山崎花子'],
    ['ｻﾄｳ ﾀﾛｳ', 'サトウ タロウ'], ['栗 正道 昭和50年01月01日生', '栗正道'], ['sato arminda', 'SATO ARMINDA'],
  ])('%s と %s は同じ人の氏名', (a, b) => {
    expect(foldCounterName(a)).toBe(foldCounterName(b));
    expect(counterNameMatchesId(b, a)).toBe('MATCH');
  });
  it('OCR が氏名に繋げた生年月日は落とす（一押しで申告へ入れる値にも入れない）', () => {
    expect(cleanCounterIdName('栗 正道 昭和50年01月01日生')).toBe('栗 正道');
    expect(cleanCounterIdName('SATO ARMINDA 1980年3月4日生')).toBe('SATO ARMINDA');
    expect(cleanCounterIdName('根本 太郎')).toBe('根本 太郎');
  });
  it('姓だけ（「根本」と証明書「根本 太郎」）は SURNAME_ONLY、別人は DIFFERENT、証明書が無ければ NO_ID', () => {
    expect(counterNameMatchesId('根本', '根本 太郎')).toBe('SURNAME_ONLY');
    expect(counterNameMatchesId('佐藤 花子', '根本 太郎')).toBe('DIFFERENT');
    expect(counterNameMatchesId('根本', null)).toBe('NO_ID');
    expect(counterNameMatchesId('根本', '  ')).toBe('NO_ID');
  });
  it('🔴 旧字体の表は後端の OLD_TO_NEW と同じ 32 組（片方だけ直すと前後で判定が割れる）', () => {
    const java = readFileSync(resolve(__dirname, '../../../backend/src/main/java/com/scrapmetalrecycling/util/CounterDocumentMatch.java'), 'utf8');
    const block = java.slice(java.indexOf('OLD_TO_NEW = Map.ofEntries('), java.indexOf('private static String toNewForm'));
    const pairs = [...block.matchAll(/Map\.entry\('(.)', '(.)'\)/gu)].map(m => [m[1], m[2]]);
    expect(pairs.length).toBeGreaterThanOrEqual(32);
    expect(Object.fromEntries(pairs)).toEqual(COUNTER_NAME_OLD_TO_NEW);
  });
});

describe('厳格な便の門（本人確認が要る）', () => {
  it('全部揃えば進める', () => {
    const gate = counterProfileGate(full);
    expect(gate).toMatchObject({ canGo: true, blocking: null, fix: [], nameMismatch: null, writeName: false, remindAddress: false });
  });
  it('🔴「根本」（姓だけ）・電話なしは両方止める。数は 2・釦の理由は上から 1 つ目', () => {
    const gate = counterProfileGate({ ...full, name: '根本', phone: '' });
    expect(gate.canGo).toBe(false);
    expect(gate.fix).toEqual(['name', 'phone']);
    expect(gate.nameMismatch).toBe('SURNAME_ONLY');
    expect(gate.messageKey).toBe('counterTablet.name.mustMatchId');
    expect(gate.writeName).toBe(false);   // 厳格な便では灰色の釦（押して書く頁へ、はしない）
  });
  it('異体字の違いだけなら止めない（渡邉 と 渡辺）', () => {
    expect(counterProfileGate({ ...full, name: '渡辺 謙成', idName: '渡邉 謙成' }).canGo).toBe(true);
  });
  it('電話・住所の空は止める。PC の放行があれば通す。主档に住所がある老客は住所の空を通す', () => {
    expect(counterProfileGate({ ...full, phone: '', address: '' }).fix).toEqual(['address', 'phone']);
    expect(counterProfileGate({ ...full, phone: '', address: '', released: { phone: true, address: true } }).canGo).toBe(true);
    expect(counterProfileGate({ ...full, address: '', addressOnFile: true }).canGo).toBe(true);
    expect(counterProfileGate({ ...full, phone: '' , released: { address: true } }).fix).toEqual(['phone']);
  });
  it('打ちかけの電話は放行があっても止める（放行は「無い」ときの口）', () => {
    expect(counterProfileGate({ ...full, phone: '0901', released: { phone: true } }).fix).toEqual(['phone']);
  });
  it('証明書を読めていない便（申告）は氏名を比べない', () => {
    expect(counterProfileGate({ ...full, name: '根本', idName: null }).canGo).toBe(true);
  });
  it('氏名が空は必須で止める', () => {
    expect(counterProfileGate({ ...full, name: '' })).toMatchObject({ blocking: 'name', messageKey: 'counterTablet.name.required' });
  });
  it('🔴 対照: 厳格でない便（銅なし・1 万円未満と判っている）は 10-10 のまま —— 電話・住所の空は止めず、姓だけも止めない', () => {
    const gate = counterProfileGate({ ...full, strict: false, name: '根本', phone: '', address: '' });
    expect(gate.canGo).toBe(true);
    expect(gate.remindAddress).toBe(true);
  });
  it('行の顔: 厳格な便の電話・住所の空は「未入力（とばせる）」ではなく必須', () => {
    expect(counterProfileRowFace('phone', '', true)).toMatchObject({ showRequired: true, missing: false, emphasizeAction: true });
    expect(counterProfileRowFace('phone', '', false)).toMatchObject({ showRequired: false, missing: true });
    expect(counterProfileRowFace('age', '', true)).toMatchObject({ missing: true });   // 年齢は今回の裁定の外
  });
});

describe('平板がサーバーの印を読む（白名単）', () => {
  it('identityCheck と放行の印だけを読み、知らない値は捨てる', () => {
    expect(parseCounterDisplay(JSON.stringify({ identityCheck: 'NAME_SIGN' })).identityCheck).toBe('NAME_SIGN');
    expect(parseCounterDisplay(JSON.stringify({ identityCheck: 'FULL' })).identityCheck).toBe('FULL');
    expect(parseCounterDisplay(JSON.stringify({ identityCheck: 'whatever' })).identityCheck).toBeUndefined();
    const waived = parseCounterDisplay(JSON.stringify({ contactWaiver: { phone: { at: '2026-10-11T12:00', by: '四本松 里佳', operatorId: 3 } } }));
    expect(waived.contactWaiver).toEqual({ phone: { at: '2026-10-11T12:00' } });   // 誰が（氏名）は平板へ渡さない
    expect(parseCounterDisplay(JSON.stringify({ contactWaiver: 'x' })).contactWaiver).toBeUndefined();
  });
});

describe('PC の受付条: 放行の口', () => {
  const base = { id: 's1', status: 'IN_PROGRESS', step: 'PROFILE', signedAt: null, mode: 'PURCHASE', receptionMode: 'STANDARD' } as unknown as CounterSession;
  const declared = (d: Record<string, unknown>) => JSON.stringify({ declared: d });
  it('平板が止まっている欄（contactPending）で空のものだけ口を出す。先頭に置く', () => {
    const notices = counterStripNotices({ ...base, submittedJson: declared({ name: '根本', phone: '', address: '', contactPending: ['phone', 'address'] }) },
      { masterAddressBlank: false });
    expect(notices[0]).toEqual({ kind: 'CONTACT_PENDING', fields: ['phone', 'address'] });
  });
  it('🔴 平板が止まっていない（打っている最中・まだ確認頁でない）なら空欄でも出さない —— PC を毎回鳴らさない', () => {
    expect(counterStripNotices({ ...base, submittedJson: declared({ phone: '', address: '' }) }, { masterAddressBlank: false })).toEqual([]);
  });
  it('銅なし・1 万円未満と判っている便・署名後・販売では出さない', () => {
    const d = declared({ phone: '', contactPending: ['phone'] });
    // B2: 放行の口は出さない。「名前と署名だけ」の知らせも出さない（大王 10-12: 全受付で先に証件を読む・#764）
    expect(counterStripNotices({ ...base, identityCheck: 'NAME_SIGN', submittedJson: d }, { masterAddressBlank: false })).toEqual([]);
    expect(counterStripNotices({ ...base, step: 'SIGNATURE', submittedJson: d }, { masterAddressBlank: false })).toEqual([]);
    expect(counterStripNotices({ ...base, signedAt: '2026-10-11T12:00:00', submittedJson: d }, { masterAddressBlank: false })).toEqual([]);
    expect(counterStripNotices({ ...base, mode: 'SALE', submittedJson: d } as CounterSession, { masterAddressBlank: false })).toEqual([]);
  });
  it('放行したら口は消え「放行済み（誰）」になる。「客がとばした」とは言わない', () => {
    const notices = counterStripNotices({ ...base, contactWaiver: { phone: { by: '四本松 里佳', at: '2026-10-11T12:00' } },
      submittedJson: declared({ phone: '', skipped: { phone: '2026-10-11T12:00' }, contactPending: ['phone'] }) }, { masterAddressBlank: false });
    expect(notices).toEqual([{ kind: 'CONTACT_RELEASED', fields: ['phone'], by: '四本松 里佳' }]);
  });
});

describe('🔴 OCR が氏名を読み違えた便（本番「ムヒ」）: 出口は PC の係員の目視確認（2026-10-11 審査 P1）', () => {
  it('客が正しい全名を書いても証明書の読みと違えば止まり、PC の係員を待つ', () => {
    const gate = counterProfileGate({ ...full, name: '渡辺 太郎', idName: 'ムヒ' });
    expect(gate).toMatchObject({ canGo: false, fix: ['name'], nameMismatch: 'DIFFERENT' });
    expect(counterNameNeedsEyeCheck('渡辺 太郎', 'ムヒ', null)).toBe(true);
  });
  it('係員が証明書と同じと確かめた氏名（異体字・空白は同じと見る）なら通る。申告を書き換えれば効かない', () => {
    expect(counterProfileGate({ ...full, name: '渡辺 太郎', idName: 'ムヒ', released: { name: '渡邉太郎' } }).canGo).toBe(true);
    expect(counterNameNeedsEyeCheck('渡辺 太郎', 'ムヒ', '渡邉太郎')).toBe(false);
    expect(counterProfileGate({ ...full, name: '渡辺 次郎', idName: 'ムヒ', released: { name: '渡辺 太郎' } }))
      .toMatchObject({ canGo: false, fix: ['name'] });
    expect(counterNameNeedsEyeCheck('渡辺 次郎', 'ムヒ', '渡辺 太郎')).toBe(true);
  });
  it('姓だけ・空・証明書なしは係員を呼ばない（姓だけは客が直す物）', () => {
    expect(counterNameNeedsEyeCheck('根本', '根本 太郎', null)).toBe(false);
    // A 審 #740 P2: OCR が氏名の後ろに余計な字を読んだ便は「姓だけ」ではない —— 係員の目視の口を出す
    expect(counterNameMatchesId('根本 太郎', '根本 太郎様')).toBe('DIFFERENT');
    expect(counterNameNeedsEyeCheck('根本 太郎', '根本 太郎様', null)).toBe(true);
    expect(counterNameNeedsEyeCheck('根本 太郎', '根本 太郎様', '根本 太郎')).toBe(false);
    // 姓の切れ目が判らない（空白の無い読み）ときも同じく目視の口
    expect(counterNameMatchesId('根本', '根本太郎')).toBe('DIFFERENT');
    // 「根本 太」のように語の途中で切れた申告も姓だけではない
    expect(counterNameMatchesId('根本 太', '根本 太郎')).toBe('DIFFERENT');
    expect(counterNameNeedsEyeCheck('', '根本 太郎', null)).toBe(false);
    expect(counterNameNeedsEyeCheck('根本 太郎', null, null)).toBe(false);
    expect(counterNameNeedsEyeCheck('根本 太郎', '根本 太郎', null)).toBe(false);
  });
  it('平板は目視確認の氏名を読む（誰がは渡さない）。氏名の無い印は捨てる', () => {
    const shown = parseCounterDisplay(JSON.stringify({ contactWaiver: { name: { at: '2026-10-11T12:00', by: '四本松 里佳', operatorId: 3, name: '渡辺 太郎' } } }));
    expect(shown.contactWaiver).toEqual({ name: { at: '2026-10-11T12:00', name: '渡辺 太郎' } });
    expect(parseCounterDisplay(JSON.stringify({ contactWaiver: { name: { at: '2026-10-11T12:00' } } })).contactWaiver).toBeUndefined();
  });
});

describe('PC の受付条: 氏名の目視確認の口と、放行済みの言い方', () => {
  const base = { id: 's1', status: 'IN_PROGRESS', step: 'PROFILE', signedAt: null, mode: 'PURCHASE', receptionMode: 'STANDARD' } as unknown as CounterSession;
  const declared = (d: Record<string, unknown>) => JSON.stringify({ declared: d });
  it('平板が氏名で止まっていれば「証明書と同じ」の口を先頭に（電話・住所より前）', () => {
    const notices = counterStripNotices({ ...base, submittedJson: declared({ name: '渡辺 太郎', phone: '', address: '架空県1', contactPending: ['name', 'phone'] }) },
      { masterAddressBlank: false });
    expect(notices.slice(0, 2)).toEqual([{ kind: 'NAME_NOT_ID', name: '渡辺 太郎' }, { kind: 'CONTACT_PENDING', fields: ['phone'] }]);
  });
  it('確かめた氏名のままなら「目視で確認済み」。客が書き換えたら口がまた出る', () => {
    const waived = { ...base, contactWaiver: { name: { by: '四本松 里佳', at: '2026-10-11T12:00', name: '渡邉太郎' } } } as CounterSession;
    expect(counterStripNotices({ ...waived, submittedJson: declared({ name: '渡辺 太郎', contactPending: ['name'] }) }, { masterAddressBlank: false }))
      .toEqual([{ kind: 'NAME_EYE_CHECKED', by: '四本松 里佳' }]);
    expect(counterStripNotices({ ...waived, submittedJson: declared({ name: '渡辺 次郎', contactPending: ['name'] }) }, { masterAddressBlank: false }))
      .toEqual([{ kind: 'NAME_NOT_ID', name: '渡辺 次郎' }]);
  });
  it('🔴 放行の後に客が電話を書いたら「電話は『なし』で放行済み」とは言わない（申告に放行は写らない）', () => {
    const waived = { ...base, contactWaiver: { phone: { by: '四本松 里佳', at: '2026-10-11T12:00' }, address: { by: '四本松 里佳', at: '2026-10-11T12:01' } } } as CounterSession;
    expect(counterStripNotices({ ...waived, submittedJson: declared({ phone: '09012345678', address: '' }) }, { masterAddressBlank: false }))
      .toEqual([{ kind: 'CONTACT_RELEASED', fields: ['address'], by: '四本松 里佳' }]);
    expect(counterStripNotices({ ...waived, submittedJson: declared({ phone: '09012345678', address: '架空県1' }) }, { masterAddressBlank: false }))
      .toEqual([]);
  });
});
