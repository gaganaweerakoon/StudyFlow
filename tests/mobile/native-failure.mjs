import {execFile} from 'node:child_process';

const root='io.github.gaganaweerakoon.studyflow.mobilepreview4';
const escaped=root.replaceAll('.','\\.');
const commands={
  adbVersion:['version'], state:['get-state'], boot:['shell','getprop','sys.boot_completed'],
  pid:['shell','pidof',root], activity:['shell','dumpsys','activity','activities'],
  forwards:['forward','--list'],
  log:['logcat','-d','-t','500','-b','main','-b','system','-b','crash','-b','events','-v','brief',
    'AndroidRuntime:E','ActivityManager:I','am_anr:I','am_crash:I','am_proc_died:I',
    'chromium:E','cr_AwContents:E','cr_WVCFactoryProvider:E','*:S']
};

function adb(args){
  return new Promise(ok=>{
    execFile('adb',args,{timeout:4500,maxBuffer:1024*1024,windowsHide:true},(error,stdout)=>{
      ok(error?null:String(stdout));
    });
  });
}

function hostEmulator(pid=process.env.STUDYFLOW_QA_EMULATOR_PID){
  if(!/^\d+$/.test(pid??'')||Number(pid)<2)return 'unknown';
  try{process.kill(Number(pid),0);return 'alive';}
  catch(error){return error.code==='ESRCH'?'exited':'unknown';}
}

async function rendererTarget(){
  try{
    const res=await fetch('http://127.0.0.1:9223/json/list',{signal:AbortSignal.timeout(3000)});
    if(!res.ok)return 'http-error';
    const tabs=await res.json();
    if(!Array.isArray(tabs))return 'invalid-response';
    const target=tabs.some(t=>{
      try{return t.type==='page'&&new URL(t.url).origin==='https://appassets.androidplatform.net'&&
        typeof t.webSocketDebuggerUrl==='string';}
      catch{return false;}
    });
    return target?'app-page-present':'app-page-missing';
  }catch{return 'unreachable';}
}

export function summarize(probes,emulator,target,initialPid=''){
  const current=(probes.pid??'').trim();
  const present=/^\d+$/.test(current);
  const activity=probes.activity??'';
  const resumed=activity.split(/\r?\n/).some(line=>
    /(?:topResumedActivity|mResumedActivity|ResumedActivity)\s*[:=]/i.test(line)&&line.includes(root+'/'));
  const forward=probes.forwards??'';
  const match=forward.split(/\r?\n/).find(line=>/(?:^|\s)tcp:9223\s+localabstract:webview_devtools_remote_\d+(?:\s|$)/.test(line));
  const log=probes.log??'';
  return {
    emulator,
    adb:probes.adbVersion===null?'unavailable':'available',
    device:probes.state===null?'unavailable':probes.state.trim()==='device'?'ready':'not-ready',
    boot:probes.boot===null?'unknown':probes.boot.trim()==='1'?'complete':'incomplete',
    appProcess:present?(/^\d+$/.test(initialPid)?(current===initialPid?'original':'changed'):'present'):'unavailable',
    activity:probes.activity===null?'unknown':resumed?'resumed':'not-resumed',
    forwarding:probes.forwards===null?'unknown':!match?'missing':present&&match.trimEnd().endsWith('_'+current)?'current-process':'stale-or-unverified',
    rendererTarget:target,
    logcat:probes.log===null?'unavailable':'bounded-snapshot',
    appCrash:new RegExp('(?:Process:\\s*'+escaped+'\\s*,\\s*PID:|am_crash[^\\n]*'+escaped+'|Force finishing activity[^\\n]*'+escaped+')','i').test(log),
    appAnr:new RegExp('(?:ANR in\\s+'+escaped+'(?:\\s|\\(|$)|am_anr[^\\n]*'+escaped+')','i').test(log),
    appProcessDied:new RegExp('(?:Process\\s+'+escaped+'\\s*\\([^\\n]*\\) has died|am_proc_died[^\\n]*'+escaped+')','i').test(log),
    rendererExitSignal:/(?:awcontents|webview|chromium)[^\n]*(?:render(?:er)? process[^\n]*(?:gone|crash|exit|terminate|died)|RenderProcessGone)/i.test(log)
  };
}

if(process.argv[1]?.endsWith('native-failure.mjs')){
  const target=rendererTarget();
  const probes=Object.fromEntries(await Promise.all(
    Object.entries(commands).map(async ([key,args])=>[key,await adb(args)])
  ));
  console.log('Native Android failure diagnostics:',JSON.stringify(
    summarize(probes,hostEmulator(),await target,process.env.STUDYFLOW_QA_INITIAL_PHONE_PID??'')
  ));
}
