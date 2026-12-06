---
name: database-migration
description: >
  PostgreSQLデータベースのスキーマ変更・テーブル追加・インデックス最適化。
  schema.sql修正、ALTER TABLE、マイグレーション手順。
  Use when: データベース変更, テーブル追加, カラム追加, インデックス, schema,
  ALTER TABLE, CREATE TABLE, migration, DB変更, PostgreSQL.
---

# データベースマイグレーション

## 対象ファイル

| ファイル | 役割 |
|---------|------|
| `backend/src/main/resources/schema.sql` | DDL定義（起動時自動実行） |
| `backend/src/main/resources/application.properties` | `spring.sql.init.mode=always` |
| `backend/.../entity/XxxEntity.java` | Entityクラス（テーブルマッピング） |
| `backend/.../mapper/XxxMapper.java` | Mapperインターフェース |

## 変更手順

### 1. 既存テーブルにカラム追加

```sql
-- schema.sql に追記（冪等性のためIF NOT EXISTS必須）
ALTER TABLE table_name ADD COLUMN IF NOT EXISTS new_column VARCHAR(200);
ALTER TABLE table_name ADD COLUMN IF NOT EXISTS new_timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE table_name ADD COLUMN IF NOT EXISTS new_decimal DECIMAL(14,0) DEFAULT 0;
```

```java
// Entity に対応フィールド追加
private String newColumn;
private LocalDateTime newTimestamp;
private BigDecimal newDecimal;
```

### 2. 新テーブル作成

```sql
-- schema.sql に追記
CREATE TABLE IF NOT EXISTS new_table (
    id BIGSERIAL PRIMARY KEY,
    name VARCHAR(200) NOT NULL,
    amount DECIMAL(14,2) DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    -- 外部キー
    CONSTRAINT fk_xxx FOREIGN KEY (parent_id)
        REFERENCES parent_table(id) ON DELETE CASCADE
);
```

対応するファイル作成:
1. `entity/NewEntity.java` — `@TableName("new_table")`
2. `mapper/NewMapper.java` — `extends BaseMapper<NewEntity>`
3. Service/Controller は必要に応じて

### 3. インデックス追加

```sql
-- 単一カラム
CREATE INDEX IF NOT EXISTS idx_table_column ON table_name(column_name);

-- 複合インデックス
CREATE UNIQUE INDEX IF NOT EXISTS idx_table_col1_col2
    ON table_name(col1, col2);

-- GINインデックス（全文検索・配列）
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS idx_name_trgm ON table_name USING GIN(name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_tags_gin ON table_name USING GIN(tags);
```

## 現在のテーブル一覧

| テーブル | 説明 | 主要インデックス |
|---------|------|-----------------|
| customers | 顧客マスタ | plate_no, name(pg_trgm GIN), region, last_transaction_at |
| products | 商品マスタ(56品目) | name(unique), category |
| operators | 入力者マスタ | name |
| slips | 伝票ヘッダ | slip_no(unique), customer_id, transaction_date |
| slip_items | 伝票明細 | slip_id(FK CASCADE) |
| daily_stats | 日別統計キャッシュ | date+productName(unique) |
| favorite_products | お気に入り商品 | operator_id+product_id |
| copper_prices | 銅価格履歴 | price_date |
| customer_events | 顧客イベント | customer_id, event_type |

## PostgreSQL固有の機能

| 機能 | 用途 | 使用例 |
|------|------|--------|
| `TEXT[]` | 配列カラム | customers.tags — StringArrayTypeHandler |
| `pg_trgm` | あいまい検索高速化 | customers.name GINインデックス |
| `BIGSERIAL` | 自動採番 | 全テーブルのPK |
| `ON DELETE CASCADE` | 連鎖削除 | slip_items → slips |

## 注意事項

- **冪等性**: `IF NOT EXISTS` / `IF EXISTS` を必ず使用（起動時毎回実行されるため）
- **カラム名**: snake_case（MyBatis Plusが自動でcamelCaseマッピング）
- **既存データ**: ALTERでNOT NULLカラム追加時はDEFAULT値必須
- **テスト環境**: 本番PostgreSQLと同じスキーマを使用

## 検証

```bash
cd excel/scrap-metal-system/backend
mvn clean compile                    # コンパイル確認
mvn spring-boot:run                  # DDL実行確認（PostgreSQL起動必要）
# PostgreSQL直接確認:
# psql -U postgres -d scrapmetaldb -c "\dt"    # テーブル一覧
# psql -U postgres -d scrapmetaldb -c "\d customers"  # テーブル構造
```
