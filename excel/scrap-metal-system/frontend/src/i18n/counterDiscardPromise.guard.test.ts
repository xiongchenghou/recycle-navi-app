import { describe, it, expect } from 'vitest';
import { jaJP } from './locales/ja-JP';
import { zhCN } from './locales/zh-CN';
import { enUS } from './locales/en-US';

/**
 * 🔴 受付の文言で「お客様の入力は残らない」と<b>無条件に</b>言わない（2026-09-25・#267 の後始末）。
 *
 * <p>#267（本番稼働）から、客が<b>署名した申告</b>は取消・期限切れ・「私ではありません」でも残る
 * （大王 09-25 03:01 の裁定）。消えるのは署名前の入力だけ。ところが PC の「取消して破棄」の確認文は
 * 「お客様が入力した内容は残りません」のまま —— 行為と文言が食い違っていた
 * （`guard-copy-must-follow-rule-change`: 口径を変えたら同じ画面の旧い約束も直す。テストが緑でも捕まらない）。</p>
 *
 * <p>だから受付（`counter*`）の文言で「残らない／保留しない／not be kept」の類を言うなら、
 * <b>同じ文の中で同意に触れる</b>こと（「同意して送信」の前は残らない・押した後は残る）。</p>
 *
 * <p>🔴 2026-09-26 13:3x（大王問答卡・Q-20260924-05 ②）で条件が「署名」から<b>「同意して送信」</b>へ変わった ——
 * 筆跡だけでは残らない。だから「署名済みの申告は残ります」は、今度は<b>逆向きの嘘</b>になる。</p>
 *
 * <p>⚠️ ボタン名「取消して破棄」（裁定 62-5a: 一時中断と取り違えないための名前）はここでは見ない ——
 * 受付そのものは本当に取り消される。中身の行方を約束しているのは確認文のほう。</p>
 */

/** 「入力は残らない」と約束する言い回し（受付の取消・期限切れ・私ではありません の文脈で使われる形） */
const DISCARD_PROMISE: Record<string, RegExp> = {
  'ja-JP': /残りません|残らない|残さない|破棄されます|消えます|消去されます/,
  'zh-CN': /不会保留|不保留|不会留下|会被删除|会被清空|会清空/,
  'en-US': /not be kept|won't be kept|will be (deleted|discarded|erased|lost)|is (deleted|discarded|erased)/i,
};

/** その約束に条件を付けている印: 「同意して送信」に触れていれば「押す前は残らない」と読める（2026-09-26） */
const SIGNATURE: Record<string, RegExp> = {
  'ja-JP': /同意して送信/,
  'zh-CN': /同意并提交/,
  'en-US': /agree and send/i,
};

function unconditionalDiscardPromises(tables: Record<string, Record<string, string>>): string[] {
  const hits: string[] = [];
  for (const [locale, table] of Object.entries(tables)) {
    for (const [key, value] of Object.entries(table)) {
      if (!key.startsWith('counter')) continue;
      if (DISCARD_PROMISE[locale].test(value) && !SIGNATURE[locale].test(value)) {
        hits.push(`${locale}:${key} = ${value}`);
      }
    }
  }
  return hits;
}

const LIVE = { 'ja-JP': jaJP, 'zh-CN': zhCN, 'en-US': enUS } as Record<string, Record<string, string>>;

describe('🔴 受付の文言は「入力は残らない」を無条件に約束しない（2026-09-26: 「同意して送信」済みの申告は残る）', () => {
  it('母数: 受付の文言が 3 言語とも実在する（空なら下の一本は自動的に緑になる）', () => {
    for (const table of Object.values(LIVE)) {
      expect(Object.keys(table).filter((k) => k.startsWith('counter')).length).toBeGreaterThan(100);
    }
  });

  it('受付の文言に、「同意して送信」に触れない「残らない」が無い', () => {
    const hits = unconditionalDiscardPromises(LIVE);
    expect(hits, `「同意して送信」済みの申告は残る。条件なしで「残らない」と言っている:\n${hits.join('\n')}`).toEqual([]);
  });

  it('取消の確認文は 3 言語とも「同意して送信」の前後を言い分ける', () => {
    for (const [locale, table] of Object.entries(LIVE)) {
      const confirm = table['counterStrip.cancelConfirm'];
      expect(confirm, locale).toMatch(SIGNATURE[locale]);
      expect(confirm, locale).toMatch(DISCARD_PROMISE[locale]);   // 押す前は残らない、は言い続ける
    }
  });

  it('その検出器は実際に赤くなる（変異 — #267 以前の確認文を戻して同じ関数へ通す）', () => {
    const before267 = {
      'ja-JP': 'この受付を取り消します。お客様が入力した内容は残りません。よろしいですか？',
      'zh-CN': '将取消这一单受付。客人已输入的内容不会保留。确定吗？',
      'en-US': 'Cancel this session. Anything the customer typed will not be kept. Continue?',
    } as const;
    for (const [locale, old] of Object.entries(before267)) {
      const mutated = { [locale]: { ...LIVE[locale], 'counterStrip.cancelConfirm': old } };
      const hits = unconditionalDiscardPromises(mutated);
      expect(hits, locale).toHaveLength(1);
      expect(hits[0]).toContain('counterStrip.cancelConfirm');
    }
    // 🔴 #267 の頃の確認文（「署名済みの申告は残ります」）も、いまは嘘なので当たる
    const era267 = {
      'ja-JP': 'この受付を取り消します。署名前の入力は残りません（署名済みの申告は残ります）。よろしいですか？',
      'zh-CN': '将取消这一单受付。签名前输入的内容不会保留（已签名的申报会保留）。确定吗？',
      'en-US': 'Cancel this session. Entries made before signing will not be kept (a signed declaration is kept). Continue?',
    } as const;
    for (const [locale, old] of Object.entries(era267)) {
      const hits = unconditionalDiscardPromises({ [locale]: { ...LIVE[locale], 'counterStrip.cancelConfirm': old } });
      expect(hits, locale).toHaveLength(1);
    }
    // 受付以外の画面の「破棄」は見ない（下書き・未保存の入力は本当に消える）
    expect(unconditionalDiscardPromises({ 'ja-JP': { 'ui.draft.discardTooltip': '入力は残りません' } })).toEqual([]);
    // 一時中断の「内容は残ります」は約束の向きが逆なので当たらない
    expect(DISCARD_PROMISE['ja-JP'].test(jaJP['counterStrip.suspendHint'])).toBe(false);
  });
});
