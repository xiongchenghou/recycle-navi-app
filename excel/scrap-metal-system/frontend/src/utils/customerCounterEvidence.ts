import type { Customer } from '../types';
import type { DocumentSide } from '../api/idDocuments';
import type { TranslationKey } from '../i18n';

/** 候補は認人しない。後端の事実を読むだけで、未取得を「無し」に変えない。 */
export function customerCounterEvidence(customer: Customer, testMode?: boolean | null): {
  documentKey: TranslationKey; phoneKey: TranslationKey; pathKey: TranslationKey;
  previewSide?: DocumentSide;
} {
  const facts = customer.counterEvidence;
  if (customer.corporate === true || facts?.requiresContact === true) {
    return { documentKey: 'ui.customerSearch.evidence.contactDocument',
      phoneKey: 'ui.customerSearch.evidence.contactPhone', pathKey: 'ui.customerSearch.evidence.contactPath' };
  }
  const documentKey = facts?.hasFrontImage === true ? 'ui.customerSearch.evidence.front'
    : facts?.hasBackImage === true ? 'ui.customerSearch.evidence.backOnly'
    : facts?.hasFrontImage === false && facts?.hasBackImage === false ? 'ui.customerSearch.evidence.noImage'
    : 'ui.customerSearch.evidence.documentUnknown';
  const phoneKey = facts?.phonePresent === true ? 'ui.customerSearch.evidence.phonePresent'
    : facts?.phonePresent === false ? 'ui.customerSearch.evidence.phoneMissing'
    : 'ui.customerSearch.evidence.phoneUnknown';
  const reusable = testMode === true ? facts?.reusableFrontTest
    : testMode === false ? facts?.reusableFrontLive
    : facts?.reusableFrontLive === facts?.reusableFrontTest ? facts?.reusableFrontLive : undefined;
  const pathKey = reusable === false ? 'ui.customerSearch.evidence.scanPath'
    : reusable !== true ? 'ui.customerSearch.evidence.pathUnknown'
    : facts?.phonePresent === false ? 'ui.customerSearch.evidence.phonePath'
    : facts?.phonePresent === true ? 'ui.customerSearch.evidence.confirmPath'
    : 'ui.customerSearch.evidence.profilePath';
  return { documentKey, phoneKey, pathKey,
    previewSide: facts?.hasFrontImage === true ? 'FRONT' : facts?.hasBackImage === true ? 'BACK' : undefined };
}
