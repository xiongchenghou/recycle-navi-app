package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import javax.imageio.ImageIO;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.security.MessageDigest;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.HexFormat;
import java.util.Map;
import java.util.Random;
import java.util.UUID;

/**
 * 模擬スキャン（大王 2026-10-07 の暫缓項・2026-10-08 に再開）: <b>テスト用の受付コードで入った受付だけ</b>、
 * 実際のスキャナも OCR（Google／Anthropic）も使わず、合成の証件の表面を「読み取り済み」で預けられる。
 *
 * <p>🔴 判定は<b>サーバーが受付の {@code test_mode} を読んで</b>行う。クライアントの申告・画面の表示は信じない。
 * 営業の回の受付は同じ口を叩いても拒否される（本物の客の記録に合成の写しを混ぜない）。</p>
 *
 * <p>作る行は {@code is_test=TRUE}・{@code ocr_status=DONE}・出どころ COUNTER の預かり 1 件だけ。顧客・証件控えには触れず、
 * 受付の {@code intake_id} に結ぶだけ（普通のスキャンと同じ形）。画像には文字を描かない（フォントの無い環境でも落ちない）。</p>
 *
 * <p>🔴 人物は 2 通り（大王 2026-11-02 問答卡「选情况再扫」・MacBook で即テスト）:</p>
 * <ul>
 *   <li>{@link Persona#NEW} —— 受付 id を種にした架空の人物（姓 × 名 × 生年月日 × 番地）。同じ受付なら同じ中身、
 *       別の受付なら<b>ほぼ必ず別人</b>。以前は 2 人（田中太郎／鈴木花子）を回していたので、2 回目からは
 *       「初めての客」のつもりが<b>前のテストの客に認人されてしまい</b>、新規の流れを試せなかった。</li>
 *   <li>{@link Persona#RETURNING} —— <b>テストの印の付いた顧客</b>の証明書の控え（表）をそのまま読ませる ——
 *       「前に来た客」の認人を試すため。PC で打った車番の客を優先し、無ければ最近の 1 人。
 *       🔴 本物の客（{@code is_test=FALSE}）は<b>絶対に選ばない</b>（テストの受付の認人もテストの客の中でしか探さない）。
 *       テストの客が 1 人も居なければ 409（先に「新しい客」で 1 回通してもらう）。</li>
 * </ul>
 */
@Service
@RequiredArgsConstructor
public class CounterTestScanService {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    /** 姓（漢字・カナ）。架空の人物の材料 */
    private static final String[][] SURNAMES = {
            {"田中", "タナカ"}, {"鈴木", "スズキ"}, {"佐藤", "サトウ"}, {"高橋", "タカハシ"}, {"伊藤", "イトウ"},
            {"山本", "ヤマモト"}, {"中村", "ナカムラ"}, {"小林", "コバヤシ"}, {"加藤", "カトウ"}, {"吉田", "ヨシダ"},
            {"山田", "ヤマダ"}, {"佐々木", "ササキ"}, {"松本", "マツモト"}, {"井上", "イノウエ"}, {"木村", "キムラ"},
            {"清水", "シミズ"}, {"森", "モリ"}, {"池田", "イケダ"}, {"橋本", "ハシモト"}, {"石川", "イシカワ"},
    };
    /** 名（漢字・カナ） */
    private static final String[][] GIVEN = {
            {"太郎", "タロウ"}, {"花子", "ハナコ"}, {"一郎", "イチロウ"}, {"次郎", "ジロウ"}, {"健太", "ケンタ"},
            {"翔太", "ショウタ"}, {"大輔", "ダイスケ"}, {"誠", "マコト"}, {"浩", "ヒロシ"}, {"修", "オサム"},
            {"美咲", "ミサキ"}, {"陽子", "ヨウコ"}, {"恵子", "ケイコ"}, {"直樹", "ナオキ"}, {"拓也", "タクヤ"},
            {"和也", "カズヤ"}, {"明", "アキラ"}, {"勇", "イサム"}, {"優子", "ユウコ"}, {"剛", "ツヨシ"},
    };
    private static final String[] TOWNS = {"一番町", "二番町", "三番町", "本町", "栄町", "緑町", "旭町", "港町"};

