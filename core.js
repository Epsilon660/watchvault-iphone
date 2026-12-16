/* WatchVault core: storage, lookups (TMDB, AniList), posters, backups. No UI here. */
"use strict";

const APP_VERSION = "1.2.1";
const DB_NAME = "watchvault";
const DB_VERSION = 1;
const IS_ANDROID = typeof window !== "undefined" && !!window.AndroidBridge;
const IS_STANDALONE = typeof window !== "undefined" && (window.navigator.standalone === true || !!(window.matchMedia && matchMedia("(display-mode: standalone)").matches));

const STATUSES = [
  { id: "watching", label: "Watching" },
  { id: "completed", label: "Completed" },
  { id: "plan", label: "Plan to Watch" },
  { id: "dropped", label: "Dropped" },
];
const KINDS = [
  { id: "movie", label: "Movies", one: "Movie" },
  { id: "show", label: "Shows", one: "Show" },
  { id: "anime", label: "Anime", one: "Anime" },
];
const DEFAULT_CATEGORIES = [
  { id: "story", name: "Story" },
  { id: "characters", name: "Characters" },
  { id: "acting", name: "Acting / voice acting" },
  { id: "visuals", name: "Visuals / animation" },
  { id: "soundtrack", name: "Soundtrack" },
  { id: "rewatch", name: "Rewatch value" },
];
const POSTER_WIDTH = 240;       // stored poster width in px (about 15 to 30 KB each)
const TMDB_IMG = "https://image.tmdb.org/t/p/w342";
const TMDB_API = "https://api.themoviedb.org/3";
const ANILIST_API = "https://graphql.anilist.co";

/* ---------------- IndexedDB ---------------- */
let _db = null;
function openDB() {
  if (_db) return Promise.resolve(_db);
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains("items")) db.createObjectStore("items", { keyPath: "id" });
      if (!db.objectStoreNames.contains("posters")) db.createObjectStore("posters");
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
    };
    r.onsuccess = () => { _db = r.result; res(_db); };
    r.onerror = () => rej(r.error);
  });
}
function tx(store, mode, fn) {
  return openDB().then(db => new Promise((res, rej) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then(v => { out = v; });
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error("aborted"));
  }));
}
function reqP(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }

const Store = {
  items: [],
  settings: null,
  async load() {
    if (navigator.storage && navigator.storage.persist) { try { await navigator.storage.persist(); } catch (e) { } }
    this.items = await tx("items", "readonly", s => reqP(s.getAll()));
    const moved = this.items.filter(migrateItem);
    if (moved.length) await tx("items", "readwrite", s => { moved.forEach(i => s.put(i)); });
    this.settings = Object.assign(defaultSettings(), (await tx("meta", "readonly", s => reqP(s.get("settings")))) || {});
    if (!this.items.length && IS_ANDROID) await this.recoverFromAndroidMirror();
    return this;
  },
  get(id) { return this.items.find(i => i.id === id); },
  async put(item) {
    item.updatedAt = Date.now();
    await tx("items", "readwrite", s => s.put(item));
    const i = this.items.findIndex(x => x.id === item.id);
    if (i >= 0) this.items[i] = item; else this.items.push(item);
    this.mirror();
    return item;
  },
  async remove(id) {
    await tx("items", "readwrite", s => s.delete(id));
    await tx("posters", "readwrite", s => s.delete(id));
    this.items = this.items.filter(i => i.id !== id);
    Posters.forget(id);
    this.mirror();
  },
  async saveSettings() {
    await tx("meta", "readwrite", s => s.put(this.settings, "settings"));
    this.mirror();
  },
  /* Android: also keep a plain copy of the list (no posters) in the app's private files, as a safety net. */
  _mirrorTimer: null,
  mirror() {
    if (!IS_ANDROID) return;
    clearTimeout(this._mirrorTimer);
    this._mirrorTimer = setTimeout(() => {
      try { window.AndroidBridge.writeText("library.json", JSON.stringify({ items: this.items, settings: this.settings })); } catch (e) { }
    }, 800);
  },
  async recoverFromAndroidMirror() {
    try {
      const t = window.AndroidBridge.readText("library.json");
      if (!t) return;
      const d = JSON.parse(t);
      if (!Array.isArray(d.items) || !d.items.length) return;
      await tx("items", "readwrite", s => { d.items.forEach(i => s.put(i)); });
      if (d.settings) { this.settings = Object.assign(defaultSettings(), d.settings); await tx("meta", "readwrite", s => s.put(this.settings, "settings")); }
      this.items = d.items;
      this.recovered = true;
    } catch (e) { }
  },
};

