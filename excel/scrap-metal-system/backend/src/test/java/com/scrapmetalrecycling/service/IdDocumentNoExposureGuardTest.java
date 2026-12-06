package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 {@code customers.id_document_no}（証件番号の全号）が<b>対外出力（税理士 CSV・本人確認書・台帳の控え・伝票 PDF）へ出ない</b>ことの全数台帳
 * （E「証件補全老档」2026-10-10・A 審 P1-③）。この列に触れてよいファイルを列挙し、新しい読み口が増えたら赤にする。
 * 出力系（Tax*／Pdf*／Honnin*／Ledger*／Export*）が入ったら必ず赤になる。
 */
class IdDocumentNoExposureGuardTest {
    private static final Pattern P = Pattern.compile("(?i)iddocumentno|id_document_no");
    /** 顧客管理画面の DTO・顧客サービス・証件サービス・マスキング。出力系は 1 つも無い */
    private static final Set<String> ALLOWED = Set.of(
            "controller/CustomerIdDocumentController.java", "dto/CustomerDTO.java", "dto/CustomerDetailDTO.java",
            "entity/Customer.java", "entity/OperatorProfile.java", "service/CounterIdAutoTranscribeService.java",
            "service/CustomerIdDocumentFillService.java", "service/CustomerIdDocumentService.java", "service/CustomerMergeService.java",
            // 重複客户工作台: 合併で持ち込まれた証件番号の変化を、事件へは IdDocumentMask の伏せ字だけで残す（全号は残さない）
            "service/DuplicateCustomerWorkbenchService.java",
            // 変更履歴の読み取り専用口: customer_events の from/to を返すだけ。証件番号は書き込み側（applyIdDocumentFill・工作台）が
            // IdDocumentMask で伏せ字にした値で、ここは全号に触れない（コメントに項目名 idDocumentNo が出るだけ）
            "service/CustomerChangeHistoryService.java",
            // C「顔で客を探す」（V217〔仮番〕）: PC の候補カードへ出すのは last4() の下 4 桁だけ（マイナンバーは一字も出さない）。
            // 全号は応答にも記録にも残さない。印刷・CSV など出力系ではない
            "service/face/CounterFaceSearchService.java",
            "service/CustomerService.java", "service/IdDocumentOcrClient.java", "service/IdDocumentOcrService.java", "util/IdDocumentMask.java");

    @Test
    void onlyTheCustomerScreenSideTouchesTheFullIdDocumentNumber() throws IOException {
        Path root = Path.of("src/main/java/com/scrapmetalrecycling");
        TreeSet<String> found = new TreeSet<>();
        int scanned = 0;
        try (Stream<Path> files = Files.walk(root)) {
            for (Path p : files.filter(f -> f.toString().endsWith(".java")).toList()) {
                scanned++;
                if (P.matcher(Files.readString(p)).find()) found.add(root.relativize(p).toString());
            }
        }
        assertThat(scanned).isGreaterThan(300);
        assertThat(found).contains("service/CustomerService.java");   // 陽性対照
        assertThat(found).as("証明書番号の全号に触れるファイルが台帳と違う。出力系なら漏洩口になる")
                .containsExactlyInAnyOrderElementsOf(ALLOWED);
        assertThat(found).noneMatch(f -> f.matches(".*/(Tax|Pdf|Honnin|Ledger|Export|SlipLegalLedger)[A-Za-z]*\\.java"));
    }
}
