/* WatchVault screens. Data and lookups live in core.js. */
"use strict";

const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ICON = {
  back: '<svg viewBox="0 0 24 24"><path d="m15 18-6-6 6-6"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="m6 15 6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  more: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></svg>',
};
const SORTS = [
  { id: "updated", label: "Recently updated" }, { id: "added", label: "Recently added" },
  { id: "title", label: "Title" }, { id: "score", label: "My score" }, { id: "year", label: "Release year" },
];

const UI = { tab: "movie", status: "all", filter: "", stack: [] };

function toast(msg, ms = 2200) {
  const t = $("#toast");
  t.textContent = msg; t.classList.add("show");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), ms);
}
/* Always dark, whatever the phone is set to (rule for every app). */
function setTheme() { document.documentElement.dataset.theme = "dark"; }
function fmtScore(v) { return v == null ? "" : (Number.isInteger(v) ? String(v) : v.toFixed(1)); }
function starsFor(v) {
  if (v == null) return '<span style="color:var(--dim)">Not rated</span>';
  const n = v / 2; let s = "";
  for (let i = 1; i <= 5; i++) s += n >= i ? "★" : n >= i - 0.5 ? "⯪" : "☆";
  return s;
}
function kindOf(id) { return KINDS.find(k => k.id === id); }
function statusLabel(id) { return (STATUSES.find(s => s.id === id) || {}).label || ""; }

/* ---------------- Library grid ---------------- */
function render() {
  document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === UI.tab));
  const isLib = UI.tab !== "settings";
  $("#addBtn").style.display = isLib ? "" : "none";
  $("#searchRow").style.display = isLib ? "" : "none";
  $("#chips").style.display = isLib ? "" : "none";
  $("#sortBtn").style.display = isLib ? "" : "none";
  if (!isLib) { $("#title").textContent = "Me"; renderMe(); maybeTip("settings"); return; }
  maybeTip(UI.tab);
  $("#title").textContent = kindOf(UI.tab).label;
  const mine = Store.items.filter(i => i.kind === UI.tab);
  const counts = { all: mine.length };
  for (const s of STATUSES) counts[s.id] = mine.filter(i => i.status === s.id).length;
  $("#chips").innerHTML = [{ id: "all", label: "All" }].concat(STATUSES).map(s =>
    `<button class="chip ${UI.status === s.id ? "on" : ""}" data-status="${s.id}">${s.label}<small>${counts[s.id]}</small></button>`).join("");
  const q = UI.filter.trim().toLowerCase();
  let list = mine.filter(i => (UI.status === "all" || i.status === UI.status) &&
    (!q || (i.title + " " + i.altTitle + " " + (i.series || "") + " " + (i.genres || []).join(" ")).toLowerCase().includes(q) || localMatch(q, [i.title, i.altTitle, i.series])));
  list = sortItems(list, Store.settings.sort);
  const main = $("#main");
  if (!list.length) {
    const what = kindOf(UI.tab).label.toLowerCase();
    main.innerHTML = installBanner() + (mine.length
      ? `<div class="empty"><b>Nothing here</b>No ${what} match.</div>`
      : `<div class="empty"><b>No ${what} yet</b>Tap + to search and add your first one.</div>`);
    return;
  }
  // Titles in a series share one card (even a series of one), placed where its first title sorts.
  const cards = [], seen = new Map();
  for (const i of list) {
    if (i.series) {
      if (!seen.has(i.series)) { seen.set(i.series, []); cards.push({ series: i.series }); }
      seen.get(i.series).push(i);
    } else cards.push({ item: i });
  }
  const html = c => c.item ? cardHtml(c.item) : seriesCardHtml(c.series, seen.get(c.series));
  if (UI.status !== "all") { main.innerHTML = installBanner() + `<div class="grid">${cards.map(html).join("")}</div>`; lazyPosters(main); return; }
  // All: one section per list (Watching, Completed, Plan to Watch, Dropped). A series goes where it stands as a whole.
  const groupOf = c => c.item ? c.item.status : seriesStatus(seen.get(c.series));
  main.innerHTML = installBanner() + STATUSES.map(s => {
    const cs = cards.filter(c => groupOf(c) === s.id);
    return cs.length ? `<div class="lsec" data-group="${s.id}"><h4>${esc(s.label)} <small>${cs.length}</small></h4><div class="grid">${cs.map(html).join("")}</div></div>` : "";
  }).join("");
  lazyPosters(main);
}
/* Where a series sits in the All view: Watching if anything is under way (or some done and some still planned),
   Completed when all done, Plan to Watch when nothing started, Dropped when all dropped. */
function seriesStatus(ms) {
  const has = st => ms.some(i => i.status === st);
  if (has("watching")) return "watching";
  if (ms.every(i => i.status === "dropped")) return "dropped";
  const live = ms.filter(i => i.status !== "dropped");
  if (live.every(i => i.status === "completed")) return "completed";
  if (live.every(i => i.status === "plan")) return "plan";
  return "watching";
}
function cardHtml(i) {
  const ep = episodeCount(i);
  const showBar = i.kind !== "movie" && i.status === "watching" && ep.total > 0;
  const sub = i.kind === "movie" ? (i.year || "") :
    i.status === "watching" ? progressShort(i) : [i.year, i.kind === "anime" ? i.format : ""].filter(Boolean).join(" · ");
  return `<button class="card" data-id="${esc(i.id)}">
    <div class="poster" data-poster="${i.hasPoster ? esc(i.id) : ""}">
      ${i.review.overall != null ? `<span class="badge">${fmtScore(i.review.overall)}</span>` : ""}
      ${i.favorite ? '<span class="fav">♥</span>' : ""}
      <span class="ph">${esc(i.title)}</span>
      ${showBar ? `<span class="bar"><i style="width:${Math.min(100, ep.watched / ep.total * 100)}%"></i></span>` : ""}
    </div>
    <div class="t">${esc(i.title)}</div><div class="s">${esc(sub)}</div></button>`;
}
function progressShort(i) {
  const last = lastWatched(i);
  if (!last) return "Not started";
  if (i.kind === "show" && showSeasons(i).length) return `S${last.n} E${last.e}`;
  const ep = episodeCount(i);
  return ep.total ? `Ep ${ep.watched} / ${ep.total}` : `Ep ${ep.watched}`;
}
function seriesCardHtml(name, shown) {
  const all = seriesMembers(Store.items, name);
  const info = seriesInfo(name) || {};
  const sc = info.review && info.review.overall != null ? info.review.overall : null;
  const cover = shown.slice().sort((a, b) => String(a.year || "9999").localeCompare(String(b.year || "9999")))[0];
  const watching = all.filter(i => i.status === "watching").length;
  const done = all.filter(i => i.status === "completed").length;
  const sub = `${all.length} title${all.length === 1 ? "" : "s"}` + (watching ? ` \u00b7 ${watching} watching` : done === all.length ? " \u00b7 all done" : "");
  return `<button class="card series" data-series="${esc(name)}">
    <div class="poster stack" data-poster="${cover.hasPoster ? esc(cover.id) : ""}">
      <span class="badge count">${all.length}</span>${sc != null ? `<span class="badge">${fmtScore(sc)}</span>` : ""}
      ${info.favorite ? '<span class="fav" style="top:28px">\u2665</span>' : ""}<span class="ph">${esc(name)}</span></div>
    <div class="t">${esc(name)}</div><div class="s">${esc(sub)}</div></button>`;
}
let _io = null;
function lazyPosters(root) {
  const els = root.querySelectorAll("[data-poster]:not([data-poster=''])");
  if (!("IntersectionObserver" in window)) { els.forEach(fillPoster); return; }
  if (_io) _io.disconnect();
  _io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { _io.unobserve(e.target); fillPoster(e.target); } }), { rootMargin: "400px" });
  els.forEach(el => _io.observe(el));
}
async function fillPoster(el) {
  const id = el.dataset.poster;
  if (!id || el.querySelector("img")) return;
  const u = await Posters.url(id);
  if (!u) return;
  const img = new Image();
  img.alt = ""; img.src = u;
  el.insertBefore(img, el.firstChild);
}

/* ---------------- Layer stack (pages and sheets) ---------------- */
function pushLayer(html, cls, onClose) {
  const layer = $("#layer");
  const wrap = document.createElement("div");
  wrap.className = "lyr";
  wrap.innerHTML = cls === "sheet" ? `<div class="scrim"></div><div class="sheet"><div class="grab"></div>${html}</div>` : `<div class="page">${html}</div>`;
  layer.appendChild(wrap);
  UI.stack.push({ el: wrap, onClose });
  if (cls === "sheet") wrap.querySelector(".scrim").onclick = () => popLayer();
  return wrap;
}
function popLayer() {
  const top = UI.stack.pop();
  if (!top) return false;
  top.el.remove();
  if (top.onClose) top.onClose();
  return true;
}
window.onAndroidBack = () => popLayer();

function chooseSheet(title, options, current) {
  return new Promise(res => {
    let done = false;
    const w = pushLayer(`<h3>${esc(title)}</h3>${options.map(o =>
      `<button class="opt ${o.id === current ? "on" : ""}" data-v="${esc(o.id)}"><span>${esc(o.label)}</span>${o.id === current ? "<span>✓</span>" : ""}</button>`).join("")}`,
      "sheet", () => { if (!done) res(null); });
    w.querySelectorAll(".opt").forEach(b => b.onclick = () => { done = true; popLayer(); res(b.dataset.v); });
  });
}
function confirmSheet(title, text, yes, danger) {
  return new Promise(res => {
    let done = false;
    const w = pushLayer(`<h3>${esc(title)}</h3><p class="note">${esc(text)}</p>
      <button class="btn wide ${danger ? "danger" : "primary"}" data-a="y">${esc(yes)}</button>
      <button class="btn wide" data-a="n">Cancel</button>`, "sheet", () => { if (!done) res(false); });
    w.querySelectorAll("[data-a]").forEach(b => b.onclick = () => { done = true; popLayer(); res(b.dataset.a === "y"); });
  });
}

/* ---------------- Adding titles ---------------- */
/* target (optional): { series, kind, after } when adding straight into a series from its page. */
function openAdd(target) {
  if (target && target.type) target = null;      // called as a click handler
  let kind = (target && target.kind) || UI.tab;
  const w = pushLayer(`<div class="pagebar"><button class="back" data-back>${ICON.back}Back</button><h2></h2></div>
    <div class="wrap">
      ${target ? `<div class="chips" id="ak" style="padding-top:0"></div>` : ""}
      <input id="q" type="search" autocomplete="off" autocorrect="off" enterkeyhint="search">
      <p class="note warn" id="nokey" hidden>Searching movies and shows needs your free TMDB key. Add it under Me, TMDB key. You can still add a title by hand below.</p>
      <div class="results" id="results"></div>
      <button class="btn wide" id="manual">Add by hand instead</button>
      <div class="selbar" id="selbar" hidden><button class="btn" id="selCancel">Cancel</button><button class="btn primary" id="selAdd">Add</button></div>
    </div>`, "page", () => { if (target && target.after) target.after(); });
  w.querySelector("[data-back]").onclick = () => popLayer();
  const input = w.querySelector("#q");
  const setKind = k => {
    kind = k;
    w.querySelector(".pagebar h2").textContent = target ? `Add to ${target.series}` : `Add ${kindOf(kind).one.toLowerCase()}`;
    input.placeholder = (kind === "anime" ? "Search AniList" : "Search TMDB") + (target ? ` for ${kindOf(kind).label.toLowerCase()}` : "");
    w.querySelector("#nokey").hidden = !(kind !== "anime" && !Store.settings.tmdbKey);
    if (target) {
      w.querySelector("#ak").innerHTML = KINDS.map(x => `<button class="chip ${x.id === kind ? "on" : ""}" data-k="${x.id}">${x.label}</button>`).join("");
      w.querySelectorAll("#ak .chip").forEach(b => b.onclick = () => { setKind(b.dataset.k); run(); });
    }
  };
  let timer = null, seq = 0, last = null, selecting = false;
  const sel = new Map();     // picked results, by id, kept across searches
  const updBar = () => {
    const bar = w.querySelector("#selbar");
    bar.hidden = !selecting;
    const b = w.querySelector("#selAdd");
    b.disabled = !sel.size; b.textContent = sel.size ? `Add ${sel.size}` : "Pick titles";
  };
  w.querySelector("#selCancel").onclick = () => { selecting = false; sel.clear(); drawAgain(); };
  w.querySelector("#selAdd").onclick = async () => {
    const done = await addMany(Array.from(sel.values()), target);
    if (!done) return;
    selecting = false; sel.clear();
    if (target) drawAgain();
    else { popLayer(); UI.status = "all"; render(); if (done.series) openSeries(done.series); }
  };
  const drawAgain = () => { if (last) run(true); else updBar(); };
  const run = async (again) => {
    const q = input.value.trim();
    const box = w.querySelector("#results");
    if (q.length < 2) { box.innerHTML = ""; return; }
    const my = ++seq;
    const cached = again && last && last.q === q && last.kind === kind;
    if (!cached) box.innerHTML = '<div class="spin"></div>';
    try {
      const raw = kind === "anime" ? anilistSearch : (x => tmdbSearch(kind, x));
      const { results: res, fuzzy } = cached ? last : await smartSearch(kind, q, raw, Store.items.map(i => i.title).concat(seriesNames(Store.items)));
      if (my !== seq) return;
      if (!res.length) { box.innerHTML = '<p class="note">No matches. Try another spelling, or add it by hand.</p>'; return; }
      last = { q, kind, results: res, fuzzy };
      const row = (r, n) => {
        const have = Store.get(idFor(r));
        const meta = [r.year, r.format, r.altTitle].filter(Boolean).join(" \u00b7 ");
        const haveTxt = !have ? "" : target && have.series === target.series ? "In this series" : `In your ${kindOf(have.kind).label} \u00b7 ${statusLabel(have.status)}${have.series ? " \u00b7 " + have.series : ""}`;
        return `<button class="res ${sel.has(idFor(r)) ? "on" : ""}" data-n="${n}"><span class="ck">\u2713</span><span class="th" style="${r.thumb ? `background-image:url('${esc(r.thumb)}')` : ""}"></span>
          <span class="info"><b>${esc(r.title)}</b><span class="meta">${esc(meta)}</span>${have ? `<span class="have">${esc(haveTxt)}</span>` : ""}</span></button>`;
      };
      const parts = groupResults(res, kind);
      box.innerHTML = (fuzzy ? `<p class="note" id="fuzzy">No exact match for "${esc(q)}". Closest titles:</p>` : "") +
        `<div class="seltools"><button class="link" id="selMode">${selecting ? "Done selecting" : "Select several"}</button></div>` +
        parts.map(p => `<div class="rsec">${p.title && parts.length > 1 ? `<h4>${esc(p.title)} <small>${p.groups.reduce((a, g) => a + g.list.length, 0)}</small></h4>` : ""}${
          p.groups.map(g => g.list.length > 1
            ? `<div class="rgroup"><div class="rgh"><span>${esc(g.name)} <small>${g.list.length}</small></span><button class="link" data-all="${g.list.join(",")}">Select all</button></div>${g.list.map(n => row(res[n], n)).join("")}</div>`
            : row(res[g.list[0]], g.list[0])).join("")}</div>`).join("");
      box.querySelectorAll(".res").forEach(b => b.onclick = () => {
        const r = res[+b.dataset.n];
        if (!selecting) { pickResult(r, target, () => run(true)); return; }
        const id = idFor(r);
        sel.has(id) ? sel.delete(id) : sel.set(id, r);
        b.classList.toggle("on", sel.has(id)); updBar();
      });
      box.querySelectorAll("[data-all]").forEach(b => b.onclick = () => {
        selecting = true;
        b.dataset.all.split(",").forEach(n => sel.set(idFor(res[+n]), res[+n]));
        drawAgain();
      });
      box.querySelector("#selMode").onclick = () => { selecting = !selecting; if (!selecting) sel.clear(); drawAgain(); };
      box.classList.toggle("selecting", selecting);
      updBar();
    } catch (e) {
      if (my !== seq) return;
      const m = e.message === "OFFLINE" ? "No connection. Searching needs signal; your list works offline." :
        e.message === "NOKEY" ? "Add your free TMDB key under Me first." :
        e.message === "BADKEY" ? "TMDB didn't accept your key. Check it under Me." : "Search failed: " + e.message;
      box.innerHTML = `<p class="note warn">${esc(m)}</p>`;
    }
  };
  setKind(kind);
  input.oninput = () => { clearTimeout(timer); timer = setTimeout(run, 450); };
  input.onkeydown = e => { if (e.key === "Enter") { clearTimeout(timer); input.blur(); run(); } };
  w.querySelector("#manual").onclick = () => openManual(kind, input.value.trim(), target);
  if (!Store.settings.tipsOff && !(Store.settings.tipsSeen || {}).add) maybeTip("add");
  else setTimeout(() => input.focus(), 250);
}
function idFor(r) { return r.source === "tmdb" ? `tmdb-${r.kind === "movie" ? "movie" : "tv"}-${r.sourceId}` : `anilist-${r.sourceId}`; }

