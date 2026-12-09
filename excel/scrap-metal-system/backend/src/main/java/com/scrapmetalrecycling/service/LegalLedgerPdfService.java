package com.scrapmetalrecycling.service;

import com.itextpdf.io.font.PdfEncodings;
import com.itextpdf.kernel.events.Event;
import com.itextpdf.kernel.events.IEventHandler;
import com.itextpdf.kernel.events.PdfDocumentEvent;
import com.itextpdf.kernel.font.PdfFont;
import com.itextpdf.kernel.font.PdfFontFactory;
import com.itextpdf.kernel.geom.PageSize;
import com.itextpdf.kernel.geom.Rectangle;
import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfPage;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.PdfWriter;
import com.itextpdf.kernel.pdf.canvas.PdfCanvas;
import com.itextpdf.kernel.pdf.xobject.PdfFormXObject;
import com.itextpdf.layout.Canvas;
import com.itextpdf.layout.Document;
import com.itextpdf.layout.borders.Border;
import com.itextpdf.layout.borders.SolidBorder;
import com.itextpdf.layout.element.Cell;
import com.itextpdf.layout.element.Paragraph;
import com.itextpdf.layout.element.Table;
import com.itextpdf.layout.properties.TextAlignment;
import com.itextpdf.layout.properties.UnitValue;
import com.itextpdf.layout.renderer.CellRenderer;
import com.itextpdf.layout.renderer.DrawContext;
import com.itextpdf.layout.renderer.IRenderer;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.util.LedgerCheckNote;
import com.scrapmetalrecycling.util.LedgerRowState;
import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.LedgerLawJudgment;
import lombok.extern.slf4j.Slf4j;
import com.scrapmetalrecycling.util.CompanyLines;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.security.MessageDigest;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;

/**
 * 文字台帳を紙にする（便4・稿 1 を大王が通した形）。
 *
 * <h2>紙の決まり（裁定 64-0）</h2>
 * <b>背景色を一切使わない。</b>会社の印刷機はインクの質が悪く、地色があると汚れる。
 * 見出しの区切りは<b>太い下線</b>で取り、強調は文字自体（太字・朱）で行う。
 *
 * <h2>出したものを再現できるようにする（裁定 18）</h2>
 * 頁頭に<b>抽出条件・母数・出力時刻・操作員</b>を必ず印字し、
 * 出来上がった PDF は<b>バイト列と sha256 のまま</b> {@code ledger_print_archives} へ凍結する。
 * 刷り直すたびに中身が変わり得る（顧客名の訂正・作廃など）ので、出したものそのものを残す。
 *
 * <h2>0 件でも紙を出す</h2>
 * 「該当 0 件」と印字した紙が出る。<b>0 件を黙って隠さない</b>
 * （{@code zero-data-turns-count-checks-all-green}）。
 *
 * <h2>証件セットは載らない</h2>
 * 台帳の表（{@code slip_legal_ledger}）にそもそも入っていないので、
 * ここで読める列の中に証件の氏名・住所・番号は存在しない（裁定 C-0 / G4b）。
 * 載るのは<b>書類の種別・提示日・期限の状態</b>だけ —— 法が要求しているのはそこ。
 */
@Service
@Slf4j
public class LegalLedgerPdfService {

    /**
     * 列幅の<b>重み</b>。{@code useAllAvailableWidth()} が合計で割って配るので、
     * 合計が 100 である必要はない（実際 110）。実寸は A4 横 841.89pt から
     * 左右の {@link #MARGIN} 8<b>pt</b> ずつを引いた 825.89pt を重みの比で分ける。
     *
     * <p>🔴 <b>住所を広げたいとき、品目から借りてはいけない</b>（大王の裁定 2026-09-18）。
     * 1 行の高さは<b>一番高い列</b>が決めており、それは品目（VARCHAR 300）なので、
     * 品目を細くすると全行が伸びる —— 実測で住所 15→18% を品目から取ると
     * 品目が 5 行から 8 行になり、<b>25 件が 5 枚から 7 枚へ増えた</b>。
     * 余裕のある列（日付・時刻・伝票番号・提示日）から回せば枚数は変わらない。</p>
     *
     * <p>🔴 <b>確認欄を 2 つに割ったぶんも同じ扱い</b>（V105・便6 段6・実測 2026-09-18）。
     * 品目から取ると 25 件が 8 頁 → <b>11 頁（+37%）</b>になった（上と同じ現象を
     * 別のデータで踏んだ）。住所 18.0 も裁定幅なので触らず、
     * 氏名・職業・年齢・価額・支払・書類種別・銅から少しずつ集めてある。</p>
     *
     * <p>⚠️ 幅は<b>比</b>で効くので、<b>合計 110 を動かさずに</b>付け替えること。
     * 一度合計を 113.5 まで膨らませたら、触っていない「期限」の『読取不能』が 2 行に折れ、
     * 隣の列の字が割れ目へ食い込んだ。</p>
     *
     * <p>⚠️ 触ったら頁数を測り直す（{@code addingTheCheckColumnsDoesNotCostPaper}）。</p>
     */
    static final float[] COLS = {
        6.5f,  // 取引年月日  "2026-09-08" は 10 桁で余裕がある
        3.5f,  // 時刻        "14:30"
        4.5f,  // 伝票番号    5 桁。⚠️ 値より<b>見出しの 4 文字</b>のほうが広い
        5.0f,  // 経路        "Excel経由" が 1 行に収まる下限
        7.8f,  // 相手方氏名  9.0 から譲った。長い法人名は 2 行に折れるが、行の高さは品目が決めるので紙は増えない
        18.0f, // 住所        地名を途中で割らないための幅（裁定 2026-09-18）
        4.5f,  // 職業        "会社員" "未取得" の 3 文字
        2.5f,  // 年齢        2 桁
        7.5f,  // 電話        "090-1234-5678" が 1 行に収まる下限
        14.5f, // 品目・数量  🔴 行の高さを決める列。ここから幅を取らない
        6.0f,  // 価額        負の調整行 "-9,999,999" まで 1 行
        3.5f,  // 支払        "現金"
        5.5f,  // 書類種別    "運転免許証" の 5 文字
        3.5f,  // 提示日      "09-08"
        4.5f,  // 期限        "期限切れ" "読取不能" が 4 文字
        // 🔴 <b>法律ごとに 1 欄</b>（大王 2026-09-27 11:2x）。旧「銅／確認方法／本人確認」の 3 欄 12.7 を
        //    そのまま 2 欄へ割った（合計 110 を動かさない）。欄の中は判定（対象外／対象・確認済／対象・要対応）と、
        //    その下に小さく理由。古物の「確認方法」（法 16 条の記載事項）は古物欄の理由に載る。
        //    ⚠️ 見出し「金属盗対策法」（6 字 45pt）が入る下限が 6.45。古物は 5 字なので 0.1 を譲る
        6.45f, // 金属盗対策法
        6.25f, // 古物営業法
    };

