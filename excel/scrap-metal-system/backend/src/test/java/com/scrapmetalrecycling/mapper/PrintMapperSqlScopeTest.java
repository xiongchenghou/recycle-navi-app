package com.scrapmetalrecycling.mapper;

import org.apache.ibatis.annotations.Select;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 印刷系Mapper SQLの口径ガードテスト
 *
 * - スナップショット最新版は version 降順 LIMIT 1（再印刷はこれだけを読む）
 * - 印刷タスクの dedupe 照会は未処理（FAILED）のみ
 *
 * （旧 FieldOpsMapperSqlScopeTest。計量カード/一括精算の撤去（F6）に伴い
 *   印刷スナップショット系のガードだけを残した）
 */
@DisplayName("印刷系 Mapper SQL 口径ガードテスト")
class PrintMapperSqlScopeTest {

    private String sqlOf(Class<?> mapper, String methodName) {
        Method method = Arrays.stream(mapper.getDeclaredMethods())
                .filter(m -> m.getName().equals(methodName))
                .findFirst()
                .orElseThrow(() -> new AssertionError("メソッドが見つかりません: " + methodName));
        Select select = method.getAnnotation(Select.class);
        if (select != null) return String.join(" ", select.value());
        org.apache.ibatis.annotations.Update update =
                method.getAnnotation(org.apache.ibatis.annotations.Update.class);
        if (update != null) return String.join(" ", update.value());
        throw new AssertionError("@Select / @Update がありません: " + methodName);
    }

    @Test
    @DisplayName("SlipPrintSnapshotMapper: 最新版取得は version 降順 LIMIT 1")
    void latestSnapshotScope() {
        assertThat(sqlOf(SlipPrintSnapshotMapper.class, "findLatestBySlipId"))
                .contains("ORDER BY version DESC")
                .contains("LIMIT 1");
    }

    @Test
    @DisplayName("PrintTaskMapper: dedupe照会は未処理（FAILED）タスクのみ対象")
    void openTaskScope() {
        assertThat(sqlOf(PrintTaskMapper.class, "findOpenBySlipId"))
                .contains("status = 'FAILED'")
                .contains("LIMIT 1");
    }

    /**
     * 作廃時の自動クローズは <b>FAILED のものだけ</b>。この条件が落ちると COMPLETED
     * （＝実際に刷れた）まで CLOSED に書き換わり、「刷れた」という事実を失う。
     * 純 Mockito の verify では SQL 本体を守れない（条件を消しても全件緑になる）ため、
     * 兄弟メソッド findOpenBySlipId と同じく文字列で固定する。
     */
    @Test
    @DisplayName("PrintTaskMapper: 作廃の自動クローズは FAILED のみ・伝票単位")
    void autoCloseScope() {
        assertThat(sqlOf(PrintTaskMapper.class, "closeOpenTasksBySlipId"))
                .contains("status = 'CLOSED'")
                .contains("closed_reason = #{reason}")
                .contains("operator_name = #{operator}")
                .contains("slip_id = #{slipId}")
                .contains("AND status = 'FAILED'");
    }

    /**
     * 復元で戻すのは <b>自動クローズしたものだけ</b>。理由の一致条件が落ちると、
     * 人が「手書きで再発行済み」と判断して閉じたタスクまでキューに蘇る。
     */
    @Test
    @DisplayName("PrintTaskMapper: 復元で戻すのは自動クローズ分のみ（手動クローズは戻さない）")
    void reopenScope() {
        assertThat(sqlOf(PrintTaskMapper.class, "reopenAutoClosedTasksBySlipId"))
                .contains("status = 'FAILED'")
                .contains("slip_id = #{slipId}")
                .contains("AND status = 'CLOSED'")
                .contains("AND closed_reason = #{autoReason}");
    }

    @Test
    @DisplayName("自動クローズの理由文は復元の判定キー — 迂闊に変えない")
    void autoCloseReasonIsTheMatchKey() {
        assertThat(PrintTaskMapper.AUTO_CLOSED_ON_VOID).contains("作廃");
    }
}
