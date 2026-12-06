package com.scrapmetalrecycling.config;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

import java.time.LocalDateTime;
import java.util.stream.Collectors;

/**
 * 全局異常ハンドラー — スタックトレースを隠し、統一エラーレスポンスを返す
 */
@RestControllerAdvice
@Slf4j
public class GlobalExceptionHandler {

    @ExceptionHandler(com.scrapmetalrecycling.service.CustomerService.CustomerPaymentMethodConflictException.class)
    public ResponseEntity<java.util.Map<String, Object>> handleCustomerPaymentMethodConflict(
            com.scrapmetalrecycling.service.CustomerService.CustomerPaymentMethodConflictException e) {
        java.util.Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("status", 409);
        body.put("error", "Conflict");
        body.put("code", "PAYMENT_METHOD_CHANGED");
        body.put("message", e.getMessage());
        body.put("current", e.getCurrent());
        body.put("timestamp", LocalDateTime.now());
        return ResponseEntity.status(HttpStatus.CONFLICT).body(body);
    }

    /** 伝票・写しのある司機の削除（司機管理 V12）。画面は「不再来了，收起」・合併へ案内する */
    @ExceptionHandler(com.scrapmetalrecycling.service.CustomerContactService.ContactInUseException.class)
    public ResponseEntity<java.util.Map<String, Object>> handleContactInUse(
            com.scrapmetalrecycling.service.CustomerContactService.ContactInUseException e) {
        java.util.Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("status", 409);
        body.put("error", "Conflict");
        body.put("code", "CONTACT_IN_USE");
        body.put("message", e.getMessage());
        body.put("timestamp", LocalDateTime.now());
        return ResponseEntity.status(HttpStatus.CONFLICT).body(body);
    }

    @ExceptionHandler(com.scrapmetalrecycling.service.CustomerService.CustomerPlateConflictException.class)
    public ResponseEntity<java.util.Map<String, Object>> handleCustomerPlateConflict(
            com.scrapmetalrecycling.service.CustomerService.CustomerPlateConflictException e) {
        java.util.Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("status", 409);
        body.put("error", "Conflict");
        body.put("message", e.getMessage());
        body.put("current", e.getCurrent());
        body.put("timestamp", LocalDateTime.now());
        return ResponseEntity.status(HttpStatus.CONFLICT).body(body);
    }

    /**
     * 改名・換車の撞号（大王裁定 2026-09-16 Q3）。相手の身元を {@code conflict} に載せ、
     * 画面が「この客を選ぶ／顧客統合へ／元に戻す」の出口を出せるようにする。
     * 索引名は載せない（{@code CustomerPlateClearConflictTest} と同じ規律）。
     */
    @ExceptionHandler(com.scrapmetalrecycling.service.CustomerService.CustomerIdentityConflictException.class)
    public ResponseEntity<java.util.Map<String, Object>> handleCustomerIdentityConflict(
            com.scrapmetalrecycling.service.CustomerService.CustomerIdentityConflictException e) {
        java.util.Map<String, Object> conflict = new java.util.LinkedHashMap<>();
        conflict.put("id", e.getConflictId());
        conflict.put("name", e.getConflictName());
        conflict.put("plateNo", e.getConflictPlateNo());
        conflict.put("merged", e.isConflictMerged());
        conflict.put("mergedIntoCustomerId", e.getMergedIntoCustomerId());
        java.util.Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("status", 409);
        body.put("error", "Conflict");
        body.put("code", "CUSTOMER_IDENTITY_CONFLICT");
        body.put("message", e.getMessage());
        body.put("conflict", conflict);
        body.put("timestamp", LocalDateTime.now());
        return ResponseEntity.status(HttpStatus.CONFLICT).body(body);
    }

    /**
     * 証件で確かめた人と伝票の顧客が違うので、受付を伝票へ結ばなかった（1.3 独審 HOLD・2026-09-25）。
     * code は前端 {@code isCounterIdentityMismatch}（utils/counterAttach.ts）が読む —— code の無い 409 だと
     * 画面は「預かりから手で登録できます」を出し、止めた事故を人の手でやらせてしまう。
     */
    /** 門（客が確認した明細と伝票が合わない）。前端は code を見て「明細を送る」と「口頭で確認しました」を出す */
    @ExceptionHandler(com.scrapmetalrecycling.service.CounterSessionService.CounterDetailsUnconfirmedException.class)
    public ResponseEntity<java.util.Map<String, Object>> handleCounterDetailsUnconfirmed(
            com.scrapmetalrecycling.service.CounterSessionService.CounterDetailsUnconfirmedException e) {
        java.util.Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("status", 409);
        body.put("error", "Conflict");
        body.put("code", com.scrapmetalrecycling.service.CounterSessionService.CounterDetailsUnconfirmedException.CODE);
        body.put("message", e.getMessage());
        body.put("slipId", e.getSlipId());
        body.put("confirmedTotal", e.getConfirmedTotal());
        body.put("slipTotal", e.getSlipTotal());
        body.put("timestamp", LocalDateTime.now());
        return ResponseEntity.status(HttpStatus.CONFLICT).body(body);
    }

