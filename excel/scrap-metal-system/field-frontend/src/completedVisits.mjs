import { formatPlateNumber } from './plateNumber.mjs';

export function completedVisits(visits, {today,yesterday,period='today',from='',to='',query=''}) {
  return visits.filter(visit => {
    if (visit.status !== '現場完了') return false;
    const date = visit.completedDate;
    const inPeriod = period === 'all' || period === 'today' && date === today ||
      period === 'yesterday' && date === yesterday ||
      period === 'range' && from && to && date >= from && date <= to;
    const plate = visit.plate;
    return inPeriod && (!query || [plate.region,plate.kind,plate.kana,plate.number,formatPlateNumber(plate.number)].join(' ').includes(query));
  });
}
