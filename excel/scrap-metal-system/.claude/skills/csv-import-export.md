---
name: csv-import-export
description: >
  CSV一括インポート・エクスポート機能の実装・修正。
  顧客CSV取込、バリデーション、エラーハンドリング。
  Use when: CSV, インポート, エクスポート, 一括取込, bulk import,
  CSVファイル, csv upload, データ移行.
---

# CSV インポート・エクスポート

## 既存の CSV インポート（顧客一括取込）

### フロントエンド

**ファイル**: `frontend/src/pages/CustomerManagement.tsx`

処理フロー:
1. ユーザーがCSVファイルを選択
2. `FileReader` でテキスト読み込み
3. カンマ区切りでパース（ヘッダー行スキップ）
4. `customerApi.bulkImport(customers)` でバックエンドに送信
5. 結果を `toast.success()` で表示

```tsx
const handleCsvImport = (file: File) => {
  const reader = new FileReader();
  reader.onload = async (e) => {
    const text = e.target?.result as string;
    const lines = text.split('\n').filter(line => line.trim());
    const customers = lines.slice(1).map(line => {
      const [region, plateNo, name, features] = line.split(',').map(s => s.trim());
      return { region, plateNo, name, features };
    });
    try {
      const response = await customerApi.bulkImport(customers);
      toast.success(`${response.data.added}件追加 / ${response.data.skipped}件スキップ`);
    } catch (error) {
      toast.error('インポートに失敗しました');
    }
  };
  reader.readAsText(file, 'UTF-8');
};
```

### バックエンド

**ファイル**: `backend/.../service/CustomerService.java`

```java
public Map<String, Integer> bulkImport(List<CustomerDTO> customers) {
    int added = 0, skipped = 0;
    for (CustomerDTO dto : customers) {
        // 車号で既存チェック
        if (customerMapper.findByExactPlateNo(dto.getPlateNo()).isEmpty()) {
            Customer entity = toEntity(dto);
            entity.setCreatedAt(LocalDateTime.now());
            customerMapper.insert(entity);
            added++;
        } else {
            skipped++;
        }
    }
    return Map.of("added", added, "skipped", skipped);
}
```

**API**: `POST /api/customers/import`

### CSV フォーマット

```csv
地域,車号,顧客名,特徴
北区,1234,鈴木商店,大型トラック
南区,5678,田中金属,軽トラ赤
```

| カラム | 必須 | 説明 |
|-------|------|------|
| 地域 | ○ | 区域名 |
| 車号 | ○ | 車両番号（0〜9999） |
| 顧客名 | ○ | 顧客名 |
| 特徴 | × | 車両等の特徴メモ |

## 新規CSVインポート追加の手順

### 1. フロントエンド
- ファイル選択UI（`<input type="file" accept=".csv">`）
- `FileReader` でパース
- API呼び出し

### 2. バックエンド
- Controller: `@PostMapping("/xxx/import")` + `@RequestBody List<XxxDTO>`
- Service: バリデーション + 重複チェック + insert

### 3. エラーハンドリング
```java
// 行単位でエラー収集
List<String> errors = new ArrayList<>();
for (int i = 0; i < items.size(); i++) {
    try {
        // バリデーション + 保存
    } catch (Exception e) {
        errors.add("行" + (i + 2) + ": " + e.getMessage());
    }
}
return Map.of("added", added, "skipped", skipped, "errors", errors);
```

## CSV エクスポート（実装パターン）

### フロントエンドで生成
```tsx
const exportCsv = (data: Customer[]) => {
  const header = '地域,車号,顧客名,特徴\n';
  const rows = data.map(c => `${c.region},${c.plateNo},${c.name},${c.features || ''}`).join('\n');
  const bom = '\uFEFF'; // Excel用BOM
  const blob = new Blob([bom + header + rows], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `customers_${new Date().toISOString().slice(0,10)}.csv`;
  a.click();
};
```

### バックエンドで生成
```java
@GetMapping(value = "/xxx/export", produces = "text/csv")
public ResponseEntity<byte[]> export() {
    String csv = service.generateCsv();
    byte[] bom = new byte[]{(byte)0xEF, (byte)0xBB, (byte)0xBF};
    byte[] content = ArrayUtils.addAll(bom, csv.getBytes(StandardCharsets.UTF_8));
    return ResponseEntity.ok()
        .header("Content-Disposition", "attachment; filename=export.csv")
        .body(content);
}
```

## 注意事項

- **文字コード**: UTF-8 + BOM（Excelで開く場合BOM必須）
- **カンマ含むデータ**: ダブルクォートで囲む処理が必要
- **重複チェック**: 車号（plateNo）で既存レコードと照合
- **大量データ**: 1000件以上は分割処理を検討
