package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.mapper.UiPrefsRepository;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * 操作員ごとの画面の好み。<b>本人の分だけ</b>読み書きする（operatorId は呼び出し側がログイン者から渡す）。
 *
 * <p>受ける key は白名単だけ（{@link #ALLOWED_KEYS}）。新しい画面が好みを持つときはここへ 1 行足す。
 * value は JSON object で 16KB まで。それ以外は 400。</p>
 */
@Service
public class UiPrefsService {

    /** 受ける key。history.columns＝取引履歴の列順・幅／product.selector＝商品選択の外観・模板／product.pickLog＝最常点击の記録／
     *  orderPage.shortcuts＝開単の ☰ 菜単のショートカット（大王 2026-10-26）／nav.menu＝左メニューの表示方式・よく使う・組の開閉（大王 2026-10-26）／
     *  salesInspection.shortcuts＝売鉄記録の検収の操作のショートカット（裁定 234・258〔仮番〕）／
     *  storeAgents.shortcuts＝設定 → 店舗アプリの操作のショートカット（裁定 234・269〔仮番〕・前端 utils/pageShortcuts の頁ごとの帳面）／
     *  productBoard.shortcuts＝商品管理の盤面の停止・統合・削除のショートカット（裁定 234・前端 utils/productBoardShortcuts）／
     *  orderPage.layout＝開単頁の配置（新しい右栏配置か元の配置か・大王 2026-11-18 問答卡「跟着操作员走」・前端 stores/useOrderLayoutStore）／
     *  honninBulk.shortcuts＝法定台帳の「本人確認書をまとめて落とす」のショートカット（裁定 234・前端 utils/honninBulkShortcuts）／
     *  orderPage.skin＝開単頁左側の見た目（元のまま／票頭／複写伝票／表計算／枠なし・色と線と字の大きさだけ・大王 2026-11-19・前端 stores/useEntrySkinStore）／
     *  operators.shortcuts＝操作員管理の追加・タブ切替・詳細の操作のショートカット（裁定 234・305〔仮番〕・前端 utils/operatorAdminShortcuts）／
     *  customerFollow.shortcuts＝お客様フォローの操作のショートカット（裁定 234・306）
     *  customerPriceNotify.shortcuts＝顧客詳細の価格のお知らせ（止める等）のショートカット（裁定 234・306 第③便） */
    public static final Set<String> ALLOWED_KEYS = Set.of("history.columns", "product.selector", "product.pickLog", "orderPage.shortcuts", "nav.menu",
            "salesInspection.shortcuts", "storeAgents.shortcuts", "productBoard.shortcuts", "orderPage.layout",
            "honninBulk.shortcuts", "orderPage.skin", "operators.shortcuts", "customerFollow.shortcuts",
            "customerPriceNotify.shortcuts");
    public static final int MAX_VALUE_BYTES = 16 * 1024;
    static final Pattern KEY_SHAPE = Pattern.compile("^[a-z][A-Za-z0-9.]{1,63}$");

    public record Pref(String key, Map<String, Object> value, LocalDateTime updatedAt) { }

    private final UiPrefsRepository repo;
    private final ObjectMapper mapper;

    public UiPrefsService(UiPrefsRepository repo, ObjectMapper mapper) {
        this.repo = repo;
        this.mapper = mapper;
    }

    static void requireKey(String key) {
        if (key == null || !KEY_SHAPE.matcher(key).matches() || !ALLOWED_KEYS.contains(key)) {
            throw new IllegalArgumentException("この設定キーは使えません: " + key);
        }
    }

    public Optional<Pref> get(long operatorId, String key) {
        requireKey(key);
        return repo.find(operatorId, key).map(r -> new Pref(key, parse(r.valueJson()), r.updatedAt()));
    }

    /** @return 書いた時刻（JST・応用側で付ける） */
    public LocalDateTime put(long operatorId, String key, Object value) {
        requireKey(key);
        if (!(value instanceof Map<?, ?>)) throw new IllegalArgumentException("設定の値は JSON object で渡してください");
        String json;
        try {
            json = mapper.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalArgumentException("設定の値を JSON にできません");
        }
        if (json.getBytes(StandardCharsets.UTF_8).length > MAX_VALUE_BYTES) {
            throw new IllegalArgumentException("設定の値が大きすぎます（上限 " + (MAX_VALUE_BYTES / 1024) + "KB）");
        }
        LocalDateTime now = LocalDateTime.now(JstBusinessDate.ZONE);
        repo.upsert(operatorId, key, json, now);
        return now;
    }

    public void delete(long operatorId, String key) {
        requireKey(key);
        repo.delete(operatorId, key);
    }

    private Map<String, Object> parse(String json) {
        try {
            @SuppressWarnings("unchecked")
            Map<String, Object> m = mapper.readValue(json, LinkedHashMap.class);
            return m;
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("保存済みの設定を読めません", e);
        }
    }
}