    /** 受付証拠の差し替えは操作員の明示確認が要る。自動リトライでは許可しない。 */
    @ExceptionHandler(com.scrapmetalrecycling.service.CounterQuickVisitService.VisitVerificationReplacementRequiredException.class)
    public ResponseEntity<java.util.Map<String,Object>> handleVisitVerificationReplacementRequired(
            com.scrapmetalrecycling.service.CounterQuickVisitService.VisitVerificationReplacementRequiredException e) {
        java.util.Map<String,Object> body=new java.util.LinkedHashMap<>();
        body.put("status",409);
        body.put("error","Conflict");
        body.put("code",com.scrapmetalrecycling.service.CounterQuickVisitService.VisitVerificationReplacementRequiredException.CODE);
        body.put("message",e.getMessage());
        body.put("slipId",e.getSlipId());
        body.put("previousSessionId",e.getPreviousSessionId());
        body.put("nextSessionId",e.getNextSessionId());
        body.put("timestamp",LocalDateTime.now());
        return ResponseEntity.status(HttpStatus.CONFLICT).body(body);
    }

    @ExceptionHandler(com.scrapmetalrecycling.service.CounterSessionService.CounterIdentityMismatchException.class)
    public ResponseEntity<java.util.Map<String, Object>> handleCounterIdentityMismatch(
            com.scrapmetalrecycling.service.CounterSessionService.CounterIdentityMismatchException e) {
        java.util.Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("status", 409);
        body.put("error", "Conflict");
        body.put("code", com.scrapmetalrecycling.service.CounterSessionService.CounterIdentityMismatchException.CODE);
        body.put("message", e.getMessage());
        body.put("verifiedCustomerId", e.getVerifiedCustomerId());
        body.put("slipCustomerId", e.getSlipCustomerId());
        body.put("timestamp", LocalDateTime.now());
        return ResponseEntity.status(HttpStatus.CONFLICT).body(body);
    }

    /**
     * 伝票に結び付いた署名を iPad が書き直そうとした（大王 2026-09-26「印刷后禁止重签」）。
     * code は前端 {@code isSignatureLocked}（api/counterAgent.ts）が読み、iPad は元の署名のまま明細へ進む ——
     * code の無い 409 だと iPad は署名の頁で黙って止まる。
     */
    @ExceptionHandler(com.scrapmetalrecycling.service.CounterSignatureService.SignatureLockedException.class)
    public ResponseEntity<java.util.Map<String, Object>> handleSignatureLocked(
            com.scrapmetalrecycling.service.CounterSignatureService.SignatureLockedException e) {
        java.util.Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("status", 409);
        body.put("error", "Conflict");
        body.put("code", com.scrapmetalrecycling.service.CounterSignatureService.SignatureLockedException.CODE);
        body.put("message", e.getMessage());
        body.put("timestamp", LocalDateTime.now());
        return ResponseEntity.status(HttpStatus.CONFLICT).body(body);
    }

    /** 待ちの伝票が別の PC へ移った（V179）。前端は code を見てタブを読み取り専用にする */
    @ExceptionHandler(com.scrapmetalrecycling.service.SlipDraftService.DraftMovedException.class)
    public ResponseEntity<java.util.Map<String, Object>> handleSlipDraftMoved(
            com.scrapmetalrecycling.service.SlipDraftService.DraftMovedException e) {
        java.util.Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("status", 409);
        body.put("error", "Conflict");
        body.put("code", com.scrapmetalrecycling.service.SlipDraftService.DraftMovedException.CODE);
        body.put("message", e.getMessage());
        body.put("holderName", e.getHolderName());
        body.put("timestamp", LocalDateTime.now());
        return ResponseEntity.status(HttpStatus.CONFLICT).body(body);
    }

    /** 待ちの伝票は既に伝票になった（V179）。誰が・いつ・何番を返し、前端はタブを読み取り専用にする */
    @ExceptionHandler(com.scrapmetalrecycling.service.SlipDraftService.DraftFinalizedException.class)
    public ResponseEntity<java.util.Map<String, Object>> handleSlipDraftFinalized(
            com.scrapmetalrecycling.service.SlipDraftService.DraftFinalizedException e) {
        java.util.Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("status", 409);
        body.put("error", "Conflict");
        body.put("code", com.scrapmetalrecycling.service.SlipDraftService.DraftFinalizedException.CODE);
        body.put("message", e.getMessage());
        body.put("finalizedByName", e.getFinalizedByName());
        body.put("finalizedAt", e.getFinalizedAt());
        body.put("finalizedSlipNo", e.getFinalizedSlipNo());
        body.put("timestamp", LocalDateTime.now());
        return ResponseEntity.status(HttpStatus.CONFLICT).body(body);
    }

