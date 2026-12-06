-- V66__competitor_report_dedup.sql
-- ============================================================================
-- 競合価格の日報を「変わった日にだけ」送れるようにする
-- ============================================================================
--
-- 日報（CompetitorDailyReportService）は今まで、±8% を超えた行が 1 つでもあれば
-- 毎朝そのまま送っていた。ところが
--   ・自社の単価は月に数回しか動かない
--   ・サンビームは週 1 回しか更新しない（2026-08-29 実測で 8/22 付のまま）
-- ので、いちど乖離が出ると<b>同じ 10 数件が毎朝そのまま届き続ける</b>。
--
-- これはこの機能が避けようとしていた失敗そのものである。
-- CompetitorDailyReportService のクラス Javadoc は「鳴らすものが無い日は送らない。
-- 毎日『異常なし』が届くと、本当に届いた日にも開かなくなる」と書いてあるのに、
-- <b>同じ内容を繰り返す</b>ほうには何の防護も無かった。静かな日の防護だけあって、
-- うるさい日の防護が無い状態。
--
-- 【この表が持つのは「最後に報告した状態」ひとつだけ】
-- signature = しきい値を超えている (自社品目ID:向き) の組を並べ替えて並べた文字列。
-- 例: '31:WE_ARE_HIGHER,7:WE_ARE_LOWER'
--
-- 前回と同じ signature なら送らない。違えば送る。
-- 手本は V41 の shipments.reminder_notified_at / severity ——「すでに知っている問題は、
-- 段階が上がったときだけ鳴らす」。V24 の uk_price_alert_daily（同日同一アラートの
-- 一意制約）は<b>1 日の中の重複</b>しか止められないので、ここでは使えない。
--
-- 【なぜ幅ではなく集合を鍵にするか】
-- 「銅A が -9% から -15% になった」を再送の理由にすると、相手の値が毎日わずかに揺れる
-- 品目だけで毎朝鳴る（自社の値が動かないぶん、差はそのまま相手の揺れになる）。
-- 帯（8-15% / 15-25% …）で刻んでも、境界をまたいで揺れる 1 品目が同じことを起こす。
-- 幅は画面（/products の競合価格パネル）にいつでも出ているので、
-- <b>日報が答えるのは「見る顔ぶれが変わったか」だけ</b>にする。
--
-- 【行は「状態が変わったときだけ」書く】
-- ・候補ゼロの日 → signature='' の行（次に候補が出たら必ず送るため。
--                  「消えて、また出た」は知らせる価値がある）
-- ・候補あり・前回と違う・少なくとも片方のチャネルへ送れた → その signature の行
-- ・候補あり・前回と違う・メールも Slack も失敗 → <b>行を書かない</b>
--   （書くと、その候補は集合が変わるまで永久に沈黙する。V41 が同じ理由で
--     「送信に成功した朝だけ標記を刻む」形にしている）
-- ・候補あり・前回と同じ → 行を書かない（基準はすでに正しい）
-- したがってこの表は日次のログではなく<b>変化の履歴</b>になる。

CREATE TABLE competitor_daily_report_log (
    id          BIGSERIAL PRIMARY KEY,
    report_date DATE      NOT NULL,
    signature   TEXT      NOT NULL,
    gap_count   INTEGER   NOT NULL,
    created_at  TIMESTAMP NOT NULL
);

COMMENT ON TABLE competitor_daily_report_log IS
    '競合価格日報の「最後に報告した状態」。最新行（id 最大）の signature と
     今日の signature が同じなら送らない = 同じ顔ぶれの再送を止める';
COMMENT ON COLUMN competitor_daily_report_log.signature IS
    'しきい値超過の (自社品目ID:向き) を並べ替えて連結した文字列。
     候補ゼロの日は空文字列。ハッシュにしないのは、
     人が表を見て「何が鳴っていたか」をそのまま読めるようにするため';
COMMENT ON COLUMN competitor_daily_report_log.report_date IS
    '判定した営業日。防重複の鍵ではない（鍵は signature）— 監査用';
COMMENT ON COLUMN competitor_daily_report_log.created_at IS
    'アプリが JST で入れる。DEFAULT を置かないのはこのリポジトリの流儀
     （DB の now() は RDS の UTC で 9 時間ずれる）';
