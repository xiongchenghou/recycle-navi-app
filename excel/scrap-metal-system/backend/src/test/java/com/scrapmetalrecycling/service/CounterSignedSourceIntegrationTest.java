package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import com.scrapmetalrecycling.dto.CurrentActor;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.transaction.support.TransactionTemplate;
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
import java.util.Base64;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** 隔離 PostgreSQL・合成画像。外部 OCR だけを替え、実署名保存・紙の中身・再読書込みを見る。 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("署名した証明書版を本人確認書まで保持する（実 DB）")
class CounterSignedSourceIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    private static final ObjectMapper JSON = new ObjectMapper();
    private static DataSource ds;
    private static JdbcTemplate jdbc;
    private static TransactionTemplate tx;
    private UUID session, device;
    private long customer, intake, slip;
    private byte[] image;
    private String sha, display;

    @BeforeAll static void database() {
        ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        tx = new TransactionTemplate(new DataSourceTransactionManager(ds));
    }

    @BeforeEach void fixture() throws Exception {
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,counter_signatures,customer_id_document_intake,slips,customers CASCADE");
        device = UUID.randomUUID(); session = UUID.randomUUID();
        image = png(20, 12); sha = IdDocumentOcrService.sha256Of(image);
        customer = jdbc.queryForObject("INSERT INTO customers(name,address,plate_no,customer_kind) VALUES ('合成人物','合成住所','8888','INDIVIDUAL') RETURNING id", Long.class);
        intake = jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,doc_type,doc_no,expires_on,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,created_at) "
                + "VALUES ('FRONT','運転免許証','TEST-DOC-ORIGINAL','2030-01-01','image/png',?,?,?,'COUNTER','DONE',?,CURRENT_TIMESTAMP) RETURNING id",
                Long.class, image.length, sha, image, "{\"name\":\"合成人物\",\"address\":\"合成住所\",\"birthDate\":\"1980-04-01\"}");
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) VALUES (?,'合成端末','PRIMARY',?,?,?,'ACTIVE',CURRENT_TIMESTAMP,'合成管理者')",
                device, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32));
        ObjectNode d = JSON.createObjectNode().put("mode", "PURCHASE");
        d.set("partySelection", JSON.createObjectNode().put("kind", "INDIVIDUAL"));
        CounterTransactionProfileService.seed(jdbc, d, customer, "8888"); display = d.toString();
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,customer_id,intake_id,step,status,display_json,created_at,updated_at,expires_at) "
                + "VALUES (?,?,1,'合成担当','tab','8888',?,?,'SIGNATURE','IN_PROGRESS',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+interval '1 hour')",
                session, device, customer, intake, display);
        slip = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,created_at) "
                + "VALUES (90641,CURRENT_TIMESTAMP,?,'取引CUSTOM名','8888','合成担当',10,1000,91,'PURCHASE','SAVED','CASH',CURRENT_TIMESTAMP) RETURNING id", Long.class, customer);
    }

    @Test @DisplayName("署名行へサービス端の証明書版を控える・client 偽造版を採用しない")
    void signatureStoresServerSourceNotClientForgery() throws Exception {
        ObjectNode forged = (ObjectNode) JSON.readTree(display);
        forged.set("serverSignedSource", JSON.createObjectNode().put("doc_type", "CLIENT-FORGERY"));
        forged.set("storedFrontAdoption",JSON.createObjectNode().put("samePerson",true).put("sourceDocumentId",999));
        sign(forged.toString());
        JsonNode saved = JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_signatures WHERE session_id=?", String.class, session));
        assertThat(saved.path("serverSignedSource").path("id").asLong()).isEqualTo(intake);
        assertThat(saved.path("serverSignedSource").path("doc_type").asText()).isEqualTo("運転免許証");
        assertThat(saved.path("serverSignedSource").path("imageDigest").asText()).isEqualTo(sha);
        assertThat(saved.path("serverSignedSource").path("ocr").path("address").asText()).isEqualTo("合成住所");
        assertThat(saved.has("storedFrontAdoption")).isFalse();
        assertThat(saved.path("serverSignedSource").has("storedFrontAdoption")).isFalse();
    }

    @Test @DisplayName("同じ画像でも後日の OCR・種別・期限を原署名に混ぜない")
    void confirmationUsesFrozenMetadataNotCurrentOcr() throws Exception {
        sign(display); linkAndLedger();
        jdbc.update("UPDATE customer_id_document_intake SET doc_type='在留カード',expires_on='2040-02-02',ocr_json='{\"address\":\"LATER-OCR\",\"notes\":\"永住者\"}' WHERE id=?", intake);
        String paper = text(new HonninKakuninPdfService(jdbc).render(slip, "合成印刷者").pdf());
        assertThat(paper).contains("運転免許証", "令和12年1月1日").doesNotContain("在留カード", "LATER-OCR", "令和22年2月2日", "取引CUSTOM名");
    }

    @Test @DisplayName("原画像が無い摘要不一致は不可核として明示し、現在画像を刷らない")
    void changedMediaIsExplicitlyUnverifiable() throws Exception {
        sign(display); linkAndLedger();
        jdbc.update("UPDATE customer_id_document_intake SET image_bytes=?,sha256=? WHERE id=?", new byte[]{1,2,3}, "1".repeat(64), intake);
        var printed = new HonninKakuninPdfService(jdbc).render(slip, "合成印刷者");
        assertThat(text(printed.pdf())).contains("合成人物", "証明書画像なし", "署名後に画像が変わったため載せていません");
        assertThat(printed.intakeId()).as("載せていない画像を「見た」と記録しない").isNull();
    }

    @Test @DisplayName("署名後に顧客を統合しても、署名した人の確認書をそのまま刷れる")
    void mergedCustomerStillPrints() throws Exception {
        sign(display); linkAndLedger();
        long target=otherCustomer("統合先");
        jdbc.update("INSERT INTO customer_merges(source_customer_id,target_customer_id,reason) VALUES (?,?,'合成')",customer,target);
        jdbc.update("UPDATE slip_legal_ledger SET customer_id=? WHERE slip_id=?",target,slip);
        var printed=new HonninKakuninPdfService(jdbc).render(slip,"合成印刷者");
        assertThat(printed.intakeId()).isEqualTo(intake);
        assertThat(flat(printed.pdf())).contains("合成人物","運転免許証").doesNotContain("現在の伝票のお客様");
    }

    @Test @DisplayName("署名後に別の顧客へ付け替えた伝票は、署名時の資料だけで刷り、今の顧客と一致しないことを書き添える")
    void reassignedIndividualPrintsOnlySigner() throws Exception {
        sign(display); linkAndLedger();
        signedSource("{\"partyKind\":\"INDIVIDUAL\",\"confirmedPerson\":{\"name\":\"合成人物\",\"address\":\"合成住所\",\"phone\":\"070-1111-1111\"},"
                + "\"declared\":{\"name\":\"合成人物\",\"phone\":\"070-1111-1111\"}}");
        reassignLedger("INDIVIDUAL","別の登録");
        var printed=new HonninKakuninPdfService(jdbc).render(slip,"合成印刷者");
        assertThat(printed.intakeId()).isEqualTo(intake);
        assertThat(flat(printed.pdf())).contains("合成人物","合成住所","070-1111-1111","運転免許証","内容は台帳に記録",
                        "署名時に受付の画面に出ていた","「別の登録」で、一致しません。要確認")
                .doesNotContain("署名した方","別住所","080-9999-9999","別職業","03-9999-9999");
    }

    @Test @DisplayName("付け替え先が法人でも、個人として署名した人を会社の来店者にしない")
    void reassignedToCompanyStaysIndividual() throws Exception {
        sign(display); linkAndLedger();
        reassignLedger("CORPORATE","株式会社別会社");
        assertThat(flat(new HonninKakuninPdfService(jdbc).render(slip,"合成印刷者").pdf())).contains("合成人物","合成住所","「株式会社別会社」で、一致しません")
                .doesNotContain("別住所","来店者の氏名","080-9999-9999","別職業","03-9999-9999");
    }

    @Test @DisplayName("法人で署名した伝票は、署名時の会社と来店者で刷る（付け替え先の個人を混ぜない）")
    void reassignedFromCompanyPrintsSignedCompany() throws Exception {
        sign(display); linkAndLedger();
        signedSource("{\"partyKind\":\"CORPORATE\",\"declared\":{\"party\":\"CORPORATE\",\"company\":{\"name\":\"株式会社合成\",\"address\":\"合成本店\",\"phone\":\"03-1111-1111\"},"
                + "\"contact\":{\"name\":\"合成人物\",\"phone\":\"070-1111-1111\"}}}");
        reassignLedger("INDIVIDUAL","別の登録");
        assertThat(flat(new HonninKakuninPdfService(jdbc).render(slip,"合成印刷者").pdf()))
                .contains("株式会社合成","合成本店","03-1111-1111","来店者の氏名","合成人物","070-1111-1111","「別の登録」で、一致しません")
                .doesNotContain("別住所","080-9999-9999","別職業","03-9999-9999");
    }

    @Test @DisplayName("署名時に無い電話・職業は、付け替え先の値で埋めない")
    void reassignedLeavesUnsignedFieldsEmpty() throws Exception {
        sign(display); linkAndLedger();
        reassignLedger("INDIVIDUAL","別の登録");
        assertThat(flat(new HonninKakuninPdfService(jdbc).render(slip,"合成印刷者").pdf())).contains("合成人物","未取得")
                .doesNotContain("080-9999-9999","別職業");
    }

    @Test @DisplayName("付け替え先が同じ氏名の別登録なら「一致しません」と書かない（空白の違いは同じ氏名）")
    void reassignedToSameNameIsNotCalledMismatch() throws Exception {
        sign(display); linkAndLedger();
        reassignLedger("INDIVIDUAL","合成　人物");
        assertThat(flat(new HonninKakuninPdfService(jdbc).render(slip,"合成印刷者").pdf()))
                .contains("顧客登録が変更されています","現在の伝票のお客様も").doesNotContain("一致しません","別住所");
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"合成 花子","別人 人物","合成"})
    @DisplayName("姓だけ・名だけ同じ別の人は「一致しません」と書く")
    void reassignedToPartlySameNameIsMismatch(String current) throws Exception {
        sign(display); linkAndLedger();
        signedSource("{\"partyKind\":\"INDIVIDUAL\",\"confirmedPerson\":{\"name\":\"合成 人物\"}}");
        reassignLedger("INDIVIDUAL",current);
        assertThat(flat(new HonninKakuninPdfService(jdbc).render(slip,"合成印刷者").pdf()))
                .contains("「"+current.replace(" ","")+"」で、一致しません。要確認");
    }

    @Test @DisplayName("署名時に会社名を控えていなければ、違うとは書かず「照合できません」と書く")
    void reassignedWithoutSignedNameIsNotComparable() throws Exception {
        sign(display); linkAndLedger();
        signedSource("{\"partyKind\":\"CORPORATE\",\"declared\":{\"party\":\"CORPORATE\",\"company\":{\"address\":\"合成本店\"}}}");
        reassignLedger("CORPORATE","株式会社合成");
        assertThat(flat(new HonninKakuninPdfService(jdbc).render(slip,"合成印刷者").pdf()))
                .contains("「株式会社合成」で、照合できません。要確認").doesNotContain("一致しません");
    }

    @org.junit.jupiter.params.ParameterizedTest(name="{0} → {1}（台帳の区分 {2}）同じ名前={3}")
    @org.junit.jupiter.params.provider.CsvSource({
            "株式会社合成1,株式会社合成2,CORPORATE,false", "株式会社合成1,株式会社合成2,INDIVIDUAL,false",
            "株式会社合成1,株式会社合成１,CORPORATE,true", "株式会社第一合成,株式会社第二合成,CORPORATE,false",
            "株式会社合成,合成株式会社,CORPORATE,false", "株式会社合成,有限会社合成,CORPORATE,false",
            "（株）合成,㈱合成,CORPORATE,true", "株式会社合成,（株）合成,CORPORATE,false"})
    @DisplayName("会社名は数字・会社の種類・前後まで同じときだけ同じ名前とみなす（全半角と略号の字形の違いは同じ）")
    void reassignedCompanyComparesWholeName(String signed, String current, String kind, boolean same) throws Exception {
        jdbc.update("UPDATE customers SET customer_kind='CORPORATE' WHERE id=?",customer);
        sign(display); linkAndLedger();
        // 署名側は区分を控えていない受付の形（顧客から法人と分かる）
        signedSource("{\"partyKind\":\"\",\"declared\":{\"company\":{\"name\":\""+signed+"\",\"address\":\"合成本店\"}}}");
        reassignLedger(kind,current);
        var paper=assertThat(flat(new HonninKakuninPdfService(jdbc).render(slip,"合成印刷者").pdf())).contains("合成本店");
        if(same) paper.contains("現在の伝票のお客様も").doesNotContain("一致しません");
        else paper.contains("で、一致しません。要確認");
    }

    @Test @DisplayName("署名を刷る紙に「署名なしで強制印刷」と書かない（要補完と後ろの文は残し、台帳は書き換えない）")
    void signedPaperDoesNotSayUnsigned() throws Exception {
        sign(display); linkAndLedger();
        String stored="未確認・要補完（署名なしで強制印刷）／目視照合";
        jdbc.update("UPDATE slip_legal_ledger SET check_reason_text=? WHERE slip_id=?",stored,slip);
        assertThat(flat(new HonninKakuninPdfService(jdbc).render(slip,"合成印刷者").pdf()))
                .contains("要補完","署名ありで強制印刷","目視照合").doesNotContain("署名なし");
        assertThat(jdbc.queryForObject("SELECT check_reason_text FROM slip_legal_ledger WHERE slip_id=?",String.class,slip)).isEqualTo(stored);
    }

    @Test @DisplayName("署名が無い紙は「署名なしで強制印刷」のまま")
    void unsignedPaperKeepsUnsigned() {
        String unsigned="未確認・要補完（署名なしで強制印刷）";
        assertThat(HonninKakuninPdfService.signedReason(unsigned,false)).isEqualTo(unsigned);
        assertThat(HonninKakuninPdfService.signedReason(null,true)).isNull();
        assertThat(HonninKakuninPdfService.signedReason("目視照合",true)).isEqualTo("目視照合");
    }

    @Test @DisplayName("区分が未登録の会社へ付け替えても、個人の氏名の比べ方（数字を落とす）で同じ名前にしない")
    void reassignedToUnlabelledCompanyKeepsDigits() throws Exception {
        sign(display); linkAndLedger();
        signedSource("{\"partyKind\":\"INDIVIDUAL\",\"confirmedPerson\":{\"name\":\"株式会社合成1\"}}");
        reassignLedger("INDIVIDUAL","株式会社合成2");
        jdbc.update("UPDATE customers SET customer_kind=NULL WHERE id=(SELECT customer_id FROM slip_legal_ledger WHERE slip_id=?)",slip);
        assertThat(flat(new HonninKakuninPdfService(jdbc).render(slip,"合成印刷者").pdf())).contains("で、一致しません。要確認");
    }

    @Test @DisplayName("区分を控えていない会社の署名も、付け替え先が個人なら会社と来店者で刷る")
    void reassignedFromCompanyWithoutKindStaysCompany() throws Exception {
        jdbc.update("UPDATE customers SET customer_kind='CORPORATE' WHERE id=?",customer);
        sign(display); linkAndLedger();
        signedSource("{\"partyKind\":\"\",\"declared\":{\"company\":{\"name\":\"株式会社合成\",\"address\":\"合成本店\"}}}");
        reassignLedger("INDIVIDUAL","別の登録");
        assertThat(flat(new HonninKakuninPdfService(jdbc).render(slip,"合成印刷者").pdf()))
                .contains("株式会社合成","合成本店","来店者の氏名","「別の登録」で、一致しません").doesNotContain("別住所");
    }

    /** 署名行の凍結資料へ欄を足す（受付の形ごとの違いを作る） */
    private void signedSource(String fields) throws Exception {
        ObjectNode saved=(ObjectNode)JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_signatures WHERE session_id=?",String.class,session));
        ((ObjectNode)saved.path("serverSignedSource")).setAll((ObjectNode)JSON.readTree(fields));
        jdbc.update("UPDATE counter_signatures SET display_json=? WHERE session_id=?",saved.toString(),session);
    }

    /** 台帳の相手方を丸ごと別の顧客にする（追記欄にはトリガーがその値を書く） */
    private void reassignLedger(String kind, String name) {
        jdbc.update("UPDATE slip_legal_ledger SET customer_id=?,counterparty_kind=?,counterparty_name=?,counterparty_address='別住所',"
                + "counterparty_phone='080-9999-9999',counterparty_company_phone='03-9999-9999',counterparty_occupation='別職業',counterparty_age=99 WHERE slip_id=?",
                otherCustomer(name),kind,name,slip);
    }

    @Test @DisplayName("続けて統合されていても（A→B→C）署名した人と同じ顧客とみなす")
    void chainedMergePrintsWithoutNotice() throws Exception {
        sign(display); linkAndLedger();
        long middle=otherCustomer("統合の途中"), last=otherCustomer("統合の最後");
        jdbc.update("INSERT INTO customer_merges(source_customer_id,target_customer_id,reason) VALUES (?,?,'合成'),(?,?,'合成')",
                customer,middle,middle,last);
        jdbc.update("UPDATE slip_legal_ledger SET customer_id=? WHERE slip_id=?",last,slip);
        assertThat(flat(new HonninKakuninPdfService(jdbc).render(slip,"合成印刷者").pdf())).contains("合成人物","運転免許証")
                .doesNotContain("現在の伝票のお客様");
    }

    private static long otherCustomer(String name) {
        return jdbc.queryForObject("INSERT INTO customers(name,address,plate_no,customer_kind) VALUES (?,'別住所','9999','INDIVIDUAL') RETURNING id",Long.class,name);
    }

    @Test @DisplayName("旧無来源版の署名は明示互換のまま確認書を作れる")
    void legacySignatureWithoutFrozenSourceIsStillPrintable() throws Exception {
        sign(display); linkAndLedger();
        jdbc.update("UPDATE counter_signatures SET display_json='{}' WHERE session_id=?", session);
        jdbc.update("UPDATE counter_sessions SET display_json='{}' WHERE id=?", session);
        assertThat(text(new HonninKakuninPdfService(jdbc).render(slip, "合成印刷者").pdf())).contains("運転免許証");
    }

    @ParameterizedTest
    @CsvSource({"false,false", "true,false", "true,true"})
    @DisplayName("新読・旧写し・旧無控えとも添付画像を本日 iPad 読取と偽らず、提示記録を変えない")
    void attachedImageCaptionDoesNotInventScanDate(boolean reused, boolean legacy) throws Exception {
        if (reused) {
            // 既存の旧写し経路の実 intake。新採用 API の同人判断や出示を偽造しない。
            jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id=?,attached_at=CURRENT_TIMESTAMP-interval '2 days',attached_by_name=?,created_at=CURRENT_TIMESTAMP-interval '2 days' WHERE id=?",
                    customer,CounterSessionService.REUSED_FRONT_MARK,intake);
        }
        sign(display); linkAndLedger();
        if (legacy) {
            jdbc.update("UPDATE counter_signatures SET display_json='{}' WHERE session_id=?",session);
            jdbc.update("UPDATE counter_sessions SET display_json='{}' WHERE id=?",session);
        }
        var before=jdbc.queryForMap("SELECT id_doc_presented_on,antique_check_method,theft_law_check FROM slip_legal_ledger WHERE slip_id=?",slip);
        var paper=new HonninKakuninPdfService(jdbc).render(slip,"合成印刷者");
        assertThat(paper.intakeId()).isEqualTo(intake);
        assertThat(text(paper.pdf())).contains("運転免許証").doesNotContain("この取引に添付された証明書画像", "当たらない", "入力：")
                .doesNotContain("この取引のとき iPad で読み取った画像");
        assertThat(jdbc.queryForMap("SELECT id_doc_presented_on,antique_check_method,theft_law_check FROM slip_legal_ledger WHERE slip_id=?",slip))
                .isEqualTo(before);
    }

    @Test @DisplayName("署名後でも有効 DONE の retry は NOOP、壊れた DONE の原地再読は拒む")
    void signedRetryCannotOverwriteOriginalButValidDoneRemainsNoop() {
        sign(display);
        IdDocumentOcrService ocr = mock(IdDocumentOcrService.class);
        CounterIntakeOcrViewService view = new CounterIntakeOcrViewService(jdbc, mock(CustomerIdDocumentAuditService.class), ocr);
        CurrentActor actor = new CurrentActor(1L, "test", "合成担当", "OPERATOR", Set.of());
        assertThat(tx.execute(s -> view.retry(intake, session, sha, actor)).ocrStatus()).isEqualTo("DONE");
        verifyNoInteractions(ocr);
        jdbc.update("UPDATE customer_id_document_intake SET ocr_json='{broken' WHERE id=?", intake);
        assertThatThrownBy(() -> tx.execute(s -> view.retry(intake, session, sha, actor)))
                .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        assertThat(jdbc.queryForObject("SELECT ocr_status FROM customer_id_document_intake WHERE id=?", String.class, intake)).isEqualTo("DONE");
        verify(ocr, never()).scheduleIntakeCopyAfterCommit(anyLong());
    }

    @Test @DisplayName("未署名の受付控えは実取引で DONE、会社マスタ種別を補完しない")
    void unsignedReceiptOcrCommitsDoneWithoutFillingCustomerMasterType() {
        jdbc.update("UPDATE customers SET id_document_type=NULL WHERE id=?", customer);
        jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id=?,attached_at=?,ocr_status='PENDING' WHERE id=?", customer, java.time.LocalDateTime.now(), intake);
        IdDocumentOcrClient client = mock(IdDocumentOcrClient.class);
        when(client.isConfigured()).thenReturn(true);
        when(client.extractOriented(anyList(), anyString())).thenReturn(Optional.of(
                new IdDocumentOcrClient.OcrFields("合成読取人物", "合成読取住所", "1980-04-01", "SYNTHETIC-DOC", "2030-01-01", "運転免許証", true, null)));
        var reader = new IdDocumentOcrService(jdbc, client, Runnable::run, true, 1568, 20_000_000, false);
        reader.scheduleIntakeCopyAfterCommit(intake);
        verify(client).extractOriented(anyList(), anyString());
        assertThat(jdbc.queryForObject("SELECT ocr_status FROM customer_id_document_intake WHERE id=?", String.class, intake)).isEqualTo("DONE");
        assertThat(jdbc.queryForObject("SELECT id_name FROM customer_id_document_intake WHERE id=?", String.class, intake)).isEqualTo("合成読取人物");
        assertThat(jdbc.queryForObject("SELECT id_document_type FROM customers WHERE id=?", String.class, customer)).isNull();
        assertThat(reader.intakeInFlight(intake)).isFalse();
    }

    @Test @DisplayName("署名引用後の非同期 OCR 成功書込も拒む（元の metadata を保持）")
    void asynchronousResultCannotChangeSignedIntake() {
        sign(display);
        jdbc.update("UPDATE customer_id_document_intake SET ocr_status='PENDING' WHERE id=?", intake);
        IdDocumentOcrClient client = mock(IdDocumentOcrClient.class);
        when(client.isConfigured()).thenReturn(true);
        var fields = new IdDocumentOcrClient.OcrFields("別人", "別住所", "1990-01-01", "NEW", "2040-01-01", "在留カード", true, null, null, null, null);
        when(client.extractOriented(anyList(), anyString())).thenReturn(Optional.of(fields));
        when(client.extract(any(), anyString())).thenReturn(Optional.of(fields));
        new IdDocumentOcrService(jdbc, client, Runnable::run, true, 1568, 20_000_000, false).run(IdDocumentOcrService.Target.INTAKE, intake);
        assertThat(jdbc.queryForObject("SELECT doc_type FROM customer_id_document_intake WHERE id=?", String.class, intake)).isEqualTo("運転免許証");
        assertThat(jdbc.queryForObject("SELECT ocr_status FROM customer_id_document_intake WHERE id=?", String.class, intake)).isEqualTo("PENDING");
    }

    @Test @DisplayName("無効 OCR の SKIPPED 書込も署名参照を変えない")
    void disabledOcrCannotRewriteSignedStatus() {
        sign(display);
        new IdDocumentOcrService(jdbc, mock(IdDocumentOcrClient.class), Runnable::run, false, 1568, 20_000_000, false).run(IdDocumentOcrService.Target.INTAKE, intake);
        assertThat(jdbc.queryForObject("SELECT ocr_status FROM customer_id_document_intake WHERE id=?", String.class, intake)).isEqualTo("DONE");
    }

    @Test @DisplayName("通常の再撮影は新 ID、旧受付の確認書と旧画像を変えない")
    void rescanCreatesIndependentIntake() throws Exception {
        sign(display); linkAndLedger();
        long other = jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,created_at) VALUES ('FRONT','image/png',?,?,?,'COUNTER','PENDING',CURRENT_TIMESTAMP) RETURNING id",
                Long.class, image.length, sha, image);
        assertThat(other).isNotEqualTo(intake);
        assertThat(new HonninKakuninPdfService(jdbc).render(slip, "合成印刷者").intakeId()).isEqualTo(intake);
        assertThat(jdbc.queryForObject("SELECT sha256 FROM customer_id_document_intake WHERE id=?", String.class, intake)).isEqualTo(sha);
    }

    @Test @DisplayName("続きの伝票も同じ実署名の控えを刷り、後日の種類を混ぜない")
    void continuationUsesOriginalSignatureSource() throws Exception {
        sign(display); linkAndLedger();
        long child=jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,plate_no,operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,created_at) "
                + "VALUES (90642,CURRENT_TIMESTAMP,?,'合成人物','8888','合成担当',10,1000,91,'PURCHASE','SAVED','CASH',CURRENT_TIMESTAMP) RETURNING id",Long.class,customer);
        tx.executeWithoutResult(s -> {
            jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,?,2,CURRENT_TIMESTAMP)",session,child);
            new SlipLegalLedgerService(jdbc).upsertFor(child,SlipLegalLedgerService.Origin.WEB,"合成担当");
        });
        jdbc.update("UPDATE customer_id_document_intake SET doc_type='在留カード' WHERE id=?",intake);
        HonninKakuninPdfService pdf=new HonninKakuninPdfService(jdbc);
        assertThat(text(pdf.render(slip,"合成印刷者").pdf())).contains("運転免許証").doesNotContain("在留カード");
        assertThat(text(pdf.render(child,"合成印刷者").pdf())).contains("運転免許証").doesNotContain("在留カード");
    }

    @Test @DisplayName("署名時の既存 server seed 控えも互換読取し、現在 metadata を使わない")
    void existingServerSeedSourceIsExplicitCompatibility() throws Exception {
        sign(display); linkAndLedger();
        jdbc.update("UPDATE counter_signatures SET display_json='{}' WHERE session_id=?",session);
        jdbc.update("UPDATE customer_id_document_intake SET doc_type='在留カード' WHERE id=?",intake);
        assertThat(text(new HonninKakuninPdfService(jdbc).render(slip,"合成印刷者").pdf())).contains("運転免許証").doesNotContain("在留カード");
    }

    @Test @DisplayName("署名源の結合が壊れたら旧互換へ黙って退かない")
    void invalidSignatureBindingDoesNotFallBack() throws Exception {
        sign(display); linkAndLedger();
        ObjectNode ink=(ObjectNode)JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_signatures WHERE session_id=?",String.class,session));
        ((ObjectNode)ink.path("serverSignedSource")).put("signatureId",UUID.randomUUID().toString());
        jdbc.update("UPDATE counter_signatures SET display_json=? WHERE session_id=?",ink.toString(),session);
        assertThatThrownBy(() -> new HonninKakuninPdfService(jdbc).render(slip,"合成印刷者"))
                .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
    }

    @Test @DisplayName("受付の現在預かりが切替済でも署名源の旧 ID は凍結したまま")
    void repointedSessionDoesNotUnprotectItsOriginalSource() throws Exception {
        sign(display);
        long other=jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,created_at) VALUES ('FRONT','image/png',?,?,?,'COUNTER','PENDING',CURRENT_TIMESTAMP) RETURNING id",Long.class,image.length,sha,image);
        jdbc.update("UPDATE counter_sessions SET intake_id=?,display_json='{}' WHERE id=?",other,session);
        // Legacy import may pretty-print JSON. The reference search must not depend on its whitespace.
        JsonNode saved=JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_signatures WHERE session_id=?",String.class,session));
        jdbc.update("UPDATE counter_signatures SET display_json=? WHERE session_id=?",JSON.writerWithDefaultPrettyPrinter().writeValueAsString(saved),session);
        new IdDocumentOcrService(jdbc,mock(IdDocumentOcrClient.class),Runnable::run,false,1568,20_000_000,false).run(IdDocumentOcrService.Target.INTAKE,intake);
        assertThat(jdbc.queryForObject("SELECT ocr_status FROM customer_id_document_intake WHERE id=?",String.class,intake)).isEqualTo("DONE");
    }

    @Test @DisplayName("维护向き修正も署名引用の合成 intake は対象外・回転させない")
    void orientationRepairExcludesSignedOriginal() {
        sign(display);
        IdDocumentOrientationRepair repair=new IdDocumentOrientationRepair(ds,bytes -> 180);
        assertThat(repair.inventory().inverted()).isEmpty();
        assertThatThrownBy(() -> repair.apply(1)).isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForObject("SELECT image_bytes FROM customer_id_document_intake WHERE id=?",byte[].class,intake)).containsExactly(image);
    }

    @ParameterizedTest @ValueSource(booleans={false,true})
    @DisplayName("OCR 成功/失敗の通信中に署名が成立したら、同じ行錠で待って旧源を変えない")
    void resultArrivingDuringSignatureCannotRaceTheReferenceCheck(boolean failure) throws Exception {
        jdbc.update("UPDATE customer_id_document_intake SET ocr_status='PENDING' WHERE id=?",intake);
        // Preserve the legacy unseeded/manual signing path: it can sign before an async OCR finishes.
        jdbc.update("UPDATE counter_sessions SET display_json='{}' WHERE id=?",session);
        CountDownLatch providerEntered=new CountDownLatch(1), providerRelease=new CountDownLatch(1);
        CountDownLatch signatureWritten=new CountDownLatch(1), signatureCommit=new CountDownLatch(1);
        IdDocumentOcrClient client=mock(IdDocumentOcrClient.class);
        when(client.isConfigured()).thenReturn(true);
        when(client.extractOriented(anyList(),anyString())).thenAnswer(invocation -> {
            providerEntered.countDown();
            if(!providerRelease.await(5,TimeUnit.SECONDS)) throw new IllegalStateException("test provider timeout");
            return failure ? Optional.empty() : Optional.of(new IdDocumentOcrClient.OcrFields("別人","別住所","1990-01-01","NEW","2040-01-01","在留カード",true,null,null,null,null));
        });
        try(var threads=Executors.newFixedThreadPool(2)) {
            var writer=threads.submit(() -> new IdDocumentOcrService(jdbc,client,Runnable::run,true,1568,20_000_000,false).run(IdDocumentOcrService.Target.INTAKE,intake));
            assertThat(providerEntered.await(5,TimeUnit.SECONDS)).isTrue();
            var signing=threads.submit(() -> tx.executeWithoutResult(s -> {
                sign("{}"); signatureWritten.countDown();
                try {if(!signatureCommit.await(5,TimeUnit.SECONDS)) throw new IllegalStateException("test signature timeout");}
                catch(InterruptedException interrupted) {Thread.currentThread().interrupt();throw new IllegalStateException(interrupted);}
            }));
            try {
                assertThat(signatureWritten.await(5,TimeUnit.SECONDS)).isTrue();
                providerRelease.countDown();
                assertThatThrownBy(() -> writer.get(300,TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
            } finally {providerRelease.countDown();signatureCommit.countDown();}
            signing.get(5,TimeUnit.SECONDS);writer.get(5,TimeUnit.SECONDS);
        } finally {providerRelease.countDown();signatureCommit.countDown();}
        assertThat(jdbc.queryForObject("SELECT doc_type FROM customer_id_document_intake WHERE id=?",String.class,intake)).isEqualTo("運転免許証");
        assertThat(jdbc.queryForObject("SELECT ocr_status FROM customer_id_document_intake WHERE id=?",String.class,intake)).isEqualTo("PENDING");
    }

    private void sign(String clientDisplay) {
        tx.executeWithoutResult(s -> new CounterSignatureService(jdbc).save(new CounterSignatureService.SaveCommand(
                session, device, Base64.getEncoder().encodeToString(image), "[[1,2,3]]", 20, 12, 3, 1, 500, false, "TOUCH", 1000L, clientDisplay, null)));
    }
    private void linkAndLedger() {
        tx.executeWithoutResult(s -> {
            jdbc.update("UPDATE counter_sessions SET slip_id=?,status='COMPLETED',submitted_at=CURRENT_TIMESTAMP,signed_at=CURRENT_TIMESTAMP,collected_at=CURRENT_TIMESTAMP,submitted_json='{\"declared\":{}}' WHERE id=?", slip, session);
            jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,?,1,CURRENT_TIMESTAMP)", session, slip);
            new CounterSignatureService(jdbc).attachToSlip(session, slip);
            new SlipLegalLedgerService(jdbc).upsertFor(slip, SlipLegalLedgerService.Origin.WEB, "合成担当");
        });
    }
    private static byte[] png(int w, int h) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB), "png", out);
        return out.toByteArray();
    }
    /** 紙の幅で折り返した文を 1 続きにして読む（注記は欄の幅で必ず折れる） */
    private static String flat(byte[] bytes) throws Exception { return text(bytes).replaceAll("\\s+",""); }

    private static String text(byte[] bytes) throws Exception {
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            StringBuilder out = new StringBuilder();
            for (int i=1; i<=doc.getNumberOfPages(); i++) out.append(PdfTextExtractor.getTextFromPage(doc.getPage(i))).append('\n');
            return Normalizer.normalize(out, Normalizer.Form.NFKC);
        }
    }
}
