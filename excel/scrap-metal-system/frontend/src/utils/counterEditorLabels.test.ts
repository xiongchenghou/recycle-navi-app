import { expect, it } from 'vitest';
import { profileEditorLabels } from './counterEditorLabels';
it('本人の姓名・住所・年齢の見出しだけを返す',()=>{
 expect(profileEditorLabels('name')).toEqual({titleKey:'counterTablet.name.label',placeholderKey:'counterTablet.name.placeholder'});
 expect(profileEditorLabels('address')).toEqual({titleKey:'counterTablet.address.label'});
 expect(profileEditorLabels('age')).toEqual({titleKey:'counterTablet.age.label',placeholderKey:'counterTablet.age.placeholder'});
});
