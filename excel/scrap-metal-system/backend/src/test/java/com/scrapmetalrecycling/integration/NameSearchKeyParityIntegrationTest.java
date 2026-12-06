package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.support.SharedPostgresContainer;
import com.scrapmetalrecycling.util.NameSearchKey;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** 鍵の Java 版と SQL 版が同じ結果を出す。ずれると「印は出ないのに当たる／当たるはずが当たらない」になる。名前はすべて架空 */
@Testcontainers(disabledWithoutDocker = true)
class NameSearchKeyParityIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("name_key_parity").withUsername("test").withPassword("test");

    @Test
    @DisplayName("名前の書き方を一通り並べて、Java と PostgreSQL の鍵が一致する")
    void javaAndSqlAgree() throws Exception {
        List<String> corpus = List.of("山田 太郎", "山田　太郎", "やまだ たろう", "ヤマダ タロウ", "ﾔﾏﾀﾞ ﾀﾛｳ", "ｶﾞｷﾞｸﾞ ﾊﾟﾋﾟ",
                "ヴァイオリン", "ヵヶ", "株式会社 田中商店", "（有）佐藤工業", "(株)高橋", "㈱高橋", "㈲高橋", "有限会社 山本",
                "ＡＢＣ商事", "abc興業", "ABC", "渡邉 健", "渡邊 健", "髙橋﨑", "齋藤", "グエン・ヴァン", "ｸﾞｴﾝ･ﾊﾞﾝ",
                "100%商店", "a_b", "back\\slash", "O'Brien", "", " ");
        try (Connection db = DriverManager.getConnection(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
             PreparedStatement st = db.prepareStatement("SELECT " + NameSearchKey.SQL_KEY_HEAD + "CAST(? AS text)" + NameSearchKey.SQL_KEY_TAIL)) {
            for (String name : corpus) {
                st.setString(1, name);
                try (ResultSet r = st.executeQuery()) {
                    r.next();
                    assertThat(r.getString(1)).as("%s", name).isEqualTo(NameSearchKey.key(name));
                }
            }
        }
    }
}