function itemFromResult(r, status, series) {
  const item = newItem({
    id: idFor(r), kind: r.kind, source: r.source, sourceId: r.sourceId,
    title: r.title, altTitle: r.altTitle, year: r.year, overview: r.overview, format: r.format || "",
    genres: r.genres || [], totalEpisodes: r.totalEpisodes || 0, runtime: r.runtime || 0, related: r.related || [],
    posterUrl: r.posterUrl, status, series: series || "",
  });
  if (status === "watching" || status === "completed") item.startedAt = today();
  if (status === "completed") { item.finishedAt = today(); finishProgress(item); }
  return item;
}
/* Details (genres, seasons) and the poster arrive in the background. */
async function fetchExtras(item, r) {
  if (r.source === "tmdb") {
    try {
      Object.assign(item, await tmdbDetails(r.kind, r.sourceId));
      if (item.status === "completed") finishProgress(item);
      await Store.put(item);
      refreshDetail(item.id);
    } catch (e) { }
  }
  if (await Posters.save(item.id, item.posterUrl)) { item.hasPoster = true; await Store.put(item); render(); refreshDetail(item.id); }
}
/* Several results at once: one list for all, then (for two or more, or when adding from a series page)
   they go into one series. Titles already in your list just join the series. Returns false if cancelled. */
async function addMany(rs, target) {
  if (!rs.length) return false;
  const fresh = rs.filter(r => !Store.get(idFor(r)));
  const old = rs.map(r => Store.get(idFor(r))).filter(Boolean);
  let status = null;
  if (fresh.length) {
    status = await chooseSheet(`Add ${fresh.length} title${fresh.length === 1 ? "" : "s"} as`, STATUSES, null);
    if (!status) return false;
  }
  let series = target ? target.series : "";
  if (!target && rs.length >= 2) {
    const sorted = rs.slice().sort((a, b) => String(a.year || "9999").localeCompare(String(b.year || "9999")));
    const guess = (old.find(i => i.series) || {}).series || (sorted.length === 2 ? commonSeriesName(sorted[0], sorted[1]) : baseTitle(sorted[0].title));
    series = await askText(`Make these ${rs.length} a series? Cancel keeps them separate.`, guess, "Make a series") || "";
  }
  const added = [];
  for (const r of fresh) { const it = itemFromResult(r, status, series); await Store.put(it); added.push([it, r]); }
  for (const i of old) if (series && i.series !== series) { i.series = series; await Store.put(i); }
  render();
  toast(series ? `Added ${rs.length} to ${series}` : `Added ${added.length} titles`);
  (async () => { for (const [it, r] of added) await fetchExtras(it, r); })();
  return { series };
}
async function pickResult(r, target, rerun) {
  const existing = Store.get(idFor(r));
  if (existing && target) {
    if (existing.series === target.series) { toast(`Already in ${target.series}`); return; }
    const from = existing.series ? ` It moves out of ${existing.series}.` : "";
    if (!(await confirmSheet(`Add to ${target.series}?`, `${existing.title} is already in your list. It keeps its list, episodes and review.${from}`, "Add to series"))) return;
    existing.series = target.series; await Store.put(existing);
    toast(`Added to ${target.series}`); rerun && rerun();
    return;
  }
  if (existing) { popLayer(); openDetail(existing.id); return; }
  const status = await chooseSheet(`Add "${r.title}" as`, STATUSES, null);
  if (!status) return;
  const item = itemFromResult(r, status, target ? target.series : "");
  await Store.put(item);
  if (target) {
    // Stay on the search so several seasons can go in one after another.
    toast(`Added ${item.title} to ${target.series}`);
    rerun && rerun();
  } else {
    popLayer();
    UI.status = "all";
    render();
    openDetail(item.id);
  }
  await fetchExtras(item, r);
  if (!target) await suggestSeries(item);
}
function today() { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }

function openManual(kind, title, target) {
  const w = pushLayer(`<div class="pagebar"><button class="back" data-back>${ICON.back}Back</button><h2>Add by hand</h2></div>
    <div class="wrap box">
      <label class="label">Title</label><input id="m-title" value="${esc(title || "")}">
      <label class="label">Year</label><input id="m-year" inputmode="numeric" maxlength="4">
      ${kind !== "movie" ? `<label class="label">Total episodes (if known)</label><input id="m-eps" inputmode="numeric">` : ""}
      <label class="label">Poster</label><input id="m-poster" type="file" accept="image/*">
      <button class="btn primary wide" id="m-save">Add</button>
    </div>`, "page");
  w.querySelector("[data-back]").onclick = () => popLayer();
  w.querySelector("#m-save").onclick = async () => {
    const t = w.querySelector("#m-title").value.trim();
    if (!t) { toast("Give it a title."); return; }
    const status = await chooseSheet(`Add "${t}" as`, STATUSES, null);
    if (!status) return;
    const item = newItem({ kind, title: t, year: w.querySelector("#m-year").value.trim(), status, series: target ? target.series : "",
      totalEpisodes: kind !== "movie" ? (parseInt(w.querySelector("#m-eps").value, 10) || 0) : 0 });
    if (status === "completed") { item.finishedAt = today(); finishProgress(item); }
    const f = w.querySelector("#m-poster").files[0];
    if (f) { await Posters.putBlob(item.id, await shrinkImage(f)); item.hasPoster = true; }
    await Store.put(item);
    popLayer(); popLayer();
    render();
    if (target) toast(`Added ${t} to ${target.series}`); else openDetail(item.id);
  };
}

