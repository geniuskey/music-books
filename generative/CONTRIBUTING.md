# GenBook 챕터 작성 가이드

GenBook은 [MusicBook(fundamentals)](../fundamentals/CONTRIBUTING.md)과 같은 엔진·같은 규칙으로 쓴 생성 음악 교과서다. **이 문서에 없는 규칙과 `MB` API 전체는 `../fundamentals/CONTRIBUTING.md`를 따른다.** 문체·구성의 본보기는 `chapters/machine.html`(1장)과 `../ensemble/chapters/together.html`이다.

## 기여물의 라이선스

코드는 MIT, 교재 콘텐츠는 CC BY 4.0. 학습·비교용 선율(`GN.CORPUS`)은 **공유 저작물**(전래 동요·민요, 작곡가 사후 70년이 지난 곡)이거나 이 책을 위해 새로 지은 곡만 쓴다. 저작권이 남은 곡의 선율·가사·코드 진행 악보를 옮겨 적지 않는다(흔한 진행 이름처럼 저작물이 아닌 관습은 된다). 실제 AI 서비스·모델을 설명할 때는 공개된 논문·발표 자료에 있는 사실만 적고, 비공개 구조를 짐작해 단정하지 않는다. 브랜드 이름은 설명에 필요한 만큼만 쓰고, 그 서비스를 흉내 낸 화면을 만들지 않는다.

## 구조

빌드 과정 없는 정적 사이트다. `index.html` + `chapters/<slug>.html` + 공통 `css/style.css`(MusicBook 스타일, 자홍·청록만 바꿈), `css/gen.css`(생성 음악 위젯·역할 색), `js/common.js`(전역 `MB`, 챕터 목록 `CHAPTERS`), `js/gen.js`(전역 `GN`). classic script만 쓴다(ES module 금지).

## 원칙

- **한국어**. 대상은 음악을 즐겨 듣고 만들어 보고 싶은 성인 학습자, 특히 원리를 알고 싶어 하는 공대생·개발자. "왜 그렇게 들리는가"와 "기계가 어떻게 고르는가"를 확률(분포·엔트로피·마르코프)·알고리즘(문법·오토마타·탐색)·음악 이론(화성·선율·형식)·신호 처리(합성·효과)·기계 학습(언어 모델·코덱·확산)으로 설명한다(필요한 곳에만 KaTeX). 영어 원어는 `<span class="en">(Generative music)</span>`처럼 병기.
- 개념 → 그림(SVG) → (수식) → **소리를 짓는 시뮬레이터** → 듣는 법·실제 예 → 요약/퀴즈 순서.
- 이 책의 핵심은 **고르는 규칙을 바꿔 가며 듣기**다. 시뮬레이터는 가능하면 같은 시드로 규칙 하나만 바꿔 **차이를 귀로 비교**하게 한다("규칙 끔 ↔ 켬", "온도 0.3 ↔ 1.5", "시드 그대로 · 다른 시드" 버튼을 나란히).
- 생성 결과는 **시드로 재현**된다. 시뮬레이터에는 시드 상자(`GN.seedUI`)나 '다시 짓기' 단추를 두고, 같은 시드는 같은 결과를 내게 한다. 마디·트랙마다 `GN.rng(seed).fork("이름:" + bar)`로 갈라 쓴다.
- 소리는 반드시 클릭·키 입력 안에서 처음 시작한다. 버스(`GN.bus`)와 재생기는 `MB.ctx()`가 필요하므로 **처음 재생할 때 지연 생성**한다. 계속 울리는 생성기에는 항상 정지 단추.
- 듣기 안내를 `.callout.tip`(들어 보기·해 보기)으로 넣는다: 무엇에 귀를 붙일지, 몇 번 다시 지을지, 어떤 손잡이를 어느 쪽으로 돌려 볼지.
- 색은 CSS 변수만, 라이트/다크 모두 확인. 역할 색은 `--gn-drum`(드럼) `--gn-bass`(베이스) `--gn-comp`(반주) `--gn-pad`(패드) `--gn-arp`(아르페지오) `--gn-mel`(선율) `--gn-tex`(소리 풍경) `--gn-fx`(효과) — 캔버스에서는 `GN.color(role)`. 폭 360px에서 가로 스크롤 금지(넓은 그리드는 자기 안에서만 가로 스크롤). SVG는 `viewBox`만 주고 width/height 생략.
- 모델의 가정·한계를 `.sim-note`에 밝힌다. 예: "선율은 동기 하나를 화음 위에 실현한 것이다. 실제 작곡가는 프레이즈 전체의 목표음을 먼저 정한다."
- **AI 설명의 정직함**: 이 책의 시뮬레이터 중 실제로 학습하는 것(n-그램, 13장의 작은 신경망, 14장의 코덱 k-평균)과 손으로 정한 규칙·장난감 모델을 구분해 적는다. 장난감 모델에는 `.sim-note`에 "장난감 모델"이라고 밝힌다.
- **CPU**: 한 시뮬레이터가 동시에 내는 음은 60개 안쪽으로. 칩 아르페지오(32분음)·패드 화음처럼 음이 많은 트랙은 음 길이를 짧게. 한 페이지에 실시간 재생기를 여러 개 두어도 동시에 하나만 돌게 한다(새 재생기를 켜면 다른 재생기를 멈춘다: `MB.stopAll()`만으로는 재생기가 멈추지 않으므로 `pl.stop()`을 부른다).
- 시뮬레이터 `id`는 `sim-<장 접두사>-<이름>`. 장 접두사: machine `mc`, chance `ch`, rhythm `rh`, harmony `hm`, melody `ml`, grammar `gr`, sound `sd`, arrange `ar`, genres `gs`, endless `ed`, adaptive `ad`, tokens `tk`, neural `nn`, audio `au`, ethics `et`, studio `std`, glossary `gl`. 요소 id도 같은 접두사를 붙여 충돌을 피한다.

