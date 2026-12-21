import { useEffect, useState, type ReactNode } from 'react';
import type { Element } from 'hast';
import { Check, Copy, WrapText, Code2, ChartNoAxesColumn, Table2, ChartSpline } from 'lucide-react';
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { Button } from '../components/ui/button';
import { ChartContainer } from '../components/ui/chart';

// Always render text nodes, including untrusted snippets and tool output.
function highlight(source:string,lang:string) {
  if (source.length>24000 || !/^(python|py|js|jsx|ts|tsx|javascript|typescript|c|cpp|java|rust|sql|json|bash|sh)$/.test(lang)) return source;
  const tokens = /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\/[^\n]*|#[^\n]*|\b(?:class|def|return|for|in|not|if|elif|else|import|from|as|while|break|true|false|True|False|None|const|let|var|function|await|async|export|int|float|double|void|public|static|SELECT|FROM|WHERE|ORDER|BY|AND)\b|\b\d+(?:\.\d+)?\b|\b[a-zA-Z_]\w*(?=\())/g;
  return source.split(tokens).map((part,i)=>{
    if(i%2===0)return part;
    const type=/^['"]/.test(part)?'str':/^(#|\/\/)/.test(part)?'comment':/^\d/.test(part)?'num':'kw';
    return <span key={i} className={'pip-syntax-'+type}>{part}</span>;
  });
}

export function StudyCode({language,source}:{language:string;source:string}){
  const [wrap,setWrap]=useState(false);
  const [status,setStatus]=useState('Copy');
  useEffect(()=>{
    if(status==='Copy')return;
    const timeout=setTimeout(()=>setStatus('Copy'),2300);
    return ()=>clearTimeout(timeout);
  },[status]);
  const lang=language.replace(/^language-/,'').trim();
  return <section className="pip-snippet" aria-label="Code block">
    <div className="pip-rich-head work">
      <Code2 size={16}/><strong>{lang || 'Plain text'}</strong>
      <Button type="button" variant="ghost" size="icon-sm" aria-pressed={wrap} aria-label="Wrap lines" title="Wrap lines" onClick={()=>setWrap(!wrap)}><WrapText/></Button>
      <Button type="button" variant="ghost" size="sm" aria-label="Copy code" onClick={async()=>{
        try { await navigator.clipboard.writeText(source); setStatus('Copied') }
        catch { setStatus('Copy failed') }
      }}>{status==='Copied'?<Check/>:<Copy/>}<span aria-live="polite">{status}</span></Button>
    </div>
    <pre tabIndex={0} data-wrap={wrap}><code>{highlight(source,lang)}</code></pre>
  </section>
}

// A graph is optional. Keep the original table for every reply, including
// mixed units, missing values and non-numeric tables.
function graphData(node:Element|undefined) {
  if(!node || node.tagName!=='table')return;
  const rows:string[][]=[];
  for(const group of node.children){
    if(group.type!=='element')continue;
    for(const row of group.children){
      if(row.type!=='element'||row.tagName!=='tr')continue;
      const cells:string[]=[];
      for(const cell of row.children){
        if(cell.type!=='element')continue;
        const text=cell.children[0];
        if(cell.children.length!==1||text?.type!=='text'||!text.value.trim())return;
        cells.push(text.value.trim());
      }
      if(cells.length!==2||rows.length>80)return;
      rows.push(cells);
    }
  }
  if(rows.length<3)return;
  const [[x,y],...values]=rows;
  const percentage=values[0][1].endsWith('%');
  if(!values.every(([,v])=>/^[+-]?(?:\d+\.?\d*|\.\d+)%?$/.test(v)&&v.endsWith('%')===percentage&&Number.isFinite(parseFloat(v))))return;
  const points=values.map(([label,value])=>({label,value:parseFloat(value)}));
  const series=points.every(({label},i)=>/^-?\d+(\.\d+)?$/.test(label)&&(!i||Number(label)>Number(points[i-1].label)));
  return {x,y,points,series,unit:percentage?'%':''};
}

export function StudyTable({node,children}:{node?:Element;children:ReactNode}){
  const [mode,setMode]=useState('table');
  const data=graphData(node);
  const table=<div className="pip-scroll-table"><table>{children}</table></div>;
  if(!data)return table;
  const {x,y,points,series,unit}=data;
  const line=mode==='line'&&series;
  const axes=<>
    <CartesianGrid vertical={false} stroke="var(--border-subtle)" strokeDasharray="3 4"/>
    <XAxis dataKey="label" type={line?'number':'category'} domain={line?['dataMin','dataMax']:undefined}
      tickLine={false} axisLine={false} tickMargin={7} minTickGap={16} tickFormatter={v=>String(v).length>12?String(v).slice(0,11)+'…':v}/>
    <YAxis width={46} unit={unit} tickLine={false} axisLine={false}/>
    <Tooltip cursor={{stroke:'var(--border-strong)',fill:'var(--bg-surface-hover)'}} labelFormatter={v=>x+' · '+v}
      contentStyle={{borderRadius:10,background:'var(--bg-elevated)',color:'var(--text-primary)',border:'1px solid var(--border-subtle)'}}/>
  </>;
  return <section className="pip-data">
    <div className="pip-rich-head work">
      <strong>{y} by {x}</strong>
      <div className="pip-view-switch" role="group" aria-label="Data display">
        <Button type="button" size="icon-sm" variant="ghost" title="Table" aria-label="Table" aria-pressed={mode==='table'} onClick={()=>setMode('table')}><Table2/></Button>
        {series&&<Button type="button" size="icon-sm" variant="ghost" title="Line chart" aria-label="Line chart" aria-pressed={line} onClick={()=>setMode('line')}><ChartSpline/></Button>}
        <Button type="button" size="icon-sm" variant="ghost" title="Bar chart" aria-label="Bar chart" aria-pressed={mode==='bars'} onClick={()=>setMode('bars')}><ChartNoAxesColumn/></Button>
      </div>
    </div>
    {mode==='table'?table:<ChartContainer config={{value:{label:y,color:'var(--accent)'}}} aria-label={y+' by '+x} className="pip-study-plot">
      {line?<LineChart data={points.map(p=>({...p,label:Number(p.label)}))} margin={{top:12,right:22,left:0,bottom:5}}>
        {axes}<Line dataKey="value" name={y} unit={unit} stroke="var(--accent)" strokeWidth={2.75} dot={{r:4,strokeWidth:2,fill:'var(--bg-surface)'}} isAnimationActive={false}/>
      </LineChart>:<BarChart data={points} margin={{top:12,right:16,left:0,bottom:5}}>
        {axes}<Bar dataKey="value" name={y} unit={unit} fill="var(--accent)" maxBarSize={42} radius={[5,5,0,0]} isAnimationActive={false}/>
      </BarChart>}
    </ChartContainer>}
  </section>
}

