import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  hasPaymentTerms,
  mergeConflictSummary,
  mergeWarnings,
  canMerge,
  canUseMergeWizard,
  formatMovedCounts,
  mergeLeftBehindWarning,
  MOVED_COUNT_LABELS,
  LEFT_ON_SOURCE_KEYS,
  MERGE_EFFECTS,
  mergePrimaryContactWarning,
} from './customerMerge';
import { jaJP } from '../i18n/locales/ja-JP';
import { zhCN } from '../i18n/locales/zh-CN';
import { enUS } from '../i18n/locales/en-US';
import { translate } from '../i18n';

/** 純関数へ渡す訳し手。既定は日本語 — 既存の断言（日本語の文案）をそのまま活かすため */
const jt = (...[key, params]: Parameters<typeof formatMovedCounts>[1] extends (...a: infer A) => unknown ? A : never) =>
  translate('ja-JP', key, params);
import type { CustomerMergeSide } from '../types';

function side(p: Partial<CustomerMergeSide> & { id: number }): CustomerMergeSide {
  return {
    name: `顧客${p.id}`,
    plateNo: '1234',
    region: '横浜',
    features: '',
    slipCount: 0,
    lastTransactionAt: null,
    totalAmount: 0,
    openPayables: 0,
    prepaidBalance: 0,
    defaultPaymentMethod: null,
    closingDay: null,
    paymentDay: null,
    ...p,
  };
}

// ========== hasPaymentTerms ==========

describe('hasPaymentTerms — 支払条件の有無', () => {
  it('3 項目すべて未設定 → false', () => {
    expect(hasPaymentTerms(side({ id: 1 }))).toBe(false);
  });
  it('既定支払方法だけ設定 → true', () => {
    expect(hasPaymentTerms(side({ id: 1, defaultPaymentMethod: 'MONTHLY' }))).toBe(true);
  });
  it('締日だけ設定 → true', () => {
    expect(hasPaymentTerms(side({ id: 1, closingDay: 20 }))).toBe(true);
  });
  it('支払日だけ設定 → true', () => {
    expect(hasPaymentTerms(side({ id: 1, paymentDay: 31 }))).toBe(true);
  });
  it('null/undefined → false（プレビュー未取得時）', () => {
    expect(hasPaymentTerms(null)).toBe(false);
    expect(hasPaymentTerms(undefined)).toBe(false);
  });
});

// ========== mergeConflictSummary ==========

describe('mergeConflictSummary — 統合プレビューの警告', () => {
  it('衝突なし → 空配列', () => {
    expect(mergeConflictSummary(side({ id: 1 }), side({ id: 2 }))).toEqual([]);
  });

  it('双方に支払条件 → 統合先の条件が残る警告', () => {
    const warnings = mergeConflictSummary(
      side({ id: 1, defaultPaymentMethod: 'CASH' }),
      side({ id: 2, closingDay: 20 })
    );
    expect(warnings).toContainEqual({ key: 'customerMerge.warn.paymentTermsKept' });
  });

  it('統合元だけ支払条件 → 衝突ではないので警告しない', () => {
    const warnings = mergeConflictSummary(
      side({ id: 1, defaultPaymentMethod: 'MONTHLY' }),
      side({ id: 2 })
    );
    expect(warnings).not.toContainEqual({ key: 'customerMerge.warn.paymentTermsKept' });
  });

  it('統合先だけ支払条件 → 警告しない', () => {
    const warnings = mergeConflictSummary(
      side({ id: 1 }),
      side({ id: 2, defaultPaymentMethod: 'TRANSFER' })
    );
    expect(warnings).toEqual([]);
  });

  it('統合元に前払残高 → 金額つきで合算警告（3桁区切り）', () => {
    const warnings = mergeConflictSummary(
      side({ id: 1, prepaidBalance: 120000 }),
      side({ id: 2 })
    );
    expect(warnings).toContainEqual({
      key: 'customerMerge.warn.prepaidMerged',
      params: { amount: '¥120,000' },
    });
  });

  it('前払残高 0 → 警告しない', () => {
    expect(mergeConflictSummary(side({ id: 1, prepaidBalance: 0 }), side({ id: 2 }))).toEqual([]);
  });

  it('統合元に未払買掛金 → 件数を明示', () => {
    const warnings = mergeConflictSummary(side({ id: 1, openPayables: 3 }), side({ id: 2 }));
    expect(warnings).toContainEqual({
      key: 'customerMerge.warn.openPayablesCarried',
      params: { count: 3 },
    });
  });

  it('全種類の衝突が同時に出る（支払条件 → 前払 → 買掛金の順）', () => {
    const warnings = mergeConflictSummary(
      side({ id: 1, defaultPaymentMethod: 'MONTHLY', prepaidBalance: 5000, openPayables: 2 }),
      side({ id: 2, paymentDay: 25 })
    );
    expect(warnings).toEqual([
      { key: 'customerMerge.warn.paymentTermsKept' },
      { key: 'customerMerge.warn.prepaidMerged', params: { amount: '¥5,000' } },
      { key: 'customerMerge.warn.openPayablesCarried', params: { count: 2 } },
    ]);
  });

  it('プレビュー未取得（片側 null）→ 空配列', () => {
    expect(mergeConflictSummary(null, side({ id: 2 }))).toEqual([]);
    expect(mergeConflictSummary(side({ id: 1 }), null)).toEqual([]);
  });
});

