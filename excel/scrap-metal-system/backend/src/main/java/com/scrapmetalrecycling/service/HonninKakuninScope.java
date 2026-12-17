package com.scrapmetalrecycling.service;

import java.time.LocalDate;

/**
 * 本人確認書に出す取引の範囲（大王 2026-12-17）。<b>この線の唯一の置き場</b>。
 *
 * <p>2026-09-26 より前は旧 Excel から取り込んだ取引で、証明書の写し・生年月日・受付の記録を 1 件も持たない。
 * 本人確認書にしても本人確認の中身が無いので、探す・期間でまとめる・1 枚刷るのどの口でも出さない。
 * <b>取引そのものは伝票と法定台帳にそのまま残る</b>（台帳の一覧・CSV は絞らない）。画面には必ずこの範囲を書く。</p>
 */
final class HonninKakuninScope {

    /** 出す取引の最初の日（この日を含む） */
    static final LocalDate START = LocalDate.of(2026, 9, 26);

    /** 台帳（別名 {@code l}）の行が範囲に入る条件 */
    static final String IN_SCOPE_L = "l.transacted_on >= DATE '" + START + "'";

    static final String REASON = "本人確認書は 2026年9月26日以降の取引だけです（それより前は旧 Excel の記録です）";

    private HonninKakuninScope() {}
}