function defaultSettings() {
  return {
    tmdbKey: "",
    categories: DEFAULT_CATEGORIES.map(c => Object.assign({}, c)),
    sort: "updated",
    welcomed: false,
    tipsSeen: {},      // first-visit tips already shown, by screen
    tipsOff: false,    // "Don't show tips again"
    seriesInfo: {},    // series name -> its own review, favorite, dates, rewatches
    lastBackup: 0,
  };
}

/* ---------------- Items ---------------- */
function newItem(fields) {
  const now = Date.now();
  return Object.assign({
    id: "manual-" + now.toString(36) + Math.random().toString(36).slice(2, 6),
    kind: "movie", source: "manual", sourceId: null,
    title: "", altTitle: "", year: "", overview: "", genres: [], format: "",
    runtime: 0, totalEpisodes: 0, seasons: [],
    status: "plan",
    watched: {},          // season number -> episode numbers checked off (see seasonList)
    series: "",           // name of the series this title is grouped in, if any
    related: [],          // AniList ids of sequels/prequels, for grouping suggestions
    collection: null,     // TMDB movie collection { id, name }, for grouping suggestions
    review: { overall: null, cats: {}, why: "", notes: "" },
    startedAt: "", finishedAt: "", rewatches: 0, favorite: false,
    posterUrl: "", hasPoster: false,
    addedAt: now, updatedAt: now,
  }, fields);
}

/* ---------------- Episodes ----------------
   item.watched maps a season number to the episode numbers checked off, e.g. { "1": [1,2,3], "2": [1] }.
   Anime and shows without TMDB season info use season "1". A title marked Completed counts as fully
   watched whatever is checked, so browsing or unticking an episode never undoes Completed. */
function showSeasons(item) { return (item.seasons || []).filter(s => s.n > 0 && s.eps > 0).sort((a, b) => a.n - b.n); }
function seasonList(item) {
  if (item.kind === "movie") return [];
  const ss = item.kind === "show" ? showSeasons(item) : [];
  if (ss.length) return ss;
  const seen = (item.watched && item.watched["1"]) || [];
  const known = item.totalEpisodes || 0;
  return [{ n: 1, eps: known || Math.max(0, ...seen), open: !known }];   // open: total not known yet (still airing)
}
function watchedIn(item, n) { return ((item.watched || {})[String(n)] || []).slice().sort((a, b) => a - b); }
function setWatched(item, n, list) {
  item.watched = Object.assign({}, item.watched);
  const u = Array.from(new Set(list)).filter(e => e > 0).sort((a, b) => a - b);
  if (u.length) item.watched[String(n)] = u; else delete item.watched[String(n)];
}
function isWatched(item, n, e) { return watchedIn(item, n).includes(e); }
function toggleEpisode(item, n, e) {
  const w = watchedIn(item, n);
  setWatched(item, n, w.includes(e) ? w.filter(x => x !== e) : w.concat(e));
}
function markSeason(item, n, on) {
  const s = seasonList(item).find(x => x.n === n);
  if (!s) return;
  setWatched(item, n, on ? Array.from({ length: s.eps }, (_, i) => i + 1) : []);
}
function markAllWatched(item) { for (const s of seasonList(item)) if (s.eps) markSeason(item, s.n, true); }
function finishProgress(item) { markAllWatched(item); }

