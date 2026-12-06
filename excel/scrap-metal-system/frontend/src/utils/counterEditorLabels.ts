import type { TranslationKey } from '../i18n/types';
import type { CounterProfileEditableKind } from './counterFlow';

/** 個人・法人来店者とも、編集するのは本人の資料だけ。 */
export function profileEditorLabels(editing: CounterProfileEditableKind): { titleKey: TranslationKey; placeholderKey?: TranslationKey } {
  switch (editing) {
    case 'name': return { titleKey: 'counterTablet.name.label', placeholderKey: 'counterTablet.name.placeholder' };
    case 'address': return { titleKey: 'counterTablet.address.label' };
    default: return { titleKey: 'counterTablet.age.label', placeholderKey: 'counterTablet.age.placeholder' };
  }
}
