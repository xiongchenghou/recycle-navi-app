package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.Product;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface ProductMapper extends BaseMapper<Product> {

    @Select("SELECT DISTINCT category FROM products WHERE category IS NOT NULL " +
            "AND is_active = true ORDER BY category")
    List<String> findAllCategories();

    @Select("SELECT * FROM products WHERE is_active = true " +
            "ORDER BY category, sort_order, name")
    List<Product> findAllOrdered();

    @Select("SELECT * FROM products ORDER BY category, sort_order, name")
    List<Product> findAllIncludeInactive();

    @Select("SELECT MAX(sort_order) FROM products WHERE category = #{category}")
    Integer findMaxSortOrderByCategory(@Param("category") String category);

    @Select("SELECT * FROM products WHERE category = #{category} AND is_active = true " +
            "ORDER BY sort_order")
    List<Product> findByCategoryOrdered(@Param("category") String category);

    /**
     * 自動登録されたままレビュー未了の品目（V11/F4）。
     * 打ち間違い由来の幽霊品目を人間が見つけて潰すための一覧。
     * 新しく混入したものから見たいので伝票番号の降順。
     *
     * <p><b>無効化した品目は出さない。</b>以前は絞っておらず、無効化しても帯に残り続けた
     * — 画面の案内は「誤りは編集または削除してください」なのに、編集でも無効化でも消えず、
     * 物理削除（ADMIN）しか効かないという状態だった。無効化は「もう使わない」という
     * 人間の判断が済んだ印なので、レビュー待ちの列からは外れてよい。</p>
     */
    @Select("SELECT * FROM products WHERE auto_created = true AND is_active = true " +
            "ORDER BY created_from_slip_no DESC NULLS LAST, id DESC")
    List<Product> findAutoCreated();

    /**
     * 税務材質区分が未確認の品目（裁定 207）。「未確認」＝使える品目で、区分が既定の未分類のまま。
     * 新商品も伝票からの自動作成も既定が未分類なので、ここへ自動で入る。区分を 1 度選べば出なくなる。
     * 新しい品目を先頭に出す。
     */
    @Select("SELECT * FROM products WHERE is_active = true AND tax_material_classification = 'UNCLASSIFIED' " +
            "ORDER BY id DESC")
    List<Product> findTaxMaterialUnconfirmed();

    /**
     * 品目ごとの「使った伝票の数」（商品管理の改版・大王 2026-10-22 ②「削除は使ったことの無い品目だけ」）。
     *
     * <p>🔴 {@code slip_items.product_id} は当てにならない（V38: VBA は Excel の品目コードを書くので
     * 半数超が存在しない id を指す）。だから <b>id の一致 ∪ 正規化した品名の一致</b>で数える。
     * 作廃・VBA 由来の伝票も含める（多めに数えるのは安全側 —— 削除の門に使うため）。</p>
     */
    String USAGE_UNION =
            "SELECT si.product_id AS pid, si.slip_id FROM slip_items si JOIN products p ON p.id = si.product_id "
            + "UNION "
            + "SELECT p.id AS pid, si.slip_id FROM slip_items si JOIN products p "
            + "ON translate(si.product_name, '():', '（）：') = translate(p.name, '():', '（）：')";

    @Select("SELECT pid AS \"productId\", COUNT(DISTINCT slip_id) AS \"slips\" FROM (" + USAGE_UNION + ") u GROUP BY pid")
    List<java.util.Map<String, Object>> countSlipUsage();

    /** 1 品目だけの使用伝票数（削除の直前に後端で数え直す）。条件は {@link #USAGE_UNION} と同じ形 */
    @Select("SELECT COUNT(DISTINCT slip_id) FROM ("
            + "SELECT si.slip_id FROM slip_items si WHERE si.product_id = #{id} "
            + "UNION "
            + "SELECT si.slip_id FROM slip_items si JOIN products p ON p.id = #{id} "
            + "AND translate(si.product_name, '():', '（）：') = translate(p.name, '():', '（）：')"
            + ") u")
    long countSlipUsageOf(@Param("id") Long id);

    /** 分類 id の名前。スナップショットに ★ の箱の名前を書かないために、主档の category_id から引く */
    @Select("SELECT name FROM product_categories WHERE id = #{id}")
    String findCategoryName(@Param("id") Long id);
}