    static final String[] HEAD = {
        "取引年月日", "時刻", "伝票番号", "経路", "相手方氏名", "住所", "職業", "年齢", "電話",
        "品目・数量", "価額", "支払", "書類種別", "提示日", "期限",
        "金属盗対策法", "古物営業法",
    };

    private static final float FS_BODY = 7.5f;
    /** 判定の理由・登録番号の小字 */
    static final float FS_REASON = 5.5f;
    /** 裁定 92 の印。「客の確認ではない」（8 字）が古物欄で折れて 1 字だけ次の行へ落ちない大きさ（版面ガードが測る） */
    static final float FS_MARKER = 5.3f;
    /** 判定の語（「対象・要対応」6 字）。本文の 7.5pt だと 45pt 要って古物欄で折れるので一段小さく */
    static final float FS_VERDICT = 7.0f;
    private static final com.itextpdf.kernel.colors.DeviceRgb ALARM = new com.itextpdf.kernel.colors.DeviceRgb(0xC3, 0x35, 0x2B);
    private static final com.itextpdf.kernel.colors.DeviceRgb REASON_GRAY = new com.itextpdf.kernel.colors.DeviceRgb(0x55, 0x55, 0x55);
    static final float FS_HEAD = 7.5f;
    private static final float FS_NOTE = 6.5f;
    private static final float FS_TITLE = 10.5f;

    /** 紙の四辺の余白（pt）。頁頭と頁脚はこの内側、表の流れの<b>外側</b>に置く */
    static final float MARGIN = 8f;
    /** 行送りを字号任せにしない —— 既定の行送りだと頁頭に要る高さを先に測れない */
    private static final float TITLE_LEADING = 12.5f;
    private static final float NOTE_LEADING = 8.5f;
    /** 頁頭・頁脚と表の間 */
    private static final float GAP = 3f;
    /**
     * 頁頭・頁脚の高さを<b>実際に組んで測る</b>ときの上限。
     * 見積もりでは駄目 —— {@link Canvas} は収まらない段落を<b>例外も出さずに落とす</b>ので、
     * 1 行ぶん足りないだけで「抽出条件も母数も操作員も書いていない紙」が黙って出る。
     */
    private static final float MEASURE_BUDGET = 300f;
    /**
     * 測った高さにこれだけ足してから枠を切る。
     * 測った値ぴったりの枠へ入れると<b>実際に 2 段目が落ちた</b>（実測: 21.00003pt 必要と出た物を
     * 21.00003pt の枠へ入れて、抽出条件の行が消えた）。枠の下は表との間の {@link #GAP} なので、
     * ここで少し取っても表には食い込まない。
     */
    private static final float MEASURE_SLACK = 2f;
    /** セルの左右の余白。<b>列に入る文字の幅はここを引いた残り</b>（版面ガードが同じ値で測る） */
    static final float CELL_PADDING_X = 1.5f;

    private static final DateTimeFormatter D = DateTimeFormatter.ofPattern("yyyy-MM-dd");
    private static final DateTimeFormatter MD = DateTimeFormatter.ofPattern("MM-dd");
    private static final DateTimeFormatter TS = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm");

    private final JdbcTemplate jdbc;

    public LegalLedgerPdfService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * 抽出条件。すべて任意 —— 指定しなければ「すべて」。
     * 裁定 18 の検索軸（日付 / 伝票番号 / 氏名 / 車号 / 金額）と 1 対 1。
     */
    public record Criteria(LocalDate from, LocalDate to, Integer slipNo, String name,
                           String plateNo, Long amountMin, Long amountMax, boolean needsCompletion) {

        /** 「要補完だけ」を指定しない形（裁定 92 の絞り込みは画面の 1 か所からしか使わない） */
        public Criteria(LocalDate from, LocalDate to, Integer slipNo, String name,
                        String plateNo, Long amountMin, Long amountMax) {
            this(from, to, slipNo, name, plateNo, amountMin, amountMax, false);
        }

        /** 頁頭に印字する人間向けの一行。<b>条件を隠して刷らない</b>ための物 */
        public String describe() {
            List<String> parts = new ArrayList<>();
            if (from != null || to != null) {
                parts.add((from == null ? "指定なし" : from.format(D)) + " 〜 "
                        + (to == null ? "指定なし" : to.format(D)));
            }
            if (slipNo != null) parts.add("伝票番号 " + slipNo);
            if (notBlank(name)) parts.add("氏名に「" + name.trim() + "」を含む");
            if (notBlank(plateNo)) parts.add("車号 " + plateNo.trim());
            if (amountMin != null) parts.add("金額 " + amountMin + " 円以上");
            if (amountMax != null) parts.add("金額 " + amountMax + " 円以下");
            if (needsCompletion) parts.add("要補完だけ");
            return parts.isEmpty() ? "すべて（条件の指定なし）" : String.join(" ／ ", parts);
        }
    }

    /** 刷った物そのもの。bytes と sha256 を離さない（裁定 18） */
    public record Printed(byte[] pdf, String sha256, int rowCount, int pageCount, String criteria) {}

    /** 条件に合う件数だけを先に数える。刷る前に母数を見せるため */
    public int count(Criteria c) {
        List<Object> args = new ArrayList<>();
        Integer n = jdbc.queryForObject(
                "SELECT count(*) FROM slip_legal_ledger " + where(c, args), Integer.class, args.toArray());
        return n == null ? 0 : n;
    }

    /** 「要補完」の 1 行（画面の一覧）。証件の中身は載せない。伝票が物理削除された行は slipId と slipStatus が null */
    public record NeedsCompletionRow(Long slipId, Integer slipNo, java.time.LocalDate transactedOn, String counterpartyName,
                                     long totalAmount, String slipStatus, String reasonText) {}

    /**
     * 裁定 92: 強制印刷の「未確認・要補完」を探す口。期間は問わない（補うまで残る物なので窓で隠さない）。
     * 紙と同じ {@link #where} を通すので、絞り込みの件数と必ず合う。新しい順。
     */
    public List<NeedsCompletionRow> needsCompletion() {
        List<Object> args = new ArrayList<>();
        Criteria c = new Criteria(null, null, null, null, null, null, null, true);
        return jdbc.query(
                "SELECT slip_id, slip_no, transacted_on, counterparty_name, total_amount, check_reason_text,"
                        + " (SELECT s.status FROM slips s WHERE s.id = slip_legal_ledger.slip_id) AS slip_status"
                        + "  FROM slip_legal_ledger " + where(c, args)
                        + " ORDER BY transacted_on DESC, slip_no DESC",
                (rs, i) -> new NeedsCompletionRow(rs.getObject("slip_id", Long.class), rs.getObject("slip_no", Integer.class),
                        rs.getObject("transacted_on", java.time.LocalDate.class), rs.getString("counterparty_name"),
                        rs.getLong("total_amount"), rs.getString("slip_status"), rs.getString("check_reason_text")),
                args.toArray());
    }

