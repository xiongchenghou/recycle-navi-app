export function fixture(catalog,mode='mixed') {
 const visit={id:'synthetic-15',callNumber:15,callDate:'2026-10-04',plate:{number:'83-59'},status:'現場作業中',items:[],fieldReadingOrder:[],fieldDraftReadings:[]};
 for(let i=0;i<15;i++){
  const id=`r${i+1}`,name=mode==='normal'?catalog[i].name:i<2?catalog[0].name:catalog[i-1].name;
  visit.fieldReadingOrder.push(id);
  if(mode==='mixed'&&i>=13){visit.fieldDraftReadings.push({id,name:i===13?'':name,weight:i===13?'55':'',deduction:''});continue;}
  const row=visit.items.find(x=>x.name===name)||{name,weights:[],deductions:[],readingIds:[]};
  if(!visit.items.includes(row))visit.items.push(row);
  row.weights.push(10+i);row.deductions.push(i===2?.5:0);row.readingIds.push(id);
 }
 return visit;
}

