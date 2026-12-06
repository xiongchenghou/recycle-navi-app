package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("例外を「型@位置」の鎖にする（本文は載せない）")
class ThrowableWhereTest {

    @Test
    @DisplayName("型と、この製品のコードの位置を cause の順に並べ、本文は出さない")
    void chainWithoutMessages() {
        Throwable t = new IllegalStateException("架空 住所", new IllegalArgumentException("架空 太郎"));

        String s = ThrowableWhere.of(t);

        assertThat(s).startsWith("IllegalStateException@ThrowableWhereTest.java:")
                .contains(" <- IllegalArgumentException@ThrowableWhereTest.java:")
                .doesNotContain("架空");
    }

    @Test
    @DisplayName("循環した cause でも止まる・null は null")
    void cyclesAndNull() {
        RuntimeException a = new RuntimeException("a");
        RuntimeException b = new RuntimeException("b", a);
        a.initCause(b);

        assertThat(ThrowableWhere.of(b).split(" <- ")).hasSize(2);
        assertThat(ThrowableWhere.of(null)).isEqualTo("null");
    }

    @Test
    @DisplayName("位置の無い例外は ?")
    void noFrames() {
        RuntimeException e = new RuntimeException("x");
        e.setStackTrace(new StackTraceElement[0]);

        assertThat(ThrowableWhere.of(e)).isEqualTo("RuntimeException@?");
    }
}
