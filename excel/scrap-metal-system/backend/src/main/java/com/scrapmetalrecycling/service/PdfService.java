package com.scrapmetalrecycling.service;

import com.itextpdf.io.image.ImageData;
import com.itextpdf.io.image.ImageDataFactory;
import com.itextpdf.kernel.colors.DeviceRgb;
import com.itextpdf.kernel.font.PdfFont;
import com.itextpdf.kernel.font.PdfFontFactory;
import com.itextpdf.kernel.geom.PageSize;
import com.itextpdf.kernel.geom.Rectangle;
import com.itextpdf.layout.renderer.CellRenderer;
import com.itextpdf.layout.renderer.DrawContext;
import com.itextpdf.layout.renderer.IRenderer;
import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfWriter;
import com.itextpdf.kernel.pdf.PdfViewerPreferences;
import com.itextpdf.kernel.pdf.canvas.PdfCanvas;
import com.itextpdf.kernel.pdf.xobject.PdfImageXObject;
import com.itextpdf.layout.Canvas;
import com.itextpdf.layout.Document;
import com.itextpdf.layout.borders.Border;
import com.itextpdf.layout.borders.SolidBorder;
import com.itextpdf.layout.element.*;
import com.itextpdf.layout.properties.HorizontalAlignment;
import com.itextpdf.layout.properties.Property;
import com.itextpdf.layout.properties.TextAlignment;
import com.itextpdf.layout.properties.UnitValue;
import com.itextpdf.layout.properties.VerticalAlignment;
import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.util.PdfFilenameUtil;
import com.scrapmetalrecycling.util.SlipPrintLabels;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import javax.imageio.ImageIO;
import java.awt.AlphaComposite;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.math.BigDecimal;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;

