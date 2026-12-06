export const plateDetailFields = [
  {key:'region', label:'地名'},
  {key:'kind', label:'分類番号'},
  {key:'kana', label:'かな'},
];

// Presence only: entered data is not proof of a verified plate or customer.
export function missingPlateFields(plate = {}) {
  return plateDetailFields.filter(({key}) => !String(plate[key] ?? '').trim());
}

// Detail reminder (C-Detail / C-S6): one missing field opens its picker, several open the details page.
export function plateReminder(plate = {}) {
  const missing = missingPlateFields(plate);
  if (!missing.length) return null;
  if (missing.length === 1) return {field:missing[0].key, label:`${missing[0].label} を入力`, count:1};
  return {field:'details', label:'車牌を補足', count:missing.length};
}