    /** 人の保存を自動の控えで上書きしようとした（V179）。前端は控えを別の行へ取り直す */
    @ExceptionHandler(com.scrapmetalrecycling.service.SlipDraftService.ManualDraftKeptException.class)
    public ResponseEntity<java.util.Map<String, Object>> handleManualDraftKept(
            com.scrapmetalrecycling.service.SlipDraftService.ManualDraftKeptException e) {
        java.util.Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("status", 409);
        body.put("error", "Conflict");
        body.put("code", com.scrapmetalrecycling.service.SlipDraftService.ManualDraftKeptException.CODE);
        body.put("message", e.getMessage());
        body.put("timestamp", LocalDateTime.now());
        return ResponseEntity.status(HttpStatus.CONFLICT).body(body);
    }

    /** 前のお客様の確認画面が iPad に出たまま（V134）。PC が前の画面を閉じるか確かめるため、code と受付 id を返す */
    @ExceptionHandler(com.scrapmetalrecycling.service.CounterDetailConfirmations.IpadResidentException.class)
    public ResponseEntity<java.util.Map<String, Object>> handleIpadResident(
            com.scrapmetalrecycling.service.CounterDetailConfirmations.IpadResidentException e) {
        java.util.Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("status", 409);
        body.put("error", "Conflict");
        body.put("code", com.scrapmetalrecycling.service.CounterDetailConfirmations.IpadResidentException.CODE);
        body.put("message", e.getMessage());
        body.put("residentSessionId", e.getResidentSessionId());
        body.put("timestamp", LocalDateTime.now());
        return ResponseEntity.status(HttpStatus.CONFLICT).body(body);
    }

    @ExceptionHandler(com.scrapmetalrecycling.service.CounterManualDeclarationService.ManualSourceChangedException.class)
    public ResponseEntity<java.util.Map<String, Object>> handleManualSourceChanged(
            com.scrapmetalrecycling.service.CounterManualDeclarationService.ManualSourceChangedException e) {
        java.util.Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("status", 409);
        body.put("error", "Conflict");
        body.put("code", com.scrapmetalrecycling.service.CounterManualDeclarationService.ManualSourceChangedException.CODE);
        body.put("message", e.getMessage());
        body.put("timestamp", LocalDateTime.now());
        return ResponseEntity.status(HttpStatus.CONFLICT).body(body);
    }

    @ExceptionHandler(com.scrapmetalrecycling.exception.TaxReportDeliveryException.class)
    public ResponseEntity<TaxReportDeliveryErrorResponse> handleTaxReportDelivery(
            com.scrapmetalrecycling.exception.TaxReportDeliveryException e) {
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .body(new TaxReportDeliveryErrorResponse(
                        503,
                        com.scrapmetalrecycling.exception.TaxReportDeliveryException.CODE,
                        "Service Unavailable",
                        e.getMessage(),
                        LocalDateTime.now()));
    }

    public record TaxReportDeliveryErrorResponse(int status, String code, String error,
                                                  String message, LocalDateTime timestamp) { }

    @ExceptionHandler(com.scrapmetalrecycling.service.PriceCenterService.PriceCenterException.class)
    public ResponseEntity<PriceCenterErrorResponse> handlePriceCenter(
            com.scrapmetalrecycling.service.PriceCenterService.PriceCenterException e) {
        return ResponseEntity.status(e.status()).body(new PriceCenterErrorResponse(
                e.status().value(), e.code().name(), e.getMessage(), LocalDateTime.now()));
    }

    public record PriceCenterErrorResponse(int status, String code, String message,
                                           LocalDateTime timestamp) { }

    /**
     * 身分証写しの操作が拒まれたとき（V74）。
     *
     * <p>安定コードを返すのは、前端が「409＝スキャナが応答しない」と
     * 「410＝依頼は取り消された」を文言ではなくコードで見分けるため。</p>
     */
    @ExceptionHandler(com.scrapmetalrecycling.service.CustomerIdDocumentService.IdDocumentException.class)
    public ResponseEntity<PriceCenterErrorResponse> handleIdDocument(
            com.scrapmetalrecycling.service.CustomerIdDocumentService.IdDocumentException e) {
        return ResponseEntity.status(e.status()).body(new PriceCenterErrorResponse(
                e.status().value(), e.code(), e.getMessage(), LocalDateTime.now()));
    }

