import { COUNTER_NO_ID_PC_TOAST_MS } from '../utils/counterNoIdNeeded';
import { shouldRestoreDetachedCustomer, type DetachedCustomer } from '../utils/detachedCustomerRestore';
import CounterStoredFrontStrip, { type StoredFrontPending } from './counter/CounterStoredFrontStrip';
import FinalAddressChip from './slip/FinalAddressChip';
import CounterFaceLookup from './counter/CounterFaceLookup';
import type { CounterFaceSearchCard } from '../api/counterFace';
import FloatingNotice from './ui/FloatingNotice';
import CounterIdentityChoice from './counter/CounterIdentityChoice';
import { storedFrontVehicle, sameStoredFrontVehicle, storedFrontPlateToFollow, type StoredFrontContext } from '../utils/counterStoredFront';
import { fieldNewPlateShown } from '../utils/fieldNewPlate';
import { reuseCounterManualDeclaration, followCounterStoredFrontPlate } from '../api/counter';
import SaleWholeTaxToggle from './SaleWholeTaxToggle';
import { oppositeUnitPrice } from '../utils/salePriceTax';
import { saleTaxHeader, wholeSaleTaxState } from '../utils/saleWholeTax';
import { formatYen } from '../utils/money';
import { COUNTER_PUSH_DETAILS_EVENT, type CounterPushDetailsRequest } from '../utils/counterDetailsGate';
import { Fragment, useState, useEffect, useCallback, useRef, useMemo, useId, useLayoutEffect, type CSSProperties } from 'react';
import { customerPatchFromPick } from '../utils/companyApply';
import { flushSync } from 'react-dom';
import SlipTypeBadge from './SlipTypeBadge';
import { counterBusyToastId, openCounterRecovery } from '../utils/counterRecovery';
import { COUNTER_RESTARTED_EVENT, type CounterRestartedEvent } from '../utils/counterRestartContext';
import { beginCounterTabOperation, rememberCounterTabSession, markCounterTabRestoreUnknown, completeCounterTabRestore } from '../utils/counterTabClose';
import SaleAccountingBadge from './SaleAccountingBadge';
import { saleAccountingFace } from '../utils/saleAccountingFace';
import { counterAttachTarget, counterIdentityMismatchVerifiedId, isCounterIdentityMismatch } from '../utils/counterAttach';
import { crumb } from '../utils/printBreadcrumbs';
import { shouldOfferVerifiedOtherExit, verifiedSwitchNoticeFor, type VerifiedOtherExit, type VerifiedSwitchNotice } from '../utils/counterVerifiedOtherExit';
import { awaitBounded } from '../utils/awaitBounded';
import { shouldWarnSignatureMissing } from '../utils/printSignatureWait';
import MobileEntryKeyboard from './MobileEntryKeyboard';
import '../styles/order-entry.css';
import '../styles/entry-compact.css';
import '../styles/locked-customer.css';
import '../styles/print-cue.css';
import '../styles/entry-skins.css';
import { tradeStripAtTop } from '../utils/entryTradeStrip';
import { isRowActive } from '../utils/slipRowActive';
import { cellClickFocusTarget, focusCellInput } from '../utils/slipCellClickFocus';
import { vehicleGroupClickFocusTarget } from '../utils/vehicleGroupClickFocus';
import { focusQuietly, isQuietFocus } from '../utils/quietFocus';
import type { Product, Operator, Customer, SlipFormItem, SlipTabState, CreateSlipRequest, CreateSlipItemRequest, Slip, PriceTaxMode } from '../types';

import { useSlipTabStore, sumItemAmounts } from '../stores/useSlipTabStore';
import { usePrintCueStore } from '../stores/usePrintCueStore';
import { useContinuationLayout } from '../hooks/useContinuationLayout';
import { useCounterSlotDraftTotal } from '../hooks/useCounterSlotDraftTotal';
import { useFieldLiveClock } from '../hooks/useFieldLiveClock';
import { fieldRowClearable, fieldRowLive } from '../utils/fieldLiveRows';
import { fetchContinuationPlan } from '../api/slipContinuation';
import {
  ROWS_PER_SLIP, continuationSegments, groupSlipsOfTab, needsContinuationPlan, submittableRowIndexes,
  type ContinuationSegment, type GroupSlip,
  stampBasisTotal,
} from '../utils/slipContinuation';
import { enterRoute, rowHasAnyInput, tabAddsRow } from '../utils/entryEnterRoute';
import { lockedItemRowPlan } from '../utils/lockedItemRows';
import { LockedAddress, LockedNameplate, LockedPlate, LockedSeal, LockedSectionTitle } from './slip/LockedCustomerParts';
import { masterAddressRefetchId } from '../utils/masterAddressRefetch';
import { showFinalAddressLine, showStoredFrontStrip } from '../utils/lockedCustomerCard';
import { itemRowHasInput } from '../utils/slipItemRows';
import { ContinuationContextChangedError, ContinuationPrintedError, saveContinuationSlips } from '../utils/continuationSave';
import { newSplitPlan, splitBlockReason, upgradeTabSplit, splitLayout, tabSplitIssues, tabSplitSizes } from '../utils/slipSplit';
import { offSlipTotal } from '../utils/offSlipCharges';
import { SlipSplitBand } from './SlipSplitBand';
import { SlipSplitPrintCard } from './SlipSplitPrintCard';
import { splitGroupOf } from '../utils/slipSplit';
import { splitSameNext, nextSplitMember, splitChainHolds, splitHandoffReady, splitPrintCount, splitPrintPlan, splitRetryNeedsCancel, splitSignedReady, splitSignedTabs, splitSameTarget, SPLIT_SAME_MAX_TRIES, SPLIT_SAME_RETRY_MS, splitTurnOf, splitVisitTotalYen, splitWaitExpired } from '../utils/slipSplitTurn';
import { confirmSplitPlan, revertSplitPlan, runSplitMergeSame, type SplitResignOutcome } from '../utils/slipSplitReturn';
import { withoutVoidedSignature } from '../utils/splitVoidedSignature';
import SlipSplitBoard from './SlipSplitBoard';
import { ContinuationDividerRow, ContinuationFooter, ContinuationSubtotalRow } from './SlipContinuationRows';
import { useAuthStore } from '../stores/useAuthStore';
import HonninKakuninButton from './slip/HonninKakuninButton';
import SlipPhotoPanel from './slip/SlipPhotoPanel';
import FieldHandoverButton from './counter/FieldHandoverButton';
import TempWeighSlipButton from './slip/TempWeighSlipButton';
import SecondWeighWaitButton from './slip/SecondWeighWaitButton';
import PendingPlateNotice from './slip/PendingPlateNotice';
import DraftMovedOverlay from './slip/DraftMovedOverlay';
import { usePendingWeighStore } from '../stores/usePendingWeighStore';
import { canOfferPendingNotice, isWaitTab, pendingMatchesForPlate, rowRoundTag } from '../utils/secondWeigh';
import { checkWaitTab, markMovedIfSo, movedTitle, takePendingDraft } from '../utils/slipDraftSave';
import type { SlipDraft } from '../types';
import TempSlipReference from './slip/TempSlipReference';
import { customerApi } from '../api/customers';
import { slipCustomerApi, type PlateOwner, type SlipCustomerCorrectionResult } from '../api/slipCustomer';
import {
  companyVehicleState, correctedChipTime, correctionButtonState, itemsStarted, plateOwnerKey, plateOwnerQuery, slipFixTabPatch,
} from '../utils/slipCustomerInline';
import SlipCustomerCorrectionPanel from './slip/SlipCustomerCorrectionPanel';
import { CompanyVehicleBar, CompanyVehicleChip } from './slip/CompanyVehicleBar';
import { slipApi } from '../api/slips';
import { adoptServerSlipStatus } from '../utils/slipStatusRefresh';
import { useCustomerSearch } from '../hooks/useCustomerSearch';
import { useSearchFieldFocus } from '../hooks/useSearchFieldFocus';
import { useCustomerNameWidth } from '../hooks/useCustomerNameWidth';
import { billingRuleApi } from '../api/billingRules';
import type { BillingRule, CustomerContact, PlateHistoryCar } from '../types';
import ProductSelector from './ProductSelector';
import RemarkDropdown from './RemarkDropdown';
import AnchoredOverlay from './common/AnchoredOverlay';
import {
  filterWeight, normalizeWeightBlur, filterDustRate, formatDustRateDisplay, filterUnitPrice, formatUnitPriceDisplay,
  filterAmountInput,
} from '../utils/numberInput';
import { derivePriceFromAmount, priceToInputString } from '../utils/priceFromAmount';
import { DEFAULT_TAX_RATE, roundAdjustmentAmount } from '../utils/calculation';
import { formatRowKg } from '../utils/slipWeightDisplay';
import { calcDustRateFromDeduction } from '../utils/calculation';
import { fitFinancialColumnWidths, productNameGuaranteedWidth, scaledColumnWidths } from '../utils/slipItemColumns';
import { compactEntryUnit, entryColumnTotals, entryGrossTotals, entryItemUnit, entryQuantityTotals, entryTableUnit, withEntryUnit } from '../utils/slipEntryUnits';
import { entryTotalRowFace } from '../utils/entryTotalRow';
import {
  canSaveTab, getSlipOverflow, buildTabResetPatch, isSubmittableItem, countUnpricedItems, isUnpricedItem,
  getVisualState, getLockedStateFace, getLockedToolbarActions, getEditReturnMessage,
  confirmsSaleRecordState, isLockedVisualState, type TabVisualState,
} from '../utils/slipTabState';
import { STATE_COLORS, tabStatusTextColor } from './TabBar';
import { resolveSlipExit } from '../utils/slipExit';
import { canSkipSave, saveReachedSlip } from '../utils/slipSaveGate';
import { isUrgentSlipNote, resolveSlipNote, slipTotalEmphasisClass, requiresRevenueStamp, isCashPayment } from '../utils/slipNoteRow';
import RevenueStampNotice from './RevenueStampNotice';
import { GomiAddButton, OffSlipChargeRows, OffSlipSlotRow, addGomiLine } from './OffSlipChargeRows';
import { pinnedRightPx } from '../utils/slipPinnedColumns';
import { usePinShadow } from '../hooks/usePinShadow';
import { gomiPaperCutLine, offSlipAllowed, offSlipChargesForRequest, offSlipHandOver } from '../utils/offSlipCharges';
import { ORDER_SHORTCUT_EVENT } from '../utils/orderShortcuts';
import { offSlipChargeApi } from '../api/offSlipCharges';
import type { OffSlipChargeLine } from '../types';
import PrintResultDialog from './PrintResultDialog';
import { actualPayment, payBreakdown, stampDutyDeductible, handOverBox } from '../utils/slipCashAdjustments';
import PayBreakdownLine from './PayBreakdownLine';
import CashHandOverZone from './CashHandOverZone';
import {
  TEST_SLIP_NOT_SENT,
  visibleLockedActions,
  isReprintStatus,
  visibleActionOptions,
  reconcileActionFlags,
  isSaleSlipType,
  resolveSlipActionPresentation,
} from '../utils/slipActionOptions';
import { notificationSettingsApi } from '../api/notificationSettings';
import type { NotificationChannelStatusDto } from '../api/notificationSettings';
import { isManualAmountItem, isCopyTargetRow, findUnreasonableItems, productNameHintRow } from '../utils/slipItemManual';
import { entryFontPxForContainer } from '../utils/slipItemColumns';
import { buildProductPatchPure, isSaleDoubleDeduction, saleReferenceLabel, slipTypeSwitchItemPatch, slipTypeSwitchPriceKind, slipTypeSwitchPriceNotice, slipTypeSwitchKeepsSalePrice, slipTypeSwitchLatePrice, type SlipTypeSwitchPriceKind } from '../utils/productPatch';
import { discardServerDraft } from '../utils/serverDraft';
import { saveTabAsServerDraft } from '../utils/slipDraftSave';
import { newClientRequestKey } from '../utils/requestKey';
import { printSlipGroup } from '../utils/printPdf';
import { printViaAgent, AgentPrintError, agentPrintOutcomeUnknown } from '../utils/slipAgentPrint';
import type { SlipAgentPrintJob } from '../api/slips';
import { readAgentPrintJob, saveAgentPrintJob } from '../utils/slipAgentPrintRecovery';
import { autoPrintAlreadyAttempted, autoPrintIdentity, autoPrintRequestKey, claimAutoPrint, printAttemptIdentity, readAutoPrintEnabled } from '../utils/slipAutoPrint';
import { AGENT_PRINT_AVAILABLE } from '../utils/agentPrintSwitch';
import { counterAutoPrintPreparationDue, counterAutoPrintPreparationIdentity, counterAutoPrintRetriesAfterCollect } from '../utils/counterAutoPrintPreparation';
import { useAutoPrintEnabled } from '../hooks/useAutoPrintEnabled';
import { usePrintCue } from '../hooks/usePrintCue';
import { CounterTapHand } from './counter/CounterNextAction';
import type { PaymentMethod } from '../utils/payables';
import { accountSwapFace, accountSwapLeadsTo, accountSwapOf, accountSwapPending, accountSwapTargetId, paymentOnAccountSwap, type AccountSwapMarks } from '../utils/counterAccountSwap';
import { AccountSwapBar, AccountSwapChip } from './slip/AccountSwapBar';
import { displayEntryPaymentMethod, paymentDefaultQuestion, resolveCustomerSelectionPaymentMethod, resolvePlateSwitchPaymentMethod } from '../utils/entryPayment';
import PaymentDefaultPrompt from './PaymentDefaultPrompt';
import {
  shouldShowManualSwitchConfirm, saveTimeMismatch, buildSlipTypeConfirmCopy,
  describeSlipTypeMismatchOnPick, resolveSlipTypeOnCustomerPick, customerIsSellTarget, resolveCustomerDetach, resolveRegisteredNewCustomer,
  type SlipTypeConfirmCopy,
} from '../utils/slipTypeGuard';
import { useLayoutStore } from '../stores/useLayoutStore';
// PDF印刷方式に移行 — SlipPrintPreview は不要
import LedgerConfirmDialog from './LedgerConfirmDialog';
import SaleRecordConfirmDialog from './SaleRecordConfirmDialog';
import ConfirmDialog from './ConfirmDialog';
import SlipTypeConfirmDialog from './SlipTypeConfirmDialog';
import CustomerSearchDropdown, { type CustomerSearchDropdownHandle, type CustomerCandidateUpdateIntent, type CustomerCandidateSelectionIntent } from './CustomerSearchDropdown';
import InvoiceRegistrationBadge from './customer/InvoiceRegistrationBadge';
import IdScanLauncher from './customer/IdScanLauncher';
import CounterSessionStrip from './customer/CounterSessionStrip';
import PushDetailsButton, { PushDetailsPlaceholder, SavedDetailsReceiptBadge } from './customer/PushDetailsButton';
import HeadingStatusMore from './slip/HeadingStatusMore';
import { headingStatusPlan, type HeadingStatusKey } from '../utils/slipHeadingStatus';
import CustomerIdThumb from './customer/CustomerIdThumb';
import { applyIdNameToSlip } from '../utils/idDocumentNameToSlip';
import type { UndoAutoRecognitionTarget } from '../utils/counterIdentityResolution';
import { useSlipIdIntake } from '../hooks/useSlipIdIntake';
import CounterHandoffButton from './counter/CounterHandoffButton';
import DemoTestScanButton from './demo/DemoTestScanButton';
import { openOcrScreenWindow } from './counter/WatchOcrScreenButton';
import OcrTestLaunchButton from './counter/OcrTestLaunchButton';
import { canLaunchOcrTest } from '../utils/ocrTestLaunch';
import CustomerKindSegment from './counter/CustomerKindSegment';
import RetentionOrderHint from './counter/RetentionOrderHint';
import { hintAllowed } from '../utils/retentionOrderHint';
import CounterVoiceSpeaker from './counter/CounterVoiceSpeaker';
import { onceMutedView, speakerContactId, tabVoiceOnceMuted, voiceOnceContextOf, voiceOnceContextUnchanged } from '../utils/counterVoiceFamiliarPc';
import { setVoiceSessionOnce } from '../api/counterVoiceFamiliar';
import IpadStatusBar, { IpadJumpMainButton } from './counter/IpadStatusBar';
import ZoneMoreMenu from './customer/ZoneMoreMenu';
import { parseCounterDeclaredCorporate, planCorporateWrite, preserveContactFields } from '../utils/counterCorporateReturn';
import { companyDisplay } from '../utils/counterCompanyDisplay';
import type { CounterIdExitRoute } from '../utils/counterIdExit';
import { findCounterNameMismatch, readDeclaredName, type CounterNameMismatch } from '../utils/counterDeclaredDiff';
import { applyTranscribedToChanges, buildCounterChanges, changesAfterAutofillHeld, counterAutoTranscribeApplies, counterChangesFor, type CounterChangeRow, type CounterFillOutcome } from '../utils/counterChanges';
import CounterChangesCard from './customer/CounterChangesCard';
import CustomerChangeHistory from './customer/CustomerChangeHistory';
import IdAutofillHeldCard from './counter/IdAutofillHeldCard';
import { autofillHeldFor, nextAutofillHeld, type AutofillHeldState } from '../utils/idAutofillHeld';
import IdDocumentPanel from './customer/IdDocumentPanel';
import Modal from './ui/Modal';
import { swapCounterAccount } from '../api/counter';
import { type AttachSlipResult, type CounterDetailsReceipt, type CounterDocumentCustomerChoiceContext, getCounterDocumentCustomerChoice, chooseCounterDocumentCustomer, assignCounterPcCompany, autoAssignCounterPcCompany, getCounterIdentity, decideCounterIdentity, undoCounterAutoRecognition, getCounterDetailsReceipt, attachCounterSlip, recordIpadUnavailableForSlip, collectCounterSession, releaseCounterSessionFromTab, getCounterSession, requestCounterSession, listCounterSessionsByTab, pushCounterDisplay, putCounterPlate, putCounterWeighing, getCounterDeviceState, closeCounterIpad, markCounterPrintSent, withdrawCounterDetails, counterIpadResidentSession, COUNTER_CONSENT_VERSION, COUNTER_QUICK_CONSENT_VERSION } from '../api/counter';
import { PLATE_KEYS, plateFromSessionView, plateSendFailed, plateToAdopt, plateToSend, type PlateKey, type PlateValues } from '../utils/counterPlateSync';
import { counterWeighingCount, weighingToSend, type WeighingSent } from '../utils/counterWeighing';
import { counterAutoCollect, counterPrintWouldStrandSignature } from '../utils/counterAutoCollect';
import { printCueWaitingKey, printSessionOfType } from '../utils/printCue';
import { createCounterCollectionFlight } from '../utils/counterCollectionFlight';
import CorporateQuickDialog from './counter/CorporateQuickDialog';
import { counterSaveCollectsFirst } from '../utils/counterAutoCollect';
import CorporateDriverPicker from './customer/CorporateDriverPicker';
import { quickSignState } from '../utils/corporateDriverPick';
import CounterIpadBypassDialog from './counter/CounterIpadBypassDialog';
import type { PendingIpadBypass } from '../utils/counterIpadBypass';
import { quickDispatchContext, quickVerificationItems } from '../utils/counterQuickDispatch';
import { isCorporateQuick } from '../utils/counterReception';
import {
  currentVisitVehicle, forChosenCar, historyCarDisplayMark, manualPlateEditAfterMasterUpdate, manualPlateEditForNewCar, manualPlateNotice, markVisitPlateEdit,
  plateClearKeepingCustomer, plateConfirmedAfterEdit, plateDetailsGoToMaster, plateEditKeepingCustomer, plateEditSwitchesCustomer, visitForCandidateClick, visitForCustomerPick,
} from '../utils/currentVisitVehicle';
import { counterAfterSlipReset, counterAfterSplitReturn, counterRestoredAsCollected, counterRestoredBelongsToTab } from '../utils/counterTabReset';
import { profileChoiceExitFor, type ProfileChoiceExit } from '../utils/transactionProfileExit';
import { counterAwaitsPcCompany } from '../utils/counterCompanySelection';
import { counterIdentityPending, isCounterIdentitySameConflict } from '../utils/counterPendingIdentity';
import { counterCancelMarked, counterCancelReleasesPointer, counterCancelStopsSave, counterSaveStillOwnsReceipt, type CounterCancelPhase } from '../utils/counterCancelGuard';
import { discardCounterSession, isCounterSessionDiscarded, isCounterDispatchQuarantined, quarantineCounterDispatch } from '../utils/counterDiscardedSessions';
import { resolveCounterBusyNotice, describeCounterBusyNotice,
  type CounterBusyNotice } from '../utils/counterBusyNotice';
import type { CounterSession } from '../api/counter';
import { cancelCounterSession, getSplitSamePerson } from '../api/counter';
import { COUNTER_CUSTOMER_GONE_CANCEL_REASON, CounterCustomerGoneError, counterCustomerGoneCancelSettled, counterCustomerGoneToastId, isCounterCustomerGoneError, isStoredDocumentChanged } from '../utils/counterCustomerGone';
import { ForcePrintButton } from './ForcePrintButton';
import { forcePrintBarHeld, forcePrintNeedsInput, forcedPrintAtMs, forcedPrintNotice, isForcedPrintTab, receptionToEndAfterForcedPrint, shouldOfferForcePrint } from '../utils/forcePrint';
import { PRINT_MARK_TIMEOUT_MS, PRINT_RECEPTION_TIMEOUT_MS, markFailureReason, markRetryFor, printFailureNotice, type PrintFailureStage, type PrintMarkRetry } from '../utils/printFailure';
import { confirmedCounterVisitName, resignedCounterVisitName, counterSignatureRevisionKey, counterCompanySwitchNotice, counterCollectedWriteConflict, counterCollectedProfileBelongsToTab, counterDocumentChoiceBlocksSave, counterProfileChoiceSavesWithFallback, counterProfileChoiceWaitsForCustomer, counterIdentityDraftMessageKey, counterIdentityNeedsDraft, counterSessionAppliesToSlip, counterSessionIdForSave, isCounterSessionGone, createCounterCustomerGoneLedger, counterVerifiedCustomerConflict, recognizedCounterCustomerId, recognizedCounterCustomerPatch, counterCollectedPointerRecoverable, operatorPickOverridesParty, counterCancelledRecognitionToRelease } from '../utils/counterKnownCustomerBinding';
import { currentDocumentChoice, documentChoiceCandidateIds, legacyUpgradeName, parseIdentityResolution } from '../utils/counterIdentityResolution';
import { hasSeparateVisitor, separateVisitor, transactionNameChoice } from '../utils/counterSeparateVisitor';
import { slipNameForTab, slipNamePayload } from '../utils/slipNameMode';
import SlipNameSwitch, { SlipPersonalChip } from './slip/SlipNameSwitch';
import { chooseCounterDisplayName, chooseCounterTransactionProfile, getCounterTransactionProfile, registeredFallbackCounterProfile } from '../api/counter';
import { transactionProfileContext, transactionProfileChoice, transactionProfilePendingChoice, transactionProfileChoiceForTab, withTransactionProfileContext, registeredFallbackForTab, profileChoiceTabPatch} from '../utils/counterTransactionProfile';
import { defaultDisplaySelection, sameAddressKey, selectionFromValues, type TransactionDisplaySelection } from '../utils/transactionDisplayChoice';
import { counterCheckNotice } from '../utils/counterCheckReturn';
import { counterPrintedPaperStale, customerConfirmedDetailsRevision, sameDetailsReceipt, counterSessionHoldsDevice, counterSessionCustomerOnDevice, counterSlipFinished, resolveCounterEntry, resolveCounterPushDetails, resolveCounterStripFace, sentDetailsRevision, counterIdThumb, customerCellIdThumb } from '../utils/counterStrip';
import { saleAutoPushDelay } from '../utils/counterSaleAutoPush';
import { parseCounterDeclaredName, planCounterNameFill } from '../utils/counterDeclared';
import { counterDisplayItems, counterDisplayTotal } from '../utils/counterTablet';
import { counterDetailsSnapshot, counterGroupSaveFingerprint, counterPrintPageOf } from '../utils/counterDetailsSnapshot';
import { parseCounterDeclaredContact, planCounterDeclaredFill } from '../utils/counterDeclaredFill';
import { counterCollectedPhoneReplay } from '../utils/counterCollectedPhoneReplay';
import { currentDispatchDeviceId, ensureDispatchReady, useCounterDeviceStore } from '../stores/useCounterDeviceStore';
import { correctedCompanyFor } from '../utils/counterCompanyCue';
import { noConnectedOcrTerminal } from '../utils/counterTerminals';
import {
  parseCounterDeclaredPlate,
  planPlateMasterWrite,
} from '../utils/counterPlateReturn';
import IdScanTray from './customer/IdScanTray';
import OcrApplyPanel from './customer/OcrApplyPanel';
import { useIdDocumentStatus } from '../hooks/useIdDocumentStatus';
import { useScannerAgentStatus } from '../hooks/useScannerAgentStatus';
import {
  isEntryActive,
  useIdScanStore,
  visibleEntriesForTab,
  type IdScanEntry,
} from '../stores/useIdScanStore';
import { resolveCustomerKind, type CustomerKind } from '../utils/customerKind';
import { counterCustomerKind, counterKindChoice, counterKindGate } from '../utils/counterCustomerKind';
import { cashPrep, hasUnfinishedRow, nextCashPrepBase, type CashPrepBase, type CashPrepInput } from '../utils/counterCashPrep';
import { counterCustomerSwap, counterKindSwitchable, type CounterSentParty } from '../utils/counterCustomerSwap';
import {
  firstUnreviewedSide,
  idDocumentNeedsReview,
  idDocumentHasImages,
  resolveIdDocumentBadge,
  resolveIntakeAttach,
  resolveScannerAvailability,
  type IdDocumentAction,
  autoAttachKey,
  shouldFireAutoAttach,
} from '../utils/idDocument';
import { idDocumentApi, idDocumentIntakeApi, type DocumentSide } from '../api/idDocuments';
import { compressImage } from '../utils/imageCompress';
import { parseImageDataUrl } from '../utils/priceCenterWebsiteImage';
import PlateQuickEntry from './PlateQuickEntry';
import type { PlateQuickEntryHandle } from './PlateQuickEntry';
import InvoiceRegistrationPicker from './customer/InvoiceRegistrationPicker';
import { invoiceHolderForSlip, normalizeInvoiceRegistration, resolveInvoiceBadge, validateInvoiceRegistration, type InvoiceVerificationPatch } from '../utils/invoiceRegistration';
import { newCustomerPayload } from '../utils/newCustomerPayload';
import { registrationDuplicateCheck } from '../utils/registrationDuplicate';
import RegistrationDuplicateDialog from './customer/RegistrationDuplicateDialog';
import SameNameConfirmDialog from './customer/SameNameConfirmDialog';
import { handoffNeedsSameNameCheck, sameNameLookupKey } from '../utils/sameNameCheck';
import { recoverSlipCustomer, isCurrentCustomerRegistration, matchesSlipCustomerIdentity, SlipCustomerResolutionError } from '../utils/resolveSlipCustomer';
import { toast } from 'sonner';
import { focusStoredFrontWhenReady } from '../utils/ipadJumpNavigate';
import { rankProductMatches } from '../utils/productSearch';
import { LEARN_CHANGED_EVENT, appendLearn, learnKey, learnedBoost, readLearnLog, writeLearnLog } from '../utils/productQueryLearn';
import { productSelectorPrefsKey } from '../utils/productSelectorPrefs';
import { useFavoriteStore } from '../stores/useFavoriteStore';
import { useSlipActionStore } from '../stores/useSlipActionStore';
import { useIsMobile } from '../hooks/useIsMobile';
import { ENTRY_RAIL_ITEM_ROWS, ENTRY_RAIL_ROW_FIT_DEFAULT, entryRailGomiSlotFace, entryRailMinWidth, entryRailRowFit, entryRailTier, sameEntryRailRowFit, type EntryRailRowFit, type EntryRailTier } from '../utils/entryRail';
import { useNavMenuStore } from '../stores/useNavMenuStore';
import { useOrderLayoutStore } from '../stores/useOrderLayoutStore';
import { useEntrySkinStore } from '../stores/useEntrySkinStore';
import { entrySkinAttr } from '../utils/entrySkin';
import { orderLayoutView } from '../utils/orderLayout';
import MobileSlipItemCard from './MobileSlipItemCard';
import { shouldExpandDetailForSlip, hasNegativeRawNet } from '../utils/slipItemDetail';
import { Button } from './ui';
import { getApiErrorMessage, isNotFound } from '../api/client';
import { splitFurigana } from '../utils/furiganaSegments';
import { useSurnameSuggest } from '../hooks/useSurnameSuggest';
import { CLEAR_UNDO_DURATION_MS } from '../utils/clearConfirm';
import { CLEAR_TAB_EVENT, clearTabBlock, isClearShortcut } from '../utils/clearTabSignal';
import { useSlipEditLogStore, markNextChange } from '../stores/useSlipEditLogStore';
import { summarizeEdit } from '../utils/slipEditLog';
import { useI18n } from '../i18n/useI18n';
import FieldWorkBand from './counter/FieldWorkBand';
import FieldSamePlateBand from './counter/FieldSamePlateBand';
import FieldReturnForcePrint from './counter/FieldReturnForcePrint';
import { useFieldReturnStuck } from '../hooks/useFieldReturnStuck';
import FieldReturnTag, { fieldReturnCellClass } from './counter/FieldReturnTag';
import { fieldForcedMarkUnsent, fieldReturnFaceOf, fieldTopLineShown, forcedWhileReturnedPatch, isFieldDeleted, isFieldReturned, fieldWorkToMarkOnPrint } from '../utils/fieldLaunch';
import { fieldForcedSeenOf, isFieldRowWithoutName } from '../utils/fieldOrderTabs';
import { notifyFieldPrinted } from '../utils/fieldLaunchActions';
import SlipDeductionChip from './SlipDeductionChip';
import SlipRowSelectionChip from './SlipRowSelectionChip';
import SlipCellSelectionChip from './SlipCellSelectionChip';
import { useSlipCellSelection } from '../hooks/useSlipCellSelection';
import { clampSelection, EMPTY_SELECTION, selectRow, summarizeRowSelection, type RowSelection } from '../utils/slipRowSelection';
import { slipDeductionFace, savedDeductionSnapshot, jstToday } from '../utils/transitionalDeduction';
import { defaultPayLaterDueDate, isPayLater, payLaterDueBounds, validatePayLaterDueDate } from '../utils/payLater';
import PayLaterPayDialog from './PayLaterPayDialog';
import { useCustomerHistoryPanelStore } from '../stores/useCustomerHistoryPanelStore';
import { navigateApp } from '../utils/appNavigator';
import { slipSavedToastOptions } from '../utils/slipReturnTo';
import { useScaleOn, useScaleStore } from '../hooks/useScaleLive';
import { scaleApi, type ScaleSource } from '../api/scale';
import { scaleHistoryApi, type ScaleHistoryRow } from '../api/scaleHistory';
import ScaleEntryLayer from './ScaleEntryLayer';
import { PlateLookButton, PlateLookWindow } from './PlateLookWindow';
import { usePlateLook } from '../hooks/usePlateLook';
import { forgetPlateLook } from '../utils/plateLookKept';
import { shouldLookOnScalePress, type LookView } from '../utils/plateLook';
import type { TranslationKey } from '../i18n/types';
import {
  scaleCanFill, scaleFieldOfCol, scaleFocusOf, scaleKeySource, scaleReadingView, scaleRecentErrorKey, scaleTakeErrorKey, scaleValueText, slipTookFromScale,
} from '../utils/scaleTake';
import { truckAwaitingGross, truckMark, truckNextCol, truckSmallKeyResets, truckSmallSlipKey, type ScaleTarget, type TruckRecent } from '../utils/scaleTruckEntry';
import RailCheckout from './slip/RailCheckout';
import RailSlipWeighing from './slip/RailSlipWeighing';
import { slipTakeIds } from '../utils/slipTakeCam';
import { railCellOrigin, railOverrideHint, railWeighing, resolveRailCheckout, scaleCardPhase, scaleRestSmall, scaleWokenAfter, weightFocusAfter, type ScaleCardPhaseInput, type ScaleRestEdges } from '../utils/railCheckout';
import { scaleRestBandView } from '../utils/scaleRestBand';
import { compareScaleWithSlip, scaleCompareFace } from '../utils/scaleCompare';
import { toSlipItemRequest } from '../utils/slipItemRequest';
import { getPcTrace, pcTraceKey } from '../hooks/usePcTrace';
import { traceUsage } from '../utils/pcTrace/usageTrace';
import { dismissSeat, useYardCameraMark, useYardPrefill, useYardPrefillStore, useYardScaleState, yardSeatsNow } from '../hooks/useYardPrefill';
import { scaleReadEnabled, undoScaleWrite, useYardScalePress } from '../hooks/useYardScalePress';
import { cameraWriteIntact, YARD_SCALE_PRESS_EVENT, yardFloatOf, yardTagState, type YardScalePressDetail } from '../utils/yardScale';
import { YardScaleChip, YardScaleHint } from './yard/YardScaleFloat';
import { refreshYardArrivals } from '../hooks/useYardArrivals';
import { cameraMarkOf, nextYardSeatKey, plateKey, plateWriteOf } from '../utils/yardArrival';
import type { YardArrival } from '../api/yardArrivals';
import YardPrefillCard from './yard/YardPrefillCard';

/** 開単軌跡: 受付を iPad へ渡した節目。記録は脇役 —— 失敗しても何も起こさず、待たない */
function noteCounterDispatched(counterSessionId: string, traceKey: string): void {
  try {
    const isTest = useCounterDeviceStore.getState().dispatch?.testMode === true;
    getPcTrace(traceKey)?.setContext(isTest ? { counterSessionId, isTest: true } : { counterSessionId });
    getPcTrace(traceKey)?.milestone('OCR_DISPATCHED');
  } catch { /* 記録は営業を止めない */ }
}

/** 取り消さずに切り替えるとき、同じ処理の中で畳む前の受付（大王 2026-12-21） */
interface CounterReplace { sessionId: string; deviceId?: string; kind?: CustomerKind | null }

interface Props {
  tabId: string;
  products: Product[];
  operators: Operator[];
  isActive: boolean;
  onPriceUpdate?: (productId: number, newPrice: number) => void;
  /** 品目選択で「選択肢から外す／戻す」したあと、親が品目一覧を取り直す */
  onProductsChanged?: () => void;
}

/**
 * 新規顧客と一緒に登録するインボイス番号が「保存してよい形」か。
 * 空は「番号なし」なので真（クリアや未入力を弾かない）。
 *
 * <p>コンポーネントの外に置いてある — 中に `useCallback` で置くと
 * `utils/slipFormHookOrder.test.ts` が固定している宣言順の話に巻き込まれる。</p>
 */
function isPendingInvoiceValid(tab: Pick<SlipTabState, 'pendingInvoiceRegistration'>): boolean {
  const normalized = normalizeInvoiceRegistration(tab.pendingInvoiceRegistration ?? '');
  return validateInvoiceRegistration(normalized) === null;
}

/**
 * 支払方法の<b>画面表示専用</b>の訳語キー表。
 *
 * <p>⚠️ `utils/payables.ts` の定数（支払方法の呼び名の正本）を<b>あえて使っていない</b>。
 * あの定数は `utils/cashLedgerStats.ts` から<b>出納帳 CSV の見出し</b>へ供給されており、
 * `i18n/businessOutputIsolation.guard.test.ts` が「業務出力へ流れる文字列は翻訳層に
 * 触れさせない」として守っている。t() 化すると CSV の見出しが画面の言語で揺れ、
 * 後工程（税理士へ渡す取込み）が壊れる。業務出力の正本はあの定数のまま据え置き、
 * <b>画面に出す分だけ</b>この表で訳す。両者がずれていても実害は無い
 * （CSV は日本語固定・画面は利用者の言語、というのが仕様）。</p>
 */
const PAYMENT_METHOD_KEYS = {
  CASH: 'slip.payment.cash',
  MONTHLY: 'slip.payment.monthly',
  TRANSFER: 'slip.payment.transfer',
  PAY_LATER: 'slip.payment.payLater',
} as const satisfies Record<PaymentMethod, string>;

/** 採用された実印母版。枠・字間・断墨を CSS で描き直さず、状態ごとの完成素材を使う。 */
const STAMP_ASSET_BY_VISUAL_STATE: Partial<Record<TabVisualState, string>> = {
  printed: '/assets/stamp-printed-reference.png',
  confirmed: '/assets/stamp-ledger-confirmed-reference.png',
  saleUnconfirmed: '/assets/stamp-sale-unconfirmed-reference.png',
  saleConfirmed: '/assets/stamp-sale-confirmed-reference.png',
  void: '/assets/stamp-void-reference.png',
};

/* 行の解禁判断（中身のある最後の行 + 1 まで）は utils/slipRowActive.ts */

// 入力者ドロップダウン（OperatorDropdown）はここに在ったが削除した（2026-09-01）。
// JSX からの参照が消えて久しい死コードで、「入力者＝ログイン者」が定案になったため
// 画面から入力者を選ぶ経路そのものを持たない。代録が要る日が来たら
// git 履歴（この行の blame）から取り出すこと。

// 背景色の選び（SLIP_BG_PRESETS・SlipBgColorPicker）は ☰ 菜単へ移した（components/SlipViewPrefsMenu.tsx・方案 A・大王 11-07）

/** 「＋ 行を追加」の外寸（出せない間の空き席も同じ・方案 A・裁定 111）。大きさを決める類はここだけ */
const ADD_ROW_BOX = 'inline-flex h-8 min-[1680px]:h-9 w-[7.5rem] min-[1680px]:w-[9.5rem] shrink-0 items-center justify-center whitespace-nowrap';

/**
 * 入力欄のホバー式クリアボタン。<b>単位サフィックス(kg/%)と同じ場所</b>に重ねて出す。
 *
 * <p>2026-08-08 02:42 の列幅根治(7625117)で、総重量・皮重・重量引・単価の 4 欄から
 * このボタンが消えた。当時の診断は「値が入るとクリアボタン用に pr-7 → pr-12 と
 * padding が広がり、数字の残り幅を奪う」で、処方が「ボタンごと廃止」だった。
 * <b>病根は padding が値の有無で動くことであって、ボタンの存在ではない。</b>
 * 位置を固定してサフィックスと入れ替える形なら幅は 1px も動かない
 * （padding は常に pr-7 のまま = 幅の予算書 slipItemColumns.ts と整合する）。</p>
 *
 * <p>行末のクリアは「行ごと消す」ので、1 欄だけ打ち直したいときの代わりにならない
 * （大王の指摘 2026-08-08）。</p>
 *
 * <p>onMouseDown + preventDefault なのは、入力欄の blur による確定処理
 * （重量の正規化・金額からの単価逆算）を挟まずに消すため。</p>
 */
function CellClearButton({ onClear }: { onClear: () => void }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      tabIndex={-1}
      title={t('slip.cell.clear')}
      onMouseDown={(e) => {
        e.preventDefault();
        // 10 箇所ある「欄の ✕」を、ここ 1 箇所で記録へ名乗らせる。
        // ⚠️ このボタンはホバーで出るので、マウスが掠めただけでも押せてしまう —
        //    粒度がまさに「重量ひとつ」で、記録がいちばん効く経路。
        markNextChange('cell-clear');
        onClear();
      }}
      className="absolute right-1 top-1/2 -translate-y-1/2 z-10 w-5 h-5 flex items-center justify-center rounded-full bg-gray-100 dark:bg-gray-700 text-content-tertiary hover:text-content hover:bg-gray-200 dark:hover:bg-gray-600 transition-opacity outline-none focus:ring-0 focus-visible:ring-0 opacity-0 group-hover/cell:opacity-100 group-focus-within/cell:opacity-100"
    >
      <svg className="w-3 h-3" viewBox="0 0 20 20" fill="currentColor">
        <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
      </svg>
    </button>
  );
}


/** 印刷前に署名の結び付け（attach-slip）の完了を待つ上限（ms）。超えたら待たずに印刷し、画面で言う */
const PRINT_WAIT_FOR_SIGNATURE_MS = 5000;
/**
 * 通知（メール・LINE・Slack）を送る前に、受付の結び付け（attach-slip）を待つ上限。
 * テスト伝票の印（slips.is_test）は結び付けで付くので、待たずに送ると後端はまだ本物の伝票と見て送ってしまう。
 * 上限を過ぎたら送る（営業を止めない）。紙はこの待ちと関係なく出る。
 */
const NOTIFY_WAIT_FOR_COUNTER_LINK_MS = PRINT_WAIT_FOR_SIGNATURE_MS;

/** tab が無い間の明細（参照を固定して、選択の統計を無駄に作り直さない） */
const NO_ITEMS: SlipFormItem[] = [];

/** 送る直前に名前の判定を待つ上限。超えたら個人のまま渡す（宁可错了也不能挡营业） */
const NAME_GUESS_SEND_WAIT_MS = 1500;
/**
 * 名前だけの区分判定（後端 `CustomerCategoryResolver`）。失敗・時間切れは undefined —— 呼び出し側は今の選択のまま進める。
 */
async function guessNameKind(name: string, waitMs?: number): Promise<CustomerKind | undefined> {
  try {
    const request = customerApi.guessCategory(name).then(r => r.data?.category);
    const kind = waitMs == null ? await request
      : await Promise.race([request, new Promise<undefined>(resolve => window.setTimeout(() => resolve(undefined), waitMs))]);
    return kind ?? undefined;
  } catch { return undefined; }
}

/* 🔴 拆単 B2: 送り手 2 か所の両方に積む（updateDisplay は列ごと上書き・落とすと iPad の接力が消える） */
function splitTurnDisplay(tabId: string, quickReceipt: boolean) {
  const tabs = useSlipTabStore.getState().tabs;
  const group = splitGroupOf(tabs, tabId);
  const turn = splitTurnOf(group, tabId, splitSignedTabs(tabs), tabs.find(x => x.id === tabId)?.slipType, quickReceipt);
  /* 特典の新版（大王 2026-12-09 ⑩）は来店の合計で測る。金額だけを送る（誰の分かは送らない） */
  return turn ? { splitTurn: turn, splitVisitTotalYen: splitVisitTotalYen(group, tabs) ?? undefined } : {};
}

export default function SlipForm({ tabId, products, operators, isActive, onPriceUpdate, onProductsChanged }: Props) {
  // ⚠️ 早期 return より前・条件分岐の外で宣言する（フックの順序）
  const { t } = useI18n();
  // 伝票タブは非表示のものも同時に DOM へ残る。固定 id を使うと label が全タブの
  // 同名 input を参照し、タブ数ぶん読み上げ名が重複するため、各フォーム固有にする。
  const plateInputId = useId();
  const vehicleGroupTitleId = useId();
  const customerGroupTitleId = useId();
  const newCustomerInvoiceInputId = useId();
  const isMobile = useIsMobile(768, () => {
    // Commit a local amount/deduction draft before its responsive editor unmounts.
    const focused = document.activeElement;
    if (isActive && focused instanceof HTMLElement && formRootRef.current?.contains(focused)) focused.blur();
  });
  // 右栏（既定は新しい配置・本人が元の配置を選んだ人は底部条＝utils/orderLayout.ts／画面が 1813px 以上・菜单「固定」なら +176＝utils/entryRail.ts）。
  // 重量計・金額欄が右栏と底部条の間を移るので、移る前に入力中の値を確定させる（上と同じ理由）
  const navMenuMode = useNavMenuStore(s => s.prefs.mode);
  const orderLayout = useOrderLayoutStore(s => s.layout);
  // 左側の見た目（大王 2026-11-19 問答卡・人ごと）。元のままは属性を付けない＝entry-skins.css が 1 行も当たらない
  const entrySkin = useEntrySkinStore(s => s.skin);
  const screenFitsRail = !useIsMobile(entryRailMinWidth(navMenuMode), () => {
    const focused = document.activeElement;
    if (isActive && focused instanceof HTMLElement && formRootRef.current?.contains(focused)) focused.blur();
  });
  const wideRail = orderLayoutView(orderLayout, screenFitsRail).rail;
  const slipBgColor = useLayoutStore(s => s.slipBgColor);
  // ⚠️ resolvedTheme を見る。theme は 'system'（端末に従う）を取り得るので、
  // 色として比較すると暗色でも明色の側に倒れる
  const resolvedTheme = useLayoutStore(s => s.resolvedTheme);
  const tab = useSlipTabStore(s => s.tabs.find(t => t.id === tabId));
  // 開単軌跡の鍵。呼んだ瞬間の値を ref から読む —— 保存の完了を待つ間に別タブへ移っても、この 1 枚の軌跡へ書く
  const pcTraceKeyRef = useRef(pcTraceKey(tabId, tab?.createdAt));
  pcTraceKeyRef.current = pcTraceKey(tabId, tab?.createdAt);
  const defaultItemRows = useSlipTabStore(s => s.defaultItemRows);
  const setDefaultItemRows = useSlipTabStore(s => s.setDefaultItemRows);
  // 続き伝票（BOARD #34）: 8 行目以降をどこで次の伝票に切るか。切り方は後端、ここは表へ当てるだけ。
  // ⚠️ iPad へ送る明細（pushCounterDetails）の依存にも入るので、それより<b>前</b>で呼ぶ（後ろだと TDZ）
  const continuation = useContinuationLayout(tab);
  // 外場と同時に触るときの「入力中」「変更」の見た目が変わる時刻にだけ描き直す（外場のタブでなければ何もしない）
  const fieldNow = useFieldLiveClock(tab?.fieldWork);
  const overrideFieldBusy = useSlipTabStore(s => s.overrideFieldBusy);
  const updateField = useSlipTabStore(s => s.updateTabField);
  const updateFields = useSlipTabStore(s => s.updateTabFields);
  const setDeduction = useSlipTabStore(s => s.setDeduction);
  const updateItem = useSlipTabStore(s => s.updateTabItem);
  const clearItemRow = useSlipTabStore(s => s.clearTabItemRow);
  const setProductSelector = useSlipTabStore(s => s.setShowProductSelector);
  const markSaving = useSlipTabStore(s => s.markTabSaving);
  const markSaved = useSlipTabStore(s => s.markTabSaved);
  const markContinuationSaved = useSlipTabStore(s => s.markContinuationSlipSaved);
  const finishContinuation = useSlipTabStore(s => s.finishContinuationSave);
  const setContinuationStatus = useSlipTabStore(s => s.setContinuationSlipStatus);
  const markError = useSlipTabStore(s => s.markTabError);
  const clearError = useSlipTabStore(s => s.clearTabError);
  const getCustomerTabIds = useSlipTabStore(s => s.getCustomerTabIds);
  const setSlipStatus = useSlipTabStore(s => s.setSlipStatus);
  const setSaleRecordState = useSlipTabStore(s => s.setSaleRecordState);
  // 完了伝票の出口（空きタブへ / 新規作成）を決めるためにタブ全体を見る
  const allTabs = useSlipTabStore(s => s.tabs);
  const tabOrder = useSlipTabStore(s => s.tabOrder);
  const setActiveTab = useSlipTabStore(s => s.setActiveTab);
  const syncVersion = useSlipTabStore(s => s.syncSlipVersion);
  const resetTabToNew = useSlipTabStore(s => s.resetTabToNew);

  const {
    results: customerResults,
    loading: customerLoading,
    noMatch,
    error: customerSearchError,
    activeField,
    search: searchCustomer,
    searchByName: searchCustomerByName,
    clear: clearCustomerResults,
    updateResult: updateCustomerResult,
    removeResult: removeCustomerResult,
    totalCount: customerTotalCount,
    hasMore: customerHasMore,
    loadMore: customerLoadMore,
    searchKey: customerSearchKey,
  } = useCustomerSearch(true);  // 伝票入力は車号を常に完全一致で引く

  // 売り先（買い手）一覧 — 販売伝票のクイック選択用（F8-B1）。
  // 仕入先は 9000 件超あるが売り先は数十件。販売時に顧客名欄へフォーカスすると
  // 何も打たなくても候補として一覧が出る（ドロップダウンは浮層なので一屏契約に影響しない）。
  const [salesPartners, setSalesPartners] = useState<Customer[]>([]);
  const salesPartnersLoaded = useRef(false);
  const isSaleSlipForPicker = tab?.slipType === 'SALE';
  useEffect(() => {
    if (!isSaleSlipForPicker || salesPartnersLoaded.current) return;
    salesPartnersLoaded.current = true;
    customerApi
      .listSalesPartners()
      .then((res) => setSalesPartners(res.data ?? []))
      .catch(() => {
        // 取れなくても通常の検索は使えるので黙って諦める（開単を止めない）
        salesPartnersLoaded.current = false;
      });
  }, [isSaleSlipForPicker]);

  // 車号欄の開閉。ただの setTimeout で閉じると、猶予の中で戻ってきたときに
  // 前の予約が生き残って**入力中なのに閉じる**（本番で「反応しない」の正体）。
  // 判断は useSearchFieldFocus に閉じ込め、顧客名欄と同じ実装を共有する。
  const plateFocus = useSearchFieldFocus();
  const plateNoFocused = plateFocus.focused;
  // plate filter state removed — now managed inside CustomerSearchDropdown
  // nameKana is now stored in tab state (tab.customerNameKana)
  const customerSelectionEpoch = useRef(0);
  // A successful deletion invalidates only that customer in the originating tab, including unbound pending reads.
  const deletedCustomerSelections = useRef(new Set<string>());
  /** 氏名欄を触って外れた客（タブごと）。名前が元に戻れば付け直す（utils/detachedCustomerRestore・大王 2026-12-05） */
  const detachedCustomerRef = useRef(new Map<string, DetachedCustomer>());
  const detachedRestoreFlightRef = useRef(new Set<string>());
  /** 受付が指していたが消えていたお客様（UX-023・受付 × お客様ごとに 1 回だけ読む） */
  const counterCustomerGoneRef = useRef(createCounterCustomerGoneLedger());
  /* 🔴 受付のお客様が消えた（大王 2026-11-18 卡答 C・裁定〔仮番〕）: 受付ごとに 1 枚、自分では消えない知らせ。
     中の釦で取消して受付をやり直す（実体は下の restartAfterCustomerGoneRef）。削除と本人確認の口径は変えない */
  const restartAfterCustomerGoneRef = useRef<(sessionId: string) => void>(() => {});
  const goneNoticeSessionRef = useRef<string | null>(null);
  const showCounterCustomerGone = useCallback((sessionId: string) => {
    goneNoticeSessionRef.current = sessionId;
    toast.warning(t('slip.customerIdentity.counterCustomerGone'), {
      id: counterCustomerGoneToastId(sessionId),
      /* 中に釦が在るので勝手に消さない（受付を塞いだ断りの知らせと同じ・大王 2026-09-20）。閉じる ✕ は Toaster が持つ */
      duration: Infinity,
      action: { label: t('slip.customerIdentity.counterCustomerGoneRestart'), onClick: () => restartAfterCustomerGoneRef.current(sessionId) },
      onDismiss: () => { if (goneNoticeSessionRef.current === sessionId) goneNoticeSessionRef.current = null; },
    });
  }, [t]);
  const renderedTabIdRef = useRef(tabId);
  renderedTabIdRef.current = tabId;
  const counterDispatchIntentEpoch = useRef(0);
  // Store notifications are synchronous: even an A → B → A switch in one React batch cancels the old intent.
  useEffect(() => {
    const unsubscribe = useSlipTabStore.subscribe((current, previous) => {
      if (current.activeTabId !== previous.activeTabId) {
        counterDispatchIntentEpoch.current += 1;
        documentRechooseRef.current = null;
      }
    });
    return () => { counterDispatchIntentEpoch.current += 1; unsubscribe(); };
  }, [tabId]);
  const saveBusyOwnerRef = useRef<object | null>(null);
  useEffect(() => () => { customerSelectionEpoch.current += 1; }, [tabId]);
  const [customerEvidence, setCustomerEvidence] = useState<({ customerId: number } & Pick<Customer,
    'primaryContactName' | 'primaryContactPhone' | 'hasRelatedImages'
    // 顧客主档の電話（BOARD #43: 顧客を選べば常に見せる。大王 2026-09-26 15:4x）
    | 'phone'
    // 顧客名の行から履歴パネルを開く小札のために、回数も控える（候補一覧は選んだ瞬間に閉じるので
    // 選択後はここが唯一の入口。金額は出さない — 行の幅は顧客名のもの）
    | 'totalTransactions' | 'visitCount12m'>) | null>(null);
  // 🔴 早退より前に呼ぶ —— hook の順序は slipFormHookOrder.test.ts が固定している
  // 履歴パネルが同じ客を映していたら、見出しだけ追従させる（取り直さない）
  const noteCustomerUpdated = useCustomerHistoryPanelStore((s) => s.noteCustomerUpdated);
  const [billingRules, setBillingRules] = useState<BillingRule[]>([]);
  /**
   * 免許証コピーの控え。**取得の起点は `tab.customerId` ひとつ**（`selectCustomer` ではない）。
   *
   * <p>客が決まる経路は 7 つある —— 候補から選ぶ／車号を打ち替える／顧客名を打ち替える／
   * 新規客に切り替える／保存時の自動登録／その場の顧客登録／タブを切り替える。
   * どれも最後は `customerId` を書くので、<b>そこ 1 か所を見れば全部拾える</b>。
   * `selectCustomer` に足すと、残り 6 経路で徽章が前の客のまま残る。</p>
   */
  const idDoc = useIdDocumentStatus(tab?.customerId);
  /**
   * 走っている読み取り（第 2 便 2-B・下半段）。
   *
   * <p>🔴 <b>引くのは「このタブが起こした便」であって「いまのタブの顧客の便」ではない。</b>
   * 伝票画面の顧客は走っている最中に変わる（客が「車号が違う」と言い、顧客名を打ち替える・
   * ✕ を押す・別の客を選ぶ）。顧客で引くとその瞬間に帯が消え、<b>走っている依頼が
   * 画面のどこからも到達不能</b>になる —— 中止も結果の反映も押せない。
   * 大王の裁定 2026-09-04:「条留着、写明『这一便是给○○的』」。</p>
   *
   * <p>⚠️ <b>弾窓はもう無い。</b>読み取り中も伝票の入力・保存・印刷・タブの移動は
   * 何ひとつ止まらない（裁定 2026-09-04「不耽误此时订单上的任何操作」）。</p>
   */
  const idScanEntryMap = useIdScanStore((s) => s.entries);
  const idScanEntries = useMemo(
    () => visibleEntriesForTab(idScanEntryMap, tabId),
    [idScanEntryMap, tabId]
  );
  const idScanRunning = idScanEntries.some(isEntryActive);
  const idDocAgent = useScannerAgentStatus();
  const idDocAvailability = resolveScannerAvailability(idDocAgent, Date.now());
  const [idDocBusy, setIdDocBusy] = useState(false);
  /** ファイルから登録した直後だけ立つ。読み取り結果の面をその場に開くための時刻 */
  const [idDocOcrAt, setIdDocOcrAt] = useState<number | null>(null);
  /** 読み取った内容の弾窓が送信中か（送信中は閉じさせない） */
  const [idDocReviewBusy, setIdDocReviewBusy] = useState(false);
  const closeIdDocReview = useCallback(() => {
    if (idDocReviewBusy) {
      toast.warning(t('idDoc.dialog.busy'));
      return;
    }
    setIdDocOcrAt(null);
  }, [idDocReviewBusy, t]);
  /**
   * 確認の面が見に行く面。<b>「表」に固定しない</b> —— 裏だけ未確認のとき、
   * 表（確認済み）を取りに行って面が空で終わり、琥珀の小札が永久に降りなくなる。
   */
  const [idDocOcrSide, setIdDocOcrSide] = useState<DocumentSide>('FRONT');
  const idDocFileRef = useRef<HTMLInputElement>(null);
  /**
   * <b>この画面でたったいま登録した</b>顧客。預かりの写しを黙って紐付けてよい唯一の証拠。
   *
   * <p>大王の裁定 2026-09-05:「新客自动接上，老客在带上确认一下」。
   * 🔴 <b>証拠が無ければ渡さない</b> —— 候補から選んだ・別の画面で作った・再読込した
   * のいずれでも、自動に倒すと<b>別人の法定記録が黙って出来上がる</b>。
   * 判断そのものは `resolveIntakeAttach` が持つ（ここは材料を渡すだけ）。</p>
   */
  const [justRegisteredCustomerId, setJustRegisteredCustomerId] = useState<number | null>(null);
  /** 人が「別の人」と答えた便。もう一度聞かない（預かりには残る） */
  const [attachRejected, setAttachRejected] = useState<number[]>([]);

  /**
   * 読み取れた控えが増えたら、小札が読んでいる状態を引き直す。
   *
   * <p>🔴 立てないと<b>控えは在るのに赤い「未コピー」のまま固まる</b> ——
   * 現場は「保存されなかった」と読んでもう一度撮る。しかも「介入感は消えないことで作る」
   * 仕掛けが、そのまま<b>恒久的な誤警報</b>に化ける。</p>
   */
  useEffect(() => {
    const stale = idScanEntries.find((e) => e.statusStale === true);
    if (!stale) return;
    useIdScanStore.getState().patch(stale.jobId, { statusStale: false });
    idDoc.reload();
  }, [idScanEntries, idDoc]);

  /**
   * 一键・▾ のどれを押しても、行き先はここ 1 か所。
   *
   * <p>⚠️ 「それ以外は標記」にしない —— 入口が 1 つ増えた日に、
   * 押した覚えのない客が黙って「写し済み」になる。</p>
   */
  /**
   * 走っている受付（V93・便 2）。<b>押した時点の宛先を控える</b> ——
   * 伝票の顧客は走っている最中に変わるので、`tab.customerName` を後から読むと
   * 帯が別人を名乗る（`IdScanBanner` が同じ理由で控えている）。
   */
  /* `holdsDevice` は<b>帯が読み直すたびに</b>入る（状態を持っているのは帯だけ）。
     未定義＝まだ読めていない＝「占めている」側へ倒す（`counterSessionHoldsDevice` と同じ向き）。 */
  const [counterSession, setCounterSession] = useState<
    { id: string; who: string; holdsDevice?: boolean; onDevice?: boolean; managementOnly?: boolean; receptionMode?: CounterSession['receptionMode'];
      /** 渡した瞬間の客・区分・司機。いまの伝票と食い違ったら「取り消さずに切り替える」を勧める元 */
      sent?: CounterSentParty } | null>(null);
  /** 受付条が最後に読んだ受付そのもの（受付の中身を持っているのは受付条だけ・onSessionRead で受け取る） */
  const [counterLiveSession, setCounterLiveSession] = useState<CounterSession | null>(null);
  // 表示専用。保存後の再読込で旧受付を活性化し直さず、現在の伝票の確認だけを読む。
  const [savedDetailsReceipt, setSavedDetailsReceipt] = useState<CounterDetailsReceipt | null>(null);
  const receiptSlipId = tab?.savedSlipId;
  const autoPrintOn = useAutoPrintEnabled();
  // 自動印刷（代理）の PC では裏のタブも客の確認を読む（大王 11-08 卡答「走代理的电脑后台也打」）。刷り終えた伝票は読まない
  const readsReceiptInBackground = autoPrintOn && !isReprintStatus(tab?.slipStatus);
  const [counterRestoreFailed, setCounterRestoreFailed] = useState(false);
  const [counterRestoreRetry, setCounterRestoreRetry] = useState(0);
  useEffect(() => {
    let alive = true;
    let reading = false;
    setSavedDetailsReceipt(null);
    if (!receiptSlipId || counterSession || (!isActive && !readsReceiptInBackground)) return;
    const read = async () => {
      if (reading) return;
      reading = true;
      try {
        const receipt = await getCounterDetailsReceipt(receiptSlipId);
        // 中身が同じなら前のオブジェクトのまま（2.5 秒ごとに頁全体を描き直さない・性能体検 #2）
        const next = receipt?.slipId === receiptSlipId ? receipt : null;
        if (alive) setSavedDetailsReceipt((prev) => (sameDetailsReceipt(prev, next) ? prev : next));
      } catch {
        if (alive) setSavedDetailsReceipt(null);
      } finally { reading = false; }
    };
    void read();
    const timer = window.setInterval(() => void read(), 2500);
    return () => { alive = false; window.clearInterval(timer); };
  }, [receiptSlipId, counterSession, isActive, readsReceiptInBackground]);
  const savedReceiptRevision = savedDetailsReceipt?.slipId === receiptSlipId
    ? customerConfirmedDetailsRevision(savedDetailsReceipt) : null;
  const counterDetails = counterDetailsSnapshot(tab, continuation, products);
  const currentDetailsRevision = counterDetails.detailsRev;
  const savedReceiptConfirmed = savedReceiptRevision === currentDetailsRevision;
  const currentDetailsRevisionRef = useRef(currentDetailsRevision);
  currentDetailsRevisionRef.current = currentDetailsRevision;
  const confirmedReceiptForPrint = counterSession
    ? (counterLiveSession?.id === counterSession.id ? counterLiveSession : null)
    : (savedDetailsReceipt && savedDetailsReceipt.slipId === tab?.savedSlipId
      ? { ...savedDetailsReceipt, pcTabKey: tabId } : null);
  const confirmedReceiptForPrintRef = useRef<CounterSession | null>(null);
  confirmedReceiptForPrintRef.current = confirmedReceiptForPrint;
  /* 顧客名の格の証件の小図: 受付中は counterIdThumb（前の客の証件を出さない守り）、それ以外は伝票が凍結した写し */
  const slipIdIntake = useSlipIdIntake(tab?.savedSlipId,
    `${tab?.slipStatus ?? ''}:${counterSession?.id ?? ''}:${counterLiveSession?.status ?? ''}`);
  const customerThumb = customerCellIdThumb(
    counterSession ? counterIdThumb(counterLiveSession, counterSession.id, tab?.savedSlipId ?? null) : null, slipIdIntake);
  const activeCounterSessionIdRef = useRef<string | null>(null);
  activeCounterSessionIdRef.current = counterSession?.managementOnly ? null : counterSession?.id ?? null;
  /* 開単の喇叭で、証明書で認めない人・客なしを「今回だけ」黙らせる／戻す（大王 2026-11-08 問答卡「能切，只管这一次」）。
     渡した後なら受付の印も書き換える（失敗したらタブは変えない＝画面と iPad をずらさない）。渡す前はタブにだけ持ち、交接で送る */
  const handleVoiceOnceChange = useCallback(async (muted: boolean) => {
    // 宛先は押した瞬間に固める。返事を待つ間に客・reset・受付が変われば、古い押下を今のタブへ書かない
    const before = voiceOnceContextOf(useSlipTabStore.getState().getTab(tabId), activeCounterSessionIdRef.current);
    if (before.sessionId) await setVoiceSessionOnce(before.sessionId, muted);
    const after = voiceOnceContextOf(useSlipTabStore.getState().getTab(tabId), activeCounterSessionIdRef.current);
    if (!voiceOnceContextUnchanged(before, after)) return;
    updateFields(tabId, { voiceOnce: { muted, customerId: before.customerId, resetAt: before.resetAt } });
  }, [tabId, updateFields]);
  /* 明細待ちスロットの段は客が拉杆を触った瞬間の合計で決まる（後端 #1235）。タブの合計を読んで送るだけ・計算には触れない */
  useCounterSlotDraftTotal({
    sessionId: activeCounterSessionIdRef.current,
    pcTabKey: tabId,
    totalYen: tab?.totalAmount,
    active: counterSession != null && !counterSession.managementOnly && tab?.slipType !== 'SALE',
  });
  const counterCustomerBindRef = useRef<{ key: string; promise: Promise<number | null> } | null>(null);
  /* 便5: 法人は「今日いらしたのはどなたか」を先に選ぶ（裁定 59-2）。
     ⚠️ ここで担当者の行は作らない —— 実際に生えるのは客が iPad で名前を確かめた後。 */
  /* ⚠️ ref で持つ（state ではなく）—— 明細を送り直す `pushCounterDetails` は
     tab の依存だけで作り直されるので、state だと 1 つ前の担当者を積む便が出る。 */
  const pickedContactRef = useRef<CustomerContact | null>(null);
  /** 候補行で PC が選んだ司機（Q-21）。選んだ客と一致するときだけ、受付を出すときに iPad へ渡す */
  const driverPickRef = useRef<{ customerId: number; contact: CustomerContact } | null>(null);
  /** 同じ司機の写し（釦を出すかの描画用。送る中身は上の ref） */
  const [driverPick, setDriverPick] = useState<{ customerId: number; id: number; name: string } | null>(null);
  /** 車号の候補から選んだ客の「前回この車で来た司機」（★の印だけ・裁定 175）。選んだ客が変われば使わない。再読込で消える（★なしで最近の順に並ぶだけ） */
  const [plateLastDriver, setPlateLastDriver] = useState<{ customerId: number; contactId: number | null } | null>(null);
  /* 写しを「この担当者の物」として引き渡すための id（便5・V109）。
     ⚠️ 受付ごとに捨てる —— 前の客の担当者へ写しが付くのは最悪の形。 */
  const collectedContactIdRef = useRef<number | null>(null);
  /* 🔴 担当者の行を書いている<b>最中</b>の約束（便5）。
     `attach-slip` はこれを待ってから飛ぶ —— 待たないと
     <b>contactId が空のまま</b>写しが渡り、会社の行として入る（V109 が解こうとした形そのもの）。
     ⚠️ この取りこぼしは<b>どのテストも赤くしない</b>: 空の contactId でも写しは入るので、
     例外も失敗も出ず、ただ<b>置き場所だけが違う</b>（他窓の指摘・2026-09-18）。 */
  const corporateWriteRef = useRef<Promise<void> | null>(null);
  /**
   * 受け取り済みの受付。伝票を保存できたらこれと結び付ける（V94）。
   *
   * <p>🔴 結ばないと署名の {@code slip_id} が NULL のままで、三連票の
   * 「ごサイン」枠が<b>空で刷られる</b> —— 例外も出ず、誰も気づかない。</p>
   *
   * <p>⚠️ <b>state ではなく ref。</b> 保存の callback は巨大で依存配列に入れられず、
   * state だと<b>古い受付 id を掴んだまま</b>結んでしまう（別の客の署名が
   * この伝票に付く）。ref なら常に最新を読む。描画には使わないので state は要らない。</p>
   */
  const collectedCounterSessionIdRef = useRef<string | null>(null);
  /* 収下した受付そのもの（申告を含む）。初めての客は収下の時点で顧客が居ないので、保存で新客を作った後に
     申告を流し直す材料として控える（本番 2026-09-25・46684 の電話が主档へ入らなかった）。id の控えと同じ所で空にする。 */
  const collectedCounterSessionRef = useRef<CounterSession | null>(null);
  useEffect(() => {
    const receive = (event: Event) => {
      const result = (event as CustomEvent<CounterRestartedEvent>).detail;
      if (result?.tabId !== tabId) return;
      counterDispatchIntentEpoch.current += 1;
      try { discardCounterSession(tabId, result.oldSessionId); }
      catch { toast.error(t('counterStrip.resetStorageFailed'), { duration: 15000 }); }
      activeCounterSessionIdRef.current = result.managementOnly ? null : result.sessionId;
      counterLatestSessionRef.current = null;
      collectedCounterSessionIdRef.current = null;
      collectedCounterSessionRef.current = null;
      pickedContactRef.current = null;
      collectedContactIdRef.current = null;
      setCounterLiveSession(null);
      setCounterSession({ id: result.sessionId, who: result.who, managementOnly: result.managementOnly });
    };
    window.addEventListener(COUNTER_RESTARTED_EVENT, receive);
    return () => window.removeEventListener(COUNTER_RESTARTED_EVENT, receive);
  }, [tabId, t]);
  useEffect(() => {
    if (counterSession && counterLiveSession?.id === counterSession.id) rememberCounterTabSession(tabId, counterLiveSession);
  }, [tabId, counterSession, counterLiveSession]);
  const currentCounterIdentitySessionId = () =>
    activeCounterSessionIdRef.current ?? collectedCounterSessionIdRef.current;

  /** 操作員が取り消した受付（2026-11-25 本番 104037: 回線が切れて待っていた保存が、取消の後に伝票を作った） */
  const cancelledReceiptsRef = useRef<ReadonlySet<string>>(new Set());
  const handleOperatorCancel = useCallback((sessionId: string, phase: CounterCancelPhase) => {
    cancelledReceiptsRef.current = counterCancelMarked(cancelledReceiptsRef.current, sessionId, phase);
    if (!counterCancelReleasesPointer(sessionId, phase, collectedCounterSessionIdRef.current)) return;
    // もう結べない受付を覚えたままだと、印刷が「署名がまだ結ばれていない」で止まり続ける
    collectedCounterSessionIdRef.current = null;
    collectedCounterSessionRef.current = null;
    collectedContactIdRef.current = null;
  }, []);

  const counterSessionDiscarded = useCallback((sessionId: string) => {
    try { return isCounterSessionDiscarded(tabId, sessionId) || isCounterDispatchQuarantined(tabId, sessionId); }
    catch {
      toast.error(t('counterStrip.resetStorageFailed'), { duration: 15000 });
      return true; // 保存状態が読めない時に前の客を推測で戻さない
    }
  }, [tabId, t]);
  const discardCounter = useCallback((sessionId: string) => {
    let persisted = true;
    try { discardCounterSession(tabId, sessionId); }
    catch { persisted = false; toast.error(t('counterStrip.resetStorageFailed'), { duration: 15000 }); }
    void releaseCounterSessionFromTab(sessionId).catch(() => {
      if (persisted) toast.warning(t('counterStrip.resetReleaseFailed'), { duration: 10000 });
    });
  }, [tabId, t]);

  /**
   * 🔴 <b>画面を読み直しても、走っている受付を見失わない</b>（通し検収 2026-09-15 で発見）。
   *
   * <p>受付の id は <code>useState</code> にしか無かったので、操作員が再読込した瞬間
   * （あるいはブラウザが勝手に読み直した瞬間）に帯が画面から消えていた。
   * 客はまだ iPad を触っているのに、PC からは<b>明細も送れず・受け取れず・取消もできず・
   * 「係員を呼ぶ」にも気づけない</b> —— 裁定 3-1 が「消すと走っている受付が画面から
   * 到達不能になる」と言っている、当のその状態。</p>
   *
   * <p>後端には最初から <code>GET /counter/sessions?pcTabKey=</code> が在り、
   * <code>listCounterSessionsByTab</code> も書いてあったが、
   * <b>呼び出す人が誰も居なかった</b>（memory: <code>last-hop-never-connected</code>）。
   * ここが「隣へ渡す 1 ホップ」。</p>
   *
   * <p>⚠️ 拾うのは<b>この伝票タブが起こした</b>受付だけ（後端が <code>pc_tab_key</code> で絞る）。
   * 別のタブの客の帯がここに出ると、宛先を偽って名乗ることになる。</p>
   */
  useEffect(() => {
    let alive = true;
    const finishOperation = beginCounterTabOperation(tabId);
    markCounterTabRestoreUnknown(tabId);
    setCounterRestoreFailed(false);
    const resetAtRequest = useSlipTabStore.getState().getTab(tabId)?.counterResetAt;
    void (async () => {
      try {
        const live = await listCounterSessionsByTab(tabId);
        if (!alive) return;
        const current = useSlipTabStore.getState().getTab(tabId);
        if (!current) return;
        completeCounterTabRestore(tabId, live);
        if (live.length === 0) return;
        // 新規より前に始めた復元が遅れて届いた場合も、旧客の収下を戻さない。
        const eligible = live.filter((session) => {
          const staleReset = resetAtRequest !== current.counterResetAt && counterRestoredAsCollected(session);
          if (staleReset || isCounterSessionDiscarded(tabId, session.id)) {
            discardCounter(session.id); // 解放失敗は次の再読込でも再試行する。画面には戻さない。
            return false;
          }
          // 同じタブ ID に残った前の客の「収下済み未結び付け」は、いまの客（車号・顧客が違う）へ戻さない
          if (!counterRestoredBelongsToTab(session, current)) return false;
          return true;
        });
        const s = eligible[0];
        if (!s) return;
        setCounterSession((prev) => prev ?? {
          id: s.id,
          managementOnly: isCounterDispatchQuarantined(tabId, s.id),
          // 押した時点の宛先はもう手元に無いので、いま判る材料で名乗り直す
          who: s.plateNo || '',
        });
        /* 🔴 受け取り済み・未結び付けで戻った受付は「受け取った受付」として持つ —— 保存で結び付けが走る
           （0 の決定 2026-09-27。#389 の自動受け取りの後に再読込すると、署名・証件・申告が伝票に付かなかった） */
        if (!counterSessionDiscarded(s.id) && counterRestoredAsCollected(s) && collectedCounterSessionIdRef.current == null) {
          collectedCounterSessionIdRef.current = s.id;
          collectedCounterSessionRef.current = s;
        }
      } catch {
        // Unknown is not an empty reception. Keep the tab and a same-tab retry exit for every existing owner role.
        if (alive) setCounterRestoreFailed(true);
      } finally { finishOperation(); }
    })();
    return () => { alive = false; finishOperation(); };
  }, [tabId, counterSessionDiscarded, discardCounter, counterRestoreRetry, tab?.counterRestoreAt]);

  /**
   * この PC の既定 iPad が繋がっているか（大王の裁定 2026-09-18・②）。
   *
   * <p>店から引く —— タブは全部同時に DOM に居るので、フックで各自に持たせると
   * 同じ問いを枚数ぶん輪詢することになる。</p>
   */
  const counterDeviceReadiness = useCounterDeviceStore((s) => s.state?.readiness ?? null);
  /** 送り先の iPad（今日の回から決まる・V123）。無ければ今日の受付がまだ始まっていない */
  const counterDispatchDeviceId = useCounterDeviceStore((s) => s.dispatch?.deviceId ?? null);
  // OCR で客が会社名を直した印（10-18 草稿 v2）: 会社名の横の小字。保存したら出さない
  const counterCompanyChecks = useCounterDeviceStore((s) => s.state?.companyChecks);
  const customerCorrected = correctedCompanyFor(counterCompanyChecks, tab);
  const counterDispatchTestMode = useCounterDeviceStore((s) => s.dispatch?.testMode ?? false);
  /* 🔴 PC は平板を自分では選ばない（大王 2026-10-19 草稿 v1）。選んでいなくても並ぶ平板が居れば押せ、
     押すと「どの端末へ送りますか？」（ensureDispatchReady）。並ぶのがテストの平板なら釦も名乗る */
  const counterPickAvailable = useCounterDeviceStore((s) => s.candidates.length > 0);
  const counterPickTestMode = useCounterDeviceStore((s) => s.candidates[0]?.testMode ?? false);
  /* 🔴 営業中なのにつながっている OCR 端末が 0 台（大王 2026-10-20 ④）。押すと送らずに案内の枠（ensureDispatchReady） */
  const counterNoTerminal = useCounterDeviceStore(noConnectedOcrTerminal);

  const counterEntry = useMemo(
    () => resolveCounterEntry({
      deviceChosen: counterDispatchDeviceId != null,
      pickAvailable: counterPickAvailable,
      noTerminal: counterNoTerminal,
      testMode: counterDispatchDeviceId != null ? counterDispatchTestMode : counterPickTestMode,
      // 🔴 車号も名前も無くても渡せる（大王 2026-09-26・Q-20260926-09）。客が iPad で入れる。
      //    顧客が選ばれていれば説明が宛先を名乗るだけ（裁定 2026-09-17）
      customerChosen: tab?.customerId != null && Boolean(tab?.customerName),
      /* 🔴 「状態に残っているか」ではなく「まだ iPad を占めているか」
         （大王 2026-09-19「点击取消以后我就没办法再上传了」）。作廃した受付が
         状態に残っている限り釦が永久に灰色だった。判断は純関数が持つ。
         🔴 署名後の自動収下で「押さえていない」になっても、客が OCR に居る間は灰色のまま（大王 2026-10-15） */
      active: counterSession != null && (counterSession.onDevice ?? true),
      // 🔴 電源の入っていない iPad へは渡せない（大王 2026-09-18）。
      //    null =「まだ判らない」で押せる側に倒れる（後端が 409 で最終判断）
      deviceReadiness: counterDeviceReadiness,
      // 済んだ伝票（印刷済・記入済・作廃）は渡さない —— 受付条の「閉じる」「身分証が出せない」と同じ判断（BOARD #40）
      slipFinished: tab ? counterSlipFinished(getVisualState(tab)) : false,
    }),
    [tab, counterSession, counterDeviceReadiness, counterDispatchDeviceId, counterDispatchTestMode, counterPickAvailable, counterPickTestMode, counterNoTerminal]
  );

  /* 開単の「個人／法人／その他」の既定に使う、打った名前だけの後端判定（大王 2026-10-14）。名前ごとに 1 回・失敗は黙って無視（止めない） */
  const [nameGuess, setNameGuess] = useState<{ name: string; kind: CustomerKind } | null>(null);
  // 名前の判定が要るのは新しいお客様の開単だけ（主档のある客は証件状態・販売と固まった伝票は区分を出さない）。
  // それ以外では問い合わせない —— 1 文字打つごとに要らない要求を飛ばさない（A 2026-10-14 P3）
  const guessWanted = !!tab && tab.customerId == null && tab.slipType !== 'SALE' && !isLockedVisualState(getVisualState(tab));
  const guessName = guessWanted ? tab?.customerName?.trim() ?? '' : '';
  useEffect(() => {
    if (!guessName) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      void guessNameKind(guessName).then(kind => { if (alive && kind) setNameGuess({ name: guessName, kind }); });
    }, 300);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [guessName]);
  const currentNameGuess = nameGuess && nameGuess.name === guessName ? nameGuess.kind : undefined;
  /** いまの区分（手で選んだ ?? 主档 ?? 名前の判定 ?? 個人）。合成は `counterCustomerKind` 1 か所 */
  const counterKind = counterCustomerKind({
    choice: counterKindChoice(tab), customerId: tab?.customerId,
    stored: idDoc.status?.customerKind, inferred: idDoc.status?.customerCategory, nameGuess: currentNameGuess,
  });
  const counterKindCheck = counterKindGate(counterKind, tab?.customerName, currentNameGuess,
    { choice: counterKindChoice(tab), customerId: tab?.customerId });

  /* ── 署名の前なら、取り消さずにお客様を切り替える（大王 2026-12-21）。勧めるかの判断は utils/counterCustomerSwap ──
     渡した後に押した「個人／法人」は、切り替えが済むまで伝票へ書かない —— 先に書くと、iPad が前の区分のまま
     「明細を送る」と保存だけが新しい区分で走る。受付・客・新しいお客様のどれかが変われば捨てる */
  const [waitingKind, setWaitingKind] = useState<{ kind: CustomerKind; sessionId: string; customerId: number | null; resetAt: number | undefined } | null>(null);
  const counterSwapBase = {
    slipType: tab?.slipType, slipFinished: tab ? counterSlipFinished(getVisualState(tab)) : true,
    managementOnly: !!counterSession && !!counterSession.managementOnly,
    live: counterLiveSession, sessionId: counterSession?.id, sent: counterSession?.sent, customerId: tab?.customerId,
  };
  const kindSwitchable = counterKindSwitchable(counterSwapBase);
  const [counterPreparing, setCounterPreparing] = useState(false);
  // 切り替えを送っている間も押せない —— 途中で押し戻しても、送るのは押した瞬間の区分のため
  const counterKindLocked = counterSession != null && (counterSession.holdsDevice ?? true) && (!kindSwitchable || counterPreparing);
  const kindWaiting = kindSwitchable && waitingKind && waitingKind.sessionId === counterSession?.id
    && waitingKind.customerId === (tab?.customerId ?? null) && waitingKind.resetAt === tab?.counterResetAt ? waitingKind.kind : null;
  const shownKind = kindWaiting ?? counterKind;
  const shownKindHint = kindWaiting ? counterKindGate(kindWaiting, tab?.customerName, currentNameGuess).hint : counterKindCheck.hint;
  const counterSwapInput = { ...counterSwapBase, who: counterSession?.who ?? '', customerName: tab?.customerName,
    operatorPickedCustomerId: tab?.operatorPickedCustomerId, pendingKind: kindWaiting, driver: driverPick };
  const counterSwap = counterCustomerSwap(counterSwapInput);
  /** 受付条の読込（描画の外）からも同じ材料で判断する */
  const counterSwapInputRef = useRef(counterSwapInput);
  counterSwapInputRef.current = counterSwapInput;
  const changeCounterKind = (kind: CustomerKind) => {
    if (!tab) return;
    const customerId = tab.customerId ?? null;
    // iPad が見ているのは「法人かどうか」だけ。そこが変わらない押し方はその場で伝票へ書いてよい
    if (kindSwitchable && counterSession?.sent && (kind === 'CORPORATE') !== counterSession.sent.corporate) {
      setWaitingKind({ kind, sessionId: counterSession.id, customerId, resetAt: tab.counterResetAt });
      return;
    }
    setWaitingKind(null);
    if (kind !== counterKind || !counterSession) updateFields(tabId, { customerKindChoice: { kind, customerId, resetAt: tab.counterResetAt } });
  };

  /* ── 開単の客区（大王 2026-10-27・D 草稿 FQuHo5zih33sREg6eHfPhN）。判断は utils/slipCustomerInline ── */
  /** ②「✎ 修正」の面板を開いているか */
  const [slipFixOpen, setSlipFixOpen] = useState(false);
  /** 直した後の緑「✓ 修正済」（この客・このタブでだけ。別の客を選べば消える） */
  const [slipFixed, setSlipFixed] = useState<{ customerId: number; text: string; title: string } | null>(null);
  const slipFixState = correctionButtonState({
    customerId: tab?.customerId, slipStatus: tab?.slipStatus, hasName: !!tab?.customerName?.trim(),
  });
  const slipFixedChip = slipFixed && slipFixed.customerId === tab?.customerId ? slipFixed : null;
  /** 個人事業主の伝票の名義（屋号／個人・裁定 171〔仮番〕）。開関・札・枠の字は全部この 1 本から */
  const slipName = tab ? slipNameForTab(tab) : null;
  const slipNamePersonal = !!slipName?.switchVisible && slipName.mode === 'PERSONAL';
  /** 屋号のときは枠に屋号を見せる（見せるだけ・入力値は本人の名前のまま。打つときは本人の名前に戻る） */
  const slipNameTradeShown = !!slipName?.switchVisible && slipName.mode === 'TRADE' && !!slipName.printedTradeName;
  /** ③ 会社名義の車。聞くのは車号＋車牌詳細 3 つ・個人名が揃ったときだけ（推測しない） */
  const plateOwnerQ = plateOwnerQuery({
    plateNo: tab?.plateNo, region: tab?.pendingPlateRegion, plateClass: tab?.pendingPlateClass, kana: tab?.pendingPlateKana,
    customerName: tab?.customerName, kind: counterKind, slipType: tab?.slipType,
    locked: tab ? isLockedVisualState(getVisualState(tab)) : true,
  });
  const plateOwnerQKey = plateOwnerQ ? `${plateOwnerQ.plateNo}|${plateOwnerQ.region}|${plateOwnerQ.plateClass}|${plateOwnerQ.kana}` : '';
  const [plateOwner, setPlateOwner] = useState<{ q: string; owner: PlateOwner } | null>(null);
  const [vehicleBarMarks, setVehicleBarMarks] = useState<{ declined: string | null; dismissed: string | null; reopened: string | null }>(
    { declined: null, dismissed: null, reopened: null });
  const [vehicleBarBusy, setVehicleBarBusy] = useState(false);
  useEffect(() => {
    if (!plateOwnerQ) return;
    const ctrl = new AbortController();
    /* 打っている途中で何度も聞かない（車牌詳細は 1 字ずつ入る） */
    const timer = window.setTimeout(() => {
      slipCustomerApi.getPlateOwner(plateOwnerQ, ctrl.signal)
        .then(owner => setPlateOwner(owner ? { q: plateOwnerQKey, owner } : null))
        .catch(() => { /* 提示だけ。読めなければ出さない（営業を止めない） */ });
    }, 400);
    return () => { ctrl.abort(); window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- plateOwnerQKey が plateOwnerQ の中身そのもの
  }, [plateOwnerQKey]);
  const liveOwner = plateOwnerQ && plateOwner?.q === plateOwnerQKey ? plateOwner.owner : null;
  const vehicleBarKey = plateOwnerKey(plateOwnerQ, liveOwner?.customerId);
  const vehicleBar = companyVehicleState({
    key: vehicleBarKey, declinedKey: vehicleBarMarks.declined, dismissedKey: vehicleBarMarks.dismissed,
    reopenedKey: vehicleBarMarks.reopened, itemsStarted: itemsStarted(tab?.items ?? []),
  });
  /**
   * 便5: この受付は法人か。
   *
   * <p>手で選んだ ?? 人の上書き ?? 後端の推定（合成は `counterCustomerKind` → `resolveCustomerKind`）。
   * 🔴 <b>新しいお客様も法人で送れる</b>（大王 2026-10-14・Q1〜Q4。旧注記「顧客が決まっていない受付は法人にしない」を覆す）——
   * 操作員が法人を選ぶか、名前に法人格がある時。会社はこれまでどおり OCR 側の「会社待ち」で PC が客户名から作って指定する
   * （`awaitingNewCompany`・2026-10-10 裁定）。法人で客户名が空なら渡さない（`counterKindGate`）。</p>
   */
  const isCorporateCounter = counterKind === 'CORPORATE';

  /**
   * 「このお客様を iPad へ」。端末が塞がっていれば 409 —— 先に「一時中断」を押す（裁定 62-5a）。
   *
   * @param contact 法人のとき、操作員が選んだ担当者。「はじめての方」なら null
   */
  // 受付の分類を「まだ不明 → 個人」に落とさない。徽章の非同期描画とは別に送信前に確定する。
  const readCounterCustomer = useCallback(async (kindOverride?: CustomerKind | null) => {
    const choice = kindOverride ?? counterKindChoice(tab);
    if (tab?.customerId == null) {
      // 新しいお客様: 手の選択 ?? 名前の後端判定。判定が取れなければ個人（止めない）
      const name = tab?.customerName?.trim() ?? '';
      let guess = nameGuess && nameGuess.name === name ? nameGuess.kind : undefined;
      // 販売は区分を選ばせない（Q1 の対象外）→ 判定を待たない。従来どおり個人で送る
      if (!choice && name && !guess && tab?.slipType !== 'SALE') guess = await guessNameKind(name, NAME_GUESS_SEND_WAIT_MS);
      const kind = counterCustomerKind({ choice, customerId: null, nameGuess: guess });
      if (counterKindGate(kind, name, guess).blocked) throw new Error(t('counterKind.corporateNeedsNameHint'));
      return { corporate: kind === 'CORPORATE', company: undefined };
    }
    const status = choice ? undefined : idDoc.status ?? (await idDocumentApi.getStatus(tab.customerId)).data;
    const kind = choice ?? resolveCustomerKind({ stored: status?.customerKind, inferred: status?.customerCategory }).value;
    if (!kind) throw new Error(t('counterHandoff.customerLoadFailed'));
    if (kind !== 'CORPORATE') return { corporate: false, company: undefined };
    const { data } = await customerApi.getById(tab.customerId);
    if (!data || data.id !== tab.customerId) throw new Error(t('counterHandoff.customerLoadFailed'));
    // 住所と電話は同じ主档の応答から取る。タブへ住所が反映される速さに依存させない。
    return { corporate: true, company: data };
  }, [tab, nameGuess, idDoc.status, t]);

  const counterContextCurrent = useCallback(() => {
    const current = useSlipTabStore.getState().tabs.find(x => x.id === tabId);
    return !!tab && isCurrentCustomerRegistration(current, tab)
      && current?.counterResetAt === tab.counterResetAt && current?.slipType === tab.slipType;
  }, [tabId, tab]);
  /* 🔴 P0 A（大王 2026-10-10「客人先签字，打印前在电脑上认人」）: 印刷の門の三択（待ち受けの Promise）と「検索して選ぶ」中の受付 */
  const [identityPrompt, setIdentityPrompt] = useState<{ sessionId: string; resolve: (decided: boolean) => void } | null>(null);
  /* 🔴 署名なしで強制印刷（大王 2026-10-14「绝对强制，别再挡营业」・草稿 D pc-force-print-v1 採用）。
     forcePrintRef が立っている間の保存・印刷は受付・署名・表示資料・認人を一切見ない（後端も forcePrint で同じ門を通さない）。
     forcePrintBlocked は赤帯を出さずに止めた（署名待ち・下書きへ回した等）印 —— 赤い釦は止められたときだけ出す（②） */
  const forcePrintRef = useRef(false);
  const forcePrintRunningRef = useRef(false);
  /* 外場へ戻してあるのに「戻すを取り消す」が届かないときの強制印刷（D 草稿 v2・大王 10-19）。立っている間だけ戻しの門を通す */
  const fieldForceRef = useRef(false);
  const [forcePrintBlocked, setForcePrintBlocked] = useState(false);
  // 右下の赤い釦の枠を持っているか（前の描画の値が要る・判断は forcePrintBarHeld）
  const [forcePrintBarSlot, setForcePrintBarSlot] = useState(false);
  const [identitySearchSession, setIdentitySearchSession] = useState<string | null>(null);
  const [storedFront,setStoredFront]=useState<{context:StoredFrontContext;accountName:string;resetAt:number|undefined;slipType:string|undefined} | null>(null);
  /** 旧写しを自動採用した受付。帯は閉じても、この受付の間は「以前の証件を使いました [OCR で読み直す]」を残す（大王 2026-10-15 草稿 v2） */
  const [storedFrontAdopted,setStoredFrontAdopted]=useState<{sessionId:string;deviceId:string}|null>(null);
  /** 旧写しの自動採用が長引いている（帯は描かない・小札で言う・大王 2026-11-25） */
  const [storedFrontPending,setStoredFrontPending]=useState<{sessionId:string;phase:StoredFrontPending}|null>(null);
  /** 直近に出した旧写しの帯（閉じた後も覚えておく）。「証明書がない」の札の「前回の写しを使う」で出し直す（大王 2026-10-17 草稿 v2） */
  const storedFrontLastRef=useRef<typeof storedFront>(null);
  useEffect(()=>{if(storedFront)storedFrontLastRef.current=storedFront;},[storedFront]);
  const storedFrontMatches=useCallback((sf:typeof storedFront)=>{
    if(!sf||useSlipTabStore.getState().activeTabId!==tabId)return false;
    const current=useSlipTabStore.getState().getTab(tabId);
    return !!current&&current.customerId===sf.context.customerId
      &&current.counterResetAt===sf.resetAt&&current.slipType===sf.slipType
      &&activeCounterSessionIdRef.current===sf.context.sessionId
      &&sameStoredFrontVehicle(storedFrontVehicle(current),sf.context.vehicle);
  },[tabId]);
  const storedFrontCurrent=useCallback(()=>storedFrontMatches(storedFront),[storedFront,storedFrontMatches]);
  const counterPreparingRef = useRef(false);
  /* 前のお客様の確認画面が iPad に出たまま（大王 2026-10-06「直到 PC 关闭」）: 自動では譲らない。
     PC の操作員が「前のお客様の画面を閉じて渡しますか？」に答えたときだけ、閉じてから渡し直す */
  const [passNext, setPassNext] = useState<{ residentSessionId: string; retry: () => Promise<void> } | null>(null);
  const [passNextBusy, setPassNextBusy] = useState(false);

  const sendToCounterRef = useRef<((contact: CustomerContact | null, customer: Awaited<ReturnType<typeof readCounterCustomer>>, replace?: CounterReplace) => Promise<void>) | null>(null);
  const sendToCounter = useCallback(async (contact: CustomerContact | null, customer: Awaited<ReturnType<typeof readCounterCustomer>>, replace?: CounterReplace) => {
    // 切り替えはいま接客中の iPad のまま（操作員が途中で送り先を選び直していても、別の台へは飛ばさない）
    const deviceId = replace?.deviceId ?? currentDispatchDeviceId();
    if (!deviceId) return;
    const who = tab?.customerName || tab?.plateNo || '';
    const finishCounterOperation = beginCounterTabOperation(tabId);
    try {
      const { corporate: isCorporateCounter, company } = customer;
      if (!counterContextCurrent()) { toast.error(t('counterHandoff.customerChanged')); return; }
      const id = await requestCounterSession({
        deviceId,
        pcTabKey: tabId,
        plateNo: tab?.plateNo || null,
        customerId: tab?.customerId ?? null,
        replaceUnsignedSessionId: replace?.sessionId,
        /* 🔴 本人確認が要るかはサーバーが明細から決める（大王 2026-10-11・`identityCheck`）。収購は今の明細を必ず添える ——
           銅なし・1 万円未満と判れば OCR は氏名と署名だけ、判らなければ厳格（全名・電話・住所）。判断は後端の 1 か所だけ */
        verificationItems: tab?.slipType === 'SALE' ? undefined : quickVerificationItems(tab?.items ?? []),
        // 🔴 渡す前に保存した伝票を控える。控えが無いと本次の来店者の署名を結べず、印刷が止まった（本番 No.102801）
        savedSlipIds: tab?.slipType === 'SALE' ? undefined : groupSlipsOfTab(tab).map(slip => slip.id),
        // 🔴 客に見せてよいのは本人確認の材料だけ（裁定 B-5）。
        //    主档の住所・電話をここへ積まない —— 人違いのまま他人の情報が出る
        displayJson: JSON.stringify({
          mode: tab?.slipType === 'SALE' ? 'SALE' : 'PURCHASE',
          ...(tab?.slipType === 'SALE' ? { tax: counterDisplayTotal(tab.taxAmount), taxRate: tab.taxRate ?? DEFAULT_TAX_RATE,
            subtotal: counterDisplayTotal((tab.totalAmount ?? 0) - (tab.taxAmount ?? 0)) } : {}),
          name: tab?.customerName || undefined,
          plateNo: tab?.plateNo || undefined,
          /* 🔴 ナンバー三項も送る（裁定 71-1・2026-09-18）。住所の裁定 70-4 とは<b>逆方向</b>で、
             主档の値でも客の画面へ出してよい —— 大王が代価（人違いのとき他人のナンバーが
             客の目に入る）を承知のうえで決めた。理由は「ナンバーは自宅住所ほど機微ではなく、
             その車は現に外に停まっている」。
             ⚠️ <b>送り手は 2 か所ある</b>（ここと `pushCounterDetails`）。`updateDisplay` は
             列ごと上書きなので、片方が落とすと iPad 上でその鍵が消える。 */
          plateRegion: tab?.pendingPlateRegion || undefined,
          plateClass: tab?.pendingPlateClass || undefined,
          plateKana: tab?.pendingPlateKana || undefined,
          /* 履歴の車を押した印（裁定 204）。送り手 2 か所とも積む。列ごと上書きなので、印の無い送信で受付の印も消える */
          historyCar: historyCarDisplayMark(tab),
          ...splitTurnDisplay(tabId, false),
          /* この伝票を個人名義で切るなら、iPad に登録番号の確認を出さない（番号を刷らない伝票・屋号 PR-B2） */
          slipNamePersonal: tab && slipNamePayload(tab).invoiceNumberSuppressed === 'PERSONAL' ? true : undefined,
          /* 証明書で認めない人を開単の喇叭で今回だけ黙らせた合図。印はサーバが書く（認める人なら無視される・大王 2026-11-08） */
          voiceOnceMuted: tabVoiceOnceMuted(tab) || undefined,
          /* 🔴 控えのご住所・生年月日は<b>送らない</b>（根の裁定表 2026-09-25「住所・生年月日は従来どおり出さない」・Q-20）。
             2026-09-18 に一時送っていたが戻した。iPad の白名単にも鍵は無い。
             会社は名称と<b>主档の会社電話</b>だけを送る（住所は送らない）。作り方は `companyDisplay` の 1 か所。 */
          /* 🔴 法人の 3 件（便5）。⚠️ <b>送り手は 2 か所</b>（ここと `pushCounterDetails`）——
             `updateDisplay` は列ごと上書きなので、明細を送った瞬間に法人の頁が
             個人の頁へ化ける。`counterCorporateDisplay.guard.test.ts` が両方に在ることを釘付けにする。
             ⚠️ 会社の名称・所在地は主档から送る（裁定 B-5 の明示的な例外）——
             法令が台帳に要求している当の項目で、しかも登記されて誰でも引ける公開情報。
             担当者の氏名も送るが、これは<b>操作員がいま選んだ人</b>であって名簿全体ではない。 */
          partyKind: isCorporateCounter ? 'CORPORATE' : undefined,
          /* 便5・裁定 F-2: 初回のお客様にだけ「登録形式」の 1 枚を出すための真偽値。
             🔴 <b>顧客 id は送らない</b> —— iPad が要るのは「初めてか否か」だけ（裁定 B-12）。
             ⚠️ 送り手は 2 か所。`updateDisplay` は列ごと上書きなので、片方に足し忘れると
             明細を送った瞬間に鍵が消え、<b>常連にも登録形式を訊く</b>ようになる。 */
          returning: tab?.customerId ? true : false,
          company: isCorporateCounter ? companyDisplay(company, tab?.customerName || undefined) : undefined,
          contact: tab?.slipType !== 'SALE' && isCorporateCounter && contact ? {
            id: contact.id,
            name: contact.name,
            furigana: contact.furigana ?? undefined,
            // 選んだ担当者の電話（担当者の頁へ先に入れる・客が直せる）
            phone: contact.phone || undefined,
          } : undefined,
        }),
        consentVersion: COUNTER_CONSENT_VERSION,
      });
      noteCounterDispatched(id, pcTraceKeyRef.current);
      // POST 済みの受付はもう iPad を占めている。切替後でも元の宛先の帯を残し、取消・中断の出口を失わせない。
      const sameCustomer = counterContextCurrent();
      // 原子的な切替が成功した時だけ前の受付を捨てる（失敗なら前の人の受付はそのまま続く）
      if (replace) {
        try { discardCounterSession(tabId, replace.sessionId); }
        catch { toast.error(t('counterStrip.resetStorageFailed'), { duration: 15000 }); }
        counterIdExitRef.current = null;
        setNameMismatch(null); setCounterChanges(null); setCounterLiveSession(null); setWaitingKind(null);
        if (sameCustomer) customerSelectionEpoch.current += 1; // 前の人の受付から飛んでいる引き当てを捨てる
        if (sameCustomer && replace.kind) updateFields(tabId, { customerKindChoice: { kind: replace.kind, customerId: tab?.customerId ?? null, resetAt: tab?.counterResetAt } });
      }
      collectedCounterSessionIdRef.current = null;
      collectedCounterSessionRef.current = null;
      collectedContactIdRef.current = null;
      pickedContactRef.current = null;
      corporateWriteRef.current = null;
      activeCounterSessionIdRef.current = id;
      // 明細を送るとき（pushCounterDetails）も同じ司機を載せ直す（落とすと iPad の司機が消える）
      if (sameCustomer && contact) pickedContactRef.current = contact;
      if (!sameCustomer) {
        try { quarantineCounterDispatch(tabId, id); }
        catch { toast.error(t('counterStrip.resetStorageFailed'), { duration: 15000 }); }
      }
      if (sameCustomer) counterLatestSessionRef.current = { id, pcTabKey: tabId,
        customerId: tab?.customerId ?? undefined, mode: tab?.slipType === 'SALE' ? 'SALE' : 'PURCHASE' };
      setCounterSession({ id, who, managementOnly: !sameCustomer, sent: { customerId: tab?.customerId ?? null, name: tab?.customerName ?? '',
        corporate: isCorporateCounter, contactId: contact?.id ?? null, contactName: contact?.name } });
      rememberCounterTabSession(tabId, { id, deviceId, status: 'PENDING' });
      if(sameCustomer&&tab?.customerId&&tab.slipType!=='SALE'&&!customer.corporate){
        setStoredFront({context:{sessionId:id,deviceId,pcTabKey:tabId,customerId:tab.customerId,
          testMode:counterDispatchTestMode,vehicle:storedFrontVehicle(tab)},accountName:who,
          resetAt:tab.counterResetAt,slipType:tab.slipType});
      } else if(sameCustomer&&tab?.customerId&&tab.slipType!=='SALE'&&customer.corporate&&contact?.id){
        // 法人の司機直接署名（Q-21）: 選んだ司機の旧写しが厳密に使えれば自動採用し、OCR 端は署名へ直行する
        setStoredFront({context:{sessionId:id,deviceId,pcTabKey:tabId,customerId:tab.customerId,contactId:contact.id,
          testMode:counterDispatchTestMode,vehicle:storedFrontVehicle(tab)},accountName:who,
          resetAt:tab.counterResetAt,slipType:tab.slipType});
      } else if (replace) setStoredFront(null); // 前の人の旧写しの帯を残さない
      if (sameCustomer) toast.success(t(replace ? 'counterSwap.done' : 'counterStrip.sent'));
      else toast.error(t('counterHandoff.customerChanged'));
    } catch (e) {
      const resident = counterIpadResidentSession(e);
      if (resident) {
        setPassNext({ residentSessionId: resident, retry: () => sendToCounterRef.current?.(contact, customer, replace) ?? Promise.resolve() });
        return;
      }
      // 切り替えの断りは後端の一文だけで足りる（前の人の受付はそのまま。「誰が使っているか」は自分のタブ）
      if (replace) { toast.error(getApiErrorMessage(e, t('counterSwap.failed'))); return; }
      /* 🔴 <b>409 を「接客中」と言い換えない</b>（2026-09-18）。
         409 が意味するものは 1 つではなくなった —— 「その iPad は別の客の接客中」に加えて
         「その iPad が応答していない（電源が入っていない）」が入った。status だけで言い換えると、
         iPad の電源を入れるべき人に<b>「先に一時中断を押してください」</b>と言うことになり、
         押すものはどこにも無い（`merging-two-judgments-drops-vocabulary`）。
         後端は断る理由を<b>出口つきの一文</b>で返しているので、それをそのまま出す
         （`getApiErrorMessage` は応答の message を最優先で拾う）。 */
      const refusal = getApiErrorMessage(e, t('counterStrip.busy'));

      /* 🔴 <b>断られた「その瞬間」に訊き直す</b>（大王 2026-09-20）。
         手元の店（`useCounterDeviceStore`）は 10 秒おきなので、たった今 iPad を
         取った隣のタブがまだ載っていない ——「誰が使っているか」を言えないまま
         釦だけ消える便が出る。出るのは断られたときだけなので、一往復は安い。

         ⚠️ タブ一覧は購読ではなく `getState()` で読む。依存配列へ入れると、
         タブを 1 枚開け閉めするたびにこの callback が作り直される
         （memory: `effect-refires-on-callback-identity`）。 */
      let notice: CounterBusyNotice = { kind: 'PLAIN' };
      try {
        const state = await getCounterDeviceState(deviceId);
        notice = resolveCounterBusyNotice({
          live: state.live,
          openTabIds: useSlipTabStore.getState().tabs.map((x) => x.id),
          currentTabId: tabId,
          now: new Date(),
        });
      } catch {
        // 訊けなければ後端の一文だけ出す。断り自体は既に手元に在る
      }

      const face = describeCounterBusyNotice(notice, refusal, t);
      toast.error(face.message, {
        id: counterBusyToastId(deviceId),
        /* 🔴 <b>勝手に消さない</b>（大王 2026-09-20）。中に釦が在るのに数秒で消えると、
           手を伸ばす前に出口が無くなる。閉じるのは人が決める（Toaster は closeButton 済み）。 */
        duration: Infinity,
        ...(face.jumpTo && face.actionLabel
          ? { action: {
              label: face.actionLabel,
              onClick: () => useSlipTabStore.getState().setActiveTab(face.jumpTo as string),
            } }
          : { action: { label: t('counterRecovery.button'), onClick: () => openCounterRecovery(deviceId, tabId) } }),
      });
    } finally { finishCounterOperation(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab?.plateNo, tab?.customerName, tab?.customerId, tab?.customerAddress,
      tab?.pendingPlateRegion, tab?.pendingPlateClass, tab?.pendingPlateKana, tabId,
      counterContextCurrent]);
  useEffect(() => { sendToCounterRef.current = sendToCounter; }, [sendToCounter]);

  /**
   * 釦が押されたとき。車号だけでも送り、登録形式・会社・本人資料は読み取り後にお客様が確認する。
   *
   * <p>⚠️ 個人の受付は 1 手も増やさない —— ここで全員に確認を挟むと、
   * 毎日 50〜90 件の受付が 1 回ずつ止まる。</p>
   */
  type CandidateCounterIntent = { context: string; deviceId: string; intentEpoch: number; sessionId: string | null };
  /** 同名・登録番号の確認（下で定義）。渡す前にも通すため ref で前へ渡す（2026-11-13 本番・車号 1199） */
  const sameNameClearRef = useRef<((current: SlipTabState, purpose: 'save' | 'handoff') => Promise<'new' | 'picked' | 'back'>) | null>(null);
  const startCounterSession = useCallback(async (expected?: CandidateCounterIntent) => {
    if (counterPreparingRef.current || !tab || useSlipTabStore.getState().activeTabId !== tabId) return;
    // 🔴 客を選ばずに渡すと iPad は「新しいお客様」の道（会社名の頁が出ず、運転手が個人で作られる）。
    // 同じ名前・登録番号の客が居れば、渡す前に保存時と同じ窓で選ばせる。探せなければ止めない。
    if (handoffNeedsSameNameCheck(tab, !!expected)) {
      const current = useSlipTabStore.getState().getTab(tabId);
      const answer = current ? await sameNameClearRef.current?.(current, 'handoff') : 'new';
      if (answer === 'picked') toast.info(t('slip.sameName.pickedHandoff'));
      if (answer && answer !== 'new') return;
      if (useSlipTabStore.getState().activeTabId !== tabId) return;
    }
    // 送り先を確かめる（選んでいなければ選ばせる・初めての平板は 1 回確かめる・大王 2026-10-19 草稿 v1）
    if (!expected && !(await ensureDispatchReady())) return;
    if (counterPreparingRef.current || useSlipTabStore.getState().activeTabId !== tabId) return;
    const intentEpoch = expected?.intentEpoch ?? counterDispatchIntentEpoch.current;
    const sessionId = expected ? expected.sessionId : currentCounterIdentitySessionId();
    counterPreparingRef.current = true;
    setCounterPreparing(true);
    try {
      const customer = await readCounterCustomer();
      const current = useSlipTabStore.getState().getTab(tabId);
      if (useSlipTabStore.getState().activeTabId !== tabId
        || counterDispatchIntentEpoch.current !== intentEpoch
        || currentCounterIdentitySessionId() !== sessionId
        || !counterContextCurrent() || (expected && (!current
        || currentDispatchDeviceId() !== expected.deviceId
        || quickDispatchContext(current, customerSelectionEpoch.current) !== expected.context))) {
        toast.error(t('counterHandoff.customerChanged')); return;
      }
      // 既定は iPad 側で司機を選ぶ。PC の候補行で司機を選んだとき（Q-21）だけ、その司機を渡す。
      const pick = driverPickRef.current;
      await sendToCounter(pick && pick.customerId === current?.customerId && customer.corporate ? pick.contact : null, customer);
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('counterHandoff.customerLoadFailed')));
    } finally {
      counterPreparingRef.current = false;
      setCounterPreparing(false);
    }
  }, [tab, tabId, readCounterCustomer, counterContextCurrent, sendToCounter, t]);

  /** 取り消さずに切り替える（大王 2026-12-21）。前の受付を畳むのと新しい受付を起こすのは後端の 1 回の処理 */
  const swapCounterCustomer = async () => {
    const offer = counterSwap;
    if (!offer || !tab || !counterSession || counterPreparingRef.current || useSlipTabStore.getState().activeTabId !== tabId) return;
    const oldId = counterSession.id;
    if (offer.reason === 'CUSTOMER' && handoffNeedsSameNameCheck(tab, false)) {
      const answer = await sameNameClearRef.current?.(tab, 'handoff');
      if (answer === 'picked') toast.info(t('counterSwap.pickedAgain'));
      if (answer && answer !== 'new') return;
    }
    if (counterPreparingRef.current || useSlipTabStore.getState().activeTabId !== tabId) return;
    const intentEpoch = counterDispatchIntentEpoch.current;
    counterPreparingRef.current = true;
    setCounterPreparing(true);
    try {
      const old = await getCounterSession(oldId);
      if (old.signedAt || old.collectedAt || old.slipId || !['PENDING', 'IN_PROGRESS'].includes(old.status ?? '')) {
        toast.error(t('counterSwap.tooLate')); return;
      }
      const kind = offer.reason === 'KIND' ? kindWaiting : null;
      const customer = await readCounterCustomer(kind);
      if (useSlipTabStore.getState().activeTabId !== tabId || counterDispatchIntentEpoch.current !== intentEpoch
        || activeCounterSessionIdRef.current !== oldId || !counterContextCurrent()) {
        toast.error(t('counterHandoff.customerChanged')); return;
      }
      const pick = driverPickRef.current;
      await sendToCounter(pick && pick.customerId === tab.customerId && customer.corporate ? pick.contact : null, customer,
        { sessionId: oldId, deviceId: old.deviceId, kind });
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('counterSwap.failed')));
    } finally {
      counterPreparingRef.current = false;
      setCounterPreparing(false);
    }
  };
  const swapCounterCustomerRef = useRef(swapCounterCustomer);
  swapCounterCustomerRef.current = swapCounterCustomer;
  /* 快捷键（裁定 234）: 表に出ている伝票に切り替えの釦が出ている間だけ効く。既定のキーは持たない */
  useEffect(() => {
    const onShortcut = (e: Event) => {
      if ((e as CustomEvent).detail === 'counterSwapCustomer' && isActive) void swapCounterCustomerRef.current();
    };
    window.addEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
    return () => window.removeEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
  }, [isActive]);

  /* 拆単 B2: 前の人のタブから「受付を始めて」の合図（裁定 194〔仮番〕）。PC はこのタブへ切り替わっているので
     送り先の確かめ（窓）もここで出せる。もう受付を持っていれば（店員が先に渡した便）何もしない */
  const splitHandoffAt = tab?.splitHandoffAt;
  useEffect(() => {
    if (!splitHandoffAt || !isActive) return;
    useSlipTabStore.getState().setSplitRelay(tabId, { splitHandoffAt: undefined });
    if (!counterSession) void startCounterSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 合図 1 回につき 1 度だけ
  }, [splitHandoffAt, isActive]);

  /* 買取で iPad が使えないとき署名なしで進める記録（総司令 2026-10-06）。伝票の保存前に押されたら控えて、保存後に
     伝票番号つきの監査行を足す（受付があるときは受付条の釦・無いときは「iPad へ渡す」の下の小さな入口） */
  const [ipadBypassOpen, setIpadBypassOpen] = useState(false);
  const ipadBypassPendingRef = useRef<PendingIpadBypass | null>(null);
  // 同じタブで次のお客様（新しい伝票）を始めたら、前の客の控えは捨てる（別の客の伝票へ監査行を書かない・A 審 P2）
  const counterResetAtForBypass = tab?.counterResetAt;
  useEffect(() => { ipadBypassPendingRef.current = null; }, [counterResetAtForBypass]);
  const savedSlipIdForBypass = tab?.savedSlipId ?? null;
  useEffect(() => {
    const pending = ipadBypassPendingRef.current;
    if (!pending || savedSlipIdForBypass == null) return;
    ipadBypassPendingRef.current = null;
    void recordIpadUnavailableForSlip(savedSlipIdForBypass, pending.reason, pending.note).catch((error) => {
      ipadBypassPendingRef.current = pending; // 失敗したら控えを残し、次の保存でもう一度試す
      toast.error(getApiErrorMessage(error));
    });
  }, [savedSlipIdForBypass]);
  const [quickDialog, setQuickDialog] = useState<{
    snapshot: SlipTabState; context: string; company: Customer; items: ReturnType<typeof quickVerificationItems>;
    deviceId: string; replaceUnsignedSessionId?: string;
  } | null>(null);
  const quickContextCurrent = useCallback((context: string) => {
    const current = useSlipTabStore.getState().getTab(tabId);
    return !!current && quickDispatchContext(current, customerSelectionEpoch.current) === context;
  }, [tabId]);

  const openCorporateQuick = useCallback(async () => {
    if (counterPreparingRef.current || !tab || tab.slipType === 'SALE') return;
    // 送り先を確かめる（大王 2026-10-19 草稿 v1）。やめた・並ぶ平板が無ければ何もしない
    const deviceId = await ensureDispatchReady();
    if (!deviceId || counterPreparingRef.current) return;
    const snapshot = { ...tab, items: tab.items.map(row => ({ ...row })) };
    const context = quickDispatchContext(snapshot, customerSelectionEpoch.current);
    counterPreparingRef.current = true; setCounterPreparing(true);
    try {
      const customer = await readCounterCustomer();
      if (!customer.corporate || !customer.company) throw new Error(t('counterQuick.companyRequired'));
      let replaceUnsignedSessionId: string | undefined;
      if (counterSession && (counterSession.holdsDevice ?? true)) {
        if (counterSession.managementOnly || counterSessionDiscarded(counterSession.id)) throw new Error(t('counterHandoff.customerChanged'));
        const old = await getCounterSession(counterSession.id);
        if (isCorporateQuick(old) || old.signedAt || old.collectedAt || old.slipId
          || !['PENDING', 'IN_PROGRESS'].includes(old.status ?? '')) throw new Error(t('counterQuick.signedCannotReplace'));
        replaceUnsignedSessionId = old.id;
      }
      if (!quickContextCurrent(context)) throw new Error(t('counterHandoff.customerChanged'));
      setQuickDialog({ snapshot, context, company: customer.company, items: quickVerificationItems(snapshot.items), deviceId, replaceUnsignedSessionId });
    } catch (error) { toast.error(getApiErrorMessage(error, t('counterQuick.sendFailed'))); }
    finally { counterPreparingRef.current = false; setCounterPreparing(false); }
  }, [tab, counterSession, readCounterCustomer, quickContextCurrent, counterSessionDiscarded, t]);

  const sendCorporateQuick = useCallback(async (verificationId?: string) => {
    if (!quickDialog || counterPreparingRef.current) return;
    const q = quickDialog;
    if (!quickContextCurrent(q.context) || currentDispatchDeviceId() !== q.deviceId
      || (q.replaceUnsignedSessionId && activeCounterSessionIdRef.current !== q.replaceUnsignedSessionId)) {
      throw new Error(t('counterHandoff.customerChanged'));
    }
    counterPreparingRef.current = true; setCounterPreparing(true);
    try {
      const id = await requestCounterSession({ deviceId: q.deviceId, pcTabKey: tabId,
        customerId: q.company.id, plateNo: q.snapshot.plateNo || null,
        receptionMode: 'CORPORATE_QUICK', verificationId, verificationItems: q.items,
        replaceUnsignedSessionId: q.replaceUnsignedSessionId,
        consentVersion: COUNTER_QUICK_CONSENT_VERSION,
        displayJson: JSON.stringify({ company: { name: q.company.name }, partyKind: 'CORPORATE',
          plateNo: q.snapshot.plateNo || undefined, plateRegion: q.snapshot.pendingPlateRegion || undefined,
          plateClass: q.snapshot.pendingPlateClass || undefined, plateKana: q.snapshot.pendingPlateKana || undefined,
          items: counterDisplayItems(q.snapshot.items, false, products), remarks: q.snapshot.remarks || undefined,
          total: counterDisplayTotal(q.snapshot.totalAmount), voiceOnceMuted: tabVoiceOnceMuted(q.snapshot) || undefined }),
      });
      noteCounterDispatched(id, pcTraceKeyRef.current);
      // 原子的な切替が成功した時だけ旧受付を捨てる。失敗時は申告・控えを残す。
      if (q.replaceUnsignedSessionId) {
        try { discardCounterSession(tabId, q.replaceUnsignedSessionId); }
        catch { toast.error(t('counterStrip.resetStorageFailed'), { duration: 15000 }); }
      }
      const current = quickContextCurrent(q.context);
      if (current) {
        customerSelectionEpoch.current += 1;
        pickedContactRef.current = null; collectedContactIdRef.current = null; corporateWriteRef.current = null;
        collectedCounterSessionIdRef.current = null; collectedCounterSessionRef.current = null;
        counterLatestSessionRef.current = null; counterIdExitRef.current = null;
        setNameMismatch(null); setCounterChanges(null); setCounterLiveSession(null);
        activeCounterSessionIdRef.current = id;
        setCounterSession({ id, who: q.company.name, receptionMode: 'CORPORATE_QUICK' });
        setQuickDialog(null); toast.success(t('counterStrip.sent'));
      } else {
        try { quarantineCounterDispatch(tabId, id); }
        catch { toast.error(t('counterStrip.resetStorageFailed'), { duration: 15000 }); }
        setCounterSession(prev => !prev || prev.id === q.replaceUnsignedSessionId
          ? { id, who: q.company.name, managementOnly: true, receptionMode: 'CORPORATE_QUICK' } : prev);
        throw new Error(t('counterHandoff.customerChanged'));
      }
    } finally { counterPreparingRef.current = false; setCounterPreparing(false); }
  }, [quickDialog, tabId, quickContextCurrent, products, t]);

  /**
   * 「明細を送る」（便 3）。いま入力してある明細と合計を iPad へ流す。
   *
   * <p>🔴 <b>買取は自動で送らない。</b>打っている途中の半端な明細が客の画面に流れると、
   * 客は「まだ増えるのか」が判らず、操作員は直すたびに客の視線を引く。
   * 送る瞬間を人が決める（受付条の釦）。
   * <b>販売だけは自動</b>（大王 2026-10-14・RULINGS 92 行）—— 下の effect と `utils/counterSaleAutoPush.ts`。</p>
   *
   * <p>🔴 <b>客に見せてよいものだけ</b>を積む（裁定 B-5）。主档の住所・電話は
   * ここへ入れない —— 人違いのまま他人の情報が iPad に出る。
   * 逆に<b>金が動くものは全部見せる</b>（裁定 12: 備考も合計の隣に出す。
   * 署名してから紙で気付く形を作らない）。</p>
   */
  /**
   * 「明細を送る」を押してよいか（⑥・大王の指摘 2026-09-17）。
   *
   * <p>判断は純関数（`resolveCounterPushDetails`）。ここは伝票の中身を渡すだけ ——
   * 条件を JSX や `disabled` の式に埋めると、理由の文言と条件が別々に腐る。</p>
   */
  const counterPushGate = useMemo(
    () => resolveCounterPushDetails({
      plateNo: tab?.plateNo,
      customerName: tab?.customerName,
      items: tab?.items,
    }),
    [tab?.plateNo, tab?.customerName, tab?.items]
  );

  /**
   * 身分証が出せない便で操作員が選んだ道（裁定 2026-09-18）。
   *
   * <p>⚠️ <b>毎回の push に積み直す。</b>`updateDisplay` は列ごと上書きなので、
   * 明細を送った瞬間にこの鍵を落とすと iPad が読み取り画面へ戻る
   * （ナンバー 71-1・法人 3 件と<b>同じ事故の形</b>）。</p>
   */
  const counterIdExitRef = useRef<CounterIdExitRoute | null>(null);

  /** iPad で名乗られた名前が、選んだ顧客と違う便（2026-09-19 の本番事故）。null = 食い違い無し */
  const counterMismatchSourceRef = useRef<CounterSession | null>(null);
  type DocumentChoiceSource = { tabId: string; sessionId: string; intakeId: number | null | undefined;
    intentEpoch: number; deviceId: string | null | undefined; resetAt: number | undefined };
  const documentRechooseRef = useRef<DocumentChoiceSource | null>(null);
  const documentChoiceFlightRef = useRef<object | null>(null);
  useEffect(() => { documentRechooseRef.current = null; }, [tabId, counterSession?.id, tab?.counterResetAt, counterLiveSession?.intakeId,
    counterLiveSession?.status, counterLiveSession?.step, counterLiveSession?.signedAt, counterLiveSession?.collectedAt, counterLiveSession?.slipId]);
  const [nameMismatch, setNameMismatch] = useState<CounterNameMismatch | null>(null);
  const [counterNameChoiceBusy, setCounterNameChoiceBusy] = useState(false);
  const profileContextCacheRef = useRef<{key:string;context:unknown}|null>(null);
  const profileContextFlightsRef = useRef(new Set<string>());
  // Saved-order source is not a live reception or a collection pointer.
  const [savedProfileSession, setSavedProfileSession] = useState<CounterSession | null>(null);
  const savedProfileSessionRef = useRef<CounterSession | null>(null);
  const savedProfileCurrent = useCallback((s: CounterSession | null, current = useSlipTabStore.getState().getTab(tabId)) => {
    const context = transactionProfileContext(s), own = transactionProfileChoice(s);
    return !!s && !!current && current.savedSlipId != null && !!context && !!own
      && own.accountSelectionVersion === context.accountSelectionVersion && own.identityVersion === context.identityVersion
      && own.vehicleVersion === context.vehicleVersion
      && !counterSessionDiscarded(s.id) && counterCollectedProfileBelongsToTab(s,current);
  }, [tabId,counterSessionDiscarded]);
  const profileReadKey = useCallback((s: CounterSession, current: SlipTabState | undefined) => JSON.stringify([
    s.id,s.customerId,s.intakeId,s.identityResolution,s.signedAt,s.collectedAt,s.slipId,s.plate?.rev,s.status,s.step,s.expiresAt,
    current?.savedSlipId,current?.savedSlipVersion,current?.counterResetAt,current?.plateNo,current?.pendingPlateRegion,current?.pendingPlateClass,current?.pendingPlateKana,
  ]),[]);
  const loadTransactionProfile = useCallback(async (s: CounterSession, current: SlipTabState | undefined): Promise<CounterSession> => {
    if (s.mode === 'SALE' || s.receptionMode === 'CORPORATE_QUICK' || !s.customerId || (!s.profileConfirmedAt && !s.signedAt)) return s;
    try {
      const context = await getCounterTransactionProfile(s.id,tabId,current?.savedSlipId ?? undefined);
      if ((context as {reason?:string})?.reason === 'NOT_APPLICABLE') return s;
      return withTransactionProfileContext(s,context);
    } catch (error) {
      if ((error as {response?:{status?:number}})?.response?.status === 404) return s; // controlled older-server compatibility
      throw error;
    }
  },[tabId]);
  useEffect(() => {
    let alive = true;
    savedProfileSessionRef.current = null; setSavedProfileSession(null);
    const current = useSlipTabStore.getState().getTab(tabId);
    if (!isActive || counterSession || !current?.savedSlipId || !current.transactionProfileChoice
      || savedDetailsReceipt?.slipId !== current.savedSlipId) return;
    const receiptId = savedDetailsReceipt.id;
    void (async () => {
      try {
        const saved = await loadTransactionProfile(await getCounterSession(receiptId),current);
        if (!alive) return;
        if (saved.id !== receiptId || !savedProfileCurrent(saved)) return;
        savedProfileSessionRef.current = saved; setSavedProfileSession(saved);
      } catch { /* 読めなければ保存済みの控えを使わない（保存の前に performSave が止めて出口を出す） */ }
    })();
    return () => { alive = false; };
  },[tabId,isActive,counterSession,savedDetailsReceipt?.id,savedDetailsReceipt?.slipId,tab?.savedSlipId,tab?.savedSlipVersion,
    tab?.customerId,tab?.counterResetAt,tab?.plateNo,tab?.pendingPlateRegion,tab?.pendingPlateClass,tab?.pendingPlateKana,
    loadTransactionProfile,savedProfileCurrent]);
  const syncTransactionProfile = useCallback((s: CounterSession, current: SlipTabState | undefined, forceChoice = false): boolean => {
    const context = transactionProfileContext(s);
    if (!context || !current || s.customerId !== current.customerId || s.pcTabKey !== tabId || s.plateNo !== current.plateNo) return false;
    if (current.savedSlipId != null && (!context.canReselect || context.slipId !== current.savedSlipId || context.expectedSlipVersion !== current.savedSlipVersion)) return true;
    const key = `${s.id}:${context.accountSelectionVersion}:${context.identityVersion}:${context.vehicleVersion}`;
    const previousProfile = transactionProfileContext(counterMismatchSourceRef.current);
    counterMismatchSourceRef.current = s;
    // An unsigned/uncollected receipt has no final choice yet. Opening an empty draft
    // here would outlive the server's ordinary unchanged default after collection.
    if (!context.ready || !context.signed || !context.collected) {
      if (!previousProfile) setNameMismatch(null); // Replace a legacy name-only notice, not an operator's open choice draft.
      return true;
    }
    const choice = transactionProfileChoice(s);
    if (choice && !forceChoice) {
      const patch = profileChoiceTabPatch(s, current, choice); // PC が手で直した氏名は写さない（裁定 13）
      if (patch) updateFields(tabId,patch);
      // Dedicated GET's automatic default supersedes only the old name-only notice, not an open three-choice draft.
      if (!previousProfile) setNameMismatch(null);
    } else if (counterMismatchSeenRef.current !== key) {
      counterMismatchSeenRef.current = key;
      /* 🔴 「订单姓名与地址」の窓は無い（大王 2026-10-08「这个弹框不要再弹出」→ 2026-10-15 問答卡「直接去掉」で釦も外した）。
         受付の読込では何もしない。保存の直前に performSave が既定（defaultDisplaySelection: 今回の証件の姓名・住所）で決める。
         どちらの資料にも住所が無いとき（住所なしで放行した新客）も窓は出さず、住所の欄は空のまま刷る（大王 2026-10-15）。
         氏名は客户名の欄で直せる（10-02「PC で最後に入れた名前が優先」は不変） */
    }
    return true;
  }, [tabId,updateFields]);
  const autoApplyProfileRef = useRef<(selection: TransactionDisplaySelection) => Promise<void>>(() => Promise.reject(new Error('not ready')));
  type VerificationReplacement = {sessionId:string;slipId:number;customerId:number|null|undefined;resetAt:number|undefined;epoch:number};
  const [verificationReplacement, setVerificationReplacement] = useState<VerificationReplacement | null>(null);
  const verificationReplacementAllowed = useRef<VerificationReplacement | null>(null);
  const [verificationReplacing, setVerificationReplacing] = useState(false);
  /** 受付で食い違った項目（BOARD #43）。「確認した」を押すまで残す —— 自然には消さない */
  /** 秤台条の置き場（品目明細の見出しの下・裁定 238〔仮番〕）。ScaleEntryLayer がここへ portal する */
  const [scaleBandHost, setScaleBandHost] = useState<HTMLDivElement | null>(null);
  const [counterChanges, setCounterChanges] = useState<
    { sessionId: string; customerId: number; rows: CounterChangeRow[] } | null>(null);
  /** 証件の自動更新を護欄で止めたカード（裁定 190〔仮番〕）。押すまで残す —— 同じ受付の再保存で空が返っても消さない */
  const [autofillHeld, setAutofillHeld] = useState<AutofillHeldState | null>(null);
  /** toast の「変更履歴を見る」で開く窓 */
  const [autofillHistoryCustomerId, setAutofillHistoryCustomerId] = useState<number | null>(null);
  /** 開単頁から証件の控えを見る窓（BOARD #43）。どの客の分かを控える —— 開いたまま客が替わったら閉じる */
  const [idDocViewerCustomerId, setIdDocViewerCustomerId] = useState<number | null>(null);
  /** 食い違いを知らせ終えた受付。1 回で足りる（受付条は 1.5 秒ごとに回る） */
  const counterMismatchSeenRef = useRef<string | null>(null);
  /** 署名し直し（{@link counterSignatureRevisionKey}）を見た鍵。新しい署名ごとに「別人?」をもう一度だけ言うため */
  const counterResignSeenRef = useRef<string | null>(null);

  /* 🔴 車牌は iPad でも入れられる（大王 2026-09-27 09:3x「两边录入」・判断は utils/counterPlateSync.ts）。
     ここは<b>操作員が今変えた枠だけ</b>を送る —— 車牌詳細の保存は 3 枠をまとめて書くので、変えていない枠まで送ると
     客が直したばかりの値を古い値で上書きする。客の値を取り込んだときは下の読み取りが先に控えを揃えるので送り返さない */
  const plateSentRef = useRef<{ sessionId: string | null; values: PlateValues }>({ sessionId: null, values: {} });
  const plateInflightRef = useRef(new Map<PlateKey, number>());
  const plateDetailOpenRef = useRef(false);
  /* 受付へ最後に送った履歴の車の印（裁定 204）。3 格が同じ車を押すと格の差分が無いので、印の変化は別に見る */
  const historyCarSentRef = useRef<{ sessionId: string | null; key: string }>({ sessionId: null, key: '' });
  const historyCarKey = JSON.stringify(historyCarDisplayMark(tab)) ?? '';
  /* 職業は PC でも入力しない（大王 2026-10-08「不要职业，我说了算」）。台帳の職業列は空のまま（09-29 の「職業が空でも欠項にしない」） */
  useEffect(() => {
    const now: PlateValues = {
      plateRegion: tab?.pendingPlateRegion ?? '',
      plateClass: tab?.pendingPlateClass ?? '',
      plateKana: tab?.pendingPlateKana ?? '',
    };
    const id = counterSession?.managementOnly ? null : counterSession?.id ?? null;
    const last = plateSentRef.current;
    plateSentRef.current = { sessionId: id, values: now };
    const markChanged = historyCarSentRef.current.key !== historyCarKey;
    historyCarSentRef.current = { sessionId: id, key: historyCarKey };
    // 受付が替わった瞬間は送らない（最初の値は受付を出したときの表示に載っている）
    if (!id || last.sessionId !== id) return;
    const fields = plateToSend(last.values, now);
    const keys = Object.keys(fields) as PlateKey[];
    if (keys.length === 0 && !markChanged) return;
    const inflight = plateInflightRef.current;
    keys.forEach((k) => inflight.set(k, (inflight.get(k) ?? 0) + 1));
    const completedProfile = counterLatestSessionRef.current?.status === 'COMPLETED' && transactionProfileContext(counterLatestSessionRef.current);
    /* 受付を開いたまま履歴の車を押す道（裁定 204）。印を積まない送信は受付の印を消す＝手で直した値は档案へ（裁定 3） */
    void putCounterPlate(id, {...fields,...(historyCarKey ? {historyCar:historyCarKey} : {}),...(completedProfile ? {pcTabKey:tabId} : {})})
      /* 届かなければ控えを「送っていない」に戻す —— 次に直したときにもう一度送る（A の査読 #374）。
         受付が終わっていれば 404 で、送る先がもう無い */
      .catch(() => {
        const cur = plateSentRef.current;
        if (cur.sessionId === id) plateSentRef.current = { sessionId: id, values: plateSendFailed(cur.values, last.values, keys) };
      })
      .finally(() => keys.forEach((k) => {
        const n = (inflight.get(k) ?? 1) - 1;
        if (n <= 0) inflight.delete(k); else inflight.set(k, n);
      }));
  }, [tab?.pendingPlateRegion, tab?.pendingPlateClass, tab?.pendingPlateKana, historyCarKey, counterSession?.id, counterSession?.managementOnly, tabId]);

  /* 🔴 旧写しを採用した受付で PC が車号を直した → 受付と iPad の車号を揃える（大王 2026-11-06 問答卡「受付跟着改，客人直接签」）。
     打っている途中を送らないよう少し待つ。採用済みか・署名済みかは後端が判断し、外れれば何も変えない（画面も今までどおり）。
     届かないときは控えを消す —— 次の読み取り（2.5 秒ごと）で送り直す。営業は止めないので失敗は表に出さない。
     同じ受付へは 1 本ずつ送る: 444 と 555 が前後して届くと受付が 444 へ戻り、555 は送信済みの控えがあるので二度と送られない。
     控えに intakeId を含める: 採用の前に届くと後端は followed:false を返す。採用で intake が入ったら 1 回送り直す（読み取りのたびには送らない）*/
  const plateFollowSentRef = useRef('');
  const plateFollowInflightRef = useRef<string | null>(null);
  const plateToFollow = counterSession?.managementOnly || counterLiveSession?.id !== counterSession?.id
    ? null : storedFrontPlateToFollow(counterLiveSession, tab);
  useEffect(() => {
    const id = counterSession?.id;
    if (!id || !plateToFollow) return;
    const key = `${id}:${plateToFollow}:${counterLiveSession?.intakeId ?? ''}`;
    if (plateFollowSentRef.current === key) return;
    const timer = window.setTimeout(() => {
      const current = useSlipTabStore.getState().getTab(tabId);
      if (activeCounterSessionIdRef.current !== id || current?.customerId == null || current.plateNo.trim() !== plateToFollow) return;
      if (plateFollowInflightRef.current === id) return;   // 答えが返った後の次の読み取りで送る
      plateFollowSentRef.current = key;
      plateFollowInflightRef.current = id;
      void followCounterStoredFrontPlate(id, { pcTabKey: tabId, customerId: current.customerId, plateNo: plateToFollow })
        .catch((e: { response?: unknown }) => { if (!e?.response && plateFollowSentRef.current === key) plateFollowSentRef.current = ''; })
        .finally(() => { if (plateFollowInflightRef.current === id) plateFollowInflightRef.current = null; });
    }, 600);
    return () => window.clearTimeout(timer);
  }, [plateToFollow, counterSession?.id, counterLiveSession, tabId]);

  /* 計量中の品目数（G3・裁定 185 ②・判断は utils/counterWeighing.ts）。件数が変わったときだけ送る。
     🔴 件数だけ —— 金額・品名は積まない。届かなくても開単は止めない（次に変わったときにまた送る） */
  const weighingSentRef = useRef<WeighingSent>({ sessionId: null, count: 0 });
  const weighingCount = counterWeighingCount(tab?.items ?? []);
  useEffect(() => {
    const now: WeighingSent = { sessionId: counterSession?.managementOnly ? null : counterSession?.id ?? null, count: weighingCount };
    const send = weighingToSend(weighingSentRef.current, now);
    weighingSentRef.current = now;
    if (send == null || !now.sessionId) return;
    const id = now.sessionId;
    void putCounterWeighing(id, send).catch(() => {
      if (weighingSentRef.current.sessionId === id) weighingSentRef.current = { sessionId: id, count: -1 };
    });
  }, [weighingCount, counterSession?.id, counterSession?.managementOnly]);

  /* この画面から送った（自動・手押しとも）最後の明細。後端の details.rev は 1.5 秒ごとの読み直しまで古いので、
     その間に自動送信が同じ版を二重に送らないよう、ここでも覚える（販売の自動送信・RULINGS 92 行） */
  const saleAutoPushAttemptRef = useRef<{ sessionId: string; revision: string } | null>(null);
  const pushCounterDetails = useCallback(async () => {
    if (!counterSession || !tab) return;
    if (tab.counterGroupSave) throw new Error(t('counterGate.groupSaving'));
    if (counterSessionDiscarded(counterSession.id)) throw new Error(t('counterHandoff.customerChanged'));
    const receiptMode = counterLatestSessionRef.current?.mode ?? 'PURCHASE';
    if (receiptMode !== tab.slipType) throw new Error(t('counterHandoff.customerChanged'));
    const quick = isCorporateQuick(counterSession) || (counterLiveSession?.id === counterSession.id && isCorporateQuick(counterLiveSession));
    /* 🔴 受付のお客様が消えていると、明細は 409 STORED_DOCUMENT_CHANGED（採用した旧写しの預かりも外れた）、
       お客様の読みは 404 で止まる。お客様が本当に居ないと確かめられたときだけ「削除されました」と言い、出口の釦を出す
       （大王 2026-11-18 卡答 C）。居るなら今までどおり後端の一文を呼び手が出す */
    const sessionId = counterSession.id;
    const goneOr = async (error: unknown): Promise<never> => {
      const serving = counterLatestSessionRef.current?.id === sessionId ? counterLatestSessionRef.current : null;
      const customerId = serving?.customerId ?? tab.customerId;
      if (customerId == null || !(isStoredDocumentChanged(error) || isNotFound(error))) throw error;
      let gone = counterCustomerGoneRef.current.has(sessionId, customerId);
      if (!gone) gone = await customerApi.getById(customerId).then(() => false, (e: unknown) => isNotFound(e));
      if (!gone) throw error;
      counterCustomerGoneRef.current.mark(sessionId, customerId);
      showCounterCustomerGone(sessionId);
      throw new CounterCustomerGoneError(t('slip.customerIdentity.counterCustomerGone'));
    };
    const { corporate: isCorporateCounter, company } = quick
      ? { corporate: true, company: undefined } : await readCounterCustomer().catch(goneOr);
    if (!counterContextCurrent() || counterSessionDiscarded(counterSession.id) || activeCounterSessionIdRef.current !== counterSession.id) {
      throw new Error(t('counterHandoff.customerChanged'));
    }
    // 表示・税・各枚の合計・確認の印は同じ保存版の控えから整える。
    const details = counterDetailsSnapshot(tab, continuation, products);
    await pushCounterDisplay(counterSession.id, JSON.stringify({
      mode: tab.slipType === 'SALE' ? 'SALE' : 'PURCHASE',
      ...splitTurnDisplay(tabId, quick),
      name: quick ? undefined : tab.customerName || undefined,
      plateNo: tab.plateNo || undefined,
      /* 🔴 <b>ここにも同じ 3 鍵を積む</b>（裁定 71-1）。`updateDisplay` は列ごと上書きなので、
         明細を送った瞬間にナンバーが iPad から消える —— 送り手 2 か所は必ず揃えること
         （`counterPlateDisplay.guard.test.ts` が両方に在ることを釘付けにしている）。 */
      plateRegion: tab.pendingPlateRegion || undefined,
      plateClass: tab.pendingPlateClass || undefined,
      plateKana: tab.pendingPlateKana || undefined,
      /* 履歴の車を押した印（裁定 204・送り手 2 か所とも積む） */
      historyCar: historyCarDisplayMark(tab),
      /* 🔴 控えのご住所・生年月日は送らない（上の送り手と同じ・根の裁定表 2026-09-25・Q-20） */
      /* 🔴 法人の 3 件も<b>ここへ積み直す</b>（便5）。`updateDisplay` は列ごと上書きなので、
         落とすと明細を送った瞬間に iPad が個人の頁へ化ける（ナンバー 71-1 と同じ事故の形）。
         ⚠️ 担当者は session を作ったときの物を iPad から読み戻せないので、
         <b>いま画面が持っている物</b>を積む —— 途中で担当者を選び直す導線は無い。 */
      partyKind: isCorporateCounter ? 'CORPORATE' : undefined,
      // 便5・裁定 F-2。上の送り手と<b>同じ値を積み直す</b>（落とすと明細送信で消える）
      returning: quick ? undefined : tab.customerId ? true : false,
      company: isCorporateCounter ? companyDisplay(company, tab.customerName || undefined) : undefined,
      contact: tab.slipType !== 'SALE' && !quick && isCorporateCounter && pickedContactRef.current ? {
        id: pickedContactRef.current.id,
        name: pickedContactRef.current.name,
        furigana: pickedContactRef.current.furigana ?? undefined,
        phone: pickedContactRef.current.phone || undefined,
      } : undefined,
      /* 🔴 送り手 2 か所の片方。落とすと iPad が読み取り画面へ戻る（上の ref の注記） */
      idExitRoute: tab.slipType === 'SALE' || quick ? undefined : counterIdExitRef.current ?? undefined,
      ...details,
    }), tab.slipType === 'SALE' ? undefined : quickVerificationItems(tab.items ?? [])).catch(goneOr);
    saleAutoPushAttemptRef.current = { sessionId: counterSession.id, revision: currentDetailsRevision };
  }, [counterSession, counterLiveSession, tab, continuation, products, readCounterCustomer, counterContextCurrent, counterSessionDiscarded, currentDetailsRevision, showCounterCustomerGone, t]);

  /* 明細の撤回（大王 2026-11-25 問答卡「D 确认前随时撤回」）。後端が iPad から明細を下ろし、その版の確認・印刷を止める。
     読み直しを 1 回だけ前倒しして、「前の紙は破棄」の 1 行（後端の printedRev・withdrawnRev から読む）をすぐ出す */
  const withdrawCounterDetailsHere = useCallback(async () => {
    if (!counterSession) throw new Error(t('counterHandoff.customerChanged'));
    const id = counterSession.id;
    const result = await withdrawCounterDetails(id);
    void getCounterSession(id).then((fresh) => {
      if (counterLatestSessionRef.current?.id !== id) return;
      counterLatestSessionRef.current = fresh;
      setCounterLiveSession(fresh);
    }).catch(() => { /* 次の読み直しで揃う */ });
    return result;
  }, [counterSession, t]);

  /* 🔴 販売は「OCR 送信」と同時に明細も送り、直したら手を止めて 2 秒で送り直す（大王 2026-10-14・押し忘れで客の iPad が止まる）。
     受付は 1.5 秒ごとに読み直されて毎回別の物になるので、依存は値だけに絞る（物を入れると 2 秒の待ちが永遠に延びる） */
  const pushCounterDetailsRef = useRef(pushCounterDetails);
  pushCounterDetailsRef.current = pushCounterDetails;
  const saleAutoPushLive = counterSession && counterLiveSession?.id === counterSession.id ? counterLiveSession : null;
  const saleAutoPushCanPush = resolveCounterStripFace(saleAutoPushLive)?.canPushDetails ?? false;
  const saleAutoPushSessionId = counterSession?.id ?? null;
  /* 開き直した受付はサーバが版を消す。前に送った版と中身が同じでも必ず送り直す（送らないと iPad が待ったままになる）。
     同じ種類で 2 度開き直すこともあるので、種類ではなく「版が消えた瞬間」で数える（失敗の繰り返しにはならない・11-05 実測） */
  const resignRevRef = useRef<string | null>(null);
  const liveDetailsRev = saleAutoPushLive?.details?.rev ?? null;
  // 撤回で版が消えたのは開き直しではない（直している途中の版を送らない・2026-11-25）
  if (saleAutoPushLive?.splitResign && resignRevRef.current && !liveDetailsRev && !saleAutoPushLive.details?.withdrawnRev) saleAutoPushAttemptRef.current = null;
  resignRevRef.current = liveDetailsRev;
  const saleAutoPushSentHere = saleAutoPushAttemptRef.current?.sessionId === saleAutoPushSessionId
    ? saleAutoPushAttemptRef.current?.revision ?? null : null;
  // 後端の印が読み直しで届くまでは、この画面で送った版を「送信済み」とみなす（送った直後の修正も 2 秒待つ）
  const saleAutoPushSent = sentDetailsRevision(saleAutoPushLive, saleAutoPushSentHere);
  /* 拆単 B2: 分けた買取は署名の前に自分の分を見せるので、販売と同じく自動で送る（買取の普通の伝票は不変）。
     署名の後は送らない（直して送り直すと受付が開き直る。重ねて署名は B2-3） */
  const splitGrouped = useSlipTabStore(s => splitGroupOf(s.tabs, tabId) != null);
  const splitLive = saleAutoPushLive;
  /* 開き直した受付は枚が併さってまとまりが無くても、もう一度見せるので自動で送る */
  const splitReceipt = (splitGrouped || !!splitLive?.splitResign) && tab?.slipType !== 'SALE' && !!splitLive
    && splitLive.receptionMode !== 'CORPORATE_QUICK' && !splitLive.signedAt && splitLive.status !== 'COMPLETED';
  const saleAutoPushWait = saleAutoPushDelay({
    slipType: tab?.slipType,
    splitReceipt,
    sessionId: saleAutoPushSessionId,
    canPush: saleAutoPushCanPush,
    managementOnly: Boolean(counterSession?.managementOnly),
    gateReady: counterPushGate.ready,
    sentRevision: saleAutoPushSent,
    currentRevision: currentDetailsRevision,
    attempted: saleAutoPushAttemptRef.current,
    withdrawn: Boolean(saleAutoPushLive?.details?.withdrawnRev),
  });
  useEffect(() => {
    if (saleAutoPushWait == null || !saleAutoPushSessionId || !(isActive || splitReceipt)) return;
    const attempt = { sessionId: saleAutoPushSessionId, revision: currentDetailsRevision };
    const timer = window.setTimeout(() => {
      const last = saleAutoPushAttemptRef.current; // 待つ間に手で同じ版を送っていたら送らない
      if (last?.sessionId === attempt.sessionId && last.revision === attempt.revision) return;
      saleAutoPushAttemptRef.current = attempt;
      void pushCounterDetailsRef.current()
        .catch((err) => { if (!isCounterCustomerGoneError(err)) toast.error(getApiErrorMessage(err, t('counterGate.pushFailed'))); });
    }, saleAutoPushWait);
    return () => window.clearTimeout(timer);
  }, [saleAutoPushWait, saleAutoPushSessionId, currentDetailsRevision, isActive, splitReceipt, t]);

  /* 🔴 拆単 B2 の接力（裁定 194〔仮番〕・草稿 Lj99Wc）。この人が署名まで終えたら印を付け、次の人がいれば
     iPad を空けて次のタブの受付を始める。店員が別のお客様のタブを見ている間は勝手に切り替えない
     （戻ってきたら進む）。閉じられなければ次へ行かない（次の受付が常駐に当たって止まるだけ） */
  const splitLiveCurrent = withoutVoidedSignature(splitLive);
  const splitDone = splitGrouped && splitHandoffReady(splitLiveCurrent);
  const splitDoneId = splitDone ? splitLiveCurrent?.id ?? null : null;
  const splitSignedId = splitGrouped && splitSignedReady(splitLiveCurrent) ? splitLiveCurrent?.id ?? null : null;
  const splitOwnerActive = useSlipTabStore(s => {
    const members = splitGroupOf(s.tabs, tabId)?.members;
    return !!members?.some(m => m.tabId === s.activeTabId);
  });
  useEffect(() => {
    if (!splitSignedId) return;
    const store = useSlipTabStore.getState();
    if (store.getTab(tabId)?.splitSignedSession !== splitSignedId) store.setSplitRelay(tabId, { splitSignedSession: splitSignedId });
  }, [splitSignedId, tabId]);
  useEffect(() => {
    if (!splitDoneId || !splitOwnerActive) return;
    const store = useSlipTabStore.getState();
    if (store.getTab(tabId)?.splitHandedSession === splitDoneId) return;
    const next = nextSplitMember(splitGroupOf(store.tabs, tabId), tabId, splitSignedTabs(store.tabs));
    if (!next) return;
    store.setSplitRelay(tabId, { splitHandedSession: splitDoneId });
    void closeCounterIpad(splitDoneId).then(() => {
      const latest = useSlipTabStore.getState();
      if (!latest.getTab(next)) return;
      latest.setActiveTab(next);
      latest.setSplitRelay(next, { splitHandoffAt: Date.now() });
    }).catch(() => {
      useSlipTabStore.getState().setSplitRelay(tabId, { splitHandedSession: undefined });
      toast.error(t('counter.confirm.closeFailed'));
    });
  }, [splitDoneId, splitOwnerActive, tabId, t]);

  /* 🔴 拆単 B2「同じ方でした」（第 20 条）: 2 人目の証明書を読んだら 1 人目と比べ、同じなら併せて署名し直す。
     読み取り中は少し後で聞き直す。比べられなければ別の方のまま（営業を止めない） */
  // 値だけを選ぶ（毎回新しいオブジェクトを選ぶと zustand が無限に描き直して頁が落ちる・11-05 実測）
  const splitSameFirst = useSlipTabStore(s => splitSameTarget(s.tabs, tabId)?.firstSessionId ?? null);
  const splitChildId = splitLive && !splitLive.signedAt ? splitLive.id : null;
  /* 🔴 同じ取引先でも同じ人とは限らない。証明書を読み始めてから聞く */
  const splitChildRead = !!splitLive?.intakeId;
  const splitSameTriedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!splitSameFirst || !splitChildId || !splitChildRead) return undefined;
    let stop = false;
    let timer: number | undefined;
    let tries = 0;
    const ask = async () => {
      if (stop || splitSameTriedRef.current === splitChildId) return;
      const read = await getSplitSamePerson(splitSameFirst, splitChildId).catch(() => null);
      if (stop) return;
      const next = splitSameNext(read, ++tries, SPLIT_SAME_MAX_TRIES);
      if (next === 'retry') { timer = window.setTimeout(() => void ask(), SPLIT_SAME_RETRY_MS); return; }
      if (next !== 'merge') return;
      splitSameTriedRef.current = splitChildId;
      if (await runSplitMergeSame(tabId, splitSameFirst, splitChildId)) toast.success(t('slip.split.same.toast'));
      else toast.warning(t('slip.split.same.failed'), { duration: 10000 });
    };
    void ask();
    return () => { stop = true; window.clearTimeout(timer); };
  }, [splitSameFirst, splitChildId, splitChildRead, tabId, t]);
  /* 客が「違います（別の方です）」: PC へ知らせるだけ。この後は自動で併せない（⑨） */
  const splitNotSameAt = splitLive?.splitNotSameAt ?? null;
  useEffect(() => {
    if (!splitNotSameAt) return;
    const store = useSlipTabStore.getState();
    const same = store.getTab(tabId)?.splitSame;
    if (!same || same.denied) return;
    store.setSplitRelay(tabId, { splitSame: { ...same, denied: true } });
    toast.warning(t('slip.split.same.denied'), { duration: 15000 });
  }, [splitNotSameAt, tabId, t]);

  /* 拆単 B2: 次の方が iPad を始めないまま 3 分（iPad は黙って待機へ戻る）。PC の細帯で分かるように */
  const splitWaitSeenRef = useRef<{ key: string; since: number } | null>(null);
  const [splitTimedOut, setSplitTimedOut] = useState(false);
  const splitOtherSigned = useSlipTabStore(s => (splitTurnOf(splitGroupOf(s.tabs, tabId), tabId, splitSignedTabs(s.tabs), 'PURCHASE')?.no ?? 1) > 1);
  const splitNotStarted = splitReceipt && splitOtherSigned && !!splitLive && !splitLive.intakeId && !splitLive.profileConfirmedAt;
  useEffect(() => {
    // 🔴 受付は PC の 3 分と同じ頃にサーバで期限切れになり、ここから消える。待っていた受付が消えたら時間切れのまま残す（実測 11-04）
    if (!splitLive && splitGrouped && splitWaitSeenRef.current) { setSplitTimedOut(true); return; }
    if (!splitNotStarted || !splitLive) { splitWaitSeenRef.current = null; setSplitTimedOut(false); return; }
    const read = splitWaitExpired(splitWaitSeenRef.current, splitLive.id, Date.now());
    splitWaitSeenRef.current = read.seen;
    setSplitTimedOut(read.expired);
  }, [splitNotStarted, splitLive, splitGrouped]);
  const retrySplitHandoff = useCallback(async () => {
    const id = counterSession?.id;
    try { if (id && splitRetryNeedsCancel(counterLiveSession?.status)) await cancelCounterSession(id, 'SPLIT_RETRY'); }
    catch (error) { toast.error(getApiErrorMessage(error)); return; }
    splitWaitSeenRef.current = null;
    setSplitTimedOut(false);
    counterLatestSessionRef.current = null;
    setCounterLiveSession(null);
    setCounterSession(null);
    useSlipTabStore.getState().setSplitRelay(tabId, { splitHandoffAt: Date.now() });
  }, [counterSession?.id, counterLiveSession?.status, tabId]);

  /* 🔴 門の窓の「明細を送る」（大王 2026-09-27）。止められた伝票を開いているこのタブだけが受け取って送る */
  useEffect(() => {
    const onPush = (e: Event) => {
      const request = (e as CustomEvent<CounterPushDetailsRequest>).detail;
      if (!request || request.handled || !counterSession || !tab?.savedSlipId || tab.savedSlipId !== request.slipId) return;
      request.handled = true;
      void pushCounterDetails()
        .then(() => toast.success(t('counterGate.pushed')))
        .catch((err) => { if (!isCounterCustomerGoneError(err)) toast.error(getApiErrorMessage(err, t('counterGate.pushFailed'))); });
    };
    window.addEventListener(COUNTER_PUSH_DETAILS_EVENT, onPush);
    return () => window.removeEventListener(COUNTER_PUSH_DETAILS_EVENT, onPush);
  }, [counterSession, tab?.savedSlipId, pushCounterDetails, t]);

  /**
   * 身分証が出せない便の道を決めて、iPad へ伝える（裁定 2026-09-18）。
   *
   * <p>🔴 <b>客ではなく操作員が呼ぶ。</b>受付条の「身分証が出せない」から開く一覧の
   * 選択肢だけがここへ来る。道の一覧と並びは `utils/counterIdExit.ts` が持つ。</p>
   *
   * <p>⚠️ 送り方は<b>明細を送るのと同じ 1 本</b>を使う。専用の送信を書くと、
   * 片方だけが鍵を積んでいる状態が生まれ、送った順で iPad の表示が変わる。</p>
   */
  /**
   * 「証明書がない」の札で「前回の写しを使う」を押した（大王 2026-10-17 草稿 v2）。旧写しの帯を出し直す ——
   * 使える写しなら帯が自動で採り、目視照合なら操作員が顔を見て押す。新しい採用の道は作らない。
   * 帯の宛先（受付・客・車）が今と食い違えば出さずに言う（別の客の写しを今の受付へ使わない）。
   */
  const reopenStoredFront = useCallback(() => {
    const last = storedFront ?? storedFrontLastRef.current;
    if (!storedFrontMatches(last)) {
      toast.error(t('noIdCue.storedCopyUnavailable'));
      return;
    }
    if (!storedFront) setStoredFront({ ...last! });
    focusStoredFrontWhenReady(tabId);
  }, [storedFront, storedFrontMatches, tabId, t]);

  const chooseCounterIdExit = useCallback(async (route: CounterIdExitRoute) => {
    counterIdExitRef.current = route;
    await pushCounterDetails();
  }, [pushCounterDetails]);

  /**
   * 受け取った受付を伝票へ結び付ける（V94）。署名が三連票へ刷られる最後の 1 ホップ。
   *
   * <p>⚠️ <b>失敗しても保存を壊さない</b>。ここで投げると、受付を使った日だけ
   * 伝票が保存できなくなる —— 署名が刷られないより遥かに悪い。
   * 結べなかったときは枠が空のまま出る（客が居ない自主発行と同じ姿）。</p>
   *
   * <h2>🔴 ただし「証件の写しが移らなかった」は<b>言う</b>（2026-09-18）</h2>
   *
   * <p>この 1 本の呼び出しは 2 つの仕事をしている ——「署名を伝票へ」と
   * 「客が iPad で読ませた証件を、その客の写しへ」。後者が失敗すると
   * <b>法定の本人確認の控えが顧客に付かない</b>のに、本番では 4 回とも
   * 画面が完全に正常に見えていた。写しは預かり一覧に残っているので、
   * 出口（そこへ行けば人が紐付けられる）まで言う。</p>
   */
  /**
   * 客が iPad で確かめた／直したナンバーを受け取る（裁定 71-1・便 ④・2026-09-18）。
   *
   * <p>🔴 <b>判断はここに書かない</b> —— `counterPlateReturn.ts` の純関数が
   * 「何が返って来たか」「主档へ何を書くか」を決める。この関数は<b>その結果を配るだけ</b>。</p>
   *
   * <p>🔴 <b>どの失敗でも印刷は止めない</b>（§0.0 / 裁定 61-4）。
   * 唯一索引 `uk_customer_plate_full` は<b>車牌 3 項 ＋ 尾号 ＋ 氏名</b>の 5 列なので、
   * 埋めた結果が他人と同じになって 409 が返ることが実際に起こり得る ——
   * そのときは<b>入るものは入れ、撞ったものは操作員の待办へ</b>回す。
   * 伝票の流れは 1 か所も塞がない。</p>
   *
   * <p>⚠️ 顧客が未選択（`customerId` が無い）便では主档へ書かない ——
   * 書く相手が居ない。タブの値だけ更新し、保存時の新規登録に乗る。</p>
   */
  /**
   * 客が<b>どうやって本人確認を通したか</b>を、受け取った瞬間に一度だけ操作員へ知らせる
   * （便6 段6）。
   *
   * <p>🔴 <b>受付が走っている間は段の名前しか見えない</b>（裁定 3-3）ので、
   * ここで言わないと「証件を出せなかった客」だと操作員は永久に気づけない。
   * 台帳には正しく残るが、それは後で紙に刷って読むものであって、
   * <b>いま目の前に立っている客</b>の話ではない。</p>
   *
   * <p>🔴 <b>止めない・責めない・押させない。</b>大王の裁定（2026-09-17）で
   * 証件を出せない客からも照買う。これは報せであって門ではない。
   * 平常（証件を読めた便）は<b>何も鳴らさない</b> —— 毎回鳴る報せは読まれなくなる。</p>
   *
   * <p>⚠️ 判断は `counterCheckReturn.ts` の純関数。この画面には描画テストが無いので、
   * 条件を JSX や本体に埋めると誰も守れない。</p>
   */
  const noticeCounterCheck = useCallback((session: CounterSession) => {
    const notice = counterCheckNotice(session.submittedJson, session.signedAt != null);
    if (!notice.messageKey) return;
    toast(t(notice.messageKey, {
      occupation: notice.params.occupation || t('slip.counterCheck.unknown'),
      age: notice.params.age || t('slip.counterCheck.unknown'),
    }));
  }, [t]);

  /**
   * 帯が受付を読み直した。<b>「まだ iPad を占めているか」だけ</b>を覚える。
   *
   * <p>🔴 本番で詰まった形（大王 2026-09-19「点击取消以后我就没办法再上传了」）:
   * 「渡す」釦は受付が state に在るかどうかで灰色にしていたので、<b>作廃した受付でも
   * 永久に灰色</b>だった。しかも説明は「先按取消并作废」—— いま押したばかりの事を
   * もう一度やれと言っていた。</p>
   *
   * <p>⚠️ 中身（客の申告）はここでは触らない —— それは「収下」を通ってから。</p>
   */
  const counterCompanySwitchSeen = useRef<string | null>(null);
  const counterReceiptCurrent = useCallback((s: CounterSession, resetAt?: number) => {
    const current = useSlipTabStore.getState().getTab(tabId);
    return !!current && !counterSessionDiscarded(s.id)
      && (s.mode ?? 'PURCHASE') === (current.slipType ?? 'PURCHASE')
      && (s.pcTabKey == null || s.pcTabKey === tabId)
      && s.id === (activeCounterSessionIdRef.current ?? collectedCounterSessionIdRef.current)
      && (resetAt === undefined || (current.counterResetAt ?? 0) === resetAt);
  }, [tabId, counterSessionDiscarded]);
  /** 本次の訂正の印が今の受付・顧客・車号・reset に合っているか（氏名の印・住所の印で共用） */
  const counterCorrectionCurrent = useCallback((s: CounterSession, current: SlipTabState | undefined,
    correction: SlipTabState['counterNameCorrection']) => {
    return !!correction && !!current && counterReceiptCurrent(s)
      && correction.sessionId === s.id && correction.customerId === s.customerId
      && correction.customerId === current.customerId && correction.plateNo === current.plateNo
      && (s.plateNo || '').trim() === current.plateNo.trim()
      && correction.resetAt === (current.counterResetAt ?? 0);
  }, [counterReceiptCurrent]);
  const counterNameWasCorrected = useCallback((s: CounterSession, current: SlipTabState | undefined) =>
    counterCorrectionCurrent(s, current, current?.counterNameCorrection), [counterCorrectionCurrent]);
  const counterAddressWasCorrected = useCallback((s: CounterSession, current: SlipTabState | undefined) =>
    counterCorrectionCurrent(s, current, current?.counterAddressCorrection), [counterCorrectionCurrent]);
  const counterPurchaseWriteCurrent = useCallback((sessionId?: string, resetAt?: number) => {
    const current = useSlipTabStore.getState().getTab(tabId);
    return !!current && current.slipType !== 'SALE'
      && (resetAt === undefined || (current.counterResetAt ?? 0) === resetAt)
      && (!sessionId || (!counterSessionDiscarded(sessionId)
        && sessionId === (activeCounterSessionIdRef.current ?? collectedCounterSessionIdRef.current)));
  }, [tabId, counterSessionDiscarded]);
  const reuseCounterDeclaration = useCallback(async (sourceSessionId: string) => {
    const selected = useSlipTabStore.getState().getTab(tabId);
    const serving = counterLatestSessionRef.current;
    if (!serving || !selected?.customerId || !counterReceiptCurrent(serving)
      || serving.customerId !== selected.customerId) throw new Error(t('counterHandoff.customerChanged'));
    const epoch = customerSelectionEpoch.current;
    await reuseCounterManualDeclaration(serving.id, selected.customerId, sourceSessionId);
    if (!counterReceiptCurrent(serving) || customerSelectionEpoch.current !== epoch)
      throw new Error(t('counterHandoff.customerChanged'));
    counterIdExitRef.current = 'CUSTOMER_INPUT';
    await pushCounterDetails();
  }, [tabId, t, pushCounterDetails, counterReceiptCurrent]);

  const bindCounterKnownCustomer = useCallback((s: CounterSession): Promise<number | null> => {
    const current = useSlipTabStore.getState().tabs.find((x) => x.id === tabId);
    if (!counterReceiptCurrent(s) || s.mode === 'SALE') return Promise.resolve(null);
    const resetAt = current?.counterResetAt ?? 0;
    if (current?.customerId === s.customerId && s.customerId != null) return Promise.resolve(s.customerId);
    const customerId = recognizedCounterCustomerId(s, current, currentCounterIdentitySessionId());
    if (!customerId) return Promise.resolve(null);
    const key = `${s.id}:${customerId}`;
    if (counterCustomerBindRef.current?.key === key) return counterCustomerBindRef.current.promise;
    /* 🔴 UX-023: 受付が指すお客様が消えている（削除・統合）なら読み直さない。知らせは 1 回（判断は createCounterCustomerGoneLedger）。
       ここでこのタブが削除した人も、読まずに同じ扱い。拒否のまま返すのは従来どおり（保存は草稿へ・受付の読みは黙る） */
    const customerGone = () => {
      if (counterCustomerGoneRef.current.mark(s.id, customerId)) showCounterCustomerGone(s.id);
      return Promise.reject(new CounterCustomerGoneError(t('slip.customerIdentity.counterCustomerGone')));
    };
    if (counterCustomerGoneRef.current.has(s.id, customerId)
      || deletedCustomerSelections.current.has(`${tabId}:${customerId}`)) return customerGone();
    const promise = customerApi.getById(customerId).catch((e: unknown) => {
      if (isNotFound(e)) return customerGone();
      throw e;
    }).then(({ data: customer }) => {
      if (!counterReceiptCurrent(s, resetAt)) return null;
      const live = useSlipTabStore.getState().tabs.find((x) => x.id === tabId);
      const patch = recognizedCounterCustomerPatch(s, live, currentCounterIdentitySessionId(), customer);
      if (!patch) return null;
      if (counterNameWasCorrected(s, live)) {
        patch.customerName = live!.customerName;
        patch.customerNameKana = live!.customerNameKana;
      }
      const notice = counterCompanySwitchNotice(s, live, customer);
      const noticeKey = `${s.id}:${customer.id}`;
      updateFields(tabId, patch);
      if (notice && counterCompanySwitchSeen.current !== noticeKey) {
        counterCompanySwitchSeen.current = noticeKey;
        toast.warning(t('slip.customerIdentity.companyChosenByCustomer', notice));
      }
      return customer.id;
    }).finally(() => {
      if (counterCustomerBindRef.current?.key === key) counterCustomerBindRef.current = null;
    });
    counterCustomerBindRef.current = { key, promise };
    return promise;
  }, [tabId, updateFields, counterReceiptCurrent, counterNameWasCorrected, showCounterCustomerGone, t]);

  /** いまの受付の最新の読み（印刷の前に「署名が結ばれていないか」を見るため・Q-20260927-03） */
  const counterLatestSessionRef = useRef<CounterSession | null>(null);
  /* 🔴 伝票を消した（「新規」・リセット）ら、前の客の受付をタブから外す（0 の決定 2026-09-27・A の査読 #416）。
     受け取ったが結び付いていない受付は後端でもタブから放す —— 残すと次に保存した伝票（次の客）へ
     前の客の署名・証件・申告が結び付く。まだ客が触っている受付は消さない。判断は counterAfterSlipReset */
  const counterResetSeenRef = useRef(tab?.counterResetAt);
  useEffect(() => {
    const at = tab?.counterResetAt;
    if (at === counterResetSeenRef.current) return;
    counterResetSeenRef.current = at;
    if (counterSession?.managementOnly) {
      collectedCounterSessionIdRef.current = null;
      collectedCounterSessionRef.current = null;
      return; // 新規を再度押しても、旧受付の管理入口は残す。
    }
    const s = counterLatestSessionRef.current ?? collectedCounterSessionRef.current;
    const action = useSlipTabStore.getState().getTab(tabId)?.counterResetForce ? counterAfterSplitReturn(s) : counterAfterSlipReset(s);
    if (action === 'KEEP') return;
    if (s) {
      if (action === 'RELEASE') discardCounter(s.id);
      else {
        try { discardCounterSession(tabId, s.id); }
        catch { toast.error(t('counterStrip.resetStorageFailed'), { duration: 15000 }); }
      }
    }
    activeCounterSessionIdRef.current = null;
    collectedContactIdRef.current = null;
    pickedContactRef.current = null;
    corporateWriteRef.current = null;
    collectedCounterSessionIdRef.current = null;
    collectedCounterSessionRef.current = null;
    counterLatestSessionRef.current = null;
    setCounterLiveSession(null);
    setCounterSession(null);
  }, [tab?.counterResetAt, tabId, counterSession?.managementOnly, discardCounter, t]);
  /** 直前の保存が収下の待ち（または収下の直後の読み直しの失敗）で止まった受付（自動印刷の準備が、収下の後にもう一度だけ試すため） */
  const saveWaitedForCollectRef = useRef<string | null>(null);
  const counterCollectionRef = useRef(createCounterCollectionFlight(getCounterSession, collectCounterSession));
  const counterAutoCollectRetryRef = useRef(new Map<string, number>());
  /** 同じ車号の以前のお客様を並べた受付で、操作員が「別の方（新規登録）」を押した受付の id（大王 2026-09-29） */
  const counterLegacyDeclinedRef = useRef<string | null>(null);
  const [counterLegacyDeclined, setCounterLegacyDeclined] = useState<string | null>(null);
  const [counterActionsHost, setCounterActionsHost] = useState<HTMLElement | null>(null);
  const [counterPrimaryHost, setCounterPrimaryHost] = useState<HTMLElement | null>(null);
  const [counterConfirmChipHost, setCounterConfirmChipHost] = useState<HTMLElement | null>(null);
  /* 区の hover 説明（受付の状態の言葉）。区には文字枠を置かないので、言葉は hover と toast にだけ出す */
  const [zoneHint, setZoneHint] = useState('');
  /** 下で定義する handleCounterCollected を、上のこの読みから呼ぶための手（依存に入れると定義前を踏む） */
  const counterCollectedHandlerRef = useRef<((s: CounterSession) => Promise<void>) | null>(null);

  /** 受付の読み取り（useCallback）から最新の「顧客名をクリア」を呼ぶ口 */
  const clearCustomerNameRef = useRef<(() => void) | null>(null);
  const cancelReleasedSessionRef = useRef<string | null>(null);
  const handleCounterSessionRead = useCallback((s: CounterSession): void => {
    if (counterSessionDiscarded(s.id)) {
      setCounterSession(prev => prev?.id === s.id ? { ...prev, holdsDevice: counterSessionHoldsDevice(s), onDevice: counterSessionCustomerOnDevice(s) } : prev);
      return;
    }
    if (!counterReceiptCurrent(s)) return;
    const profileTab = useSlipTabStore.getState().getTab(tabId);
    const profileKey = profileReadKey(s,profileTab);
    if (transactionProfileContext(s)) {
      const raw = JSON.parse(s.displayJson || '{}').transactionProfileContext;
      if (raw) profileContextCacheRef.current = {key:profileKey,context:raw};
    } else if (profileContextCacheRef.current?.key === profileKey) s = withTransactionProfileContext(s,profileContextCacheRef.current.context);
    else if (s.mode !== 'SALE' && s.receptionMode !== 'CORPORATE_QUICK' && s.customerId && (s.profileConfirmedAt || s.signedAt)
      && !transactionProfileContext(s) && !profileContextFlightsRef.current.has(profileKey)) {
      const epoch = customerSelectionEpoch.current;
      profileContextFlightsRef.current.add(profileKey);
      void loadTransactionProfile(s,profileTab).then(joined => {
        const latest = counterLatestSessionRef.current;
        const current = useSlipTabStore.getState().getTab(tabId);
        if (!latest || !counterReceiptCurrent(latest) || epoch !== customerSelectionEpoch.current
          || profileReadKey(latest,current) !== profileKey) return;
        const raw = JSON.parse(joined.displayJson || '{}').transactionProfileContext ?? null;
        profileContextCacheRef.current = {key:profileKey,context:raw};
        if (raw) handleCounterSessionRead(joined);
      }).catch(() => { /* Save rechecks this authoritative context and exposes any failure. */ })
        .finally(() => profileContextFlightsRef.current.delete(profileKey));
    }
    counterLatestSessionRef.current = s;
    // 「明細を iPad へ送る」（品目明細の行）が「送信済み」「客が待っている」を決める材料
    setCounterLiveSession(s);
    setCounterSession((prev) =>
      prev && prev.id === s.id
        ? { ...prev, holdsDevice: counterSessionHoldsDevice(s), onDevice: counterSessionCustomerOnDevice(s) }
        : prev);

    /* 🔴 客が「ご確認」で確かめた氏名を<b>画面へ</b>入れる（大王 2026-09-19 実機）。
       これが無いと「明細を送る」が永久に押せず、客は明細を確認できず署名に辿り着けない
       —— 閉じた死鎖だった（`counterDeclared.ts` に全体の図）。
       ⚠️ <b>画面だけ</b>。顧客主档へ書く資格は従来どおり「収下」を通ってから。
       ⚠️ 操作員が既に打っている名前は上書きしない（判断は純関数）。 */
    const current = useSlipTabStore.getState().tabs.find((x) => x.id === tabId);
    if (!current) return;
    if (s.mode === 'SALE') return;
    /* 🔴 取り消した受付の証件で付いたお客様はタブから外す（大王 2026-10-15 草稿 v2「不连累下一位客人」）。
       残すと同じタブで受け付けた次の客に、前の客の旧写しが自動で採用される（本番 車号 6000）。受付 1 件につき 1 回だけ */
    if (counterCancelledRecognitionToRelease(s, current)) {
      if (cancelReleasedSessionRef.current !== s.id) {
        cancelReleasedSessionRef.current = s.id;
        clearCustomerNameRef.current?.();
        toast.info(t('counterStrip.cancelReleasedCustomer'));
      }
      return;
    }
    // Collection can commit before its response/callback reaches this tab. Restore only an exact server-owned profile receipt.
    if (counterCollectedProfileBelongsToTab(s, current)) {
      collectedCounterSessionIdRef.current = s.id;
      collectedCounterSessionRef.current = s;
    } else if (collectedCounterSessionIdRef.current !== s.id
      && counterCollectedPointerRecoverable(s, current, counterSessionDiscarded(s.id), collectedCounterSessionIdRef.current)) {
      /* 🔴 P0（2026-10-07）: 収下は済んだのに「どの受付を収下したか」の覚えが空だと、伝票だけが保存・印刷され
         署名が載らない（本番 62064〜）。覚えは内存にしか無く、再読込・別の受付が先に占有（handleCounterCollected が即 reject）で空になる。
         サーバーの事実（このタブ・同顧客・同車号・署名済み・収下済み・未結び付き）から覚えを戻し、収下の後処理
         （顧客の確定・書き戻し・保存済みなら結び付け）をもう一度流す。条件は counterCollectedPointerRecoverable 1 か所。 */
      collectedCounterSessionIdRef.current = s.id;
      collectedCounterSessionRef.current = s;
      crumb('counter.pointer.recovered.poll', { tabId, slipId: current.savedSlipId });
      void counterCollectedHandlerRef.current?.(s).catch(() => { /* 保存時にもう一度結ぶ（下の保存門が同じ覚えを使う） */ });
    }
    /* 🔴 客が確認し終えたら自動で受け取る（大王 2026-09-27 11:2x「去掉『受け取る』，客人确认完自动收下」）。
       署名と申告がこの伝票へ結ばれ、PC は一行知らせるだけ。証件が別人・複数のときは受付条の「受け取る」を人が押す */
    if ((counterAutoCollectRetryRef.current.get(s.id) ?? 0) <= Date.now() && counterAutoCollect(s, current) === 'COLLECT') {
      counterAutoCollectRetryRef.current.set(s.id, Date.now() + 10000);
      void counterCollectionRef.current(s.id)
        .then(async (collected) => {
          if (counterSessionDiscarded(s.id)) return;
          await counterCollectedHandlerRef.current?.(collected);
          toast.success(t('counterStrip.autoCollected'));
        })
        .catch((e) => toast.error(getApiErrorMessage(e, t('counterStrip.autoCollectFailed'))));
    }

    /* 🔴 客が iPad で直した車牌の枠を開単頁へ取り込む（最後の一回が勝つ・大王 2026-09-27 09:3x）。
       車牌詳細が開いている間と、こちらが送信中の枠は取り込まない（操作員の打ちかけを黙って上書きしない） */
    if (plateSentRef.current.sessionId === s.id) {
      const canon = plateFromSessionView(s.plate);
      const local: PlateValues = {
        plateRegion: current.pendingPlateRegion ?? '',
        plateClass: current.pendingPlateClass ?? '',
        plateKana: current.pendingPlateKana ?? '',
      };
      const busy = new Set<PlateKey>(plateDetailOpenRef.current ? PLATE_KEYS : [...plateInflightRef.current.keys()]);
      const adopt = plateToAdopt(canon, local, 'OPERATOR', busy);
      if (Object.keys(adopt).length > 0) {
        // 先に控えを揃える —— 取り込んだ値を「操作員が変えた」と数えて送り返さない
        plateSentRef.current = { sessionId: s.id, values: { ...local, ...adopt } };
        updateFields(tabId, {
          ...(adopt.plateRegion !== undefined ? { pendingPlateRegion: adopt.plateRegion } : {}),
          ...(adopt.plateClass !== undefined ? { pendingPlateClass: adopt.plateClass } : {}),
          ...(adopt.plateKana !== undefined ? { pendingPlateKana: adopt.plateKana } : {}),
        });
      }
      /* 知らせるのは<b>いま開単頁の値が変わった枠</b>だけ（車牌詳細が開いていて取り込みを待った枠も、取り込んだ時に知らせる）。
         値の変化を見て知らせる形だと、待っている間に「見た」ことになって、取り込んだ時には黙ってしまう（実ブラウザで見つけた） */
      for (const key of Object.keys(adopt) as PlateKey[]) {
        const value = adopt[key] ?? '';
        const field = t(`counterStrip.plateField.${key}`);
        toast.info(value ? t('counterStrip.plateByCustomer', { field, value })
          : t('counterStrip.plateByCustomerCleared', { field }));
      }
    }

    if (recognizedCounterCustomerId(s, current, currentCounterIdentitySessionId())) {
      void bindCounterKnownCustomer(s).catch(() => {
        // Save rechecks the server and reports a failure; polling stays quiet.
      });
    }

    // The customer-selected company is a transaction-party snapshot, not a driver identity match.
    if (s.partyProfileConfirmed && s.submittedJson) {
      try {
        const declared = JSON.parse(s.submittedJson).declared;
        const companyName = declared?.party === 'CORPORATE' ? declared.company?.name : null;
        if (typeof companyName === 'string' && companyName.trim()) {
          /* 🔴 PC の操作員が明示的に選んだ顧客は iPad の法人選択に負けない（大王 2026-10-07）。
             上書きせず、「客人は iPad で会社 X を申告した」と一度だけ言う */
          if (operatorPickOverridesParty(current) && current?.customerId !== s.partyConfirmedCustomerId) {
            const hintKey = `${s.id}:declared:${companyName}`;
            if (counterCompanySwitchSeen.current !== hintKey) {
              counterCompanySwitchSeen.current = hintKey;
              toast.warning(t('slip.customerIdentity.companyDeclaredOnIpad', { company: companyName.trim() }), { duration: 15000 });
            }
            return;
          }
          if (s.partyConfirmedCustomerId == null) {
            const notice = counterCompanySwitchNotice(s, current, { name: companyName });
            const noticeKey = `${s.id}:new:${companyName}`;
            updateFields(tabId, { customerId: undefined, operatorPickedCustomerId: undefined, customerName: companyName, customerNameKana: '', customerAddress: null, customerInvoiceRegistration: undefined, customerIsSalesPartner: false, customerHasSales: false });
            if (notice && counterCompanySwitchSeen.current !== noticeKey) {
              counterCompanySwitchSeen.current = noticeKey;
              toast.warning(t('slip.customerIdentity.companyChosenByCustomer', notice));
            }
          }
          return;
        }
      } catch { /* Existing invalid-declaration handling remains authoritative. */ }
    }

    /* 🔴 <b>別人ではないかは、客がまだ目の前に居るうちに言う</b>（2026-09-19）。
       申告は「ご確認」を抜けた瞬間に上がるので、ここで気づける ——
       「收下」まで待つと客はもう財布を出している。
       ⚠️ <b>1 つの受付につき一度だけ</b>。受付条は 1.5 秒ごとに回るので、
          印を付けないと閉じても閉じても出続ける（客の前で操作員が窓と格闘する形）。
       ⚠️ 下の名前の自動記入は「操作員が打っていないとき」だけ走り、
          <b>打っているときは黙って return する</b> —— つまり食い違っている便ほど
          静かになる。だからこの検査は<b>その return より前</b>に置くこと。 */
    /* 裁定 96: 後端が証件の方へ替えた名義をタブへ移す。移すまで下の名前の食い違い窓を出さない（A の名前と B の証件を比べて「別人?」になる） */
    if (accountSwapPending(accountSwapOf(s),current)) { void applyAccountSwapRef.current(s); return; }
    if (syncTransactionProfile(s,current)) return;
    /* 🔴 署名済みの買取（「订单姓名与地址」の資料が来る受付）では、資料の読込が済む前の読込で名前の食い違い窓を先に出さない
       （大王 2026-10-08「这个弹框不要再弹出」「打印订单上就是他的名字」）。窓は後で「订单姓名与地址」窓に化けていた。
       伝票の宛名は保存の直前に今回の証件の値で決まる（performSave）。資料が来ない受付（旧い後端など）は收下時の読込で従来どおり言う。 */
    const profilePending = s.receptionMode !== 'CORPORATE_QUICK' && !!s.customerId && !!(s.profileConfirmedAt || s.signedAt); // SALE は上で return 済み
    if(hasSeparateVisitor(s)) {
      const visitor=separateVisitor(s);const choice=transactionNameChoice(s);
      if(choice && current.customerId===visitor?.accountId) {
        if(current.customerName!==choice.name) updateField(tabId,'customerName',choice.name);
      } else if(!profilePending && visitor && s.collectedAt && counterMismatchSeenRef.current!==visitor.version) {
        counterMismatchSeenRef.current=visitor.version;counterMismatchSourceRef.current=s;
        setNameMismatch({chosen:visitor.orderName,declared:visitor.person.name});
      }
      return;
    }
    /* 操作員がお客様を選び直して切り替えの釦が出ている間は、前の人の氏名で「別人では?」と聞かず、名前も移さない
       （見た印は付けない —— 切り替えられなくなれば今までどおり聞く） */
    if (counterCustomerSwap({ ...counterSwapInputRef.current, live: s, sessionId: s.id, customerId: current.customerId,
      customerName: current.customerName, operatorPickedCustomerId: current.operatorPickedCustomerId })?.reason === 'CUSTOMER') return;
    /* 署名の前に氏名の欄へ光標が在る＝お客様を選び直している途中。打ちかけの字で聞くと、窓が候補の上にかぶさって選べない。
       ここも見た印は付けない —— 欄を離れても食い違ったままなら、次の読込で今までどおり聞く */
    const retypingName = !s.signedAt && !!customerNameRef.current && document.activeElement === customerNameRef.current;
    if (!profilePending && !retypingName && counterMismatchSeenRef.current !== s.id) {
      const mismatch = findCounterNameMismatch({
        chosenCustomerName: current.customerName,
        declaredName: readDeclaredName(s.submittedJson),
      });
      if (mismatch) {
        counterMismatchSeenRef.current = s.id;
        counterMismatchSourceRef.current = s;
        setNameMismatch(mismatch);
      }
    }

    /* 🔴 以前のお客様（姓だけ）を選んだタブは、伝票の氏名を客が確かめた全名へ（大王 2026-09-29「直接覆盖成新名称」）。
       主档は保存の後に後端が補う（CounterIdAutoTranscribeService）。判断は純関数 1 か所 */
    if (counterNameWasCorrected(s, current)) return;
    const upgraded = legacyUpgradeName(parseIdentityResolution(s.identityResolution), current.customerId,
      current.customerName, parseCounterDeclaredName(s.submittedJson));
    if (upgraded) {
      updateField(tabId, 'customerName', upgraded);
      toast.success(t('slip.name.legacyUpgraded', { name: upgraded }));
      return;
    }

    const name = planCounterNameFill(parseCounterDeclaredName(s.submittedJson), current.customerName);
    if (!name) return;
    updateField(tabId, 'customerName', name);
    toast.success(t('slip.name.fromCounter', { name }));
  }, [tabId, updateField, updateFields, t, bindCounterKnownCustomer, counterSessionDiscarded, counterReceiptCurrent, counterNameWasCorrected, syncTransactionProfile,profileReadKey,loadTransactionProfile]);

  /** 待認を PC が決めた後: 受付を読み直し、この開単タブを決めた客へ結ぶ（主档は変えない）。結べたら true */
  const afterIdentityDecided = async (sessionId: string): Promise<boolean> => {
    try {
      const fresh = await getCounterSession(sessionId);
      if (fresh.id !== sessionId || fresh.pcTabKey !== tabId) return false;
      handleCounterSessionRead(fresh);
      const bound = await bindCounterKnownCustomer(fresh);
      return bound != null;
    } catch { return false; }
  };
  /** 印刷の門: 三択を開き、決まるか取消すまで待つ（取消は印刷しない・草稿へも落とさない） */
  const askIdentity = (sessionId: string): Promise<boolean> => {
    // 裏のタブ（自動印刷の準備・11-08）からは本人確認の窓を開かない —— 窓は今操作している標签の上へ出てしまう。
    // 止めて標签を赤にし、表へ戻ってから人が印刷を押せばいつもの窓が出る
    if (useSlipTabStore.getState().activeTabId !== tabId) return Promise.resolve(false);
    return new Promise(resolve => setIdentityPrompt({ sessionId, resolve }));
  };
  const startIdentitySearch = (sessionId: string) => {
    setIdentitySearchSession(sessionId);
    toast.info(t('counterIdentity.searchBanner'));
    setTimeout(() => customerNameRef.current?.focus(), 0);
  };

  /**
   * 証件で確かめた別人を名乗り、伝票の顧客を選び直してもらう（1.3 独審 HOLD の文面）。
   *
   * <p>保存の門（{@link performSave}）と収下の書き戻しの門（{@link applyCounterCollectedWrites}）が
   * <b>同じ 1 本</b>で言う —— 片方だけ文面や名乗り方が変わる形を作らない。</p>
   */
  /** 赤帯の出口（証件の方に切り替える）に使う、証件で確かめた方の顧客。引けなければ customer は null */
  /* 🔴 「当前不能重新选择此订单的资料」の赤帯の出口（大王 2026-10-07・Q-20261007-13）。判断は profileChoiceExitFor */
  const [profileChoiceExit, setProfileChoiceExit] = useState<ProfileChoiceExit | null>(null);
  const [profileChoiceDetachArmed, setProfileChoiceDetachArmed] = useState(false);
  const [verifiedOtherExit, setVerifiedOtherExit] =
    useState<(VerifiedOtherExit & { customer: Customer | null; name: string }) | null>(null);
  /** ② 証件の方へ替えた知らせ（大王 2026-09-27）。どの客の分かを控え、客が替わったら出さない（`verifiedSwitchNoticeFor`） */
  const [verifiedSwitch, setVerifiedSwitch] = useState<VerifiedSwitchNotice | null>(null);
  /** selectCustomer は下で宣言する普通の関数。useCallback の中から呼ぶために毎描画で控える */
  const selectCustomerRef = useRef<((c: Customer) => Promise<void>) | null>(null);
  const counterTrustedSelectionEpochRef = useRef<number | null>(null);
  /**
   * 裁定 96: 受付の名義替えをタブへ移す（客・付款・控え）。後端が先に済んでいるので、失敗しても次の読込でやり直す。
   * 付款は通常の選択の既定に任せない（`paymentOnAccountSwap`）ので、選択の前の値から決めて選択の後で書く。その間に押された付款は押したまま。
   */
  const accountSwapFlightRef = useRef<{ until: number } | null>(null);
  const applyAccountSwap = useCallback(async (s: CounterSession, force = false): Promise<boolean> => {
    const swap = accountSwapOf(s);
    const before = useSlipTabStore.getState().getTab(tabId);
    if (!swap || !before || counterSessionDiscarded(s.id)) return false;
    const flight = accountSwapFlightRef.current;
    if (!force && flight && flight.until > Date.now()) return false;
    accountSwapFlightRef.current = { until: Date.now() + 10000 };
    try {
      const requestedEpoch = customerSelectionEpoch.current;
      const requestedReset = before.counterResetAt;
      const { data: customer } = await customerApi.getById(accountSwapTargetId(swap));
      if (requestedEpoch !== customerSelectionEpoch.current || requestedReset !== useSlipTabStore.getState().getTab(tabId)?.counterResetAt) return false;
      const fromName = before.customerName || '—';
      const prior = before.accountSwapMemo;
      setVerifiedOtherExit(null);
      await selectCustomerRef.current?.(customer);
      const selected = useSlipTabStore.getState().getTab(tabId);
      if (selected?.customerId !== customer.id || selected.counterResetAt !== requestedReset) return false;
      counterTrustedSelectionEpochRef.current = customerSelectionEpoch.current;
      clearError(tabId);
      const plan = paymentOnAccountSwap(swap.direction, before, selected, prior);
      const documentName = swap.direction === 'TO_DOCUMENT' ? customer.name || '—' : swap.visitorName ?? prior?.documentName ?? '—';
      const originalName = swap.orderName ?? (swap.direction === 'TO_DOCUMENT' ? prior?.originalName ?? fromName : customer.name || '—');
      updateFields(tabId, {
        paymentMethod: plan.paymentMethod as PaymentMethod, paymentMethodPicked: plan.paymentMethodPicked,
        ...(swap.direction === 'RETURNED' ? { customerName: originalName,
          // 手打ちの名前（裁定 13）を、収下後の既定（A の登録名）で上書きさせない。保存は「手で直した氏名」の経路を通る
          counterNameCorrection: originalName !== customer.name ? { sessionId: s.id, customerId: customer.id, plateNo: selected.plateNo, resetAt: selected.counterResetAt ?? 0 } : undefined } : {}),
        accountSwapMemo: { sessionId: s.id, version: swap.version, direction: swap.direction, created: swap.created,
          originalId: swap.originalId, documentId: swap.documentId, originalName, documentName,
          paymentNote: plan.note, monthlyPicked: plan.monthlyPicked },
      });
      return true;
    } catch { return false; /* 次の読込でやり直す。保存は G6 が別人のまま通さない */ }
    finally { accountSwapFlightRef.current = null; }
  }, [tabId, clearError, updateFields, counterSessionDiscarded]);
  const applyAccountSwapRef = useRef(applyAccountSwap);
  applyAccountSwapRef.current = applyAccountSwap;
  const [accountSwapMarks, setAccountSwapMarks] = useState<AccountSwapMarks>({ dismissed: null, reopened: null });
  const [accountSwapBusy, setAccountSwapBusy] = useState(false);
  /** 「A に戻す」「B に替える」。後端が先（拒まれたら何も変えない）、通ったらタブを移す */
  const handleAccountSwap = async () => {
    const latest = counterLatestSessionRef.current;
    const swap = accountSwapOf(latest);
    if (!latest || !swap || accountSwapBusy) return;
    setAccountSwapBusy(true);
    try {
      await swapCounterAccount(latest.id, { pcTabKey: tabId, expectedVersion: swap.version, target: swap.direction === 'TO_DOCUMENT' ? 'ORIGINAL' : 'DOCUMENT' });
      const fresh = await getCounterSession(latest.id);
      counterLatestSessionRef.current = fresh;
      setCounterLiveSession(fresh);
      await applyAccountSwap(fresh, true);
      handleCounterSessionRead(fresh);
      setAccountSwapMarks({ dismissed: null, reopened: null });
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('slip.customerIdentity.resolutionBlocked')));
    } finally { setAccountSwapBusy(false); }
  };
  /**
   * 手で選んだ人 ≠ 証件で確かめた人 → <b>証件の方へ替える</b>（大王 2026-09-27 00:4x「自动改挂证件上的人，提醒一下」）。
   * 本人確認の記録は証件を出した人でなければならないので、元の人を残す選択肢は出さない。
   * 戻り値: 替えた = true ／ 証件の方の顧客が引けず替えられなかった = false（従来の赤帯で止まる）。
   *
   * <p>G6（後端の保存の門）は最後の保険としてそのまま —— ここで替え損ねても、別人のまま保存はされない。</p>
   */
  const markCounterVerifiedOther = useCallback(async (verifiedOther: number, sessionId?: string): Promise<boolean> => {
    if (accountSwapLeadsTo(counterLatestSessionRef.current, verifiedOther)) return applyAccountSwapRef.current(counterLatestSessionRef.current!, true);
    const resetAt = useSlipTabStore.getState().getTab(tabId)?.counterResetAt ?? 0;
    if (sessionId && !counterPurchaseWriteCurrent(sessionId, resetAt)) return false;
    if (sessionId && counterSessionDiscarded(sessionId)) return false;
    const requestedEpoch = customerSelectionEpoch.current;
    const requestedReset = useSlipTabStore.getState().getTab(tabId)?.counterResetAt;
    // 候補一覧は顧客番号を出さないので、選び直せるよう名前と車号も添える（引けなければ番号だけ）
    const who = { id: verifiedOther, name: '—', plate: '—' };
    let customer: Customer | null = null;
    try {
      const { data } = await customerApi.getById(verifiedOther);
      customer = data;
      who.name = data.name || '—';
      who.plate = data.plateNo || '—';
    } catch { /* 番号だけで名乗る */ }
    if (sessionId && !counterPurchaseWriteCurrent(sessionId, resetAt)) return false;
    if (sessionId && counterSessionDiscarded(sessionId)) return false;
    if (requestedEpoch !== customerSelectionEpoch.current || requestedReset !== useSlipTabStore.getState().getTab(tabId)?.counterResetAt) return false;
    if (customer) {
      const from = useSlipTabStore.getState().tabs.find((x) => x.id === tabId)?.customerName || '—';
      setVerifiedOtherExit(null);
      await selectCustomerRef.current?.(customer);
      const selected = useSlipTabStore.getState().getTab(tabId);
      if (selected?.customerId !== customer.id || selected.counterResetAt !== requestedReset) return false;
      counterTrustedSelectionEpochRef.current = customerSelectionEpoch.current;
      clearError(tabId);
      setVerifiedSwitch({ customerId: customer.id, from, to: customer.name || '—' });
      return true;
    }
    markError(tabId, t('slip.customerIdentity.counterVerifiedOther', who));
    // 出口（2026-09-26）。出すかどうかの判断は shouldOfferVerifiedOtherExit
    setVerifiedOtherExit({ customerId: verifiedOther, customer, name: who.name });
    return false;
  }, [tabId, markError, clearError, t, counterPurchaseWriteCurrent, counterSessionDiscarded]);

  const applyCounterPlate = useCallback((submittedJson?: string | null, sessionId?: string) => {
    if (sessionId && counterSessionDiscarded(sessionId)) return;
    const current = useSlipTabStore.getState().tabs.find((x) => x.id === tabId);
    if (!current) return;
    const declared = parseCounterDeclaredPlate(submittedJson);
    const plan = planPlateMasterWrite(declared, {
      region: current.pendingPlateRegion,
      plateClass: current.pendingPlateClass,
      kana: current.pendingPlateKana,
    });
    if (!plan) return;   // 客は触っていない、または値が同じ

    // ① 画面（タブ）へ反映。主档への書き込みが失敗しても、操作員の目には客の申告が残る
    if (plan.changed.region !== undefined) {
      // 地名は customers の 2 列（region / plate_region）。正本は `plateRegionUpdate`
      updateField(tabId, 'pendingPlateRegion', plan.changed.region);
      updateField(tabId, 'region', plan.changed.region);
      getPcTrace(pcTraceKeyRef.current)?.markOcrFilled('pendingPlateRegion');
    }
    if (plan.changed.plateClass !== undefined) { updateField(tabId, 'pendingPlateClass', plan.changed.plateClass); getPcTrace(pcTraceKeyRef.current)?.markOcrFilled('pendingPlateClass'); }
    if (plan.changed.kana !== undefined) { updateField(tabId, 'pendingPlateKana', plan.changed.kana); getPcTrace(pcTraceKeyRef.current)?.markOcrFilled('pendingPlateKana'); }

    const parts = [plan.changed.region, plan.changed.plateClass, plan.changed.kana]
      .filter((v) => v != null && v !== '').join(' ');

    toast.success(t('slip.plate.fromCounter', { parts }));
  }, [tabId, updateField, t, counterSessionDiscarded]);

  /**
   * 後端の收下で採番済みの担当者を更新する。同じ收下の再試行で担当者を新規作成しない。
   * 保存・掛接はこの結果を待つ。失敗時は資料を保全して再試行を知らせる。
   */
  const applyCounterCorporate = useCallback((submittedJson?: string | null, sessionId?: string) => {
    const resetAt = useSlipTabStore.getState().getTab(tabId)?.counterResetAt ?? 0;
    if (!counterPurchaseWriteCurrent(sessionId, resetAt)) return;
    const current = useSlipTabStore.getState().tabs.find((x) => x.id === tabId);
    if (!current?.customerId) return;
    const plan = planCorporateWrite(parseCounterDeclaredCorporate(submittedJson));
    if (!plan) return;
    const writeEpoch = customerSelectionEpoch.current;
    const isCurrentWrite = () => {
      const live = useSlipTabStore.getState().getTab(tabId);
      return !!live && live.customerId === current.customerId && live.counterResetAt === current.counterResetAt
        && customerSelectionEpoch.current === writeEpoch
        && (!sessionId || (currentCounterIdentitySessionId() === sessionId && !counterSessionDiscarded(sessionId)));
    };

    corporateWriteRef.current = (async () => {
      try {
        /* 🔴 会社の所在地は<b>ここでは書かない</b>（2026-09-20 に直した）。
           以前はここで `customerApi.update(id, { address })` を呼んでいたが、後端は
           `profileFieldsUpdate` が立っていないと住所を<b>一切書かない</b> ——
           つまりこの呼びは成功を返しながら<b>何もしていなかった</b>のに、
           画面は「控えました」と言っていた（`degrade-silently-is-a-lie-on-screen`）。
           そのフラグを立てる道も取れない: あれは 5 項目まとめて明示 null で書く契約なので、
           住所だけ送ると生年月日・証件番号・郵便番号・電話が黙って消える。
           連絡先は専用の口（`applyCounterDeclaredFill` → `/declared-fields`）へ寄せた。 */
        if (plan.contact) {
          let saved;
          let contactId = plan.contact.id;
          if (contactId == null && sessionId) {
            // 收下は後端の同一トランザクションで担当者を採番する。未知のPOSTを再発行しない。
            const latest = await getCounterSession(sessionId);
            if (!isCurrentWrite()) return;
            contactId = parseCounterDeclaredCorporate(latest.submittedJson)?.contact?.id;
          }
          if (contactId != null) {
            const stored = (await customerApi.listContacts(current.customerId!)).data
              .find((contact) => contact.id === contactId);
            if (!counterPurchaseWriteCurrent(sessionId, resetAt) || !isCurrentWrite()) return;
            if (!stored) throw new Error('担当者の保存済み情報が見つかりません');
            saved = await customerApi.updateContact(current.customerId!, contactId,
              preserveContactFields(plan.contact.body, stored));
          } else {
            throw new Error(t('counterCorporate.contactPending'));
          }
          if (!counterPurchaseWriteCurrent(sessionId, resetAt) || !isCurrentWrite()) return;
          pickedContactRef.current = saved.data;
          collectedContactIdRef.current = saved.data.id;
        }
        toast.success(t('counterCorporate.saved'));
      } catch (e) {
        if (!counterPurchaseWriteCurrent(sessionId, resetAt) || !isCurrentWrite()) return;
        toast.error(getApiErrorMessage(e, t('counterCorporate.saveFailed')));
        throw e;
      }
    })();
    // 元のPromiseは保存側で待つ。先に拒否されても未処理rejectionにしない。
    void corporateWriteRef.current.catch(() => {});
  }, [tabId, t, counterSessionDiscarded, counterPurchaseWriteCurrent]);

  /**
   * 受付で客が申告した連絡先（電話・法人なら会社の所在地）を、顧客主档の<b>空欄へ埋める</b>。
   * 便6・2026-09-20。
   *
   * <p>🔴 <b>上書きはしない。</b>既に値が入っていたら後端が {@code kept} で返し、
   * ここは<b>人に見せるだけ</b>にする —— 運転手の携帯で会社の代表番号を黙って
   * 差し替えない、かつ「言ったのに消えた」を作らない。</p>
   *
   * <p>⚠️ 個人の受付からは<b>電話しか取らない</b>。住所は証件から読んだ値かもしれず、
   * {@code customers.address} は税理士 CSV へ出る（V96・裁定 C-0）。判断は
   * `planCounterDeclaredFill` が持つ。</p>
   *
   * <p>⚠️ 失敗しても保存を止めない。客はもう帰るところ。</p>
   */
  /** 戻り値: 後端の結果 ／ 送る物が無かった = null ／ 失敗・断られた = undefined（変更カードが「まだ」と言う材料） */
  const applyCounterDeclaredFill = useCallback(async (submittedJson?: string | null,
    sessionId?: string): Promise<CounterFillOutcome | null | undefined> => {
    const resetAt = useSlipTabStore.getState().getTab(tabId)?.counterResetAt ?? 0;
    if (!counterPurchaseWriteCurrent(sessionId, resetAt)) return undefined;
    const current = useSlipTabStore.getState().tabs.find((x) => x.id === tabId);
    if (!current?.customerId) return null;
    const writeEpoch = customerSelectionEpoch.current;
    const isCurrentWrite = () => {
      const live = useSlipTabStore.getState().getTab(tabId);
      return !!live && live.customerId === current.customerId && live.counterResetAt === current.counterResetAt
        && customerSelectionEpoch.current === writeEpoch
        && (!sessionId || (currentCounterIdentitySessionId() === sessionId && !counterSessionDiscarded(sessionId)));
    };
    const plan = planCounterDeclaredFill(parseCounterDeclaredContact(submittedJson), {
      address: current.customerAddress,
      // 電話はタブが持っていない（伝票に出ない欄）。分からないので undefined ——
      // 送ってよいかの最終判断は、実際の値を見られる後端が持つ
      phone: undefined,
    });
    if (!plan) return null;
    {
      try {
        // どの受付の申告かを名乗る —— 証件で確かめた人と違う顧客へは後端が 409 で断る（2026-09-25 E2E ①）
        const { data } = await customerApi.fillDeclaredFields(current.customerId!,
          { ...plan, counterSessionId: sessionId });
        if (!counterPurchaseWriteCurrent(sessionId, resetAt) || !isCurrentWrite()) return undefined;
        if (sessionId && counterSessionDiscarded(sessionId)) return undefined;
        if (useSlipTabStore.getState().tabs.find((x) => x.id === tabId)?.customerId !== current.customerId) return undefined;
        if (data.filled.includes('address') && plan.address) {
          updateField(tabId, 'customerAddress', plan.address);
          getPcTrace(pcTraceKeyRef.current)?.markOcrFilled('customerAddress');
        }
        if (data.filled.length > 0) toast.success(t('counterFill.saved'));
        /* 控えなかった番号（既に別の番号が在った）は、以前は 8 秒のトーストで消えていた。
           いまは変更カード（BOARD #43）が前後を残して見せる —— ここでは言わない */
        if (data.filled.includes('phone')) {
          setCustomerEvidence((prev) => (prev && prev.customerId === current.customerId
            ? { ...prev, phone: data.customer.phone ?? plan.phone } : prev));
        }
        return { filled: data.filled, kept: data.kept };
      } catch (e) {
        if (!counterPurchaseWriteCurrent(sessionId, resetAt) || !isCurrentWrite()) return undefined;
        if (sessionId && counterSessionDiscarded(sessionId)) return undefined;
        if (useSlipTabStore.getState().tabs.find((x) => x.id === tabId)?.customerId !== current.customerId) return undefined;
        const verifiedOther = counterIdentityMismatchVerifiedId(e);
        if (verifiedOther != null) {
          void markCounterVerifiedOther(verifiedOther, sessionId);
          return undefined;
        }
        toast.error(getApiErrorMessage(e, t('counterFill.failed')));
        return undefined;
      }
    }
  }, [tabId, t, markCounterVerifiedOther, counterSessionDiscarded, updateField, counterPurchaseWriteCurrent]);

  // Collection may precede customer creation, and reload may interrupt its first write.
  // Both paths retry the same scoped, fill-only phone write once; backend identity protection remains active.
  const lastCollectedPhoneReplay = useRef<string | null>(null);
  const counterCollectedFlightRef = useRef(new Map<string, Promise<void>>());
  useEffect(() => {
    const current = useSlipTabStore.getState().tabs.find((x) => x.id === tabId);
    const collected = collectedCounterSessionRef.current;
    // Recovery must not race the collection's pending master read and ownership check.
    if (collected && counterCollectedFlightRef.current.has(collected.id)) return;
    if (collected && (counterSessionDiscarded(collected.id) || hasSeparateVisitor(collected))) return;
    const replay = counterCollectedPhoneReplay(collected, current, counterSession?.id, justRegisteredCustomerId);
    if (!replay || replay.key === lastCollectedPhoneReplay.current) return;
    lastCollectedPhoneReplay.current = replay.key;
    void applyCounterDeclaredFill(replay.submittedJson, collected!.id);
  }, [tabId, tab?.customerId, counterSession?.id, justRegisteredCustomerId, applyCounterDeclaredFill, counterSessionDiscarded]);

  /**
   * 「受け取る」で届いた申告を書き戻す<b>唯一の入口</b>（ナンバー・法人の担当者・申告の連絡先）。
   *
   * <p>🔴 <b>書き戻す前に、証件で確かめた人と伝票の顧客が同じかを見る</b>（2026-09-25 本地 E2E ①）。
   * 以前は 3 つとも伝票の顧客へそのまま走り、証件で A と確かめた受付でも操作員が B を選んでいれば
   * A の申告電話が B の主档の空欄へ入った。保存は HOLD で止まるが、主档へ入った電話は戻らず、
   * #268 以後は B の次の来店で iPad が A の電話を B に見せる。判断は純関数（`counterCollectedWriteConflict`）。</p>
   *
   * <p>⚠️ 食い違えば<b>画面にも書かない</b>（ナンバーはタブの控えへも入れない）。受付が後で取消・期限切れに
   * なると保存の HOLD は外れるので、タブに残した A の申告が B の伝票に載って出てしまう。
   * 直す道は保存と同じ —— 伝票の顧客を証件の方に選び直す。</p>
   *
   * <p>⚠️ 後端も同じ判断で断る（{@code counterSessionId}）。こちらは先回りして、断られる要求を送らない。</p>
   */
  const applyCounterCollectedWrites = useCallback(async (s: CounterSession): Promise<void> => {
    if (!counterReceiptCurrent(s) || s.mode === 'SALE') return;
    if(hasSeparateVisitor(s)) return;
    getPcTrace(pcTraceKeyRef.current)?.milestone('OCR_RETURNED');
    const resetAt = useSlipTabStore.getState().getTab(tabId)?.counterResetAt ?? 0;
    const verifiedOther = counterCollectedWriteConflict(s,
      useSlipTabStore.getState().tabs.find((x) => x.id === tabId));
    if (verifiedOther != null) {
      /* ② 大王 2026-09-27「自动改挂证件上的人」: 証件の方へ替えてから、同じ書き戻しをその人へやり直す。
         替えられなかった（顧客が引けない）ときだけ従来の赤帯で止まる */
      if (!await markCounterVerifiedOther(verifiedOther, s.id)) throw new Error(t('slip.customerIdentity.counterCheck'));
      if (counterSessionDiscarded(s.id)) return;
    }
    applyCounterPlate(s.submittedJson, s.id);
    /* 便5: 法人の申告（会社の所在地・担当者）を書き戻す。⚠️ <b>非同期</b>で、
       担当者の行が生えて初めて `contactId` が決まる —— だから `linkCounterSignature` は
       `corporateWriteRef` を待ってから結ぶ。ここで await しないのは、客を待たせずに受付条を閉じるため。 */
    applyCounterCorporate(s.submittedJson, s.id);
    /* 便6: 申告の電話（法人は会社の所在地も）を主档の空欄へ。⚠️ 上の法人便とは
       <b>別の表・別の端点</b>なので、同じ行への同時 PUT にはならない
       （`concurrent-puts-clobber-whole-row`）。 */
    /* BOARD #43: 書き戻す<b>前</b>の主档を控えてから書き、今回の食い違いを 1 枚のカードにする。
       ⚠️ 前を先に読むこと —— 書いた後に読むと、空欄を埋めた電話が「前から在った」に化ける。 */
    const writeEpoch = customerSelectionEpoch.current;
    const customerId = useSlipTabStore.getState().tabs.find((x) => x.id === tabId)?.customerId;
    await (async () => {
      let before: Customer | null = null;
      if (customerId != null) {
        try { before = (await customerApi.getById(customerId)).data ?? null; } catch { /* カードを出さないだけ */ }
      }
      if (writeEpoch !== customerSelectionEpoch.current || counterSessionDiscarded(s.id) || useSlipTabStore.getState().getTab(tabId)?.customerId !== customerId) throw new Error(t('slip.print.savedContextChanged'));
      // 職業は両側入力の正本（最後の一回）を重ねてから主档へ（PC で入れた・直した職業も残る・草稿 K）
      if (!counterReceiptCurrent(s, resetAt)) return;
      const fill = await applyCounterDeclaredFill(s.submittedJson, s.id);
      if (!before || !counterReceiptCurrent(s, resetAt)) return;
      const rows = buildCounterChanges({
        submittedJson: s.submittedJson,
        master: { name: before.name ?? '', phone: before.phone ?? '', address: before.address ?? '' },
        fill: fill === null ? { filled: [], kept: [] } : fill,
        autoFromId: counterAutoTranscribeApplies(parseIdentityResolution(s.identityResolution), s.customerId, customerId),
      });
      // 同じタブで顧客が替わっていたら出さない（別の客の前後を見せない）
      if (useSlipTabStore.getState().tabs.find((x) => x.id === tabId)?.customerId !== customerId) return;
      setCounterChanges(rows.length > 0 ? { sessionId: s.id, customerId: customerId!, rows } : null);
    })();
  }, [tabId, applyCounterPlate, applyCounterCorporate, applyCounterDeclaredFill, markCounterVerifiedOther, counterSessionDiscarded, counterReceiptCurrent, t]);

  /** 保存で後端が証件の内容へ揃えた結果を言う（裁定表 #352）。何も選ばせない */
  const showCounterTranscribed = useCallback((transcribed: NonNullable<AttachSlipResult['transcribed']>) => {
    toast.success(t('counterChanges.transcribedToast', { count: transcribed.length }));
    const customerId = useSlipTabStore.getState().tabs.find((x) => x.id === tabId)?.customerId;
    if (customerId == null) return;
    setCounterChanges((prev) => {
      const base = prev && prev.customerId === customerId ? prev.rows : [];
      return { sessionId: prev?.sessionId ?? '', customerId, rows: applyTranscribedToChanges(base, transcribed) };
    });
  }, [tabId, t]);

  /** 戻り値: 結び付けが済んだ・結ぶものが無かった = true ／ 失敗した = false（印刷側が「再印刷」を言う材料） */
  const saleAttachWarningRef = useRef<string | null>(null);
  const linkCounterSignature = useCallback(async (slipId?: number | null): Promise<boolean> => {
    /* 🔴 収下と保存は<b>どちらが先でもよい</b>（2026-09-18・本番の実流で踏んだ・他窓 #185）。
       以前はここが結び付けの唯一の跳びで、しかも「収下したときに覚えた id」しか読まなかった。
       操作員が保存を先に押すと その id はまだ空で、黙って抜けて<b>写しが永久に移らない</b>。
       判断は {@link counterAttachTarget} 1 か所へ寄せ、収下の側からも同じ関数を呼ぶ。 */
    const current = useSlipTabStore.getState().getTab(tabId);
    const live = counterLatestSessionRef.current;
    const saleSessionId = current?.slipType === 'SALE' && live?.pcTabKey === tabId
      && live.mode === 'SALE' && !counterSessionDiscarded(live.id)
      ? live.id : null;
    if (current?.slipType === 'SALE' && !saleSessionId) return true;
    const target = counterAttachTarget(saleSessionId ?? collectedCounterSessionIdRef.current, slipId);
    const reset = current?.counterResetAt;
    const customer = current?.customerId;
    const revision = currentDetailsRevisionRef.current;
    const savedSlipId = current?.savedSlipId ?? slipId;
    const saleWarningKey = JSON.stringify([saleSessionId, slipId, customer, reset, revision]);
    const saleCurrent = (requireSaved = true) => !saleSessionId || (counterLatestSessionRef.current?.id === saleSessionId
      && useSlipTabStore.getState().getTab(tabId)?.counterResetAt === reset
      && useSlipTabStore.getState().getTab(tabId)?.customerId === customer
      && useSlipTabStore.getState().getTab(tabId)?.slipType === 'SALE'
      && (!requireSaved || useSlipTabStore.getState().getTab(tabId)?.savedSlipId === savedSlipId)
      && currentDetailsRevisionRef.current === revision);
    if (!target) return true;
    const { sessionId } = target;
    const linkReset = useSlipTabStore.getState().getTab(tabId)?.counterResetAt;
    const linkEpoch = customerSelectionEpoch.current;
    const linkCustomer = useSlipTabStore.getState().getTab(tabId)?.customerId;
    const allowed = verificationReplacementAllowed.current;
    const replaceVerification = !!allowed && allowed.sessionId === sessionId && allowed.slipId === target.slipId
      && allowed.customerId === linkCustomer && allowed.resetAt === linkReset && allowed.epoch === linkEpoch;
    const isCurrentLink = () => !counterSessionDiscarded(sessionId) && collectedCounterSessionIdRef.current === sessionId
      && currentCounterIdentitySessionId() === sessionId
      && linkCustomer === useSlipTabStore.getState().getTab(tabId)?.customerId
      && linkReset === useSlipTabStore.getState().getTab(tabId)?.counterResetAt && linkEpoch === customerSelectionEpoch.current;
    /* 🔴 <b>担当者の行が生えるのを待つ</b>（便5・V109）。上の裁定で収下と保存が
       <b>同じ回で走る</b>ようになったので、待たないと `contactId` が空のまま写しが渡る ——
       例外も出ず、テストも緑のまま、<b>写しが会社の行に入る</b>だけ（V109 が解こうとした形へ戻る）。
       ⚠️ 書けなかった便は待ちだけ解いて先へ進む。後端が今回の担当者を検証できなければ、
       写しは intake に残し移交失敗を知らせる。会社枠へは落とさず、印刷の制限は増やさない。 */
    if (!saleSessionId && corporateWriteRef.current) {
      try { await corporateWriteRef.current; } catch { /* 画面は applyCounterCorporate が言った */ }
    }
    if (!saleCurrent(false) || (!saleSessionId && !isCurrentLink())) return false;
    try {
      const res = !saleSessionId && replaceVerification
        ? await attachCounterSlip(sessionId, target.slipId, collectedContactIdRef.current, true)
        : hasSeparateVisitor(collectedCounterSessionRef.current) || transactionProfileContext(collectedCounterSessionRef.current)
          ? await attachCounterSlip(sessionId,target.slipId,null,false,tabId)
          : await attachCounterSlip(sessionId, target.slipId, saleSessionId ? null : collectedContactIdRef.current);
      if (!saleCurrent() || (!saleSessionId && !isCurrentLink())) return false;
      if (saleSessionId) saleAttachWarningRef.current = null;
      // ⚠️ `attempted=false` は「移す写しが無かった」＝正常。ここで警告すると
      //    証件を読ませない普通の受付のたびに赤が出る
      if (res.attempted && !res.handedOver) {
        toast.warning(t('counterHandoff.idDocHandoverFailed'), {
          description: t('counterHandoff.idDocHandoverFailedHint'),
          duration: 10000,
        });
      }
      // 証件で確かめたお客様の氏名・住所・生年月日は、後端が写しを渡した直後に自動で揃えた（裁定表 #352）。
      // 画面は結果を言うだけ —— 何も選ばせない（大王「不给操作员增加判断负担」）
      if (res.transcribed && res.transcribed.length > 0) showCounterTranscribed(res.transcribed);
      if (res.autofillHeld) setCounterChanges(changesAfterAutofillHeld);
      setAutofillHeld((prev) => nextAutofillHeld(prev, { sessionId, slipId: target.slipId, resetAt: linkReset,
        held: res.autofillHeld, transcribed: (res.transcribed?.length ?? 0) > 0 }));
      return true;
    } catch (e) {
      if (saleSessionId) {
        // 保存／印刷に共通の非阻断提示。同じ表示版の連続した保存→印刷では重複しない。
        if (saleCurrent() && saleAttachWarningRef.current !== saleWarningKey) {
          saleAttachWarningRef.current = saleWarningKey;
          toast.warning(t('counterHandoff.saleAttachFailed'), { duration: 10000 });
        }
        return false;
      }
      if (!isCurrentLink()) return false;
      const code = (e as {response?:{data?:{code?:string}}})?.response?.data?.code;
      if (code === 'COUNTER_VISIT_VERIFICATION_REPLACEMENT_REQUIRED') {
        setVerificationReplacement({sessionId,slipId:target.slipId,customerId:linkCustomer,resetAt:linkReset,epoch:linkEpoch});
        return false;
      }
      /* 🔴 証件の方と伝票の顧客が違うので後端が結び付けを断った（1.3 独審 HOLD・0feb）。
         下の「預かりから手で登録できます」は出さない —— 手で登録すると A の写しを B に付けることになる。
         直すのは写しの行き先ではなく伝票の顧客。 */
      if (isCounterIdentityMismatch(e)) {
        toast.error(t('counterHandoff.identityMismatch'), {
          description: t('counterHandoff.identityMismatchHint'),
          duration: 12000,
        });
        return false;
      }
      /* 🔴 <b>黙って飲み込まない</b>（2026-09-19）。ここが投げると、署名が伝票へ載らないだけでなく
         <b>証件の写しも顧客へ移らない</b> —— つまり法定の本人確認の控えが付かない。
         それまでは catch が空で、画面は完全に正常に見えていた（`done-locally-is-not-delivered`）。
         ⚠️ 例外は<b>投げ直さない</b>: 伝票の保存はもう済んでいる。ここで投げると、
         受付を使った日だけ保存が壊れたように見える。言うだけにして、出口も示す。 */
      toast.warning(t('counterHandoff.idDocHandoverFailed'), {
        description: t('counterHandoff.idDocHandoverFailedHint'),
        duration: 10000,
      });
      return false;
    }
  }, [tabId, t, showCounterTranscribed, counterSessionDiscarded]);

  /**
   * 署名と証件の写しを伝票へ結ぶ要求を<b>走らせて、その完了を覚えておく</b>（2026-09-25 本番 No.100031）。
   *
   * <p>「印刷・出納帳へ記入」は保存の直後に印刷用 PDF を取りに行く。結び付け（attach-slip）が
   * 終わる前に取ると、後端は署名の無い PDF を作る —— 実測で PDF 要求が 37ms 先に着いていた。
   * {@link handlePrint} はここで覚えた完了を<b>上限つきで</b>待ってから PDF を取る。</p>
   *
   * <p>⚠️ 結ぶ入口はすべてこれを通す（`void linkCounterSignature(...)` を直接書かない）。
   * 1 か所でも直接書くと、その経路だけ印刷が待たずに署名の無い紙が出る。</p>
   */
  const counterLinkPendingRef = useRef<Promise<boolean> | null>(null);
  const counterAttachFlightsRef = useRef(new Map<string, Promise<boolean>>());
  const counterAttachedScopesRef = useRef(new Set<string>());
  const startCounterLink = useCallback((slipId?: number | null): Promise<boolean> => {
    const current = useSlipTabStore.getState().getTab(tabId);
    const version = current?.savedSlipId === slipId ? current?.savedSlipVersion
      : current?.continuationSlips?.find(slip => slip.slipId === slipId)?.version;
    const key = JSON.stringify([collectedCounterSessionIdRef.current, slipId, version,
      current?.customerId, current?.counterResetAt, customerSelectionEpoch.current]);
    const completedKey = () => JSON.stringify([key, collectedContactIdRef.current]);
    if (collectedCounterSessionIdRef.current && slipId && counterAttachedScopesRef.current.has(completedKey()))
      return Promise.resolve(true);
    const existing = counterAttachFlightsRef.current.get(key);
    if (existing) return existing;
    const pending = linkCounterSignature(slipId);
    counterAttachFlightsRef.current.set(key, pending);
    counterLinkPendingRef.current = pending;
    void pending.then(ok => {
      if (ok && collectedCounterSessionIdRef.current && slipId) {
        // 成功だけを今回受付・伝票版・担当者の範囲で復用。失敗/別版は再確認する。
        if (counterAttachedScopesRef.current.size >= 256) counterAttachedScopesRef.current.clear();
        counterAttachedScopesRef.current.add(completedKey());
      }
    }).finally(() => {
      counterAttachFlightsRef.current.delete(key);
      if (counterLinkPendingRef.current === pending) counterLinkPendingRef.current = null;
    });
    return pending;
  }, [tabId, linkCounterSignature]);

  /**
   * 束（続き伝票）の全枚を<b>1 枚目から順に</b>同じ受付へ結ぶ。後端は 1 枚目を受付の「元の伝票」として持つので、
   * 順を入れ替えない。印刷は {@code counterLinkPendingRef} の待ちが終わってから PDF を取る。
   */
  const startCounterLinkForGroup = useCallback((slipIds: number[]): Promise<boolean> => {
    if (slipIds.length === 0) return Promise.resolve(true);
    const chain = (async () => {
      for (const id of slipIds) {
        if (!await startCounterLink(id)) return false;
      }
      return true;
    })();
    counterLinkPendingRef.current = chain;
    void chain.finally(() => {
      if (counterLinkPendingRef.current === chain) counterLinkPendingRef.current = null;
    });
    return chain;
  }, [startCounterLink]);

  /**
   * 受付を受け取った。<b>伝票が既に保存されていれば その場で結ぶ</b>。
   *
   * <p>判断そのものは {@link counterAttachTarget} が持つ —— ここと保存の跳びで
   * 別々に書くと、片方だけ直った形が必ず生まれる。</p>
   */
  const handleCounterCollected = useCallback((incoming: CounterSession): Promise<void> => {
    let s = incoming;
    if (!counterReceiptCurrent(s) || s.mode === 'SALE') return Promise.resolve();
    const currentReceiptId = currentCounterIdentitySessionId();
    if (currentReceiptId && currentReceiptId !== s.id) return Promise.reject(new Error(t('slip.print.savedContextChanged')));
    const pending = counterCollectedFlightRef.current.get(s.id);
    if (pending) return pending;
    const selectionEpoch = customerSelectionEpoch.current;
    const resetAt = useSlipTabStore.getState().getTab(tabId)?.counterResetAt;
    counterLatestSessionRef.current = s;   // 受け取った直後に刷っても止めない（次の読みを待たない）
    collectedCounterSessionIdRef.current = s.id;
    collectedCounterSessionRef.current = s;
    const flight = (async () => {
      await bindCounterKnownCustomer(s);
      if (currentCounterIdentitySessionId() !== s.id || selectionEpoch !== customerSelectionEpoch.current || resetAt !== useSlipTabStore.getState().getTab(tabId)?.counterResetAt) throw new Error(t('slip.print.savedContextChanged'));
    if (counterSessionDiscarded(s.id)) return;
    /* 書き戻し（ナンバー・法人・申告の連絡先）は門を通す。証件の人と伝票の顧客が違えば 1 つも書かない。
       ⚠️ 上の引き当て（空のタブに証件の人を入れる）の<b>後</b>で見ること —— 先に見ると、
       これから A が入るタブを「顧客なし」と読んで素通しする。 */
    await applyCounterCollectedWrites(s);
    const appliedEpoch = customerSelectionEpoch.current;
    if (appliedEpoch !== selectionEpoch && appliedEpoch !== counterTrustedSelectionEpochRef.current) throw new Error(t('slip.print.savedContextChanged'));
    if (corporateWriteRef.current) await corporateWriteRef.current;
    if (currentCounterIdentitySessionId() !== s.id || appliedEpoch !== customerSelectionEpoch.current || resetAt !== useSlipTabStore.getState().getTab(tabId)?.counterResetAt || counterSessionDiscarded(s.id)) throw new Error(t('slip.print.savedContextChanged'));
    const liveNameTab = useSlipTabStore.getState().getTab(tabId);
    s = await loadTransactionProfile(s,liveNameTab);
    if (currentCounterIdentitySessionId() !== s.id || appliedEpoch !== customerSelectionEpoch.current || resetAt !== useSlipTabStore.getState().getTab(tabId)?.counterResetAt || counterSessionDiscarded(s.id)) throw new Error(t('slip.print.savedContextChanged'));
    counterLatestSessionRef.current = s;
    collectedCounterSessionRef.current = s;
    setCounterLiveSession(s);
    if (accountSwapPending(accountSwapOf(s),liveNameTab)) { await applyAccountSwapRef.current(s); return; }
    if (syncTransactionProfile(s,liveNameTab)) return;
    if(hasSeparateVisitor(s)) {
      const visitor=separateVisitor(s);const choice=transactionNameChoice(s);
      if(choice && liveNameTab?.customerId===visitor?.accountId) updateField(tabId,'customerName',choice.name);
      else if(visitor) {
        counterMismatchSeenRef.current=visitor.version;counterMismatchSourceRef.current=s;
        setNameMismatch({chosen:visitor.orderName,declared:visitor.person.name});
      }
      return;
    }
    const confirmedName = counterNameWasCorrected(s, liveNameTab) ? null : confirmedCounterVisitName(s, liveNameTab);
    if (confirmedName && confirmedName !== useSlipTabStore.getState().getTab(tabId)?.customerName) updateField(tabId, 'customerName', confirmedName);
    /* 🔴 署名後に客が氏名を直して署名し直した便（A 審査 条件⑤）: 伝票が前の署名の氏名のままなら新しい氏名へ。
       操作員が別の名前にしていたら動かさず、下の「別人?」をこの署名でもう一度だけ言う（同じ受付でも署名が新しい） */
    const resignedName = confirmedName || counterNameWasCorrected(s, liveNameTab) ? null : resignedCounterVisitName(s, useSlipTabStore.getState().getTab(tabId));
    if (resignedName) {
      updateField(tabId, 'customerName', resignedName);
      toast.success(t('slip.name.fromCounter', { name: resignedName }));
    }
    const revisionKey = counterSignatureRevisionKey(s);
    if (revisionKey && counterResignSeenRef.current !== revisionKey) {
      counterResignSeenRef.current = revisionKey;
      if (counterMismatchSeenRef.current === s.id) counterMismatchSeenRef.current = null;
    }
    noticeCounterCheck(s);
    /* 🔴 <b>別人ではないかを一度だけ言う</b>（2026-09-19 実測: PC「小林」/ iPad「大王本人の証件の氏名」の便を
       受付から保存まで通したが、どの画面も一言も言わなかった）。
       判断は純関数 —— 代理で来た客に毎回鳴らさないための例外（含む・空）もそこに在る。
       ⚠️ <b>門ではない</b>。保存も印刷も塞がない（代理で来るのは日常）。 */
    if (counterMismatchSeenRef.current !== s.id) {
      // 途中で言えていれば二度は言わない。言えていない便（申告が遅れて届いた等）はここが最後の機会
      const late = findCounterNameMismatch({
        chosenCustomerName: useSlipTabStore.getState().tabs.find((x) => x.id === tabId)?.customerName,
        declaredName: readDeclaredName(s.submittedJson),
      });
      if (late) {
        counterMismatchSeenRef.current = s.id;
        counterMismatchSourceRef.current = s;
        setNameMismatch(late);
      }
    }
    // 続き伝票（BOARD #34）: 保存が先だった便は束の全枚を 1 枚目から順に同じ受付へ結ぶ
    const group = groupSlipsOfTab(useSlipTabStore.getState().tabs.find(t => t.id === tabId));
    if (group.length > 1) await startCounterLinkForGroup(group.map(g => g.id));
    else await startCounterLink(group[0]?.id);
    })();
    counterCollectedFlightRef.current.set(s.id, flight);
    void flight.then(() => counterCollectedFlightRef.current.delete(s.id), () => counterCollectedFlightRef.current.delete(s.id));
    return flight;
  }, [tabId, applyCounterCollectedWrites, noticeCounterCheck,
      startCounterLink, startCounterLinkForGroup, bindCounterKnownCustomer, counterSessionDiscarded, counterReceiptCurrent, counterNameWasCorrected, t, updateField, syncTransactionProfile, loadTransactionProfile]);
  counterCollectedHandlerRef.current = handleCounterCollected;

  /** 🔴 署名がこの伝票に結ばれないまま刷らない（Q-20260927-03）。止めたら true。出口は受付条の「受け取る」 */
  const refuseStrandedSignature = useCallback((): boolean => {
    if (!counterPrintWouldStrandSignature(counterLatestSessionRef.current, tabId)) return false;
    getPcTrace(pcTraceKeyRef.current)?.block('PRINT', 'counterStrip.strandedBlock');
    toast.error(t('counterStrip.strandedBlock'));
    setForcePrintBlocked(true); // 止めた —— 強制印刷の出口を出す（大王 ②）
    return true;
  }, [tabId, t]);

  const runIdDocAction = useCallback(
    (action: IdDocumentAction) => {
      const customerId = tab?.customerId ?? null;
      // 🔴 顧客が決まっていなくても受け付ける（V77 の預かり）—— 現場は
      //    「証件を受け取ったらまず複合機に載せる。顧客名はまだ空」の順で動く。
      //    ⚠️ <b>車号も要求しない</b>（大王の裁定 2026-09-05）: 法人は名刺を
      //    受け取った第一時間にスキャンするので、その時点では車号も名前も無い。
      //    手掛かりが無い便は預かり一覧で時刻と受付者から拾う
      if (action.mode) {
        void useIdScanStore.getState().start({
          customerId,
          // 🔴 起こしたタブを控える。顧客で引くと、走っている最中に客が入れ替わった瞬間に見失う
          tabId,
          plateNo: tab?.plateNo || null,
          customerName: tab?.customerName || null,
          side: 'FRONT',
          mode: action.mode,
        });
        return;
      }
      if (action.key === 'upload') {
        idDocFileRef.current?.click();
        return;
      }
      // 控えの画像を見る（BOARD #43）。画像は窓の中で押したときにだけ取りに行く（取得 1 回 = 監査 1 行）
      if (action.key === 'view') {
        if (customerId != null) setIdDocViewerCustomerId(customerId);
        return;
      }
      // 読み取り結果の確認は弾窓で開く（大王 2026-09-27・草稿 L）。押したときだけ
      if (action.key === 'review') {
        setIdDocOcrSide(firstUnreviewedSide(idDoc.status) ?? 'FRONT');
        setIdDocOcrAt(Date.now());
        return;
      }
    },
    [tab?.customerId, tab?.plateNo, tab?.customerName, tabId, idDoc.status]
  );

  /** 機械が使えない日の逃げ道。撮ってある写真から選ぶ */
  async function handleIdDocFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // 同じファイルをもう一度選べるように空にする（value が同じだと change が来ない）
    e.target.value = '';
    const customerId = tab?.customerId ?? null;
    if (!file) return;
    setIdDocBusy(true);
    try {
      const dataUrl = await compressImage(file, 1600, 0.85);
      const payload = parseImageDataUrl(dataUrl);
      if (!payload) {
        toast.error(t('idDoc.upload.failed'));
        return;
      }
      if (customerId == null) {
        // 顧客未定なら預かりへ。**顧客が決まってから**紐付ける（読み取り結果も一緒に来る）
        await idDocumentIntakeApi.upload({
          plateNo: tab?.plateNo || undefined,
          side: 'FRONT',
          ...payload,
        });
        toast.success(t('idDoc.upload.sending'));
        return;
      }
      await idDocumentApi.putSide(customerId, 'FRONT', payload);
      idDoc.reload();
      // 読み取りはこの後に後端で走る。結果は弾窓で開く（操作員がいま登録を押した直後なので焦点を奪わない）
      setIdDocOcrSide('FRONT');
      setIdDocOcrAt(Date.now());
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('idDoc.upload.failed')));
    } finally {
      setIdDocBusy(false);
    }
  }

  /**
   * 顧客が決まった。預かった写しをどうするか。
   *
   * <p>🔴 <b>紐付けの判断はここ 1 か所</b>（計画 §5.3）。顧客が決まる 7 経路はどれも
   * 最後に `tab.customerId` を書くので、そこを見れば全部拾える。
   * しかも便は<b>起こしたタブ</b>に錨づいているので、伝票を 8 枚開いていても
   * 「どのタブの顧客に紐付くか」が描画順やタイミングで決まることは無い。</p>
   */
  const idDocAttach = useMemo(() => {
    for (const entry of idScanEntries) {
      if (attachRejected.includes(entry.jobId)) continue;
      const decision = resolveIntakeAttach({
        entry,
        tabCustomerId: tab?.customerId,
        justRegisteredCustomerId,
      });
      if (decision !== 'none') return { entry, decision };
    }
    return null;
  }, [idScanEntries, attachRejected, tab?.customerId, justRegisteredCustomerId]);

  const attachIntakeEntry = useCallback(
    async (entry: IdScanEntry) => {
      const customerId = tab?.customerId;
      if (customerId == null || entry.intakeId == null) return;
      try {
        await idDocumentApi.attachIntake(customerId, entry.intakeId);
        // 相手が決まったので、この便はもう「顧客未定」ではない。
        // 控えが増えたので小札の状態も引き直す（立てないと赤いまま固まる）
        useIdScanStore.getState().patch(entry.jobId, {
          customerId,
          intakeId: null,
          customerName: tab?.customerName || entry.customerName || null,
          statusStale: true,
        });
        idDoc.reload();
        toast.success(t('idDoc.banner.attached', { who: tab?.customerName || '' }));
      } catch (err) {
        // 🔴 もう一度聞かない。同じ相手へ投げ続けると、409（別のお客様へ紐付け済み）が
        //    毎描画ごとに飛ぶ。預かりには残るので、顧客管理から人が拾える
        setAttachRejected((prev) => [...prev, entry.jobId]);
        toast.error(getApiErrorMessage(err, t('idDoc.banner.attachFailed')));
      }
    },
    [tab?.customerId, tab?.customerName, idDoc, t]
  );

  /**
   * 🔴 <b>自動の紐付けは「その相手へ、その控えを」一度だけ</b>（2026-09-19）。
   * 効果の依存 {@code attachIntakeEntry} は {@code idDoc} に連なり、その戻りは
   * 描画のたびに変わり得る ＝ <b>描画のたびに紐付けの POST が飛ぶ</b>。
   * 判断は純関数（{@code shouldFireAutoAttach}）が持つ —— 何度走っても鍵が同じなら起きない。
   */
  const lastAutoAttachRef = useRef<string | null>(null);
  useEffect(() => {
    if (idDocAttach?.decision !== 'auto') return;
    const key = autoAttachKey({ jobId: idDocAttach.entry.jobId, customerId: tab?.customerId });
    if (!shouldFireAutoAttach(key, lastAutoAttachRef.current)) return;
    lastAutoAttachRef.current = key;
    void attachIntakeEntry(idDocAttach.entry);
  }, [idDocAttach, attachIntakeEntry, tab?.customerId]);

  /**
   * 読み取り結果を<b>証件セットへ</b>入れたときの後始末。
   *
   * <p>🔴 <b>伝票の顧客名は動かさない</b>（V96・2026-09-16）。以前はここで
   * 読み取った氏名を伝票の控え（{@code customerName}）へ写していた ——
   * その控えは {@code slips.customer_name} として保存され、
   * <b>仕入記録 CSV の「仕入先」欄として税理士へ出る</b>。
   * つまり後端で顧客マスタへの書き込みを止めても、<b>この 1 行だけで
   * 証件上の氏名が社外へ出続ける</b>（裁定 C-0 / G4b）。</p>
   *
   * <p>裁定 A-10 も「反映しても顧客名は一字も変わらない」と言っている。
   * 伝票の名前は<b>客が名乗った名前</b>（申告セット）であって、証件の名前ではない。</p>
   *
   * <p>やるのは小札の取り直しだけ。</p>
   */
  const handleIdDocApplied = useCallback(
    () => {
      idDoc.reload();
    },
    [idDoc]
  );
  const nameFocus = useSearchFieldFocus();
  const nameSearchFocused = nameFocus.focused;
  /** 車号欄・顧客名欄それぞれの「欄まるごと」（入力欄＋その中の釦）。下の keepFieldOpen が使う */
  const plateFieldRef = useRef<HTMLDivElement>(null);
  const nameFieldRef = useRef<HTMLDivElement>(null);
  const getNameFieldAnchor = useCallback(() => nameFieldRef.current, []);
  // 販売モードで顧客名がまだ空なら、フォーカスしただけで売り先一覧を候補として出す（F8-B1）。
  // 打てば通常の名前検索に切り替わる（showBuyerList が false になる）。
  const showBuyerList =
    isSaleSlipForPicker && !tab?.customerName && salesPartners.length > 0 && customerResults.length === 0;
  /**
   * 拼音から引いた名字候補。
   * ⚠️ **表示条件にも入れる**こと — 下の nameDropdownVisible は元々
   * 「既存顧客が見つかったとき」しか開かなかった。新規のお客さんは
   * 検索に出てこないので、それでは**この機能が一番必要な場面で開かない**。
   */
  const surnameHits = useSurnameSuggest(tab?.customerName ?? '');
  const plateDropdownVisible = plateNoFocused && activeField === 'plate' &&
    (customerResults.length > 0 || noMatch || customerSearchError);
  const nameDropdownVisible =
    nameSearchFocused &&
    (showBuyerList || (activeField === 'name' &&
      (customerResults.length > 0 || customerSearchError || (noMatch && !!tab?.plateNo))) || surnameHits.length > 0);
  /**
   * 候補が「保持」を掛けているか（行内編集・詳細・車牌で絞る の浮層など）。<b>欄ごとに分ける。</b>
   * 2 つの下拉は描画のたびに自分の保持を書き戻す（onEditingChange は毎回新しい関数）ので、1 つの ref を共有すると
   * 後に描かれる顧客名の下拉が毎回 false で上書きし、車号の候補の保持が SlipForm の再描画 1 回で消えていた（2026-10-14）。
   */
  const plateDropdownEditingRef = useRef(false);
  const nameDropdownEditingRef = useRef(false);
  /**
   * 欄から離れたときに候補を閉じずに残すか。
   *
   * <p>⚠️ <b>同じ欄の中にある釦（検索・クリア）へ焦点が移っただけなら閉じない。</b>
   * `onMouseDown` の `preventDefault()` は実ブラウザの本物のクリックでは
   * 焦点の移動を止めきれないことがあり（実測）、止まらないと入力欄が blur して
   * 250ms 後に候補が閉じる —— <b>釦が自分で自分の結果を消す</b>。
   * 画面には「押しても何も起きない」としか映らない。</p>
   */
  const keepFieldOpen = useCallback((container: HTMLElement | null, dropdownEditing: { current: boolean }) =>
    dropdownEditing.current || !!(container?.contains(document.activeElement)), []);
  const plateNoInputRef = useRef<HTMLInputElement>(null);
  const plateClassRef = useRef<HTMLInputElement>(null);
  const plateEditRef = useRef<HTMLDivElement>(null);
  const plateDropdownRef = useRef<CustomerSearchDropdownHandle>(null);
  const nameDropdownRef = useRef<CustomerSearchDropdownHandle>(null);
  const [editingPriceIdx, setEditingPriceIdx] = useState<number | null>(null);
  // 金額直接入力（単価の逆算）: 編集中はドラフトを持ち、確定(blur)時に単価へ変換する。
  // 金額は常に floor(正味×単価) の計算値であり続ける — 自由記入にすると伝票の印字と保存値が矛盾するため。
  // 焦点だけでは編集扱いにしない。編集中に再計算された金額を古い表示値で逆算しないため。
  const [amountDraft, setAmountDraft] = useState<{ idx: number; value: string; edited: boolean } | null>(null);
  // ダスト引 kg の入力中バッファ。金額欄と同じ仕組み — 打っている間は打った文字を出し、
  // 確定（フォーカスが外れる）時に率へ逆算する。これが無いと "10." の途中で小数点が消える
  const [dustKgDraft, setDustKgDraft] = useState<{ idx: number; value: string } | null>(null);
  // ダスト率の入力中の字面（Q-20261009-01）。入力中は保存値そのまま、離れたら表示用に小数 1 位へ（保存値は変えない）
  const [dustRateDraft, setDustRateDraft] = useState<{ idx: number; value: string } | null>(null);
  const [printLoading, setPrintLoading] = useState(false);
  const printInFlightRef = useRef(false);
  const autoPrintInvocationRef = useRef<{ identity: string; revision: string; requestKey: string } | null>(null);
  const autoPrintMountedRef = useRef(false);
  useEffect(() => {
    autoPrintMountedRef.current = true;
    return () => { autoPrintMountedRef.current = false; };
  }, []);
  /* 確認後の印刷の合図（大王 2026-10-13 方案 B・RULINGS 92 ④）。判断は utils/printCue.ts。
     保存後に受付が外れた伝票は details-receipt を読む —— そこには mode が無いので伝票の種別を当てる */
  const printCueSession = confirmedReceiptForPrint && !('mode' in confirmedReceiptForPrint && confirmedReceiptForPrint.mode)
    ? { ...confirmedReceiptForPrint, mode: tab?.slipType === 'SALE' ? 'SALE' as const : 'PURCHASE' as const }
    : confirmedReceiptForPrint;
  /* この版を既に一度刷りに行ったなら自動はもう出ない（予約は消さない）——「自動で印刷中（不用按）」と言わず押す案内にする
     （JW-102886・11-08: 押して刷れなかった後、13:01 まで「不用按」のまま止まっていた）。判断は utils/slipAutoPrint.ts */
  const cueGroupIds = groupSlipsOfTab(tab).map(g => g.id);
  const cueAttemptIdentity = tab?.savedSlipId
    ? printAttemptIdentity(cueGroupIds.length ? cueGroupIds : [tab.savedSlipId], currentDetailsRevision)
    : null;
  const [autoAttemptedFor, setAutoAttemptedFor] = useState<string | null>(null);
  const autoAttemptedForCue = cueAttemptIdentity != null && autoAttemptedFor === cueAttemptIdentity;
  // 自動印刷が OFF・裏のタブでは「自動」と言わないので問い合わせない（摘要の計算を増やさない）
  const cueAskAttempted = autoPrintOn && isActive && !printLoading ? cueAttemptIdentity : null;
  useEffect(() => {
    if (!cueAskAttempted) return;
    let alive = true;
    void autoPrintAlreadyAttempted(cueAskAttempted).then(done => { if (alive && done) setAutoAttemptedFor(cueAskAttempted); });
    return () => { alive = false; };
  }, [cueAskAttempted]);
  const printCueState = usePrintCue({
    tabId, slipType: tab?.slipType, session: printCueSession, currentRevision: currentDetailsRevision,
    printed: isReprintStatus(tab?.slipStatus), managementOnly: counterSession?.managementOnly ?? false,
    autoPrint: autoPrintOn && isActive && !autoAttemptedForCue,
  });
  /* 別の画面（取引履歴の詳細・別のブラウザタブ）で刷った・記帳した伝票を、このタブへ映す（JW-102886・11-08 本番:
     履歴で刷って記帳したのに、開単のタブは 13:01 まで「待打印・不用按」のまま止まって見えた）。
     輪詢はしない —— タブを前に出した時・画面へ戻った時に 1 回だけ読む。判断は utils/slipStatusRefresh.ts */
  const statusRefreshSlipId = isActive && !isReprintStatus(tab?.slipStatus) ? tab?.savedSlipId ?? null : null;
  useEffect(() => {
    if (!statusRefreshSlipId) return;
    let alive = true;
    const read = () => {
      if (document.visibilityState !== 'visible') return;
      void Promise.resolve().then(() => slipApi.getById(statusRefreshSlipId)).then(({ data }) => {
        const current = useSlipTabStore.getState().getTab(tabId);
        if (!alive || current?.savedSlipId !== statusRefreshSlipId) return;
        const next = adoptServerSlipStatus(current.slipStatus, data?.status, !!(current.isDirty || current.saving));
        if (next) setSlipStatus(tabId, next);
      }).catch(() => { /* 読めなければ今のまま（押せば従来どおり刷れる） */ });
    };
    read();
    document.addEventListener('visibilitychange', read);
    window.addEventListener('focus', read);
    return () => { alive = false; document.removeEventListener('visibilitychange', read); window.removeEventListener('focus', read); };
  }, [statusRefreshSlipId, tabId, setSlipStatus]);
  const printCueKind = printCueState.cue.kind;
  /* 先に刷った紙が今の明細ではない（撤回・送り直し）。判断は utils/counterStrip.ts（後端の版から読むので読み直しても消えない） */
  const printedPaperStale = counterPrintedPaperStale(
    counterSession && counterLiveSession?.id === counterSession.id ? counterLiveSession.details : null);
  const printCueAuto = printCueState.cue.kind === 'waiting' && printCueState.cue.auto;
  const printCueBeforeConfirm = printCueState.cue.kind === 'waiting' && !!printCueState.cue.beforeConfirm;
  const [printTransport, setPrintTransport] = useState<'agent' | 'browser' | null>(null);
  /**
   * ③ 代理へ送ったが紙が出たか分からない（結果不明・失敗・期限切れ）ときの確認（2026-10-13）。
   * 自動では刷り直さず、印刷結果の確認を「出たか確かめて」の文で開き、人が「もう一度印刷／ブラウザーで印刷」を選ぶ。
   * 伝票 id 付きで持つ —— 別の伝票の確認に古い文が残らない。
   */
  const [printUncertain, setPrintUncertain] = useState<{ slipId: number; detail: string | null } | null>(null);
  /**
   * 「印刷成功」の後、印刷済みの記録（mark-printed）だけ届かなかった控え（utils/printFailure の PrintMarkRetry・/evolve 段 1 A4）。
   * 在る間は同じ確認の窓を「記録を送り直す」で開き直す —— 紙は出さない・SUCCESS も印刷回数も二度足さない。
   * ref は押した瞬間の値を読むため（state は窓の文と釦の名前用）
   */
  const [printMarkRetry, setPrintMarkRetryState] = useState<PrintMarkRetry | null>(null);
  const printMarkRetryRef = useRef<PrintMarkRetry | null>(null);
  const setPrintMarkRetry = useCallback((next: PrintMarkRetry | null) => {
    printMarkRetryRef.current = next;
    setPrintMarkRetryState(next);
  }, []);
  // 新規顧客モード: 車牌詳細入力
  const [newCustomerMode, setNewCustomerMode] = useState(false);
  const newPlateValid = useSlipTabStore(state => !Object.values(state.plateEditorValidity[tabId] ?? {}).includes(false));
  /* 🔴 会社待ちの受付で、顧客欄に新しい会社名だけが入っている（2026-10-10 Q 報告・平野産業）。選ぶ相手が無いので
     「顧客登録」の欄を出す —— 押すと会社として作り、そのまま受付へ指定する（主档を作るのは操作員が押した時だけ） */
  const awaitingNewCompany = !!counterLiveSession && counterLiveSession.pcTabKey === tabId && counterAwaitsPcCompany(counterLiveSession)
    && !tab?.customerId && !!tab?.customerName?.trim();
  /* 🔴 大王 2026-10-10: 会社待ちの受付で顧客欄に会社名だけ → PC が自動で会社を決める（本体 autoAssignNewCompany は下）。
     フックは早期 return（!tab）より前に置く。受付ごとに 1 回・顧客名欄に焦点がある間は待つ */
  const autoCompanyDoneRef = useRef<string | null>(null);
  const [autoCompanyBlurTick, setAutoCompanyBlurTick] = useState(0);
  const autoAssignNewCompanyRef = useRef<((sessionId: string) => Promise<void>) | null>(null);
  useEffect(() => {
    const live = counterLiveSession;
    if (!awaitingNewCompany || !live || autoCompanyDoneRef.current === live.id) return;
    const input = customerNameRef.current;
    if (input && document.activeElement === input) {
      const onBlur = () => setAutoCompanyBlurTick(n => n + 1);
      input.addEventListener('blur', onBlur, { once: true });
      return () => input.removeEventListener('blur', onBlur);
    }
    const timer = window.setTimeout(() => {
      if (autoCompanyDoneRef.current === live.id) return;
      autoCompanyDoneRef.current = live.id;
      void autoAssignNewCompanyRef.current?.(live.id);
    }, 400);
    return () => window.clearTimeout(timer);
    // 決める材料（会社待ち・受付・会社名・焦点が離れた）だけで動かす。関数の同一性では再発火させない（受付ごとに 1 回）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [awaitingNewCompany, counterLiveSession?.id, tab?.customerName, autoCompanyBlurTick]);
  const [plateDetailOpen, setPlateDetailOpen] = useState(false);
  plateDetailOpenRef.current = plateDetailOpen;
  const [plateSaving, setPlateSaving] = useState(false);
  const plateSaveInFlight = useRef(false);
  const plateDetailButtonRef = useRef<HTMLButtonElement>(null);
  const plateQuickEntryRef = useRef<PlateQuickEntryHandle>(null);
  const [plateEditorBase, setPlateEditorBase] = useState<{
    customerId?: number; region: string; plateClass: string; kana: string;
  } | null>(null);
  // 車牌詳細: 明示的に保存ボタン/Enterで確定した時のみロック
  // タブ切り替え時にタブデータから復元
  const [plateConfirmed, setPlateConfirmed] = useState(() =>
    !!(tab?.customerId && (tab?.pendingPlateRegion || tab?.pendingPlateClass || tab?.pendingPlateKana))
  );
  const [justFilled, setJustFilled] = useState(false);
  const fillTimerRef = useRef<number | null>(null);
  // 閉じたら填充の計時も止める（閉じた後に発火させない・試験では環境の片付け後に window が無く落ちる）
  useEffect(() => () => { if (fillTimerRef.current) clearTimeout(fillTimerRef.current); }, []);
  // タブ切り替えに追従
  useEffect(() => {
    setPlateConfirmed(!!(tab?.customerId && (tab?.pendingPlateRegion || tab?.pendingPlateClass || tab?.pendingPlateKana)));
  }, [tabId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Switching orders closes the editor without writing customer master data.
  useEffect(() => {
    if (!isActive) setPlateDetailOpen(false);
  }, [isActive]);

  const reportPlateValidity = useCallback((valid: boolean) => {
    useSlipTabStore.getState().setPlateEditorValidity(tabId, 'plate-detail', valid);
  }, [tabId]);
  useEffect(() => {
    if (!tab?.plateNo) {
      setPlateDetailOpen(false);
      useSlipTabStore.getState().clearPlateEditorValidity(tabId, 'plate-detail');
    }
  }, [tabId, tab?.plateNo]);
  useEffect(() => () => {
    const state = useSlipTabStore.getState();
    state.clearPlateEditorValidity(tabId, 'plate-detail');
  }, [tabId]);

  const customerNameRef = useRef<HTMLInputElement>(null);
  /** ② 「私ではありません」の後の送り直し（受付が外れた後で 1 回だけ実行する） */
  const resendAfterNotMeRef = useRef<'PICK' | 'NONE' | null>(null);
  useEffect(() => {
    const mode = resendAfterNotMeRef.current;
    if (!mode || counterSession) return;
    // 出し直しは表に出ている伝票からしか出せない（startCounterSession が黙って返る）。裏に回っている間は意図を持ち越す
    if (mode === 'NONE' && useSlipTabStore.getState().activeTabId !== tabId) return;
    resendAfterNotMeRef.current = null;
    if (mode === 'NONE') void startCounterSession();
    else customerNameRef.current?.focus();
  }, [counterSession, startCounterSession, isActive, tabId]);
  /* 🔴 知らせの「取消して受付をやり直す」（大王 2026-11-18 卡答 C）: 消えたお客様を指す受付を取り消し、タブのお客様を外して
     新しいお客様として受付を出し直す（「私ではありません → 新しいお客様」と同じ道）。もう終わっている受付（404）なら
     取消は要らないのでそのまま出し直す。断られたら理由を言い、知らせは残す（出口を消さない） */
  restartAfterCustomerGoneRef.current = (sessionId: string) => {
    toast.dismiss(counterCustomerGoneToastId(sessionId));
    if (goneNoticeSessionRef.current === sessionId) goneNoticeSessionRef.current = null;
    if (counterSession?.id !== sessionId) return;
    // 知らせは伝票を切り替えても残るので、別の伝票を見ながら押されることがある。先にこの伝票を表へ戻す
    // （戻さないと取消だけが走り、出し直しは「表の伝票ではない」で止まる・Codex #1717）
    const tabs = useSlipTabStore.getState();
    if (tabs.activeTabId !== tabId) tabs.setActiveTab(tabId);
    void cancelCounterSession(sessionId, COUNTER_CUSTOMER_GONE_CANCEL_REASON).then(() => true, (error: unknown) => {
      if (counterCustomerGoneCancelSettled(error)) return true;
      toast.error(getApiErrorMessage(error));
      showCounterCustomerGone(sessionId);
      return false;
    }).then((cancelled) => {
      const now = activeCounterSessionIdRef.current; // 待つ間に別の受付へ移っていたら触らない（自分の受付が外れただけなら進む）
      if (!cancelled || (now != null && now !== sessionId)) return;
      resendAfterNotMeRef.current = 'NONE';
      counterLatestSessionRef.current = null; setCounterLiveSession(null); setCounterSession(null);
      clearCustomerNameRef.current?.();
    });
  };
  /* 快捷键（裁定 234）: 表に出ている伝票に知らせが出ている間だけ効く。既定のキーは持たない */
  useEffect(() => {
    const onShortcut = (e: Event) => {
      if ((e as CustomEvent).detail !== 'counterGoneRestart' || !isActive || !goneNoticeSessionRef.current) return;
      restartAfterCustomerGoneRef.current(goneNoticeSessionRef.current);
    };
    window.addEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
    return () => window.removeEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
  }, [isActive]);
  const customerNameWidth = useCustomerNameWidth(customerNameRef, tab?.customerName ?? '');
  const [ledgerConfirmSlip, setLedgerConfirmSlip] = useState<{
    id: number; no: number | null;
    /** 続き伝票の束（2 枚以上のときだけ）。1 回で全部を順に記入する */
    group?: GroupSlip[]; groupTotal?: number;
  } | null>(null);
  /** いま印刷確認を待っている束（紙の順）。1 枚だけの伝票なら 1 要素 */
  const printGroupRef = useRef<GroupSlip[]>([]);
  const agentPrintJobRef = useRef<{ key: string; job: SlipAgentPrintJob } | null>(null);
  const printConfirmOwnershipRef = useRef<(() => boolean) | null>(null);
  /* 🔴 印刷を出した瞬間に OCR（客の画面）へ「30 秒で閉じる」を始めさせる（大王 2026-11-10・裁定 253〔仮番〕）。
     「印刷成功」を押し忘れても、前の客の明細が次の客に見えたままにならない。
     刷り直しは数え直し（後端が上書き）。失敗しても印刷・確認は止めない（従来どおり「印刷成功」で閉じる）。
     ref にするのは handlePrint の依存を増やさないため（毎描画で最新の受付を見る）。 */
  const notePrintSentRef = useRef<() => void>(() => {});
  notePrintSentRef.current = () => {
    const ids = new Set([collectedCounterSessionRef.current?.id, counterSession?.id, savedDetailsReceipt?.id]
      .filter((id): id is string => typeof id === 'string' && id.length > 0));
    for (const id of ids) void markCounterPrintSent(id).catch(() => { /* 印刷の成否には関係しない */ });
  };
  /** 売鉄計上の確認（出納帳記入と対称・大王の裁定 2026-09-01）。計上＝売掛金の発生。 */
  const [saleRecordConfirmSlip, setSaleRecordConfirmSlip] = useState<{ id: number; no: number | null; group?: GroupSlip[] } | null>(null);

  const [printConfirmSlipId, setPrintConfirmSlipId] = useState<number | null>(null);
  /** 新しい配置で灰に退いた大秤の格を呼び戻したか（大王 11-19「取数结束后退场」）。立て方・解き方は utils/railCheckout.scaleWokenAfter */
  const [scaleWoken, setScaleWoken] = useState(false);
  /** 光標が総重量・皮重の格に在るか（在る間は退かない）。utils/railCheckout.weightFocusAfter */
  const [scaleWeightFocus, setScaleWeightFocus] = useState(false);
  /**
   * 「あとで」で閉じた出納帳記入／売鉄記録の確認（Q-20261008-10）。閉じても<b>消さない</b>: 標签の小標を押すと開き直せる。
   * 記入・計上が成立する／別の伝票になるまで残る。
   */
  const [deferredConfirm, setDeferredConfirm] = useState<
    { kind: 'ledger'; slip: NonNullable<typeof ledgerConfirmSlip> } | { kind: 'sale'; slip: NonNullable<typeof saleRecordConfirmSlip> } | null
  >(null);
  /** 後日払いの支払画面（開いている伝票の番号）。null = 閉じている */
  const [payLaterDialogNo, setPayLaterDialogNo] = useState<number | null>(null);
  // いま生きている通知チャネル。ロック側のボタンと実行オプションの両方が
  // これを見る（「新規では LINE が無いのに完了伝票にはある」を作らない）。
  // 取れなかったときは undefined のまま = 減らさない（純関数側の方針）。
  const [channelStatus, setChannelStatus] = useState<NotificationChannelStatusDto | undefined>(undefined);

  /** 前回売値（品目名→税抜単価）。販売伝票を開いた最初の一度だけ取得。
      取れなくても null のまま＝選品時は空欄で手動入力（買入単価には決して落ちない）。 */
  const [salePriceRefs, setSalePriceRefs] = useState<Map<string, number> | null>(null);
  const salePriceRefsLoad = useRef<Promise<Map<string, number> | null> | null>(null);
  const loadSalePriceRefs = useCallback(() => {
    salePriceRefsLoad.current ??= slipApi.salePriceReferences()
      .then((res) => {
        const refs = new Map(res.data.map((r) => [r.productName, r.unitPrice]));
        setSalePriceRefs(refs);
        return refs;
      })
      .catch(() => { /* 参照が無くても空欄で続行できる。失敗时は再入場で取り直す */ salePriceRefsLoad.current = null; return null; });
    return salePriceRefsLoad.current;
  }, []);
  useEffect(() => {
    if (tab?.slipType === 'SALE') void loadSalePriceRefs();
  }, [tab?.slipType, loadSalePriceRefs]);
  useEffect(() => {
    notificationSettingsApi.channelStatus()
      .then(res => setChannelStatus(res.data))
      .catch(() => {/* 読めなければ従来どおり全部出す */});
  }, []);

  // 現在確認中の印刷が初回(FIRST)か再印刷(REPRINT)か — print-result 報告用
  const [printConfirmType, setPrintConfirmType] = useState<'FIRST' | 'REPRINT'>('FIRST');
  /* 🔴 新しい会社を作る前に、同じ登録番号の既存客を探す（BOARD #98 ⑤・大王 2026-09-26「同じ登録番号の Cools が 11 条」）。
     探すだけ・決めるのは操作員（使う／それでも新しく登録／戻る）。自動で選び替えない・合併しない。
     探せなかった（通信失敗）ときは止めない —— 重複確認のために保存できなくしない。判断は `registrationDuplicate.ts` */
  const [registrationDuplicate, setRegistrationDuplicate] = useState<{ registration: string; candidates: Customer[]; purpose: 'save' | 'handoff' } | null>(null);
  /** 操作員が「それでも新しく登録」と決めた番号（伝票を消したら忘れる） */
  const registrationDecidedRef = useRef<string | null>(null);
  /** 裏のタブの自動印刷で言う「どの伝票か」（No. と客名・大王 11-08「No.xxxx ○○様 已打印」） */
  const backgroundPrintWho = useCallback((): string => {
    const current = useSlipTabStore.getState().getTab(tabId);
    const no = current?.savedSlipNo != null ? `No.${current.savedSlipNo}` : '';
    const name = current?.customerName?.trim();
    return name ? t('slip.print.background.who', { no, name }).trim() : no;
  }, [tabId, t]);
  /** 裏のタブの自動印刷が止まった: 一言＋標签を赤に。表で止まったときは各所の従来の一言だけ（ここは何もしない） */
  const noteBackgroundPrintFailed = useCallback((): void => {
    if (useSlipTabStore.getState().activeTabId === tabId) return;
    // 先に「答えが要る」と言ってあれば上書きしない（窓が開いたまま止まったのを「刷れなかった」と言い直さない）
    if (usePrintCueStore.getState().background[tabId] === 'attention') return;
    toast.error(t('slip.print.background.failed', { who: backgroundPrintWho() }), { duration: 20000 });
    usePrintCueStore.getState().setBackgroundPrint(tabId, 'failed');
  }, [tabId, t, backgroundPrintWho]);
  /** 裏のタブで人の答えが要る（同名・登録番号の確認の窓／紙が出たか分からない）: 失敗とは言わず「要確認」 */
  const noteBackgroundAttention = useCallback((kind: 'needsAnswer' | 'unknown'): void => {
    if (useSlipTabStore.getState().activeTabId === tabId) return;
    toast.warning(t(`slip.print.background.${kind}`, { who: backgroundPrintWho() }), { duration: 20000 });
    usePrintCueStore.getState().setBackgroundPrint(tabId, 'attention');
  }, [tabId, t, backgroundPrintWho]);
  // 表へ戻ったら裏の結果の札は外す（打勾・赤は「戻って見る」までの目印。戻れば印刷待ち／確認の窓がいつもどおり出る）
  useEffect(() => {
    if (isActive) usePrintCueStore.getState().setBackgroundPrint(tabId, null);
  }, [isActive, tabId]);
  useEffect(() => () => usePrintCueStore.getState().setBackgroundPrint(tabId, null), [tabId]);

  const registrationClear = useCallback(async (payload: { invoiceRegistration?: string }, purpose: 'save' | 'handoff' = 'save'): Promise<boolean> => {
    const registration = registrationDuplicateCheck(payload, registrationDecidedRef.current);
    if (!registration) return true;
    try {
      const { data } = await customerApi.findByInvoiceRegistration(registration);
      if (!data || data.length === 0) return true;
      setRegistrationDuplicate({ registration, candidates: data, purpose });
      noteBackgroundAttention('needsAnswer'); // 裏のタブ（自動印刷）なら見えない窓で止まらず標签で知らせる
      return false;
    } catch {
      return true;
    }
  }, [noteBackgroundAttention]);
  useEffect(() => {
    registrationDecidedRef.current = null;
    setRegistrationDuplicate(null);
  }, [tab?.counterResetAt]);

  /* 🔴 新しい客を作る前に、同名の売り先・法人を探す（裁定 227〔仮番〕・D 草稿 MQAsajdHNMLUEojvup61BF）。
     保存の呼び出し元は答えが出るまで待つので、選んだ後は印刷なども押し直さず続きを走る。
     探せなかったら止めない（宁可记错也不挡营业）。1 回の保存で聞くのは 1 つだけ（登録番号の窓が先）。 */
  type SameNameAnswer = 'new' | 'picked' | 'back';
  const [sameNameAsk, setSameNameAsk] = useState<{ name: string; plateNo: string; candidates: Customer[]; key: string; purpose: 'save' | 'handoff' } | null>(null);
  const sameNameResolveRef = useRef<((answer: SameNameAnswer) => void) | null>(null);
  const sameNameBusyRef = useRef(false);
  /** 「新しいお客様」と答えた名前の鍵（名前を変える・受付を消す・客が決まると聞き直す） */
  const sameNameDecidedRef = useRef<string | null>(null);
  const answerSameName = useCallback((answer: SameNameAnswer) => {
    const resolve = sameNameResolveRef.current;
    sameNameResolveRef.current = null;
    setSameNameAsk(null);
    resolve?.(answer);
  }, []);
  useEffect(() => {
    sameNameDecidedRef.current = null;
    answerSameName('back');
  }, [tab?.counterResetAt, answerSameName]);
  // 答えは 1 人作るためのもの。客が決まったら使い終わり（外して同じ名前を打ち直したら 2 人目になるので聞き直す）
  const sameNameTabCustomerId = tab?.customerId;
  useEffect(() => { if (sameNameTabCustomerId) sameNameDecidedRef.current = null; }, [sameNameTabCustomerId]);
  useEffect(() => () => { sameNameResolveRef.current?.('back'); sameNameResolveRef.current = null; }, []);
  const sameNameClear = useCallback(async (current: SlipTabState, purpose: 'save' | 'handoff' = 'save'): Promise<SameNameAnswer> => {
    const counterActive = !!(activeCounterSessionIdRef.current ?? collectedCounterSessionIdRef.current)
      || (() => { const s = counterLatestSessionRef.current; return !!s && s.pcTabKey === tabId && counterAwaitsPcCompany(s); })();
    const key = sameNameLookupKey(current, { counterActive, decidedKey: sameNameDecidedRef.current, requirePlate: purpose === 'save' });
    if (!key) return 'new';
    if (sameNameBusyRef.current) return 'back'; // 連打・Ctrl+S: 先の確認に任せる
    sameNameBusyRef.current = true;
    try {
      const payload = newCustomerPayload(current);
      if (!(await registrationClear(payload, purpose))) return 'back'; // 登録番号の窓が開いた
      if (payload.invoiceRegistration?.trim() && payload.invoiceRegistration.trim() === registrationDecidedRef.current) return 'new';
      let candidates: Customer[];
      try {
        candidates = (await customerApi.findSameName(current.customerName ?? '')).data ?? [];
      } catch {
        toast.warning(t(purpose === 'handoff' ? 'slip.sameName.lookupFailedHandoff' : 'slip.sameName.lookupFailed'));
        return 'new';
      }
      if (candidates.length === 0) return 'new';
      getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'slip.sameName.title');
      // 裏のタブ（自動印刷）: 窓は見えないので標签で知らせる。答えは表へ戻ってから（自動では選ばない・裁定 227）
      noteBackgroundAttention('needsAnswer');
      return await new Promise<SameNameAnswer>((resolve) => {
        sameNameResolveRef.current = resolve;
        setSameNameAsk({ name: current.customerName ?? '', plateNo: current.plateNo || '—', candidates, key, purpose });
      });
    } finally {
      sameNameBusyRef.current = false;
    }
  }, [registrationClear, tabId, t, noteBackgroundAttention]);
  sameNameClearRef.current = sameNameClear;
  const startCounterSessionRef = useRef(startCounterSession);
  startCounterSessionRef.current = startCounterSession;

  const [confirmDialog, setConfirmDialog] = useState<{
    title: string; message: string; onConfirm: () => void;
    confirmText?: string; cancelText?: string;
    dontAskAgainLabel?: string; onDontAskAgain?: () => void;
  } | null>(null);
  const identityConfirmRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (confirmDialog?.cancelText) identityConfirmRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, [confirmDialog]);

  // 取引区分（仕入/販売）の誤選択を止める大字大確認。判定・文案は utils/slipTypeGuard.ts
  const [slipTypeConfirm, setSlipTypeConfirm] = useState<{
    copy: SlipTypeConfirmCopy; onConfirm: () => void; mode: 'switch' | 'save';
  } | null>(null);
  /** 取引区分の確認を押してから、保存を経て実行が走り出すまで。続けて刷る組がこの隙に止まらないように（Codex #1321） */
  const [saveConfirmResuming, setSaveConfirmResuming] = useState(false);

  const tableRef = useRef<HTMLTableElement>(null);
  /* 明細で選んだ行（行番号を押して選ぶ・Q-20261007-10 ①）。合計の表示だけに使い、保存データには入れない */
  const [rowSelectionRaw, setRowSelection] = useState<RowSelection>(EMPTY_SELECTION);
  const rowSelectionDragging = useRef(false);
  const rowSelection = useMemo(() => clampSelection(rowSelectionRaw, tab?.items.length ?? 0), [rowSelectionRaw, tab?.items.length]);
  const selectedRowSet = useMemo(() => new Set(rowSelection.rows), [rowSelection]);
  const rowSelectionSummary = useMemo(
    () => (tab && rowSelection.rows.length >= 2 ? summarizeRowSelection(tab.items, rowSelection.rows, products) : null),
    [tab, rowSelection, products],
  );
  const onRowNumberMouseDown = useCallback((idx: number, e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault(); // 文字選択と、入力欄からの焦点移動を起こさない
    const gesture = e.shiftKey ? 'range' : (e.ctrlKey || e.metaKey) ? 'toggle' : 'single';
    rowSelectionDragging.current = gesture !== 'toggle';
    setRowSelection(s => selectRow(s, idx, gesture));
  }, []);
  const onRowNumberMouseEnter = useCallback((idx: number, e: React.MouseEvent) => {
    if (rowSelectionDragging.current && e.buttons === 1) setRowSelection(s => selectRow(s, idx, 'range'));
  }, []);
  useEffect(() => {
    const stop = () => { rowSelectionDragging.current = false; };
    window.addEventListener('mouseup', stop);
    return () => window.removeEventListener('mouseup', stop);
  }, []);
  const hasRowSelection = rowSelection.rows.length > 0;
  /* 列内セル選択（Q-26）。行選択と同時には持たない（片方が始まれば片方を解除） */
  const cellSel = useSlipCellSelection(tableRef, tab?.items ?? NO_ITEMS, products, () => setRowSelection(EMPTY_SELECTION), isActive);
  const clearCellSelection = cellSel.clear;
  useEffect(() => { if (hasRowSelection) clearCellSelection(); }, [hasRowSelection, clearCellSelection]);
  // 保存・再保存（続単の拆分もここを通る）のあとは、指していたセルが別の伝票の物になりうるので解く
  useEffect(() => { clearCellSelection(); }, [tab?.savedSlipId, tab?.savedSlipVersion, clearCellSelection]);
  useEffect(() => {
    if (!hasRowSelection) return;
    const clear = () => setRowSelection(EMPTY_SELECTION);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') clear(); };
    // 表の外を押したら解除（表の中は入力のために押すので残す）
    const onDown = (e: MouseEvent) => { if (!tableRef.current?.contains(e.target as Node)) clear(); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('mousedown', onDown); };
  }, [hasRowSelection]);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  // 金額の左の影（巻き残しがある間だけ・utils/slipPinnedColumns.ts）。属性だけ書く —— 巻くたびに描き直さない
  usePinShadow(tableScrollRef, !!tab);
  /*
   * いま効いている明細の字号。列幅の見積もりに要る。
   *
   * ⚠️ 字号は CSS の容器クエリでしか決まらないので、<b>容器の幅を見て同じ判定をする</b>。
   * 定数 16 で見積もると 18/20px の画面で金額が切れ、定数 20 で見積もると
   * 16px しか出ない画面（1366 の業務機）で横スクロールが数十 px 増える —
   * どちらの決め打ちも実測で害が出た（2026-09-16）。
   * 段の値は `FONT_STEPS` と CSS の両方に在るが、一致はテストが縛っている。
   */
  const [entryFontPx, setEntryFontPx] = useState(16);
  useLayoutEffect(() => {
    const el = tableScrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const apply = (w: number) => setEntryFontPx(prev => {
      // 隠れているタブは clientWidth が 0 になる。0 を「狭い画面」と読むと
      // タブに戻った瞬間の 1 フレームだけ 16px ぶんの列幅で描いてしまい、列境界が跳ねる。
      // 幅が測れないときは前の値を保つ。
      if (w <= 0) return prev;
      const next = entryFontPxForContainer(w);
      return next === prev ? prev : next;
    });
    apply(el.clientWidth);
    const ro = new ResizeObserver(entries => { for (const e of entries) apply(e.contentRect.width); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  /*
   * 新しい配置の明細の行の高さ（大王 11-21「合计下面一大块白」→ D 稿 v2「甲」）。表の器の高さを測り、7 行＋合計で割る
   * （ゴミの席 74px は余裕があれば先に取る・62〜84px・端数は合計行）。判断は `entryRailRowFit`、ここは測って変数を書くだけ。
   * 🔴 測るのは器の高さだけ —— 行の数・ゴミの有無・買取／販売では変えない（裁定 111）。隠れたタブ（高さ 0）は前の値を保つ。
   */
  const [railRowFit, setRailRowFit] = useState<EntryRailRowFit>(ENTRY_RAIL_ROW_FIT_DEFAULT);
  useLayoutEffect(() => {
    const el = tableScrollRef.current;
    if (!wideRail || !el || typeof ResizeObserver === 'undefined') {
      setRailRowFit(ENTRY_RAIL_ROW_FIT_DEFAULT);
      return;
    }
    const measure = () => {
      const h = el.clientHeight;
      if (h <= 0) return;
      const thead = el.querySelector(':scope > table > thead')?.getBoundingClientRect().height ?? 0;
      const next = entryRailRowFit(h, thead);
      setRailRowFit(prev => (sameEntryRailRowFit(prev, next) ? prev : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [wideRail, !!tab]);
  /*
   * 右栏の高さの段（大王 2026-11-25「允许上下滚动的只有明细部分啊」）。柱の器の高さを測って段を書くだけ・判断は `entryRailTier`。
   * 柱は split と同じ高さに伸びる（min-height: 0）ので、中身を縮めても器の高さは変わらない＝測り直しの往復にならない。
   */
  const railRef = useRef<HTMLElement | null>(null);
  const [railTier, setRailTier] = useState<EntryRailTier>('tall');
  useLayoutEffect(() => {
    const el = railRef.current;
    if (!wideRail || !el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const next = entryRailTier(el.clientHeight);
      if (next) setRailTier(next);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [wideRail, !!tab]);
  const priceFocusFromTabRef = useRef(false);

  // =========== 品名オートコンプリート ===========
  const [acRow, setAcRow] = useState<number | null>(null);
  const [acHighlight, setAcHighlight] = useState(0);
  const favoriteIds = useFavoriteStore(s => s.favoriteIds);
  const favoriteUseCount = useFavoriteStore(s => s.useCount);
  const loadFavorites = useFavoriteStore(s => s.load);
  const toggleFavorite = useFavoriteStore(s => s.toggle);
  // Refs for accessing latest values in stable callbacks
  const acRowRef = useRef<number | null>(null);
  const acHighlightRef = useRef(0);
  const acSuggestionsRef = useRef<Product[]>([]);
  acRowRef.current = acRow;
  acHighlightRef.current = acHighlight;

  // =========== モバイル: 詳細欄の開閉（伝票単位） ===========
  /**
   * モバイルの詳細欄（皮重・ダスト・重量引）の開閉。**伝票単位で 1 つ**。
   *
   * 行ごとに持つと、詳細を使う伝票で 1 行ずつ開く羽目になる。本番実測（直近1年 43,000 行）:
   * 83.1% の行は 3 項目を使わない一方、**使う伝票では 55.6% が全行で使い、平均 73.2% の行が使う**。
   * ＝「たまに 1 行だけ」ではなく「この伝票は使う／使わない」が実態なので、開閉も伝票単位にする。
   */
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [mobileEditingRow, setMobileEditingRow] = useState(0);
  const formRootRef = useRef<HTMLDivElement>(null);

  // 伝票を切り替えたら、その伝票が詳細を使っているかで初期状態を決め直す
  // （前の伝票で開いたまま持ち越すと、詳細を使わない伝票が無駄に高くなる）
  useEffect(() => {
    setMobileDetailOpen(shouldExpandDetailForSlip(tab?.items ?? []));
  }, [tabId]); // eslint-disable-line react-hooks/exhaustive-deps

  // =========== 編集ガード（この位置は動かさない）===========
  //
  // ⚠️ **`handleCellKeyDown` より上に置くこと。** 下に置くと板挟みになる —
  // 依存配列へ書けば TDZ（tsc TS2448）、書かなければ `guardEdit` が凍る。
  //
  // 📌 **凍っても今は実害が出ない。それが理由でこの順序を崩さないこと。**
  //    `isLocked` の入力は `tab` だけ（`getVisualState(tab)` → `isLockedVisualState`）。
  //    `handleCellKeyDown` の依存には元から `tab` が入っているので、ロック状態が
  //    変わる瞬間には必ず callback も作り直され、結果として新しい `guardEdit` を掴む。
  //    2026-08-14 に実測で確認した（伝票を開いたまま PRINTED へ変え、`disabled` を
  //    越えて F2 を撃つ実験。修正の前後どちらでも商品選択は開かなかった）。
  //
  //    ＝ 安全は **「isLocked が tab 以外に依存しない」という暗黙の一致**に
  //    寄りかかっている。`isLocked` に権限や別ストアの値が1つ足された瞬間、
  //    凍った `guardEdit` が黙って牙を剥く。宣言順を直して依存を明示に書けば、
  //    その日が来ても壊れない。**バグ修正ではなく、前提の作り直し。**
  // 「もう編集できない」の判定は utils/slipTabState の 1 箇所に集約する。
  // かつてここは PRINTED / LEDGER_CONFIRMED を直書きしており **VOID が抜けていた** —
  // 作廃伝票を開くと編集も保存もできてしまう状態だった（導線は塞がれていたが防護はゼロ）。
  const visualState = tab ? getVisualState(tab) : 'empty';
  const isLocked = isLockedVisualState(visualState);
  /* 大秤の格: 取数が終わったら薄い灰の「この伝票の計量」へ退く（大王 2026-11-19 問答卡 4 問とも推荐・草稿 GnW6bruyEpkyr8JxHP5dHE）。
     新しい配置は右栏の 296px の格、元の配置は品目明細の下の秤台条（裁定 296・同日 問答卡「要，旧版也照改」・草稿 Bb5jWyMxwVu3TzvniZCHvC）。
     両方の配置が同じ時に退き、同じ時に戻る —— 判断は utils/railCheckout の 3 つの純関数だけ（ここは材料を集めて渡す） */
  const scaleIpadSession = counterSession && counterLiveSession?.id === counterSession.id ? counterLiveSession : null;
  const scaleEdges: ScaleRestEdges = {
    detailsOnIpad: !!scaleIpadSession && scaleIpadSession.status !== 'CANCELLED' && scaleIpadSession.status !== 'EXPIRED'
      && sentDetailsRevision(scaleIpadSession, null) === currentDetailsRevision,
    printConfirmOpen: printConfirmSlipId != null,
    savedClean: !!tab?.savedSlipId && !tab?.isDirty,
    ipadLinked: !!scaleIpadSession,
  };
  const scaleEdgesRef = useRef(scaleEdges);
  const scaleWokenRef = useRef(scaleWoken);
  scaleWokenRef.current = scaleWoken;
  useEffect(() => {
    const prev = scaleEdgesRef.current;
    scaleEdgesRef.current = scaleEdges;
    const was = scaleWokenRef.current;
    const next = scaleWokenAfter(prev, scaleEdges, was);
    if (next === was) return;
    setScaleWoken(next);
    if (next) traceUsage('SCALE_WAKE', { via: 'ipad', layout: wideRail ? 'rail' : 'classic' }, pcTraceKeyRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 端は 4 つの値だけで決まる（物の同一性で回さない）
  }, [scaleEdges.detailsOnIpad, scaleEdges.printConfirmOpen, scaleEdges.savedClean, scaleEdges.ipadLinked]);
  /* ② 小秤の単は大秤の格を退かせる（大王 2026-12-05 D 稿 7BtAJkyZ「全按草稿做」）。重量の格を押しても起きない。
     呼び戻した後に小さい行をもう 1 行打ったら、呼び戻しを解いてまた退く（描く前に解く＝一瞬も起きた顔を出さない） */
  const scaleSmallKey = truckSmallSlipKey(tab?.items, tab?.slipType === 'SALE');
  const scaleSmallKeyRef = useRef(scaleSmallKey);
  useLayoutEffect(() => {
    const was = scaleSmallKeyRef.current;
    scaleSmallKeyRef.current = scaleSmallKey;
    if (truckSmallKeyResets(was, scaleSmallKey)) setScaleWoken(false);
  }, [scaleSmallKey]);
  const scalePhaseInput: ScaleCardPhaseInput = { visualState, ...scaleEdges, weightFocus: scaleWeightFocus, woken: scaleWoken, smallQuiet: scaleSmallKey != null };
  const scalePhase = scaleCardPhase(scalePhaseInput);
  const scalePhaseRef = useRef(scalePhase);
  scalePhaseRef.current = scalePhase;
  // 退いた訳が小秤の単だけか（呼び戻しの記録に reason: 'small' を添える＝安静が邪魔になっていないかを後で数える）
  const scaleRestBySmallRef = useRef(false);
  scaleRestBySmallRef.current = scalePhase === 'rest' && scaleCardPhase({ ...scalePhaseInput, smallQuiet: false }) === 'live';
  // 光標が総重量・皮重の格に入った → 退かない（「重量の格を押す」で戻る）。大秤の格の中（もう一度量る）では今のまま
  useEffect(() => {
    if (!isActive) return undefined;
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      const cell = scaleFocusOf(el, tableRef.current);
      const landed = cell && scaleFieldOfCol(cell.col) ? 'weight' : el?.closest('.entry-form__rail-scale') ? 'scaleCard' : 'other';
      setScaleWeightFocus((was) => weightFocusAfter(was, landed));
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, [isActive]);
  // 本人が録ったキー（☰ の「灰に退いた大秤の格をもう一度出す」・既定なし＝裁定 234）
  useEffect(() => {
    if (!isActive) return undefined;
    const onShortcut = (e: Event) => {
      if ((e as CustomEvent).detail === 'scaleWake' && scalePhaseRef.current === 'rest') {
        setScaleWoken(true);
        traceUsage('SCALE_WAKE', { via: 'key', layout: wideRailRef.current ? 'rail' : 'classic', ...(scaleRestBySmallRef.current ? { reason: 'small' } : {}) }, pcTraceKeyRef.current);
      }
    };
    window.addEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
    return () => window.removeEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
  }, [isActive]);
  const wideRailRef = useRef(wideRail);
  wideRailRef.current = wideRail;
  const wakeScale = useCallback((via: string) => {
    setScaleWoken(true);
    traceUsage('SCALE_WAKE', { via, layout: wideRailRef.current ? 'rail' : 'classic', ...(scaleRestBySmallRef.current ? { reason: 'small' } : {}) }, pcTraceKeyRef.current);
  }, []);
  const accountSwapView = accountSwapFace({ memo: tab?.accountSwapMemo, tabCustomerId: tab?.customerId, locked: isLocked,
    saved: tab?.savedSlipId != null, liveVersion: accountSwapOf(counterLiveSession)?.version ?? null, marks: accountSwapMarks });
  // 外場へ戻してある間は明細を直さない（外場が量り直して送り直す・出口は帯の「戻すを取り消す」・D 草稿 v1）
  const fieldReturned = isFieldReturned(tab);
  const itemsLocked = isLocked || fieldReturned;
  // 新しい配置（右の柱）は明細を常に 7 行（大王 11-18 第 2 稿・裁定 287〔仮番〕）。「初期行数」（裁定 240）は旧い配置だけに効く
  const ensureTabItemRows = useSlipTabStore(s => s.ensureTabItemRows);
  const tabItemCount = tab?.items.length ?? 0;
  useEffect(() => {
    if (wideRail && !itemsLocked && tabItemCount < ENTRY_RAIL_ITEM_ROWS) ensureTabItemRows(tabId, ENTRY_RAIL_ITEM_ROWS);
  }, [wideRail, itemsLocked, tabItemCount, tabId, ensureTabItemRows]);
  const splitBlock = tab ? splitBlockReason(tab) : null;
  // 分け台（D 草稿 Tjm2goYCC2oBR9JSr2QB2d v1）を開いているか。確定まで表は変えない（窓の中の下書き）
  const [splitBoardOpen, setSplitBoardOpen] = useState(false);
  const splitParts = tab?.split ? splitLayout(tab.split, tab.slipType !== 'SALE').sizes.length : 0;
  // 外場で消された来場（印刷できない・入力は残す・D 草稿 v5 ③）
  const fieldDeleted = isFieldDeleted(tab);
  // 戻してあるのに取り消しが届かない（取り消しの失敗 1 回・または 15 秒つながらない）—— 赤い「署名なしで強制印刷」を出す
  const fieldStuck = useFieldReturnStuck(tab);
  // 車号を手で直した一行（この伝票だけ・客は同じ）
  const manualPlate = isLocked || !tab ? null : manualPlateNotice(tab);
  // 外場の端末で新しく入れた車牌の橙標（知らせるだけ・判断は utils/fieldNewPlate.ts）
  const fieldNewPlate = fieldNewPlateShown(tab, !!manualPlate);
  // 手機は車牌詳細の見出し行が隠れるので予約枠が無い。出た瞬間に一度だけ toast で知らせる（裁定 111: 一回きりは toast）
  const manualPlateShown = !!manualPlate;
  const manualPlateToastRef = useRef(manualPlate);
  manualPlateToastRef.current = manualPlate;
  useEffect(() => {
    if (!manualPlateShown || !isMobile || !isActive || !manualPlateToastRef.current) return;
    toast.info(t('slip.plate.manualThisSlipOnly', manualPlateToastRef.current), { id: 'manual-plate-notice' });
  }, [manualPlateShown, isMobile, isActive, t]);
  // 車牌詳細（地名・分類番号・かな）のどれかが入っているか。欄の表示と右端の ✕ が同じ根拠を見る
  const plateDetailFilled = Boolean(tab?.pendingPlateRegion || tab?.pendingPlateClass || tab?.pendingPlateKana);
  // 「⏸ この車に 1 回目があります」（V179・D 草稿 v1）。打ち終えて 0.5 秒（または Enter）で出す —— 打っている途中の
  // 「12」が別の車「12」の待ちに当たって「1234」を打つ邪魔をしないため。まだ何も入れていないタブだけ（打ち始めた伝票は差し替えない）
  const pendingRows = usePendingWeighStore(s => s.rows);
  const [pendingNoticeOffPlate, setPendingNoticeOffPlate] = useState<string | null>(null);
  const [pendingNoticeNowPlate, setPendingNoticeNowPlate] = useState<string | null>(null);
  const [settledPlate, setSettledPlate] = useState(tab?.plateNo ?? '');
  const [pendingNoticeBusy, setPendingNoticeBusy] = useState(false);
  useEffect(() => {
    const plate = tab?.plateNo ?? '';
    const id = setTimeout(() => setSettledPlate(plate), 500);
    return () => clearTimeout(id);
  }, [tab?.plateNo]);
  const pendingCandidates = tab && isActive && !isLocked && canOfferPendingNotice(tab) && pendingNoticeOffPlate !== tab.plateNo
    ? pendingMatchesForPlate(pendingRows, tab.plateNo, tab.serverDraftId) : [];
  const pendingNoticeShown = pendingCandidates.length > 0
    && (settledPlate === tab?.plateNo || pendingNoticeNowPlate === tab?.plateNo);
  const continuePending = async (row: SlipDraft) => {
    if (pendingNoticeBusy) return;
    setPendingNoticeBusy(true);
    const res = await takePendingDraft(row, tabId);
    setPendingNoticeBusy(false);
    if (!res.ok) { toast.error(res.error); return; }
    // 続きの行（最初の空いた品名）へ焦点を置く。開いたタブの描画を待つ
    setTimeout(() => {
      const id = useSlipTabStore.getState().activeTabId;
      const inputs = document.querySelectorAll<HTMLInputElement>(`[data-order-id="${id}"] input[data-entry-field="productName"]`);
      Array.from(inputs).find(el => !el.value)?.focus();
    }, 120);
  };
  const separatePending = () => {
    if (!tab) return;
    setPendingNoticeOffPlate(tab.plateNo);
    plateFocus.open();
    if (tab.plateNo) searchCustomer(tab.plateNo, { force: true });
  };
  const handlePlateNoChangeRef = useRef<(raw: string) => void>(() => {});
  // 来場カメラの車の預填（大王 2026-11-10 問答卡「全照这版做」・D 稿 3eCP7mVRJgwqBZ45uibVr8・方針は裁定 254・画面は 256〔仮番〕）。
  // 🔴 預填は書かない（裁定 238 と同じ）: Enter／「入れる」を押すまで伝票には何も入らない。判断は utils/yardArrival.ts
  const yard = useYardPrefill(tabId, {
    plateNo: tab?.plateNo ?? '',
    hasPlateDetail: plateDetailFilled,
    hasCustomer: Boolean(tab?.customerId || tab?.customerName?.trim()),
    locked: !tab || isLocked || Boolean(tab.saving) || fieldReturned,
  }, isActive && !isMobile);
  const yardArrival = yard.arrival;
  const yardCamera = useYardCameraMark(tabId, {
    plateNo: tab?.plateNo ?? '', region: tab?.pendingPlateRegion, classNo: tab?.pendingPlateClass, kana: tab?.pendingPlateKana,
  });
  const adoptYard = useCallback((arrival: YardArrival | null = yardArrival, opts: { focus?: boolean } = {}): boolean => {
    const live = useSlipTabStore.getState().getTab(tabId);
    if (!arrival || !live || live.plateNo) return false;
    const w = plateWriteOf(arrival);
    if (!w.plateNo) return false;
    // 打ったのと同じ道を通す（候補の検索・手で直した印の扱いも同じ）
    handlePlateNoChangeRef.current(w.plateNo);
    if (w.region) {
      const now = useSlipTabStore.getState().getTab(tabId);
      updateFields(tabId, {
        pendingPlateRegion: w.region, pendingPlateClass: w.classNo, pendingPlateKana: w.kana,
        visitPlateDetailEdits: markVisitPlateEdit(now?.visitPlateDetailEdits, ['region', 'class', 'kana'], now?.customerId),
      });
    }
    useYardPrefillStore.getState().setMark(tabId, cameraMarkOf(arrival));
    // F8／F9 から書くときは焦点を重量の格に残す（次の格へ打ち続けられるように）
    if (opts.focus !== false) {
      plateFocus.open();
      plateNoInputRef.current?.focus();
    }
    return true;
  }, [yardArrival, tabId, updateFields, plateFocus]);
  // 大秤の重さを取った瞬間、大秤の上の車を車号へ（大王 2026-11-24 問答卡「读得稳就直接填」・D 稿 KiDWLsH5）。判断は utils/yardScale.ts
  useYardScalePress(tabId, {
    active: isActive && !isMobile,
    locked: !tab || isLocked || Boolean(tab.saving) || fieldReturned,
    write: (arrival) => adoptYard(arrival, { focus: false }),
  });
  const yardScale = useYardScaleState(tabId);
  const yardCamIntact = cameraWriteIntact(yardScale?.cam?.written, {
    plateNo: tab?.plateNo ?? '', region: tab?.pendingPlateRegion, classNo: tab?.pendingPlateClass, kana: tab?.pendingPlateKana,
  });
  const yardCardsShown = yard.cards.length > 1;
  const yardTag = yardTagState({
    reading: Boolean(yardScale?.reading), cameraIntact: yardCamIntact, matchKey: yardScale?.match,
    plateNo: tab?.plateNo ?? '', prefillShown: Boolean(yardArrival) || yardCardsShown,
  });
  const yardFloat = yardFloatOf({
    hint: yardScale?.hint, plateNo: tab?.plateNo ?? '', chip: Boolean(yardScale?.chip), cameraIntact: yardCamIntact,
    card: (Boolean(yardArrival) || yardCardsShown) && !plateDropdownVisible && !pendingNoticeShown,
  });
  const undoYardScale = useCallback(() => {
    undoScaleWrite(tabId, () => {
      updateFields(tabId, { plateNo: '', pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '', visitPlateDetailEdits: undefined });
      clearCustomerResults();
    });
  }, [tabId, updateFields, clearCustomerResults]);
  const skipYard = useCallback(() => { useYardPrefillStore.getState().skip(tabId); }, [tabId]);
  // 保存した車は並びから外れる。次の車を待たずに聞き直す（保存では待ちが起きない）
  const savedSlipIdForYard = tab?.savedSlipId ?? null;
  useEffect(() => { if (savedSlipIdForYard != null) void refreshYardArrivals(); }, [savedSlipIdForYard]);
  // 快捷键（裁定 234・既定キーなし）: 入れる／次の車／この車は不要。表に出ている伝票だけ（全タブの SlipForm が載っている）
  const yardShortcutRef = useRef({ active: false, arrival: yardArrival, adopt: adoptYard, cards: yard.cards });
  useLayoutEffect(() => { yardShortcutRef.current = { active: isActive && !isMobile, arrival: yardArrival, adopt: adoptYard, cards: yard.cards }; });
  useEffect(() => {
    const onShortcut = (e: Event) => {
      const cur = yardShortcutRef.current;
      const detail = (e as CustomEvent).detail;
      if (!cur.active) return;
      // 並べた札の 1〜3 枚目を選ぶ（既定キーなし・裁定 234）
      const pick = /^yardPick([1-3])$/.exec(String(detail));
      if (pick) {
        const card = cur.cards.length > 1 ? cur.cards[Number(pick[1]) - 1] : undefined;
        if (card) useYardPrefillStore.getState().choose(tabId, plateKey(card.plateNo));
        return;
      }
      if (detail !== 'yardAdopt' && detail !== 'yardNext' && detail !== 'yardDismiss') return;
      const { seats, active } = yardSeatsNow();
      if (detail === 'yardAdopt') { cur.adopt(cur.arrival); return; }
      if (detail === 'yardNext') {
        if (!active?.accepts || active.tabId !== tabId) return;
        const next = nextYardSeatKey(seats, active.prefillKey);
        if (next) useYardPrefillStore.getState().choose(tabId, next);
        return;
      }
      if (cur.arrival) void dismissSeat(cur.arrival).catch(() => toast.error(t('ui.yard.dismissFailed'), { id: 'yard-seat-failed' }));
    };
    window.addEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
    return () => window.removeEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
  }, [tabId, t]);
  // 「看车牌」（大王 2026-11-25「照草稿写」「手动先开」・草稿 8mPJ6PHR4LGMuya7x5AJ21）: 人が押したときだけ大秤の 2 台で読む。
  // 書くのは小窓の「填入」を押したときだけ。入れたら手が勝つ（以後 F8/F9 はこの伝票へ書かない・applyScaleAnswer）
  const plateLook = usePlateLook(tab?.savedSlipId ?? null, tabId);
  const plateLookLocked = !tab || isLocked || Boolean(tab.saving) || fieldReturned;
  const plateLookBtnRef = useRef<HTMLButtonElement>(null);
  const plateLookAnchor = useCallback(() => {
    const btn = plateLookBtnRef.current;
    const rail = btn?.closest('.entry-form__rail') ?? null;
    return {
      rail: rail?.getBoundingClientRect() ?? null,
      row: tableRef.current?.querySelector('tbody tr')?.getBoundingClientRect() ?? null,
      button: btn?.getBoundingClientRect() ?? null,
      plate: plateNoInputRef.current?.getBoundingClientRect() ?? null,
    };
  }, []);
  const fillFromPlateLook = useCallback((view: LookView) => {
    const live = useSlipTabStore.getState().getTab(tabId);
    if (!live || !view.canFill) return;
    const w = view.write;
    if (view.mode === 'change' || (w.plateNo && !live.plateNo)) {
      // 車号は打ったのと同じ道（候補の検索・顧客の連動も同じ）
      if (w.plateNo) handlePlateNoChangeRef.current(w.plateNo);
    }
    const now = useSlipTabStore.getState().getTab(tabId);
    const detail: Partial<Record<'pendingPlateRegion' | 'pendingPlateClass' | 'pendingPlateKana', string>> = {};
    const edited: ('region' | 'class' | 'kana')[] = [];
    if (view.mode === 'change' || w.region !== undefined) { detail.pendingPlateRegion = w.region ?? ''; edited.push('region'); }
    if (view.mode === 'change' || w.classNo !== undefined) { detail.pendingPlateClass = w.classNo ?? ''; edited.push('class'); }
    if (view.mode === 'change' || w.kana !== undefined) { detail.pendingPlateKana = w.kana ?? ''; edited.push('kana'); }
    if (edited.length > 0) {
      updateFields(tabId, { ...detail, visitPlateDetailEdits: markVisitPlateEdit(now?.visitPlateDetailEdits, edited, now?.customerId) });
    }
    // 手が勝つ: 以後 F8/F9 の読みはこの伝票へ書かない。前に F8/F9 が出した札・注意も畳む
    useYardPrefillStore.getState().patchScale(tabId, { manual: true, chip: false, hint: null, pending: null, reading: false });
    plateLook.close();
  }, [tabId, updateFields, plateLook]);
  // 別の伝票へ移ったら小窓を隠す（小窓は body へ浮くので hidden の伝票でも見えてしまう＝見ている伝票と違う伝票へ書く）。
  // 答えは捨てない: 戻ったらもう一度出す（大王 2026-12-05「切回来…就消失了，车如果动了，就再也找不回来了」）。
  // 別の画面から開単頁へ戻ったときも、タブごとに残した答えが出る（hooks/usePlateLook.ts の kept）
  const { hide: hidePlateLook, restore: restorePlateLook } = plateLook;
  useEffect(() => { if (isActive) restorePlateLook(); else hidePlateLook(); }, [isActive, hidePlateLook, restorePlateLook]);
  const plateLookRef = useRef({ active: false, start: plateLook.start, open: false });
  useLayoutEffect(() => { plateLookRef.current = { active: isActive && !isMobile, start: plateLook.start, open: plateLook.open }; });
  // F8／F9 で大秤の重さを取った瞬間、車号が空なら「看车牌」も押す（大王 2026-11-30 問答卡「弹小窗等店员点填入（推荐）」）。
  // 書くのは小窓の「填入」だけ。判断は utils/plateLook.ts の shouldLookOnScalePress
  useEffect(() => {
    const onPress = (e: Event) => {
      const d = (e as CustomEvent<YardScalePressDetail>).detail;
      if (!d || d.tabId !== tabId) return;
      const cur = plateLookRef.current;
      const btn = plateLookBtnRef.current;
      const live = useSlipTabStore.getState().getTab(tabId);
      if (!shouldLookOnScalePress({
        active: cur.active, buttonReady: Boolean(btn && !btn.disabled), plateNo: live?.plateNo ?? '',
        lookOpen: cur.open, scaleReadEnabled: scaleReadEnabled(),
      })) return;
      cur.start();
    };
    window.addEventListener(YARD_SCALE_PRESS_EVENT, onPress);
    return () => window.removeEventListener(YARD_SCALE_PRESS_EVENT, onPress);
  }, [tabId]);
  useEffect(() => {
    const onShortcut = (e: Event) => {
      if ((e as CustomEvent).detail !== 'plateLook') return;
      const cur = plateLookRef.current;
      const btn = plateLookBtnRef.current;
      // 釦が見えていて押せるときだけ（大秤 OFF・使えない・鍵の掛かった伝票では何もしない）
      if (!cur.active || !btn || btn.disabled) return;
      cur.start();
    };
    window.addEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
    return () => window.removeEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
  }, []);
  useEffect(() => {
    if (!plateDetailOpen || !isActive || isLocked) useSlipTabStore.getState().clearPlateEditorValidity(tabId, 'plate-detail');
  }, [tabId, plateDetailOpen, isActive, isLocked]);

  /** 印刷済み・記帳済み伝票の編集ガード */
  const guardEdit = useCallback((): boolean => {
    return !isLocked;
  }, [isLocked]);

  /**
   * 品目マスタを行へ当てるときの patch を作る。
   *
   * <p><b>調整行（金額のみの行）には単価・ダスト率を当てない。</b>
   * 当てると行が署名（重量群・単価がすべて0）を失い、store の再計算枝が
   * 金額を無警告で消す — 「運賃 -3,000」を入れた後に品名を選んだ瞬間に
   * 額が消えて合計が 3,000 円増える、という経路になっていた（査読 MEDIUM）。</p>
   *
   * <p>品名だけ当てれば、調整行は調整行のまま名前が付く。通常行は従来どおり。</p>
   */
  // 実装は純関数 utils/productPatch.ts（調整行の温存 + 販売は前回売値/空欄）。
  // vitest がそちらを固定する — 分岐をここへ書き戻さないこと。
  const buildProductPatch = useCallback(
    (product: Product, current?: SlipFormItem) =>
      buildProductPatchPure(product, current, tab?.slipType, salePriceRefs),
    [tab?.slipType, salePriceRefs],
  );

  // =========== Excel風セルナビゲーション ===========
  /** Enter で行を足したとき、描かれた後に入るセル（行が増えた effect で一度だけ使う） */
  const pendingFocusRef = useRef<{ row: number; col: number } | null>(null);
  const itemRowCount = tab?.items.length ?? 0;
  useEffect(() => {
    const want = pendingFocusRef.current;
    if (!want || want.row >= itemRowCount) return;
    pendingFocusRef.current = null;
    const target = tableRef.current?.querySelector<HTMLInputElement>(
      `input[data-row="${want.row}"][data-col="${want.col}"]`);
    if (target && !target.disabled) { target.focus(); target.select(); }
  }, [itemRowCount]);
  // =========== 別収費用（裁定 138〔仮番〕） ===========
  const setOffSlipCharges = useCallback((next: OffSlipChargeLine[]) => {
    if (!guardEdit()) return;
    updateFields(tabId, { offSlipCharges: next });
  }, [guardEdit, updateFields, tabId]);
  // 保存済みの伝票を一覧など詳細でない経路から開いたタブは別収費用を持っていない（undefined）。
  // その儘「＋」で足すと空から作って保存し、既存の行を消してしまうので、先に読んで写す（手直しに数えない）
  const offSlipLoadSlipId = tab && tab.offSlipCharges === undefined && tab.savedSlipId && offSlipAllowed(tab.slipType)
    ? tab.savedSlipId : null;
  useEffect(() => {
    if (!offSlipLoadSlipId) return;
    let alive = true;
    offSlipChargeApi.forSlip(offSlipLoadSlipId).then((r) => {
      const cur = useSlipTabStore.getState().getTab(tabId);
      if (!alive || !cur || cur.savedSlipId !== offSlipLoadSlipId || cur.offSlipCharges !== undefined) return;
      updateFields(tabId, { offSlipCharges: r.data ?? [], isDirty: cur.isDirty });
    }).catch(() => { /* 読めなければ undefined のまま＝保存で送らない（消さない） */ });
    return () => { alive = false; };
  }, [offSlipLoadSlipId, tabId, updateFields]);
  // ゴミ行（裁定 151〔仮番〕・D 草稿 v3）: 「＋ ゴミ」と Ctrl+G。最下に 1 行足して重量へ焦点。
  // 種類を引く間に他の行が変わってもよいよう、足す時点の store の値へ足す
  const [gomiFocus, setGomiFocus] = useState(0);
  const gomiAddable = !!tab && offSlipAllowed(tab.slipType) && !itemsLocked
    && !(tab.savedSlipId && tab.offSlipCharges === undefined);
  const appendGomi = useCallback((line: OffSlipChargeLine) => {
    const cur = useSlipTabStore.getState().getTab(tabId);
    if (!cur) return;
    setOffSlipCharges([...(cur.offSlipCharges ?? []), line]);
    setGomiFocus((n) => n + 1);
  }, [setOffSlipCharges, tabId]);
  // Ctrl+G は表に出ている伝票だけ（NewSlip は全タブの SlipForm を同時に載せている・#1187 Codex 指摘）
  const gomiAddableRef = useRef(gomiAddable && isActive);
  useLayoutEffect(() => { gomiAddableRef.current = gomiAddable && isActive; });
  useEffect(() => {
    const onShortcut = (e: Event) => {
      if ((e as CustomEvent).detail !== 'gomi' || !gomiAddableRef.current) return;
      void addGomiLine(() => {}, appendGomi, t('offSlip.entry.loadFailed'));
    };
    window.addEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
    return () => window.removeEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
  }, [appendGomi, t]);

  /** 行を 1 行足して、その行の品名へ入る（見出しの「＋ 行を追加」・表の下の帯） */
  const addItemRowAndFocus = useCallback(() => {
    if (!guardEdit()) return;
    const items = tab?.items ?? [];
    // 押したら必ず 1 行増える（大王 09-27「无论如何让我往下加」・総司令 10-05）。末行が空でも「空行があるから」と
    // 焦点だけ移して終わらせない。焦点は、いま入力できる最初の空行（入力できて、自分は空の行）へ。
    // 無ければ（空行がすべて入力不可なら）足した行へ。
    const usableBlank = items.findIndex((item, index) => isRowActive(index, items) && !itemRowHasInput(item));
    pendingFocusRef.current = { row: usableBlank >= 0 ? usableBlank : items.length, col: 0 };
    useSlipTabStore.getState().addTabItemRow(tabId);
  }, [guardEdit, tab?.items, tabId]);
  // =========== 秤の自動読取（2.5 方案 v1・D 草稿 v9 方案 B・大王 10-24） ===========
  // 🔴 開関が両方 OFF の間は何もしない：焦点を追わない（再描画も増やさない）・F9 を奪わない・札を描かない。
  // 判断は utils/scaleTake.ts の純関数だけ。ここは呼んで焦点と値を動かすだけ。
  // 秤の読み取りの輪を回す（帯は ScaleEntryLayer が描く。値はここでは使わない）
  useScaleOn();
  // 保存前の対比行（第 4 条〔仮番〕）は大秤の開関が入の間だけ（切なら行ごと無い＝今と同じ）
  const truckScaleOn = useScaleStore((s) => s.both?.truck?.enabled === true);
  const [scaleNotice, setScaleNotice] = useState<{ source: ScaleSource; key: TranslationKey } | null>(null);
  const scaleNoticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(scaleNoticeTimer.current), []);
  const sayScale = useCallback((source: ScaleSource, key: TranslationKey) => {
    clearTimeout(scaleNoticeTimer.current);
    setScaleNotice({ source, key });
    scaleNoticeTimer.current = setTimeout(() => setScaleNotice(null), 2500);
  }, []);
  /** Enter と同じ行き先へ進む（総重量 → 次の行の総重量・最後の行なら行を足す）。秤から入れた後に使う */
  const moveAlongEnterRoute = useCallback((row: number, col: number) => {
    const items = useSlipTabStore.getState().getTab(tabId)?.items ?? [];
    const route = enterRoute({ row, col, shift: false, rowCount: items.length, rowHasInput: rowHasAnyInput(items[row]) });
    if (route.kind === 'cell') {
      const target = tableRef.current?.querySelector<HTMLInputElement>(`input[data-row="${route.row}"][data-col="${route.col}"]`);
      if (target && !target.disabled) { target.focus(); target.select(); }
    } else if (route.kind === 'addRow' && guardEdit() && !isFieldReturned(useSlipTabStore.getState().getTab(tabId))) {
      pendingFocusRef.current = { row: items.length, col: route.col };
      useSlipTabStore.getState().addTabItemRow(tabId);
    }
  }, [tabId, guardEdit]);
  /**
   * 秤の値を取り入れて欄へ入れる。判定（安定・2 秒以内・一度だけ・切り下げ）は後端。断られたら札に一言・欄は触らない。
   * 入れたら読み値の seq を返す。大秤は印を付け（皮重待ち・読み値の返却に使う）、光標は同じ行の次の重さへ（裁定 215 ④）。
   */
  const takeFromScale = useCallback(async (source: ScaleSource, row: number, col: number, recent?: TruckRecent): Promise<number | null> => {
    const field = scaleFieldOfCol(col);
    if (!field || !scaleCanFill(source, field)) return null;
    // 直前の安定値・揺れの値（大秤データ活用 第 1・2 条・大秤だけ）は今の読み値が安定でなくてよい —— 取れるかは後端が決める
    const recentHere = source === 'truck' ? recent : undefined;
    const view = scaleReadingView(useScaleStore.getState().both?.[source]);
    const live = useScaleStore.getState().both?.[source];
    let seq: number;
    if (recentHere?.mode === 'JUST_LEFT') seq = recentHere.seq;
    else if (recentHere) {
      if (!live?.enabled || !live.connected || live.seq == null) { sayScale(source, 'scale.err.offline'); return null; }
      seq = live.seq;
    } else if (view.kind !== 'ready') {
      sayScale(source, view.kind === 'taken' ? 'scale.err.taken' : view.kind === 'manual' ? `scale.manual.${view.why}` : 'scale.err.disabled');
      return null;
    } else seq = view.seq;
    if (!guardEdit()) return null;
    // 返事を待つ間に手で直した・行を消した・伝票をリセットした・鍵が掛かった —— どれも行の物が差し替わる。
    // 遅れて来た値で後の手入力や別の取引を上書きしないよう、押した時の行と同じ物のときだけ入れる（#1076 Codex P2）
    const before = useSlipTabStore.getState().getTab(tabId)?.items[row];
    const cell = tableRef.current?.querySelector<HTMLInputElement>(`input[data-row="${row}"][data-col="${col}"]`) ?? null;
    try {
      const tabNow = useSlipTabStore.getState().getTab(tabId);
      const res = await scaleApi.take(source, seq, {
        // 標签の ID はリセットしても同じなので、伝票 1 枚ごとの印で残す（前の客の読数を次の伝票へ結ばない）
        targetRef: tabNow?.scaleRef ?? tabId,
        targetSlipId: tabNow?.savedSlipId ?? null,
        targetRow: row,
        targetField: field,
      // 普通の取り入れは今までと同じ 3 つの引数のまま（直前・揺れのときだけ取り方を足す）
      }, ...(recentHere ? [{ mode: recentHere.mode, value: recentHere.mode === 'UNSTABLE' ? recentHere.value : undefined }] : []));
      const why = res.ok && res.value != null ? null
        : (recentHere ? scaleRecentErrorKey(recentHere.mode, res.code) : scaleTakeErrorKey(res.code)) ?? 'scale.err.failed';
      if (why) { sayScale(source, why); return null; }
      // 直前・揺れは後端が印を付けた読数（揺れの値は後端が数えた時の読数）。普通の取り入れは今までどおり押した時の番号
      const takenSeq = recentHere ? (res.seq ?? seq) : seq;
      const nowTab = useSlipTabStore.getState().getTab(tabId);
      if (!before || nowTab?.items[row] !== before || isFieldReturned(nowTab) || !guardEdit()) {
        sayScale(source, 'scale.err.changed');
        // 後端はもう「取り入れ済み」と記録した —— 捨てたと返して記録を「未反映」に・同じ読数を取り直せるように。失敗しても営業は止めない
        scaleApi.discard(source, takenSeq).catch(() => {});
        return null;
      }
      const text = scaleValueText(res.value!);
      const mark = truckMark(source, takenSeq, Number(text), Date.now(), res.takeId, recentHere?.mode);
      updateItem(tabId, row, {
        ...(field === 'gross' ? { grossWeight: text } : { emptyWeight: text }),
        ...(mark ? { scaleMarks: { ...before.scaleMarks, [field]: mark } } : {}),
      });
      // 焦点がもう別の所へ移っていれば奪わない
      if (cell && document.activeElement === cell) {
        if (source === 'truck') {
          const next = tableRef.current?.querySelector<HTMLInputElement>(`input[data-row="${row}"][data-col="${truckNextCol(col, nowTab?.slipType === 'SALE')}"]`);
          if (next && !next.disabled) { next.focus(); next.select(); }
        } else {
          moveAlongEnterRoute(row, col);
        }
      }
      return takenSeq;
    } catch {
      sayScale(source, 'scale.err.failed');
      return null;
    }
  }, [tabId, guardEdit, updateItem, moveAlongEnterRoute, sayScale]);

  /**
   * 大秤履歴の読数を行き先の格へ入れる（裁定 229〔仮番〕・人が「ここに入れる」を押した時だけ）。
   * 判定（止まった値・一度だけ・切り下げ）は後端。印の seq は生の読み値と混ざらないよう負にする。
   */
  const historyUndoRef = useRef<{ readingId: number; row: number; field: 'gross' | 'tare'; text: string; prev: string; prevMark: NonNullable<SlipFormItem['scaleMarks']>['gross'] } | null>(null);
  const takeFromHistory = useCallback(async (reading: ScaleHistoryRow, target: ScaleTarget): Promise<TranslationKey | null> => {
    if (!guardEdit()) return 'scale.err.changed';
    const { row, field } = target;
    const tabNow = useSlipTabStore.getState().getTab(tabId);
    const before = tabNow?.items[row];
    if (!before || isFieldReturned(tabNow)) return 'scale.err.changed';
    try {
      const res = await scaleHistoryApi.use({
        readingId: reading.id,
        targetRef: tabNow?.scaleRef ?? tabId,
        targetSlipId: tabNow?.savedSlipId ?? null,
        targetRow: row,
        targetField: field,
      });
      if (!res.ok || res.value == null) return scaleTakeErrorKey(res.code) ?? 'scale.err.failed';
      const nowTab = useSlipTabStore.getState().getTab(tabId);
      if (nowTab?.items[row] !== before || isFieldReturned(nowTab) || !guardEdit()) {
        scaleHistoryApi.undoUse(reading.id).catch(() => {});
        return 'scale.err.changed';
      }
      const text = scaleValueText(res.value);
      const mark = truckMark('truck', -reading.id, Number(text), undefined, res.takeId);
      historyUndoRef.current = {
        readingId: reading.id, row, field, text,
        prev: String((field === 'gross' ? before.grossWeight : before.emptyWeight) ?? ''),
        prevMark: before.scaleMarks?.[field],
      };
      updateItem(tabId, row, {
        ...(field === 'gross' ? { grossWeight: text } : { emptyWeight: text }),
        ...(mark ? { scaleMarks: { ...before.scaleMarks, [field]: mark } } : {}),
      });
      return null;
    } catch {
      return 'scale.err.failed';
    }
  }, [tabId, guardEdit, updateItem]);
  const undoFromHistory = useCallback(async () => {
    const undo = historyUndoRef.current;
    if (!undo) return;
    // 取り入れを先に取り消す。失敗したら格も戻さない（格だけ戻って読数が「使用済み」のまま、を作らない）
    await scaleHistoryApi.undoUse(undo.readingId);
    historyUndoRef.current = null;
    const item = useSlipTabStore.getState().getTab(tabId)?.items[undo.row];
    const cur = item && (undo.field === 'gross' ? item.grossWeight : item.emptyWeight);
    // 入れた値のままのときだけ戻す（後の手入力を消さない）
    if (item && String(cur ?? '') === undo.text && guardEdit()) {
      const marks = { ...item.scaleMarks };
      if (undo.prevMark) marks[undo.field] = undo.prevMark; else delete marks[undo.field];
      updateItem(tabId, undo.row, {
        ...(undo.field === 'gross' ? { grossWeight: undo.prev } : { emptyWeight: undo.prev }),
        scaleMarks: marks,
      });
    }
  }, [tabId, guardEdit, updateItem]);

  const EDITABLE_COLS = 7; // 品名(0), 総重量(1), 皮重(2), ダスト%(3), 重量引(4), 単価(5), 金額(6: 単価の逆算)
  const handleCellKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    // IME 変換中のキーは変換操作そのもの。ここで奪うと、品名を打っている最中に
    // 変換を確定した Enter がそのままセル移動になり、続きの打鍵が別の欄へ落ちる。
    // Chrome/Firefox は変換中 key='Process' なので下の switch に当たらず表面化しないが、
    // Safari（iPad を含む）は key='Enter' + isComposing=true を送ってくるので当たる。
    // keyCode 229 も見るのは、isComposing を出さない古い実装への保険。
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;

    const input = e.currentTarget;
    const row = parseInt(input.dataset.row || '0');
    const col = parseInt(input.dataset.col || '0');

    const focusCell = (r: number, c: number) => {
      if (!tableRef.current) return;
      const target = tableRef.current.querySelector<HTMLInputElement>(
        `input[data-row="${r}"][data-col="${c}"]`
      );
      if (target && !target.disabled) {
        e.preventDefault();
        target.focus();
        target.select();
      }
    };

    // F9＝小秤・Shift+F9＝大秤（総重量・皮重だけ）。その秤の開関が OFF なら奪わない＝今までどおり
    const scaleSource = scaleKeySource({
      key: e.key, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey,
      isComposing: e.nativeEvent.isComposing, keyCode: e.nativeEvent.keyCode,
    });
    const scaleField = scaleFieldOfCol(col);
    // 大秤（Shift+F9）は ScaleEntryLayer が window で先に受ける（光標がどこに居ても取れる・裁定 215 ③）
    if (scaleSource === 'small' && scaleField && scaleCanFill(scaleSource, scaleField)
        && useScaleStore.getState().both?.[scaleSource]?.enabled) {
      e.preventDefault();
      e.stopPropagation();
      void takeFromScale(scaleSource, row, col);
      return;
    }

    // F2 on 品名 col → open ProductSelector modal
    if (col === 0 && (e.key === 'F2' || (e.key === ' ' && !input.value))) {
      e.preventDefault();
      if (guardEdit()) setProductSelector(tabId, row);
      return;
    }

    // Autocomplete intercept: when suggestions are open on this row's 品名 (col=0)
    const curAcRow = acRowRef.current;
    const curSuggestions = acSuggestionsRef.current;
    if (col === 0 && curAcRow === row && curSuggestions.length > 0) {
      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault();
          setAcHighlight(h => Math.min(h + 1, curSuggestions.length - 1));
          return;
        case 'ArrowUp':
          e.preventDefault();
          setAcHighlight(h => Math.max(h - 1, 0));
          return;
        case 'Enter': {
          e.preventDefault();
          const hi = acHighlightRef.current;
          const product = curSuggestions[hi];
          if (product) {
            // 品名を選ぶと単価とダスト率も一緒に上書きされる — 記録に名乗らせる
            markNextChange('product-select');
            updateItem(tabId, row, {
              ...buildProductPatch(product, tab?.items[row]),
            });
            setAcRow(null);
            setAcHighlight(0);
            // 確定後は同行の総重量へ直行（品名→総重量→単価の入力主経路）
            focusCell(row, 1);
          }
          return;
        }
        case 'Escape':
          e.preventDefault();
          setAcRow(null);
          return;
        case 'Tab':
          setAcRow(null);
          return; // let default tab behavior continue
      }
    }

    switch (e.key) {
      case 'ArrowUp':
        if (row > 0) {
          focusCell(row - 1, col);
        } else {
          // row=0 の上キー → 顧客名ヘッダーへ移動
          e.preventDefault();
          customerNameRef.current?.focus();
        }
        break;
      case 'ArrowDown':
        focusCell(row + 1, col);
        break;
      case 'Enter': {
        e.preventDefault();
        // 行き先は純関数 utils/entryEnterRoute（総重量 → 次の行の総重量・最後の行なら行を足す）。
        // ここに分岐を書き戻さないこと —— vitest がそちらを固定している
        const items = tab?.items ?? [];
        const route = enterRoute({
          row, col, shift: e.shiftKey, rowCount: items.length,
          rowHasInput: rowHasAnyInput(items[row]),
        });
        if (route.kind === 'customer') {
          customerNameRef.current?.focus();
        } else if (route.kind === 'cell') {
          focusCell(route.row, route.col);
        } else if (route.kind === 'addRow' && guardEdit() && !isFieldReturned(useSlipTabStore.getState().getTab(tabId))) {
          // 行を足して、描かれた後にその行へ入る（下の effect が pendingFocusRef を拾う）
          pendingFocusRef.current = { row: items.length, col: route.col };
          useSlipTabStore.getState().addTabItemRow(tabId);
        }
        break;
      }
      case 'Tab': {
        // 最後の行の最後の欄（金額）から Tab で出る → 行を足してその行の品名へ（入力が在る行だけ）
        const items = tab?.items ?? [];
        if (tabAddsRow({ row, col, shift: e.shiftKey, rowCount: items.length, rowHasInput: rowHasAnyInput(items[row]) })
            && guardEdit()) {
          e.preventDefault();
          pendingFocusRef.current = { row: items.length, col: 0 };
          useSlipTabStore.getState().addTabItemRow(tabId);
        }
        break;
      }
      case 'ArrowLeft':
        // 光标在最左端时才跳到左边的列
        if (input.selectionStart === 0 && input.selectionEnd === 0 && col > 0) {
          focusCell(row, col - 1);
        }
        break;
      case 'ArrowRight':
        // 光标在最右端时才跳到右边的列
        if (input.selectionStart === input.value.length && col < EDITABLE_COLS - 1) {
          focusCell(row, col + 1);
        }
        break;
    }
    // ⚠️ `tab` を落とすと **Enter での品名確定が凍った明細を見る**（handleAcSelect と同じ形）。
    // `guardEdit` は今のところ `tab` と同時にしか変わらないので落としても実害は出ないが、
    // それは偶然の一致に頼った安全なので明示に書く（宣言を上へ移したので書ける）。
  }, [tab, tabId, updateItem, guardEdit, buildProductPatch, setProductSelector, takeFromScale]);

  /**
   * 下書き保存（V18）。情報が揃っていなくても、いつでも保存できる受け皿。
   *
   * 伝票(slips)ではなく slip_drafts に入るので、伝票番号を消費せず、
   * 集計・税理士報告・欠番監視・在庫・売掛金のどれにも現れない。
   * 品目マスタへの自動登録も走らない（打鍵途中の品名がマスタを汚さない）。
   */
  const saveAsDraft = useCallback(async (missing: string[], opts?: { invalid?: boolean; banner?: string }) => {
    crumb('save.draft', { tabId });
    setForcePrintBlocked(true);
    // ⚠️ 変数名は `draftTab`。`t` は i18n の翻訳関数に使っているので影を作らない
    const draftTab = useSlipTabStore.getState().tabs.find(x => x.id === tabId);
    if (!draftTab) return;
    // 既に確定済みの伝票は下書きに戻さない（番号が付いた後は伝票の更新が正しい）。
    // ⚠️ ここは長らく無言 return だった — 保存済み伝票の必須項目を消して保存を押すと
    // トーストも横幅も出ず、isDirty だけ立ったまま「保存したつもり」になる（F-12）。
    if (draftTab.savedSlipId) {
      markError(tabId, opts?.banner ?? t('slip.draft.savedSlipCannotRevert', {
        name: missing.join('・') || t('slip.draft.requiredFields'),
      }));
      return;
    }

    // 保存そのものは「閉じる」経路と共用する（utils/slipDraftSave）。
    // 片方だけ挙動が変わる事故を構造的に起こせなくするため、実装は 1 つに寄せる。
    const res = await saveTabAsServerDraft(tabId);
    if (!res.ok) {
      markError(tabId, res.error ?? t('slip.draft.saveFailed'));
      return;
    }
    if (opts?.invalid) {
      // 🔴 下書きの保存成功は error を消す —— 直す場所の説明（赤帯）はここで出し直して残す（赤い釦を出さない 3 類の唯一の案内・裁定 92 の続き）
      if (opts.banner) markError(tabId, opts.banner);
      // 上限超過・調整行の不備 = 「未入力」ではない。赤い横幅（markError）と同時に
      // 緑の成功トーストを出すと「成ったのか失敗したのか」が読めないため、警告色で一本化する。
      toast.warning(t('slip.draft.savedInvalid', { reason: missing.join('・') }), {
        description: t('slip.draft.savedInvalidDescription'),
      });
      return;
    }
    toast.success(
      missing.length > 0
        ? t('slip.draft.savedWithMissing', { missing: missing.join('・') })
        : t('slip.draft.saved'),
      { description: t('slip.draft.savedDescription') }
    );
  }, [tabId, markError, t]);

  // =========== 手動保存 ===========
  const saveFlightRef = useRef<Promise<boolean> | null>(null);
  const performSave = useCallback((): Promise<boolean> => {
    // saving の描画より先に受付を読むため、同時の保存／印刷は同じ準備から待つ。
    if (saveFlightRef.current) return saveFlightRef.current;
    const flight = (async (): Promise<boolean> => {
    let currentTab = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
    // 強制印刷: 受付を読まない（保存を省かないのは runForcePrint が isDirty を立てて保証する）
    const forced = forcePrintRef.current;
    if (!forced) setForcePrintBlocked(false);
    // 面包屑（2026-09-25 本番の固まり調査）: 段の名前と id だけ。顧客名などは残さない
    crumb('save.start', { tabId, slipId: currentTab?.savedSlipId });
    // 下書きに回ったまま伝票になっていないタブは、未編集でも検査をやり直す（BOARD #13）。
    // 飛ばすと、客を選び直せと言わないまま「押しても何も起きない」になる
    if (!currentTab || currentTab.saving) return false;
    // 別の PC が「続けて入れる」で取った後（V179）。ここで伝票にすると同じ客の伝票が 2 枚できる
    if (currentTab.draftMoved) { toast.error(movedTitle(tabId)); return false; }
    // 待ちのタブは伝票にする前にサーバーの今を確かめる —— 別の PC が続けて入れて伝票にした後（輪詢の前）に、
    // こちらで同じ 1 回目をもう一度伝票にしない（A 審査 #1088 ②）。問い合わせの失敗は止めない
    if (isWaitTab(currentTab)) {
      await checkWaitTab(tabId);
      currentTab = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
      if (!currentTab) return false;
      if (currentTab.draftMoved) { toast.error(movedTitle(tabId)); return false; }
    }
    if (canSkipSave(currentTab) && (!currentCounterIdentitySessionId() || isLockedVisualState(getVisualState(currentTab)))) return saveReachedSlip(currentTab);
    let saveSelectionEpoch = customerSelectionEpoch.current;
    const saveResetAt = currentTab.counterResetAt;
    const saveReceiptId = currentCounterIdentitySessionId();
    /** 受付の返事を待つ間に操作員が取り消した → 伝票も顧客も作らずに止める（黙って止めない） */
    const stoppedByCancel = () => {
      if (forced || !counterCancelStopsSave(cancelledReceiptsRef.current, saveReceiptId)) return false; // 強制印刷は止めない
      getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'slip.save.stoppedByCancel');
      toast.warning(t('slip.save.stoppedByCancel'), { id: `save-stopped-by-cancel-${tabId}`, duration: 10000 });
      return true;
    };
    const canApplySavedCustomer = (savedCustomerId: number | null | undefined) => {
      const live = useSlipTabStore.getState().getTab(tabId);
      return live != null && customerSelectionEpoch.current === saveSelectionEpoch
        && counterSaveStillOwnsReceipt(cancelledReceiptsRef.current, saveReceiptId, currentCounterIdentitySessionId())
        && live.counterResetAt === saveResetAt && (live.customerId ?? null) === (savedCustomerId ?? null);
    };
    // 前の保存で出した「証件と別人」の出口を持ち越さない（A 審査 #310 の意見）—— 今回の保存が要るなら改めて出す
    setVerifiedOtherExit(null);
    if (useSlipTabStore.getState().hasInvalidPlateEditor(tabId)) {
      if (!forced) {
        getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'plateQuick.invalid');
        toast.error(t('plateQuick.invalid'));
        return false;
      }
      toast.warning(t('plateQuick.invalidForced'), { id: 'force-print-plate' });
    }

    // The counter can recognize a plate-only visit after this tab was opened. Resolve that
    // identity before the new-customer branch below, even when the 1.5s poll has not fired.
    const savedProfileId = !forced && savedProfileCurrent(savedProfileSessionRef.current,currentTab) ? savedProfileSessionRef.current!.id : null;
    const identitySessionId = forced || counterSession?.managementOnly ? null : counterSession?.id ?? collectedCounterSessionIdRef.current ?? savedProfileId;
    /* 🔴 1.3 独審 HOLD（0feb）: 顧客が選ばれているタブでも受付を読み直す。以前は顧客が空のときだけで、
       証件で A と確かめた後に操作員が B を選ぶと検査が丸ごと飛び、後端の attachSlip が
       受付の客を B へ書き換えて署名と証件の写しが B に付いた（同名なら氏名の食い違い表示も鳴らない）。 */
    let fresh: CounterSession | null = null;
    if (identitySessionId) {
      crumb('save.counter.read.begin', { tabId });
      try {
        fresh = await getCounterSession(identitySessionId);
        fresh = await loadTransactionProfile(fresh,currentTab);
      }
      catch (e) {
        // 受付が消えていた（404）なら二度と結び付かない —— 受付が無いのと同じに扱って保存を進める
        if (!isCounterSessionGone(e)) {
          // 読めないまま確定させない。顧客が空なら新客を作らずに入力を下書きへ残す（従来どおり）
          if (currentTab.customerId) getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'slip.customerIdentity.counterUnverified'); else getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'slip.customerIdentity.counterCheck');
          if (currentTab.customerId) markError(tabId, t('slip.customerIdentity.counterUnverified'));
          else await saveAsDraft([t('slip.customerIdentity.counterCheck')]);
          return false;
        }
      }
      crumb('save.counter.read.end', { tabId });
      // P0: 覚えが空でも、サーバーの事実から取り戻せる収下済みの受付は、この伝票の番として結ぶ（無署名の紙を出さない）
      if (fresh && !collectedCounterSessionIdRef.current && currentTab
          && counterCollectedPointerRecoverable(fresh, currentTab, counterSessionDiscarded(fresh.id), collectedCounterSessionIdRef.current)) {
        collectedCounterSessionIdRef.current = fresh.id;
        collectedCounterSessionRef.current = fresh;
        crumb('counter.pointer.recovered.save', { tabId, slipId: currentTab.savedSlipId });
      }
      // An operator may have selected a customer while this request was in flight.
      currentTab = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
      if (!currentTab) return false;
    }
    if (stoppedByCancel()) return false;
    if (currentCounterIdentitySessionId() !== saveReceiptId || currentTab.counterResetAt !== saveResetAt || customerSelectionEpoch.current !== saveSelectionEpoch) return false;
    /* 🔴 P0 A（大王 2026-10-10「没认的单不让打印」）: 待認の受付は、ここで三択を出して決めてから進む（草稿へは落とさない）。
       取消は何もしない（印刷しない）。決めた客へタブを結び直してから、以下の通常の保存へ続ける */
    if (fresh && fresh.pcTabKey === tabId && counterIdentityPending(fresh)) {
      const decided = await askIdentity(fresh.id);
      if (!decided) return false;
      fresh = await getCounterSession(fresh.id);
      currentTab = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
      if (!currentTab || counterIdentityPending(fresh)) return false;
      saveSelectionEpoch = customerSelectionEpoch.current;
    }
    if (savedProfileId && (!fresh || !savedProfileCurrent(fresh,currentTab) || savedProfileSessionRef.current?.id !== savedProfileId)) {
      setProfileChoiceExit(profileChoiceExitFor(savedProfileId, null)); setProfileChoiceDetachArmed(false);
      getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'transactionProfileChoice.readOnly');
      markError(tabId,t('transactionProfileChoice.readOnly')); return false;
    }
    /* 🔴 本番 65444（2026-11-25）: 署名が届いた同じ瞬間に自動収下と自動保存が並んで走る。読み直しが収下の確定より先だと、
       下の「資料の受け取りを待っています」で止まったまま誰も試し直さず、紙が出なかった。
       残りが自動の収下だけなら、先にそれを済ませてから進む（進行中の収下とは同じ 1 本）。
       収下できなかったときはここでは止めない —— 下の門が従来の案内と出口を出す */
    if (fresh && counterSaveCollectsFirst(fresh, currentTab)
      && counterSessionAppliesToSlip(fresh, currentTab, collectedCounterSessionIdRef.current)) {
      // 待っている間に操作員が客を替えた・タブを空にしたら保存しない（収下で客を結び直す前に見る。後では見分けられない）
      const customersBefore = [currentTab.customerId ?? null, fresh.customerId ?? null];
      const ownsTab = () => {
        const live = useSlipTabStore.getState().getTab(tabId);
        return !!live && live.counterResetAt === saveResetAt && customersBefore.includes(live.customerId ?? null);
      };
      let collected: CounterSession | null = null;
      try {
        collected = await counterCollectionRef.current(fresh.id);
        if (!ownsTab()) return false;
        await handleCounterCollected(collected);
        saveSelectionEpoch = customerSelectionEpoch.current;
        fresh = await loadTransactionProfile(collected, useSlipTabStore.getState().getTab(tabId));
      } catch {
        crumb('save.counter.collectFirst.failed', { tabId });
        if (!ownsTab()) return false;
        if (collected) {
          // 収下は済んだが、氏名・住所の読み直しが落ちた: 上の最初の読みと同じく、読めないまま確定させない
          saveWaitedForCollectRef.current = collected.id;
          getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'slip.customerIdentity.counterUnverified');
          markError(tabId, t('slip.customerIdentity.counterUnverified'));
          return false;
        }
      }
      const collectedTab = useSlipTabStore.getState().getTab(tabId);
      if (!collectedTab || collectedTab.counterResetAt !== saveResetAt
        || customerSelectionEpoch.current !== saveSelectionEpoch) return false;
      currentTab = collectedTab;
    }
    /* 🔴 保存の前に「订单姓名与地址」を黙って決める（大王 2026-10-08「这个弹框不要再弹出」）。
       署名・収下済みで選び直せる受付なのに選択が無い／欄と食い違うときだけ。決まればそのまま保存を続け、
       決められなかったときは下の兜底（10-14）で画面の値のまま保存する（窓は無い。氏名を直す出口は客户名の欄だけ・2026-10-15 釦撤去）。 */
    if (fresh && (fresh.slipId == null || fresh.slipId === currentTab.savedSlipId)
      && counterDocumentChoiceBlocksSave(fresh, currentTab)) {
      const ctx = transactionProfileContext(fresh);
      if (ctx && ctx.ready && ctx.signed && ctx.collected && ctx.canReselect
        && fresh.customerId === currentTab.customerId && fresh.pcTabKey === tabId && fresh.plateNo === currentTab.plateNo) {
        const existing = transactionProfileChoiceForTab(fresh, currentTab);
        const preset = existing ? null : defaultDisplaySelection(ctx.sources);
        /* 「订单姓名与地址」釦を外した（大王 2026-10-15）ので、氏名を直す出口は客户名の欄だけ。
           操作員が欄で直した氏名は初回の保存でも証件の氏名で上書きしない（10-02「PC で最後に入れた名前が優先」）。住所は既定のまま */
        const auto = existing
          ? selectionFromValues(ctx.sources, currentTab.customerName, currentTab.transactionAddress ?? existing.address.value)
          : preset && (counterNameWasCorrected(fresh, currentTab)
              || counterAddressWasCorrected(fresh, currentTab))
            ? selectionFromValues(ctx.sources,
              counterNameWasCorrected(fresh, currentTab) ? currentTab.customerName : preset.name,
              // 「✎ 修正」で直した住所（裁定 148・査読 P1）。直していなければ既定のまま
              counterAddressWasCorrected(fresh, currentTab) ? currentTab.transactionAddress : preset.address) ?? preset
            : preset;
        if (auto) {
          counterMismatchSourceRef.current = fresh;
          try {
            await autoApplyProfileRef.current(auto);
            const tabNow = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
            if (!tabNow || currentCounterIdentitySessionId() !== saveReceiptId || tabNow.counterResetAt !== saveResetAt
              || customerSelectionEpoch.current !== saveSelectionEpoch) return false;
            const reread = await loadTransactionProfile(await getCounterSession(fresh.id), tabNow);
            const own = transactionProfileChoiceForTab(reread, tabNow);
            if (own && tabNow.savedSlipId == null && (tabNow.customerName !== own.name.value || tabNow.transactionAddress !== own.address.value
              || tabNow.transactionProfileChoice?.choiceRev !== own.choiceRev)) {
              updateFields(tabId, { customerName: own.name.value, transactionAddress: own.address.value, transactionProfileChoice: own });
            }
            fresh = reread;
            currentTab = useSlipTabStore.getState().tabs.find(t => t.id === tabId) ?? tabNow;
          } catch { /* 決められなかった: 下の従来の案内へ */ }
        }
      }
    }
    // 本次の負の証件状態は「入力済み」「期限切れ」でも未解決。無関係・別伝票の受付へは広げない。
    if (fresh && (fresh.slipId == null || fresh.slipId === currentTab.savedSlipId)
      && counterDocumentChoiceBlocksSave(fresh, currentTab)) {
      const context = transactionProfileContext(fresh);
      if (context) {
        // 客がまだ署名・収下していない受付だけは待つ（客は OCR の途中）
        if (counterProfileChoiceWaitsForCustomer(fresh)) {
          counterMismatchSeenRef.current = null;
          saveWaitedForCollectRef.current = fresh.id;
          syncTransactionProfile(fresh,currentTab,true);
          setProfileChoiceExit(profileChoiceExitFor(fresh.id, context)); setProfileChoiceDetachArmed(false);
          getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'transactionProfileChoice.waitCollected');
          markError(tabId,t('transactionProfileChoice.waitCollected'));return false;
        }
        /* 🔴 大王 2026-10-14「阻挡营业…让客人无数次的重新确认…打印总是被挡」・10-10「宁可错了也不能挡营业」:
           客が確認を終えた後は、一組が自動で決まらなくても（住所が空・選び直せない等）止めない。画面の氏名・住所のまま保存へ進み、
           後端が SAVE_FALLBACK の印付き控えで受ける（CounterTransactionProfileService.snapshotForSave）。窓も赤字も出さない */
        crumb('save.profileChoice.fallback', { tabId });
        // 総司令 10-14 a: 黙って降ろさない —— PC に一言。住所は画面の値、空なら後端が受付時点の登録住所を使う。それも空なら補うよう添える
        const fallbackAddress = currentTab.transactionAddress?.trim() || context.sources.registered.address?.trim();
        toast.warning(t(fallbackAddress ? 'transactionProfileChoice.saveFallback' : 'transactionProfileChoice.saveFallbackNoAddress'), { duration: 10000 });
      } else {
        if(hasSeparateVisitor(fresh)) {
          const visitor=separateVisitor(fresh);
          if(visitor) {counterMismatchSourceRef.current=fresh;setNameMismatch({chosen:visitor.orderName,declared:visitor.person.name});}
          getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'counterMismatch.chooseBeforeSave');
          markError(tabId,t('counterMismatch.chooseBeforeSave'));return false;
        }
        // 保存済みの伝票は下書きへ戻せない。saveAsDraft に渡すと「無法退回草稿」になり、受付の理由が読めない（2026-10-14）
        getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'counterStrip.documentChoice.saveBlocked');
        if (currentTab.savedSlipId) {
          markError(tabId, t('counterStrip.documentChoice.saveBlocked'));
          return false;
        }
        await saveAsDraft([t('counterStrip.documentChoice.saveBlocked')]);
        return false;
      }
    }
    // Cached normal saves need only the current negative-state check, not a new write or identity side effects.
    if (canSkipSave(currentTab)) return saveReachedSlip(currentTab);
    // クリア後も受付条は前の客の受付を指したまま —— この伝票へ結び付き得ない受付は身元の判断に使わない
    if (fresh && counterSessionAppliesToSlip(fresh, currentTab, collectedCounterSessionIdRef.current)) {
      if (counterAutoCollect(fresh, currentTab) === 'COLLECT') {
        try {
          fresh = await counterCollectionRef.current(fresh.id);
          await handleCounterCollected(fresh);
          fresh = await loadTransactionProfile(fresh,useSlipTabStore.getState().getTab(tabId));
        } catch (error) {
          getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'counterStrip.autoCollectFailed');
          markError(tabId, getApiErrorMessage(error, t('counterStrip.autoCollectFailed')));
          return false;
        }
        currentTab = useSlipTabStore.getState().getTab(tabId);
        if (!currentTab || currentTab.counterResetAt !== saveResetAt) return false;
        // 証件に基づく切替だけを受け入れる。手動選択は handler の epoch 門で止まる。
        saveSelectionEpoch = customerSelectionEpoch.current;
      }
      const operatorKeepsPick = operatorPickOverridesParty(currentTab) && currentTab.customerId !== fresh.partyConfirmedCustomerId;
      if (!operatorKeepsPick && fresh.partyProfileConfirmed && fresh.partyConfirmedCustomerId == null) {
        // The customer selected a new company, but master creation belongs to collection.
        getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'slip.customerIdentity.counterCheck');
        await saveAsDraft([t('slip.customerIdentity.counterCheck')]);
        return false;
      }
      if (!operatorKeepsPick && fresh.partyConfirmedCustomerId != null && currentTab.customerId !== fresh.partyConfirmedCustomerId) {
        const bound = await bindCounterKnownCustomer(fresh).catch(() => null);
        currentTab = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
        if (!bound || !currentTab || currentTab.customerId !== bound) {
          getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'slip.customerIdentity.counterCheck');
          await saveAsDraft([t('slip.customerIdentity.counterCheck')]);
          return false;
        }
      }
      const verifiedOther = counterVerifiedCustomerConflict(fresh, currentTab);
      if (verifiedOther != null) {
        if (!await markCounterVerifiedOther(verifiedOther, fresh.id)) return false;
        currentTab = useSlipTabStore.getState().getTab(tabId);
        if (!currentTab || currentTab.customerId !== verifiedOther || currentTab.counterResetAt !== saveResetAt) return false;
        saveSelectionEpoch = customerSelectionEpoch.current;
      }
      const resolution = parseIdentityResolution(fresh.identityResolution);
      if (!currentTab.customerId && (resolution?.outcome === 'ONE' || fresh.partyConfirmedCustomerId != null) && fresh.customerId) {
        let bound: number | null;
        try { bound = await bindCounterKnownCustomer(fresh); }
        catch { bound = null; }
        if (!bound) {
          getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'slip.customerIdentity.counterCheck');
          await saveAsDraft([t('slip.customerIdentity.counterCheck')]);
          return false;
        }
        currentTab = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
        if (!currentTab || currentTab.customerId !== bound) return false;
      } else if (!currentTab.customerId && counterIdentityNeedsDraft(fresh, currentTab, counterLegacyDeclinedRef.current === fresh.id)) {
        // 初めての客（NOT_FOUND）に「候補から選べ」と言わない —— 選べる人が居ないうえ、同じ車号の別人を選ばせる
        getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'counterIdentityDraft');
        await saveAsDraft([t(counterIdentityDraftMessageKey(fresh, counterLegacyDeclinedRef.current === fresh.id))]);
        return false;
      }
    }

    if (canSkipSave(currentTab)) return saveReachedSlip(currentTab);

    crumb('save.counter.checked', { tabId });
    // 送信対象行の判定は共通関数へ。保存応答の書き戻し(applySavedItems)が
    // 同じ判定で行を辿るので、ここだけ条件を変えると応答が別の行に書き込まれる。
    const validItems = currentTab.items.filter(isSubmittableItem);
    // 情報が揃っていなければ「下書き」として保存する（V18）。
    // 現場の入力順は 車が来る → 計量 → 値決め → 最後に取引先名 で、情報は後から揃う。
    // かつてはここで無言で return しており、揃うまで保存する術が無かった。
    // 下書きは伝票番号を消費せず、集計にも税理士報告にも一切現れない。
    const check = canSaveTab(currentTab);
    if (!check.ok) {
      getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'slip.missing.required');
      // MissingSaveField（'車号'|'顧客名'|'品目'|'品名'）は型＝値。判定はこの値で行い、表示だけ訳す
      await saveAsDraft(check.missing.map((m) =>
        m === '車号' ? t('slip.missing.plateNo') : m === '顧客名' ? t('slip.missing.customerName')
          : m === '品名' ? t('slip.missing.fieldProductName') : t('slip.missing.items')));
      return false;
    }
    // 🔴 新しい会社を作る前に同じ登録番号の既存客を探し、あれば明示的に選ばせる（下の自動登録の手前・BOARD #98 ⑤）
    if (!currentTab.customerId && currentTab.customerName && currentTab.plateNo
        && !(await registrationClear(newCustomerPayload(currentTab)))) return false;
    // 単価未入力の行は送らない（isSubmittableItem）。合計の横で言っているが、保存の瞬間にもう一度だけ言う
    const unpricedOnSave = countUnpricedItems(currentTab.items);
    if (unpricedOnSave > 0) {
      toast.warning(t('slip.note.unpricedRows', { count: String(unpricedOnSave) }), { duration: 8000 });
    }

    // 上限超過も確定はさせないが、下書きとしては受け取る（入力途中の数字で捨てさせない）
    const { weightOverflow, amountOverflow } = getSlipOverflow(currentTab);
    if (weightOverflow || amountOverflow) {
      if (weightOverflow) getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'slip.error.weightOverLimit'); else getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'slip.error.amountOverLimit');
      // 文言の上限は実際の閾値（999,999,999 ≒ 10億）に合わせる。旧文言「1億円」は
      // 閾値と一桁ずれており、1〜9.9億の伝票が何の警告も受けずに通っていた（F-11。
      // 挙動は変えない — 真に1億で切りたければ getOverflow の定数を変えること）。
      const overflowMessage = weightOverflow ? t('slip.error.weightOverLimit') : t('slip.error.amountOverLimit');
      markError(tabId, overflowMessage);
      await saveAsDraft(
        [weightOverflow ? t('slip.draft.missingWeightOverLimit') : t('slip.draft.missingAmountOverLimit')],
        { invalid: true, banner: overflowMessage },
      );
      return false;
    }

    // 新規顧客と一緒に登録番号を作る便では、形が違う番号のまま保存へ進ませない。
    // 進ませると `newCustomerPayload` が不正な番号を落とす（＝後端の 400 は踏まないが）
    // ので、**打った番号だけが無言で消えた顧客**ができる。ここで名乗って止める。
    if (!currentTab.customerId && !isPendingInvoiceValid(currentTab)) {
      if (!forced) {
        getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'slip.invoice.invalid');
        toast.error(t('slip.invoice.invalid'));
        setForcePrintBlocked(true); // 裁定 92: どの拦截にも強制印刷の出口
        return false;
      }
      // 強制印刷は止めない。不正な番号は newCustomerPayload が落とすので、無言で消さず一言出す
      toast.warning(t('slip.invoice.invalidForced'), { id: 'force-print-invoice' });
    }

    // 金額だけの調整行のうち、そのまま確定させたくないもの（品名なし / 販売伝票）。
    // handlePrint も handleExecuteActions も先頭で handleManualSave を通るので、
    // ここ 1 箇所で「印刷時に検査してほしい」(大王の要望)を満たせる。
    // ⚠️ validItems(isSubmittableItem で濾した後)を渡してはならない —
    // isSubmittableItem は品名必須なので、品名なしの調整行はここへ来る前に消え、
    // 「品名が要ります」が永久に出ないまま**画面の合計だけ -3,000 されて保存額はされない**
    // という食い違いが起きる。全行を渡す(行番号も画面の # 列と一致する)。
    const unreasonable = findUnreasonableItems(currentTab.items, currentTab.slipType);
    if (unreasonable.length > 0) {
      getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'slip.error.unreasonableItem');
      markError(tabId, unreasonable[0].reason);
      await saveAsDraft([unreasonable[0].reason], { invalid: true, banner: unreasonable[0].reason });
      return false;
    }

    // 続き伝票（BOARD #34）: 8 行を超えたら後端の切り方で枚へ分ける。1 枚目はこの下の既存の経路、
    // 2 枚目以降は saveContinuationSlips。🔴 切り方を取れなければ保存しない（7 行超の 1 枚は後端が断る）
    // 拆単中（✂ 伝票を分ける）は分け方が切り方。移し過ぎ・7 行超えのままは保存しない（分け方の画面に赤で出ている）
    const splitBlock = tabSplitIssues(currentTab)[0];
    if (splitBlock) {
      markError(tabId, splitBlock.kind === 'OVER' ? t('slip.error.splitOver') : t('slip.error.splitRowCap', { part: splitBlock.kind === 'ROW_CAP' ? splitBlock.part + 1 : 0 }));
      return false;
    }
    const splitSizes = tabSplitSizes(currentTab);
    let segments: ContinuationSegment[];
    try {
      segments = continuationSegments(currentTab.items, splitSizes ?? (needsContinuationPlan(currentTab.items)
        ? await fetchContinuationPlan(submittableRowIndexes(currentTab.items).length) : null));
    } catch (err) {
      markError(tabId, getApiErrorMessage(err, t('slip.error.saveFailed')));
      return false;
    }
    const multiSlip = segments.length > 1 || (currentTab.continuationSlips?.length ?? 0) > 0;
    const firstOwnItemIds: ReadonlySet<number> | null = multiSlip ? new Set(currentTab.savedItemIds ?? []) : null;
    // 1 枚だけの伝票は従来どおり。続き伝票ではその 1 枚が持つ明細 id だけ（別の 1 枚の明細を指さない）
    // 中身は utils/slipItemRequest（「保存して閉じる」と同じ 1 本）
    const toRequestItem = (it: SlipFormItem, own: ReadonlySet<number> | null): CreateSlipItemRequest =>
      toSlipItemRequest(it, currentTab, currentTab.savedSlipId && it.itemId && (!own || own.has(it.itemId)) ? it.itemId : undefined);
    const firstRows = multiSlip ? segments[0].rowIndexes.map(i => currentTab.items[i]) : validItems;

    // 後日払い: お支払予定日は伝票の日〜30 日後（後端 PayLaterRule と同じ範囲）。範囲外は保存させない
    let payLaterDue = currentTab.slipType !== 'SALE' && isPayLater(currentTab.paymentMethod)
      ? validatePayLaterDueDate(currentTab.transactionDate ?? jstToday(), currentTab.payLaterDueDate)
      : undefined;
    if (payLaterDue === null) {
      if (!forced) {
        getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'slip.footer.payLaterDueInvalid');
        markError(tabId, t('slip.footer.payLaterDueInvalid'));
        return false;
      }
      // 強制印刷は止めない（裁定 92）。範囲外の日は翌日へ直して<b>明示して送る</b> —— 送らないと、編集中の
      // 伝票では後端が既存の買掛の日を残し（keepDue）、画面の案内と違う日で印刷される
      payLaterDue = defaultPayLaterDueDate(currentTab.transactionDate ?? jstToday());
      updateFields(tabId, { payLaterDueDate: payLaterDue });
      toast.warning(t('slip.footer.payLaterDueForced'), { id: 'force-print-pay-later' });
    }

    // 大王 2026-10-12 A: 署名済みで選び直せない受付は「登録で保存」の控え。受付を名乗って保存し、署名は伝票へ結ぶ
    const registeredFallback = registeredFallbackForTab(fresh,currentTab);
    const profileChoice = registeredFallback ?? transactionProfileChoiceForTab(fresh,currentTab);
    const request: CreateSlipRequest = {
      customerId: currentTab.customerId,
      // G6（BOARD #35）: 受付を名乗る —— 証件で確かめた人と違う顧客なら後端が 409 で保存を断る
      counterSessionId: savedProfileId ?? counterSessionIdForSave(fresh, currentTab, collectedCounterSessionIdRef.current),
      // 強制印刷は受付に結び付けない（後端も受付の項目を捨てて FORCED_PRINT の控えを付ける）
      ...(forced ? { forcePrint: true } : {}),
      counterNameChoiceVersion: transactionProfileContext(fresh) ? undefined : transactionNameChoice(fresh)?.version,
      counterProfileChoiceRev: profileChoice?.choiceRev,
      counterAccountSelectionVersion: profileChoice?.accountSelectionVersion,
      counterVehicleVersion: profileChoice?.vehicleVersion,
      transactionAddress: profileChoice?.address.value ?? currentTab.transactionAddress,
      counterPcTabKey: hasSeparateVisitor(fresh) || transactionProfileContext(fresh) ? tabId : undefined,
      customerName: currentTab.customerName,
      // 名義（屋号／個人・V192〔仮番〕）。customerName は本人の名前のまま、紙の宛名だけ屋号。毎回送る（後端は毎回書く）
      ...slipNamePayload(currentTab),
      plateNo: currentTab.plateNo,
      region: '',  // region フィールド廃止、空文字送信
      // 🔴 空は `undefined` にしない。undefined は JSON から項目ごと消え、後端では
      //    「無指定＝知らない」になる。MyBatis Plus の既定戦略(NOT_NULL)が null を
      //    SET 句から落とすので、**一括クリアしても旧値がそのまま残る**（画面は消えた
      //    ように見え、再読込で戻ってくる）。空文字なら「消せ」として本当に届く。
      //    同じ操作で顧客マスタへ送っている値（doClearAllPlate の updatePlateDetails）も
      //    '' なので、控えだけが取り残されない。plateNo・remarks・region も同じ形。
      plateRegion: currentTab.pendingPlateRegion || '',
      plateClass: currentTab.pendingPlateClass || '',
      plateKana: currentTab.pendingPlateKana || '',
      operatorName: currentTab.operatorName,
      remarks: currentTab.remarks,
      // 取引区分は必ず明示送信する（M1）。省略すると後端は create では顧客フラグ、
      // update では既存値に落ちるため、画面で販売に切り替えた一回限りの取引が
      // 仕入のまま保存されてしまう。人が画面で見て確定した値をそのまま送る。
      slipType: currentTab.slipType || 'PURCHASE',
      // 客の種別（裁定 Q2/Q3）: 操作員が自分で選んだときだけ。販売は選ばせないので送らない
      customerKind: currentTab.slipType !== 'SALE' ? counterKindChoice(currentTab) ?? undefined : undefined,
      // 税率(V25): 販売で、かつ画面が明示値を持っているときだけ送る。
      // 常に送ると旧伝票(後端 tax_rate NULL = 内税で確定済み)を開いて保存し直した
      // だけで外税に化ける — 後端は「指定が来た＝この率にせよ」と解釈するため。
      // 既定値(10)を送信値に流用してはならないのはこの理由。
      ...(currentTab.slipType === 'SALE' && typeof currentTab.taxRate === 'number'
        ? { taxRate: currentTab.taxRate }
        : {}),
      // 整単の税別（2026-10-05）。旧混在の伝票は送らない —— 明細を触らない再保存だけ後端が原値で通す
      ...(saleTaxHeader(currentTab) ? { salePriceTaxMode: saleTaxHeader(currentTab) } : {}),
      // 情報未提供の差し引き（扣税・V103）。🔴 <b>押したか</b>だけを送る ——
      // 幾ら引くかは後端が取引日から決め直す（画面が計算した額を送ると、
      // 日付をまたいだ再保存で画面の古い割合が焼かれる）。
      ...(currentTab.applyTransitionalDeduction ? { applyTransitionalDeduction: true } : {}),
      ...(currentTab.notProvidedReason ? { notProvidedReason: currentTab.notProvidedReason } : {}),
      ...(currentTab.notProvidedNote ? { notProvidedNote: currentTab.notProvidedNote } : {}),
      // 支払方法: PURCHASE のみ送信（SALE は送信しない → 後端が CASH に固定する）
      ...(currentTab.slipType !== 'SALE'
        ? { paymentMethod: currentTab.paymentMethod || 'CASH' }
        : {}),
      // 選んだ日だけ送る（触っていなければ後端が新規は翌日・更新は据え置き）
      ...(payLaterDue && currentTab.payLaterDueDate ? { payLaterDueDate: payLaterDue } : {}),
      // 別収費用（裁定 138〔仮番〕）: 束の先頭の 1 枚だけに付ける。タブが一度も読んでいなければ送らない（後端は消さない）
      offSlipCharges: offSlipChargesForRequest(currentTab.offSlipCharges, currentTab.slipType),
      items: firstRows.map(it => toRequestItem(it, firstOwnItemIds)),
    };

    if (stoppedByCancel()) return false;
    crumb('save.validated', { tabId, slipId: currentTab.savedSlipId });
    const saveBusyOwner = {};
    saveBusyOwnerRef.current = saveBusyOwner;
    const releaseThisSaveBusy = () => {
      if (saveBusyOwnerRef.current !== saveBusyOwner) return false;
      saveBusyOwnerRef.current = null;
      markSaving(tabId, false);
    };
    markSaving(tabId, true);
    const submittedAll = useSlipTabStore.getState().tabs.find(t => t.id === tabId)?.items;
    // 続き伝票では 1 枚目の応答が書き戻すのは 1 枚目の行だけ（残りは saveContinuationSlips が枚ごとに）
    const submittedItems = multiSlip && submittedAll ? segments[0].rowIndexes.map(i => submittedAll[i]) : submittedAll;
    const firstRowIndexes = multiSlip ? segments[0].rowIndexes : undefined;
    let firstSaved: Slip | undefined;
    // 顧客の採番は request とタブへ反映される。保存後は正式伝票の宛先も固定する。
    const ownsSavedContext = () => canApplySavedCustomer(request.customerId)
      && (useSlipTabStore.getState().getTab(tabId)?.savedSlipId ?? null)
        === (firstSaved?.id ?? currentTab.savedSlipId ?? null);
    try {
      // 新規顧客の自動登録
      if (!currentTab.customerId && currentTab.customerName && currentTab.plateNo) {
        try {
          // ⚠️ 手で組まない。3か所（ここ・顧客登録ボタン・NewSlip の「保存して閉じる」）が
          //    同じ形を別々に書いていて、車牌詳細3項が NewSlip にだけ抜けていた（F-09）
          crumb('save.customer.create.begin', { tabId });
          const custRes = await customerApi.create(newCustomerPayload(currentTab));
          crumb('save.customer.create.end', { tabId });
          request.customerId = custRes.data.id;
          // L6: タブ状態にも書き戻す。書き戻さないと、保存が 400 で弾かれて
          // 再試行するたびに顧客を作り直し、同名同車号の行が積み上がっていた
          //（現在は唯一インデックスが2枚目を弾くが、その場合 customerId が空のまま
          //  伝票が保存され、顧客統計から消える）。
          // customerIsSalesPartner: false — 新規作成した顧客は必ず非買家。今回の request は
          // 既に画面の値で送信済みなので、ここは次回以降の保存の判定材料を残すだけ。
          // 「たったいま作った顧客」の証拠。預かった写しを黙って紐付けてよいのはこの場合だけ
          //（判断は `resolveIntakeAttach`。ここは材料を置くだけで、保存の経路は何も増やさない）
          const liveCustomerTab = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
          if (isCurrentCustomerRegistration(liveCustomerTab, currentTab)) {
            setJustRegisteredCustomerId(custRes.data.id);
            updateFields(tabId, {
              customerId: custRes.data.id,
              customerIsSalesPartner: false,
              customerHasSales: false,
              customerAddress: custRes.data.address ?? null,
              // 番号の持ち主が顧客へ移る（顧客登録ボタン側と同じ扱い）
              ...(liveCustomerTab?.pendingInvoiceRegistration === currentTab.pendingInvoiceRegistration ? {
                customerInvoiceRegistration: normalizeInvoiceRegistration(currentTab.pendingInvoiceRegistration ?? ''),
                customerInvoiceRegistrationStatus: custRes.data.invoiceRegistrationStatus ?? 'UNVERIFIED',
                customerInvoiceRegistrationVerifiedAt: custRes.data.invoiceRegistrationVerifiedAt ?? null,
                customerInvoiceRegistrationVerificationSource:
                  custRes.data.invoiceRegistrationVerificationSource ?? null,
                pendingInvoiceRegistration: '',
                pendingInvoiceRegistrationStatus: 'UNVERIFIED',
                pendingInvoiceRegistrationVerificationSource: 'MANUAL_ENTRY',
              } : {}),
            });
            setNewCustomerMode(false);
            /* 🔴 収下が先・新客の作成が後だった便。収下のときは顧客が無く申告の電話を書けなかったので、
               ここで<b>電話（申告の連絡先）だけ</b>補う（空欄だけ埋める・証件で別人と確かめた受付なら書かない）。
               本番 2026-09-25 13:50: 大王の初回来店で電話が主档へ入らず、2 回目に回填できなかった。
               ⚠️ 門ごと（applyCounterCollectedWrites）流し直さない —— ナンバーの書き戻しも再び走り、
               収下の後で操作員が直した地名・分類・かなを申告の値へ黙って戻して新客の主档へ入れる（#279 審査）。 */
            const collectedSession = collectedCounterSessionRef.current;
            if (!forced && collectedSession && counterCollectedWriteConflict(collectedSession,
              useSlipTabStore.getState().tabs.find((x) => x.id === tabId)) == null) {
              // 新客の電話補完が確定してから伝票を保存し、同じタブの未完了リクエストを重ねない。
              // 補完に失敗した場合の明示通知・後続の再試行は従来どおり残す。
              await applyCounterDeclaredFill(collectedSession.submittedJson, collectedSession.id);
              if (!canApplySavedCustomer(request.customerId)) {
                releaseThisSaveBusy();
                toast.error(t('slip.print.savedContextChanged')); return false;
              }
            }
          }
        } catch (error) {
          const match = await recoverSlipCustomer(currentTab, error, t('slip.customerIdentity.resolutionBlocked'));
          request.customerId = match.id;
          if (isCurrentCustomerRegistration(useSlipTabStore.getState().tabs.find(t => t.id === tabId), currentTab)) {
            updateFields(tabId, {
              customerId: match.id, customerIsSalesPartner: match.isSalesPartner === true, customerHasSales: match.hasSales === true,
              customerAddress: match.address ?? null,
              customerInvoiceRegistration: match.invoiceRegistration,
              customerInvoiceRegistrationStatus: match.invoiceRegistrationStatus,
              customerInvoiceRegistrationVerifiedAt: match.invoiceRegistrationVerifiedAt,
              customerInvoiceRegistrationVerificationSource: match.invoiceRegistrationVerificationSource,
              pendingInvoiceRegistration: '',
            });
          }
        }
      }

      // ActionPanel active → skip auto-notification (controlled by execute-actions)
      request.skipNotification = true;

      if (stoppedByCancel()) return false;
      if (currentTab.savedSlipId) {
        // 楽観ロック: 開いた時点のバージョンを送る。不一致なら後端が 409 を返す
        crumb('save.request.begin', { tabId, slipId: currentTab.savedSlipId });
        const res = await slipApi.update(currentTab.savedSlipId, {
          ...request,
          version: currentTab.savedSlipVersion ?? undefined,
        });
        if (!canApplySavedCustomer(res.data?.customerId ?? request.customerId)) {
          releaseThisSaveBusy();
          toast.error(t('slip.print.savedContextChanged')); return false;
        }
        // slipType / paymentMethod / version に加え、後端が確定した金額を画面へ書き戻す。
        // 書き戻さないと画面が古い額を出し続け、その額で現金が払われる。
        markSaved(tabId, currentTab.savedSlipId, currentTab.savedSlipNo!, {
          slipType: res.data?.slipType,
          paymentMethod: res.data?.paymentMethod,
          version: res.data?.version,
          items: res.data?.items,
          submittedItems,
          rowIndexes: firstRowIndexes,
          submittedHeader: { ...currentTab, customerId: request.customerId },
          totalAmount: res.data?.totalAmount,
          taxAmount: res.data?.taxAmount,
          counterPrintPage: counterPrintPageOf(res.data),
          // 差し引きの控え（扣税）。とくに deductionLockedAt —— 印刷後に小札を灰色にする
          ...savedDeductionSnapshot(res.data),
          // 後端が顧客既定で確定した税率を画面へ取り込む(V25)。無いと 8% の客でも画面は 10% のまま
          taxRate: res.data?.taxRate ?? undefined,
        });
        crumb('save.request.end', { tabId, slipId: currentTab.savedSlipId });
        firstSaved = res.data;
        // 強制印刷の控え（FORCED_PRINT）を画面へ —— 標签・伝票番号の横・右下の印はこれを読む
        if (forced) updateFields(tabId, { transactionProfileChoice: res.data?.transactionProfileChoice, isDirty: false });
        else startCounterLink(currentTab.savedSlipId);
        // 取引履歴から「編集」で来たときだけ、帰り道を toast に添える。
        // ⚠️ 勝手に飛ばさない —— 続けて直したい人が居る。押したときだけ戻る。
        // ⚠️ SlipForm は useNavigate を持たないので、ルーター外からの唯一の口を使う
        //    （utils/appNavigator。実物の BrowserRouter で画面が入れ替わることを固定済み）。
        // 判断は utils/slipReturnTo.ts の純関数。この画面は描画テストが薄いので、
        // 「帰り道が無いときに押しても何も起きない釦を出さない」を JSX に書かない。
        toast.success(
          t('slip.toast.updated', { no: currentTab.savedSlipNo ?? '' }),
          slipSavedToastOptions(currentTab.returnTo, t('slip.toast.backToHistory'), navigateApp),
        );
      } else {
        // M3: 冪等キー — このタブの初回保存で発行し、成功するまで同じ値で再送する。
        // 「サーバーは保存済み・ブラウザはエラー」の再送で2枚目の伝票番号を焼かないため。
        const requestKey = currentTab.clientRequestKey ?? newClientRequestKey();
        if (!currentTab.clientRequestKey) {
          updateFields(tabId, { clientRequestKey: requestKey });
        }
        crumb('save.request.begin', { tabId });
        // 元の下書き（待ち）を名乗る —— 別の PC が既に伝票にした／取った後なら後端が 409 で断る（A 審査 #1088 ②）
        const res = await slipApi.create({
          ...request, clientRequestKey: requestKey,
          ...(currentTab.serverDraftId ? { sourceDraftId: currentTab.serverDraftId, sourceHolderToken: currentTab.holderToken ?? undefined } : {}),
          // 外場の標签なら来場と結ぶ（この 1 枚目だけ・続きの伝票には付けない＝続きの自動作廃で来場を終わらせない・裁定 145〔仮番〕）
          ...(currentTab.fieldWork ? { fieldWorkId: currentTab.fieldWork.workId } : {}),
        });
        crumb('save.request.end', { tabId, slipId: res.data.id });
        // 伝票は今できた。下の「保存中に客が変わった」でも読数はこの 1 枚のもの。待たない・落ちても保存は成功のまま（宁可记错也不能挡营业）
        // 落ちたら黙って呑まない: 秤を使った伝票だけ一行で知らせる（toast＝浮き層・裁定 111）。判断は utils/scaleTake.slipTookFromScale
        const tookFromScale = slipTookFromScale(currentTab.items);
        const linkedSlipNo = res.data.slipNo;
        void scaleApi.linkSlip(currentTab.scaleRef ?? tabId, res.data.id).catch(() => {
          crumb('scale.link.failed', { tabId, slipId: res.data.id });
          if (tookFromScale) toast.warning(t('scale.linkSlipFailed', { no: linkedSlipNo ?? '' }), { duration: 10000 });
        });
        if (!canApplySavedCustomer(res.data?.customerId ?? request.customerId)) {
          const live = useSlipTabStore.getState().getTab(tabId);
          if (saveBusyOwnerRef.current === saveBusyOwner && live?.clientRequestKey === requestKey) {
            // 元客の保存に消費した key を、新客の保存へ流用しない（元単は履歴に残る）。
            updateFields(tabId, { clientRequestKey: undefined });
          }
          releaseThisSaveBusy();
          toast.error(t('slip.print.savedContextChanged')); return false;
        }
        firstSaved = res.data;
        markSaved(tabId, res.data.id, res.data.slipNo, {
          slipType: res.data?.slipType,
          paymentMethod: res.data?.paymentMethod,
          version: res.data?.version,
          items: res.data?.items,
          submittedItems,
          rowIndexes: firstRowIndexes,
          submittedHeader: { ...currentTab, customerId: request.customerId },
          totalAmount: res.data?.totalAmount,
          taxAmount: res.data?.taxAmount,
          counterPrintPage: counterPrintPageOf(res.data),
          // 差し引きの控え（扣税）。とくに deductionLockedAt —— 印刷後に小札を灰色にする
          ...savedDeductionSnapshot(res.data),
          // 後端が顧客既定で確定した税率を画面へ取り込む(V25)。無いと 8% の客でも画面は 10% のまま
          taxRate: res.data?.taxRate ?? undefined,
        });
        if (forced) updateFields(tabId, { transactionProfileChoice: res.data?.transactionProfileChoice, isDirty: false });
        else startCounterLink(res.data.id);
        toast.success(t('slip.toast.saved', { no: res.data.slipNo ?? '' }));
      }
      if (multiSlip && firstSaved) {
        const first = firstSaved;
        const ownsContinuation = () => canApplySavedCustomer(request.customerId)
          && useSlipTabStore.getState().getTab(tabId)?.savedSlipId === first.id
          && (first.version == null || useSlipTabStore.getState().getTab(tabId)?.savedSlipVersion === first.version);
        const requireContinuation = () => { if (!ownsContinuation()) throw new ContinuationContextChangedError(); };
        try {
          requireContinuation();
          const { items: _firstItems, offSlipCharges: _firstOnly, ...base } = request;
          const { saved, voided } = await saveContinuationSlips({
            items: submittedAll ?? currentTab.items,
            segments,
            existing: currentTab.continuationSlips ?? [],
            base,
            firstSlipId: first.id,
            toRequestItem,
            // 作廃の後に同じ n 枚目を作り直すとき、作廃した伝票へ引き当てないよう世代を混ぜる
            requestKey: seq => `c${first.id}-${seq}-${currentTab.continuationVoidCount ?? 0}`,
          }, {
            isCurrent: ownsContinuation,
            create: async req => (await slipApi.create(req)).data,
            update: async (id, req) => (await slipApi.update(id, req)).data,
            voidSlips: async ids => { await slipApi.batchVoid(ids, t('slip.continuation.voidReason'), currentTab.operatorName); },
            onSaved: (ref, sv) => { requireContinuation(); markContinuationSaved(tabId, ref, sv); },
          });
          requireContinuation();
          finishContinuation(tabId, segments.length, {
            totalAmount: first.totalAmount, taxAmount: first.taxAmount, deductionAmount: first.deductionAmount ?? 0,
            counterPrintPage: counterPrintPageOf(first),
          }, voided.length > 0);
          if (voided.length > 0) {
            toast.info(t('slip.continuation.voidedToast', { count: voided.length }));
          }
          if (saved.length > 0) {
            getPcTrace(pcTraceKeyRef.current)?.milestone('SPLIT_CONTINUED', { count: segments.length });
            toast.success(t('slip.continuation.savedToast', {
              nos: saved.map(r => r.slipNo).join('・'), count: segments.length,
            }));
            // 受付（iPad の署名）は 1 枚目の後に、2 枚目以降も同じ受付へ結ぶ（後端は追加で持つ）。
            // 印刷はこの待ちが終わってから PDF を取る（counterLinkPendingRef）。強制印刷は結ばない
            const prior = forced ? null : counterLinkPendingRef.current;
            const chain = (async () => {
              const firstOk = prior ? await prior.catch(() => false) : true;
              if (!ownsContinuation()) return false;
              let ok = firstOk;
              for (const r of saved) {
                if (forced) break;
                if (!ownsContinuation()) return false;
                ok = (await startCounterLink(r.slipId)) && ok;
                if (!ownsContinuation()) return false;
              }
              return ok;
            })();
            counterLinkPendingRef.current = chain;
            void chain.finally(() => {
              if (counterLinkPendingRef.current === chain) counterLinkPendingRef.current = null;
            });
          }
        } catch (err) {
          if (err instanceof ContinuationContextChangedError || !ownsContinuation()) return false;
          // 1 枚目は保存済み。残りが保存できていないので「未保存」を点けて、もう一度の保存で続きを作らせる
          updateFields(tabId, { isDirty: true });
          // G6（#324）: 証件で確かめた人と違う顧客で後端が断った —— 1 枚目と同じ案内へ。残りの枚は作らない（ここで止まる）
          const contVerifiedOther = counterIdentityMismatchVerifiedId(err);
          if (contVerifiedOther != null) {
            await markCounterVerifiedOther(contVerifiedOther);
            return false;
          }
          markError(tabId, err instanceof ContinuationPrintedError
            ? t('slip.continuation.printedCannotResplit', { nos: err.slipNos.join('・') })
            : getApiErrorMessage(err, t('slip.error.saveFailed')));
          return false;
        }
      }
      // 確定して伝票になったので、対になっていた下書きを片付ける（共通ヘルパー）。
      // 「保存して閉じる」(NewSlip) と同じ実装を通す — かつてここにベタ書きされていたため
      // 経路が増えたときに付け忘れられ、残った下書きから 2 枚目の伝票が切られていた。
      // 更新分岐にも掛けるのは、片付け漏れで savedSlipId と serverDraftId を
      // 両方持ってしまったタブをここで回収するため（下書きが無ければ何もしない）。
      if (!ownsSavedContext()) { releaseThisSaveBusy(); return false; }
      await discardServerDraft(tabId);
      if (!ownsSavedContext()) { releaseThisSaveBusy(); return false; }
      getPcTrace(pcTraceKeyRef.current)?.setContext({ slipId: firstSaved?.id, ...(firstSaved?.isTest ? { isTest: true } : {}) }); getPcTrace(pcTraceKeyRef.current)?.milestone('SAVED');
      const completedTab = useSlipTabStore.getState().getTab(tabId);
      // 送った後に取り消した: 伝票は届いて標签のもの。署名の無い紙を自動では出さず、続きは操作員がもう一度押す
      if (!forced && counterCancelStopsSave(cancelledReceiptsRef.current, saveReceiptId)) {
        getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'slip.save.savedThenCancelled');
        toast.warning(t('slip.save.savedThenCancelled', { no: completedTab?.savedSlipNo ?? '' }), { id: `save-stopped-by-cancel-${tabId}`, duration: 10000 });
        return false;
      }
      return saveReachedSlip(completedTab) && !completedTab?.isDirty;
    } catch (err) {
      // 遅い拒否で次の客をエラー表示や別人確認へ巻き込まない。
      if (!ownsSavedContext()) { releaseThisSaveBusy(); return false; }
      // G6: 後端が「証件で確かめた人と違う顧客」で断った —— 前端の HOLD と同じ案内（証件の人を名乗る）へ回す
      const saveVerifiedOther = counterIdentityMismatchVerifiedId(err);
      if (saveVerifiedOther != null) {
        crumb('save.error', { tabId });
        await markCounterVerifiedOther(saveVerifiedOther);
        return false;
      }
      // 待ちの伝票は別の PC が既に伝票にした／取った（後端 409）—— タブを読み取り専用にし、同じ 1 回目を二度刷らせない
      if (markMovedIfSo(tabId, err)) {
        crumb('save.error', { tabId });
        toast.error(movedTitle(tabId));
        return false;
      }
      // 後端の文言をそのまま出す（「正味重量が負です（品目1: 鉄くず）」「他の端末で更新されています」等）。
      // 409 でも自動リロードはしない — 未保存の入力を上書きしてしまうため
      crumb('save.error', { tabId });
      markError(tabId, err instanceof SlipCustomerResolutionError ? err.message : getApiErrorMessage(err, t('slip.error.saveFailed')));
      return false;
    } finally {
      // 続き票の遅い応答を捨てる出口も、この保存が持つbusyだけを解放する。
      releaseThisSaveBusy();
    }
    // 車牌 3 項目は **タブ状態(pendingPlate*)だけが正本**。かつて新規顧客用に
    // 別の useState を持っており、(a) 伝票本文は pendingPlate を、(b) 顧客作成は
    // そちらを読むという食い違いがあった（画面に車牌編集器が 2 つ並び、下だけ打つと
    // 顧客には車牌が付くのに伝票の控えは空、という状態で保存されていた）。
    // 一本化したので依存も要らない — currentTab は毎回 getState() で読み直すため
    // 凍りようがない（旧実装はここの依存漏れが即データ欠落になる形だった）。
    // linkCounterSignature は useCallback([]) で ref しか読まないので、
    // 依存に入れても再生成されない（入れないと eslint が「凍るかもしれない」と言い続ける）
    })();
    saveFlightRef.current = flight;
    void flight.then(() => { if (saveFlightRef.current === flight) saveFlightRef.current = null; },
      () => { if (saveFlightRef.current === flight) saveFlightRef.current = null; });
    return flight;
  }, [tabId, markSaving, markSaved, markError, updateFields, saveAsDraft, t, startCounterLink,
      markContinuationSaved, finishContinuation, syncTransactionProfile,loadTransactionProfile,savedProfileCurrent,counterNameWasCorrected,
      counterSession?.id, counterSession?.managementOnly, handleCounterCollected, bindCounterKnownCustomer, markCounterVerifiedOther, applyCounterDeclaredFill, registrationClear]);

  /**
   * 保存の入口。取引区分が「いま選ばれている客」と食い違っていれば
   * 大字大確認（SlipTypeConfirmDialog）を挟んでから performSave を呼ぶ。
   * 矛盾が無ければ即座に performSave する。
   *
   * <p>true は保存が完了し、現在の入力も保存済みの場合だけ。
   * 確認待ち・下書き・保存失敗・送信後の追加入力は false で印刷や実行を止める。
   * 中断の理由は performSave 内で toast/markError 済み。</p>
   *
   * <p>快照(customerIsSalesPartner)が無い伝票(既存伝票の編集・コピー・旧下書き)は
   * `saveTimeMismatch` が null を返すため検査そのものをスキップする —
   * 判定材料が無いまま誤検知するより、下流の事後侦测(misclassified/misfiled)に譲る。</p>
   *
   * <p>⚠️ `opts.resume` は「performSave の<b>代わり</b>」ではなく「performSave が
   * 終わった<b>後</b>にやること」。確認して呼び出し元(継続実行)へ戻すだけで
   * 保存そのものを飛ばすと、「確認したのに伝票が保存されていない」になる。</p>
   */
  const handleManualSave = useCallback(async (opts?: { resume?: () => void }): Promise<boolean> => {
    const plateInputBlocked = () => {
      // 強制印刷は止めない（performSave が一言出す）。普段はここで止まるので赤い釦もここで出す（裁定 92）
      if (forcePrintRef.current || !useSlipTabStore.getState().hasInvalidPlateEditor(tabId)) return false;
      getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'plateQuick.invalid');
      toast.error(t('plateQuick.invalid'));
      setForcePrintBlocked(true);
      return true;
    };
    if (plateInputBlocked()) return false;
    const currentTab = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
    // 🔴 戻り値は「伝票になったか」。下書きに回った（受付の身元が未確定など）なら false —— 印刷・実行を進めて
    // 「保存に失敗しました」と名乗らせない。止めた理由は保存側（下書きのトースト）が既に言っている（BOARD #13）
    const reachedSlip = () => saveReachedSlip(useSlipTabStore.getState().tabs.find(t => t.id === tabId));
    if (!currentTab || currentTab.saving) return false;
    if (canSkipSave(currentTab)) {
      if (currentCounterIdentitySessionId() && !isLockedVisualState(getVisualState(currentTab))) return performSave();
      return reachedSlip();
    }

    // 🔴 同名の確認は販売の大字確認より先（大字確認は選び直した後の客で判定する・裁定 227）
    if (canSaveTab(currentTab).ok) {
      const answer = await sameNameClear(currentTab);
      if (answer === 'back') return false;
    }
    const answeredTab = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
    if (!answeredTab || answeredTab.saving) return false;
    const mismatch = saveTimeMismatch(answeredTab);
    if (mismatch) {
      getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'slip.saveTimeMismatchConfirm');
      noteBackgroundAttention('needsAnswer'); // 裏のタブ（自動印刷）なら見えない窓で止まらず標签で知らせる
      setSlipTypeConfirm({
        mode: 'save',
        copy: buildSlipTypeConfirmCopy({
          mode: 'save', target: mismatch.actual, customerName: answeredTab.customerName,
        }, t),
        onConfirm: () => {
          setSlipTypeConfirm(null);
          setSaveConfirmResuming(true);
          void (async () => {
            if (plateInputBlocked()) return;
            const saved = await performSave();
            if (!saved || plateInputBlocked() || !reachedSlip()) return;
            opts?.resume?.();
          })().finally(() => setSaveConfirmResuming(false));
        },
      });
      return false;
    }

    const saved = await performSave();
    return !!saved && !plateInputBlocked() && reachedSlip();
  }, [tabId, performSave, sameNameClear, t, noteBackgroundAttention]);

  // Ctrl+S / Cmd+S → 手動保存（アクティブタブのみ。保存条件は handleManualSave 内でガード）
  useEffect(() => {
    if (!isActive) return;
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && !e.altKey && !e.shiftKey) {
        if (e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        const field = document.activeElement;
        if (field instanceof HTMLInputElement && formRootRef.current?.contains(field)) field.blur();
        if (isFieldReturned(useSlipTabStore.getState().getTab(tabId))) { getPcTrace(pcTraceKeyRef.current)?.block('SAVE', 'field.band.printBlocked'); toast.error(t('field.band.printBlocked')); return; }
        handleManualSave();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isActive, handleManualSave, tabId, t]);

  /**
   * Ctrl+Z で 1 手ずつ戻す / Ctrl+Shift+Z（Ctrl+Y）でやり直す。
   *
   * <p><b>入力欄の中でも奪う</b>（大王裁定）。ブラウザ既定のセル内 undo は失うが、
   * 操作員は Excel 出身で、Excel の Ctrl+Z は「そのセルの編集をまるごと取り消す」——
   * 合流済みの記録を単位に戻す本実装と挙動が一致する。
   * そもそも <code>doReset</code> はクリア後に車号欄へフォーカスを戻すので、
   * 「しまった」と思う瞬間はいつも入力欄の中。ここで既定に譲ると<b>一番使いたい瞬間に効かない</b>。</p>
   */
  useEffect(() => {
    if (!isActive) return;
    const handler = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      // IME 変換中は変換操作そのもの（handleCellKeyDown と同じ守り）
      if (e.isComposing || e.keyCode === 229) return;
      const k = e.key.toLowerCase();
      const isUndo = k === 'z' && !e.shiftKey;
      const isRedo = (k === 'z' && e.shiftKey) || k === 'y';
      if (!isUndo && !isRedo) return;
      // モーダルが出ている間は伝票を触らない。
      // ⚠️ 免許証コピーはここに居ない —— 第 2 便 2-B で<b>モーダルをやめた</b>ので、
      //    伝票の上に何も被さっていない（帯は行として流し込まれるだけ）。
      //    覆っていない物で伝票の操作を止めるのは、裁定「不耽误此时订单上的任何操作」に反する
      if (confirmDialog || slipTypeConfirm || tab?.showProductSelector != null
          || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      // ⚠️ 金額とダスト引kg は blur 確定のローカル下書きを持つ。
      //    捨てないと store を戻しても画面には古い値が残る。
      setAmountDraft(null);
      setDustKgDraft(null);
      const store = useSlipEditLogStore.getState();
      const done = isUndo ? store.undo(tabId) : store.redo(tabId);
      if (!done) {
        toast(isUndo ? t('slip.undo.nothingToUndo') : t('slip.undo.nothingToRedo'),
          { id: 'edit-log-nothing', duration: 2000 });
        return;
      }
      const { headline } = summarizeEdit(done, t);
      toast.success(isUndo ? t('slip.undo.undone', { headline }) : t('slip.undo.redone', { headline }),
        { id: 'edit-log-undo', duration: 2500 });
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isActive, tabId, confirmDialog, slipTypeConfirm, tab?.showProductSelector, t]);

  // =========== 印刷 (PDF方式) ===========


  const handlePrint = useCallback(async () => {
    const automatic = autoPrintInvocationRef.current;
    autoPrintInvocationRef.current = null;
    if (printInFlightRef.current) return;
    // 外場へ戻してある間は刷らない（強制印刷も・大王 10-18 Q1「先不能印，留取消出口」。出口は帯の「戻すを取り消す」）。
    // 取り消しが届かないときの赤い強制印刷（runFieldForcePrint・大王 10-19）だけ通す
    if (isFieldReturned(useSlipTabStore.getState().getTab(tabId)) && !fieldForceRef.current) { getPcTrace(pcTraceKeyRef.current)?.block('PRINT', 'field.band.printBlocked'); toast.error(t('field.band.printBlocked')); return; }
    // 外場で消された来場は刷らない（出口は帯の「この札を閉じる」・D 草稿 v5 ③）
    if (isFieldDeleted(useSlipTabStore.getState().getTab(tabId))) { getPcTrace(pcTraceKeyRef.current)?.block('PRINT', 'field.band.deletedBlocked'); toast.error(t('field.band.deletedBlocked')); return; }
    // 強制印刷（runForcePrint から）: 受付・署名の待ち・販売の署名結び付けを通さない
    const forced = forcePrintRef.current;
    if (!forced) setForcePrintBlocked(false);
    let initialTab = useSlipTabStore.getState().getTab(tabId);
    if (!initialTab) return;
    let targetCustomerId = initialTab.customerId;
    const targetResetAt = initialTab.counterResetAt;
    const targetReceipt = counterLatestSessionRef.current?.id ?? null;
    const targetSlipType = initialTab.slipType;
    let targetSelectionEpoch = customerSelectionEpoch.current;
    const targetReceiptId = currentCounterIdentitySessionId();
    let targetSlipId = initialTab.savedSlipId;
    let targetRevision: string | undefined;
    const ownsOrder = () => {
      const current = useSlipTabStore.getState().getTab(tabId);
      return customerSelectionEpoch.current === targetSelectionEpoch
        && current?.slipType === targetSlipType
        && (targetSlipType !== 'SALE' || (counterLatestSessionRef.current?.id ?? null) === targetReceipt)
        && currentCounterIdentitySessionId() === targetReceiptId
        && current?.customerId === targetCustomerId && current?.counterResetAt === targetResetAt
        && (!targetSlipId || current?.savedSlipId === targetSlipId)
        && (!targetRevision || currentDetailsRevisionRef.current === targetRevision);
    };
    // 自動（代理の PC）は裏のタブでも刷り切る（大王 11-08 卡答「走代理的电脑后台也打」）。人が押した印刷は従来どおり開いているタブだけ
    const stillCurrent = () => ownsOrder()
      && (automatic ? readAutoPrintEnabled() && currentDetailsRevisionRef.current === automatic.revision
        : useSlipTabStore.getState().activeTabId === tabId);
    const inBackground = () => useSlipTabStore.getState().activeTabId !== tabId;
    /** 裏のタブの自動印刷が「出た」か「赤にした」か。どちらでもなく終わったら finally で赤にする（黙って止めない） */
    let backgroundSettled = false;
    crumb('print.start', { tabId });
    getPcTrace(pcTraceKeyRef.current)?.milestone('PRINT_START');
    printInFlightRef.current = true;
    setPrintTransport(null);
    setPrintLoading(true);
    /** 代理へ送り始めた伝票（③ 紙が出たか分からないとき、この伝票の確認を開く） */
    let sentToAgent: { slipId: number; type: 'FIRST' | 'REPRINT' } | null = null;
    /** どの段で落ちたか（utils/printFailure）: PDF を取りに行く前は受付・署名の段＝強制印刷で越えられる */
    let failStage: PrintFailureStage = 'reception';
    try {
      let currentTab = useSlipTabStore.getState().getTab(tabId);
      if (!currentTab) return;
      if (!forced && !isLockedVisualState(getVisualState(currentTab))) {
        const sessionId = currentCounterIdentitySessionId();
        if (sessionId && !counterSessionDiscarded(sessionId)) {
          let fresh = await loadTransactionProfile(await getCounterSession(sessionId, PRINT_RECEPTION_TIMEOUT_MS),currentTab);
          if (!stillCurrent()) throw new AgentPrintError('contextChanged');
          counterLatestSessionRef.current = fresh;
          /* 🔴 本番 2026-10-14 No.101251: 新規の保存は通ったのに、保存直後のここで「订单姓名与地址」の控えが
             伝票版に合わず止まり、下書きへ落として「已保存的单据无法退回草稿」を出していた（2 回目の押下は
             保存の門の自動決定を通って刷れた）。保存の門をそのまま通す —— 決められれば決めて保存し直し、
             決められなければ門が正しい理由を出す。下書きへは落とさない（伝票はもう在る）。 */
          // 客が確認を終えた受付は一組が決まらなくても止めない（保存の門と同じ・大王 2026-10-14）
          if (counterDocumentChoiceBlocksSave(fresh, currentTab) && !counterProfileChoiceSavesWithFallback(fresh)) {
            if (!await handleManualSave()) return;
            if (!stillCurrent()) throw new AgentPrintError('contextChanged');
            currentTab = useSlipTabStore.getState().getTab(tabId);
            if (!currentTab) return;
            fresh = await loadTransactionProfile(await getCounterSession(sessionId, PRINT_RECEPTION_TIMEOUT_MS), currentTab);
            if (!stillCurrent()) throw new AgentPrintError('contextChanged');
            counterLatestSessionRef.current = fresh;
            if (counterDocumentChoiceBlocksSave(fresh, currentTab) && !counterProfileChoiceSavesWithFallback(fresh)) {
              getPcTrace(pcTraceKeyRef.current)?.block('PRINT', 'counterStrip.documentChoice.saveBlocked');
              markError(tabId, t('counterStrip.documentChoice.saveBlocked'));
              return;
            }
          }
          if (counterAutoCollect(fresh, currentTab) === 'COLLECT' || fresh.collectedAt) {
            const collected = fresh.collectedAt ? fresh : await counterCollectionRef.current(sessionId);
            await handleCounterCollected(collected);
            currentTab = useSlipTabStore.getState().getTab(tabId);
            if (!currentTab || currentTab.counterResetAt !== targetResetAt) throw new AgentPrintError('contextChanged');
            if (customerSelectionEpoch.current !== targetSelectionEpoch && customerSelectionEpoch.current !== counterTrustedSelectionEpochRef.current) throw new AgentPrintError('contextChanged');
            initialTab = currentTab;
            targetCustomerId = currentTab.customerId;
            targetSelectionEpoch = customerSelectionEpoch.current;
          }
        }
        if (refuseStrandedSignature()) return;
      }

      // ロック済み（印刷済・記帳済・作廃）では保存を試みない。
      //
      // <p>後端はロック済み伝票の更新を拒むので、ここで保存に入ると必ず 409 になり、
      // 画面上部に「記入済みの伝票は編集できません。先に出納帳の記録を取り消してください。」
      // という<b>印刷とは何の関係もない赤帯</b>が出る（実測 2026-08-14）。
      // 印刷自体は成功するので、赤帯だけが残って「失敗したのか？」と読める。</p>
      //
      // <p>しかも `isDirty` は人が編集しなくても立つ（登録顧客の伝票を開くと
      // 顧客名カナの自動取得が updateTabField を呼ぶ）。つまり「dirty なら保存」のままだと
      // <b>記帳済の再印刷のたびに赤帯が出続ける</b> — 本コミットで再印刷を日常経路に
      // した以上、ここは塞いでおく。</p>
      if (useSlipTabStore.getState().hasInvalidPlateEditor(tabId) ||
        (!canSkipSave(currentTab) && !isLockedVisualState(getVisualState(currentTab)))) {
        // 取引区分の確認待ちで止まったら、ここでは追わない（純粋な安全網 —
        // 実行フローでは Step 1 が既に保存済みで、通常ここへは dirty のまま来ない）。
        // 確認後はもう一度「印刷」を押してもらう。
        const proceeded = await handleManualSave();
        if (!proceeded) return;
      }

      const savedTab = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
      if (!savedTab?.savedSlipId) {
        getPcTrace(pcTraceKeyRef.current)?.block('PRINT', 'slip.print.unsavedCannotPrint');
        toast.error(t('slip.print.unsavedCannotPrint'));
        return;
      }

      const slipId = savedTab.savedSlipId;
      // 保存による顧客 ID の採番は正常。切客/クリアとは区別し、保存後の宛先を固定する。
      if (savedTab.counterResetAt !== targetResetAt
        || (initialTab.customerId != null && savedTab.customerId !== initialTab.customerId)
        || (initialTab.customerId == null && (savedTab.customerName !== initialTab.customerName
          || savedTab.plateNo !== initialTab.plateNo))) throw new AgentPrintError('contextChanged');
      targetCustomerId = savedTab.customerId;
      targetSlipId = slipId;
      targetRevision = currentDetailsRevisionRef.current;
      if (!stillCurrent()) throw new AgentPrintError('contextChanged');

      // 既に印刷済み/記帳済みの伝票 → スナップショットから再印刷（REPRINT）
      // 作廃も再印刷側。初回扱いだと後端が新しい印刷スナップショットを insert し、
      // 印刷履歴の上で「その日に初めて刷られた有効伝票」になる（判定は純関数側）
      const isReprint = isReprintStatus(savedTab.slipStatus);
      // 署名の結び付けが走っていれば、終わってから PDF を取る（署名の無い紙を出さない）。
      // 上限 5 秒で待ちを解く —— 結び付けが遅い・失敗しても印刷そのものは止めない。
      // 結び付けが<b>失敗して</b>終わったときも紙に署名は載らない —— 上限と同じく「再印刷」を言う（PR #289 査読 A）
      // 販売は収下を行わない。未保存/保存済どちらも印刷前に正式伝票へ結ぶ。
      if (!forced && savedTab.slipType === 'SALE' && !isReprint && counterLatestSessionRef.current?.mode === 'SALE') {
        for (const item of groupSlipsOfTab(savedTab)) {
          if (!stillCurrent()) return;
          // 失敗は共通の結び付け口が知らせる。販売表示の失敗では出紙を止めない。
          await linkCounterSignature(item.id);
          if (!stillCurrent()) return;
        }
        if (!stillCurrent()) return;
      }
      // 仕入は本次の署名掛接を再試行し、未完了なら出紙しない。
      const pendingLink = forced || savedTab.slipType === 'SALE' ? null : !isReprint && collectedCounterSessionRef.current?.signedAt
        ? startCounterLinkForGroup(groupSlipsOfTab(savedTab).map(slip => slip.id))
        : counterLinkPendingRef.current;
      if (pendingLink) {
        crumb('print.signature.wait.begin', { tabId, slipId });
        const waited = await awaitBounded(pendingLink, PRINT_WAIT_FOR_SIGNATURE_MS);
        const linked = waited === 'done' ? await pendingLink.catch(() => false) : undefined;
        crumb('print.signature.wait.end', { tabId, slipId });
        if (shouldWarnSignatureMissing(waited, linked)) {
          getPcTrace(pcTraceKeyRef.current)?.block('PRINT', 'slip.print.signatureNotLinkedYet');
          toast.error(t('slip.print.signatureNotLinkedYet'), { duration: 10000 });
          setForcePrintBlocked(true);
          return;
        }
      }
      crumb('print.pdf.begin', { tabId, slipId });
      failStage = 'output';
      // 続き伝票（BOARD #34）: 束を<b>1 つの PDF</b>で（1/2 → 2/2・印刷画面は 1 回）。確認は束でまとめて 1 回。
      // 🔴 1 枚ずつ printSlip を続けると Chrome が 2 回目の印刷画面を捨てて 2/2 が出ない（2026-09-27 本番）
      const group = groupSlipsOfTab(savedTab);
      printGroupRef.current = group;
      const requestKey = automatic?.requestKey;
      // 手動出紙の確認を閉じた後、同じ確認版を自動で補打してしまわない。
      // 回执がまだ返る前に人が刷った場合も、同じ版の後日の自動補打を抑える。
      const manualIdentity = !automatic
        ? printAttemptIdentity(group.map(g => g.id), currentDetailsRevisionRef.current) : null;
      if (manualIdentity) {
        const suppression = await claimAutoPrint(manualIdentity);
        if (suppression.kind === 'protectionUnavailable') toast.warning(t('slip.print.autoProtectionUnavailable'), { duration: 15000 });
        else if (suppression.kind === 'storageFailed') toast.warning(t('slip.print.autoAttemptSaveFailed'), { duration: 15000 });
      }
      // OFF の手動印刷は従来のブラウザ。既に送った job の確認だけは設定を切っても回復できる。
      const jobContext = JSON.stringify([group.map(g => g.id), targetCustomerId, targetResetAt, targetRevision, isReprint]);
      const jobKey = await autoPrintRequestKey(jobContext).catch(() => null);
      const remembered = agentPrintJobRef.current?.key === jobContext ? agentPrintJobRef.current.job
        : jobKey ? readAgentPrintJob(jobKey) : null;
      // 代理打印を止めている間（10-10・utils/agentPrintSwitch）は送りかけの控えも読まない —— いつも Chrome
      const existingJob = AGENT_PRINT_AVAILABLE && remembered && remembered.status !== 'FAILED' && remembered.status !== 'EXPIRED'
        ? remembered : undefined;
      if (!stillCurrent()) throw new AgentPrintError('contextChanged');
      // 🔴 裏のタブから Chrome の印刷画面を出さない —— 今操作している伝票の上に印刷の窓が被さる。紙は出さず標签を赤に
      const browserPrint = () => automatic && inBackground()
        ? Promise.reject(new AgentPrintError('notSent'))
        : printSlipGroup(slipId, { reprint: isReprint });
      const onRoute = (route: 'agent' | 'browser') => {
        if (!ownsOrder()) return;
        setPrintTransport(route);
        // 🔴 Chrome で刷るのが普段の形なら何も言わない（大王 10-10「总有…消息弹出来，烦死人了」）。
        //    言うのは代理が ON なのに Chrome へ落ちたとき（＝本当の降格）だけ
        if (route === 'browser' && (!readAutoPrintEnabled() || (automatic && inBackground()))) return;
        toast.info(t(route === 'agent' ? (existingJob ? 'slip.print.agentRecovering' : 'slip.print.agentSending') : 'slip.print.browserFallback'),
          { duration: 10000 });
      };
      let result: { route: 'agent' | 'browser'; slipIds: number[] };
      if (!readAutoPrintEnabled() && !existingJob) {
        onRoute('browser');
        result = { route: 'browser', slipIds: await browserPrint() };
      } else {
        sentToAgent = { slipId, type: isReprint ? 'REPRINT' : 'FIRST' };
        result = await printViaAgent(slipId, {
          reprint: isReprint, requestKey, expectedDetailsRevision: automatic?.revision,
          isCurrent: stillCurrent, browserPrint, onRoute, existingJob,
          onJob: (job) => {
            agentPrintJobRef.current = { key: jobContext, job };
            if (jobKey) saveAgentPrintJob(jobKey, job);
          },
        });
      }
      // 別タブへ移っても原単の確認を維持する。切客/クリア/内容変更には紐付けない。
      if (!ownsOrder()) return;
      if (result.route === 'agent' && (result.slipIds.length !== group.length
        || group.some(g => !result.slipIds.includes(g.id)))) {
        // 代理が別の束を刷ったと言っている: この束の「印刷成功」を押させない（③の選択画面にも載せない）
        sentToAgent = null;
        throw new AgentPrintError('unknownResult');
      }
      crumb('print.pdf.end', { tabId, slipId });
      // 裏のタブで出た: 右下に一言＋標签に打勾。「印刷できた？」の確認は表へ戻った時に出る（isActive の門のまま）
      if (automatic && inBackground()) {
        toast.success(t('slip.print.background.printed', { who: backgroundPrintWho() }), { duration: 8000 });
        usePrintCueStore.getState().setBackgroundPrint(tabId, 'printed');
        backgroundSettled = true;
      }
      printConfirmOwnershipRef.current = ownsOrder;
      setPrintUncertain(null);
      setPrintConfirmType(isReprint ? 'REPRINT' : 'FIRST');
      setPrintConfirmSlipId(slipId);
      notePrintSentRef.current();
    } catch (err) {
      crumb('print.error', { tabId });
      if (agentPrintOutcomeUnknown(err) && sentToAgent && ownsOrder()) {
        // ③ 紙が出たか分からない: 自動では刷り直さない（出ていれば二重）。確認の画面で人に選ばせる
        printConfirmOwnershipRef.current = ownsOrder;
        setPrintUncertain({ slipId: sentToAgent.slipId, detail: err.detail ?? null });
        setPrintConfirmType(sentToAgent.type);
        setPrintConfirmSlipId(sentToAgent.slipId);
        notePrintSentRef.current();
        // 裏のタブ: 「刷れなかった」ではなく「出たか分からない」と言う（出ていれば刷り直すと二重）
        if (automatic && inBackground()) { noteBackgroundAttention('unknown'); backgroundSettled = true; }
      } else {
        // 段と原因で文と出口を決める（utils/printFailure・/evolve 段 1 A1/A5）。受付の段で落ちたら赤い強制印刷を出す（裁定 92）
        const notice = printFailureNotice(err, { stage: failStage, forced }, t);
        getPcTrace(pcTraceKeyRef.current)?.block('PRINT', notice.traceKey);
        if (automatic && inBackground() && ownsOrder()) {
          // 裏のタブで刷れなかった: どの伝票かを言い、標签を赤に（押して開けば印刷釦でいつもどおり刷り直せる）
          toast.error(`${t('slip.print.background.failed', { who: backgroundPrintWho() })} ${notice.text}`, { duration: 20000 });
          usePrintCueStore.getState().setBackgroundPrint(tabId, 'failed');
          backgroundSettled = true;
        } else {
          toast.error(notice.text, { duration: 15000 });
          if (notice.offerForce && ownsOrder()) setForcePrintBlocked(true);
        }
      }
    } finally {
      printInFlightRef.current = false;
      setPrintLoading(false);
      if (automatic && !backgroundSettled && ownsOrder() && inBackground()) noteBackgroundPrintFailed();
    }
  }, [tabId, handleManualSave, markError, t, refuseStrandedSignature, counterSessionDiscarded, handleCounterCollected, startCounterLinkForGroup, linkCounterSignature, loadTransactionProfile, backgroundPrintWho, noteBackgroundPrintFailed, noteBackgroundAttention]);

  /**
   * 🔴 署名なしで強制印刷（大王 2026-10-14「如果因为不知道什么原因不让打印，你得让我强制打印不带签字的…绝对强制，别再挡营业」）。
   *
   * <p>画面の内容のまま保存（forcePrint）→ いつもの印刷 →「印刷できた？」→ 出納帳、の順はそのまま。
   * 受付・署名・表示資料・認人の門は前端も後端も通さない。紙の署名欄は空白のまま（③）。
   * 客がまだ OCR の画面にいる受付は、刷り終えてから終わらせる（署名済みの履歴は後端が残す）。主档には触らない。</p>
   */
  const runForcePrint = useCallback(async () => {
    if (forcePrintRunningRef.current) return;
    // 車番・顧客名が空なら刷らない（釦は灰色・後端も断る）—— 押した瞬間に消されていた場合の二の矢
    if (forcePrintNeedsInput(useSlipTabStore.getState().getTab(tabId))) return;
    forcePrintRunningRef.current = true;
    crumb('print.forced.begin', { tabId });
    try {
      // 認人の窓を閉じた直後は、止められた方の保存・印刷がまだ畳み終わっていない —— 終わるまで待ってから始める
      if (saveFlightRef.current) await saveFlightRef.current.catch(() => false);
      for (let i = 0; i < 40 && printInFlightRef.current; i++) await new Promise(r => setTimeout(r, 50));
      // 🔴 黙って戻らない（/evolve 段 1 A3）: 前の印刷がまだ走っている。要求には上限（utils/printFailure）があるので待てば戻る
      if (printInFlightRef.current) { toast.info(t('slip.print.forceBusy'), { duration: 8000 }); return; }
      const sessionId = currentCounterIdentitySessionId() ?? counterLatestSessionRef.current?.id ?? null;
      forcePrintRef.current = true;
      setForcePrintBlocked(false);
      clearError(tabId);
      // 保存を省かせない（済みの伝票にも FORCED_PRINT の印を付けるため必ず送る）—— 未編集でも「要保存」にして通常の保存の門へ入れる
      updateFields(tabId, { isDirty: true });
      if (!await performSave()) return;
      await handlePrint();
      if (sessionId && isForcedPrintTab(useSlipTabStore.getState().getTab(tabId))) {
        void getCounterSession(sessionId)
          .then(session => receptionToEndAfterForcedPrint(session) ? cancelCounterSession(sessionId, 'FORCED_PRINT') : undefined)
          .catch(() => { /* 受付の後始末に失敗しても印刷は済んでいる —— 受付は時間切れで終わる */ });
      }
    } finally {
      forcePrintRef.current = false;
      forcePrintRunningRef.current = false;
      crumb('print.forced.end', { tabId });
    }
  }, [tabId, performSave, handlePrint, clearError, updateFields, t]);

  /**
   * 外場へ戻してあるのに「戻すを取り消す」が届かないときの「署名なしで強制印刷」（D 草稿 v2 b〜c・大王 10-19 問答卡）。
   * 中身は裁定 92 の強制印刷と同じ（画面の今の数字＝戻す前の値で保存→印刷→「印刷できた？」→出納帳）。戻しの門だけ通す。
   * 外場は印刷済みの記録（mark-printed に fieldWorkId）で後端が閉じる —— PC が外場の鍵を失っていても届く
   */
  const runFieldForcePrint = useCallback(async () => {
    const current = useSlipTabStore.getState().getTab(tabId);
    if (!isFieldReturned(current)) return;
    // もう刷った（印刷済みの記録だけが届いていない）—— 2 枚目は刷らない。出口は「印刷済みを送り直す」
    if (fieldForcedMarkUnsent(current)) return;
    // 保存の直前に、この PC が取り込んでいた外場の位置を控える —— 外場はこれより後の直しだけを「伝票に入っていない」と数える（T 実測 10-19 A）。
    // 保存より少し前に控えるので、ずれるときは外場が多めに数える側（入ったのに「入っていない」）へ倒れる。
    // 手を入れた欄に外場の値を当てていない（conflicts）ときは位置を添えない（全部数える・Codex P1 #980）
    useSlipTabStore.getState().patchFieldWork(tabId, { forcedSeen: fieldForcedSeenOf(current!.fieldWork!) });
    fieldForceRef.current = true;
    try { await runForcePrint(); } finally { fieldForceRef.current = false; }
  }, [tabId, runForcePrint]);

  /**
   * 印刷済みが付いた後の流れ（売り＝売鉄記録の確認／後日払い＝何もしない／記帳を切った＝何もしない／それ以外＝出納帳の確認）。
   * 「印刷できた」からも、戻し中の強制印刷で印刷済みが届かず後から「送り直す」が通ったときからも、同じ判断で続ける
   * （送り直しの後に記帳の確認が出ず、出納帳が黙って抜けた・Codex P1 #970）
   */
  type PrintFollowUp = { slipId: number; printedGroup: GroupSlip[]; wantLedger: boolean | null; wantSaleRecord: boolean | null };
  const openPrintFollowUp = useCallback(({ slipId, printedGroup, wantLedger, wantSaleRecord }: PrintFollowUp) => {
    const savedTab = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
    const no = savedTab?.savedSlipNo ?? '';

    // ── 売り伝票（V48）──
    // かつては「記帳ダイアログは出さない（売りは金が後から入るので確認すべき瞬間が無い）」
    // としていたが、大王の裁定（2026-09-01）で出納帳記入と<b>対称</b>に確認を挟む形へ変更:
    // 計上した瞬間に売掛金（買主への請求・回収の対象）が発生する＝黙って通す操作ではない。
    // 実行オプションで計上を切っていた（wantSaleRecord === false）ときだけ従来どおり無確認。
    if (isSaleSlipType(savedTab?.slipType)) {
      if (wantSaleRecord === false) {
        toast.success(t('slip.print.doneWithoutSaleRecord', { no, action: t('slip.action.saleRecord') }));
        return;
      }
      toast.success(t('slip.print.printed', { no }));
      setSaleRecordConfirmSlip({ id: slipId, no: savedTab?.savedSlipNo ?? null,
        ...(printedGroup.length > 1 ? { group: printedGroup } : {}) });
      return;
    }

    // 後日払い: 今日は現金を渡さないので出納帳へは入れない。支払った日に「未払い一覧」の支払うで入る
    if (isPayLater(savedTab?.paymentMethod)) {
      toast.success(t('slip.print.payLaterPrinted', { no }));
      return;
    }

    // 記帳を切って実行した → 紙だけ出して終わる。印刷済みのまま出納帳には載せない。
    // （null = 意思の控えが無い想定外の初回印刷 → 安全側で従来どおり確認を出す）
    if (wantLedger === false) {
      toast.success(t('slip.toast.printedNoLedger', { no }));
      return;
    }

    setLedgerConfirmSlip({ id: slipId, no: savedTab?.savedSlipNo ?? null,
      ...(printedGroup.length > 1 ? { group: printedGroup, groupTotal: savedTab?.totalAmount } : {}),
    });
  }, [tabId, t]);
  /** 戻し中の強制印刷で印刷済みが届かなかったときの「紙の後の流れ」の控え（送り直しが通ったら続ける） */
  const forcedFollowUpRef = useRef<PrintFollowUp | null>(null);

  /**
   * 戻し中に強制印刷した後、伝票の「印刷済み」が後端へ届かなかったときの出口（T 実測 10-19 C）。
   * 紙は刷らない —— 印刷済みの記録（mark-printed・外場の作業も閉じる）だけを送り直す。続きの枚もまだなら一緒に
   */
  const fieldMarkRetryingRef = useRef(false);
  const retryFieldForcedMark = useCallback(async () => {
    const current = useSlipTabStore.getState().getTab(tabId);
    if (!fieldForcedMarkUnsent(current) || !current?.savedSlipId || fieldMarkRetryingRef.current) return;
    const field = current.fieldWork!;
    fieldMarkRetryingRef.current = true;
    try {
      const res = await slipApi.markPrinted(current.savedSlipId, undefined, field.workId, field.forcedSeen);
      syncVersion(tabId, res.data?.version);
      if (res.data?.paymentMethod) updateFields(tabId, { paymentMethod: res.data.paymentMethod, isDirty: current.isDirty ?? false });
      for (const c of (current.continuationSlips ?? []).filter(x => x.status === 'SAVED')) {
        const r2 = await slipApi.markPrinted(c.slipId);
        setContinuationStatus(tabId, c.slipId, r2.data?.status ?? 'PRINTED', r2.data?.version);
      }
      useSlipTabStore.getState().patchFieldWork(tabId,
        forcedWhileReturnedPatch(field.forcedWhileReturnedAt!, field.forcedWhileReturnedBy ?? null, res.data?.fieldPrintMark));
      setSlipStatus(tabId, 'PRINTED');
      void notifyFieldPrinted(tabId).catch(() => undefined);
      if (isSaleSlipType(res.data?.slipType ?? current.slipType)) {
        setSaleRecordState(tabId, res.data?.saleConfirmedAt ? 'confirmed' : 'unconfirmed');
      }
      toast.success(t('field.band.markRetried', { no: current.savedSlipNo ?? '' }));
      // 刷ったときの意思（記帳を切ったか等）で紙の後の流れを続ける。控えが無い（画面を開き直した）なら安全側＝確認を出す
      const kept = forcedFollowUpRef.current?.slipId === current.savedSlipId ? forcedFollowUpRef.current : null;
      forcedFollowUpRef.current = null;
      openPrintFollowUp(kept ?? {
        slipId: current.savedSlipId,
        printedGroup: [{ id: current.savedSlipId, no: current.savedSlipNo ?? null, seq: 1 },
          ...(current.continuationSlips ?? []).map(c => ({ id: c.slipId, no: c.slipNo, seq: c.seq }))],
        wantLedger: null, wantSaleRecord: null,
      });
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('field.band.markUnsentToast')));
    } finally {
      fieldMarkRetryingRef.current = false;
    }
  }, [tabId, syncVersion, updateFields, setContinuationStatus, setSlipStatus, setSaleRecordState, t, openPrintFollowUp]);

  // 印刷成功確認 → 印刷済みマーク → 記帳確認。**支払区分ダイアログは経由しない**
  const handlePrintConfirmSuccess = useCallback(async () => {
    if (!printConfirmSlipId) return;
    if (!printConfirmOwnershipRef.current?.()) {
      toast.error(t('slip.print.agent.contextChanged')); return;
    }
    // 記録だけの送り直し（A4）: 紙はもう出て SUCCESS も報告済み —— 控えの意思と束で記録だけ送る
    const markRetry = markRetryFor(printMarkRetryRef.current, printConfirmSlipId);
    // 「実行」で記帳を切っていたか。**読んだら消す** — 残すと次の単独印刷へ漏れる。
    // 再印刷（失敗→やり直し）は Fail 側で消さないので、同じ意思が引き継がれる。
    const wantLedger = markRetry ? markRetry.wantLedger : pendingLedgerRef.current;
    const wantSaleRecord = markRetry ? markRetry.wantSaleRecord : pendingSaleRecordRef.current;
    pendingLedgerRef.current = null;
    pendingSaleRecordRef.current = null;
    const printedGroup = markRetry ? markRetry.printedGroup
      : printGroupRef.current.length > 0 ? printGroupRef.current
      : [{ id: printConfirmSlipId, no: null, seq: 1 }];
    if (!markRetry) {
      for (const g of printedGroup) {
        slipApi.printResult(g.id, { result: 'SUCCESS', printType: printConfirmType })
          .catch(() => toast.error(t('slip.print.resultRecordFailed')));
      }
    }

    // もともとロック済みの伝票の再印刷は紙の再出力だけで完了する。
    // printConfirmType だけでは判定しない — 初回印刷の失敗後に再試行した紙も
    // 物理的には REPRINT だが、伝票はまだ SAVED なので業務確定が必要。
    // ここから先へ通すと PRINTED の売り伝票は
    // confirm-sale まで進み、明示した「売鉄記録へ記入」と別の印刷ボタンが
    // 意図せず同じ業務操作になる。買いも同様に記帳確認を開かない。
    const currentTabBeforeFinalize = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
    if (isReprintStatus(currentTabBeforeFinalize?.slipStatus)) {
      // 束の再印刷で、まだ印刷済みでない続きの枚（本番 JW-100109: 1/2 だけ刷れて 2/2 が出なかった）は
      // 今回初めて紙が出た —— 印刷済みを付ける（支払区分は渡さない。1 枚目と同じ扱い）
      for (const ref of (currentTabBeforeFinalize?.continuationSlips ?? []).filter(r => !isReprintStatus(r.status))) {
        try {
          const r2 = await slipApi.markPrinted(ref.slipId);
          setContinuationStatus(tabId, ref.slipId, r2.data?.status ?? 'PRINTED', r2.data?.version);
        } catch (err) {
          toast.error(getApiErrorMessage(err, t('slip.print.markPrintedFailed')));
        }
      }
      setPrintConfirmSlipId(null);
      return;
    }

    // 記帳済みの伝票を刷り直しただけなら、ここで終わり。
    //
    // <p>この分岐が無いと「支払区分 → PRINTED を立てる → 記帳ダイアログ」の鎖へ
    // 無条件に入り、記帳済みの伝票で次の 3 つが起きる（実測 2026-08-14、JW-90033）:
    //   1. 決め直すものが無いのに支払区分ダイアログが出る
    //      （後端 mirrorPaymentTypeToMethod は記帳済みなら黙って拒否するので、
    //        何を押しても支払方法は変わらない = 完全に無意味な一手）
    //   2. 支払区分の確定処理が無条件に `setSlipStatus('PRINTED')` するため、
    //      DB は LEDGER_CONFIRMED のままなのに**タブだけ「印刷済」に降格**する。
    //      しかも下書きへ永続化されるのでリロードしても直らない。
    //      その結果「この取引を取消」ボタン（LEDGER_CONFIRMED でしか描かない）が
    //      画面から消え、取消す手段が無くなる
    //   3. 続けて記帳ダイアログが開き「既に出納帳に記録されています」で必ず失敗する
    //
    // <p>この鎖自体は以前から在ったが、「記帳済みの伝票を刷り直す」導線が
    // 実質存在しなかったので表に出ていなかった。スナップショット不在でも
    // 印刷できるようにした（本コミット）ことで、ここが日常経路になる。</p>
    if (tab?.slipStatus === 'LEDGER_CONFIRMED') {
      setPrintConfirmSlipId(null);
      return;
    }

    const slipId = printConfirmSlipId;
    setPrintConfirmSlipId(null);
    setPrintMarkRetry(null);

    // ── 支払区分ダイアログを撤去した（大王の裁定 2026-08-09）──
    //
    // 支払方法は開単の主入力で明示選択し、保存済みの値を印刷時に再選択させない。
    // 顧客を選んでも現在の支払方法は変えず、新規仕入は現金から始める。
    //
    // <p>撤去は安全側でもある: `markPrinted` に `paymentType` を渡さなければ
    // 後端の `mirrorPaymentTypeToMethod` は即 return するので、
    // <b>誤タップで月結が現金に落ちる唯一の経路が消える</b>。
    // かつてその事故を「既定選択のハイライト」で抑えていたが、
    // 押させなければ抑える必要そのものが無い。</p>
    //
    // <p>例外（打ってから月結と分かった）は取引履歴の詳細から
    // <b>紙を出さずに</b>変更できるようにした（「支払方法を変更」）。</p>
    // 戻してあるまま刷った（取り消しが届かないときの強制印刷）なら、外場もこの印刷で閉じる（後端が戻しを PRINTED で終える）
    const forcedField = isFieldReturned(currentTabBeforeFinalize) ? currentTabBeforeFinalize!.fieldWork! : null;
    // 帯の時刻は備考の「署名なしで強制印刷しました（HH:MM）」と同じ —— 後端が保存で書いた強制印刷の時刻（T 実測 10-19 D）
    const forcedAt = forcedPrintAtMs(useSlipTabStore.getState().getTab(tabId)) ?? Date.now();
    try {
      const printField = fieldWorkToMarkOnPrint(currentTabBeforeFinalize);
      const res = printField
        ? await slipApi.markPrinted(slipId, undefined, printField.workId, printField.seen, PRINT_MARK_TIMEOUT_MS)
        : await slipApi.markPrinted(slipId, undefined, undefined, undefined, PRINT_MARK_TIMEOUT_MS);
      syncVersion(tabId, res.data?.version);
      // 後端が確定した支払方法をタブへ書き戻す。書き戻さないと
      // 「編集に戻す→保存」でタブの古い値が再送される
      const isDirtyBeforePrintSync = useSlipTabStore.getState().tabs
        .find(t => t.id === tabId)?.isDirty ?? false;
      if (res.data?.paymentMethod) {
        updateFields(tabId, { paymentMethod: res.data.paymentMethod, isDirty: isDirtyBeforePrintSync });
      }
      // 続きの枚も印刷済みにする（1 枚目と同じ扱い。束の途中で失敗したら記帳へは進まない）
      for (const g of printedGroup.filter(x => x.seq > 1)) {
        const r2 = await slipApi.markPrinted(g.id, undefined, undefined, undefined, PRINT_MARK_TIMEOUT_MS);
        setContinuationStatus(tabId, g.id, r2.data?.status ?? 'PRINTED', r2.data?.version);
      }
      if (forcedField) {
        useSlipTabStore.getState().patchFieldWork(tabId,
          forcedWhileReturnedPatch(forcedAt, useAuthStore.getState().operatorName, res.data?.fieldPrintMark));
      }
      setSlipStatus(tabId, 'PRINTED');
      getPcTrace(pcTraceKeyRef.current)?.milestone('PRINT_END'); getPcTrace(pcTraceKeyRef.current)?.endTrace('PRINTED');
      // 外場の作業を「印刷済み」に（外場のタブを閉じる）。印刷の流れは待たせない・落ちたら useFieldOrderTabs が取り直す
      // （戻し中の強制印刷で後端が閉じられなかった分も、ここと取り直しが伝える）
      void notifyFieldPrinted(tabId).catch(() => undefined);
      if (isSaleSlipType(res.data?.slipType ?? tab?.slipType)) {
        setSaleRecordState(tabId, res.data?.saleConfirmedAt ? 'confirmed' : 'unconfirmed');
      }
    } catch (err) {
      // 戻し中の強制印刷: 紙はもう出ている。控えを残して赤い釦を引っ込め、帯の「印刷済みを送り直す」だけにする
      // （残さないと赤い釦がまた押せて 2 枚目が刷れた・T 実測 10-19 C）
      if (forcedField) {
        // 紙の後の流れ（出納帳／売鉄記録の確認）は「印刷済みを送り直す」が通った後に続ける（Codex P1 #970）
        forcedFollowUpRef.current = { slipId, printedGroup, wantLedger, wantSaleRecord };
        useSlipTabStore.getState().patchFieldWork(tabId, forcedWhileReturnedPatch(forcedAt, useAuthStore.getState().operatorName));
        toast.error(getApiErrorMessage(err, t('field.band.markUnsentToast')));
        return;
      }
      // マーク失敗を握りつぶさない — 記帳へは進まない。
      // 🔴 紙はもう出ている: 同じ窓を「記録を送り直す」で開き直す（「印刷」を押させると紙がもう 1 枚出た・A4）。
      //    送り直しは mark-printed だけ（印刷済みへもう一度送っても後端は何も変えない）。別の客へ移っていたら窓は出さず文だけ
      const reason = markFailureReason(err, t);
      getPcTrace(pcTraceKeyRef.current)?.block('PRINT', 'print.fail.mark');
      if (printConfirmOwnershipRef.current?.()) {
        setPrintMarkRetry({ slipId, printedGroup, wantLedger, wantSaleRecord, reason });
        setPrintConfirmSlipId(slipId);
      } else {
        toast.error(t('slip.print.markRetry.lost', { reason }), { duration: 15000 });
      }
      return;
    }

    openPrintFollowUp({ slipId, printedGroup, wantLedger, wantSaleRecord });
  }, [
    printConfirmSlipId, printConfirmType, tab?.slipStatus, tab?.slipType, tabId,
    setSlipStatus, setSaleRecordState, syncVersion, updateFields, t, setContinuationStatus, openPrintFollowUp, setPrintMarkRetry,
  ]);


  // 印刷失敗 → FAILED 報告 + スナップショットから再印刷
  /** 「もう一度印刷」（via='agent'：この PC が自動印刷 ON なら代理）／「ブラウザーで印刷」（via='browser'：代理を使わない） */
  const handlePrintConfirmFail = useCallback(async (via: 'agent' | 'browser' = 'agent') => {
    if (printInFlightRef.current) return;
    // 印刷に失敗した → 大秤の格を戻す（11-19「取数结束后退场」。刷り直しで「印刷できましたか」がまた開けばまた退く）
    if (scalePhaseRef.current === 'rest') traceUsage('SCALE_WAKE', { via: 'printFail' }, pcTraceKeyRef.current);
    setScaleWoken(true);
    const retryId = printConfirmSlipId;
    const failedType = printConfirmType;
    const retryTab = useSlipTabStore.getState().getTab(tabId);
    setPrintConfirmSlipId(null);
    // 記録の送り直しの窓から刷り直しを選んだ: 1 回目の「印刷成功」で pending の意思はもう消えていて、控えにだけ残っている。
    // 控えを捨てる前に戻す —— 戻さないと、実行で切った「出納帳へ記入」「売鉄記録へ記入」が次の「印刷成功」で開く（Codex P2 #1604）
    const retriedMark = markRetryFor(printMarkRetryRef.current, retryId);
    if (retriedMark) {
      pendingLedgerRef.current = retriedMark.wantLedger;
      pendingSaleRecordRef.current = retriedMark.wantSaleRecord;
    }
    setPrintMarkRetry(null); // 人が選んだ物理的な刷り直し —— 刷れたらいつもの「印刷成功」から記録まで通る
    if (!retryId || !retryTab || retryTab.savedSlipId !== retryId) return;
    const retryRevision = currentDetailsRevisionRef.current;
    const ownsRetryOrder = () => {
      const current = useSlipTabStore.getState().getTab(tabId);
      return current?.savedSlipId === retryId && current.customerId === retryTab.customerId
        && current.counterResetAt === retryTab.counterResetAt && currentDetailsRevisionRef.current === retryRevision;
    };
    const isCurrent = () => ownsRetryOrder() && useSlipTabStore.getState().activeTabId === tabId;
    printInFlightRef.current = true;
    setPrintLoading(true);
    slipApi.printResult(retryId, { result: 'FAILED', printType: failedType })
      .catch(() => toast.error(t('slip.toast.printResultRecordFailed')));
    let usedAgent = false;
    try {
      const group = printGroupRef.current.length > 0 ? printGroupRef.current : [{ id: retryId, no: null, seq: 1 }];
      for (const g of group.filter(x => x.id !== retryId)) {
        slipApi.printResult(g.id, { result: 'FAILED', printType: failedType }).catch(() => {});
      }
      const browserPrint = () => printSlipGroup(group[0].id, { reprint: true });
      const onRoute = (route: 'agent' | 'browser') => {
        if (!isCurrent()) return;
        setPrintTransport(route);
        // 普段の Chrome 印刷・人が「ブラウザーで印刷」を選んだときは何も言わない（上の手動印刷と同じ・大王 10-10）
        if (route === 'browser' && (via === 'browser' || !readAutoPrintEnabled())) return;
        toast.info(t(route === 'agent' ? 'slip.print.agentSending' : 'slip.print.browserFallback'), { duration: 10000 });
      };
      // 「失敗→もう一度」は人が明示した物理的な再印刷（旧 ACCEPTED の再確認とは別）。
      const retryContext = JSON.stringify([group.map(g => g.id), retryTab.customerId,
        retryTab.counterResetAt, retryRevision, isReprintStatus(retryTab.slipStatus)]);
      const retryKey = await autoPrintRequestKey(retryContext).catch(() => null);
      if (!isCurrent()) throw new AgentPrintError('contextChanged');
      usedAgent = via === 'agent' && readAutoPrintEnabled();
      const result = usedAgent ? await printViaAgent(group[0].id, {
        reprint: true, isCurrent, browserPrint, onRoute,
        onJob: job => {
          agentPrintJobRef.current = { key: retryContext, job };
          if (retryKey) saveAgentPrintJob(retryKey, job);
        },
      }) : (onRoute('browser'), { route: 'browser', slipIds: await browserPrint() });
      if (!ownsRetryOrder()) return;
      if (result.route === 'agent' && (result.slipIds.length !== group.length
        || group.some(g => !result.slipIds.includes(g.id)))) {
        usedAgent = false; // 別の束を刷ったと言っている: 選択画面に載せず止める（上の handlePrint と同じ）
        throw new AgentPrintError('unknownResult');
      }
      printConfirmOwnershipRef.current = ownsRetryOrder;
      setPrintUncertain(null);
      setPrintConfirmType('REPRINT');
      setPrintConfirmSlipId(retryId);
      notePrintSentRef.current();
    } catch (err) {
      if (usedAgent && agentPrintOutcomeUnknown(err) && ownsRetryOrder()) {
        // ③ 刷り直しも出たか分からない: もう一度人に選ばせる（自動では刷らない）
        printConfirmOwnershipRef.current = ownsRetryOrder;
        setPrintUncertain({ slipId: retryId, detail: err.detail ?? null });
        setPrintConfirmType('REPRINT');
        setPrintConfirmSlipId(retryId);
        notePrintSentRef.current();
        return;
      }
      toast.error(err instanceof AgentPrintError ? t(`slip.print.agent.${err.kind}`)
        : getApiErrorMessage(err, t('slip.toast.pdfFailed')), { duration: 15000 });
    } finally {
      printInFlightRef.current = false;
      setPrintLoading(false);
    }
  }, [printConfirmSlipId, printConfirmType, tabId, t, setPrintMarkRetry]);

  // 印刷スキップ → ダイアログを閉じてSAVED状態を維持
  const handlePrintConfirmSkip = useCallback(() => {
    // 不打印で閉じた → 大秤の格を戻す（11-19「取数结束后退场」）
    if (scalePhaseRef.current === 'rest') traceUsage('SCALE_WAKE', { via: 'printSkip' }, pcTraceKeyRef.current);
    setScaleWoken(true);
    // 紙は物理的に出ている可能性がある（印刷ダイアログまでは開いた）のに、
    // 従来はどこにも痕跡が残らなかった（L-10）。SKIPPED として print_logs にだけ残す
    // （補打キューには入れない）。fire-and-forget — 記録失敗で本流を止めない。
    // 記録の送り直しの窓を閉じた: 紙は出て SUCCESS も報告済み —— SKIPPED を重ねない。印刷済みにする所を言う
    if (markRetryFor(printMarkRetryRef.current, printConfirmSlipId)) {
      setPrintMarkRetry(null);
      pendingLedgerRef.current = null;
      pendingSaleRecordRef.current = null;
      setPrintConfirmSlipId(null);
      toast.warning(t('slip.print.markRetry.closed'), { duration: 15000 });
      return;
    }
    if (printConfirmSlipId) {
      const group = printGroupRef.current.length > 0 ? printGroupRef.current : [{ id: printConfirmSlipId, no: null, seq: 1 }];
      for (const g of group) {
        slipApi
          .printResult(g.id, { result: 'SKIPPED', printType: printConfirmType })
          .catch(() => { /* 記録専用。失敗しても操作は完了している */ });
      }
    }
    pendingLedgerRef.current = null;
    pendingSaleRecordRef.current = null;
    setPrintConfirmSlipId(null);
    // 🔴 「已跳过打印。需要的话，请在备注栏留个记录。」は出さない（大王 2026-10-10「这句话是干什么用的，总出现」）。
    //    閉じるたびに出て、紙の有無は上の SKIPPED が記録している —— 人に備考を書かせる理由が無い
  }, [printConfirmSlipId, printConfirmType, setPrintMarkRetry, t]);

  // =========== 一括実行 (ActionPanel) ===========
  // 実行フラグは persist されており、タブ切替では復元しない。
  // かつてタブを切り替えるたびに reset() していたため、ユーザーが OFF にした
  // メール/LINE が勝手に ON へ戻り、誤送信の危険があった。
  // リセットは「実行後」のみ（handleExecuteActions）。
  const actionFlags = useSlipActionStore();

  /**
   * 画面に出す実行オプションの行。<b>通知設定で OFF のチャネルは行ごと消える。</b>
   * （大王の依頼 2026-08-08:「LINE 原则上不需要了，但是我没办法去除…这里的默认勾选项目」）
   */
  const actionOptions = useMemo(
    () => visibleActionOptions(channelStatus, tab?.slipType, tab?.paymentMethod),
    [channelStatus, tab?.slipType, tab?.paymentMethod]
  );

  /**
   * 実際に使うフラグ。<b>消えている行のフラグは必ず false へ均す。</b>
   *
   * <p>ストアは localStorage 永続 + `reset()` が全 true に戻す設計（一度印刷を切ったら
   * その端末で永久に印刷されなくなる事故を防ぐ安全装置）。そのため
   * <b>設定で LINE を切っても、端末に残った true がそのまま送信要求になる</b>。
   * ストアを書き換えると reset との競合になるので、<b>読む側で均す</b>。</p>
   */
  const effectiveFlags = useMemo(
    () => reconcileActionFlags(
      {
        doPrint: actionFlags.doPrint,
        doEmail: actionFlags.doEmail,
        doLine: actionFlags.doLine,
        doSlack: actionFlags.doSlack,
        doLedger: actionFlags.doLedger,
        doSaleRecord: actionFlags.doSaleRecord,
      },
      channelStatus,
      tab?.slipType,
      tab?.paymentMethod
    ),
    [actionFlags.doPrint, actionFlags.doEmail, actionFlags.doLine, actionFlags.doSlack, actionFlags.doLedger, actionFlags.doSaleRecord, channelStatus, tab?.slipType, tab?.paymentMethod]
  );
  const [executing, setExecuting] = useState(false);

  // 確認済みの新単・未保存変更は先に共通保存へ。正式IDが決まる前に出紙予約を消費しない。
  const autoPreparationAttemptsRef = useRef(new Set<string>());
  const autoPreparationWaitingRef = useRef(new Set<string>());
  const [autoPreparing, setAutoPreparing] = useState(false);
  const autoPreparationIdentity = counterAutoPrintPreparationIdentity({
    slipType: tab?.slipType, tabId, activeTabId: useSlipTabStore.getState().activeTabId, isActive, enabled: autoPrintOn,
    activeSessionId: counterSession?.id ?? null, session: counterLiveSession,
    customerId: tab?.customerId, plateNo: tab?.plateNo ?? '', savedSlipId: tab?.savedSlipId,
    isDirty: tab?.isDirty ?? false, revision: currentDetailsRevision,
    busy: autoPreparing || printLoading || executing || printConfirmSlipId !== null
      || useSlipTabStore.getState().hasInvalidPlateEditor(tabId),
    alreadyPrinted: isReprintStatus(tab?.slipStatus), managementOnly: counterSession?.managementOnly,
  });
  const autoPreparationCollected = !!counterLiveSession?.collectedAt;
  useEffect(() => {
    if (!autoPreparationIdentity || !counterAutoPrintPreparationDue(autoPreparationIdentity,
      autoPreparationAttemptsRef.current, autoPreparationWaitingRef.current, autoPreparationCollected)) return;
    const receiptId = counterSession?.id;
    if (!receiptId) return;
    const firstAttempt = !autoPreparationAttemptsRef.current.has(autoPreparationIdentity);
    autoPreparationAttemptsRef.current.add(autoPreparationIdentity);
    autoPreparationWaitingRef.current.delete(autoPreparationIdentity);
    const initial = useSlipTabStore.getState().getTab(tabId);
    const epoch = customerSelectionEpoch.current;
    const ownsPreparation = () => {
      const state = useSlipTabStore.getState();
      const current = state.getTab(tabId);
      // 裏のタブでも準備は続ける（大王 11-08 卡答「走代理的电脑后台也打」）。宛先・受付・明細の版だけで持ち主を確かめる
      return autoPrintMountedRef.current && readAutoPrintEnabled()
        && current != null && current.counterResetAt === initial?.counterResetAt
        && customerSelectionEpoch.current === epoch
        && (activeCounterSessionIdRef.current ?? collectedCounterSessionIdRef.current) === receiptId
        && (initial?.customerId == null || current.customerId === initial.customerId)
        && currentDetailsRevisionRef.current === currentDetailsRevision;
    };
    setAutoPreparing(true);
    void (async () => {
      if (!ownsPreparation()) return;
      saveWaitedForCollectRef.current = null;
      if (!await handleManualSave()) {
        // 収下を待って止まっただけなら、収下が済んだ時にもう一度だけ試す（同じ状態のまま繰り返さない）
        if (counterAutoPrintRetriesAfterCollect(firstAttempt, saveWaitedForCollectRef.current, receiptId)) autoPreparationWaitingRef.current.add(autoPreparationIdentity);
        // 裏のタブで保存が止まった（確認の窓が要る等）: 黙って止まると誰も気づかない → 標签を赤に
        if (ownsPreparation()) noteBackgroundPrintFailed();
        return;
      }
      if (!ownsPreparation()) return;
      const saved = useSlipTabStore.getState().getTab(tabId);
      if (!saved?.savedSlipId || !canSkipSave(saved)) { noteBackgroundPrintFailed(); return; }
      const linking = startCounterLinkForGroup(groupSlipsOfTab(saved).map(g => g.id));
      const waited = await awaitBounded(linking, PRINT_WAIT_FOR_SIGNATURE_MS);
      if (waited !== 'done' || !await linking.catch(() => false)) {
        if (ownsPreparation()) {
          toast.error(t('slip.print.signatureNotLinkedYet'), { duration: 10000 });
          noteBackgroundPrintFailed();
        }
        return;
      }
      if (!ownsPreparation()) return;
      const fresh = await getCounterSession(receiptId);
      if (ownsPreparation() && fresh.id === receiptId) {
        counterLatestSessionRef.current = fresh;
        setCounterLiveSession(fresh);
      }
    })().catch(error => {
      if (ownsPreparation()) {
        toast.error(getApiErrorMessage(error, t('slip.error.saveFailed')));
        noteBackgroundPrintFailed();
      }
    }).finally(() => { if (autoPrintMountedRef.current) setAutoPreparing(false); });
  }, [autoPreparationIdentity, autoPreparationCollected, counterSession?.id, tabId, currentDetailsRevision,
    handleManualSave, startCounterLinkForGroup, noteBackgroundPrintFailed, t]);

  /* 拆単 B2: まとまりの印刷は釦から（自動印刷で 1 枚だけ先に出さない） */
  const splitPrintHold = useSlipTabStore(s => splitPrintPlan(splitGroupOf(s.tabs, tabId), s.tabs, tabId).kind !== 'none');
  const splitPrintN = useSlipTabStore(s => splitPrintCount(splitPrintPlan(splitGroupOf(s.tabs, tabId), s.tabs, tabId)));
  // まとまりの間は「N 枚を印刷」の幅も確保する: 署名が届いて字が変わっても釦の幅を変えない（111）
  const splitGroupSize = useSlipTabStore(s => splitGroupOf(s.tabs, tabId)?.members.length ?? null);
  const automaticPrintIdentity = autoPrintIdentity({
    tabId, activeTabId: useSlipTabStore.getState().activeTabId, isActive, enabled: autoPrintOn,
    savedSlipId: tab?.savedSlipId, groupSlipIds: groupSlipsOfTab(tab).map(g => g.id),
    revision: currentDetailsRevision, session: printSessionOfType(confirmedReceiptForPrintRef.current, tab?.slipType),
    busy: autoPreparing || printLoading || executing || printConfirmSlipId !== null
      || useSlipTabStore.getState().hasInvalidPlateEditor(tabId)
      || (tab != null && !canSkipSave(tab))
      || counterPrintWouldStrandSignature(counterLatestSessionRef.current, tabId)
      || splitPrintHold,
    alreadyPrinted: isReprintStatus(tab?.slipStatus),
  });
  const automaticPrintIdentityRef = useRef<string | null>(null);
  automaticPrintIdentityRef.current = automaticPrintIdentity;
  useEffect(() => {
    if (!automaticPrintIdentity) return;
    const targetCustomer = tab?.customerId;
    const targetReset = tab?.counterResetAt;
    const targetSlip = tab?.savedSlipId;
    void claimAutoPrint(automaticPrintIdentity, () => {
      const state = useSlipTabStore.getState();
      const current = state.getTab(tabId);
      return autoPrintMountedRef.current && automaticPrintIdentityRef.current === automaticPrintIdentity
        && !printInFlightRef.current && readAutoPrintEnabled()
        && current != null && current.customerId === targetCustomer && current.counterResetAt === targetReset
        && current.savedSlipId === targetSlip && currentDetailsRevisionRef.current === currentDetailsRevision
        && !state.hasInvalidPlateEditor(tabId) && canSkipSave(current)
        && !counterPrintWouldStrandSignature(counterLatestSessionRef.current, tabId);
    }).then((claim) => {
      if (!autoPrintMountedRef.current) return;
      if (claim.kind === 'protectionUnavailable') {
        toast.error(t('slip.print.autoProtectionUnavailable'), { duration: 15000 });
        return;
      }
      if (claim.kind === 'storageFailed') {
        toast.error(t('slip.print.autoAttemptSaveFailed'), { duration: 15000 });
        return;
      }
      if (claim.kind !== 'claimed' || automaticPrintIdentityRef.current !== automaticPrintIdentity
        || printInFlightRef.current || !readAutoPrintEnabled()) return;
      const state = useSlipTabStore.getState();
      const current = state.getTab(tabId);
      if (current?.customerId !== targetCustomer
        || current?.counterResetAt !== targetReset || current?.savedSlipId !== targetSlip
        || currentDetailsRevisionRef.current !== currentDetailsRevision) return;
      autoPrintInvocationRef.current = { identity: automaticPrintIdentity,
        revision: currentDetailsRevision, requestKey: claim.requestKey };
      void handlePrint();
    });
  }, [automaticPrintIdentity, tabId, tab?.customerId, tab?.counterResetAt, tab?.savedSlipId,
    currentDetailsRevision, handlePrint, t]);
  const [showActionPopover, setShowActionPopover] = useState(false);
  const actionOptionsButtonRef = useRef<HTMLButtonElement>(null);

  /**
   * 「実行」で選ばれた記帳の意思を、印刷確認ダイアログまで運ぶ。
   *
   * <p><b>useState ではなく useRef</b> — この値は `handlePrint()` を挟んだ後、
   * 確認ダイアログのコールバックの中で読む。state だとコールバックが作られた
   * 時点の古い値を掴む（stale closure。この画面で 2026-08-09 に 4 件出た形）。</p>
   *
   * <p><b>null はまだ印刷操作を予約していない初期値</b>。実行時は true/false を運び、
   * ロック済み伝票の再印刷は false を明示して業務操作を起こさない。
   * <b>読んだら必ず消す</b> — 残すと次の単独印刷が前回の OFF を引き継ぐ。</p>
   *
   * <p>⚠️ 以前ここは `pendingActions` という state で、`ledger` を書き込んでは
   * いたが<b>読む側が一行も無かった</b>。そのため「記帳」を切っても印刷さえ
   * ONなら確認ダイアログが出て 7 秒後に自動記帳されていた（大王の指摘 2026-08-18）。</p>
   */
  const pendingLedgerRef = useRef<boolean | null>(null);

  /**
   * 売り伝票の「売鉄記録へ記入」の意思。{@link pendingLedgerRef} と対で、同じ理由で useRef。
   * null = まだ印刷操作を予約していない初期値。ロック済みの再印刷は false。
   */
  const pendingSaleRecordRef = useRef<boolean | null>(null);
  // 古い紙の確認は新客の操作を占有しない。job の控えは元客の復旧用に残す。
  useEffect(() => {
    if (printConfirmSlipId == null || printConfirmOwnershipRef.current?.()) return;
    // 🔴 黙って消さない（/evolve 段 1 A6）: 紙はもう出ているかもしれない。どの伝票の確認を閉じたか、印刷済みにする所を言う
    toast.warning(t('slip.print.confirmDropped'), { duration: 15000 });
    getPcTrace(pcTraceKeyRef.current)?.block('PRINT', 'print.confirm.dropped');
    setPrintConfirmSlipId(null);
    setPrintMarkRetry(null);
    setPrintTransport(null);
    printGroupRef.current = [];
    pendingLedgerRef.current = null;
    pendingSaleRecordRef.current = null;
  }, [printConfirmSlipId, tab?.customerId, tab?.savedSlipId, tab?.counterResetAt, currentDetailsRevision, t, setPrintMarkRetry]);


  /** 通知・印刷回数は UI メタデータ。同期の往復中に立った入力の dirty を消さない。 */
  const updateActionsDoneWithoutDirty = useCallback((actionsDone: NonNullable<SlipTabState['actionsDone']>) => {
    const current = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
    updateFields(tabId, { actionsDone, isDirty: current?.isDirty ?? false });
  }, [tabId, updateFields]);

  /**
   * 「実行」の本体 — 保存(Step 1)が既に終わっている前提で、通知・印刷・記帳を行う。
   * 取引区分の確認ダイアログで保存が止まった場合、確認後にここから再開される
   * （{@link handleExecuteActions} の `resume`）。
   */
  const continueExecuteActions = useCallback(async () => {
    crumb('exec.continue', { tabId });
    /* 拆単 B2: 続けて刷っている間はチェックを既定へ戻さない（次の枚が同じ選択で動く）。戻すのは組の最後に刷れた時（Codex #1321） */
    const resetActionFlags = () => { if (!splitChainHolds(useSlipTabStore.getState().splitPrintChain, tabId)) actionFlags.reset(); };
    getPcTrace(pcTraceKeyRef.current)?.milestone('ACTIONS_EXECUTED');
    setExecuting(true);
    setShowActionPopover(false);

    // Snapshot flags before reset。
    // ⚠️ **均した後の値を送る**。ストアは localStorage 永続で、設定で LINE を切る前に
    // 付いた true がそのまま残っている端末がある。生の actionFlags を送ると、
    // 画面に無い行の送信要求が飛んで実行結果に "disabled" が並ぶ。
    const flags = effectiveFlags;

    try {
      const savedTab = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
      if (!savedTab?.savedSlipId) {
        toast.error(t('slip.error.saveFailed'));
        return;
      }
      const slipId = savedTab.savedSlipId;
      const selectionEpoch = customerSelectionEpoch.current;
      // Ctrl+S は通知待ちでも使える。保存で dirty が消えても、旧実行を新しい版へ引き継がない。
      // 版数を返さない旧応答・続き伝票もあるため、保存対象の内容と各枚の版を同期的に控える。
      const executionRevision = (snapshot: SlipTabState) => JSON.stringify({
        version: snapshot.savedSlipVersion, content: counterGroupSaveFingerprint(snapshot),
        continuation: snapshot.continuationSlips?.map(({ seq, slipId, version }) => ({ seq, slipId, version })),
        pages: snapshot.counterPrintPages, transactionDate: snapshot.transactionDate,
        totalAmount: snapshot.totalAmount, taxAmount: snapshot.taxAmount,
        deductionAmount: snapshot.deductionAmount, deductionRate: snapshot.deductionRate,
      });
      const savedRevision = executionRevision(savedTab);
      const currentExecution = () => {
        const live = useSlipTabStore.getState().getTab(tabId);
        return !!live && saveReachedSlip(live) && live.savedSlipId === slipId
          && live.customerId === savedTab.customerId && live.counterResetAt === savedTab.counterResetAt
          && customerSelectionEpoch.current === selectionEpoch
          && executionRevision(live) === savedRevision;
      };
      if (!currentExecution()) return;
      const slipNo = savedTab.savedSlipNo ?? 0;

      // Track what was done (increment counts)
      const prev = savedTab.actionsDone || {};
      const done: { print?: number; email?: number; line?: number; slack?: number; ledger?: number } = { ...prev };

      // Step 2: 通知（メール・LINE・Slack）。
      // 🔴 大王 2026-10-13 問答卡「先打印后发通知」: 印刷するときは通知の応答を<b>待たずに</b>紙を出す。
      //    以前は通知を同期で送り終えてから PDF を取りに行っており、101188 の実測で
      //    保存 1.5 秒 → メール＋Slack 約 3 秒 → PDF 0.5 秒 と、紙の前に 3 秒待たせていた。
      //    通知の要求は印刷と同時に出すので、送る内容は今までと同じ「この保存の時点」の伝票。
      //    通知の HTTP 失敗はもう紙を止めない（伝票の存在・権限は印刷の PDF 取得が自分で確かめる）。
      //    印刷しない経路（記帳だけ・計上だけ）は従来どおり通知を先に済ませ、HTTP 失敗なら後続へ進めない。
      const nonPrintParts: string[] = [];
      const sendNotifications = async (): Promise<boolean> => {
        if (!(flags.doEmail || flags.doLine || flags.doSlack)) return true;
        // 🔴 保存直後は受付の結び付けがまだ走っている。終わる前に送るとテスト伝票でもメール・LINE が出る
        //    （テストの印は結び付けで付く）。上限つきで待ってから送る。紙はこの待ちを待たない（印刷は別に進む）
        await awaitBounded(counterLinkPendingRef.current, NOTIFY_WAIT_FOR_COUNTER_LINK_MS);
        try {
          const r = await slipApi.executeActions(slipId, {
            print: false,
            email: flags.doEmail,
            line: flags.doLine,
            slack: flags.doSlack,
            ledger: false,
          });
          if (r.data.email === true) { nonPrintParts.push(t('slip.channel.email')); done.email = (done.email || 0) + 1; }
          if (r.data.line === true) { nonPrintParts.push('LINE'); done.line = (done.line || 0) + 1; }
          if (r.data.slack === true) { nonPrintParts.push('Slack'); done.slack = (done.slack || 0) + 1; }
          if ([r.data.email, r.data.line, r.data.slack].includes(TEST_SLIP_NOT_SENT)) toast.info(t('slip.toast.testNotSent'));
          return true;
        } catch (err) {
          toast.error(getApiErrorMessage(err, t('slip.toast.notifyFailed')));
          // チャネル送信の失敗は 200 の結果内で返る。HTTP 全体の失敗では伝票の存在・
          // 権限・状態を確認できないので、印刷しない経路では後続の記帳へ進めない（本番 execute-actions 404）。
          return false;
        }
      };

      // Step 3: Print → use existing confirmation dialog flow
      if (flags.doPrint) {
        // 通知は投げるだけ（待つのは紙の後）。sendNotifications は自分で例外を握るので未処理の reject は出ない。
        const notified = sendNotifications();
        // 記帳の意思をダイアログまで運ぶ。**reset() より先に控えを取る**
        // — この後 reset() がフラグを既定(全ON)へ戻すため。
        pendingLedgerRef.current = flags.doLedger;
        pendingSaleRecordRef.current = flags.doSaleRecord;
        await handlePrint();
        // 記帳・計上は印刷結果の確認の後に<b>確認ダイアログ</b>として出る（黙って書かない）ので、
        // 通知の HTTP 失敗でそれを消さない —— 消すと「紙は出たのに出納帳に載らない」が黙って起きる。
        await notified;
        if (!currentExecution()) return;
        // 印刷カウントは印刷成功確認後（handlePrintConfirmWithActions）でのみ加算する
        // — 確認前に加算すると二重カウントになる
        updateActionsDoneWithoutDirty({ ...done });
        if (nonPrintParts.length > 0) {
          toast.success(t('slip.toast.sent', { parts: nonPrintParts.join(' + ') }));
        }
        // ⚠️ この一行が無かった。印刷 ON = 日常の経路で reset() が呼ばれず、
        // メニュー下の「チェックは実行後に既定へ戻ります」が<b>この経路だけ嘘</b>
        // だった（OFF が localStorage に残り続ける）。
        resetActionFlags();
      } else if (!await sendNotifications() || !currentExecution()) {
        // 印刷しない経路は通知が先。通知待ちの間に切客・クリア・入力変更があれば、今回の実行で記帳しない。
        return;
      } else if (flags.doSaleRecord && isSaleSlipType(savedTab.slipType)) {
        // 印刷を切って計上だけ（売り）。取引履歴からの補計上もこの経路。
        try {
          const r = await slipApi.confirmSaleRecord(slipId);
          if (confirmsSaleRecordState(r.data?.status)) {
            setSaleRecordState(tabId, 'confirmed');
            syncVersion(tabId, r.data.version);
            nonPrintParts.push(t('slip.action.saleRecord'));
          } else {
            toast.warning(r.data?.message ?? t('slip.toast.actionNotDoneWithNo', { no: slipNo, action: t('slip.action.saleRecord') }));
          }
        } catch (err) {
          toast.error(getApiErrorMessage(err, t('slip.toast.actionFailed', { action: t('slip.action.saleRecord') })));
        }
        updateActionsDoneWithoutDirty({ ...done });
        if (nonPrintParts.length > 0) {
          toast.success(t('slip.toast.doneWithNo', { no: slipNo, parts: nonPrintParts.join(' + ') }));
        }
        resetActionFlags();
      } else if (flags.doLedger) {
        try {
          // paymentType は送らない。印刷を切っているので後端は今これを見ないが、
          // 誰かが executeActions を「印刷の有無に関わらず paymentType を適用する」に
          // 直した瞬間、ここからの記帳が全部の月結・振込を現金へ書き換える。
          const r = await slipApi.executeActions(slipId, {
            print: false, email: false, line: false,
            ledger: true,
          });
          // 記帳は伝票を LEDGER_CONFIRMED に書き換える＝版数が +1 される
          syncVersion(tabId, r.data.version);
          if (r.data.ledger === 'CREATED') {
            setSlipStatus(tabId, 'LEDGER_CONFIRMED');
            nonPrintParts.push(t('slip.action.paymentConfirm'));
            done.ledger = (done.ledger || 0) + 1;
          } else {
            // 記帳されなかった理由を握りつぶさない（既に記帳済み・対象外など）。
            // ⚠️ 後端は理由を message で持っているのに executeActions が status しか
            // 返しておらず、ここは長らく「行われませんでした」としか言えなかった。
            // 後端側で ledgerMessage を足したので、あるときはそれを見せる。
            const reason = (r.data as { ledgerMessage?: string }).ledgerMessage;
            toast.warning(reason ? `No.${slipNo}: ${reason}` : t('slip.toast.ledgerNotWritten', { no: slipNo }));
          }
          // 買掛金が立たなかった警告は「記帳成功」と同時に返る（後端は CREATED の時だけ
          // warning を積む）。かつては else 枝でしか読んでおらず、その枝は到達不能
          // だったため、月結・振込の仕入代金がどこにも計上されないまま
          // 印刷を切った経路では誰も気づけなかった。成否に関わらず必ず出す。
          if (r.data.ledgerWarning) {
            toast.warning(r.data.ledgerWarning, { duration: 10000 });
          }
        } catch (err) { toast.error(getApiErrorMessage(err, t('slip.toast.ledgerWriteFailed'))); }
        updateActionsDoneWithoutDirty({ ...done });
        if (nonPrintParts.length > 0) {
          toast.success(t('slip.toast.doneWithNo', { no: slipNo, parts: nonPrintParts.join(' + ') }));
        }
        resetActionFlags();
      } else {
        updateActionsDoneWithoutDirty({ ...done });
        if (nonPrintParts.length > 0) {
          toast.success(t('slip.toast.doneWithNo', { no: slipNo, parts: nonPrintParts.join(' + ') }));
        } else {
          toast.success(t('slip.toast.savedWithNo', { no: slipNo }));
        }
        resetActionFlags();
      }
    } finally {
      setExecuting(false);
    }
    // ⚠️ **effectiveFlags を依存に載せること。** 落とすと stale closure になり、
    //    初回レンダー時（channelStatus がまだ null）の値を掴んだままになる。
    //    そのとき reconcileActionFlags は「分からないときは減らさない」方針で
    //    doLine:true を返すので、**画面には LINE が無いのに line:true が送信される**。
    //    actionFlags は依存にあるが、channelStatus が後から届いても actionFlags は
    //    変わらないので callback は作り直されない — トグルを1つ触ると直る、
    //    という再現条件がその証拠（2026-08-09、売掛金窓が XHR を捕まえて発見）。
  }, [
    tabId, actionFlags, effectiveFlags, handlePrint, setSlipStatus, setSaleRecordState,
    syncVersion, updateActionsDoneWithoutDirty, t,
  ]);

  /**
   * 「実行」の入口。Step 1(保存)が取引区分の確認待ちで止まった場合は、
   * 確認後に continueExecuteActions から再開する(resume) —
   * 「実行」を押しただけなのに保存だけ終わってメール・印刷・記帳が動かない、
   * という尻切れを防ぐ。
   */
  const splitChainRunningRef = useRef(false);
  const [splitPrintCardOpen, setSplitPrintCardOpen] = useState(false);
  /* 🔴 押した 1 回だけを走らせる（JW-102886・11-08 本番）。客の署名を受け取る間（保存が収下を待つ）は
     executing がまだ立たず釦も押せたので、店員の 5 回が同じ保存を待って一斉に走り（通知も 5 回）、印刷の門で 4 回が黙って捨てられた
     （残る 1 回も紙が出ないまま終わった）。待っている間は釦を回転表示にして、重ねて押された分は捨てる */
  const execFlightRef = useRef(false);
  const [execWaiting, setExecWaiting] = useState(false);
  const handleExecuteActions = useCallback(async () => {
    if (execFlightRef.current) { crumb('exec.dropDuplicate', { tabId }); return; }
    execFlightRef.current = true;
    setExecWaiting(true);
    try { await runExecuteActions(); } finally { execFlightRef.current = false; setExecWaiting(false); }
  }, [tabId]);
  const runExecuteActionsRef = useRef<() => Promise<void>>(async () => {});
  const runExecuteActions = () => runExecuteActionsRef.current();
  runExecuteActionsRef.current = async () => {
    const currentTab = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
    crumb('exec.start', { tabId, slipId: currentTab?.savedSlipId });
    if (!currentTab) return;
    if (isFieldReturned(currentTab)) { toast.error(t('field.band.printBlocked')); return; }
    if (isFieldDeleted(currentTab)) { toast.error(t('field.band.deletedBlocked')); return; }
    /* 🔴 拆単 B2（裁定 194〔仮番〕）: 全員が署名してから一緒に刷る。保存より前に聞く —— 先に保存すると元へ戻せなくなる。
       続けて刷っている途中（splitChainRunningRef）は聞かない。記帳だけ（印刷を切った）の実行は止めない */
    if (effectiveFlags.doPrint && !splitChainRunningRef.current) {
      const state = useSlipTabStore.getState();
      const plan = splitPrintPlan(splitGroupOf(state.tabs, tabId), state.tabs, tabId);
      if (plan.kind === 'wait') { setSplitPrintCardOpen(true); return; }
      if (plan.kind === 'all') { state.setSplitPrintChain(plan.ready.map(m => ({ tabId: m.tabId, forced: false }))); return; }
    }
    if (!isLockedVisualState(getVisualState(currentTab))) {
      crumb('exec.save.begin', { tabId });
      const proceeded = await handleManualSave({ resume: () => { void continueExecuteActions(); } });
      crumb('exec.save.end', { tabId });
      if (!proceeded) return;
    }
    if (refuseStrandedSignature()) return;
    await continueExecuteActions();
  };

  /* 拆単 B2: 続けて刷る。先頭の枚のフォームだけが動く。全タブのフォームが常に居るので、署名の結び付けは各枚の受付のまま。
     1 枚の「印刷できた？」と出納帳の確認が閉じてから次へ（印刷画面を重ねると Chrome が 2 回目を捨てる・2026-09-27）。
     刷れなかったら止める（残りのタブは普通に押せる） */
  const splitChainHead = useSlipTabStore(s => (s.splitPrintChain[0]?.tabId === tabId ? s.splitPrintChain[0] : null));
  const [splitChainPhase, setSplitChainPhase] = useState<'idle' | 'running' | 'ran'>('idle');
  const splitChainPrintedRef = useRef(false);
  if (splitChainHead && isReprintStatus(tab?.slipStatus)) splitChainPrintedRef.current = true;
  /** 「印刷成功」から出納帳の確認が開くまで（印刷済みの記録を送っている間）。ここで次へ進むと確認の窓が裏に隠れる */
  const [printConfirmSettling, setPrintConfirmSettling] = useState(false);
  /* 取引区分の確認は保存が false で返った後も続く。確認待ち・確認後の保存中に組を止めない（取り消し・失敗なら確認が閉じた後で止まる・Codex #1321） */
  const splitChainBusy = executing || printLoading || printConfirmSettling || printConfirmSlipId !== null || ledgerConfirmSlip !== null
    || slipTypeConfirm !== null || saveConfirmResuming;
  useEffect(() => {
    if (!splitChainHead) { if (splitChainPhase !== 'idle') setSplitChainPhase('idle'); return; }
    const store = useSlipTabStore.getState();
    if (splitChainPhase === 'idle') {
      if (store.activeTabId !== tabId) { store.setActiveTab(tabId); return; }
      splitChainPrintedRef.current = false;
      splitChainRunningRef.current = true;
      setSplitChainPhase('running');
      void (splitChainHead.forced ? runForcePrint() : handleExecuteActions()).finally(() => {
        splitChainRunningRef.current = false;
        setSplitChainPhase('ran');
      });
      return;
    }
    if (splitChainPhase !== 'ran' || splitChainBusy) return;
    const rest = splitChainPrintedRef.current ? store.splitPrintChain.slice(1) : [];
    store.setSplitPrintChain(rest);
    if (splitChainPrintedRef.current && rest.length === 0) useSlipActionStore.getState().reset();
    setSplitChainPhase('idle');
  }, [splitChainHead, splitChainPhase, splitChainBusy, tabId, isActive, runForcePrint, handleExecuteActions]);

  // After print confirmation success → execute pending actions (ledger)
  const origHandlePrintConfirmSuccess = handlePrintConfirmSuccess;
  // Override: intercept print confirm to also run pending ledger
  const handlePrintConfirmWithActions = useCallback(() => {
    // 🔴 宛先の確認を先に（/evolve 段 1 A6）: 前は印刷回数を足して客の iPad を閉じてから、中で「別の客」と断っていた ——
    //    断られた方の客の iPad が閉じられ、回数だけ増えた。断るなら何もしないうちに断る
    if (!printConfirmOwnershipRef.current?.()) { toast.error(t('slip.print.agent.contextChanged')); return; }
    // 記録だけの送り直し（A4）: 回数も iPad も 1 回目に済んでいる —— 記録だけ送る
    if (markRetryFor(printMarkRetryRef.current, printConfirmSlipId)) {
      setPrintConfirmSettling(true);
      void origHandlePrintConfirmSuccess().finally(() => setPrintConfirmSettling(false));
      return;
    }
    // Increment print count on confirmed success
    const currentTab = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
    if (currentTab) {
      const prev = currentTab.actionsDone || {};
      updateActionsDoneWithoutDirty({ ...prev, print: (prev.print || 0) + 1 });
    }
    /* 🔴 「印刷成功」＝係員が紙を出し終えた＝OCR（客の画面）の明細を閉じて待機へ戻す（大王 2026-10-08
       「订单打印成功后，OCR 上的明细消失，变回欢迎页面」）。10-06 の「PC が特意に閉じるまで出し続ける」と両立させる:
       印刷成功を押すことが<b>その特意の閉じる</b>。印刷前は従来どおり出し続ける。
       閉じられなくても（既に閉じた・通信失敗）印刷・記入は止めない（close-ipad は二度押しで何もしない）。 */
    const residentIds = new Set([collectedCounterSessionRef.current?.id, counterSession?.id, savedDetailsReceipt?.id]
      .filter((id): id is string => typeof id === 'string' && id.length > 0));
    // printed=true: 後から客名の行の「再表示」で同じ明細をもう一度見せられる（裁定 253〔仮番〕）
    for (const id of residentIds) void closeCounterIpad(id, true).catch(() => { /* 印刷の成否には関係しない */ });
    setPrintConfirmSettling(true);
    void origHandlePrintConfirmSuccess().finally(() => setPrintConfirmSettling(false));
  }, [origHandlePrintConfirmSuccess, tabId, updateActionsDoneWithoutDirty, counterSession?.id, savedDetailsReceipt?.id, t, printConfirmSlipId]);


  // =========== 印刷取消 / 記帳取消 ===========
  const [cancelPrintConfirmOpen, setCancelPrintConfirmOpen] = useState(false);
  const [voidConfirmOpen, setVoidConfirmOpen] = useState(false);
  // 本人が録ったキー（「この取引を取消」の確認を開くだけ・既定なし＝裁定 234）。釦が在る状態（記入済の買取）だけ効く
  const canVoidRef = useRef(false);
  useEffect(() => {
    if (!isActive) return undefined;
    const onShortcut = (e: Event) => {
      if ((e as CustomEvent).detail === 'voidTransaction' && canVoidRef.current) setVoidConfirmOpen(true);
    };
    window.addEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
    return () => window.removeEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
  }, [isActive]);

  // 確認ダイアログを開くだけ（API 呼び出し・トーストは SaleRecordConfirmDialog が持つ）
  const handleConfirmSaleRecord = useCallback(() => {
    if (!tab?.savedSlipId) return;
    const group = groupSlipsOfTab(tab);
    setSaleRecordConfirmSlip({ id: tab.savedSlipId, no: tab.savedSlipNo ?? null,
      ...(group.length > 1 ? { group } : {}) });
  }, [tab]);

  /** SaleRecordConfirmDialog の onConfirmed — タブ状態の同期だけを受け持つ */
  const handleSaleRecordConfirmed = useCallback((res: { status: string; version?: number }, slipId: number) => {
    const first = useSlipTabStore.getState().tabs.find(x => x.id === tabId)?.savedSlipId;
    // 続きの枚は版数だけ持ち直す（売鉄記録の印はタブ＝1 枚目が持つ）
    if (first != null && slipId !== first) {
      const ref = useSlipTabStore.getState().tabs.find(x => x.id === tabId)?.continuationSlips?.find(r => r.slipId === slipId);
      if (ref) setContinuationStatus(tabId, slipId, ref.status, res.version);
      return;
    }
    setSaleRecordState(tabId, 'confirmed');
    syncVersion(tabId, res.version);
  }, [tabId, setSaleRecordState, syncVersion, setContinuationStatus]);

  const handleCancelPrint = useCallback(async () => {
    if (!tab?.savedSlipId) return;
    try {
      // 印刷取消も伝票行を書き換える＝版数が +1 される。
      // ここが「編集に戻す」の入口なので、この直後の保存が通るかはこの1行に懸かっている。
      // 🔴 続き伝票（BOARD #34）は束ごと戻す（0 の 09-26 指示）。続きを先に、1 枚目を最後に ——
      //    途中で失敗したら 1 枚目は印刷済みのまま＝画面も「印刷済み」のままで、食い違いを画面に出さない
      //    記入済みも同じ口（reopen-for-edit）で 1 手：後端が出納帳から外してから印刷取消する（大王 2026-12-20）
      //    束は 1 つの要求・後端の 1 つの取引で戻す：どれか 1 枚が断られたら束全体が元のまま（半分だけ出納帳から外れない）
      //    版は画面が持つ版を送る：別の PC が先に直していたら 409 —— 古い明細に新しい版を付けて上書きさせない
      const rest = (tab.continuationSlips ?? []).filter(c => c.slipId !== tab.savedSlipId)
        .sort((a, b) => b.seq - a.seq)
        .map(c => ({ id: c.slipId, ...(c.version != null ? { version: c.version } : {}) }));
      const res = await slipApi.reopenForEdit(tab.savedSlipId, tab.savedSlipVersion ?? undefined, rest);
      // 束の各枚は戻すと版が進む：次の保存が 409 にならないよう、戻った後の版を読み直して持つ
      for (const g of groupSlipsOfTab(tab).filter(x => x.seq > 1)) {
        const r2 = await slipApi.getById(g.id).catch(() => null);
        setContinuationStatus(tabId, g.id, r2?.data?.status ?? 'SAVED', r2?.data?.version);
      }
      syncVersion(tabId, res.data?.version);
      setSlipStatus(tabId, 'SAVED');
      toast.success(t('slip.toast.backToEdit', { no: String(tab.savedSlipNo) }));
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('slip.toast.operationFailed')));
    }
    setCancelPrintConfirmOpen(false);
  }, [tab, tabId, setSlipStatus, syncVersion, setContinuationStatus, t]);

  /**
   * 「この取引を取消」= 作廃。
   *
   * <p>大王の裁定（2026-08-09）:「取消したということは、その取引は発生しなかった」。</p>
   *
   * <p>ここは以前 記帳取消（`cashApi.cancelLedgerBySlip`）を呼んでいた。あれは
   * 出納帳・在庫・買掛金を巻き戻すが <b>伝票は LEDGER_CONFIRMED → PRINTED に戻すだけで
   * 生きたまま残る</b>。ところが大王から見える 3 つの場所——取引履歴のバッジ
   * （`status`+`payment_method` → 緑「現金済」）／統計レポートの品目別集計
   * （`slip_items JOIN slips`、VOID だけ除外）／出納帳と取引履歴の当日番号
   * （`findDaySequences`、VOID だけ除外）——は <b>どれも VOID しか見ていない</b>。
   * 結果「取消したのに何も変わらない」ように見えていた。</p>
   *
   * <p>作廃（`SlipService.delete`）は内部で先に `cancelLedgerBySlipId` を通すので、
   * 従来の巻き戻しは全部そのまま走る。<b>上位互換</b>。加えて cancelled_at/by/reason を
   * 書き、顧客の通算取引統計も戻す。</p>
   *
   * <p>買掛金が一部支払済みの場合、旧経路は「取消しなかった」を事後 warning で伝えていたが、
   * 作廃経路は `assertSlipVoidableForPayable` が<b>何も書く前に 409 で弾く</b>ので、
   * 曖昧な成功が起きない（文面に「先に買掛金画面で支払を取り消せ」まで入っている）。</p>
   */
  const handleVoidSlip = useCallback(async () => {
    if (!tab?.savedSlipId) return;
    try {
      // 理由は入力させない — このボタンの意味そのものが理由なので、
      // 1 クリックの操作にタイピングを足さずに監査へ残す。
      // 取消したのが誰かを監査へ残す。ログイン者を優先し、無ければ伝票の入力者。
      // （宣言順の都合でフックの戻り値ではなくストアから直接読む）
      const operator = useAuthStore.getState().operatorName || tab.operatorName || '';
      // 「この取引を取消」＝取引そのものが無かった。続き伝票（BOARD #34）は束の全枚を作廃する
      // （1 枚だけの作廃は取引履歴から。そのとき残りは切り直さない —— 紙はもう出ている）
      for (const g of groupSlipsOfTab(tab).filter(x => x.seq > 1)) {
        await slipApi.delete(g.id, '取引が発生しなかったため取消', operator);
        setContinuationStatus(tabId, g.id, 'VOID');
      }
      await slipApi.delete(tab.savedSlipId, '取引が発生しなかったため取消', operator);
      setSlipStatus(tabId, 'VOID');
      getPcTrace(pcTraceKeyRef.current)?.milestone('VOIDED'); getPcTrace(pcTraceKeyRef.current)?.endTrace('VOIDED');
      toast.success(t('slip.toast.voided', { no: String(tab.savedSlipNo) }));
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('slip.toast.voidFailed')));
    }
    setVoidConfirmOpen(false);
  }, [tab, tabId, setSlipStatus, setContinuationStatus, t]);

  // =========== リセット ===========
  const doReset = useCallback(() => {
    const current = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
    if (current?.saving) return;
    // 受け取った受付の控えはここで消さない。下の合図（counterResetAt）の側が読んで前の客を放してから消す
    const hadDraft = current?.serverDraftId != null;

    // ⚠️ 控えはもうここで持たない。クロージャに置いていた頃は、トーストが外れた
    //    8 秒後にスナップショットごと GC され、二度と戻らなかった（大王の指摘 2026-08-16）。
    //    いまは消す操作そのものが「入力の記録」へ同期で書き出され、
    //    時間が経ってからでも一覧から読める・戻せる。
    markNextChange('clear');
    // 消す欄の一覧は NewSlip の「タブリセット」と共用する（片方だけ消し忘れないため）
    updateFields(tabId, buildTabResetPatch());
    // 前の車の「看车牌」の答えを次の客へ持ち越さない（#1933 A 審 R1）
    forgetPlateLook(tabId);
    clearCustomerResults();
    // サーバーの下書きは消さず、紐付けだけ外す。
    // 「入力中の内容を消す」という同意で消してよいものではないし、
    // 消えた下書きは戻せないが、残った下書きは 30 日で自動的に片付く。
    // 破棄したい場合は下書き一覧の破棄ボタンから対象を見て行う。
    if (hadDraft) {
      toast.info(t('slip.toast.draftKept'), {
        description: t('slip.toast.draftKeptDesc'),
      });
    }
    // 消した瞬間に記録へ載っているので、その要約をそのままトーストに出す。
    // ⚠️ ここが「クリック 0 回で重量が読める」経路 — 一覧を開くまでもない場合が大半。
    const recorded = useSlipEditLogStore.getState().edits;
    const justRecorded = recorded[recorded.length - 1];
    if (justRecorded?.kind === 'clear') {
      const { detail } = summarizeEdit(justRecorded, t, 4);   // 行が多い伝票でトーストが画面いっぱいにならないよう前 4 行まで
      const undoHint = t('slip.toast.clearUndoHint');
      toast(t('slip.toast.cleared'), {
        duration: CLEAR_UNDO_DURATION_MS,   // 既定の4秒では押す間が無い
        description: detail ? `${detail}\n${undoHint}` : undoHint,
        action: {
          label: t('slip.action.undo'),
          onClick: () => {
            useSlipEditLogStore.getState().undo(tabId);
            toast.success(t('slip.toast.undone'));
          },
        },
      });
    }
    setTimeout(() => plateNoInputRef.current?.focus(), 50);
  }, [tabId, updateFields, clearCustomerResults, t]);

  /**
   * 「クリア」（Q-28・大王 2026-10-08 承認: 確認なしで即座に消す）。受け皿は doReset の取り消しトースト（8 秒）と
   * 「入力の記録」（消す操作そのものが同期で書き出されるので、時間が経っても戻せる）。
   * 入口は 3 つ: 客名の右のボタン・Ctrl+Shift+Backspace・タブの右クリック「本単をクリア」。清空の中身は共通。
   */
  const handleReset = useCallback(() => {
    const current = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
    if (clearTabBlock(current) !== null) return;   // ロック中・保存中は消さない（ボタンは隠れているが、ショートカットと右クリックの合図も同じ判定）
    doReset();
  }, [tabId, doReset]);
  useEffect(() => {
    const onRequest = (e: Event) => { if ((e as CustomEvent<{ tabId: string }>).detail?.tabId === tabId && !isLocked) handleReset(); };
    window.addEventListener(CLEAR_TAB_EVENT, onRequest);
    return () => window.removeEventListener(CLEAR_TAB_EVENT, onRequest);
  }, [tabId, isLocked, handleReset]);
  useEffect(() => {
    if (!isActive || isLocked) return;
    const onKey = (e: KeyboardEvent) => { if (isClearShortcut(e)) { e.preventDefault(); if (!e.repeat) handleReset(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isActive, isLocked, handleReset]);

  // 5万円スタンプ警告（フックは早期returnより前に置く必要がある）。
  // 表示先は合計フッターの常駐注記行 — 浮くバブルは明細の最終行を覆っていたので廃止した。
  // 境目は紙(PdfService/StampDutyRule)と同じ「5万円以上」。ここに直書きしない。
  const amountWarning = requiresRevenueStamp(tab?.totalAmount);
  /**
   * 情報未提供の差し引きの小札（扣税）。🔴 判断は純関数が持つ ——
   * ここに条件を書くと、この画面には描画テストが無いので誰も守れない
   *（`slipNoteRow` を純関数へ出したのと同じ理由）。
   */
  const deductionFace = tab ? slipDeductionFace(
    { ...tab, visualState },
    tab.totalBeforeDeduction ?? tab.totalAmount,
    tab.transactionDate,
  ) : null;


  // タブ・上部状態・中央印章は同じ表示モデルを読む。ロック中に isDirty が立っても
  // 保存不能な「未保存変更あり」へ化けず、実際の処理状態を出し続ける。
  const lockedFace = getLockedStateFace(visualState);
  const lockedToolbarActions = tab
    ? getLockedToolbarActions(tab)
    : { primary: null, editReturn: false, voidTransaction: false };
  canVoidRef.current = lockedToolbarActions.voidTransaction && tab?.savedSlipId != null;
  const stampColor = STATE_COLORS[visualState][resolvedTheme];
  const stampAssetSrc = STAMP_ASSET_BY_VISUAL_STATE[visualState] ?? null;

  // 出口の判定。序数はタブバーの並び（tabOrder）で数える — 画面の「N枚目」と一致させる
  const slipExit = useMemo(() => {
    const ordered = tabOrder
      .map(id => allTabs.find(t => t.id === id))
      .filter((t): t is NonNullable<typeof t> => !!t);
    return resolveSlipExit(ordered, tabId, t);
  }, [tabOrder, allTabs, tabId, t]);

  // 販売は行ごとの税抜／税込入力、仕入は内税（税込単価から逆算）。
  // 合計欄の呼び名と税率トグルの出し分けに使う。計算そのものは store の recalcTotals。
  const isSaleSlip = tab?.slipType === 'SALE';
  const modernSale = isSaleSlip && !tab?.legacySaleInternalTax;
  // 整単税別（2026-10-05）: 判定は utils/saleWholeTax。混在＝旧画面の「行ごと抜/込」で作られた旧伝票
  const saleTaxState = wholeSaleTaxState(tab?.items ?? [], tab?.salePriceTaxMode ?? 'EXCL');
  /** 整単の税別を切り替える。単価は換算せず読み替えるので合計が変わる —— 前後の合計を出し、その場で「元に戻す」 */
  const switchWholeSaleTax = (mode: PriceTaxMode) => {
    if (!guardEdit()) return;
    const store = useSlipTabStore.getState();
    const before = store.getTab(tabId);
    if (!before) return;
    const previousMode = before.salePriceTaxMode ?? 'EXCL';
    const previousRows = before.items.map(item => item.priceTaxMode);
    store.setTabSalePriceTaxMode(tabId, mode);
    const after = useSlipTabStore.getState().getTab(tabId);
    toast.info(t('slip.sale.priceTax.switched', {
      mode: t(mode === 'INCL' ? 'slip.sale.priceTax.incl' : 'slip.sale.priceTax.excl'),
      from: formatYen(before.totalAmount), to: formatYen(after?.totalAmount ?? before.totalAmount),
    }), { action: { label: t('slip.sale.priceTax.undo'),
      onClick: () => useSlipTabStore.getState().restoreSalePriceTaxModes(tabId, previousMode, previousRows) } });
  };
  // 未指定は会社既定 10%。旧伝票(後端 tax_rate NULL)もここでは 10% と読む
  const slipTaxRate = tab?.taxRate ?? 10;

  // 合計金額の大条の地色は CSS（index.css／entry-compact.css）が決める。ここに Tailwind の勾配クラスを付けない:
  // 订单标签・纯色方案の基準は「無渐变」（大王 2026-10-03）で、勾配は background-image:none と透明地に打ち消されて
  // 実画面には一度も出ていなかった（2026-10-06 実測）。死んだクラスを残すと、CSS の打ち消しを外した瞬間に勾配が復活する。
  const totalBarLabelCls = isSaleSlip ? 'text-orange-100/90' : 'text-blue-200/80';
  const totalBarDividerCls = isSaleSlip ? 'bg-orange-300/40' : 'bg-blue-400/30';
  // 実際のお支払額（BOARD #59・表示だけ —— 記帳はしない。大王 09-27 01:3x で付随の行は撤回）
  // 🔴 続き伝票は束の合計で見る（大王 09-27 01:4x「按整组合计」—— 4 万＋4 万でも案内を出す）
  const stampTotal = stampBasisTotal(tab?.totalAmount, continuation.segmentAmounts);
  // 販売の印刷結果の内訳は 1 枚のときだけ（続き伝票の束は合計だけを出す）
  const printResultSaleBreakdown = tab && stampTotal != null && stampTotal === tab.totalAmount && typeof tab.taxAmount === 'number'
    ? { subtotal: tab.totalAmount - tab.taxAmount, tax: tab.taxAmount }
    : null;
  const tabStampDeductible = stampDutyDeductible({
    totalAmount: stampTotal, slipType: tab?.slipType, slipStatus: tab?.slipStatus, paymentMethod: tab?.paymentMethod,
  });
  const tabActualPayment = actualPayment(stampTotal ?? 0, { stamp: tabStampDeductible });
  // 別収費用（裁定 138〔仮番〕）: 現金なら実際のお支払額から更に引く（伝票の合計は変えない）。現金以外は全額のまま
  const tabOffSlip = tab ? offSlipHandOver(tab) : null;
  const tabOffSlipDeducted = tabOffSlip && !tabOffSlip.collectInCash ? tabOffSlip.total : 0;
  const tabCashPay = (tabStampDeductible ? tabActualPayment : (stampTotal ?? 0)) - tabOffSlipDeducted;
  // 合計欄の主役は常に伝票合計（客に告げる額・税の額）。差し引いた額は下の小字の参考だけ（裁定 152〔仮番〕・
  // 09-26「実際のお支払額を最大字」と 151 の表示の大きさを覆す。数は上の 3 つをそのまま使い、ここで別に計算しない）
  const tabPayBreakdown = tab ? payBreakdown({
    slipTotal: tab.totalAmount ?? 0, basisTotal: stampTotal ?? 0,
    stampDeductible: tabStampDeductible, gomiDeducted: tabOffSlipDeducted, cashPay: tabCashPay,
  }) : null;
  const tabHandOverBox = handOverBox({
    cash: isCashPayment(tab?.paymentMethod), breakdown: tabPayBreakdown, cashPay: tabCashPay,
    collectInCash: tabOffSlip?.collectInCash ? tabOffSlip.total : 0,
  });
  // 客が署名に入ったら、同じ格の見出しで「先に用意できます」と言う（大王 2026-12-21・判断は counterCashPrep）
  const cashPrepInput: CashPrepInput = {
    live: counterLiveSession, sessionId: counterSession?.id, managementOnly: !!counterSession?.managementOnly,
    slipLocked: isLocked, slipIncomplete: !tab || hasUnfinishedRow(tab.items), isSale: isSaleSlip, box: tabHandOverBox,
  };
  const [cashPrepBase, setCashPrepBase] = useState<CashPrepBase | null>(null);
  const nextPrepBase = nextCashPrepBase(cashPrepBase, cashPrepInput);
  if (nextPrepBase !== cashPrepBase) setCashPrepBase(nextPrepBase);
  const tabCashPrep = cashPrep(cashPrepInput, nextPrepBase);
  const totalBarTaxToggleHoverCls = isSaleSlip ? 'disabled:hover:text-orange-100/90' : 'disabled:hover:text-blue-200/80';
  // トップバー常駐の大モード徽章（大王の依頼: 実行ボタンの周りに区分が一目で分かる表示を）


  const loggedInOperatorId = useAuthStore(s => s.operatorId);
  const loggedInRole = useAuthStore(s => s.role);
  /**
   * 保存後にその場で写真を撮るための弾窓（V73）。
   *
   * ⚠️ 枚数を `useSlipTabStore` に持たせない。`updateField` は無条件で `isDirty` を
   *    立てるので、印刷済み伝票が「撮っただけ」で編集態に戻る
   *    （`getVisualState` の javadoc が同型の事故を記録している）。局所 state に留める。
   */
  const [photoDialogOpen, setPhotoDialogOpen] = useState(false);
  const [photoCount, setPhotoCount] = useState(0);
  // 履歴から開き直したタブでもバッジが合うように、保存済み伝票なら枚数だけ先に引く。
  // listPhotos ではなく photoThumbs を使う（4 枚ぶんのサムネではなく 1 枚 + 件数で済む）
  // ⚠️ ここは `if (!tab) return null`（下方）より前なので tab は undefined になり得る。
  //    Hook は条件付きで呼べないので、絞り込みではなく optional chain で受ける
  const savedSlipIdForPhotos = tab?.savedSlipId ?? null;
  useEffect(() => {
    if (!savedSlipIdForPhotos) { setPhotoCount(0); return; }
    let alive = true;
    slipApi.photoThumbs([savedSlipIdForPhotos])
      .then(res => { if (alive) setPhotoCount(res.data[0]?.count ?? 0); })
      .catch(() => { /* 付随情報。取れなくても伝票の編集は続く */ });
    return () => { alive = false; };
  }, [savedSlipIdForPhotos]);
  const loggedInOperatorName = useAuthStore(s => s.operatorName);

  // 入力者＝ログイン者（大王の定案 2026-09-01）。同期は**未保存の新規タブだけ**。
  // 旧実装は無条件同期＋isDirty を立てていたため、別人の SAVED 伝票を履歴から開くと
  // ①タブが即「未保存変更あり」になり ②そのまま保存すると入力者が静かに書き換わって
  // 監査線索が消えていた（2026-09-01 実測 F-10）。保存済み伝票の入力者は事実の記録なので触らない。
  useEffect(() => {
    if (tab && !tab.savedSlipId && loggedInOperatorName && tab.operatorName !== loggedInOperatorName) {
      // isDirty は現状維持 — 入力者の自動補完だけで「未保存変更あり」を立てない
      updateFields(tabId, { operatorName: loggedInOperatorName, isDirty: tab.isDirty });
    }
  }, [tab, loggedInOperatorName, tabId, updateFields]);

  // =========== 顧客名カナ・候補を見分ける材料の取得 ===========
  const tabCustomerId = tab?.customerId;
  const tabCustomerNameKana = tab?.customerNameKana;
  useEffect(() => {
    if (!tabCustomerId || tabCustomerNameKana) return;
    let alive = true;
    customerApi.getById(tabCustomerId).then(res => {
      const current = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
      if (alive && current?.customerId === tabCustomerId && current.customerNameKana === tabCustomerNameKana
        && res.data?.nameKana) {
        setCustomerEvidence({
          customerId: tabCustomerId,
          primaryContactName: res.data?.primaryContactName,
          primaryContactPhone: res.data?.primaryContactPhone,
          phone: res.data?.phone,
          hasRelatedImages: res.data?.hasRelatedImages,
          totalTransactions: res.data?.totalTransactions,
          visitCount12m: res.data?.visitCount12m,
        });
        updateFields(tabId, { customerNameKana: res.data.nameKana, isDirty: current.isDirty });
      }
    }).catch(() => {});
    return () => { alive = false; };
  }, [tabCustomerId, tabCustomerNameKana, tabId, updateFields]);


  // =========== 顧客主档の住所の控え（記入済みの客札・扣税の門・住所未登録の案内が読む）===========
  // 付け方ごとの一回きりの取得が空のまま残しても、客が付いていて控えも本次の住所も空なら主档を 1 回だけ読み直す
  //（本番 2026-12-05 No.104681: 主档にも台帳にも住所があるのに札が「この伝票に住所の記録なし」・判断は masterAddressRefetchId）
  const masterAddressId = masterAddressRefetchId(tab);
  const masterAddressTried = useRef(new Set<string>());
  useEffect(() => {
    if (masterAddressId == null) return;
    const key = `${tabId}:${masterAddressId}`;
    if (masterAddressTried.current.has(key)) return;
    masterAddressTried.current.add(key);
    customerApi.getById(masterAddressId).then(res => {
      const address = res.data?.address?.trim();
      const current = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
      if (!address || masterAddressRefetchId(current) !== masterAddressId) return;
      // 主档の控えを埋めただけで伝票を「変更あり」にしない
      updateFields(tabId, { customerAddress: res.data.address, isDirty: current!.isDirty });
    }).catch(() => { masterAddressTried.current.delete(key); });
  }, [masterAddressId, tabId, updateFields]);

  // 顧客IDから取り直すので、履歴コピーも候補からの選択も同じ保護を通る。
  useEffect(() => {
    let alive = true;
    setBillingRules([]);
    if (!tabCustomerId) return;
    const isCurrent = () => alive && useSlipTabStore.getState().tabs.find(t => t.id === tabId)?.customerId === tabCustomerId;
    billingRuleApi.getByCustomer(tabCustomerId).then(res => {
      if (isCurrent()) setBillingRules((res.data || []).filter((r: BillingRule) => r.isActive));
    }).catch(() => {});
    return () => { alive = false; };
  }, [tabCustomerId, tabId]);

  // =========== 登録番号（インボイス）===========
  //
  // ⚠️ この節の hook は `handleCellKeyDown` より**後**に置く
  //    （`utils/slipFormHookOrder.test.ts` が宣言順を固定している）。

  /**
   * 選択中の顧客が持っている登録番号の控えを取り直す。
   *
   * ⚠️ `isDirty` を明示的に持ち回すこと。省くと store が「変更あり」を立てて、
   * **保存済みの伝票を開いただけで未保存扱いになる**（入力者の自動補完で同じ事故が起きている）。
   */
  const tabCustomerInvoiceReg = tab?.customerInvoiceRegistration;
  // 取得中かどうか。⚠️ これが無いと「まだ引いていない」と「引いたが空」が
  // 区別できず、顧客を選んだ瞬間に「登録なし」が閃く（元の欠陥）。
  // 失敗しても控えは undefined のまま残り、この効果は依存が動かないので
  // 二度と走らない —— だから小札は「なし」ではなく「未取得」を名乗る
  const [invoiceRegLoading, setInvoiceRegLoading] = useState(false);
  // 引き直しの合図。失敗すると控えは undefined のままで依存が動かず、この効果は
  // 二度と走らない —— 通信が一瞬切れただけでも「未取得」が客を変えるまで居座る。
  // 押されたら数えを 1 つ進めて、もう一度だけ引きに行く（自力で治る道を残す）
  const [invoiceRegAttempt, setInvoiceRegAttempt] = useState(0);
  useEffect(() => {
    if (!tabCustomerId || tabCustomerInvoiceReg !== undefined) { setInvoiceRegLoading(false); return; }
    let alive = true;
    setInvoiceRegLoading(true);
    customerApi.getById(tabCustomerId).then(res => {
      // isDirty は**書く瞬間**の値を store から読む。効果の依存に入れると、
      // 応答を待っている間に打鍵で isDirty が変わるたびに効果が再実行され、
      // 同じ顧客を何度も引きに行く（印刷後の書き戻しと同じ作法へ揃える）
      const current = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
      if (!alive || current?.customerId !== tabCustomerId || current.customerInvoiceRegistration !== tabCustomerInvoiceReg) return;
      const isDirtyNow = current.isDirty;
      setCustomerEvidence({
        customerId: tabCustomerId,
        primaryContactName: res.data?.primaryContactName,
        primaryContactPhone: res.data?.primaryContactPhone,
        phone: res.data?.phone,
        hasRelatedImages: res.data?.hasRelatedImages,
        totalTransactions: res.data?.totalTransactions,
        visitCount12m: res.data?.visitCount12m,
      });
      // 番号が無い顧客も「取得済み・空」として控える（毎描画で引き直さないため）
      updateFields(tabId, {
        customerInvoiceRegistration: res.data?.invoiceRegistration || '',
        // 差し引きの門が読む住所（扣税）。🔴 <b>顧客主档の住所</b>であって、
        // 証件から読んだ住所ではない（あちらを主档へ入れない規律は V75 から）
        customerAddress: res.data?.address ?? null,
        customerInvoiceRegistrationStatus: res.data?.invoiceRegistrationStatus ?? 'UNVERIFIED',
        customerInvoiceRegistrationVerifiedAt: res.data?.invoiceRegistrationVerifiedAt ?? null,
        customerInvoiceRegistrationVerificationSource: res.data?.invoiceRegistrationVerificationSource ?? null,
        // 名義の開関（V192〔仮番〕）: 屋号と<b>明示の</b>区分。推定の区分では開関を出さない
        customerTradeName: res.data?.tradeName ?? null,
        customerStoredKind: res.data?.customerKind ?? null,
        customerSlipNameFor: tabCustomerId,
        isDirty: isDirtyNow,
      });
    }).catch(() => {}).finally(() => { if (alive) setInvoiceRegLoading(false); });
    return () => { alive = false; };
  }, [tabCustomerId, tabCustomerInvoiceReg, tabId, updateFields, invoiceRegAttempt]);

  /*
   * 再読込のあとも履歴入口を出す（大王裁定 2026-09-16）。
   *
   * 🔴 「🕓N 回」の小札の材料（回数・金額）は<b>客を選んだ瞬間</b>にしか入らない。
   *    下書きから戻したタブには入らないので、再読込すると<b>客は掛かったまま入口だけ消える</b>。
   * ⚠️ 上の 2 つの効果では届かない —— 読み仮名は kana が空のとき、登録番号は番号が
   *    未取得のときだけ走り、下書きはどちらも控えているので再読込では両方とも走らない。
   * ⚠️ 材料が揃っているタブでは走らない（客を選んだ直後は同期に入っているので問い合わせ 0 回）。
   * 🔴 登録番号がまだ未取得のときも走らない —— その場合は下の登録番号の効果が
   *    同じ客を引きに行き、<b>同じ問い合わせが 2 本同時に飛ぶ</b>（その効果が材料も入れる）。
   *    2 本のうち片方が失敗すると画面が「確認中…」のまま固まるので、ここは必ず互い違いにする。
   */
  useEffect(() => {
    if (!tabCustomerId || tabCustomerInvoiceReg === undefined
      || customerEvidence?.customerId === tabCustomerId) return;
    let alive = true;
    customerApi.getById(tabCustomerId).then(res => {
      if (!alive || useSlipTabStore.getState().tabs.find(t => t.id === tabId)?.customerId !== tabCustomerId) return;
      setCustomerEvidence({
        customerId: tabCustomerId,
        primaryContactName: res.data?.primaryContactName,
        primaryContactPhone: res.data?.primaryContactPhone,
        phone: res.data?.phone,
        hasRelatedImages: res.data?.hasRelatedImages,
        totalTransactions: res.data?.totalTransactions,
        visitCount12m: res.data?.visitCount12m,
      });
    }).catch(() => {});
    return () => { alive = false; };
  }, [tabCustomerId, tabCustomerInvoiceReg, customerEvidence?.customerId, tabId]);

  /**
   * 国税庁で法人を探す画面。
   * ⚠️ このページには document レベルの Escape ハンドラが無いので、宿主側の守衛は要らない
   * （明細セルと顧客検索の Escape は要素の onKeyDown で、焦点が picker の中にある間は届かない）。
   */
  const [invoicePickerOpen, setInvoicePickerOpen] = useState(false);
  const invoicePickerTarget = useRef<SlipTabState | null>(null);
  const openInvoicePicker = () => {
    invoicePickerTarget.current = useSlipTabStore.getState().tabs.find(t => t.id === tabId) ?? null;
    setInvoicePickerOpen(true);
  };

  /**
   * picker が返した番号の行き先は、顧客がもう居るかどうかで変わる。
   *
   * ・新規顧客モード → まだ顧客が存在しないので `pendingInvoiceRegistration` に持たせる
   *   （顧客を作るときに `newCustomerPayload` が載せる）
   * ・既存顧客 → **その場で顧客マスタへ書く**。番号は伝票本体には載らない顧客の属性で、
   *   既存の車牌インライン編集も同じ即時保存の作法（保存を伝票に紐づけると、
   *   伝票を保存しないまま閉じたときに番号だけ消える）
   */
  /**
   * 登録番号を消す（大王 2026-10-08: いまは別の番号に替えることしかできず、空にできなかった）。確認は出さない。
   * 後端は空文字を「番号なし」として受け、確認状態も UNVERIFIED・確認元なしへ戻す（CustomerService.update）。
   * 保存前の新規客は、タブが預かっている番号を空にするだけ。
   */
  const handleInvoiceClear = useCallback(() => {
    setInvoicePickerOpen(false);
    if (!tab) return;
    const target = invoicePickerTarget.current;
    if (!target || !isCurrentCustomerRegistration(tab, target) || tab.customerInvoiceRegistration !== target.customerInvoiceRegistration) {
      toast.warning(t('slip.customerIdentity.selectionChanged'));
      return;
    }
    if (!tab.customerId) {
      updateFields(tabId, {
        pendingInvoiceRegistration: '',
        pendingInvoiceRegistrationStatus: 'UNVERIFIED',
        pendingInvoiceRegistrationVerificationSource: 'MANUAL_ENTRY',
      });
      return;
    }
    const customerId = tab.customerId;
    customerApi
      .update(customerId, { invoiceRegistration: '' })
      .then(() => {
        const current = useSlipTabStore.getState().tabs.find(x => x.id === tabId);
        if (current?.customerId !== customerId || current.customerName !== tab.customerName
          || current.customerInvoiceRegistration !== tab.customerInvoiceRegistration) return;
        updateFields(tabId, {
          customerInvoiceRegistration: '',
          customerInvoiceRegistrationStatus: 'UNVERIFIED',
          customerInvoiceRegistrationVerifiedAt: null,
          customerInvoiceRegistrationVerificationSource: null,
          // 顧客マスタを直しただけで伝票を「変更あり」にしない（handleInvoicePick と同じ）
          isDirty: useSlipTabStore.getState().tabs.find(x => x.id === tabId)?.isDirty ?? false,
        });
        toast.success(t('slip.toast.invoiceCleared'));
      })
      .catch((err) => toast.error(getApiErrorMessage(err, t('slip.toast.invoiceSaveFailed'))));
  }, [tab, tabId, updateFields, t]);

  const handleInvoicePick = useCallback(
    (registrationNumber: string, cleanedName: string | undefined, verification: InvoiceVerificationPatch) => {
      setInvoicePickerOpen(false);
      if (!tab) return;
      const target = invoicePickerTarget.current;
      if (!target || !isCurrentCustomerRegistration(tab, target) || tab.customerInvoiceRegistration !== target.customerInvoiceRegistration) {
        toast.warning(t('slip.customerIdentity.selectionChanged'));
        return;
      }
      if (!tab.customerId) {
        updateFields(tabId, {
          pendingInvoiceRegistration: registrationNumber,
          pendingInvoiceRegistrationStatus: verification.invoiceRegistrationStatus,
          pendingInvoiceRegistrationVerificationSource: verification.invoiceRegistrationVerificationSource,
          ...(cleanedName ? { customerName: cleanedName } : {}),
        });
        return;
      }
      const customerId = tab.customerId;
      customerApi
        .update(customerId, {
          invoiceRegistration: registrationNumber,
          ...verification,
          ...(cleanedName ? { name: cleanedName } : {}),
        })
        .then((response) => {
          const current = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
          if (current?.customerId !== customerId || current.customerName !== tab.customerName
            || current.customerInvoiceRegistration !== tab.customerInvoiceRegistration) return;
          updateFields(tabId, {
            customerInvoiceRegistration: registrationNumber,
            customerInvoiceRegistrationStatus: response.data.invoiceRegistrationStatus,
            customerInvoiceRegistrationVerifiedAt: response.data.invoiceRegistrationVerifiedAt,
            customerInvoiceRegistrationVerificationSource: response.data.invoiceRegistrationVerificationSource,
            ...(cleanedName ? { customerName: cleanedName } : {}),
            // 顧客マスタを直しただけで伝票を「変更あり」にしない。
            // 値は**書く瞬間**の store から読む（picker を開いている間に別タブ操作が入りうる）
            isDirty: useSlipTabStore.getState().tabs.find(t => t.id === tabId)?.isDirty ?? false,
          });
          toast.success(t('slip.toast.invoiceSaved'));
        })
        .catch((err) => toast.error(getApiErrorMessage(err, t('slip.toast.invoiceSaveFailed'))));
    },
    [tab, tabId, updateFields, t],
  );

  /** 新規顧客モードの入力欄の赤字（空は「クリア」なのでエラーにしない） */
  const pendingInvoiceError =
    validateInvoiceRegistration(normalizeInvoiceRegistration(tab?.pendingInvoiceRegistration ?? ''));

  // =========== 品名オートコンプリート(ロジック) ===========
  useEffect(() => {
    if (loggedInOperatorId) loadFavorites(loggedInOperatorId);
  }, [loggedInOperatorId, loadFavorites]);

  // 「この人はこの入力でこれを選ぶ」学習（人ごと・本機の localStorage。utils/productQueryLearn.ts）
  const learnLoginCode = useAuthStore(s => s.loginCode);
  const learnStorageKey = useMemo(
    () => learnKey(productSelectorPrefsKey(learnLoginCode, loggedInOperatorId)),
    [learnLoginCode, loggedInOperatorId]
  );
  const [learnLog, setLearnLog] = useState(() => readLearnLog(learnStorageKey, Date.now()));
  useEffect(() => {
    setLearnLog(readLearnLog(learnStorageKey, Date.now()));
    // 商品弾窓で選んだ学習も、開いたままのこの表の候補へ反映する
    const onChanged = (e: Event) => {
      if ((e as CustomEvent<string>).detail === learnStorageKey) setLearnLog(readLearnLog(learnStorageKey, Date.now()));
    };
    window.addEventListener(LEARN_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(LEARN_CHANGED_EVENT, onChanged);
  }, [learnStorageKey]);

  const acInput = acRow !== null ? (tab?.items[acRow]?.productName || '') : '';
  const acSuggestions = useMemo(() => {
    if (acRow === null) return [];
    const input = acInput.trim();
    if (!input) return [];
    // 順位付けは商品選択の弾窓と共用（utils/productSearch.rankProductMatches）
    const result = rankProductMatches(
      products,
      input,
      { ids: favoriteIds, useCount: favoriteUseCount },
      { excludeExact: true, limit: 8, learned: learnedBoost(learnLog, input, Date.now()) }
    );
    acSuggestionsRef.current = result;
    return result;
  }, [acRow, acInput, products, favoriteIds, favoriteUseCount, learnLog]);

  // Reset highlight when suggestions change
  useEffect(() => { setAcHighlight(0); }, [acSuggestions.length]);

  const handleAcSelect = useCallback((product: Product, rowIdx: number) => {
    // 学習: 打った語 → 選んだ商品（語が空・品名そのものなら appendLearn が記録しない）
    const typed = tab?.items[rowIdx]?.productName || '';
    if (typed.trim() && product.id) {
      setLearnLog((cur) => {
        const next = appendLearn(cur, typed, product, Date.now());
        writeLearnLog(learnStorageKey, next);
        return next;
      });
    }
    // 品名を選ぶと単価とダスト率も一緒に上書きされる — 記録に名乗らせる
    markNextChange('product-select');
    updateItem(tabId, rowIdx, {
      ...buildProductPatch(product, tab?.items[rowIdx]),
    });
    setAcRow(null);
    setAcHighlight(0);
    // ⚠️ **tab を依存に載せること。** `updateItem` は zustand のアクション（生成時に1回作られる
    //    ＝永久に同一参照）、`tabId` もタブを変えない限り不変。つまり依存が両方とも安定なので、
    //    載せ忘れると **この callback はタブにつき1回しか作られず、`tab` は初回描画の値に凍る**。
    //    `buildProductPatch` はその `current` で「金額のみの調整行か」を判定するので、
    //    凍った空の行を見て「調整行ではない」と誤判定し、単価とダスト率を書き込む。
    //    すると store 側の `isManualAmountItem(merged)` も false になり、
    //    **運賃・ダスト費の控除額が無警告で消える**（2026-08-09 発見。同日 b93d7cc で
    //    直した実行オプションの stale closure と同じ形）。
    // 📌 `buildProductPatch` の宣言は上（編集ガードの節）へ移したので依存に書ける。
    //    deps が [] で常に同一参照なので、載せても再生成は増えない。
  }, [tab, tabId, updateItem, buildProductPatch, learnStorageKey]);

  const handleAcToggleFav = useCallback((productId: number) => {
    if (!loggedInOperatorId) return;
    toggleFavorite(loggedInOperatorId, productId);
  }, [loggedInOperatorId, toggleFavorite]);



  /**
   * 金額欄の確定: 入力された金額から単価を逆算して反映する。
   * 「この山まとめて 5,000 円」のように金額が先に決まる現場運用のための入口。
   * 金額そのものは書き換えない（常に floor(正味×単価) の計算値のまま）ため、
   * 伝票の印字・後端の再計算・帳簿が矛盾しない。
   */
  const commitAmountDraft = useCallback((idx: number, raw: string) => {
    if (!tab) return;
    const item = tab.items[idx];
    if (!item) return;
    const current = item.amount ? parseInt(item.amount, 10) : null;

    // 空にして確定 → 単価ごと消す（金額だけ消して単価が残ると再計算で復活して混乱する）。
    // ただし調整行は単価が元から空なので、単価を消すだけでは何も起きず、store の
    // 「調整行の金額は温存する」枝によって同じ額が戻ってくる = キーボードで消せない。
    // 行の形で分岐して、調整行は金額そのものを消す。
    if (raw === '' || raw === '-') {
      if (isManualAmountItem(item)) {
        updateItem(tabId, idx, { amount: '', unitPrice: '' });
      } else if (current !== null) {
        updateItem(tabId, idx, { unitPrice: '' });
      }
      return;
    }
    const target = parseInt(raw, 10);
    if (!Number.isFinite(target) || target === current) return; // 変更なしは何もしない

    // 重量群も単価も空の行は、逆算する相手がそもそも無い。ここは「金額だけの調整行」
    // （運賃・ダスト費の控除）の入口として、入力された額をそのまま金額に書く。
    // 判定は行の形そのもの（isManualAmountItem と同じ規則）— 通常行で重量を打ち忘れた
    // ケースとは「単価も空である」ことで区別できる。
    const nothingToDeriveFrom =
      !parseFloat(item.grossWeight) && !parseFloat(item.emptyWeight) &&
      !parseFloat(item.weightDeduction) && !parseFloat(item.dustRate) &&
      !parseFloat(item.unitPrice);
    if (nothingToDeriveFrom) {
      if (isSaleSlip) {
        // 販売は外税なので、入れた額に後から 10% が乗る。「その額そのもの」を
        // 入れたい調整の用途と食い違うため、第一弾では受けない。
        toast.error(t('slip.toast.amountOnlyRowNotAllowedForSale'));
        return;
      }
      // 通常行と同じ 5円取整を通す（大王の裁定 2026-09-16）。ここを素通しにすると
      // 行と伝票合計が違う数字になる。打った額が変わるので、変わったときだけ名乗る。
      const roundedAdjustment = roundAdjustmentAmount(target, tab.slipType);
      if (roundedAdjustment !== target) {
        toast.info(t('slip.toast.adjustmentRoundedToFive', {
          from: target.toLocaleString(),
          to: roundedAdjustment.toLocaleString(),
        }));
      }
      updateItem(tabId, idx, { amount: String(roundedAdjustment) });
      return;
    }

    const net = parseFloat(item.netWeight);
    if (!(net > 0)) {
      toast.error(t('slip.toast.netZeroEnterWeight'));
      return;
    }
    const r = derivePriceFromAmount(net, target, tab.slipType !== 'SALE');
    if (!r.ok) {
      toast.error(r.reason === 'NET_ZERO'
        ? t('slip.toast.netZero')
        : t('slip.toast.unitPriceOverflow'));
      return;
    }
    updateItem(tabId, idx, { unitPrice: priceToInputString(r.price) });
    if (!r.exact) {
      const diff = r.achievedAmount - target;
      toast.info(
        t('slip.toast.amountRounded', {
          target: target.toLocaleString(),
          price: r.price.toLocaleString(undefined, { maximumFractionDigits: 2 }),
          amount: r.achievedAmount.toLocaleString(),
          diff: `${diff > 0 ? '+' : ''}${diff}`,
        }),
        { duration: 6000 }
      );
    }
  }, [tab, tabId, updateItem, isSaleSlip, t]);

  /**
   * ダスト引 kg の確定: 入力された kg から率(%)を逆算して反映する。
   * 「この山は 50kg くらい泥」と重さで見当をつける現場運用のための入口。
   *
   * 保存されるのは率のまま（kg は派生値）。総重量を打ち直せば kg が追随する
   * という関係を壊さないため、逆算しても保存の向きは変えない。
   */
  const commitDustKgDraft = useCallback((idx: number, raw: string) => {
    if (!tab) return;
    const item = tab.items[idx];
    if (!item) return;

    // 空にして確定 → 率ごと消す（kg だけ消して率が残ると再計算で復活して混乱する）
    if (raw === '' || raw === '.') {
      if (item.dustRate) updateItem(tabId, idx, { dustRate: '' });
      return;
    }
    const target = parseFloat(raw);
    if (!Number.isFinite(target) || target < 0) return;

    const base = (parseFloat(item.grossWeight) || 0) - (parseFloat(item.emptyWeight) || 0);
    if (!(base > 0)) {
      toast.error(t('slip.toast.grossZeroForDust'));
      return;
    }
    if (target > base) {
      toast.error(t('slip.toast.dustOverBase', { base }));
      return;
    }
    const rate = calcDustRateFromDeduction(base, target);
    // 逆算した率をそのまま保存（小数4桁まで）。この率で kg を計算し直すと元の kg に戻る
    updateItem(tabId, idx, { dustRate: rate > 0 ? String(rate) : '' });
  }, [tab, tabId, updateItem, t]);

  /** 品名コピー: 現在行の商品を次の空行にコピー */
  const handleCopyProductToNext = useCallback((sourceIdx: number) => {
    if (!guardEdit()) return;
    if (!tab) return;
    const source = tab.items[sourceIdx];
    if (!source.productName) return;
    // ⚠️ 「品名が空」だけで空行と見なさない。金額だけ入れた調整行（運賃・ダスト費の控除）は
    //    品名を付ける前は品名が空なので、貼り先に選ばれてしまう（判定は isCopyTargetRow）
    const nextEmpty = tab.items.findIndex((it, i) => i > sourceIdx && isCopyTargetRow(it));
    if (nextEmpty === -1) return;
    // ⚠️ 単価・ダスト率を素で書かない。調整行に当たると署名が壊れ、store の else 枝で
    //    金額が無警告で消える。品名選択の経路と同じ判断を通す（二重の防御）
    updateItem(tabId, nextEmpty, {
      productId: source.productId,
      productName: source.productName,
      ...(isManualAmountItem(tab.items[nextEmpty])
        ? {}
        : { unitPrice: source.unitPrice, dustRate: source.dustRate, saleDeductionRate: source.saleDeductionRate, priceTaxMode: tab.salePriceTaxMode ?? 'EXCL' }),
    });
  }, [tab, tabId, updateItem, guardEdit]);


  const [candidateContinuation, setCandidateContinuation] = useState<CandidateCounterIntent | null>(null);
  // Selection commits first. Only the next render's current closure may send this exact snapshot.
  useEffect(() => {
    if (!candidateContinuation) return;
    setCandidateContinuation(null);
    const current = useSlipTabStore.getState().getTab(tabId);
    if (!isActive || isLocked || !counterEntry.ready || counterPreparing || !tab || !current
      || useSlipTabStore.getState().activeTabId !== tabId
      || counterDispatchIntentEpoch.current !== candidateContinuation.intentEpoch
      || currentCounterIdentitySessionId() !== candidateContinuation.sessionId
      || currentDispatchDeviceId() !== candidateContinuation.deviceId
      || quickDispatchContext(current, customerSelectionEpoch.current) !== candidateContinuation.context
      || quickDispatchContext(tab, customerSelectionEpoch.current) !== candidateContinuation.context) return;
    void startCounterSession(candidateContinuation);
  }, [candidateContinuation, isActive, isLocked, counterEntry.ready, counterPreparing, tab, tabId, startCounterSession]);

  // ── 処理待ちの確認（Q-20261008-10）──────────────────────────────────────
  // ダイアログは本標签だけを覆うので、閉じずに別の標签へ移れる。「処理が終わっていない」事実は標签の小標・
  // 「待办 N」・標签を閉じるときの注意が読めるよう、ここで導出して store へ書く（入力ではない）。
  const pendingKind: 'print' | 'ledger' | 'sale' | undefined = printConfirmSlipId != null ? 'print'
    : (ledgerConfirmSlip || deferredConfirm?.kind === 'ledger') ? 'ledger'
    : (saleRecordConfirmSlip || deferredConfirm?.kind === 'sale') ? 'sale' : undefined;
  useEffect(() => {
    useSlipTabStore.getState().setPendingConfirm(tabId, pendingKind);
  }, [tabId, pendingKind]);
  // 別の伝票になった（再入力・新規）なら、前の「あとで」は捨てる
  const savedSlipIdForConfirm = tab?.savedSlipId;
  useEffect(() => {
    if (deferredConfirm && deferredConfirm.slip.id !== savedSlipIdForConfirm) setDeferredConfirm(null);
  }, [savedSlipIdForConfirm, deferredConfirm]);
  // 小標が押されたら、「あとで」にした確認を開き直す（見えている標签のときだけ）
  const reopenAt = tab?.confirmReopenAt;
  const reopenHandledRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!reopenAt || reopenAt === reopenHandledRef.current || !isActive || !deferredConfirm) return;
    reopenHandledRef.current = reopenAt;
    if (deferredConfirm.kind === 'ledger') setLedgerConfirmSlip(deferredConfirm.slip);
    else setSaleRecordConfirmSlip(deferredConfirm.slip);
  }, [reopenAt, isActive, deferredConfirm]);

  if (!tab) return null;

  // =========== 顧客解除時のフォールバック（支払方法 + 取引区分） ===========
  // 月結/振込は顧客ID必須（顧客なしでは買掛金を作れない）— 顧客解除時は現金に戻す。
  // 併せて、選んでいた客が売り先だったために自動で「販売」になっていた場合は
  // 「仕入」へ戻す（utils/slipTypeGuard.ts の resolveCustomerDetach）。1 patch・1 toast で
  // 完了させ、「支払方法だけ戻る／区分は残る」という多重レンダーの隙間を作らない。
  /* 「別の人」: サーバーで認定を取り消し、この伝票タブの客の結び付けを外し、受付を読み直す（選択頁が出る）。
     氏名欄の文字は残す（操作員が見て直せる）。客・本次の車牌詳細の扱いは customerDetachFields と同じ */
  const undoAutoRecognition = async (session: CounterSession, target: UndoAutoRecognitionTarget): Promise<void> => {
    await undoCounterAutoRecognition(session.id, { pcTabKey: tabId, intakeId: target.intakeId, intakeSha256: target.intakeSha256, expectedCustomerId: target.customerId });
    const live = useSlipTabStore.getState().getTab(tabId);
    if (live?.customerId === target.customerId) updateFields(tabId, { customerId: undefined, ...customerDetachFields() });
    handleCounterSessionRead(await getCounterSession(session.id));
  };

  const customerDetachFields = (): Partial<SlipTabState> => {
    const { fields, toastMessage } = resolveCustomerDetach(tab, t);
    if (toastMessage) toast.info(toastMessage);
    // 顧客を外したら登録番号の控えも捨てる。残すと、次に別の客を選ぶまでの間
    // 前の客の番号がラベル行に出たままになる（undefined = 未取得へ戻す）
    return { ...fields, customerInvoiceRegistration: undefined };
  };

  // 削除の返事は発行元タブだけへ。遅い返事で別の客／別タブを解除しない。
  const handleCustomerDeleted = (deletedId: number) => {
    deletedCustomerSelections.current.add(`${tabId}:${deletedId}`);
    removeCustomerResult(deletedId);
    const live = useSlipTabStore.getState().getTab(tabId);
    if (!live || live.customerId !== deletedId) return;
    updateFields(tabId, {
      customerId: undefined,
      customerName: '',
      customerNameKana: '',
      customerAddress: undefined,
      customerIsSalesPartner: undefined,
      customerHasSales: undefined,
      customerInvoiceRegistration: undefined,
      customerInvoiceRegistrationStatus: undefined,
      customerInvoiceRegistrationVerifiedAt: undefined,
      customerInvoiceRegistrationVerificationSource: undefined,
    });
    // 車・品目・売買区分・支払方法は今の伝票の事実なので、この解除で触らない。
    if (renderedTabIdRef.current === tabId) {
      customerSelectionEpoch.current += 1;
      setCustomerEvidence(previous => previous?.customerId === deletedId ? null : previous);
    }
  };

  // =========== 取引区分の手動切替 ===========
  // 区分と一緒に行の控除と単価も切替先へ当て直す（裁定 124・大王 2026-11-06 問答卡・utils/productPatch.ts の slipTypeSwitchItemPatch）
  const applySlipTypeSwitch = (target: 'PURCHASE' | 'SALE') => {
    updateFields(tabId, { slipType: target, paymentMethod: 'CASH' });
    const before = useSlipTabStore.getState().getTab(tabId)?.items ?? [];
    const productOf = (item: SlipFormItem) => products.find(p => p.id === item.productId);
    const kinds = new Map<number, SlipTypeSwitchPriceKind>();
    before.forEach((item, idx) => {
      const patch = slipTypeSwitchItemPatch(item, productOf(item), target, salePriceRefs);
      if (!patch) return;
      updateItem(tabId, idx, patch);
      const kind = slipTypeSwitchPriceKind(item.unitPrice, patch, target);
      if (kind) kinds.set(idx, kind);
    });
    const announce = (keptSaleRows: SlipFormItem[] = []) => {
      const notice = slipTypeSwitchPriceNotice(t, [...kinds.values(), ...keptSaleRows.map(() => 'KEPT_SALE' as const)]);
      if (notice) (notice.mustFill ? toast.warning : toast.info)(notice.message, { id: 'slip-type-switch-price', duration: 10000 });
    };
    const keptSaleRows = (rows: SlipFormItem[], refs: Map<string, number> | null) =>
      rows.filter(item => slipTypeSwitchKeepsSalePrice(item, productOf(item), target, refs));
    if (target === 'PURCHASE') {
      // 前回売値がまだ手元に無ければ届いてから言う（保存済みの行があるときだけ。切替は待たせない）
      if (salePriceRefs || !before.some(item => item.itemId != null)) { announce(keptSaleRows(before, salePriceRefs)); return; }
      void loadSalePriceRefs().then(refs => {
        const current = useSlipTabStore.getState().getTab(tabId);
        if (current?.slipType !== 'PURCHASE') return;
        // 待つ間に直した・消した行を数えないよう、届いた時の行で判定する
        announce(keptSaleRows(current.items, refs));
      });
      return;
    }
    if (salePriceRefs || ![...kinds.values()].includes('CLEARED')) { announce(); return; }
    // 前回売値がまだ手元に無い: 空欄のまま取りに行き、届いたら埋めて一言（切替は待たせない）
    void loadSalePriceRefs().then(refs => {
      const current = useSlipTabStore.getState().getTab(tabId);
      if (!current || current.slipType !== 'SALE') return;
      if (refs) kinds.forEach((kind, idx) => {
        const product = productOf(before[idx]);
        const late = kind === 'CLEARED' && product ? slipTypeSwitchLatePrice(before[idx], current.items[idx], product, refs) : null;
        if (!late) return;
        updateItem(tabId, idx, { unitPrice: late, saleSwitchPrice: late });
        kinds.set(idx, 'TO_SALE');
      });
      announce();
    });
  };

  // いま選ばれている客から見た既定と違う方向へ切り替えるときだけ大字大確認を挟む
  // （utils/slipTypeGuard.ts の shouldConfirmManualSwitch）。既定へ戻す方向、
  // または顧客未選択のまま仕入を選ぶ操作は確認なしで即座に切り替わる。
  const handleSlipTypeToggle = (target: 'PURCHASE' | 'SALE') => {
    if (target === (tab.slipType || 'PURCHASE')) return;
    const apply = () => applySlipTypeSwitch(target);
    if (shouldShowManualSwitchConfirm(tab, target, useLayoutStore.getState().skipSlipTypeSwitchConfirm)) {
      setSlipTypeConfirm({
        mode: 'switch',
        copy: buildSlipTypeConfirmCopy({ mode: 'switch', target, customerName: tab.customerName }, t),
        onConfirm: () => { setSlipTypeConfirm(null); apply(); },
      });
      return;
    }
    apply();
  };

  // =========== 車号入力 ===========
  const handlePlateNoChange = (raw: string) => {
    const half = raw.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
    const sanitized = half.replace(/[^0-9]/g, '').slice(0, 4);
    // 正規化後の車号が同じなら、別の車・顧客への切り替えではない。
    if (sanitized === tab.plateNo) return;
    if (newCustomerMode) {
      setNewCustomerMode(false);
      setPlateDetailOpen(false);
    }
    updateFields(tabId, { plateNo: sanitized, visitPlateDetailEdits: undefined, vehicleFromMaster: undefined, plateNoChoices: undefined });
    // 🔴 客は外さない（大王 2026-11-06 問答卡 A「客户留着，只改本单」）。番号はこの伝票だけ・档案の車号は変えない・
    //    旧名で新しい客を作らない・月結も現金へ戻さない。別の人なら候補を押す／氏名を打ち替える（どちらも従来の門を通る）
    if (tab.customerId) {
      const edit = plateEditKeepingCustomer(tab, sanitized);
      updateFields(tabId, { ...edit, plateEditedUnderCustomerId: tab.customerId });
      setPlateConfirmed(plateConfirmedAfterEdit(edit));
    }
    // 車号のみで独立検索（顧客名を使わない）
    if (sanitized.length >= 1) {
      searchCustomer(sanitized);
    } else {
      clearCustomerResults();
    }
  };
  handlePlateNoChangeRef.current = handlePlateNoChange;

  // =========== 車牌詳細 一括クリア ===========
  const doClearAllPlate = () => {
    updateFields(tabId, { pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '',
      visitPlateDetailEdits: markVisitPlateEdit(useSlipTabStore.getState().getTab(tabId)?.visitPlateDetailEdits, ['region', 'class', 'kana'], useSlipTabStore.getState().getTab(tabId)?.customerId), vehicleFromMaster: undefined });
    setPlateConfirmed(false);
    // 今回来店の控えだけを消す。会社主档の車は顧客管理で明示的に変更する。
  };

  const handleClearAllPlate = () => { doClearAllPlate(); };

  // =========== 車牌詳細 確定 ===========
  const handleConfirmPlate = async (): Promise<boolean> => {
    if (plateSaveInFlight.current || isLocked || !isActive) return false;
    const region = tab.pendingPlateRegion;
    const cls = tab.pendingPlateClass;
    const kana = tab.pendingPlateKana;
    const base = plateEditorBase && plateEditorBase.customerId === tab.customerId ? plateEditorBase : {
      customerId: tab.customerId, region, plateClass: cls, kana,
    };
    // 🔴 「完了」＝選んだ客の主档の車牌（地名・分類・かな）を<b>本次の最新値へ更新する</b>（大王 Q-20261007-27「这个客户的数据应该被更新」）。
    //    主档が空でも値があっても更新・上書き確認は出さない（弹窗は askOverwrite={false}）・変わった欄だけ PATCH・個人も会社も同じ規則
    //    （会社は複数車でも主档には「最近使った車」が残る＝大王の要求）。車牌は車両の属性で身元ではない
    //    （10-04「PC で選んだ老客の主档は自動で変えない」は姓名・住所・証件）。base は弹窗を開いた時点の主档の値。
    //    🔴 ただし档案の車ではない車（履歴の車）は<b>この伝票だけ</b>に記録し档案へ書かない（裁定 204・plateDetailsGoToMaster）。
    type PlateBase = { region: string; plateClass: string; kana: string };
    // 🔴 空の欄は書かない（A #622 P1）: 後端は空文字を「その欄を消す」と読むので、操作員が欄を空にして／一括クリアして「完了」を
    //    押すと主档の値が消える。「更新」は値のこと — 空は値ではない。主档に値が有れば、本次が空でも残す（本次タブだけが空になる）。
    const diffFrom = (b: PlateBase) => ({
      ...(region && region !== b.region ? { plateRegion: region } : {}),
      ...(cls && cls !== b.plateClass ? { plateClass: cls } : {}),
      ...(kana && kana !== b.kana ? { plateKana: kana } : {}),
    });
    plateSaveInFlight.current = true;
    setPlateSaving(true);
    try {
      // 09-30 の 2b43c24be 以降この呼び出しが無く、弹窗の「保存到：{name}」は偽りで、档案は永遠に空だった
      // （候補は「待確認」のまま・次回も入れ直し・iPad/OCR にも届かない）。失敗は静かに飲まず、下の catch がエラーを出して完了にしない。
      if (tab.customerId) {
        let usedBase: PlateBase = base;
        let updated: Customer | undefined;
        let wrote: ReturnType<typeof diffFrom> = {};
        // 変えた欄が有るときだけ档案を読む。比べるのは今の档案の車号（候補行や下書きの値は古いことがある）
        const edited = diffFrom(base);
        const thisSlipOnly = Object.keys(edited).length > 0 && !plateDetailsGoToMaster(tab.plateNo,
          (await customerApi.getById(tab.customerId)).data.plateNo, tab.customerId, tab.chosenHistoryCar);
        // 他の担当者が先に更新した（409）ときは、返ってきた最新の主档を基準に静かに 1 回だけやり直す。それでも駄目なら報告する
        for (let attempt = 0; !thisSlipOnly; attempt++) {
          wrote = diffFrom(usedBase);
          if (!Object.keys(wrote).length) break; // 最新の主档がすでに本次の値と同じ
          try {
            updated = (await customerApi.updatePlateDetails(tab.customerId, {
              expectedPlateRegion: usedBase.region,
              expectedPlateClass: usedBase.plateClass,
              expectedPlateKana: usedBase.kana,
              ...wrote,
            })).data;
            break;
          } catch (err) {
            const response = (err as { response?: { status?: number; data?: { current?: Customer } } } | null)?.response;
            const latest = response?.data?.current;
            if (attempt === 0 && response?.status === 409 && latest) {
              usedBase = { region: latest.plateRegion || latest.region || '', plateClass: latest.plateClass || '', kana: latest.plateKana || '' };
              continue;
            }
            throw err;
          }
        }
        if (updated) {
          updateCustomerResult(updated);
          const parts = [wrote.plateRegion, wrote.plateClass, wrote.plateKana].filter(Boolean).join(' ');
          toast.success(parts ? t('slip.plate.saved', { parts }) : t('slip.plate.cleared'));
        }
        if (thisSlipOnly) {
          toast.success(t('slip.plate.savedThisSlipOnly', { parts: [edited.plateRegion, edited.plateClass, edited.plateKana].filter(Boolean).join(' ') }));
        }
        setPlateEditorBase({
          customerId: tab.customerId,
          region: updated?.plateRegion ?? region,
          plateClass: updated?.plateClass ?? cls,
          kana: updated?.plateKana ?? kana,
        });
        const settled = useSlipTabStore.getState().tabs.find(candidate => candidate.id === tabId);
        if (settled?.customerId !== tab.customerId || settled?.pendingPlateRegion !== region ||
          settled?.pendingPlateClass !== cls || settled?.pendingPlateKana !== kana) return false;
        setPlateConfirmed(true);
        return true;
      }
      const current = useSlipTabStore.getState().tabs.find(candidate => candidate.id === tabId);
      if (current?.customerId !== tab.customerId || current?.pendingPlateRegion !== region ||
        current?.pendingPlateClass !== cls || current?.pendingPlateKana !== kana) return false;
      setPlateConfirmed(true);
      setPlateEditorBase({ customerId: tab.customerId, region, plateClass: cls, kana });
      return true;
    } catch (err) {
      const response = (err as { response?: { status?: number; data?: { current?: Customer } } } | null)?.response;
      if (response?.status === 409 && response.data?.current) {
        const current = response.data.current;
        setPlateEditorBase({
          customerId: current.id,
          region: current.plateRegion || current.region || '',
          plateClass: current.plateClass || '',
          kana: current.plateKana || '',
        });
      }
      toast.error(getApiErrorMessage(err, t('slip.plate.saveFailedShort')));
      return false;
    } finally {
      plateSaveInFlight.current = false;
      setPlateSaving(false);
    }
  };

  // plate filtering now handled inside CustomerSearchDropdown

  // =========== 顧客選択 ===========
  const handleTransactionProfileChoice = async (selection: TransactionDisplaySelection): Promise<void> => {
    const shown = counterMismatchSourceRef.current;
    const context = transactionProfileContext(shown);
    const submitted = useSlipTabStore.getState().getTab(tabId);
    const epoch = customerSelectionEpoch.current;
    const savedSource = shown?.id === savedProfileSessionRef.current?.id && savedProfileCurrent(shown,submitted);
    if (!shown || !context || !submitted || !shown.signedAt || !shown.collectedAt || (!savedSource && !counterReceiptCurrent(shown))) throw new Error(t('transactionProfileChoice.waitCollected'));
    if (!context.ready || !context.canReselect || (submitted.savedSlipId != null && (context.slipId !== submitted.savedSlipId || context.expectedSlipVersion !== submitted.savedSlipVersion))) throw new Error(t('transactionProfileChoice.readOnly'));
    const vehicleKey = (value: SlipTabState) => JSON.stringify([value.plateNo,value.pendingPlateRegion ?? '',value.pendingPlateClass ?? '',value.pendingPlateKana ?? '']);
    const current = () => {
      const live = useSlipTabStore.getState().getTab(tabId);
      const receipt = transactionProfileContext(savedSource ? savedProfileSessionRef.current : counterLatestSessionRef.current);
      return !!live && renderedTabIdRef.current === tabId && useSlipTabStore.getState().activeTabId === tabId
        && live.counterResetAt === submitted.counterResetAt && live.customerId === submitted.customerId
        && live.savedSlipId === submitted.savedSlipId && live.savedSlipVersion === submitted.savedSlipVersion
        && live.transactionAddress === submitted.transactionAddress
        && live.customerName === submitted.customerName && vehicleKey(live) === vehicleKey(submitted)
        && epoch === customerSelectionEpoch.current && (savedSource ? savedProfileSessionRef.current?.id === shown.id && savedProfileCurrent(savedProfileSessionRef.current,live) : currentCounterIdentitySessionId() === shown.id) && !counterSessionDiscarded(shown.id)
        && receipt?.accountSelectionVersion === context.accountSelectionVersion && receipt.identityVersion === context.identityVersion
        && receipt.vehicleVersion === context.vehicleVersion;
    };
    const source = (option: TransactionDisplaySelection['nameChoice'], value: string) => option === 'CUSTOM'
      ? {source:'CUSTOM' as const,customValue:value} : {source:option === 'CONFIRMED' ? 'CONFIRMED_IDENTITY' as const : 'REGISTERED' as const};
    const request = {pcTabKey:tabId,
      accountSelectionVersion:context.accountSelectionVersion,identityVersion:context.identityVersion,vehicleVersion:context.vehicleVersion,
      expectedChoiceRev:context.expectedChoiceRev !== undefined ? context.expectedChoiceRev : transactionProfileChoice(shown)?.choiceRev ?? null,
      name:source(selection.nameChoice,selection.name),address:source(selection.addressChoice,selection.address),
      ...(submitted.savedSlipId != null ? {slipId:submitted.savedSlipId,expectedSlipVersion:submitted.savedSlipVersion ?? undefined} : {})};
    let fresh: CounterSession | undefined;
    let selected;
    const submittedChoice = (receipt: CounterSession) => submitted.savedSlipId != null ? transactionProfilePendingChoice(receipt) : transactionProfileChoice(receipt);
    try { selected = await chooseCounterTransactionProfile(shown.id,request); }
    catch (error) {
      // A missing response is not proof the server failed. Read once; never replay the POST blindly.
      if ((error as {response?:unknown})?.response || !current()) throw error;
      fresh = await loadTransactionProfile(await getCounterSession(shown.id),submitted);
      const recovered = submittedChoice(fresh);
      if (!current() || !recovered || recovered.choiceRev === request.expectedChoiceRev
        || recovered.name.source !== request.name.source || recovered.address.source !== request.address.source
        || recovered.name.value !== selection.name || recovered.address.value !== selection.address) throw error;
      selected = recovered;
    }
    if (!current()) throw new Error(t('slip.print.savedContextChanged'));
    fresh ??= await loadTransactionProfile(await getCounterSession(shown.id),submitted);
    if (!current() || !transactionProfileContext(fresh)?.ready || !transactionProfileContext(fresh)?.canReselect
      || submittedChoice(fresh)?.choiceRev !== selected.choiceRev) throw new Error(t('slip.print.savedContextChanged'));
    const receipt = submittedChoice(fresh)!;
    if (submitted.savedSlipId != null) updateFields(tabId,{customerName:receipt.name.value,transactionAddress:receipt.address.value,transactionProfileChoice:receipt});
    counterMismatchSourceRef.current = fresh;
    if (savedSource) { savedProfileSessionRef.current = fresh; setSavedProfileSession(fresh); }
    else { collectedCounterSessionRef.current = fresh; handleCounterSessionRead(fresh); }
    setNameMismatch(null);
  };
  autoApplyProfileRef.current = handleTransactionProfileChoice;
  const handleTransactionNameChoice = async (choice: 'ORDER_NAME' | 'DOCUMENT_NAME') => {
    const shown=counterMismatchSourceRef.current;const visitor=separateVisitor(shown);
    const submitted=useSlipTabStore.getState().getTab(tabId);const epoch=customerSelectionEpoch.current;
    if(!shown || !visitor || !submitted || counterNameChoiceBusy || submitted.customerId!==visitor.accountId
      || submitted.plateNo!==visitor.plateNo || !shown.collectedAt || !counterReceiptCurrent(shown)) return;
    const current=()=>{
      const live=useSlipTabStore.getState().getTab(tabId);const receipt=counterLatestSessionRef.current;
      return renderedTabIdRef.current===tabId && useSlipTabStore.getState().activeTabId===tabId && live?.counterResetAt===submitted.counterResetAt
        && live?.customerId===visitor.accountId && live.plateNo===visitor.plateNo && live.customerName===submitted.customerName
        && epoch===customerSelectionEpoch.current && currentCounterIdentitySessionId()===shown.id && !counterSessionDiscarded(shown.id)
        && separateVisitor(receipt)?.version===visitor.version;
    };
    setCounterNameChoiceBusy(true);
    try {
      const selected=await chooseCounterDisplayName(shown.id,{pcTabKey:tabId,visitorVersion:visitor.version,
        expectedChoiceVersion:transactionNameChoice(shown)?.version ?? null,choice});
      if(!current()) return;
      const fresh=await getCounterSession(shown.id);
      if(!current() || separateVisitor(fresh)?.version!==visitor.version || transactionNameChoice(fresh)?.version!==selected.version) return;
      counterMismatchSourceRef.current=fresh;collectedCounterSessionRef.current=fresh;
      handleCounterSessionRead(fresh);setNameMismatch(null);
    } catch(error) { if(current()) toast.error(getApiErrorMessage(error,t('counterMismatch.chooseBeforeSave'))); }
    finally {setCounterNameChoiceBusy(false);}
  };

  const isDocumentChoiceReception = (s: CounterSession) => {
    const resolution = parseIdentityResolution(s.identityResolution);
    return s.mode !== 'SALE' && !isCorporateQuick(s) && !isCorporateCounter && s.partyConfirmedCustomerId == null
      && (resolution?.outcome === 'ONE' || resolution?.outcome === 'AMBIGUOUS');
  };
  const captureDocumentChoice = (s: CounterSession): DocumentChoiceSource => ({
    tabId, sessionId: s.id, intakeId: s.intakeId, intentEpoch: counterDispatchIntentEpoch.current,
    deviceId: currentDispatchDeviceId(), resetAt: useSlipTabStore.getState().getTab(tabId)?.counterResetAt,
  });
  const confirmDocumentCustomer = async (customer: Customer, shown: CounterSession): Promise<void> => {
    const resolution = parseIdentityResolution(shown.identityResolution);
    const document = currentDocumentChoice(resolution, shown.intakeId);
    const submitted = useSlipTabStore.getState().getTab(tabId);
    if (!document || !submitted || !documentChoiceCandidateIds(resolution, shown.intakeId).includes(customer.id)
      || documentChoiceFlightRef.current || isCorporateCounter) throw new Error(t('slip.customerIdentity.selectionChanged'));
    const source = captureDocumentChoice(shown);
    const expectedOwner = resolution?.pickedCustomerId ?? shown.customerId ?? null;
    const epoch = ++customerSelectionEpoch.current;
    const sourceCurrent = (requirePending: boolean) => {
      const live = useSlipTabStore.getState().getTab(tabId);
      const receipt = counterLatestSessionRef.current;
      const pending = currentDocumentChoice(parseIdentityResolution(receipt?.identityResolution), receipt?.intakeId);
      return !!live && !!receipt && renderedTabIdRef.current === tabId && useSlipTabStore.getState().activeTabId === tabId
        && source.intentEpoch === counterDispatchIntentEpoch.current && source.deviceId === currentDispatchDeviceId()
        && source.resetAt === live.counterResetAt && epoch === customerSelectionEpoch.current
        && live.customerId === submitted.customerId && live.customerName === submitted.customerName
        && live.plateNo.trim() === (receipt.plateNo || '').trim() && source.sessionId === currentCounterIdentitySessionId()
        && counterReceiptCurrent(receipt) && receipt.id === shown.id && receipt.intakeId === document.intakeId
        && receipt.mode !== 'SALE' && !isCorporateQuick(receipt)
        && (!pending || pending.intakeSha256 === document.intakeSha256)
        && (!requirePending || (!!pending && receipt.status === 'IN_PROGRESS' && receipt.step === 'PROFILE'
          && !receipt.signedAt && !receipt.collectedAt && !receipt.slipId
          && documentChoiceCandidateIds(parseIdentityResolution(receipt.identityResolution), receipt.intakeId).includes(customer.id)));
    };
    const changed = () => new Error(t('slip.customerIdentity.selectionChanged'));
    const matches = (value: CounterDocumentCustomerChoiceContext) => value.sessionId === shown.id && value.pcTabKey === tabId
      && value.intakeId === document.intakeId && value.intakeSha256 === document.intakeSha256;
    const flight = {}; documentChoiceFlightRef.current = flight;
    try {
      if (!sourceCurrent(true)) throw changed();
      const context = await getCounterDocumentCustomerChoice(shown.id, tabId);
      if (!sourceCurrent(true) || !matches(context) || context.expectedPcCustomerId !== expectedOwner) throw changed();
      // Exact source + owner CAS. Extra metadata from a GET response must never become a POST command.
      const chosen = await chooseCounterDocumentCustomer(shown.id, { pcTabKey: tabId, intakeId: document.intakeId,
        intakeSha256: document.intakeSha256, expectedPcCustomerId: context.expectedPcCustomerId, chosenCustomerId: customer.id });
      if (!sourceCurrent(false) || !matches(chosen) || chosen.expectedPcCustomerId !== customer.id) throw changed();
      const fresh = await getCounterSession(shown.id);
      if (!sourceCurrent(false) || fresh.id !== shown.id || fresh.pcTabKey !== tabId || fresh.intakeId !== document.intakeId
        || fresh.customerId !== customer.id || fresh.mode === 'SALE' || isCorporateQuick(fresh)) throw changed();
      // Identity recovery is not normal customer reselection: preserve this visit's manually entered fields and items.
      if (submitted.customerId !== customer.id) updateFields(tabId, { customerId: customer.id,
        customerAddress: customer.address ?? null, customerInvoiceRegistration: customer.invoiceRegistration,
        customerInvoiceRegistrationStatus: customer.invoiceRegistrationStatus,
        customerInvoiceRegistrationVerifiedAt: customer.invoiceRegistrationVerifiedAt,
        customerInvoiceRegistrationVerificationSource: customer.invoiceRegistrationVerificationSource,
        customerIsSalesPartner: customer.isSalesPartner === true, customerHasSales: customer.hasSales === true });
      handleCounterSessionRead(fresh);
      setCounterSession(previous => previous?.id === shown.id ? { ...previous, who: customer.name } : previous);
    } finally {
      if (documentChoiceFlightRef.current === flight) documentChoiceFlightRef.current = null;
    }
  };
  // 同じ受付の顧客検索は、本次の車両を変更する操作ではない。
  const documentRechooseVisitCurrent = () => {
    const source = documentRechooseRef.current;
    const current = useSlipTabStore.getState().getTab(tabId);
    const receipt = counterLatestSessionRef.current;
    return !!source && !!current && !!receipt && source.tabId === tabId
      && renderedTabIdRef.current === tabId && useSlipTabStore.getState().activeTabId === tabId
      && source.intentEpoch === counterDispatchIntentEpoch.current
      && source.deviceId === currentDispatchDeviceId() && source.resetAt === current.counterResetAt
      && source.sessionId === currentCounterIdentitySessionId() && counterReceiptCurrent(receipt)
      && receipt.id === source.sessionId && receipt.intakeId === source.intakeId
      && receipt.status === 'IN_PROGRESS' && receipt.step === 'PROFILE'
      && !receipt.signedAt && !receipt.collectedAt && !receipt.slipId
      && isDocumentChoiceReception(receipt) && current.plateNo.trim() === (receipt.plateNo || '').trim();
  };
  /** 法人の「本次司机」で押した司機（無ければ新司機＝証件を読んで登録）を、いまの会社のまま受付へ渡す（Q-20261008-16） */
  const pickCorporateDriver = async (contact?: CustomerContact) => {
    try {
      const current = await readCounterCustomer();
      if (!current.corporate || !current.company) throw new Error(t('counterQuick.companyRequired'));
      await selectCustomer(current.company, { contact, continueToCounter: true, preserveVehicleDetails: true });
    } catch (error) { toast.error(getApiErrorMessage(error, t('counterQuick.sendFailed'))); }
  };
  /** この開単タブの受付が会社待ちか（客が OCR で「法人」を選び、会社も PC の指定もまだ無い）。最後に決めるのは後端 */
  const awaitingCompanySession = (): CounterSession | null => {
    const s = counterLatestSessionRef.current;
    return s && s.pcTabKey === tabId && counterAwaitsPcCompany(s) ? s : null;
  };
  /**
   * 🔴 会社待ちの受付へ、PC が決めた会社を指定する（2026-10-10 P0・死路の出口）。入口は 2 つ —— 顧客欄で既存の会社を選んだ時と、
   * 新しい会社を「顧客登録」で作った時（Q 報告 10:25 平野産業: 新しい会社は選ぶ相手が無く、以前はここへ来なかった）。
   * 可否は後端 pcCompanyAssignBlocker の 1 か所。不可なら理由を出し、出口は取消→再派単のまま。
   */
  const assignAwaitingCompany = async (customerId: number, name: string, source?: 'AUTO_CREATED') => {
    const awaiting = awaitingCompanySession();
    if (!awaiting) return;
    try {
      await assignCounterPcCompany(awaiting.id, tabId, customerId, source);
      const assigned = await getCounterSession(awaiting.id);
      if (assigned.id === awaiting.id && assigned.pcTabKey === tabId) handleCounterSessionRead(assigned);
      toast.success(t(source ? 'slip.counterCompany.autoCreated' : 'slip.counterCompany.assigned', { name }));
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('slip.counterCompany.assignFailed')));
    }
  };
  /**
   * 「顧客登録」の本体（押したとき）。会社待ちの受付なら会社（CORPORATE）として作り、そのまま受付へ指定する。
   * 🔴 大王 2026-10-10: 会社待ちで顧客欄に会社名だけが入っていれば、押さなくても同じこれを自動で通す（source=AUTO_CREATED）。
   * @return 作れたら true
   */
  const registerTypedCustomer = async (tab: SlipTabState, source?: 'AUTO_CREATED'): Promise<boolean> => {
    if (!tab.customerName?.trim()) {
      toast.error(t('slip.toast.customerNameRequired'));
      customerNameRef.current?.focus();
      return false;
    }
    // 形が違う番号のまま作らせない（作れてしまうと、番号だけ黙って落ちる）
    if (!isPendingInvoiceValid(tab)) {
      toast.error(t('slip.invoice.invalid'));
      return false;
    }
    /* 🔴 客が OCR で「法人」を選んで会社を待っている受付なら、作る客は会社（区分 CORPORATE）。
       「山田商店」のように法人格の表記が無い社名でも、後端の「法人か」の判定を通って受付へ指定できるように */
    const companyFor = awaitingCompanySession();
    // 🔴 作る前に同じ登録番号の既存客を探す（候補があれば弾窓で選ばせる・BOARD #98 ⑤）
    if (!(await registrationClear(newCustomerPayload(tab, { company: !!companyFor })))) return false;
    // 🔴 同名の確認（裁定 227）。この釦は伝票を保存しないので、選んだらそこで終わり。自動作成（source）は受付の途中なので聞かない
    if (!source && (await sameNameClear(tab)) !== 'new') return false;
    try {
      // ⚠️ 手で組まない（performSave / NewSlip と同じ形を1本化してある）
      const custRes = await customerApi.create(newCustomerPayload(tab, { company: !!companyFor }));
      if (!isCurrentCustomerRegistration(useSlipTabStore.getState().tabs.find(t => t.id === tabId), tab)) {
        toast.warning(t('slip.customerIdentity.selectionChanged'));
        return false;
      }
      // 新規顧客は必ず非買家 — 販売のまま残っていたら仕入へ回落する
      const fallback = resolveRegisteredNewCustomer(tab, t);
      // 「たったいま作った顧客」の証拠（上の performSave 側と対）
      setJustRegisteredCustomerId(custRes.data.id);
      updateFields(tabId, {
        customerId: custRes.data.id,
        // 顧客ができた瞬間に番号の持ち主が移る。控えを移して pending は空にする
        //（両方に残すと、次に顧客を外したとき古い番号が復活する）
        customerInvoiceRegistration: normalizeInvoiceRegistration(tab.pendingInvoiceRegistration ?? ''),
        customerInvoiceRegistrationStatus: custRes.data.invoiceRegistrationStatus ?? 'UNVERIFIED',
        customerInvoiceRegistrationVerifiedAt: custRes.data.invoiceRegistrationVerifiedAt ?? null,
        customerInvoiceRegistrationVerificationSource:
          custRes.data.invoiceRegistrationVerificationSource ?? null,
        pendingInvoiceRegistration: '',
        pendingInvoiceRegistrationStatus: 'UNVERIFIED',
        pendingInvoiceRegistrationVerificationSource: 'MANUAL_ENTRY',
        ...fallback.fields,
      });
      if (fallback.toastMessage) toast.info(fallback.toastMessage, { id: 'slip-type-auto' });
      setNewCustomerMode(false);
      // 車牌は消さない。ここで消すと、登録直後に表示へ切り替わる
      // 「車牌詳細」欄が空になり、さらに**その伝票の控えにも車牌が載らない**
      //（伝票本文の plateRegion/Class/Kana は同じ pendingPlate* を読む）。
      toast.success(t('slip.toast.customerRegistered', { name: tab.customerName }));
      if (companyFor) await assignAwaitingCompany(custRes.data.id, custRes.data.name ?? tab.customerName, source);
      return true;
    } catch (err) {
      const response = typeof err === 'object' && err !== null && 'response' in err
        ? (err as { response?: { status?: number; data?: { message?: string } } }).response
        : undefined;
      const raw = response?.data?.message ?? (err instanceof Error ? err.message : '');
      const isDup = response?.status === 409
        || raw.includes('uk_customer_plate_full')
        || raw.includes('duplicate key');
      toast.error(isDup
        ? t('slip.toast.customerDuplicate')
        : t('slip.toast.customerRegisterFailed'));
    }
    return false;
  };

  /* 🔴 大王 2026-10-10（総司令転達）「新しい会社は系统自动建档，不要再按『登記客户』」:
     客が OCR で「法人」を選んで会社を待っている受付（後端 awaitingPcCompany）・タブに顧客なし・顧客欄に会社名 → PC が自動で決める。
     ① 同じ会社（同名・同じ登録番号の法人）が在れば後端がそれを指定（複数なら番号の最小・一行知らせる・署名前は顧客欄で選び直せる）
     ② 無ければ「顧客登録」と同じ道で会社として作り、AUTO_CREATED で指定。打鍵ごとには動かない（顧客名欄に焦点がある間は待ち、離れてから 1 回）。
     同じ受付では 1 回だけ（後端も冪等）。失敗は理由を出し、出口は「顧客登録」の欄と取消→再派単のまま。 */
  const autoAssignNewCompany = async (sessionId: string) => {
    const live = useSlipTabStore.getState().getTab(tabId);
    const name = live?.customerName?.trim();
    if (!live || live.customerId || !name) return;
    /* 🔴 A 審 P2: 打った途中の名前（「久野」）で作らない。操作員が候補から選び始めた（選択の世代が進んだ）・顧客が入った・
       名前が変わったなら、作る直前でやめる（選んだ会社は従来の手選びの道で指定される） */
    const epoch = customerSelectionEpoch.current;
    const stillTyped = () => {
      const now = useSlipTabStore.getState().getTab(tabId);
      return !!now && !now.customerId && now.customerName.trim() === name && customerSelectionEpoch.current === epoch;
    };
    try {
      const result = await autoAssignCounterPcCompany(sessionId, tabId, name, live.pendingInvoiceRegistration?.trim() || undefined);
      if (result.outcome === 'NONE') {
        if (!stillTyped()) return;
        // 車牌詳細の入力が途中（不正）なら作らない（「顧客登録」の欄に残る・ボタンと同じ条件）
        if (useSlipTabStore.getState().hasInvalidPlateEditor(tabId)) { toast.error(t('plateQuick.invalid')); return; }
        await registerTypedCustomer(live, 'AUTO_CREATED');
        return;
      }
      const assigned = await getCounterSession(sessionId);
      if (assigned.id === sessionId && assigned.pcTabKey === tabId) handleCounterSessionRead(assigned);
      if (result.outcome !== 'ASSIGNED' || result.customerId == null) return;
      const { data: company } = await customerApi.getById(result.customerId);
      const now = useSlipTabStore.getState().getTab(tabId);
      if (!now || now.customerId || now.customerName.trim() !== name) return;
      applyCustomerSelection(company, true);
      const address = company.address?.trim() || t('slip.counterCompany.noAddress');
      if ((result.sameNameCount ?? 0) > 1) {
        toast.warning(t('slip.counterCompany.autoSameName', { name: company.name, id: company.id, address, count: result.sameNameCount ?? 0 }), { duration: 20000 });
      } else {
        toast.success(t('slip.counterCompany.autoMatched', { name: company.name, id: company.id, address }), { duration: 10000 });
      }
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('slip.counterCompany.assignFailed')));
    }
  };
  autoAssignNewCompanyRef.current = autoAssignNewCompany;
  const selectCustomer = async (candidate: Customer, intent?: CustomerCandidateSelectionIntent,
    documentSource?: DocumentChoiceSource | null): Promise<void> => {
    const selectionKey = `${tabId}:${candidate.id}`;
    if (deletedCustomerSelections.current.has(selectionKey)) return;
    // Repeated clicks cannot post a second mutation while the first outcome is unknown.
    if (documentSource && documentChoiceFlightRef.current) return;
    const epoch = ++customerSelectionEpoch.current;
    // 会社待ちの受付で操作員が手で選び始めた → この受付の自動決定はしない（待っている自動の計時を空振りさせる・A 審 P2）
    if (awaitingCompanySession()) autoCompanyDoneRef.current = counterLatestSessionRef.current?.id ?? autoCompanyDoneRef.current;
    driverPickRef.current = intent?.contact && intent.contact.customerId === candidate.id
      ? { customerId: candidate.id, contact: intent.contact } : null;
    setDriverPick(driverPickRef.current ? { customerId: candidate.id, id: driverPickRef.current.contact.id, name: driverPickRef.current.contact.name } : null);
    setPlateLastDriver({ customerId: candidate.id, contactId: candidate.slipPlateLastContactId ?? null });
    const submitted = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
    if (!submitted) return;
    getPcTrace(pcTraceKeyRef.current)?.milestone('CUSTOMER_PICKED', { candidates: customerResults.length, pickedIndex: customerResults.findIndex(c => c.id === candidate.id) });
    getPcTrace(pcTraceKeyRef.current)?.markFilled('customerName', 'PICKED'); // 客名は打たずに候補から入った（値は残さない）
    // Capture the click before invoice reads or confirmation. Finishing selection cannot renew an expired handoff.
    const deviceId = currentDispatchDeviceId();
    const continueIntent = intent?.continueToCounter && deviceId ? {
      deviceId, intentEpoch: counterDispatchIntentEpoch.current, sessionId: currentCounterIdentitySessionId(),
      entryContext: quickDispatchContext(submitted, epoch),
    } : null;
    const documentCurrent = () => {
      const current = useSlipTabStore.getState().getTab(tabId);
      const receipt = counterLatestSessionRef.current;
      return !!documentSource && !!current && !!receipt && documentSource.tabId === tabId
        && renderedTabIdRef.current === tabId && useSlipTabStore.getState().activeTabId === tabId
        && documentSource.intentEpoch === counterDispatchIntentEpoch.current
        && documentSource.deviceId === currentDispatchDeviceId()
        && documentSource.resetAt === current.counterResetAt && epoch === customerSelectionEpoch.current
        && current.customerId === submitted.customerId && current.customerName === submitted.customerName
        && documentSource.sessionId === currentCounterIdentitySessionId() && counterReceiptCurrent(receipt)
        && receipt.id === documentSource.sessionId && receipt.intakeId === documentSource.intakeId
        && !deletedCustomerSelections.current.has(selectionKey);
    };
    const finishSelection = async (customer: Customer) => {
      let fresh: CounterSession | null = null;
      if (documentSource) {
        const flight = {};documentChoiceFlightRef.current = flight;
        try {
          if (!documentCurrent()) throw new Error(t('slip.customerIdentity.selectionChanged'));
          const receipt = counterLatestSessionRef.current!;
          if (receipt.status !== 'IN_PROGRESS' || receipt.step !== 'PROFILE' || receipt.signedAt || receipt.collectedAt || receipt.slipId)
            throw new Error(t('slip.customerIdentity.resolutionBlocked'));
          const context = await getCounterDocumentCustomerChoice(documentSource.sessionId, documentSource.tabId);
          if (!documentCurrent()) return;
          const matchesSource = (value: CounterDocumentCustomerChoiceContext) => value.sessionId === documentSource.sessionId
            && value.pcTabKey === documentSource.tabId && value.intakeId === documentSource.intakeId
            && Number.isSafeInteger(value.intakeId) && value.intakeId > 0 && /^[0-9a-f]{64}$/.test(value.intakeSha256);
          if (!matchesSource(context) || (context.expectedPcCustomerId !== null
            && (!Number.isSafeInteger(context.expectedPcCustomerId) || context.expectedPcCustomerId <= 0))) {
            throw new Error(t('slip.customerIdentity.selectionChanged'));
          }
          // Capture SHA and nullable CAS from the current server context, never from a master or timestamp.
          const { sessionId, ...body } = context;
          const chosen = await chooseCounterDocumentCustomer(sessionId, { ...body, chosenCustomerId: customer.id });
          if (!documentCurrent()) return;
          if (!matchesSource(chosen) || chosen.intakeSha256 !== context.intakeSha256
            || chosen.expectedPcCustomerId !== customer.id) throw new Error(t('slip.customerIdentity.selectionChanged'));
          fresh = await getCounterSession(sessionId);
          if (!documentCurrent()) return;
          if (fresh.id !== sessionId || fresh.pcTabKey !== documentSource.tabId || fresh.intakeId !== context.intakeId
            || fresh.customerId !== customer.id || fresh.mode === 'SALE' || isCorporateQuick(fresh)) {
            throw new Error(t('slip.customerIdentity.selectionChanged'));
          }
        } catch (error) {
          if (documentCurrent()) toast.error(getApiErrorMessage(error, t('slip.customerIdentity.resolutionBlocked')));
          return;
        } finally {
          if (documentChoiceFlightRef.current === flight) documentChoiceFlightRef.current = null;
        }
      }
      const current = useSlipTabStore.getState().getTab(tabId);
      const canContinue = continueIntent && current && useSlipTabStore.getState().activeTabId === tabId
        && continueIntent.intentEpoch === counterDispatchIntentEpoch.current
        && continueIntent.sessionId === currentCounterIdentitySessionId()
        && continueIntent.deviceId === currentDispatchDeviceId()
        && continueIntent.entryContext === quickDispatchContext(current, customerSelectionEpoch.current);
      // 証件による明示訂正も、登録番号の重複弾窓から使う客も、通常の選択と同じ口径で車牌詳細を入れる（大王 2026-10-08「带，都带出」・Q-20261008-17）。
      // 車号が違えば入れない・空なら車号も回写する規則は currentVisitVehicle が持つ。止めるのは車号ダイアログの「今回だけ」系（intent）だけ。
      // 車を押して選んだときは、登録番号の照合で档案を取り直していても押した車のまま
      if (intent?.chosenCar) {
        applyCustomerSelection({ ...customer, plateNo: candidate.plateNo, plateRegion: candidate.plateRegion, plateClass: candidate.plateClass, plateKana: candidate.plateKana },
          intent.preserveVehicleDetails, true, true, intent.historyCar, intent.newCarFrom);
      } else {
        applyCustomerSelection(customer, intent?.preserveVehicleDetails, false, intent?.detailsFromSlip, false, undefined, intent?.pickedFromCandidates, intent?.keepEmptyPlate);
      }
      // 🔴 客が OCR で「法人」を選んで会社を待っている受付なら、顧客欄で選んだ会社を受付へ指定する（2026-10-10 P0・死路の出口）。
      //    可否は後端が決める（会社がまだ無い受付・法人・未統合…）。不可なら理由を出し、出口は取消→再派単のまま。
      /* 🔴 P0 A: 「ほかのお客様を検索して選ぶ」中なら、選んだ客をこの待認の受付の「この方」に決める（可否は後端・食い違いは理由つき 409） */
      const pendingVisit = counterLatestSessionRef.current;
      if (!documentSource && identitySearchSession && pendingVisit && pendingVisit.id === identitySearchSession
        && pendingVisit.pcTabKey === tabId && counterIdentityPending(pendingVisit)) {
        try {
          const ctx = await getCounterIdentity(pendingVisit.id, tabId);
          await decideCounterIdentity(pendingVisit.id, { pcTabKey: tabId, version: ctx.version, choice: 'SAME', customerId: customer.id });
          setIdentitySearchSession(null);
          if (await afterIdentityDecided(pendingVisit.id)) toast.success(t('counterIdentity.decided', { name: customer.name }));
        } catch (error) {
          toast.error(getApiErrorMessage(error, t(isCounterIdentitySameConflict(error) ? 'counterIdentity.conflictReason' : 'counterIdentity.failed')));
        }
      }
      if (!documentSource) await assignAwaitingCompany(customer.id, customer.name);
      if (fresh) {
        if (documentRechooseRef.current === documentSource) documentRechooseRef.current = null;
        handleCounterSessionRead(fresh);
        // 信頼済み更正の成功時だけ、元の受付の宛先表示を更新する。
        setCounterSession(previous => {
          const selected = useSlipTabStore.getState().getTab(tabId);
          if (!previous || previous.id !== fresh.id || !documentSource || !selected
            || renderedTabIdRef.current !== tabId || useSlipTabStore.getState().activeTabId !== tabId
            || documentSource.intentEpoch !== counterDispatchIntentEpoch.current
            || documentSource.deviceId !== currentDispatchDeviceId()
            || documentSource.resetAt !== selected.counterResetAt
            || selected.customerId !== customer.id || !counterReceiptCurrent(fresh)) return previous;
          return { ...previous, who: customer.name };
        });
      }
      const selected = useSlipTabStore.getState().getTab(tabId);
      if (canContinue && continueIntent && selected?.customerId === customer.id && selected.slipType === 'PURCHASE') {
        setCandidateContinuation({ context: quickDispatchContext(selected, epoch), deviceId: continueIntent.deviceId,
          intentEpoch: continueIntent.intentEpoch, sessionId: continueIntent.sessionId });
      }
    };
    const pending = !submitted.customerId ? normalizeInvoiceRegistration(submitted.pendingInvoiceRegistration || '') : '';
    if (!pending) { await finishSelection(candidate); return; }
    try {
      const { data: customer } = await customerApi.getById(candidate.id);
      if (deletedCustomerSelections.current.has(selectionKey)) return;
      if (epoch !== customerSelectionEpoch.current || !isCurrentCustomerRegistration(useSlipTabStore.getState().tabs.find(t => t.id === tabId), submitted)) return;
      const registered = normalizeInvoiceRegistration(customer.invoiceRegistration || '');
      if (matchesSlipCustomerIdentity(submitted, customer) && registered === pending) {
        await finishSelection(customer);
        return;
      }
      clearCustomerResults();
      setConfirmDialog({
        title: t('slip.customerIdentity.confirmTitle'),
        message: t('slip.customerIdentity.confirmMessage', { pending, name: customer.name,
          plate: [customer.plateRegion, customer.plateClass, customer.plateKana, customer.plateNo].filter(Boolean).join(' '),
          id: customer.id, registered: registered || t('slip.customerIdentity.unregistered') }),
        cancelText: t('slip.customerIdentity.keepInput'), confirmText: t('slip.customerIdentity.useCustomer'),
        onConfirm: () => {
          setConfirmDialog(null);
          if (epoch === customerSelectionEpoch.current && isCurrentCustomerRegistration(useSlipTabStore.getState().tabs.find(t => t.id === tabId), submitted)) {
            void finishSelection(customer);
          } else toast.warning(t('slip.customerIdentity.selectionChanged'));
        },
      });
    } catch (error) {
      if (epoch === customerSelectionEpoch.current) toast.error(getApiErrorMessage(error, t('slip.customerIdentity.resolutionBlocked')));
    }
  };
  selectCustomerRef.current = selectCustomer;

  /** 受付の最新の状態を読み直して、保存をやり直せる形に戻す（待てば直るものはこれで直る） */
  const recheckProfileChoice = async () => {
    const exit = profileChoiceExit;
    if (!exit) return;
    try {
      const live = useSlipTabStore.getState().getTab(tabId);
      const fresh = await loadTransactionProfile(await getCounterSession(exit.sessionId), live);
      if (live) syncTransactionProfile(fresh, live, true);
      setProfileChoiceExit(null); setProfileChoiceDetachArmed(false);
      clearError(tabId);
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('slip.customerIdentity.counterUnverified')));
    }
  };
  /**
   * 大王 2026-10-12 A（生産 101147）: 署名済みの受付の出口。「受付の資料を使わずに続ける」は署名を伝票から外したので、
   * 署名済みなら代わりに「登録の氏名と住所で保存」—— 受付は放さず、氏名・住所を登録の値で控え、保存で署名を伝票へ結ぶ。
   */
  const profileChoiceExitSigned = !!profileChoiceExit && [counterLiveSession, savedProfileSession, collectedCounterSessionRef.current, counterLatestSessionRef.current]
    .some(s => s?.id === profileChoiceExit.sessionId && !!s.signedAt);
  const saveWithRegisteredProfile = async () => {
    const exit = profileChoiceExit;
    const current = useSlipTabStore.getState().getTab(tabId);
    if (!exit || !current) return;
    try {
      const choice = await registeredFallbackCounterProfile(exit.sessionId, {pcTabKey: tabId,
        ...(current.savedSlipId != null && current.savedSlipVersion != null ? {slipId: current.savedSlipId, expectedSlipVersion: current.savedSlipVersion} : {})});
      updateFields(tabId, { customerName: choice.name.value, transactionAddress: choice.address.value, transactionProfileChoice: choice });
      setProfileChoiceExit(null); setProfileChoiceDetachArmed(false);
      clearError(tabId);
      toast.info(t('transactionProfileChoice.exit.registeredDone'));
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('transactionProfileChoice.exit.registeredFailed')));
    }
  };
  /** この受付の資料を使わずに続ける。受付をこのタブから放し、以後の保存は受付なしの伝票として通る（署名は載らない） */
  const detachProfileChoiceReception = () => {
    const exit = profileChoiceExit;
    if (!exit) return;
    if (!profileChoiceDetachArmed) { setProfileChoiceDetachArmed(true); return; }
    discardCounter(exit.sessionId);
    if (collectedCounterSessionIdRef.current === exit.sessionId) { collectedCounterSessionIdRef.current = null; collectedCounterSessionRef.current = null; }
    if (activeCounterSessionIdRef.current === exit.sessionId) activeCounterSessionIdRef.current = null;
    if (counterLatestSessionRef.current?.id === exit.sessionId) counterLatestSessionRef.current = null;
    if (counterMismatchSourceRef.current?.id === exit.sessionId) counterMismatchSourceRef.current = null;
    savedProfileSessionRef.current = null; setSavedProfileSession(null);
    setCounterSession(prev => (prev?.id === exit.sessionId ? null : prev));
    setCounterLiveSession(prev => (prev?.id === exit.sessionId ? null : prev));
    updateFields(tabId, { transactionProfileChoice: undefined, transactionAddress: undefined });
    setProfileChoiceExit(null); setProfileChoiceDetachArmed(false);
    clearError(tabId);
    toast.info(t('transactionProfileChoice.exit.detached'));
  };

  const applyCustomerSelection = (c: Customer, preserveVehicleDetails = false, chosenCar = false, detailsFromSlip = chosenCar, historyCar = false, newCarFrom?: CustomerCandidateSelectionIntent['newCarFrom'], pickedFromCandidates = false, keepEmptyPlate = false) => {
    const live = useSlipTabStore.getState().getTab(tabId);
    if (!live || deletedCustomerSelections.current.has(`${tabId}:${c.id}`)) return;
    // 客が替わるなら前の客の「クリア／手入力」印を捨てる（Q-20261008-17）。候補を手で押したなら、消した欄へ档案を戻す（「今回だけ」の道は除く）
    const picked = pickedFromCandidates && !preserveVehicleDetails ? visitForCandidateClick(live, c) : visitForCustomerPick(live, c);
    const visit = chosenCar ? forChosenCar(picked) : picked;
    const vehicle = currentVisitVehicle(visit, preserveVehicleDetails ? undefined : c, { detailsFromSlip });
    const displayRegion = vehicle.pendingPlateRegion;
    const displayClass = vehicle.pendingPlateClass;
    const displayKana = vehicle.pendingPlateKana;

    // 取引区分は操作員が選んだままにする（客のフラグで引き直さない・Q-20261008-04）。
    // 客との食い違いは下で注意するだけで、区分も支払方法も変えない。
    const nextSlipType = resolveSlipTypeOnCustomerPick(live.slipType);
    // 車号を打ち替えてから別の客へ移るなら、前の客の月結等を持ち込まない（裁定 17・213②。客を外していた頃の結果と同じ）
    const plateSwitch = plateEditSwitchesCustomer(live, c.id);
    const nextPayment = plateSwitch
      ? resolvePlateSwitchPaymentMethod(nextSlipType, live, c)
      : resolveCustomerSelectionPaymentMethod(nextSlipType, live, c);

    const fields: Partial<SlipTabState> = {
      customerId: c.id,
      plateNoChoices: undefined,
      // PC の操作員の明示選択。iPad の客が選んだ法人に上書きされない（operatorPickOverridesParty）
      operatorPickedCustomerId: c.id,
      counterNameCorrection: undefined,
      counterAddressCorrection: undefined,
      chosenHistoryCar: historyCar ? { customerId: c.id, plateNo: c.plateNo ?? '', region: displayRegion, plateClass: displayClass, kana: displayKana } : undefined,
      // 候補を押した＝車を選び直した。「この伝票だけ」の印は残さない。「＋ 車を追加」だけは元の車を控えて橙の一行を出す
      manualPlateEdit: newCarFrom === undefined ? undefined : manualPlateEditForNewCar(c.id, newCarFrom),
      plateEditedUnderCustomerId: newCarFrom === undefined ? undefined : c.id,
      ...(visit.visitPlateDetailEdits === live.visitPlateDetailEdits ? {} : { visitPlateDetailEdits: visit.visitPlateDetailEdits }),
      ...vehicle,
      customerName: c.name,
      customerNameKana: c.nameKana || '',
      region: displayRegion,
      pendingPlateRegion: displayRegion,
      pendingPlateClass: displayClass,
      pendingPlateKana: displayKana,
      slipType: nextSlipType,
      // 顧客選択は注文の支払方法を変えない。新単は現金、月結は操作員の明示選択。
      // 遅い顧客照合の間に変えた選択も保つため、描画時の tab ではなく最新の注文を読む。
      paymentMethod: nextPayment,
      // 「拿不准」の客だけ、判断を一度だけ聞く（Q-20261008-18 修訂）。判断済み・聞く必要の無い客・販売では消す
      paymentDefaultAsk: paymentDefaultQuestion(nextSlipType, c) ? { customerId: c.id, expected: c.defaultPaymentMethod ?? null } : undefined,
      // 取引区分の誤選択チェック（utils/slipTypeGuard.ts）が読む快照
      customerIsSalesPartner: c.isSalesPartner === true,
      customerHasSales: c.hasSales === true,
      // 住所も同じ扱い（扣税の門が読む）。候補一覧の行には載っていないので undefined＝未取得へ
      // 戻し、上の効果に引き直させる。🔴 前の客の住所を持ち越すと、揃っていない客に
      // 小札が出ないまま印刷できてしまう
      customerAddress: undefined,
      // 登録番号は顧客一覧の行に載っていないことがあるので、undefined（未取得）へ戻して
      // 上の効果に取り直させる。前の客の番号を持ち越さないためでもある
      customerInvoiceRegistration: undefined,
      customerInvoiceRegistrationStatus: undefined,
      customerInvoiceRegistrationVerifiedAt: undefined,
      customerInvoiceRegistrationVerificationSource: undefined,
      // 預かった番号がある場合は selectCustomer の照合・確認を通った後だけ消す
      pendingInvoiceRegistration: '',
      pendingInvoiceRegistrationStatus: 'UNVERIFIED',
      pendingInvoiceRegistrationVerificationSource: 'MANUAL_ENTRY',
    };

    markNextChange('customer-select');
    updateFields(tabId, fields);
    if (plateSwitch && live.slipType !== 'SALE' && (live.paymentMethod ?? 'CASH') !== 'CASH' && nextPayment === 'CASH') {
      toast.info(t('slip.plate.switchPaymentReset'));
    }
    setCustomerEvidence({
      customerId: c.id,
      primaryContactName: c.primaryContactName,
      primaryContactPhone: c.primaryContactPhone,
      phone: c.phone,
      hasRelatedImages: c.hasRelatedImages,
      totalTransactions: c.totalTransactions,
      visitCount12m: c.visitCount12m,
    });

    // 区分は操作員の選択のまま。選んだ客と食い違うときは、阻止せず一言だけ知らせる（既定は「そのまま」）
    const pickMismatch = describeSlipTypeMismatchOnPick(c.name, nextSlipType, customerIsSellTarget(c), t);
    if (pickMismatch) {
      toast.warning(pickMismatch.message, {
        id: 'slip-type-auto',
        duration: 10000,
        action: {
          label: pickMismatch.switchLabel,
          onClick: () => {
            const cur = useSlipTabStore.getState().getTab(tabId);
            if (cur?.customerId !== c.id) return;
            applySlipTypeSwitch(pickMismatch.target);
          },
        },
      });
    }

    // 車牌情報が完備なら確定済みとする（顧客既存 or マージ後完備）
    setPlateConfirmed(!!(displayRegion || displayClass || displayKana));

    // 🔴 Q-29（大王 2026-10-08）: 名前で選んで車号の枠が空なら、档案の車号を入れる。档案にも無ければ最近の伝票の車号
    //    （1 つなら自動・複数なら下に並べて人が選ぶ）。確認は出さない。車号が既に入っている枠は触らない。
    //    🔴 0 は打った値なので空に数えない（大王 2026-11-06「0 不换，空才补」・東光金属が黙って 600 に化けた）。
    //    「顔で探す」で選んだときは入れない（keepEmptyPlate・車を替えて来た方なので档案の車番は今日の車ではない）。
    const plateNow = (live.plateNo || '').trim();
    if (plateNow === '' && !keepEmptyPlate) {
      const own = (c.plateNo || '').trim();
      if (own && own !== '0') {
        updateFields(tabId, { plateNo: own, plateNoChoices: undefined });
      } else {
        customerApi.recentPlates(c.id).then(({ data }) => {
          const now = useSlipTabStore.getState().getTab(tabId);
          if (!now || now.customerId !== c.id) return;
          const typed = (now.plateNo || '').trim();
          if (typed !== '') return;
          const plates = Array.isArray(data) ? data.filter(p => typeof p === 'string' && p.trim() && p.trim() !== '0') : [];
          if (plates.length === 1) updateFields(tabId, { plateNo: plates[0].trim(), plateNoChoices: undefined });
          else if (plates.length > 1) updateFields(tabId, { plateNoChoices: plates });
        }).catch(() => { /* 補完できなくても選択は有効（車号は手で入れられる） */ });
      }
    }

    setNewCustomerMode(false);
    clearCustomerResults();
    const dupes = getCustomerTabIds(c.name, tabId);
    if (dupes.length > 0) {
      toast.warning(t('slip.toast.duplicateCustomerTab', { name: c.name }));
    }
    // 填充动画
    setJustFilled(true);
    if (fillTimerRef.current) clearTimeout(fillTimerRef.current);
    fillTimerRef.current = window.setTimeout(() => setJustFilled(false), 700);

    // 顧客確定後は最初の空き品名セルへ直行する。
    // ドロップダウンが閉じるとフォーカスが body に落ち、マウスへ持ち替えないと
    // 品目入力を始められなかった — キーボード連続入力の最大の断点。
    // モバイルはカード入力なので対象外（フォーカスすると軟キーボードが暴発する）。
    if (window.innerWidth >= 768) {
      setTimeout(() => {
        const t = useSlipTabStore.getState().tabs.find(x => x.id === tabId);
        const emptyIdx = t ? t.items.findIndex(it => !it.productName) : 0;
        const target = tableRef.current?.querySelector<HTMLInputElement>(
          `input[data-row="${emptyIdx >= 0 ? emptyIdx : 0}"][data-col="0"]`
        );
        target?.focus();
      }, 0);
    }
  };

  // =========== 新規顧客モード ===========
  /**
   * 拼音の候補から名字を選んだとき。
   *
   * <p>日本語入力を持たない操作員のための道具。**字が正しく入ることが本題**で、
   * ふりがなが付いてくるのは副産物。後端の Kuromoji は中国語字形（渡边）を
   * 読めず誤った読みを作るので、辞書から入れば読みも正しくなる。</p>
   *
   * <p>選んだあとは通常の顧客検索を走らせる — その名字の既存客が居れば
   * 候補に出るので、**新規作成する前に重複を見つけられる**。</p>
   */
  const handlePickSurname = (kanji: string, kana: string) => {
    updateFields(tabId, { customerName: kanji, customerNameKana: kana });
    searchCustomerByName(kanji);
    setTimeout(() => customerNameRef.current?.focus(), 0);
  };

  const handleNewCustomer = () => {
    // 車牌は「誰が入れた値か」で扱いを変える。
    // ・顧客を選んで引いてきた値 → 落とす。同じ 4 桁車号でも別の車のことが多く
    //   （それ自体がこの業務の悩みの種）、持ち越すと別人の地域・分類が黙って付く。
    // ・手で打った「事前入力」→ 残す。今まさにその車を見て打った値で、
    //   ここで消すと打ち直しになる。
    const fromSelectedCustomer = !!tab.customerId;
    // 操作員が「新規顧客」を選んだ → 前に外れた客へ名前で付け直さない（✕ と同じ明示）
    detachedCustomerRef.current.delete(tabId);
    updateFields(tabId, {
      customerId: undefined,
      // 新規顧客の登録番号は毎回まっさらから。前の客の番号を引き継がない
      pendingInvoiceRegistration: '',
      pendingInvoiceRegistrationStatus: 'UNVERIFIED',
      pendingInvoiceRegistrationVerificationSource: 'MANUAL_ENTRY',
      ...(fromSelectedCustomer
        ? { pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '' }
        : {}),
      ...customerDetachFields(),
    });
    clearCustomerResults();
    setNewCustomerMode(true);
    const nextRegion = fromSelectedCustomer ? '' : tab.pendingPlateRegion;
    const nextClass = fromSelectedCustomer ? '' : tab.pendingPlateClass;
    const nextKana = fromSelectedCustomer ? '' : tab.pendingPlateKana;
    setPlateEditorBase({ customerId: undefined, region: nextRegion, plateClass: nextClass, kana: nextKana });
    setPlateDetailOpen(true);
    plateFocus.close();
    nameFocus.close();
  };

  // =========== 顧客名入力 ===========
  /** 現受付の客の氏名を PC で直した印（10-02「PC で最後に入れた名前が優先」）。受付外・販売・別の客なら undefined */
  const counterNameCorrectionMark = (live: SlipTabState | undefined): SlipTabState['counterNameCorrection'] => {
    const receipt = counterLatestSessionRef.current ?? collectedCounterSessionRef.current;
    const correcting = !!live?.customerId && !!receipt && receipt.mode !== 'SALE'
      && receipt.customerId === live.customerId && counterReceiptCurrent(receipt)
      && (receipt.plateNo || '').trim() === live.plateNo.trim();
    return correcting ? {
      sessionId: receipt!.id, customerId: live!.customerId!, plateNo: live!.plateNo,
      resetAt: live!.counterResetAt ?? 0,
    } : undefined;
  };
  const handleCustomerNameChange = (value: string, explicitClear = false, keepPlateDetail = false) => {
    const live = useSlipTabStore.getState().getTab(tabId);
    const preserveVisitVehicle = documentRechooseVisitCurrent();
    const nameMark = explicitClear ? undefined : counterNameCorrectionMark(live);
    const correcting = !!nameMark;
    updateFields(tabId, { customerName: value, counterNameCorrection: nameMark });
    // 現受付の文字訂正は身元・本次車両を保つ。受付外の新客入力・候補の選び直しは従来の門を通す。
    // ✕ で外したら、先に文字を直して外れていた客の記録も捨てる（操作員の明示・Codex P2）
    if (explicitClear) detachedCustomerRef.current.delete(tabId);
    if (live?.customerId && !correcting) {
      if (!explicitClear) detachedCustomerRef.current.set(tabId, {
        customerId: live.customerId, customerName: live.customerName, plateNo: live.plateNo, resetAt: live.counterResetAt,
      });
      updateFields(tabId, {
        customerId: undefined,
        ...(!preserveVisitVehicle && !keepPlateDetail ? { pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '' } : {}),
        ...customerDetachFields(),
      });
      setPlateConfirmed(false);
    }
    if (value.length >= 2) {
      const dupes = getCustomerTabIds(value, tabId);
      if (dupes.length > 0) {
        toast.warning(t('slip.toast.duplicateCustomerTab', { name: value }), { id: 'dupe-customer' });
      }
    }
    // 直前まで付いていた客の名前に戻った（空白を打って消した等）→ 候補から選んだのと同じ道で付け直す
    const detached = detachedCustomerRef.current.get(tabId);
    const afterEdit = useSlipTabStore.getState().getTab(tabId);
    // 記録は付け直しに成功したときだけ消費する。問い合わせ中の打ち直し・失敗では残し、次に名前が戻ったらまた試す（Codex P2）
    if (!explicitClear && afterEdit && !detachedRestoreFlightRef.current.has(tabId)
      && shouldRestoreDetachedCustomer(detached, afterEdit, value)) {
      detachedRestoreFlightRef.current.add(tabId);
      void customerApi.getById(detached!.customerId).then(({ data }) => {
        const now = useSlipTabStore.getState().getTab(tabId);
        if (detachedCustomerRef.current.get(tabId) !== detached) return;
        if (!now || !shouldRestoreDetachedCustomer(detached, now, now.customerName)) return;
        detachedCustomerRef.current.delete(tabId);
        void selectCustomer(data);
      }, () => undefined).finally(() => { detachedRestoreFlightRef.current.delete(tabId); });
    }
    // 顧客名のみで独立検索（車号を使わない）
    if (value.length >= 1) {
      searchCustomerByName(value);
    } else {
      clearCustomerResults();
    }
  };

  // 姓名の × は「人」だけを外す。車号と車牌詳情は車両の属性（同じ車で運転手が替わる）なので残す。
  // 客を外したあとの車牌詳情は、客の主档から来た値でなく手で持つ値になる（取自主档の印を落とす）。
  const handleClearCustomerName = () => {
    handleCustomerNameChange('', true, true);
    clearCustomerResults();
    updateFields(tabId, { vehicleFromMaster: undefined });
  };
  clearCustomerNameRef.current = handleClearCustomerName;

  // =========== 顧客情報更新（ドロップダウン内で車牌等を編集した場合、表示も同期） ===========
  const handleCustomerUpdated = (updated: Customer, intent?: CustomerCandidateUpdateIntent) => {
    updateCustomerResult(updated);
    // 🔴 この 1 行が落ちていると、車号を直した直後に履歴パネルの見出しだけ旧番号のまま残る
    //    （2026-09-16 の実ブラウザ検証で発見。store も単体テストも緑のまま誰も呼んでいなかった）。
    //    宛先の id を渡すので、掛かっていない客を直してもパネルの客は取り違えない
    noteCustomerUpdated(updated.id, {
      name: updated.name,
      plateNo: updated.plateNo,
      plateRegion: updated.plateRegion || updated.region || '',
      plateClass: updated.plateClass,
      plateKana: updated.plateKana,
    });
    // Late master refreshes cannot overwrite a different customer/vehicle or manual visit fields.
    const live = useSlipTabStore.getState().getTab(tabId);
    if (live?.customerId === updated.id) {
      const vehicle = currentVisitVehicle(live, updated);
      const explicitVehicle = intent?.plateNoBefore != null && live.plateNo === intent.plateNoBefore;
      updateFields(tabId, {
        ...vehicle,
        customerName: updated.name,
        customerNameKana: updated.nameKana || '',
        // 換車（大王裁定 2026-09-16 Q1/Q2）: 主档の車号が変わったら、いま開いている伝票の車号も追う。
        // 顧客は掛かったまま。空は「来なかった」扱い（鉛筆パネルは空を許さない）
        ...(explicitVehicle && updated.plateNo ? { plateNo: updated.plateNo } : {}),
        manualPlateEdit: manualPlateEditAfterMasterUpdate(live.manualPlateEdit, updated.plateNo,
          explicitVehicle && updated.plateNo ? updated.plateNo : live.plateNo),
        // 部分更新（車牌だけ等）では invoiceRegistration が来ないので、
        // 来たときだけ控えを差し替える。来ないのに空で潰すと表示が「登録なし」に化ける
        ...(updated.invoiceRegistration !== undefined
          ? { customerInvoiceRegistration: updated.invoiceRegistration || '' }
          : {}),
        // 屋号・区分も来たときだけ（名義の開関・V192〔仮番〕）
        ...(updated.tradeName !== undefined ? { customerTradeName: updated.tradeName ?? null } : {}),
        ...(updated.customerKind !== undefined ? { customerStoredKind: updated.customerKind ?? null } : {}),
        ...(updated.tradeName !== undefined && updated.customerKind !== undefined ? { customerSlipNameFor: updated.id } : {}),
      });
    }
  };

  /** ②「✎ 修正」を保存した: 本単の客名・住所を直した値へ・小札を緑「✓ 修正済」・下に黒い toast 3 秒 */
  const handleSlipFixSaved = (r: SlipCustomerCorrectionResult) => {
    setSlipFixOpen(false);
    const updated = r.customer;
    const changed = r.changed ?? [];
    updateCustomerResult(updated);
    noteCustomerUpdated(updated.id, {
      name: updated.name, plateNo: updated.plateNo, plateRegion: updated.plateRegion || updated.region || '',
      plateClass: updated.plateClass, plateKana: updated.plateKana,
    });
    /* 勾選した欄だけ本単へ（勾選しなかった氏名は本単で手直しした値を残す）。氏名は欄で直したのと同じ印を付け、
       住所は本次の取引住所へも入れる —— 保存の「订单姓名与地址」の自動決定がこの値で選び直す（遅れた OCR・証件の値に戻さない） */
    const live = useSlipTabStore.getState().getTab(tabId);
    if (live?.customerId === updated.id) {
      updateFields(tabId, {
        ...slipFixTabPatch(changed, updated),
        ...(changed.includes('name') ? { counterNameCorrection: counterNameCorrectionMark(live) } : {}),
        ...(changed.includes('address') ? { counterAddressCorrection: counterNameCorrectionMark(live) } : {}),
      });
    }
    const fieldName = (f: string) => t(f === 'name' ? 'slipFix.field.name' : f === 'address' ? 'slipFix.field.address' : 'slipFix.field.phone');
    if (changed.length === 0) return;
    setSlipFixed({
      customerId: updated.id,
      text: t('slipFix.corrected'),
      title: t('slipFix.correctedTitle', { time: correctedChipTime(r.at), old: r.oldName ?? '', name: updated.name }),
    });
    toast(t('slipFix.toast', { fields: changed.map(fieldName).join(t('slipFix.fieldSep')) }), { duration: 3000, position: 'bottom-center', style: { background: '#1d1d1f', color: '#fff', border: 'none' } });
  };

  /**
   * 顔で探す（大王 2026-11-23）: 候補を押した時だけ客を入れる。🔴 今日の車番は触らない（車を替えて来た方を探す機能なので
   * 操作員が打った車番が正・preserveVehicleDetails）。車番が空でも档案の車番を入れない（keepEmptyPlate・「以前の車」の釦で人が選ぶ）。会社の担当者の候補は担当者も入れる。失敗は伝票をそのままにして false
   */
  const readFaceLookupPick = async (card: CounterFaceSearchCard) => {
    const { data } = await customerApi.getById(card.customerId);
    if (!data) throw new Error('gone');
    const contact = card.contactId == null ? undefined
      : (await customerApi.listContacts(card.customerId)).data?.find(k => k.id === card.contactId);
    if (card.contactId != null && !contact) throw new Error('gone');
    return { data, contact };
  };
  const chooseFaceLookupCard = async (card: CounterFaceSearchCard): Promise<boolean> => {
    try {
      const { data, contact } = await readFaceLookupPick(card);
      await selectCustomer(data, { contact, preserveVehicleDetails: true, pickedFromCandidates: true, keepEmptyPlate: true });
      if (useSlipTabStore.getState().getTab(tabId)?.customerId !== data.id) return false; // 請求の確認などで選択が止まった → 探索は閉じない
      return true;
    } catch { toast.error(t('faceSearch.openFailed')); return false; }
  };
  /** 選んだ後の「以前の車」: 押した車の車番・車牌詳細を今日の車として入れる（車番が空の間だけ出る釦） */
  const pickFaceLookupCar = async (card: CounterFaceSearchCard, car: PlateHistoryCar): Promise<void> => {
    try {
      const { data, contact } = await readFaceLookupPick(card);
      await selectCustomer({ ...data, plateNo: car.plateNo, plateRegion: car.plateRegion, plateClass: car.plateClass, plateKana: car.plateKana, region: '' },
        { chosenCar: true, historyCar: !car.registered, contact, pickedFromCandidates: true });
    } catch { toast.error(t('faceSearch.openFailed')); }
  };

  /**
   * ③「この会社のドライバーとして」: 個人名を会社の担当者として挂け（後端 attach-driver・個人档案は作らない）、
   * 本単の名義を会社へ・区分を法人へ。車号・車牌詳細・明細・金額は触らない（preserveVehicleDetails）
   */
  const handleVehicleAsDriver = async () => {
    if (!liveOwner || vehicleBarBusy) return;
    const driverName = (tab?.customerName ?? '').trim();
    setVehicleBarBusy(true);
    try {
      const contact = (await slipCustomerApi.attachDriver(liveOwner.customerId, driverName)).data;
      const company = (await customerApi.getById(liveOwner.customerId)).data;
      await selectCustomer(company, { contact, preserveVehicleDetails: true });
      const live = useSlipTabStore.getState().getTab(tabId);
      if (live?.customerId === company.id)
        updateFields(tabId, { customerKindChoice: { kind: 'CORPORATE', customerId: company.id, resetAt: live.counterResetAt } });
      toast.success(t('companyVehicle.driverAttached', { company: company.name, name: driverName }));
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('companyVehicle.driverFailed')));
    } finally {
      setVehicleBarBusy(false);
    }
  };

  // =========== 商品選択 ===========
  const handleProductSelectorSelect = (product: Product) => {
    if (tab.showProductSelector === null) return;
    const targetIdx = tab.showProductSelector;
    getPcTrace(pcTraceKeyRef.current)?.milestone('PRODUCT_PICKED', { candidates: products.length, pickedIndex: products.findIndex(p => p.id === product.id) });
    getPcTrace(pcTraceKeyRef.current)?.markFilled('productName', 'PICKED', { row: targetIdx }); // 品名は選択器から入った（値は残さない）
    // 品名を選ぶと単価とダスト率も一緒に上書きされる — 記録に名乗らせる
    markNextChange('product-select');
    updateItem(tabId, targetIdx, {
      ...buildProductPatch(product, tab?.items[targetIdx]),
    });
    setProductSelector(tabId, null);
    // Auto-scroll to the selected card on mobile
    if (isMobile) {
      setMobileEditingRow(targetIdx);
      setTimeout(() => {
        const el = document.getElementById(`mobile-item-${tabId}-${targetIdx}`);
        if (el && useSlipTabStore.getState().activeTabId === tabId) el.scrollIntoView({ behavior: 'auto', block: 'nearest' });
      }, 100);
    } else {
      // 一覧で選んだ後は同行の総重量へ直行（モーダルが閉じるとフォーカスが失われるため）
      setTimeout(() => {
        const target = tableRef.current?.querySelector<HTMLInputElement>(
          `input[data-row="${targetIdx}"][data-col="1"]`
        );
        if (target) { target.focus(); target.select(); }
      }, 0);
    }
  };

  const handleProductNameInput = (index: number, value: string) => {
    const product = products.find(p => p.name === value);
    if (product) {
      // 品名を選ぶと単価とダスト率も一緒に上書きされる — 記録に名乗らせる
      markNextChange('product-select');
      updateItem(tabId, index, {
        ...buildProductPatch(product, tab?.items[index]),
      });
      setAcRow(null);
    } else {
      updateItem(tabId, index, {
        productId: undefined,
        productName: value,
      });
      // Open autocomplete when typing
      if (value.trim()) {
        setAcRow(index);
      } else {
        setAcRow(null);
      }
    }
  };

  // =========== ステータス ===========

  const saveCheck = canSaveTab(tab);
  // 上限判定はフッター表示だけでなく保存ガードにも使う（表示のみだと超過伝票が保存できてしまう）
  const { weightOverflow, amountOverflow } = getSlipOverflow(tab);

  /**
   * 保存は「常に押せる」。情報が揃っていなければ下書きとして保存されるため(V18)。
   * かつては車号・顧客名・品目が揃うまでボタンが押せず、揃うまでの受け皿が
   * ブラウザの localStorage しか無かった（端末を変えると消える）。
   * 押せないのは「変更が無い」「印刷済み・記帳済みで編集自体が禁止」のときだけ。
   */
  const canSave = tab.isDirty && !tab.saving && !isLocked;

  /** このまま押すと下書きになるか、伝票として確定するか */
  const savesAsDraft = !tab.savedSlipId && (!saveCheck.ok || weightOverflow || amountOverflow);

  const saveDisabledReason = isLocked ? t('slip.save.lockedReason')
    : !tab.isDirty ? t('slip.save.noChanges')
    : savesAsDraft ? t('slip.save.draftReason', { missing: saveCheck.missing.join('・') || t('slip.save.overflowLabel') })
    : t('slip.save.tooltip');

  // 印刷・実行の可否は「保存が通る条件」と完全に一致させる。
  //
  // ⚠️ かつて saveCheck.ok だけを見ていた。保存が中断される条件は他に 2 つあるのに
  // 印刷はそれを見ておらず、しかも保存済み伝票では saveAsDraft が
  // `if (t.savedSlipId) return;` で無言 return するため、**中断に気づかないまま
  // 旧内容の PDF が刷られ、旧額のまま記帳される**。
  // 実例: 保存済み ¥50,000 の伝票に「運賃 -3,000」を品名なしで足して実行すると、
  // 画面 ¥47,000 / 紙・DB・出納帳 ¥50,000。控除が黙って落ちる。
  // （上限超過でも同型の穴が元からあった。ここで両方まとめて塞ぐ）
  const printBlockers = findUnreasonableItems(tab.items, tab.slipType);
  const canPrint = !tab.saving
    && tab.slipStatus !== 'LEDGER_CONFIRMED'
    && saveCheck.ok
    && !weightOverflow && !amountOverflow
    && printBlockers.length === 0;

  // 開票ルール判定
  const triggeredRules = billingRules.filter(rule => {
    if (rule.conditionType !== 'AMOUNT') return false;
    const val = rule.conditionValue;
    switch (rule.conditionOperator) {
      case 'LTE': return tab.totalAmount <= val;
      case 'GTE': return tab.totalAmount >= val;
      case 'EQ': return tab.totalAmount === val;
      default: return false;
    }
  });
  const operatorObj = operators.find(op => op.name === tab.operatorName);
  // =========== 伝票番号表示 ===========
  const slipNoDisplay = tab.savedSlipNo ? `JW-${tab.savedSlipNo}` : t('slip.no.new');
  // 色は TabBar の STATE_COLORS(唯一の正本)に揃える(配色憲法⑤ docs/DESIGN-color-system.md)。
  // かつて印刷済=青・保存済=灰とここだけ独自映射で、タブの色(印刷済=靛/保存済=青)と食い違っていた。
  const accountingFace = saleAccountingFace(tab);
  const documentStatusColor = accountingFace?.printedLabel ? STATE_COLORS.printed[resolvedTheme] : stampColor;
  // 編集中の状態（録入中／可保存／保存済／未保存）は**タブに同じ胶囊が 60px 上に出ている**ので、
  // ここでは出さない（2026-09-17 信号清点: 同じ状態を二度言わない）。
  // ロック状態だけ残す — 本文が読取専用になっている**理由**を、タブを見なくても分かるように。
  const statusBadge = lockedFace ? {
    text: accountingFace?.printedLabel ?? lockedFace.statusLabel,
    cls: visualState === 'void'
      ? 'accent-red-bg accent-red accent-red-border line-through'
      : 'bg-surface-alt text-content-secondary border-line',
  } : null;
  // 見出しの伝票番号の席に出す札（方案 A）: 見せるのは 1 枚・残りは「+N」。割り振りは utils/slipHeadingStatus.ts
  const actionsSent = !!tab.actionsDone && !!(tab.actionsDone.email || tab.actionsDone.line || tab.actionsDone.slack);
  const headingStatus = headingStatusPlan({
    forcedPrint: isForcedPrintTab(tab), status: !!statusBadge, viewMode: !!lockedFace,
    accounting: !!accountingFace, actions: actionsSent, photo: !!tab.savedSlipId,
  });
  const headingStatusNode = (key: HeadingStatusKey) => {
    switch (key) {
      // 強制印刷した伝票の印 ②（伝票番号の横）。紙には刷らない —— 署名欄は空白のまま（大王 ③）
      case 'forcedPrint': return (
        <span data-testid="force-print-slipno" className="shrink-0 whitespace-nowrap rounded-[3px] border-[1.5px] border-[#c2410c] bg-[#fff7ed] px-2 py-0.5 text-[12.5px] font-extrabold text-[#c2410c] dark:bg-orange-950 dark:text-orange-200">
          {t('slip.forcePrint.slipNoMark')}
        </span>);
      case 'status': return statusBadge && (
        <span className={`shrink-0 whitespace-nowrap text-xs font-bold px-3 py-1 rounded-full border ${statusBadge.cls}`}
          style={{ color: tabStatusTextColor(documentStatusColor, resolvedTheme === 'dark') }}>
          {statusBadge.text}
        </span>);
      // 大印章は復元済み（Q-20261008-12・.slip-stamp）。これはロック中だと分かる小さな標（閲覧モード）で、併用する
      case 'viewMode': return (
        <span data-testid="view-mode-tag" className="shrink-0 whitespace-nowrap text-xs font-bold px-2.5 py-1 rounded-full border border-violet-300 bg-violet-50 text-violet-800 dark:border-violet-500/50 dark:bg-violet-950/40 dark:text-violet-200">
          {t('slip.stamp.viewMode')}
        </span>);
      case 'accounting': return <SaleAccountingBadge face={accountingFace} />;
      case 'actions': return (
        <span className="flex items-center gap-1">
          {!!tab.actionsDone?.email && <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-surface-alt text-content-secondary" title={t('slip.badge.mailSent')}>Mail&#x2713;</span>}
          {!!tab.actionsDone?.line && <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-surface-alt text-content-secondary" title={t('slip.badge.lineSent')}>LINE&#x2713;</span>}
          {!!tab.actionsDone?.slack && <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-500 dark:text-rose-400" title={t('slip.badge.slackSent')}>Slack&#x2713;</span>}
        </span>);
      // 写真（V73）。保存して伝票 id が付いてから出す —— 現場で撮ってその場で付けられないと誰も撮らなくなる
      case 'photo': return (
        <button type="button" onClick={() => setPhotoDialogOpen(true)} title={t('slip.photo.title')}
          className="shrink-0 whitespace-nowrap text-[10px] md:text-[11px] font-bold px-2 md:px-3 py-1 rounded-full border border-line text-content-secondary hover:text-blue-600 hover:border-blue-400 transition-all max-md:min-h-touch max-md:-my-2">
          {t('slip.photo.label')}{photoCount > 0 ? ` ${photoCount}` : ''}
        </button>);
      default: return null;
    }
  };
  // 伝票番号の席（固定幅）。札は 1 枚だけ見せ、残りは「+N」（utils/slipHeadingStatus.ts）。
  // 置き場は 1 か所だけで選ぶ: 元の配置＝品目明細の見出し条／新しい配置（wideRail）＝交易条の右端。同じ JSX を 2 か所に書き写さない
  const slipNoSeat = (
          <div className="entry-form__slipno flex min-w-0 items-center gap-3 md:w-[210px] min-[1680px]:w-[310px] md:shrink-0" data-testid="slip-heading-slipno">
            <div className="min-w-0 shrink-0">
              <div className="shrink-0 whitespace-nowrap text-[10px] font-semibold text-indigo-500 dark:text-indigo-400 tracking-wider uppercase">{t('slip.header.slipNo')}</div>
              <div className="min-w-0 whitespace-nowrap text-base font-bold text-gray-900 dark:text-gray-100 leading-tight truncate">{slipNoDisplay}</div>
            </div>
            {/* 状態はこの伝票で最も重要な文脈。読み上げにも届くよう live region にする。
                「+N」の中身も閉じたまま DOM に残すので、読み上げの文は札が畳まれても変わらない */}
            <span role="status" aria-live="polite" className="inline-flex min-w-0 items-center gap-2">
              {headingStatus.primary && headingStatusNode(headingStatus.primary)}
              <HeadingStatusMore count={headingStatus.more.length}>
                {headingStatus.more.map(key => <Fragment key={key}>{headingStatusNode(key)}</Fragment>)}
              </HeadingStatusMore>
            </span>
          </div>
  );
  const filledItemCount = tab.items.filter((it: SlipFormItem) => !!(it.productName || it.grossWeight || it.emptyWeight || it.dustRate || it.unitPrice)).length;

  /* 第 2 引数は「いま画面に出ている字号」。上の useLayoutEffect が容器幅から引いている。 */
  const financialColumnWidths = fitFinancialColumnWidths(tab.items.map(item => ({
    unitPrice: formatUnitPriceDisplay(item.unitPrice),
    amount: Number.isFinite(parseInt(item.amount)) ? `¥${parseInt(item.amount).toLocaleString()}` : '',
  })), entryFontPx);
  // 固定列も字号に比例させる（予算書は 16px 基準）。これが無いと下向きの段が効かない
  const colW = scaledColumnWidths(entryFontPx);
  // 閲覧モード（記入済・打印完）の行数＝操作員の「初期行数」。実データが多ければ全部・足りなければ空行で補う（Q-20261008-12）
  const lockedRows = isLocked ? lockedItemRowPlan(tab.items, wideRail ? ENTRY_RAIL_ITEM_ROWS : defaultItemRows) : null;
  const entryUnits = tab.items.map(item => entryItemUnit(item, products));
  const tableUnit = entryTableUnit(tab.items, products);
  /* 品名の案内文を出す行。7 行すべてに同じ文を並べると画面が文字で埋まるので 1 本だけにする。
     判定を JSX に直書きしないのはこの画面の約束（条件を element={} の中に埋めると誰も守れない）。 */
  const productHintRow = productNameHintRow(tab.items, isLocked);
  const quantityTotals = entryQuantityTotals(tab.items, products);
  const quantityDisplay = quantityTotals.length ? quantityTotals : [{ unit: 'kg', quantity: 0 }];
  const quantityTotalLabel = quantityDisplay.some(group => group.unit !== 'kg')
    ? t('slip.footer.quantityTotal') : t('slip.footer.weightTotal');
  // 新しい配置（右の柱）では重量計の格を置かず、明細の最後の行「合計」に総重量・正味・金額を出す（大王 11-18 第 2 稿・裁定 287〔仮番〕）
  // 合計行は全部の列に和（D 稿 v2 ①）。表の単位が 1 つなら数だけ（単位は列の見出しにある）・混ざれば単位つき
  // 11-21 大王「这么多数字都是啥玩意」→ どの数にも名前・式が成り立つときだけ − と ＝・0 は薄く（草稿 JUCZrYdZ・判断は utils/entryTotalRow）
  const railTotals = wideRail ? entryTotalRowFace({
    gross: entryGrossTotals(tab.items, products),
    tare: entryColumnTotals(tab.items, products, 'emptyWeight'),
    dust: entryColumnTotals(tab.items, products, 'dustDeduction'),
    weightDeduction: entryColumnTotals(tab.items, products, 'weightDeduction'),
    net: quantityDisplay,
    amount: sumItemAmounts(tab.items),
  }, tableUnit, { overflow: weightOverflow && visualState !== 'void' }) : null;
  // ゴミ行の席（D 稿 v2「甲」・判断は entryRailGomiSlotFace）。新しい配置だけ
  const gomiSlotFace = wideRail
    ? entryRailGomiSlotFace(railRowFit, { allowed: offSlipAllowed(tab.slipType), lineCount: (tab.offSlipCharges ?? []).length, locked: itemsLocked })
    : 'none';
  // 保存前の対比行（第 4 条〔仮番〕）。判断は utils/scaleCompare の純関数だけ。拆単で切り離した枚は相方と繋げない
  const scaleCompare = scaleCompareFace(compareScaleWithSlip(tab.items, (item) => entryItemUnit(item, products) === 'kg'), { shown: truckScaleOn, onlyThis: splitGrouped }, t);
  const visibleCounterChanges = counterChangesFor(counterChanges, tab.customerId);
  // 交易住所が登録と違う（印刷前だけ）。PC は見出し行の小札・手機は顧客名の下の行
  const finalAddressDiffers = showFinalAddressLine({ hasChoice: !!tab.transactionProfileChoice, locked: isLocked,
    differsFromRegistered: !sameAddressKey(tab.transactionAddress, transactionProfileContext(savedProfileCurrent(savedProfileSession,tab) ? savedProfileSession : counterLiveSession)?.sources.registered.address) });
  // 読み取り・受付の帯（V93）と同じ一連の場所。手機は顧客名の上の流れ、PC は顧客欄の下の浮き層
  const idScanTray = (
    <IdScanTray
      entries={idScanEntries}
      current={{
        address: idDoc.status?.address,
        birthDate: idDoc.status?.birthDate,
        docNo: idDoc.status?.idDocumentNo,
      }}
      onCancel={(jobId) => void useIdScanStore.getState().cancel(jobId)}
      onDismiss={(jobId) => useIdScanStore.getState().forget(jobId)}
      onPickFile={() => idDocFileRef.current?.click()}
      onApplied={handleIdDocApplied}
      attachPrompt={
        idDocAttach?.decision === 'confirm'
          ? {
              jobId: idDocAttach.entry.jobId,
              who: tab.customerName,
              onAttach: () => void attachIntakeEntry(idDocAttach.entry),
              onReject: () => {
                // 預かりには残る（大王の裁定: 当場は追わない・預かり一覧で拾う）
                setAttachRejected((prev) => [...prev, idDocAttach.entry.jobId]);
                useIdScanStore.getState().forget(idDocAttach.entry.jobId);
                toast.info(t('idDoc.banner.attachKept'));
              },
            }
          : null
      }
    />
  );
  // 旧写しの帯（人が決める物があるときだけ出る）。手機はカード内の全幅の行、PC は浮き層
  const storedFrontStrip = storedFront&&showStoredFrontStrip({hasStoredFront:true,current:storedFrontCurrent(),locked:isLocked})&&<CounterStoredFrontStrip key={storedFront.context.sessionId}
      context={storedFront.context} accountName={storedFront.accountName} isCurrent={storedFrontCurrent}
      onPending={phase=>setStoredFrontPending(phase?{sessionId:storedFront.context.sessionId,phase}:null)}
      onClose={()=>setStoredFront(null)} onAdopted={()=>{setStoredFrontAdopted({sessionId:storedFront.context.sessionId,deviceId:storedFront.context.deviceId});setStoredFront(null);toast.success(t('storedFront.adopted'),{duration:COUNTER_NO_ID_PC_TOAST_MS});}}/>;
  // 「受付で N 項目変わった」の札（裁定 239〔仮番〕）。PC は C 区（看 iPad 画面・中断・取消・更多）の上の 26px の空き行の右端。
  // 区の高さも隣も動かさない（裁定 111）。手機は従来の流れ（counter-pc-float-cards）に残す
  const counterChangesChip = !isMobile && visibleCounterChanges.length > 0 ? (
    <span className="ml-auto flex shrink-0 pointer-events-auto" data-testid="counter-changes-slot">
      <CounterChangesCard compact rows={visibleCounterChanges} onDismiss={() => setCounterChanges(null)} />
    </span>
  ) : null;
  const visibleAutofillHeld = autofillHeldFor(autofillHeld, tab);
  const activeCustomerEvidence = tab.customerId != null && customerEvidence?.customerId === tab.customerId
    ? customerEvidence : null;
  const grossColumnLabel = tableUnit === 'kg' ? t('slip.items.col.grossWeight')
    : tableUnit === null ? `${t('slip.items.col.grossWeight')} / ${t('slip.mobile.quantity')}`
      : t('slip.mobile.quantity');
  const actionPresentation = resolveSlipActionPresentation(actionOptions, effectiveFlags);
  const visiblePaymentMethod = displayEntryPaymentMethod(tab.slipType, tab.paymentMethod);
  const entrySlipType = tab.slipType === 'SALE' ? 'SALE' : 'PURCHASE';
  const entryTypeLabel = t(entrySlipType === 'SALE' ? 'slipType.sale' : 'slipType.purchase');
  const entryTypeDirection = t(entrySlipType === 'SALE' ? 'slip.entryType.saleDirection' : 'slip.entryType.purchaseDirection');
  const typeContext = (
    <div className="entry-form__type-context" data-testid="entry-type-context" data-slip-type={entrySlipType} role="status" aria-live="polite">
      <strong>{t('slip.entryType.current', { type: entryTypeLabel })}</strong>
      <span>{entryTypeDirection}</span>
    </div>
  );
  const transactionPaymentChoice = (
                  <div data-testid="entry-payment-choice" role="group" aria-label={t("slip.footer.paymentMethod")} className={`entry-form__payment-choice flex items-center gap-2 shrink-0 transition-opacity ${tab.slipType === 'SALE' ? 'entry-payment--locked' : ''}`}>
                    <span className="text-[10px] font-bold text-indigo-400 dark:text-indigo-300 uppercase tracking-widest whitespace-nowrap">{t('slip.footer.paymentMethod')}</span>
                    <div
                      className="slip-cell-box inline-flex rounded-lg border border-gray-200 dark:border-gray-600 overflow-hidden"
                      title={tab.slipType === 'SALE' ? t('slip.footer.salePaymentTooltip') : undefined}
                    >
                      {(['CASH', 'MONTHLY', 'TRANSFER', 'PAY_LATER'] as PaymentMethod[]).map(m => {
                        // 月結/振込は顧客登録済み（customerId あり）の取引先のみ選択可。
                        // 後日払いは要らない（証件で分かれば足りる・草稿 ①）
                        const needsCustomer = (m === 'MONTHLY' || m === 'TRANSFER') && !tab.customerId;
                        const saleLocked = tab.slipType === 'SALE';
                        return (
                          <button
                            key={m}
                            data-payment-method={m}
                            type="button"
                            disabled={isLocked || needsCustomer || saleLocked}
                            title={saleLocked
                              ? t('slip.footer.salePaymentLocked')
                              : needsCustomer ? t('slip.footer.needsRegisteredCustomer') : undefined}
                            aria-pressed={visiblePaymentMethod === m}
                            onClick={() => updateFields(tabId, { paymentMethod: m, paymentMethodPicked: true })}
                            className={`px-3 py-1 text-xs font-bold min-h-[var(--slip-btn-h)] transition-colors disabled:cursor-not-allowed ${
                              visiblePaymentMethod === m
                                ? m === 'CASH'
                                  ? 'bg-blue-600 text-white'
                                  : 'bg-amber-500 text-white'
                                : 'bg-surface-alt text-content-secondary hover:bg-surface-hover disabled:opacity-50'
                            }`}
                          >
                            {visiblePaymentMethod === m && <svg data-payment-selected aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="m4 10 4 4 8-8" /></svg>}
                            {t(PAYMENT_METHOD_KEYS[m])}
                          </button>
                        );
                      })}
                    </div>
                    {/* 後日払いを選んだときだけ、同じ行にお支払予定日（既定＝翌日・最長 30 日）。行は増やさない（一屏契約） */}
                    {tab.slipType !== 'SALE' && isPayLater(tab.paymentMethod) && (() => {
                      const slipDate = tab.transactionDate ?? jstToday();
                      const { min, max } = payLaterDueBounds(slipDate);
                      return (
                        <label className="flex items-center gap-1.5 whitespace-nowrap" title={t('slip.footer.payLaterDueHint')}>
                          <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400">{t('slip.footer.payLaterDue')}</span>
                          <input
                            type="date"
                            data-testid="pay-later-due"
                            value={tab.payLaterDueDate ?? defaultPayLaterDueDate(slipDate)}
                            min={min}
                            max={max}
                            disabled={isLocked}
                            onChange={(e) => updateField(tabId, 'payLaterDueDate', e.target.value || undefined)}
                            className="slip-cell-box rounded-lg border border-amber-400 bg-surface-input px-2 text-xs font-bold tabular-nums text-content min-h-[var(--slip-btn-h)] disabled:opacity-60"
                          />
                        </label>
                      );
                    })()}
                  </div>
  );
  const tradeStripTop = tradeStripAtTop(isMobile);
  // 清空本単の釦。PC は交易条の右端に普通の大きさで（大王 2026-11-24 問答卡 甲）、手機は車号の見出しの行に従来の形で置く。
  // 🔴 Tab の順に入れない: Tab で交易条から車号へ行く途中で止まり、Enter/空白で整単が確認なしに空になる（A 審 #657 P2）。
  // キーボードでは Ctrl+Shift+Backspace が残る。確認なし・8 秒の元に戻す（Q-28）は変えない
  const clearSlipButton = !isLocked && tab ? (
    <button
      type="button"
      data-testid="clear-slip-button"
      data-tour="btn-save-clear"
      tabIndex={-1}
      onClick={handleReset}
      disabled={tab.saving}
      title={t('slip.clear.tooltip')}
      aria-label={t('slip.clear.tooltip')}
      className={tradeStripTop
        ? 'entry-form__clear-btn entry-form__clear-btn--strip inline-flex h-9 flex-none items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-line bg-surface-card px-3 text-sm font-semibold text-content-secondary transition-colors hover:border-red-500 hover:bg-red-50 hover:text-red-600 disabled:opacity-40 dark:hover:border-red-400 dark:hover:bg-red-950/40 dark:hover:text-red-300'
        : 'entry-form__clear-btn inline-flex h-6 w-full flex-none items-center justify-center gap-1 rounded-md border border-line bg-transparent px-2 text-xs font-medium text-content-tertiary transition-colors hover:border-red-500 hover:text-red-600 disabled:opacity-40 max-md:h-touch max-md:min-h-touch dark:hover:border-red-400 dark:hover:text-red-300'}
    >
      <svg className={tradeStripTop ? 'h-4 w-4' : 'h-3.5 w-3.5'} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
        <path fillRule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v6a1 1 0 102 0V8a1 1 0 00-1-1z" clipRule="evenodd" />
      </svg>
      <span>{t(tradeStripTop ? 'slip.clear.buttonLong' : 'slip.clear.button')}</span>
    </button>
  ) : null;
  const financialChoice = (
          <div className="entry-form__financial-choice">
          <div className="entry-form__customer-heading">
            <span className="entry-form__section-label">{t('slip.footer.slipType')}</span>
            <div className="entry-type-switch" role="group" aria-label={t('slip.footer.slipType')}>
              {(['PURCHASE', 'SALE'] as const).map(type => (
                <button key={type} type="button" disabled={isLocked} aria-pressed={(tab.slipType || 'PURCHASE') === type}
                  data-slip-type={type} onClick={() => handleSlipTypeToggle(type)}
                  /* 手機は短い呼び名。読み上げと長押しには括弧つきの全称を残す */
                  title={t(type === 'SALE' ? 'slipType.sale' : 'slipType.purchase')}
                  aria-label={t(type === 'SALE' ? 'slipType.sale' : 'slipType.purchase')}>
                  {isMobile
                    ? t(type === 'SALE' ? 'slipType.saleShort' : 'slipType.purchaseShort')
                    : t(type === 'SALE' ? 'slipType.sale' : 'slipType.purchase')}
                  {entrySlipType === type && <svg data-type-selected aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="m4 10 4 4 8-8" /></svg>}
                </button>
              ))}
            </div>
          </div>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
              {transactionPaymentChoice}
              {/* 付款方式の判断を一度だけ聞く（拿不准の客だけ・Q-20261008-18 修訂）。ここに出す＝一屏の高さを増やさない（付款方式と同じ行・折り返しだけ） */}
              {tab.paymentDefaultAsk && tab.paymentDefaultAsk.customerId === tab.customerId && tab.slipType !== 'SALE' && (
                <div className="payment-default-prompt-holder">
                <PaymentDefaultPrompt customerId={tab.paymentDefaultAsk.customerId} companyName={tab.customerName} expected={tab.paymentDefaultAsk.expected}
                  disabled={isLocked} onAnswered={method => updateFields(tabId, { paymentMethod: method, paymentMethodPicked: true, paymentDefaultAsk: undefined })}
                  onStale={() => updateFields(tabId, { paymentDefaultAsk: undefined })} />
                </div>
              )}
            </div>
          </div>
  );
  // 赤い「署名なしで強制印刷」は止められたときだけ（判断は utils/forcePrint・JSX に条件を書かない）
  const offerForcePrint = shouldOfferForcePrint(tab, forcePrintBlocked);
  // 釦が出ていた間に行き止まり（上限超え等）になったら、消した釦の幅だけ枠を残す（左の釦を動かさない・裁定 111）
  const holdForcePrintBar = forcePrintBarHeld(tab, forcePrintBlocked, forcePrintBarSlot);
  if (holdForcePrintBar !== forcePrintBarSlot) setForcePrintBarSlot(holdForcePrintBar);
  // 車番・顧客名のどちらかが空なら釦は全部灰色（大王 10-14「必须有内容才能强制打印」）
  const forcePrintNeedsFill = forcePrintNeedsInput(tab);
  const forcedNotice = forcedPrintNotice(tab);
  // 外場から戻した伝票で印刷を止めているわけ（底部条の右下の一行と右栏の提示行が同じ字を読む）
  const fieldReturnedReasonKey = fieldForcedMarkUnsent(tab) ? 'field.band.markUnsentBlocked' : fieldStuck === 'ended' ? 'field.band.endedBlocked' : fieldStuck === 'editing' ? 'field.band.editingBlocked' : fieldStuck ? 'field.band.stuckBlocked' : 'field.band.printBlocked';
  // 鎖定後の印刷・Mail・LINE・Slack（底部条と右栏が同じ一覧・同じ処理を使う。中身は前の位置から動かしただけ）
  const lockedQuickActions = (tab.savedSlipId ? [
    { label: t('slip.action.print'), actionKey: 'print' as const, action: { print: true }, icon: (
      <svg className="w-3.5 h-3.5" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M5 4v3H4a2 2 0 00-2 2v3a2 2 0 002 2h1v2a2 2 0 002 2h6a2 2 0 002-2v-2h1a2 2 0 002-2V9a2 2 0 00-2-2h-1V4a2 2 0 00-2-2H7a2 2 0 00-2 2zm8 0H7v3h6V4zm0 8H7v4h6v-4z" clipRule="evenodd" /></svg>
    )},
    { label: 'Mail', actionKey: 'email' as const, action: { email: true }, icon: (
      <svg className="w-3.5 h-3.5" viewBox="0 0 20 20" fill="currentColor"><path d="M2.003 5.884L10 9.882l7.997-3.998A2 2 0 0016 4H4a2 2 0 00-1.997 1.884z"/><path d="M18 8.118l-8 4-8-4V14a2 2 0 002 2h12a2 2 0 002-2V8.118z"/></svg>
    )},
    { label: 'LINE', actionKey: 'line' as const, action: { line: true }, icon: (
      <svg className="w-3.5 h-3.5" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M18 10c0 3.866-3.582 7-8 7a8.841 8.841 0 01-4.083-.98L2 17l1.338-3.123C2.493 12.767 2 11.434 2 10c0-3.866 3.582-7 8-7s8 3.134 8 7zM7 9H5v2h2V9zm8 0h-2v2h2V9zM9 9h2v2H9V9z" clipRule="evenodd"/></svg>
    )},
    { label: 'Slack', actionKey: 'slack' as const, action: { slack: true }, icon: (
      <svg className="w-3.5 h-3.5" viewBox="0 0 20 20" fill="currentColor"><path d="M4.7 12.6a1.6 1.6 0 11-1.6-1.6h1.6v1.6zm.8 0a1.6 1.6 0 013.2 0v4a1.6 1.6 0 11-3.2 0v-4zM7.1 4.7a1.6 1.6 0 111.6-1.6v1.6H7.1zm0 .8a1.6 1.6 0 010 3.2h-4a1.6 1.6 0 110-3.2h4zM15 7.1a1.6 1.6 0 111.6 1.6H15V7.1zm-.8 0a1.6 1.6 0 01-3.2 0v-4a1.6 1.6 0 013.2 0v4zM12.6 15a1.6 1.6 0 11-1.6 1.6V15h1.6zm0-.8a1.6 1.6 0 010-3.2h4a1.6 1.6 0 010 3.2h-4z"/></svg>
    )},
  ] : []) as { label: string; actionKey: 'print' | 'email' | 'line' | 'slack'; action: Parameters<typeof slipApi.executeActions>[1]; icon: React.ReactNode }[];
  const visibleLockedQuickActions = lockedQuickActions
    // 作廃からは1つも出さない（通知は「作成されました」の件名で飛び、打ち消せない。
    // 印刷は作廃の痕跡が無い紙になる）。設定で切ったチャネルもここで消える
    // — 「新規では LINE が無いのに完了伝票にはある」を作らない
    .filter(({ actionKey }) => visibleLockedActions(visualState, channelStatus).includes(actionKey));
  const runLockedQuickAction = async ({ label, actionKey, action }: (typeof lockedQuickActions)[number]) => {
    if (!tab.savedSlipId) return;
    try {
      if (action.print) {
        // Re-print: use existing print flow with confirmation dialog
        // 再印刷は紙だけ。隣に専用の記帳 / 売鉄計上ボタンがあるため、
        // ここから同じ業務操作を重ねて実行しない。
        pendingLedgerRef.current = false;
        pendingSaleRecordRef.current = false;
        handlePrint();
        return;
      }
      // Email/LINE: call backend, check actual result
      const r = await slipApi.executeActions(tab.savedSlipId, action);
      const status = r.data[actionKey];
      if (status === true) {
        const prev = tab.actionsDone || {};
        updateActionsDoneWithoutDirty({
          ...prev,
          [actionKey]: (prev[actionKey] || 0) + 1,
        });
        toast.success(t('slip.toast.sendDone', { label }));
      } else if (status === TEST_SLIP_NOT_SENT) {
        toast.info(t('slip.toast.testNotSent'));
      } else if (status === 'disabled') {
        toast.error(t('slip.toast.channelDisabled', { label }));
      } else {
        toast.error(t('slip.toast.sendFailed', { label, reason: status ? String(status) : t('slip.toast.unknownError') }));
      }
    } catch { toast.error(t('slip.toast.sendFailed', { label, reason: t('slip.toast.unknownError') })); }
  };
  // 編集中の道具（第2回待ち・仮計量票・保存・外場へ回す）。底部条ではこの並びのまま、右栏では等幅の道具の段に入る
  const editingTools = (
    <>
      <SecondWeighWaitButton tab={tab} />
      <TempWeighSlipButton tab={tab} />
      <Button
        variant="primary"
        onClick={() => { void handleManualSave(); }}
        disabled={!canSave || fieldReturned}
        title={fieldReturned ? t('field.band.printBlocked') : saveDisabledReason}
        className={`entry-form__save gap-1.5 md:gap-2 px-3 md:px-6 py-2 md:py-2.5 text-sm font-semibold disabled:opacity-40 shadow-sm ${
          savesAsDraft
            ? 'bg-slate-500 hover:bg-slate-600'   // 下書き = 伝票番号を取らない
            : 'bg-indigo-600 hover:bg-indigo-700'
        }`}
      >
        {savesAsDraft ? (
          // 下書きは「まだ確定していない」ことが一目で分かる見た目にする
          <svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
            <path d="M17.414 2.586a2 2 0 00-2.828 0L7 10.172V13h2.828l7.586-7.586a2 2 0 000-2.828z" />
            <path fillRule="evenodd" d="M2 6a2 2 0 012-2h4a1 1 0 010 2H4v10h10v-4a1 1 0 112 0v4a2 2 0 01-2 2H4a2 2 0 01-2-2V6z" clipRule="evenodd" />
          </svg>
        ) : (
          <svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
            <path d="M15.707 4.293a1 1 0 010 1.414l-7 7a1 1 0 01-1.414 0l-3-3a1 1 0 011.414-1.414L8 10.586l6.293-6.293a1 1 0 011.414 0z" />
          </svg>
        )}
        <span>{savesAsDraft ? t('slip.action.saveDraft') : t('slip.action.save')}</span>
      </Button>
      {/* 「外場へ回す」: 保存と印刷の間の 150px の固定枠。釦は枠の中で顔だけ替わる（出入りで他を動かさない・裁定 111） */}
      <FieldHandoverButton tab={tab} />
    </>
  );
  // 「保存して印刷 ▾」の塊（右栏では主の釦の席にそのまま入る）
  const executeBlock = (
    <div className={`entry-form__execute relative flex items-stretch${fieldStuck ? ' hidden' : ''}`}
      data-print-cue={printCueKind === 'waiting' && !printLoading ? (printCueAuto ? 'auto' : 'waiting') : undefined}>
      {(() => {
      // 点の数 = 出ている行の数。消えた行を数えると「5個中3個ON」のように
      // 画面に無い行が分母に混ざる
      const flagList = actionOptions.map(o => effectiveFlags[o.key]);
      const onCount = flagList.filter(Boolean).length;
      const allOn = onCount === flagList.length;
      const bgColor = allOn ? 'bg-blue-600 hover:bg-blue-700' : onCount === 0 ? 'bg-gray-500 hover:bg-gray-600' : 'bg-amber-600 hover:bg-amber-700';
      return (<>
      <button
        data-tour="btn-execute"
        aria-busy={execWaiting || executing || printLoading}
        onClick={() => { void handleExecuteActions(); }}
        disabled={(!canPrint && !splitPrintHold) || execWaiting || executing || printLoading || fieldReturned || fieldDeleted}
        title={fieldDeleted ? t('field.band.deletedBlocked') : undefined}
        className={`flex items-center gap-1.5 px-3 md:px-5 py-2 md:py-2.5 rounded-l-lg text-sm font-semibold text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors shadow-sm ${bgColor}`}
      >
        {printLoading && <span className="sr-only" role="status">{t('slip.print.preparingReception')}</span>}
        {(execWaiting || executing || printLoading) ? (
          <span className="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
        ) : (
          <svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
            <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM9.555 7.168A1 1 0 008 8v4a1 1 0 001.555.832l3-2a1 1 0 000-1.664l-3-2z" clipRule="evenodd" />
          </svg>
        )}
        <span className="grid">
          <span className="col-start-1 row-start-1 text-center">{executing ? t('slip.exec.running') : splitPrintN != null && effectiveFlags.doPrint ? t('slip.split.print.label', { n: splitPrintN }) : actionPresentation.primaryLabelKeys.map(key => t(key)).join(' · ')}</span>
          {splitGroupSize != null && <span aria-hidden className="invisible col-start-1 row-start-1">{actionPresentation.primaryLabelKeys.map(key => t(key)).join(' · ')}</span>}
          {splitGroupSize != null && <span aria-hidden className="invisible col-start-1 row-start-1">{t('slip.split.print.label', { n: splitGroupSize })}</span>}
        </span>
      </button>
      <button
        ref={actionOptionsButtonRef}
        onClick={() => setShowActionPopover(p => !p)}
        className={`flex items-center justify-center gap-1 px-2.5 max-md:min-h-touch md:py-2.5 rounded-r-lg border-l border-white/20 text-white transition-colors ${
          showActionPopover ? (allOn ? 'bg-blue-700' : onCount === 0 ? 'bg-gray-600' : 'bg-amber-700') : bgColor
        }`}
        title={t('slip.exec.options')}
        aria-label={t('slip.exec.options')}
        aria-expanded={showActionPopover}
      >
        <span className="text-xs">{t('slip.exec.options')}</span>
        <svg className={`w-3 h-3 ml-0.5 transition-transform ${showActionPopover ? 'rotate-180' : ''}`} viewBox="0 0 20 20" fill="currentColor">
          <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
        </svg>
      </button>
      </>);
    })()}
      {/* 細線手（10-11 の精致手势と同じ絵）で 2 回押す → 静かな青い輪だけ残す。30 秒で 1 回だけ再演（鳴らさない）。
          ⚠️ 釦の後ろに置く —— 前に置くと `> button:first-child` の様式が外れる */}
      {printCueKind === 'waiting' && !printCueAuto && !printLoading && !executing && (
        <span key={printCueState.replay} className="print-cue-hand" data-replay={printCueState.replay > 0 ? '' : undefined}
          data-testid="print-cue-hand">
          <span className="print-cue-ring" aria-hidden="true" />
          <span className="print-cue-ring print-cue-ring--late" aria-hidden="true" />
          <span className="print-cue-hand__point"><CounterTapHand /></span>
        </span>
      )}
      {/* Popover panel */}
      {isActive && showActionPopover && (
          <AnchoredOverlay
            getAnchor={() => actionOptionsButtonRef.current}
            width={288}
            maxHeight={430}
            preferredSide="top"
            align="end"
            backdrop
            focusOnOpen
            label={t('slip.exec.options')}
            onDismiss={() => setShowActionPopover(false)}
            className="entry-form__action-popover bg-white dark:bg-gray-800 rounded-lg shadow-2xl border border-gray-200 dark:border-gray-700"
          >
            <div className="px-3 pt-3 pb-1.5">
              <div className="text-[11px] font-semibold text-content-tertiary tracking-wide mb-2">{t('slip.exec.options')}</div>
              {/* 行の出どころは utils/slipActionOptions.ts。ここにべた書きしない
                  — べた書きだったせいで、設定で LINE を切っても画面に残り、
                  押すと後端が "disabled" を返すだけの「送ったつもり」になっていた */}
              {/* label は呼び名の正本（日本語・改名検知用）。画面は labelKey を訳して出す */}
              {actionOptions.map(({ key, labelKey }) => (
                <button
                  key={key}
                  role="switch"
                  aria-checked={effectiveFlags[key]}
                  onClick={() => actionFlags.toggle(key)}
                  className="flex items-center justify-between w-full py-2 group"
                >
                  <span className={`text-[13px] font-medium ${effectiveFlags[key] ? 'text-gray-800 dark:text-gray-100' : 'text-content-tertiary'} transition-colors`}>{t(labelKey)}</span>
                  <div className={`relative w-9 h-5 rounded-full transition-colors duration-200 ${
                    effectiveFlags[key] ? 'bg-emerald-500' : 'bg-gray-300 dark:bg-gray-600'
                  }`}>
                    <div className={`absolute top-[2px] left-[2px] w-4 h-4 bg-white rounded-full shadow-sm transition-transform duration-200 ${
                      effectiveFlags[key] ? 'translate-x-4' : 'translate-x-0'
                    }`} />
                  </div>
                </button>
              ))}
            </div>
            <div className="flex items-center justify-between px-3 py-2 bg-gray-50 dark:bg-gray-750 border-t border-gray-100 dark:border-gray-700">
              <div className="flex gap-1.5">
                {/* 「全ON」は**出ている行だけ** ON にする。消えた行まで true にすると
                    画面に無いのに送信要求だけ飛ぶ（実行結果に "disabled" が並ぶ） */}
                <button onClick={() => actionFlags.setAll(
                  Object.fromEntries(actionOptions.map(o => [o.key, true]))
                )}
                  className="text-[11px] px-2 py-0.5 rounded font-medium text-emerald-600 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-900/30 transition-colors">{t('slip.exec.allOn')}</button>
                {/* 全ON と対称に actionOptions から生成する。手書きの列挙は
                    doSaleRecord の漏れ（全OFFでも売鉄計上だけ ON のまま）を生んだ */}
                <button onClick={() => actionFlags.setAll(
                  Object.fromEntries(actionOptions.map(o => [o.key, false]))
                )}
                  className="text-[11px] px-2 py-0.5 rounded font-medium text-content-tertiary hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors">{t('slip.exec.allOff')}</button>
              </div>
            </div>
            <div className="px-3 pb-2 pt-0.5 bg-gray-50 dark:bg-gray-750 text-[10px] leading-snug text-content-tertiary">
              {t('slip.exec.optionsHint')}
            </div>
          </AnchoredOverlay>
      )}
    </div>
  );
  // Keep the original execution and locked-state handlers together; only their position changes.
  const transactionActions = (
          <div className="entry-form__actions flex flex-wrap items-center justify-end gap-2">
            {/* 強制印刷した伝票の印 ③（右下の橙の一行）: 誰が何時に刷ったか・台帳は未確認・要補完 */}
            {forcedNotice && (
              <span data-testid="force-print-done" className="basis-full text-right text-[13.5px] font-bold text-[#c2410c] dark:text-orange-300">
                {t('slip.forcePrint.done', { time: forcedNotice.time || '—', by: forcedNotice.by || '—' })}
              </span>
            )}
            {/* 強制印刷の釦が灰色のわけ（右下の一行・草稿 v4 の灰字）: 車番・顧客名は画面のいつもの欄で入れれば釦がすぐ赤に戻る */}
            {offerForcePrint && forcePrintNeedsFill && (
              <span data-testid="force-print-needs-input" className="basis-full text-right text-[13.5px] font-bold text-[#52606e] dark:text-gray-400">
                {t('slip.forcePrint.needsInput')}
              </span>
            )}
            {/* 仮一時記録から続けている開単の「仮条の単価（参考）」。参考表示だけ・単価は入れない。
                保存できたら仮記録を転記済みにする。通常の開単では何も描かない */}
            <TempSlipReference tab={tab} />
            {lockedToolbarActions.primary === 'payment' && tab.savedSlipId && (
              <button
                onClick={() => setLedgerConfirmSlip({ id: tab.savedSlipId!, no: tab.savedSlipNo ?? null })}
                className="text-[10px] md:text-[11px] font-bold px-2 md:px-3 py-1 rounded-full border border-amber-400/50 bg-amber-50 text-amber-600 hover:bg-amber-500 hover:text-white dark:bg-amber-900/20 dark:text-amber-400 dark:hover:bg-amber-500 dark:hover:text-white transition-all"
              >
                <span className="hidden md:inline">{t('slip.action.paymentConfirm')}</span><span className="md:hidden">{t('slip.action.ledgerEntryShort')}</span>
              </button>
            )}
            {lockedToolbarActions.primary === 'payLater' && tab.savedSlipNo != null && (
              <button
                onClick={() => setPayLaterDialogNo(tab.savedSlipNo ?? null)}
                data-testid="pay-later-open"
                className="text-[10px] md:text-[11px] font-bold px-2 md:px-3 py-1 rounded-full border border-amber-400/50 bg-amber-50 text-amber-600 hover:bg-amber-500 hover:text-white dark:bg-amber-900/20 dark:text-amber-400 dark:hover:bg-amber-500 dark:hover:text-white transition-all"
              >
                {t('payLater.modal.pay')}
              </button>
            )}
            {lockedToolbarActions.primary === 'saleRecord' && tab.savedSlipId && (
              <button
                onClick={handleConfirmSaleRecord}
                className="text-[10px] md:text-[11px] font-bold px-2 md:px-3 py-1 rounded-full border border-amber-400/50 bg-amber-50 text-amber-600 hover:bg-amber-500 hover:text-white dark:bg-amber-900/20 dark:text-amber-400 dark:hover:bg-amber-500 dark:hover:text-white transition-all"
              >
                <span className="hidden md:inline">{t('slip.action.saleRecord')}</span><span className="md:hidden">{t('slip.action.saleRecordShort')}</span>
              </button>
            )}
            {lockedToolbarActions.editReturn && tab.savedSlipId && (
              <button
                onClick={() => setCancelPrintConfirmOpen(true)}
                className="text-[10px] md:text-[11px] font-medium px-2 md:px-3 py-1 rounded-full border border-gray-300 dark:border-gray-600 text-gray-500 dark:text-gray-400 hover:bg-gray-500 hover:text-white transition-all"
              >
                <span className="hidden md:inline">{t('slip.action.backToEdit')}</span><span className="md:hidden">{t('slip.action.backToEditShort')}</span>
              </button>
            )}
            {/* 記帳済み: 取引そのものの取消（＝作廃）。
                「記帳だけ取り消す」は大王の運用に存在しない — 取り消すのは
                取引が発生しなかった時だけ、という裁定（2026-08-09） */}
            {lockedToolbarActions.voidTransaction && tab.savedSlipId && (
              <button
                onClick={() => setVoidConfirmOpen(true)}
                className="text-[10px] md:text-[11px] font-medium px-2 md:px-3 py-1 rounded-full border border-red-400/50 bg-red-50 text-red-500 hover:bg-red-500 hover:text-white dark:bg-red-900/20 dark:text-red-400 dark:hover:bg-red-500 dark:hover:text-white transition-all"
              >
                {t('slip.action.voidTransaction')}
              </button>
            )}
            {/* 実行の上の 1 行。確認後の合図（方案 B）と「受付を確認しています…」もここで言う —— 一屏に行を足さない */}
            {/* 🔴 最高指示 111: 行は常に席を取る（印刷済みで刷り直すときに 1 行が差し込まれて釦が下がっていた）。言うことが無いときは空 */}
            <div className="entry-form__action-summary" aria-live="polite" data-testid="print-cue-line"
              data-print-cue={printLoading ? 'preparing' : printedPaperStale ? 'discard' : printCueKind !== 'none' ? printCueKind : undefined}>
              {(!isLocked || printLoading || printedPaperStale || printCueKind === 'printedConfirmed') && (printLoading ? (
                  <span className="entry-form__print-cue-text">{t('slip.print.preparingReception')}</span>
                ) : printedPaperStale ? (
                  /* 刷った後に撤回した・直して送り直した —— 先の紙はもう今の明細ではない（D 稿 CgHQss8S ④・橙）。刷り直すと消える */
                  <span className="entry-form__print-cue-text text-[#b45309] dark:text-amber-400" data-testid="print-cue-discard">{t('slip.printCue.discardPaper')}</span>
                ) : printCueKind === 'waiting' ? (
                  <span className="entry-form__print-cue-text">
                    {t(printCueWaitingKey(printCueAuto, printCueBeforeConfirm))}
                    {printCueState.soundLocked && <span className="entry-form__print-cue-sound">{t('slip.printCue.soundLocked')}</span>}
                  </span>
                ) : printCueKind === 'revoked' ? (
                  <span className="entry-form__print-cue-text">{t('slip.printCue.revoked')}</span>
                ) : printCueKind === 'resigning' ? (
                  <span className="entry-form__print-cue-text">{t('slip.printCue.resigning')}</span>
                ) : printCueKind === 'printedConfirmed' ? (
                  <span className="entry-form__print-cue-text">{t('slip.printCue.printedConfirmed')}</span>
                ) : (
                  <>
                    <span>{t('slip.exec.options')}</span>
                    <strong>{actionPresentation.actionLabelKeys.map(key => t(key)).join(' · ')}</strong>
                  </>
                ))}
            </div>
            {isLocked ? (
              /* flex-wrap: 375px では 印刷/Mail/LINE/Slack だけで横幅を使い切り、
                 出口ボタンが画面外へ切れて「誘導」そのものが見えなくなる（実機で確認）。
                 折り返せば出口は次の行に全幅で載る。≥md は 1 行に収まるので無影響 */
              <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
                {/* Quick action buttons for locked slips */}
                {visibleLockedQuickActions.map((quick) => {
                  const { label, actionKey, icon } = quick;
                  const count = tab.actionsDone?.[actionKey] || 0;
                  return (
                  <button
                    key={label}
                    onClick={() => { void runLockedQuickAction(quick); }}
                    className="relative flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                  >
                    {icon}
                    <span>{label}</span>
                    {count > 0 && (
                      <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 flex items-center justify-center rounded-full bg-emerald-500 text-white text-[9px] font-bold px-1">
                        {count}
                      </span>
                    )}
                  </button>
                  );
                })}
                {/* 本人確認書（大王 2026-09-26 草稿 B・12:1x: ADMIN と OPERATOR）。出すかは部品の純関数が決める */}
                <HonninKakuninButton slipId={tab.savedSlipId} slipNo={tab.savedSlipNo} visualState={visualState}
                  group={groupSlipsOfTab(tab)} />
                {/* 出口は状況に応じて 1 つだけ（大王の裁定 2026-08-08）。
                    隣に空きタブが在るならそれを使うのが自然でタブも増えない。
                    無ければ従来どおり新規作成 — 新しい要素は足さないので高さ予算はゼロ */}
                <Button
                  variant="success"
                  onClick={() => {
                    if (slipExit.kind === 'switch') setActiveTab(slipExit.tabId);
                    else resetTabToNew(tabId, tab?.operatorName);
                  }}
                  className="px-4 py-1.5 text-xs font-semibold shadow-sm w-full md:w-auto"
                >
                  {slipExit.label}
                </Button>
              </div>
            ) : (
              <>
                {/* Re-print button (for already printed slips) */}
                {/* ここは isLocked が false の枝なので、slipStatus が PRINTED / LEDGER_CONFIRMED に
                    なることはない。かつて在った「再印刷」ボタンと、クリアボタンの
                    `disabled={PRINTED || LEDGER_CONFIRMED}` は**どちらも到達不能**だったので撤去した
                    （再印刷はロック側のクイックボタン群に在る）。 */}
                {/* 仮一時印刷（一時計量票・大王 2026-10-05）。正式伝票には触れない・タブには何も書かない。
                    1.3 の L3 でこの 1 行ごと底の操作帯へ動く（部品は親の DOM に依存しない） */}
                {editingTools}
                {/* === Action Panel: Execute + Options === */}
                {fieldReturned && (
                  <span data-testid="field-returned-print-blocked" data-field-stuck={fieldStuck ?? undefined}
                    className={`max-w-[18rem] text-xs font-bold leading-4 ${fieldStuck ? 'text-[#d70015]' : 'text-[#c2410c]'}`}>
                    {t(fieldReturnedReasonKey)}
                  </span>
                )}
                {offerForcePrint && !fieldStuck && <ForcePrintButton variant="bar" disabled={executing || printLoading || fieldReturned || fieldDeleted} needsInput={forcePrintNeedsFill} onConfirm={() => void runForcePrint()} />}
                {!offerForcePrint && holdForcePrintBar && !fieldStuck && <ForcePrintButton variant="bar" slotOnly onConfirm={() => undefined} />}
                {/* 取り消しが届かない戻し中は、印刷釦の位置に赤い「署名なしで強制印刷 F8」（草稿 v2 b: 手が覚えている場所・F8 もここ） */}
                {fieldStuck && (
                  <FieldReturnForcePrint variant="bar" f8={isActive} disabled={executing || printLoading}
                    needsInput={forcePrintNeedsFill} onConfirm={() => void runFieldForcePrint()} />
                )}
                {executeBlock}
              </>
            )}
          </div>
  );

  const showCurrentPrintConfirmation = isActive && printConfirmSlipId != null
    && (printConfirmOwnershipRef.current?.() ?? false);
  const currentPrintUncertain = printUncertain && printUncertain.slipId === printConfirmSlipId ? printUncertain : null;
  const currentMarkRetry = markRetryFor(printMarkRetry, printConfirmSlipId);
  /* 🔴 P0 A: 待認の三択の卡片を出している間（決めるまでの一時の状態）は、明細表が場所を譲って中でスクロールする
     （entry-form--identity-pending・index.css）。卡片の分だけ印刷釦が画面外へ落ちないように（1920×945・明細 7 行で実測） */
  const identityCardShown = !!counterLiveSession && counterLiveSession.pcTabKey === tabId && counterIdentityPending(counterLiveSession) && !identityPrompt;
  /* 客人確認の受付条（D v4・Q-20261008-09）。PC は客人確認の区の中（状態文字框）へ、手機は従来どおり客カードの末尾へ。
     同じ要素を 2 か所に書かない（props の片方だけ直す事故を防ぐ）ので 1 つの変数にする */
  /* この受付で旧写しを沿用した（帯は閉じた後）。顧客名の上の小札を「沿用旧证件 · ↻ 重扫」に<b>その場で</b>替える
     （D 草稿 v6・大王 2026-10-23）。🔴 顧客名の下へ一行を足さない（最高指示 111: 明細表を押し下げた） */
  const storedFrontAdoptedHere = storedFrontAdopted && !storedFront && counterSession?.id === storedFrontAdopted.sessionId && !isLocked
    ? storedFrontAdopted : null;
  const counterStripNode = counterSession ? (
            <div className="entry-form__counter-strip pointer-events-auto mt-2 md:mt-0" data-counter-strip-tab={tabId}>
              <CounterSessionStrip
                compact
                zoneLayout={!isMobile}
                actionsHost={counterActionsHost}
                primaryHost={counterPrimaryHost}
                confirmChipHost={counterConfirmChipHost}
                onStatusText={setZoneHint}
                autoCollectHold={counterLiveSession != null && counterAutoCollect(counterLiveSession, tab) === 'HOLD'}
                sessionId={counterSession.id}
                who={counterSession.who}
                managementOnly={counterSession.managementOnly}
                swap={counterSwap ? { ...counterSwap, busy: counterPreparing, onSwap: () => { void swapCounterCustomer(); } } : null}
                /* 受け取った受付を覚えておく。伝票を保存できた時点で結び付け、
                   署名が三連票へ刷られるようにする（便 4 で申告内容の差分確認を足す） */
                onCollected={s => { void handleCounterCollected(s).catch(error => toast.error(getApiErrorMessage(error, t('counterStrip.autoCollectFailed')))); }}
                savedSlipId={tab.savedSlipId}
                onSessionRead={handleCounterSessionRead}
                onDismiss={() => { counterLatestSessionRef.current = null; setCounterLiveSession(null); setCounterSession(null); }}
                onOperatorCancel={handleOperatorCancel}
                onPickIdExit={chooseCounterIdExit}
                onUseStoredCopy={reopenStoredFront}
                onReuseDeclaration={reuseCounterDeclaration}
                onConfirmDocumentCandidate={confirmDocumentCustomer}
                onUndoAutoRecognition={undoAutoRecognition}
                slipFinished={counterSlipFinished(visualState)}
                onIpadBypassed={(info) => { if (!info.slipRecorded) ipadBypassPendingRef.current = { reason: info.reason, note: info.note }; }}
                /* 証件で複数に当たったら候補を並べ、押せば通常の顧客選択と同じ道で選ぶ（大王 2026-09-29） */
                onPickCandidate={async (customer) => {
                  const source = counterLatestSessionRef.current;
                  if (source && isDocumentChoiceReception(source)) {
                    await selectCustomer(customer, undefined, captureDocumentChoice(source));
                    return;
                  }
                  await selectCustomerRef.current?.(customer);
                  // 以前のお客様を選んだら、次の読み直しを待たずに伝票の氏名を全名へ
                  const latest = counterLatestSessionRef.current;
                  if (latest) handleCounterSessionRead(latest);
                }}
                selectedCustomerId={tab.customerId}
                /* v3.2 T3a ⑥: 伝票の客が決まっていて主档に住所が無いときだけ「顧客マスタに登録する」を出す */
                masterAddressBlank={tab.customerId != null && !(tab.customerAddress ?? '').trim()}
                shownName={tab.customerName}
                onAddressRegistered={address => updateField(tabId, 'customerAddress', address)}
                onResendAfterNotMe={mode => {
                  /* ② 受付を外して客をはずす。送り直しは受付が外れた後（下の effect）—— 同じ描画で送ると古い受付に阻まれる */
                  resendAfterNotMeRef.current = mode;
                  counterLatestSessionRef.current = null; setCounterLiveSession(null); setCounterSession(null);
                  handleClearCustomerName();
                }}
                legacyDeclined={counterLegacyDeclined === counterSession.id}
                onDeclineLegacy={() => {
                  counterLegacyDeclinedRef.current = counterSession.id;
                  setCounterLegacyDeclined(counterSession.id);
                }}
              />
            </div>
          
  ) : null;

  // 重量計と金額・操作の釦。窄い画面では今までどおり底部条の中、1813px 以上では右栏（entry-form__rail）に置く。
  // 同じ JSX を 1 つだけ持ち、置き場だけを wideRail で選ぶ（2 か所に書き写さない）
  const weightBlock = (
            <>
              {/* ── 重量計セクション（固定幅） ── */}
              {/* 🔴 最高指示 111: 見出しと値は常に 1 行（折り返すと底部条が伸びて明細が縮む・10-24 D 実測）。
                  溢れる分は CSS（entry-compact.css）で「…」にし、全文は title。flex-wrap を戻さない */}
              <div className="entry-form__weight min-w-0 shrink-0 flex flex-col items-end gap-x-3 gap-y-1" data-no-wrap-cell="weight-total">
                <div className="text-[10px] font-bold text-content-tertiary uppercase tracking-widest mb-0.5" title={quantityTotalLabel}>{quantityTotalLabel}</div>
                {/* 上限超過は「入力を直してください」の催促。作廃では直せないので出さない
                    （注記行・金額の強調と同じ規則: 作廃には「これからすること」を言わない） */}
                {weightOverflow && visualState !== 'void' ? (
                  <div className="min-w-0 whitespace-nowrap overflow-hidden text-ellipsis text-base font-bold text-red-500 dark:text-red-400" data-weight-overflow="" title={t('slip.footer.weightOverflow')}>{t('slip.footer.weightOverflow')}</div>
                ) : (
                  <div className="min-w-0 max-w-full whitespace-nowrap overflow-hidden text-ellipsis text-2xl font-extrabold text-gray-800 dark:text-gray-100 tabular-nums text-right" aria-label={quantityTotalLabel} data-unit-count={Math.min(quantityDisplay.length, 3)}
                    title={quantityDisplay.map(({ unit, quantity }) => `${quantity.toLocaleString(undefined, { minimumFractionDigits: unit === 'kg' ? 1 : 0, maximumFractionDigits: 2 })} ${unit}`).join(' · ')}>
                    {quantityDisplay.map(({ unit, quantity }, index) => (
                      <span key={unit} className="whitespace-nowrap">
                        {index > 0 && <span aria-hidden="true" className="text-sm font-normal text-content-tertiary mx-2">·</span>}
                        {quantity.toLocaleString(undefined, { minimumFractionDigits: unit === 'kg' ? 1 : 0, maximumFractionDigits: 2 })}
                        <span className="text-sm font-semibold text-content-tertiary ml-1">{unit}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </>
  );
  const checkoutBlock = (
            <div className="entry-form__checkout">
              <div className="entry-form__execution-identity"><SlipTypeBadge slipType={tab.slipType} compact />
                <strong title={tab.customerName}>{tab.customerName || tab.plateNo || t('slip.field.customerName')}</strong>
                {tab.plateNo && <span>{tab.plateNo}</span>}
              </div>
              {/* Amounts and actions share one stable confirmation area. */}
              <div className="entry-form__amount-wrap relative shrink-0">
                <div data-tour="total-amount" className={`entry-form__amounts${!isSaleSlip && visualState !== 'void' && !amountOverflow ? ' entry-form__amounts--handover' : ''} rounded-b-xl md:rounded-bl-none md:rounded-br-xl h-full flex flex-wrap items-center px-4 md:px-6 py-[var(--slip-totals-py)] gap-3 md:gap-7 w-full md:w-[var(--slip-amount-w)]`}>
                  {amountOverflow && visualState !== 'void' ? (
                    <div className="flex-1 text-center">
                      <div className="text-base font-bold text-red-300">{t('slip.footer.amountOverflow')}</div>
                      <div className="text-xs text-red-200/80 mt-0.5">{t('slip.footer.amountOverflowHint')}</div>
                    </div>
                  ) : (
                    <>
                      <div className="entry-form__subtotal text-right flex-1">
                        {/* 仕入は単価が税込なので「税抜金額」は逆算した内訳、販売は税抜が先にある。
                            呼び名だけ変える — 数式は (合計 − 税) で両方式とも同じ */}
                        <div className={`text-[10px] ${totalBarLabelCls} font-semibold tracking-wider mb-0.5 h-[15px] leading-[15px]`}>
                          {isSaleSlip ? t('slip.footer.saleSubtotal') : t('slip.footer.purchaseSubtotal')}
                        </div>
                        <div className="text-xl font-bold text-white tabular-nums whitespace-nowrap">
                          &yen;{(tab.totalAmount - tab.taxAmount).toLocaleString()}
                        </div>
                      </div>
                      <div className={`w-px h-8 ${totalBarDividerCls} shrink-0`} />
                      <div className="entry-form__tax text-right flex-1">
                        {/* 税率切替はこのラベルに寄生させる — 行を増やすと一屏契約（950px 以上で
                            従来と一分の狂いも無いこと）が壊れる。高さは 15px に固定する。
                            値が 2 つしか無いので select ではなくトグル: 1クリックで切り替わる */}
                        <div className={`text-[10px] ${totalBarLabelCls} font-semibold tracking-wider mb-0.5 h-[15px] leading-[15px]`}>
                          {isSaleSlip ? (
                            <button
                              type="button"
                              disabled={isLocked}
                              onClick={() => updateField(tabId, 'taxRate', slipTaxRate === 10 ? 8 : 10)}
                              title={t('slip.footer.taxRateToggleTooltip', { rate: slipTaxRate === 10 ? 8 : 10 })}
                              className={`inline-flex items-center gap-0.5 leading-[15px] tracking-wider
                                hover:text-white transition-colors
                                disabled:cursor-not-allowed ${totalBarTaxToggleHoverCls}`}
                            >
                              {t('slip.footer.taxWithRate', { rate: slipTaxRate })}
                              {!isLocked && <span className="opacity-50 not-italic">⇄</span>}
                            </button>
                          ) : (
                            t('slip.footer.taxIncluded10')
                          )}
                        </div>
                        <div className="text-xl font-bold text-white tabular-nums whitespace-nowrap">
                          &yen;{tab.taxAmount.toLocaleString()}
                        </div>
                      </div>
                      <div className={`w-px h-8 ${totalBarDividerCls} shrink-0`} />
                      {!isSaleSlip && visualState !== 'void' ? (
                        <div className="entry-form__total entry-form__total--handover">
                          {/* 🔴 買取は「お渡しする現金」が唯一の大きな数（裁定 182〔仮番〕・大王 11-02「C＋F」・152 の大きさを PC だけ覆す）。
                              伝票合計は破線の小格「お客様へ告げる額」。2 格は常に在り中身だけ替わる（111） */}
                          <CashHandOverZone
                            totalAmount={tab.totalAmount ?? 0}
                            bundleTotal={stampTotal}
                            breakdown={tabPayBreakdown}
                            box={tabHandOverBox}
                            prep={tabCashPrep}
                            paymentMethod={tab.paymentMethod}
                            beforeDeduction={(tab.deductionAmount ?? 0) > 0 ? tab.totalBeforeDeduction ?? null : null}
                          />
                        </div>
                      ) : (
                      <div className="entry-form__total text-right flex-1">
                        {/* 🔴 主役は常に伝票合計＝客に告げる額・税の額（裁定 152〔仮番〕・大王 10-29「164,800 只是系统帮我计算的…
                            会让操作员误报数字给客户」）。印紙税・ゴミを引いた現金交付額は下の小字一行（従）。
                            合計と実付を同じ大きさで 2 つ並べない（09-27「太丑了」）・見出しに小札を重ねない */}
                        <div className={`text-[10px] ${totalBarLabelCls} font-semibold tracking-wider mb-0.5 h-[15px] leading-[15px] whitespace-nowrap`}>
                          {t('slip.totalBreakdown.label')}
                        </div>
                        {/* 5万円以上の黄色は印紙代の合図。かつてロック状態を見ておらず、
                            作廃伝票の金額が有効伝票と1ピクセルも変わらない太い黄色で出ていた
                            （売掛金窓の査読指摘）。作廃は取消線に替える — 新しい色相は足さない */}
                        <div
                          data-testid="slip-total-big"
                          className={`font-amount text-[length:var(--slip-total-font)] leading-none text-white drop-shadow-sm tabular-nums whitespace-nowrap ${
                            slipTotalEmphasisClass(tab.totalAmount, visualState)
                          }`}
                        >
                          &yen;{(tab.totalAmount ?? 0).toLocaleString()}
                        </div>
                        {/* 主役の下の小さな従: 引くなら「印紙税 −¥200・ゴミ −¥X → 現金交付 ¥Y」（裁定 152〔仮番〕）、
                            現金の 5 万以上は「合計 − 印紙代」。月結・振込は何も出さない（大王 10-31「只有现金才提」） */}
                        {tabPayBreakdown ? (
                          <PayBreakdownLine breakdown={tabPayBreakdown} />
                        ) : (
                          <RevenueStampNotice
                            variant="totalLine"
                            totalAmount={stampTotal}
                            slipType={tab.slipType}
                            slipStatus={tab.slipStatus}
                            paymentMethod={tab.paymentMethod}
                          />
                        )}
                        {tabOffSlip?.collectInCash && (
                          <div className="text-[10px] leading-[12px] font-bold text-amber-200 whitespace-nowrap" data-testid="slip-off-slip-collect">
                            {t('offSlip.footer.collect', { amount: `¥${tabOffSlip.total.toLocaleString()}` })}
                          </div>
                        )}
                        {/* 引く前の額（扣税）。操作員は客へ 2 つの数を続けて言うので、
                            心算させない。🔴 <b>紙には印らない</b>（画面だけの補助） */}
                        {(tab.deductionAmount ?? 0) > 0 && tab.totalBeforeDeduction != null && (
                          <div className="text-[10px] leading-[12px] font-medium text-content-tertiary tabular-nums whitespace-nowrap line-through">
                            &yen;{tab.totalBeforeDeduction.toLocaleString()}
                          </div>
                        )}
                      </div>
                      )}
                    </>
                  )}
                </div>
              </div>
              {transactionActions}
            </div>
  );

  /* 新しい配置の右栏（1813px 以上）の結算区（大王 2026-11-19 問答卡 Q1「方案一，照这版做」・D 稿 9iSXHsUDSgJD2oqnoauFCe）。
     何を出すかは utils/railCheckout だけが決める。釦の働きは底部条と同じ部品・同じ処理（ここで新しく書かない）。底部条（旧い配置）は今のまま */
  const railView = wideRail ? resolveRailCheckout({
    visualState, isSale: isSaleSlip, paymentMethod: tab.paymentMethod,
    totalAmount: tab.totalAmount ?? 0, taxAmount: tab.taxAmount ?? 0, taxRate: slipTaxRate,
    bundleTotal: stampTotal ?? null, breakdown: tabPayBreakdown, box: tabHandOverBox, prep: tabCashPrep,
    beforeDeduction: (tab.deductionAmount ?? 0) > 0 ? tab.totalBeforeDeduction ?? null : null,
    amountOverflow, locked: lockedToolbarActions, exit: slipExit,
    executeLabel: actionPresentation.primaryLabelKeys.map(key => t(key)).join(' · '),
    offerForcePrint,
    overrideHint: railOverrideHint({
      locked: isLocked, printLoading, printCueKind, printCueAuto, printCueBeforeConfirm, soundLocked: printCueState.soundLocked,
      forcedNotice, forcePrintNeedsInput: offerForcePrint && forcePrintNeedsFill,
      fieldReturnedKey: fieldReturned ? fieldReturnedReasonKey : null,
    }, t),
    saveDisabledReason: savesAsDraft ? saveDisabledReason : null,
    executeSummary: `${t('slip.exec.options')}：${actionPresentation.actionLabelKeys.map(key => t(key)).join(' · ')}`,
  }, t) : null;
  /* 鎖定した伝票は大秤の格を「この伝票の計量」に替える（Q2「甲」・実時の読み値は出さない）。大秤から入った印は保存の来源（V202）から戻る。
     まだ編集できる伝票でも取数が終わったら同じ表を灰の地で出す（11-19「取数结束后退场」・scalePhase）。
     元の配置は同じ数を品目明細の下の秤台条へ灰の条で出す（裁定 296・ScaleRestBand・同日 草稿 Bb5jWyMxwVu3TzvniZCHvC） */
  const slipWeighingRows = scalePhase !== 'live'
    ? tab.items.map((item, index) => ({
      ...item, unit: entryUnits[index],
      scale: item.scaleMarks ? { gross: railCellOrigin(item, 'gross'), tare: railCellOrigin(item, 'tare') } : undefined,
    }))
    : null;
  const slipWeighing = slipWeighingRows ? railWeighing(slipWeighingRows) : null;
  // ② 小秤の単で退いた時の札「この伝票」と一行「手入力 N 回・大秤は読んでいません」（言い切れる時だけ・判断は railCheckout.scaleRestSmall）
  const scaleSmall = slipWeighingRows ? scaleRestSmall(scalePhaseInput, slipWeighingRows, tab.savedSlipId != null) : null;
  const railSlipWeighing = wideRail ? slipWeighing : null;
  const classicScaleRest = !wideRail && slipWeighing ? scaleRestBandView(slipWeighing, scalePhase === 'rest' ? 'rest' : 'locked', scaleSmall) : null;
  const railCheckout = railView && (
    <RailCheckout
      view={railView}
      executeSlot={<>
        {fieldStuck && (
          <FieldReturnForcePrint variant="bar" f8={isActive} disabled={executing || printLoading}
            needsInput={forcePrintNeedsFill} onConfirm={() => void runFieldForcePrint()} />
        )}
        {executeBlock}
      </>}
      onMain={() => {
        if (railView.main.action === 'ledger' && tab.savedSlipId) setLedgerConfirmSlip({ id: tab.savedSlipId, no: tab.savedSlipNo ?? null });
        else if (railView.main.action === 'payLater' && tab.savedSlipNo != null) setPayLaterDialogNo(tab.savedSlipNo ?? null);
        else if (railView.main.action === 'saleRecord' && tab.savedSlipId) void handleConfirmSaleRecord();
        else if (slipExit.kind === 'switch') setActiveTab(slipExit.tabId);
        else resetTabToNew(tabId, tab?.operatorName);
      }}
      editTools={editingTools}
      lockedTools={visibleLockedQuickActions.map(quick => ({
        key: quick.actionKey, label: quick.label, count: tab.actionsDone?.[quick.actionKey] || 0,
        onClick: () => { void runLockedQuickAction(quick); },
      }))}
      honnin={<HonninKakuninButton slipId={tab.savedSlipId} slipNo={tab.savedSlipNo} visualState={visualState} group={groupSlipsOfTab(tab)} />}
      onEditReturn={() => setCancelPrintConfirmOpen(true)}
      forceSlot={offerForcePrint && !fieldStuck
        ? <ForcePrintButton variant="rail" disabled={executing || printLoading || fieldReturned || fieldDeleted} needsInput={forcePrintNeedsFill} onConfirm={() => void runForcePrint()} />
        : null}
      onRateToggle={() => updateField(tabId, 'taxRate', slipTaxRate === 10 ? 8 : 10)}
      printCue={printLoading ? 'preparing' : printCueKind !== 'none' ? printCueKind : undefined}
    >
      {/* 仮一時記録から続けている開単の「仮条の単価（参考）」（底部条と同じ部品） */}
      <TempSlipReference tab={tab} />
    </RailCheckout>
  );

  return (
    <div
      ref={formRootRef}
      data-order-id={tabId}
      data-entry-slip-type={entrySlipType}
      data-entry-skin={entrySkinAttr(entrySkin)}
      className={isActive ? `entry-form entry-form--compact h-full flex flex-col relative${identityCardShown ? ' entry-form--identity-pending' : ''}${wideRail ? ' entry-form--rail' : ''}` : 'hidden'}
    >
      <MobileEntryKeyboard rootRef={formRootRef} enabled={isActive && isMobile && !isLocked} />
      {isActive && splitPrintCardOpen && <SlipSplitPrintCard tabId={tabId} onClose={() => setSplitPrintCardOpen(false)} />}
      {isActive && tab.draftMoved && (
        <DraftMovedOverlay mark={tab.draftMoved} onClose={() => useSlipTabStore.getState().closeTab(tabId)} />
      )}
      <div className="entry-form__surface flex flex-col h-full overflow-auto bg-gray-100 dark:bg-gray-900" style={slipBgColor ? { backgroundColor: slipBgColor } : undefined}>
        {/*
          `min-h-0` は「一屏契約」の要 — この列が縮めるからこそ品目表が余った高さを
          ぴったり埋める。だが**高さが足りない画面では同じ性質が凶器になる**:
          縮み代が尽きても縮み続け、品目表の入れ物が **clientHeight 0** に潰れて
          7 行すべてが裁ち落とされる。上の :1939 の `overflow-auto` が逃げ道の
          はずだが、この列が自分で縮んでしまうので**外側は溢れを一度も検知しない**
          （2026-08-17 実測: 812×375 で表容器 0/259・入力欄の画素を叩いても別要素）。
          大王の報告「横屏时品目明细一行输入都看不到」の正体がこれ。

          → **高さ 650px 以上のときだけ** `min-h-0` を効かせる。650px は
          `index.css` の密度追従が「7 行が一画面に収まる」と定義した下限と同じ値で、
          そこを下回る画面では一屏を諦めて上下スクロールへ倒す（大王の裁定
          「保留宽表格，允许上下滑」）。PC は 650px 以上なので従来どおり 1px も動かない。
        */}
        <div className="entry-form__body flex-1 [@media(min-width:768px)_and_(min-height:650px)]:min-h-0 p-2 md:p-[var(--slip-card-pad)] min-w-0 flex flex-col gap-[var(--slip-gap)]">
        {/* 🔴 第 10 版（大王 2026-10-05 採用）: PC では「取引区分＋支払方法＋現在の向き」を客のカードの<b>上</b>に
            1 本の交易条として出す（1.4 の整単税別钮は右端の空槽 data-slot="whole-tax" へ入る）。
            手機は従来どおり（右上の絶対配置と 174px の予算を動かさない）。置き場の判断は utils/entryTradeStrip */}
        {/* PC の交易条（大王 2026-10-24 屏 A）: 取引区分・支払方法 → 整単の税別（販売だけ。買取でも同じ幅を空けて置き、
            右の道具が買取／販売で動かない）→ 右端に道具の胶囊（TabBar が 1 つだけ描いて選択中の伝票の置き場へ差し込む）。
            「現在：…伝票」は交易条の色と札で足りるので PC では出さない。道具の段（全文／一部図だけ／全部図）は
            entry-trade の幅で CSS が決める */}
        {tradeStripTop ? (
          <div className="entry-form__trade-host">
            <div className={`entry-form__trade-strip ${isLocked ? 'pointer-events-none' : ''}`} data-testid="entry-trade-strip" data-slip-type={entrySlipType}>
              {financialChoice}
              <div className="entry-form__trade-slot" data-slot="whole-tax">{isSaleSlip && <SaleWholeTaxToggle state={saleTaxState}
                legacyInternal={!modernSale} disabled={isLocked} onChange={switchWholeSaleTax} />}</div>
              {/* 新しい配置だけ: 伝票番号の席を ☰ の左へ（席は固定幅なので札の出入りで ☰ が動かない・裁定 111）。
                  交易条はロック中 pointer-events-none なので、写真・「+N」の札を押せるよう席だけ戻す */}
              {/* 清空（大王 2026-11-24 問答卡 甲）: 車号の真上の扁い釦は誤って押されやすかったので、交易条の右端（伝票番号・☰ の左）へ。
                  普通の大きさの釦・灰色の枠で、指を乗せたときだけ赤。確認なし・8 秒の元に戻すは今までどおり（Q-28）。
                  交易条はロック中 pointer-events-none だが、ロック中は釦自体を出さない。席は常に取る（ロックで ☰ が動かない・111） */}
              <div className="entry-form__trade-clear" data-slot="clear">{clearSlipButton}</div>
              {wideRail && <div className="entry-form__trade-slipno pointer-events-auto" data-slot="slipno">{slipNoSeat}</div>}
              {/* OCR・外場の格は ☰ の一覧の中（大王 2026-11-07 問答卡・220 の「☰ の左」を覆す）。☰ の左に席を取らない */}
              <div className="entry-form__order-tools" data-slot="order-tools" />
            </div>
          </div>
        ) : typeContext}
        {/* ② 証件の方へ替えた知らせ（大王 2026-09-27）。どの客の分かは verifiedSwitchNoticeFor が見る */}
        {/* 最高指示 111: 受付から後で届く知らせなので、流れに差し込まず浮かせる（明細が押し下がらない） */}
        {verifiedSwitchNoticeFor(verifiedSwitch, tab.customerId) && (
          <FloatingNotice>
          <div className="flex items-center gap-2.5 px-4 py-2 accent-blue-bg border border-blue-500/40 rounded-xl" data-testid="verified-switch-notice">
            <span className="text-sm font-medium accent-blue min-w-0 break-words">
              {t('slip.customerIdentity.switchedToVerified', { from: verifiedSwitch!.from, to: verifiedSwitch!.to })}
            </span>
            <button type="button" onClick={() => setVerifiedSwitch(null)} aria-label={t('counterChanges.ok')}
              className="ml-auto shrink-0 rounded-md px-2 py-1 text-xs text-content-secondary hover:bg-surface-hover max-md:min-h-touch">
              {t('counterChanges.ok')}
            </button>
          </div>
          </FloatingNotice>
        )}
        {/* エラーバナー */}
        {tab.hasError && (
          <div className="flex items-center gap-2.5 px-4 py-3 accent-red-bg border border-red-500/30 rounded-xl shadow-sm">
            <svg className="w-5 h-5 text-red-500 shrink-0" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
            </svg>
            {/* 後端の長文（品目名入りの検証エラー等）でもレイアウトを壊さない */}
            <span className="text-sm font-medium text-red-600 dark:text-red-400 break-words min-w-0">{tab.errorMessage}</span>
            {/* 🔴 理由の直後に「署名なしで強制印刷」（大王 2026-10-14「绝对强制，别再挡营业」） */}
            {offerForcePrint && <ForcePrintButton variant="banner" disabled={printLoading || fieldReturned || fieldDeleted} needsInput={forcePrintNeedsFill} onConfirm={() => void runForcePrint()} />}
            {/* 🔴 「資料を選び直せない」で止めたときの出口（拦住必須給出口・Q-20261007-13）。受付が終了・期限切れ・別伝票へ結び付き済みで
                後端が選び直しを許さないとき、赤い 1 行だけでは何もできない。①読み直す ②この受付の資料を使わずに続ける（署名は伝票に載らない・2 度押し） */}
            {profileChoiceExit && tab.errorMessage === t('transactionProfileChoice.readOnly') && (
              <span className="ml-auto flex shrink-0 flex-wrap items-center gap-2" data-testid="profile-choice-exit">
                <button type="button" data-testid="profile-choice-recheck" onClick={() => void recheckProfileChoice()}
                  className="rounded-lg border border-line bg-surface-card px-3 py-1.5 text-sm text-content hover:bg-surface-hover max-md:min-h-touch">
                  {t('transactionProfileChoice.exit.recheck')}
                </button>
                {/* 大王 2026-10-12 A: 署名済みの受付は署名を外さない出口だけ（登録の氏名と住所で保存・署名は印字） */}
                {profileChoiceExitSigned ? (
                  <button type="button" data-testid="profile-choice-registered" onClick={() => void saveWithRegisteredProfile()}
                    className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-700 max-md:min-h-touch">
                    {t('transactionProfileChoice.exit.registered')}
                  </button>
                ) : (
                <button type="button" data-testid="profile-choice-detach" onClick={() => detachProfileChoiceReception()}
                  className={`rounded-lg px-3 py-1.5 text-sm font-semibold max-md:min-h-touch ${profileChoiceDetachArmed
                    ? 'bg-red-600 text-white hover:bg-red-700' : 'bg-blue-600 text-white hover:bg-blue-700'}`}>
                  {t(profileChoiceDetachArmed ? 'transactionProfileChoice.exit.detachConfirm' : 'transactionProfileChoice.exit.detach')}
                </button>
                )}
              </span>
            )}
            {/* 証件と別人で止めたときの出口（護欄には出口を・2026-09-26）。判断は shouldOfferVerifiedOtherExit */}
            {verifiedOtherExit && shouldOfferVerifiedOtherExit(tab, verifiedOtherExit) && (
              <span className="ml-auto flex shrink-0 flex-wrap items-center gap-2" data-testid="verified-other-exit">
                <button
                  type="button"
                  disabled={!verifiedOtherExit.customer}
                  onClick={() => {
                    const target = verifiedOtherExit.customer;
                    if (!target) return;
                    setVerifiedOtherExit(null);
                    // 選択は store の一括更新を通るので赤帯（hasError）が自分では下りない —— 直ったので下ろす
                    void selectCustomer(target).then(() => clearError(tabId));
                  }}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 max-md:min-h-touch"
                >
                  {t('slip.customerIdentity.switchToVerified', { name: verifiedOtherExit.name })}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    nameFocus.open();
                    customerNameRef.current?.focus();
                    if (tab.customerName) searchCustomerByName(tab.customerName, { force: true });
                  }}
                  className="rounded-lg border border-line bg-surface-card px-3 py-1.5 text-sm text-content hover:bg-surface-hover max-md:min-h-touch"
                >
                  {t('slip.customerIdentity.repickCustomer')}
                </button>
              </span>
            )}
          </div>
        )}

        {/* 印紙代警告は下部フッターに移動 */}

        {/* ===== ヘッダーフィールド: 4列グリッド ===== */}
        {/* 右栏の置き場（1813px 以上）。窄い画面では split・main とも display: contents ＝今までと同じ並び */}
        <div className="entry-form__split">
        <div className="entry-form__main">
        <div data-trace-region="customer" className={`entry-form__customer bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 px-5 py-[var(--slip-card-pad)] shadow-sm slip-section-info slip-section-bar-indigo shrink-0 relative ${isLocked ? 'pointer-events-none slip-paper entry-form__customer--locked' : ''} ${fieldTopLineShown(tab) ? 'entry-form__customer--field' : ''}`}>
          {/* 外場から来たタブ: カードの最上段に端から端まで通す細い線＋同じ車番の黄帯（D 草稿 A・大王 10-22）。
              車両の組の中に置くと左の列だけ伸びて顧客名・OCR が車号とずれた —— 車号の行は普通の単と同じ高さのまま */}
          {fieldTopLineShown(tab) && (
            <div data-field-top>
              <FieldWorkBand tab={tab} onForcePrint={() => void runFieldForcePrint()} onRetryMark={() => void retryFieldForcedMark()}
                forceDisabled={executing || printLoading} forceNeedsInput={forcePrintNeedsFill} />
              <FieldSamePlateBand tab={tab} />
            </div>
          )}
          {tradeStripTop ? null : financialChoice}
          <div className="entry-form__identity flex flex-col gap-2 md:flex-row md:gap-6">
            {/* 🔴 第 10 版 L2a（2026-10-06）: 車号＋車牌詳細を「01 車両情報」の組にまとめる。中身は 1 つも変えない
                （同じ車を指す対なので組の中で行を割らない）。見出しは PC の高い画面でだけ描く（CSS）。 */}
            {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- 見出し・空白を押したら車号へ送るだけ。キーボードは車号へ直接 Tab で入れる */}
            <div className="entry-form__vehicle-group" role="group" aria-labelledby={vehicleGroupTitleId}
              // 見出し・空白を押したら車号の入力欄へ（診断 11-14 UX-021・大王 11-16 卡・判断は utils/vehicleGroupClickFocus.ts）
              onClick={event => {
                const input = vehicleGroupClickFocusTarget(event.target, plateNoInputRef.current, event);
                // 空白を押したら候補は閉じる（大王 2026-11-22「点空白处候选一直显示」）。焦点は車号へ置くが候補は開かない
                if (input) { focusQuietly(input); focusCellInput(input); plateFocus.close(); }
              }}>
              <h3 id={vehicleGroupTitleId} className="entry-form__group-title"><span aria-hidden="true">01</span>{t('slip.workspace.vehicle')}</h3>
              {/* 記入済み（閲覧モード）の見た目: 車号を日本の車牌の形で出す（入力欄は CSS で隠すだけ・DOM には残す） */}
              {isLocked && (
                <>
                  <LockedSectionTitle kind="vehicle" />
                  <LockedPlate plateNo={tab.plateNo} plateRegion={tab.pendingPlateRegion} plateClass={tab.pendingPlateClass} plateKana={tab.pendingPlateKana} />
                </>
              )}
            {/* 車号。PC の幅は入力欄が決める（entry-compact.css の「4 桁が必ず入る幅」）。150px 固定で 4 桁目が切れた（2026-11-24 本番） */}
            <div className="entry-form__plate relative w-full md:w-auto md:shrink-0">
              <div className="entry-form__plate-head flex items-center gap-1.5 mb-1.5">
              {/* PC は「車号」を見せる（清空は交易条の右端へ移した・大王 2026-11-24 問答卡 甲）。手機は従来どおり見出しを隠し清空を置く */}
              <label htmlFor={plateInputId} className={tradeStripTop ? 'flex items-center gap-1.5' : 'sr-only'}>
                <span className="slip-icon-badge slip-icon-badge-blue">
                  <svg className="w-3 h-3" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M8 4a4 4 0 100 8 4 4 0 000-8zM2 8a6 6 0 1110.89 3.476l4.817 4.817a1 1 0 01-1.414 1.414l-4.816-4.816A6 6 0 012 8z" clipRule="evenodd"/></svg>
                </span>
                <span className="slip-field-label">{t('slip.customer.plateNo')}</span>
              </label>
                {!tradeStripTop && clearSlipButton}
              </div>
              <div ref={plateFieldRef} className="relative group/field" data-vehicle-blank>
                {!tab.plateNo && (
                  <svg className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-content-tertiary pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/></svg>
                )}
                <input id={plateInputId}
                  data-trace-field="plateNo"
                  data-tour="plate-no"
                  ref={plateNoInputRef}
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={tab.plateNo}
                  onChange={(e) => { plateFocus.open(); handlePlateNoChange(e.target.value); }}
                  /* 焦点が来ただけでは検索しない。再読込のたびに（useOrderTabContext が復元後の
                     最初の欄へ焦点を置き）車号の候補が勝手に開いていた（大王 2026-09-16「刷新时焦点
                     不要落在车号上、落了也不要触发」）。検索は click / 検索釦 / Enter だけが起こす */
                  /* 画面が自分で置いた焦点（タブを戻した・空白を押した）では開かない（大王 2026-11-22・utils/quietFocus.ts） */
                  onFocus={(e) => { if (!isQuietFocus(e.currentTarget)) plateFocus.open(); }}
                  onClick={() => { plateFocus.open(); if (tab.plateNo) searchCustomer(tab.plateNo); }}
                  onBlur={() => plateFocus.closeAfterDelay(() => keepFieldOpen(plateFieldRef.current, plateDropdownEditingRef))}
                  onKeyDown={(e) => {
                    const inp = e.currentTarget;
                    // 待ちの知らせ（V179）: 1 件なら Enter で続ける・2 件以上は選ばせる（Enter は効かない）・Esc は別の伝票
                    if (pendingCandidates.length > 0 && (e.key === 'Enter' || e.key === 'Escape')) {
                      e.preventDefault();
                      if (e.key === 'Escape') { separatePending(); return; }
                      if (!pendingNoticeShown) { setPendingNoticeNowPlate(tab.plateNo); return; }
                      if (pendingCandidates.length === 1) void continuePending(pendingCandidates[0]);
                      return;
                    }
                    // 来車の預填（裁定 256〔仮番〕）: 欄が空で預填が出ていれば Enter＝入れる。入れた後の Enter はいつもどおり
                    if (e.key === 'Enter' && yardArrival && !tab.plateNo && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      adoptYard();
                      return;
                    }
                    const dropdownVisible = plateDropdownVisible;
                    if (e.key === 'ArrowRight' && inp.selectionStart === inp.value.length) {
                      e.preventDefault();
                      // When plate confirmed (read-only), skip to customerName directly
                      if (plateConfirmed || !plateClassRef.current) {
                        customerNameRef.current?.focus();
                      } else {
                        plateClassRef.current?.focus();
                      }
                    } else if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      if (dropdownVisible) {
                        plateDropdownRef.current?.navigateDown();
                      } else if (tab.plateNo && activeField === 'plate' && !noMatch) {
                        // 検索が飛行中（debounce 待ち / API 応答待ち）— 候補を選ぶつもりの
                        // ↓ を明細テーブルへ飛ばさない。結果表示後にもう一度 ↓ で選べる。
                      } else {
                        const first = tableRef.current?.querySelector<HTMLInputElement>('input[data-row="0"][data-col="0"]');
                        if (first) { first.focus(); first.select(); }
                      }
                    } else if (e.key === 'ArrowUp' && dropdownVisible) {
                      e.preventDefault();
                      plateDropdownRef.current?.navigateUp();
                    } else if (e.key === 'Enter' && dropdownVisible) {
                      e.preventDefault();
                      plateDropdownRef.current?.selectHighlighted();
                    } else if (e.key === 'Enter' && tab.plateNo) {
                      // 候補が出ていないときの Enter は「今すぐ引き直す」。
                      // 同じ番号でも必ず投げる（省くと、何も起きない釦になる）
                      e.preventDefault();
                      plateFocus.open();
                      searchCustomer(tab.plateNo, { force: true });
                    } else if (e.key === 'n' && (e.ctrlKey || e.metaKey) && dropdownVisible) {
                      e.preventDefault();
                      // 全局 Ctrl+N(新規タブ) は window リスナー — 止めないと新規顧客
                      // 登録と同時に新しいタブが開き、パネルが裏に隠れてしまう
                      e.stopPropagation();
                      plateDropdownRef.current?.triggerNewCustomer();
                    } else if (e.key === 'Escape' && dropdownVisible) {
                      e.preventDefault();
                      plateDropdownRef.current?.resetHighlight();
                    }
                  }}
                  className={`entry-customer-plate w-full h-[var(--slip-cust-input-h)] text-3xl font-bold rounded-lg text-center ${
                    tab.plateNo ? 'px-10' : 'pl-8 pr-2'
                  } ${justFilled ? 'field-fill' : ''}${yardArrival ? ' entry-customer-plate--yard' : ''}`}
                  maxLength={4}
                  placeholder={yardArrival ? plateWriteOf(yardArrival).plateNo : t('slip.customer.plateNoPlaceholder')}
                  data-yard-prefill={yardArrival ? 'shown' : undefined}
                  /* 親の pointer-events-none はマウスしか止めない。明細セルは
                     cellDisabled で塞いだが、車号と顧客名だけ取りこぼしていた */
                  disabled={isLocked}
                />
                {yardTag === 'camera' ? (
                  // カメラで直接書いた値のまま。押すと書いた後の札をもう一度開く（大王 Q4）
                  <button type="button" data-testid="yard-prefill-tag" data-tag={yardTag}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => useYardPrefillStore.getState().patchScale(tabId, { chip: true })}
                    className="absolute -top-2 right-1.5 h-4 max-w-[90px] truncate rounded bg-[#1d1d1f] px-1 text-[10px] font-semibold leading-4 text-white dark:bg-white dark:text-[#1d1d1f]">
                    {t('ui.yard.scale.camera')}
                  </button>
                ) : yardTag && (
                  // 欄の枠の上に重ねる札（何も押し下げない・裁定 111）。1 枠で状態だけ替わる（D 稿 KiDWLsH5）
                  <span data-testid="yard-prefill-tag" data-tag={yardTag} aria-hidden="true"
                    className={`pointer-events-none absolute -top-2 right-1.5 h-4 max-w-[90px] truncate rounded bg-surface-card px-1 text-[10px] font-semibold leading-4 ${
                      yardTag === 'reading' ? 'animate-pulse text-content-tertiary'
                        : yardTag === 'match' ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-[#0071e3] dark:text-[#8eb6ff]'}`}>
                    {t(yardTag === 'reading' ? 'ui.yard.scale.reading' : yardTag === 'match' ? 'ui.yard.cameraMatch' : 'ui.yard.pending')}
                  </span>
                )}
                {tab.plateNo && !isLocked && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => { plateFocus.open(); searchCustomer(tab.plateNo, { force: true }); plateNoInputRef.current?.focus(); }}
                    className="entry-customer-search absolute left-1 top-1/2 -translate-y-1/2 flex items-center justify-center text-content-tertiary"
                    title={t('ui.customerSearch.searchNow')}
                    aria-label={t('ui.customerSearch.searchNow')}
                    data-entry-action="search-plate"
                  >
                    <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/></svg>
                  </button>
                )}
                {tab.plateNo && !isLocked && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    /* ✕ は車号の欄だけを消す（大王 2026-10-23・10-26・裁定 133 仮番「点击哪处的删除x就只消除哪个输入框的内容」）。
                       車牌詳細・顧客名・掛けた客には触らない。別の番号を打っても客は掛かったまま（handlePlateNoChange） */
                    onClick={() => { updateFields(tabId, { plateNo: '', ...plateClearKeepingCustomer(tab) }); clearCustomerResults(); plateNoInputRef.current?.focus(); }}
                    data-testid="slip-plate-no-clear"
                    className="entry-customer-clear absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center text-content-tertiary hover:text-content"
                    title={t('ui.common.clear')}
                  >
                    <svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
                      <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                    </svg>
                  </button>
                )}
              </div>
              {/* Q-29: 档案に車号が無い客を名前で選んだとき、最近の伝票の車号が複数あれば並べて選ばせる（確認は出さない） */}
              {!tab.plateNo && !isLocked && (tab.plateNoChoices?.length ?? 0) > 1 && (
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs" data-testid="plate-no-choices">
                  <span className="text-content-tertiary">{t('slip.plate.recentChoices')}</span>
                  {tab.plateNoChoices!.map(p => (
                    <button key={p} type="button" data-testid={`plate-no-choice-${p}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => updateFields(tabId, { plateNo: p, plateNoChoices: undefined })}
                      className="min-h-8 rounded-md border border-line bg-surface-card px-2 font-bold text-content hover:bg-surface-hover">
                      {p}
                    </button>
                  ))}
                </div>
              )}
              {yardFloat === 'card' && (
                <YardPrefillCard anchorRef={plateNoInputRef} arrival={yardArrival} hint={yard.hint}
                  cards={yard.cards} more={yard.more}
                  onPick={(key) => useYardPrefillStore.getState().choose(tabId, key)}
                  onAdopt={() => adoptYard()} onSkip={skipYard} />
              )}
              {yardFloat === 'chip' && yardScale?.cam && (
                <YardScaleChip anchorRef={plateNoInputRef} cam={yardScale.cam} onUndo={undoYardScale}
                  onClose={() => useYardPrefillStore.getState().patchScale(tabId, { chip: false })} />
              )}
              {yardFloat === 'hint' && yardScale?.hint && (
                <YardScaleHint data-no-jump="float" anchorRef={plateNoInputRef} hint={yardScale.hint} plateNo={tab.plateNo} weighed={yardScale.weighed}
                  onClose={() => useYardPrefillStore.getState().patchScale(tabId, { hint: null })} />
              )}
              {pendingNoticeShown && (
                <PendingPlateNotice matches={pendingCandidates} customerName={tab.customerName} busy={pendingNoticeBusy}
                  onContinue={(row) => { void continuePending(row); }} onSeparate={separatePending} />
              )}
              <CustomerSearchDropdown
                ref={plateDropdownRef}
                anchorRef={plateNoInputRef}
                // 🔴 打った車号を候補へ渡す（大王 2026-10-26「点击后不能把车牌详细带上去」）。渡さないと档案と違う車号の客
                //    （この車号で伝票を切ったことがある 2 台目）を選んだとき、この車号の伝票の地名・分類番号・かなで埋める道
                //    （10-13・chooseCustomer）に入らず、档案の車として扱われて車牌詳細が空のままになる。顧客名欄と同じ
                typedPlateNo={tab.plateNo}
                camera={yardCamera}
                plateFilter={{ plateNo: tab.plateNo, plateRegion: tab.pendingPlateRegion,
                  plateClass: tab.pendingPlateClass, plateKana: tab.pendingPlateKana }}
                // 候補の「車牌で絞る」＝この伝票の車牌詳細。「車牌詳細」の弹窗と同じ書き方（操作員が入れた印・档案由来の印を外す）（大王 2026-10-13）
                onPlateFilterChange={(patch) => {
                  const live = useSlipTabStore.getState().getTab(tabId);
                  const edited = ([['region', patch.plateRegion], ['class', patch.plateClass], ['kana', patch.plateKana]] as const)
                    .filter(([, v]) => v !== undefined).map(([f]) => f);
                  setPlateConfirmed(false);
                  updateFields(tabId, {
                    ...(patch.plateRegion !== undefined ? { pendingPlateRegion: patch.plateRegion } : {}),
                    ...(patch.plateClass !== undefined ? { pendingPlateClass: patch.plateClass } : {}),
                    ...(patch.plateKana !== undefined ? { pendingPlateKana: patch.plateKana } : {}),
                    visitPlateDetailEdits: markVisitPlateEdit(live?.visitPlateDetailEdits, [...edited], live?.customerId),
                    vehicleFromMaster: {
                      ...live?.vehicleFromMaster,
                      ...(patch.plateRegion !== undefined ? { region: undefined } : {}),
                      ...(patch.plateClass !== undefined ? { class: undefined } : {}),
                      ...(patch.plateKana !== undefined ? { kana: undefined } : {}),
                    },
                  });
                }}
                enabled={isActive && !isLocked}
                onClose={() => plateFocus.close()}
                results={customerResults}
                totalCount={customerTotalCount}
                hasMore={customerHasMore}
                onLoadMore={customerLoadMore}
                searchKey={customerSearchKey}
                onSelect={(customer, intent) => { void selectCustomer(customer, { ...intent, pickedFromCandidates: true }, documentRechooseRef.current); }}
                onSelectAndContinue={counterEntry.ready && !counterNoTerminal && !counterPreparing && isActive && !isLocked && tab.slipType !== 'SALE'
                  ? (candidate, intent) => { void selectCustomer(candidate, { ...intent, continueToCounter: true, pickedFromCandidates: true }, documentRechooseRef.current); } : undefined}
                visible={plateDropdownVisible && !pendingNoticeShown}
                loading={plateNoFocused && activeField === 'plate' && customerLoading}
                empty={noMatch}
                error={customerSearchError}
                searchLabel={`${t('slip.customer.plateNo')} · ${tab.plateNo}`}
                onRetry={() => searchCustomer(tab.plateNo, { force: true })}
                salesMode={tab.slipType === 'SALE'}
                counterTestMode={counterDispatchDeviceId ? counterDispatchTestMode : null}
                onCustomerUpdated={handleCustomerUpdated}
                onCustomerDeleted={handleCustomerDeleted}
                onEditingChange={(v) => { plateDropdownEditingRef.current = v; }}
                onNewCustomer={handleNewCustomer}
                selectedCustomerId={tab.customerId}
                onExitTop={() => plateNoInputRef.current?.focus()}
              />
            </div>

            {/* ナンバープレート詳細（一体化パネル） */}
            <div className="entry-form__plate-detail shrink-0">
              {/* 🔴 この見出しの行は高さ固定（26px）＝予約枠。手で直した車号の一行は行の中身と入れ替わるだけで、他は 1px も動かない（裁定 111） */}
              <label className="flex items-center gap-1.5 mb-1.5">
                {manualPlate ? (
                  <span data-testid="manual-plate-notice" data-no-jump="replace" role="status"
                    title={t('slip.plate.manualThisSlipOnlyHint')}
                    className="min-w-0 truncate text-xs font-semibold text-[#c2410c] dark:text-orange-300">
                    {t('slip.plate.manualThisSlipOnly', manualPlate)}
                  </span>
                ) : (<>
                  <span className="slip-icon-badge slip-icon-badge-green">
                    <svg className="w-2.5 h-2.5" viewBox="0 0 20 20" fill="currentColor"><path d="M4 4a2 2 0 012-2h8a2 2 0 012 2v12a2 2 0 01-2 2H6a2 2 0 01-2-2V4zm2 0v12h8V4H6z"/><path d="M8 7h4v1H8V7zm0 3h4v1H8v-1z"/></svg>
                  </span>
                  <span className="slip-field-label">{t('slip.plate.detail')}</span>
                  {tab.customerId && !plateConfirmed && (tab.pendingPlateRegion || tab.pendingPlateClass || tab.pendingPlateKana) && (
                    <span className="text-xs text-amber-700 dark:text-amber-300">{t('plateQuick.pending')}</span>
                  )}
                  {(tab.pendingPlateRegion || tab.pendingPlateClass || tab.pendingPlateKana) && !tab.customerId && (
                    <span className="inline-flex items-center gap-0.5 text-[9px] text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/30 px-1.5 py-0.5 rounded font-medium">
                      <svg className="w-2.5 h-2.5" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clipRule="evenodd"/></svg>
                      {t('slip.plate.prefilled')}
                    </span>
                  )}
                  {/* 台帳由来の印は PC では見出しの行へ。釦の中に置くと列が 299〜350px に伸びて顧客名の枠を潰していた（2026-11-04 実測）。
                      手機は見出しの行を出さないので釦の中に残す */}
                  {plateDetailFilled && (tab.vehicleFromMaster?.region || tab.vehicleFromMaster?.class || tab.vehicleFromMaster?.kana) && (
                    <span className="min-w-0 truncate text-xs font-normal text-content-tertiary" data-testid="plate-from-master" title={t('slip.plate.fromMaster')}>{t('slip.plate.fromMaster')}</span>
                  )}
                  {/* 「外場新建」は「台帳」と同じ席（両方は出ない）。見出しの行は 26px の固定枠なので出入りで何も動かない（裁定 111） */}
                  {fieldNewPlate && (
                    <span className="field-new-plate-chip" data-testid="plate-field-new" title={t('slip.plate.fieldNewHint')}>{t('slip.plate.fieldNew')}</span>
                  )}
                              </>)}
              </label>
              {/* Trigger button — always same height, panel floats above */}
              <div className="relative" ref={plateEditRef}>
                <button type="button" ref={plateDetailButtonRef}
                  className={`entry-plate-detail-trigger${plateDetailFilled && !isLocked ? ' entry-plate-detail-trigger--clearable' : ''}`}
                  aria-expanded={plateDetailOpen}
                  disabled={isLocked || plateSaving}
                  onClick={() => {
                    plateFocus.close(); nameFocus.close();
                    if (plateDetailOpen) { plateQuickEntryRef.current?.finish(); return; }
                    setPlateEditorBase({
                      customerId: tab.customerId,
                      region: tab.pendingPlateRegion,
                      plateClass: tab.pendingPlateClass,
                      kana: tab.pendingPlateKana,
                    });
                    setPlateDetailOpen(true);
                  }}
                  title={t('slip.plate.detailTooltip')}
                >
                  {plateDetailFilled ? (
                    <>
                      <span className="min-w-0 truncate text-lg font-bold text-content" data-testid="plate-region" title={tab.pendingPlateRegion || undefined}>{tab.pendingPlateRegion || '—'}</span>
                      <span className="shrink-0 text-lg font-semibold text-content">{tab.pendingPlateClass || '—'}</span>
                      <span className="shrink-0 text-lg font-semibold text-content">{tab.pendingPlateKana || '—'}</span>
                      {(tab.vehicleFromMaster?.region || tab.vehicleFromMaster?.class || tab.vehicleFromMaster?.kana) && (
                        <span className="ml-1 text-xs font-normal text-content-tertiary md:hidden">{t('slip.plate.fromMaster')}</span>
                      )}
                      {fieldNewPlate && (
                        // 隠すのは外側の span（橙標の class が display を持つので、同じ要素の md:hidden は負ける・実測で PC の地名が 0px に潰れた）
                        <span className="ml-1 shrink-0 md:hidden" data-testid="plate-field-new-mobile">
                          <span className="field-new-plate-chip" title={t('slip.plate.fieldNewHint')}>{t('slip.plate.fieldNew')}</span>
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-sm text-content-tertiary">
                      <svg className="w-4 h-4 shrink-0" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M10 3a1 1 0 011 1v5h5a1 1 0 110 2h-5v5a1 1 0 11-2 0v-5H4a1 1 0 110-2h5V4a1 1 0 011-1z" clipRule="evenodd" /></svg>
                      <span className="truncate">{t('slip.plate.detailEmpty')}</span>
                    </span>
                  )}
                </button>
                {/* 右端の ✕（大王 2026-10-04「車号の欄と同じように素早く消したい」）。
                    消すのは今回来店の控え 3 項目だけ（doClearAllPlate）。パネルは開かない。
                    ボタンの中にボタンは置けないので、欄の外に重ねる */}
                {plateDetailFilled && !isLocked && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => { doClearAllPlate(); plateDetailButtonRef.current?.focus({ preventScroll: true }); }}
                    disabled={plateSaving || tab.saving}
                    className="entry-customer-clear absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center text-content-tertiary hover:text-content"
                    title={t('ui.common.clear')}
                    aria-label={t('ui.common.clear')}
                    data-testid="slip-plate-detail-clear"
                  >
                    <svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                      <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                    </svg>
                  </button>
                )}
                {/* Floating panel — absolute positioned, does not push layout */}
                {plateDetailOpen && isActive && !isLocked && (
                  /* 1080×730: 三列が並ぶ最小幅(≈910px)に余白を足した寸法。9/7 の「ほぼ全画面」は
                     大王 9/16「面積が大きすぎて圧迫感がある・外を押して閉じる余地が無い」で縮めた。
                     外側(backdrop)を押すと onDismiss → finish() で保存して閉じる */
                  <AnchoredOverlay getAnchor={() => plateDetailButtonRef.current} width={1080} maxHeight={730}
                    className="customer-search-panel entry-plate-overlay" label={t('slip.plate.detail')} backdrop mobileSheet
                    viewportModal onDismiss={() => { if (!plateSaving) plateQuickEntryRef.current?.finish(); }}>
                  <PlateQuickEntry
                    ref={plateQuickEntryRef}
                    customerId={tab.customerId ?? null}
                    region={tab.pendingPlateRegion}
                    plateClass={tab.pendingPlateClass}
                    kana={tab.pendingPlateKana}
                    initialRegion={tab.customerId ? plateEditorBase?.region : ''}
                    initialPlateClass={tab.customerId ? plateEditorBase?.plateClass : ''}
                    initialKana={tab.customerId ? plateEditorBase?.kana : ''}
                    onRegionChange={(v) => { setPlateConfirmed(false); updateFields(tabId, { pendingPlateRegion: v, visitPlateDetailEdits: markVisitPlateEdit(useSlipTabStore.getState().getTab(tabId)?.visitPlateDetailEdits, ['region'], useSlipTabStore.getState().getTab(tabId)?.customerId), vehicleFromMaster: { ...useSlipTabStore.getState().getTab(tabId)?.vehicleFromMaster, region: undefined } }); }}
                    onClassChange={(v) => { setPlateConfirmed(false); updateFields(tabId, { pendingPlateClass: v, visitPlateDetailEdits: markVisitPlateEdit(useSlipTabStore.getState().getTab(tabId)?.visitPlateDetailEdits, ['class'], useSlipTabStore.getState().getTab(tabId)?.customerId), vehicleFromMaster: { ...useSlipTabStore.getState().getTab(tabId)?.vehicleFromMaster, class: undefined } }); }}
                    onKanaChange={(v) => { setPlateConfirmed(false); updateFields(tabId, { pendingPlateKana: v, visitPlateDetailEdits: markVisitPlateEdit(useSlipTabStore.getState().getTab(tabId)?.visitPlateDetailEdits, ['kana'], useSlipTabStore.getState().getTab(tabId)?.customerId), vehicleFromMaster: { ...useSlipTabStore.getState().getTab(tabId)?.vehicleFromMaster, kana: undefined } }); }}
                    onConfirm={handleConfirmPlate}
                    askOverwrite={false}
                    onClearAll={handleClearAllPlate}
                    onClose={() => {
                      setPlateDetailOpen(false);
                      if (useSlipTabStore.getState().activeTabId === tabId) {
                        const target = newCustomerMode ? customerNameRef.current : plateDetailButtonRef.current;
                        target?.focus({ preventScroll: true });
                      }
                    }}
                    onValidityChange={reportPlateValidity}
                    disabled={plateSaving}
                    customerLabel={tab.customerId ? tab.customerName : undefined}
                    plateNo={tab.plateNo}
                    history={{ camera: yardCamera.peek ? { region: yardCamera.peek.region, plateClass: yardCamera.peek.classNo, kana: yardCamera.peek.kana, seenAt: yardCamera.peek.seenAt } : null }}
                  />
                  </AnchoredOverlay>
                )}
              </div>
            </div>
            </div>

            {/* 普段は 400px、長い名前だけ実測文字幅に合わせて伸ばす。画面幅の制約は CSS に任せる。 */}
            <div className="entry-form__name relative" role="group" aria-labelledby={customerGroupTitleId}>
              <h3 id={customerGroupTitleId} className="entry-form__group-title"><span aria-hidden="true">02</span>{t('slip.workspace.customer')}</h3>
              {isLocked && <LockedSectionTitle kind="customer" />}
              {/* ⚠️ 徽章は `<label>` の**外**に置く。この label は `htmlFor` を持たないので、
                  HTML 仕様では「最初の labelable な子孫」を被制御要素として拾う ——
                  中に `<button>` を入れると、見出しの文字・アイコン・請求書チップ・
                  右側の余白まで<b>どこを押しても弾窗が開き</b>、釦の読み上げ名も壊れる。
                  見た目の行は、この flex の包みで従来どおり保つ（gap も mb も同じ）。 */}
              <div className="entry-form__identity-actions flex items-center gap-1.5 mb-1.5">
                {/* 🔴 shrink-0: 後ろの小札が長いと見出し「顧客名」が 0 幅へ潰れて消えた（1366 幅・A 実測 2026-10-14） */}
                <label className="flex shrink-0 items-center gap-1.5">
                  <span className="slip-icon-badge slip-icon-badge-purple shrink-0">
                    <svg className="w-2.5 h-2.5" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clipRule="evenodd"/></svg>
                  </span>
                  <span className="slip-field-label shrink-0 whitespace-nowrap">{t('slip.customer.name')}</span>
                  {/* 大王 2026-10-08（Q-20261008-09 再追加）: 電話・担当者・「参考画像あり」・登録番号の羅列は客行に出さない。
                      電話・氏名・住所は「客户资料」（別の窓）で見る。客行の信息は「本人確認」と「発票」の小札だけ */}
                </label>
                {/* 個人｜法人｜その他は見出しの直後（大王 2026-10-27・D 草稿 FQuHo5zih33sREg6eHfPhN ①）。「法人ですか？」等の提示は C 区の 1 行目に残す */}
                {tab.slipType !== 'SALE' && !isLocked && (
                  <CustomerKindSegment part="toggle" value={shownKind} hint={shownKindHint}
                    disabled={counterKindLocked} onChange={changeCounterKind} />
                )}
                {/* 熟練モードの喇叭は「その他」のすぐ右（大王 2026-10-28 草稿 v10）。法人は渡した司機を切り替える */}
                {tab.slipType !== 'SALE' && !isLocked && (
                  <CounterVoiceSpeaker customerId={tab.customerId}
                    contactId={isCorporateCounter ? speakerContactId(pickedContactRef.current?.id, counterLiveSession?.displayJson) : null}
                    refreshKey={counterSession?.id ?? null}
                    onceMuted={onceMutedView(tab, counterSession && counterLiveSession?.id === counterSession.id ? counterLiveSession.displayJson : null)}
                    onOnceChange={handleVoiceOnceChange} />
                )}
                {/* 免許証コピーの控え。**`pointer-events-auto` が要る** —— 完了した伝票は
                    親カード（L2571 付近）ごと `pointer-events-none` になるが、身分証の控えは
                    顧客マスタ側の義務なので、印刷済み・記入済みの伝票を開いている最中でも
                    登録できなければならない（客はまだ目の前に居る）。
                    何を出すかの判断は `resolveIdDocumentBadge` が持つ（JSX に条件を書かない）。 */}
                <IdScanLauncher
                  /* ⚠️ この className は**props の先頭**に置く。親の顧客カードは
                     isLocked のとき `pointer-events-none` になるので、これが無いと
                     印刷済みの伝票を開いている最中に証件を登録できない（客はまだ目の前に居る）。
                     `idDocumentSlipWiring.guard` が `<IdScanLauncher` から 900 字以内を見るので、
                     後ろに置くと props が 1 つ増えるたびに窓から押し出される。 */
                  className="pointer-events-auto"
                  state={resolveIdDocumentBadge({
                    customerId: tab.customerId,
                    /* 🔴 機械が居ない日は小札そのものが「画像を選ぶ」と名乗る。
                       説明の行を足すと顧客名の枠だけ下がって 3 列の高さが揃わない
                       （大王「为什么把姓名往下移，不好看」）。渡し忘れると 1 巡目の欠陥へ戻る */
                    availability: idDocAvailability,
                    status: idDoc.status,
                    loading: idDoc.loading,
                    scanning: idScanRunning,
                    // 人の上書き ?? 後端の推定。合成は 1 か所（`resolveCustomerKind`）で、
                    // 推定そのものは後端の `CustomerCategoryResolver` ただ 1 つが持つ
                    customerKind: resolveCustomerKind({
                      stored: idDoc.status?.customerKind,
                      inferred: idDoc.status?.customerCategory,
                    }).value,
                  })}
                  availability={idDocAvailability}
                  busy={idDocBusy}
                  customerKnown={tab.customerId != null}
                  needsReview={idDocumentNeedsReview(idDoc.status)}
                  hasImages={idDocumentHasImages(idDoc.status)}
                  onAction={runIdDocAction}
                  adoptedRescan={storedFrontAdoptedHere ? () => openCounterRecovery(storedFrontAdoptedHere.deviceId, tabId) : undefined}
                  storedFrontPending={storedFront && storedFrontPending?.sessionId === storedFront.context.sessionId ? storedFrontPending.phase : null}
                  corrected={slipFixedChip ?? undefined}
                  shortable
                />
                {/* 選択中の顧客のインボイス登録番号。⚠️ PC の「1画面に収まる」契約があるので、
                    ラベル行の中にインラインで入れて**行の高さを増やさない**
                    （max-md: だけで下限を足すのはそのため。PC には宣言が 1 行も出ない）。
                    押すと国税庁の picker が開き、選んだ番号はその場で顧客マスタへ保存する。
                    ⚠️ この釦は `<label>` の**外**（上の注意書きを見よ）。中に戻すと、
                    見出しの文字を押しただけで国税庁の picker が開く。
                    何を出すかの判断は `resolveInvoiceBadge` が持つ（JSX に条件を書かない）。
                    ⚠️ `tab.customerId` の外側条件を戻さないこと —— 顧客未確定で隠すのは
                    純関数の 1 番目の規則で、二重に書くと片方だけ直す事故になる。 */}
                {/* 個人名義の伝票は番号を刷らないので、発票の小札の位置に橙の札（幅固定・裁定 111） */}
                {slipNamePersonal ? <SlipPersonalChip /> : <InvoiceRegistrationBadge
                  state={resolveInvoiceBadge({
                    customerId: tab.customerId,
                    registration: tab.customerInvoiceRegistration,
                    // 顧客が決まる前にこのタブが預かっている番号（総窓口 `538789e3` の対）。
                    // 渡さないと、法人の名刺から引いた番号が小札に映らないまま
                    //「登録なし」に見える —— picker は既に同じ出し分けをしている
                    pendingRegistration: tab.pendingInvoiceRegistration,
                    loading: invoiceRegLoading,
                    // 明確に個人（押した・主档が個人）で番号が無ければ札ごと出さない。空白の新しい伝票は出す（大王 2026-10-26）
                    invoiceHolder: invoiceHolderForSlip({
                      choice: counterKindChoice(tab), customerId: tab.customerId,
                      masterKind: resolveCustomerKind({ stored: idDoc.status?.customerKind, inferred: idDoc.status?.customerCategory }).value,
                    }),
                  })}
                  verificationStatus={tab.customerId
                    ? tab.customerInvoiceRegistrationStatus
                    : tab.pendingInvoiceRegistrationStatus}
                  verifiedAt={tab.customerInvoiceRegistrationVerifiedAt}
                  // 刷るかどうかは主档に明示した区分で決まる（後端と同じ）。客が未決なら区分は渡さない
                  customerKind={tab.customerId ? idDoc.status?.customerKind : undefined}
                  verificationSource={tab.customerId
                    ? tab.customerInvoiceRegistrationVerificationSource
                    : tab.pendingInvoiceRegistrationVerificationSource}
                  onClick={() => {
                    // 引けていないなら、開くついでに引き直す。picker の「現在の番号」は
                    // 描画のたびに読むので、応答が後から来ても正しい値に入れ替わる
                    if (tab.customerInvoiceRegistration === undefined) setInvoiceRegAttempt(n => n + 1);
                    openInvoicePicker();
                  }}
                  /* 🔴 `ml-auto` を付けない（大王 2026-10-10「离这么远干啥…在客户名边上就行…不要超过客户名输入框的右边」）。
                     この行は顧客欄の箱いっぱい（入力欄より約 115px 広い）なので、右寄せにすると入力欄の右端より外へ出て
                     「何の札か分からない」位置に浮いていた（1512 幅で入力欄の右端 1046・札 1062–1161 を実測）。
                     見出し「客户名」と本人確認の小札のすぐ後ろへ並べる。
                     slip-identity-tail: 最長の組合せではこの札だけが「…」へ縮む（#1257 意見③・裁定 111: 折り返さない・高くしない） */
                  className="slip-identity-tail shrink-0"
                  shortable
                />}
                {/* 販売の「お客様確認・署名済 10:12」＋署名の縮小図（大王 2026-10-14・RULINGS 92 ③）。受付条の確認帯がここへ portal する。
                    以前は「更多 ▾」の中だけで、署名されても PC が黙って見えた。発票の小札と同じ高さ・印刷後も残る */}
                {finalAddressDiffers && !isMobile && <FinalAddressChip address={tab.transactionAddress ?? ''} />}
                {!isMobile && <span ref={setCounterConfirmChipHost} className="contents" data-testid="counter-confirm-chip-host" />}
                {/* 「N 次」（取引履歴の小札）は客行から外した（大王 2026-10-08「占地方，有别的地方可以查」）。履歴は顧客管理・取引履歴で見る */}
              </div>
              {/* 走っている読み取りの帯。**弾窓ではない** —— 伝票の中に流し込まれる行なので、
                  読み取り中も入力・保存・印刷・タブの移動が一切妨げられない
                  （大王の裁定 2026-09-04「不耽误此时订单上的任何操作」）。
                  ⚠️ `pointer-events-auto` が要る —— 完了した伝票は親カードごと
                  `pointer-events-none` になるが、走っている便の中止はいつでも押せる必要がある。
                  「先に原稿台へ置いてから」は**押す前に見える所**へ出す（白紙事故の入口だった）。 */}
              {/* 受付の帯（V93）。読み取りの帯と**同じ一連の場所**に置く ——
                  裁定 27-1「2 本目の帯を作らない」。⚠️ `pointer-events-auto` が要る:
                  完了した伝票は親カードごと `pointer-events-none` になるが、
                  走っている受付の中断・取消はいつでも押せる必要がある。 */}
              {/* PC は顧客欄の下の浮き層（counter-pc-float-cards）。ここで流れに挟むと顧客名の入力ごと下がり、客区が伸びる（111・2026-11-27） */}
              {isMobile && idScanTray}
              {/* 写真の入口。**capture を付けない** — 付けると相机が直接起動し、
                  「先に撮っておいて事務所で選ぶ」運用ができなくなる（大王裁定 2026-08-16）。
                  分岐の外に置くのは、押した瞬間に消える枝の中だと click が届かないため */}
              <input
                ref={idDocFileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleIdDocFile}
                data-testid="slip-id-doc-file"
              />
              {/* 顧客名の格の右端に証件の小図（大王 2026-09-27 草稿 push-details ④）。高さは入力欄に揃え、行を増やさない */}
              <div className="flex items-center gap-2 entry-form__name-row">
              {isLocked && <LockedNameplate name={tab.customerName} kana={tab.customerNameKana} />}
              <div ref={nameFieldRef} className="entry-form__name-input relative group/field" style={{ width: customerNameWidth }}>
                {customerCorrected && (
                  <span className="pointer-events-auto absolute -top-2 right-3 z-20 rounded bg-[#e8f1fc] px-1.5 text-[11px] font-bold leading-4 text-[#0058b0] dark:bg-blue-900/60 dark:text-blue-200 print:hidden"
                    title={t('counterCompanyPc.correctedTitle', { old: customerCorrected.oldName })}
                    data-testid="slip-company-corrected">{t('counterCompanyPc.corrected')}</span>
                )}
                {!tab.customerName && (
                  <svg className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-content-tertiary pointer-events-none z-10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/></svg>
                )}
                {/* ふりがな: 顧客確定時に input 上へ重ねる（印刷非表示）。
                    input と同じ字体・同じ padding の透明テキストで文字位置を再現し、
                    読みが要る区間の上だけに仮名を中央寄せで乗せる。
                    ⚠️ input 自体は触らない — 入力欄を別要素へ置き換えると打てなくなる。 */}
                {tab.customerNameKana && tab.customerId && tab.customerName && !slipNameTradeShown && (
                  <div className="furigana-overlay absolute inset-0 pl-4 pr-8 pt-4 pb-1 flex items-center
                                  text-xl font-bold text-transparent whitespace-nowrap overflow-hidden
                                  pointer-events-none select-none z-20 print:hidden">
                    {splitFurigana(tab.customerName, tab.customerNameKana).map((seg, i) => (
                      <span key={i} className="relative">
                        {/* ⚠️ 仮名の中央寄せに inset-x-0 + text-center は使えない —
                            仮名は漢字より広いのが普通で、nowrap の溢れは必ず右へ出るため
                            見た目が左寄せのまま残る（実測: 文字88px / 箱60px で右へ28px）。
                            span 自体を中心へ置き、左右へ均等に溢れさせる。 */}
                        {seg.kana && (
                          <span className="absolute left-1/2 -translate-x-1/2 -top-[13px] whitespace-nowrap
                                           text-[11px] leading-none font-medium
                                           text-blue-600 dark:text-blue-400">
                            {seg.kana}
                          </span>
                        )}
                        {seg.text}
                      </span>
                    ))}
                  </div>
                )}
                {slipNameTradeShown && (
                  <div className={`absolute inset-y-0 left-0 z-10 flex items-center overflow-hidden whitespace-nowrap pl-4 text-xl font-bold text-content pointer-events-none select-none print:hidden group-focus-within/field:hidden ${slipFixState === 'hidden' ? 'right-[100px] min-[1600px]:right-[160px]' : 'right-[176px] min-[1600px]:right-[236px]'}`}
                    data-testid="slip-name-trade-shown">
                    <span className="truncate">{slipName?.printedTradeName}</span>
                  </div>
                )}
                <input
                  data-trace-field="customerName"
                  data-tour="customer-name"
                  title={tab.customerName || undefined}
                  ref={customerNameRef}
                  type="text"
                  autoComplete="off"
                  value={tab.customerName}
                  onChange={(e) => { nameFocus.open(); handleCustomerNameChange(e.target.value); }}
                  /* 車号側と同じ — 焦点だけでは検索しない。検索は click / 検索釦 / Enter だけ */
                  onFocus={(e) => { if (!isQuietFocus(e.currentTarget)) nameFocus.open(); }}
                  onClick={() => { nameFocus.open(); if (tab.customerName) searchCustomerByName(tab.customerName); }}
                  onBlur={() => nameFocus.closeAfterDelay(() => keepFieldOpen(nameFieldRef.current, nameDropdownEditingRef))}
                  onKeyDown={(e) => {
                    const inp = e.currentTarget;
                    const dropdownVisible = nameDropdownVisible;
                    if (e.key === 'ArrowLeft' && inp.selectionStart === 0 && inp.selectionEnd === 0) {
                      e.preventDefault();
                      // When plate confirmed (read-only), skip to plateNo directly
                      if (plateConfirmed || !plateClassRef.current) {
                        plateNoInputRef.current?.focus();
                      } else {
                        plateClassRef.current?.focus();
                      }
                    } else if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      if (dropdownVisible) {
                        nameDropdownRef.current?.navigateDown();
                      } else if (tab.customerName && activeField === 'name' && !noMatch) {
                        // 検索飛行中 — 車号側と同じく、↓ をテーブルへ飛ばさない
                      } else {
                        const first = tableRef.current?.querySelector<HTMLInputElement>('input[data-row="0"][data-col="0"]');
                        if (first) { first.focus(); first.select(); }
                      }
                    } else if (e.key === 'ArrowUp' && dropdownVisible) {
                      e.preventDefault();
                      nameDropdownRef.current?.navigateUp();
                    } else if (e.key === 'Enter' && dropdownVisible) {
                      e.preventDefault();
                      nameDropdownRef.current?.selectHighlighted();
                    } else if (e.key === 'Enter' && tab.customerName) {
                      // 車号側と同じ。候補が出ていないときの Enter は引き直し
                      e.preventDefault();
                      nameFocus.open();
                      searchCustomerByName(tab.customerName, { force: true });
                    } else if (e.key === 'n' && (e.ctrlKey || e.metaKey) && dropdownVisible) {
                      e.preventDefault();
                      e.stopPropagation(); // 車号側と同じ — 全局 Ctrl+N(新規タブ)との衝突回避
                      nameDropdownRef.current?.triggerNewCustomer();
                    } else if (e.key === 'Escape' && dropdownVisible) {
                      e.preventDefault();
                      nameDropdownRef.current?.resetHighlight();
                    }
                  }}
                  className={`w-full h-[var(--slip-cust-input-h)] border-2 text-content text-xl font-bold rounded-lg focus:ring-2 focus:ring-green-400 focus:border-green-500 outline-none transition-all ${
                    tab.customerName
                      ? (slipName?.switchVisible
                        ? (slipFixState === 'hidden' ? 'pl-4 pr-[100px] min-[1600px]:pr-[160px]' : 'pl-4 pr-[176px] min-[1600px]:pr-[236px]')
                        : (slipFixState === 'hidden' ? 'pl-4 pr-[4.5rem]' : 'pl-4 pr-[8.875rem]'))
                      : 'pl-8 pr-4'
                  } ${tab.customerNameKana && tab.customerId && !slipNameTradeShown ? 'pt-4 pb-1' : ''} ${
                    slipNameTradeShown ? '!text-transparent focus:!text-content' : ''} ${
                    slipNamePersonal
                      ? '!border-[#f0b46a] !bg-[#fff8ef] dark:!bg-[#3a2a12]'
                      : tab.customerId
                      ? 'border-green-500/40 bg-transparent'
                      : tab.customerName
                        ? 'border-green-500/30 bg-transparent'
                        : 'border-gray-200 dark:border-gray-600 bg-transparent'
                  } ${justFilled ? 'field-fill' : ''} ${tab.customerId ? 'field-hover-pulse' : ''}`}
                  placeholder={t('slip.customer.namePlaceholder')}
                  /* 車号と同じ理由。ロック中はキーボードでも触らせない */
                  disabled={isLocked}
                />
                {/* ②「✎ 修正」（大王 2026-10-27・D 草稿 FQuHo5zih33sREg6eHfPhN）: 選んだ客の資料をこの場で直す。新しいお客様には出さない。
                    印刷済みは灰色（理由は title）。pointer-events-auto: 印刷済みは親カードが pointer-events-none でも理由を読ませる */}
                {/* 名義 屋号｜個人（D 草稿 v2）。枠の中・✎ 修正 のすぐ左。幅固定で、押しても枠の外は動かない。
                    1280 幅は枠が 274px しかない（実測）ので、開関を出す客では検索の虫眼鏡を外し（枠を押せば同じ検索）、✕ は開関の左へ */}
                {slipName?.switchVisible && (
                  <SlipNameSwitch mode={slipName.mode} disabled={isLocked}
                    onChange={(m) => updateFields(tabId, { slipNameMode: m, slipNameModeFor: tab.customerId ?? undefined })}
                    className={`absolute top-1/2 z-20 -translate-y-1/2 ${slipFixState === 'hidden' ? 'right-2' : 'right-[84px]'}`} />
                )}
                {slipFixState !== 'hidden' && (
                  <button type="button" data-testid="slip-fix-open" data-entry-action="fix-customer"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => { if (slipFixState === 'enabled') setSlipFixOpen(true); }}
                    aria-disabled={slipFixState === 'printed' || undefined}
                    title={t(slipFixState === 'printed' ? 'slipFix.printedTitle' : 'slipFix.buttonTitle')}
                    className={`pointer-events-auto absolute right-2 top-1/2 z-20 h-10 -translate-y-1/2 whitespace-nowrap rounded-lg border-[1.5px] bg-white px-2.5 text-sm font-bold print:hidden dark:bg-surface-card ${slipFixState === 'printed'
                      ? 'cursor-not-allowed border-line text-content-tertiary'
                      : 'border-[#0071e3] text-[#0071e3] hover:bg-[#f0f6ff]'}`}>
                    {t('slipFix.button')}
                  </button>
                )}
                {tab.customerName && !isLocked && !slipName?.switchVisible && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => { nameFocus.open(); searchCustomerByName(tab.customerName, { force: true }); customerNameRef.current?.focus(); }}
                    className={`entry-customer-search absolute ${slipFixState === 'hidden' ? 'right-10' : 'right-[116px]'} top-1/2 -translate-y-1/2 flex items-center justify-center text-content-tertiary`}
                    title={t('ui.customerSearch.searchNow')}
                    aria-label={t('ui.customerSearch.searchNow')}
                    data-entry-action="search-name"
                  >
                    <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/></svg>
                  </button>
                )}
                {tab.customerName && !isLocked && (
                  <button
                    type="button"
                    onMouseDown={(e) => { e.preventDefault(); handleClearCustomerName(); }}
                    data-testid="slip-customer-name-clear"
                    className={`absolute ${slipName?.switchVisible
                      ? (slipFixState === 'hidden' ? 'right-[104px] min-[1600px]:right-[158px]' : 'right-[180px] min-[1600px]:right-[234px]')
                      : (slipFixState === 'hidden' ? 'right-3' : 'right-[88px]')} top-1/2 -translate-y-1/2 w-6 h-6 max-md:w-touch max-md:h-touch flex items-center justify-center rounded-full bg-gray-100 dark:bg-gray-700 text-content-tertiary hover:text-content hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors outline-none focus:ring-0 focus-visible:ring-0 opacity-0 group-hover/field:opacity-100 group-focus-within/field:opacity-100`}
                    title={t('ui.common.clear')}
                  >
                    <svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
                      <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                    </svg>
                  </button>
                )}
                {slipFixOpen && slipFixState === 'enabled' && tab.customerId != null && (
                  <SlipCustomerCorrectionPanel customerId={tab.customerId} slipId={tab.savedSlipId}
                    counterSessionId={counterSession && !counterSession.managementOnly ? counterSession.id : null}
                    signed={!!counterLiveSession?.signedAt}
                    getAnchor={getNameFieldAnchor}
                    onClose={() => setSlipFixOpen(false)} onSaved={handleSlipFixSaved} />
                )}
              </div>
              <CustomerIdThumb thumb={customerThumb} sessionId={confirmedReceiptForPrint?.id} onUseName={isLocked ? undefined : name => { applyIdNameToSlip(updateFields, tabId, name); }} />
              </div>
              {identityPrompt && <CounterIdentityChoice key={`identity-dialog:${identityPrompt.sessionId}`} sessionId={identityPrompt.sessionId} pcTabKey={tabId} variant="dialog"
                onDecided={async () => { const ok = await afterIdentityDecided(identityPrompt.sessionId); identityPrompt.resolve(ok); setIdentityPrompt(null); }}
                onCancel={() => { identityPrompt.resolve(false); setIdentityPrompt(null); }}
                onSearch={() => { identityPrompt.resolve(false); setIdentityPrompt(null); startIdentitySearch(identityPrompt.sessionId); }}
                forcePrint={shouldOfferForcePrint(tab, true) && <ForcePrintButton variant="dialog" needsInput={forcePrintNeedsFill} onConfirm={() => { identityPrompt.resolve(false); setIdentityPrompt(null); void runForcePrint(); }} />} />}
              {/* 交易住所が登録と違うときだけ「最終住所」を見せる（印刷後は下の LockedAddress と重なるので出さない・#671）。選び直しの「订单姓名与地址」釦は 2026-10-15 大王「直接去掉」。
                  🔴 PC は見出し行の小札（FinalAddressChip）。ここに行を足すと客区が 28px 伸びて車号と釦が跳ぶ（111・2026-11-25）。手機だけ従来の行 */}
              {finalAddressDiffers && isMobile && (
                <section className="mt-2 text-sm text-content-secondary">
                  <p><span>{t('transactionProfileChoice.finalAddress')}{t('common.colon')}</span><span className="break-words">{tab.transactionAddress}</span></p>
                </section>
              )}
              {isLocked && <LockedAddress address={tab.transactionAddress} masterAddress={tab.customerAddress} />}
              <CustomerSearchDropdown
                ref={nameDropdownRef}
                anchorRef={customerNameRef}
                enabled={isActive && !isLocked}
                onClose={() => nameFocus.close()}
                results={showBuyerList ? salesPartners : customerResults}
                totalCount={showBuyerList ? salesPartners.length : customerTotalCount}
                hasMore={showBuyerList ? false : customerHasMore}
                onLoadMore={customerLoadMore}
                searchKey={customerSearchKey}
                onSelect={(customer, intent) => { void selectCustomer(customer, { ...intent, pickedFromCandidates: true }, documentRechooseRef.current); }}
                onSelectAndContinue={counterEntry.ready && !counterNoTerminal && !counterPreparing && isActive && !isLocked && tab.slipType !== 'SALE'
                  ? (candidate, intent) => { void selectCustomer(candidate, { ...intent, continueToCounter: true, pickedFromCandidates: true }, documentRechooseRef.current); } : undefined}
                visible={nameDropdownVisible}
                loading={nameSearchFocused && activeField === 'name' && customerLoading}
                empty={noMatch && !!tab.plateNo}
                error={customerSearchError && activeField === 'name'}
                searchLabel={tab.customerName}
                onRetry={() => searchCustomerByName(tab.customerName, { force: true })}
                salesMode={tab.slipType === 'SALE'}
                counterTestMode={counterDispatchDeviceId ? counterDispatchTestMode : null}
                onCustomerUpdated={handleCustomerUpdated}
                onCustomerDeleted={handleCustomerDeleted}
                onEditingChange={(v) => { nameDropdownEditingRef.current = v; }}
                onNewCustomer={handleNewCustomer}
                surnameHits={surnameHits}
                onPickSurname={handlePickSurname}
                priorityPlateNo={tab.plateNo}
                typedPlateNo={tab.plateNo}
                selectedCustomerId={tab.customerId}
                onExitTop={() => customerNameRef.current?.focus()}
              />
            </div>

            {/* 🔴 客を iPad へ渡す。**毎単押す**（大王の裁定 2026-09-17
                「每一单都要签字，每一单必传」）ので、証件の小札の ▾ から本流へ出した。

                🔴 <b>置き場所は識別行の右端</b>（大王の裁定 2026-09-18・案 A）。
                2026-09-17 は車号のすぐ右に置いていたが、実画面を見た大王が差し戻した
                （「破坏了整个页面的美感」）。理由は 4 つあり、位置はそのうち 1 つでしかない ——
                詳細と直した形は `CounterHandoffButton` の javadoc に書いた。
                ここは<b>入力欄 4 つを業務の順に連ねた後ろ</b>で、細い縦線が
                「左で埋める → 右で渡す」の境目を引く。

                ⚠️ <b>入力欄の間へ戻さないこと。</b>車号と車牌詳細は同じ車を指す対なので、
                間に動作を挟むと行が 2 つに割れる。
                ⚠️ 手機（`flex-col`）ではこの塊が縦の最後に来て全幅になる。縦線は出さない
                （縦に並んでいる時に「左右の区切り」は意味を成さない）。
                何を名乗り押せるかの判断は `resolveCounterEntry` が持つ（JSX に条件を書かない）。
                ⚠️ `pointer-events-auto` が要る: 完了した伝票は親カードごと pointer-events-none。 */}
            <div title={isMobile ? undefined : zoneHint || undefined} data-testid="entry-zone-c" className="entry-form__counter-handoff entry-zone-c pointer-events-auto max-md:flex max-md:shrink-0 max-md:flex-wrap max-md:items-stretch max-md:gap-4">
              {/* 記入済み（閲覧モード）: 右端に操作員・車牌詳細の 2 行と、状態＋取引日の丸い印（A 版「名片式」・見た目だけ）。
                  印の色は大印章と同じ状態色。車牌詳細の有無は車両の区から右へ移した（車牌の横の「車号」は重複なので外した） */}
              {isLocked && lockedFace && (
                <>
                  <LockedSectionTitle kind="status" />
                  <LockedSeal label={lockedFace.stampLabel} operator={tab.operatorName} date={tab.transactionDate} color={stampColor}
                    plateRegion={tab.pendingPlateRegion} plateClass={tab.pendingPlateClass} plateKana={tab.pendingPlateKana} />
                </>
              )}
              {/* 見出し行（PC は 26px 固定・区の高さを動かさない）。左に見出し、右に「更多」。受付の操作釦（取消・中断など）は
                  「更多」の中へ portal される（手機は従来どおり釦を並べる）。🔴 行を増やして客名行を押し下げない（大王 2026-10-07・10-08） */}
              <ZoneMoreMenu token={`zone-more-${tabId}`} label={t('entryZone.more')}>
                  {counterSession && <div ref={setCounterActionsHost} className="flex flex-col items-end gap-1 self-end max-md:items-stretch [&>*]:basis-auto [&>*]:max-w-[32rem]" data-testid="counter-actions-host" />}
                  {/* OCR の画面を PC の別窓で観る入口（2026-10-16）。受付中は主釦の位置の「看画面」が同じ物（D 草稿 v6）。
                      詳細・受け取りなど主釦が別の役のときも観られるよう「更多」に常に置く（主釦の枠へは足さない・最高指示 111） */}
                  {!isMobile && counterSession != null && <button type="button" data-testid="zone-watch-ocr" title={t('counterScreen.watchHint')}
                    className="text-xs text-blue-700 underline dark:text-blue-300" onClick={openOcrScreenWindow}>{t('counterScreen.watch')}</button>}
                  {/* カメラの無い MacBook で OCR を通しで試す入口（大王 2026-11-02「开单页一键」・管理員だけ・PC だけ）。
                      テストの回へ入れて別窓を開く。段取りは utils/ocrTestLaunch.ts */}
                  {canLaunchOcrTest(loggedInRole, isMobile) && <OcrTestLaunchButton />}
                  {/* 演示套件「仮スキャン（デモ）」: デモ環境・受付中だけ（判断は utils/demoMode.ts・本番は何も描かない） */}
                  <DemoTestScanButton sessionId={counterSession?.id} active={isActive} />
                  {counterDispatchDeviceId && <button type="button" data-testid="zone-force-restart" className="text-xs text-blue-700 underline dark:text-blue-300 max-md:min-h-touch"
                    onClick={() => openCounterRecovery(counterDispatchDeviceId, tabId)}>{t('counterRecovery.forceRestart')}</button>}
                  {tab.slipType !== 'SALE' && !isLocked && counterSession == null && (
                    <button type="button" className="hidden text-xs text-blue-700 underline dark:text-blue-300 md:inline-flex"
                      data-testid="ipad-bypass-entry" onClick={() => setIpadBypassOpen(true)}>{t('counterIpad.entry')}</button>
                  )}
                  {/* 新しい配置の記入済だけ（大王 2026-11-25 問答卡「放状态行最右边」で右栏の回頭路行を畳んだ）。一番下・赤・確認は今まで通り。
                      元の配置は底部条の釦のまま＝2 つ目を足さない */}
                  {railView?.menuVoid && tab.savedSlipId && (
                    <button type="button" className="text-xs text-blue-700 underline dark:text-blue-300" data-testid="zone-void-transaction" data-closes-menu
                      onClick={() => setVoidConfirmOpen(true)}>{t('slip.action.voidTransaction')}</button>
                  )}
                </ZoneMoreMenu>
              {/* 🔴 PC の区には<b>見出しも状態の文字枠も置かない</b>（大王 2026-10-08 最終指示）。状態は主釦そのものが担う:
                  別タブ／別 PC が iPad を使用中 → IpadJumpMainButton、候補確認・署名が伝票に届かない・応答なし → 受付条が
                  主釦を「詳細を開く」に、手で受け取る場面 → 「受け取る」に。理由の説明は釦の title（hover）と 1 回だけの toast。
                  手機は従来どおり iPad の状態条を出す（`IpadStatusBar`）。 */}
              {isMobile ? <IpadStatusBar tabId={tabId} /> : null}
              {/* 開単の「個人｜法人｜その他」の提示（大王 2026-10-14）。主釦の上の空き行に置く（区の高さを変えない）。
                  切替そのものは顧客名の見出しの直後へ移した（2026-10-27・D 草稿 FQuHo5zih33sREg6eHfPhN ①）。ここは「法人ですか？」等の提示と
                  会社名義の車の小札 🚚 だけ。何を選び・渡せるかは `counterCustomerKind` / `counterKindGate`。受付が走っている間は変えさせない */}
              {tab.slipType !== 'SALE' && !isLocked && (
                <CustomerKindSegment part="hint" value={shownKind} hint={shownKindHint} disabled={counterKindLocked} onChange={changeCounterKind}>
                  {accountSwapView.show === 'chip' && tab.accountSwapMemo && (
                    <AccountSwapChip memo={tab.accountSwapMemo} busy={accountSwapBusy}
                      onOpen={accountSwapView.canSwap ? () => setAccountSwapMarks(m => ({ ...m, reopened: tab.accountSwapMemo!.version })) : undefined}
                      onSwap={accountSwapView.canSwap ? () => void handleAccountSwap() : undefined} />
                  )}
                  {vehicleBar === 'chip' && liveOwner && (
                    <CompanyVehicleChip companyName={liveOwner.name}
                      onOpen={() => setVehicleBarMarks(m => ({ ...m, reopened: vehicleBarKey }))} />
                  )}
                  {counterChangesChip}
                  {/* 価格敏感の札が付いた客だけ、新栄との差を 1 行（裁定 306〔仮番〕第②便・D 稿 3xwu2rVnkAyufSAHAyg5Sh ④）。
                      同じ 26px の行の最後に置き、先の提示が居ればこちらが縮む＝下は動かない（裁定 111）。判断は `utils/retentionOrderHint.ts` */}
                  <RetentionOrderHint customerId={tab.customerId}
                    allowed={hintAllowed({ slipType: tab.slipType, locked: isLocked, mobile: isMobile, customerId: tab.customerId })}
                    lines={tab.items} active={isActive} />
                  {/* 顔で探す（大王 2026-11-23・D 稿 PMLXkWKEqJ6rs4S9fTYt72）: 車を替えて来た方を、操作員が押したときだけ iPad の顔読み取り頁で探す。
                      釦はこの 26px の行の右端（幅は「顔で探す／停止」で変わらない＝裁定 111）。知らせと候補は浮かぶ層。
                      🔴 候補を押した時だけ客を入れる・今日の車番は触らない（preserveVehicleDetails）。判断は `utils/counterFaceLookup.ts` */}
                  <CounterFaceLookup active={isActive} locked={isLocked} customerId={tab.customerId ?? null} plateNo={tab.plateNo ?? ''}
                    deviceId={currentDispatchDeviceId} onChoose={chooseFaceLookupCard} onPickCar={pickFaceLookupCar} />
                </CustomerKindSegment>
              )}
              {/* 区分の提示を出さない伝票（販売・記入済み）でも「受付で N 項目変わった」の札は同じ席に出す（行の器だけ） */}
              {!(tab.slipType !== 'SALE' && !isLocked) && counterChangesChip && (
                <div className="entry-zone-c__kind flex min-w-0 items-center gap-2" data-testid="counter-changes-row">{counterChangesChip}</div>
              )}
              <div className="entry-zone-c__main max-md:w-full">
                <span ref={setCounterPrimaryHost} className="entry-zone-c__primary contents" />
                {isMobile ? null : <IpadJumpMainButton tabId={tabId} label={t(counterEntry.labelKey)} />}
                {isMobile ? null : counterStripNode}
                {/* 済んだ伝票では「交给 OCR」は灰色の説明だけで何もしない（署名は書き直せない・09-26）ので出さない。
                    押せる状態（走っている受付・今日の受付が無い等）の釦はこれまで通り出る */}
                {!(isLocked && counterEntry.hintKey === 'counterHandoff.slipFinishedHint') && <CounterHandoffButton
                  entry={counterKindCheck.blocked && counterEntry.ready && tab.slipType !== 'SALE'
                    ? { ...counterEntry, ready: false, exitTo: undefined, hintKey: 'counterKind.corporateNeedsNameHint' } : counterEntry}
                  busy={counterPreparing}
                  who={tab.customerName}
                  onClick={() => { void startCounterSession(); }}
                  onExit={(path) => navigateApp(path)}
                  className="max-md:w-full max-md:min-h-touch md:h-[var(--slip-cust-input-h)]"
                />}
                {tab.slipType !== 'SALE' && !isLocked && counterSession == null && (
                  <button type="button" className="mt-1 text-xs text-blue-700 underline dark:text-blue-300 max-md:min-h-touch md:hidden"
                    data-testid="ipad-bypass-entry-mobile" onClick={() => setIpadBypassOpen(true)}>{t('counterIpad.entry')}</button>
                )}
              </div>
            </div>

          </div>
          {/* 旧写しの帯（人が決める物があるときだけ出る）。<b>カード内の全幅の行</b>＝受付の帯と同じ置き場所（大王の裁定 2026-09-17）。
              🔴 以前は顧客名の列の中に置いていたので、出た瞬間に列が伸び、下端揃えの車号・車牌詳細・右の釦が一緒に下へ跳んだ（111・2026-11-25）。
              identity の中へ戻さないこと。PC は浮き層（counter-pc-float-cards）へ移した —— ここに出すと明細が 64〜76px 下がった（2026-11-27）。手機だけここ */}
          {isMobile && storedFrontStrip}
          {ipadBypassOpen && <CounterIpadBypassDialog variant="slip" onClose={() => setIpadBypassOpen(false)}
            onSubmit={async (reason, note) => {
              try {
                if (tab.savedSlipId != null) {
                  await recordIpadUnavailableForSlip(tab.savedSlipId, reason, note);
                  toast.success(t('counterIpad.doneSlip'));
                } else {
                  ipadBypassPendingRef.current = { reason, note };
                  toast.success(t('counterIpad.donePending'));
                }
                setIpadBypassOpen(false);
              } catch (error) {
                toast.error(getApiErrorMessage(error));
              }
            }} />}
          {quickDialog && <CorporateQuickDialog
            companyName={quickDialog.company.name} companyAddress={quickDialog.company.address ?? ''}
            customerId={quickDialog.company.id} plateNo={quickDialog.snapshot.plateNo} pcTabKey={tabId}
            operatorName={useAuthStore.getState().operatorName || quickDialog.snapshot.operatorName || ''}
            items={quickDialog.items} onSend={sendCorporateQuick} onClose={() => setQuickDialog(null)} />}

          {/* 最高指示 111: 復元の失敗は後で分かるので浮かせる（受付の帯・明細を押し下げない）。再試行の出口は残す */}
          {counterRestoreFailed && <FloatingNotice><div role="alert" className="pointer-events-auto rounded-xl border border-amber-400 p-3 text-content">
            <p>{t('counterRecovery.metadataUnknown')}</p>
            <button type="button" className="mt-2 rounded border border-line px-3 py-2 max-md:min-h-touch"
              onClick={() => setCounterRestoreRetry(value => value + 1)}>{t('counterRecovery.retryMetadata')}</button>
          </div></FloatingNotice>}
          {/* 受付の帯（V93）。<b>カード内の全幅の行</b>（大王の裁定 2026-09-17）。
              🔴 以前は顧客名の列（`.entry-form__name`、flex:1）の中に置いていた。
              同じ行には車号・車牌詳細も居るので、帯が出た瞬間に横幅を奪い合い、
              車号欄が押し下がり、帯の見出しが<b>縦書きに潰れた</b>（大王が実物で指摘）。
              取消の確認（文字＋釦 2 つ）が開くとさらに酷くなる。

              ⚠️ <b>DOM 上はここ（identity の後ろ）に置く。</b>幅 1000px 以上では
              `order-entry.css` が `grid-row: 1` で最上段へ引き上げる ——
              手機で DOM ごと最上段に置くと、右上に<b>絶対配置</b>された取引区分
              （`.entry-form__customer-heading`）が帯の釦の上に覆いかぶさる。

              🔴 <b>これを `display:flex` + `order` で解こうとして一度壊した</b>（同日実測）:
              手機のカードを flex にすると `.entry-form__name` が縦の流れから外れて
              車号の上に重なる（実測 top 444px → 87px）。並べ替えは grid の側でだけやる。

              ⚠️ `pointer-events-auto` が要る: 完了した伝票は親カードごと
              `pointer-events-none` になるが、走っている受付の中断・取消はいつでも押せる必要がある。 */}
          {/* 🔴 <b>報せであって門ではない</b>（2026-09-19）。代理で来る客は日常なので止めない ——
              操作員がその場で一度気づけば足りる。判断は `counterDeclaredDiff.ts` の純関数。 */}
          {/* 🔴 読み取った内容の確認は<b>弾窓</b>（大王 2026-09-27 12:5x 問答卡・草稿 L。09-05 の「帯の下でその場に展開」を置き換える）。
              開くのは<b>操作員が押したときだけ</b>（小札の「確認」・ファイル登録の直後）—— iPad や後台の読み取りでは開かない。
              正常な便（証件で一意に認めた客が確認・署名）は後端が自動で本人確認を済ませるので、ここに来るのは異常の便だけ。
              送信中は閉じさせない（書けたのか分からなくなる）。 */}
          {verificationReplacement && (
            <Modal title={t('counterVerification.replaceTitle')} ariaLabel={t('counterVerification.replaceTitle')}
              onClose={() => { if (!verificationReplacing) setVerificationReplacement(null); }}>
              <div className="p-5 space-y-4">
                <p className="text-content">{t('counterVerification.replaceExplanation')}</p>
                <div className="flex gap-3 justify-end">
                  <button type="button" className="btn btn-secondary" disabled={verificationReplacing}
                    onClick={() => setVerificationReplacement(null)}>{t('ui.common.cancel')}</button>
                  <button type="button" className="btn btn-primary" disabled={verificationReplacing} onClick={async () => {
                    const target = verificationReplacement;
                    const live = useSlipTabStore.getState().getTab(tabId);
                    if (!live || live.customerId !== target.customerId || live.counterResetAt !== target.resetAt
                      || customerSelectionEpoch.current !== target.epoch || currentCounterIdentitySessionId() !== target.sessionId) {
                      setVerificationReplacement(null); toast.error(t('slip.print.savedContextChanged')); return;
                    }
                    setVerificationReplacing(true);
                    verificationReplacementAllowed.current = target;
                    try {
                      if (await startCounterLink(target.slipId)) {
                        setVerificationReplacement(null); toast.success(t('counterVerification.replaced'));
                      }
                    } finally {
                      verificationReplacementAllowed.current = null;
                      setVerificationReplacing(false);
                    }
                  }}>{t('counterVerification.replaceConfirm')}</button>
                </div>
              </div>
            </Modal>
          )}
          {idDocOcrAt != null && tab.customerId != null && (
            <Modal
              title={
                <span className="flex flex-col">
                  <span>{t('idDoc.dialog.title')}</span>
                  <span className="text-xs font-normal text-content-secondary">
                    {t('idDoc.dialog.subtitle', { name: tab.customerName })}
                  </span>
                </span>
              }
              ariaLabel={t('idDoc.dialog.title')}
              onClose={closeIdDocReview}
              maxWidth="max-w-lg"
            >
              <div className="px-4 py-4 sm:px-6" data-testid="slip-id-doc-review">
                <OcrApplyPanel
                  customerId={tab.customerId}
                  side={idDocOcrSide}
                  customerName={tab.customerName}
                  current={{
                    address: idDoc.status?.address,
                    birthDate: idDoc.status?.birthDate,
                    docNo: idDoc.status?.idDocumentNo,
                  }}
                  startedAt={idDocOcrAt}
                  simple
                  onApplied={handleIdDocApplied}
                  onBusyChange={setIdDocReviewBusy}
                  onFinished={() => {
                    setIdDocOcrAt(null);
                    // 確認の印が付いたので小札を引き直す（引き直さないと琥珀が残る）
                    idDoc.reload();
                  }}
                />
              </div>
            </Modal>
          )}
          {sameNameAsk && (
            <SameNameConfirmDialog
              enteredName={sameNameAsk.name}
              plateNo={sameNameAsk.plateNo}
              candidates={sameNameAsk.candidates}
              onBack={() => { if (sameNameAsk.purpose === 'save') toast.info(t('slip.sameName.notSaved')); answerSameName('back'); }}
              onCreateNew={() => { sameNameDecidedRef.current = sameNameAsk.key; answerSameName('new'); }}
              /* 今回の車号・車牌と付款方式は通常の選択の口径のまま（客の登録車号は書き換えない） */
              onUse={(customer) => {
                setSameNameAsk(null);
                void selectCustomer(customer).then(
                  () => answerSameName(useSlipTabStore.getState().tabs.find(x => x.id === tabId)?.customerId === customer.id ? 'picked' : 'back'),
                  () => answerSameName('back'),
                );
              }}
            />
          )}
          {registrationDuplicate && (
            <RegistrationDuplicateDialog
              registration={registrationDuplicate.registration}
              enteredName={tab.customerName}
              candidates={registrationDuplicate.candidates}
              onBack={() => setRegistrationDuplicate(null)}
              onCreateNew={() => {
                const purpose = registrationDuplicate.purpose;
                registrationDecidedRef.current = registrationDuplicate.registration;
                setRegistrationDuplicate(null);
                // 渡す途中で開いた窓なら「新しく登録」は渡し直し（保存はしない）
                if (purpose === 'handoff') void startCounterSessionRef.current?.(); else void handleManualSave();
              }}
              /* 今回の車号・車牌は保つ（同じ登録番号＝同じ会社であって同じ車号ではない・会社の登録車号は書き換えない） */
              onUse={(customer) => { setRegistrationDuplicate(null); void selectCustomer(customer); }}
            />
          )}
          {nameMismatch && (
            <Modal
              onClose={() => { documentRechooseRef.current = null; setNameMismatch(null); }}
              title={t('counterMismatch.title')}
              maxWidth="max-w-lg"
            >
              <div className="px-4 py-5 sm:px-6">
                <p className="text-sm leading-6 text-content-secondary">{t('counterMismatch.lead')}</p>
                <dl className="mt-4 grid grid-cols-1 gap-y-3 rounded-xl border border-line bg-surface-card p-4 sm:grid-cols-[minmax(0,auto)_minmax(0,1fr)] sm:items-baseline sm:gap-x-5">
                  <dt className="text-sm text-content-secondary">{t('counterMismatch.chosen')}</dt>
                  <dd className="min-w-0 break-words text-base font-bold text-content" data-testid="counter-mismatch-chosen">
                    {nameMismatch.chosen}
                  </dd>
                  <dt className="text-sm text-content-secondary">{t('counterMismatch.declared')}</dt>
                  <dd className="min-w-0 break-words text-base font-bold text-amber-700 dark:text-amber-400" data-testid="counter-mismatch-declared">
                    {nameMismatch.declared}
                  </dd>
                </dl>
                <p className="mt-4 text-sm leading-6 text-content-secondary">{t(hasSeparateVisitor(counterMismatchSourceRef.current)?'counterMismatch.chooseNote':'counterMismatch.note')}</p>
                {hasSeparateVisitor(counterMismatchSourceRef.current) ? <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:justify-end">
                  {(['ORDER_NAME','DOCUMENT_NAME'] as const).map(choice=><button key={choice} type="button"
                    disabled={counterNameChoiceBusy || !counterMismatchSourceRef.current?.collectedAt}
                    data-testid={choice==='ORDER_NAME'?'counter-name-order':'counter-name-document'}
                    className="min-h-touch rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                    onClick={()=>void handleTransactionNameChoice(choice)}>{t(choice==='ORDER_NAME'?'counterMismatch.useOrderName':'counterMismatch.useDocumentName')}</button>)}
                </div> :
                <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-end">
                  <button
                    type="button"
                    className="min-h-touch rounded-lg px-4 py-2 text-sm font-medium text-content-secondary underline underline-offset-2"
                    onClick={() => {
                      const source = counterMismatchSourceRef.current;
                      documentRechooseRef.current = source && isDocumentChoiceReception(source)
                        ? captureDocumentChoice(source) : null;
                      setNameMismatch(null);
                      // 選び直しは<b>操作員の手で</b>。ここで顧客を勝手に差し替えない
                      customerNameRef.current?.focus();
                    }}
                  >
                    {t('counterMismatch.rechoose')}
                  </button>
                  {/* 本単の表示名を一押しで選ぶ（大王 2026-10-07 Q-19）。顧客档案は変えず、保存も止めない */}
                  <button
                    type="button"
                    className="min-h-touch rounded-lg border border-blue-600 px-4 py-2 text-sm font-bold text-blue-700 dark:text-blue-300"
                    onClick={() => { documentRechooseRef.current = null; setNameMismatch(null); }}
                    data-testid="counter-mismatch-ok"
                  >
                    {t('counterMismatch.useChosenName', { name: nameMismatch.chosen })}
                  </button>
                  <button
                    type="button"
                    className="min-h-touch rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white"
                    onClick={() => {
                      documentRechooseRef.current = null;
                      updateField(tabId, 'customerName', nameMismatch.declared);
                      setNameMismatch(null);
                    }}
                    data-testid="counter-mismatch-use-declared"
                  >
                    {t('counterMismatch.useDeclaredName', { name: nameMismatch.declared })}
                  </button>
                </div>}
              </div>
            </Modal>
          )}

          {/* 証件の控えを見る窓（BOARD #43）。中身は顧客詳細の「免許証」タブと同じ部品 */}
          {idDocViewerCustomerId != null && idDocViewerCustomerId === tab.customerId && (
            <Modal
              onClose={() => setIdDocViewerCustomerId(null)}
              title={t('idDoc.action.view')}
              maxWidth="max-w-3xl"
            >
              <div className="px-4 py-4 sm:px-6">
                <IdDocumentPanel
                  key={idDocViewerCustomerId}
                  customerId={idDocViewerCustomerId}
                  status={idDoc.status}
                  allowImageView
                  readOnly
                  onChanged={idDoc.reload}
                  /* 登録の入口は渡さない —— 伝票画面で証件を登録するのは iPad の仕事
                     （idDocumentSlipWiring.guard「二重の入口を残さない」）。ここは見るだけ */
                />
              </div>
            </Modal>
          )}

          {autofillHistoryCustomerId != null && (
            <Modal maxWidth="max-w-4xl" title={t('counterAutofill.historyTitle', { no: autofillHistoryCustomerId })} onClose={() => setAutofillHistoryCustomerId(null)}>
              <div className="p-4"><CustomerChangeHistory customerId={autofillHistoryCustomerId} /></div>
            </Modal>
          )}

          {/* 🔴 iPad から届いて<b>勝手に出る</b>卡片（待認の三択・食い違いの前後）は、PC では顧客欄の<b>下へ浮かせる</b>
              （/evolve OCR 受付 v1 B1・裁定 111）。以前は顧客欄の流れへ差し込み、出るたびに明細表が 140px 前後押し下がって
              打っている行が逃げていた（2026-11-03 実測）。明細の上に重なるが、押して閉じる／決めるまでの間だけ。手機は流れのまま */}
          <div data-no-jump="float" data-testid="counter-pc-float-cards"
            className={isMobile ? 'contents' : 'pointer-events-none absolute inset-x-0 top-full z-30 mt-1.5 flex flex-col gap-1.5 [&>*]:shadow-xl'}>
            {/* 読み取り・受付の帯と旧写しの帯（PC）。客区の流れに入れない（大王 2026-11-25「这一块的高度总是因为外部的原因…绝对杜绝」） */}
            {/* 🔴 浮き層の帯は不透明の台に載せる。帯の地色は 8% の赤など半透明で、明細の見出し（品目明細・添加一行）が透けて
                字が重なって見えた（大王 2026-12-01 実画面・6356 期限切れ）。帯そのものの色は変えず、下に surface-card を敷く */}
            {!isMobile && <div className="pointer-events-auto rounded-lg bg-surface-card">{idScanTray}</div>}
            {!isMobile && storedFrontStrip && <div className="pointer-events-auto rounded-lg bg-surface-card" data-testid="stored-front-float-base">{storedFrontStrip}</div>}
            {/* 🔴 P0 A: 待認の三択の卡片は顧客欄の幅ではなく受付の段の全幅（候補 3 人＋出口が 1 行に入る・D 審）。
                key に受付の状態を含め、期限切れ等で読み直す（見出し「受付は時間切れですが…」を古いまま出さない・ブラウザ実測） */}
            {identityCardShown && counterLiveSession && (
              <div className="pointer-events-auto">
                <CounterIdentityChoice key={`identity-card:${counterLiveSession.id}:${counterLiveSession.status}`} sessionId={counterLiveSession.id} pcTabKey={tabId} variant="card"
                  onDecided={async ({ customerId }) => {
                    if (await afterIdentityDecided(counterLiveSession.id))
                      toast.success(t('counterIdentity.decided', { name: useSlipTabStore.getState().getTab(tabId)?.customerName || String(customerId) }));
                  }}
                  onSearch={() => startIdentitySearch(counterLiveSession.id)}
                  onMore={() => setIdentityPrompt({ sessionId: counterLiveSession.id, resolve: decided => {
                    if (decided) toast.success(t('counterIdentity.decided', { name: useSlipTabStore.getState().getTab(tabId)?.customerName || '' }));
                  } })} />
              </div>
            )}

            {/* 受付で食い違った項目の前後（BOARD #43）。どの客の分かは counterChangesFor が見る。
                PC は C 区の上の 26px の空き行へ移した（裁定 239〔仮番〕・ここに浮かすと品目明細の見出しの左上を覆った）。手機は流れのまま */}
            {isMobile && <div className="pointer-events-auto">
              <CounterChangesCard compact rows={visibleCounterChanges} onDismiss={() => setCounterChanges(null)} />
            </div>}

            {/* 証件の自動更新を護欄で止めた（裁定 190〔仮番〕・D 草稿 D7WEytMs3HNqniUWw8dpyU）。押さなければ何も変わらない・保存も印刷も止めない */}
            {visibleAutofillHeld && (
              <IdAutofillHeldCard key={`${visibleAutofillHeld.sessionId}:${visibleAutofillHeld.held.customerId}:${visibleAutofillHeld.held.reason}`}
                sessionId={visibleAutofillHeld.sessionId} slipId={visibleAutofillHeld.slipId} held={visibleAutofillHeld.held} folded={visibleAutofillHeld.folded}
                onFoldedChange={(folded) => setAutofillHeld((prev) => (prev ? { ...prev, folded } : prev))}
                onApplied={() => {
                  const { customerId, document } = visibleAutofillHeld.held;
                  setAutofillHeld(null);
                  toast.success(t('counterAutofill.applied', { name: document.name ?? '', no: customerId }), {
                    duration: 8000,
                    action: { label: t('counterAutofill.viewHistory'), onClick: () => setAutofillHistoryCustomerId(customerId) },
                  });
                }}
                onKept={() => {
                  const { customerId } = visibleAutofillHeld.held;
                  setAutofillHeld(null);
                  toast(t('counterAutofill.kept', { no: customerId }));
                }} />
            )}
          </div>

          {/* 🔴 法人の「本次司机」（Q-20261008-16・草稿 v2・大王承認）: 押した司機がそのまま署名へ／新司機は証件を読んで登録／
              「以公司名签」は司機と並べ、押せないときは状態の行に理由。判断は utils/corporateDriverPick.ts。
              受付へ渡す道は候補行の「この司機で署名へ」（#625/#636）と同じ selectCustomer(…continueToCounter) を通す */}
          {isCorporateCounter && tab.slipType !== 'SALE' && !isLocked && tab.customerId != null && (
            <div className="pointer-events-auto mt-1.5 rounded-xl border border-line bg-surface-card px-3 py-2" data-testid="corporate-driver-zone">
              <CorporateDriverPicker customerId={tab.customerId} companyName={tab.customerName}
                testMode={counterDispatchDeviceId ? counterDispatchTestMode : null}
                busy={counterPreparing}
                lastContactId={plateLastDriver?.customerId === tab.customerId ? plateLastDriver.contactId : null}
                shortcutActive={isActive}
                quick={quickSignState({ sale: false, locked: isLocked, deviceReady: !!counterDispatchDeviceId || counterPickAvailable, preparing: counterPreparing,
                  alreadyQuick: isCorporateQuick(counterSession), hasItems: quickVerificationItems(tab.items).length > 0 })}
                onPickDriver={contact => { void pickCorporateDriver(contact); }}
                onNewDriver={() => { void pickCorporateDriver(); }}
                onQuick={() => { void openCorporateQuick(); }} />
            </div>
          )}

          {isMobile ? counterStripNode : null}
        </div>

        {/* ===== 新規顧客 車牌詳細入力 ===== */}
        {(newCustomerMode || awaitingNewCompany) && !tab.customerId && tab.plateNo && (
          <div className="flex-none bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden">
            <div className="p-3 grid gap-3 md:grid-cols-[minmax(170px,auto)_minmax(320px,1fr)_minmax(250px,auto)_auto] md:items-center">
              <div className="flex items-center gap-2 min-w-0">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-content whitespace-nowrap">
                  <svg className="w-3.5 h-3.5" viewBox="0 0 20 20" fill="currentColor">
                    <path d="M8 9a3 3 0 100-6 3 3 0 000 6zM8 11a6 6 0 016 6H2a6 6 0 016-6zM16 7a1 1 0 10-2 0v1h-1a1 1 0 100 2h1v1a1 1 0 102 0v-1h1a1 1 0 100-2h-1V7z" />
                  </svg>
                  {t('slip.newCustomer.title')}
                </span>
                <span className="truncate rounded-md bg-emerald-50 dark:bg-emerald-950/35 px-2 py-1 text-xs font-mono font-bold text-emerald-700 dark:text-emerald-300">
                  {t('slip.newCustomer.plateNoLabel')}{tab.plateNo}
                </span>
              </div>

              {/* 登録番号（インボイス）。新しい取引先の番号を受け取るのは大抵この瞬間で、
                  ここに欄が無いと顧客名の中へ書かれる（V35 で 901 件を名前から剥がした） */}
              <div className="min-w-0">
                <label htmlFor={newCustomerInvoiceInputId} className="slip-field-label block mb-1 md:sr-only">
                  {t('slip.invoice.label')}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id={newCustomerInvoiceInputId}
                    type="text"
                    value={tab.pendingInvoiceRegistration ?? ''}
                    onChange={(e) => updateFields(tabId, {
                      pendingInvoiceRegistration: e.target.value,
                      pendingInvoiceRegistrationStatus: 'UNVERIFIED',
                      pendingInvoiceRegistrationVerificationSource: 'MANUAL_ENTRY',
                    })}
                    onBlur={(e) =>
                      updateField(tabId, 'pendingInvoiceRegistration', normalizeInvoiceRegistration(e.target.value))
                    }
                    placeholder={`${t('slip.invoice.label')}  T1234567890123`}
                    title={t('slip.invoice.printHint')}
                    aria-invalid={pendingInvoiceError !== null}
                    className={`w-full min-w-0 min-h-10 max-md:min-h-touch text-sm bg-transparent rounded-lg border px-3 py-2 text-content placeholder:text-content-tertiary/60 focus:outline-none focus:ring-1 focus:ring-green-400 ${
                      pendingInvoiceError ? 'border-red-400' : 'border-gray-200 dark:border-gray-600'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={openInvoicePicker}
                    className="max-md:min-h-touch shrink-0 min-h-10 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-600 text-xs text-content-secondary hover:border-green-400 hover:text-green-600 transition-colors"
                  >
                    {t('slip.invoice.lookup')}
                  </button>
                </div>
                {pendingInvoiceError && (
                  <p className="mt-1 text-[11px] text-red-500">{t('slip.invoice.invalid')}</p>
                )}
              </div>

              <div className="min-w-0 flex items-center gap-2 rounded-lg bg-gray-50 dark:bg-gray-750 px-3 py-2">
                <span className="slip-field-label shrink-0">{t('slip.plate.detail')}</span>
                <strong className="min-w-0 flex-1 truncate text-sm font-semibold text-content">
                  {[tab.pendingPlateRegion, tab.pendingPlateClass, tab.pendingPlateKana, tab.plateNo].filter(Boolean).join(' ') || '—'}
                </strong>
                <button
                  type="button"
                  className="shrink-0 min-h-10 px-3 rounded-lg border border-gray-200 dark:border-gray-600 text-sm font-semibold text-content-secondary hover:border-blue-400 hover:text-blue-600 transition-colors"
                  onClick={() => {
                    setPlateEditorBase({ customerId: undefined, region: tab.pendingPlateRegion, plateClass: tab.pendingPlateClass, kana: tab.pendingPlateKana });
                    setPlateDetailOpen(true);
                  }}
                >
                  {t('plateQuick.edit')}
                </button>
              </div>

              <div className="flex items-center justify-end gap-2">
                <Button
                  type="button"
                  disabled={!newPlateValid}
                onClick={() => { void registerTypedCustomer(tab); }}
                variant="primary"
                className="min-h-11 px-3 text-sm font-semibold"
              >
                {t('slip.newCustomer.submit')}
              </Button>
              <button
                type="button"
                onClick={() => { setNewCustomerMode(false); setPlateDetailOpen(false); }}
                className="max-md:min-w-touch max-md:min-h-touch inline-flex items-center justify-center md:block text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
                title={t('ui.common.close')}
              >
                <svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                </svg>
              </button>
            </div>
            </div>
          </div>
        )}

        {/* ===== 品目明細テーブル ===== */}
        <div data-trace-region="items" data-rail-capped={wideRail && railRowFit.capped ? '' : undefined}
          style={wideRail ? ({ '--entry-rail-row-h': `${railRowFit.rowPx}px`, '--entry-rail-total-h': `${railRowFit.totalPx}px`, '--entry-rail-fill-h': `${railRowFit.fillPx}px` } as CSSProperties) : undefined}
          className={`relative bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden slip-section-items slip-section-bar-emerald flex-1 min-h-0 flex flex-col ${isLocked ? 'slip-paper' : ''}`}>
          {/* 状態スタンプ — 「一目で分かる」の主役。絶対配置なので高さ予算を消費しない。
              色は TabBar の STATE_COLORS（唯一の正本）から引く（配色憲法⑤）。
              2026-10-08 大王「大印章を取り消したのを元に戻せ」（Q-20261008-12）で #604 が撤去した分を復元 */}
          {lockedFace && (
            <div
              className={`slip-stamp${lockedFace.longStamp ? ' slip-stamp--long' : ''}${stampAssetSrc ? ' slip-stamp--asset' : ''}`}
              style={{ color: stampColor }}
              aria-hidden="true"
            >
              {stampAssetSrc ? (
                <img src={stampAssetSrc} alt="" draggable={false} />
              ) : (
                <>
                  <span className="slip-stamp__label">{lockedFace.stampLabel}</span>
                  <span className="slip-stamp__mode">{t('slip.stamp.viewMode')}</span>
                </>
              )}
            </div>
          )}
          {/* 🔴 品目明細の見出しは 1 行・固定の席（方案 A・大王 11-07 問答卡・D 草稿 YJV4ZUANQkSnHW85GLiUaF）。
              席の幅は窓の幅だけで決まり、中身・状態で変えない —— 札や釦の出入りで隣を 1px も動かさない（裁定 111）。
              卓上（md 以上）は折り返さない。初期行数・背景色・明暗は ☰ 菜単（SlipViewPrefsMenu）へ移した */}
          <div className="entry-form__items-heading px-4 py-[var(--slip-sec-py)] border-b border-gray-100 dark:border-gray-700 flex flex-wrap md:flex-nowrap items-center gap-2">
            <span className="slip-section-title slip-section-title-emerald shrink-0">
              <svg className="w-3.5 h-3.5" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M3 4a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm0 4a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm0 4a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm0 4a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1z" clipRule="evenodd"/></svg>
              {t('slip.items.section')}
            </span>
            {/* 件数の席は固定幅（「3 行」→「3件入力済み」と変わっても右が動かない・裁定 111） */}
            <span data-testid="slip-items-row-count" className="entry-form__row-count text-[10px] text-content-tertiary shrink-0 truncate md:w-[5rem] min-[1680px]:w-[6rem]">
              {filledItemCount > 0 ? t('slip.items.filledCount', { count: filledItemCount }) : t('slip.items.rowsHint', { count: tab.items.length })}
            </span>
            {/* 秤の帯（裁定 215）。幅は窓の幅だけの 4 段（ScaleEntryLayer）。OFF は何も描かない */}
            <ScaleEntryLayer
              tabId={tabId}
              tableRef={tableRef}
              isActive={isActive}
              locked={itemsLocked}
              rowUsable={isRowActive}
              notice={scaleNotice}
              say={sayScale}
              take={takeFromScale}
              guardEdit={guardEdit}
              bandHost={scaleBandHost}
              takeFromHistory={takeFromHistory}
              undoFromHistory={undoFromHistory}
              resting={scalePhase === 'rest'}
              restFace={classicScaleRest}
              onWake={wakeScale}
              lookSlot={plateLook.available && !isMobile
                ? <PlateLookButton handle={plateLook} disabled={plateLookLocked} buttonRef={plateLookBtnRef} />
                : undefined}
            />
            <PlateLookWindow
              handle={plateLook}
              slip={{ plateNo: tab.plateNo ?? '', region: tab.pendingPlateRegion ?? '', classNo: tab.pendingPlateClass ?? '', kana: tab.pendingPlateKana ?? '' }}
              canWrite={!plateLookLocked && isActive}
              anchor={plateLookAnchor}
              onFill={fillFromPlateLook}
            />
            {/* flex-basis 0: 札の長さで見出し条を広げない（空きに収まる分だけ・足りなければ札の中で省略） */}
            {rowSelectionSummary && <div className="flex min-w-0 flex-[1_1_0%]"><SlipRowSelectionChip summary={rowSelectionSummary} /></div>}
            {cellSel.summary && !rowSelectionSummary && <div className="flex min-w-0 flex-[1_1_0%]"><SlipCellSelectionChip summary={cellSel.summary} /></div>}
            {/* 手機の初期行数。卓上は ☰ の「表示」（裁定 240）だが、手機では ☰ の「表示」を出さないので元の場所に残す（Codex 査読 #1429）。
                原生の select にしない（大王 11-01）—— ☰ と同じ 3/5/7 の釦。ロック中・保存中は押せない */}
            <div data-testid="slip-default-rows-mobile" role="group" aria-label={t('slip.items.defaultRows')}
              className="md:hidden ml-auto inline-flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
              <span aria-hidden="true">{t('slip.items.defaultRows')}</span>
              {[3, 5, 7].map(count => (
                <button key={count} type="button" aria-pressed={defaultItemRows === count}
                  data-testid={`slip-default-rows-mobile-${count}`}
                  disabled={isLocked || tab.saving} onClick={() => setDefaultItemRows(count)}
                  className="h-9 min-w-[40px] rounded-md border border-black/10 dark:border-white/15 bg-transparent text-sm font-semibold text-gray-900 dark:text-gray-100 aria-pressed:border-[#0071e3] aria-pressed:bg-[#0071e3] aria-pressed:text-white dark:aria-pressed:border-[#8eb6ff] dark:aria-pressed:bg-[#8eb6ff] dark:aria-pressed:text-gray-900 disabled:opacity-50">
                  {count}
                </button>
              ))}
            </div>
        <div data-trace-region="actions" className="entry-form__toolbar flex flex-wrap md:flex-nowrap items-center gap-2 md:gap-4 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 px-3 md:px-4 py-[var(--slip-topbar-py)] shadow-sm shrink-0">
          {/* 伝票番号の席。新しい配置（右栏）では交易条の右端へ移る（整頁稿 7iEpvux・裁定 287〔仮番〕の第 2 便）。
              🔴 移った後も空の div を先頭に残す —— index.css が「この見出し条の 1 番目／2 番目の子」で字号を当てているので、
              抜くと ✂ の帯が 1 番目に繰り上がって伝票番号用の字号を被る */}
          {wideRail ? <div hidden data-slot="slipno-moved" /> : slipNoSeat}
          {/* 拆単 B2: 切り離した枚のまとまり。普通の伝票では何も描かない。ここの空きへ入れるので高さも他の物の位置も変えない（111） */}
          <SlipSplitBand tabId={tabId} live={counterLiveSession} timedOut={splitTimedOut} onRetry={() => void retrySplitHandoff()} />
          {/* 右の釦の席。4 つとも常に席を取る（出入りしない・裁定 111） */}
          <div className="entry-form__toolbar-actions ml-auto hidden md:flex items-center gap-2 shrink-0">
            {/* 🔴 「明細を iPad へ送る」は明細の右上（大王 2026-09-27 問答卡）。受付後の札も、受付が無い間の空き席も同じ外寸（10-24・111） */}
            {counterSession ? (
              <PushDetailsButton
                session={counterLiveSession && counterLiveSession.id === counterSession.id ? counterLiveSession : null}
                gate={counterPushGate}
                revision={currentDetailsRevision}
                onPush={pushCounterDetails}
                preparingPrint={autoPreparing}
                onWithdraw={withdrawCounterDetailsHere}
                active={isActive}
              />
            ) : tab.slipType !== 'SALE' && savedReceiptRevision ? (
              <SavedDetailsReceiptBadge receipt={savedDetailsReceipt} confirmed={savedReceiptConfirmed} />
            ) : (
              <PushDetailsPlaceholder asButton={wideRail} />
            )}
            {/* ✂ 伝票を分ける（D 草稿 EP2A9fwL2tYjRLNu5r7bSK・大王 10-26）。外寸 122px 固定・常駐 —— 押せない理由は title（裁定 111: 出入りで隣を動かさない） */}
            {/* 10-30 分け台: 押すと大きい窓を開く。分けた後も同じ釦（外寸 122px のまま字だけ「✂ 分けた N 枚」）で分け直す・元に戻す */}
            <button type="button" data-testid="slip-split-toggle"
              disabled={!!splitBlock || itemsLocked}
              title={splitBlock ? t(`slip.split.block.${splitBlock}`) : tab.split ? t('slip.split.activeTitle') : t('slip.split.title')}
              aria-pressed={!!tab.split}
              onClick={() => setSplitBoardOpen(true)}
              className={`w-[122px] shrink-0 whitespace-nowrap rounded-md border px-2 py-0.5 !text-sm font-bold disabled:opacity-40 ${tab.split ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-line text-content hover:border-blue-400 hover:text-blue-600'}`}>
              {tab.split ? t('slip.split.buttonActive', { n: splitParts }) : t('slip.split.button')}
            </button>
            {/* 🔴 「＋ 行を追加」は常にここ（大王 2026-09-27 10:3x「7 行以后可以持续往下」「我还要往下拉才有」）。
                出せない間（7 行未満）・分けている間も外寸を残して見えなくする（✂・ゴミを動かさない・裁定 111）。
                「第 8 行から続き伝票」の一言は釦の title へ移した（表の 8 行目には元から区切りの線がある） */}
            {continuation.offersAddRow ? (
              <button type="button" onClick={addItemRowAndFocus} disabled={itemsLocked || !!tab.split} aria-hidden={tab.split ? true : undefined} data-testid="slip-add-item-row"
                title={t('slip.continuation.addRowHint')}
                className={`${ADD_ROW_BOX} rounded-md border border-blue-600 bg-blue-600 px-3 py-0.5 !text-sm font-bold text-white shadow-sm hover:bg-blue-700 disabled:opacity-40 ${tab.split ? 'invisible' : ''}`}>
                {t('slip.continuation.addRow')}
              </button>
            ) : (
              <span aria-hidden="true" data-testid="slip-add-item-row-slot" className={`${ADD_ROW_BOX} invisible`} />
            )}
            {/* 「＋ ゴミ」（裁定 151〔仮番〕: 買取だけ・販売は外寸を残して見えない）。読み込み中（undefined の保存済み伝票）は押させない */}
            <GomiAddButton visible={offSlipAllowed(tab.slipType)} disabled={!gomiAddable} onAdd={appendGomi} outline={wideRail} />
          </div>
        </div>

          </div>
          {/* 🔴 秤台条の置き場（裁定 238〔仮番〕）。大秤 ON の間だけ ScaleEntryLayer が中へ描く。OFF の間は空で高さ 0 ＝今の画面のまま */}
          {!wideRail && <div ref={setScaleBandHost} data-testid="scale-band-host" className="entry-form__scale-band-host [&:not(:empty)]:px-4 [&:not(:empty)]:py-1.5" />}
          {/* 整単税別: PC は上の交易条の空槽。手機（交易条なし）はここに出す。旧混在の伝票はどちらでもここに黄色の帯。
              見出しの行（折り返さない）の外へ出した —— 中に置くと w-full の帯が席を押し潰す */}
          {isSaleSlip && (!tradeStripTop || saleTaxState === 'MIXED') && <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-sm" data-sale-price-tax-toolbar>
            {!tradeStripTop && <SaleWholeTaxToggle state={saleTaxState} legacyInternal={!modernSale} disabled={isLocked} onChange={switchWholeSaleTax} />}
            {modernSale && saleTaxState === 'MIXED' && <p role="status" data-sale-tax-legacy-mixed data-no-jump="initial"
              className="w-full rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
              {t('slip.sale.priceTax.legacyMixed')}</p>}
          </div>}
          {/* Mobile: card view */}
          {isMobile && (
            <div className="entry-form__mobile-lines p-2 space-y-2 flex-1 min-h-0 md:hidden">
              <div className="mobile-entry-overview">
                <span>{t('slip.items.productCount', { count: tab.items.filter(it => it.productName).length })} / 7</span>
                <button type="button" onClick={() => formRootRef.current?.querySelector('.entry-form__settlement')?.scrollIntoView({ block: 'start', behavior: 'auto' })}>
                  ¥{tab.totalAmount.toLocaleString()} · {t('slip.mobile.review')}
                </button>
              </div>
              {tab.items.map((item: SlipFormItem, idx: number) => (
                <div key={idx} id={`mobile-item-${tabId}-${idx}`}>
                  <MobileSlipItemCard
                    item={item}
                    expanded={mobileEditingRow === idx}
                    onExpand={() => setMobileEditingRow(idx)}
                    index={idx}
                    active={isRowActive(idx, tab.items)}
                    isLocked={isLocked}
                    onUpdate={(i, updates) => updateItem(tabId, i, updates)}
                    onClear={(i) => { markNextChange('row-delete'); clearItemRow(tabId, i); }}
                    onOpenProductSelector={(i) => { if (guardEdit()) setProductSelector(tabId, i); }}
                    onProductNameInput={(i, v) => { if (guardEdit()) handleProductNameInput(i, v); }}
                    // 曖昧検索の候補は PC と同じ acSuggestions を共有する。母数・並び・件数を
                    // 別実装にすると、同じ文字を打っても PC と手機で違う物が出る
                    acSuggestions={acRow === idx ? acSuggestions : undefined}
                    onAcSelect={(p, i) => { if (guardEdit()) handleAcSelect(p, i); }}
                    onProductNameBlur={() => setAcRow(null)}
                    detailOpen={mobileDetailOpen}
                    onToggleDetail={() => setMobileDetailOpen(o => !o)}
                    onRequestDetailOpen={() => setMobileDetailOpen(true)}
                    productUnit={entryUnits[idx]}
                    salePriceRefs={isSaleSlip ? (salePriceRefs ?? new Map()) : null}
                    priceTaxEditable={modernSale} taxRate={slipTaxRate}
                    guardEdit={guardEdit}
                    isSaleSlip={isSaleSlip}
                  />
                </div>
              ))}
            </div>
          )}
          {/* Desktop: table view */}
          {!isMobile && splitBoardOpen && !splitBlock && (() => {
            const base = tab.split?.base ?? tab.items;
            const announceSplitResign = (resign: SplitResignOutcome) => {
              if (resign === 'reopened') toast.info(t('slip.split.resignStarted'));
              if (resign === 'failed') toast.error(t('slip.split.resignFailed'), { duration: 10000 });
            };
            return (
              <SlipSplitBoard base={base} initialPlan={tab.split ? upgradeTabSplit(tab.split).plan : newSplitPlan(base)}
                applyFiveYenRounding={tab.slipType !== 'SALE'} gomiTotal={offSlipTotal(tab.offSlipCharges)} originalPayment={(tab.paymentMethod ?? 'CASH') as PaymentMethod}
                header={[tab.savedSlipNo ? `No.${tab.savedSlipNo}` : '', tab.plateNo, tab.customerName].filter(Boolean).join('・')}
                resplit={!!tab.split}
                onConfirm={plan => {
                  setSplitBoardOpen(false);
                  void confirmSplitPlan(tabId, tab.split, plan).then(({ born, resign }) => {
                    if (born > 0) toast.success(t('slip.split.detached', { n: born }));
                    announceSplitResign(resign);
                  });
                }}
                onRevert={() => { setSplitBoardOpen(false); void revertSplitPlan(tabId).then(announceSplitResign); }}
                onClose={() => setSplitBoardOpen(false)} />
            );
          })()}
          {/* 分けた後の表は見せるだけ（各枚の区切りは続き伝票の線）。直すのは分け台から —— inert で打てない・外寸は同じ（111） */}
          <div ref={tableScrollRef} inert={!!tab.split} className={`entry-form__table-scroll overflow-x-auto overflow-y-auto flex-1 min-h-0 ${isMobile ? 'hidden' : ''}`}>
            {/* ③ 会社名義の車（大王 2026-10-27・D 草稿 FQuHo5zih33sREg6eHfPhN）。明細表の上端に浮く: 高さ 0 の sticky の中の absolute なので
                表は 1px も動かない（111）。判断は `companyVehicleState` */}
            {/* 裁定 96・D 稿 ④。会社の車の条と同じ浮き層（表は 1px も動かない・111）。判断は `accountSwapFace`。
                印刷後は「提示の行」が無いので、説明の小札だけここへ浮かせる */}
            {tab.accountSwapMemo && accountSwapView.show === 'bar' && (
              <div className="pointer-events-none sticky left-0 top-0 z-30 h-0">
                <AccountSwapBar memo={tab.accountSwapMemo} busy={accountSwapBusy} onSwap={() => void handleAccountSwap()}
                  onClose={() => setAccountSwapMarks(m => ({ dismissed: tab.accountSwapMemo!.version, reopened: m.reopened === tab.accountSwapMemo!.version ? null : m.reopened }))} />
              </div>
            )}
            {tab.accountSwapMemo && accountSwapView.show === 'chip' && isLocked && (
              <div className="pointer-events-none sticky left-0 top-0 z-30 h-0">
                <div className="absolute right-3 top-1"><AccountSwapChip memo={tab.accountSwapMemo} busy={false} /></div>
              </div>
            )}
            {vehicleBar === 'bar' && liveOwner && plateOwnerQ && (
              <div className="pointer-events-none sticky left-0 top-0 z-30 h-0">
                <CompanyVehicleBar busy={vehicleBarBusy} companyName={liveOwner.name}
                  plateText={`${plateOwnerQ.plateNo} ${plateOwnerQ.region} ${plateOwnerQ.plateClass} ${plateOwnerQ.kana}`}
                  onAsDriver={() => void handleVehicleAsDriver()}
                  onAsIndividual={() => setVehicleBarMarks(m => ({ ...m, declined: vehicleBarKey, reopened: null }))}
                  onClose={() => setVehicleBarMarks(m => ({ ...m, dismissed: vehicleBarKey, reopened: null }))} />
              </div>
            )}
            {/* h-full: 大画面で余った縦空間を tbody の 7 行が均等に分け合う
                （thead は内容高のまま、内容が溢れる低視口では自然高+内部スクロール）
                table-fixed: 列幅は th の指定値で固定。auto layout だと長い表頭を持つ
                ダスト列が余剰幅を吸って数字列が潰れる（8888 が 888 に見える回帰）。
                幅の予算は utils/slipItemColumns.ts が一括管理 — th を変えるならそちらも。
                min-w 未満の視口は親の overflow-x-auto へ逃がす（切り捨てより可読）。 */}
            {/* Event delegation records focus origin only; the table is not a keyboard control. The click only helps a mouse that missed an input (keyboard users already Tab into it). */}
            {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/click-events-have-key-events */}
            <table ref={tableRef} className={`entry-form__table w-full ${lockedRows ? 'h-auto' : 'h-full'} table-fixed text-base border-collapse`} style={{ minWidth: financialColumnWidths.tableMinWidth, ['--entry-pin-amount-right' as string]: `${pinnedRightPx('amount', colW)}px` }}
              onFocusCapture={event => {
                cellSel.handlers.onFocusCapture(event);
              }}
              onMouseDownCapture={cellSel.handlers.onMouseDownCapture}
              onMouseOver={cellSel.handlers.onMouseOver}
              onKeyDownCapture={event => {
                cellSel.handlers.onKeyDownCapture(event);
                priceFocusFromTabRef.current = event.key === 'Tab' && !event.defaultPrevented
                  && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229;
              }}
              onPointerDownCapture={() => { priceFocusFromTabRef.current = false; }}
              // 格の入力欄の外（上下のすき間）を押したら、その格の入力欄へ（/evolve 段 2・判断は utils/slipCellClickFocus.ts）
              onClick={event => {
                const input = cellClickFocusTarget(event.target, event.clientX, event);
                if (input) focusCellInput(input);
              }}
              // Consume the intent after the target's focus handler, even when Tab lands on another control.
              onFocus={() => { priceFocusFromTabRef.current = false; }}
              onBlur={event => {
                if (!event.currentTarget.contains(event.relatedTarget)) priceFocusFromTabRef.current = false;
              }}
            >
              <thead>
                <tr className="border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/50">
                  <th style={{ width: colW.rowNo }} className="text-center text-xs font-semibold text-content-tertiary px-1 py-[var(--slip-sec-py)]">#</th>
                  {/* 品名も固定幅（全列固定 = table-fixed が余剰を比例配分する）。
                      幅は utils/slipItemColumns.ts の予算書が正本 — ここだけ変えない */}
                  <th style={{ width: productNameGuaranteedWidth(entryFontPx) }} className="text-left text-xs font-semibold text-gray-500 dark:text-gray-400 px-2 py-[var(--slip-sec-py)]">{t('slip.items.col.productName')}</th>
                  <th className="text-right text-xs font-semibold text-gray-500 dark:text-gray-400 px-2 py-[var(--slip-sec-py)]" style={{ width: colW.grossWeight }}>{grossColumnLabel}{tableUnit && <span className="text-content-tertiary ml-0.5 break-words">{tableUnit}</span>}</th>
                  <th className="text-right text-xs font-semibold text-gray-500 dark:text-gray-400 px-2 py-[var(--slip-sec-py)]" style={{ width: colW.emptyWeight }}>{t('slip.items.col.tareWeight')}{tableUnit && <span className="text-content-tertiary ml-0.5 break-words">{tableUnit}</span>}</th>
                  {/* ダストは「率を入れる欄」と「kg を出す欄」で 2 列使っていた。
                      同じ 1 つのことに 2 列を割く必要はないので 1 列にまとめ、
                      入れた率のすぐ隣に引かれる kg が出るようにした。
                      率が保存値で kg は派生（総重量を打ち直せば kg が追随する）— この関係は不変。 */}
                  <th className="text-right text-xs font-semibold text-gray-500 dark:text-gray-400 px-2 py-[var(--slip-sec-py)]" style={{ width: colW.dust }}>
                    {t('slip.items.col.dust')}<span className="text-content-tertiary ml-0.5 break-words">{withEntryUnit(t('slip.items.col.dustSub'), tableUnit ?? '').trim()}</span>
                  </th>
                  <th className="text-right text-xs font-semibold text-gray-500 dark:text-gray-400 px-2 py-[var(--slip-sec-py)]" style={{ width: colW.weightDeduction }}>{t('slip.items.col.weightDeduction')}{tableUnit && <span className="text-content-tertiary ml-0.5 break-words">{tableUnit}</span>}</th>
                  <th className="text-right text-xs font-semibold text-content-secondary px-2 py-[var(--slip-sec-py)]" style={{ width: colW.netWeight }}>{t('slip.items.col.netWeight')}{tableUnit && <span className="text-content-tertiary ml-0.5 break-words">{tableUnit}</span>}</th>
                  {/* 単価の建て方は取引区分で違う（V25 で販売を外税化）。
                      仕入=税込単価・販売=税抜単価。同じ「¥/kg」に見えて意味が違うので、
                      どちらで打っているかを列見出しで名乗る（大王の指摘 2026-08-08）。
                      税額の計算自体は前から分岐済み（SlipTaxCalculator） — 表示だけが黙っていた。 */}
                  <th className="text-right text-xs font-semibold text-gray-500 dark:text-gray-400 px-2 py-[var(--slip-sec-py)]" style={{ width: financialColumnWidths.unitPrice }}>
                    {t('slip.items.col.unitPrice')}<span className="text-content-tertiary ml-0.5 break-words">¥{tableUnit ? `/${tableUnit}` : ''}</span>
                    <span className="ml-0.5 text-content-tertiary">
                      {!modernSale ? t('slip.items.taxIncluded') : saleTaxState === 'MIXED' ? t('slip.sale.priceTax.rowBasis')
                        : t(saleTaxState === 'INCL' ? 'slip.sale.priceTax.incl' : 'slip.sale.priceTax.excl')}
                    </span>
                  </th>
                  {/* 金額と行末の「消す」は右へ釘付け（大王 11-08 問答卡「金额钉在右边」・utils/slipPinnedColumns.ts）。地と影は index.css の [data-pin] */}
                  <th data-pin="amount" className="text-right text-xs font-semibold text-blue-600 dark:text-blue-400 px-2 py-[var(--slip-sec-py)]" style={{ width: financialColumnWidths.amount }}>{t('slip.items.col.amount')}<span className="text-content-tertiary ml-0.5">¥</span></th>
                  <th data-pin="clear" style={{ width: colW.clear }} />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700/50">
                {tab.items.map((item: SlipFormItem, idx: number) => {
                  // 閲覧モード（ロック中）は初期行数ぶんだけ出す（実データが多ければその最後の行まで）。行高は普通のまま
                  if (lockedRows && idx >= lockedRows.rowCount) return null;
                  const active = isRowActive(idx, tab.items);
                  const unit = entryUnits[idx];
                  const compactUnit = compactEntryUnit(unit);
                  const unitSuffix = (hasValue: boolean, price = false) => (
                    <span title={price ? `¥/${unit}` : unit} className={compactUnit
                      ? `absolute right-1.5 top-1/2 -translate-y-1/2 text-xs text-content-tertiary pointer-events-none font-medium transition-opacity ${hasValue && active ? 'group-hover/cell:opacity-0 group-focus-within/cell:opacity-0' : ''}`
                      : 'block max-w-full break-words text-right text-xs leading-tight mt-0.5 text-content-tertiary'}>
                      {price ? '/' : ''}{unit}
                    </span>
                  );
                  // カードの pointer-events-none はマウスしか止めない — Tab キーは通ってしまい、
                  // ロック済み伝票でも明細セルへフォーカスが入れた（RemarkDropdown が同型の
                  // 問題を既に指摘している）。入力そのものを disabled にして鍵盤側も塞ぐ
                  // 外場の端末がこの行を入力中なら閉じる（札を押せば開く）。判断は utils/fieldLiveRows.ts
                  const live = fieldRowLive(tab.fieldWork, item.clientItemKey, fieldNow);
                  const cellDisabled = !active || itemsLocked || live.busy;
                  // 外場へ戻してから外場が変えた欄（黄色の地＋「外場が変更」・印刷／戻すを取り消すで消える）
                  const returnFace = fieldReturnFaceOf(tab, item.clientItemKey);
                  const hasData = !!(item.productName || item.grossWeight || item.emptyWeight || item.dustRate || item.unitPrice);
                  // 二回以上来た伝票の「第 N 回」（画面だけ・印刷にも快照にも出ない・大王 10-24 ③／12-05 回数＝来た回数）
                  const roundTag = rowRoundTag(item, tab);
                  const hasAmount = !!(item.amount && parseFloat(item.amount) !== 0);
                  const hasDust = !!(item.dustDeduction && parseFloat(item.dustDeduction) !== 0);
                  const canClearDust = !cellDisabled && !!(item.dustRate || hasDust);
                  const hasNet = !!(item.netWeight && parseFloat(item.netWeight) !== 0);
                  // 皮重 > 総重量なら計算上の正味は負（calculation.ts は 0 に鉗制して表示する）。
                  // 画面は 0kg/¥0 で無傷に見えるのに、保存時に後端 400「正味重量が負です」で
                  // 初めて弾かれる — 直すべき行がその場で分かるよう行内で即時に言う（L-05）。
                  const netNegative = hasNegativeRawNet(item) && !truckAwaitingGross(item);
                  // 単価の無い行は伝票に入らない —— 灰色にして、合計の横の注記と対にする
                  const unpriced = active && isUnpricedItem(item);
                  const dividerSeq = continuation.dividerAt.get(idx);
                  const subtotalSeq = continuation.subtotalAt.get(idx);
                  return (
                    <Fragment key={idx}>
                    {dividerSeq != null && (
                      <ContinuationDividerRow seq={dividerSeq} count={continuation.segments.length} />
                    )}
                    <tr
                      data-locked-empty={lockedRows && !itemRowHasInput(item) ? 'true' : undefined}
                      // まだ入れられない先の行（灰色）。皮肤の「去噪」（entry-skins.css）が番号と細い線だけにする —— 元のままは見た目を変えない
                      data-row-idle={!active ? 'true' : undefined}
                      className={`group relative transition-colors border-b border-line${roundTag && !roundTag.now ? ' entry-row--earlier-round' : ''} ${
                        !active
                          ? 'bg-gray-50/50 dark:bg-gray-900/30 opacity-50'
                          // ⚠️ 暗色の 900 番台を「明度が動かないから見えない」と判断して
                          //    明るい番台へ替えないこと。大面積の色は<b>輝度比では測れない</b>。
                          //    実測（2026-09-17、ΔE2000）: 明色 hover = 3.15 に対し
                          //    この blue-900/20 は <b>5.60</b>。輝度比は 1.016 と小さいが、
                          //    色差は明色より大きい＝ちゃんと見えている。
                          //    blue-500/10 に替えた版は ΔE 5.08 で<b>むしろ僅かに小さかった</b>ので戻した。
                          : unpriced
                            ? 'bg-gray-100 dark:bg-gray-800/60 text-content-tertiary [&_input]:!text-gray-500 dark:[&_input]:!text-gray-400 [&_input]:!bg-gray-50 dark:[&_input]:!bg-gray-800/40'
                            : 'bg-surface-card hover:bg-blue-50/60 dark:hover:bg-blue-900/20'
                      } ${hasData && active && !unpriced ? 'shadow-[inset_3px_0_0_#3b82f6]' : ''}`}
                      data-unpriced={unpriced ? 'true' : undefined}
                      data-field-busy={live.busy ? 'true' : undefined}
                      data-row-selected={selectedRowSet.has(idx) ? 'true' : undefined}
                      title={unpriced ? t('slip.note.unpricedRows', { count: '1' }) : undefined}
                    >
                      {/* 行番号 + コピーボタン */}
                      <td className="py-[var(--slip-cell-py)] text-center relative" style={{ width: '48px' }}>
                        <span
                          role="button"
                          tabIndex={-1} /* Tab の順路に 7 つ増やさない（マウスで選ぶ表示機能） */
                          aria-pressed={selectedRowSet.has(idx)}
                          title={t('slip.selection.pick')}
                          data-testid={`row-number-${idx}`}
                          onMouseDown={e => onRowNumberMouseDown(idx, e)}
                          onMouseEnter={e => onRowNumberMouseEnter(idx, e)}
                          className={`slip-row-number inline-block min-w-[24px] text-xs transition-colors duration-200 ${
                          hasData ? 'text-gray-700 dark:text-gray-300 font-medium' : 'text-content-tertiary'
                        }`}>{idx + 1}</span>
                        {roundTag && (
                          <span className={`entry-row__round-tag${roundTag.now ? ' entry-row__round-tag--now' : ''}`} data-testid={`row-round-tag-${idx}`} data-round-now={roundTag.now ? 'true' : undefined}>
                            {t('secondWeigh.rowTag', { n: roundTag.n })}
                            <small>{roundTag.now ? t('secondWeigh.rowTagNow') : roundTag.at}</small>
                          </span>
                        )}
                        {/* 貼り先の判定はハンドラと同じ isCopyTargetRow を使う —
                            ここだけ `!it.productName` に戻すと、貼り先が無いのにボタンが出る */}
                        {hasData && active && tab.items.some((it, i) => i > idx && isCopyTargetRow(it)) && (
                          <button
                            onClick={() => { if (guardEdit() && !fieldReturned) handleCopyProductToNext(idx); }}
                            disabled={itemsLocked}
                            className="absolute -right-1 top-1/2 -translate-y-1/2 w-5 h-5 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-colors duration-200 text-blue-400 hover:text-blue-600 hover:scale-125"
                            title={t('slip.items.copyToNextRow')}
                            tabIndex={-1}
                          >
                            <svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
                              <path d="M10 5a1 1 0 011 1v3h3a1 1 0 110 2h-3v3a1 1 0 11-2 0v-3H6a1 1 0 110-2h3V6a1 1 0 011-1z" />
                            </svg>
                          </button>
                        )}
                      </td>

                      {/* 品名 */}
                      <td className={`px-1 py-[var(--slip-cell-py)] ${fieldReturnCellClass(returnFace, 'product')}`} data-field-changed={live.changed.has('productName') ? t('ui.tab.fieldChanged') : undefined}>
                        <FieldReturnTag face={returnFace} cell="product" />
                        <div className="relative">
                        {/* 外場がこの行を入力中（D 草稿 v5 ⑧）。押すとこの PC で直せる —— 外場の租約が切れるのを待たせない（宁可错也不能挡营业） */}
                        {live.busy && (
                          <button type="button" data-field-busy-badge
                            onClick={() => item.clientItemKey && overrideFieldBusy(tabId, item.clientItemKey)}
                            title={t('ui.tab.fieldBusyTitle')}
                            className="field-busy-badge absolute right-12 top-1/2 -translate-y-1/2 z-[1] inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold whitespace-nowrap">
                            <i aria-hidden="true" className="field-busy-dot" />{t('ui.tab.fieldBusy')}
                          </button>
                        )}
                        {/* relative: クリアボタンを絶対配置にして幅を食わせないため（下の註） */}
                        {/* slip-cell-box: 枠と地色を持つ「入力欄の殻」。紙モードでまとめて消すための目印
                            （input と違って div なので、CSS 側で要素名では拾えない） */}
                        <div className={`slip-cell-box entry-product-field relative flex rounded border transition-colors duration-200 group/cell ${
                          active
                            ? 'bg-surface-input border-line hover:border-blue-300 focus-within:border-blue-500 focus-within:ring-1 focus-within:ring-blue-200'
                            : 'bg-surface-alt border-line'
                        }`}>
                          <input
                            type="text"
                            data-row={idx}
                            data-col={0}
                            data-entry-row={idx}
                            data-entry-field="productName"
                            {...(idx === 0 ? { 'data-tour': 'product-name' } : {})}
                            onKeyDown={handleCellKeyDown}
                            value={item.productName}
                            title={item.productName || undefined}
                            onChange={(e) => { if (guardEdit()) handleProductNameInput(idx, e.target.value); }}
                            onFocus={(e) => {
                              // タブを戻した時の焦点の復元では品名の候補を開かない（大王 2026-11-22・utils/quietFocus.ts）
                              if (item.productName?.trim() && !isQuietFocus(e.currentTarget)) setAcRow(idx);
                            }}
                            onBlur={() => setTimeout(() => setAcRow(r => r === idx ? null : r), 150)}
                            className={`flex-1 px-1 py-[var(--slip-input-py)] text-base font-semibold min-w-0 outline-none bg-transparent ${
                              active
                                ? 'text-content'
                                : 'text-content-tertiary cursor-not-allowed'
                            } ${hasData ? 'font-medium text-content' : ''} ${isFieldRowWithoutName(item) ? 'placeholder:text-red-600 dark:placeholder:text-red-400 placeholder:font-semibold' : ''}`}
                            disabled={cellDisabled}
                            // 外場が重量だけ送った行（裁定 141）は品名欄そのものに赤い「品名未入力」—— 場所を取らない（111）
                            placeholder={isFieldRowWithoutName(item) ? t('slip.items.fieldProductMissing') : idx === productHintRow ? t('slip.items.productNamePlaceholder') : ''}
                            data-field-product-missing={isFieldRowWithoutName(item) ? '' : undefined}
                            autoComplete="off"
                          />
                          {item.productName && !cellDisabled && (
                            <button
                              onMouseDown={(e) => { e.preventDefault(); if (guardEdit()) { updateItem(tabId, idx, { productName: '', dustRate: '', unitPrice: '' }); setAcRow(null); } }}
                              /* 絶対配置 — 品名が入っている行だけ 24px を横取りしていた（= 長い品名ほど
                                 表示幅が減るという逆立ち）。ホバー時だけ現れる補助ボタンに常時の
                                 幅予算を割かない。right-7 は右隣の一覧ボタン(w-7)を避ける位置。
                                 丸い塗りつぶしなので、長い品名の末尾に重なっても読みは潰れない。 */
                              className="entry-product-clear shrink-0 self-center w-5 h-5 flex items-center justify-center rounded bg-transparent text-content-tertiary hover:text-content hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors outline-none focus:ring-0 focus-visible:ring-0 opacity-0 group-hover/cell:opacity-100 group-focus-within/cell:opacity-100"
                              title={t('slip.items.clearProductName')}
                              tabIndex={-1}
                            >
                              <svg className="w-3 h-3" viewBox="0 0 20 20" fill="currentColor">
                                <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                              </svg>
                            </button>
                          )}
                          {(() => {
                            // 単位が kg 以外（V40: タイヤ=本 等）の品目は、重量欄の見出しが kg のままだと
                            // 「5本」を 5kg と誤読させる（L-04）。表頭は列幅予算があるので触らず、
                            // 行内の品名の右に単位チップを出す。
                            const u = item.productName ? unit : undefined;
                            return u && u !== 'kg' && compactUnit ? (
                              <span
                                title={t('slip.items.unitHelp', { unit: u })}
                                className="shrink-0 self-center mr-0.5 px-1 rounded text-xs font-bold bg-surface-alt text-content-secondary"
                              >
                                {u}
                              </span>
                            ) : null;
                          })()}
                          {/* 品名の「一覧を開く」釦（大王 2026-10-06 方案 A）: 20px の折れ線 chevron を 40×40 の角丸釦に。
                              平時は深い灰・悬停で薄青・一覧が開いている間は濃い薄青で 180° 回る。
                              🔴 tabIndex=-1 のまま（総司令 2026-10-06: 品名→総重量の Tab 経路を増やさない。キーボードは F2／矢印の原路径）。
                              見た目は index.css の .entry-product-open（行高が 3/5/7 行どれでも同じ大きさ・中央）。 */}
                          <button
                            type="button"
                            onClick={() => { if (guardEdit()) setProductSelector(tabId, idx); }}
                            className="entry-product-open"
                            title={t('slip.items.openProductSelector')}
                            aria-label={t('slip.items.openProductSelector')}
                            aria-haspopup="dialog"
                            aria-expanded={tab.showProductSelector === idx}
                            disabled={cellDisabled}
                            tabIndex={-1}
                            data-testid="slip-open-product-selector"
                            data-row-index={idx}
                          >
                            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M5 7.5l5 5 5-5" />
                            </svg>
                          </button>
                        </div>
                        {/* Portal avoids clipping by the worksheet; measured space determines direction. */}
                        {isActive && !isMobile && !isLocked && tab.showProductSelector === null && acRow === idx && acSuggestions.length > 0 && (
                          <AnchoredOverlay
                            getAnchor={() => tableRef.current?.querySelector<HTMLInputElement>(`input[data-row="${idx}"][data-col="0"]`) ?? null}
                            width={320}
                            maxHeight={256}
                            highlightedIndex={acHighlight}
                            onDismiss={() => setAcRow(null)}
                            className="rounded-lg border border-line bg-surface-card shadow-xl"
                          >
                            {acSuggestions.map((p, si) => (
                              <button
                                key={p.id}
                                data-overlay-index={si}
                                type="button"
                                onMouseDown={(e) => { e.preventDefault(); handleAcSelect(p, idx); }}
                                className={`w-full text-left px-3 py-2 flex items-center gap-2 text-base transition-colors border-b border-line last:border-0 ${
                                  si === acHighlight
                                    ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300'
                                    : 'text-content hover:bg-surface-hover'
                                }`}
                              >
                                <span
                                  role="button"
                                  tabIndex={0}
                                  title={favoriteIds.has(p.id) ? t('slip.items.unfavorite') : t('slip.items.favorite')}
                                  onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); handleAcToggleFav(p.id); }}
                                  className={`shrink-0 w-4 h-4 flex items-center justify-center cursor-pointer transition-transform hover:scale-125 ${
                                    favoriteIds.has(p.id) ? 'text-yellow-500' : 'text-content-tertiary opacity-30 hover:opacity-70'
                                  }`}
                                >
                                  <svg className="w-3.5 h-3.5" viewBox="0 0 20 20" fill="currentColor">
                                    <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                                  </svg>
                                </span>
                                <span className="font-medium flex-1 truncate">{p.name}</span>
                                {/* 販売伝票では買入単価を出さない（前回売値 or 未登録。L-02） */}
                                {isSaleSlip ? (
                                  <span className="text-xs text-content-tertiary shrink-0">
                                    {saleReferenceLabel(t, p, salePriceRefs)}
                                  </span>
                                ) : (
                                  <span className="text-xs text-content-tertiary shrink-0">¥{p.unitPrice}</span>
                                )}
                                {/* 売りは買取のダスト率を当てない。出すのは売りの控除 %（V177） */}
                                {(isSaleSlip ? p.saleDeductionRate ?? 0 : p.dustRate) > 0 && (
                                  <span className="text-xs text-content-tertiary shrink-0">{isSaleSlip ? p.saleDeductionRate : p.dustRate}%</span>
                                )}
                              </button>
                            ))}
                            <div className="px-3 py-1.5 text-xs text-content-tertiary border-t border-line bg-gray-50 dark:bg-gray-900/50">
                              {t('slip.items.acHint')}
                            </div>
                          </AnchoredOverlay>
                        )}
                        </div>
                      </td>

                      {/* 総重量 */}
                      <td className={`px-1 py-[var(--slip-cell-py)] ${fieldReturnCellClass(returnFace, 'gross')}`} data-field-changed={live.changed.has('grossWeight') ? t('ui.tab.fieldChanged') : undefined}>
                        <FieldReturnTag face={returnFace} cell="gross" />
                        <div className="relative group/cell">
                          <input
                            type="text"
                            inputMode="decimal"
                            data-row={idx}
                            data-col={1}
                            data-entry-row={idx}
                            data-entry-field="grossWeight"
                            aria-label={`${unit === 'kg' ? t('ui.slip.item.grossWeight') : `${t('slip.mobile.quantity')} (${unit})`} ${idx + 1}`}
                            aria-invalid={netNegative || undefined}
                            {...(idx === 0 ? { 'data-tour': 'gross-weight' } : {})}
                            onKeyDown={handleCellKeyDown}
                            value={item.grossWeight}
                            onChange={(e) => { if (guardEdit()) updateItem(tabId, idx, { grossWeight: filterWeight(e.target.value) }); }}
                            onBlur={() => { const n = normalizeWeightBlur(item.grossWeight); if (n !== item.grossWeight) updateItem(tabId, idx, { grossWeight: n }); }}
                            className={`w-full border rounded px-2 py-[var(--slip-input-py)] pr-6 text-right text-base font-semibold transition-colors duration-200 outline-none ${
                              active
                                ? 'border-line hover:border-blue-300 focus:border-blue-500 focus:ring-1 focus:ring-blue-200 bg-surface-input text-content'
                                : 'bg-surface-alt cursor-not-allowed border-line'
                            }`}
                            placeholder="0.0"
                            disabled={cellDisabled}
                          />
                          {item.grossWeight && !cellDisabled && (
                            <CellClearButton onClear={() => { if (guardEdit()) updateItem(tabId, idx, { grossWeight: '' }); }} />
                          )}
                          {/* サフィックスはクリアボタンと同じ 28px の帯を共有する。
                              ホバー中だけ退いて席を譲るので、padding は常に pr-7 のまま
                              （値の有無で padding を動かすのが桁切れの病根だった）。 */}
                          {unitSuffix(!!item.grossWeight)}
                        </div>
                      </td>

                      {/* 皮重 */}
                      <td className={`px-1 py-[var(--slip-cell-py)] ${fieldReturnCellClass(returnFace, 'tare')}`} data-field-changed={live.changed.has('emptyWeight') ? t('ui.tab.fieldChanged') : undefined}>
                        <FieldReturnTag face={returnFace} cell="tare" />
                        <div className="relative group/cell">
                          <input
                            type="text"
                            inputMode="decimal"
                            data-row={idx}
                            data-col={2}
                            data-entry-row={idx}
                            data-entry-field="emptyWeight"
                            aria-label={`${withEntryUnit(t('ui.slip.item.tareWeight'), unit)} ${idx + 1}`}
                            aria-invalid={netNegative || undefined}
                            {...(idx === 0 ? { 'data-tour': 'empty-weight' } : {})}
                            onKeyDown={handleCellKeyDown}
                            value={item.emptyWeight}
                            onChange={(e) => { if (guardEdit()) updateItem(tabId, idx, { emptyWeight: filterWeight(e.target.value) }); }}
                            onBlur={() => { const n = normalizeWeightBlur(item.emptyWeight); if (n !== item.emptyWeight) updateItem(tabId, idx, { emptyWeight: n }); }}
                            className={`w-full border rounded px-2 py-[var(--slip-input-py)] pr-6 text-right text-base font-semibold transition-colors duration-200 outline-none ${
                              active
                                ? 'border-line hover:border-blue-300 focus:border-blue-500 focus:ring-1 focus:ring-blue-200 bg-surface-input text-content'
                                : 'bg-surface-alt cursor-not-allowed border-line'
                            }`}
                            placeholder="0.0"
                            disabled={cellDisabled}
                          />
                          {item.emptyWeight && !cellDisabled && (
                            <CellClearButton onClear={() => { if (guardEdit()) updateItem(tabId, idx, { emptyWeight: '' }); }} />
                          )}
                          {unitSuffix(!!item.emptyWeight)}
                        </div>
                      </td>

                      {/* ダスト — 率の入力と、そこから引かれる kg を 1 セルに並べる。
                          かつては 2 列に分かれていて、率を入れた結果を隣の列まで目で運ぶ必要があった。
                          さらに率の欄は値が入ると padding-right が 36px に変わる作りで（ホバー時だけ
                          現れるクリアボタンのための余白）、幅 64px の列で数字に残るのは約 20px。
                          2 桁入れると画面には縦棒しか出ないという回帰が起きていた。
                          直したのは「padding が値の有無で動くこと」— クリアボタン自体は
                          サフィックスと同じ帯に絶対配置で同居している（CellClearButton の註を参照）。 */}
                      <td className={`relative px-1 py-[var(--slip-cell-py)] ${fieldReturnCellClass(returnFace, 'dust')}`} data-field-changed={live.changed.has('dustRate') ? t('ui.tab.fieldChanged') : undefined}>
                        <FieldReturnTag face={returnFace} cell="dust" />
                        {/* 売りの控除とダストの二重引き（大王 2026-10-24）: 欄の下端に重ねる札。行高も隣も動かさない（裁定 111）・保存も印刷も止めない */}
                        {isSaleDoubleDeduction(item, tab.slipType) && (
                          <span role="status" data-testid={`sale-double-deduction-${idx}`}
                            className="pointer-events-none absolute bottom-0 right-1.5 z-[1] whitespace-nowrap text-[11px] font-bold leading-none text-[#b25000] dark:text-amber-300">
                            {t('slip.items.saleDoubleDeduction')}
                          </span>
                        )}
                        {/* group/cell はセル全体 — 1 セルに率と kg の 2 入力があるので、
                            どちらにホバーしても両方のクリアボタンが出る */}
                        <div className="relative flex items-center gap-1 pr-6 group/cell">
                          {/* 逆算した率は小数4桁まで。単位は表頭へ置き、入力の全桁を確保する。 */}
                          <div className="entry-form__dust-rate relative w-[76px] shrink-0">
                            {/* 空欄は「未指定」ではなく 0%。placeholder でそれを画面から読めるようにする */}
                            <input
                              type="text"
                              inputMode="numeric"
                              data-row={idx}
                              data-col={3}
                              data-entry-row={idx}
                              data-entry-field="dustRate"
                              aria-label={t('slip.items.dustRateTooltip')}
                              {...(idx === 0 ? { 'data-tour': 'dust-rate' } : {})}
                              onKeyDown={handleCellKeyDown}
                              value={dustRateDraft?.idx === idx ? dustRateDraft.value : formatDustRateDisplay(item.dustRate)}
                              onFocus={() => setDustRateDraft({ idx, value: item.dustRate })}
                              onBlur={() => setDustRateDraft(null)}
                              onChange={(e) => {
                                if (!guardEdit()) return;
                                const next = filterDustRate(e.target.value);
                                setDustRateDraft({ idx, value: next });
                                updateItem(tabId, idx, { dustRate: next });
                              }}
                              className={`w-full border rounded pl-0.5 pr-4 py-[var(--slip-input-py)] text-right text-base font-semibold transition-colors duration-200 outline-none ${
                                active
                                  ? 'border-line hover:border-blue-300 focus:border-blue-500 focus:ring-1 focus:ring-blue-200 bg-surface-input text-content'
                                  : 'bg-surface-alt cursor-not-allowed border-line'
                              }`}
                              placeholder="0"
                              title={t('slip.items.dustRateTooltip')}
                              disabled={cellDisabled}
                            />
                            {/* 数字の後ろに単位（大王 10-09: 4 → 4%）。入力中は消して数字を読みやすく */}
                            {item.dustRate && dustRateDraft?.idx !== idx && (
                              <span data-testid="dust-rate-unit" aria-hidden="true" className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-xs font-medium text-content-tertiary">%</span>
                            )}
                          </div>
                          {/* kg 側も入力できる。率と kg のどちらから入れてもよい
                              （現場は「これは 50kg くらい泥」と重さで見当をつけることがある）。
                              入力すると率へ逆算する — 保存されるのは率のままなので、
                              総重量を打ち直せば kg が追随する関係は保たれる。 */}
                          <div className="relative flex-1 min-w-0">
                            <input
                            type="text"
                            inputMode="decimal"
                            // 主経路（Enter で 品名→総重量→単価）には載せない。ここは
                            // 「率ではなく重さで見当をつける時だけ使う」低頻度の入口で、
                            // 60〜70 枚打つ高頻度の流れに 1 駅足すと全体が遅くなる。
                            // data-row/col も付けない — 付けると handleCellKeyDown の
                            // 座標系に割り込んで主経路の行き先がずれる。
                            // Enter は「確定して重量引へ」だけ面倒を見る（何も起きないと詰む）。
                            data-entry-row={idx}
                            data-entry-field="dustDeduction"
                            onKeyDown={(e) => {
                              if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
                              if (e.key !== 'Enter') return;
                              e.preventDefault();
                              e.currentTarget.blur();
                              const next = tableRef.current?.querySelector<HTMLInputElement>(
                                `input[data-row="${idx}"][data-col="4"]`
                              );
                              if (next && !next.disabled) { next.focus(); next.select(); }
                            }}
                            value={dustKgDraft?.idx === idx
                              ? dustKgDraft.value
                              : (hasDust ? formatRowKg(item.dustDeduction) : '')}
                            onFocus={() => setDustKgDraft({
                              idx,
                              value: hasDust ? String(parseFloat(item.dustDeduction)) : '',
                            })}
                            onChange={(e) => {
                              if (!guardEdit()) return;
                              setDustKgDraft({ idx, value: filterWeight(e.target.value) });
                            }}
                            onBlur={() => {
                              const draft = dustKgDraft;
                              setDustKgDraft(null);
                              if (draft && draft.idx === idx && guardEdit()) {
                                commitDustKgDraft(idx, draft.value);
                              }
                            }}
                            placeholder="---"
                            title={withEntryUnit(t('slip.items.dustKgTooltip'), unit)}
                            aria-label={withEntryUnit(t('slip.items.dustKgTooltip'), unit)}
                            disabled={cellDisabled}
                            className={`w-full h-[var(--slip-input-h)] border rounded pl-1 pr-6 text-right text-base transition-colors duration-300 outline-none whitespace-nowrap ${
                              active
                                ? `${hasDust ? 'slip-calc-field font-semibold' : 'bg-surface-input text-content'} border-line hover:border-blue-300 focus:border-blue-500 focus:ring-1 focus:ring-blue-200`
                                : 'bg-surface-alt cursor-not-allowed border-line text-content-tertiary'
                            }`}
                          />
                            {/* 重さの単位は常に kg（大王 10-09: 4.4 → 4.4kg）。入力中は消す */}
                            {hasDust && dustKgDraft?.idx !== idx && (
                              <span data-testid="dust-kg-unit" aria-hidden="true" className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-xs font-medium text-content-tertiary">kg</span>
                            )}
                          </div>
                          {/* 率とkgは同じ控除の2表現なので、共通のクリアを数字の外へ置く。 */}
                          {canClearDust && (
                            <CellClearButton onClear={() => { if (guardEdit()) updateItem(tabId, idx, { dustRate: '' }); }} />
                          )}
                        </div>
                      </td>

                      {/* 重量引 */}
                      <td className={`px-1 py-[var(--slip-cell-py)] ${fieldReturnCellClass(returnFace, 'deduction')}`} data-field-changed={live.changed.has('weightDeduction') ? t('ui.tab.fieldChanged') : undefined}>
                        <FieldReturnTag face={returnFace} cell="deduction" />
                        <div className="relative group/cell">
                          <input
                            type="text"
                            inputMode="decimal"
                            data-row={idx}
                            data-col={4}
                            data-entry-row={idx}
                            data-entry-field="weightDeduction"
                            aria-label={`${withEntryUnit(t('ui.slip.item.weightDeduction'), unit)} ${idx + 1}`}
                            {...(idx === 0 ? { 'data-tour': 'weight-deduction' } : {})}
                            onKeyDown={handleCellKeyDown}
                            value={item.weightDeduction}
                            onChange={(e) => { if (guardEdit()) updateItem(tabId, idx, { weightDeduction: filterWeight(e.target.value), weightDeductionEdited: true }); }}
                            onBlur={() => { const n = normalizeWeightBlur(item.weightDeduction); if (n !== item.weightDeduction) updateItem(tabId, idx, { weightDeduction: n }); }}
                            className={`w-full border rounded px-2 py-[var(--slip-input-py)] pr-6 text-right text-base font-semibold transition-colors duration-200 outline-none ${
                              active
                                ? 'border-line hover:border-blue-300 focus:border-blue-500 focus:ring-1 focus:ring-blue-200 bg-surface-input text-content'
                                : 'bg-surface-alt cursor-not-allowed border-line'
                            }`}
                            placeholder="0.0"
                            disabled={cellDisabled}
                          />
                          {item.weightDeduction && !cellDisabled && (
                            <CellClearButton onClear={() => { if (guardEdit()) updateItem(tabId, idx, { weightDeduction: '', weightDeductionEdited: true }); }} />
                          )}
                          {unitSuffix(!!item.weightDeduction)}
                        </div>
                      </td>

                      {/* 正味重量（計算セル）。列内セル選択（Q-26）の対象: 入力欄と同じ焦点/選択の仕組みへ乗せる */}
                      <td className={`px-1 py-[var(--slip-cell-py)] outline-none ${fieldReturnCellClass(returnFace, 'net')}`} data-sel-row={idx} data-sel-col="4.5" tabIndex={-1}>
                        <FieldReturnTag face={returnFace} cell="net" />
                        <div
                          title={netNegative ? t('slip.mobile.invalidWeight') : undefined}
                          /* 長い単位（「梱包ケース」等）は折り返させたいので高さを内容に委ねる。
                             ⚠️ ただし height:'auto' と書くと<b>行いっぱいに伸ばす CSS を
                             インラインで打ち消して</b>しまい、その行の正味欄だけ 34px と
                             半人前に見える（2026-09-16 の指摘と同じ形）。min-height:100% なら
                             「行いっぱい、足りなければ内容ぶん伸びる」の両方が成り立つ。 */
                          style={compactUnit ? undefined : { minHeight: '100%', whiteSpace: 'normal', overflowWrap: 'anywhere' }}
                          className={`slip-cell-box h-[var(--slip-input-h)] flex items-center justify-end rounded pl-1 pr-2.5 transition-colors duration-300 whitespace-nowrap ${
                          netNegative
                            ? 'bg-red-500/10 border border-red-500/40 text-red-600 dark:text-red-400'
                            : hasNet
                              ? 'slip-calc-field font-bold'
                              : 'bg-surface-alt text-content-tertiary'
                        }`}>
                          <span className="text-base">
                            {netNegative
                              ? <span className="text-xs font-bold leading-tight">{t('slip.mobile.invalidWeightShort')}</span>
                              : hasNet
                                ? <>{formatRowKg(item.netWeight)}<span className={`text-xs opacity-60 ${compactUnit ? 'ml-0.5' : 'block'}`}>{unit}</span></>
                                : <span className="text-xs">---</span>
                            }
                          </span>
                        </div>
                      </td>

                      {/* 単価 */}
                      <td className={`px-1 py-[var(--slip-cell-py)] ${fieldReturnCellClass(returnFace, 'price')}`}>
                        <FieldReturnTag face={returnFace} cell="price" />
                        <div className={modernSale ? 'entry-price-cell' : undefined}>
                        <div className={`relative group/cell ${modernSale ? 'entry-price-input' : ''}`}>
                          <input
                            type="text"
                            inputMode="numeric"
                            data-row={idx}
                            data-col={5}
                            data-entry-row={idx}
                            data-entry-field="unitPrice"
                            aria-label={`${withEntryUnit(t('ui.slip.item.unitPrice'), unit)} ${idx + 1}`}
                            onKeyDown={handleCellKeyDown}
                            value={editingPriceIdx === idx
                              ? item.unitPrice
                              : formatUnitPriceDisplay(item.unitPrice)}
                            // Native Tab may select before onFocus removes currency formatting.
                            // Restore only that keyboard selection; pointer and restored-caret focus stay native.
                            onFocus={event => {
                              const fromTab = priceFocusFromTabRef.current;
                              priceFocusFromTabRef.current = false;
                              const input = event.currentTarget;
                              flushSync(() => setEditingPriceIdx(idx));
                              if (fromTab && document.activeElement === input) input.select();
                            }}
                            onBlur={() => setEditingPriceIdx(null)}
                            onChange={(e) => {
                              if (!guardEdit()) return;
                              updateItem(tabId, idx, { unitPrice: filterUnitPrice(e.target.value) });
                            }}
                            className={`w-full border rounded px-2 py-[var(--slip-input-py)] pr-7 text-right text-base font-semibold transition-colors duration-200 outline-none ${
                              active
                                ? 'border-line hover:border-blue-300 focus:border-blue-500 focus:ring-1 focus:ring-blue-200 bg-surface-input text-content'
                                : 'bg-surface-alt cursor-not-allowed border-line'
                            }`}
                            placeholder="¥0"
                            disabled={cellDisabled}
                          />
                          {item.unitPrice && !cellDisabled && (
                            <CellClearButton onClear={() => { if (guardEdit()) updateItem(tabId, idx, { unitPrice: '' }); }} />
                          )}
                          {unitSuffix(!!item.unitPrice, true)}
                        </div>
                        {/* 行ごとの「抜/込」札は撤去（2026-10-05 整単化）。税込の伝票で単価が空のときだけ、前回の税抜単価の税込換算を添える */}
                        {modernSale && saleTaxState === 'INCL' && !item.unitPrice && salePriceRefs?.get(item.productName) != null
                          && <span className="mt-0.5 block text-xs text-content-secondary break-words" data-sale-previous-incl>
                            {t('slip.sale.priceTax.previousIncl', { price: salePriceRefs.get(item.productName)!.toLocaleString(),
                              incl: oppositeUnitPrice(salePriceRefs.get(item.productName)!, 'EXCL', slipTaxRate) })}</span>}
                        </div>
                      </td>

                      {/* 金額（入力すると単価を逆算。値自体は常に floor(正味×単価) の計算値）。右へ釘付け（th と同じ） */}
                      <td data-pin="amount" className="px-1 py-[var(--slip-cell-py)]">
                        <div className="relative group/cell">
                          <input
                          type="text"
                          inputMode="numeric"
                          data-row={idx}
                          data-col={6}
                          data-entry-row={idx}
                          data-entry-field="amount"
                          onKeyDown={handleCellKeyDown}
                          value={amountDraft?.idx === idx
                            ? amountDraft.value
                            : (hasAmount ? `¥${parseInt(item.amount).toLocaleString()}` : '')}
                          onFocus={() => setAmountDraft({
                            idx,
                            value: hasAmount ? String(parseInt(item.amount)) : '',
                            edited: false,
                          })}
                          onChange={(e) => {
                            if (!guardEdit()) return;
                            setAmountDraft({ idx, value: filterAmountInput(e.target.value), edited: true });
                          }}
                          onBlur={() => {
                            const draft = amountDraft;
                            setAmountDraft(null);
                            if (draft && draft.idx === idx && draft.edited && guardEdit()) {
                              commitAmountDraft(idx, draft.value);
                            }
                          }}
                          placeholder="---"
                          title={t('slip.items.amountTooltip')}
                          disabled={cellDisabled}
                          className={`w-full h-[var(--slip-input-h)] border rounded px-2 pr-7 text-right text-base font-bold transition-colors duration-200 outline-none whitespace-nowrap ${
                            active
                              ? `${hasAmount ? 'slip-amount-field' : 'bg-surface-input text-content'} border-line hover:border-blue-300 focus:border-blue-500 focus:ring-1 focus:ring-blue-200`
                              : 'bg-surface-alt cursor-not-allowed border-line text-content-tertiary'
                          }`}
                        />
                          {hasAmount && !cellDisabled && (
                            <CellClearButton onClear={() => { if (guardEdit()) updateItem(tabId, idx, { amount: '', unitPrice: '' }); }} />
                          )}
                        </div>
                      </td>

                      {/* 削除ボタン（右端へ釘付け） */}
                      <td data-pin="clear" className="px-1 py-[var(--slip-cell-py)]">
                        <div className="w-7 h-[var(--slip-input-h)] flex items-center justify-center">
                          
                            {/* 外場が入力中の行は札を押すまで消させない（消すと外場の読取が戻らない）。判断は utils/fieldLiveRows.ts */}
                            <button
                              onClick={() => {
                                if (!fieldRowClearable(itemsLocked, live) || !guardEdit()) return;
                                markNextChange('row-delete');
                                clearItemRow(tabId, idx);
                              }}
                              disabled={!fieldRowClearable(itemsLocked, live)}
                              className="w-6 h-6 flex items-center justify-center rounded-full text-content-tertiary hover:text-white hover:bg-red-500 transition-colors duration-200 opacity-0 group-hover:opacity-100 active:scale-90"
                              title={t('ui.common.clear')}
                            >
                              <svg className="w-3 h-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2">
                                <path d="M3 3l6 6M9 3l-6 6" />
                              </svg>
                            </button>
                        </div>
                      </td>
                    </tr>
                    {subtotalSeq != null && (
                      <ContinuationSubtotalRow seq={subtotalSeq} count={continuation.segments.length}
                        rows={continuation.segments[subtotalSeq - 1].count}
                        amount={continuation.segmentAmounts[subtotalSeq - 1]} />
                    )}
                    </Fragment>
                  );
                })}
                {/* 閲覧モードで実データが初期行数に満たないとき、足りない分の空行（普通の行高・10 列ぶん）。
                    列数はこの表の <th> の数（変えたらここも）。 */}
                {lockedRows && Array.from({ length: lockedRows.padCount }, (_, k) => (
                  <tr key={`locked-pad-${k}`} data-testid="locked-pad-row" aria-hidden="true">
                    <td colSpan={10} style={{ height: 'calc(var(--slip-input-h) + 2 * var(--slip-cell-py))' }} />
                  </tr>
                ))}
                {gomiSlotFace !== 'none' && <OffSlipSlotRow hint={gomiSlotFace === 'slot-hint'} />}
                {offSlipAllowed(tab.slipType) && (
                  <OffSlipChargeRows lines={tab.offSlipCharges ?? []} locked={itemsLocked} onChange={setOffSlipCharges}
                    cutLine={gomiPaperCutLine(submittableRowIndexes(tab.items).length, ROWS_PER_SLIP)} focusRequest={gomiFocus} />
                )}
              </tbody>
              {/* 新しい配置だけ: 最後の行「合計」（総重量・正味・金額）。表の下に貼り付き、行がスクロールしても常に見える。
                  列数はこの表の <th> の数（変えたらここも）。上限超過の赤字は重量計の格と同じ規則（作廃には出さない） */}
              {railTotals && (
                <tfoot className="entry-form__total-row" data-testid="entry-total-row">
                  <tr>
                    <td colSpan={2} className="entry-form__total-label">
                      {t('slip.items.totalRow')}<span className="entry-form__total-count" data-testid="entry-total-count">{t('slip.items.totalRows', { count: filledItemCount })}</span>
                    </td>
                    {/* 字の大きさは字数で決める（data-len・entry-compact.css）—— 列からはみ出させない。
                        どの数にも列の見出しと同じ名前（上の小さい字）。記号は格の左の内側（罫線の上には置かない・式が成り立たないときは出さない） */}
                    {([
                      ['gross', 'entry-total-gross', grossColumnLabel, false],
                      ['tare', 'entry-total-tare', t('slip.items.col.tareWeight'), true],
                      ['dust', 'entry-total-dust', t('slip.items.totalCap.dust'), true],
                      ['weightDeduction', 'entry-total-weight-deduction', t('slip.items.col.weightDeduction'), true],
                    ] as const).map(([key, testId, cap, sub]) => {
                      const cell = railTotals[key];
                      const op = key === 'gross' ? null : railTotals.ops[key];
                      return (
                        <td key={key} className={`entry-form__total-num${sub ? ' entry-form__total-sub' : ''}`} data-testid={testId}
                          data-len={cell.text.length} data-zero={cell.zero ? '' : undefined} title={`${cap} ${cell.text}`}>
                          {op && <i aria-hidden className="entry-form__total-op" data-op={op}>−</i>}
                          <span className="entry-form__total-cap">{cap}{tableUnit && <small>{tableUnit}</small>}</span>
                          <span className="entry-form__total-value">{cell.text}</span>
                        </td>
                      );
                    })}
                    {weightOverflow && visualState !== 'void' ? (
                      <td className="entry-form__total-num entry-form__total-warn" data-weight-overflow="" title={t('slip.footer.weightOverflow')}>
                        <span className="entry-form__total-cap">{t('slip.items.col.netWeight')}{tableUnit && <small>{tableUnit}</small>}</span>
                        <span className="entry-form__total-value">{t('slip.footer.weightOverflow')}</span>
                      </td>
                    ) : (
                      <td className="entry-form__total-num" data-testid="entry-total-net" data-len={railTotals.net.text.length}
                        data-zero={railTotals.net.zero ? '' : undefined} aria-label={quantityTotalLabel} title={`${t('slip.items.col.netWeight')} ${railTotals.net.text}`}>
                        {railTotals.ops.net && <i aria-hidden className="entry-form__total-op" data-op={railTotals.ops.net}>=</i>}
                        <span className="entry-form__total-cap">{t('slip.items.col.netWeight')}{tableUnit && <small>{tableUnit}</small>}</span>
                        <span className="entry-form__total-value">{railTotals.net.text}</span>
                      </td>
                    )}
                    <td />
                    <td data-pin="amount" className="entry-form__total-num entry-form__total-amount" data-testid="entry-total-amount"
                      data-zero={railTotals.amount.zero ? '' : undefined}
                      data-digits={String(Math.trunc(railTotals.amount.value)).length /* 負号も 1 字に数える（¥-9,404,910 が 6px 切れた） */}>
                      <span className="entry-form__total-cap">{t('slip.items.col.amount')}</span>
                      <span className="entry-form__total-value">¥{railTotals.amount.value.toLocaleString()}</span>
                    </td>
                    <td data-pin="clear" />
                  </tr>
                </tfoot>
              )}
            </table>
            {continuation.showsFooter && <ContinuationFooter
              onAddRow={addItemRowAndFocus}
              disabled={itemsLocked}
              count={continuation.segments.length}
              total={continuation.segmentAmounts.reduce((a, b) => a + b, 0)} />}
          </div>
        </div>
          {/* ===== 合計フッター（確認した金額の隣で、この伝票を処理する） ===== */}
          <div data-trace-region="totals" data-print-cue={!wideRail && printCueKind === 'waiting' ? (printCueAuto ? 'auto' : 'waiting') : undefined}
            className="entry-form__settlement shrink-0 slip-section-totals overflow-visible border-t border-gray-200 dark:border-gray-700 bg-gray-50/80 dark:bg-gray-900/40 rounded-b-xl">
            <div className={`entry-form__preferences flex flex-col md:flex-row md:items-stretch ${isLocked ? 'slip-paper' : ''}`}>
              {/* ── 備考セクション（残り全幅・ただし 230px は必ず確保） ── */}
              {/* gap-3 → gap-x-4 gap-y-2 + flex-wrap: 支払方法の注記が伸びても備考欄を潰さない */}
              <div className="entry-form__remarks flex-1 min-w-0 px-4 py-[var(--slip-totals-py)] flex flex-col justify-center gap-[var(--slip-note-gap)] md:border-r border-gray-200 dark:border-gray-700">
                {/* ── 行1: 備考 — 入力欄と同じ行に条件表示の要素を置かない。
                       開票ルール徽章は行2の右端（固定高の行内）に退避した:
                       ここに置くと金額入力の一打ごとに ▼ ボタンが左右へ跳ねる ── */}
                <div className="flex items-center gap-x-4 min-w-0">
                  <span className="text-[10px] font-bold text-indigo-400 dark:text-indigo-300 uppercase tracking-widest whitespace-nowrap shrink-0">{t('slip.footer.remarks')}</span>
                  <div className="flex-1 min-w-0">
                    <RemarkDropdown
                      value={tab.remarks}
                      onChange={(v) => updateField(tabId, 'remarks', v)}
                      disabled={isLocked}
                      dropUp
                    />
                  </div>
                </div>
                {/* 開票ルールと扣税の注記。取引区分・支払方法は顧客入力の上部に常設する。 */}
                <div className="entry-form__payment-options flex flex-wrap items-center gap-x-3 gap-y-1">
                  {/* 開票ルール徽章 — ボタンと同じ固定高の行内・右端。min-w-0+truncate で
                      幅が足りない時は縮むだけで折返しを誘発しない（出現しても高さ不変） */}
                  {(triggeredRules.length > 0 || deductionFace) && (
                    <div className="flex items-center gap-1.5 ml-auto min-w-0">
                      {triggeredRules.map(rule => (
                        <span key={rule.id} className="text-[10px] font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700/50 px-2 py-0.5 rounded-md truncate">
                          {rule.actionDescription}
                        </span>
                      ))}
                      {/* 情報未提供の差し引き（扣税・裁定 46-2）。格子の第2列の右端 ——
                          ここは高さの決まった行なので、出ても行が増えない（一屏契約を壊さない） */}
                      {deductionFace && (
                        <SlipDeductionChip
                          face={deductionFace}
                          reason={tab.notProvidedReason}
                          note={tab.notProvidedNote}
                          onChange={patch => setDeduction(tabId, patch)}
                        />
                      )}
                    </div>
                  )}
                </div>
                {/* ── 行3: 注記 — 高さ固定の常駐行。内容が入れ替わっても行の出現/消滅で
                       上のボタンや備考が上下しない（1 行に収まる 1 件だけを出す） ── */}
                {(() => {
                  // 印紙代を最優先で出す。かつては合計欄の上に浮く赤いバブルだったが、
                  // 絶対配置(bottom-full)で明細の最終行に必ず重なり、7 行目の単価・金額を
                  // 覆い隠していた(大王の指摘 2026-08-08)。バブルの幅は明細の最右3列と
                  // ほぼ同じなので、位置をずらしても別の行を隠すだけ。カードは
                  // overflow-hidden なので下へも逃がせない —「浮かせる」表現自体をやめ、
                  // 高さの決まったこの常駐行に同居させる(行が増えないので一屏契約も無傷)。
                  //
                  // ⚠️ 判断は utils/slipNoteRow.ts の純関数が持つ。ここに直書きしていたとき、
                  //    **ロック状態を一度も見ていなかった** — 作廃した伝票を開くと
                  //    「印紙代 ¥200 を徴収してください」と赤太字で指示していた
                  //    （取り消した取引への集金指示。現場が従うと実害）。
                  //    条件を足すときは純関数側へ。ここへ戻すとテストが守れなくなる。
                  const note = resolveSlipNote({
                    amountWarning,
                    totalAmount: tab.totalAmount,
                    slipType: tab.slipType,
                    paymentMethod: tab.paymentMethod,
                    customerId: tab.customerId,
                    visualState,
                    // 5円未満切捨が起きたかの判定材料。**ストアと同じ 1 つの実装**から取る
                    itemAmountSum: sumItemAmounts(tab.items),
                    // 情報未提供の差し引き（扣税）。🔴 totalAmount は既に引いた後なので、
                    //    5円切捨の突き合わせ相手（引く前の合計）も一緒に渡す
                    deductionAmount: tab.deductionAmount,
                    deductionRate: tab.deductionRate,
                    taxAmount: tab.taxAmount,
                    totalBeforeDeduction: tab.totalBeforeDeduction,
                    payLaterDueDate: isPayLater(tab.paymentMethod)
                      ? (tab.payLaterDueDate ?? defaultPayLaterDueDate(tab.transactionDate ?? jstToday())) : null,
                    unpricedCount: countUnpricedItems(tab.items),
                  }, t);
                  // 保存前の対比行（第 4 条〔仮番〕）はこの常駐行の右端に同居させる（行を足さない＝底部条の高さは不変・裁定 111）。
                  // 幅が足りなければ対比の方から「…」に縮む（赤い注記を先に守る）。全文は title。
                  // 1400px 以上の一行配置では order-entry.css が対比に自分の列（重量計の左）を与える —— 赤い注記が出ても対比は動かない
                  return (
                    <div
                      data-note-urgent={isUrgentSlipNote(note) ? '' : undefined}
                      className={`entry-form__note min-h-[var(--slip-note-h)] text-[10px] leading-[var(--slip-note-h)] flex items-baseline gap-3 overflow-hidden whitespace-nowrap ${note ? note.cls : ''}`}
                    >
                      <span className="entry-form__note-text min-w-0 truncate" style={{ flex: '0 1 auto' }} title={note ? note.text : undefined}>{note ? `${note.icon} ${note.text}` : ' '}</span>
                      {scaleCompare && (
                        <span
                          data-scale-compare={scaleCompare.tone}
                          title={`${scaleCompare.text}\n${t('slip.scaleCompare.title')}`}
                          className={`ml-auto min-w-0 truncate tabular-nums font-normal ${scaleCompare.tone === 'diff' ? 'text-amber-700 dark:text-amber-300 font-semibold' : 'text-content-tertiary'}`}
                          style={{ flex: '0 1000 auto' }}
                        >
                          {scaleCompare.text}
                        </span>
                      )}
                    </div>
                  );
                })()}
              </div>

              {!wideRail && weightBlock}

            </div>
            {!wideRail && checkoutBlock}
          </div>
          </div>
          {/* 🔴 右栏（大王 2026-11-18 問答卡: D 稿 UxChLyCjfkcAqjBqm2xNsx A 版＋整頁稿 7iEpvuxrtmiNj5WNkxea5B）。
              新しい配置を選んだ人で、視口 1813px 以上（菜单「固定」なら +176）だけ、大秤・重量計・金額・操作の釦を右の 1 本にまとめる（窄い画面は今のまま・判断は utils/orderLayout と utils/entryRail）。
              中身は下の底部条と同じ部品そのもの（置き場が変わるだけ・計算／保存／印刷は触らない）。
              大秤 OFF でも同じ高さの灰色の札で席を取る（裁定 111: OFF/ON で下の金額・釦を動かさない） */}
          {wideRail && (
            <aside ref={railRef} className="entry-form__rail" data-trace-region="rail" data-testid="entry-rail" data-rail-tier={railTier}
              data-print-cue={printCueKind === 'waiting' ? (printCueAuto ? 'auto' : 'waiting') : undefined}>
              <div className="entry-form__rail-scale" data-slip-weighing={railSlipWeighing ? '' : undefined}>
                {/* 鎖定した伝票は同じ格・同じ高さで「この伝票の計量」（Q2「甲」）。大秤の宿主は消さずに隠す（戻したとき繋ぎ直さない） */}
                {railSlipWeighing && (
                  <RailSlipWeighing weighing={railSlipWeighing} mode={scalePhase === 'rest' ? 'rest' : 'locked'} small={scaleSmall}
                    onWake={() => wakeScale('button')} takeIds={slipTakeIds(tab.items)} />
                )}
                {truckScaleOn ? (
                  <div ref={setScaleBandHost} data-testid="scale-band-host" className="entry-form__scale-band-host" />
                ) : !railSlipWeighing && (
                  <div className="entry-form__rail-scale-off" data-testid="rail-scale-off">
                    <span className="entry-form__rail-scale-title">{t('scale.truck')}</span>
                    <span className="entry-form__rail-scale-dash" aria-hidden="true">—</span>
                    <span className="entry-form__rail-scale-note">{t('scale.railOff')}</span>
                  </div>
                )}
              </div>
              {railCheckout}
            </aside>
          )}
        </div>

        {/* 商品セレクターモーダル */}
        {tab.showProductSelector !== null && (
          <ProductSelector
            products={products}
            onSelect={handleProductSelectorSelect}
            onClose={() => {
              const row = tab.showProductSelector;
              setProductSelector(tabId, null);
              if (loggedInOperatorId) loadFavorites(loggedInOperatorId);
              requestAnimationFrame(() => {
                if (row == null || useSlipTabStore.getState().activeTabId !== tabId) return;
                const target = isMobile
                  ? formRootRef.current?.querySelector<HTMLInputElement>(`[data-mobile-editor="${row}"] input`)
                  : tableRef.current?.querySelector<HTMLInputElement>(`input[data-row="${row}"][data-col="0"]`);
                target?.focus({ preventScroll: true });
                setAcRow(null);
              });
            }}
            operatorId={loggedInOperatorId ?? operatorObj?.id}
            onPriceUpdate={onPriceUpdate}
            onProductsChanged={onProductsChanged}
            salePriceRefs={isSaleSlip ? (salePriceRefs ?? new Map()) : null}
            traceKey={pcTraceKey(tabId, tab?.createdAt)}
          />
        )}
        </div>
      </div>

      {/* PDF印刷方式 — SlipPrintPreview不要、iframe経由でPDFを直接印刷 */}


      {/* 印刷成功確認ダイアログ（承認図 A02・見た目は PrintResultDialog。3 つの操作の中身はここのハンドラのまま） */}
      {showCurrentPrintConfirmation && (
        <PrintResultDialog
          scoped
          ariaLabel={t('slip.printConfirm.aria')}
          title={t('slip.printConfirm.title')}
          slipType={tab?.slipType}
          slipStatus={tab?.slipStatus}
          slipNo={tab?.savedSlipNo}
          customerName={tab?.customerName}
          paymentMethod={tab?.paymentMethod}
          totalAmount={stampTotal}
          saleBreakdown={printResultSaleBreakdown}
          offSlipCharges={tab?.offSlipCharges}
          requireClick={!!currentPrintUncertain}
          statusLine={currentMarkRetry
            ? t('slip.print.markRetry.status', { reason: currentMarkRetry.reason })
            : currentPrintUncertain
            ? t('slip.print.uncertain.status') + (currentPrintUncertain.detail ? ` (${currentPrintUncertain.detail})` : '')
            : printTransport === 'agent' ? t('slip.print.agentAccepted') : undefined}
          labels={{
            retry: t(currentPrintUncertain ? 'slip.print.uncertain.retry' : 'slip.printConfirm.retry'),
            success: t(currentMarkRetry ? 'slip.print.markRetry.success' : 'slip.printConfirm.success'), skip: t('slip.printConfirm.skip'),
            browser: t('slip.print.browserRetry'),
          }}
          onRetry={() => { void handlePrintConfirmFail('agent'); }}
          onBrowserPrint={printTransport === 'agent' || currentPrintUncertain ? () => { void handlePrintConfirmFail('browser'); } : undefined}
          onSuccess={handlePrintConfirmWithActions}
          onSkip={handlePrintConfirmSkip}
          footnote={t('slip.printConfirm.note')}
        />
      )}


      {/* この取引の写真（V73）。保存後にその場で撮れる —— 現場で撮れないと
          「後で履歴から探して足す」になり、実際には誰も足さない */}
      {photoDialogOpen && tab.savedSlipId && (
        <div
          role="presentation"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPhotoDialogOpen(false)}
        >
          <div
            role="presentation"
            className="bg-surface-card rounded-2xl shadow-xl w-full md:w-[420px] max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-line">
              <span className="text-sm font-semibold text-content-heading">
                {t('slip.photo.dialogTitle', { number: tab.savedSlipNo ?? '' })}
              </span>
              <button
                onClick={() => setPhotoDialogOpen(false)}
                aria-label={t('common.close')}
                className="w-11 h-11 rounded-lg text-content-tertiary hover:bg-surface-hover flex items-center justify-center text-xl"
              >
                &times;
              </button>
            </div>
            <div className="p-4">
              <SlipPhotoPanel
                slipId={tab.savedSlipId}
                slipStatus={tab.slipStatus}
                operatorRole={loggedInRole}
                onCountChange={setPhotoCount}
                compact
              />
            </div>
          </div>
        </div>
      )}

      {/* 記録確認ダイアログ */}
      {payLaterDialogNo != null && isActive && (
        <PayLaterPayDialog
          scoped
          slipNo={payLaterDialogNo}
          onClose={() => setPayLaterDialogNo(null)}
          onPaid={(row) => {
            // 支払った＝出納帳へ入った（記入ダイアログの onConfirmed と同じ扱い）
            if (row.status === 'PAID') setSlipStatus(tabId, 'LEDGER_CONFIRMED');
          }}
        />
      )}
      {ledgerConfirmSlip && isActive && (
        <LedgerConfirmDialog
          scoped
          slipId={ledgerConfirmSlip.id}
          slipNo={ledgerConfirmSlip.no}
          totalAmount={stampTotal}
          slipType={tab?.slipType}
          slipStatus={tab?.slipStatus}
          paymentMethod={tab?.paymentMethod}
          group={ledgerConfirmSlip.group}
          offSlipCharges={tab?.offSlipCharges}
          groupTotal={ledgerConfirmSlip.groupTotal}
          onClose={() => {
            const slip = ledgerConfirmSlip;
            setLedgerConfirmSlip(null);
            // 記入が成立していれば待ちは消える。「あとで」なら残して、小標から開き直せる
            const done = useSlipTabStore.getState().tabs.find(x => x.id === tabId)?.slipStatus === 'LEDGER_CONFIRMED';
            setDeferredConfirm(done ? null : { kind: 'ledger', slip });
          }}
          onConfirmed={(ids) => {
            if (ids.includes(ledgerConfirmSlip.id)) setSlipStatus(tabId, 'LEDGER_CONFIRMED');
            for (const g of ledgerConfirmSlip.group ?? []) {
              if (g.seq > 1 && ids.includes(g.id)) setContinuationStatus(tabId, g.id, 'LEDGER_CONFIRMED');
            }
          }}
        />
      )}
      {saleRecordConfirmSlip && isActive && (
        <SaleRecordConfirmDialog
          scoped
          slipId={saleRecordConfirmSlip.id}
          slipNo={saleRecordConfirmSlip.no}
          group={saleRecordConfirmSlip.group}
          onClose={() => {
            const slip = saleRecordConfirmSlip;
            setSaleRecordConfirmSlip(null);
            const done = useSlipTabStore.getState().tabs.find(x => x.id === tabId)?.saleRecordState === 'confirmed';
            setDeferredConfirm(done ? null : { kind: 'sale', slip });
          }}
          onConfirmed={handleSaleRecordConfirmed}
        />
      )}

      {/* 確認ダイアログ（window.confirm 代替） */}
      {confirmDialog && (
        <div ref={identityConfirmRef}><ConfirmDialog
          open={true}
          title={confirmDialog.title}
          message={confirmDialog.message}
          variant="warning"
          confirmText={confirmDialog.confirmText ?? t('ui.common.continue')}
          cancelText={confirmDialog.cancelText ?? t('ui.common.cancel')}
          onConfirm={confirmDialog.onConfirm}
          onCancel={() => setConfirmDialog(null)}
          dontAskAgainLabel={confirmDialog.dontAskAgainLabel}
          onDontAskAgain={confirmDialog.onDontAskAgain}
        /></div>
      )}

      {/* 編集解除確認ダイアログ */}
      <ConfirmDialog
        open={passNext != null}
        title={t('counter.confirm.passNextAsk')}
        message={t('counter.confirm.passNextBody')}
        variant="warning"
        confirmText={t('counter.confirm.passNextYes')}
        cancelText={t('counter.confirm.closeNo')}
        busy={passNextBusy}
        onCancel={() => { if (!passNextBusy) setPassNext(null); }}
        onConfirm={() => {
          const pending = passNext;
          if (!pending || passNextBusy) return;
          setPassNextBusy(true);
          void closeCounterIpad(pending.residentSessionId)
            .then(() => { setPassNext(null); return pending.retry(); })
            .catch(() => { toast.error(t('counter.confirm.closeFailed')); })
            .finally(() => setPassNextBusy(false));
        }}
      />
      <ConfirmDialog
        open={cancelPrintConfirmOpen}
        title={t('slip.dialog.backToEditTitle')}
        message={getEditReturnMessage(tab)}
        variant="warning"
        confirmText={t('slip.action.backToEdit')}
        cancelText={t('ui.common.cancel')}
        onConfirm={handleCancelPrint}
        onCancel={() => setCancelPrintConfirmOpen(false)}
      />

      {/* 取引取消（作廃）確認ダイアログ */}
      <ConfirmDialog
        open={voidConfirmOpen}
        title={t('slip.action.voidTransaction')}
        message={t('slip.dialog.voidMessage')}
        variant="error"
        confirmText={t('slip.dialog.voidConfirm')}
        cancelText={t('slip.dialog.voidCancel')}
        onConfirm={handleVoidSlip}
        onCancel={() => setVoidConfirmOpen(false)}
      />

      {/* 取引区分（仕入/販売）の誤選択を止める大字大確認 */}
      <SlipTypeConfirmDialog
        open={!!slipTypeConfirm}
        copy={slipTypeConfirm?.copy ?? null}
        onConfirm={() => slipTypeConfirm?.onConfirm()}
        onCancel={() => setSlipTypeConfirm(null)}
        dontAskAgainLabel={slipTypeConfirm?.mode === 'switch' ? t('slip.typeGuard.switchDontAskAgain') : undefined}
        onDontAskAgain={slipTypeConfirm?.mode === 'switch' ? () => useLayoutStore.getState().setSkipSlipTypeSwitchConfirm(true) : undefined}
      />

      {/* 国税庁で法人を探す（新規顧客の登録番号欄・顧客名ラベルの番号ボタンの両方から開く）。
          このページには document レベルの Escape ハンドラが無いので、
          picker（ui/Modal）の Escape が奥の何かを一緒に閉じる心配は無い
          （明細セルと顧客検索の Escape はどちらも要素の onKeyDown で、
          焦点が picker の中にある間は発火しない）。 */}
      {invoicePickerOpen && (
        <InvoiceRegistrationPicker
          initialName={tab.customerName || ''}
          homeAddress={tab.customerAddress || tab.transactionAddress}
          currentValue={
            (tab.customerId ? tab.customerInvoiceRegistration : tab.pendingInvoiceRegistration) || undefined
          }
          onClose={() => setInvoicePickerOpen(false)}
          onClear={handleInvoiceClear}
          onPick={(registrationNumber, meta) => handleInvoicePick(registrationNumber, customerPatchFromPick(meta).name, meta.verification)}
        />
      )}
    </div>
  );
}
