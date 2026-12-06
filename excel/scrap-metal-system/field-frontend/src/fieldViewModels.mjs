// Pure adapters from connected-mode read models to the shapes the approved demo screens draw.
// No state, no I/O: a screen fed through here shows exactly what the connection already verified, nothing invented.
const text = value => (typeof value === 'string' ? value : '');
const STATUS = { open: '現場作業中', reviewing: '内場待ち', final: '現場完了' };
const stageCopy={working:'現場作業中',sent:'内場へ送信済み',office:'内場対応中 · 閲覧のみ',checking:'状態確認中',unavailable:'状態未確認'};

// Qualified list + snapshot evidence -> P10 cards. Cargo remains this terminal's display-only cache;
// an unread/failed snapshot never means the FIELD part is still weighing or has not been sent.
export function workSummariesToVisits(items, { cardStates = {}, cargoByWork = {}, inProgressByWork = {}, stageWords = stageCopy } = {}) {
  return (Array.isArray(items) ? items : []).map(item => {
    const card=cardStates[item.workId],verified=card?.status==='ready'&&card.atCursor?.epoch>=item.epoch&&card.atCursor?.seq>=item.seq;
    const lifecycle=verified?card.lifecycle:item.lifecycle;
    const sent=lifecycle==='open'&&verified&&card.fieldPartStatus==='complete';
    // Business phase and evidence status are distinct. An unread/failed open card has no claimed FIELD phase.
    const fieldPhase=verified?card.fieldPartStatus:null;
    const evidence=lifecycle==='open'&&!verified?(card?.status==='error'?'unavailable':'checking'):null;
    const stage=lifecycle==='reviewing'?'office':sent?'sent':evidence||'working';
    const cargo = Array.isArray(cargoByWork[item.workId]) ? cargoByWork[item.workId] : []; return ({
    id: item.workId,
    callNumber: item.callNumber,
    callDate: item.callDate,
    plate: { number: text(item.plate?.number), region: text(item.plate?.region), kind: text(item.plate?.class), kana: text(item.plate?.kana) },
    // 送出 (the field part is complete) reads as waiting for the office; the office taking it over is its own, later state.
    status: sent ? '内場待ち' : STATUS[lifecycle] || STATUS.open,
    officeStarted: lifecycle === 'reviewing',
    fieldPhase, evidenceStatus:evidence, fieldStageLabel:stageWords[stage], fieldStageTone:sent?'wait':lifecycle==='reviewing'?'working':evidence?'new':'work',
    // The card offers 内場へ送信 only when this terminal knows the work has at least one recorded row (item + weight).
    sendable: lifecycle === 'open' && verified && fieldPhase==='weighing' && cargo.length > 0,
    localCargo: cargo,
    // This terminal knows an unrecorded draft row on it (never for a sent / office-held / final work).
    inProgress: lifecycle === 'open' && verified && !sent && inProgressByWork[item.workId] === 1,
    connected: true,
    items: cargo.map(row => ({ name: row.name, weights: [row.value] })),
    archived: false,
    workflowHistory: [],
    featureTags: {},
    featureNote: text(item.vehicleHint),
  }); });
}