/* Episodes watched and total, for progress bars. */
function episodeCount(item) {
  if (item.kind === "movie") return { watched: item.status === "completed" ? 1 : 0, total: 1 };
  let watched = 0, total = 0;
  for (const s of seasonList(item)) {
    total += s.eps;
    watched += s.open ? watchedIn(item, s.n).length : watchedIn(item, s.n).filter(e => e <= s.eps).length;
  }
  if (item.status === "completed" && total) watched = total;
  return { watched, total };
}
/* The episode after the furthest one checked off: { n, e } or null when everything is watched. */
function nextUp(item) {
  const ss = seasonList(item);
  let last = null;
  for (const s of ss) { const w = watchedIn(item, s.n); if (w.length) last = { n: s.n, e: w[w.length - 1] }; }
  if (!last) return ss.length && (ss[0].eps || ss[0].open) ? { n: ss[0].n, e: 1 } : null;
  const cur = ss.find(s => s.n === last.n);
  if (cur.open || last.e < cur.eps) return { n: cur.n, e: last.e + 1 };
  const nxt = ss.find(s => s.n > cur.n && s.eps);
  if (nxt) return { n: nxt.n, e: 1 };
  for (const s of ss) for (let e = 1; e <= s.eps; e++) if (!isWatched(item, s.n, e)) return { n: s.n, e };   // a skipped one
  return null;
}
function lastWatched(item) {
  let last = null;
  for (const s of seasonList(item)) { const w = watchedIn(item, s.n); if (w.length) last = { n: s.n, e: w[w.length - 1] }; }
  return last;
}
/* Check off the next episode. Returns "done" when that was the last one. */
function nextEpisode(item) {
  const nx = nextUp(item);
  if (!nx) return "done";
  setWatched(item, nx.n, watchedIn(item, nx.n).concat(nx.e));
  return nextUp(item) ? "" : "done";
}
/* 1.0 stored a single position ({season, episode}); turn it into checked-off episodes. */
function migrateItem(item) {
  if (item.watched || item.kind === "movie") { if (!item.watched) item.watched = {}; return false; }
  item.watched = {};
  const p = item.progress || {};
  const ss = item.kind === "show" ? showSeasons(item) : [];
  if (ss.length) {
    for (const s of ss) {
      if (s.n < (p.season || 1)) markSeason(item, s.n, true);
      else if (s.n === (p.season || 1) && p.episode) setWatched(item, s.n, Array.from({ length: Math.min(p.episode, s.eps) }, (_, i) => i + 1));
    }
  } else if (p.episode) setWatched(item, 1, Array.from({ length: p.episode }, (_, i) => i + 1));
  if (item.status === "completed") markAllWatched(item);
  return true;
}

function categoryAverage(item, categories) {
  const vals = categories.map(c => item.review.cats[c.id]).filter(v => typeof v === "number");
  if (!vals.length) return null;
  return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length * 2) / 2;
}

function sortItems(list, how) {
  const t = s => (s.title || "").toLowerCase().replace(/^(the|a|an) /, "");
  const by = {
    updated: (a, b) => b.updatedAt - a.updatedAt,
    added: (a, b) => b.addedAt - a.addedAt,
    title: (a, b) => t(a).localeCompare(t(b)),
    score: (a, b) => (b.review.overall ?? -1) - (a.review.overall ?? -1) || t(a).localeCompare(t(b)),
    year: (a, b) => (String(b.year) || "").localeCompare(String(a.year) || ""),
  }[how] || ((a, b) => b.updatedAt - a.updatedAt);
  return list.slice().sort(by);
}

