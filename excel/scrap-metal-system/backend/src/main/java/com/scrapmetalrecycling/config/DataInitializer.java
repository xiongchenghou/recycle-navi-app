package com.scrapmetalrecycling.config;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.entity.ExpenseCategory;
import com.scrapmetalrecycling.entity.Operator;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.entity.ProductCategory;
import com.scrapmetalrecycling.mapper.CompanySettingsMapper;
import com.scrapmetalrecycling.mapper.ExpenseCategoryMapper;
import com.scrapmetalrecycling.mapper.OperatorMapper;
import com.scrapmetalrecycling.mapper.ProductCategoryMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.CustomerService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.CommandLineRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.function.Supplier;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

@Component
@RequiredArgsConstructor
@Slf4j
public class DataInitializer implements CommandLineRunner {

    private final ProductMapper productMapper;
    private final ProductCategoryMapper categoryMapper;
    private final OperatorMapper operatorMapper;
    private final CompanySettingsMapper companySettingsMapper;
    private final ExpenseCategoryMapper expenseCategoryMapper;
    private final SlipMapper slipMapper;
    private final CustomerService customerService;
    private final JdbcTemplate jdbcTemplate;
    private final AuthService authService;

    /** 空の DB に作る最初の操作員のパスワード（{@link #initialOperatorPassword}）。final にしない＝構築子は 1 つのまま */
    @Value("${app.initial-operator-password:}")
    private String initialOperatorPassword;

    @Override
    public void run(String... args) {
        log.info("データ初期化開始...");

        if (categoryMapper.selectCount(null) == 0) {
            initializeCategories();
        }

        if (productMapper.selectCount(null) == 0) {
            initializeProducts();
        }

        // Backfill category_id and market_metal_type for existing products
        migrateProductData();

        int materialDefaults = FixedProductTaxMaterialDefaults.backfill(jdbcTemplate);
        if (materialDefaults > 0) {
            log.info("固定品目の材質既定を補完: {}件（人工設定・過去伝票は変更なし）", materialDefaults);
        }

        if (operatorMapper.selectCount(null) == 0) {
            initializeOperators();
        }

        if (companySettingsMapper.selectCount(null) == 0) {
            initializeCompanySettings();
        }

        if (expenseCategoryMapper.selectCount(null) == 0) {
            initializeExpenseCategories();
        }

        // Migrate default passwords for operators without one
        migrateOperatorPasswords();

        // Migrate slip statuses (idempotent: only updates rows with status=NULL)
        migrateSlipStatuses();

        // Auto-migrate pinyin for customers with empty pinyin fields
        int migrated = customerService.migratePinyin();
        if (migrated > 0) {
            log.info("ピンインデータ移行完了: {}件", migrated);
        }

        // Ensure unique index on customer plate 4-part key + name
        ensureCustomerPlateUniqueIndex();

        log.info("データ初期化完了");
    }

    /**
     * 顧客テーブルにナンバープレート4要素+名前の唯一インデックスを作成。
     * 重複がある場合は先に古い方を削除してからインデックスを作成する。
     */
    private void ensureCustomerPlateUniqueIndex() {
        try {
            // Check if index already exists
            Integer count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM pg_indexes WHERE indexname = 'uk_customer_plate_full'", Integer.class);
            if (count != null && count > 0) return;

            // Remove duplicates (keep the one with most transactions, or highest id)
            int deleted = jdbcTemplate.update(
                "DELETE FROM customers WHERE id IN (" +
                "  SELECT id FROM (" +
                "    SELECT id, ROW_NUMBER() OVER (" +
                "      PARTITION BY COALESCE(plate_region,''), COALESCE(plate_class,''), COALESCE(plate_kana,''), COALESCE(plate_no,''), name" +
                "      ORDER BY COALESCE(total_transactions,0) DESC, id DESC" +
                "    ) AS rn FROM customers WHERE plate_no IS NOT NULL AND plate_no <> '' AND merged_into_customer_id IS NULL" +
                "  ) sub WHERE rn > 1" +
                ")");
            if (deleted > 0) {
                log.info("顧客重複データ削除: {}件", deleted);
            }

            // Create unique index
            jdbcTemplate.execute(
                "CREATE UNIQUE INDEX uk_customer_plate_full " +
                "ON customers (COALESCE(plate_region,''), COALESCE(plate_class,''), COALESCE(plate_kana,''), COALESCE(plate_no,''), name) " +
                "WHERE plate_no IS NOT NULL AND plate_no <> '' AND merged_into_customer_id IS NULL");
            log.info("顧客プレート唯一インデックス作成完了");
        } catch (Exception e) {
            log.warn("顧客プレート唯一インデックス作成スキップ: {}", e.getMessage());
        }
    }

