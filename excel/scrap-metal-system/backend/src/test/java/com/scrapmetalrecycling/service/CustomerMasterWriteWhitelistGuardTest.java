package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 顧客主档（customers）への書き込み口の<b>全数台帳</b>（大王 2026-10-08 晩・⑦／A 審 6 条の 2）。
 *
 * <p>10-04 裁定「PC が選んだ老客の主档を<b>暗黙に</b>書き換えない」を守るため、main のコードで customers を書く
 * 可能性のあるファイルを理由つきで列挙する。<b>新しい書き込み口を足した人は、ここへ理由を書かないと赤になる</b>
 * （＝開単・受付に暗黙の書き込みが紛れ込まない）。氏名・住所・電話をユーザーの「押した保存」以外で書く道は、
 * 下の理由に「自動」と明記されているものだけ（証件の自動転記・申告の空欄補完・VBA 新規作成・統合）。</p>
 */
class CustomerMasterWriteWhitelistGuardTest {

    /** customers を書く（または書き得る）パターン */
    private static final Pattern WRITE = Pattern.compile(
            "UPDATE customers|INSERT INTO customers|customerMapper\\.(updateById|update\\(|insert)|customers\\.(update|create)\\("
                    + "|customerService\\.(update|create)\\(|fillDeclaredFields\\(|updateContactInfo\\(|applyIdDocumentFill\\(");

    private static final Map<String, String> ALLOWED = new TreeMap<>(Map.ofEntries(
            Map.entry("demo/DemoSeeder.java", "演示套件の種まき（DEMO_MODE=true かつ空の DB のときだけ・架空のお客様を作る。本番では DEMO_MODE を設定しないので走らない）"),
            Map.entry("controller/CustomerController.java", "客户管理の編集・新規（操作員が押した保存）／declared-fields（受付の申告を主档の空欄だけへ。上書きしない）／車牌補完（expected 付き）"),
            Map.entry("mapper/CustomerMergeMapper.java", "顧客統合（CustomerMergeService から呼ぶだけ）: 口コミのお願いの回数を足し最後の時刻は遅いほう・統合元は 0 へ（大王 11-14 卡答 Q2）。氏名・住所・電話は書かない"),
            Map.entry("mapper/CustomerMapper.java", "取引統計・車号・アーカイブ列などの SQL（氏名・住所・電話の @Update は無い）"),
            Map.entry("service/CounterContactCorrectionService.java", "⑦ 受付の「客户资料」弹窗：操作員が押した保存（氏名・住所・電話）。訂正層に同時に残す"),
            Map.entry("service/CounterDocumentCustomerChoiceService.java", "10-03 PC が明示選択した「最終の本単表示名」・証明書採用（明示操作）"),
            Map.entry("service/CustomerIdDocumentFillService.java", "E 証明書補全老档（2026-10-10）：操作員が並べて確認し、客の同意（customerConsent）を取って押した転記だけ（氏名・住所・生年月日・証明書番号。マイナンバーは番号不可）"),
            Map.entry("service/CounterIdAutoTranscribeService.java", "【自動】09-27 証明書で一意に確かめた個人客の氏名・住所・生年月日（客が確認した値。⑦の訂正層が優先）／電話・職業の空欄補完"),
            Map.entry("service/CounterSessionService.java", "テストの回の印（is_test）だけ。氏名・住所・電話は書かない"),
            Map.entry("service/CustomerDocumentResolutionService.java", "09-29 以前のお客様を証明書で補う（操作員が「同じ方」を押したときの全名化）／is_test"),
            Map.entry("service/CounterInvoiceConfirmService.java", "屋号 PR（裁定 171〔仮番〕）: 客が iPad で登録番号に答えた記録（invoice_registration_confirmed_number／answer／answered_at）だけ。番号・氏名・区分は書かない"),
            Map.entry("service/CounterReviewAskService.java", "裁定 280〔仮番〕口コミのお願いの回数と時刻（google_review_full_count／google_review_last_full_at）だけ。iPad が 3 秒出した時に 1 回。氏名・住所・電話は書かない"),
            Map.entry("service/CounterPendingIdentityService.java", "P0 A（大王 2026-10-10）: 署名後に PC が「新しいお客様」を選んだときの新規作成の is_test だけ。「同じ方」では主档を書かない（10-04 裁定 A）"),
            Map.entry("service/CustomerIdDocumentIntakeService.java", "証明書写しの渡し済み標記（id_document_copied_*）だけ"),
            Map.entry("service/CustomerIdDocumentService.java", "証明書写しの標記・「申告として転記」（操作員が押した）"),
            Map.entry("service/CustomerMergeService.java", "顧客統合（理由必須・不可撤回・操作員が実行）"),
            Map.entry("service/CustomerDormancyService.java", "【明示・ADMIN】老客の休眠（V149・大王 2026-10-13）。dormant_at／dormant_batch_id だけを書く（名前・住所・車号などの主档の値は触らない）。実行は控え表＋行数照合つきで、戻しは一括。手動の休眠／解除も ADMIN"),
            Map.entry("service/DuplicateCustomerWorkbenchService.java", "【明示・ADMIN】重複客户工作台（大王 10-10「合，往死合」）。管理員が groupKey つきで承認した組だけを "
                    + "POST /customers/duplicates/execute で実行（定時なし・自動なし）。合併は CustomerMergeService を呼ぶだけ。残す档案の空欄を統合元の値で補い、"
                    + "管理員が勾選した項目だけ統合元の値で上書きする（旧名は former_identities）。退役行は一意索引に当たる車号だけ外す（実行前の控え表・customer_merges に元の値が残る）"),
            Map.entry("service/CustomerService.java", "顧客 CRUD の本体（旧名の留痕・former_identities・customer_events はここ）"),
            Map.entry("service/SamePlateSurnameMergeService.java", "【明示・ADMIN】Q-14 同車号の「姓だけ」档案を全名の老档案へ合併（大王が承認した組だけを "
                    + "POST /customers/merge/same-plate-surname/execute で実行・定時なし）。残す档案の氏名・かな・車牌を全名側へ、住所・電話は空欄だけ埋める／"
                    + "合併元の退役行は一意索引に当たる車号だけ外す（実行前の控え表・customer_merges・former_identities に元の値が残る）"),
            Map.entry("service/UnattachedScanService.java", "【明示・操作員】データ健康「この方に紐付け」：受付で PC が選んだ客へ証明書を挂け、主档が姓だけ"
                    + "（証明書はその姓の全名）なら氏名だけを全名へ（大王 2026-10-12 問答卡「当同一人，名字补成全名」）。住所・電話は書かない"),
            Map.entry("service/SalesInspectionService.java", "【明示・ADMIN】売鉄記録の買主条件：管理員が押した締め日・支払日（sales_closing_day／sales_payment_day）だけ。氏名・住所・電話は書かない"),
            Map.entry("service/SlipCustomerCorrectionService.java", "開単の「✎ 修正」（大王 2026-10-27）：操作員が勾選して押した欄（氏名・住所・電話）だけ。旧値は customer_events（SLIP_CORRECTION）・証件の原文は不変・印刷済みの伝票は 409"),
            Map.entry("service/SlipService.java","【自動】VBA 同期／Web 保存での新規顧客作成と取引統計（既存の氏名・住所・電話は上書きしない）")));

