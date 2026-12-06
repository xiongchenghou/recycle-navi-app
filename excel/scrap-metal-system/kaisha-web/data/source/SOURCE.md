# 市区町村コードの出どころ

| 項 | 値 |
|---|---|
| 一次資料 | 総務省「都道府県コード及び市区町村コード」（令和6年1月1日現在） |
| URL | https://www.soumu.go.jp/main_content/000925835.xlsx（案内頁 https://www.soumu.go.jp/denshijiti/code.html） |
| 取得日 | 2026-09-16 |
| sha256（xlsx 先頭16桁） | `7d04c8a7f6a6e76a` |
| 変換 | `soumu-municipality-codes-R6.1.1.csv` = xlsx の 2 シート（現在の団体 1,794 行 / 政令指定都市 191 行）を UTF-8 CSV へ。列は sheet, code6, prefecture, municipality, prefecture_kana, municipality_kana |
| 鮮度の確認 | 同頁の「改正一覧表」（000875488.xlsx）に **2024-01-01 より後の施行は 0 件**（2026-09-16 実測）。R6.1.1 が最新 |

## コードの読み方（国税庁 法人番号 Web-API の `address` に渡す形）

- 総務省の団体コードは **6 桁**（都道府県 2 + 市区町村 3 + 検査数字 1）。
- 国税庁 Web-API Ver.4 の `address` は **「2 桁（都道府県）又は 5 桁（都道府県 + 市区町村）」**。
  例: `&address=01101` = 北海道札幌市中央区（仕様書の原文）。**先頭 5 桁を使う**。
- 政令指定都市は「市」の行（例 14100 横浜市）と「区」の行（14103 横浜市西区）の両方がある。
  国税庁の法人データは区の code で持っているため、市の code で当たるかは **本番で 1 回実測して決める**（未確認）。

## 更新の手順

1. 上の URL から最新の xlsx を落とす（頁の表題が「令和◯年◯月◯日現在」に変わっていたら更新）
2. `python3` + openpyxl で同じ列構成の CSV に落とし、このファイルの取得日・sha256 を直す
3. `node scripts/generate-municipalities.mjs` で `src/data/municipalities.generated.ts` を作り直す
4. `npm run test -- municipalities` が通ること（件数の範囲・5 桁・都道府県との整合）
