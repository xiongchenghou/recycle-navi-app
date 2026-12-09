package com.scrapmetalrecycling.config;

import com.scrapmetalrecycling.service.BackupDiskWatchService;
import com.scrapmetalrecycling.service.CompanyNameReviewJob;
import com.scrapmetalrecycling.service.CompetitorPriceScraperService;
import com.scrapmetalrecycling.service.CopperPriceScraperService;
import com.scrapmetalrecycling.service.DailyBusinessReportService;
import com.scrapmetalrecycling.service.DatabaseBackupService;
import com.scrapmetalrecycling.service.MetalMarketReportService;
import com.scrapmetalrecycling.service.MetalsApiService;
import com.scrapmetalrecycling.service.NotificationService;
import com.scrapmetalrecycling.service.PriceOutboxScheduler;
import com.scrapmetalrecycling.service.ProductFeedSender;
import com.scrapmetalrecycling.service.ProductWebsiteImageService;
import com.scrapmetalrecycling.service.ReceivableReminderService;
import com.scrapmetalrecycling.service.RetentionAlertService;
import com.scrapmetalrecycling.service.SyncHealthService;
import com.scrapmetalrecycling.service.YardPlateTrialReport;
import com.scrapmetalrecycling.service.face.CounterFaceIndexService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.mockito.MockedStatic;
import org.mockito.Mockito;
import org.objenesis.ObjenesisStd;

import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.net.http.HttpClient;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * DEMO_MODE の出口を 1 つずつ釘で留める（演示套件・2026-12-09）。
 *
 * <p>作り方: 対象を構築子なしで作り（Objenesis）、参照型の項目はすべて Mockito のモック、真偽の項目は true
 * （＝「機能は有効」にして素通りさせない）にする。DEMO_MODE を開けて入口を呼び、
 * <b>どのモックにも 1 回も触れていない</b>ことを確かめる＝外へ出る前に止まった証拠。
 * 入口の 1 行（{@code DemoMode.blocks}）を消すと、依存へ触れるか null で落ちてこの試験は赤くなる
 * （各行を 1 つずつ消して赤くなるのを確認済み・PR 本文に記録）。</p>
 */
class DemoModeOutletsTest {

    @AfterEach
    void reset() {
        DemoMode.setForTest(false);
    }

    /** (class, method, param types, args, 止めたら例外を投げる入口か) */
    static Stream<Arguments> outlets() {
        return Stream.of(
                a(NotificationService.class, "sendEmail", t(String.class, String.class), v("s", "b"), false),
                a(NotificationService.class, "sendEmailWithAttachment",
                        t(String.class, String.class, String.class, String.class, byte[].class),
                        v("to@example.test", "s", "b", "a.pdf", new byte[0]), true),
                a(NotificationService.class, "sendLineMessage", t(String.class), v("m"), false),
                a(NotificationService.class, "sendEmailHtml", t(String.class, String.class, String.class), v("s", "<p/>", "p"), false),
                a(CompetitorPriceScraperService.class, "scheduledFetchDaily", t(), v(), false),
                a(CompetitorPriceScraperService.class, "fetchAll", t(), v(), false),
                a(CompetitorPriceScraperService.class, "fetchShinei", t(), v(), false),
                a(CompetitorPriceScraperService.class, "fetchOhata", t(), v(), false),
                a(CompetitorPriceScraperService.class, "fetchSunbeam", t(), v(), false),
                a(CopperPriceScraperService.class, "fetchAndSave", t(), v(), true),
                a(MetalsApiService.class, "fetchAndSave", t(), v(), true),
                a(MetalMarketReportService.class, "sendWeekly", t(), v(), false),
                a(MetalMarketReportService.class, "checkFlash", t(), v(), false),
                a(MetalMarketReportService.class, "sendWeeklyTest", t(LocalDate.class), v(LocalDate.of(2026, 12, 7)), false),
                a(DailyBusinessReportService.class, "onDayClosed", t(LocalDate.class), v(LocalDate.of(2026, 12, 7)), false),
                a(DailyBusinessReportService.class, "sendUnclosedIfNeeded", t(), v(), false),
                a(DailyBusinessReportService.class, "reconcileClosedReports", t(), v(), false),
                a(ReceivableReminderService.class, "morningReminder", t(), v(), false),
                a(ReceivableReminderService.class, "runOnce", t(), v(), false),
                a(RetentionAlertService.class, "scheduledAlert", t(), v(), false),
                a(DatabaseBackupService.class, "scheduledBackup", t(), v(), false),
                a(DatabaseBackupService.class, "executeBackup", t(), v(), true),
                a(BackupDiskWatchService.class, "watch", t(), v(), false),
                a(PriceOutboxScheduler.class, "tick", t(), v(), false),
                a(PriceOutboxScheduler.class, "reconcileReservations", t(), v(), false),
                a(ProductFeedSender.class, "tick", t(), v(), false),
                a(ProductWebsiteImageService.class, "tick", t(), v(), false),
                a(ProductWebsiteImageService.class, "pushProduct", t(long.class), v(1L), false),
                a(CompanyNameReviewJob.class, "tick", t(), v(), false),
                a(CounterFaceIndexService.class, "scheduledSync", t(), v(), false),
                a(CounterFaceIndexService.class, "sync", t(), v(), false),
                a(CounterFaceIndexService.class, "forget", t(long.class), v(1L), false),
                a(YardPlateTrialReport.class, "nightly", t(), v(), false),
                a(SyncHealthService.class, "maybeNotify",
                        t(com.scrapmetalrecycling.dto.SyncHealthDTO.DayReport.class, LocalDateTime.class),
                        v(new com.scrapmetalrecycling.dto.SyncHealthDTO.DayReport(), LocalDateTime.of(2026, 12, 7, 10, 0)), false)
        );
    }

