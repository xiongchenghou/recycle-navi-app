-- V237（仮番・規則 A：合流の瞬間に main の最大 +1 へ振り直す）
-- 演示套件（デモ環境）の準備: 会社の名前をコードから外し、company_settings だけから読む
--
-- 【なぜ】法定台帳 PDF の頁脚・行情メールの見出し・税理士資料の既定名にこの店の名前と許可番号が
--   コードで書いてあった。デモ環境（DEMO_MODE=true）では架空の会社で動かすので、紙にも画面にも
--   この店の名前が出てはいけない。
--
-- 【本番の出力は 1 字も変えない】既に在る行には、今までコードに書いてあった文字列をそのまま入れる
--   （どちらもコードに既に公開されていた文字列）。新しい DB（行がまだ無い）では NULL のまま —— コードは
--   NULL なら company_name・antique_dealer_license_no・metal_scrap_notification_no から組み立てる。
--
--   legal_ledger_footer … 法定台帳 PDF の頁脚の会社の行（「この頁 n／N 件」の前まで）
--   report_brand_name   … 行情メールの見出し・税理士資料で会社名が空のときの短い名前
--
-- demo_seed_watermarks … デモの種まき直後の各表の最大 id。「デモをリセット」はこれより大きい行だけを消す。
--   本番では種まきをしないので行は 0 のまま。リセットの対象外（運用データではない）。
ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS legal_ledger_footer VARCHAR(200);
ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS report_brand_name VARCHAR(60);

UPDATE company_settings
   SET legal_ledger_footer = '仁和商事株式会社　古物商 第4527400019742号／特定金属くず買受業 神奈川県公安委員会 第45260017号',
       report_brand_name   = '仁和商事';

CREATE TABLE IF NOT EXISTS demo_seed_watermarks (
    table_name VARCHAR(80) PRIMARY KEY,
    max_id     BIGINT      NOT NULL,
    seeded_at  TIMESTAMP   NOT NULL
);
