import { useT } from '../Locale.jsx';
import { visitState } from '../visitState.mjs';

function PersonIcon() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0114 0"/></svg>;
}

// Visit state as a card-foot bar (C-Home) or an inline badge (C-Detail). Colour + text, never colour alone.
export function StateBar({ visit, role, badge = false }) {
  const t = useT();
  const { tone, label } = visitState(visit, role);
  return <div className="c-state" data-tone={tone} data-shape={badge ? 'badge' : 'bar'}>{tone === 'working' && <PersonIcon />}{t(label)}</div>;
}
