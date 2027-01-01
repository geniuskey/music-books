/* Copyright (c) 2026 geniuskey and euiyun books contributors. MIT. */
/* 공통 파일: books 저장소 tools/shelf-kit/shelf.js가 원본이다. 고칠 때는 원본을 고치고 tools/sync-shelf-kit.py로 배포한다. */
/* 서가 홈: 분야·검색으로 고르는 책장, 대표 실험, 읽는 순서, 테마 전환 */
(function () {
  "use strict";
  // 서가마다 다른 값은 catalog.js의 window.SHELF(book.json에서 생성)에 있다.
  const shelf = window.SHELF || {};
  const books = shelf.books || [];
  const byId = new Map(books.map((b) => [b.id, b]));
  // 분야 버튼과 서가 지도는 book.json의 map에서 만든다. 묶음 하나가 stage 여러 개를 담을 수 있다.
  const shelfMap = shelf.map || { groups: [], links: [] };
  const groups = [{ id: "all", label: "전체", stages: [] },
    ...shelfMap.groups.map((g) => ({ id: g.id, label: g.name, stages: g.stages || [g.id] }))];
  // 표지에는 허브(books.euiyun.com)처럼 짧은 이름을 쓴다.
  const coverTitles = shelf.coverTitles || {};
  const esc = (value) => String(value || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const count = (group) => books.filter((b) => group.id === "all" || group.stages.includes(b.stage)).length;
  const titleOf = (book) => coverTitles[book.id] || (book.subtitle || book.title).replace(/ 교과서$/, "");
  // 표지 위에 제목이 있으므로 아래에는 영어 이름만 적는다(ArtBook 색채 → ArtBook).
  const nameOf = (book) => (/^\w+Book(?= )/.exec(book.title) || [book.title])[0];
  const grid = document.getElementById("book-grid"), search = document.getElementById("book-search"), filters = document.getElementById("filters");
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let selected = "all";

  // 책은 인기순으로 놓는다. 허브가 날마다 GA4로 세는 최근 28일 조회수(books 저장소 data/analytics.json)가 많은 책부터이고, 같거나 없으면 book.json 순서다.
  let ordered = books;
  const popular = fetch("https://books.euiyun.com/data/analytics.json").then((res) => res.json()).then(({ opens }) => {
    const views = new Map(opens.books.map((b) => [b.id, b.opens]));
    if (books.some((b) => views.has(b.id))) ordered = [...books].sort((a, b) => (views.get(b.id) || 0) - (views.get(a.id) || 0));
  }).catch(() => {});
  const order = document.createElement("span");
  order.className = "order"; order.textContent = "인기순"; order.title = "최근 28일 동안 많이 본 책부터";
  document.getElementById("book-count").after(order);

  // 네 권 이하면 표지 옆에 소개를 적고 분야·검색 줄은 뺀다. 그보다 많으면 책 수로 한 줄에 놓을 수를 정한다(shelf.css).
  const few = books.length <= 4;
  grid.classList.toggle("few", few);
  grid.dataset.n = books.length > 9 ? "many" : books.length;
  if (few) filters.closest(".shelf-controls").hidden = true;

  const chapters = books.reduce((n, b) => n + (b.chapters || 0), 0);
  const simulators = books.reduce((n, b) => n + (b.simulators || 0), 0);
  const planned = books.filter((b) => b.status === "planned").length;
  document.getElementById("stats").innerHTML = `<span>책 <b>${books.length - planned}</b>권</span>${planned ? ` <span>준비 예정 <b>${planned}</b>권</span>` : ""} <span>장 <b>${chapters}</b>개</span>${simulators >= 100 ? ` <span>시뮬레이터 <b>${(Math.floor(simulators / 100) * 100).toLocaleString("ko-KR")}</b>개 이상</span>` : ""}`;
  filters.innerHTML = groups.map((g) => `<button type="button" data-filter="${g.id}" aria-pressed="${g.id === selected}">${esc(g.label)} <span>${count(g)}</span></button>`).join("");

  function card(book) {
    const title = titleOf(book), writing = book.status === "writing", soon = book.status === "planned";
    // 본문 검색(서가의 search.js)이 있으면 책마다 찾은 건수를 붙인다. readLink는 book.json의 서가 설정이다.
    const found = window.SHELF_SEARCH_HITS?.get(book.slug);
    const cover = `${soon || writing ? `<b>${soon ? "준비 예정" : "집필 중"}</b>` : ""}<strong>${esc(title)}</strong><span class="book-art" aria-hidden="true">${window.coverArt ? window.coverArt(book.motif) : ""}</span><span class="book-foot"><span>${esc(nameOf(book))}</span></span>`;
    const meta = soon ? "<span>아직 공개되지 않았습니다</span>" : `${found ? `<span class="found">본문 ${found.toLocaleString("ko-KR")}건</span>` : ""}<span>${book.chapters || 0}장</span>${few && book.simulators ? `<span>시뮬레이터 ${book.simulators.toLocaleString("ko-KR")}개</span>` : ""}${writing ? '<span class="writing">집필 중</span>' : ""}${book.legacyUrl ? `<a href="${esc(book.legacyUrl)}" target="_blank" rel="noopener" aria-label="${esc(book.title)} 기존 사이트에서 읽기 (새 탭)">기존 사이트 ↗</a>` : ""}${shelf.readLink ? `<a href="${esc(book.url)}" aria-label="${esc(book.title)} 읽기">읽기 →</a>` : ""}`;
    const headline = book.headline || book.description;
    const label = few ? `<p>${soon ? `<span class="book-title">${esc(headline)}</span>` : `<a class="book-title" href="${esc(book.url)}">${esc(headline)}</a>`}${esc(book.description)}</p>` : `<p>${esc(headline)}</p>`;
    return `<article class="book${soon ? " planned" : writing ? " writing" : ""}" data-book="${esc(book.id)}" style="--c:${esc(book.color || "#2f5f96")}">
      ${soon ? `<div class="book-cover" aria-label="${esc(title)} · 준비 예정">${cover}</div>` : `<a class="book-cover" href="${esc(book.url)}" aria-label="${esc(title)} · ${esc(book.title)}${writing ? " (집필 중)" : ""} 읽기">${cover}</a>`}
      <div class="book-label">${label}<div class="book-meta">${meta}</div></div>
    </article>`;
  }

  function render() {
    const group = groups.find((g) => g.id === selected);
    const words = search.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const found = window.SHELF_SEARCH_HITS;
    const hits = ordered.filter((b) => (selected === "all" || group.stages.includes(b.stage)) && (found?.get(b.slug) || words.every((word) =>
      [b.title, b.subtitle, titleOf(b), b.headline, b.description, ...(b.topics || [])].join(" ").toLocaleLowerCase().includes(word))));
    // 본문 검색이 지금 고른 분야 안에서 찾도록 stage를 알려 준다.
    filters.dataset.stages = group.stages.join(",");
    grid.innerHTML = hits.map(card).join("");
    document.getElementById("book-count").textContent = hits.length < books.length ? `${hits.length}권` : "";
    order.hidden = ordered === books;
    document.getElementById("empty").hidden = hits.length !== 0;
    filters.querySelectorAll("button").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.filter === selected)));
  }
  filters.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-filter]");
    if (!button) return;
    selected = button.dataset.filter;
    render();
  });
  // 본문 검색(ShelfSearch)이 있으면 결과가 나올 때(shelf:search) 다시 그린다.
  search.addEventListener("input", () => { if (!window.ShelfSearch) render(); });
  document.addEventListener("shelf:search", render);
  search.addEventListener("keydown", (event) => { if (event.key === "Escape") { search.value = ""; render(); } });

  // 책 이름 앞의 작은 표지는 색으로 어느 책인지 알린다.
  const paint = (el, book) => { el.style.setProperty("--c-light", book.color); el.style.setProperty("--c-dark", book.colorDark || book.color); };
  const mini = '<span class="sq" aria-hidden="true"></span>';

  // 서가 지도: 묶음을 읽는 순서대로 잇고, 책 사이 연결은 접어 둔다. 책은 바로 위 책장에 있어 되풀이하지 않는다.
  const mapEl = document.getElementById("shelf-map");
  if (mapEl && shelfMap.groups.length) {
    const chip = (book) => (book ? `<a href="${esc(book.url)}" style="--c-light:${esc(book.color)}">${mini}${esc(titleOf(book))}</a>` : "");
    const links = shelfMap.links.map(([a, b, reason]) => `<li><span class="path">${chip(byId.get(a))}<i aria-label="에서">→</i>${chip(byId.get(b))}</span>${esc(reason)}</li>`).join("");
    mapEl.innerHTML = `<ol class="map-groups" style="--n:${shelfMap.groups.length}">${shelfMap.groups.map((g) => `<li><b>${esc(g.name)}</b><p>${esc(g.desc)}</p></li>`).join("")}</ol>`
      + (links ? `<details class="map-more"><summary>책 사이 연결 ${shelfMap.links.length}개</summary><ul class="map-links">${links}</ul></details>` : "");
  }

  // 읽는 순서 카드: 넓은 화면에서는 마지막 줄에 한 장만 남지 않게 3칸이나 4칸(--cols)으로 놓는다.
  // 휴대전화에서는 옆으로 넘기고, 다섯 장이 넘으면 두 줄(--rows)로 놓는다.
  const routes = document.querySelector(".path-list");
  if (routes) {
    const n = routes.children.length;
    routes.style.setProperty("--cols", n === 4 || n > 6 ? 4 : 3);
    routes.style.setProperty("--rows", n > 5 ? 2 : 1);
  }

  // 실험 카드와 읽는 순서의 장 이름에 책 색을 입힌다. 장 이름만으로는 어느 책인지 몰라 도움말로도 알린다.
  document.querySelectorAll(".experiment[data-book], .path a[data-book]").forEach((el) => {
    const book = byId.get(el.dataset.book);
    if (!book) return;
    paint(el, book);
    // 실험 카드 아래 책등에는 표지처럼 한글 제목과 영어 이름을 적는다.
    const spine = el.querySelector(".experiment-book");
    if (spine) { const title = titleOf(book), name = nameOf(book); spine.innerHTML = `<b>${esc(title)}</b>${name === title ? "" : ` <small>${esc(name)}</small>`}`; return; }
    if (!el.textContent.includes(titleOf(book))) el.title = book.title;
    el.insertAdjacentHTML("afterbegin", mini);
  });

  // 대표 실험: 여덟 장까지는 한 줄, 더 많으면 두 줄로 놓고 옆으로 넘긴다. 읽는 순서가 옆에 서는 FHD 화면(-w)에서는 그 높이만큼 줄을 늘린다.
  // 줄 수(--rows)와 한눈에 보이는 열 수(--fit)를 적어 두면 shelf.css가 화면 폭에 맞춰 고른다.
  const deck = document.getElementById("experiments");
  const total = deck.children.length;
  const layout = (rows, suffix) => { deck.style.setProperty("--rows" + suffix, rows); deck.style.setProperty("--fit" + suffix, Math.min(6, Math.ceil(total / rows))); };
  layout(total > 8 ? 2 : 1, "");
  layout(total > 12 ? 3 : total > 6 ? 2 : 1, "-w");
  deck.tabIndex = 0; deck.setAttribute("role", "region"); deck.setAttribute("aria-label", "대표 실험 목록");
  const nav = document.createElement("div");
  nav.className = "shelf-nav"; nav.hidden = true;
  nav.innerHTML = [["이전", "m14 6-6 6 6 6"], ["다음", "m10 6 6 6-6 6"]].map(([label, path]) => `<button type="button" class="btn icon" aria-label="${label} 실험"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg></button>`).join("");
  deck.previousElementSibling.append(nav);
  const [prev, next] = nav.children;
  const updateNav = () => {
    const max = deck.scrollWidth - deck.clientWidth;
    nav.hidden = max <= 1; prev.disabled = deck.scrollLeft <= 1; next.disabled = deck.scrollLeft >= max - 1;
  };
  nav.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    const gap = parseFloat(getComputedStyle(deck).columnGap) || 0, step = deck.firstElementChild.getBoundingClientRect().width + gap;
    const page = Math.max(1, Math.floor((deck.clientWidth + gap) / step));
    deck.scrollTo({ left: (Math.round(deck.scrollLeft / step) + (button === next ? page : -page)) * step, behavior: reduceMotion.matches ? "instant" : "smooth" });
  });
  deck.addEventListener("scroll", updateNav, { passive: true });
  new ResizeObserver(updateNav).observe(deck);

  const moon = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
  const sun = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"/></svg>';
  // 테마 저장 키: 보통 서가 주소의 첫 이름(medical.euiyun.com → medical-theme), 다르면 book.json의 themeKey. index.html 첫 스크립트와 같아야 한다.
  const themeKey = shelf.themeKey || (shelf.url ? new URL(shelf.url).hostname.split(".")[0] : "shelf") + "-theme";
  const theme = document.getElementById("theme");
  const dark = () => document.documentElement.dataset.theme ? document.documentElement.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  // 직접 고른 테마에서는 휴대전화 브라우저의 위쪽 색도 머리말 색에 맞춘다.
  function paintBrowser() {
    if (!document.documentElement.dataset.theme) return;
    const color = getComputedStyle(document.documentElement).getPropertyValue("--bar").trim();
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => { meta.content = color; });
  }
  function paintTheme() { paintBrowser(); theme.innerHTML = dark() ? sun : moon; theme.setAttribute("aria-label", dark() ? "라이트 모드로 전환" : "다크 모드로 전환"); }
  function setTheme(value) { document.documentElement.dataset.theme = value; try { localStorage.setItem(themeKey, value); } catch (e) {} paintTheme(); }
  theme.addEventListener("click", () => setTheme(dark() ? "light" : "dark"));
  // 서가 검사 도구가 테마를 바꿔 볼 수 있게 연다(art-books tools/check.py 등).
  window.ShelfHome = { setTheme };
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paintTheme);
  paintTheme();
  // 놓은 책이 뒤늦게 자리를 옮기지 않게, 조회수가 올 때까지 책장을 감춰 둔다. 0.8초 안에 오지 않으면 book.json 순서로 보여 준다.
  grid.style.visibility = "hidden";
  render();
  Promise.race([popular, new Promise((done) => setTimeout(done, 800))]).then(() => { render(); grid.style.visibility = ""; });

  const structured = document.createElement("script"); structured.type = "application/ld+json";
  structured.textContent = JSON.stringify({ "@context": "https://schema.org", "@type": "BookSeries", name: shelf.title, url: shelf.url, inLanguage: "ko", hasPart: books.filter(b => b.status !== "planned").map((b) => ({ "@type": "Book", name: b.title + " · " + b.subtitle, url: new URL(b.url, shelf.url).href })) });
  document.head.append(structured);
})();
