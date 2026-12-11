import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const VAPID_PUBLIC_KEY = Deno.env.get("VAPID_PUBLIC_KEY")!;
const VAPID_PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY")!;
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") || "mailto:hola@example.com";
const DEFAULT_TZ = "America/Ciudad_Juarez";
const ACTIVE_MS = 40 * 1000;

webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

async function appOpen(deviceId) {
  try {
    const { data, error } = await supabase.from("presence").select("active_at").eq("device_id", deviceId).maybeSingle();
    if (error || !data || !data.active_at) return false;
    return Date.now() - new Date(data.active_at).getTime() < ACTIVE_MS;
  } catch (e) {
    return false;
  }
}

async function sendSub(deviceId, subscription, title, body, url = "./", tag = "np-notify") {
  if (!subscription) return;
  if (await appOpen(deviceId)) return;
  try {
    await webpush.sendNotification(subscription, JSON.stringify({ title, body, url, tag }));
  } catch (err) {
    if (err && (err.statusCode === 404 || err.statusCode === 410)) {
      await supabase.from("devices").update({ push_subscription: null }).eq("id", deviceId);
    } else {
      console.error("push error", deviceId, err);
    }
  }
}

async function sendTo(deviceId, title, body, url = "./", tag = "np-notify") {
  if (!deviceId) return;
  const { data: device } = await supabase
    .from("devices")
    .select("push_subscription")
    .eq("id", deviceId)
    .single();
  if (!device || !device.push_subscription) return;
  await sendSub(deviceId, device.push_subscription, title, body, url, tag);
}

async function sendToOthers(coupleId, exceptId, title, body, url = "./", tag = "np-notify") {
  const { data: devices } = await supabase
    .from("devices")
    .select("id, push_subscription")
    .eq("couple_id", coupleId)
    .neq("id", exceptId);
  for (const d of devices || []) {
    await sendSub(d.id, d.push_subscription, title, body, url, tag);
  }
}

