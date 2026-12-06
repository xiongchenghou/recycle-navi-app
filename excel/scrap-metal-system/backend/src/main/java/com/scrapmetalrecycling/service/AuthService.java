package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.config.PinLockedException;
import com.scrapmetalrecycling.dto.AuthDTO.*;
import com.scrapmetalrecycling.entity.Operator;
import com.scrapmetalrecycling.mapper.OperatorMapper;
import com.scrapmetalrecycling.util.JwtUtil;
import com.scrapmetalrecycling.util.LoginCodeNormalizer;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDateTime;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;

@Service
@Slf4j
public class AuthService {

    private final OperatorMapper operatorMapper;
    private final JwtUtil jwtUtil;
    /** 発行時に載せるトークン世代。リセットで上がると発行済みトークンが一斉に無効になる */
    private final AuthTokenEpochService tokenEpochService;
    /** PIN 変更時の「現PIN」本人確認の総当たり防止（key="pin:"+operatorId、verifyPin と同じ鍵）。
     *  currentPassword 側の本人確認はこのロックの影響を受けない（最終査読 Fix 2）。 */
    private final LoginAttemptService loginAttemptService;
    private final BCryptPasswordEncoder bcrypt = new BCryptPasswordEncoder();

    public AuthService(OperatorMapper operatorMapper,
                       AuthTokenEpochService tokenEpochService,
                       LoginAttemptService loginAttemptService,
                       @Value("${app.auth.jwt-secret:}") String jwtSecret,
                       @Value("${app.auth.jwt-expiration}") long jwtExpiration,
                       @Value("${app.auth.enabled:true}") boolean authEnabled) {
        this.operatorMapper = operatorMapper;
        this.tokenEpochService = tokenEpochService;
        this.loginAttemptService = loginAttemptService;

        if (jwtSecret == null || jwtSecret.isBlank()) {
            if (authEnabled) {
                // 認証有効なのに秘密鍵が無い状態で起動させない（fail-fast）
                throw new IllegalStateException(
                        "JWT_SECRET が未設定です。32文字以上のランダム文字列を環境変数 JWT_SECRET に設定してください。");
            }
            // 認証無効(開発用途)時のみランダム生成で起動を許可
            jwtSecret = UUID.randomUUID().toString() + UUID.randomUUID().toString();
            log.warn("⚠ AUTH_ENABLED=false のためランダムJWTシークレットで起動します（開発専用）。");
        }
        this.jwtUtil = new JwtUtil(jwtSecret, jwtExpiration);
    }

    /**
     * 人ごとの世代（V222〔仮番〕）。既存の構築子（テストが直接呼ぶ）を増やさないよう setter で入れる。
     * 本番では Spring が必ず入れる。テストで null のときは世代 1 を刻む。
     */
    private OperatorSessionService operatorSessionService;

    @org.springframework.beans.factory.annotation.Autowired
    public void setOperatorSessionService(OperatorSessionService operatorSessionService) {
        this.operatorSessionService = operatorSessionService;
    }

    private long operatorEpochOf(Long operatorId) {
        return operatorSessionService == null || operatorId == null ? 1L : operatorSessionService.epochOf(operatorId);
    }

    public JwtUtil getJwtUtil() {
        return jwtUtil;
    }

    /** 失敗理由を外部に区別させない統一メッセージ（ユーザー列挙攻撃対策） */
    public static final String LOGIN_FAILED_MESSAGE = "ログインIDまたはパスワードが正しくありません";

