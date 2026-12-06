package com.scrapmetalrecycling.service;

import java.util.*;

/**
 * 「取れたのに対照表に無い」と「対照表にあるのに取れなくなった」を数える。
 *
 * <p>後者が相手の改名の兆候。空欄のまま放っておくと
 * 「その品目は対応が無い」と見分けが付かなくなる。</p>
 */
public final class CompetitorMappingDrift {

    private CompetitorMappingDrift() {}

    public record Drift(List<String> scrapedButUnmapped, List<String> mappedButNotScraped) {
        public boolean hasDrift() {
            return !scrapedButUnmapped.isEmpty() || !mappedButNotScraped.isEmpty();
        }
    }

    public static Drift compare(List<String> scrapedNames, Set<String> mappedNames) {
        List<String> unmapped = scrapedNames.stream()
                .filter(n -> !mappedNames.contains(n)).distinct().toList();

        Set<String> scraped = new HashSet<>(scrapedNames);
        List<String> missing = mappedNames.stream()
                .filter(n -> !scraped.contains(n)).sorted().toList();

        return new Drift(unmapped, missing);
    }
}
