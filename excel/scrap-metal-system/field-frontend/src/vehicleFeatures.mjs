export const vehicleGroups = [
  {labels:['軽・乗用・バン','轻型车／客车／面包车','Kei, passenger & vans'],types:[
    ['軽トラック','轻型小货车（K）','Kei pickup'],['軽バン','轻型小面包车（K）','Kei van'],['軽乗用車','轻型小客车（K）','Kei passenger car'],['大型バン','大面包车','Large van'],['乗用車','普通乘用车','Passenger car'],['バン','面包车（大小不明）','Van (size unknown)']]},
  {labels:['平ボディ・トラック','平板货车','Flatbed trucks'],types:[
    ['2t平ボディ','2吨平板货车','2t flatbed'],['4t平ボディ','4吨平板货车','4t flatbed'],['10t平ボディ','10吨平板货车','10t flatbed'],['トラック','货车（规格不明）','Truck (size unknown)']]},
  {labels:['ダンプ','翻斗车','Dump trucks'],types:[
    ['2tダンプ','2吨翻斗车','2t dump truck'],['4tダンプ','4吨翻斗车','4t dump truck'],['10tダンプ','10吨翻斗车','10t dump truck'],['ダンプ','翻斗车（吨位不明）','Dump truck (size unknown)']]}
];
export const vehicleColors=[['白','白色','White'],['銀','银色','Silver'],['黒','黑色','Black'],['青','蓝色','Blue'],['赤','红色','Red'],['緑','绿色','Green'],['黄','黄色','Yellow']];
export function featureTags(feature) {
  return {色:vehicleColors.find(([name])=>feature.includes(name))?.[0]||'',車種:vehicleGroups.flatMap(group=>group.types).sort((a,b)=>b[0].length-a[0].length).find(([name])=>feature.includes(name))?.[0]||''};
}
export function migrateFeature(feature = '') {
  const tags = featureTags(String(feature));
  const featureTagsOut = Object.fromEntries(Object.entries(tags).filter(([, v]) => v));
  return { featureTags: featureTagsOut, featureNote: String(feature) };
}
export function setFeatureTag(value, key, tag) {
  const tags = { ...(value.featureTags || {}) };
  if (tag) tags[key] = tag; else delete tags[key];
  return { ...value, featureTags: tags, featureNote: value.featureNote || '' };
}
export function featureText({ featureTags: tags = {}, featureNote = '' } = {}) {
  const note = String(featureNote || '').trim();
  const parts = [tags['色'], tags['車種']].filter(Boolean).filter(part => !note.includes(part));
  return [...parts, note].filter(Boolean).join('・');
}
// Visits stored before tags/note were split carry only the legacy `feature` sentence.
// Read them through this so every screen gets featureTags/featureNote; stored fields win.
export function withFeatureFields(visit) {
  if (visit.featureTags && visit.featureNote !== undefined) return visit;
  const migrated = migrateFeature(visit.feature || '');
  return { ...visit, featureTags: visit.featureTags ?? migrated.featureTags, featureNote: visit.featureNote ?? migrated.featureNote };
}
