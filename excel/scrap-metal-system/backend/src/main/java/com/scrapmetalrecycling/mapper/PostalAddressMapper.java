package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.PostalAddress;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

/**
 * 郵便番号データの検索（便4）。
 *
 * <p>⚠️ ここの @Select は<b>真の DB で 1 度走らせる</b>こと。この仓库の SQL 口径ガードは
 * 文字列を比べるだけで SQL を実行しない —— 構文エラーも列の取りこぼしも素通りする。</p>
 *
 * <p>性能の前提（実測 124,496 行）: すべて V112 の 3 本の索引に乗る形で書いてある。
 * 索引の列順を変えるときは、この 5 本の WHERE をまとめて見直すこと。</p>
 */
@Mapper
public interface PostalAddressMapper extends BaseMapper<PostalAddress> {

    /** 郵便番号 7 桁から。1 つの番号が複数の町域を持つことがある（全国に 1,546 個・最大 66 件） */
    @Select("SELECT * FROM postal_addresses WHERE postal_code = #{code} ORDER BY town")
    List<PostalAddress> findByPostalCode(@Param("code") String code);

    /** 都道府県の一覧（データに在る 47 件） */
    @Select("SELECT DISTINCT prefecture FROM postal_addresses ORDER BY prefecture")
    List<String> findPrefectures();

    /**
     * 市区町村の一覧。row が null なら全件、指定があればその五十音の行だけ。
     * 読み順に並べる —— 漢字順に並べると「あ」で絞ったのに並びが読みと合わない。
     */
    @Select("""
            <script>
            SELECT DISTINCT city, city_kana, city_row FROM postal_addresses
            WHERE prefecture = #{prefecture}
            <if test="row != null and row != ''"> AND city_row = #{row} </if>
            ORDER BY city_kana, city
            </script>
            """)
    List<CityRow> findCities(@Param("prefecture") String prefecture, @Param("row") String row);

    /**
     * 町名の一覧。「以下に掲載がない場合」の行は除く（town_listable = false）。
     * 同じ町名が複数の郵便番号を持つので DISTINCT が要る。
     */
    @Select("""
            <script>
            SELECT DISTINCT town, town_kana, town_row FROM postal_addresses
            WHERE prefecture = #{prefecture} AND city = #{city} AND town_listable = true
            <if test="row != null and row != ''"> AND town_row = #{row} </if>
            ORDER BY town_kana, town
            </script>
            """)
    List<TownRow> findTowns(@Param("prefecture") String prefecture,
                            @Param("city") String city,
                            @Param("row") String row);

    /** 町名まで決まったときの郵便番号。複数在り得るので先頭を採らず全部返す */
    @Select("""
            SELECT * FROM postal_addresses
            WHERE prefecture = #{prefecture} AND city = #{city} AND town = #{town}
            ORDER BY postal_code
            """)
    List<PostalAddress> findByTown(@Param("prefecture") String prefecture,
                                   @Param("city") String city,
                                   @Param("town") String town);

    @Select("SELECT COUNT(*) FROM postal_addresses")
    long countAll();

    /** 市区町村 1 件（DISTINCT の受け皿） */
    record CityRow(String city, String cityKana, String cityRow) {
    }

    /** 町名 1 件 */
    record TownRow(String town, String townKana, String townRow) {
    }
}
