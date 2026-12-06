---
name: add-product
description: >
  商品マスタに新しい商品を追加する。DataInitializerとフロントエンドの同期。
  Use when: 新商品追加, 商品マスタ, add product, new item, カテゴリ追加,
  品目追加, 価格設定.
---

# 新商品追加

## 追加箇所（2箇所同期）

### 1. バックエンド初期データ
```
backend/src/main/java/com/scrapmetalrecycling/config/DataInitializer.java
```
```java
addProduct("新商品名", new BigDecimal("100"), "カテゴリ名", BigDecimal.ZERO, "-");
// パラメータ: 名前, 単価(税込), カテゴリ, ダスト率, 価格方向
```

### 2. データベース直接追加（運用中の場合）
```sql
INSERT INTO products (name, unit_price, category, dust_rate, price_direction, sort_order)
VALUES ('新商品名', 100, 'カテゴリ名', 0, '-', 次のsort_order);
```

※ フロントエンドは API から動的取得するため、個別修正不要。

## カテゴリ一覧（11分類）

鉄類, 銅類, アルミ, 線類, 真鍮類, 砲金類, ステンレス, モーター, バッテリー, パイプ管類, 雑品類

## 注意事項

- ダスト率: 鉄類=5(%), その他=0（商品別に設定可能）
- 単価: 税込価格（円/kg）
- sort_order: カテゴリ内の表示順序
- DataInitializer は起動時にDB内の既存商品をスキップ（重複挿入なし）
