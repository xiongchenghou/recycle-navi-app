package com.scrapmetalrecycling.dto;

import java.util.UUID;
import lombok.Data;

/**
 * 個人客の氏名・住所・電話だけを、操作員が「客户资料」弹窗で<b>明示的に保存</b>したときに書く要求
 * （大王 2026-10-08 晩・⑦）。新値が null の項目は触らない。空文字は受け付けない（消す操作は客户管理から）。
 *
 * <p>{@code expected*} は弹窗が開いた時点の主档の値。一つでも今の主档と違えば更新しない（409）。</p>
 */
@Data
public class CustomerContactInfoUpdateRequest {
    private String expectedName;
    private String expectedAddress;
    private String expectedPhone;
    private String name;
    private String address;
    private String phone;
    /** この書き込みを運んで来た受付。在れば、証件で別人と確かめた受付・別訪問者の受付には書かない */
    private UUID counterSessionId;
}
