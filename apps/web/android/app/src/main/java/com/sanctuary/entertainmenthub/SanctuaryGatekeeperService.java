package com.sanctuary.entertainmenthub;

import android.accessibilityservice.AccessibilityService;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.view.accessibility.AccessibilityEvent;
import android.widget.Toast;

import java.util.HashSet;
import java.util.Set;

/**
 * Lightweight, privacy-safe Gatekeeper service:
 * - Listens ONLY to TYPE_WINDOW_STATE_CHANGED (canRetrieveWindowContent=false).
 * - Never reads screen text, passwords, messages, or keystrokes.
 * - Redirects direct launches of YouTube/TikTok (and optional Instagram) into Sanctuary Hub.
 */
public class SanctuaryGatekeeperService extends AccessibilityService {

    private long lastRedirectAt = 0L;
    private String lastRedirectPkg = "";
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private Set<String> defaultBlocked() {
        Set<String> set = new HashSet<>();
        set.add("com.google.android.youtube");
        set.add("com.zhiliaoapp.musically");
        set.add("com.ss.android.ugc.trill");
        return set;
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null || event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            return;
        }
        CharSequence pkgSeq = event.getPackageName();
        if (pkgSeq == null) return;
        String pkg = pkgSeq.toString();

        // Never intercept ourselves or system UI
        if (pkg.equals(getPackageName())
                || pkg.equals("com.android.systemui")
                || pkg.equals("com.android.settings")) {
            return;
        }

        SharedPreferences prefs = getSharedPreferences(SanctuaryEmbedPlugin.PREFS_NAME, MODE_PRIVATE);
        boolean enabled = prefs.getBoolean(SanctuaryEmbedPlugin.KEY_ENABLED, true);
        if (!enabled) return;

        Set<String> blocked = prefs.getStringSet(SanctuaryEmbedPlugin.KEY_BLOCKED, defaultBlocked());
        if (blocked == null || !blocked.contains(pkg)) return;

        long now = System.currentTimeMillis();
        if (pkg.equals(lastRedirectPkg) && now - lastRedirectAt < 1500L) {
            return;
        }
        lastRedirectPkg = pkg;
        lastRedirectAt = now;

        // Bring Sanctuary Hub straight to the front
        Intent launch = new Intent(this, MainActivity.class);
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_SINGLE_TOP
                | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        launch.putExtra("sanctuary_redirect_from", pkg);
        startActivity(launch);

        mainHandler.post(() -> Toast.makeText(
                getApplicationContext(),
                "Open YouTube & TikTok inside Sanctuary so your AI timer stays active.",
                Toast.LENGTH_SHORT
        ).show());
    }

    @Override
    public void onInterrupt() {
        // No persistent state to clean up
    }
}