    /** 営業日報の「本人確認」: その日の台帳で法の対象になった件数と、そのうち要対応の件数。 */
    public record DailyIdCheck(int applicable, int actionNeeded) {}

    /**
     * その日（取引日）の台帳行を、台帳の紙と<b>同じ判定</b>（{@link #theftLaw}・{@link #antiqueLaw}）で数える。
     * テスト伝票は台帳から外す（{@link #where}）。販売（台帳には全種別の行がある）・作廃・保存だけの伝票は日報の母数に合わせて外す。
     */
    public DailyIdCheck dailyIdCheck(LocalDate date) {
        List<Object> args = new ArrayList<>();
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT origin, counterparty_occupation, counterparty_age, item_summary, total_amount,"
                        + " id_doc_expiry_state, copper_line, antique_check_method, theft_law_check, " + JUDGMENT_COLUMNS
                        + "  FROM slip_legal_ledger " + where(new Criteria(date, date, null, null, null, null, null), args)
                        + " AND EXISTS (SELECT 1 FROM slips ls WHERE ls.id = slip_legal_ledger.slip_id"
                        + " AND COALESCE(ls.slip_type,'PURCHASE') = 'PURCHASE'"
                        + " AND COALESCE(ls.status,'SAVED') NOT IN ('VOID','SAVED'))", args.toArray());
        int applicable = 0, actionNeeded = 0;
        for (Map<String, Object> r : rows) {
            LedgerLawJudgment.Verdict t = theftLaw(r), a = antiqueLaw(r);
            if (!LedgerLawJudgment.NOT_APPLICABLE.equals(t.label()) || !LedgerLawJudgment.NOT_APPLICABLE.equals(a.label())) {
                applicable++;
                if (t.alarming() || a.alarming()) actionNeeded++;
            }
        }
        return new DailyIdCheck(applicable, actionNeeded);
    }

    /** 刷る。0 件でも紙は出る（「該当 0 件」と印字する） */
    public Printed print(Criteria c, String operatorName) {
        List<Object> args = new ArrayList<>();
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT transacted_on, transacted_at, slip_no, origin, counterparty_name,"
                        + " counterparty_address, counterparty_occupation, counterparty_age,"
                        + " counterparty_phone, counterparty_company_phone, item_summary, total_amount, payment_method, transfer_account,"
                        + " id_doc_type, id_doc_presented_on, id_doc_expiry_state, copper_line,"
                        + " antique_check_method, check_reason_text, theft_law_check, " + JUDGMENT_COLUMNS + ", "
                        + LedgerRowState.COLUMNS + ", "
                        + LegalLedgerExportService.INVOICE_REGISTRATION_COLUMNS
                        + "  FROM slip_legal_ledger " + where(c, args)
                        + " ORDER BY transacted_on, slip_no", args.toArray());

        LocalDateTime now = LocalDateTime.now(JstBusinessDate.ZONE);
        // 🔴 2 回組む。1 回目は捨てる紙で、「実際に何枚になったか・どの行が何枚目か」を数えるため。
        //    行の高さは住所と品目の折り返しで変わるので、行数を定数で割っても頁数は出ない。
        String company = companyFooterLine();
        Sheets measured = render(rows, c, operatorName, now, company, null);
        Sheets sheets = render(rows, c, operatorName, now, company, measured);
        return new Printed(sheets.pdf(), sha256(sheets.pdf()), rows.size(),
                sheets.pageCount(), c.describe());
    }

    /** 刷った物を凍結して保管する。<b>print と同じ便で呼ぶこと</b> */
    public long archive(Printed p, String operatorName) {
        LocalDateTime now = LocalDateTime.now(JstBusinessDate.ZONE);
        Long id = jdbc.queryForObject(
                "INSERT INTO ledger_print_archives (book_kind, criteria_json, row_count, page_count,"
                        + " sha256, pdf_bytes, printed_by, printed_at)"
                        + " VALUES ('TEXT_LEDGER', ?, ?, ?, ?, ?, ?, ?) RETURNING id",
                Long.class, p.criteria(), p.rowCount(), p.pageCount(), p.sha256(), p.pdf(),
                operatorName, Timestamp.valueOf(now));
        return id == null ? 0L : id;
    }

    /**
     * これまでに刷った物。<b>PDF のバイト列は返さない</b>（一覧に数 MB を混ぜない・
     * 画面に要るのは「いつ・誰が・どの条件で・何件を・どの指紋で」だけ）。
     */
    public List<Map<String, Object>> archives(int limit) {
        return jdbc.queryForList(
                "SELECT id, book_kind, criteria_json, row_count, page_count, sha256,"
                        + " printed_by, printed_at"
                        + "  FROM ledger_print_archives ORDER BY printed_at DESC LIMIT ?",
                Math.max(1, Math.min(limit, 200)));
    }

    /**
     * 保管した 1 枚を<b>そのバイト列のまま</b>取り出す（裁定 18）。
     *
     * <p>🔴 <b>刷り直しでは代わりにならない。</b>生成時刻が PDF に埋まるので指紋が必ず変わり、
     * さらに顧客名の訂正・伝票の作廃があれば中身まで変わる。
     * 「あのとき出した台帳」は<b>保管した物でしか再現できない</b> ——
     * 取り出せなければ、保管は書くだけで読めない箱になる。</p>
     *
     * <p>⚠️ 外部（S3）へ逃がした行はまだ取り出せない（`storage_key` が非 NULL）。
     * いまは全行が DB 内なので起こらないが、<b>黙って空を返さない</b>ために区別して投げる。</p>
     */
    public Printed archived(long id) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT pdf_bytes, storage_key, sha256, row_count, page_count, criteria_json"
                        + "  FROM ledger_print_archives WHERE id = ?", id);
        if (rows.isEmpty()) throw new ResourceNotFoundException("保管された台帳が見つかりません: " + id);
        Map<String, Object> r = rows.get(0);
        byte[] bytes = (byte[]) r.get("pdf_bytes");
        if (bytes == null) {
            throw new IllegalStateException(
                    "この台帳は外部へ退避されています（storage_key=" + r.get("storage_key") + "）");
        }
        return new Printed(bytes, str(r.get("sha256")),
                ((Number) r.get("row_count")).intValue(),
                ((Number) r.get("page_count")).intValue(),
                str(r.get("criteria_json")));
    }

    // ───────────────────────── 組版 ─────────────────────────

    /**
     * 組み上がった紙。<b>頁数は申告ではなく、出来た PDF を数えた値</b>。
     *
     * @param rowsByPage 何枚目に何件載ったか。行が頁をまたいだら<b>始まった頁</b>で数える
     */
    private record Sheets(byte[] pdf, int pageCount, Map<Integer, Integer> rowsByPage,
                          float headerH, float footerH) {
        int rowsOn(int page) {
            return rowsByPage.getOrDefault(page, 0);
        }
    }

    /**
     * 行を<b>1 枚の表</b>へ流し込み、頁頭と頁脚は<b>物理的な紙 1 枚ごと</b>に描く。
     *
     * <p>🔴 <b>行数を定数で割って自分で頁を割る方式へ戻さないこと。</b>
     * 住所（VARCHAR 200）と品目（VARCHAR 300）は折り返して 1 件が 4 行分の高さになる。
     * 定数で割っていた頃は、25 件を入れると<b>「頁 1/1」と刷ってある紙が 5 枚</b>出てきて、
     * 2 枚目以降には表題も抽出条件も母数も出力時刻も操作員も頁番号も許可番号も
     * 載っていなかった —— 警察と税務署へ出す正本としては使えない紙になる（2026-09-18 に修正）。</p>
     *
     * @param measured 1 回目に数えた結果。{@code null} なら数えるための空撃ち
     */
    private Sheets render(List<Map<String, Object>> rows, Criteria c, String operator,
                          LocalDateTime now, String company, Sheets measured) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        Map<Integer, Integer> pageOfRow = new HashMap<>();
        float headerHeight;
        float footerHeight;
        try (PdfDocument pdfDoc = new PdfDocument(new PdfWriter(out))) {
            PageSize landscape = PageSize.A4.rotate();
            pdfDoc.setDefaultPageSize(landscape);
            PdfFont font = japaneseFont();

            float contentWidth = landscape.getWidth() - MARGIN * 2;
            String note = headerNote(c, operator, now, rows.size());
            // 頁番号は頁ごとに変わるので、一番長くなる形で測る（余る側へ倒す）
            float headerH = measured != null ? measured.headerH()
                    : measure(pdfDoc, contentWidth,
                            headerParagraphs(font, note, pageSuffix(9999, 9999)));
            float footerH = measured != null ? measured.footerH()
                    : measure(pdfDoc, contentWidth, footerParagraphs(font, company, rows.size(), rows.size()));

            headerHeight = headerH;
            footerHeight = footerH;
            pdfDoc.addEventHandler(PdfDocumentEvent.END_PAGE,
                    new PageFurniture(font, note, company, rows.size(), headerH, footerH, measured));

            try (Document doc = new Document(pdfDoc, landscape, false)) {
                doc.setMargins(MARGIN + headerH + GAP, MARGIN, MARGIN + footerH + GAP, MARGIN);

                Table t = new Table(UnitValue.createPercentArray(COLS)).useAllAvailableWidth();
                // 見出し行は頁をまたぐたび iText が自動で繰り返す
                for (String h : HEAD) t.addHeaderCell(headCell(h, font));
                for (int i = 0; i < rows.size(); i++) addRow(t, rows.get(i), font, i, pageOfRow);
                doc.add(t);

                if (rows.isEmpty()) {
                    doc.add(new Paragraph("該当 0 件。条件に合う取引はありません。")
                            .setFont(font).setFontSize(FS_BODY).setMarginTop(6));
                }
            }
        } catch (Exception e) {
            throw new IllegalStateException("法定台帳 PDF の生成に失敗: " + e.getMessage(), e);
        }
        Map<Integer, Integer> rowsByPage = new HashMap<>();
        for (int page : pageOfRow.values()) rowsByPage.merge(page, 1, Integer::sum);
        byte[] pdf = out.toByteArray();
        return new Sheets(pdf, countPages(pdf), rowsByPage, headerHeight, footerHeight);
    }

    /**
     * 頁頭と頁脚を<b>紙 1 枚ごとに</b>置く。iText が 1 枚を閉じるたび呼ばれるので、
     * 何枚に流れても取りこぼしが出ない（取りこぼすと 2 枚目以降が身元不明の紙になる）。
     */
    private static final class PageFurniture implements IEventHandler {
        private final PdfFont font;
        private final String note;
        private final String company;
        private final int total;
        private final float headerH;
        private final float footerH;
        private final Sheets measured;

        PageFurniture(PdfFont font, String note, String company, int total,
                      float headerH, float footerH, Sheets measured) {
            this.font = font;
            this.note = note;
            this.company = company;
            this.total = total;
            this.headerH = headerH;
            this.footerH = footerH;
            this.measured = measured;
        }

        @Override
        public void handleEvent(Event event) {
            PdfDocumentEvent e = (PdfDocumentEvent) event;
            PdfDocument doc = e.getDocument();
            PdfPage page = e.getPage();
            int no = doc.getPageNumber(page);
            // 1 回目（measured == null）は捨てる紙なので、分母は仮で構わない
            int pages = measured == null ? no : measured.pageCount();
            int onThisPage = measured == null ? 0 : measured.rowsOn(no);

            Rectangle size = page.getPageSize();
            float w = size.getWidth() - MARGIN * 2;
            PdfCanvas pdfCanvas =
                    new PdfCanvas(page.newContentStreamBefore(), page.getResources(), doc);

            try (Canvas head = new Canvas(pdfCanvas,
                    new Rectangle(MARGIN, size.getTop() - MARGIN - headerH, w, headerH))) {
                for (Paragraph paragraph : headerParagraphs(font, note, pageSuffix(no, pages))) {
                    head.add(paragraph);
                }
            }
            try (Canvas foot = new Canvas(pdfCanvas, new Rectangle(MARGIN, MARGIN, w, footerH))) {
                for (Paragraph paragraph : footerParagraphs(font, company, total == 0 ? 0 : onThisPage, total)) {
                    foot.add(paragraph);
                }
            }
        }
    }

    /** 出来た紙を数える。<b>申告ではなく物を数える</b>（PdfDocument は閉じ済みで聞けない） */
    private static int countPages(byte[] pdf) {
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            return doc.getNumberOfPages();
        } catch (Exception e) {
            throw new IllegalStateException("法定台帳 PDF の頁数を数えられない: " + e.getMessage(), e);
        }
    }

    /** 頁頭の 2 行目。<b>条件・母数・時刻・操作員を必ず出す</b>（裁定 18）。隠して刷らない */
    private static String headerNote(Criteria c, String operator, LocalDateTime now, int total) {
        return "抽出条件: " + c.describe()
                + "　／　母数 " + total + " 件"
                + "　／　出力 " + now.format(TS) + " JST"
                + "　／　操作員 " + (notBlank(operator) ? operator : "不明");
    }

    private static String pageSuffix(int page, int pages) {
        return "　／　頁 " + page + "/" + pages;
    }

    /** 頁脚の 1 行目。会社の行は {@link #companyFooterLine()}（会社設定だけから読む・V237〔仮番〕） */
    static String footerNote(String company, int onThisPage, int total) {
        return company + "　　この頁 " + onThisPage + "／" + total + " 件";
    }

    /**
     * 頁脚の会社の行。<b>コードに店の名前を書かない</b>（演示套件・デモ環境で架空の会社を出すため）。
     * 組み立ては {@link CompanyLines#legalLedgerFooter} の 1 か所。
     */
    String companyFooterLine() {
        List<Map<String, Object>> rs = jdbc.queryForList(
                "SELECT legal_ledger_footer, company_name, antique_dealer_license_no, metal_scrap_notification_no "
                        + "FROM company_settings ORDER BY id LIMIT 1");
        Map<String, Object> r = rs == null || rs.isEmpty() ? Map.of() : rs.get(0);
        return CompanyLines.legalLedgerFooter(str(r.get("legal_ledger_footer")), str(r.get("company_name")),
                str(r.get("antique_dealer_license_no")), str(r.get("metal_scrap_notification_no")));
    }


    /** 頁頭の 2 段（表題と抽出条件）。測るときと描くときで同じ物を作る */
    private static List<Paragraph> headerParagraphs(PdfFont font, String note, String suffix) {
        return List.of(
                new Paragraph("取引記録・本人確認記録・古物台帳　合本")
                        .setFont(font).setFontSize(FS_TITLE).setFixedLeading(TITLE_LEADING).setMargin(0),
                new Paragraph(note + suffix)
                        .setFont(font).setFontSize(FS_NOTE).setFixedLeading(NOTE_LEADING).setMargin(0));
    }

    /**
     * 2 つの法律の判定欄の定義（大王 2026-09-27 11:2x）。
     *
     * <p>🔴 <b>紙の上で必ず定義する。</b>「確認済」が何を満たしたのかを書かないと、読む側は
     * 自分の基準で読む。判定の口径は {@link LedgerLawJudgment} の 1 か所。</p>
     */
    private static String checkLegend() {
        return "金属盗対策法: 銅類（銅・電線・真鍮・砲金）を含む取引が対象。対象・確認済＝顔写真付き本人確認書類の提示を受け有効期限内"
                + "（期限切れは無効・解釈運用基準 第7の3）。"
                + "　古物営業法: 税込 1 万円以上（電線・室外機等は金額によらず）が対象。対象・確認済＝本人確認書類の提示、"
                + "または住所・氏名・職業・年齢の申出を受け面前で電子タブレットに署名（施行規則 15 条 1 項 4 号＝④）。"
                + "金属盗対策法欄・古物営業法欄の「売却」＝販売伝票の行で、確認の判定を付けていない。"
                + "各欄の小字は判定の理由。氏名の下の小字は登録番号。"
                + "経路の下の赤の小字は伝票の今の状態（作廃・伝票削除済・未印刷・売却）。"
                + LedgerRowState.EXCEL_ERA_VOID + "＝Excel で行った取引の伝票を Web 上で整理した行で、取引の取消の記録ではない";
    }

    /**
     * ⚠️ <b>この一覧が頁脚の高さの実測に使われる</b>（{@code measure(...)}）。
     * 段落を足したらその場で高さも測り直されるので、余白の計算は自動で追随する ——
     * 逆に言うと、ここを通さずに頁脚へ直接足すと<b>黙って欠ける</b>。
     */
    private static List<Paragraph> footerParagraphs(PdfFont font, String company, int onThisPage, int total) {
        return List.of(
                new Paragraph(footerNote(company, onThisPage, total))
                        .setFont(font).setFontSize(FS_NOTE).setFixedLeading(NOTE_LEADING).setMargin(0),
                new Paragraph(checkLegend())
                        .setFont(font).setFontSize(FS_NOTE).setFixedLeading(NOTE_LEADING).setMargin(0));
    }

    /**
     * 組んでみて高さを測る。<b>推し量らない。</b>
     *
     * <p>紙に載せる場所は先に決めないといけないが、抽出条件は長さが決まっていないので
     * 何行になるかは組むまで分からない。幅から割り算すると欧文が空白でしか折れないぶん
     * 足りなくなり、足りないと {@link Canvas} は<b>黙って段落ごと捨てる</b>。</p>
     */
    private static float measure(PdfDocument pdfDoc, float width, List<Paragraph> paragraphs) {
        PdfFormXObject scratch = new PdfFormXObject(new Rectangle(width, MEASURE_BUDGET));
        try (Canvas canvas = new Canvas(scratch, pdfDoc)) {
            for (Paragraph paragraph : paragraphs) canvas.add(paragraph);
            float used = MEASURE_BUDGET - canvas.getRenderer().getCurrentArea().getBBox().getHeight();
            return used + MEASURE_SLACK;
        }
    }

    /**
     * 「この行は何枚目に載ったか」を控える。頁ごとの件数は<b>組んでみないと分からない</b>。
     *
     * <p>⚠️ <b>小さいほうの頁番号を採るこの分岐は、いまの実データでは一度も効かない。</b>
     * 実測（2026-09-18）では iText は入りきらない行を分割せず丸ごと次の頁へ送るので、
     * 1 行は必ず 1 回だけ描かれる（{@code Math::min} を {@code Integer::sum} に変えても
     * 試験は赤くならない）。列幅から 1 行の高さは最大でも 240pt 程度で紙 1 枚（543pt）を
     * 超えられないため、分割が要る状況自体が作れない。飾りと承知のうえで残しているのは、
     * 万一分割された日に<b>頁ごとの件数の合計が母数を超える</b>ほうへ倒れないため。</p>
     */
    private static final class RowPageProbe extends CellRenderer {
        private final int rowIndex;
        private final Map<Integer, Integer> pageOfRow;

        RowPageProbe(Cell cell, int rowIndex, Map<Integer, Integer> pageOfRow) {
            super(cell);
            this.rowIndex = rowIndex;
            this.pageOfRow = pageOfRow;
        }

        /** ⚠️ iText は分割・再試行のたびに新しい renderer を要求する。忘れると描かれない */
        @Override
        public IRenderer getNextRenderer() {
            return new RowPageProbe((Cell) getModelElement(), rowIndex, pageOfRow);
        }

        @Override
        public void draw(DrawContext drawContext) {
            super.draw(drawContext);
            pageOfRow.merge(rowIndex, getOccupiedArea().getPageNumber(), Math::min);
        }
    }

    /** 見出し。地色は使わず<b>太い下線</b>だけで区切る（裁定 64-0） */
    private Cell headCell(String text, PdfFont font) {
        return new Cell()
                .add(new Paragraph(text).setFont(font).setFontSize(FS_HEAD))
                .setBorder(Border.NO_BORDER)
                .setBorderBottom(new SolidBorder(1f))
                .setPaddingTop(1).setPaddingBottom(1.5f)
                .setPaddingLeft(CELL_PADDING_X).setPaddingRight(CELL_PADDING_X);
    }

    private void addRow(Table t, Map<String, Object> r, PdfFont font,
                        int rowIndex, Map<Integer, Integer> pageOfRow) {
        Cell first = cell(date(r.get("transacted_on"), D), font, false);
        first.setNextRenderer(new RowPageProbe(first, rowIndex, pageOfRow));
        t.addCell(first);
        t.addCell(cell(time(r.get("transacted_at")), font, false));
        t.addCell(cell(str(r.get("slip_no")), font, false));
        t.addCell(originCell(r, font));
        t.addCell(nameCell(str(r.get("counterparty_name")), LegalLedgerExportService.invoiceRegistration(r), font));
        t.addCell(orEmpty(r.get("counterparty_address"), font));
        t.addCell(cell(str(r.get("counterparty_occupation")), font, false));
        t.addCell(orDash(r.get("counterparty_age"), font));
        t.addCell(orEmpty(com.scrapmetalrecycling.util.LedgerPhoneText.of(r.get("counterparty_phone"), r.get("counterparty_company_phone")), font));
        t.addCell(cell(str(r.get("item_summary")), font, false));
        t.addCell(amountCell(r.get("total_amount"), font));
        t.addCell(cell(paymentLabel(str(r.get("payment_method")), str(r.get("transfer_account"))), font, false));
        t.addCell(orEmpty(r.get("id_doc_type"), font));
        t.addCell(orDash(date(r.get("id_doc_presented_on"), MD), font));
        t.addCell(expiryCell(str(r.get("id_doc_expiry_state")), font));
        t.addCell(verdictCell(theftLaw(r), font));
        // 裁定 92: 判定の語は変えず、古物欄の理由の下へ「未確認・要補完」等を添える（幅は変えない・行の高さは品目が決める）
        t.addCell(withCheckMarker(verdictCell(antiqueLaw(r), font), LedgerCheckNote.marker(str(r.get("check_reason_text"))), font));
    }

    /** 期限の状態を人の言葉で。<b>読めていないのを「切れている」と書かない</b>（裁定 21） */
    private Cell expiryCell(String state, PdfFont font) {
        return cell(expiryLabel(state), font, alarming(expiryLabel(state)));
    }

    /**
     * 支払方法を人の言葉で。<b>紙に生の {@code CASH} を刷らない</b>。
     *
     * <p>🔴 これは正本に出る列。2026-09-19 の本番実測で、1,046 件が「CASH」、1 件が
     * 「TRANSFER」と<b>英語の符号のまま刷られていた</b>。画面側は既に
     * {@code slip.payment.*} で日本語にしている（現金 / 月結 / 振込）—— 紙だけが
     * 取り残されていた。</p>
     *
     * <p>⚠️ 知らない値は<b>そのまま出す</b>。勝手に「現金」へ寄せると、
     * 後から増えた支払方法が全部現金に化ける（既定値に寄せる誤り）。</p>
     */
    static String paymentLabel(String method) {
        if (method == null || method.isBlank()) return "";
        return switch (method) {
            case "CASH" -> "現金";
            case "MONTHLY" -> "月結";
            case "TRANSFER" -> "振込";
            // 後日払い（2026-09-27）: 伝票を持って来た日に現金で払う。金属盗対策法の取引記録は支払方法を書くので、
            // 生の PAY_LATER を刷らない（A 査読 #394）。「現金」だけにすると取引の日に払ったように読める
            case "PAY_LATER" -> "後日払い（現金）";
            default -> method;
        };
    }

    /**
     * 支払方法＋振込先（V127・施行規則 10 条: 振込なら金融機関名・口座番号・名義）。明細の行（紙・CSV・Excel・
     * 本人確認書）はこちらを使う。支払方法別の集計だけは {@link #paymentLabel(String)}。
     *
     * <ul>
     *   <li>振込で払った → 「振込（架空銀行 厚木支店 普通 1234567 ゾクキ タロウ）」（口座番号は全桁・大王 2026-09-27）</li>
     *   <li>振込の伝票でまだ払っていない → 「振込（未払・支払時に追記）」—— 開単・本人確認書の時点では未払が普通。
     *       払った時に台帳へ書き足され、紙も次に刷るときは振込先が出る</li>
     *   <li>月結の客を振込で払った → 「月結・振込（…）」</li>
     * </ul>
     */
    static String paymentLabel(String method, String transferAccount) {
        String base = paymentLabel(method);
        String account = transferAccount == null || transferAccount.isBlank() ? null : transferAccount.strip();
        if ("TRANSFER".equals(method)) {
            return account != null ? base + "（" + account + "）" : base + "（未払・支払時に追記）";
        }
        if (account != null) {
            return (base.isEmpty() ? "" : base + "・") + "振込（" + account + "）";
        }
        return base;
    }

    /**
     * 期限の状態を人の言葉で。<b>紙と Excel と CSV で同じ語を使う</b> ——
     * 生の {@code NONE} / {@code EXPIRED} を控えに出すと、紙と突き合わせた人が
     * 別の帳簿だと思う。
     */
    static String expiryLabel(String state) {
        return switch (state == null ? "NONE" : state) {
            case "VALID" -> "有効";
            case "EXPIRED" -> "期限切れ";
            case "UNKNOWN" -> "読取不能";
            default -> "—";
        };
    }

    /** 赤くして目を引かせる語かどうか。判断を 2 か所に書かない */
    static boolean alarming(String label) {
        return switch (label) {
            case "期限切れ", "読取不能", "記録なし", "未了", "既往写し" -> true;
            default -> false;
        };
    }


    /**
     * 古物営業法 施行規則 15 条 1 項の「確認の方法」。
     *
     * <p>🔴 <b>第④種は不備ではない</b>。証件を出せない客でも、住所・氏名・職業・年齢の
     * 申出を受けて面前で署名させれば法は満たされる。ここを「未確認」と書くと、
     * 合規に済んだ取引を<b>自分から不備として届け出る</b>ことになる。</p>
     *
     * <p>⚠️ 「申告署名」は<b>中点を挟まない 4 文字</b>にしてある（実測 2026-09-18）。
     * 「申告・署名」は紙のこの列で 2 行に折れ、『申告・署／名』と刷られた。全文は脚注の
     * {@code checkLegend()}。⚠️ 「記録なし」に「（Excel経由）」を足さない —— 12 字は
     * この列に入らず、隣の欄へ食い込む。経路は<b>すぐ左に「経路」列として在る</b>。</p>
     */
    static String antiqueMethodLabel(String m) {
        if ("PC_VISIT_VERIFIED".equals(m)) return "PC当日確認";
        if ("ID_PRESENTED".equals(m)) return "証明書提示";
        if ("DECLARATION_AND_SIGNATURE".equals(m)) return "申告署名";
        if ("REUSED_FRONT_SIGNATURE_ONLY".equals(m)) return "旧写署名";
        if ("SIGNATURE_ONLY".equals(m)) return "署名のみ";
        return "記録なし";
    }

    /**
     * 確認の方法に、台帳の「確認の理由（文）」の印を足す: 目視照合（大王 2026-10-10 v3）と、裁定 92 の
     * 「未確認・要補完」「客の確認ではない」。控え（CSV・Excel）用。紙の狭い列は {@code withCheckMarker} が別に添える。
     */
    static String antiqueMethodLabel(String m, String reasonText) {
        String label = antiqueMethodLabel(m);
        if (LedgerCheckNote.visualMatch(reasonText)) label += "・目視照合";
        String marker = LedgerCheckNote.marker(reasonText);
        return marker == null ? label : label + "・" + marker;
    }


    /**
     * 判定に要る台帳外の 2 つ。受付で面前署名を受けたか（古物 ④）は台帳の行に無いので受付から引く。
     * 読み手（PDF・Excel・CSV）は全部この断片を SELECT に足す。
     */
    public static final String JUDGMENT_COLUMNS =
            "counterparty_kind, (SELECT bool_or(cs.signed_at IS NOT NULL) FROM counter_session_slips css"
                    + "   JOIN counter_sessions cs ON cs.id = css.session_id"
                    + "  WHERE css.slip_id = slip_legal_ledger.slip_id AND cs.status = 'COMPLETED') AS counter_signed, "
                    // 長期snapshotを正本にし、旧署名だけでquickを④へ昇格しない。短期行はsnapshot欠落時の閉じる側だけ。
                    + "(EXISTS (SELECT 1 FROM slip_visit_verifications sv WHERE sv.slip_id=slip_legal_ledger.slip_id "
                    + "AND sv.snapshot_json->>'receptionMode'='CORPORATE_QUICK') OR EXISTS (SELECT 1 FROM counter_session_slips css "
                    + "JOIN counter_sessions cs ON cs.id=css.session_id WHERE css.slip_id=slip_legal_ledger.slip_id "
                    + "AND cs.reception_mode='CORPORATE_QUICK')) AS counter_quick, "
                    + "EXISTS (SELECT 1 FROM slip_visit_verifications sv JOIN counter_visit_verifications cv ON cv.id=sv.verification_id "
                    + "AND cv.claimed_session_id=sv.session_id WHERE sv.slip_id=slip_legal_ledger.slip_id "
                    + "AND sv.snapshot_json->>'receptionMode'='CORPORATE_QUICK' "
                    + "AND sv.snapshot_json#>>'{facts,company,outcome}'='CONFIRMED' "
                    + "AND sv.snapshot_json#>>'{facts,recipient,outcome}'='CONFIRMED' "
                    + "AND sv.snapshot_json#>>'{facts,company,evidence,copyComplete}'='true' "
                    + "AND sv.snapshot_json#>>'{facts,recipient,evidence,copyComplete}'='true') AS quick_verified, "
                    // 拆単（V138）: 古物の 1 万円判断に使う金額（束の未作廃合計／鍵なしは本張）。「金額」列は total_amount のまま
                    + SlipLegalLedgerService.JUDGMENT_AMOUNT_SQL + " AS judgment_amount";

    /** 🔴 {@link #antiqueLaw} と同じく、販売の行は「売却」だけ。読み手の SELECT には {@link LedgerRowState#COLUMNS} が要る */
    static LedgerLawJudgment.Verdict theftLaw(Map<String, Object> r) {
        if ("SALE".equals(str(r.get("slip_type")))) return LedgerLawJudgment.saleRow();
        if(Boolean.TRUE.equals(r.get("counter_quick")) && !Boolean.TRUE.equals(r.get("quick_verified")))
            return LedgerLawJudgment.theftLaw(Boolean.TRUE.equals(r.get("copper_line")),null,"NONE",false);
        return LedgerLawJudgment.theftLaw(Boolean.TRUE.equals(r.get("copper_line")),
                str(r.get("theft_law_check")), str(r.get("id_doc_expiry_state")), "EXCEL".equals(str(r.get("origin"))));
    }

    /**
     * 🔴 読み手の SELECT には {@link LedgerRowState#COLUMNS} が要る（slip_type が無いと販売を買取として判定する）。
     * 伝票が物理削除された行は種別が分からないので、従来どおり買取として判定する。
     */
    public static LedgerLawJudgment.Verdict antiqueLaw(Map<String, Object> r) {
        if ("SALE".equals(str(r.get("slip_type")))) return LedgerLawJudgment.saleRow();
        Object age = r.get("counterparty_age");
        // 🔴 1 万円の判断額は judgment_amount（拆単の束合計）。無ければ（旧い取り方の行）本張の金額＝従来どおり
        Object amount = r.get("judgment_amount") != null ? r.get("judgment_amount") : r.get("total_amount");
        if(Boolean.TRUE.equals(r.get("counter_quick")))
            return LedgerLawJudgment.antiqueLaw(amount==null?0L:((Number)amount).longValue(),str(r.get("item_summary")),
                    Boolean.TRUE.equals(r.get("quick_verified"))?"PC_VISIT_VERIFIED":null,"NONE",false,true,null,null,false);
        return LedgerLawJudgment.antiqueLaw(amount == null ? 0L : ((Number) amount).longValue(),
                str(r.get("item_summary")), str(r.get("antique_check_method")), str(r.get("id_doc_expiry_state")),
                Boolean.TRUE.equals(r.get("counter_signed")), "CORPORATE".equals(str(r.get("counterparty_kind"))),
                str(r.get("counterparty_occupation")), age == null ? null : ((Number) age).intValue(),
                "EXCEL".equals(str(r.get("origin"))));
    }

    /** 判定を上に、理由を下に小さく。要対応は赤 */
    private Cell verdictCell(LedgerLawJudgment.Verdict v, PdfFont font) {
        Cell c = cell(v.label(), font, v.alarming());
        ((Paragraph) c.getChildren().get(0)).setFontSize(FS_VERDICT);
        c.add(new Paragraph(v.reason()).setFont(font).setFontSize(FS_REASON).setMultipliedLeading(1.0f)
                .setMargin(0).setFontColor(v.alarming() ? ALARM : REASON_GRAY));
        return c;
    }

    private Cell withCheckMarker(Cell c, String marker, PdfFont font) {
        if (marker != null) {
            c.add(new Paragraph(marker).setFont(font).setFontSize(FS_MARKER).setMultipliedLeading(1.0f)
                    .setMargin(0).setFontColor(ALARM));
        }
        return c;
    }

    /** 氏名の下に登録番号を小さく（大王 2026-09-27 10:4x）。無ければ氏名だけ */
    /** 経路の下に伝票の今の状態を赤の小字で添える（大王 11-05 問答卡）。普通の買取は何も足さない */
    private Cell originCell(Map<String, Object> r, PdfFont font) {
        Cell c = cell("EXCEL".equals(str(r.get("origin"))) ? "Excel経由" : "Web", font, false);
        String state = LedgerRowState.of(r);
        if (state != null) {
            c.add(new Paragraph(paperState(state)).setFont(font).setFontSize(FS_MARKER)
                    .setFontColor(ALARM).setMultipliedLeading(1.0f).setMargin(0));
        }
        return c;
    }

    /** 経路の欄は狭いので、長い印は「・」の後で折る（語の途中で割らない。{@code stateMarkersFitInTheOriginColumn} が測る） */
    static String paperState(String state) {
        return state.replace("・Excel", "・\nExcel").replace("・Web", "・\nWeb");
    }

    private Cell nameCell(String name, String registration, PdfFont font) {
        Cell c = cell(name, font, false);
        if (notBlank(registration)) {
            c.add(new Paragraph(registration).setFont(font).setFontSize(FS_REASON).setMultipliedLeading(1.0f).setMargin(0));
        }
        return c;
    }

    /** 空欄は空白にせず「未取得」と書く。埋まっているように見せない */
    private Cell orEmpty(Object v, PdfFont font) {
        String s = str(v);
        return notBlank(s) ? cell(s, font, false) : cell("未取得", font, true);
    }

    private Cell orDash(Object v, PdfFont font) {
        String s = str(v);
        return notBlank(s) ? cell(s, font, false) : cell("—", font, false);
    }

    private Cell amountCell(Object v, PdfFont font) {
        long a = v == null ? 0L : ((Number) v).longValue();
        return cell(String.format("%,d", a), font, false).setTextAlignment(TextAlignment.RIGHT);
    }

    /**
     * @param attention 朱で出す。地色は使わない（裁定 64-0）——強調は文字自体で行う
     */
    private Cell cell(String text, PdfFont font, boolean attention) {
        Paragraph p = new Paragraph(text == null ? "" : text).setFont(font).setFontSize(FS_BODY);
        if (attention) {
            p.setFontColor(ALARM);
        }
        return new Cell().add(p)
                .setBorder(Border.NO_BORDER)
                .setBorderBottom(new SolidBorder(new com.itextpdf.kernel.colors.DeviceRgb(0xC9, 0xC8, 0xC1), 0.4f))
                .setPaddingTop(1).setPaddingBottom(1)
                .setPaddingLeft(CELL_PADDING_X).setPaddingRight(CELL_PADDING_X)
                // 🔴 1 件を紙の境目で真っ二つにしない（大王の裁定 2026-09-18）。
                //    切れると続きの頁の先頭に「日付も伝票番号も氏名も無い品目の切れ端」が残り、
                //    警察へ出す紙でどの取引の物か言えなくなる。入りきらない行は丸ごと次の紙へ送る。
                //    列幅から 1 行は最大でも 240pt 程度なので、紙 1 枚（543pt）に必ず収まる。
                .setKeepTogether(true);
    }

    // ───────────────────────── 小道具 ─────────────────────────

    /**
     * 抽出条件の WHERE。<b>この 1 本だけが条件の口径</b>。
     * 紙（PDF）も Excel も CSV も件数の数え上げも、必ずここを通す ——
     * 条件が 2 つ生えると「画面の件数と紙の中身が違う」が起きる。
     */
    static String where(Criteria c, List<Object> args) {
        // 🔴 テストの伝票は台帳の頁・印刷・書き出しの全部から外す（大王 2026-09-27 朝）。この where を通る読み口は全部これを持つ
        StringBuilder sb = new StringBuilder(" WHERE " + com.scrapmetalrecycling.util.SlipTestScope.LEDGER_NOT_TEST);
        if (c.from() != null)      { sb.append(" AND transacted_on >= ?");  args.add(c.from()); }
        if (c.to() != null)        { sb.append(" AND transacted_on <= ?");  args.add(c.to()); }
        if (c.slipNo() != null)    { sb.append(" AND slip_no = ?");         args.add(c.slipNo()); }
        if (notBlank(c.name()))    { sb.append(" AND counterparty_name LIKE ?"); args.add("%" + c.name().trim() + "%"); }
        if (notBlank(c.plateNo())) { sb.append(" AND plate_no = ?");        args.add(c.plateNo().trim()); }
        if (c.amountMin() != null) { sb.append(" AND total_amount >= ?");   args.add(c.amountMin()); }
        if (c.amountMax() != null) { sb.append(" AND total_amount <= ?");   args.add(c.amountMax()); }
        if (c.needsCompletion())   { sb.append(" AND ").append(LedgerCheckNote.NEEDS_COMPLETION_SQL); }
        return sb.toString();
    }

    private PdfFont japaneseFont() throws Exception {
        try (var in = getClass().getResourceAsStream("/fonts/NotoSansCJKjp-Regular.otf")) {
            if (in == null) throw new IllegalStateException("同梱フォントが見つからない");
            return PdfFontFactory.createFont(in.readAllBytes(), PdfEncodings.IDENTITY_H);
        }
    }

    private static String sha256(byte[] b) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(b));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private static String date(Object o, DateTimeFormatter f) {
        if (o instanceof java.sql.Date d) return d.toLocalDate().format(f);
        if (o instanceof LocalDate d) return d.format(f);
        return null;
    }

    private static String time(Object o) {
        if (o instanceof Timestamp ts) return ts.toLocalDateTime().toLocalTime().toString().substring(0, 5);
        return "—";
    }

    private static String str(Object o) { return o == null ? null : String.valueOf(o); }

    private static boolean notBlank(String s) { return s != null && !s.isBlank(); }
}
