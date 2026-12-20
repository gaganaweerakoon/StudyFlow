export function hourBuckets(){
  const rows=Array.from({length:24},(_,i)=>({label:String(i).padStart(2,'0')+':00',planned:0,actual:0}));
  function add(key:'planned'|'actual',start:number,end:number){
    for(let h=Math.max(0,Math.floor(start));h<24&&h<end;h++)
      rows[h][key]+=60*(Math.min(h+1,end)-Math.max(h,start));
  }
  return {rows,add};
}
