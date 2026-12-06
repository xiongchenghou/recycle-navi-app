package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.CustomerContactDTO;
import com.scrapmetalrecycling.dto.CustomerContactInfoUpdateRequest;
import com.scrapmetalrecycling.dto.CustomerContactUpsertRequest;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import com.scrapmetalrecycling.util.SlipTestScope;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/**
 * 開単の客区（大王 2026-10-27 問答卡「照草稿做」・D 草稿 FQuHo5zih33sREg6eHfPhN）。
 *
 * <h2>① 「✎ 修正」: 開単でその場で客の資料を直す</h2>
 * <p>証件の読み違い（10-27 車号 2618「|姓名 平成…日生」が伝票に刷られた）を、顧客管理へ行かずに直す。
 * 操作員が<b>勾選して押した</b>欄（氏名・住所・電話）だけを主档へ書き、旧値は 1 欄ずつ {@code customer_events} へ
 * （来源 {@link CustomerService#SOURCE_SLIP_CORRECTION}）。証件の写し（{@code customer_id_documents}）の原文には触れない（裁定 10）。
 * 受付が走っている個人客は {@link CounterContactCorrectionService} の訂正層にも載せる —— iPad・本単表示・台帳の読み元が揃う（裁定 13）。
 * 法人は会社名・本店所在地・会社電話（司机本人の資料は iPad 側）。</p>
 * <p>署名の後でも直せる（10-15「PC は提示だけ・錠をかけない」。画面は再署名になる旨を黄色で言う）。
 * <b>印刷済みの伝票からは断る</b>（409 {@code SLIP_PRINTED}）—— 刷った紙と主档が別の名前になるのを防ぐ。
 * 作廃の伝票・伝票や受付のお客様が直す客と違うときも 409（A 査読 #1177 の後追い）。権限・印刷の門は後端で持つ。</p>
 *
 * <h2>③ 会社名義の車</h2>
 * <p>車号＋車牌詳細（地名・分類番号・かな）が<b>全部</b>一致する車が、ただ 1 社の法人の主档または伝票に在れば、その会社を返す。
 * 2 社以上・個人だけ・詳細が欠けるときは返さない（推測しない・裁定 12「車号から会社を猜選しない」）。
 * 返すのは提示のための会社名だけで、伝票の名義は操作員が押したときにしか変わらない（裁定 96 ④）。</p>
 */
@Service
@RequiredArgsConstructor
public class SlipCustomerCorrectionService {
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    private final JdbcTemplate jdbc;
    private final CustomerService customers;
    private final CustomerIdDocumentService idDocuments;
    private final CounterContactCorrectionService counterCorrection;
    private final CustomerContactService contacts;
    private final SlipMapper slipMapper;

    /** 修正面板の初期表示。doc* は証件の読み取り原文（只読・無ければ null）。電話は証件に載らない */
    public record Preview(Long customerId, boolean corporate, boolean hasDocument, String docName, String docAddress,
                          String name, String address, String phone) {}

    /** expected* は面板を開いた時点の主档。null の新値は触らない（勾選していない欄） */
    public record Request(Long slipId, UUID counterSessionId, String expectedName, String expectedAddress, String expectedPhone,
                          String name, String address, String phone) {}

    public record Result(CustomerDTO customer, List<String> changed, String oldName, LocalDateTime at) {}

    public record PlateOwner(Long customerId, String name) {}

    public record DriverRequest(Long companyId, String driverName) {}

