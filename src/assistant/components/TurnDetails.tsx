import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check, CircleAlert, Download, FileText, ImageIcon, X } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { openPdf, type PdfDocument } from '../../notes/pdf';
import { useAssistant, type ChatMessage } from '../AssistantContext';
import type { PipAttachment, ChatMessageAttachmentBadge } from '../attachmentTypes';
import type { ActivityStep } from '../activity';
import './turnDetails.css';

export function TurnActivity({steps = [], render}: {
  steps?: readonly ActivityStep[];
  render?: (steps: readonly ActivityStep[]) => ReactNode;
}) {
  const latest = steps.at(-1);
  if (!latest) return null;
  const title = latest.state === 'running' ? latest.label
    : latest.state === 'failed' ? 'Activity interrupted'
    : latest.state === 'stopped' ? 'Stopped' : 'Activity';
  return <details className="pip-turn-activity">
    <summary><span role="status">{title}</span> · {steps.length} {steps.length === 1 ? 'step' : 'steps'}</summary>
    {render ? render(steps) : <ol aria-label="Reply activity">
      {steps.map(step => <li key={step.id} data-state={step.state}>
        {step.state === 'done' && <Check size={14} aria-hidden/>}
        {step.state === 'failed' && <CircleAlert size={14} aria-hidden/>}
        {step.label}{step.state === 'failed' ? ' · Failed' : step.state === 'stopped' ? ' · Stopped' : ''}
      </li>)}
    </ol>}
  </details>;
}

function PdfPages({data}: {data: string}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [pdf, setPdf] = useState<PdfDocument>();
  const [number, setNumber] = useState(1);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let closed = false;
    const opening = openPdf(data);
    opening.then(doc => { if (!closed) setPdf(doc); }, () => { if (!closed) setFailed(true); });
    return () => {
      closed = true;
      void opening.then(doc => doc.destroy()).catch(() => {});
    };
  }, [data]);
  useEffect(() => {
    const target = canvas.current;
    if (!pdf || !target) return;
    let cancelled = false;
    let task: {cancel(): void} | undefined;
    pdf.getPage(number).then(async page => {
      if (cancelled) return;
      const size = page.getViewport({scale:1});
      const viewport = page.getViewport({scale:Math.min(2, 1800 / Math.max(size.width, size.height))});
      target.width = Math.ceil(viewport.width);
      target.height = Math.ceil(viewport.height);
      const job = page.render({canvasContext:target.getContext('2d'), viewport});
      task = job;
      await job.promise;
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; task?.cancel(); };
  }, [number,pdf]);
  if (failed) return <p role="status">Pip couldn’t display this PDF. Download a copy or reopen the original.</p>;
  return <>
    {!pdf ? <p role="status">Opening PDF…</p> : <div className="pip-page-actions">
      <Button variant="outline" size="sm" disabled={number<=1} onClick={()=>setNumber(number-1)}>Previous</Button>
      <span>{number} / {pdf.numPages}</span>
      <Button variant="outline" size="sm" disabled={number>=pdf.numPages} onClick={()=>setNumber(number+1)}>Next</Button>
    </div>}
    <canvas key={number} ref={canvas} aria-label={'PDF page '+number}/>
  </>;
}

function FileContent({file}: {file:PipAttachment}) {
  const [zoom, setZoom] = useState(false);
  const [broken, setBroken] = useState(false);
  const [href, setHref] = useState('');
  const image = file.kind === 'image' ? file.image : undefined;
  const pdf = file.kind === 'pdf' ? file.document?.pdfBase64 : undefined;
  const text = file.document?.text;
  const ext = pdf ? '.pdf' : image ? (image.mime === 'image/png' ? '.png' : '.jpg') : '.txt';
  const name = (file.name.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || 'attachment') + ext;
  useLayoutEffect(() => {
    const binary = image?.base64 ?? pdf;
    if (!binary && !text) return;
    try {
      const blob = binary ? new Blob([Uint8Array.from(atob(binary), ch=>ch.charCodeAt(0))],
        {type:pdf ? 'application/pdf' : image?.mime === 'image/png' ? 'image/png' : 'image/jpeg'})
        : new Blob([text!],{type:'text/plain;charset=utf-8'});
      const url = URL.createObjectURL(blob);
      setHref(url);
      return () => URL.revokeObjectURL(url);
    } catch { setBroken(true); }
  }, [image,pdf,text]);
  if (broken || !href) return <p role="status">This preview is unavailable. Reattach the original file to try again.</p>;
  return <>
    <div className="pip-file-body">
      {image ? <button type="button" aria-label={zoom?'Fit image':'Enlarge image'} aria-pressed={zoom}
        onClick={()=>setZoom(!zoom)}><img alt={file.name} src={href} onError={()=>setBroken(true)}/></button>
        : pdf ? <PdfPages data={pdf}/> : <pre>{text}</pre>}
    </div>
    <footer>
      <span>{image ? 'Processed image' : pdf ? 'Original PDF' : 'Extracted text'}</span>
      <Button asChild variant="outline" size="sm"><a download={name} href={href}><Download/> Download copy</a></Button>
    </footer>
  </>;
}

function FileButton({message, badge, index}: {message:ChatMessage;badge:ChatMessageAttachmentBadge;index:number}) {
  const assistant = useAssistant();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const file = open ? assistant.sentAttachment(message.id,index) : undefined;
  const Icon = badge.kind === 'image' ? ImageIcon : FileText;
  return <>
    <button type="button" className="pip-message-file-card" aria-label={'Open '+badge.name} aria-haspopup="dialog"
      onClick={()=>{setOpen(true); dialog.current?.showModal();}}>
      <Icon size={16} aria-hidden/>
      <span><b className="pip-message-file-name">{badge.name}</b>
        {badge.meta && <small className="pip-message-file-meta">{badge.meta}</small>}</span>
    </button>
    <dialog className="pip-sent-file" aria-label={'Attachment · '+badge.name} ref={dialog} onClose={()=>setOpen(false)}>
      <header><b>{badge.name}</b>
        <Button type="button" variant="ghost" size="icon" aria-label="Close preview" onClick={()=>dialog.current?.close()}><X/></Button>
      </header>
      {file ? <FileContent key={file.id} file={file}/> : open &&
        <p role="status">{assistant.pipPrivacy.files ? 'Only the file details are available. Reattach the original to open it again.'
          : 'File access is off. Check Pip privacy settings before reattaching this file.'}</p>}
    </dialog>
  </>;
}

export function SentAttachments({message}: {message:ChatMessage}) {
  const badges = message.attachments?.length ? message.attachments
    : message.attachment ? [{name:message.attachment,kind:'image' as const}] : [];
  if (message.role !== 'user' || !badges.length) return null;
  return <div className="pip-message-files">
    {badges.map((badge,index)=><FileButton key={message.id+'-'+index} {...{message,badge,index}}/>)}
  </div>;
}
