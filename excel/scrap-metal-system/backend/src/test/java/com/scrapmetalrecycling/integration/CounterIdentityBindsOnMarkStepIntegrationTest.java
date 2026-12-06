package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 <b>便1 の最後の 1 ホップが本当に起きるか</b>を実 DB で見る。
 *
 * <h2>なぜこのテストが要るのか</h2>
 *
 * <p>便1 では判断（{@code CounterIdentityMatch}）も問い合わせ（{@code CounterIdentityService}）も
 * 書き、純関数のテストも実 DB のテストも通していた。それでも
 * <b>機能は一度も起きなかった</b> —— 呼ぶ人が一人も居なかったから
 * （2026-09-20 に数えたら参照 0 件）。</p>
 *
 * <p>純関数のテストは「判断が正しいか」しか言わない。
 * <b>「客が画面を進めたときに、その判断が実際に走るか」</b>は、
 * 入口（{@code markStep}）から叩いて DB を読むしかない。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("便1: 客が段を進めた瞬間に、証明書から人を引き当てる（実 DB）")
class CounterIdentityBindsOnMarkStepIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("identity_bind_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private CounterSessionService sessions;
    private UUID deviceId;

    @BeforeAll
    static void migrate() throws Exception {
        DataSource ds = new SimpleDriverDataSource(
                new org.postgresql.Driver(), POSTGRES.getJdbcUrl(),
                POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void setUp() {
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM customer_id_documents");
        jdbc.update("DELETE FROM customers");
        jdbc.update("DELETE FROM counter_devices");
        deviceId = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, "
                        + " code_lookup, status, issued_at, issued_by) "
                        + "VALUES (?,'受付①','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')",
                deviceId, "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), now);
    }

    @Test
    @DisplayName("🔴 氏名＋生年月日が一致する控えが 1 件 → customer_id が入り、PC に名前が出る")
    void 一件に絞れたら顧客が入る() {
        long id = customerWithIdDoc("駒場 誠", LocalDate.of(1970, 3, 5), "8888");
        UUID session = liveSession("8888");

        scannedId(session, "駒場 誠", LocalDate.of(1970, 3, 5));

        sessions.markStep(session, deviceId, "PROFILE", declared("駒場 誠"));

        assertThat(customerOf(session)).as("操作員が一度も選んでいないのに顧客が決まる").isEqualTo(id);
        assertThat(resolutionOf(session)).contains("\"outcome\":\"ONE\"").contains("\"reason\"");
    }

    /* 大王 2026-09-25 19:2x 問答卡で規則が変わった: 生年月日が一致すれば、氏名は部分一致（姓だけ・名だけ）で当てる。
       本番 19:13 は Google が姓の 1 字だけを読み、旧規則（全名の完全一致）では新しい顧客が作られた。
       それまでこの試験は「姓だけでは当てない」を固定していた —— 裁定が逆になったので期待を反転した。 */
    @Test
    @DisplayName("🔴 生年月日が一致すれば、OCR が姓だけ読んでも引き当てる（大王 2026-09-25 19:2x）")
    void 姓だけでも当たる() {
        long id = customerWithIdDoc("駒場 誠", LocalDate.of(1970, 3, 5), "8888");
        UUID session = liveSession("8888");

        scannedId(session, "駒場", LocalDate.of(1970, 3, 5));

        sessions.markStep(session, deviceId, "PROFILE", declared("駒場"));

        assertThat(customerOf(session)).isEqualTo(id);
        assertThat(resolutionOf(session)).contains("\"outcome\":\"ONE\"");
    }

    @Test
    @DisplayName("🔴 反例: 生年月日が同じでも、氏名も住所も違う人には当てない（理由を残す）")
    void 同じ生年月日の他人には当てない() {
        customerWithIdDoc("山田 花子", LocalDate.of(1970, 3, 5), "8888");
        UUID session = liveSession("8888");

        scannedId(session, "駒場 誠", LocalDate.of(1970, 3, 5));

        sessions.markStep(session, deviceId, "PROFILE", declared("駒場 誠"));

        assertThat(customerOf(session)).isNull();
        assertThat(resolutionOf(session)).contains("NOT_FOUND");
    }

    @Test
    @DisplayName("🔴 同姓同生年月日が 2 人 → 黙って 1 人目を選ばず、理由を残す")
    void 複数当たったら決めない() {
        customerWithIdDoc("佐藤 一郎", LocalDate.of(1980, 1, 1), "1234");
        customerWithIdDoc("佐藤 一郎", LocalDate.of(1980, 1, 1), "5678");
        UUID session = liveSession("1234");

        scannedId(session, "佐藤 一郎", LocalDate.of(1980, 1, 1));

        sessions.markStep(session, deviceId, "PROFILE", declared("佐藤 一郎"));

        assertThat(customerOf(session)).as("機械が選ばない").isNull();
        assertThat(resolutionOf(session)).contains("AMBIGUOUS");
    }

    @Test
    @DisplayName("当たらなくても理由は残す —— 黙ると PC は「なぜ名前が出ないか」を言えない")
    void 当たらなくても理由を残す() {
        UUID session = liveSession("9999");
        scannedId(session, "新規 太郎", LocalDate.of(1990, 12, 31));
        sessions.markStep(session, deviceId, "PROFILE", declared("新規 太郎"));

        assertThat(customerOf(session)).isNull();
        assertThat(resolutionOf(session)).contains("NOT_FOUND");
    }

    @Test
    @DisplayName("🔴 〔2026-10-22 で反転〕誰にも当たらなくても、同じ車号の姓だけの以前のお客様を手掛かり（hints）に載せない・結び付けもしない（大王「没扫过证件…不要再弹出来干扰」）")
    void 以前のお客様を手掛かりに載せない() {
        long sato = jdbc.queryForObject("INSERT INTO customers (plate_no, name, created_at, updated_at) "
                + "VALUES ('3456', '佐藤', now(), now()) RETURNING id", Long.class);
        UUID session = liveSession("3456");
        scannedId(session, "佐藤 祥泰", LocalDate.of(1990, 12, 31));
        sessions.markStep(session, deviceId, "PROFILE", declared("佐藤 祥泰"));

        assertThat(customerOf(session)).as("機械は結び付けない（押すのは操作員）").isNull();
        assertThat(resolutionOf(session)).as("佐藤 (id=%d) を手掛かりに載せない", sato).contains("NOT_FOUND").contains("\"hints\":[]");
    }

    @Test
    @DisplayName("🔴 〔2026-10-22 で反転〕PC が後から打った車号（表示にだけ載る）でも、同じ車号の以前のお客様を手掛かりに載せない")
    void 後から打った車号でも以前のお客様を手掛かりに載せない() {
        long sato = jdbc.queryForObject("INSERT INTO customers (plate_no, name, created_at, updated_at) "
                + "VALUES ('3456', '佐藤', now(), now()) RETURNING id", Long.class);
        UUID session = liveSession(null);
        jdbc.update("UPDATE counter_sessions SET display_json = '{\"plateNo\":\"3456\"}' WHERE id = ?", session);
        scannedId(session, "佐藤 祥泰", LocalDate.of(1990, 12, 31));
        sessions.markStep(session, deviceId, "PROFILE", declared("佐藤 祥泰"));

        assertThat(customerOf(session)).isNull();
        assertThat(resolutionOf(session)).as("佐藤 (id=%d) を手掛かりに載せない", sato).contains("NOT_FOUND").contains("\"hints\":[]");
    }

    @Test
    @DisplayName("🔴 操作員が既に選んだ顧客を機械が上書きしない。それでも証明書の照合は走り、結果を「手選び」の印つきで残す（④・0 の決定 2026-09-27）")
    void 既に決まっている顧客は動かさない() {
        long chosen = customerWithIdDoc("鈴木 花子", LocalDate.of(1975, 6, 6), "1111");
        long other = customerWithIdDoc("駒場 誠", LocalDate.of(1970, 3, 5), "8888");
        UUID session = liveSession("8888");
        jdbc.update("UPDATE counter_sessions SET customer_id = ? WHERE id = ?", chosen, session);
        scannedId(session, "駒場 誠", LocalDate.of(1970, 3, 5));

        sessions.markStep(session, deviceId, "PROFILE", declared("駒場 誠"));

        assertThat(customerOf(session)).as("操作員の選択が勝つ（customer_id は動かさない）").isEqualTo(chosen);
        assertThat(other).isNotEqualTo(chosen);
        /* 🔴 以前はここで「引き当てを試みてすらいない（resolution は null）」を見ていた —— 手選びの受付では
           G6（選んだ人 ≠ 証件の人 → 証件の人へ付け替えて知らせる・09-27 裁定）が材料を持てず、永久に働かなかった。
           ④ から照合は走らせ、結果に pickedCustomerId（手選び）を付ける。自動転記はこの印を見て書かない。 */
        String resolution = resolutionOf(session);
        assertThat(resolution).as("手選びでも照合の結果は残す").contains("\"outcome\":\"ONE\"")
                .contains("\"customerId\":" + other).contains("\"pickedCustomerId\":" + chosen);
    }

    @Test
    @DisplayName("何度呼んでも壊れない（段を行き来しても同じ結果）")
    void 冪等() {
        long id = customerWithIdDoc("駒場 誠", LocalDate.of(1970, 3, 5), "8888");
        UUID session = liveSession("8888");
        scannedId(session, "駒場 誠", LocalDate.of(1970, 3, 5));
        // 署名へ入る申告は電話・住所つき（2026-10-11: 本人確認が要る受付は空の電話・住所で署名へ進めない）
        String d = "{\"declared\":{\"name\":\"駒場 誠\",\"phone\":\"000-0000-0001\",\"address\":\"架空県一丁目\"}}";

        sessions.markStep(session, deviceId, "PROFILE", d);
        sessions.markStep(session, deviceId, "SIGNATURE", d);
        sessions.markStep(session, deviceId, "DETAILS", d);

        assertThat(customerOf(session)).isEqualTo(id);
    }

    @Test
    @DisplayName("🔴 申告が壊れていても段は進む（引き当ては取引の前提ではない）")
    void 壊れた申告でも段は進む() {
        UUID session = liveSession("8888");
        sessions.markStep(session, deviceId, "PROFILE", "{壊れた JSON");
        String step = jdbc.queryForObject(
                "SELECT step FROM counter_sessions WHERE id = ?", String.class, session);
        assertThat(step).isEqualTo("PROFILE");
    }

    @Test
    @DisplayName("🔴 法人の受付でも、壊れた申告で段は止まらない（#444 の会社名正規化は読める申告だけ）")
    void 法人でも壊れた申告で段は進む() {
        LocalDateTime now = LocalDateTime.now();
        long company = jdbc.queryForObject("INSERT INTO customers (name, customer_kind, created_at, updated_at) "
                + "VALUES ('架空商事', 'CORPORATE', ?, ?) RETURNING id", Long.class, now, now);
        UUID session = liveSession("8888");
        jdbc.update("UPDATE counter_sessions SET customer_id = ?, display_json = ? WHERE id = ?",
                company, "{\"partyKind\":\"CORPORATE\"}", session);
        sessions.markStep(session, deviceId, "PROFILE", "{壊れた JSON");
        String step = jdbc.queryForObject(
                "SELECT step FROM counter_sessions WHERE id = ?", String.class, session);
        assertThat(step).isEqualTo("PROFILE");
    }

    /* ════════ 大王裁定 2026-09-25 14:1x: 認人は「氏名＋生年月日」（氏名は客が iPad で直した物を優先） ════════
       本番 13:50〜13:59 の実測: Google OCR は同じ免許証の住所を毎回違って読んだ（例「1-2-3」→「1-2-浜」の形。番地は架空に置換）が、
       生年月日は 3 回とも正しかった。「氏名＋証件住所」の完全一致は Google の読みに対して脆すぎた。 */

    @Test
    @DisplayName("🔴 申告の生年月日は使わない —— 証明書から生年月日が読めなければ引き当てない")
    void 証件の生年月日が無ければ当てない() {
        customerWithIdDoc("駒場 誠", LocalDate.of(1970, 3, 5), "8888");
        UUID session = liveSession("8888");
        scannedId(session, "駒場 誠", null);
        // 申告の生年月日は<b>わざと</b>入れる（客の画面には出ない値・裁定 22）。これで当たるなら申告から取っている
        sessions.markStep(session, deviceId, "PROFILE",
                "{\"declared\":{\"name\":\"駒場 誠\",\"birthDate\":\"1970-03-05\"}}");

        assertThat(customerOf(session)).as("証明書の生年月日が無ければ決めない").isNull();
    }

    @Test
    @DisplayName("🔴 住所の OCR が毎回違っても、氏名＋生年月日で同じ人に当たる（本番 13:56 の再現）")
    void 住所の読みが違っても当たる() {
        long id = customerWithIdDoc("試験 太郎", LocalDate.of(1975, 1, 1), "8888");
        jdbc.update("UPDATE customer_id_documents SET id_address = ? WHERE customer_id = ?",
                "東京都千代田区試験町1-2-3テストハイツ101", id);
        jdbc.update("UPDATE customers SET phone = ? WHERE id = ?", "080-0000-0000", id);
        UUID session = liveSession("8888");
        scannedId(session, "試験 太郎", LocalDate.of(1975, 1, 1), "東京都千代田区試験町1-2-浜テストハイツ101");

        assertThat(sessions.readingFor(session, deviceId).returning())
                .as("iPad の回填が出る").isNotNull();
        sessions.markStep(session, deviceId, "PROFILE", declared("試験 太郎"));
        assertThat(customerOf(session)).as("PC の認人も同じ人に当たる").isEqualTo(id);
    }

    @Test
    @DisplayName("🔴 氏名は申告が勝つ —— 客が直した＝OCR が読み違えた")
    void 氏名は申告が勝つ() {
        long id = customerWithIdDoc("髙橋 実", LocalDate.of(1965, 8, 8), "4321");
        UUID session = liveSession("4321");
        // OCR は「高橋 実」と読んだが、客が「髙橋 実」へ直した（裁定 C-0 の表）
        scannedId(session, "高橋 実", LocalDate.of(1965, 8, 8));

        sessions.markStep(session, deviceId, "PROFILE", declared("髙橋 実"));

        assertThat(customerOf(session)).as("直された氏名で当てる").isEqualTo(id);
    }

    @Test
    @DisplayName("再来店: 証明書の全名と生年月日が一意なら、同じ端末へ旧電話と車牌を返す")
    void 再来店の電話を返す() {
        long id = customerWithIdDoc("駒場 誠", LocalDate.of(1970, 3, 5), "8888");
        jdbc.update("UPDATE customers SET phone = ?, plate_region = ?, plate_class = ?, plate_kana = ? WHERE id = ?",
                "090-1111-2222", "品川", "300", "あ", id);
        jdbc.update("UPDATE customers SET address = ? WHERE id = ?", "変更後の連絡住所", id);
        UUID session = liveSession("8888");
        scannedId(session, "駒場 誠", LocalDate.of(1970, 3, 5));

        var read = sessions.readingFor(session, deviceId);
        String currentSha = jdbc.queryForObject("SELECT i.sha256 FROM counter_sessions s JOIN customer_id_document_intake i ON i.id=s.intake_id WHERE s.id=?", String.class, session);
        assertThat(new com.fasterxml.jackson.databind.ObjectMapper().valueToTree(read).path("intakeSha256").asText())
                .as("現在の預かりの指紋を返す。画面や電話から推測しない")
                .isEqualTo(currentSha);
        assertThat(read.intakeId()).as("再走査の照合鍵は現在の預かり ID")
                .isEqualTo(jdbc.queryForObject("SELECT intake_id FROM counter_sessions WHERE id = ?",
                        Long.class, session));
        assertThat(read.returning()).isNotNull();
        assertThat(read.returning().phone()).isEqualTo("090-1111-2222");
        assertThat(read.returning().plateRegion()).isEqualTo("品川");
        var otherDevice = sessions.readingFor(session, UUID.randomUUID());
        assertThat(otherDevice.returning()).as("別端末からは既存電話を読めない").isNull();
        assertThat(otherDevice.intakeId()).as("別端末へ預かり ID も渡さない").isNull();
        assertThat(new com.fasterxml.jackson.databind.ObjectMapper().valueToTree(otherDevice).path("intakeSha256").isNull()).isTrue();
    }

    @Test
    @DisplayName("🔴 車号の補助（大王 2026-09-27 14:1x）: 控えの無い老客でも、同じ車号＋姓＋住所 50% 以上なら電話・職業だけ返す")
    void 車号の補助で電話と職業を返す() {
        LocalDateTime now = LocalDateTime.now();
        long id = jdbc.queryForObject("INSERT INTO customers (name, plate_no, address, phone, occupation, plate_region, "
                        + "created_at, updated_at) VALUES ('駒場 誠', '8888', '東京都中野区1-2-3', '090-3333-4444', '自営業', '品川', ?, ?) RETURNING id",
                Long.class, now, now);
        UUID session = liveSession("8888");
        scannedId(session, "駒場", null, "東京都中野区1-2-3 コーポ");   // 生年月日は読めなかった

        var returning = sessions.readingFor(session, deviceId).returning();
        assertThat(returning).isNotNull();
        assertThat(returning.phone()).isEqualTo("090-3333-4444");
        assertThat(returning.occupation()).isEqualTo("自営業");
        assertThat(returning.plateRegion()).as("車牌は証明書の一意照合だけ").isNull();
        assertThat(returning.address()).as("住所も証明書の一意照合だけ").isNull();

        UUID otherPlate = liveSession("7777");
        scannedId(otherPlate, "駒場", null, "東京都中野区1-2-3 コーポ");
        assertThat(sessions.readingFor(otherPlate, deviceId).returning()).as("同じ氏名でも車号が違えば出さない").isNull();
        assertThat(id).isPositive();
    }

    @Test
    @DisplayName("🔴 PC が客 X を挂けていて証明書が X と矛盾する受付では、車号の補助で同じ車号の別の客 Y の電話を出さない（A の査読 #409）")
    void 挂けた客がいれば車号の補助は使わない() {
        long x = customerWithIdDoc("駒場 誠", LocalDate.of(1970, 3, 5), "8888");
        jdbc.update("UPDATE customers SET phone = '090-0000-0001' WHERE id = ?", x);
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO customers (name, plate_no, address, phone, occupation, created_at, updated_at) "
                + "VALUES ('駒場 太一', '8888', '東京都中野区1-2-3', '090-0000-0002', '自営業', ?, ?)", now, now);
        UUID session = liveSession("8888");
        jdbc.update("UPDATE counter_sessions SET customer_id = ? WHERE id = ?", x, session);
        // 読めた生年月日は X の控えと食い違う（attachedProfile は出さない）。氏名・住所は同じ車号の Y にも当たる形
        scannedId(session, "駒場", LocalDate.of(1971, 3, 5), "東京都中野区1-2-3");

        assertThat(sessions.readingFor(session, deviceId).returning()).isNull();
    }

    @Test
    @DisplayName("🔴 法人の受付では車号の補助を使わない（担当者を車号で引き当てない・A の査読 #409）")
    void 法人の受付では車号の補助を使わない() {
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO customers (name, plate_no, address, phone, occupation, created_at, updated_at) "
                + "VALUES ('駒場 誠', '8888', '東京都中野区1-2-3', '090-3333-4444', '自営業', ?, ?)", now, now);
        UUID session = liveSession("8888");
        jdbc.update("UPDATE counter_sessions SET display_json = '{\"partyKind\":\"CORPORATE\"}' WHERE id = ?", session);
        scannedId(session, "駒場", null, "東京都中野区1-2-3");

        assertThat(sessions.readingFor(session, deviceId).returning()).isNull();
    }

    @Test
    @DisplayName("🔴 再来店: 前回答えた職業も返す（本人確認書 ②・大王 12:0x「问一次，以后自动带出」）")
    void 再来店の職業を返す() {
        long id = customerWithIdDoc("駒場 誠", LocalDate.of(1970, 3, 5), "8888");
        jdbc.update("UPDATE customers SET occupation = ? WHERE id = ?", "自営業", id);
        UUID session = liveSession("8888");
        scannedId(session, "駒場 誠", LocalDate.of(1970, 3, 5));

        var read = sessions.readingFor(session, deviceId);
        assertThat(read.returning()).isNotNull();
        assertThat(read.returning().occupation()).isEqualTo("自営業");
    }

    @Test
    @DisplayName("🔴 再来店: 証明書で一意に当たった老客には主档の住所も返す（大王 2026-09-26 問答卡「带出上次的住址，客人可改」）")
    void 再来店の住所を返す() {
        long id = customerWithIdDoc("駒場 誠", LocalDate.of(1970, 3, 5), "8888");
        jdbc.update("UPDATE customers SET address = ? WHERE id = ?", "架空県架空市本町1-2-3", id);
        UUID session = liveSession("8888");
        scannedId(session, "駒場 誠", LocalDate.of(1970, 3, 5));

        var read = sessions.readingFor(session, deviceId);
        assertThat(read.returning()).isNotNull();
        assertThat(read.returning().address()).isEqualTo("架空県架空市本町1-2-3");
    }

    /**
     * 🔴 本番 2026-09-25 13:59（大王の実測）: Google OCR が氏名を「ムヒ」と読み、客が iPad で直したのに、
     * 回填は OCR の原文の氏名で引いていたので出なかった。認人（Binder）と同じく<b>客が直した氏名を優先</b>する。
     */
    @Test
    @DisplayName("🔴 再来店: OCR が氏名を読み違えても、客が直した氏名で旧電話を返す")
    void 客が直した氏名で電話を返す() {
        long id = customerWithIdDoc("駒場 誠", LocalDate.of(1970, 3, 5), "8888");
        jdbc.update("UPDATE customers SET phone = ?, plate_region = ? WHERE id = ?", "090-1111-2222", "品川", id);
        UUID session = liveSession("8888");
        scannedId(session, "ムヒ", LocalDate.of(1970, 3, 5));                                   // OCR の読み違い
        assertThat(sessions.readingFor(session, deviceId).returning()).as("直す前は当たらない").isNull();

        jdbc.update("UPDATE counter_sessions SET submitted_json = ? WHERE id = ?", declared("駒場 誠"), session);

        var read = sessions.readingFor(session, deviceId);
        assertThat(read.returning()).as("客が直した氏名＋証明書の生年月日で当たる").isNotNull();
        assertThat(read.returning().phone()).isEqualTo("090-1111-2222");
        assertThat(read.returning().plateRegion()).isEqualTo("品川");
    }

    @Test
    @DisplayName("再来店: 同名でも生年月日が違えば旧電話を返さない")
    void 生年月日が違えば返さない() {
        long id = customerWithIdDoc("駒場 誠", LocalDate.of(1970, 3, 5), "8888");
        jdbc.update("UPDATE customers SET phone = ? WHERE id = ?", "090-1111-2222", id);
        UUID session = liveSession("8888");
        scannedId(session, "駒場 誠", LocalDate.of(1971, 3, 5));
        assertThat(sessions.readingFor(session, deviceId).returning()).isNull();
    }

    @Test
    @DisplayName("再来店: 控えに生年月日が無ければ、名前だけで旧電話を返さない")
    void 控えに生年月日が無ければ返さない() {
        long id = customerWithIdDoc("駒場 誠", LocalDate.of(1970, 3, 5), "8888");
        jdbc.update("UPDATE customer_id_documents SET id_birth_date = NULL WHERE customer_id = ?", id);
        jdbc.update("UPDATE customers SET phone = ? WHERE id = ?", "090-1111-2222", id);
        UUID session = liveSession("8888");
        // ⚠️ 住所は違う読み —— 同じ車号＋氏名＋住所 50% 以上なら車号の補助で返す（大王 2026-09-27 14:1x・上の試験）。
        //    ここが守るのは「名前だけでは返さない」
        scannedId(session, "駒場 誠", LocalDate.of(1970, 3, 5), "北海道札幌市北区9-9-9");
        assertThat(sessions.readingFor(session, deviceId).returning()).isNull();
    }

    @Test
    @DisplayName("再来店: 名前が違えば同じ生年月日でも電話を返さない")
    void 氏名が違えば返さない() {
        long id = customerWithIdDoc("駒場 誠", LocalDate.of(1970, 3, 5), "8888");
        jdbc.update("UPDATE customers SET phone = ? WHERE id = ?", "090-1111-2222", id);
        UUID session = liveSession("8888");
        scannedId(session, "別人 太郎", LocalDate.of(1970, 3, 5));
        assertThat(sessions.readingFor(session, deviceId).returning()).isNull();
    }

    @Test
    @DisplayName("再来店: 同名同生年月日が二人なら電話を一切返さない（操作員が選ぶ）")
    void 二人に当たれば返さない() {
        long first = customerWithIdDoc("駒場 誠", LocalDate.of(1970, 3, 5), "8888");
        long second = customerWithIdDoc("駒場 誠", LocalDate.of(1970, 3, 5), "9999");
        jdbc.update("UPDATE customers SET phone = ? WHERE id = ?", "090-1111-2222", first);
        jdbc.update("UPDATE customers SET phone = ? WHERE id = ?", "090-3333-4444", second);
        UUID session = liveSession("8888");
        scannedId(session, "駒場 誠", LocalDate.of(1970, 3, 5));
        assertThat(sessions.readingFor(session, deviceId).returning()).isNull();
    }

    @Test
    @DisplayName("再来店: PC が別の顧客を選んでいたら電話を返さない")
    void PC選択が違えば返さない() {
        customerWithIdDoc("駒場 誠", LocalDate.of(1970, 3, 5), "8888");
        long other = customerWithIdDoc("鈴木 花子", LocalDate.of(1975, 6, 6), "1111");
        UUID session = liveSession("8888");
        jdbc.update("UPDATE counter_sessions SET customer_id = ? WHERE id = ?", other, session);
        scannedId(session, "駒場 誠", LocalDate.of(1970, 3, 5));
        assertThat(sessions.readingFor(session, deviceId).returning()).isNull();
    }

    @Test
    @DisplayName("法人: 証明書とPC選択が同じ運転手のときだけ、その人の電話を返す")
    void 法人の別運転手を混ぜない() {
        LocalDateTime now = LocalDateTime.now();
        long company = jdbc.queryForObject("INSERT INTO customers (name, customer_kind, created_at, updated_at) "
                + "VALUES ('架空商事', 'CORPORATE', ?, ?) RETURNING id", Long.class, now, now);
        long driverA = contact(company, "甲 太郎", "090-1111-2222", now);
        long driverB = contact(company, "乙 次郎", "090-3333-4444", now);
        contactDocument(company, driverA, "甲 太郎", now);
        contactDocument(company, driverB, "乙 次郎", now);
        UUID session = liveSession("8888");
        jdbc.update("UPDATE counter_sessions SET customer_id = ?, display_json = ? WHERE id = ?",
                company, "{\"partyKind\":\"CORPORATE\",\"contact\":{\"id\":" + driverB + "}}", session);
        scannedId(session, "甲 太郎", CONTACT_BIRTH);
        assertThat(sessions.readingFor(session, deviceId).returning())
                .as("甲の証明書では乙の電話を返さない").isNull();
        jdbc.update("UPDATE counter_sessions SET display_json = ? WHERE id = ?",
                "{\"partyKind\":\"CORPORATE\",\"contact\":{\"id\":" + driverA + "}}", session);
        assertThat(sessions.readingFor(session, deviceId).returning().phone()).isEqualTo("090-1111-2222");
    }

    @Test
    @DisplayName("🔴 法人: 担当者が証明書で一意に当たっても、主档の住所（会社の所在地）は返さない（A の査読 #342）")
    void 法人には主档の住所を返さない() {
        LocalDateTime now = LocalDateTime.now();
        long company = jdbc.queryForObject("INSERT INTO customers (name, customer_kind, address, created_at, updated_at) "
                + "VALUES ('架空商事', 'CORPORATE', '架空県架空市本町9-9', ?, ?) RETURNING id", Long.class, now, now);
        long driver = contact(company, "甲 太郎", "090-1111-2222", now);
        contactDocument(company, driver, "甲 太郎", now);
        UUID session = liveSession("8888");
        jdbc.update("UPDATE counter_sessions SET customer_id = ?, display_json = ? WHERE id = ?",
                company, "{\"partyKind\":\"CORPORATE\",\"contact\":{\"id\":" + driver + "}}", session);
        scannedId(session, "甲 太郎", CONTACT_BIRTH);

        var returning = sessions.readingFor(session, deviceId).returning();
        assertThat(returning).as("陽性対照: 担当者は一意に当たっている").isNotNull();
        assertThat(returning.phone()).isEqualTo("090-1111-2222");
        assertThat(returning.address()).as("会社の所在地は来店者本人の住所ではない").isNull();
    }

    @Test
    @DisplayName("法人の旧写しは担当者未紐付けなら、個人客として会社電話を返さない")
    void 法人の旧写しから会社電話を漏らさない() {
        LocalDateTime now = LocalDateTime.now();
        long company = jdbc.queryForObject("INSERT INTO customers (name, phone, created_at, updated_at) "
                + "VALUES ('株式会社 架空商事', '045-111-2222', ?, ?) RETURNING id", Long.class, now, now);
        jdbc.update("INSERT INTO customer_id_documents "
                        + "(customer_id, side, mime, byte_size, sha256, image_bytes, source, "
                        + "id_name, id_address, id_birth_date, created_at) VALUES (?, 'FRONT', 'image/jpeg', 1, ?, ?, "
                        + "'UPLOAD', '甲 太郎', '東京都中野区1-2-3', ?, ?)",
                company, "sha-company", new byte[]{1}, CONTACT_BIRTH, now);
        UUID session = liveSession("8888");
        scannedId(session, "甲 太郎", CONTACT_BIRTH);
        assertThat(sessions.readingFor(session, deviceId).returning()).isNull();
    }

    /* ══════════════ 🔴 PC が既に客を挂けた受付（大王 2026-09-27 09:2x「第二次再也不需要了」） ══════════════
       本番 09:18: PC が挂けた客（証件の控えが無い老客・同日 2 回目の客）では、証件の一意照合が
       成り立たないので電話も職業も空で出て、客がまた打たされた。挂けてある客の主档から出す。 */

    @Test
    @DisplayName("🔴 PC が挂けた老客（証明書の控えなし）: 主档の電話と職業を返す。住所・車牌は返さない")
    void PCが挂けた客の電話と職業を返す() {
        LocalDateTime now = LocalDateTime.now();
        long id = jdbc.queryForObject("INSERT INTO customers (name, phone, occupation, address, plate_region, "
                + "created_at, updated_at) VALUES ('架空 一郎', '090-5555-6666', '会社員', '架空県架空市1-1', '品川', ?, ?) "
                + "RETURNING id", Long.class, now, now);
        UUID session = liveSession("8888");
        jdbc.update("UPDATE counter_sessions SET customer_id = ? WHERE id = ?", id, session);
        scannedId(session, "架空 一郎", LocalDate.of(1960, 1, 1));

        var returning = sessions.readingFor(session, deviceId).returning();
        assertThat(returning).as("挂けてある客なら証明書の控えが無くても出す").isNotNull();
        assertThat(returning.phone()).isEqualTo("090-5555-6666");
        assertThat(returning.occupation()).isEqualTo("会社員");
        assertThat(returning.address()).as("住所は証明書で一意に認めた客だけ（09-26 22:2x）").isNull();
        assertThat(returning.plateRegion()).as("車牌は証明書で認めた客だけ（09-25）").isNull();
        assertThat(sessions.readingFor(session, UUID.randomUUID()).returning())
                .as("別端末からは読めない").isNull();
    }

    @Test
    @DisplayName("🔴 PC が挂けた客: 読みの生年月日が控えと食い違えば別人なので返さない")
    void 挂けた客と証件が食い違えば返さない() {
        long chosen = customerWithIdDoc("鈴木 花子", LocalDate.of(1975, 6, 6), "1111");
        jdbc.update("UPDATE customers SET phone = ?, occupation = ? WHERE id = ?", "090-7777-8888", "自営業", chosen);
        UUID session = liveSession("1111");
        jdbc.update("UPDATE counter_sessions SET customer_id = ? WHERE id = ?", chosen, session);
        scannedId(session, "架空 三郎", LocalDate.of(1980, 2, 2));
        assertThat(sessions.readingFor(session, deviceId).returning()).isNull();

        // 陽性対照: 同じ客の生年月日なら（氏名の読みが崩れていても）出す
        scannedId(session, "ムヒ", LocalDate.of(1975, 6, 6));
        var returning = sessions.readingFor(session, deviceId).returning();
        assertThat(returning).isNotNull();
        assertThat(returning.phone()).isEqualTo("090-7777-8888");
        assertThat(returning.occupation()).isEqualTo("自営業");
    }

    @Test
    @DisplayName("🔴 法人: PC が挂けた担当者（証明書の控えなし）の電話と会社電話を返す。職業は返さない")
    void PCが挂けた法人担当者の電話を返す() {
        LocalDateTime now = LocalDateTime.now();
        long company = jdbc.queryForObject("INSERT INTO customers (name, customer_kind, phone, occupation, "
                + "created_at, updated_at) VALUES ('架空商事', 'CORPORATE', '045-111-2222', '会社員', ?, ?) "
                + "RETURNING id", Long.class, now, now);
        long driver = contact(company, "甲 太郎", "090-1111-2222", now);
        UUID session = liveSession("8888");
        jdbc.update("UPDATE counter_sessions SET customer_id = ?, display_json = ? WHERE id = ?",
                company, "{\"partyKind\":\"CORPORATE\",\"contact\":{\"id\":" + driver + "}}", session);
        scannedId(session, "甲 太郎", CONTACT_BIRTH);

        var returning = sessions.readingFor(session, deviceId).returning();
        assertThat(returning).isNotNull();
        assertThat(returning.phone()).isEqualTo("090-1111-2222");
        assertThat(returning.companyPhone()).isEqualTo("045-111-2222");
        assertThat(returning.occupation()).as("法人の来店者には職業を聞かない").isNull();
    }

    @Test
    @DisplayName("🔴 個人として送った受付に法人の客が挂かっていても、会社の電話を本人の電話として出さない")
    void 個人の受付に法人が挂かれば返さない() {
        LocalDateTime now = LocalDateTime.now();
        long company = jdbc.queryForObject("INSERT INTO customers (name, customer_kind, phone, created_at, updated_at) "
                + "VALUES ('架空商事', 'CORPORATE', '045-111-2222', ?, ?) RETURNING id", Long.class, now, now);
        UUID session = liveSession("8888");
        jdbc.update("UPDATE counter_sessions SET customer_id = ? WHERE id = ?", company, session);
        scannedId(session, "甲 太郎", CONTACT_BIRTH);
        assertThat(sessions.readingFor(session, deviceId).returning()).isNull();
    }

    /** 法人の担当者の証件の生年月日（試験用の架空値） */
    private static final LocalDate CONTACT_BIRTH = LocalDate.of(1985, 1, 2);

    private long contact(long company, String name, String phone, LocalDateTime now) {
        return jdbc.queryForObject("INSERT INTO customer_contacts (customer_id, name, phone, created_at, updated_at) "
                + "VALUES (?, ?, ?, ?, ?) RETURNING id", Long.class, company, name, phone, now, now);
    }

    private void contactDocument(long company, long contactId, String name, LocalDateTime now) {
        jdbc.update("INSERT INTO customer_id_documents "
                        + "(customer_id, contact_id, side, mime, byte_size, sha256, image_bytes, source, "
                        + "id_name, id_address, id_birth_date, created_at) VALUES (?, ?, 'FRONT', 'image/jpeg', 1, ?, ?, "
                        + "'UPLOAD', ?, '東京都中野区1-2-3', ?, ?)",
                company, contactId, "sha-" + contactId, new byte[]{1}, name, CONTACT_BIRTH, now);
    }

    /* ───────── 下ごしらえ ───────── */

    /**
     * 🔴 <b>本番の実物と同じ形。生年月日は入れない。</b>
     *
     * <p>【実測 2026-09-20・本番】`submitted_json` の `declared` に現れる鍵は
     * phone / address / name / edited / age / occupation / 車牌 3 項 / 法人 3 項の 12 種で、
     * <b>`birthDate` は 1 件も無い</b>（全履歴 13 件を鍵で普査）。
     * 設計上そうなっている —— 客の画面に出るのは 氏名・住所・電話・明細・合計 の 5 つだけで
     * （裁定 23）、生年月日は後端が握ったまま出さない（裁定 22）。</p>
     *
     * <p>⚠️ <b>ここに `birthDate` を足して緑にしてはいけない。</b>それは
     * 「真の入口が決して作らない材料」を自分で作って通す形で、
     * 当窓が 2026-09-20 に実際にやった誤りそのもの ——
     * 局所は緑、本番では<b>一度も起きない</b>。</p>
     */
    private String declared(String name) {
        return "{\"declared\":{\"name\":\"" + name + "\"}}";
    }

    /**
     * 証件を読んだ預かりを 1 件作り、受付へ結ぶ。<b>生年月日はここにしか無い。</b>
     *
     * <p>本番の形に合わせて `ocr_json` に入れる —— 列 `id_birth_date` のほうは
     * 顧客へ紐付けるときに初めて埋まるので、接客の途中では空
     * （実測: 預かり 9 件とも `ocr_json` は在るのに `id_birth_date` は 0 件）。</p>
     */
    private void scannedId(UUID session, String name, LocalDate birth) {
        scannedId(session, name, birth, "東京都中野区1-2-3");
    }

    private void scannedId(UUID session, String name, LocalDate birth, String address) {
        String ocr = "{\"name\":\"" + name + "\",\"address\":\"" + address + "\",\"birthDate\":"
                + (birth == null ? "null" : "\"" + birth + "\"") + "}";
        Long intakeId = jdbc.queryForObject(
                "INSERT INTO customer_id_document_intake "
                        + "(plate_no, side, doc_type, mime, byte_size, sha256, image_bytes, source, "
                        + " ocr_status, ocr_json, created_at) "
                        + "VALUES (?, 'FRONT', 'DRIVERS_LICENSE', 'image/jpeg', 1, ?, ?, 'SCANNER', "
                        + " 'DONE', ?, ?) RETURNING id",
                Long.class, "8888", "a".repeat(64), new byte[]{1}, ocr, LocalDateTime.now());
        jdbc.update("UPDATE counter_sessions SET intake_id = ? WHERE id = ?", intakeId, session);
    }

    private Long customerOf(UUID session) {
        return jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id = ?",
                Long.class, session);
    }

    private String resolutionOf(UUID session) {
        return jdbc.queryForObject("SELECT identity_resolution FROM counter_sessions WHERE id = ?",
                String.class, session);
    }

    private long customerWithIdDoc(String name, LocalDate birth, String plate) {
        LocalDateTime now = LocalDateTime.now();
        Long id = jdbc.queryForObject("""
                INSERT INTO customers (name, plate_no, created_at, updated_at)
                VALUES (?, ?, ?, ?) RETURNING id
                """, Long.class, name, plate, now, now);
        jdbc.update("""
                INSERT INTO customer_id_documents
                  (customer_id, side, doc_type, mime, byte_size, sha256, image_bytes,
                   source, id_name, id_address, id_birth_date, created_at)
                VALUES (?, 'FRONT', 'DRIVERS_LICENSE', 'image/jpeg', 3, ?, ?, 'UPLOAD', ?, ?, ?, ?)
                """, id, "sha-" + id, new byte[]{1, 2, 3}, name, "東京都中野区1-2-3", birth, now);
        return id;
    }

    private UUID liveSession(String plate) {
        jdbc.update("UPDATE counter_sessions SET status='CANCELLED' WHERE device_id=? AND status='IN_PROGRESS'",
                deviceId);
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("""
                INSERT INTO counter_sessions
                  (id, device_id, operator_id, operator_name, plate_no, step, status,
                   created_at, updated_at, expires_at)
                VALUES (?, ?, 1, '架空 操作員', ?, 'IDENTITY', 'IN_PROGRESS', ?, ?, ?)
                """, id, deviceId, plate, now, now, now.plusMinutes(10));
        return id;
    }

    /* ══════════════ 🔴 端点から通す（本番で一度も起きていなかった線） ══════════════ */

    /**
     * 🔴 <b>{@code POST /counter-agent/step} から引き当てまで、本当に届くか。</b>
     *
     * <p>上の試験は全部 {@code sessions.markStep(...)} を<b>直接</b>叩いている ——
     * つまり「service から先」しか見ていない。ところが本番の
     * {@code counter_sessions.identity_resolution} は<b>全件 NULL</b> だった（2026-09-20 実測）。
     * 原因は配布の時刻だったが、<b>この線を測った試験は 1 本も無かった</b> ——
     * もし控制器が service を呼んでいなくても、ここまでの試験は全部緑のまま通る
     * （`last-hop-never-connected`）。</p>
     *
     * <p>だから控制器の実物を組み立てて、<b>HTTP の入口の形で</b>叩く。
     * 設備の資格だけは偽物（{@code CounterDeviceService} は別の試験が持っている）。</p>
     *
     * <p>⚠️ この harness は {@code CounterSessionService} を手で {@code new} しているので
     * <b>Spring の代理が無い</b> —— {@code @Transactional} は効かず、`afterCommit` は
     * その場で走る。だから<b>取引の張り方の欠陥はここでは捕まらない</b>
     * （`catch-does-not-save-outer-transaction` / `requires-new-same-row-self-deadlock`）。
     * ここが見るのは「呼ばれているか」だけ。</p>
     */
    @Test
    @DisplayName("🔴 POST /counter-agent/step から引き当てまで届く（控制器を通す）")
    void 端点から引き当てまで届く() {
        long id = customerWithIdDoc("駒場 誠", LocalDate.of(1970, 3, 5), "8888");
        UUID session = liveSession("8888");
        scannedId(session, "駒場 誠", LocalDate.of(1970, 3, 5));

        // 資格の検査だけ偽物にする（本物は CounterDeviceService の試験が持っている）
        CounterDeviceService devices = org.mockito.Mockito.mock(CounterDeviceService.class);
        org.mockito.Mockito.when(devices.verify(org.mockito.ArgumentMatchers.anyString()))
                .thenReturn(java.util.Optional.of(
                        new CounterDeviceService.VerifiedDevice(deviceId, "受付①", "PRIMARY")));
        var http = org.mockito.Mockito.mock(jakarta.servlet.http.HttpServletRequest.class);
        org.mockito.Mockito.when(http.getHeader("X-Counter-Key")).thenReturn("受付①の資格");

        var controller = new com.scrapmetalrecycling.controller.CounterAgentController(
                devices, sessions,
                org.mockito.Mockito.mock(com.scrapmetalrecycling.service.CounterSignatureService.class),
                org.mockito.Mockito.mock(com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService.class),
                org.mockito.Mockito.mock(com.scrapmetalrecycling.service.CounterShiftService.class),
                org.mockito.Mockito.mock(com.scrapmetalrecycling.service.CounterTestScanService.class),
                1_000L);   // 時計を差し替える constructor は package-private（controller 包の試験用）

        controller.step(http, new com.scrapmetalrecycling.controller.CounterAgentController.StepRequest(
                session, "PROFILE", declared("駒場 誠")));

        String json = jdbc.queryForObject(
                "SELECT identity_resolution::text FROM counter_sessions WHERE id = ?", String.class, session);
        assertThat(json)
                .as("端点を叩いても引き当てが走っていない —— 控制器が service を呼んでいない形")
                .isNotNull();
        /* ⚠️ 語彙は実物から取る。当窓は最初 `MATCHED` と書いて外した ——
           実際は `{"outcome":"ONE","customerId":N,...}`。
           「本番に存在しない語彙で測る守衛」の小さい版（`guards-that-cannot-fail-are-decoration`）。 */
        assertThat(json).contains("\"outcome\":\"ONE\"");
        Long bound = jdbc.queryForObject(
                "SELECT customer_id FROM counter_sessions WHERE id = ?", Long.class, session);
        assertThat(bound).isEqualTo(id);
    }

}