/* ---------------- TMDB (movies and shows) ---------------- */
function tmdbHeaders(key) {
  return key.startsWith("eyJ") ? { Authorization: "Bearer " + key, Accept: "application/json" } : { Accept: "application/json" };
}
function tmdbUrl(path, params, key) {
  const u = new URL(TMDB_API + path);
  for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, v);
  if (!key.startsWith("eyJ")) u.searchParams.set("api_key", key);
  return u.toString();
}
async function tmdbGet(path, params) {
  const key = (Store.settings.tmdbKey || "").trim();
  if (!key) throw new Error("NOKEY");
  let r;
  try { r = await fetchWithTimeout(tmdbUrl(path, params, key), { headers: tmdbHeaders(key) }, 12000); }
  catch (e) { throw new Error("OFFLINE"); }
  if (r.status === 401) throw new Error("BADKEY");
  if (!r.ok) throw new Error("TMDB error " + r.status);
  return r.json();
}
async function tmdbTestKey(key) {
  const r = await fetchWithTimeout(tmdbUrl("/configuration", {}, key.trim()), { headers: tmdbHeaders(key.trim()) }, 12000);
  return r.ok;
}
async function tmdbSearch(kind, q) {
  const type = kind === "movie" ? "movie" : "tv";
  const d = await tmdbGet("/search/" + type, { query: q, include_adult: "false", language: "en-US", page: "1" });
  return (d.results || []).slice(0, 20).map(r => ({
    source: "tmdb", sourceId: r.id, kind,
    title: r.title || r.name || "", altTitle: (r.original_title || r.original_name) !== (r.title || r.name) ? (r.original_title || r.original_name || "") : "",
    year: (r.release_date || r.first_air_date || "").slice(0, 4),
    overview: r.overview || "",
    thumb: r.poster_path ? "https://image.tmdb.org/t/p/w92" + r.poster_path : "",
    posterUrl: r.poster_path ? TMDB_IMG + r.poster_path : "",
  }));
}
async function tmdbDetails(kind, id) {
  if (kind === "movie") {
    const d = await tmdbGet("/movie/" + id, { language: "en-US" });
    const c = d.belongs_to_collection;
    return { genres: (d.genres || []).map(g => g.name), runtime: d.runtime || 0, overview: d.overview || "",
      collection: c ? { id: c.id, name: (c.name || "").replace(/ Collection$/i, "") } : null };
  }
  const d = await tmdbGet("/tv/" + id, { language: "en-US" });
  return {
    genres: (d.genres || []).map(g => g.name), overview: d.overview || "",
    runtime: (d.episode_run_time && d.episode_run_time[0]) || 0,
    totalEpisodes: d.number_of_episodes || 0,
    seasons: (d.seasons || []).map(s => ({ n: s.season_number, eps: s.episode_count || 0 })).filter(s => s.n > 0 && s.eps > 0),
    airing: d.status || "",
  };
}

/* Episode titles for one season, kept on the item so the list shows them offline later. */
async function tmdbSeasonTitles(id, n) {
  const d = await tmdbGet("/tv/" + id + "/season/" + n, { language: "en-US" });
  return (d.episodes || []).map(e => e.name || "");
}

/* ---------------- Series: titles grouped together (anime seasons, a show and its movies...) ---------------- */
function seriesNames(items) {
  return Array.from(new Set(items.map(i => i.series).filter(Boolean))).sort((a, b) => a.localeCompare(b));
}
function seriesMembers(items, name) {
  return items.filter(i => i.series === name).sort((a, b) => String(a.year || "9999").localeCompare(String(b.year || "9999")) || a.addedAt - b.addedAt);
}
/* A series' own review and details (kept in settings, so backups carry it). */
function seriesInfo(name, create) {
  const all = Store.settings.seriesInfo || (Store.settings.seriesInfo = {});
  if (!all[name] && create) all[name] = { review: { overall: null, cats: {}, why: "", notes: "" }, favorite: false, startedAt: "", finishedAt: "", rewatches: 0 };
  return all[name] || null;
}
async function renameSeries(from, to) {
  for (const i of seriesMembers(Store.items, from)) { i.series = to; await Store.put(i); }
  const all = Store.settings.seriesInfo || {};
  if (all[from]) { if (!all[to]) all[to] = all[from]; delete all[from]; await Store.saveSettings(); }
}
/* A short series name from a title: "Overlord II" -> "Overlord", "Attack on Titan Season 3" -> "Attack on Titan". */
function baseTitle(t) {
  return String(t || "").replace(/\s*[:(\-].*$/, "").replace(/\s+(season|part|cour)\s*\d+.*$/i, "")
    .replace(/\s+(\d+(st|nd|rd|th)\s+season|[IVX]+|\d+)$/i, "").trim() || String(t || "");
}
/* After adding a title: is something already in the list from the same series? Returns
   { name, others } (others = titles not yet in that series) or null. */
function seriesSuggestion(item, items) {
  const rel = items.filter(o => o.id !== item.id && (
    (item.source === "anilist" && o.source === "anilist" && ((item.related || []).includes(o.sourceId) || (o.related || []).includes(item.sourceId))) ||
    (item.collection && o.collection && o.collection.id === item.collection.id)));
  if (!rel.length) return null;
  const named = rel.find(o => o.series);
  const name = named ? named.series : (item.collection ? item.collection.name : baseTitle(rel.concat(item).sort((a, b) => String(a.year).localeCompare(String(b.year)))[0].title));
  return { name, others: rel.filter(o => o.series !== name) };
}

/* ---------------- AniList (anime, no key) ---------------- */
const ANILIST_QUERY = `query ($q: String) { Page(perPage: 20) { media(search: $q, type: ANIME, isAdult: false, sort: SEARCH_MATCH) {
  id title { romaji english } format episodes duration seasonYear startDate { year } genres status
  coverImage { medium large } description(asHtml: false)
  relations { edges { relationType node { id type } } } } } }`;
const SERIES_LINKS = ["PREQUEL", "SEQUEL", "PARENT", "SIDE_STORY", "SPIN_OFF", "ALTERNATIVE", "SUMMARY"];
const ANIME_FORMATS = { TV: "TV series", TV_SHORT: "TV short", MOVIE: "Movie", SPECIAL: "Special", OVA: "OVA", ONA: "ONA", MUSIC: "Music" };
async function anilistSearch(q) {
  let r;
  try {
    r = await fetchWithTimeout(ANILIST_API, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query: ANILIST_QUERY, variables: { q } }),
    }, 12000);
  } catch (e) { throw new Error("OFFLINE"); }
  if (!r.ok) throw new Error("AniList error " + r.status);
  const d = await r.json();
  return ((d.data && d.data.Page && d.data.Page.media) || []).map(m => ({
    source: "anilist", sourceId: m.id, kind: "anime",
    title: m.title.english || m.title.romaji || "",
    altTitle: m.title.english && m.title.romaji && m.title.english !== m.title.romaji ? m.title.romaji : "",
    year: String(m.seasonYear || (m.startDate && m.startDate.year) || ""),
    overview: cleanText(m.description || ""),
    format: ANIME_FORMATS[m.format] || m.format || "",
    totalEpisodes: m.episodes || 0, runtime: m.duration || 0,
    genres: m.genres || [],
    related: ((m.relations && m.relations.edges) || []).filter(e => e.node && e.node.type === "ANIME" && SERIES_LINKS.includes(e.relationType)).map(e => e.node.id),
    thumb: (m.coverImage && m.coverImage.medium) || "",
    posterUrl: (m.coverImage && (m.coverImage.large || m.coverImage.medium)) || "",
  }));
}
function cleanText(s) {
  return s.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/\n{3,}/g, "\n\n").trim();
}

