package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.ExpenseAccountDTO.AccountDTO;
import com.scrapmetalrecycling.dto.ExpenseAccountDTO.AliasDTO;
import com.scrapmetalrecycling.dto.ExpenseAccountDTO.ClassifyResult;
import com.scrapmetalrecycling.dto.ExpenseAccountDTO.OptionDTO;
import com.scrapmetalrecycling.dto.ExpenseAccountDTO.QuickCreateResult;
import com.scrapmetalrecycling.dto.ExpenseAccountDTO.UnclassifiedExpenseDTO;
import com.scrapmetalrecycling.entity.CashExpense;
import com.scrapmetalrecycling.entity.ExpenseAccount;
import com.scrapmetalrecycling.entity.ExpenseAccountAlias;
import com.scrapmetalrecycling.mapper.CashExpenseMapper;
import com.scrapmetalrecycling.mapper.ExpenseAccountAliasMapper;
import com.scrapmetalrecycling.mapper.ExpenseAccountMapper;
import com.scrapmetalrecycling.util.ExpenseAccountNormalizer;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import java.util.regex.Pattern;
import java.util.regex.Matcher;
import java.util.Objects;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.YearMonth;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * 経費受控科目の管理と分類（F4 Part2）。
 *
 * <h3>不変条件</h3>
 * <ul>
 *   <li>分類は<strong>内部管理のみ</strong>。{@code cash_expenses.description} と
 *       {@code category_name}（原文）には一切触れない。税理士提出CSVの摘要は
 *       従来どおり原文をそのままバイト単位で出力し続ける。</li>
 *   <li>照合は<strong>完全一致のみ</strong>。あいまい照合は実装しない —
 *       ドキュメントが定義しておらず、誤分類の代償を払うのは税理士だから。
 *       一致しなければ未分類のまま残し、人間の判断に回す。</li>
 *   <li>税区分に相当する属性は持たない（全ドキュメントで未定義）。</li>
 * </ul>
 */
@Service
@Slf4j
@Transactional
@RequiredArgsConstructor
public class ExpenseAccountService {

    /** 別名の完全一致による自動分類の記録主体 */
    static final String CLASSIFIED_BY_AUTO = "AUTO";

    /** 未一致サンプルの返却上限（別名を足す手がかりとして十分な数） */
    private static final int UNMATCHED_SAMPLE_LIMIT = 20;

    private final ExpenseAccountMapper accountMapper;
    private final ExpenseAccountAliasMapper aliasMapper;
    private final CashExpenseMapper expenseMapper;

    // ================================================================
    // 科目
    // ================================================================

    /**
     * 科目一覧（無効科目も含む。UIで区別表示するため）。
     *
     * <p><strong>フラット配列で返す。</strong>大分類ごとのグルーピングは
     * フロントの {@code groupAccountsByMajorCategory} が担当する契約なので、
     * サーバー側で入れ子にすると画面が丸ごと壊れる。</p>
     *
     * <p>並び順は「大分類の順 → 科目の sort_order → code」。大分類の順は
     * その大分類に属する科目の最小 sort_order で決める — シード
     * （V01=110…Z09=1090）がこの並びで10大分類の正典順を表現しているため、
     * 別立ての順序表を持たなくても正典順が再現でき、後から足された大分類も
     * その sort_order の位置に自然に収まる。</p>
     */
    @Transactional(readOnly = true)
    public List<AccountDTO> listAll() {
        Map<Long, Integer> aliasCounts = aliasMapper.findAllOrdered().stream()
                .collect(Collectors.groupingBy(ExpenseAccountAlias::getAccountId,
                        Collectors.summingInt(a -> 1)));

        List<ExpenseAccount> accounts = accountMapper.findAllOrdered();

        // 大分類 → その大分類に属する科目の最小 sort_order（＝大分類の並び順キー）
        Map<String, Integer> majorRank = new LinkedHashMap<>();
        for (ExpenseAccount a : accounts) {
            majorRank.merge(majorKey(a), sortKey(a), Math::min);
        }

        return accounts.stream()
                .sorted(Comparator
                        .comparingInt((ExpenseAccount a) -> majorRank.getOrDefault(majorKey(a), Integer.MAX_VALUE))
                        .thenComparing(ExpenseAccountService::majorKey)
                        .thenComparingInt(ExpenseAccountService::sortKey)
                        .thenComparing(a -> a.getCode() != null ? a.getCode() : ""))
                .map(a -> toDTO(a, aliasCounts.getOrDefault(a.getId(), 0)))
                .collect(Collectors.toList());
    }

