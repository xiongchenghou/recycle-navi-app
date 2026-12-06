import { useState } from 'react';

// One tap opens the confirmation, a second confirms. The safe choice ("back") is first; nothing is typed. The action it
// triggers is recorded by the connection (terminal, time, request), not by anything entered here.
export function AbandonDialog({ copy, kind, onAbandon }) {
  const [armed, setArmed] = useState(false);
  const create = kind === 'abandonCreate';
  const t = copy, arm = create ? t.abandonCreateArm : t.abandonArm, title = create ? t.abandonCreateTitle : t.abandonTitle;
  const bullets = [create ? t.abandonCreateB1 : t.abandonB1, t.abandonB2, create ? t.abandonCreateB3 : t.abandonB3, t.abandonB4];
  return <div data-abandon={kind}>
    <p>{t.abandonHint}</p>
    {!armed ? <button type="button" data-abandon-arm="true" onClick={() => setArmed(true)}>{arm}</button> :
      <div role="alertdialog" aria-label={title} data-abandon-confirm="true"><h4>{title}</h4>
        <ul>{bullets.map((text, index) => <li key={index}>{text}</li>)}</ul>
        <button type="button" data-abandon-cancel="true" onClick={() => setArmed(false)}>{t.abandonBack}</button>
        <button type="button" data-abandon-run="true" onClick={() => { setArmed(false); Promise.resolve(onAbandon()).catch(() => {}); }}>{t.abandonRun}</button>
      </div>}
  </div>;
}