    private void initializeCategories() {
        List<ProductCategory> cats = Arrays.asList(
                cat("鉄類", 1, "#475569", "⚙️"),
                cat("雑品類", 2, "#b45309", "📦"),
                cat("銅類", 3, "#c2410c", "🔶"),
                cat("線類", 4, "#a16207", "🔌"),
                cat("真鍮類", 5, "#047857", "🟡"),
                cat("アルミ", 6, "#0369a1", "💠"),
                cat("ステンレス", 7, "#4338ca", "✨"),
                cat("砲金類", 8, "#0f766e", "🏆"),
                cat("モーター", 9, "#6d28d9", "⚡"),
                cat("バッテリー", 10, "#b91c1c", "🔋"),
                cat("パイプ管類", 11, "#be185d", "🔧"),
                cat("タイヤ", 12, "#334155", "🛞")
        );
        for (ProductCategory c : cats) {
            categoryMapper.insert(c);
        }
        log.info("カテゴリ初期化完了: {}件", cats.size());
    }

    private void initializeProducts() {
        BigDecimal DUST_5 = new BigDecimal("5");
        int sort = 0;

        List<Product> products = Arrays.asList(
                // === 鉄類（dustRate: 5%） ===
                product("鉄くず", 43, "鉄類", DUST_5, ++sort),
                product("鉄ガス切材", 33, "鉄類", DUST_5, ++sort),
                product("H鋼", 44, "鉄類", DUST_5, ++sort),
                product("鉄くず（コイル）", 35, "鉄類", DUST_5, ++sort),
                product("長尺", 45, "鉄類", DUST_5, ++sort),
                product("鉄くず（いっとかん）", 38, "鉄類", DUST_5, ++sort),
                product("鉛", 200, "鉄類", null, ++sort),
                product("丹入", 190, "鉄類", null, ++sort),
                product("タンク", 25, "鉄類", null, ++sort),

                // === 雑品類 ===
                product("上雑品", 260, "雑品類", null, ++sort),
                product("給湯器", 440, "雑品類", null, ++sort),
                product("工業上雑品", 210, "雑品類", null, ++sort),
                product("工業雑品A", 150, "雑品類", null, ++sort),
                product("工業雑品B", 70, "雑品類", null, ++sort),
                product("ブレーカー（付物あり）", 250, "雑品類", null, ++sort),
                product("ブレーカー（付物なし）", 350, "雑品類", null, ++sort),
                product("ガスメーター", 150, "雑品類", null, ++sort),
                product("電動工具", 90, "雑品類", null, ++sort),
                product("プラスチック雑品", 200, "雑品類", null, ++sort),

                // === 銅類 ===
                product("ピカ銅", 2140, "銅類", null, ++sort),
                product("銅A", 2070, "銅類", null, ++sort),
                product("銅B", 2020, "銅類", null, ++sort),
                product("銅C（付物ある）", 1550, "銅類", null, ++sort),
                product("赤釜", 1900, "銅類", null, ++sort),
                product("銅ジエーター", 980, "銅類", null, ++sort),

                // === 線類 ===
                product("F線（VA線）", 920, "線類", null, ++sort),
                product("雑線A", 750, "線類", null, ++sort),
                product("雑線B", 670, "線類", null, ++sort),
                product("雑線（銅率：70%）", 1220, "線類", null, ++sort),
                product("雑線（銅率：50%）", 930, "線類", null, ++sort),
                product("一本線（銅率：80%以上）", 1430, "線類", null, ++sort),
                product("三本線（銅率：60%以上）", 1150, "線類", null, ++sort),
                product("家電線", 630, "線類", null, ++sort),

                // === 真鍮類 ===
                product("真鍮A（付物無）", 1400, "真鍮類", null, ++sort),
                product("真鍮B（付物有）", 1170, "真鍮類", null, ++sort),
                product("真鍮C（付物有）", 970, "真鍮類", null, ++sort),

                // === アルミ ===
                product("アルミサッシ", 400, "アルミ", null, ++sort),
                product("アルミガラA（付物無）", 300, "アルミ", null, ++sort),
                product("アルミガラB（付物有）", 240, "アルミ", null, ++sort),
                product("アルミ雑品", 150, "アルミ", null, ++sort),
                product("アルミホイール", 440, "アルミ", null, ++sort),
                product("アルミ缶", 250, "アルミ", null, ++sort),
                product("タイヤ小（12-13インチ）", 1500, "タイヤ", null, ++sort, "本"),
                product("タイヤ大（16-17インチ）", 3000, "タイヤ", null, ++sort, "本"),

                // === ステンレス ===
                product("ステンレスA（付物無）", 180, "ステンレス", null, ++sort),
                product("ステンレスB（付物有）", 150, "ステンレス", null, ++sort),

                // === 砲金類 ===
                product("砲金", 1600, "砲金類", null, ++sort),
                product("砲金（付物アリ）", 1420, "砲金類", null, ++sort),
                product("メッキ砲金", 1520, "銅類", null, ++sort),

                // === モーター ===
                product("モーターA", 290, "モーター", null, ++sort),
                product("モーターB", 130, "モーター", null, ++sort),
                product("モーターC", 90, "モーター", null, ++sort),

                // === バッテリー ===
                product("バッテリーA", 100, "バッテリー", null, ++sort),
                product("バッテリーB", 80, "バッテリー", null, ++sort),

                // === パイプ管類 ===
                product("エアコンパイプ", 980, "パイプ管類", null, ++sort),
                product("プラスチック皮パイプ", 780, "パイプ管類", null, ++sort),

                // === 生産で追加された4品目（既存56品目の不変IDをずらさないため末尾） ===
                product("タイヤ小（14-15インチ）", 2000, "タイヤ", null, ++sort, "本"),
                product("タイヤ小（18インチ以上）", 3500, "タイヤ", null, ++sort, "本"),
                product("合金", 350, "アルミ", null, ++sort),
                product("解体ステンレス", 130, "ステンレス", null, ++sort),

                // === 官网から移管した基板2品目（V63）。同じく末尾に足して既存 ID をずらさない ===
                // まっさらな DB ではここが唯一の播種経路。V63 は「products が既にある DB」
                // にだけ足す（空の表に足すとこの初期シード自体が走らなくなるため）。
                // 官网向けの表示名・分類・並び順は本番データなので V63 側が持つ。
                product("基板A", 800, "雑品類", null, ++sort),
                product("基板B", 500, "雑品類", null, ++sort)
        );

        for (Product p : products) {
            productMapper.insert(p);
        }
        log.info("商品マスタ初期化完了: {}件", products.size());
    }

