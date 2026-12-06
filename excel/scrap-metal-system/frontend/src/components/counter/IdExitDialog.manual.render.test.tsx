// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
const api=vi.hoisted(()=>({history:vi.fn()}));
vi.mock('../../api/counter',()=>({getCounterManualDeclaration:api.history}));
vi.mock('../../i18n/useI18n',()=>({useI18n:()=>({t:(key:string)=>key})}));
vi.mock('../ui',()=>({Modal:({children}:{children:ReactNode})=><div>{children}</div>}));
import { IdExitDialog } from './IdExitDialog';
const profile={sourceSessionId:'history-1',declared:{name:'手填 太郎',address:'申告住所',phone:'000-0000-0088'}};
afterEach(()=>{cleanup();vi.clearAllMocks();});
beforeEach(()=>{api.history.mockResolvedValue(profile);});
it('offers scan first and explicitly requests previous manual details without choosing a customer or reusing signature',async()=>{
 const pick=vi.fn(),reuse=vi.fn().mockResolvedValue(undefined),close=vi.fn();
 render(<IdExitDialog scannerOnline={false} sessionId="current-1" customerId={31} onPick={pick} onReuse={reuse} onClose={close}/>);
 await screen.findByTestId('counter-idexit-reuse');
 expect(api.history).toHaveBeenCalledWith('current-1',31);
 expect(screen.getByTestId('counter-idexit-retry')).toBeTruthy();
 expect(screen.getByText('counterIdExit.reuseManualHint')).toBeTruthy();
 fireEvent.click(screen.getByTestId('counter-idexit-reuse'));
 await waitFor(()=>expect(close).toHaveBeenCalledTimes(1));
 expect(reuse).toHaveBeenCalledExactlyOnceWith('history-1');expect(pick).not.toHaveBeenCalled();
});
it('a delayed history response for the previous customer cannot offer its details after selection changes',async()=>{
 let old!:(value:unknown)=>void;api.history.mockImplementationOnce(()=>new Promise(r=>{old=r;})).mockResolvedValueOnce(null);
 const props={scannerOnline:false,sessionId:'current-1',onPick:vi.fn(),onReuse:vi.fn(),onClose:vi.fn()};
 const view=render(<IdExitDialog {...props} customerId={31}/>);
 view.rerender(<IdExitDialog {...props} customerId={32}/>);
 await act(async()=>{old(profile);});
 expect(screen.queryByTestId('counter-idexit-reuse')).toBeNull();expect(props.onReuse).not.toHaveBeenCalled();
});
it('lookup or POST failure is explicit and does not close the dialog or imply no image',async()=>{
 const reuse=vi.fn().mockRejectedValue(new Error('source changed')),close=vi.fn();
 render(<IdExitDialog scannerOnline sessionId="current-1" customerId={31} onPick={vi.fn()} onReuse={reuse} onClose={close}/>);
 fireEvent.click(await screen.findByTestId('counter-idexit-reuse'));
 await screen.findByText('counterIdExit.reuseFailed');expect(close).not.toHaveBeenCalled();
});
it('does not fetch another customer history without an explicit selected customer',()=>{
 render(<IdExitDialog scannerOnline sessionId="current-1" onPick={vi.fn()} onReuse={vi.fn()} onClose={vi.fn()}/>);
 expect(api.history).not.toHaveBeenCalled();expect(screen.queryByTestId('counter-idexit-reuse')).toBeNull();
});
