package com.scrapmetalrecycling.dto;

import lombok.Data;

/**
 * 客が開いた車 1 台（名前で探した候補に添える・大王 2026-11-04 問答卡）。
 * 押すと客とこの車を選ぶ。档案は変えない。
 */
@Data
public class PlateHistoryEntry {
    private String plateNo;
    private String plateRegion;
    private String plateClass;
    private String plateKana;
    /** この車で最後に切った伝票の日（YYYY-MM-DD）。档案に載っているだけで伝票が無い車は null */
    private String lastUsedAt;
    private int useCount;
    /** 档案に登録の車 */
    private boolean registered;
}
