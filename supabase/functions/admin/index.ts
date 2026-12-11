import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_ROLE_KEY = Deno.env.get("SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEY") || "";
const ADMIN_TOKEN = Deno.env.get("ADMIN_TOKEN") || "";
const ADMIN_NAME = Deno.env.get("ADMIN_NAME") || "";
const BUCKET = "memories";

let client: ReturnType<typeof createClient> | null = null;

function db() {
  if (!client) {
    if (!SUPABASE_URL || !SERVICE_ROLE_KEY) throw new Error("missing_service_key");
    client = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  }
  return client;
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type"
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

function normalize(s: string) {
  return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
}

function safeEqual(a: string, b: string) {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

function authorized(token: string, name: string) {
  if (ADMIN_TOKEN.length < 24 || !ADMIN_NAME) return false;
  const okToken = safeEqual(String(token || ""), ADMIN_TOKEN);
  const okName = safeEqual(normalize(name), normalize(ADMIN_NAME));
  return okToken && okName;
}

type FileRow = { name: string; path: string; size: number; mimetype: string; created_at: string | null };

async function listFolder(prefix: string) {
  const out: any[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db().storage.from(BUCKET).list(prefix, { limit: 1000, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

async function listFiles(folder: string): Promise<FileRow[]> {
  const items = await listFolder(folder);
  return items
    .filter((it) => it.id && it.name !== ".emptyFolderPlaceholder")
    .map((it) => ({
      name: it.name,
      path: `${folder}/${it.name}`,
      size: Number(it.metadata?.size || 0),
      mimetype: String(it.metadata?.mimetype || ""),
      created_at: it.created_at || it.updated_at || null
    }));
}

function kindOf(name: string) {
  if (name.startsWith("voice-")) return "voice";
  if (name.startsWith("video-") || name.startsWith("poster-")) return "video";
  if (name.startsWith("cap-")) return "memory";
  if (name.startsWith("snap-")) return "snap";
  return "memory";
}

const MEDIA_COLS = ["photo_url", "voice_url", "video_url", "video_poster"];

async function memoryCols(base: string) {
  const { error } = await db().from("memories").select("video_url, video_poster").limit(1);
  if (!error) return `${base}, video_url, video_poster`;
  const code = String((error as any).code || "");
  if (code === "42703" || code === "PGRST204" || /column .*does not exist|could not find .*column/i.test(String(error.message || ""))) return base;
  throw error;
}

async function selectAll(table: string, columns: string, coupleId?: string) {
  const rows: any[] = [];
  for (let from = 0; ; from += 1000) {
    let q = db().from(table).select(columns).range(from, from + 999);
    if (coupleId) q = q.eq("couple_id", coupleId);
    const { data, error } = await q;
    if (error) {
      if (rows.length === 0) return [];
      break;
    }
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

async function capsuleRefs(coupleId?: string) {
  const rows: any[] = [];
  for (let from = 0; ; from += 1000) {
    let q = db().from("capsule_contents").select("capsule_id, photo_url, capsules!inner(couple_id, title, created_by, open_at, created_at)").not("photo_url", "is", null).range(from, from + 999);
    if (coupleId) q = q.eq("capsules.couple_id", coupleId);
    const { data, error } = await q;
    if (error) {
      const code = String((error as any).code || "");
      if (code === "42P01" || code === "PGRST205" || code === "PGRST200" || /does not exist|could not find/i.test(String(error.message || ""))) return [];
      throw error;
    }
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

function refSet(rows: any[]) {
  const set = new Set<string>();
  rows.forEach((r) => {
    MEDIA_COLS.forEach((k) => {
      const url = r[k];
      if (!url) return;
      const i = String(url).indexOf(`/${BUCKET}/`);
      if (i >= 0) set.add(decodeURIComponent(String(url).slice(i + BUCKET.length + 2).split("?")[0]));
    });
  });
  return set;
}

function storageStats(files: FileRow[], refs: Set<string>) {
  const s = { bytes: 0, files: files.length, memory: 0, snap: 0, voice: 0, video: 0, unused: 0, memoryFiles: 0, snapFiles: 0, voiceFiles: 0, videoFiles: 0, unusedFiles: 0 };
  files.forEach((f) => {
    s.bytes += f.size;
    if (!refs.has(f.path)) {
      s.unused += f.size;
      s.unusedFiles += 1;
      return;
    }
    const k = kindOf(f.name) as "memory" | "snap" | "voice" | "video";
    s[k] += f.size;
    s[`${k}Files` as "memoryFiles"] += 1;
  });
  return s;
}

function countBy(rows: any[]) {
  const m = new Map<string, number>();
  rows.forEach((r) => m.set(r.couple_id, (m.get(r.couple_id) || 0) + 1));
  return m;
}

function lastBy(rows: any[], field = "created_at") {
  const m = new Map<string, string>();
  rows.forEach((r) => {
    const t = r[field];
    if (t && (!m.has(r.couple_id) || t > m.get(r.couple_id)!)) m.set(r.couple_id, t);
  });
  return m;
}

function deviceView(d: any, locs: Map<string, any>) {
  const loc = locs.get(d.id);
  return {
    id: d.id,
    name: d.name || null,
    role: d.role,
    created_at: d.created_at,
    tz: d.tz || null,
    push: !!d.push_subscription,
    reminders: [d.morning_at ? `Mañana ${d.morning_at}` : null, d.night_at ? `Noche ${d.night_at}` : null].filter(Boolean),
    sharing: !!(loc && loc.sharing),
    location_at: loc ? loc.updated_at : null
  };
}

async function storageDefault(): Promise<number | null> {
  const { data, error } = await db().from("app_settings").select("value").eq("key", "default_storage_mb").maybeSingle();
  if (error) return null;
  const n = Number(data ? data.value : 0);
  return Number.isFinite(n) ? n : 0;
}

function limitView(c: any, def: number | null) {
  const own = c.storage_limit_mb === undefined || c.storage_limit_mb === null ? null : Number(c.storage_limit_mb);
  const mb = own !== null ? own : def || 0;
  return { own_mb: own, mb, bytes: mb > 0 ? mb * 1048576 : null };
}

function parseMb(v: unknown, allowNull: boolean) {
  if (v === null && allowNull) return { ok: true, value: null };
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 102400) return { ok: false, value: null };
  return { ok: true, value: n };
}

async function setLimit(id: string, mb: unknown) {
  const p = parseMb(mb, true);
  if (!p.ok) return { status: 400, body: { error: "bad_limit" } };
  const { data, error } = await db().from("couples").update({ storage_limit_mb: p.value }).eq("id", id).select("id").maybeSingle();
  if (error) return { status: 409, body: { error: "needs_schema" } };
  if (!data) return { status: 404, body: { error: "not_found" } };
  return { status: 200, body: { ok: true, storage_limit_mb: p.value } };
}

async function setDefaultLimit(mb: unknown) {
  const p = parseMb(mb, false);
  if (!p.ok) return { status: 400, body: { error: "bad_limit" } };
  const { error } = await db().from("app_settings").upsert({ key: "default_storage_mb", value: p.value, updated_at: new Date().toISOString() });
  if (error) return { status: 409, body: { error: "needs_schema" } };
  return { status: 200, body: { ok: true, default_mb: p.value } };
}

async function summary() {
  const memCols = await memoryCols("id, couple_id, created_at, photo_url, voice_url");
  const [couples, devices, memories, missions, dates, snaps, wishes, streak, locations, rootItems, capRows] = await Promise.all([
    selectAll("couples", "*"),
    selectAll("devices", "id, couple_id, role, name, created_at, tz, push_subscription, morning_at, night_at"),
    selectAll("memories", memCols),
    selectAll("missions", "couple_id, status, created_at"),
    selectAll("dates", "couple_id, created_at"),
    selectAll("snaps", "couple_id, created_at, photo_url, voice_url"),
    selectAll("wishes", "couple_id, created_at"),
    selectAll("streak_days", "couple_id, day, created_at"),
    selectAll("locations", "device_id, couple_id, sharing, updated_at"),
    listFolder(""),
    capsuleRefs()
  ]);
  const def = await storageDefault();
  const refs = refSet([...memories, ...snaps, ...capRows]);
  const folders = rootItems.filter((it) => !it.id).map((it) => it.name);
  const filesByFolder = new Map<string, FileRow[]>();
  for (let i = 0; i < folders.length; i += 8) {
    const chunk = folders.slice(i, i + 8);
    const lists = await Promise.all(chunk.map((f) => listFiles(f).catch(() => [])));
    chunk.forEach((f, k) => filesByFolder.set(f, lists[k]));
  }
  const locs = new Map(locations.map((l: any) => [l.device_id, l]));
  const counts = {
    memories: countBy(memories),
    missions: countBy(missions),
    missionsDone: countBy(missions.filter((m: any) => m.status === "completed")),
    dates: countBy(dates),
    snaps: countBy(snaps),
    wishes: countBy(wishes),
    streak: countBy(streak)
  };
  const last = [lastBy(memories), lastBy(missions), lastBy(dates), lastBy(snaps), lastBy(wishes), lastBy(streak)];
  const coupleIds = new Set(couples.map((c: any) => c.id));
  const list = couples.map((c: any) => {
    const files = filesByFolder.get(c.id) || [];
    const lastActivity = last.map((m) => m.get(c.id)).filter(Boolean).sort().pop() || null;
    return {
      id: c.id,
      code: c.code,
      created_at: c.created_at,
      explore_mode: c.explore_mode ?? null,
      devices: devices.filter((d: any) => d.couple_id === c.id).sort((a: any, b: any) => (a.role < b.role ? -1 : 1)).map((d: any) => deviceView(d, locs)),
      counts: {
        memories: counts.memories.get(c.id) || 0,
        missions: counts.missions.get(c.id) || 0,
        missionsDone: counts.missionsDone.get(c.id) || 0,
        dates: counts.dates.get(c.id) || 0,
        snaps: counts.snaps.get(c.id) || 0,
        wishes: counts.wishes.get(c.id) || 0,
        streakDays: new Set(streak.filter((s: any) => s.couple_id === c.id).map((s: any) => s.day)).size
      },
      last_activity: lastActivity,
      storage: storageStats(files, refs),
      limit: limitView(c, def)
    };
  });
  const orphanFolders = folders.filter((f) => !coupleIds.has(f));
  const orphanFiles = orphanFolders.flatMap((f) => filesByFolder.get(f) || []);
  return {
    generated_at: new Date().toISOString(),
    default_storage_mb: def,
    couples: list,
    devices: devices.length,
    orphans: { folders: orphanFolders.length, files: orphanFiles.length, bytes: orphanFiles.reduce((a, f) => a + f.size, 0) }
  };
}

async function coupleDetail(id: string) {
  const { data: couple } = await db().from("couples").select("*").eq("id", id).maybeSingle();
  if (!couple) return null;
  const memCols = await memoryCols("id, couple_id, author_device, place_name, note, cat, created_at, photo_url, voice_url");
  const [devices, memories, snaps, missions, dates, wishes, locations, files, capRows, gifts] = await Promise.all([
    selectAll("devices", "id, couple_id, role, name, created_at, tz, push_subscription, morning_at, night_at", id),
    selectAll("memories", memCols, id),
    selectAll("snaps", "id, couple_id, sender, kind, day, created_at, viewed_at, photo_url, voice_url", id),
    selectAll("missions", "id, couple_id, title, status, created_at, completed_at", id),
    selectAll("dates", "id, couple_id, title, place_name, starts_at, status, created_at", id),
    selectAll("wishes", "id, couple_id, place_name, done_at, created_at", id),
    selectAll("locations", "device_id, couple_id, sharing, updated_at", id),
    listFiles(id),
    capsuleRefs(id),
    coupleGifts(id)
  ]);
  const def = await storageDefault();
  const names = new Map(devices.map((d: any) => [d.id, d.name || (d.role === "a" ? "Quien creó el mapa" : "Pareja")]));
  const owners = new Map<string, any>();
  const pathOf = (url: string) => {
    const i = String(url).indexOf(`/${BUCKET}/`);
    return i >= 0 ? decodeURIComponent(String(url).slice(i + BUCKET.length + 2).split("?")[0]) : null;
  };
  memories.forEach((m: any) => {
    MEDIA_COLS.forEach((k) => {
      const p = m[k] && pathOf(m[k]);
      const what = k === "video_url" ? "Video" : k === "video_poster" ? "Portada del video" : null;
      const detail = [what, m.note || null].filter(Boolean).join(" · ") || null;
      if (p) owners.set(p, { type: "memory", label: m.place_name || "Recuerdo", detail, by: names.get(m.author_device) || null, at: m.created_at });
    });
  });
  snaps.forEach((s: any) => {
    ["photo_url", "voice_url"].forEach((k) => {
      const p = s[k] && pathOf(s[k]);
      if (p) owners.set(p, { type: "snap", label: s.kind === "voice" ? "Nota de voz del chat" : "Instantánea", detail: s.viewed_at ? "Vista" : "Sin abrir", by: names.get(s.sender) || null, at: s.created_at });
    });
  });
  capRows.forEach((r: any) => {
    const p = r.photo_url && pathOf(r.photo_url);
    const cap = r.capsules || {};
    if (p) owners.set(p, { type: "capsule", label: cap.title || "Cápsula del tiempo", detail: cap.open_at && new Date(cap.open_at).getTime() > Date.now() ? "Sellada" : "Abierta", by: names.get(cap.created_by) || null, at: cap.created_at || null });
  });
  const signed = new Map<string, string>();
  for (let i = 0; i < files.length; i += 100) {
    const chunk = files.slice(i, i + 100).map((f) => f.path);
    const { data } = await db().storage.from(BUCKET).createSignedUrls(chunk, 3600);
    (data || []).forEach((d: any) => { if (d.path && d.signedUrl) signed.set(d.path, d.signedUrl); });
  }
  const refs = new Set(owners.keys());
  const locs = new Map(locations.map((l: any) => [l.device_id, l]));
  return {
    couple: { id: couple.id, code: couple.code, created_at: couple.created_at, explore_mode: couple.explore_mode ?? null },
    devices: devices.map((d: any) => deviceView(d, locs)),
    counts: {
      memories: memories.length,
      missions: missions.length,
      missionsDone: missions.filter((m: any) => m.status === "completed").length,
      dates: dates.length,
      snaps: snaps.length,
      wishes: wishes.length,
      wishesDone: wishes.filter((w: any) => w.done_at).length
    },
    storage: storageStats(files, refs),
    limit: limitView(couple, def),
    default_storage_mb: def,
    gifts,
    files: files.map((f) => ({
      name: f.name,
      size: f.size,
      mimetype: f.mimetype,
      created_at: f.created_at,
      kind: refs.has(f.path) ? kindOf(f.name) : "unused",
      url: signed.get(f.path) || null,
      ref: owners.get(f.path) || null
    }))
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNUSED_GRACE_MS = 60 * 60 * 1000;

async function listTree(prefix: string): Promise<FileRow[]> {
  const items = await listFolder(prefix);
  const out: FileRow[] = [];
  for (const it of items) {
    if (it.name === ".emptyFolderPlaceholder") {
      out.push({ name: it.name, path: `${prefix}/${it.name}`, size: 0, mimetype: "", created_at: null });
      continue;
    }
    if (!it.id) {
      out.push(...(await listTree(`${prefix}/${it.name}`)));
      continue;
    }
    out.push({ name: it.name, path: `${prefix}/${it.name}`, size: Number(it.metadata?.size || 0), mimetype: String(it.metadata?.mimetype || ""), created_at: it.created_at || it.updated_at || null });
  }
  return out;
}

async function removePaths(paths: string[]) {
  let removed = 0;
  for (let i = 0; i < paths.length; i += 100) {
    const chunk = paths.slice(i, i + 100);
    const { data, error } = await db().storage.from(BUCKET).remove(chunk);
    if (error) throw error;
    removed += (data || []).length;
  }
  return removed;
}

async function deleteCouple(id: string, confirm: string) {
  if (!UUID_RE.test(id)) return { status: 400, body: { error: "bad_request" } };
  const { data: couple, error } = await db().from("couples").select("id, code").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!couple) return { status: 404, body: { error: "not_found" } };
  if (String(confirm || "").trim().toUpperCase() !== String(couple.code || "").toUpperCase()) return { status: 409, body: { error: "confirm_mismatch" } };
  const { data: devs } = await db().from("devices").select("user_id").eq("couple_id", id);
  const files = await listTree(id);
  const bytes = files.reduce((a, f) => a + f.size, 0);
  await removePaths(files.map((f) => f.path));
  const { error: delErr } = await db().from("couples").delete().eq("id", id);
  if (delErr) throw delErr;
  let users = 0;
  for (const d of devs || []) {
    if (!d.user_id) continue;
    const { count } = await db().from("devices").select("id", { count: "exact", head: true }).eq("user_id", d.user_id);
    if (count) continue;
    const { data: u } = await db().auth.admin.getUserById(d.user_id);
    if (!u?.user || !u.user.is_anonymous) continue;
    const { error: uErr } = await db().auth.admin.deleteUser(d.user_id);
    if (!uErr) users++;
  }
  return { status: 200, body: { ok: true, files: files.filter((f) => f.name !== ".emptyFolderPlaceholder").length, bytes, users } };
}

async function selectStrict(table: string, columns: string) {
  const rows: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db().from(table).select(columns).range(from, from + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

async function cleanUnused() {
  const memCols = await memoryCols("photo_url, voice_url");
  const [couples, memories, snaps, rootItems, capRows] = await Promise.all([
    selectStrict("couples", "id"),
    selectStrict("memories", memCols),
    selectStrict("snaps", "photo_url, voice_url"),
    listFolder(""),
    capsuleRefs()
  ]);
  const ids = new Set(couples.map((c: any) => c.id));
  const refs = refSet([...memories, ...snaps, ...capRows]);
  const cutoff = Date.now() - UNUSED_GRACE_MS;
  const folders = rootItems.filter((it) => !it.id).map((it) => it.name);
  const doomed: FileRow[] = [];
  for (const f of folders) {
    const files = await listTree(f);
    if (!ids.has(f)) {
      doomed.push(...files);
      continue;
    }
    files.forEach((file) => {
      if (file.name === ".emptyFolderPlaceholder" || refs.has(file.path)) return;
      const t = file.created_at ? new Date(file.created_at).getTime() : 0;
      if (t && t < cutoff) doomed.push(file);
    });
  }
  const real = doomed.filter((f) => f.name !== ".emptyFolderPlaceholder");
  await removePaths(doomed.map((f) => f.path));
  return { ok: true, files: real.length, bytes: real.reduce((a, f) => a + f.size, 0) };
}

const STICKER_KEYS = ["corazon", "rosa", "carta", "regalo", "pastel", "ramo", "champana", "anillo", "diamante", "osito", "pato", "conejo", "helado", "palomitas", "taza", "pizza", "tacos", "sushi", "globos", "boleto", "lunita", "fuegos", "avion", "estrella", "gatito", "perrito", "panda", "zorrito"];
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function newGiftCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  let out = "";
  for (const b of bytes) out += CODE_CHARS[b % 32];
  return out;
}

async function createGiftCodes(stickerIn: unknown, countIn: unknown, batchIn: unknown) {
  const sticker = String(stickerIn || "random");
  if (sticker !== "random" && !STICKER_KEYS.includes(sticker)) return { status: 400, body: { error: "bad_sticker" } };
  const count = Math.floor(Number(countIn));
  if (!Number.isFinite(count) || count < 1 || count > 500) return { status: 400, body: { error: "bad_count" } };
  const batch = String(batchIn || "").trim().slice(0, 60) || null;
  const made: string[] = [];
  for (let round = 0; round < 6 && made.length < count; round++) {
    const want = new Set<string>();
    while (want.size < count - made.length) want.add(newGiftCode());
    const rows = [...want].map((code) => ({ code, sticker: sticker === "random" ? null : sticker, batch }));
    const { data, error } = await db().from("gift_codes").upsert(rows, { onConflict: "code", ignoreDuplicates: true }).select("code");
    if (error) {
      if (String((error as any).code || "") === "42P01") return { status: 400, body: { error: "missing_table" } };
      throw error;
    }
    made.push(...(data || []).map((r: any) => r.code));
  }
  return { status: 200, body: { ok: true, sticker, batch, codes: made } };
}

async function pingGiftPush(ids: string[]) {
  for (let i = 0; i < ids.length; i += 8) {
    await Promise.all(ids.slice(i, i + 8).map((gift) =>
      fetch(`${SUPABASE_URL}/functions/v1/send-push`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "gift", gift })
      }).then((r) => r.body?.cancel()).catch(() => {})
    ));
  }
}

async function giveGift(targetIn: unknown, stickerIn: unknown, noteIn: unknown, holoIn: unknown) {
  const sticker = String(stickerIn || "random");
  if (sticker !== "random" && !STICKER_KEYS.includes(sticker)) return { status: 400, body: { error: "bad_sticker" } };
  const target = String(targetIn || "");
  if (target !== "all" && !UUID_RE.test(target)) return { status: 400, body: { error: "bad_target" } };
  const note = String(noteIn || "").trim().slice(0, 80) || null;
  const holo = holoIn === true;
  const devices = await selectAll("devices", "id, couple_id", target === "all" ? undefined : target);
  const byCouple = new Map<string, string[]>();
  for (const d of devices) {
    if (!d.couple_id) continue;
    const list = byCouple.get(d.couple_id) || [];
    list.push(d.id);
    byCouple.set(d.couple_id, list);
  }
  if (!byCouple.size) return { status: target === "all" ? 200 : 404, body: target === "all" ? { ok: true, couples: 0, gifts: 0 } : { error: "not_found" } };
  const rows: any[] = [];
  for (const [couple, ids] of byCouple) {
    const pick = sticker === "random" ? STICKER_KEYS[crypto.getRandomValues(new Uint32Array(1))[0] % STICKER_KEYS.length] : sticker;
    for (const id of ids) rows.push({ couple_id: couple, to_device: id, source: "admin", sticker: pick, note, holo });
  }
  const made: string[] = [];
  for (let i = 0; i < rows.length; i += 500) {
    const { data, error } = await db().from("gifts").insert(rows.slice(i, i + 500)).select("id");
    if (error) {
      const code = String((error as any).code || "");
      if (code === "42P01" || code === "23514") return { status: 400, body: { error: "needs_schema" } };
      throw error;
    }
    made.push(...(data || []).map((r: any) => r.id));
  }
  await pingGiftPush(made);
  return { status: 200, body: { ok: true, couples: byCouple.size, gifts: made.length, sticker: target === "all" || sticker !== "random" ? sticker : rows[0].sticker } };
}

async function coupleGifts(id: string) {
  const { data, error } = await db().from("gifts").select("id, to_device, source, sticker, note, opened_at, created_at").eq("couple_id", id).order("created_at", { ascending: false }).limit(200);
  if (error) return [];
  return data || [];
}

async function listGiftCodes(batchIn: unknown) {
  const rows: any[] = [];
  for (let from = 0; ; from += 1000) {
    let q = db().from("gift_codes").select("code, sticker, batch, created_at, redeemed_at").order("created_at", { ascending: false }).range(from, from + 999);
    if (typeof batchIn === "string") q = batchIn ? q.eq("batch", batchIn) : q.is("batch", null);
    const { data, error } = await q;
    if (error) {
      if (String((error as any).code || "") === "42P01") return { status: 400, body: { error: "missing_table" } };
      throw error;
    }
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  if (typeof batchIn === "string") return { status: 200, body: { codes: rows } };
  const groups = new Map<string, any>();
  for (const r of rows) {
    const key = `${r.batch || ""}\u0000${r.sticker || "random"}`;
    const g = groups.get(key) || { batch: r.batch || "", sticker: r.sticker || "random", total: 0, redeemed: 0, created_at: r.created_at };
    g.total += 1;
    if (r.redeemed_at) g.redeemed += 1;
    if (r.created_at > g.created_at) g.created_at = r.created_at;
    groups.set(key, g);
  }
  return { status: 200, body: { batches: [...groups.values()].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))) } };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { status: 200, headers: CORS });
  if (req.method !== "POST") return json({ error: "not_found" }, 404);
  let body: any = {};
  try {
    body = await req.json();
  } catch (_) {
    return json({ error: "bad_request" }, 400);
  }
  if (!ADMIN_TOKEN || !ADMIN_NAME) return json({ error: "missing_admin_secrets" }, 500);
  if (!authorized(body.token, body.name)) {
    await new Promise((r) => setTimeout(r, 700));
    return json({ error: "unauthorized" }, 401);
  }
  try {
    if (body.action === "summary") return json(await summary());
    if (body.action === "couple" && typeof body.id === "string") {
      const data = await coupleDetail(body.id);
      return data ? json(data) : json({ error: "not_found" }, 404);
    }
    if (body.action === "delete_couple" && typeof body.id === "string") {
      const r = await deleteCouple(body.id, String(body.confirm || ""));
      return json(r.body, r.status);
    }
    if (body.action === "clean_unused") return json(await cleanUnused());
    if (body.action === "set_limit" && typeof body.id === "string") {
      const r = await setLimit(body.id, body.mb);
      return json(r.body, r.status);
    }
    if (body.action === "set_default_limit") {
      const r = await setDefaultLimit(body.mb);
      return json(r.body, r.status);
    }
    if (body.action === "gift_codes_create") {
      const r = await createGiftCodes(body.sticker, body.count, body.batch);
      return json(r.body, r.status);
    }
    if (body.action === "gift_codes") {
      const r = await listGiftCodes(body.batch);
      return json(r.body, r.status);
    }
    if (body.action === "give_gift") {
      const r = await giveGift(body.target, body.sticker, body.note, body.holo);
      return json(r.body, r.status);
    }
    if (body.action === "check") return json({ ok: true });
    return json({ error: "bad_request" }, 400);
  } catch (e) {
    console.error("admin error", e);
    const msg = e instanceof Error && e.message === "missing_service_key" ? "missing_service_key" : "server_error";
    return json({ error: msg }, 500);
  }
});