/* ---------------- Title page ---------------- */
let _detailId = null;
function openDetail(id) {
  const w = pushLayer(`<div class="pagebar"><button class="back" data-back>${ICON.back}Back</button><h2></h2>
    <button class="iconbtn" data-more aria-label="More">${ICON.more}</button></div><div class="wrap" id="detail"></div>`, "page", () => { _detailId = null; render(); });
  w.querySelector("[data-back]").onclick = () => popLayer();
  w.querySelector("[data-more]").onclick = () => moreMenu(id);
  _detailId = id;
  drawDetail(w, id);
  maybeTip("detail");
}
function refreshDetail(id) {
  if (_detailId !== id) return;
  const top = UI.stack.find(s => s.el.querySelector("#detail"));
  if (top) drawDetail(top.el, id, true);
}
function drawDetail(w, id, keepScroll) {
  const i = Store.get(id);
  if (!i) return;
  const page = w.querySelector(".page");
  const y = page.scrollTop;
  const cats = Store.settings.categories;
  const avg = categoryAverage(i, cats);
  const ep = episodeCount(i);
  const seasons = i.kind === "show" ? showSeasons(i) : [];
  const meta = [i.year, i.kind === "anime" ? i.format : "", i.runtime ? `${i.runtime} min${i.kind !== "movie" ? " / ep" : ""}` : "",
    seasons.length ? `${seasons.length} season${seasons.length > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ");
  w.querySelector(".pagebar h2").textContent = i.title;
  w.querySelector("#detail").innerHTML = `
    <div class="hero">
      <div class="poster" data-poster="${i.hasPoster ? esc(i.id) : ""}"><span class="ph">${esc(i.title)}</span></div>
      <div>
        <h3>${esc(i.title)}</h3>
        ${i.altTitle ? `<div class="meta">${esc(i.altTitle)}</div>` : ""}
        <div class="meta">${esc(meta)}</div>
        ${i.series ? `<button class="serieslink" id="seriesLink">Series: ${esc(i.series)} (${seriesMembers(Store.items, i.series).length})</button>` : ""}
        <div class="stars" style="margin-top:8px">${starsFor(i.review.overall)}</div>
        <div class="genres">${(i.genres || []).slice(0, 5).map(g => `<span>${esc(g)}</span>`).join("")}</div>
      </div>
    </div>

    <div class="section"><div class="seg" id="status">${STATUSES.map(s =>
      `<button data-s="${s.id}" class="${i.status === s.id ? "on" : ""}">${s.label}</button>`).join("")}</div></div>

    ${i.kind !== "movie" ? progressHtml(i) : ""}

    ${reviewBlockHtml(i, cats, avg != null ? [{ label: "my category average", v: avg }] : [])}

    ${i.overview ? `<div class="section"><h4>About</h4><div class="overview clip" id="ov">${esc(i.overview)}</div></div>` : ""}
    <p class="note" style="margin-top:22px">${i.source === "tmdb" ? "Info from TMDB" : i.source === "anilist" ? "Info from AniList" : "Added by hand"}. Added ${new Date(i.addedAt).toLocaleDateString()}.</p>`;
  if (keepScroll) page.scrollTop = y;
  const d = w.querySelector("#detail");
  fillPoster(d.querySelector("[data-poster]"));
  const save = async (redraw = true) => { await Store.put(i); if (redraw) drawDetail(w, id, true); };

  d.querySelectorAll("#status button").forEach(b => b.onclick = async () => {
    const s = b.dataset.s;
    if (s === i.status) return;
    i.status = s;
    if ((s === "watching" || s === "completed") && !i.startedAt) i.startedAt = today();
    if (s === "completed") { if (!i.finishedAt) i.finishedAt = today(); finishProgress(i); }
    await save();
  });
  if (i.kind !== "movie") wireProgress(w, d, i, save);
  const sl = d.querySelector("#seriesLink");
  if (sl) sl.onclick = () => openSeries(i.series);
  wireReviewBlock(d, i, save, () => Store.put(i), avg != null ? [avg] : []);
  const ovEl = d.querySelector("#ov");
  if (ovEl) ovEl.onclick = () => ovEl.classList.toggle("clip");
}

/* ---------------- Review and details block (a title, or a whole series) ---------------- */
function reviewBlockHtml(o, cats, avgs, title) {
  const r = o.review;
  return `<div class="section"><h4>${esc(title || "My review")}</h4><div class="box">
      <div class="score"><b>${r.overall == null ? "\u2013" : fmtScore(r.overall)}<small> / 10</small></b>
        ${r.overall != null ? '<button class="link" id="clearOverall">Clear</button>' : ""}</div>
      <input type="range" id="overall" min="0" max="10" step="0.5" value="${r.overall ?? 5}" class="${r.overall == null ? "unset" : ""}">
      ${avgs.filter(a => a.v !== r.overall).map((a, k) => `<button class="link" data-avg="${k}" style="display:block;margin-top:4px">Use ${esc(a.label)} (${fmtScore(a.v)})</button>`).join("")}
      <div style="margin-top:10px">${cats.map(c => {
        const v = r.cats[c.id];
        return `<div class="cat"><div class="lbl"><span>${esc(c.name)}</span><span>${v == null ? '<span style="color:var(--dim);font-weight:400">Tap to rate</span>' : fmtScore(v)}${v != null ? `<button class="clear" data-clear="${esc(c.id)}">clear</button>` : ""}</span></div>
          <input type="range" min="0" max="10" step="0.5" data-cat="${esc(c.id)}" value="${v ?? 5}" class="${v == null ? "unset" : ""}"></div>`;
      }).join("")}</div>
      <label class="label">Why I liked it (or didn't)</label>
      <textarea id="why" placeholder="What stood out: the story, a character, the ending...">${esc(r.why)}</textarea>
      <label class="label">Notes</label>
      <textarea id="notes" placeholder="Anything else: who recommended it, where to watch, favorite episode...">${esc(r.notes)}</textarea>
    </div></div>

    <div class="section"><h4>Details</h4><div class="box">
      <div class="toggle"><span>Favorite</span><button class="switch ${o.favorite ? "on" : ""}" id="fav" aria-label="Favorite"></button></div>
      <div class="row" style="margin-top:6px"><div><label class="label">Started</label><input type="date" id="started" value="${esc(o.startedAt)}"></div>
        <div><label class="label">Finished</label><input type="date" id="finished" value="${esc(o.finishedAt)}"></div></div>
      <div class="row" style="margin-top:12px"><span>Times rewatched</span>
        <div class="row" style="flex:none;gap:8px"><button class="btn" id="rwMinus">\u2212</button><b style="min-width:20px;text-align:center" id="rwN">${o.rewatches || 0}</b><button class="btn" id="rwPlus">+</button></div></div>
    </div></div>`;
}
/* save(redraw) stores and redraws; quiet() stores without redrawing (for typing). avgVals match the avgs shown. */
function wireReviewBlock(d, o, save, quiet, avgVals) {
  const r = o.review;
  const ov = d.querySelector("#overall");
  ov.oninput = () => { ov.classList.remove("unset"); d.querySelector(".score b").innerHTML = `${fmtScore(+ov.value)}<small> / 10</small>`; };
  ov.onchange = async () => { r.overall = +ov.value; await save(); };
  const shown = avgVals.filter(v => v !== r.overall);
  d.querySelectorAll("[data-avg]").forEach(b => b.onclick = async () => { r.overall = shown[+b.dataset.avg]; await save(); });
  const co = d.querySelector("#clearOverall");
  if (co) co.onclick = async () => { r.overall = null; await save(); };
  d.querySelectorAll("[data-cat]").forEach(x => {
    x.oninput = () => { x.classList.remove("unset"); x.parentElement.querySelector(".lbl span:last-child").textContent = fmtScore(+x.value); };
    x.onchange = async () => { r.cats[x.dataset.cat] = +x.value; await save(); };
  });
  d.querySelectorAll("[data-clear]").forEach(b => b.onclick = async () => { delete r.cats[b.dataset.clear]; await save(); });
  for (const f of ["why", "notes"]) {
    const t = d.querySelector("#" + f);
    let timer = null;
    t.oninput = () => { clearTimeout(timer); timer = setTimeout(() => { r[f] = t.value; quiet(); }, 600); };
    t.onblur = () => { clearTimeout(timer); if (r[f] !== t.value) { r[f] = t.value; quiet(); } };
  }
  d.querySelector("#fav").onclick = async () => { o.favorite = !o.favorite; await save(); };
  d.querySelector("#started").onchange = async e => { o.startedAt = e.target.value; await save(false); };
  d.querySelector("#finished").onchange = async e => { o.finishedAt = e.target.value; await save(false); };
  d.querySelector("#rwPlus").onclick = async () => { o.rewatches = (o.rewatches || 0) + 1; await save(); };
  d.querySelector("#rwMinus").onclick = async () => { o.rewatches = Math.max(0, (o.rewatches || 0) - 1); await save(); };
}

/* ---------------- Episode list ---------------- */
UI.viewSeason = {};
function viewedSeason(i) {
  const ss = seasonList(i);
  let n = UI.viewSeason[i.id];
  if (!ss.find(s => s.n === n)) { const nx = nextUp(i); n = nx ? nx.n : (ss.length ? ss[ss.length - 1].n : 1); }
  return n;
}
function progressHtml(i) {
  const ss = seasonList(i);
  const ep = episodeCount(i);
  const nx = nextUp(i);
  const last = lastWatched(i);
  const multi = i.kind === "show" && showSeasons(i).length > 0;
  const head = i.status === "completed" ? "Completed" : last ? (multi ? `Last watched: S${last.n} E${last.e}` : `Last watched: episode ${last.e}`) : "Not started";
  const n = viewedSeason(i);
  const s = ss.find(x => x.n === n) || { n, eps: 0, open: true };
  const w = watchedIn(i, n);
  const shown = s.open ? Math.max(s.eps, w.length ? w[w.length - 1] + 1 : 1) : s.eps;
  const titles = (i.epTitles || {})[String(n)] || [];
  const nxLabel = nx ? (multi ? `S${nx.n} E${nx.e}` : `episode ${nx.e}`) : "";
  return `<div class="section"><h4>Episodes</h4><div class="box">
    <div class="prog"><div class="big">${esc(head)}<small>${ep.total ? `${ep.watched} of ${ep.total} episodes watched` : `${ep.watched} watched`}</small></div></div>
    ${ep.total ? `<div class="pbar"><i style="width:${Math.min(100, ep.watched / ep.total * 100)}%"></i></div>` : ""}
    <div class="epbar">
      ${nx ? `<button class="btn primary" id="plus">Watched ${esc(nxLabel)}</button>` : ""}
      ${ep.total && (nx || i.status !== "completed") ? `<button class="btn" id="markAll">Mark all watched</button>` : ""}
    </div>
    ${multi && ss.length > 1 ? `<div class="seasons" id="seasons">${ss.map(x => {
      const full = watchedIn(i, x.n).filter(e => e <= x.eps).length >= x.eps;
      return `<button data-n="${x.n}" class="${x.n === n ? "on" : ""} ${full ? "full" : ""}">Season ${x.n}</button>`; }).join("")}</div>` : ""}
    ${shown ? `<div class="seasonhead"><span>${multi ? `Season ${n}: ` : ""}${w.filter(e => s.open || e <= s.eps).length} of ${s.open ? "?" : s.eps} watched</span>
      <span>${w.length >= s.eps && !s.open ? `<button class="link" id="clearSeason">Untick ${multi ? "season" : "all"}</button>` : `<button class="link" id="fillSeason">Tick ${multi ? "season" : "all"}</button>`}</span></div>
    <div class="eps" id="eps">${Array.from({ length: shown }, (_, k) => {
      const e = k + 1, on = w.includes(e), isNext = nx && nx.n === n && nx.e === e;
      return `<button class="ep ${on ? "on" : ""} ${isNext ? "next" : ""}" data-e="${e}"><span class="ck">\u2713</span><span class="num">E${e}</span><span class="nm">${esc(titles[k] || "Episode " + e)}</span></button>`;
    }).join("")}</div>` : ""}
    ${!multi && !i.totalEpisodes ? `<label class="label">Total episodes (if known)</label><input id="totalEps" inputmode="numeric" placeholder="Unknown">` : ""}
  </div></div>`;
}
function wireProgress(w, d, i, save) {
  const n = viewedSeason(i);
  const startWatching = () => { if (i.status === "plan" || i.status === "dropped") { i.status = "watching"; if (!i.startedAt) i.startedAt = today(); } };
  const offerDone = async () => {
    const ep = episodeCount(i);
    if (i.status === "completed" || !ep.total || ep.watched < ep.total) return;
    if (await confirmSheet("All caught up", `Every episode is ticked. Mark ${i.title} as completed?`, "Mark completed")) {
      i.status = "completed"; if (!i.finishedAt) i.finishedAt = today(); await save();
    }
  };
  const plus = d.querySelector("#plus");
  if (plus) plus.onclick = async () => {
    startWatching();
    const nx = nextUp(i);
    nextEpisode(i);
    if (nx) UI.viewSeason[i.id] = nx.n;
    await save(); await offerDone();
  };
  const all = d.querySelector("#markAll");
  if (all) all.onclick = async () => {
    markAllWatched(i);
    if (i.status !== "completed" && await confirmSheet("Mark all watched", `Every episode of ${i.title} is ticked. Mark it completed too?`, "Mark completed")) {
      i.status = "completed"; if (!i.startedAt) i.startedAt = today(); if (!i.finishedAt) i.finishedAt = today();
    }
    await save();
  };
  d.querySelectorAll("#seasons button").forEach(b => b.onclick = () => { UI.viewSeason[i.id] = +b.dataset.n; drawDetail(w, i.id, true); });
  d.querySelectorAll("#eps .ep").forEach(b => b.onclick = async () => {
    toggleEpisode(i, n, +b.dataset.e);
    if (isWatched(i, n, +b.dataset.e)) startWatching();
    UI.viewSeason[i.id] = n;
    await save(); await offerDone();
  });
  const fs = d.querySelector("#fillSeason");
  if (fs) fs.onclick = async () => {
    const s = seasonList(i).find(x => x.n === n);
    if (s && s.open) setWatched(i, n, Array.from({ length: Math.max(...watchedIn(i, n), 0) }, (_, k) => k + 1)); else markSeason(i, n, true);
    startWatching(); UI.viewSeason[i.id] = n; await save(); await offerDone();
  };
  const cs = d.querySelector("#clearSeason");
  if (cs) cs.onclick = async () => { markSeason(i, n, false); UI.viewSeason[i.id] = n; await save(); };
  const te = d.querySelector("#totalEps");
  if (te) te.onchange = async () => { i.totalEpisodes = parseInt(te.value, 10) || 0; await save(); };
  // Episode titles for TMDB shows: fetched once per season when there's signal, then kept.
  if (i.source === "tmdb" && i.kind === "show" && showSeasons(i).length && !((i.epTitles || {})[String(n)]) && navigator.onLine && Store.settings.tmdbKey) {
    const key = i.id + ":" + n;
    UI.titleTries = UI.titleTries || new Set();
    if (!UI.titleTries.has(key)) {
      UI.titleTries.add(key);
      tmdbSeasonTitles(i.sourceId, n).then(async t => {
        if (!t.length) return;
        i.epTitles = Object.assign({}, i.epTitles, { [String(n)]: t });
        await Store.put(i); refreshDetail(i.id);
      }).catch(() => { });
    }
  }
}

/* ---------------- Series ---------------- */
function openSeries(name) {
  const w = pushLayer(`<div class="pagebar"><button class="back" data-back>${ICON.back}Back</button><h2></h2>
    <button class="iconbtn" data-more aria-label="More">${ICON.more}</button></div><div class="wrap" id="series"></div>`, "page", () => render());
  w.querySelector("[data-back]").onclick = () => popLayer();
  let cur = name;
  const draw = () => {
    const ms = seriesMembers(Store.items, cur);
    if (!ms.length) { popLayer(); return; }
    w.querySelector(".pagebar h2").textContent = cur;
    const eps = ms.filter(i => i.kind !== "movie").map(episodeCount).reduce((a, c) => ({ w: a.w + c.watched, t: a.t + c.total }), { w: 0, t: 0 });
    const scored = ms.filter(i => i.review.overall != null);
    const done = ms.filter(i => i.status === "completed").length;
    const info = seriesInfo(cur, true);
    const avgs = [];
    if (scored.length) avgs.push({ label: "the average of its titles", v: Math.round(scored.reduce((x, i) => x + i.review.overall, 0) / scored.length * 2) / 2 });
    const cavg = categoryAverage(info, Store.settings.categories);
    if (cavg != null) avgs.push({ label: "my category average", v: cavg });
    const starts = ms.map(i => i.startedAt).filter(Boolean).sort(), ends = ms.map(i => i.finishedAt).filter(Boolean).sort();
    w.querySelector("#series").innerHTML = `
      <h3 style="margin:0 0 4px;font-size:22px">${esc(cur)}</h3>
      <div class="meta">${ms.length} titles \u00b7 ${done} completed${eps.t ? ` \u00b7 ${eps.w} of ${eps.t} episodes` : ""}${scored.length ? ` \u00b7 average ${fmtScore(Math.round(scored.reduce((a, i) => a + i.review.overall, 0) / scored.length * 10) / 10)}` : ""}</div>
      <div class="section">${ms.map(i => {
        const ep = episodeCount(i);
        const st = [kindOf(i.kind).one, i.kind === "anime" ? i.format : "", i.year].filter(Boolean).join(" \u00b7 ");
        const prog = i.kind !== "movie" && ep.total ? ` \u00b7 ${ep.watched}/${ep.total} eps` : "";
        return `<button class="member" data-id="${esc(i.id)}"><div class="poster" data-poster="${i.hasPoster ? esc(i.id) : ""}"><span class="ph" style="font-size:10px">${esc(i.title)}</span></div>
          <span class="info"><b>${esc(i.title)}</b><span class="meta">${esc(st)}</span><br><span class="meta">${esc(statusLabel(i.status) + prog)}</span></span>
          ${i.review.overall != null ? `<span class="sc">${fmtScore(i.review.overall)}</span>` : ""}</button>`;
      }).join("")}</div>
      <button class="btn primary wide" id="addNew">Search and add new titles</button>
      <button class="btn wide" id="addTo">Add titles from my list</button>
      ${reviewBlockHtml(info, Store.settings.categories, avgs, "My review of the whole series")}
      <p class="note">${starts.length ? `Your titles: first started ${esc(starts[0])}${ends.length ? `, last finished ${esc(ends[ends.length - 1])}` : ""}. ` : ""}Titles in a series share one card in each tab. Open a title and use the \u2022\u2022\u2022 button to take it out.</p>`;
    const sd = w.querySelector("#series");
    const saveInfo = async (redraw = true) => { await Store.saveSettings(); if (redraw) { const y = w.querySelector(".page").scrollTop; draw(); w.querySelector(".page").scrollTop = y; } };
    wireReviewBlock(sd, info, saveInfo, () => Store.saveSettings(), avgs.map(x => x.v));
    lazyPosters(w.querySelector("#series"));
    w.querySelectorAll(".member").forEach(b => b.onclick = () => { openDetail(b.dataset.id); const top = UI.stack[UI.stack.length - 1]; const prev = top.onClose; top.onClose = () => { prev && prev(); if (Store.items.some(i => i.series === cur)) draw(); else popLayer(); }; });
    w.querySelector("#addTo").onclick = () => pickForSeries(cur, draw);
    w.querySelector("#addNew").onclick = () => {
      const counts = {}; ms.forEach(i => counts[i.kind] = (counts[i.kind] || 0) + 1);
      const k = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || UI.tab;
      openAdd({ series: cur, kind: k, after: () => { if (Store.items.some(i => i.series === cur)) draw(); } });
    };
  };
  UI.stack[UI.stack.length - 1].redraw = draw;
  w.querySelector("[data-more]").onclick = async () => {
    const a = await chooseSheet(cur, [{ id: "rename", label: "Rename series" }, { id: "ungroup", label: "Ungroup (keeps every title, deletes the series review)" }], null);
    if (a === "rename") {
      const nn = await askText("Rename series", cur, "Save");
      if (nn && nn !== cur) { await renameSeries(cur, nn); cur = nn; draw(); }
    } else if (a === "ungroup") {
      if (await confirmSheet("Ungroup this series?", "Every title stays in your list; they just show as separate cards again.", "Ungroup", true)) {
        for (const i of seriesMembers(Store.items, cur)) { i.series = ""; await Store.put(i); }
        delete (Store.settings.seriesInfo || {})[cur]; await Store.saveSettings();
        popLayer();
      }
    }
  };
  draw();
  maybeTip("series");
}
function askText(title, value, yes) {
  return new Promise(res => {
    let done = false;
    const w = pushLayer(`<h3>${esc(title)}</h3><input id="askT" value="${esc(value || "")}">
      <button class="btn primary wide" id="askY">${esc(yes)}</button><button class="btn wide" id="askN">Cancel</button>`, "sheet", () => { if (!done) res(null); });
    const inp = w.querySelector("#askT");
    setTimeout(() => { inp.focus(); inp.select(); }, 100);
    const ok = () => { const v = inp.value.trim(); if (!v) return; done = true; popLayer(); res(v); };
    w.querySelector("#askY").onclick = ok;
    inp.onkeydown = e => { if (e.key === "Enter") ok(); };
    w.querySelector("#askN").onclick = () => { done = true; popLayer(); res(null); };
  });
}
/* Pick titles (any tab) to add to a series. */
function pickForSeries(name, after) {
  const chosen = new Set();
  const w = pushLayer(`<h3>Add to ${esc(name)}</h3><input id="pf" type="search" placeholder="Search your list">
    <div id="pl" style="margin-top:8px"></div><button class="btn primary wide" id="pAdd" disabled>Add</button>`, "sheet");
  const draw = () => {
    const q = w.querySelector("#pf").value.trim().toLowerCase();
    const list = sortItems(Store.items.filter(i => i.series !== name && (!q || localMatch(q, [i.title, i.altTitle, i.series]))), "title").slice(0, 80);
    w.querySelector("#pl").innerHTML = list.length ? list.map(i => `<button class="pick ${chosen.has(i.id) ? "on" : ""}" data-id="${esc(i.id)}"><span class="ck">\u2713</span>
      <span>${esc(i.title)}<br><small>${esc([kindOf(i.kind).one, i.year, i.series ? "in " + i.series : ""].filter(Boolean).join(" \u00b7 "))}</small></span></button>`).join("") : '<p class="note">Nothing else to add.</p>';
    w.querySelectorAll(".pick").forEach(b => b.onclick = () => { chosen.has(b.dataset.id) ? chosen.delete(b.dataset.id) : chosen.add(b.dataset.id); draw(); });
    const btn = w.querySelector("#pAdd");
    btn.disabled = !chosen.size; btn.textContent = chosen.size ? `Add ${chosen.size}` : "Add";
  };
  w.querySelector("#pf").oninput = draw;
  w.querySelector("#pAdd").onclick = async () => {
    for (const id of chosen) { const i = Store.get(id); i.series = name; await Store.put(i); }
    popLayer(); toast(`Added to ${name}`); after && after();
  };
  draw();
}
async function chooseSeries(i) {
  const names = seriesNames(Store.items).filter(n => n !== i.series);
  const opts = names.map(n => ({ id: "s:" + n, label: `${n} (${seriesMembers(Store.items, n).length})` }));
  opts.unshift({ id: "new", label: "New series..." });
  const a = await chooseSheet(`Put ${i.title} in a series`, opts, null);
  if (!a) return null;
  if (a === "new") return askText("Name the series", baseTitle(i.title), "Create");
  return a.slice(2);
}
/* After adding a title: offer to group it with related titles already in the list. */
async function suggestSeries(item) {
  const s = seriesSuggestion(item, Store.items);
  if (!s || item.series === s.name) return;
  const loose = s.others.filter(o => !o.series);
  const names = loose.map(o => o.title).slice(0, 3).join(", ");
  const text = loose.length
    ? `${names}${loose.length > 3 ? " and more" : ""} ${loose.length > 1 ? "are" : "is"} from the same series. Group them with ${item.title} as "${s.name}"? They'll share one card.`
    : `It's part of your "${s.name}" series. Add it there?`;
  if (!(await confirmSheet("Same series?", text, "Group them"))) return;
  item.series = s.name; await Store.put(item);
  for (const o of loose) { o.series = s.name; await Store.put(o); }
  toast(`Grouped as ${s.name}`);
  refreshDetail(item.id);
}

/* ---------------- Hold a card: quick menu, or drag it onto another card to group them ---------------- */
function cardKey(c) { return c.dataset.series ? { series: c.dataset.series } : { id: c.dataset.id }; }
async function quickMenu(c) {
  const k = cardKey(c);
  if (k.series) {
    const name = k.series;
    const a = await chooseSheet(name, [{ id: "open", label: "Open series" }, { id: "addnew", label: "Search and add new titles" },
      { id: "addmine", label: "Add titles from my list" }, { id: "rename", label: "Rename series" }, { id: "ungroup", label: "Ungroup" }], null);
    if (a === "open") openSeries(name);
    else if (a === "addnew") openAdd({ series: name, kind: UI.tab === "settings" ? "anime" : UI.tab, after: render });
    else if (a === "addmine") pickForSeries(name, render);
    else if (a === "rename") { const nn = await askText("Rename series", name, "Save"); if (nn && nn !== name) { await renameSeries(name, nn); render(); } }
    else if (a === "ungroup" && await confirmSheet("Ungroup this series?", "Every title stays in your list; they just show as separate cards again.", "Ungroup", true)) {
      for (const i of seriesMembers(Store.items, name)) { i.series = ""; await Store.put(i); }
      delete (Store.settings.seriesInfo || {})[name]; await Store.saveSettings(); render();
    }
    return;
  }
  const i = Store.get(k.id); if (!i) return;
  const opts = [{ id: "open", label: "Open" }].concat(STATUSES.map(s => ({ id: "st:" + s.id, label: s.label })),
    [{ id: "series", label: i.series ? "Move to another series" : "Add to a series" }],
    i.series ? [{ id: "unseries", label: `Take out of ${i.series}` }] : [], [{ id: "delete", label: "Remove from WatchVault" }]);
  const a = await chooseSheet(i.title, opts, "st:" + i.status);
  if (!a) return;
  if (a === "open") openDetail(i.id);
  else if (a.startsWith("st:")) {
    const st = a.slice(3); if (st === i.status) return;
    i.status = st;
    if ((st === "watching" || st === "completed") && !i.startedAt) i.startedAt = today();
    if (st === "completed") { if (!i.finishedAt) i.finishedAt = today(); finishProgress(i); }
    await Store.put(i); render(); toast(`${i.title}: ${statusLabel(st)}`);
  } else if (a === "series") { const name = await chooseSeries(i); if (name) { i.series = name; await Store.put(i); render(); toast(`In series ${name}`); } }
  else if (a === "unseries") { i.series = ""; await Store.put(i); render(); }
  else if (a === "delete" && await confirmSheet("Remove this title?", `${i.title}, your score and notes will be deleted from this phone.`, "Remove", true)) { await Store.remove(i.id); render(); toast("Removed"); }
}
/* Drop card `from` onto card `to`. A series target takes the dragged title (or every title of a dragged series);
   a title dropped on a title makes a new series. */
async function dropOnCard(from, to) {
  const f = cardKey(from), t = cardKey(to);
  const fromItems = f.series ? seriesMembers(Store.items, f.series) : [Store.get(f.id)].filter(Boolean);
  if (!fromItems.length || (f.series && f.series === t.series) || (f.id && f.id === t.id)) return;
  let name, text;
  if (t.series) {
    name = t.series;
    text = f.series ? `Move all ${fromItems.length} titles of ${f.series} into ${name}? ${f.series}'s own review goes away.` : `Add ${fromItems[0].title} to ${name}?`;
  } else if (f.series) {
    const ti = Store.get(t.id); if (!ti) return;
    name = f.series; fromItems.length = 0; fromItems.push(ti);
    text = `Add ${ti.title} to ${name}?`;
  } else {
    const a = Store.get(f.id), b = Store.get(t.id); if (!a || !b) return;
    name = await askText(`Group ${a.title} and ${b.title} as a series`, commonSeriesName(a, b), "Create series");
    if (!name) return;
    fromItems.length = 0; fromItems.push(a, b);
  }
  if (text && !(await confirmSheet("Group into a series?", text, "Group them"))) return;
  for (const i of fromItems) { i.series = name; await Store.put(i); }
  if (f.series && t.series && f.series !== t.series) { delete (Store.settings.seriesInfo || {})[f.series]; await Store.saveSettings(); }
  render(); toast(`Grouped in ${name}`);
}
function wireCardGestures(main) {
  let st = null;
  const HOLD = 450;
  const cancel = () => { if (!st) return; clearTimeout(st.timer); if (st.ghost) st.ghost.remove(); if (st.over) st.over.classList.remove("droptarget"); st.card.classList.remove("held"); st = null; };
  const targetAt = (x, y) => { const el = document.elementFromPoint(x, y); const c = el && el.closest("#main .card"); return c && c !== st.card ? c : null; };
  main.addEventListener("pointerdown", e => {
    const c = e.target.closest(".card"); if (!c || e.button > 0) return;
    cancel();
    st = { card: c, x: e.clientX, y: e.clientY, held: false, dragging: false, ghost: null, over: null, id: e.pointerId };
    st.timer = setTimeout(() => {
      if (!st) return;
      st.held = true; c.classList.add("held");
      try { navigator.vibrate && navigator.vibrate(15); } catch (er) { }
    }, HOLD);
  });
  const move = (x, y) => {
    if (!st) return;
    const dx = x - st.x, dy = y - st.y;
    if (!st.held) { if (Math.hypot(dx, dy) > 10) cancel(); return; }
    if (!st.dragging && Math.hypot(dx, dy) > 12) {
      st.dragging = true;
      const r = st.card.getBoundingClientRect();
      st.ghost = st.card.cloneNode(true); st.ghost.classList.add("ghost");
      Object.assign(st.ghost.style, { width: r.width + "px", left: r.left + "px", top: r.top + "px" });
      document.body.appendChild(st.ghost);
    }
    if (st.dragging) {
      st.ghost.style.transform = `translate(${dx}px, ${dy}px) scale(1.05)`;
      const over = targetAt(x, y);
      if (over !== st.over) { if (st.over) st.over.classList.remove("droptarget"); st.over = over; if (over) over.classList.add("droptarget"); }
    }
  };
  const finish = () => {
    if (!st) return;
    if (st.held) main._suppressClick = Date.now();
    const over = st.dragging ? st.over : null, held = st.held, dragging = st.dragging, card = st.card;
    cancel();
    if (over) dropOnCard(card, over);
    else if (held && !dragging) quickMenu(card);
  };
  // Pointer events for mouse and most phones; touch events keep the drag going if the browser
  // takes the pointer for scrolling (Android WebView can).
  main.addEventListener("pointermove", e => { if (st && e.pointerId === st.id && e.pointerType !== "touch") move(e.clientX, e.clientY); });
  main.addEventListener("pointerup", e => { if (st && e.pointerId === st.id && e.pointerType !== "touch") finish(); });
  main.addEventListener("pointercancel", e => { if (st && !st.held) cancel(); });
  main.addEventListener("touchmove", e => { if (!st) return; if (st.held) e.preventDefault(); const t = e.touches[0]; if (t) move(t.clientX, t.clientY); }, { passive: false });
  main.addEventListener("touchend", e => { if (st) { if (st.held) e.preventDefault(); finish(); } }, { passive: false });
  main.addEventListener("touchcancel", () => cancel());
  main.addEventListener("contextmenu", e => { if (e.target.closest(".card")) e.preventDefault(); });
}

async function moreMenu(id) {
  const i = Store.get(id);
  const opts = [];
  for (const k of KINDS) if (k.id !== i.kind) opts.push({ id: "move-" + k.id, label: `Move to ${k.label}` });
  if (i.source !== "manual") opts.push({ id: "refresh", label: "Refresh info and poster" });
  opts.push({ id: "series", label: i.series ? "Move to another series" : "Add to a series" });
  if (i.series) opts.push({ id: "unseries", label: `Take out of ${i.series}` });
  opts.push({ id: "poster", label: "Use my own poster image" });
  opts.push({ id: "rename", label: "Edit title and year" });
  opts.push({ id: "delete", label: "Remove from WatchVault" });
  const a = await chooseSheet(i.title, opts, null);
  if (!a) return;
  if (a.startsWith("move-")) {
    const to = a.slice(5);
    i.kind = to;
    if (to === "movie") { i.totalEpisodes = 0; i.watched = {}; }
    await Store.put(i);
    toast(`Moved to ${kindOf(to).label}`);
    refreshDetail(id);
  } else if (a === "refresh") {
    if (i.source === "tmdb") {
      try { Object.assign(i, await tmdbDetails(i.kind === "movie" ? "movie" : "show", i.sourceId)); await Store.put(i); }
      catch (e) { toast(e.message === "OFFLINE" ? "No connection." : e.message === "NOKEY" ? "Add your TMDB key under Me." : "Couldn't refresh: " + e.message); return; }
    }
    if (i.posterUrl && await Posters.save(i.id, i.posterUrl)) { i.hasPoster = true; await Store.put(i); }
    toast("Updated"); refreshDetail(id);
  } else if (a === "series") {
    const name = await chooseSeries(i);
    if (name) { i.series = name; await Store.put(i); toast(`In series ${name}`); refreshDetail(id); }
  } else if (a === "unseries") {
    i.series = ""; await Store.put(i); refreshDetail(id);
  } else if (a === "poster") {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = "image/*";
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      await Posters.putBlob(i.id, await shrinkImage(f));
      i.hasPoster = true; await Store.put(i); refreshDetail(id);
    };
    inp.click();
  } else if (a === "rename") {
    const w = pushLayer(`<h3>Edit</h3><label class="label">Title</label><input id="e-t" value="${esc(i.title)}">
      <label class="label">Year</label><input id="e-y" value="${esc(i.year)}" inputmode="numeric" maxlength="4">
      <button class="btn primary wide" id="e-s">Save</button>`, "sheet");
    w.querySelector("#e-s").onclick = async () => {
      const t = w.querySelector("#e-t").value.trim();
      if (t) i.title = t;
      i.year = w.querySelector("#e-y").value.trim();
      await Store.put(i); popLayer(); refreshDetail(id);
    };
  } else if (a === "delete") {
    if (await confirmSheet("Remove this title?", `${i.title}, your score and notes will be deleted from this phone.`, "Remove", true)) {
      await Store.remove(id); popLayer(); toast("Removed");
    }
  }
}

/* ---------------- Me tab: stats, TMDB key, categories, backup, about ---------------- */
async function renderMe() {
  const items = Store.items;
  const done = items.filter(i => i.status === "completed");
  const scored = items.filter(i => i.review.overall != null);
  const eps = items.filter(i => i.kind !== "movie").reduce((a, i) => a + episodeCount(i).watched, 0);
  const s = Store.settings;
  const lastB = s.lastBackup ? new Date(s.lastBackup).toLocaleDateString() : "never";
  const main = $("#main");
  main.innerHTML = installBanner() + `
    <div class="section" style="margin-top:0"><button class="btn primary wide" style="margin-top:0" id="tasteBtn">My taste: what I like, from my reviews</button>
      <button class="btn wide" id="guideBtn">How to use WatchVault</button>
      <button class="btn wide" id="importBtn">Import a list from my notes</button>
      <button class="btn wide" id="tipsBtn">Show the screen tips again</button>
      <button class="btn wide" id="newsBtn">What's new in ${esc(APP_VERSION)}</button></div>
    <div class="section"><h4>Your numbers</h4></div>
    <div class="stats">
      ${KINDS.map(k => `<div class="stat"><b>${items.filter(i => i.kind === k.id).length}</b><span>${k.label}</span></div>`).join("")}
      <div class="stat"><b>${done.length}</b><span>Completed</span></div>
      <div class="stat"><b>${eps}</b><span>Episodes watched</span></div>
      <div class="stat"><b>${scored.length ? fmtScore(Math.round(scored.reduce((a, i) => a + i.review.overall, 0) / scored.length * 10) / 10) : "–"}</b><span>Average score</span></div>
    </div>

    <div class="section"><h4>TMDB key (movies and shows)</h4><div class="box">
      <p class="note" style="margin-top:0">Searching movies and shows uses TMDB, which asks each user for a free key. Anime search (AniList) needs nothing. The key stays on this phone.</p>
      <input id="key" placeholder="Paste your TMDB API key" value="${esc(s.tmdbKey)}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">
      <button class="btn primary wide" id="saveKey">Save and test key</button>
      <details style="margin-top:10px"><summary class="link">How to get a free key (about 3 minutes)</summary>
        <ol class="steps">
          <li>Make a free account at <a href="https://www.themoviedb.org/signup" target="_blank" rel="noopener">themoviedb.org</a> and confirm your email.</li>
          <li>Open <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener">Settings, API</a> and choose Create (or Request an API key).</li>
          <li>Pick Developer, accept the terms, and fill in the short form. Type of use: Personal. App name: WatchVault. URL: the WatchVault page or "none".</li>
          <li>Copy the "API Key" (the shorter one). The longer "Read Access Token" works too.</li>
          <li>Paste it above and tap Save.</li>
        </ol></details>
    </div></div>

    <div class="section"><h4>Review categories</h4><div class="box" id="cats">
      ${s.categories.map((c, n) => `<div class="catedit"><input data-n="${n}" value="${esc(c.name)}">
        <button data-up="${n}" aria-label="Move up">${ICON.up}</button><button data-del="${n}" aria-label="Remove">${ICON.x}</button></div>`).join("")}
      <button class="btn wide" id="addCat">Add a category</button>
      <p class="note">Each title gets an overall score plus a score for each of these. Renaming keeps scores; removing a category hides its scores.</p>
    </div></div>

    <div class="section"><h4>Backup</h4><div class="box">
      <div class="toggle"><span>Include posters</span><button class="switch ${s.backupPosters !== false ? "on" : ""}" id="bkPosters"></button></div>
      <button class="btn primary wide" id="backup">Back up now</button>
      <button class="btn wide" id="restore">Restore from a backup</button>
      <p class="note">Last backup: ${esc(lastB)}. A backup is one .json file that works on iPhone and Android. ${IS_ANDROID ? "It's saved to Documents/WatchVault." : "Save it to Files or iCloud Drive."} Your TMDB key isn't included.</p>
    </div></div>

    <div class="section"><h4>Posters</h4><div class="box">
      <p class="note" style="margin-top:0" id="posterInfo">Counting...</p>
      <button class="btn wide" id="missing">Download missing posters</button>
    </div></div>

    <div class="section"><h4>About</h4><div class="box">
      <p style="margin-top:0"><b>WatchVault ${esc(IS_ANDROID ? androidVersion() : APP_VERSION)}</b><br>
      <span class="note">Free movie, show and anime tracker. No account, no ads. Your list, reviews and posters stay on this phone and work offline. Only searching needs signal.</span></p>
      <p class="note"><img class="tmdb-logo" src="tmdb-logo.svg" alt="TMDB"><br>This product uses the TMDB API but is not endorsed or certified by TMDB. Movie and show info and posters come from <a href="https://www.themoviedb.org" target="_blank" rel="noopener">themoviedb.org</a>.</p>
      <p class="note">Anime info and posters come from <a href="https://anilist.co" target="_blank" rel="noopener">AniList</a>.</p>
    </div></div>`;

  $("#guideBtn").onclick = openGuide;
  $("#importBtn").onclick = openImport;
  $("#tasteBtn").onclick = openTaste;
  $("#newsBtn").onclick = () => showWhatsNew(null);
  $("#tipsBtn").onclick = async () => { s.tipsSeen = {}; s.tipsOff = false; await Store.saveSettings(); toast("Tips will show again on each screen."); maybeTip("settings"); };
  $("#saveKey").onclick = async () => {
    const k = $("#key").value.trim();
    s.tmdbKey = k; await Store.saveSettings();
    if (!k) { toast("Key removed"); return; }
    try { toast((await tmdbTestKey(k)) ? "Key works. Movie and show search is on." : "TMDB didn't accept that key. Check it and try again.", 3200); }
    catch (e) { toast("Saved. Couldn't test it without a connection."); }
  };
  $("#cats").querySelectorAll("input[data-n]").forEach(inp => inp.onchange = async () => {
    const n = +inp.dataset.n; const v = inp.value.trim();
    if (v) { s.categories[n].name = v; await Store.saveSettings(); } else inp.value = s.categories[n].name;
  });
  $("#cats").querySelectorAll("[data-up]").forEach(b => b.onclick = async () => {
    const n = +b.dataset.up; if (n === 0) return;
    const c = s.categories; [c[n - 1], c[n]] = [c[n], c[n - 1]]; await Store.saveSettings(); renderMe();
  });
  $("#cats").querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
    const n = +b.dataset.del;
    if (!(await confirmSheet(`Remove "${s.categories[n].name}"?`, "Scores you gave in this category are kept in the data but hidden.", "Remove", true))) return;
    s.categories.splice(n, 1); await Store.saveSettings(); renderMe();
  });
  $("#addCat").onclick = async () => {
    s.categories.push({ id: "c" + Date.now().toString(36), name: "New category" });
    await Store.saveSettings(); renderMe();
    setTimeout(() => { const ins = $("#cats").querySelectorAll("input[data-n]"); const last = ins[ins.length - 1]; last.focus(); last.select(); }, 50);
  };
  $("#bkPosters").onclick = async () => { s.backupPosters = s.backupPosters === false; await Store.saveSettings(); renderMe(); };
  $("#backup").onclick = doBackup;
  $("#restore").onclick = doRestore;
  $("#missing").onclick = async () => {
    if (!navigator.onLine) { toast("Needs a connection."); return; }
    toast("Downloading posters...");
    const n = await fetchMissingPosters();
    toast(n ? `Got ${n} poster${n > 1 ? "s" : ""}.` : "Nothing new to download.");
    renderMe();
  };
  const bytes = await Posters.totalBytes();
  const have = items.filter(i => i.hasPoster).length;
  const missing = items.filter(i => !i.hasPoster && i.posterUrl).length;
  const pi = $("#posterInfo");
  if (pi) pi.textContent = `${have} poster${have === 1 ? "" : "s"} saved on this phone, ${(bytes / 1048576).toFixed(1)} MB.${missing ? ` ${missing} still to download.` : ""}`;
}
function androidVersion() { try { return window.AndroidBridge.version(); } catch (e) { return APP_VERSION; } }

