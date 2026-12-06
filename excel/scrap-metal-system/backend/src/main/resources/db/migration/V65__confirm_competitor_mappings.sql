-- V65__confirm_competitor_mappings.sql
-- ============================================================================
-- オーナーが 2026-08-29 の worksheet で確定した対照だけを CONFIRMED / NOT_APPLICABLE へ上げる。
-- 判定の出どころ:
--   - 21件は大王が直接判定 (docs/integrations/competitor-mapping/2026-08-29-owner-confirmed-semantics.md,
--     jinwa-recycle-modern リポジトリ claude/fervent-faraday-aaa2f6 分支)
--   - 残り約42件は 2026-08-29 の分析(recommended-verdicts.json)の rec 欄がそのまま裁定
--     (rec=○ → CONFIRMED、rec=参/× → NOT_APPLICABLE。設計評審済みにつき人手再確認は不要)
-- ここに載っていない対照は UNCONFIRMED のまま＝アラートに出ない。それでよい(V64 の設計どおり)。
--
-- SUNBEAM(サンビーム)は旧 Java 静的 PRODUCT_MAPPING を一度も持たなかったため、V64 の移送(SHINEI/OHATA限定)
-- では competitor_product_mappings に一切登録されていない。したがって UPDATE ではなく
-- INSERT ... ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE を使う —
-- SHINEI/OHATA の既存 UNCONFIRMED 行はそのまま更新され、SUNBEAM の新規行は追加される。
-- 一部 SHINEI/OHATA の対照も、確認対象の競合行がその環境の競合価格取得履歴に一度も出現して
-- いなければ V64 は行を作っていない。同じ理由で ON CONFLICT DO UPDATE に統一し、
-- 「無ければ作る・あれば更新する」を1つの文で表す。
--
-- 🔴 自社品目の引き当ては translate(name,'():','（）：') で行う(このリポジトリの既定作法。
--    V32/V33/V36/V38 と JapaneseNameNormalizer.SQL_NORMALIZED_NAME が同じ式を使う)。
--    完全一致(name = '...')で書くと、記号が半角のままの環境(全角化 V32 を通していない
--    開発ミラー等)でサブクエリが NULL を返し、our_product_id が NULL のまま
--    confirmation_status だけ CONFIRMED になる ——「確認済みなのに指す先が無い」行は
--    画面にも日報にも一切出ないのに、対照表を見た人には「解決済み」に見える。
--    引き当てに失敗した行は<b>末尾のガード</b>が UNCONFIRMED へ差し戻し、WARNING を出す。
-- ============================================================================

-- ============================================================================
-- CONFIRMED (25 品目 / 45 対照行)
--   ※ 2026-08-29 の最終査読で z9(電動工具)を NOT_APPLICABLE へ移した(理由は当該行の注記)。
--     それ以前は 26 品目 / 46 対照行。
-- ============================================================================

