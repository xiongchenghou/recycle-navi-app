import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';
import PageHeader from '../components/PageHeader';
import { COUNTER_TODAY_PATH } from '../utils/counterStrip';
import StrandedIntakePanel from '../components/counter/StrandedIntakePanel';
import CounterDeviceOccupancy from '../components/counter/CounterDeviceOccupancy';
import CounterPrintTriggerCard from '../components/counter/CounterPrintTriggerCard';
import { Alert, Button, Card, Input, Skeleton } from '../components/ui';
import LoadGate from '../components/ui/LoadGate';
import Switch from '../components/ui/Switch';
import ConfirmDialog from '../components/ConfirmDialog';
import LoadCheckFailed from '../components/ui/LoadCheckFailed';
import { useI18n } from '../i18n/useI18n';
import type { CounterTimings } from '../api/counter';
import { describeCounterTimings, longPollIsDerivedFromOffline, parseIdleMinutesInput } from '../utils/counterTimings';
import { counterSoundNotArmed } from '../utils/counterDevices';
import { readChimeEnabled, saveChimeEnabled } from '../utils/arrivalChime';
import { saveAutoPrintEnabled } from '../utils/slipAutoPrint';
import { AGENT_PRINT_AVAILABLE } from '../utils/agentPrintSwitch';
import { useAutoPrintEnabled } from '../hooks/useAutoPrintEnabled';
import { getApiErrorMessage } from '../api/client';
import {
  listCounterDevices,
  deleteCounterDevice,
  updateCounterIdleMinutes,
  revokeCounterDevice,
  reloadCounterDevice,
  type CounterDevice,
} from '../api/counter';
import {
  DEFAULT_DEVICE_KEY,
  canDeleteCounterDevice,
  isCounterDeviceUsable,
  readDefaultCounterDevice,
  saveDefaultCounterDevice,
} from '../utils/counterDevices';

/**
 * 受付端末（iPad）の登録簿（V93・便 2）。<b>ADMIN 限定</b>。
 *
 * <h2>ここで配るのは「資格」であって画面ではない</h2>
 *
 * <p>発行すると 64 桁の資格コードが<b>1 回だけ</b>返る。DB には照合用の値しか残らないので、
 * <b>後から「あの端末のコードは何だったか」には誰も答えられない</b>（設計どおり）。
 * 失くしたら再発行が正しい手順 —— 探す手順は存在しない。</p>
 *
 * <h2>🔴 1 台ずつ無効化できることが要点（裁定 63-4）</h2>
 *
 * <p>予備機も長期資格を持つので、丸ごと止める作りにすると
 * 「1 台落としたので全台を作り直す」になる。持ち去られた 1 台だけを止められること。</p>
 */
