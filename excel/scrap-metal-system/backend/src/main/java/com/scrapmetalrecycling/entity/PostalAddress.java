package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

/**
 * 日本郵便の郵便番号データ 1 行（V112・便4）。
 *
 * <p>客に住所を「打たせず選ばせる」ための台。取り込みは {@code PostalAddressImporter} が
 * 空のときだけ行う。日本郵便のデータは月次で更新されるが、**自動追従はしない** ——
 * 町名が消えると既存客の住所が引けなくなるため、更新は人が意図して行う。</p>
 *
 * <p>⚠️ 郵便番号は {@code VARCHAR}。CHAR(n) にすると回読が補白つきで戻り、
 * DB 内の比較は正しいのに Java 側で失配する（この仓库で実際に踏んだ）。</p>
 */
@TableName("postal_addresses")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class PostalAddress {

    @TableId(type = IdType.AUTO)
    private Long id;

    /** ハイフン無しの 7 桁 */
    private String postalCode;

    private String prefecture;

    /** 政令市の区は「相模原市南区」で 1 件。市と区を 2 段に割らない（裁定・実測ともこの形） */
    private String city;

    /** 「以下に掲載がない場合」の行は空文字 */
    private String town;

    private String prefectureKana;

    private String cityKana;

    private String townKana;

    /** 市区町村の読みの五十音の行。取り込み時に {@code JapaneseKanaRow} が決める */
    private String cityRow;

    /** 町域の読みの五十音の行 */
    private String townRow;

    /**
     * FALSE = 「以下に掲載がない場合」の行（全国に 1,870 件）。
     * 町名の選択肢には出さないが、郵便番号からは引ける —— その市区町村の代表番号なので。
     */
    private Boolean townListable;
}
