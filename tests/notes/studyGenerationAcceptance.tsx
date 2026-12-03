import {useEffect,useMemo,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {AppProvider,useApp,type WorkspacePersistence} from '../../src/context/AppContext';
import {INITIAL_SUBJECTS} from '../../src/data/mockData';
import {StudyGeneration} from '../../src/notes/StudyGeneration';
import type {FlashcardDeck,NoteItem} from '../../src/types/studyflow';
import {StudyGenerationTestProvider,type SyntheticGeneration} from './studyGenerationAcceptanceProvider';

const quiz=new URLSearchParams(location.search).get('kind')!=='cards';
const route=quiz?'practice':'flashcards';
const subjectA={...INITIAL_SUBJECTS[0],id:'subject-a',name:'Subject A',units:[{id:'study-unit',title:'Study unit'}],
  chapters:[{id:'study-chapter',unitId:'study-unit',title:'Study chapter',topics:[]}]};
const subjectB={...subjectA,id:'subject-b',name:'Subject B'};
const plain:NoteItem={id:'manual-long',folderId:'',subjectId:subjectA.id,title:'Same-title source',updatedAt:'Just now',
  pinned:false,content:'# First topic\nFIRST_HEADING_PRIVATE_CANARY\n'+'x'.repeat(28_100)+'\n# Final review\nLATE_HEADING_CANARY\n',
  tags:[],linkedResources:['https://never-fetch.invalid/unrelated-study-link'],attachments:[],pdfHighlights:[]};
const decoy:NoteItem={...plain,id:'other-same-title',content:'# First topic\nDEC0Y_START\n# Final review\nSAME_TITLE_OTHER_NOTE\n'};
const manual:NoteItem={...plain,id:'small-manual',title:'Small manual note',content:' Plain explicit whole note. \n'};
const legacy:NoteItem={...plain,id:'legacy-mixed',title:'Legacy PDF and Markdown',
  content:'<!-- Page 900 -->\nUnverified stored Markdown text.',
  pdf:{name:'duplicate.pdf',data:'JVBERi0A-test-only',marks:[],pages:[
    {structured:true,hasText:false,text:'UNREADABLE_LAYER_MUST_NOT_SEND'},
    {structured:true,hasText:true,text:'Earlier cached page CACHED_EARLY_PRIVATE_CANARY'},
    {structured:true,hasText:true,text:'Readable later text CACHED_PAGE_3_TAIL_CANARY'},
  ]},
  attachments:[{id:'attachment-unverified',name:'duplicate.pdf',type:'pdf',size:'unknown',
    markdown:'ATTACHMENT_MARKDOWN_MUST_NOT_SEND'}],
};
const deck=(id:string,title:string):FlashcardDeck=>({id,title,subjectId:subjectA.id,description:'',lastReviewed:'',retentionRate:0});
const workspace:WorkspacePersistence={
  initial:{subjects:[subjectA,subjectB],notes:[plain,decoy,manual,legacy],folders:[],
    decks:[deck('deck-a','Deck A'),deck('deck-b','Deck B')],quizzes:[],flashcards:[]} as unknown as WorkspacePersistence['initial'],
  writer:{flush:async()=>{},save:async()=>{}}, // Ephemeral synthetic workspace only
};

type Call={kind:string;prompt:string;source:string};
declare global {
  interface Window {
    __NOTE_GENERATION_ACCEPTANCE__?: {
      calls:()=>readonly Call[];
      release:(call:number)=>void;
      changeSubject:(id:string)=>void;
      replaceNote:(id:string)=>void;
      archiveSourceSubject:()=>void;
      moveRoute:()=>void;
      restoreRoute:()=>void;
      outcomes:()=>{quizzes:ReturnType<typeof useApp>['quizzes'];cards:ReturnType<typeof useApp>['flashcards']};
    };
  }
}
function Surface(){
  const app=useApp();
  const calls=useRef<Call[]>([]);
  const pending=useRef(new Map<number,()=>void>());
  const generate=useMemo<SyntheticGeneration>(()=>(kind,prompt,source)=>{
    const index=calls.current.push({kind,prompt,source});
    return new Promise(resolve=>pending.current.set(index,()=> {
      pending.current.delete(index);
      resolve(kind==='practice'?[{type:'short',prompt:'Synthetic prompt '+index,answer:'Synthetic answer',
        explanation:'Synthetic explanation',rubric:'Synthetic rubric'}]:
        [{front:'Synthetic card '+index,back:'Synthetic card answer'}]);
    }));
  },[]);
  useEffect(()=>{app.setRoute(route);},[]);
  useEffect(()=>{
    window.__NOTE_GENERATION_ACCEPTANCE__={
      calls:()=>calls.current,
      release:index=>{const result=pending.current.get(index); if(!result)throw new Error('No held request'); result();},
      changeSubject:id=>app.updateNote(id,{subjectId:'subject-b'}),
      replaceNote:id=>app.updateNote(id,{updatedAt:'Just now',content:'# Final review\nNEW_CONTENT_IDENTICAL_TITLE'}),
      archiveSourceSubject:()=>app.updateSubject('subject-a',{archived:true}),
      moveRoute:()=>app.setRoute('tasks'),
      restoreRoute:()=>app.setRoute(route),
      outcomes:()=>({quizzes:app.quizzes,cards:app.flashcards}),
    };
    return ()=>{delete window.__NOTE_GENERATION_ACCEPTANCE__;};
  },[app]);
  return <StudyGenerationTestProvider generate={generate}>
    {app.route===route?<StudyGeneration quiz={quiz} defaultOpen/>:<p>Different route</p>}
  </StudyGenerationTestProvider>;
}
createRoot(document.getElementById('root')!).render(<AppProvider workspace={workspace}><Surface/></AppProvider>);