    public LoginResponse login(LoginRequest request) {
        Operator found = resolveOperator(request);
        if (found == null) {
            throw new IllegalArgumentException(LOGIN_FAILED_MESSAGE);
        }
        // 人ごとの世代を<b>先に</b>読み、その後で役割・有効・パスワードを読み直す（裁定 305〔仮番〕・PR #1800 Codex P1）。
        // 逆順だと「旧い役割（ADMIN）を読んだ後に降格＋世代上げが commit → 新しい世代を読む」で
        // 旧い権限に新しい世代が付いたトークンが出て、降格された人が ADMIN の API を叩けてしまう。
        // この順なら: 世代を読んだ後の変更は世代が上がるのでトークンが落ちる／読む前の変更は読み直しに見える
        // （役割の変更と世代上げは同じ取引・この経路は取引の外なので文ごとに最新の commit を見る）。
        // 人ごとの世代が無い構成（単体試験など・世代は常に 1）では競合が起きないので読み直さない。
        long operatorEpoch = operatorEpochOf(found.getId());
        Operator operator = operatorSessionService == null ? found : operatorMapper.selectById(found.getId());
        if (operator == null
                || (operator.getActive() != null && !operator.getActive())
                || operator.getPasswordHash() == null || operator.getPasswordHash().isEmpty()) {
            throw new IllegalArgumentException(LOGIN_FAILED_MESSAGE);
        }

        // パスワード検証（BCrypt + 旧SHA-256自動移行）
        boolean matched = verifyAndMigratePassword(operator, request.getPassword());
        if (!matched) {
            throw new IllegalArgumentException(LOGIN_FAILED_MESSAGE);
        }

        // Update last login time
        operator.setLastLoginAt(LocalDateTime.now());
        operatorMapper.updateById(operator);

        String role = operator.getRole() != null ? operator.getRole() : "OPERATOR";
        // 【復審 003 P1-06】ログインはキャッシュ済み世代を使わない。
        // reset 直後 30 秒の窓でこのインスタンスがまだ古い世代をキャッシュしていると、
        // <b>今まさに発行する新しいトークンに古い（もう無効の）世代を刻んでしまう</b>——
        // 「新規ログインしたのに直後に 401 になる」という壊れ方をする。
        String token = jwtUtil.generateToken(
                operator.getId(), operator.getName(), role, tokenEpochService.currentFresh(),
                operatorEpoch);

        return LoginResponse.builder()
                .token(token)
                .operatorId(operator.getId())
                .operatorName(operator.getName())
                .role(role)
                .mustChangePassword(operator.getMustChangePassword() != null && operator.getMustChangePassword())
                .build();
    }

    /**
     * 本人のパスワードが合っているか（緊急ロック解除の確認・V219）。
     * 無効化された人・パスワード未設定は false。
     */
    public boolean verifyPassword(Long operatorId, String password) {
        Operator op = operatorMapper.selectById(operatorId);
        if (op == null || Boolean.FALSE.equals(op.getActive())
                || password == null || password.isEmpty()
                || op.getPasswordHash() == null || op.getPasswordHash().isEmpty()) {
            return false;
        }
        return verifyAndMigratePassword(op, password);
    }

    /**
     * 世代を上げた直後に、押した本人だけへ新しいトークンを渡す（緊急ロック・V219）。
     * 押した端末はそのまま使い続けられ、同じアカウントの他の端末は落ちる。
     */
    public String issueToken(Long operatorId, long tokenEpoch) {
        // 人ごとの世代は DB から引き直す（自分の「ほかの端末をログアウト」で上げた直後もこの経路）。
        // login と同じく世代を先に読み、役割は後で読む（旧い役割に新しい世代を付けない）
        long operatorEpoch = operatorEpochOf(operatorId);
        Operator op = operatorMapper.selectById(operatorId);
        if (op == null) {
            throw new IllegalStateException("操作員が見つかりません: " + operatorId);
        }
        String role = op.getRole() != null ? op.getRole() : "OPERATOR";
        return jwtUtil.generateToken(op.getId(), op.getName(), role, tokenEpoch, operatorEpoch);
    }

    /** いまの全社の世代と人ごとの世代で、本人へ新しいトークンを渡す（自分の「ほかの端末をログアウト」） */
    public String issueFreshToken(Long operatorId) {
        return issueToken(operatorId, tokenEpochService.currentFresh());
    }

    /** ログインの記録で「誰の試みか・停止中か」を見るため（V222〔仮番〕）。応答には使わない（列挙対策は不変） */
    public Operator resolveLoginTarget(LoginRequest request) {
        return resolveOperator(request);
    }

    /**
     * ログインID優先で操作員を解決。旧クライアント互換のため operatorId も一世代だけ許容。
     */
    private Operator resolveOperator(LoginRequest request) {
        if (request.getLoginCode() != null && !request.getLoginCode().isBlank()) {
            LambdaQueryWrapper<Operator> wrapper = new LambdaQueryWrapper<>();
            wrapper.eq(Operator::getLoginCode, LoginCodeNormalizer.normalize(request.getLoginCode()));
            return operatorMapper.selectOne(wrapper);
        }
        if (request.getOperatorId() != null) {
            return operatorMapper.selectById(request.getOperatorId());
        }
        return null;
    }

