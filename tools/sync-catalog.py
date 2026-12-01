#!/usr/bin/env python3
"""Generate the shelf from imported books and the future-volume roadmap."""
import json
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
books = json.loads((ROOT / 'migration/books.json').read_text())['books']
# Books written here rather than imported. Keep these fields in sync with the book's own book.json.
LOCAL_BOOKS = [{
    'id': 'guitarbook', 'code': 'GTR', 'title': 'GuitarBook', 'subtitle': '기타 교과서',
    'headline': '줄 하나에서 나만의 연주까지',
    'description': '현의 물리와 튜닝, 지판과 TAB, 오픈·바레 코드와 CAGED, 스트로크와 코드 진행, 스케일과 리드 테크닉, 핑거스타일, 일렉 톤까지 — 브라우저의 가상 기타로 직접 튕기고 긁으며 배우는 기타 교과서.',
    'url': 'https://music.euiyun.com/guitar/', 'repo': 'https://github.com/geniuskey/music-books', 'field': 'music',
    'status': 'published', 'level': '입문', 'stage': 'instruments', 'slug': 'guitar', 'legacyUrl': None,
    'color': '#9a6237', 'colorDark': '#d9a066', 'motif': 'guitar',
    'topics': ['지판·TAB', '코드·CAGED', '스트로크', '스케일·솔로', '핑거스타일', '일렉 톤'],
}, {
    'id': 'pianobook', 'code': 'PNO', 'title': 'PianoBook', 'subtitle': '피아노 교과서',
    'headline': '건반 위에서 만나는 화성과 선율',
    'description': '해머와 현의 물리, 건반과 악보 읽기, 운지와 터치, 음계와 화음, 왼손 반주와 코드 진행, 재즈 보이싱, 페달과 표현, 블루스와 스타일 반주까지 — 브라우저의 가상 피아노로 직접 누르고 들으며 배우는 피아노 교과서.',
    'url': 'https://music.euiyun.com/piano/', 'repo': 'https://github.com/geniuskey/music-books', 'field': 'music',
    'status': 'published', 'level': '입문', 'stage': 'instruments', 'slug': 'piano', 'legacyUrl': None,
    'color': '#7256a6', 'colorDark': '#b49cf0', 'motif': 'piano',
    'topics': ['건반·악보', '운지·터치', '음계·화음', '반주 패턴', '재즈 보이싱', '페달·표현'],
}, {
    'id': 'drumbook', 'code': 'DRM', 'title': 'DrumBook', 'subtitle': '드럼 교과서',
    'headline': '첫 박자에서 나만의 그루브까지',
    'description': '막과 심벌의 물리, 그립과 스트로크, 박의 세분과 드럼 악보, 루디먼트, 록·16비트·셔플·장르 그루브, 필인과 곡의 구조, 홀수 박자와 폴리리듬, 튜닝과 타이밍의 과학까지 — 브라우저의 가상 드럼으로 직접 두드리며 배우는 드럼 교과서.',
    'url': 'https://music.euiyun.com/drums/', 'repo': 'https://github.com/geniuskey/music-books', 'field': 'music',
    'status': 'published', 'level': '입문', 'stage': 'instruments', 'slug': 'drums', 'legacyUrl': None,
    'color': '#ae4954', 'colorDark': '#f0848e', 'motif': 'drums',
    'topics': ['리듬·악보', '루디먼트', '그루브', '필인', '장르', '타이밍'],
}, {
    'id': 'bassbook', 'code': 'BAS', 'title': 'BassBook', 'subtitle': '베이스 교과서',
    'headline': '낮은 한 줄에서 밴드를 떠받치는 그루브까지',
    'description': '굵은 현의 물리와 튜닝, 4도 지판과 TAB·낮은음자리표, 근음과 코드톤, 반음 어프로치와 워킹 베이스, 킥 드럼과 맞물리는 그루브, 모타운부터 펑크까지의 장르 베이스라인, 슬랩과 톤까지 — 브라우저의 가상 베이스로 직접 뜯으며 배우는 베이스 교과서.',
    'url': 'https://music.euiyun.com/bass/', 'repo': 'https://github.com/geniuskey/music-books', 'field': 'music',
    'status': 'published', 'level': '입문', 'stage': 'instruments', 'slug': 'bass', 'legacyUrl': None,
    'color': '#2f7d6b', 'colorDark': '#5fc7ab', 'motif': 'bass',
    'topics': ['지판·TAB', '근음·코드톤', '워킹 베이스', '그루브', '장르 라인', '슬랩·톤'],
}, {
    'id': 'ensemblebook', 'code': 'ENS', 'title': 'EnsembleBook', 'subtitle': '합주 교과서',
    'headline': '악기 하나에서 오케스트라의 울림까지',
    'description': '소리의 덧셈과 맥놀이, 현·목관·금관·타악기의 음색 물리, 총보와 조옮김 악기, 현악 4중주와 실내악, 오케스트라의 편성과 무대·홀, 음색의 섞임과 마스킹, 화음 배치와 텍스처까지 — 브라우저의 가상 합주단으로 여러 악기를 직접 섞어 들으며 배우는 합주 교과서.',
    'url': 'https://music.euiyun.com/ensemble/', 'repo': 'https://github.com/geniuskey/music-books', 'field': 'music',
    'status': 'published', 'level': '입문', 'stage': 'ensemble', 'slug': 'ensemble', 'legacyUrl': None,
    'color': '#3d5a99', 'colorDark': '#93b1f2', 'motif': 'ensemble',
    'topics': ['악기의 음색', '총보·조옮김', '현악 4중주', '오케스트라·무대', '블렌드·마스킹', '오케스트레이션'],
}, {
    'id': 'genbook', 'code': 'GEN', 'title': 'GenBook', 'subtitle': '생성 음악 교과서',
    'headline': '규칙과 우연, 그리고 AI가 짓는 배경음악',
    'description': '확률 분포와 시드, 리듬·화성·선율 생성기, 문법과 셀룰러 오토마타, 기계음으로 만드는 BGM 음색과 로파이 처리, 레이어와 곡 구조, 장르 레시피, 끝없는 앰비언트와 게임의 적응형 음악, 토큰·신경망·오디오 코덱·확산 모델, 평가와 저작권까지 — 브라우저의 생성 엔진으로 직접 지어 들으며 배우는 생성 음악 교과서.',
    'url': 'https://music.euiyun.com/generative/', 'repo': 'https://github.com/geniuskey/music-books', 'field': 'music',
    'status': 'published', 'level': '입문', 'stage': 'generative', 'slug': 'generative', 'legacyUrl': None,
    'color': '#a3337f', 'colorDark': '#f28ac9', 'motif': 'generative',
    'topics': ['확률·시드', '리듬·화성·선율 생성', '음색·로파이', '편곡·장르 BGM', '게임 적응형 음악', 'AI 작곡·저작권'],
}]
books = books + LOCAL_BOOKS
catalog = []
for book in books:
    entry = {k: book[k] for k in ('id','title','subtitle','headline','description','stage','status','color','colorDark','topics','motif','code','legacyUrl','slug')}
    entry['url'] = book['slug'] + '/'
    pages = list((ROOT / book['slug'] / 'chapters').glob('*.html'))
    entry['chapters'] = len(pages)
    entry['simulators'] = sum(p.read_text().count('class="sim"') for p in pages)
    catalog.append(entry)
