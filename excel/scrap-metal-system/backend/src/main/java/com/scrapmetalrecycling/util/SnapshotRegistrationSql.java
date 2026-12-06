package com.scrapmetalrecycling.util;

/**
 * 印刷控え（{@code slip_print_snapshots.snapshot_json}）から<b>紙に刷った登録番号</b>だけを抜く SQL の唯一の置き場。
 * 出納帳の摘要（{@code SlipMapper.findLatestPrintedRegistration}）と法定台帳（{@code LegalLedgerExportService}）が使う。
 *
 * <h3>なぜ本文の頭 {@value #HEAD_CHARS} 字だけを探すのか（2026-10-30 本番実測）</h3>
 * <p>控えには署名の PNG が入っていて 1 枚平均 69KB ある。しかも番号を持つ控えは 2,259 枚中 363 枚だけで、
 * 残りは正規表現が<b>本文の最後まで</b>空振りする。10 月の出納帳（1,819 枚）で 628ms ——
 * 月表示の後端時間の半分近くがここだった。{@code left()} で頭だけにすると PostgreSQL は
 * 圧縮された本文を頭だけ解凍する（TOAST の部分解凍）ので 125ms、取れる番号は 312 件で同じ。</p>
 *
 * <p>番号は {@link com.scrapmetalrecycling.dto.SlipPrintDTO} の宣言順で 6 番目（伝票番号・種別・取引日・
 * 客名 100 字・取引住所 300 字の後）に書かれる。本番の控え 2,259 枚の最大位置は 174 字目。
 * 前に来る項目が全部最大長でも頭 {@value #HEAD_CHARS} 字に収まることを {@code SnapshotRegistrationSqlTest} が固定する。
 * 🔴 {@code SlipPrintDTO} で番号より前に長い項目を足すときは、その試験が赤くなる —— ここの字数を見直すこと。</p>
 *
 * <p>jsonb への変換はしない —— 1 行でも壊れた JSON があると問い合わせごと落ちる（壊れた行は null になるだけ）。</p>
 *
 * <p>MyBatis の注釈に入れるので {@code static final String} の定数式にしてある。</p>
 */
public final class SnapshotRegistrationSql {

    private SnapshotRegistrationSql() {}

    /** 本文の頭から探す字数 */
    public static final int HEAD_CHARS = 4000;

    /** 使い方: {@code OPEN + "p.snapshot_json" + CLOSE} */
    public static final String OPEN = "substring(left(";

    public static final String CLOSE =
            ", " + HEAD_CHARS + ") from '\"customerInvoiceRegistration\"\\s*:\\s*\"([^\"]*)\"')";
}
