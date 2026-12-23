use super::*;

#[derive(Default)]
pub(super) struct Exchange {
    pub(super) seen:Option<Instant>,
    candidate: Option<(Phone,Instant,String)>,
    upload: String,
    generation: String,
    inbound: Option<String>,
    received: Option<Instant>,
    outbound: String,
    response_id: String,
    progress: Option<Progress>,
    downloaded: usize,
}

const LIMIT:usize=48*1024*1024;
const CHUNK:usize=256*1024;
const SILENCE:Duration=Duration::from_secs(3);

struct Progress {
    started: Instant,
    last: Instant,
}

impl Progress {
    fn new(now: Instant) -> Self {
        Self { started: now, last: now }
    }

    fn advance(&mut self, now: Instant) -> bool {
        if now.duration_since(self.last) >= SILENCE {
            return false;
        }
        self.last = now;
        true
    }

    fn report(&self, now: Instant) -> Value {
        json!({
            "ageMs": now.duration_since(self.started).as_millis(),
            "idleMs": now.duration_since(self.last).as_millis(),
        })
    }
}

impl Companion {
    pub fn receive_workspace(&mut self) -> Result<Value, String> {
        self.receive_workspace_on(PORT)
    }

    fn receive_workspace_on(&mut self, port: u16) -> Result<Value, String> {
        if self.address.is_none() {
            let paired = self.state.lock().map_err(|e| e.to_string())?
                .identity.phone.as_ref().is_some_and(|phone| phone.workspace);
            if paired {
                self.start(port)?;
            }
        }
        self.workspace("receive", Value::Null)
    }

    // Serialize revocation and generation replacement with the short durable
    // commit. No LAN request is issued while the SQLite transaction is open.
    pub fn with_workspace<T>(&self, payload:&Value, commit:impl FnOnce()->Result<T,String>)->Result<T,String>{
        let state=self.state.lock().map_err(|e|e.to_string())?;
        let phone=state.identity.phone.as_ref().filter(|p|p.workspace).ok_or("Pairing revoked")?;
        let x=&state.exchange;
        if payload["peer"]!=STANDARD.encode(hash(phone.token_hash)) ||
           payload["generation"]!=x.generation || x.inbound.is_none() ||
           !x.received.is_some_and(|t| t.elapsed()<SILENCE) {
            return Err("Session expired before save".into())
        }
        commit()
    }

    pub fn workspace(&self, action:&str, payload:Value)->Result<Value,String>{
        let mut state=self.state.lock().map_err(|e|e.to_string())?;
        if action=="approve" || action=="reject" {
            let Some((_,expiry,code))=state.exchange.candidate.as_ref() else{return Err("Invitation expired".into())};
            if Instant::now()>=*expiry || payload!=*code || state.identity.phone.as_ref().is_some_and(|phone| phone.workspace) {
                return Err("Check the new invitation".into());
            }
            let (phone, expiry, code) = state.exchange.candidate.take().ok_or("Invitation expired")?;
            if action == "reject" {
                return Ok(Value::Null);
            }
            let previous = state.identity.phone.replace(phone);
            if let Err(error) = write_identity(&state.path, &state.identity) {
                let candidate = std::mem::replace(&mut state.identity.phone, previous);
                state.exchange.candidate = candidate.map(|phone| (phone, expiry, code));
                return Err(error);
            }
            state.invitation=None;
            return Ok(Value::Null)
        }
        let Some(peer)=state.identity.phone.as_ref().filter(|p|p.workspace) else{return Ok(Value::Null)};
        let peer=STANDARD.encode(hash(peer.token_hash));
        if action=="binding" {
            let x=&state.exchange;
            if payload["peer"]!=peer || payload["generation"]!=x.generation || x.inbound.is_none() ||
               !x.received.is_some_and(|time| time.elapsed()<SILENCE) {
                return Err("Device or request changed".into())
            }
            return Ok(json!(peer))
        }
        let x=&mut state.exchange;
        if action=="receive" {
            let packet = x.inbound.as_ref().filter(|_| x.received.is_some_and(|time| time.elapsed()<SILENCE));
            let progress = x.progress.as_ref().map(|progress| {
                let mut report = progress.report(Instant::now());
                report["download"] = json!(x.downloaded > 0);
                report
            });
            return Ok(json!({"peer":peer,"generation":x.generation,"packet":packet,"progress":progress}))
        }
        if payload["peer"]!=peer || payload["generation"]!=x.generation || x.inbound.is_none(){return Err("Device or request changed".into())}
        let packet=payload["packet"].as_str().filter(|p|p.is_ascii() && p.len()<=LIMIT).ok_or("Transfer exceeds capacity")?;
        x.outbound=packet.to_string();
        x.response_id=x.generation.clone();
        x.inbound=None;
        if payload["synced"]==true {state.last_sync=Some(unix_seconds());}
        Ok(Value::Null)
    }
}

