package com.canion.ledger;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import com.google.android.gms.tasks.OnFailureListener;
import com.google.android.gms.tasks.OnSuccessListener;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * DreamSS记账 v1.3 — Native Android Container Activity
 * - Bundled On-Device Offline Chinese V2 OCR (ML Kit Chinese TextRecognizer)
 * - Android System Share Target (ACTION_SEND / ACTION_SEND_MULTIPLE) for direct screenshot auto-fill
 * - Phone local storage dual-persistence, Camera/Album chooser, System Share export, Back Gesture
 */
public class MainActivity extends Activity {
    private static final int REQ_FILE_CHOOSER = 1001;
    private static final String MIRROR_FILE_NAME = "canion_vault_mirror.json";

    private WebView webView;
    private volatile boolean pageFinished = false;
    private ValueCallback<Uri[]> fileUploadCallback;
    private Uri pendingCameraUri;
    private long lastBackPressMs = 0L;

    private TextRecognizer chineseOcr;
    private final ExecutorService diskExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService ocrExecutor = Executors.newSingleThreadExecutor();
    private final ConcurrentLinkedQueue<String> sharedImageQueue = new ConcurrentLinkedQueue<>();

    private synchronized TextRecognizer getOrCreateOcr() {
        if (chineseOcr == null) {
            chineseOcr = TextRecognition.getClient(new ChineseTextRecognizerOptions.Builder().build());
        }
        return chineseOcr;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#EEF2F9"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.TRANSPARENT);
        configureWebSettings(webView.getSettings());

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                pageFinished = true;
                notifyJsSharedQueueIfNeeded();
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(
                    WebView view,
                    ValueCallback<Uri[]> filePathCallback,
                    FileChooserParams fileChooserParams
            ) {
                if (fileUploadCallback != null) {
                    fileUploadCallback.onReceiveValue(null);
                }
                fileUploadCallback = filePathCallback;
                pendingCameraUri = null;

                boolean wantsCamera = fileChooserParams != null && fileChooserParams.isCaptureEnabled();
                if (wantsCamera) {
                    try {
                        String photoName = "camera_receipt_" + System.currentTimeMillis() + ".jpg";
                        pendingCameraUri = VaultShareProvider.buildUriForFile(photoName);

                        Intent camIntent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                        camIntent.putExtra(MediaStore.EXTRA_OUTPUT, pendingCameraUri);
                        camIntent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        startActivityForResult(camIntent, REQ_FILE_CHOOSER);
                        return true;
                    } catch (Exception ignored) {
                        pendingCameraUri = null;
                    }
                }

                try {
                    String[] accepts = fileChooserParams != null ? fileChooserParams.getAcceptTypes() : null;
                    String mime = "*/*";
                    if (accepts != null && accepts.length == 1 && accepts[0] != null && accepts[0].startsWith("image/")) {
                        mime = "image/*";
                    }
                    boolean allowMultiple = fileChooserParams != null
                            && fileChooserParams.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;

                    Intent pickIntent = new Intent(Intent.ACTION_GET_CONTENT);
                    pickIntent.addCategory(Intent.CATEGORY_OPENABLE);
                    pickIntent.setType(mime);
                    if (allowMultiple) {
                        pickIntent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    }
                    startActivityForResult(Intent.createChooser(pickIntent, "选择图片或同步包文件"), REQ_FILE_CHOOSER);
                    return true;
                } catch (Exception e) {
                    fileUploadCallback = null;
                    return false;
                }
            }
        });

        webView.addJavascriptInterface(new CanionJsBridge(), "CanionNative");
        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
        setContentView(root);

        applySystemBarColors(false);
        handleIncomingShareIntent(getIntent());
        webView.loadUrl("file:///android_asset/www/index.html");
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingShareIntent(intent);
    }

    private void handleIncomingShareIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        String type = intent.getType();
        if (type == null || !type.startsWith("image/")) return;

        final List<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(action)) {
            Uri single = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (single != null) {
                uris.add(single);
            } else if (intent.getClipData() != null && intent.getClipData().getItemCount() > 0) {
                Uri clipUri = intent.getClipData().getItemAt(0).getUri();
                if (clipUri != null) uris.add(clipUri);
            }
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            ArrayList<Uri> multi = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (multi != null) {
                uris.addAll(multi);
            } else if (intent.getClipData() != null) {
                ClipData cd = intent.getClipData();
                for (int i = 0; i < cd.getItemCount(); i++) {
                    Uri u = cd.getItemAt(i).getUri();
                    if (u != null) uris.add(u);
                }
            }
        } else {
            return;
        }

        // Prevent re-triggering on configuration change
        intent.setAction(Intent.ACTION_MAIN);
        if (uris.isEmpty()) return;

        ocrExecutor.execute(new Runnable() {
            @Override
            public void run() {
                int idx = 1;
                for (Uri u : uris) {
                    try {
                        String dataUrl = readAndScaleUriToDataUrl(u, 1600);
                        if (dataUrl != null) {
                            JSONObject obj = new JSONObject();
                            obj.put("fileName", "支付截图_" + System.currentTimeMillis() + "_" + (idx++) + ".jpg");
                            obj.put("dataUrl", dataUrl);
                            sharedImageQueue.add(obj.toString());
                        }
                    } catch (Exception ignored) {
                    }
                }
                notifyJsSharedQueueIfNeeded();
            }
        });
    }

    private void notifyJsSharedQueueIfNeeded() {
        if (!pageFinished || sharedImageQueue.isEmpty() || webView == null) return;
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (webView != null) {
                    webView.evaluateJavascript("window.CanionNotifySharedQueue && window.CanionNotifySharedQueue()", null);
                }
            }
        });
    }

    private String readAndScaleUriToDataUrl(Uri uri, int maxEdge) throws IOException {
        InputStream is = getContentResolver().openInputStream(uri);
        if (is == null) return null;
        ByteArrayOutputStream rawBuf = new ByteArrayOutputStream();
        try {
            byte[] chunk = new byte[16384];
            int n;
            while ((n = is.read(chunk)) != -1) {
                rawBuf.write(chunk, 0, n);
            }
        } finally {
            try { is.close(); } catch (IOException ignored) {}
        }
        byte[] rawBytes = rawBuf.toByteArray();
        if (rawBytes.length == 0) return null;

        BitmapFactory.Options boundsOpts = new BitmapFactory.Options();
        boundsOpts.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.length, boundsOpts);

        int sample = 1;
        while ((boundsOpts.outWidth / sample) > maxEdge * 2 || (boundsOpts.outHeight / sample) > maxEdge * 2) {
            sample *= 2;
        }
        BitmapFactory.Options decodeOpts = new BitmapFactory.Options();
        decodeOpts.inSampleSize = sample;
        Bitmap decoded = BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.length, decodeOpts);
        if (decoded == null) return null;

        int w = decoded.getWidth();
        int h = decoded.getHeight();
        Bitmap scaled = decoded;
        if (w > maxEdge || h > maxEdge) {
            float ratio = Math.min((float) maxEdge / w, (float) maxEdge / h);
            int nw = Math.max(1, Math.round(w * ratio));
            int nh = Math.max(1, Math.round(h * ratio));
            scaled = Bitmap.createScaledBitmap(decoded, nw, nh, true);
            if (scaled != decoded) {
                decoded.recycle();
            }
        }

        ByteArrayOutputStream jpgOut = new ByteArrayOutputStream();
        scaled.compress(Bitmap.CompressFormat.JPEG, 86, jpgOut);
        scaled.recycle();

        String b64 = Base64.encodeToString(jpgOut.toByteArray(), Base64.NO_WRAP);
        return "data:image/jpeg;base64," + b64;
    }

    private void deliverOcrCallback(final String reqId, final String jsonPayload) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (webView != null) {
                    String js = "window.CanionOnOcrResult && window.CanionOnOcrResult("
                            + JSONObject.quote(reqId) + ","
                            + JSONObject.quote(jsonPayload) + ")";
                    webView.evaluateJavascript(js, null);
                }
            }
        });
    }

    @SuppressWarnings("deprecation")
    private void configureWebSettings(WebSettings s) {
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setTextZoom(100);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
    }

    @SuppressWarnings("deprecation")
    private void applySystemBarColors(boolean isDark) {
        Window window = getWindow();
        if (window == null) return;
        int statusColor = isDark ? Color.parseColor("#090D16") : Color.parseColor("#EEF2F9");
        int navColor = isDark ? Color.parseColor("#131B2E") : Color.parseColor("#FFFFFF");
        window.setStatusBarColor(statusColor);
        window.setNavigationBarColor(navColor);

        View decor = window.getDecorView();
        int flags = decor.getSystemUiVisibility();
        if (!isDark) {
            flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            }
        } else {
            flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            }
        }
        decor.setSystemUiVisibility(flags);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode != REQ_FILE_CHOOSER) {
            super.onActivityResult(requestCode, resultCode, data);
            return;
        }
        if (fileUploadCallback == null) return;

        Uri[] results = null;
        if (resultCode == Activity.RESULT_OK) {
            if (pendingCameraUri != null && (data == null || data.getData() == null)) {
                results = new Uri[]{pendingCameraUri};
            } else if (data != null) {
                ClipData clip = data.getClipData();
                if (clip != null && clip.getItemCount() > 0) {
                    results = new Uri[clip.getItemCount()];
                    for (int i = 0; i < clip.getItemCount(); i++) {
                        results[i] = clip.getItemAt(i).getUri();
                    }
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
        }
        pendingCameraUri = null;
        fileUploadCallback.onReceiveValue(results);
        fileUploadCallback = null;
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        webView.evaluateJavascript("window.CanionHandleBack ? window.CanionHandleBack() : 'EXIT'", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String value) {
                if (value != null && value.contains("HANDLED")) {
                    return;
                }
                long now = System.currentTimeMillis();
                if (now - lastBackPressMs < 2000L) {
                    finish();
                } else {
                    lastBackPressMs = now;
                    Toast.makeText(MainActivity.this, "再按一次退出 DreamSS记账", Toast.LENGTH_SHORT).show();
                }
            }
        });
    }

    @Override
    protected void onDestroy() {
        diskExecutor.shutdown();
        ocrExecutor.shutdown();
        if (chineseOcr != null) {
            try { chineseOcr.close(); } catch (Exception ignored) {}
        }
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }

    public class CanionJsBridge {
        @JavascriptInterface
        public String getAppVersion() {
            return "1.3.0";
        }

        @JavascriptInterface
        public String popNextSharedImage() {
            String next = sharedImageQueue.poll();
            return next != null ? next : "";
        }

        @JavascriptInterface
        public void recognizeReceiptAsync(final String reqId, final String dataUrl) {
            ocrExecutor.execute(new Runnable() {
                @Override
                public void run() {
                    try {
                        if (dataUrl == null || !dataUrl.contains(",")) {
                            throw new IllegalArgumentException("无效的图片数据");
                        }
                        String b64 = dataUrl.substring(dataUrl.indexOf(',') + 1);
                        byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
                        final Bitmap bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                        if (bmp == null) {
                            throw new IllegalArgumentException("图片解码失败");
                        }
                        final int imgW = bmp.getWidth();
                        final int imgH = bmp.getHeight();
                        InputImage inputImage = InputImage.fromBitmap(bmp, 0);

                        getOrCreateOcr().process(inputImage)
                                .addOnSuccessListener(new OnSuccessListener<Text>() {
                                    @Override
                                    public void onSuccess(Text visionText) {
                                        bmp.recycle();
                                        try {
                                            JSONObject root = new JSONObject();
                                            root.put("ok", true);
                                            root.put("fullText", visionText.getText());
                                            JSONArray arr = new JSONArray();
                                            for (Text.TextBlock block : visionText.getTextBlocks()) {
                                                for (Text.Line line : block.getLines()) {
                                                    JSONObject ln = new JSONObject();
                                                    ln.put("text", line.getText());
                                                    Rect box = line.getBoundingBox();
                                                    if (box != null && imgW > 0 && imgH > 0) {
                                                        ln.put("top", (double) box.top / imgH);
                                                        ln.put("bottom", (double) box.bottom / imgH);
                                                        ln.put("left", (double) box.left / imgW);
                                                        ln.put("right", (double) box.right / imgW);
                                                    }
                                                    arr.put(ln);
                                                }
                                            }
                                            root.put("lines", arr);
                                            deliverOcrCallback(reqId, root.toString());
                                        } catch (Exception e) {
                                            deliverOcrCallback(reqId, "{\"ok\":false,\"error\":\"解析识别结果异常\"}");
                                        }
                                    }
                                })
                                .addOnFailureListener(new OnFailureListener() {
                                    @Override
                                    public void onFailure(Exception e) {
                                        bmp.recycle();
                                        try {
                                            JSONObject err = new JSONObject();
                                            err.put("ok", false);
                                            err.put("error", e.getMessage() != null ? e.getMessage() : "OCR 引擎执行失败");
                                            deliverOcrCallback(reqId, err.toString());
                                        } catch (Exception ignored) {
                                            deliverOcrCallback(reqId, "{\"ok\":false,\"error\":\"OCR 引擎执行失败\"}");
                                        }
                                    }
                                });
                    } catch (Exception e) {
                        try {
                            JSONObject err = new JSONObject();
                            err.put("ok", false);
                            err.put("error", e.getMessage() != null ? e.getMessage() : "读取图片异常");
                            deliverOcrCallback(reqId, err.toString());
                        } catch (Exception ignored) {
                            deliverOcrCallback(reqId, "{\"ok\":false,\"error\":\"读取图片异常\"}");
                        }
                    }
                }
            });
        }

        @JavascriptInterface
        public void setStatusBarDark(final boolean isDark) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    applySystemBarColors(isDark);
                }
            });
        }

        @JavascriptInterface
        public void saveVaultMirror(final String jsonContent) {
            if (jsonContent == null || jsonContent.isEmpty()) return;
            diskExecutor.execute(new Runnable() {
                @Override
                public void run() {
                    File target = new File(getFilesDir(), MIRROR_FILE_NAME);
                    File tmp = new File(getFilesDir(), MIRROR_FILE_NAME + ".tmp");
                    FileOutputStream fos = null;
                    try {
                        fos = new FileOutputStream(tmp, false);
                        fos.write(jsonContent.getBytes(StandardCharsets.UTF_8));
                        fos.getFD().sync();
                        fos.close();
                        fos = null;
                        if (target.exists() && !tmp.renameTo(target)) {
                            target.delete();
                            tmp.renameTo(target);
                        } else if (!target.exists()) {
                            tmp.renameTo(target);
                        }
                    } catch (IOException ignored) {
                    } finally {
                        if (fos != null) {
                            try { fos.close(); } catch (IOException ignored) {}
                        }
                    }
                }
            });
        }

        @JavascriptInterface
        public String loadVaultMirror() {
            File target = new File(getFilesDir(), MIRROR_FILE_NAME);
            if (!target.exists() || target.length() == 0) return "";
            FileInputStream fis = null;
            try {
                fis = new FileInputStream(target);
                ByteArrayOutputStream bos = new ByteArrayOutputStream((int) Math.min(target.length(), 4 * 1024 * 1024));
                byte[] buf = new byte[16384];
                int n;
                while ((n = fis.read(buf)) != -1) {
                    bos.write(buf, 0, n);
                }
                return new String(bos.toByteArray(), StandardCharsets.UTF_8);
            } catch (IOException e) {
                return "";
            } finally {
                if (fis != null) {
                    try { fis.close(); } catch (IOException ignored) {}
                }
            }
        }

        @JavascriptInterface
        public boolean shareTextFile(final String fileName, final String mimeType, final String content) {
            if (fileName == null || content == null) return false;
            try {
                String safeName = fileName.replaceAll("[\\\\/:*?\"<>|]", "_");
                File outFile = new File(VaultShareProvider.getSharedDir(MainActivity.this), safeName);
                FileOutputStream fos = new FileOutputStream(outFile, false);
                fos.write(content.getBytes(StandardCharsets.UTF_8));
                fos.flush();
                fos.close();

                final Uri shareUri = VaultShareProvider.buildUriForFile(safeName);
                final String finalMime = (mimeType == null || mimeType.isEmpty()) ? "application/octet-stream" : mimeType;

                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            Intent send = new Intent(Intent.ACTION_SEND);
                            send.setType(finalMime);
                            send.putExtra(Intent.EXTRA_STREAM, shareUri);
                            send.setClipData(ClipData.newRawUri(safeName, shareUri));
                            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                            startActivity(Intent.createChooser(send, "发送 / 保存 DreamSS记账 数据文件"));
                        } catch (Exception e) {
                            Toast.makeText(MainActivity.this, "调起系统分享失败: " + e.getMessage(), Toast.LENGTH_SHORT).show();
                        }
                    }
                });
                return true;
            } catch (Exception e) {
                return false;
            }
        }
    }
}
