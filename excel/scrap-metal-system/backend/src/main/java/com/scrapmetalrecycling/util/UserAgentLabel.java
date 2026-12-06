package com.scrapmetalrecycling.util;

/**
 * User-Agent を人が読む 1 句にする（「Chrome・Windows」「Safari・iPad」）。
 * ログインの記録と初めての端末の Slack に出す（V222〔仮番〕）。
 * 細かい版は出さない —— 管理者が「どの機械か」を見分けられれば足りる。
 */
public final class UserAgentLabel {

    private UserAgentLabel() {
    }

    public static String of(String ua) {
        if (ua == null || ua.isBlank()) return null;
        return browser(ua) + "・" + os(ua);
    }

    static String browser(String ua) {
        if (ua.contains("Edg/") || ua.contains("EdgA/") || ua.contains("EdgiOS/")) return "Edge";
        if (ua.contains("OPR/")) return "Opera";
        if (ua.contains("Firefox/") || ua.contains("FxiOS/")) return "Firefox";
        if (ua.contains("CriOS/") || ua.contains("Chrome/")) return "Chrome";
        if (ua.contains("Safari/")) return "Safari";
        return "ブラウザ不明";
    }

    static String os(String ua) {
        if (ua.contains("iPad")) return "iPad";
        if (ua.contains("iPhone")) return "iPhone";
        if (ua.contains("Android")) return "Android";
        if (ua.contains("Windows")) return "Windows";
        // iPadOS 13 以降の Safari は Mac と名乗る。触れる画面かどうかは UA では分からない
        if (ua.contains("Mac OS X") || ua.contains("Macintosh")) return "Mac";
        if (ua.contains("CrOS")) return "ChromeOS";
        if (ua.contains("Linux")) return "Linux";
        return "OS 不明";
    }
}
