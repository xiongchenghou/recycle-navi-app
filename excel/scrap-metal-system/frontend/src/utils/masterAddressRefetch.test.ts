import { describe, it, expect } from 'vitest';
import { masterAddressRefetchId } from './masterAddressRefetch';

describe('masterAddressRefetchId: 主档の住所を読み直すか', () => {
  it('客が付いていて控えも本次の住所も空なら読み直す（本番 No.104681）', () => {
    expect(masterAddressRefetchId({ customerId: 46858, customerAddress: null, transactionAddress: undefined })).toBe(46858);
    expect(masterAddressRefetchId({ customerId: 46858, customerAddress: undefined, transactionAddress: '' })).toBe(46858);
    expect(masterAddressRefetchId({ customerId: 46858, customerAddress: '  ', transactionAddress: null as unknown as undefined })).toBe(46858);
  });
  it('控えが在れば読まない', () => {
    expect(masterAddressRefetchId({ customerId: 1, customerAddress: '神奈川県厚木市', transactionAddress: undefined })).toBeNull();
  });
  it('本次の取引住所が在れば読まない（札はそちらを出す）', () => {
    expect(masterAddressRefetchId({ customerId: 1, customerAddress: null, transactionAddress: '神奈川県厚木市' })).toBeNull();
  });
  it('客が付いていなければ読まない', () => {
    expect(masterAddressRefetchId({ customerId: undefined, customerAddress: null, transactionAddress: undefined })).toBeNull();
    expect(masterAddressRefetchId(undefined)).toBeNull();
  });
});
