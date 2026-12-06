package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.MarketPrice;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDate;
import java.util.List;

@Mapper
public interface MarketPriceMapper extends BaseMapper<MarketPrice> {

    /**
     * その金属の「今の値段」1 行。<b>同じ日に複数の出どころがある場合は自社建値を採る</b>。
     *
     * <p>V29 で同じ日に複数系列が並べるようになったため、順序を決めないと
     * {@code price_date DESC} だけでは同着の行がどちらになるか実行計画任せになる。
     * この値は商品の参考価格・建値提案（{@code ProductService.getLatestMarketPrices}）に
     * 使われるので、日によって ¥2,280（自社建値）と ¥2,100（市場参考）を行き来すると
     * 提案単価が 8% 揺れる。<b>基準は自社建値</b> — 市場参考はあくまで参考情報。</p>
     */
    @Select("SELECT * FROM market_prices WHERE metal_type = #{metalType} " +
            "ORDER BY price_date DESC, (source = 'metals-api(LME)') ASC, id DESC LIMIT 1")
    MarketPrice findLatestByType(@Param("metalType") String metalType);

    /**
     * <b>同じ出どころの前回値</b>。変動アラートの比較相手はこちらを使う。
     *
     * <p>{@code market_prices} には同じ metal_type に別々の口径が同居している —
     * 自社建値（{@code JX金属}・手入力）と市場参考価格（{@code metals-api(LME)}）。
     * 出どころを見ずに「最新1行」を前回値にすると、
     * <b>互いを自分の前回値だと思い込んで、取得のたびに対で警報を吐く</b>
     * （本番実測: ¥2,280 ⇄ ¥2,068.6 が毎回往復。1 日 2 回走るので毎日 2 対）。
     * それは値動きではなく、口径の違う 2 つの数字がぶつかっているだけ。</p>
     *
     * <p>source が NULL の旧行は「出どころ不明」というひとつの系列として扱う
     * （NULL 同士だけが比較相手になる）。</p>
     */
    @Select("SELECT * FROM market_prices WHERE metal_type = #{metalType} " +
            "AND COALESCE(source, '') = COALESCE(#{source}, '') " +
            "ORDER BY price_date DESC, id DESC LIMIT 1")
    MarketPrice findLatestByTypeAndSource(@Param("metalType") String metalType,
                                          @Param("source") String source);

    /**
     * 相場履歴（グラフ用）。<b>1 日 1 点</b>にする — 同じ日に複数の出どころがあれば自社建値。
     *
     * <p>V29 より前は上書きで結果的に 1 日 1 行だったので、そのまま出せばよかった。
     * 系列を並存させた今、素直に全行返すと同じ日に 2 点が立ち、
     * 折れ線が上下にギザギザになる（口径の違いを値動きに見せてしまう）。
     * ここは従来どおり自社建値の 1 本を出す。市場参考の履歴は消えていない
     * （テーブルには残っている）ので、見せたくなったら系列を選べる形で足す。</p>
     */
    @Select("SELECT DISTINCT ON (price_date) * FROM market_prices " +
            "WHERE metal_type = #{metalType} AND price_date >= #{fromDate} " +
            "ORDER BY price_date DESC, (source = 'metals-api(LME)') ASC, id DESC")
    List<MarketPrice> findByTypeAndDateRange(@Param("metalType") String metalType,
                                              @Param("fromDate") LocalDate fromDate);

    /** 金属ごとの最新1行。同着は {@link #findLatestByType} と同じく自社建値を採る */
    @Select("SELECT DISTINCT ON (metal_type) * FROM market_prices " +
            "ORDER BY metal_type, price_date DESC, (source = 'metals-api(LME)') ASC, id DESC")
    List<MarketPrice> findLatestAll();

    /**
     * 金属ごとの<b>自社建値</b>の最新1行（市場参考価格を除く）。
     *
     * <p>商品の参考価格・建値提案はこちらを使う。国際相場（metals-api(LME)）と
     * 国内建値（JX金属）は<b>同じ数の2回の測定ではなく、別々の量</b> —
     * 実測で銅は ¥2,054 と ¥2,280 で、差 ~10% は国内プレミアム。
     * 買取単価の提案は国内の取引基準に乗せるべきで、国際相場を土台にすると
     * 提案が丸ごと 1 割低く出る。</p>
     *
     * <p>metals-api は毎日走り、JX金属 は改定日にしか出ないので、
     * 日付だけで「最新」を採ると<b>ほぼ毎日 metals-api が勝つ</b>。
     * 同日の優先順位（{@code findLatestAll}）だけでは足りず、系列ごと分ける必要がある。</p>
     */
    @Select("SELECT DISTINCT ON (metal_type) * FROM market_prices " +
            "WHERE COALESCE(source, '') <> 'metals-api(LME)' " +
            "ORDER BY metal_type, price_date DESC, id DESC")
    List<MarketPrice> findLatestSelfQuoted();
}