    /**
     * 来場カメラ連携の断り（V80）。相手は人ではなく常駐エージェントなので、
     * <b>code で分岐できること</b>が本体（文言は人が読むだけ）。
     *
     * <p>400 は「同じ内容で再送しても直らない」＝ エージェントは spool から捨てて次へ、
     * 429 は「内容は正しいが今日はもう受け取らない」＝ 翌日へ回す。</p>
     */
    @ExceptionHandler(com.scrapmetalrecycling.service.YardAgentException.class)
    public ResponseEntity<PriceCenterErrorResponse> handleYardAgent(
            com.scrapmetalrecycling.service.YardAgentException e) {
        return ResponseEntity.status(e.status()).body(new PriceCenterErrorResponse(
                e.status().value(), e.code(), e.getMessage(), LocalDateTime.now()));
    }

    /**
     * 国税庁 Web-API 照会の失敗（未設定・上流エラー・解析不能）。
     *
     * <p>{@code status} は例外が決めたものをそのまま出す。とくに<b>未設定は 503</b> で、
     * これはアプリケーションIDの発行待ち（申請に1〜1.5か月）の間の<b>通常運転</b>である。
     * 500 に丸めると画面が「サーバ障害」と表示してしまい、利用者が問い合わせに来る。</p>
     *
     * <p>ログは <b>code と status だけ</b>。例外の message には上流の本文も URI も
     * 入らない造りになっているが、ここで {@code e} を渡して例外連鎖ごと出力すると
     * 将来の改修で ID が漏れる経路になる。だからトレースは出さない。</p>
     *
     * <p>{@code error} は利用者に見せる固定の日本語（他のハンドラーの
     * reason phrase とは役割が違う）、{@code hint} は次に何をすればよいかの一言。
     * どちらもサーバが決め打ちした文言で、上流の応答は 1 文字も混ざらない。</p>
     */
    @ExceptionHandler(com.scrapmetalrecycling.exception.NtaLookupException.class)
    public ResponseEntity<NtaLookupErrorResponse> handleNtaLookup(
            com.scrapmetalrecycling.exception.NtaLookupException e) {
        log.warn("国税庁照会の失敗: code={} status={}", e.code(), e.status().value());
        return ResponseEntity.status(e.status()).body(new NtaLookupErrorResponse(
                e.status().value(), e.code(), e.getMessage(), e.hint(), LocalDateTime.now()));
    }

    public record NtaLookupErrorResponse(int status, String code, String error, String hint,
                                         LocalDateTime timestamp) { }

    /**
     * 会社しらべの端末認証（V98）。message は固定の日本語で、入力されたコード・令牌は混ぜない。
     * {@code error} に code を入れるのは前端が種類で分岐できるように（{@code ntaErrorFace} と同じ考え方）。
     */
    @ExceptionHandler(com.scrapmetalrecycling.exception.LookupDeviceException.class)
    public ResponseEntity<ErrorResponse> handleLookupDevice(
            com.scrapmetalrecycling.exception.LookupDeviceException e) {
        log.warn("会社しらべ 端末認証の失敗: code={} status={}", e.code(), e.status().value());
        return ResponseEntity.status(e.status()).body(ErrorResponse.builder()
                .status(e.status().value()).error(e.code()).message(e.getMessage())
                .timestamp(LocalDateTime.now()).build());
    }

    public record CashValidationErrorResponse(int status, String code, String message,
                                              Object details, LocalDateTime timestamp) { }

    @ExceptionHandler(com.scrapmetalrecycling.service.CashControlException.class)
    public ResponseEntity<CashValidationErrorResponse> handleCashControl(
            com.scrapmetalrecycling.service.CashControlException e) {
        return ResponseEntity.status(e.status()).body(new CashValidationErrorResponse(
                e.status().value(), e.code(), e.getMessage(), e.details(), LocalDateTime.now()));
    }

    @Data
    @Builder
    @AllArgsConstructor
    public static class ErrorResponse {
        private int status;
        private String error;
        private String message;
        private LocalDateTime timestamp;
        /** 画面が出口を出し分けるための機械可読コード（無ければ省かれる・Jackson non_null） */
        private String code;
        private java.util.Map<String, Object> details;
    }

    /** バリデーションエラー (400) */
    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<ErrorResponse> handleValidation(MethodArgumentNotValidException e) {
        String msg = e.getBindingResult().getFieldErrors().stream()
                .map(f -> f.getField() + ": " + f.getDefaultMessage())
                .collect(Collectors.joining(", "));
        return ResponseEntity.badRequest().body(ErrorResponse.builder()
                .status(400).error("Validation Error").message(msg)
                .timestamp(LocalDateTime.now()).build());
    }