    /**
     * Backfill category_id and market_metal_type for existing products.
     * Safe to run multiple times (idempotent).
     */
    private void migrateProductData() {
        Map<String, Long> catMap = categoryMapper.findAllOrdered().stream()
                .collect(Collectors.toMap(ProductCategory::getName, ProductCategory::getId, (a, b) -> a));

        if (catMap.isEmpty()) return;

        // Backfill category_id where null
        List<Product> products = productMapper.selectList(
                new LambdaQueryWrapper<Product>().isNull(Product::getCategoryId));

        if (!products.isEmpty()) {
            for (Product p : products) {
                Long catId = catMap.get(p.getCategory());
                if (catId != null) {
                    p.setCategoryId(catId);
                    productMapper.updateById(p);
                }
            }
            log.info("商品 category_id 補完: {}件", products.size());
        }

        // Backfill market_metal_type where null
        backfillMetalType("銅類", "COPPER");
        backfillMetalType("線類", "COPPER");
        backfillMetalType("アルミ", "ALUMINUM");
        backfillMetalType("ステンレス", "NICKEL");
        // 真鍮は銅＋亜鉛、砲金は銅＋錫の合金で、価値の大半は銅から来る（V30 で紐付けを直した）。
        // ここを ZINC のままにすると、誰かが紐付けを一度 NULL にした瞬間、
        // 次の起動でこの行が亜鉛へ引き戻す — V30 の意味が消える時限爆弾になる。
        // 実測: 亜鉛建値基準では実勢比 154〜271%（物理的にあり得ない）、銅基準なら 39.9〜70.2%。
        backfillMetalType("真鍮類", "COPPER");
        backfillMetalType("砲金類", "COPPER");

        // Backfill default recovery rates
        backfillRecoveryRate("銅類", new BigDecimal("95"));
        backfillRecoveryRate("線類", new BigDecimal("90"));
        backfillRecoveryRate("アルミ", new BigDecimal("85"));
        backfillRecoveryRate("ステンレス", new BigDecimal("80"));
        // 80% は亜鉛紐付け時代の値。銅基準での実勢は真鍮 39.9〜56.1%、砲金 58.3〜70.2%
        // （V30 で品目ごとに設定済み）。ここは「新規商品の初期値」としてのみ働くので、
        // 中間あたりの 55% を置く。実際の値は取引が出てから品目ごとに決めること。
        backfillRecoveryRate("真鍮類", new BigDecimal("55"));
        backfillRecoveryRate("砲金類", new BigDecimal("65"));
    }

