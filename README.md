# MusicBooks · 음악 교과서 서가

음악 분야의 여러 인터랙티브 교과서를 한 저장소에서 관리합니다. 홈은 SemiBooks의 책장·검색·분야 필터·실습·읽는 순서 구성을 따릅니다.

서비스 주소: **https://music.euiyun.com/**

| 책 | 경로 | 상태 |
|---|---|---|
| MusicBook · 음악 기초 | `/fundamentals/` | 공개, 18개 장 |
| GuitarBook · 기타 | `/guitar/` | 공개, 15개 장 |
| PianoBook · 피아노 | `/piano/` | 공개, 15개 장 |
| DrumBook · 드럼 | `/drums/` | 공개, 15개 장 |
| BassBook · 베이스 | `/bass/` | 공개, 15개 장 |
| EnsembleBook · 합주 | `/ensemble/` | 공개, 15개 장 |
| GenBook · 생성 음악 | `/generative/` | 공개, 17개 장 |

GuitarBook(`guitar/`)·PianoBook(`piano/`)·DrumBook(`drums/`)·BassBook(`bass/`)·EnsembleBook(`ensemble/`)은 이 저장소에서 직접 집필한 책으로, MusicBook(`fundamentals/`)의 엔진(`MB`)과 장 구성 규칙을 그대로 쓰고 악기 전용 엔진을 더했습니다. 기타는 `guitar/js/guitar.js`(`GT`: 가상 기타·지판·코드 다이어그램·TAB), 피아노는 `piano/js/piano.js`(`PN`: 물리 모델 근사 피아노 음원·댐퍼/소스테누토/소프트 페달·건반·큰보표 악보·운지·보이싱·반주 패턴·MIDI 입력), 드럼은 `drums/js/drums.js`(`DR`: 베셀 모드 막·스네어 와이어·공진 대역 잡음 워시 심벌로 합성한 가상 킷, 하이햇 열림과 초크, 플램·드래그·버즈, 드럼 악보·스텝 그리드·킷 그림, 그루브·루디먼트 사전, 스윙·휴머나이즈 스케줄러, 탭 타이밍 채점, MIDI 패드), 베이스는 `bass/js/bass.js`(`BS`: 가상 베이스·지판·TAB·낮은음자리표·라인 생성), 합주는 `ensemble/js/ensemble.js`(`EN`: 악기별 음색 모델·홀 잔향과 믹서·성부 배치·마스킹 분석)입니다. 집필 규칙은 [guitar/CONTRIBUTING.md](guitar/CONTRIBUTING.md), [piano/CONTRIBUTING.md](piano/CONTRIBUTING.md), [drums/CONTRIBUTING.md](drums/CONTRIBUTING.md), [bass/CONTRIBUTING.md](bass/CONTRIBUTING.md), [ensemble/CONTRIBUTING.md](ensemble/CONTRIBUTING.md)를 참고하세요.

GenBook(`generative/`)은 같은 `MB` 엔진 위에 생성 음악 엔진 `generative/js/gen.js`(`GN`: 시드 난수와 분포 다듬기, 조·로마 숫자 화음·보이싱·끝을 정한 마르코프 진행, BGM 음색·칩튠 파형·드럼 키트·소리 풍경, 트랙·리버브·딜레이·로파이·사이드체인 버스, 마디 단위로 미리 짓는 재생기와 오프라인 WAV·MIDI 내보내기, 드럼·베이스·반주·동기·선율 생성기, 장르 레시피 → 밴드, n-그램 언어 모델과 분석 도구, 실시간 피아노 롤)를 더한 책입니다. 집필 규칙은 [generative/CONTRIBUTING.md](generative/CONTRIBUTING.md)를 참고하세요.

## 실행과 배포

```bash
npm ci
npm test
npm run build
python3 -m http.server 8000 --directory .book-dist
```

