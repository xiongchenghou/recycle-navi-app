---
name: modify-print-layout
description: >
  伝票印刷レイアウトの修正。SlipPrintPreview/PdfServiceの変更。
  Use when: 印刷レイアウト, 伝票フォーマット, print layout, PDF format,
  印刷CSS, 用紙サイズ, 印刷が崩れる, PDF伝票.
---

# 伝票印刷レイアウト修正

## 対象ファイル

| 出力形式 | ファイル |
|---------|---------|
| ブラウザ印刷 | `frontend/src/components/SlipPrintPreview.tsx` |
| 印刷CSS | `frontend/src/styles/index.css` (@media print) |
| PDF出力 | `backend/.../service/PdfService.java` (iText7) |

## SlipPrintPreview レイアウト構造

```
仕入伝票(控)

[顧客名]                                 様
日時           伝票No.      車両No.    入力者

品名    総重量   空車重量  ダスト引  重量引  正味重量  単価(税込)  金額
────────────────────────────────────────────────────────
鉄くず   3520    2980      27       30     483       40      19,320

【備考】              重量計   483.0
                     税込額計  ¥19,320
                     内消費税10%  ¥1,756
```

## よくある修正

### 用紙サイズ変更
```css
@media print {
    @page { size: A5 landscape; margin: 10mm; }
}
```

### フォントサイズ調整
`.slip-format` の `font-size` を変更

### 控え + 本伝票の2枚印刷
SlipPrintPreview 内で同じ内容を2回レンダリング:
- 1枚目: `仕入伝票(控)`
- 2枚目: `仕入伝票`
- 間に `page-break-before: always` を設定

### PDF修正（iText7）
`PdfService.java` で以下を変更:
- フォント: `PdfFontFactory.createFont()` — 日本語対応フォント必須
- テーブル配置: `Table(columnWidths)` で列幅調整
- ページ設定: `PageSize.A5.rotate()` など
