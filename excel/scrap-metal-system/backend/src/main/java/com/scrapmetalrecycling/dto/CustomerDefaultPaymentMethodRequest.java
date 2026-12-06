package com.scrapmetalrecycling.dto;

import lombok.Data;

/**
 * 主档の既定支払方法を「以後ずっと」直す要求（Q-20261008-15）。操作員が提醒の帯で<b>明示的に</b>押したときだけ送られる。
 * {@code expected} は画面が見ていた主档の値（未設定は null）。違えば他の人が先に直したので 409 で断る。
 */
@Data
public class CustomerDefaultPaymentMethodRequest {
    /** 新しい既定: CASH か MONTHLY だけ（振込は提醒の対象外） */
    private String method;
    /** 画面が見ていた主档の値。null＝未設定 */
    private String expected;
}
