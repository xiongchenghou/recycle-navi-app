package com.scrapmetalrecycling.dto;

import java.util.List;
import java.util.Set;

/**
 * 服务端が JWT subject から<b>引き直した</b>今の操作員。
 *
 * <p>クライアントが名乗った値ではない。契約 PPS-DEC-010 が
 * 「受控 60 の全ての改価入口は JWT subject から現在の active operator を読み直す。
 * query/body の actor / operator / operatorName を受け取ってはならない」と定めている。
 * 価格の監査は「誰がやったか」に意味があるので、名乗りを信じてはいけない。</p>
 *
 * @param operatorId   operators.id（監査のスナップショット。FK は張らない）
 * @param loginCode    ログインID。capability の鍵であり、リセットを跨いで同じ
 * @param name         表示名（監査に控える）
 * @param role         ADMIN / OPERATOR / FIELD_OPERATOR
 * @param capabilities 撤回されていない capability
 */
public record CurrentActor(
        Long operatorId,
        String loginCode,
        String name,
        String role,
        Set<String> capabilities) {

    public static final String ROLE_ADMIN = "ADMIN";

    public boolean isAdmin() {
        return ROLE_ADMIN.equals(role);
    }

    public boolean has(String capability) {
        return capabilities != null && capabilities.contains(capability);
    }

    /** 監査行に残す capability のスナップショット（順序を安定させる） */
    public String capabilitySnapshot() {
        if (capabilities == null || capabilities.isEmpty()) return "";
        return String.join(",", capabilities.stream().sorted().toList());
    }

    public List<String> sortedCapabilities() {
        return capabilities == null ? List.of() : capabilities.stream().sorted().toList();
    }
}
