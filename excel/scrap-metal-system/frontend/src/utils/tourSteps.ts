import type { Step } from 'react-joyride';
import type { I18nContextValue } from '../i18n/LanguageProvider';

/** Stable selectors refer only to existing controls, never business actions. */
export const tourDefinitions = [
  { id: 'tabs', selector: '[data-tour="tab-add"]', placement: 'bottom-start' },
  { id: 'plate', selector: '[data-tour="plate-no"]', placement: 'bottom' },
  { id: 'customer', selector: '[data-tour="customer-name"]', placement: 'bottom-start' },
  { id: 'product', selector: '[data-tour="product-name"], [data-entry-row="0"][data-entry-field="productName"]', placement: 'bottom' },
  { id: 'gross', selector: '[data-tour="gross-weight"], [data-entry-row="0"][data-entry-field="grossWeight"]', placement: 'bottom' },
  { id: 'tare', selector: '[data-tour="empty-weight"], [data-entry-row="0"][data-entry-field="emptyWeight"]', placement: 'bottom' },
  { id: 'dust', selector: '[data-tour="dust-rate"], [data-entry-row="0"][data-entry-field="dustRate"]', placement: 'bottom' },
  { id: 'deduction', selector: '[data-tour="weight-deduction"], [data-entry-row="0"][data-entry-field="weightDeduction"]', placement: 'bottom' },
  { id: 'total', selector: '[data-tour="total-amount"]', placement: 'top' },
  { id: 'execute', selector: '[data-tour="btn-execute"]', placement: 'bottom' },
  { id: 'clear', selector: '[data-tour="btn-save-clear"]', placement: 'bottom' },
] as const;

export const TOUR_STEP_COUNT = tourDefinitions.length;

function isVisible(element: HTMLElement): boolean {
  return element.getClientRects().length > 0
    && getComputedStyle(element).visibility !== 'hidden'
    && !element.closest('[hidden], [inert], [aria-hidden="true"]');
}

/** Desktop and mobile can mount duplicates; never point at a hidden order. */
export function findVisibleTourTarget(selector: string): HTMLElement | null {
  return [...document.querySelectorAll<HTMLElement>(selector)].find(isVisible) ?? null;
}

export function findTourTarget(index: number): HTMLElement | null {
  const definition = tourDefinitions[index];
  return definition ? findVisibleTourTarget(definition.selector) : null;
}

/** Only expand view state. No input, product selection, clear, save or new tab. */
export function revealTourTarget(index: number): void {
  if (index < 3 || index > 7 || findTourTarget(index)) return;
  const mobileLines = findVisibleTourTarget('.entry-form__mobile-lines');
  if (!mobileLines) return;
  const firstRow = mobileLines.querySelector<HTMLElement>('[id^="mobile-item-"]');
  if (!firstRow) return;
  const expand = firstRow.querySelector<HTMLButtonElement>(':scope > .mobile-entry-summary, :scope > .mobile-entry-add');
  if (expand && isVisible(expand) && !expand.disabled) {
    expand.click();
    return; // React mounts the fields before the next bounded lookup.
  }
  if (index < 5) return;
  const details = firstRow.querySelector<HTMLButtonElement>('[data-mobile-editor="0"] button[aria-expanded="false"]');
  if (details && isVisible(details) && !details.disabled) details.click();
}

export function createTourSteps(t: I18nContextValue['t'], mobile: boolean): Step[] {
  return tourDefinitions.map((definition, index) => ({
    target: () => findTourTarget(index),
    title: t(`tour.${definition.id}.title`),
    content: t(mobile && definition.id === 'product' ? 'tour.product.mobile' : `tour.${definition.id}.content`),
    placement: definition.placement,
    skipBeacon: true,
  }));
}