## head 템플릿

```html
<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="../favicon.svg" type="image/svg+xml">
<title>우연을 음악으로 · GenBook</title>
<meta name="description" content="한 문장 설명(120자 안팎)">
<link rel="stylesheet" href="../css/style.css">
<link rel="stylesheet" href="../css/gen.css">
<script src="../js/common.js"></script>
<script src="../js/gen.js"></script>
<style> /* 이 장 전용 스타일(최소한) */ </style>
<!-- Cloudflare Web Analytics -->
<!-- End Cloudflare Web Analytics -->
<link rel="stylesheet" href="../../shared/css/book-shell.css">
<script defer src="../../shared/js/book-shell.js" data-book="generative"></script>
</head>
<body data-chapter="chance">
<main class="chapter">
  <header class="chapter-hero">
    <div class="eyebrow">Chapter 02</div>
    <h1>우연을 음악으로</h1>
    <p class="lead">...</p>
    <ul class="objectives"><li>...</li></ul>
  </header>
  <section id="uniform"><h2>...</h2> ... </section>
  ...
  <section class="keypoints" id="summary"><h2>핵심 정리</h2><ol><li>...</li></ol></section>
  <section class="quiz-sec" id="quiz"><h2>확인 퀴즈</h2><div class="quiz"> ... </div></section>
</main>
<script> /* 시뮬레이터마다 (function(){ ... })(); */ </script>
</body>
</html>
```
소스에는 `<title>`과 `<meta name="description">`(한 줄)만 쓴다. canonical과 Open Graph 태그는 `tools/build.mjs`가 파일 경로, `<title>`·description, `generative/book.json`의 `meta`로 배포물에 생성한다. 수식은 빌드가 미리 렌더링하므로 KaTeX 태그도 넣지 않는다. 이 태그들이 소스에 남아 있거나, TeX 문법 오류가 있거나, 수식 안에 `<` 바로 뒤에 글자가 오면(`j<k` → `j\lt k`) `npm test`나 빌드가 실패한다. **스크립트가 수식 문자열(`\(`, `\[`, `$$`)을 DOM에 넣지 않는다.** 상단바·챕터 서랍·목차·이전/다음·푸터·퀴즈는 `common.js`가 처리한다. 컴포넌트(`.sim`, `.sim-body.side`, `.sim-view`, `.sim-controls`, `.ctrl`, `.seg`, `.check`, `.btn-row`, `.sim-readout .stat`, `.sim-note`, `.sim-msg`, `.callout.tip|warn|deep`, `.formula .where`, `figure.diagram`, `.table-wrap`, `.steps-grid`, `.quiz-q .opts .opt[data-correct] .quiz-exp`)는 fundamentals 가이드 그대로.

