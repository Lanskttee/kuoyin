package io.github.lanskttee.kuoyin;

import android.content.Context;
import android.content.SharedPreferences;

/** 用户设置。和网页版的预设保持一致。 */
final class Settings {
    int boost = 8;    // 0..18 dB
    int drums = 5;    // 0..12 dB
    int punch = 5;    // 0..10 档
    int vocal = 4;    // 0..12 dB
    boolean small = true;

    static final int[][] PRESETS = {
            // boost, drums, punch, vocal, small(1/0)
            {0, 0, 0, 0, 0},   // 原声
            {8, 5, 5, 4, 1},   // 排练推荐
            {14, 6, 7, 5, 1},  // 最大声
    };

    void applyPreset(int i) {
        int[] p = PRESETS[i];
        boost = p[0]; drums = p[1]; punch = p[2]; vocal = p[3]; small = p[4] == 1;
    }

    int matchingPreset() {
        for (int i = 0; i < PRESETS.length; i++) {
            int[] p = PRESETS[i];
            if (p[0] == boost && p[1] == drums && p[2] == punch && p[3] == vocal && (p[4] == 1) == small) return i;
        }
        return -1;
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("kuoyin", Context.MODE_PRIVATE);
    }

    static Settings load(Context c) {
        SharedPreferences p = prefs(c);
        Settings s = new Settings();
        s.boost = clamp(p.getInt("boost", s.boost), 0, 18);
        s.drums = clamp(p.getInt("drums", s.drums), 0, 12);
        s.punch = clamp(p.getInt("punch", s.punch), 0, 10);
        s.vocal = clamp(p.getInt("vocal", s.vocal), 0, 12);
        s.small = p.getBoolean("small", s.small);
        return s;
    }

    void save(Context c) {
        prefs(c).edit()
                .putInt("boost", boost).putInt("drums", drums).putInt("punch", punch)
                .putInt("vocal", vocal).putBoolean("small", small)
                .apply();
    }

    static int clamp(int v, int lo, int hi) {
        return Math.max(lo, Math.min(hi, v));
    }
}
