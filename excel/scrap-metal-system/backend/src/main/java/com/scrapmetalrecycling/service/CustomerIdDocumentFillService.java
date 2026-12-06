package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.service.CustomerIdDocumentService.IdDocumentException;
import com.scrapmetalrecycling.service.CustomerIdDocumentService.IdSet;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

/**
 * E「証件補全老档」（大王 2026-10-10）: 証件の読み取り値を、老档の<b>空欄は直接</b>、<b>食い違う欄は左右に並べて勾選のうえ</b>
 * 操作員が主档（{@code customers}）へ転記する。
 *
 * <h2>V96「証件値は customers へ入れない」との関係（A 審 2026-10-10）</h2>
 * <p>禁じられているのは<b>機械が黙って</b>入れること。ここは裁定 14-2「証件の内容を申告として転記」と同じく
 * <b>操作員が押し・客が口頭で同意し・来源を操作員転記と残す</b>ときだけ。だから: ①読み取りの途中や一括では呼ばれない
 * ②{@code customerConsent=true} が無ければ 400 ③書く栏は氏名・住所・生年月日・証件番号だけ（電話・車牌・登録番号・種別・
 * 職業・id_* には触れない）④マイナンバーカードは<b>番号を写さない</b>（本人確認書「個人番号は記録しない」）
 * ⑤個人客だけ（法人の証件は担当者のもの）⑥乐观ロック・旧名の保存・1 項目ずつ旧→新の留痕は
 * {@link CustomerService#applyIdDocumentFill}。</p>
 *
 * <p>値は<b>証件セットから後端が読む</b>（呼び出し側は「採るか」だけ）。ただし大王の「勾選してから直す」のため、
 * 採る欄に限り操作員の<b>直した値</b>（override）を受ける —— その場合は審計に「編集あり」を残し、長さ・形式を検証する。</p>
 */
@Service
@RequiredArgsConstructor
public class CustomerIdDocumentFillService {
    public static final String MY_NUMBER_CARD = "マイナンバーカード";

    private final CustomerIdDocumentService idDocuments;
    private final CustomerService customers;
    private final CounterIdAutoTranscribeService postal;
    private final CustomerIdDocumentAuditService audit;

    public enum State { BLANK_FILL, DIFF, SAME, NO_DOCUMENT_VALUE, BLOCKED_MY_NUMBER }

    public record FieldView(String field, String current, String fromDocument, State state) {}

    public record TextTake(boolean take, String value) {}
    public record DateTake(boolean take, LocalDate value) {}

    public record FillRequest(String expectedName, String expectedAddress, LocalDate expectedBirthDate, String expectedDocNo,
                              TextTake name, TextTake address, DateTake birthDate, TextTake docNo, boolean customerConsent) {}

    @Transactional(readOnly = true)
    public List<FieldView> preview(long customerId) {
        CustomerDTO current = personalCustomer(customerId);
        IdSet doc = idDocuments.readIdSet(customerId, null);
        boolean myNumber = MY_NUMBER_CARD.equals(idDocuments.personalDocType(customerId));
        List<FieldView> out = new ArrayList<>();
        out.add(text("name", current.getName(), doc.name(), false));
        out.add(text("address", current.getAddress(), doc.address(), false));
        out.add(date("birthDate", current.getBirthDate(), doc.birthDate()));
        out.add(text("idDocumentNo", current.getIdDocumentNo(), myNumber ? null : doc.docNo(), myNumber));
        return out;
    }