    /**
     * パスワード検証: BCryptならそのまま検証、旧SHA-256なら検証後にBCryptへ自動移行
     */
    private boolean verifyAndMigratePassword(Operator operator, String rawPassword) {
        String storedHash = operator.getPasswordHash();

        if (storedHash.startsWith("$2a$") || storedHash.startsWith("$2b$")) {
            // BCrypt形式
            return bcrypt.matches(rawPassword, storedHash);
        } else {
            // 旧SHA-256形式 → 検証後にBCryptへ移行
            String sha256Hash = sha256Hash(rawPassword);
            if (sha256Hash.equals(storedHash)) {
                // 自動移行
                operator.setPasswordHash(bcrypt.encode(rawPassword));
                operatorMapper.updateById(operator);
                log.info("パスワードをBCryptに移行完了: operatorId={}", operator.getId());
                return true;
            }
            return false;
        }
    }

    public List<OperatorPublicDTO> getLoginableOperators() {
        LambdaQueryWrapper<Operator> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(Operator::getActive, true)
               .isNotNull(Operator::getPasswordHash)
               .ne(Operator::getPasswordHash, "");
        List<Operator> operators = operatorMapper.selectList(wrapper);

        // If no operators have passwords yet, return all active operators
        if (operators.isEmpty()) {
            wrapper = new LambdaQueryWrapper<>();
            wrapper.eq(Operator::getActive, true);
            operators = operatorMapper.selectList(wrapper);
        }

        return operators.stream()
                .map(op -> OperatorPublicDTO.builder()
                        .id(op.getId())
                        .name(op.getName())
                        .build())
                .collect(Collectors.toList());
    }

    public void changePassword(Long operatorId, String oldPassword, String newPassword) {
        Operator operator = operatorMapper.selectById(operatorId);
        if (operator == null) {
            throw new IllegalArgumentException("操作員が見つかりません");
        }

        // Verify old password (skip if no password set yet)
        if (operator.getPasswordHash() != null && !operator.getPasswordHash().isEmpty()) {
            if (!verifyAndMigratePassword(operator, oldPassword)) {
                throw new IllegalArgumentException("現在のパスワードが正しくありません");
            }
        }

        if (newPassword == null || newPassword.length() < 6) {
            throw new IllegalArgumentException("パスワードは6文字以上必要です");
        }

        operator.setPasswordHash(bcrypt.encode(newPassword));
        operator.setMustChangePassword(false);
        operatorMapper.updateById(operator);
        log.info("パスワード変更完了: operatorId={}", operatorId);
    }

