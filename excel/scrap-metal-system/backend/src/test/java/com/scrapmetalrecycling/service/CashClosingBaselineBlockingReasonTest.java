package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.entity.OperatorCapability;
import com.scrapmetalrecycling.mapper.CashClosingRepository;
import com.scrapmetalrecycling.mapper.CashControlRepository;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.LocalDate;
import java.util.Collections;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.lenient;

/**
 * 初期設定を開始できない理由の文案（{@code baselineBlockingReason}）。
 *
 * <p>守るもの:</p>
 * <ul>
 *   <li><b>閉じている門を全部並べる</b> — 以前は最初の1門だけ返していたため、
 *       能力（CASH_FUND_MANAGE）が未付与の ADMIN に「管理者の初期設定を待っています」
 *       という誤導文案（自分が付与する側なのに誰かを待つ形）が出ていた</li>
 *   <li>各行に<b>出口</b>（次に何をするか）があること</li>
 *   <li>非 ADMIN には従来どおり権限のことしか言わない —
 *       初期設定の前提の内情を閲覧権限のない人に並べない</li>
 * </ul>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("CashClosingQueryService: 初期設定ブロック理由の全量列挙")
class CashClosingBaselineBlockingReasonTest {

    @Mock private CashClosingRepository closing;
    @Mock private CashControlRepository cash;
    @Mock private CurrentActorService currentActors;

    /** 月末日（初期設定が許される日） */
    private static final LocalDate MONTH_END = LocalDate.of(2026, 9, 30);
    /** 月中（月末日の門が閉じる日） */
    private static final LocalDate MID_MONTH = LocalDate.of(2026, 9, 15);

    private CashClosingQueryService service(boolean vbaWritesEnabled) {
        CashClosingQueryService s = new CashClosingQueryService(closing, cash, currentActors, null);
        ReflectionTestUtils.setField(s, "vbaWritesEnabled", vbaWritesEnabled);
        return s;
    }

    private CurrentActor admin(String... capabilities) {
        return new CurrentActor(1L, "makoto", "大王", "ADMIN", Set.of(capabilities));
    }

    private CurrentActor operator() {
        return new CurrentActor(2L, "yamada", "山田", "OPERATOR",
                Set.of(OperatorCapability.CASH_FUND_MANAGE));
    }

    /** 口座3行（rows.size() しか見ないので中身は null でよい） */
    private List<CashControlRepository.OverviewRow> threeAccounts() {
        return Collections.nCopies(3, null);
    }

    private void noCashFacts() {
        lenient().when(closing.countAnyCashFacts()).thenReturn(0L);
    }

    @Test
    @DisplayName("能力未付与の ADMIN には「待っています」ではなく付与の出口（操作員管理の詳細画面）を示す")
    void missingCapabilityNamesTheExit() {
        noCashFacts();
        String reason = service(false).baselineBlockingReason(admin(), MONTH_END, threeAccounts());

        assertThat(reason)
                .contains("CASH_FUND_MANAGE")
                .contains("操作員管理の詳細画面から付与してください");
        assertThat(reason)
                .as("誤導文案（自分が付与する側なのに誰かを待つ）が残っている")
                .doesNotContain("待っています");
    }

    @Test
    @DisplayName("複数の門が同時に閉じているときは全部を「／」で並べる — 1つずつ直して往復させない")
    void allClosedGatesAreListed() {
        lenient().when(closing.countAnyCashFacts()).thenReturn(5L);
        String reason = service(true).baselineBlockingReason(admin(), MID_MONTH, threeAccounts());

        assertThat(reason)
                .contains("CASH_FUND_MANAGE")                       // 能力
                .contains("SYNC_HEALTH_VBA_ENABLED=false")           // VBA
                .contains("既存の現金管理事実");                       // 現金事実
        assertThat(reason.split("／"))
                .as("3門が全部並ぶこと（最初の1門で打ち切らない）")
                .hasSize(3);
    }

    @Test
    @DisplayName("🔴 月末日は初期設定の条件ではない — 月中でも門として並べない（2026-09-01 大王の裁定）")
    void monthEndIsNotAGateAnyMore() {
        noCashFacts();
        // 月中（MID_MONTH）・能力あり・VBA 停止済み・現金事実なし = 全部満たしている状態
        String reason = service(false).baselineBlockingReason(
                admin(OperatorCapability.CASH_FUND_MANAGE), MID_MONTH, threeAccounts());

        // 「月末まで待て」と言わないこと。旧実装はここで「次回: 9月30日」を返し、
        // 9/1 に本番投入した日から 29 日間なにも始められなかった
        assertThat(reason)
                .doesNotContain("月末")
                .doesNotContain("次回:");
    }

    @Test
    @DisplayName("VBA の門は環境変数名（SYNC_HEALTH_VBA_ENABLED=false）まで書く — 出口のない警告にしない")
    void vbaGateNamesTheEnvVar() {
        noCashFacts();
        String reason = service(true).baselineBlockingReason(
                admin(OperatorCapability.CASH_FUND_MANAGE), MONTH_END, threeAccounts());

        assertThat(reason)
                .contains("SYNC_HEALTH_VBA_ENABLED=false")
                .contains("再起動");
    }

    @Test
    @DisplayName("現金事実・口座 fresh の門は従来の文案のまま")
    void cashFactsGateKeepsOriginalWording() {
        lenient().when(closing.countAnyCashFacts()).thenReturn(1L);
        String reason = service(false).baselineBlockingReason(
                admin(OperatorCapability.CASH_FUND_MANAGE), MONTH_END, threeAccounts());

        assertThat(reason)
                .isEqualTo("既存の現金管理事実があるため、初期設定の状態を管理者が確認してください。");
    }

    @Test
    @DisplayName("非 ADMIN の分岐は従来どおり — 権限のことしか言わない（内情を並べない）")
    void nonAdminBranchIsUnchanged() {
        lenient().when(closing.countAnyCashFacts()).thenReturn(5L);
        String reason = service(true).baselineBlockingReason(operator(), MID_MONTH, threeAccounts());

        assertThat(reason).isEqualTo("現金管理権限を持つ管理者の初期設定を待っています。");
        assertThat(reason).doesNotContain("SYNC_HEALTH_VBA_ENABLED");
    }

    @Test
    @DisplayName("全門が開いているのに理由を聞かれたら従来のフォールバック文案")
    void fallbackWhenNoGateExplains() {
        noCashFacts();
        String reason = service(false).baselineBlockingReason(
                admin(OperatorCapability.CASH_FUND_MANAGE), MONTH_END, threeAccounts());

        assertThat(reason).isEqualTo("現金口座の初期状態を確認できません。");
    }
}
