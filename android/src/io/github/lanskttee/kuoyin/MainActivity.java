package io.github.lanskttee.kuoyin;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.widget.Button;
import android.widget.SeekBar;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

public class MainActivity extends Activity {
    private Settings s;
    private SeekBar boost, drums, punch, vocal;
    private Switch small;
    private TextView boostOut, drumsOut, punchOut, vocalOut, status;
    private View dot;
    private Button toggle;
    private Button[] presets;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private boolean binding;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        setContentView(R.layout.activity_main);
        s = Settings.load(this);

        boost = findViewById(R.id.boost);
        drums = findViewById(R.id.drums);
        punch = findViewById(R.id.punch);
        vocal = findViewById(R.id.vocal);
        small = findViewById(R.id.small);
        boostOut = findViewById(R.id.boostOut);
        drumsOut = findViewById(R.id.drumsOut);
        punchOut = findViewById(R.id.punchOut);
        vocalOut = findViewById(R.id.vocalOut);
        status = findViewById(R.id.status);
        dot = findViewById(R.id.dot);
        toggle = findViewById(R.id.toggle);
        presets = new Button[]{findViewById(R.id.pOrig), findViewById(R.id.pRehearse), findViewById(R.id.pMax)};

        SeekBar.OnSeekBarChangeListener l = new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar bar, int v, boolean fromUser) {
                if (binding) return;
                if (bar == boost) s.boost = v;
                else if (bar == drums) s.drums = v;
                else if (bar == punch) s.punch = v;
                else if (bar == vocal) s.vocal = v;
                changed();
            }
            @Override public void onStartTrackingTouch(SeekBar bar) { }
            @Override public void onStopTrackingTouch(SeekBar bar) { }
        };
        boost.setOnSeekBarChangeListener(l);
        drums.setOnSeekBarChangeListener(l);
        punch.setOnSeekBarChangeListener(l);
        vocal.setOnSeekBarChangeListener(l);
        small.setOnCheckedChangeListener((v, on) -> { if (!binding) { s.small = on; changed(); } });

        for (int i = 0; i < presets.length; i++) {
            final int idx = i;
            presets[i].setOnClickListener(v -> { s.applyPreset(idx); bind(); changed(); });
        }

        toggle.setOnClickListener(v -> {
            if (BoostService.running) {
                BoostService.send(this, BoostService.ACTION_STOP);
            } else {
                askNotificationPermission();
                BoostService.send(this, BoostService.ACTION_START);
            }
            refreshSoon();
        });

        findViewById(R.id.maxVolume).setOnClickListener(v -> {
            AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
            int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            am.setStreamVolume(AudioManager.STREAM_MUSIC, max, AudioManager.FLAG_SHOW_UI);
        });

        findViewById(R.id.appSettings).setOnClickListener(v -> {
            try {
                startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
            } catch (Exception e) {
                Toast.makeText(this, "打不开，请到系统设置 → 应用 里找「排练扩音」", Toast.LENGTH_LONG).show();
            }
        });

        ((TextView) findViewById(R.id.tips)).setText(
                "1. 先点上面的「开始放大」，通知栏出现「排练扩音 正在放大」就是开着的。\n"
                + "2. 切到抖音、B站正常播放就行，不用在这里选文件。\n"
                + "3. 切走后没效果：多半是手机把它关掉了。点下面的按钮，把「电池 / 耗电」改成「不限制」或「允许后台运行」，有「自启动」也打开；再在最近任务里把它锁住（往下拉一下或点小锁）。\n"
                + "4. 和别的音效软件（比如音效增强、杜比、蝰蛇音效）一起开可能冲突，先关掉它们再试。\n"
                + "5. 插耳机或接音箱时，可以关掉「小喇叭模式」。");

        String ver = "?";
        try { ver = getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception ignored) { }
        ((TextView) findViewById(R.id.version)).setText("排练扩音 " + ver + " · github.com/Lanskttee/kuoyin");

        bind();
    }

    @Override
    protected void onResume() {
        super.onResume();
        refresh();
    }

    private void changed() {
        s.save(this);
        updateLabels();
        if (BoostService.running) BoostService.send(this, BoostService.ACTION_APPLY);
    }

    private void bind() {
        binding = true;
        boost.setProgress(s.boost);
        drums.setProgress(s.drums);
        punch.setProgress(s.punch);
        vocal.setProgress(s.vocal);
        small.setChecked(s.small);
        binding = false;
        updateLabels();
    }

    private void updateLabels() {
        double x = Math.pow(10, s.boost / 20.0);
        boostOut.setText((s.boost > 0 ? "+" + s.boost : "0") + " dB · 约 " + String.format(java.util.Locale.ROOT, "%.1f", x) + " 倍");
        drumsOut.setText("+" + s.drums + " dB");
        punchOut.setText(s.punch > 0 ? s.punch + " 档" : "关");
        vocalOut.setText("+" + s.vocal + " dB");
        int p = s.matchingPreset();
        for (int i = 0; i < presets.length; i++) presets[i].setSelected(i == p);
    }

    private void refreshSoon() {
        ui.postDelayed(this::refresh, 250);
        ui.postDelayed(this::refresh, 900);
    }

    private void refresh() {
        boolean on = BoostService.running;
        toggle.setText(on ? "停止放大" : "开始放大");
        toggle.setSelected(on);
        int color;
        if (on && Engine.MODE_FULL.equals(BoostService.mode)) {
            status.setText("正在放大：现在去抖音、B站播放就行。均衡、重音、防破音都在工作。");
            color = getColor(R.color.ok);
        } else if (on) {
            status.setText("正在放大（简化模式）：这台手机不支持完整音效，只有放大和粗略均衡，重音加强用不了。");
            color = getColor(R.color.tape2);
        } else if (BoostService.lastError != null) {
            status.setText("这台手机不允许给其他 App 加音效。可以改用网页版：录屏后把录屏选进扩音器。");
            color = getColor(R.color.tape);
        } else {
            status.setText("未开启");
            color = getColor(R.color.line);
        }
        GradientDrawable d = (GradientDrawable) dot.getBackground().mutate();
        d.setColor(color);
    }

    private void askNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 1);
        }
    }
}
