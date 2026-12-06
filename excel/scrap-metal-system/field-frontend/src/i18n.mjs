import { messages } from './messages.mjs';
export const allowedLocales = role => role === 'office' ? ['ja', 'zh'] : ['ja', 'zh', 'en', 'vi'];
export const effectiveLocale = (role, locale) => allowedLocales(role).includes(locale) ? locale : 'ja';

// Translation is a presentation-only operation. Unknown user-entered text is
// preserved; never translate a value before storing it or using it as a key.
export function translate(value, locale = 'ja') {
  if (typeof value !== 'string' || locale === 'ja') return value;
  const text = value.trim();
  if (!text) return value;
  const entry = messages[text];
  if (entry && Object.hasOwn(entry, locale)) return value.replace(text, entry[locale]);
  const render = (zh,en,vi) => ({zh,en,vi})[locale];
  const numberFailure = '番号を発行できません。入力は保持しています。';
  if(text.startsWith(numberFailure)) return `${translate(numberFailure,locale)} ${translate(text.slice(numberFailure.length),locale)}`.trim();
  const officeValue = text.match(/^(.+) (採用値|模擬単価)$/);
  if (officeValue) return `${translate(officeValue[1],locale)} ${translate(officeValue[2],locale)}`;
  const removal = text.match(/^(.+) を削除(しますか？)?$/);
  if (removal) { const name=translate(removal[1],locale); return removal[2] ? render(`确认删除${name}？`,`Delete ${name}?`,`Xóa ${name}?`) : render(`删除${name}`,`Delete ${name}`,`Xóa ${name}`); }
  const voidLabel = text.match(/^(.+) の来場を取り消す$/);
  if (voidLabel) return render(`作废车号 ${voidLabel[1]} 的来场`,`Void visit for ${voidLabel[1]}`,`Hủy lượt xe có biển số ${voidLabel[1]}`);
  const deletion = text.match(/^この品目の計量 (\d+) 件を明細から削除します。元の記録は削除履歴に残します。$/);
  if (deletion) return render(`将从明细删除本品目的 ${deletion[1]} 次计量，原记录保留在删除历史中。`,`Remove this item's ${deletion[1]} readings from the details. Originals remain in deletion history.`,`Xóa ${deletion[1]} lần cân của mặt hàng này khỏi chi tiết. Giữ bản gốc trong lịch sử xóa.`);
  const readings=text.match(/^今回の来場 · (\d+) 件の計量$/);
  if(readings) return render(`本次来场 · ${readings[1]} 次计量`,`This visit · ${readings[1]} readings`,`Lượt xe này · ${readings[1]} lần cân`);
  const unprinted = text.match(/^(SLIP-\d+) の印刷がまだです$/);
  if (unprinted) return render(`${unprinted[1]} 尚未打印`,`${unprinted[1]} has not been printed yet`,`${unprinted[1]} chưa được in`);
  const alreadyPaid = text.match(/^(SLIP-\d+) は付款済みです$/);
  if (alreadyPaid) return render(`${alreadyPaid[1]} 已付款`,`${alreadyPaid[1]} has already been paid`,`${alreadyPaid[1]} đã được thanh toán`);
  const overflow = text.match(/^あと (\d+) 品目が正式単に入っていません。「同名義の追加単」で分けてください。$/);
  if (overflow) return render(`还有 ${overflow[1]} 个品目没有放进正式单据。请用「同名义追加单」拆分。`,`${overflow[1]} more items are not on a formal slip. Split them with “Same-name supplement slip”.`,`Còn ${overflow[1]} mặt hàng chưa có trong phiếu chính thức. Hãy tách bằng “Phiếu bổ sung cùng tên”.`);
  const applyPlate = text.match(/^選んだ車牌を この来場（来場 (\d+) 番）に反映します。$/);
  if (applyPlate) return render(`所选车牌将应用到此来场（来场 ${applyPlate[1]} 号）。`,`The chosen plate will be applied to this visit (Visit ${applyPlate[1]}).`,`Biển số đã chọn sẽ áp dụng cho lượt xe này (Lượt xe ${applyPlate[1]}).`);
  const visit = text.match(/^来場\s+(\d+)\s+番(.*)$/s);
  if (visit) return `${translate('来場',locale)} ${visit[1]}${locale==='zh'?' 号':''}${translate(visit[2],locale)}`;
  // H2-Quick return pill / note (returnPoint.mjs). Numbers and item names stay; the name is translated as a catalog label.
  const back = text.match(/^来場 (\d+) (の計量|の品目選び|の修正|の車両情報|の大秤|)に戻る$/);
  if (back) {
    const n=back[1];
    return ({'の計量':render(`返回来场 ${n} 的计量`,`Back to weighing, visit ${n}`,`Quay lại cân lượt xe ${n}`),
      'の品目選び':render(`返回来场 ${n} 的品目选择`,`Back to choosing items, visit ${n}`,`Quay lại chọn mặt hàng, lượt xe ${n}`),
      'の修正':render(`返回来场 ${n} 的修改`,`Back to the correction, visit ${n}`,`Quay lại sửa, lượt xe ${n}`),
      'の車両情報':render(`返回来场 ${n} 的车辆信息`,`Back to vehicle details, visit ${n}`,`Quay lại thông tin xe, lượt xe ${n}`),
      'の大秤':render(`返回来场 ${n} 的大秤`,`Back to the truck scale, visit ${n}`,`Quay lại bàn cân lớn, lượt xe ${n}`),
      '':render(`返回来场 ${n}`,`Back to visit ${n}`,`Quay lại lượt xe ${n}`)})[back[2]];
  }
  const halfTyped = text.match(/^来場 (\d+) の (\d+) 回目 ([\d.]+) (\S+) は、入れかけのまま残っています$/);
  if (halfTyped) { const [,n,r,w,u]=halfTyped,unit=translate(u,locale); return render(`来场 ${n} 第 ${r} 次的 ${w} ${unit} 尚未记录，已原样保留`,`Visit ${n}, reading ${r}: ${w} ${unit} is kept as typed, not yet recorded`,`Lượt xe ${n}, lần cân ${r}: ${w} ${unit} vẫn được giữ nguyên, chưa ghi`); }
  // 大秤 (task-22): the S3-Big-Sequence note names the load the empty weighing will close.
  const emptyNote = text.match(/^「空車で終わる」を押すと、最後の計量を入れる画面が開きます。入力した重量が空車重量になり、荷下ろし (\d+) が確定して計量を終了します。$/);
  if (emptyNote) { const n=emptyNote[1]; return render(`按「空车结束」会打开最后一次称重的画面。输入的重量即为空车重量，卸货 ${n} 随之确定，称重结束。`,`“Finish with empty truck” opens the last weighing. The weight you enter becomes the empty weight, drop-off ${n} is fixed and the weighing ends.`,`“Kết thúc bằng xe rỗng” mở màn hình lần cân cuối. Khối lượng nhập vào là trọng lượng xe rỗng, lần dỡ hàng ${n} được chốt và việc cân kết thúc.`); }
  const kept = text.match(/^来場 (\d+) の入力は、途中のまま残っています$/);
  if (kept) return render(`来场 ${kept[1]} 的输入已原样保留`,`Visit ${kept[1]}: what you were entering is kept as it was`,`Lượt xe ${kept[1]}: phần đang nhập vẫn được giữ nguyên`);
  // Delimited status/identity descriptions contain independent UI messages.
  for (const delimiter of ['：', ' · ', '\n']) {
    if (text.includes(delimiter)) return value.split(delimiter).map(part=>translate(part,locale)).join(delimiter === '：' && locale !== 'zh' ? ': ' : delimiter);
  }
  // 「N 回目」 is an ordinal — the N-th weighing (fix round 1, M-3): 第 N 次 / Reading N / Lần thứ N, never a count.
  const nth = text.match(/^(\d+)\s*回目$/);
  if (nth) return render(`第 ${nth[1]} 次`,`Reading ${nth[1]}`,`Lần thứ ${nth[1]}`);
  const count = text.match(/^(\d+)\s*(品目|件|回目|項目)$/);
  if (count) return `${count[1]} ${translate(count[2],locale)}`;
  // 大秤 board line: 「N 回目まで」= weighings recorded so far (bigScale.mjs).
  const untilNth = text.match(/^(\d+) 回目まで$/);
  if (untilNth) return render(`到第 ${untilNth[1]} 次`,`Up to reading ${untilNth[1]}`,`Đến lần cân ${untilNth[1]}`);
  const nthOf = text.match(/^(.+) (\d+) 回目$/);
  if (nthOf) { const name=translate(nthOf[1],locale),n=nthOf[2]; return render(`${name} 第 ${n} 次`,`${name}, reading ${n}`,`${name} lần thứ ${n}`); }
  const numbered = text.match(/^(荷下ろし|計量) (\d+)$/);
  if (numbered) { const n=numbered[2]; return numbered[1]==='計量' ? render(`称重 ${n}`,`Weighing ${n}`,`Lần cân ${n}`) : render(`卸货 ${n}`,`Drop-off ${n}`,`Dỡ hàng ${n}`); }
  const amount = text.match(/^([\d.,]+) (kg|本)$/);
  if (amount) return `${amount[1]} ${translate(amount[2],locale)}`;
  const total = text.match(/^(\d+) 回の合計$/);
  if (total) return ({zh:`${total[1]} 次合计`,en:`Total of ${total[1]} readings`,vi:`Tổng ${total[1]} lần cân`})[locale];
  // Only recognized preset combinations are translated; arbitrary notes stay raw.
  if(text.includes('・')&&text.split('・').every(part=>messages[part]?.[locale])) return text.split('・').map(part=>translate(part,locale)).join(' · ');
  return value;
}
