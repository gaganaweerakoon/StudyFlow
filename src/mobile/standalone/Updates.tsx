import { useEffect, useState } from 'react';
import { checkAndroid, type Installation, type Update } from './androidRelease';

declare global {
  interface Window {
    AndroidUpdates?: { installed(): string; openStore(): void; openProject?(releases:boolean):void };
  }
}
const labels = {
  unavailable: 'No Android release source is configured for this build.',
  checking: 'Checking for updates…',
  offline: 'Offline. Connect to check for updates.',
  current: 'Up to date.',
  invalid: 'Incompatible or unverified release. No update offered.',
  error: 'Could not reach the Android release source.',
};
export function useAutomaticUpdate(enabled:boolean){
 const [available,set]=useState('');
 useEffect(()=>{
   if(!enabled||!window.AndroidUpdates)return;
   let active=true;
   async function check(){
     try{
       const build=JSON.parse(window.AndroidUpdates!.installed());
       if(!build.origin||!navigator.onLine)return;
       const result=await checkAndroid(build,true);
       if(active)set(result.state==='available'?result.version:'');
     }catch{/* Offline launches never depend on release metadata. */}
   }
   void check();
   window.addEventListener('online',check);
   return ()=>{active=false;window.removeEventListener('online',check)};
 },[enabled]);
 return enabled?available:'';
}
export function Updates() {
  const [build] = useState<Installation | undefined>(
    () =>
      window.AndroidUpdates && JSON.parse(window.AndroidUpdates.installed()),
  );
  const [result, set] = useState<Update>();
  const [missing, report] = useState(false);
  useEffect(() => {
    const failed = () => report(true);
    window.addEventListener('store-unavailable', failed);
    return () => window.removeEventListener('store-unavailable', failed);
  }, []);
  return (
    <section>
      <h2>StudyFlow</h2>
      {build ? (
        <>
          <p>
            Android · {build.channel} · {build.versionName} ({build.versionCode}
            )
          </p>
          <small>{build.packageName}</small>
          <button
            className="primary"
            disabled={result?.state === 'checking'}
            onClick={async () => {
              report(false);
              set({ state: 'checking' });
              set(await checkAndroid(build, navigator.onLine));
            }}
          >
            {result && ['offline', 'error', 'invalid'].includes(result.state)
              ? 'Retry'
              : 'Check for updates'}
          </button>
          <div role="status">
            {result?.state === 'available' ? (
              <>
                <h3>{result.version} available</h3>
                <p>{result.notes}</p>
                <button onClick={() => window.AndroidUpdates?.openStore()}>
                  Review in Google Play
                </button>
                {missing && <p>Google Play is unavailable on this device.</p>}
              </>
            ) : (
              result && labels[result.state]
            )}
          </div>
        </>
      ) : (
        <p>
          Browser edition. Android updates are available only in the installed
          app.
        </p>
      )}
      {window.AndroidUpdates?.openProject && <><button onClick={()=>window.AndroidUpdates?.openProject?.(false)}>GitHub Repository</button><button onClick={()=>window.AndroidUpdates?.openProject?.(true)}>GitHub Releases</button></>}
    </section>
  );
}
