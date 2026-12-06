package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.TaxReportCustomerColumns.Columns;
import com.scrapmetalrecycling.util.TaxReportCustomerColumns.LedgerSnapshot;
import com.scrapmetalrecycling.util.TaxReportCustomerColumns.MasterValues;
import com.scrapmetalrecycling.util.TaxReportCustomerColumns.SlipFacts;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("税理士CSV の客 7 欄（便6 E-3・裁定 11-1）")
class TaxReportCustomerColumnsTest {

    private static final LedgerSnapshot LEDGER = new LedgerSnapshot(
            "山田 太郎", "神奈川県横浜市西区１-２-３", "会社員", "045-111-2222", "INDIVIDUAL");
    private static final MasterValues MASTER = new MasterValues(
            "山田 太郎（現在）", "2200004", "東京都新宿区９-９", "090-9999-8888", "CORPORATE");
    private static final SlipFacts SLIP = new SlipFacts("山田 太郎", "INDIVIDUAL", "PROVIDED", null);

    @Nested
    @DisplayName("控えが在るとき")
    class WithLedger {
        @Test
        @DisplayName("🔴 住所・電話・職業は<b>台帳の凍結値</b>を出す（主档を後から直しても動かない）")
        void prefersFrozenSnapshot() {
            Columns c = TaxReportCustomerColumns.of(LEDGER, MASTER, SLIP);
            assertThat(c.address()).isEqualTo("神奈川県横浜市西区１-２-３");
            assertThat(c.phone()).isEqualTo("045-111-2222");
            assertThat(c.occupation()).isEqualTo("会社員");
            assertThat(c.name()).isEqualTo("山田 太郎");
        }

        @Test
        @DisplayName("郵便番号だけは台帳に欄が無いので主档現値。その印が情報提供状況へ付く")
        void postalAlwaysComesFromMaster() {
            Columns c = TaxReportCustomerColumns.of(LEDGER, MASTER, SLIP);
            assertThat(c.postalCode()).isEqualTo("2200004");
            assertThat(c.infoProvision()).isEqualTo("申告済（主档現値）");
        }

        @Test
        @DisplayName("郵便番号が主档にも無ければ、印は付かない（余計な注記を出さない）")
        void noMarkWhenNothingCameFromMaster() {
            MasterValues noPostal = new MasterValues("山田", null, "東京", "090", "CORPORATE");
            Columns c = TaxReportCustomerColumns.of(LEDGER, noPostal, SLIP);
            assertThat(c.postalCode()).isEmpty();
            assertThat(c.infoProvision()).isEqualTo("申告済");
        }
    }

    @Nested
    @DisplayName("控えが無いとき（Excel 経由など）")
    class WithoutLedger {
        @Test
        @DisplayName("主档の現在値で埋め、<b>主档現値</b>と明記する")
        void fallsBackAndSaysSo() {
            MasterValues master = new MasterValues("山田", null, "東京都新宿区９-９", "090-9999-8888", null);
            Columns c = TaxReportCustomerColumns.of(null, master,
                    new SlipFacts("山田", null, "EXCEL", null));
            assertThat(c.address()).isEqualTo("東京都新宿区９-９");
            assertThat(c.phone()).isEqualTo("090-9999-8888");
            assertThat(c.infoProvision()).isEqualTo("Excel経由・未確認（主档現値）");
        }

        @Test
        @DisplayName("職業は主档に置き場所が無いので空のまま（勝手に埋めない）")
        void occupationStaysEmpty() {
            Columns c = TaxReportCustomerColumns.of(null, MASTER, SLIP);
            assertThat(c.occupation()).isEmpty();
        }

        @Test
        @DisplayName("顧客も無い伝票でも落ちない")
        void survivesWithoutAnything() {
            Columns c = TaxReportCustomerColumns.of(null, null, new SlipFacts("名無し", null, null, null));
            assertThat(c.name()).isEqualTo("名無し");
            assertThat(c.address()).isEmpty();
            assertThat(c.infoProvision()).isEmpty();
        }
    }

    @Nested
    @DisplayName("情報提供状況")
    class InfoProvision {
        @Test
        @DisplayName("🔴 引いた便だけ割合を書く（未提供でも引かない便が在る・裁定 44-3）")
        void rateOnlyWhenDeducted() {
            Columns deducted = TaxReportCustomerColumns.of(LEDGER, null,
                    new SlipFacts("山田", null, "NOT_PROVIDED", 80));
            assertThat(deducted.infoProvision()).isEqualTo("未提供・経過措置80%");

            Columns notDeducted = TaxReportCustomerColumns.of(LEDGER, null,
                    new SlipFacts("山田", null, "NOT_PROVIDED", null));
            assertThat(notDeducted.infoProvision()).isEqualTo("未提供");
        }

        @Test
        @DisplayName("買家・登録番号持ちは「対象外」")
        void notApplicable() {
            Columns c = TaxReportCustomerColumns.of(LEDGER, null,
                    new SlipFacts("山田", null, "NOT_APPLICABLE", null));
            assertThat(c.infoProvision()).isEqualTo("対象外");
        }

        @Test
        @DisplayName("知らない値は空で出す（生の英字を税理士へ見せない）")
        void unknownStatusIsEmpty() {
            Columns c = TaxReportCustomerColumns.of(LEDGER, null,
                    new SlipFacts("山田", null, "WAT", null));
            assertThat(c.infoProvision()).isEmpty();
        }
    }

    @Nested
    @DisplayName("顧客区分")
    class Kind {
        @Test
        @DisplayName("台帳 → 伝票 → 主档 の順に見る")
        void prefersLedgerThenSlip() {
            assertThat(TaxReportCustomerColumns.of(
                    new LedgerSnapshot("社", null, null, null, "CORPORATE"), MASTER, SLIP).customerKind())
                    .isEqualTo("法人");
            assertThat(TaxReportCustomerColumns.of(null, MASTER,
                    new SlipFacts("山田", "INDIVIDUAL", null, null)).customerKind())
                    .isEqualTo("個人");
            assertThat(TaxReportCustomerColumns.of(null, MASTER,
                    new SlipFacts("山田", null, null, null)).customerKind())
                    .isEqualTo("法人");   // 主档の customerKind
        }

        @Test
        @DisplayName("🔴 どこにも無ければ<b>空</b>。推定して「個人」と書かない")
        void neverGuesses() {
            Columns c = TaxReportCustomerColumns.of(null,
                    new MasterValues("山田", null, null, null, null),
                    new SlipFacts("山田", null, null, null));
            assertThat(c.customerKind()).isEmpty();
        }
    }
}
