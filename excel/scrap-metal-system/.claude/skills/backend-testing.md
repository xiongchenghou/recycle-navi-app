---
name: backend-testing
description: >
  Spring Boot + MyBatis Plus のユニットテスト作成。Mockito、Service層テスト、
  テストケース設計、カバレッジ戦略。
  Use when: テスト, ユニットテスト, unit test, Mockito, テスト追加,
  テストケース, test case, バグ再現テスト, TDD.
---

# バックエンドテスト

## テストフレームワーク

- **JUnit 5** — テスト実行
- **Mockito** — モック/スタブ
- **AssertJ** — アサーション（推奨）
- **依存**: `spring-boot-starter-test`（pom.xmlに既存）

## 既存テストファイル

| ファイル | テスト数 | 対象 |
|---------|---------|------|
| `SlipServiceCalculationTest.java` | 30+ | 伝票計算ロジック（VBA対齐） |
| `CustomerServiceTest.java` | 13 | 顧客検索・統計・CRUD |

**場所**: `backend/src/test/java/com/scrapmetalrecycling/service/`

## テスト構造テンプレート

```java
@ExtendWith(MockitoExtension.class)
class XxxServiceTest {

    @Mock
    private XxxMapper xxxMapper;

    @Mock
    private YyyMapper yyyMapper;  // 依存する他のMapper

    @InjectMocks
    private XxxService xxxService;

    // === テストグループ ===

    @Nested
    @DisplayName("機能名テスト")
    class FeatureNameTests {

        @Test
        @DisplayName("正常系 — 期待通りの結果")
        void methodName_condition_expectedResult() {
            // Arrange
            XxxEntity entity = XxxEntity.builder()
                .id(1L)
                .name("テストデータ")
                .build();
            when(xxxMapper.selectList(any())).thenReturn(List.of(entity));

            // Act
            List<XxxDTO> result = xxxService.getAll();

            // Assert
            assertThat(result).hasSize(1);
            assertThat(result.get(0).getName()).isEqualTo("テストデータ");
            verify(xxxMapper).selectList(any());
        }

        @Test
        @DisplayName("異常系 — 存在しないID")
        void getById_notFound_throwsException() {
            when(xxxMapper.selectById(999L)).thenReturn(null);

            assertThrows(RuntimeException.class, () -> {
                xxxService.getById(999L);
            });
        }
    }
}
```

## テスト命名規約

`メソッド名_条件_期待結果`

```
searchByPlateNo_exactMatch_returnsOnlyExact
searchByPlateNo_partialMatch_excludesSubstring
advancedSearch_allEmpty_returnsAll
create_validData_setsTimestamp
```

## テスト設計チェックリスト

### 検索系
- [ ] 完全一致が正しく動作する
- [ ] 部分一致を誤って返さない
- [ ] 空文字/nullの場合の挙動
- [ ] 結果0件の場合
- [ ] 複数件ヒットの場合
- [ ] SQLインジェクション文字列（`'; DROP TABLE --`）

### CRUD系
- [ ] 正常な作成
- [ ] 必須フィールド欠落
- [ ] 更新で既存データ変更
- [ ] 存在しないIDの更新/削除
- [ ] タイムスタンプが正しく設定される

### 計算系
- [ ] 基本計算（正常値）
- [ ] 境界値（0, 最大値）
- [ ] 小数の丸め（VBA対齐: Round, Math.floor, Math.round）
- [ ] ダスト率0%の場合
- [ ] 複数品目の合計

## Mockito よく使うパターン

```java
// 戻り値設定
when(mapper.selectById(1L)).thenReturn(entity);
when(mapper.selectList(any())).thenReturn(List.of(entity1, entity2));
when(mapper.insert(any())).thenReturn(1);  // 影響行数

// 引数キャプチャ
ArgumentCaptor<XxxEntity> captor = ArgumentCaptor.forClass(XxxEntity.class);
verify(mapper).insert(captor.capture());
XxxEntity saved = captor.getValue();
assertThat(saved.getName()).isEqualTo("expected");

// 呼び出し検証
verify(mapper, times(1)).insert(any());
verify(mapper, never()).deleteById(any());

// 例外スロー
when(mapper.selectById(999L)).thenThrow(new RuntimeException("Not found"));
```

## 実行コマンド

```bash
cd excel/scrap-metal-system/backend

# 全テスト
mvn test

# 特定テストクラス
mvn test -Dtest=CustomerServiceTest

# 特定テストメソッド
mvn test -Dtest=CustomerServiceTest#searchByPlateNo_exactMatch_returnsOnlyExact

# コンパイルのみ（テスト実行なし）
mvn test-compile
```
