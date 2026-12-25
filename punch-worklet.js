/* 重音加强（瞬态增强器）
 * 用一快一慢两条包络跟踪音量：鼓刚打下去时快包络先冲上来，两者的比值变大，
 * 这一瞬间把增益顶上去（最多 +10 dB）；鼓声过去后的余音稍微压一点（最多 -6 dB）。
 * 这样经过限幅器之后，重拍依然比周围突出，鼓点更有冲击力、更好踩拍。
 * 增益变化经过约 1.5 ms 的平滑，避免产生毛刺。
 */
class PunchProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: "amount", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" }];
  }
  constructor() {
    super();
    const sr = sampleRate;
    const k = (ms) => 1 - Math.exp(-1 / (ms * 0.001 * sr));
    this.fa = k(0.5); this.fr = k(25);    // 快包络：起得快，落得也比较快
    this.sa = k(25); this.sr = k(250);    // 慢包络：代表这段音乐的「平均」响度
    this.gk = k(1.5);                     // 增益平滑
    this.st = [];
  }
  process(inputs, outputs, params) {
    const inp = inputs[0], out = outputs[0];
    const amt = params.amount[0];
    const maxDb = 10 * amt;                       // 鼓点打下去那一下最多顶 +10 dB
    const sustDb = 6 * amt;                       // 两下鼓点之间的余音最多让 6 dB
    for (let c = 0; c < out.length; c++) {
      const x = inp[c], y = out[c];
      if (!x) { y.fill(0); continue; }
      const s = this.st[c] || (this.st[c] = { f: 0, s: 0, g: 1 });
      let f = s.f, sl = s.s, g = s.g;
      for (let i = 0; i < x.length; i++) {
        const a = Math.abs(x[i]);
        f += (a > f ? this.fa : this.fr) * (a - f);
        sl += (a > sl ? this.sa : this.sr) * (a - sl);
        let target = 1;
        if (amt > 0 && sl > 1e-5) {
          if (f > sl) {
            // 起音：比值 1→3 对应 0→满额
            const r = Math.min(1, (f / sl - 1) / 2);
            target = Math.pow(10, (maxDb * r) / 20);
          } else if (f > 1e-6) {
            // 余音：快包络掉下去了，说明这一下鼓已经过去，让一点位置给下一下
            const r = Math.min(1, (sl / f - 1) / 1.5);
            target = Math.pow(10, (-sustDb * r) / 20);
          }
        }
        g += this.gk * (target - g);
        y[i] = x[i] * g;
      }
      s.f = f; s.s = sl; s.g = g;
    }
    return true;
  }
}
registerProcessor("punch", PunchProcessor);
