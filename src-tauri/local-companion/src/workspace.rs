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
}

const LIMIT:usize=48*1024*1024;
const CHUNK:usize=256*1024;

impl Companion {
    // Serialize revocation and generation replacement with the short durable
    // commit. No LAN request is issued while the SQLite transaction is open.
    pub fn with_workspace<T>(&self, payload:&Value, commit:impl FnOnce()->Result<T,String>)->Result<T,String>{
        let state=self.state.lock().map_err(|e|e.to_string())?;
        let phone=state.identity.phone.as_ref().filter(|p|p.workspace).ok_or("Pairing revoked")?;
        let x=&state.exchange;
        if payload["peer"]!=STANDARD.encode(hash(phone.token_hash)) ||
           payload["generation"]!=x.generation || x.inbound.is_none() ||
           !x.received.is_some_and(|t| t.elapsed()<Duration::from_secs(3)) {
            return Err("Session expired before save".into())
        }
        commit()
    }

    pub fn workspace(&self, action:&str, payload:Value)->Result<Value,String>{
        let mut state=self.state.lock().map_err(|e|e.to_string())?;
        if action=="approve" {
            let Some((phone,expiry,code))=state.exchange.candidate.take() else{return Err("Invitation expired".into())};
            if Instant::now()>=expiry || payload!=code || state.identity.phone.is_some(){return Err("Check the new invitation".into())}
            state.identity.phone=Some(phone);
            if let Err(e)=write_identity(&state.path,&state.identity){state.identity.phone=None;return Err(e)}
            state.invitation=None;
            return Ok(Value::Null)
        }
        let Some(peer)=state.identity.phone.as_ref().filter(|p|p.workspace) else{return Ok(Value::Null)};
        let peer=STANDARD.encode(hash(peer.token_hash));
        if action=="binding" {
            let x=&state.exchange;
            if payload["peer"]!=peer || payload["generation"]!=x.generation || x.inbound.is_none() {
                return Err("Device or request changed".into())
            }
            return Ok(json!(peer))
        }
        let x=&mut state.exchange;
        if action=="receive" {
            return Ok(json!({"peer":peer,"generation":x.generation,"packet":x.inbound}))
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
        let x=&mut self.exchange;
        if req["action"]=="workspace_claim" {
            if let Some((code,expiry))=self.invitation {
                if self.identity.phone.is_none() && Instant::now()<expiry && hash(key)==code {
                    let Some(token)=req["token"].as_str().filter(|s|s.len()==64 && s.bytes().all(|b|b.is_ascii_hexdigit())) else{return json!({"error":"Invalid device"})};
                    let name=req["phone"].as_str().unwrap_or("Android").chars().take(48).collect();
                    let digits=format!("{:06}",u32::from_be_bytes(hash(token)[..4].try_into().unwrap())%1000000);
                    x.candidate=Some((Phone{token_hash:hash(token),name,pending:None,scoped_focus_controls:true,workspace:true},expiry,digits.clone()));
                    self.invitation=None;
                    return json!({"confirm":digits})
                }
            }
            return json!({"error":"Invitation expired"})
        }
        if !self.identity.phone.as_ref().is_some_and(|p|p.workspace && p.token_hash==hash(key)){
            if x.candidate.as_ref().is_some_and(|(p,expiry,_)|p.token_hash==hash(key)&&Instant::now()<*expiry){return json!({"waiting":true})}
            return json!({"error":"Pairing expired or revoked","revoked":true})
        }
        x.seen=Some(Instant::now());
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
                let Some(chunk)=req["chunk"].as_str().filter(|s|!s.is_empty() && s.is_ascii() && s.len()<=CHUNK) else{return json!({"error":"Invalid chunk"})};
                if x.response_id==id || (x.generation==id && x.inbound.is_some()){return json!({"accepted":true})}
                if req["offset"]==0 {
                    x.inbound=None;
                    x.upload.clear();
                    x.generation=id.into();
                    x.outbound.clear();
                    x.response_id.clear();
                }
                if x.generation!=id || req["offset"]!=x.upload.len() || x.upload.len()+chunk.len()>LIMIT{return json!({"error":"Restart transfer"})}
                x.upload.push_str(chunk);
                if req["final"]==true { x.received=Some(Instant::now());x.inbound=Some(std::mem::take(&mut x.upload)); }
                json!({"accepted":true})
            }
            Some("workspace_get") if req["generation"]==x.response_id && !x.response_id.is_empty()=>{
                let offset=req["offset"].as_u64().unwrap_or(0) as usize;
                if offset>x.outbound.len(){return json!({"error":"Invalid offset"})}
                let end=(offset+CHUNK).min(x.outbound.len());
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
        let pc=Companion::open(path.clone()).unwrap();
        let code=secret();
        let key=secret();
        let call=|pc:&Companion,request|pc.state.lock().unwrap().respond(request);
        pc.state.lock().unwrap().invitation=Some((hash(&code),Instant::now()+QR_LIFETIME));
        let claim=json!({"action":"workspace_claim","key":code,"token":key,"phone":"Android"});
        let grant=call(&pc,claim.clone());
        assert!(call(&pc,claim)["error"].is_string());
        let ping=json!({"action":"workspace_ping","key":key});
        assert_eq!(call(&pc,ping.clone())["waiting"],true);
        pc.workspace("approve",grant["confirm"].clone()).unwrap();
        let pc=Companion::open(path.clone()).unwrap();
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
}