impl Server {
    pub(super) fn candidate(&self)->Value {
        self.exchange.candidate.as_ref().filter(|(_,expiry,_)|Instant::now()<*expiry)
          .map(|(p,_,code)|json!({"name":p.name,"code":code})).unwrap_or(Value::Null)
    }
    pub(super) fn exchange(&mut self,req:&Value,key:&str)->Value {
        self.exchange_at(req, key, Instant::now())
    }

    fn exchange_at(&mut self,req:&Value,key:&str,now:Instant)->Value {
        let x=&mut self.exchange;
        if req["action"]=="workspace_claim" {
            if let Some((code,expiry))=self.invitation {
                if self.identity.phone.as_ref().is_none_or(|phone| !phone.workspace && phone.pending.is_none()) && Instant::now()<expiry && hash(key)==code {
                    let Some(token)=req["token"].as_str().filter(|s|s.len()==64 && s.bytes().all(|b|b.is_ascii_hexdigit())) else{return json!({"error":"Invalid device"})};
                    let name=req["phone"].as_str().unwrap_or("Android").chars().take(48).collect();
                    let digits=format!("{:06}",u32::from_be_bytes(hash(token)[..4].try_into().unwrap())%1000000);
                    let phone=Phone{token_hash:hash(token),name,pending:None,scoped_focus_controls:true,workspace:true};
                    let previous=self.identity.phone.replace(phone);
                    if let Err(error)=write_identity(&self.path,&self.identity){
                        self.identity.phone=previous;
                        return json!({"error":error});
                    }
                    x.candidate=None;
                    self.invitation=None;
                    let pair_id=STANDARD.encode(hash(hash(token)));
                    return json!({"confirm":digits,"paired":true,"pairId":pair_id})
                }
            }
            return json!({"error":"Invitation expired"})
        }
        if !self.identity.phone.as_ref().is_some_and(|p|p.workspace && p.token_hash==hash(key)){
            if x.candidate.as_ref().is_some_and(|(p,expiry,_)|p.token_hash==hash(key)&&Instant::now()<*expiry){return json!({"waiting":true})}
            return json!({"error":"Pairing expired or revoked","revoked":true})
        }
        x.seen=Some(now);
        match req["action"].as_str() {
            Some("workspace_ping")=>json!({"connected":true,"pairId":STANDARD.encode(hash(hash(key)))}),
            // Transport-level ack cannot mark a workspace synchronized.
            Some("workspace_ack")=>json!({"connected":true}),
            Some("workspace_revoke")=>{
                let previous=self.identity.phone.take();
                if let Err(e)=write_identity(&self.path,&self.identity){self.identity.phone=previous;return json!({"error":e})}
                self.exchange=Exchange::default();
                self.last_sync=None;
                json!({"removed":true})
            }
            Some("workspace_put")=>{
                let Some(id)=req["generation"].as_str().filter(|s|s.len()==36 && Uuid::parse_str(s).is_ok()) else{return json!({"error":"Invalid transaction"})};
                let Some(final_chunk) = req["final"].as_bool() else { return json!({"error":"Invalid chunk"}) };
                let Some(chunk)=req["chunk"].as_str().filter(|s|!s.is_empty() && s.is_ascii() && s.len()<=CHUNK && (final_chunk || s.len()==CHUNK)) else{return json!({"error":"Invalid chunk"})};
                let Some(offset)=req["offset"].as_u64().and_then(|offset| usize::try_from(offset).ok()) else{return json!({"error":"Invalid offset"})};
                if x.response_id==id || (x.generation==id && x.inbound.is_some()){return json!({"accepted":true})}
                if x.generation != id && offset==0 {
                    x.inbound=None;
                    x.upload.clear();
                    x.generation=id.into();
                    x.received=None;
                    x.outbound.clear();
                    x.response_id.clear();
                    x.progress=Some(Progress::new(now));
                    x.downloaded=0;
                } else {
                    if x.generation == id && !final_chunk && offset < x.upload.len() &&
                       offset % CHUNK == 0 && x.upload.as_bytes().get(offset..offset + chunk.len()) == Some(chunk.as_bytes()) {
                        return json!({"accepted":true});
                    }
                    let end = x.upload.len() + chunk.len();
                    if x.generation != id || offset != x.upload.len() || end>LIMIT || (end==LIMIT && !final_chunk) ||
                       !x.progress.as_mut().is_some_and(|progress| progress.advance(now)) {
                        return json!({"error":"Restart transfer"});
                    }
                }
                x.upload.push_str(chunk);
                if final_chunk { x.received=Some(now);x.inbound=Some(std::mem::take(&mut x.upload)); }
                json!({"accepted":true})
            }
            Some("workspace_get") if req["generation"]==x.response_id && !x.response_id.is_empty()=>{
                let Some(offset)=req.get("offset").map_or(Some(0), |offset| offset.as_u64().and_then(|n| usize::try_from(n).ok())) else{return json!({"error":"Invalid offset"})};
                if offset > x.downloaded || offset >= x.outbound.len() || offset % CHUNK != 0 {
                    return json!({"error":"Invalid offset"});
                }
                let end=(offset+CHUNK).min(x.outbound.len());
                if offset == x.downloaded {
                    if !x.progress.as_mut().is_some_and(|progress| progress.advance(now)) {
                        return json!({"error":"Restart transfer"});
                    }
                    x.downloaded=end;
                }
                json!({"chunk":&x.outbound[offset..end],"final":end==x.outbound.len()})
            }
            _=>json!({"connected":true})
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn confirm_exchange_restart_and_revoke() {
        let path=std::env::temp_dir().join(format!("{}.json",Uuid::new_v4()));
        let mut pc=Companion::open(path.clone()).unwrap();
        assert!(pc.receive_workspace_on(0).unwrap().is_null());
        assert!(pc.address.is_none());
        let code=secret();
        let key=secret();
        let call=|pc:&Companion,request|pc.state.lock().unwrap().respond(request);
        pc.state.lock().unwrap().invitation=Some((hash(&code),Instant::now()+QR_LIFETIME));
        let claim=json!({"action":"workspace_claim","key":code,"token":key,"phone":"Android"});
        let grant=call(&pc,claim.clone());
        assert_eq!(grant["paired"],true);
        assert!(grant["pairId"].is_string());
        assert!(call(&pc,claim)["error"].is_string());
        let ping=json!({"action":"workspace_ping","key":key});
        assert_eq!(call(&pc,ping.clone())["connected"],true);
        let mut pc=Companion::open(path.clone()).unwrap();
        assert!(pc.receive_workspace_on(0).unwrap()["peer"].is_string());
        let port = pc.address.expect("startup restores the saved listener");
        TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        assert_eq!(call(&pc,ping.clone())["connected"],true);
        let generation=Uuid::new_v4().to_string();
        let upload=json!({"key":key,"action":"workspace_put","chunk":"YQ==","offset":0,"generation":generation,"final":true});
        assert_eq!(call(&pc,upload)["accepted"],true);
        let mut data=pc.workspace("receive",Value::Null).unwrap();
        assert_eq!(data["packet"],"YQ==");
        assert_eq!(call(&pc,ping.clone())["pairId"],data["peer"]);
        assert_eq!(pc.workspace("binding",data.clone()).unwrap(),data["peer"]);
        let wrong=json!({"peer":"wrong","generation":generation});
        assert!(pc.workspace("binding",wrong).is_err());
        call(&pc,json!({"key":key,"action":"workspace_ack"}));
        assert!(pc.status().unwrap()["lastSync"].is_null());
        data["packet"]=json!("Yg==");
        assert_eq!(pc.with_workspace(&data,||Ok(7)).unwrap(),7);
        let mut stale=data.clone();
        stale["generation"]=json!(Uuid::new_v4().to_string());
        assert!(pc.with_workspace::<()>(&stale,||panic!("stale commit")).is_err());
        pc.workspace("respond",data.clone()).unwrap();
        assert!(pc.with_workspace::<()>(&data,||panic!("replayed commit")).is_err());
        assert_eq!(call(&pc,json!({"key":key,"action":"workspace_get","generation":generation}))["chunk"],"Yg==");
        assert_eq!(call(&pc,json!({"key":key,"action":"workspace_revoke"}))["removed"],true);
        assert_eq!(call(&pc,ping)["revoked"],true);
        assert!(pc.with_workspace::<()>(&data,||panic!("revoked commit")).is_err());
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn legacy_upgrades_replace_the_pair_only_after_durable_confirmation() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        std::fs::create_dir(&dir).unwrap();
        let path = dir.join("pairing.json");
        let pc = Companion::open(path.clone()).unwrap();
        let legacy = secret();
        let new_key = secret();
        {
            let mut state = pc.state.lock().unwrap();
            state.identity.phone = Some(Phone {
                workspace: false, name: "Old calendar phone".into(), token_hash: hash(&legacy),
                pending: None, scoped_focus_controls: true,
            });
            write_identity(&path, &state.identity).unwrap();
        }
        let call = |request| pc.state.lock().unwrap().respond(request);
        let claim = || {
            let invitation = pc.prepare_invitation(vec!["192.168.0.1".into()], PORT, true).unwrap();
            assert!(invitation["qr"].as_str().unwrap().starts_with("data:image/svg+xml;base64,"));
            let code = secret();
            let (_, expires) = pc.state.lock().unwrap().invitation.expect("upgrade must create a claimable QR");
            pc.state.lock().unwrap().invitation = Some((hash(&code), expires));
            call(json!({"action":"workspace_claim", "key":code, "token":new_key, "phone":"New Android"}))["confirm"].clone()
        };
        let status = pc.status().unwrap();
        assert_eq!(status["workspace"], false);
        assert_eq!(status["phone"], "Old calendar phone");
        let saved_path = dir.join("backup.json");
        std::fs::rename(&path, &saved_path).unwrap();
        std::fs::create_dir(&path).unwrap();
        let failed = call({
            let invitation = pc.prepare_invitation(vec!["192.168.0.1".into()], PORT, true).unwrap();
            assert!(invitation["qr"].as_str().unwrap().starts_with("data:image/svg+xml;base64,"));
            let code = secret();
            let (_, expires) = pc.state.lock().unwrap().invitation.expect("upgrade must create a claimable QR");
            pc.state.lock().unwrap().invitation = Some((hash(&code), expires));
            json!({"action":"workspace_claim", "key":code, "token":new_key, "phone":"New Android"})
        });
        assert!(failed["error"].is_string());
        assert_eq!(pc.status().unwrap()["phone"], "Old calendar phone");
        std::fs::remove_dir(&path).unwrap();
        std::fs::rename(&saved_path, &path).unwrap();
        let _ = claim();
        let ping = || call(json!({"action":"workspace_ping", "key":new_key}));
        assert_eq!(ping()["connected"], true);
        let reopened = Companion::open(path).unwrap();
        assert_eq!(reopened.status().unwrap()["phone"], "New Android");
        assert_eq!(reopened.status().unwrap()["workspace"], true);
        let request = json!({"action":"workspace_ping", "key":legacy});
        assert_eq!(reopened.state.lock().unwrap().respond(request)["revoked"], true);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn progress_requires_ordered_authenticated_chunks_and_expires_on_a_gap() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        std::fs::create_dir(&dir).unwrap();
        let pc = Companion::open(dir.join("pairing.json")).unwrap();
        let mut server = pc.state.lock().unwrap();
        let key = secret();
        server.identity.phone = Some(Phone {
            workspace: true,
            name: "Synthetic phone".into(),
            token_hash: hash(&key),
            pending: None,
            scoped_focus_controls: true,
        });
        let start = Instant::now();
        let at = |ms| start + Duration::from_millis(ms);
        let generation = Uuid::new_v4().to_string();
        let full = "A".repeat(CHUNK);
        let upload = |offset, chunk: &str, final_chunk| json!({
            "action": "workspace_put", "generation": generation, "offset": offset,
            "chunk": chunk, "final": final_chunk,
        });
        assert!(server.exchange_at(&upload(0, "A", false), &key, at(0))["error"].is_string());
        assert_eq!(server.exchange_at(&upload(0, &full, false), &key, at(0))["accepted"], true);
        assert_eq!(server.exchange_at(&upload(CHUNK, &full, false), &key, at(2600))["accepted"], true);
        assert_eq!(server.exchange_at(&upload(CHUNK, &full, false), &key, at(4500))["accepted"], true);
        let ping = json!({"action":"workspace_ping"});
        assert_eq!(server.exchange_at(&ping, &key, at(4600))["connected"], true);
        assert!(server.exchange_at(&upload(2 * CHUNK, "AAAA", true), &secret(), at(4700))["error"].is_string());
        let progress = server.exchange.progress.as_ref().unwrap();
        assert_eq!(progress.report(at(4800)), json!({"ageMs": 4800, "idleMs": 2200}));
        assert_eq!(server.exchange_at(&upload(2 * CHUNK, "AAAA", true), &key, at(5000))["accepted"], true);
        assert_eq!(server.exchange.inbound.as_ref().unwrap().len(), 2 * CHUNK + 4);

        // A response uses the same contiguous traffic window and has no new
        // progress on retry, invalid offset or polling for an unready reply.
        server.exchange.response_id = generation.clone();
        server.exchange.outbound = "A".repeat(2 * CHUNK + 4);
        let download = |offset| json!({"action":"workspace_get", "generation":generation, "offset":offset});
        assert!(server.exchange_at(&download(CHUNK), &key, at(5100))["error"].is_string());
        assert_eq!(server.exchange_at(&download(0), &key, at(7400))["final"], false);
        assert_eq!(server.exchange_at(&download(0), &key, at(9800))["final"], false);
        assert_eq!(server.exchange_at(&download(CHUNK), &key, at(9900))["final"], false);
        assert!(server.exchange_at(&download(2 * CHUNK), &key, at(12900))["error"].is_string());
        assert_eq!(server.exchange.progress.as_ref().unwrap().report(at(12900))["idleMs"], 3000);

        let other = Uuid::new_v4().to_string();
        let first = json!({"action":"workspace_put", "generation":other, "offset":0, "chunk":full, "final":false});
        assert_eq!(server.exchange_at(&first, &key, at(13000))["accepted"], true);
        let last = json!({"action":"workspace_put", "generation":other, "offset":CHUNK, "chunk":"AAAA", "final":true});
        assert!(server.exchange_at(&last, &key, at(16000))["error"].is_string());
        assert!(server.exchange.inbound.is_none());
        drop(server);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