    /**
     * 記録フォームの選択肢（有効な科目だけ・正典順）。
     *
     * <p>{@link #listAll()} と違い、別名の件数も無効科目も内部フラグも返さない。
     * 経費を記録するのは OPERATOR も同じなのでこの一覧だけは全ロールに見せるが、
     * 管理用の {@code GET /expense-accounts} に掛かっている ADMIN 制限
     * （前端では隠れているのに API は素通しだった穴を塞いだもの）は緩めない。</p>
     */
    @Transactional(readOnly = true)
    public List<OptionDTO> listOptions() {
        List<ExpenseAccount> accounts = accountMapper.findAllOrdered().stream()
                .filter(a -> !Boolean.FALSE.equals(a.getIsActive()))
                .collect(Collectors.toList());

        Map<String, Integer> majorRank = new LinkedHashMap<>();
        for (ExpenseAccount a : accounts) {
            majorRank.merge(majorKey(a), sortKey(a), Math::min);
        }

        return accounts.stream()
                .sorted(Comparator
                        .comparingInt((ExpenseAccount a) -> majorRank.getOrDefault(majorKey(a), Integer.MAX_VALUE))
                        .thenComparing(ExpenseAccountService::majorKey)
                        .thenComparingInt(ExpenseAccountService::sortKey)
                        .thenComparing(a -> a.getCode() != null ? a.getCode() : ""))
                .map(a -> OptionDTO.builder()
                        .id(a.getId())
                        .code(a.getCode())
                        .name(a.getName())
                        .majorCategory(a.getMajorCategory())
                        .build())
                .collect(Collectors.toList());
    }

    private static String majorKey(ExpenseAccount a) {
        return a.getMajorCategory() != null ? a.getMajorCategory() : "";
    }

    private static int sortKey(ExpenseAccount a) {
        return a.getSortOrder() != null ? a.getSortOrder() : 0;
    }

    public AccountDTO create(AccountDTO dto) {
        requireText(dto.getCode(), "科目コードは必須です");
        requireText(dto.getName(), "科目名は必須です");
        requireText(dto.getMajorCategory(), "大分類は必須です");

        requireCodeAvailable(dto.getCode().trim(), null);

        ExpenseAccount account = ExpenseAccount.builder()
                .code(dto.getCode().trim())
                .majorCategory(dto.getMajorCategory().trim())
                .name(dto.getName().trim())
                .sortOrder(dto.getSortOrder() != null ? dto.getSortOrder() : 0)
                .isActive(dto.getIsActive() == null || dto.getIsActive())
                // fallback 科目はシードでのみ作る（運用中に受け皿が増えると分類が形骸化する）
                .isFallback(false)
                .createdAt(LocalDateTime.now())
                .updatedAt(LocalDateTime.now())
                .build();
        accountMapper.insert(account);
        log.info("経費科目を追加: code={} name={}", account.getCode(), account.getName());
        return toDTO(account, 0);
    }

    /** 現金そのものの科目の大分類。保守的な禁選（人類の裁定は無い・総司令が 2026-10-05 に「保持」と決定・後から放開するのはこの判断 1 か所と前端の 1 行）。経費の科目をここに足すと「補充・調整」と税理士 CSV の分類が濁るおそれがある */
    static final String CASH_MOVEMENT_GROUP = "現金補充・調整";

    /** その場作成を一度に 1 本だけ通すための排他ロックの鍵（コード採番と同名検査の競合を止める） */
    private static final long QUICK_CREATE_LOCK_KEY = 7_340_211L;

    private static final int NAME_MAX = 50;