## 생성 엔진 (`js/gen.js`, 전역 `GN`)

### 우연
- `GN.rng(seed)` → 시드 난수(mulberry32). 숫자나 낱말("비 오는 날")이 시드가 된다. `r()` [0,1) · `r.int(a,b)` · `r.range(a,b)` · `r.pick(arr)` · `r.chance(p)` · `r.gauss(μ,σ)` · `r.weighted([w…])`(번호) · `r.shuffle(arr)` · **`r.fork("이름")`**(이름마다 독립인 새 난수). `GN.hash(문자열)`, `GN.newSeed()`.
- 분포: `GN.normalize(w)`, `GN.sample(w, r)`(번호), `GN.temper(p, T)`(온도: p^(1/T) 정규화, 로그 공간 계산), `GN.softmax(z, T)`, `GN.topK(p, k)`, `GN.topP(p, P)`, `GN.shape(p, {T, k, p})`(온도 → top-k → top-p), `GN.entropy(p)`(비트), `GN.surprise(p)`(−log₂p).
- `GN.pink(r, n, rows)` 1/f 잡음(보스–매카트니), `GN.walk(r, n, {step, lo, hi, start})` 정수 랜덤 워크.

### 조·화음·진행
- `GN.MODES`(major minor dorian mixolydian lydian phrygian harmonicMinor majorPent minorPent blues chromatic → `{name, en, steps}`), `GN.TONAL`(7음 도수 무게), `GN.KK`(크럼핸슬–케슬러 12음 프로필).
- `GN.key(root, mode)` → `K`: `name`("A 단조"), `root`, `steps`, `n`, `pcs`, `minorish`, `flat`, `tonic(oct)`, `deg(d, oct=4)`(음계 d번째 음, 음수·옥타브 넘김 허용), `has(m)`, `degOf(m)`, `snap(m, dir)`, `index(m)`(으뜸음 4옥타브 = 0인 연속 도수), `fromIndex(i)`, `step(m, k)`(음계로 k칸). `GN.keyOptions(sel)` `<option>` 목록.
- `GN.roman("vi7", K)`, `GN.chord("Am7")`, `GN.parseChord(둘 중 아무거나, K)` → 화음 `{name, roman, root, q(MB.CHORDS 키), iv, pcs, bass, third, fifth, seventh, fn("T"|"S"|"D"|"X"), degree}`. 단조에서는 단조 음계 위에서 도수를 읽는다(VI = ♭6 위 장3화음). `GN.FUNC_NAMES`.
- `GN.voice(chord, {range:[lo,hi], style:"close"|"open"|"spread"|"shell"|"triad", prev})` 보이싱. prev를 주면 모든 전위 중 가장 적게 움직이는 배치(음 개수가 달라도 된다), C4 아래의 반음 겹침은 피한다.
- `GN.PROGS` 루프 진행 사전(`pop sensitive fifties canon royal lofi lofi2 jazzy float lydian chip epic sad andalusian nightdrive house dorianVamp blues` → `{name, mode, seq, mood}`), `GN.progChords(키|배열, K)`.
- `GN.GRAPHS.major|minor` 기능 화성 전이 확률(이 책의 근사). `GN.progression({graph, bars, start, end, penult, r, T, noRepeat})` → `{seq, beta, ok}`: 끝을 정한 마르코프 진행을 **역방향 메시지 β**로 정확히 뽑는다.

