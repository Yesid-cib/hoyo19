package io.github.yesidcib.hoyo19;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.view.DisplayCutout;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONArray;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Locale;

/** 19 Banderas: the game from assets/www in a full-screen WebView, with the phone's back button, vibration and files. */
public class MainActivity extends Activity {
    static final String ORIGIN = "https://appassets.androidplatform.net";
    static final String START = ORIGIN + "/www/index.html";
    private static final String HOST = "appassets.androidplatform.net";
    private static final int PICK = 1, SAVE = 2;

    private FrameLayout root;
    private WebView web;
    private View cover;
    private String version = "1.0";
    private final float[] insets = new float[4];
    private ValueCallback<Uri[]> picking;
    private String saveData;
    private int saveCb;
    private long backAt;
    private int keyboard;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
        try {
            version = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException e) {
            // keeps "1.0"
        }
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);

        root = new FrameLayout(this);
        root.setOnApplyWindowInsetsListener((v, in) -> {
            readInsets(in);
            sendInsets();
            if (Build.VERSION.SDK_INT >= 30) {
                fitKeyboard(in.getInsets(WindowInsets.Type.ime()).bottom);
                // the WebView gets a smaller size instead of the keyboard's inset, so it never shrinks twice
                return new WindowInsets.Builder(in).setInsets(WindowInsets.Type.ime(), android.graphics.Insets.NONE).build();
            }
            return in;
        });
        if (Build.VERSION.SDK_INT < 30) {
            // full screen hides the keyboard from the layout before Android 11: measure what it leaves visible
            root.getViewTreeObserver().addOnGlobalLayoutListener(() -> {
                Rect r = new Rect();
                root.getWindowVisibleDisplayFrame(r);
                int h = root.getRootView().getHeight(), k = h - r.bottom;
                fitKeyboard(k > h * 0.15f ? k : 0);
            });
        }
        setContentView(root);
        newWebView();
        immersive();
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::onBack);
        }
    }

    private void newWebView() {
        keyboard = 0;
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.fairway));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setTextZoom(100);
        s.setSupportZoom(false);
        web.addJavascriptInterface(new Bridge(), "H19");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        root.addView(web, 0, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        if (cover == null) {
            cover = new View(this);
            cover.setBackgroundResource(R.drawable.splash);
            root.addView(cover, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }
        root.postDelayed(this::reveal, 8000);
        web.loadUrl(START);
    }

    /** The cover goes at the page's first frame, at once: the game's opening animation starts on the same green. */
    private void reveal() {
        final View c = cover;
        if (c == null) return;
        cover = null;
        root.removeView(c);
        getWindow().setBackgroundDrawable(null);
    }

    /** Full screen, the window no longer shrinks for the keyboard: the game does, so a field being typed in stays visible. */
    private void fitKeyboard(int px) {
        if (web == null || px == keyboard) return;
        keyboard = px;
        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) web.getLayoutParams();
        lp.bottomMargin = px;
        web.setLayoutParams(lp);
    }

    private void immersive() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.hide(WindowInsets.Type.systemBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus) immersive();
    }

    /** The camera cutout, in CSS px, for the HUD. */
    private void readInsets(WindowInsets in) {
        int l = 0, t = 0, r = 0, b = 0;
        if (Build.VERSION.SDK_INT >= 30) {
            android.graphics.Insets c = in.getInsets(WindowInsets.Type.displayCutout());
            l = c.left; t = c.top; r = c.right; b = c.bottom;
        } else if (Build.VERSION.SDK_INT >= 28) {
            DisplayCutout c = in.getDisplayCutout();
            if (c != null) { l = c.getSafeInsetLeft(); t = c.getSafeInsetTop(); r = c.getSafeInsetRight(); b = c.getSafeInsetBottom(); }
        }
        float d = getResources().getDisplayMetrics().density;
        insets[0] = l / d; insets[1] = t / d; insets[2] = r / d; insets[3] = b / d;
    }

    private void sendInsets() {
        js(String.format(Locale.US, "window.__h19Insets&&window.__h19Insets(%.1f,%.1f,%.1f,%.1f)", insets[0], insets[1], insets[2], insets[3]));
    }

    private void js(String code) {
        if (web != null) web.evaluateJavascript(code, null);
    }

    /** Back closes what the game has open; with nothing open, a second press within 2 s leaves. */
    private void onBack() {
        if (web == null) { finish(); return; }
        web.evaluateJavascript("(function(){try{return !!(window.h19Back&&window.h19Back())}catch(e){return false}})()", r -> {
            if ("true".equals(r)) return;
            long now = SystemClock.uptimeMillis();
            if (now - backAt < 2000) { finish(); return; }
            backAt = now;
            Toast.makeText(this, R.string.back_again, Toast.LENGTH_SHORT).show();
        });
    }

    /** Before Android 13; from 13 on the dispatcher callback gets back instead. */
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        onBack();
    }

    @Override
    protected void onPause() {
        js("window.__h19Pause&&window.__h19Pause()");
        if (web != null) web.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
        js("window.__h19Resume&&window.__h19Resume()");
        immersive();
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            root.removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int req, int res, Intent data) {
        if (req == PICK) {
            if (picking != null) picking.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data));
            picking = null;
        } else if (req == SAVE) {
            boolean ok = false;
            String code = "declined";
            Uri u = res == RESULT_OK && data != null ? data.getData() : null;
            if (u != null && saveData != null) {
                try (OutputStream o = open(u)) {
                    o.write(saveData.getBytes(StandardCharsets.UTF_8));
                    ok = true;
                } catch (IOException | RuntimeException e) {
                    code = "bad_request";
                }
            }
            saveData = null;
            saved(saveCb, ok, code);
        } else {
            super.onActivityResult(req, res, data);
        }
    }

    private OutputStream open(Uri u) throws IOException {
        OutputStream o;
        try {
            o = getContentResolver().openOutputStream(u, "wt");
        } catch (IllegalArgumentException e) {
            o = getContentResolver().openOutputStream(u);
        }
        if (o == null) throw new IOException("no stream");
        return o;
    }

    private void saved(int cb, boolean ok, String code) {
        js("window.__h19Saved&&window.__h19Saved(" + cb + "," + ok + ",'" + (ok ? "" : code) + "')");
    }

    @SuppressWarnings("deprecation")
    private void startSave(String name, String data, int cb) {
        if (saveData != null) { saved(cb, false, "rate_limited"); return; }
        saveData = data;
        saveCb = cb;
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/json").putExtra(Intent.EXTRA_TITLE, name);
        try {
            startActivityForResult(i, SAVE);
        } catch (ActivityNotFoundException e) {
            saveData = null;
            saved(cb, false, "host_unavailable");
        }
    }

    @SuppressWarnings("deprecation")
    private void vibrate(String json) {
        Vibrator v;
        if (Build.VERSION.SDK_INT >= 31) {
            VibratorManager m = getSystemService(VibratorManager.class);
            v = m == null ? null : m.getDefaultVibrator();
        } else {
            v = (Vibrator) getSystemService(VIBRATOR_SERVICE);
        }
        if (v == null || !v.hasVibrator()) return;
        long[] p;
        try {
            String s = json == null ? "0" : json.trim();
            if (s.startsWith("[")) {
                JSONArray a = new JSONArray(s);
                int n = Math.min(a.length(), 64);
                p = new long[n + 1];
                for (int i = 0; i < n; i++) p[i + 1] = Math.max(0, Math.min(5000, (long) a.optDouble(i, 0)));
            } else {
                p = new long[] {0, Math.max(0, Math.min(5000, (long) Double.parseDouble(s)))};
            }
        } catch (Exception e) {
            return;
        }
        boolean any = false;
        for (int i = 1; i < p.length; i += 2) any |= p[i] > 0;
        if (!any) { v.cancel(); return; }
        if (p.length == 2) {
            if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createOneShot(p[1], VibrationEffect.DEFAULT_AMPLITUDE));
            else v.vibrate(p[1]);
        } else if (Build.VERSION.SDK_INT >= 26) {
            v.vibrate(VibrationEffect.createWaveform(p, -1));
        } else {
            v.vibrate(p, -1);
        }
    }

    /** What the page may ask of the phone: window.H19 in app.js. */
    final class Bridge {
        @JavascriptInterface public void vibrate(String json) { MainActivity.this.vibrate(json); }
        @JavascriptInterface public void saveFile(String name, String data, int cb) { runOnUiThread(() -> startSave(name, data, cb)); }
        @JavascriptInterface public String version() { return version; }
    }

    /** Only the game's own files: assets/ served at ORIGIN, nothing else reaches the network. */
    final class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            String path = u.getPath();
            if (!"https".equals(u.getScheme()) || !HOST.equals(u.getHost()) || path == null || path.contains("..")) return missing();
            try {
                InputStream in = getAssets().open(path.startsWith("/") ? path.substring(1) : path);
                String mime = mime(path);
                return new WebResourceResponse(mime, mime.startsWith("text/") ? "utf-8" : null, in);
            } catch (IOException e) {
                return missing();
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            return !HOST.equals(r.getUrl().getHost());
        }

        @Override
        public void onPageCommitVisible(WebView v, String url) {
            reveal();
        }

        @Override
        public void onPageFinished(WebView v, String url) {
            sendInsets();
            v.postVisualStateCallback(1, new WebView.VisualStateCallback() {
                @Override public void onComplete(long id) { reveal(); }
            });
        }

        @Override
        public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            if (v == web) {
                root.removeView(web);
                web.destroy();
                web = null;
                newWebView();
            }
            return true;
        }
    }

    private static WebResourceResponse missing() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private static String mime(String path) {
        String p = path.toLowerCase(Locale.ROOT);
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js")) return "text/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".ogg")) return "audio/ogg";
        if (p.endsWith(".mp3")) return "audio/mpeg";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".webp")) return "image/webp";
        if (p.endsWith(".svg")) return "image/svg+xml";
        return "application/octet-stream";
    }

    /** The account import: the phone's file picker. */
    final class Chrome extends WebChromeClient {
        @Override
        @SuppressWarnings("deprecation")
        public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
            if (picking != null) picking.onReceiveValue(null);
            picking = cb;
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
            try {
                startActivityForResult(i, PICK);
            } catch (ActivityNotFoundException e) {
                picking = null;
                cb.onReceiveValue(null);
            }
            return true;
        }
    }
}