function fetchWithTimeout(url, opts, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  return fetch(url, Object.assign({}, opts, { signal: ctl.signal })).finally(() => clearTimeout(t));
}

/* ---------------- Posters: downloaded once, shrunk, kept on the phone ---------------- */
const Posters = {
  urls: new Map(),
  async save(id, url) {
    if (!url) return false;
    try {
      const r = await fetchWithTimeout(url, { mode: "cors" }, 15000);
      if (!r.ok) return false;
      const small = await shrinkImage(await r.blob());
      await tx("posters", "readwrite", s => s.put(small, id));
      this.forget(id);
      return true;
    } catch (e) { return false; }
  },
  async putBlob(id, blob) { await tx("posters", "readwrite", s => s.put(blob, id)); this.forget(id); },
  async blob(id) { return tx("posters", "readonly", s => reqP(s.get(id))); },
  async url(id) {
    if (this.urls.has(id)) return this.urls.get(id);
    const b = await this.blob(id);
    if (!b) return "";
    const u = URL.createObjectURL(b);
    this.urls.set(id, u);
    return u;
  },
  forget(id) { const u = this.urls.get(id); if (u) { URL.revokeObjectURL(u); this.urls.delete(id); } },
  async totalBytes() {
    const all = await tx("posters", "readonly", s => reqP(s.getAll()));
    return all.reduce((a, b) => a + (b ? b.size : 0), 0);
  },
};
async function shrinkImage(blob) {
  try {
    const img = await loadImage(blob);
    const w = Math.min(POSTER_WIDTH, img.width), h = Math.round(img.height * w / img.width);
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    c.getContext("2d").drawImage(img, 0, 0, w, h);
    const out = await new Promise(res => c.toBlob(res, "image/jpeg", 0.8));
    return out && out.size < blob.size ? out : blob;
  } catch (e) { return blob; }
}
function loadImage(blob) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(blob);
    const i = new Image();
    i.onload = () => { URL.revokeObjectURL(u); res(i); };
    i.onerror = () => { URL.revokeObjectURL(u); rej(new Error("bad image")); };
    i.src = u;
  });
}
/* Retry posters that couldn't download when the title was added (no signal at the time). */
async function fetchMissingPosters(onDone) {
  if (!navigator.onLine) return 0;
  let n = 0;
  for (const it of Store.items) {
    if (it.hasPoster || !it.posterUrl) continue;
    if (await Posters.save(it.id, it.posterUrl)) { it.hasPoster = true; await Store.put(it); n++; if (onDone) onDone(it); }
  }
  return n;
}