### 표기와 선율 모음
- `GN.parse("C4:1 D4:.5 E4 r:.5 [C4 E4 G4]:2 | mf G4:1")` → `[{t, d, m, vel}]`(박 단위, `.beats` = 끝 쉼표까지 센 길이). `GN.VEL`(pp…ff), `GN.length`, `GN.shift`, `GN.offset`, `GN.splitBars(notes, bpb, bars)`.
- `GN.CORPUS` 16곡: `twinkle ode frere mary london row jingle yankee hotcross macdonald minuet`(공유 저작물) + `morning rainy quest night forest`(이 책의 곡, `own:true`) → `{id, title, by, root, mode, meter, bpm, notes, beats, bars, key}`. `GN.tune(id)`.

### 소리
- `GN.PATCHES[키]` → `{name, en, role, how(합성 방법), make}`. 키: `warmPad glassPad choir ep synthPluck mallet kalimba musicbox sub synthBass softLead sawLead stab pulse12 pulse25 pulse50 chipTri` + MB 기본 `piano pluck bell strings organ`. 모두 `MB.play(m, {inst:키, vel, dur, when, dest, ctx, opts…})`로 쓴다. 추가 옵션: `vib:{rate, cents, delay}|false`, `trem:{rate, depth}`(ep·합성 음색), `bright`(필터 배수), `gain`. `GN.patchOptions(keys, sel)`.
- 칩튠 파형 `GN.pulseWave(ctx, duty)`, `GN.stepTriWave(ctx)`, 1비트 잡음 `GN.lfsrBuffer(ctx, short)`.
- `GN.drum(name, when, {ctx, dest, vel, kit, tune, decay})`. `kit`: `std`(MB.drum, 금속성은 조금 줄임) `lofi`(낮고 짧고 부드럽게) `808`(길게 우는 킥) `chip`(LFSR 잡음 + 계단 삼각파). 이름 `GN.DRUM_NAMES`. **버스 없이 MB.out에 바로 보낼 때는 vel 0.7 이하**(기본 킥·스네어는 vel 0.9에서 −1 dBFS).
- `GN.texture("vinyl"|"rain"|"wind"|"waves", {ctx, dest, when, level, fade})` → `{release(t, rr), set(level), kind}` 잡음으로 만든 소리 풍경. `GN.TEXTURES`.
- `GN.fx.riser(ctx, dest, when, dur, {level})`, `GN.fx.impact(ctx, dest, when)`.
- `GN.driveCurve(k)`, `GN.crushCurve(bits)` WaveShaper 곡선.

### 믹스 버스
- `GN.bus({reverb:{time, mix, pre, damp}, delay:{time(초), fb, mix, lp}, lofi:{wobble, drive, crush(비트), lp, hp}, gain, pump, ctx, dest})`.
  - `bus.track(id, {gain, pan, rev, dly, duck, mute, solo})` → `{input, set(p), level(), state, audible}`. 악기는 `track(id).input`에 연결(재생기가 알아서 한다).
  - `bus.set({reverb, delay, lofi, gain, pump})`, `setReverb`(두 컨볼버를 크로스페이드하므로 재생 중에 바꿔도 끊기지 않는다), `setDelay`(핑퐁, 되먹임 안에 저역 통과), `setLofi`(테이프 흔들림 = 변조 지연 0.55 Hz·6.3 Hz, tanh 포화, 비트 깎기, 고역·저역 자르기).
  - `bus.kick(when, spb, depth, release)` → `duck:true` 트랙을 잠깐 눌렀다 놓는다(사이드체인 펌핑 흉내, 깊이 `pump`, 되돌아오는 시상수 `pumpRelease` 기본 0.22박). 재생기가 킥마다 부른다.
  - `GN.impulse(ctx, {time, pre, damp})` 합성 잔향. 에너지를 1로 정규화하므로 잔향의 크기는 `mix`만으로 정해진다.
  - ctx를 OfflineAudioContext로 주면 같은 버스가 렌더링에 쓰인다(그때는 실시간 마스터와 같은 이득 0.8 → 리미터를 버스 안에 둔다).