// ========== mergeWarnings ==========

describe('mergeWarnings — 後端 conflicts と前端導出の使い分け', () => {
  it('後端が conflicts を返したらそれをそのまま使う（前端の導出とは混ぜない）', () => {
    const backend = [
      '統合元は既に統合済みです（統合先ID: 42）',
      '締日が異なります（統合元: 20日 → 統合先: 末日）',
    ];
    const warnings = mergeWarnings(
      side({ id: 1, prepaidBalance: 5000, defaultPaymentMethod: 'CASH' }),
      side({ id: 2, defaultPaymentMethod: 'MONTHLY' }),
      backend
    );
    // 後端の文は訳す材料が無いので { text } で包んでそのまま出す
    expect(warnings).toEqual(backend.map((text) => ({ text })));
  });

  it('後端が空配列を返したら警告なし（衝突が無いという後端の判断に従う）', () => {
    const warnings = mergeWarnings(
      side({ id: 1, defaultPaymentMethod: 'CASH' }),
      side({ id: 2, defaultPaymentMethod: 'CASH' }),
      []
    );
    expect(warnings).toEqual([]);
  });

  it('conflicts 未定義（旧後端）なら前端で導出する', () => {
    const warnings = mergeWarnings(side({ id: 1, openPayables: 2 }), side({ id: 2 }), undefined);
    expect(warnings).toEqual([
      { key: 'customerMerge.warn.openPayablesCarried', params: { count: 2 } },
    ]);
  });

  it('conflicts が null でも前端導出にフォールバックする', () => {
    const warnings = mergeWarnings(side({ id: 1, prepaidBalance: 300 }), side({ id: 2 }), null);
    expect(warnings).toEqual([
      { key: 'customerMerge.warn.prepaidMerged', params: { amount: '¥300' } },
    ]);
  });

  it('後端配列をコピーして返す（呼び出し側の変更が原本に波及しない）', () => {
    // 後端の文は訳せないので { text } で包んでそのまま出す
    const backend = ['衝突A'];
    const warnings = mergeWarnings(side({ id: 1 }), side({ id: 2 }), backend);
    expect(warnings).toEqual([{ text: '衝突A' }]);
    warnings.push({ text: '衝突B' });
    expect(backend).toEqual(['衝突A']);
  });
});

// ========== canMerge ==========

