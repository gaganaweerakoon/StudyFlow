// Disposable browser fixture for E. Never import from production entry points.
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useBronze } from '../../src/achievements/useBronze.ts';
import { BronzeGallery } from '../../src/achievements/BronzeGallery.tsx';
import type { Ledger } from '../../src/achievements/ledger.ts';
import type { Completion } from '../../src/achievements/deepFocus.ts';

const rows: Completion[] = Array.from({length:8}, (_,i) => {
  const start = Date.UTC(2020,0,8-i,3);
  return { id: String(i), source:'pc', subjectId:'M', durationMinutes:25, qualityRating:5,
    startedAtMs:start, endedAtMs:start + 1500000 };
});
const seven = rows.slice(1);

function Preview() {
  const [history, setHistory] = useState(seven);
  const [staged, stage] = useState<Ledger>();
  const [saved, save] = useState<Ledger>();
  const [failed, fail] = useState(false);
  const [uid, account] = useState('a');
  const detail = useBronze({
    host: { demo:false, desktop:false, browserUserId:uid },
    history, ready:true, zone:'Asia/Colombo', ledger:staged, committed:saved, stage, failed,
  });
  return <main>
    <BronzeGallery detail={detail}/>
    <button onClick={()=>setHistory(rows)}>Complete eighth</button>
    <button onClick={()=>fail(true)}>Fail</button>
    <button onClick={()=>{ save(staged); fail(false); }}>Acknowledge</button>
    <button onClick={()=>setHistory(seven)}>Edit history</button>
    <button onClick={()=>account('b')}>Switch owner</button>
  </main>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview/></React.StrictMode>);