/**
 * 三連票PDF生成サービス — A4 1ページ、3セクション固定配置（各99mm）
 *
 * 用紙仕様: A4 (210mm × 297mm), 3分割ミシン目 (各99mm), 6穴(左側)
 *   1. 仕入伝票(控) — top 0〜99mm
 *   2. 仕入伝票     — middle 99〜198mm
 *   3. 計量票       — bottom 198〜297mm
 *
 * レイアウトは SlipPrintPreview.tsx (HTML版) を忠実に再現する。
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class PdfService {

    private final SlipService slipService;
    private final CompanySettingsService companySettingsService;

    // ── 明細行数 (Excel原本 Row7〜13 = 7行) ──
    /**
     * 明細の<b>最低</b>行数。品目がこれより少なくても、この数だけ枠を引く。
     *
     * <p>2026-09-18 大王裁定で 7 → 5。実紙を見て「明細が窄い・7 行は多すぎる」。
     * 1〜5 件なら 5 行(19.6pt)・6 件なら 6 行(16.3pt)・7 件なら 7 行(14.0pt)。
     * ⚠️ <b>上限ではない。</b> 品目が 7 件ある伝票は本番に 3.2%（90 日で 33 枚・
     * 実測 2026-09-18）実在し、6 行で打ち切ると<b>7 件目が紙から消えて明細の合計が
     * 合計欄と合わなくなる</b>。行数は品目数に従って伸ばし、代わりに行高を詰める。</p>
     */
    private static final int MIN_DETAIL_ROWS = 5;

    /**
     * 明細ブロック（枠の中）の総高(pt)。<b>行数が変わってもここは動かさない</b>ので、
     * 下の合計欄・脚注の居場所が品目数に左右されない（＝脚注が崖から落ちない）。
     *
     * <p>98 は実測で決めた上限: 7 行のとき 1 行 14.0pt になり、これを超える
     * （14.2pt）と最悪ケースの伝票で溢れる。6 行なら 1 行 16.3pt まで広がる。</p>
     */
    /**
     * 明細ブロック全体の高さ(pt)。行数（{@link #detailRowCount}）で割ったものが 1 行の高さ。
     *
     * <p>🔴 <b>行高は「1 行いくら」ではなく「ブロック全体を割る」で決める</b> ——
     * 2026-09-18 大王裁定「品目が少なければ 5 行、6 なら 6 行、7 なら 7 行。
     * <b>ただし字の大きさは変えるな</b>（伝票ごとに見た目が違うのは困る）」。
     * 全体を一定にすれば、行数が変わっても下の版面が動かない。</p>
     *
     * <p>⚠️ 各セルへ {@code setMinHeight} を掛ける形なので<b>中身のほうが高ければ中身が勝つ</b>
     * （7 行なら 98/7 = 14.0pt で、セルの中身 13.76pt とほぼ同じ＝ほぼ下限）。詰めたいときは
     * {@link #TD_LEADING}。列が狭くてセルが折り返すと行が背を伸ばし、<b>ブロックごと
     * フッターを紙から落とす</b>（2026-09-18 に正味重量の列幅 11% で実際に起きた）。</p>
     *
     * <p>⚠️ 罫線の太さは {@code setMinHeight} に入らないので、<b>合計は行が 1 本増えるごとに
     * 1.4pt 伸びる</b>（{@code FooterNoteBudget.DETAIL_ROW_COST_PT}）。</p>
     */
    private static final float DETAIL_BLOCK_PT = 98f;

    /** 品目数から実際に引く行数を決める（最低 6・品目が多ければ増やす） */
    private static int detailRowCount(int itemCount) {
        return Math.max(MIN_DETAIL_ROWS, itemCount);
    }

    /** その行数のときの 1 行の高さ。総高を一定に保つので行が増えるほど詰まる */
    private static float detailRowHeight(int rows) {
        return DETAIL_BLOCK_PT / rows;
    }

    // ── 線の太さ — 3階層（Excel実物と同じく粗細で構造を語る） ──
    // 明細ヘッダー下線=1.2 / 外枠=1.0 / 内側罫線=0.4。
    // 以前は一律 0.7 で、表の内外が同じ重さ＝平板に見えていた。
    // ⚠️ ヘッダー下線が外枠より太いのは誤りではない（大王裁定 2026-09-15「紙に地色を使わない」）。
    //    見出しと明細の境目は、以前は薄い地色が担っていた。地色を落とした以上、
    //    **境目を語るものはこの一本しか残らない**ので、紙面でいちばん太い線にしてある。
    //    0.75 のままだと内側罫線（0.4）との差が肉眼で出ず、見出し行が明細行に埋もれる。
    private static final SolidBorder BORDER       = new SolidBorder(0.4f);   // 内側
    private static final SolidBorder BORDER_OUTER  = new SolidBorder(1.0f);  // 表の外枠
    // 日時・伝票No.・車両No.・入力者の小さな表は、内側の罫線まで外枠と同じ太さ。
    // 🔴 2026-09-27 大王「这几格的细边框改成和外框一样的粗线」。0.4 では実紙で掠れて
    //    明細の太枠と別の紙に見えていた。<b>この表だけ</b>の話 —— 明細の内側は 0.4 のまま。
    private static final SolidBorder BORDER_HEADER_INFO = BORDER_OUTER;
    /**
     * 上の表のセルの上下 padding。🔴 罫線を太くしたぶん、ここで返す。
     * <p>iText は罫線の太さの半分をセルの内側に取るので、0.4 → 1.0 で罫線 1 本あたり 0.6pt、
     * この表の横線 3 本で<b>表が 1.8pt 背を伸ばし、その下の明細・合計・脚注が全部下がった</b>
     * （{@code FooterNoteBudget.BASE_SLACK_PT} は実測値なので、見積りだけが 1.8pt 嘘をつく形）。
     * 2 行で 1.8pt ＝ 1 行 0.9pt ＝ 上下それぞれ 0.45pt を padding（旧 0.5pt）から引く。
     * 文字は行送り（{@code HDR_LEADING}）の中に余白を持っているので、線に触れない。</p>
     */
    private static final float HEADER_INFO_PAD_Y = 0.05f;
    // 地色を捨てたので、行の区切りはこの線だけが担う（裁定 64-0）。細いと表に見えない
    private static final SolidBorder BORDER_HEADER = new SolidBorder(1.2f);  // ヘッダー下線
    // 宛名の下に引く一本線（案B）。表の罫線より少しだけ太く＝「表の一部ではない」と目に伝える
    private static final SolidBorder BORDER_CUST_RULE = new SolidBorder(0.8f);

    // ── 色 ──
    private static final DeviceRgb GRAY_TEXT = new DeviceRgb(51, 51, 51);
    // 見出し（明細の見出し行と、日時・伝票No.・車両No.・入力者）の色。
    // 🔴 <b>純黒</b> —— 2026-09-27 大王「蓝色的改成黑色」。以前は灰 (90,90,90) で見出しを
    //    一段退かせていたが、会社のカラープリンタは灰を<b>青みがかった色</b>で刷る
    //    （黒インクだけでなく色インクを混ぜて灰を作るため）。実紙では見出しが青く見えていた。
    //    見出しと値の強弱は、値の側の太字・字号で付いている。灰へ戻さない。
    private static final DeviceRgb LABEL_TEXT = new DeviceRgb(0, 0, 0);
    /** 差し引き（扣税）の赤。⚠️ 底色は使わない —— 印刷機のインクが悪く、地色は必ず汚れる（裁定 68-5） */
    private static final DeviceRgb ADJUST_RED = new DeviceRgb(185, 28, 28);
    // 🔴 **この紙に地色（背景色）は 1 箇所も置かない** — 大王裁定 2026-09-15（64-0）。
    //    現場のプリンタはインクの質が悪く、ベタ面は汚れて出る。実物を見た上での判断なので
    //    「画面で見ると締まる」を理由に戻さないこと。見出しは**文字色 ＋ 太い下線**で語る
    //    （かつてここに HEADER_BG = rgb(240,240,240) があり、th() が帯にしていた）。

    // ── フォントサイズ (pt) — 99mmセクション極限調整 ──
    private static final float FS_TITLE     = 18f;    // タイトル — Excel実測 18pt
    // 会社名 — 2026-09-17 大王裁定「旧版の大きさに合わせろ」で 11 → 14pt。
    // 🔴 <b>旧版の「実際に刷った PDF」を採寸した値が根拠</b>（大王が同日に現物を送ってきた）:
    //    社名「仁和商事株式会社」8 字が 40.9mm ＝ <b>14.5pt 相当</b>。画面の写真から目測した
    //    「18pt」は縮小表示ぶんを数え落とした誤りで、17.5pt まで上げたら標題と肩を並べて
    //    見苦しくなった（実際に PDF を出して気づいた）。15 は旧版とほぼ同じで、
    //    標題(18pt)に譲る大きさ。
    // 2026-09-18 大王裁定「三聯とも社名をもっと大きく、大きいほどよい」で 14 → 17pt。
    // 🔴 <b>17 が「ただで取れる上限」</b>。上部ブロックは朱印の下端（{@code STAMP_SIZE +
    //    STAMP_CLEARANCE_PT} = 60.8pt）まで {@code stampShortfallPt} が空白で押し下げており、
    //    実測で中身は 55.2pt しか無かった ＝ <b>5.6pt がただの空きだった</b>。社名 +3pt と
    //    {@code COMPANY_NAME_GAP_PT} +2.5pt の計 5.5pt はその空きに収まるので、
    //    <b>表の上端は 1pt も動かず縦予算も減らない</b>（同日実測で表上端 23.06mm のまま）。
    //    これ以上増やすと 1pt ごとに脚注の余白（第2区画で実測 2.46mm＝7.0pt しかない）を削る。
    // ⚠️ 実際に刷る字号は {@link #companyNameSize} が決める（長い社名は朱印の手前で縮む）。
    private static final float FS_COMPANY   = 17f;    // 会社名（上限）
    /**
     * 社名の<b>下限</b>。14 は 2026-09-17〜18 に本番で刷っていた大きさ＝旧版実紙（Excel）の
     * 実測 14.5pt 相当で、<b>読めることが実証済みの床</b>。ここを割るくらいなら
     * 社名が朱印に触れるほうがまし、ということは無いので、床は床として守る
     * （床でも入らない社名は {@code warnIfOverflowed} ではなく見た目で分かる）。
     */
    private static final float FS_COMPANY_MIN = 14f;
    // 会社住所・電話 — 同裁定で 6.5 → 8pt。
    // ⚠️ 8 が上限。companyInfoLines() の 1 行目（〒＋住所）だけは折り返し判定を通らず
    //    そのまま刷るので、ここを上げると本番の住所が朱印の下へ潜る（実測: 8pt で 132pt、
    //    budget 139.3pt）。上げるなら先に 1 行目も折り返し判定へ通すこと。
    private static final float FS_INFO      = 8f;     // 会社住所・電話（上限）
    // 顧客名 — 2026-08-18 大王裁定（案B）で 12 → 16pt。
    // ⚠️ 12pt は Excel の実測値だが、Excel は宛名に**行高 28.15pt の専用行**を与えていた。
    //    Web 版は字号だけ写して版面を写さず、占有高が 13.24pt ＝ Excel の 47% になっていた。
    //    大王の「小さい」の正体は字号ではなく**場所が半分になったこと**。
    // ⚠️ 16pt が上限。18pt にすると最長級の実顧客名が敬称込み約 553pt となり、
    //    印章の左端 STAMP_X(517.4pt) を越えて朱印の下へ潜る（本番顧客 2,945 種で実測）。
    private static final float FS_CUST      = 16f;    // 顧客名
    private static final float FS_CUST_MIN  = 11f;    // 印章に触れそうなときの下限
    private static final float FS_SAMA      = 12f;    // 「様」「御中」
    private static final float FS_CONTACT   = 8f;     // 「担当：○○ 様」（顧客名 16pt のとき）
    /**
     * 会社住所・電話の<b>下限</b>。行が増えて脚注を押し出すくらいなら字を落とす
     * （{@link #companyInfoSize}）。6.5 は 2026-09-17 以前の既定値そのもので、
     * 本番で4年間刷られてきた大きさ＝<b>読めることが実証済みの床</b>。
     */
    private static final float FS_INFO_MIN  = 6.5f;
    /**
     * 会社情報ブロックの行数の上限。
     * <p>🔴 <b>3 は好みではなく物理。</b> 1行増えるごとにセクション下端の余白が
     * {@code COMPANY_INFO_LINE_COST_PT}=9.88pt 減り、基準余白 15.68pt しかないので
     * 4行目が出た瞬間にフッター注記（印紙代・価格説明）が 99mm の崖から落ちる。
     * しかも iText は溢れた要素を<b>無言で捨てる</b>ので誰も気づけない。</p>
     */
    private static final int COMPANY_INFO_MAX_LINES = 3;
    private static final float FS_SIGN      = 7.5f;   // ごサイン
    private static final float FS_LBL       = 8.5f;   // ヘッダーラベル(日時等)
    private static final float FS_VAL       = 9.5f;   // ヘッダー値
    private static final float FS_SLIPNO    = 10.5f;  // 伝票No. bold
    private static final float FS_TH        = 10f;    // 明細ヘッダー — Excel実測 10pt
    private static final float FS_TD        = 9.5f;   // 明細データ
    /**
     * 品名だけの字号。2026-09-18 大王裁定「品名の字が太い。普通の感じでいい」。
     * <p>太字は使っていない（太いのは正味重量と金額の 2 列）。品名は和字なので、
     * 同じ 9.5pt でも半角数字より画数のぶん重く見える。旧版実紙（Excel）の品名が
     * 9pt だったので、そこへ合わせて軽くする。<b>字が小さくなるぶん入る字数も増える</b>ので、
     * 品名の切り詰めにも効く。</p>
     */
    private static final float FS_PRODUCT   = 9f;
    private static final float FS_REMARK_LBL= 8.5f;   // 備考ラベル
    private static final float FS_REMARK    = 7.5f;   // 備考本文（上限）
    /**
     * 備考本文の<b>下限</b>。2026-09-18 大王裁定「備考は字を小さくしてでも全文刷り、
     * 価格の注記を落とさない」。
     * <p>6.0 は脚注 {@link #FS_NOTE}(6.5) の少し下。{@code FS_NOTE} の注記いわく
     * <b>5.5pt は印刷の可読限界を割る</b>ので、そこまでは落とさない。
     * 下限でも収まらない伝票は従来どおり {@code warnIfOverflowed} が ERROR で鳴く。</p>
     */
    private static final float FS_REMARK_MIN = 6.0f;
    private static final float FS_WT_LBL    = 8.5f;   // 重量計ラベル
    private static final float FS_WT_VAL    = 11.5f;  // 重量計値
    // 単位が混ざる伝票の重量計を詰める下限と、詰め始める折り返しの行数。
    // ⚠️ 下限 7.5pt は FS_TH_MIN と同値（FS_NOTE の注記いわく 5.5pt は印刷の可読限界を割る）。
    //    3 行を超えたら詰める、が実測で決めた線: 単位 1〜3 種（＝実運用のほぼ全部。V40 実測で
    //    本番の単位は kg と 本 の 2 種しかない）は 9.5pt のまま素通りし、4 種以上だけが縮む。
    // 🔴 3 なのは「4 行まで許す」つもりで 1 行ぶんの安全代を取っているから。
    //    wrappedQuantityLines の見積りは**実際より 1 行少なく出ることがある**（実測: 単位 6 種で
    //    見積り 3 行・実描画 4 行。1 行に 2 個並べたとき余裕が 2pt しか無く、そこで iText が折る）。
    //    4 を指定すると実際は 5 行になり、脚注が 99mm の崖から落ちる。
    private static final float FS_WT_VAL_MIN = 7.5f;
    private static final int   WT_TOTAL_MAX_LINES = 3;
    private static final float FS_TOTAL_LBL = 8.5f;   // 税込額計ラベル
    private static final float FS_TOTAL_VAL = 13f;    // 税込額計値
    private static final float FS_TAX_LBL   = 7f;     // 内消費税ラベル
    private static final float FS_TAX_VAL   = 9.5f;   // 内消費税値
    private static final float FS_NOTE      = 6.5f;   // フッター注記 — 5.5pt は印刷の可読限界を割っていた

    // ── レイアウト定数 (pt) ──
    private static final float MM = 2.8346f;
    private static final float PAGE_W = 210 * MM;
    private static final float PAGE_H = 297 * MM;
    private static final float SECTION_H = 99 * MM;

    /**
     * 区画の上端の余白。<b>朱印の上端もここに置かれる</b>（{@code drawStampBackground}）。
     *
     * <p>✅ <b>1.6mm で実紙に刷れることを確認済み（2026-09-18・大王が実機で印刷）。</b>
     * 第 1 区画だけは上が<b>紙の端</b>なので、多くのプリンタの印字不可領域（3〜5mm）に
     * 入るのではないかと疑ったが、<b>朱印の上辺は切れていなかった</b>。
     * 併せて 6 穴（直径 6mm・紙端から中心まで 10mm ＝ 右端 13mm）に表の枠線が
     * 乗っていないことも実紙で確認した（表の左端は {@code PAD_LEFT} = 15mm）。</p>
     *
     * <p>⚠️ <b>上げるときは縦予算ごと作り直しになる。</b> 4mm へ上げると各区画が 6.8pt 狭まり、
     * 実測で {@code FooterNoteBudget.BASE_SLACK_PT} は 24.2 → <b>17.4</b>（朱印ありの実効は
     * 18.6 → 11.88pt）。定数を置き去りにすると<b>テストは全部緑のまま見積りだけが 6.7pt 嘘をつく</b>
     * ——「手で測った定数は、版面を動かしても勝手には追随しない」（2026-09-18 に予行して確認）。
     * 朱印と表の間隔は補正（{@code stampShortfallPt}）が吸収するので変わらない。</p>
     */
    private static final float PAD_TOP    = 1.6f * MM;
    // 0.3mm から拡大 — ミシン目の際まで攻めた文字が切られる/滲むのを防ぐ。
    // 2.0mm まで広げると脚注(印紙代/価格説明)が最悪ケース(7行+折返し)で溢れたため
    // 1.2mm で妥協（それでも旧値の4倍。目視で脚注の生存を確認済み）。
    private static final float PAD_BOTTOM = 0.8f * MM;
    // 左は 6 穴（中心 9.5mm・直径 6mm ＝ 右端 12.5mm）を完全に避ける。
    // ⚠️ 旧版の実紙（Excel Printer7 印刷範囲 A1:X49）は A 列 9.8mm を空け、B〜W で 188.1mm。
    //    6mm のままだと表の枠線が穴の上に乗る（大王が実物で指摘・2026-09-17）。
    private static final float PAD_LEFT   = 15f * MM;
    // 右 7mm ＝ 内容幅 188mm。旧版の 188.1mm と実質同じ。
    private static final float PAD_RIGHT  = 7f * MM;

    private static final float CONTENT_W = PAGE_W - PAD_LEFT - PAD_RIGHT;

    // 標題行の会社情報カラムの左端（buildTitleRow の 3列 33/30/37% のうち左2列の右端）。
    // 会社情報を1行に収められるかを font.getWidth で測るのに使う。
    private static final float COMPANY_COL_X = PAD_LEFT + CONTENT_W * 0.63f;
    // ⚠️ 0.64 へ動かすと標題との間が 1.9mm 広がるが、会社欄の budget が 5.4pt 狭まり、
    //    登録番号を入れたとき companyInfoSize が 6.5pt でも 3 行に収められず 6.0pt まで
    //    落ちる（＝本番で4年間刷ってきた下限を割る）。見た目の 1.9mm より下限のほうが重い。
    private static final float COMPANY_COL_R = PAD_LEFT + CONTENT_W;           // 印章が無いときの右端

    // 印鑑サイズ
    private static final float STAMP_SIZE = 58f;

    /**
     * 朱印の下端と、その下に来る表の上端罫線との間に必ず空ける距離。
     *
     * <p>🔴 <b>なぜ要るか（2026-09-17 の事故）。</b> 朱印は絶対座標で描き（区画上端から
     * {@code PAD_TOP}）、表は流し込みで積み上がる。<b>両者を結ぶものがコードに無かった</b>ので、
     * 会社情報の行送りを 6.15pt 詰めた便で表だけが上へ動き、朱印の下へ <b>2.06mm 食い込んだ
     * まま本番へ出た</b>（3 区画とも）。事故の前も余裕は 0.3pt しか無く、誰が上部を触っても
     * 壊れる状態だった。</p>
     *
     * <p>⚠️ <b>0 ではなく 1mm 空ける。</b> 2026-08-16 に「罫線の 0.8pt 上」にあった時点で
     * 大王から「重なって見える」と指摘が出ている —— 実物の印影は縁まで朱が乗るので、
     * 数値上触れていなくても刷ると接触して見える。</p>
     *
     * <p>⚠️ <b>朱印を上へ逃がすことはできない。</b> 第 1 区画の上は紙の端（残り 1.6mm）、
     * 第 2・3 区画の上は<b>マイクロミシン</b>（99mm / 198mm）で、跨ぐと印影が破り取られる。
     * 逃がせるのは下（＝表を下げる）だけ。</p>
     */
    private static final float STAMP_CLEARANCE_PT = 2.8f;

    /**
     * 上の 2 ブロックが iText の内部で余分に食う高さ(pt)。<b>実測値</b>。
     *
     * <p>{@link #titleRowHeightPt} と宛名の高さは字号と行送りから積算しているが、
     * 実際の描画はそれより 1.5pt 高い（宛名の下線を載せている補助テーブルの
     * {@code setMinHeight(0.2f)} と罫線の太さ、セルの既定 padding の端数）。
     * 引かないと朱印との間隔が狙いより 0.5mm 広くなり、その分だけ脚注の余白を無駄に食う。</p>
     *
     * <p>⚠️ <b>測り直し方</b>: {@code PdfLayoutProbe.readHorizontalLines} でヘッダ表の
     * 上端罫線を読み、{@code PAD_TOP + titleRowHeightPt + custBlockH} との差を取る。
     * 版面の構造（宛名の下線の作り方など）を変えたら必ず測り直すこと。</p>
     */
    private static final float LAYOUT_OVERHEAD_PT = 1.5f;

    /** 会社名の行送り係数（和字の字面 1.0em ぴったり） */
    private static final float COMPANY_NAME_LEADING = 1.0f;
    /**
     * 会社名と住所ブロックの間。2026-09-17 大王「会社情報が会社名に近すぎる」で 0 → 2.5pt、
     * 2026-09-18「社名を大きくするぶん、会社詳細は少し下げて窮屈にならないように」で 5.0pt。
     * <p>社名 17pt と合わせて計 5.5pt 増えるが、それは朱印の下端まで空いていた 5.6pt に
     * 収まるので縦予算は減らない（{@link #FS_COMPANY} の注記を参照）。</p>
     */
    private static final float COMPANY_NAME_GAP_PT = 5.0f;
    /** 会社情報（住所・電話）の行送り係数 */
    private static final float COMPANY_INFO_LEADING = 1.05f;

    // 印鑑の左端 x（実測 517.4pt）。drawStampBackground の描画位置と
    // 会社情報の折返し判定の両方がこれを見る — 別々に計算すると静かにズレる。
    // ⚠️ 以前はここに ` - 2 * MM` があった。会社情報を 8pt へ上げた便（2026-09-17）で外した —
    //    朱印が 2mm 右へ寄るぶん、companyInfoLines() の budget が 5.7pt 広がる。
    //    右余白 7mm の内側なので紙からははみ出さない。
    private static final float STAMP_X = PAGE_W - PAD_RIGHT - STAMP_SIZE;

    // 印鑑をセクション上端からさらに下げる量(mm)。
    // 2026-08-16 まで 2mm。そのとき印章画像の下辺は「ごサイン」枠の罫線(頁上端から
    // 70.4pt)の <b>わずか 0.8pt(0.3mm) 上</b>にあり、縁まで朱の乗った実物の印影では
    // 罫線に重なって見えていた（大王の指摘。実測は PDF をラスタライズして採寸）。
    // 0mm にすると罫線との間が 6.4pt(2.3mm) 空く — 印章は 2mm ぶん上がるだけで、
    // 大きさも横位置も変わらない。
    // 上端は PAD_TOP(=裁断マージン 2mm)を侵さない — 標題行の文字と同じ高さに並ぶ。
    private static final float STAMP_OFFSET_MM = 0f;

    // 明細行の固定行高 (pt) — 9.5ptフォント+padding+border
    // ── 宛名ブロック（案B: 枠なし・左寄せ・下に一本線） ──
    // ⚠️ 直す前の実測: 名前の下端から直下の罫線まで **0.16mm**、頭上は 16.9mm 真っ白。
    //    名前が「表の見出し」に見えていた。CUST_MARGIN_BOTTOM がその修正の本体。
    // 短い名前は標題の左に空いている白紙へ持ち上げる（縦を消費しない）。
    // ⚠️ 長い名前で同じことをすると**標題や会社住所の上に重なって刷られる**
    //    （実測: 28文字の実顧客で「仕入伝票(控)」と営業時間の行を突き抜けた）。
    //    長い名前は標題行の**下**へ落として全幅を使う。
    private static final float CUST_MARGIN_TOP      = -6f;  // 持ち上げる場合
    // 標題行の下へ落とす場合。2026-09-17 に 5 → 2、2026-09-18 に 2 → -3.5。
    // ⚠️ この値は見た目だけでなく PULLDOWN_EXTRA_PT（= LONG - TOP）を通じて
    //    「顧客の登録番号を刷れるか」を決める。会社情報を大きくした結果 99mm の余白が
    //    10pt まで縮み、11pt を要求していた pulldown が常に却下される＝登録番号が
    //    全部の伝票から消える状態になったので、要求のほうを 8pt へ下げた。
    // 🔴 <b>負の値は「宛名を上へ貼り付ける」意味ではない。</b> 同じ便で社名 +3pt・
    //    COMPANY_NAME_GAP_PT +2.5pt ＝ 標題行が 5.5pt 高くなった。宛名は標題行の<b>下</b>に
    //    置かれるので、そのままだと宛名ごと 5.5pt 下がり、実測で<b>第2区画の価格注記が
    //    紙から落ちた</b>（長い顧客名の伝票だけ・2026-09-18）。同じ 5.5pt をここから引くと
    //    宛名の<b>絶対位置は 1pt も動かず</b>、注記も戻る。つまり 2 → -3.5 は「詰めた」のではなく
    //    <b>据え置いた</b>。会社情報ブロックとの間隔も以前と同じ。
    //    ⚠️ 「横位置が重ならない（宛名は PAD_LEFT、会社情報は COMPANY_COL_X）」は長い法人名では
    //    成り立たなかった —— buildCustomerNameBlock の「会社情報の列との衝突」で縮めて避ける（2026-09-27）。
    // ⚠️ 標題行の高さを変える便では、この値も同じだけ逆向きに動かすこと。
    private static final float CUST_MARGIN_TOP_LONG = -3.5f;
    private static final float CUST_RULE_GAP      = 0.5f;  // 名前と一本線の間
    // 一本線と表の間。2026-09-17 に 2 → 5.7pt(2mm)（大王「下線と表がくっついて二重線に見える」）。
    // ⚠️ この値には朱印を避けるための不足分が加算される（buildCustomerNameBlock 末尾）。
    private static final float CUST_MARGIN_BOTTOM = 5.7f;
    // 宛名の下線の基準幅。2026-09-17 大王裁定で 62 → 55%（「下線が長すぎる」）。
    // ⚠️ 名前がこれより長ければ線は名前に合わせて伸びる（下の rulePct の max）。
    // 宛名の下線の基準幅。2026-09-17 に 62 → 55 → 45% と 2 段階で縮めた（大王「まだ長い」）。
    // 45% = 84.6mm で、右端は紙の中心(105mm)の手前 99.6mm で止まる。16pt で全角 15 字までは
    // 名前に合わせた延伸（下の rulePct の max）が働かないので、ふつうの顧客名では長さが一定。
    private static final float CUST_RULE_WIDTH_PCT = 45f;
    // 和字の字面(約1.0em)に対する余裕。2026-09-17 に 1.15 → 1.05
    // （朱印の逃げを作る原資。名前は和字なので 1.05 でも字が潰れない — 実測で確認）。
    private static final float CUST_LEADING       = 1.05f;

    // 小さい文字の行送り。⚠️ iText の setMultipliedLeading(x) は「x × フォント既定の 1.448em」
    //    なので、備考 7.5pt に 1.15 を掛けると実際は 1行 12.49pt になっていた（和字の字面は 7.5pt）。
    //    45% が欧文の記号用に空いていた計算で、その分だけ脚注が 99mm の崖へ押し出されていた。
    //    setFixedLeading で「字号 × この値」に固定して返す。
    // 2026-09-17 に 1.25 → 1.15。和字の字面は 1.0em なので 1.15 でも潰れない。
    // ⚠️ FooterNoteBudget が備考の行コストをこの値で見積もるので、**ここを変えると
    //    見積りも一緒に動く**（別々に持たない）。
    private static final float TIGHT_LEADING     = 1.15f;

    /**
     * 最上段（控）だけ、標題・会社情報から下を丸ごと下げる量(pt)。
     *
     * <p>🔴 2026-09-27 大王「控的标题和公司信息整体往下移一点，公司名上端不能被切」。
     * 最上段の上は<b>紙の端</b>で、{@link #PAD_TOP} 1.6mm しか空いていない。多くの
     * プリンタは紙端 4mm 前後を刷れないので、17pt の社名の頭が欠けていた。
     * 第 2・3 段の上はミシン目で、紙端ではないので下げない。</p>
     *
     * <p><b>値の出どころ</b>: 控えは脚注を刷らない（2026-09-18 裁定）ので、第 2 段が脚注に
     * 使っている高さ（段落の上マージン 1pt ＋ {@link #FS_NOTE} の 1 行）が普通は空いている。
     * これは<b>上限</b>で、実際の下げ幅は描く前に中身の高さを測って決める
     * （{@code renderPurchaseSlip} の 8.）—— 🔴 脚注を持たない伝票（販売・脚注未設定）で
     * 単位が 7 種類ある等、控えの中身が区画いっぱいのときに丸々下げると、<b>合計欄が紙から落ちた</b>
     * （{@code PdfServiceUnitSnapshotTest} が検出）。そういう伝票だけ下げ幅を減らす。</p>
     *
     * <p>朱印は絶対座標なので、同じ量だけ一緒に下げる（{@code STAMP_CLEARANCE_PT} を保つ）。</p>
     */
    private static final float CONTROL_COPY_TOP_INSET_PT = 1f + FS_NOTE * TIGHT_LEADING;

    /**
     * 第 3 段（計量票）の標題・会社情報から下を丸ごと下げる量(pt)の<b>上限</b>。
     *
     * <p>🔴 2026-10-26 大王が実紙を見て「計量票が上に寄りすぎ・全体を少し下へ」。
     * 計量票は単価・金額・脚注を持たないので、同じ明細行数でも第 2 段より下が空く
     * （実紙で上 約 2mm／下 約 9mm）。4mm 下げて上下をほぼ揃える。
     * 控えと同じく<b>中身が収まる範囲でだけ</b>下げる（{@code fittedTopInsetPt}）。朱印も同じ量だけ下げる。</p>
     */
    private static final float WEIGHT_TICKET_TOP_INSET_PT = 4f * MM;

    // 標題列の幅(%)。左右のスペーサ/会社列と合わせて 100 になること。
    // ⚠️ 標題は設定画面で自由に変えられる（copy1Label/copy2Label/weightTicketTitle）ので、
    //    26% に収まらない語が来たら**折り返さずに縮める**。折り返すと標題行が育ち、
    //    その下の宛名も表も全部下がって、いちばん下の脚注が 99mm の崖から落ちる。
    private static final float TITLE_COL_PCT = 26f;

    // セルの左右余白 — 直す前は th=1.0 / 明細=1.5 / ヘッダー情報=2.0 の**3種類が混在**し、
    // 同じ表の中で文字の始まる位置が揃っていなかった。金額の右端は罫線から 0.53mm しか
    // 離れておらず、数字が線に触れて見えるのが「窮屈で安っぽい」の直接の原因だった。
    // ⚠️ 横方向だけの変更なので 99mm の縦予算には一切影響しない。
    private static final float CELL_PAD_X = 2.5f;
    // ⚠️ 2f にすると脚注が 99mm から落ちた（実測）。帯に見せているのは主に地色なので、
    //    厚みは 1f で足りる。縦予算はこの紙で最も希少な資源。
    private static final float TH_PAD_Y   = 1f;      // 見出し行を「帯」にする厚み
    private static final float FS_TH_MIN  = 7.5f;    // 見出しを縮める下限

    /**
     * 明細<b>ヘッダー行</b>（品名／総重量／…の見出し）の最低行高(pt)。
     *
     * <p>⚠️ <b>2026-09-18 に意味が変わった。</b> 以前は明細のデータ行もこれを見ていたが、
     * 行数可変（大王裁定 5/6/7 行）にしたので、データ行の高さは
     * {@link #DETAIL_BLOCK_PT} ÷ 行数 が決める。<b>データ行のヘルパから
     * {@code setMinHeight(ROW_HEIGHT)} は外した</b> —— 呼出点が全て上書きしていたため、
     * 残しておくと「触っても何も起きない定数」になり、次の人が同じ罠にはまる
     * （実際 2026-09-17 に「0.25mm 詰めた」つもりで 1pt も詰まっていなかった）。</p>
     *
     * <p>いまここが効くのは見出し行だけ。中身（10pt の見出し文字）より高いので実効値。</p>
     */
    private static final float ROW_HEIGHT = 13.8f;

    /**
     * 明細セルの行送り係数。
     *
     * <p>🔴 <b>{@code ROW_HEIGHT} は minHeight なので、実際の行高はこちらが決めていた。</b>
     * 2026-09-17 に「行高を 0.25mm 詰める」つもりで ROW_HEIGHT を 11.5→10.8 にしたが、
     * セルの中身（9.5pt × Noto 既定 1.448em ＝ 13.76pt）のほうが高く、<b>1pt も詰まって
     * いなかった</b>（実測で発覚）。詰めるならここを触る。</p>
     *
     * <p>1.3 は和字の字面(1.0em)に対して十分な余裕を残しつつ、既定の 1.448 から
     * 1 行あたり 1.4pt（0.5mm）返す値。7 行で 9.8pt ＝ 朱印の逃げ 1 つぶんに相当し、
     * これが無いと「朱印を避ける」と「顧客の登録番号を刷る」が両立しない。</p>
     */
    private static final float TD_LEADING = 1.3f;

    // ヘッダー情報行の固定行高 (pt) — lbl/val セル用
    private static final float HEADER_ROW_HEIGHT = 10f;

    /**
     * ヘッダ表（日時・伝票No・車両No・入力者）の行送り係数。
     *
     * <p>ここも {@code HEADER_ROW_HEIGHT} は minHeight なので効いておらず、中身が
     * 高さを決めていた。しかも<b>明細と同じ {@code FS_TD * TD_LEADING} を使っていた</b>ので、
     * 明細を広げるとヘッダまで一緒に伸びて縦を二重に食っていた。
     * 2026-09-18 に大王が「明細をもっと広く」と裁定したので、<b>ヘッダは詰めて明細へ回す</b>
     * （ヘッダは 1 行に短い語が入るだけで、広げても読みやすくならない）。</p>
     */
    private static final float HDR_LEADING = 1.15f;

    public byte[] generateSlipPdf(Long slipId) {
        // 作廃伝票は紙にしない（GET /slips/{id}/pdf。前端からの呼び出しは無いが端点は生きている）
        slipService.assertPrintable(slipId);
        SlipPrintDTO data = slipService.getPrintData(slipId);
        CompanySettings cs = companySettingsService.get();
        log.info("PDF生成: slipNo={}, totalNetWeight={}, totalAmount={}, footerNote1=[{}], footerNote2=[{}]",
                data.getSlipNo(), data.getTotalNetWeight(), data.getTotalAmount(),
                cs.getFooterNote1(), cs.getFooterNote2());
        return buildPdf(data, cs);
    }

    /**
     * PDF本体の描画。ライブデータ（generateSlipPdf）と印刷スナップショット
     * （SlipPrintService — 再印刷は生データを読まない）の両方から使う。
     */
    public byte[] buildPdf(SlipPrintDTO data, CompanySettings cs) {
        try (ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            PdfWriter writer = new PdfWriter(baos);
            PdfDocument pdfDoc = new PdfDocument(writer);
            pdfDoc.setDefaultPageSize(PageSize.A4);
            // PDFのTitleメタデータ。iframe + window.print()で「PDFとして保存」した際、
            // blob URL(ファイル名を持たない)の既定ファイル名はここから作られる —
            // 未設定だとアプリの<title>まで落ちて全伝票が同じ名前になっていた。
            pdfDoc.getDocumentInfo().setTitle(
                    PdfFilenameUtil.documentTitle(data.getSlipType(), data.getSlipNo(), data.getTransactionDate()));
            // 印刷時の拡縮を「なし」に指定。Adobe/Edge はこれで原寸印刷が既定になる。
            // Chrome は無視するが害はない。原寸でないと 99mm の分割線が
            // 用紙のミシン目とズレる（Excel 版が 4 年ズレなかったのは常に 100% だったから）。
            pdfDoc.getCatalog().setViewerPreferences(new PdfViewerPreferences()
                    .setPrintScaling(PdfViewerPreferences.PdfViewerPreferencesConstants.NONE));
            Document doc = new Document(pdfDoc, PageSize.A4, false);
            doc.setMargins(0, 0, 0, 0);

            PdfFont font = loadJapaneseFont();
            PdfFont bold = loadJapaneseBoldFont();
            doc.setFont(font);

            // 朱印は 3 区画（控・本票・計量票）に押すが、画像として埋めるのは<b>この 1 回だけ</b>。
            // addImageFittedIntoRectangle(ImageData) は呼ぶたびに XObject を作り直し、600×600 の印影を
            // 3 回埋めていた（伝票 1 枚 約 1.8MB → 生成・保存・代理の取得と描画が全部 3 倍重い。2026-11-08
            // 「確定から印刷まで遅い」の調査）。PdfServiceStampEmbedOnceTest が 1 回・3 押しを見張る。
            ImageData stampImage = loadStampData(cs);
            PdfImageXObject stampData = stampImage == null ? null : new PdfImageXObject(stampImage);

            // 売鉄(SALE)は顔が変わる: 標題が「売上伝票」になり、収入印紙枠と印紙代脚注が消える。
            // 印紙税は「金銭の受取書」に課される — 仕入は印刷の場で現金を渡す(=この紙が受取の証)が、
            // 売りは後日の振込/月結で、開単時に金銭を受け取らない。納品の紙に印紙の話は載らない。
            // ごサインは残す(受領の署名 — 納品書控の作法)。会社設定のラベルは仕入用なので使わない。
            boolean isSale = SlipPrintLabels.isSale(data.getSlipType());
            String label1 = isSale ? "売上伝票(控)"
                    : (cs.getCopy1Label() != null ? cs.getCopy1Label() : "仕入伝票(控)");
            String label2 = isSale ? "売上伝票"
                    : (cs.getCopy2Label() != null ? cs.getCopy2Label() : "仕入伝票");

            PdfCanvas pdfCanvas = new PdfCanvas(pdfDoc.addNewPage());

            // セクション1: (控) — top (y = 198mm〜297mm)
            // 🔴 収入印紙まわりは<b>枠も脚注も刷らない</b> — 2026-09-18 大王裁定。
            //    「※5万円以上、印紙代:200円…」の 1 行と、貼り場所を示す点線の枠の両方を
            //    やめて、その高さを明細の行高へ回した（13.0 → 14.5pt ＝ 旧版と同値）。
            //    大王が実紙を見て「明細が窄い」と判断した結果の取引。
            //    ⚠️ 判定 StampDutyRule は消していない（金額の閾値の知識はここにしか無く、
            //    戻すときに再発明させないため）。戻すなら行高を下げる必要がある。
            boolean stampDuty = stampDutyBoxApplies(data);
            renderPurchaseSlip(pdfCanvas, pdfDoc, font, bold, stampData, data, cs,
                    label1, true, stampDuty, isSale ? null : cs.getFooterNote1(), 2 * SECTION_H, isSale,
                    CONTROL_COPY_TOP_INSET_PT);

            // セクション2: 本票 — middle (y = 99mm〜198mm)
            // ⚠️ footerNote2 は「価格に疑問があれば調整します」＝**仕入先へ向けた文面**。
            //    売り先(業者)の紙に刷ると「高いなら negotiate できます」と言っているのと同じで、
            //    こちらが不利になる（2026-08-17 大王裁定）。販売では出さない。
            renderPurchaseSlip(pdfCanvas, pdfDoc, font, bold, stampData, data, cs,
                    label2, false, false, isSale ? null : cs.getFooterNote2(), SECTION_H, isSale, 0f);

            // セクション3: 計量票 — bottom (y = 0〜99mm)
            renderWeightTicket(pdfCanvas, pdfDoc, font, bold, stampData, data, cs, 0, isSale);


            doc.close();
            return baos.toByteArray();
        } catch (Exception e) {
            log.error("PDF generation failed: {}", e.getMessage(), e);
            throw new RuntimeException("PDF generation failed", e);
        }
    }

    // ====================================================================
    //  仕入伝票セクション
    // ====================================================================

    /** 税ブロックの見出しセル（左寄せ） */
    /**
     * 明細の行番号。⚠️ <b>`String.valueOf(null)` は文字列 "null" になる。</b>
     * 旧スナップショットを刷り直すと `lineNo` が入っておらず、
     * <b>客に渡す紙の No 列に「null」と印字される</b>（2026-08-17 実測）。
     * 行の位置は分かっているので、そこから埋める。
     */
    private String lineNoText(SlipPrintDTO.SlipItemPrintDTO it, int rowIndex) {
        return it.getLineNo() != null ? String.valueOf(it.getLineNo()) : String.valueOf(rowIndex + 1);
    }

    /**
     * 紙に実際に刷る備考（扣税・裁定 60-2 / 45-3）。
     *
     * <p>操作員が打った備考の後ろへ、差し引きの説明を<b>刷るときだけ</b>足す。
     * 🔴 {@code slips.remarks} は 1 バイトも変えない —— あれは VARCHAR(255) の
     * 操作員の欄で、書き込むと字数を奪い、後から外せない。</p>
     *
     * <p>🔴 <b>この 1 つの関数を、描画側と余白の見積り側の両方が呼ぶ。</b>
     * 別々に組み立てると、足した行のぶん脚注が 99mm の崖から落ちても見積りが気づかない。</p>
     */
    static String printedRemarks(SlipPrintDTO data, boolean withDeductionNote) {
        String base = data.getRemarks() == null ? "" : data.getRemarks();
        if (!withDeductionNote) return base;
        java.math.BigDecimal cut = data.getDeductionAmount();
        if (cut == null || cut.signum() <= 0) return base;
        String sentence = SlipPrintLabels.deductionRemark();
        return base.isBlank() ? sentence : base + "\n" + sentence;
    }

    /** 差し引きが起きた伝票か（紙に 1 文字でも出すかの前提）。 */
    private static boolean hasDeduction(SlipPrintDTO data) {
        return data.getDeductionAmount() != null && data.getDeductionAmount().signum() > 0;
    }

    /**
     * 備考本文の字号。<b>紙面の余裕に収まるまで 0.25pt ずつ落とす</b>（下限 {@link #FS_REMARK_MIN}）。
     *
     * <p>🔴 <b>2026-09-18 大王裁定。</b> それまでは備考が伸びた分だけフッターが背を伸ばし、
     * 99mm の崖から<b>第2区画の価格注記が落ちていた</b>（実測: 明細 7 行のとき備考 68 字で発生。
     * ERROR ログは出るが、客に渡る紙には注記が無い）。備考は操作員が打った業務情報なので
     * <b>1 文字も削らない</b>。代わりに字を小さくして両方を紙に載せる
     * —— 会社情報（{@link #companyInfoSize}）・重量計（{@code quantityTotalParagraph}）と同じ手。</p>
     *
     * <p>⚠️ <b>描画側と見積り側が必ずこの 1 実装を見ること。</b> 別々に持つと、
     * 片方だけ直った日に静かにズレる（このリポジトリが何度も踏んでいる形）。</p>
     */
    /**
     * この伝票で備考に使う字号。<b>三聯とも同じ値</b>にする。
     *
     * <p>⚠️ 区画ごとに測ると、控えと本紙で備考の字の大きさが違う紙が出る
     * （大王「伝票ごとに見た目が変わるのは困る」——行数可変のときと同じ理由）。
     * だから<b>いちばん長くなり得る文字列</b>（差し引きの説明を足した形）と
     * <b>いちばん厳しい区画</b>（朱印の逃げが最大の標題）で 1 回だけ決める。</p>
     */
    private float remarksSizeFor(PdfFont font, SlipPrintDTO data, CompanySettings cs) {
        String longest = printedRemarks(data, hasDeduction(data));
        boolean hasStamp = hasStampConfigured(cs);
        float custBlockH = custBlockHeightPt(FS_CUST, CUST_MARGIN_TOP);
        float worstShortfall = 0f;
        for (String title : new String[]{
                SlipPrintLabels.isSale(data.getSlipType()) ? "売上伝票(控)"
                        : (cs.getCopy1Label() != null ? cs.getCopy1Label() : "仕入伝票(控)"),
                SlipPrintLabels.isSale(data.getSlipType()) ? "売上伝票"
                        : (cs.getCopy2Label() != null ? cs.getCopy2Label() : "仕入伝票"),
                cs.getWeightTicketTitle() != null ? cs.getWeightTicketTitle() : "計量票"}) {
            worstShortfall = Math.max(worstShortfall,
                    stampShortfallPt(title, cs, font, hasStamp, custBlockH));
        }
        return remarksSize(font, longest,
                data.getItems() == null ? 0 : data.getItems().size(),
                companyInfoLines(cs, font, hasStamp, companyInfoSize(cs, font, hasStamp)).size(),
                worstShortfall);
    }

    static float remarksSize(PdfFont font, String remarks, int itemCount,
                             int companyInfoLineCount, float stampShortfallPt) {
        if (remarks == null || remarks.isBlank()) return FS_REMARK;
        float affordable = FooterNoteBudget.affordableRemarksHeightPt(
                itemCount, companyInfoLineCount, stampShortfallPt);
        float size = FS_REMARK;
        while (size > FS_REMARK_MIN
                && FooterNoteBudget.remarksHeightPt(font, remarks, size) > affordable) {
            size -= 0.25f;
        }
        return size;
    }

    /**
     * 収入印紙の<b>貼付枠を刷るか</b>。2026-09-18 の大王裁定以降つねに false。
     *
     * <p>🔴 <b>判定を消さずに 1 か所へ寄せてある理由。</b> 枠と脚注をやめたとき、描画側は
     * {@code stampDuty = false} にしたのに、<b>縦予算の見積り側は {@code StampDutyRule} を
     * 呼んだまま</b>だった。見積りは枠がある前提で備考列を 28% 狭く扱う
     * （{@code FooterNoteBudget.estimateSlackPt} の {@code remarksColumnWidth}）ので、
     * 5万円以上の伝票では<b>備考の行数を多めに読み、顧客の登録番号を余計に諦めていた</b>。
     * 紙に出るものは何も変わらないので<b>テストは全部緑のまま</b>で、判定が二重にあること
     * 自体が唯一の原因だった（このリポジトリが何度も踏んでいる「同じ判断が 2 か所」の形）。</p>
     *
     * <p>⚠️ 戻すときはここを {@code !isSale && StampDutyRule.required(...)} へ戻すだけでよいが、
     * 枠のぶんの高さは明細の行高へ回してある（{@link #DETAIL_BLOCK_PT}）ので、そちらも戻すこと。</p>
     */
    private static boolean stampDutyBoxApplies(SlipPrintDTO data) {
        return false;
    }

    /**
     * 差し引きの説明文を紙へ刷れるか（扣税・大王裁定 2026-09-17「紙面に余裕があるときだけ」）。
     *
     * <h2>なぜ条件付きなのか（実測 2026-09-17）</h2>
     * <p>合計欄の「うち調整」1 行は<b>ただ</b> —— 重量計・税込計セルより備考が低い限り
     * 行の高さは動かない。だが<b>説明文は必ず備考を 3 行以上にする</b>ので、
     * 最悪ケース（明細 7 行満杯 + 操作員の 2 行備考 + 収入印紙枠）では脚注
     *（「※5万円以上は印紙代…」）が 99mm の崖から落ちた。
     * 置き場所を全幅の注記へ移しても、字を 1 段小さくしても、文を 33 字へ短くしても落ちた
     * —— あの紙の余白は<b>もともと 1 行ぶんも無い</b>。</p>
     *
     * <p>だから「詰まった伝票では説明文を諦める」。既に同じ紙で同じ作法を使っている
     *（{@code FooterNoteBudget} の pulldown ＝ 詰まった伝票では宛名の登録番号を省く・裁定 2026-09-03）。
     * 🔴 <b>金額の行は落とさない</b> —— 金の話は必ず紙に残る。</p>
     *
     * <p>⚠️ 判定は<b>最も厳しい条件</b>（収入印紙枠あり）で行う。区画ごとに変えると、
     * 同じ伝票の控えと本紙で文の有無が食い違う。</p>
     */
    private boolean canPrintDeductionNote(PdfFont font, SlipPrintDTO data, CompanySettings cs,
                                          String title) {
        if (!hasDeduction(data)) return false;
        boolean stampDutyBoxApplies = stampDutyBoxApplies(data);
        // 🔴 <b>朱印の逃げ（{@code stampShortfallPt}）を引く</b>。本番には朱印があり、
        //    その逃げのぶん（実測 5.6pt）下の余白が減る。ここを 0 のままにしていた 1 日、
        //    本番条件では<b>余白を 5.6pt 高く見積もり</b>、刷れないはずの説明文を刷ろうとしていた
        //    （＝紙から静かに落ちる側）。同じ判断が宛名の登録番号側にもあり、そちらは
        //    6 引数へ更新済みだった —— <b>同じ判断が 2 か所にあって片方だけ直った形</b>。
        boolean hasStampNow = hasStampConfigured(cs);
        float shortfallNow = stampShortfallPt(title, cs, font, hasStampNow,
                custBlockHeightPt(FS_CUST, CUST_MARGIN_TOP));
        float slack = FooterNoteBudget.estimateSlackPt(font,
                data.getItems() == null ? 0 : data.getItems().size(),
                printedRemarks(data, true),
                companyInfoLines(cs, font, hasStampNow,
                        companyInfoSize(cs, font, hasStampNow)).size(),
                stampDutyBoxApplies, shortfallNow);
        boolean ok = slack >= FooterNoteBudget.SAFETY_MARGIN_PT;
        if (!ok) {
            // ⚠️ INFO。これは裁定どおりに働いた結果であって異常ではない（pulldown と同じ扱い）
            log.info("差し引きの説明文を省いた（この伝票の紙面に余裕が無いため。金額の行は刷る）: "
                    + "slipNo={} 見積り余白={}pt", data.getSlipNo(), slack);
        }
        return ok;
    }

    private Cell taxLabelCell(String text, PdfFont font, float size) {
        return new Cell().setBorder(Border.NO_BORDER).setPadding(0).setPaddingLeft(1f)
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .add(new Paragraph(text).setFont(font).setFontSize(size)
                        .setMarginTop(0).setMarginBottom(0).setMultipliedLeading(1f)
                        .setTextAlignment(TextAlignment.LEFT));
    }

    /** 税ブロックの金額セル（右寄せ） */
    private Cell taxValueCell(java.math.BigDecimal amount, PdfFont font, PdfFont boldFont,
                              float size, boolean bold) {
        Paragraph p = new Paragraph("¥" + fAmt(amount)).setFont(font).setFontSize(size)
                .setMarginTop(0).setMarginBottom(0).setMultipliedLeading(1f)
                .setTextAlignment(TextAlignment.RIGHT);
        if (bold) emphasize(p, boldFont);
        return new Cell().setBorder(Border.NO_BORDER).setPadding(0).setPaddingRight(1f)
                .setVerticalAlignment(VerticalAlignment.MIDDLE).add(p);
    }

    private void renderPurchaseSlip(PdfCanvas pdfCanvas, PdfDocument pdfDoc,
                                     PdfFont font, PdfFont bold, PdfImageXObject stampData,
                                     SlipPrintDTO data, CompanySettings cs,
                                     String title, boolean showSignature, boolean stampDutyBox,
                                     String footerNote, float sectionBottom, boolean isSale,
                                     float maxTopInsetPt) {

        float x = PAD_LEFT;
        float y = sectionBottom + PAD_BOTTOM;
        float w = CONTENT_W;
        float contentH = SECTION_H - PAD_TOP - PAD_BOTTOM;

        // 中身は先に組んでおき、最後に 1 枚の Canvas へ流す —— 控えの上端をどれだけ下げられるかは
        // 中身の高さを測ってからでないと決まらない（CONTROL_COPY_TOP_INSET_PT の注記）
        List<IBlockElement> blocks = new ArrayList<>();

        // ---- 1. タイトル行 + 会社情報 (companyTopPad=0pt → 上詰め) ----
        blocks.add(buildTitleRow(title, cs, font, 0f, stampData != null, payLaterMark(data)));

        // ---- 2. 顧客名（案B — 2026-08-18 大王が視覚草稿を見て裁定）----
        blocks.add(buildCustomerNameBlock(data, font, isSale, cs, title, stampData != null));

        // ---- 3. ヘッダー情報テーブル (ごサイン付き) ----
        blocks.add(buildHeaderTable(data, font, bold, showSignature));

        // ---- 4. 明細テーブル (8列) ----
        // v2 (2026-08-15 大王承認): 重量引列を廃止。実測 75,212 行中 1.5% しか使われず、
        // その 8% の幅が品名の切詰めを生んでいた（品名 20→28% で実品名の切詰め ≈0.2% へ）。
        // 重量引の値は捨てない — ダスト引列に合算して載せる（正味 = 総重量−空車−引き合計 の
        // 算術が全行で紙面成立する。列名は業界の呼び名どおり「ダスト引」のまま — 大王裁定）。
        // 🔴 2026-09-18 大王裁定で「重量引」を独立した列へ戻した（9 列）。
        //    2026-08-15 に廃止した列だが、**画面では入力できるのに紙に出ない**という
        //    食い違いが実機の刷り上がりで発覚し、復活を選んだ（品名が窄くなる代価は承知のうえ）。
        //    比率は旧版実紙（Excel Printer7）の実測に寄せてある:
        //    品名 45.1 / 総重量 20.7 / 空車 18.8 / ダスト 16.9 / 重量引 15.0 / 正味 20.7 /
        //    単価 18.8 / 金額 24.4mm（旧版は品名 46.8・重量引 15.8mm）
        // 🔴 2026-09-18 大王裁定で No 列を廃止（旧版にも無く、現場はそれに慣れている）。
        //    浮いた幅を重量引と品名へ回した。比率は旧版実紙（Excel Printer7）の実測そのもの:
        //    品名 46.8 / 総重量 21.4 / 空車 19.0 / ダスト 18.7 / 重量引 15.8 / 正味 20.2 /
        //    単価 18.9 / 金額 27.3mm（合計 188.1mm＝この紙の内容幅とほぼ同じ）
        // 🔴 2026-09-18: 正味重量を 11 → 13% へ広げた（単価 10→9・金額 15→14 から回す）。
        //    <b>この列だけ太字</b>なので、同じ桁数でも総重量より広く要る。11% では
        //    「99,999.9箱4」が折り返し、<b>明細の行が背を伸ばして明細ブロックが
        //    {@code DETAIL_BLOCK_PT} を突き破り、フッター（備考・重量計・税込額計）ごと
        //    紙から落ちた</b>（{@code PdfServiceUnitSnapshotTest} が検出）。
        //    行高は minHeight＝下限でしかなく、中身が勝つ —— セルが折り返すと版面が崩れる。
        // ⚠️ <b>46 と 64 の累計境界は動かせない</b>。フッターの区切り（{@code fCols}）が
        //    そこに罫線を落としており、ずれると縦線が食い違う（PdfServicePaperInkGuardTest）。
        //    だから融通は 64〜100 の中（正味・単価・金額）だけで付ける。
        float[] cols = {25, 11, 10, 10, 8, 13, 9, 14};
        Table tbl = new Table(UnitValue.createPercentArray(cols))
                .useAllAvailableWidth().setMarginTop(-1f).setMarginBottom(0)
                .setBorder(BORDER_OUTER);

        // ⚠️ 以前はこの配列が固定で、販売でも「単価(税込)」と刷られていた。
        //    販売は外税なので単価も金額も税抜 — 紙の上で辻褄が合わなくなる。
        // ⚠️ 単位を見出しへ移す案は**Excel 原本の実測で取り下げた**: Excel は明細セル側が
        //    書式 0.0"kg"（＝kg つき・小数第1位で固定）、見出しは素の「総重量」だった。
        //    大王が何年も見てきたのはこちら。しかも「総重量(kg)」を入れるとダスト引の列(9%)に
        //    収まらず、見出し行が丸ごと 7.5pt へ縮んで**かえって見苦しくなる**（実測）。
        //    桁が縦に揃わない本当の原因は kg ではなく**小数桁数がバラバラ**なこと → fWtKg 側で直す。
        String[] headers = {"品名", "総重量", "空車重量", "ダスト引", "重量引", "正味重量",
                SlipPrintLabels.unitPriceHeader(isSale, SlipPrintLabels.priceBasis(data)), SlipPrintLabels.amountHeader(isSale, SlipPrintLabels.priceBasis(data))};
        for (int i = 0; i < headers.length; i++) {
            tbl.addHeaderCell(th(headers[i], font, CONTENT_W * cols[i] / 100f));
        }

        int cnt = data.getItems() != null ? data.getItems().size() : 0;
        int rowCount = detailRowCount(cnt);
        float rowH = detailRowHeight(rowCount);
        log.info("PDF明細(仕入): items count={}, rows={}, rowHeight={}pt", cnt, rowCount, rowH);
        if (cnt > 0) {
            var firstItem = data.getItems().get(0);
            log.info("PDF明細 item[0]: lineNo={}, product={}, net={}, amt={}",
                    firstItem.getLineNo(), firstItem.getProductName(), firstItem.getNetWeight(), firstItem.getAmount());
        }
        for (int i = 0; i < rowCount; i++) {
            if (i < cnt) {
                var it = data.getItems().get(i);
                // 「金額のみの調整行」(運賃・ダスト費の控除)は重量も単価も持たない。
                // 0 を並べると顧客に渡す紙に「0.0kg × ¥0 = ¥-3,000」と出て読めないので、
                // 重量・単価の欄は空白にし、品名と金額だけを載せる。
                boolean adjustmentRow = isAdjustmentRow(it);
                tbl.addCell(tdProduct(it.getProductName(), font, CONTENT_W * 0.25f).setMinHeight(rowH));
                tbl.addCell(td(adjustmentRow ? "" : fQuantity(it.getGrossWeight(), unitOf(it)), font, TextAlignment.RIGHT).setMinHeight(rowH));
                tbl.addCell(td(adjustmentRow ? "" : fQuantity(it.getEmptyWeight(), unitOf(it)), font, TextAlignment.RIGHT).setMinHeight(rowH));
                tbl.addCell(td(adjustmentRow ? "" : fQuantity(it.getDustDeduction(), unitOf(it)), font, TextAlignment.RIGHT).setMinHeight(rowH));
                tbl.addCell(td(adjustmentRow ? "" : fQuantity(it.getWeightDeduction(), unitOf(it)), font, TextAlignment.RIGHT).setMinHeight(rowH));
                tbl.addCell(tdBold(adjustmentRow ? "" : fQuantity(it.getNetWeight(), unitOf(it)), font, bold, TextAlignment.RIGHT).setMinHeight(rowH));
                tbl.addCell(td(adjustmentRow ? "" : fYen(it.getUnitPrice()) + SlipPrintLabels.modeSuffix(SlipPrintLabels.priceBasis(data), it.getPriceTaxMode()), font, TextAlignment.RIGHT).setMinHeight(rowH));
                tbl.addCell(tdBold(fYenAmt(it.getAmount()) + SlipPrintLabels.modeSuffix(SlipPrintLabels.priceBasis(data), it.getPriceTaxMode()), font, bold, TextAlignment.RIGHT).setMinHeight(rowH));
            } else {
                // 8 セル（品名・総重量・空車・ダスト引・重量引・正味・単価・金額）
                for (int j = 0; j < 8; j++) tbl.addCell(td("\u00A0", font, TextAlignment.RIGHT).setMinHeight(rowH));
            }
        }
        blocks.add(tbl);

        // 差し引きの説明文を刷るか（扣税）。🔴 <b>控えと本紙で同じ答え</b>になるよう、
        // 区画の旗ではなく最も厳しい条件から決める（canPrintDeductionNote の javadoc）
        boolean printDeductionNote = canPrintDeductionNote(font, data, cs, title);

        // ---- 5. フッター: 備考 + 重量計 + 税込額計 ----
        float remarksFs = remarksSizeFor(font, data, cs);
        // 列幅を明細テーブルと揃える。
        // ⚠️ コメントは以前から「揃える」と書いてあったが**揃っていなかった**: 47% は明細の
        //    どの縦線とも一致せず、最寄りの 44%（累積 4+28+12）から 16.9pt = 5.97mm ずれていた。
        //    76%（=4+28+12+11+9+12）だけが偶然一致。線が下まで通らない紙は必ず素人くさく見える。
        //
        // 🔴 **この3つの数は明細の縦線の集合からしか選べない。**
        //    明細 cols = {4,28,12,11,9,12,10,14} の累積 = 4 / 32 / 44 / 55 / 64 / 76 / 86 / 100。
        //    フッターの区切りは 44 と 64 に置いてあるので、どちらも上の縦線と一致し
        //    線が紙の下まで通る。変えるときも必ずこの集合の中から選ぶこと。
        // ⚠️ 32 → 20 / 24 → 36（大王裁定 2026-09-15、68-5）。実データ（伝票 12439・7品目満載）を
        //    刷って「重量計が広すぎ、中身の多い税込額計が窮屈」と判明した。重量計は
        //    たいてい "12,345.6kg" の1行、税込額計は販売なら税抜・消費税・合計の3行が入る。
        //    ⚠️ 重量計は単位が混ざると "99,999.9kg · 3.0本" と伸び、" · " で折り返す
        //    （quantityTotalParagraph）。狭めた分だけ折り返しが増え、フッターが縦に育つと
        //    99mm の崖から脚注が落ちる。幅を触ったら PdfServiceFooterNoteBudgetTest と
        //    PdfServiceUnitSnapshotTest・PdfServicePaperInkGuardTest を必ず通すこと。
        // ⚠️ フッターの区切りは<b>明細の縦線と一致させる</b>（PdfServicePaperInkGuardTest が実座標で見張る）。
        //    明細列の累積位置は {25,36,46,56,64,75,85,100}%。2026-09-18 に明細を 9→8 列へ
        //    組み替えた（No 廃止・重量引復活）ので、44 はどの縦線とも合わなくなった → 46 へ。
        float[] fCols = {46, 18, 36};
        Table footer = new Table(UnitValue.createPercentArray(fCols))
                .useAllAvailableWidth().setMarginTop(0).setMarginBottom(0)
                .setBorder(BORDER_OUTER);

        // 備考 (控のみ右側に収入印紙貼付枠 — 5万円以上の現金受取に印紙が要る日本の商習慣。
        //  出すか否かは呼出側が StampDutyRule で判定済み（この分岐は金額を見ない）。
        //  従来は脚注の文字だけで貼る場所の指定が無かった。備考は伝票で唯一
        //  慢性的に空いている領域なのでここへ。実物の印紙(17×23mm)は枠から
        //  はみ出すが、枠は「ここに貼る」の目印なので構わない)
        Cell remarksCell;
        if (stampDutyBox) {
            Table rem = new Table(UnitValue.createPercentArray(new float[]{72, 28}))
                    .useAllAvailableWidth().setMarginTop(0).setMarginBottom(0);
            rem.addCell(new Cell().setBorder(Border.NO_BORDER).setPadding(0)
                    .add(remarksLabel(data, font))
                    .add(new Paragraph(nn(printedRemarks(data, printDeductionNote))).setFont(font)
                            .setFontSize(remarksFs)
                            .setMarginTop(0).setMarginBottom(0).setFixedLeading(remarksFs * TIGHT_LEADING)));
            rem.addCell(new Cell()
                    .setBorder(new com.itextpdf.layout.borders.DashedBorder(0.75f))
                    .setPadding(1f)
                    .setVerticalAlignment(VerticalAlignment.MIDDLE)
                    .add(new Paragraph("収入印紙\n(5万円以上)").setFont(font).setFontSize(FS_NOTE)
                            .setFontColor(GRAY_TEXT)
                            .setTextAlignment(TextAlignment.CENTER)
                            .setMarginTop(0).setMarginBottom(0).setMultipliedLeading(1.2f)));
            remarksCell = new Cell().setBorder(BORDER).setPadding(1.5f)
                    .setVerticalAlignment(VerticalAlignment.TOP).add(rem);
        } else {
            remarksCell = new Cell()
                    .add(remarksLabel(data, font))
                    .add(new Paragraph(nn(printedRemarks(data, printDeductionNote))).setFont(font)
                            .setFontSize(remarksFs)
                            .setMarginTop(0).setMarginBottom(0).setFixedLeading(remarksFs * TIGHT_LEADING))
                    .setBorder(BORDER).setPadding(1.5f)
                    .setVerticalAlignment(VerticalAlignment.TOP);
        }
        footer.addCell(remarksCell);

        // 重量計 (ラベル左上 + 値右下)
        Cell wtCell = new Cell().setBorder(BORDER).setPadding(1f);
        String wtVal = fQuantityTotals(data);
        log.info("PDF重量計値: [{}]", wtVal);
        wtCell.add(new Paragraph("重量計").setFont(font).setFontSize(FS_WT_LBL)
                .setMarginTop(0).setMarginBottom(0)
                .setTextAlignment(TextAlignment.LEFT));
        // 欄の内容幅 = 欄の幅 − padding(1pt×2) − 枠線(0.4pt×2)。
        wtCell.add(quantityTotalParagraph(wtVal, font, CONTENT_W * fCols[1] / 100f - 2.8f));
        footer.addCell(wtCell);

        // 税込額計 (1セルに統合、コンパクト)
        Cell taxCell = new Cell().setBorder(BORDER).setPadding(0.5f)
                .setVerticalAlignment(VerticalAlignment.MIDDLE);

        // 内部テーブル (border なし、パディング最小)
        Table taxInner = new Table(UnitValue.createPercentArray(new float[]{45, 55}))
                .useAllAvailableWidth().setMarginTop(0).setMarginBottom(0);

        // ⚠️ 販売(外税)は「税抜合計 → 消費税 → 税込合計」の3行にする。
        //    以前は仕入と同じ2行で、しかも単価が「税込」と刷られていたため、
        //    買主が明細を足しても下の合計にならなかった（2026-08-17 大王の指摘）。
        //    仕入(内税)は従来どおり2行 — 明細の和がそのまま税込額計になるので足りている。
        if (isSale) {
            taxInner.addCell(taxLabelCell(SlipPrintLabels.subtotalLabel(), font, FS_TAX_LBL));
            taxInner.addCell(taxValueCell(data.getTotalAmountBeforeTax(), font, bold, FS_TAX_VAL, false));
        }

        // 消費税の行。⚠️ 税率はリテラルではなく伝票の実値。8% の取引は実在する（大王 2026-08-17）
        taxInner.addCell(taxLabelCell(
                SlipPrintLabels.taxLabel(isSale, data.getTaxRate()), font, FS_TAX_LBL));
        taxInner.addCell(taxValueCell(data.getTaxAmount(), font, bold, FS_TAX_VAL, false));

        // 情報未提供の差し引き（扣税・裁定 60-3 / 64-0）。引いた伝票だけ 1 行増える。
        // 🔴 明細行にはしない —— 明細は固定 7 行の器で 8 行目が無く、満載の伝票で黙って消える。
        // 🔴 底色は付けない。強調は文字そのもの（赤・小さめ）で行う（裁定 68-5）。
        String adjustment = SlipPrintLabels.adjustmentLine(
                data.getDeductionAmount(), data.getTaxAmount(), data.getTransitionalRate());
        if (adjustment != null) {
            taxInner.addCell(new Cell(1, 2).setBorder(Border.NO_BORDER)
                    .setPadding(0).setPaddingRight(1f)
                    .add(new Paragraph(adjustment).setFont(font).setFontSize(FS_NOTE)
                            .setFontColor(ADJUST_RED)
                            .setMarginTop(0).setMarginBottom(0).setMultipliedLeading(1f)
                            .setTextAlignment(TextAlignment.RIGHT)));
        }

        // 合計の行（いちばん目立たせる）
        taxInner.addCell(taxLabelCell(SlipPrintLabels.totalLabel(isSale), font, FS_TOTAL_LBL));
        taxInner.addCell(taxValueCell(data.getTotalAmount(), font, bold, FS_TOTAL_VAL, true));

        taxCell.add(taxInner);
        footer.addCell(taxCell);

        // ---- 6. フッター注記の判定 ----
        String noteText = null;
        if (showSignature) {
            // 🔴 セクション1（控）には脚注を刷らない — 2026-09-18 大王裁定。
            //    ここには「※5万円以上、印紙代:200円はお客様のご負担となります。」が出ていたが、
            //    <b>その 8.5pt が明細の行高を旧版（14.5pt）まで戻せない唯一の原因</b>だった。
            //    大王が実紙を見て「明細が窄い」と判断し、この 1 行と引き換えにすると決めた。
            //    ⚠️ 収入印紙の<b>枠</b>（貼る場所を示す点線）は foot に残っている。消したのは
            //    負担を知らせる文言だけ。戻すなら行高 14.5 → 13.0 へ下げる必要がある。
            noteText = null;
        } else {
            // セクション2: 仕入伝票 — 常に表示
            if (footerNote != null && !footerNote.isEmpty()) {
                noteText = footerNote;
            }
        }

        blocks.add(footer);

        // ---- 7. フッター注記 — footerテーブル直下に流し込み ----
        if (noteText != null) {
            blocks.add(new Paragraph(noteText).setFont(font).setFontSize(FS_NOTE)
                    .setFontColor(GRAY_TEXT).setMarginTop(1f).setMarginBottom(0)
                    .setFixedLeading(FS_NOTE * TIGHT_LEADING));
        }

        // ---- 8. 控えだけ上端を下げる（中身が収まる範囲で） ----
        float topInsetPt = fittedTopInsetPt(pdfCanvas, new Rectangle(x, y, w, contentH), font, blocks,
                maxTopInsetPt, data, title);

        // ---- 0. 印鑑を背景レイヤーに描画（テキストの下＝文字より先に描く） ----
        // 全セクション統一（タイトル右側に重なる位置）。控えは上を下げたぶん朱印も下げる
        drawStampBackground(pdfCanvas, stampData, sectionBottom, STAMP_OFFSET_MM + topInsetPt / MM);
        drawTestWatermark(pdfCanvas, bold, data, sectionBottom);

        Canvas canvas = new Canvas(pdfCanvas, new Rectangle(x, y, w, contentH - topInsetPt));
        canvas.setFont(font);
        for (IBlockElement block : blocks) canvas.add(block);

        warnIfOverflowed(canvas, data, title);
        canvas.close();
    }

    /**
     * 要素を<b>描かずに</b>この矩形へ組んでみて、全部収まるかを返す。
     *
     * <p>判定は本番の描画と同じ物差し（{@link #warnIfOverflowed} の {@code Property.FULL}）。
     * 要素の高さを 1 つずつ測って足す作りは<b>実測で 5pt 甘かった</b>（表どうしの罫線の重なり等を
     * 再現できない）ので採らない。{@code immediateFlush=false} の Canvas は組むだけで描かず、
     * close しなければ紙には何も出ない。</p>
     *
     * <p>⚠️ 「ごサイン」枠の {@link SignatureCellRenderer} も描画時にしか絵を置かないので、
     * ここで組んでも署名は出ない（iText は組むたびに新しい renderer を作る —
     * {@code getNextRenderer} の注記）。</p>
     */
    /**
     * 上端を下げる量(pt)。<b>中身が区画に収まる範囲で</b> {@code maxTopInsetPt} まで下げる
     * （控え {@link #CONTROL_COPY_TOP_INSET_PT}・計量票 {@link #WEIGHT_TICKET_TOP_INSET_PT}）。
     * 収まらない伝票（明細 7 行・長い備考など）は、収まる最大の量へ二分探索で絞る。
     */
    private float fittedTopInsetPt(PdfCanvas pdfCanvas, Rectangle area, PdfFont font, List<IBlockElement> blocks,
                                   float maxTopInsetPt, SlipPrintDTO data, String title) {
        if (maxTopInsetPt <= 0f) return 0f;
        float x = area.getX(), y = area.getY(), w = area.getWidth(), contentH = area.getHeight();
        if (fits(pdfCanvas, new Rectangle(x, y, w, contentH - maxTopInsetPt), font, blocks)) return maxTopInsetPt;
        // 収まる最大の下げ幅を二分探索（6 回で上限 11.3pt を 0.2pt まで絞る）
        float lo = 0f, hi = maxTopInsetPt;
        for (int i = 0; i < 6; i++) {
            float mid = (lo + hi) / 2f;
            if (fits(pdfCanvas, new Rectangle(x, y, w, contentH - mid), font, blocks)) lo = mid; else hi = mid;
        }
        log.info("{} の上端の下げ幅を {}pt に抑えた（この伝票は中身が高く、{}pt 下げると紙から落ちるため）: slipNo={}",
                title, lo, maxTopInsetPt, data.getSlipNo());
        return lo;
    }

    private static boolean fits(PdfCanvas pdfCanvas, Rectangle area, PdfFont font, List<IBlockElement> blocks) {
        Canvas probe = new Canvas(pdfCanvas, area, false);
        probe.setFont(font);
        for (IBlockElement block : blocks) {
            probe.add(block);
            if (Boolean.TRUE.equals(probe.getRenderer().<Boolean>getProperty(Property.FULL))) return false;
        }
        return true;
    }

    // ====================================================================
    //  計量票セクション
    // ====================================================================

    private void renderWeightTicket(PdfCanvas pdfCanvas, PdfDocument pdfDoc,
                                     PdfFont font, PdfFont bold, PdfImageXObject stampData,
                                     SlipPrintDTO data, CompanySettings cs,
                                     float sectionBottom, boolean isSale) {

        float x = PAD_LEFT;
        float y = sectionBottom + PAD_BOTTOM;
        float w = CONTENT_W;
        float contentH = SECTION_H - PAD_TOP - PAD_BOTTOM;

        String wtTitle = cs.getWeightTicketTitle() != null ? cs.getWeightTicketTitle() : "計量票";

        // 中身は先に組み、上端をどれだけ下げられるか測ってから 1 枚の Canvas へ流す（WEIGHT_TICKET_TOP_INSET_PT）
        List<IBlockElement> blocks = new ArrayList<>();

        // ---- 1. タイトル行 + 会社情報 (companyTopPad=0pt → 上詰め) ----
        blocks.add(buildTitleRow(wtTitle, cs, font, 0f, stampData != null, null));

        // ---- 2. 顧客名（案B — 2026-08-18 大王が視覚草稿を見て裁定）----
        blocks.add(buildCustomerNameBlock(data, font, isSale, cs, wtTitle, stampData != null));

        // ---- 3. ヘッダー情報テーブル ----
        blocks.add(buildHeaderTable(data, font, bold, false));

        // ---- 4. 明細テーブル (6列 — 単価・金額なし) ----
        // v2: 仕入側と同じく重量引列を廃止（ダスト引へ合算）。品名 25→37%
        // 2026-09-18: 仕入側と同じく重量引を独立列へ戻した（7 列）
        // No 列は仕入側と同じく廃止（2026-09-18 裁定）
        float[] cols = {34, 14, 13, 12, 10, 17};
        Table tbl = new Table(UnitValue.createPercentArray(cols))
                .useAllAvailableWidth().setMarginTop(-1f).setMarginBottom(0)
                .setBorder(BORDER_OUTER);

        String[] headers = {"品名", "総重量", "空車重量", "ダスト引", "重量引", "正味重量"};
        for (int i = 0; i < headers.length; i++) {
            tbl.addHeaderCell(th(headers[i], font, CONTENT_W * cols[i] / 100f));
        }

        int cnt = data.getItems() != null ? data.getItems().size() : 0;
        int rowCount = detailRowCount(cnt);
        float rowH = detailRowHeight(rowCount);
        for (int i = 0; i < rowCount; i++) {
            if (i < cnt) {
                var it = data.getItems().get(i);
                tbl.addCell(tdProduct(it.getProductName(), font, CONTENT_W * 0.34f).setMinHeight(rowH));
                tbl.addCell(td(fQuantity(it.getGrossWeight(), unitOf(it)), font, TextAlignment.RIGHT).setMinHeight(rowH));
                tbl.addCell(td(fQuantity(it.getEmptyWeight(), unitOf(it)), font, TextAlignment.RIGHT).setMinHeight(rowH));
                tbl.addCell(td(fQuantity(it.getDustDeduction(), unitOf(it)), font, TextAlignment.RIGHT).setMinHeight(rowH));
                tbl.addCell(td(fQuantity(it.getWeightDeduction(), unitOf(it)), font, TextAlignment.RIGHT).setMinHeight(rowH));
                tbl.addCell(tdBold(fQuantity(it.getNetWeight(), unitOf(it)), font, bold, TextAlignment.RIGHT).setMinHeight(rowH));
            } else {
                for (int j = 0; j < 6; j++) tbl.addCell(td("\u00A0", font, TextAlignment.RIGHT).setMinHeight(rowH));
            }
        }
        blocks.add(tbl);

        // ---- 5. フッター: 備考 + 重量計 ----
        float remarksFs = remarksSizeFor(font, data, cs);
        // 列幅を明細テーブルと揃える（明細の累積は 5+37+14 = 56%）。
        // ⚠️ 以前は 58% で、明細の 56% から 11.3pt = 3.98mm ずれていた。
        Table footer = new Table(UnitValue.createPercentArray(new float[]{56, 44}))
                .useAllAvailableWidth().setMarginTop(0).setMarginBottom(0)
                .setBorder(BORDER_OUTER);

        footer.addCell(new Cell()
                .add(new Paragraph("【備考】").setFont(font).setFontSize(FS_REMARK_LBL)
                        .setMarginTop(0).setMarginBottom(0.5f))
                .add(new Paragraph(nn(data.getRemarks())).setFont(font)
                        .setFontSize(remarksFs)
                        .setMarginTop(0).setMarginBottom(0).setFixedLeading(remarksFs * TIGHT_LEADING))
                .setBorder(BORDER).setPadding(1.5f)
                .setVerticalAlignment(VerticalAlignment.TOP));

        // 重量計 (ラベル左上 + 値右下 — 上2連と統一)
        Cell wtCell3 = new Cell().setBorder(BORDER).setPadding(1f);
        wtCell3.add(new Paragraph("重量計").setFont(font).setFontSize(FS_WT_LBL)
                .setMarginTop(0).setMarginBottom(0)
                .setTextAlignment(TextAlignment.LEFT));
        String wtVal3 = fQuantityTotals(data);
        wtCell3.add(quantityTotalParagraph(wtVal3, font, CONTENT_W * 0.46f - 2.8f));
        footer.addCell(wtCell3);

        blocks.add(footer);

        // ---- 6. 上端を下げる（中身が収まる範囲で） ----
        float topInsetPt = fittedTopInsetPt(pdfCanvas, new Rectangle(x, y, w, contentH), font, blocks,
                WEIGHT_TICKET_TOP_INSET_PT, data, wtTitle);

        // ---- 0. 印鑑を背景レイヤーに描画（テキストの下＝文字より先に描く） ----
        // 全セクション統一（タイトル右側に重なる位置）。上を下げたぶん朱印も下げる
        drawStampBackground(pdfCanvas, stampData, sectionBottom, STAMP_OFFSET_MM + topInsetPt / MM);
        drawTestWatermark(pdfCanvas, bold, data, sectionBottom);

        Canvas canvas = new Canvas(pdfCanvas, new Rectangle(x, y, w, contentH - topInsetPt));
        canvas.setFont(font);
        for (IBlockElement block : blocks) canvas.add(block);

        warnIfOverflowed(canvas, data, wtTitle);
        canvas.close();
    }

    // ====================================================================
    //  タイトル行 — HTML: <spacer 60px> <title center> <company right>
    // ====================================================================

    /**
     * 宛名ブロック — 名前 ＋ 敬称 ＋ その下の一本線。
     *
     * <p><b>なぜ作り直したか。</b> 大王が実物を見て「顧客名の位置が下すぎる・小さい」と指摘
     * （2026-08-17）。実測すると印象ではなく事実だった:
     * 名前の字面下端から直下の罫線まで <b>0.16mm</b>、一方で頭上には <b>16.9mm</b> の白紙。
     * 名前は標題と表の隙間の <b>87% 下</b>に置かれ、紙の上では「表の見出し」に見えていた。</p>
     *
     * <p><b>なぜ枠を作らないか。</b> Excel 原本の宛名は四辺の枠つき（{@code B3:O3} 結合・
     * 名前は枠の右端・「様」は枠の外）で、大王は何年もこれを見てきた。
     * 2案（枠を戻す／枠をやめて字を大きくし余白で見せる）を図で見せ、
     * <b>大王は後者を選んだ</b>。枠でなく余白と字号で格を出す、現代の請求書の作法。</p>
     *
     * <p>⚠️ <b>名前は全幅のまま置く。</b> 標題行の 33% 列へ入れると幅が 186pt に落ち、
     * 本番の実顧客名 2,945 種のうち <b>17.4%(512名) が縮小・19名は末尾切り捨て</b>になる
     * （顧客CSV走査で実測）。渡す相手の名前を切るのは、位置がずれるより重い。</p>
     *
     * <p>⚠️ <b>字号の上限は 16pt。</b> 18pt にすると最長級の実顧客名が敬称込み約 553pt となり、
     * 印章の左端 {@code STAMP_X}(517.4pt) を越えて<b>朱印の下へ潜る</b>。
     * 越えそうな名前は {@code FS_CUST_MIN} まで落として必ず 1 行に収める
     * （この衝突を見張るテストは元々1本も無かったので、下の測定具で固定した）。</p>
     *
     * <p>⚠️ <b>登録番号は省かない。紙が詰まった伝票は先に客名を縮める（裁定 74・大王 2026-11-05 問答卡）。</b>
     * 番号を足すことだけが理由で {@code pullUp}（標題横の空白へ持ち上げる配置）が
     * {@code pulldown}（標題の下へ落ちる配置、+{@link FooterNoteBudget#PULLDOWN_EXTRA_PT}pt）
     * へ転じるとき、その伝票の紙に実際にその余裕があるかを {@link FooterNoteBudget} で見積る。
     * 無ければ標題の横に収まるまで客名を縮める（最小 {@code FS_CUST_COMPANY_MIN}・脚注は絶対に落とさない）。
     * 🔴 <b>印刷済みの伝票は変えない</b>: 控えは DTO で再印刷は組み直しなので、旗
     * {@link SlipPrintDTO#getKeepRegistrationByShrinkingName()} の無い旧い控えは旧い組版
     * （09-03「紙が詰まった伝票だけ番号を省く・顧客名は 16pt」）のまま刷る。</p>
     */
    private Div buildCustomerNameBlock(SlipPrintDTO data, PdfFont font, boolean isSale,
                                       CompanySettings cs, String title, boolean hasStamp) {
        SlipPrintLabels.PrintedCustomerName printed = SlipPrintLabels.printedCustomerName(
                data.getCustomerName(), data.getCustomerInvoiceRegistration(), isSale);
        String name = printed.name();
        String honorific = SlipPrintLabels.honorific(isSale);
        // 番号は「（」+番号+「）」で名前と敬称の間に置く。無ければ空文字（＝従来どおり）。
        String suffix = printed.registration() != null ? "（" + printed.registration() + "）" : "";
        // 法人の便の担当者（大王 2026-09-26 15:3x「社名の後ろ・同じ行に小字」）。行を増やさない ——
        // 下へ 1 行足すと 7 行・備考 2 行・登録番号付きで第 2 区画の価格注記が落ちる（草稿で実測）
        String contactText = contactText(data);

        // 持ち上げてよいのは「標題の墨に届かない名前」だけ。標題列は 37% から始まる。
        float pulledUpAvail = CONTENT_W * 0.37f - 4f;
        // 標題行の下に置くなら全幅使えるが、朱印の手前では必ず止める。
        float belowAvail = STAMP_X - PAD_LEFT - 6f;

        // 🔴 裁定 74: これから刷る紙は番号を省かず客名を縮める。旗の無い旧い控えは下の 2 か所で旧い組版のまま。
        boolean keepRegistration = !suffix.isEmpty()
                && Boolean.TRUE.equals(data.getKeepRegistrationByShrinkingName());
        // 0 以外なら、番号を残すために標題の横へ縮めて収めた客名の字号。
        float shrunkToStayUp = 0f;

        // ⚠️ 縦の関所（大王裁定 2026-09-03・裁定 74 で「番号を省く」→「客名を縮める」へ）。
        //    番号を足すことだけが理由で pullUp → pulldown へ転じる（＝この伝票は本来
        //    標題横の空白に収まる名前なのに、番号を付けたせいで標題の下へ落ちて
        //    +PULLDOWN_EXTRA_PT を新たに食う）ときだけ判定する。名前だけで元々
        //    pulldown になる伝票（LONGEST 級）は、番号の有無に関わらず同じ縦を使うので
        //    ここでは対象にしない（そちらは既存の横方向の関所が見る）。
        if (!suffix.isEmpty()) {
            boolean pullUpWithoutSuffix = nameBlockWidth(font, name, "", honorific, contactText, FS_CUST) <= pulledUpAvail;
            boolean pullUpWithSuffix = nameBlockWidth(font, name, suffix, honorific, contactText, FS_CUST) <= pulledUpAvail;
            if (pullUpWithoutSuffix && !pullUpWithSuffix) {
                boolean stampDutyBoxApplies = stampDutyBoxApplies(data);
                boolean hasStampNow = hasStampConfigured(cs);
                float shortfallNow = stampShortfallPt(title, cs, font, hasStampNow,
                        custBlockHeightPt(FS_CUST, CUST_MARGIN_TOP));
                float slack = FooterNoteBudget.estimateSlackPt(font,
                        data.getItems() == null ? 0 : data.getItems().size(),
                        printedRemarks(data, hasDeduction(data) && canPrintDeductionNote(font, data, cs, title)),
                        companyInfoLines(cs, font, hasStampNow,
                                companyInfoSize(cs, font, hasStampNow)).size(),
                        stampDutyBoxApplies, shortfallNow);
                if (!FooterNoteBudget.canAffordPulldown(slack,
                        pulldownExtraPt(title, cs, font, hasStamp, FS_CUST))) {
                    if (keepRegistration) {
                        // 足りない分だけ縮める（標題の下へ落ちないので縦は 1pt も増えない）。
                        // ここへ来る名前は 16pt で番号なしなら標題の横に収まる ＝ 9pt なら番号を足しても収まる。
                        float fit = FS_CUST;
                        while (fit > FS_CUST_COMPANY_MIN
                                && nameBlockWidth(font, name, suffix, honorific, contactText, fit) > pulledUpAvail) {
                            fit -= 0.25f;
                        }
                        if (nameBlockWidth(font, name, suffix, honorific, contactText, fit) <= pulledUpAvail) {
                            shrunkToStayUp = fit;
                        }
                    } else {
                        // ⚠️ ERROR ではなく INFO。これは<b>裁定どおりに働いた</b>結果であって
                        //    異常ではない（「紙が詰まった伝票だけ番号を省く」）。ERROR にすると
                        //    3区画ぶん × 該当する伝票ごとに出て、本物の異常
                        //    （warnIfOverflowed の「収まらず」）がその中に埋もれる。
                        log.info("宛名の登録番号を省いた（この伝票の紙面には標題の下へ落ちる"
                                        + "余裕が無いため）: slipNo={} 見積り余白={}pt",
                                data.getSlipNo(), slack);
                        suffix = "";
                    }
                }
            }
        }

        boolean pullUp = shrunkToStayUp > 0f
                || nameBlockWidth(font, name, suffix, honorific, contactText, FS_CUST) <= pulledUpAvail;
        float size = shrunkToStayUp > 0f ? shrunkToStayUp : FS_CUST;

        // ⚠️ <b>ここに「詰まっていたら名前を縮めて持ち上げる」を置いていた（2026-09-17）</b>。
        //    長い名前の pulldown が 11pt を食い、脚注が 99mm の崖から落ちていたため。
        //    <b>翌日に撤去した</b> —— 同じ日の別便が標題を上げて {@code CUST_MARGIN_TOP_LONG} を
        //    5 → 2 にし、pulldown の代価が 8pt へ下がって<b>根元が直った</b>。
        //    実測（2026-09-18・全角 4〜24 字 × 印章あり/なし・陽性対照つき）: 縮めを外しても
        //    脚注は落ちない。その後さらに別便で {@code BASE_SLACK_PT} が 24.2 まで増えた。
        //    一度も効かない護りは「二重に守っている」という誤った安心だけを残すので消した。
        //    しかも縮めが居ると、版面を旧値へ戻しても
        //    {@code PdfServiceDeductionTest#aLongCustomerNameNeverCostsTheFooterNote} が
        //    赤くならない —— <b>護りが護衛を黙らせていた</b>（消した今は赤くなる）。
        //    🔴 大王の裁定（2026-09-03）どおり<b>顧客名は 16pt のまま</b>へ戻した。
        //    （11-05 裁定 74 の例外は「番号が理由で紙が足りないとき」だけで、上の関所が持つ。）
        if (!pullUp) {
            while (size > FS_CUST_MIN && nameBlockWidth(font, name, suffix, honorific, contactText, size) > belowAvail) {
                size -= 0.5f;
            }
        }

        // ⚠️ 縮めても収まらないとき（FS_CUST_MIN まで落ちても belowAvail を超える）は、
        //    裁定 74 の紙なら番号を残して 9pt まで縮める。それでも朱印に潜る名前だけ、紙が壊れるより
        //    番号を落として名前だけ刷る（本番の番号持ち顧客 1,031 人の最長は 28 字で届かない・11-06 実測）。
        // 🔴 最小の字号でも朱印の手前に収まらないなら、<b>担当者を先に諦める</b>（登録番号は税の書類の項目・担当者は添え書き）
        if (!contactText.isEmpty() && !pullUp
                && nameBlockWidth(font, name, suffix, honorific, contactText, size) > belowAvail) {
            log.warn("宛名に担当者を収められなかったため担当者を省いた: slipNo={} 名前長={}",
                    data.getSlipNo(), name.length());
            contactText = "";
            pullUp = nameBlockWidth(font, name, suffix, honorific, contactText, FS_CUST) <= pulledUpAvail;
            size = FS_CUST;
            if (!pullUp) {
                while (size > FS_CUST_MIN && nameBlockWidth(font, name, suffix, honorific, contactText, size) > belowAvail) {
                    size -= 0.5f;
                }
            }
        }

        if (keepRegistration && !pullUp) {
            float fit = size;
            while (fit > FS_CUST_COMPANY_MIN
                    && nameBlockWidth(font, name, suffix, honorific, contactText, fit) > belowAvail) {
                fit -= 0.25f;
            }
            if (nameBlockWidth(font, name, suffix, honorific, contactText, fit) <= belowAvail) {
                size = fit;
            }
        }
        if (!suffix.isEmpty() && !pullUp
                && nameBlockWidth(font, name, suffix, honorific, contactText, size) > belowAvail) {
            log.error("宛名に登録番号を収められなかったため番号を省いた: slipNo={} 名前長={}",
                    data.getSlipNo(), name.length());
            suffix = "";
            pullUp = nameBlockWidth(font, name, suffix, honorific, contactText, FS_CUST) <= pulledUpAvail;
            size = FS_CUST;
            if (!pullUp) {
                while (size > FS_CUST_MIN && nameBlockWidth(font, name, suffix, honorific, contactText, size) > belowAvail) {
                    size -= 0.5f;
                }
            }
        }

        // ---- 会社情報の列との衝突（2026-09-27）----
        // 🔴 標題の下へ落ちた宛名は CUST_MARGIN_TOP_LONG（−3.5pt）で持ち上げてあり、会社情報ブロックの下端より
        //    上から始まる。長い法人名＋登録番号は右端が会社情報の列（COMPANY_COL_X）を越え、番号と「様」が
        //    営業時間の行へ食い込んでいた（改前から・大王の実紙の指摘を 0 経由）。縦の余白は無い紙なので
        //    （下げると第 2 段の価格注記が落ちた・実測）、横だけで収める:
        //    ① 番号・敬称・担当者を縮める（下限 6.5pt＝会社情報の下限）
        //    ② それでも越えるなら<b>顧客名を縮める</b> —— 大王 2026-09-27 問答卡「登録番号一定要印，改成缩小客户名」。
        //       09-03「顧客名は 16pt のまま」の例外で、会社情報に重なる長い宛名のときだけ。<b>番号は省かない</b>
        float smallSize = honorificSize(size);
        if (!pullUp) {
            float limit = COMPANY_COL_X - PAD_LEFT - 2f;
            while (smallSize > FS_CUST_SUFFIX_MIN
                    && nameBlockWidth(font, name, suffix, honorific, contactText, size, smallSize) > limit) {
                smallSize -= 0.25f;
            }
            while (size > FS_CUST_COMPANY_MIN
                    && nameBlockWidth(font, name, suffix, honorific, contactText, size, smallSize) > limit) {
                size -= 0.25f;
            }
            smallSize = Math.min(smallSize, honorificSize(size));
            if (nameBlockWidth(font, name, suffix, honorific, contactText, size, smallSize) > limit) {
                log.warn("宛名が会社情報と重なる（顧客名を {}pt まで縮めても収まらない）: slipNo={} 名前長={}",
                        FS_CUST_COMPANY_MIN, data.getSlipNo(), name.length());
            }
        }

        // 宛名ブロックが実際に占める高さ。朱印との距離を測るのに使う。
        float marginTop = pullUp ? CUST_MARGIN_TOP : CUST_MARGIN_TOP_LONG;
        float custBlockH = size * CUST_LEADING + CUST_RULE_GAP + CUST_MARGIN_BOTTOM + marginTop;
        // 🔴 朱印は絶対座標・表は流し込みなので、上が縮むと表が朱印の下へ潜る（2026-09-17 の事故）。
        //    足りない分をここで足す。足りていれば 0 なので通常の伝票に無駄な空きは出ない。
        float shortfall = stampShortfallPt(title, cs, font, hasStamp, custBlockH);

        // ⚠️ 不足分は宛名の<b>上</b>へ足す。下（CUST_MARGIN_BOTTOM）へ足すと、大王が 2mm と
        //    決めた「下線と表の間」がその分だけ広がってしまう（実測で 4mm になった）。
        //    足りていないのは標題行の高さなので、宛名ブロックごと下へ送るのが正しい。
        Div block = new Div()
                .setMarginTop(marginTop + shortfall)
                .setMarginBottom(CUST_MARGIN_BOTTOM);

        Paragraph nameLine = new Paragraph()
                .add(new Text(name).setFont(font).setFontSize(size));
        if (!suffix.isEmpty()) {
            // 番号は補助情報であり、名前と同じ大きさで張り合わない — 敬称と同じ字号(0.75倍)。
            nameLine.add(new Text(suffix).setFont(font).setFontSize(smallSize));
        }
        nameLine.add(new Text(honorific).setFont(font).setFontSize(smallSize));
        if (!contactText.isEmpty()) {
            nameLine.add(new Text(contactText).setFont(font).setFontSize(contactSizeFor(size, smallSize)));
        }
        block.add(nameLine
                // ⚠️ 行送りは**固定**にする。Noto CJK の既定は 1.448em（hhea asc1160/desc-288）で、
                //    16pt なら行箱が 23.17pt になるが、和字の実際の字面は約 1.0em = 16pt しかない。
                //    差の 7pt は欧文の記号のために確保された空間で、この1行には要らない。
                //    99mm の縦予算はこの紙で最も希少な資源なので、ここは返す
                //    （返さないと最悪ケースで脚注が崖から落ちる — 実測で確認済み）。
                .setFixedLeading(size * CUST_LEADING)
                .setMarginTop(0).setMarginBottom(CUST_RULE_GAP));

        // 一本線。Excel の宛名枠と同じ 62% 幅で、表の全幅罫線とは別物だと目に伝える。
        // ⚠️ Paragraph の下罫線ではなく別要素にしてある — 罫線を名前と同じ箱に付けると
        //    箱幅を 62% に縛ることになり、長い名前が折り返して行が育つ。
        // 罫線の幅。既定は Excel の宛名枠と同じ 62% だが、⚠️ **名前がそれより長いときは
        // 名前に合わせて伸ばす** — でないと線が名前の途中でぷつりと切れる
        // （実測: 28文字の実顧客で「…１１０２１７８」の下だけ線が無い状態になった）。
        float rulePct = Math.min(100f, Math.max(CUST_RULE_WIDTH_PCT,
                (nameBlockWidth(font, name, suffix, honorific, contactText, size, smallSize) + 6f) / CONTENT_W * 100f));
        Table rule = new Table(UnitValue.createPercentArray(
                        new float[]{rulePct, Math.max(0.01f, 100f - rulePct)}))
                .useAllAvailableWidth().setMarginTop(0).setMarginBottom(0);
        rule.addCell(new Cell().setBorder(Border.NO_BORDER).setBorderBottom(BORDER_CUST_RULE)
                .setPadding(0).setMinHeight(0.2f));
        rule.addCell(new Cell().setBorder(Border.NO_BORDER).setPadding(0).setMinHeight(0.2f));
        block.add(rule);

        return block;
    }

    /**
     * 「登録番号を足すと宛名が標題の下へ落ちる（pulldown）」ときに、その伝票の紙が
     * 実際に pulldown 分の縦を吸収できるかを見積る純関数（大王裁定 2026-09-03）。
     *
     * <h2>裁定の中身</h2>
     * <p>脚注（印紙代／価格に疑問）は絶対に紙から落とさない。吸収できない伝票は、
     * 裁定 74（2026-11-05）以降の紙なら客名を縮めて標題の横に残し、番号も刷る。
     * 裁定前に刷った控えの再印刷だけ、当時の「紙が詰まった伝票だけ番号を省く・顧客名は 16pt」のまま。</p>
     *
     * <h2>見積りの根拠（2026-09-03、{@code PdfLayoutProbe} で実測）</h2>
     * <p><b>基準余白 {@link #BASE_SLACK_PT} = 15.68pt。</b>
     * 明細1行（短い品名）・備考なし・会社にも顧客にも登録番号が無い状態で、
     * 控え（仕入伝票(控)）区画の脚注（印紙代）の描画開始位置から 99mm セクション下端
     * （{@code PAD_BOTTOM} 込み）までの距離。</p>
     *
     * <p><b>品目数は寄与しない。</b> {@link PdfService#tdProduct} は品名を折り返さず
     * 縮小・切詰めで対応する設計（そのJavadoc参照: 「行高が恒定→3連の総高さが恒定→
     * 脚注の居場所が常に確保される」）なので、明細が1行でも最大行数でも
     * 表の高さは変わらない。実測（1行 vs 7行、同一品名）でも脚注の位置は1ptも動かなかった。
     * {@code itemCount} 引数は今の計算には効かないが、将来 {@code tdProduct} が
     * 折返しを許すよう変われば見直しが要る——というその注意書きとして残してある。</p>
     *
     * <p><b>備考は {@link #FREE_REMARKS_LINES}(2) 行まで無料。</b> 備考セルは同じ行にある
     * 重量計・税込計セル（常に2行構成で描かれる）より低い間は、行全体の高さに影響しない。
     * 実測: 備考を2行まで伸ばしても脚注の位置は不変、3行目から動き始めた
     * （実測コストは1行あたり約7.9ptだが、見積りは既存定数 {@code FS_REMARK×TIGHT_LEADING}
     * (9.375pt) をそのまま使う——安全側に倒すため、実測値へ甘く寄せない）。</p>
     *
     * <p><b>会社情報ブロックは1行あたり {@link #COMPANY_INFO_LINE_COST_PT}(9.88pt)。</b>
     * 行数は {@code companyInfoLines()} に<b>数えさせる</b>（描画と同じ実装）。
     * ⚠️ 2026-09-03 の査読まで、ここは「会社の登録番号があれば1行」という<b>定数</b>だった。
     * 行を増やす要因はもう一つあり——<b>印章</b>があると折返し幅が 208.71pt → 145.04pt へ縮み、
     * 本番の TEL＋営業時間(175.93pt) がそれだけで2行に割れる——見落としていた。
     * 今の本番（印章あり・会社の登録番号は空。2026-09-03 SSM 実測 stamp_image 88,514 byte）は
     * 会社情報が5行なので、旧式では余白を 9.88pt 多く見積り、
     * <b>顧客の登録番号を刷った伝票から脚注が実際に落ちていた</b>
     * （{@code PdfServiceFooterNoteSurvivalTest#notesSurviveWithStampAndCustomerRegistration}
     * が赤で再現し、この修正で緑になる）。</p>
     *
     * <p>⚠️ {@code stampDutyBoxApplies} は「控え区画に収入印紙枠が出るか」——
     * 出るときだけ備考列が 72% にさらに狭まる。宛名ブロックは控え・本票・計量票の
     * 3区画で同じ1つの判断をしたいので、常にこの「最も厳しい」条件で見積る
     * （計量票には脚注も収入印紙枠も無いが、判断を区画ごとに変えると同じ伝票の3枚で
     * 番号の有無がバラバラになり、渡す紙として不自然になる）。</p>
     */
    static final class FooterNoteBudget {
        private FooterNoteBudget() {}

        /**
         * pullUp→pulldown 遷移が新たに食う縦幅。{@code CUST_MARGIN_TOP_LONG}(+5) と
         * {@code CUST_MARGIN_TOP}(-6) の差そのもの（= 11pt）。
         */
        static final float PULLDOWN_EXTRA_PT = CUST_MARGIN_TOP_LONG - CUST_MARGIN_TOP;

        /**
         * 実測値の丸め誤差・環境差を吸収する保険。大きくしすぎると実測で確認済みの
         * 「安全に刷れる」ケース（余白 4.68pt 相当）まで番号を諦めてしまうため、
         * それより十分小さい値に留める。
         */
        // 2026-09-17 に 2 → 1。BASE_SLACK_PT を 0.05pt 刻みで実測し直したので、
        // 丸め誤差の保険が 2pt も要らなくなった。⚠️ この値を上げると「実測では安全に刷れる
        // 伝票」まで登録番号を諦める（本番で登録番号を持つ顧客は 958 人・2026-09-17 実測）。
        // 下げすぎの歯止めは PdfServiceFooterNoteSurvivalTest と
        // PdfServiceCustomerRegistrationTest —— どちらも実際に PDF を描いて脚注を数える。
        static final float SAFETY_MARGIN_PT = 2f;

        /**
         * 基準余白 {@link #BASE_SLACK_PT} を測ったときの会社情報ブロックの行数
         * （印章なし・会社の登録番号なし）。<b>実測 = 2</b>:
         * ①〒＋住所　②{@code TEL/FAX:…　8:00-19:00…}（本番の値は 208.71pt の幅に収まるので1行）。
         * これより多い行は 1行あたり {@link #COMPANY_INFO_LINE_COST_PT} を差し引く。
         *
         * <p>🔴 <b>2026-09-17 に 2 → 3 へ改めた。</b> 会社情報を 6.5 → 8pt へ上げたため、
         * 「TEL/FAX:…　8:00-19:00…」が 1 行に収まらなくなり（8pt で 216.5pt・
         * 印章なしの budget 191.8pt）、<b>印章の有無に関わらず常に 3 行</b>になった。
         * 以前は印章の有無で 2 行／3 行が分かれていたが、その分岐はもう起きない。</p>
         *
         * <p>⚠️ ここで数えるのは {@code companyInfoLines()} が返す<b>要素数</b>であって、
         * iText が最終的に描く行数ではない（描画側がさらに折ることは、幅を
         * {@code STAMP_X} 手前に絞ってある以上ふつう起きない）。
         * 数え方を変えるなら {@code companyInfoLineCountsAcrossStampAndRegistration}
         * が実測で釘を打っているので、そちらが先に赤くなる。</p>
         */
        static final int BASELINE_COMPANY_INFO_LINES = 3;

        /**
         * 基準余白。<b>第2区画（本票）で測る</b> —— 2026-09-18 実測 <b>8.4pt</b>。
         *
         * <p>🔴 <b>これまで 24.2 だったのは、脚注の無い区画を測っていたから。</b>
         * 同日の実測（明細1行・備考なし・朱印なし）: 区1 23.63 / <b>区2 8.43</b> / 区3 24.23pt。
         * 区1 は印紙代の注記をやめたので、区3 は元から注記が無いので、どちらも表の下が
         * まるごと空いている。<b>注記を載せているのは区2 だけ</b>で、縦予算を決めるのはそこ。
         * 15.8pt も甘く見積もっていたため、備考が 3 行に届く伝票で
         * 「登録番号を載せても大丈夫」と判断し、<b>区2 の価格注記を紙から落としていた</b>
         * （{@code PdfServiceCustomerRegistrationTest} が実際に赤くなって露見した）。</p>
         *
         * <p>測り方: 区2 の最終テキストのベースラインを {@code PdfLayoutProbe.read} で読み、
         * {@code 99mm − PAD_BOTTOM − descender(FS_NOTE×0.22)} との差を取る。
         * <b>朱印なしの値</b>で、朱印がある区画は {@code stampShortfallPt} を引く
         * （同日実測の逃げは 0.1pt —— 社名を 17pt にしたぶん上部が朱印の下端まで届き、
         * 以前の 5.6pt はほぼ消えた）。</p>
         *
         * <p>⚠️ <b>版面を動かしたら必ず測り直す。</b> これは手で測った定数なので、
         * 置き去りにしても {@code Pdf*Test} は緑のまま見積りだけが嘘をつく。</p>
         */
        static final float BASE_SLACK_PT = 8.4f;

        /**
         * 明細が {@code MIN_DETAIL_ROWS} を超えて 1 行増えるごとに減る余白。<b>実測 1.4pt</b>
         * （区2: 5行 8.43 / 6行 7.03 / 7行 5.63pt）。
         *
         * <p>明細ブロックの合計は {@code DETAIL_BLOCK_PT} で一定に見えるが、
         * <b>罫線の太さは {@code setMinHeight} に含まれない</b>ので、行が増えるとその分だけ
         * 背が伸びる。{@code itemCount} は長らく「計算に寄与しない」と書かれていたが、
         * 行数可変（2026-09-18 大王裁定「5行・6行・7行」）にした今は寄与する。</p>
         */
        static final float DETAIL_ROW_COST_PT = 1.4f;

        /**
         * 会社情報ブロックが<b>1行増えるごと</b>にセクション下端の余白が減る量。
         * ⚠️ 2026-09-03 の査読まで {@code COMPANY_REGISTRATION_LINE_COST_PT} という名前で、
         * 「会社の登録番号があるとき」だけ引いていた。行を増やす要因は登録番号だけではない
         * （印章の有無が折返し幅を変える）ので、<b>行数そのもの</b>を数えて掛ける形に改めた。
         */
        static final float COMPANY_INFO_LINE_COST_PT = 9.88f;

        static final int FREE_REMARKS_LINES = 2;

        /**
         * @param font 幅計測に使う日本語フォント（他の幅計算と同じインスタンスを渡すこと）
         * @param itemCount 明細行数。{@code detailRowCount} を通して行数に直し、
         *        {@link #DETAIL_ROW_COST_PT} を掛けて引く
         * @param remarks 備考本文（null 可）
         * @param companyInfoLineCount 会社情報ブロックの実際の行数
         *        （{@code companyInfoLines(cs, font, hasStampConfigured(cs)).size()} を渡すこと。
         *        ここで数え直すと、描画側と食い違ったときに気づけない）
         * @param stampDutyBoxApplies 収入印紙枠が出るか（控え区画でのみ真になり得る）
         * @return 見積り余白(pt)。{@code PULLDOWN_EXTRA_PT} 以上（+ {@code SAFETY_MARGIN_PT}）
         *         なければ pulldown を吸収できない。
         */
        /**
         * 🔴 <b>引数を省ける短い形は置かない。</b> 2026-09-17 に朱印の逃げを足したとき
         * 「後方互換」として 5 引数版を残した結果、扣税線の {@code canPrintDeductionNote} が
         * <b>何のエラーも出ないまま旧い方を呼び続け</b>、本番条件（朱印あり）で余白を 5.6pt
         * 高く見積もっていた（2026-09-18 に向こうの窓が発見）。呼出点を直して回るのではなく
         * <b>間違った形を作れなくする</b>ほうが正しいので、2026-09-18 に重載ごと削除した。
         * 朱印が無い経路でも {@code 0f} を明示的に渡すこと。
         *
         * @param stampShortfallPt 朱印を避けるために宛名ブロックへ足した高さ
         *        （{@code PdfService.stampShortfallPt}）。<b>そのぶん下の余白が減る</b>ので
         *        必ず差し引く。2026-09-17 に朱印の逃げを入れたとき、これを引き忘れて
         *        「印章ありの伝票でも余裕がある」と見積もり、脚注を落としかけた。
         *        {@link #BASE_SLACK_PT} は<b>朱印なし</b>の実測値である。
         */
        static float estimateSlackPt(PdfFont font, int itemCount, String remarks,
                                      int companyInfoLineCount, boolean stampDutyBoxApplies,
                                      float stampShortfallPt) {
            float slack = BASE_SLACK_PT - stampShortfallPt;
            // 明細の行数ぶん（罫線の太さは minHeight に含まれない）
            slack -= Math.max(0, detailRowCount(itemCount) - MIN_DETAIL_ROWS) * DETAIL_ROW_COST_PT;
            int extraCompanyLines = Math.max(0, companyInfoLineCount - BASELINE_COMPANY_INFO_LINES);
            slack -= extraCompanyLines * COMPANY_INFO_LINE_COST_PT;

            // 備考は<b>実際に刷る字号</b>で測る（remarksSize が縮めたぶんは食わない）。
            float actualSize = remarksSize(font, remarks,
                    itemCount, companyInfoLineCount, stampShortfallPt);
            slack -= Math.max(0f, remarksHeightPt(font, remarks, actualSize) - freeRemarksHeightPt());

            return slack;
        }

        /** 備考セルの内容幅。{@code fCols} の 46% から左右の padding を引いたもの。 */
        static float remarksColumnWidth() {
            final float padding = 3f; // 1.5f × 2。既存 CELL 系ヘルパと同じ桁の値
            return CONTENT_W * 0.46f - padding;
        }

        /** 備考が{@code size}pt のとき実際に占める高さ(pt)。 */
        static float remarksHeightPt(PdfFont font, String remarks, float size) {
            if (remarks == null || remarks.isBlank()) return 0f;
            return wrappedLineCount(font, remarks, size, remarksColumnWidth()) * (size * TIGHT_LEADING);
        }

        /**
         * 備考が<b>ただで</b>使える高さ。備考セルは重量計・税込額計と同じ行にあり、
         * それらより低いうちはフッターの背を伸ばさない（実測 2 行ぶん）。
         */
        static float freeRemarksHeightPt() {
            return FREE_REMARKS_LINES * (FS_REMARK * TIGHT_LEADING);
        }

        /**
         * 備考に許される高さ(pt)。これを超えると第2区画の価格注記が紙から落ちる。
         * <p>⚠️ 備考の項だけを除いた余白 —— ここに備考を入れると循環するため。</p>
         */
        static float affordableRemarksHeightPt(int itemCount, int companyInfoLineCount,
                                               float stampShortfallPt) {
            float slack = BASE_SLACK_PT - stampShortfallPt;
            slack -= Math.max(0, detailRowCount(itemCount) - MIN_DETAIL_ROWS) * DETAIL_ROW_COST_PT;
            slack -= Math.max(0, companyInfoLineCount - BASELINE_COMPANY_INFO_LINES)
                    * COMPANY_INFO_LINE_COST_PT;
            slack -= SAFETY_MARGIN_PT;
            return freeRemarksHeightPt() + Math.max(0f, slack);
        }

        /**
         * pulldown（{@link #PULLDOWN_EXTRA_PT}）を実際に吸収できるかどうかの判定式そのもの。
         * ⚠️ <b>この判定を呼び出し側やテストで書き写さない。</b> {@code <} と {@code <=} の
         * 揺れや {@code SAFETY_MARGIN_PT} の付け忘れが、書き写した側でだけ静かに古くなる
         * （Fix round 2 レビュー指摘）。
         */
        static boolean canAffordPulldown(float slackPt) {
            return canAffordPulldown(slackPt, PULLDOWN_EXTRA_PT);
        }

        /**
         * @param extraPt 落としたときに<b>実際に</b>増える高さ
         *                （{@code PdfService.pulldownExtraPt} で測る）。朱印の逃げが
         *                入っている区画では定数 {@link #PULLDOWN_EXTRA_PT} より小さくなる。
         */
        static boolean canAffordPulldown(float slackPt, float extraPt) {
            return slackPt - extraPt >= SAFETY_MARGIN_PT;
        }

        /**
         * 幅ベースの概算折返し行数。
         *
         * <p>⚠️ <b>単純な {@code ceil(全体幅÷利用可能幅)} は理想的な詰め込みを仮定しており、
         * 楽観的すぎる（Fix round 2 レビュー指摘）。</b> iText の実際の折返しは貪欲法で、
         * 禁則処理（行頭・行末に置けない文字の押し出し）も加わるため、<b>1行あたり最大で
         * 概ね1グリフぶん損をする</b>。実測（avail≈175.7pt・{@code FS_REMARK}=7.5pt）:
         * 45〜46文字の備考は理想詰め込みでは2行（無料域）と出るが、実際には3行になり、
         * 実測コスト7.90pt/行に対し余白4.68ptしか無いケースで脚注が落ちた。
         * 利用可能幅を「1グリフぶん狭い」ものとして計算することで、この損失を
         * 常に見込む（=決して楽観的にならない）側へ寄せる。</p>
         */
        private static int wrappedLineCount(PdfFont font, String text, float size, float availWidth) {
            if (text == null || text.isEmpty()) return 0;
            if (availWidth <= 0) return 1;
            float width = font.getWidth(text, size);
            // 禁則・貪欲法による1行あたり最大1グリフぶんの目減りを見込む。
            float pessimisticAvailWidth = Math.max(1f, availWidth - size);
            return Math.max(1, (int) Math.ceil(width / pessimisticAvailWidth));
        }
    }

    /** 標題の字号。26% 列に収まらない語は折り返さず縮める（脚注が崖から落ちるのを防ぐ） */
    private float titleFontSize(String title, PdfFont font) {
        float avail = CONTENT_W * (TITLE_COL_PCT / 100f) - 2f;
        float size = FS_TITLE;
        // setCharacterSpacing(2f) は最後の1字の後ろにも字間を足すので、その分も見込む
        while (size > 12f
                && font.getWidth(title, size) + 2f * title.length() > avail) {
            size -= 0.5f;
        }
        return size;
    }

    /** 敬称は名前より一回り小さく。比率は既定値（16pt に対して 12pt）を保つ */
    private float honorificSize(float nameSize) {
        return nameSize * FS_SAMA / FS_CUST;
    }

    /**
     * 宛名の実描画幅（名前＋登録番号＋敬称）。縮小判定と測定具の両方から呼ぶ。
     * ⚠️ 測り漏れは朱印の下に潜る事故になる — 描画する {@code Text} を1つ増やしたら、
     * 必ずここにも同じ幅を足すこと。{@code suffix} が空なら従来どおり名前＋敬称のみ。
     */
    private float nameBlockWidth(PdfFont font, String name, String suffix, String honorific, String contact, float size) {
        return nameBlockWidth(font, name, suffix, honorific, contact, size, honorificSize(size));
    }

    /** 番号・敬称の字号（{@code smallSize}）を名前と別に指定する形。会社情報の列との衝突を避けて縮めたとき用 */
    private float nameBlockWidth(PdfFont font, String name, String suffix, String honorific, String contact,
                                 float size, float smallSize) {
        float w = font.getWidth(name, size) + font.getWidth(honorific, smallSize);
        if (suffix != null && !suffix.isEmpty()) {
            w += font.getWidth(suffix, smallSize);
        }
        if (contact != null && !contact.isEmpty()) {
            w += font.getWidth(contact, contactSizeFor(size, smallSize));
        }
        return w;
    }

    /**
     * 担当者の字号。ふだんは {@link #contactSize}、番号・敬称を縮めたときはそれより大きくしない。
     * 下限は朱印を避けて名前を {@link #FS_CUST_MIN} まで縮めたときの担当者の字号（5.5pt）—— 会社情報を避けて
     * 名前をそれより小さくしても、担当者はそれ以上小さくしない。⚠️ 6.5pt にすると朱印を避ける既存の道で
     * 長い担当者が収まらなくなり、省かれた（{@code PdfServiceContinuationSheetTest} が検出）。
     */
    private static float contactSizeFor(float nameSize, float smallSize) {
        return Math.max(contactSize(FS_CUST_MIN), Math.min(contactSize(nameSize), smallSize));
    }

    /** 番号・敬称・担当者を縮める下限。会社情報が 4 年間刷ってきた下限（6.5pt）と揃える */
    private static final float FS_CUST_SUFFIX_MIN = 6.5f;
    /**
     * 会社情報に重なる長い宛名で、顧客名を縮める下限（2026-09-27 大王 問答卡・09-03「16pt」の例外）。
     * 全角 30 字程度＋番号まで 1 行で会社情報の手前に収まる。これより長い宛名は WARN を出して重なったまま刷る。
     */
    private static final float FS_CUST_COMPANY_MIN = 9f;

    /** 担当者の字号: 顧客名の半分（16pt → 8pt）。顧客名が縮めば一緒に縮む */
    private static float contactSize(float nameSize) {
        return nameSize * FS_CONTACT / FS_CUST;
    }

    /** 「　担当：○○ 様」。法人の便で担当者が判っているときだけ（無ければ空） */
    static String contactText(SlipPrintDTO data) {
        String n = data.getContactName();
        return n == null || n.isBlank() ? "" : "　担当：" + n.trim() + " 様";
    }

    /**
     * 標題行が実際に占める高さ(pt)。
     *
     * <p>標題行の高さは「標題」と「会社ブロック」の高い方で決まり、実測では会社ブロックが
     * 常に勝つ。{@link #stampShortfallPt} が朱印との距離を計算するのに使う。</p>
     *
     * <p>⚠️ <b>描画側と同じ定数を見ること。</b> ここを別に持つと、字号を変えた日に
     * 片方だけ直って朱印との距離が静かにズレる（このリポジトリが何度も踏んでいる形）。</p>
     */
    private float titleRowHeightPt(String title, CompanySettings cs, PdfFont font, boolean hasStamp) {
        float infoSize = companyInfoSize(cs, font, hasStamp);
        float companyH = companyNameSize(cs, font, hasStamp) * COMPANY_NAME_LEADING
                        * companyNameLines(cs, font, hasStamp) + COMPANY_NAME_GAP_PT
                + companyInfoLines(cs, font, hasStamp, infoSize).size() * (infoSize * COMPANY_INFO_LEADING);
        // 標題は setMultipliedLeading(1.05) ＝ 1.05 × Noto 既定の 1.448em
        float titleH = titleFontSize(title, font) * 1.05f * 1.448f;
        // buildTitleRow の setMarginBottom(-5f) を差し引く
        return Math.max(titleH, companyH) - 5f;
    }

    /**
     * 朱印の下端まで表が上がってこないように、宛名ブロックへ足す高さ(pt)。
     *
     * <p>朱印は絶対座標、表は流し込み。<b>この関数だけが両者を結んでいる。</b>
     * 足りている伝票では 0 を返すので、余計な空きは作らない
     * （最悪ケース基準の固定 minHeight にすると通常の伝票で 2mm ほど無駄に空く）。</p>
     */
    /**
     * 宛名が「標題の横」から「標題の下」へ落ちたときに<b>実際に</b>増える高さ(pt)。
     *
     * <p>🔴 <b>なぜ定数 {@code PULLDOWN_EXTRA_PT} を使わないのか（2026-09-17）。</b>
     * あの定数は {@code CUST_MARGIN_TOP_LONG − CUST_MARGIN_TOP} ＝ 8pt で、
     * 「落ちれば必ず 8pt 余計に要る」という前提だった。しかし朱印の逃げ
     * （{@link #stampShortfallPt}）が入った今、<b>上部の高さは朱印が下限を決めている</b>。
     * 横に居るときは足りない分を補って 60.8pt まで押し下げているので、落ちてもその補いが
     * 減るだけで、<b>実際に増えるのは 2.9pt しかない</b>（本番同等の設定で実測）。</p>
     *
     * <p>定数のままだと「8pt も無い」と判定して<b>顧客の登録番号を捨てる</b>。本番で
     * 登録番号を持つ顧客 958 人のうち <b>931 人（97%）が該当</b>し、インボイスの記載要件を
     * 満たさない紙が毎日出ることになる。実際の差を測って判定する。</p>
     */
    /** 宛名ブロックが占める高さ(pt)。marginTop は pullUp なら負、pulldown なら正。 */
    private float custBlockHeightPt(float size, float marginTop) {
        return size * CUST_LEADING + CUST_RULE_GAP + CUST_MARGIN_BOTTOM + marginTop;
    }

    private float pulldownExtraPt(String title, CompanySettings cs, PdfFont font,
                                  boolean hasStamp, float size) {
        float titleRowH = titleRowHeightPt(title, cs, font, hasStamp);
        float common = size * CUST_LEADING + CUST_RULE_GAP + CUST_MARGIN_BOTTOM + LAYOUT_OVERHEAD_PT;
        float floorH = hasStamp ? STAMP_SIZE + STAMP_CLEARANCE_PT : 0f;
        float up   = Math.max(floorH, titleRowH + common + CUST_MARGIN_TOP);
        float down = Math.max(floorH, titleRowH + common + CUST_MARGIN_TOP_LONG);
        return down - up;
    }

    private float stampShortfallPt(String title, CompanySettings cs, PdfFont font,
                                   boolean hasStamp, float custBlockH) {
        if (!hasStamp) return 0f;
        float used = titleRowHeightPt(title, cs, font, hasStamp) + custBlockH + LAYOUT_OVERHEAD_PT;
        return Math.max(0f, STAMP_SIZE + STAMP_CLEARANCE_PT - used);
    }

    /** 後日払いの印（未払／支払済）。後日払いでなければ null。文言は {@link com.scrapmetalrecycling.util.PayLaterRule#paperMark} */
    static String payLaterMark(SlipPrintDTO data) {
        if (data == null || data.getPayLaterDueDate() == null) return null;
        return com.scrapmetalrecycling.util.PayLaterRule.paperMark(data.getPayLaterDueDate(), data.getPayLaterPaidAt());
    }

    /** 後日払いの印の字号。標題列（26%）に 1 行で収まる大きさ */
    static final float PAY_LATER_MARK_PT = 8f;

    private Table buildTitleRow(String title, CompanySettings cs, PdfFont font, float companyTopPad,
                                boolean hasStamp) {
        return buildTitleRow(title, cs, font, companyTopPad, hasStamp, null);
    }

    private Table buildTitleRow(String title, CompanySettings cs, PdfFont font, float companyTopPad,
                                boolean hasStamp, String payLaterMark) {
        // 3列: spacer(37%) | title(26%) | company(37%)。
        // ⚠️ 左右を**同じ幅**にしないと標題は表の中心に来ない。以前は 33/30/37 で、
        //    標題列の中心 287.77pt に対し表の中心は 299.05pt ＝ **3.98mm 左へずれていた**
        //    （3区画とも）。紙を渡した瞬間にいちばん目立つ場所なので揃える。
        Table top = new Table(UnitValue.createPercentArray(new float[]{37, TITLE_COL_PCT, 37}))
                .useAllAvailableWidth().setMarginTop(0).setMarginBottom(-5f);

        // 左スペーサー（会社列と同幅 → タイトルが真ん中に）
        top.addCell(new Cell().setBorder(Border.NO_BORDER).setPadding(0));

        // タイトル (中央揃え)
        // ⚠️ VerticalAlignment は TOP。2026-09-17 大王裁定「各連の標題をもう少し上へ」。
        //    BOTTOM だと標題行の高さ（＝会社ブロックの高さで決まる）の**下端**に貼り付くので、
        //    会社情報を大きくするほど標題が下がっていた。同じ便で社名を 11→17.5pt にしたため、
        //    BOTTOM のままだと標題はむしろ更に下がる — この 1 行は字号の変更と対で必要。
        top.addCell(new Cell().setBorder(Border.NO_BORDER).setPadding(0)
                .setVerticalAlignment(VerticalAlignment.TOP)
                .add(new Paragraph(title).setFont(font).setFontSize(titleFontSize(title, font))
                        .setTextAlignment(TextAlignment.CENTER)
                        .setCharacterSpacing(2f)
                        .setMultipliedLeading(1.05f)
                        .setMarginTop(0).setMarginBottom(0)));
        // 後日払い（大王 2026-09-27）: 標題の真下に赤枠で「未払　お支払予定日 M/D（曜）」／払った後の補印は「支払済 M/D」。
        // 標題行の高さは右の会社情報ブロックで決まり、標題列の下には空きがある —— ここに置けば行は伸びない
        // （明細 5〜7 行の縦予算を崩さない）。払った後は赤ではなく墨で出す（もう催促ではない）
        if (payLaterMark != null) {
            boolean paid = payLaterMark.startsWith("支払済");
            com.itextpdf.kernel.colors.Color ink = paid
                    ? com.itextpdf.kernel.colors.ColorConstants.BLACK
                    : new com.itextpdf.kernel.colors.DeviceRgb(192, 38, 27);
            ((Cell) top.getCell(0, 1)).add(new Paragraph(payLaterMark).setFont(font)
                    .setFontSize(PAY_LATER_MARK_PT).setBold()
                    .setFontColor(ink)
                    .setTextAlignment(TextAlignment.CENTER)
                    .setBorder(new com.itextpdf.layout.borders.SolidBorder(ink, 1.2f))
                    .setPaddingLeft(3f).setPaddingRight(3f).setPaddingTop(0.5f).setPaddingBottom(0.5f)
                    .setMarginTop(2f).setMarginBottom(0)
                    // 枠を隣の列（左の余白・右の会社情報）に付けない
                    .setMarginLeft(8f).setMarginRight(8f)
                    .setFixedLeading(PAY_LATER_MARK_PT * 1.25f));
        }

        // 会社情報ブロック (左寄せ — 電子章が右側に重なる)
        Cell companyCell = new Cell().setBorder(Border.NO_BORDER)
                .setPadding(0).setPaddingTop(companyTopPad)
                .setTextAlignment(TextAlignment.LEFT);

        float nameSize = companyNameSize(cs, font, hasStamp);
        companyCell.add(new Paragraph(cs.getCompanyName()).setFont(font)
                .setFontSize(nameSize)
                .setTextAlignment(TextAlignment.LEFT)
                // ⚠️ 会社情報と同じ理由で固定行送り（上の buildCompanyInfoParagraph を参照）。
                //    17.5pt で既定のままだと 1 行で 26.6pt を占め、それだけで脚注が崖から落ちる。
                .setMarginTop(0).setMarginBottom(COMPANY_NAME_GAP_PT)
                // ⚠️ 幅を朱印の手前で止める。既定では会社列いっぱい（＝朱印の下）まで伸びる。
                .setWidth(companyNameBudget(hasStamp))
                .setFixedLeading(nameSize * COMPANY_NAME_LEADING));
        companyCell.add(buildCompanyInfoParagraph(cs, font, hasStamp));

        top.addCell(companyCell);
        return top;
    }

    /** 透かしの色。淡い橙を<b>不透明</b>で（透明度は印刷経路で頁ごとビットマップ化される → drawStampBackground の注意） */
    private static final DeviceRgb TEST_WATERMARK = new DeviceRgb(247, 214, 196);

    /**
     * テストの回の伝票に「テスト」の斜めの大きな透かし（大王 2026-09-27 01:4x 問答卡・草稿 H の A）。
     * 印鑑と同じく<b>文字より先に</b>描くので、明細・金額はその上に重なって読める。版面（行高・字号）は動かさない。
     */
    private void drawTestWatermark(PdfCanvas pdfCanvas, PdfFont font, SlipPrintDTO data, float sectionBottom) {
        if (!Boolean.TRUE.equals(data.getIsTest())) return;
        Rectangle area = new Rectangle(0, sectionBottom, PAGE_W, SECTION_H);
        try (Canvas c = new Canvas(pdfCanvas, area)) {
            c.setFont(font).setFontSize(96).setFontColor(TEST_WATERMARK).setCharacterSpacing(24);
            c.showTextAligned("テスト", PAGE_W / 2, sectionBottom + SECTION_H / 2,
                    TextAlignment.CENTER, VerticalAlignment.MIDDLE, (float) Math.toRadians(18));
        }
    }

    /**
     * 印鑑を絶対座標でPdfCanvasに描画（テキストの背景レイヤー）
     * 先に印鑑を描画→後からテキストを重ねる＝「先に押印、後から文字」効果
     * 防偽＋省スペース
     */
    private void drawStampBackground(PdfCanvas pdfCanvas, PdfImageXObject stampData, float sectionBottom, float extraOffsetMM) {
        if (stampData == null) return;
        // 印鑑の位置: 会社情報テキストと重なる位置
        float stampX = STAMP_X;
        float stampY = sectionBottom + SECTION_H - PAD_TOP - STAMP_SIZE - extraOffsetMM * MM;
        // ⚠️ ここに透明度（PdfExtGState.setFillOpacity）を再導入してはいけない。
        // PDF の透明度は印刷経路（GDI/PostScript）で表現できず、Chrome が
        // **頁全体をビットマップ化**してドライバへ渡す — 全文字が矢量から
        // 150〜300dpi の位図に落ち、「Excel は鮮明なのに Web はぼやける」の
        // 主因そのものだった（2026-08-15 根治）。淡さは loadStampData() が
        // 画像へ焼き込み済みなので、ここは不透明のまま置くだけでよい。
        // PdfServiceTransparencyGuardTest が ExtGState ゼロを機械で見張っている。
        // 同じ XObject を参照するだけ（埋め直さない）。位置・大きさは従来の addImageFittedIntoRectangle と同じ。
        pdfCanvas.addXObjectFittedIntoRectangle(stampData,
                new Rectangle(stampX, stampY, STAMP_SIZE, STAMP_SIZE));
    }

    /**
     * この 99mm セクションに収まらなかった要素があるなら ERROR で残す。
     *
     * <p><b>なぜ自前で見るのか</b>（2026-08-16 に iText 7.2.5 のバイトコードで確認）:
     * {@code CanvasRenderer} は溢れた要素を<b>黙って捨てる</b>。
     * 「Canvas is already full. Element will be skipped.」の警告を出すのは
     * {@code addChild}、つまり <b>キャンバスが埋まった後に add された要素</b>に対してだけで、
     * 埋めた張本人は無言で消える。フッター注記は各セクション最後の add なので
     * <b>後続が存在せず、警告は原理的に出ない</b> — 「消えたことに誰も気づけない」の正体。</p>
     *
     * <p>溢れると {@code updateCurrentArea} が {@code Property.FULL} を立てるので、
     * それを閉じる前に読む。紙に出るはずの物が出ていない＝顧客に渡す伝票の欠落なので
     * WARN ではなく ERROR。</p>
     */
    private void warnIfOverflowed(Canvas canvas, SlipPrintDTO data, String sectionLabel) {
        if (Boolean.TRUE.equals(canvas.getRenderer().<Boolean>getProperty(Property.FULL))) {
            log.error("伝票PDF: 「{}」が99mmセクションに収まらず、はみ出した要素が紙から落ちた"
                            + "（伝票No.{}）。会社情報の行数・備考の長さ・品名の折返しを疑う。"
                            + "落ちるのは最後に置いた要素＝フッター注記から。",
                    sectionLabel, data.getSlipNo());
        }
    }

    /**
     * 会社情報ブロック。<b>ここの行数が脚注の生死を分ける</b>ので、行を増やす前に幅を測る。
     *
     * <p>2026-08-16 実測: このブロックが1行増えるとセクション下端の余白が <b>9.88pt</b> 減る。
     * フッター注記（印紙代/価格説明）に要るのは約 10.6pt、余白は軽い伝票で 17.31pt・
     * 明細7行＋長い備考の最悪ケースで 12.57pt しかない。つまり <b>1行増えた瞬間に注記が落ちる</b>
     * （登録番号を設定画面で入れると実際に起きた）。しかも落ちても無言 —
     * 理由は {@link #warnIfOverflowed} を参照。</p>
     *
     * <p>だから登録番号は TEL/FAX と<b>同じ行に載せる</b>。ただし右端は会社列の幅ではなく
     * <b>印章の左端</b>（{@link #STAMP_X} = 517.4pt、会社列の左端 372.4pt から 145.0pt）。
     * 列幅いっぱい（208pt）を許すと登録番号の末尾2桁が朱の印影に潜る（2026-08-16 実測 524.9pt）。
     * <b>インボイスの登録番号を印影で潰すのは注記が消えるのと同じくらい困る</b>ので、
     * 収まる書き方を短い順に試し、どれも収まらなければ従来どおり改行する
     * （そのとき注記が落ち得るが {@code warnIfOverflowed} が ERROR で鳴く）。</p>
     */
    private Paragraph buildCompanyInfoParagraph(CompanySettings cs, PdfFont font, boolean hasStamp) {
        float size = companyInfoSize(cs, font, hasStamp);
        return new Paragraph(String.join("\n", companyInfoLines(cs, font, hasStamp, size)))
                .setFont(font).setFontSize(size)
                .setTextAlignment(TextAlignment.LEFT)
                // ⚠️ setMultipliedLeading(1.05) は「1.05 × Noto 既定の 1.448em」＝ 1.52em。
                //    和字の字面は 1.0em なので、半分近くが欧文の上下用に空いていた。
                //    setFixedLeading で「字号 × TIGHT_LEADING」に固定して縦予算へ返す
                //    （2026-09-17 の字号拡大は、この返却分で賄っている）。
                .setFixedLeading(size * COMPANY_INFO_LEADING).setMarginTop(0).setMarginBottom(0);
    }

    /**
     * 会社情報ブロックの<b>行そのもの</b>を組む。描画（{@link #buildCompanyInfoParagraph}）と
     * 縦予算の見積り（{@link FooterNoteBudget}）が<b>同じ1つの実装</b>を見るために切り出してある。
     *
     * <p>⚠️ <b>行数を別の場所で数え直さないこと。</b> 2026-09-03 の査読で実際に起きた:
     * 見積り側が「会社の登録番号があれば1行増える」という<b>定数</b>で代用していたため、
     * <b>印章の有無</b>という もう一つの行数要因を見落としていた。印章があると折返し幅が
     * 208.71pt → 145.04pt に縮み、本番の
     * {@code TEL/FAX:046-401-1806　8:00-19:00 年中無休(年始年末除外)}(175.93pt) が
     * それだけで2行に割れる。結果、今の本番設定（印章あり・会社の登録番号は空。
     * 2026-09-03 SSM 実測）で顧客の登録番号を刷ると<b>脚注が紙から落ちていた</b>。</p>
     */
    static java.util.List<String> companyInfoLines(CompanySettings cs, PdfFont font,
                                                           boolean hasStamp) {
        return companyInfoLines(cs, font, hasStamp, FS_INFO);
    }

    /**
     * 会社情報の実際の字号。{@link #FS_INFO} から始めて
     * {@link #COMPANY_INFO_MAX_LINES} 行に収まるまで 0.5pt ずつ落とす。
     *
     * <p><b>なぜ自動で落とすのか。</b> 2026-09-17 の大王の裁定で 6.5 → 8pt へ上げた。
     * 本番の設定（会社の登録番号が空）では 3 行に収まるが、設定画面で登録番号を入れると
     * 「TEL/FAX…　登録番号:T…」が 1 行に入らず <b>4 行</b>になる（実測: 逃げ道の
     * 「登録:」表記でも 8pt で 163pt、budget は 139.2pt）。字号を固定したままだと
     * その日にフッター注記が黙って消える。<b>字が小さくなるのは目に見える劣化、
     * 注記が消えるのは誰にも見えない事故</b>なので前者を選ぶ。</p>
     */
    /**
     * 社名の実際の字号。{@link #FS_COMPANY} から始めて、<b>朱印の左端</b>（{@link #STAMP_X}）の
     * 手前に収まるまで 0.5pt ずつ落とす（下限 {@link #FS_COMPANY_MIN}）。
     *
     * <p>🔴 <b>なぜ要るか。</b> 社名は会社情報（{@link #companyInfoLines}）と違って
     * <b>折り返さない</b>ので、幅が足りなければそのまま朱印の下へ潜る。本番の
     * 「仁和商事(株)」は 17pt でも余裕だが、設定画面で正式名称（例「株式会社仁和商事
     * 厚木リサイクルセンター」）へ変えた日に<b>社名の後半が朱の印影に沈む</b>。
     * 2026-09-18 に社名を 14 → 17pt へ上げた便で、その危険が 1.2 倍になった。</p>
     *
     * <p>⚠️ 会社情報と同じく<b>描画側と見積り側が同じこの 1 実装を見る</b>こと。
     * 別々に字号を持つと、朱印との距離（{@link #stampShortfallPt}）が静かにズレる。</p>
     */
    /** 社名に使える横幅。朱印があるならその手前まで（会社情報の折返しと同じ budget）。 */
    static float companyNameBudget(boolean hasStamp) {
        return (hasStamp ? STAMP_X : COMPANY_COL_R) - COMPANY_COL_X;
    }

    /**
     * 社名が何行になるか。下限字号でも入らない長い社名は<b>折り返す</b>
     * （{@code buildTitleRow} が段落幅を {@link #companyNameBudget} に絞っている）。
     *
     * <p>🔴 <b>折り返させるのは「朱印の下へ潜らせない」ため。</b> 潜ると印影で読めなくなるが、
     * 折り返せば読める —— 縦を 1 行ぶん余計に食うが、それは {@code warnIfOverflowed} が
     * 見ている。読めない紙より、詰まった紙のほうがまし。</p>
     *
     * <p>⚠️ 概算（幅 ÷ budget の切り上げ）。社名は 1 文字でも切れる CJK なので、
     * 実際の折返しはこれと同じか<b>1 行多い</b>ことがある。上に振れる側なので
     * 縦の見積りは安全側（多め）に出る。</p>
     */
    static int companyNameLines(CompanySettings cs, PdfFont font, boolean hasStamp) {
        String name = cs.getCompanyName();
        if (name == null || name.isEmpty()) return 1;
        float budget = companyNameBudget(hasStamp);
        float w = font.getWidth(name, companyNameSize(cs, font, hasStamp));
        return Math.max(1, (int) Math.ceil(w / budget));
    }

    static float companyNameSize(CompanySettings cs, PdfFont font, boolean hasStamp) {
        String name = cs.getCompanyName();
        if (name == null || name.isEmpty()) return FS_COMPANY;
        float budget = companyNameBudget(hasStamp);
        float size = FS_COMPANY;
        while (size > FS_COMPANY_MIN && font.getWidth(name, size) > budget) {
            size -= 0.5f;
        }
        if (size < FS_COMPANY) {
            log.info("社名の字号を {}pt へ落とした（{}pt では朱印の左端を {}pt 越えるため）。"
                            + "下限でも入らなければ折り返す（朱印の下へは入れない）",
                    size, FS_COMPANY, font.getWidth(name, FS_COMPANY) - budget);
        }
        return size;
    }

    static float companyInfoSize(CompanySettings cs, PdfFont font, boolean hasStamp) {
        float size = FS_INFO;
        while (size > FS_INFO_MIN
                && companyInfoLines(cs, font, hasStamp, size).size() > COMPANY_INFO_MAX_LINES) {
            size -= 0.5f;
        }
        if (size < FS_INFO) {
            log.info("会社情報の字号を {}pt へ落とした（{}pt では {} 行になり脚注が落ちるため）",
                    size, FS_INFO, companyInfoLines(cs, font, hasStamp, FS_INFO).size());
        }
        return size;
    }

    static java.util.List<String> companyInfoLines(CompanySettings cs, PdfFont font,
                                                           boolean hasStamp, float size) {
        StringBuilder head = new StringBuilder();
        if (cs.getPostalCode() != null) {
            String pc = cs.getPostalCode();
            // DB値に既に〒が含まれている場合は二重付与しない
            head.append(pc.startsWith("〒") ? pc : "〒" + pc).append(" ");
        }
        if (cs.getAddress() != null) head.append(cs.getAddress());

        String tel = cs.getPhone() != null ? "TEL/FAX:" + cs.getPhone() : null;
        String reg = (cs.getRegistrationNumber() != null && !cs.getRegistrationNumber().isEmpty())
                ? cs.getRegistrationNumber() : null;

        // 1行に載せられる幅（印章があるならその手前まで）
        float budget = (hasStamp ? STAMP_X : COMPANY_COL_R) - COMPANY_COL_X;
        // 2行目以降は「入る限り同じ行へ詰める」。
        // ⚠️ <b>会社情報が1行増えるごとに、その下の全部が 9.88pt 下がる。</b>
        //    標題行の高さは「標題 18pt」と「会社ブロック」の高い方で決まり、実測では
        //    会社ブロックが常に勝っている。つまり宛名の縦位置は宛名の余白ではなく
        //    <b>会社情報の行数に従属している</b> — 大王が「顧客名が下すぎる」と感じた根の一つ。
        // ⚠️ 幅が足りないときは**必ず行を分ける**。詰めるために字を小さくしたり切ったりしない
        //    （会社の住所や登録番号は、読めなければ書類として意味がない）。
        java.util.List<String> parts = new java.util.ArrayList<>();
        if (tel != null) parts.add(tel);
        if (reg != null) parts.add("登録番号:" + reg);
        if (cs.getBusinessHours() != null) parts.add(cs.getBusinessHours());

        java.util.List<String> lines = new java.util.ArrayList<>();
        lines.add(head.toString());
        String line = null;
        for (String part : parts) {
            if (line == null) { line = part; continue; }
            String merged = null;
            for (String candidate : new String[]{
                    line + "　" + part,
                    // 登録番号だけは詰めた書き方の逃げ道を持つ（本番の実データはこちらで収まる）
                    part.startsWith("登録番号:") ? line + " 登録:" + part.substring(5) : null}) {
                if (candidate != null && font.getWidth(candidate, size) <= budget) {
                    merged = candidate;
                    break;
                }
            }
            if (merged != null) {
                line = merged;
            } else {
                lines.add(line);
                line = part;
            }
        }
        if (line != null) lines.add(line);
        return lines;
    }

    /**
     * 印章が設定されているか（会社情報の折返し幅を決める）。
     *
     * <p>{@link #loadStampData} と違い<b>復号はしない</b>。復号に失敗する壊れた base64 の場合、
     * ここは true・実際の描画は印章なしになるが、そのとき見積りは
     * 「幅が狭い＝行が多い＝余白が少ない」と<b>安全側</b>に外れる（番号を余分に諦めるだけで、
     * 脚注は落ちない）。逆向きに外れない配置にしてある。</p>
     */
    static boolean hasStampConfigured(CompanySettings cs) {
        return cs != null && cs.getStampImage() != null && !cs.getStampImage().isEmpty();
    }

    // ====================================================================
    //  ヘッダー情報テーブル (2行 × 4or5列)
    // ====================================================================

    private Table buildHeaderTable(SlipPrintDTO data, PdfFont font, PdfFont bold, boolean showSignature) {
        String dateStr = data.getTransactionDate() != null
                ? data.getTransactionDate().format(DateTimeFormatter.ofPattern("yyyy/M/d HH:mm"))
                : "";

        if (showSignature) {
            // 6列: 日時(11%) + 値(22%) + 伝票No.(11%) + 値(21%) + gap(2%) + ごサイン(33%)
            Table ht = new Table(UnitValue.createPercentArray(new float[]{11, 22, 11, 21, 2, 33}))
                    .useAllAvailableWidth().setMarginBottom(0).setMarginTop(0);

            // Row 1: 日時 | 値 | 伝票No. | 値 | gap(rowspan=2) | ごサイン(rowspan=2, 枠線付き)
            ht.addCell(lbl("日時", font));
            ht.addCell(val(dateStr, font));
            ht.addCell(lbl("伝票No.", font));
            ht.addCell(slipNoCell(data, font, bold));
            ht.addCell(new Cell(2, 1).setBorder(Border.NO_BORDER).setPadding(0));  // gap
            // ⚠️ 客が署名する枠が、この紙で**いちばん細い線**(0.4)だった。すぐ下の明細表は 1.0。
            //    上下で別の紙を貼り合わせたように見えていた。署名をもらう場所は最もはっきり囲う。
            Cell signCell = new Cell(2, 1).setBorder(BORDER_OUTER).setPadding(2f)
                    .setVerticalAlignment(VerticalAlignment.BOTTOM)
                    .add(new Paragraph("ごサイン").setFont(font).setFontSize(FS_SIGN)
                            .setMarginTop(0).setMarginBottom(0)
                            .setTextAlignment(TextAlignment.LEFT));
            // 🔴 客が iPad に書いた署名をこの枠へ入れる（V94・裁定 11「最上段だけ」）。
            //    最上段だけ、は<b>呼び出し側が保証している</b>（showSignature が true なのは
            //    セクション 1 だけで、他の 2 段はこの枠自体を持たない）。
            ImageData sig = decodeSignature(data.getSignaturePng());
            if (sig != null) signCell.setNextRenderer(new SignatureCellRenderer(signCell, sig));
            ht.addCell(signCell);

            // Row 2: 車両No. | 値 | 入力者 | 値
            ht.addCell(lbl("車両No.", font));
            ht.addCell(valEmph(nn(data.getPlateNo()), font, bold));
            ht.addCell(lbl("入力者", font));
            ht.addCell(val(nn(data.getOperatorName()), font));

            return ht;
        } else {
            // 4列: 日時(13%) + 値(37%) + 伝票No.(13%) + 値(37%)
            Table ht = new Table(UnitValue.createPercentArray(new float[]{13, 37, 13, 37}))
                    .useAllAvailableWidth().setMarginBottom(0).setMarginTop(0);

            ht.addCell(lbl("日時", font));
            ht.addCell(val(dateStr, font));
            ht.addCell(lbl("伝票No.", font));
            ht.addCell(slipNoCell(data, font, bold));

            ht.addCell(lbl("車両No.", font));
            ht.addCell(valEmph(nn(data.getPlateNo()), font, bold));
            ht.addCell(lbl("入力者", font));
            ht.addCell(val(nn(data.getOperatorName()), font));

            return ht;
        }
    }


    /** 「n/N」の字号（伝票番号 10.5pt より一回り小さく、太字） */
    private static final float FS_SHEET = 9f;
    /** 「続き No.」の字号（添え書き） */
    private static final float FS_CONTINUATION = 6.5f;

    /**
     * 伝票No. の値の欄。続き伝票（V124）なら同じ 1 行に「2/2」「続き No.100045」を添える
     * （大王 2026-09-26 14:2x 方案 B・三連とも）。
     *
     * <p>🔴 <b>行を増やさない</b>。1 区画 99mm の縦予算は第 2 区画で 7 行時 5.6pt しか残っておらず、
     * 2 行にすると価格注記が黙って落ちる。署名枠のある区画の最も狭い欄（約 39mm）でも 1 行に収まることを
     * 実物の PDF で確かめた（草稿 2026-09-26）。</p>
     */
    private Cell slipNoCell(SlipPrintDTO data, PdfFont font, PdfFont bold) {
        Paragraph p = emphasize(new Paragraph(String.valueOf(data.getSlipNo())).setFont(font)
                .setFontSize(FS_SLIPNO)
                .setMarginTop(0).setMarginBottom(0).setMultipliedLeading(1f), bold);
        if (data.getSheetNo() != null && data.getSheetCount() != null && data.getSheetCount() > 1) {
            p.add(new Text("  " + data.getSheetNo() + "/" + data.getSheetCount()).setFont(bold).setFontSize(FS_SHEET));
            if (data.getContinuationOfSlipNo() != null) {
                p.add(new Text("  続き No." + data.getContinuationOfSlipNo()).setFont(font).setFontSize(FS_CONTINUATION));
            }
        }
        return new Cell().add(p)
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .setBorder(BORDER_HEADER_INFO).setMinHeight(HEADER_ROW_HEIGHT)
                .setPadding(HEADER_INFO_PAD_Y).setPaddingLeft(2f).setPaddingRight(2f);
    }


    /**
     * 【備考】の見出し。続き伝票の<b>最後の 1 枚</b>だけ同じ行の右に「N 枚合計 ¥X」（大王 2026-09-26 15:3x）。
     * 🔴 同じ行に置く —— 備考の上に 1 行足すと、7 行の伝票で第 2 区画の価格注記が落ちる（草稿で実測）。
     */
    private IBlockElement remarksLabel(SlipPrintDTO data, PdfFont font) {
        Paragraph label = new Paragraph("【備考】").setFont(font).setFontSize(FS_REMARK_LBL)
                .setMarginTop(0).setMarginBottom(0.5f);
        String total = groupTotalText(data);
        if (total == null) return label;
        Table t = new Table(UnitValue.createPercentArray(new float[]{30, 70})).useAllAvailableWidth()
                .setMarginTop(0).setMarginBottom(0.5f);
        t.addCell(new Cell().setBorder(Border.NO_BORDER).setPadding(0)
                .add(new Paragraph("【備考】").setFont(font).setFontSize(FS_REMARK_LBL).setMarginTop(0).setMarginBottom(0)));
        t.addCell(new Cell().setBorder(Border.NO_BORDER).setPadding(0)
                .add(new Paragraph(total).setFont(font).setFontSize(FS_REMARK_LBL)
                        .setTextAlignment(TextAlignment.RIGHT).setMarginTop(0).setMarginBottom(0)));
        return t;
    }

    /** 「2 枚合計 ¥14,744,520」。最後の 1 枚でなければ null */
    static String groupTotalText(SlipPrintDTO data) {
        if (data.getGroupTotalAmount() == null || data.getSheetCount() == null || data.getSheetCount() < 2) return null;
        return data.getSheetCount() + " 枚合計 ¥" + String.format("%,d", data.getGroupTotalAmount().longValue());
    }

    // ====================================================================
    //  印鑑画像読み込み
    // ====================================================================

    private ImageData loadStampData(CompanySettings cs) {
        if (cs.getStampImage() == null || cs.getStampImage().isEmpty()) return null;
        try {
            String base64 = cs.getStampImage();
            if (base64.contains(",")) base64 = base64.substring(base64.indexOf(",") + 1);
            byte[] bytes = Base64.getDecoder().decode(base64);
            return ImageDataFactory.create(flattenStamp(bytes));
        } catch (Exception e) {
            log.warn("Failed to load stamp image: {}", e.getMessage());
            return null;
        }
    }

    /**
     * 印章画像を<b>不透明 RGB</b> へ焼き込む。
     *
     * <p>従来は描画時に {@code setFillOpacity(0.8f)} で淡くしていたが、PDF の透明度は
     * 印刷経路が表現できず、Chrome が頁全体をビットマップ化する（＝Web 印刷が
     * ぼやけた主因）。同じ見た目は「白背景に 80% でブレンドした不透明画像」で
     * 作れる — 印章の下は常に白紙なので視覚結果は同一で、PDF には透明構造
     * （ExtGState / SMask）が一切残らない。</p>
     *
     * <p>PNG のアルファチャンネルもここで白に合成して潰す — アルファ付き画像を
     * そのまま埋めると iText が SMask を書き、それ自体が透明構造になるため。</p>
     */
    static byte[] flattenStamp(byte[] original) throws java.io.IOException {
        BufferedImage src = ImageIO.read(new ByteArrayInputStream(original));
        if (src == null) {
            throw new java.io.IOException("stamp image could not be decoded");
        }
        BufferedImage flat = new BufferedImage(src.getWidth(), src.getHeight(), BufferedImage.TYPE_INT_RGB);
        Graphics2D g = flat.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            g.setColor(Color.WHITE);
            g.fillRect(0, 0, flat.getWidth(), flat.getHeight());
            // 0.8f = 旧 setFillOpacity(0.8f) と同じ淡さを画像側で再現
            g.setComposite(AlphaComposite.getInstance(AlphaComposite.SRC_OVER, 0.8f));
            g.drawImage(src, 0, 0, null);
        } finally {
            g.dispose();
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(flat, "png", out);
        return out.toByteArray();
    }

    // ====================================================================
    //  セルヘルパー
    // ====================================================================

    /**
     * 明細ヘッダーセル — <b>地色を使わず、太い下線で</b>見出しだと伝える。
     *
     * <p>⚠️ 直す前は見出し行がデータ行より <b>+5%</b> 高いだけで（Excel 原本は <b>+35%</b>）、
     * 色も文字も同じ 100% 黒。強弱が無く全体がのっぺりしていた。
     * 一段落とした文字 ＋ 上下の余白 ＋ 下線（{@link #BORDER_HEADER} = 1.2pt、紙面で最も太い線）
     * で「ここは見出し」と目に伝える。</p>
     *
     * <p>🔴 <b>{@code setBackgroundColor} をここへ戻さない</b> — 大王裁定 2026-09-15（64-0）。
     * 一時期 rgb(240,240,240) の帯にしていたが、現場のプリンタのインクではベタ面が汚れて出る。
     * 実物を見ての裁定なので、画面上の見栄えを理由に差し戻さないこと。</p>
     *
     * <p>⚠️ <b>折り返さない。</b> 列は狭く（ダスト引は実質 46.8pt しかない）、
     * 見出しが2行になると表全体が育って脚注が 99mm の崖から落ちる。
     * 入りきらない語は {@code FS_TH_MIN} まで縮めて必ず1行に収める。</p>
     */
    private Cell th(String text, PdfFont font, float colWidthPt) {
        String t = text != null ? text : "\u00A0";
        float avail = colWidthPt - 2f * CELL_PAD_X - 1f;
        float size = FS_TH;
        while (size > FS_TH_MIN && font.getWidth(t, size) > avail) size -= 0.25f;
        return new Cell()
                .add(new Paragraph(t).setFont(font).setFontSize(size)
                        .setFontColor(LABEL_TEXT)
                        .setMarginTop(0).setMarginBottom(0).setFixedLeading(FS_TD * TD_LEADING))
                .setTextAlignment(TextAlignment.CENTER)
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                // 🔴 <b>背景色は使わない</b>（裁定 64-0・大王 2026-09-15 に実物を見て再確認:
                //    「这一行的灰色去掉、打印出来实测效果很不好、污突突的」）。
                //    会社のプリンタはインクが薄く、地色を敷くと<b>紙が汚れて見える</b>。
                //    区切りは<b>太い下線</b>で付ける —— 強調は文字そのもの（太字・濃い色・大きさ）で。
                .setBorder(BORDER)
                .setBorderBottom(BORDER_HEADER)
                .setMinHeight(ROW_HEIGHT)
                .setPadding(TH_PAD_Y).setPaddingLeft(CELL_PAD_X).setPaddingRight(CELL_PAD_X);
    }

    /**
     * 品名セル — <b>折り返さない</b>（Excel と同じ）。
     *
     * <p>Excel の伝票が4年間ずっと「1行=同じ高さ」だったのは、品名がセル幅を超えたら
     * 折り返さず切れる仕様だったから。行高が恒定 → 3連の総高さが恒定 → 脚注
     * （印紙代/価格説明）の居場所が常に確保される。Web 版は折り返しを許していたため、
     * 長い品名が1つあるだけで行が育ち、<b>脚注が99mmの崖から静かに落ちていた</b>
     * （2026-08-15 の最悪ケース実測で発覚）。</p>
     *
     * <p>対処は Excel より一段だけ丁寧に: まず字号を 7.5pt まで縮めて収まりを試み、
     * それでも超える分は幅で切り詰める（切り捨ては末尾から。品名の識別情報が
     * 括弧内に来る品目があるため、7.5pt での収容を優先する）。</p>
     */
    private Cell tdProduct(String text, PdfFont font, float colWidthPt) {
        String t = text != null ? text : "\u00A0";
        float avail = colWidthPt - 2f * CELL_PAD_X - 1f; // padding(左右) + 罫線ぶん
        float size = FS_PRODUCT;
        if (font.getWidth(t, size) > avail) {
            size = Math.max(7.5f, avail / font.getWidth(t, 1f));
            if (font.getWidth(t, size) > avail) {
                StringBuilder sb = new StringBuilder();
                for (char c : t.toCharArray()) {
                    if (font.getWidth(sb.toString() + c, size) > avail) break;
                    sb.append(c);
                }
                t = sb.length() > 0 ? sb.toString() : t.substring(0, 1);
            }
        }
        return new Cell()
                .add(new Paragraph(t).setFont(font).setFontSize(size)
                        .setMarginTop(0).setMarginBottom(0).setFixedLeading(FS_TD * TD_LEADING))
                .setTextAlignment(TextAlignment.LEFT)
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .setBorder(BORDER)
                .setPadding(0.5f).setPaddingLeft(CELL_PAD_X).setPaddingRight(CELL_PAD_X);
    }

    /** 明細データセル — maxHeight除去(NotoSerifCJKのメトリクスが大きくクリップされるため) */
    private Cell td(String text, PdfFont font, TextAlignment align) {
        return new Cell()
                .add(new Paragraph(text != null ? text : "\u00A0").setFont(font).setFontSize(FS_TD)
                        .setMarginTop(0).setMarginBottom(0).setFixedLeading(FS_TD * TD_LEADING))
                .setTextAlignment(align)
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .setBorder(BORDER)
                .setPadding(0.5f).setPaddingLeft(CELL_PAD_X).setPaddingRight(CELL_PAD_X);
    }

    /** 明細データセル (中央揃え、小さめフォント) */
    private Cell tdCenter(String text, PdfFont font, float fontSize) {
        return new Cell()
                .add(new Paragraph(text != null ? text : "\u00A0").setFont(font).setFontSize(fontSize)
                        .setMarginTop(0).setMarginBottom(0).setFixedLeading(FS_TD * TD_LEADING))
                .setTextAlignment(TextAlignment.CENTER)
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .setBorder(BORDER)
                .setMinHeight(ROW_HEIGHT)
                .setPadding(0.5f).setPaddingLeft(CELL_PAD_X).setPaddingRight(CELL_PAD_X);
    }

    /** 明細データセル (太字 — 実Bold字体 NotoSansCJKjp-Bold。読めない時だけ emphasize が
     *  合成ボールドへ落とす。矢量のまま・透明度なし) */
    private Cell tdBold(String text, PdfFont font, PdfFont boldFont, TextAlignment align) {
        return new Cell()
                .add(emphasize(new Paragraph(text != null ? text : "\u00A0")
                                .setFont(font).setFontSize(FS_TD), boldFont)
                        .setMarginTop(0).setMarginBottom(0).setFixedLeading(FS_TD * TD_LEADING))
                .setTextAlignment(align)
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .setBorder(BORDER)
                .setPadding(0.5f).setPaddingLeft(CELL_PAD_X).setPaddingRight(CELL_PAD_X);
    }

    /** ヘッダーラベルセル (背景なし — Excel準拠) */
    private Cell lbl(String text, PdfFont font) {
        return new Cell()
                .add(new Paragraph(text).setFont(font).setFontSize(FS_LBL)
                        .setFontColor(LABEL_TEXT)
                        .setMarginTop(0).setMarginBottom(0).setFixedLeading(FS_LBL * HDR_LEADING)
                        .setTextAlignment(TextAlignment.CENTER))
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .setBorder(BORDER_HEADER_INFO)
                .setMinHeight(HEADER_ROW_HEIGHT)
                .setPadding(HEADER_INFO_PAD_Y).setPaddingLeft(CELL_PAD_X).setPaddingRight(CELL_PAD_X);
    }

    /** ヘッダー値セル（強調 — 伝票No と同格。探す人が最初に見る数字） */
    private Cell valEmph(String text, PdfFont font, PdfFont boldFont) {
        return new Cell()
                .add(emphasize(new Paragraph(text).setFont(font).setFontSize(FS_SLIPNO), boldFont)
                        .setMarginTop(0).setMarginBottom(0).setFixedLeading(FS_SLIPNO * HDR_LEADING))
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .setBorder(BORDER_HEADER_INFO)
                .setMinHeight(HEADER_ROW_HEIGHT)
                .setPadding(HEADER_INFO_PAD_Y).setPaddingLeft(CELL_PAD_X).setPaddingRight(CELL_PAD_X);
    }

    /** ヘッダー値セル */
    private Cell val(String text, PdfFont font) {
        return new Cell()
                .add(new Paragraph(text).setFont(font).setFontSize(FS_VAL)
                        .setMarginTop(0).setMarginBottom(0).setFixedLeading(FS_VAL * HDR_LEADING))
                .setVerticalAlignment(VerticalAlignment.MIDDLE)
                .setBorder(BORDER_HEADER_INFO)
                .setMinHeight(HEADER_ROW_HEIGHT)
                .setPadding(HEADER_INFO_PAD_Y).setPaddingLeft(CELL_PAD_X).setPaddingRight(CELL_PAD_X);
    }

    // ====================================================================
    //  ミシン目（裁剪線）
    // ====================================================================


    // ====================================================================
    //  フォーマッター
    // ====================================================================

    /**
     * 重量 — <b>Excel 原本と同じ「小数第1位で固定 ＋ kg」</b>に桁区切りを足したもの。
     *
     * <p>⚠️ 直す前は {@code stripTrailingZeros} で末尾の 0 を落としていたので、
     * 同じ列に "777" と "8776.5" が並び、右揃えでも<b>小数点の位置が行ごとにずれて</b>
     * 上下の桁を読み比べられなかった。桁が揃わない原因は "kg" ではなくこれ。
     * Excel の書式は {@code 0.0"kg"}（実測）＝ 常に小数第1位。そこへ揃える。</p>
     *
     * <p>桁区切りは Excel には無いが大王の裁定で足す（金額は既に "¥1,053,120" で
     * 区切っており、同じ表の中で数字の書き方が2種類あるのは揃っていない）。</p>
     */
    private String fWtKg(BigDecimal val) {
        return fQuantity(val, null);
    }

    private String displayUnit(String unit) {
        return unit == null || unit.isBlank() ? "kg" : unit;
    }

    /**
     * 明細行の単位（大王 10-09「kg か 本だけ」・10-10 問答卡 A で紙にも適用）: 記録された単位、空なら品名にタイヤを含めば「本」それ以外は「kg」。
     * PC 画面・統計・OCR 屏と同じ口径（{@link com.scrapmetalrecycling.util.UnitRule}）。<b>見せ方だけ</b> —— 印刷の快照の単位は空のまま、金額・数量は変えない。
     */
    private static String unitOf(SlipPrintDTO.SlipItemPrintDTO item) {
        return com.scrapmetalrecycling.util.UnitRule.effective(item.getUnit(), item.getProductName());
    }

    private String fQuantity(BigDecimal val, String unit) {
        if (val == null || val.compareTo(BigDecimal.ZERO) == 0) return "";
        return String.format("%,.1f", val) + displayUnit(unit);
    }

    private Paragraph quantityTotalParagraph(String text, PdfFont font, float availWidthPt) {
        Paragraph paragraph = new Paragraph(text.isEmpty() ? "\u00A0" : text).setFont(font)
                .setFontSize(FS_WT_VAL).setMarginTop(0).setMarginBottom(0)
                .setTextAlignment(TextAlignment.RIGHT);
        if (text.contains(" · ")) {
            // Mixed quantities may wrap; match the readable table type and avoid default 1.35 leading.
            // 🔴 折り返しが増えた分だけフッターが縦に育ち、99mm の崖から脚注が落ちる。
            //    重量計の欄は狭い（20% = 112.6pt）ので、収まる行数まで字を詰める。
            //    ⚠️ 単位が1種類の伝票（＝実運用のほぼ全部）はこの枝に入らない — 大きい字のまま。
            float size = FS_TD;
            while (size > FS_WT_VAL_MIN
                    && wrappedQuantityLines(text, font, size, availWidthPt) > WT_TOTAL_MAX_LINES) {
                size -= 0.25f;
            }
            paragraph.setFontSize(size).setFixedLeading(size + 1);
            // CJK's default split points can separate 箱6 into 箱 / 6. Only the separator
            // between complete quantity+unit groups is a permitted wrap opportunity here.
            paragraph.setProperty(Property.SPLIT_CHARACTERS,
                    (com.itextpdf.layout.splitting.ISplitCharacters) (glyphs, index) ->
                            glyphs.get(index).getUnicode() == '·');
        }
        return paragraph;
    }

    /**
     * 重量計が何行に折り返すかの見積り。
     *
     * <p>折り返せるのは {@code " · "} の位置<b>だけ</b>（{@code SPLIT_CHARACTERS} でそう決めている）ので、
     * 数量＋単位のかたまりを順に詰めていく貪欲法で数えられる。</p>
     */
    private int wrappedQuantityLines(String text, PdfFont font, float size, float availWidthPt) {
        // ⚠️ 1pt の安全余白。iText の実際の折り返しはこの見積りより 1 行多くなることがあり、
        //    実測では **0.82pt 差**で負けていた（単位 6 種を 2 個ずつ並べると 110.0pt 必要で、
        //    欄の内容幅 110.0pt にちょうど収まらない）。境界で外すと紙が崩れる側に倒れるので、
        //    見積りは**必ず厳しい側**へ寄せる。
        final float SAFETY_PT = 1f;
        String separator = " · ";
        float separatorWidth = font.getWidth(separator, size);
        int lines = 1;
        float used = -1f;
        for (String group : text.split(java.util.regex.Pattern.quote(separator))) {
            float width = font.getWidth(group, size);
            if (used < 0f) {
                used = width;
            } else if (used + separatorWidth + width <= availWidthPt - SAFETY_PT) {
                used += separatorWidth + width;
            } else {
                lines++;
                used = width;
            }
        }
        return lines;
    }

    /** Display grouping only: never write back to totals, tax, inventory or frozen snapshots. */
    private String fQuantityTotals(SlipPrintDTO data) {
        if (data.getItems() == null || data.getItems().isEmpty()
                || data.getItems().stream().allMatch(item -> (item.getUnit() == null || item.getUnit().isBlank())
                        && "kg".equals(unitOf(item)))) {
            // Preserve old snapshots' recorded total, including historical rounding, byte for byte as text.
            // 単位の記録が無く、どの行も kg と見なす旧票だけ（タイヤ＝本が混じれば下で単位ごとに足す）
            return fWtKg(data.getTotalNetWeight());
        }
        java.util.Map<String, BigDecimal> totals = new java.util.LinkedHashMap<>();
        for (var item : data.getItems()) {
            if (item.getNetWeight() != null && item.getNetWeight().signum() != 0) {
                totals.merge(unitOf(item), item.getNetWeight(), BigDecimal::add);
            }
        }
        return totals.entrySet().stream().map(entry -> fQuantity(entry.getValue(), entry.getKey()))
                .filter(value -> !value.isEmpty()).collect(java.util.stream.Collectors.joining(" · "));
    }

    private String fYen(BigDecimal val) {
        if (val == null || val.compareTo(BigDecimal.ZERO) == 0) return "";
        // 整数は桁区切りのみ（¥1,200）。小数が意味を持つ単価だけ小数を残す（¥43.5）。
        // Excel 時代は控=¥43.0 / 本票=¥43 と2連で書式が割れていた — ここで統一。
        BigDecimal stripped = val.stripTrailingZeros();
        if (stripped.scale() <= 0) {
            return "¥" + String.format("%,d", stripped.longValue());
        }
        return "¥" + stripped.toPlainString();
    }

    private String fYenAmt(BigDecimal val) {
        if (val == null || val.compareTo(BigDecimal.ZERO) == 0) return "";
        return "¥" + String.format("%,d", val.intValue());
    }

    private String fAmt(BigDecimal val) {
        if (val == null) return "0";
        return String.format("%,d", val.intValue());
    }

    private String nn(String s) {
        return s != null ? s : "";
    }

    /**
     * 太字フォント。<b>無ければ null</b>（呼び出し側は従来どおり合成ボールドへ落とす）。
     *
     * <p>⚠️ <b>なぜ足したか。</b> このリポジトリには Regular しか無いのに {@code setBold()} が
     * 5 箇所で使われていた。iText の合成ボールドは実装上
     * {@code setTextRenderingMode(FILL_STROKE)} ＋ {@code setLineWidth(fontSize/30)} で、
     * <b>細い字の輪郭を線でなぞって太らせている</b>。画数の多い漢字だと、なぞった線が
     * 字の内側の白を埋めてつぶれる。しかもその5箇所は
     * <b>伝票No・車両No・正味重量・金額・税込額計</b>＝紙でいちばん大事な数字だった
     * （大王「書体が高級でない」2026-08-17 の主因の一つ）。</p>
     *
     * <p>入れたのは Regular と<b>同じ版・同じ寸法</b>の Bold（Noto Sans CJK JP 2.004・
     * SIL OFL 1.1・upm 1000 / asc 1160 / desc -288 / 65,535字 を実測で照合）。
     * メトリクスが同一なので<b>行高も版面も 1pt も動かない</b>。</p>
     */
    private PdfFont loadJapaneseBoldFont() {
        try {
            byte[] b = getClass().getResourceAsStream("/fonts/NotoSansCJKjp-Bold.otf").readAllBytes();
            return PdfFontFactory.createFont(b, "Identity-H");
        } catch (Exception e) {
            log.warn("太字フォントが読めないので合成ボールドへ落とす: {}", e.getMessage());
            return null;
        }
    }

    /**
     * 太字にする。実フォントが在ればそれを使い、無ければ従来どおり合成ボールド。
     * ⚠️ <b>両方を掛けない</b> — 実フォントに setBold() を重ねると二重に太り、直そうとした症状が悪化する。
     */
    private Paragraph emphasize(Paragraph p, PdfFont bold) {
        return bold != null ? p.setFont(bold) : p.setBold();
    }

    /**
     * 日本語フォント読み込み — classpath内蔵フォント優先（環境差異を排除）
     */
    private PdfFont loadJapaneseFont() {
        // 1. classpath内蔵フォント（JARに同梱 → 全環境で同一出力を保証）
        try {
            byte[] fontBytes = getClass().getResourceAsStream("/fonts/NotoSansCJKjp-Regular.otf")
                    .readAllBytes();
            PdfFont font = PdfFontFactory.createFont(fontBytes, "Identity-H");
            log.info("PDF日本語フォント: classpath:/fonts/NotoSansCJKjp-Regular.otf");
            return font;
        } catch (Exception e) {
            log.warn("Classpath font load failed: {}", e.getMessage());
        }

        // 2. システムフォント（フォールバック）
        String[] systemFontPaths = {
            "/usr/share/fonts/google-noto-cjk/NotoSansCJKjp-Regular.otf",
            "C:/Windows/Fonts/msyh.ttc,0",
            "C:/Windows/Fonts/meiryo.ttc,0",
            "/usr/share/fonts/google-noto-cjk/NotoSerifCJKjp-Regular.otf",
        };

        for (String path : systemFontPaths) {
            String filePath = path.contains(",") ? path.substring(0, path.indexOf(",")) : path;
            if (new File(filePath).exists()) {
                try {
                    PdfFont font = PdfFontFactory.createFont(path, "Identity-H");
                    log.info("PDF日本語フォント: {}", path);
                    return font;
                } catch (Exception e) {
                    log.debug("Font load failed: {} - {}", path, e.getMessage());
                }
            }
        }

        // 3. iText内蔵フォント（最終フォールバック）
        try {
            PdfFont font = PdfFontFactory.createFont("HeiseiMin-W3", "UniJIS-UCS2-H");
            log.info("PDF日本語フォント: HeiseiMin-W3 (built-in)");
            return font;
        } catch (Exception e) {
            throw new RuntimeException("No font available for PDF generation", e);
        }
    }

    /**
     * 「金額のみの調整行」か（運賃・ダスト費の控除など）。
     * 判定規則は SlipLineCalculator.compute（旧 SlipService.calculateAndBuildItem）と同じ形の署名で、
     * 重量群・単価がすべて 0 で金額だけが 0 でない行。
     */
    private static boolean isAdjustmentRow(SlipPrintDTO.SlipItemPrintDTO it) {
        java.math.BigDecimal amt = it.getAmount();
        if (amt == null || amt.signum() == 0) return false;
        return zero(it.getGrossWeight()) && zero(it.getEmptyWeight())
                && zero(it.getDustDeduction()) && zero(it.getWeightDeduction())
                && zero(it.getNetWeight()) && zero(it.getUnitPrice());
    }

    /** ダスト引 + 重量引の合算（v2 で列を1本化。どちらも無ければ null → 空欄） */
    private static BigDecimal sumDeduction(SlipPrintDTO.SlipItemPrintDTO it) {
        BigDecimal d = it.getDustDeduction();
        BigDecimal w = it.getWeightDeduction();
        if (d == null && w == null) return null;
        return (d == null ? BigDecimal.ZERO : d).add(w == null ? BigDecimal.ZERO : w);
    }

    private static boolean zero(java.math.BigDecimal v) {
        return v == null || v.signum() == 0;
    }

    /**
     * 署名の PNG を読む。<b>読めなければ null</b>（例外を投げない）。
     *
     * <p>🔴 ここで投げると、壊れた署名が 1 枚在るだけで<b>その伝票が永久に印刷できなくなる</b>。
     * 紙は署名が無くても出るのが正（客が居ない自主発行・新裁定 13）。</p>
     */
    private static ImageData decodeSignature(byte[] png) {
        if (png == null || png.length == 0) return null;
        try {
            byte[] black = inkToBlack(png);
            return black == null ? null : ImageDataFactory.create(black);
        } catch (java.io.IOException | RuntimeException e) {
            log.warn("署名の画像を読めませんでした（署名なしで印刷します）: {}", e.getMessage());
            return null;
        }
    }

    /**
     * 署名の筆跡を<b>純黒</b>にし、白地の不透明な灰度画像へ焼き直す。筆跡の外側の余白は切り落とす。
     *
     * <ul>
     *   <li>🔴 <b>純黒</b> —— 2026-09-27 大王「签名笔迹印成纯黑」。iPad の筆色 {@code #111827} は
     *       青みの黒で、カラープリンタでは<b>墨色の青</b>に刷れていた。筆色を変えても、既に保存
     *       された署名は変わらないので、刷る側で直す。濃さは「白からどれだけ離れているか」で測り、
     *       最も濃い点が 0（黒）になるよう引き伸ばす —— 線の縁の中間調は残るので、ぎざぎざにならない。</li>
     *   <li>🔴 <b>不透明</b> —— iPad の画布は透明地で、そのまま埋めると iText が SMask を書く。
     *       PDF の透明構造は Chrome に頁全体をビットマップ化させる（{@link #flattenStamp} と同じ理由・
     *       {@code PdfServiceTransparencyGuardTest}）。枠の中は白紙なので白地で見た目は同じ。</li>
     *   <li><b>余白を切る</b> —— 客は画布のどこにでも書く。画布ごと枠へ入れると、線が画布の端に
     *       寄っていればそのまま枠の端に寄る。筆跡だけを切り出して、枠の中の置き場所を
     *       {@link SignatureCellRenderer} が決める。</li>
     * </ul>
     *
     * @return 筆跡が 1 点も無いときは {@code null}（何も描かない）
     */
    static byte[] inkToBlack(byte[] original) throws java.io.IOException {
        BufferedImage src = ImageIO.read(new ByteArrayInputStream(original));
        if (src == null) throw new java.io.IOException("signature image could not be decoded");
        int w = src.getWidth(), h = src.getHeight();
        int[] ink = new int[w * h];   // 0 = 白紙 … 255 = 最も濃い
        int maxInk = 0;
        for (int yy = 0; yy < h; yy++) {
            for (int xx = 0; xx < w; xx++) {
                int argb = src.getRGB(xx, yy);
                int a = argb >>> 24, r = (argb >> 16) & 0xff, g = (argb >> 8) & 0xff, b = argb & 0xff;
                // 白地に重ねたときの明るさ（透明な画素は白紙）
                double lum = 0.299 * r + 0.587 * g + 0.114 * b;
                double onWhite = (lum * a + 255.0 * (255 - a)) / 255.0;
                int v = (int) Math.round(255.0 - onWhite);
                ink[yy * w + xx] = v;
                if (v > maxInk) maxInk = v;
            }
        }
        // 紙の地の汚れ程度（圧縮ノイズ・ごく薄い灰）は筆跡と見なさない
        final int noise = 24;
        if (maxInk <= noise) return null;
        int minX = w, minY = h, maxX = -1, maxY = -1;
        for (int i = 0; i < ink.length; i++) {
            int v = ink[i] <= noise ? 0 : Math.min(255, Math.round(ink[i] * 255f / maxInk));
            ink[i] = v;
            if (v > 0) {
                int xx = i % w, yy = i / w;
                if (xx < minX) minX = xx;
                if (xx > maxX) maxX = xx;
                if (yy < minY) minY = yy;
                if (yy > maxY) maxY = yy;
            }
        }
        int margin = 4;
        minX = Math.max(0, minX - margin); minY = Math.max(0, minY - margin);
        maxX = Math.min(w - 1, maxX + margin); maxY = Math.min(h - 1, maxY + margin);
        int cw = maxX - minX + 1, ch = maxY - minY + 1;
        BufferedImage out = new BufferedImage(cw, ch, BufferedImage.TYPE_BYTE_GRAY);
        java.awt.image.WritableRaster raster = out.getRaster();
        for (int yy = 0; yy < ch; yy++) {
            for (int xx = 0; xx < cw; xx++) {
                raster.setSample(xx, yy, 0, 255 - ink[(yy + minY) * w + (xx + minX)]);
            }
        }
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        ImageIO.write(out, "png", bytes);
        return bytes.toByteArray();
    }

    /**
     * 「ごサイン」枠に署名を描く。
     *
     * <h2>🔴 版面を 1pt も動かさないための作り</h2>
     *
     * <p>セルの中身として画像を足すと<b>行が伸びる</b>。この紙は 99mm を 3 段に割っており、
     * 最上段の脚注の余白は実測で 15.68pt しか無い —— 数 pt 伸びるだけで
     * <b>顧客の登録番号が黙って紙から消える</b>（テストは赤くならない・操作員も気づかない）。</p>
     *
     * <p>だから<b>レイアウトが終わった後</b>に、セルが既に確保した矩形の中へ描く。
     * 描画は占有領域を変えないので、版面は署名が在っても無くても<b>同一</b>。</p>
     */
    private static final class SignatureCellRenderer extends CellRenderer {
        /** 「ごサイン」のラベルを踏まないために左へ空ける幅（FS_SIGN 4 文字ぶん + 余白） */
        private static final float LABEL_RESERVE = 30f;
        private static final float PAD = 2f;

        private final ImageData signature;

        SignatureCellRenderer(Cell modelElement, ImageData signature) {
            super(modelElement);
            this.signature = signature;
        }

        /** ⚠️ iText は分割・再試行のたびに新しい renderer を要求する。忘れると描かれない */
        @Override
        public IRenderer getNextRenderer() {
            return new SignatureCellRenderer((Cell) getModelElement(), signature);
        }

        @Override
        public void draw(DrawContext drawContext) {
            super.draw(drawContext);
            Rectangle box = getOccupiedAreaBBox();
            float availW = box.getWidth() - PAD * 2 - LABEL_RESERVE;
            float availH = box.getHeight() - PAD * 2;
            if (availW <= 1f || availH <= 1f) return;          // 枠が潰れている日は描かない
            float ratio = signature.getWidth() / signature.getHeight();
            float h = Math.min(availH, availW / ratio);
            float w = h * ratio;
            // 🔴 ラベルの右に空いた範囲の<b>左右中央</b>・上下中央（2026-09-27 大王「签名往左移，
            //    不要太靠右」）。以前は右詰めで、枠の右端に貼り付いて見えていた。
            //    ラベル（左下）の分は LABEL_RESERVE で空けてあるので重ならない。
            float x = box.getLeft() + PAD + LABEL_RESERVE + (availW - w) / 2f;
            float y = box.getBottom() + PAD + (availH - h) / 2f;
            drawContext.getCanvas().addImageFittedIntoRectangle(
                    signature, new Rectangle(x, y, w, h), false);
        }
    }

}