describe('canMerge — 統合実行の可否', () => {
  it('統合先未選択 → 不可', () => {
    expect(canMerge(side({ id: 1 }), null, '理由')).toEqual({
      ok: false,
      reason: 'customerMerge.guard.target',
    });
  });

  it('統合元未選択 → 不可', () => {
    expect(canMerge(null, side({ id: 2 }), '理由')).toEqual({
      ok: false,
      reason: 'customerMerge.guard.source',
    });
  });

  it('同一顧客 → 不可（自分自身は統合できない）', () => {
    expect(canMerge(side({ id: 7 }), side({ id: 7 }), '理由')).toEqual({
      ok: false,
      reason: 'customerMerge.guard.same',
    });
  });

  it('理由が空 → 不可', () => {
    expect(canMerge(side({ id: 1 }), side({ id: 2 }), '')).toEqual({
      ok: false,
      reason: 'customerMerge.guard.reason',
    });
  });

  it('理由が空白のみ → 不可', () => {
    expect(canMerge(side({ id: 1 }), side({ id: 2 }), '   ').ok).toBe(false);
  });

  it('別顧客 + 理由あり → 可（reason は null）', () => {
    expect(canMerge(side({ id: 1 }), side({ id: 2 }), '同一業者の重複登録')).toEqual({
      ok: true,
      reason: null,
    });
  });

  it('未選択チェックが同一 ID チェックより先（両方 null でも落ちない）', () => {
    expect(canMerge(null, null, '理由').reason).toBe('customerMerge.guard.target');
  });
});

// ========== formatMovedCounts ==========

describe('formatMovedCounts — 統合成功 Toast のサマリー', () => {
  it('後端が返す DB テーブル名を日本語ラベルに変換して連結する', () => {
    expect(formatMovedCounts({ slips: 12, purchase_payables: 3 }, jt)).toBe(
      '伝票 12件 / 買掛金 3件'
    );
  });

  it('0 件の項目は省略する', () => {
    expect(formatMovedCounts({ slips: 5, purchase_payables: 0, invoices: 0 }, jt)).toBe('伝票 5件');
  });

  it('全て 0 → 空文字', () => {
    expect(formatMovedCounts({ slips: 0, purchase_payables: 0 }, jt)).toBe('');
  });

  it('後端が返す 10 種類のキーがすべて日本語になる（生テーブル名を出さない）', () => {
    const moved = {
      slips: 1,
      purchase_payables: 1,
      purchase_payments: 1,
      invoices: 1,
      shipments: 1,
      customer_events: 1,
      customer_billing_rules: 1,
      payments: 1,
      collection_logs: 1,
      customer_prepaid_balances: 1,
    };
    const text = formatMovedCounts(moved, jt);
    expect(text).toBe(
      '伝票 1件 / 買掛金 1件 / 買掛支払 1件 / 請求書 1件 / 出荷 1件 / ' +
        '顧客イベント 1件 / 請求ルール 1件 / 入金 1件 / 催促履歴 1件 / 前払残高 1件'
    );
    expect(text).not.toMatch(/[a-z_]{3,}/); // 生のテーブル名が混じっていない
  });

  it('V80 来場車両・V79 退避基線のキーも日本語になる（生のテーブル名を出さない）', () => {
    const text = formatMovedCounts({
      vehicle_customer_links_folded: 2,
      vehicle_customer_links: 3,
      customer_portraits: 1,
      customer_archived_baseline: 14,
    }, jt);
    expect(text).toBe(
      '車両の結び付き（統合先へ合算） 2件 / 車両の結び付き 3件 / '
        + '窓口の控え写真 1件 / 移行前の取引 14件'
    );
    expect(text).not.toMatch(/[a-z_]{3,}/); // 生のテーブル名が混じっていない
  });

  it('未知のキーはキー名のまま表示（後端が項目を増やしても件数を落とさない）', () => {
    expect(formatMovedCounts({ mystery_table: 2 }, jt)).toBe('mystery_table 2件');
  });

  it('null/undefined → 空文字', () => {
    expect(formatMovedCounts(null, jt)).toBe('');
    expect(formatMovedCounts(undefined, jt)).toBe('');
  });
});

// ========== MOVED_COUNT_LABELS ==========

