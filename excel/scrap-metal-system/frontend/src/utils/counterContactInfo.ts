import type { CounterContactCorrectionBody, CounterContactFields, CounterContactView } from '../api/counter';

/**
 * 受付の「客户资料」弹窗（⑦）の判断。弹窗の初期値は「訂正層 → 客の申告 → 主档」の順。
 * 保存で送るのは主档と違う項目だけ（expected は弹窗が開いた時点の主档）。
 */
export interface ContactForm { name: string; address: string; phone: string }

const norm = (v: string | null | undefined) => (v ?? '').trim();

export function initialContactForm(view: CounterContactView): ContactForm {
  const pick = (k: keyof CounterContactFields) =>
    norm(view.correction?.fields?.[k]) || norm(view.declared?.[k]) || norm(view.master?.[k]);
  return { name: pick('name'), address: pick('address'), phone: pick('phone') };
}

export type ContactProblem = 'name' | 'address' | 'phone' | null;

export function contactProblem(form: ContactForm): ContactProblem {
  if (norm(form.name) === '') return 'name';
  if (norm(form.address) === '') return 'address';
  if (norm(form.phone) !== '' && !/^[0-9+()\-\s\u3000\uFF0D\u30FC]+$/.test(norm(form.phone))) return 'phone';
  return null;
}

/** 主档と違う項目だけ。何も違わなければ null（保存する意味が無い） */
export function buildContactCorrection(view: CounterContactView, form: ContactForm): CounterContactCorrectionBody | null {
  const m = view.master ?? {};
  const body: CounterContactCorrectionBody = {
    expectedName: norm(m.name), expectedAddress: norm(m.address), expectedPhone: norm(m.phone),
  };
  let changed = false;
  if (norm(form.name) !== norm(m.name)) { body.name = norm(form.name); changed = true; }
  if (norm(form.address) !== norm(m.address)) { body.address = norm(form.address); changed = true; }
  if (norm(form.phone) !== '' && norm(form.phone) !== norm(m.phone)) { body.phone = norm(form.phone); changed = true; }
  return changed ? body : null;
}