    /** 現金モジュールの code つきエラー（契約 CASH-API-CONTRACT）。画面は code で分岐する */
    @ExceptionHandler(CashCodedException.class)
    public ResponseEntity<java.util.Map<String, Object>> handleCashCoded(CashCodedException e) {
        java.util.Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("status", e.getStatus().value());
        body.put("error", e.getStatus().getReasonPhrase());
        body.put("code", e.getCode());
        body.put("message", e.getMessage());
        body.putAll(e.getExtras());
        body.put("timestamp", LocalDateTime.now());
        return ResponseEntity.status(e.getStatus()).body(body);
    }

    /** 不正リクエスト (400) */
    @ExceptionHandler(IllegalArgumentException.class)
    public ResponseEntity<ErrorResponse> handleBadRequest(IllegalArgumentException e) {
        return ResponseEntity.badRequest().body(ErrorResponse.builder()
                .status(400).error("Bad Request").message(e.getMessage())
                .timestamp(LocalDateTime.now()).build());
    }

    /** Retired cash denominations are a syntactically valid but unprocessable cash command. */
    @ExceptionHandler(RetiredCashDenominationException.class)
    public ResponseEntity<CashValidationErrorResponse> handleRetiredCashDenomination(
            RetiredCashDenominationException e) {
        return ResponseEntity.unprocessableEntity().body(new CashValidationErrorResponse(
                422, RetiredCashDenominationException.CODE, e.getMessage(), null, LocalDateTime.now()));
    }

    /** 売掛金の側が改単を拒む (409 + code/details)。画面は code で出口を出し分ける */
    @ExceptionHandler(com.scrapmetalrecycling.exception.ReceivableLockedException.class)
    public ResponseEntity<ErrorResponse> handleReceivableLocked(com.scrapmetalrecycling.exception.ReceivableLockedException e) {
        return ResponseEntity.status(HttpStatus.CONFLICT).body(ErrorResponse.builder()
                .status(409).error("Conflict").message(e.getMessage())
                .code(e.getCode()).details(e.getDetails())
                .timestamp(LocalDateTime.now()).build());
    }

    /** 商品選択の模板: 錠・回収箱で断った（裁定 201〔仮番〕）。前端は code で言い分ける */
    @ExceptionHandler(com.scrapmetalrecycling.service.ProductSelectorTemplateService.TemplateStateException.class)
    public ResponseEntity<ErrorResponse> handleProductSelectorTemplateState(
            com.scrapmetalrecycling.service.ProductSelectorTemplateService.TemplateStateException e) {
        return ResponseEntity.status(HttpStatus.CONFLICT).body(ErrorResponse.builder()
                .status(409).error("Conflict").message(e.getMessage())
                .code(e.getCode())
                .timestamp(LocalDateTime.now()).build());
    }

    /** 状態競合 (409) */
    @ExceptionHandler(IllegalStateException.class)
    public ResponseEntity<ErrorResponse> handleConflict(IllegalStateException e) {
        return ResponseEntity.status(HttpStatus.CONFLICT).body(ErrorResponse.builder()
                .status(409).error("Conflict").message(e.getMessage())
                .timestamp(LocalDateTime.now()).build());
    }

    /** 必須パラメータ欠落 (400) */
    @ExceptionHandler(org.springframework.web.bind.MissingServletRequestParameterException.class)
    public ResponseEntity<ErrorResponse> handleMissingParam(
            org.springframework.web.bind.MissingServletRequestParameterException e) {
        return ResponseEntity.badRequest().body(ErrorResponse.builder()
                .status(400).error("Bad Request")
                .message("必須パラメータ '" + e.getParameterName() + "' がありません")
                .timestamp(LocalDateTime.now()).build());
    }

    /**
     * パラメータの型不一致 (400)。
     *
     * <p>{@code ?date=2026-13-45} や {@code ?from=abc} のように
     * {@code @RequestParam LocalDate} / {@code Integer} へ変換できない値が来た場合、
     * Spring は {@link org.springframework.web.method.annotation.MethodArgumentTypeMismatchException}
     * を投げる。これは {@code RuntimeException} の子孫なので、専用ハンドラーが無いと
     * {@code handleRuntime} に落ちて <b>500</b> になっていた。入力ミスはサーバー障害ではないので
     * 400 で、どのパラメータが悪いかを日本語で返す。</p>
     *
     * <p>この例外はパラメータ/パス変数のバインド失敗にしか投げられないため、
     * 他のケース（DB例外・NPE 等）を横取りすることはない。</p>
     */
    @ExceptionHandler(org.springframework.web.method.annotation.MethodArgumentTypeMismatchException.class)
    public ResponseEntity<ErrorResponse> handleTypeMismatch(
            org.springframework.web.method.annotation.MethodArgumentTypeMismatchException e) {
        Class<?> required = e.getRequiredType();
        boolean isDate = required != null
                && (java.time.temporal.Temporal.class.isAssignableFrom(required)
                    || java.util.Date.class.isAssignableFrom(required));
        String hint = isDate ? "（YYYY-MM-DD 形式で指定してください）" : "";
        return ResponseEntity.badRequest().body(ErrorResponse.builder()
                .status(400).error("Bad Request")
                .message("パラメータ '" + e.getName() + "' の値が不正です: " + e.getValue() + hint)
                .timestamp(LocalDateTime.now()).build());
    }