    /** 何を読ませるか。{@code null}・知らない値は {@code NEW}（古い端末は送らない） */
    public enum Persona {
        NEW, RETURNING;
        public static Persona of(String raw) {
            return raw != null && "RETURNING".equals(raw.trim()) ? RETURNING : NEW;
        }
    }

    /** 読ませる中身（表の 6 項目） */
    record Person(String name, String nameKana, String address, String birthDate, String docNo, String docType) {}

    private final JdbcTemplate jdbc;
    private final CounterSessionService sessions;

    public record Result(long intakeId, String status) {}

    /** 旧い呼び方（初めての客） */
    @Transactional
    public Result scan(UUID sessionId, UUID deviceId) {
        return scan(sessionId, deviceId, Persona.NEW);
    }

    @Transactional
    public Result scan(UUID sessionId, UUID deviceId, Persona persona) {
        Persona wanted = persona == null ? Persona.NEW : persona;
        // この端末の・IN_PROGRESS の・購入の受付だけ（なければ 404）。簡易受付・個人でない受付はここでも拒まれる
        CounterSessionService.LiveContext live = sessions.liveContext(sessionId, deviceId);
        var rows = jdbc.queryForList("SELECT test_mode, step, expires_at, intake_id FROM counter_sessions "
                + "WHERE id = ? AND device_id = ? AND status = 'IN_PROGRESS' FOR UPDATE", sessionId, deviceId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("接客中の受付が見つかりません");
        Map<String, Object> row = rows.getFirst();
        boolean testVisit = Boolean.TRUE.equals(row.get("test_mode"));
        // デモ環境（DEMO_MODE）だけは営業の受付でも使える ——「仮スキャン（デモ）」。本番は従来どおりテストの受付だけ
        if (!testVisit && !com.scrapmetalrecycling.config.DemoMode.isOn())
            throw refuse("TEST_SCAN_LIVE_VISIT", "模擬スキャンはテスト用の受付コードでだけ使えます");
        // 簡易受付・個人でない受付は liveContext が先に断る（ここで重ねて見ない）
        if (!"PROFILE".equals(row.get("step")))
            throw refuse("TEST_SCAN_WRONG_STEP", "模擬スキャンは確認の段でだけ使えます");
        if (!(row.get("expires_at") instanceof java.sql.Timestamp expiry) || !expiry.toLocalDateTime().isAfter(LocalDateTime.now(JST)))
            throw refuse("TEST_SCAN_EXPIRED", "受付の期限が切れています");
        if (row.get("intake_id") instanceof Number attached) {
            // 応答が端末へ届かずに押し直した回（Codex #879）: 既に結んだのが<b>この受付の合成の預かり</b>なら同じものを返す。
            // 返さないと端末は失敗扱いのまま、押し直しは断られ、受付をやり直すしかなくなる。本物を読んだ受付は従来どおり断る
            // 🔴 別の人物を選び直した回（「新しい客」→「前に来た客」）は新しい合成で差し替える —— 押し直しと区別するのは人物だけ
            String attachedOcr = jdbc.queryForList("SELECT ocr_json FROM customer_id_document_intake WHERE id = ? AND "
                            + (testVisit ? "is_test" : "NOT is_test"),
                    String.class, attached.longValue()).stream().findFirst().orElse(null);
            if (!isSyntheticOcr(attachedOcr)) throw refuse("TEST_SCAN_ALREADY_SCANNED", "この受付にはすでに証明書があります");
            if (personaOf(attachedOcr) == wanted) return new Result(attached.longValue(), "DONE");
        }

        long seed = sessionId.getMostSignificantBits() ^ sessionId.getLeastSignificantBits();
        Person person = wanted == Persona.RETURNING ? returningTestPerson(live.plateNo(), testVisit) : newPerson(sessionId);
        byte[] image = syntheticCard(seed);
        ObjectNode ocr = JSON.createObjectNode();
        ocr.put("name", person.name()).put("nameKana", person.nameKana()).put("address", person.address())
                .put("birthDate", person.birthDate()).put("docNo", person.docNo()).put("docType", person.docType())
                .put("isReadable", true).put("synthetic", true).put("testPersona", wanted.name());

        LocalDateTime now = LocalDateTime.now(JST);
        Long intakeId = jdbc.queryForObject(
                "INSERT INTO customer_id_document_intake (plate_no, side, doc_type, mime, byte_size, sha256, image_bytes, source, "
                        + "doc_no, ocr_status, ocr_json, ocr_extracted_at, id_name, id_address, id_birth_date, "
                        + "created_by_operator_id, created_by_name, created_at, is_test) "
                        + "VALUES (?, 'FRONT', ?, 'image/png', ?, ?, ?, 'COUNTER', ?, 'DONE', ?, ?, ?, ?, ?::date, ?, ?, ?, ?) RETURNING id",
                Long.class, live.plateNo(), person.docType(), image.length, sha256(image), image, person.docNo(), ocr.toString(), now,
                person.name(), person.address(), person.birthDate(), live.operatorId(), live.operatorName(), now, testVisit);
        // 普通のスキャンと同じ結び方（無操作タイムアウトの延長・古い申告の掃除もここ）
        sessions.attachIntake(sessionId, deviceId, intakeId);
        return new Result(intakeId, "DONE");
    }

    /**
     * 初めての客（受付 id が種）。姓 20 × 名 20 × 生年月日（1950〜2004 年）で、別の受付が同じ人になることはまず無い。
     * 番号は先頭 9 の 12 桁（実在の免許証番号の形に寄せない）。
     */
    static Person newPerson(UUID sessionId) {
        Random random = new Random(sessionId.getMostSignificantBits() ^ Long.rotateLeft(sessionId.getLeastSignificantBits(), 17));
        String[] surname = SURNAMES[random.nextInt(SURNAMES.length)];
        String[] given = GIVEN[random.nextInt(GIVEN.length)];
        java.time.LocalDate birth = java.time.LocalDate.of(1950, 1, 1).plusDays(random.nextInt(55 * 365));
        String address = "架空県テスト市" + TOWNS[random.nextInt(TOWNS.length)] + (1 + random.nextInt(9)) + "-"
                + (1 + random.nextInt(30)) + "-" + (1 + random.nextInt(20));
        String docNo = String.format("9%011d", Math.floorMod(random.nextLong(), 100_000_000_000L));
        return new Person(surname[0] + " " + given[0], surname[1] + " " + given[1], address, birth.toString(), docNo, "運転免許証");
    }

    /**
     * 前に来たテストの客。<b>テストの印の付いた個人の顧客</b>の、読めた表の控えをそのまま返す。
     * PC で打った車番の客を先に、無ければ控えの新しい順。🔴 {@code is_test=FALSE}（本物の客）は SQL で外す。
     */
    Person returningTestPerson(String plateNo) {
        return returningTestPerson(plateNo, true);
    }

    /**
     * {@code testVisit=false} はデモ環境の営業の受付だけ（DEMO_MODE で通る）—— デモの客（架空）の中から探す。
     * 本番では呼ばれない（営業の受付は scan の入口で断られる）。
     */
    Person returningTestPerson(String plateNo, boolean testVisit) {
        var rows = jdbc.queryForList("SELECT c.customer_kind, c.name AS customer_name, c.invoice_registration, "
                + "d.id_name, d.id_name_kana, d.id_address, d.id_birth_date, d.doc_no, d.doc_type "
                + "FROM customer_id_documents d JOIN customers c ON c.id = d.customer_id "
                + (testVisit ? "WHERE c.is_test AND d.is_test" : "WHERE NOT c.is_test AND NOT d.is_test")
                + " AND c.merged_into_customer_id IS NULL AND d.side = 'FRONT' "
                + "AND d.contact_id IS NULL AND d.ocr_status = 'DONE' AND d.id_name IS NOT NULL AND d.id_birth_date IS NOT NULL "
                + "ORDER BY CASE WHEN c.plate_no = ? THEN 0 ELSE 1 END, d.id DESC LIMIT 20",
                plateNo == null ? "" : plateNo.trim());
        for (var row : rows) {
            if (com.scrapmetalrecycling.util.CustomerCategoryResolver.isCorporate((String) row.get("customer_kind"),
                    (String) row.get("customer_name"), (String) row.get("invoice_registration"))) continue;
            String kana = (String) row.get("id_name_kana");
            String docType = (String) row.get("doc_type");
            return new Person((String) row.get("id_name"), kana == null ? "" : kana, nullToEmpty((String) row.get("id_address")),
                    row.get("id_birth_date").toString(), nullToEmpty((String) row.get("doc_no")),
                    docType == null || docType.isBlank() ? "運転免許証" : docType);
        }
        throw refuse("TEST_SCAN_NO_RETURNING", "前に来たテストのお客様がまだいません。先に「新しい客」で 1 回最後まで通してください");
    }

    private static String nullToEmpty(String v) { return v == null ? "" : v; }

    /** 合成の預かりがどちらの人物で作られたか（印の無い古い合成は NEW） */
    static Persona personaOf(String ocrJson) {
        try {
            return Persona.of(JSON.readTree(ocrJson).path("testPersona").asText(null));
        } catch (Exception notJson) {
            return Persona.NEW;
        }
    }

    /** ocr_json は TEXT 列。本物の OCR が JSON でない文字列を残していても落とさず「合成でない」と見る（A 審査 #879） */
    static boolean isSyntheticOcr(String ocrJson) {
        if (ocrJson == null || ocrJson.isBlank()) return false;
        try {
            var flag = JSON.readTree(ocrJson).path("synthetic");   // 合成は真偽値で書く。文字列 "true" は認めない
            return flag.isBoolean() && flag.booleanValue();
        } catch (Exception notJson) {
            return false;
        }
    }

    private static CustomerIdDocumentService.IdDocumentException refuse(String code, String message) {
        return new CustomerIdDocumentService.IdDocumentException(HttpStatus.CONFLICT, code, message);
    }

    private static String sha256(byte[] bytes) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)); }
        catch (Exception e) { throw new IllegalStateException(e); }
    }

    /** 架空の免許証風の画像（文字なし）。種が同じなら同じ画像。 */
    static byte[] syntheticCard(long seed) {
        Random random = new Random(seed);
        BufferedImage image = new BufferedImage(640, 400, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = image.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            g.setColor(new Color(236, 240, 232)); g.fillRect(0, 0, 640, 400);
            g.setColor(new Color(60 + random.nextInt(40), 110 + random.nextInt(40), 90 + random.nextInt(40))); g.fillRect(0, 0, 640, 56);
            g.setColor(new Color(200, 204, 198)); g.fillRoundRect(28, 92, 150, 190, 12, 12);          // 顔写真の枠
            g.setColor(new Color(150, 154, 148)); g.fillOval(76, 120, 54, 54); g.fillRoundRect(58, 184, 90, 70, 30, 30);
            g.setColor(new Color(170, 174, 168));
            for (int i = 0; i < 6; i++) g.fillRect(206, 96 + i * 34, 300 - random.nextInt(90), 16);   // 文字の代わりの灰色の帯
            g.setColor(new Color(110, 114, 108)); g.drawRect(2, 2, 635, 395);
            g.setColor(new Color(214, 120, 120)); g.fillRect(28, 330, 584, 44);                        // 「見本」の帯
        } finally { g.dispose(); }
        try (var out = new ByteArrayOutputStream()) {
            ImageIO.write(image, "png", out);
            return out.toByteArray();
        } catch (Exception e) { throw new IllegalStateException(e); }
    }
}
