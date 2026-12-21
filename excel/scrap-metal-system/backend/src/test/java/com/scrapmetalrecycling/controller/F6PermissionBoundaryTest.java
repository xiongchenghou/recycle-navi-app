package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * F6 前台/後台分離の権限境界テスト
 *
 * <p>方針: 「メニューから隠す」は分離ではない。メニュー / ルート / API の三層を
 * 揃えて初めて境界になる。このテストは API 層の境界をリフレクションで固定する。
 *
 * <ul>
 *   <li>モスボール（売却側 3 Controller）: クラスレベル ADMIN</li>
 *   <li>統計: dashboard-v2 と VBA チャネル以外はメソッドレベル ADMIN</li>
 *   <li>経費科目: 読み取り 3 端点も ADMIN（かつて「前端は二重に隠すが API は素通し」
 *       だった実穴を塞いだ — 退行させない）</li>
 *   <li>通知設定: テスト送信 2 端点は ADMIN（任意の操作員が発信器として
 *       使える状態だった）</li>
 *   <li>操作員管理: 管理系端点はすべて ADMIN</li>
 *   <li>伝票入力が使う主データ書込み（PUT /products/{id}）は業主決定により
 *       ロール制限を付けない — 誤って締めると開単が壊れる</li>
 * </ul>
 */
@DisplayName("F6 前台/後台分離 権限境界テスト")
class F6PermissionBoundaryTest {

    // ========== モスボール（売却側） ==========

    @Test
    @DisplayName("売却側 3 Controller はクラスレベル ADMIN（モスボール）")
    void mothballedControllersAreAdminOnly() {
        for (Class<?> c : new Class<?>[]{
                ShipmentController.class, InventoryController.class, PaymentController.class}) {
            RequireRole ann = c.getAnnotation(RequireRole.class);
            assertThat(ann).as("%s のクラスレベル @RequireRole", c.getSimpleName()).isNotNull();
            assertThat(ann.value()).containsExactly("ADMIN");
        }
    }

    // ========== 金属行情の周报・快报（大王 2026-10-31） ==========

    @Test
    @DisplayName("金属行情の見本・試し送りはクラスレベル ADMIN（試し送りはメール発信器になる）")
    void metalMarketReportIsAdminOnly() {
        RequireRole ann = MetalMarketReportController.class.getAnnotation(RequireRole.class);
        assertThat(ann).as("MetalMarketReportController のクラスレベル @RequireRole").isNotNull();
        assertThat(ann.value()).containsExactly("ADMIN");
    }

    // ========== 来場カメラの来車（大王 2026-11-10） ==========