async function doBackup() {
  const btn = $("#backup");
  btn.disabled = true; btn.textContent = "Preparing...";
  try {
    const text = await makeBackup(Store.settings.backupPosters !== false);
    const name = backupName();
    if (IS_ANDROID) {
      const r = JSON.parse(window.AndroidBridge.saveBackup(name, text));
      if (!r.ok) throw new Error(r.error || "Couldn't save");
      Store.settings.lastBackup = Date.now(); await Store.saveSettings();
      toast(`Saved to ${r.where}`, 3500);
      renderMe();
      return;
    }
    const file = new File([text], name, { type: "application/json" });
    const size = (file.size / 1048576).toFixed(1);
    // Safari only lets a page share during a tap, so the file is ready before this second tap.
    const w = pushLayer(`<h3>Backup ready</h3><p class="note">${esc(name)}, ${size} MB, ${Store.items.length} titles.</p>
      <button class="btn primary wide" id="shareB">Save or share</button><button class="btn wide" id="dlB">Download instead</button>`, "sheet");
    const mark = async () => { Store.settings.lastBackup = Date.now(); await Store.saveSettings(); };
    w.querySelector("#shareB").onclick = async () => {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: name }); await mark(); popLayer(); renderMe(); }
        catch (e) { if (e.name !== "AbortError") toast("Couldn't share. Try Download instead."); }
      } else w.querySelector("#dlB").click();
    };
    w.querySelector("#dlB").onclick = async () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(file); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      await mark(); popLayer(); renderMe();
    };
  } catch (e) {
    toast("Backup failed: " + e.message, 3500);
  } finally {
    if ($("#backup")) { $("#backup").disabled = false; $("#backup").textContent = "Back up now"; }
  }
}
function doRestore() {
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = "application/json,.json";
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    let d;
    try { d = parseBackup(await f.text()); } catch (e) { toast(e.message, 3500); return; }
    const when = d.exportedAt ? new Date(d.exportedAt).toLocaleDateString() : "an unknown date";
    if (!(await confirmSheet("Restore this backup?", `It has ${d.items.length} titles from ${when}. It replaces everything in WatchVault on this phone now (${Store.items.length} titles).`, "Replace with backup", true))) return;
    try {
      const r = await restoreBackup(d);
      toast(`Restored ${r.items} titles and ${r.posters} posters.`, 3500);
      render();
    } catch (e) { toast("Restore failed. Nothing was changed: " + e.message, 4000); }
  };
  document.body.appendChild(inp); inp.style.display = "none"; inp.click(); setTimeout(() => inp.remove(), 60000);
}

