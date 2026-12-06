package com.scrapmetalrecycling.dto;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

/**
 * 商品管理「価格表」の一括保存（大王 2026-10-27・草稿 XxEAFyLwKjwamDkekdNYAV・裁定 155〔仮番〕）。
 *
 * <p>前端は開表時の値を {@code expected} に載せて送る。後端は行をロックしてから比べ、
 * 違っていた格（他の人が先に変えた）は書かずに {@link Conflict} で返す。他の格はそのまま保存する。</p>
 */
public final class PriceGridSave {

    private PriceGridSave() {}

    /** {@code field}: BUY（買値）／SALE（売値・税抜）。SALE の {@code value} が null は「未設定へ戻す」 */
    public record Cell(Long productId, String field, BigDecimal expected, BigDecimal value) {}

    public record Request(List<Cell> cells) {}

    /** 書かなかった格。{@code current} は今の値、誰がいつ変えたかは価格履歴の最新行（取れなければ null） */
    public record Conflict(Long productId, String field, BigDecimal current, String changedBy, LocalDateTime changedAt) {}

    public record Result(int saved, List<Conflict> conflicts) {}
}
