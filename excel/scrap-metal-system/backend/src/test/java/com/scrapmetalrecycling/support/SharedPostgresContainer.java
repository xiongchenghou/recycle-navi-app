package com.scrapmetalrecycling.support;

import com.scrapmetalrecycling.service.PostalAddressImporter;
import org.flywaydb.core.Flyway;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * 1 JVM に 1 つの PostgreSQL 容器を共用し、<b>テストクラスごとに新しいデータベース</b>を渡す。
 *
 * <h2>なぜ（CI 提速・2026-10-28 実測）</h2>
 * 以前は 246 のテストクラスが各自 {@code new PostgreSQLContainer<>(...)} で容器を起こし、
 * 1 回の後端 CI で 209 個の容器・389 回の全 Flyway 移行・113 回の郵便番号 12 万行取り込みが走っていた。
 *
 * <h2>隔離は弱めない</h2>
 * {@link #start()} のたびに<b>新しい空のデータベース</b>（または下記の雛形の複製）を作り、
 * {@link #stop()} で {@code DROP DATABASE ... WITH (FORCE)} する。クラス同士が同じ表を見ることはない。
 * 呼ぶ側は従来どおり {@code getJdbcUrl()} / {@code getUsername()} / {@code getPassword()} だけを使う。
 *
 * <h2>2 つの入口</h2>
 * <ul>
 *   <li>{@link #migrated(String)} — Spring が起動時に Flyway を流すだけのテスト用。
 *       全移行と郵便番号の取り込みを済ませた雛形を JVM で 1 回だけ作り、{@code CREATE DATABASE ... TEMPLATE} で複製する。
 *       Spring の Flyway は履歴表を見て何もしない／{@code PostalAddressImporter} は「空のときだけ」なので、
 *       起動後の状態は従来と同じ（{@code DataInitializer} は従来どおり毎回走る）。</li>
 *   <li>{@link #empty(String)} — 自分で Flyway を流す（版を止める・旧版から上げる）テスト用。空のデータベースを渡す。</li>
 * </ul>
 * 容器そのものを操作するテスト（{@code execInContainer} 等）はこれを使わず、従来の専用容器のままにする。
 */
public final class SharedPostgresContainer extends PostgreSQLContainer<SharedPostgresContainer> {

    private static final String USER = "postgres";
    private static final String PASSWORD = "postgres";
    private static final AtomicInteger SEQUENCE = new AtomicInteger();
    /** 像ごとに 1 つ（15-alpine と 15.18-alpine を混ぜない）。 */
    private static final Map<String, PostgreSQLContainer<?>> SERVERS = new ConcurrentHashMap<>();
    private static final Map<String, String> TEMPLATES = new ConcurrentHashMap<>();

    private final String image;
    private final boolean withSchema;
    private volatile String database;

    private SharedPostgresContainer(String image, boolean withSchema) {
        super(image);
        this.image = image;
        this.withSchema = withSchema;
    }

    public static SharedPostgresContainer migrated(String image) {
        return new SharedPostgresContainer(image, true);
    }

    public static SharedPostgresContainer empty(String image) {
        return new SharedPostgresContainer(image, false);
    }

    @Override
    public void start() {
        if (database != null) {
            return;
        }
        PostgreSQLContainer<?> server = server(image);
        String name = "t" + SEQUENCE.incrementAndGet();
        String template = withSchema ? template(image, server) : "template0";
        admin(server, "CREATE DATABASE " + name + " TEMPLATE " + template);
        database = name;
    }

    @Override
    public void stop() {
        String name = database;
        if (name == null) {
            return;
        }
        database = null;
        // 残った Spring 文脈の接続ごと落とす。止まった DB を掴み続けて停止待ちに塞がるのを防ぐ。
        admin(server(image), "DROP DATABASE IF EXISTS " + name + " WITH (FORCE)");
    }

    @Override
    public boolean isRunning() {
        return database != null;
    }

    @Override
    public String getJdbcUrl() {
        PostgreSQLContainer<?> server = server(image);
        return "jdbc:postgresql://" + server.getHost() + ":" + server.getMappedPort(POSTGRESQL_PORT)
                + "/" + requireDatabase() + "?loggerLevel=OFF";
    }

    @Override
    public String getDatabaseName() {
        return requireDatabase();
    }

    @Override
    public String getUsername() {
        return USER;
    }

    @Override
    public String getPassword() {
        return PASSWORD;
    }

    private String requireDatabase() {
        String name = database;
        if (name == null) {
            throw new IllegalStateException("SharedPostgresContainer は start() の前に使えない");
        }
        return name;
    }

    @SuppressWarnings("resource")
    private static PostgreSQLContainer<?> server(String image) {
        return SERVERS.computeIfAbsent(image, key -> {
            PostgreSQLContainer<?> server = new PostgreSQLContainer<>(key)
                    .withDatabaseName("postgres")
                    .withUsername(USER)
                    .withPassword(PASSWORD)
                    // 1 容器に全クラスの接続が集まる（キャッシュに残る Spring 文脈の接続池を含む）
                    .withCommand("postgres", "-c", "max_connections=1000", "-c", "fsync=off");
            server.start();
            return server;
        });
    }

    private static String template(String image, PostgreSQLContainer<?> server) {
        return TEMPLATES.computeIfAbsent(image, key -> {
            String name = "tmpl_migrated";
            admin(server, "CREATE DATABASE " + name + " TEMPLATE template0");
            String url = "jdbc:postgresql://" + server.getHost() + ":" + server.getMappedPort(POSTGRESQL_PORT)
                    + "/" + name + "?loggerLevel=OFF";
            DriverManagerDataSource dataSource = new DriverManagerDataSource(url, USER, PASSWORD);
            // application.properties の spring.flyway.* と同じ形（locations・baseline-on-migrate）
            Flyway.configure()
                    .dataSource(dataSource)
                    .locations("classpath:db/migration")
                    .baselineOnMigrate(true)
                    .load()
                    .migrate();
            new PostalAddressImporter(new JdbcTemplate(dataSource)).importIfEmpty();
            return name;
        });
    }

    private static void admin(PostgreSQLContainer<?> server, String sql) {
        String url = "jdbc:postgresql://" + server.getHost() + ":" + server.getMappedPort(POSTGRESQL_PORT)
                + "/postgres?loggerLevel=OFF";
        try (Connection connection = DriverManager.getConnection(url, USER, PASSWORD);
             Statement statement = connection.createStatement()) {
            statement.execute(sql);
        } catch (SQLException e) {
            throw new IllegalStateException("共用 PostgreSQL への操作に失敗: " + sql, e);
        }
    }
}
