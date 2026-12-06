package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** 受ける key の白名単（DB を使わない部分だけ。読み書きは UiPrefsPostgresIntegrationTest） */
class UiPrefsServiceKeyTest {

    @Test
    void acceptsOrderPageShortcuts() {
        // 開単の ☰ 菜単のショートカット（大王 2026-10-26 問答卡・各自で設定・アカウントに保存）
        assertThatCode(() -> UiPrefsService.requireKey("orderPage.shortcuts")).doesNotThrowAnyException();
        assertThatCode(() -> UiPrefsService.requireKey("salesInspection.shortcuts")).doesNotThrowAnyException();
        // 設定 → 店舗アプリ（裁定 234・269〔仮番〕）。頁ごとの快捷键の帳面（前端 utils/pageShortcuts）
        assertThatCode(() -> UiPrefsService.requireKey("storeAgents.shortcuts")).doesNotThrowAnyException();
        // 商品管理の盤面（停止・統合・削除・裁定 234）
        assertThatCode(() -> UiPrefsService.requireKey("productBoard.shortcuts")).doesNotThrowAnyException();
        assertThatCode(() -> UiPrefsService.requireKey("orderPage.layout")).doesNotThrowAnyException();
        // 法定台帳の「本人確認書をまとめて落とす」（裁定 234）
        assertThatCode(() -> UiPrefsService.requireKey("honninBulk.shortcuts")).doesNotThrowAnyException();
        assertThatCode(() -> UiPrefsService.requireKey("orderPage.skin")).doesNotThrowAnyException();
        // 操作員管理（裁定 234・305〔仮番〕）
        assertThatCode(() -> UiPrefsService.requireKey("operators.shortcuts")).doesNotThrowAnyException();
        // お客様フォロー（裁定 234・306）。前端の帳面 customerFollow.shortcuts —— 白名単に無いと 400 で快捷键が保存できない（2026-11-22 本番で実測）
        assertThatCode(() -> UiPrefsService.requireKey("customerFollow.shortcuts")).doesNotThrowAnyException();
        // 顧客詳細の価格のお知らせ（裁定 234・306 第③便）。前端の帳面 customerPriceNotify.shortcuts
        assertThatCode(() -> UiPrefsService.requireKey("customerPriceNotify.shortcuts")).doesNotThrowAnyException();
    }

    @Test
    void stillRejectsUnknownKeys() {
        assertThatThrownBy(() -> UiPrefsService.requireKey("orderPage.somethingElse"))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
