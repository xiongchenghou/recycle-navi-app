import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Alert, Badge, Button, Card, Input, Modal } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import { getApiErrorMessage } from '../../api/client';
import { useAuthStore } from '../../stores/useAuthStore';
import {
  cancelTerminalCode,
  cutTodayTerminal,
  getTerminalOverview,
  issueRegisterCode,
  issueRekeyCode,
  issueTodayCode,
  renameTerminal,
  revokeTerminal,
  setRequireRegistered,
  type IssuedTerminalCode,
  type RegisteredTerminal,
} from '../../api/counterTerminals';
import { formatJoinCode } from '../../utils/counterShift';
import {
  codeKindLabelKey,
  codeRemaining,
  TERMINAL_PURPOSES,
  liveCodes,
  mergeTerminalOverviews,
  newlyRegisteredTerminals,
  type TerminalPurpose,
  sortTerminals,
  terminalStatusKind,
  terminalWhen,
} from '../../utils/counterTerminals';
import FloatingNotice from '../ui/FloatingNotice';

/** 端末が登録・接続されるのを待つ間の読み直し */
const REFRESH_MS = 5_000;

/**
 * 登録済み端末（V166・🔴 大王 2026-10-19 草稿 v2「固定端末の登録」）。「今日の受付」の頁に置く ——
 * 操作員も一覧を見て「今日だけ」のコードを出せる必要があるが、会社設定は ADMIN だけの頁なので。
 *
 * <ul>
 *   <li>ADMIN だけ: 登録のコード・名前を変える・鍵を作り直す・作廃・「未登録の端末を通さない」</li>
 *   <li>全員: 一覧・今日だけのコード・出したコードの取り消し・今日だけの端末を今すぐ切る</li>
 * </ul>
 * 🔴 釦を隠すのは見た目だけ。権限は後端（{@code RegisteredTerminalController}）が決める。
 * OCR（受付の iPad）と外場（DT3）を 1 枚の一覧に並べる。コードを出すときは先にどちらの端末かを選ぶ
 * （後端は用途ごとに別の一覧・別のコード —— OCR のコードで外場には入れない）。「未登録の端末を通さない」は両方に効く 1 つ。
 */
