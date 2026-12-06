package com.scrapmetalrecycling.util;

import java.util.ArrayList;
import java.util.List;

/**
 * 証件で人が決まった後、開いている伝票タブのどれに結ぶか（便1・裁定 71-1）。
 *
 * <h2>なぜ黙って結ばないのか</h2>
 *
 * <p>間違えて結ぶと<b>A の本人確認記録が B の伝票に載る</b>。
 * 法定の記録としては、記録が無いより性質が悪い（<b>嘘の記録</b>になる）。
 * だから「決め手が無いのに 1 つ選ぶ」は一度もしない —— 決まらなければ
 * {@link Action#ASK} で操作員に訊く。多く訊くのは、取り違えるより安い。</p>
 *
 * <h2>忙しい日の形</h2>
 *
 * <p>大王の口述:「不忙的时候就一个客人在称重然后进屋……忙的时候多订单时、
 * 有车号就不容易张冠李戴」。だから規則は 2 段になる ——
 * <b>まず車号で絞り、車号で決まらなければ「開いているのが 1 枚だけか」で決める</b>。
 * 空いている日は後者だけで足り、忙しい日は前者が効く。</p>
 */
public final class CounterTabBinding {

    private CounterTabBinding() {
    }

    /**
     * 開いている伝票タブ 1 枚。
     *
     * @param tabKey 呼び出し側がタブを指せる鍵（伝票 id でも一時キーでもよい）
     * @param plateNo 操作員が入れた車号。まだ入れていなければ {@code null}
     * @param alreadyBound 既に別のお客様が付いているタブは<b>対象外</b>
     */
    public record OpenTab(String tabKey, String plateNo, boolean alreadyBound) {
    }

    public enum Action {
        /** 1 枚に決まった */
        BIND,
        /** 決め手が無い。<b>操作員に訊く</b> */
        ASK,
        /** 開いているタブが無い（計量せずに入ってきた客・小口） */
        NEW_TAB
    }

    /**
     * @param tabKey {@link Action#BIND} のときだけ入る
     * @param candidates 訊く相手（ASK）。渡された順のまま
     * @param reason 画面に出す「なぜこのタブか」。取り違えに気付ける形にするため必ず入れる
     */
    public record Binding(Action action, String tabKey, List<String> candidates, String reason) {
    }

    /**
     * @param customerPlates この客が控えに登録している車号（複数台持ちが居る）
     * @param openTabs いま開いているタブ
     */
    public static Binding bind(List<String> customerPlates, List<OpenTab> openTabs) {
        List<OpenTab> free = new ArrayList<>();
        for (OpenTab t : openTabs == null ? List.<OpenTab>of() : openTabs) {
            if (t != null && !t.alreadyBound()) free.add(t);
        }
        if (free.isEmpty()) {
            return new Binding(Action.NEW_TAB, null, List.of(), "開いているタブが無い");
        }

        List<OpenTab> byPlate = new ArrayList<>();
        for (OpenTab t : free) {
            if (matchesAny(t.plateNo(), customerPlates)) byPlate.add(t);
        }
        if (byPlate.size() == 1) {
            return new Binding(Action.BIND, byPlate.get(0).tabKey(), List.of(), "尾号一致 1 件");
        }
        if (byPlate.size() > 1) {
            // 同じ客が同じ車号で 2 枚開けている等。どちらの荷物か機械には判らない
            return new Binding(Action.ASK, null, keys(byPlate), "尾号が " + byPlate.size() + " 件に一致");
        }

        // 車号で決まらなかった。空いている日は 1 枚しか開いていないので、それに結んでよい
        if (free.size() == 1) {
            return new Binding(Action.BIND, free.get(0).tabKey(), List.of(), "未結合のタブが 1 枚だけ");
        }
        return new Binding(Action.ASK, null, keys(free), "尾号が一致せず、未結合が " + free.size() + " 枚");
    }

    /** 車号は前後の空白だけ落として比べる（桁や記号の正規化は入れない —— 入れると別の車と当たる） */
    private static boolean matchesAny(String tabPlate, List<String> customerPlates) {
        if (tabPlate == null || customerPlates == null) return false;
        String t = tabPlate.trim();
        if (t.isEmpty()) return false;
        for (String p : customerPlates) {
            if (p != null && t.equals(p.trim())) return true;
        }
        return false;
    }

    private static List<String> keys(List<OpenTab> tabs) {
        List<String> out = new ArrayList<>(tabs.size());
        for (OpenTab t : tabs) out.add(t.tabKey());
        return List.copyOf(out);
    }
}
