package dev.journey.test;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

// Drive the packaged app through the visible pilot controls in a clean debug profile.
// No storage access, injected credentials, replacement bridges or synthetic clock.
public final class Probe extends Instrumentation {
    private String stage;
    private WebView web;
    private String step = "launch";

    @Override public void onCreate(Bundle args) {
        super.onCreate(args);
        stage = args.getString("stage", "");
        start();
    }

    private WebView locate(View view) {
        if (view instanceof WebView) return (WebView)view;
        if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup)view;
            for (int i = 0; i < group.getChildCount(); i++) {
                WebView nested = locate(group.getChildAt(i));
                if (nested != null) return nested;
            }
        }
        return null;
    }

    private String query(String javascript) throws Exception {
        ArrayBlockingQueue<String> reply = new ArrayBlockingQueue<>(1);
        runOnMainSync(() -> web.evaluateJavascript(javascript, reply::offer));
        String value = reply.poll(120, TimeUnit.SECONDS);
        if (value == null) throw new IllegalStateException("WebView timeout");
        return value;
    }

    private void await(String label, String expression) throws Exception {
        step = label;
        Bundle update = new Bundle();
        update.putString("step", label);
        sendStatus(1, update);
        long deadline = SystemClock.elapsedRealtime() + 160000;
        while (SystemClock.elapsedRealtime() < deadline) {
            if ("true".equals(query(expression))) return;
            if ("true".equals(query("!!document.querySelector('.sf-pilot [role=alert]')")))
                throw new IllegalStateException("Panel reported a failure");
            SystemClock.sleep(500);
        }
        throw new IllegalStateException("Control unavailable");
    }

    private void click(String label) throws Exception {
        await(label, "(()=>{const b=[...document.querySelectorAll('.pilot-open,.sf-pilot button')]" +
            ".find(x=>x.innerText.trim()===" + JSONObject.quote(label) +
            " && !x.matches(':disabled') && x.getClientRects().length);if(!b)return false;b.click();return true})()");
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        result.putString("stage", stage);
        try {
            String pkg = "io.github.gaganaweerakoon.studyflow.connectedpilot";
            if (!pkg.equals(getTargetContext().getPackageName()) ||
                !("create".equals(stage) || "reopen".equals(stage))) throw new IllegalArgumentException();
            Intent start = new Intent(Intent.ACTION_MAIN).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                .setClassName(pkg, "io.github.gaganaweerakoon.studyflow.MainActivity");
            Activity activity = startActivitySync(start);
            runOnMainSync(() -> web = locate(activity.findViewById(android.R.id.content)));
            if (web == null) throw new IllegalStateException("No WebView");
            click("Connect devices · Test");
            if ("create".equals(stage)) {
                click("Create Physics task and 90 min plan");
                click("Start subject timer");
                await("active timer", "!!document.querySelector('.sf-pilot')?.innerText.includes('Focusing')");
                SystemClock.sleep(3500);
                click("Finish");
                click("Complete task");
            }
            String panel = "document.querySelector('.sf-pilot')?.innerText || ''";
            await("durable subject task plan timer", "(()=>{const t=" + panel +
                ";return ['Mechanics exercise','Physics','90 min planned','1 milestone complete','5 local only','0 pending']" +
                ".every(x=>t.includes(x)) && /[1-9][0-9]*(\\.[0-9]+)? active seconds/.test(t)})()");
            result.putString("active", query("("+panel+").match(/[0-9.]+ active seconds/)[0]"));
            result.putString("result", "PASS");
            finish(Activity.RESULT_OK, result);
        } catch (Throwable failure) {
            result.putString("step", step);
            result.putString("error", failure.getClass().getSimpleName());
            if (failure instanceof IllegalStateException &&
                ("Control unavailable".equals(failure.getMessage()) || "WebView timeout".equals(failure.getMessage())
                  || "Panel reported a failure".equals(failure.getMessage())))
                result.putString("reason", failure.getMessage());
            result.putString("result", "FAIL");
            finish(Activity.RESULT_CANCELED, result);
        }
    }
}
