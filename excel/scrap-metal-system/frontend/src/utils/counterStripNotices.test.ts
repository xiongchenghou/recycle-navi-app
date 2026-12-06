import { describe, expect, it } from 'vitest';
import type { CounterSession } from '../api/counter';
import { counterStripNotices } from './counterStrip';
import slipFormSource from '../components/SlipForm.tsx?raw';

/**
 * OCR 平板 v3.2 T3a（草稿 第六節 PC 受付条）: 帯に一行で出す知らせ。押せば既存の道へ。印刷は止めない。
 * ⑤ お客様が手で名前を書いている（まだ書かれていない）→「操作員が手で入力する」
 * ⑥ お客様が住所を書いた・主档は空 →「顧客マスタに登録する」（個人だけ）
 */
const running = (declared: Record<string, unknown> | null, display: Record<string, unknown> = {}, extra: Partial<CounterSession> = {}): CounterSession => ({
  id: 's1', status: 'IN_PROGRESS', step: 'PROFILE',
  displayJson: JSON.stringify(display),
  submittedJson: declared ? JSON.stringify({ declared }) : undefined,
  ...extra,
} as CounterSession);

describe('⑤ お客様が手で名前を書いている', () => {
  it('🔴 証明書なしで客が書く道・名前がまだ空・未署名なら出す', () => {
    const notices = counterStripNotices(running({ address: '' }, { idExitRoute: 'CUSTOMER_INPUT' }), { masterAddressBlank: false });
    expect(notices.map(n => n.kind)).toContain('NAME_PENDING');
  });
  it('名前が書かれた・署名済み・別の道・終わった受付では出さない', () => {
    const k = (s: CounterSession) => counterStripNotices(s, { masterAddressBlank: false }).map(n => n.kind);
    expect(k(running({ name: '架空 太郎' }, { idExitRoute: 'CUSTOMER_INPUT' }))).not.toContain('NAME_PENDING');
    expect(k(running({}, { idExitRoute: 'CUSTOMER_INPUT' }, { signedAt: '2026-10-10T10:00:00' }))).not.toContain('NAME_PENDING');
    expect(k(running({}, { idExitRoute: 'OPERATOR_INPUT' }))).not.toContain('NAME_PENDING');
    expect(k(running({}, {}))).not.toContain('NAME_PENDING');
    expect(k(running({}, { idExitRoute: 'CUSTOMER_INPUT' }, { status: 'CANCELLED' }))).not.toContain('NAME_PENDING');
  });
  it('🔴 PC の受付行は display を持たない —— 後端が明示する idExitRoute で出す（#729 と同じ根）', () => {
    const k = (s: CounterSession) => counterStripNotices(s, { masterAddressBlank: false }).map(n => n.kind);
    const pcRow = (route: CounterSession['idExitRoute']) => running(null, {}, { displayJson: undefined, idExitRoute: route });
    expect(k(pcRow('CUSTOMER_INPUT'))).toContain('NAME_PENDING');
    expect(k(pcRow('OPERATOR_INPUT'))).not.toContain('NAME_PENDING');
    expect(k(pcRow(undefined))).not.toContain('NAME_PENDING');
  });
});

describe('⑥ お客様が住所を書いた・主档は空', () => {
  it('🔴 個人・客が書いた住所・主档が空なら出す（住所は知らせに載せる）', () => {
    const notices = counterStripNotices(running({ name: '架空 太郎', address: '神奈川県架空市5-5-5', edited: { address: true } }), { masterAddressBlank: true });
    const n = notices.find(x => x.kind === 'ADDRESS_WRITTEN');
    expect(n?.address).toBe('神奈川県架空市5-5-5');
  });
  it('主档に住所がある・客が直していない（証明書のまま）・法人・空の住所では出さない', () => {
    const k = (d: Record<string, unknown>, blank = true) => counterStripNotices(running(d), { masterAddressBlank: blank }).map(n => n.kind);
    expect(k({ address: '神奈川県架空市5-5-5', edited: { address: true } }, false)).not.toContain('ADDRESS_WRITTEN');
    expect(k({ address: '神奈川県架空市5-5-5' })).not.toContain('ADDRESS_WRITTEN');
    expect(k({ address: '神奈川県架空市5-5-5', edited: { address: true }, party: 'CORPORATE' })).not.toContain('ADDRESS_WRITTEN');
    expect(k({ address: '', edited: { address: true } })).not.toContain('ADDRESS_WRITTEN');
  });
  it('受付が終わった後（受け取り済みの COMPLETED）でも、伝票を保存する前なら出す（印刷を止めない一行）', () => {
    const s = running({ address: '神奈川県架空市5-5-5', edited: { address: true } }, {}, { status: 'COMPLETED', collectedAt: '2026-10-10T10:00:00' });
    expect(counterStripNotices(s, { masterAddressBlank: true }).map(n => n.kind)).toContain('ADDRESS_WRITTEN');
  });
});

