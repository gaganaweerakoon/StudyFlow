import {writeFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {execFileSync} from 'node:child_process';

export async function attach(port){
  const tabs=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  const tab=tabs.find(t=>t.type==='page'&&/tauri.localhost|appassets.androidplatform.net/.test(t.url));
  if(!tab)throw Error('Packaged app unavailable');
  const socket=new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail});
  let sequence=0;
  function call(method,params={}){
    return new Promise((ok,fail)=>{
      const id=++sequence;
      const timer=setTimeout(()=>fail(Error('Native WebView timed out')),30000);
      socket.onmessage=msg=>{
        const r=JSON.parse(msg.data);
        if(r.id!==id)return;
        clearTimeout(timer);
        if(r.error||r.result.exceptionDetails)fail(Error('Native WebView action failed '+method));
        else ok(r.result);
      };
      socket.send(JSON.stringify({id,method,params}));
    });
  }
  async function run(expression){
    return (await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})).result.value;
  }
  async function wait(expression,label){
    for(let i=0;i<60;i++){
      const answer=await run(expression);
      if(answer)return answer;
      await sleep(800);
    }
    throw Error('Missing '+label);
  }
  async function click(label){
    const name=JSON.stringify(label);
    await wait("(()=>{const b=[...document.querySelectorAll('button')].find(b=>!b.disabled&&b.offsetWidth&&(b.ariaLabel==="+name+"||b.innerText.trim().split('\\n')[0]==="+name+"));if(!b)return false;b.scrollIntoView({block:'center'});b.click();return true})()",label);
    await sleep(800);
  }
  async function shot(name){
    await sleep(500);
    const png=port===9223?execFileSync('adb',['exec-out','screencap','-p'],{maxBuffer:12000000}):Buffer.from((await call('Page.captureScreenshot',{format:'png'})).data,'base64');
    writeFileSync((process.env.QA_EVIDENCE||'out/paired')+'/'+name+'.png',png);
  }
  return {run,click,wait,shot,close:()=>socket.close()};
}