    @Test
    @DisplayName("来車: /yard/arrivals/* は全部 ADMIN+OPERATOR（開単の画面が使う・無注解で素通しにしない）")
    void yardArrivalsAreOperational() {
        int endpoints = 0;
        for (Method m : YardArrivalController.class.getDeclaredMethods()) {
            if (!isEndpoint(m)) continue;
            endpoints++;
            RequireRole ann = m.getAnnotation(RequireRole.class);
            assertThat(ann).as("%s の @RequireRole", m.getName()).isNotNull();
            assertThat(ann.value()).as(m.getName()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
        }
        // 母数: list・scale-now（裁定 323〔仮番〕）・wait・plate-image・dismiss・restore の 6 本（0 本で空転させない）
        assertThat(endpoints).isEqualTo(6);
    }

    @Test
    @DisplayName("看车牌: /yard/plate-look/* は全部 ADMIN+OPERATOR（開単の画面が使う・無注解で素通しにしない）")
    void yardPlateLookIsOperational() {
        int endpoints = 0;
        for (Method m : YardPlateLookController.class.getDeclaredMethods()) {
            if (!isEndpoint(m)) continue;
            endpoints++;
            RequireRole ann = m.getAnnotation(RequireRole.class);
            assertThat(ann).as("%s の @RequireRole", m.getName()).isNotNull();
            assertThat(ann.value()).as(m.getName()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
        }
        // 母数: availability・start・look・image・stop の 5 本
        assertThat(endpoints).isEqualTo(5);
    }

    // ========== 商品の統合（裁定 284〔仮番〕・A 査読 11-16） ==========

    @Test
    @DisplayName("商品の統合: 見積り・統合・一覧・元に戻すの 4 本とも ADMIN だけ（履歴の品名を書き換えるので操作員には開かない）")
    void productMergeIsAdminOnly() {
        int endpoints = 0;
        for (Method m : ProductMergeController.class.getDeclaredMethods()) {
            if (!isEndpoint(m)) continue;
            endpoints++;
            RequireRole ann = m.getAnnotation(RequireRole.class);
            assertThat(ann).as("%s の @RequireRole", m.getName()).isNotNull();
            assertThat(ann.value()).as(m.getName()).containsExactly("ADMIN");
        }
        // 母数: merge-preview・merge-into・merges・restore の 4 本（0 本で空転させない）
        assertThat(endpoints).isEqualTo(4);
    }

    // ========== 秤の自動読取（#1075・A 査読 10-24） ==========

    @Test
    @DisplayName("秤: 開関・切り下げ単位を変える PUT /scale/settings は ADMIN だけ、他の /scale/* は ADMIN+OPERATOR")
    void scaleSettingsWriteIsAdminAndTheRestIsOperational() {
        Method put = Arrays.stream(ScaleController.class.getDeclaredMethods())
                .filter(m -> m.getName().equals("putSettings")).findFirst().orElseThrow();
        assertThat(put.getAnnotation(RequireRole.class)).as("putSettings の @RequireRole").isNotNull();
        assertThat(put.getAnnotation(RequireRole.class).value()).containsExactly("ADMIN");
        assertThat(ScaleController.class.getAnnotation(RequireRole.class))
                .as("クラスレベルで締めると OPERATOR の取り入れが止まる").isNull();

        int endpoints = 0;
        for (Method m : ScaleController.class.getDeclaredMethods()) {
            if (!isEndpoint(m) || m.getName().equals("putSettings")) continue;
            endpoints++;
            RequireRole ann = m.getAnnotation(RequireRole.class);
            assertThat(ann).as("%s の @RequireRole", m.getName()).isNotNull();
            assertThat(ann.value()).as(m.getName()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
        }
        // 母数: status・wait・take・discard・link-slip・command・command/{id}・GET settings の 8 本（0 本で空転させない）
        assertThat(endpoints).isEqualTo(8);
    }

    @Test
    @DisplayName("大秤履歴: 見る・入れるは全登録員、保存期限と削除の 6 本は ADMIN だけ（裁定 229）")
    void scaleHistoryAdminOnlyAreSettingsAndPurge() {
        java.util.Set<String> adminOnly = java.util.Set.of(
                "settings", "retentionPreview", "setRetention", "purgePreview", "purge", "purges");
        int admin = 0;
        int all = 0;
        for (Method m : com.scrapmetalrecycling.controller.ScaleHistoryController.class.getDeclaredMethods()) {
            if (!isEndpoint(m)) continue;
            RequireRole ann = m.getAnnotation(RequireRole.class);
            assertThat(ann).as("%s の @RequireRole", m.getName()).isNotNull();
            if (adminOnly.contains(m.getName())) {
                assertThat(ann.value()).as(m.getName()).containsExactly("ADMIN");
                admin++;
            } else {
                assertThat(ann.value()).as(m.getName()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
                all++;
            }
        }
        // 母数（0 本で空転させない）
        assertThat(admin).isEqualTo(6);
        assertThat(all).isEqualTo(14); // 12-21 /curve（重量の動き）で 14。11-29 /take-plates・/usual-tare（開単頁の秤上ナンバー・ふだんの空車）で 13。11-09 /trucks（按车看・裁定 247）で 9、11-10 /trucks-range（日付範囲・裁定 248）で 10、11-24 /by-cam-plate（秤の上の車のナンバー・V231〔仮番〕）で 11
    }

    // ========== 会社名の確認（2026-10-18・#966 A 査読） ==========

    @Test
    @DisplayName("会社名の確認: 係員の resolve（主档を直す）と札の ack は ADMIN+OPERATOR —— 外すと JWT さえあれば誰でも会社名を書き換えられる")
    void counterCompanyCheckStaffEndpointsRequireRole() {
        for (String name : new String[]{"resolveCompanyCheck", "ackCompanyCheck"}) {
            Method m = Arrays.stream(CounterController.class.getDeclaredMethods())
                    .filter(x -> x.getName().equals(name)).findFirst().orElseThrow();
            RequireRole ann = m.getAnnotation(RequireRole.class);
            assertThat(ann).as("%s の @RequireRole", name).isNotNull();
            assertThat(ann.value()).as(name).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
        }
    }

    @Test
    @DisplayName("証件の自動更新カードの apply／keep は ADMIN+OPERATOR（裁定 190〔仮番〕）—— 外すと外場の係の JWT が service の判定まで届く")
    void counterAutofillEndpointsRequireRole() {
        for (String name : new String[]{"applyAutofill", "keepAutofill"}) {
            Method m = Arrays.stream(CounterController.class.getDeclaredMethods())
                    .filter(x -> x.getName().equals(name)).findFirst().orElseThrow();
            RequireRole ann = m.getAnnotation(RequireRole.class);
            assertThat(ann).as("%s の @RequireRole", name).isNotNull();
            assertThat(ann.value()).as(name).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
        }
    }

    @Test
    @DisplayName("OCR iPad の「いま更新」POST /counter/devices/{id}/reload は ADMIN だけ —— 外すと JWT さえあれば誰でも接客中の iPad を読み直させられる（#1152 A 査読）")
    void counterDeviceReloadIsAdminOnly() {
        Method m = Arrays.stream(CounterController.class.getDeclaredMethods())
                .filter(x -> x.getName().equals("reloadDevice")).findFirst().orElseThrow();
        RequireRole ann = m.getAnnotation(RequireRole.class);
        assertThat(ann).as("reloadDevice の @RequireRole").isNotNull();
        assertThat(ann.value()).containsExactly("ADMIN");
    }

    @Test
    @DisplayName("履歴の印刷前に署名を結ぶ POST /counter/slips/{id}/link-signature-for-print は ADMIN/OPERATOR —— 受付を伝票へ結び主档・台帳を書く口（裁定 252〔仮番〕）")
    void counterHistoryPrintLinkRequiresRole() {
        Method m = Arrays.stream(CounterController.class.getDeclaredMethods())
                .filter(x -> x.getName().equals("linkSignatureForPrint")).findFirst().orElseThrow();
        RequireRole ann = m.getAnnotation(RequireRole.class);
        assertThat(ann).as("linkSignatureForPrint の @RequireRole").isNotNull();
        assertThat(ann.value()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
    }

    @Test
    @DisplayName("履歴から刷った POST /counter/slips/{id}/print-sent は ADMIN/OPERATOR —— 客の iPad の明細を閉じる口（裁定 253〔仮番〕）")
    void counterSlipPrintSentRequiresRole() {
        Method m = Arrays.stream(CounterController.class.getDeclaredMethods())
                .filter(x -> x.getName().equals("slipPrintSent")).findFirst().orElseThrow();
        RequireRole ann = m.getAnnotation(RequireRole.class);
        assertThat(ann).as("slipPrintSent の @RequireRole").isNotNull();
        assertThat(ann.value()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
    }

    @Test
    @DisplayName("ログイン締め出しの一覧 GET /operators/login-locks と解除 POST /operators/{id}/login-unlock は ADMIN だけ —— 外すと締め出しを誰でも解け、総当たりの錠が意味を失う（裁定 285〔仮番〕）")
    void operatorLoginLockIsAdminOnly() {
        for (String name : new String[]{"listLocks", "unlock"}) {
            Method m = Arrays.stream(OperatorLoginLockController.class.getDeclaredMethods())
                    .filter(x -> x.getName().equals(name)).findFirst().orElseThrow();
            RequireRole ann = m.getAnnotation(RequireRole.class);
            assertThat(ann).as(name + " の @RequireRole").isNotNull();
            assertThat(ann.value()).as(name).containsExactly("ADMIN");
        }
    }

    @Test
    @DisplayName("商品管理の価格表 PUT /products/price-grid は ADMIN だけ（大王 2026-10-28「价格表整张只有管理员能改」・裁定 155）")
    void productPriceGridIsAdminOnly() {
        Method m = Arrays.stream(ProductController.class.getDeclaredMethods())
                .filter(x -> x.getName().equals("savePriceGrid")).findFirst().orElseThrow();
        RequireRole ann = m.getAnnotation(RequireRole.class);
        assertThat(ann).as("savePriceGrid の @RequireRole").isNotNull();
        assertThat(ann.value()).containsExactly("ADMIN");
    }

    private static boolean isEndpoint(Method m) {
        return Arrays.stream(m.getAnnotations()).anyMatch(a -> {
            String n = a.annotationType().getSimpleName();
            return n.equals("GetMapping") || n.equals("PostMapping") || n.equals("PutMapping")
                    || n.equals("DeleteMapping") || n.equals("PatchMapping") || n.equals("RequestMapping");
        });
    }

    @Test
    @DisplayName("法定台帳はクラスレベル ADMIN・端点ごとの @RequireRole で緩めない（署名後の台帳補いの画面も ADMIN だけ・2026-11-14）")
    void legalLedgerControllerIsAdminOnly() {
        Class<?> c = com.scrapmetalrecycling.controller.LegalLedgerController.class;
        RequireRole ann = c.getAnnotation(RequireRole.class);
        assertThat(ann).as("LegalLedgerController のクラスレベル @RequireRole").isNotNull();
        assertThat(ann.value()).containsExactly("ADMIN");
        for (java.lang.reflect.Method m : c.getDeclaredMethods()) {
            RequireRole onMethod = m.getAnnotation(RequireRole.class);
            if (onMethod != null) {
                assertThat(onMethod.value()).as("%s の @RequireRole は ADMIN のまま", m.getName()).containsExactly("ADMIN");
            }
        }
    }

    @Test
    @DisplayName("売鉄記録はクラスレベル ADMIN — 売上は経営数字（F8-B4、追加のみ）")
    void salesRecordControllerIsAdminOnly() {
        RequireRole ann = com.scrapmetalrecycling.controller.SalesRecordController.class
                .getAnnotation(RequireRole.class);
        assertThat(ann).as("SalesRecordController のクラスレベル @RequireRole").isNotNull();
        assertThat(ann.value()).containsExactly("ADMIN");
    }

    @Test
    @DisplayName("売鉄記録の検収（/sales-records/inspection・裁定 258/261）はクラスレベル ADMIN・端点ごとの @RequireRole で緩めない")
    void salesInspectionControllerIsAdminOnly() {
        Class<?> c = SalesInspectionController.class;
        RequireRole ann = c.getAnnotation(RequireRole.class);
        assertThat(ann).as("SalesInspectionController のクラスレベル @RequireRole").isNotNull();
        assertThat(ann.value()).containsExactly("ADMIN");
        // 門番（RoleAuthInterceptor）はメソッドの注解をクラスより先に読む —— 1 端点にでも
        // @RequireRole({"ADMIN","OPERATOR"}) を付けると、その端点だけ操作員へ開く。
        Method[] endpoints = Arrays.stream(c.getDeclaredMethods()).filter(F6PermissionBoundaryTest::isEndpoint)
                .toArray(Method[]::new);
        assertThat(endpoints).as("検収の端点の母数（入金・訂正・原本・明細書・税理士の印・条件）").hasSizeGreaterThanOrEqualTo(20);
        for (Method m : endpoints) {
            assertThat(org.springframework.core.annotation.AnnotatedElementUtils.findMergedAnnotation(m, RequireRole.class))
                    .as(m.getName() + " にメソッドレベルの @RequireRole（クラスの ADMIN を上書きする）").isNull();
        }
    }

    @Test
    @DisplayName("売鉄 G 買主の引き方（/sales-records/inspection/deduction-tendency・裁定 282〔仮番〕）はクラスレベル ADMIN・読むだけ・端点で緩めない")
    void saleDeductionTendencyIsAdminReadOnly() {
        Class<?> c = SaleDeductionTendencyController.class;
        RequireRole ann = c.getAnnotation(RequireRole.class);
        assertThat(ann).as("SaleDeductionTendencyController のクラスレベル @RequireRole").isNotNull();
        assertThat(ann.value()).containsExactly("ADMIN");
        Method[] endpoints = Arrays.stream(c.getDeclaredMethods()).filter(F6PermissionBoundaryTest::isEndpoint)
                .toArray(Method[]::new);
        assertThat(endpoints).as("端点は GET 2 本だけ（伝票の品名・買主の札）").hasSize(2);
        for (Method m : endpoints) {
            assertThat(m.getAnnotation(org.springframework.web.bind.annotation.GetMapping.class)).as(m.getName() + " は GET").isNotNull();
            assertThat(org.springframework.core.annotation.AnnotatedElementUtils.findMergedAnnotation(m, RequireRole.class))
                    .as(m.getName() + " にメソッドレベルの @RequireRole").isNull();
        }
    }

    @Test
    @DisplayName("売鉄記録に書き込みエンドポイントが無い（金額の訂正は元伝票を直す経路だけ）")
    void salesRecordHasNoWriteEndpoints() {
        for (java.lang.reflect.Method m :
                com.scrapmetalrecycling.controller.SalesRecordController.class.getDeclaredMethods()) {
            assertThat(m.getAnnotation(org.springframework.web.bind.annotation.PostMapping.class))
                    .as(m.getName() + " に @PostMapping").isNull();
            assertThat(m.getAnnotation(org.springframework.web.bind.annotation.PutMapping.class))
                    .as(m.getName() + " に @PutMapping").isNull();
            assertThat(m.getAnnotation(org.springframework.web.bind.annotation.PatchMapping.class))
                    .as(m.getName() + " に @PatchMapping").isNull();
            assertThat(m.getAnnotation(org.springframework.web.bind.annotation.DeleteMapping.class))
                    .as(m.getName() + " に @DeleteMapping").isNull();
        }
    }

    @Test
    @DisplayName("仕入記録は ADMIN / OPERATOR — 現場担当者が自分の仕入を確認できる")
    void purchaseMatrixControllerAllowsOperationalRoles() {
        RequireRole ann = com.scrapmetalrecycling.controller.PurchaseMatrixController.class
                .getAnnotation(RequireRole.class);
        assertThat(ann).as("PurchaseMatrixController のクラスレベル @RequireRole").isNotNull();
        assertThat(ann.value()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
    }

    @Test
    @DisplayName("取引履歴の期間集計は ADMIN / OPERATOR の両方が見られ（大王 2026-10-10 R1）、端点は読み取り（GET）だけ")
    void slipHistorySummaryAllowsOperationalRolesAndEndpointsAreReadOnly() throws Exception {
        Method summary = Arrays.stream(com.scrapmetalrecycling.controller.SlipHistoryController.class.getDeclaredMethods())
                .filter(m -> m.getName().equals("summary")).findFirst().orElseThrow();
        RequireRole ann = summary.getAnnotation(RequireRole.class);
        assertThat(ann).as("summary の @RequireRole").isNotNull();
        assertThat(ann.value()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
        Method known = com.scrapmetalrecycling.controller.SlipHistoryController.class.getDeclaredMethod("customerKnown", String.class);
        assertThat(known.getAnnotation(RequireRole.class).value()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
        for (Method m : com.scrapmetalrecycling.controller.SlipHistoryController.class.getDeclaredMethods()) {
            boolean mapped = Arrays.stream(m.getAnnotations()).anyMatch(a ->
                    a.annotationType().getName().startsWith("org.springframework.web.bind.annotation.")
                            && a.annotationType().getSimpleName().endsWith("Mapping"));
            if (!mapped) continue;
            assertThat(m.getAnnotation(org.springframework.web.bind.annotation.GetMapping.class))
                    .as(m.getName() + " は読み取り（GET）だけ").isNotNull();
        }
    }

    @Test
    @DisplayName("外場新建の札 /field/plate-known はクラスに ADMIN / OPERATOR（開単の画面が引く・無注解で素通しにしない）・読み取り（GET）だけ")
    void fieldPlateKnownIsOperationalAndReadOnly() {
        Class<?> c = FieldPlateKnownController.class;
        RequireRole ann = c.getAnnotation(RequireRole.class);
        assertThat(ann).as("FieldPlateKnownController のクラスレベル @RequireRole").isNotNull();
        assertThat(ann.value()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
        int mapped = 0;
        for (Method m : c.getDeclaredMethods()) {
            boolean isMapping = Arrays.stream(m.getAnnotations()).anyMatch(a ->
                    a.annotationType().getName().startsWith("org.springframework.web.bind.annotation.")
                            && a.annotationType().getSimpleName().endsWith("Mapping"));
            if (!isMapping) continue;
            mapped++;
            assertThat(m.getAnnotation(org.springframework.web.bind.annotation.GetMapping.class))
                    .as(m.getName() + " は読み取り（GET）だけ").isNotNull();
        }
        assertThat(mapped).as("端点の数（0 なら走査が空振り）").isEqualTo(1);
    }

    @Test
    @DisplayName("仕入記録に書き込みエンドポイントが無い（出納帳の行を外す/補記入するだけで数字が変わる）")
    void purchaseMatrixHasNoWriteEndpoints() {
        for (java.lang.reflect.Method m :
                com.scrapmetalrecycling.controller.PurchaseMatrixController.class.getDeclaredMethods()) {
            assertThat(m.getAnnotation(org.springframework.web.bind.annotation.PostMapping.class))
                    .as(m.getName() + " に @PostMapping").isNull();
            assertThat(m.getAnnotation(org.springframework.web.bind.annotation.PutMapping.class))
                    .as(m.getName() + " に @PutMapping").isNull();
            assertThat(m.getAnnotation(org.springframework.web.bind.annotation.PatchMapping.class))
                    .as(m.getName() + " に @PatchMapping").isNull();
            assertThat(m.getAnnotation(org.springframework.web.bind.annotation.DeleteMapping.class))
                    .as(m.getName() + " に @DeleteMapping").isNull();
        }
    }

    @Test
    @DisplayName("伝票入力が依存する請求書/請求ルールはモスボールに巻き込まない")
    void slipEntryDependenciesStayOpen() {
        // SlipForm は顧客選択時に請求書番号と開票ルールを読む。
        // ここを ADMIN にすると OPERATOR の開単が壊れる。
        assertThat(InvoiceController.class.getAnnotation(RequireRole.class)).isNull();
        assertThat(BillingRuleController.class.getAnnotation(RequireRole.class)).isNull();
    }

    @Test
    @DisplayName("請求書: 発行・請求額の閲覧・PUT は ADMIN、番号メモの作成・削除は開けたまま（F8-D / P1-5）")
    void invoiceIssuingIsAdminButNumberMemoStaysOpen() {
        // 発行・請求額の閲覧＝経営操作。
        // getAll / getById / downloadPdf: listIssued を ADMIN にしても id 直打ちで
        // 請求額と PDF が読めた抜け道（前端の現役呼び出しは無し）— 売掛改修で塞いだ。
        // update（PUT）: 前端に呼び出しが無く、発行済みの備考などを書けるので ADMIN（P1-5・2026-09-26）
        for (String name : new String[]{"generate", "listIssued", "listShipments", "cancel",
                "getAll", "getById", "downloadPdf", "update"}) {
            Method m = Arrays.stream(InvoiceController.class.getDeclaredMethods())
                    .filter(x -> x.getName().equals(name))
                    .findFirst().orElseThrow(() -> new AssertionError("端点が見つかりません: " + name));
            RequireRole ann = m.getAnnotation(RequireRole.class);
            assertThat(ann).as("%s は ADMIN であること", name).isNotNull();
            assertThat(ann.value()).containsExactly("ADMIN");
        }
        // 顧客詳細の「請求書番号メモ」は現場が使う（CustomerDetailModal が create / delete を呼ぶ）— 締めると既存機能が壊れる。
        // 発行済み・取消済みの請求書に触れさせない門は InvoiceService 側（InvoiceServiceMemoBoundaryTest）
        for (String name : new String[]{"create", "delete", "getByCustomer"}) {
            Method m = Arrays.stream(InvoiceController.class.getDeclaredMethods())
                    .filter(x -> x.getName().equals(name))
                    .findFirst().orElseThrow(() -> new AssertionError("端点が見つかりません: " + name));
            assertThat(m.getAnnotation(RequireRole.class))
                    .as("%s は顧客詳細の番号メモ用なのでロール制限を付けない", name).isNull();
        }
    }

    // ========== 統計（経営数字） ==========

    @Test
    @DisplayName("統計: dashboard-v2 と VBA チャネル以外は ADMIN")
    void statisticsEndpointsAreAdminExceptClampedAndVba() {
        for (Method m : StatisticsController.class.getDeclaredMethods()) {
            String name = m.getName();
            if (!m.isAnnotationPresent(org.springframework.web.bind.annotation.GetMapping.class)) {
                continue;
            }
            String path = m.getAnnotation(
                    org.springframework.web.bind.annotation.GetMapping.class).value()[0];
            if (path.equals("/dashboard-v2") || path.equals("/vba-shiire-matrix")) {
                // dashboard-v2: 非 ADMIN は当日クランプ（別テストで担保）
                // vba-shiire-matrix: X-Vba-Key チャネル（JWT ロールが無い）
                assertThat(m.getAnnotation(RequireRole.class))
                        .as("%s は @RequireRole を付けない", path).isNull();
            } else {
                RequireRole ann = m.getAnnotation(RequireRole.class);
                assertThat(ann).as("%s(%s) は ADMIN 限定であること", name, path).isNotNull();
                assertThat(ann.value()).containsExactly("ADMIN");
            }
        }
    }

    @Test
    @DisplayName("dashboard-v2 は HttpServletRequest を受け取る（非 ADMIN 当日クランプの前提）")
    void dashboardV2TakesRequestForClamping() {
        Method m = Arrays.stream(StatisticsController.class.getDeclaredMethods())
                .filter(x -> x.getName().equals("getDashboardV2"))
                .findFirst().orElseThrow();
        assertThat(m.getParameterTypes())
                .as("ロール判定のため HttpServletRequest を受け取ること")
                .contains(jakarta.servlet.http.HttpServletRequest.class);
    }

    // ========== 経費科目（かつての実穴） ==========

    /**
     * 唯一 ADMIN でなくてよい読み取り端点。
     *
     * <p>経費を記録するのは OPERATOR も同じで、科目を選べなければ記録が始まらない。
     * ただし管理用の一覧（別名の件数・無効科目・内部フラグを含む）は ADMIN のまま据え置き、
     * <b>選択肢に要る 4 項目だけを返す別の端点・別の DTO</b>（{@code OptionDTO}:
     * id / code / name / majorCategory、有効な科目のみ）を新設した。
     * 書き込み端点は 1 つも緩めていない。</p>
     *
     * <p>この免除は<b>この 1 つだけ</b>。増やすときは、なぜ ADMIN でなくてよいのかと
     * 何を返さないのかを同じようにここへ書くこと。</p>
     */
    private static final java.util.Set<String> EXPENSE_ACCOUNT_READS_OPEN_TO_ALL =
            java.util.Set.of("options");

    @Test
    @DisplayName("経費科目: 読み取りは記録フォーム用の選択肢を除き ADMIN（『前端は隠すが API は素通し』の再発防止）")
    void expenseAccountReadsAreAdmin() {
        int checked = 0;
        for (Method m : ExpenseAccountController.class.getDeclaredMethods()) {
            var get = m.getAnnotation(org.springframework.web.bind.annotation.GetMapping.class);
            if (get == null) continue;
            RequireRole ann = m.getAnnotation(RequireRole.class);
            if (EXPENSE_ACCOUNT_READS_OPEN_TO_ALL.contains(m.getName())) {
                assertThat(ann)
                        .as("GET %s は意図的に全ロールへ開けている（絞った DTO を返す）", m.getName())
                        .isNull();
                continue;
            }
            assertThat(ann).as("GET %s は ADMIN であること", m.getName()).isNotNull();
            assertThat(ann.value()).containsExactly("ADMIN");
            checked++;
        }
        assertThat(checked).as("ADMIN 限定の読み取り端点が存在すること").isGreaterThanOrEqualTo(3);
    }

    @Test
    @DisplayName("経費科目: 全ロールへ開けた選択肢は、別名件数や内部フラグを返さない型であること")
    void expenseAccountOptionsReturnNarrowDto() {
        Method m = Arrays.stream(ExpenseAccountController.class.getDeclaredMethods())
                .filter(x -> x.getName().equals("options"))
                .findFirst().orElseThrow();
        // 管理用の AccountDTO（aliasCount / isFallback / sortOrder を含む）を流用していないこと
        assertThat(m.getGenericReturnType().getTypeName())
                .as("選択肢は絞った DTO で返すこと")
                .contains("OptionDTO");

        // OptionDTO が持つ項目は 4 つだけ
        assertThat(com.scrapmetalrecycling.dto.ExpenseAccountDTO.OptionDTO.class.getDeclaredFields())
                .extracting(java.lang.reflect.Field::getName)
                .containsExactlyInAnyOrder("id", "code", "name", "majorCategory");
    }

    // ========== 通知設定 ==========

    @Test
    @DisplayName("通知設定: テスト送信 3 端点は ADMIN（発信器化の防止）")
    void notificationTestEndpointsAreAdmin() {
        for (String path : new String[]{"test-email", "test-line", "test-slack"}) {
            Method m = findPostMapping(path)
                    .orElseThrow(() -> new AssertionError("端点が見つかりません: " + path));
            RequireRole ann = m.getAnnotation(RequireRole.class);
            assertThat(ann).as("%s は ADMIN であること", path).isNotNull();
            assertThat(ann.value()).containsExactly("ADMIN");
        }
    }

    @Test
    @DisplayName("通知設定: テスト送信端点は「増えても」必ず ADMIN")
    void everyNotificationTestEndpointIsAdmin() {
        // 上のテストは既知の3本を名指しで守るだけなので、チャネルを増やしたときに
        // @RequireRole を付け忘れても気づけない。ここは test-* を機械的に全部拾う。
        var endpoints = Arrays.stream(NotificationSettingsController.class.getDeclaredMethods())
                .filter(m -> m.isAnnotationPresent(org.springframework.web.bind.annotation.PostMapping.class))
                .filter(m -> m.getAnnotation(org.springframework.web.bind.annotation.PostMapping.class)
                        .value()[0].contains("test-"))
                .toList();
        assertThat(endpoints).as("テスト送信端点が拾えていること").hasSizeGreaterThanOrEqualTo(3);
        for (Method m : endpoints) {
            RequireRole ann = m.getAnnotation(RequireRole.class);
            assertThat(ann).as("%s は ADMIN であること", m.getName()).isNotNull();
            assertThat(ann.value()).containsExactly("ADMIN");
        }
    }

    @Test
    @DisplayName("通知設定: 読み取りも含め全端点が ADMIN（宛先は運用情報）")
    void everyNotificationSettingsEndpointIsAdmin() {
        // GET は V1 から無防備だった。脱敏しても SMTP ホスト・送信元・宛先・
        // LINE グループ ID・Slack の宛先チャンネルは読めてしまう。
        // RoleAuthInterceptor はアノテーション非設置を「制限なし」と読む fail-open なので、
        // 端点を1つ足して付け忘れるだけで穴が空く。ここは名指しせず全ハンドラを走査する。
        int checked = 0;
        for (Method m : NotificationSettingsController.class.getDeclaredMethods()) {
            boolean isHandler = Arrays.stream(m.getAnnotations()).anyMatch(a ->
                    a.annotationType().getSimpleName().endsWith("Mapping"));
            if (!isHandler) continue;
            RequireRole ann = m.getAnnotation(RequireRole.class);
            assertThat(ann).as("%s は ADMIN であること", m.getName()).isNotNull();
            assertThat(ann.value()).containsExactly("ADMIN");
            checked++;
        }
        assertThat(checked).as("ハンドラが拾えていること（GET/PUT/test-email/test-line/test-slack）")
                .isGreaterThanOrEqualTo(5);
    }

    private java.util.Optional<Method> findPostMapping(String path) {
        return Arrays.stream(NotificationSettingsController.class.getDeclaredMethods())
                .filter(m -> m.isAnnotationPresent(org.springframework.web.bind.annotation.PostMapping.class))
                .filter(m -> m.getAnnotation(org.springframework.web.bind.annotation.PostMapping.class)
                        .value()[0].contains(path))
                .findFirst();
    }

    // ========== 操作員管理 ==========

    @Test
    @DisplayName("操作員管理: 公開一覧以外はすべて ADMIN")
    void operatorManagementIsAdmin() {
        for (Method m : OperatorController.class.getDeclaredMethods()) {
            boolean isHandler = Arrays.stream(m.getAnnotations()).anyMatch(a ->
                    a.annotationType().getSimpleName().endsWith("Mapping"));
            if (!isHandler) continue;
            if (m.getName().equals("getAll")) {
                // 入力者ドロップダウン用の id/name のみ — 公開のまま
                continue;
            }
            RequireRole ann = m.getAnnotation(RequireRole.class);
            assertThat(ann).as("%s は ADMIN であること", m.getName()).isNotNull();
            assertThat(ann.value()).containsExactly("ADMIN");
        }
    }

    @Test
    @DisplayName("操作員作成は loginCode を要求する（無いとログイン不能な操作員が生まれる）")
    void createOperatorRequiresLoginCode() throws NoSuchFieldException {
        var field = com.scrapmetalrecycling.dto.AuthDTO.CreateOperatorRequest.class
                .getDeclaredField("loginCode");
        assertThat(field.getAnnotation(jakarta.validation.constraints.NotBlank.class))
                .as("loginCode は @NotBlank であること").isNotNull();
    }

    // ========== 業主決定の保護（締めすぎ防止） ==========

    @Test
    @DisplayName("PUT /products/{id} にはロール制限を付けない（開単の内聯価格編集が依存 — 業主決定）")
    void productUpdateStaysOpen() {
        Method m = Arrays.stream(ProductController.class.getDeclaredMethods())
                .filter(x -> x.isAnnotationPresent(org.springframework.web.bind.annotation.PutMapping.class))
                .filter(x -> {
                    String p = x.getAnnotation(org.springframework.web.bind.annotation.PutMapping.class).value()[0];
                    return p.equals("/{id}");
                })
                .findFirst().orElseThrow();
        assertThat(m.getAnnotation(RequireRole.class))
                .as("PUT /products/{id} は 2026-07-31 の業主決定によりロール制限なし")
                .isNull();
    }

    @Test
    @DisplayName("取引履歴の証明書の小図（GET /slips/id-thumbs）は ADMIN / OPERATOR。クラスには付けない（CSV は ADMIN だけの予定）")
    void slipHistoryIdThumbsAllowsOperationalRoles() throws NoSuchMethodException {
        assertThat(SlipHistoryController.class.getAnnotation(RequireRole.class))
                .as("クラスレベルの @RequireRole は付けない（端点ごとに段が違う）").isNull();
        Method m = SlipHistoryController.class.getDeclaredMethod("idThumbs", String.class,
                jakarta.servlet.http.HttpServletRequest.class);
        RequireRole ann = m.getAnnotation(RequireRole.class);
        assertThat(ann).as("idThumbs の @RequireRole").isNotNull();
        assertThat(ann.value()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
        assertThat(m.getAnnotation(org.springframework.web.bind.annotation.GetMapping.class).value())
                .containsExactly("/id-thumbs");
        assertThat(SlipHistoryController.class
                .getAnnotation(org.springframework.web.bind.annotation.RequestMapping.class).value())
                .containsExactly("/slips");
    }

    @Test
    @DisplayName("顧客管理の一覧の証明書の小図（GET /customers/id-thumbs・V194）は ADMIN / OPERATOR（特徴写真の /photo-thumbs と違い個人情報の画像）")
    void customerIdThumbsAllowsOperationalRoles() throws NoSuchMethodException {
        Method m = CustomerController.class.getDeclaredMethod("idThumbs", String.class,
                jakarta.servlet.http.HttpServletRequest.class);
        RequireRole ann = m.getAnnotation(RequireRole.class);
        assertThat(ann).as("CustomerController.idThumbs の @RequireRole").isNotNull();
        assertThat(ann.value()).containsExactlyInAnyOrder("ADMIN", "OPERATOR");
        assertThat(m.getAnnotation(org.springframework.web.bind.annotation.GetMapping.class).value())
                .containsExactly("/id-thumbs");
    }

    // ========== 変異検証で漏れていた 2 つ（2026-11-18） ==========

    @Test
    @DisplayName("税理士提出資料はクラスレベル ADMIN（月次の売上・経費を丸ごと出す・メールも送る）")
    void taxReportIsAdminOnly() {
        RequireRole ann = TaxReportController.class.getAnnotation(RequireRole.class);
        assertThat(ann).as("TaxReportController のクラスレベル @RequireRole").isNotNull();
        assertThat(ann.value()).containsExactly("ADMIN");
    }

    @Test
    @DisplayName("会社設定: 書き込む端点（PUT/POST/DELETE/PATCH）は全部 ADMIN（読むだけの GET は印刷に要るので素通し）")
    void companySettingsWritesAreAdminOnly() {
        int writes = 0;
        for (Method m : CompanySettingsController.class.getDeclaredMethods()) {
            boolean write = m.isAnnotationPresent(org.springframework.web.bind.annotation.PutMapping.class)
                    || m.isAnnotationPresent(org.springframework.web.bind.annotation.PostMapping.class)
                    || m.isAnnotationPresent(org.springframework.web.bind.annotation.DeleteMapping.class)
                    || m.isAnnotationPresent(org.springframework.web.bind.annotation.PatchMapping.class);
            if (!write) continue;
            writes++;
            RequireRole ann = m.getAnnotation(RequireRole.class);
            assertThat(ann).as("%s の @RequireRole", m.getName()).isNotNull();
            assertThat(ann.value()).as("%s は ADMIN だけ", m.getName()).containsExactly("ADMIN");
        }
        assertThat(writes).as("母数: 会社設定の書き込み端点").isGreaterThanOrEqualTo(4);
    }
}