describe('④ ご住所・お電話が未入力（お客様がとばした）', () => {
  it('🔴 とばした印があり欄が空なら、どの欄かを添えて出す（印刷は止めない一行）', () => {
    const s = running({ name: '架空 太郎', address: '', phone: '', skipped: { address: 't', phone: 't' } });
    expect(counterStripNotices(s, { masterAddressBlank: false })).toContainEqual({ kind: 'SKIPPED', fields: ['address', 'phone'] });
  });
  it('印があっても欄が埋まった・法人・取消では出さない', () => {
    const k = (d: Record<string, unknown>, extra: Partial<CounterSession> = {}) => counterStripNotices(running(d, {}, extra), { masterAddressBlank: false }).map(n => n.kind);
    expect(k({ phone: '090-1111-2222', skipped: { phone: 't' } })).not.toContain('SKIPPED');
    expect(k({ address: '', skipped: { address: 't' }, party: 'CORPORATE' })).not.toContain('SKIPPED');
    expect(k({ address: '', skipped: { address: 't' } }, { status: 'CANCELLED' })).not.toContain('SKIPPED');
  });
});

describe('② お客様が「私ではありません」を押した', () => {
  it('🔴 取消（NOT_ME）の受付で、平板が見せていた名前を添えて出す', () => {
    const s = running(null, { name: '架空 太郎' }, { status: 'CANCELLED', cancelReason: 'NOT_ME' });
    expect(counterStripNotices(s, { masterAddressBlank: false })).toEqual([{ kind: 'NOT_ME', name: '架空 太郎' }]);
  });
  it('名前が無くても出す（名前は空）。操作員が取り消した受付・期限切れには出さない', () => {
    expect(counterStripNotices(running(null, {}, { status: 'CANCELLED', cancelReason: 'NOT_ME' }), { masterAddressBlank: false }))
      .toEqual([{ kind: 'NOT_ME', name: '' }]);
    expect(counterStripNotices(running(null, { name: '架空' }, { status: 'CANCELLED', cancelReason: 'OPERATOR' }), { masterAddressBlank: false })).toEqual([]);
    expect(counterStripNotices(running(null, { name: '架空' }, { status: 'EXPIRED' }), { masterAddressBlank: false })).toEqual([]);
  });
  it('🔴 PC の受付行は display を持たない —— 平板へ渡した名前（この伝票のお客様名）を添える（実ブラウザで名前が空だった）', () => {
    const pcRow = running(null, {}, { status: 'CANCELLED', cancelReason: 'NOT_ME', displayJson: undefined });
    expect(counterStripNotices(pcRow, { masterAddressBlank: false, shownName: ' 架空 太郎 ' })).toEqual([{ kind: 'NOT_ME', name: '架空 太郎' }]);
    // display が在ればそちら（平板が実際に見せた名前）が先
    const withDisplay = running(null, { name: '架空 次郎' }, { status: 'CANCELLED', cancelReason: 'NOT_ME' });
    expect(counterStripNotices(withDisplay, { masterAddressBlank: false, shownName: '架空 太郎' })).toEqual([{ kind: 'NOT_ME', name: '架空 次郎' }]);
  });
});

describe('③ お客様が「証明書がない」を押した（T3b・知らせるだけ・道は操作員）', () => {
  const pressed = (extra: Partial<CounterSession> = {}) =>
    running(null, {}, { displayJson: undefined, idExitRequestedAt: '2026-10-12T10:00:00', ...extra });
  const k = (s: CounterSession) => counterStripNotices(s, { masterAddressBlank: false }).map(n => n.kind);
  it('🔴 PC の受付行の idExitRequestedAt（display は無い）で出し、先頭に置く（区の主釦の字になる）', () => {
    expect(k(pressed())[0]).toBe('ID_EXIT_REQUESTED');
  });
  it('道を選んだ・証明書を読んだ・署名した・終わった受付では出さない', () => {
    expect(k(pressed({ idExitRoute: 'OPERATOR_INPUT' }))).not.toContain('ID_EXIT_REQUESTED');
    expect(k(pressed({ intakeId: 7 }))).not.toContain('ID_EXIT_REQUESTED');
    expect(k(pressed({ signedAt: '2026-10-12T10:01:00' }))).not.toContain('ID_EXIT_REQUESTED');
    expect(k(pressed({ status: 'EXPIRED' }))).not.toContain('ID_EXIT_REQUESTED');
    expect(k(running(null, {}, { displayJson: undefined }))).not.toContain('ID_EXIT_REQUESTED');
  });
  /* 🔴 本番 10-17: 客は一度置いて読めなかった（「もう一度置いてください」）頁で押す —— その時点で預かりは結ばれている。
     「預かりが在る」で知らせを消すと、後端が受けても PC は何も出さない */
  it('🔴 置いたが読めなかった預かり（idDocumentRead=false）では出す', () => {
    expect(k(pressed({ intakeId: 7, idDocumentRead: false }))[0]).toBe('ID_EXIT_REQUESTED');
  });
  it('読めた預かり（idDocumentRead=true）では出さない／印の無い古い後端は今までどおり「預かり在り＝出さない」', () => {
    expect(k(pressed({ intakeId: 7, idDocumentRead: true }))).not.toContain('ID_EXIT_REQUESTED');
    expect(k(pressed({ intakeId: 7, idDocumentRead: undefined }))).not.toContain('ID_EXIT_REQUESTED');
  });
});

