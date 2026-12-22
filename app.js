(() => {
  const NUVIA_BASE = "https://nuvia.jns.lol/stremio";
  const NUVIA_GENRES = [
    "Todos", "Destacados", "Nacionales", "Deportes", "Noticias", "Cine 24/7",
    "24/7", "Películas", "Series", "Infantil", "Animación", "Anime & Gaming",
    "Documentales", "Entretenimiento", "Novelas", "Música", "Retro", "España", "Zona Paranormal"
  ];
  const LATINO_ADDONS = ["latinobrid", "addon latam", "latinobox"];
  const LATINO_FLAGS = ["🇲🇽", "🇦🇷", "🇨🇴", "🇨🇱", "🇵🇪", "🇻🇪", "🇺🇾"];

  let sb = null;
  let currentUser = null;
  let appConfig = {
    tmdb_api_key: "",
    addons: [{ name: "Nuvia", manifestUrl: NUVIA_BASE + "/manifest.json" }],
    xtream_servers: []
  };
  let hlsInstance = null;
  let liveSource = "nuvia";
  let nuviaGenre = "Todos";
  let activeDetail = null;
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
      $("login-hint").textContent = "Falta completar config.js con SUPABASE_URL y SUPABASE_ANON_KEY. Igual podés ver el código listo.";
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

    $("hero-live").addEventListener("click", () => switchTab("live"));
    $("search-btn").addEventListener("click", doSearch);
    $("search-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") doSearch();
    });

    document.querySelectorAll("[data-live-src]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-live-src]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        liveSource = btn.dataset.liveSrc;
        renderLiveTab();
      });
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
    renderNuviaGenres();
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
      addons: Array.isArray(d.addons) ? d.addons : [],
      xtream_servers: Array.isArray(d.xtream_servers) ? d.xtream_servers : []
    };
    setStatus("Conectado");
    $("acc-config-info").textContent =
      `Addons: ${appConfig.addons.length} · Xtream: ${appConfig.xtream_servers.length} · TMDB: ${appConfig.tmdb_api_key ? "OK" : "no cargado"}`;
  }

  function switchTab(tab) {
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.add("hidden"));
    $("tab-" + tab).classList.remove("hidden");
    if (tab === "live") renderLiveTab();
    if (tab === "account") renderAccount();
  }

  function renderAccount() {
    $("acc-email").textContent = currentUser ? currentUser.email : "Sin sesión";
    const box = $("acc-addons");
    box.innerHTML = "";
    const list = appConfig.addons.length
      ? appConfig.addons
      : [{ name: "Nuvia (integrado)", manifestUrl: NUVIA_BASE + "/manifest.json" }];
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
    } catch (err) {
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
    const addons = appConfig.addons.filter((a) => a.manifestUrl && !a.manifestUrl.includes("nuvia.jns.lol"));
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
        const seasons = (info.seasons || []).filter((s) => s.season_number >= 1);
        const sSel = $("season-select");
        const eSel = $("episode-select");
        sSel.innerHTML = seasons.map((s) => `<option value="${s.season_number}">Temp. ${s.season_number}</option>`).join("");
        const fillEps = (sNum) => {
          const found = seasons.find((s) => s.season_number === Number(sNum));
          const count = Math.max(1, (found && found.episode_count) || 1);
          eSel.innerHTML = Array.from({ length: count }, (_, i) => `<option value="${i + 1}">Ep. ${i + 1}</option>`).join("");
        };
        fillEps(seasons[0] ? seasons[0].season_number : 1);
        sSel.onchange = () => fillEps(sSel.value);
        $("detail-series-controls").classList.remove("hidden");
        $("detail-status").textContent = "Elegí temporada y episodio.";
        $("episode-load-btn").onclick = async () => {
          const sn = sSel.value;
          const en = eSel.value;
          $("detail-status").textContent = `Buscando T${sn}E${en}...`;
          const streams = await fetchAddonStreams("series", `${imdb}:${sn}:${en}`);
          renderSources(streams, `${item.title} - T${sn}E${en}`);
        };
      }
    } catch {
      $("detail-status").textContent = "Error al cargar detalles.";
    }
  }

  function renderSources(streams, title) {
    const box = $("detail-sources");
    box.innerHTML = "";
    if (!streams.length) {
      $("detail-status").textContent = "No encontramos streams HTTPS en tus addons.";
      return;
    }
    $("detail-status").textContent = `${streams.length} fuentes (latino primero)` + (lastAddonDiag ? ` — ${lastAddonDiag}` : "");
    streams.slice(0, 25).forEach((s) => {
      const isMkv = s.url.toLowerCase().includes(".mkv");
      const row = document.createElement("div");
      row.className = "list-item";
      row.innerHTML = `<div class="info"><div class="sub">${esc(s.addonName)}${isMkv ? " · MKV (recomendado VLC)" : ""}</div><div class="title">${esc(s.title || "Stream")}</div></div><button class="btn primary small">Play</button>`;
      row.onclick = () => openPlayer(title, s.url, isMkv);
      box.appendChild(row);
    });
  }

  function renderNuviaGenres() {
    const row = $("nuvia-genres");
    row.innerHTML = "";
    NUVIA_GENRES.forEach((g) => {
      const b = document.createElement("button");
      b.className = "chip" + (g === nuviaGenre ? " active" : "");
      b.textContent = g;
      b.onclick = () => {
        nuviaGenre = g;
        renderNuviaGenres();
        loadNuviaChannels();
      };
      row.appendChild(b);
    });
  }

  async function renderLiveTab() {
    $("nuvia-genres").classList.toggle("hidden", liveSource !== "nuvia");
    if (liveSource === "nuvia") await loadNuviaChannels();
    else if (liveSource === "guia") await loadNuviaGuide();
    else renderXtreamInfo();
  }

  async function loadNuviaChannels() {
    $("live-status").textContent = "Cargando canales de Nuvia...";
    $("live-list").innerHTML = "";
    const url = nuviaGenre === "Destacados"
      ? `${NUVIA_BASE}/catalog/tv/destacados.json`
      : nuviaGenre === "Todos"
        ? `${NUVIA_BASE}/catalog/tv/canales.json`
        : `${NUVIA_BASE}/catalog/tv/canales/genre=${encodeURIComponent(nuviaGenre)}.json`;
    try {
      const json = await fetchJsonWithProxy(url);
      const metas = json.metas || [];
      $("live-status").textContent = `${metas.length} canales (${nuviaGenre})`;
      metas.forEach((m) => {
        const logo = m.logo || m.poster || m.background || "";
        const sub = (m.genres || m.genre || []).join(" · ") || "Nuvia TV en vivo";
        const row = document.createElement("div");
        row.className = "list-item";
        row.innerHTML = `${logo ? `<img src="${esc(logo)}" alt="" loading="lazy" />` : ""}<div class="info"><div class="title">${esc(m.name)}</div><div class="sub">${esc(sub)}</div></div>`;
        row.onclick = () => playNuviaChannel(m.id, m.name);
        $("live-list").appendChild(row);
      });
    } catch (e) {
      $("live-status").textContent = (e && e.message === "PROXY_NOT_DEPLOYED")
        ? "Para cargar Nuvia en el navegador falta activar la función cors-proxy en Supabase (son 2 minutos)."
        : "No se pudo cargar Nuvia desde el navegador (" + (e && e.message ? e.message : "CORS/red") + ").";
    }
  }

  async function loadNuviaGuide() {
    $("live-status").textContent = "Cargando guía de Nuvia...";
    $("live-list").innerHTML = "";
    try {
      const json = await fetchJsonWithProxy(`${NUVIA_BASE}/catalog/tv/guia.json`);
      const arr = json.metas || json.programs || json.items || json.channels || json.data || [];
      if (!arr.length) {
        $("live-status").textContent = "Guía sin items hoy (keys: " + Object.keys(json).join(", ") + ")";
        return;
      }
      $("live-status").textContent = `${arr.length} entradas en la guía`;
      arr.forEach((obj) => {
        const id = obj.id || obj.channelId || "";
        const name = obj.name || obj.channelName || "Canal";
        const title = (obj.description || obj.title || "En vivo").split("\n")[0].slice(0, 90);
        const row = document.createElement("div");
        row.className = "list-item";
        row.innerHTML = `<div class="info"><div class="sub">${esc(name)}</div><div class="title">${esc(title)}</div></div>`;
        row.onclick = () => { if (id.startsWith("nuvia:tv:")) playNuviaChannel(id, name); };
        $("live-list").appendChild(row);
      });
    } catch {
      $("live-status").textContent = "No se pudo cargar la guía.";
    }
  }

  async function playNuviaChannel(id, name) {
    $("live-status").textContent = `Abriendo ${name}...`;
    try {
      const json = await fetchJsonWithProxy(`${NUVIA_BASE}/stream/tv/${encodeURIComponent(id)}.json`);
      const st = (json.streams || []).find((s) => s.url && /^https?:\/\//i.test(s.url));
      if (!st) {
        $("live-status").textContent = "Este canal no devolvió stream activo.";
        return;
      }
      $("live-status").textContent = "";
      openPlayer(name, st.url, false);
    } catch {
      $("live-status").textContent = "Error al abrir canal.";
    }
  }

  function buildVlcHref(url, isPlaylist = false) {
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
      const mime = isPlaylist ? "audio/x-mpegurl" : "video/*";
      return `intent://${bareUrl}#Intent;scheme=${scheme};type=${mime};package=org.videolan.vlc;end`;
    }
    return `vlc://${normalized}`;
  }

  function renderXtreamInfo() {
    $("live-list").innerHTML = "";
    const servers = appConfig.xtream_servers || [];
    if (!servers.length) {
      $("live-status").textContent = "No cargaste servidores Xtream en Supabase todavía.";
      return;
    }
    $("live-status").textContent = "Por seguridad no se muestran contraseñas. Tocá Abrir M3U para cargar la lista en VLC.";
    servers.forEach((srv) => {
      const rawUrl = (srv.server || "").trim();
      let host = rawUrl;
      let user = (srv.user || "").trim();
      try {
        const u = new URL(rawUrl);
        host = u.host;
        if (!user) user = u.searchParams.get("username") || "";
      } catch {}
      const isM3u = rawUrl.includes("get.php") || rawUrl.toLowerCase().includes(".m3u");
      const row = document.createElement("div");
      row.className = "list-item";
      row.innerHTML = `<div class="info"><div class="title">${esc(srv.label || host)}</div><div class="desc truncate">${esc(host)}${user ? " · " + esc(user) : ""}</div></div>` +
        (isM3u ? `<div style="display:flex;gap:6px;flex-shrink:0"><a class="btn primary small" href="${esc(buildVlcHref(rawUrl, true))}">Abrir M3U</a><button class="btn secondary small" data-copy-m3u="1">Copiar</button></div>` : "");
      if (isM3u) {
        const copyBtn = row.querySelector("[data-copy-m3u]");
        if (copyBtn) {
          copyBtn.addEventListener("click", async () => {
            try {
              await navigator.clipboard.writeText(rawUrl);
              $("live-status").textContent = "Link M3U copiado. En VLC: Más → Nuevo flujo → Pegar.";
            } catch {
              $("live-status").textContent = "No se pudo copiar automáticamente desde este navegador.";
            }
          });
        }
      }
      $("live-list").appendChild(row);
    });
  }

  function openPlayer(title, url, isMkv) {
    currentStreamUrl = url;
    $("player-modal").classList.remove("hidden");
    $("player-title").textContent = title;
    const isM3uLink = url.toLowerCase().includes(".m3u8") || url.toLowerCase().includes("get.php");
    $("player-vlc").href = buildVlcHref(url, isM3uLink);
    $("player-note").textContent = isMkv
      ? "Archivo MKV: si Safari no da audio/imagen, tocá Abrir en VLC."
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
