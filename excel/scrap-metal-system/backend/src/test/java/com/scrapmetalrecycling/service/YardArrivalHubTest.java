package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;
import org.springframework.web.context.request.async.DeferredResult;

import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

/** 来車の並びの長ポーリング —— 変わるまで待たせる・変わったら必ず起こす・1 人の失敗で他を巻き込まない。 */
class YardArrivalHubTest {

    private final YardArrivalHub hub = new YardArrivalHub();

    @SuppressWarnings("unchecked")
    private static <T> T body(DeferredResult<ResponseEntity<T>> deferred) {
        return ((ResponseEntity<T>) deferred.getResult()).getBody();
    }

    @Test
    void 初回と_番号が違うときは待たせずに今の並びを返す() {
        assertThat(body(hub.await(null, () -> "now"))).isEqualTo("now");
        assertThat(body(hub.await("someone-else:0", () -> "now"))).isEqualTo("now");
    }

    @Test
    void 番号が同じあいだは返さず_進んだら起こされた時点の並びを返す() {
        AtomicInteger calls = new AtomicInteger();
        DeferredResult<ResponseEntity<String>> deferred =
                hub.await(hub.token(), () -> "v" + calls.incrementAndGet());

        assertThat(deferred.hasResult()).isFalse();
        assertThat(calls.get()).as("待っているあいだ並びを読みに行かない").isZero();
        assertThat(hub.waiterCount()).isEqualTo(1);

        hub.bump();

        assertThat(deferred.hasResult()).isTrue();
        assertThat(body(deferred)).isEqualTo("v1");
    }

    @Test
    void 番号は進むたびに変わる() {
        String before = hub.token();
        hub.bump();
        assertThat(hub.token()).isNotEqualTo(before);
    }

    @Test
    void 別の起動の番号は同じ数字でも同じと見ない() {
        assertThat(new YardArrivalHub().token()).isNotEqualTo(hub.token());
    }

    @Test
    void 一人の待ち手が失敗しても_進める側は倒れず_残りの待ち手は受け取る() {
        DeferredResult<ResponseEntity<String>> broken = hub.await(hub.token(), () -> {
            throw new IllegalStateException("db down");
        });
        DeferredResult<ResponseEntity<String>> healthy = hub.await(hub.token(), () -> "ok");

        assertThatCode(hub::bump).doesNotThrowAnyException();

        assertThat(broken.getResult()).isInstanceOf(IllegalStateException.class);
        assertThat(body(healthy)).isEqualTo("ok");
    }
}
