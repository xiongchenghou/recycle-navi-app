package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.PostalAddress;
import com.scrapmetalrecycling.mapper.PostalAddressMapper;
import com.scrapmetalrecycling.util.JapanRegions;
import com.scrapmetalrecycling.util.JapaneseKanaRow;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.util.List;

/**
 * 住所を「選ばせる」ための検索（便4）。
 *
 * <p>客が打つのは番地と建物名だけ。都道府県・市区町村・町域はすべてここが返す選択肢から選ぶ。</p>
 */
@Service
@RequiredArgsConstructor
public class PostalAddressService {

    private final PostalAddressMapper mapper;

    /** 郵便番号 7 桁から引く。ハイフンや全角が混ざっても拾う */
    public List<PostalAddress> byPostalCode(String raw) {
        String code = normalizeCode(raw);
        if (code.length() != 7) {
            return List.of();
        }
        return mapper.findByPostalCode(code);
    }

    /**
     * 郵便番号の正規化。客は「２５２-０３２８」のように打つことがある。
     * 全角数字・ハイフン・空白を落として 7 桁の数字だけにする。
     */
    static String normalizeCode(String raw) {
        if (raw == null) {
            return "";
        }
        StringBuilder sb = new StringBuilder(8);
        for (char c : raw.toCharArray()) {
            if (c >= '0' && c <= '9') {
                sb.append(c);
            } else if (c >= '０' && c <= '９') {
                sb.append((char) ('0' + (c - '０')));
            }
            // ハイフン・空白・その他は落とす
        }
        return sb.toString();
    }

    /** 地方でまとめた 47 都道府県（画面はこの順に並べる） */
    public List<JapanRegions.Region> regions() {
        return JapanRegions.REGIONS;
    }

    /** 市区町村。row が空なら全件 */
    public List<PostalAddressMapper.CityRow> cities(String prefecture, String row) {
        return mapper.findCities(prefecture, blankToNull(row));
    }

    /** 町名。row が空なら全件 */
    public List<PostalAddressMapper.TownRow> towns(String prefecture, String city, String row) {
        return mapper.findTowns(prefecture, city, blankToNull(row));
    }

    /** 町名まで決まったときの郵便番号（複数在り得る） */
    public List<PostalAddress> byTown(String prefecture, String city, String town) {
        return mapper.findByTown(prefecture, city, town);
    }

    /** 画面に並べる五十音の行 */
    public List<String> kanaRows() {
        return JapaneseKanaRow.ROWS;
    }

    /** データが入っているか（取り込み前は 0） */
    public long count() {
        return mapper.countAll();
    }

    private static String blankToNull(String s) {
        return (s == null || s.isBlank()) ? null : s;
    }
}
