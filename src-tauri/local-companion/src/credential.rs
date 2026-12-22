// DPAPI binds the pairing identity to the signed-in Windows user.
use std::ptr::{null,null_mut};
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::Cryptography::{CryptProtectData,CryptUnprotectData,CRYPT_INTEGER_BLOB,CRYPTPROTECT_UI_FORBIDDEN},
};

pub fn transform(mut bytes:Vec<u8>,protect:bool)->Result<Vec<u8>,String>{
    let input=CRYPT_INTEGER_BLOB{cbData:bytes.len().try_into().map_err(|_|"Identity too large")?,pbData:bytes.as_mut_ptr()};
    let mut output=CRYPT_INTEGER_BLOB{cbData:0,pbData:null_mut()};
    // SAFETY: input storage stays alive through the call. DPAPI owns the
    // result until LocalFree. No UI or machine-wide protection is requested.
    unsafe {
        let ok=if protect {
            CryptProtectData(&input,null(),null(),null_mut(),null(),CRYPTPROTECT_UI_FORBIDDEN,&mut output)
        } else {
            CryptUnprotectData(&input,null_mut(),null(),null_mut(),null(),CRYPTPROTECT_UI_FORBIDDEN,&mut output)
        };
        if ok==0 || output.pbData.is_null(){return Err("Windows could not access the pairing credential.".into())}
        let data=std::slice::from_raw_parts(output.pbData,output.cbData as usize).to_vec();
        LocalFree(output.pbData.cast());
        Ok(data)
    }
}
