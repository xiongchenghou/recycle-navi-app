package com.scrapmetalrecycling.service;

import java.util.List;
import java.util.Objects;
import java.util.stream.Stream;

/**
 * No phone/occupation/plate-<b>only</b> identity, no master merging, no new customer from an incomplete search.
 *
 * <p>例外はちょうど 1 つ（大王 2026-10-08 Q-20261008-01）: <b>車号の範囲＋証件の姓（語の境界つき）＋生年月日が矛盾しない</b>客が
 * 1 人だけで、他に不確かな候補が無いとき（規則 R・basis={@link #PLATE_SURNAME}）。車号単独ではない。</p>
 *
 * <p>証件の控えを持たない旧い主档の氏名だけの当たり（{@code legacyPossibleIds}）は不確かな候補に数えない（大王 2026-10-22）。</p>
 */
public final class DocumentResolutionPolicy {
    private DocumentResolutionPolicy() {}
    public static final String PLATE_SURNAME = "PLATE_SURNAME";
    public enum Action { EXISTING, NEW_READY, NEEDS_CHOICE, INCOMPLETE }
    public record Decision(Action action, Long customerId, String basis, String reason, List<Long> candidateIds) {}
    /**
     * 裁定 96（大王 2026-11-06 問答卡）: PC が選んだ A と証件の氏名が<b>本当に違う</b>受付で、A のままにせず証件の人へ替えられるか。
     * 証件で 1 人に決まれば既存の B、誰にも当たらなければ新しい B。疑いの候補が残る・候補が切れた・車号＋姓で当たる客が居るときは推測しない。
     *
     * @return 替える先の判定。{@code null} なら従来どおり A のまま（呼ぶ側が SEPARATE_VISITOR にする）
     */
    public static Decision pickedIsSomeoneElse(Decision decision, CounterIdentityService.AutomaticEvidence evidence,
                                               Long pickedCustomerId, List<Long> plateSurnameIds) {
        if (decision.action()!=Action.NEEDS_CHOICE || pickedCustomerId==null || evidence.truncated()) return null;
        if (plateSurnameIds!=null && !plateSurnameIds.isEmpty()) return null;
        if (evidence.possibleIds().stream().anyMatch(id->!evidence.legacyPossibleIds().contains(id))) return null;
        if (evidence.matches().size()>1) return null;
        if (evidence.matches().isEmpty())
            return new Decision(Action.NEW_READY,null,"NEW_DOCUMENT","PCの指定とは別の方として新規登録します",List.of());
        var match=evidence.matches().getFirst();
        if (Objects.equals(match.customerId(),pickedCustomerId)) return null;
        return new Decision(Action.EXISTING,match.customerId(),match.basis(),"証明書の方に替えました",List.of(match.customerId()));
    }
    public static Decision decide(boolean material, boolean complete,
                                  CounterIdentityService.AutomaticEvidence evidence, Long pickedCustomerId) {
        return decide(material,complete,evidence,pickedCustomerId,null);
    }
    public static Decision decide(boolean material, boolean complete,
                                  CounterIdentityService.AutomaticEvidence evidence, Long pickedCustomerId, Long operatorAttachedCustomer) {
        return decide(material,complete,evidence,pickedCustomerId,operatorAttachedCustomer,List.of());
    }
    /**
     * @param plateSurnameIds 「車号の範囲＋姓が語の境界で合う＋生年月日が矛盾しない」客（{@code CounterDocumentChoiceEligibility#plateSurnameAuto}）。
     *                        matches に居る客は含まない。空なら規則 R は働かない
     */
    public static Decision decide(boolean material, boolean complete,
                                  CounterIdentityService.AutomaticEvidence evidence, Long pickedCustomerId, Long operatorAttachedCustomer,
                                  List<Long> plateSurnameIds) {
        return decide(material,complete,evidence,pickedCustomerId,operatorAttachedCustomer,plateSurnameIds,null);
    }
    /**
     * @param pickableIds PC がこの受付で実際に選べる候補（{@code CounterDocumentChoiceEligibility#candidates}）。
     *                    2026-10-22 以降は判断に使わない（旧い主档の氏名だけの当たりが選択頁を作らなくなり、死路の回避が要らなくなった）。
     */
    public static Decision decide(boolean material, boolean complete,
                                  CounterIdentityService.AutomaticEvidence evidence, Long pickedCustomerId, Long operatorAttachedCustomer,
                                  List<Long> plateSurnameIds, List<Long> pickableIds) {
        return decide(material,complete,evidence,pickedCustomerId,operatorAttachedCustomer,plateSurnameIds,pickableIds,List.of());
    }
    /**
     * @param exactFullIds plateSurnameIds のうち、主档の氏名が証件の全名と完全一致する客（{@code CounterDocumentChoiceEligibility#plateSurnameExactFull}）。
     *                     同車号に同姓が複数でも、ちょうど 1 人ならその人に認定する（Q-20261008-11）
     */
    public static Decision decide(boolean material, boolean complete,
                                  CounterIdentityService.AutomaticEvidence evidence, Long pickedCustomerId, Long operatorAttachedCustomer,
                                  List<Long> plateSurnameIds, List<Long> pickableIds, List<Long> exactFullIds) {
        if (!material) return new Decision(Action.INCOMPLETE,null,null,"証明書情報が不足しています",List.of());
        var candidates=Stream.concat(evidence.matches().stream().map(CounterIdentityService.AutomaticMatch::customerId),
                evidence.possibleIds().stream()).distinct().sorted().toList();
        /* 🔴 大王 2026-10-22 問答卡「没扫过证件、没证件图片的人登记时不要再弹出来干扰」: 証件の控えを持たない旧い主档の
           氏名だけの当たり（legacyPossibleIds）は<b>不確かな候補に数えない</b>（選択頁・待認の門・候補の列を出さない）。
           使い道は 2 つだけ残す —— 車号＋姓で 1 人に決まる規則 R（下・plateSurnameIds）と、操作員が選んだ客の放行（candidates）。
           それ以外は新客になり、旧い主档は消さずに残す（重複は客户管理の重复客户工作台で後から合併）。09-29 #22 ① を覆す */
        var uncertain=evidence.possibleIds().stream().filter(id->!evidence.legacyPossibleIds().contains(id)).toList();
        var asked=Stream.concat(evidence.matches().stream().map(CounterIdentityService.AutomaticMatch::customerId),
                uncertain.stream()).distinct().sorted().toList();
        /* 🔴 操作員が PC で選んだお客様は、証件が指す<b>候補のどれか</b>（matches でも possibleIds でも）なら放行する
           （大王 2026-10-07 Q-20261007-18「操作員已选仍被拦签字」）。同じ人の記録が重複している（同名の複数記録）ときも、
           操作員が選んだ方で進める。⚠️ 候補に居ない顧客（明らかな別人）・候補が多すぎて切れた（truncated）ときは従来どおり確認。 */
        if (!evidence.truncated() && operatorAttachedCustomer!=null
                && (pickedCustomerId==null || Objects.equals(pickedCustomerId,operatorAttachedCustomer))
                && candidates.contains(operatorAttachedCustomer))
            return new Decision(Action.EXISTING,operatorAttachedCustomer,"OPERATOR_ATTACHED",
                    candidates.size()>1
                            ? "今回の証明書をPCで指定したお客様へ紐付けました（同じ証明書に複数の顧客記録があります。重複なら顧客統合で一つにできます）"
                            : "今回の証明書をPCで指定したお客様へ紐付けました",candidates);
        /* 🔴 規則 R（Q-20261008-01）: 車号の範囲＋姓（語の境界）で当たる客がちょうど 1 人で、他に不確かな候補（possibleIds）が
           居ないときだけ機械が認定する。証件の matches が有るとき・PC が別の客を指定しているとき・候補が多すぎて切れたときは働かない
           （従来どおり確認）。生年月日が両方在って違う客は plateSurnameIds に入らない（＝認定されない）。 */
        if (!evidence.truncated() && evidence.matches().isEmpty() && plateSurnameIds!=null && plateSurnameIds.size()==1
                && plateSurnameIds.containsAll(uncertain)) {
            Long only=plateSurnameIds.getFirst();
            if (pickedCustomerId==null || Objects.equals(pickedCustomerId,only))
                return new Decision(Action.EXISTING,only,PLATE_SURNAME,"車号と証明書の姓で一意に一致しました",List.of(only));
        }
        /* 🔴 規則 R の拡張（Q-20261008-11）: 車号の範囲に同姓が複数居ても、証件の全名と完全一致するのがちょうど 1 人なら、その人に認定する
           （全名は姓より厳しい＝規則 R の内側）。全名一致が 2 人以上・0 人・証件の matches が有る・不確かな候補が範囲外に居る・
           PC が別の客を指定している・候補が切れたときは従来どおり確認。生年月日が違う客は plateSurnameIds に入らない。 */
        if (!evidence.truncated() && evidence.matches().isEmpty() && plateSurnameIds!=null && plateSurnameIds.size()>1
                && plateSurnameIds.containsAll(uncertain) && exactFullIds!=null && exactFullIds.size()==1
                && plateSurnameIds.contains(exactFullIds.getFirst())) {
            Long only=exactFullIds.getFirst();
            if (pickedCustomerId==null || Objects.equals(pickedCustomerId,only))
                return new Decision(Action.EXISTING,only,PLATE_SURNAME,"車号と証明書の氏名（全名）で一意に一致しました",List.of(only));
        }
        /* 死路を作らない（大王 2026-10-08 Q-20261008-07）は上の uncertain に吸収された: 旧い主档の氏名だけの当たりは
           もう選択頁を作らないので、「選べと言うのに選べる物が無い」頁は生まれない。pickableIds は互換のため受け取るだけ */
        if (evidence.truncated() || asked.size()>1 || !uncertain.isEmpty())
            return new Decision(Action.NEEDS_CHOICE,null,null,"候補または不足した控えがあるため自動では決めません",asked);
        if (evidence.matches().size()==1) {
            var match=evidence.matches().getFirst();
            if (pickedCustomerId!=null && !Objects.equals(pickedCustomerId,match.customerId()))
                return new Decision(Action.NEEDS_CHOICE,null,null,"PCの指定と証明書が一致しません",asked);
            return new Decision(Action.EXISTING,match.customerId(),match.basis(),"証明書で一意に一致しました",candidates);
        }
        if (pickedCustomerId!=null)
            return new Decision(Action.NEEDS_CHOICE,null,null,"PCの指定を証明書で確かめられません",List.of(pickedCustomerId));
        if (!complete) return new Decision(Action.INCOMPLETE,null,null,"新規登録に必要な今回の確認が不足しています",List.of());
        return new Decision(Action.NEW_READY,null,"NEW_DOCUMENT","証明書と今回の申告から新規登録します",List.of());
    }
}
