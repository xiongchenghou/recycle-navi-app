package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 便6 E-3（V111）: 郵便番号と電話が<b>書き込み側にも</b>在ることを釘付けにする。
 *
 * <h2>🔴 なぜ字面を見るのか</h2>
 *
 * <p>`profileFieldsUpdate` の経路は <b>2 か所に同じ列を書く</b>必要がある ——
 * ① DTO → entity の写し（{@code customer.setPostalCode(dto.getPostalCode())}）と
 * ② {@code UpdateWrapper} の {@code .set("postal_code", ...)}。</p>
 *
 * <p>片方だけだと<b>例外も出ず、テストも緑のまま</b>、画面では直ったのに保存で消える
 * （{@code updateById} は null を SET 句から落とすので、この経路が唯一の書き込み口）。
 * 実 DB のテストでも「DTO を作る側」を一緒に間違えれば通ってしまうので、
 * <b>両方が在ること</b>を源码で見る。</p>
 */
@DisplayName("顧客プロフィール列: 郵便番号と電話は DTO 写しと UpdateWrapper の両方に居る")
class CustomerProfileColumnsGuardTest {

    private static String read(String path) {
        try {
            return Files.readString(Path.of(path));
        } catch (Exception e) {
            throw new IllegalStateException("読めない: " + path, e);
        }
    }

    private static final String SERVICE =
            read("src/main/java/com/scrapmetalrecycling/service/CustomerService.java");

    @Test
    @DisplayName("DTO → entity の写しに 2 列とも在る")
    void copiesBothColumnsFromDto() {
        assertThat(SERVICE).contains("customer.setPostalCode(dto.getPostalCode())");
        assertThat(SERVICE).contains("customer.setPhone(dto.getPhone())");
    }

    @Test
    @DisplayName("🔴 UpdateWrapper にも 2 列とも在る（無いと保存で静かに消える）")
    void writesBothColumnsToDatabase() {
        assertThat(SERVICE).contains(".set(\"postal_code\", customer.getPostalCode())");
        assertThat(SERVICE).contains(".set(\"phone\", customer.getPhone())");
    }

    @Test
    @DisplayName("住所と<b>同じ 1 本の UpdateWrapper</b>に居る（別経路で勝手に書かれない）")
    void livesInTheSameWriteChain() {
        int addr = SERVICE.indexOf(".set(\"address\", customer.getAddress())");
        int phone = SERVICE.indexOf(".set(\"phone\", customer.getPhone())");
        assertThat(addr).isGreaterThan(-1);
        assertThat(phone).isGreaterThan(addr);
        // 🔴 間に分岐が挟まっていたら「同じ 1 本の連鎖」ではない ——
        //    住所だけ書いて電話は別の条件下、という形を弾く
        String between = SERVICE.substring(addr, phone);
        assertThat(between).doesNotContain("if (").doesNotContain("customerMapper.update(");
    }
}