    @Transactional(readOnly = true)
    public Preview preview(long customerId, CurrentActor actor) {
        requireOperator(actor);
        CustomerDTO c = customers.getById(customerId);
        boolean corporate = CustomerCategoryResolver.isCorporate(c.getCustomerKind(), c.getName(), c.getInvoiceRegistration());
        // 法人の写しは担当者のもの（V109）。会社名の欄に司机の証件を並べない
        boolean hasDocument = !corporate && Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM customer_id_documents WHERE customer_id = ? AND contact_id IS NULL)", Boolean.class, customerId));
        CustomerIdDocumentService.IdSet doc = hasDocument ? idDocuments.readIdSet(customerId, null) : null;
        return new Preview(customerId, corporate, hasDocument, doc == null ? null : doc.name(), doc == null ? null : doc.address(),
                c.getName(), c.getAddress(), c.getPhone());
    }

    @Transactional
    public Result apply(long customerId, Request req, CurrentActor actor) {
        requireOperator(actor);
        if (req == null) throw new IllegalArgumentException("更新内容がありません");
        if (req.name() == null && req.address() == null && req.phone() == null)
            throw new IllegalArgumentException("直す欄が選ばれていません");
        refuseUnlessSlipBelongs(req.slipId(), customerId);
        CustomerDTO before = customers.getById(customerId);
        boolean corporate = CustomerCategoryResolver.isCorporate(before.getCustomerKind(), before.getName(), before.getInvoiceRegistration());
        CustomerDTO after;
        if (req.counterSessionId() != null && !corporate) {
            refuseUnlessSessionBelongs(req.counterSessionId(), customerId);
            after = counterCorrection.apply(req.counterSessionId(), new CounterContactCorrectionService.Request(
                    req.expectedName(), req.expectedAddress(), req.expectedPhone(), req.name(), req.address(), req.phone()),
                    actor, CustomerService.SOURCE_SLIP_CORRECTION).customer();
        } else {
            var update = new CustomerContactInfoUpdateRequest();
            update.setExpectedName(req.expectedName());
            update.setExpectedAddress(req.expectedAddress());
            update.setExpectedPhone(req.expectedPhone());
            update.setName(req.name());
            update.setAddress(req.address());
            update.setPhone(req.phone());
            update.setCounterSessionId(req.counterSessionId());
            after = customers.updateContactInfo(customerId, update, actor.name(), true, CustomerService.SOURCE_SLIP_CORRECTION);
        }
        List<String> changed = new ArrayList<>();
        if (!Objects.equals(nz(before.getName()), nz(after.getName()))) changed.add("name");
        if (!Objects.equals(nz(before.getAddress()), nz(after.getAddress()))) changed.add("address");
        if (!Objects.equals(nz(before.getPhone()), nz(after.getPhone()))) changed.add("phone");
        return new Result(after, changed, before.getName(), LocalDateTime.now(JST));
    }

    /** 車号＋車牌詳細が全部一致する車の名義が、ただ 1 社の法人なら返す。無ければ null（推測しない） */
    @Transactional(readOnly = true)
    public PlateOwner plateOwner(String plateNo, String region, String plateClass, String kana, CurrentActor actor) {
        requireOperator(actor);
        String bare = plateNo == null ? "" : plateNo.trim().replaceFirst("^0+", "");
        if (bare.isEmpty() || !bare.matches("[0-9]{1,4}") || isBlank(region) || isBlank(plateClass) || isBlank(kana)) return null;
        List<String> forms = new ArrayList<>();
        for (String f = bare; f.length() <= 4; f = "0" + f) forms.add(f);
        String in = String.join(",", Collections.nCopies(forms.size(), "?"));
        List<Object> args = new ArrayList<>(forms);
        args.add(region.trim()); args.add(plateClass.trim()); args.add(kana.trim());
        args.addAll(forms);
        args.add(region.trim()); args.add(plateClass.trim()); args.add(kana.trim());
        Set<Long> ids = new LinkedHashSet<>(jdbc.queryForList(
                "SELECT c.id FROM customers c WHERE c.plate_no IN (" + in + ") "
                        + "AND TRIM(COALESCE(NULLIF(c.plate_region,''), c.region, '')) = ? AND TRIM(COALESCE(c.plate_class,'')) = ? AND TRIM(COALESCE(c.plate_kana,'')) = ? "
                        + "AND c.merged_into_customer_id IS NULL AND c.dormant_at IS NULL AND COALESCE(c.is_test, FALSE) = FALSE "
                        + "UNION SELECT c.id FROM slips s JOIN customers c ON c.id = s.customer_id WHERE s.plate_no IN (" + in + ") "
                        + "AND TRIM(COALESCE(s.plate_region,'')) = ? AND TRIM(COALESCE(s.plate_class,'')) = ? AND TRIM(COALESCE(s.plate_kana,'')) = ? "
                        + "AND COALESCE(s.status,'SAVED') <> 'VOID' AND " + SlipTestScope.NOT_TEST_S
                        + " AND c.merged_into_customer_id IS NULL AND COALESCE(c.is_test, FALSE) = FALSE",
                Long.class, args.toArray()));
        PlateOwner found = null;
        for (Long id : ids) {
            var rows = jdbc.queryForList("SELECT name, customer_kind, invoice_registration FROM customers WHERE id = ?", id);
            if (rows.isEmpty()) continue;
            var r = rows.getFirst();
            if (!CustomerCategoryResolver.isCorporate((String) r.get("customer_kind"), (String) r.get("name"), (String) r.get("invoice_registration"))) continue;
            if (found != null) return null;   // 2 社以上 → 誰とも言わない
            found = new PlateOwner(id, (String) r.get("name"));
        }
        return found;
    }

    /**
     * 「この会社のドライバーとして」: 個人名をこの会社の担当者（customer_contacts）として挂ける（裁定 96 ③・司机の個人档案は作らない）。
     * 同じ名前の担当者が既に居れば作らずそれを返す。伝票の名義の切替は画面が持つ（主档は書かない）。
     */
    @Transactional
    public CustomerContactDTO attachDriver(DriverRequest req, CurrentActor actor) {
        requireOperator(actor);
        if (req == null || req.companyId() == null) throw new IllegalArgumentException("会社が選ばれていません");
        String name = req.driverName() == null ? "" : req.driverName().trim();
        if (name.isEmpty()) throw new IllegalArgumentException("ドライバーの名前がありません");
        if (name.length() > 100) throw new IllegalArgumentException("名前が長すぎます");
        CustomerDTO company = customers.getById(req.companyId());
        if (!CustomerCategoryResolver.isCorporate(company.getCustomerKind(), company.getName(), company.getInvoiceRegistration()))
            throw new IllegalStateException("法人のお客様ではありません");
        String key = name.replaceAll("[\\s\\u3000]", "");
        for (CustomerContactDTO c : contacts.list(req.companyId())) {
            if (c.name() != null && c.name().replaceAll("[\\s\\u3000]", "").equals(key)) {
                // 「不再来了」で収起した人をまた挂けたら名簿へ戻す（司機管理 V12）
                if (c.manage() != null && c.manage().hiddenAt() != null) return contacts.setHidden(req.companyId(), c.id(), false, actor);
                return c;
            }
        }
        return contacts.create(req.companyId(), new CustomerContactUpsertRequest(name, null, null, null, false), actor);
    }

    /**
     * 印刷済み・作廃の伝票からは直さない。伝票のお客様が直す客と違うときも断る（A 査読 #1177: 別の客の未印刷の伝票番号を
     * 付けて印刷済みの門を回り込ませない）。保存時にまだ客の居ない伝票（customer_id 空）は比べる相手が無いので通す。
     */
    private void refuseUnlessSlipBelongs(Long slipId, long customerId) {
        if (slipId == null) return;
        Slip slip = slipMapper.selectById(slipId);
        if (slip == null) throw new IllegalArgumentException("伝票が見つかりません");
        if ("PRINTED".equals(slip.getStatus()) || "LEDGER_CONFIRMED".equals(slip.getStatus())) throw new SlipPrintedException();
        if ("VOID".equals(slip.getStatus())) throw new SlipVoidException();
        if (slip.getCustomerId() != null && slip.getCustomerId() != customerId) throw new SlipCustomerMismatchException("伝票");
    }

    /**
     * 個人の受付経路は {@link CounterContactCorrectionService} が受付の customer_id へ書く。路径の客と違えば、
     * 画面が見せた客と別の人の主档が書き換わるので断る（A 査読 #1177）。受付に客がまだ居なければ訂正層の案内に任せる。
     */
    private void refuseUnlessSessionBelongs(UUID sessionId, long customerId) {
        var rows = jdbc.queryForList("SELECT customer_id FROM counter_sessions WHERE id = ?", sessionId);
        if (rows.isEmpty()) throw new IllegalArgumentException("受付が見つかりません");
        Long sessionCustomer = rows.getFirst().get("customer_id") instanceof Number n ? n.longValue() : null;
        if (sessionCustomer != null && sessionCustomer != customerId) throw new SlipCustomerMismatchException("受付");
    }

    private static void requireOperator(CurrentActor actor) {
        if (actor == null || actor.operatorId() == null || !(actor.isAdmin() || "OPERATOR".equals(actor.role())))
            throw new ForbiddenOperationException("操作権限を確認してください");
    }

    private static boolean isBlank(String s) { return s == null || s.isBlank(); }

    private static String nz(String s) { return s == null ? "" : s.trim(); }

    /** 印刷済みの伝票の客は直さない（409）。紙と主档を別の名前にしない */
    public static class SlipPrintedException extends IllegalStateException {
        public static final String CODE = "SLIP_PRINTED";
        public SlipPrintedException() { super("印刷済みの伝票は客の資料を直せません（顧客管理から直してください）"); }
    }

    /** 作廃の伝票の客は直さない（409）。作廃した伝票の画面から主档を書き換えさせない */
    public static class SlipVoidException extends IllegalStateException {
        public static final String CODE = "SLIP_VOID";
        public SlipVoidException() { super("作廃の伝票からは客の資料を直せません（顧客管理から直してください）"); }
    }

    /** 伝票・受付のお客様と、直そうとしたお客様が違う（409）。別の客の伝票番号で印刷済みの門を回り込ませない */
    public static class SlipCustomerMismatchException extends IllegalStateException {
        public static final String CODE = "SLIP_CUSTOMER_MISMATCH";
        public SlipCustomerMismatchException(String what) {
            super(what + "のお客様と直そうとしたお客様が違います（伝票を保存し直してから直してください）");
        }
    }
}
