package io.github.gaganaweerakoon.studyflow;

import android.app.*;
import android.os.*;
import android.content.*;
import android.content.pm.*;
import android.net.Uri;
import java.security.MessageDigest;
import java.util.concurrent.Executors;

public final class DotConsent extends Activity {
    private static final String DOT="lk.dot.focuslauncher";
    private static final String PIN="ddea713d97a018718dfc0bae942e24adbff4ffab95d5d61e63e30e1ac254166c";
    private static final Uri endpoint=Uri.parse("content://lk.dot.focuslauncher.live");
    private static volatile boolean shared;
    private static final java.util.concurrent.ExecutorService queue=Executors.newSingleThreadExecutor();
    private static SharedPreferences consent(Context c){return c.getSharedPreferences("dot_share",0);}
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        new AlertDialog.Builder(this).setTitle("Share live focus with Dot?")
            .setMessage("Send the current task, phase, elapsed and remaining seconds locally to the verified Dot Focus launcher. Titles may appear on Home. No pairing information is shared. Return here to revoke access.")
            .setPositiveButton("Allow",(d,w)->{consent(this).edit().putBoolean("allow",true).apply();finish();})
            .setNegativeButton("Disable",(d,w)->{
                consent(this).edit().putBoolean("allow",false).apply();
                publish(this,"idle","",0,0);finish();
            }).setOnCancelListener(d->finish()).show();
    }
    public static void publish(Context host,String phase,String title,int seconds,int left){
        Context c=host.getApplicationContext();
        boolean clear="idle".equals(phase);
        if(!consent(c).getBoolean("allow",false) && !clear)return;
        if(clear && !shared)return;
        shared=!clear;
        long at=SystemClock.elapsedRealtime();
        queue.execute(()->{
            try{
                PackageManager pm=c.getPackageManager();
                ProviderInfo provider=pm.resolveContentProvider(endpoint.getAuthority(),0);
                if(provider==null||!DOT.equals(provider.packageName))return;
                Signature[] certs=pm.getPackageInfo(DOT,PackageManager.GET_SIGNATURES).signatures;
                if(certs==null||certs.length!=1)return;
                StringBuilder hex=new StringBuilder();
                for(byte b:MessageDigest.getInstance("SHA-256").digest(certs[0].toByteArray()))
                    hex.append(String.format(java.util.Locale.ROOT,"%02x",b&255));
                if(!PIN.contentEquals(hex)||SystemClock.elapsedRealtime()-at>3000)return;
                if(!consent(c).getBoolean("allow",false) && !clear)return;
                Bundle b=new Bundle();
                b.putString("phase",phase);
                if(!clear){
                    b.putString("title",title.substring(0,Math.min(100,title.length())));
                    b.putInt("elapsed",seconds);
                    b.putInt("left",left);
                }
                c.getContentResolver().call(endpoint,"focus.v1",null,b);
            }catch(Exception unavailable){ /* Optional. Never affect StudyFlow saves or pairing. */ }
        });
    }
}
