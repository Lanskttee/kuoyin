/* 排练扩音器 — 信号链（index.html 和 dev/test.html 共用）
 *
 *  人声居中增强(中间提、两侧收)
 *    ├─ 主路：高通(小喇叭) → 去闷 → 底鼓 → 军鼓亮度 → 人声 → 响度频段 ─┐
 *    └─ 虚拟低音：取 120Hz 以下 → 生成倍频 → 只留 120~500Hz ──────────┤
 *  → 推子 → 三段压缩 + 每段各自限幅（低 / 中 / 高分开处理，底鼓不会把歌词压下去）
 *  → 重音加强(瞬态) → 总限幅器(挡剩下的峰值) → 补偿 → 安全削波(几乎不触发)
 *
 * 原则：响度主要靠压缩和限幅「无失真」地提上来；削波只是最后一道保险。
 * 浏览器的 DynamicsCompressor 会自带补偿增益(makeup)，这里扣掉一半，
 * 让滑块上的 dB 和实际推的量大致对得上。
 */
(function () {
  const BASE = (document.currentScript && document.currentScript.src) || location.href;
  const dbToLin = (db) => Math.pow(10, db / 20);
  // Web Audio 规范里压缩器的自动补偿：0dBFS 输入时增益的 0.6 次方的倒数
  const makeupDb = (thr, ratio) => -0.6 * thr * (1 - 1 / ratio);

  const LIM_THR = -3;
  const LIM_RATIO = 20;
  const COMP_THR = -24;
  const XO_LOW = 150;    // 低频 / 中频 分界
  const XO_HIGH = 4000;  // 中频 / 高频 分界
  // 注意：Web Audio 的 lowpass/highpass 的 Q 单位是 dB。巴特沃斯（不凸起）是 20·log10(0.7071) ≈ -3.01 dB
  const BUTTER_Q = 20 * Math.log10(Math.SQRT1_2);

  function softCurve() {
    const n = 8192, c = new Float32Array(n), t = 0.94;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1, a = Math.abs(x);
      c[i] = a < t ? x : Math.sign(x) * (t + (1 - t) * Math.tanh((a - t) / (1 - t)));
    }
    return c;
  }
  // 虚拟低音用：奇次(tanh) + 偶次(平方) 谐波都有，底鼓的「咚」会变成小喇叭能放出来的 2~4 倍频
  function harmonicCurve() {
    const n = 4096, c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = 0.7 * Math.tanh(2.2 * x) + 0.45 * x * x;
    }
    return c;
  }

  /* 加载「重音加强」处理器。不支持的老浏览器返回 false，其余功能照常 */
  async function prepare(ctx) {
    try {
      if (!ctx.audioWorklet) return false;
      await ctx.audioWorklet.addModule(new URL("punch-worklet.js", BASE).href);
      return true;
    } catch (e) {
      return false;
    }
  }

  function build(ctx, withPunch) {
    const O = window.__dspOpts || {};  // 只给 dev/test.html 调参用
    const GLUE_COMP = O.glueComp != null ? O.glueComp : 0.5;
    const biquad = (type, f, q, g) => {
      const b = ctx.createBiquadFilter();
      b.type = type; b.frequency.value = f;
      if (q != null) b.Q.value = q;
      if (g != null) b.gain.value = g;
      return b;
    };
    const chainNodes = (nodes) => { for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]); return nodes; };
    // 两个巴特沃斯串起来 = LR4 分频，低频段 + 高频段加起来是平的
    const lr4 = (type, f) => chainNodes([biquad(type, f, BUTTER_Q), biquad(type, f, BUTTER_Q)]);

    /* ---- 人声居中增强（中/侧处理）---- */
    const up = ctx.createGain();  // 单声道文件先变成左右一样的立体声
    up.channelCount = 2; up.channelCountMode = "explicit"; up.channelInterpretation = "speakers";
    const split = ctx.createChannelSplitter(2);
    const merge = ctx.createChannelMerger(2);
    const ll = ctx.createGain(), rr = ctx.createGain(), lr = ctx.createGain(), rl = ctx.createGain();
    up.connect(split);
    split.connect(ll, 0); split.connect(lr, 0);
    split.connect(rr, 1); split.connect(rl, 1);
    ll.connect(merge, 0, 0); rl.connect(merge, 0, 0);
    rr.connect(merge, 0, 1); lr.connect(merge, 0, 1);

    /* ---- 主路均衡 ---- */
    const hp = biquad("highpass", 20, BUTTER_Q);
    const mud = biquad("peaking", 300, 1.0, 0);
    const kick = biquad("peaking", 100, 0.9, 0);
    const snap = biquad("peaking", 4200, 1.1, 0);
    const voc = biquad("peaking", 2500, 0.8, 0);
    const loud = biquad("peaking", 3200, 0.7, 0);
    merge.connect(hp);
    chainNodes([hp, mud, kick, snap, voc, loud]);

    /* ---- 虚拟低音 ---- */
    const vbIn = lr4("lowpass", 120);
    const vbDrive = ctx.createGain(); vbDrive.gain.value = 4;
    const vbShape = ctx.createWaveShaper(); vbShape.curve = harmonicCurve(); vbShape.oversample = "2x";
    const vbHp = lr4("highpass", 120);
    const vbLp = biquad("lowpass", 500, BUTTER_Q);
    const vbOut = ctx.createGain(); vbOut.gain.value = 0;
    merge.connect(vbIn[0]);
    vbIn[1].connect(vbDrive); vbDrive.connect(vbShape); vbShape.connect(vbHp[0]); vbHp[1].connect(vbLp); vbLp.connect(vbOut);

    const mix = ctx.createGain();
    loud.connect(mix); vbOut.connect(mix);

    /* ---- 三段压缩 ---- */
    const comp = (attack, release) => {
      const c = ctx.createDynamicsCompressor();
      c.threshold.value = COMP_THR; c.knee.value = 10; c.ratio.value = 1;
      c.attack.value = attack; c.release.value = release;
      return c;
    };
    // 启动时间都偏慢，让鼓的瞬态先过去；低频释放慢一点，避免低音「抖」
    const cLow = comp(0.03, 0.35), cMid = comp(0.02, 0.25), cHigh = comp(0.008, 0.15);
    // 每段自己的限幅器：底鼓的峰值在低频段里就挡住，到不了最后那一级总限幅，人声就不会被底鼓带着往下压
    // （浏览器压缩器自带的补偿增益在后面用一个增益节点扣掉）
    const bandLim = (thr, release) => {
      const c = ctx.createDynamicsCompressor();
      c.threshold.value = thr; c.knee.value = 3; c.ratio.value = 20; c.attack.value = 0.002; c.release.value = release;
      const g = ctx.createGain(); g.gain.value = dbToLin(-makeupDb(thr, 20));
      c.connect(g);
      return { input: c, output: g };
    };
    const lLow = bandLim(O.lowThr != null ? O.lowThr : -12, 0.15);
    const lMid = bandLim(O.midThr != null ? O.midThr : -5, 0.12);
    const lHigh = bandLim(O.highThr != null ? O.highThr : -10, 0.08);
    cLow.connect(lLow.input); cMid.connect(lMid.input); cHigh.connect(lHigh.input);

    const drive = ctx.createGain();
    mix.connect(drive);
    const bLow = lr4("lowpass", XO_LOW);
    const bRest = lr4("highpass", XO_LOW);
    const bMid = lr4("lowpass", XO_HIGH);
    const bHigh = lr4("highpass", XO_HIGH);
    const sum = ctx.createGain();
    if (O.singleBand) { drive.connect(cMid); lMid.output.connect(sum); }  // 只给测试对比用：旧版的全频段压缩
    else {
      drive.connect(bLow[0]); bLow[1].connect(cLow); lLow.output.connect(sum);
      drive.connect(bRest[0]);
      bRest[1].connect(bMid[0]); bMid[1].connect(cMid); lMid.output.connect(sum);
      bRest[1].connect(bHigh[0]); bHigh[1].connect(cHigh); lHigh.output.connect(sum);
    }
    const comps = [cLow, cMid, cHigh];

    let punch = null;
    if (withPunch) {
      try { punch = new AudioWorkletNode(ctx, "punch"); } catch (e) { punch = null; }
    }

    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = LIM_THR; lim.knee.value = 0; lim.ratio.value = LIM_RATIO;
    lim.attack.value = 0.003;
    lim.release.value = 0.25;    // 释放太快会让低频波形变形，听起来发毛

    const trim = ctx.createGain();
    trim.gain.value = dbToLin(-(makeupDb(LIM_THR, LIM_RATIO) + (O.trimExtra != null ? O.trimExtra : -0.7)));
    const clip = ctx.createWaveShaper();
    clip.curve = softCurve(); clip.oversample = "4x";

    if (punch) { sum.connect(punch); punch.connect(lim); } else sum.connect(lim);
    lim.connect(trim); trim.connect(clip);

    const set = (p, v) => {
      p.cancelScheduledValues(ctx.currentTime);
      p.setTargetAtTime(v, ctx.currentTime, 0.05);
    };

    return {
      input: up,
      output: clip,
      hasPunch: !!punch,
      /* s: { boost, drums, punch, vocal, small, center }，guardDb 为音质保护自动收回的量(≤0) */
      apply(s, guardDb) {
        // 人声居中：跟着「歌词清晰」走。中间最多 +1.5 dB，两侧最多 -6 dB
        const c = s.center === false ? 0 : Math.min(1, s.vocal / 8);
        const gm = dbToLin(1.5 * c), gs = dbToLin(-6 * c);
        set(ll.gain, (gm + gs) / 2); set(rr.gain, (gm + gs) / 2);
        set(lr.gain, (gm - gs) / 2); set(rl.gain, (gm - gs) / 2);

        set(hp.frequency, s.small ? 100 : 20);
        // 手机/笔记本喇叭发不出 100Hz，小喇叭模式下把底鼓的力度放在 150Hz
        set(kick.frequency, s.small ? 150 : 100);
        set(kick.gain, s.drums);
        set(snap.gain, s.drums * 0.35);
        set(voc.gain, s.vocal);
        set(mud.gain, -s.vocal * 0.35);
        set(loud.gain, s.small ? 2 : 0);   // 多了会刺耳
        // 虚拟低音只在小喇叭模式下开，强度跟着「鼓点加强」
        set(vbOut.gain, s.small ? 0.15 + s.drums * 0.05 : 0);

        if (punch) set(punch.parameters.get("amount"), Math.max(0, Math.min(1, (s.punch || 0) / 10)));
        const ratio = s.boost > 0 ? 1 + s.boost / 6 : 1;
        comps.forEach((k) => { k.ratio.value = ratio; });
        const driveDb = s.boost - (ratio > 1 ? GLUE_COMP * makeupDb(COMP_THR, ratio) : 0) + (guardDb || 0);
        set(drive.gain, dbToLin(driveDb));
      },
      reduction() {
        const r = lim.reduction;
        return typeof r === "number" ? r : (r && r.value) || 0;
      },
    };
  }

  window.RehearsalDSP = { prepare, build, dbToLin };
})();
