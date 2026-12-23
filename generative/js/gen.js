/* ==========================================================================
   GenBook 생성 음악 엔진 — 전역 객체 GN (common.js의 MB 위에서 동작)
   - 우연: 시드 난수(GN.rng, fork로 독립 흐름), 분포 다듬기(온도·top-k·top-p), 엔트로피, 1/f 잡음, 랜덤 워크
   - 이론: 조와 선법(GN.key), 로마 숫자 화음(GN.roman), 코드 이름(GN.chord), 보이싱(GN.voice), 진행 사전(GN.PROGS),
     기능 화성 그래프(GN.GRAPHS)와 끝을 정한 진행 생성(GN.progression)
   - 표기: 짧은 악보(GN.parse), 학습용 선율 모음(GN.CORPUS: 공유 저작물 + 이 책의 곡)
   - 소리: BGM 음색(GN.PATCHES → MB.play의 inst), 칩튠 파형, 드럼 키트(GN.drum), 소리 풍경(GN.texture), 효과(GN.fx)
   - 믹스: 트랙·리버브·딜레이·로파이·사이드체인이 있는 버스(GN.bus)
   - 시간: 마디 단위로 미리 짓고 제때 예약하는 재생기(GN.player), 오프라인 렌더(GN.render)와 WAV 내보내기(GN.wav)
   - 생성기: 드럼(GN.drumBar)·베이스(GN.bassBar)·반주(GN.compBar)·선율(GN.melody, GN.motif)
   - BGM 엔진: 장르 레시피(GN.GENRES) → 밴드(GN.band) → 실시간 재생(GN.live)·내보내기(GN.exportBand)
   - 분석: 피치 클래스 엔트로피·음계 일치도·반복률·자기유사 행렬, n-그램 언어 모델(GN.ngram), 가장 긴 베낀 구간
   - 위젯: 피아노 롤(GN.roll), 확률 막대·히트맵 그리기, 트랙 믹서(GN.mixerUI), 시드 상자(GN.seedUI), 장르 칩, WAV 버튼
   이 파일은 common.js 다음에 defer 없이 로드한다.
   ========================================================================== */
