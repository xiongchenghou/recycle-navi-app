package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.itextpdf.io.image.ImageData;
import com.itextpdf.io.image.ImageDataFactory;
import com.itextpdf.kernel.colors.DeviceRgb;
import com.itextpdf.kernel.font.PdfFont;
import com.itextpdf.kernel.geom.PageSize;
import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfWriter;
import com.itextpdf.layout.Document;
import com.itextpdf.layout.borders.Border;
import com.itextpdf.layout.borders.SolidBorder;
import com.itextpdf.layout.element.AreaBreak;
import com.itextpdf.layout.element.Cell;
import com.itextpdf.layout.element.Image;
import com.itextpdf.layout.element.Paragraph;
import com.itextpdf.layout.element.Table;
import com.itextpdf.layout.properties.AreaBreakType;
import com.itextpdf.layout.properties.TextAlignment;
import com.itextpdf.layout.properties.UnitValue;
import com.itextpdf.layout.properties.VerticalAlignment;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.util.IdDocumentExpiry;
import com.scrapmetalrecycling.util.IdImageThumbnailer;
import com.scrapmetalrecycling.util.PdfFontStreamPacker;
import com.scrapmetalrecycling.util.CounterDocumentMatch;
import com.scrapmetalrecycling.util.LedgerAddressRule;
import com.scrapmetalrecycling.util.LedgerCheckNote;
import com.scrapmetalrecycling.util.LedgerRowState;
import com.scrapmetalrecycling.util.JapaneseNameNormalizer;
import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.NameSearchKey;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.ByteArrayOutputStream;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.Period;
import java.time.chrono.JapaneseDate;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * 本人確認書（本人確認記録 兼 取引記録・A4 1 枚）—— 大王 2026-09-26 11:3x 問答卡で確定した草稿 B。
 *
 * <p>金属盗対策法（規 7・8・10）と古物営業法（法 16）が要る欄を、<b>伝票 1 枚につき 1 枚</b>に刷る。
 * 材料は法定台帳の 1 行（取引時点で凍結した値）・受付で読んだ証件（表）の写し・署名・台帳の追記。</p>
 *
 * <h2>🔴 刷らないもの</h2>
 * <ul>
 *   <li><b>マイナンバーカードの番号</b>（番号法 20 条）。台帳に入らない作りだが、刷る段でも落とす</li>
 *   <li>証件の裏面（表だけを読む運用）</li>
 * </ul>
 *
 * <h2>空欄は空欄と言う</h2>
 * <p>無い値を推測で埋めない。「未取得」「記録なし」「未設定」と刷る（埋まったように見せない）。</p>
 *
 * <p>⚠️ 証件の写しを紙に出すので、呼ぶ側（Controller）が<b>閲覧の監査</b>を 1 行残す。
 * そのために刷った写しの預かり番号を {@link Printed#intakeId()} で返す。</p>
 */
@Service
@Slf4j
public class HonninKakuninPdfService {

    private static final float FS_TITLE = 15f;
    private static final float FS_BODY = 8.5f;
    private static final float FS_LABEL = 7.5f;
    private static final float FS_BASIS = 5.5f;
    /* 省墨（大王 2026-12-04「别设计这么多带色彩的区域」・草稿 BJvgwXZ3vt3Kf4sra8MDnk「照这版做」）:
       色の字も塗りの面も使わない。灰は黒インクだけで出る無彩色。足りない値は赤ではなく「※」＋太字 */
    private static final DeviceRgb GREY = new DeviceRgb(0x66, 0x66, 0x66);
    /** 足りない値の印（赤字の代わり） */
    static final String MISSING_MARK = "※";
    /* 表の形（11-21 草稿 1ycsCbmQQHPZbAeJn2dV7u を 12-04 に省墨へ）: 区の見出しは黒の太字＋下線・格は細い灰の横線だけ・
       塗りの帯／灰の地は無し */
    private static final DeviceRgb RULE = new DeviceRgb(0x00, 0x00, 0x00);
    private static final DeviceRgb CELL_RULE = new DeviceRgb(0x99, 0x99, 0x99);
    private static final float OUTER = 1.1f;
    private static final float FS_KEY = 12f;
    private static final float FS_PLATE = 15f;
    private static final float INNER = 0.5f;
    private static final DateTimeFormatter WAREKI =
            DateTimeFormatter.ofPattern("GGGGy年M月d日", Locale.JAPAN);
    private static final DateTimeFormatter SEIREKI = DateTimeFormatter.ofPattern("yyyy年M月d日");
    private static final DateTimeFormatter SEIREKI_TIME = DateTimeFormatter.ofPattern("yyyy年M月d日 HH:mm");
    private static final DateTimeFormatter STAMP = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm");
    private static final String MY_NUMBER = "マイナンバーカード";
    private static final String ALIAS_NONE = "記録なし";
    /** 5 の見出し */
    public static final String SIGNATURE_SECTION_TITLE = "5. 署名（iPad）";
    private static final ObjectMapper JSON = new ObjectMapper();
    /** 刷っている文書の太字フォント（draw の間だけ・文書ごとに作る。無ければ null＝合成ボールド） */
    private static final ThreadLocal<PdfFont> BOLD = new ThreadLocal<>();

    private static Paragraph bold(Paragraph p) {
        return com.scrapmetalrecycling.util.PdfFontUtil.emphasize(p, BOLD.get());
    }

    /** 追記欄に出す欄の名前（台帳の列 → 紙の言葉）。無い列は列名のまま出す（黙って消さない） */
    private static final Map<String, String> FIELD_LABELS = Map.ofEntries(
            Map.entry("slip_no", "伝票番号"), Map.entry("transacted_on", "取引日"),
            Map.entry("transacted_at", "買受けの日時"), Map.entry("total_amount", "金額"),
            Map.entry("payment_method", "支払方法"), Map.entry("transfer_account", "振込先"),
            Map.entry("net_weight_total", "重量"),
            Map.entry("item_summary", "品目"), Map.entry("customer_id", "顧客"),
            Map.entry("counterparty_kind", "個人／法人"), Map.entry("counterparty_name", "氏名"),
            Map.entry("counterparty_address", "住居"), Map.entry("counterparty_occupation", "職業"),
            Map.entry("counterparty_age", "年齢"), Map.entry("counterparty_phone", "電話"),
            Map.entry("counterparty_company_phone", "会社電話"),
            Map.entry("plate_region", "ナンバー地名"), Map.entry("plate_class", "ナンバー分類"),
            Map.entry("plate_kana", "ナンバーかな"), Map.entry("plate_no", "ナンバー"),
            Map.entry("id_doc_type", "証明書の名称"), Map.entry("id_doc_expires_on", "有効期限"),
            Map.entry("id_doc_expiry_state", "期限の状態"), Map.entry("id_doc_presented_on", "提示日"),
            Map.entry("copper_line", "銅該当"), Map.entry("antique_check_method", "確認の方法"),
            Map.entry("theft_law_check", "金属盗の本人確認"), Map.entry("id_front_intake_id", "証明書の写し"),
            Map.entry("frozen_birth_date", "生年月日"), Map.entry("frozen_id_doc_no", "記号番号"),
            Map.entry("check_outcome", "確認結果"), Map.entry("check_reason_code", "確認の理由"),
            Map.entry("check_reason_text", "確認の理由（文）"), Map.entry("signature_id", "署名"),
            Map.entry("capture_source", "指紋の採取"), Map.entry("skip_reason", "採取しなかった理由"),
            Map.entry("tax_special_basis", "特例の区分"), Map.entry("transitional_rate", "経過措置の割合"));

    private final JdbcTemplate jdbc;

    public HonninKakuninPdfService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** 刷った紙と、紙に載せた証件の写し（閲覧の監査用。載せていなければ null） */
    public record Printed(byte[] pdf, Long intakeId, int slipNo) {}

    /** 読み終えて、あとは描くだけの 1 伝票ぶん（{@link #read} が作り {@link #drawInto} が描く） */
    public static final class Sheet {
        private final Map<String, Object> row;
        private final Map<String, Object> company;
        private final ImageData idImage;
        private final String imageNote;
        private final String recordNote;
        private final JsonNode idRead;
        private final Party party;
        private final Map<String, Object> signature;
        private final List<Map<String, Object>> changes;
        private final String printedBy;
        private final Long intakeId;
        /** 署名後に別の顧客へ付け替えた伝票。追記欄に別の人の値を出さない */
        private final boolean reassigned;

        private Sheet(Map<String, Object> row, Map<String, Object> company, ImageData idImage, String imageNote,
                      String recordNote, JsonNode idRead, Party party, Map<String, Object> signature,
                      List<Map<String, Object>> changes, String printedBy, Long intakeId, boolean reassigned) {
            this.row = row;
            this.company = company;
            this.idImage = idImage;
            this.imageNote = imageNote;
            this.recordNote = recordNote;
            this.idRead = idRead;
            this.party = party;
            this.signature = signature;
            this.changes = changes;
            this.printedBy = printedBy;
            this.intakeId = idImage == null ? null : intakeId;
            this.reassigned = reassigned;
        }

        public int slipNo() { return ((Number) row.get("slip_no")).intValue(); }

        /** 紙に載せた証件の写し（閲覧の監査用。載せていなければ null） */
        public Long intakeId() { return intakeId; }
    }

    /** 1 つの文書で使い回す書体。文書をまたいで使えない */
    public record Fonts(PdfFont regular, PdfFont bold) {
        public static Fonts load() {
            return new Fonts(com.scrapmetalrecycling.util.PdfFontUtil.loadJapaneseFont(),
                    com.scrapmetalrecycling.util.PdfFontUtil.loadJapaneseBoldFont());
        }
    }

    /**
     * 1 伝票を 1 つの PDF にする。
     *
     * @throws ResourceNotFoundException 伝票がまだ台帳に載っていない
     */
    @Transactional(readOnly = true)
    public Printed render(long slipId, String printedBy) {
        return render(read(slipId, printedBy));
    }

    /** 読み終えた 1 伝票ぶんを 1 つの PDF にする（DB は読まない） */
    public Printed render(Sheet sheet) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (PdfDocument pdf = new PdfDocument(new PdfWriter(out))) {
            drawInto(pdf, sheet, Fonts.load());
        }
        return new Printed(PdfFontStreamPacker.pack(out.toByteArray()), sheet.intakeId(), sheet.slipNo());
    }

    /**
     * 紙に要る物を DB から読む（描かない）。
     *
     * @throws ResourceNotFoundException 伝票がまだ台帳に載っていない
     */
    @Transactional(readOnly = true)
    public Sheet read(long slipId, String printedBy) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id, slip_no, origin, customer_id, transacted_on, transacted_at, total_amount, payment_method, transfer_account, "
                        + " net_weight_total, item_summary, counterparty_kind, counterparty_name, "
                        + " counterparty_address, counterparty_occupation, counterparty_age, counterparty_phone, counterparty_company_phone, "
                        + " id_doc_type, id_doc_expires_on, id_doc_expiry_state, id_doc_presented_on, copper_line, "
                        + " antique_check_method, check_reason_text, theft_law_check, tax_special_basis, operator_name, "
                        + " id_front_intake_id, frozen_birth_date, frozen_id_doc_no, plate_region, plate_class, plate_kana, plate_no, "
                        + LedgerRowState.COLUMNS
                        + " FROM slip_legal_ledger WHERE slip_id = ?", slipId);
        if (rows.isEmpty()) {
            throw new ResourceNotFoundException("この伝票はまだ法定台帳に載っていません（伝票を保存してください）");
        }
        Map<String, Object> r = rows.get(0);

        Map<String, Object> company = jdbc.queryForList(
                "SELECT company_name, address, antique_dealer_license_no, metal_scrap_notification_no "
                        + " FROM company_settings ORDER BY id LIMIT 1").stream().findFirst().orElse(Map.of());

        Long intakeId = r.get("id_front_intake_id") == null ? null : ((Number) r.get("id_front_intake_id")).longValue();
        // 続き伝票も当該注文に結んだ同じ実署名から読む。顧客の最新資料では代用しない。
        Map<String,Object> signature = CounterSignatureService.signatureRowForSlip(jdbc, slipId).orElse(null);
        JsonNode frozen = CounterSignedSource.forSignature(signature);
        /*
         * 証件の名称・有効期限は<b>この取引で読んだ写し</b>から取る。台帳の id_doc_type は顧客側の写し
         * （次に来た日に上書きされる）から来るので、本人確認記録としては預かりの方が正しい。
         * 写しが無い取引だけ台帳の値へ戻る。
         */
        // 旧無控えの資料だけ既存の互換経路へ。新資料・既存 server seed は frozen を使う。
        Map<String, Object> intake = frozen != null || intakeId == null ? null : jdbc.queryForList(
                "SELECT image_bytes, doc_type, expires_on, ocr_json FROM customer_id_document_intake WHERE id = ?",
                intakeId).stream().findFirst().orElse(null);
        CounterSignedSource.Evidence evidence = frozen == null ? null
                : CounterSignedSource.evidence(jdbc, frozen, intakeId, r.get("customer_id"));
        byte[] idImage = evidence != null ? evidence.image() : intake == null ? null : (byte[]) intake.get("image_bytes");
        JsonNode idRead = frozen != null ? frozen.path("ocr") : readJson(intake == null ? null : str(intake.get("ocr_json")));
        if (frozen != null) {
            intakeId = frozen.path("id").asLong();
            r = new java.util.HashMap<>(r);
            r.put("id_doc_type", frozen.path("doc_type").asText(null));
            r.put("frozen_id_doc_no", frozen.path("doc_no").asText(null));
            String expires = frozen.path("expiresOn").asText(null);
            LocalDate date = expires == null ? null : LocalDate.parse(expires);
            r.put("id_doc_expires_on", date);
            r.put("id_doc_expiry_state", date == null ? "UNKNOWN" : date.isBefore(toDate(r.get("transacted_on"))) ? "EXPIRED" : "VALID");
        } else if (intake != null && intake.get("doc_type") != null) {
            r = new java.util.HashMap<>(r);
            r.put("id_doc_type", intake.get("doc_type"));
            if (intake.get("expires_on") != null) {
                r.put("id_doc_expires_on", intake.get("expires_on"));
                r.put("id_doc_expiry_state", toDate(intake.get("expires_on"))
                        .isBefore(toDate(r.get("transacted_on"))) ? "EXPIRED" : "VALID");
            }
        }

        // 署名は三連票と同じ 1 本（続き伝票の 2 枚目以降も同じ署名）
        List<Map<String, Object>> sig = signature == null ? List.of() : List.of(signature);

        List<Map<String, Object>> changes = jdbc.queryForList(
                "SELECT changed_at, changed_by, changes::text AS changes FROM slip_legal_ledger_changes "
                        + " WHERE ledger_id = ? ORDER BY changed_at, id", r.get("id"));

        boolean reassigned = evidence != null && evidence.reassigned();
        String currentName = str(r.get("counterparty_name"));
        // 区分が未登録の会社は台帳で INDIVIDUAL になるので、今の顧客の登録からも見る
        boolean currentCorporate = reassigned && ("CORPORATE".equals(str(r.get("counterparty_kind")))
                || customerIsCorporate(((Number) r.get("customer_id")).longValue()));
        if (reassigned) signedCounterparty(r, frozen);
        Party party = frozen == null ? party(slipId, r, idRead) : frozenParty(r, frozen, idRead);
        if(frozen!=null && !party.corporate()) {
            // 台帳の旧 fallback が取引の宛名を含んでいても、本人欄へ流用しない。
            JsonNode person=frozen.path("confirmedPerson");
            r.put("counterparty_name",frozenIdentity(person,idRead,"name"));
            r.put("counterparty_address",frozenIdentity(person,idRead,"address"));
            String birth=frozenIdentity(person,idRead,"birthDate");
            LocalDate date=null;
            if(birth!=null) try {date=LocalDate.parse(birth);} catch(java.time.format.DateTimeParseException ignored) { /* 未取得 */ }
            r.put("frozen_birth_date",date);
            if(date==null) r.put("counterparty_age",null);
        }

        // 生年月日以前の期限は読み違い（隣の生年月日を期限として読んだ）。有効な証明書を「期限切れ」と刷らない
        if (IdDocumentExpiry.notAfterBirth(isoDate(r.get("id_doc_expires_on")), isoDate(r.get("frozen_birth_date")))
                || IdDocumentExpiry.notAfterBirth(isoDate(r.get("id_doc_expires_on")),
                        idRead == null ? null : idRead.path("birthDate").asText(null))) {
            r = new java.util.HashMap<>(r);
            r.put("id_doc_expires_on", null);
            r.put("id_doc_expiry_state", IdDocumentExpiry.State.UNKNOWN.name());
        }

        ImageData image = null;
        String imageNote = evidence == null ? null : evidence.imageNote();
        if (idImage != null) {
            try {
                image = ImageDataFactory.create(IdImageThumbnailer.forPrint(idImage));
            } catch (RuntimeException e) {
                log.warn("本人確認書: 伝票 No.{} の証明書画像を読めないので画像なしで出す", r.get("slip_no"), e);
                imageNote = "証明書の画像を読み込めません";
            }
        }
        String recordNote = reassigned ? reassignedNote(str(r.get("counterparty_name")), currentName,
                        party.corporate() || currentCorporate)
                : evidence == null ? null : evidence.recordNote();
        return new Sheet(r, company, image, imageNote, recordNote, idRead, party,
                sig.isEmpty() ? null : sig.get(0), changes, printedBy, intakeId, reassigned);
    }

    /**
     * 署名後に別の顧客へ付け替えた伝票: 台帳の相手方の欄は今の顧客の物なので、全部署名時の資料へ置き換える。
     * 署名時に控えていない欄は空のまま（今の顧客の値でも顧客主档でも埋めない）。
     */
    private void signedCounterparty(Map<String, Object> r, JsonNode frozen) {
        JsonNode declared = frozen.path("declared"), person = frozen.path("confirmedPerson"), company = declared.path("company");
        String kind = blankToNull(declared.path("party").asText(null));
        if (kind == null) kind = blankToNull(frozen.path("partyKind").asText(null));
        boolean corporate = "CORPORATE".equals(kind) || (kind == null && customerIsCorporate(frozen.path("sessionCustomerId").asLong()));
        r.put("counterparty_kind", corporate ? "CORPORATE" : "INDIVIDUAL");
        // 個人の氏名・住居はこの後の本人欄の置き換え（confirmedPerson → 証件の読み）が入れる
        r.put("counterparty_name", corporate ? blankToNull(company.path("name").asText(null)) : null);
        r.put("counterparty_address", corporate ? blankToNull(company.path("address").asText(null)) : null);
        r.put("counterparty_company_phone", corporate ? blankToNull(company.path("phone").asText(null)) : null);
        r.put("counterparty_phone", firstText(person.path("phone"), declared.path("contact").path("phone"), declared.path("phone")));
        r.put("counterparty_occupation", corporate ? null : firstText(person.path("occupation"), declared.path("occupation")));
        r.put("counterparty_age", null);
        r.put("frozen_birth_date", null);
    }

    /**
     * 以前の台帳は、署名が有っても「署名なしで強制印刷」と控えた。同じ紙に署名を刷るときは、いまの台帳と同じ「署名あり」で刷る。
     * 台帳の控えは書き換えない。
     */
    static String signedReason(String reasonText, boolean signaturePrinted) {
        String unsigned = CounterTransactionProfileService.FORCED_PRINT_LEDGER_NOTE;
        return signaturePrinted && reasonText != null && reasonText.startsWith(unsigned)
                ? CounterTransactionProfileService.FORCED_PRINT_SIGNED_LEDGER_NOTE + reasonText.substring(unsigned.length()) : reasonText;
    }

    /**
     * 付け替えた伝票の注記。「選び間違いを正した」のか「署名後に人が替わった」のかはシステムでは分からないので、
     * 証明書の人を「署名した方」と断定しない。
     */
    private static String reassignedNote(String signedName, String currentName, boolean corporate) {
        String current = blankToNull(currentName) == null ? "（記録なし）" : "「" + currentName + "」";
        // 氏名の照合は数字を落とす（読みに混ざる生年月日のため）。会社名の数字は名前の一部なので残して比べる
        boolean sameName = corporate ? !companyKey(signedName).isEmpty() && companyKey(signedName).equals(companyKey(currentName))
                : CounterDocumentMatch.sameFullName(signedName, currentName);
        if (sameName) {
            return "署名後に伝票の顧客登録が変更されています。現在の伝票のお客様も" + current + "です";
        }
        // どちらかの名前が残っていなければ、違うとも同じとも言えない
        boolean comparable = blankToNull(signedName) != null && blankToNull(currentName) != null;
        return "証明書と相手方の欄は、署名時に受付の画面に出ていたお客様の資料です。現在の伝票のお客様は" + current
                + (comparable ? "で、一致しません。要確認" : "で、照合できません。要確認");
    }

    private static String companyKey(String name) {
        return name == null ? "" : JapaneseNameNormalizer.identityKey(
                java.text.Normalizer.normalize(name, java.text.Normalizer.Form.NFKC));
    }

    /** 受付や台帳に法人の区分が無いとき、顧客の登録（区分・名前・登録番号）で見る */
    private boolean customerIsCorporate(long customerId) {
        return jdbc.queryForList("SELECT customer_kind, name, invoice_registration FROM customers WHERE id = ?",
                        customerId).stream()
                .anyMatch(c -> com.scrapmetalrecycling.util.CustomerCategoryResolver.isCorporate(
                        str(c.get("customer_kind")), str(c.get("name")), str(c.get("invoice_registration"))));
    }

    private static String firstText(JsonNode... values) {
        for (JsonNode v : values) {
            String text = blankToNull(v.asText(null));
            if (text != null) return text;
        }
        return null;
    }

    // ───────────────────────── 紙 ─────────────────────────

    /**
     * 1 伝票ぶんを文書の末尾の新しい頁へ描く。文書は閉じない（まとめ落としは 1 つの文書に続けて描き、書体を 1 組で済ませる）。
     * 途中で失敗したら、この伝票のために足した頁を取り除いてから投げる（半端な頁を冊子に残さない）。
     */
    public void drawInto(PdfDocument pdf, Sheet sheet, Fonts fonts) {
        int before = pdf.getNumberOfPages();
        BOLD.set(fonts.bold());
        try {
            // 文書の続きから始める（新しい Document は何もしないと 1 頁目へ重ねて描く）
            Document doc = new Document(pdf, PageSize.A4);
            doc.setMargins(22, 30, 20, 30);
            doc.setFont(fonts.regular());
            if (before > 0) {
                pdf.addNewPage(PageSize.A4);
                doc.add(new AreaBreak(AreaBreakType.LAST_PAGE));
            }
            draw(doc, sheet);
            doc.flush();
        } catch (RuntimeException e) {
            while (pdf.getNumberOfPages() > before) pdf.removePage(pdf.getNumberOfPages());
            throw e;
        } finally {
            BOLD.remove();
        }
    }

    /** 1 伝票ぶんの紙面（試験が途中の失敗を作れるよう protected） */
    protected void draw(Document doc, Sheet sheet) {
        Map<String, Object> r = sheet.row, company = sheet.company, sig = sheet.signature;
        JsonNode idRead = sheet.idRead;
        Party party = sheet.party;
        List<Map<String, Object>> changes = sheet.changes;
        String printedBy = sheet.printedBy;

        doc.add(new Paragraph("本人確認記録 兼 取引記録").setFontSize(FS_TITLE)
                .setTextAlignment(TextAlignment.CENTER).setMarginBottom(0));
        doc.add(new Paragraph("金属盗対策法・古物営業法に基づく記録（保存 3 年／消費税の帳簿としては 7 年）")
                .setFontSize(FS_LABEL).setFontColor(GREY).setTextAlignment(TextAlignment.CENTER).setMarginTop(0));
        // 会社の行: 上下 2 本の線で挟み、左に社名・住所、右に許可と届出の番号
        Table co = new Table(UnitValue.createPercentArray(new float[]{52, 48})).useAllAvailableWidth()
                .setMarginBottom(5);
        co.addCell(new Cell().add(new Paragraph(orText(company.get("company_name"), "") + "　"
                        + orText(company.get("address"), "")).setFontSize(FS_BODY).setMargin(0))
                .setBorder(Border.NO_BORDER).setBorderTop(new SolidBorder(RULE, 1.4f))
                .setBorderBottom(new SolidBorder(RULE, INNER)).setPadding(2));
        co.addCell(new Cell().add(new Paragraph("古物商許可 " + orText(company.get("antique_dealer_license_no"), "（未設定）")
                        + " ／ 金属くず買受業 届出 " + orText(company.get("metal_scrap_notification_no"), "（未設定）"))
                        .setFontSize(FS_LABEL).setMargin(0).setTextAlignment(TextAlignment.RIGHT))
                .setBorder(Border.NO_BORDER).setBorderTop(new SolidBorder(RULE, 1.4f))
                .setBorderBottom(new SolidBorder(RULE, INNER)).setPadding(2)
                .setVerticalAlignment(VerticalAlignment.MIDDLE));
        doc.add(co);

        LocalDate on = toDate(r.get("transacted_on"));

        // ── 上の枠: 伝票番号・買受けの日時・車両ナンバー（大王 2026-12-04「本人确认书怎么会不带车号」）──
        // 台帳と同じ「伝票の今の状態」（大王 11-05 問答卡）は番号の後ろへ添える
        String rowState = LedgerRowState.of(r);
        String plate = plateLine(str(r.get("plate_region")), str(r.get("plate_class")),
                str(r.get("plate_kana")), str(r.get("plate_no")));
        Table key = new Table(UnitValue.createPercentArray(new float[]{26, 32, 42})).useAllAvailableWidth()
                .setMarginBottom(4).setBorder(new SolidBorder(RULE, OUTER));
        key.addCell(keyCell("伝票番号", r.get("slip_no") + (rowState == null ? "" : "（" + rowState + "）"),
                FS_KEY, rowState != null));
        key.addCell(keyCell("買受けの日時", dateTime(r.get("transacted_at"), on), FS_KEY, false));
        key.addCell(keyCell("車両ナンバー", plate, FS_PLATE, false));
        doc.add(key);

        // ── 1. 取引 ──
        Table t1 = grid("1. 取引");
        wide(t1, "品目・数量・特徴", "金属盗 規10・古物 法16",
                orText(r.get("item_summary"), "未取得")
                        + (Boolean.TRUE.equals(r.get("copper_line")) ? "　銅該当：あり" : "　銅該当：なし"));
        pair(t1, "金額（税込）", "金属盗 規10", "¥" + String.format("%,d", ((Number) r.get("total_amount")).longValue()), false);
        pair(t1, "支払方法", "金属盗 規10", paymentLine(r.get("payment_method"), r.get("transfer_account")), false);
        wide(t1, "車両ナンバー", "来店車両（法定外）", plateDetail(str(r.get("plate_region")), str(r.get("plate_class")),
                str(r.get("plate_kana")), str(r.get("plate_no"))));
        wide(t1, "特例の区分", "消費税法施行令 49", orText(r.get("tax_special_basis"), "—"));
        doc.add(t1);

        // ── 2. 相手方 ──
        Table t2 = grid("2. 相手方");
        String birth = r.get("frozen_birth_date") != null
                ? birthLine(toDate(r.get("frozen_birth_date")), on)
                : party.visitorBirth() != null ? birthLine(party.visitorBirth(), on)
                : r.get("counterparty_age") != null ? "未取得（年齢 " + r.get("counterparty_age") + "歳）" : "未取得";
        if (party.corporate()) {
            /* 🔴 法人は「名称・本店所在地」＋<b>実際に来た人（来店者）</b>の氏名・住居・生年月日（金属盗 規8）。
               証件の生年月日は来店者の物なので、会社名の横に並べない（A の査読 2026-09-26） */
            wide(t2, "名称", "金属盗 規8・古物 法16", orText(r.get("counterparty_name"), "未取得"),
                    blank(r.get("counterparty_name")));
            pair(t2, "個人／法人", "金属盗 規8", "法人", false);
            phone(t2, r);
            wide(t2, "本店所在地", "金属盗 規8・古物 法16", orText(r.get("counterparty_address"), "未取得"));
            pair(t2, "来店者の氏名", "金属盗 規8（法人の取引担当者）", orText(party.visitorName(), "未取得"),
                    blank(party.visitorName()));
            pair(t2, "来店者の生年月日（年齢）", "金属盗 規8", birth, birth.startsWith("未取得"));
            wide(t2, "来店者の住居", "金属盗 規8（証明書の記載）", orText(party.visitorAddress(), "未取得"));
        } else {
            pair(t2, "氏名", "金属盗 規8・古物 法16", orText(r.get("counterparty_name"), "未取得"),
                    blank(r.get("counterparty_name")));
            pair(t2, "生年月日（年齢）", "金属盗 規8・古物 法16", birth, birth.startsWith("未取得"));
            wide(t2, "住居", "金属盗 規8・古物 法16", addressLine(str(r.get("counterparty_address")), str(r.get("counterparty_name")), idRead));
            phone(t2, r);
            pair(t2, "職業", "古物 法16", orText(r.get("counterparty_occupation"), ""), false);
            pair(t2, "個人／法人", "金属盗 規8（法人は名称・本店と来店者）", "個人", false);
            pair(t2, "別名義の使用", "金属盗 規8", ALIAS_NONE, false);
        }
        if (party.corporate()) wide(t2, "別名義の使用", "金属盗 規8", ALIAS_NONE);
        doc.add(t2);

        // ── 3. 本人確認 ──
        Table t3 = grid("3. 本人確認");
        String method = methodLine(str(r.get("antique_check_method")));
        // 確認の理由（文）をそのまま方法の後ろへ添える: 目視照合（v3・本日提示とは書かない）と裁定 92 の「未確認・要補完」等
        String reasonText = signedReason(str(r.get("check_reason_text")), sig != null && sig.get("image_png") != null);
        pair(t3, "確認の方法", "金属盗 規8・古物 法16",
                reasonText != null && !reasonText.isBlank() ? method + "\n" + reasonText : method,
                "記録なし".equals(method) || LedgerCheckNote.marker(reasonText) != null);
        pair(t3, "提示日", "金属盗 規8", r.get("id_doc_presented_on") == null ? "—"
                : toDate(r.get("id_doc_presented_on")).format(SEIREKI), false);
        pair(t3, "証明書の名称・記号番号", "金属盗 規8（個人番号は記録しない）",
                docLine(str(r.get("id_doc_type")), str(r.get("frozen_id_doc_no"))), false);
        String docType = str(r.get("id_doc_type"));
        pair(t3, expiryRowLabel(docType), "金属盗 規8（外国人は在留期間）",
                expiryLine(r.get("id_doc_expires_on"), str(r.get("id_doc_expiry_state")), docType,
                        isPermanentResident(docType, idRead)), false);
        wide(t3, "補充書類", "金属盗 規4②（証明書に住所が無いとき）",
                supplementLine(str(r.get("id_doc_type")), str(r.get("antique_check_method")),
                        idRead == null ? null : idRead.path("address").asText(null)));
        pair(t3, "確認した者", "金属盗 規8", orText(r.get("operator_name"), "未取得"), false);
        pair(t3, "記録を作成した者", "金属盗 規8", orText(r.get("operator_name"), "未取得"), false);
        doc.add(t3);

        // ── 4. 証件の画像（表）／ 5. 署名 ──
        Table media = new Table(UnitValue.createPercentArray(new float[]{58, 42})).useAllAvailableWidth()
                .setMarginBottom(4).setBorder(new SolidBorder(RULE, OUTER));
        media.addCell(band("4. 証明書の画像（表）　金属盗 規7①二イ（写しの添付）", 1));
        media.addCell(band(SIGNATURE_SECTION_TITLE, 1));
        Cell left = new Cell().setBorder(new SolidBorder(CELL_RULE, INNER)).setPadding(4);
        if (sheet.idImage != null) {
            left.add(new Image(sheet.idImage).scaleToFit(240, 150));
        } else {
            left.add(bold(new Paragraph(MISSING_MARK + "証明書画像なし").setFontSize(FS_BODY)));
            if (sheet.imageNote != null) left.add(small(sheet.imageNote));
        }
        Cell right = new Cell().setBorder(new SolidBorder(CELL_RULE, INNER)).setPadding(4);
        if (sig != null && sig.get("image_png") != null) {
            right.add(new Image(ImageDataFactory.create((byte[]) sig.get("image_png")))
                    .scaleToFit(190, 64));
            // 2026-12-01 大王「废话删掉」: 入力の種類（指／ペン）や方式の自己判定は紙に刷らない。日時だけ
            right.add(small("iPad に署名（" + stamp(sig.get("captured_at")) + "）"));
        } else {
            right.add(bold(new Paragraph(MISSING_MARK + "署名なし").setFontSize(FS_BODY)));
        }
        if (sheet.recordNote != null) {
            right.add(bold(new Paragraph(MISSING_MARK + sheet.recordNote).setFontSize(FS_LABEL).setMarginTop(4)));
        }
        media.addCell(left).addCell(right);
        doc.add(media);

        // ── 追記欄 ──
        Table addl = new Table(UnitValue.createPercentArray(new float[]{100})).useAllAvailableWidth()
                .setBorder(new SolidBorder(RULE, OUTER));
        addl.addCell(band("追記欄　金属盗 規8③（変更は追記のみ・元の記載は消さない）", 1));
        Cell body = new Cell().setBorder(new SolidBorder(CELL_RULE, INNER)).setPadding(4).setMinHeight(22);
        if (changes.isEmpty()) {
            body.add(new Paragraph("（追記なし）").setFontSize(FS_BODY).setFontColor(GREY).setMargin(0));
        } else {
            for (Map<String, Object> c : changes) {
                body.add(new Paragraph(stamp(c.get("changed_at")) + "　" + str(c.get("changed_by")) + "　"
                        + describeChanges(str(c.get("changes")), sheet.reassigned)).setFontSize(FS_LABEL).setMarginTop(0).setMarginBottom(1));
            }
        }
        addl.addCell(body);
        doc.add(addl);

        doc.add(new Paragraph("印刷：" + LocalDateTime.now(JstBusinessDate.ZONE).format(STAMP) + "　"
                + (printedBy == null ? "" : printedBy))
                .setFontSize(FS_LABEL).setFontColor(GREY).setTextAlignment(TextAlignment.RIGHT).setMarginTop(6));
    }

    // ───────────────────────── 文言（純関数・試験する） ─────────────────────────

    /** 生年月日を和暦で、年齢は<b>取引の日</b>で数える（今日ではない）。 */
    public static String birthLine(LocalDate birth, LocalDate on) {
        if (birth == null) return "未取得";
        String w = JapaneseDate.from(birth).format(WAREKI).replace("元年", "1年");
        return on == null ? w : w + "（" + Period.between(birth, on).getYears() + "歳）";
    }

    /** 🔴 マイナンバーカードの番号は刷らない（番号法 20 条）。台帳に何が入っていても */
    static String docLine(String type, String no) {
        if (type == null || type.isBlank()) return "—";
        if (MY_NUMBER.equals(type)) return type + "（番号は記録しない）";
        return no == null || no.isBlank() ? type + "　番号未取得" : type + "　第 " + no + " 号";
    }

    public static String methodLine(String m) {
        if ("ID_PRESENTED".equals(m)) return "写真付き証明書の提示（対面）";
        if ("DECLARATION_AND_SIGNATURE".equals(m)) return "申告および署名（iPad）";
        // 司機直接署名（Q-21）: 申告・本日提示と名乗らない
        if ("REUSED_FRONT_SIGNATURE_ONLY".equals(m)) return "旧写し再利用・署名のみ（本日提示なし・申告なし）";
        // 🔴 台帳に在る方法を「記録なし」と刷らない（2026-12-01: 法人快速の本人確認書が赤い「記録なし」になっていた）
        if ("PC_VISIT_VERIFIED".equals(m)) return "PC での当日確認（法人・資料保存）";
        if ("SIGNATURE_ONLY".equals(m)) return "証明書なし・署名のみ";
        return "記録なし";
    }

    /** 車牌を 1 行に（「横浜 500 あ 1234」）。在る段だけを並べ、何も無ければ「未取得」（推し量って埋めない） */
    public static String plateLine(String region, String cls, String kana, String no) {
        String s = java.util.stream.Stream.of(region, cls, kana, no)
                .filter(x -> x != null && !x.isBlank()).map(String::trim)
                .collect(java.util.stream.Collectors.joining(" "));
        return s.isEmpty() ? "未取得" : s;
    }

    /** 1. 取引 の車両ナンバー: 1 行＋段の内訳（地名・分類・かなのどれかが在るときだけ・草稿どおり） */
    static String plateDetail(String region, String cls, String kana, String no) {
        String line = plateLine(region, cls, kana, no);
        boolean detailed = java.util.stream.Stream.of(region, cls, kana).anyMatch(x -> x != null && !x.isBlank());
        if (!detailed) return line;
        return line + "（地名 " + orText(region, "—") + "・分類 " + orText(cls, "—")
                + "・かな " + orText(kana, "—") + "・番号 " + orText(no, "—") + "）";
    }


    /** @param idAddress 証明書から読んだ住所。「不要」と刷るのは、証明書の住所を実際に読めているときだけ */
    static String supplementLine(String docType, String method, String idAddress) {
        if (docType != null && (docType.contains("パスポート") || docType.contains("旅券"))) {
            return "要（証明書に住所の記載なし）・未記録";
        }
        if (!"ID_PRESENTED".equals(method)) return "—";
        if (LedgerAddressRule.undetermined(idAddress)) return "要（証明書の表面に住所の記載なし）・未記録";
        return blank(idAddress) ? "証明書の住所は未読取（画像で確認）" : "不要（証明書に住所あり）";
    }

    /**
     * 個人の住居。台帳が空なら、同じ取引の証明書から読めた住所を<b>出どころを添えて</b>刷る（台帳の記録は書き換えない）。
     * 証明書の氏名が台帳の人と違うときは、別の人の住所になるので使わない。
     */
    static String addressLine(String ledger, String name, JsonNode idRead) {
        if (!blank(ledger)) return ledger;
        String read = idRead == null ? null : LedgerAddressRule.usable(idRead.path("address").asText(null));
        String who = NameSearchKey.key(name);
        boolean same = read != null && !who.isEmpty() && NameSearchKey.key(idRead.path("name").asText(null)).startsWith(who);
        return same ? read + "（証明書の記載）" : "未取得";
    }

    private static String isoDate(Object date) {
        return date == null ? null : toDate(date).toString();
    }


    /** 支払方法＋振込先（V127）。紙・台帳・CSV と同じ語（{@link LegalLedgerPdfService#paymentLabel(String, String)}） */
    private static String paymentLine(Object method, Object transferAccount) {
        String s = LegalLedgerPdfService.paymentLabel(str(method), str(transferAccount));
        return s.isEmpty() ? "未取得" : s;
    }

    /** 在留カードの期限は「在留期間（満了日）」（金属盗 規8: 外国人は在留期間を記す）。それ以外は有効期限 */
    static String expiryRowLabel(String docType) {
        return isResidenceCard(docType) ? "在留期間（満了日）" : "有効期限";
    }

    static boolean isResidenceCard(String docType) {
        return docType != null && (docType.contains("在留カード") || docType.contains("特別永住者証明書"));
    }

    /**
     * 永住者（在留期間の定めが無い）か。<b>カードの有効期限を在留期間と刷らない</b>ため。
     * 証件の読み（ocr_json）のどこかに「永住」の語が在れば永住者と見る —— 読めなければ通常の在留カードとして刷り、
     * 人が紙の画像で確かめる（推測で永住者にしない）。特別永住者証明書は常に定め無し。
     */
    static boolean isPermanentResident(String docType, JsonNode idRead) {
        if (docType != null && docType.contains("特別永住者証明書")) return true;
        return isResidenceCard(docType) && idRead != null && idRead.toString().contains("永住");
    }

    private static String expiryLine(Object expires, String state, String docType, boolean permanent) {
        String label = LegalLedgerPdfService.expiryLabel(state);
        if (permanent) {
            return "永住者（在留期間の定めなし）"
                    + (expires == null ? "" : "・カード有効期限 " + JapaneseDate.from(toDate(expires)).format(WAREKI));
        }
        if (expires == null) return label;
        return JapaneseDate.from(toDate(expires)).format(WAREKI) + "まで（" + label + "）";
    }

    /** 相手方が法人か・法人なら来店者は誰か */
    record Party(boolean corporate, String visitorName, String visitorAddress, LocalDate visitorBirth) {}

    private static String frozenIdentity(JsonNode confirmed,JsonNode ocr,String key) {
        String value=blankToNull(confirmed.path(key).asText(null));
        return value!=null ? value : blankToNull(ocr.path(key).asText(null));
    }

    /** 凍結後は受付の現在 OCR/申告や顧客の最新区分を再解釈しない。 */
    private Party frozenParty(Map<String,Object> r, JsonNode frozen, JsonNode ocr) {
        JsonNode declared=frozen.path("declared");
        boolean corporate="CORPORATE".equals(str(r.get("counterparty_kind")))
                || "CORPORATE".equals(declared.path("party").asText()) || "CORPORATE".equals(frozen.path("partyKind").asText())
                || com.scrapmetalrecycling.util.CustomerCategoryResolver.isCorporate(
                        str(r.get("counterparty_kind")),str(r.get("counterparty_name")),null);
        if(!corporate) return new Party(false,null,null,null);
        JsonNode person=frozen.path("confirmedPerson");
        String name=blankToNull(person.path("name").asText(null));
        if(name==null) name=blankToNull(declared.path("contact").path("name").asText(null));
        if(name==null) name=blankToNull(ocr.path("name").asText(null));
        String birth=blankToNull(person.path("birthDate").asText(null));
        if(birth==null) birth=blankToNull(declared.path("contact").path("birthDate").asText(null));
        if(birth==null) birth=blankToNull(ocr.path("birthDate").asText(null));
        String address=blankToNull(person.path("address").asText(null));
        if(address==null) address=blankToNull(ocr.path("address").asText(null));
        return new Party(true,name,address,
                birth!=null && birth.matches("\\d{4}-\\d{2}-\\d{2}") ? LocalDate.parse(birth) : null);
    }

    /**
     * 法人の判定は {@link com.scrapmetalrecycling.util.CustomerCategoryResolver#isCorporate}（1 か所）。
     * 本番の顧客区分は全員 NULL なので、台帳の counterparty_kind（区分だけから作る）では法人が素通りする ——
     * 顧客の区分・名称・登録番号で推定し、受付で客が「法人」と申告した便も法人とする。
     * 来店者: 氏名と生年月日は受付の申告（declared.contact）、住居は証件の読み（来店者本人の証件）。
     */
    private Party party(long slipId, Map<String, Object> r, JsonNode idRead) {
        Map<String, Object> cust = r.get("customer_id") == null ? Map.of() : jdbc.queryForList(
                "SELECT customer_kind, name, invoice_registration FROM customers WHERE id = ?", r.get("customer_id"))
                .stream().findFirst().orElse(Map.of());
        // 受付は sessionForSlip（V124・続き伝票の 2 枚目以降も同じ受付）。法人かどうかの申告（declared.party）だけここで読む
        JsonNode declared = readJson(CounterSessionService.sessionForSlip(jdbc, slipId)
                .flatMap(sid -> jdbc.queryForList(
                        "SELECT submitted_json FROM counter_sessions WHERE id = ? AND status = 'COMPLETED'",
                        String.class, sid).stream().findFirst())
                .orElse(null));
        JsonNode d = declared == null ? null : declared.path("declared");
        boolean corporate = "CORPORATE".equals(str(r.get("counterparty_kind")))
                || (d != null && "CORPORATE".equals(d.path("party").asText(null)))
                || com.scrapmetalrecycling.util.CustomerCategoryResolver.isCorporate(
                        str(cust.get("customer_kind")),
                        cust.get("name") != null ? str(cust.get("name")) : str(r.get("counterparty_name")),
                        str(cust.get("invoice_registration")));
        if (!corporate) return new Party(false, null, null, null);
        // 🔴 氏名・生年月日は伝票 PDF の「担当」と<b>同じ 1 本</b>（contactForSlip・1.1 と 2026-09-26 に口径を揃えた）。
        //    受付が無い便だけ台帳が凍結した証件の読みへ退く。住居は従来どおり台帳の証件の読み
        java.util.Optional<CounterSessionService.SlipContact> contact = CounterSessionService.contactForSlip(jdbc, slipId);
        String name = contact.map(CounterSessionService.SlipContact::name).orElse(null);
        if (name == null && idRead != null) name = blankToNull(idRead.path("name").asText(null));
        String address = idRead == null ? null : blankToNull(idRead.path("address").asText(null));
        LocalDate birth = null;
        String b = contact.map(CounterSessionService.SlipContact::birthDate).orElse(null);
        if (b != null && b.matches("\\d{4}-\\d{2}-\\d{2}")) birth = LocalDate.parse(b);
        return new Party(true, name, address, birth);
    }

    private static JsonNode readJson(String json) {
        if (json == null || json.isBlank()) return null;
        try {
            return JSON.readTree(json);
        } catch (Exception e) {
            return null;   // 壊れた読み・申告は無い物として扱う（推測しない）
        }
    }

    private static String blankToNull(String v) {
        return v == null || v.isBlank() ? null : v.trim();
    }

    static String describeChanges(String json) {
        return describeChanges(json, false);
    }

    /** 相手方が誰かを表す欄。付け替えた伝票では別の人の値が入っている */
    private static boolean identityField(String field) {
        return field.startsWith("counterparty_") || field.startsWith("id_") || field.startsWith("frozen_")
                || "customer_id".equals(field);
    }

    /**
     * 追記 1 行の中身: 「住居『前』→『後』」を読点で並べる。
     *
     * @param hideIdentity 付け替えた伝票。変更が在った事は残し、別の人の値だけ紙に出さない
     */
    static String describeChanges(String json, boolean hideIdentity) {
        try {
            JsonNode arr = JSON.readTree(json);
            StringBuilder sb = new StringBuilder();
            for (JsonNode c : arr) {
                if (!sb.isEmpty()) sb.append("、");
                String field = c.path("field").asText();
                sb.append(FIELD_LABELS.getOrDefault(field, field));
                if (hideIdentity && identityField(field)) {
                    sb.append("の変更（内容は台帳に記録）");
                    continue;
                }
                sb
                        .append("「").append(c.path("before").isNull() ? "" : c.path("before").asText()).append("」→「")
                        .append(c.path("after").isNull() ? "（空）" : c.path("after").asText()).append("」");
            }
            return sb.toString();
        } catch (Exception e) {
            if (hideIdentity) return "変更あり（内容は台帳に記録）";
            return json;   // 読めなくても生のまま出す（黙って消さない）
        }
    }

    // ───────────────────────── 部品 ─────────────────────────

    /** 区の見出し: 黒の太字＋下に黒線（塗らない・省墨 12-04） */
    private Cell band(String title, int colspan) {
        return new Cell(1, colspan).add(bold(new Paragraph(title).setFontSize(FS_BODY).setMargin(0)
                        .setMultipliedLeading(1.05f)))
                .setBorder(Border.NO_BORDER).setBorderBottom(new SolidBorder(RULE, OUTER))
                .setPaddingTop(1).setPaddingBottom(1).setPaddingLeft(0);
    }

    /** 上の枠の 1 格: 小さい見出し＋大きい値（車両ナンバーは一番大きく） */
    private Cell keyCell(String label, String value, float size, boolean alert) {
        Paragraph v = bold(new Paragraph((alert ? MISSING_MARK : "") + (value == null ? "" : value))
                .setFontSize(size).setMargin(0).setMultipliedLeading(1.05f));
        return new Cell().add(new Paragraph(label).setFontSize(FS_LABEL).setFontColor(GREY).setMargin(0))
                .add(v).setBorder(new SolidBorder(RULE, INNER)).setPaddingTop(2).setPaddingBottom(2).setPaddingLeft(5)
                .setVerticalAlignment(VerticalAlignment.MIDDLE);
    }

    /**
     * 電話（大王 2026-11-21）: 台帳に凍結した番号を刷る。無ければ「未取得」—— 主档から推し量って作らない。
     * 法人は来た担当者と会社の 2 つ（大王 2026-11-27「两个都印」・{@link com.scrapmetalrecycling.util.LedgerPhoneText}）。
     */
    private void phone(Table t, Map<String, Object> r) {
        String text = com.scrapmetalrecycling.util.LedgerPhoneText.of(r.get("counterparty_phone"), r.get("counterparty_company_phone"));
        pair(t, "電話", "申告・顧客の連絡先（法定外）", orText(text, "未取得"), blank(text));
    }

    private Paragraph small(String text) {
        return new Paragraph(text).setFontSize(FS_BASIS + 0.5f).setFontColor(GREY).setMarginTop(1);
    }

    /** 4 列（見出し・値・見出し・値）の表。外枠は濃い線、1 行目は区の見出しの帯 */
    private Table grid(String title) {
        Table t = new Table(UnitValue.createPercentArray(new float[]{18, 31, 17, 34})).useAllAvailableWidth()
                .setMarginBottom(4).setBorder(Border.NO_BORDER);
        t.addCell(band(title, 4));
        return t;
    }

    private void pair(Table t, String label, String basis, String value, boolean alert) {
        t.addCell(labelCell(label, basis));
        t.addCell(valueCell(value, alert));
    }

    private void wide(Table t, String label, String basis, String value) {
        wide(t, label, basis, value, false);
    }

    private void wide(Table t, String label, String basis, String value, boolean alert) {
        t.addCell(labelCell(label, basis));
        t.addCell(valueCell(value, alert, 3));   // 値の欄を 3 列ぶん使う
    }

    private Cell labelCell(String label, String basis) {
        Cell c = new Cell().setBorder(Border.NO_BORDER).setBorderBottom(new SolidBorder(CELL_RULE, INNER))
                .setPaddingTop(1).setPaddingBottom(1).setPaddingLeft(3)
                .setVerticalAlignment(VerticalAlignment.MIDDLE);
        c.add(new Paragraph(label).setFontSize(FS_LABEL).setMargin(0).setMultipliedLeading(1.05f));
        c.add(new Paragraph(basis).setFontSize(FS_BASIS).setFontColor(GREY).setMargin(0).setMultipliedLeading(1.05f));
        return c;
    }

    private Cell valueCell(String value, boolean alert) {
        return valueCell(value, alert, 1);
    }

    private Cell valueCell(String value, boolean alert, int colspan) {
        // 足りない値は赤ではなく「※」＋太字（省墨 12-04）
        Paragraph p = new Paragraph((alert ? MISSING_MARK : "") + (value == null ? "" : value))
                .setFontSize(FS_BODY).setMargin(0).setMultipliedLeading(1.1f);
        if (alert) bold(p);
        return new Cell(1, colspan).add(p).setBorder(Border.NO_BORDER).setBorderBottom(new SolidBorder(CELL_RULE, INNER))
                .setPaddingTop(1).setPaddingBottom(1).setPaddingLeft(4)
                .setVerticalAlignment(VerticalAlignment.MIDDLE);
    }

    private static String dateTime(Object at, LocalDate on) {
        if (at instanceof Timestamp ts) return ts.toLocalDateTime().format(SEIREKI_TIME);
        if (at instanceof LocalDateTime ldt) return ldt.format(SEIREKI_TIME);
        return on == null ? "未取得" : on.format(SEIREKI) + "（時刻未取得）";
    }

    private static String stamp(Object at) {
        if (at instanceof Timestamp ts) return ts.toLocalDateTime().format(STAMP);
        if (at instanceof LocalDateTime ldt) return ldt.format(STAMP);
        return at == null ? "" : String.valueOf(at);
    }

    private static LocalDate toDate(Object v) {
        if (v == null) return null;
        if (v instanceof Date d) return d.toLocalDate();
        if (v instanceof LocalDate d) return d;
        if (v instanceof Timestamp ts) return ts.toLocalDateTime().toLocalDate();
        return LocalDate.parse(String.valueOf(v));
    }

    private static boolean blank(Object v) {
        return v == null || String.valueOf(v).isBlank();
    }

    private static String orText(Object v, String fallback) {
        return blank(v) ? fallback : String.valueOf(v).trim();
    }

    private static String str(Object v) {
        return v == null ? null : String.valueOf(v);
    }
}
