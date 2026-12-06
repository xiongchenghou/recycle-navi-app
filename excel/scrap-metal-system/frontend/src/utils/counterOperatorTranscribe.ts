import type { TranslationKey } from '../i18n/types';
import { formatJapanesePhone } from './japanesePhone';

/**
 * 「我们代为输入」（大王 2026-10-07）: 身分証を出せない客の申告を、操作員が PC で転記して iPad へ渡す。
 *
 * <p>🔴 <b>判断はここ 1 か所</b>（この画面には描画テストが薄いので純関数へ出す）。後端
 * `CounterManualDeclarationService.transcribe` も同じ範囲を<b>別に</b>検証する —— 前端が通っても後端が断る形が正で、
 * 逆（後端が通して前端が弾く）は無い。範囲は後端と揃える（氏名 100・住所 300・電話 9〜15 桁・年齢 1〜120）。</p>
 */
export type OperatorTranscribeKind = 'INDIVIDUAL' | 'SOLE_PROPRIETOR';

export interface OperatorTranscribeForm {
  name: string;
  address: string;
  phone: string;
  age: string;
  registrationKind: OperatorTranscribeKind;
}

export type OperatorTranscribeField = 'name' | 'address' | 'phone' | 'age';

export interface OperatorTranscribeBody {
  name: string;
  address: string;
  phone: string;
  age: string;
  registrationKind: OperatorTranscribeKind;
}

export const OPERATOR_TRANSCRIBE_LIMITS = { name: 100, address: 300, ageMin: 1, ageMax: 120, phoneMinDigits: 9, phoneMaxDigits: 15 } as const;

export const EMPTY_OPERATOR_TRANSCRIBE_FORM: OperatorTranscribeForm = {
  name: '', address: '', phone: '', age: '', registrationKind: 'INDIVIDUAL',
};

const toHalfWidthDigits = (value: string) => value.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

/** 全角の数字・ハイフンを半角へ寄せて余白を落とした電話の数字だけの長さ */
function phoneDigits(value: string): string {
  return toHalfWidthDigits(value).replace(/[^0-9]/g, '');
}

export type OperatorTranscribeCheck =
  | { ok: true; body: OperatorTranscribeBody }
  | { ok: false; errors: Partial<Record<OperatorTranscribeField, TranslationKey>> };

export function checkOperatorTranscribe(form: OperatorTranscribeForm): OperatorTranscribeCheck {
  const errors: Partial<Record<OperatorTranscribeField, TranslationKey>> = {};
  const name = form.name.trim();
  const address = form.address.trim();
  if (name === '') errors.name = 'counterOperatorInput.error.name';
  else if (name.length > OPERATOR_TRANSCRIBE_LIMITS.name) errors.name = 'counterOperatorInput.error.nameLong';
  if (address === '') errors.address = 'counterOperatorInput.error.address';
  else if (address.length > OPERATOR_TRANSCRIBE_LIMITS.address) errors.address = 'counterOperatorInput.error.addressLong';
  const digits = phoneDigits(form.phone);
  if (digits.length < OPERATOR_TRANSCRIBE_LIMITS.phoneMinDigits || digits.length > OPERATOR_TRANSCRIBE_LIMITS.phoneMaxDigits)
    errors.phone = 'counterOperatorInput.error.phone';
  const ageText = toHalfWidthDigits(form.age).trim();
  const age = /^[0-9]{1,3}$/.test(ageText) ? Number(ageText) : NaN;
  if (!(age >= OPERATOR_TRANSCRIBE_LIMITS.ageMin && age <= OPERATOR_TRANSCRIBE_LIMITS.ageMax)) errors.age = 'counterOperatorInput.error.age';
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    body: {
      name,
      address,
      // 保存する電話はハイフン入りに揃える（counterDeclared と同じ口径）。桁が想定外ならそのまま
      phone: formatJapanesePhone(toHalfWidthDigits(form.phone).replace(/\s/g, '')),
      age: String(age),
      registrationKind: form.registrationKind,
    },
  };
}

/** PC の受付条が「代理入力」の釦・状態を出すための、受付の読み。 */
export interface OperatorInputState {
  /** 操作員が「我们代为输入」を選んだ受付か（道は PC が持つ・後端が display に保持） */
  active: boolean;
  /** 転記を iPad へ渡し済みか（server の印が在る） */
  transcribed: boolean;
  operatorName?: string;
  at?: string;
  /** 渡し済みの値（再編集の初期値）。後端の submitted_json.declared から */
  form?: OperatorTranscribeForm;
}

function parseObject(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch { return null; }
}

export function readOperatorInputState(
  session: {
    displayJson?: string | null; submittedJson?: string | null; intakeId?: number | null; signedAt?: string | null; mode?: string; collectedAt?: string | null;
    /** 🔴 PC の受付行（SessionRow）は display を持たない。後端が明示するこの 2 つを先に読む（2026-10-10） */
    idExitRoute?: string | null; operatorTranscription?: unknown;
  } | null | undefined,
): OperatorInputState {
  const off: OperatorInputState = { active: false, transcribed: false };
  if (!session || session.mode === 'SALE' || session.intakeId != null || session.signedAt || session.collectedAt) return off;
  const display = parseObject(session.displayJson);
  const route = session.idExitRoute ?? display?.['idExitRoute'];
  if (route !== 'OPERATOR_INPUT') return off;
  const marker = session.operatorTranscription ?? display?.['operatorTranscription'];
  const transcribed = marker !== null && typeof marker === 'object' && typeof (marker as Record<string, unknown>)['version'] === 'string';
  if (!transcribed) return { active: true, transcribed: false };
  const m = marker as Record<string, unknown>;
  const declared = (parseObject(session.submittedJson)?.['declared'] ?? {}) as Record<string, unknown>;
  const str = (key: string) => (typeof declared[key] === 'string' ? (declared[key] as string) : '');
  return {
    active: true,
    transcribed: true,
    operatorName: typeof m['operatorName'] === 'string' ? (m['operatorName'] as string) : undefined,
    at: typeof m['at'] === 'string' ? (m['at'] as string) : undefined,
    form: {
      name: str('name'), address: str('address'), phone: str('phone'), age: str('age'),
      registrationKind: declared['registrationKind'] === 'SOLE_PROPRIETOR' ? 'SOLE_PROPRIETOR' : 'INDIVIDUAL',
    },
  };
}