/* ---------------- My taste: everything worked out from your reviews ---------------- */
function avgOf(vals) { return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length * 10) / 10 : null; }
function correlation(xs, ys) {
  const n = xs.length; if (n < 3) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let k = 0; k < n; k++) { sxy += (xs[k] - mx) * (ys[k] - my); sxx += (xs[k] - mx) ** 2; syy += (ys[k] - my) ** 2; }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
}
function computeInsights(items, categories, kind, seriesData) {
  const list = items.filter(i => !kind || kind === "all" || i.kind === kind);
  // Series count too: their own score, rewatches and favorite, when they have a title of this kind.
  const sers = Object.entries(seriesData || {}).map(([name, info]) => ({ name, info, members: items.filter(i => i.series === name) }))
    .filter(x => x.members.length && x.members.some(i => list.includes(i)) && x.info);
  const titleMinutes = i => i.kind === "movie" ? (i.status === "completed" ? i.runtime || 0 : 0) : episodeCount(i).watched * (i.runtime || 0);
  const asRow = x => ({ id: "series:" + x.name, series: x.name, title: x.name, year: "", isSeries: true, review: x.info.review || {}, rewatches: x.info.rewatches || 0, favorite: !!x.info.favorite });
  const scored = list.filter(i => i.review && i.review.overall != null);
  const by = (key, pick) => {
    const m = new Map();
    for (const i of list) for (const k of [].concat(key(i)).filter(Boolean)) {
      if (!m.has(k)) m.set(k, { name: k, n: 0, scores: [] });
      const e = m.get(k); e.n++; if (i.review && i.review.overall != null) e.scores.push(i.review.overall);
    }
    return Array.from(m.values()).map(e => ({ name: e.name, n: e.n, rated: e.scores.length, avg: avgOf(e.scores) }));
  };
  const genres = by(i => i.genres || []);
  const decades = by(i => /^\d{4}$/.test(String(i.year)) ? String(i.year).slice(0, 3) + "0s" : null).sort((a, b) => a.name.localeCompare(b.name));
  const kinds = by(i => ({ movie: "Movies", show: "Shows", anime: "Anime" })[i.kind]);
  const formats = by(i => i.kind === "anime" ? i.format : null);
  const cats = categories.map(c => {
    const pairs = list.filter(i => i.review && typeof i.review.cats[c.id] === "number");
    const withOverall = pairs.filter(i => i.review.overall != null);
    return { id: c.id, name: c.name, n: pairs.length, avg: avgOf(pairs.map(i => i.review.cats[c.id])),
      corr: correlation(withOverall.map(i => i.review.cats[c.id]), withOverall.map(i => i.review.overall)) };
  });
  const dist = Array.from({ length: 11 }, () => 0);
  for (const i of scored) dist[Math.min(10, Math.floor(i.review.overall))]++;
  let minutes = 0;
  for (const i of list) {
    if (i.kind === "movie") { if (i.status === "completed") minutes += (i.runtime || 0) * (1 + (i.rewatches || 0)); }
    else minutes += episodeCount(i).watched * (i.runtime || 0);
  }
  for (const x of sers) minutes += (x.info.rewatches || 0) * x.members.filter(i => list.includes(i)).reduce((a, i) => a + titleMinutes(i), 0);
  const srows = sers.map(asRow);
  const count = s => list.filter(i => i.status === s).length;
  const ranked = scored.concat(srows.filter(r => r.review.overall != null)).sort((a, b) => b.review.overall - a.review.overall || a.title.localeCompare(b.title));
  const rg = genres.filter(g => g.rated >= 2).sort((a, b) => b.avg - a.avg || b.rated - a.rated);
  const dropped = by(i => i.status === "dropped" ? i.genres || [] : null).sort((a, b) => b.n - a.n);
  return {
    total: list.length, scoredCount: scored.length, avg: avgOf(scored.map(i => i.review.overall)),
    completed: count("completed"), watching: count("watching"), plan: count("plan"), dropped: count("dropped"),
    favorites: list.filter(i => i.favorite).length + srows.filter(r => r.favorite).length, hours: Math.round(minutes / 60),
    episodes: list.filter(i => i.kind !== "movie").reduce((a, i) => a + episodeCount(i).watched, 0),
    dist, kinds, formats: formats.sort((a, b) => b.n - a.n), decades,
    genresByCount: genres.slice().sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).slice(0, 10),
    genresTop: rg.slice(0, 6), genresLow: rg.length > 3 ? rg.slice(-3).reverse() : [],
    droppedGenres: dropped.slice(0, 5),
    cats: cats.filter(c => c.n), catDriver: cats.filter(c => c.corr != null && c.n >= 3).sort((a, b) => b.corr - a.corr)[0] || null,
    top: ranked.slice(0, 5), bottom: ranked.length > 5 ? ranked.slice(-3).reverse() : [],
    rewatched: list.concat(srows).filter(i => i.rewatches > 0).sort((a, b) => b.rewatches - a.rewatches).slice(0, 5),
  };
}

