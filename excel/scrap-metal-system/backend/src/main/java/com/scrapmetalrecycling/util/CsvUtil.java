package com.scrapmetalrecycling.util;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * 税理士提出CSV用のバイトレベルCSVライター。
 *
 * 実物CSV（Excel由来）の形式を忠実に再現するための厳格な規約:
 *   - UTF-8 with BOM (EF BB BF)
 *   - 改行は <b>CRLF</b>（大王が毎月実際に税理士へ送っている 2026-06〜08 の実物 9 ファイルは全部 CRLF。
 *     2026-10-10 に LF から改めた。6 月の LF 版は仓库内の回帰サンプルとして残る＝比較は改行を揃えて行う）。
 *     PrintWriter/println はプラットフォーム依存のため使わず、"\r\n" をバイトとして明示的に書き込む
 *   - 末尾行にも必ず CRLF
 *   - クォートは一切行わない（実物サンプルに 0x22 が1バイトも存在しない）
 *   - 空フィールドは長さゼロ
 */
public final class CsvUtil {

    /** UTF-8 BOM: EF BB BF */
    public static final byte[] UTF8_BOM = {(byte) 0xEF, (byte) 0xBB, (byte) 0xBF};

    private CsvUtil() {
    }

    /**
     * 行リストを BOM + CRLF 区切りの CSV バイト列に変換する。
     * 各行は既にカンマ結合済みの文字列であること（クォート処理は行わない）。
     */
    public static byte[] toCsvBytes(List<String> lines) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.writeBytes(UTF8_BOM);
        for (String line : lines) {
            out.writeBytes(line.getBytes(StandardCharsets.UTF_8));
            out.write('\r');
            out.write('\n');
        }
        return out.toByteArray();
    }

    /**
     * 同じ BOM＋LF 版。税理士 CSV 以外（法定台帳の CSV など、改行を LF で渡している出力）用。
     * 税理士 3 本は {@link #toCsvBytes}（CRLF・大王の実発送に合わせた 2026-10-10）。
     */
    public static byte[] toCsvBytesLf(List<String> lines) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.writeBytes(UTF8_BOM);
        for (String line : lines) {
            out.writeBytes(line.getBytes(StandardCharsets.UTF_8));
            out.write('\n');
        }
        return out.toByteArray();
    }

    /** フィールド配列をカンマ結合して1行にする（クォートなし・エスケープなし） */
    public static String joinFields(String... fields) {
        return String.join(",", fields);
    }

    /**
     * クォートなしCSVの構造を壊す文字を自由記述フィールドから無害化する
     * （バイト忠実制約のない付随CSV — 待確認出荷一覧/作廃仕入一覧 — 専用。
     *  黄金サンプル準拠の3本CSVには適用しない。そちらはプリフライト検査11
     *  DELIMITER_SAFETY が生成をブロックする）:
     *   - カンマ(0x2C) → 読点「、」（列ずれ防止）
     *   - CRLF / CR / LF → 半角スペース1個（行分裂防止）
     *   - ダブルクォート(0x22) → 除去（実物形式にクォートは1バイトも存在しない）
     *   - null → 空文字列
     */
    public static String sanitizeField(String value) {
        if (value == null) {
            return "";
        }
        return value.replace("\r\n", " ")
                .replace('\r', ' ')
                .replace('\n', ' ')
                .replace(',', '、')
                .replace("\"", "");
    }
}