describe('MOVED_COUNT_LABELS — キーは DB テーブル名', () => {
  /**
   * ⚠️ **この一覧は「後端を網羅している」ことの保証ではない。**
   *
   * <p>以前この場所には「後端の 10 テーブルを網羅する」という名前の例が居たが、
   * 期待値を配列で直書きしていただけで<b>後端を一度も読んでいなかった</b>。
   * その間に後端は 15 キーへ増え、`customer_former_identities` は
   * このブランチより前からずっと抜けたままだったのに、テストは緑のままだった。</p>
   *
   * <p>本当の守衛には言語を跨いだ共有定数が要る（今は無い）。だから
   * <b>名前で約束しない</b> —— ここが固定するのは「画面に出す訳語」だけ。
   * 訳の無いキーは生のテーブル名がそのまま操作者に見える、という一点を守る。</p>
   */
  it('画面に出す訳語を固定する（後端の網羅は保証しない — 上の注記を読むこと）', () => {
    // 2026-09-15 実測の後端キー（CustomerMergeService の movedCounts.put を上から順に写した）。
    // 手で写した一覧なので、**ずれていても機械は気づかない**
    const backendKeysAsOf20260915 = [
      'slips', 'purchase_payables', 'purchase_payments', 'invoices', 'shipments',
      'customer_events', 'customer_billing_rules', 'payments', 'collection_logs',
      'customer_former_identities', 'customer_id_documents', 'customer_id_document_audit',
      'customer_id_scan_jobs', 'customer_id_documents_left_on_source',
      // V80 来場車両（足す → 消す → 残りを移す の順で 3 キー）と窓口の控え写真
      'vehicle_customer_links_folded', 'vehicle_customer_links',
      'customer_portraits', 'customer_portraits_left_on_source',
      'customer_prepaid_balances',
      // V79 履歴退避の基線
      'customer_archived_baseline',
    ];
    for (const key of backendKeysAsOf20260915) {
      const labelled = key in MOVED_COUNT_LABELS || LEFT_ON_SOURCE_KEYS.includes(key);
      expect(labelled, `${key} に訳語が無い（生のテーブル名が操作者に出る）`).toBe(true);
    }
  });

  it('残置キーは成功件数の訳語表に入れない（意味が正反対）', () => {
    for (const key of LEFT_ON_SOURCE_KEYS) {
      expect(MOVED_COUNT_LABELS).not.toHaveProperty(key);
    }
  });

  it('camelCase の旧キーは残っていない（後端は snake_case のテーブル名を返す）', () => {
    expect(MOVED_COUNT_LABELS).not.toHaveProperty('payables');
    expect(MOVED_COUNT_LABELS).not.toHaveProperty('prepaidBalance');
    expect(MOVED_COUNT_LABELS).not.toHaveProperty('weighingCards');
    expect(MOVED_COUNT_LABELS).not.toHaveProperty('events');
  });
});

// ========== 統合元へ残ったもの ==========