    @ParameterizedTest(name = "{0}.{1}")
    @MethodSource("outlets")
    void demoModeStopsAtTheDoor(Class<?> type, String method, Class<?>[] params, Object[] args, boolean throwsWhenBlocked)
            throws Throwable {
        List<Object> mocks = new ArrayList<>();
        Object target = armed(type, mocks);
        Method m = type.getDeclaredMethod(method, params);
        m.setAccessible(true);

        DemoMode.setForTest(true);
        if (throwsWhenBlocked) {
            assertThatThrownBy(() -> invoke(m, target, args))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("デモ環境");
        } else {
            invoke(m, target, args);
        }
        for (Object mock : mocks) {
            assertThat(Mockito.mockingDetails(mock).getInvocations())
                    .as("DEMO_MODE で %s.%s が依存 %s に触れた", type.getSimpleName(), method,
                            Mockito.mockingDetails(mock).getMockCreationSettings().getTypeToMock().getSimpleName())
                    .isEmpty();
        }
    }

    /** Slack は private の postSlack 1 か所で止める。HttpClient を作る所まで行かないこと */
    @Test
    void slackNeverBuildsAnHttpClient() throws Exception {
        Object target = armed(NotificationService.class, new ArrayList<>());
        Method post = NotificationService.class.getDeclaredMethod("postSlack", String.class, String.class);
        post.setAccessible(true);
        DemoMode.setForTest(true);
        try (MockedStatic<HttpClient> http = Mockito.mockStatic(HttpClient.class)) {
            Object sent = post.invoke(target, "https://hooks.slack.com/services/T000/B000/XXXX", "{}");
            assertThat(sent).isEqualTo(false);
            http.verifyNoInteractions();
        }
    }

    /**
     * 官網への外発は CatalogPublisher.send が唯一の出口（手動同期・商品保存・outbox・画像が全部通る）。
     * 定時の入口だけ止めても手動の同期が素通りした（Codex 査読 P1）ので、出口そのものを止める。
     */
    @Test
    void websitePublisherSendsNothingInDemo() throws Exception {
        com.sun.net.httpserver.HttpServer server =
                com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        java.util.concurrent.atomic.AtomicInteger hits = new java.util.concurrent.atomic.AtomicInteger();
        server.createContext("/", ex -> { hits.incrementAndGet(); ex.sendResponseHeaders(200, -1); ex.close(); });
        server.start();
        try {
            com.scrapmetalrecycling.service.CatalogPublisher publisher = new com.scrapmetalrecycling.service.CatalogPublisher(
                    true, "http://127.0.0.1:" + server.getAddress().getPort(), "demo-key", "demo-secret", "127.0.0.1", 2);
            DemoMode.setForTest(true);
            org.assertj.core.api.Assertions.assertThatThrownBy(
                            () -> publisher.post("/feed", "{}".getBytes(), "evt-1", 1L))
                    .isInstanceOf(com.scrapmetalrecycling.service.CatalogPublisher.PublisherDisabledException.class)
                    .hasMessageContaining("DEMO_MODE");
            org.assertj.core.api.Assertions.assertThatThrownBy(() -> publisher.get("/feed", "evt-2", 1L))
                    .hasMessageContaining("DEMO_MODE");
            assertThat(hits.get()).as("宛先に 1 件も届かない").isZero();
        } finally {
            server.stop(0);
        }
    }

    @Test
    void offByDefault() {
        assertThat(DemoMode.isOn()).isFalse();
        assertThat(DemoMode.blocks("x")).isFalse();
        new DemoMode(false);
        assertThat(DemoMode.isOn()).isFalse();
        new DemoMode(true);
        assertThat(DemoMode.isOn()).isTrue();
    }

    // ------------------------------------------------------------------

    private static void invoke(Method m, Object target, Object[] args) throws Throwable {
        try {
            m.invoke(target, args);
        } catch (InvocationTargetException e) {
            throw e.getCause();
        }
    }

    /** 構築子を通さずに作り、参照型はモック・真偽は true にする */
    private static Object armed(Class<?> type, List<Object> mocks) throws IllegalAccessException {
        Object target = new ObjenesisStd().newInstance(type);
        for (Class<?> c = type; c != null && c != Object.class; c = c.getSuperclass()) {
            for (Field f : c.getDeclaredFields()) {
                if (Modifier.isStatic(f.getModifiers())) continue;
                f.setAccessible(true);
                Class<?> ft = f.getType();
                if (ft == boolean.class) {
                    f.setBoolean(target, true);
                } else if (!ft.isPrimitive() && !ft.isArray() && ft != String.class && !ft.isEnum()
                        && !Number.class.isAssignableFrom(ft) && ft != Boolean.class) {
                    try {
                        Object mock = Mockito.mock(ft);
                        f.set(target, mock);
                        mocks.add(mock);
                    } catch (RuntimeException ignored) {
                        // モックにできない型は null のまま（触れれば NPE で赤くなる）
                    }
                }
            }
        }
        return target;
    }

    private static Arguments a(Class<?> c, String m, Class<?>[] p, Object[] v, boolean t) {
        return Arguments.of(c, m, p, v, t);
    }

    private static Class<?>[] t(Class<?>... c) {
        return c;
    }

    private static Object[] v(Object... o) {
        return o;
    }
}
