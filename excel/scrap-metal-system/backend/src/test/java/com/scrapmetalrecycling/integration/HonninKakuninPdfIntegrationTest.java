package com.scrapmetalrecycling.integration;

import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfName;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.colors.Color;
import com.itextpdf.kernel.pdf.canvas.parser.EventType;
import com.itextpdf.kernel.pdf.canvas.parser.PdfCanvasProcessor;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import com.itextpdf.kernel.pdf.canvas.parser.data.IEventData;
import com.itextpdf.kernel.pdf.canvas.parser.data.TextRenderInfo;
import com.itextpdf.kernel.pdf.canvas.parser.listener.IEventListener;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.service.HonninKakuninPdfService;
import com.scrapmetalrecycling.service.SlipLegalLedgerService;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.imageio.ImageIO;
import javax.sql.DataSource;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.text.Normalizer;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 本人確認書（本人確認記録 兼 取引記録・A4 1 枚）—— 大王 2026-09-26 11:3x 確定の草稿 B。
 *
 * <p>刷った PDF から文字を抜いて、法が要る欄が<b>実際に紙に載っているか</b>を見る。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("本人確認書の紙（実 DB・刷った中身を読む）")
class HonninKakuninPdfIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("honnin_pdf_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private SlipLegalLedgerService ledger;
    private HonninKakuninPdfService pdf;
    private long customerId;
    private long slipId;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        // 1 本の接続（本番は連接池＋取引で同じ接続）—— 追記の「誰が」（app.ledger_changed_by）をトリガーへ届かせる
        jdbc = new JdbcTemplate(new org.springframework.jdbc.datasource.SingleConnectionDataSource(
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword(), true));
    }

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM slip_legal_ledger_changes");
        jdbc.update("DELETE FROM slip_legal_ledger");
        jdbc.update("DELETE FROM counter_signatures");
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM counter_devices");
        jdbc.update("DELETE FROM customer_id_document_intake");
        jdbc.update("DELETE FROM slip_items");
        jdbc.update("DELETE FROM slips");
        jdbc.update("DELETE FROM customer_contacts");
        jdbc.update("DELETE FROM customers");
        jdbc.update("DELETE FROM company_settings");
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO company_settings (company_name, address, antique_dealer_license_no, "
                + " metal_scrap_notification_no, updated_at) VALUES ('架空リサイクル株式会社', '架空県架空市 9-9', "
                + " '第111122223333号', '第44445555号', ?)", now);
        customerId = jdbc.queryForObject(
                "INSERT INTO customers (region, plate_no, name, address, customer_kind, created_at, updated_at) "
                        + "VALUES ('架空','8888','架空 太郎','架空県架空市平和町 1-2-3','INDIVIDUAL',?,?) RETURNING id",
                Long.class, now, now);
        slipId = jdbc.queryForObject(
                "INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, plate_no, operator_name, "
                        + " total_net_weight, total_amount, tax_amount, slip_type, status, payment_method, created_at) "
                        + "VALUES (90601, ?, ?, '架空 太郎', '8888', '架空 操作員', 41.9, 63420, 5765, "
                        + " 'PURCHASE', 'PRINTED', 'CASH', ?) RETURNING id",
                Long.class, LocalDateTime.of(2026, 9, 26, 10, 32), customerId, now);
        jdbc.update("INSERT INTO slip_items (slip_id, line_no, product_name, category, net_weight, unit_price, amount) "
                + "VALUES (?, 1, '上銅', '銅類', 12.4, 1500, 18600)", slipId);
        ledger = new SlipLegalLedgerService(jdbc);
        pdf = new HonninKakuninPdfService(jdbc);
    }

    @Test void emptyOccupationIsBlankAndARealValueStillPrints() throws Exception {
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        jdbc.update("UPDATE slip_legal_ledger SET counterparty_occupation='架空職業' WHERE slip_id=?",slipId);
        String known=text(pdf.render(slipId,"合成印刷者").pdf());
        jdbc.update("UPDATE slip_legal_ledger SET counterparty_occupation=NULL WHERE slip_id=?",slipId);
        String blank=text(pdf.render(slipId,"合成印刷者").pdf());
        // An occupation change remains in the mandatory append-only audit section. Inspect the profile body.
        assertThat(known).contains("架空職業");
        assertThat(blank.split("追記欄",2)[0]).doesNotContain("架空職業").contains("職業");
        assertThat(blank.split("未取得",-1)).hasSameSizeAs(known.split("未取得",-1));
    }

    @Test
    @DisplayName("🔴 受付を通った取引: 法が要る欄が全部紙に載り、証明書と署名の画像が入る")
    void counterTransactionPrintsEverythingTheLawAsksFor() throws Exception {
        long intake = intake("運転免許証", "123456789012", "1980-04-01");
        session(intake);
        signature();
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");

        HonninKakuninPdfService.Printed out = pdf.render(slipId, "架空 印刷者");

        String text = text(out.pdf());
        assertThat(text).contains("本人確認記録");
        assertThat(text).contains("90601");
        // 2026-12-01 大王「废话删掉」: 指で署名しても方式の自己判定・入力の種類・指示文を刷らない
        assertThat(text).doesNotContain("当たらない").doesNotContain("入力：").doesNotContain("ある時は")
                .doesNotContain("読ませていない").doesNotContain("番号は載せない").doesNotContain("規15③十");
        assertThat(text).contains("2026年9月26日 10:32");
        assertThat(text).contains("上銅");
        assertThat(text).contains("63,420");
        assertThat(text).contains("現金");
        assertThat(text).contains("架空 太郎");
        assertThat(text).contains("架空県架空市平和町 1-2-3");
        assertThat(text).contains("昭和55年4月1日").contains("46歳");
        assertThat(text).contains("運転免許証").contains("123456789012");
        assertThat(text).contains("第111122223333号").contains("第44445555号");
        assertThat(text).contains("架空 印刷者");
        assertThat(images(out.pdf())).as("証明書（表）と署名の 2 枚").isEqualTo(2);
        assertThat(out.intakeId()).isEqualTo(intake);
        assertThat(pages(out.pdf())).isEqualTo(1);
    }

    @Test
    @DisplayName("🔴 電話: 台帳に凍結した電話を相手方の欄に刷る・無ければ「未取得」（作らない）—— 大王 2026-11-21")
    void phonePrintsFromTheLedgerAndSaysWhenMissing() throws Exception {
        long intake = intake("運転免許証", "123456789012", "1980-04-01");
        session(intake);
        signature();
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        jdbc.update("UPDATE slip_legal_ledger SET counterparty_phone = '090-0000-1234' WHERE slip_id = ?", slipId);
        byte[] known = pdf.render(slipId, "架空 印刷者").pdf();
        String body = text(known).split("追記欄", 2)[0];
        assertThat(body).contains("電話").contains("090-0000-1234");
        assertThat(body).as("個人も「別名義の使用」欄（金属盗 規8）を刷る").contains("別名義の使用");
        assertThat(pages(known)).as("電話を足しても A4 1 枚").isEqualTo(1);

        jdbc.update("UPDATE slip_legal_ledger SET counterparty_phone = NULL WHERE slip_id = ?", slipId);
        String missing = text(pdf.render(slipId, "架空 印刷者").pdf()).split("追記欄", 2)[0];
        assertThat(missing).contains("電話").doesNotContain("090-0000-1234");
        assertThat(missing.split("未取得", -1).length).as("電話が無いと「未取得」が 1 つ増える")
                .isEqualTo(body.split("未取得", -1).length + 1);
        byte[] missingPdf = pdf.render(slipId, "架空 印刷者").pdf();
        assertThat(text(missingPdf).split("※未取得", -1).length).as("増えた「未取得」は ※ 付きの太字（埋まったように見せない・赤は使わない）")
                .isEqualTo(text(known).split("※未取得", -1).length + 1);
    }

    @Test
    @DisplayName("🔴 車両ナンバー: 上の枠と「1. 取引」に車牌を刷る（大王 2026-12-04「本人确认书怎么会不带车号」・草稿 BJvgwXZ3）")
    void platePrintsOnTheRecord() throws Exception {
        jdbc.update("UPDATE slips SET plate_region='横浜', plate_class='500', plate_kana='あ' WHERE id=?", slipId);
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        byte[] out = pdf.render(slipId, "架空 印刷者").pdf();
        String body = text(out).split("追記欄", 2)[0];
        assertThat(body).contains("車両ナンバー");
        assertThat(body.split("横浜 500 あ 8888", -1).length).as("上の枠と 1. 取引 の 2 か所").isEqualTo(3);
        assertThat(pages(out)).isEqualTo(1);
    }

    @Test
    @DisplayName("車番だけの伝票（Excel 由来など）は番号だけ刷る・何も無ければ未取得")
    void plateLineJoinsWhatExists() {
        assertThat(HonninKakuninPdfService.plateLine("横浜", "500", "あ", "1234")).isEqualTo("横浜 500 あ 1234");
        assertThat(HonninKakuninPdfService.plateLine(null, " ", null, "8888")).isEqualTo("8888");
        assertThat(HonninKakuninPdfService.plateLine(null, null, null, null)).isEqualTo("未取得");
    }

    @Test
    @DisplayName("🔴 省墨（大王 2026-12-04「别设计这么多带色彩的区域」）: 塗りつぶしの面は 0・色の字も 0（黒と灰だけ）")
    void noFilledAreasAndNoColour() throws Exception {
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");   // 写し・署名なし＝※の欄が出る版
        byte[] out = pdf.render(slipId, "架空 印刷者").pdf();
        int[] fills = {0};
        StringBuilder coloured = new StringBuilder();
        IEventListener listener = new IEventListener() {
            @Override public void eventOccurred(IEventData data, EventType type) {
                if (data instanceof com.itextpdf.kernel.pdf.canvas.parser.data.PathRenderInfo p
                        && (p.getOperation() & com.itextpdf.kernel.pdf.canvas.parser.data.PathRenderInfo.FILL) != 0) {
                    fills[0]++;
                }
                if (data instanceof TextRenderInfo t && !neutral(t.getFillColor())) coloured.append(t.getText());
            }
            @Override public Set<EventType> getSupportedEvents() { return Set.of(EventType.RENDER_TEXT, EventType.RENDER_PATH); }
        };
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(out)))) {
            new PdfCanvasProcessor(listener).processPageContent(doc.getPage(1));
        }
        assertThat(fills[0]).as("見出しの帯・灰の格を塗らない").isZero();
        assertThat(coloured.toString()).as("赤字・青みの灰を使わない").isEmpty();
        assertThat(text(out)).contains("※署名なし").contains("※証明書画像なし");
    }

    private static boolean neutral(Color c) {
        float[] v = c == null ? null : c.getColorValue();
        if (v == null || v.length < 3) return true;
        return Math.abs(v[0] - v[1]) < 0.01f && Math.abs(v[1] - v[2]) < 0.01f;
    }

    @Test
    @DisplayName("🔴 マイナンバーカードの番号は紙に出ない（台帳に何か入っていても出さない）")
    void neverPrintsAMyNumber() throws Exception {
        long intake = intake("マイナンバーカード", null, "1980-04-01");
        session(intake);
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        // 万一どこかの経路で入ってしまっても、刷る段で落とす（二重の守り）
        jdbc.update("UPDATE slip_legal_ledger SET frozen_id_doc_no = '999988887777', id_doc_type = 'マイナンバーカード' "
                + "WHERE slip_id = ?", slipId);

        String text = text(pdf.render(slipId, "架空 印刷者").pdf());
        assertThat(text).contains("マイナンバーカード");
        assertThat(text).doesNotContain("999988887777");
    }

    @Test
    @DisplayName("受付を通っていない取引（Excel 経由）: 画像なし・確認の方法は「記録なし」と正直に刷る")
    void excelTransactionSaysWhatIsMissing() throws Exception {
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.EXCEL, "Excel 同期");

        HonninKakuninPdfService.Printed out = pdf.render(slipId, "架空 印刷者");

        String text = text(out.pdf());
        assertThat(text).contains("証明書画像なし");
        assertThat(text).contains("記録なし");
        assertThat(images(out.pdf())).isZero();
        assertThat(out.intakeId()).isNull();
    }

    @Test
    @DisplayName("🔴 裁定 92: 本人確認書の確認の方法に「未確認・要補完」が出る")
    void forcedPrintMarkerPrintsOnTheRecord() throws Exception {
        jdbc.update("UPDATE slips SET transaction_profile_choice = ? WHERE id = ?", "{\"generatedBy\":\"FORCED_PRINT\"}", slipId);
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        // ⚠️ 中点を挟んで比べない（Noto CJK の ToUnicode は「・」を U+2027 で返す）
        assertThat(text(pdf.render(slipId, "架空 印刷者").pdf())).contains("未確認").contains("要補完").contains("署名なしで強制印刷");

        session(intake("運転免許証", "123456789012", "1980-04-01"));
        signature();
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        assertThat(jdbc.queryForObject("SELECT check_reason_text FROM slip_legal_ledger WHERE slip_id = ?", String.class, slipId))
                .as("署名が在る便は「署名なし」と書かない（新しく書く行だけ）").startsWith("未確認・要補完").contains("署名ありで強制印刷");
    }

    @Test
    @DisplayName("大王 11-05: 本人確認書にも台帳と同じ伝票の状態が出る（普通の買取は何も足さない）")
    void slipStatePrintsNextToTheSlipNumber() throws Exception {
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        assertThat(text(pdf.render(slipId, "架空 印刷者").pdf())).doesNotContain("作廃").doesNotContain("未印刷").doesNotContain("売却");
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", slipId);
        assertThat(text(pdf.render(slipId, "架空 印刷者").pdf())).contains("(作廃)");
        jdbc.update("UPDATE slips SET status = 'SAVED' WHERE id = ?", slipId);
        assertThat(text(pdf.render(slipId, "架空 印刷者").pdf())).contains("(未印刷)");
    }

    @Test
    @DisplayName("🔴 追記欄: 台帳を直した記録（日時・誰・何を）が並ぶ")
    void changeHistoryIsListed() throws Exception {
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        jdbc.update("UPDATE customers SET address = '架空県架空市緑町 4-5-6' WHERE id = ?", customerId);
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 修正者");

        String text = text(pdf.render(slipId, "架空 印刷者").pdf());
        assertThat(text).contains("架空 修正者");
        assertThat(text).contains("架空県架空市平和町 1-2-3").contains("架空県架空市緑町 4-5-6");
    }

    @Test
    @DisplayName("会社の番号が未設定なら「未設定」と刷る（埋まったように見せない）")
    void unsetLicenseNumbersAreSaidToBeUnset() throws Exception {
        jdbc.update("UPDATE company_settings SET antique_dealer_license_no = NULL, metal_scrap_notification_no = NULL");
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");

        assertThat(text(pdf.render(slipId, "架空 印刷者").pdf())).contains("未設定");
    }

    @Test
    @DisplayName("台帳に載っていない伝票は 404")
    void slipNotInTheLedgerIsNotFound() {
        assertThatThrownBy(() -> pdf.render(slipId, "架空 印刷者")).isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    @DisplayName("和暦と年齢: 取引の日で数える（今日ではない）")
    void warekiAndAge() {
        assertThat(HonninKakuninPdfService.birthLine(LocalDate.of(1980, 4, 1), LocalDate.of(2026, 3, 31)))
                .isEqualTo("昭和55年4月1日（45歳）");
        assertThat(HonninKakuninPdfService.birthLine(LocalDate.of(1990, 1, 8), LocalDate.of(2026, 9, 26)))
                .isEqualTo("平成2年1月8日（36歳）");
        assertThat(HonninKakuninPdfService.birthLine(null, LocalDate.of(2026, 9, 26))).isEqualTo("未取得");
    }

    /* ───────── A の査読（2026-09-26）で足した 3 項 ───────── */

    @Test
    @DisplayName("🔴 法人: 来店者（実際に来た人）の氏名・住居・生年月日を刷る —— 生年月日を会社の欄に並べない")
    void corporatePrintsTheVisitor() throws Exception {
        // 本番の形: 顧客区分は NULL、名称に法人格（区分だけで判定すると素通りする）
        jdbc.update("UPDATE customers SET name = '架空商事株式会社', customer_kind = NULL, address = '架空県本店市 1-1' WHERE id = ?", customerId);
        jdbc.update("UPDATE slips SET customer_name = '架空商事株式会社' WHERE id = ?", slipId);
        long intake = intakeWith("運転免許証", "123456789012",
                "{\"birthDate\":\"1985-02-03\",\"address\":\"架空県来店者市 2-2\",\"name\":\"架空 来店\"}", null);
        sessionWith(intake, "{\"declared\":{\"party\":\"CORPORATE\",\"company\":{\"name\":\"架空商事株式会社\"},"
                + "\"contact\":{\"name\":\"架空 来店\",\"birthDate\":\"1985-02-03\"}}}");
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        jdbc.update("UPDATE slip_legal_ledger SET counterparty_phone = '045-000-0000' WHERE slip_id = ?", slipId);

        byte[] out = pdf.render(slipId, "架空 印刷者").pdf();
        assertThat(pages(out)).as("法人でも A4 1 枚").isEqualTo(1);
        String text = text(out);
        assertThat(text.split("追記欄", 2)[0]).as("法人も電話を刷る").contains("電話").contains("045-000-0000");
        assertThat(text.split("追記欄", 2)[0]).as("法人も「別名義の使用」欄（金属盗 規8）を刷る").contains("別名義の使用");
        assertThat(text).contains("来店者");
        assertThat(text).contains("架空 来店");
        assertThat(text).contains("架空県来店者市 2-2");
        assertThat(text).contains("昭和60年2月3日");
        assertThat(text).contains("本店所在地").contains("架空県本店市 1-1");
    }

    @Test
    @DisplayName("🔴 在留カード: 期限を「在留期間（満了日）」と刷る")
    void residenceCardPrintsTheStayPeriod() throws Exception {
        long intake = intakeWith("在留カード", "AB12345678CD", "{\"birthDate\":\"1990-05-06\"}", java.time.LocalDate.of(2028, 1, 15));
        sessionWith(intake, "{\"declared\":{}}");
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");

        String text = text(pdf.render(slipId, "架空 印刷者").pdf());
        assertThat(text).contains("在留期間(満了日)");
        assertThat(text).doesNotContain("永住者");
    }

    /** 証件の読みと期限を決めて刷った紙の文字（空白なし） */
    private String printed(String docType, String ocrJson, java.time.LocalDate expiresOn, String ledgerAddress) throws Exception {
        long intake = intakeWith(docType, "AB12345678CD", ocrJson, expiresOn);
        sessionWith(intake, "{\"declared\":{}}");
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        jdbc.update("UPDATE slip_legal_ledger SET antique_check_method = 'ID_PRESENTED', counterparty_name = '架空 太郎',"
                + " counterparty_address = ? WHERE slip_id = ?", ledgerAddress, slipId);
        byte[] out = pdf.render(slipId, "架空 印刷者").pdf();
        assertThat(pages(out)).as("A4 1 枚のまま").isEqualTo(1);
        return text(out).replaceAll("\\s", "").split("追記欄", 2)[0];   // 追記欄（変更の履歴）は見ない
    }

    @Test
    @DisplayName("🔴 補充書類: 証明書に住所が無い（未定・届出後裏面）・読めていないのに「証明書に住所あり」と刷らない")
    void supplementSaysWhetherTheDocumentCarriesAnAddress() throws Exception {
        assertThat(printed("在留カード", "{\"birthDate\":\"1990-05-06\",\"address\":\"未定（届出後裏面に記載）\"}", null, "架空県架空市 3-3"))
                .contains("要(証明書の表面に住所の記載なし)").doesNotContain("証明書に住所あり");
    }

    @Test
    @DisplayName("補充書類: 住所を読めた証明書は「不要」、読みに住所が無いものは「未読取」と刷る")
    void supplementForReadAndUnreadAddresses() throws Exception {
        assertThat(printed("運転免許証", "{\"birthDate\":\"1990-05-06\",\"address\":\"架空県架空市 3-3\"}", null, "架空県架空市 3-3"))
                .contains("不要(証明書に住所あり)");
    }

    @Test
    @DisplayName("補充書類: 住所を読めていない証明書は、住所ありとは言わず画像で確かめるよう刷る")
    void supplementForUnreadAddress() throws Exception {
        assertThat(printed("運転免許証", "{\"birthDate\":\"1990-05-06\"}", null, "架空県架空市 3-3"))
                .contains("証明書の住所は未読取").doesNotContain("証明書に住所あり");
    }

    @Test
    @DisplayName("🔴 有効期限が生年月日以前（読み違い）なら「期限切れ」と刷らず、その日付も載せない")
    void anExpiryBeforeBirthIsAMisreadNotAnExpiredCard() throws Exception {
        assertThat(printed("マイナンバーカード", "{\"birthDate\":\"1990-05-06\",\"address\":\"架空県架空市 3-3\"}",
                java.time.LocalDate.of(1990, 5, 6), "架空県架空市 3-3"))
                .contains("読取不能").doesNotContain("期限切れ").doesNotContain("平成2年5月6日まで");
    }

    @Test
    @DisplayName("本当に切れている証明書は、これまでどおり「期限切れ」と刷る")
    void aReallyExpiredDocumentStillSaysSo() throws Exception {
        assertThat(printed("運転免許証", "{\"birthDate\":\"1990-05-06\",\"address\":\"架空県架空市 3-3\"}",
                java.time.LocalDate.of(2020, 5, 6), "架空県架空市 3-3")).contains("期限切れ").contains("令和2年5月6日まで");
    }

    @Test
    @DisplayName("🔴 台帳の住所が空で、同じ人の証明書から住所を読めていれば、出どころを添えて刷る")
    void aBlankAddressIsPrintedFromTheDocumentWithItsSource() throws Exception {
        assertThat(printed("運転免許証", "{\"birthDate\":\"1990-05-06\",\"name\":\"架空　太郎\",\"address\":\"架空県架空市 3-3\"}", null, null))
                .contains("架空県架空市3-3(証明書の記載)");
    }

    @Test
    @DisplayName("🔴 証明書の氏名が台帳の人と違うときは、その住所を相手方の欄に刷らない")
    void aBlankAddressIsNotFilledFromSomeoneElsesDocument() throws Exception {
        assertThat(printed("運転免許証", "{\"birthDate\":\"1990-05-06\",\"name\":\"見本 花子\",\"address\":\"架空県架空市 3-3\"}", null, null))
                .doesNotContain("架空県架空市3-3");
    }

    @Test
    @DisplayName("🔴 在留カード（永住者）: 在留期間の定めが無いことを別に書く（カードの有効期限を在留期間と言わない）")
    void permanentResidentIsMarked() throws Exception {
        long intake = intakeWith("在留カード", "AB12345678CD",
                "{\"birthDate\":\"1990-05-06\",\"notes\":\"在留資格 永住者\"}", java.time.LocalDate.of(2031, 1, 15));
        sessionWith(intake, "{\"declared\":{}}");
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");

        String text = text(pdf.render(slipId, "架空 印刷者").pdf());
        assertThat(text).contains("永住者").contains("在留期間の定めなし");
    }

    @Test
    @DisplayName("🔴 紙に自己否定・注意書きを刷らない（2026-12-01 大王「废话删掉」）: 方式の条文・入力の種類・指示文")
    void noSelfIncriminatingNotes() {
        assertThat(HonninKakuninPdfService.methodLine("DECLARATION_AND_SIGNATURE")).isEqualTo("申告および署名（iPad）");
        assertThat(HonninKakuninPdfService.SIGNATURE_SECTION_TITLE).isEqualTo("5. 署名（iPad）");
    }

    @Test
    @DisplayName("🔴 回線が遅くても開けるよう軽い: 大きい証明書の写真は紙の大きさへ縮め・書体は詰め直す・保存した原図は変えない")
    void paperIsLightAndTheStoredPhotoIsUntouched() throws Exception {
        long intake = intake("運転免許証", "123456789012", "1980-04-01");
        BufferedImage photo = new BufferedImage(1568, 989, BufferedImage.TYPE_INT_RGB);
        java.util.Random random = new java.util.Random(7);
        for (int x = 0; x < 1568; x++) for (int y = 0; y < 989; y++) photo.setRGB(x, y, random.nextInt(0x1000000));
        ByteArrayOutputStream jpeg = new ByteArrayOutputStream();
        ImageIO.write(photo, "jpeg", jpeg);
        byte[] original = jpeg.toByteArray();
        jdbc.update("UPDATE customer_id_document_intake SET image_bytes = ? WHERE id = ?", original, intake);
        session(intake);
        signature();
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "架空 操作員");

        byte[] out = pdf.render(slipId, "架空 印刷者").pdf();

        int photoBytes = 0;
        boolean shrunk = false;
        try (var doc = new com.itextpdf.kernel.pdf.PdfDocument(
                new com.itextpdf.kernel.pdf.PdfReader(new java.io.ByteArrayInputStream(out)))) {
            for (int i = 1; i < doc.getNumberOfPdfObjects(); i++) {
                if (doc.getPdfObject(i) instanceof com.itextpdf.kernel.pdf.PdfStream st
                        && com.itextpdf.kernel.pdf.PdfName.DCTDecode.equals(st.get(com.itextpdf.kernel.pdf.PdfName.Filter))) {
                    photoBytes = st.getBytes(false).length;
                    shrunk = st.getAsNumber(com.itextpdf.kernel.pdf.PdfName.Width).intValue() == 1200;
                }
            }
        }
        assertThat(shrunk).as("証明書の写真は長辺 1200px").isTrue();
        assertThat(photoBytes).isBetween(1, original.length - 1);
        assertThat(out.length - photoBytes).as("写真を除いた紙（詰め直す前は書体だけで約 460KB）").isLessThan(200_000);
        assertThat(jdbc.queryForObject("SELECT image_bytes FROM customer_id_document_intake WHERE id = ?", byte[].class, intake))
                .isEqualTo(original);
    }

    /* ───────── 下ごしらえ ───────── */

    private static byte[] png(int w, int h) throws Exception {
        BufferedImage img = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
        for (int x = 0; x < w; x++) for (int y = 0; y < h; y++) img.setRGB(x, y, 0xDDEEDD);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "png", out);
        return out.toByteArray();
    }

    private long intake(String docType, String docNo, String birth) throws Exception {
        return jdbc.queryForObject(
                "INSERT INTO customer_id_document_intake (plate_no, side, doc_type, doc_no, mime, byte_size, "
                        + " sha256, image_bytes, source, ocr_status, ocr_json, created_at) "
                        + "VALUES ('8888', 'FRONT', ?, ?, 'image/png', ?, ?, ?, 'COUNTER', 'DONE', CAST(? AS text), ?) "
                        + "RETURNING id",
                Long.class, docType, docNo, png(856, 540).length, "sha-" + UUID.randomUUID(), png(856, 540),
                "{\"birthDate\":\"" + birth + "\"}", LocalDateTime.now());
    }

    private void session(long intakeId) {
        LocalDateTime now = LocalDateTime.now();
        UUID deviceId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup, "
                        + " issued_at, issued_by) VALUES (?, '架空 iPad', ?, ?, ?, ?, '架空')",
                deviceId, "0".repeat(32), "0".repeat(64),
                deviceId.toString().replace("-", "") + "0".repeat(32), now);
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, slip_id, step, "
                        + " status, submitted_json, submitted_at, signed_at, collected_at, intake_id, "
                        + " created_at, updated_at, expires_at) "
                        + "VALUES (?, ?, 1, '架空 操作員', ?, 'DONE', 'COMPLETED', '{\"declared\":{}}', ?, ?, ?, ?, ?, ?, ?)",
                UUID.randomUUID(), deviceId, slipId, now, now, now, intakeId, now, now, now.plusHours(1));
        // 本物の結び付け（attachSlip）は受付 ↔ 伝票の表にも 1 行書く（V124）。読み手はそちらを引く
        jdbc.update("INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) "
                + "SELECT id, slip_id, 1, created_at FROM counter_sessions WHERE slip_id IS NOT NULL "
                + "ON CONFLICT DO NOTHING");
    }

    private void signature() throws Exception {
        LocalDateTime at = LocalDateTime.of(2026, 9, 26, 10, 31);
        jdbc.update("INSERT INTO counter_signatures (id, session_id, slip_id, stroke_json, image_png, image_width, "
                        + " image_height, point_count, stroke_count, duration_ms, has_pressure, input_kind, "
                        + " captured_at, created_at) VALUES (?, ?, ?, '[]', ?, 300, 100, 5, 1, 900, TRUE, 'TOUCH', ?, ?)",
                UUID.randomUUID(), sessionOfSlipOrNew(), slipId, png(300, 100), at, at);
        // 受付が既に消えていて署名だけ残る便も、V124 の埋め戻しで受付 ↔ 伝票の表に 1 行ある
        jdbc.update("INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) "
                + "SELECT session_id, slip_id, 1, captured_at FROM counter_signatures WHERE slip_id IS NOT NULL "
                + "ON CONFLICT DO NOTHING");
    }

    /** 署名は受付のもの —— この伝票に受付があればその受付、無ければ（消えた受付の）新しい id */
    private UUID sessionOfSlipOrNew() {
        return jdbc.queryForList("SELECT id FROM counter_sessions WHERE slip_id = ?", UUID.class, slipId)
                .stream().findFirst().orElseGet(UUID::randomUUID);
    }

    private long intakeWith(String docType, String docNo, String ocrJson, java.time.LocalDate expiresOn) throws Exception {
        return jdbc.queryForObject(
                "INSERT INTO customer_id_document_intake (plate_no, side, doc_type, doc_no, expires_on, mime, byte_size, "
                        + " sha256, image_bytes, source, ocr_status, ocr_json, created_at) "
                        + "VALUES ('8888', 'FRONT', ?, ?, ?, 'image/png', ?, ?, ?, 'COUNTER', 'DONE', CAST(? AS text), ?) "
                        + "RETURNING id",
                Long.class, docType, docNo, expiresOn, png(856, 540).length, "sha-" + UUID.randomUUID(), png(856, 540),
                ocrJson, LocalDateTime.now());
    }

    private void sessionWith(long intakeId, String submittedJson) {
        LocalDateTime now = LocalDateTime.now();
        UUID deviceId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup, "
                        + " issued_at, issued_by) VALUES (?, '架空 iPad', ?, ?, ?, ?, '架空')",
                deviceId, "0".repeat(32), "0".repeat(64),
                deviceId.toString().replace("-", "") + "0".repeat(32), now);
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, slip_id, step, "
                        + " status, submitted_json, submitted_at, signed_at, collected_at, intake_id, "
                        + " created_at, updated_at, expires_at) "
                        + "VALUES (?, ?, 1, '架空 操作員', ?, 'DONE', 'COMPLETED', ?, ?, ?, ?, ?, ?, ?, ?)",
                UUID.randomUUID(), deviceId, slipId, submittedJson, now, now, now, intakeId, now, now, now.plusHours(1));
        // 本物の結び付け（attachSlip）は受付 ↔ 伝票の表にも 1 行書く（V124）。読み手はそちらを引く
        jdbc.update("INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) "
                + "SELECT id, slip_id, 1, created_at FROM counter_sessions WHERE slip_id IS NOT NULL "
                + "ON CONFLICT DO NOTHING");
    }

    private static String text(byte[] bytes) throws Exception {
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            StringBuilder sb = new StringBuilder();
            for (int i = 1; i <= doc.getNumberOfPages(); i++) {
                sb.append(PdfTextExtractor.getTextFromPage(doc.getPage(i))).append('\n');
            }
            return Normalizer.normalize(sb.toString(), Normalizer.Form.NFKC);
        }
    }

    private static int pages(byte[] bytes) throws Exception {
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            return doc.getNumberOfPages();
        }
    }

    private static int images(byte[] bytes) throws Exception {
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            int n = 0;
            for (int i = 1; i <= doc.getNumberOfPages(); i++) {
                var xobjects = doc.getPage(i).getResources().getResource(PdfName.XObject);
                if (xobjects == null) continue;
                for (PdfName name : xobjects.keySet()) {
                    var stream = xobjects.getAsStream(name);
                    if (stream != null && PdfName.Image.equals(stream.getAsName(PdfName.Subtype))) n++;
                }
            }
            return n;
        }
    }
}
