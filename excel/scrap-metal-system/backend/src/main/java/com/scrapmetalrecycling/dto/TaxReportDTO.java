package com.scrapmetalrecycling.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;
import java.util.List;

import com.scrapmetalrecycling.service.TaxReportFrozenFileReviewService.BusinessSummary;
import com.scrapmetalrecycling.service.TaxReportFrozenFileReviewService.ColumnDescriptor;

/**
 * 税理士月次報告センター（F2）の REST DTO 群。
 * フロントエンドはこの契約に対して並行開発されているため、
 * フィールド名・形は変更しないこと（BINDING）。
 */
public final class TaxReportDTO {

    private TaxReportDTO() {
    }

    /** GET /tax-reports/{year}/{month}/status */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class StatusResponse {
        /** 'YYYY-MM' */
        private String yearMonth;
        /** NOT_STARTED / GENERATED / SENT / CHANGED_AFTER_SENT / CORRECTION_GENERATED */
        private String status;
        /** 最新バージョン（未生成は 0） */
        private int version;
        private LocalDateTime generatedAt;
        private LocalDateTime sentAt;
        private LocalDateTime reviewedAt;
        private String reviewedBy;
        /** 生成時点から報告対象の元データが変化している場合 true */
        private boolean contentStale;
        /** 最新版・確認済みZIP・元データ鮮度の全条件を満たす場合 true */
        private boolean canSend;
        /** 送付後にソースデータの変化を検知した場合 true（修正版の生成が必要） */
        private boolean correctionRequired;
        /**
         * 対象月が履歴退避（archive_YYYYMMDD）より前で凍結されている場合 true。
         * public の月次データと突き合わせない（contentStale は常に false）・生成不可・既存版の確認と送付だけできる。
         */
        private boolean archivedMonth;
        /**
         * 実際の履歴退避日（{@code archive_YYYYMMDD} の最大日付）。退避スキーマが無い環境と
         * 照会に失敗したときは null。凍結帯の「◯◯ より前」はこれを名乗る —
         * 表示月から導くと、退避と無関係な月を開いたときに嘘の日付になる。
         */
        private java.time.LocalDate archiveCutoffDate;
        private DataStatus dataStatus;
        /** 最新版の生成ファイル一覧（メタのみ: 名前・サイズ・行数。未生成は空リスト） */
        private java.util.List<FileInfo> files;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class DataStatus {
        private int purchaseCount;
        private int saleCount;
        private int expenseCount;
        private int depositCount;
        private int pendingShipmentCount;
        private int voidedPurchaseCount;
        private int daysWithoutClose;
    }

    /** プリフライト検査1件 */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class CheckItem {
        private String code;
        /** ERROR（要修正）/ WARNING（要確認）。SALE_NOT_IN_REPORT は常に生成・確認・送付をブロックする。 */
        private String severity;
        private String message;
        private int count;
        /**
         * 対象の仕入伝票番号サンプル（重複除去・最大20件・遭遇順）。
         * 伝票番号を持たない行（出荷/経費/入金/日次締め由来）は含まれないため
         * count より少ないことがある。該当なしは空リスト（null にしない）。
         */
        private List<Integer> sampleSlipNos;
    }

    /** POST /tax-reports/{year}/{month}/preflight */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class PreflightResponse {
        private List<CheckItem> checks;
        private boolean canGenerate;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class FileInfo {
        private String fileType;
        private String fileName;
        /** ファイルサイズ（バイト） */
        private Long byteSize;
        /** データ行数（ヘッダ除く・ZIP等は null） */
        private Integer rowCount;
    }

    /** POST /tax-reports/{year}/{month}/generate */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class GenerateResponse {
        private Long reportId;
        private int version;
        private String status;
        private List<FileInfo> files;
        private List<CheckItem> checks;
    }

    /** GET /tax-reports/{year}/{month}/review */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ReviewResponse {
        private String yearMonth;
        private int version;
        private String status;
        private LocalDateTime generatedAt;
        private LocalDateTime reviewedAt;
        private String reviewedBy;
        /** Persisted ZIP bytes の SHA-256（小文字hex） */
        private String attachmentSha256;
        private boolean contentStale;
        /**
         * 対象月が履歴退避（archive_YYYYMMDD）より前で凍結されている場合 true。
         * public の月次データと突き合わせない（contentStale は常に false）・生成不可・既存版の確認と送付だけできる。
         */
        private boolean archivedMonth;
        private List<BusinessSummary> summaries;
        /** 前月レポートが無ければ null（空リストと区別する） */
        private List<BusinessSummary> previousMonthSummaries;
        /** 生成時に保存された count > 0 の確認事項 */
        private List<CheckItem> warnings;
    }

    /** GET /tax-reports/{year}/{month}/review/files/{fileType} */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class FileRowsResponse {
        private String fileType;
        private int version;
        private List<String> headers;
        /** 生成CSVの空ヘッダーを補う、安定キー付きの意味列定義 */
        private List<ColumnDescriptor> columns;
        private List<List<String>> rows;
        private int page;
        private int size;
        private long totalElements;
        private int totalPages;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ReviewConfirmationResponse {
        private int version;
        private LocalDateTime reviewedAt;
        private String reviewedBy;
        private String attachmentSha256;
    }

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ReviewConfirmationRequest {
        private int version;
        private String attachmentSha256;
    }

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class VersionedAttachmentRequest {
        private int version;
        private String attachmentSha256;
        /** Strict mail-draft identity. Required for formal send-mail. */
        private String draftSha256;
        /** send-mail のテスト送付先。mark-sent では未使用 */
        private String to;
    }

    /** GET /tax-reports/{year}/{month}/mail-draft */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class MailDraft {
        private String to;
        private String cc;
        private String subject;
        private String body;
        /** Strict draft metadata. Null for the backward-compatible unversioned draft. */
        private Integer version;
        private String attachmentSha256;
        private String attachmentFileName;
        /** SHA-256 of the exact formal draft and attachment identity shown to the operator. */
        private String draftSha256;
    }

    /** GET /tax-reports/history */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class HistoryItem {
        private String yearMonth;
        private int version;
        private String status;
        private LocalDateTime generatedAt;
        private LocalDateTime sentAt;
        private String operatorName;
        private String correctionReason;
    }
}