export default function CounterDevicesPage() {
  const { t } = useI18n();
  const [devices, setDevices] = useState<CounterDevice[]>([]);
  const [pepperConfigured, setPepperConfigured] = useState<boolean | null>(null);
  /** いま効いている秒数。古い後端だと来ない（`non_null`）ので節ごと出さない */
  const [timings, setTimings] = useState<CounterTimings | null>(null);
  /** 受付の無操作タイムアウトの入力欄（null = まだ触っていない＝いまの値を出す） */
  const [idleDraft, setIdleDraft] = useState<string | null>(null);
  const [savingIdle, setSavingIdle] = useState(false);
  const [loading, setLoading] = useState(true);
  /** 一覧の取得に失敗した（設定の欠けの有無も分からない）。成功で戻す */
  const [loadFailed, setLoadFailed] = useState(false);
  /** 最初の取得が失敗した（横幅の場所に「確認できませんでした・再確認」を画く）。描画後の再読込の失敗は toast だけ ——
   *  画いた後に流れへ差し込むと下が押し下がる（最高指示 111・A 査読 #1058）。再確認が通れば消える */
  const [firstLoadFailed, setFirstLoadFailed] = useState(false);
  const loadedOnce = useRef(false);
  const [defaultId, setDefaultId] = useState<string | null>(() => readDefaultCounterDevice());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listCounterDevices();
      setLoadFailed(false);
      setFirstLoadFailed(false);
      setDevices(res.devices);
      setPepperConfigured(res.pepperConfigured);
      setTimings(res.timings ?? null);
    } catch (e) {
      setLoadFailed(true);
      if (!loadedOnce.current) setFirstLoadFailed(true);
      toast.error(getApiErrorMessage(e));
    } finally {
      loadedOnce.current = true;
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const saveIdleMinutes = useCallback(async () => {
    const minutes = idleDraft === null ? null : parseIdleMinutesInput(idleDraft);
    if (minutes === null) return;
    setSavingIdle(true);
    try {
      const saved = await updateCounterIdleMinutes(minutes);
      setTimings((prev) => (prev ? { ...prev, sessionExpiresMinutes: saved } : prev));
      setIdleDraft(null);
      toast.success(t('counterDevice.timing.saved', { n: saved }));
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    } finally {
      setSavingIdle(false);
    }
  }, [idleDraft, t]);

  // 取り消せない操作なので、名前を見せて一度だけ聞く（浏览器の素の confirm ではなく画面の確認窓・/evolve v1 F1）
  const [asking, setAsking] = useState<{ kind: 'revoke' | 'delete'; device: CounterDevice } | null>(null);
  const [askBusy, setAskBusy] = useState(false);

  const revoke = async (device: CounterDevice) => {
    try {
      await revokeCounterDevice(device.id);
      if (defaultId === device.id) {
        saveDefaultCounterDevice(null);
        setDefaultId(null);
      }
      toast.success(t('counterDevice.revoked'));
      await load();
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    }
  };

  // 取り消す物が無い（読み直すだけ）ので確認は出さない。音は読み直しで止まるため、係員へ「一度触る」を必ず伝える
  const reloadNow = async (device: CounterDevice) => {
    try {
      await reloadCounterDevice(device.id);
      toast.success(t('counterDevice.reloadRequested', { name: device.deviceName ?? '' }), { duration: 10_000 });
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    }
  };

  const remove = async (device: CounterDevice) => {
    try {
      const outcome = await deleteCounterDevice(device.id);
      if (defaultId === device.id) {
        saveDefaultCounterDevice(null);
        setDefaultId(null);
      }
      toast.success(outcome === 'HIDDEN' ? t('counterDevice.hidden') : t('counterDevice.deleted'));
      await load();
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    }
  };

  const chooseDefault = (device: CounterDevice) => {
    saveDefaultCounterDevice(device.id);
    setDefaultId(device.id);
    toast.success(t('counterDevice.defaultSet', { name: device.deviceName ?? '' }));
  };

  const [chimeOn, setChimeOn] = useState(readChimeEnabled);
  const autoPrintOn = useAutoPrintEnabled();

  return (
    <div className="p-4 md:p-6 space-y-4">
      <PageHeader title={t('counterDevice.title')} subtitle={t('counterDevice.subtitle')} />

      {/* 🔴 最高指示 111 ④: 設定の欠け（横幅）・秒数の節・一覧が同じ 1 本の要求で決まる。返るまで同じ形の骨架を出し、
          揃ってから一度で画く（以前は先に一覧の枠を画き、後から上に横幅と秒数の節が差し込まれて下が押し下がった） */}
      <LoadGate settled={!loading} testId="counter-devices-skeleton" skeleton={(
        <div className="space-y-4">
          <Skeleton className="h-12 w-full rounded-lg" />
          <Skeleton className="h-40 w-full rounded-xl" />
          <Skeleton className="h-12 w-full rounded-lg" />
          <Skeleton className="h-48 w-full rounded-xl" />
          <Skeleton className="h-16 w-full rounded-xl" />
        </div>
      )}>
      <div className="space-y-4">
      {/* 取得そのものの失敗は横幅の場所に出す（再確認つき）。一覧の場所には「表示できない」 */}
      {firstLoadFailed && <LoadCheckFailed onRetry={() => void load()} testId="counter-devices-load-failed" />}

      {/* 🔴 使えない状態なら、黙って発行だけ失敗させずに画面が言う
          （`degrade-silently-is-a-lie-on-screen` の教訓） */}
      {/* 最高指示 111: 設定の欠けは常駐の告知。上の LoadGate の中なので出るのは一度目の描画だけ（値は後端の環境変数で、
          以後の再読込で変わらない）。浮かせると下の一覧を覆い続けるので流れに置く */}
      {pepperConfigured === false && (
        <Alert data-no-jump="initial" variant="warning" data-testid="counter-pepper-missing">
          {t('counterDevice.pepperMissing')}
        </Alert>
      )}

      {/* 🔴 いま効いている秒数（2026-09-18）。**環境変数でしか動かせないのに、
          いま何秒なのかが画面のどこにも出ていなかった** —— 3 台の iPad が現に動いている状態で
          現場が「なぜ離線と出る」「なぜ客が書き終える前に切れた」と聞いても、
          サーバの `.env` を読める人にしか答えられなかった。
          ⚠️ 判断は `utils/counterTimings.ts` が持つ（この JSX には条件を書かない）。
          ⚠️ 古い後端は `timings` を返さない（Jackson `non_null`）。**0 秒と読み替えず節ごと隠す**。 */}
      {timings && (
        <Card data-testid="counter-timings">
          <div className="p-4 space-y-3">
            <p className="font-bold">{t('counterDevice.timing.title')}</p>
            <dl className="space-y-2">
              {describeCounterTimings(timings).map((row) => (
                <div key={row.key} className="flex flex-wrap items-baseline gap-x-2" data-testid={`counter-timing-${row.key}`}>
                  <dt className="font-medium text-content">{t(row.labelKey)}</dt>
                  <dd className="font-bold tabular-nums">
                    {row.editable ? (
                      /* 大王 2026-09-26「默认3分钟，后台可调节」（V121）。判断（1〜60）は parseIdleMinutesInput */
                      <span className="inline-flex flex-wrap items-center gap-2">
                        {/* ⚠️ Input は外側が w-full —— 幅を決める器で包まないと単位と保存が次の行へ落ちる */}
                        <span className="block w-24 shrink-0">
                          <Input
                            type="text"
                            inputMode="numeric"
                            aria-label={t(row.labelKey)}
                            className="text-right"
                            value={idleDraft ?? String(row.value)}
                            onChange={(e) => setIdleDraft(e.target.value)}
                            data-testid="counter-idle-minutes-input"
                          />
                        </span>
                        <span className="text-3xs font-normal text-content-secondary">{t(row.unitKey)}</span>
                        <Button
                          size="sm"
                          disabled={savingIdle || idleDraft === null || parseIdleMinutesInput(idleDraft) === null}
                          onClick={() => void saveIdleMinutes()}
                          data-testid="counter-idle-minutes-save"
                        >
                          {t('counterDevice.timing.save')}
                        </Button>
                        {idleDraft !== null && parseIdleMinutesInput(idleDraft) === null && (
                          <span className="text-3xs font-normal text-red-600">{t('counterDevice.timing.invalid')}</span>
                        )}
                      </span>
                    ) : (
                      <>
                        {row.value}
                        <span className="ml-0.5 text-3xs font-normal text-content-secondary">{t(row.unitKey)}</span>
                      </>
                    )}
                  </dd>
                  <dd className="basis-full text-3xs text-content-secondary">
                    {t(row.hintKey, { n: row.value })}
                  </dd>
                </div>
              ))}
            </dl>
            {/* 片方だけ動かしたつもりにさせない */}
            {longPollIsDerivedFromOffline(timings) && (
              <p className="text-3xs text-content-secondary" data-testid="counter-timing-derived">
                {t('counterDevice.timing.derived')}
              </p>
            )}
            <p className="text-3xs text-content-tertiary">{t('counterDevice.timing.note')}</p>
          </div>
        </Card>
      )}

      {/* 🔴 端末の登録は廃止（V123・BOARD #66）。恒久登録した端末は動かないので、発行の釦は出さない */}
      <Alert variant="info" data-testid="counter-devices-retired">
        <div className="flex flex-wrap items-center gap-3">
          <span>{t('counterDevice.retiredNote')}</span>
          <Link to={COUNTER_TODAY_PATH}
            className="inline-flex h-8 items-center rounded-lg bg-blue-600 px-3 text-sm font-bold text-white shadow-sm hover:bg-blue-700 max-md:min-h-touch">
            {t('counterDevice.goToday')}
          </Link>
        </div>
      </Alert>

      {/* 一覧 */}
      <Card>
        <div className="p-4">
          <h2 className="font-bold mb-3">{t('counterDevice.listTitle')}</h2>
          {loading && <p className="text-content-secondary">{t('ui.common.loading')}</p>}
          {!loading && loadFailed && devices.length === 0 && (
            <p className="text-content-secondary" data-testid="counter-device-load-failed">{t('ui.loadGate.failed')}</p>
          )}
          {!loading && !loadFailed && devices.length === 0 && (
            <p className="text-content-secondary" data-testid="counter-device-empty">
              {t('counterDevice.empty')}
            </p>
          )}
          {!loading && devices.length > 0 && (
            <ul className="divide-y divide-line" data-testid="counter-device-list">
              {devices.map((d) => {
                const usable = isCounterDeviceUsable(d);
                return (
                  <li key={d.id} className="py-3 flex flex-wrap items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="font-bold truncate">
                        {d.deviceName}
                        {defaultId === d.id && (
                          <span className="ml-2 text-xs rounded bg-blue-600 px-2 py-0.5 text-white">
                            {t('counterDevice.isDefault')}
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-content-secondary">
                        {t(`counterDevice.kind.${d.kind ?? 'PRIMARY'}` as never)}
                        {' · '}
                        {usable
                          ? t('counterDevice.statusActive')
                          : t('counterDevice.statusUnusable')}
                        {d.lastSeenAt && ` · ${t('counterDevice.lastSeen', { at: d.lastSeenAt })}`}
                      </p>
                      {/* 🔴 音が鳴らない端末を<b>係員に</b>知らせる（⑩・2026-09-17）。
                          客の画面から「音の準備」の釦を外した代わりの告知先。
                          判断は純関数（`counterSoundNotArmed`）—— JSX に条件を書かない。 */}
                      {counterSoundNotArmed(d.agentNote) && (
                        <p className="text-xs font-bold text-amber-700 dark:text-amber-400"
                           data-testid={`counter-device-sound-${d.id}`}>
                          {t('counterDevice.soundNotArmed')}
                        </p>
                      )}
                      {/* 🔴 いま何が押さえているか＋強制解放（BOARD #41・ADMIN）。判断は resolveOccupancyFace */}
                      <CounterDeviceOccupancy deviceId={d.id} />
                    </div>
                    {usable && defaultId !== d.id && (
                      <Button variant="secondary" onClick={() => chooseDefault(d)}>
                        {t('counterDevice.setDefault')}
                      </Button>
                    )}
                    {usable && (
                      <Button variant="secondary" onClick={() => reloadNow(d)}
                              data-testid={`counter-device-reload-${d.id}`}>
                        {t('counterDevice.reloadNow')}
                      </Button>
                    )}
                    {usable && (
                      <Button variant="danger" onClick={() => setAsking({ kind: 'revoke', device: d })}>
                        {t('counterDevice.revoke')}
                      </Button>
                    )}
                    {canDeleteCounterDevice(d) && (
                      <Button variant="danger" onClick={() => setAsking({ kind: 'delete', device: d })}
                              data-testid={`counter-device-delete-${d.id}`}>
                        {t('counterDevice.delete')}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-3 text-xs text-content-secondary">
            {t('counterDevice.defaultHint', { key: DEFAULT_DEVICE_KEY })}
          </p>
        </div>
      </Card>

      {/* 署名到着の音（大王 2026-09-26: 鳴らす・ここで消せる）。この PC だけの設定 */}
      <Card data-testid="counter-arrival-chime">
        <label htmlFor="counter-arrival-chime" className="flex items-start gap-3 cursor-pointer" aria-label={t('ipadJump.chime.label')}>
          <Switch id="counter-arrival-chime" checked={chimeOn} ariaLabel={t('ipadJump.chime.label')}
            onChange={(on) => { saveChimeEnabled(on); setChimeOn(on); }} />
          <span>
            <span className="block font-medium text-content">{t('ipadJump.chime.label')}</span>
            <span className="block text-sm text-content-secondary">{t('ipadJump.chime.hint')}</span>
          </span>
        </label>
      </Card>

      {/* 受付（買取）の伝票を刷る時機（全店で 1 つ・大王 2026-11-24）。自動印刷の PC も手で刷る PC もこの時機に従う */}
      <CounterPrintTriggerCard />

      {/* 🔴 代理打印は止めている（大王 2026-10-10・utils/agentPrintSwitch）。切替を出すと「ON にしたのに刷れない」が戻る */}
      {AGENT_PRINT_AVAILABLE && (
        <Card data-testid="counter-auto-print">
          <label htmlFor="counter-auto-print" className="flex items-start gap-3 cursor-pointer" aria-label={t('ipadJump.autoPrint.label')}>
            <Switch id="counter-auto-print" checked={autoPrintOn} ariaLabel={t('ipadJump.autoPrint.label')}
              onChange={(on) => {
                if (!saveAutoPrintEnabled(on)) toast.error(t('ipadJump.autoPrint.saveFailed'));
              }} />
            <span>
              <span className="block font-medium text-content">{t('ipadJump.autoPrint.label')}</span>
              <span className="block text-sm text-content-secondary">{t('ipadJump.autoPrint.hint')}</span>
            </span>
          </label>
        </Card>
      )}

      {/* 🔴 宙に浮いた写しの拾い直し（2026-09-18）。受付端末と同じ区画に置くのは、
          カウンターの運用を一箇所にまとめるため（大王裁定）。
          ⚠️ 判断は後端と `utils/strandedIntake.ts` が持つ —— この JSX には条件を書かない */}
      <StrandedIntakePanel />
      <ConfirmDialog
        open={asking !== null}
        variant="warning"
        busy={askBusy}
        title={asking?.kind === 'delete' ? t('counterDevice.delete') : t('counterDevice.revoke')}
        message={asking
          ? t(asking.kind === 'delete' ? 'counterDevice.deleteConfirm' : 'counterDevice.revokeConfirm', { name: asking.device.deviceName ?? '' })
          : ''}
        confirmText={asking?.kind === 'delete' ? t('counterDevice.delete') : t('counterDevice.revoke')}
        onCancel={() => { if (!askBusy) setAsking(null); }}
        onConfirm={() => {
          if (!asking) return;
          const { kind, device } = asking;
          setAskBusy(true);
          void (kind === 'delete' ? remove(device) : revoke(device)).finally(() => { setAskBusy(false); setAsking(null); });
        }}
      />
      </div>
      </LoadGate>
    </div>
  );
}
