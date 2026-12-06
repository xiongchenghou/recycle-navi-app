package com.scrapmetalrecycling.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

/**
 * 同期健全性モニタリング（F5）の REST DTO 群。
 * フロントエンドはこの契約に対して並行開発されているため、
 * 既存フィールド名・形は変更しないこと（BINDING。追加は可）。
 *
 * <p>注意: 本アプリは {@code spring.jackson.default-property-inclusion=non_null} のため、
 * null のフィールドは JSON から省略される。以下は「省略され得る」フィールド:</p>
 * <ul>
 *   <li>{@code slipNoMin}/{@code slipNoMax} — 対象日に伝票が1枚も無い場合</li>
 *   <li>{@code scanFrom}/{@code scanTo} — 走査窓が決まらない場合（伝票0件等）</li>
 *   <li>{@code lastVbaSyncAt}/{@code staleMinutes} — VBA 同期の実績が一度も無い場合</li>
 *   <li>{@code syncLagMinutes} — 同期ラグを測れない場合（当日伝票0件、または同期実績なし）</li>
 *   <li>{@code lastSlipAt} — 対象日に伝票が1枚も無い場合</li>
 *   <li>{@code snapshotAt} — その日のスナップショットがまだ無い場合</li>
 * </ul>
 */
public final class SyncHealthDTO {

    private SyncHealthDTO() {
    }

    /** 欠番1件。kind の意味は {@code SyncHealthService} のクラスコメント参照 */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class Gap {
        private Integer slipNo;
        /** MISSING（予約痕跡なし＝実体が消えた）/ RECYCLED_OR_MISSING（期限切れ予約あり＝再利用待ち） */
        private String kind;
    }

    /** GET /sync-health?date= / POST /sync-health/snapshot */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class DayReport {
        private LocalDate businessDate;
        private LocalDateTime generatedAt;
        /** OK / WARN / ALERT */
        private String status;

        /** 当日の伝票が実際に持つ最小/最大番号（表示用のコンテキスト） */
        private Integer slipNoMin;
        private Integer slipNoMax;

        /**
         * <b>実際に走査した番号窓</b>（= 前日までの高水位 + 1 〜 当日の最大番号）。
         * {@code slipNoMin}〜{@code slipNoMax} ではなくこちらが検査の実効範囲。
         * UI はこの値を「検査した範囲」として出すこと。
         */
        private Integer scanFrom;
        private Integer scanTo;

        /** 走査を行わなかった（幅の上限超過・窓が空 等）。true のとき gapCount=0 は「問題なし」を意味しない */
        private boolean scanSkipped;

        private int gapCount;
        /** 先頭 {@code GAP_DETAIL_CAP} 件まで。打ち切った場合は notes に記載 */
        private List<Gap> gaps;

        private int vbaSyncedCount;
        private int webCreatedCount;

        /** 同日中に再送成功していない VBA 同期エラーの件数（状態判定に使うのはこちら） */
        private int vbaErrorCount;
        /** VBA 同期エラー行の実数（一過性で解消済みのものを含む。参考値） */
        private int vbaErrorRawCount;

        private LocalDateTime lastVbaSyncAt;
        /** 最後の VBA 同期からの経過分。<b>表示用</b>で、状態判定には使わない（notes 参照） */
        private Integer staleMinutes;

        /**
         * VBA <b>読み取り</b>経路（vba-pull 等）が最後に到達した時刻（V14/B3）。
         * <b>補助信号</b>: これが最終同期より新しければ {@code syncLagMinutes} の
         * 基準時刻に採用する。記録が一度も無ければ null（従来どおり最終同期だけで判定）。
         * <p>正直な限界: VBA の定期プルタイマーは現状起動されていないため、
         * この値はユーザー操作起点のアクセス時刻であって定期的な鼓動ではない。</p>
         */
        private LocalDateTime lastVbaHeartbeatAt;
        /** 上記からの経過分（表示用）。ハートビートが無ければ null */
        private Integer heartbeatMinutes;

        /** 当日最後の伝票が Web に載った時刻 */
        private LocalDateTime lastSlipAt;
        /**
         * <b>状態判定に使う同期ラグ</b> = max(0, lastSlipAt - lastVbaSyncAt)。
         * 「当日の業務は動いているのに VBA 経路だけ黙っている」分数。
         * しきい値は {@code staleWarnMinutes} / {@code staleAlertMinutes}。
         */
        private Integer syncLagMinutes;

        /** 有効な設定値（フロントでハードコードしないこと） */
        private Integer staleWarnMinutes;
        private Integer staleAlertMinutes;

        private boolean inBusinessHours;

        /**
         * 営業日なのに、終業時刻を過ぎても伝票が1件も届いていない日。
         *
         * <p>この日の {@code gapCount=0} は「欠番なし」ではなく「検査が成立していない」。
         * 欠番検査は当日に番号が1つ以上届いていることを前提にしているため、
         * 0件の日は件数そのものが唯一の信号になる（status は WARN）。
         * UI はこのフラグが true のとき、緑の「取りこぼしの兆候はありません」を出してはならない。</p>
         */
        private boolean zeroSlipBusinessDay;

        /**
         * {@code syncLagMinutes} の起点が「実際の取込実績」ではなく
         * <b>当日の営業開始時刻（地板）</b>である日。
         *
         * <p>月曜の朝や連休明けは、直近の取込実績が数日前になる。それをそのまま起点にすると
         * 「業務が動いていないだけ」の朝が毎回赤くなるため、起点を当日の営業開始時刻まで
         * 引き上げている。ただしその数字は「取込が何分止まっているか」ではなく
         * 「営業開始から何分経ったか」でしかないので、&lt;b&gt;WARN 段（既定30分）では鳴らさない&lt;/b&gt;
         * — 08:35 に Web で1枚入力しただけで LINE が飛ぶのを防ぐ。ALERT 段（既定60分）は有効。</p>
         *
         * <p><b>UI へ渡す理由:</b> 前端の {@code formatStaleness} は同じ数字から独立に色を決めており、
         * このフラグが無いと「ピルは緑・カードは琥珀」という 1 画面 2 状態が生まれる。
         * 後端の判定と同じ口径で段を飛ばさせるために公開している。</p>
         */
        private boolean lagBaselineIsFloor;

        /**
         * Excel(VBA)由来の健全性信号を測定しない運用（後端 {@code app.sync-health.vba-enabled=false}）。
         *
         * <p>true のとき {@code lastVbaSyncAt} / {@code staleMinutes} /
         * {@code lastVbaHeartbeatAt} / {@code heartbeatMinutes} / {@code syncLagMinutes} は
         * <b>測定しておらず</b>省略され、{@code vbaErrorCount} は常に 0 になる。
         * UI はそれらを数字として描いてはならない —— 意味を失った 0 と
         * 「本当に 0 件だった」を見分けられなくなる。「健全性信号は未測定」と明示すること。</p>
         *
         * <p><b>なぜ否定形か。</b> Lombok {@code @Builder} の boolean 既定は false。
         * {@code vbaChannelEnabled} で公開すると、このフィールドを設定し忘れた builder
         * （既存テストや将来の呼び出し）が黙って「連携なし」に落ちる。既定値が
         * <b>現状維持</b>になる向きに名前を選ぶ。前端でも undefined（旧後端）が
         * 「連携あり」になり、後方互換になる。</p>
         */
        private boolean vbaChannelRetired;

        /** Web を日常の主システムとして運用開始した日。NULL は切替前。 */
        private LocalDate webPrimarySince;
        /** 対象日に受け入れた、切替後の Excel/VBA 書込み数。 */
        private int emergencyExcelWriteCount;
        /** 対象日の最後の緊急時 Excel 書込み。 */
        private LocalDateTime lastEmergencyExcelWriteAt;

        private List<String> notes;
    }

