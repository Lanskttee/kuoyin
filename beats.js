/* 排练扩音器 — 节拍识别（给「八拍计数」和「节拍提示音」用）
 *
 * 1. 把歌解码、混成单声道、降到 22050Hz
 * 2. 频谱通量：每 10ms 看一次各个频率「突然变响」了多少，得到一条「起音强度」曲线
 * 3. 速度：对起音曲线做自相关，在 60~200 BPM 里找最像的周期（偏向 120 BPM 左右，跳舞歌大多在这附近）
 * 4. 节拍位置：动态规划（Ellis 2007），既要落在起音强的地方，又要间隔接近上面的周期
 * 5. 第一拍（「1」）：和弦、低音一般在「1」上换，底鼓也常落在「1」上，两样一起看；
 *    不准的话，用户在播放时点「这拍是 1」改
 */
(function () {
  // 先让浏览器重采样到 22050Hz，再自己二合一降到 11025Hz（节拍用不到 5kHz 以上）
  const RENDER_SR = 22050, SR = 11025, N = 512, HOP = 110;   // 每帧约 10ms
  const LB0 = 2, LB1 = 16;                        // 低音区 43~340Hz 的频谱，用来看低音 / 和弦什么时候换
  const FPS = SR / HOP;

  // 预先算好的位反转表和旋转因子，FFT 只做加减乘
  const BITREV = new Uint16Array(N), COS = new Float32Array(N / 2), SIN = new Float32Array(N / 2);
  (function () {
    for (let i = 0, j = 0; i < N; i++) {
      BITREV[i] = j;
      let bit = N >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
    }
    for (let k = 0; k < N / 2; k++) { COS[k] = Math.cos(-2 * Math.PI * k / N); SIN[k] = Math.sin(-2 * Math.PI * k / N); }
  })();
  function fft(re, im) {
    for (let i = 0; i < N; i++) {
      const j = BITREV[i];
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= N; len <<= 1) {
      const half = len >> 1, step = N / len;
      for (let i = 0; i < N; i += len) {
        for (let k = 0, w = 0; k < half; k++, w += step) {
          const a = i + k, b = a + half, cr = COS[w], ci = SIN[w];
          const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        }
      }
    }
  }

  const tick = () => new Promise((r) => setTimeout(r, 0));

  async function onsetEnvelope(x, progress) {
    const frames = Math.max(0, Math.floor((x.length - N) / HOP));
    const win = new Float32Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
    const bins = Math.floor(5000 / (SR / N));
    const lowBins = Math.ceil(160 / (SR / N));
    const env = new Float32Array(frames), low = new Float32Array(frames);
    const LBN = LB1 - LB0, spec = new Float32Array(frames * LBN);
    let prev = new Float32Array(bins), cur = new Float32Array(bins);
    const re = new Float32Array(N), im = new Float32Array(N);
    const mag1 = new Float32Array(bins), mag2 = new Float32Array(bins);
    const doFrame = (f, mag) => {
      let s = 0, sl = 0;
      for (let k = 1; k < bins; k++) {
        cur[k] = Math.log(1 + 100 * mag[k]);
        const d = cur[k] - prev[k];
        if (d > 0) { s += d; if (k < lowBins) sl += d; }
      }
      env[f] = s; low[f] = sl;
      for (let k = LB0; k < LB1; k++) spec[f * LBN + k - LB0] = cur[k];
      const t = prev; prev = cur; cur = t;
    };
    // 一次复数 FFT 同时算两帧：实部放第 f 帧，虚部放第 f+1 帧，再拆开
    for (let f = 0; f < frames; f += 2) {
      const o1 = f * HOP, o2 = o1 + HOP, two = f + 1 < frames;
      for (let i = 0; i < N; i++) { re[i] = x[o1 + i] * win[i]; im[i] = two ? x[o2 + i] * win[i] : 0; }
      fft(re, im);
      for (let k = 1; k < bins; k++) {
        const ar = re[k], ai = im[k], br = re[N - k], bi = im[N - k];
        const x1r = ar + br, x1i = ai - bi, x2r = ai + bi, x2i = br - ar;
        mag1[k] = 0.5 * Math.sqrt(x1r * x1r + x1i * x1i);
        mag2[k] = 0.5 * Math.sqrt(x2r * x2r + x2i * x2i);
      }
      doFrame(f, mag1);
      if (two) doFrame(f + 1, mag2);
      if ((f & 4095) === 0) { if (progress) progress(f / frames); await tick(); }
    }
    // 去掉缓慢变化的部分（减去 ±0.25 秒的平均），只留「突然变响」
    const w = Math.round(0.25 * FPS), out = new Float32Array(frames);
    let acc = 0;
    for (let i = 0; i < Math.min(frames, w); i++) acc += env[i];
    for (let i = 0; i < frames; i++) {
      if (i + w < frames) acc += env[i + w];
      if (i - w - 1 >= 0) acc -= env[i - w - 1];
      const cnt = Math.min(frames - 1, i + w) - Math.max(0, i - w) + 1;
      out[i] = Math.max(0, env[i] - acc / cnt);
    }
    let sd = 0; for (let i = 0; i < frames; i++) sd += out[i] * out[i];
    sd = Math.sqrt(sd / Math.max(1, frames)) || 1;
    for (let i = 0; i < frames; i++) out[i] /= sd;
    return { env: out, low, spec, LBN };
  }

  function estimatePeriod(env) {
    const minLag = Math.floor(60 * FPS / 200), maxLag = Math.ceil(60 * FPS / 60);
    const n = env.length, ac = new Float32Array(maxLag + 2);
    for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
      let s = 0;
      for (let i = 0; i + lag < n; i++) s += env[i] * env[i + lag];
      ac[lag] = s / (n - lag);
    }
    let best = minLag, bestScore = -Infinity;
    for (let lag = minLag; lag <= maxLag; lag++) {
      const bpm = 60 * FPS / lag;
      const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2));
      // 同时看一倍和两倍周期，减少「快一倍 / 慢一倍」的错误
      const lag2 = lag * 2 <= maxLag + 1 ? ac[lag * 2] : 0;
      const score = (ac[lag] + 0.5 * lag2) * prior;
      if (score > bestScore) { bestScore = score; best = lag; }
    }
    // 抛物线插值，周期精确到小数帧
    const a = ac[best - 1], b = ac[best], c = ac[best + 1];
    const den = a - 2 * b + c;
    const shift = den !== 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)) : 0;
    return best + shift;
  }

  function trackBeats(env, period, tightness) {
    const n = env.length, score = new Float32Array(n), back = new Int32Array(n).fill(-1);
    const lo = Math.round(period / 2), hi = Math.round(period * 2);
    for (let t = 0; t < n; t++) {
      let best = 0, arg = -1;
      for (let tau = t - hi; tau <= t - lo; tau++) {
        if (tau < 0) continue;
        const d = Math.log((t - tau) / period);
        const v = score[tau] - tightness * d * d;
        if (arg < 0 || v > best) { best = v; arg = tau; }
      }
      score[t] = env[t] + (arg >= 0 ? best : 0);
      back[t] = arg;
    }
    // 从最后一个周期里得分最高的地方往回找
    let end = n - 1, m = -Infinity;
    for (let t = Math.max(0, n - Math.round(period)); t < n; t++) if (score[t] > m) { m = score[t]; end = t; }
    const beats = [];
    for (let t = end; t >= 0; t = back[t]) { beats.push(t); if (back[t] < 0) break; }
    beats.reverse();
    // 开头没起音的「空拍」去掉
    while (beats.length && env[beats[0]] < 0.3) beats.shift();
    return beats;
  }

  /**
   * @param {ArrayBuffer} data 音频或视频文件内容
   * @param {BaseAudioContext} ctx 用来解码的 AudioContext
   * @returns {Promise<{bpm:number, beats:number[], downbeat:number}>} beats 是秒；downbeat 是第一个「1」在 beats 里的序号
   */
  async function analyze(data, ctx, progress) {
    const T = { t: performance.now() }, mark = (k) => { const n = performance.now(); T[k] = Math.round(n - T.t); T.t = n; };
    const decoded = await new Promise((res, rej) => {
      const p = ctx.decodeAudioData(data, res, rej);
      if (p && p.then) p.then(res, rej);
    });
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const oc = new OAC(1, Math.max(1, Math.ceil(decoded.duration * RENDER_SR)), RENDER_SR);
    const src = oc.createBufferSource(); src.buffer = decoded; src.connect(oc.destination); src.start();
    mark("decode");
    const full = (await oc.startRendering()).getChannelData(0);
    const mono = new Float32Array(full.length >> 1);
    for (let i = 0; i < mono.length; i++) mono[i] = 0.5 * (full[2 * i] + full[2 * i + 1]);
    mark("resample");
    await tick();
    const { env, low, spec, LBN } = await onsetEnvelope(mono, progress);
    mark("onset");
    if (env.length < FPS * 4) throw new Error("太短了");
    const period = estimatePeriod(env);
    mark("tempo");
    const frames = trackBeats(env, period, 100);
    mark("track");
    if (frames.length < 8) throw new Error("没找到稳定的节拍");
    // 帧时间 → 秒（窗口中心附近才是起音的位置；+11ms 是用内置示例节拍校准出来的）
    const offset = (N / 2) / SR + 0.011;
    const beats = frames.map((f) => f / FPS + offset);
    // 每一拍的两个线索：① 底鼓有多重 ② 低音区的频谱和上一拍比变了多少（换和弦）
    const kickAt = frames.map((f) => {
      let s = 0;
      for (let k = Math.max(0, f - 2); k <= Math.min(low.length - 1, f + 2); k++) s += low[k];
      return s;
    });
    const avgSpec = (a, b) => {
      const v = new Float32Array(LBN); let c = 0;
      for (let f = a; f < b; f++) { for (let k = 0; k < LBN; k++) v[k] += spec[f * LBN + k]; c++; }
      if (c) for (let k = 0; k < LBN; k++) v[k] /= c;
      return v;
    };
    const segs = [];
    for (let i = 0; i + 1 < frames.length; i++) segs.push(avgSpec(frames[i], frames[i + 1]));
    const changeAt = frames.map((_, i) => {
      if (i < 1 || i >= segs.length) return 0;
      let d = 0; for (let k = 0; k < LBN; k++) { const x = segs[i][k] - segs[i - 1][k]; d += x * x; }
      return Math.sqrt(d);
    });
    const phaseScore = (arr) => {
      const out = [0, 0, 0, 0], cnt = [0, 0, 0, 0];
      arr.forEach((v, i) => { out[i % 4] += v; cnt[i % 4]++; });
      const m = out.map((v, p) => v / Math.max(1, cnt[p]));
      const mean = (m[0] + m[1] + m[2] + m[3]) / 4 || 1;
      return m.map((v) => v / mean);
    };
    const pk = phaseScore(kickAt), pc = phaseScore(changeAt);
    let bestPhase = 0, best = -Infinity;
    for (let p = 0; p < 4; p++) {
      const sc = pk[p] + 1.5 * pc[p];
      if (sc > best) { best = sc; bestPhase = p; }
    }
    mark("downbeat"); delete T.t;
    return { bpm: 60 * FPS / period, beats, downbeat: bestPhase, timing: T };
  }

  window.RehearsalBeats = { analyze };
})();