    private static final Pattern CODE_SHAPE = Pattern.compile("^([A-Za-z]+)(\\d+)$");

    /**
     * 🔴 小口現金の入力条から、その場で科目を足す（V6・大王 2026-10-05 問答卡「操作員が直接新規作成・既存の大分類の下」）。
     *
     * <p>決まっていること:</p>
     * <ul>
     *   <li>大分類は<b>既存の中から</b>選ぶ。名前だけ打つ。コードは<b>自動</b>（同じ大分類の接頭辞＋次の番号）</li>
     *   <li>税務の扱いは大分類を引き継ぐ —— この表に税区分の列は無く、税理士 CSV は科目名と大分類で写る。別の写し先は持たない</li>
     *   <li>🔴 <b>同名は作らず既存を使う</b>。照合は別名表と同じ正規化（{@link ExpenseAccountNormalizer}・末尾の代/料も同一視）で、
     *       科目名と別名表の<b>両方</b>を見る。無効化された科目と同名なら、黙って別に作らず理由つきで止める</li>
     *   <li>管理者の承認は要らない（事後の整理・統合は管理者）。2026-08 の「記帳の場で科目を足さない」はこの裁定で置き換わった</li>
     * </ul>
     *
     * @return {@code created=false} なら既存の科目を返した（新しくは作っていない）
     */
    public QuickCreateResult quickCreate(String rawName, String majorCategory, String actorName) {
        String name = rawName == null ? "" : rawName.trim();
        if (name.isEmpty()) throw new IllegalArgumentException("科目名は必須です");
        if (name.length() > NAME_MAX) throw new IllegalArgumentException("科目名は " + NAME_MAX + " 文字までです");
        String key = ExpenseAccountNormalizer.normalize(name);
        if (key == null || key.isEmpty()) throw new IllegalArgumentException("科目名として使えない文字だけです: " + name);

        accountMapper.lockQuickCreate(QUICK_CREATE_LOCK_KEY);
        List<ExpenseAccount> all = accountMapper.findAllOrdered();

        // ① 同名（表記ゆれ込み）の既存科目を探す。見つかれば作らない
        for (ExpenseAccount a : all) {
            if (key.equals(ExpenseAccountNormalizer.normalize(a.getName()))) {
                return reuse(a, name, actorName);
            }
        }
        ExpenseAccountAlias hit = aliasMapper.findByNormalized(key);
        if (hit != null) {
            ExpenseAccount owner = accountMapper.selectById(hit.getAccountId());
            if (owner != null) return reuse(owner, name, actorName);
        }

        // ② 大分類は既存から。現金そのものの科目の大分類は選べない
        String major = majorCategory == null ? "" : majorCategory.trim();
        if (major.isEmpty()) throw new IllegalArgumentException("大分類を選んでください");
        if (CASH_MOVEMENT_GROUP.equals(major)) {
            throw new IllegalArgumentException("「" + CASH_MOVEMENT_GROUP + "」には経費の科目を足せません");
        }
        List<ExpenseAccount> inCategory = all.stream().filter(a -> major.equals(a.getMajorCategory())).toList();
        if (inCategory.isEmpty()) throw new IllegalArgumentException("存在しない大分類です: " + major);

        // ③ コード採番: 同じ大分類で一番多い接頭辞 ＋ その接頭辞の全科目の最大番号 ＋ 1
        String prefix = inCategory.stream().map(a -> codeParts(a.getCode())).filter(Objects::nonNull)
                .collect(Collectors.groupingBy(p -> p[0], Collectors.counting()))
                .entrySet().stream().max(Map.Entry.comparingByValue()).map(Map.Entry::getKey).orElse("X");
        int max = all.stream().map(a -> codeParts(a.getCode())).filter(p -> p != null && prefix.equals(p[0]))
                .mapToInt(p -> Integer.parseInt(p[1])).max().orElse(0);
        String code;
        do {
            code = String.format("%s%02d", prefix, ++max);
        } while (accountMapper.findByCode(code) != null);

        int sort = inCategory.stream().map(ExpenseAccountService::sortKey).max(Integer::compare).orElse(0) + 1;
        ExpenseAccount account = ExpenseAccount.builder()
                .code(code).majorCategory(major).name(name).sortOrder(sort)
                .isActive(true).isFallback(false)
                .createdAt(LocalDateTime.now()).updatedAt(LocalDateTime.now())
                .build();
        accountMapper.insert(account);
        // 次から同じ文字の経費が自動でこの科目へ入るよう、名前そのものを別名にも置く
        aliasMapper.insert(ExpenseAccountAlias.builder()
                .alias(name).normalizedAlias(key).accountId(account.getId())
                .source("QUICK").createdAt(LocalDateTime.now()).build());
        log.info("経費科目をその場で追加: code={} name={} 大分類={} 追加者={}", code, name, major, actorName);
        return QuickCreateResult.builder().account(toOption(account)).created(true).build();
    }

