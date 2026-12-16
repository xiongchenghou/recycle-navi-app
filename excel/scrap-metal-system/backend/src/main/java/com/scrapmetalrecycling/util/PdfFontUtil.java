package com.scrapmetalrecycling.util;

import com.itextpdf.io.font.FontProgram;
import com.itextpdf.io.font.FontProgramFactory;
import com.itextpdf.io.font.TrueTypeFont;
import com.itextpdf.kernel.font.PdfFont;
import com.itextpdf.kernel.font.PdfFontFactory;
import com.itextpdf.layout.element.Paragraph;
import com.itextpdf.layout.element.Text;
import lombok.extern.slf4j.Slf4j;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.lang.ref.SoftReference;

/**
 * PDF用日本語フォントローダー（共有ユーティリティ）
 *
 * 優先順位:
 *   1. クラスパス同梱の NotoSansCJKjp-Regular.otf
 *   2. OS別のシステムフォント
 *   3. iText font-asian の HeiseiMin-W3（最終フォールバック）
 *
 * PdfFont はドキュメント間で共有できないため、呼び出しごとに新規生成する。
 * 読み込み済みの字形（FontProgram）は共有する: 同梱フォントは 2 書体で約 33MB あり、本番の jar からは
 * 1 枚刷るたびに伸長し直していた（実測で 1 枚の作成時間の約 9 割・大王 2026-12-16「極めて遅い」）。
 * ヒープ（512MB）が詰まれば手放せるよう SoftReference で持つ。
 */
@Slf4j
public final class PdfFontUtil {

    private PdfFontUtil() {
    }

    private static final Bundled REGULAR = new Bundled("/fonts/NotoSansCJKjp-Regular.otf");
    private static final Bundled BOLD = new Bundled("/fonts/NotoSansCJKjp-Bold.otf");

    /** 同梱フォント 1 書体。最初に使ったときだけ読み、以後は同じ FontProgram を返す */
    private static final class Bundled {
        private final String path;
        private SoftReference<FontProgram> cached = new SoftReference<>(null);

        Bundled(String path) {
            this.path = path;
        }

        synchronized FontProgram get() throws IOException {
            FontProgram program = cached.get();
            if (program == null) {
                try (InputStream in = PdfFontUtil.class.getResourceAsStream(path)) {
                    if (in == null) throw new IOException("同梱フォントが見つからない: " + path);
                    program = FontProgramFactory.createFont(in.readAllBytes(), false);
                }
                // 字形の本体は最初の 1 回だけ共有の読み口から取り出される。渡す前に済ませ、以後は読むだけにする（同時に刷っても混ざらない）
                if (program instanceof TrueTypeFont ttf) ttf.getFontStreamBytes();
                cached = new SoftReference<>(program);
            }
            return program;
        }
    }

    public static PdfFont loadJapaneseFont() {
        try {
            return PdfFontFactory.createFont(REGULAR.get(), "Identity-H");
        } catch (Exception e) {
            log.warn("Classpath font load failed: {}", e.getMessage());
        }

        String[] systemFontPaths = {
            "/usr/share/fonts/google-noto-cjk/NotoSansCJKjp-Regular.otf",
            "C:/Windows/Fonts/msyh.ttc,0",
            "C:/Windows/Fonts/meiryo.ttc,0",
        };
        for (String path : systemFontPaths) {
            String filePath = path.contains(",") ? path.substring(0, path.indexOf(",")) : path;
            if (new File(filePath).exists()) {
                try {
                    return PdfFontFactory.createFont(path, "Identity-H");
                } catch (Exception e) {
                    log.debug("Font load failed: {} - {}", path, e.getMessage());
                }
            }
        }

        try {
            return PdfFontFactory.createFont("HeiseiMin-W3", "UniJIS-UCS2-H");
        } catch (Exception e) {
            throw new RuntimeException("No font available for PDF generation", e);
        }
    }

    /**
     * 太字フォント。<b>読めなければ null を返す</b>（例外を投げない）。
     *
     * <p><b>なぜ足したか。</b> このリポジトリには長らく Regular しか無く、伝票では
     * {@code setBold()} が5箇所で使われていた。iText の合成ボールドは実装上
     * {@code setTextRenderingMode(FILL_STROKE)} ＋ {@code setLineWidth(fontSize/30)} で
     * <b>細い字の輪郭を線でなぞって太らせる</b>もので、画数の多い漢字は内側の白が埋まってつぶれる。
     * 大王「書体が高級でない」（2026-08-17）の実測された原因の一つ。</p>
     *
     * <p>⚠️ <b>Regular と非対称なのは意図的。</b> {@link #loadJapaneseFont()} は
     * null を返せない（フォントが無ければ紙が出ない）ので3段フォールバック＋最後は例外。
     * こちらは<b>「合成ボールドへ降格する」という劣化先が在る</b>ので classpath だけを見て、
     * 駄目なら null を返す。OS フォントを探しても jar に同梱している以上ヒットする経路が無い。</p>
     */
    public static PdfFont loadJapaneseBoldFont() {
        try {
            return PdfFontFactory.createFont(BOLD.get(), "Identity-H");
        } catch (Exception e) {
            log.warn("太字フォントが読めないので合成ボールドへ落とす: {}", e.getMessage());
            return null;
        }
    }

    /**
     * 太字にする。実フォントが在ればそれを使い、無ければ従来どおり合成ボールド。
     *
     * <p>⚠️ <b>両方を掛けない。</b> 実フォントに {@code setBold()} を重ねると二重に太り、
     * 直そうとした症状（にじみ・つぶれ）が悪化する。</p>
     */
    public static Paragraph emphasize(Paragraph p, PdfFont bold) {
        return bold != null ? p.setFont(bold) : p.setBold();
    }

    /** {@link #emphasize(Paragraph, PdfFont)} の Text 版（行の中で値だけ太らせるとき） */
    public static Text emphasize(Text t, PdfFont bold) {
        return bold != null ? t.setFont(bold) : t.setBold();
    }
}
