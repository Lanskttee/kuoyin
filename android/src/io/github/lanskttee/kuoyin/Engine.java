package io.github.lanskttee.kuoyin;

import android.media.audiofx.DynamicsProcessing;
import android.media.audiofx.Equalizer;
import android.media.audiofx.LoudnessEnhancer;

/**
 * 全局音效：挂在系统的总输出（音频会话 0）上，所有 App 播放的声音都会经过它。
 *
 * 首选 DynamicsProcessing（安卓 9+ 自带）：
 *   均衡（小喇叭高通、底鼓、去闷、人声、军鼓亮度）
 *   → 两段压缩（低频一段、其余一段；启动时间随「重音加强」变慢，让鼓点头部先冲出去）
 *   → 限幅器（挡住峰值，防破音）
 * 手机不支持时退回 LoudnessEnhancer + Equalizer（只有放大和粗略均衡）。
 */
final class Engine {
    static final String MODE_FULL = "full";
    static final String MODE_BASIC = "basic";

    private DynamicsProcessing dp;
    private LoudnessEnhancer le;
    private Equalizer eq;
    String mode;
    String error;

    private static final int CHANNELS = 2;
    // 均衡每一段的上边界（Hz）
    private static final float[] EQ_EDGES = {90f, 200f, 450f, 1500f, 3500f, 6000f, 20000f};
    private static final float[] MBC_EDGES = {200f, 20000f};

    boolean start(Settings s) {
        release();
        try {
            DynamicsProcessing.Config cfg = new DynamicsProcessing.Config.Builder(
                    DynamicsProcessing.VARIANT_FAVOR_FREQUENCY_RESOLUTION,
                    CHANNELS,
                    true, EQ_EDGES.length,      // pre EQ
                    true, MBC_EDGES.length,     // 多段压缩
                    false, 0,                   // post EQ 不用
                    true)                       // 限幅器
                    .build();
            cfg.setPreEqAllChannelsTo(preEq(s));
            cfg.setMbcAllChannelsTo(mbc(s));
            cfg.setLimiterAllChannelsTo(limiter());
            dp = new DynamicsProcessing(Integer.MAX_VALUE, 0, cfg);
            dp.setEnabled(true);
            mode = MODE_FULL;
            return true;
        } catch (Throwable t) {
            error = String.valueOf(t.getMessage());
            if (dp != null) { try { dp.release(); } catch (Throwable ignored) { } dp = null; }
        }
        try {
            le = new LoudnessEnhancer(0);
            try { eq = new Equalizer(Integer.MAX_VALUE, 0); } catch (Throwable t) { eq = null; }
            applyBasic(s);
            le.setEnabled(true);
            if (eq != null) eq.setEnabled(true);
            mode = MODE_BASIC;
            return true;
        } catch (Throwable t) {
            error = String.valueOf(t.getMessage());
            release();
            return false;
        }
    }

    void apply(Settings s) {
        try {
            if (dp != null) {
                dp.setPreEqAllChannelsTo(preEq(s));
                dp.setMbcAllChannelsTo(mbc(s));
                dp.setLimiterAllChannelsTo(limiter());
            } else if (le != null) {
                applyBasic(s);
            }
        } catch (Throwable ignored) {
            // 系统偶尔会把音效收回（比如别的音效 App 抢占），下次开关时会重新创建
        }
    }

    void release() {
        if (dp != null) { try { dp.setEnabled(false); dp.release(); } catch (Throwable ignored) { } dp = null; }
        if (le != null) { try { le.setEnabled(false); le.release(); } catch (Throwable ignored) { } le = null; }
        if (eq != null) { try { eq.setEnabled(false); eq.release(); } catch (Throwable ignored) { } eq = null; }
        mode = null;
    }

    /** 每一段均衡的增益（dB），和网页版的思路一致。 */
    private static float[] eqGains(Settings s) {
        return new float[]{
                s.small ? -14f : 0f,                       // < 90Hz：小喇叭发不出来，切掉省力气
                s.drums,                                   // 90–200Hz：底鼓的「咚」
                -s.vocal * 0.35f,                          // 200–450Hz：发闷的低中频
                0f,                                        // 450–1500Hz
                s.vocal + (s.small ? 3f : 0f),             // 1.5–3.5kHz：人声、咬字，人耳最敏感
                s.drums * 0.45f,                           // 3.5–6kHz：军鼓、镲的清脆
                0f,                                        // 6kHz 以上
        };
    }

    private static DynamicsProcessing.Eq preEq(Settings s) {
        float[] g = eqGains(s);
        DynamicsProcessing.Eq e = new DynamicsProcessing.Eq(true, true, EQ_EDGES.length);
        for (int i = 0; i < EQ_EDGES.length; i++) {
            e.setBand(i, new DynamicsProcessing.EqBand(true, EQ_EDGES[i], g[i]));
        }
        return e;
    }

    private static DynamicsProcessing.Mbc mbc(Settings s) {
        DynamicsProcessing.Mbc m = new DynamicsProcessing.Mbc(true, true, MBC_EDGES.length);
        float ratio = s.boost > 0 ? 1f + s.boost / 6f : 1f;
        // 重音加强：压缩启动越慢，鼓点头部越能在被压之前冲出去
        float attack = 3f + s.punch * 4f;     // 3ms .. 43ms
        float release = 120f;
        for (int i = 0; i < MBC_EDGES.length; i++) {
            boolean low = i == 0;
            float post = low ? s.boost * 0.5f : s.boost * 0.75f;  // 低频少推一些，省出余量给鼓点和人声
            m.setBand(i, new DynamicsProcessing.MbcBand(
                    true, MBC_EDGES[i],
                    attack, release,
                    ratio, -24f, 10f,
                    -90f, 1f,          // 不用噪声门和扩展器
                    0f, post));
        }
        return m;
    }

    private static DynamicsProcessing.Limiter limiter() {
        // inUse, enabled, linkGroup, attack(ms), release(ms), ratio, threshold(dB), postGain(dB)
        return new DynamicsProcessing.Limiter(true, true, 0, 1f, 80f, 12f, -2f, 0f);
    }

    private void applyBasic(Settings s) {
        if (le != null) le.setTargetGain(s.boost * 100);  // 单位是 0.01 dB
        if (eq == null) return;
        short bands = eq.getNumberOfBands();
        short[] range = eq.getBandLevelRange();
        float[] g = eqGains(s);
        for (short b = 0; b < bands; b++) {
            float hz = eq.getCenterFreq(b) / 1000f;
            int idx = EQ_EDGES.length - 1;
            for (int i = 0; i < EQ_EDGES.length; i++) {
                if (hz <= EQ_EDGES[i]) { idx = i; break; }
            }
            int mb = Math.round(g[idx] * 100f);
            mb = Math.max(range[0], Math.min(range[1], mb));
            eq.setBandLevel(b, (short) mb);
        }
    }
}
