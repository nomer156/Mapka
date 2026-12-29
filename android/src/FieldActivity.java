package io.github.nomer156.mapka.field;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.widget.TextView;
import android.widget.Toast;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONException;
import org.json.JSONObject;

/** Shares the existing browser profile. No WebView data fork and no JS bridge. */
public final class FieldActivity extends Activity {
    private static final String SITE = "https://nomer156.github.io/Mapka/";
    private static final String UPDATES = SITE + "android/";
    private static final long CHECK_INTERVAL = 6L * 60 * 60 * 1000;
    private static final int TIMEOUT = 2200;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private boolean started;
    private AlertDialog prompt;
    private SharedPreferences versions;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        versions = getSharedPreferences("release", MODE_PRIVATE);
        TextView title = new TextView(this);
        title.setText("Mapka");
        title.setTextSize(32);
        title.setTextColor(0xffbafa77);
        title.setGravity(Gravity.CENTER);
        setContentView(title);

        long elapsed = System.currentTimeMillis() - versions.getLong("checked", 0);
        if (!online() || (elapsed >= 0 && elapsed < CHECK_INTERVAL)) {
            openMap();
            return;
        }

        // A slow connection must not block a field session. Try again on the next launch.
        ui.postDelayed(this::openMap, TIMEOUT);
        new Thread(() -> {
            try {
                String newer = checkRelease();
                ui.post(() -> {
                    if (started || isFinishing() || isDestroyed()) return;
                    versions.edit().putLong("checked", System.currentTimeMillis()).apply();
                    ui.removeCallbacksAndMessages(null);
                    if (newer == null) openMap();
                    else offerUpdate(newer);
                });
            } catch (IOException | JSONException | PackageManager.NameNotFoundException | SecurityException error) {
                ui.post(this::openMap);
            }
        }, "MapkaRelease").start();
    }

    private boolean online() {
        ConnectivityManager manager = (ConnectivityManager)getSystemService(Context.CONNECTIVITY_SERVICE);
        NetworkCapabilities info = manager.getNetworkCapabilities(manager.getActiveNetwork());
        return info != null && info.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
    }

    private String checkRelease() throws IOException, JSONException, PackageManager.NameNotFoundException {
        HttpsURLConnection request = (HttpsURLConnection)new URL(UPDATES + "version.json").openConnection();
        request.setInstanceFollowRedirects(false);
        request.setUseCaches(false);
        request.setConnectTimeout(1400);
        request.setReadTimeout(1400);
        try {
            if (request.getResponseCode() != 200) throw new IOException("No update manifest");
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            try (InputStream input = request.getInputStream()) {
                byte[] chunk = new byte[512];
                for (int n; (n = input.read(chunk)) != -1;) {
                    if (bytes.size() + n > 4096) throw new IOException("Oversized manifest");
                    bytes.write(chunk, 0, n);
                }
            }
            JSONObject release = new JSONObject(new String(bytes.toByteArray(), StandardCharsets.UTF_8));
            // Only derive a file name on our origin. Never follow a URL supplied by JSON.
            String name = release.getString("versionName");
            if (!getPackageName().equals(release.getString("packageName"))
                    || !name.matches("[0-9]{1,5}[.][0-9]{1,5}[.][0-9]{1,5}")) {
                throw new IOException("Invalid release metadata");
            }
            int installed = getPackageManager().getPackageInfo(getPackageName(), 0).versionCode;
            return release.getInt("versionCode") > installed ? name : null;
        } finally {
            request.disconnect();
        }
    }

    private void offerUpdate(String name) {
        prompt = new AlertDialog.Builder(this)
            .setTitle("Доступна Mapka " + name)
            .setMessage("Скачать обновление оболочки? Установку нужно подтвердить в Android. Не удаляйте текущую версию.")
            .setPositiveButton("Скачать APK", (dialog, button) -> {
                Intent download = new Intent(Intent.ACTION_VIEW, Uri.parse(UPDATES + "Mapka-" + name + ".apk"));
                try {
                    startActivity(download);
                    finish();
                } catch (ActivityNotFoundException unavailable) {
                    openMap();
                }
            })
            .setNegativeButton("Позже", (dialog, button) -> openMap())
            .setOnCancelListener(dialog -> openMap())
            .show();
    }

    private void openMap() {
        if (started || isFinishing() || isDestroyed()) return;
        started = true;
        ui.removeCallbacksAndMessages(null);
        Intent map = new Intent(Intent.ACTION_VIEW, Uri.parse(SITE));
        // Browsers without Custom Tabs support treat this as an ordinary VIEW intent.
        Bundle extras = new Bundle();
        extras.putBinder("android.support.customtabs.extra.SESSION", null);
        extras.putInt("android.support.customtabs.extra.TOOLBAR_COLOR", 0xff103640);
        map.putExtras(extras);
        try {
            startActivity(map);
        } catch (ActivityNotFoundException unavailable) {
            Toast.makeText(this, "Установите браузер с поддержкой HTTPS", Toast.LENGTH_LONG).show();
        }
        finish();
    }

    @Override protected void onDestroy() {
        ui.removeCallbacksAndMessages(null);
        if (prompt != null) prompt.dismiss();
        super.onDestroy();
    }
}
