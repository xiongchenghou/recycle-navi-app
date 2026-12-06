import type { CustomerContact } from '../types';

/** 旧 API の名刺参照を証件と誤認しない。未返却は「なし」とも断定しない。 */
export function contactDocumentStatusKey(contact: CustomerContact) {
  if (contact.hasIdDocument === true) return 'counterContactPicker.hasIdDocument';
  if (contact.hasIdDocument === false) return 'counterContactPicker.noIdDocument';
  return 'counterContactPicker.idDocumentUnknown';
}