    private void backfillMetalType(String category, String metalType) {
        UpdateWrapper<Product> uw = new UpdateWrapper<>();
        uw.eq("category", category)
          .isNull("market_metal_type")
          .set("market_metal_type", metalType);
        productMapper.update(null, uw);
    }

    private void backfillRecoveryRate(String category, BigDecimal rate) {
        UpdateWrapper<Product> uw = new UpdateWrapper<>();
        uw.eq("category", category)
          .isNull("recovery_rate")
          .set("recovery_rate", rate);
        productMapper.update(null, uw);
    }

    /**
     * 空の DB に入れる最初の操作員。<b>実在の人名を書かない</b>（公開リポジトリ・演示機で来訪者の目に触れる）。
     * 本番は既に操作員が居るのでここは走らない。
     */
    static List<Operator> defaultOperators(String passwordHash) {
        return Arrays.asList(
                Operator.builder().name("デモ 管理者").loginCode("demo").passwordHash(passwordHash).role("ADMIN").active(true).mustChangePassword(true).build(),
                Operator.builder().name("見本 一郎").loginCode("staff1").passwordHash(passwordHash).role("OPERATOR").active(true).mustChangePassword(true).build(),
                Operator.builder().name("見本 花子").loginCode("staff2").passwordHash(passwordHash).role("OPERATOR").active(true).mustChangePassword(true).build()
        );
    }

    /** 手元開発の初期パスワード（初回ログインで変更を強制）。デモ機では使わない */
    static final String LOCAL_DEV_INITIAL_PASSWORD = "password123";

    /**
     * 最初の操作員に付けるパスワード。
     * <ol>
     *   <li>{@code APP_INITIAL_OPERATOR_PASSWORD} が在ればそれ（デモ機は建機スクリプトが機内で生成して .env に置く）</li>
     *   <li>無くて DEMO_MODE なら<b>公開の既定値を使わず</b>乱数（誰も知らない＝その操作員ではログインできない。
     *       値はログに出さない）</li>
     *   <li>それ以外（手元開発）は従来どおり {@link #LOCAL_DEV_INITIAL_PASSWORD}</li>
     * </ol>
     */
    static String initialOperatorPassword(String configured, boolean demo, Supplier<String> random) {
        if (configured != null && !configured.isBlank()) return configured;
        return demo ? random.get() : LOCAL_DEV_INITIAL_PASSWORD;
    }

    private static String randomPassword() {
        byte[] b = new byte[24];
        new SecureRandom().nextBytes(b);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(b);
    }

    private String initialPasswordHash() {
        boolean demo = DemoMode.isOn();
        if (demo && (initialOperatorPassword == null || initialOperatorPassword.isBlank())) {
            log.warn("[DEMO_MODE] APP_INITIAL_OPERATOR_PASSWORD が未設定のため、初期操作員には誰も知らない乱数のパスワードを付けた"
                    + "（公開の既定値は使わない）。ログインするには .env に設定して DB を作り直すか、パスワードを再設定すること");
        }
        return authService.hashPassword(initialOperatorPassword(initialOperatorPassword, demo, DataInitializer::randomPassword));
    }

    private void initializeOperators() {
        List<Operator> operators = defaultOperators(initialPasswordHash());
        for (Operator op : operators) {
            operatorMapper.insert(op);
        }
        log.info("操作員初期化完了: {}件（初回ログイン時にパスワード変更が必要）", operators.size());
    }

    /** Set default password for operators that don't have one yet */
    private void migrateSlipStatuses() {
        int confirmed = slipMapper.migrateLedgerConfirmedStatuses();
        int defaulted = slipMapper.migrateDefaultStatuses();
        if (confirmed > 0 || defaulted > 0) {
            log.info("伝票ステータス移行完了: 記帳済み={}件, デフォルト(SAVED)={}件", confirmed, defaulted);
        }
    }

