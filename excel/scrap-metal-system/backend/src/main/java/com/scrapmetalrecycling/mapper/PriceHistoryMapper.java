package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.PriceHistory;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface PriceHistoryMapper extends BaseMapper<PriceHistory> {

    /**
     * 品目ごとに「単価が実際に動いた」最新時刻（商品選択の ▲▼ の鮮度・2026-09-26）。
     * <p>old_price = new_price の行（RENAME・ダスト率だけの変更）は値動きではないので数えない。
     * 一覧 1 回につき 1 本の集計で、品目ごとに引かない。</p>
     */
    @Select("SELECT product_id AS \"productId\", MAX(created_at) AS \"changedAt\" FROM price_history " +
            "WHERE old_price IS DISTINCT FROM new_price GROUP BY product_id")
    List<java.util.Map<String, Object>> findLatestPriceChangeTimes();

    @Select("SELECT MAX(created_at) FROM price_history " +
            "WHERE product_id = #{productId} AND old_price IS DISTINCT FROM new_price")
    LocalDateTime findLatestPriceChangeTime(@Param("productId") Long productId);

    /**
     * 指定時刻より後で最初に買値が動いた行（Slack カードの店頭価格・裁定 366 ⑦）。この行の old_price が、その時刻の買値。
     * 無ければ（null）その時刻から今まで買値は動いていない＝商品マスタの今の買値。値動きの判定は ProductService の衝突検出と同じ。
     */
    @Select("SELECT * FROM price_history WHERE product_id = #{productId} AND created_at > #{at} " +
            "AND COALESCE(change_type, '') NOT IN ('SALE_PRICE','RENAME','CATEGORY','DEACTIVATE','ACTIVATE','MERGE','UNMERGE') " +
            "AND old_price IS DISTINCT FROM new_price ORDER BY created_at, id LIMIT 1")
    PriceHistory findFirstBuyPriceChangeAfter(@Param("productId") Long productId, @Param("at") LocalDateTime at);

    /**
     * 指定時刻より後で最初に売値が動いた SALE_PRICE 行（同上）。この行の old_sale_price が、その時刻の売値（null＝未設定）。
     * 旧い・新いとも null の行は読めなかった旧い行なので飛ばす。
     */
    @Select("SELECT * FROM price_history WHERE product_id = #{productId} AND created_at > #{at} " +
            "AND change_type = 'SALE_PRICE' AND (old_sale_price IS NOT NULL OR new_sale_price IS NOT NULL) " +
            "ORDER BY created_at, id LIMIT 1")
    PriceHistory findFirstSalePriceChangeAfter(@Param("productId") Long productId, @Param("at") LocalDateTime at);

    @Select("SELECT * FROM price_history WHERE product_id = #{productId} " +
            "ORDER BY created_at DESC, id DESC LIMIT #{limit}")
    List<PriceHistory> findByProductId(@Param("productId") Long productId,
                                       @Param("limit") int limit);

    /**
     * 1 品目の期間内の全行（商品管理の調価履歴・大王 2026-11-20）。改名・分類などの行も返す
     * （「也显示改名、换分类这些变更」と回数の数え方は前端の純関数が決める）。件数の上限は掛けない —
     * 期間を切ったのに途中で切れると「期初→期末」が嘘になる。窓は JST の日界 [from, to)。
     */
    @Select("SELECT * FROM price_history WHERE product_id = #{productId} " +
            "AND created_at >= #{from} AND created_at < #{to} " +
            "ORDER BY created_at DESC, id DESC")
    List<PriceHistory> findByProductIdBetween(@Param("productId") Long productId,
                                              @Param("from") LocalDateTime from,
                                              @Param("to") LocalDateTime to);

    /**
     * 期間内の全品目の全行（調価履歴タブ「按商品／按调价日／全部变更」・大王 2026-11-20）。
     * {@link #findChangesBetween} と違い SALE_PRICE・RELATION（連動）・改名などの監査行も返す。
     * 何を「調価」と数えるかは前端の純関数 1 か所（看板帳票の口径は findChangesBetween のまま動かさない）。
     */
    @Select("SELECT * FROM price_history WHERE created_at >= #{from} AND created_at < #{to} " +
            "ORDER BY created_at DESC, id DESC")
    List<PriceHistory> findAllBetween(@Param("from") LocalDateTime from,
                                      @Param("to") LocalDateTime to);

    /**
     * 直近の「値動き」一覧（価格変動パネル用）。
     *
     * <p>V12/F4: change_type='RENAME' は除外する。名称変更の監査行は
     * old_price = new_price で記録されるため、価格変動パネルに混ざると
     * 「¥100 → ¥100 手動」という<strong>起きていない値上げ</strong>として描画される。
     * 行そのものは price_history に残る（監査の痕跡なので消さない） —
     * ここで見せないだけ。</p>
     *
     * <p>'CATEGORY'（分類変更）も同じ理由で除外する。分類の移動は値動きではないので
     * 価格変動パネルに出すと同じく偽の値上げに見える。こちらも行は残る
     * — 「誰がこの品目を雑品類へ移したのか」に答えられる状態にしておくため。</p>
     *
     * <p>'SALE_PRICE'（売値の変更・V171）も同じ。行の old/new は買値のままなので、出すと偽の値動きになる。</p>
     *
     * <p>'DEACTIVATE'／'ACTIVATE'（選択肢から外す／戻す・裁定 201 第 2 期 ⑥）も同じ。old/new は同じ単価。</p>
     */
    @Select("SELECT * FROM price_history WHERE created_at >= #{since} " +
            "AND COALESCE(change_type, '') NOT IN ('RENAME', 'CATEGORY', 'SALE_PRICE', 'DEACTIVATE', 'ACTIVATE', 'MERGE', 'UNMERGE') " +
            "ORDER BY created_at DESC")
    List<PriceHistory> findRecentChanges(@Param("since") LocalDateTime since);

    /** 商品の変更監査。改名・分類移動も返し、値動き専用の読み口とは分ける。 */
    @Select("SELECT * FROM price_history WHERE created_at >= #{since} " +
            "ORDER BY created_at DESC, id DESC")
    List<PriceHistory> findRecentAuditChanges(@Param("since") LocalDateTime since);

    /**
     * 期間内の「値動き」行（看板価格表 V69 用）。RENAME/CATEGORY の除外理由は
     * {@link #findRecentChanges} と同じ。
     *
     * <p>created_at は V69 以降、書き込み側（ProductService の全4箇所）がアプリの
     * <b>JST</b> 壁時計を明示的に入れる（DB DEFAULT はサーバ時区依存で本番=UTC /
     * ローカル=JST と割れるため使わない）。窓は JST の日界をそのまま渡してよい。
     * V69 より前の行は DB DEFAULT（本番では UTC）のままで、日界近くの行は
     * ±9時間ずれて見える — 歴史は書き換えない。</p>
     */
    @Select("SELECT * FROM price_history WHERE created_at >= #{from} AND created_at < #{to} " +
            "AND COALESCE(change_type, '') NOT IN ('RENAME', 'CATEGORY', 'SALE_PRICE', 'DEACTIVATE', 'ACTIVATE', 'MERGE', 'UNMERGE') " +
            "ORDER BY created_at ASC, id ASC")
    List<PriceHistory> findChangesBetween(@Param("from") LocalDateTime from,
                                          @Param("to") LocalDateTime to);
}
