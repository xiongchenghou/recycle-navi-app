package com.scrapmetalrecycling.service;

import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.async.DeferredResult;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * 「風袋引」「ゼロ」を樹莓派へ渡す列（方案 §4.4・メモリだけ）。
 *
 * <p>画面が出す → 樹莓派が長ポーリングで取る（{@code SENT}）→ 秤へ送って結果を返す（{@code DONE}/{@code FAILED}）。
 * {@link #ANSWER_WITHIN} 以内に結果が無ければ {@code TIMEOUT} —— 画面は赤字「秤が応答しません」と「もう一度」。
 * <b>自動で別の手段へ切り替えない</b>（方案で決定済み）。一つの秤に同時に 1 本だけ（押し直しは前の答えが出てから）。</p>
 */
@Component
public class ScaleCommandQueue {
    public static final Duration ANSWER_WITHIN = Duration.ofSeconds(3);
    /** T = 風袋引（去皮）・Z = ゼロ */
    public static final Set<String> COMMANDS = Set.of("T", "Z");
    public static final long AGENT_WAIT_MS = 20_000;

    public enum Status { PENDING, SENT, DONE, FAILED, TIMEOUT }

    public record Command(UUID id, String source, String command, Instant issuedAt, String issuedBy,
                          Status status, String detail) {}

    /** 樹莓派への応答。仕事が無ければ {@code command} は null */
    public record AgentWork(Command command) {}

    public static class BusyException extends RuntimeException {
        public BusyException() { super("BUSY"); }
    }

    private final Clock clock;
    private final Map<UUID, Command> commands = new ConcurrentHashMap<>();
    private final CopyOnWriteArrayList<Runnable> agentWaiters = new CopyOnWriteArrayList<>();

    public ScaleCommandQueue() {
        this(Clock.systemUTC());
    }

    ScaleCommandQueue(Clock clock) {
        this.clock = clock;
    }

    public synchronized Command issue(String source, String command, String issuedBy) {
        ScaleReadingHub.requireSource(source);
        if (!COMMANDS.contains(command)) throw new IllegalArgumentException("command");
        Instant now = clock.instant();
        retireOld(now);
        boolean busy = commands.values().stream().anyMatch(c -> c.source().equals(source)
                && (c.status() == Status.PENDING || c.status() == Status.SENT));
        if (busy) throw new BusyException();
        Command c = new Command(UUID.randomUUID(), source, command, now, issuedBy, Status.PENDING, null);
        commands.put(c.id(), c);
        for (Runnable w : agentWaiters) w.run();
        return c;
    }

    public synchronized Optional<Command> status(UUID id) {
        retireOld(clock.instant());
        return Optional.ofNullable(commands.get(id));
    }

    /** 樹莓派が結果を返す。もう {@code TIMEOUT} にした命令の結果は捨てる（画面は既に赤字を出している） */
    public synchronized boolean complete(UUID id, boolean ok, String detail) {
        retireOld(clock.instant());
        Command c = commands.get(id);
        if (c == null || c.status() != Status.SENT) return false;
        commands.put(id, with(c, ok ? Status.DONE : Status.FAILED, detail));
        return true;
    }

    /** 樹莓派の長ポーリング。{@code source} の PENDING を 1 本 SENT にして渡す */
    public DeferredResult<ResponseEntity<AgentWork>> awaitWork(String source) {
        ScaleReadingHub.requireSource(source);
        DeferredResult<ResponseEntity<AgentWork>> deferred =
                new DeferredResult<>(AGENT_WAIT_MS, ResponseEntity.ok(new AgentWork(null)));
        Runnable waiter = () -> {
            if (deferred.isSetOrExpired()) return;
            take(source).ifPresent(c -> deferred.setResult(ResponseEntity.ok(new AgentWork(c))));
        };
        deferred.onCompletion(() -> agentWaiters.remove(waiter));
        agentWaiters.add(waiter);
        waiter.run();
        return deferred;
    }

    synchronized Optional<Command> take(String source) {
        retireOld(clock.instant());
        Optional<Command> next = commands.values().stream()
                .filter(c -> c.source().equals(source) && c.status() == Status.PENDING)
                .min((a, b) -> a.issuedAt().compareTo(b.issuedAt()));
        next.ifPresent(c -> commands.put(c.id(), with(c, Status.SENT, null)));
        return next.map(c -> commands.get(c.id()));
    }

    /** 答えの期限を過ぎた命令を TIMEOUT に、1 分より古い命令は忘れる */
    private void retireOld(Instant now) {
        commands.replaceAll((id, c) -> (c.status() == Status.PENDING || c.status() == Status.SENT)
                && Duration.between(c.issuedAt(), now).compareTo(ANSWER_WITHIN) > 0 ? with(c, Status.TIMEOUT, null) : c);
        commands.values().removeIf(c -> Duration.between(c.issuedAt(), now).compareTo(Duration.ofMinutes(1)) > 0);
    }

    private static Command with(Command c, Status s, String detail) {
        return new Command(c.id(), c.source(), c.command(), c.issuedAt(), c.issuedBy(), s,
                detail == null ? c.detail() : (detail.length() <= 200 ? detail : detail.substring(0, 200)));
    }
}