    @Transactional
    public CustomerDTO fill(long customerId, FillRequest req, CurrentActor actor) {
        if (actor == null || actor.operatorId() == null || !(actor.isAdmin() || "OPERATOR".equals(actor.role())))
            throw new IdDocumentException(HttpStatus.FORBIDDEN, "FORBIDDEN", "操作権限を確認してください");
        if (req == null || !req.customerConsent())
            throw new IdDocumentException(HttpStatus.BAD_REQUEST, "CONSENT_REQUIRED",
                    "お客様の同意を確認してください（同意なしには転記できません）");
        personalCustomer(customerId);
        IdSet doc = idDocuments.readIdSet(customerId, null);
        boolean myNumber = MY_NUMBER_CARD.equals(idDocuments.personalDocType(customerId));

        List<String> applied = new ArrayList<>();
        boolean edited = false;

        String name = null;
        if (req.name() != null && req.name().take()) {
            name = chosen(req.name().value(), doc.name(), 100, "氏名");
            edited |= req.name().value() != null;
            applied.add("氏名");
        }
        String address = null;
        if (req.address() != null && req.address().take()) {
            address = chosen(req.address().value(), doc.address(), 200, "住所");
            edited |= req.address().value() != null;
            applied.add("住所");
        }
        LocalDate birth = null;
        if (req.birthDate() != null && req.birthDate().take()) {
            birth = req.birthDate().value() != null ? req.birthDate().value() : doc.birthDate();
            if (birth == null) throw new IdDocumentException(HttpStatus.BAD_REQUEST, "NOTHING_TO_TRANSCRIBE", "証明書に生年月日の読み取りがありません");
            if (birth.isAfter(LocalDate.now()) || birth.isBefore(LocalDate.of(1900, 1, 1)))
                throw new IdDocumentException(HttpStatus.BAD_REQUEST, "BAD_BIRTH_DATE", "生年月日を確認してください");
            edited |= req.birthDate().value() != null;
            applied.add("生年月日");
        }
        String docNo = null;
        if (req.docNo() != null && req.docNo().take()) {
            if (myNumber) throw new IdDocumentException(HttpStatus.BAD_REQUEST, "MY_NUMBER_FORBIDDEN",
                    "マイナンバーカードは番号を記録しません（個人番号は転記できません）");
            docNo = chosen(req.docNo().value(), doc.docNo(), 40, "証明書番号");
            if (!docNo.matches("[0-9A-Za-z\\-]+")) throw new IdDocumentException(HttpStatus.BAD_REQUEST, "BAD_DOC_NO", "証明書番号を確認してください");
            edited |= req.docNo().value() != null;
            applied.add("証明書番号");
        }
        if (applied.isEmpty())
            throw new IdDocumentException(HttpStatus.BAD_REQUEST, "NOTHING_TO_TRANSCRIBE", "転記する項目が選ばれていません");

        boolean setPostal = address != null;
        CustomerDTO result;
        try {
            result = customers.applyIdDocumentFill(customerId, new IdDocumentFill(
                    req.expectedName(), req.expectedAddress(), req.expectedBirthDate(), req.expectedDocNo(),
                    name, address, birth, docNo, setPostal, setPostal ? postal.postalCodeFor(address) : null),
                    actor.name());
        } catch (IllegalStateException e) {
            throw new IdDocumentException(HttpStatus.CONFLICT, "FILL_CONFLICT", e.getMessage());
        }
        // 値そのものは customer_events（旧→新）に残る。ここは「誰が・どの項目を・客の同意のもとで」だけ
        audit.record(customerId, null, null, "TRANSCRIBE", actor,
                "並べて確認のうえ転記（客の同意確認済）: " + String.join("・", applied) + (edited ? "（編集あり）" : ""));
        return result;
    }

    private CustomerDTO personalCustomer(long customerId) {
        CustomerDTO c = customers.getById(customerId);
        if (CustomerCategoryResolver.isCorporate(c.getCustomerKind(), c.getName(), c.getInvoiceRegistration()))
            throw new IdDocumentException(HttpStatus.CONFLICT, "CORPORATE_NOT_ALLOWED", "法人のお客様には使えません（証明書は担当者のものです）");
        return c;
    }

    private static String chosen(String override, String fromDoc, int max, String label) {
        String v = override != null ? override.trim() : (fromDoc == null ? null : fromDoc.trim());
        if (v == null || v.isEmpty()) throw new IdDocumentException(HttpStatus.BAD_REQUEST, "NOTHING_TO_TRANSCRIBE", label + "が空です");
        if (v.length() > max) throw new IdDocumentException(HttpStatus.BAD_REQUEST, "TOO_LONG", label + "が長すぎます");
        return v;
    }

    private static FieldView text(String field, String current, String fromDoc, boolean blocked) {
        String cur = blankToNull(current), doc = blankToNull(fromDoc);
        State st = blocked ? State.BLOCKED_MY_NUMBER : doc == null ? State.NO_DOCUMENT_VALUE
                : cur == null ? State.BLANK_FILL : Objects.equals(cur.replaceAll("[\\s\\u3000]", ""), doc.replaceAll("[\\s\\u3000]", "")) ? State.SAME : State.DIFF;
        return new FieldView(field, cur, doc, st);
    }

    private static FieldView date(String field, LocalDate current, LocalDate fromDoc) {
        State st = fromDoc == null ? State.NO_DOCUMENT_VALUE : current == null ? State.BLANK_FILL : current.equals(fromDoc) ? State.SAME : State.DIFF;
        return new FieldView(field, current == null ? null : current.toString(), fromDoc == null ? null : fromDoc.toString(), st);
    }

    private static String blankToNull(String s) { return s == null || s.isBlank() ? null : s.trim(); }
}