export default function RegisteredTerminalsPanel() {
  const { t } = useI18n();
  const isAdmin = useAuthStore((s) => s.role === 'ADMIN');
  const [overview, setOverview] = useState<ReturnType<typeof mergeTerminalOverviews> | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  /** 出した直後の 6 桁（平文はこの応答にしか無い。再読込すると番号は見えない） */
  const [issued, setIssued] = useState<Record<string, IssuedTerminalCode>>({});
  const [renaming, setRenaming] = useState<RegisteredTerminal | null>(null);
  const [revoking, setRevoking] = useState<RegisteredTerminal | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  /** どちらの端末のコードを出すか選んでいる最中（登録用／今日だけ） */
  const [choosing, setChoosing] = useState<'REGISTER' | 'TODAY' | null>(null);
  const knownIds = useRef<Set<string> | null>(null);
  const overviewRef = useRef<ReturnType<typeof mergeTerminalOverviews> | null>(null);

  const load = useCallback(async () => {
    try {
      // 片方が読めなくても読めた方は出す（読めなかった方は前の値のまま・帯で知らせる）
      const got = await Promise.allSettled(TERMINAL_PURPOSES.map((p) => getTerminalOverview(p)));
      const next = mergeTerminalOverviews(got.map((g) => (g.status === 'fulfilled' ? g.value : null)), overviewRef.current);
      for (const fresh of newlyRegisteredTerminals(knownIds.current, next.terminals)) {
        const when = terminalWhen(fresh.registeredAt, new Date());
        toast.success(t('counterTerminals.registeredToast', { name: fresh.name, time: when?.clock ?? '' }));
      }
      knownIds.current = new Set(next.terminals.map((r) => r.id));
      overviewRef.current = next;
      setOverview(next);
      setLoadFailed(got.some((g) => g.status === 'rejected'));
    } catch {
      setLoadFailed(true);
    }
  }, [t]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { void load(); }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  // 6 桁の残り時間（1 秒ごと）
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
      await load();
      return true;
    } catch (e) {
      toast.error(getApiErrorMessage(e, t('counterToday.actionFailed')));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const issue = (fn: () => Promise<IssuedTerminalCode>) => run(async () => {
    const code = await fn();
    setIssued((m) => ({ ...m, [code.id]: code }));
  });

  const now = new Date(nowMs);
  const when = (iso: string | null | undefined) => {
    const w = terminalWhen(iso, now);
    if (!w) return '';
    return w.today ? t('counterTerminals.todayAt', { time: w.clock }) : `${w.date} ${w.clock}`;
  };
  const codes = liveCodes(overview?.openCodes ?? [], nowMs);
  const terminals = sortTerminals(overview?.terminals ?? []);
  const todayOnly = overview?.todayOnly ?? [];
  const nameOf = (id: string | null | undefined) => terminals.find((r) => r.id === id)?.name ?? '';
  const kindLabel = (p: string) => t(p === 'FIELD' ? 'counterTerminals.kindField' : 'counterTerminals.kindOcr');
  const issueFor = (purpose: TerminalPurpose) => {
    const kind = choosing;
    setChoosing(null);
    if (kind === 'REGISTER') void issue(() => issueRegisterCode(purpose));
    else if (kind === 'TODAY') void issue(() => issueTodayCode(purpose));
  };

  return (
    <Card data-testid="registered-terminals">
      <div className="p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold">{t('counterTerminals.title')}</h2>
            <p className="text-sm text-content-secondary">{t('counterTerminals.hint')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {isAdmin && (
              <Button disabled={busy} onClick={() => setChoosing('REGISTER')}
                data-testid="registered-terminals-register">
                {t('counterTerminals.registerButton')}
              </Button>
            )}
            <Button variant="secondary" disabled={busy} onClick={() => setChoosing('TODAY')}
              data-testid="registered-terminals-today">
              {t('counterTerminals.todayButton')}
            </Button>
          </div>
        </div>

        {choosing && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-blue-600 p-3" data-testid="registered-terminals-purpose">
            <span className="text-sm font-bold">{t('counterTerminals.choosePurpose')}</span>
            <Button disabled={busy} onClick={() => issueFor('OCR')} data-testid="registered-terminals-purpose-ocr">
              {t('counterTerminals.purposeOcr')}
            </Button>
            <Button disabled={busy} onClick={() => issueFor('FIELD')} data-testid="registered-terminals-purpose-field">
              {t('counterTerminals.purposeField')}
            </Button>
            <Button variant="secondary" onClick={() => setChoosing(null)}>{t('counterTerminals.cancel')}</Button>
          </div>
        )}

        <FloatingNotice>{loadFailed && <Alert data-no-jump="float" variant="warning">{t('counterTerminals.loadFailed')}</Alert>}</FloatingNotice>

        {codes.map((c) => {
          const plain = issued[c.id]?.code;
          const target = c.kind === 'REKEY' ? nameOf(c.targetTerminalId) : '';
          return (
            <div key={c.id} data-testid="registered-terminals-code" data-kind={c.kind} data-purpose={c.purpose}
              className="grid gap-1 rounded-lg border border-dashed border-blue-600 bg-blue-50 p-3 dark:bg-blue-950/40">
              <span className="text-sm">
                <b>{kindLabel(c.purpose)}・{t(codeKindLabelKey(c.kind))}</b>
                {target && ` ${t('counterTerminals.rekeyFor', { name: target })}`}
                {' '}{t('counterTerminals.codeRule')}
              </span>
              {plain ? (
                <span className="text-4xl font-extrabold tracking-[0.18em] tabular-nums text-blue-700 dark:text-blue-300"
                  data-testid="registered-terminals-code-digits">
                  {formatJoinCode(plain)}
                </span>
              ) : (
                <span className="text-sm text-content-secondary">{t('counterTerminals.codeHidden')}</span>
              )}
              <span className="flex flex-wrap items-center gap-2 text-sm">
                {plain && t('counterTerminals.codeEnterHint')}
                <span className="tabular-nums">{t('counterTerminals.codeRemaining', { time: codeRemaining(c.expiresAt, nowMs) ?? '' })}</span>
                <Button size="sm" variant="secondary" disabled={busy}
                  onClick={() => void run(() => cancelTerminalCode(c.id))}>
                  {t('counterTerminals.cancelCode')}
                </Button>
              </span>
            </div>
          );
        })}

        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="text-left text-content-secondary">
                <th className="py-1 pr-2 font-medium">{t('counterTerminals.col.name')}</th>
                <th className="py-1 pr-2 font-medium">{t('counterTerminals.col.kind')}</th>
                <th className="py-1 pr-2 font-medium">{t('counterTerminals.col.status')}</th>
                <th className="py-1 pr-2 font-medium">{t('counterTerminals.col.lastSeen')}</th>
                <th className="py-1 pr-2 font-medium">{t('counterTerminals.col.registered')}</th>
                <th className="py-1 font-medium"><span className="sr-only">{t('counterTerminals.col.actions')}</span></th>
              </tr>
            </thead>
            <tbody>
              {terminals.length === 0 && todayOnly.length === 0 && (
                <tr><td colSpan={6} className="py-2 text-content-secondary" data-testid="registered-terminals-empty">
                  {t('counterTerminals.empty')}
                </td></tr>
              )}
              {terminals.map((r) => {
                const kind = terminalStatusKind(r);
                return (
                  <tr key={r.id} className={`border-t border-line ${kind === 'revoked' ? 'text-content-secondary' : ''}`}
                    data-testid="registered-terminal-row" data-status={kind} data-purpose={r.purpose}>
                    <td className={`py-2 pr-2 font-bold ${kind === 'revoked' ? 'line-through' : ''}`}>{r.name}</td>
                    <td className="py-2 pr-2">{kindLabel(r.purpose)}</td>
                    <td className="py-2 pr-2">
                      {kind === 'connected' && <Badge variant="emerald">{t('counterTerminals.status.connected')}</Badge>}
                      {kind === 'waiting' && <Badge variant="blue">{t('counterTerminals.status.waiting')}</Badge>}
                      {kind === 'revoked' && <Badge variant="gray">{t('counterTerminals.status.revoked')}</Badge>}
                    </td>
                    <td className="py-2 pr-2 tabular-nums">
                      {when(r.lastSeenAt)}
                      {/* 外場が名乗った前端の版（11-13 DT3 が配布 9 回を取り残した —— 何の版か外から見えなかった）。
                          🔴 外場の行は版が来る前から 1 行を取っておく（巡回で版が届いても下の行を押し下げない・裁定 111） */}
                      {r.purpose === 'FIELD' && (
                        <span className="block text-xs text-content-secondary" data-testid="registered-terminal-app-version">
                          {t('counterTerminals.appVersion', { v: r.appVersion || '—' })}
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-2 tabular-nums" data-testid="registered-terminal-registered">
                      {when(r.registeredAt)}{r.registeredBy ? ` ${r.registeredBy}` : ''}
                    </td>
                    <td className="py-2">
                      {kind === 'revoked' ? (
                        <span className="text-xs">{t('counterTerminals.revokedBy', { when: when(r.revokedAt), name: r.revokedBy ?? '' })}</span>
                      ) : isAdmin ? (
                        <span className="flex flex-wrap gap-1">
                          <Button size="sm" variant="secondary" disabled={busy} onClick={() => setRenaming(r)}>
                            {t('counterTerminals.rename')}
                          </Button>
                          <Button size="sm" variant="secondary" disabled={busy}
                            onClick={() => void issue(() => issueRekeyCode(r.id, r.purpose))}>
                            {t('counterTerminals.rekey')}
                          </Button>
                          <Button size="sm" variant="secondary" className="text-red-700 dark:text-red-300" disabled={busy}
                            onClick={() => setRevoking(r)} data-testid="registered-terminal-revoke">
                            {t('counterTerminals.revoke')}
                          </Button>
                        </span>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
              {todayOnly.map((d) => (
                <tr key={`${d.purpose}:${d.id}`} className="border-t border-line" data-testid="registered-terminal-today-row" data-purpose={d.purpose}>
                  <td className="py-2 pr-2 font-bold">{d.name}</td>
                  <td className="py-2 pr-2">{kindLabel(d.purpose)}・{t('counterTerminals.kindToday')}</td>
                  <td className="py-2 pr-2"><Badge variant="amber">{t('counterTerminals.status.today')}</Badge></td>
                  <td className="py-2 pr-2 tabular-nums">{when(d.lastSeenAt ?? d.joinedAt)}</td>
                  <td className="py-2 pr-2 tabular-nums">{when(d.joinedAt)}</td>
                  <td className="py-2">
                    <Button size="sm" variant="secondary" className="text-red-700 dark:text-red-300" disabled={busy}
                      onClick={() => void run(() => cutTodayTerminal(d.id, d.purpose))}>
                      {t('counterTerminals.cutToday')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-content-secondary">
          {t(isAdmin ? 'counterTerminals.rulesAdmin' : 'counterTerminals.rulesOperator')}
        </p>

        {isAdmin && overview && (
          <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-line p-3 max-md:min-h-touch"
            data-testid="registered-terminals-require">
            <input type="checkbox" className="mt-1" checked={overview.requireRegistered} disabled={busy}
              onChange={(e) => void run(() => setRequireRegistered(e.target.checked))} />
            <span>
              <span className="font-bold">{t('counterTerminals.requireRegistered')}</span>
              <span className="block text-sm text-content-secondary">
                {t(overview.requireRegistered ? 'counterTerminals.requireOnHint' : 'counterTerminals.requireOffHint')}
              </span>
            </span>
          </label>
        )}
      </div>

      {renaming && (
        <RenameDialog terminal={renaming} onClose={() => setRenaming(null)}
          onSave={async (name) => {
            const ok = await run(() => renameTerminal(renaming.id, name));
            if (ok) setRenaming(null);
          }} busy={busy} />
      )}
      {revoking && (
        <Modal title={t('counterTerminals.revokeTitle', { name: revoking.name })} onClose={() => setRevoking(null)}>
          <div className="space-y-3 p-4" data-testid="registered-terminal-revoke-dialog">
            <p className="text-sm">{t('counterTerminals.revokeBody')}</p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={() => setRevoking(null)}>{t('counterTerminals.cancel')}</Button>
              <Button variant="danger" disabled={busy}
                onClick={async () => {
                  const ok = await run(() => revokeTerminal(revoking.id));
                  if (ok) setRevoking(null);
                }} data-testid="registered-terminal-revoke-confirm">
                {t('counterTerminals.revokeConfirm')}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </Card>
  );
}

function RenameDialog({ terminal, busy, onClose, onSave }: {
  terminal: RegisteredTerminal;
  busy: boolean;
  onClose: () => void;
  onSave: (name: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(terminal.name);
  const trimmed = name.trim();
  return (
    <Modal title={t('counterTerminals.renameTitle')} onClose={onClose}>
      <form className="space-y-3 p-4" onSubmit={(e) => { e.preventDefault(); if (trimmed) void onSave(trimmed); }}>
        <Input label={t('counterTerminals.col.name')} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>{t('counterTerminals.cancel')}</Button>
          <Button type="submit" disabled={busy || !trimmed || trimmed === terminal.name}>{t('counterTerminals.save')}</Button>
        </div>
      </form>
    </Modal>
  );
}
