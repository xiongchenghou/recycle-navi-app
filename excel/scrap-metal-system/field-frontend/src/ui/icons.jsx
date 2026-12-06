// Stroke icons lifted from the C artboards (docs/design/c-ios-drafts). All decorative: aria-hidden.
const Icon = ({ size, width = 2.2, children, ...props }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>{children}</svg>;

export const LockIcon = ({ size = 18 }) => <Icon size={size}><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 018 0v2.5"/></Icon>;
export const TrashIcon = ({ size = 16 }) => <Icon size={size}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></Icon>;
export const SendIcon = ({ size = 22 }) => <Icon size={size} width={2.3}><path d="M21 3L10.5 13.5"/><path d="M21 3l-6.5 18-4-7.5L3 9.5z"/></Icon>;
export const CloseIcon = ({ size = 18 }) => <Icon size={size} width={2.6}><path d="M6 6l12 12M18 6L6 18"/></Icon>;
export const ChevronRight = ({ size = 16 }) => <Icon size={size} width={2.6}><path d="M9 5l7 7-7 7"/></Icon>;
export const ChevronDown = ({ size = 16 }) => <Icon size={size} width={2.6}><path d="M5 9l7 7 7-7"/></Icon>;
export const ChevronUp = ({ size = 16 }) => <Icon size={size} width={2.6}><path d="M5 15l7-7 7 7"/></Icon>;
export const CalendarIcon = ({ size = 16 }) => <Icon size={size} width={2}><rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></Icon>;
export const PlusCircleIcon = ({ size = 20 }) => <Icon size={size} width={2.3}><circle cx="12" cy="12" r="8.5"/><path d="M12 8.5v7M8.5 12h7"/></Icon>;
export const PlusIcon = ({ size = 22 }) => <Icon size={size} width={2.6}><path d="M12 5v14M5 12h14"/></Icon>;
export const CheckIcon = ({ size = 18 }) => <Icon size={size} width={2.8}><path d="M5 12.5l4.5 4.5L19 7.5"/></Icon>;
export const AddItemIcon = ({ size = 28 }) => <Icon size={size}><path d="M4 6h11M4 12h11M4 18h7M18 14v7M14.5 17.5h7"/></Icon>;
export const ScaleIcon = ({ size = 28 }) => <Icon size={size} width={2}><path d="M12 4v16M6 20h12M5 8h14"/><path d="M5 8l-2.5 6a2.5 2.5 0 005 0z"/><path d="M19 8l-2.5 6a2.5 2.5 0 005 0z"/></Icon>;
export const HistoryIcon = ({ size = 28 }) => <Icon size={size} width={2}><path d="M3.5 12a8.5 8.5 0 102.5-6"/><path d="M3.5 4v4.5H8"/><path d="M12 7.5V12l3 2"/></Icon>;
export const InfoIcon = ({ size = 18 }) => <Icon size={size}><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.4"/></Icon>;
export const AlertIcon = ({ size = 20 }) => <Icon size={size} width={2.3}><circle cx="12" cy="12" r="8.5"/><path d="M12 7.8v5M12 16.2v.1"/></Icon>;
export const CloudSlashIcon = ({ size = 22 }) => <Icon size={size} width={2.1}><path d="M7 18.5h10.5a4 4 0 00.6-7.95A6 6 0 006.7 9.1 4.7 4.7 0 007 18.5z"/><path d="M4 4l16 16"/></Icon>;
export const PersonIcon = ({ size = 16 }) => <Icon size={size} width={2}><circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0114 0"/></Icon>;
export const PencilIcon = ({ size = 20 }) => <Icon size={size}><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></Icon>;
export const PrinterIcon = ({ size = 20 }) => <Icon size={size} width={2.1}><path d="M7 9V3.5h10V9"/><rect x="3.5" y="9" width="17" height="8" rx="2"/><path d="M7 14h10v6.5H7z"/></Icon>;
export const ClockIcon = ({ size = 16 }) => <Icon size={size} width={2.6}><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></Icon>;
export const MoneyIcon = ({ size = 24 }) => <Icon size={size} width={2.1}><rect x="2.5" y="6" width="19" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.6"/><path d="M6 9.5v5M18 9.5v5"/></Icon>;
export const ListIcon = ({ size = 20 }) => <Icon size={size} width={2.4}><path d="M4 6h16M4 12h16M4 18h10"/></Icon>;
export const ScanIcon = ({ size = 16 }) => <Icon size={size} width={2.8}><path d="M4 8V5.5A1.5 1.5 0 015.5 4H8M16 4h2.5A1.5 1.5 0 0120 5.5V8M20 16v2.5a1.5 1.5 0 01-1.5 1.5H16M8 20H5.5A1.5 1.5 0 014 18.5V16"/><path d="M4 12h16"/></Icon>;
export const AvatarIcon = ({ size = 40 }) => <Icon size={size} width={1.8}><circle cx="12" cy="8.5" r="3.6"/><path d="M4.8 20c.8-3.6 3.6-5.6 7.2-5.6s6.4 2 7.2 5.6"/></Icon>;
export const BoxIcon = ({ size = 20, checked = false }) => <Icon size={size}><rect x="4" y="4" width="16" height="16" rx="3.5"/>{checked && <path d="M8 12.3l3 3 5-6"/>}</Icon>;
export const ArrowRightIcon = ({ size = 22 }) => <Icon size={size} width={2.6}><path d="M5 12h14M13 6l6 6-6 6"/></Icon>;
// 大秤 (S3-Big-Start / Sequence): the truck on the scale.
export const TruckIcon = ({ size = 28 }) => <Icon size={size} width={2.1}><path d="M3 16V7.5a1 1 0 011-1h9V16"/><path d="M13 10.5h4l3.5 3.5V16"/><circle cx="7.5" cy="18" r="1.9"/><circle cx="17" cy="18" r="1.9"/></Icon>;
export const UndoIcon = ({ size = 20 }) => <Icon size={size}><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 010 11H11"/></Icon>;
// Filled pause mark (H2-Quick: the half-done visit and its kept input — neutral, never a check).
export const PauseIcon = ({ size = 18 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5.5" y="4.5" width="4.8" height="15" rx="1.5"/><rect x="13.7" y="4.5" width="4.8" height="15" rx="1.5"/></svg>;
