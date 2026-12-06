package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.entity.Operator;
import com.scrapmetalrecycling.entity.OperatorCapability;
import com.scrapmetalrecycling.mapper.OperatorCapabilityMapper;
import com.scrapmetalrecycling.mapper.OperatorMapper;
import jakarta.servlet.http.HttpServletRequest;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.LinkedHashSet;
import java.util.Optional;
import java.util.Set;

/**
 * JWT subject から「今の操作員」を<b>DB から引き直す</b>唯一の入口。
 *
 * <h2>なぜトークンの中身をそのまま使わないのか</h2>
 * <p>{@code JwtAuthFilter} は role と name を<b>トークンのクレームから</b>
 * request attribute に置く。トークンは最大 24 時間有効なので、その間に
 * 無効化された操作員も、降格された操作員も、クレームの中では現役のままになる。
 * 価格の審計身元と発布権限は「今」を見なければ意味がないので、ここで引き直す。</p>
 *
 * <h2>認証が無効なとき（AUTH_ENABLED=false / 開発専用）</h2>
 * <p>subject が無いので {@link Optional#empty()} を返す。改価の監査は
 * 今までどおり名無しで記録され（既存の挙動と同じ）、公開価格の発布は
 * 「actor が居ない」ので<b>拒否される</b>。fail-closed。</p>
 */
@Service
@Slf4j
public class CurrentActorService {

    private final OperatorMapper operatorMapper;
    private final OperatorCapabilityMapper capabilityMapper;

    public CurrentActorService(OperatorMapper operatorMapper, OperatorCapabilityMapper capabilityMapper) {
        this.operatorMapper = operatorMapper;
        this.capabilityMapper = capabilityMapper;
    }

    /**
     * request に載っている JWT subject から現在の active operator を解決する。
     * 無効化されている・存在しない・subject が無い場合はいずれも empty。
     */
    @Transactional(readOnly = true)
    public Optional<CurrentActor> resolve(HttpServletRequest request) {
        if (request == null) return Optional.empty();
        Object subject = request.getAttribute("operatorId");
        if (!(subject instanceof Long operatorId)) {
            return Optional.empty();
        }
        return resolveById(operatorId);
    }

    @Transactional(readOnly = true)
    /**
     * 🔴 <b>記録を作る操作の唯一の入口。</b>「誰がやったか」を書けないなら操作させない。
     *
     * <p>{@code JwtAuthFilter} は署名・期限・token epoch しか見ず {@code operators.active} を見ない
     * （無効化しても epoch は上がらず JWT は既定 24 時間生きる）。一方 {@link #resolveById} は
     * 無効化された操作員に空を返す。呼び出し側が {@code orElse(null)} していると、
     * <b>無効化された人のブラウザが開いたままなら操作が普通に成功し、
     * 身元の列がすべて NULL で書かれる</b>。監査表に行はあるので件数は正常に見えるが、
     * 中身は無記名で責任を追えない。</p>
     *
     * <p>⚠️ <b>403 を投げる（401 ではない）。</b> 認証はできていて<b>認可ができない</b>ので
     * 意味的に正しく、既存の {@code requireAdmin} と揃う。401 にすると前端の共通処理が
     * 本文を捨ててログイン画面へ飛ばすので、この文言が一度も表示されない。</p>
     *
     * <p>⚠️ <b>認証を切った開発環境（{@code AUTH_ENABLED=false}）でも投げる。</b>
     * {@code JwtAuthFilter} はそのとき属性を一切設定せず素通しするので、ここは空になる。
     * 「開発なら通す」を入れると<b>本番と開発で別の道が通る</b>ことになり、
     * 本番でしか出ない不具合の温床になる。開発でこの機能を触るなら
     * {@code AUTH_ENABLED=true}（既定）で動かすこと。</p>
     */
    public CurrentActor requireActor(HttpServletRequest request) {
        return resolve(request).orElseThrow(() -> new ForbiddenOperationException(
                "記録に残す操作員を確認できませんでした。"
                        + "アカウントが無効化されていないか、管理者に確認してください"));
    }

