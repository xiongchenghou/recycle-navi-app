import { describe, expect, it } from 'vitest';
import type { CounterPartySelection } from '../api/counterAgent';
import { counterRescanManualForSelection, type CounterRescanManual } from './counterRescanManual';
const person: CounterPartySelection = {kind:'INDIVIDUAL',returningPerson:{source:'DOCUMENT',customerId:31}};
const snapshot: CounterRescanManual = {sessionId:'receipt-A',plateNo:'1234',selection:person,targetIntakeId:8,phone:'',plate:{region:'',plateClass:'300'}};
const context = {sessionId:'receipt-A',plateNo:'1234',intakeId:8,selection:person};
describe('manual rescan data belongs to the same receipt and proven person', () => {
  it('preserves explicit empties for the same person; a surname or plate alone is never identity proof', () => {
    expect(counterRescanManualForSelection(snapshot,context)).toMatchObject({phone:'',plate:{region:'',plateClass:'300'}});
  });
  it.each([
    {...context,sessionId:'receipt-B'}, {...context,intakeId:9}, {...context,intakeId:null},
    {...context,selection:{kind:'INDIVIDUAL',returningPerson:{source:'DOCUMENT',customerId:32}} as CounterPartySelection},
    {...context,selection:{kind:'INDIVIDUAL',returningPerson:{source:'PLATE_ASSIST',customerId:31}} as CounterPartySelection},
    {...context,selection:{kind:'INDIVIDUAL'} as CounterPartySelection},
  ])('never inherits personal manual data outside its proven scope %j', next => {
    expect(counterRescanManualForSelection(snapshot,next)).toBeNull();
  });
  it('a different current vehicle keeps the same person phone but not old plate edits', () => {
    expect(counterRescanManualForSelection(snapshot,{...context,plateNo:'5678'})).toMatchObject({phone:'',plate:null});
  });
  it('supports a trusted PC-attached match of the same personal customer', () => {
    expect(counterRescanManualForSelection(snapshot,{...context,selection:{...person,returningPerson:{source:'PC_ATTACHED',customerId:31}}})).not.toBeNull();
  });
  const driver: CounterPartySelection = {kind:'CORPORATE',companyId:22,returningPerson:{source:'COMPANY_CONTACT',customerId:22,contactId:7}};
  const companySnapshot: CounterRescanManual = {...snapshot,selection:driver,contactPhone:''};
  it('preserves a company visitor clear only for the same company and driver', () => {
    expect(counterRescanManualForSelection(companySnapshot,{...context,selection:driver})).toMatchObject({contactPhone:''});
  });
  it.each([
    {...driver,returningPerson:{...driver.returningPerson,contactId:8}},
    {...driver,companyId:23,returningPerson:{source:'COMPANY_CONTACT',customerId:23,contactId:7}},
    {...driver,returningPerson:{...driver.returningPerson,contactId:undefined}},
  ] as CounterPartySelection[])('another company or driver cannot inherit private contact data %j', selection => {
    expect(counterRescanManualForSelection(companySnapshot,{...context,selection})).toBeNull();
  });
});
