import { useCallback, useEffect, useState } from 'react';
import { fetchSlotPending, markSlotHanded } from '../../api/counterSlot';
import { useAuthStore } from '../../stores/useAuthStore';
import { useCounterDeviceStore } from '../../stores/useCounterDeviceStore';
import { slotPendingToPrize, type SlotPrizePending } from '../../utils/counterSlot';
import { SlotPrizeNotice } from './SlotPrizeNotice';

/** 当たりは客が明細を待っている間に出る。数秒の遅れは渡す人が気づけば足りる */
export const SLOT_PENDING_POLL_MS = 5_000;

/**
 * PC 右上の「スロットの当たり」を出し続ける常駐部品（規則 二・10-28「要递的都弹、渡した才消」・11-02 配線）。
 *
 * <p>置き場所は {@code CounterDeviceDriver} と同じ（{@code App} の Router・PinGate の外）—— 頁を移っても
 * 札が消えない。受付の回（営業・テスト）が開いている間だけ聞く。「渡した」はその行だけを消し、
 * 失敗したら次の読み直しでまた出る（渡し忘れを黙って消さない）。浮き層なので開単の画面を押さない（裁定 111）。</p>
 *
 * <p>スロットの開関が切れている間は 1 度も聞かない（2026-11-18・審計 05-polling P3-1）。切る前に出ていた札は
 * 「渡した」を押すまで残す。</p>
 */
export default function SlotPrizeDriver() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const counterOpen = useCounterDeviceStore((s) => s.liveOpen === true || s.testOpen);
  // 開関が切れている間（裁定 243・11-08 当面全停）は聞かない。判らない（null）間は今までどおり聞く。
  // 開関は「今日の受付」の 10 秒ごとの問いに載って来るので、入れ直せば遅くとも 10 秒後から聞き始める
  const slotOn = useCounterDeviceStore((s) => s.slotOn);
  const [items, setItems] = useState<SlotPrizePending[]>([]);
  const listening = isAuthenticated && counterOpen;
  const polling = listening && slotOn !== false;

  useEffect(() => {
    if (!polling) return;
    let alive = true;
    const read = () => {
      fetchSlotPending()
        .then((rows) => { if (alive) setItems(rows.map(slotPendingToPrize)); })
        .catch(() => { /* 次の読み直しまで今の札のまま */ });
    };
    read();
    const timer = window.setInterval(read, SLOT_PENDING_POLL_MS);
    return () => { alive = false; window.clearInterval(timer); };
  }, [polling]);

  const onHanded = useCallback((id: SlotPrizePending['id']) => {
    setItems((now) => now.filter((p) => p.id !== id));
    void markSlotHanded(Number(id)).catch(() => { /* 次の読み直しでまた出る */ });
  }, []);

  if (!listening) return null;
  return <SlotPrizeNotice items={items} onHanded={onHanded} />;
}