    public Optional<CurrentActor> resolveById(Long operatorId) {
        if (operatorId == null) return Optional.empty();
        Operator operator = operatorMapper.selectById(operatorId);
        if (operator == null) {
            log.warn("JWT の subject に対応する操作員が居ない: operatorId={}", operatorId);
            return Optional.empty();
        }
        if (Boolean.FALSE.equals(operator.getActive())) {
            log.warn("無効化された操作員のトークンが使われた: operatorId={} loginCode={}",
                    operatorId, operator.getLoginCode());
            return Optional.empty();
        }
        Set<String> capabilities = new LinkedHashSet<>(
                capabilityMapper.findActiveCapabilities(operator.getLoginCode()));
        String role = operator.getRole() != null ? operator.getRole() : "OPERATOR";
        return Optional.of(new CurrentActor(
                operator.getId(), operator.getLoginCode(), operator.getName(), role, capabilities));
    }

    /**
     * 受控 60 の改価入口で使う監査名。<b>クライアントの名乗りは受け取らない。</b>
     * 認証が無効な開発環境では null（既存の挙動と同じ）。
     */
    @Transactional(readOnly = true)
    public String auditNameFor(HttpServletRequest request) {
        return resolve(request).map(CurrentActor::name).orElse(null);
    }

    /**
     * 公開価格の編制・発布に必要な権限をすべて確かめる（契約 PPS-DEC-010 / DEC-002）。
     *
     * <ul>
     *   <li>今も active な操作員であること</li>
     *   <li>role が {@code ADMIN} であること</li>
     *   <li>明示的な {@code PRICE_PUBLISH} capability を持っていること</li>
     * </ul>
     *
     * <p><b>ADMIN は capability を自動的には含意しない</b>し、
     * <b>ADMIN でない者は capability を持っていても拒否</b>する。2 つを独立に見る。</p>
     */
    @Transactional(readOnly = true)
    public CurrentActor requirePublisher(HttpServletRequest request) {
        CurrentActor actor = resolve(request).orElseThrow(() ->
                new ForbiddenOperationException("公開価格の操作には有効な操作員の認証が必要です"));
        return requirePublisher(actor);
    }

    public CurrentActor requirePublisher(CurrentActor actor) {
        if (actor == null) {
            throw new ForbiddenOperationException("公開価格の操作には有効な操作員の認証が必要です");
        }
        if (!actor.isAdmin()) {
            // capability を持っていても ADMIN でなければ拒否（誤配は権限にしない）
            throw new ForbiddenOperationException("公開価格の編制・発布は ADMIN のみ行えます");
        }
        if (!actor.has(OperatorCapability.PRICE_PUBLISH)) {
            throw new ForbiddenOperationException(
                    "公開価格の編制・発布には PRICE_PUBLISH の付与が必要です（ADMIN であることだけでは足りません）");
        }
        return actor;
    }

    /**
     * SAFE funding is an explicit capability, independent from role.
     * A non-admin fund manager is valid; an ADMIN without the grant is not.
     */
    public CurrentActor requireFundManager(CurrentActor actor) {
        if (actor == null) {
            throw new ForbiddenOperationException("資金管理には有効な操作員の認証が必要です");
        }
        if (!actor.has(OperatorCapability.CASH_FUND_MANAGE)) {
            throw new ForbiddenOperationException(
                    "資金管理には CASH_FUND_MANAGE の明示付与が必要です");
        }
        return actor;
    }

    /** ADMIN だけの操作（capability は要らない） */
    @Transactional(readOnly = true)
    public CurrentActor requireAdmin(HttpServletRequest request) {
        CurrentActor actor = resolve(request).orElseThrow(() ->
                new ForbiddenOperationException("この操作には有効な操作員の認証が必要です"));
        if (!actor.isAdmin()) {
            throw new ForbiddenOperationException("この操作は ADMIN のみ行えます");
        }
        return actor;
    }
}
