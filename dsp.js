/* 排练扩音器 — 信号链（index.html 和 dev/test.html 共用）
 *
 * 高通(小喇叭) → 去闷(300Hz) → 底鼓 → 军鼓亮度(4.2k) → 人声(2.5k)
 *   → 轻压缩(让小声部分上来) → 推子 → 限幅器(挡峰值) → 补偿 → 安全削波(几乎不触发)
 *
 * 原则：响度主要靠压缩和限幅「无失真」地提上来；削波只是最后一道保险。
 * 浏览器的 DynamicsCompressor 会自带补偿增益(makeup)，这里算出来再扣掉，
 * 保证滑块上的 dB 就是实际推的量，不会偷偷多推。
 */
(function () {
  const dbToLin = (db) => Math.pow(10, db / 20);
  // Web Audio 规范里压缩器的自动补偿：0dBFS 输入时增益的 0.6 次方的倒数
  const makeupDb = (thr, ratio) => -0.6 * thr * (1 - 1 / ratio);

  const LIM_THR = -3;
  const LIM_RATIO = 20;
  const GLUE_THR = -24;

  function softCurve() {
    const n = 8192, c = new Float32Array(n), t = 0.94;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1, a = Math.abs(x);
      c[i] = a < t ? x : Math.sign(x) * (t + (1 - t) * Math.tanh((a - t) / (1 - t)));
    }
    return c;
  }

  function build(ctx) {
    const peak = (f, q) => {
      const b = ctx.createBiquadFilter();
      b.type = "peaking"; b.frequency.value = f; b.Q.value = q; b.gain.value = 0;
      return b;
    };
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass"; hp.Q.value = 0.7; hp.frequency.value = 20;
    const mud = peak(300, 1.0);
    const kick = peak(100, 0.9);
    const snap = peak(4200, 1.1);
    const voc = peak(2500, 0.8);

    const glue = ctx.createDynamicsCompressor();
    glue.threshold.value = GLUE_THR; glue.knee.value = 10; glue.ratio.value = 1;
    glue.attack.value = 0.025;   // 慢一点的启动，让鼓的瞬态先过去，鼓点才有劲
    glue.release.value = 0.3;

    const drive = ctx.createGain();

    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = LIM_THR; lim.knee.value = 0; lim.ratio.value = LIM_RATIO;
    lim.attack.value = 0.003;
    lim.release.value = 0.25;    // 释放太快会让低频波形变形，听起来发毛

    const trim = ctx.createGain();
    const O = window.__dspOpts || {};  // 只给 dev/test.html 调参用
    const GLUE_COMP = O.glueComp != null ? O.glueComp : 0.5;
    trim.gain.value = dbToLin(-(makeupDb(LIM_THR, LIM_RATIO) + (O.trimExtra != null ? O.trimExtra : 0.8)));

    const clip = ctx.createWaveShaper();
    clip.curve = softCurve(); clip.oversample = "4x";

    hp.connect(mud); mud.connect(kick); kick.connect(snap); snap.connect(voc);
    voc.connect(glue); glue.connect(drive); drive.connect(lim); lim.connect(trim); trim.connect(clip);

    const set = (p, v) => {
      p.cancelScheduledValues(ctx.currentTime);
      p.setTargetAtTime(v, ctx.currentTime, 0.05);
    };

    return {
      input: hp,
      output: clip,
      limiter: lim,
      /* s: { boost, drums, vocal, small }，guardDb 为音质保护自动收回的量(≤0) */
      apply(s, guardDb) {
        set(hp.frequency, s.small ? 90 : 20);
        // 手机/笔记本喇叭发不出 100Hz，小喇叭模式下把底鼓的力度放在 150Hz
        set(kick.frequency, s.small ? 150 : 100);
        set(kick.gain, s.drums);
        set(snap.gain, s.drums * 0.45);
        set(voc.gain, s.vocal);
        set(mud.gain, -s.vocal * 0.35);
        const ratio = s.boost > 0 ? 1 + s.boost / 6 : 1;
        glue.ratio.value = ratio;
        const driveDb = s.boost - (ratio > 1 ? GLUE_COMP * makeupDb(GLUE_THR, ratio) : 0) + (guardDb || 0);
        set(drive.gain, dbToLin(driveDb));
      },
      reduction() {
        const r = lim.reduction;
        return typeof r === "number" ? r : (r && r.value) || 0;
      },
    };
  }

  window.RehearsalDSP = { build, dbToLin };
})();
