package com.scrapmetalrecycling.service;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.startsWith;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * 電話で探した監査の「いつ記すか」の判定（裁定 210〔仮番〕）。実 DB の往復は {@code PhoneSearchAuditIntegrationTest}。
 */
@DisplayName("電話で探した監査: 記す条件・番号を渡さない・失敗で止めない・90 日")
class PhoneSearchAuditServiceTest {

    private static final String PHONE = "09012345678";
    /** JST 2026-11-06 12:00（UTC 03:00）。UTC の壁時計を書くと 9 時間ずれて落ちる */
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-11-06T03:00:00Z"), JstBusinessDate.ZONE);

    private JdbcTemplate jdbc;
    private PhoneSearchAuditService service;
    private MockHttpServletRequest request;
    private ListAppender<ILoggingEvent> logs;

    @BeforeEach
    void setUp() {
        jdbc = mock(JdbcTemplate.class);
        service = new PhoneSearchAuditService(jdbc, CLOCK);
        request = new MockHttpServletRequest();
        request.setAttribute("operatorId", 7L);
        logs = new ListAppender<>();
        logs.start();
        ((Logger) LoggerFactory.getLogger(PhoneSearchAuditService.class)).addAppender(logs);
    }

    @AfterEach
    void detachLogs() {
        ((Logger) LoggerFactory.getLogger(PhoneSearchAuditService.class)).detachAppender(logs);
    }

    private Object[] writtenArgs() {
        ArgumentCaptor<Object[]> args = ArgumentCaptor.forClass(Object[].class);
        verify(jdbc, times(1)).update(startsWith("INSERT INTO phone_search_audit"), args.capture());
        return args.getValue();
    }

    @Test
    @DisplayName("取引履歴: 1 頁目の一覧を電話で探すと 1 行。渡すのは誰・画面・JST の時刻だけで番号は 1 桁も渡さない")
    void historyFirstPageWritesOneRowWithoutThePhone() {
        service.recordHistorySearch("090-1234-5678", 1, 20, request);

        Object[] args = writtenArgs();
        assertThat(args).contains(7L, "HISTORY", Timestamp.valueOf(LocalDateTime.of(2026, 11, 6, 12, 0)));
        assertThat(Arrays.deepToString(args)).doesNotContain(PHONE).doesNotContain("5678");
    }

    @ParameterizedTest
    @ValueSource(ints = {2, 3, 100})
    @DisplayName("取引履歴: 2 頁目以降は記さない")
    void historyLaterPagesAreNotRecorded(int page) {
        service.recordHistorySearch(PHONE, page, 20, request);
        verifyNoInteractions(jdbc);
    }

    @Test
    @DisplayName("取引履歴: size=1（件数の預検・0 件の出口）は記さない")
    void historyCountProbeIsNotRecorded() {
        service.recordHistorySearch(PHONE, 1, 1, request);
        verifyNoInteractions(jdbc);
    }

    @Test
    @DisplayName("取引履歴: 電話の条件が無ければ記さない")
    void historyWithoutPhoneIsNotRecorded() {
        service.recordHistorySearch(null, 1, 20, request);
        service.recordHistorySearch("  ", 1, 20, request);
        verifyNoInteractions(jdbc);
    }

    @ParameterizedTest
    @ValueSource(strings = {"0312345678", "03-1234-5678", "09012345678", "090-1234-5678", "０９０－１２３４－５６７８", "(090) 1234 5678"})
    @DisplayName("顧客一覧: 10〜11 桁（ハイフン・全角・空白つきでも）は 1 行")
    void customerListPhoneWritesOneRow(String keyword) {
        service.recordCustomerListSearch(keyword, 1, 20, request);

        Object[] args = writtenArgs();
        assertThat(args).contains(7L, "CUSTOMER_LIST");
        String digits = java.text.Normalizer.normalize(keyword, java.text.Normalizer.Form.NFKC).replaceAll("[^0-9]", "");
        assertThat(Arrays.deepToString(args)).doesNotContain(digits);
    }

    @ParameterizedTest
    // 5〜9 桁と 12 桁以上は検索側では電話の比較も走るが、normalizePhone の口径（10〜11 桁）に入らない。13 桁は登録番号の T 抜き
    @ValueSource(strings = {"田中", "T1234567890123", "1234", "12345", "123456789", "123456789012", "1234567890123", "田中09012345678"})
    @DisplayName("顧客一覧: 10〜11 桁の数字でなければ記さない")
    void customerListNonPhoneIsNotRecorded(String keyword) {
        service.recordCustomerListSearch(keyword, 1, 20, request);
        verifyNoInteractions(jdbc);
    }

    @Test
    @DisplayName("顧客一覧: 検索語なし・2 頁目・size=1 は記さない")
    void customerListOtherRequestsAreNotRecorded() {
        service.recordCustomerListSearch(null, 1, 20, request);
        service.recordCustomerListSearch(PHONE, 2, 20, request);
        service.recordCustomerListSearch(PHONE, 1, 1, request);
        verifyNoInteractions(jdbc);
    }

    @Test
    @DisplayName("操作員が分からない呼び出しでも、無記名の 1 行は残す（探された事実を落とさない）")
    void unknownActorStillWritesARow() {
        service.recordHistorySearch(PHONE, 1, 20, new MockHttpServletRequest());

        Object[] args = writtenArgs();
        assertThat(args).contains("HISTORY");
        assertThat(args[0]).isNull();
    }

    @Test
    @DisplayName("🔴 書けなくても例外を外へ出さない（検索を止めない）。WARN は出すが番号は出さない")
    void writeFailureNeverEscapesAndLogsNoPhone() {
        when(jdbc.update(anyString(), any(Object[].class)))
                .thenThrow(new DataAccessResourceFailureException("db down"));

        service.recordHistorySearch("090-1234-5678", 1, 20, request);
        service.recordCustomerListSearch("090-1234-5678", 1, 20, request);

        assertThat(logs.list).hasSize(2).allMatch(e -> e.getLevel() == Level.WARN);
        assertThat(logs.list).noneMatch(e -> {
            String text = e.getFormattedMessage();
            return text.contains(PHONE) || text.contains("5678");
        });
    }

    @Test
    @DisplayName("90 日を過ぎた行を消す（JST の今から 90 日前より古いもの）")
    void purgeDeletesOlderThanNinetyDays() {
        service.purgeExpired();

        verify(jdbc).update(startsWith("DELETE FROM phone_search_audit WHERE searched_at <"),
                org.mockito.ArgumentMatchers.eq(Timestamp.valueOf(LocalDateTime.of(2026, 8, 8, 12, 0))));
    }

    @Test
    @DisplayName("消せなくても例外を外へ出さない")
    void purgeFailureDoesNotEscape() {
        when(jdbc.update(anyString(), any(Timestamp.class)))
                .thenThrow(new DataAccessResourceFailureException("db down"));
        service.purgeExpired();
        assertThat(logs.list).hasSize(1).allMatch(e -> e.getLevel() == Level.WARN);
    }
}
