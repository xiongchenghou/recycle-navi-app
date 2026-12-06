package com.scrapmetalrecycling.util;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 同じ会社の司機名簿の中で「多分同じ人」を見つける（2026-10-31 司機管理 V12・大王 定稿 A）。
 *
 * <p>名簿の画面で橙の「可能重複」を出すためだけに使う。<b>自動で合併はしない</b>（裁定 96: 車牌や姓だけで同一視しない）。
 * 合併は係員が対照して 1 組ずつ押す。</p>
 *
 * <ul>
 *   <li>証件番号が同じ → 同じ人（{@link Reason#DOC_NO}）</li>
 *   <li>氏名が同じ（異体字・空白は {@link CounterDocumentMatch#nameKey} で揃える）で、生年月日が両方あって違うのでなければ → 多分同じ人（{@link Reason#NAME}）</li>
 * </ul>
 * <p>判断を SQL に混ぜない（このリポジトリの口径ガードは SQL を実行しない）。</p>
 */
public final class ContactDuplicates {

    private ContactDuplicates() {
    }

    public enum Reason { DOC_NO, NAME }

    /** 名簿の 1 人。docNos はこの人（と合併で吸収した行）の写しの証件番号 */
    public record Person(long id, String name, LocalDate birthDate, Set<String> docNos) {
    }

    /** others = 同じ組の他の人（id 順） */
    public record Duplicate(List<Long> others, Reason reason) {
    }

    public static Map<Long, Duplicate> find(List<Person> people) {
        Map<Long, Long> parent = new HashMap<>();
        Map<Long, Boolean> byDoc = new HashMap<>();
        for (Person p : people) parent.put(p.id(), p.id());
        for (int i = 0; i < people.size(); i++) {
            for (int j = i + 1; j < people.size(); j++) {
                Person a = people.get(i);
                Person b = people.get(j);
                if (sameDocument(a, b)) {
                    union(parent, a.id(), b.id());
                    byDoc.put(a.id(), true);
                    byDoc.put(b.id(), true);
                } else if (sameName(a, b)) {
                    union(parent, a.id(), b.id());
                }
            }
        }
        Map<Long, List<Long>> groups = new LinkedHashMap<>();
        for (Person p : people) groups.computeIfAbsent(root(parent, p.id()), k -> new ArrayList<>()).add(p.id());
        Map<Long, Duplicate> out = new LinkedHashMap<>();
        for (List<Long> group : groups.values()) {
            if (group.size() < 2) continue;
            List<Long> sorted = group.stream().sorted().toList();
            for (Long id : sorted) {
                out.put(id, new Duplicate(sorted.stream().filter(o -> !o.equals(id)).toList(),
                        byDoc.getOrDefault(id, false) ? Reason.DOC_NO : Reason.NAME));
            }
        }
        return out;
    }

    private static boolean sameDocument(Person a, Person b) {
        if (a.docNos() == null || b.docNos() == null) return false;
        return a.docNos().stream().anyMatch(n -> n != null && !n.isBlank() && b.docNos().contains(n));
    }

    private static boolean sameName(Person a, Person b) {
        String key = CounterDocumentMatch.nameKey(a.name());
        if (key == null || key.isBlank() || !key.equals(CounterDocumentMatch.nameKey(b.name()))) return false;
        return a.birthDate() == null || b.birthDate() == null || a.birthDate().equals(b.birthDate());
    }

    private static long root(Map<Long, Long> parent, long id) {
        long r = id;
        while (parent.get(r) != r) r = parent.get(r);
        return r;
    }

    private static void union(Map<Long, Long> parent, long a, long b) {
        long ra = root(parent, a);
        long rb = root(parent, b);
        if (ra != rb) parent.put(Math.max(ra, rb), Math.min(ra, rb));
    }
}