/* ---------------- First run ---------------- */
function showWelcome() {
  const w = pushLayer(`<div class="welcome">
    <img src="icon-192.png" alt="">
    <h2>WatchVault</h2>
    <p>Track movies, shows and anime in one place. Rate each one overall and by story, characters, visuals and more, and write down why you liked it.</p>
    <p>Posters download once when you add a title and stay on your phone, so your whole list works offline.</p>
    <p><b style="color:var(--text)">Anime</b> search works right away. <b style="color:var(--text)">Movies and shows</b> need a free TMDB key, which you paste once under Me. The steps are there.</p>
    ${IS_ANDROID || IS_STANDALONE ? "" : INSTALL_STEPS}
    <button class="btn primary wide" id="go">Get started</button></div>`, "page", async () => { Store.settings.welcomed = true; Store.settings.seenVersion = APP_VERSION; await Store.saveSettings(); });
  w.querySelector("#go").onclick = () => { popLayer(); maybeTip(UI.tab); };
}

/* ---------------- What's new (shown once after an update) ---------------- */
const CHANGES = [
  { v: "1.5", items: [
    "<b>Import a list from your notes</b> (Me, Import a list from my notes): paste a list, one title per line, and WatchVault finds each one on AniList or TMDB. Headings like Anime: or Watched, ticks, [x] and years are understood.",
    "Check the matches before anything is added: tap a line to pick another match, add it as typed or skip it. Then everything goes in at once, with posters downloading in the background.",
    "Seasons and movies of the same show are offered as series automatically." ] },
  { v: "1.4.2", items: [
    "<b>Backup reminder:</b> if your list hasn't been backed up in 2 weeks, WatchVault asks once (then not again for a week) with a one-tap <b>Back up now</b>. A backup is the only way to move your list to a new phone" + (IS_ANDROID ? "." : ", or to get it back if the Home Screen icon is deleted (deleting the icon erases its list).") ] },
  { v: "1.4.1", items: ["Fixed: when adding several titles, the Cancel and Add bar no longer covers the list choice (Watching, Completed, Plan to Watch, Dropped)."] },
  { v: "1.4", items: [
    "<b>Anime search is sorted for you:</b> each show's seasons sit together in release order, and results come in sections: Series, Movies, and Specials, OVAs and more.",
    "<b>Add several at once:</b> tap <b>Select several</b>, or <b>Select all</b> on a show, pick what you want, then <b>Add</b>. Everything you pick goes in one list (Watching, Completed and so on).",
    "Titles added together are offered as <b>one series</b> with a name filled in (edit it, or cancel to keep them separate). On a series page they go straight into that series.",
    "<b>Skipped a few updates?</b> This note now lists every update since the version you last opened, newest first.",
    "Grouping by hand still works: hold and drag a poster, or use the \u2022\u2022\u2022 menu, to move a movie into a series." ] },
  { v: "1.3.2", items: [
    "<b>All</b> is now split into sections: Watching, Completed, Plan to Watch and Dropped, each with its own row of posters. A series sits in one section for the whole series (Watching while any part is under way or some is still planned).",
    "The chips at the top still show one list at a time." ] },
  { v: "1.3.1", items: [
    "<b>Typo search, tested against the real AniList:</b> misspelled words are fixed using titles in your own list first, then words from popular titles, so \"Legend of galatic\", \"Eminence in shadw\" and \"solo levling\" find the right show.",
    "Short names (AoT, JJK, LoGH) now put the real show first." ] },
  { v: "1.3", items: [
    "<b>Search forgives typos and short names.</b> \"Legend of galatic\", \"Galactic heros\", LoGH, AoT, JJK, TCW and the like now find the right title. When there's no exact match you see the closest titles.",
    "<b>Add new titles straight into a series.</b> On a series page, <b>Search and add new titles</b> searches AniList or TMDB (switch between movies, shows and anime at the top) and drops each pick right into the series. Add several in a row.",
    "The search boxes for your own list forgive small typos too.",
    "<b>My taste</b>: the type, decade, format and genre bars now use a title's series score when the title has no score of its own, and say \"not scored yet\" instead of showing an empty bar.",
    "<b>Hold a poster</b> for a quick menu: open, change its list, add to a series, take out of a series or remove. Hold a series card to search and add titles, rename or ungroup it.",
    "<b>Drag a poster onto another</b> (hold, then move) to group them into a series. Drop it on a series card to add it there.",
    "This <b>What's new</b> note shows once after each update. See it again under Me." ] },
  { v: "1.2.1", items: ["Series count in My taste: top rated, most rewatched, favorites and hours."] },
  { v: "1.2", items: ["Series pages with their own review, favorite, dates and rewatches.", "My taste: what you like, worked out from your reviews."] },
];
function verNum(v) { return String(v || "0").split(".").map(n => parseInt(n, 10) || 0).reduce((a, n, k) => a + n * Math.pow(1000, 2 - k), 0); }
/* Every version newer than the last one opened, newest first, so skipped updates aren't missed. since = null shows the latest only. */
function showWhatsNew(since) {
  const list = since == null ? CHANGES.slice(0, 1) : CHANGES.filter(c => verNum(c.v) > verNum(since));
  const show = list.length ? list : CHANGES.slice(0, 1);
  const title = show.length > 1 ? `What you missed since ${since}` : `What's new in WatchVault ${show[0].v}`;
  const w = pushLayer(`<div class="tip whatsnew"><h3>${esc(title)}</h3>
    ${show.length > 1 ? `<p class="note" style="margin-top:0">${show.length} updates, newest first.</p>` : ""}
    ${show.map(c => `${show.length > 1 ? `<h4>Version ${esc(c.v)}</h4>` : ""}<ul>${c.items.map(x => `<li>${x}</li>`).join("")}</ul>`).join("")}
    <button class="btn primary wide" data-a="ok">Got it</button></div>`, "sheet", async () => {
    Store.settings.seenVersion = APP_VERSION; await Store.saveSettings();
  });
  UI.stack[UI.stack.length - 1].tip = true;
  w.querySelector('[data-a="ok"]').onclick = () => popLayer();
}