    private QuickCreateResult reuse(ExpenseAccount existing, String typed, String actorName) {
        if (Boolean.FALSE.equals(existing.getIsActive())) {
            throw new IllegalStateException("同じ名前の科目「" + existing.getName()
                    + "」は無効にされています。管理者に有効へ戻してもらってください");
        }
        log.info("科目のその場作成は既存を使用: typed={} existing={} 操作者={}", typed, existing.getCode(), actorName);
        return QuickCreateResult.builder().account(toOption(existing)).created(false).build();
    }

    private static OptionDTO toOption(ExpenseAccount a) {
        return OptionDTO.builder().id(a.getId()).code(a.getCode()).name(a.getName())
                .majorCategory(a.getMajorCategory()).build();
    }

    /** "V07" → ["V","07"]。形が合わないコードは null（採番の材料にしない） */
    private static String[] codeParts(String code) {
        if (code == null) return null;
        Matcher m = CODE_SHAPE.matcher(code.trim());
        return m.matches() ? new String[]{m.group(1), m.group(2)} : null;
    }

    /**
     * 科目の更新。
     *
     * <p>有効/無効の切替もこの経路で行う（専用エンドポイントは持たない）。
     * {@code isActive} が省略された場合は<strong>現在値を維持</strong>する —
     * 部分更新で無効科目が黙って有効に戻るのを防ぐ。</p>
     *
     * <p>コードも更新できる（UIの「コード」欄は編集可能で、そのまま送られてくる）。
     * 一意性は作成時と同じ規則で検査し、衝突は 409 で返す。</p>
     */
    public AccountDTO update(Long id, AccountDTO dto) {
        ExpenseAccount account = accountMapper.selectById(id);
        if (account == null) throw new ResourceNotFoundException("経費科目が見つかりません: " + id);

        if (dto.getCode() != null && !dto.getCode().isBlank()) {
            String newCode = dto.getCode().trim();
            if (!newCode.equals(account.getCode())) {
                requireCodeAvailable(newCode, id);
                account.setCode(newCode);
            }
        }
        if (dto.getName() != null && !dto.getName().isBlank()) {
            account.setName(dto.getName().trim());
        }
        if (dto.getMajorCategory() != null && !dto.getMajorCategory().isBlank()) {
            account.setMajorCategory(dto.getMajorCategory().trim());
        }
        if (dto.getSortOrder() != null) {
            account.setSortOrder(dto.getSortOrder());
        }
        if (dto.getIsActive() != null) {
            // fallback 科目は無効化できない（分類しきれない経費の行き先が消える）
            if (!dto.getIsActive() && Boolean.TRUE.equals(account.getIsFallback())) {
                throw new IllegalArgumentException(
                        "判断保留の受け皿科目は無効化できません: " + account.getName());
            }
            account.setIsActive(dto.getIsActive());
        }
        account.setUpdatedAt(LocalDateTime.now());
        accountMapper.updateById(account);

        return toDTO(account, aliasMapper.findByAccountId(id).size());
    }

