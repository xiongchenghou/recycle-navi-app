package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.ExpenseAccountDTO.AccountDTO;
import com.scrapmetalrecycling.dto.ExpenseAccountDTO.AliasCreateRequest;
import com.scrapmetalrecycling.dto.ExpenseAccountDTO.AliasDTO;
import com.scrapmetalrecycling.dto.ExpenseAccountDTO.ClassifyRequest;
import com.scrapmetalrecycling.dto.ExpenseAccountDTO.ClassifyResult;
import com.scrapmetalrecycling.dto.ExpenseAccountDTO.OptionDTO;
import com.scrapmetalrecycling.dto.ExpenseAccountDTO.UnclassifiedExpenseDTO;
import com.scrapmetalrecycling.dto.ExpenseAccountDTO.QuickCreateResult;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.ExpenseAccountService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/**
 * 経費受控科目（F4 Part2）。
 *
 * <p>参照は認証済みなら誰でも、書き込みは ADMIN 限定（<b>例外は {@code POST /quick} だけ</b>: 小口現金でその場で科目を足す・
 * ADMIN・OPERATOR）。
 * 科目の有効/無効の切替は PUT /expense-accounts/{id} の isActive で行う
 * （専用のトグルエンドポイントは持たない）。</p>
 */
@RestController
@RequestMapping("/expense-accounts")
@RequiredArgsConstructor
public class ExpenseAccountController {

    private final ExpenseAccountService expenseAccountService;
    private final CurrentActorService actors;

    // ========== 科目 ==========

    /**
     * 科目一覧（フラット配列）。
     * 大分類ごとのグルーピングはフロント（groupAccountsByMajorCategory）の責務。
     */
    @RequireRole("ADMIN")
    @GetMapping
    public ResponseEntity<List<AccountDTO>> list() {
        return ResponseEntity.ok(expenseAccountService.listAll());
    }

    /**
     * 記録フォームの選択肢（有効な科目だけ）。<b>ここだけは全ロールが読める。</b>
     *
     * <p>経費を記録するのは OPERATOR も同じで、科目を選べなければ記録が始まらない。
     * かといって上の管理用一覧の ADMIN 制限を緩めると、別名の件数・無効科目・
     * 内部フラグまで誰にでも見えてしまう。あの制限は「前端では隠れているのに API は
     * 素通し」だった穴を塞いだもので、F6PermissionBoundaryTest が守っている。</p>
     *
     * <p>そこで制限には触らず、選択肢に要る 4 項目（id / code / name / 大分類）だけを
     * 別の型で返す。書き込み側の端点はすべて ADMIN のまま。</p>
     */
    @GetMapping("/options")
    public ResponseEntity<List<OptionDTO>> options() {
        return ResponseEntity.ok(expenseAccountService.listOptions());
    }

    /**
     * 🔴 小口現金の入力条から、その場で科目を足す（V6・大王 2026-10-05）。<b>ADMIN 限定ではない</b>
     * （操作員が直接作れる＝上の {@code create} とは別の口。ここだけ OPERATOR も通す）。
     * 作れるのは「既存の大分類の下に・名前だけ」。コードは自動・同名は既存を返す。管理画面の完全な作成は ADMIN のまま。
     * 経費の記録（{@code POST /cash/expenses}）と同じ ADMIN・OPERATOR に揃えてある。
     *
     * @return 新規作成は 201、同名の既存を使ったときは 200（{@code created=false}）
     */
    @RequireRole({"ADMIN", "OPERATOR"})
    @PostMapping("/quick")
    public ResponseEntity<QuickCreateResult> quickCreate(@RequestBody QuickCreateRequest body, HttpServletRequest request) {
        if (body == null) throw new IllegalArgumentException("リクエスト本文が必要です");
        // @RequireRole が見るのは token のクレーム。role を下げても token 世代は上がらず旧 token が生きるので、
        // DB のいまの role でも確かめる（無効化された人は requireActor が止める）
        var actor = actors.requireActor(request);
        if (!"ADMIN".equals(actor.role()) && !"OPERATOR".equals(actor.role())) {
            throw new ForbiddenOperationException("この操作の権限がありません");
        }
        QuickCreateResult result = expenseAccountService.quickCreate(
                body.name(), body.majorCategory(), actor.name());
        return ResponseEntity.status(result.isCreated() ? HttpStatus.CREATED : HttpStatus.OK).body(result);
    }

    public record QuickCreateRequest(String name, String majorCategory) {}

    @RequireRole("ADMIN")
    @PostMapping
    public ResponseEntity<AccountDTO> create(@Valid @RequestBody AccountDTO dto) {
        return ResponseEntity.status(HttpStatus.CREATED).body(expenseAccountService.create(dto));
    }

    /**
     * 科目更新。isActive を省略した場合は現在の有効/無効状態を維持する。
     * code も更新対象（衝突は 409）。
     */
    @RequireRole("ADMIN")
    @PutMapping("/{id}")
    public ResponseEntity<AccountDTO> update(@PathVariable Long id, @Valid @RequestBody AccountDTO dto) {
        return ResponseEntity.ok(expenseAccountService.update(id, dto));
    }

    /** 参照されている科目は物理削除せず無効化される */
    @RequireRole("ADMIN")
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable Long id) {
        expenseAccountService.delete(id);
        return ResponseEntity.noContent().build();
    }

    // ========== 旧表記（別名） ==========

    @RequireRole("ADMIN")
    @GetMapping("/aliases")
    public ResponseEntity<List<AliasDTO>> listAliases() {
        return ResponseEntity.ok(expenseAccountService.listAliases());
    }

    @RequireRole("ADMIN")
    @PostMapping("/aliases")
    public ResponseEntity<AliasDTO> addAlias(@Valid @RequestBody AliasCreateRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(expenseAccountService.addAlias(request.getAlias(), request.getAccountId()));
    }

    @RequireRole("ADMIN")
    @DeleteMapping("/aliases/{id}")
    public ResponseEntity<Void> deleteAlias(@PathVariable Long id) {
        expenseAccountService.deleteAlias(id);
        return ResponseEntity.noContent().build();
    }

    // ========== 分類 ==========

    /**
     * 未分類経費への自動分類（別名の完全一致のみ）。冪等。
     * 一致しなかった経費は未分類のまま残り、プリフライト検査10 に現れる。
     */
    @RequireRole("ADMIN")
    @PostMapping("/classify")
    public ResponseEntity<ClassifyResult> classify(
            @RequestBody(required = false) ClassifyRequest request) {
        String yearMonth = request != null ? request.getYearMonth() : null;
        return ResponseEntity.ok(expenseAccountService.classify(yearMonth));
    }

    /** 人間の判断が要る経費の一覧（提案は完全一致で引けた場合のみ・null もある） */
    @RequireRole("ADMIN")
    @GetMapping("/unclassified")
    public ResponseEntity<List<UnclassifiedExpenseDTO>> listUnclassified(
            @RequestParam(required = false) String yearMonth) {
        return ResponseEntity.ok(expenseAccountService.listUnclassified(yearMonth));
    }
}