describe('残置（統合先に同じ面の控えが既にあって移せなかった）', () => {
  it('🔴 成功件数の列に混ぜない', () => {
    const moved = { slips: 12, customer_id_documents_left_on_source: 1 };
    const summary = formatMovedCounts(moved, jt);
    expect(summary).toBe('伝票 12件');
    expect(summary).not.toContain('1件が残');
    expect(summary).not.toContain('left_on_source');
  });

  it('🔴 別の警告として文章で出す（統合は取り消せないので今その場で言う）', () => {
    const warning = mergeLeftBehindWarning({ customer_id_documents_left_on_source: 1 }, jt);
    expect(warning).toContain('本人確認書類 1件');
    expect(warning).toContain('移せませんでした');
    // 「統合元はもう開けない」＝ 拾い直す先を示す
    expect(warning).toContain('統合先で取り直して');
  });

  it('🔴 窓口の控え写真の残置も成功件数に混ぜない（枠が埋まって運べなかった分）', () => {
    const moved = { customer_portraits: 3, customer_portraits_left_on_source: 2 };
    const summary = formatMovedCounts(moved, jt);
    expect(summary).toBe('窓口の控え写真 3件');
    expect(summary).not.toContain('left_on_source');
  });

  it('🔴 控え写真は身分証とは残った理由が違うので、その理由で警告する', () => {
    const warning = mergeLeftBehindWarning({ customer_portraits_left_on_source: 2 }, jt);
    expect(warning).toContain('窓口の控え写真 2件');
    expect(warning).toContain('上限に達しているか、同じ写真が既にあるため');
    expect(warning).toContain('移せませんでした');
    expect(warning).toContain('統合先で取り直して');
    // 身分証の理由（同じ面の控え）を控え写真に貼らない
    expect(warning).not.toContain('同じ面の控え');
  });

  it('身分証と控え写真が同時に残ったら、それぞれの理由で並べて出口は 1 回だけ', () => {
    const warning = mergeLeftBehindWarning({
      customer_id_documents_left_on_source: 1,
      customer_portraits_left_on_source: 2,
    }, jt);
    expect(warning).toContain('本人確認書類 1件は統合先に同じ面の控えが既にあるため移せませんでした');
    expect(warning).toContain(
      '窓口の控え写真 2件は統合先の枚数が上限に達しているか、同じ写真が既にあるため移せませんでした'
    );
    expect(warning!.match(/取り直してください/g)).toHaveLength(1);
  });

  it('残置が 0 件・キーごと無いときは警告を出さない', () => {
    expect(mergeLeftBehindWarning({ customer_id_documents_left_on_source: 0 }, jt)).toBeNull();
    expect(mergeLeftBehindWarning({ customer_portraits_left_on_source: 0, customer_portraits: 3 }, jt))
      .toBeNull();
    expect(mergeLeftBehindWarning({ slips: 3 }, jt)).toBeNull();
    expect(mergeLeftBehindWarning(null, jt)).toBeNull();
    expect(mergeLeftBehindWarning(undefined, jt)).toBeNull();
  });

  it('本人確認書類の 3 つの移動先には訳語が在る（生のテーブル名を出さない）', () => {
    expect(formatMovedCounts({
      customer_id_documents: 2,
      customer_id_document_audit: 9,
      customer_id_scan_jobs: 1,
      customer_former_identities: 1,
    }, jt)).toBe('本人確認書類 2件 / 本人確認書類の操作記録 9件 / スキャン依頼 1件 / 旧識別情報 1件');
  });
});

// ========== 連絡先（V85） ==========

describe('連絡先の統合（V85）— 主担当は黙って入れ替えない', () => {
  it('連絡先と操作記録には訳語が在る（生のテーブル名を出さない）', () => {
    expect(formatMovedCounts({ customer_contacts: 2, customer_contact_audit: 5 }, jt))
      .toBe('連絡先 2件 / 連絡先の操作記録 5件');
  });

  it('🔴 主担当を降ろした件数は「移した件数」の列に混ぜない', () => {
    // 混ぜると「連絡先 1件」と同じ顔で並び、電話の相手が入れ替わったことが伝わらない
    const moved = { customer_contacts: 2, customer_contacts_primary_demoted: 1 };
    expect(formatMovedCounts(moved, jt)).toBe('連絡先 2件');
    expect(formatMovedCounts(moved, jt)).not.toContain('primary_demoted');
  });

  it('入れ替わったときは別の警告として、直し方まで言う', () => {
    const warning = mergePrimaryContactWarning({ customer_contacts_primary_demoted: 1 });
    expect(warning).toContain('主担当');
    expect(warning).toContain('主担当ではない連絡先');
    // 護りには出口を付ける — 直したい人がどこへ行けばよいかを書く
    expect(warning).toContain('選び直して');
  });

  it('降ろしていない（0件・キーが無い）ときは警告を出さない', () => {
    expect(mergePrimaryContactWarning({ customer_contacts_primary_demoted: 0 })).toBeNull();
    expect(mergePrimaryContactWarning({ customer_contacts: 3 })).toBeNull();
    expect(mergePrimaryContactWarning(null)).toBeNull();
    expect(mergePrimaryContactWarning(undefined)).toBeNull();
  });
});