### 재생기와 렌더
- 사건(event): 음 `{t(박), d, m, vel, inst, track, role, opts, legato}` · 드럼 `{t, drum, vel, kit, tune, decay, track}` · 함수 `{t, fn(when, ctx, dest, spb, bus) → 핸들|null, track}`. `GN.playEvent(ctx, bus, ev, when, spb)`.
- `GN.swingTime(t, s, unit)` 스윙(0.5 곧은 박, 0.667 셋잇단, unit 0.5 = 8분, 0.25 = 16분).
- `GN.player({bpm, beatsPerBar, swing, swingUnit, generate(bar, info) → [사건], bus(버스|함수), kit, loopBars, bars, humanize:{time(ms)}, ahead, onGenerate(bar, evs, rec), onBar(bar, evs, rec), onEvent(ev, when), onFrame(pos), onStart, onStop(ended), onEnd})` → `{start(fromBar), stop(), toggle(), cut(), releaseHeld(), position(), running, nextBar, bus, records}`.
  - 마디가 시작하기 `ahead`초(기본 0.35) 전에 `generate`로 그 마디를 **짓고**, 음은 0.12초 앞까지만 예약한다. 파라미터를 바꾸면 **다음 마디부터** 반영된다(마디 단위 양자화). `cut()`은 지금 마디를 끊고 곧바로 다음 마디로(즉시 전환).
  - `info = {bar, first(시작 뒤 첫 마디), spb, bpb, time, bpm}`, `pos = {bar, beat, bpb, pos(마디 + 비율), time, rec}`. `onGenerate`는 지은 즉시(미리 그리기용), `onBar`는 그 마디가 울리기 시작할 때 불린다.
  - `fn` 사건이 돌려준 핸들(소리 풍경 등)은 정지할 때까지 살아 있다.
- `GN.render({bars, bpm, beatsPerBar, swing, swingUnit, generate, busOpts, tracks:{id:{…}}, kit, tail, sr})` → `Promise<AudioBuffer>`(스테레오, 끝 tail초 페이드). `GN.wav(buf)` → 16비트 WAV Blob, `GN.download(blob, name)`, `GN.levels(buf)` → `{peak, rms}`(dBFS), `GN.wavButton(btn, () => renderOpts, {msg, name})`.
- `GN.midi(사건(절대 박), {bpm, ppq, name, beatsPerBar})` → 표준 MIDI 파일(형식 1) `Uint8Array`. 트랙 이름마다 MIDI 트랙 하나, 드럼은 10번 채널(GM 드럼 번호), 음색은 가까운 GM 악기 번호. `GN.midiBlob(…)` → Blob. DAW에서 이어 편곡할 때 쓴다.

### 생성기
- `GN.metric(t, bpb)` 박 위치의 무게(첫 박 1, 4/4 셋째 박 0.8, 박 0.6, 8분 엇박 0.38, 16분 0.2).
- `GN.DRUMS` 확률 그리드(`lofi house synthwave chip bossa halftime` → `{name, kit, fill, rows:{악기:[16칸 확률]}, vel, minE}`), `GN.drumBar(style|그리드, r, {energy, bpb, kit, density, fill, fillBeats, fillType("snare"|"toms"|"chip"), crash, mute})`.
- `GN.bassBar(style, chord, next, r, {bpb, oct, energy, span, spanPos})`, 스타일 `GN.BASS_STYLES`(`whole drone lofi root8 octave offbeat walk bounce`).
- `GN.compBar(style, chord, voicing, r, {bpb, energy, span, spanPos, range, rate})`, 스타일 `GN.COMP_STYLES`(`pad half lofi stabs pulse8 arpUp arpDown arpUpDown arpRandom alberti ballad strum chipArp`).
- `GN.motif.make(r, {bpb, density, grid, rest})` → `{rhythm, steps}`, `GN.motif.realize(M, chord, K, {anchor, range, invert, vel})`, `GN.motif.transform(notes, "transpose"|"invert"|"retrograde"|"augment"|"diminish"|"sequence", {key, k, times, length})`.
- `GN.melody({key, chords, bars, bpb, r, density, grid, chordTone, leap, range, contour(t01)→0–1, T, reversal, rest, cadence, start})` → `[{t, d, m, vel, ct, strong, p}]` 가중치 방식 선율.

