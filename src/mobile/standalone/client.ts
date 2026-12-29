import {progressCapability,progressSchema,type ProgressRequest} from '../../companion/progress';
import {focusMessage,type FocusMessage} from '../../companion/liveFocus';
import {z} from 'zod';
import {transfer} from './transfer';
import {pcInitial,safeReconnect} from '../../companion/protocol';

export const capabilities=['review','receipts','tombstones'];
const id=z.string().min(1).max(256);
const revision=z.number().int().nonnegative();
const choice=z.enum(['pc','phone','merge','both']);
export type Choice=z.infer<typeof choice>;
const record=z.record(z.string(),z.unknown()).nullable();
const plan=z.object({
  id,pcRev:revision,phoneRev:revision,initial:z.boolean().optional(),
  pcImport:z.object({digest:z.string().regex(/^[a-f0-9]{64}$/),counts:z.record(id,revision),existingMissingLinks:revision.optional()}).optional(),
  rows:z.array(z.object({
    id,key:id,kind:z.enum(['add','edit','move','delete','conflict','unsupported']),
    pc:record,phone:record,source:choice.optional(),options:z.array(choice),reason:z.string().optional(),
  })),
}).refine(p=>p.pcImport ? p.initial===true&&p.rows.length===0 : p.rows.length>0);
export type Plan=z.infer<typeof plan>;
const header=z.object({
  focus:focusMessage.optional(),progress:progressSchema.optional(),
  v:z.literal(2),requestId:id,phone:id,pc:id,session:id,seq:revision,
  phoneRev:revision,pcRev:revision,baseline:id.nullable(),capabilities:z.array(id),
});
const response=z.discriminatedUnion('action',[
  header.extend({action:z.literal('snapshot'),assets:z.array(id).optional(),recovery:z.literal(true).optional()}),
  header.extend({action:z.enum(['live','pending'])}),
  header.extend({action:z.literal('review'),plan}),
  header.extend({action:z.literal('prepare'),tx:id,raw:z.string(),reviewed:z.boolean(),planId:id,choices:z.record(id,choice),reconnectSafe:z.literal(true).optional(),pcImport:z.literal(true).optional()}),
  header.extend({action:z.literal('commit'),tx:id,raw:z.string()}),
  header.extend({action:z.literal('error'),error:z.string()}),
]);
type Action=
  | {action:'hello';receipt?:string;history?:true}
  | {action:'poll'}
  | {action:'snapshot';raw:string;deleted:string[];pending?:string[]}
  | {action:'decide';planId:string;pcRev:number;choices:Record<string,Choice>}
  | {action:'ready'|'ack'|'cancel';tx:string};

export class Client {
  private seq=0;
  private session:string|null=null;
  private failed=false;
  private busy=false;
  private files=false;
  private progress=false;
  get supportsProgress(){return this.progress}
  get supportsFiles(){return this.files}
  constructor(readonly phone:string,private pc:string|null,private request:Parameters<typeof transfer>[1],
    readonly signal:AbortSignal){}
  async send(phoneRev:number,baseline:string|null,action:Action,focus?:FocusMessage,progress?:ProgressRequest){
    if(this.failed||this.busy||(!this.session)!==(action.action==='hello')) throw Error('Reconnect to Windows.');
    this.busy=true;
    try{
      const packet={...action,focus,progress,v:2,phone:this.phone,pc:this.pc,session:this.session,
        seq:this.seq,requestId:crypto.randomUUID(),phoneRev,baseline,
        ...(action.action==='hello'?{capabilities:[...capabilities,'assets-v1',safeReconnect,pcInitial,progressCapability]}:{})};
      const parsed=response.safeParse(await transfer(packet,this.request,this.signal));
      if(!parsed.success)throw Error('Incompatible Windows client. Update both devices.');
      const r=parsed.data;
      if(r.phone!==this.phone || (this.pc!==null && r.pc!==this.pc) ||
         (this.session!==null && r.session!==this.session) || r.requestId!==packet.requestId ||
         r.seq!==this.seq || r.phoneRev!==phoneRev || !capabilities.every(c=>r.capabilities.includes(c)))
        throw Error('Windows identity, capabilities or revision changed.');
      if(r.action==='error')throw Error(r.error);
      if(r.action==="commit" && action.action!=="hello" && (action.action!=="ready" || r.tx!==action.tx))throw Error("Unexpected commit.");
      if(r.action==='review' && (r.plan.phoneRev!==phoneRev || r.plan.pcRev!==r.pcRev ||
         r.plan.rows.some(row=>row.id!==row.key) ||
         new Set(r.plan.rows.map(row=>row.id)).size!==r.plan.rows.length))
        throw Error('Stale or ambiguous review.');
      if(action.action==='ack' && (r.action!=='live'&&r.action!=='pending'||r.baseline!==action.tx))
        throw Error('Waiting for Windows receipt.');
      const negotiated=r.capabilities.includes('assets-v1');
      if(this.session&&this.files!==negotiated)throw Error('Attachment capability changed.');
      this.files=negotiated;
      this.progress=r.capabilities.includes(progressCapability);
      this.session=r.session;
      this.pc=r.pc;
      this.seq++;
      return r;
    }catch(error){
      this.failed=true;
      throw error;
    }finally{this.busy=false}
  }
}