/* ---------------- Import a list from notes ---------------- */
/* Spaces out searches so a long list stays inside AniList's and TMDB's limits. */
function spaced(fn, gap) {
  let next = 0;
  return async (...a) => {
    const wait = Math.max(0, next - Date.now()); next = Math.max(Date.now(), next) + gap;
    if (wait) await new Promise(r => setTimeout(r, wait));
    try { return await fn(...a); }
    catch (e) {
      if (/ 429$/.test(e.message)) { await new Promise(r => setTimeout(r, 61000)); next = Date.now() + gap; return fn(...a); }
      throw e;
    }
  };
}
const KIND_OPTS = [{ id: "auto", label: "Work it out" }, { id: "movie", label: "Movies" }, { id: "show", label: "Shows" }, { id: "anime", label: "Anime" }];
function openImport() {
  let defKind = "auto", defStatus = "plan";
  const w = pushLayer(`<div class="pagebar"><button class="back" data-back>${ICON.back}Back</button><h2>Import a list</h2></div>
    <div class="wrap" id="imp"></div>`, "page", () => { stop = true; render(); });
  w.querySelector("[data-back]").onclick = () => popLayer();
  let stop = false;
  const box = w.querySelector("#imp");
  const step1 = text => {
    box.innerHTML = `<p class="note" style="margin-top:0">Paste your list from Notes (or anywhere). One title per line. Headings like <b>Anime:</b>, <b>Movies</b> or <b>Watched</b> are understood, and so are ticks, [x], crossed-out lines, "- watched" and years like (2019).</p>
      <textarea id="impText" rows="10" placeholder="Anime:\nFrieren\nVinland Saga \u2705\n\nMovies:\nDune Part Two (2024)"></textarea>
      <label class="label">What's on the list</label><div class="chips" id="impKind" style="padding-top:0"></div>
      <label class="label">Put titles in</label><div class="chips" id="impStatus" style="padding-top:0"></div>
      <p class="note">Lines marked as watched go in Completed whatever you pick here.${!Store.settings.tmdbKey ? " <b>Movies and shows need your TMDB key</b> (Me, TMDB key); without it only anime can be matched." : ""}</p>
      <button class="btn primary wide" id="impGo">Find matches</button>`;
    const ta = box.querySelector("#impText"); ta.value = text || "";
    const chips = () => {
      box.querySelector("#impKind").innerHTML = KIND_OPTS.map(k => `<button class="chip ${k.id === defKind ? "on" : ""}" data-k="${k.id}">${k.label}</button>`).join("");
      box.querySelector("#impStatus").innerHTML = STATUSES.map(x => `<button class="chip ${x.id === defStatus ? "on" : ""}" data-s="${x.id}">${x.label}</button>`).join("");
      box.querySelectorAll("#impKind .chip").forEach(b => b.onclick = () => { defKind = b.dataset.k; chips(); });
      box.querySelectorAll("#impStatus .chip").forEach(b => b.onclick = () => { defStatus = b.dataset.s; chips(); });
    };
    chips();
    box.querySelector("#impGo").onclick = () => {
      const entries = parseImportList(ta.value);
      if (!entries.length) { toast("Paste at least one title."); return; }
      step2(entries, ta.value);
    };
  };
  const step2 = async (entries, text) => {
    const hasKey = !!Store.settings.tmdbKey;
    const ani = spaced(anilistSearch, 2100);
    const tm = spaced((k, q) => tmdbSearch(k, q), 120);
    const lib = Store.items.map(i => i.title).concat(seriesNames(Store.items));
    const rows = entries.map(e => ({ e, cands: [], pick: -1, on: false, status: e.status || defStatus, state: "wait", kind: e.kind || (defKind === "auto" ? null : defKind) }));
    box.innerHTML = `<p class="note" id="impProg" style="margin-top:0"></p><div id="impRows"></div>
      <div class="selbar"><button class="btn" id="impBack">Edit list</button><button class="btn primary" id="impAdd" disabled>Add</button></div>`;
    const prog = box.querySelector("#impProg"), list = box.querySelector("#impRows");
    const label = r => r.pick >= 0 ? r.cands[r.pick] : null;
    const rowHtml = (r, n) => {
      const c = label(r), have = c && Store.get(idFor(c));
      const kindTxt = c ? kindOf(c.kind).one + (c.format && c.kind === "anime" ? " \u00b7 " + c.format : "") : "";
      const warn = r.state === "done" && (!c ? (r.pick === -2 ? "Adds as typed, no poster or details" : "No match found. Tap to add as typed or skip.") : c.score < 0.8 ? "Not sure this is right. Tap to check." : have ? "Already in your list" : "");
      return `<div class="imp ${r.on ? "on" : ""} ${r.state}" data-n="${n}">
        <button class="ck" data-ck="${n}" aria-label="Include">\u2713</button>
        <button class="imain" data-row="${n}"><span class="th" style="${c && c.thumb ? `background-image:url('${esc(c.thumb)}')` : ""}"></span>
          <span class="info"><small class="src">${esc(r.e.line)}</small>
          ${r.state === "wait" ? `<span class="meta">Waiting\u2026</span>` : r.state === "busy" ? `<span class="meta">Searching\u2026</span>` :
            c ? `<b>${esc(c.title)}</b><span class="meta">${esc([c.year, kindTxt].filter(Boolean).join(" \u00b7 "))}</span>` : `<b>${esc(r.e.query)}</b>`}
          ${warn ? `<span class="iwarn">${esc(warn)}</span>` : ""}</span></button>
        <button class="ist" data-st="${n}">${esc(statusLabel(r.status))}</button></div>`;
    };
    const drawRow = n => { const el = list.querySelector(`.imp[data-n="${n}"]`); if (el) { el.outerHTML = rowHtml(rows[n], n); wireRow(n); } };
    const upd = () => {
      const done = rows.filter(r => r.state === "done").length, on = rows.filter(r => r.on).length;
      prog.textContent = done < rows.length && !stop ? `Matching ${done} of ${rows.length}\u2026 You can check and add what's done so far.` :
        `${rows.length} lines read. ${rows.filter(r => r.state === "done" && label(r) && label(r).score >= 0.8).length} matched well; tap any line to change it.`;
      const b = box.querySelector("#impAdd"); b.disabled = !on; b.textContent = on ? `Add ${on}` : "Add";
    };
    const wireRow = n => {
      const el = list.querySelector(`.imp[data-n="${n}"]`); const r = rows[n];
      el.querySelector("[data-ck]").onclick = () => { if (r.state !== "done") return; r.on = !r.on; if (r.on && r.pick === -1) r.pick = -2; drawRow(n); upd(); };
      el.querySelector("[data-st]").onclick = async () => { const v = await chooseSheet(`List for ${r.e.query}`, STATUSES, r.status); if (v) { r.status = v; drawRow(n); } };
      el.querySelector("[data-row]").onclick = async () => {
        if (r.state !== "done") return;
        const opts = r.cands.map((c, k) => ({ id: "c" + k, label: `${c.title} \u00b7 ${[c.year, kindOf(c.kind).one, c.format && c.kind === "anime" ? c.format : ""].filter(Boolean).join(" \u00b7 ")}${Store.get(idFor(c)) ? " (in your list)" : ""}` }));
        opts.push({ id: "typed", label: `Add "${r.e.query}" as typed (no match)` }, { id: "skip", label: "Skip this line" });
        const v = await chooseSheet(r.e.line, opts, r.pick >= 0 ? "c" + r.pick : r.pick === -2 && r.on ? "typed" : null);
        if (!v) return;
        if (v === "skip") { r.on = false; }
        else if (v === "typed") { r.pick = -2; r.on = true; }
        else { r.pick = +v.slice(1); r.on = true; }
        drawRow(n); upd();
      };
    };
    list.innerHTML = rows.map(rowHtml).join(""); rows.forEach((_, n) => wireRow(n)); upd();
    box.querySelector("#impBack").onclick = () => { stop = true; step1(text); };
    box.querySelector("#impAdd").onclick = () => addImported(rows.filter(r => r.on && r.state === "done"));
    for (let n = 0; n < rows.length && !stop; n++) {
      const r = rows[n];
      r.state = "busy"; drawRow(n);
      // Movies and shows first (TMDB is quick); AniList (slower, rate limited) only for anime, weak matches,
      // or when TMDB's best hit is Japanese animation.
      const look = async (k, q) => {
        if (k !== "anime" && !hasKey) return [];
        try { return (await smartSearch(k, q, k === "anime" ? ani : (x => tm(k, x)), lib, 0.3)).results.slice(0, 8); }
        catch (e) { if (e.message === "OFFLINE") { stop = true; toast("No connection. Matching stopped; what's done so far can still be added."); } return []; }
      };
      const best = list => { const k = rankImport(r.e, list); return k[0] || null; };
      let found = [];
      if (r.kind) found = await look(r.kind, r.e.query);
      else {
        if (hasKey) { found = found.concat(await look("movie", r.e.query)); if (!stop) found = found.concat(await look("show", r.e.query)); }
        const b = best(found);
        if (!stop && (!b || b.score < 0.85 || (b.lang === "ja" && b.animated))) found = found.concat(await look("anime", r.e.query));
      }
      if (!stop && r.e.full) { const b = best(found); if (!b || b.score < 0.85) found = found.concat(await look(r.kind || (b ? b.kind : "movie"), r.e.full)); }
      if (stop && !found.length) { r.state = "done"; drawRow(n); break; }
      r.cands = rankImport(r.e, found).filter((c, k, a) => a.findIndex(x => idFor(x) === idFor(c)) === k).slice(0, 6);
      r.state = "done";
      if (r.cands.length) { r.pick = 0; r.on = r.cands[0].score >= 0.8 && !Store.get(idFor(r.cands[0])); }
      drawRow(n); upd();
    }
    rows.filter(r => r.state !== "done").forEach(r => { r.state = "done"; });
    list.innerHTML = rows.map(rowHtml).join(""); rows.forEach((_, n) => wireRow(n)); upd();
  };
  const addImported = async picked => {
    const added = [];
    let skipped = 0;
    for (const r of picked) {
      const c = r.pick >= 0 ? r.cands[r.pick] : null;
      if (c) {
        if (Store.get(idFor(c))) { skipped++; continue; }
        const it = itemFromResult(c, r.status, ""); await Store.put(it); added.push([it, c]);
      } else {
        const it = newItem({ kind: r.kind || "movie", title: r.e.query, year: r.e.year, status: r.status });
        if (r.status === "completed") { it.finishedAt = today(); finishProgress(it); }
        await Store.put(it); added.push([it, null]);
      }
    }
    stop = true;
    const newIds = new Set(added.map(([it]) => it.id));
    const groups = relatedGroups(Store.items).filter(g => g.ids.some(id => newIds.has(id)));
    popLayer();
    UI.status = "all"; render();
    toast(`Added ${added.length} title${added.length === 1 ? "" : "s"}${skipped ? `, ${skipped} already in your list` : ""}. Posters download in the background.`, 4000);
    if (groups.length && await confirmSheet(`Group ${groups.length} series?`,
      `These have more than one season, movie or OVA in your list: ${groups.slice(0, 6).map(g => g.name).join(", ")}${groups.length > 6 ? " and more" : ""}. Group each into one series card?`, "Group them")) {
      for (const g of groups) for (const id of g.ids) { const i = Store.get(id); i.series = g.name; await Store.put(i); }
      render(); toast(`Made ${groups.length} series`);
    }
    for (const [it, c] of added) if (c) await fetchExtras(it, c);
  };
  step1("");
  maybeTip("import");
}

