import { useT } from '../Locale.jsx';
import { CapsuleButton } from './CapsuleButton.jsx';
import { NavLead } from './QuickReturn.jsx';

export function ChevronLeft() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>;
}

// Toolbar of every C screen: back capsule (left) · centred title (+ optional pill note) · right cluster.
// `back.plain` drops the chevron (キャンセル of the full-screen office entry, C-O3/O4).
// `lead` sits right of the back capsule (H2-Quick: 「＋ 新しい来場」 on the field work pages).
export function NavBar({ back, lead, title, subtitle, right }) {
  const t = useT();
  const backButton = back && <CapsuleButton variant="plain" icon={back.plain ? undefined : <ChevronLeft/>} onClick={back.onClick} disabled={back.disabled}>{t(back.label)}</CapsuleButton>;
  return <header className="c-navbar">
    {lead ? <NavLead>{backButton}{lead}</NavLead> : backButton}
    <div className="c-navbar-title"><h1>{t(title)}</h1>{subtitle && <span>{t(subtitle)}</span>}</div>
    {right && <div className="c-navbar-right">{right}</div>}
  </header>;
}
