package com.scrapmetalrecycling.util;

import java.util.Locale;

/**
 * PC と OCR 平板が<b>同じネットワーク</b>から来ているか（大王 2026-10-19 草稿 v1・「今日の受付」の一覧）。
 *
 * <p>店の PC と平板は同じ回線から出るので、外から見た番地が同じになる。IPv4 は番地の完全一致、
 * IPv6 は前半 64 ビット（家庭・店の回線に配られる単位）で比べる。判らないもの（片方が無い・
 * v4 と v6 が混ざる・読めない）は {@code UNKNOWN} —— 「別」とは言わない。</p>
 *
 * <p>番地そのものは画面に出さない。返すのは 3 つの語だけ。</p>
 */
public final class CounterNetworkMatch {

    public static final String SAME = "SAME";
    public static final String OTHER = "OTHER";
    public static final String UNKNOWN = "UNKNOWN";

    private CounterNetworkMatch() {}

    public static String of(String pc, String device) {
        String a = pc == null ? "" : pc.trim();
        String b = device == null ? "" : device.trim();
        if (a.isEmpty() || b.isEmpty()) return UNKNOWN;
        boolean a6 = a.contains(":");
        boolean b6 = b.contains(":");
        if (!a6 && !b6) {
            if (!isIpv4(a) || !isIpv4(b)) return UNKNOWN;
            return a.equals(b) ? SAME : OTHER;
        }
        if (a6 && b6) {
            String pa = prefix64(a);
            String pb = prefix64(b);
            if (pa == null || pb == null) return UNKNOWN;
            return pa.equals(pb) ? SAME : OTHER;
        }
        return UNKNOWN;
    }

    private static boolean isIpv4(String s) {
        String[] parts = s.split("\\.", -1);
        if (parts.length != 4) return false;
        for (String p : parts) {
            if (p.isEmpty() || p.length() > 3 || !p.chars().allMatch(Character::isDigit)) return false;
            if (Integer.parseInt(p) > 255) return false;
        }
        return true;
    }

    /** IPv6 を展開して前半 4 組（64 ビット）を返す。読めなければ null */
    private static String prefix64(String s) {
        String t = s.toLowerCase(Locale.ROOT);
        int zone = t.indexOf('%');
        if (zone >= 0) t = t.substring(0, zone);
        if (t.startsWith("[") && t.endsWith("]")) t = t.substring(1, t.length() - 1);
        if (t.indexOf("::") != t.lastIndexOf("::")) return null;
        String[] groups = new String[8];
        if (t.contains("::")) {
            String[] head = t.substring(0, t.indexOf("::")).isEmpty() ? new String[0] : t.substring(0, t.indexOf("::")).split(":", -1);
            String tailStr = t.substring(t.indexOf("::") + 2);
            String[] tail = tailStr.isEmpty() ? new String[0] : tailStr.split(":", -1);
            if (head.length + tail.length > 7) return null;
            for (int i = 0; i < 8; i++) groups[i] = "0";
            for (int i = 0; i < head.length; i++) groups[i] = head[i];
            for (int i = 0; i < tail.length; i++) groups[8 - tail.length + i] = tail[i];
        } else {
            String[] all = t.split(":", -1);
            if (all.length != 8) return null;
            groups = all;
        }
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < 4; i++) {
            String g = groups[i];
            if (g.isEmpty() || g.length() > 4 || !g.chars().allMatch(c -> Character.digit(c, 16) >= 0)) return null;
            out.append(Integer.parseInt(g, 16)).append(':');
        }
        return out.toString();
    }
}