/* ---------------- Backup and restore (one .json file, works across iPhone and Android) ---------------- */
function blobToDataURL(b) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
}
async function dataURLToBlob(u) { return (await fetch(u)).blob(); }

async function makeBackup(withPosters) {
  const posters = {};
  if (withPosters) {
    for (const it of Store.items) {
      if (!it.hasPoster) continue;
      const b = await Posters.blob(it.id);
      if (b) posters[it.id] = await blobToDataURL(b);
    }
  }
  const settings = Object.assign({}, Store.settings);
  delete settings.tmdbKey;   // the key stays on this phone; paste it again after restoring elsewhere
  return JSON.stringify({ app: "WatchVault", format: 1, version: APP_VERSION, exportedAt: new Date().toISOString(), settings, items: Store.items, posters });
}
function backupName() {
  const d = new Date();
  const p = n => String(n).padStart(2, "0");
  return `WatchVault backup ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`;
}
function parseBackup(text) {
  let d;
  try { d = JSON.parse(text); } catch (e) { throw new Error("That file isn't a WatchVault backup."); }
  if (!d || d.app !== "WatchVault" || !Array.isArray(d.items)) throw new Error("That file isn't a WatchVault backup.");
  for (const it of d.items) if (!it || typeof it.id !== "string" || !it.kind) throw new Error("The backup's data is damaged.");
  return d;
}
/* Replaces the whole library with the backup's. */
async function restoreBackup(d) {
  const key = Store.settings.tmdbKey;
  const items = d.items.map(it => newItem(Object.assign({}, it, { hasPoster: !!(d.posters && d.posters[it.id]) || false })));
  const posterBlobs = {};
  for (const [id, u] of Object.entries(d.posters || {})) { try { posterBlobs[id] = await dataURLToBlob(u); } catch (e) { } }
  const db = await openDB();
  await new Promise((res, rej) => {
    const t = db.transaction(["items", "posters", "meta"], "readwrite");
    t.objectStore("items").clear();
    t.objectStore("posters").clear();
    for (const it of items) { it.hasPoster = !!posterBlobs[it.id]; t.objectStore("items").put(it); }
    for (const [id, b] of Object.entries(posterBlobs)) t.objectStore("posters").put(b, id);
    const settings = Object.assign(defaultSettings(), d.settings || {}, { tmdbKey: key, welcomed: true });
    t.objectStore("meta").put(settings, "settings");
    t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
  for (const id of Array.from(Posters.urls.keys())) Posters.forget(id);
  await Store.load();
  Store.mirror();
  return { items: items.length, posters: Object.keys(posterBlobs).length };
}

if (typeof module !== "undefined") module.exports = { computeInsights, episodeCount, nextEpisode, nextUp, lastWatched, toggleEpisode, markSeason, markAllWatched, seasonList, migrateItem, seriesSuggestion, finishProgress, newItem, categoryAverage, sortItems, parseBackup };
