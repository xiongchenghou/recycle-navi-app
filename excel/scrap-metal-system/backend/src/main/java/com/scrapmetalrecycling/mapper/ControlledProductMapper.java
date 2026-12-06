package com.scrapmetalrecycling.mapper;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

/**
 * 受控 60 の名簿と 60→18 対応の参照（V44）。
 *
 * <p>この表は<b>業務確認が済むまで空</b>（MAPPING_REVIEW）。空である限り
 * 公開価格の真実の草稿は作れず、ここの判定はすべて「該当なし」を返す。</p>
 */
@Mapper
public interface ControlledProductMapper {

    /** 受控 60 の商品 id。並びは安定させる（差分の見え方を毎回同じにするため） */
    @Select("SELECT product_id FROM controlled_products ORDER BY product_id")
    List<Long> findControlledProductIds();

    @Select("SELECT count(*) FROM controlled_products")
    int countControlled();

    /**
     * その商品が「受控 60 に載っている」か「いずれかの mapping 版に使われている」か。
     *
     * <p>0 より大きければ<b>物理削除してはならない</b>（契約: 公開項目に紐づく商品は
     * 硬削除禁止）。DB 側にも ON DELETE RESTRICT の FK があるが、
     * 500 の外来キー違反ではなく意味の分かる 403 を返すためにアプリ側でも見る。</p>
     */
    @Select("SELECT (SELECT count(*) FROM controlled_products WHERE product_id = #{productId}) "
            + "     + (SELECT count(*) FROM public_price_mappings WHERE product_id = #{productId})")
    int countPublicPriceReferences(@Param("productId") Long productId);
}