    /**
     * 科目の削除。参照されている場合は物理削除せず無効化に留める
     * （記録済みの分類が宙に浮くのを避ける）。
     */
    public void delete(Long id) {
        ExpenseAccount account = accountMapper.selectById(id);
        if (account == null) throw new ResourceNotFoundException("経費科目が見つかりません: " + id);

        if (Boolean.TRUE.equals(account.getIsFallback())) {
            throw new IllegalArgumentException(
                    "判断保留の受け皿科目は削除できません: " + account.getName());
        }

        int referencing = accountMapper.countExpensesUsingAccount(id);
        if (referencing > 0) {
            account.setIsActive(false);
            account.setUpdatedAt(LocalDateTime.now());
            accountMapper.updateById(account);
            log.info("経費科目を無効化（{}件の経費が参照中）: code={}", referencing, account.getCode());
            return;
        }

        aliasMapper.deleteByAccountId(id);
        accountMapper.deleteById(id);
        log.info("経費科目を削除: code={}", account.getCode());
    }

    // ================================================================
    // 別名
    // ================================================================

    @Transactional(readOnly = true)
    public List<AliasDTO> listAliases() {
        Map<Long, ExpenseAccount> accounts = accountMapper.findAllOrdered().stream()
                .collect(Collectors.toMap(ExpenseAccount::getId, Function.identity(), (a, b) -> a));
        return aliasMapper.findAllOrdered().stream()
                .map(a -> toDTO(a, accounts.get(a.getAccountId())))
                .collect(Collectors.toList());
    }

    public AliasDTO addAlias(String alias, Long accountId) {
        requireText(alias, "旧表記は必須です");
        if (accountId == null) throw new IllegalArgumentException("科目IDは必須です");

        ExpenseAccount account = accountMapper.selectById(accountId);
        if (account == null) throw new ResourceNotFoundException("経費科目が見つかりません: " + accountId);

        String normalized = ExpenseAccountNormalizer.normalize(alias);
        if (normalized == null || normalized.isEmpty()) {
            throw new IllegalArgumentException("正規化すると空になる旧表記は登録できません: " + alias);
        }

        ExpenseAccountAlias existing = aliasMapper.findByNormalized(normalized);
        if (existing != null) {
            // 同じキーが2つの科目を指すと分類先が非決定になる。既存側を明示して拒否する
            throw new IllegalArgumentException(
                    "同じ照合キーの旧表記が既に登録されています: " + existing.getAlias()
                            + "（キー: " + normalized + "）");
        }

        ExpenseAccountAlias entity = ExpenseAccountAlias.builder()
                .alias(alias.trim())
                .normalizedAlias(normalized)
                .accountId(accountId)
                .source("MANUAL")
                .createdAt(LocalDateTime.now())
                .build();
        aliasMapper.insert(entity);
        log.info("経費別名を追加: alias={} key={} account={}", entity.getAlias(), normalized, account.getCode());
        return toDTO(entity, account);
    }

    public void deleteAlias(Long id) {
        ExpenseAccountAlias alias = aliasMapper.selectById(id);
        if (alias == null) throw new ResourceNotFoundException("旧表記が見つかりません: " + id);
        aliasMapper.deleteById(id);
        log.info("経費別名を削除: alias={} key={}", alias.getAlias(), alias.getNormalizedAlias());
    }

    // ================================================================
    // 分類
    // ================================================================

    /**
     * 未分類の経費に対して別名の完全一致で科目を付ける。
     *
     * <p>冪等: すでに科目が付いている経費（account_id IS NOT NULL）は対象外なので、
     * 何度実行しても結果は変わらない。一致しなかったものは未分類のまま残り、
     * プリフライト検査10 と分類ウィザードで人間の判断に回る。</p>
     *
     * @param yearMonth 'YYYY-MM'。null なら未分類の経費すべてが対象
     */
    public ClassifyResult classify(String yearMonth) {
        List<CashExpense> targets = loadUnclassified(yearMonth);
        Map<String, Long> aliasIndex = buildAliasIndex();

        int classified = 0;
        LinkedHashSet<String> unmatchedSamples = new LinkedHashSet<>();
        int unmatched = 0;

        for (CashExpense expense : targets) {
            Long accountId = aliasIndex.get(ExpenseAccountNormalizer.normalize(originalTextOf(expense)));
            if (accountId == null) {
                unmatched++;
                String text = originalTextOf(expense);
                if (text != null && !text.isBlank() && unmatchedSamples.size() < UNMATCHED_SAMPLE_LIMIT) {
                    unmatchedSamples.add(text);
                }
                continue;
            }
            // 原文（description / categoryName）は触らない。account_id だけを立てる
            expense.setAccountId(accountId);
            expense.setClassifiedAt(LocalDateTime.now());
            expense.setClassifiedBy(CLASSIFIED_BY_AUTO);
            expenseMapper.updateById(expense);
            classified++;
        }

        log.info("経費の自動分類完了: yearMonth={} classified={} unmatched={}",
                yearMonth, classified, unmatched);
        return ClassifyResult.builder()
                .classified(classified)
                .unmatched(unmatched)
                .unmatchedSamples(new ArrayList<>(unmatchedSamples))
                .build();
    }

