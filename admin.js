(() => {
  const CFG = window.NP_CONFIG || {};
  const ENDPOINT = `${CFG.SUPABASE_URL}/functions/v1/admin`;
  const FREE_BYTES = 1024 * 1024 * 1024;
  const K_TOKEN = "np_admin_k";
  const K_NAME = "np_admin_n";
  const KINDS = [
    { key: "memory", label: "Fotos de recuerdos", short: "Recuerdo", color: "var(--s-memory)" },
    { key: "snap", label: "Instantáneas y chat", short: "Instantánea", color: "var(--s-snap)" },
    { key: "video", label: "Videos", short: "Video", color: "var(--s-video)" },
    { key: "voice", label: "Notas de voz", short: "Voz", color: "var(--s-voice)" },
    { key: "unused", label: "Sin usar", short: "Sin usar", color: "var(--s-unused)" }
  ];
  const KIND = Object.fromEntries(KINDS.map((k) => [k.key, k]));
  const STICKERS = [
    ["random", "Aleatorio"], ["corazon", "Corazón con listón"], ["rosa", "Rosa"], ["carta", "Carta de amor"], ["regalo", "Caja de regalo"],
    ["pastel", "Pastel"], ["ramo", "Ramo de flores"], ["champana", "Champaña"], ["anillo", "Anillo"], ["diamante", "Diamante"],
    ["helado", "Helado"], ["palomitas", "Palomitas"], ["taza", "Café"], ["tacos", "Tacos"], ["sushi", "Sushi"],
    ["globos", "Globos"], ["boleto", "Boleto de cine"], ["lunita", "Luna"], ["fuegos", "Fuegos artificiales"], ["avion", "Avión"], ["estrella", "Estrella fugaz"],
    ["osito", "Osito de peluche"], ["pato", "Patito de peluche"], ["conejo", "Conejita de peluche"], ["gatito", "Gatito de peluche"],
    ["perrito", "Perrito de peluche"], ["panda", "Osito panda de peluche"], ["zorrito", "Zorrito de peluche"]
  ];
  const STICKER_NAME = Object.fromEntries(STICKERS);
  const STICKER_GROUPS = [
    ["Clásicos", ["corazon", "rosa", "carta", "regalo", "pastel", "ramo", "champana", "anillo", "diamante"]],
    ["Comida", ["helado", "palomitas", "taza", "tacos", "sushi"]],
    ["Ocasiones", ["globos", "boleto", "lunita", "fuegos", "avion", "estrella"]],
    ["Peluches", ["osito", "pato", "conejo", "gatito", "perrito", "panda", "zorrito"]]
  ];
  const stickerOptions = (sel) => `<option value="random"${sel === "random" ? " selected" : ""}>${esc(STICKER_NAME.random)}</option>` +
    STICKER_GROUPS.map(([g, keys]) => `<optgroup label="${esc(g)}">${keys.map((k) => `<option value="${k}"${k === sel ? " selected" : ""}>${esc(STICKER_NAME[k])}</option>`).join("")}</optgroup>`).join("");

  const ICONS = {
    heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M8 16H3v5"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>',
    disk: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/>',
    pulse: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    back: '<path d="m15 18-6-6 6-6"/>',
    chev: '<path d="m9 18 6-6-6-6"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    play: '<path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5Z"/>',
    mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
    alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/>',
    check: '<path d="M21.8 10A10 10 0 1 1 17 3.34"/><path d="m9 11 3 3L22 4"/>',
    gauge: '<path d="M12 14 15.5 9.5"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
    gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    copy: '<rect x="8" y="8" width="14" height="14" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>'
  };
  const icon = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ""}</svg>`;

  const S = { codes: null, codesErr: "", token: null, name: null, data: null, detail: null, q: "", sort: "size", filter: "all", fsort: "size", view: "list", loading: false };
  const $ = (id) => document.getElementById(id);
  const app = $("app");

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function pl(n, one, many) {
    return `${n} ${n === 1 ? one : many}`;
  }

  function bytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return `${n} B`;
    const u = ["KB", "MB", "GB"];
    let v = n / 1024;
    let i = 0;
    while (v >= 1000 && i < u.length - 1) { v /= 1024; i++; }
    return `${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)} ${u[i]}`;
  }

  function fmtDate(ts, withTime = false) {
    if (!ts) return "—";
    const d = new Date(ts);
    const opts = { day: "numeric", month: "short", year: "numeric" };
    if (withTime) Object.assign(opts, { hour: "numeric", minute: "2-digit" });
    return d.toLocaleString("es-MX", opts);
  }

  function ago(ts) {
    if (!ts) return "sin actividad";
    const s = Math.max(0, (Date.now() - new Date(ts).getTime()) / 1000);
    if (s < 60) return "ahora";
    if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
    if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
    const d = Math.floor(s / 86400);
    if (d < 30) return `hace ${d} ${d === 1 ? "día" : "días"}`;
    const m = Math.floor(d / 30);
    return `hace ${m} ${m === 1 ? "mes" : "meses"}`;
  }

  function initial(name) {
    const n = String(name || "").trim();
    return n ? esc(n[0].toUpperCase()) : "?";
  }

  function coupleName(c) {
    const names = c.devices.map((d) => d.name).filter(Boolean);
    if (names.length) return names.join(" & ");
    return c.devices.length ? "Sin nombre" : "Pareja sin dispositivos";
  }

  function avatars(c) {
    const a = c.devices[0];
    const b = c.devices[1];
    return `<div class="avs"><span class="av${a ? "" : " none"}">${a ? initial(a.name) : "?"}</span><span class="av b${b ? "" : " none"}">${b ? initial(b.name) : "+"}</span></div>`;
  }

  function show(screen) {
    ["gate", "login", "app"].forEach((s) => $("screen-" + s).classList.toggle("hidden", s !== screen));
  }

  async function call(action, extra = {}) {
    let res;
    try {
      res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: CFG.SUPABASE_ANON_KEY || "" },
        body: JSON.stringify({ action, token: S.token, name: S.name, ...extra })
      });
    } catch (err) {
      const e = new Error("network");
      e.code = 0;
      throw e;
    }
    if (res.status === 401) {
      const e = new Error("unauthorized");
      e.code = 401;
      throw e;
    }
    if (!res.ok) {
      let detail = "";
      try { detail = (await res.json()).error || ""; } catch (_) {}
      const e = new Error("http " + res.status);
      e.code = res.status;
      e.detail = detail;
      throw e;
    }
    return res.json();
  }

  function stackHtml(st, mini = false) {
    const total = KINDS.reduce((a, k) => a + (st[k.key] || 0), 0);
    if (!total) return `<div class="stack empty${mini ? " mini" : ""}"></div>`;
    const segs = KINDS.filter((k) => st[k.key] > 0).map((k) => {
      const pct = (st[k.key] / total) * 100;
      const files = st[k.key + "Files"];
      const tip = `<b>${esc(k.label)}</b>${bytes(st[k.key])} · ${pct.toFixed(1)}%${files != null ? ` · ${files} ${files === 1 ? "archivo" : "archivos"}` : ""}`;
      return `<span class="seg" style="flex:${st[k.key]} 1 0; background:${k.color}" data-tip="${esc(tip)}"></span>`;
    }).join("");
    return `<div class="stack${mini ? " mini" : ""}" role="img" aria-label="${esc(KINDS.map((k) => `${k.label} ${bytes(st[k.key] || 0)}`).join(", "))}">${segs}</div>`;
  }

  function legendHtml(st) {
    const total = KINDS.reduce((a, k) => a + (st[k.key] || 0), 0) || 1;
    return `<div class="legend">${KINDS.map((k) => `
      <div class="it"><span class="sw" style="background:${k.color}"></span><div><div class="nm">${esc(k.label)}</div><span class="v">${bytes(st[k.key] || 0)}</span> <span class="p">${(((st[k.key] || 0) / total) * 100).toFixed(1)}%</span></div></div>`).join("")}</div>`;
  }

  function totals() {
    const d = S.data;
    const t = { memory: 0, snap: 0, voice: 0, video: 0, unused: 0, memoryFiles: 0, snapFiles: 0, voiceFiles: 0, videoFiles: 0, unusedFiles: 0, bytes: 0, files: 0 };
    d.couples.forEach((c) => {
      Object.keys(t).forEach((k) => { t[k] += c.storage[k] || 0; });
    });
    t.unused += d.orphans.bytes;
    t.unusedFiles += d.orphans.files;
    t.bytes += d.orphans.bytes;
    t.files += d.orphans.files;
    return t;
  }

  function topbar(extra = "") {
    return `
      <div class="top">
        <div class="mark">${icon("heart")}</div>
        <div style="min-width:0"><h1>Panel admin</h1><div class="meta">Nuestro Mapa${S.data ? ` · ${esc(fmtDate(S.data.generated_at, true))}` : ""}${extra}</div></div>
        <div class="acts">
          <button class="btn btn-ghost btn-icon" id="btn-refresh" aria-label="Actualizar" title="Actualizar">${icon("refresh")}</button>
          <button class="btn btn-ghost btn-icon" id="btn-logout" aria-label="Salir" title="Salir">${icon("logout")}</button>
        </div>
      </div>`;
  }

  function bindTop() {
    $("btn-refresh").addEventListener("click", () => refresh());
    $("btn-logout").addEventListener("click", logout);
  }

  function sortedCouples() {
    const q = S.q.trim().toLowerCase();
    let list = S.data.couples.filter((c) => !q || c.code.toLowerCase().includes(q) || c.devices.some((d) => (d.name || "").toLowerCase().includes(q)));
    const by = {
      size: (a, b) => b.storage.bytes - a.storage.bytes,
      recent: (a, b) => String(b.created_at).localeCompare(String(a.created_at)),
      active: (a, b) => String(b.last_activity || "").localeCompare(String(a.last_activity || ""))
    }[S.sort];
    return list.sort(by);
  }

  function mbText(mb) {
    return mb >= 1024 ? `${+(mb / 1024).toFixed(mb % 1024 ? 1 : 0)} GB` : `${mb} MB`;
  }

  function limitState(c) {
    const lim = c.limit && c.limit.bytes;
    if (!lim) return "";
    const pct = c.storage.bytes / lim;
    return pct >= 1 ? "full" : pct >= 0.9 ? "warn" : "";
  }

  function limitModal(title, desc, current, onSave, extraBtn = null) {
    const w = openModal(`
      <div class="mi lim">${icon("gauge")}</div>
      <h3>${esc(title)}</h3>
      <p>${desc}</p>
      <div class="field">
        <label for="lim-mb">Megas por pareja (0 = sin límite)</label>
        <input id="lim-mb" class="num" type="number" min="0" max="102400" step="1" inputmode="numeric" value="${esc(current)}">
      </div>
      <div class="lim-quick">${[100, 250, 500, 1024].map((n) => `<button class="chip" data-mb="${n}">${mbText(n)}</button>`).join("")}<button class="chip" data-mb="0">Sin límite</button></div>
      <div class="err"></div>
      <div class="acts">
        ${extraBtn ? `<button class="btn btn-ghost" id="lim-extra">${esc(extraBtn.label)}</button>` : `<button class="btn btn-ghost" id="lim-cancel">Cancelar</button>`}
        <button class="btn btn-primary" id="lim-go">Guardar</button>
      </div>`);
    const input = w.querySelector("#lim-mb");
    const go = w.querySelector("#lim-go");
    go.dataset.label = `${icon("check")}Guardar`;
    go.innerHTML = go.dataset.label;
    const valid = () => {
      const n = Number(input.value);
      return input.value.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= 102400;
    };
    input.addEventListener("input", () => { go.disabled = !valid(); });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && valid()) go.click(); });
    w.querySelectorAll("[data-mb]").forEach((b) => b.addEventListener("click", () => {
      input.value = b.dataset.mb;
      go.disabled = false;
    }));
    if (extraBtn) {
      const ex = w.querySelector("#lim-extra");
      ex.dataset.label = esc(extraBtn.label);
      ex.addEventListener("click", () => runModal(w, ex, "Guardando…", () => onSave(null)));
    } else {
      w.querySelector("#lim-cancel").addEventListener("click", closeModal);
    }
    go.addEventListener("click", () => {
      if (!valid()) return;
      runModal(w, go, "Guardando…", () => onSave(Number(input.value)));
    });
    setTimeout(() => input.focus(), 60);
  }

  function editDefaultLimit() {
    const d = S.data;
    const n = d.couples.length;
    limitModal(
      "Límite por pareja",
      `Cuánto puede subir cada pareja entre fotos y notas de voz. Al llegar al límite la app les avisa y ya no deja subir más hasta que borren algo. El plan gratis de Supabase tiene 1 GB en total${n ? ` y hoy hay ${pl(n, "pareja", "parejas")}` : ""}.`,
      d.default_storage_mb || 0,
      async (mb) => {
        const r = await call("set_default_limit", { mb });
        closeModal();
        toast(r.default_mb ? `Límite por pareja: ${mbText(r.default_mb)}` : "Las parejas ya no tienen límite");
        refresh();
      }
    );
  }

  function editCoupleLimit() {
    const D = S.detail;
    if (!D) return;
    const def = D.default_storage_mb || 0;
    limitModal(
      `Límite de ${coupleName({ devices: D.devices })}`,
      `Usa un límite distinto solo para esta pareja. Hoy ocupa ${esc(bytes(D.storage.bytes))}.`,
      D.limit.own_mb !== null ? D.limit.own_mb : def,
      async (mb) => {
        await call("set_limit", { id: D.couple.id, mb });
        closeModal();
        toast(mb === null ? `Usa el límite general (${def ? mbText(def) : "sin límite"})` : mb ? `Límite de esta pareja: ${mbText(mb)}` : "Esta pareja ya no tiene límite");
        refresh();
      },
      { label: `Usar el general${def ? ` (${mbText(def)})` : ""}` }
    );
  }

  function limitCardHtml(st, lim, own, delay) {
    if (lim === undefined) return "";
    const pct = lim.bytes ? Math.min(100, (st.bytes / lim.bytes) * 100) : 0;
    const level = lim.bytes ? (pct >= 100 ? " full" : pct >= 90 ? " warn" : "") : "";
    return `
      <div class="lim-row${level}" style="animation-delay:${delay}s">
        <div class="grow">
          <div class="lt">${icon("gauge")}${lim.bytes ? `Usa ${pct.toFixed(pct < 10 ? 1 : 0)}% de su límite de ${mbText(lim.mb)}` : "Sin límite de espacio"}${own ? "" : ` <span class="tag">general</span>`}</div>
          ${lim.bytes ? `<div class="meter"><i style="width:${pct}%"></i></div>` : ""}
          ${level === " full" ? `<div class="ls">Llegó a su límite: la app ya no les deja subir fotos ni notas de voz.</div>` : ""}
        </div>
        <button class="btn btn-ghost btn-sm" id="btn-limit">Cambiar</button>
      </div>`;
  }

  function rowHtml(c, i) {
    const live = c.devices.some((d) => d.sharing && d.location_at && Date.now() - new Date(d.location_at).getTime() < 180000);
    return `
      <button class="row" data-id="${esc(c.id)}" style="animation-delay:${Math.min(i, 12) * 0.03}s">
        ${avatars(c)}
        <div style="min-width:0">
          <div class="nm">${esc(coupleName(c))}</div>
          <div class="ds">Creada ${esc(fmtDate(c.created_at))} · ${esc(ago(c.last_activity))}</div>
          <div class="chips">
            <span class="chip code">${esc(c.code)}</span>
            <span class="chip">${pl(c.counts.memories, "recuerdo", "recuerdos")}</span>
            <span class="chip">${pl(c.counts.snaps, "instantánea", "instantáneas")}</span>
            <span class="chip">${pl(c.counts.streakDays, "día", "días")} de racha</span>
            ${live ? `<span class="chip live"><span class="dot on"></span>Ubicación en vivo</span>` : ""}
            ${limitState(c) === "full" ? `<span class="chip full">${icon("gauge")}Espacio lleno</span>` : limitState(c) === "warn" ? `<span class="chip warn">${icon("gauge")}Casi llena</span>` : ""}
          </div>
        </div>
        <div class="sz">
          <b>${bytes(c.storage.bytes)}</b>
          <small>${c.limit && c.limit.bytes ? `de ${mbText(c.limit.mb)} · ` : ""}${c.storage.files} ${c.storage.files === 1 ? "archivo" : "archivos"}</small>
          ${stackHtml(c.storage, true)}
        </div>
      </button>`;
  }

  function renderList() {
    S.view = "list";
    const d = S.data;
    const t = totals();
    const users = d.devices;
    const weekAgo = Date.now() - 7 * 86400000;
    const active = d.couples.filter((c) => c.last_activity && new Date(c.last_activity).getTime() > weekAgo).length;
    const usedPct = Math.min(100, (t.bytes / FREE_BYTES) * 100);
    const kpi = (ic, lb, vl, sm, extra = "", delay = 0) => `<div class="kpi" style="animation-delay:${delay}s"><div class="lb">${icon(ic)}${lb}</div><div class="vl">${vl}</div><div class="sm">${sm}</div>${extra}</div>`;
    app.innerHTML = `
      ${topbar()}
      <div class="kpis">
        ${kpi("users", "Parejas", d.couples.length, `${users} ${users === 1 ? "usuario" : "usuarios"}`, "", 0)}
        ${kpi("pulse", "Activas", active, "con actividad en 7 días", "", 0.04)}
        ${kpi("image", "Archivos", t.files, `${pl(t.memoryFiles + t.snapFiles, "foto", "fotos")}${t.videoFiles ? ` · ${pl(t.videoFiles, "archivo", "archivos")} de video` : ""} · ${pl(t.voiceFiles, "nota", "notas")} de voz`, "", 0.08)}
        ${kpi("disk", "Almacenamiento", bytes(t.bytes), `${usedPct.toFixed(usedPct < 10 ? 1 : 0)}% de 1 GB del plan gratis`, `<div class="meter"><i style="width:${usedPct}%"></i></div>`, 0.12)}
      </div>
      <div class="card" style="animation-delay:.16s">
        <h2>Almacenamiento por tipo <span class="r">${bytes(t.bytes)}</span></h2>
        ${stackHtml(t)}
        ${legendHtml(t)}
        ${t.unusedFiles ? `<div class="note">${icon("folder")}<div class="grow">${bytes(t.unused)} en ${pl(t.unusedFiles, "archivo", "archivos")} sin usar${d.orphans.files ? `, de ellos ${bytes(d.orphans.bytes)} en ${d.orphans.folders} ${d.orphans.folders === 1 ? "carpeta" : "carpetas"} de parejas que ya no existen` : ""}.<br><button class="btn btn-ghost btn-sm" id="btn-clean">${icon("trash")}Liberar espacio</button></div></div>` : ""}
        <div class="cap">Sin usar: archivos que ya no aparecen en ningún recuerdo ni chat.</div>
      </div>
      <div class="card lim-card" style="animation-delay:.2s">
        <div class="grow">
          <h2>${icon("gauge")}Límite por pareja</h2>
          ${d.default_storage_mb === null || d.default_storage_mb === undefined
            ? `<p>Para activar los límites corre de nuevo <b>schema.sql</b> en Supabase y vuelve a desplegar la función admin.</p>`
            : `<p>${d.default_storage_mb ? `Cada pareja puede subir hasta <b>${mbText(d.default_storage_mb)}</b> entre fotos y notas de voz.` : "Las parejas no tienen límite de espacio."}${(() => { const n = d.couples.filter((c) => limitState(c) === "full").length; return n ? ` ${pl(n, "pareja llegó", "parejas llegaron")} a su límite.` : ""; })()}</p>`}
        </div>
        ${d.default_storage_mb === null || d.default_storage_mb === undefined ? "" : `<button class="btn btn-ghost btn-sm" id="btn-default-limit">Cambiar</button>`}
      </div>
      <div class="card nfc-card" style="animation-delay:.24s">
        <div class="nfc-head">
          <div class="grow">
            <h2>${icon("gift")}Peluches NFC</h2>
            <p>Genera códigos para las etiquetas NFC de tus peluches. Cada código desbloquea su regalo animado una sola vez.</p>
          </div>
          <button class="btn btn-primary btn-sm" id="btn-codes-new">${icon("plus")}Generar</button>
        </div>
        <div class="nfc-batches" id="nfc-batches"></div>
      </div>
      <div class="card nfc-card" style="animation-delay:.28s">
        <div class="nfc-head">
          <div class="grow">
            <h2>${icon("gift")}Regalar</h2>
            <p>Manda un regalo animado a una pareja o a todas. Les llega como sorpresa para abrir y queda desbloqueado para usarlo en el chat y para marcar lugares en su mapa.</p>
          </div>
          <button class="btn btn-primary btn-sm" id="btn-give-any">${icon("gift")}Regalar</button>
        </div>
      </div>
      <div class="toolbar">
        <h3>Parejas</h3>
        <div class="seg-ctl" role="tablist">
          <button data-sort="size" class="${S.sort === "size" ? "on" : ""}">Más pesadas</button>
          <button data-sort="recent" class="${S.sort === "recent" ? "on" : ""}">Nuevas</button>
          <button data-sort="active" class="${S.sort === "active" ? "on" : ""}">Activas</button>
        </div>
        <label class="search">${icon("search")}<input id="q" type="search" placeholder="Buscar por nombre o código" value="${esc(S.q)}" autocomplete="off"></label>
      </div>
      <div class="list" id="list"></div>
    `;
    bindTop();
    paintRows();
    if ($("btn-clean")) $("btn-clean").addEventListener("click", () => confirmClean(t));
    if ($("btn-default-limit")) $("btn-default-limit").addEventListener("click", editDefaultLimit);
    $("btn-codes-new").addEventListener("click", newCodes);
    $("btn-give-any").addEventListener("click", () => giveGift(null));
    paintBatches();
    if (!S.codes && !S.codesErr) loadBatches();
    $("q").addEventListener("input", (e) => { S.q = e.target.value; paintRows(); });
    app.querySelectorAll("[data-sort]").forEach((b) => b.addEventListener("click", () => {
      S.sort = b.dataset.sort;
      app.querySelectorAll("[data-sort]").forEach((x) => x.classList.toggle("on", x === b));
      paintRows();
    }));
  }

  function paintRows() {
    const list = sortedCouples();
    const el = $("list");
    el.innerHTML = list.length ? list.map(rowHtml).join("") : `<div class="empty-state">${S.data.couples.length ? "Ninguna pareja coincide con la búsqueda" : "Todavía no hay parejas"}</div>`;
    el.querySelectorAll(".row").forEach((r) => r.addEventListener("click", () => openCouple(r.dataset.id)));
  }

  async function openCouple(id) {
    S.view = "detail";
    S.filter = "all";
    const c = S.data.couples.find((x) => x.id === id);
    app.innerHTML = `${topbar()}<button class="back" id="btn-back">${icon("back")}Parejas</button><div class="loading"><div class="ring"></div>Cargando ${esc(c ? coupleName(c) : "pareja")}</div>`;
    bindTop();
    $("btn-back").addEventListener("click", backToList);
    window.scrollTo({ top: 0 });
    history.pushState({ v: "detail", id }, "");
    try {
      S.detail = await call("couple", { id });
      renderDetail();
    } catch (e) {
      handleError(e, () => openCouple(id));
    }
  }

  function backToList() {
    if (history.state && history.state.v === "detail") history.back();
    else renderList();
  }

  window.addEventListener("popstate", () => {
    closeLightbox();
    if ($("modal") && !$("modal").dataset.busy) closeModal();
    if (S.data && S.view === "detail") renderList();
  });

  function personHtml(d, i) {
    const fact = (k, v) => `<div class="fact"><div class="k">${k}</div><div class="v">${v}</div></div>`;
    const loc = d.sharing ? `<span class="dot${d.location_at && Date.now() - new Date(d.location_at).getTime() < 180000 ? " on" : ""}"></span>Compartiendo · ${esc(ago(d.location_at))}` : `<span class="dot"></span>No comparte`;
    return `
      <div class="person" style="animation-delay:${i * 0.05}s">
        <div class="pt"><span class="av${i ? " b" : ""}" style="${i ? "margin-left:0" : ""}">${initial(d.name)}</span><div><div class="pn">${esc(d.name || "Sin nombre")}</div><div class="pr">${d.role === "a" ? "Creó el mapa" : "Se unió con el código"} · ${esc(fmtDate(d.created_at))}</div></div></div>
        <div class="facts">
          ${fact("Notificaciones", `<span class="dot${d.push ? " on" : ""}"></span>${d.push ? "Activadas" : "Apagadas"}`)}
          ${fact("Ubicación", loc)}
          ${fact("Recordatorios", esc(d.reminders.length ? d.reminders.join(" · ") : "Ninguno"))}
          ${fact("Zona horaria", esc(d.tz || "—"))}
        </div>
      </div>`;
  }

  function renderDetail() {
    const D = S.detail;
    const c = { devices: D.devices };
    const k = D.counts;
    const st = D.storage;
    const count = (vl, lb, small = "", i = 0) => `<div class="count" style="animation-delay:${0.1 + i * 0.03}s"><div class="vl">${vl}${small ? `<small>${small}</small>` : ""}</div><div class="lb">${lb}</div></div>`;
    app.innerHTML = `
      ${topbar()}
      <button class="back" id="btn-back">${icon("back")}Parejas</button>
      <div class="head">
        ${avatars(c)}
        <div style="min-width:0">
          <h2>${esc(coupleName(c))}</h2>
          <div class="ds"><span class="chip code">${esc(D.couple.code)}</span>Creada ${esc(fmtDate(D.couple.created_at))} · Mapa ${D.couple.explore_mode ? "por descubrir" : "completo"}</div>
        </div>
      </div>
      <div class="people">${D.devices.length ? D.devices.map(personHtml).join("") : `<div class="empty-state">Esta pareja no tiene dispositivos</div>`}</div>
      <div class="counts">
        ${count(k.memories, "Recuerdos", "", 0)}
        ${count(k.snaps, "Instantáneas y chispas", "", 1)}
        ${count(k.missionsDone, "Misiones cumplidas", `/${k.missions}`, 2)}
        ${count(k.dates, "Citas", "", 3)}
        ${count(k.wishesDone, "Wishlist cumplida", `/${k.wishes}`, 4)}
      </div>
      <div class="card" style="animation-delay:.2s">
        <h2>Almacenamiento <span class="r">${bytes(st.bytes)} · ${st.files} ${st.files === 1 ? "archivo" : "archivos"}</span></h2>
        ${stackHtml(st)}
        ${legendHtml(st)}
        ${D.default_storage_mb === null || D.default_storage_mb === undefined ? "" : limitCardHtml(st, D.limit, D.limit && D.limit.own_mb !== null, 0.24)}
      </div>
      ${giftsCardHtml(D)}
      <div class="toolbar">
        <h3>Archivos</h3>
        <div class="seg-ctl">
          <button data-fsort="size" class="${S.fsort === "size" ? "on" : ""}">Más pesados</button>
          <button data-fsort="recent" class="${S.fsort === "recent" ? "on" : ""}">Recientes</button>
        </div>
        <div class="chipbar" id="chipbar"></div>
      </div>
      <div class="grid" id="files"></div>
      <div class="card danger" style="margin-top:22px">
        <h2>${icon("trash")}Eliminar pareja</h2>
        <p>Borra para siempre a esta pareja: sus ${pl(k.memories, "recuerdo", "recuerdos")}, chat, misiones, citas, wishlist, ubicaciones y los ${pl(st.files, "archivo", "archivos")} (${bytes(st.bytes)}) que ocupa. En sus teléfonos el mapa se cerrará y volverán a la pantalla para vincularse.</p>
        <button class="btn btn-soft-danger" id="btn-delete">${icon("trash")}Eliminar pareja</button>
      </div>
    `;
    bindTop();
    $("btn-back").addEventListener("click", backToList);
    $("btn-delete").addEventListener("click", confirmDelete);
    if ($("btn-limit")) $("btn-limit").addEventListener("click", editCoupleLimit);
    $("btn-give").addEventListener("click", () => giveGift(D.couple.id));
    app.querySelectorAll("[data-fsort]").forEach((b) => b.addEventListener("click", () => {
      S.fsort = b.dataset.fsort;
      app.querySelectorAll("[data-fsort]").forEach((x) => x.classList.toggle("on", x === b));
      paintFiles();
    }));
    paintChips();
    paintFiles();
  }

  function paintChips() {
    const files = S.detail.files;
    const n = (key) => files.filter((f) => key === "all" || f.kind === key).length;
    const chips = [{ key: "all", label: "Todos" }].concat(KINDS.map((k) => ({ key: k.key, label: k.short, color: k.color })));
    $("chipbar").innerHTML = chips.map((c) => `<button class="fchip${S.filter === c.key ? " on" : ""}" data-f="${c.key}">${c.color ? `<span class="sw" style="background:${c.color}"></span>` : ""}${c.label} <small>${n(c.key)}</small></button>`).join("");
    $("chipbar").querySelectorAll(".fchip").forEach((b) => b.addEventListener("click", () => {
      S.filter = b.dataset.f;
      paintChips();
      paintFiles();
    }));
  }

  function filteredFiles() {
    const list = S.detail.files.filter((f) => S.filter === "all" || f.kind === S.filter);
    return list.sort(S.fsort === "size" ? (a, b) => b.size - a.size : (a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  }

  function isAudio(f) {
    return (f.mimetype || "").startsWith("audio/") || f.name.startsWith("voice-");
  }

  function isVideo(f) {
    return (f.mimetype || "").startsWith("video/") || f.name.startsWith("video-");
  }

  function paintFiles() {
    const list = filteredFiles();
    const el = $("files");
    if (!list.length) {
      el.innerHTML = `<div class="empty-state" style="grid-column:1/-1">No hay archivos aquí</div>`;
      return;
    }
    el.innerHTML = list.map((f, i) => {
      const k = KIND[f.kind] || KIND.memory;
      const media = isAudio(f) ? `<div class="vo">${icon("mic")}</div>` : isVideo(f) ? (f.url ? `<video muted playsinline preload="metadata" src="${esc(f.url)}#t=0.5"></video><div class="vplay">${icon("play")}</div>` : `<div class="vo">${icon("play")}</div>`) : f.url ? `<img loading="lazy" decoding="async" src="${esc(f.url)}" alt="">` : `<div class="vo" style="color:var(--faint)">${icon("image")}</div>`;
      return `<button class="tile" data-i="${i}" style="animation-delay:${Math.min(i, 15) * 0.02}s">${media}<span class="kd"><i style="background:${k.color}"></i>${esc(k.short)}</span><span class="ov"><b>${bytes(f.size)}</b><span>${esc(fmtDate(f.created_at))}</span></span></button>`;
    }).join("");
    el.querySelectorAll("img").forEach((img) => {
      if (img.complete) img.classList.add("ok");
      img.addEventListener("load", () => img.classList.add("ok"));
    });
    el.querySelectorAll(".tile").forEach((t) => t.addEventListener("click", () => openLightbox(list[Number(t.dataset.i)])));
  }

  function openLightbox(f) {
    closeLightbox();
    const k = KIND[f.kind] || KIND.memory;
    const fact = (key, v, id = "") => `<div class="fact"><div class="k">${key}</div><div class="v"${id ? ` id="${id}"` : ""}>${v}</div></div>`;
    const media = isAudio(f)
      ? `<div class="audio">${icon("mic")}${f.url ? `<audio controls preload="metadata" src="${esc(f.url)}"></audio>` : ""}</div>`
      : isVideo(f) && f.url ? `<video controls playsinline preload="metadata" src="${esc(f.url)}"></video>`
      : f.url ? `<img src="${esc(f.url)}" alt="" id="lb-img">` : "";
    const ref = f.ref
      ? `<div class="ref"><div class="k">${f.ref.type === "memory" ? "Recuerdo" : f.ref.type === "capsule" ? "Cápsula del tiempo" : "Chat"}</div><div>${esc(f.ref.label)}${f.ref.by ? ` · ${esc(f.ref.by)}` : ""}</div>${f.ref.detail ? `<div class="d">${esc(f.ref.detail)}</div>` : ""}</div>`
      : `<div class="ref"><div class="k">Sin usar</div><div class="d">Ningún recuerdo ni mensaje usa este archivo.</div></div>`;
    const wrap = document.createElement("div");
    wrap.className = "lb-wrap";
    wrap.id = "lightbox";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.innerHTML = `
      <div class="lb-top">
        <div class="t">${esc(f.name)}</div>
        <div class="acts">
          ${f.url ? `<a class="btn btn-ghost btn-icon" href="${esc(f.url)}" target="_blank" rel="noopener noreferrer" aria-label="Abrir original" title="Abrir original">${icon("download")}</a>` : ""}
          <button class="btn btn-ghost btn-icon" id="lb-close" aria-label="Cerrar">${icon("x")}</button>
        </div>
      </div>
      <div class="lb-body">
        <div class="lb-media">${media}</div>
        <div class="lb-info">
          <div class="facts">
            ${fact("Tipo", `<span class="dot" style="background:${k.color}"></span>${esc(k.label)}`)}
            ${fact("Peso", bytes(f.size))}
            ${fact("Formato", esc(f.mimetype || "—"))}
            ${fact(isAudio(f) ? "Duración" : "Dimensiones", "—", "lb-dim")}
            ${fact("Subido", esc(fmtDate(f.created_at, true)))}
            ${fact("Archivo", `<span style="word-break:break-all">${esc(f.name)}</span>`)}
          </div>
          ${ref}
        </div>
      </div>`;
    document.body.appendChild(wrap);
    document.body.style.overflow = "hidden";
    wrap.querySelector("#lb-close").addEventListener("click", closeLightbox);
    wrap.addEventListener("click", (e) => { if (e.target === wrap || e.target.classList.contains("lb-media")) closeLightbox(); });
    const img = wrap.querySelector("#lb-img");
    if (img) img.addEventListener("load", () => { $("lb-dim").textContent = `${img.naturalWidth} × ${img.naturalHeight}`; });
    const au = wrap.querySelector("audio");
    if (au) au.addEventListener("loadedmetadata", () => {
      if (Number.isFinite(au.duration)) $("lb-dim").textContent = `${Math.round(au.duration)} s`;
    });
  }

  function closeLightbox() {
    const lb = $("lightbox");
    if (!lb) return;
    const au = lb.querySelector("audio");
    if (au) au.pause();
    lb.remove();
    document.body.style.overflow = "";
  }

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const m = $("modal");
    if (m && !m.dataset.busy) closeModal();
    else closeLightbox();
  });

  const tip = $("tip");
  function placeTip(x, y) {
    const r = tip.getBoundingClientRect();
    let left = x + 14;
    let top = y - r.height - 12;
    if (left + r.width > innerWidth - 8) left = x - r.width - 14;
    if (top < 8) top = y + 18;
    tip.style.left = Math.max(8, left) + "px";
    tip.style.top = top + "px";
  }
  document.addEventListener("pointermove", (e) => {
    const t = e.target.closest && e.target.closest("[data-tip]");
    if (!t) { tip.classList.remove("show"); return; }
    tip.innerHTML = t.dataset.tip;
    tip.classList.add("show");
    placeTip(e.clientX, e.clientY);
  });
  document.addEventListener("pointerdown", (e) => {
    const t = e.target.closest && e.target.closest("[data-tip]");
    if (!t || e.pointerType === "mouse") return;
    tip.innerHTML = t.dataset.tip;
    tip.classList.add("show");
    placeTip(e.clientX, e.clientY);
    clearTimeout(placeTip._t);
    placeTip._t = setTimeout(() => tip.classList.remove("show"), 2200);
  });

  function openModal(html) {
    closeModal();
    const w = document.createElement("div");
    w.className = "modal-wrap";
    w.id = "modal";
    w.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
    w.addEventListener("click", (e) => { if (e.target === w && !w.dataset.busy) closeModal(); });
    document.body.appendChild(w);
    return w;
  }

  function closeModal() {
    const m = $("modal");
    if (m) m.remove();
  }

  let toastTimer = null;
  function toast(msg) {
    const old = $("toast");
    if (old) old.remove();
    clearTimeout(toastTimer);
    const t = document.createElement("div");
    t.className = "toast";
    t.id = "toast";
    t.setAttribute("role", "status");
    t.innerHTML = `${icon("check")}<span>${esc(msg)}</span>`;
    document.body.appendChild(t);
    toastTimer = setTimeout(() => t.remove(), 4200);
  }

  function actionError(e) {
    if (e && e.detail === "needs_schema") return "Falta actualizar la base de datos: corre de nuevo schema.sql en Supabase.";
    if (e && e.detail === "missing_table") return "Falta actualizar la base de datos: corre de nuevo schema.sql en Supabase.";
    if (e && e.detail === "bad_count") return "La cantidad debe ser de 1 a 500.";
    if (e && e.detail === "bad_target") return "Elige a quién regalar.";
    if (e && e.detail === "bad_limit") return "Escribe un número entero de megas, de 0 a 102400.";
    if (e && e.code === 409) return "El código no coincide.";
    if (e && e.code === 404) return "Esa pareja ya no existe.";
    if (e && e.code === 400) return "La función admin no reconoce esta acción. Vuelve a desplegar la función admin con el código nuevo.";
    return errorText(e);
  }

  async function runModal(w, btn, label, task) {
    const err = w.querySelector(".err");
    err.textContent = "";
    btn.disabled = true;
    w.dataset.busy = "1";
    w.querySelectorAll("button, input").forEach((el) => { el.disabled = true; });
    btn.innerHTML = `<span class="spin-sm"></span>${label}`;
    try {
      await task();
    } catch (e) {
      if (e && e.code === 401) {
        closeModal();
        handleError(e);
        return;
      }
      delete w.dataset.busy;
      w.querySelectorAll("button, input").forEach((el) => { el.disabled = false; });
      btn.innerHTML = btn.dataset.label;
      err.textContent = actionError(e);
      if (w.querySelector("input")) w.querySelector("input").dispatchEvent(new Event("input"));
    }
  }

  function confirmDelete() {
    const D = S.detail;
    if (!D) return;
    const k = D.counts;
    const name = coupleName({ devices: D.devices });
    const code = String(D.couple.code || "").toUpperCase();
    const w = openModal(`
      <div class="mi">${icon("trash")}</div>
      <h3>¿Eliminar a ${esc(name)}?</h3>
      <p>Esto no se puede deshacer. Se borrará:</p>
      <ul>
        <li>${pl(k.memories, "recuerdo", "recuerdos")}, ${pl(k.snaps, "mensaje", "mensajes")} del chat, ${pl(k.missions, "misión", "misiones")}, ${pl(k.dates, "cita", "citas")} y ${pl(k.wishes, "lugar", "lugares")} de la wishlist</li>
        <li>${pl(D.storage.files, "archivo", "archivos")} (${bytes(D.storage.bytes)})</li>
        <li>${pl(D.devices.length, "dispositivo vinculado", "dispositivos vinculados")} y su ubicación</li>
      </ul>
      <div class="field">
        <label for="del-code">Escribe el código ${esc(code)} para confirmar</label>
        <input id="del-code" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" inputmode="text">
      </div>
      <div class="err"></div>
      <div class="acts">
        <button class="btn btn-ghost" id="del-cancel">Cancelar</button>
        <button class="btn btn-danger" id="del-go" data-label="Eliminar" disabled>Eliminar</button>
      </div>`);
    const input = w.querySelector("#del-code");
    const go = w.querySelector("#del-go");
    go.dataset.label = `${icon("trash")}Eliminar`;
    go.innerHTML = go.dataset.label;
    input.addEventListener("input", () => { go.disabled = input.value.trim().toUpperCase() !== code; });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !go.disabled) go.click(); });
    w.querySelector("#del-cancel").addEventListener("click", closeModal);
    go.addEventListener("click", () => runModal(w, go, "Eliminando…", async () => {
      const r = await call("delete_couple", { id: D.couple.id, confirm: input.value.trim() });
      closeModal();
      if (S.data) S.data.couples = S.data.couples.filter((c) => c.id !== D.couple.id);
      S.detail = null;
      if (history.state && history.state.v === "detail") history.replaceState(null, "");
      renderList();
      window.scrollTo({ top: 0 });
      toast(`${name} eliminada · ${bytes(r.bytes)} liberados`);
      refresh();
    }));
    setTimeout(() => input.focus(), 60);
  }

  function confirmClean(t) {
    const w = openModal(`
      <div class="mi">${icon("folder")}</div>
      <h3>¿Liberar espacio?</h3>
      <p>Se borrarán ${pl(t.unusedFiles, "archivo", "archivos")} (${bytes(t.unused)}) que ya no aparecen en ningún recuerdo ni chat, incluidos los de parejas eliminadas. Lo que se subió en la última hora se conserva por si alguien lo está guardando en ese momento.</p>
      <div class="err"></div>
      <div class="acts">
        <button class="btn btn-ghost" id="cl-cancel">Cancelar</button>
        <button class="btn btn-danger" id="cl-go">Borrar</button>
      </div>`);
    const go = w.querySelector("#cl-go");
    go.dataset.label = `${icon("trash")}Borrar`;
    go.innerHTML = go.dataset.label;
    w.querySelector("#cl-cancel").addEventListener("click", closeModal);
    go.addEventListener("click", () => runModal(w, go, "Borrando…", async () => {
      const r = await call("clean_unused");
      closeModal();
      toast(r.files ? `${pl(r.files, "archivo borrado", "archivos borrados")} · ${bytes(r.bytes)} liberados` : "No había archivos para borrar");
      refresh();
    }));
  }

  const GIFT_FROM = { send: "De su pareja", nfc: "Peluche NFC", box: "Caja sorpresa", admin: "De ti" };

  function giftsCardHtml(D) {
    const rows = Array.isArray(D.gifts) ? D.gifts : [];
    const names = new Map(D.devices.map((d) => [d.id, d.name || "Sin nombre"]));
    const list = rows.slice(0, 8).map((g) => `
      <div class="nfc-row">
        <div class="grow">
          <div class="nb">${esc(STICKER_NAME[g.sticker] || g.sticker || "Sorpresa")} <span class="tag">${esc(GIFT_FROM[g.source] || g.source)}</span></div>
          <div class="ns">Para ${esc(names.get(g.to_device) || "alguien")} · ${esc(fmtDate(g.created_at))} · ${g.opened_at ? "Abierto" : "Sin abrir"}${g.note ? ` · “${esc(g.note)}”` : ""}</div>
        </div>
      </div>`).join("");
    return `
      <div class="card nfc-card" style="animation-delay:.22s">
        <div class="nfc-head">
          <div class="grow">
            <h2>${icon("gift")}Regalos <span class="r">${rows.length}</span></h2>
            <p>Regálales algo animado. Les llega como sorpresa y queda desbloqueado para el chat y el mapa.</p>
          </div>
          <button class="btn btn-primary btn-sm" id="btn-give"${D.devices.length ? "" : " disabled"}>${icon("gift")}Regalar</button>
        </div>
        <div class="nfc-batches">${list || `<div class="nfc-empty">Todavía no tienen regalos.</div>`}</div>
      </div>`;
  }

  function giveGift(coupleId) {
    const couples = S.data ? S.data.couples.filter((c) => c.devices.length) : [];
    const fixed = coupleId ? (S.data && S.data.couples.find((c) => c.id === coupleId)) || { id: coupleId, devices: S.detail ? S.detail.devices : [] } : null;
    const w = openModal(`
      <div class="mi lim">${icon("gift")}</div>
      <h3>${fixed ? `Regalar a ${esc(coupleName(fixed))}` : "Regalar"}</h3>
      <p>Les aparece una caja sorpresa para abrir. El regalo queda desbloqueado para mandarlo en el chat y marcar lugares en su mapa.</p>
      <div class="field">
        <label for="gv-sticker">Regalo</label>
        <select id="gv-sticker" class="plain">${stickerOptions("corazon")}</select>
      </div>
      ${fixed ? "" : `<div class="field">
        <label for="gv-to">Para</label>
        <select id="gv-to" class="plain">
          <option value="all">Todas las parejas (${couples.length})</option>
          ${sortedCouples().filter((c) => c.devices.length).map((c) => `<option value="${esc(c.id)}">${esc(coupleName(c))} · ${esc(c.code)}</option>`).join("")}
        </select>
      </div>`}
      <div class="field">
        <label for="gv-note">Nota (opcional)</label>
        <input id="gv-note" class="plain" maxlength="80" placeholder="Ej. Feliz 14 de febrero" autocomplete="off">
      </div>
      <div class="err"></div>
      <div class="acts">
        <button class="btn btn-ghost" id="gv-cancel">Cancelar</button>
        <button class="btn btn-primary" id="gv-go">Regalar</button>
      </div>`);
    const go = w.querySelector("#gv-go");
    const to = w.querySelector("#gv-to");
    const label = () => {
      const all = to && to.value === "all";
      go.dataset.label = `${icon("gift")}${all ? `Regalar a ${pl(couples.length, "pareja", "parejas")}` : "Regalar"}`;
      go.innerHTML = go.dataset.label;
      go.disabled = all && !couples.length;
    };
    label();
    if (to) to.addEventListener("change", label);
    w.querySelector("#gv-cancel").addEventListener("click", closeModal);
    go.addEventListener("click", () => runModal(w, go, "Regalando…", async () => {
      const target = fixed ? fixed.id : to.value;
      const sticker = w.querySelector("#gv-sticker").value;
      const note = w.querySelector("#gv-note").value.trim();
      const r = await call("give_gift", { target, sticker, note });
      closeModal();
      const what = STICKER_NAME[r.sticker] || "Regalo";
      toast(target === "all" ? `Regalo enviado a ${pl(r.couples, "pareja", "parejas")}: ${what}` : `Regalo enviado: ${what}`);
      if (S.view === "detail" && S.detail && S.detail.couple.id === target) {
        try {
          S.detail = await call("couple", { id: target });
          renderDetail();
        } catch (_) {}
      }
    }));
  }

  function codeFmt(c) {
    return `${c.slice(0, 5)}-${c.slice(5)}`;
  }

  function codeUrl(c) {
    return new URL(`./?regalo=${c}`, location.href).href;
  }

  function csvCell(v) {
    const t = String(v == null ? "" : v);
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  }

  function downloadCsv(rows, name) {
    const lines = [["codigo", "regalo", "lote", "enlace", "canjeado"].join(",")];
    rows.forEach((r) => lines.push([codeFmt(r.code), STICKER_NAME[r.sticker || "random"] || r.sticker, r.batch || "", codeUrl(r.code), r.redeemed_at ? "si" : "no"].map(csvCell).join(",")));
    const blob = new Blob(["\ufeff" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(name || "codigos").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-") || "codigos"}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  async function loadBatches() {
    try {
      const r = await call("gift_codes");
      S.codes = r.batches || [];
      S.codesErr = "";
    } catch (e) {
      S.codesErr = e && e.detail === "missing_table" ? "Para usar los peluches NFC corre de nuevo schema.sql en Supabase." : e && e.code === 400 ? "Vuelve a desplegar la función admin con el código nuevo para generar códigos." : "No se pudieron cargar los códigos.";
    }
    paintBatches();
  }

  function paintBatches() {
    const el = $("nfc-batches");
    if (!el) return;
    if (S.codesErr) {
      el.innerHTML = `<div class="nfc-empty">${esc(S.codesErr)}</div>`;
      return;
    }
    if (!S.codes) {
      el.innerHTML = `<div class="nfc-empty"><span class="spin-sm"></span>Cargando lotes…</div>`;
      return;
    }
    if (!S.codes.length) {
      el.innerHTML = `<div class="nfc-empty">Todavía no has generado códigos.</div>`;
      return;
    }
    el.innerHTML = S.codes.map((b, i) => {
      const pct = b.total ? (b.redeemed / b.total) * 100 : 0;
      return `
        <div class="nfc-row">
          <div class="grow">
            <div class="nb">${esc(STICKER_NAME[b.sticker] || b.sticker)}${b.batch ? ` <span class="tag">${esc(b.batch)}</span>` : ""}</div>
            <div class="ns">${b.redeemed} de ${pl(b.total, "código canjeado", "códigos canjeados")} · ${esc(fmtDate(b.created_at))}</div>
            <div class="meter"><i style="width:${pct}%"></i></div>
          </div>
          <button class="btn btn-ghost btn-sm" data-csv="${i}">${icon("download")}CSV</button>
        </div>`;
    }).join("");
    el.querySelectorAll("[data-csv]").forEach((b) => b.addEventListener("click", async () => {
      const g = S.codes[Number(b.dataset.csv)];
      if (!g || b.disabled) return;
      b.disabled = true;
      const label = b.innerHTML;
      b.innerHTML = `<span class="spin-sm"></span>CSV`;
      try {
        const r = await call("gift_codes", { batch: g.batch });
        const rows = (r.codes || []).filter((c) => (c.sticker || "random") === g.sticker);
        downloadCsv(rows, `${g.batch || "codigos"} ${STICKER_NAME[g.sticker] || g.sticker}`);
      } catch (e) {
        if (e && e.code === 401) handleError(e);
        else toast("No se pudo descargar el CSV");
      }
      b.disabled = false;
      b.innerHTML = label;
    }));
  }

  function newCodes() {
    const w = openModal(`
      <div class="mi lim">${icon("gift")}</div>
      <h3>Generar códigos</h3>
      <p>Crea un código por peluche. Grábalo en su etiqueta NFC como enlace: al acercar el teléfono se abre la app y desbloquea el regalo.</p>
      <div class="field">
        <label for="gc-sticker">Regalo que desbloquea</label>
        <select id="gc-sticker" class="plain">${stickerOptions("osito")}</select>
      </div>
      <div class="field two">
        <div><label for="gc-count">Cantidad</label><input id="gc-count" class="plain" type="number" inputmode="numeric" min="1" max="500" value="10"></div>
        <div><label for="gc-batch">Lote (opcional)</label><input id="gc-batch" class="plain" maxlength="60" placeholder="Ej. Navidad" autocomplete="off"></div>
      </div>
      <div class="err"></div>
      <div class="acts">
        <button class="btn btn-ghost" id="gc-cancel">Cancelar</button>
        <button class="btn btn-primary" id="gc-go">Generar</button>
      </div>`);
    const go = w.querySelector("#gc-go");
    const count = w.querySelector("#gc-count");
    go.dataset.label = `${icon("gift")}Generar`;
    go.innerHTML = go.dataset.label;
    const valid = () => {
      const n = Number(count.value);
      return Number.isInteger(n) && n >= 1 && n <= 500;
    };
    count.addEventListener("input", () => { go.disabled = !valid(); });
    w.querySelector("#gc-cancel").addEventListener("click", closeModal);
    go.addEventListener("click", () => runModal(w, go, "Generando…", async () => {
      const sticker = w.querySelector("#gc-sticker").value;
      const batch = w.querySelector("#gc-batch").value.trim();
      const r = await call("gift_codes_create", { sticker, count: Number(count.value), batch });
      const rows = (r.codes || []).map((code) => ({ code, sticker: sticker === "random" ? null : sticker, batch }));
      S.codes = null;
      loadBatches();
      codesReady(rows, sticker, batch);
    }));
  }

  function codesReady(rows, sticker, batch) {
    const name = `${batch || "codigos"} ${STICKER_NAME[sticker] || sticker}`;
    const w = openModal(`
      <div class="mi ok">${icon("check")}</div>
      <h3>${pl(rows.length, "código listo", "códigos listos")}</h3>
      <p>${esc(STICKER_NAME[sticker] || sticker)}${batch ? ` · ${esc(batch)}` : ""}. Graba cada enlace en una etiqueta NFC (NTAG213 o NTAG215) con la app NFC Tools: Escribir → Agregar registro → URL.</p>
      <div class="code-list">${rows.slice(0, 50).map((r) => `<div><b>${codeFmt(r.code)}</b><span>${esc(codeUrl(r.code))}</span></div>`).join("")}${rows.length > 50 ? `<div class="more">y ${rows.length - 50} más en el CSV</div>` : ""}</div>
      <div class="err"></div>
      <div class="acts">
        <button class="btn btn-ghost" id="gc-copy">${icon("copy")}Copiar</button>
        <button class="btn btn-primary" id="gc-csv">${icon("download")}Descargar CSV</button>
      </div>`);
    w.querySelector("#gc-csv").addEventListener("click", () => downloadCsv(rows, name));
    w.querySelector("#gc-copy").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(rows.map((r) => codeUrl(r.code)).join("\n"));
        toast("Enlaces copiados");
      } catch (_) {
        w.querySelector(".err").textContent = "Tu navegador no dejó copiar. Usa el CSV.";
      }
    });
  }

  function errorText(e) {
    if (!e || e.code === 0) return "No hubo respuesta de la función admin. Revisa en Supabase que exista una función llamada exactamente admin y que tenga Verify JWT apagado.";
    if (e.code === 404) return "La función admin no existe en Supabase (o tiene otro nombre).";
    if (e.code === 500 && e.detail === "missing_admin_secrets") return "Faltan los secretos ADMIN_TOKEN y ADMIN_NAME en Edge Functions → Secrets.";
    if (e.code === 500 && e.detail === "missing_service_key") return "La función no encuentra la service role key de Supabase. Revisa sus Logs.";
    if (e.code === 500) return "La función admin falló al leer los datos. Revisa sus Logs en Supabase.";
    if (e.code === 503 || e.code === 502 || e.code === 504) return "La función admin no arrancó. Vuelve a desplegarla en Supabase.";
    return `La función admin respondió con error ${e.code}${e.detail ? ` (${e.detail})` : ""}.`;
  }

  function handleError(e, retry) {
    if (e && e.code === 401) {
      sessionStorage.removeItem(K_NAME);
      S.name = null;
      showLogin("Tu sesión ya no es válida. Entra de nuevo.");
      return;
    }
    app.innerHTML = `${S.data ? topbar() : ""}<div class="empty-state" style="margin-top:20px">${icon("alert")}<p style="margin:10px 0 16px">${esc(errorText(e))}</p><button class="btn btn-primary" id="btn-retry">Reintentar</button></div>`;
    if (S.data) bindTop();
    $("btn-retry").addEventListener("click", retry);
  }

  async function refresh() {
    if (S.loading) return;
    S.loading = true;
    const btn = $("btn-refresh");
    if (btn) btn.classList.add("spin");
    if (!S.data) {
      show("app");
      app.innerHTML = `<div class="loading" style="min-height:70vh"><div class="ring"></div>Cargando parejas</div>`;
    }
    try {
      S.data = await call("summary");
      if (S.view === "detail" && S.detail) {
        S.detail = await call("couple", { id: S.detail.couple.id });
        renderDetail();
      } else {
        renderList();
      }
    } catch (e) {
      handleError(e, refresh);
    } finally {
      S.loading = false;
    }
  }

  function showLogin(msg = "") {
    show("login");
    $("login-err").textContent = msg;
    setTimeout(() => $("login-name").focus(), 50);
  }

  function logout() {
    sessionStorage.removeItem(K_NAME);
    sessionStorage.removeItem(K_TOKEN);
    S.token = null;
    S.name = null;
    S.data = null;
    S.detail = null;
    closeLightbox();
    closeModal();
    show("gate");
  }

  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("login-name").value.trim();
    if (!name) return;
    const btn = $("login-btn");
    btn.disabled = true;
    btn.textContent = "Verificando…";
    $("login-err").textContent = "";
    S.name = name;
    try {
      await call("check");
      sessionStorage.setItem(K_NAME, name);
      S.view = "list";
      refresh();
    } catch (err) {
      S.name = null;
      const form = $("login-form");
      form.classList.remove("shake");
      void form.offsetWidth;
      form.classList.add("shake");
      $("login-err").textContent = err && err.code === 401 ? "Acceso denegado" : errorText(err);
    } finally {
      btn.disabled = false;
      btn.textContent = "Entrar";
    }
  });

  function init() {
    const hash = new URLSearchParams(location.hash.slice(1));
    const k = hash.get("k");
    if (k) {
      sessionStorage.setItem(K_TOKEN, k);
      history.replaceState(null, "", location.pathname + location.search);
    }
    S.token = sessionStorage.getItem(K_TOKEN);
    S.name = sessionStorage.getItem(K_NAME);
    if (!S.token || !CFG.SUPABASE_URL) {
      show("gate");
      return;
    }
    if (!S.name) {
      showLogin();
      return;
    }
    refresh();
  }

  window.addEventListener("hashchange", () => {
    if (location.hash.includes("k=")) init();
  });

  init();
})();
