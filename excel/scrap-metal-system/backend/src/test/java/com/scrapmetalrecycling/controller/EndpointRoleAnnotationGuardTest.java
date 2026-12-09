package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.AgentChannelOnly;
import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.config.BeanDefinition;
import org.springframework.context.annotation.ClassPathScanningCandidateComponentProvider;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.core.type.filter.AnnotationTypeFilter;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.RequestMapping;

import java.lang.reflect.Method;
import java.util.Map;
import java.util.TreeSet;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 全端点の役割注解の守衛（権限監査 F7・2026-11-13）。
 *
 * <p>{@code RoleAuthInterceptor} は<b>注解が無ければ制限なし</b>で通す。だから端点を足したときに
 * {@code @RequireRole} を書き忘れても、どの試験も落ちなかった（F1 {@code PUT /counter/sessions/{id}/weighing}・
 * F2 {@code print-sent}／{@code reshow-ipad} はこうして漏れた）。</p>
 *
 * <p>ここでは {@code @*Mapping} の付いた全メソッドについて、メソッドかクラスに
 * {@code @RequireRole} か {@code @AgentChannelOnly} が在ることを求める。
 * どちらも無いものは {@link #UNRESTRICTED} に<b>理由つきで</b>載せる。
 * 新しい端点で落ちたら、まず注解を書く。白名単へ足すのは「本当に役割を問わない」ときだけ。</p>
 */
@DisplayName("全端点: @RequireRole か @AgentChannelOnly、無ければ理由つきの白名単")
class EndpointRoleAnnotationGuardTest {

    // ---- 白名単の理由（端点ごとに下のどれか 1 つを指す） ----

    /** 認証そのもの。ログイン前に叩く公開口（JwtAuthFilter.PUBLIC_PATHS）か、本人の JWT だけで足りる口。管理系はメソッド内で requireAdmin。 */
    static final String AUTH = "認証の口: 公開（PUBLIC_PATHS）か本人の JWT で足りる。管理系はメソッド内の requireAdmin";

    /** iPad 受付端末の通路。JWT ではなく X-Counter-Key をメソッド内（requireDevice / verify）で検証する。役割の概念が無い。 */
    static final String DEVICE = "受付端末の通路: X-Counter-Key をメソッド内で検証（JWT・役割を使わない）";

    /**
     * JWT を持つ職員なら誰でも（2026-11-13 時点の設計どおり）。役割は ADMIN / OPERATOR の 2 つだけで、
     * JWT は操作員にしか出ないので {@code @RequireRole({"ADMIN","OPERATOR"})} と同じ効き目。
     * 個別に締める（ADMIN 限定にする）かは大王の口径で、この守衛の範囲外（権限監査 F5/F6 参照）。
     * ⚠️ 新しい端点をここへ足さない —— 新しい端点は注解を書く。
     */
    static final String STAFF = "JWT 職員全員（従来の設計・ADMIN/OPERATOR と同値）。締めるかは大王の口径";

    /**
     * 店舗アプリの登録口（V212〔仮番〕）。鍵をまだ持たない PC が叩くので公開（JwtAuthFilter.PUBLIC_PATHS の {@code /store-agent/enroll}）。
     * 10 分・1 回きりの 6 桁を端点が自分で照合し、回数制限は受付と共有（CounterJoinAttemptLimiter）。受付端末の {@code CounterAgentController#enroll} と同じ形。
     */
    static final String STORE_ENROLL = "店舗アプリの登録: 公開の口で 6 桁を端点が照合（回数制限つき）。鍵を持つ前なので役割も代理の鍵も無い";

    /**
     * お客様に見せる「相場のうごき」頁（大王 2026-11-19 問答卡「不用登录的链接页」）。客の携帯・店の iPad で開くので公開
     * （JwtAuthFilter.PUBLIC_PATHS の {@code /public/metal-trend}）。読取専用・引数なしで、出すのは相場の円/kg と
     * 官网で公開済みの品目のいまの買取価格だけ（何を出さないかは MetalTrendControllerTest が守る）。
     */
    static final String EMERGENCY_RECOVER = "緊急ロックの紙の回復コード（裁定 300）: 特別アカウントがパスワードを忘れた・ロック中でも使う口なのでログイン前。端点がコードを照合する（回数制限・外れの理由は言わない・1 回きり）";
    static final String PUBLIC_TREND = "客向けの相場頁: 公開の読取専用。相場の円/kg と官网で公開済みの品目の買取価格だけ";

    /** 役割注解を持たない端点（{@code Class#method} → 理由）。2026-11-13 の時点の在庫で、増やさない。 */
    static final Map<String, String> UNRESTRICTED = Map.ofEntries(
            // AuthController（9）
            Map.entry("AuthController#changePassword", AUTH),
            Map.entry("AuthController#getBranding", AUTH),
            Map.entry("AuthController#getCurrentUser", AUTH),
            Map.entry("AuthController#getMarketBoard", AUTH),
            Map.entry("AuthController#getOperators", AUTH),
            Map.entry("AuthController#getPinPolicy", AUTH),
            Map.entry("AuthController#login", AUTH),
            Map.entry("AuthController#setPin", AUTH),
            Map.entry("AuthController#verifyPin", AUTH),
            // BillingRuleController（4）
            Map.entry("BillingRuleController#create", STAFF),
            Map.entry("BillingRuleController#delete", STAFF),
            Map.entry("BillingRuleController#getByCustomer", STAFF),
            Map.entry("BillingRuleController#update", STAFF),
            // CashBusinessContextController（1）
            Map.entry("CashBusinessContextController#get", STAFF),
            // CashBusinessController（2）
            Map.entry("CashBusinessController#cashReturn", STAFF),
            Map.entry("CashBusinessController#orderHandover", STAFF),
            // CashClosingController（4）
            Map.entry("CashClosingController#cancelCount", STAFF),
            Map.entry("CashClosingController#startCount", STAFF),
            Map.entry("CashClosingController#submitAttempt", STAFF),
            Map.entry("CashClosingController#workspace", STAFF),
            // CashControlController（7）
            Map.entry("CashControlController#cancelCustody", STAFF),
            Map.entry("CashControlController#confirmCustody", STAFF),
            Map.entry("CashControlController#event", STAFF),
            Map.entry("CashControlController#externalCash", STAFF),
            Map.entry("CashControlController#initiateCustody", STAFF),
            Map.entry("CashControlController#overview", STAFF),
            Map.entry("CashControlController#transfer", STAFF),
            // CashManagementController（43）
            Map.entry("CashManagementController#addDeposit", STAFF),
            Map.entry("CashManagementController#addExpense", STAFF),
            Map.entry("CashManagementController#addExpenseCategory", STAFF),
            Map.entry("CashManagementController#checkSlipConfirmed", STAFF),
            Map.entry("CashManagementController#clearOpeningBalance", STAFF),
            Map.entry("CashManagementController#clearStampOut", STAFF),
            Map.entry("CashManagementController#confirmSlip", STAFF),
            Map.entry("CashManagementController#deleteDeposit", STAFF),
            Map.entry("CashManagementController#deleteReplenish", STAFF),
            Map.entry("CashManagementController#deleteReplenishLine", STAFF),
            Map.entry("CashManagementController#deleteSettlementDraft", STAFF),
            Map.entry("CashManagementController#editReplenish", STAFF),
            Map.entry("CashManagementController#editReplenishLine", STAFF),
            Map.entry("CashManagementController#getCashCount", STAFF),
            Map.entry("CashManagementController#getDailySummary", STAFF),
            Map.entry("CashManagementController#getDayChanges", STAFF),
            Map.entry("CashManagementController#getDeposits", STAFF),
            Map.entry("CashManagementController#getExpenseCategories", STAFF),
            Map.entry("CashManagementController#getExpenses", STAFF),
            Map.entry("CashManagementController#getLedgerBundles", STAFF),
            Map.entry("CashManagementController#getLedgerChanges", STAFF),
            Map.entry("CashManagementController#getLedgerDailyTotals", STAFF),
            Map.entry("CashManagementController#getLedgerEntries", STAFF),
            Map.entry("CashManagementController#getLedgerMisfiled", STAFF),
            Map.entry("CashManagementController#getLedgerPending", STAFF),
            Map.entry("CashManagementController#getLedgerProductSummary", STAFF),
            Map.entry("CashManagementController#getLedgerQuantitySummary", STAFF),
            Map.entry("CashManagementController#getPettyCashMonth", STAFF),
            Map.entry("CashManagementController#getReplenishToday", STAFF),
            Map.entry("CashManagementController#getSettlementDraft", STAFF),
            Map.entry("CashManagementController#getSpentRows", STAFF),
            Map.entry("CashManagementController#getUnconfirmedSalesPartnerPurchases", STAFF),
            Map.entry("CashManagementController#markStampOut", STAFF),
            Map.entry("CashManagementController#putSettlementDraft", STAFF),
            Map.entry("CashManagementController#reconcile", STAFF),
            Map.entry("CashManagementController#replenish", STAFF),
            Map.entry("CashManagementController#restoreReplenish", STAFF),
            Map.entry("CashManagementController#restoreReplenishLine", STAFF),
            Map.entry("CashManagementController#saveCashCount", STAFF),
            Map.entry("CashManagementController#setOpeningBalance", STAFF),
            Map.entry("CashManagementController#supplementLedger", STAFF),
            Map.entry("CashManagementController#undoReplenishChange", STAFF),
            Map.entry("CashManagementController#updateDeposit", STAFF),
            // CommonRemarkController（6）
            Map.entry("CommonRemarkController#create", STAFF),
            Map.entry("CommonRemarkController#delete", STAFF),
            Map.entry("CommonRemarkController#getAll", STAFF),
            Map.entry("CommonRemarkController#getTopN", STAFF),
            Map.entry("CommonRemarkController#recordUse", STAFF),
            Map.entry("CommonRemarkController#update", STAFF),
            // CompanyLookupController（4）
            Map.entry("CompanyLookupController#activate", STAFF),
            Map.entry("CompanyLookupController#corporations", STAFF),
            Map.entry("CompanyLookupController#registrations", STAFF),
            Map.entry("CompanyLookupController#session", STAFF),
            // CompanySettingsController（2）
            Map.entry("CompanySettingsController#get", STAFF),
            Map.entry("CompanySettingsController#getNavigationDefaults", STAFF),
            // CounterAgentCompanyController（1）
            Map.entry("CounterAgentCompanyController#lookup", DEVICE),
            // CounterAgentController（22）
            Map.entry("CounterAgentController#code", DEVICE),
            Map.entry("CounterAgentController#companyCheck", DEVICE),
            Map.entry("CounterAgentController#confirm", DEVICE),
            Map.entry("CounterAgentController#current", DEVICE),
            Map.entry("CounterAgentController#declared", DEVICE),
            Map.entry("CounterAgentController#detailConfirmation", DEVICE),
            Map.entry("CounterAgentController#enroll", DEVICE),
            Map.entry("CounterAgentController#enter", DEVICE),
            Map.entry("CounterAgentController#idDocument", DEVICE),
            Map.entry("CounterAgentController#idExitRequest", DEVICE),
            Map.entry("CounterAgentController#join", DEVICE),
            Map.entry("CounterAgentController#poll", DEVICE),
            Map.entry("CounterAgentController#priceNotifySet", DEVICE),
            Map.entry("CounterAgentController#priceNotifyShown", DEVICE),
            Map.entry("CounterAgentController#priceNotifyState", DEVICE),
            Map.entry("CounterAgentController#reject", DEVICE),
            Map.entry("CounterAgentController#reviewShown", DEVICE),
            Map.entry("CounterAgentController#signature", DEVICE),
            Map.entry("CounterAgentController#splitNotSame", DEVICE),
            Map.entry("CounterAgentController#step", DEVICE),
            Map.entry("CounterAgentController#tabletNotice", DEVICE),
            Map.entry("CounterAgentController#testScan", DEVICE),
            // CounterAgentPerkController（2）
            Map.entry("CounterAgentPerkController#choice", DEVICE),
            Map.entry("CounterAgentPerkController#tray", DEVICE),
            // CounterAgentRegistrationController（4）
            Map.entry("CounterAgentRegistrationController#confirm", DEVICE),
            Map.entry("CounterAgentRegistrationController#resolveDocument", DEVICE),
            Map.entry("CounterAgentRegistrationController#select", DEVICE),
            Map.entry("CounterAgentRegistrationController#state", DEVICE),
            // CounterAgentScreenController（2）
            Map.entry("CounterAgentScreenController#config", DEVICE),
            Map.entry("CounterAgentScreenController#screen", DEVICE),
            // CounterAgentSlotController（2）
            Map.entry("CounterAgentSlotController#draw", DEVICE),
            Map.entry("CounterAgentSlotController#status", DEVICE),
            // CounterAgentUxController（1）
            Map.entry("CounterAgentUxController#append", DEVICE),
            // CounterAgentVoiceController（1）
            Map.entry("CounterAgentVoiceController#voiceCues", DEVICE),
            // CounterAgentVoiceFamiliarController（2）
            Map.entry("CounterAgentVoiceFamiliarController#pageSeen", DEVICE),
            Map.entry("CounterAgentVoiceFamiliarController#customer", DEVICE),
            // CounterController（19）
            Map.entry("CounterController#attachSlip", STAFF),
            Map.entry("CounterController#byTab", STAFF),
            Map.entry("CounterController#cancel", STAFF),
            Map.entry("CounterController#closeIpad", STAFF),
            Map.entry("CounterController#collect", STAFF),
            Map.entry("CounterController#detailConfirmation", STAFF),
            Map.entry("CounterController#detailConfirmationSignature", STAFF),
            Map.entry("CounterController#detailsReceipt", STAFF),
            Map.entry("CounterController#deviceState", STAFF),
            Map.entry("CounterController#display", STAFF),
            Map.entry("CounterController#find", STAFF),
            Map.entry("CounterController#plate", STAFF),
            Map.entry("CounterController#recoverSession", STAFF),
            Map.entry("CounterController#recoveryResult", STAFF),
            Map.entry("CounterController#releaseFromTab", STAFF),
            Map.entry("CounterController#request", STAFF),
            Map.entry("CounterController#resume", STAFF),
            Map.entry("CounterController#signature", STAFF),
            Map.entry("CounterController#suspend", STAFF),
            // CounterHandwritingController（1）
            Map.entry("CounterHandwritingController#recognize", DEVICE),
            // CustomerController（25）
            Map.entry("CustomerController#bulkImport", STAFF),
            Map.entry("CustomerController#create", STAFF),
            Map.entry("CustomerController#fillDeclaredFields", STAFF),
            Map.entry("CustomerController#findByExactPlateNo", STAFF),
            Map.entry("CustomerController#findByInvoiceRegistration", STAFF),
            Map.entry("CustomerController#findSameName", STAFF),
            Map.entry("CustomerController#getAll", STAFF),
            Map.entry("CustomerController#getById", STAFF),
            Map.entry("CustomerController#getCustomerDetail", STAFF),
            Map.entry("CustomerController#getCustomerTransactions", STAFF),
            Map.entry("CustomerController#getPlateRegions", STAFF),
            Map.entry("CustomerController#getRegions", STAFF),
            Map.entry("CustomerController#guessCategory", STAFF),
            Map.entry("CustomerController#history", STAFF),
            Map.entry("CustomerController#listFormerIdentities", STAFF),
            Map.entry("CustomerController#listSalesPartners", STAFF),
            Map.entry("CustomerController#photoThumbs", STAFF),
            Map.entry("CustomerController#recentPlates", STAFF),
            Map.entry("CustomerController#search", STAFF),
            Map.entry("CustomerController#searchByPlateNo", STAFF),
            Map.entry("CustomerController#searchByPlateNoPrefix", STAFF),
            Map.entry("CustomerController#searchByRegion", STAFF),
            Map.entry("CustomerController#update", STAFF),
            Map.entry("CustomerController#updatePhoto", STAFF),
            Map.entry("CustomerController#updatePlateDetails", STAFF),
            // CustomerIdDocumentController（11）
            Map.entry("CustomerIdDocumentController#applyOcr", STAFF),
            Map.entry("CustomerIdDocumentController#attach", STAFF),
            Map.entry("CustomerIdDocumentController#cancelScan", STAFF),
            Map.entry("CustomerIdDocumentController#mark", STAFF),
            Map.entry("CustomerIdDocumentController#markReviewed", STAFF),
            Map.entry("CustomerIdDocumentController#ocr", STAFF),
            Map.entry("CustomerIdDocumentController#requestScan", STAFF),
            Map.entry("CustomerIdDocumentController#scanJob", STAFF),
            Map.entry("CustomerIdDocumentController#status", STAFF),
            Map.entry("CustomerIdDocumentController#transcribe", STAFF),
            Map.entry("CustomerIdDocumentController#upload", STAFF),
            // CustomerIdDocumentIntakeController（6）
            Map.entry("CustomerIdDocumentIntakeController#cancelScan", STAFF),
            Map.entry("CustomerIdDocumentIntakeController#list", STAFF),
            Map.entry("CustomerIdDocumentIntakeController#requestScan", STAFF),
            Map.entry("CustomerIdDocumentIntakeController#scanJob", STAFF),
            Map.entry("CustomerIdDocumentIntakeController#triage", STAFF),
            Map.entry("CustomerIdDocumentIntakeController#upload", STAFF),
            // CustomerProfileGapController（1）
            Map.entry("CustomerProfileGapController#list", STAFF),
            // ExpenseAccountController（1）
            Map.entry("ExpenseAccountController#options", STAFF),
            // FavoriteProductController（3）
            Map.entry("FavoriteProductController#getTopProducts", STAFF),
            Map.entry("FavoriteProductController#recordUse", STAFF),
            Map.entry("FavoriteProductController#toggleFavorite", STAFF),
            // InvoiceController（3）
            Map.entry("InvoiceController#create", STAFF),
            Map.entry("InvoiceController#delete", STAFF),
            Map.entry("InvoiceController#getByCustomer", STAFF),
            // EmergencyLockController（1）
            Map.entry("EmergencyLockController#recover", EMERGENCY_RECOVER),
            // MetalTrendController（1）
            Map.entry("MetalTrendController#get", PUBLIC_TREND),
            // DemoController（1・ほかは @RequireRole）
            Map.entry("DemoController#status", "デモ環境の札: 公開の読取専用。DEMO_MODE か否かの 1 ビットだけ（本番は常に false）"),
            // NotificationController（2）
            Map.entry("NotificationController#downloadSlipPdf", STAFF),
            Map.entry("NotificationController#getNotificationStatus", STAFF),
            // NtaLookupController（6）
            Map.entry("NtaLookupController#companyCandidates", STAFF),
            Map.entry("NtaLookupController#companyNameReviews", STAFF),
            Map.entry("NtaLookupController#companySearch", STAFF),
            Map.entry("NtaLookupController#corporations", STAFF),
            Map.entry("NtaLookupController#registrations", STAFF),
            Map.entry("NtaLookupController#status", STAFF),
            // OperatorController（1）
            Map.entry("OperatorController#getAll", STAFF),
            // PayLaterController（4）
            Map.entry("PayLaterController#bySlipNo", STAFF),
            Map.entry("PayLaterController#list", STAFF),
            Map.entry("PayLaterController#pay", STAFF),
            Map.entry("PayLaterController#summary", STAFF),
            // PayableController（8）
            Map.entry("PayableController#bankReconciliation", STAFF),
            Map.entry("PayableController#lastTransferAccount", STAFF),
            Map.entry("PayableController#list", STAFF),
            Map.entry("PayableController#listPayments", STAFF),
            Map.entry("PayableController#reconcileBankPayment", STAFF),
            Map.entry("PayableController#recordPayment", STAFF),
            Map.entry("PayableController#statementPdf", STAFF),
            Map.entry("PayableController#summary", STAFF),
            // PcTraceController（2）
            Map.entry("PcTraceController#append", STAFF),
            Map.entry("PcTraceController#settings", STAFF),
            // PlateSuggestionController（3・裁定 297 で plate-combos / plate-region-classes を足した。隣の plate-suggestions と同じ口径）
            Map.entry("PlateSuggestionController#getPlateCombos", STAFF),
            Map.entry("PlateSuggestionController#getPlateRegionClasses", STAFF),
            Map.entry("PlateSuggestionController#getPlateSuggestions", STAFF),
            // PostalAddressController（7）
            Map.entry("PostalAddressController#byCode", STAFF),
            Map.entry("PostalAddressController#byTown", STAFF),
            Map.entry("PostalAddressController#cities", STAFF),
            Map.entry("PostalAddressController#flatPrefectures", STAFF),
            Map.entry("PostalAddressController#regions", STAFF),
            Map.entry("PostalAddressController#status", STAFF),
            Map.entry("PostalAddressController#towns", STAFF),
            // PriceCenterController（19）
            Map.entry("PriceCenterController#deleteProductImage", STAFF),
            Map.entry("PriceCenterController#deleteProductPriceRelation", STAFF),
            Map.entry("PriceCenterController#history", STAFF),
            Map.entry("PriceCenterController#items", STAFF),
            Map.entry("PriceCenterController#patch", STAFF),
            Map.entry("PriceCenterController#patchProduct", STAFF),
            Map.entry("PriceCenterController#patchProducts", STAFF),
            Map.entry("PriceCenterController#previewProductImport", STAFF),
            Map.entry("PriceCenterController#previewProductImportXlsx", STAFF),
            Map.entry("PriceCenterController#productHistory", STAFF),
            Map.entry("PriceCenterController#productImage", STAFF),
            Map.entry("PriceCenterController#productImportTemplate", STAFF),
            Map.entry("PriceCenterController#productPriceRelations", STAFF),
            Map.entry("PriceCenterController#products", STAFF),
            Map.entry("PriceCenterController#saveProductImage", STAFF),
            Map.entry("PriceCenterController#saveProductImport", STAFF),
            Map.entry("PriceCenterController#saveProductImportXlsx", STAFF),
            Map.entry("PriceCenterController#saveProductPriceRelation", STAFF),
            Map.entry("PriceCenterController#sync", STAFF),
            // PrintController（6）
            Map.entry("PrintController#closeTask", STAFF),
            Map.entry("PrintController#countTasks", STAFF),
            Map.entry("PrintController#listTasks", STAFF),
            Map.entry("PrintController#printPdf", STAFF),
            Map.entry("PrintController#printPdfGroup", STAFF),
            Map.entry("PrintController#printResult", STAFF),
            // ProductController（18）
            Map.entry("ProductController#activate", STAFF),
            Map.entry("ProductController#batchMoveCategory", STAFF),
            Map.entry("ProductController#create", STAFF),
            Map.entry("ProductController#deactivate", STAFF),
            Map.entry("ProductController#getAll", STAFF),
            Map.entry("ProductController#getAllIncludeInactive", STAFF),
            Map.entry("ProductController#getAutoCreated", STAFF),
            Map.entry("ProductController#getByCategory", STAFF),
            Map.entry("ProductController#getById", STAFF),
            Map.entry("ProductController#getCategories", STAFF),
            Map.entry("ProductController#getPriceHistory", STAFF),
            Map.entry("ProductController#getRecentPriceChanges", STAFF),
            Map.entry("ProductController#getRecentProductChanges", STAFF),
            Map.entry("ProductController#getProductChangesBetween", STAFF),
            Map.entry("ProductController#priceChangeReportPdf", STAFF),
            Map.entry("ProductController#priceChangeReportSummary", STAFF),
            Map.entry("ProductController#reorder", STAFF),
            Map.entry("ProductController#update", STAFF),
            Map.entry("ProductController#usageCounts", STAFF),
            // ScannerAgentController（1）
            Map.entry("ScannerAgentController#status", STAFF),
            // SlipContinuationController（3）
            Map.entry("SlipContinuationController#group", STAFF),
            Map.entry("SlipContinuationController#plan", STAFF),
            Map.entry("SlipContinuationController#splitBundle", STAFF),
            // SlipController（14）
            Map.entry("SlipController#auditLogs", STAFF),
            Map.entry("SlipController#cancelPrint", STAFF),
            Map.entry("SlipController#checkDuplicate", STAFF),
            Map.entry("SlipController#confirmSaleRecord", STAFF),
            Map.entry("SlipController#create", STAFF),
            Map.entry("SlipController#executeActions", STAFF),
            Map.entry("SlipController#getById", STAFF),
            Map.entry("SlipController#getPrintData", STAFF),
            Map.entry("SlipController#getSalePriceReferences", STAFF),
            Map.entry("SlipController#getTodaySlips", STAFF),
            Map.entry("SlipController#markAsPrinted", STAFF),
            Map.entry("SlipController#offSlipCharges", STAFF),
            Map.entry("SlipController#search", STAFF),
            Map.entry("SlipController#update", STAFF),
            // SlipDraftController（10）
            Map.entry("SlipDraftController#cancelPending", STAFF),
            Map.entry("SlipDraftController#create", STAFF),
            Map.entry("SlipDraftController#delete", STAFF),
            Map.entry("SlipDraftController#get", STAFF),
            Map.entry("SlipDraftController#list", STAFF),
            Map.entry("SlipDraftController#markWaiting", STAFF),
            Map.entry("SlipDraftController#pending", STAFF),
            Map.entry("SlipDraftController#state", STAFF),
            Map.entry("SlipDraftController#take", STAFF),
            Map.entry("SlipDraftController#update", STAFF),
            // SlipPhotoController（4）
            Map.entry("SlipPhotoController#addPhoto", STAFF),
            Map.entry("SlipPhotoController#getPhoto", STAFF),
            Map.entry("SlipPhotoController#listPhotos", STAFF),
            Map.entry("SlipPhotoController#photoThumbs", STAFF),
            // SlipPrintSnapshotController（2）
            Map.entry("SlipPrintSnapshotController#pdf", STAFF),
            Map.entry("SlipPrintSnapshotController#versions", STAFF),
            // StatisticsController（1）
            Map.entry("StatisticsController#getDashboardV2", STAFF),
            // StoreAgentController（1）—— 店舗アプリ 第 1 期（V212〔仮番〕・裁定 269〔仮番〕）。config / heartbeat は @AgentChannelOnly
            Map.entry("StoreAgentController#enroll", STORE_ENROLL)
    );

    @Test
    void everyEndpointDeclaresWhoMayCallIt() throws Exception {
        ClassPathScanningCandidateComponentProvider scan = new ClassPathScanningCandidateComponentProvider(false);
        scan.addIncludeFilter(new AnnotationTypeFilter(Controller.class));   // @RestController も含む

        int controllers = 0;
        int endpoints = 0;
        TreeSet<String> missing = new TreeSet<>();
        TreeSet<String> seen = new TreeSet<>();
        TreeSet<String> listedButGuarded = new TreeSet<>();
        for (BeanDefinition bd : scan.findCandidateComponents("com.scrapmetalrecycling")) {
            Class<?> type = Class.forName(bd.getBeanClassName());
            // 試験用の替え玉 Controller（test-classes に居る）は本番に載らないので数えない
            if (type.getProtectionDomain().getCodeSource().getLocation().getPath().contains("test-classes")) continue;
            controllers++;
            boolean classGuarded = guarded(type);
            for (Method m : type.getDeclaredMethods()) {
                if (!AnnotatedElementUtils.hasAnnotation(m, RequestMapping.class)) continue;
                endpoints++;
                String key = type.getSimpleName() + "#" + m.getName();
                seen.add(key);
                boolean annotated = classGuarded || guarded(m);
                if (annotated && UNRESTRICTED.containsKey(key)) listedButGuarded.add(key);
                if (annotated || UNRESTRICTED.containsKey(key)) continue;
                missing.add(key);
            }
        }

        // 母数: 走査が空振りして 0 件で緑にならないこと
        assertThat(controllers).as("Controller を拾えていない").isGreaterThan(100);
        assertThat(endpoints).as("端点を拾えていない").isGreaterThan(500);
        assertThat(seen).as("既知の端点を拾えていない").contains("CounterController#weighing", "SlipController#create");

        TreeSet<String> stale = new TreeSet<>(UNRESTRICTED.keySet());
        stale.removeAll(seen);
        assertThat(stale).as("白名単に在るのに端点が無い（消えた・改名した。白名単から外す）").isEmpty();

        assertThat(listedButGuarded).as("注解を書いたのに白名単に残っている（白名単から外す）").isEmpty();

        assertThat(missing)
                .as("役割注解の無い端点。@RequireRole（または代理なら @AgentChannelOnly）を書く。"
                        + "本当に役割を問わないなら UNRESTRICTED へ理由つきで足す")
                .isEmpty();
    }

    private static boolean guarded(java.lang.reflect.AnnotatedElement e) {
        return AnnotatedElementUtils.hasAnnotation(e, RequireRole.class)
                || AnnotatedElementUtils.hasAnnotation(e, AgentChannelOnly.class);
    }
}
