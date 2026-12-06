---
name: mybatis-query
description: >
  MyBatis Plusのクエリ作成パターン。LambdaQueryWrapper、@Selectアノテーション、
  動的SQL、ページング、カスタムクエリ。
  Use when: MyBatis, クエリ, SQL, LambdaQueryWrapper, @Select, 検索,
  ページング, 動的SQL, mapper, データ取得, 集計.
---

# MyBatis Plus クエリパターン

## Mapper 基本構造

```java
@Mapper
public interface XxxMapper extends BaseMapper<XxxEntity> {
    // BaseMapper が提供: selectById, selectList, insert, updateById, deleteById 等
    // カスタムクエリは @Select で追加
}
```

## パターン1: LambdaQueryWrapper（Service内）

```java
// 条件付き検索
LambdaQueryWrapper<Customer> wrapper = new LambdaQueryWrapper<>();
wrapper.eq(Customer::getPlateNo, plateNo);           // 完全一致
wrapper.like(Customer::getName, keyword);              // LIKE '%keyword%'
wrapper.ge(Customer::getCreatedAt, dateFrom);          // >=
wrapper.lt(Customer::getCreatedAt, dateTo);            // <
wrapper.orderByDesc(Customer::getLastTransactionAt);   // ORDER BY DESC
wrapper.last("NULLS LAST");                            // PostgreSQL用

List<Customer> results = customerMapper.selectList(wrapper);
```

```java
// 動的条件（nullの場合スキップ）
wrapper.eq(plateNo != null, Customer::getPlateNo, plateNo);
wrapper.like(name != null, Customer::getName, name);
```

## パターン2: @Select アノテーション

```java
// 単純クエリ
@Select("SELECT * FROM customers WHERE plate_no = #{plateNo}")
List<Customer> findByExactPlateNo(@Param("plateNo") String plateNo);

// 集計クエリ（Map返却）
@Select("SELECT COUNT(*) as tx_count, COALESCE(SUM(total_amount),0) as total_amt " +
    "FROM slips WHERE customer_id = #{customerId}")
Map<String, Object> getCustomerStats(@Param("customerId") Long customerId);

// グループ化
@Select("SELECT TO_CHAR(transaction_date, 'YYYY-MM') as month, " +
    "COUNT(*) as tx_count, SUM(total_amount) as total_amount " +
    "FROM slips WHERE customer_id = #{customerId} " +
    "GROUP BY TO_CHAR(transaction_date, 'YYYY-MM') ORDER BY month")
List<Map<String, Object>> getMonthlyStats(@Param("customerId") Long customerId);
```

## パターン3: 動的SQL（XMLスタイル in @Select）

```java
@Select("<script>" +
    "SELECT * FROM customers WHERE 1=1" +
    "<if test='plateNo != null'> AND plate_no = #{plateNo}</if>" +
    "<if test='name != null'> AND UPPER(name) LIKE UPPER(CONCAT('%', #{name}, '%'))</if>" +
    "<if test='region != null'> AND region = #{region}</if>" +
    "<if test='dateFrom != null'> AND last_transaction_at &gt;= #{dateFrom}</if>" +
    "<if test='dateTo != null'> AND last_transaction_at &lt; #{dateTo}</if>" +
    " ORDER BY last_transaction_at DESC NULLS LAST" +
    "</script>")
List<Customer> advancedSearch(
    @Param("plateNo") String plateNo,
    @Param("name") String name,
    @Param("region") String region,
    @Param("dateFrom") LocalDateTime dateFrom,
    @Param("dateTo") LocalDateTime dateTo);
```

**XMLエスケープ**: `<` → `&lt;`, `>` → `&gt;`, `&` → `&amp;`

## パターン4: ページング

```java
// Service内
public List<SlipDTO> getTransactions(Long customerId, int page, int size) {
    LambdaQueryWrapper<Slip> wrapper = new LambdaQueryWrapper<>();
    wrapper.eq(Slip::getCustomerId, customerId);
    wrapper.orderByDesc(Slip::getTransactionDate);
    wrapper.last("LIMIT " + size + " OFFSET " + (page * size));
    return slipMapper.selectList(wrapper).stream()
        .map(this::toDTO)
        .collect(Collectors.toList());
}
```

## パターン5: JOIN（@Select + 手動マッピング）

```java
@Select("SELECT si.product_name, COUNT(*) as tx_count, " +
    "SUM(si.net_weight) as total_weight, SUM(si.amount) as total_amount " +
    "FROM slip_items si JOIN slips s ON si.slip_id = s.id " +
    "WHERE s.customer_id = #{customerId} " +
    "GROUP BY si.product_name ORDER BY total_amount DESC")
List<Map<String, Object>> getProductStats(@Param("customerId") Long customerId);
```

## 既存Mapper一覧

| Mapper | 主なカスタムクエリ |
|--------|--------------------|
| CustomerMapper | searchByName, findByExactPlateNo, advancedSearch, findByRegion, getCustomerStats/Monthly/Product |
| SlipMapper | findTodaySlips, findBySlipNo, searchSlips, findByCustomerId, checkDuplicate |
| ProductMapper | findByCategory, findCategories |
| DailyStatsMapper | findByDate, findByMonth |
| OperatorMapper | (BaseMapper のみ) |
| FavoriteProductMapper | findByOperatorId |
| CopperPriceMapper | findLatest |
| CustomerEventMapper | (BaseMapper のみ) |

## よくあるミス

| ミス | 対策 |
|------|------|
| `LIKE` で精確一致が必要 | `eq()` or `WHERE col = #{val}` を使用 |
| NULL値の比較 | `IS NULL` を使用、`= null` は不可 |
| XMLタグのエスケープ忘れ | `<` → `&lt;`、`>` → `&gt;` |
| NULLS LAST未指定 | PostgreSQLではNULLが最初に来る（DESC時） |
| パラメータ名不一致 | `@Param("name")` と `#{name}` を一致させる |
