package com.sanctuary.entertainmenthub;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.net.Uri;
import android.provider.Settings;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;

@CapacitorPlugin(name = "SanctuaryEmbed")
public class SanctuaryEmbedPlugin extends Plugin {

    public static final String PREFS_NAME = "sanctuary_gatekeeper_prefs";
    public static final String KEY_ENABLED = "gatekeeper_enabled";
    public static final String KEY_BLOCKED = "blocked_packages";
    public static final String KEY_VAULT_LOCKED = "vault_locked";
    public static final String KEY_BLOCK_DOWNLOADS = "block_downloads";

    private static final String MOBILE_CHROME_UA =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Mobile Safari/537.36";
    private static final String DESKTOP_CHROME_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    private static WeakReference<SanctuaryEmbedPlugin> sActivePlugin = new WeakReference<>(null);
    private static WeakReference<WebView> sActiveWebView = new WeakReference<>(null);

    private WebView embeddedWebView;
    private FrameLayout fullscreenContainer;
    private View customFullscreenView;
    private WebChromeClient.CustomViewCallback customViewCallback;

    private volatile String lastKnownUrl = "";
    private volatile String lastKnownTitle = "";
    private final ExecutorService executor = Executors.newCachedThreadPool();

    public static boolean handleBackPressed() {
        SanctuaryEmbedPlugin plugin = sActivePlugin.get();
        if (plugin != null && plugin.customFullscreenView != null) {
            plugin.exitFullscreenOnUi();
            return true;
        }
        WebView wv = sActiveWebView.get();
        if (wv != null && wv.getVisibility() == WebView.VISIBLE && wv.canGoBack()) {
            wv.goBack();
            return true;
        }
        return false;
    }

