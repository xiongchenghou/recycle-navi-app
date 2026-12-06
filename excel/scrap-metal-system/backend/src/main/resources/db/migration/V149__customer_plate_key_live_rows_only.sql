-- V149（規則 A の仮番号・合流時に main の最大号＋1 へ振り直す）
-- 顧客の一意索引 uk_customer_plate_full（車牌五項＋車号＋名前）から「統合済みの行」を外す。
--
-- 背景: 重複工作台の合併で「原」組が DuplicateKeyException で失敗した。以前に統合済みの旧行（merged_into_customer_id あり・0 伝票）が
-- 退役後も索引のキーを占め続け、新しい合併で残す档案を「全名＋同じ車牌」に更新した瞬間に衝突した（統合元の車号を外す手当ては
-- 今回の組の統合元だけで、過去に退役した行には効かない）。統合済みの行は使われない旧行で、一意である必要が無い。
-- 索引の述語に merged_into_customer_id IS NULL を足し、生きている顧客だけで一意にする（名前・車牌の更新経路すべてに効く）。
--
-- 退避／戻し方: 旧い定義は
--   CREATE UNIQUE INDEX uk_customer_plate_full ON customers (COALESCE(plate_region,''), COALESCE(plate_class,''),
--     COALESCE(plate_kana,''), COALESCE(plate_no,''), name) WHERE plate_no IS NOT NULL AND plate_no <> '';
-- 戻すのは、統合済みの行どうし／生きている行との重複が無いときだけ（あれば作成が失敗する）。データは一切変えない。
-- 索引は本番では DataInitializer が起動時に作ったもの。Flyway だけで立ち上げる環境（統合テストなど）には元々無く、
-- そこへ無条件に作ると「同名・同車号の夾具」を撞かせてしまう（索引の作り手が変わる）。だから<b>既にあるときだけ</b>置き換える。
-- 無い環境は DataInitializer が新しい述語で作る（同期済み）。
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'uk_customer_plate_full') THEN
        DROP INDEX uk_customer_plate_full;
        CREATE UNIQUE INDEX uk_customer_plate_full
            ON customers (COALESCE(plate_region, ''), COALESCE(plate_class, ''), COALESCE(plate_kana, ''), COALESCE(plate_no, ''), name)
            WHERE plate_no IS NOT NULL AND plate_no <> '' AND merged_into_customer_id IS NULL;
    END IF;
END $$;