### BGM 엔진
- `GN.ROLES`(`drums bass comp pad arp melody texture fx` → 이름·색), `GN.color(role)`.
- `GN.FORMS`(`loop tiny short(32마디) long(52마디)` → `[이름, 마디, 에너지]` 목록). `GN.band`는 시드에서 선법·조·진행·템포를 늘 같은 순서로 뽑으므로 조만 바꿔도 진행·템포는 그대로다.
- `GN.GENRES`(`lofi ambient synthwave chiptune house piano` → `{name, en, desc, bpm:[lo,hi], gain, swing, swingUnit, modes, roots, progs, chordBars, kit, pump, fx:{reverb, delay(beats), lofi}, tracks:[{id, role, name, inst, style, range, voicing, on(이 에너지부터), gain, pan, rev, dly, duck, density, grid, oct, kind, level, opts, rate}]}`), `GN.GENRE_KEYS`.
- `GN.band(genre|레시피, {seed, root, mode, prog, bpm, swing, chordBars, form, energy(수|fn(bar)), layers:{트랙: false}, tracks, trackPatch:{트랙:{…}}, reverb, delay, lofi, pump, gain, transitions, fills})` → `B`
  - `transitions:false`면 구간 전환의 필인·라이저·크래시를, `fills:false`면 4마디마다의 필인을 끈다. 필인 사건에는 `fill:true`, 크래시에는 `crash:true`, 라이저에는 `riser:true`가 붙는다.
  - 레시피 객체를 직접 넘기면(`GN.band({...GN.GENRES.lofi, bpm:[90,90]}, …)`) 장르를 섞거나 고친 새 레시피를 쓸 수 있다.
  - `B.bar(bar, info)` 사건(결정적: 같은 시드·설정·마디면 같은 음), `B.chordAt/chordIndex/sectionAt/energyAt(bar)`, `B.isOn(track, bar)`, `B.length`(형식 없으면 Infinity), `B.key`, `B.chords`, `B.romans`, `B.bpm`(바꾸면 다음 마디부터), `B.tracks`, `B.voicings`, `B.busOpts()`, `B.trackOpts()`, `B.renderOpts(bars)`, `B.describe()`, `B.chordNames()`, `B.events(from, n)`(정적 그림용, 절대 박).
  - 선율은 4마디 프레이즈 × 형식 A A B A. 프레이즈 안에서 1·3마디, 2·4마디가 같은 동기를 쓰고 4마디째는 긴 화음음으로 맺는다. 구간이 바뀌기 직전 마디에는 필인과 라이저, 새 구간 첫 마디에는 크래시.
- `GN.live(() => 밴드, {onGenerate, onBar, onFrame, onStart, onStop})` → 재생기 + `mix(트랙, {gain, mute, solo})`(밴드를 바꿔도 유지), `bus`, `band()`. 밴드를 바꾸면 다음 마디부터 새 밴드가 연주하고, 앞 밴드의 소리 풍경은 페이드 아웃.
- `GN.exportBand(btn, () => 밴드, {bars, msg, name, mix})` WAV 내보내기 단추.

