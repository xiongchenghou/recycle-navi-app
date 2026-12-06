---
name: springboot-patterns
description: >
  Spring Boot 3.2 + MyBatis Plus プロジェクトのアーキテクチャパターンとコーディング規約。
  Controller/Service/Mapper の書き方、DIパターン、トランザクション管理。
  Use when: Spring Boot, Controller, Service, Mapper, アーキテクチャ, 設計パターン,
  DI, dependency injection, トランザクション, @Transactional, 共通パターン.
---

# Spring Boot アーキテクチャパターン

## レイヤー構造

```
Controller (@RestController)     ← HTTP受付・バリデーション・ResponseEntity返却
    ↓
Service (@Service @Transactional) ← ビジネスロジック・DTO変換・トランザクション境界
    ↓
Mapper (extends BaseMapper<T>)    ← データアクセス（MyBatis Plus）
    ↓
Entity (@TableName)               ← テーブルマッピング（Lombok @Data @Builder）
```

## ファイル配置

```
backend/src/main/java/com/scrapmetalrecycling/
├── config/          # 設定クラス（CorsConfig, DataInitializer）
├── controller/      # REST Controller（6個）
├── dto/             # DTO（8個）— API入出力用
├── entity/          # Entity（9個）— テーブル直接マッピング
├── handler/         # MyBatis TypeHandler（StringArrayTypeHandler）
├── mapper/          # MyBatis Plus Mapper（9個）
└── service/         # ビジネスロジック（6個）
```

## Controller パターン

```java
@RestController
@RequiredArgsConstructor        // Lombok — コンストラクタインジェクション
public class XxxController {
    private final XxxService xxxService;  // final + @RequiredArgsConstructor = DI

    @GetMapping("/xxx")
    public ResponseEntity<List<XxxDTO>> getAll() {
        return ResponseEntity.ok(xxxService.getAll());
    }

    @GetMapping("/xxx/{id}")
    public ResponseEntity<XxxDTO> getById(@PathVariable Long id) {
        return ResponseEntity.ok(xxxService.getById(id));
    }

    @PostMapping("/xxx")
    public ResponseEntity<XxxDTO> create(@RequestBody XxxDTO dto) {
        return ResponseEntity.status(HttpStatus.CREATED).body(xxxService.create(dto));
    }

    @PutMapping("/xxx/{id}")
    public ResponseEntity<XxxDTO> update(@PathVariable Long id, @RequestBody XxxDTO dto) {
        return ResponseEntity.ok(xxxService.update(id, dto));
    }

    @DeleteMapping("/xxx/{id}")
    public ResponseEntity<Void> delete(@PathVariable Long id) {
        xxxService.delete(id);
        return ResponseEntity.noContent().build();
    }
}
```

## Service パターン

```java
@Service
@Transactional                   // クラスレベル — 全メソッドにトランザクション
@RequiredArgsConstructor
public class XxxService {
    private final XxxMapper xxxMapper;

    @Transactional(readOnly = true)  // 読み取り専用 — パフォーマンス最適化
    public List<XxxDTO> getAll() {
        return xxxMapper.selectList(null).stream()
            .map(this::toDTO)
            .collect(Collectors.toList());
    }

    // 書き込み — デフォルトの@Transactionalが適用
    public XxxDTO create(XxxDTO dto) {
        XxxEntity entity = toEntity(dto);
        xxxMapper.insert(entity);
        return toDTO(entity);
    }

    private XxxDTO toDTO(XxxEntity entity) { /* Entity → DTO変換 */ }
    private XxxEntity toEntity(XxxDTO dto) { /* DTO → Entity変換 */ }
}
```

## Entity パターン

```java
@Data @Builder @NoArgsConstructor @AllArgsConstructor
@TableName("table_name")
public class XxxEntity {
    @TableId(type = IdType.AUTO)
    private Long id;

    private String name;
    private BigDecimal price;
    private LocalDateTime createdAt;

    // PostgreSQL TEXT[] 配列の場合:
    @TableField(typeHandler = StringArrayTypeHandler.class)
    private String[] tags;
}
```

## 重要な規約

| 項目 | 規約 |
|------|------|
| DI方式 | `@RequiredArgsConstructor` + `private final` (コンストラクタインジェクション) |
| トランザクション | クラスレベル `@Transactional`、読み取りメソッドに `readOnly = true` |
| DTO変換 | Service内のprivateメソッドで手動変換（MapStructは不使用） |
| 日付型 | `LocalDateTime`（タイムゾーン: Asia/Tokyo） |
| 金額型 | `BigDecimal`（精度が必要な計算） |
| ID型 | `Long` + `@TableId(type = IdType.AUTO)` |
| API前缀 | `application.properties` の `server.servlet.context-path=/api` |
| CORS | `CorsConfig.java` で `allowedOriginPatterns("http://localhost:*")` |
| エラー処理 | `RuntimeException` をthrow → Spring Bootデフォルトのエラーレスポンス |

## 検証コマンド

```bash
cd excel/scrap-metal-system/backend
mvn clean compile          # コンパイル確認
mvn spring-boot:run        # 起動確認（PostgreSQL必要）
```