    /**
     * PIN の設定・変更。初回（pin_hash が NULL）は現在のログインパスワードが要る。
     * 変更時は 現PIN か パスワード のどちらかで本人確認する。
     *
     * <p>⚠️ <b>パスワードでの自力復旧は大王裁定で残してある</b>（2026-08-22）。
     * つまり<b>ログインパスワードを握った者は PIN も握れる</b> ——
     * makoto の {@code PIN_RESET} は「もう一本の経路」であって唯一の経路ではない。
     * ここを締めるかどうかは業務判断なので、コード側で勝手に強めないこと。</p>
     *
     * <p>免除時間（旧 graceHours）は V51 で廃止した。PIN は受保護画面へ入るたびに
     * 毎回聞く。列 {@code operators.pin_grace_hours} は休眠として残っているが
     * <b>読み書きしない</b>。</p>
     */
    public void setOrChangePin(Long operatorId, String currentPassword,
                               String currentPin, String newPin) {
        Operator op = operatorMapper.selectById(operatorId);
        if (op == null) throw new IllegalArgumentException("操作員が見つかりません");

        boolean first = op.getPinHash() == null || op.getPinHash().isEmpty();
        if (first) {
            if (currentPassword == null || !verifyAndMigratePassword(op, currentPassword)) {
                throw new IllegalArgumentException("現在のログインパスワードが正しくありません。もう一度入力してください");
            }
        } else {
            // ⚠️ 総当たり防止は「現PIN」の照合枝だけを包む。currentPassword 側は
            // 一切触れない — PIN を何度外されても、パスワードでの復旧は締め出されない。
            boolean byPin = false;
            if (currentPin != null) {
                String pinAttemptKey = "pin:" + operatorId;
                if (loginAttemptService.isBlocked(pinAttemptKey)) {
                    long remainingMin = loginAttemptService.getRemainingLockMinutes(pinAttemptKey);
                    throw new PinLockedException("PIN の入力を" + remainingMin + "分間停止しています");
                }
                byPin = bcrypt.matches(currentPin, op.getPinHash());
                if (byPin) {
                    loginAttemptService.recordSuccess(pinAttemptKey);
                } else {
                    loginAttemptService.recordFailure(pinAttemptKey);
                    log.warn("PIN 変更の現PIN照合に失敗: operatorId={}", operatorId);
                }
            }
            boolean byPw = currentPassword != null && verifyAndMigratePassword(op, currentPassword);
            if (!byPin && !byPw) {
                throw new IllegalArgumentException("現在の PIN またはパスワードが正しくありません");
            }
        }

        if (newPin == null || !newPin.matches("^\\d{4}$")) {
            throw new IllegalArgumentException("PIN は半角数字4桁です");
        }

        op.setPinHash(bcrypt.encode(newPin));
        op.setPinSetAt(LocalDateTime.now());   // ★ 寿命(pin_max_age_days)の起点
        operatorMapper.updateById(op);
        log.info("PIN 設定/変更: operatorId={}", operatorId);
    }

    /**
     * 他人の PIN を消す（＝次回その人が受保護画面に触れたら再設定を求められる）。
     *
     * <p>⚠️ <b>新しい PIN をこちらで決めない。</b> 決めて渡すと、渡す経路
     * （口頭・チャット）に PIN が乗るうえ、本人が変えるまで makoto が知っている状態が続く。
     * 消すだけにして本人に設定させれば、makoto は最後まで PIN を知らない。</p>
     *
     * @param actorCanReset 呼び出し側で {@code PIN_RESET} capability を確認済みか
     */
    public void clearPinFor(Long targetOperatorId, boolean actorCanReset, String actorName) {
        if (!actorCanReset) {
            throw new ForbiddenOperationException(
                    "他人の PIN を再設定できるのは PIN_RESET を付与された操作員だけです");
        }
        Operator op = operatorMapper.selectById(targetOperatorId);
        if (op == null) throw new IllegalArgumentException("操作員が見つかりません");
        op.setPinHash(null);
        op.setPinSetAt(null);
        // ⚠️ MyBatis Plus の updateById は null 列を SET 句から落とす（既知の罠）。
        // 消す操作なので UpdateWrapper で明示的に NULL を書く。
        operatorMapper.update(null, new com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper<Operator>()
                .eq("id", targetOperatorId)
                .set("pin_hash", null)
                .set("pin_set_at", null));
        // 施錠中だった場合に備えて総当たりカウンタも解放する（新しい人が即座に設定できるように）
        loginAttemptService.recordSuccess("pin:" + targetOperatorId);
        log.warn("PIN を再設定対象にした: targetOperatorId={}, 実行者={}", targetOperatorId, actorName);
    }

    /** PIN 照合。未設定なら false（例外にしない — 呼び出し側は「通さない」だけでよい） */
    public boolean verifyPin(Long operatorId, String pin) {
        Operator op = operatorMapper.selectById(operatorId);
        if (op == null || op.getPinHash() == null || op.getPinHash().isEmpty()) return false;
        if (pin == null) return false;
        return bcrypt.matches(pin, op.getPinHash());
    }

