---
name: systematic-debugging
description: >
  システム全体のデバッグ手法。フロントエンド/バックエンド/DB間の問題切り分け、
  ログ確認、API検証、よくあるエラーパターンと対処法。
  Use when: バグ, エラー, debug, デバッグ, 動かない, 500エラー, 404,
  画面が白い, データが表示されない, API失敗, 接続エラー.
---

# 体系的デバッグ

## 4段階デバッグフレームワーク

```
Step 1: 問題の切り分け（フロント / API / バックエンド / DB）
Step 2: ログ・エラーメッセージの確認
Step 3: 原因の特定と仮説検証
Step 4: 修正と再現テスト
```

## Step 1: 問題の切り分け

### ブラウザDevTools確認
- **Console**: JavaScriptエラー、React警告
- **Network**: APIリクエストのステータスコード、レスポンス内容
- **Elements**: DOMの状態、CSS適用状況

### 層別チェック

| 症状 | 原因の層 | 確認方法 |
|------|---------|---------|
| 画面が白い | フロントエンド | Console → JSエラー確認 |
| データが表示されない | API通信 | Network → レスポンス確認 |
| 500 Internal Server Error | バックエンド | Spring Bootログ確認 |
| データが間違っている | DB / 計算ロジック | SQL直接確認 / テスト |
| CORS エラー | バックエンド設定 | CorsConfig.java確認 |

## Step 2: 層別ログ確認

### フロントエンド
```tsx
// API呼び出し前後にログ
console.log('Request:', params);
const response = await api.get('/endpoint', { params });
console.log('Response:', response.data);
```

### バックエンド（Spring Boot）
```bash
# ログファイル確認（コンソール出力）
# application.propertiesでログレベル設定:
# logging.level.com.scrapmetalrecycling=DEBUG

# Maven起動時のログ確認
cd excel/scrap-metal-system/backend
mvn spring-boot:run 2>&1 | grep -i error
```

```java
// Service内にログ追加（一時的）
import lombok.extern.slf4j.Slf4j;

@Slf4j
@Service
public class XxxService {
    public void method() {
        log.info("Input: {}", param);
        log.debug("Query result: {}", result);
        log.error("Unexpected state: {}", state);
    }
}
```

### データベース直接確認
```bash
# PostgreSQL接続
psql -U postgres -d scrapmetaldb

# テーブル確認
\dt                              # テーブル一覧
\d customers                     # テーブル構造
SELECT * FROM customers LIMIT 5; # データ確認
SELECT COUNT(*) FROM slips;      # 件数確認
```

## よくあるエラーと対処

### フロントエンド

| エラー | 原因 | 対処 |
|-------|------|------|
| `Cannot read properties of undefined` | APIレスポンスの構造が想定と違う | `response.data` の中身をログで確認 |
| `CORS policy` | バックエンドCORS設定 | CorsConfig.javaのallowedOriginPatterns確認 |
| `Network Error` | バックエンド未起動 | `mvn spring-boot:run` で起動確認 |
| 型エラー (TypeScript) | types.tsの定義とAPI不一致 | バックエンドDTOとフロントエンドtypes.ts同期 |
| `npm run build` 失敗 | TypeScriptコンパイルエラー | エラーメッセージの行番号確認 |

### バックエンド

| エラー | 原因 | 対処 |
|-------|------|------|
| `Table 'xxx' doesn't exist` | schema.sql未実行/テーブル名不一致 | `@TableName` と schema.sql 確認 |
| `No qualifying bean` | DI失敗 | `@Mapper`, `@Service`, `@RestController` アノテーション確認 |
| `Could not resolve type alias` | MyBatis Entityマッピング失敗 | Entity クラスの `@TableName` 確認 |
| `PSQLException: relation does not exist` | テーブル未作成 | schema.sqlの内容確認、PostgreSQL起動確認 |
| `DataIntegrityViolationException` | UNIQUE制約違反/NOT NULL | SQL制約とinsertデータ確認 |
| `mvn compile` 失敗 | Javaコンパイルエラー | エラーメッセージのファイル名・行番号確認 |
| Lombokエラー | Lombok未認識 | IDE設定確認、`mvn clean compile` |

### API通信

| ステータス | 意味 | 確認事項 |
|-----------|------|---------|
| 200 | 成功 | レスポンスbodyの中身確認 |
| 201 | 作成成功 | POST後の返却データ確認 |
| 400 | リクエスト不正 | リクエストbody/パラメータ確認 |
| 404 | エンドポイント不存在 | URL パス確認（`/api` プレフィックス） |
| 405 | HTTPメソッド不正 | GET/POST/PUT/DELETE確認 |
| 500 | サーバーエラー | Spring Bootコンソールログ確認 |

## API直接テスト

```bash
# curl でAPI直接確認
curl http://localhost:8080/api/customers | python -m json.tool
curl http://localhost:8080/api/customers/by-plate?plateNo=333
curl -X POST http://localhost:8080/api/customers \
  -H "Content-Type: application/json" \
  -d '{"name":"テスト","plateNo":"9999","region":"北区"}'
```

## 計算バグの調査

計算結果が正しくない場合、3箇所を確認:

| 箇所 | ファイル | 確認方法 |
|------|---------|---------|
| バックエンド | `util/SlipLineCalculator.java` → `compute()` | ユニットテスト実行 |
| フロントエンド | `calculation.ts` → `calculateLine()` | ブラウザConsoleでログ |
| VBA原本 | `excel/vba/Module1.bas` | Excel上で同じ入力値で計算比較 |

**3箇所の計算結果が一致することを必ず確認。**