catalog.extend(json.loads((ROOT / 'roadmap.json').read_text()))
# 서가 지도는 book.json의 map에 있다. 묶음 하나가 stage 여러 개를 담을 수 있고(stages), 모든 책은 한 묶음에 든다.
shelf = json.loads((ROOT / 'book.json').read_text())
shelf_map = shelf['map']
stages = [stage for group in shelf_map['groups'] for stage in group.get('stages', [group['id']])]
assert len(stages) == len(set(stages)), 'A stage sits in two map groups'
ids = {book['id'] for book in catalog}
missing = [book['id'] for book in catalog if book['stage'] not in stages]
assert not missing, f'Books without a map group: {missing}'
for a, b, reason in shelf_map['links']:
    assert a in ids and b in ids and a != b and reason.strip(), f'Bad map link: {a} → {b}'

dump = lambda value: json.dumps(value, ensure_ascii=False, indent=2)
shelf_info = {key: shelf[key] for key in ('id', 'title', 'url')} | {'coverTitles': shelf.get('coverTitles', {})}
(ROOT / 'catalog.js').write_text('/* Generated by tools/sync-catalog.py. Text: CC BY 4.0. */\n'
                                 f'window.MUSIC_BOOKS = {dump(catalog)};\nwindow.MUSIC_MAP = {dump(shelf_map)};\n'
                                 # shared/js/shelf.js(공통 파일)가 읽는 서가 설정
                                 f'window.SHELF = Object.assign({dump(shelf_info)}, {{ books: window.MUSIC_BOOKS, map: window.MUSIC_MAP }});\n')
(ROOT / 'catalog.json').write_text(dump({
    'format': 'euiyun-shelf/1',
    'shelf': {key: shelf[key] for key in ('id', 'title', 'url', 'field')},
    'map': shelf_map,
    'books': catalog,
}) + '\n')
print(f'Catalog: {len(books)} published, {len(catalog)-len(books)} planned')
