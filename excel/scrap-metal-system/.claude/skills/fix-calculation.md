# Skill: 計算ロジック修正

## 概要
伝票の重量計算・金額計算・税額計算のロジックを修正する.

## 計算フロー
```
入力: 総重量, 空車重量, 商品名, (手動)ダスト引, (手動)重量引
  ↓
重量 = 総重量 - 空車重量 (または直接入力)
  ↓
ダスト引 = 重量 × ダスト引き率 / 100  (鉄類:5%, 自動計算)
  ↓
正味重量 = 重量 - ダスト引 - 重量引
  ↓
品目金額 = 正味重量 × 単価(税込)  → 整数に丸め
  ↓
合計金額 = Σ 品目金額
  ↓
消費税 = 合計金額 × 10 / 110  → 整数に丸め(内税方式)
```

## 修正箇所(3箇所を同期)

### 1. Node.js: `node-backend/server.js`
POST /api/slips ハンドラ内:
```javascript
// 重量計算
let weight = grossWeight > 0 && emptyWeight > 0 ? grossWeight - emptyWeight : parseFloat(item.weight) || parseFloat(item.netWeight) || 0;
let dustDeduction = parseFloat(item.dustDeduction) || 0;
if (dustDeduction === 0 && dustRate > 0 && weight > 0) {
  dustDeduction = Math.round(weight * dustRate / 100 * 100) / 100;
}
let netWeight = weight - dustDeduction - weightDeduction;
let amount = Math.round(netWeight * unitPrice);

// 税額計算
const taxAmount = Math.round(totalAmount * 10 / 110);
```

### 2. Spring Boot: `backend/.../service/SlipService.java`
```java
BigDecimal netWeight = grossWeight.subtract(emptyWeight).subtract(dustDeduction).subtract(weightDeduction);
BigDecimal amount = netWeight.multiply(unitPrice).setScale(0, RoundingMode.HALF_UP);
BigDecimal tax = totalAmount.multiply(new BigDecimal("10")).divide(new BigDecimal("110"), 0, RoundingMode.HALF_UP);
```

### 3. フロントエンド: `frontend/index.html`
`calculateItemDetails` 関数:
```javascript
const netWeight = weight - dust - deduction;
const amount = netWeight * price;
```
`calculateTotals` 関数:
```javascript
const tax = totalAmount * 10 / 110;
```

## テスト用データ例
- 鉄くず 500kg: ダスト引=25(5%), 正味=475, 金額=475×40=¥19,000
- 銅A 10.5kg: ダスト引=0, 正味=10.5, 金額=10.5×1810=¥19,005
- 合計¥38,005: 消費税=38005×10/110=¥3,455