(function () {
  "use strict";
  const GN = (window.GN = {});
  const $ = (sel) => (typeof sel === "string" ? document.querySelector(sel) : sel);
  const fnv = (v) => (typeof v === "function" ? v() : v);
  const clamp = MB.clamp, mod = MB.mod;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  GN.esc = esc;

  /* ==================================================================== 1. 우연 */
  /** 문자열 → 32비트 정수(FNV-1a). "비 오는 날" 같은 낱말도 시드가 된다 */
  GN.hash = function (s) {
    let h = 2166136261 >>> 0; s = String(s);
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h >>> 0;
  };
  const mix32 = (x) => { x = (x + 0x9e3779b9) >>> 0; x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0; x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0; return (x ^ (x >>> 16)) >>> 0; };
  /**
   * 시드 난수(mulberry32). 같은 시드는 언제 어디서나 같은 수열을 낸다.
   *   const r = GN.rng(42); r() → [0,1) · r.int(1,6) · r.pick(arr) · r.chance(p) · r.gauss(0,1) · r.weighted([w…]) → 번호
   *   r.fork("bass:12") → 이름마다 독립인 새 난수. 마디·트랙마다 갈라 쓰면 한 파트를 바꿔도 다른 파트가 그대로다.
   */
  GN.rng = function (seed = 1) {
    const s0 = typeof seed === "number" && isFinite(seed) ? Math.floor(seed) >>> 0 : GN.hash(seed);
    let a = mix32(s0);
    const r = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    r.seed = s0;
    r.range = (lo, hi) => lo + (hi - lo) * r();
    r.int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
    r.pick = (arr) => arr[Math.floor(r() * arr.length)];
    r.chance = (p) => r() < p;
    r.gauss = (mu = 0, sd = 1) => { let u = 0; while (u === 0) u = r(); return mu + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); };
    r.weighted = (w) => GN.sample(w, r);
    r.shuffle = (arr) => { const o = arr.slice(); for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const x = o[i]; o[i] = o[j]; o[j] = x; } return o; };
    r.fork = (label) => GN.rng(GN.hash(s0 + ":" + label));
    return r;
  };
  /** 0–99999 사이의 새 시드 */
  GN.newSeed = () => Math.floor(Math.random() * 100000);

  /** 가중치 → 합이 1인 확률(음수는 0) */
  GN.normalize = function (w) {
    let s = 0; for (const x of w) s += Math.max(0, x || 0);
    return s > 0 ? w.map((x) => Math.max(0, x || 0) / s) : w.map(() => 1 / (w.length || 1));
  };
  /** 가중치에서 번호 하나 뽑기 */
  GN.sample = function (w, r = Math.random) {
    let s = 0; for (const x of w) s += Math.max(0, x || 0);
    if (!(s > 0)) return Math.floor(r() * w.length);
    let u = r() * s;
    for (let i = 0; i < w.length; i++) { u -= Math.max(0, w[i] || 0); if (u < 0) return i; }
    return w.length - 1;
  };
  /**
   * 온도: p_i^(1/T)를 다시 정규화. T→0이면 가장 큰 것만(결정적), T=1이면 그대로, T→∞이면 균등에 가까워진다.
   * 로그 공간에서 계산해 아주 작은 T에서도 넘치거나 0이 되지 않는다.
   */
  GN.temper = function (p, T = 1) {
    const lg = p.map((x) => (x > 0 ? Math.log(x) : -Infinity));
    let mx = -Infinity; for (const l of lg) if (l > mx) mx = l;
    if (!isFinite(mx)) return p.map(() => 1 / (p.length || 1));
    if (T <= 0.01) return GN.normalize(lg.map((l) => (l >= mx - 1e-12 ? 1 : 0)));
    return GN.normalize(lg.map((l) => (isFinite(l) ? Math.exp((l - mx) / T) : 0)));
  };
  /** 로짓 → 소프트맥스 확률(온도 T) */
  GN.softmax = function (z, T = 1) {
    let mx = -Infinity; for (const v of z) if (v > mx) mx = v;
    return GN.normalize(z.map((v) => Math.exp((v - mx) / Math.max(1e-6, T))));
  };
  /** 확률이 큰 k개만 남기기 */
  GN.topK = function (p, k) {
    if (!k || k >= p.length) return p.slice();
    const idx = p.map((_, i) => i).sort((a, b) => p[b] - p[a]).slice(0, k), keep = new Set(idx);
    return GN.normalize(p.map((x, i) => (keep.has(i) ? x : 0)));
  };
  /** 누적 확률이 P에 이를 때까지의 후보만 남기기(뉴클리어스 샘플링) */
  GN.topP = function (p, P) {
    if (!P || P >= 1) return p.slice();
    const idx = p.map((_, i) => i).sort((a, b) => p[b] - p[a]), keep = new Set();
    let acc = 0;
    for (const i of idx) { keep.add(i); acc += p[i]; if (acc >= P - 1e-12) break; }
    return GN.normalize(p.map((x, i) => (keep.has(i) ? x : 0)));
  };
  /** 온도 → top-k → top-p 순서로 다듬는다 */
  GN.shape = (p, o = {}) => GN.topP(GN.topK(GN.temper(GN.normalize(p), o.T != null ? o.T : 1), o.k || 0), o.p != null ? o.p : 1);
  /** 엔트로피(비트) H = −Σ p log₂ p */
  GN.entropy = (p) => { let h = 0; for (const x of p) if (x > 0) h -= x * Math.log2(x); return h; };
  /** 놀람(비트) = −log₂ p */
  GN.surprise = (p) => (p > 0 ? -Math.log2(p) : Infinity);
  /** 1/f(분홍) 잡음: 행 k를 2^k 걸음마다 새로 뽑아 더한다(보스–매카트니). → n개 값, 대략 −1…1 */
  GN.pink = function (r, n, rows = 6) {
    const v = [...Array(rows)].map(() => r() * 2 - 1), out = [];
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < rows; k++) if (i % (1 << k) === 0) v[k] = r() * 2 - 1;
      let s = 0; for (const x of v) s += x; out.push(s / rows);
    }
    return out;
  };
  /** 정수 랜덤 워크. {step:최대 한 걸음, lo, hi(벽에서 튕김), start} */
  GN.walk = function (r, n, o = {}) {
    const st = o.step || 1, lo = o.lo != null ? o.lo : -Infinity, hi = o.hi != null ? o.hi : Infinity;
    let x = o.start || 0; const out = [];
    for (let i = 0; i < n; i++) {
      out.push(x);
      let d = r.int(-st, st); if (o.noZero && d === 0) d = r.chance(0.5) ? 1 : -1;
      x += d; if (x > hi) x = 2 * hi - x; if (x < lo) x = 2 * lo - x; x = clamp(x, lo, hi);
    }
    return out;
  };

  /* ==================================================================== 2. 조·선법·화음 */
  GN.MODES = {
    major:      { name: "장조", en: "Major", steps: [0, 2, 4, 5, 7, 9, 11] },
    minor:      { name: "단조", en: "Minor", steps: [0, 2, 3, 5, 7, 8, 10] },
    dorian:     { name: "도리안", en: "Dorian", steps: [0, 2, 3, 5, 7, 9, 10] },
    mixolydian: { name: "믹솔리디안", en: "Mixolydian", steps: [0, 2, 4, 5, 7, 9, 10] },
    lydian:     { name: "리디안", en: "Lydian", steps: [0, 2, 4, 6, 7, 9, 11] },
    phrygian:   { name: "프리지안", en: "Phrygian", steps: [0, 1, 3, 5, 7, 8, 10] },
    harmonicMinor: { name: "화성단음계", en: "Harmonic minor", steps: [0, 2, 3, 5, 7, 8, 11] },
    majorPent:  { name: "장조 5음", en: "Major pentatonic", steps: [0, 2, 4, 7, 9] },
    minorPent:  { name: "단조 5음", en: "Minor pentatonic", steps: [0, 3, 5, 7, 10] },
    blues:      { name: "블루스", en: "Blues", steps: [0, 3, 5, 6, 7, 10] },
    chromatic:  { name: "반음계", en: "Chromatic", steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
  };
  const MINORISH = new Set(["minor", "dorian", "phrygian", "harmonicMinor", "minorPent", "blues"]);
  /** 장조 기준 음계 도수별 무게(크럼핸슬–케슬러 장조 프로필을 7음에 맞춘 근사): 으뜸음 > 딸림음 > 가온음 > … */
  GN.TONAL = { major: [6.35, 3.48, 4.38, 4.09, 5.19, 3.66, 2.88], minor: [6.33, 3.52, 5.38, 3.53, 4.75, 3.98, 3.34] };
  /** 크럼핸슬–케슬러 프로필(12 피치 클래스, 으뜸음 기준) */
  GN.KK = {
    major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
    minor: [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
  };
  /**
   * 조(으뜸음 피치 클래스 + 선법).
   *   const K = GN.key(9, "minor")  → K.name "A 단조" · K.deg(0) → 69(A4) · K.deg(-1) → G4 · K.has(m) · K.snap(m) · K.step(m, ±n)
   *   K.index(m) → 연속 도수(으뜸음 A4 = 0, 한 옥타브 = steps.length) · K.fromIndex(i) → MIDI · K.pcs(피치 클래스 배열)
   */
  GN.key = function (root = 0, mode = "major") {
    const M = GN.MODES[mode] || GN.MODES.major, steps = M.steps, n = steps.length;
    const rt = mod(Math.round(root), 12), minorish = MINORISH.has(mode);
    const flat = MB.prefersFlats(rt, minorish);
    const tonic = (oct = 4) => 12 * (oct + 1) + rt;
    const K = {
      root: rt, mode, steps, n, minorish, flat, modeName: M.name,
      name: MB.pcName(rt, flat) + " " + M.name,
      pcs: steps.map((s) => mod(rt + s, 12)),
      tonic,
      deg: (d, oct = 4) => MB.scaleNote(tonic(oct), steps, d),
      has: (m) => steps.includes(mod(Math.round(m) - rt, 12)),
      degOf: (m) => steps.indexOf(mod(Math.round(m) - rt, 12)),
      /** 가장 가까운 음계음(dir −1 아래, +1 위, 0 가까운 쪽·같으면 아래) */
      snap(m, dir = 0) {
        m = Math.round(m);
        if (K.has(m)) return m;
        for (let k = 1; k < 12; k++) {
          if (dir >= 0 && K.has(m + k) && (dir > 0 || !K.has(m - k))) return m + k;
          if (dir <= 0 && K.has(m - k)) return m - k;
        }
        return m;
      },
      index(m) { const s = K.snap(m), rel = s - tonic(4), o = Math.floor(rel / 12); return o * n + steps.indexOf(mod(rel, 12)); },
      fromIndex: (i) => MB.scaleNote(tonic(4), steps, Math.round(i)),
      step(m, k) { return K.fromIndex(K.index(m) + k); },
    };
    return K;
  };
  /** 조 이름 목록(셀렉트용) */
  GN.keyOptions = (sel = 0, flatFor) => [...Array(12)].map((_, pc) => `<option value="${pc}"${pc === sel ? " selected" : ""}>${MB.pcName(pc, flatFor != null ? flatFor : [1, 3, 6, 8, 10].includes(pc))}</option>`).join("");

  const RN = ["I", "II", "III", "IV", "V", "VI", "VII"];
  const FUNCS = ["T", "S", "T", "S", "D", "T", "D"];
  /** 접미사 → MB.CHORDS 키. 대문자(장)·소문자(단) 로마 숫자에 따라 다르게 읽는다 */
  function qualityOf(suffix, upper) {
    const s = suffix.replace("°", "o").replace("ø", "h").replace("Δ", "maj").replace("M7", "maj7").replace("♭", "b").replace("♯", "#");
    if (s.startsWith("o7")) return "dim7";
    if (s.startsWith("h7") || s.startsWith("m7b5")) return "hdim7";
    if (s.startsWith("o") || s === "dim") return "dim";
    if (s.startsWith("+7")) return "aug7";
    if (s.startsWith("+") || s === "aug") return "aug";
    const map = {
      "": upper ? "maj" : "min", "m": "min", "7": upper ? "dom7" : "min7", "m7": "min7", "maj7": upper ? "maj7" : "mMaj7",
      "9": upper ? "dom9" : "min9", "m9": "min9", "maj9": "maj9", "add9": "add9", "6": upper ? "maj6" : "min6", "m6": "min6",
      "sus": "sus4", "sus4": "sus4", "sus2": "sus2", "7sus4": "sus47", "11": upper ? "dom11" : "min11", "m11": "min11", "13": "dom13", "5": "pow",
      "maj7#11": "maj7s11", "7b9": "dom7b9", "7#9": "dom7s9", "dim7": "dim7",
    };
    return map[s] || (upper ? "maj" : "min");
  }
  function chordObj(root, q, o = {}) {
    const C = MB.CHORDS[q] || MB.CHORDS.maj;
    const bass = o.bass != null ? mod(o.bass, 12) : root;
    return {
      root, q, iv: C.iv.slice(), pcs: C.iv.map((i) => mod(root + i, 12)), bass,
      name: MB.chordSymbol(root, q, !!o.flat, bass !== root ? bass : null),
      roman: o.roman || null, fn: o.fn || "X", degree: o.degree != null ? o.degree : null,
      third: C.iv.includes(3) ? 3 : C.iv.includes(4) ? 4 : null,
      fifth: C.iv.includes(7) ? 7 : C.iv.includes(6) ? 6 : C.iv.includes(8) ? 8 : null,
      seventh: C.iv.find((x) => x === 10 || x === 11 || (q === "dim7" && x === 9)) || null,
    };
  }
  /**
   * 로마 숫자 → 화음. 조의 선법 음계 위에서 도수를 읽는다(단조에서 VI = ♭6 위의 장3화음).
   *   GN.roman("vi7", GN.key(0)) → {name:"Am7", root:9, q:"min7", pcs, fn:"T", degree:5}
   *   대문자 = 장, 소문자 = 단, °/ø/+ = 감/반감/증, 접미사 7 maj7 9 add9 6 sus4 sus2 11 13, 앞의 b·#은 변화, "/5"는 전위 베이스(도수)
   */
  GN.roman = function (sym, key) {
    const K = key || GN.key(0, "major");
    const m = /^([b#♭♯]*)(VII|VI|IV|V|III|II|I|vii|vi|iv|v|iii|ii|i)(.*)$/.exec(String(sym).trim());
    if (!m) return null;
    const acc = [...m[1]].reduce((a, c) => a + (c === "b" || c === "♭" ? -1 : 1), 0);
    const up = m[2] === m[2].toUpperCase(), deg = RN.indexOf(m[2].toUpperCase());
    let rest = m[3], bass = null;
    const sl = rest.indexOf("/");
    const steps7 = K.n === 7 ? K.steps : GN.MODES[K.minorish ? "minor" : "major"].steps;
    const root = mod(K.root + steps7[deg] + acc, 12);
    if (sl >= 0) { const b = parseInt(rest.slice(sl + 1), 10); rest = rest.slice(0, sl); if (b) { const q0 = MB.CHORDS[qualityOf(rest, up)]; const pick = { 3: 1, 5: 2, 7: 3 }[b]; if (q0 && pick != null && q0.iv[pick] != null) bass = root + q0.iv[pick]; } }
    return chordObj(root, qualityOf(rest, up), { roman: sym, fn: acc ? "X" : FUNCS[deg], degree: deg, flat: K.flat || acc < 0, bass });
  };
  /** 코드 이름 → 화음. GN.chord("Am7") · "F#m7b5" · "Bbmaj7" · "G/B" */
  GN.chord = function (sym) {
    const m = /^([A-G])([#♯b♭]?)(.*)$/.exec(String(sym).trim());
    if (!m) return null;
    let rest = m[3], bass = null;
    const sl = rest.indexOf("/");
    if (sl >= 0) { const b = MB.parseNote(rest.slice(sl + 1) + "4"); if (!isNaN(b)) bass = b; rest = rest.slice(0, sl); }
    const root = mod(MB.parseNote(m[1] + m[2] + "4"), 12);
    let q;
    if (/^(m7b5|m7♭5|ø)/.test(rest)) q = "hdim7";
    else if (/^(dim7|°7|o7)/.test(rest)) q = "dim7";
    else if (/^(dim|°|o)/.test(rest)) q = "dim";
    else if (/^(aug|\+)/.test(rest)) q = "aug";
    else { const minor = /^m(?!aj)/.test(rest); q = qualityOf(minor ? rest.slice(1) : rest, !minor); if (minor && q === "maj") q = "min"; if (minor && q === "dom7") q = "min7"; if (minor && q === "dom9") q = "min9"; if (minor && q === "maj6") q = "min6"; if (minor && q === "dom11") q = "min11"; }
    return chordObj(root, q, { flat: /b|♭/.test(m[2]), bass });
  };
  /** 화음 문자열(로마 숫자 또는 코드 이름)을 조 안에서 읽는다 */
  GN.parseChord = (sym, key) => (/^[b#♭♯]*(VII|VI|IV|V|III|II|I|vii|vi|iv|v|iii|ii|i)/.test(sym) ? GN.roman(sym, key) : GN.chord(sym));
  /** 화음 기능 색 이름(T 으뜸·S 버금딸림·D 딸림·X 차용) */
  GN.FUNC_NAMES = { T: "으뜸(T)", S: "버금딸림(S)", D: "딸림(D)", X: "차용·변화" };

  /**
   * 보이싱: 화음을 실제 음 높이로 펼친다.
   *   GN.voice(chord, {range:[lo,hi], style, prev})
   *   style: "close"(밀집) "open"(드롭2) "spread"(근음–5도–10도처럼 넓게) "shell"(근음·3음·7음) "triad"(3화음만)
   *   prev(이전 보이싱)를 주면 모든 전위 가운데 가장 적게 움직이는 배치를 고른다(음 개수가 달라도 된다).
   */
  GN.voice = function (ch, o = {}) {
    const lo = (o.range && o.range[0]) || 55, hi = (o.range && o.range[1]) || 76, style = o.style || "close";
    let pcs = ch.pcs.slice();
    if (style === "triad") pcs = [ch.root, ch.third != null ? mod(ch.root + ch.third, 12) : null, ch.fifth != null ? mod(ch.root + ch.fifth, 12) : null].filter((x) => x != null);
    if (style === "shell") { const t = ch.third != null ? mod(ch.root + ch.third, 12) : mod(ch.root + 7, 12), s = ch.seventh != null ? mod(ch.root + ch.seventh, 12) : ch.fifth != null ? mod(ch.root + ch.fifth, 12) : ch.root; pcs = [ch.root, t, s]; }
    if (pcs.length > 5) pcs = pcs.filter((p) => p !== mod(ch.root + 7, 12)).slice(0, 5); // 11·13화음은 5도를 빼고 다섯 음까지
    if (style === "spread") {
      let b = lo; while (mod(b, 12) !== ch.bass) b--;
      if (lo - b > 5) b += 12;
      const out = [b];
      [ch.fifth, ch.third != null ? ch.third + 12 : null, ch.seventh != null ? ch.seventh + 12 : null, ch.iv.includes(14) ? 26 : null]
        .filter((x) => x != null).forEach((iv) => out.push(b + iv));
      return out.filter((x) => x <= hi + 12);
    }
    // 밀집 배치의 모든 전위 × 옥타브 후보 중에서 고른다: 이전 보이싱이 있으면 가장 적게 움직이는 것, 없으면 음역 가운데에 가까운 것
    const n = pcs.length, cands = [];
    for (let inv = 0; inv < n; inv++) {
      for (let base = lo - 2; base <= lo + 11; base++) {
        if (mod(base, 12) !== pcs[inv]) continue;
        const st = [base];
        for (let i = 1; i < n; i++) { let x = st[i - 1] + 1; while (mod(x, 12) !== pcs[(inv + i) % n]) x++; st.push(x); }
        if (st[n - 1] > hi + 2) continue;
        cands.push(st);
      }
    }
    if (!cands.length) { let b = lo; while (mod(b, 12) !== pcs[0]) b++; const st = [b]; for (let i = 1; i < n; i++) { let x = st[i - 1] + 1; while (mod(x, 12) !== pcs[i]) x++; st.push(x); } cands.push(st); }
    // 드롭2: 위에서 둘째 음을 한 옥타브 내린다. 이전 보이싱이 있으면 내린 모양끼리 움직인 거리를 비교해야 하므로 고르기 전에 내린다
    const drop = (c) => { const d = c.slice(); d[d.length - 2] -= 12; return d.sort((a, b) => a - b); };
    const dropFirst = style === "open" && n >= 4 && o.prev && o.prev.length;
    if (dropFirst) cands.forEach((c, i) => { cands[i] = drop(c); });
    const near = (a, B) => a.reduce((s, x) => s + Math.min(...B.map((y) => Math.abs(x - y))), 0);
    const mid = (lo + hi) / 2, cen = (a) => a.reduce((s, x) => s + x, 0) / a.length;
    // 낮은 음역(C4 아래)의 반음 겹침은 탁하게 들리므로 벌점
    const mud = (c) => { let x = 0; for (let i = 1; i < c.length; i++) if (c[i] - c[i - 1] <= 1 && c[i - 1] < 60) x += 2.5; return x; };
    const cost = (c) => (o.prev && o.prev.length ? near(c, o.prev) + near(o.prev, c) + 0.3 * Math.abs(cen(c) - cen(o.prev)) : Math.abs(cen(c) - mid)) + (mod(c[0], 12) === ch.root ? -0.4 : 0) + mud(c);
    let best = cands[0], bc = Infinity;
    cands.forEach((c) => { const v = cost(c); if (v < bc) { bc = v; best = c; } });
    return style === "open" && n >= 4 && !dropFirst ? drop(best) : best.slice();
  };

  /* -------------------------------------------------------------- progressions */
  /** BGM에 자주 쓰는 루프 진행. mode는 진행을 읽을 선법(장조 진행을 단조 조에서 쓰지 않는다) */
  GN.PROGS = {
    pop:        { name: "팝 4코드", mode: "major", seq: ["I", "V", "vi", "IV"], mood: "밝고 대중적" },
    sensitive:  { name: "감성 진행", mode: "major", seq: ["vi", "IV", "I", "V"], mood: "아련함" },
    fifties:    { name: "50년대 진행", mode: "major", seq: ["I", "vi", "IV", "V"], mood: "복고·포근함" },
    canon:      { name: "캐논 진행", mode: "major", seq: ["I", "V", "vi", "iii", "IV", "I", "IV", "V"], mood: "따뜻함" },
    royal:      { name: "로열 로드", mode: "major", seq: ["IVmaj7", "V7", "iii7", "vi7"], mood: "애틋함" },
    lofi:       { name: "로파이 원", mode: "major", seq: ["Imaj7", "vi7", "ii7", "V7"], mood: "느긋함" },
    lofi2:      { name: "로파이 투", mode: "major", seq: ["IVmaj7", "iii7", "ii7", "Imaj7"], mood: "몽롱함" },
    jazzy:      { name: "투–파이브–원", mode: "major", seq: ["ii9", "V9", "Imaj9", "vi9"], mood: "재즈 카페" },
    float:      { name: "떠다니는 두 화음", mode: "major", seq: ["Imaj7", "IVmaj7"], mood: "평온" },
    lydian:     { name: "리디안 두 화음", mode: "lydian", seq: ["Imaj7", "II"], mood: "몽환" },
    chip:       { name: "모험의 진행", mode: "major", seq: ["I", "IV", "V", "I"], mood: "씩씩함" },
    epic:       { name: "에픽 단조", mode: "minor", seq: ["i", "VI", "III", "VII"], mood: "웅장·향수" },
    sad:        { name: "쓸쓸한 단조", mode: "minor", seq: ["i", "iv", "VII", "III"], mood: "쓸쓸함" },
    andalusian: { name: "안달루시아 종지", mode: "minor", seq: ["i", "VII", "VI", "V"], mood: "극적" },
    nightdrive: { name: "밤 드라이브", mode: "minor", seq: ["i", "VI", "iv", "v"], mood: "어둡고 매끈함" },
    house:      { name: "딥 하우스", mode: "minor", seq: ["i9", "VImaj7", "iv9", "v7"], mood: "도시의 밤" },
    dorianVamp: { name: "도리안 뱀프", mode: "dorian", seq: ["i7", "IV7"], mood: "그루비" },
    blues:      { name: "12마디 블루스", mode: "mixolydian", seq: ["I7", "IV7", "I7", "I7", "IV7", "IV7", "I7", "I7", "V7", "IV7", "I7", "V7"], mood: "블루스" },
  };
  /** 진행을 조 위의 화음 배열로 */
  GN.progChords = (prog, key) => (Array.isArray(prog) ? prog : (GN.PROGS[prog] || GN.PROGS.pop).seq).map((s) => GN.parseChord(s, key));

  /**
   * 기능 화성 그래프: 지금 화음 → 다음 화음 확률(대중음악·고전 화성의 경향을 단순화한 이 책의 근사값).
   * 으뜸(T)은 어디로든, 버금딸림(S)은 딸림(D)으로, 딸림은 으뜸으로 가려는 힘이 크다.
   */
  GN.GRAPHS = {
    major: {
      I:    { IV: 0.24, V: 0.2, vi: 0.24, ii: 0.14, iii: 0.08, I: 0.1 },
      ii:   { V: 0.62, IV: 0.08, "vii°": 0.1, vi: 0.1, ii: 0.1 },
      iii:  { vi: 0.48, IV: 0.32, ii: 0.12, iii: 0.08 },
      IV:   { V: 0.36, I: 0.24, ii: 0.16, vi: 0.08, iii: 0.06, IV: 0.1 },
      V:    { I: 0.62, vi: 0.2, IV: 0.1, V: 0.08 },
      vi:   { IV: 0.32, ii: 0.3, V: 0.14, iii: 0.08, I: 0.08, vi: 0.08 },
      "vii°": { I: 0.8, vi: 0.12, iii: 0.08 },
    },
    minor: {
      i:    { iv: 0.24, VI: 0.24, VII: 0.16, v: 0.08, III: 0.12, "ii°": 0.06, i: 0.1 },
      "ii°": { V: 0.6, v: 0.2, VII: 0.2 },
      III:  { VI: 0.36, iv: 0.3, VII: 0.24, III: 0.1 },
      iv:   { V: 0.3, i: 0.2, VII: 0.2, v: 0.12, "ii°": 0.08, iv: 0.1 },
      v:    { i: 0.4, VI: 0.3, iv: 0.2, v: 0.1 },
      V:    { i: 0.7, VI: 0.24, V: 0.06 },
      VI:   { VII: 0.3, iv: 0.24, III: 0.16, "ii°": 0.1, i: 0.12, V: 0.08 },
      VII:  { III: 0.36, i: 0.3, VI: 0.2, VII: 0.14 },
    },
  };
  /**
   * 끝을 정한 마르코프 진행: P(x₁…xₙ | x₁ = start, xₙ = end)를 정확히 뽑는다.
   * 뒤에서부터 β_k(s) = P(끝에 도달 | x_k = s)를 계산하고(역방향 메시지), 앞에서부터 P(s'|s)·β_{k+1}(s')로 뽑는다.
   *   GN.progression({graph:"major", bars:8, start:"I", end:"I", penult:["V","IV"], r, T, noRepeat})
   *   → {seq:[로마 숫자…], beta:[{상태: 값}…], ok}
   */
  GN.progression = function (o = {}) {
    const G = typeof o.graph === "string" ? GN.GRAPHS[o.graph] : o.graph || GN.GRAPHS.major;
    const S = Object.keys(G), n = Math.max(2, o.bars || 8), r = o.r || GN.rng(1), T = o.T != null ? o.T : 1;
    const P = (a, b) => { let p = (G[a] && G[a][b]) || 0; if (o.noRepeat && a === b) p = 0; return p; };
    const endSet = o.end ? [].concat(o.end) : null, pen = o.penult ? [].concat(o.penult) : null;
    // beta[k][s]: k번째(0부터) 화음이 s일 때 나머지 조건을 만족할 확률
    const beta = [...Array(n)].map(() => ({}));
    S.forEach((s) => { beta[n - 1][s] = !endSet || endSet.includes(s) ? 1 : 0; });
    for (let k = n - 2; k >= 0; k--) {
      S.forEach((s) => {
        let v = 0;
        if (k === n - 2 && pen && !pen.includes(s)) { beta[k][s] = 0; return; }
        S.forEach((t) => { v += P(s, t) * beta[k + 1][t]; });
        beta[k][s] = v;
      });
    }
    const seq = [];
    let cur = o.start || S[0];
    if (!beta[0][cur]) { const alt = S.filter((s) => beta[0][s] > 0); if (!alt.length) return { seq: [], beta, ok: false }; cur = o.start && alt.includes(o.start) ? o.start : alt[0]; }
    seq.push(cur);
    for (let k = 1; k < n; k++) {
      const w = S.map((t) => P(cur, t) * beta[k][t]);
      if (w.every((x) => x <= 0)) return { seq, beta, ok: false };
      cur = S[GN.sample(GN.temper(GN.normalize(w), T), r)];
      seq.push(cur);
    }
    return { seq, beta, ok: true };
  };

  /* ==================================================================== 3. 표기와 선율 모음 */
  GN.VEL = { pp: 0.3, p: 0.42, mp: 0.55, mf: 0.68, f: 0.82, ff: 0.95 };
  /**
   * 짧은 악보 → 음표 [{t, d, m, vel}] (박 단위).
   *   GN.parse("C4:1 D4:.5 E4 r:.5 [C4 E4 G4]:2 | mf G4:1")
   *   길이를 생략하면 앞 음의 길이. r = 쉼표, [ ] = 화음, | = 마디줄(무시), pp…ff = 셈여림
   */
  GN.parse = function (src, o = {}) {
    const out = []; let t = o.t || 0, d = 1, vel = o.vel != null ? o.vel : GN.VEL.mf;
    const toks = String(src).replace(/\[/g, " [ ").replace(/\]/g, " ] ").split(/\s+/).filter(Boolean);
    const noteOf = (s) => MB.parseNote(s.replace("♯", "#").replace("♭", "b"));
    for (let i = 0; i < toks.length; i++) {
      const tk = toks[i];
      if (tk === "|") continue;
      if (GN.VEL[tk] != null) { vel = GN.VEL[tk]; continue; }
      if (tk === "[") {
        const ms = []; i++;
        while (i < toks.length && toks[i] !== "]") { ms.push(noteOf(toks[i])); i++; }
        const after = toks[i + 1] && toks[i + 1][0] === ":" ? toks[++i] : "";
        if (after.length > 1) d = parseFloat(after.slice(1));
        ms.forEach((m) => { if (!isNaN(m)) out.push({ t, d, m, vel }); });
        t += d; continue;
      }
      const [nm, len] = tk.split(":");
      if (len) d = parseFloat(len);
      if (nm === "r") { t += d; continue; }
      const m = noteOf(nm);
      if (isNaN(m)) continue;
      out.push({ t, d, m, vel });
      t += d;
    }
    out.beats = t; // 끝의 쉼표까지 센 전체 길이
    return out;
  };
  /** 음표 배열의 길이(박) */
  GN.length = (notes) => notes.reduce((mx, n) => Math.max(mx, n.t + n.d), 0);
  GN.shift = (notes, semis) => notes.map((n) => Object.assign({}, n, { m: n.m + semis }));
  GN.offset = (notes, beats) => notes.map((n) => Object.assign({}, n, { t: n.t + beats }));
  /** 음표를 마디별로 나누기 → [[…], […]] (각 마디 안의 t는 마디 시작 기준) */
  GN.splitBars = function (notes, bpb = 4, bars) {
    const B = bars || Math.ceil(GN.length(notes) / bpb - 1e-9);
    const out = [...Array(Math.max(1, B))].map(() => []);
    notes.forEach((n) => { const b = Math.floor(n.t / bpb + 1e-9); if (out[b]) out[b].push(Object.assign({}, n, { t: n.t - b * bpb })); });
    return out;
  };

  /**
   * 학습·비교용 선율 모음. 모두 공유 저작물(전래 동요·민요, 작곡가 사후 70년이 지난 곡)이거나 이 책을 위해 새로 지은 곡이다.
   * root·mode는 조, meter는 마디당 박 수(6/8은 점4분음표 둘 = 3박으로 적는다).
   */
  const TUNE = (id, title, by, root, mode, meter, bpm, src, own) => ({ id, title, by, root, mode, meter, bpm, src, own: !!own });
  GN.CORPUS_SRC = [
    TUNE("twinkle", "반짝반짝 작은 별", "프랑스 민요", 0, "major", 4, 100, "C4:1 C4 G4 G4 | A4 A4 G4:2 | F4:1 F4 E4 E4 | D4 D4 C4:2 | G4:1 G4 F4 F4 | E4 E4 D4:2 | G4:1 G4 F4 F4 | E4 E4 D4:2 | C4:1 C4 G4 G4 | A4 A4 G4:2 | F4:1 F4 E4 E4 | D4 D4 C4:2"),
    TUNE("ode", "환희의 송가", "베토벤(1824)", 0, "major", 4, 108, "E4:1 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | E4:1.5 D4:.5 D4:2 | E4:1 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | D4:1.5 C4:.5 C4:2 | D4:1 D4 E4 C4 | D4 E4:.5 F4 E4:1 C4 | D4 E4:.5 F4 E4:1 D4 | C4 D4 G3:2 | E4:1 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | D4:1.5 C4:.5 C4:2"),
    TUNE("frere", "프레르 자크", "프랑스 민요", 0, "major", 4, 104, "C4:1 D4 E4 C4 | C4 D4 E4 C4 | E4 F4 G4:2 | E4:1 F4 G4:2 | G4:.5 A4 G4 F4 E4:1 C4 | G4:.5 A4 G4 F4 E4:1 C4 | C4 G3 C4:2 | C4:1 G3 C4:2"),
    TUNE("mary", "메리의 어린 양", "미국 동요(1830)", 0, "major", 4, 112, "E4:1 D4 C4 D4 | E4 E4 E4:2 | D4:1 D4 D4:2 | E4:1 G4 G4:2 | E4:1 D4 C4 D4 | E4 E4 E4 E4 | D4 D4 E4 D4 | C4:4"),
    TUNE("london", "런던 다리", "영국 동요", 0, "major", 4, 112, "G4:1.5 A4:.5 G4:1 F4 | E4 F4 G4:2 | D4:1 E4 F4:2 | E4:1 F4 G4:2 | G4:1.5 A4:.5 G4:1 F4 | E4 F4 G4:2 | D4:2 G4:2 | E4:1 C4:3"),
    TUNE("row", "노를 저어라", "영국 동요", 0, "major", 3, 96, "C4:1.5 C4:1.5 | C4:1 D4:.5 E4:1.5 | E4:1 D4:.5 E4:1 F4:.5 | G4:3 | C5:.5 C5 C5 G4 G4 G4 | E4 E4 E4 C4 C4 C4 | G4:1 F4:.5 E4:1 D4:.5 | C4:3"),
    TUNE("jingle", "징글벨(후렴)", "피어폰트(1857)", 0, "major", 4, 120, "E4:1 E4 E4:2 | E4:1 E4 E4:2 | E4:1 G4 C4:1.5 D4:.5 | E4:4 | F4:1 F4 F4:1.5 F4:.5 | F4:1 E4 E4 E4:.5 E4:.5 | E4:1 D4 D4 E4 | D4:2 G4:2 | E4:1 E4 E4:2 | E4:1 E4 E4:2 | E4:1 G4 C4:1.5 D4:.5 | E4:4 | F4:1 F4 F4:1.5 F4:.5 | F4:1 E4 E4 E4:.5 E4:.5 | G4:1 G4 F4 D4 | C4:4"),
    TUNE("yankee", "양키 두들", "미국 전래", 0, "major", 4, 120, "C4:1 C4 D4 E4 | C4 E4 D4 G3 | C4 C4 D4 E4 | C4:2 B3:2 | C4:1 C4 D4 E4 | F4 E4 D4 C4 | B3 G3 A3 B3 | C4:2 C4:2"),
    TUNE("hotcross", "핫 크로스 번", "영국 전래", 0, "major", 4, 100, "E4:1 D4 C4:2 | E4:1 D4 C4:2 | C4:.5 C4 C4 C4 D4 D4 D4 D4 | E4:1 D4 C4:2"),
    TUNE("macdonald", "맥도널드 할아버지", "미국 전래", 7, "major", 4, 120, "G4:1 G4 G4 D4 | E4 E4 D4:2 | B4:1 B4 A4 A4 | G4:3 D4:1 | G4:1 G4 G4 D4 | E4 E4 D4:2 | B4:1 B4 A4 A4 | G4:4"),
    TUNE("minuet", "미뉴에트 G장조", "페츠홀트(1725년경)", 7, "major", 3, 120, "D5:1 G4:.5 A4 B4 C5 | D5:1 G4 G4 | E5:1 C5:.5 D5 E5 F#5 | G5:1 G4 G4 | C5:1 D5:.5 C5 B4 A4 | B4:1 C5:.5 B4 A4 G4 | F#4:1 G4:.5 A4 B4 G4 | A4:3 | D5:1 G4:.5 A4 B4 C5 | D5:1 G4 G4 | E5:1 C5:.5 D5 E5 F#5 | G5:1 G4 G4 | C5:1 D5:.5 C5 B4 A4 | B4:1 C5:.5 B4 A4 G4 | A4:1 B4:.5 A4 G4 F#4 | G4:3"),
    TUNE("morning", "아침 산책", "이 책", 0, "major", 4, 92, "E4:.5 G4 C5:1 B4:.5 A4 G4:1 | A4:.5 G4 E4:1 D4:2 | E4:.5 G4 C5:1 D5:.5 E5 D5:1 | C5:3 r:1 | A4:.5 C5 F5:1 E5:.5 D5 C5:1 | B4:.5 C5 D5:1 G4:2 | E4:.5 G4 C5:1 B4:.5 G4 A4 B4 | C5:4", true),
    TUNE("rainy", "비 오는 오후", "이 책", 9, "minor", 4, 80, "A4:1 C5:.5 B4 A4:1 E4 | F4:1.5 E4:.5 D4:2 | E4:1 G4:.5 F4 E4:1 C4 | D4:3 r:1 | A4:1 C5:.5 D5 E5:1 D5:.5 C5 | B4:1.5 G4:.5 E4:2 | F4:1 A4:.5 G4 F4:1 E4:.5 D4 | E4:2 A3:2", true),
    TUNE("quest", "8비트 모험", "이 책", 0, "major", 4, 140, "C5:.5 C5 G4 C5 E5:1 D5:.5 C5 | D5:.5 D5 A4 D5 F5:1 E5:.5 D5 | E5:.5 G5 E5 C5 D5 E5 F5 D5 | C5:1 G4:1 C5:2 | A4:.5 C5 F5 A5 G5:1 F5:.5 E5 | D5:.5 F5 B5 D6 C6:1 B5:.5 A5 | G5:.5 E5 C5 E5 D5 B4 G4 B4 | C5:2 r:2", true),
    TUNE("night", "밤의 도시", "이 책", 9, "minor", 4, 100, "E5:1.5 D5:.5 C5:1 B4 | A4:1.5 B4:.5 C5:2 | D5:1.5 C5:.5 B4:1 G4 | A4:4 | E5:1.5 D5:.5 C5:1 E5 | F5:1.5 E5:.5 D5:2 | C5:1 B4:.5 A4 B4:1 E4 | A4:4", true),
    TUNE("forest", "숲길", "이 책", 7, "major", 3, 96, "D4:1 G4 A4 | B4:2 A4:1 | G4:1 E4 D4 | E4:3 | D4:1 G4 B4 | D5:2 C5:1 | B4:1 A4 G4 | A4:3 | B4:1 C5 D5 | E5:2 D5:1 | C5:1 B4 A4 | B4:2 G4:1 | E4:1 G4 A4 | B4:2 A4:1 | G4:3 | r:3", true),
  ];
  GN.CORPUS = GN.CORPUS_SRC.map((c) => { const notes = GN.parse(c.src); return Object.assign({}, c, { notes, beats: notes.beats, bars: Math.round(notes.beats / c.meter), key: GN.key(c.root, c.mode) }); });
  GN.tune = (id) => GN.CORPUS.find((c) => c.id === id) || GN.CORPUS[0];

  /* ==================================================================== 4. 소리: BGM 음색 */
  const cacheOf = (store, ctx) => { let m = store.get(ctx); if (!m) store.set(ctx, (m = {})); return m; };
  const _waves = new WeakMap();
  /** 펄스파(듀티 d)의 PeriodicWave. 실효값을 0.5로 맞춰 듀티를 바꿔도 크기가 비슷하다 */
  GN.pulseWave = function (ctx, duty = 0.5) {
    const c = cacheOf(_waves, ctx), key = "p" + duty;
    if (c[key]) return c[key];
    const N = 64, re = new Float32Array(N + 1), im = new Float32Array(N + 1);
    let e = 0;
    for (let k = 1; k <= N; k++) { re[k] = (4 / (k * Math.PI)) * Math.sin(k * Math.PI * duty); e += re[k] * re[k] / 2; }
    const s = 0.5 / Math.sqrt(e || 1);
    for (let k = 1; k <= N; k++) re[k] *= s;
    return (c[key] = ctx.createPeriodicWave(re, im, { disableNormalization: true }));
  };
  /** 4비트 32계단 삼각파(옛 게임기 삼각파 채널). 계단의 실제 스펙트럼을 적분해 만든다 */
  GN.stepTriWave = function (ctx) {
    const c = cacheOf(_waves, ctx);
    if (c.tri) return c.tri;
    const L = 32, seq = [...Array(L)].map((_, i) => (i < 16 ? 15 - i : i - 16)).map((v) => v / 7.5 - 1);
    const N = 64, re = new Float32Array(N + 1), im = new Float32Array(N + 1);
    let e = 0;
    for (let k = 1; k <= N; k++) {
      let a = 0, b = 0;
      for (let j = 0; j < L; j++) {
        const t0 = j / L, t1 = (j + 1) / L, w = 2 * Math.PI * k;
        a += seq[j] * (Math.sin(w * t1) - Math.sin(w * t0)) / w * 2;
        b += seq[j] * (Math.cos(w * t0) - Math.cos(w * t1)) / w * 2;
      }
      re[k] = a; im[k] = b; e += (a * a + b * b) / 2;
    }
    const s = 0.5 / Math.sqrt(e || 1);
    for (let k = 1; k <= N; k++) { re[k] *= s; im[k] *= s; }
    return (c.tri = ctx.createPeriodicWave(re, im, { disableNormalization: true }));
  };
  const _curves = {};
  /** 부드러운 포화(tanh) 곡선. k가 클수록 세게 찌그러진다 */
  GN.driveCurve = function (k) {
    const key = "d" + k.toFixed(2); if (_curves[key]) return _curves[key];
    const n = 2048, c = new Float32Array(n), norm = Math.tanh(Math.max(0.01, k));
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(Math.max(0.01, k) * x) / norm; }
    return (_curves[key] = c);
  };
  /** 비트 깎기 곡선: 진폭을 2^bits 단계로 양자화 */
  GN.crushCurve = function (bits) {
    const key = "c" + bits; if (_curves[key]) return _curves[key];
    const n = 8192, c = new Float32Array(n), q = Math.pow(2, bits - 1);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.round(x * q) / q; }
    return (_curves[key] = c);
  };

  /**
   * 범용 감산·가산 합성 음성. P: {oscs:[{type|wave(ctx), ratio, detune, gain}], filter:{type, freq(f,vel)|수, Q, env:{amt, tau}, lfo:{rate, depth}},
   *   formants:[[주파수, Q, 이득]], env:{a,d,s,r}, gain, vib:{rate, cents, delay}, trem:{rate, depth}, drive}
   */
  function synthVoice(ctx, f, t0, vel, dest, o, P) {
    const amp = ctx.createGain(), out = ctx.createGain();
    out.gain.value = vel * P.gain * (o.gain != null ? o.gain : 1);
    const nodes = [], sum = ctx.createGain();
    const vib = o.vib === false ? null : o.vib || P.vib;
    let vibG = null;
    if (vib && vib.cents) {
      const lfo = ctx.createOscillator(); lfo.frequency.value = vib.rate * (0.94 + 0.12 * Math.random());
      vibG = ctx.createGain(); vibG.gain.setValueAtTime(0, t0); vibG.gain.linearRampToValueAtTime(vib.cents, t0 + (vib.delay || 0) + 0.25);
      lfo.connect(vibG); lfo.start(t0); nodes.push(lfo);
    }
    P.oscs.forEach((oc) => {
      const os = ctx.createOscillator();
      if (oc.wave) os.setPeriodicWave(oc.wave(ctx)); else os.type = oc.type || "sine";
      os.frequency.value = f * (oc.ratio || 1);
      os.detune.value = (oc.detune || 0) + (o.detune || 0);
      if (vibG) vibG.connect(os.detune);
      const g = ctx.createGain(); g.gain.value = oc.gain != null ? oc.gain : 1;
      os.connect(g); g.connect(sum); os.start(t0); nodes.push(os);
    });
    let last = sum;
    if (P.formants) {
      const fsum = ctx.createGain();
      P.formants.forEach(([ff, q, g]) => { const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = ff; bp.Q.value = q; const gg = ctx.createGain(); gg.gain.value = g; last.connect(bp); bp.connect(gg); gg.connect(fsum); });
      last = fsum;
    }
    if (P.filter) {
      const F = P.filter, fl = ctx.createBiquadFilter(); fl.type = F.type || "lowpass"; fl.Q.value = F.Q != null ? F.Q : 0;
      const bright = o.bright != null ? o.bright : 1;
      const cut = Math.min(18000, Math.max(40, (typeof F.freq === "function" ? F.freq(f, vel) : F.freq) * bright));
      if (F.env) { fl.frequency.setValueAtTime(Math.min(18000, cut * F.env.amt), t0); fl.frequency.setTargetAtTime(cut, t0 + 0.003, F.env.tau); }
      else fl.frequency.setValueAtTime(cut, t0);
      if (F.lfo) { const l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = F.lfo.rate * (0.85 + 0.3 * Math.random()); lg.gain.value = cut * F.lfo.depth; l.connect(lg); lg.connect(fl.frequency); l.start(t0); nodes.push(l); }
      last.connect(fl); last = fl;
    }
    if (P.drive) { const ws = ctx.createWaveShaper(); ws.curve = GN.driveCurve(P.drive); last.connect(ws); last = ws; }
    last.connect(amp);
    let tail = amp;
    if (P.trem || o.trem) {
      const tr = o.trem || P.trem, tg = ctx.createGain(), l = ctx.createOscillator(), lg = ctx.createGain();
      tg.gain.value = 1 - tr.depth / 2; l.frequency.value = tr.rate; lg.gain.value = tr.depth / 2;
      l.connect(lg); lg.connect(tg.gain); l.start(t0); nodes.push(l); amp.connect(tg); tail = tg;
    }
    tail.connect(out); out.connect(dest);
    const env = MB.adsr(amp.gain, t0, Object.assign({}, P.env, o.env));
    const v = { nodes, release(t, rr) { const end = env.release(t, rr); nodes.forEach((n) => { try { n.stop(end + 0.05); } catch (e) {} }); v.end = end; return end; } };
    return v;
  }
  /**
   * 모드 합성(말렛·칼림바·오르골): 부분음마다 사인파가 제각기 지수 감쇠한다. P: {partials:[[배율, 진폭, τ초]], click, gain, ring, decay(f)}
   * 음 길이가 짧아도 울림이 자연스럽게 남도록 릴리스 시간을 따로 둔다(정지 버튼은 빠르게 끈다).
   */
  function modalVoice(ctx, f, t0, vel, dest, o, P) {
    const lvl = vel * P.gain * (o.gain != null ? o.gain : 1), out = ctx.createGain();
    out.gain.value = lvl; out.connect(dest);
    const rel = MB.releaser(out.gain, lvl), nodes = [], ds = P.decay ? P.decay(f) : 1;
    let end0 = t0 + 0.05;
    P.partials.forEach(([ratio, a, tau]) => {
      const fr = f * ratio; if (fr > 15000) return;
      const os = ctx.createOscillator(), g = ctx.createGain(); os.frequency.value = fr; os.detune.value = o.detune || 0;
      const T = tau * ds;
      g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(a, t0 + 0.0025); g.gain.setTargetAtTime(0, t0 + 0.0025, T);
      os.connect(g); g.connect(out); os.start(t0); const e = t0 + T * 7; os.stop(e); nodes.push(os); end0 = Math.max(end0, e);
    });
    if (P.click) {
      const s = ctx.createBufferSource(); s.buffer = MB.noiseBuffer(ctx);
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = P.click.freq; bp.Q.value = 1.2;
      const g = ctx.createGain(); g.gain.setValueAtTime(P.click.gain, t0); g.gain.setTargetAtTime(0, t0, P.click.tau || 0.004);
      s.connect(bp); bp.connect(g); g.connect(out); s.start(t0, Math.random()); s.stop(t0 + 0.06); nodes.push(s);
    }
    const v = { end: end0, release(t, rr) { t = Math.max(t, t0 + 0.005); const e = Math.min(end0, rel.release(t, rr != null ? rr : P.ring || 0.4)); nodes.forEach((n) => { try { n.stop(e + 0.05); } catch (er) {} }); v.end = e; return e; } };
    return v;
  }
  /** FM 일렉트릭 피아노(로즈풍): 반송파 f, 변조파 1:1(지수 감쇠하는 변조 지수) + 높은 '틴' 성분 + 약한 서스테인 */
  function epVoice(ctx, f, t0, vel, dest, o) {
    const car = ctx.createOscillator(), md = ctx.createOscillator(), mg = ctx.createGain(), amp = ctx.createGain(), out = ctx.createGain();
    car.frequency.value = f; md.frequency.value = f; car.detune.value = md.detune.value = o.detune || 0;
    const I = 0.9 + 2.2 * vel;
    mg.gain.setValueAtTime(I * f, t0); mg.gain.setTargetAtTime(0.35 * f, t0, 0.25);
    md.connect(mg); mg.connect(car.frequency); car.connect(amp);
    const tine = ctx.createOscillator(), tg = ctx.createGain(); tine.frequency.value = f * 13.9; tg.gain.setValueAtTime(0.06 * vel, t0); tg.gain.setTargetAtTime(0, t0, 0.025);
    tine.connect(tg); tg.connect(amp);
    let tail = amp; const nodes = [car, md, tine];
    const trem = o.trem;
    if (trem) { const tr = ctx.createGain(), l = ctx.createOscillator(), lg = ctx.createGain(); tr.gain.value = 1 - trem.depth / 2; l.frequency.value = trem.rate; lg.gain.value = trem.depth / 2; l.connect(lg); lg.connect(tr.gain); amp.connect(tr); tail = tr; nodes.push(l); }
    out.gain.value = 0.24 * vel * (o.gain != null ? o.gain : 1); tail.connect(out); out.connect(dest);
    const hiDecay = MB.clamp(2.6 - (MB.ftom(f) - 48) * 0.035, 0.9, 3);
    const env = MB.adsr(amp.gain, t0, Object.assign({ a: 0.003, d: hiDecay, s: 0.18, r: 0.4 }, o.env));
    nodes.forEach((n) => n.start(t0));
    const v = { release(t, rr) { const e = env.release(t, rr); nodes.forEach((n) => { try { n.stop(e + 0.05); } catch (er) {} }); v.end = e; return e; } };
    return v;
  }
  const W = (fn) => ({ wave: fn });
  /**
   * BGM 음색 사전. MB.play(m, {inst:키})로 쓴다. how = 만드는 방법(합성 방식), role = 주로 맡는 역할.
   * MB의 기본 음색(piano pluck bell strings organ)도 같은 목록에 이름만 올려 둔다.
   */
  GN.PATCHES = {
    warmPad:   { name: "따뜻한 패드", en: "Warm pad", role: "pad", how: "톱니파 둘(±10센트)과 한 옥타브 아래 삼각파 → 천천히 흔들리는 저역 통과 필터 → 느린 어택", make: (ctx, f, t0, v, d, o) => synthVoice(ctx, f, t0, v, d, o, { oscs: [{ type: "sawtooth", detune: -10 }, { type: "sawtooth", detune: 10 }, { type: "triangle", ratio: 0.5, gain: 0.5 }], filter: { freq: (fr) => Math.min(3800, 480 + fr * 2.2), Q: 0, lfo: { rate: 0.13, depth: 0.22 } }, env: { a: 0.9, d: 1.4, s: 0.85, r: 1.8 }, gain: 0.062 }) },
    glassPad:  { name: "유리 패드", en: "Glass pad", role: "pad", how: "사인파와 2·3배음 사인파를 조금씩 어긋나게 더한 가산 합성", make: (ctx, f, t0, v, d, o) => synthVoice(ctx, f, t0, v, d, o, { oscs: [{ type: "sine" }, { type: "sine", ratio: 2, gain: 0.32, detune: 4 }, { type: "sine", ratio: 3.003, gain: 0.12 }, { type: "triangle", gain: 0.22, detune: -6 }], env: { a: 0.55, d: 1.2, s: 0.7, r: 2.2 }, gain: 0.11 }) },
    choir:     { name: "보이스 패드", en: "Choir pad", role: "pad", how: "톱니파 둘 → '아' 모음의 포먼트(730·1090·2440 Hz) 대역 통과 셋 → 늦게 시작하는 비브라토", make: (ctx, f, t0, v, d, o) => synthVoice(ctx, f, t0, v, d, o, { oscs: [{ type: "sawtooth", detune: -7 }, { type: "sawtooth", detune: 8 }], formants: [[730, 5, 1], [1090, 7, 0.55], [2440, 9, 0.28]], filter: { freq: 5200, Q: 0 }, vib: { rate: 4.8, cents: 12, delay: 0.35 }, env: { a: 0.7, d: 0.9, s: 0.9, r: 1.6 }, gain: 0.38 }) },
    ep:        { name: "일렉트릭 피아노", en: "Electric piano", role: "comp", how: "FM 합성: 1:1 변조파의 변조 지수가 지수 감쇠 + 높은 '틴' 성분", make: epVoice },
    synthPluck:{ name: "신스 플럭", en: "Synth pluck", role: "arp", how: "톱니파 + 사각파 → 빠르게 닫히는 필터 엔벨로프 → 짧은 감쇠", make: (ctx, f, t0, v, d, o) => synthVoice(ctx, f, t0, v, d, o, { oscs: [{ type: "sawtooth" }, { type: "square", detune: -12, gain: 0.45 }], filter: { freq: (fr) => fr * 1.6 + 200, Q: 3, env: { amt: 7, tau: 0.07 } }, env: { a: 0.002, d: 0.32, s: 0, r: 0.12 }, gain: 0.15 }) },
    mallet:    { name: "말렛(마림바풍)", en: "Mallet", role: "melody", how: "모드 합성: 1·4·9.9배 부분음이 각자 감쇠 + 짧은 타격 잡음", make: (ctx, f, t0, v, d, o) => modalVoice(ctx, f, t0, v, d, o, { partials: [[1, 1, 0.32], [3.99, 0.22, 0.06], [9.9, 0.06, 0.02]], click: { freq: 2600, gain: 0.25 }, decay: (fr) => MB.clamp(1.6 - fr / 1400, 0.45, 1.6), gain: 0.42, ring: 0.5 }) },
    kalimba:   { name: "칼림바", en: "Kalimba", role: "melody", how: "모드 합성: 기본음과 약 5.6배·12배 부분음 + 금속 혀를 튕기는 짧은 딸깍", make: (ctx, f, t0, v, d, o) => modalVoice(ctx, f, t0, v, d, o, { partials: [[1, 1, 0.42], [5.6, 0.2, 0.05], [12.2, 0.05, 0.015]], click: { freq: 4200, gain: 0.18, tau: 0.003 }, decay: (fr) => MB.clamp(1.4 - fr / 2000, 0.5, 1.4), gain: 0.4, ring: 0.6 }) },
    musicbox:  { name: "오르골", en: "Music box", role: "melody", how: "모드 합성: 1·2·4배 부분음이 길게 감쇠, 높은 딸깍", make: (ctx, f, t0, v, d, o) => modalVoice(ctx, f, t0, v, d, o, { partials: [[1, 1, 0.55], [2.0, 0.3, 0.2], [4.0, 0.12, 0.08], [6.9, 0.04, 0.03]], click: { freq: 6000, gain: 0.12, tau: 0.002 }, decay: (fr) => MB.clamp(1.3 - fr / 3000, 0.5, 1.3), gain: 0.34, ring: 0.8 }) },
    sub:       { name: "서브 베이스", en: "Sub bass", role: "bass", how: "사인파 + 작은 2배음(작은 스피커에서도 들리게) + 약한 포화", make: (ctx, f, t0, v, d, o) => synthVoice(ctx, f, t0, v, d, o, { oscs: [{ type: "sine" }, { type: "sine", ratio: 2, gain: 0.14 }], drive: 1.2, env: { a: 0.008, d: 0.45, s: 0.82, r: 0.12 }, gain: 0.4 }) },
    synthBass: { name: "신스 베이스", en: "Synth bass", role: "bass", how: "톱니파 + 한 옥타브 아래 사각파 → 공명 있는 저역 통과 필터 엔벨로프", make: (ctx, f, t0, v, d, o) => synthVoice(ctx, f, t0, v, d, o, { oscs: [{ type: "sawtooth" }, { type: "square", ratio: 0.5, gain: 0.4 }], filter: { freq: (fr, vel) => 160 + fr * 2.2 * (0.6 + vel), Q: 5, env: { amt: 3.5, tau: 0.08 } }, env: { a: 0.004, d: 0.28, s: 0.6, r: 0.08 }, gain: 0.17 }) },
    softLead:  { name: "부드러운 리드", en: "Soft lead", role: "melody", how: "삼각파 + 2배음 사인파, 늦게 들어오는 비브라토", make: (ctx, f, t0, v, d, o) => synthVoice(ctx, f, t0, v, d, o, { oscs: [{ type: "triangle" }, { type: "sine", ratio: 2, gain: 0.14 }], filter: { freq: (fr) => Math.min(9000, fr * 6), Q: 0 }, vib: { rate: 5.4, cents: 14, delay: 0.25 }, env: { a: 0.025, d: 0.3, s: 0.72, r: 0.28 }, gain: 0.3 }) },
    sawLead:   { name: "신스 리드", en: "Saw lead", role: "melody", how: "톱니파 둘(±6센트) + 사각파 → 저역 통과, 비브라토", make: (ctx, f, t0, v, d, o) => synthVoice(ctx, f, t0, v, d, o, { oscs: [{ type: "sawtooth", detune: -6 }, { type: "sawtooth", detune: 6 }, { type: "square", gain: 0.3 }], filter: { freq: (fr) => Math.min(7000, fr * 7), Q: 2 }, vib: { rate: 5.6, cents: 12, delay: 0.3 }, env: { a: 0.012, d: 0.25, s: 0.78, r: 0.22 }, gain: 0.075 }) },
    stab:      { name: "코드 스탭", en: "Chord stab", role: "comp", how: "톱니파 둘 → 빠르게 닫히는 필터, 서스테인 없음(하우스의 짧은 화음)", make: (ctx, f, t0, v, d, o) => synthVoice(ctx, f, t0, v, d, o, { oscs: [{ type: "sawtooth", detune: -8 }, { type: "sawtooth", detune: 8 }], filter: { freq: (fr) => 700 + fr * 1.2, Q: 2, env: { amt: 5, tau: 0.06 } }, env: { a: 0.003, d: 0.26, s: 0.05, r: 0.12 }, gain: 0.11 }) },
    pulse12:   { name: "펄스 12.5%", en: "Pulse 12.5%", role: "comp", how: "듀티 12.5% 펄스파(얇고 콧소리 같은 칩튠 음)", make: (ctx, f, t0, v, d, o) => synthVoice(ctx, f, t0, v, d, o, { oscs: [W((c) => GN.pulseWave(c, 0.125))], env: { a: 0.002, d: 0.08, s: 0.72, r: 0.04 }, gain: 0.2 }) },
    pulse25:   { name: "펄스 25%", en: "Pulse 25%", role: "melody", how: "듀티 25% 펄스파(칩튠의 대표 선율 음)", make: (ctx, f, t0, v, d, o) => synthVoice(ctx, f, t0, v, d, o, { oscs: [W((c) => GN.pulseWave(c, 0.25))], vib: o.vib === undefined ? { rate: 6, cents: 18, delay: 0.18 } : o.vib, env: { a: 0.002, d: 0.1, s: 0.75, r: 0.05 }, gain: 0.2 }) },
    pulse50:   { name: "사각파 50%", en: "Square 50%", role: "melody", how: "듀티 50% 펄스파 = 사각파(홀수 배음만)", make: (ctx, f, t0, v, d, o) => synthVoice(ctx, f, t0, v, d, o, { oscs: [W((c) => GN.pulseWave(c, 0.5))], env: { a: 0.002, d: 0.1, s: 0.75, r: 0.05 }, gain: 0.2 }) },
    chipTri:   { name: "칩 삼각파", en: "Chip triangle", role: "bass", how: "4비트 32계단 삼각파(음량 조절이 없는 옛 게임기 채널)", make: (ctx, f, t0, v, d, o) => synthVoice(ctx, f, t0, v, d, o, { oscs: [W((c) => GN.stepTriWave(c))], env: { a: 0.002, d: 0.05, s: 1, r: 0.02 }, gain: 0.42 }) },
    piano:     { name: "피아노", en: "Piano", role: "comp", how: "배음 12개 가산 합성 + 음이 높을수록 짧은 감쇠(MusicBook 기본 음색)" },
    pluck:     { name: "뜯은 현(기타)", en: "Plucked string", role: "comp", how: "카플러스–스트롱: 잡음을 지연선에 돌리며 평균 필터로 깎는다(MusicBook 기본 음색)" },
    bell:      { name: "벨(FM)", en: "FM bell", role: "melody", how: "FM 합성: 3.5배 변조파로 비조화 배음(MusicBook 기본 음색)" },
    strings:   { name: "스트링 패드", en: "String pad", role: "pad", how: "톱니파 둘 → 저역 통과, 느린 어택(MusicBook 기본 음색)" },
    organ:     { name: "오르간", en: "Organ", role: "comp", how: "드로바 배음(8′·4′·2′·1′) 가산 합성(MusicBook 기본 음색)" },
  };
  Object.entries(GN.PATCHES).forEach(([k, p]) => {
    if (p.make && !MB.INSTRUMENTS[k]) MB.INSTRUMENTS[k] = p.make;
    MB.INSTRUMENT_NAMES[k] = MB.INSTRUMENT_NAMES[k] || p.name;
  });
  /** 음색 목록 → <option> */
  GN.patchOptions = (keys, sel) => keys.map((k) => `<option value="${k}"${k === sel ? " selected" : ""}>${esc((GN.PATCHES[k] || { name: k }).name)}</option>`).join("");

  /* -------------------------------------------------------------- drums */
  const _lfsr = new WeakMap();
  /** 옛 게임기식 1비트 잡음(15비트 LFSR). short=true면 93걸음 주기의 금속성 잡음 */
  GN.lfsrBuffer = function (ctx, short = false) {
    const c = cacheOf(_lfsr, ctx), key = short ? "s" : "l";
    if (c[key]) return c[key];
    const len = ctx.sampleRate, b = ctx.createBuffer(1, len, ctx.sampleRate), d = b.getChannelData(0);
    let reg = 1;
    for (let i = 0; i < len; i++) { const bit = (reg ^ (reg >> (short ? 6 : 1))) & 1; reg = (reg >> 1) | (bit << 14); d[i] = reg & 1 ? 0.8 : -0.8; }
    return (c[key] = b);
  };
  GN.DRUM_NAMES = { kick: "킥", snare: "스네어", clap: "클랩", rim: "림샷", hat: "하이햇", openhat: "오픈 햇", shaker: "셰이커", ride: "라이드", crash: "크래시", tomL: "로우 탐", tomM: "미드 탐", tomH: "하이 탐", cowbell: "카우벨" };
  GN.KITS = { std: "기본(MusicBook)", lofi: "로파이", "808": "808", chip: "칩튠" };
  /**
   * 드럼 한 번. GN.drum("kick", when, {ctx, dest, vel, kit, tune, decay})
   * kit: std(MB.drum 그대로) · lofi(낮고 짧게, 더 부드럽게) · 808(길게 우는 사인 킥) · chip(LFSR 잡음 + 계단 삼각파)
   */
  GN.drum = function (name, when, o = {}) {
    const ctx = o.ctx || MB.ctx(); if (!ctx) return;
    const kit = o.kit || "std", vel = o.vel != null ? o.vel : 0.8;
    const t = when != null ? Math.max(when, ctx.currentTime) : ctx.currentTime + 0.005;
    const dest = o.dest || (ctx === MB.ctx() ? MB.out : ctx.destination);
    if (kit === "chip") return chipDrum(ctx, name, t, vel, dest, o);
    if (kit === "808" && name === "kick") {
      const os = ctx.createOscillator(), g = ctx.createGain(), sh = ctx.createWaveShaper(); sh.curve = GN.driveCurve(1.6);
      os.frequency.setValueAtTime(150 * Math.pow(2, (o.tune || 0) / 12), t); os.frequency.exponentialRampToValueAtTime(48 * Math.pow(2, (o.tune || 0) / 12), t + 0.09);
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.95 * vel, t + 0.003); g.gain.setTargetAtTime(0, t + 0.01, 0.32 * (o.decay || 1));
      os.connect(sh); sh.connect(g); g.connect(dest); os.start(t); os.stop(t + 2.2 * (o.decay || 1));
      return;
    }
    if (kit === "lofi") {
      const adj = { kick: [-2, 0.75, 0.95], snare: [-3, 0.65, 0.7], clap: [0, 0.8, 0.6], hat: [0, 0.7, 0.5], openhat: [0, 0.55, 0.45], rim: [-2, 1, 0.65], shaker: [0, 0.8, 0.5], ride: [0, 0.7, 0.4], crash: [0, 0.6, 0.35] }[name] || [0, 1, 0.8];
      MB.drum(name, t, { ctx, dest, vel: vel * adj[2], tune: (o.tune || 0) + adj[0], decay: (o.decay || 1) * adj[1] });
      return;
    }
    const tame = { hat: 0.62, openhat: 0.6, ride: 0.55, crash: 0.6, shaker: 0.7, cowbell: 0.6 }[name] || 1;
    MB.drum(name, t, { ctx, dest, vel: vel * tame, tune: o.tune, decay: o.decay });
  };
  function chipDrum(ctx, name, t, vel, dest, o) {
    const out = ctx.createGain(); out.gain.value = vel; out.connect(dest);
    const noise = (short, rate, peak, tau, len) => {
      const s = ctx.createBufferSource(); s.buffer = GN.lfsrBuffer(ctx, short); s.loop = true; s.playbackRate.value = rate;
      const g = ctx.createGain(); g.gain.setValueAtTime(peak, t); g.gain.setTargetAtTime(0, t + 0.002, tau);
      s.connect(g); g.connect(out); s.start(t, Math.random() * 0.5); s.stop(t + len);
    };
    const tri = (f0, f1, sweep, peak, tau) => {
      const os = ctx.createOscillator(); os.setPeriodicWave(GN.stepTriWave(ctx));
      os.frequency.setValueAtTime(f0, t); os.frequency.exponentialRampToValueAtTime(f1, t + sweep);
      const g = ctx.createGain(); g.gain.setValueAtTime(peak, t); g.gain.setTargetAtTime(0, t + sweep * 0.6, tau);
      os.connect(g); g.connect(out); os.start(t); os.stop(t + sweep + tau * 6);
    };
    switch (name) {
      case "kick": tri(380, 46, 0.07, 0.9, 0.05); noise(false, 0.12, 0.25, 0.012, 0.06); break;
      case "snare": case "clap": noise(false, 0.32, 0.45, 0.06, 0.3); tri(240, 160, 0.03, 0.35, 0.03); break;
      case "rim": noise(true, 0.5, 0.3, 0.015, 0.08); break;
      case "hat": case "shaker": noise(true, 1, 0.26, 0.012, 0.06); break;
      case "openhat": case "ride": noise(true, 1, 0.2, 0.09, 0.4); break;
      case "crash": noise(false, 1, 0.22, 0.35, 1.6); break;
      case "tomL": tri(220, 90, 0.12, 0.7, 0.08); break;
      case "tomM": tri(300, 130, 0.1, 0.7, 0.07); break;
      case "tomH": tri(420, 190, 0.09, 0.7, 0.06); break;
      default: noise(false, 0.5, 0.3, 0.03, 0.15);
    }
  }

  /* -------------------------------------------------------------- textures */
  const _tex = new Map();
  /** 소리 풍경 버퍼(JS로 계산, 표본율마다 캐시). 같은 시드라 매번 같은 결이 난다 */
  function texBuffer(ctx, kind) {
    const sr = ctx.sampleRate, key = kind + "|" + sr;
    if (_tex.has(key)) return _tex.get(key);
    const len = Math.floor(sr * 7), b = ctx.createBuffer(2, len, sr), r = GN.rng("tex:" + kind);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      if (kind === "crackle") {
        // 작은 딸깍은 자주, 큰 '톡'은 드물게(포아송 과정)
        let t = 0;
        while (t < len) {
          t += Math.floor(-Math.log(1 - r()) * sr / 16);
          if (t >= len) break;
          const big = r() < 0.06, a = (big ? 0.6 : 0.12 + 0.35 * Math.pow(r(), 3)) * (r() < 0.5 ? -1 : 1), L = Math.floor(sr * (big ? 0.004 : 0.0012));
          for (let j = 0; j < L && t + j < len; j++) d[t + j] += a * Math.exp(-j / (L / 4)) * (j % 2 ? -0.6 : 1);
        }
      } else if (kind === "drops") {
        let t = 0;
        while (t < len) {
          t += Math.floor(-Math.log(1 - r()) * sr / 34);
          if (t >= len) break;
          const f = 1800 + r() * 3200, a = 0.04 + 0.16 * Math.pow(r(), 2), L = Math.floor(sr * (0.004 + r() * 0.01));
          for (let j = 0; j < L && t + j < len; j++) { const env = Math.exp(-j / (L / 5)); d[t + j] += a * env * Math.sin((2 * Math.PI * f * j) / sr * (1 + j / L * 0.4)); }
        }
      }
    }
    _tex.set(key, b);
    return b;
  }
  GN.TEXTURES = {
    vinyl: { name: "LP 잡음", how: "드문드문 터지는 딸깍(포아송) + 대역 통과한 쉬익 소리" },
    rain:  { name: "빗소리", how: "고역·저역을 깎은 잡음(빗줄기) + 짧게 울리는 물방울" },
    wind:  { name: "바람", how: "중심 주파수가 천천히 오르내리는 대역 통과 잡음" },
    waves: { name: "파도", how: "저역 통과 잡음의 크기가 10초 남짓 주기로 밀려왔다 빠진다" },
  };
  /**
   * 소리 풍경을 켠다. GN.texture("rain", {ctx, dest, level, when}) → {release(t, rr), set(level)}
   * 모두 잡음에서 만든다: 필터로 빛깔을 고르고, 느린 LFO로 움직임을 준다.
   */
  GN.texture = function (kind, o = {}) {
    const ctx = o.ctx || MB.ctx(); if (!ctx) return null;
    const t = o.when != null ? Math.max(o.when, ctx.currentTime) : ctx.currentTime + 0.02;
    const dest = o.dest || (ctx === MB.ctx() ? MB.out : ctx.destination);
    const master = ctx.createGain(), lvl = o.level != null ? o.level : 0.5;
    master.gain.setValueAtTime(0, t); master.gain.linearRampToValueAtTime(lvl, t + (o.fade != null ? o.fade : 1.5)); master.connect(dest);
    const srcs = [];
    const loopNoise = (filters, gain) => {
      const s = ctx.createBufferSource(); s.buffer = MB.noiseBuffer(ctx); s.loop = true;
      let last = s; filters.forEach((F) => { const f = ctx.createBiquadFilter(); f.type = F[0]; f.frequency.value = F[1]; f.Q.value = F[2] != null ? F[2] : 0; last.connect(f); last = f; F.node = f; });
      const g = ctx.createGain(); g.gain.value = gain; last.connect(g); g.connect(master); s.start(t, Math.random() * 1.5); srcs.push(s);
      return { g, filters };
    };
    const lfo = (rate, depth, target, offset) => {
      const l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = rate; lg.gain.value = depth; l.connect(lg); lg.connect(target);
      if (offset != null) target.value = offset;
      l.start(t); srcs.push(l); return l;
    };
    const buf = (kind2, filters, gain) => {
      const s = ctx.createBufferSource(); s.buffer = texBuffer(ctx, kind2); s.loop = true;
      let last = s; filters.forEach((F) => { const f = ctx.createBiquadFilter(); f.type = F[0]; f.frequency.value = F[1]; f.Q.value = F[2] != null ? F[2] : 0; last.connect(f); last = f; });
      const g = ctx.createGain(); g.gain.value = gain; last.connect(g); g.connect(master); s.start(t); srcs.push(s);
    };
    if (kind === "vinyl") {
      loopNoise([["bandpass", 4200, 0.6]], 0.035);
      buf("crackle", [["highpass", 600, 0], ["lowpass", 9000, 0]], 0.5);
    } else if (kind === "rain") {
      loopNoise([["highpass", 420, 0], ["lowpass", 6500, 0]], 0.11);
      loopNoise([["lowpass", 380, 0]], 0.05);
      buf("drops", [["highpass", 900, 0]], 0.55);
    } else if (kind === "wind") {
      const a = loopNoise([["bandpass", 520, 2.2], ["lowpass", 2400, 0]], 0.55);
      lfo(0.061, 260, a.filters[0].node.frequency, 520);
      lfo(0.093, 0.22, a.g.gain, 0.32);
      const b = loopNoise([["bandpass", 1300, 4]], 0.12);
      lfo(0.047, 420, b.filters[0].node.frequency, 1300);
    } else if (kind === "waves") {
      const a = loopNoise([["lowpass", 640, 0]], 0.3);
      lfo(0.085, 0.27, a.g.gain, 0.3);
      const b = loopNoise([["highpass", 2400, 0], ["lowpass", 7000, 0]], 0.04);
      lfo(0.085, 0.035, b.g.gain, 0.04);
    }
    const end = (tt, rr) => { srcs.forEach((s) => { try { s.stop(tt + rr + 0.1); } catch (e) {} }); };
    const h = {
      kind, gain: master,
      set(level, tt) { master.gain.setTargetAtTime(level, tt != null ? tt : ctx.currentTime, 0.3); },
      release(tt, rr = 1.2) { tt = Math.max(tt != null ? tt : ctx.currentTime, t + 0.01); master.gain.cancelScheduledValues(tt); master.gain.setTargetAtTime(0, tt, rr / 4); end(tt, rr); h.end = tt + rr; return h.end; },
    };
    return h;
  };

  /* -------------------------------------------------------------- fx */
  GN.fx = {
    /** 올라가는 잡음(라이저): 대역 통과 중심이 위로 쓸려 올라가며 커진다 → 다음 구간이 온다는 신호 */
    riser(ctx, dest, when, dur, o = {}) {
      const s = ctx.createBufferSource(); s.buffer = MB.noiseBuffer(ctx); s.loop = true;
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = 3;
      bp.frequency.setValueAtTime(320, when); bp.frequency.exponentialRampToValueAtTime(7000, when + dur);
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, when); g.gain.linearRampToValueAtTime((o.level || 0.18), when + dur * 0.95); g.gain.linearRampToValueAtTime(0, when + dur + 0.05);
      s.connect(bp); bp.connect(g); g.connect(dest); s.start(when); s.stop(when + dur + 0.1);
      return { release(t, rr = 0.05) { g.gain.cancelScheduledValues(t); g.gain.setTargetAtTime(0, t, rr / 4); try { s.stop(t + rr + 0.05); } catch (e) {} return t + rr; } };
    },
    /** 내려앉는 충격음(서브 드롭): 낮은 사인파가 더 낮게 미끄러진다 */
    impact(ctx, dest, when, o = {}) {
      const os = ctx.createOscillator(), g = ctx.createGain();
      os.frequency.setValueAtTime(70, when); os.frequency.exponentialRampToValueAtTime(32, when + 0.9);
      g.gain.setValueAtTime(0.0001, when); g.gain.linearRampToValueAtTime(o.level || 0.4, when + 0.01); g.gain.setTargetAtTime(0, when + 0.05, 0.35);
      os.connect(g); g.connect(dest); os.start(when); os.stop(when + 2.2);
      return null;
    },
  };

  /* ==================================================================== 5. 믹스 버스 */
  const _ir = new Map();
  /**
   * 합성 스테레오 잔향(임펄스 응답). {time(RT60 초), pre(초), damp(0–1 고역 흡수), width(0–1)}
   * 에너지(Σh²)를 1로 맞춰 컨볼버가 세기를 바꾸지 않는다 → 잔향의 크기는 mix 값만으로 정해진다.
   */
  GN.impulse = function (ctx, o = {}) {
    const sr = ctx.sampleRate, rt = Math.max(0.1, o.time || 2), pre = o.pre != null ? o.pre : 0.015, damp = o.damp != null ? o.damp : 0.5;
    const key = [sr, rt.toFixed(2), pre.toFixed(3), damp.toFixed(2)].join("|");
    if (_ir.has(key)) return _ir.get(key);
    const len = Math.ceil(sr * Math.min(9, rt * 1.3 + pre + 0.1)), b = ctx.createBuffer(2, len, sr), r = GN.rng("ir:" + key);
    const p0 = Math.floor(pre * sr), tauLo = rt / 6.91, tauHi = (rt * (1 - 0.7 * damp)) / 6.91;
    let e = 0;
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch); let lo = 0;
      for (let i = p0; i < len; i++) {
        const t = (i - p0) / sr, n = r() * 2 - 1;
        lo += 0.09 * (n - lo);
        const hi = n - lo, fade = Math.min(1, t / 0.02);
        d[i] = fade * (lo * 2.4 * Math.exp(-t / tauLo) + hi * 0.8 * Math.exp(-t / tauHi));
        e += d[i] * d[i];
      }
    }
    const norm = 1 / Math.sqrt(e / 2 || 1);
    for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < len; i++) d[i] *= norm; }
    _ir.set(key, b);
    if (_ir.size > 12) _ir.delete(_ir.keys().next().value);
    return b;
  };

  /**
   * 믹스 버스. 트랙(음량·좌우·잔향/딜레이 보내기·뮤트·솔로·더킹) → 합 → 로파이 처리 → 출력.
   *   const bus = GN.bus({reverb:{time, mix, pre, damp}, delay:{time(초)|beats, fb, mix, lp}, lofi:{wobble, drive, crush(비트), lp, hp}, gain, pump, ctx, dest})
   *   bus.track("keys", {gain, pan, rev, dly, duck, mute, solo}).input  ← 악기를 여기에 연결
   *   bus.set({reverb, delay, lofi, gain}) · bus.kick(when, spb) → duck:true인 트랙을 펌핑(사이드체인 흉내)
   *   bus.level() · bus.analyser · track.level() (RMS dBFS)
   * ctx를 OfflineAudioContext로 주면 같은 버스를 렌더링에 쓴다(이때는 마스터 리미터를 버스 안에 따로 둔다).
   */
  GN.bus = function (o = {}) {
    const ctx = o.ctx || MB.ctx(); if (!ctx) return null;
    const live = ctx === MB.ctx();
    let finalDest = o.dest;
    if (!finalDest) {
      if (live) finalDest = MB.out;
      else {
        // 오프라인: 실시간 마스터(이득 0.8 → 리미터)와 같은 사슬을 둔다 → WAV와 들은 소리가 같다
        const m = ctx.createGain(); m.gain.value = 0.8;
        const lim = ctx.createDynamicsCompressor(); lim.threshold.value = -6; lim.knee.value = 4; lim.ratio.value = 12; lim.attack.value = 0.003; lim.release.value = 0.15;
        m.connect(lim); lim.connect(ctx.destination); finalDest = m;
      }
    }
    const out = ctx.createGain(); out.gain.value = o.gain != null ? o.gain : 0.85;
    const sum = ctx.createGain();
    // 로파이 사슬: 테이프 흔들림(변조 지연) → 포화 → 비트 깎기 → 고역/저역 자르기
    const wob = ctx.createDelay(0.05); wob.delayTime.value = 0.012;
    const wow = ctx.createOscillator(), wowG = ctx.createGain(), flut = ctx.createOscillator(), flutG = ctx.createGain();
    wow.frequency.value = 0.55; flut.frequency.value = 6.3; wowG.gain.value = 0; flutG.gain.value = 0;
    wow.connect(wowG); wowG.connect(wob.delayTime); flut.connect(flutG); flutG.connect(wob.delayTime); wow.start(); flut.start();
    const drive = ctx.createWaveShaper(), crush = ctx.createWaveShaper(); drive.oversample = "2x";
    const driveMake = ctx.createGain();
    const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 20; hp.Q.value = -3;
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 20000; lp.Q.value = -3;
    sum.connect(wob); wob.connect(drive); drive.connect(driveMake); driveMake.connect(crush); crush.connect(hp); hp.connect(lp); lp.connect(out);
    const an = ctx.createAnalyser(); an.fftSize = 4096; an.smoothingTimeConstant = 0.7;
    out.connect(an); out.connect(finalDest);
    // 잔향: 두 컨볼버를 엇갈려 쓰며 바꿀 때 크로스페이드
    const revIn = ctx.createGain(), revRet = ctx.createGain(); revRet.gain.value = 1;
    const slots = [0, 1].map(() => { const c = ctx.createConvolver(); c.normalize = false; const g = ctx.createGain(); g.gain.value = 0; revIn.connect(c); c.connect(g); g.connect(revRet); return { c, g }; });
    revRet.connect(sum);
    let cur = 0, revState = { time: 2, mix: 0, pre: 0.015, damp: 0.5 };
    // 딜레이: 핑퐁(왼쪽 → 오른쪽 → 왼쪽…), 되먹임 안에 저역 통과
    // dIn → dL → (저역 통과) → 왼쪽 탭, → ×fb → dR → 오른쪽 탭, → ×fb → dL … (메아리마다 fb배로 줄며 좌우를 오간다)
    const dIn = ctx.createGain(), dL = ctx.createDelay(4), dR = ctx.createDelay(4), fbA = ctx.createGain(), fbB = ctx.createGain(), dLp = ctx.createBiquadFilter(), pL = ctx.createStereoPanner(), pR = ctx.createStereoPanner(), dRet = ctx.createGain();
    dLp.type = "lowpass"; dLp.frequency.value = 3800; dLp.Q.value = -3; pL.pan.value = -0.65; pR.pan.value = 0.65; fbA.gain.value = fbB.gain.value = 0.3; dRet.gain.value = 0;
    dIn.connect(dL); dL.connect(dLp); dLp.connect(pL); pL.connect(dRet); dLp.connect(fbA); fbA.connect(dR); dR.connect(pR); pR.connect(dRet); dR.connect(fbB); fbB.connect(dL);
    dRet.connect(sum); dRet.connect(revIn);
    let dlyState = { time: 0.375, fb: 0.3, mix: 0, lp: 3800 }, lofiState = { wobble: 0, drive: 0, crush: 0, lp: 20000, hp: 20 };
    const tracks = new Map();
    const anySolo = () => { for (const t of tracks.values()) if (t.state.solo) return true; return false; };
    const tnow = () => ctx.currentTime;
    const api = {
      ctx, out, input: sum, analyser: an, live,
      setReverb(p = {}) {
        const prev = revState; revState = Object.assign({}, revState, p);
        const t = tnow(), need = revState.mix > 0.001;
        const changed = !slots[cur].c.buffer || prev.time !== revState.time || prev.pre !== revState.pre || prev.damp !== revState.damp;
        if (need && changed) {
          const buf = GN.impulse(ctx, revState);
          const nx = slots[cur].c.buffer ? 1 - cur : cur;
          if (nx !== cur) slots[cur].g.gain.setTargetAtTime(0, t, 0.12);
          slots[nx].c.buffer = buf; cur = nx;
        }
        slots[cur].g.gain.setTargetAtTime(need ? revState.mix : 0, t, 0.05);
      },
      setDelay(p = {}) {
        dlyState = Object.assign({}, dlyState, p);
        const t = tnow(), tm = clamp(p.beats != null && p.spb ? p.beats * p.spb : dlyState.time, 0.02, 3.9);
        dlyState.time = tm;
        dL.delayTime.setTargetAtTime(tm, t, 0.03); dR.delayTime.setTargetAtTime(tm, t, 0.03);
        fbA.gain.setTargetAtTime(clamp(dlyState.fb, 0, 0.85), t, 0.03); fbB.gain.setTargetAtTime(clamp(dlyState.fb, 0, 0.85), t, 0.03);
        dLp.frequency.setTargetAtTime(dlyState.lp || 3800, t, 0.03);
        dRet.gain.setTargetAtTime(dlyState.mix || 0, t, 0.04);
      },
      setLofi(p = {}) {
        lofiState = Object.assign({}, lofiState, p);
        const L = lofiState, t = tnow();
        wowG.gain.setTargetAtTime(0.0016 * (L.wobble || 0), t, 0.1);
        flutG.gain.setTargetAtTime(0.00011 * (L.wobble || 0), t, 0.1);
        drive.curve = L.drive > 0.01 ? GN.driveCurve(0.5 + L.drive * 3) : null;
        driveMake.gain.setTargetAtTime(L.drive > 0.01 ? 1 / (1 + L.drive * 0.6) : 1, t, 0.05);
        crush.curve = L.crush >= 2 && L.crush < 16 ? GN.crushCurve(Math.round(L.crush)) : null;
        lp.frequency.setTargetAtTime(clamp(L.lp || 20000, 200, 20000), t, 0.05);
        hp.frequency.setTargetAtTime(clamp(L.hp || 20, 10, 2000), t, 0.05);
      },
      set(p = {}) { if (p.reverb) api.setReverb(p.reverb); if (p.delay) api.setDelay(p.delay); if (p.lofi) api.setLofi(p.lofi); if (p.gain != null) out.gain.setTargetAtTime(p.gain, tnow(), 0.05); if (p.pump != null) api.pumpDepth = p.pump; if (p.pumpRelease != null) api.pumpRelease = p.pumpRelease; },
      get reverb() { return revState; }, get delay() { return dlyState; }, get lofi() { return lofiState; },
      pumpDepth: o.pump || 0,
      /** 이름의 트랙(없으면 만든다). 같은 이름으로 다시 부르면 opts로 상태를 덮어쓴다 */
      track(id = "main", opts) {
        let T = tracks.get(id);
        if (!T) {
          const input = ctx.createGain(), duck = ctx.createGain(), fader = ctx.createGain(), pan = ctx.createStereoPanner(), rs = ctx.createGain(), ds = ctx.createGain();
          input.connect(duck); duck.connect(fader); fader.connect(pan); pan.connect(sum); fader.connect(rs); rs.connect(revIn); fader.connect(ds); ds.connect(dIn);
          let meter = null; const td = new Float32Array(1024);
          T = {
            id, input, duck, fader,
            state: { gain: 1, pan: 0, rev: 0.25, dly: 0, duck: false, mute: false, solo: false },
            apply() {
              const s = T.state, t = tnow(), on = !s.mute && (!anySolo() || s.solo);
              fader.gain.setTargetAtTime(on ? s.gain : 0, t, 0.03);
              pan.pan.setTargetAtTime(clamp(s.pan, -1, 1), t, 0.03);
              rs.gain.setTargetAtTime(s.rev, t, 0.03); ds.gain.setTargetAtTime(s.dly, t, 0.03);
            },
            set(p) { Object.assign(T.state, p); if (p.solo != null) tracks.forEach((x) => x.apply()); else T.apply(); return T; },
            get audible() { return !T.state.mute && (!anySolo() || T.state.solo); },
            level() { if (!meter) { meter = ctx.createAnalyser(); meter.fftSize = 2048; fader.connect(meter); return -Infinity; } meter.getFloatTimeDomainData(td); let s = 0; for (let i = 0; i < td.length; i++) s += td[i] * td[i]; return MB.db(Math.sqrt(s / td.length)); },
          };
          tracks.set(id, T);
          T.apply();
        }
        if (opts) T.set(opts);
        return T;
      },
      has: (id) => tracks.has(id),
      tracks: () => [...tracks.values()],
      mute(id, v) { api.track(id).set({ mute: v }); },
      solo(id, v) { api.track(id).set({ solo: v }); },
      clearSolo() { tracks.forEach((x) => { x.state.solo = false; }); tracks.forEach((x) => x.apply()); },
      /** 킥이 칠 때마다 duck 트랙을 잠깐 눌렀다 놓는다(사이드체인 펌핑 흉내). depth 0–1 */
      kick(when, spb = 0.5, depth, release) {
        const dp = depth != null ? depth : api.pumpDepth; if (!(dp > 0)) return;
        const rel = release != null ? release : api.pumpRelease != null ? api.pumpRelease : spb * 0.22;
        tracks.forEach((T) => { if (!T.state.duck) return; const g = T.duck.gain; g.setTargetAtTime(1 - dp, when, 0.006); g.setTargetAtTime(1, when + 0.04, rel); });
      },
      level() { const td = new Float32Array(2048); an.getFloatTimeDomainData(td); let s = 0; for (let i = 0; i < td.length; i++) s += td[i] * td[i]; return MB.db(Math.sqrt(s / td.length)); },
      /** 끝 무렵 페이드 아웃(오프라인 렌더용) */
      fadeOut(t, dur) { out.gain.setValueAtTime(out.gain.value, t); out.gain.linearRampToValueAtTime(0, t + dur); },
    };
    if (o.reverb) api.setReverb(o.reverb);
    api.setDelay(Object.assign({}, o.delay || {}, o.delay && o.delay.beats != null ? { spb: o.spb || 0.5 } : {}));
    api.setLofi(o.lofi || {});
    return api;
  };

  /* ==================================================================== 6. 시간: 재생기·렌더·WAV */
  /**
   * 스윙: 짝을 이루는 두 칸(unit 박씩) 중 앞 칸이 차지하는 비율을 s로 바꾼다. 0.5 = 곧은 박, 0.667 = 셋잇단 느낌.
   * unit 0.5 = 8분음표 스윙, 0.25 = 16분음표 스윙.
   */
  GN.swingTime = function (t, s = 0.5, unit = 0.5) {
    if (Math.abs(s - 0.5) < 1e-4) return t;
    const L = 2 * unit, base = Math.floor(t / L + 1e-9) * L, p = t - base;
    return base + (p < unit ? (p / unit) * L * s : L * s + ((p - unit) / unit) * L * (1 - s));
  };
  /**
   * 사건 하나를 소리로. 사건은 박 단위 시간 t와 함께 셋 중 하나다.
   *   음: {t, d, m, vel, inst, track, opts}   드럼: {t, drum, vel, kit, tune, decay, track}   함수: {t, fn(when, ctx, dest, spb, bus), track}
   */
  function playEvent(ctx, bus, ev, when, spb, o = {}) {
    const dest = bus ? bus.track(ev.track || "main").input : o.dest || (ctx === MB.ctx() ? MB.out : ctx.destination);
    const vel = clamp(ev.vel != null ? ev.vel : 0.7, 0.01, 1);
    if (ev.drum) {
      GN.drum(ev.drum, when, { ctx, dest, vel, kit: ev.kit || o.kit, tune: ev.tune, decay: ev.decay });
      if (bus && ev.drum === "kick") bus.kick(when, spb);
      return null;
    }
    if (ev.fn) { try { return ev.fn(when, ctx, dest, spb, bus) || null; } catch (e) { console.error(e); return null; } }
    if (ev.m == null) return null;
    const opts = Object.assign({ ctx, when, inst: ev.inst || "piano", vel, dest, dur: Math.max(0.03, (ev.d != null ? ev.d : 0.5) * spb * (ev.legato != null ? ev.legato : 0.92)) }, ev.opts || {});
    if (ev.detune) opts.detune = ev.detune;
    if (ev.env) opts.env = ev.env;
    if (ev.freq) opts.freq = ev.freq;
    return MB.play(ev.m, opts);
  }
  GN.playEvent = playEvent;

  /**
   * 생성 재생기. 마디가 시작하기 조금 전(ahead초)에 generate(마디)를 불러 그 마디를 '짓고', 음은 0.12초 앞까지만 예약한다.
   * → 파라미터를 바꾸면 다음 마디부터 반영되고, 정지하면 아직 울리지 않은 음이 남지 않는다.
   *   const pl = GN.player({bpm, beatsPerBar, swing, swingUnit, generate(bar, info) → [사건…], bus(버스 또는 함수), kit,
   *     loopBars(마디 번호를 n으로 되돌림), bars(n마디 뒤 끝), humanize:{time(ms)}, ahead,
   *     onGenerate(bar, events, rec)(지은 즉시) · onBar(bar, events, rec)(그 마디가 울리기 시작할 때) · onEvent(ev, when) · onFrame(pos) · onStart · onStop · onEnd})
   *   info = {bar, first(시작 후 첫 마디), spb, bpb, time, bpm} · pos = {bar, beat, bpb, pos(마디 + 비율), time}
   *   pl.start(fromBar) · pl.stop() · pl.toggle() · pl.running · pl.position() · pl.cut()(지금 마디를 끊고 바로 다음 마디로)
   */
  GN.player = function (o = {}) {
    let running = false, timer = 0, raf = 0, nextBar = 0, nextBarTime = 0, startBar = 0, firstPending = true, endAt = 0, bus = null;
    const queue = [], uiBars = [], uiEvents = [], recs = [], live = new Set();
    function gen(bar, t0) {
      const bpm = fnv(o.bpm) || 100, spb = 60 / bpm, bpb = fnv(o.beatsPerBar) || 4;
      const lb = fnv(o.loopBars), idx = lb ? mod(bar, lb) : bar;
      let evs = [];
      try { evs = (o.generate && o.generate(idx, { bar, first: firstPending, spb, bpb, time: t0, bpm })) || []; } catch (e) { console.error(e); }
      firstPending = false;
      const sw = fnv(o.swing) || 0.5, su = fnv(o.swingUnit) || 0.5, hz = fnv(o.humanize), hr = hz ? GN.rng("hum:" + bar) : null;
      evs.forEach((ev) => {
        let when = t0 + GN.swingTime(ev.t || 0, sw, su) * spb;
        if (hr && !ev.fn && hz.time) when += clamp(hr.gauss(0, hz.time / 1000), -0.05, 0.05);
        queue.push({ when: Math.max(t0 - 0.01, when), ev, spb });
      });
      queue.sort((a, b) => a.when - b.when);
      const rec = { bar, idx, time: t0, spb, bpb, bpm, events: evs };
      recs.push(rec); if (recs.length > 24) recs.shift();
      uiBars.push(rec);
      if (o.onGenerate) { try { o.onGenerate(bar, evs, rec); } catch (e) { console.error(e); } }
      return spb * bpb;
    }
    function tick() {
      const ctx = MB.ctx(); if (!ctx || !running) return;
      const now = ctx.currentTime, ahead = o.ahead != null ? o.ahead : 0.35;
      let guard = 0;
      while (running && !endAt && nextBarTime < now + ahead && guard++ < 6) {
        const nb = fnv(o.bars);
        if (nb != null && nextBar - startBar >= nb) { endAt = nextBarTime; break; }
        nextBarTime += gen(nextBar, nextBarTime); nextBar++;
      }
      const B = bus;
      while (queue.length && queue[0].when < now + 0.12) {
        const q = queue.shift();
        if (q.when < now - 0.03) continue;
        const v = playEvent(ctx, B, q.ev, q.when, q.spb, o);
        if (v && v.release) {
          live.add(v);
          if (!q.ev.fn) setTimeout(() => live.delete(v), ((q.when - now) + (q.ev.d || 1) * q.spb + 4) * 1000);
        }
        if (o.onEvent) uiEvents.push({ time: q.when, ev: q.ev });
      }
      if (endAt && now > endAt + (o.tail != null ? o.tail : 0.6)) api.stop(true);
    }
    function frame() {
      raf = 0; if (!running) return;
      const now = MB.ctx().currentTime;
      while (uiBars.length && uiBars[0].time <= now) { const r = uiBars.shift(); if (o.onBar) { try { o.onBar(r.bar, r.events, r); } catch (e) { console.error(e); } } }
      while (uiEvents.length && uiEvents[0].time <= now) { const u = uiEvents.shift(); try { o.onEvent(u.ev, u.time); } catch (e) { console.error(e); } }
      if (o.onFrame) { const p = api.position(); if (p) { try { o.onFrame(p); } catch (e) { console.error(e); } } }
      raf = requestAnimationFrame(frame);
    }
    const api = {
      start(fromBar = 0) {
        const ctx = MB.ctx(); if (!ctx) return;
        if (running) api.stop();
        // 버스는 처음 재생할 때 한 번만 만든다(bus가 함수여도 다시 부르지 않는다 → 정지·재생을 되풀이해도 노드가 쌓이지 않는다)
        if (!bus) bus = fnv(o.bus) || null;
        startBar = nextBar = fromBar; nextBarTime = ctx.currentTime + 0.12; firstPending = true; endAt = 0;
        queue.length = uiBars.length = uiEvents.length = recs.length = 0;
        running = true;
        // onStart가 상태를 되돌리는 시뮬레이터가 있으므로 첫 마디를 짓기(tick) 전에 부른다
        if (o.onStart) o.onStart();
        tick(); timer = setInterval(tick, 25); raf = requestAnimationFrame(frame);
      },
      stop(ended) {
        if (!running) return;
        running = false; clearInterval(timer); timer = 0; if (raf) cancelAnimationFrame(raf); raf = 0;
        queue.length = uiBars.length = uiEvents.length = 0;
        const ctx = MB.ctx(), t = ctx ? ctx.currentTime : 0;
        live.forEach((v) => { try { v.release(t, 0.1); } catch (e) {} }); live.clear();
        if (ended === true && o.onEnd) o.onEnd();
        if (o.onStop) o.onStop(ended === true);
      },
      toggle(from) { running ? api.stop() : api.start(from); return running; },
      /** 지금 울리는 마디를 끊고 곧바로 다음 마디를 짓는다(즉시 전환) */
      cut(fade = 0.06) {
        if (!running) return;
        const ctx = MB.ctx(), now = ctx.currentTime;
        for (let i = queue.length - 1; i >= 0; i--) if (queue[i].when > now + 0.02 && !queue[i].ev.fn) queue.splice(i, 1);
        live.forEach((v) => { if (!v.kind) { try { v.release(now, fade); } catch (e) {} live.delete(v); } });
        uiBars.length = 0; nextBarTime = now + fade + 0.02;
        tick();
      },
      /** fn 사건으로 시작한 지속음(소리 풍경 등)을 끈다 */
      releaseHeld(filter, when) { const t = when != null ? when : MB.now(); live.forEach((v) => { if (v.kind && (!filter || filter(v))) { try { v.release(t, 1.2); } catch (e) {} live.delete(v); } }); },
      position() {
        const ctx = MB.ctx(); if (!ctx || !running) return null;
        const now = ctx.currentTime;
        let r = null; for (const x of recs) if (x.time <= now + 1e-4) r = x;
        if (!r) return null;
        const beat = Math.min(r.bpb - 1e-6, (now - r.time) / r.spb);
        return { bar: r.bar, idx: r.idx, beat, bpb: r.bpb, pos: r.bar + beat / r.bpb, time: now, rec: r };
      },
      get running() { return running; },
      get nextBar() { return nextBar; },
      get bus() { return bus; },
      get records() { return recs; },
    };
    return api;
  };

  /**
   * 오프라인 렌더: 재생기와 같은 generate·버스로 OfflineAudioContext에 그린다 → Promise<AudioBuffer>(스테레오).
   *   GN.render({bars, bpm, beatsPerBar, swing, swingUnit, generate, busOpts, tracks:{id:{gain,pan,rev,dly,duck}}, kit, tail, sr})
   */
  GN.render = async function (o = {}) {
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const sr = o.sr || 44100, bpm = fnv(o.bpm) || 100, bpb = fnv(o.beatsPerBar) || 4, bars = Math.max(1, Math.round(fnv(o.bars) || 8));
    const spb = 60 / bpm, tail = o.tail != null ? o.tail : 3, dur = 0.05 + bars * bpb * spb + tail;
    const ctx = new OAC(2, Math.ceil(dur * sr), sr);
    const bus = GN.bus(Object.assign({}, fnv(o.busOpts) || {}, { ctx }));
    Object.entries(fnv(o.tracks) || {}).forEach(([id, st]) => bus.track(id, st));
    if (o.setup) o.setup(bus, ctx);
    const sw = fnv(o.swing) || 0.5, su = fnv(o.swingUnit) || 0.5;
    for (let b = 0; b < bars; b++) {
      const t0 = 0.05 + b * bpb * spb;
      const evs = (o.generate && o.generate(b, { bar: b, first: b === 0, spb, bpb, time: t0, bpm, offline: true })) || [];
      evs.forEach((ev) => playEvent(ctx, bus, ev, t0 + GN.swingTime(ev.t || 0, sw, su) * spb, spb, o));
    }
    const fd = Math.max(0.05, tail - 0.3); bus.fadeOut(dur - fd - 0.05, fd);
    return ctx.startRendering();
  };
  /** AudioBuffer → 16비트 PCM WAV Blob */
  GN.wav = function (buf) {
    const nch = buf.numberOfChannels, sr = buf.sampleRate, n = buf.length, bytes = n * nch * 2;
    const dv = new DataView(new ArrayBuffer(44 + bytes));
    const str = (p, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(p + i, s.charCodeAt(i)); };
    str(0, "RIFF"); dv.setUint32(4, 36 + bytes, true); str(8, "WAVE"); str(12, "fmt ");
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, nch, true); dv.setUint32(24, sr, true);
    dv.setUint32(28, sr * nch * 2, true); dv.setUint16(32, nch * 2, true); dv.setUint16(34, 16, true); str(36, "data"); dv.setUint32(40, bytes, true);
    const ch = [...Array(nch)].map((_, c) => buf.getChannelData(c));
    let p = 44;
    for (let i = 0; i < n; i++) for (let c = 0; c < nch; c++) { const x = clamp(ch[c][i] + (Math.random() - Math.random()) / 65536, -1, 1); dv.setInt16(p, x < 0 ? x * 32768 : x * 32767, true); p += 2; }
    return new Blob([dv], { type: "audio/wav" });
  };
  /** 파일 내려받기 */
  GN.download = function (blob, name) {
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  };
  /** 버퍼의 최댓값과 실효값(dBFS) */
  GN.levels = function (buf) {
    let pk = 0, s = 0, n = 0;
    for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) { const x = Math.abs(d[i]); if (x > pk) pk = x; s += x * x; n++; } }
    return { peak: MB.db(pk), rms: MB.db(Math.sqrt(s / (n || 1))) };
  };
  /**
   * WAV 내보내기 버튼. getOpts()는 GN.render 옵션을 돌려준다.
   *   GN.wavButton("#btn", () => ({...}), {msg:"#msg", name:() => "lofi-123"})
   */
  GN.wavButton = function (btnSel, getOpts, o = {}) {
    const btn = $(btnSel), msg = o.msg ? $(o.msg) : null;
    if (!btn) return;
    btn.addEventListener("click", async () => {
      if (btn.disabled) return;
      const label = btn.textContent; btn.disabled = true; btn.textContent = "렌더링 중…";
      const t0 = performance.now();
      try {
        const opts = getOpts(); if (!opts) return;
        const buf = await GN.render(opts), blob = GN.wav(buf), lv = GN.levels(buf);
        GN.download(blob, (fnv(o.name) || "genbook-bgm") + ".wav");
        if (msg) msg.textContent = `${buf.duration.toFixed(1)}초 · ${(blob.size / 1048576).toFixed(1)} MB WAV(44.1 kHz · 16비트 · 스테레오)를 내려받았습니다. 최댓값 ${lv.peak.toFixed(1)} dBFS · 렌더 ${((performance.now() - t0) / 1000).toFixed(1)}초`;
      } catch (e) { console.error(e); if (msg) msg.textContent = "렌더링하지 못했습니다: " + e.message; }
      finally { btn.disabled = false; btn.textContent = label; }
    });
  };

  /* ==================================================================== 7. 생성기 */
  /** 박 위치의 무게: 마디 첫 박 1, 4/4의 셋째 박 0.8, 다른 박 0.6, 8분 엇박 0.38, 16분 0.2 */
  GN.metric = function (t, bpb = 4) {
    const e = 1e-6;
    if (Math.abs(t) < e) return 1;
    if (Math.abs(t - Math.round(t)) < e) { const b = Math.round(t); return (bpb === 4 && b === 2) || (bpb === 6 && b === 3) ? 0.8 : 0.6; }
    if (Math.abs(t * 2 - Math.round(t * 2)) < e) return 0.38;
    return 0.2;
  };
  const isStrong = (t, bpb) => GN.metric(t, bpb) >= 0.6;
  const velOfMetric = (w) => (w >= 1 ? 1 : w >= 0.8 ? 0.9 : w >= 0.6 ? 0.84 : w >= 0.38 ? 0.68 : 0.52);
  const R16 = (s) => s.trim().split(/\s+/).map(Number);

  /**
   * 장르별 드럼 확률 그리드(16칸 = 16분음표). 칸의 값이 그 칸에서 칠 확률이다. vel은 칸별 세기, minE는 그 악기가 들어오는 최소 에너지.
   */
  GN.DRUMS = {
    lofi: {
      name: "로파이 붐뱁", kit: "lofi", fill: "snare",
      rows: {
        kick:   R16("1 0 0 0  0 0 0 .3  .25 0 .85 0  0 0 .12 0"),
        snare:  R16("0 0 0 0  1 0 0 0  0 0 0 0  1 0 0 .12"),
        hat:    R16(".95 0 .8 0  .95 0 .8 0  .95 0 .8 0  .95 0 .8 .35"),
        rim:    R16("0 0 0 0  0 0 0 0  0 .15 0 0  0 0 0 0"),
        shaker: R16("0 .3 0 .3  0 .3 0 .3  0 .3 0 .3  0 .3 0 .3"),
      },
      vel: { kick: R16(".95 0 0 0 0 0 0 .6 .7 0 .85 0 0 0 .55 0"), snare: R16("0 0 0 0 .9 0 0 0 0 0 0 0 .9 0 0 .35"), hat: R16(".55 0 .4 0 .55 0 .4 0 .55 0 .4 0 .55 0 .4 .3") },
      minE: { shaker: 0.72, rim: 0.5 },
    },
    house: {
      name: "하우스(네 박 킥)", kit: "std", fill: "snare",
      rows: {
        kick:    R16("1 0 0 0  1 0 0 0  1 0 0 0  1 0 0 0"),
        clap:    R16("0 0 0 0  1 0 0 0  0 0 0 0  1 0 0 0"),
        openhat: R16("0 0 1 0  0 0 1 0  0 0 1 0  0 0 1 0"),
        hat:     R16(".6 .45 0 .45  .6 .45 0 .45  .6 .45 0 .45  .6 .45 0 .45"),
        rim:     R16("0 0 0 .2  0 0 0 0  0 0 0 .25  0 .15 0 0"),
      },
      vel: { hat: R16(".5 .32 0 .36 .5 .32 0 .36 .5 .32 0 .36 .5 .32 0 .36"), openhat: R16("0 0 .55 0 0 0 .55 0 0 0 .55 0 0 0 .55 0") },
      minE: { clap: 0.3, openhat: 0.4, hat: 0.55, rim: 0.75 },
    },
    synthwave: {
      name: "신스웨이브", kit: "std", fill: "toms",
      rows: {
        kick:    R16("1 0 0 0  0 0 0 0  1 0 .2 0  0 0 0 0"),
        snare:   R16("0 0 0 0  1 0 0 0  0 0 0 0  1 0 0 0"),
        hat:     R16(".95 0 .95 0  .95 0 .95 0  .95 0 .95 0  .95 0 .95 0"),
        openhat: R16("0 0 0 0  0 0 0 0  0 0 0 0  0 0 .35 0"),
      },
      vel: { hat: R16(".5 0 .38 0 .5 0 .38 0 .5 0 .38 0 .5 0 .38 0") },
      minE: { hat: 0.45, openhat: 0.6 },
    },
    chip: {
      name: "칩튠(잡음 채널)", kit: "chip", fill: "chip",
      rows: {
        kick:  R16("1 0 0 0  0 0 0 0  1 0 .35 0  0 0 0 0"),
        snare: R16("0 0 0 0  1 0 0 0  0 0 0 0  1 0 0 .3"),
        hat:   R16("1 0 .8 0  1 0 .8 0  1 0 .8 0  1 0 .8 0"),
      },
      vel: { hat: R16(".6 0 .42 0 .6 0 .42 0 .6 0 .42 0 .6 0 .42 0") },
      minE: { hat: 0.4 },
    },
    bossa: {
      name: "보사노바", kit: "std", fill: "snare",
      rows: {
        kick:   R16("1 0 0 .8  1 0 0 .8  1 0 0 .8  1 0 0 .8"),
        rim:    R16("1 0 0 1  0 0 1 0  0 0 1 0  0 1 0 0"),
        shaker: R16(".9 .6 .9 .6  .9 .6 .9 .6  .9 .6 .9 .6  .9 .6 .9 .6"),
      },
      vel: { kick: R16(".7 0 0 .45 .6 0 0 .45 .7 0 0 .45 .6 0 0 .45"), shaker: R16(".45 .25 .35 .25 .45 .25 .35 .25 .45 .25 .35 .25 .45 .25 .35 .25") },
      minE: { shaker: 0.35 },
    },
    halftime: {
      name: "하프타임", kit: "808", fill: "snare",
      rows: {
        kick:  R16("1 0 0 0  0 0 0 .4  0 0 .7 0  0 0 0 0"),
        snare: R16("0 0 0 0  0 0 0 0  1 0 0 0  0 0 0 0"),
        hat:   R16(".9 0 .9 0  .9 0 .9 .4  .9 0 .9 0  .9 .5 .9 .5"),
      },
      vel: { hat: R16(".45 0 .32 0 .45 0 .32 .25 .45 0 .32 0 .45 .25 .32 .25") },
      minE: { hat: 0.35 },
    },
  };
  const FILL_MUTE = ["snare", "hat", "openhat", "rim", "clap", "shaker"];
  function fillEvents(type, r, from, steps, sb, E, kit) {
    const out = [], n = steps - from;
    for (let i = from; i < steps; i++) {
      const k = n > 1 ? (i - from) / (n - 1) : 1, t = i * sb;
      if (type === "toms") { const nm = k < 0.34 ? "tomH" : k < 0.67 ? "tomM" : "tomL"; if (i % 2 === 0 || r.chance(0.55)) out.push({ t, drum: nm, vel: 0.5 + 0.4 * k, kit, fill: true }); }
      else if (type === "chip") out.push({ t, drum: i % 4 === 3 ? "kick" : "snare", vel: 0.4 + 0.5 * k, kit, fill: true });
      else if (r.chance(0.82)) out.push({ t, drum: "snare", vel: 0.28 + 0.6 * k, kit, fill: true });
    }
    return out;
  }
  /**
   * 드럼 한 마디. GN.drumBar(style, r, {energy, bpb, kit, density, fill, fillBeats, fillType, crash, mute:[이름…]}) → 사건
   * 확률 1인 칸은 늘 친다. 나머지 칸의 확률은 에너지가 클수록 커진다(고스트 노트가 늘어난다).
   */
  GN.drumBar = function (style, r, o = {}) {
    const S = typeof style === "string" ? GN.DRUMS[style] || GN.DRUMS.lofi : style;
    const E = o.energy != null ? o.energy : 0.7, bpb = o.bpb || 4, steps = (S.rows.kick || Object.values(S.rows)[0]).length, sb = bpb / steps, kit = o.kit || S.kit || "std";
    const fillFrom = o.fill ? Math.max(0, steps - Math.round((o.fillBeats || 1) / sb)) : steps;
    const dens = o.density != null ? o.density : 1, evs = [];
    Object.entries(S.rows).forEach(([name, row]) => {
      if (E < ((S.minE && S.minE[name]) || 0) || (o.mute && o.mute.includes(name))) return;
      row.forEach((p, i) => {
        if (!p || (i >= fillFrom && FILL_MUTE.includes(name))) return;
        const q = p >= 0.999 ? 1 : clamp(p * (0.3 + 1.25 * E) * dens, 0, 1);
        if (!r.chance(q)) return;
        const v0 = S.vel && S.vel[name] ? S.vel[name][i] || 0.5 : velOfMetric(GN.metric(i * sb, bpb));
        evs.push({ t: i * sb, drum: name, vel: clamp(v0 * (0.72 + 0.32 * E) * (0.92 + 0.16 * r()), 0.05, 1), kit });
      });
    });
    if (o.fill) evs.push(...fillEvents(o.fillType || S.fill || "snare", r, fillFrom, steps, sb, E, kit));
    if (o.crash) evs.push({ t: 0, drum: "crash", vel: 0.5 + 0.3 * E, kit, crash: true });
    return evs;
  };

  GN.BASS_STYLES = { whole: "온음표 근음", drone: "지속음(드론)", lofi: "로파이(근음 + 미리 당긴 다음 근음)", root8: "8분음 근음", octave: "옥타브 튀기기", offbeat: "엇박(하우스)", walk: "워킹(반음 접근)", bounce: "칩 바운스" };
  /**
   * 베이스 한 마디. GN.bassBar(style, chord, next, r, {bpb, oct, energy, span, spanPos}) → 음 사건
   * span = 화음이 이어지는 마디 수, spanPos = 그중 몇 번째 마디(드론은 첫 마디에만 길게).
   */
  GN.bassBar = function (style, chord, next, r, o = {}) {
    const bpb = o.bpb || 4, E = o.energy != null ? o.energy : 0.7, oct = o.oct != null ? o.oct : 2;
    let R = 12 * (oct + 1) + chord.bass; while (R < 28) R += 12;
    const fifth = R + (chord.fifth || 7), third = R + (chord.third || 4), octv = R + 12;
    let N = next ? 12 * (oct + 1) + next.bass : R; while (N - R > 6) N -= 12; while (R - N > 6) N += 12; while (N < 28) N += 12;
    const ev = (t, d, m, v = 0.8) => ({ t, d, m, vel: clamp(v * (0.8 + 0.25 * E), 0.05, 1) });
    const out = [], span = o.span || 1, sp = o.spanPos || 0;
    switch (style) {
      case "drone": if (sp === 0) out.push(ev(0, bpb * span * 0.99, R, 0.7)); break;
      case "lofi":
        out.push(ev(0, 1.4, R, 0.85));
        if (r.chance(0.3 + 0.4 * E)) out.push(ev(1.5, 0.45, r.chance(0.65) ? R : octv, 0.58));
        if (next && next !== chord && r.chance(0.45)) out.push(ev(bpb - 0.5, 0.5, N, 0.7));
        else out.push(ev(2, 1.4, r.chance(0.55) ? fifth : R, 0.7));
        break;
      case "root8": for (let i = 0; i < bpb * 2; i++) out.push(ev(i / 2, 0.42, R, i % 2 ? 0.6 : 0.85)); break;
      case "octave": for (let i = 0; i < bpb * 2; i++) out.push(ev(i / 2, 0.4, i % 2 ? octv : R, i % 2 ? 0.6 : 0.86)); break;
      case "offbeat":
        for (let i = 0; i < bpb; i++) out.push(ev(i + 0.5, 0.36, i === bpb - 1 && r.chance(0.25) ? fifth : R, 0.82));
        if (E > 0.7 && r.chance(0.5)) out.push(ev(bpb - 0.25, 0.2, octv, 0.5));
        break;
      case "walk": {
        const b = r.chance(0.5) ? third : fifth, c = r.chance(0.5) ? fifth : octv - 2;
        const d = Math.abs(N + 1 - c) < Math.abs(N - 1 - c) ? N + 1 : N - 1;
        [R, b, c, d].forEach((m, i) => out.push(ev(i, 0.9, m, i ? 0.72 : 0.86)));
        break;
      }
      case "bounce": { const seq = [R, octv, R, octv, fifth, fifth + 12, R, octv]; for (let i = 0; i < bpb * 2; i++) out.push(ev(i / 2, 0.45, seq[i % seq.length], i % 2 ? 0.7 : 0.85)); break; }
      default: out.push(ev(0, bpb * 0.96, R));
    }
    return out;
  };

  GN.COMP_STYLES = { pad: "길게 누르기(패드)", half: "2분음표", lofi: "로파이 건반", stabs: "엇박 스탭", pulse8: "8분음 펄스", arpUp: "아르페지오 ↑", arpDown: "아르페지오 ↓", arpUpDown: "아르페지오 ↑↓", arpRandom: "아르페지오(무작위)", alberti: "알베르티 베이스", ballad: "펼침화음(발라드)", strum: "스트럼", chipArp: "칩 아르페지오(32분음)" };
  /**
   * 반주 한 마디. GN.compBar(style, chord, voicing(MIDI 배열), r, {bpb, energy, span, spanPos, range, rate}) → 음 사건
   */
  GN.compBar = function (style, chord, V, r, o = {}) {
    const bpb = o.bpb || 4, E = o.energy != null ? o.energy : 0.7, span = o.span || 1, sp = o.spanPos || 0;
    const out = [], vel = (x) => clamp(x * (0.8 + 0.3 * E), 0.05, 1);
    const hit = (t, d, v, strum = 0, notes = V) => notes.forEach((m, i) => out.push({ t: Math.max(0, t + i * strum), d, m, vel: vel(v) }));
    switch (style) {
      case "pad": if (sp === 0) hit(0, bpb * span * 0.98, 0.6); break;
      case "half": hit(0, bpb / 2 * 0.95, 0.6); hit(bpb / 2, bpb / 2 * 0.95, 0.5); break;
      case "lofi":
        hit(0, r.chance(0.5) ? 1.8 : 2.6, 0.62, 0.025);
        if (r.chance(0.45 + 0.3 * E)) hit(r.pick([1.5, 2.5, 3]), 0.9, 0.5, 0.02);
        else if (r.chance(0.3)) hit(bpb - 0.5, 0.5, 0.45, 0.015);
        break;
      case "stabs": for (let i = 0; i < bpb; i++) if (r.chance(i === 0 ? 0.95 : 0.6 + 0.3 * E)) hit(i + 0.5, 0.3, 0.62); break;
      case "pulse8": for (let i = 0; i < bpb * 2; i++) hit(i / 2, 0.4, i % 2 ? 0.42 : 0.55); break;
      case "arpUp": case "arpDown": case "arpUpDown": case "arpRandom": {
        const rate = o.rate || 0.25, n = Math.round(bpb / rate), top = o.range ? o.range[1] + 12 : 96;
        let pool = V.concat(V.map((m) => m + 12)).filter((m) => m <= top);
        if (style === "arpDown") pool = pool.slice().reverse();
        if (style === "arpUpDown") pool = pool.concat(pool.slice(1, -1).reverse());
        for (let i = 0; i < n; i++) {
          if (E < 0.55 && i % 2) continue;
          out.push({ t: i * rate, d: rate * 0.9, m: style === "arpRandom" ? r.pick(pool) : pool[i % pool.length], vel: vel(i % 4 === 0 ? 0.62 : 0.47) });
        }
        break;
      }
      case "chipArp": { const tri = V.slice(0, 3), rate = 0.125; for (let i = 0; i < Math.round(bpb / rate); i++) out.push({ t: i * rate, d: rate, m: tri[i % tri.length], vel: vel(0.5), legato: 1 }); break; }
      case "alberti": { const seq = [V[0], V[V.length - 1], V[1] != null ? V[1] : V[0] + 7, V[V.length - 1]]; for (let i = 0; i < bpb * 2; i++) out.push({ t: i / 2, d: 0.9, m: seq[i % 4], vel: vel(i % 4 === 0 ? 0.55 : 0.42) }); break; }
      case "ballad": {
        const lo = o.range ? o.range[0] : 40; let b = lo; while (mod(b, 12) !== chord.bass) b++;
        const f = b + (chord.fifth || 7), oc = b + 12, te = b + 12 + (chord.third || 4), sv = chord.seventh ? b + 12 + chord.seventh : oc + 7;
        const seq = [b, f, oc, te, sv, te, oc, f];
        for (let i = 0; i < bpb * 2; i++) out.push({ t: i / 2, d: Math.max(1, bpb - i / 2) * 0.98, m: seq[i % seq.length], vel: vel(i === 0 ? 0.62 : i % 2 ? 0.38 : 0.46) });
        break;
      }
      case "strum": [0, 1.5, 2.5, 3].forEach((t, i) => { if (i === 0 || r.chance(0.7)) hit(t, i ? 0.9 : 1.4, i ? 0.48 : 0.6, i % 2 ? 0.012 : 0.02); }); break;
      default: hit(0, bpb * 0.95, 0.55);
    }
    return out;
  };

  /* -------------------------------------------------------------- motif & melody */
  GN.motif = {
    /**
     * 한 마디짜리 동기: 리듬(박 위치·길이) + 윤곽(음계 도수 걸음). 센 박일수록 음이 놓일 확률이 크다.
     *   GN.motif.make(r, {bpb, density(0–1), grid(0.5=8분), rest(쉼 확률)}) → {rhythm:[{t,d}], steps:[0, ±1…], bpb, grid}
     */
    make(r, o = {}) {
      const bpb = o.bpb || 4, grid = o.grid || 0.5, density = o.density != null ? o.density : 0.5, slots = Math.round(bpb / grid);
      const on = [];
      for (let i = 0; i < slots; i++) {
        const t = i * grid, w = GN.metric(t, bpb);
        const p = i === 0 ? 0.92 : clamp(density * (0.3 + w) * 1.3, 0.02, 0.97);
        if (r.chance(p)) on.push(t);
      }
      if (!on.length) on.push(0);
      const rhythm = on.map((t, i) => { const nx = i + 1 < on.length ? on[i + 1] : bpb; let d = nx - t; if (d > grid + 1e-6 && r.chance(o.rest != null ? o.rest : 0.15)) d = Math.max(grid, d / 2); return { t, d }; });
      const steps = []; let last = 0;
      rhythm.forEach((_, i) => {
        if (i === 0) { steps.push(0); return; }
        let s;
        if (Math.abs(last) >= 3) s = -Math.sign(last) * r.int(1, 2); // 도약 뒤에는 반대 방향으로 걸음
        else { const u = r(); s = u < 0.16 ? 0 : u < 0.72 ? (r.chance(0.5) ? 1 : -1) : u < 0.9 ? (r.chance(0.5) ? 2 : -2) : (r.chance(0.5) ? 1 : -1) * r.int(3, 4); }
        steps.push(s); last = s;
      });
      return { rhythm, steps, bpb, grid };
    },
    /**
     * 동기를 화음 위에 실현: anchor 근처의 화음음에서 시작해 걸음대로 가고, 센 박의 음은 가까운 화음음으로 당긴다.
     *   GN.motif.realize(M, chord, key, {anchor, range, invert, vel}) → [{t,d,m,vel,ct,strong}]
     */
    realize(M, chord, key, o = {}) {
      const lo = o.range ? o.range[0] : 60, hi = o.range ? o.range[1] : 81, ct = new Set(chord.pcs);
      let a = Math.round(o.anchor != null ? o.anchor : (lo + hi) / 2);
      for (let k = 0; k < 7; k++) { if (ct.has(mod(a + k, 12)) && key.has(a + k)) { a += k; break; } if (ct.has(mod(a - k, 12)) && key.has(a - k)) { a -= k; break; } }
      let idx = key.index(a);
      const out = [];
      M.rhythm.forEach((n, i) => {
        if (i > 0) idx += M.steps[i] * (o.invert ? -1 : 1);
        let m = key.fromIndex(idx);
        const strong = isStrong(n.t, M.bpb);
        if (strong && !ct.has(mod(m, 12))) for (const d of [1, -1, 2, -2]) { const mm = key.fromIndex(idx + d); if (ct.has(mod(mm, 12))) { idx += d; m = mm; break; } }
        while (m > hi) { idx -= key.n; m = key.fromIndex(idx); }
        while (m < lo) { idx += key.n; m = key.fromIndex(idx); }
        out.push({ t: n.t, d: n.d, m, vel: clamp((strong ? 0.78 : 0.64) * (o.vel || 1), 0.05, 1), ct: ct.has(mod(m, 12)), strong });
      });
      return out;
    },
    /**
     * 동기 변형(음표 배열에 적용). op: "transpose"(도수 k칸) "invert"(첫 음 기준 거울) "retrograde"(시간을 거꾸로) "augment"(2배) "diminish"(½) "sequence"(k칸씩 times번)
     */
    transform(notes, op, o = {}) {
      const K = o.key || GN.key(0), L = o.length || Math.ceil(GN.length(notes) - 1e-9), k = o.k != null ? o.k : 1;
      const cp = (n, p) => Object.assign({}, n, p);
      switch (op) {
        case "transpose": return notes.map((n) => cp(n, { m: K.step(n.m, k) }));
        case "invert": { const i0 = K.index(notes[0].m); return notes.map((n) => cp(n, { m: K.fromIndex(2 * i0 - K.index(n.m)) })); }
        case "retrograde": return notes.map((n) => cp(n, { t: L - (n.t + n.d) })).sort((a, b) => a.t - b.t);
        case "augment": return notes.map((n) => cp(n, { t: n.t * 2, d: n.d * 2 }));
        case "diminish": return notes.map((n) => cp(n, { t: n.t / 2, d: n.d / 2 }));
        case "sequence": { const out = []; for (let j = 0; j < (o.times || 3); j++) notes.forEach((n) => out.push(cp(n, { t: n.t + j * L, m: K.step(n.m, j * k) }))); return out; }
        default: return notes.map((n) => cp(n, {}));
      }
    },
  };
  /**
   * 화음을 따라가는 선율(가중치 방식). 후보 음마다 무게 = 조성 위계 × (센 박이면 화음음 가산) × 걸음 크기 × 윤곽 × 음역 가장자리.
   *   GN.melody({key, chords:[화음…](마디마다), bars, bpb, r, density, grid, chordTone(0–1), leap(0–1), range, contour(t01)→0–1,
   *              T(온도), reversal(도약 뒤 반대로, 기본 true), cadence(마지막 음을 으뜸음으로)}) → [{t,d,m,vel,ct,strong,p}]
   */
  GN.melody = function (o = {}) {
    const key = o.key || GN.key(0), bpb = o.bpb || 4, chords = o.chords || [GN.roman("I", key)], bars = o.bars || chords.length;
    const r = o.r || GN.rng(o.seed || 1), grid = o.grid || 0.5, dens = o.density != null ? o.density : 0.55;
    const lo = (o.range || [60, 81])[0], hi = (o.range || [60, 81])[1], ctw = o.chordTone != null ? o.chordTone : 0.7, leap = o.leap != null ? o.leap : 0.25, T = o.T != null ? o.T : 1;
    const prof = key.n === 7 ? (key.minorish ? GN.TONAL.minor : GN.TONAL.major) : null;
    const cand = []; for (let m = lo; m <= hi; m++) if (key.has(m)) cand.push(m);
    let prev = o.start != null ? o.start : key.snap((lo + hi) / 2), lastIv = 0;
    const out = [];
    for (let b = 0; b < bars; b++) {
      const ch = chords[b % chords.length], slots = Math.round(bpb / grid), on = [];
      for (let i = 0; i < slots; i++) { const t = i * grid; if (i === 0 ? r.chance(o.rest != null ? 1 - o.rest : 0.94) : r.chance(clamp(dens * (0.3 + GN.metric(t, bpb)) * 1.3, 0.02, 0.97))) on.push(t); }
      on.forEach((t, i) => {
        const d = (i + 1 < on.length ? on[i + 1] : bpb) - t, strong = isStrong(t, bpb);
        const w = cand.map((m) => {
          const dg = key.degOf(m); let x = prof && dg >= 0 ? prof[dg] / 6.35 : 0.6;
          const isCT = ch.pcs.includes(mod(m, 12));
          if (isCT) x *= 1 + (strong ? 7 : 2) * ctw; else if (strong) x *= 1 - 0.75 * ctw;
          const st = Math.abs(key.index(m) - key.index(prev));
          x *= st === 0 ? 0.3 : st === 1 ? 1 : st === 2 ? 0.6 : st <= 4 ? 0.1 + 0.6 * leap : 0.02 + 0.3 * leap;
          if (o.reversal !== false && Math.abs(lastIv) >= 3 && Math.sign(m - prev) === Math.sign(lastIv)) x *= 0.25;
          if (o.contour) { const tg = lo + (hi - lo) * clamp(o.contour((b * bpb + t) / (bars * bpb)), 0, 1); x *= Math.exp(-Math.pow((m - tg) / 4.5, 2)); }
          if (Math.min(m - lo, hi - m) < 2) x *= 0.6;
          return x;
        });
        const p = GN.temper(GN.normalize(w), T), j = GN.sample(p, r), m = cand[j];
        out.push({ t: b * bpb + t, d, m, vel: strong ? 0.76 : 0.62, ct: ch.pcs.includes(mod(m, 12)), strong, p: p[j] });
        lastIv = key.index(m) - key.index(prev); prev = m;
      });
    }
    if (o.cadence && out.length) {
      const last = out[out.length - 1], tonics = cand.filter((m) => mod(m, 12) === key.root);
      if (tonics.length) last.m = tonics.reduce((a, c) => (Math.abs(c - last.m) < Math.abs(a - last.m) ? c : a));
      last.d = Math.max(last.d, bpb * bars - last.t); last.ct = true;
    }
    return out;
  };

  /* ==================================================================== 8. BGM 엔진: 장르 레시피 → 밴드 */
  GN.ROLES = {
    drums:   { name: "드럼", color: "gn-drum" },
    bass:    { name: "베이스", color: "gn-bass" },
    comp:    { name: "반주", color: "gn-comp" },
    pad:     { name: "패드", color: "gn-pad" },
    arp:     { name: "아르페지오", color: "gn-arp" },
    melody:  { name: "선율", color: "gn-mel" },
    texture: { name: "소리 풍경", color: "gn-tex" },
    fx:      { name: "효과", color: "gn-fx" },
  };
  GN.color = (role) => MB.color((GN.ROLES[role] || GN.ROLES.melody).color) || MB.color("accent");
  /** 곡 형식: [이름, 마디 수, 에너지] */
  GN.FORMS = {
    loop:  { name: "끝없는 루프", sections: null },
    tiny:  { name: "16마디 맛보기", sections: [["A", 8, 0.55], ["B", 8, 0.85]] },
    short: { name: "짧은 곡(32마디)", sections: [["인트로", 4, 0.3], ["A", 8, 0.6], ["B", 8, 0.9], ["A′", 8, 0.65], ["아웃트로", 4, 0.22]] },
    long:  { name: "긴 곡(52마디)", sections: [["인트로", 8, 0.25], ["A", 8, 0.55], ["B", 8, 0.8], ["브레이크", 4, 0.35], ["B′", 8, 0.95], ["A′", 8, 0.6], ["아웃트로", 8, 0.2]] },
  };
  /**
   * 장르 레시피: 템포·스윙·선법·진행 습관·악기 편성(트랙)·드럼 그리드·효과의 묶음.
   * 트랙: {id, role, name, inst, style, range, voicing, on(이 에너지부터 연주), gain, pan, rev, dly, duck, density, grid, oct, kind, level, opts}
   */
  GN.GENRES = {
    lofi: {
      name: "로파이 힙합", en: "Lo-fi hip hop", desc: "느긋한 템포, 흔들리는 16분음표(스윙), 7화음 건반, 먹먹한 고역, LP 잡음.",
      bpm: [72, 86], gain: 0.7, swing: 0.6, swingUnit: 0.25, modes: ["major"], roots: [0, 2, 3, 5, 7, 9, 10], progs: ["lofi", "lofi2", "royal", "jazzy"], chordBars: 1, kit: "lofi",
      fx: { reverb: { time: 1.6, mix: 0.2, damp: 0.6, pre: 0.012 }, delay: { beats: 0.75, fb: 0.28, mix: 0.12, lp: 2600 }, lofi: { wobble: 0.8, drive: 0.25, lp: 5200, hp: 55 } },
      tracks: [
        { id: "drums", role: "drums", name: "드럼", style: "lofi", on: 0.3, gain: 0.62, rev: 0.05 },
        { id: "bass", role: "bass", name: "베이스", inst: "sub", style: "lofi", oct: 2, on: 0.18, gain: 0.72, rev: 0 },
        { id: "keys", role: "comp", name: "건반", inst: "ep", style: "lofi", range: [53, 74], voicing: "close", on: 0, gain: 0.72, rev: 0.3, opts: { trem: { rate: 4.2, depth: 0.22 } } },
        { id: "mel", role: "melody", name: "선율", inst: "kalimba", range: [67, 86], density: 0.42, grid: 0.5, on: 0.5, gain: 0.55, rev: 0.32, dly: 0.28 },
        { id: "tex", role: "texture", name: "LP 잡음", kind: "vinyl", level: 0.42, on: 0, gain: 1, rev: 0 },
      ],
    },
    ambient: {
      name: "앰비언트", en: "Ambient", desc: "느리고 넓은 패드, 길게 남는 잔향, 드문드문 떨어지는 종소리, 바람.",
      bpm: [56, 66], gain: 1.17, swing: 0.5, swingUnit: 0.5, modes: ["lydian", "major"], roots: [0, 2, 4, 5, 7, 9], progs: { lydian: ["lydian"], major: ["float", "canon"] }, chordBars: 2, kit: "std",
      fx: { reverb: { time: 5.5, mix: 0.42, damp: 0.45, pre: 0.03 }, delay: { beats: 1.5, fb: 0.45, mix: 0.2, lp: 3000 }, lofi: {} },
      tracks: [
        { id: "pad", role: "pad", name: "패드", inst: "warmPad", style: "pad", range: [50, 71], voicing: "spread", on: 0, gain: 0.7, rev: 0.5 },
        { id: "glass", role: "pad", name: "유리 패드", inst: "glassPad", style: "pad", range: [64, 84], voicing: "open", on: 0.45, gain: 0.34, rev: 0.6 },
        { id: "bass", role: "bass", name: "저음", inst: "sub", style: "drone", oct: 2, on: 0.2, gain: 0.48, rev: 0.1 },
        { id: "bell", role: "melody", name: "종소리", inst: "bell", style: "sparse", range: [72, 91], density: 0.16, on: 0.3, gain: 0.3, rev: 0.7, dly: 0.45 },
        { id: "tex", role: "texture", name: "바람", kind: "wind", level: 0.4, on: 0, rev: 0 },
      ],
    },
    synthwave: {
      name: "신스웨이브", en: "Synthwave", desc: "1980년대 신시사이저 팝의 기억: 단조, 옥타브로 튀는 베이스, 잔향 큰 스네어, 톱니파 리드.",
      bpm: [96, 110], gain: 1.15, swing: 0.5, swingUnit: 0.25, modes: ["minor"], roots: [9, 4, 2, 7, 0, 5], progs: ["epic", "nightdrive", "sad"], chordBars: 1, kit: "std",
      fx: { reverb: { time: 2.4, mix: 0.22, damp: 0.4 }, delay: { beats: 0.75, fb: 0.35, mix: 0.16, lp: 3200 }, lofi: { drive: 0.15 } },
      tracks: [
        { id: "drums", role: "drums", name: "드럼", style: "synthwave", on: 0.3, gain: 0.58, rev: 0.28 },
        { id: "bass", role: "bass", name: "베이스", inst: "synthBass", style: "octave", oct: 2, on: 0.2, gain: 0.55, rev: 0.02 },
        { id: "pad", role: "pad", name: "패드", inst: "warmPad", style: "pad", range: [55, 74], voicing: "close", on: 0, gain: 0.58, rev: 0.4 },
        { id: "arp", role: "arp", name: "아르페지오", inst: "synthPluck", style: "arpUp", rate: 0.25, range: [60, 82], voicing: "close", on: 0.5, gain: 0.42, rev: 0.25, dly: 0.3 },
        { id: "lead", role: "melody", name: "리드", inst: "sawLead", range: [64, 83], density: 0.48, grid: 0.5, on: 0.7, gain: 0.5, rev: 0.3, dly: 0.25 },
      ],
    },
    chiptune: {
      name: "칩튠", en: "Chiptune", desc: "옛 게임기의 네 채널: 펄스파 둘, 계단 삼각파, 1비트 잡음. 빠른 아르페지오로 화음을 흉내 낸다.",
      bpm: [136, 152], gain: 1.02, swing: 0.5, swingUnit: 0.25, modes: ["major", "minor"], roots: [0, 7, 2, 5, 9], progs: { major: ["chip", "pop", "fifties"], minor: ["epic", "andalusian"] }, chordBars: 1, kit: "chip",
      fx: { reverb: { time: 0.7, mix: 0.05 }, delay: { mix: 0 }, lofi: {} },
      tracks: [
        { id: "noise", role: "drums", name: "잡음 채널", style: "chip", kit: "chip", on: 0.3, gain: 0.55, rev: 0 },
        { id: "tri", role: "bass", name: "삼각파 채널", inst: "chipTri", style: "bounce", oct: 3, on: 0, gain: 0.6, rev: 0 },
        { id: "pulse2", role: "comp", name: "펄스 2", inst: "pulse12", style: "chipArp", range: [60, 79], voicing: "triad", on: 0.25, gain: 0.3, rev: 0 },
        { id: "pulse1", role: "melody", name: "펄스 1", inst: "pulse25", range: [67, 88], density: 0.62, grid: 0.25, on: 0.35, gain: 0.42, rev: 0.04 },
      ],
    },
    house: {
      name: "하우스", en: "House", desc: "박마다 쿵 하는 킥, 엇박의 하이햇, 킥에 맞춰 숨 쉬는 패드와 베이스(사이드체인 펌핑).",
      bpm: [120, 125], gain: 1.04, swing: 0.53, swingUnit: 0.25, modes: ["minor", "dorian"], roots: [9, 2, 7, 5, 0], progs: { minor: ["house", "nightdrive"], dorian: ["dorianVamp"] }, chordBars: 1, kit: "std", pump: 0.55,
      fx: { reverb: { time: 1.8, mix: 0.16 }, delay: { beats: 0.75, fb: 0.3, mix: 0.12 }, lofi: {} },
      tracks: [
        { id: "drums", role: "drums", name: "드럼", style: "house", on: 0.15, gain: 0.58, rev: 0.05 },
        { id: "bass", role: "bass", name: "베이스", inst: "synthBass", style: "offbeat", oct: 2, on: 0.3, gain: 0.52, rev: 0, duck: true },
        { id: "stab", role: "comp", name: "코드 스탭", inst: "stab", style: "stabs", range: [57, 76], voicing: "close", on: 0.45, gain: 0.55, rev: 0.25, dly: 0.2, duck: true },
        { id: "pad", role: "pad", name: "패드", inst: "warmPad", style: "pad", range: [52, 72], voicing: "open", on: 0, gain: 0.45, rev: 0.35, duck: true },
        { id: "lead", role: "melody", name: "플럭 선율", inst: "synthPluck", range: [67, 84], density: 0.42, grid: 0.25, on: 0.75, gain: 0.38, rev: 0.3, dly: 0.3 },
      ],
    },
    piano: {
      name: "피아노 BGM", en: "Piano BGM", desc: "브이로그·카페에 어울리는 잔잔한 피아노: 펼친 화음의 왼손, 노래하는 오른손, 옅은 현.",
      bpm: [68, 84], gain: 1.19, swing: 0.5, swingUnit: 0.5, modes: ["major"], roots: [0, 7, 2, 5, 9, 3], progs: ["canon", "sensitive", "pop", "royal", "fifties"], chordBars: 1, kit: "std",
      fx: { reverb: { time: 2.2, mix: 0.24, damp: 0.5 }, delay: { mix: 0 }, lofi: {} },
      tracks: [
        { id: "lh", role: "comp", name: "왼손", inst: "piano", style: "ballad", range: [40, 64], voicing: "spread", on: 0, gain: 0.8, rev: 0.25 },
        { id: "rh", role: "melody", name: "오른손", inst: "piano", range: [67, 86], density: 0.5, grid: 0.5, on: 0.25, gain: 0.8, rev: 0.25 },
        { id: "str", role: "pad", name: "현", inst: "strings", style: "pad", range: [55, 72], voicing: "close", on: 0.55, gain: 0.26, rev: 0.4 },
      ],
    },
  };
  GN.GENRE_KEYS = Object.keys(GN.GENRES);

  /**
   * 밴드: 레시피 + 시드 → 마디마다 사건을 짓는 결정적 함수. 같은 (시드, 설정, 마디)는 언제나 같은 음을 낸다.
   *   const B = GN.band("lofi", {seed, root, mode, prog(키 또는 로마 숫자 배열), bpm, swing, form("short"…|배열|null), energy(수 또는 fn(bar)), layers:{트랙: false}, tracks(덮어쓰기),
   *                             transitions(false면 구간 전환의 필인·라이저·크래시를 끈다), fills(false면 4마디마다의 필인을 끈다)})
   *   B.bar(bar, info) → 사건 · B.chordAt(bar) · B.sectionAt(bar) · B.energyAt(bar) · B.length(형식이 없으면 Infinity)
   *   B.busOpts() · B.trackOpts() · B.describe() · B.events(from, n)(정적 그림용, 절대 박)
   */
  GN.band = function (genre = "lofi", o = {}) {
    const gk = typeof genre === "string" ? genre : genre.key || "custom";
    const G = typeof genre === "string" ? GN.GENRES[genre] || GN.GENRES.lofi : genre;
    const P = Object.assign({ seed: 1 }, o);
    const r0 = GN.rng(P.seed).fork("setup:" + gk);
    // 시드에서 뽑는 순서를 늘 같게 한다: 조를 직접 정해도 템포·진행의 추첨은 바뀌지 않는다
    const dMode = r0.pick(G.modes), dRoot = r0.pick(G.roots), dU = r0(), dBpm = r0();
    const mode = P.mode || dMode;
    const root = P.root != null ? mod(P.root, 12) : dRoot;
    const key = GN.key(root, mode);
    const plist = Array.isArray(G.progs) ? G.progs : G.progs[mode] || Object.values(G.progs)[0];
    const progKey = P.prog || plist[Math.floor(dU * plist.length)];
    const romans = Array.isArray(progKey) ? progKey : (GN.PROGS[progKey] || GN.PROGS.pop).seq;
    const chords = romans.map((s) => GN.parseChord(s, key)).filter(Boolean);
    const bpm = P.bpm || (G.bpm[0] >= G.bpm[1] ? G.bpm[0] : Math.min(G.bpm[1], Math.floor(G.bpm[0] + (G.bpm[1] + 1 - G.bpm[0]) * dBpm)));
    const chordBars = P.chordBars || G.chordBars || 1, bpb = G.bpb || 4, cycle = chords.length * chordBars;
    const formSrc = P.form == null ? null : typeof P.form === "string" ? (GN.FORMS[P.form] || {}).sections : P.form;
    let secs = null, length = Infinity;
    if (formSrc) { let s = 0; secs = formSrc.map(([name, len, energy], i) => { const x = { name, start: s, len, energy, index: i }; s += len; return x; }); length = s; }
    const tracks = (P.tracks || G.tracks).map((T) => Object.assign({ name: (GN.ROLES[T.role] || {}).name }, T, (P.trackPatch && P.trackPatch[T.id]) || {}));
    const voicings = {};
    tracks.forEach((T) => {
      if (!["comp", "pad", "arp"].includes(T.role)) return;
      const vs = [];
      chords.forEach((c, i) => vs.push(GN.voice(c, { range: T.range || [55, 76], style: T.voicing || "close", prev: i ? vs[i - 1] : null })));
      if (vs.length > 1 && (T.voicing || "close") !== "spread") vs[0] = GN.voice(chords[0], { range: T.range || [55, 76], style: T.voicing || "close", prev: vs[vs.length - 1] });
      voicings[T.id] = vs;
    });
    const held = [];
    const B = {
      genre: gk, recipe: G, name: G.name, params: P, seed: P.seed, key, mode, root, progKey, romans, chords, bpm, bpb,
      swing: P.swing != null ? P.swing : G.swing, swingUnit: G.swingUnit || 0.5, chordBars, cycle, form: secs, length, tracks, voicings, kit: G.kit, held,
    };
    B.chordIndex = (bar) => Math.floor(mod(bar, cycle) / chordBars);
    B.chordAt = (bar) => chords[B.chordIndex(bar)];
    B.sectionAt = (bar) => { if (!secs) return null; for (const s of secs) if (bar >= s.start && bar < s.start + s.len) return s; return secs[secs.length - 1]; };
    B.energyAt = (bar) => {
      const s = B.sectionAt(bar);
      const e = s ? s.energy : typeof P.energy === "function" ? P.energy(bar) : P.energy != null ? P.energy : 0.7;
      return clamp(e, 0, 1);
    };
    B.isOn = (T, bar) => !(P.layers && P.layers[T.id] === false) && B.energyAt(bar) >= (T.on || 0) - 1e-9;
    function melodyBar(T, C) {
      const { bar, E, chord, r } = C, range = T.range || [67, 84];
      if (T.style === "sparse") {
        const out = [], n = r.chance(0.3 + 0.45 * E) ? (r.chance(0.3) ? 2 : 1) : 0, pent = [0, 2, 4, 7, 9].map((x) => mod(key.root + (key.minorish ? x + 9 : x), 12));
        const pool = []; for (let m = range[0]; m <= range[1]; m++) if (key.has(m) && (pent.includes(mod(m, 12)) || chord.pcs.includes(mod(m, 12)))) pool.push(m);
        let t = r.pick([0, 0.5, 1, 1.5]);
        for (let i = 0; i < n && t < bpb; i++) { out.push({ t, d: r.pick([2, 3, 4]), m: r.pick(pool), vel: 0.42 + 0.2 * r(), ct: true, strong: GN.metric(t, bpb) >= 0.6 }); t += r.pick([1, 1.5, 2]); }
        return out;
      }
      const PL = T.phrase || 4, pi = Math.floor(bar / PL), k = mod(bar, PL), form = T.form || ["A", "A", "B", "A"];
      const label = form[mod(pi, form.length)], lastOfForm = mod(pi, form.length) === form.length - 1;
      const dens = clamp((T.density != null ? T.density : 0.5) * (0.7 + 0.45 * E), 0.05, 0.95);
      const M = GN.motif.make(GN.rng(P.seed).fork(T.id + ":motif:" + label + ":" + (k % 2)), { bpb, density: dens, grid: T.grid || 0.5, rest: 0.18 });
      const center = (range[0] + range[1]) / 2, lift = [0, 2, 1, -1][k] + (label === "B" ? 2 : 0);
      const anchor = key.step(key.snap(center - 2), lift);
      let notes = GN.motif.realize(M, chord, key, { range, anchor, vel: T.vel });
      if (k === PL - 1) {
        // 프레이즈 끝: 앞 반 마디만 두고 반 마디부터 긴 화음음으로 맺는다(형식의 마지막·다음이 A가 아닌 A는 근음, 그 밖은 3·5음)
        const keep = notes.filter((n) => n.t < bpb / 2 - 1e-6).map((n) => Object.assign({}, n, { d: Math.min(n.d, bpb / 2 - n.t) }));
        const last = keep.length ? keep[keep.length - 1].m : anchor;
        const final = lastOfForm || (label === "A" && form[mod(pi + 1, form.length)] !== "A");
        const want = final ? [chord.root] : [mod(chord.root + (chord.third || 4), 12), mod(chord.root + (chord.fifth || 7), 12)];
        let best = last, bd = 99;
        for (let m = range[0]; m <= range[1]; m++) if (want.includes(mod(m, 12)) && Math.abs(m - last) < bd) { bd = Math.abs(m - last); best = m; }
        notes = keep.concat([{ t: bpb / 2, d: (bpb / 2) * 0.95, m: best, vel: 0.7, ct: true, strong: true }]);
      } else if (notes.length > 3 && r.chance(0.18)) {
        const i = 1 + Math.floor(r() * (notes.length - 2));
        if (!notes[i].strong) { notes[i - 1].d += notes[i].d; notes.splice(i, 1); }
      }
      return notes;
    }
    B.bar = function (bar, info = {}) {
      const E = B.energyAt(bar), sec = B.sectionAt(bar), ci = B.chordIndex(bar), chord = chords[ci];
      const spanPos = mod(bar, cycle) % chordBars, nextChord = spanPos === chordBars - 1 ? chords[(ci + 1) % chords.length] : chord;
      const nextSec = sec ? B.sectionAt(bar + 1) : null, secEnd = sec && bar === sec.start + sec.len - 1;
      const trans = P.transitions !== false, phraseFills = P.fills !== false;
      const rising = trans && !!(secEnd && nextSec && nextSec !== sec && nextSec.energy > sec.energy + 0.08 && bar + 1 < length);
      const secStart = trans && !!(sec && bar === sec.start && bar > 0);
      const evs = [];
      tracks.forEach((T) => {
        if (!B.isOn(T, bar)) return;
        const r = GN.rng(P.seed).fork(T.id + ":" + bar);
        let e = [];
        switch (T.role) {
          case "drums": {
            const phraseFill = phraseFills && mod(bar, 4) === 3 && E > 0.5 && r.chance(0.5);
            e = GN.drumBar(T.style, r, { energy: E, bpb, kit: T.kit || G.kit, fill: rising || (phraseFill && !secEnd), fillBeats: rising ? 2 : 1, fillType: T.fill, crash: secStart && E > 0.55 });
            break;
          }
          case "bass": e = GN.bassBar(T.style, chord, nextChord, r, { bpb, oct: T.oct, energy: E, span: chordBars, spanPos }); break;
          case "comp": case "pad": case "arp":
            e = GN.compBar(T.style || (T.role === "pad" ? "pad" : "lofi"), chord, voicings[T.id][ci], r, { bpb, energy: E, span: chordBars, spanPos, range: T.range, rate: T.rate });
            break;
          case "melody": e = melodyBar(T, { bar, E, chord, r }); break;
          case "texture":
            if (info.first) e = [{ t: 0, fn: (when, ctx, dest) => { const h = GN.texture(T.kind, { ctx, dest, when, level: T.level != null ? T.level : 0.5 }); if (h) held.push(h); return h; } }];
            break;
        }
        const vs = T.vel != null ? T.vel : 1;
        e.forEach((x) => {
          x.track = T.id; x.role = T.role;
          if (x.m != null && !x.inst) x.inst = T.inst;
          if (x.vel != null) x.vel = clamp(x.vel * vs, 0.02, 1);
          if (T.opts && x.m != null) x.opts = Object.assign({}, T.opts, x.opts);
          evs.push(x);
        });
      });
      if (rising && E > 0.3) evs.push({ t: 0, track: "fx", role: "fx", riser: true, fn: (when, ctx, dest, spb) => GN.fx.riser(ctx, dest, when, bpb * spb, { level: 0.08 + 0.08 * E }) });
      return evs;
    };
    B.busOpts = () => ({
      reverb: Object.assign({}, G.fx.reverb, P.reverb),
      delay: Object.assign({ mix: 0 }, G.fx.delay, P.delay, { time: ((P.delay && P.delay.beats) || (G.fx.delay && G.fx.delay.beats) || 0.75) * 60 / B.bpm }),
      lofi: Object.assign({ wobble: 0, drive: 0, crush: 0, lp: 20000, hp: 20 }, G.fx.lofi, P.lofi),
      pump: P.pump != null ? P.pump : G.pump || 0,
      gain: P.gain != null ? P.gain : G.gain != null ? G.gain : 0.85,
    });
    B.trackOpts = () => { const t = { fx: { gain: 1, rev: 0.2, dly: 0 } }; tracks.forEach((T) => { t[T.id] = { gain: T.gain != null ? T.gain : 0.8, pan: T.pan || 0, rev: T.rev != null ? T.rev : 0.2, dly: T.dly || 0, duck: !!T.duck }; }); return t; };
    B.describe = () => `${G.name} · ${key.name} · ${B.bpm} BPM · ${romans.join("–")}`;
    B.chordNames = () => chords.map((c) => c.name);
    B.events = function (from = 0, n = 4) {
      const out = [];
      for (let b = from; b < from + n; b++) B.bar(b, { first: false }).forEach((e) => { if (!e.fn) out.push(Object.assign({}, e, { t: (b - from) * bpb + (e.t || 0), bar: b })); });
      return out;
    };
    B.renderOpts = (bars) => ({ bars: bars || (isFinite(length) ? length : 16), bpm: B.bpm, beatsPerBar: bpb, swing: B.swing, swingUnit: B.swingUnit, busOpts: B.busOpts(), tracks: B.trackOpts(), generate: (bar, info) => B.bar(bar, info), tail: G.fx.reverb && G.fx.reverb.time > 3 ? 4.5 : 3 });
    return B;
  };

  /**
   * 밴드를 실시간으로 재생. getBand는 밴드 또는 밴드를 돌려주는 함수(장르·시드를 바꾸면 다음 마디부터 새 밴드).
   *   const lv = GN.live(() => band, {onGenerate, onBar, onFrame, onStart, onStop})
   *   lv.start() · lv.stop() · lv.mix(트랙, {gain, mute, solo}) (밴드가 바뀌어도 유지) · lv.bus · lv.position()
   */
  GN.live = function (getBand, o = {}) {
    let bus = null, applied = null, lastGen = null;
    const mixState = {};
    const band = () => fnv(getBand);
    function ensureBus() {
      const B = band(); if (!B) return null;
      if (!bus) bus = GN.bus(Object.assign({}, B.busOpts(), o.busOpts || {}));
      if (applied !== B && bus) {
        applied = B; bus.set(B.busOpts());
        Object.entries(B.trackOpts()).forEach(([id, s]) => bus.track(id).set(Object.assign({}, s, mixState[id] || {})));
      }
      return bus;
    }
    const pl = GN.player(Object.assign({}, o, {
      bpm: () => band().bpm, beatsPerBar: () => band().bpb, swing: () => band().swing, swingUnit: () => band().swingUnit,
      bus: ensureBus,
      generate(bar, info) {
        const B = band(); ensureBus();
        if (lastGen && lastGen !== B) { lastGen.held.splice(0).forEach((h) => { try { h.release(info.time, 1.5); } catch (e) {} }); info = Object.assign({}, info, { first: true }); }
        lastGen = B;
        return B.bar(bar, info);
      },
      onStop(ended) { if (lastGen) lastGen.held.length = 0; lastGen = null; if (o.onStop) o.onStop(ended); },
    }));
    pl.mix = (id, p) => { mixState[id] = Object.assign(mixState[id] || {}, p); if (bus) bus.track(id).set(p); };
    pl.mixState = mixState;
    pl.band = band;
    pl.ensureBus = ensureBus;
    Object.defineProperty(pl, "bus", { get: () => bus });
    return pl;
  };
  /** 밴드를 WAV로 내보내는 버튼. bars를 주지 않으면 곡 형식의 길이(없으면 16마디) */
  GN.exportBand = function (btnSel, getBand, o = {}) {
    GN.wavButton(btnSel, () => {
      const B = fnv(getBand); if (!B) return null;
      const opts = B.renderOpts(fnv(o.bars));
      if (o.mix) Object.entries(fnv(o.mix) || {}).forEach(([id, s]) => { opts.tracks[id] = Object.assign({}, opts.tracks[id], s); });
      return opts;
    }, { msg: o.msg, name: o.name || (() => { const B = fnv(getBand); return `genbook-${B.genre}-${B.seed}`; }) });
  };

  /* -------------------------------------------------------------- MIDI 파일 */
  const GM_DRUM = { kick: 36, snare: 38, clap: 39, rim: 37, hat: 42, openhat: 46, shaker: 70, ride: 51, crash: 49, tomL: 45, tomM: 47, tomH: 50, cowbell: 56 };
  const GM_PROG = { piano: 0, ep: 4, organ: 16, pluck: 25, strings: 48, choir: 52, warmPad: 89, glassPad: 92, synthPluck: 84, mallet: 12, kalimba: 108, musicbox: 10, bell: 14, sub: 38, synthBass: 39, softLead: 80, sawLead: 81, stab: 90, pulse12: 80, pulse25: 80, pulse50: 80, chipTri: 38 };
  /**
   * 사건 → 표준 MIDI 파일(형식 1). 트랙(track 이름)마다 MIDI 트랙 하나, 드럼은 10번 채널(GM 드럼 번호). → Uint8Array
   *   GN.midi(events(절대 박), {bpm, ppq, name})   · GN.midiBlob(…) → Blob("audio/midi")
   */
  GN.midi = function (events, o = {}) {
    const ppq = o.ppq || 480, bpm = o.bpm || 100, byTrack = new Map();
    events.forEach((e) => { if (e.fn) return; const k = e.drum ? "drums" : e.track || "main"; if (!byTrack.has(k)) byTrack.set(k, []); byTrack.get(k).push(e); });
    const vlq = (n) => { n = Math.max(0, Math.round(n)); const b = [n & 0x7f]; while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80); return b; };
    const str = (s) => [...new TextEncoder().encode(s)];
    const chunk = (id, data) => [...str(id), (data.length >>> 24) & 255, (data.length >>> 16) & 255, (data.length >>> 8) & 255, data.length & 255, ...data];
    const tracks = [];
    const tempo = Math.round(60000000 / bpm), meta = [0, 0xff, 0x51, 3, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255, 0, 0xff, 0x58, 4, o.beatsPerBar || 4, 2, 24, 8];
    if (o.name) meta.push(0, 0xff, 0x03, ...vlq(str(o.name).length), ...str(o.name));
    tracks.push(chunk("MTrk", [...meta, 0, 0xff, 0x2f, 0]));
    let chan = 0;
    byTrack.forEach((evs, name) => {
      const drum = name === "drums" || evs.every((e) => e.drum);
      let ch = 9; if (!drum) { if (chan % 16 === 9) chan++; ch = chan % 16; chan++; }
      const msgs = [];
      evs.forEach((e) => {
        const on = Math.round((e.t || 0) * ppq), off = on + Math.max(1, Math.round((e.drum ? 0.1 : e.d || 0.5) * ppq * (e.drum ? 1 : 0.98)));
        const note = e.drum ? GM_DRUM[e.drum] || 38 : clamp(Math.round(e.m), 0, 127), vel = clamp(Math.round((e.vel != null ? e.vel : 0.7) * 127), 1, 127);
        msgs.push([on, 1, [0x90 | ch, note, vel]], [off, 0, [0x80 | ch, note, 0]]);
      });
      msgs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const data = [0, 0xff, 0x03, ...vlq(str(name).length), ...str(name)];
      if (!drum) { const inst = (evs.find((e) => e.inst) || {}).inst; data.push(0, 0xc0 | ch, GM_PROG[inst] != null ? GM_PROG[inst] : 0); }
      let last = 0;
      msgs.forEach(([t, , m]) => { data.push(...vlq(t - last), ...m); last = t; });
      data.push(0, 0xff, 0x2f, 0);
      tracks.push(chunk("MTrk", data));
    });
    const head = chunk("MThd", [0, 1, 0, tracks.length & 255, (ppq >> 8) & 255, ppq & 255]);
    return new Uint8Array([...head, ...tracks.flat()]);
  };
  GN.midiBlob = (events, o) => new Blob([GN.midi(events, o)], { type: "audio/midi" });

  /* ==================================================================== 9. 분석 */
  /** 음표들 → 시간순 단선율(같은 시각이면 가장 높은 음) */
  GN.mono = function (notes) {
    const s = notes.filter((n) => n.m != null).slice().sort((a, b) => a.t - b.t || b.m - a.m), out = [];
    s.forEach((n) => { if (!out.length || Math.abs(out[out.length - 1].t - n.t) > 1e-6) out.push(n); });
    return out;
  };
  /** 피치 클래스 분포(개수 또는 길이 가중) */
  GN.pcHist = function (notes, w = "count") { const h = Array(12).fill(0); notes.forEach((n) => { if (n.m != null) h[mod(Math.round(n.m), 12)] += w === "dur" ? n.d || 1 : 1; }); return h; };
  /** 피치 클래스 엔트로피(비트, 최대 log₂12 ≈ 3.58) */
  GN.pcEntropy = (notes) => GN.entropy(GN.normalize(GN.pcHist(notes)));
  const corr = (a, b) => { const n = a.length, ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n; let num = 0, da = 0, db = 0; for (let i = 0; i < n; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; } return num / Math.sqrt(da * db || 1); };
  GN.corr = corr;
  /** 조 찾기(크럼핸슬–슈뮈클러): 길이 가중 피치 클래스 분포와 24개 조 프로필의 상관이 가장 큰 조 → {root, mode, r, all} */
  GN.keyFind = function (notes) {
    const h = GN.pcHist(notes, "dur"), all = [];
    ["major", "minor"].forEach((mode) => { for (let r = 0; r < 12; r++) all.push({ root: r, mode, r: corr([...Array(12)].map((_, i) => h[mod(i + r, 12)]), GN.KK[mode]) }); });
    all.sort((a, b) => b.r - a.r);
    return Object.assign({}, all[0], { all });
  };
  /** 음계 일치도: 24개 장·단조 가운데 가장 많은 음을 담는 음계의 비율(0–1) */
  GN.scaleConsistency = function (notes) {
    const ps = notes.filter((n) => n.m != null); if (!ps.length) return { score: 0 };
    let best = { score: -1 };
    for (let r = 0; r < 12; r++) ["major", "minor"].forEach((mode) => { const K = GN.key(r, mode), s = ps.filter((n) => K.has(n.m)).length / ps.length; if (s > best.score + 1e-9) best = { score: s, root: r, mode }; });
    return best;
  };
  /** 순차 진행 비율: 이웃한 두 음의 간격이 2반음 이하인 비율 */
  GN.stepRatio = function (notes) { const s = GN.mono(notes); let k = 0; for (let i = 1; i < s.length; i++) if (Math.abs(s[i].m - s[i - 1].m) <= 2) k++; return s.length > 1 ? k / (s.length - 1) : 0; };
  /** 음정(절댓값 반음) 분포 0…max */
  GN.intervalHist = function (notes, max = 12) { const s = GN.mono(notes), h = Array(max + 1).fill(0); for (let i = 1; i < s.length; i++) h[Math.min(max, Math.abs(s[i].m - s[i - 1].m))]++; return h; };
  /** 반복률: 음정 n-그램 가운데 앞에서 이미 나온 것의 비율(0 = 매번 새로움, 1 = 같은 것만) */
  GN.repetition = function (notes, n = 4) {
    const s = GN.mono(notes), iv = []; for (let i = 1; i < s.length; i++) iv.push(s[i].m - s[i - 1].m);
    const seen = new Set(); let rep = 0, tot = 0;
    for (let i = 0; i + n <= iv.length; i++) { const k = iv.slice(i, i + n).join(","); if (seen.has(k)) rep++; seen.add(k); tot++; }
    return tot ? rep / tot : 0;
  };
  /** 마디별 특징(피치 클래스 12칸 + 8분 온셋 8칸)의 코사인 유사도 행렬 */
  GN.selfSim = function (notes, o = {}) {
    const bpb = o.bpb || 4, bars = GN.splitBars(notes, bpb, o.bars), slots = Math.round(bpb * 2);
    const F = bars.map((bn) => { const v = Array(12 + slots).fill(0); bn.forEach((n) => { if (n.m != null) { v[mod(n.m, 12)] += n.d || 0.5; const k = Math.min(slots - 1, Math.round(n.t * 2)); v[12 + k] += 1; } }); return v; });
    const nrm = (v) => Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
    return F.map((a) => F.map((b) => a.reduce((s, x, i) => s + x * b[i], 0) / (nrm(a) * nrm(b))));
  };
  /**
   * 선율 → 토큰 배열. kind: "deg"(조의 음계 도수, 으뜸음 0) "pitch"(MIDI) "interval"(앞 음과의 반음 차) "degdur"(도수/길이)
   */
  GN.tokens = function (notes, key, kind = "deg") {
    const s = GN.mono(notes), K = key || GN.key(0);
    if (kind === "pitch") return s.map((n) => String(n.m));
    if (kind === "interval") return s.slice(1).map((n, i) => String(n.m - s[i].m));
    if (kind === "degdur") return s.map((n) => K.index(n.m) + "/" + +(n.d || 1).toFixed(2));
    return s.map((n) => String(K.index(n.m)));
  };
  /**
   * n-그램 언어 모델: 앞 n−1개 토큰이 주어졌을 때 다음 토큰의 확률을 세어서 추정한다.
   *   const M = GN.ngram([[토큰…], …], 3, {alpha(덧셈 평활), backoff(본 적 없는 문맥은 낮은 차수로)})
   *   M.dist(문맥 배열) → [{tok, p, c}] · M.sample(문맥, r, {T,k,p}) · M.generate(r, {len, prefix, T, k, p}) · M.logProb(seq) · M.perplexity(seqs)
   */
  GN.ngram = function (seqs, n = 2, o = {}) {
    const BOS = "^", EOS = "$", alpha = o.alpha != null ? o.alpha : 0, backoff = o.backoff !== false;
    const vocab = new Set(o.vocab || []);
    seqs.forEach((s) => s.forEach((t) => vocab.add(String(t))));
    vocab.add(EOS);
    const V = [...vocab].sort((a, b) => (isNaN(a) || isNaN(b) ? (a < b ? -1 : 1) : a - b));
    const counts = new Map();
    seqs.forEach((s) => {
      const toks = [...Array(n - 1).fill(BOS), ...s.map(String), EOS];
      for (let i = n - 1; i < toks.length; i++) { const c = toks.slice(i - n + 1, i).join(" "); let m = counts.get(c); if (!m) counts.set(c, (m = new Map())); m.set(toks[i], (m.get(toks[i]) || 0) + 1); }
    });
    let lower = null;
    const M = {
      n, vocab: V, counts, BOS, EOS, alpha,
      ctxKey(ctx) { const c = (ctx || []).map(String), pad = [...Array(Math.max(0, n - 1 - c.length)).fill(BOS), ...c]; return pad.slice(pad.length - (n - 1)).join(" "); },
      seen(ctx) { return n === 1 || counts.has(M.ctxKey(ctx)); },
      dist(ctx) {
        const k = n === 1 ? "" : M.ctxKey(ctx), m = counts.get(k);
        if (!m && backoff && n > 1) { if (!lower) lower = GN.ngram(seqs, n - 1, o); return lower.dist(ctx).map((x) => Object.assign({}, x, { backoff: (x.backoff || 0) + 1 })); }
        let tot = 0; if (m) m.forEach((c) => { tot += c; });
        const den = tot + alpha * V.length;
        return V.map((tok) => { const c = (m && m.get(tok)) || 0; return { tok, c, p: den > 0 ? (c + alpha) / den : 1 / V.length }; });
      },
      prob(ctx, tok) { const d = M.dist(ctx).find((x) => x.tok === String(tok)); return d ? d.p : 0; },
      sample(ctx, r = Math.random, s = {}) { const d = M.dist(ctx), p = GN.shape(d.map((x) => x.p), s); return d[GN.sample(p, r)].tok; },
      generate(r = Math.random, s = {}) {
        const out = (s.prefix || []).map(String), len = s.len || 32;
        while (out.length < len) { const t = M.sample(out, r, s); if (t === EOS) { if (s.stopAtEnd !== false) break; else continue; } out.push(t); }
        return out;
      },
      logProb(seq) { const s = seq.map(String); let lp = 0; for (let i = 0; i <= s.length; i++) { const p = M.prob(s.slice(0, i), i < s.length ? s[i] : EOS); lp += Math.log2(Math.max(p, 1e-12)); } return lp; },
      perplexity(list) { let lp = 0, N = 0; list.forEach((s) => { lp += M.logProb(s); N += s.length + 1; }); return Math.pow(2, -lp / Math.max(1, N)); },
      size() { let e = 0; counts.forEach((m) => { e += m.size; }); return { contexts: counts.size, entries: e }; },
    };
    return M;
  };
  /** 가장 길게 베낀 구간: seq와 모음의 어느 곡이 공유하는 가장 긴 연속 토큰열 → {len, song, at, start} */
  GN.longestCopy = function (seq, corpus) {
    const a = seq.map(String); let best = { len: 0, song: -1, at: -1, start: -1 };
    corpus.forEach((s, si) => {
      const b = s.map(String), prev = new Array(b.length + 1).fill(0);
      for (let i = 1; i <= a.length; i++) {
        let diag = 0;
        for (let j = 1; j <= b.length; j++) {
          const tmp = prev[j];
          prev[j] = a[i - 1] === b[j - 1] ? diag + 1 : 0;
          if (prev[j] > best.len) best = { len: prev[j], song: si, at: j - prev[j], start: i - prev[j] };
          diag = tmp;
        }
      }
    });
    return best;
  };

  /* ==================================================================== 10. 위젯 */
  const fontOf = (k) => getComputedStyle(document.body).getPropertyValue(k === "mono" ? "--mono" : "--font");
  const DRUM_LANES = [["kick"], ["snare", "clap", "rim"], ["hat", "openhat", "shaker", "ride"], ["crash", "tomL", "tomM", "tomH", "cowbell"]];
  /**
   * 피아노 롤(캔버스).
   *   정적: const roll = GN.roll("#cv", {bpb, lo, hi}); roll.set(사건, 박 수); roll.at(박)
   *   실시간: const roll = GN.roll("#cv", {live:true, bars:4, bpb}); roll.push(마디, 사건, 화음 이름); roll.at(pos)(pos = 마디 + 비율)
   *   사건의 role(또는 color)로 색을 칠하고 dim이면 흐리게, 드럼은 아래 띠에 네 줄 눈금으로 그린다.
   */
  GN.roll = function (sel, o = {}) {
    const cv = $(sel);
    let evs = [], beats = o.beats || 16, head = -1, labels = {}, curLo = null, curHi = null;
    const byBar = new Map(), bpb = () => fnv(o.bpb) || 4;
    function visible() {
      if (!o.live) return { list: evs, b0: 0, B: beats };
      const W = (o.bars || 4) * bpb(), pos = head >= 0 ? head : 0, right = pos * bpb() + W * 0.3, left = right - W, list = [];
      byBar.forEach((arr, bar) => { const off = bar * bpb(); arr.forEach((e) => { const t = off + (e.t || 0); if (t + (e.d || 0.25) >= left && t <= right) list.push(Object.assign({}, e, { t })); }); });
      return { list, b0: left, B: W };
    }
    function draw(ctx, w, h) {
      const P = MB.palette(), V = visible(), hasDrums = V.list.some((e) => e.drum), drumH = hasDrums ? 34 : 0, top = 16, padL = 4, padR = 4;
      const X = (b) => padL + ((b - V.b0) / V.B) * (w - padL - padR);
      const pitched = V.list.filter((e) => e.m != null);
      let lo = o.lo, hi = o.hi;
      if (lo == null || hi == null) {
        const ms = pitched.map((e) => e.m);
        lo = ms.length ? Math.min(...ms) - 2 : 55; hi = ms.length ? Math.max(...ms) + 2 : 79;
        if (hi - lo < 16) { const c = (hi + lo) / 2; lo = Math.floor(c - 8); hi = Math.ceil(c + 8); }
        if (o.live) { curLo = curLo == null ? lo : Math.min(lo, Math.round(curLo + (lo - curLo) * 0.08)); curHi = curHi == null ? hi : Math.max(hi, Math.round(curHi + (hi - curHi) * 0.08)); lo = curLo; hi = curHi; }
      }
      const ph = h - top - drumH - 6, span = hi - lo + 1, Y = (m) => top + (1 - (m - lo + 1) / span) * ph, rh = Math.max(2, ph / span);
      ctx.font = "10px " + fontOf("mono");
      for (let m = lo; m <= hi; m++) if (mod(m, 12) === 0) { const y = Y(m) + rh; ctx.strokeStyle = P.grid; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); ctx.fillStyle = P.faint; ctx.textAlign = "left"; ctx.textBaseline = "bottom"; ctx.fillText("C" + (m / 12 - 1), 3, y - 1); }
      for (let b = Math.ceil(V.b0 - 1e-6); b <= V.b0 + V.B + 1e-6; b++) {
        const x = X(b), bar = mod(b, bpb()) === 0;
        ctx.strokeStyle = P.grid; ctx.globalAlpha = bar ? 1 : 0.45; ctx.lineWidth = bar ? 1.2 : 0.6;
        ctx.beginPath(); ctx.moveTo(x, top - 2); ctx.lineTo(x, h - 2); ctx.stroke(); ctx.globalAlpha = 1;
        if (bar) { const bi = Math.round(b / bpb()), lab = labels[bi]; ctx.fillStyle = P.dim; ctx.textAlign = "left"; ctx.textBaseline = "top"; ctx.font = "11px " + fontOf("mono"); ctx.fillText(lab != null ? lab : o.live ? String(bi + 1) : "", x + 3, 2); ctx.font = "10px " + fontOf("mono"); }
      }
      const hb = o.live ? head * bpb() : head;
      pitched.forEach((e) => {
        const x0 = X(e.t), x1 = X(e.t + (e.d || 0.25)), on = hb >= e.t && hb < e.t + (e.d || 0.25);
        ctx.fillStyle = e.color || GN.color(e.role || o.role || "melody");
        ctx.globalAlpha = e.dim ? 0.28 : on ? 1 : 0.78;
        const y = Y(e.m), hh = Math.max(3, rh * 0.82), ww = Math.max(2, x1 - x0 - 1);
        ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x0, y + (rh - hh) / 2, ww, hh, Math.min(3, hh / 2)); else ctx.rect(x0, y + (rh - hh) / 2, ww, hh); ctx.fill();
        if (on) { ctx.globalAlpha = 1; ctx.strokeStyle = P.text; ctx.lineWidth = 1; ctx.stroke(); }
      });
      ctx.globalAlpha = 1;
      if (hasDrums) {
        const y0 = h - drumH - 2, lh = drumH / DRUM_LANES.length;
        ctx.fillStyle = P.surface; ctx.fillRect(0, y0, w, drumH);
        V.list.filter((e) => e.drum).forEach((e) => {
          const li = DRUM_LANES.findIndex((l) => l.includes(e.drum)); const lane = li < 0 ? 3 : li, x = X(e.t);
          ctx.fillStyle = e.color || GN.color("drums"); ctx.globalAlpha = 0.35 + 0.65 * (e.vel != null ? e.vel : 0.7);
          ctx.fillRect(x - 1, y0 + lane * lh + 1.5, 3, lh - 3);
        });
        ctx.globalAlpha = 1;
      }
      if (hb >= 0 && hb >= V.b0 - 1e-6) { const x = X(hb); ctx.strokeStyle = P.accent; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, top - 4); ctx.lineTo(x, h - 2); ctx.stroke(); }
      if (o.live && !V.list.length) { ctx.fillStyle = P.faint; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.font = "13px " + fontOf(); ctx.fillText(o.empty || "재생하면 음악이 지어지는 모습이 여기에 나타납니다", w / 2, h / 2); }
    }
    const view = MB.canvas(cv, draw, { aspect: o.aspect || 0.42, minHeight: o.minHeight || 180, maxHeight: o.maxHeight || 320, height: o.height });
    return {
      set(list, b) { evs = (list || []).filter((e) => !e.fn); if (b != null) beats = b; view.redraw(); },
      push(bar, list, label) {
        byBar.set(bar, (list || []).filter((e) => !e.fn)); if (label != null) labels[bar] = label;
        const keep = (o.bars || 4) + 4; [...byBar.keys()].forEach((k) => { if (k < bar - keep) { byBar.delete(k); delete labels[k]; } });
        view.redraw();
      },
      label(bar, text) { labels[bar] = text; view.redraw(); },
      // 정적 롤은 재생기가 같은 마디를 되풀이해도 재생선이 그림 안에서 돌도록 전체 길이로 나눈 나머지를 쓴다
      at(p) { head = !o.live && p >= 0 && beats > 0 ? p % beats : p; view.redraw(); },
      clear() { head = -1; if (o.live) { byBar.clear(); labels = {}; curLo = curHi = null; } view.redraw(); },
      redraw: () => view.redraw(),
      view,
    };
  };
  /**
   * 확률 막대 그리기(캔버스 그리기 함수 안에서). items: [{label, p, color, hl, sub}]
   *   GN.drawProbs(ctx, {x,y,w,h}, items, {max, fmt, labelEvery})
   */
  GN.drawProbs = function (ctx, box, items, o = {}) {
    const P = MB.palette(), n = Math.max(1, items.length), max = o.max || Math.max(1e-9, ...items.map((i) => i.p || 0));
    const bw = box.w / n, base = box.y + box.h - 18, H = box.h - 34;
    ctx.strokeStyle = P.grid; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(box.x, base + 0.5); ctx.lineTo(box.x + box.w, base + 0.5); ctx.stroke();
    items.forEach((it, i) => {
      const v = Math.max(0, it.p || 0), hh = (v / max) * H, x = box.x + i * bw + bw * 0.14, ww = Math.max(1.5, bw * 0.72);
      ctx.fillStyle = it.color || (it.hl ? P.accent : P.accent2); ctx.globalAlpha = it.hl || it.color ? 1 : 0.7;
      ctx.fillRect(x, base - hh, ww, hh); ctx.globalAlpha = 1;
      const every = o.labelEvery || Math.max(1, Math.ceil(n / Math.max(1, Math.floor(box.w / 28))));
      ctx.fillStyle = it.hl ? P.text : P.dim; ctx.font = (bw < 22 ? "10px " : "11px ") + fontOf("mono"); ctx.textAlign = "center"; ctx.textBaseline = "top";
      if (i % every === 0 || it.hl) ctx.fillText(String(it.label), x + ww / 2, base + 4);
      if (bw >= 30 && v > 0) { ctx.textBaseline = "bottom"; ctx.fillStyle = P.dim; ctx.fillText(o.fmt ? o.fmt(v) : (v * 100).toFixed(v < 0.1 ? 1 : 0) + "%", x + ww / 2, base - hh - 2); }
    });
  };
  /**
   * 히트맵 그리기. M[행][열] 값, {rows, cols(라벨), max, fmt(칸에 적을 글), color, labelW}
   */
  GN.drawHeat = function (ctx, box, M, o = {}) {
    const P = MB.palette(), R = M.length, C = R ? M[0].length : 0; if (!R || !C) return null;
    const lw = o.rows ? o.labelW || 34 : 0, lh = o.cols ? 16 : 0, cw = (box.w - lw) / C, ch = (box.h - lh) / R;
    let mx = o.max; if (mx == null) { mx = 1e-9; M.forEach((row) => row.forEach((v) => { if (v > mx) mx = v; })); }
    const col = o.color || P.accent;
    ctx.font = "10px " + fontOf("mono"); ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) {
      const v = M[i][j], x = box.x + lw + j * cw, y = box.y + lh + i * ch;
      ctx.fillStyle = P.surface; ctx.fillRect(x + 0.5, y + 0.5, cw - 1, ch - 1);
      if (v > 0) { ctx.fillStyle = col; ctx.globalAlpha = Math.min(1, 0.08 + 0.92 * (v / mx)); ctx.fillRect(x + 0.5, y + 0.5, cw - 1, ch - 1); ctx.globalAlpha = 1; }
      if (o.fmt && cw > 22 && ch > 12) { const s = o.fmt(v, i, j); if (s) { ctx.fillStyle = v / mx > 0.55 ? (MB.isDark() ? "#1a0a14" : "#fff") : P.dim; ctx.fillText(s, x + cw / 2, y + ch / 2); } }
    }
    ctx.fillStyle = P.dim;
    if (o.cols) o.cols.forEach((c, j) => { if (cw > 9 || j % 2 === 0) ctx.fillText(c, box.x + lw + j * cw + cw / 2, box.y + lh / 2); });
    if (o.rows) { ctx.textAlign = "right"; o.rows.forEach((r, i) => { if (ch > 9 || i % 2 === 0) ctx.fillText(r, box.x + lw - 4, box.y + lh + i * ch + ch / 2); }); }
    return { cell: (i, j) => ({ x: box.x + lw + j * cw, y: box.y + lh + i * ch, w: cw, h: ch }), hit: (x, y) => { const j = Math.floor((x - box.x - lw) / cw), i = Math.floor((y - box.y - lh) / ch); return i >= 0 && i < R && j >= 0 && j < C ? { i, j } : null; } };
  };
  /**
   * 트랙 믹서(DOM): 이름·뮤트·솔로·음량·레벨 미터.
   *   GN.mixerUI("#mx", {tracks: () => [{id, name, role}], live: () => lv})   (lv.mix로 상태를 저장해 장르를 바꿔도 유지)
   */
  GN.mixerUI = function (sel, o = {}) {
    const el = $(sel); el.classList.add("gn-mixer");
    const st = {};
    const tr = () => fnv(o.tracks) || [];
    const lv = () => fnv(o.live);
    function push(id) { const L = lv(), s = st[id]; if (L && L.mix) L.mix(id, { gain: s.gain, mute: s.mute, solo: s.solo }); else if (o.bus) { const b = fnv(o.bus); if (b) b.track(id).set({ gain: s.gain, mute: s.mute, solo: s.solo }); } if (o.onChange) o.onChange(id, s); }
    function render() {
      const T = tr();
      el.innerHTML = T.map((t) => {
        const s = st[t.id] || (st[t.id] = { gain: t.gain != null ? t.gain : 0.8, mute: false, solo: false });
        return `<div class="gn-strip" data-id="${esc(t.id)}" style="--c:${GN.color(t.role)}"><span class="nm"><i></i>${esc(t.name || t.id)}</span><span class="ms"><button class="m${s.mute ? " on" : ""}" aria-label="뮤트" title="뮤트">M</button><button class="s${s.solo ? " on" : ""}" aria-label="솔로" title="솔로">S</button></span><label><span class="sr">음량</span><input type="range" min="0" max="150" value="${Math.round(s.gain * 100)}"></label><span class="meter"><b></b></span></div>`;
      }).join("");
      el.querySelectorAll(".gn-strip").forEach((row) => {
        const id = row.dataset.id, s = st[id];
        row.querySelector(".m").onclick = (e) => { s.mute = !s.mute; e.currentTarget.classList.toggle("on", s.mute); push(id); };
        row.querySelector(".s").onclick = (e) => { s.solo = !s.solo; e.currentTarget.classList.toggle("on", s.solo); push(id); };
        const v = row.querySelector("input"); v.oninput = () => { s.gain = v.value / 100; push(id); };
      });
    }
    render();
    MB.loop(el, () => {
      const L = lv(), bus = L ? L.bus : o.bus ? fnv(o.bus) : null; if (!bus) return;
      el.querySelectorAll(".gn-strip").forEach((row) => { const id = row.dataset.id; if (!bus.has(id)) return; const db = bus.track(id).level(); row.querySelector(".meter b").style.width = (clamp((db + 60) / 54, 0, 1) * 100).toFixed(1) + "%"; });
    });
    return {
      render, state: (id) => st[id],
      set(id, p) { Object.assign(st[id] || (st[id] = { gain: 0.8, mute: false, solo: false }), p); render(); push(id); },
      sync() { Object.keys(st).forEach(push); },
    };
  };
  /** 시드 입력 + 주사위 버튼. 숫자가 아니면 낱말 그대로 시드가 된다. → getter(get.set(v, fire)) */
  GN.seedUI = function (inputSel, diceSel, onChange) {
    const inp = $(inputSel), dice = diceSel ? $(diceSel) : null;
    const val = () => { const v = inp.value.trim(); return /^\d+$/.test(v) ? +v : v || 1; };
    inp.addEventListener("change", () => onChange && onChange(val()));
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") inp.blur(); });
    if (dice) dice.addEventListener("click", () => { inp.value = GN.newSeed(); if (onChange) onChange(val()); });
    const get = () => val();
    get.set = (v, fire) => { inp.value = v; if (fire && onChange) onChange(val()); };
    return get;
  };
  /** 알약 단추 묶음. items: [{k, label}] 또는 키 배열(GENRES 이름) → getter(get.set) */
  GN.pick = function (sel, items, o = {}) {
    const el = $(sel); el.classList.add("gn-pick");
    const list = items.map((x) => (typeof x === "string" ? { k: x, label: (GN.GENRES[x] && GN.GENRES[x].name) || x } : x));
    let cur = o.sel != null ? o.sel : list[0].k;
    el.innerHTML = list.map((x) => `<button type="button" data-k="${esc(x.k)}"${x.title ? ` title="${esc(x.title)}"` : ""}>${esc(x.label)}</button>`).join("");
    const mark = () => el.querySelectorAll("button").forEach((b) => { const on = b.dataset.k === String(cur); b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    el.addEventListener("click", (e) => { const b = e.target.closest("button[data-k]"); if (!b) return; cur = list.find((x) => String(x.k) === b.dataset.k).k; mark(); if (o.onChange) o.onChange(cur); });
    mark();
    const get = () => cur;
    get.set = (k, fire) => { cur = k; mark(); if (fire && o.onChange) o.onChange(cur); };
    return get;
  };
  /** 트랙 범례 */
  GN.legend = function (sel, tracks) { const el = $(sel); el.classList.add("gn-legend"); el.innerHTML = tracks.map((t) => `<span style="--c:${GN.color(t.role)}">${esc(t.name || t.id)}</span>`).join(""); };
  /** 재생 단추 글자 바꾸기 */
  GN.btn = (sel, on, labels = ["▶ 재생", "■ 정지"]) => { const b = $(sel); if (b) { b.textContent = on ? labels[1] : labels[0]; b.classList.toggle("playing", !!on); } };
})();
