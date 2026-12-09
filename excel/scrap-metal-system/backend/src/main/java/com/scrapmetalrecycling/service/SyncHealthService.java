package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SyncHealthDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.entity.SyncHealthSnapshot;
import com.scrapmetalrecycling.mapper.CompanySettingsMapper;
import com.scrapmetalrecycling.mapper.SyncHealthMapper;
import com.scrapmetalrecycling.mapper.SyncHealthSnapshotMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.MonthDay;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * 同期健全性モニタリング（F5）— Excel→Web 取込漏れを Web 側だけで検出する。
 *
 * <h2>なぜ必要か</h2>
 * {@code excel/vba/SyncToWeb.bas} の {@code SyncSlipToWeb()} は、伝票番号が空/非数値、
 * 重量&le;0、金額&le;0、明細0行 のいずれかで {@code DLog} を書いて {@code Exit Sub} する。
 * {@code DLog} は {@code DEBUG_ON}（既定 False）でしか表示されないため、
 * <b>Excel に伝票はあるが Web には届いていない</b>状態が現場に何の合図も出さずに成立する。
 * しかも {@code modManualSync.bas} の {@code ManualCheckSync()} は
 * 「{@code webMax + 1 = localNo Or webMax = localNo}」で判定するため、
 * まさにその黙って落ちたケースで OK と報告し得る — 最も危険な失敗モードだけが不可視。
 * VBA/Excel は開発凍結（オーナー決定）のため .bas には一切触れず、Web 側だけで検出する。
 *
 * <h2>走査窓（scan window）— F5 の一番重要な口径</h2>
 * <p>対象日 D の伝票番号を<b>クラスタ（号段）</b>に分け、クラスタごとに
 * <b>[同号段の prevMax + 1, clusterMax]</b> を走査する。
 * {@code prevMax} は「{@code transaction_date < D} かつ番号が
 * {@code [clusterMin - CLUSTER_GAP, clusterMin)} にある伝票の最大番号」、
 * つまり<b>同じ号段の</b>前日高水位。存在しなければクラスタの最小番号から始める。
 * 当日に伝票が1枚も無ければ窓は空（範囲を捏造せず、何も報告しない）。</p>
 *
 * <h2>なぜクラスタに分けるのか（P0: 本番で 40407 件の誤報が出た）</h2>
 * <p>本番には<b>2つの号段が並存する</b> — VBA/Excel 経路は 4.9万番台
 * （49545〜49594）、Web 経路は 9万番台（90000〜）。走査窓を
 * 「当日の最小〜最大」の1本にすると、その間の<b>一度も採番されていない
 * 約4万個</b>の番号がまるごと欠番として数えられる（2026-07-31 実測 40407 件、全部誤報）。
 * Web 開単は 2026-07-30 に常態化したため、以後<b>毎日</b>双号段の日になる。
 * 放置すれば F5 は毎晩 LINE に嘘のアラートを投げ、監視ごと信用を失う。</p>
 *
 * <p>そこで昇順に並べた当日番号の<b>隣接差が {@link #CLUSTER_GAP} を超えた所で
 * クラスタを切り、クラスタ内部の穴だけを欠番に数える</b>。
 * クラスタ間のすき間は「その号段では最初から採番されていない領域」なので数えない。</p>
 *
 * <p><b>この分割で失うもの（正直に書く）。</b> 前日の高水位を探す窓も
 * {@code CLUSTER_GAP} 幅に限っているため、<u>日境界で {@code CLUSTER_GAP} 番より多く
 * 連続して落ちた</u>場合は翌日のクラスタと繋がらず検出できない。
 * 1日の伝票は数十件なので実務上その幅の連続喪失は起こらないが、
 * 「4万番の空白を毎日誤報する」方が実害が大きいという判断でこの口径を採った。</p>
 *
 * <p><b>なぜ当日の min から始めてはいけないか。</b> 15:00 の同期障害で
 * その日の<b>末尾</b>が丸ごと Web に届かなかった場合、当日の max は
 * 「実際に届いた最後の番号」まで縮む。落ちた番号は当日の窓の外・翌日の窓の外、
 * つまり<b>2つの窓のすき間</b>に落ちて、どの日にも一度も走査されない。
 * 夜間スナップショットは 23:30（営業時間外）に走るため鮮度でも救えず、
 * {@code status='OK'}・{@code gap_count=0} が永久に保存される。
 * しかも穴は自然には埋まらない（{@code slip_no_seq} は MAX で setval され、
 * VBA は予約を書かない）。これは F5 が塞ぐために存在する
 * {@code ManualCheckSync} の「先端しか見ない」盲点そのものである。</p>
 *
 * <p><b>タイリング性質（tiling）。</b> 連続する営業日 D1 &lt; D2 について、
 * D2 の {@code prevMax} は D1 の {@code thisMax} に一致する。したがって
 * D1 の窓 {@code [.., max1]} と D2 の窓 {@code [max1+1, max2]} は
 * <b>隙間なく・重複なく</b>番号軸を敷き詰める。どの番号もちょうど1つの日に
 * ちょうど1回走査される。D1 の末尾で落ちた番号は D2 の窓で検出される
 * （＝落ちた日ではなく<b>次の営業日</b>に計上される）。</p>
 *
 * <p><b>残る盲点（隠さずに notes[] にも書く）。</b> <u>最新日の先端</u>で落ちた伝票は、
 * それより大きい番号が届くまで欠番として検出できない（窓の上端がその分だけ縮むため）。
 * その窓の唯一の合図は同期ラグである。対象日が本日のときは notes[] に明記する。</p>
 *
 * <h2>欠番（gap）の定義 — 実装した口径</h2>
 * 走査窓内の整数 G のうち、
 * <ol>
 *   <li>{@code slips} に slip_no = G の行が<b>一つも無い</b>（status・取引日を問わない）、かつ</li>
 *   <li>{@code slip_no_reservations} に G の<b>有効な</b>（予約から24時間以内）行が無い</li>
 * </ol>
 * を満たすもの。すなわち:
 * <ul>
 *   <li><b>作廃(VOID)伝票は欠番ではない</b> — 行は残り番号を占有し続ける。
 *       結合時に status で絞らないことで担保する。</li>
 *   <li><b>飛行中の予約は欠番ではない</b> — Web の「+」ボタン（reserveNextSlipNo）で
 *       払い出したがまだ伝票になっていない番号。一括精算(F3)の
 *       {@code generateConsecutiveSlipNos} も同じ {@code slip_no_reservations} に
 *       記録するため、同一条件で自動的に除外される。</li>
 *   <li><b>期限切れ予約は欠番として報告する</b> — 24時間を超えた未使用予約は
 *       {@code generateNextSlipNo()} が再利用する。まだ誰も取っていない以上、
 *       現時点では実際に穴が空いている。</li>
 * </ul>
 * <p>占有判定を<b>日付で絞らない</b>ことが、走査窓を前日の高水位まで広げても
 * 誤検出を出さない理由である（他の日に属する番号は「占有済み」として正しく落ちる）。</p>
 *
 * <h3>kind の使い分け（再利用番号の扱い）</h3>
 * <ul>
 *   <li>{@code RECYCLED_OR_MISSING} — その番号の<b>期限切れ予約行が残っている</b>場合。
 *       採番で再利用される予定の番号であり、後から正当に埋まり得る。一方で
 *       「Excel が使うつもりで取ったまま届かなかった」痕跡でもあり、
 *       <b>事後には両者を区別できない</b>。だから「消えた」と断定せず、
 *       再利用待ちの可能性を残した名前で報告する。未印刷伝票の削除で番号が
 *       再利用に回った場合もここに落ちる。</li>
 *   <li>{@code MISSING} — 予約行が痕跡ごと無い場合。番号は確かに払い出されて
 *       消費されたのに実体が無い＝取込漏れ・物理削除の疑いが濃い。
 *       運用上こちらを先に調べる。</li>
 * </ul>
 * どちらも {@code gapCount} には等しく数える（status 判定は kind を区別しない）。
 *
 * <h2>由来（VBA経路 / Web経路）の判定</h2>
 * {@code slips} に origin 列は無く、V13 でも追加していない（過去分を後から
 * 埋められないため、あると嘘の権威になる）。唯一の実証は {@code vba_sync_logs} の
 * {@code status='CREATED'} 実績。よって {@code vbaSyncedCount} は
 * 「CREATED ログを持つ当日伝票」、{@code webCreatedCount} は「残り」。
 * <b>この内訳は近似である</b>: 同期ログが失われた/purge された分は Web 側に寄る。
 * {@code UPDATED} は Web 生まれの伝票を VBA が上書きした場合も含むため数えない。
 * 合計（{@code vbaSyncedCount + webCreatedCount}）は当日伝票の実数と必ず一致する。
 *
 * <h2>同期の鮮度 — 何を測れるのか（測れないことの明示）</h2>
 * <p>{@code vba_sync_logs} に行が書かれるのは
 * {@code SlipService.syncFromVba()}（POST /slips/vba-sync）だけである。
 * 読み取り系（{@code /slips/vba-pull}、{@code /slips/vba-max-slip-no}、
 * {@code /slips/vba-today-count}、{@code /slips/vba-slip-numbers}）は
 * ログ行を1行も残さない。</p>
 *
 * <p><b>ハートビート（V14/B3）は表示専用に降格した。</b>
 * {@code vba_channel_heartbeat} は上記4本が叩かれた時刻を記録するが、これは
 * <u>Excel を開いて眺めただけでも進む</u>値である。V14 ではこれを同期ラグの
 * 基準時刻（{@code livenessAt}）に採用していたため、<b>「読めているが1枚も
 * 書けていない」日ほどラグが 0 に潰れる</b> — つまり取込全断という最重の障害を
 * ハートビートが消音していた。基準からは完全に外し、DTO と notes[] にだけ残す。
 * （VBA の {@code PULL_MIN=10} 分タイマーは今も起動されていない —
 * {@code StartWebPull}/{@code StartFullSync} を呼ぶ箇所が無く
 * {@code Workbook_Open()} は空。定期プルを有効にするかは VBA 側の判断で、開発凍結中。）</p>
 *
 * <p><b>{@code now} との差では判定しない</b>。月曜 08:05 に土曜 16:00 の実績を見て
 * 「2400分停止」と判定してしまう（通常営業の朝が毎回 ALERT になる）ため。</p>
 *
 * <p>実装した判定は<b>同期ラグ</b>:
 * {@code syncLagMinutes = max(0, lastSlipAt - lagBaseline)}。
 * すなわち「当日の伝票は Web に載っているのに、VBA 経路からの最後の<b>書き込み</b>は
 * それより何分古いか」。当日の伝票が0件なら測らない（＝朝一番・閑散日は鳴らない）。</p>
 *
 * <p><b>基準時刻 {@code lagBaseline} の2つの成分。</b></p>
 * <ol>
 *   <li>{@link SyncHealthMapper#findLastWriteSyncAt()} =
 *       {@code status IN ('CREATED','UPDATED')} の最新時刻。<b>EXISTED を含めない</b>のが要点:
 *       Excel の採番カウンタが巻き戻る/古いブックから復元されると push が全部 EXISTED になり、
 *       ERROR も新規伝票も無いまま「ERROR 以外の最新時刻」だけが毎分更新されて
 *       全信号が緑のまま1日ぶんの伝票が消える。表示用の {@code staleMinutes} は
 *       従来どおり {@code status <> 'ERROR'} を使うので、画面の意味は変わらない。</li>
 *   <li><b>対象日の営業開始時刻を地板にする</b>（{@code max(実績, target 08:00)}）。
 *       前営業日の実績をそのまま基準にすると、Excel が本日1枚も送って来なくても
 *       「昨日の続き」に見えてラグが伸びない —— 2026-07-28〜30 の3営業日・284枚を
 *       3日間緑にした形そのもの。地板を噛ませると「始業してから最後の伝票までの経過時間」に
 *       なるので、取込が全断している日ほどラグが素直に伸びる。</li>
 * </ol>
 *
 * <p><b>地板起点のときは WARN 段を飛ばして ALERT 段だけ残す。</b>
 * 地板起点のラグは分子も分母も定数（次の伝票/推送まで<u>減らない</u>）なので、
 * 月曜 08:00 の地板 + 08:35 の Web 入力1枚だけで 35 分 &gt; warn(30) に達し、
 * 20分間隔のポーリングが毎回命中してクールダウン(120分)ぶんだけ間引かれた通知が
 * 毎週飛ぶ。WARN も ALERT も同じくメール + LINE に乗るので、これは実害である。
 * ALERT 段（60分超）まで待てば「始業から1時間以上 Excel が沈黙している日」だけが残る。
 * 代償は正直に書く: その日の伝票が始業直後の1枚だけで以後1枚も増えない場合、
 * ラグが 35 分で凍結して永久に ALERT 段へ届かない（翌日のクラスタ走査に託す）。</p>
 *
 * <p>{@code staleMinutes}（{@code now - lastVbaSyncAt}）と
 * {@code heartbeatMinutes} は<b>表示用に残すが判定には使わない</b>。
 * 残る盲点: 「伝票も同期も両方止まった」状態はラグでは測れない（{@code lastSlipAt} が null）。
 * これを拾うのは下の「営業日に伝票0件」だけである。notes[] に明記する。</p>
 *
 * <h2>営業時間と判定</h2>
 * 既定 月〜土 08:00〜17:00 JST（両端含む。application.properties で変更可）。
 * <ul>
 *   <li>ALERT: 欠番が1件でもある、または（営業時間内 かつ 同期ラグ &gt; alert 分）</li>
 *   <li>WARN: 未解消の同期エラーがある、または（営業時間内 かつ 同期ラグ &gt; warn 分）、
 *       または走査を省略した（＝検査できていないのに OK と言わない）、
 *       または<b>営業日なのに終業後まで伝票が1件も無い</b>（下記）</li>
 *   <li>営業時間外は同期ラグでは絶対に鳴らない</li>
 * </ul>
 * 同期ラグは「今」の概念なので、<b>対象日が本日の場合のみ</b> status に影響させる。
 * 過去日の再検査で今日の同期遅延が過去日を赤くするのは嘘になるため。
 *
 * <h2>営業日に伝票0件 — 3つの探針が同時に失明する唯一の形</h2>
 * <p>2026-07-28〜30 の3営業日、Excel→Web の取込は丸ごと止まり 284 枚が届かなかったのに
 * 画面は3日間ずっと緑だった。理由はこの機能の構造そのものにある:
 * <b>欠番検出は「当日に番号が1つ以上届いている」ことを前提にしている</b>（走査窓は当日番号から
 * 引く）。1枚も届かない日は「検査に通った」のではなく<u>検査が成立していない</u>。
 * さらに伝票が無いので同期ラグも測れず（{@code lastSlipAt} が null）、VBA が
 * 一度も POST して来ないので同期エラー行も立たない。
 * つまり<b>最も重い障害だけが3つの信号を同時にゼロにする</b>。</p>
 *
 * <p>そこで<b>件数そのもの</b>を4つ目の信号にする:
 * 営業日 かつ その日の終業時刻を過ぎている かつ 当日0件 → {@code WARN}。
 * ALERT にしないのは「本当に1台も来なかった日」と Web 側では区別できないため —
 * 断定できないものを赤にすると、赤が信用されなくなる（40407 件の誤報で学んだこと）。
 * WARN でも通知経路には乗るので、緑のまま見過ごされることはもう無い。</p>
 *
 * <p><b>誤報を防ぐ3つの条件。</b> 休業曜日は {@code businessDays}、盂蘭盆・年末年始のように
 * 曜日では表せない休みは {@code app.sync-health.closed-dates}、
 * 「まだ終業していない」は {@link #isAfterBusinessEnd} で弾く。
 * 朝一番や昼過ぎに0件でも絶対に鳴らない（既存の「月曜08:05を毎回赤くしない」と同じ思想）。</p>
 *
 * <p><b>正直な限界。</b> 条件に「終業後」が入るため、20分間隔の
 * {@link #businessHoursAlertPoll}（営業時間内にしか動かない）では本日ぶんは絶対に成立せず、
 * 実際に鳴るのは 23:30 の {@link #nightlySnapshot} である。すなわち気付けるのは
 * <u>その日の夜〜翌朝</u>。当日の伝票を現場で拾い直すことはどのみち出来ない
 * （Excel に元帳は残っている）ので、ここは「3日間気付かない」を「その晩に気付く」に
 * 変えるための線であって、即時検知ではない。</p>
 */
@Service
@Slf4j
public class SyncHealthService {

    private static final DateTimeFormatter NOTE_TIME = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm");

    /** JST。伝票の業務日・営業時間はすべてこのゾーンで解釈する */
    public static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    /** API が返す欠番明細の上限（件数 gapCount は常に実数） */
    public static final int GAP_DETAIL_CAP = 500;

    /** スナップショット gap_numbers に格納する番号の上限 */
    public static final int GAP_NUMBERS_CAP = 200;

    /** range エンドポイントの最大日数 */
    public static final int MAX_RANGE_DAYS = 62;

    /** ダッシュボードのバッジが遡る日数 */
    public static final int ALERT_LOOKBACK_DAYS = 30;

    /** スナップショットを取れる最も古い日（今日から遡れる年数）。誤入力で永久行を作らせない */
    public static final int SNAPSHOT_MAX_AGE_YEARS = 3;

    /**
     * 欠番走査を行う番号幅の上限。1日の伝票は数十〜百番程度なので、これを超える幅は
     * 取引日の入力ミス（年typo 等）で1枚だけ遠くに飛んでいる状態を意味する。
     * generate_series を無制限に広げず、異常として報告する。
     * <b>日次詳細と範囲(range)の両方に同じ値を適用する</b>（片方だけ無制限に広げない）。
     */
    public static final int MAX_GAP_SCAN_RANGE = 100_000;

    /**
     * 走査クラスタを切る隣接番号差のしきい値。
     *
     * <p><b>なぜ必要か。</b> 本番では VBA/Excel 経路（4.9万番台）と Web 経路（9万番台）が
     * 同じ日に並存する。1本の窓 [当日min, 当日max] で走査すると、両号段の間にある
     * <b>一度も採番されていない約4万個</b>の番号を全部欠番と数える
     * （2026-07-31 実測 40407 件 = 全件誤報）。昇順の隣接差がこの値を超えたところで
     * クラスタを切り、クラスタ内部の穴だけを欠番として数える。</p>
     *
     * <p><b>なぜ 1000 か。</b> 1営業日の伝票は数十〜百枚程度なので、正常な日の
     * 隣接差は 1〜数番。1000 は「同じ号段の中の欠落」として有り得る最大幅より十分大きく、
     * 号段の距離（約4万）より十分小さい。同じ値を「同号段の前日高水位」を探す幅にも使う
     * （その号段の前日の続きから走査するため）。</p>
     */
    public static final int CLUSTER_GAP = 1_000;

    /** 状態の重さ（悪化判定用）。OK &lt; WARN &lt; ALERT */
    private static int severity(String status) {
        if ("ALERT".equals(status)) return 2;
        if ("WARN".equals(status)) return 1;
        return 0;
    }

    private final SyncHealthMapper syncHealthMapper;
    private final SyncHealthSnapshotMapper snapshotMapper;
    private final NotificationService notificationService;

    /** 運用切替日は会社設定。単体テストでは未注入なら切替前として扱う。 */
    @Autowired(required = false)
    private CompanySettingsMapper companySettingsMapper;

    private final Set<DayOfWeek> businessDays;
    private final LocalTime businessStart;
    private final LocalTime businessEnd;

    /**
     * 休業日（{@code YYYY-MM-DD} 指定ぶん）。曜日では表せない臨時休業・振替休日。
     *
     * <p><b>{@link #isInBusinessHours} には今も効かせない</b>（営業時間の口径＝時刻の窓は
     * 曜日と時分だけで決める）。効かせる先は {@link #isBusinessDay} であり、その消費者は
     * <b>2つ</b>ある: 「営業日なのに伝票0件」の判定と、<b>同期ラグの判定</b>（staleApplies）。</p>
     *
     * <p><b>ラグにも効かせる理由（V14 では効かせていなかった）。</b> 同期ラグの基準に
     * 「対象日の営業開始時刻」を地板として噛ませたため、休業日に事務員が1枚 Web 入力しただけで
     * 地板ぶんのラグ（数時間）が立つようになった。生産設定の休業日
     * 08-13/08-14/08-15/12-29〜01-03 は、2026・2027 年の暦では9日のうち8日が MON-SAT に落ちる。
     * 効かせないと、誰も居ない盂蘭盆と年末年始に 08:00-17:00 の間ずっと ALERT が飛ぶ。
     * 休業日に働いている人が居るなら Excel も動いているはずで、その場合ラグは地板ではなく
     * 実績起点になる — つまり本当の障害はこのゲートの外側では消えない。</p>
     */
    private final Set<LocalDate> closedDates;

    /** 休業日（{@code MM-DD} 指定ぶん＝毎年）。盂蘭盆・年末年始のように毎年同じ日が休みになるもの */
    private final Set<MonthDay> closedMonthDays;
    private final int staleWarnMinutes;
    private final int staleAlertMinutes;
    private final boolean scheduledEnabled;
    private final boolean alertPollEnabled;
    private final int alertCooldownMinutes;

    /**
     * 欠番として数え始める伝票番号（運用起点）。これ未満の番号は「追跡不能な過去」として無視する。
     *
     * <p>同期ログ(vba_sync_logs)が記録され始める前の番号帯には、伝票も同期記録も残っておらず、
     * 「取込漏れだったのか、Excel 側で番号が飛んだだけなのか」を判定する手段がそもそも無い。
     * 本番では 2026-07-31 以前に 284 番の空白があり、これを毎日 ALERT として鳴らし続けると
     * 本物の新しい欠番（例: 49565）がその中に埋もれる。告警疲れは監視を無力化する。</p>
     *
     * <p>既定 0 = 無制限（新規導入環境ではそのままで正しい）。</p>
     *
     * <p><b>上線時の落とし穴（W1 で塞いだ）。</b> 伝票番号を任意の整数から再開すると、
     * 旧番号帯（4.9万/9万）向けのこの値が新しい帯より<u>上</u>に残る。SQL 側の
     * {@code g.no >= gapFloor} が走査窓の全番号を落とすため、gapCount=0・status=OK が
     * 永久に出る。走査窓の上端がこの値より下なら「検査していない」として扱う。</p>
     */
    private final int gapFloorSlipNo;

    /**
     * Excel(VBA)由来の健全性信号を測定するか。既定 true。
     * 書込み可否とは独立しており、false でも正しい X-Vba-Key の書込みは受け入れる。
     *
     * <h3>false にすると何が止まるか</h3>
     * VBA 由来の4信号（最終同期 / 書き込み実績 / ハートビート / 同期エラー）を
     * <b>そもそも問い合わせない</b>。結果として {@code staleMinutes}・{@code syncLagMinutes}・
     * {@code heartbeatMinutes} は null、{@code vbaErrorCount} は 0 になり、
     * 同期ラグは表示にも判定にも一切入らない。
     *
     * <h3>なぜ必要か（放置すると何が起きるか）</h3>
     * 同期ラグの基準 {@link SyncHealthMapper#findLastWriteSyncAt()} は vba_sync_logs の
     * CREATED/UPDATED の最終時刻である。Excel を止めればこの行は増えないので基準は
     * <b>日常運用の切替日で凍る</b>。基準には「対象日の営業開始時刻」の地板が噛んでいるため、
     * 実際には毎朝 08:00 に張り替えられ、Web 入力が1枚でも 09:01 以降に入った瞬間に
     * ラグが 60 分を超えて ALERT になる。営業時間内は20分ごとに評価されるので、
     * <b>営業日は毎日、メール + LINE が4〜5通</b>飛び続ける。しかも文面は
     * 「Excel 側の伝票番号と突き合わせてください」＝存在しない Excel を毎日探させる。
     * 数通でグループがミュートされ、欠番という本物の警報ごと死ぬ。
     *
     * <h3>なぜ「実績が一定期間無ければ自動的に黙る」にしないか</h3>
     * 自動沈黙は「運用を切り替えたから静か」と「壊れたから静か」を区別できない。
     * 2026-07-28〜30（3営業日・284枚が届かず画面は3日間緑）はまさに後者であり、
     * 自動沈黙はあの形を<b>仕様として固定する</b>。閾値の置き所も無い —— 盂蘭盆・年末年始は
     * 最大6連休なので、それより短ければ休みで黙り、長ければ事故を1週間見逃す。
     * 運用切替は人が日付を決める事象なので、人が明示的に宣言する。宣言されるまで鳴り続ける
     * （誤って鳴るほうが、誤って黙るより安全側）という向きを崩さない。
     *
     * <h3>false でも残るもの</h3>
     * 伝票番号の欠番検出（Web 自身の採番も物理削除・保存失敗で飛びうる）と、
     * 「営業日なのに終業後まで0件」。どちらも slips / slip_no_reservations しか見ておらず
     * vba_sync_logs に依存していない。夜間スナップショットも営業時間ポーリングも動かす。
     */
    private final boolean vbaChannelEnabled;

    public SyncHealthService(
            SyncHealthMapper syncHealthMapper,
            SyncHealthSnapshotMapper snapshotMapper,
            NotificationService notificationService,
            @Value("${app.sync-health.business-days:MON,TUE,WED,THU,FRI,SAT}") String businessDays,
            @Value("${app.sync-health.business-hours.start:08:00}") String businessStart,
            @Value("${app.sync-health.business-hours.end:17:00}") String businessEnd,
            @Value("${app.sync-health.stale-warn-minutes:30}") int staleWarnMinutes,
            @Value("${app.sync-health.stale-alert-minutes:60}") int staleAlertMinutes,
            @Value("${app.sync-health.scheduled.enabled:true}") boolean scheduledEnabled,
            @Value("${app.sync-health.alert-poll.enabled:true}") boolean alertPollEnabled,
            @Value("${app.sync-health.alert-cooldown-minutes:120}") int alertCooldownMinutes,
            @Value("${app.sync-health.gap-floor-slip-no:0}") int gapFloorSlipNo,
            @Value("${app.sync-health.closed-dates:}") String closedDates,
            @Value("${app.sync-health.vba-enabled:true}") boolean vbaChannelEnabled) {
        this.syncHealthMapper = syncHealthMapper;
        this.snapshotMapper = snapshotMapper;
        this.notificationService = notificationService;
        this.businessDays = parseBusinessDays(businessDays);
        this.businessStart = LocalTime.parse(businessStart.trim());
        this.businessEnd = LocalTime.parse(businessEnd.trim());
        this.staleWarnMinutes = staleWarnMinutes;
        this.staleAlertMinutes = staleAlertMinutes;
        this.scheduledEnabled = scheduledEnabled;
        this.alertPollEnabled = alertPollEnabled;
        this.alertCooldownMinutes = alertCooldownMinutes;
        this.gapFloorSlipNo = gapFloorSlipNo;
        this.vbaChannelEnabled = vbaChannelEnabled;
        Set<LocalDate> exactClosed = new HashSet<>();
        Set<MonthDay> recurringClosed = new HashSet<>();
        parseClosedDates(closedDates, exactClosed, recurringClosed);
        this.closedDates = exactClosed;
        this.closedMonthDays = recurringClosed;
        if (!vbaChannelEnabled) {
            // 起動ログに1行残す。「いつから黙らせたか」は事故調査のとき最初に要る情報で、
            // 設定ファイルを見に行かないと分からない状態にはしない。
            log.warn("同期健全性: Excel(VBA)由来の信号測定は無効です（app.sync-health.vba-enabled=false）。"
                    + "最終同期・ハートビート・同期エラー・同期ラグは測定しません。"
                    + "伝票番号の欠番検出と『営業日なのに0件』の検出は継続します。");
        }
    }

    private static Set<DayOfWeek> parseBusinessDays(String csv) {
        Set<DayOfWeek> days = EnumSet.noneOf(DayOfWeek.class);
        if (csv == null || csv.isBlank()) {
            return days;
        }
        for (String token : csv.split(",")) {
            String t = token.trim().toUpperCase();
            if (t.isEmpty()) continue;
            for (DayOfWeek d : DayOfWeek.values()) {
                if (d.name().startsWith(t)) {
                    days.add(d);
                    break;
                }
            }
        }
        return days;
    }

    /**
     * 休業日の設定を読む。{@code MM-DD}（毎年）と {@code YYYY-MM-DD}（その年だけ）を混在できる。
     * 盂蘭盆・年末年始のように毎年同じ日が休みになる期間は、曜日設定だけでは表現できない。
     *
     * <p>読めない値があっても起動は落とさない — 監視の設定ミスで業務システムが
     * 立ち上がらない方が高くつく。ただし黙って捨てると<b>休業日が営業日として鳴り続ける</b>ので、
     * 必ず warn に残す。</p>
     */
    private static void parseClosedDates(String csv, Set<LocalDate> dates, Set<MonthDay> monthDays) {
        if (csv == null || csv.isBlank()) {
            return;
        }
        for (String token : csv.split(",")) {
            String t = token.trim();
            if (t.isEmpty()) continue;
            try {
                if (t.length() == 5) {
                    monthDays.add(MonthDay.parse("--" + t));   // MM-DD（毎年）
                } else {
                    dates.add(LocalDate.parse(t));             // YYYY-MM-DD（その年だけ）
                }
            } catch (DateTimeParseException e) {
                log.warn("app.sync-health.closed-dates を解釈できません（この値は無視します）: {}", t);
            }
        }
    }

    // ================================================================
    // 営業時間判定
    // ================================================================

    /** 既定 月〜土 08:00〜17:00 JST。両端を含む（17:00 は営業時間内、17:01 は時間外） */
    public boolean isInBusinessHours(LocalDateTime now) {
        if (now == null) return false;
        if (!businessDays.contains(now.getDayOfWeek())) return false;
        LocalTime t = now.toLocalTime();
        return !t.isBefore(businessStart) && !t.isAfter(businessEnd);
    }

    /**
     * その日が営業日か（営業曜日 かつ 休業日でない）。<b>時刻は見ない</b>。
     *
     * <p>{@link #isInBusinessHours} と分けているのは、「営業日なのに伝票0件」の判定が
     * <b>終業後</b>に成立しなければならないため。営業時間内であることを条件にすると、
     * その判定ができる時刻が永久に来ない。</p>
     *
     * <p><b>消費者は2つ</b>: (1)「営業日なのに伝票0件」、(2) 同期ラグの適用可否
     * （{@code staleApplies} と range の当日行）。休業日の判定はこの述語にだけ入っており、
     * {@link #isInBusinessHours} は曜日と時刻しか見ない — 両方から呼ぶことで
     * 「盂蘭盆に地板起点のラグで鳴る」を塞ぐ。片方から外すと、詳細画面とトレンドで
     * 同じ日が違う色になる。</p>
     */
    public boolean isBusinessDay(LocalDate date) {
        if (date == null) return false;
        if (!businessDays.contains(date.getDayOfWeek())) return false;
        return !closedDates.contains(date) && !closedMonthDays.contains(MonthDay.from(date));
    }

    /**
     * 対象日の営業終了時刻を過ぎたか。過去日は当然終わっている。
     * 未来日は終わっていない（スナップショットは未来日を拒否するが、閲覧APIは素通りするため防御する）。
     */
    boolean isAfterBusinessEnd(LocalDate target, LocalDateTime now) {
        if (target == null || now == null) return false;
        LocalDate today = now.toLocalDate();
        if (target.isBefore(today)) return true;
        if (target.isAfter(today)) return false;
        return now.toLocalTime().isAfter(businessEnd);
    }

    // ================================================================
    // 日次レポート（ライブ計算）
    // ================================================================

    /** GET /sync-health?date= — 常にライブ計算（スナップショット表は読まない） */
    @Transactional(readOnly = true)
    public SyncHealthDTO.DayReport getDayReport(LocalDate date) {
        return computeDayReport(date, LocalDateTime.now(JST));
    }

    /** テスト用に「今」を注入できる本体 */
    SyncHealthDTO.DayReport computeDayReport(LocalDate date, LocalDateTime now) {
        LocalDate target = date != null ? date : now.toLocalDate();
        LocalDateTime from = target.atStartOfDay();
        LocalDateTime to = target.plusDays(1).atStartOfDay();
        LocalDateTime reservationCutoff = now.minusHours(SlipService.RESERVATION_EXPIRY_HOURS);
        boolean isToday = target.equals(now.toLocalDate());

        List<String> notes = new ArrayList<>();

        // ---- 件数の内訳 ----
        Map<String, Object> stats = syncHealthMapper.findDayStats(from, to);
        Integer minNo = intOf(stats, "min_no");
        Integer maxNo = intOf(stats, "max_no");
        int slipCount = intOrZero(stats, "slip_count");
        int vbaSyncedCount = intOrZero(stats, "vba_count");
        int webCreatedCount = Math.max(0, slipCount - vbaSyncedCount);
        LocalDateTime lastSlipAt = dateTimeOf(stats != null ? stats.get("last_slip_at") : null);
        LocalDate webPrimarySince = webPrimarySince();
        Map<String, Object> emergencyStats = syncHealthMapper.findEmergencyVbaWriteStats(from, to);
        int emergencyExcelWriteCount = intOrZero(emergencyStats, "emergency_count");
        LocalDateTime lastEmergencyExcelWriteAt = dateTimeOf(
                emergencyStats != null ? emergencyStats.get("last_emergency_at") : null);
        if (emergencyExcelWriteCount > 0) {
            notes.add(String.format(
                    "Web 日常運用への切替後、緊急用経路から Excel/VBA 書込みを %d 件受け入れました。"
                            + "二重入力ではないことを確認してください。最後の受信: %s",
                    emergencyExcelWriteCount,
                    lastEmergencyExcelWriteAt != null ? NOTE_TIME.format(lastEmergencyExcelWriteAt) : "—"));
        }

        // ---- 伝票番号ギャップ ----
        // 走査窓 = クラスタごとの [同号段の前日高水位 + 1, クラスタ最大番号]。
        // 当日の min から始めると「その日の末尾が丸ごと落ちた」ケースがどの日の窓にも
        // 入らず永久に見えなくなり、逆に [当日min, 当日max] の1本にすると
        // 号段の間の未採番領域（約4万番）を全部欠番と誤報する。
        int gapCount = 0;
        List<SyncHealthDTO.Gap> gaps = List.of();
        boolean scanSkipped = false;
        Integer scanFrom = null;
        Integer scanTo = null;
        if (minNo != null && maxNo != null) {
            List<Map<String, Object>> clusters = syncHealthMapper.findScanClusters(from, to, CLUSTER_GAP);
            if (clusters == null || clusters.isEmpty()) {
                // 当日伝票があるのにクラスタが1つも返らないことは無い（防御的分岐）。
                // 検査できていない以上、OK とは言わない。
                scanSkipped = true;
                notes.add("走査すべき伝票番号のクラスタを特定できませんでした。欠番検査は実行していません。");
            } else {
                long widest = 0;
                Integer widestFrom = null;
                Integer widestTo = null;
                List<String> clusterRanges = new ArrayList<>(clusters.size());
                boolean extended = false;
                for (Map<String, Object> c : clusters) {
                    Integer cFrom = intOf(c, "scan_from");
                    Integer cTo = intOf(c, "scan_to");
                    if (cFrom == null || cTo == null) continue;
                    scanFrom = scanFrom == null ? cFrom : Math.min(scanFrom, cFrom);
                    scanTo = scanTo == null ? cTo : Math.max(scanTo, cTo);
                    long width = (long) cTo - cFrom + 1;
                    if (width > widest) {
                        widest = width;
                        widestFrom = cFrom;
                        widestTo = cTo;
                    }
                    clusterRanges.add(cFrom + "〜" + cTo);
                    Integer cLo = intOf(c, "cluster_lo");
                    if (cLo != null && cFrom < cLo) {
                        extended = true;
                    }
                }
                if (widest > MAX_GAP_SCAN_RANGE) {
                    // 1つのクラスタだけで10万番を超える = 取引日の入力ミス等。
                    // generate_series を無制限に広げず、異常として報告する。
                    scanSkipped = true;
                    notes.add(String.format(
                            "走査すべき伝票番号の幅が異常です（%d〜%d = %d 番）。取引日の入力ミスで1枚だけ遠くに"
                            + "飛んでいる可能性があります。欠番検査は実行していません。",
                            widestFrom, widestTo, widest));
                } else if (gapFloorSlipNo > 0 && scanTo != null && scanTo < gapFloorSlipNo) {
                    // 運用起点が走査窓より上 = SQL の g.no >= gapFloor が窓の全番号を落とすので、
                    // 撃っても必ず 0 が返る。撃たずに「検査していない」として表に出す。
                    // 伝票番号を振り直した直後に、旧番号帯向けの起点が残っているとこの形になり、
                    // 放っておくと gapCount=0・status=OK が永久に出続ける（静かに死ぬ唯一の経路）。
                    scanSkipped = true;
                    notes.add(String.format(
                            "運用起点 %d 番が当日の走査窓（〜%d 番）より上にあるため、欠番検査は1番号も"
                            + "数えていません。伝票番号を振り直した場合は app.sync-health.gap-floor-slip-no を"
                            + "見直してください（振り直し後は 0 が正しい設定です）。", gapFloorSlipNo, scanTo));
                } else {
                    // 運用起点より前は「追跡不能な過去」として数えない。
                    // 走査範囲に食い込んでいる場合だけ、数字の食い違いを notes で明示する。
                    if (gapFloorSlipNo > 0 && scanFrom != null && scanFrom < gapFloorSlipNo) {
                        notes.add(String.format(
                                "伝票番号 %d 番より前は欠番として数えていません（運用起点）。"
                                + "同期ログが残っていない時期の空白は、取込漏れか元々の飛び番かを判定できないためです。",
                                gapFloorSlipNo));
                    }
                    gapCount = syncHealthMapper.countGapsClustered(from, to, reservationCutoff, CLUSTER_GAP, gapFloorSlipNo);
                    if (gapCount > 0) {
                        gaps = syncHealthMapper.findGapsClustered(
                                from, to, reservationCutoff, CLUSTER_GAP, gapFloorSlipNo, GAP_DETAIL_CAP);
                        if (gapCount > gaps.size()) {
                            notes.add(String.format("欠番明細は先頭 %d 件のみ表示しています（総数 %d 件）。",
                                    gaps.size(), gapCount));
                        }
                        notes.add("欠番 = 作廃伝票でも飛行中の予約でもない番号。"
                                + "MISSING は予約痕跡ごと消えている（取込漏れの疑いが濃い）、"
                                + "RECYCLED_OR_MISSING は期限切れ予約が残っており採番で再利用され得る。");
                    }
                    notes.add(String.format(
                            "検査範囲は当日の伝票番号を %d 個のクラスタ（%s）に分けて走査しています。"
                            + "クラスタ間のすき間（例: VBA経路の4万番台と Web 経路の9万番台の間）は"
                            + "一度も採番されていない領域のため、欠番には数えません。",
                            clusterRanges.size(), String.join(", ", clusterRanges)));
                    if (extended) {
                        notes.add("各クラスタの下端は同じ号段の前日までの最高番号の次まで広げています。"
                                + "前営業日の末尾で落ちた番号もこの窓で検出されます"
                                + "（落ちた日ではなく本日側に計上されます）。");
                    }
                }
            }
        } else {
            notes.add("対象日の伝票が0件のため、伝票番号ギャップの検査対象がありません。");
        }
        if (isToday) {
            notes.add("既知の限界: 最新日の<先端>で落ちた伝票は、より大きい番号が届くまで欠番として"
                    + "検出できません（窓の上端がその分だけ縮むため）。その範囲の唯一の合図は同期ラグです。");
        }

        // ---- 同期健全性 ----
        // 連携廃止後は vba_sync_logs に新しい ERROR 行が立たない。数字が 0 で凍るだけなら
        // 無害に見えるが、画面に「同期エラー 0」という<意味を失った数字>が残り続けるのが最悪。
        // 問い合わせごと止めて、DTO からも消す（前端はその旨を明示する）。
        Map<String, Object> errorStats =
                vbaChannelEnabled ? syncHealthMapper.findErrorStats(from, to) : null;
        int vbaErrorCount = intOrZero(errorStats, "unresolved_count");
        int vbaErrorRawCount = intOrZero(errorStats, "raw_count");
        if (vbaErrorRawCount > vbaErrorCount) {
            notes.add(String.format(
                    "VBA同期エラー %d 件のうち %d 件は同日中に同じ伝票番号で再送成功しているため、"
                    + "状態判定から除外しています。", vbaErrorRawCount, vbaErrorRawCount - vbaErrorCount));
        }

        // 表示用（staleMinutes / DTO.lastVbaSyncAt）。ERROR 以外の最新 = EXISTED を含む。
        LocalDateTime lastVbaSyncAt =
                vbaChannelEnabled ? syncHealthMapper.findLastSuccessfulSyncAt() : null;
        Integer staleMinutes = lastVbaSyncAt == null
                ? null
                : (int) Math.max(0, ChronoUnit.MINUTES.between(lastVbaSyncAt, now));
        // 信号測定を止めても、今日の書込み実績は運用確認のために明示する。
        int strayVbaSyncCount = 0;
        if (!vbaChannelEnabled) {
            notes.add("Excel(VBA)由来の健全性信号は測定していません（app.sync-health.vba-enabled=false）。"
                    + "最終同期・ハートビート・同期エラー・同期ラグは測定していません（画面にも出しません）。"
                    + "伝票番号の欠番、営業日0件、緊急時 Excel 書込みの受付は引き続き監視します。");
            // 過去日は歴史的事実なので塗り替えない。問うのは「今日この経路が生きていないか」だけ。
            if (isToday) {
                strayVbaSyncCount = syncHealthMapper.countVbaSyncLogsBetween(from, to);
                if (strayVbaSyncCount > 0) {
                    notes.add(String.format(
                            "VBA健全性信号を測定しない設定ですが、本日 Excel/VBA 書込みを %d 件受け入れました。"
                            + "緊急時利用か、二重入力でないことを確認してください。", strayVbaSyncCount));
                }
            }
        } else if (lastVbaSyncAt == null) {
            notes.add("VBA同期の成功実績がまだありません（同期ラグは判定に含めていません）。");
        }

        // ---- 同期ラグの基準に使う「書き込み実績」 ----
        // 判定に採るのは CREATED / UPDATED だけ。findLastSuccessfulSyncAt は「ERROR 以外」なので
        // EXISTED（同じ番号が既にある）も新しい時刻として返す。Excel の採番カウンタが巻き戻る/
        // 古いブックから復元されると push が全部 EXISTED になり、ERROR も新規伝票も無いまま
        // 基準だけが毎分更新されて、全信号が緑のまま1日ぶんの伝票が消える。
        // ここが永久 ALERT の震源だった。連携を止めるとこの時刻は廃止日で凍り、
        // 地板（対象日 08:00）が毎朝それを上書きして、Web 入力1枚で 60 分超＝ALERT になる。
        // 廃止時は null のままにして、下の lag 計算そのものに入らせない。
        LocalDateTime lastVbaWriteAt =
                vbaChannelEnabled ? syncHealthMapper.findLastWriteSyncAt() : null;
        if (vbaChannelEnabled && lastVbaWriteAt == null && lastVbaSyncAt != null) {
            notes.add("VBA同期の書き込み実績（CREATED/UPDATED）がまだありません。"
                    + "既存番号の再送(EXISTED)だけでは「Excel の伝票が届いている」証拠にならないため、"
                    + "同期ラグは判定に含めていません。");
        }

        // ---- ハートビート（V14/B3）— 表示専用に降格 ----
        // 読み取り系 VBA エンドポイント（vba-pull 等）の到達痕跡。<判定には一切使わない>。
        // Excel を開いて眺めるだけでこの時刻は進むため、基準に採ると
        // 「読めているが1枚も書けていない」日のラグを 0 に潰す＝取込全断そのものを消音する。
        // ハートビートは VBA の読み取り経路が打つ。連携を止めれば永久に更新されず、
        // 画面に「最終アクセス: 384日前」が増え続けるだけになる。問い合わせごと止める。
        LocalDateTime lastVbaHeartbeatAt =
                vbaChannelEnabled ? syncHealthMapper.findVbaHeartbeatAt() : null;
        Integer heartbeatMinutes = lastVbaHeartbeatAt == null
                ? null
                : (int) Math.max(0, ChronoUnit.MINUTES.between(lastVbaHeartbeatAt, now));

        // 同期ラグ = 「当日の業務は進んでいるのに VBA 経路からの最後の<書き込み>はどれだけ古いか」。
        // now との差ではないので、土曜終業→月曜朝に営業時間が始まっただけでは絶対に鳴らない。
        //
        // 基準には<対象日の営業開始時刻>を地板として噛ませる。前営業日の実績をそのまま基準にすると、
        // Excel が本日1枚も送って来なくても「昨日の続き」に見えてラグが伸びない
        // （＝2026-07-28〜30 の3営業日・284枚を3日間緑にした形）。
        // 地板は必ず<target の日付>で作る（now の日付ではない）。過去日の再検査で
        // 今日の 08:00 を持ち込むと、過去日のラグが本日基準に化ける。
        LocalDateTime businessStartOfTarget = target.atTime(businessStart);
        boolean lagBaselineIsFloor = false;
        Integer syncLagMinutes = null;
        // null 守卫は地板より<前>に置く。「書き込み実績が無ければ地板に退く」と書くと、
        // 同期実績が一度も無い環境で毎朝ラグが立って鳴り始める。
        if (lastVbaWriteAt != null && lastSlipAt != null) {
            LocalDateTime lagBaseline = lastVbaWriteAt;
            if (businessStartOfTarget.isAfter(lagBaseline)) {
                lagBaseline = businessStartOfTarget;
                lagBaselineIsFloor = true;
            }
            syncLagMinutes = (int) Math.max(0, ChronoUnit.MINUTES.between(lagBaseline, lastSlipAt));
        }

        boolean inBusinessHours = isInBusinessHours(now);
        // 休業日（盂蘭盆・年末年始）は曜日では表せないので isInBusinessHours では弾けない。
        // ここで弾かないと、誰も居ない盆休みに事務員が1枚 Web 入力しただけで
        // 地板ぶんのラグ（数時間）が立って ALERT が飛ぶ。
        boolean staleApplies =
                isToday && inBusinessHours && isBusinessDay(target) && syncLagMinutes != null;
        if (!isToday && syncLagMinutes != null) {
            notes.add("対象日は本日ではないため、同期ラグ(syncLagMinutes)は状態判定に含めていません。");
        }
        if (isToday && lastSlipAt == null) {
            notes.add("本日の伝票がまだ0件のため、同期ラグは測定できません（朝一番・閑散日を"
                    + "誤って赤くしないための意図的な仕様）。");
        }
        if (isToday && inBusinessHours && !isBusinessDay(target) && syncLagMinutes != null) {
            notes.add("この日は休業日として設定されているため、同期ラグは状態判定に含めていません"
                    + "（値は表示用に返します）。");
        }
        if (lagBaselineIsFloor && syncLagMinutes != null) {
            notes.add("同期ラグの基準は " + businessStartOfTarget + "（営業開始時刻の地板）です。"
                    + "VBA同期の書き込み実績(CREATED/UPDATED)がそれより古い＝この日はまだ1枚も"
                    + "Excel から届いていません。地板起点のラグは WARN では鳴らさず ALERT だけで鳴らします"
                    + "（始業直後の Web 入力1枚で毎朝鳴るのを避けるため）。");
        }
        if (vbaChannelEnabled) {
            if (lastVbaHeartbeatAt == null) {
                notes.add("staleMinutes（最終同期からの経過分）とハートビート(V14)は表示専用です。"
                        + "VBA読み取り経路のハートビートはまだ1件も記録されていません"
                        + "（VBA側の定期プルタイマーは未起動 — StartWebPull を呼ぶ箇所が無く "
                        + "Workbook_Open() が空のため）。"
                        + "いずれも同期ラグの判定には使いません。");
            } else {
                notes.add("staleMinutes（最終同期からの経過分）とハートビート(V14)は表示専用です。"
                        + "ハートビートは " + lastVbaHeartbeatAt + " に記録されていますが、"
                        + "VBA側の定期プルタイマーは未起動のため、この痕跡は"
                        + "ユーザー操作起点のアクセスであって定期的な鼓動ではありません"
                        + "（定期プルを有効にするかはVBA側の判断 — 現在は開発凍結中）。"
                        + "Excel を開いて眺めるだけで新しくなるため、同期ラグの判定には使いません。");
            }
        }

        // ---- 営業日なのに伝票が1件も無い ----
        // 欠番検査は「当日に番号が1つ以上届いている」ことが前提なので、0件の日は
        // 検査に通ったのではなく検査が成立していない。同期ラグも測れず（lastSlipAt=null）、
        // VBA が一度も POST して来ないので同期エラー行も立たない。3つの信号が同時に
        // ゼロになるのは最も重い障害のときだけ — だから件数そのものを信号にする。
        boolean zeroSlipBusinessDay =
                slipCount == 0 && isBusinessDay(target) && isAfterBusinessEnd(target, now);
        if (zeroSlipBusinessDay) {
            notes.add("営業日ですが、この日の伝票が1件も Web に届いていません（0件）。"
                    + "まず Excel 側にこの日の伝票があるかを確認してください。"
                    + "Excel にあるのに Web に無い場合は、Excel を開いている PC が起動しているか・"
                    + "ブックが開いたままかを見てください（自動送信が止まっても Excel 側には何も表示されません）。");
        }

        // 運用起点が当日の走査窓より<上>にある = 窓の中の番号を1つも数えていない。
        // 上線で伝票番号を任意の整数から振り直すと、旧番号帯向けの gap-floor がそのまま残り、
        // gapCount=0・status=OK が永久に出る（＝欠番検出が静かに死ぬ唯一の経路）。
        // 検査できていないことを scanSkipped と同じ扱いで表に出す。
        String status = computeStatus(gapCount, vbaErrorCount, syncLagMinutes, staleApplies,
                zeroSlipBusinessDay, lagBaselineIsFloor);
        if (scanSkipped && "OK".equals(status)) {
            // 検査できていないのに OK と言わない
            status = "WARN";
        }
        if (strayVbaSyncCount > 0 && "OK".equals(status)) {
            // 信号測定を止めた日でも、実際の書込みがあれば緑にはしない。
            status = "WARN";
        }
        if (emergencyExcelWriteCount > 0 && "OK".equals(status)) {
            status = "WARN";
        }

        if (slipCount > 0 && vbaChannelEnabled) {
            notes.add("件数の内訳は近似です: slips に由来列は無く、vba_sync_logs の CREATED 実績のみを"
                    + "VBA経路として数えています（同期ログが失われた分は Web 経路側に寄ります）。");
        }

        return SyncHealthDTO.DayReport.builder()
                .businessDate(target)
                .generatedAt(now)
                .status(status)
                .slipNoMin(minNo)
                .slipNoMax(maxNo)
                .scanFrom(scanSkipped ? null : scanFrom)
                .scanTo(scanSkipped ? null : scanTo)
                .scanSkipped(scanSkipped)
                .gapCount(gapCount)
                .gaps(gaps)
                .vbaSyncedCount(vbaSyncedCount)
                .webCreatedCount(webCreatedCount)
                .vbaErrorCount(vbaErrorCount)
                .vbaErrorRawCount(vbaErrorRawCount)
                .lastVbaSyncAt(lastVbaSyncAt)
                .staleMinutes(staleMinutes)
                .lastVbaHeartbeatAt(lastVbaHeartbeatAt)
                .heartbeatMinutes(heartbeatMinutes)
                .lastSlipAt(lastSlipAt)
                .syncLagMinutes(syncLagMinutes)
                .staleWarnMinutes(staleWarnMinutes)
                .staleAlertMinutes(staleAlertMinutes)
                .inBusinessHours(inBusinessHours)
                .zeroSlipBusinessDay(zeroSlipBusinessDay)
                // 前端はこのフラグ1つで VBA 専用の表示（最終同期・ハートビート・同期エラー）を
                // 落とし、「Excel 連携は使用していません」に差し替える。数字だけ残さない。
                .vbaChannelRetired(!vbaChannelEnabled)
                .webPrimarySince(webPrimarySince)
                .emergencyExcelWriteCount(emergencyExcelWriteCount)
                .lastEmergencyExcelWriteAt(lastEmergencyExcelWriteAt)
                // 前端も同じ数字から独立に色を決めるので、段を飛ばす条件を渡さないと
                // 「ピルは緑・カードは琥珀」になる（computeStatus の javadoc 参照）
                .lagBaselineIsFloor(lagBaselineIsFloor)
                .notes(notes)
                .build();
    }

    /**
     * 状態判定。
     * ALERT: 同期ラグが有効 かつ alert 分超
     * WARN : 未解消の同期エラーあり or （同期ラグが有効 かつ<b>実績起点</b>で warn 分超）
     *        or 営業日なのに終業後まで伝票0件
     * 営業時間外・過去日・<b>休業日</b>ではラグで鳴らさない（staleApplies=false で表現）。
     *
     * <h2>欠番は状態に影響させない（2026-08-14 大王の裁定）</h2>
     * <p>以前は「欠番が1件でもあれば ALERT」だった。本番の実測でこれを外した:</p>
     * <ul>
     *   <li>直近14営業日のうち <b>12日（86%）が ALERT</b></li>
     *   <li>報告した欠番は延べ <b>60件、そのうち後から埋まったものは 0件</b>
     *       — この期間の的中率はゼロ</li>
     *   <li>さらに致命的なこと: <b>2026-07-28〜30 に取込が丸ごと止まり 284枚が
     *       届かなかったとき、欠番検出は何も鳴らせなかった</b>（画面は3日間緑）。
     *       走査窓は当日の伝票番号から引くため、1枚も届かない日は
     *       検査そのものが成立しない（このクラスの javadoc「営業日に伝票0件」節）</li>
     * </ul>
     * <p>つまり 86% の日に鳴り、当たったことがなく、<b>本来の目的だった最悪の事故には
     * 原理的に反応できない</b>警報だった。常時鳴っている警報は警報ではない —
     * 真に危ない日も昨日と同じ顔になる。</p>
     *
     * <p><b>欠番そのものが無害だと判断した根拠</b>（大王の裁定）: 伝票が Excel にあって
     * Web に無ければ、紙は出て現金は渡っている（印刷＝支払い済み）ので、Web の出納帳残高が
     * 実際の手元現金より多くなり、<b>日次の現金照合で必ず差額として出る</b>。
     * 現金照合のほうが上位の番人であり、欠番検査はその劣化した影でしかない。
     * （唯一の穴は当日現金が動かない月結・振込だが、本番の伝票はほぼ全部 CASH）</p>
     *
     * <p><b>戻すな。</b> 「安全側に倒す」つもりで gapCount を ALERT に戻すと、
     * 上の 86% がそのまま返ってきて、同期ラグ ALERT と 0件 WARN が
     * 常時赤の中に埋もれる。欠番は {@code gapCount}/{@code gaps} として
     * 引き続き画面に出しており、情報は失われていない。</p>
     *
     * <p><b>{@code lagBaselineIsFloor} — 地板起点のラグは WARN 段を飛ばす。</b>
     * ラグの基準が実際の同期実績ではなく「対象日の営業開始時刻」だった場合、
     * そのラグは<u>始業から最後の伝票までの経過時間</u>であって、分子も分母も
     * 次の伝票/推送が来るまで定数である（＝時間が経っても減らないし、増えもしない）。
     * したがって月曜 08:00 の地板 + 08:35 の Web 入力1枚だけで 35 分 &gt; warn(30) に達し、
     * 20分間隔のポーリングが毎回同じ値で命中する。WARN も ALERT も同じく
     * メール + LINE に乗る（{@code maybeNotify}）ので、クールダウン(120分)ぶんに
     * 間引かれた通知が<b>毎週月曜に飛ぶ</b>。それを避けるため、地板起点のときは
     * ALERT 段（alert 分超）だけ残す。09:15 まで Excel が沈黙していれば 75 &gt; 60 で
     * ALERT になるので、本物の取込全断は取り逃がさない。
     * 代償: その日の伝票が始業直後の1枚きりだとラグが凍結して ALERT 段に届かない。</p>
     *
     * <p>{@code zeroSlipBusinessDay} を欠番と同じ ALERT に上げないのは、
     * 「取込が丸ごと止まった日」と「本当に1台も来なかった日」を Web 側だけでは
     * 区別できないため。断定できないものを赤にすると赤が信用されなくなる。
     * WARN でも通知経路には乗るので、緑のまま見過ごされることはない。</p>
     *
     * <p>この述語は日次詳細と期間(range)の<b>両方</b>から呼ぶ。片方だけに書くと
     * 同じ日がトレンドでは緑・詳細では注意になり、1画面に2つの状態が並ぶ。
     * {@code lagBaselineIsFloor} も両方から同じ口径で渡すこと。</p>
     */
    String computeStatus(int gapCount, int vbaErrorCount, Integer syncLagMinutes, boolean staleApplies,
                         boolean zeroSlipBusinessDay, boolean lagBaselineIsFloor) {
        // 欠番は状態に影響させない（上の javadoc の実測を参照）。
        // gapCount は呼び出し側が画面・スナップショットへそのまま渡している。
        boolean staleAlert = staleApplies && syncLagMinutes > staleAlertMinutes;
        if (staleAlert) {
            return "ALERT";
        }
        boolean staleWarn = staleApplies && !lagBaselineIsFloor && syncLagMinutes > staleWarnMinutes;
        if (vbaErrorCount > 0 || staleWarn || zeroSlipBusinessDay) {
            return "WARN";
        }
        return "OK";
    }

    // ================================================================
    // スナップショット（冪等 UPSERT）
    // ================================================================

    /** POST /sync-health/snapshot — 再計算して1営業日1行で保存し、同じ形を返す */
    @Transactional
    public SyncHealthDTO.DayReport takeSnapshot(LocalDate date) {
        LocalDateTime now = LocalDateTime.now(JST);
        LocalDate target = date != null ? date : now.toLocalDate();
        validateSnapshotDate(target, now.toLocalDate());
        SyncHealthDTO.DayReport report = computeDayReport(target, now);
        persist(report);
        if (!"OK".equals(report.getStatus())) {
            log.warn("同期健全性: {} は {} です（欠番={} 件, VBA同期エラー={} 件, 同期ラグ={} 分）。"
                            + "Excel 側の伝票が Web に届いていない可能性があります。",
                    report.getBusinessDate(), report.getStatus(), report.getGapCount(),
                    report.getVbaErrorCount(), report.getSyncLagMinutes());
        }
        return report;
    }

    /**
     * スナップショット対象日の妥当性。年 0202 / 9999 のような打ち間違いで
     * 永久に残る行を作らせない（sync_health_snapshots は1営業日1行で消えない）。
     */
    void validateSnapshotDate(LocalDate target, LocalDate today) {
        LocalDate oldest = today.minusYears(SNAPSHOT_MAX_AGE_YEARS);
        if (target.isAfter(today)) {
            throw new IllegalArgumentException(String.format(
                    "未来日のスナップショットは取得できません: %s（本日は %s）", target, today));
        }
        if (target.isBefore(oldest)) {
            throw new IllegalArgumentException(String.format(
                    "スナップショットの対象日が古すぎます: %s（%s 以降を指定してください）", target, oldest));
        }
    }

    private void persist(SyncHealthDTO.DayReport report) {
        List<SyncHealthDTO.Gap> gaps = report.getGaps() != null ? report.getGaps() : List.<SyncHealthDTO.Gap>of();
        List<SyncHealthDTO.Gap> stored = gaps.size() > GAP_NUMBERS_CAP
                ? gaps.subList(0, GAP_NUMBERS_CAP)
                : gaps;
        String gapNumbers = stored.isEmpty()
                ? null
                : stored.stream().map(g -> String.valueOf(g.getSlipNo())).collect(Collectors.joining(","));

        List<String> notes = new ArrayList<>(report.getNotes() != null ? report.getNotes() : List.of());
        if (report.getGapCount() > stored.size()) {
            notes.add(String.format("gap_numbers は先頭 %d 件のみ保存しています（総数 %d 件）。",
                    stored.size(), report.getGapCount()));
        }

        snapshotMapper.upsert(SyncHealthSnapshot.builder()
                .businessDate(report.getBusinessDate())
                .generatedAt(report.getGeneratedAt())
                .slipNoMin(report.getSlipNoMin())
                .slipNoMax(report.getSlipNoMax())
                .scanFrom(report.getScanFrom())
                .scanTo(report.getScanTo())
                .scanSkipped(report.isScanSkipped())
                .gapCount(report.getGapCount())
                .gapNumbers(gapNumbers)
                .vbaSyncedCount(report.getVbaSyncedCount())
                .webCreatedCount(report.getWebCreatedCount())
                .vbaErrorCount(report.getVbaErrorCount())
                .lastVbaSyncAt(report.getLastVbaSyncAt())
                .staleMinutes(report.getStaleMinutes())
                .syncLagMinutes(report.getSyncLagMinutes())
                .status(report.getStatus())
                .notes(notes.isEmpty() ? null : String.join("\n", notes))
                .build());
    }

    // ================================================================
    // 範囲（履歴）
    // ================================================================

    /**
     * GET /sync-health/range — <b>常にライブ再計算</b>して返す。
     *
     * <p>以前は保存済みスナップショットがある日はそれを優先していたため、
     * 同じ日がトレンドでは（23:30 に凍結された）ALERT、詳細画面では（今の真実の）OK と、
     * 1画面に2つの状態が何の断りもなく並び得た。範囲の集計SQLは元々
     * 期間全体に対して撃たれており（スナップショットを使っても本数は変わらない）、
     * 凍結には性能上の利点が無い。よってスナップショットは<b>監査証跡</b>に降格し、
     * 各行には {@code fromSnapshot=false} と、その日のスナップショットが
     * 保存された時刻 {@code snapshotAt} を添える。</p>
     *
     * <p>SQL は日数に依存せず3本（内訳・欠番・エラー）。</p>
     */
    @Transactional(readOnly = true)
    public List<SyncHealthDTO.DaySummary> getRange(LocalDate from, LocalDate to) {
        return computeRange(from, to, LocalDateTime.now(JST));
    }

    List<SyncHealthDTO.DaySummary> computeRange(LocalDate from, LocalDate to, LocalDateTime now) {
        if (from == null || to == null) {
            throw new IllegalArgumentException("from と to は必須です（YYYY-MM-DD）");
        }
        if (from.isAfter(to)) {
            throw new IllegalArgumentException("from は to 以前の日付を指定してください");
        }
        long days = ChronoUnit.DAYS.between(from, to) + 1;
        if (days > MAX_RANGE_DAYS) {
            throw new IllegalArgumentException(String.format(
                    "期間が長すぎます（%d日）。%d日以内で指定してください。", days, MAX_RANGE_DAYS));
        }

        Map<LocalDate, SyncHealthSnapshot> snapshots = new HashMap<>();
        for (SyncHealthSnapshot s : snapshotMapper.findByDateRange(from, to)) {
            if (s.getBusinessDate() != null) {
                snapshots.put(s.getBusinessDate(), s);
            }
        }

        LocalDateTime dtFrom = from.atStartOfDay();
        LocalDateTime dtTo = to.plusDays(1).atStartOfDay();
        LocalDateTime reservationCutoff = now.minusHours(SlipService.RESERVATION_EXPIRY_HOURS);

        Map<LocalDate, Map<String, Object>> statsByDay =
                indexByDate(syncHealthMapper.findRangeStats(dtFrom, dtTo, CLUSTER_GAP));
        Map<LocalDate, Map<String, Object>> gapsByDay = indexByDate(
                syncHealthMapper.countGapsByDay(dtFrom, dtTo, reservationCutoff, CLUSTER_GAP,
                        MAX_GAP_SCAN_RANGE, gapFloorSlipNo));
        // 連携廃止後は ERROR 行が増えない。撃たずに空にする（日次詳細と同じ口径）。
        Map<LocalDate, Map<String, Object>> errorsByDay = vbaChannelEnabled
                ? indexByDate(syncHealthMapper.findErrorStatsByDay(dtFrom, dtTo))
                : Map.of();

        // 当日行だけは詳細画面と同じ同期ラグ判定を適用する（1画面で2つの状態を出さない）。
        // 期間に本日が含まれ、かつ営業時間内のときだけ1本追加で引く。
        LocalDate today = now.toLocalDate();
        // 連携廃止後はラグを一切測らない（詳細画面の staleApplies と同じ口径 — ここだけ残すと
        // トレンドの当日行だけが毎日赤くなる）。
        boolean lagApplies = vbaChannelEnabled
                && isInBusinessHours(now) && !from.isAfter(today) && !to.isBefore(today);
        // 詳細画面と同じ基準 — <書き込み実績(CREATED/UPDATED)だけ>。
        // ハートビートは表示専用で判定には使わない（Excel を開いて眺めるだけで進む値を
        // 基準にすると、取込が全断している日ほどラグが消える）。
        // ここだけ基準がずれると、同じ日がトレンドと詳細で違う色になる。
        LocalDateTime lastVbaWriteAt = lagApplies ? syncHealthMapper.findLastWriteSyncAt() : null;

        List<SyncHealthDTO.DaySummary> result = new ArrayList<>((int) days);
        for (LocalDate d = from; !d.isAfter(to); d = d.plusDays(1)) {
            Map<String, Object> stat = statsByDay.get(d);
            int slipCount = intOrZero(stat, "slip_count");
            int vbaSynced = intOrZero(stat, "vba_count");
            int gapCount = intOrZero(gapsByDay.get(d), "gap_count");
            int errorCount = intOrZero(errorsByDay.get(d), "unresolved_count");

            // 走査省略の判定は日次詳細と同一（クラスタ単位の幅の上限）。
            // countGapsByDay は同じ条件でクラスタごと除外するため、両エンドポイントの結論は必ず一致する。
            // 窓の下端がクラスタ上端を超えることは分簇後は起こり得ないが、防御として残す。
            boolean scanSkipped = false;
            Integer maxClusterWidth = intOf(stat, "max_cluster_width");
            Integer scanFrom = intOf(stat, "scan_from");
            Integer scanTo = intOf(stat, "scan_to");
            if (maxClusterWidth != null) {
                scanSkipped = maxClusterWidth > MAX_GAP_SCAN_RANGE;
            }
            if (!scanSkipped && scanFrom != null && scanTo != null && scanFrom > scanTo) {
                scanSkipped = true;
            }
            // 運用起点が走査窓より上 = 1番号も数えていない（日次詳細と同じ口径）。
            if (!scanSkipped && gapFloorSlipNo > 0 && scanTo != null && scanTo < gapFloorSlipNo) {
                scanSkipped = true;
            }

            Integer syncLagMinutes = null;
            boolean lagBaselineIsFloor = false;
            if (lastVbaWriteAt != null && today.equals(d)) {
                LocalDateTime lastSlipAt = dateTimeOf(stat != null ? stat.get("last_slip_at") : null);
                if (lastSlipAt != null) {
                    // 詳細画面と同じ地板（対象日の営業開始時刻）を噛ませる。
                    // 地板の計算はここ（lagApplies が真で、かつ当日行のとき）だけ — 上に上げない。
                    LocalDateTime lagBaseline = lastVbaWriteAt;
                    LocalDateTime businessStartOfDay = d.atTime(businessStart);
                    if (businessStartOfDay.isAfter(lagBaseline)) {
                        lagBaseline = businessStartOfDay;
                        lagBaselineIsFloor = true;
                    }
                    syncLagMinutes = (int) Math.max(0,
                            ChronoUnit.MINUTES.between(lagBaseline, lastSlipAt));
                }
            }
            // 「営業日なのに終業後まで0件」も詳細画面と同じ述語で判定する。
            // ここを省くと、同じ日がトレンドでは緑・詳細では注意という自己矛盾になる。
            boolean zeroSlipBusinessDay =
                    slipCount == 0 && isBusinessDay(d) && isAfterBusinessEnd(d, now);
            // 休業日はラグで鳴らさない（詳細画面の staleApplies と同じ口径）。
            String status = computeStatus(gapCount, errorCount, syncLagMinutes,
                    syncLagMinutes != null && isBusinessDay(d), zeroSlipBusinessDay,
                    lagBaselineIsFloor);
            if (scanSkipped && "OK".equals(status)) {
                status = "WARN";
            }

            SyncHealthSnapshot snap = snapshots.get(d);
            result.add(SyncHealthDTO.DaySummary.builder()
                    .businessDate(d)
                    .status(status)
                    .gapCount(gapCount)
                    .vbaSyncedCount(vbaSynced)
                    .webCreatedCount(Math.max(0, slipCount - vbaSynced))
                    .vbaErrorCount(errorCount)
                    .fromSnapshot(false)
                    .snapshotAt(snap != null ? snap.getGeneratedAt() : null)
                    .scanSkipped(scanSkipped)
                    .build());
        }
        return result;
    }

    // ================================================================
    // ダッシュボード用サマリ
    // ================================================================

    /** GET /sync-health/summary — バッジ用の軽い集計 */
    @Transactional(readOnly = true)
    public SyncHealthDTO.Summary getSummary() {
        return computeSummary(LocalDateTime.now(JST));
    }

    /**
     * バッジ用サマリ。
     *
     * <p>{@code unresolvedAlertDays} は<b>今この瞬間の再計算</b>で数える。
     * 以前は {@code sync_health_snapshots} の status='ALERT' 行を数えていたため、
     * 欠番の原因を直しても（過去日を再計算する経路が存在しないので）
     * バッジが30日間消えなかった。範囲の集計SQLは日数に依存せず3本なので、
     * 30日ぶんをライブで数えても往復回数は増えない。</p>
     */
    SyncHealthDTO.Summary computeSummary(LocalDateTime now) {
        LocalDate today = now.toLocalDate();
        SyncHealthDTO.DayReport todayReport = computeDayReport(today, now);

        int alertDays = 0;
        for (SyncHealthDTO.DaySummary s : computeRange(today.minusDays(ALERT_LOOKBACK_DAYS), today, now)) {
            // 当日だけは鮮度も加味した詳細側の判定を採る（1画面で2つの状態を出さない）
            String status = today.equals(s.getBusinessDate()) ? todayReport.getStatus() : s.getStatus();
            if ("ALERT".equals(status)) {
                alertDays++;
            }
        }

        return SyncHealthDTO.Summary.builder()
                .todayStatus(todayReport.getStatus())
                .todayGapCount(todayReport.getGapCount())
                .staleMinutes(todayReport.getStaleMinutes())
                .inBusinessHours(todayReport.isInBusinessHours())
                .unresolvedAlertDays(alertDays)
                // ダッシュボードのバナーも「Excel から Web へ届いていない伝票が…」と
                // 言い続けてはいけない。同じフラグで文言を切り替える。
                .vbaChannelRetired(todayReport.isVbaChannelRetired())
                .webPrimarySince(todayReport.getWebPrimarySince())
                .emergencyExcelWriteCount(todayReport.getEmergencyExcelWriteCount())
                .lastEmergencyExcelWriteAt(todayReport.getLastEmergencyExcelWriteAt())
                .build();
    }

    private LocalDate webPrimarySince() {
        if (companySettingsMapper == null) return null;
        try {
            return companySettingsMapper.selectList(null).stream()
                    .map(CompanySettings::getWebPrimarySince)
                    .filter(java.util.Objects::nonNull)
                    .findFirst()
                    .orElse(null);
        } catch (Exception unavailable) {
            log.warn("Web 主系统切替日を取得できません。同期健全性は切替前として表示します: {}",
                    unavailable.getMessage());
            return null;
        }
    }

    // ================================================================
    // 夜間ジョブ
    // ================================================================

    /**
     * 毎日 23:30 (Asia/Tokyo) に当日のスナップショットを保存する。
     * スケジューリング基盤は既存（{@code @EnableScheduling} は
     * {@code ScrapMetalApplication} に既にある）。
     * {@code app.sync-health.scheduled.enabled=false} で停止できる。
     *
     * <p>スナップショットは監査証跡（その夜に何が見えていたか）であって、
     * 画面の権威ではない。range も summary も常にライブ再計算する。</p>
     */
    @Scheduled(cron = "${app.sync-health.scheduled.cron:0 30 23 * * *}", zone = "Asia/Tokyo")
    public void nightlySnapshot() {
        if (!scheduledEnabled) {
            log.debug("同期健全性の夜間スナップショットは無効化されています");
            return;
        }
        try {
            SyncHealthDTO.DayReport report = takeSnapshot(LocalDate.now(JST));
            log.info("同期健全性スナップショット完了: {} status={} gaps={} scan=[{}..{}] vba={} web={}",
                    report.getBusinessDate(), report.getStatus(), report.getGapCount(),
                    report.getScanFrom(), report.getScanTo(),
                    report.getVbaSyncedCount(), report.getWebCreatedCount());
            // 非OKなら通知（V14/B2）。ただし 23:30 は全員が帰った約7時間後なので、
            // 実際に伝票を救えるのは下の営業時間ポーリングの方である。
            // ここは「翌朝までに気付ける」ための最終防衛線。
            maybeNotify(report, LocalDateTime.now(JST));
        } catch (Exception e) {
            log.error("同期健全性スナップショットに失敗しました", e);
        }
    }

    /**
     * 営業時間内の定期チェック（V14/B2）— 既定20分間隔。
     *
     * <p><b>なぜ夜間ジョブだけでは足りないか。</b> 23:30 のスナップショットは
     * 全員が帰った約7時間後に走る。そこで欠番に気付いても、その日の伝票を
     * 現場で拾い直すことはもうできない（Excel を開いている人がいない）。
     * 「Excel にはあるが Web に無い」を<b>その日のうちに</b>救えるのは
     * 営業時間内に鳴らす経路だけである。</p>
     *
     * <p>営業時間外は何もしない（{@code isInBusinessHours} は日次判定と同じ述語を使う —
     * しきい値の口径をここで二重定義しない）。{@code app.sync-health.alert-poll.enabled=false}
     * で停止できる。</p>
     *
     * <p>スナップショットも同時に更新する（{@code takeSnapshot}）: 通知の重複抑止は
     * {@code sync_health_snapshots} の1行に刻むので、行が無いと履歴を書けないため。
     * 夜間ジョブは 23:30 に同じ行を最終状態で上書きする。</p>
     */
    @Scheduled(cron = "${app.sync-health.alert-poll.cron:0 0/20 * * * *}", zone = "Asia/Tokyo")
    public void businessHoursAlertPoll() {
        if (!alertPollEnabled) {
            log.debug("同期健全性の営業時間ポーリングは無効化されています");
            return;
        }
        LocalDateTime now = LocalDateTime.now(JST);
        if (!isInBusinessHours(now)) {
            return;
        }
        try {
            SyncHealthDTO.DayReport report = takeSnapshot(now.toLocalDate());
            maybeNotify(report, now);
        } catch (Exception e) {
            log.error("同期健全性の営業時間チェックに失敗しました", e);
        }
    }

    // ================================================================
    // 通知（V14/B2）— 重複抑止つき
    // ================================================================

    /**
     * 非OKなら通知する。<b>重複抑止は必須</b>: 20分間隔のポーリングで同じ欠番のたびに
     * LINE を投げると、3件目あたりでグループがミュートされ F5 全体が無力化する。
     *
     * <p>通知の失敗は絶対に呼び出し元（スケジュールジョブ）へ伝播させない。
     * 通知が飛ばなかったこと自体は log.warn に残す。</p>
     */
    void maybeNotify(SyncHealthDTO.DayReport report, LocalDateTime now) {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("同期健全性の警報")) return;
        if (report == null || "OK".equals(report.getStatus())) {
            return;
        }
        try {
            SyncHealthSnapshot previous = snapshotMapper.findByBusinessDate(report.getBusinessDate());
            if (!shouldNotify(previous, report.getStatus(), now)) {
                log.debug("同期健全性アラートは抑止しました（{} {} — 前回通知 {} {}）",
                        report.getBusinessDate(), report.getStatus(),
                        previous != null ? previous.getNotifiedStatus() : null,
                        previous != null ? previous.getNotifiedAt() : null);
                return;
            }
            notificationService.notifySyncHealthAlert(report);
            snapshotMapper.markNotified(report.getBusinessDate(), report.getStatus(), now);
            log.info("同期健全性アラートを通知しました: {} {}（欠番={} 件）",
                    report.getBusinessDate(), report.getStatus(), report.getGapCount());
        } catch (Exception e) {
            // 監視の通知がスケジュールジョブを落とすことは絶対にしない
            log.warn("同期健全性アラート通知に失敗しました（検査結果は保存済み）: {}", e.getMessage());
        }
    }

    /**
     * 通知するか。以下のいずれかで鳴らす:
     * <ol>
     *   <li>この業務日についてまだ一度も通知していない（行が無い、または notified_at が NULL）</li>
     *   <li><b>前回通知した状態より悪化した</b>（WARN で通知した日が ALERT になった 等）
     *       — 悪化はクールダウンを無視する。握り潰すと「もっと酷くなったこと」が伝わらない。</li>
     *   <li>前回通知から {@code alertCooldownMinutes} を超えた（＝まだ直っていないことの再掲）</li>
     * </ol>
     *
     * <p>逆に鳴らさないのは「同じ状態がクールダウン内で続いている」場合だけ。
     * 一度 ALERT を通知した日がその後 OK に戻り、また ALERT になった場合は
     * 「前回通知した状態(ALERT)より悪化していない」ためクールダウンに従う
     * — 同じ欠番の再検出で二重に鳴らさないための意図的な仕様。</p>
     */
    boolean shouldNotify(SyncHealthSnapshot previous, String status, LocalDateTime now) {
        if (previous == null || previous.getNotifiedAt() == null) {
            return true;
        }
        if (severity(status) > severity(previous.getNotifiedStatus())) {
            return true;
        }
        return previous.getNotifiedAt().isBefore(now.minusMinutes(alertCooldownMinutes));
    }

    // ================================================================
    // ヘルパー
    // ================================================================

    private static Map<LocalDate, Map<String, Object>> indexByDate(List<Map<String, Object>> rows) {
        Map<LocalDate, Map<String, Object>> indexed = new LinkedHashMap<>();
        if (rows == null) return indexed;
        for (Map<String, Object> row : rows) {
            LocalDate d = dateOf(row.get("biz_date"));
            if (d != null) {
                indexed.put(d, row);
            }
        }
        return indexed;
    }

    private static LocalDate dateOf(Object value) {
        if (value == null) return null;
        if (value instanceof LocalDate d) return d;
        if (value instanceof java.sql.Date d) return d.toLocalDate();
        if (value instanceof java.sql.Timestamp ts) return ts.toLocalDateTime().toLocalDate();
        if (value instanceof LocalDateTime dt) return dt.toLocalDate();
        return null;
    }

    private static LocalDateTime dateTimeOf(Object value) {
        if (value == null) return null;
        if (value instanceof LocalDateTime dt) return dt;
        if (value instanceof java.sql.Timestamp ts) return ts.toLocalDateTime();
        if (value instanceof java.sql.Date d) return d.toLocalDate().atStartOfDay();
        if (value instanceof LocalDate d) return d.atStartOfDay();
        return null;
    }

    private static Integer intOf(Map<String, Object> row, String key) {
        if (row == null) return null;
        Object v = row.get(key);
        return v instanceof Number n ? n.intValue() : null;
    }

    private static int intOrZero(Map<String, Object> row, String key) {
        Integer v = intOf(row, key);
        return v != null ? v : 0;
    }

    /** 設定確認用（テスト・ログ） */
    List<DayOfWeek> configuredBusinessDays() {
        return Arrays.stream(DayOfWeek.values()).filter(businessDays::contains).toList();
    }
}