    /** 権限不足 (403) — エンドポイント単位の @RequireRole では表現できない操作単位の制限 */
    /**
     * 読めない本文（空・壊れた JSON・型違い）。汎用ハンドラーに落ちて 500 にならないよう 400 で返す。
     * （Excel 紧急取込の入口向けの専用形は 2026-10-23 に入口ごと撤去）
     *
     * <h2>Jackson の原文を絶対に外へ出さない（Codex 復審 003 P1-05）</h2>
     * <p>以前は {@code getMostSpecificCause().getMessage()} をそのまま応答とログに
     * 書いていた。型違いの例外（{@code InvalidFormatException}）はメッセージの中に
     * <b>失敗した値そのもの</b>を含む——数式や秘密の文字列がそのまま漏れる経路だった。
     * 安全に取れる情報（対象の型・フィールドの経路）だけを組み立て、
     * Jackson の原文には触れない。</p>
     */
    @ExceptionHandler(org.springframework.http.converter.HttpMessageNotReadableException.class)
    public ResponseEntity<?> handleUnreadableBody(
            org.springframework.http.converter.HttpMessageNotReadableException e,
            jakarta.servlet.http.HttpServletRequest request) {
        RetiredCashDenominationException retired = findCause(
                e, RetiredCashDenominationException.class);
        if (retired != null) {
            return handleRetiredCashDenomination(retired);
        }
        com.scrapmetalrecycling.service.CashControlException cashControl = findCause(
                e, com.scrapmetalrecycling.service.CashControlException.class);
        if (cashControl != null) {
            return handleCashControl(cashControl);
        }
        String path = request.getRequestURI();
        String safeDetail = safeUnreadableBodyDetail(e);
        log.warn("読めない本文: path={} 原因={}", path, safeDetail);
        return ResponseEntity.badRequest().body(ErrorResponse.builder()
                .status(400).error("Bad Request")
                .message("リクエスト本文を読めません: " + safeDetail)
                .timestamp(LocalDateTime.now()).build());
    }

    private <T extends Throwable> T findCause(Throwable error, Class<T> type) {
        Throwable current = error;
        while (current != null) {
            if (type.isInstance(current)) {
                return type.cast(current);
            }
            current = current.getCause();
        }
        return null;
    }

    /**
     * Jackson の原因例外から<b>値を含まない</b>安全な説明だけを組み立てる。
     * {@link com.fasterxml.jackson.databind.exc.InvalidFormatException} は
     * {@code getValue()} に失敗した値そのものを持つので、それには触れず
     * {@code getTargetType()} と {@code getPath()}（フィールド名の経路。値ではない）だけを使う。
     */
    private String safeUnreadableBodyDetail(org.springframework.http.converter.HttpMessageNotReadableException e) {
        Throwable cause = e.getMostSpecificCause();
        if (cause instanceof com.fasterxml.jackson.databind.exc.InvalidFormatException ife) {
            String field = ife.getPath().stream()
                    .map(ref -> ref.getFieldName() != null ? ref.getFieldName()
                            : "[" + ref.getIndex() + "]")
                    .collect(java.util.stream.Collectors.joining("."));
            return "フィールド" + (field.isBlank() ? "" : "「" + field + "」") + "の型が "
                    + ife.getTargetType().getSimpleName() + " として読めません";
        }
        if (cause instanceof com.fasterxml.jackson.core.JsonParseException) {
            return "JSON の構文が壊れています";
        }
        if (cause instanceof com.fasterxml.jackson.databind.exc.MismatchedInputException mie) {
            String field = mie.getPath().stream()
                    .map(ref -> ref.getFieldName() != null ? ref.getFieldName()
                            : "[" + ref.getIndex() + "]")
                    .collect(java.util.stream.Collectors.joining("."));
            return "構造が期待と違います" + (field.isBlank() ? "" : "（フィールド「" + field + "」付近）");
        }
        return "本文の形式が不正です";
    }

