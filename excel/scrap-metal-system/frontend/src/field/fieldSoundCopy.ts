/**
 * 外場「⋯ → 音の設定」の文言（日・中・EN・VI）。出どころは D 草稿 KhBhxsTwDTxJV5ApcJZmxm の音の設定。
 * fieldCopy.ts とは別の字典（手袋版は 3 窓が並行で書くため、fieldCopy.ts は 2.3 だけが触る・2.0 11-11 分工）。
 * 🔴 中・英・越は D の起草。母語の人が DT3 で試しながら直す（11-08 卡答「中文翻译由中国员工试用时反馈」）。
 */
import type { FieldLang } from './fieldCopy';

export type FieldSoundCopy = {
  /** ⋯ の項目名 */
  menuItem: string;
  title: string;
  key: string;
  save: string;
  warn: string;
  /** 警告の音の行の右に出す「消せません」 */
  warnNote: string;
  on: string;
  off: string;
  close: string;
};

export const FIELD_SOUND_COPY: Record<FieldLang, FieldSoundCopy> = {
  ja: { menuItem: '音の設定', title: '音の設定', key: '押した音', save: '保存の音', warn: '警告の音', warnNote: '消せません', on: 'オン', off: 'オフ', close: '閉じる' },
  zh: { menuItem: '声音设置', title: '声音设置', key: '按键音', save: '保存音', warn: '警告音', warnNote: '不能关', on: '开', off: '关', close: '关闭' },
  en: { menuItem: 'Sounds', title: 'Sounds', key: 'Key sound', save: 'Save sound', warn: 'Warning sound', warnNote: 'Always on', on: 'On', off: 'Off', close: 'Close' },
  vi: { menuItem: 'Âm thanh', title: 'Âm thanh', key: 'Tiếng phím', save: 'Tiếng lưu', warn: 'Tiếng cảnh báo', warnNote: 'Không tắt được', on: 'Bật', off: 'Tắt', close: 'Đóng' },
};
