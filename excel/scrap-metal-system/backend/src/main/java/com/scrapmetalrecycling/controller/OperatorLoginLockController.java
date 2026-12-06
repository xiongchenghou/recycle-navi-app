package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.entity.Operator;
import com.scrapmetalrecycling.mapper.OperatorMapper;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.LoginLockService;
import com.scrapmetalrecycling.service.OperatorChangeEventService;
import com.scrapmetalrecycling.util.LoginCodeNormalizer;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 操作員管理の「ログインの締め出し」（大王 2026-11-16 問答卡「全按推荐」）。
 *
 * <p>以前は連続 5 回まちがえると 15 分待つしかなく、管理者にも解く場所が無かった。
 * ここで「いま締め出されている ID」と、その場で解く釦を出す。解いた事実は WARN で残す（誰が・どの操作員を）。</p>
 */
@Slf4j
@RestController
@RequestMapping("/operators")
@RequiredArgsConstructor
public class OperatorLoginLockController {

    private final OperatorMapper operatorMapper;
    private final LoginLockService loginLockService;
    private final OperatorChangeEventService changeEvents;
    private final CurrentActorService currentActorService;

    /** いま締め出されている操作員（端末ごと・ID ごとのどちらでも）。締め出しが無ければ空配列 */
    @RequireRole("ADMIN")
    @GetMapping("/login-locks")
    public ResponseEntity<List<Map<String, Object>>> listLocks() {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Operator op : operatorMapper.selectList(null)) {
            if (op.getLoginCode() == null || op.getLoginCode().isBlank()) continue;
            loginLockService.lockedUntil(LoginCodeNormalizer.normalize(op.getLoginCode())).ifPresent(until -> {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("operatorId", op.getId());
                m.put("lockedUntil", until);
                rows.add(m);
            });
        }
        return ResponseEntity.ok(rows);
    }

    /** その場で解く。止まっていなかったら {@code unlocked=false}（画面で「止まっていませんでした」と言う） */
    @RequireRole("ADMIN")
    @PostMapping("/{id}/login-unlock")
    @Transactional
    public ResponseEntity<Map<String, Object>> unlock(@PathVariable Long id, HttpServletRequest http) {
        Operator op = operatorMapper.selectById(id);
        if (op == null) throw new ResourceNotFoundException("操作員が見つかりません: " + id);
        if (op.getLoginCode() == null || op.getLoginCode().isBlank()) {
            return ResponseEntity.ok(Map.of("id", id, "unlocked", false));
        }
        boolean unlocked = loginLockService.unlock(LoginCodeNormalizer.normalize(op.getLoginCode()));
        log.warn("ログイン締め出しの解除: by={} target=operator#{} wasLocked={}",
                http.getAttribute("operatorName"), id, unlocked);
        if (unlocked) {
            // 変更の記録（V222〔仮番〕）。止まっていなかったときは何も変えていないので書かない
            changeEvents.record(currentActorService.resolve(http).orElse(null), op,
                    OperatorChangeEventService.LOGIN_UNLOCK, null, null);
        }
        return ResponseEntity.ok(Map.of("id", id, "unlocked", unlocked));
    }
}
