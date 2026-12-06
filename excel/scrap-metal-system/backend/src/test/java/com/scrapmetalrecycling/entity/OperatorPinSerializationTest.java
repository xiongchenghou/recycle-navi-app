package com.scrapmetalrecycling.entity;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * {@code Operator.pinHash} が JSON へ絶対に出ないことを固定する（PIN 関卡・V49）。
 *
 * <h2>なぜ要るのか</h2>
 * <p>同ファイルの {@code passwordHash} は {@code @JsonIgnore} を付けているのに、
 * {@code pinHash} は最初 brief のコード片をそのまま写して漏れていた
 * （フィールドの Javadoc には「どのレスポンスにも載せない」と書いてあるのに、注釈が無かった）。
 * 「コメントで約束して実装で守らない」はこのプロジェクトで何度も本番事故になっているパターン
 * なので、機械で固定する。</p>
 *
 * <p>フィールド名の有無ではなく<b>合言葉（哨兵値）</b>で検査する — 将来 {@code @JsonProperty} で
 * 別名を付けたり命名戦略を変えたりしても、値そのものが漏れていないかは合言葉検査なら引っかかる。</p>
 *
 * <p>{@code pinGraceHours} は秘密ではない（画面が「あと何時間で再入力」を出すのに読む）ので、
 * ここでは検査しない。むしろ意図的に JSON へ出続ける必要がある。</p>
 */
@DisplayName("Operator の JSON 化: pinHash は絶対に出ない（passwordHash と同じ扱い）")
class OperatorPinSerializationTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    private static final String PIN_SENTINEL = "$2a$10$SENTINEL_PIN";
    private static final String PASSWORD_SENTINEL = "$2a$10$SENTINEL_PW";

    @Test
    @DisplayName("pinHash はフィールド名(camel/snake どちらも)も哨兵値も JSON に出ない")
    void pinHashNeverAppearsInJson() throws JsonProcessingException {
        Operator operator = Operator.builder()
                .id(1L)
                .name("テスト太郎")
                .loginCode("test001")
                .passwordHash(PASSWORD_SENTINEL)
                .role("OPERATOR")
                .active(true)
                .mustChangePassword(false)
                .pinHash(PIN_SENTINEL)
                .pinGraceHours(24)
                .build();

        String json = MAPPER.writeValueAsString(operator);

        assertThat(json)
                .as("pinHash フィールド名(camelCase)が JSON に出てはいけない")
                .doesNotContain("pinHash");
        assertThat(json)
                .as("pin_hash フィールド名(snake_case)が JSON に出てはいけない"
                        + "(命名戦略が変わって camelCase 検査が空振りしても、これなら拾える)")
                .doesNotContain("pin_hash");
        assertThat(json)
                .as("PIN の哨兵値そのものが JSON に出てはいけない"
                        + "(フィールド名だけの検査は @JsonProperty で別名を付けた瞬間に空振りする)")
                .doesNotContain(PIN_SENTINEL);

        // passwordHash も同じ理由で引き続き隠れていること(退行検査を兼ねる)
        assertThat(json).doesNotContain("passwordHash");
        assertThat(json).doesNotContain(PASSWORD_SENTINEL);

        // pinGraceHours は秘密ではない — 画面が「あと何時間で再入力」を出すのに読む値なので、
        // JSON に出ていること自体を確認する(消されたら別の意味で事故)
        assertThat(json).as("pinGraceHours は秘密ではないので出ていて良い").contains("pinGraceHours");
    }
}
