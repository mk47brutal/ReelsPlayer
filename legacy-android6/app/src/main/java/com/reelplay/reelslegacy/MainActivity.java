package com.reelplay.reelslegacy;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.MotionEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.VideoView;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends Activity {
    private static final int REQ_STORAGE = 10;
    private final List<Uri> videos = new ArrayList<>();
    private VideoView video;
    private TextView status;
    private int index = 0;
    private float downY;
    private boolean prepared = false;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN, WindowManager.LayoutParams.FLAG_FULLSCREEN);
        getWindow().setNavigationBarColor(0xFF000000);
        hideSystemUi();
        buildUi();
        if (android.os.Build.VERSION.SDK_INT >= 23 && checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.READ_EXTERNAL_STORAGE}, REQ_STORAGE);
        } else loadVideos();
    }

    private void buildUi() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xFF000000);
        video = new VideoView(this);
        video.setBackgroundColor(0xFF000000);
        root.addView(video, new FrameLayout.LayoutParams(-1, -1));
        status = new TextView(this);
        status.setTextColor(0xFFFFFFFF);
        status.setTextSize(16);
        status.setGravity(17);
        status.setPadding(40, 40, 40, 40);
        root.addView(status, new FrameLayout.LayoutParams(-1, -1));
        status.setVisibility(View.GONE);
        setContentView(root);
        video.setOnPreparedListener(mp -> {
            prepared = true;
            status.setVisibility(View.GONE);
            video.start();
        });
        video.setOnCompletionListener(mp -> {
            // Never loop the same reel. Advance exactly once so Android 6 does not
            // repeatedly tear down/recreate the same software decoder at EOS.
            prepared = false;
            next();
        });
        video.setOnErrorListener((mp, what, extra) -> {
            status.setText("This video cannot be played on this phone");
            status.setVisibility(View.VISIBLE);
            prepared = false;
            status.setText("This video cannot be played on this phone");
            status.setVisibility(View.VISIBLE);
            return true;
        });
        video.setOnTouchListener((v, e) -> handleTouch(e));
    }

    private boolean handleTouch(MotionEvent e) {
        if (e.getAction() == MotionEvent.ACTION_DOWN) { downY = e.getY(); return true; }
        if (e.getAction() == MotionEvent.ACTION_UP) {
            float dy = e.getY() - downY;
            if (Math.abs(dy) > 100) { if (dy < 0) next(); else previous(); }
            else if (video.isPlaying()) video.pause(); else video.start();
            return true;
        }
        return true;
    }

    private void loadVideos() {
        status.setText("Loading videos..."); status.setVisibility(View.VISIBLE);
        ContentResolver resolver = getContentResolver();
        String[] projection = { MediaStore.Video.Media._ID };
        Cursor c = resolver.query(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, projection, null, null, MediaStore.Video.Media.DATE_ADDED + " DESC");
        if (c != null) {
            int idCol = c.getColumnIndexOrThrow(MediaStore.Video.Media._ID);
            while (c.moveToNext()) videos.add(Uri.withAppendedPath(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, c.getString(idCol)));
            c.close();
        }
        status.setVisibility(videos.isEmpty() ? View.VISIBLE : View.GONE);
        if (videos.isEmpty()) { status.setText("No videos found"); return; }
        show(index);
    }

    private void show(int i) {
        if (videos.isEmpty()) return;
        index = (i + videos.size()) % videos.size();
        prepared = false;
        video.stopPlayback();
        status.setVisibility(View.GONE);
        video.setVideoURI(videos.get(index));
    }
    private void next() { show(index + 1); }
    private void previous() { show(index - 1); }

    private void hideSystemUi() {
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION |
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN |
            View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == REQ_STORAGE && results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) loadVideos();
        else { status.setText("Storage permission is needed to show your videos"); status.setVisibility(View.VISIBLE); }
    }

    @Override protected void onPause() {
        super.onPause();
        if (video != null && video.isPlaying()) video.pause();
    }

    @Override protected void onResume() {
        super.onResume();
        if (video != null && prepared && !video.isPlaying()) video.start();
    }
}