    private void migrateOperatorPasswords() {
        LambdaQueryWrapper<Operator> wrapper = new LambdaQueryWrapper<>();
        wrapper.and(w -> w.isNull(Operator::getPasswordHash).or().eq(Operator::getPasswordHash, ""));
        List<Operator> noPassword = operatorMapper.selectList(wrapper);
        if (!noPassword.isEmpty()) {
            String defaultHash = initialPasswordHash();
            for (Operator op : noPassword) {
                op.setPasswordHash(defaultHash);
                op.setMustChangePassword(true);
                if (op.getRole() == null) op.setRole("OPERATOR");
                if (op.getActive() == null) op.setActive(true);
                operatorMapper.updateById(op);
            }
            log.info("操作員パスワード移行完了: {}件（初回ログイン時にパスワード変更が必要）", noPassword.size());
        }
    }

    private void initializeCompanySettings() {
        CompanySettings settings = CompanySettings.builder()
                .companyName("仁和商事株式会社")
                .sloganText("リサイクル管理システム")
                .postalCode("〒243-0023")
                .address("神奈川県厚木市戸田1282")
                .phone("046-401-1806")
                .fax("046-401-1806")
                .businessHours("8:00-19:00 年中無休(年始年末除外)")
                .invoiceTitle("仕入伝票")
                .weightTicketTitle("計量票")
                .copy1Label("仕入伝票(控)")
                .copy2Label("仕入伝票")
                .footerNote1("※5万円以上は、印紙代:200円はお客様のご負担となります。")
                .footerNote2("＊価格に疑問がある場合はお知らせください、適切な範囲で調整いたします。お客様にご満足いただけるよう最大限努めさせていただきます。")
                .build();
        companySettingsMapper.insert(settings);
        log.info("会社設定初期化完了");
    }

    private ProductCategory cat(String name, int order, String color, String icon) {
        return ProductCategory.builder()
                .name(name)
                .displayOrder(order)
                .color(color)
                .icon(icon)
                .build();
    }

    /**
     * 単位つき。タイヤのように<b>重さでなく本数で売買する品目</b>に使う
     * （実データ: タイヤ 252 行の正味重量に小数が 1 つも無い。他品目は 37% が小数）。
     */
    private Product product(String name, int price, String category, BigDecimal dustRate,
                            int sortOrder, String unit) {
        Product p = product(name, price, category, dustRate, sortOrder);
        p.setUnit(unit);
        return p;
    }

    private Product product(String name, int price, String category, BigDecimal dustRate, int sortOrder) {
        Product.ProductBuilder builder = Product.builder()
                .name(name)
                .unitPrice(new BigDecimal(price))
                .category(category)
                .taxMaterialClassification(FixedProductTaxMaterialDefaults.classificationFor(name))
                .sortOrder(sortOrder);
        if (dustRate != null) {
            builder.dustRate(dustRate);
        }
        return builder.build();
    }

    private void initializeExpenseCategories() {
        List<ExpenseCategory> categories = Arrays.asList(
                expCat("ガソリン代", "⛽", 1),
                expCat("高速道路代", "🛣️", 2),
                expCat("車両修理・整備", "🔧", 3),
                expCat("車両保険", "🚗", 4),
                expCat("駐車場代", "🅿️", 5),
                expCat("昼食・飲料代", "🍱", 6),
                expCat("消耗品・工具", "🧤", 7),
                expCat("事務用品", "📎", 8),
                expCat("配送・運搬費", "🚚", 9),
                expCat("機器リース・修理", "⚙️", 10),
                expCat("ゴミ処分費", "🗑️", 11),
                expCat("銀行手数料", "🏦", 12),
                expCat("接待・贈答", "🎁", 13),
                expCat("通信費", "📱", 14),
                expCat("水道光熱費", "💡", 15),
                expCat("その他", "📋", 16)
        );
        for (ExpenseCategory ec : categories) {
            expenseCategoryMapper.insert(ec);
        }
        log.info("費用カテゴリ初期化完了: {}件", categories.size());
    }

    private ExpenseCategory expCat(String name, String icon, int order) {
        return ExpenseCategory.builder()
                .name(name)
                .icon(icon)
                .sortOrder(order)
                .isActive(true)
                .build();
    }
}
