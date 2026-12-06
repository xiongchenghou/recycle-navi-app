package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CompanyNavigationDefaultsDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.mapper.CompanySettingsMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;

@Service
@Transactional
@RequiredArgsConstructor
@Slf4j
public class CompanySettingsService {

    private final CompanySettingsMapper mapper;
    private final ObjectMapper objectMapper;

    private static final int MAX_NAV_ITEMS = 64;
    private static final int MAX_ROUTE_LENGTH = 160;

    /** 会社設定を取得（1行のみ）。存在しない場合はデフォルトを返す */
    @Transactional(readOnly = true)
    public CompanySettings get() {
        var list = mapper.selectList(null);
        if (list.isEmpty()) {
            return CompanySettings.builder()
                    .companyName("")
                    .postalCode("")
                    .address("")
                    .phone("")
                    .fax("")
                    .businessHours("")
                    .invoiceTitle("仕入伝票")
                    .weightTicketTitle("計量票")
                    .copy1Label("仕入伝票(控)")
                    .copy2Label("仕入伝票")
                    .build();
        }
        return list.get(0);
    }

    /** 会社設定を保存（upsert: 既存があれば更新、なければ挿入） */
    public CompanySettings save(CompanySettings settings) {
        settings.setGoogleReviewUrl(normalizeReviewUrl(settings.getGoogleReviewUrl()));
        settings.setUpdatedAt(LocalDateTime.now());
        var existing = mapper.selectList(null);
        if (existing.isEmpty()) {
            mapper.insert(settings);
        } else {
            // 旧前端はこの2列を送らない。会社情報だけを保存した操作で
            // 全社ナビ既定が消えないよう、専用端点以外では既存値を保持する。
            if (settings.getDefaultNavOrderJson() == null) {
                settings.setDefaultNavOrderJson(existing.get(0).getDefaultNavOrderJson());
            }
            if (settings.getDefaultMobileNavOrderJson() == null) {
                settings.setDefaultMobileNavOrderJson(existing.get(0).getDefaultMobileNavOrderJson());
            }
            // 旧前端は運用切替日を送らない。会社名や印影だけの保存で切替を解除しない。
            if (settings.getWebPrimarySince() == null) {
                settings.setWebPrimarySince(existing.get(0).getWebPrimarySince());
            }
            // 口コミのリンク（V211）も同じ: 旧前端は送らない。消すときは空文字が来る
            if (settings.getGoogleReviewUrl() == null) {
                settings.setGoogleReviewUrl(existing.get(0).getGoogleReviewUrl());
            }
            settings.setId(existing.get(0).getId());
            mapper.updateById(settings);
        }
        return settings;
    }

    /** ログイン済み全員へ返す、画像などを含まない小さなナビ既定契約。 */
    @Transactional(readOnly = true)
    public CompanyNavigationDefaultsDTO getNavigationDefaults() {
        CompanySettings settings = get();
        return new CompanyNavigationDefaultsDTO(
                decodeOrder(settings.getDefaultNavOrderJson()),
                decodeOrder(settings.getDefaultMobileNavOrderJson()));
    }

    /** ADMIN が全社既定だけを更新する。会社情報・印影には触らない。 */
    public CompanyNavigationDefaultsDTO saveNavigationDefaults(CompanyNavigationDefaultsDTO request) {
        if (request == null) throw new IllegalArgumentException("ナビ設定が必要です");
        List<String> desktop = normalizeOrder(request.order());
        List<String> mobile = normalizeOrder(request.mobileOrder());

        CompanySettings settings = get();
        settings.setDefaultNavOrderJson(encodeOrder(desktop));
        settings.setDefaultMobileNavOrderJson(encodeOrder(mobile));
        settings.setUpdatedAt(LocalDateTime.now());

        var existing = mapper.selectList(null);
        if (existing.isEmpty()) {
            mapper.insert(settings);
        } else {
            settings.setId(existing.get(0).getId());
            mapper.updateById(settings);
        }
        return new CompanyNavigationDefaultsDTO(desktop, mobile);
    }

    private List<String> decodeOrder(String json) {
        if (json == null || json.isBlank()) return List.of();
        try {
            return normalizeOrder(objectMapper.readValue(json, new TypeReference<List<String>>() { }));
        } catch (JsonProcessingException | IllegalArgumentException invalid) {
            // 壊れた会社既定でメニューを消さない。前端も同じく内蔵既定へ倒す。
            log.warn("会社ナビ既定を読めないため内蔵既定へフォールバックします", invalid);
            return List.of();
        }
    }

    private String encodeOrder(List<String> order) {
        try {
            return objectMapper.writeValueAsString(order);
        } catch (JsonProcessingException impossible) {
            throw new IllegalStateException("ナビ設定を保存できません", impossible);
        }
    }

    private List<String> normalizeOrder(List<String> raw) {
        if (raw == null) return List.of();
        if (raw.size() > MAX_NAV_ITEMS) {
            throw new IllegalArgumentException("ナビ項目が多すぎます");
        }
        LinkedHashSet<String> unique = new LinkedHashSet<>();
        for (String value : raw) {
            if (value == null) throw new IllegalArgumentException("ナビ項目が不正です");
            String route = value.trim();
            if (!route.startsWith("/") || route.length() > MAX_ROUTE_LENGTH) {
                throw new IllegalArgumentException("ナビ項目が不正です");
            }
            unique.add(route);
        }
        return new ArrayList<>(unique);
    }

    /**
     * 口コミのリンク（裁定 280〔仮番〕）。null＝送られていない（既存を保つ）・空＝消す。
     * Google の https だけを通す —— 客のスマートフォンが開く先なので、打ち間違いや別のサイトを QR にしない。
     */
    static String normalizeReviewUrl(String url) {
        if (url == null) return null;
        String u = url.trim();
        if (u.isEmpty()) return "";
        if (u.length() > 500 || !u.matches("^https://(search\\.google\\.com|www\\.google\\.com|maps\\.google\\.com|g\\.page|maps\\.app\\.goo\\.gl)/\\S*$")) {
            throw new IllegalArgumentException("Google の口コミのリンク（https://search.google.com/local/writereview?placeid=… など）を入れてください");
        }
        return u;
    }
}