    @ExceptionHandler(ForbiddenOperationException.class)
    public ResponseEntity<ErrorResponse> handleForbidden(ForbiddenOperationException e) {
        return ResponseEntity.status(HttpStatus.FORBIDDEN).body(ErrorResponse.builder()
                .status(403).error("Forbidden").message(e.getMessage())
                .timestamp(LocalDateTime.now()).build());
    }

    /** リソース未検出 (404) */
    @ExceptionHandler(ResourceNotFoundException.class)
    public ResponseEntity<ErrorResponse> handleNotFound(ResourceNotFoundException e) {
        return ResponseEntity.status(HttpStatus.NOT_FOUND).body(ErrorResponse.builder()
                .status(404).error("Not Found").message(e.getMessage())
                .timestamp(LocalDateTime.now()).build());
    }

    /**
     * HTTP メソッド違い (405)。
     *
     * <p>{@code GET /api/slips}（このパスは POST 専用）のように、パスは在るがメソッドだけ
     * 違うリクエストは {@link org.springframework.web.HttpRequestMethodNotSupportedException}
     * になる。これは {@code ServletException} の子孫で {@code RuntimeException} ではないため、
     * 専用ハンドラーが無いと {@code handleGeneral} に落ちて
     * <b>500 +「サーバーエラーが発生しました」+ ERROR ログ（スタックトレース付き）</b>
     * を返していた。呼び出し側の誤りはサーバー障害ではないので 405 で返し、ログは
     * WARN・トレース無しにする。狙いは「本物の 500 を埋もれさせない」こと。</p>
     *
     * <p>{@code Allow} ヘッダーは Spring 既定のハンドラーが付けていたものなので引き継ぐ
     * （HTTP 仕様上 405 レスポンスには必須）。</p>
     */
    @ExceptionHandler(org.springframework.web.HttpRequestMethodNotSupportedException.class)
    public ResponseEntity<ErrorResponse> handleMethodNotSupported(
            org.springframework.web.HttpRequestMethodNotSupportedException e) {
        java.util.Set<HttpMethod> supported = e.getSupportedHttpMethods();
        boolean hasSupported = supported != null && !supported.isEmpty();
        log.warn("メソッド不許可: {} (利用可能: {})", e.getMethod(), hasSupported ? supported : "不明");
        HttpHeaders headers = new HttpHeaders();
        if (hasSupported) {
            headers.setAllow(supported);
        }
        String hint = hasSupported
                ? "（利用可能: " + supported.stream().map(HttpMethod::name).collect(Collectors.joining(", ")) + "）"
                : "";
        return ResponseEntity.status(HttpStatus.METHOD_NOT_ALLOWED).headers(headers)
                .body(ErrorResponse.builder()
                        .status(405).error("Method Not Allowed")
                        .message("このURLは " + e.getMethod() + " メソッドを受け付けていません" + hint)
                        .timestamp(LocalDateTime.now()).build());
    }

    /**
     * 存在しないパス (404)。
     *
     * <p>綴り間違い・廃止済みエンドポイント・スキャナの探索などで、どのハンドラーにも
     * マッチしないリクエストは {@link org.springframework.web.servlet.resource.NoResourceFoundException}
     * になる。これも {@code ServletException} なので {@code handleGeneral} に落ち、
     * 「未処理例外: No static resource ...」を ERROR + スタックトレースで吐いて 500 を返していた。
     * サーバーは壊れていない（要求されたパスが無いだけ）ので 404 が妥当。ログは WARN・トレース無し。</p>
     *
     * <p>本文にパスは載せない — 呼び出し側は自分が要求したパスを既に知っているので情報量は増えず、
     * 任意文字列をレスポンスに反射させる面だけが増えるため。調査に要るパスはサーバー側のログに出る。</p>
     *
     * <p>副次効果: 前端の {@code isEndpointUnavailable}（404 = 後端が未デプロイ とみなして
     * エラーバナーではなく中立の空表示に落とす）が初めて意図どおり働く。従来は 500 が返るので
     * 未デプロイの新機能でもエラーバナーが出ていた。</p>
     */
    @ExceptionHandler(org.springframework.web.servlet.resource.NoResourceFoundException.class)
    public ResponseEntity<ErrorResponse> handleNoResource(
            org.springframework.web.servlet.resource.NoResourceFoundException e) {
        log.warn("存在しないパス: {} {}", e.getHttpMethod(), e.getResourcePath());
        return ResponseEntity.status(HttpStatus.NOT_FOUND).body(ErrorResponse.builder()
                .status(404).error("Not Found")
                .message("指定されたパスは存在しません")
                .timestamp(LocalDateTime.now()).build());
    }

