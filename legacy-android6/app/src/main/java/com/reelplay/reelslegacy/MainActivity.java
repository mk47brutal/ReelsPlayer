package com.reelplay.reelslegacy;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.PixelFormat;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.MotionEvent;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;

import tv.danmaku.ijk.media.player.IjkMediaPlayer;

public class MainActivity extends Activity implements SurfaceHolder.Callback {
    private static final int REQ_STORAGE = 10;

    private final List<Uri> videos = new ArrayList<>();
    private SurfaceView surface;
    private SurfaceHolder holder;
    private IjkMediaPlayer player;
    private TextView status;
    private int index = 0;
    private float downY;
    private boolean surfaceReady = false;
    private boolean prepared = false;
    private Uri pendingUri;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN,
                WindowManager.LayoutParams.FLAG_FULLSCREEN);
        getWindow().setNavigationBarColor(0xFF000000);
        hideSystemUi();
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        buildUi();

        if (android.os.Build.VERSION.SDK_INT >= 23 &&
                checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE)
                        != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.READ_EXTERNAL_STORAGE}, REQ_STORAGE);
        } else {
            loadVideos();
        }
    }

    private void buildUi() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xFF000000);

        surface = new SurfaceView(this);
        surface.setBackgroundColor(0xFF000000);
        holder = surface.getHolder();

        // Android 6 devices with old PowerVR drivers are more reliable with RGB565
        // than the default RGBA/RV32 native-window buffer used by IJKPlayer.
        holder.setFormat(PixelFormat.RGB_565);
        holder.addCallback(this);

        root.addView(surface, new FrameLayout.LayoutParams(-1, -1));

        status = new TextView(this);
        status.setTextColor(0xFFFFFFFF);
        status.setTextSize(16);
        status.setGravity(17);
        status.setPadding(40, 40, 40, 40);
        root.addView(status, new FrameLayout.LayoutParams(-1, -1));
        status.setVisibility(View.GONE);

        setContentView(root);
        surface.setOnTouchListener((v, e) -> handleTouch(e));
    }

    private boolean handleTouch(MotionEvent e) {
        if (e.getAction() == MotionEvent.ACTION_DOWN) {
            downY = e.getY();
            return true;
        }
        if (e.getAction() == MotionEvent.ACTION_UP) {
            float dy = e.getY() - downY;
            if (Math.abs(dy) > 100) {
                if (dy < 0) next(); else previous();
            } else if (player != null && prepared) {
                if (player.isPlaying()) player.pause(); else player.start();
            }
            return true;
        }
        return true;
    }

    private void loadVideos() {
        status.setText("Loading videos...");
        status.setVisibility(View.VISIBLE);

        ContentResolver resolver = getContentResolver();
        String[] projection = { MediaStore.Video.Media._ID };
        Cursor c = resolver.query(
                MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                projection,
                null, null,
                MediaStore.Video.Media.DATE_ADDED + " DESC"
        );

        if (c != null) {
            int idCol = c.getColumnIndexOrThrow(MediaStore.Video.Media._ID);
            while (c.moveToNext()) {
                videos.add(Uri.withAppendedPath(
                        MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                        c.getString(idCol)
                ));
            }
            c.close();
        }

        if (videos.isEmpty()) {
            status.setText("No videos found");
            status.setVisibility(View.VISIBLE);
            return;
        }

        status.setVisibility(View.GONE);
        show(index);
    }

    private void show(int i) {
        if (videos.isEmpty()) return;

        index = (i + videos.size()) % videos.size();
        pendingUri = videos.get(index);
        prepared = false;

        releasePlayer();

        if (!surfaceReady) return;

        status.setText("Loading video...");
        status.setVisibility(View.VISIBLE);

        try {
            player = new IjkMediaPlayer();

            player.setOption(IjkMediaPlayer.OPT_CATEGORY_PLAYER, "mediacodec", 0);
            player.setOption(IjkMediaPlayer.OPT_CATEGORY_PLAYER, "mediacodec-auto-rotate", 0);
            player.setOption(IjkMediaPlayer.OPT_CATEGORY_PLAYER,
                    "mediacodec-handle-resolution-change", 0);
            player.setOption(IjkMediaPlayer.OPT_CATEGORY_PLAYER, "opensles", 0);
            player.setOption(IjkMediaPlayer.OPT_CATEGORY_PLAYER, "framedrop", 1);
            player.setOption(IjkMediaPlayer.OPT_CATEGORY_PLAYER, "start-on-prepared", 0);

            // IJKPlayer's default RV32 output is problematic on this old PowerVR stack.
            // Request RGB565 so the native window uses the legacy-compatible 16-bit path.
            player.setOption(IjkMediaPlayer.OPT_CATEGORY_PLAYER,
                    "overlay-format", IjkMediaPlayer.SDL_FCC_RV16);

            player.setOption(IjkMediaPlayer.OPT_CATEGORY_PLAYER, "packet-buffering", 1);
            player.setOption(IjkMediaPlayer.OPT_CATEGORY_FORMAT, "analyzeduration", 1000000);
            player.setOption(IjkMediaPlayer.OPT_CATEGORY_FORMAT, "probesize", 1024 * 16);

            player.setDisplay(holder);
            player.setDataSource(this, pendingUri);

            player.setOnPreparedListener(mp -> {
                prepared = true;
                status.setVisibility(View.GONE);
                mp.start();
            });

            player.setOnCompletionListener(mp -> {
                prepared = false;
                next();
            });

            player.setOnErrorListener((mp, what, extra) -> {
                prepared = false;
                status.setText("This video cannot be played on this phone");
                status.setVisibility(View.VISIBLE);
                releasePlayer();
                return true;
            });

            player.prepareAsync();
        } catch (Exception e) {
            prepared = false;
            status.setText("This video cannot be played on this phone");
            status.setVisibility(View.VISIBLE);
            releasePlayer();
        }
    }

    private void releasePlayer() {
        if (player != null) {
            try { player.stop(); } catch (Exception ignored) {}
            try { player.release(); } catch (Exception ignored) {}
            player = null;
        }
        prepared = false;
    }

    private void next() { show(index + 1); }
    private void previous() { show(index - 1); }

    @Override public void surfaceCreated(SurfaceHolder h) {
        surfaceReady = true;
        if (pendingUri != null && player == null) show(index);
    }

    @Override public void surfaceChanged(SurfaceHolder h, int format, int width, int height) {}

    @Override public void surfaceDestroyed(SurfaceHolder h) {
        surfaceReady = false;
        releasePlayer();
    }

    private void hideSystemUi() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_FULLSCREEN |
                View.SYSTEM_UI_FLAG_HIDE_NAVIGATION |
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY |
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN |
                View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION |
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        );
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == REQ_STORAGE && results.length > 0 &&
                results[0] == PackageManager.PERMISSION_GRANTED) {
            loadVideos();
        } else {
            status.setText("Storage permission is needed to show your videos");
            status.setVisibility(View.VISIBLE);
        }
    }

    @Override protected void onPause() {
        super.onPause();
        if (player != null && prepared && player.isPlaying()) player.pause();
    }

    @Override protected void onResume() {
        super.onResume();
        if (player != null && prepared && !player.isPlaying()) player.start();
    }

    @Override protected void onDestroy() {
        releasePlayer();
        super.onDestroy();
    }
}
