import { describe, expect, it } from 'vitest';
import type { CustomerContact } from '../types';
import { contactDocumentStatusKey } from './contactDocumentStatus';

const contact: CustomerContact = {
  id: 1, customerId: 7, name: '架空 担当', primary: false,
  createdAt: '2026-09-28T00:00:00', updatedAt: '2026-09-28T00:00:00',
};
describe('contactDocumentStatusKey', () => {
  it('保存済み証明書は名刺の出典がなくてもあり', () => {
    expect(contactDocumentStatusKey({ ...contact, hasIdDocument: true }))
      .toBe('counterContactPicker.hasIdDocument');
  });
  it('名刺の出典だけでは証明書ありにしない', () => {
    expect(contactDocumentStatusKey({ ...contact, hasIdDocument: false, ocrDocumentId: 80 }))
      .toBe('counterContactPicker.noIdDocument');
  });
  it('旧 API は有無を断定しない', () => {
    expect(contactDocumentStatusKey(contact)).toBe('counterContactPicker.idDocumentUnknown');
    expect(contactDocumentStatusKey({ ...contact, ocrDocumentId: 80 })).toBe('counterContactPicker.idDocumentUnknown');
  });
});