    /** RuntimeException (500) — 内部詳細（SQL/テーブル名等）は返さない */
    /**
     * 🔴 <b>自分で状態を持っている例外を 500 に落とさない。</b>
     *
     * <p>{@link org.springframework.web.server.ResponseStatusException} は
     * Spring が「この状態で返せ」と言うための型だが、下の
     * {@code @ExceptionHandler(RuntimeException.class)} が先に拾ってしまい
     * <b>すべて 500</b> になっていた（2026-09-15 に実機で発覚）。</p>
     *
     * <p>実害の形: 受付端末の資格を無効化すると、iPad は 401 ではなく 500 を受け取る。
     * 前端の「資格を拒まれた」判定は 401/403 を見るので当たらず、
     * iPad は<b>「ただいま接続できません」のまま永久に固まる</b> ——
     * 裁定 63-4「無効化した端末は立ちどころに『未登録』へ戻る」が
     * <b>守られているように見えて守られていなかった</b>。</p>
     *
     * <p>⚠️ 単体テストでは絶対に見えない —— テストは投げられた例外の型を見るだけで、
     * この handler を通らない。実ブラウザで iPad の画面を見て初めて判る型の欠陥。</p>
     */
    @ExceptionHandler(org.springframework.web.server.ResponseStatusException.class)
    public ResponseEntity<ErrorResponse> handleResponseStatus(
            org.springframework.web.server.ResponseStatusException e) {
        HttpStatus status = HttpStatus.resolve(e.getStatusCode().value());
        if (status == null) status = HttpStatus.INTERNAL_SERVER_ERROR;
        // 資格そのものはログに出さない（実質パスワード）。理由だけ
        log.warn("ResponseStatusException: {} {}", status.value(), e.getReason());
        return ResponseEntity.status(status).body(ErrorResponse.builder()
                .status(status.value())
                .error(status.getReasonPhrase())
                .message(e.getReason() == null ? status.getReasonPhrase() : e.getReason())
                .timestamp(LocalDateTime.now()).build());
    }

    @ExceptionHandler(RuntimeException.class)
    public ResponseEntity<ErrorResponse> handleRuntime(RuntimeException e) {
        log.error("RuntimeException: {}", e.getMessage(), e);
        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(ErrorResponse.builder()
                .status(500).error("Internal Server Error")
                .message("サーバーエラーが発生しました。管理者にお問い合わせください。")
                .timestamp(LocalDateTime.now()).build());
    }

    /**
     * 客が先に接続を切った（画像の読み込み中に頁を離れた等）。サーバーの不具合ではなく、書き返す相手もいない。
     * 本番では ERROR の大半がこれで、堆栈が本物の 500 を埋めていた（2026-11-05 実測・nginx 側に 499 で残る）。
     * 「broken pipe」等の文言では見分けない —— 外部接続の切断まで隠してしまうので、応答の書き込みでしか出ない型だけ。
     */
    @ExceptionHandler({
            org.springframework.web.context.request.async.AsyncRequestNotUsableException.class,
            org.apache.catalina.connector.ClientAbortException.class})
    public void handleClientDisconnect(java.io.IOException e) {
        log.debug("客が接続を切った: {}", e.getMessage());
    }

    /** その他すべての未処理例外 (500) — スタックトレースを隠す */
    @ExceptionHandler(Exception.class)
    public ResponseEntity<ErrorResponse> handleGeneral(Exception e) {
        log.error("未処理例外: {}", e.getMessage(), e);
        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(ErrorResponse.builder()
                .status(500).error("Internal Server Error")
                .message("サーバーエラーが発生しました。管理者にお問い合わせください。")
                .timestamp(LocalDateTime.now()).build());
    }

    /**
     * トークン世代を確認できない（Codex 復審 P1-13）。
     *
     * <p>ログインもこれで倒れる —— 世代が分からないまま新しいトークンを配ると、
     * リセットで無効化したはずの世代を再び配ってしまう。
     * 401 ではなく 503 にするのは、利用者が再ログインしても直らない故障だから。</p>
     */
    @ExceptionHandler(com.scrapmetalrecycling.service.AuthTokenEpochService.TokenEpochUnavailableException.class)
    public ResponseEntity<java.util.Map<String, Object>> handleTokenEpochUnavailable(
            com.scrapmetalrecycling.service.AuthTokenEpochService.TokenEpochUnavailableException e) {
        log.error("トークン世代を確認できない: {}", e.getMessage());
        java.util.Map<String, Object> body = new java.util.HashMap<>();
        body.put("success", false);
        body.put("message", "認証基盤が一時的に利用できません。しばらくしてからお試しください");
        return ResponseEntity.status(org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE).body(body);
    }
}
