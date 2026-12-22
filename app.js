(() => {
  const LATINO_ADDONS = ["latinobrid", "addon latam", "latinobox"];
  const LATINO_FLAGS = ["🇲🇽", "🇦🇷", "🇨🇴", "🇨🇱", "🇵🇪", "🇻🇪", "🇺🇾"];

  let sb = null;
  let currentUser = null;
  let appConfig = {
    tmdb_api_key: "",
    addons: []
  };
  let hlsInstance = null;
  let activeDetail = null;
  let activeSeriesCtx = null;
  let isLoadingNextEp = false;
  let currentStreamUrl = "";

  const $ = (id) => document.getElementById(id);

  function setStatus(txt) {
    $("status-pill").textContent = txt;
  }

  async function fetchJsonWithProxy(url) {
    try {
      const direct = await fetch(url);
      if (direct.ok) return await direct.json();
      if (direct.status !== 403 && direct.status !== 429 && direct.status !== 0) {
        const err = new Error("HTTP " + direct.status);
        err.status = direct.status;
        throw err;
      }
    } catch (directErr) {
      const cfg = window.SABRI_CONFIG || {};
      if (!cfg.SUPABASE_URL || !sb) throw directErr;
      let token = cfg.SUPABASE_ANON_KEY || "";
      try {
        const { data } = await sb.auth.getSession();
        if (data && data.session && data.session.access_token) {
          token = data.session.access_token;
        }
      } catch {}
      const base = cfg.SUPABASE_URL.replace(/\/$/, "");
      const proxyUrl = `${base}/functions/v1/cors-proxy?url=${encodeURIComponent(url)}`;
      const res = await fetch(proxyUrl, {
        headers: {
          "apikey": cfg.SUPABASE_ANON_KEY || "",
          "Authorization": token ? `Bearer ${token}` : ""
        }
      });
      if (!res.ok) {
        const err = new Error(res.status === 404 ? "PROXY_NOT_DEPLOYED" : "PROXY_HTTP_" + res.status);
        err.status = res.status;
        throw err;
      }
      return await res.json();
    }
  }

  function hasSupabaseConfig() {
    const c = window.SABRI_CONFIG || {};
    return Boolean(c.SUPABASE_URL && c.SUPABASE_ANON_KEY);
  }

  async function init() {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
    bindUI();

    if (!hasSupabaseConfig()) {
      $("login-view").classList.remove("hidden");
      $("login-hint").textContent = "Falta completar config.js con SUPABASE_URL y SUPABASE_ANON_KEY.";
      $("login-btn").disabled = true;
      return;
    }

    sb = window.supabase.createClient(window.SABRI_CONFIG.SUPABASE_URL, window.SABRI_CONFIG.SUPABASE_ANON_KEY);
    const { data } = await sb.auth.getSession();
    if (data && data.session && data.session.user) {
      currentUser = data.session.user;
      await enterApp();
    } else {
      $("login-view").classList.remove("hidden");
    }
  }

  function bindUI() {
    $("login-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      $("login-error").classList.add("hidden");
      const email = $("login-email").value.trim();
      const password = $("login-pass").value;
      $("login-btn").disabled = true;
      $("login-btn").textContent = "Entrando...";
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      $("login-btn").disabled = false;
      $("login-btn").textContent = "Entrar";
      if (error) {
        $("login-error").textContent = error.message || "Credenciales inválidas";
        $("login-error").classList.remove("hidden");
        return;
      }
      currentUser = data.user;
      await enterApp();
    });

    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    $("search-btn").addEventListener("click", doSearch);
    $("search-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") doSearch();
    });

    $("acc-reload").addEventListener("click", async () => {
      await loadCloudConfig();
      renderAccount();
      loadHome();
    });
    $("acc-logout").addEventListener("click", async () => {
      if (sb) await sb.auth.signOut();
      location.reload();
    });

    $("detail-close").addEventListener("click", () => $("detail-modal").classList.add("hidden"));
    $("player-close").addEventListener("click", closePlayer);
    $("player-next").addEventListener("click", () => playNextEpisode(false));
    $("video-el").addEventListener("ended", () => {
      if (activeSeriesCtx && getNextEpisodeInfo(activeSeriesCtx)) {
        playNextEpisode(true);
      }
    });
    $("player-copy").addEventListener("click", async () => {
      if (!currentStreamUrl) return;
      try {
        await navigator.clipboard.writeText(currentStreamUrl);
        $("player-note").textContent = "Enlace copiado.";
      } catch {
        $("player-note").textContent = currentStreamUrl;
      }
    });
  }

  async function enterApp() {
    $("login-view").classList.add("hidden");
    $("app-view").classList.remove("hidden");
    await loadCloudConfig();
    renderAccount();
    loadHome();
  }

  function mediaAddons() {
    return (appConfig.addons || []).filter(
      (a) => a && a.manifestUrl && !a.manifestUrl.includes("nuvia.jns.lol")
    );
  }

  async function loadCloudConfig() {
    setStatus("Cargando...");
    const { data, error } = await sb
      .from("app_config")
      .select("data")
      .eq("id", "main")
      .maybeSingle();

    if (error || !data || !data.data) {
      setStatus("Sin config");
      $("acc-config-info").textContent = error
        ? "Error leyendo app_config: " + error.message
        : "Todavía no cargaste la fila 'main' en la tabla app_config.";
      return;
    }

    const d = data.data;
    appConfig = {
      tmdb_api_key: d.tmdb_api_key || "",
      addons: Array.isArray(d.addons) ? d.addons : []
    };
    setStatus("Conectado");
    $("acc-config-info").textContent =
      `Addons: ${mediaAddons().length} · TMDB: ${appConfig.tmdb_api_key ? "OK" : "no cargado"}`;
  }

  function switchTab(tab) {
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.add("hidden"));
    $("tab-" + tab).classList.remove("hidden");
    if (tab === "account") renderAccount();
  }

  function renderAccount() {
    $("acc-email").textContent = currentUser ? currentUser.email : "Sin sesión";
    const box = $("acc-addons");
    box.innerHTML = "";
    const list = mediaAddons();
    if (!list.length) {
      const el = document.createElement("div");
      el.className = "list-item";
      el.innerHTML = `<div class="info"><div class="desc">No hay addons de películas/series configurados.</div></div>`;
      box.appendChild(el);
      return;
    }
    list.forEach((a) => {
      let host = "";
      try { host = new URL(a.manifestUrl || "").host; } catch {}
      const el = document.createElement("div");
      el.className = "list-item";
      el.innerHTML = `<div class="info"><div class="title">${esc(a.name || "Addon")}</div><div class="desc truncate">${esc(host || "URL configurada")}</div></div>`;
      box.appendChild(el);
    });
  }

  function tmdbImg(path, size = "w342") {
    return path ? `https://image.tmdb.org/t/p/${size}${path}` : "";
  }

  async function loadHome() {
    if (!appConfig.tmdb_api_key) {
      $("home-empty").classList.remove("hidden");
      $("home-movies").innerHTML = "";
      $("home-series").innerHTML = "";
      $("hero-card").classList.add("hidden");
      return;
    }
    $("home-empty").classList.add("hidden");
    try {
      const k = encodeURIComponent(appConfig.tmdb_api_key);
      const [mRes, sRes] = await Promise.all([
        fetch(`https://api.themoviedb.org/3/trending/movie/week?language=es-AR&api_key=${k}`).then((r) => r.json()),
        fetch(`https://api.themoviedb.org/3/trending/tv/week?language=es-AR&api_key=${k}`).then((r) => r.json())
      ]);
      const movies = mRes.results || [];
      const series = sRes.results || [];
      if (movies[0]) {
        const hero = movies[0];
        $("hero-card").classList.remove("hidden");
        $("hero-img").src = tmdbImg(hero.backdrop_path || hero.poster_path, "w780");
        $("hero-title").textContent = hero.title || hero.name || "";
        $("hero-meta").textContent = `Película · ${(hero.release_date || "").slice(0, 4)} · ★ ${(hero.vote_average || 0).toFixed(1)}`;
        $("hero-open").onclick = () => openDetail({ type: "movie", id: hero.id, title: hero.title, overview: hero.overview, year: (hero.release_date || "").slice(0, 4) });
      }
      renderPosterList($("home-movies"), movies.slice(0, 14), "movie");
      renderPosterList($("home-series"), series.slice(0, 14), "tv");
    } catch {
      setStatus("Error TMDB");
    }
  }

  function renderPosterList(container, items, forcedType) {
    container.innerHTML = "";
    items.forEach((it) => {
      const type = forcedType || (it.media_type === "tv" ? "tv" : "movie");
      const title = it.title || it.name || "";
      const year = (it.release_date || it.first_air_date || "").slice(0, 4);
      const card = document.createElement("div");
      card.className = "poster-card";
      card.innerHTML = `<img src="${tmdbImg(it.poster_path)}" alt="" loading="lazy" /><div class="p-title">${esc(title)}</div>`;
      card.onclick = () => openDetail({ type, id: it.id, title, overview: it.overview || "", year });
      container.appendChild(card);
    });
  }

  async function doSearch() {
    const q = $("search-input").value.trim();
    if (!q) return;
    if (!appConfig.tmdb_api_key) {
      $("search-status").textContent = "Falta la API key de TMDB en Supabase (app_config).";
      return;
    }
    $("search-status").textContent = "Buscando...";
    $("search-results").innerHTML = "";
    try {
      const url = `https://api.themoviedb.org/3/search/multi?language=es-AR&include_adult=false&api_key=${encodeURIComponent(appConfig.tmdb_api_key)}&query=${encodeURIComponent(q)}`;
      const json = await fetch(url).then((r) => r.json());
      const items = (json.results || []).filter((x) => x.media_type === "movie" || x.media_type === "tv");
      $("search-status").textContent = items.length ? "" : "Sin resultados.";
      renderPosterList($("search-results"), items.slice(0, 24), null);
    } catch {
      $("search-status").textContent = "Error al buscar.";
    }
  }

  function scoreStream(st) {
    const blob = `${st.addonName} ${st.title} ${st.info}`;
    const low = blob.toLowerCase();
    const addonLow = (st.addonName || "").toLowerCase();
    let score = 0;
    const isLatAddon = LATINO_ADDONS.some((k) => addonLow.includes(k));
    const hasLat = /\b(latino|latinoamericano|lat|es-419|mx|ar|arg)\b/i.test(low) || LATINO_FLAGS.some((f) => blob.includes(f)) || low.includes("latin") || isLatAddon;
    const hasEs = /\b(castellano|español|espanol|spanish|es-es|spa|esp)\b/i.test(low) || blob.includes("🇪🇸");
    if (hasLat) score += 600;
    else if (hasEs) score += 380;
    if (low.includes("⚡") || low.includes("instant") || low.includes("cached") || isLatAddon) score += 300;
    if (low.includes("1080p")) score += 150;
    else if (low.includes("720p")) score += 100;
    if (/\b(cam|camrip|hdts|ts|telesync)\b/i.test(low)) score -= 400;
    return score;
  }

  let lastAddonDiag = "";
  async function fetchAddonStreams(type, stremioId) {
    const addons = mediaAddons();
    const diag = [];
    const results = await Promise.all(
      addons.map(async (a) => {
        const label = a.name || "Addon";
        try {
          const raw = a.manifestUrl.trim();
          const base = raw.split("?")[0].replace(/\/manifest\.json$/i, "").replace(/\/$/, "");
          const json = await fetchJsonWithProxy(`${base}/stream/${type}/${encodeURIComponent(stremioId)}.json`);
          const list = (json.streams || [])
            .filter((s) => s.url && /^https?:\/\//i.test(s.url))
            .map((s) => ({
              addonName: label,
              title: (s.title || s.name || "").replace(/\n/g, " · ").slice(0, 80),
              info: (s.name || "").replace(/\n/g, " "),
              url: s.url
            }));
          diag.push(`${label}: ${list.length}`);
          return list;
        } catch (err) {
          const reason = err && err.message === "PROXY_NOT_DEPLOYED" ? "falta cors-proxy" : (err && err.status ? "HTTP " + err.status : "bloqueado/CORS");
          diag.push(`${label}: ${reason}`);
          return [];
        }
      })
    );
    lastAddonDiag = diag.join(" · ");
    return results.flat().sort((a, b) => scoreStream(b) - scoreStream(a));
  }

  async function openDetail(item) {
    activeDetail = item;
    $("detail-modal").classList.remove("hidden");
    $("detail-title").textContent = item.title;
    $("detail-meta").textContent = `${item.type === "tv" ? "Serie" : "Película"}${item.year ? " · " + item.year : ""}`;
    $("detail-overview").textContent = item.overview || "";
    $("detail-sources").innerHTML = "";
    $("detail-series-controls").classList.add("hidden");
    $("detail-status").textContent = "Buscando ID exacto en TMDB...";

    const k = encodeURIComponent(appConfig.tmdb_api_key);
    try {
      const extUrl = `https://api.themoviedb.org/3/${item.type}/${item.id}/external_ids?api_key=${k}`;
      const ext = await fetch(extUrl).then((r) => r.json());
      const imdb = ext.imdb_id;
      if (!imdb) {
        $("detail-status").textContent = "No encontramos IMDb ID para este título.";
        return;
      }
      activeDetail.imdb = imdb;

      if (item.type === "movie") {
        $("detail-status").textContent = "Consultando addons...";
        const streams = await fetchAddonStreams("movie", imdb);
        renderSources(streams, item.title);
      } else {
        const info = await fetch(`https://api.themoviedb.org/3/tv/${item.id}?language=es-AR&api_key=${k}`).then((r) => r.json());
        const seasons = (info.seasons || [])
          .filter((s) => s.season_number >= 1)
          .sort((a, b) => a.season_number - b.season_number)
          .map((s) => ({
            season_number: Number(s.season_number),
            episode_count: Math.max(1, Number(s.episode_count) || 1)
          }));
        const sSel = $("season-select");
        const eSel = $("episode-select");
        sSel.innerHTML = seasons.map((s) => `<option value="${s.season_number}">Temp. ${s.season_number}</option>`).join("");
        const fillEps = (sNum) => {
          const found = seasons.find((s) => s.season_number === Number(sNum));
          const count = (found && found.episode_count) || 1;
          eSel.innerHTML = Array.from({ length: count }, (_, i) => `<option value="${i + 1}">Ep. ${i + 1}</option>`).join("");
        };
        fillEps(seasons[0] ? seasons[0].season_number : 1);
        sSel.onchange = () => fillEps(sSel.value);
        $("detail-series-controls").classList.remove("hidden");
        $("detail-status").textContent = "Elegí temporada y episodio.";
        $("episode-load-btn").onclick = async () => {
          const sn = Number(sSel.value);
          const en = Number(eSel.value);
          $("detail-status").textContent = `Buscando T${sn}E${en}...`;
          const streams = await fetchAddonStreams("series", `${imdb}:${sn}:${en}`);
          const seriesCtx = {
            imdb,
            title: item.title,
            seasons,
            seasonNumber: sn,
            episodeNumber: en
          };
          renderSources(streams, `${item.title} - T${sn}E${en}`, seriesCtx);
        };
      }
    } catch {
      $("detail-status").textContent = "Error al cargar detalles.";
    }
  }

  function renderSources(streams, title, seriesCtx = null) {
    const box = $("detail-sources");
    box.innerHTML = "";
    if (!streams.length) {
      $("detail-status").textContent = "No encontramos streams HTTPS en tus addons." + (lastAddonDiag ? ` — ${lastAddonDiag}` : "");
      return;
    }
    $("detail-status").textContent = `${streams.length} fuentes (latino primero)` + (lastAddonDiag ? ` — ${lastAddonDiag}` : "");
    streams.slice(0, 25).forEach((s) => {
      const isMkv = s.url.toLowerCase().includes(".mkv");
      const row = document.createElement("div");
      row.className = "list-item";
      row.innerHTML = `<div class="info"><div class="sub">${esc(s.addonName)}${isMkv ? " · MKV (recomendado VLC)" : ""}</div><div class="title">${esc(s.title || "Stream")}</div></div><button class="btn primary small">Play</button>`;
      row.onclick = () => openPlayer(title, s.url, isMkv, seriesCtx);
      box.appendChild(row);
    });
  }

  function getNextEpisodeInfo(ctx) {
    if (!ctx || !Array.isArray(ctx.seasons) || !ctx.seasons.length) return null;
    const cur = ctx.seasons.find((s) => s.season_number === ctx.seasonNumber);
    if (cur && ctx.episodeNumber < cur.episode_count) {
      return { seasonNumber: ctx.seasonNumber, episodeNumber: ctx.episodeNumber + 1 };
    }
    const nextSeason = ctx.seasons.find((s) => s.season_number > ctx.seasonNumber);
    if (nextSeason) {
      return { seasonNumber: nextSeason.season_number, episodeNumber: 1 };
    }
    return null;
  }

  async function playNextEpisode(autoTriggered) {
    if (isLoadingNextEp || !activeSeriesCtx) return;
    const next = getNextEpisodeInfo(activeSeriesCtx);
    if (!next) {
      $("player-note").textContent = "Llegaste al último episodio disponible.";
      $("player-next").classList.add("hidden");
      return;
    }
    isLoadingNextEp = true;
    const nextBtn = $("player-next");
    nextBtn.disabled = true;
    const tag = `T${next.seasonNumber}E${next.episodeNumber}`;
    $("player-note").textContent = autoTriggered
      ? `Episodio terminado. Cargando ${tag}...`
      : `Buscando fuentes para ${tag}...`;

    try {
      const stremioId = `${activeSeriesCtx.imdb}:${next.seasonNumber}:${next.episodeNumber}`;
      const streams = await fetchAddonStreams("series", stremioId);
      if (!streams.length) {
        $("player-note").textContent = `No se encontraron fuentes para ${tag}.`;
        return;
      }
      const nextCtx = {
        ...activeSeriesCtx,
        seasonNumber: next.seasonNumber,
        episodeNumber: next.episodeNumber
      };
      const best = streams[0];
      const isMkv = best.url.toLowerCase().includes(".mkv");
      // Sincroniza selectores en el modal de detalle
      const sSel = $("season-select");
      const eSel = $("episode-select");
      if (sSel && eSel) {
        sSel.value = String(next.seasonNumber);
        const found = nextCtx.seasons.find((s) => s.season_number === next.seasonNumber);
        const count = (found && found.episode_count) || 1;
        eSel.innerHTML = Array.from({ length: count }, (_, i) => `<option value="${i + 1}">Ep. ${i + 1}</option>`).join("");
        eSel.value = String(next.episodeNumber);
      }
      renderSources(streams, `${nextCtx.title} - ${tag}`, nextCtx);
      openPlayer(`${nextCtx.title} - ${tag}`, best.url, isMkv, nextCtx);
    } catch {
      $("player-note").textContent = `Error al buscar ${tag}.`;
    } finally {
      isLoadingNextEp = false;
      nextBtn.disabled = false;
    }
  }

  function buildVlcHref(url) {
    const clean = String(url || "").trim().replace(/^vlc:\/\//i, "");
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
    const isAndroid = /Android/i.test(navigator.userAgent);
    const schemeMatch = clean.match(/^(https?):\/\//i);
    const scheme = schemeMatch ? schemeMatch[1].toLowerCase() : "https";
    const bareUrl = clean.replace(/^(https?:\/\/)+/i, "");
    const normalized = `${scheme}://${bareUrl}`;
    if (isIOS) {
      return `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(normalized)}`;
    }
    if (isAndroid) {
      return `intent://${bareUrl}#Intent;scheme=${scheme};type=video/*;package=org.videolan.vlc;end`;
    }
    return `vlc://${normalized}`;
  }

  function openPlayer(title, url, isMkv, seriesCtx = null) {
    activeSeriesCtx = seriesCtx;
    currentStreamUrl = url;
    $("player-modal").classList.remove("hidden");
    $("player-title").textContent = title;
    $("player-vlc").href = buildVlcHref(url);
    const nextBtn = $("player-next");
    const nextEp = seriesCtx ? getNextEpisodeInfo(seriesCtx) : null;
    if (nextEp) {
      nextBtn.textContent = `Siguiente (T${nextEp.seasonNumber}E${nextEp.episodeNumber})`;
      nextBtn.classList.remove("hidden");
    } else {
      nextBtn.classList.add("hidden");
    }
    $("player-note").textContent = isMkv
      ? "Archivo MKV: si Safari no da audio/imagen, tocá Abrir en VLC."
      : nextEp
        ? `Auto-avance activo a T${nextEp.seasonNumber}E${nextEp.episodeNumber} si mirás acá.`
        : "Si no carga en Safari, tocá Abrir en VLC.";
    const video = $("video-el");
    if (hlsInstance) {
      hlsInstance.destroy();
      hlsInstance = null;
    }
    const isHls = url.toLowerCase().includes(".m3u8");
    if (isHls && window.Hls && window.Hls.isSupported() && !video.canPlayType("application/vnd.apple.mpegurl")) {
      hlsInstance = new window.Hls();
      hlsInstance.loadSource(url);
      hlsInstance.attachMedia(video);
      hlsInstance.on(window.Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => {}));
    } else {
      video.src = url;
      video.play().catch(() => {});
    }
  }

  function closePlayer() {
    const video = $("video-el");
    video.pause();
    video.removeAttribute("src");
    video.load();
    if (hlsInstance) {
      hlsInstance.destroy();
      hlsInstance = null;
    }
    $("player-modal").classList.add("hidden");
  }

  function esc(str) {
    return String(str || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  window.addEventListener("DOMContentLoaded", init);
})();