-- cu1: ピカ銅
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SHINEI', '特号銅', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'ピカ銅'), 'CONFIRMED', 'owner', NOW(), '三社とも各社最上位・付物無しの銅として100%で一致(2026-08-29 recommended-verdicts.json rec=○)。'),
    ('SUNBEAM', '光特号', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'ピカ銅'), 'CONFIRMED', 'owner', NOW(), '三社とも各社最上位・付物無しの銅として100%で一致(2026-08-29 recommended-verdicts.json rec=○)。'),
    ('OHATA', 'ピカ線(特一号銅線・ピカ銅・1号銅)', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'ピカ銅'), 'CONFIRMED', 'owner', NOW(), '三社とも各社最上位・付物無しの銅として100%で一致(2026-08-29 recommended-verdicts.json rec=○)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- cu2: 銅A
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SHINEI', '1号銅', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '銅A'), 'CONFIRMED', 'owner', NOW(), '三社の「1号銅／並銅」と97〜98%帯で高く一致(同上)。'),
    ('SUNBEAM', '1号銅', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '銅A'), 'CONFIRMED', 'owner', NOW(), '三社の「1号銅／並銅」と97〜98%帯で高く一致(同上)。'),
    ('OHATA', '並銅(なみどう)', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '銅A'), 'CONFIRMED', 'owner', NOW(), '三社の「1号銅／並銅」と97〜98%帯で高く一致(同上)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- cu3: 銅B
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SHINEI', '込銅', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '銅B'), 'CONFIRMED', 'owner', NOW(), '新栄・大畑の込銅、サンビーム「2号銅」と93〜96%帯で一致。サンビーム「込銅」(57.5%)は別階級のため対象外(同上)。'),
    ('OHATA', '込銅(付物のある銅)', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '銅B'), 'CONFIRMED', 'owner', NOW(), '新栄・大畑の込銅、サンビーム「2号銅」と93〜96%帯で一致。サンビーム「込銅」(57.5%)は別階級のため対象外(同上)。'),
    ('SUNBEAM', '2号銅', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '銅B'), 'CONFIRMED', 'owner', NOW(), '新栄・大畑の込銅、サンビーム「2号銅」と93〜96%帯で一致。サンビーム「込銅」(57.5%)は別階級のため対象外(同上)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- cu6: 銅ジエーター
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SHINEI', 'クーラーラジエーター', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '銅ジエーター'), 'CONFIRMED', 'owner', NOW(), '三社とも45〜47%帯に収まり全表で最も一致度が高い組(同上)。サンビーム「鉄付きラジエーター」(41.1%)は別階級のため対象外。'),
    ('SUNBEAM', '半銅ラジエータ', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '銅ジエーター'), 'CONFIRMED', 'owner', NOW(), '三社とも45〜47%帯に収まり全表で最も一致度が高い組(同上)。サンビーム「鉄付きラジエーター」(41.1%)は別階級のため対象外。'),
    ('OHATA', '空調ラジエーター', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '銅ジエーター'), 'CONFIRMED', 'owner', NOW(), '三社とも45〜47%帯に収まり全表で最も一致度が高い組(同上)。サンビーム「鉄付きラジエーター」(41.1%)は別階級のため対象外。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- w1: F線（VA線）
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SHINEI', 'Fケーブル（VA線）', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'F線（VA線）'), 'CONFIRMED', 'owner', NOW(), '新栄「Fケーブル（VA線）」と64.8%でほぼ一致。大畑・サンビームの同名品は54.9%/48.5%で乖離が大きく対象外(同上)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- w2: 雑線A
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SUNBEAM', '雑線A', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '雑線A'), 'CONFIRMED', 'owner', NOW(), '大王が写真で確認: サンビームの雑線Aはパソコン用の極細銅線でビニール比率が高く、仁和の雑線Aと同一と確定(2026-08-29 owner-confirmed-semantics.md)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- w6: 一本線（銅率：80%以上）
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SHINEI', '1本線（銅率80%）', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '一本線（銅率：80%以上）'), 'CONFIRMED', 'owner', NOW(), '三社とも銅率80%帯を持ち対応度が高い(2026-08-29 recommended-verdicts.json rec=○)。※仁和側の本番登録値の妥当性は別途要確認(分析時点で¥35という異常値の疑いが記録されている)。'),
    ('SUNBEAM', '８割線', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '一本線（銅率：80%以上）'), 'CONFIRMED', 'owner', NOW(), '三社とも銅率80%帯を持ち対応度が高い(2026-08-29 recommended-verdicts.json rec=○)。※仁和側の本番登録値の妥当性は別途要確認(分析時点で¥35という異常値の疑いが記録されている)。'),
    ('OHATA', '雑電線(銅率80%)', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '一本線（銅率：80%以上）'), 'CONFIRMED', 'owner', NOW(), '三社とも銅率80%帯を持ち対応度が高い(2026-08-29 recommended-verdicts.json rec=○)。※仁和側の本番登録値の妥当性は別途要確認(分析時点で¥35という異常値の疑いが記録されている)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- w7: 三本線（銅率：60%以上）
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SUNBEAM', '６割線', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '三本線（銅率：60%以上）'), 'CONFIRMED', 'owner', NOW(), 'サンビーム「６割線」・大畑「雑電線(銅率65%)」と71〜72%帯で高く一致(同上)。'),
    ('OHATA', '雑電線(銅率65%)', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '三本線（銅率：60%以上）'), 'CONFIRMED', 'owner', NOW(), 'サンビーム「６割線」・大畑「雑電線(銅率65%)」と71〜72%帯で高く一致(同上)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- w8: 家電線
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SHINEI', '家電線', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '家電線'), 'CONFIRMED', 'owner', NOW(), '三社とも同名品目。単価のばらつきはあるが方向としては比較可能(同上)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- b1: 真鍮A（付物無）
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SHINEI', '真鍮A（付き物なし）', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '真鍮A（付物無）'), 'CONFIRMED', 'owner', NOW(), 'サンビーム「真鍮」は付物・メッキ無しと定義明記、新栄「真鍮A（付き物なし）」、大畑「真鍮/黄銅」と定義が一致(同上)。'),
    ('SUNBEAM', '真鍮', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '真鍮A（付物無）'), 'CONFIRMED', 'owner', NOW(), 'サンビーム「真鍮」は付物・メッキ無しと定義明記、新栄「真鍮A（付き物なし）」、大畑「真鍮/黄銅」と定義が一致(同上)。'),
    ('OHATA', '真鍮/黄銅', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '真鍮A（付物無）'), 'CONFIRMED', 'owner', NOW(), 'サンビーム「真鍮」は付物・メッキ無しと定義明記、新栄「真鍮A（付き物なし）」、大畑「真鍮/黄銅」と定義が一致(同上)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- b4: 砲金
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SUNBEAM', 'バルブ砲金', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '砲金'), 'CONFIRMED', 'owner', NOW(), 'サンビーム「バルブ砲金」・大畑「砲金(青銅)_付物なし」とも各社の付物なし最上位で構造が一致(同上)。'),
    ('OHATA', '砲金(青銅)_付物なし', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '砲金'), 'CONFIRMED', 'owner', NOW(), 'サンビーム「バルブ砲金」・大畑「砲金(青銅)_付物なし」とも各社の付物なし最上位で構造が一致(同上)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- b5: 砲金（付物アリ）
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SUNBEAM', 'バルブ砲金(付き物アリ）', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '砲金（付物アリ）'), 'CONFIRMED', 'owner', NOW(), 'サンビーム「バルブ砲金(付き物アリ)」・大畑「込砲金(バルブ砲金)」と品名が明記一致(同上)。'),
    ('OHATA', '込砲金(バルブ砲金)', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '砲金（付物アリ）'), 'CONFIRMED', 'owner', NOW(), 'サンビーム「バルブ砲金(付き物アリ)」・大畑「込砲金(バルブ砲金)」と品名が明記一致(同上)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- a1: アルミサッシ
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SHINEI', 'アルミサッシ', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'アルミサッシ'), 'CONFIRMED', 'owner', NOW(), '三社とも同名品目。サンビームはA/B/C三階級の最上位「Aサッシ」に対応(同上)。'),
    ('SUNBEAM', 'Aサッシ', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'アルミサッシ'), 'CONFIRMED', 'owner', NOW(), '三社とも同名品目。サンビームはA/B/C三階級の最上位「Aサッシ」に対応(同上)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- a2: アルミガラA（付物無）
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SHINEI', 'アルミガラ（鍋・脚立等）', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'アルミガラA（付物無）'), 'CONFIRMED', 'owner', NOW(), '新栄「アルミガラ（鍋・脚立等）」の説明が仁和の「付物無」と整合(同上)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- a3: アルミガラB（付物有）
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SUNBEAM', 'アルミガラ(付き物アリ）', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'アルミガラB（付物有）'), 'CONFIRMED', 'owner', NOW(), 'サンビーム「アルミガラ(付き物アリ)」と品名が逐字一致(同上)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- a5: アルミホイール
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SHINEI', 'アルミホイール', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'アルミホイール'), 'CONFIRMED', 'owner', NOW(), '新栄は同名。サンビームは付物有無を分けるため「付き物ナシ」側に対応(仁和は付物有無を分けない)(同上)。'),
    ('SUNBEAM', 'アルミホイール(付き物ナシ）', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'アルミホイール'), 'CONFIRMED', 'owner', NOW(), '新栄は同名。サンビームは付物有無を分けるため「付き物ナシ」側に対応(仁和は付物有無を分けない)(同上)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- a6: アルミ缶
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SUNBEAM', 'アルミ缶', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'アルミ缶'), 'CONFIRMED', 'owner', NOW(), 'サンビーム「アルミ缶」と対応(プレス済み品「アルミ缶プレス」は別物のため除外)(同上)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- s1: ステンレスA（付物無）
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SHINEI', 'ステンレス', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'ステンレスA（付物無）'), 'CONFIRMED', 'owner', NOW(), '三社とも付物無しの最上位「ステンレス」として一致(同上)。'),
    ('SUNBEAM', 'ステンレス', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'ステンレスA（付物無）'), 'CONFIRMED', 'owner', NOW(), '三社とも付物無しの最上位「ステンレス」として一致(同上)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- s2: ステンレスB（付物有）
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SHINEI', 'ステンレスガラ（鍋）', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'ステンレスB（付物有）'), 'CONFIRMED', 'owner', NOW(), '新栄「ステンレスガラ（鍋）」と71.4%で一致。サンビーム「ステン雑品」は21.4%で別階級のため対象外(同上)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- f1: 鉄くず
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SUNBEAM', '鉄くず', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '鉄くず'), 'CONFIRMED', 'owner', NOW(), 'サンビーム同名品目「鉄くず」と一致(同上)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- f2: 鉄ガス切材
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SUNBEAM', 'ガス切り材', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '鉄ガス切材'), 'CONFIRMED', 'owner', NOW(), 'サンビーム「ガス切り材」と語義一致(同上)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- z2: 給湯器
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SHINEI', '給湯器', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '給湯器'), 'CONFIRMED', 'owner', NOW(), '新栄同名品目「給湯器」と一致(同上)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- m4: バッテリーA
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SHINEI', '車バッテリー', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'バッテリーA'), 'CONFIRMED', 'owner', NOW(), '新栄「車バッテリー」・サンビーム「自動車用バッテリー」と語義一致(同上)。'),
    ('SUNBEAM', '自動車用バッテリー', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'バッテリーA'), 'CONFIRMED', 'owner', NOW(), '新栄「車バッテリー」・サンビーム「自動車用バッテリー」と語義一致(同上)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- p1: エアコンパイプ
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SHINEI', 'クーラーパイプ', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'エアコンパイプ'), 'CONFIRMED', 'owner', NOW(), '新栄「クーラーパイプ」と語義一致(同上)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- q11: 銅A
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SUNBEAM', 'キャプタイヤ(赤）', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '銅A'), 'CONFIRMED', 'owner', NOW(), '大王確認: 剥いた細い銅芯は仁和では銅Aとして計上している。サンビームは「キャプタイヤ(赤/白)」として単列するが、仁和が銅Aへ含めても約4.6%の差で閾値内(2026-08-29 owner-confirmed-semantics.md)。'),
    ('SUNBEAM', 'キャプタイヤ(白）', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '銅A'), 'CONFIRMED', 'owner', NOW(), '大王確認: 剥いた細い銅芯は仁和では銅Aとして計上している。サンビームは「キャプタイヤ(赤/白)」として単列するが、仁和が銅Aへ含めても約4.6%の差で閾値内(2026-08-29 owner-confirmed-semantics.md)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- ============================================================================
-- NOT_APPLICABLE (今後同じ質問が起きないよう明示的に close する)
-- ============================================================================

-- cu5: 赤釜
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('OHATA', '給湯器 赤釜', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '赤釜'), 'NOT_APPLICABLE', 'owner', NOW(), '大畑(大阪府)のみに対応品目があり県外のため恒常的に参考表示のみ、報警対象外(2026-08-29 recommended-verdicts.json rec=参)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- w3: 雑線B
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SUNBEAM', '雑線B', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '雑線B'), 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 仁和は銅率で分けるが、サンビームの雑線Bは雑線Aに端子・アダプタ等の付き物が付いた状態を指し、分類軸が異なる(2026-08-29 owner-confirmed-semantics.md)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- a4: アルミ雑品
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SUNBEAM', 'アルミ雑品', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'アルミ雑品'), 'NOT_APPLICABLE', 'owner', NOW(), '品名は同じだがサンビームは「アルミ以外の付き物が多く人為的除去が困難なもの」で最低階級(7.1%)、仁和(28.6%)と4倍の乖離があり別物と判断(2026-08-29 recommended-verdicts.json rec=×)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- f9: 鉛
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SUNBEAM', '鉛MIX', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '鉛'), 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 仁和「鉛」が混合品か管材/錘で分けているか未確定のため対象外(2026-08-29 owner-confirmed-semantics.md)。'),
    ('OHATA', '鉛管(えんかん)_付物なし', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '鉛'), 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 仁和「鉛」が混合品か管材/錘で分けているか未確定のため対象外(2026-08-29 owner-confirmed-semantics.md)。'),
    ('OHATA', '鉛錘(なまりおもり)_付物なし', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '鉛'), 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 仁和「鉛」が混合品か管材/錘で分けているか未確定のため対象外(2026-08-29 owner-confirmed-semantics.md)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- z1: 上雑品
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SUNBEAM', '家電雑品（下雑品）', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '上雑品'), 'NOT_APPLICABLE', 'owner', NOW(), 'サンビーム「家電雑品（下雑品）」は下限表示の下位階級で、仁和の「上雑品」とは方向が逆。新栄「パソコン本体」も別物(この競合行は【承接】パソコン本体(q1)の候補とも重複するが、パソコン本体の新規受入自体は別途未決の業務判断であり本行はz1の判断で代表させる)(2026-08-29 recommended-verdicts.json rec=×)。'),
    ('SHINEI', 'パソコン本体', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '上雑品'), 'NOT_APPLICABLE', 'owner', NOW(), 'サンビーム「家電雑品（下雑品）」は下限表示の下位階級で、仁和の「上雑品」とは方向が逆。新栄「パソコン本体」も別物(この競合行は【承接】パソコン本体(q1)の候補とも重複するが、パソコン本体の新規受入自体は別途未決の業務判断であり本行はz1の判断で代表させる)(2026-08-29 recommended-verdicts.json rec=×)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- z4: 工業雑品A
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SHINEI', '工業雑品', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '工業雑品A'), 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 仁和は含銅量/出銅率で分けるが、同業は機種(トランス/ホイスト/電動工具等)で細分しており分類軸が異なる(系統的結論、2026-08-29 owner-confirmed-semantics.md)。'),
    ('SUNBEAM', '工業雑品', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '工業雑品A'), 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 仁和は含銅量/出銅率で分けるが、同業は機種(トランス/ホイスト/電動工具等)で細分しており分類軸が異なる(系統的結論、2026-08-29 owner-confirmed-semantics.md)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- z9: 電動工具
-- ⚠️ 2026-08-29 の最終査読で CONFIRMED から NOT_APPLICABLE へ訂正した。
--    note 自身が「価格差(約3倍)は別途参考情報として扱う」と書いている ——
--    「参考情報として扱う」と「アラートの根拠にする」は<b>両立しない</b>。
--    CONFIRMED のまま出すと、この 1 行が日報で最大の乖離(約 -69%)を作り、
--    毎日必ず鳴る = 日報が「毎日この 1 行だけ」の通知になって信号が死ぬ。
--    加えて理由も z4/z5 の兄弟行(工業雑品 / 工業雑品(トランス) / 工業雑品(ホイスト))と
--    <b>同一</b>: 仁和は含銅量/出銅率で分け、同業は機種で細分する ——
--    軸が違うのだから、電動工具だけ CONFIRMED にする根拠は無かった。
--    note の本文は正しい説明なのでそのまま残す。
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SUNBEAM', '工業雑品(電動工具）', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '電動工具'), 'NOT_APPLICABLE', 'owner', NOW(), 'サンビーム「工業雑品(電動工具)」に対応。価格差(約3倍)は別途参考情報として扱う(同上)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- z5: 工業雑品B
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SUNBEAM', '工業雑品(トランス）', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '工業雑品B'), 'NOT_APPLICABLE', 'owner', NOW(), '同上(z4と同じ系統的結論: 仁和=含銅量/出銅率、同業=機種別細分)。'),
    ('SUNBEAM', '工業雑品(ホイスト）', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '工業雑品B'), 'NOT_APPLICABLE', 'owner', NOW(), '同上(z4と同じ系統的結論: 仁和=含銅量/出銅率、同業=機種別細分)。'),
    ('OHATA', 'トランスコア', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '工業雑品B'), 'NOT_APPLICABLE', 'owner', NOW(), '同上(z4と同じ系統的結論: 仁和=含銅量/出銅率、同業=機種別細分)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- m1: モーターA
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SHINEI', 'モーター', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'モーターA'), 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 仁和は含銅量/出銅率で分けるが、同業は大きさ・付物・用途・色で分けており分類軸が異なる(系統的結論、2026-08-29 owner-confirmed-semantics.md)。'),
    ('SUNBEAM', 'モーター(小）', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'モーターA'), 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 仁和は含銅量/出銅率で分けるが、同業は大きさ・付物・用途・色で分けており分類軸が異なる(系統的結論、2026-08-29 owner-confirmed-semantics.md)。'),
    ('SUNBEAM', 'セルモーター', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'モーターA'), 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 仁和は含銅量/出銅率で分けるが、同業は大きさ・付物・用途・色で分けており分類軸が異なる(系統的結論、2026-08-29 owner-confirmed-semantics.md)。'),
    ('OHATA', '黒モーター', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'モーターA'), 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 仁和は含銅量/出銅率で分けるが、同業は大きさ・付物・用途・色で分けており分類軸が異なる(系統的結論、2026-08-29 owner-confirmed-semantics.md)。'),
    ('OHATA', '工業用モーター', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'モーターA'), 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 仁和は含銅量/出銅率で分けるが、同業は大きさ・付物・用途・色で分けており分類軸が異なる(系統的結論、2026-08-29 owner-confirmed-semantics.md)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- m2: モーターB
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SUNBEAM', '工業雑品（モーター 中）', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'モーターB'), 'NOT_APPLICABLE', 'owner', NOW(), '同上(m1と同じ系統的結論)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- m3: モーターC
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SUNBEAM', 'モーター(付き物アリ）', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'モーターC'), 'NOT_APPLICABLE', 'owner', NOW(), '同上(m1と同じ系統的結論)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- m5: バッテリーB
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SUNBEAM', '産業用バッテリー', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'バッテリーB'), 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 仁和の「バッテリーB」は非自動車用全般を指すが、サンビームは用途別に4種(産業用/フォークリフト用/バイク用/自動車用)へ分かれており一対多で対応不可(2026-08-29 owner-confirmed-semantics.md)。'),
    ('SUNBEAM', 'フォークリフト用バッテリー', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'バッテリーB'), 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 仁和の「バッテリーB」は非自動車用全般を指すが、サンビームは用途別に4種(産業用/フォークリフト用/バイク用/自動車用)へ分かれており一対多で対応不可(2026-08-29 owner-confirmed-semantics.md)。'),
    ('SUNBEAM', 'バイク用バッテリー', (SELECT id FROM products WHERE translate(name, '():', '（）：') = 'バッテリーB'), 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 仁和の「バッテリーB」は非自動車用全般を指すが、サンビームは用途別に4種(産業用/フォークリフト用/バイク用/自動車用)へ分かれており一対多で対応不可(2026-08-29 owner-confirmed-semantics.md)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- t1: タイヤ小（15インチ以下）
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('OHATA', 'タイヤ付アルミホイール小(リム径15インチ未満)', NULL, 'NOT_APPLICABLE', 'owner', NOW(), '大畑(大阪府)のみに対応品目があり県外のため報警対象外。加えて仁和のタイヤ小の实際のサイズ区分(12-13/14-15/18インチ以上)と大畑の「15インチ未満」が一致しないため、対応先の自社品目を確定できずour_product_idはNULLのままとする(2026-08-29 recommended-verdicts.json rec=参)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- t2: タイヤ大（16インチ以上）
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('OHATA', 'タイヤ付アルミホイール大(リム径15インチ以上)', NULL, 'NOT_APPLICABLE', 'owner', NOW(), '同上(t1と同じ理由)。仁和「タイヤ大（16-17インチ）」と大畑「15インチ以上」も境界が一致しないためour_product_idはNULL。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- q2: 【承接】基板類（13 種）
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SHINEI', '基盤A', NULL, 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 基板類は現状プラスチック雑品(¥200)で受け入れている。新栄・大畑は500〜800円/大畑は品目別に¥2,000〜42,000で扱っており差が大きいが、新規品目化は未決の経営判断で本タスクの対象外(2026-08-29 owner-confirmed-semantics.md)。'),
    ('SHINEI', '基盤B', NULL, 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 基板類は現状プラスチック雑品(¥200)で受け入れている。新栄・大畑は500〜800円/大畑は品目別に¥2,000〜42,000で扱っており差が大きいが、新規品目化は未決の経営判断で本タスクの対象外(2026-08-29 owner-confirmed-semantics.md)。'),
    ('OHATA', 'S基板', NULL, 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 基板類は現状プラスチック雑品(¥200)で受け入れている。新栄・大畑は500〜800円/大畑は品目別に¥2,000〜42,000で扱っており差が大きいが、新規品目化は未決の経営判断で本タスクの対象外(2026-08-29 owner-confirmed-semantics.md)。'),
    ('OHATA', 'A基板', NULL, 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 基板類は現状プラスチック雑品(¥200)で受け入れている。新栄・大畑は500〜800円/大畑は品目別に¥2,000〜42,000で扱っており差が大きいが、新規品目化は未決の経営判断で本タスクの対象外(2026-08-29 owner-confirmed-semantics.md)。'),
    ('OHATA', 'B基板', NULL, 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 基板類は現状プラスチック雑品(¥200)で受け入れている。新栄・大畑は500〜800円/大畑は品目別に¥2,000〜42,000で扱っており差が大きいが、新規品目化は未決の経営判断で本タスクの対象外(2026-08-29 owner-confirmed-semantics.md)。'),
    ('OHATA', 'C基板', NULL, 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 基板類は現状プラスチック雑品(¥200)で受け入れている。新栄・大畑は500〜800円/大畑は品目別に¥2,000〜42,000で扱っており差が大きいが、新規品目化は未決の経営判断で本タスクの対象外(2026-08-29 owner-confirmed-semantics.md)。'),
    ('OHATA', '防水基板(樹脂基板)', NULL, 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 基板類は現状プラスチック雑品(¥200)で受け入れている。新栄・大畑は500〜800円/大畑は品目別に¥2,000〜42,000で扱っており差が大きいが、新規品目化は未決の経営判断で本タスクの対象外(2026-08-29 owner-confirmed-semantics.md)。'),
    ('OHATA', '家電基板A(緑・青)', NULL, 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 基板類は現状プラスチック雑品(¥200)で受け入れている。新栄・大畑は500〜800円/大畑は品目別に¥2,000〜42,000で扱っており差が大きいが、新規品目化は未決の経営判断で本タスクの対象外(2026-08-29 owner-confirmed-semantics.md)。'),
    ('OHATA', '家電基板B(茶・白)', NULL, 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 基板類は現状プラスチック雑品(¥200)で受け入れている。新栄・大畑は500〜800円/大畑は品目別に¥2,000〜42,000で扱っており差が大きいが、新規品目化は未決の経営判断で本タスクの対象外(2026-08-29 owner-confirmed-semantics.md)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- q6: 【承接】リン青銅
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('OHATA', 'リン青銅(燐青銅)', NULL, 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: リン青銅は現状取り扱っていない(2026-08-29 owner-confirmed-semantics.md)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- q7: 【承接】給湯器 白釜
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('OHATA', '給湯器 白釜', NULL, 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: 仁和は給湯器の赤釜のみ扱う。白釜受入時の口径は未定で実物確認が必要(2026-08-29 owner-confirmed-semantics.md)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- q8: 【承接】タングステン → 超硬
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SUNBEAM', '超硬', NULL, 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: タングステン(→大畑の呼称は「超硬」)は受け入れたいが希少かつ判別不能。大畑とサンビームの「超硬」同士でも10倍の価格差があり、両社の定義自体が一致していない(2026-08-29 owner-confirmed-semantics.md)。'),
    ('OHATA', '超硬', NULL, 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: タングステン(→大畑の呼称は「超硬」)は受け入れたいが希少かつ判別不能。大畑とサンビームの「超硬」同士でも10倍の価格差があり、両社の定義自体が一致していない(2026-08-29 owner-confirmed-semantics.md)。'),
    ('OHATA', '銀ろう付き超硬', NULL, 'NOT_APPLICABLE', 'owner', NOW(), '大王確認: タングステン(→大畑の呼称は「超硬」)は受け入れたいが希少かつ判別不能。大畑とサンビームの「超硬」同士でも10倍の価格差があり、両社の定義自体が一致していない(2026-08-29 owner-confirmed-semantics.md)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- cu4 (銅C（付物ある）) + cu3 のデコイ整理
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SUNBEAM', '込銅', (SELECT id FROM products WHERE translate(name, '():', '（）：') = '銅C（付物ある）'), 'NOT_APPLICABLE', 'owner', NOW(), 'サンビーム「込銅」(付き物が多いもの、pct 57.5%)は仁和「銅C（付物ある）」(pct 75.3%)の唯一の候補だが乖離が大きく参考表示のみ(2026-08-29 recommended-verdicts.json rec=参)。同じ競合行は銅B(cu3)の候補としても検討されたが、cu3は新栄・大畑・サンビーム「2号銅」で別途CONFIRMED済みのため、この行(サンビーム「込銅」)はcu3側の対象には含めない(cu3のok=falseデコイ)。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- z6/z7: ブレーカー(サンビームは付物有無を分けない)
INSERT INTO competitor_product_mappings
       (competitor_code, competitor_product_name, our_product_id, confirmation_status, confirmed_by, confirmed_at, note)
VALUES
    ('SUNBEAM', '雑品(ブレーカー）', NULL, 'NOT_APPLICABLE', 'owner', NOW(), 'サンビームは付物の有無を分けておらず「雑品(ブレーカー)」1行のみを持つ。仁和はブレーカー（付物あり、id15）とブレーカー（付物なし、id16）の2品目を持ち、1つの競合行が両方の候補になり得ない(大王確認: z6/z7とも2026-08-29時点でNOT_APPLICABLE。「サンビーム同一档不能同时对两个仁和品目」)。誤って片方だけに紐付けると将来の確認作業で「解決済み」と誤解されるおそれがあるため、our_product_idはどちらにも寄せずNULLのままにする。')
ON CONFLICT (competitor_code, competitor_product_name) DO UPDATE SET
    our_product_id = EXCLUDED.our_product_id,
    confirmation_status = EXCLUDED.confirmation_status,
    confirmed_by = EXCLUDED.confirmed_by,
    confirmed_at = EXCLUDED.confirmed_at,
    note = EXCLUDED.note,
    updated_at = NOW();

-- ============================================================================
-- 意図的に何もしない対照 (記録として残す)
-- ============================================================================
-- b6 (メッキ砲金（付物有）) の唯一の競合候補 SUNBEAM/「込中」は、
-- メッキ砲金（付物有）はサンビーム「込中」を唯一の候補として検討したが、大王裁定により対応不成立(材質が青銅系と黄銅系で噛み合わない)。ただし同じ競合行「込中」は真鍮B（付物有、b2）の候補としても挙がっており、b2は大王がまだ結論を出していないUNCONFIRMEDのまま(owner-confirmed-semantics.md 第四節「待大王補充」)。1つの競合行は1つのour_product_idしか持てないため、ここでSUNBEAM「込中」をNOT_APPLICABLEとしてメッキ砲金へ書き込むと、b2が将来CONFIRMEDされる可能性を先回りして潰してしまう。したがってこの行(SUNBEAM/込中)は本移行では一切触らない — UNCONFIRMEDのまま、b2の判断を待つ。
-- → この行に対する INSERT/UPDATE は無い。UNCONFIRMED のまま(V64 の既定)。

-- w4 / w5 / f3 / f4 / f5 / f6 / f7 / f8 / z3 / z8 / z10 / p2 は
-- 三社とも対応する競合品目が存在しない(matches が空)ため、competitor_product_mappings に
-- そもそも触るべき行が無い。判断の問題ではなく対応品目の不在なので、SQL上は何もしない。

-- ============================================================================
-- ガード: 「CONFIRMED なのに指す先が無い」行を作らない
-- ============================================================================
-- 上のサブクエリが 1 つでも空振りすると(この環境の products にその品名が無い)、
-- our_product_id が NULL のまま confirmation_status だけ CONFIRMED になる。
-- その行は後端から見ると<b>永久に何もしない</b>:
--   - CompetitorPriceScraperService.resolve() は自社品目が引けない対照を未確認扱いにするので
--     画面では「対応品目なし」、日報には一切出ない
--   - なのに対照表を人が見ると confirmed_by='owner' が付いていて「確認済み」に見える
-- つまり<b>黙って壊れているのに、直す必要が無いように見える</b>——一番たちが悪い形。
--
-- 例外を投げて移行ごと落とすことはしない。名前が 1 つ違うだけで後端が起動しなくなり、
-- 事故対応の幅が無くなるため。代わりに UNCONFIRMED へ差し戻して(＝アラートに出ない・
-- 画面でも「等級の対応が未確認」と理由が出る安全側の状態)、note に痕跡を残し、WARNING を出す。
DO $$
DECLARE
    demoted_count INT;
    demoted_rows  TEXT;
BEGIN
    WITH broken AS (
        UPDATE competitor_product_mappings
           SET confirmation_status = 'UNCONFIRMED',
               confirmed_by = NULL,
               confirmed_at = NULL,
               note = COALESCE(note, '')
                      || ' ⚠V65: この環境の products に対応する自社品目名が見つからず、'
                      || 'CONFIRMED へ昇格できなかった(引き当ては translate(name,''():'',''（）：'') で実施)。',
               updated_at = NOW()
         WHERE confirmation_status = 'CONFIRMED'
           AND our_product_id IS NULL
        RETURNING competitor_code, competitor_product_name
    )
    SELECT count(*), string_agg(competitor_code || '/' || competitor_product_name, ', ')
      INTO demoted_count, demoted_rows
      FROM broken;

    IF demoted_count > 0 THEN
        RAISE WARNING 'V65: 自社品目を引き当てられなかった % 件を CONFIRMED から UNCONFIRMED へ差し戻しました: %',
              demoted_count, demoted_rows;
    END IF;
END $$;