    private void enterFullscreenOnUi(View view, WebChromeClient.CustomViewCallback callback) {
        Activity activity = getActivity();
        if (activity == null) {
            if (callback != null) callback.onCustomViewHidden();
            return;
        }
        activity.runOnUiThread(() -> {
            if (customFullscreenView != null) {
                if (callback != null) callback.onCustomViewHidden();
                return;
            }
            customFullscreenView = view;
            customViewCallback = callback;

            ViewGroup root = activity.findViewById(android.R.id.content);
            if (fullscreenContainer == null) {
                fullscreenContainer = new FrameLayout(activity);
                fullscreenContainer.setBackgroundColor(Color.BLACK);
            } else {
                fullscreenContainer.removeAllViews();
                if (fullscreenContainer.getParent() instanceof ViewGroup) {
                    ((ViewGroup) fullscreenContainer.getParent()).removeView(fullscreenContainer);
                }
            }

            fullscreenContainer.addView(
                    view,
                    new FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT
                    )
            );
            root.addView(
                    fullscreenContainer,
                    new FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT
                    )
            );
            fullscreenContainer.bringToFront();

            if (embeddedWebView != null) {
                embeddedWebView.setVisibility(View.INVISIBLE);
            }

            Window window = activity.getWindow();
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
            if (controller != null) {
                controller.hide(WindowInsetsCompat.Type.systemBars());
                controller.setSystemBarsBehavior(
                        WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                );
            }
            activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR);
        });
    }

    private void exitFullscreenOnUi() {
        Activity activity = getActivity();
        if (activity == null) return;
        activity.runOnUiThread(() -> {
            if (customFullscreenView == null) return;
            try {
                if (fullscreenContainer != null) {
                    fullscreenContainer.removeAllViews();
                    if (fullscreenContainer.getParent() instanceof ViewGroup) {
                        ((ViewGroup) fullscreenContainer.getParent()).removeView(fullscreenContainer);
                    }
                }
                if (embeddedWebView != null) {
                    embeddedWebView.setVisibility(View.VISIBLE);
                    embeddedWebView.bringToFront();
                }
                Window window = activity.getWindow();
                WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
                if (controller != null) {
                    controller.show(WindowInsetsCompat.Type.systemBars());
                }
                activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                if (customViewCallback != null) {
                    customViewCallback.onCustomViewHidden();
                }
            } catch (Exception ignored) {
            } finally {
                customFullscreenView = null;
                customViewCallback = null;
            }
        });
    }

    private boolean isPrivateHost(String host) {
        if (host == null || host.isEmpty()) return true;
        String h = host.toLowerCase(Locale.ROOT);
        if (h.equals("localhost") || h.equals("0.0.0.0") || h.equals("::1") || h.equals("[::1]")
                || h.startsWith("127.") || h.startsWith("10.")
                || h.startsWith("192.168.") || h.startsWith("169.254.")) {
            return true;
        }
        if (h.startsWith("172.")) {
            String[] parts = h.split("\\.");
            if (parts.length >= 2) {
                try {
                    int second = Integer.parseInt(parts[1]);
                    return second >= 16 && second <= 31;
                } catch (NumberFormatException ignored) {
                    return false;
                }
            }
        }
        return false;
    }

    private boolean isTikTokHost(String rawUrl) {
        try {
            Uri uri = Uri.parse(rawUrl);
            String host = uri.getHost();
            if (host == null) return false;
            String h = host.toLowerCase(Locale.ROOT);
            return h.equals("tiktok.com") || h.endsWith(".tiktok.com");
        } catch (Exception e) {
            return false;
        }
    }

    private String validateUrl(String raw, boolean allowAnyHttps) {
        if (raw == null || raw.trim().isEmpty()) return null;
        try {
            Uri uri = Uri.parse(raw.trim());
            if (!"https".equalsIgnoreCase(uri.getScheme())) return null;
            String host = uri.getHost();
            if (isPrivateHost(host)) return null;
            if (allowAnyHttps) return uri.toString();
            String h = host.toLowerCase(Locale.ROOT);
            boolean allowed = h.equals("youtube.com") || h.endsWith(".youtube.com")
                    || h.equals("tiktok.com") || h.endsWith(".tiktok.com");
            return allowed ? uri.toString() : null;
        } catch (Exception e) {
            return null;
        }
    }

    private FrameLayout.LayoutParams buildLayoutParams(Activity activity, double x, double y, double w, double h) {
        float density = activity.getResources().getDisplayMetrics().density;
        int left = Math.max(0, (int) Math.round(x * density));
        int top = Math.max(0, (int) Math.round(y * density));
        int width = Math.max((int) Math.round(120 * density), (int) Math.round(w * density));
        int height = Math.max((int) Math.round(160 * density), (int) Math.round(h * density));

        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(width, height);
        lp.gravity = Gravity.TOP | Gravity.START;
        lp.leftMargin = left;
        lp.topMargin = top;
        return lp;
    }

    private boolean isSameSiteFamily(String urlA, String urlB) {
        try {
            if (urlA == null || urlB == null || urlA.isEmpty() || urlB.isEmpty()) return false;
            Uri a = Uri.parse(urlA);
            Uri b = Uri.parse(urlB);
            String ha = a.getHost() != null ? a.getHost().toLowerCase(Locale.ROOT) : "";
            String hb = b.getHost() != null ? b.getHost().toLowerCase(Locale.ROOT) : "";
            if (ha.isEmpty() || hb.isEmpty()) return false;
            if (ha.equals(hb)) return true;
            boolean ytA = ha.equals("youtube.com") || ha.endsWith(".youtube.com");
            boolean ytB = hb.equals("youtube.com") || hb.endsWith(".youtube.com");
            boolean ttA = ha.equals("tiktok.com") || ha.endsWith(".tiktok.com");
            boolean ttB = hb.equals("tiktok.com") || hb.endsWith(".tiktok.com");
            return (ytA && ytB) || (ttA && ttB);
        } catch (Exception e) {
            return false;
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    @PluginMethod
    public void mountSite(PluginCall call) {
        String rawUrl = call.getString("url", "");
        boolean allowAnyHttps = Boolean.TRUE.equals(call.getBoolean("allowAnyHttps", false));
        boolean keepCurrentUrl = Boolean.TRUE.equals(call.getBoolean("keepCurrentUrl", false));
        String validated = validateUrl(rawUrl, allowAnyHttps);
        if (validated == null) {
            call.reject("URL is not allowed inside Sanctuary WebView.");
            return;
        }

        double x = call.getDouble("x", 0.0);
        double y = call.getDouble("y", 0.0);
        double width = call.getDouble("width", 360.0);
        double height = call.getDouble("height", 600.0);
        boolean forTikTok = isTikTokHost(validated);
        String desiredUa = forTikTok ? DESKTOP_CHROME_UA : MOBILE_CHROME_UA;

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }

        sActivePlugin = new WeakReference<>(this);

        activity.runOnUiThread(() -> {
            try {
                ViewGroup root = activity.findViewById(android.R.id.content);
                FrameLayout.LayoutParams lp = buildLayoutParams(activity, x, y, width, height);

                if (embeddedWebView == null) {
                    WebView wv = new WebView(activity);
                    wv.setBackgroundColor(Color.parseColor("#07080a"));

                    WebSettings settings = wv.getSettings();
                    settings.setJavaScriptEnabled(true);
                    settings.setDomStorageEnabled(true);
                    settings.setDatabaseEnabled(true);
                    settings.setAllowContentAccess(true);
                    settings.setJavaScriptCanOpenWindowsAutomatically(true);
                    settings.setMediaPlaybackRequiresUserGesture(false);
                    settings.setLoadWithOverviewMode(true);
                    settings.setUseWideViewPort(true);
                    settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
                    settings.setUserAgentString(desiredUa);
                    settings.setSupportMultipleWindows(false);

                    CookieManager cm = CookieManager.getInstance();
                    cm.setAcceptCookie(true);
                    cm.setAcceptThirdPartyCookies(wv, true);

                    wv.setWebChromeClient(new WebChromeClient() {
                        @Override
                        public void onShowCustomView(View view, CustomViewCallback callback) {
                            enterFullscreenOnUi(view, callback);
                        }

                        @Override
                        public void onHideCustomView() {
                            exitFullscreenOnUi();
                        }
                    });
                    wv.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
                        SharedPreferences prefs = activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                        boolean blockDownloads = prefs.getBoolean(KEY_BLOCK_DOWNLOADS, false);
                        if (blockDownloads) {
                            activity.runOnUiThread(() -> Toast.makeText(
                                    activity,
                                    "Downloads are paused inside Sanctuary Guard.",
                                    Toast.LENGTH_SHORT
                            ).show());
                        }
                    });
                    wv.setWebViewClient(new WebViewClient() {
                        @Override
                        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                            Uri u = request.getUrl();
                            String scheme = u.getScheme() != null ? u.getScheme().toLowerCase(Locale.ROOT) : "";
                            if ("https".equals(scheme) || "http".equals(scheme)) {
                                SharedPreferences prefs = activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                                boolean blockDownloads = prefs.getBoolean(KEY_BLOCK_DOWNLOADS, false);
                                if (blockDownloads) {
                                    String host = u.getHost() != null ? u.getHost().toLowerCase(Locale.ROOT) : "";
                                    String path = u.getPath() != null ? u.getPath().toLowerCase(Locale.ROOT) : "";
                                    if ((host.equals("play.google.com") && path.startsWith("/store/apps"))
                                            || path.endsWith(".apk")) {
                                        activity.runOnUiThread(() -> Toast.makeText(
                                                activity,
                                                "App downloads are paused inside Sanctuary Guard.",
                                                Toast.LENGTH_SHORT
                                        ).show());
                                        return true;
                                    }
                                }
                                return false;
                            }
                            // Block external intent:// / vnd.youtube:// / snssdk:// escapes so user stays inside Sanctuary!
                            return true;
                        }

                        @Override
                        public void onPageFinished(WebView view, String url) {
                            super.onPageFinished(view, url);
                            if (url != null) lastKnownUrl = url;
                            String title = view.getTitle();
                            if (title != null) lastKnownTitle = title;
                            CookieManager.getInstance().flush();
                        }

                        @Override
                        public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                            super.doUpdateVisitedHistory(view, url, isReload);
                            if (url != null) lastKnownUrl = url;
                            String title = view.getTitle();
                            if (title != null) lastKnownTitle = title;
                        }
                    });

                    root.addView(wv, lp);
                    embeddedWebView = wv;
                    sActiveWebView = new WeakReference<>(wv);
                    lastKnownUrl = validated;
                    wv.loadUrl(validated);
                } else {
                    if (customFullscreenView != null) {
                        exitFullscreenOnUi();
                    }
                    WebSettings settings = embeddedWebView.getSettings();
                    if (!desiredUa.equals(settings.getUserAgentString())) {
                        settings.setUserAgentString(desiredUa);
                    }
                    embeddedWebView.setLayoutParams(lp);
                    embeddedWebView.setVisibility(View.VISIBLE);
                    embeddedWebView.onResume();
                    boolean shouldKeep = keepCurrentUrl && isSameSiteFamily(lastKnownUrl, validated);
                    if (!shouldKeep && !validated.equals(lastKnownUrl)) {
                        lastKnownUrl = validated;
                        embeddedWebView.loadUrl(validated);
                    }
                    embeddedWebView.bringToFront();
                }
                call.resolve();
            } catch (Exception e) {
                call.reject("Failed to mount Android WebView: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void resizeSite(PluginCall call) {
        double x = call.getDouble("x", 0.0);
        double y = call.getDouble("y", 0.0);
        double width = call.getDouble("width", 0.0);
        double height = call.getDouble("height", 0.0);

        if (width < 40.0 || height < 40.0) {
            call.resolve();
            return;
        }

        Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }

        activity.runOnUiThread(() -> {
            if (embeddedWebView != null && customFullscreenView == null) {
                embeddedWebView.setLayoutParams(buildLayoutParams(activity, x, y, width, height));
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void hideSite(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            if (customFullscreenView != null) {
                exitFullscreenOnUi();
            }
            if (embeddedWebView != null) {
                embeddedWebView.setVisibility(View.GONE);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void unmountSite(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }

        activity.runOnUiThread(() -> {
            if (customFullscreenView != null) {
                exitFullscreenOnUi();
            }
            if (embeddedWebView != null) {
                try {
                    ViewGroup parent = (ViewGroup) embeddedWebView.getParent();
                    if (parent != null) parent.removeView(embeddedWebView);
                    embeddedWebView.stopLoading();
                    embeddedWebView.onPause();
                    embeddedWebView.destroy();
                } catch (Exception ignored) {
                }
                embeddedWebView = null;
                sActiveWebView.clear();
                lastKnownUrl = "";
                lastKnownTitle = "";
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void getSiteUrl(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || embeddedWebView == null) {
            JSObject out = new JSObject();
            out.put("url", lastKnownUrl.isEmpty() ? JSONObject.NULL : lastKnownUrl);
            out.put("title", lastKnownTitle);
            call.resolve(out);
            return;
        }

        activity.runOnUiThread(() -> {
            if (embeddedWebView == null) {
                JSObject out = new JSObject();
                out.put("url", JSONObject.NULL);
                call.resolve(out);
                return;
            }
            embeddedWebView.evaluateJavascript("window.location.href", value -> {
                String resolved = lastKnownUrl;
                if (value != null && value.length() >= 2 && value.startsWith("\"") && value.endsWith("\"")) {
                    try {
                        resolved = new JSONArray("[" + value + "]").getString(0);
                        lastKnownUrl = resolved;
                    } catch (Exception ignored) {
                    }
                }
                String title = embeddedWebView != null ? embeddedWebView.getTitle() : lastKnownTitle;
                if (title != null) lastKnownTitle = title;
                JSObject out = new JSObject();
                out.put("url", (resolved == null || resolved.isEmpty()) ? JSONObject.NULL : resolved);
                out.put("title", lastKnownTitle != null ? lastKnownTitle : "");
                call.resolve(out);
            });
        });
    }

    private String readStreamText(InputStream rawStream, String encoding, int maxBytes) throws Exception {
        InputStream in = rawStream;
        if (encoding != null && encoding.toLowerCase(Locale.ROOT).contains("gzip")) {
            in = new GZIPInputStream(rawStream);
        }
        try (InputStream stream = in; ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int total = 0;
            int n;
            while ((n = stream.read(buf)) != -1) {
                bos.write(buf, 0, n);
                total += n;
                if (total >= maxBytes) break;
            }
            return bos.toString(StandardCharsets.UTF_8.name());
        }
    }

    private String httpGetTextWithRedirects(String urlStr, int timeoutMs) throws Exception {
        String current = urlStr;
        for (int hop = 0; hop < 5; hop++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setRequestProperty("User-Agent", DESKTOP_CHROME_UA);
            conn.setRequestProperty("Accept-Encoding", "gzip");
            conn.setRequestProperty("Accept-Language", "en-US,en;q=0.9");
            conn.setRequestProperty("Accept", "application/rss+xml,application/atom+xml,application/xml,text/xml,text/html,*/*;q=0.8");
            try {
                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    if (loc == null || loc.trim().isEmpty()) {
                        throw new Exception("Redirect without Location header");
                    }
                    URL nextUrl = new URL(new URL(current), loc.trim());
                    String host = nextUrl.getHost();
                    if (isPrivateHost(host)) {
                        throw new Exception("Blocked redirect to private host");
                    }
                    current = nextUrl.toString();
                    continue;
                }
                if (code < 200 || code >= 300) {
                    throw new Exception("HTTP " + code);
                }
                return readStreamText(conn.getInputStream(), conn.getContentEncoding(), 1_600_000);
            } finally {
                conn.disconnect();
            }
        }
        throw new Exception("Too many redirects");
    }

    @PluginMethod
    public void httpFetchText(PluginCall call) {
        String rawUrl = call.getString("url", "").trim();
        if (rawUrl.isEmpty()) {
            call.reject("Missing url");
            return;
        }
        try {
            Uri uri = Uri.parse(rawUrl);
            String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
            if (!"https".equals(scheme) && !"http".equals(scheme)) {
                call.reject("Only http/https URLs allowed");
                return;
            }
            if (isPrivateHost(uri.getHost())) {
                call.reject("Private hosts blocked in httpFetchText");
                return;
            }
        } catch (Exception e) {
            call.reject("Invalid URL");
            return;
        }

        executor.execute(() -> {
            try {
                String text = httpGetTextWithRedirects(rawUrl, 12000);
                JSObject out = new JSObject();
                out.put("status", 200);
                out.put("text", text);
                call.resolve(out);
            } catch (Exception e) {
                call.reject("Fetch failed: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void lanSyncRequest(PluginCall call) {
        String rawUrl = call.getString("url", "").trim();
        String method = call.getString("method", "GET").trim().toUpperCase(Locale.ROOT);
        String body = call.getString("body", "");

        try {
            Uri uri = Uri.parse(rawUrl);
            String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
            if (!"http".equals(scheme) && !"https".equals(scheme)) {
                call.reject("Only http/https LAN URLs allowed");
                return;
            }
            if (!isPrivateHost(uri.getHost())) {
                call.reject("lanSyncRequest is restricted strictly to local LAN / PC addresses.");
                return;
            }
        } catch (Exception e) {
            call.reject("Invalid LAN URL");
            return;
        }

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(rawUrl).openConnection();
                conn.setRequestMethod("POST".equals(method) ? "POST" : "GET");
                conn.setConnectTimeout(4000);
                conn.setReadTimeout(6000);
                conn.setRequestProperty("Accept", "application/json");
                if ("POST".equals(method)) {
                    conn.setDoOutput(true);
                    conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                    byte[] payload = (body != null ? body : "{}").getBytes(StandardCharsets.UTF_8);
                    conn.setFixedLengthStreamingMode(payload.length);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(payload);
                    }
                }
                int code = conn.getResponseCode();
                InputStream stream = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
                String text = stream != null ? readStreamText(stream, conn.getContentEncoding(), 4_000_000) : "";
                JSObject out = new JSObject();
                out.put("ok", code >= 200 && code < 300);
                out.put("status", code);
                out.put("text", text);
                call.resolve(out);
            } catch (Exception e) {
                call.reject("LAN sync failed: " + e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    private String unescapeJsonStr(String raw) {
        try {
            return new JSONArray("[\"" + raw + "\"]").getString(0);
        } catch (Exception e) {
            return raw.replace("\\n", " ").replace("\\\"", "\"").replace("\\\\", "\\");
        }
    }

    @PluginMethod
    public void fetchYouTubeInfo(PluginCall call) {
        String id = call.getString("videoId", "").trim();
        if (!id.matches("^[a-zA-Z0-9_-]{11}$")) {
            call.reject("Invalid 11-char YouTube video ID");
            return;
        }

        executor.execute(() -> {
            String title = "YouTube Video (" + id + ")";
            String author = "YouTube";
            String category = "";
            int lengthSeconds = 0;
            String description = "";
            JSArray tags = new JSArray();

            try {
                String encoded = URLEncoder.encode("https://www.youtube.com/watch?v=" + id, "UTF-8");
                String oeText = httpGetTextWithRedirects("https://www.youtube.com/oembed?url=" + encoded + "&format=json", 8000);
                JSONObject oe = new JSONObject(oeText);
                title = oe.optString("title", title);
                author = oe.optString("author_name", author);
            } catch (Exception ignored) {
            }

            try {
                String html = httpGetTextWithRedirects("https://www.youtube.com/watch?v=" + id, 10000);
                Matcher lenM = Pattern.compile("\"lengthSeconds\":\"(\\d+)\"").matcher(html);
                if (lenM.find()) lengthSeconds = Integer.parseInt(lenM.group(1));

                Matcher catM = Pattern.compile("\"category\":\"([^\"]+)\"").matcher(html);
                if (catM.find()) category = unescapeJsonStr(catM.group(1));

                Matcher descM = Pattern.compile("\"shortDescription\":\"((?:\\\\.|[^\"\\\\]){0,900})").matcher(html);
                if (descM.find()) description = unescapeJsonStr(descM.group(1));

                Matcher kwM = Pattern.compile("\"keywords\":\\[([^\\]]{0,1800})\\]").matcher(html);
                if (kwM.find()) {
                    JSONArray arr = new JSONArray("[" + kwM.group(1) + "]");
                    for (int i = 0; i < Math.min(20, arr.length()); i++) {
                        tags.put(arr.optString(i, ""));
                    }
                }
            } catch (Exception ignored) {
            }

            JSObject res = new JSObject();
            res.put("videoId", id);
            res.put("title", title);
            res.put("author", author);
            res.put("category", category);
            res.put("lengthSeconds", lengthSeconds);
            res.put("description", description);
            res.put("tags", tags);
            call.resolve(res);
        });
    }

    private boolean isAccessibilityServiceEnabled(Context ctx) {
        String expected = ctx.getPackageName() + "/" + SanctuaryGatekeeperService.class.getName();
        String shortExpected = ctx.getPackageName() + "/.SanctuaryGatekeeperService";
        String enabled = Settings.Secure.getString(
                ctx.getContentResolver(),
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
        );
        if (TextUtils.isEmpty(enabled)) return false;
        TextUtils.SimpleStringSplitter splitter = new TextUtils.SimpleStringSplitter(':');
        splitter.setString(enabled);
        while (splitter.hasNext()) {
            String component = splitter.next();
            if (component.equalsIgnoreCase(expected) || component.equalsIgnoreCase(shortExpected)) {
                return true;
            }
        }
        return false;
    }

    private Set<String> defaultBlockedPackages() {
        Set<String> set = new HashSet<>();
        set.add("com.google.android.youtube");
        set.add("com.zhiliaoapp.musically");
        set.add("com.ss.android.ugc.trill");
        return set;
    }

    @PluginMethod
    public void getGatekeeperStatus(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        boolean serviceActive = isAccessibilityServiceEnabled(ctx);
        boolean enabled = prefs.getBoolean(KEY_ENABLED, false);
        boolean vaultLocked = prefs.getBoolean(KEY_VAULT_LOCKED, false);
        boolean blockDownloads = prefs.getBoolean(KEY_BLOCK_DOWNLOADS, false);
        Set<String> blocked = prefs.getStringSet(KEY_BLOCKED, defaultBlockedPackages());

        JSArray pkgArr = new JSArray();
        if (blocked != null) {
            for (String p : blocked) pkgArr.put(p);
        }

        JSObject out = new JSObject();
        out.put("serviceActive", serviceActive);
        out.put("enabled", enabled);
        out.put("vaultLocked", vaultLocked);
        out.put("blockDownloads", blockDownloads);
        out.put("blockedPackages", pkgArr);
        call.resolve(out);
    }

    @PluginMethod
    public void setGatekeeperConfig(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        SharedPreferences.Editor editor = prefs.edit();

        if (call.getData().has("enabled")) {
            editor.putBoolean(KEY_ENABLED, Boolean.TRUE.equals(call.getBoolean("enabled", false)));
        }
        if (call.getData().has("vaultLocked")) {
            editor.putBoolean(KEY_VAULT_LOCKED, Boolean.TRUE.equals(call.getBoolean("vaultLocked", false)));
        }
        if (call.getData().has("blockDownloads")) {
            editor.putBoolean(KEY_BLOCK_DOWNLOADS, Boolean.TRUE.equals(call.getBoolean("blockDownloads", false)));
        }
        if (call.getData().has("blockedPackages")) {
            try {
                JSArray arr = call.getArray("blockedPackages");
                Set<String> set = new HashSet<>();
                for (int i = 0; i < arr.length(); i++) {
                    String pkg = arr.getString(i);
                    if (pkg != null && !pkg.trim().isEmpty()) {
                        String clean = pkg.trim();
                        if (!SanctuaryGatekeeperService.isSystemSafePackage(clean)
                                && !clean.equals(ctx.getPackageName())) {
                            set.add(clean);
                        }
                    }
                }
                editor.putStringSet(KEY_BLOCKED, set);
            } catch (Exception ignored) {
            }
        }
        editor.apply();
        getGatekeeperStatus(call);
    }

    @PluginMethod
    public void restoreNormalMode(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit()
                .putBoolean(KEY_ENABLED, false)
                .putBoolean(KEY_BLOCK_DOWNLOADS, false)
                .apply();
        getGatekeeperStatus(call);
    }

    @PluginMethod
    public void openAccessibilitySettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open Accessibility Settings: " + e.getMessage());
        }
    }

    @Override
    protected void handleOnDestroy() {
        executor.shutdownNow();
        super.handleOnDestroy();
    }
}
