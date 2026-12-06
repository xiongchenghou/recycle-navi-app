package com.scrapmetalrecycling.config;

import org.springframework.jdbc.core.JdbcTemplate;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import static com.scrapmetalrecycling.util.TaxMaterialClassification.*;

/**
 * 固定62品目の材質既定。商品名が明示する材質だけを設定し、混合物・付着物の割合は推測しない。
 * 相場連動先や掛率は成分分析ではないため参照しない。税額・特例適用の最終判断には使わない。
 */
final class FixedProductTaxMaterialDefaults {

    static final String INITIALIZATION_REASON =
            "固定品目の材質既定を初期設定（2026-09-10版・商品名が明示する材質のみ、税務適用の最終判断ではない）";

    private static final Map<String, String> DEFAULTS = buildDefaults();

    private FixedProductTaxMaterialDefaults() {
    }

    static String classificationFor(String productName) {
        return DEFAULTS.getOrDefault(productName, UNCLASSIFIED);
    }

    /** 人工設定履歴がない未分類商品だけを補完し、更新と監査を単一SQLで原子的に保存する。 */
    static int backfill(JdbcTemplate jdbc) {
        List<Map.Entry<String, String>> known = DEFAULTS.entrySet().stream()
                .filter(entry -> !UNCLASSIFIED.equals(entry.getValue()))
                .sorted(Map.Entry.comparingByKey()).toList();
        List<Object> parameters = new ArrayList<>();
        for (var entry : known) {
            parameters.add(entry.getKey());
            parameters.add(entry.getValue());
        }
        parameters.add(INITIALIZATION_REASON);
        String values = known.stream().map(entry -> "(?, ?)").collect(Collectors.joining(", "));
        return jdbc.update("""
                WITH defaults(name, classification) AS (VALUES %s),
                updated AS (
                    UPDATE products p
                       SET tax_material_classification = d.classification,
                           updated_at = CURRENT_TIMESTAMP
                      FROM defaults d
                     WHERE p.name = d.name
                       AND p.tax_material_classification = 'UNCLASSIFIED'
                       AND NOT EXISTS (
                           SELECT 1 FROM product_tax_material_audit a WHERE a.product_id = p.id
                       )
                    RETURNING p.id, p.tax_material_classification
                )
                INSERT INTO product_tax_material_audit
                    (product_id, old_classification, new_classification, reason, actor_name)
                SELECT id, 'UNCLASSIFIED', tax_material_classification, ?, 'SYSTEM'
                  FROM updated
                """.formatted(values), parameters.toArray());
    }

    private static Map<String, String> buildDefaults() {
        Map<String, String> defaults = new LinkedHashMap<>();
        add(defaults, COPPER_BASED,
                "ピカ銅", "銅A", "銅B", "赤釜",
                "雑線（銅率：70%）", "雑線（銅率：50%）",
                "一本線（銅率：80%以上）", "三本線（銅率：60%以上）",
                "真鍮A（付物無）", "砲金", "メッキ砲金");
        add(defaults, OTHER_METAL,
                "鉄くず", "鉄ガス切材", "H鋼", "鉄くず（コイル）", "鉄くず（いっとかん）", "鉛",
                "アルミサッシ", "アルミガラA（付物無）", "アルミホイール", "アルミ缶",
                "ステンレスA（付物無）", "解体ステンレス");
        add(defaults, NOT_APPLICABLE,
                "タイヤ小（12-13インチ）", "タイヤ小（14-15インチ）",
                "タイヤ大（16-17インチ）", "タイヤ小（18インチ以上）");
        // 残りも名録に明示する。管理者が商品マスタで一度確認すれば以後の伝票へ自動反映される。
        add(defaults, UNCLASSIFIED,
                "長尺", "丹入", "タンク", "上雑品", "給湯器", "工業上雑品", "工業雑品A", "工業雑品B",
                "ブレーカー（付物あり）", "ブレーカー（付物なし）", "ガスメーター", "電動工具", "プラスチック雑品",
                "銅C（付物ある）", "銅ジエーター", "F線（VA線）", "雑線A", "雑線B", "家電線",
                "真鍮B（付物有）", "真鍮C（付物有）", "アルミガラB（付物有）", "アルミ雑品",
                "ステンレスB（付物有）", "砲金（付物アリ）", "モーターA", "モーターB", "モーターC",
                "バッテリーA", "バッテリーB", "エアコンパイプ", "プラスチック皮パイプ", "合金", "基板A", "基板B");
        return Collections.unmodifiableMap(defaults);
    }

    private static void add(Map<String, String> defaults, String classification, String... names) {
        for (String name : names) {
            if (defaults.putIfAbsent(name, classification) != null) {
                throw new IllegalStateException("固定品目の材質既定が重複しています: " + name);
            }
        }
    }
}
