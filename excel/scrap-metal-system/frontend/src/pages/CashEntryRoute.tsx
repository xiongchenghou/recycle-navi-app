import { Navigate, useLocation } from 'react-router-dom';
import DailyCashSettlementPage from './DailyCashSettlementPage';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isCalendarDate(value: string | null): value is string {
  if (value === null) return false;
  const match = ISO_DATE.exec(value);
  if (match === null) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;

  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= daysInMonth[month - 1];
}

/**
 * `/cash` is the live daily-work entry. Historical links from the legacy cash
 * screen are kept useful by moving a valid dated request to the read-only ledger.
 *
 * 2026-09-02: 大王の裁定で V71 三勘定（CashWorkspacePage）はメニュー・ルートから外し、
 * 代わりに DailyCashSettlementPage（現金日結、V71とは無関係の独立ページ）を出す。
 * CashWorkspacePage 自体のコードとDBは削除しない（撤去=撑掉であって削除ではない）。
 */
export default function CashEntryRoute() {
  const location = useLocation();
  const date = new URLSearchParams(location.search).get('date');

  if (isCalendarDate(date)) {
    return <Navigate replace to={`/ledger?date=${date}`} />;
  }

  return <DailyCashSettlementPage />;
}
