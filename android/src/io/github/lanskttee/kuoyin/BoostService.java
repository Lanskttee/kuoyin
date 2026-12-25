package io.github.lanskttee.kuoyin;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;

/** 前台服务：只要它活着，全局音效就一直生效。通知栏里可以直接关掉。 */
public class BoostService extends Service {
    static final String ACTION_START = "io.github.lanskttee.kuoyin.START";
    static final String ACTION_APPLY = "io.github.lanskttee.kuoyin.APPLY";
    static final String ACTION_STOP = "io.github.lanskttee.kuoyin.STOP";
    private static final String CHANNEL = "boost";
    private static final int NOTIF_ID = 1;

    /** 给界面读状态用 */
    static volatile boolean running;
    static volatile String mode;
    static volatile String lastError;

    private Engine engine;

    static void send(Context c, String action) {
        Intent i = new Intent(c, BoostService.class).setAction(action);
        if (ACTION_START.equals(action) && Build.VERSION.SDK_INT >= 26) c.startForegroundService(i);
        else c.startService(i);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_START;
        if (ACTION_STOP.equals(action)) {
            stopEverything();
            return START_NOT_STICKY;
        }
        if (ACTION_APPLY.equals(action) && engine == null) {
            // 服务没在跑时，只改设置不启动
            stopSelf();
            return START_NOT_STICKY;
        }
        goForeground();
        Settings s = Settings.load(this);
        if (engine == null) {
            engine = new Engine();
            if (!engine.start(s)) {
                lastError = engine.error;
                engine = null;
                running = false;
                mode = null;
                stopEverything();
                return START_NOT_STICKY;
            }
        } else {
            engine.apply(s);
        }
        lastError = null;
        running = true;
        mode = engine.mode;
        return START_STICKY;
    }

    private void goForeground() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "放大开关", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("放大开着时显示，方便随时关掉");
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent open = PendingIntent.getActivity(this, 0,
                new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), piFlags);
        PendingIntent stop = PendingIntent.getService(this, 1,
                new Intent(this, BoostService.class).setAction(ACTION_STOP), piFlags);

        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CHANNEL)
                : new Notification.Builder(this);
        Settings s = Settings.load(this);
        b.setSmallIcon(R.drawable.ic_stat)
                .setContentTitle("排练扩音 正在放大")
                .setContentText("放大 +" + s.boost + " dB · 鼓点 +" + s.drums + " · 重音 " + s.punch + " 档 · 歌词 +" + s.vocal)
                .setContentIntent(open)
                .setOngoing(true)
                .setShowWhen(false)
                .addAction(new Notification.Action.Builder(null, "关掉", stop).build());
        Notification n = b.build();
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIF_ID, n, 0x40000000 /* FOREGROUND_SERVICE_TYPE_SPECIAL_USE */);
        } else {
            startForeground(NOTIF_ID, n);
        }
    }

    private void stopEverything() {
        if (engine != null) { engine.release(); engine = null; }
        running = false;
        mode = null;
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE);
        else stopForeground(true);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        if (engine != null) { engine.release(); engine = null; }
        running = false;
        mode = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