    /** 人間の判断が要る経費の一覧（提案は完全一致で引けた場合のみ） */
    @Transactional(readOnly = true)
    public List<UnclassifiedExpenseDTO> listUnclassified(String yearMonth) {
        Map<String, Long> aliasIndex = buildAliasIndex();
        Map<Long, ExpenseAccount> accounts = accountMapper.findAllOrdered().stream()
                .collect(Collectors.toMap(ExpenseAccount::getId, Function.identity(), (a, b) -> a));

        return loadUnclassified(yearMonth).stream().map(expense -> {
            String text = originalTextOf(expense);
            Long suggested = aliasIndex.get(ExpenseAccountNormalizer.normalize(text));
            ExpenseAccount account = suggested != null ? accounts.get(suggested) : null;
            return UnclassifiedExpenseDTO.builder()
                    .expenseId(expense.getId())
                    .date(expense.getExpenseDate())
                    .originalText(text)
                    .amount(expense.getAmount())
                    .suggestedAccountId(suggested)
                    .suggestedAccountName(account != null ? account.getName() : null)
                    .build();
        }).collect(Collectors.toList());
    }

    /** 手動分類。誰がいつ決めたかを記録する（自動分類と区別が付くように） */
    public CashExpense assignAccount(Long expenseId, Long accountId, String operatorName) {
        CashExpense expense = expenseMapper.selectById(expenseId);
        if (expense == null) throw new ResourceNotFoundException("経費が見つかりません: " + expenseId);
        if (accountId == null) throw new IllegalArgumentException("科目IDは必須です");

        ExpenseAccount account = accountMapper.selectById(accountId);
        if (account == null) throw new ResourceNotFoundException("経費科目が見つかりません: " + accountId);
        if (!Boolean.TRUE.equals(account.getIsActive())) {
            throw new IllegalArgumentException("無効な科目には分類できません: " + account.getName());
        }

        // 原文（description / categoryName）は触らない
        expense.setAccountId(accountId);
        expense.setClassifiedAt(LocalDateTime.now());
        expense.setClassifiedBy(operatorName != null && !operatorName.isBlank() ? operatorName : "UNKNOWN");
        expenseMapper.updateById(expense);
        log.info("経費を手動分類: expenseId={} account={} operator={}",
                expenseId, account.getCode(), expense.getClassifiedBy());
        return expense;
    }

    // ================================================================
    // Helpers
    // ================================================================

    /**
     * 1件ぶんの科目解決（記録時の自動分類用）。別名索引に一致すれば科目IDを返す。
     *
     * <p>かつて自動分類は月次の一括処理（classify）だけで、記録した経費は
     * 管理側が分類するまで画面に「未分類」と出続けた。操作員は記録時に
     * カテゴリを選んでいるのに、である。記録の入口でこれを呼び、
     * 選んだカテゴリがそのまま科目に落ちるようにする。</p>
     */
    @Transactional(readOnly = true)
    public Long resolveAccountIdFor(String text) {
        String normalized = ExpenseAccountNormalizer.normalize(text);
        if (normalized == null || normalized.isEmpty()) return null;
        return buildAliasIndex().get(normalized);
    }

