package io.github.lanskttee.kuoyin;

import android.media.audiofx.DynamicsProcessing;
import android.media.audiofx.Equalizer;
import android.media.audiofx.LoudnessEnhancer;

/**
 * 全局音效：挂在系统的总输出（音频会话 0）上，所有 App 播放的声音都会经过它。
 *
 * 首选 DynamicsProcessing（安卓 9+ 自带）：
 *   16 段均衡（按一条平滑曲线取值：小喇叭高通、底鼓、去闷、人声、军鼓亮度）
 *   → 四段压缩（低音 / 低中 / 人声 / 高音分开压：底鼓一响不会把歌词压下去；
 *      低音段压得更狠，省出余量；启动时间随「重音加强」变慢，让鼓点头部先冲出去）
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
    // 均衡每一段的上边界（Hz），按对数大致均匀分布，曲线更平滑
    private static final float[] EQ_EDGES = {
            60f, 90f, 125f, 175f, 250f, 350f, 500f, 700f,
            1000f, 1400f, 2000f, 2800f, 4000f, 5600f, 8000f, 20000f};
    // 四段压缩的上边界：低音 / 低中 / 人声咬字 / 高音
    private static final float[] MBC_EDGES = {150f, 600f, 4500f, 20000f};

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

    /** 以 fc 为中心、宽 width 个八度的钟形 */
    private static double bell(double f, double fc, double width) {
        double o = Math.log(f / fc) / Math.log(2) / width;
        return Math.exp(-0.5 * o * o);
    }

    /** 目标均衡曲线（dB），和网页版的思路一致 */
    static double curve(Settings s, double f) {
        double g = 0;
        if (s.small) {
            // 小喇叭发不出 90Hz 以下：平滑地切掉，省力气给鼓点和人声
            double x = Math.log(f / 90.0) / Math.log(2);
            g += -14.0 / (1 + Math.exp(6 * x));
        }
        g += s.drums * bell(f, s.small ? 150 : 100, 0.6);    // 底鼓的「咚」
        g += s.drums * 0.35 * bell(f, 4200, 0.7);           // 军鼓、镲的清脆
        g += s.vocal * bell(f, 2500, 0.8);                  // 人声、咬字
        g -= s.vocal * 0.35 * bell(f, 300, 0.7);            // 发闷的低中频
        if (s.small) g += 2 * bell(f, 3200, 1.0);           // 人耳最敏感的频段，小喇叭上提一点（多了会刺耳）
        return g;
    }

    private static DynamicsProcessing.Eq preEq(Settings s) {
        DynamicsProcessing.Eq e = new DynamicsProcessing.Eq(true, true, EQ_EDGES.length);
        float lo = 30f;
        for (int i = 0; i < EQ_EDGES.length; i++) {
            double center = Math.sqrt(lo * Math.min(EQ_EDGES[i], 16000f));
            e.setBand(i, new DynamicsProcessing.EqBand(true, EQ_EDGES[i], (float) curve(s, center)));
            lo = EQ_EDGES[i];
        }
        return e;
    }

    private static DynamicsProcessing.Mbc mbc(Settings s) {
        DynamicsProcessing.Mbc m = new DynamicsProcessing.Mbc(true, true, MBC_EDGES.length);
        float r = s.boost > 0 ? 1f + s.boost / 6f : 1f;
        float rLow = s.boost > 0 ? 1f + s.boost / 4f : 1f;  // 低音段压得更狠：底鼓的峰值在这里就挡住
        float p = s.punch;
        // 每段：起音(ms)、释放(ms)、压缩比、门限(dB)、补偿增益(dB)
        float[][] bands = {
                {10f + p * 4f, 200f, rLow, -28f, s.boost * 0.45f},   // 低音：底鼓、贝斯
                {8f + p * 3f, 150f, r, -24f, s.boost * 0.70f},       // 低中：鼓身、男声低音
                {5f + p * 2f, 120f, r, -24f, s.boost * 0.80f},       // 人声、咬字：推得最多
                {3f + p, 80f, r, -24f, s.boost * 0.70f},             // 高音：镲、齿音
        };
        for (int i = 0; i < MBC_EDGES.length; i++) {
            float[] b = bands[i];
            m.setBand(i, new DynamicsProcessing.MbcBand(
                    true, MBC_EDGES[i],
                    b[0], b[1],
                    b[2], b[3], 10f,
                    -90f, 1f,          // 不用噪声门和扩展器
                    0f, b[4]));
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
        for (short b = 0; b < bands; b++) {
            double hz = eq.getCenterFreq(b) / 1000.0;
            int mb = (int) Math.round(curve(s, hz) * 100);
            mb = Math.max(range[0], Math.min(range[1], mb));
            eq.setBandLevel(b, (short) mb);
        }
    }
}