    /** GET /sync-health/range の1日分 */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class DaySummary {
        private LocalDate businessDate;
        private String status;
        private int gapCount;
        private int vbaSyncedCount;
        private int webCreatedCount;
        private int vbaErrorCount;

        /**
         * この行が凍結済みスナップショット由来か。
         * 現行実装は range も常にライブ再計算するため常に false（詳細画面と必ず一致する）。
         * スナップショットは監査証跡として残るだけ。
         */
        private boolean fromSnapshot;
        /** その日のスナップショットが保存された時刻（監査証跡。未保存なら null） */
        private LocalDateTime snapshotAt;
        /** 走査省略（幅の上限超過等）。詳細画面の {@code scanSkipped} と同じ判定 */
        private boolean scanSkipped;
    }

    /** GET /sync-health/summary（ダッシュボードのバッジ用） */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class Summary {
        private String todayStatus;
        private int todayGapCount;
        private Integer staleMinutes;
        private boolean inBusinessHours;
        /**
         * 直近 {@code ALERT_LOOKBACK_DAYS} 日のうち、<b>今この瞬間の再計算で</b>
         * ALERT になる日数。過去に ALERT だった日も欠番が埋まればここから消える。
         */
        private int unresolvedAlertDays;

        /**
         * Excel(VBA)由来の健全性信号を測定しない運用か（互換フィールド名は維持）。
         * true のとき {@code staleMinutes} は測定されず省略される。
         * ダッシュボードのバナーは「Excel から Web へ届いていない伝票が…」を出してはならない。
         */
        private boolean vbaChannelRetired;
        private LocalDate webPrimarySince;
        private int emergencyExcelWriteCount;
        private LocalDateTime lastEmergencyExcelWriteAt;
    }
}
