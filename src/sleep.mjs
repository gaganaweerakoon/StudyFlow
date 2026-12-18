// Legacy plans store the recurring nightly routine as two fragments per date.
// Normalize only exact, unambiguous, non-study pairs. Keep the evening ID.
export function normalize(rows){
 const pairs=new Map(),skip=new Set(),extend=new Set()
 for(const r of rows){
  if(r.blockType!=='sleep'||r.title!=='Sleep'||r.linkedTaskId||r.countsTowardStudy||r.recurring)continue
  if(!pairs.has(r.date))pairs.set(r.date,[])
  pairs.get(r.date).push(r)
 }
 for(const p of pairs.values()){
  if(p.length!==2)continue
  const am=p.find(r=>r.startHour===0&&r.durationHours===5)
  const pm=p.find(r=>r.startHour===23&&r.durationHours===1)
  if(am&&pm&&am.status===pm.status){skip.add(am);extend.add(pm)}
 }
 return rows.filter(r=>!skip.has(r)).map(r=>extend.has(r)?{...r,durationHours:6}:r)
}
