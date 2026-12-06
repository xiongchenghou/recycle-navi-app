package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

/**
 * PC の「いま更新」の依頼（大王 2026-10-27「营业中不换版」の出口）。
 * 依頼は 10 分だけ同じ番号で配り、押し直せば新しい番号になる。iPad はその番号を覚えて二度目は読み直さない。
 */
@DisplayName("カウンター端末: いま更新の依頼")
class CounterDeviceReloadRequestTest {

    private final CounterDeviceService service =
            new CounterDeviceService(mock(JdbcTemplate.class), new CounterCodeHasher("pepper-for-test-only"));
    private final UUID device = UUID.randomUUID();
    private final Instant t0 = Instant.parse("2026-10-27T03:00:00Z");

    @Test
    @DisplayName("依頼が無い端末には何も配らない")
    void noRequest() {
        assertThat(service.reloadRequestFor(device, t0)).isNull();
    }

    @Test
    @DisplayName("期限内は同じ番号を配り続け、10 分で消える")
    void servedUntilExpiry() {
        String id = service.requestReload(device, t0);
        assertThat(id).isNotBlank();
        assertThat(service.reloadRequestFor(device, t0.plusSeconds(599))).isEqualTo(id);
        assertThat(service.reloadRequestFor(device, t0.plus(CounterDeviceService.RELOAD_REQUEST_TTL))).isNull();
        assertThat(service.reloadRequestFor(device, t0.plusSeconds(1))).as("一度消えたら戻らない").isNull();
    }

    @Test
    @DisplayName("押し直すと新しい番号（iPad はもう一度だけ読み直す）")
    void repressGivesNewId() {
        String first = service.requestReload(device, t0);
        String second = service.requestReload(device, t0.plusSeconds(30));
        assertThat(second).isNotEqualTo(first);
        assertThat(service.reloadRequestFor(device, t0.plusSeconds(31))).isEqualTo(second);
    }

    @Test
    @DisplayName("ほかの端末には配らない")
    void otherDeviceUntouched() {
        service.requestReload(device, t0);
        assertThat(service.reloadRequestFor(UUID.randomUUID(), t0)).isNull();
    }

    @Test
    @DisplayName("端末の指定が無ければ受けない")
    void nullDevice() {
        assertThatThrownBy(() -> service.requestReload(null, t0)).isInstanceOf(IllegalArgumentException.class);
    }
}