배포물은 `.book-dist/`입니다. GitHub Pages의 Source를 GitHub Actions로 설정하고, 커스텀 도메인 `music.euiyun.com`과 DNS를 연결합니다. `main`에 push하거나 Deploy Book 워크플로를 실행하면 검사·빌드 후 배포합니다. 이 저장소의 CNAME 설정만으로 DNS나 GitHub 설정이 자동 변경되지는 않습니다.

빌드에는 원본 저장소가 필요하지 않고, npm 패키지는 수식 렌더링용 `katex`와 공통 분석 태그용 `@euiyun/book`을 씁니다. `book.json`에 `meta`가 있는 책(MusicBook을 뺀 여섯 권)은 소스에 canonical·Open Graph·KaTeX 태그를 두지 않습니다. 빌드가 태그를 생성하고 수식을 미리 렌더링해 KaTeX 스타일시트만 붙입니다. 가져온 MusicBook(`fundamentals/`)은 오류 수정과 사이트 연결 외에는 원본과 같게 유지하며, 기존 CDN 의존성(수식·폰트)을 그대로 씁니다. 오디오는 책의 재생 버튼을 눌러 시작합니다.

## 원본 가져오기

`geniuskey/musicbook`의 추적 파일을 `fundamentals/`에 복사했습니다. 원본 본문·오디오 엔진·집필 도구·라이선스를 보존하고, 사이트 주소·테마 키·서가 연결을 새 경로에 맞췄습니다. 원본 Git 이력은 중첩하지 않고 `migration/import-state.json`에 원본 커밋과 파일 해시를 기록합니다. 원본 저장소와 기존 서비스는 변경하지 않습니다.

원본이 같은 상위 폴더의 `musicbook/`에 있을 때:

```bash
npm run import:check
python3 tools/import-books.py --write
npm run catalog
npm run sitemap
npm test
npm run build
```

이 저장소에서 먼저 고쳐 원본과 달라진 파일이 있습니다: `fundamentals/js/common.js`(ADSR 재릴리스·어택 중 릴리스, `MB.releaser`, 뜯는 소리의 릴리스, 입력 요소 이름 연결)와 몇몇 장의 그림·입력 요소 이름·장 정의. 엔진·그림·입력 요소 이름 수정은 원본에도 옮겼습니다(`musicbook` c3d3ba5). 장 정의와 사이트 연결은 이 저장소에만 있어서, 이 파일들은 자동 갱신되지 않습니다.

가져오기 도구는 통합본의 로컬 수정 덮어쓰기와 원본에서 삭제된 파일의 자동 삭제를 거부합니다. 양쪽에서 수정한 파일은 먼저 직접 병합해야 합니다.

## 새 책 추가

책마다 `{slug}/index.html`, `{slug}/chapters/`, `{slug}/book.json`을 두고 `book.json`의 `books` 목록에 등록합니다. 외부 저장소에서 가져오는 책은 `migration/books.json`에 원본과 slug, 표지 정보를 추가합니다. `tools/sync-catalog.py`는 이 목록에서 공개 책을 생성하며, 로컬에서 새로 집필하는 책은 생성기의 `LOCAL_BOOKS`에 메타데이터를 추가합니다.

`roadmap.json`은 아직 공개되지 않은 책 목록입니다(현재 비어 있음). 책을 공개할 때 해당 예정 항목을 제거하고 `npm run catalog`와 `npm run sitemap`을 실행합니다. 생성된 `catalog.js`·`catalog.json`·`sitemap.xml`은 직접 편집하지 않으며, 오래되면 `npm test`가 실패합니다. 새 책은 각 책 `js/common.js`의 서랍·푸터 “함께 읽기”와 홈(`index.html`)의 실험 카드·읽는 순서에도 추가합니다.

브라우저 검사(콘솔 오류·360px 넘침·입력 요소 이름)는 Playwright가 있을 때 `node tools/browser-check.cjs [경로 필터]`로 실행합니다.

## 라이선스

코드는 MIT, 교육 콘텐츠는 CC BY 4.0입니다. [라이선스 안내](LICENSE.md)와 각 책의 저작권 표시를 참고하세요.
