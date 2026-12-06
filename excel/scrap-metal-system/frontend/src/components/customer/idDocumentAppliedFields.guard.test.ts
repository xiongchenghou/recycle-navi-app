/**
 * 🔴 <b>読み取った証件の値は、前端のどこにも流れ出さない</b>（V96・2026-09-16）。
 *
 * <h2>この守衛は 2026-09-16 に意味が反転した</h2>
 *
 * <p>元は逆を守っていた ——「反映した項目は<b>顧客档の欄名</b>で出口を出る
 * （OCR 側の `docNo` のままにしない）」。反映が<b>顧客マスタを書いていた時代</b>は
 * 正しい守りで、2026-09-04 の監査（所見 7・high）で実際に事故を防いでいた。</p>
 *
 * <p>V96 で {@code applyOcr} は顧客マスタを 1 列も書かなくなった。理由は、
 * {@code customers.address} を仕入税額根拠 CSV がそのまま「住所」欄として出力しており、
 * <b>証件に書かれた住所が税理士（社外）へ出ていた</b>から（裁定 C-0 / G4b）。</p>
 *
 * <p>後端を塞いでも<b>前端に 2 本の抜け道</b>が残る:</p>
 * <ol>
 *   <li>反映した値を編集フォームへ流し込む → 人が「保存」を押した瞬間に
 *       <b>「人が打った値」の顔をして</b> {@code customers} へ着地する</li>
 *   <li>反映した氏名を伝票の控え（{@code customerName}）へ写す →
 *       {@code slips.customer_name} として保存され、<b>仕入記録 CSV の「仕入先」欄</b>で社外へ出る</li>
 * </ol>
 *
 * <p>どちらも後端からは見えない。だからここで<b>ソースを読んで</b>固定する。</p>
 *
 * <p>〔2026-09-27〕証件の値が主档へ入る出口は<b>後端に 2 本だけ</b>ある（大王の裁定・表 #352 で C-0 / G4b を覆した）:
 * 伝票の保存での自動転記（{@code CounterIdAutoTranscribeService}・氏名／住所／生年月日のみ）と、操作員が押す
 * 「申告として転記」（14-2）。どちらも後端が書き、前端は値を運ばない —— だから<b>この前端の守りはそのまま有効</b>。
 * 後端の出口の数と項目は {@code IdDocumentToMasterExitGuardTest} が固定する。</p>
 *
 * <p>⚠️ この試験を消さないこと。消すと、次の人が「反映してもフォームが更新されないバグ」
 * だと思って同期を書き戻す —— それが漏れの復活そのもの。</p>
 */
import { describe, expect, it } from 'vitest';

const files = import.meta.glob('/src/**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>;

function source(suffix: string): string {
  const key = Object.keys(files).find((k) => k.endsWith(suffix));
  if (!key) throw new Error(`ソースが見つからない: ${suffix}（走査 ${Object.keys(files).length} 件）`);
  return files[key]!;
}

/** ⚠️ コメントを外してから見る。この repo は注意書きに禁止形そのものを書く */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('証明書の値は前端の出口を出ない（V96）', () => {
  it('⚠️ 走査対象が実在している（恒真テストにしない）', () => {
    expect(Object.keys(files).length).toBeGreaterThan(50);
    expect(code(source('customer/OcrApplyPanel.tsx')).length).toBeGreaterThan(1000);
  });

  it('🔴 面は「終わった」だけを知らせる（読み取った値を引数で渡さない）', () => {
    const body = code(source('customer/OcrApplyPanel.tsx'));
    // 陽性対照: 反映の合図そのものは在る
    expect(body).toContain('onApplied(');
    // 本体: 引数を持たせない
    expect(body).toMatch(/onApplied\(\s*\)/);
    expect(body).not.toContain('onApplied(payload)');
    expect(body).not.toContain('ocrAppliedPatch');
  });

  // 「免許証の弾窓（IdDocumentDialog）は読み取った値を親へ返さない」の守衛は、弾窓そのものを
  // 大王 2026-10-06（Q-20261006-04）に削除したので外した。唯一の入口だった markOnly が空壳で、
  // 開く釦（顧客詳細の小札・免許証タブの「登録する」・顧客管理の「登録」）も一緒に拿掉した。
  // 値の流出を止める守衛は下の 3 つ（受け取り側・伝票画面・退役した変換関数）が引き続き持つ。

  it('🔴 受け取り側は編集フォームへ流し込まない（保存で customers へ着地する道）', () => {
    for (const suffix of ['pages/CustomerManagement.tsx', 'components/CustomerDetailModal.tsx']) {
      const body = code(source(suffix));
      expect(body, `${suffix} が反映値を受け取っている`).not.toContain('appliedFields');
      expect(body, `${suffix} が自分で変換している`).not.toContain('ocrAppliedPatch');
    }
  });

  it('🔴 伝票画面は読み取った氏名を控えへ写さない（slips.customer_name → 税理士 CSV）', () => {
    const body = code(source('components/SlipForm.tsx'));
    expect(body).toContain('handleIdDocApplied');   // 陽性対照: 後始末そのものは在る
    expect(body).not.toContain('ocrAppliedPatch');
    expect(body).not.toMatch(/patch\??\.docNo/);
    // 反映の後始末から顧客名を書き換える形そのものを名指しで禁じる
    expect(body).not.toMatch(/patch\??\.name/);
  });

  it('退役した変換関数が誰にも残っていない', () => {
    const offenders = Object.entries(files)
      .filter(([, text]) => code(text).includes('ocrAppliedPatch'))
      .map(([k]) => k);
    expect(offenders, `まだ使っている: ${offenders.join(', ')}`).toEqual([]);
  });
});