### 분석
- `GN.mono(notes)`, `GN.pcHist(notes, "count"|"dur")`, `GN.pcEntropy`, `GN.keyFind`(크럼핸슬–슈뮈클러) → `{root, mode, r, all}`, `GN.scaleConsistency` → `{score, root, mode}`, `GN.stepRatio`, `GN.intervalHist`, `GN.repetition(notes, n)`, `GN.selfSim(notes, {bpb, bars})`(마디 × 마디 코사인 유사도), `GN.corr`.
- `GN.tokens(notes, K, "deg"|"pitch"|"interval"|"degdur")` 선율 → 토큰.
- `GN.ngram(seqs, n, {alpha, backoff})` → `M.dist(ctx)` `[{tok, p, c, backoff}]` · `M.prob` · `M.sample(ctx, r, {T,k,p})` · `M.generate(r, {len, prefix, T, k, p})` · `M.logProb(seq)`(비트) · `M.perplexity(seqs)` · `M.size()` · `M.seen(ctx)`.
- `GN.longestCopy(seq, corpusSeqs)` → `{len, song, at, start}` 가장 길게 베낀 구간.

### 위젯
- `GN.roll(canvas, {bpb, lo, hi, live, bars, aspect, minHeight, maxHeight, empty})` 피아노 롤. 정적: `set(사건, 박)`, `at(박)`. 실시간(`live:true`): `push(마디, 사건, 화음 이름)`, `at(pos)`(pos = 마디 + 비율, 재생 위치가 70% 지점에 고정되고 새로 지은 마디가 오른쪽에서 들어온다), `clear()`. 사건의 `role`로 색, `dim`이면 흐리게, 드럼은 아래 네 줄 띠.
- 그리기 함수(MB.canvas 안에서): `GN.drawProbs(ctx, box, [{label, p, color, hl}], {max, fmt})`, `GN.drawHeat(ctx, box, M, {rows, cols, max, fmt, color})` → `{cell(i,j), hit(x,y)}`.
- `GN.mixerUI(sel, {tracks: () => [...], live: () => lv})`(뮤트·솔로·음량·미터), `GN.seedUI(input, dice, onChange)`, `GN.pick(sel, items|장르 키, {sel, onChange})`, `GN.legend(sel, tracks)`, `GN.btn(sel, on)`.
- CSS: `.gn-pick`, `.gn-seed`, `.gn-legend`, `.gn-now`(지금 상태 한 줄), `.gn-toks .gn-tok.k-bar|k-pos|k-pitch|k-dur|k-vel|k-on|k-off|k-shift`, `.gn-card`(레시피 카드), `.gn-form .sec(--e)`(형식 타임라인), `.gn-steps .cell.p(--p, data-p)`(확률 스텝), `.gn-big`, `.gn-row`, `.gn-grid2`.

같은 기능을 장마다 다시 만들지 않는다. 장 고유의 모델(예: 주사위 왈츠 표, L-시스템, 셀룰러 오토마타, 작은 신경망, 잔차 벡터 양자화, 확산 디노이저)만 페이지 스크립트에 둔다.

## 소리 엔진 메모

- 레벨: 장르 밴드는 버스 출력에서 RMS −21…−22 dBFS, 최댓값 −4…−10 dBFS로 맞춰 두었다(`GN.GENRES[*].gain`). 실시간 마스터(이득 0.8 → 리미터 문턱 −6 dBFS)를 크게 누르지 않는다. 장에서 트랙 음량을 올릴 때도 한 시뮬레이터가 마스터 앞에서 0 dBFS를 넘지 않게 한다.
- `MB.adsr`·`MB.releaser`는 릴리스 상태를 추적한다. 정지 단추·`MB.stopAll()`·재생기 정지로 여러 번 release해도 튀지 않는다. 모드 합성 음색(말렛·칼림바·오르골)은 음 길이가 짧아도 울림이 남도록 기본 릴리스가 길고, 정지할 때는 빠르게 끈다.
- 재생 중에 `ConvolverNode.buffer`를 다시 넣거나 소리가 흐르는 연결을 `disconnect()`하지 않는다. 잔향은 `bus.setReverb`(크로스페이드)로 바꾼다.

## 검사
```bash
npm test                                   # 수식 렌더러·링크·소스 규칙
node tools/browser-check.cjs generative/    # 콘솔 오류·360px 가로 넘침 (Playwright)
```
