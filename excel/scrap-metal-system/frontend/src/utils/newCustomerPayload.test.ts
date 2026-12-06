import { describe, it, expect } from 'vitest';
import { newCustomerPayload } from './newCustomerPayload';

/**
 * 新規顧客を作る3か所（SlipForm.tsx の自動登録・顧客登録ボタン、NewSlip.tsx の
 * 「保存して閉じる」）が手で同じオブジェクトを組んでいた（ドリフト事故の実績あり）。
 * ここで見るのはこの純関数が返す形そのもの。⚠️「3か所と同じ」ではない ——
 * 旧実装のうち 2 か所（SlipForm の自動登録・NewSlip）は name を trim して
 * いなかった。1本化にあたって trim する側へ揃えた（意図した挙動変更）。
 */

function tab(over: Partial<Parameters<typeof newCustomerPayload>[0]> = {}) {
  return {
    customerName: '山田商店',
    plateNo: '1234',
    pendingPlateRegion: '',
    pendingPlateClass: '',
    pendingPlateKana: '',
    pendingInvoiceRegistration: '',
    pendingInvoiceRegistrationStatus: 'UNVERIFIED' as const,
    pendingInvoiceRegistrationVerificationSource: 'MANUAL_ENTRY' as const,
    ...over,
  };
}

describe('newCustomerPayload — 3 か所を1本化した後の形', () => {
  it('地名が無いときは region も features も空文字で付く', () => {
    const p = newCustomerPayload(tab());
    expect(p.region).toBe('');
    expect(p.features).toBe('');
  });

  /**
   * 🔴 ここが本体。地名は customers の<b>2 列</b>（`region` / `plate_region`）に
   * 同じ値で入らなければならない。
   *
   * <p>2026-09-18 まで `region: ''` が直書きされていて、開単頁から作った客は
   * `plate_region` だけが埋まっていた。地名で検索する側が読むのは `region` のほうなので、
   * <b>その客は地名で一生引けない</b>（本番実測 9 人・V104 が埋め戻した）。</p>
   *
   * <p>⚠️ この it を消す・`expect(p.region).toBe(...)` を緩めると、
   * 同じ穴がそのまま再発する。旧実装（`region: ''`）へ戻すとここが赤くなる。</p>
   */
  it('🔴 地名は region と plateRegion の 2 列へ同値で入る', () => {
    const p = newCustomerPayload(tab({ pendingPlateRegion: '相模' }));
    expect(p.region).toBe('相模');
    expect(p.plateRegion).toBe('相模');
    expect(p.region).toBe(p.plateRegion);
  });

  it('🔴 地名は前後の空白を落としてから 2 列へ入る', () => {
    const p = newCustomerPayload(tab({ pendingPlateRegion: '  横浜  ' }));
    expect(p.region).toBe('横浜');
    expect(p.plateRegion).toBe('横浜');
  });

  it('空白だけの地名は「地名なし」として扱う（region は空文字・plateRegion は undefined）', () => {
    const p = newCustomerPayload(tab({ pendingPlateRegion: '   ' }));
    expect(p.region).toBe('');
    expect(p.plateRegion).toBeUndefined();
  });

  it('name は trim する', () => {
    const p = newCustomerPayload(tab({ customerName: '  山田商店  ' }));
    expect(p.name).toBe('山田商店');
  });

  it('plateNo はそのまま渡す', () => {
    const p = newCustomerPayload(tab({ plateNo: '9012' }));
    expect(p.plateNo).toBe('9012');
  });

  it('車牌3項が空文字なら undefined', () => {
    const p = newCustomerPayload(tab({ pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '' }));
    expect(p.plateRegion).toBeUndefined();
    expect(p.plateClass).toBeUndefined();
    expect(p.plateKana).toBeUndefined();
  });

  it('車牌3項に値があればそのまま渡す', () => {
    const p = newCustomerPayload(
      tab({ pendingPlateRegion: '品川', pendingPlateClass: '300', pendingPlateKana: 'あ' })
    );
    expect(p.plateRegion).toBe('品川');
    expect(p.plateClass).toBe('300');
    expect(p.plateKana).toBe('あ');
    // 地名だけは 2 列。片側しか見ていないと穴が復活する
    expect(p.region).toBe('品川');
  });
});

describe('newCustomerPayload — pendingInvoiceRegistration', () => {
  it('未入力（空文字）なら invoiceRegistration キー自体が付かない', () => {
    const p = newCustomerPayload(tab({ pendingInvoiceRegistration: '' }));
    expect('invoiceRegistration' in p).toBe(false);
  });

  it('未指定（フィールド自体が無い）でも invoiceRegistration キーは付かない', () => {
    const { pendingInvoiceRegistration: _drop, ...rest } = tab();
    const p = newCustomerPayload(rest);
    expect('invoiceRegistration' in p).toBe(false);
  });

  it('正しい番号（表記ゆれ込み）は正規化して付く', () => {
    const p = newCustomerPayload(tab({ pendingInvoiceRegistration: 'Ｔ１２３４５６７８９０１２３' }));
    expect(p.invoiceRegistration).toBe('T1234567890123');
    expect(p.invoiceRegistrationStatus).toBe('UNVERIFIED');
    expect(p.invoiceRegistrationVerificationSource).toBe('MANUAL_ENTRY');
    expect(p.invoiceRegistrationVerificationUpdate).toBe(true);
  });

  it('picker で人工确认した状态は新规客户にも承接する', () => {
    const p = newCustomerPayload(
      tab({
        pendingInvoiceRegistration: 'T1234567890123',
        pendingInvoiceRegistrationStatus: 'VERIFIED_REGISTERED',
        pendingInvoiceRegistrationVerificationSource: 'MANUAL',
      })
    );
    expect(p.invoiceRegistrationStatus).toBe('VERIFIED_REGISTERED');
    expect(p.invoiceRegistrationVerificationSource).toBe('MANUAL');
    expect(p.invoiceRegistrationVerificationUpdate).toBe(true);
  });

  it('不正な番号（桁数違い）はキーごと付かない（後端の400を踏まない）', () => {
    const p = newCustomerPayload(tab({ pendingInvoiceRegistration: 'T12345678901234' }));
    expect('invoiceRegistration' in p).toBe(false);
  });
});

describe('会社待ちの受付で作る会社（2026-10-10 P0）', () => {
  it('company のときだけ区分 CORPORATE を付ける（法人格の表記が無い社名でも会社として指定できるように）', () => {
    expect(newCustomerPayload(tab(), { company: true }).customerKind).toBe('CORPORATE');
    expect('customerKind' in newCustomerPayload(tab())).toBe(false);
    expect('customerKind' in newCustomerPayload(tab(), { company: false })).toBe(false);
  });
});
