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

        // Never intercept ourselves or critical system / phone / launcher / keyboard apps
        if (pkg.equals(getPackageName())
                || isSystemSafePackage(pkg)) {
            return;
        }

        SharedPreferences prefs = getSharedPreferences(SanctuaryEmbedPlugin.PREFS_NAME, MODE_PRIVATE);
        boolean enabled = prefs.getBoolean(SanctuaryEmbedPlugin.KEY_ENABLED, false);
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

        final boolean isInstaller = pkg.equals("com.android.vending")
                || pkg.equals("com.google.android.packageinstaller")
                || pkg.equals("com.android.packageinstaller");
        mainHandler.post(() -> Toast.makeText(
                getApplicationContext(),
                isInstaller
                        ? "App downloads paused by Sanctuary Phone Guard. Tap Restore Normal in Settings anytime."
                        : "Blocked by Sanctuary Phone Guard — use Sanctuary or tap Restore Normal anytime.",
                Toast.LENGTH_SHORT
        ).show());
    }

    static boolean isSystemSafePackage(String pkg) {
        if (pkg == null) return true;
        String lower = pkg.toLowerCase();
        return lower.equals("com.android.systemui")
                || lower.equals("com.android.settings")
                || lower.equals("com.android.phone")
                || lower.equals("com.android.dialer")
                || lower.equals("com.google.android.dialer")
                || lower.equals("com.android.contacts")
                || lower.equals("com.android.mms")
                || lower.equals("com.android.apps.messaging")
                || lower.equals("com.google.android.apps.messaging")
                || lower.equals("com.android.emergency")
                || lower.contains("launcher")
                || lower.contains("inputmethod")
                || lower.contains("keyboard");
    }

    @Override
    public void onInterrupt() {
        // No persistent state to clean up
    }
}