/* ---------------- Backup reminder ---------------- */
/* Once in a while (no backup in 14 days, not asked in the last 7), a gentle note with one-tap Back up now. */
const DAY = 86400000;
function backupDue(s, items, now) {
  if (items.length < 3) return false;
  const since = s.lastBackup || Math.min(...items.map(i => i.addedAt || now));
  return now - since >= 14 * DAY && now - (s.backupNudgeAt || 0) >= 7 * DAY;
}
function maybeBackupNudge() {
  const s = Store.settings;
  if (UI.stack.length || !backupDue(s, Store.items, Date.now())) return;
  const days = s.lastBackup ? Math.floor((Date.now() - s.lastBackup) / DAY) : null;
  const w = pushLayer(`<div class="tip backupnudge"><h3>Time for a backup?</h3>
    <p class="note" style="margin-top:0">${days == null ? "You haven't backed up your list yet." : `Your last backup was ${days} days ago.`} A backup is one file with your ${Store.items.length} titles, reviews and posters. It's the only way to get them back on a new phone${IS_ANDROID ? "" : ", or if the WatchVault icon is deleted from your Home Screen (deleting it erases its list)"}.</p>
    <button class="btn primary wide" data-a="now">Back up now</button><button class="btn wide" data-a="later">Remind me later</button></div>`, "sheet", async () => {
    s.backupNudgeAt = Date.now(); await Store.saveSettings();
  });
  UI.stack[UI.stack.length - 1].tip = true;
  w.querySelector('[data-a="later"]').onclick = () => popLayer();
  w.querySelector('[data-a="now"]').onclick = () => { popLayer(); UI.tab = "settings"; render(); doBackup(); };
}

/* ---------------- iPhone install banner (red) ---------------- */
const INSTALL_STEPS = `<div class="install-red"><b>iPhone: add WatchVault to your Home Screen before you use it.</b>
  <ol>
    <li>Open this page in Safari.</li>
    <li>Tap the Share button (the square with an arrow). On newer iPhones it's inside the \u2022\u2022\u2022 menu.</li>
    <li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
    <li>Close Safari and open WatchVault from the new icon.</li>
  </ol>
  Titles added here in Safari stay in Safari and won't show up in the Home Screen app.</div>`;
function installBanner() { return IS_ANDROID || IS_STANDALONE ? "" : INSTALL_STEPS; }

/* ---------------- First-visit tips, one per screen ---------------- */
const TIPS = {
  movie: { title: "Movies", items: [
    "<b>+</b> searches TMDB and adds a movie. You pick Watching, Completed, Plan to Watch or Dropped.",
    "All shows your Watching, Completed, Plan to Watch and Dropped titles in separate sections. The chips at the top show one list. The arrows button at the top right sorts by score, title, year and more.",
    "The search box filters what you already have, by title or genre.",
    "Tap a poster to rate it and write why you liked it. Hold it for a quick menu, or hold and drag it onto another to make a series." ] },
  show: { title: "Shows", items: [
    "<b>+</b> searches TMDB and adds a show with its seasons and episode counts.",
    "Shows you're watching show the last episode you saw (like S2 E5) and a progress bar on the poster.",
    "Open a show to see every episode, season by season. Tap an episode to tick it, or use <b>Watched S2 E6</b> for the next one and <b>Mark all watched</b> for the lot.",
    "A card with a number in gold is a <b>series</b>: several titles grouped together. Tap it to see them all.",
    "<b>Hold</b> any poster for a quick menu. Hold and <b>drag</b> it onto another poster to group them into a series." ] },
  anime: { title: "Anime", items: [
    "<b>+</b> searches AniList. No key needed.",
    "Each anime season, movie or OVA is its own entry, the way AniList lists them. When you add one that's related to something you have, WatchVault offers to group them into one <b>series</b> card (like all of Overlord).",
    "Tick episodes on the title's page, and rate it the same way as movies and shows.",
    "Hold a poster for a quick menu. Hold and drag it onto another poster (or a series card) to group them.",
    "Something from TMDB that's really anime (or the other way round)? Open it, tap the \u2022\u2022\u2022 button and Move to Anime." ] },
  settings: { title: "Me", items: [
    "Your numbers: titles in each tab, completed, episodes watched and your average score.",
    "<b>TMDB key</b>: paste your free key once so movie and show search works. The steps are right there.",
    "<b>Review categories</b>: rename, reorder, add or remove the categories you score (story, characters, and so on).",
    "<b>Backup</b>: one file with your list, reviews and posters. Restore it on a new phone, iPhone or Android." ] },
  detail: { title: "A title's page", items: [
    "The four buttons at the top set its list: Watching, Completed, Plan to Watch or Dropped. Completed stays Completed until you change it.",
    "<b>Episodes</b> (shows and anime): every episode is listed with a tick. Season buttons let you look through seasons without changing anything.",
    "<b>My review</b>: an overall score out of 10 plus a score for each category. Tap a category's slider to rate it; categories you skip stay blank. Use my category average fills the overall score for you.",
    "<b>Why I liked it</b> and <b>Notes</b> save as you type.",
    "<b>Details</b>: favorite, start and finish dates and rewatch count.",
    "The \u2022\u2022\u2022 button adds it to a series, moves it to another tab, refreshes its info, sets your own poster, or removes it." ] },
  taste: { title: "My taste", items: [
    "Everything here is worked out from your own scores, on this phone.",
    "<b>What your reviews say</b>: the genres you rate highest and lowest, which category moves your overall score most, your favorite decade, and what you drop.",
    "Bars show your average score per genre, category, decade and type, plus how you spread your scores and your top and bottom titles.",
    "The chips at the top switch between everything, movies, shows and anime. Tap a title in a list to open it." ] },
  series: { title: "A series", items: [
    "Every title in the series, in release order, with its list, episodes and your score. Tap one to open it.",
    "<b>My review of the whole series</b>: an overall score (or use the average of its titles), category scores, why you liked it and notes, separate from each title's own review.",
    "<b>Details</b>: favorite, start and finish dates and how many times you've rewatched the whole thing.",
    "<b>Search and add new titles</b> searches AniList or TMDB and puts each pick straight into the series. <b>Add titles from my list</b> adds ones you already have. The \u2022\u2022\u2022 button renames or ungroups it." ] },
  import: { title: "Importing a list", items: [
    "Paste your list, one title per line. Headings (Anime:, Movies, Watched) and ticks or [x] are read for you.",
    "<b>Find matches</b> looks up every line on AniList and TMDB. Long lists take a while (about 2 seconds a line for anime); you can add what's done so far.",
    "Lines with a tick are matched well. Yellow ones need a look: tap a line to pick another match, add it as typed, or skip it. Tap the list name on the right to change it.",
    "After adding, WatchVault offers to group seasons and movies of the same show into series." ] },
  add: { title: "Adding a title", items: [
    "Type a name. Results show as you type (this part needs signal). Typos and short names like LoGH or AoT still work; if nothing matches exactly you get the closest titles.",
    "Tap a result, then pick which list it goes in. Its poster downloads once and stays on your phone.",
    "Anime results keep each show's seasons together and put movies and specials in their own sections. <b>Select several</b> (or <b>Select all</b> on a show) adds many at once and offers to make them one series.",
    "Can't find it, or no signal? <b>Add by hand</b> takes a title, year and your own poster photo." ] },
};
function maybeTip(screen) {
  const s = Store.settings;
  if (s.tipsOff || (s.tipsSeen || {})[screen] || !s.welcomed || !TIPS[screen]) return;
  if (UI.stack.some(l => l.tip)) return;
  if (!["detail", "add", "series", "taste", "import"].includes(screen) && UI.stack.length) return;   // tab tips only on the bare tab
  const t = TIPS[screen];
  const w = pushLayer(`<div class="tip"><h3>${esc(t.title)}: what you can do here</h3><ul>${t.items.map(x => `<li>${x}</li>`).join("")}</ul>
    <button class="btn primary wide" data-a="ok">Got it</button><button class="btn wide" data-a="off">Don't show tips again</button></div>`, "sheet", async () => {
    s.tipsSeen = Object.assign({}, s.tipsSeen, { [screen]: true });
    await Store.saveSettings();
  });
  UI.stack[UI.stack.length - 1].tip = true;
  w.querySelector('[data-a="ok"]').onclick = () => popLayer();
  w.querySelector('[data-a="off"]').onclick = async () => { s.tipsOff = true; popLayer(); toast("Tips are off. Turn them back on under Me."); };
}

