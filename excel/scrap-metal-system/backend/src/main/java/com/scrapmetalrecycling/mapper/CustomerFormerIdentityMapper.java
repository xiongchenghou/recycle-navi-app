package com.scrapmetalrecycling.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.scrapmetalrecycling.entity.CustomerFormerIdentity;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface CustomerFormerIdentityMapper extends BaseMapper<CustomerFormerIdentity> {

    /**
     * 旧名・旧車号のキーワード検索。統合先（customer_id）へ解決するための索引。
     * 統合先自身がさらに統合されている場合は除外する（辿り先が消えている検索結果を出さない）。
     */
    @Select("SELECT fi.* FROM customer_former_identities fi " +
            "JOIN customers c ON c.id = fi.customer_id " +
            "WHERE c.merged_into_customer_id IS NULL " +
            "AND (UPPER(fi.former_name) LIKE UPPER(CONCAT('%', #{keyword}, '%')) " +
            "OR fi.former_plate_no = #{keyword}) " +
            "ORDER BY fi.id DESC LIMIT 50")
    List<CustomerFormerIdentity> searchByKeyword(@Param("keyword") String keyword);

    /**
     * 旧識別子の組み合わせ検索（項目が分かれている検索画面用）。
     *
     * <p>{@link #searchByKeyword} が「1つの入力欄」（名前 OR 車号）なのに対し、
     * こちらは名前欄・車号欄が分かれている画面のための AND 検索。供給された条件は
     * <strong>同じ1行の旧識別子</strong>がすべて満たす必要がある — 「Aの旧名」と
     * 「Bの旧車号」が別々の行で一致しただけの偽ヒットを出さないため。</p>
     *
     * <p>車号のみ指定＝旧車号の完全一致検索（車号は精確一致が原則）。</p>
     *
     * <p>条件が1つも無い場合は <strong>fail-closed で0件</strong>。全件返しは
     * 「絞り込み条件が抜けた瞬間に全顧客が旧識別子ヒット扱い」という誤爆になる。</p>
     */
    @Select("<script>" +
            "SELECT fi.* FROM customer_former_identities fi " +
            "JOIN customers c ON c.id = fi.customer_id " +
            "WHERE c.merged_into_customer_id IS NULL" +
            "<if test='name != null and name != \"\"'> AND UPPER(fi.former_name) LIKE UPPER(CONCAT('%', #{name}, '%'))</if>" +
            "<if test='plateNo != null and plateNo != \"\"'> AND fi.former_plate_no = #{plateNo}</if>" +
            "<if test='(name == null or name == \"\") and (plateNo == null or plateNo == \"\")'> AND 1 = 0</if>" +
            " ORDER BY fi.id DESC LIMIT 50" +
            "</script>")
    List<CustomerFormerIdentity> searchByFormerIdentity(@Param("name") String name,
                                                        @Param("plateNo") String plateNo);

    @Select("SELECT * FROM customer_former_identities WHERE customer_id = #{customerId} ORDER BY id DESC")
    List<CustomerFormerIdentity> findByCustomerId(@Param("customerId") Long customerId);
}