it('受付が無ければ何も出さない', () => {
  expect(counterStripNotices(null, { masterAddressBlank: true })).toEqual([]);
});

it('接線: SlipForm は ② の送り直しを受け、受付を外してから（PICK は客欄へ／NONE は送り直す）', () => {
  expect(slipFormSource).toContain('onResendAfterNotMe={');
  expect(slipFormSource).toMatch(/resendAfterNotMeRef\.current\s*=\s*mode/);
  expect(slipFormSource).toMatch(/if \(mode === 'NONE'\) void startCounterSession\(\)/);
});

describe('B2: 氏名と署名だけの便を係員に言う', () => {
  const k = (s: CounterSession) => counterStripNotices(s, { masterAddressBlank: false }).map(n => n.kind);
  it('🔴 大王 2026-10-12: 全受付で先に証明書を読む（平板 #764）—— NAME_SIGN でも PC は「証明書は読みません」と言わない（両側で逆を言わない）', () => {
    const s = running({}, {}, { identityCheck: 'NAME_SIGN' });
    expect(k(s)).not.toContain('NAME_SIGN_ONLY');
    expect(k(s)).not.toContain('NAME_PENDING');
  });
  it('証明書を読んだ・厳しい側・道あり・販売・快速・終わった受付では出さない', () => {
    expect(k(running({}, {}, { identityCheck: 'NAME_SIGN', intakeId: 5 }))).not.toContain('NAME_SIGN_ONLY');
    expect(k(running({}, {}, { identityCheck: 'FULL' }))).not.toContain('NAME_SIGN_ONLY');
    expect(k(running({}, { idExitRoute: 'CUSTOMER_INPUT' }, { identityCheck: 'NAME_SIGN' }))).not.toContain('NAME_SIGN_ONLY');
    expect(k(running({}, {}, { identityCheck: 'NAME_SIGN', mode: 'SALE' }))).not.toContain('NAME_SIGN_ONLY');
    expect(k(running({}, {}, { identityCheck: 'NAME_SIGN', receptionMode: 'CORPORATE_QUICK' }))).not.toContain('NAME_SIGN_ONLY');
    expect(k(running({}, {}, { identityCheck: 'NAME_SIGN', status: 'CANCELLED' }))).not.toContain('NAME_SIGN_ONLY');
  });
});

describe('署名し直し中（D 草稿 2026-10-15 ①）', () => {
  const mark = { previousName: '合成 太郎', voidedAt: '2026-10-15T01:00:00' };
  it('🔴 PC の受付行が運ぶ印（signatureRevision）で出す。display の中は読まない（#729 と同じ根）', () => {
    const k = (s: CounterSession) => counterStripNotices(s, { masterAddressBlank: false }).map(n => n.kind);
    expect(k(running({ name: '合成 太郎' }, {}, { signatureRevision: mark } as Partial<CounterSession>))).toContain('RESIGNING');
    expect(k(running({ name: '合成 太郎' }, { signatureRevision: mark }))).not.toContain('RESIGNING');
  });
  it('署名し直した・伝票に結んだ・終わった受付では出さない', () => {
    const k = (extra: Partial<CounterSession>) => counterStripNotices(running({ name: '合成 太郎' }, {}, { signatureRevision: mark, ...extra } as Partial<CounterSession>), { masterAddressBlank: false }).map(n => n.kind);
    expect(k({ signedAt: '2026-10-15T01:05:00' })).not.toContain('RESIGNING');
    expect(k({ slipId: 9 } as Partial<CounterSession>)).not.toContain('RESIGNING');
    expect(k({ status: 'CANCELLED' })).not.toContain('RESIGNING');
  });
});

describe('屋号 PR-B2: 客が iPad で「番号が違います」', () => {
  it('申告に DENIED があれば黄色の一行を出す・CONFIRMED や答えなしでは出さない', () => {
    const k = (declared: Record<string, unknown>) => counterStripNotices(running(declared), { masterAddressBlank: false }).map(n => n.kind);
    expect(k({ name: '合成 太郎', invoiceAnswer: 'DENIED' })).toContain('INVOICE_DENIED');
    expect(k({ name: '合成 太郎', invoiceAnswer: 'CONFIRMED' })).not.toContain('INVOICE_DENIED');
    expect(k({ name: '合成 太郎' })).not.toContain('INVOICE_DENIED');
  });
});