    /**
     * 分類の元になる原文。摘要としてCSVに出るのは categoryName なのでそちらを優先し、
     * 空なら description を見る（どちらも書き換えない — 読むだけ）。
     */
    static String originalTextOf(CashExpense expense) {
        if (expense.getCategoryName() != null && !expense.getCategoryName().isBlank()) {
            return expense.getCategoryName();
        }
        return expense.getDescription();
    }

    /**
     * 照合キー → 科目ID の索引。
     *
     * <p><strong>無効科目（is_active = FALSE）を指す別名は載せない。</strong>
     * 「削除」された科目は参照が残っていれば無効化に留まる仕組みなので、
     * 別名だけ生きたままだと廃止したはずの科目に新しい経費が流れ込み続ける。
     * 手動分類（assignAccount）が無効科目を拒否しているのと口径を揃える。</p>
     */
    private Map<String, Long> buildAliasIndex() {
        Set<Long> activeAccountIds = activeAccountIds();
        Map<String, Long> index = new LinkedHashMap<>();
        for (ExpenseAccountAlias alias : aliasMapper.findAllOrdered()) {
            if (!activeAccountIds.contains(alias.getAccountId())) {
                continue;
            }
            // UNIQUE(normalized_alias) が効いているので衝突は起きない想定。
            // 万一あっても先勝ちで決定的に振る舞う
            index.putIfAbsent(alias.getNormalizedAlias(), alias.getAccountId());
        }
        return index;
    }

    private Set<Long> activeAccountIds() {
        Set<Long> ids = new HashSet<>();
        for (ExpenseAccount account : accountMapper.findAllOrdered()) {
            if (Boolean.TRUE.equals(account.getIsActive())) {
                ids.add(account.getId());
            }
        }
        return ids;
    }

    private List<CashExpense> loadUnclassified(String yearMonth) {
        if (yearMonth == null || yearMonth.isBlank()) {
            return expenseMapper.findAllUnclassified();
        }
        YearMonth ym = parseYearMonth(yearMonth);
        return expenseMapper.findUnclassifiedByDateRange(ym.atDay(1), ym.atEndOfMonth());
    }

    private static YearMonth parseYearMonth(String yearMonth) {
        try {
            return YearMonth.parse(yearMonth.trim());
        } catch (DateTimeParseException e) {
            throw new IllegalArgumentException("年月は 'YYYY-MM' 形式で指定してください: " + yearMonth);
        }
    }

    private static void requireText(String value, String message) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(message);
        }
    }

    /**
     * 科目コードの一意性検査（作成・更新の共通経路）。
     * 一意制約違反は「壊れたリクエスト」ではなく「他の行と衝突した」状態なので 409 で返す
     * （IllegalStateException → GlobalExceptionHandler で CONFLICT）。
     *
     * @param selfId 更新時の自分自身のID（自分と衝突扱いしないため）。作成時は null
     */
    private void requireCodeAvailable(String code, Long selfId) {
        ExpenseAccount existing = accountMapper.findByCode(code);
        if (existing != null && !existing.getId().equals(selfId)) {
            throw new IllegalStateException("同じ科目コードが既に存在します: " + code);
        }
    }

    private static AccountDTO toDTO(ExpenseAccount account, int aliasCount) {
        return AccountDTO.builder()
                .id(account.getId())
                .code(account.getCode())
                .majorCategory(account.getMajorCategory())
                .name(account.getName())
                .sortOrder(account.getSortOrder())
                .isActive(account.getIsActive())
                .isFallback(account.getIsFallback())
                .aliasCount(aliasCount)
                .build();
    }

    private static AliasDTO toDTO(ExpenseAccountAlias alias, ExpenseAccount account) {
        return AliasDTO.builder()
                .id(alias.getId())
                .alias(alias.getAlias())
                // 正規化はサーバー側の責務。フロントは再実装せずこの値を表示する
                .normalizedAlias(alias.getNormalizedAlias())
                .accountId(alias.getAccountId())
                .accountName(account != null ? account.getName() : null)
                .source(alias.getSource())
                .createdAt(alias.getCreatedAt())
                .build();
    }
}