    @Test
    void everyCustomerMasterWriterIsListedWithAReason() throws IOException {
        Path root = Path.of("src/main/java/com/scrapmetalrecycling");
        TreeSet<String> found = new TreeSet<>();
        int scanned = 0;
        try (Stream<Path> files = Files.walk(root)) {
            for (Path p : files.filter(f -> f.toString().endsWith(".java")).toList()) {
                scanned++;
                if (WRITE.matcher(Files.readString(p)).find()) found.add(root.relativize(p).toString());
            }
        }
        // 母数と陽性対照: 走査が空振りしていない・既知の書き口を拾えている
        assertThat(scanned).isGreaterThan(300);
        assertThat(found).contains("service/CustomerService.java", "service/CounterContactCorrectionService.java");
        assertThat(found).as("customers を書くファイルが台帳と一致しない。新しい書き口は ALLOWED に理由つきで足すこと（暗黙の主档更新の防止）")
                .containsExactlyInAnyOrderElementsOf(ALLOWED.keySet());
        assertThat(ALLOWED.values()).allSatisfy(reason -> assertThat(reason).isNotBlank());
    }

    @Test
    void theContactCorrectionNeverTouchesTheSignedDeclarationOrTheIdDocumentRows() throws IOException {
        String src = Files.readString(Path.of("src/main/java/com/scrapmetalrecycling/service/CounterContactCorrectionService.java"));
        String code = src.replaceAll("(?s)/\\*.*?\\*/", "").replaceAll("//[^\n]*", "");
        // 客が署名した申告・証件の行は書かない（UPDATE は display_json だけ）
        assertThat(code).doesNotContain("submitted_json=").doesNotContain("customer_id_documents");
        assertThat(code).contains("UPDATE counter_sessions SET display_json=?");
    }
}
