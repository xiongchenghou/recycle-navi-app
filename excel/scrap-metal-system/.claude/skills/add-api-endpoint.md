---
name: add-api-endpoint
description: >
  新しいREST APIエンドポイントを追加する。Spring Boot Controller/Service/Mapper
  の作成、DTO定義、フロントエンドAPI連携まで。
  Use when: 新API, 新エンドポイント, add endpoint, new REST API,
  Controller追加, バックエンドAPI.
---

# API エンドポイント追加

## アーキテクチャ（レイヤー構造）

```
Controller (@RestController)     ← HTTPリクエスト受付、パラメータ検証
    ↓
Service (@Service @Transactional) ← ビジネスロジック、DTO変換
    ↓
Mapper (extends BaseMapper<T>)    ← データアクセス（MyBatis Plus）
    ↓
Entity (@TableName)               ← テーブルマッピング
```

## 追加手順

### 1. Entity 作成/確認
```
backend/src/main/java/com/scrapmetalrecycling/entity/
```
```java
@Data @Builder @NoArgsConstructor @AllArgsConstructor
@TableName("テーブル名")
public class NewEntity {
    @TableId(type = IdType.AUTO)
    private Long id;
    // フィールド定義
}
```

### 2. Mapper 作成
```
backend/src/main/java/com/scrapmetalrecycling/mapper/
```
```java
@Mapper
public interface NewMapper extends BaseMapper<NewEntity> {
    @Select("カスタムSQL")
    List<NewEntity> customQuery(@Param("param") String param);
}
```

### 3. DTO 作成
```
backend/src/main/java/com/scrapmetalrecycling/dto/
```
```java
@Data @Builder @NoArgsConstructor @AllArgsConstructor
public class NewDTO {
    // APIレスポンス用フィールド
}
```

### 4. Service 作成
```
backend/src/main/java/com/scrapmetalrecycling/service/
```
```java
@Service @Transactional @RequiredArgsConstructor
public class NewService {
    private final NewMapper newMapper;

    @Transactional(readOnly = true)
    public List<NewDTO> getAll() { /* ... */ }

    public NewDTO create(NewDTO dto) { /* ... */ }
}
```

### 5. Controller 作成
```
backend/src/main/java/com/scrapmetalrecycling/controller/
```
```java
@RestController @RequiredArgsConstructor
public class NewController {
    private final NewService service;

    @GetMapping("/new-path")
    public ResponseEntity<List<NewDTO>> getAll() {
        return ResponseEntity.ok(service.getAll());
    }

    @PostMapping("/new-path")
    public ResponseEntity<NewDTO> create(@RequestBody NewDTO dto) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.create(dto));
    }
}
```

### 6. フロントエンド API 追加
```
frontend/src/api/newApi.ts
```
```typescript
import client from './client';
export const newApi = {
  getAll: () => client.get<NewType[]>('/new-path'),
  create: (data: NewType) => client.post<NewType>('/new-path', data),
};
```

### 7. 型定義追加
```
frontend/src/types.ts
```

## 既存API一覧

| パス前缀 | Controller | 主な機能 |
|---------|-----------|---------|
| `/customers` | CustomerController | CRUD + 高級検索 + 詳細 + 取引履歴 |
| `/products` | ProductController | 一覧 + 価格更新 |
| `/slips` | SlipController | CRUD + 検索 + 印刷 + PDF |
| `/stats` | StatisticsController | Dashboard + 日月統計 |
| `/operators` | OperatorController | 入力者一覧 |
| `/notifications` | NotificationController | 通知状態 + PDF DL |

## 検証

```bash
cd backend && mvn clean compile   # コンパイル確認
cd frontend && npm run build       # TypeScript型チェック
```