/* ---------------- My taste ---------------- */
function rankAttr(i) { return i.isSeries ? `data-series="${esc(i.series)}"` : `data-id="${esc(i.id)}"`; }
function openTaste() {
  const w = pushLayer(`<div class="pagebar"><button class="back" data-back>${ICON.back}Back</button><h2>My taste</h2></div>
    <div class="wrap"><div class="chips" id="tk" style="padding-top:0"></div><div id="taste"></div></div>`, "page");
  w.querySelector("[data-back]").onclick = () => popLayer();
  let kind = "all";
  const bar = (label, v, max, right, sub) => `<div class="hb"><div class="hl"><span>${esc(label)}${sub ? ` <small>${esc(sub)}</small>` : ""}</span><b>${esc(right)}</b></div>
    <div class="ht"><i style="width:${max && v > 0 ? Math.max(2, Math.min(100, v / max * 100)) : 0}%"></i></div></div>`;
  const titles = n => `${n} title${n === 1 ? "" : "s"}`;
  const draw = () => {
    w.querySelector("#tk").innerHTML = [{ id: "all", label: "Everything" }].concat(KINDS).map(k => `<button class="chip ${kind === k.id ? "on" : ""}" data-k="${k.id}">${k.label}</button>`).join("");
    w.querySelectorAll("#tk .chip").forEach(b => b.onclick = () => { kind = b.dataset.k; draw(); });
    const t = computeInsights(Store.items, Store.settings.categories, kind, Store.settings.seriesInfo);
    const box = w.querySelector("#taste");
    if (!t.total) { box.innerHTML = '<div class="empty"><b>Nothing here yet</b>Add and rate some titles, and this page fills in.</div>'; return; }
    const hl = [];
    if (t.genresTop[0]) hl.push(`You rate <b>${esc(t.genresTop[0].name)}</b> highest: ${fmtScore(t.genresTop[0].avg)} on average over ${t.genresTop[0].rated} titles.`);
    if (t.genresLow[0] && t.genresLow[0].name !== (t.genresTop[0] || {}).name) hl.push(`You're toughest on <b>${esc(t.genresLow[0].name)}</b> (${fmtScore(t.genresLow[0].avg)}).`);
    if (t.catDriver && t.catDriver.corr > 0.3) hl.push(`Your overall score follows <b>${esc(t.catDriver.name.toLowerCase())}</b> most closely. When that's good, you like the whole thing.`);
    const bestCat = t.cats.filter(c => c.n >= 2).sort((a, b) => b.avg - a.avg)[0];
    if (bestCat) hl.push(`Across your reviews, <b>${esc(bestCat.name.toLowerCase())}</b> scores best (${fmtScore(bestCat.avg)}).`);
    const ratedKinds = t.kinds.filter(k => k.rated >= 2).sort((a, b) => b.avg - a.avg);
    if (kind === "all" && ratedKinds.length > 1) hl.push(`<b>${esc(ratedKinds[0].name)}</b> get your best scores (${fmtScore(ratedKinds[0].avg)}), ${esc(ratedKinds[ratedKinds.length - 1].name.toLowerCase())} the lowest (${fmtScore(ratedKinds[ratedKinds.length - 1].avg)}).`);
    const dec = t.decades.filter(d => d.rated >= 2).sort((a, b) => b.avg - a.avg)[0];
    if (dec) hl.push(`Your favorite era: <b>the ${esc(dec.name)}</b> (${fmtScore(dec.avg)}).`);
    if (t.droppedGenres[0] && t.dropped >= 2) hl.push(`What you drop most: <b>${esc(t.droppedGenres[0].name)}</b>.`);
    const maxG = Math.max(...t.genresByCount.map(g => g.n), 1);
    const maxD = Math.max(...t.dist, 1);
    box.innerHTML = `
      <div class="stats" style="margin-top:6px">
        <div class="stat"><b>${t.total}</b><span>Titles</span></div>
        <div class="stat"><b>${t.avg == null ? "\u2013" : fmtScore(t.avg)}</b><span>Average score</span></div>
        <div class="stat"><b>${t.hours}</b><span>Hours watched (about)</span></div>
        <div class="stat"><b>${t.completed}</b><span>Completed</span></div>
        <div class="stat"><b>${t.episodes}</b><span>Episodes</span></div>
        <div class="stat"><b>${t.favorites}</b><span>Favorites</span></div>
      </div>
      ${hl.length ? `<div class="section"><h4>What your reviews say</h4><div class="box"><ul class="tastelist">${hl.map(x => `<li>${x}</li>`).join("")}</ul></div></div>`
        : `<p class="note" style="margin-top:16px">Score a few more titles (overall and categories) and this page starts telling you what you like.</p>`}
      ${t.genresTop.length ? `<div class="section"><h4>Genres you rate highest</h4><div class="box">${t.genresTop.map(g => bar(g.name, g.avg, 10, fmtScore(g.avg), `${g.rated} rated`)).join("")}</div></div>` : ""}
      ${t.cats.length ? `<div class="section"><h4>Your category scores</h4><div class="box">${t.cats.map(c => bar(c.name, c.avg, 10, fmtScore(c.avg), `${c.n} rated${c.corr != null && c.n >= 3 ? `, ${c.corr >= 0.6 ? "strong" : c.corr >= 0.3 ? "some" : "little"} pull on your overall` : ""}`)).join("")}</div></div>` : ""}
      ${t.scoredCount ? `<div class="section"><h4>How you score</h4><div class="box"><div class="dist">${t.dist.map((n, k) => `<div class="dc"><i style="height:${Math.round(n / maxD * 90)}px"></i><span>${k}</span><small>${n || ""}</small></div>`).join("")}</div>
        <p class="note">${t.scoredCount} scored titles. Each bar counts scores from that number up to just under the next.</p></div></div>` : ""}
      ${kind === "all" && t.kinds.length > 1 ? `<div class="section"><h4>Movies, shows and anime</h4><div class="box">${t.kinds.map(k => bar(k.name, k.avg || 0, 10, k.avg == null ? "not scored yet" : fmtScore(k.avg), titles(k.n))).join("")}</div></div>` : ""}
      <div class="section"><h4>What you watch most</h4><div class="box">${t.genresByCount.length ? t.genresByCount.map(g => bar(g.name, g.n, maxG, String(g.n), g.avg != null ? `avg ${fmtScore(g.avg)}` : "")).join("") : '<p class="note" style="margin:0">No genres yet.</p>'}</div></div>
      ${t.decades.length > 1 ? `<div class="section"><h4>By decade</h4><div class="box">${t.decades.map(d => bar(d.name, d.avg || 0, 10, d.avg == null ? "not scored yet" : fmtScore(d.avg), titles(d.n))).join("")}</div></div>` : ""}
      ${t.formats.length > 1 ? `<div class="section"><h4>Anime by format</h4><div class="box">${t.formats.map(f => bar(f.name, f.avg || 0, 10, f.avg == null ? "not scored yet" : fmtScore(f.avg), titles(f.n))).join("")}</div></div>` : ""}
      ${t.top.length ? `<div class="section"><h4>Your top rated</h4><div class="box">${t.top.map((i, k) => `<button class="rank" ${rankAttr(i)}><span>${k + 1}. ${esc(i.title)} <small>${esc(i.isSeries ? "series" : i.year || "")}</small></span><b>${fmtScore(i.review.overall)}</b></button>`).join("")}</div></div>` : ""}
      ${t.bottom.length ? `<div class="section"><h4>Least favorite</h4><div class="box">${t.bottom.map(i => `<button class="rank" ${rankAttr(i)}><span>${esc(i.title)} <small>${esc(i.isSeries ? "series" : i.year || "")}</small></span><b>${fmtScore(i.review.overall)}</b></button>`).join("")}</div></div>` : ""}
      ${t.rewatched.length ? `<div class="section"><h4>Most rewatched</h4><div class="box">${t.rewatched.map(i => `<button class="rank" ${rankAttr(i)}><span>${esc(i.title)}${i.isSeries ? " <small>series</small>" : ""}</span><b>${i.rewatches}\u00d7</b></button>`).join("")}</div></div>` : ""}
      <div class="section"><h4>Your lists</h4><div class="box">${bar("Completed", t.completed, t.total, String(t.completed))}${bar("Watching", t.watching, t.total, String(t.watching))}${bar("Plan to Watch", t.plan, t.total, String(t.plan))}${bar("Dropped", t.dropped, t.total, String(t.dropped))}</div></div>
      <p class="note">Hours count runtimes TMDB and AniList give (movies you've completed, including rewatches, episodes ticked, and whole-series rewatches). Series scores, rewatches and favorites count alongside titles. In the genre, decade, type and format bars, a title you haven't scored uses its series' score. Genres come from TMDB and AniList.</p>`;
    box.querySelectorAll(".rank").forEach(b => b.onclick = () => b.dataset.series ? openSeries(b.dataset.series) : openDetail(b.dataset.id));
  };
  UI.stack[UI.stack.length - 1].redraw = draw;
  draw();
  maybeTip("taste");
}

/* ---------------- How-to guide ---------------- */
function openGuide() {
  const w = pushLayer(`<div class="pagebar"><button class="back" data-back>${ICON.back}Back</button><h2>How to use WatchVault</h2></div>
  <div class="wrap guide">
    ${installBanner()}
    <h4>1. Set up</h4>
    <ul>
      <li><b>iPhone:</b> open WatchVault from its Home Screen icon, not from Safari. The Home Screen app and Safari keep separate lists.</li>
      <li><b>Android:</b> install the APK once. Updates install over it and keep your list.</li>
      <li><b>Anime</b> search works right away. For <b>movies and shows</b>, get a free TMDB key and paste it under Me, TMDB key. The steps are there; it takes about 3 minutes.</li>
    </ul>
    <h4>2. Add titles</h4>
    <ul>
      <li>Go to the Movies, Shows or Anime tab and tap <b>+</b>. Search, tap a result, and choose a list: Watching, Completed, Plan to Watch or Dropped.</li>
      <li>The poster downloads once and is kept on your phone (about 20 KB each), so your list works with no signal.</li>
      <li>Anime results group each show's seasons together and split Series, Movies and Specials. Tap <b>Select several</b>, or <b>Select all</b> on a show, then <b>Add</b>: they all go in one list and you're offered to make them a series.</li>
      <li>Search forgives small typos and common short names (LoGH, AoT, JJK, TCW, LOTR). With no exact match it shows the closest titles.</li>
      <li>Not in the search? Tap <b>Add by hand</b> and use your own poster photo if you like.</li>
    </ul>
    <h4>Import a list</h4>
    <ul><li>Under Me, <b>Import a list from my notes</b>: paste a list (one title per line; headings like Anime: or Watched and ticks are understood), tap <b>Find matches</b>, check the yellow lines, then <b>Add</b>. Related seasons are offered as series.</li></ul>
    <h4>3. Track episodes</h4>
    <ul>
      <li>Open a show or anime. Every episode is listed; tap one to tick or untick it. Show titles come from TMDB the first time you open a season with signal.</li>
      <li><b>Watched S2 E6</b> ticks the next episode. <b>Mark all watched</b> ticks everything. <b>Tick season</b> and <b>Untick season</b> do one season.</li>
      <li>The season buttons only change which season you're looking at. Marking a title Completed ticks every episode, and it stays Completed until you pick another list.</li>
    </ul>
    <h4>Series</h4>
    <ul>
      <li>Group titles that belong together, like every season of an anime, or a show and its movies. A series shows as one card with a gold number in each tab it has titles in, even when it has just one title so far. Tapping it opens the series page.</li>
      <li>The series page has <b>its own review</b> of the whole series (overall score, categories, why you liked it, notes) plus favorite, dates and times rewatched, separate from each title's review. <b>Use the average of its titles</b> fills the score from your title scores.</li>
      <li>When you add an anime related to one you have (AniList) or a movie from the same collection (TMDB), WatchVault offers to group them.</li>
      <li>Fastest way: <b>hold a poster and drag it onto another</b> to group them; drop it on a series card to add it there. Holding a poster without moving opens a quick menu (list, series, remove).</li>
      <li>To group by hand, open a title, tap \u2022\u2022\u2022 then <b>Add to a series</b>. On a series page, <b>Search and add new titles</b> searches AniList or TMDB and adds straight into the series (switch movies, shows or anime at the top), <b>Add titles from my list</b> adds several you already have, and \u2022\u2022\u2022 renames or ungroups it.</li>
    </ul>
    <h4>4. Review</h4>
    <ul>
      <li>Give an <b>overall score</b> out of 10, in half points. The stars are that score out of 5.</li>
      <li>Score each <b>category</b> (story, characters, acting or voice acting, visuals or animation, soundtrack, rewatch value). Skip any that don't fit. <b>Use my category average</b> sets the overall score from them.</li>
      <li>Write <b>why you liked it</b> (or didn't) and any <b>notes</b>. They save as you type.</li>
      <li>Change the categories under Me, Review categories.</li>
    </ul>
    <h4>5. Find things</h4>
    <ul>
      <li><b>All</b> shows separate sections for Watching, Completed, Plan to Watch and Dropped; a series sits in one section as a whole. Chips at the top show one list, with counts. The search box filters by title or genre. The sort button orders by recently updated, recently added, title, your score or year.</li>
      <li>A number on a poster is your score; a gold number means a series and how many titles it has; a heart means favorite; a bar shows episode progress.</li>
    </ul>
    <h4>6. Back up</h4>
    <ul>
      <li>Under Me, <b>Back up now</b> makes one .json file with your list, reviews and posters. ${IS_ANDROID ? "It's saved in Documents/WatchVault." : "Save it to Files or iCloud Drive."}</li>
      <li><b>Restore from a backup</b> on any phone, iPhone or Android. It replaces what's there, so back up first if needed.</li>
      <li>Deleting the app deletes its list${IS_ANDROID ? "" : " (on iPhone, deleting the Home Screen icon does too)"}. Back up now and then; WatchVault reminds you if it's been 2 weeks.</li>
    </ul>
    <h4>My taste</h4>
    <ul><li>Under Me, <b>My taste</b> pulls all your reviews together: the genres you rate highest and lowest, which review category moves your overall score most, your favorite decade, how you spread your scores, your top and bottom titles, hours watched and more. Switch between everything, movies, shows and anime at the top. The more titles you score, the better it gets.</li></ul>
    <h4>Privacy</h4>
    <ul><li>No account and no ads. Your list never leaves your phone. Searches go to TMDB or AniList and posters come from them; nothing else is sent anywhere.</li></ul>
  </div>`, "page");
  w.querySelector("[data-back]").onclick = () => popLayer();
}

/* ---------------- Start ---------------- */
async function start() {
  setTheme();
  await Store.load();
  document.querySelectorAll("#tabs button").forEach(b => b.onclick = () => {
    if (UI.tab === b.dataset.tab) { window.scrollTo({ top: 0, behavior: "smooth" }); return; }
    UI.tab = b.dataset.tab; UI.status = "all"; UI.filter = ""; $("#filter").value = ""; window.scrollTo(0, 0); render();
  });
  $("#chips").onclick = e => { const c = e.target.closest(".chip"); if (c) { UI.status = c.dataset.status; render(); } };
  wireCardGestures($("#main"));
  $("#main").onclick = e => { if (Date.now() - ($("#main")._suppressClick || 0) < 600) return; const c = e.target.closest(".card"); if (!c) return; if (c.dataset.series) openSeries(c.dataset.series); else openDetail(c.dataset.id); };
  $("#filter").oninput = e => { UI.filter = e.target.value; render(); };
  $("#addBtn").onclick = openAdd;
  $("#sortBtn").onclick = async () => {
    const v = await chooseSheet("Sort by", SORTS, Store.settings.sort);
    if (v) { Store.settings.sort = v; await Store.saveSettings(); render(); }
  };
  render();
  if (!Store.settings.welcomed) showWelcome();
  else if (Store.settings.seenVersion !== APP_VERSION) showWhatsNew(Store.settings.seenVersion || "1.2.1");
  else maybeBackupNudge();
  if (Store.recovered) toast("Your list was restored from the phone's safety copy.", 3500);
  // Posters that failed to download earlier (no signal) are fetched quietly.
  setTimeout(() => fetchMissingPosters(() => { if (!UI.stack.length) render(); }), 1500);
  window.addEventListener("online", () => fetchMissingPosters(() => { if (!UI.stack.length) render(); }));
  if (!IS_ANDROID && "serviceWorker" in navigator && location.protocol === "https:") {
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => { if (!reloaded && navigator.serviceWorker.controller) { reloaded = true; if (!UI.stack.length) location.reload(); } });
    navigator.serviceWorker.register("sw.js").catch(() => { });
  }
  window.__wvReady = true;
}
window.__onThemeChange = setTheme;
start().catch(e => { document.body.innerHTML = `<p style="padding:40px 20px">WatchVault couldn't open its storage: ${esc(e.message)}</p>`; });
