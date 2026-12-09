package com.scrapmetalrecycling.integration;

import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.service.LegalLedgerPdfService;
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

import javax.sql.DataSource;
import java.io.ByteArrayInputStream;
import java.text.Normalizer;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 文字台帳の紙（便4・稿 1）。<b>PDF の中の文字を実際に抜き出して読む</b>。
 *
 * <p>「バイト列が出来た」だけでは何も証明しない。刷った紙に何が載っているかは
 * <b>載っている文字を数えないと分からない</b> —— 特に「証件セットが載っていない」は、
 * 見ないまま緑にしてしまうと一番高くつく嘘になる。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("文字台帳の紙: 刷った中身を読んで確かめる")
class LegalLedgerPdfIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("ledger_pdf_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private LegalLedgerPdfService service;

    /** 折り返しを起こす長さの相手方氏名。抽出条件の絞り込みにも同じ文字列を使う */
    private static final String LONG_NAME =
            "架空 太郎（有限会社カクウ金属リサイクルセンター横浜金沢事業所）";

    /** 幅 14.5% の列で 5 行分に折り返す品目。1 件が 2 枚にまたがったかの目印に使う */
    private static final String LONG_ITEM =
            "ピカ線 20.5kg／並銅 132.4kg／真鍮削粉 8.0kg／アルミサッシ 45.2kg／"
                    + "鉄スクラップ（ギロチン） 1,204.0kg／砲金 3.3kg／ステンレス 18.7kg";

    private static final String LONG_ADDRESS =
            "神奈川県横浜市金沢区福浦二丁目十五番地の七　"
                    + "メゾン・ド・ヨコハマ・ベイサイドレジデンス東棟 1203 号室";

    /** 証件セットにしか無い値。紙へ 1 文字でも出たら落ちる */
    private static final String ID_ONLY_NAME = "証明書ノミ氏名ZZQ";
    private static final String ID_ONLY_ADDRESS = "証明書ノミ住所ZZQ";

    @BeforeAll
    static void migrate() {
        DataSource src = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(src).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(src);
    }

    @BeforeEach
    void setup() {
        // 頁脚の会社の行は company_settings だけから読む（V237〔仮番〕）。本番の既存行は V237 が
        // 今までコードに書いてあった文字列をこの列へ入れた —— それと同じ行を置いて「紙は不変」を見る
        String footer = "仁和商事株式会社　古物商 第4527400019742号／特定金属くず買受業 神奈川県公安委員会 第45260017号";
        if (jdbc.update("UPDATE company_settings SET legal_ledger_footer = ?", footer) == 0) {
            jdbc.update("INSERT INTO company_settings (company_name, legal_ledger_footer) VALUES ('仁和商事株式会社', ?)", footer);
        }
        jdbc.update("DELETE FROM ledger_print_archives");
        jdbc.update("DELETE FROM slip_legal_ledger_changes");
        jdbc.update("DELETE FROM slip_legal_ledger");
        service = new LegalLedgerPdfService(jdbc);
    }

    /** 台帳へ 1 行。紙の中身だけを見たいので伝票は作らない */
    private void row(int slipNo, LocalDate on, String name, String address, String occupation,
                     long amount, boolean copper, String expiry, String origin) {
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO slip_legal_ledger (slip_no, origin, transacted_on, transacted_at,"
                        + " total_amount, payment_method, item_summary, counterparty_name,"
                        + " counterparty_address, counterparty_occupation, counterparty_phone,"
                        + " plate_no, id_doc_type, id_doc_presented_on, id_doc_expiry_state,"
                        + " copper_line, created_at, updated_at)"
                        + " VALUES (?,?,?,?,?,'現金','ピカ線 20.5kg',?,?,?,?,'8888',?,?,?,?,?,?)",
                slipNo, origin, on, LocalDateTime.of(on, java.time.LocalTime.of(14, 30)),
                amount, name, address, occupation, "090-0000-0001",
                "VALID".equals(expiry) ? "運転免許証" : null,
                "VALID".equals(expiry) ? on : null,
                expiry, copper, now, now);
    }

    /**
     * 刷った PDF から全頁の文字を抜き出して 1 本にする。
     *
     * <p>🔴 <b>必ず NFKC 正規化してから比べる。</b> Noto CJK の ToUnicode は
     * 「母・頁・山・田」等を<b>康熙部首の碼位</b>で返す（実測: 母 → ⺟ U+2F9F、山 → ⼭ U+2F2D）。
     * 紙に刷られた字形は正しいが、抽出した符号位置が別物になる。
     * この repo の既存の作法（{@code PdfLayoutProbe} の注記）に合わせる ——
     * 正規化せずに比べると、正しい PDF を「文字が違う」と誤判定する。</p>
     */
    private String textOf(byte[] pdf) {
        StringBuilder sb = new StringBuilder();
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            for (int i = 1; i <= doc.getNumberOfPages(); i++) {
                sb.append(PdfTextExtractor.getTextFromPage(doc.getPage(i))).append('\n');
            }
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
        // 狭い列（確認結果は幅 5%）は自動で折り返すので、抽出文字の途中に改行が入る。
        // 「紙に何が書いてあるか」を見たいだけなので、比べる前に空白を落とす。
        return squeeze(Normalizer.normalize(sb.toString(), Normalizer.Form.NFKC));
    }

    /**
     * 頁ごとに分けて文字を抜く。<b>「どの紙にも載っているか」は 1 本に繋いだ文字列では見えない</b> ——
     * 繋いでしまうと 1 頁目にだけ載っている頭書きが全頁分の代わりに当たってしまう。
     */
    private List<String> pageTexts(byte[] pdf) {
        List<String> pages = new ArrayList<>();
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            for (int i = 1; i <= doc.getNumberOfPages(); i++) {
                pages.add(squeeze(Normalizer.normalize(
                        PdfTextExtractor.getTextFromPage(doc.getPage(i)), Normalizer.Form.NFKC)));
            }
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
        return pages;
    }

    /** 紙に実際に出来た頁数。申告値ではなく物を数える */
    private int physicalPages(byte[] pdf) {
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            return doc.getNumberOfPages();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /** 折り返し由来の改行・空白を落とす。両側に同じ処理を掛ける */
    private static String squeeze(String s) {
        return foldPdfQuirks(s).replaceAll("\\s+", "");
    }

    /**
     * 抜き出した文字に混ざる<b>別物の碼位</b>を揃える。クラス冒頭の康熙部首と同じ族の話で、
     * NFKC では吸収されない対応が 2 つある（実測）:
     * <ul>
     *   <li>{@code ・}(U+30FB) → {@code ‧}(U+2027 HYPHENATION POINT)</li>
     *   <li>{@code ／}(U+FF0F) → {@code ∕}(U+2215 DIVISION SLASH)</li>
     * </ul>
     * 紙に刷られている字形は正しい。揃えずに比べると、正しい PDF を「表題が無い」と誤判定する。
     */
    private static String foldPdfQuirks(String s) {
        return s.replace('\u2027', '\u30FB').replace('\u2215', '/');
    }

    /** 探す側も同じ正規化と空白落としを通す（片側だけ掛けると永久に一致しない） */
    private static String nfkc(String s) {
        return squeeze(Normalizer.normalize(s, Normalizer.Form.NFKC));
    }

    /**
     * その文字列が載っている頁の番号（1 始まり）。載っていなければ 0、複数頁にあれば -1。
     *
     * <p>⚠️ <b>「文字列が丸ごと連続して現れるか」では 1 件の分断を見られない。</b>
     * PDF から抜いた文字は<b>行単位で列をまたいで交互に並ぶ</b>ので、品目の本文は
     * 価額や支払の文字に切り刻まれており、元の並びでは一度も現れない（実測で 0 件だった）。
     * だから品目の<b>先頭と末尾に行ごとの目印</b>を埋め、その 2 つが同じ紙に載るかを見る。</p>
     */
    private static int pageOf(List<String> pages, String needle) {
        int found = 0;
        for (int i = 0; i < pages.size(); i++) {
            if (pages.get(i).contains(needle)) {
                if (found != 0) return -1;
                found = i + 1;
            }
        }
        return found;
    }

    private LegalLedgerPdfService.Criteria all() {
        return new LegalLedgerPdfService.Criteria(null, null, null, null, null, null, null);
    }

    /** 確認の 2 欄を明示して 1 行置く（既定の row() は両方 NULL のまま） */
    private void checkRow(int slipNo, boolean copper, String antique, String theft) {
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO slip_legal_ledger (slip_no, origin, transacted_on, transacted_at,"
                        + " total_amount, item_summary, counterparty_name, copper_line,"
                        + " antique_check_method, theft_law_check, created_at, updated_at)"
                        + " VALUES (?,'WEB',?,?,1000,'ピカ線 20.5kg','確認太郎',?,?,?,?,?)",
                slipNo, LocalDate.of(2026, 9, 18),
                LocalDateTime.of(2026, 9, 18, 14, 30), copper, antique, theft, now, now);
    }

    /** 刷った PDF を開き直して<b>実際の</b>頁数を数える */
    private int pageCountOf(byte[] pdf) {
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(pdf)))) {
            return doc.getNumberOfPages();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /** 本番の上限に近い品目（この列は VARCHAR 300。行の高さを決めているのはここ） */
    private static final String LONG_ITEMS =
            "雑品（家電混じり） 98.4kg・ピカ線 20.5kg・鉄くず 1,240.0kg・銅パイプ 33.2kg・"
          + "真鍮削り粉 12.8kg・ステンレス304 76.1kg・アルミサッシ 45.9kg・砲金バルブ 8.4kg・"
          + "被覆線(上) 54.3kg・モーター 210.0kg・基板A 3.2kg・超硬チップ 1.1kg・"
          + "バッテリー 88.0kg・タイヤ 12本・ダスト控除 −5%";

    /**
     * 🔴 <b>紙の枚数を断言に入れる</b>（実測 2026-09-18）。
     *
     * <p>確認欄を 2 つに割ったとき、幅を<b>品目</b>から取る書き方をすると
     * 25 件が 8 頁 →<b>11 頁</b>（+37%）に膨らむ。行の高さを決めているのが品目だから。
     * ところが当時この表の検査に頁数の断言が 1 つも無く、
     * <b>全部緑のまま紙だけが 4 割増える</b>ところだった。</p>
     *
     * <p><b>9 は実測値</b>。内訳を切り分けてある:</p>
     * <ul>
     *   <li>V105 前の版面（確認 1 欄・頁頭頁脚は 1 枚目だけ）… <b>8 頁</b></li>
     *   <li>＋ 頁頭と頁脚を<b>物理的な紙 1 枚ごとに</b>刷るようにした分（別窓の修正）… <b>9 頁</b></li>
     *   <li>＋ 確認 2 欄と、その略語を定義する脚注 1 段落… <b>9 頁のまま</b>（増えない）</li>
     * </ul>
     *
     * <p>つまり +1 頁は<b>身元不明の紙を無くした代償</b>であって、確認欄のぶんではない
     * （略語の段落を外して測っても 9 頁だった）。</p>
     *
     * <p>⚠️ <b>この +1 は固定費ではなく、データ次第で 0 にも +1 にもなる。</b>
     * 毎頁の頁頭頁脚が食うのは上下あわせて約 51pt で、最後の紙に何行残っていたか次第。
     * 実測: 品目 75 字の並びでは 5 頁 → 5 頁で<b>増えなかった</b>（別窓の計測）。
     * ここが 300 字ちょうどを 25 件<b>並べただけの極端な標本</b>なのは意図的で、
     * 本番の混在した長さでは多くが増えない側に落ちる ——
     * 見ているのは「最悪でもここから増えないこと」。</p>
     *
     * <p>版面を触ったらこの数を測り直すこと —— 増えたなら、どの列から取ったかを疑う。</p>
     */
    @Test void emptyOccupationIsBlankAndARealValueStillPrints() {
        row(90003,LocalDate.of(2026,9,3),"合成客","住所","架空職業",18600,false,"NONE","EXCEL");
        String known=textOf(service.print(all(),"合成印刷者").pdf());
        jdbc.update("UPDATE slip_legal_ledger SET counterparty_occupation=NULL");
        String blank=textOf(service.print(all(),"合成印刷者").pdf());
        assertThat(known).contains(nfkc("架空職業"));assertThat(blank).doesNotContain(nfkc("架空職業"));
        assertThat(blank.split(nfkc("未取得"),-1)).hasSameSizeAs(known.split(nfkc("未取得"),-1));
    }

    @Test
    @DisplayName("🔴 確認欄を足しても紙は増えない（品目の幅を削ると 9 頁 → 12 頁になる）")
    void addingTheCheckColumnsDoesNotCostPaper() {
        for (int i = 0; i < 25; i++) {
            jdbc.update("INSERT INTO slip_legal_ledger (slip_no, origin, transacted_on, transacted_at,"
                            + " total_amount, item_summary, counterparty_name, counterparty_address,"
                            + " counterparty_occupation, counterparty_age, counterparty_phone,"
                            + " copper_line, antique_check_method, theft_law_check, created_at, updated_at)"
                            + " VALUES (?,'WEB',?,?,147515,?,'佐藤 花子',?, '会社員',48,'090-1234-5678',"
                            + " TRUE,'DECLARATION_AND_SIGNATURE','PRIOR_COPY_NO_PRESENTATION_TODAY',?,?)",
                    90100 + i, LocalDate.of(2026, 9, 18), LocalDateTime.of(2026, 9, 18, 14, 30),
                    LONG_ITEMS, "神奈川県川崎市川崎区東田町8番地の12 グランドメゾン1203",
                    LocalDateTime.now(), LocalDateTime.now());
        }
        assertThat(pageCountOf(service.print(all(), "検査").pdf()))
                .as("25 件・品目 300 字。確認欄と脚注を足しても、頁頭頁脚を毎頁刷る版面の 9 頁から増えないこと")
                .isLessThanOrEqualTo(9);
    }

    @Test
    @DisplayName("🔴 第④種（申告および署名）を「未確認」と刷らない —— 合規な取引を不備として届け出ない")
    void theFourthMethodIsNotPrintedAsUnverified() {
        checkRow(701, false, "DECLARATION_AND_SIGNATURE", null);
        String text = textOf(service.print(all(), "検査").pdf());
        /*
         * ⚠️ <b>中点を挟んで比べない</b>。Noto CJK の ToUnicode は「・」を U+2027（‧）で返し、
         * NFKC はそれを U+30FB へ寄せてくれない —— 紙の字形は正しいのに永久に一致しない。
         * 康熙部首の件（このクラスの {@code textOf} の注記）と同じ性質。
         */
        assertThat(text).contains(nfkc("申告")).contains(nfkc("署名"));
        // 「未確認」という語がこの紙から消えたことまで見る（列を足しただけで古い語が残る形を防ぐ）
        assertThat(text).doesNotContain(nfkc("未確認"));
    }

    @Test
    @DisplayName("証明書の提示を受けた行は、古物営業法の欄に「確認済」と理由「証明書提示」")
    void presentedIdIsPrintedAsSuch() {
        checkRow(702, false, "ID_PRESENTED", null);
        jdbc.update("UPDATE slip_legal_ledger SET id_doc_expiry_state = 'VALID' WHERE slip_no = 702");
        // ⚠️ 「対象・確認済」の中点は抽出で U+2027 になるので、中点の後ろだけで比べる
        assertThat(rowArea(service.print(all(), "検査").pdf())).contains(nfkc("確認済")).contains(nfkc("証明書提示"));
    }

    @Test
    @DisplayName("🔴 銅を含まない取引の金属盗対策法の欄は「対象外」—— 対象外を要対応と刷らない")
    void nonCopperIsOutOfScopeNotIncomplete() {
        checkRow(703, false, "ID_PRESENTED", null);
        jdbc.update("UPDATE slip_legal_ledger SET id_doc_expiry_state = 'VALID' WHERE slip_no = 703");
        String rows = rowArea(service.print(all(), "検査").pdf());
        assertThat(rows).contains(nfkc("対象外")).contains(nfkc("銅類なし"));
        assertThat(rows).doesNotContain(nfkc("要対応"));
    }

    @Test
    @DisplayName("🔴 写しが在るだけの日を「提示」と刷らない。金属盗対策法は要対応・理由「本日の提示なし（既往写し）」")
    void priorCopyIsNeverPrintedAsPresented() {
        checkRow(704, true, "DECLARATION_AND_SIGNATURE", "PRIOR_COPY_NO_PRESENTATION_TODAY");
        String rows = rowArea(service.print(all(), "検査").pdf());
        assertThat(rows).contains(nfkc("要対応")).contains(nfkc("本日の提示なし")).contains(nfkc("既往写し"));
        assertThat(rows).doesNotContain(nfkc("証明書提示"));
    }

    @Test
    @DisplayName("銅なのに確認が済んでいない行は「要対応」と理由を刷る（隠さない）")
    void copperWithoutVerificationSaysNotCompleted() {
        checkRow(705, true, null, "NOT_COMPLETED");
        assertThat(rowArea(service.print(all(), "検査").pdf())).contains(nfkc("要対応")).contains(nfkc("証明書の提示なし"));
    }

    /**
     * 明細の行が載っている範囲だけ。脚注（語の定義）と社名の帯より前で切る。
     *
     * <p>脚注には「未了」「既往写し」等が<b>定義として必ず載る</b>ので、
     * 「この語が行に出ていないこと」を見たい検査は紙全体で数えてはいけない。</p>
     */
    private String rowArea(byte[] pdf) {
        String all = textOf(pdf);
        int cut = all.indexOf(nfkc("仁和商事株式会社"));
        return cut < 0 ? all : all.substring(0, cut);
    }

    /**
     * 🔴 <b>保管は書くだけの箱にしない</b>（裁定 18・便4）。
     *
     * <p>刷り直しでは代わりにならない —— 生成時刻が PDF に埋まるので指紋が必ず変わり、
     * 顧客名の訂正や作廃があれば中身まで変わる。「前に出したあの台帳」を求められたとき、
     * 出せるのは保管した<b>そのバイト列</b>だけ。</p>
     */
    @Test
    @DisplayName("🔴 保管した 1 枚を、そのバイト列のまま取り出せる（刷り直しは代わりにならない）")
    void anArchivedSheetComesBackByteForByte() {
        row(801, LocalDate.of(2026, 9, 18), "保管 太郎", "横浜市鶴見区1-2-3", "会社員",
                12345L, false, "VALID", "WEB");
        var printed = service.print(all(), "検査 太郎");
        long id = service.archive(printed, "検査 太郎");

        var back = service.archived(id);
        assertThat(back.pdf()).isEqualTo(printed.pdf());
        assertThat(back.sha256()).isEqualTo(printed.sha256());
        assertThat(back.rowCount()).isEqualTo(printed.rowCount());
        assertThat(back.pageCount()).isEqualTo(printed.pageCount());
        // 取り出した物からも同じ字が読める（bytes を取り違えていないことの陽性対照）
        assertThat(textOf(back.pdf())).contains(nfkc("保管 太郎"));
    }

    @Test
    @DisplayName("🔴 刷り直すと別の物になる —— だから保管した物でしか再現できない")
    void reprintingProducesADifferentFile() {
        row(802, LocalDate.of(2026, 9, 18), "再印 花子", "横浜市鶴見区1-2-3", "会社員",
                500L, false, "VALID", "WEB");
        var first = service.print(all(), "検査");
        var second = service.print(all(), "検査");
        assertThat(second.sha256()).isNotEqualTo(first.sha256());
    }

    @Test
    @DisplayName("無い id を取り出そうとしたら、空を返さずに見つからないと言う")
    void missingArchiveIsNotSilentlyEmpty() {
        assertThatThrownBy(() -> service.archived(999_999L))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    @DisplayName("刷った紙に、条件・母数・時刻・操作員が必ず載っている（裁定 18）")
    void headerCarriesTheCriteria() {
        row(90001, LocalDate.of(2026, 9, 1), "山田 一郎", "東京都大田区1-2-3", "建設業",
                47_000, true, "VALID", "WEB");

        var p = service.print(new LegalLedgerPdfService.Criteria(
                LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 30), null, null, null, null, null),
                "受付 花子");
        String text = textOf(p.pdf());

        assertThat(text).contains(nfkc("2026-09-01 〜 2026-09-30"));   // 抽出条件
        assertThat(text).contains(nfkc("母数 1 件"));                   // 何件から抜いたか
        assertThat(text).contains(nfkc("受付 花子"));                    // 誰が刷ったか
        assertThat(text).contains(nfkc("JST"));                         // いつ（時刻は動くので帯だけ見る）
        assertThat(text).contains(nfkc("頁 1/1"));
        // 陽性対照: 中身も確かに載っている
        assertThat(text).contains(nfkc("山田 一郎")).contains(nfkc("東京都大田区1-2-3")).contains(nfkc("47,000"));
    }

    @Test
    @DisplayName("証明書セットは紙に 1 文字も出ない（裁定 C-0 / G4b）")
    void idDocumentSetNeverReachesThePaper() {
        // 顧客と証件セットを作る。台帳の行は申告セットの値で作られる
        LocalDateTime now = LocalDateTime.now();
        long customerId = jdbc.queryForObject(
                "INSERT INTO customers (region, plate_no, name, address, created_at, updated_at)"
                        + " VALUES ('東京','8888','申告 太郎','東京都港区9-9-9',?,?) RETURNING id",
                Long.class, now, now);
        jdbc.update("INSERT INTO customer_id_documents (customer_id, side, doc_type, mime, byte_size,"
                        + " sha256, image_bytes, source, ocr_status, id_name, id_address, created_at)"
                        + " VALUES (?,'FRONT','運転免許証','image/jpeg',10,'x',decode('00','hex'),"
                        + " 'UPLOAD','DONE',?,?,?)",
                customerId, ID_ONLY_NAME, ID_ONLY_ADDRESS, now);

        row(90002, LocalDate.of(2026, 9, 2), "申告 太郎", "東京都港区9-9-9", "解体業",
                9_120, true, "VALID", "WEB");

        String text = textOf(service.print(all(), "受付 花子").pdf());

        // 陽性対照: 証件セットは確かに DB に在る（試験が空振りでない証明）
        assertThat(jdbc.queryForObject("SELECT id_name FROM customer_id_documents LIMIT 1",
                String.class)).isEqualTo(ID_ONLY_NAME);
        // 本体: 紙には出ない
        assertThat(text).doesNotContain(nfkc(ID_ONLY_NAME));
        assertThat(text).doesNotContain(nfkc(ID_ONLY_ADDRESS));
        // 申告セットのほうは出る（これが載らないと台帳の意味が無い）
        assertThat(text).contains(nfkc("申告 太郎")).contains(nfkc("東京都港区9-9-9"));
    }

    @Test
    @DisplayName("空欄は空白にせず「未取得」と印字する（埋まっているように見せない）")
    void emptyColumnsSaySo() {
        row(90003, LocalDate.of(2026, 9, 3), "佐藤 花子", null, null,
                18_600, false, "NONE", "EXCEL");

        String text = textOf(service.print(all(), "受付 花子").pdf());

        assertThat(text).contains(nfkc("未取得"));
        assertThat(text).contains(nfkc("Excel経由"));
        // V105 で「確認結果」1 欄を 2 欄に割ったとき、この語も「記録なし」へ変えた ——
        // 「未確認」は<b>確認しようとして出来なかった</b>と読めるが、Excel 経由は
        // そもそも記録が無いだけで、確認は店頭で済んでいるかもしれない。
        // 経路は独立した列に出るので、この欄に「（Excel経由）」を重ねて書かない
        assertThat(text).contains(nfkc("記録なし"));
        assertThat(text).contains(nfkc("Excel経由"));
    }

    @Test
    @DisplayName("読取不能を「期限切れ」と書かない（裁定 21）")
    void unreadableIsNotPrintedAsExpired() {
        row(90004, LocalDate.of(2026, 9, 4), "鈴木 次郎", "神奈川県4-5", "運送業",
                52_800, true, "UNKNOWN", "WEB");

        // ⚠️ 脚注は「期限切れは無効」を定義として載せるので、<b>行の部分だけ</b>を見る
        String text = rowArea(service.print(all(), "受付 花子").pdf());
        assertThat(text).contains(nfkc("読取不能"));
        assertThat(text).doesNotContain(nfkc("期限切れ"));
    }

    @Test
    @DisplayName("0 件でも紙は出る。「該当 0 件」と印字する（0 件を黙って隠さない）")
    void zeroRowsStillPrints() {
        var p = service.print(all(), "受付 花子");

        assertThat(p.rowCount()).isZero();
        assertThat(p.pageCount()).isEqualTo(1);
        String text = textOf(p.pdf());
        assertThat(text).contains(nfkc("該当 0 件"));
        assertThat(text).contains(nfkc("母数 0 件"));
    }

    @Test
    @DisplayName("PDF は刷るたび別物になる —— だからバイト列を凍結する（裁定 18 の理由そのもの）")
    void everyPrintIsADifferentFile() {
        row(90005, LocalDate.of(2026, 9, 5), "渡辺 四郎", "東京都品川区7-8", "農業",
                24_000, false, "VALID", "WEB");

        var a = service.print(all(), "受付 花子");
        var b = service.print(all(), "受付 花子");

        assertThat(a.sha256()).hasSize(64);
        // 🔴 中身が同じでも指紋は違う。PDF に生成時刻（/CreationDate）が埋まるため。
        //    つまり「あのとき出した台帳」は後から作り直せない —— 出したものそのものを
        //    残すしかない。これが裁定 18 が bytes + sha256 の凍結を求める理由。
        assertThat(a.sha256())
                .as("刷り直すと別の指紋になる（再現できないことの確認）")
                .isNotEqualTo(b.sha256());
    }

    @Test
    @DisplayName("刷った物は bytes と sha256 のまま保管される（裁定 18）")
    void archiveFreezesTheBytes() {
        row(90006, LocalDate.of(2026, 9, 6), "伊藤 五郎", "東京都江東区2-11", "学生",
                5_000, false, "VALID", "WEB");

        var p = service.print(all(), "受付 花子");
        long id = service.archive(p, "受付 花子");

        var saved = jdbc.queryForMap("SELECT * FROM ledger_print_archives WHERE id = ?", id);
        assertThat(saved.get("book_kind")).isEqualTo("TEXT_LEDGER");
        assertThat(saved.get("sha256")).isEqualTo(p.sha256());
        assertThat(((Number) saved.get("row_count")).intValue()).isEqualTo(1);
        assertThat((byte[]) saved.get("pdf_bytes")).isEqualTo(p.pdf());
        assertThat((String) saved.get("criteria_json")).contains(nfkc("すべて"));
    }

    /**
     * 🔴 旧版は「1 頁 38 行」を断言していたが、<b>38 行が 1 枚に収まったことは一度も無い</b>
     * （実測: この短い行でも 1 件が 45.98pt ＝ 4 行分の高さになり、1 枚に入るのは 12 件前後）。
     * 固定していたのは実装の定数であって紙の姿ではなかった —— だから
     * 「頁 1/1 と刷ってある紙が 5 枚出る」欠陥を 1 度も赤くしなかった。
     * 代わりに<b>頁ごとの件数の合計が母数に戻るか</b>を見る。
     */
    @Test
    @DisplayName("頁ごとの件数を足すと母数に戻る（行が頁をまたいでも二重に数えない）")
    void perPageCountsAddUpToTheTotal() {
        for (int i = 0; i < 39; i++) {
            row(91000 + i, LocalDate.of(2026, 9, 7), "架空 太郎", "東京都1-1", "会社員",
                    1_000, false, "VALID", "EXCEL");
        }
        var p = service.print(all(), "受付 花子");
        List<String> pages = pageTexts(p.pdf());

        assertThat(p.rowCount()).isEqualTo(39);
        // 陽性対照: 39 件は 1 枚には収まらない（収まっていたらこの試験は何も見ていない）
        assertThat(pages).as("39 件が 1 枚に収まっていない").hasSizeGreaterThan(1);
        assertThat(p.pageCount()).isEqualTo(pages.size());

        Pattern tally = Pattern.compile("この頁(\\d+)/39件");
        int sum = 0;
        for (int i = 0; i < pages.size(); i++) {
            Matcher m = tally.matcher(pages.get(i));
            assertThat(m.find()).as("頁 %d の脚注に件数が載っている", i + 1).isTrue();
            int onThisPage = Integer.parseInt(m.group(1));
            assertThat(onThisPage).as("頁 %d に 1 件も載っていない紙は出さない", i + 1).isPositive();
            sum += onThisPage;
        }
        assertThat(sum).as("頁ごとの件数の合計は母数と一致する").isEqualTo(39);
    }

    /**
     * 大王の裁定 2026-09-18。1 件が紙の境目で真っ二つになると、続きの頁の先頭に
     * <b>日付も伝票番号も氏名も無い文字の塊</b>が残る —— 警察へ出す正本でそれは
     * どの取引の物か言えない。頁頭を直した便で一緒に塞ぐ。
     */
    @Test
    @DisplayName("1 件が 2 枚にまたがらない（続きの頁に身元の無い断片を残さない）")
    void oneRecordNeverStraddlesTwoSheets() {
        for (int i = 0; i < 25; i++) longRowMarked(95000 + i, LocalDate.of(2026, 9, 11));

        var p = service.print(all(), "受付 花子");
        List<String> pages = pageTexts(p.pdf());

        // 陽性対照: 紙の境目が実在する（1 枚で終わるならこの試験は何も見ていない）
        assertThat(pages).as("25 件は 1 枚に収まらない").hasSizeGreaterThan(1);

        for (int i = 0; i < 25; i++) {
            int slipNo = 95000 + i;
            int head = pageOf(pages, nfkc("【先頭" + slipNo + "】"));
            int tail = pageOf(pages, nfkc("【末尾" + slipNo + "】"));
            assertThat(head).as("伝票 %d の先頭がちょうど 1 枚に載っている", slipNo).isPositive();
            assertThat(tail).as("伝票 %d の末尾がちょうど 1 枚に載っている", slipNo).isPositive();
            assertThat(tail).as("伝票 %d が 2 枚にまたがっている", slipNo).isEqualTo(head);
        }
    }

    @Test
    @DisplayName("抽出条件が長くて折り返しても、どの頁でも最後まで印字される")
    void longCriteriaStillPrintsInFull() {
        for (int i = 0; i < 25; i++) longRow(94000 + i, LocalDate.of(2026, 9, 10));

        // 条件は<b>実際に当たる</b>ものにする —— 0 件に落ちると 1 枚しか出ず、
        // 「2 枚目以降でも頁頭が最後まで残るか」を一度も見ないまま緑になる
        var p = service.print(new LegalLedgerPdfService.Criteria(
                LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 30), null, LONG_NAME,
                "8888", 1L, 9_999_999L), "受付 花子");
        List<String> pages = pageTexts(p.pdf());

        assertThat(p.rowCount()).as("抽出条件が空振りしていない").isEqualTo(25);
        assertThat(pages).as("2 枚目以降を見るために複数枚出ている").hasSizeGreaterThan(1);
        for (int i = 0; i < pages.size(); i++) {
            // 折り返した先（条件の最後の項）まで残っているか —— 途中で落ちれば条件を隠した紙になる
            assertThat(pages.get(i)).as("頁 %d に抽出条件の最後まで", i + 1)
                    .contains(nfkc("9999999 円以下"));
            assertThat(pages.get(i)).as("頁 %d に操作員", i + 1).contains(nfkc("受付 花子"));
            assertThat(pages.get(i)).as("頁 %d に頁番号", i + 1)
                    .contains(nfkc("頁 " + (i + 1) + "/" + pages.size()));
        }
    }

    /**
     * 1 行が 1 行分の高さで済まない行。住所（幅 15%）と品目（幅 14.5%）は実運用で折り返す ——
     * <b>行数で頁を割る計算はここで崩れる</b>。
     */
    private void longRow(int slipNo, LocalDate on) {
        longRow(slipNo, on, LONG_ITEM);
    }

    /** 品目の先頭と末尾に目印を埋めた版。1 件が紙をまたいだかを見るために使う */
    private void longRowMarked(int slipNo, LocalDate on) {
        longRow(slipNo, on, "【先頭" + slipNo + "】" + LONG_ITEM + "【末尾" + slipNo + "】");
    }

    private void longRow(int slipNo, LocalDate on, String itemSummary) {
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO slip_legal_ledger (slip_no, origin, transacted_on, transacted_at,"
                        + " total_amount, payment_method, item_summary, counterparty_name,"
                        + " counterparty_address, counterparty_occupation, counterparty_phone,"
                        + " plate_no, id_doc_type, id_doc_presented_on, id_doc_expiry_state,"
                        + " copper_line, created_at, updated_at)"
                        + " VALUES (?,'WEB',?,?,?,'現金',?,?,?,'金属くず回収業','090-1234-5678',"
                        + " '8888','運転免許証',?,'VALID',true,?,?)",
                slipNo, on, LocalDateTime.of(on, java.time.LocalTime.of(14, 30)), 1_234_567L,
                itemSummary, LONG_NAME, LONG_ADDRESS,
                on, now, now);
    }

    @Test
    @DisplayName("何頁に流れても、どの頁にも抽出条件・母数・時刻・操作員・頁番号・許可番号が載る（裁定 18）")
    void everyPhysicalPageCarriesTheHeaderAndFooter() {
        for (int i = 0; i < 25; i++) longRow(92000 + i, LocalDate.of(2026, 9, 8));

        var p = service.print(all(), "受付 花子");
        List<String> pages = pageTexts(p.pdf());

        // 陽性対照: 本当に 1 頁から溢れている（溢れていなければこの試験は何も見ていない）
        assertThat(pages).as("長い住所・品目を 25 行入れたら 1 頁には収まらない").hasSizeGreaterThan(1);

        for (int i = 0; i < pages.size(); i++) {
            String page = pages.get(i);
            // 表題は 2 つに分けて見る —— 全角空白のところで抽出器が段を分けることがあり、
            // 1 本の文字列で見ると「紙には在るのに無いと言う」誤判定になる（pdftotext で実際に起きた）
            assertThat(page).as("頁 %d に表題", i + 1)
                    .contains(nfkc("取引記録・本人確認記録・古物台帳"))
                    .contains(nfkc("合本"));
            assertThat(page).as("頁 %d に抽出条件", i + 1).contains(nfkc("抽出条件"));
            assertThat(page).as("頁 %d に母数", i + 1).contains(nfkc("母数 25 件"));
            assertThat(page).as("頁 %d に出力時刻", i + 1).contains(nfkc("JST"));
            assertThat(page).as("頁 %d に操作員", i + 1).contains(nfkc("受付 花子"));
            assertThat(page).as("頁 %d に頁番号", i + 1)
                    .contains(nfkc("頁 " + (i + 1) + "/" + pages.size()));
            assertThat(page).as("頁 %d に会社名と古物商許可番号", i + 1)
                    .contains(nfkc("仁和商事株式会社"))
                    .contains(nfkc("古物商 第4527400019742号"));
        }
    }

    @Test
    @DisplayName("頁番号の分母が実際の頁数と一致する（「頁 1/1」と刷って 3 枚出さない）")
    void declaredPageCountMatchesThePaper() {
        for (int i = 0; i < 25; i++) longRow(93000 + i, LocalDate.of(2026, 9, 9));

        var p = service.print(all(), "受付 花子");
        int real = physicalPages(p.pdf());

        assertThat(real).as("長い行 25 件は 1 枚に収まらない").isGreaterThan(1);
        assertThat(p.pageCount())
                .as("保管する頁数（ledger_print_archives.page_count）も実物と一致すること")
                .isEqualTo(real);
        assertThat(pageTexts(p.pdf()).get(0))
                .as("1 頁目の分母が実際の枚数を指す")
                .contains(nfkc("頁 1/" + real));
    }

    @Test
    @DisplayName("検索軸が効く（日付・伝票番号・氏名・車号・金額）")
    void criteriaFilter() {
        row(90010, LocalDate.of(2026, 8, 1), "古い 取引", "東京都1-1", "会社員", 1_000, false, "VALID", "WEB");
        row(90011, LocalDate.of(2026, 9, 1), "新しい 取引", "東京都2-2", "会社員", 50_000, false, "VALID", "WEB");

        assertThat(service.count(new LegalLedgerPdfService.Criteria(
                LocalDate.of(2026, 9, 1), null, null, null, null, null, null))).isEqualTo(1);
        assertThat(service.count(new LegalLedgerPdfService.Criteria(
                null, null, 90010, null, null, null, null))).isEqualTo(1);
        assertThat(service.count(new LegalLedgerPdfService.Criteria(
                null, null, null, "新しい", null, null, null))).isEqualTo(1);
        assertThat(service.count(new LegalLedgerPdfService.Criteria(
                null, null, null, null, "8888", null, null))).isEqualTo(2);
        assertThat(service.count(new LegalLedgerPdfService.Criteria(
                null, null, null, null, null, 10_000L, null))).isEqualTo(1);
        // 陰性対照: 当たらない条件は 0 件（全部通してしまう実装でないこと）
        assertThat(service.count(new LegalLedgerPdfService.Criteria(
                null, null, null, null, "0000", null, null))).isZero();
    }

    @Test
    @DisplayName("🔴 裁定 92: 紙に「未確認・要補完」が出て、要補完だけの絞り込みが紙と件数で合う")
    void forcedPrintMarkerPrintsAndFilters() {
        row(90020, LocalDate.of(2026, 10, 1), "強制 太郎", "東京都1-1", "会社員", 50_000, false, "VALID", "WEB");
        row(90021, LocalDate.of(2026, 10, 2), "代替 花子", "東京都2-2", "会社員", 50_000, false, "VALID", "WEB");
        row(90022, LocalDate.of(2026, 10, 3), "普通 次郎", "東京都3-3", "会社員", 50_000, false, "VALID", "WEB");
        jdbc.update("UPDATE slip_legal_ledger SET check_reason_text = ? WHERE slip_no = 90020",
                com.scrapmetalrecycling.service.CounterTransactionProfileService.FORCED_PRINT_LEDGER_NOTE);
        jdbc.update("UPDATE slip_legal_ledger SET check_reason_text = ? WHERE slip_no = 90021",
                com.scrapmetalrecycling.service.CounterTransactionProfileService.SAVE_FALLBACK_LEDGER_NOTE);

        String body = String.join("", pageTexts(service.print(all(), "受付 花子").pdf()));
        assertThat(body).contains(nfkc("未確認・要補完")).contains(nfkc("客の確認ではない"));
        // 陰性対照: 印の無い行だけの紙に語が出ない（頁脚の凡例へ足すと、合規な紙まで「未確認」と名乗る）
        assertThat(String.join("", pageTexts(service.print(new LegalLedgerPdfService.Criteria(
                null, null, 90022, null, null, null, null), "受付 花子").pdf())))
                .doesNotContain(nfkc("未確認")).doesNotContain(nfkc("客の確認ではない"));

        var only = new LegalLedgerPdfService.Criteria(null, null, null, null, null, null, null, true);
        assertThat(service.count(only)).as("要補完は強制印刷だけ（代替保存を混ぜない）").isEqualTo(1);
        assertThat(service.count(all())).as("陰性対照: 既定は全部").isEqualTo(3);
        var printed = service.print(only, "受付 花子");
        assertThat(printed.rowCount()).isEqualTo(1);
        assertThat(printed.criteria()).contains("要補完だけ");
        assertThat(service.needsCompletion()).extracting(LegalLedgerPdfService.NeedsCompletionRow::slipNo).containsExactly(90020);
    }

    @Test
    @DisplayName("大王 11-05: 台帳の行は全部残り、経路の下に伝票の今の状態が出る（凡例は全部の紙にある）")
    void slipStatePrintsUnderTheOrigin() {
        slipWithLedger(90031, "PURCHASE", "LEDGER_CONFIRMED", 50_000);
        slipWithLedger(90032, "PURCHASE", "SAVED", 50_000);
        slipWithLedger(90033, "SALE", "VOID", 50_000);
        row(90034, LocalDate.now(), "削除 三郎", "東京都1-1", "会社員", 50_000, false, "VALID", "WEB");

        var printed = service.print(all(), "受付 花子");
        assertThat(printed.rowCount()).as("どの状態も紙から消さない").isEqualTo(4);
        String body = String.join("", pageTexts(printed.pdf()));
        var normal = new LegalLedgerPdfService.Criteria(null, null, 90031, null, null, null, null);
        String normalBody = String.join("", pageTexts(service.print(normal, "受付 花子").pdf()));
        // 語は凡例にも在るので、印の有無は「凡例より 1 回多いか」で見る
        assertThat(occurrences(body, "未印刷")).as("保存だけの伝票").isEqualTo(occurrences(normalBody, "未印刷") + 1);
        assertThat(occurrences(body, "伝票削除済")).as("伝票が無い行").isEqualTo(occurrences(normalBody, "伝票削除済") + 1);
        assertThat(occurrences(body, "作廃")).as("売却の作廃").isEqualTo(occurrences(normalBody, "作廃") + 1);
        assertThat(body).contains("取引の取消の記録ではない");
    }

    @Test
    @DisplayName("大王 11-06: 販売の行の法律の 2 欄は「売却」だけ（紙）。買取の同じ行は判定のまま")
    void saleRowPrintsOnlySaleInTheAntiqueColumn() {
        slipWithLedger(90041, "PURCHASE", "PRINTED", 50_000);
        slipWithLedger(90042, "SALE", "PRINTED", 50_000);
        String purchase = String.join("", pageTexts(service.print(
                new LegalLedgerPdfService.Criteria(null, null, 90041, null, null, null, null), "受付 花子").pdf()));
        String sale = String.join("", pageTexts(service.print(
                new LegalLedgerPdfService.Criteria(null, null, 90042, null, null, null, null), "受付 花子").pdf()));
        assertThat(occurrences(purchase, "要対応")).as("陽性対照").isEqualTo(1);
        assertThat(occurrences(purchase, "対象外")).as("陽性対照").isEqualTo(1);
        assertThat(occurrences(sale, "要対応")).isZero();
        assertThat(occurrences(sale, "対象外")).isZero();
        // 売却の語は凡例にも在る。販売の行は 状態の印＋法律の 2 欄 で 3 回増える
        assertThat(occurrences(sale, "売却")).isEqualTo(occurrences(purchase, "売却") + 3);
    }

    private static int occurrences(String text, String word) {
        return (text.length() - text.replace(nfkc(word), "").length()) / nfkc(word).length();
    }

    /** 伝票と台帳を 1 組。日報の本人確認は伝票の種別・状態で母数を絞る */
    private void slipWithLedger(int slipNo, String slipType, String status, long amount) {
        slipWithLedger(slipNo, slipType, status, amount, null, "NONE");
    }

    private void slipWithLedger(int slipNo, String slipType, String status, long amount,
                                String antiqueMethod, String expiryState) {
        LocalDate on = LocalDate.of(2026, 10, 17);
        Long slipId = jdbc.queryForObject("INSERT INTO slips (slip_no, transaction_date, slip_type, status, total_amount)"
                + " VALUES (?,?,?,?,?) RETURNING id", Long.class, slipNo, on.atTime(10, 0), slipType, status, amount);
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO slip_legal_ledger (slip_id, slip_no, origin, transacted_on, transacted_at,"
                        + " total_amount, item_summary, counterparty_name, copper_line,"
                        + " antique_check_method, id_doc_expiry_state, created_at, updated_at)"
                        + " VALUES (?,?,'WEB',?,?,?,'鉄くず 500kg','日報太郎',false,?,?,?,?)",
                slipId, slipNo, on, on.atTime(10, 0), amount, antiqueMethod, expiryState, now, now);
    }

    @Test
    @DisplayName("🔴 営業日報の本人確認は買取だけを数える（販売・作廃・保存だけは母数に入れない）")
    void dailyIdCheckCountsPurchasesOnly() {
        slipWithLedger(950001, "PURCHASE", "PRINTED", 50000);
        slipWithLedger(950002, "SALE", "PRINTED", 50000);
        slipWithLedger(950003, "PURCHASE", "VOID", 50000);
        slipWithLedger(950004, "PURCHASE", "SAVED", 50000);

        var c = service.dailyIdCheck(LocalDate.of(2026, 10, 17));

        assertThat(c.applicable()).isEqualTo(1);
    }

    @Test
    @DisplayName("🔴 営業日報の要対応は台帳の紙と同じ判定（証明書提示＋期限内は済・記録なしは要対応・1 万円未満は対象外）")
    void dailyIdCheckCountsActionNeededLikeTheSheet() {
        slipWithLedger(950011, "PURCHASE", "PRINTED", 50000, "ID_PRESENTED", "VALID");
        slipWithLedger(950012, "PURCHASE", "PRINTED", 50000, null, "NONE");
        slipWithLedger(950013, "PURCHASE", "PRINTED", 3000, null, "NONE");

        var c = service.dailyIdCheck(LocalDate.of(2026, 10, 17));

        assertThat(c.applicable()).isEqualTo(2);
        assertThat(c.actionNeeded()).isEqualTo(1);
    }
}
