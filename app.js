(function () {
  "use strict";
  const networks = {
    youtube: "YouTube",
    instagram: "Instagram",
    tiktok: "TikTok",
  };
  const pages = { overview: "Overview", posts: "Posts", channels: "Channels" };
  const arrows =
    '<svg viewBox="0 0 24 24" class="arrow-svg" aria-hidden="true"><path d="M6 18 18 6M8 6h10v10"/></svg>';
  const state = {
    snapshot: null,
    page: "overview",
    film: null,
    query: "",
    channel: "all",
    sort: "new",
    chart: "views",
    loading: false,
    native: null,
    feed: null,
  };
  const $ = (selector) => document.querySelector(selector);
  const esc = (value) =>
    String(value ?? "").replace(
      /[&<>"']/g,
      (ch) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[ch],
    );
  const count = (value) =>
    Number.isFinite(value) ? new Intl.NumberFormat("en-US").format(value) : "—";
  const epoch = (iso) =>
    typeof iso === "string" && Number.isFinite(Date.parse(iso))
      ? Date.parse(iso)
      : null;
  const date = (iso, brief = false) =>
    epoch(iso) === null
      ? "Time unavailable"
      : new Intl.DateTimeFormat(
          "en-US",
          brief
            ? { month: "short", day: "numeric", timeZone: "America/New_York" }
            : {
                month: "short",
                day: "numeric",
                year: "numeric",
                hour: "numeric",
                minute: "2-digit",
                timeZone: "America/New_York",
              },
        ).format(new Date(iso)) + (brief ? "" : " ET");
  const numeric = (n) =>
    typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null;
  function publicUrl(platform, text, account = false) {
    try {
      const url = new URL(text);
      if (url.protocol !== "https:" || url.username || url.password || url.port)
        return null;
      const host = url.hostname.toLowerCase().replace(/^www\./, ""),
        path = url.pathname;
      if (platform === "youtube" && host === "youtube.com") {
        if (account && /^\/@okaybuthowstudio\/?$/i.test(path))
          return url.origin + path;
        if (!account && /^\/shorts\/[a-zA-Z0-9_-]{11}\/?$/.test(path))
          return url.origin + path;
        const id = url.searchParams.get("v");
        if (
          !account &&
          path === "/watch" &&
          /^[a-zA-Z0-9_-]{11}$/.test(id || "")
        )
          return url.origin + "/watch?v=" + id;
      }
      if (
        platform === "instagram" &&
        host === "instagram.com" &&
        (account
          ? /^\/okaybuthowstudio\/?$/i
          : /^\/(?:okaybuthowstudio\/)?(?:p|reel)\/[a-zA-Z0-9_-]+\/?$/i
        ).test(path)
      )
        return url.origin + path;
      if (
        platform === "tiktok" &&
        host === "tiktok.com" &&
        (account
          ? /^\/@okay\.but\.how8\/?$/
          : /^\/@okay\.but\.how8\/video\/\d+\/?$/
        ).test(path)
      )
        return url.origin + path;
    } catch {}
    return null;
  }
  function cleanSnapshot(raw) {
    if (!raw || !Array.isArray(raw.films) || !Array.isArray(raw.posts))
      throw Error("Missing film data");
    const films = new Map();
    for (const row of raw.films) {
      if (
        !row ||
        typeof row.id !== "string" ||
        !/^[a-z0-9_-]{1,100}$/i.test(row.id) ||
        typeof row.title !== "string" ||
        !row.title.trim()
      )
        continue;
      const thumbnail =
        typeof row.thumbnail === "string" &&
        /^(?:\.\/)?assets\/[a-z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(
          row.thumbnail,
        )
          ? row.thumbnail
          : null;
      films.set(row.id, { id: row.id, title: row.title.trim(), thumbnail });
    }
    const seen = new Set(),
      posts = [],
      capturedAt = epoch(raw.asOf);
    for (const row of raw.posts) {
      if (
        !row ||
        !films.has(row.filmId) ||
        !Object.hasOwn(networks, row.platform)
      )
        continue;
      if (row.status && !["live", "published", "public"].includes(row.status))
        continue;
      const releasedAt = epoch(row.publishedAt);
      if (releasedAt !== null && capturedAt !== null && releasedAt > capturedAt)
        continue;
      const url = publicUrl(row.platform, row.url);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      posts.push({
        filmId: row.filmId,
        platform: row.platform,
        url,
        publishedAt: epoch(row.publishedAt) === null ? null : row.publishedAt,
        views: numeric(row.views),
        viewsApproximate: row.viewsApproximate === true,
        viewsObservedAt:
          epoch(row.viewsObservedAt) === null ? null : row.viewsObservedAt,
        likes: numeric(row.likes),
        likesObservedAt:
          epoch(row.likesObservedAt) === null ? null : row.likesObservedAt,
      });
    }
    const released = new Set(posts.map((p) => p.filmId));
    const channels = Object.fromEntries(
      Object.keys(networks)
        .map((key) => [key, publicUrl(key, raw.channels?.[key], true)])
        .filter(([, url]) => url),
    );
    return {
      asOf: epoch(raw.asOf) === null ? null : raw.asOf,
      films: [...films.values()].filter((f) => released.has(f.id)),
      posts,
      channels,
    };
  }
  const network = (p) =>
    `<span class="network ${p}">${esc(networks[p])}</span>`;
  const external = (url, label, cls = "text-link") =>
    url
      ? `<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)} ${arrows}</a>`
      : "";
  const thumb = (f, cls = "") =>
    f?.thumbnail
      ? `<img class="${cls}" src="${esc(f.thumbnail)}" loading="lazy" alt="">`
      : "";
  const filmById = (id) => state.snapshot.films.find((f) => f.id === id);
  const fmt = (n, approx = false) =>
    `${n != null && approx ? "≈ " : ""}${count(n)}`;
  function aggregate(posts, key = "views") {
    const measured = posts.filter((p) => Number.isFinite(p[key]));
    return {
      n: measured.length,
      value: measured.length
        ? measured.reduce((sum, p) => sum + p[key], 0)
        : null,
      approx: key === "views" && measured.some((p) => p.viewsApproximate),
    };
  }
  function filmRows() {
    return state.snapshot.films.map((f) => {
      const posts = state.snapshot.posts.filter((p) => p.filmId === f.id);
      const dates = posts
        .map((p) => p.publishedAt)
        .filter(Boolean)
        .sort((a, b) => epoch(a) - epoch(b));
      return { f, posts, ...aggregate(posts), released: dates[0] || null };
    });
  }
  const heading = (title, desc, extra = "") =>
    `<div class="heading"><div><h1>${esc(title)}</h1>${desc ? `<p>${esc(desc)}</p>` : ""}</div>${extra}</div>`;
  const stat = (label, value, note) =>
    `<div class="stat"><dt>${esc(label)}</dt><dd>${esc(value)}</dd><small>${esc(note)}</small></div>`;
  const more = (href, label) =>
    `<a class="text-link" href="#${href}">${esc(label)} <span aria-hidden="true">→</span></a>`;
  function barChart(key) {
    const isViews = key === "views",
      rows = Object.keys(networks)
        .map((platform) => {
          const posts = state.snapshot.posts.filter(
            (p) => p.platform === platform,
          );
          return { platform, posts, ...aggregate(posts, key) };
        })
        .filter((r) => r.posts.length)
        .sort((a, b) => (b.value ?? -1) - (a.value ?? -1)),
      max = Math.max(1, ...rows.map((r) => r.value ?? 0));
    if (!rows.length)
      return '<p class="empty">No channel measurements are available yet.</p>';
    return `<div class="bars">${rows.map((r) => `<div><div class="bar-label">${network(r.platform)}<b title="${r.n} of ${r.posts.length} posts reported">${fmt(r.value, r.approx)}</b></div><div class="bar-track ${r.platform}" aria-hidden="true"><i style="width:${((r.value ?? 0) * 100) / max}%"></i></div></div>`).join("")}</div><p class="fine">${isViews ? "Views can include replays and paid distribution. Each platform counts views independently." : "Likes are counted only for posts with a reported figure."}</p>`;
  }
  function feature(rows) {
    const leader =
      [...rows]
        .filter((x) => x.value !== null)
        .sort((a, b) => b.value - a.value)[0] || rows[0];
    if (!leader)
      return '<div class="panel"><p class="empty">Released films will appear here.</p></div>';
    return `<button type="button" data-film="${esc(leader.f.id)}" class="feature">${thumb(leader.f)}<span class="feature-label">${leader.value != null ? "Most viewed film" : "Watch the film"}</span><span class="feature-copy"><strong>${esc(leader.f.title)}</strong><small>${leader.value == null ? "Choose a channel to watch" : fmt(leader.value, leader.approx) + " views across " + leader.n + " " + (leader.n === 1 ? "post" : "posts")}</small></span><span aria-hidden="true" class="feature-arrow">↗</span></button>`;
  }
  function overview() {
    const { posts, films } = state.snapshot,
      views = aggregate(posts),
      likes = aggregate(posts, "likes"),
      rows = filmRows().sort(
        (a, b) => (epoch(b.released) ?? -1) - (epoch(a.released) ?? -1),
      );
    return (
      heading(
        "Film overview",
        "Original animated shorts from Okay But How?",
        more("posts", "Browse posts"),
      ) +
      `<dl class="stats">${stat("Reported views", fmt(views.value, views.approx), `${views.n} of ${posts.length} posts measured`)}${stat("Reported likes", count(likes.value), `${likes.n} of ${posts.length} posts measured`)}${stat("Released films", count(films.length), `${posts.length} public channel posts`)}</dl>` +
      `<div class="overview-grid">${feature(rows)}<section class="panel"><div class="panel-heading"><h2>Views by channel</h2><p>Latest recorded views across released posts</p></div>${barChart("views")}</section></div>` +
      `<div class="section-head"><div><h2>Watch the films</h2><p>Choose a film to see where it’s playing.</p></div></div>` +
      (rows.length
        ? `<div class="shelf">${rows.map((r) => `<button type="button" class="film-card" data-film="${esc(r.f.id)}"><span class="card-pic">${thumb(r.f)}</span><span class="card-text"><strong>${esc(r.f.title)}</strong><small>${r.released ? "Released " + esc(date(r.released, true)) + " · " : ""}${r.posts.length} ${r.posts.length === 1 ? "post" : "posts"}</small></span></button>`).join("")}</div>`
        : '<p class="empty">No films have been released yet.</p>')
    );
  }
  const options = (list, selected) =>
    list
      .map(
        ([v, k]) =>
          `<option value="${esc(v)}" ${v === selected ? "selected" : ""}>${esc(k)}</option>`,
      )
      .join("");
  function filterControls() {
    return `<div class="filters"><label class="field"><span>Film title</span><input id="search" type="search" autocomplete="off" value="${esc(state.query)}" placeholder="Search films"></label><label class="field"><span>Channel</span><select id="channel" aria-label="Channel">${options([["all", "All channels"], ...Object.entries(networks)], state.channel)}</select></label><label class="field"><span>Sort by</span><select id="sort" aria-label="Sort by">${options(
      [
        ["new", "Newest first"],
        ["views", "Most views"],
        ["likes", "Most likes"],
        ["title", "Film title"],
      ],
      state.sort,
    )}</select></label><span class="results" id="post-count" role="status"></span></div>`;
  }
  function postRows() {
    const q = state.query.trim().toLocaleLowerCase("en-US");
    const selected = state.snapshot.posts.filter(
      (p) =>
        (state.channel === "all" || state.channel === p.platform) &&
        (!q || filmById(p.filmId).title.toLocaleLowerCase("en-US").includes(q)),
    );
    const value = (p) =>
      state.sort === "new" ? epoch(p.publishedAt) : p[state.sort];
    selected.sort((a, b) => {
      if (state.sort !== "title") {
        const l = value(a),
          r = value(b);
        if (l !== r) {
          if (l === null) return 1;
          if (r === null) return -1;
          return r - l;
        }
      }
      return (
        filmById(a.filmId).title.localeCompare(filmById(b.filmId).title) ||
        networks[a.platform].localeCompare(networks[b.platform])
      );
    });
    $("#post-count").textContent =
      selected.length + " " + (selected.length === 1 ? "post" : "posts");
    if (!selected.length)
      return '<p class="empty">No released posts match these filters.</p>';
    return `<div class="post-head" aria-hidden="true"><span>Film</span><span>Channel</span><span>Published (ET)</span><span class="num">Views</span><span class="num">Likes</span></div>${selected
      .map((p) => {
        const f = filmById(p.filmId);
        const metric = (k, label) =>
          `<span class="num post-${k}" title="${p[k + "ObservedAt"] ? "Measured " + esc(date(p[k + "ObservedAt"])) : "Measurement time unavailable"}"><span class="mobile-label">${label}</span>${fmt(p[k], k === "views" && p.viewsApproximate)}</span>`;
        return `<article class="post-row"><a class="post-watch" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer"><span class="thumb">${thumb(f)}</span><span class="post-name"><strong>${esc(f.title)}</strong><small>Watch on ${esc(networks[p.platform])} ↗</small></span></a><span class="post-channel">${network(p.platform)}</span><span class="post-date" title="${esc(date(p.publishedAt))}"><span class="mobile-label">Published</span>${p.publishedAt ? esc(date(p.publishedAt, true)) : "—"}</span>${metric("views", "Views")}${metric("likes", "Likes")}</article>`;
      })
      .join("")}`;
  }
  function posts() {
    return (
      heading(
        "Released posts",
        "Find a film and watch it on your preferred channel.",
      ) +
      filterControls() +
      '<div class="post-list" id="post-list"></div><p class="fine posts-note">A dash marks an unavailable measurement. Approximate view counts carry ≈.</p>'
    );
  }
  function channels() {
    const blocks = Object.keys(networks)
      .filter(
        (key) =>
          state.snapshot.channels[key] ||
          state.snapshot.posts.some((p) => p.platform === key),
      )
      .map((key) => {
        const posts = state.snapshot.posts.filter((p) => p.platform === key),
          views = aggregate(posts),
          likes = aggregate(posts, "likes");
        return `<article class="channel-card"><h2><span class="network channel-name ${key}">${esc(networks[key])}</span></h2><p class="fine">${posts.length} released ${posts.length === 1 ? "post" : "posts"}</p><dl><div><dt>Reported views</dt><dd>${fmt(views.value, views.approx)}</dd></div><div><dt>Reported likes</dt><dd>${count(likes.value)}</dd></div></dl><p class="fine">${views.n} of ${posts.length} posts have view counts.</p>${external(state.snapshot.channels[key], "Visit channel")}</article>`;
      });
    return (
      heading(
        "Our channels",
        "Where the films are published and how each channel is performing.",
      ) +
      `<div class="channel-grid">${blocks.join("") || '<p class="empty">No public channels are available.</p>'}</div><section class="panel channels-bars"><div class="channel-chart-controls"><div class="panel-heading"><h2>Compare channels</h2><p>Reported totals across released posts</p></div><label class="field"><span>Metric</span><select id="chart" aria-label="Comparison metric">${options(
        [
          ["views", "Views"],
          ["likes", "Likes"],
        ],
        state.chart,
      )}</select></label></div><div id="channel-bars">${barChart(state.chart)}</div></section>`
    );
  }
  function dialogContents(id) {
    const f = filmById(id);
    if (!f) return "";
    const posts = state.snapshot.posts.filter((p) => p.filmId === id),
      view = aggregate(posts);
    return `<div class="dialog-top"><div class="modal-img">${thumb(f)}</div><div><h2 id="film-heading">${esc(f.title)}</h2><p>${view.value !== null ? fmt(view.value, view.approx) + " reported views" : "View count unavailable"}</p></div><button type="button" class="close" aria-label="Close film" data-close autofocus>×</button></div><div class="watch-list">${posts.map((p) => `<a class="watch-link" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer" aria-label="Watch ${esc(f.title)} on ${esc(networks[p.platform])}">${network(p.platform)}<small>${p.views == null ? "View count unavailable" : fmt(p.views, p.viewsApproximate) + " views"}</small>${arrows}</a>`).join("")}</div>`;
  }
  function render() {
    const hash = location.hash.slice(1);
    state.page = Object.hasOwn(pages, hash) ? hash : "overview";
    for (const a of document.querySelectorAll("[data-tab]")) {
      if (a.dataset.tab === state.page) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    }
    document.title = pages[state.page] + " · Okay But How?";
    if (!state.snapshot) return;
    $("#main").innerHTML = { overview, posts, channels }[state.page]();
    if (state.page === "posts") $("#post-list").innerHTML = postRows();
    $("#as-of").textContent = state.snapshot.asOf
      ? "Latest reading " + date(state.snapshot.asOf)
      : "";
    $("#foot-links").innerHTML = Object.entries(state.snapshot.channels)
      .map(
        ([p, url]) =>
          `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(networks[p])}</a>`,
      )
      .join("");
    if ($("#film-dialog").open && state.film) {
      if (filmById(state.film))
        $("#dialog-body").innerHTML = dialogContents(state.film);
      else $("#film-dialog").close();
    }
  }
  function feedback(text, error = false) {
    const el = $("#feedback");
    el.textContent = text;
    el.classList.toggle("error", error);
  }
  const publicRepository = "https://raw.githubusercontent.com/kaustin923/okay-but-how-dashboard/";
  const channelId = "UCLbwaCjAvlOVcYvRpicZuLQ";
  document.addEventListener("error", event => {
    const photo = event.target;
    if (!(photo instanceof HTMLImageElement)) return;
    const path = photo.getAttribute("src") || "";
    if (/^assets\/[a-z0-9_-]+\.(?:png|jpg)$/i.test(path) && !photo.dataset.triedBranch) {
      photo.dataset.triedBranch = "true";
      photo.src = publicRepository + "main/" + path;
    } else if (photo.dataset.triedBranch && !photo.dataset.triedAvatar) {
      photo.dataset.triedAvatar = "true";
      photo.src = publicRepository + "main/assets/studio-avatar.png";
    }
  }, true);

  async function readJson(path, accept = "application/json") {
    const url = new URL(path, document.baseURI);
    url.searchParams.set("v", String(Date.now()));
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8500);
    try {
      const response = await fetch(url, { cache: "no-store", credentials: "omit", headers: { Accept: accept }, signal: controller.signal });
      if (!response.ok) throw Error("Public data unavailable");
      return await response.json();
    } finally { clearTimeout(timeout); }
  }
  async function branchFile(ref, file, validate) {
    const api = "https://api.github.com/repos/kaustin923/okay-but-how-dashboard/contents/" + file + "?ref=" + ref;
    try {
      return { data: validate(await readJson(api, "application/vnd.github.raw+json")), mirror: false };
    } catch {
      return { data: validate(await readJson(publicRepository + ref + "/" + file)), mirror: true };
    }
  }
  function cleanFeed(raw) {
    if (raw?.channelId !== channelId || !Array.isArray(raw.videos) || !raw.videos.length ||
        raw.videos.length > 15 || epoch(raw.checkedAt) === null ||
        epoch(raw.observedAt) === null || epoch(raw.observedAt) > epoch(raw.checkedAt)) throw Error("Invalid channel feed");
    const seen = new Set();
    for (const v of raw.videos) {
      if (!v || !/^[A-Za-z0-9_-]{11}$/.test(v.id) || seen.has(v.id) || typeof v.title !== "string" ||
          !v.title.trim() || epoch(v.publishedAt) === null || epoch(v.publishedAt) > epoch(raw.checkedAt) ||
          !(v.views === null || (Number.isSafeInteger(v.views) && v.views >= 0))) throw Error("Invalid public video");
      seen.add(v.id);
    }
    return raw;
  }
  function combined(base, feed) {
    const channels = { youtube: "https://www.youtube.com/@okaybuthowstudio", ...base?.channels };
    const films = (base?.films || []).map(f => ({ ...f }));
    const posts = (base?.posts || []).map(p => ({ ...p }));
    const lookup = new Map(posts.map(p => [p.url, p]));
    if (feed) for (const video of feed.videos) {
      const url = "https://www.youtube.com/shorts/" + video.id;
      let post = lookup.get(url);
      if (!post) {
        const filmId = "yt-" + video.id;
        films.push({ id: filmId, title: video.title, thumbnail: "assets/studio-avatar.png" });
        post = { filmId, platform: "youtube", url, publishedAt: video.publishedAt,
          views: null, viewsApproximate: false, viewsObservedAt: null, likes: null, likesObservedAt: null };
        posts.push(post);
      }
      if (video.views !== null && (post.views === null || epoch(feed.observedAt) > (epoch(post.viewsObservedAt) ?? 0))) {
        post.views = video.views; post.viewsApproximate = false; post.viewsObservedAt = feed.observedAt;
      }
    }
    const latest = [base?.asOf, feed?.observedAt].filter(Boolean).sort((a,b) => epoch(b)-epoch(a))[0];
    return { asOf: latest, films, posts, channels };
  }
  function channelTime(platform) {
    const times = state.snapshot.posts.filter(p => p.platform === platform)
      .flatMap(p => [p.views == null ? null : p.viewsObservedAt, p.likes == null ? null : p.likesObservedAt]).filter(Boolean);
    return times.sort((a,b) => epoch(b)-epoch(a))[0];
  }
  async function refresh(manual = false) {
    if (state.loading) return;
    state.loading = true;
    const button = $("#refresh");
    button.disabled = true;
    button.querySelector("span").textContent = "Checking…";
    $("#main").setAttribute("aria-busy", "true");
    if (manual) feedback("Checking the latest published readings…");
    try {
      const before = state.snapshot && JSON.stringify(state.snapshot.posts);
      const [branch, feed, fallback] = await Promise.allSettled([
        branchFile("main", "data.json", cleanSnapshot),
        branchFile("live-data", "youtube.json", cleanFeed),
        readJson("./data.json").then(cleanSnapshot),
      ]);
      const candidates = [branch.value?.data, fallback.value, state.native].filter(Boolean)
        .sort((a,b) => (epoch(b.asOf) ?? 0) - (epoch(a.asOf) ?? 0));
      state.native = candidates[0] || null;
      if (state.native && candidates.length > 1) {
        const latest = new Map(state.native.posts.map(p => [p.url,p]));
        for (const older of candidates.slice(1)) for (const reading of older.posts) {
          const current = latest.get(reading.url);
          if (!current) continue;
          for (const field of ["views","likes"]) {
            const at = field + "ObservedAt";
            if (reading[field] === null || (current[field] !== null && (epoch(reading[at]) ?? 0) <= (epoch(current[at]) ?? 0))) continue;
            current[field]=reading[field]; current[at]=reading[at];
            if (field === "views") current.viewsApproximate=reading.viewsApproximate;
          }
        }
      }
      const incomingFeed = feed.value?.data;
      if (incomingFeed && (!state.feed || epoch(incomingFeed.checkedAt) >= epoch(state.feed.checkedAt))) state.feed = incomingFeed;
      if (!state.native && !state.feed) throw Error("No public readings");
      state.snapshot = combined(state.native, state.feed);
      render();
      const seen = state.feed ? "YouTube feed checked " + date(state.feed.checkedAt) + "." : "YouTube feed check unavailable.";
      const native = ["instagram","tiktok"].map(p => networks[p] + " " + (channelTime(p) ? date(channelTime(p)) : "unavailable")).join(" · ");
      $("#source-times").textContent = seen + " Native readings: " + native + ".";
      const partial = [];
      if (branch.status === "rejected") partial.push("the latest native export");
      if (feed.status === "rejected") partial.push("the latest YouTube feed check");
      if (partial.length) feedback("Couldn’t retrieve " + partial.join(" or ") + ". Showing the available readings.", true);
      else if (branch.value?.mirror || feed.value?.mirror) feedback("The direct GitHub check is unavailable. Showing public mirror readings, which can lag the source.");
      else if (manual) feedback((before === JSON.stringify(state.snapshot.posts) ? "Counts are unchanged. " : "Updated the dashboard. ") +
        "Loaded the latest public export at " + date(new Date().toISOString()) + ". Instagram and TikTok measurement times are shown above.");
      else feedback("");
    } catch {
      if (!state.snapshot) $("#main").innerHTML = '<p class="empty">The film dashboard couldn’t load. Use Refresh to try again.</p>';
      feedback(state.snapshot ? "Couldn’t refresh. The last loaded readings are still shown." : "Film data is unavailable.", true);
    } finally {
      state.loading = false;
      button.disabled = false;
      button.querySelector("span").textContent = "Refresh";
      $("#main").setAttribute("aria-busy", "false");
    }
  }

  $("#refresh").addEventListener("click", () => refresh(true));
  $(".skip").addEventListener("click", (e) => {
    e.preventDefault();
    $("#main").focus();
    $("#main").scrollIntoView({ block: "start" });
  });
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.hasAttribute("data-close")) $("#film-dialog").close();
    else if (b.dataset.film && state.snapshot) {
      const id = b.dataset.film;
      if (!filmById(id)) return;
      state.film = id;
      $("#dialog-body").innerHTML = dialogContents(id);
      $("#film-dialog").showModal();
    }
  });
  $("#film-dialog").addEventListener("close", () => {
    state.film = null;
  });
  $("#film-dialog").addEventListener("click", (e) => {
    if (e.target !== $("#film-dialog")) return;
    const r = e.target.getBoundingClientRect();
    if (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    )
      e.target.close();
  });
  document.addEventListener("input", (e) => {
    if (e.target.id === "search") {
      state.query = e.target.value;
      $("#post-list").innerHTML = postRows();
    }
  });
  document.addEventListener("change", (e) => {
    if (e.target.id === "chart") {
      state.chart = e.target.value;
      $("#channel-bars").innerHTML = barChart(state.chart);
      return;
    }
    if (e.target.id === "channel") state.channel = e.target.value;
    else if (e.target.id === "sort") state.sort = e.target.value;
    else return;
    $("#post-list").innerHTML = postRows();
  });
  document.addEventListener(
    "error",
    (e) => {
      const img = e.target;
      if (img instanceof HTMLImageElement && img.closest("main,dialog")) {
        if (img.parentElement?.tagName !== "BUTTON")
          img.parentElement?.classList.add("no-pic");
        img.remove();
      }
    },
    true,
  );
  window.addEventListener("hashchange", () => {
    if ($("#film-dialog").open) $("#film-dialog").close();
    render();
    window.scrollTo(0, 0);
  });
  render();
  refresh();
})();