    /**
     * <b>PIN の代わりにログインパスワードで通す</b>（大王裁定 2026-08-22 夜）。
     *
     * <p>大王「假设一时忘了，是否可以用密码代替呢？做为一道保障措施」。</p>
     *
     * <p>⚠️ <b>これは新しい抜け道ではない。</b> 元々「PIN を忘れた場合」→ パスワードで
     * PIN を再設定 → 入る、という経路が開いていた（大王裁定で残してある）。
     * つまり「パスワードを知っている＝入れる」は既に成立していて、ここはその道を
     * 2 画面ぶん短くしただけ。</p>
     *
     * <p>ただし<b>1 つだけ性質が変わる</b>: 再設定経路は PIN を書き換えるので、本人が次に
     * 「自分の PIN が効かない」と気づける＝痕跡が残った。直接通すと<b>無音</b>になる。
     * そこを埋めるために、通ったことを WARN で必ず記録する。</p>
     *
     * @return パスワードが一致したか
     */
    public boolean verifyPinByPassword(Long operatorId, String password, String where) {
        Operator op = operatorMapper.selectById(operatorId);
        if (op == null || password == null || password.isEmpty()) return false;
        boolean ok = verifyAndMigratePassword(op, password);
        if (ok) {
            // 🔴 唯一の痕跡。再設定経路と違い PIN を書き換えないので、ここで残さないと
            // 「パスワードで入った」という事実がどこにも残らない。
            log.warn("🔑 PIN の代わりにログインパスワードで通過: operatorId={}, loginCode={}, 画面={}",
                    operatorId, op.getLoginCode(), where);
        }
        return ok;
    }

    /**
     * PIN が寿命を過ぎているか（大王裁定: 既定 10 日で強制変更）。
     *
     * <p>PIN が未設定なら false —— 「期限切れ」ではなく「まだ無い」なので、
     * 呼び出し側は初回設定の導線へ送る。<b>起点が不明（pin_set_at が NULL なのに
     * PIN は在る）な行は期限切れ扱いにしない</b> —— V51 の埋め戻しから漏れた行が
     * 出たときに、業務が止まるより「次に変えたときから数え直す」ほうが軽い。</p>
     */
    public boolean isPinExpired(Long operatorId, int maxAgeDays) {
        Operator op = operatorMapper.selectById(operatorId);
        if (op == null || op.getPinHash() == null || op.getPinHash().isEmpty()) return false;
        if (op.getPinSetAt() == null) return false;
        return op.getPinSetAt().plusDays(maxAgeDays).isBefore(LocalDateTime.now());
    }

    /**
     * 全操作員の PIN 状態。⚠️ <b>hash も PIN 本体も載せない</b> —— 載せるのは
     * 「設定済みか」「いつ設定したか」「期限切れか」だけ。
     * 無効化された操作員も含める（無効なのに PIN が残っている、を見えるようにするため）。
     */
    public List<java.util.Map<String, Object>> listPinStatus(int maxAgeDays) {
        return operatorMapper.selectList(null).stream().map(op -> {
            boolean has = op.getPinHash() != null && !op.getPinHash().isEmpty();
            java.util.Map<String, Object> m = new java.util.HashMap<>();
            m.put("operatorId", op.getId());
            m.put("loginCode", op.getLoginCode());
            m.put("name", op.getName());
            m.put("role", op.getRole());
            m.put("active", op.getActive());
            m.put("hasPin", has);
            m.put("pinSetAt", op.getPinSetAt());
            m.put("pinExpired", has && op.getPinSetAt() != null
                    && op.getPinSetAt().plusDays(maxAgeDays).isBefore(LocalDateTime.now()));
            return m;
        }).collect(Collectors.toList());
    }

    /** PIN が設定済みか（true/false のみ返す。hash 自体は絶対に外へ出さない）。 */
    public boolean hasPin(Long operatorId) {
        Operator op = operatorMapper.selectById(operatorId);
        return op != null && op.getPinHash() != null && !op.getPinHash().isEmpty();
    }

    public void setPassword(Long operatorId, String password) {
        Operator operator = operatorMapper.selectById(operatorId);
        if (operator == null) {
            throw new IllegalArgumentException("操作員が見つかりません");
        }
        operator.setPasswordHash(bcrypt.encode(password));
        operatorMapper.updateById(operator);
    }

    /** BCryptハッシュ生成（新規用） */
    public String hashPassword(String password) {
        return bcrypt.encode(password);
    }

    /** 旧SHA-256ハッシュ（移行チェック用、内部のみ） */
    private static String sha256Hash(String password) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(password.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash);
        } catch (NoSuchAlgorithmException e) {
            throw new RuntimeException("SHA-256 not available", e);
        }
    }
}