// ========== MERGE_EFFECTS ==========

describe('MERGE_EFFECTS — 最終確認の説明文', () => {
  /**
   * 🔴 計量カードは F6（`V16__remove_field_operations.sql`）でテーブルごと落ちている。
   * **無い物を「統合先に移ります」と約束していた。**
   *
   * <p>操作者が実際に読むのはこの配列ではなく i18n の訳文（`CustomerMergeWizard` は
   * 配列を並べる数にだけ使い、文面は `customerMerge.effects.{n}` から取る）。だから
   * <b>4 か所すべて</b>を見る —— 定数だけ直しても画面は古い約束を語り続ける。</p>
   */
  const EFFECT_KEY = 'customerMerge.effects.1';
  const LOCALES = [['ja-JP', jaJP], ['zh-CN', zhCN], ['en-US', enUS]] as const;

  it('移動対象・印字済み伝票・旧識別子検索の 3 点を含む', () => {
    expect(MERGE_EFFECTS).toHaveLength(3);
    expect(MERGE_EFFECTS[0]).toContain('統合先に移ります');
    // V85: 連絡先も移る。移すようになったのに説明文が黙っていると、
    // 「担当者は移らない」と読んだ人が統合前に手で控える手間を掛ける
    expect(MERGE_EFFECTS[0]).toContain('連絡先');
    expect(MERGE_EFFECTS[1]).toContain('変更されません');
    expect(MERGE_EFFECTS[2]).toContain('旧車番');
  });

  it('前提: effects.1 が 3 言語とも実在する（断言が空振りしていない）', () => {
    for (const [name, dict] of LOCALES) {
      expect(dict[EFFECT_KEY], name).toBeTruthy();
    }
  });

  /**
   * V85: 連絡先も統合先へ移るようになった。<b>訳文まで直さないと画面は黙ったまま</b>で、
   * 「担当者は移らない」と読んだ人が統合前に手で控える。語は言語ごとに違うので語で照合する。
   */
  const CONTACT_TERM: Record<string, string> = {
    'ja-JP': '連絡先', 'zh-CN': '联系人', 'en-US': 'contacts',
  };

  it.each(LOCALES)('%s: 画面に出る訳文が連絡先も移ると言っている', (name, dict) => {
    expect(String(dict[EFFECT_KEY]).toLowerCase()).toContain(CONTACT_TERM[name].toLowerCase());
  });

  it('🔴 F6 で消した計量カードを約束しない（定数）', () => {
    for (const effect of MERGE_EFFECTS) {
      expect(effect).not.toContain('計量カード');
    }
  });

  it.each(LOCALES)('🔴 %s: 画面に出る訳文も計量カードを約束しない', (name, dict) => {
    expect(String(dict[EFFECT_KEY]), name).not.toMatch(/計量カード|计量卡|weighing card/i);
  });
});

describe('canUseMergeWizard（統合ウィザードの入口は管理員だけ）', () => {
  it('ADMIN だけ true・操作員・未ログイン・未知の役割は false', () => {
    expect(canUseMergeWizard('ADMIN')).toBe(true);
    expect(canUseMergeWizard('OPERATOR')).toBe(false);
    expect(canUseMergeWizard(null)).toBe(false);
    expect(canUseMergeWizard(undefined)).toBe(false);
    expect(canUseMergeWizard('admin')).toBe(false);
  });

  it('顧客管理ページの統合ボタンは canMerge の中にしか無い（外すと操作員に 403 の入口が出る）', () => {
    const page = readFileSync(resolve(__dirname, '../pages/CustomerManagement.tsx'), 'utf8');
    // v10（裁定 170）: 行の統合は「⋯」の小窓の 1 項目
    const i = page.indexOf('setMergeTarget(menuCustomer)');
    expect(i).toBeGreaterThan(0);
    expect(page.slice(Math.max(0, i - 120), i)).toContain('{canMerge && (');
    expect(page).toContain('canUseMergeWizard(useAuthStore(s => s.role))');
  });
});