function localParts(tz, date = new Date()) {
  const opts = { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
  let fmt;
  try {
    fmt = new Intl.DateTimeFormat("en-CA", { ...opts, timeZone: tz || DEFAULT_TZ });
  } catch (e) {
    fmt = new Intl.DateTimeFormat("en-CA", { ...opts, timeZone: DEFAULT_TZ });
  }
  const p = Object.fromEntries(fmt.formatToParts(date).map((x) => [x.type, x.value]));
  return {
    day: `${p.year}-${p.month}-${p.day}`,
    y: Number(p.year),
    m: Number(p.month),
    d: Number(p.day),
    minutes: Number(p.hour) * 60 + Number(p.minute)
  };
}

function toMinutes(hhmm) {
  const [h, m] = String(hhmm || "").split(":").map(Number);
  if (Number.isNaN(h)) return null;
  return h * 60 + (m || 0);
}

function inWindow(minutes, hhmm) {
  const target = toMinutes(hhmm);
  if (target === null) return false;
  const diff = minutes - target;
  return diff >= 0 && diff < 90;
}

function anniversary(createdAt, tz, today) {
  const c = localParts(tz, new Date(createdAt));
  const months = (today.y - c.y) * 12 + (today.m - c.m);
  if (months < 1) return null;
  const daysInMonth = new Date(Date.UTC(today.y, today.m, 0)).getUTCDate();
  const sameDay = c.d === today.d || (c.d > daysInMonth && today.d === daysInMonth);
  if (!sameDay) return null;
  if (months % 12 === 0) return { months, label: months === 12 ? "Hace 1 año" : `Hace ${months / 12} años` };
  if (months < 12) return { months, label: months === 1 ? "Hace 1 mes" : `Hace ${months} meses` };
  return null;
}

function ymd(str) {
  const [y, m, d] = String(str || "").slice(0, 10).split("-").map(Number);
  return y && m && d ? { y, m, d } : null;
}

function dayNum(p) {
  return Math.round(Date.UTC(p.y, p.m - 1, p.d) / 86400000);
}

function clampDay(y, m, d) {
  return Math.min(d, new Date(Date.UTC(y, m, 0)).getUTCDate());
}

function nextOcc(dateStr, today) {
  const o = ymd(dateStr);
  if (!o) return null;
  let y = today.y;
  let occ = { y, m: o.m, d: clampDay(y, o.m, o.d) };
  if (dayNum(occ) < dayNum(today)) {
    y += 1;
    occ = { y, m: o.m, d: clampDay(y, o.m, o.d) };
  }
  return { key: `${occ.y}-${String(occ.m).padStart(2, "0")}-${String(occ.d).padStart(2, "0")}`, until: dayNum(occ) - dayNum(today), years: occ.y - o.y, occ };
}

const MONTHS_ES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

function specialMessages(row, n, names) {
  const when = `el ${n.occ.d} de ${MONTHS_ES[n.occ.m - 1]}`;
  const yrs = n.years;
  if (row.kind === "together") {
    if (yrs < 1) return null;
    if (n.until === 7) return { all: ["Su aniversario es en una semana", `${when[0].toUpperCase() + when.slice(1)} cumplen ${plural(yrs, "año", "años")} juntos. Vayan planeando algo especial.`] };
    if (n.until === 1) return { all: ["Mañana es su aniversario", `Mañana cumplen ${plural(yrs, "año", "años")} juntos.`] };
    if (n.until === 0) return { all: ["¡Feliz aniversario!", `Hoy cumplen ${plural(yrs, "año", "años")} juntos.`] };
    return null;
  }
  if (row.kind === "birthday") {
    const owner = row.person && names.has(row.person) ? row.person : null;
    const who = owner ? names.get(owner) || "tu pareja" : row.title || "alguien especial";
    const age = yrs > 0 && yrs < 120 ? ` Cumple ${yrs}.` : "";
    const others = {
      7: [`Se acerca el cumpleaños de ${who}`, `Es ${when}. Todavía hay tiempo para preparar una sorpresa.`],
      1: [`Mañana es el cumpleaños de ${who}`, `No se te olvide.${age}`],
      0: [`Hoy es el cumpleaños de ${who}`, `Que se sienta especial hoy.${age}`]
    }[n.until];
    if (!others) return null;
    const res = { others, owner };
    if (owner && n.until === 0) res.self = ["¡Feliz cumpleaños!", "Que tengas un día precioso."];
    return res;
  }
  const t = row.title || "Fecha especial";
  const extra = yrs > 0 ? ` Se ${yrs === 1 ? "cumple" : "cumplen"} ${plural(yrs, "año", "años")}.` : "";
  if (n.until === 7) return { all: [`${t} es en una semana`, `Es ${when}.${extra}`] };
  if (n.until === 1) return { all: [`Mañana: ${t}`, `Ya casi.${extra}`] };
  if (n.until === 0) return { all: [`Hoy: ${t}`, `Hoy es el día.${extra}`] };
  return null;
}

async function specialDays(coupleId, list, today) {
  const { data: rows, error } = await supabase.from("special_days").select("id, kind, title, person, day, last_notice").eq("couple_id", coupleId);
  if (error || !rows || !rows.length) return;
  const names = new Map(list.map((d) => [d.id, d.name || null]));
  for (const row of rows) {
    const n = nextOcc(row.day, today);
    if (!n) continue;
    let msg = null;
    let key = `${n.key}:${n.until}`;
    if ([0, 1, 7].includes(n.until)) msg = specialMessages(row, n, names);
    if (!msg && row.kind === "together") {
      const s = ymd(row.day);
      const months = (today.y - s.y) * 12 + (today.m - s.m);
      if (months > 0 && months % 12 !== 0 && today.d === clampDay(today.y, today.m, s.d)) {
        key = `${today.day}:m`;
        msg = { all: ["Feliz mesiversario", `Hoy cumplen ${plural(months, "mes", "meses")} juntos.`] };
      }
    }
    if (!msg || row.last_notice === key) continue;
    await supabase.from("special_days").update({ last_notice: key }).eq("id", row.id);
    for (const d of list) {
      let pair = msg.all;
      if (!pair) pair = d.id === msg.owner ? msg.self : msg.others;
      if (!pair) continue;
      await sendSub(d.id, d.push_subscription, pair[0], pair[1], "./?days=1", `np-day-${row.id}`);
    }
  }
}

async function capsulesTick(coupleId, list, today, tz) {
  const { data: rows, error } = await supabase
    .from("capsules")
    .select("id, title, created_by, open_at, announced, notified, created_at")
    .eq("couple_id", coupleId)
    .or("announced.eq.false,notified.eq.false");
  if (error || !rows || !rows.length) return;
  const now = Date.now();
  for (const c of rows) {
    const openMs = new Date(c.open_at).getTime();
    if (!c.announced && now - new Date(c.created_at).getTime() > 60 * 1000) {
      await supabase.from("capsules").update({ announced: true }).eq("id", c.id);
      if (openMs > now) {
        const when = localParts(tz, new Date(c.open_at));
        const author = list.find((d) => d.id === c.created_by);
        const who = (author && author.name) || "Tu pareja";
        for (const d of list) {
          if (d.id === c.created_by) continue;
          await sendSub(d.id, d.push_subscription, "Cápsula del tiempo sellada", `${who} selló “${c.title}”. Se abre el ${when.d} de ${MONTHS_ES[when.m - 1]} de ${when.y}.`, "./?capsule=" + c.id, "np-cap-" + c.id);
        }
      }
    }
    if (!c.notified && openMs <= now && (today.minutes >= 8 * 60 || now - openMs > 86400000)) {
      await supabase.from("capsules").update({ notified: true, announced: true }).eq("id", c.id);
      for (const d of list) {
        await sendSub(d.id, d.push_subscription, "¡Ya pueden abrir su cápsula!", `“${c.title}” estaba esperando este día. Ábranla juntos.`, "./?capsule=" + c.id, "np-cap-" + c.id);
      }
    }
  }
}

async function tick() {
  const { data: devices } = await supabase
    .from("devices")
    .select("*");
  const byCouple = new Map();
  for (const d of devices || []) {
    if (!byCouple.has(d.couple_id)) byCouple.set(d.couple_id, []);
    byCouple.get(d.couple_id).push(d);
  }

  for (const [coupleId, list] of byCouple) {
    for (const d of list) {
      if (!d.push_subscription) continue;
      const partner = list.find((x) => x.id !== d.id);
      const partnerName = (partner && partner.name) || "tu pareja";
      const now = localParts(d.tz);

      if (d.morning_at && d.last_morning !== now.day && inWindow(now.minutes, d.morning_at)) {
        await supabase.from("devices").update({ last_morning: now.day }).eq("id", d.id);
        await sendSub(
          d.id,
          d.push_subscription,
          "Buenos días",
          `Dale los buenos días a ${partnerName}. Un mensajito y empiezan el día juntos.`,
          "./?greet=morning",
          "np-greet"
        );
      }

      if (d.night_at && d.last_night !== now.day && inWindow(now.minutes, d.night_at)) {
        await supabase.from("devices").update({ last_night: now.day }).eq("id", d.id);
        const { data: sent } = await supabase
          .from("streak_days")
          .select("day")
          .eq("couple_id", coupleId)
          .eq("day", now.day)
          .eq("device_id", d.id)
          .maybeSingle();
        const pet = await petHungry(coupleId, d.id, now.day);
        const petLine = pet ? ` ${pet} todavía no come de tu parte.` : "";
        const body = sent
          ? `Dale las buenas noches a ${partnerName} antes de dormir.${petLine}`
          : `Dale las buenas noches a ${partnerName}. Todavía no mandas tu chispa de hoy, no pierdan su racha.${petLine}`;
        await sendSub(d.id, d.push_subscription, "Buenas noches", body, "./?greet=night", "np-greet");
      }
    }

    for (const d of list) {
      try {
        await petReminder(coupleId, d, list);
      } catch (e) {
        console.error("pet", d.id, e);
      }
    }

    const tz = (list.find((x) => x.tz) || {}).tz || DEFAULT_TZ;
    const today = localParts(tz);
    if (today.minutes >= 9 * 60) {
      try {
        await specialDays(coupleId, list, today);
      } catch (e) {
        console.error("special days", coupleId, e);
      }
    }
    try {
      await capsulesTick(coupleId, list, today, tz);
    } catch (e) {
      console.error("capsules", coupleId, e);
    }
    if (today.minutes < 10 * 60) continue;
    const { data: couple } = await supabase.from("couples").select("last_onthisday").eq("id", coupleId).maybeSingle();
    if (!couple || couple.last_onthisday === today.day) continue;
    await supabase.from("couples").update({ last_onthisday: today.day }).eq("id", coupleId);
    const { data: memories } = await supabase
      .from("memories")
      .select("id, place_name, created_at")
      .eq("couple_id", coupleId);
    const hits = (memories || [])
      .map((m) => ({ m, a: anniversary(m.created_at, tz, today) }))
      .filter((x) => x.a)
      .sort((a, b) => b.a.months - a.a.months);
    if (!hits.length) continue;
    const { m, a } = hits[0];
    const body = m.place_name
      ? `${a.label} estuvieron en ${m.place_name}. Toca para volver ahí.`
      : `${a.label} guardaron un recuerdo. Toca para verlo.`;
    for (const d of list) {
      await sendSub(d.id, d.push_subscription, "Un día como hoy", body, `./?memory=${m.id}&otd=1`, "np-otd");
    }
  }
}

const PET_REMIND_AT = 18 * 60;

async function petHungry(coupleId, deviceId, day) {
  const { data: pet, error } = await supabase.from("pets").select("name").eq("couple_id", coupleId).maybeSingle();
  if (error || !pet) return null;
  const { data: fed } = await supabase
    .from("pet_care")
    .select("day")
    .eq("couple_id", coupleId)
    .eq("device_id", deviceId)
    .eq("day", day)
    .eq("kind", "feed")
    .maybeSingle();
  return fed ? null : pet.name || "Su mascota";
}

async function petReminder(coupleId, d, list) {
  if (!d.push_subscription || !("last_pet" in d)) return;
  const now = localParts(d.tz);
  if (d.last_pet === now.day || now.minutes < PET_REMIND_AT || now.minutes > 22 * 60) return;
  if (d.night_at && (toMinutes(d.night_at) ?? 0) >= PET_REMIND_AT) return;
  const name = await petHungry(coupleId, d.id, now.day);
  await supabase.from("devices").update({ last_pet: now.day }).eq("id", d.id);
  if (!name) return;
  const partner = list.find((x) => x.id !== d.id);
  const { data: partnerFed } = partner
    ? await supabase.from("pet_care").select("day").eq("couple_id", coupleId).eq("device_id", partner.id).eq("day", now.day).eq("kind", "feed").maybeSingle()
    : { data: null };
  const body = partnerFed
    ? `${partner.name || "Tu pareja"} ya le dio de comer a ${name}. Falta tu parte para que esté feliz.`
    : `${name} tiene hambre. Dale de comer para que siga feliz y crezca.`;
  await sendSub(d.id, d.push_subscription, `${name} te extraña`, body, "./?pet=1", "np-pet");
}

async function petPush(deviceId) {
  if (!UUID_RE.test(String(deviceId || ""))) return;
  const { data: d } = await supabase.from("devices").select("id, couple_id, name").eq("id", deviceId).maybeSingle();
  if (!d) return;
  const since = new Date(Date.now() - FRESH_MS).toISOString();
  const { data: rows } = await supabase
    .from("pet_care")
    .select("day, kind, created_at")
    .eq("device_id", d.id)
    .eq("kind", "feed")
    .is("pushed_at", null)
    .gt("created_at", since);
  const row = (rows || [])[0];
  if (!row) return;
  const { data: claimed } = await supabase
    .from("pet_care")
    .update({ pushed_at: new Date().toISOString() })
    .eq("couple_id", d.couple_id)
    .eq("device_id", d.id)
    .eq("day", row.day)
    .eq("kind", "feed")
    .is("pushed_at", null)
    .select("day");
  if (!claimed || !claimed.length) return;
  const { data: pet } = await supabase.from("pets").select("name").eq("couple_id", d.couple_id).maybeSingle();
  const petName = (pet && pet.name) || "su mascota";
  const { data: others } = await supabase.from("pet_care").select("device_id").eq("couple_id", d.couple_id).eq("day", row.day).eq("kind", "feed").neq("device_id", d.id);
  const who = d.name || "Tu pareja";
  if (others && others.length) {
    await sendToOthers(d.couple_id, d.id, `${petName} está feliz`, `${who} también le dio de comer. Hoy lo cuidaron los dos.`, "./?pet=1", "np-pet");
  } else {
    await sendToOthers(d.couple_id, d.id, `${petName} ya comió`, `${who} le dio de comer a ${petName}. Falta tu parte para que esté feliz.`, "./?pet=1", "np-pet");
  }
}

const STICKER_NAMES: Record<string, string> = {
  corazon: "un corazón con listón", rosa: "una rosa", carta: "una carta de amor", regalo: "una caja de regalo",
  pastel: "un pastel", ramo: "un ramo de flores", champana: "una champaña", anillo: "un anillo",
  diamante: "un diamante", osito: "un osito de peluche", pato: "un patito de peluche", conejo: "una conejita de peluche",
  helado: "un helado", palomitas: "unas palomitas", taza: "un café", pizza: "una pizza", tacos: "unos tacos", sushi: "un sushi",
  globos: "unos globos", boleto: "un boleto de cine", lunita: "una luna", fuegos: "unos fuegos artificiales", avion: "un avión",
  estrella: "una estrella fugaz", gatito: "un gatito de peluche", perrito: "un perrito de peluche",
  panda: "un osito panda de peluche", zorrito: "un zorrito de peluche"
};

async function giftPush(giftId) {
  if (!UUID_RE.test(String(giftId || ""))) return;
  const since = new Date(Date.now() - FRESH_MS).toISOString();
  const { data: claimed } = await supabase
    .from("gifts")
    .update({ pushed_at: new Date().toISOString() })
    .eq("id", giftId)
    .in("source", ["box", "send", "admin"])
    .is("pushed_at", null)
    .gt("created_at", since)
    .select("id, from_device, to_device, note, source, lat");
  const g = (claimed || [])[0];
  if (!g) return;
  if (g.source === "admin") {
    const body = g.note ? `Nuestro Mapa les mandó un regalo: "${String(g.note).slice(0, 80)}"` : "Nuestro Mapa les mandó un regalo especial. Ábrelo para ver qué es.";
    await sendTo(g.to_device, "Te llegó un regalo", body, "./?gifts=1", "np-gift");
    return;
  }
  let who = "Tu pareja";
  if (g.from_device) {
    const { data: d } = await supabase.from("devices").select("name").eq("id", g.from_device).maybeSingle();
    if (d && d.name) who = d.name;
  }
  const where = g.lat != null ? " Te lo dejó en un lugar del mapa." : "";
  const body = g.note ? `${who} te envió un regalo: "${String(g.note).slice(0, 80)}"${where}` : `${who} te envió un regalo.${where || " Ábrelo para ver qué es."}`;
  await sendTo(g.to_device, "Te llegó un regalo", body, g.lat != null ? `./?gift=${g.id}` : "./?gifts=1", "np-gift");
}

const DL_FRESH_MS = 6 * 3600 * 1000;

async function downloadPush(deviceId) {
  if (!UUID_RE.test(String(deviceId || ""))) return;
  const { data: d, error } = await supabase
    .from("devices")
    .select("id, couple_id, name, dl_request_at, dl_answer, dl_answer_at, dl_pushed_at")
    .eq("id", deviceId)
    .maybeSingle();
  if (error || !d) return;
  const t = (v) => (v ? new Date(v).getTime() || 0 : 0);
  const pushed = t(d.dl_pushed_at);
  const asked = t(d.dl_request_at);
  const answered = t(d.dl_answer_at);
  const now = Date.now();
  if (asked && asked > pushed && now - asked < DL_FRESH_MS) {
    await supabase.from("devices").update({ dl_pushed_at: new Date().toISOString() }).eq("id", d.id);
    const name = d.name || "Tu pareja";
    await sendToOthers(d.couple_id, d.id, "Permiso para descargar", `${name} quiere descargar fotos y videos de su mapa. Toca para responder.`, "./?downloads=1", "np-dl");
    return;
  }
  if (answered && answered > pushed && now - answered < DL_FRESH_MS && (d.dl_answer === "yes" || d.dl_answer === "no")) {
    await supabase.from("devices").update({ dl_pushed_at: new Date().toISOString() }).eq("id", d.id);
    const yes = d.dl_answer === "yes";
    await sendTo(d.id, yes ? "Ya puedes descargar" : "Descarga no permitida", yes ? "Tu pareja aceptó: ya puedes descargar fotos y videos." : "Tu pareja prefirió no permitir la descarga.", "./?downloads=1", "np-dl");
  }
}

async function downloadsTick() {
  const since = new Date(Date.now() - DL_FRESH_MS).toISOString();
  const { data, error } = await supabase
    .from("devices")
    .select("id")
    .or(`dl_request_at.gt.${since},dl_answer_at.gt.${since}`);
  if (error) return;
  for (const d of data || []) {
    try {
      await downloadPush(d.id);
    } catch (e) {
      console.error("downloads", d.id, e);
    }
  }
}

const WATCHED = ["missions", "memories", "dates", "snaps"];
const FRESH_MS = 10 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function verifiedRecord(table, type, record) {
  if (!WATCHED.includes(table) || !record || !UUID_RE.test(String(record.id || ""))) return null;
  const { data, error } = await supabase.from(table).select("*").eq("id", record.id).maybeSingle();
  if (error || !data) return null;
  if (data.couple_id !== record.couple_id) return null;
  if (type === "INSERT") {
    const created = new Date(data.created_at).getTime();
    if (!created || Date.now() - created > FRESH_MS) return null;
  }
  if (type === "UPDATE") {
    if ("status" in record && data.status !== record.status) return null;
    if (table === "missions" && data.status === "completed" && data.completed_at) {
      const done = new Date(data.completed_at).getTime();
      if (done && Date.now() - done > FRESH_MS) return null;
    }
  }
  return data;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  let payload = {};
  try {
    payload = await req.json();
  } catch (e) {
    return new Response("bad request", { status: 400 });
  }
  const table = payload.table;
  const type = payload.type;
  let record = payload.record;
  const old = payload.old_record;

  if (table) {
    record = await verifiedRecord(table, type, record);
    if (!record) return new Response("ignored");
  } else if (type !== "tick" && type !== "download" && type !== "pet" && type !== "gift") {
    return new Response("ignored");
  }

  try {
    if (type === "tick" && !table) {
      await tick();
      await downloadsTick();
    } else if (type === "download" && !table) {
      await downloadPush(payload.device);
    } else if (type === "pet" && !table) {
      await petPush(payload.device);
    } else if (type === "gift" && !table) {
      await giftPush(payload.gift);
    } else if (table === "missions" && type === "INSERT") {
      const body = record.note ? `${record.title} — ${record.note}` : record.title;
      await sendTo(record.assigned_to, "Nueva misión", body, `./?mission=${record.id}`);
    } else if (table === "missions" && type === "UPDATE") {
      const url = `./?mission=${record.id}`;
      if (record.status === "review" && old?.status !== "review") {
        await sendTo(record.requested_by, "Misión por confirmar", `Tu pareja dice que ya completó: ${record.title}. Confírmalo.`, url);
      } else if (record.status === "completed" && old?.status === "review") {
        await sendTo(record.assigned_to, "Misión confirmada", `Tu pareja confirmó: ${record.title}. Ganaron puntos de amor.`, url);
      } else if (record.status === "completed" && old?.status !== "completed") {
        await sendTo(record.requested_by, "Misión completada", record.title, url);
      } else if (record.status === "pending" && old?.status === "review") {
        await sendTo(record.assigned_to, "Todavía falta", `Tu pareja dice que aún no está lista: ${record.title}`, url);
      }
    } else if (table === "memories" && type === "INSERT") {
      await sendToOthers(
        record.couple_id,
        record.author_device,
        "Nuevo recuerdo",
        record.note ? record.note.slice(0, 80) : "Se guardó un recuerdo en el mapa",
        `./?memory=${record.id}`
      );
    } else if (table === "dates" && type === "INSERT") {
      const body = record.place_name ? `${record.title} en ${record.place_name}` : record.title;
      await sendToOthers(record.couple_id, record.created_by, "Te invitaron a una cita", body, `./?date=${record.id}`);
    } else if (table === "dates" && type === "UPDATE" && old?.status !== record.status) {
      if (record.status === "accepted") {
        await sendTo(record.created_by, "Tu pareja aceptó la cita", record.title, `./?date=${record.id}`);
      } else if (record.status === "declined") {
        await sendTo(record.created_by, "Tu pareja no puede ir a la cita", record.title, `./?date=${record.id}`);
      }
    } else if (table === "snaps" && type === "INSERT") {
      let title = "Nuevo mensaje";
      let body = String(record.body || "").slice(0, 120);
      if (record.kind === "photo") {
        title = "Nueva instantánea";
        body = "Tu pareja te envió una instantánea. Ábrela antes de que desaparezca.";
      } else if (record.kind === "voice") {
        title = "Nota de voz";
        body = "Tu pareja te mandó una nota de voz. Toca para escucharla.";
      } else if (record.kind === "sticker") {
        title = "Nuevo sticker";
        body = `Tu pareja te mandó ${STICKER_NAMES[record.body] || "un sticker"}.`;
      }
      await sendToOthers(record.couple_id, record.sender, title, body, "./?streak=1");
    }
    return new Response("ok");
  } catch (err) {
    console.error(err);
    return new Response("error", { status: 500 });
  }
});
