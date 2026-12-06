-- V202（規則 A の仮番号・main へ合流する瞬間に「その時点の main の最大 +1」へ振り直す）
-- 確認済みの明細を、印刷を出してから 30 秒で iPad から自動で閉じる（裁定 253〔仮番〕・大王 2026-11-10 問答卡・D 草稿 FrWUjRy5PBLEERgrViShpr）
--
-- 【なぜ】客が確認し終えた明細が、PC が印刷した後も iPad に出たままになり、次の客に前の客の明細が見える。
--   印刷を出した瞬間に後端が「閉じる時刻」を 1 回だけ刻み、PC の秒読みも iPad の秒読みもこの時刻から出す。
--
-- auto_close_at … NULL＝まだ印刷を出していない（閉じない・従来どおり）。値あり＝この時刻に閉じる（アプリが JST で書く）。
--   閉じた行は closed_reason = 'AUTO_PRINT'。PC の「再表示」は同じ行を開き直し、ここへ新しい時刻を刻む。
ALTER TABLE counter_detail_confirmations ADD COLUMN auto_close_at TIMESTAMP;
