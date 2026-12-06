package com.scrapmetalrecycling.util;

import com.itextpdf.kernel.colors.DeviceRgb;
import com.itextpdf.layout.borders.SolidBorder;

/**
 * 会社が出す紙の「顔」を決める寸法と色。
 *
 * <p><b>なぜ在るか。</b> この会社は4種類の紙を出すが、字号も線も灰色も全部バラバラだった
 * （表頭の灰色だけで3種類 — 伝票 240,240,240 / 支払明細書 238 / 請求書 235,238,242 の青み）。
 * 2枚並べると同じ会社の紙に見えない。大王の「全部の書体が高級でない」（2026-08-17）の
 * 構造的な原因の一つ。</p>
 *
 * <p>値の出どころは <b>伝票</b>（{@code PdfService}）。あの紙は毎日 50〜90 枚、
 * 当場で客に手渡すもので、2026-08-18 に大王の目で承認されている。<b>実物のプリンタで
 * 通ることが実証された値</b>なので、ここを基準にする。</p>
 *
 * <p>⚠️ <b>伝票の値を全部写してはいけない。</b> 伝票は A4 に 3×99mm を敷き詰める紙で、
 * <b>縦の余白が最も希少な資源</b>という前提で定数が決まっている。一方この定数を使う
 * 支払明細書・請求書は<b>流し込み</b>（溢れれば次頁へ行く）で、その制約が無い。
 * 「99mm へ押し込むための妥協」だった値まで写すと、<b>余裕のある紙をわざわざ窮屈にする</b>。
 * 写さなかった値と理由は下の {@code NOT_COPIED} に書いてある。</p>
 */
public final class PdfPaperStyle {

    private PdfPaperStyle() {}

    // ── 字号 ──────────────────────────────────────────────
    /** 標題。「同じ会社の紙」と分かる最大の合図 */
    public static final float FS_TITLE = 18f;
    /** 発行者（自社）名 */
    public static final float FS_COMPANY = 11f;
    /** 相手の名前。⚠️ 大王が伝票で「小さい」と裁定した字号（12→16） */
    public static final float FS_CUST = 16f;
    /** 相手の名前の下限。長すぎる名前だけここまで落とす（保険。実測ではほぼ発動しない） */
    public static final float FS_CUST_MIN = 11f;
    /** 敬称は名前より一回り小さく。伝票の 12/16 の比 */
    public static final float HONORIFIC_RATIO = 0.75f;
    /** 表の見出し。⚠️ データより<b>大きい</b>のが伝票の作法 */
    public static final float FS_TH = 10f;
    /** 表のデータ */
    public static final float FS_TD = 9.5f;
    /** ラベル（項目名） */
    public static final float FS_LBL = 8.5f;
    /** 値 */
    public static final float FS_VAL = 9.5f;
    /** 合計の値 */
    public static final float FS_TOTAL_VAL = 13f;
    /**
     * 会社住所・脚注などの小さい字。
     * ⚠️ <b>伝票の 6.5pt は写さない。</b> {@code PdfService} 自身が
     * 「5.5pt は印刷の可読限界を割っていた」と書いており 6.5 はその隣。
     * 縦予算の無い紙でわざわざ読みにくくする理由が無い。
     */
    public static final float FS_SMALL = 8.5f;

    // ── 線 ────────────────────────────────────────────────
    /** 表の内側。⚠️ 0.4pt が飛ばないことは伝票の実紙で実証済み */
    public static final SolidBorder BORDER = new SolidBorder(0.4f);
    /**
     * 表頭の下線。「ここまでが見出し」を線の太さで言う。
     *
     * <p>⚠️ <b>外枠(1.0)より太いのは誤りではない</b> — 大王裁定 2026-09-15（64-0）で
     * 紙から地色を落としたため、<b>見出しと明細の境目を語るものがこの一本しか残っていない</b>。
     * 0.75 のままだと内側罫線(0.4)との差が肉眼で出ず、見出し行が明細行に埋もれる。</p>
     */
    public static final SolidBorder BORDER_HEADER = new SolidBorder(1.2f);
    /** 表の外枠 */
    public static final SolidBorder BORDER_OUTER = new SolidBorder(1.0f);
    /**
     * 宛名の下線。
     * ⚠️ <b>1.0 にしない</b> — 表の外枠と同じ太さになり、宛名が表の一部に見える。
     */
    public static final SolidBorder BORDER_CUST_RULE = new SolidBorder(0.8f);

    // ── 色 ────────────────────────────────────────────────
    /** 本文。⚠️ 純黒はレーザーで潰れる */
    public static final DeviceRgb GRAY_TEXT = new DeviceRgb(51, 51, 51);
    /** 見出しの文字。毎回同じことしか書いていない語は一段落として、数字を浮かせる */
    public static final DeviceRgb LABEL_TEXT = new DeviceRgb(90, 90, 90);
    // 🔴 <b>この会社が出す紙に地色（背景色）は 1 箇所も置かない</b> — 大王裁定 2026-09-15（64-0）。
    //    現場のプリンタはインクの質が悪く、ベタ面は汚れて出る。実物を刷った上での判断なので
    //    「画面で見ると締まる」を理由に戻さないこと。
    //    表頭は BORDER_HEADER(1.2pt) の下線で、ラベル格は LABEL_TEXT の字色と枠線で語る。
    //    （かつてここに HEADER_BG = rgb(240,240,240) があり、4 帳票が帯にしていた）

    // ── 余白 ──────────────────────────────────────────────
    /** セルの左右余白。⚠️ 横方向なので縦予算とは無関係 */
    public static final float CELL_PAD_X = 2.5f;
    /**
     * セルの上下余白。
     * ⚠️ <b>伝票の TH_PAD_Y=1f は写さない。</b> あれは見出し行を薄い帯へ潰す圧縮装置で、
     * A4 でデータ行より薄い見出しは間が抜ける。
     */
    public static final float CELL_PAD_Y = 3f;

    // ── 印章 ──────────────────────────────────────────────
    /**
     * 会社印の一辺(pt)。
     * ⚠️ これは 99mm の都合ではなく<b>実物の角印 21mm 角の実寸</b>なので、
     * 流し込みの紙でも同じ値を使う（同じ印が同じ大きさで出るべき）。
     */
    public static final float STAMP_SIZE = 58f;

    /**
     * ⚠️ <b>意図的に写さなかった伝票の値</b>（写すと害になるもの）:
     * <ul>
     *   <li>{@code FS_INFO/FS_NOTE = 6.5} … 可読限界の隣。縦予算が無い紙で使う理由が無い</li>
     *   <li>{@code TH_PAD_Y = 1f} … 見出しを潰す圧縮装置</li>
     *   <li>{@code setFixedLeading(size*1.15)} … 「99mm の縦予算は最も希少なので返す」ための技。
     *       <b>返す先が無い紙で返すと、名前が下の要素に近づく＝大王が怒った症状を再現する</b></li>
     *   <li>{@code ROW_HEIGHT / HEADER_ROW_HEIGHT / TOTAL_ROWS} … 行高恒定→3連の総高恒定→
     *       脚注の居場所、という 99mm 専用の因果</li>
     *   <li>{@code MM / SECTION_H / STAMP_X / COMPANY_COL_*} … 3連伝票の座標系。概念が存在しない</li>
     * </ul>
     */
    public static final String NOT_COPIED = "上の javadoc を読むこと";
}
