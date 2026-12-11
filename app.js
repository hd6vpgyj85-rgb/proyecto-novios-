import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cfg = window.NP_CONFIG;
const supabase = createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

const auth = { ready: null, token: null };

if (supabase.auth && supabase.auth.onAuthStateChange) {
  supabase.auth.onAuthStateChange((_event, session) => {
    auth.token = session ? session.access_token : null;
  });
}

function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(true);
  if (loadTurnstile.p) return loadTurnstile.p;
  loadTurnstile.p = new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = () => resolve(!!window.turnstile);
    s.onerror = () => {
      loadTurnstile.p = null;
      resolve(false);
    };
    document.head.appendChild(s);
  });
  return loadTurnstile.p;
}

async function captchaToken() {
  const key = cfg.TURNSTILE_SITE_KEY;
  if (!key) return null;
  if (!(await loadTurnstile())) return null;
  let box = document.getElementById("captcha-box");
  if (!box) {
    box = document.createElement("div");
    box.id = "captcha-box";
    document.body.appendChild(box);
  }
  return new Promise((resolve) => {
    let id = null;
    let settled = false;
    const done = (token) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      box.classList.remove("show");
      setTimeout(() => {
        try {
          if (id !== null) window.turnstile.remove(id);
        } catch (e) {}
      }, 0);
      resolve(token || null);
    };
    const timer = setTimeout(() => done(null), 45000);
    try {
      id = window.turnstile.render(box, {
        sitekey: key,
        theme: "dark",
        language: "es",
        appearance: "interaction-only",
        callback: (t) => done(t),
        "error-callback": () => done(null),
        "expired-callback": () => done(null),
        "timeout-callback": () => done(null),
        "before-interactive-callback": () => box.classList.add("show")
      });
    } catch (e) {
      done(null);
    }
  });
}

function ensureSession() {
  if (auth.ready) return auth.ready;
  auth.ready = (async () => {
    if (!supabase.auth) return false;
    try {
      const { data } = await supabase.auth.getSession();
      let session = data && data.session;
      if (!session) {
        const token = await captchaToken();
        const res = await supabase.auth.signInAnonymously(token ? { options: { captchaToken: token } } : undefined);
        session = res && res.data && res.data.session;
      }
      auth.token = session ? session.access_token : null;
      return !!session;
    } catch (e) {
      return false;
    }
  })();
  auth.ready.then((ok) => {
    if (!ok) auth.ready = null;
  });
  return auth.ready;
}

function rpcMissing(err) {
  if (!err) return false;
  const msg = String(err.message || "");
  return err.code === "PGRST202" || err.code === "42883" || /could not find the function/i.test(msg);
}

async function rpc(name, args) {
  if (typeof supabase.rpc !== "function") return { data: null, error: { code: "PGRST202" } };
  try {
    return await supabase.rpc(name, args);
  } catch (e) {
    return { data: null, error: e };
  }
}

async function claimDevice(deviceId) {
  if (!deviceId || !(await ensureSession())) return "skip";
  const { data, error } = await rpc("claim_device", { p_device: deviceId });
  if (error) return "skip";
  return data;
}

const LS = {
  deviceId: "np_device_id",
  coupleId: "np_couple_id",
  role: "np_role",
  name: "np_name",
  code: "np_couple_code"
};

const state = {
  deviceId: null,
  coupleId: null,
  role: null,
  partnerId: null,
  partnerName: null,
  map: null,
  markers: {},
  missionsById: {},
  memoriesById: {},
  datesById: {},
  wishesById: {},
  couple: null,
  me: null,
  snapsById: {},
  streakDays: new Map(),
  streak: null,
  myLatLng: null,
  playerMarker: null,
  centeredOnce: false,
  routeTarget: null,
  routeMode: "car",
  routeAnim: null,
  routeToken: 0
};

const LOC_KEY = "np_share_loc";
const LOC_LIVE_MS = 3 * 60 * 1000;
const LOC_HIDE_MS = 12 * 60 * 60 * 1000;
const loc = { sharing: localStorage.getItem(LOC_KEY) === "1", lastSent: 0, lastLL: null, sending: false, partner: null, wasVisible: false, marker: null, anim: 0, warned: false, timer: null };

const ICONS = {
  heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  key: '<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  sliders: '<path d="M21 4h-7"/><path d="M10 4H3"/><path d="M21 12h-9"/><path d="M8 12H3"/><path d="M21 20h-5"/><path d="M12 20H3"/><path d="M14 2v4"/><path d="M8 10v4"/><path d="M16 18v4"/>',
  locate: '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
  letter: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
  pin: '<path d="M20 10c0 4.99-5.54 10.19-7.4 11.8a1 1 0 0 1-1.2 0C9.54 20.19 4 14.99 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  coffee: '<path d="M10 2v2"/><path d="M14 2v2"/><path d="M6 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/>',
  drink: '<path d="m6 8 1.75 12.28a2 2 0 0 0 2 1.72h4.54a2 2 0 0 0 2-1.72L18 8"/><path d="M5 8h14"/><path d="M7 15a6.47 6.47 0 0 1 5 0 6.47 6.47 0 0 0 5 0"/><path d="m12 8 1-6h2"/>',
  bag: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
  sticker: '<path d="M15.5 3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h14a2 2 0 0 0 2-2V8.5L15.5 3Z"/><path d="M15 3v4a2 2 0 0 0 2 2h4"/><path d="M8 13h.01"/><path d="M16 13h.01"/><path d="M10 16s.8 1 2 1c1.3 0 2-1 2-1"/>',
  box: '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12"/><path d="m3.3 7 7.7 4.73a2 2 0 0 0 2 0L20.7 7"/><path d="m7.5 4.27 9 5.15"/>',
  sparkles: '<path d="M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.14-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0L14.06 8.5a2 2 0 0 0 1.44 1.44l6.14 1.58a.5.5 0 0 1 0 .96l-6.14 1.58a2 2 0 0 0-1.44 1.44l-1.58 6.14a.5.5 0 0 1-.96 0z"/>',
  star: '<path d="M11.53 2.3a.53.53 0 0 1 .94 0l2.31 4.68a2.12 2.12 0 0 0 1.6 1.16l5.16.76a.53.53 0 0 1 .3.9l-3.74 3.64a2.12 2.12 0 0 0-.61 1.88l.88 5.14a.53.53 0 0 1-.77.56l-4.62-2.43a2.12 2.12 0 0 0-1.97 0L6.4 21.01a.53.53 0 0 1-.77-.56l.88-5.14a2.12 2.12 0 0 0-.61-1.88L2.16 9.8a.53.53 0 0 1 .3-.91l5.16-.75a2.12 2.12 0 0 0 1.6-1.16z"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  checkCircle: '<path d="M21.8 10A10 10 0 1 1 17 3.34"/><path d="m9 11 3 3L22 4"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  route: '<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>',
  navigate: '<polygon points="12 2 19 21 12 17 5 21 12 2"/>',
  bell: '<path d="M10.27 21a2 2 0 0 0 3.46 0"/><path d="M3.26 15.33A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.67C19.41 13.96 18 12.5 18 8A6 6 0 0 0 6 8c0 4.5-1.41 5.96-2.74 7.33"/>',
  unlink: '<path d="m18.84 12.25 1.72-1.71h-.02a5 5 0 0 0-.12-7.07 5 5 0 0 0-6.95 0l-1.72 1.71"/><path d="m5.17 11.75-1.71 1.71a5 5 0 0 0 .12 7.07 5 5 0 0 0 6.95 0l1.71-1.71"/><path d="M8 2v3"/><path d="M2 8h3"/><path d="M16 22v-3"/><path d="M22 16h-3"/>',
  heartCrack: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/><path d="m12 13-1-1 2-2-3-3 2-2"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  user: '<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>',
  people: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  hash: '<path d="M4 9h16"/><path d="M4 15h16"/><path d="M10 3 8 21"/><path d="M16 3l-2 18"/>',
  alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  car: '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
  utensils: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  iceCream: '<path d="m7 11 4.08 10.35a1 1 0 0 0 1.84 0L17 11"/><path d="M17 7A5 5 0 0 0 7 7"/><path d="M17 7a2 2 0 0 1 0 4H7a2 2 0 0 1 0-4"/>',
  cart: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
  tree: '<path d="M8 19a4 4 0 0 1-2.24-7.32A3.5 3.5 0 0 1 9 6.03V6a3 3 0 1 1 6 0v.04a3.5 3.5 0 0 1 3.24 5.65A4 4 0 0 1 16 19Z"/><path d="M12 19v3"/>',
  film: '<path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z"/><path d="m6.2 5.3 3.1 3.9"/><path d="m12.4 3.4 3.1 4"/><path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  landmark: '<path d="M3 22h18"/><path d="M6 18v-7"/><path d="M10 18v-7"/><path d="M14 18v-7"/><path d="M18 18v-7"/><path d="M12 2 20 7H4z"/>',
  bed: '<path d="M2 4v16"/><path d="M2 8h18a2 2 0 0 1 2 2v10"/><path d="M2 17h20"/><path d="M6 8v9"/>',
  trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.25 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
  store: '<path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/><path d="M2 7h20"/><path d="M22 7v3a2 2 0 0 1-2 2 2.7 2.7 0 0 1-4 0 2.7 2.7 0 0 1-4 0 2.7 2.7 0 0 1-4 0 2.7 2.7 0 0 1-4 0 2 2 0 0 1-2-2V7"/>',
  calendar: '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>',
  calendarHeart: '<path d="M3 10h18V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h7"/><path d="M8 2v4"/><path d="M16 2v4"/><path d="M21.29 14.7a2.43 2.43 0 0 0-2.65-.52c-.3.12-.57.3-.8.53l-.34.34-.35-.34a2.43 2.43 0 0 0-2.65-.53c-.3.12-.56.3-.79.53-.95.94-1 2.53.2 3.74L17.5 22l3.6-3.55c1.2-1.21 1.14-2.8.19-3.74Z"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  expand: '<path d="m21 21-6-6m6 6v-4.8m0 4.8h-4.8"/><path d="M3 16.2V21m0 0h4.8M3 21l6-6"/><path d="M21 7.8V3m0 0h-4.8M21 3l-6 6"/><path d="M3 7.8V3m0 0h4.8M3 3l6 6"/>',
  xCircle: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
  flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  send: '<path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/>',
  messageHeart: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/><path d="M15.8 9.2a2.5 2.5 0 0 0-3.5 0l-.3.4-.35-.3a2.42 2.42 0 1 0-3.2 3.6l3.6 3.5 3.6-3.5c1.2-1.2 1.1-2.7.2-3.7"/>',
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
  trophyMini: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
  walk: '<circle cx="13" cy="4" r="2"/><path d="m9 20 3-6 3 3v4"/><path d="m6 8 4-2 3 3 3 1"/><path d="m10 6-1.5 7L12 14"/>',
  layoutGrid: '<rect width="7" height="7" x="3" y="3" rx="1.5"/><rect width="7" height="7" x="14" y="3" rx="1.5"/><rect width="7" height="7" x="14" y="14" rx="1.5"/><rect width="7" height="7" x="3" y="14" rx="1.5"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  award: '<path d="m15.477 12.89 1.515 8.526a.5.5 0 0 1-.81.47l-3.58-2.687a1 1 0 0 0-1.197 0l-3.586 2.686a.5.5 0 0 1-.81-.469l1.514-8.526"/><circle cx="12" cy="8" r="6"/>',
  dice: '<rect width="18" height="18" x="3" y="3" rx="3"/><path d="M16 8h.01"/><path d="M8 8h.01"/><path d="M8 16h.01"/><path d="M16 16h.01"/><path d="M12 12h.01"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>',
  play: '<path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5Z"/>',
  pause: '<rect x="14" y="4" width="4.5" height="16" rx="1.2"/><rect x="5.5" y="4" width="4.5" height="16" rx="1.2"/>',
  stop: '<rect width="13" height="13" x="5.5" y="5.5" rx="2.5"/>',
  compass: '<path d="m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z"/><circle cx="12" cy="12" r="10"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  lock: '<rect width="16" height="11" x="4" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  map: '<path d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z"/><path d="M15 5.764v15"/><path d="M9 3.236v15"/>',
  arrowDown: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  cloudOff: '<path d="m2 2 20 20"/><path d="M5.78 5.78A7 7 0 0 0 9 19h8.5a4.5 4.5 0 0 0 1.31-.19"/><path d="M21.53 16.5A4.5 4.5 0 0 0 17.5 10h-1.79A7 7 0 0 0 10 5.07"/>',
  scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><path d="M9 9h.01"/><path d="M15 9h.01"/>',
  backspace: '<path d="M10 5a2 2 0 0 0-1.34.52l-6.33 5.74a1 1 0 0 0 0 1.48l6.33 5.74A2 2 0 0 0 10 19h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2z"/><path d="m12 9 6 6"/><path d="m18 9-6 6"/>',
  rotate: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  book: '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
  chevronLeft: '<path d="m15 18-6-6 6-6"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  pencil: '<path d="M21.17 6.81a1 1 0 0 0-3.98-3.98L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z"/><path d="m15 5 4 4"/>',
  bucket: '<path d="m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11Z"/><path d="m5 2 5 5"/><path d="M2 13h15"/><path d="M22 20a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4Z"/>',
  minus: '<path d="M5 12h14"/>',
  brush: '<path d="m9.06 11.9 8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08"/><path d="M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z"/>',
  eraser: '<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/>',
  cake: '<path d="M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8"/><path d="M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1"/><path d="M2 21h20"/><path d="M7 8v3"/><path d="M12 8v3"/><path d="M17 8v3"/><path d="M7 4h.01"/><path d="M12 4h.01"/><path d="M17 4h.01"/>'
};

function icon(name, fill = false) {
  return `<svg class="i${fill ? " i-fill" : ""}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ""}</svg>`;
}

function hydrateIcons(root = document) {
  root.querySelectorAll("[data-icon]").forEach((el) => {
    el.innerHTML = icon(el.dataset.icon, el.dataset.fill === "1");
    el.removeAttribute("data-icon");
  });
}

function setBtn(btn, iconName, text) {
  btn.innerHTML = `${iconName ? icon(iconName) : ""}<span>${text}</span>`;
}

function spinner() {
  return `<span class="spinner">${icon("heart", true)}</span>`;
}

function uid() {
  return crypto.randomUUID();
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const PALETTE = ["#3B146B", "#7B208F", "#C9349B", "#F36A78", "#F87572", "#FF9B55", "#FFB458"];

function toast(msg, iconName = "heart", ms = 2800) {
  const el = document.getElementById("toast");
  el.onclick = null;
  el.innerHTML = `${icon(iconName, iconName === "heart")}<span>${escapeHtml(msg)}</span>`;
  el.classList.remove("hidden", "toast-in", "toast-out");
  void el.offsetWidth;
  el.classList.add("toast-in");
  clearTimeout(toast._t);
  clearTimeout(toast._h);
  toast._t = setTimeout(() => {
    el.classList.remove("toast-in");
    el.classList.add("toast-out");
    toast._h = setTimeout(() => el.classList.add("hidden"), 300);
  }, ms);
}

function vibrate(pattern) {
  if (navigator.vibrate) navigator.vibrate(pattern);
}

function heartBurst(x = innerWidth / 2, y = innerHeight / 2, count = 16) {
  for (let i = 0; i < count; i++) {
    const el = document.createElement("span");
    el.className = "burst-heart";
    el.innerHTML = i % 4 === 3 ? icon("sparkles", true) : icon("heart", true);
    const angle = (Math.PI * 2 * i) / count + Math.random() * 0.4;
    const dist = 80 + Math.random() * 90;
    const size = 14 + Math.random() * 14;
    el.style.width = el.style.height = size + "px";
    el.style.left = x + "px";
    el.style.top = y + "px";
    el.style.color = PALETTE[2 + (i % 5)];
    el.style.setProperty("--dx", Math.cos(angle) * dist + "px");
    el.style.setProperty("--dy", Math.sin(angle) * dist - 40 + "px");
    el.style.setProperty("--rot", (Math.random() * 80 - 40) + "deg");
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1200);
  }
}

function confetti(count = 70) {
  for (let i = 0; i < count; i++) {
    const el = document.createElement("span");
    el.className = "confetti";
    el.style.left = Math.random() * 100 + "vw";
    el.style.background = PALETTE[1 + Math.floor(Math.random() * 6)];
    el.style.animationDuration = 1.8 + Math.random() * 1.6 + "s";
    el.style.animationDelay = Math.random() * 0.4 + "s";
    el.style.setProperty("--dx", (Math.random() * 160 - 80) + "px");
    el.style.setProperty("--rot", Math.random() * 900 + "deg");
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 4000);
  }
}

function edgeFlash() {
  const el = document.createElement("div");
  el.className = "edge-flash";
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1700);
}

function splitLetters(el) {
  const text = el.textContent;
  el.innerHTML = [...text].map((ch, i) => ch === " " ? " " : `<span class="letter" style="--i:${i}">${ch}</span>`).join("");
}

function spawnFloatingHearts() {
  const layer = document.getElementById("hearts-layer");
  for (let i = 0; i < 16; i++) {
    const h = document.createElement("span");
    h.className = "float-heart";
    h.innerHTML = i % 3 === 2 ? icon("sparkles", true) : icon("heart", i % 2 === 0);
    const size = 12 + Math.random() * 20;
    h.style.width = h.style.height = size + "px";
    h.style.left = Math.random() * 100 + "%";
    h.style.animationDuration = 9 + Math.random() * 10 + "s";
    h.style.animationDelay = -Math.random() * 18 + "s";
    layer.appendChild(h);
  }
}

document.addEventListener("pointerdown", (e) => {
  const target = e.target.closest(".big-btn, .choice-card, .chip, .icon-btn, .fab, .map-controls button");
  if (!target) return;
  const rect = target.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height);
  const r = document.createElement("span");
  r.className = "ripple";
  r.style.width = r.style.height = size + "px";
  r.style.left = e.clientX - rect.left - size / 2 + "px";
  r.style.top = e.clientY - rect.top - size / 2 + "px";
  target.appendChild(r);
  setTimeout(() => r.remove(), 650);
});

function openSheet(innerHtml) {
  stopRecorder();
  stopVoice();
  releaseViewport();
  const old = document.getElementById("active-sheet");
  if (old) old.remove();
  const backdrop = document.createElement("div");
  backdrop.className = "sheet-backdrop";
  backdrop.id = "active-sheet";
  backdrop.innerHTML = `<div class="sheet"><div class="sheet-handle"></div><div class="sheet-body">${innerHtml}</div></div>`;
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) closeSheet();
  });
  document.body.appendChild(backdrop);
  return backdrop;
}

function closeSheet() {
  stopRecorder();
  stopVoice();
  releaseViewport();
  const existing = document.getElementById("active-sheet");
  if (!existing) return;
  existing.id = "";
  existing.classList.add("closing");
  setTimeout(() => existing.remove(), 280);
}

function releaseViewport() {
  if (state.viewportOff) {
    state.viewportOff();
    state.viewportOff = null;
  }
}

function fitSheetToViewport(backdrop) {
  const vv = window.visualViewport;
  const sheet = backdrop.querySelector(".sheet");
  if (!vv || !sheet) return;
  const fit = () => {
    backdrop.style.top = vv.offsetTop + "px";
    backdrop.style.height = vv.height + "px";
    backdrop.style.bottom = "auto";
    sheet.classList.toggle("kb", vv.height < window.innerHeight * 0.75);
    const feed = backdrop.querySelector(".chat-feed");
    if (feed && feed.dataset.stick === "1") feed.scrollTop = feed.scrollHeight;
  };
  vv.addEventListener("resize", fit);
  vv.addEventListener("scroll", fit);
  fit();
  state.viewportOff = () => {
    vv.removeEventListener("resize", fit);
    vv.removeEventListener("scroll", fit);
  };
}

function showPane(id) {
  ["pair-start", "pair-join", "pair-created"].forEach((p) => document.getElementById(p).classList.add("hidden"));
  const el = document.getElementById(id);
  el.classList.remove("hidden", "pane-in");
  void el.offsetWidth;
  el.classList.add("pane-in");
}

function formatDate(iso) {
  const d = new Date(iso);
  return d.toLocaleDateString("es-MX", { day: "numeric", month: "short" }) + " · " +
    d.toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" });
}

function formatLongDate(iso) {
  const d = new Date(iso);
  return d.toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" }) + " · " +
    d.toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });
}

function relativeTime(iso) {
  const diff = new Date(iso).getTime() - Date.now();
  const rtf = new Intl.RelativeTimeFormat("es", { numeric: "auto" });
  const abs = Math.abs(diff);
  if (abs < 3600000) return rtf.format(Math.round(diff / 60000), "minute");
  if (abs < 86400000) return rtf.format(Math.round(diff / 3600000), "hour");
  return rtf.format(Math.round(diff / 86400000), "day");
}

function dateBlock(iso, small = false) {
  const d = new Date(iso);
  const month = d.toLocaleDateString("es-MX", { month: "short" }).replace(".", "");
  const past = d.getTime() < Date.now();
  return `<div class="date-block${small ? " sm" : ""}${past && small ? " past" : ""}"><div class="m">${escapeHtml(month)}</div><div class="d">${d.getDate()}</div></div>`;
}

function mapsUrl(lat, lng) {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}

function distanceMeters(a, b) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function formatDistance(m) {
  return m >= 1000 ? (m / 1000).toFixed(1) + " km" : Math.round(m) + " m";
}

function formatDuration(sec) {
  const min = Math.max(1, Math.round(sec / 60));
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}

async function reverseGeocode(lat, lng) {
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&accept-language=es`);
    const data = await res.json();
    if (!data) return null;
    if (data.name) return data.name;
    const a = data.address || {};
    return a.amenity || a.shop || a.road || a.suburb || a.neighbourhood || a.city || null;
  } catch (e) {
    return null;
  }
}

function safeUrl(str) {
  try {
    const u = new URL(str);
    return u.protocol === "https:" || u.protocol === "http:" ? u : null;
  } catch (e) {
    return null;
  }
}

function songHtml(song) {
  const note = `<span class="note-icon">${icon("music")}</span>`;
  const u = safeUrl(song.trim());
  if (u) {
    const sp = u.hostname.includes("spotify.com") && u.pathname.match(/\/(track|album|playlist)\/([A-Za-z0-9]+)/);
    if (sp) {
      return `<iframe class="song-embed" src="https://open.spotify.com/embed/${sp[1]}/${sp[2]}" height="80" allow="encrypted-media"></iframe>`;
    }
    let yt = null;
    if (u.hostname.includes("youtu.be")) yt = u.pathname.slice(1);
    else if (u.hostname.includes("youtube.com")) yt = u.searchParams.get("v");
    if (yt && /^[A-Za-z0-9_-]{6,}$/.test(yt)) {
      return `<iframe class="song-embed" src="https://www.youtube.com/embed/${yt}" height="200" allow="encrypted-media" allowfullscreen></iframe>`;
    }
    return `<div class="song-pill">${note}<a href="${escapeHtml(u.href)}" target="_blank" rel="noopener">Escuchar la canción</a></div>`;
  }
  return `<div class="song-pill">${note}<span>${escapeHtml(song)}</span> · <a href="https://open.spotify.com/search/${encodeURIComponent(song)}" target="_blank" rel="noopener">Buscar</a></div>`;
}

function compressImage(file, maxSize = 1600, quality = 0.82) {
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      canvas.toBlob((blob) => resolve(blob || file), "image/jpeg", quality);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

const VIDEO_MAX_S = 30;
const VIDEO_DIRECT_MAX = 10 * 1048576;
const VIDEO_HARD_MAX = 45 * 1048576;
const VIDEO_LONG_SIDE = 1280;
const VIDEO_BPS = 2200000;

function videoClock(s) {
  const t = Math.max(0, Math.round(s || 0));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}

function videoMimes() {
  if (!window.MediaRecorder || typeof MediaRecorder.isTypeSupported !== "function") return [];
  if (!HTMLCanvasElement.prototype.captureStream) return [];
  const opts = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4;codecs=avc1,mp4a", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
  return opts.filter((t) => MediaRecorder.isTypeSupported(t));
}

function pickVideoMime() {
  return videoMimes()[0] || "";
}

function videoFail(reason) {
  const e = new Error("transcode");
  e.reason = reason;
  return e;
}

function videoExt(type) {
  const t = String(type || "").toLowerCase();
  if (t.includes("webm")) return "webm";
  if (t.includes("quicktime")) return "mov";
  return "mp4";
}

function loadVideoMeta(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.setAttribute("playsinline", "");
    v.preload = "auto";
    const fail = () => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      reject(new Error("video"));
    };
    const timer = setTimeout(fail, 15000);
    v.onloadedmetadata = () => {
      clearTimeout(timer);
      const duration = Number.isFinite(v.duration) ? v.duration : 0;
      if (!v.videoWidth || !v.videoHeight) {
        fail();
        return;
      }
      resolve({ file, url, el: v, duration, w: v.videoWidth, h: v.videoHeight });
    };
    v.onerror = fail;
    v.src = url;
    v.load();
  });
}

function videoFrame(meta, at, maxSide = 720) {
  return new Promise((resolve) => {
    const v = meta.el;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      v.removeEventListener("seeked", draw);
      try {
        const scale = Math.min(1, maxSide / Math.max(meta.w, meta.h));
        const c = document.createElement("canvas");
        c.width = Math.max(2, Math.round(meta.w * scale));
        c.height = Math.max(2, Math.round(meta.h * scale));
        c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
        c.toBlob((b) => resolve(b && b.size ? b : null), "image/jpeg", 0.78);
      } catch (e) {
        resolve(null);
      }
    };
    const draw = () => setTimeout(finish, 60);
    const timer = setTimeout(finish, 4000);
    v.addEventListener("seeked", draw);
    const t = Math.max(0, Math.min(at, Math.max(0, meta.duration - 0.05)));
    if (Math.abs(v.currentTime - t) < 0.01 && v.readyState >= 2) draw();
    else v.currentTime = t;
  });
}

function transcodeVideo(meta, start, len, onProgress) {
  const mimes = videoMimes();
  if (!mimes.length) return Promise.reject(videoFail("nosupport"));
  const scale = Math.min(1, VIDEO_LONG_SIDE / Math.max(meta.w, meta.h));
  const w = Math.max(2, Math.round((meta.w * scale) / 2) * 2);
  const h = Math.max(2, Math.round((meta.h * scale) / 2) * 2);
  const holder = document.createElement("div");
  holder.setAttribute("aria-hidden", "true");
  holder.style.cssText = "position:fixed;left:0;top:0;width:2px;height:2px;overflow:hidden;opacity:0.01;pointer-events:none;z-index:-1;";
  const v = document.createElement("video");
  v.playsInline = true;
  v.setAttribute("playsinline", "");
  v.setAttribute("webkit-playsinline", "");
  v.preload = "auto";
  v.style.cssText = `width:${w}px;height:${h}px;`;
  v.src = start > 0.05 ? `${meta.url}#t=${start.toFixed(2)}` : meta.url;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  holder.appendChild(v);
  holder.appendChild(canvas);
  document.body.appendChild(holder);
  let ac = null;
  let audio = [];
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    ac = new AC();
    const src = ac.createMediaElementSource(v);
    const dest = ac.createMediaStreamDestination();
    src.connect(dest);
    audio = dest.stream.getAudioTracks();
    if (ac.state === "suspended") ac.resume().catch(() => {});
  } catch (e) {
    ac = null;
    audio = [];
    v.muted = true;
  }
  let playing;
  try {
    playing = v.play();
  } catch (e) {
    playing = Promise.reject(e);
  }
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, w, h);
  return new Promise((resolve, reject) => {
    let rec = null;
    let mime = "";
    let raf = 0;
    let done = false;
    let lastT = -1;
    let lastMove = 0;
    const chunks = [];
    const cleanup = () => {
      cancelAnimationFrame(raf);
      clearTimeout(guard);
      document.removeEventListener("visibilitychange", onVis);
      v.onended = null;
      try { v.pause(); } catch (e) {}
      v.removeAttribute("src");
      try { v.load(); } catch (e) {}
      holder.remove();
      if (ac) ac.close().catch(() => {});
    };
    const finish = (err) => {
      if (done) return;
      done = true;
      const settle = () => {
        cleanup();
        if (err) {
          reject(err);
          return;
        }
        const blob = new Blob(chunks, { type: mime.split(";")[0] });
        if (!blob.size) reject(videoFail("empty"));
        else resolve(blob);
      };
      if (rec && rec.state !== "inactive") {
        rec.onstop = settle;
        try { rec.stop(); } catch (e) { settle(); }
      } else settle();
    };
    const onVis = () => {
      if (document.hidden) finish(videoFail("hidden"));
    };
    document.addEventListener("visibilitychange", onVis);
    const guard = setTimeout(() => finish(videoFail("slow")), (len * 2.5 + 20) * 1000);
    const step = () => {
      if (done) return;
      if (v.readyState >= 2) ctx.drawImage(v, 0, 0, w, h);
      const now = performance.now();
      const t = v.currentTime;
      if (t !== lastT) {
        lastT = t;
        lastMove = now;
      } else if (now - lastMove > 9000) {
        finish(videoFail("stall"));
        return;
      }
      const pos = t - start;
      if (onProgress) onProgress(Math.max(0, Math.min(1, pos / len)));
      if (pos >= len || v.ended) {
        finish(pos > 0.5 ? null : videoFail("short"));
        return;
      }
      raf = requestAnimationFrame(step);
    };
    v.onended = () => {
      if (!rec) finish(videoFail("ended"));
    };
    v.onerror = () => finish(videoFail("decode"));
    Promise.resolve(playing).then(() => {
      if (done) return;
      const stream = canvas.captureStream(30);
      audio.forEach((t) => stream.addTrack(t));
      for (const m of mimes) {
        try {
          rec = new MediaRecorder(stream, { mimeType: m, videoBitsPerSecond: VIDEO_BPS, audioBitsPerSecond: 96000 });
          mime = m;
          break;
        } catch (e) {
          rec = null;
        }
      }
      if (!rec) {
        finish(videoFail("recorder"));
        return;
      }
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size) chunks.push(e.data);
      };
      rec.onerror = () => finish(videoFail("recerror"));
      try {
        rec.start(1000);
      } catch (e) {
        finish(videoFail("recstart"));
        return;
      }
      lastMove = performance.now();
      step();
    }).catch(() => finish(videoFail("play")));
  });
}

async function prepareVideo(meta, start, onProgress) {
  const len = Math.min(VIDEO_MAX_S, Math.max(0.5, meta.duration - start));
  const tooLong = meta.duration > VIDEO_MAX_S + 0.5;
  const heavy = meta.file.size > VIDEO_DIRECT_MAX;
  const mov = /quicktime/i.test(meta.file.type || "") || /\.mov$/i.test(meta.file.name || "");
  if (!tooLong && !heavy && !mov) return { blob: meta.file, note: null };
  let reason = "";
  try {
    const blob = await transcodeVideo(meta, start, len, onProgress);
    try { localStorage.setItem("np_video_diag", JSON.stringify({ ok: true, in: meta.file.size, out: blob.size, type: blob.type, at: Date.now() })); } catch (e) {}
    if (blob.size <= VIDEO_HARD_MAX) return { blob, note: null };
    reason = "big";
  } catch (e) {
    reason = (e && e.reason) || "error";
  }
  try { localStorage.setItem("np_video_diag", JSON.stringify({ ok: false, reason, in: meta.file.size, type: meta.file.type, at: Date.now() })); } catch (e) {}
  if (!tooLong && meta.file.size <= VIDEO_HARD_MAX) {
    return { blob: meta.file, note: heavy ? `Este teléfono no pudo comprimir el video y se subió completo (${formatBytes(meta.file.size)}). Código: ${reason}` : null };
  }
  const err = new Error(tooLong ? "video_long" : "video_heavy");
  err.code = tooLong ? "video_long" : "video_heavy";
  err.reason = reason;
  throw err;
}

function randomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

document.getElementById("btn-create-couple").addEventListener("click", async () => {
  const btn = document.getElementById("btn-create-couple");
  btn.disabled = true;
  btn.innerHTML = spinner();
  try {
    await ensureSession();
    let code, coupleId, deviceId;
    const { data: made, error: rpcErr } = await rpc("create_couple", { p_name: null });
    if (rpcErr && !rpcMissing(rpcErr)) throw rpcErr;
    if (made) {
      code = made.code;
      coupleId = made.couple_id;
      deviceId = made.device_id;
    } else {
      code = randomCode();
      const { data: couple, error } = await supabase.from("couples").insert({ code }).select().single();
      if (error) throw error;
      deviceId = uid();
      const { error: devErr } = await supabase.from("devices").insert({
        id: deviceId,
        couple_id: couple.id,
        role: "a"
      });
      if (devErr) throw devErr;
      coupleId = couple.id;
    }
    localStorage.setItem(LS.deviceId, deviceId);
    localStorage.setItem(LS.coupleId, coupleId);
    localStorage.setItem(LS.role, "a");
    localStorage.setItem(LS.code, code);
    document.getElementById("created-code").innerHTML = [...code].map((c, i) => `<span class="code-char" style="--i:${i}">${c}</span>`).join("");
    showPane("pair-created");
    const r = document.getElementById("created-code").getBoundingClientRect();
    setTimeout(() => heartBurst(r.left + r.width / 2, r.top + r.height / 2, 14), 500);
    vibrate([30, 40, 30]);
  } catch (e) {
    toast("No se pudo crear el código. Revisa tu conexión.", "alert");
  }
  btn.disabled = false;
  setBtn(btn, "heart", "Crear nuestro código");
});

document.getElementById("btn-continue-created").addEventListener("click", async () => {
  const name = document.getElementById("input-create-name").value.trim();
  if (name) {
    localStorage.setItem(LS.name, name);
    await supabase.from("devices").update({ name }).eq("id", localStorage.getItem(LS.deviceId));
  }
  bootApp();
});

document.getElementById("btn-show-join").addEventListener("click", () => showPane("pair-join"));
document.getElementById("btn-back-join").addEventListener("click", () => showPane("pair-start"));

document.getElementById("btn-join-couple").addEventListener("click", async () => {
  const code = document.getElementById("input-join-code").value.trim().toUpperCase();
  const name = document.getElementById("input-join-name").value.trim();
  const btn = document.getElementById("btn-join-couple");
  const reset = () => {
    btn.disabled = false;
    setBtn(btn, "link", "Unirme");
  };
  if (code.length < 4) {
    toast("Escribe el código completo", "alert");
    return;
  }
  btn.disabled = true;
  btn.innerHTML = spinner();
  try {
    await ensureSession();
    let coupleId, deviceId;
    const { data: joined, error: rpcErr } = await rpc("join_couple", { p_code: code, p_name: name || null });
    if (rpcErr && !rpcMissing(rpcErr)) throw rpcErr;
    if (joined) {
      if (joined.error) {
        const msg = {
          not_found: "Ese código no existe",
          full: "Ese código ya tiene dos personas vinculadas",
          too_many: "Demasiados intentos. Espera unos minutos"
        }[joined.error] || "No se pudo unir. Intenta de nuevo.";
        toast(msg, "alert");
        reset();
        return;
      }
      coupleId = joined.couple_id;
      deviceId = joined.device_id;
    } else {
      const { data: couple, error } = await supabase.from("couples").select("*").eq("code", code).maybeSingle();
      if (error) throw error;
      if (!couple) {
        toast("Ese código no existe", "alert");
        reset();
        return;
      }
      const { data: existingDevices } = await supabase.from("devices").select("role").eq("couple_id", couple.id);
      if (existingDevices && existingDevices.some((d) => d.role === "b")) {
        toast("Ese código ya tiene dos personas vinculadas", "alert");
        reset();
        return;
      }
      deviceId = uid();
      const { error: devErr } = await supabase.from("devices").insert({
        id: deviceId,
        couple_id: couple.id,
        role: "b",
        name: name || null
      });
      if (devErr) throw devErr;
      coupleId = couple.id;
    }
    localStorage.setItem(LS.deviceId, deviceId);
    localStorage.setItem(LS.coupleId, coupleId);
    localStorage.setItem(LS.role, "b");
    localStorage.setItem(LS.code, code);
    if (name) localStorage.setItem(LS.name, name);
    bootApp();
  } catch (e) {
    toast("No se pudo unir. Intenta de nuevo.", "alert");
    reset();
  }
});

async function bootApp() {
  showLock();
  document.getElementById("screen-pairing").classList.add("hidden");
  document.getElementById("screen-app").classList.remove("hidden");
  state.deviceId = localStorage.getItem(LS.deviceId);
  state.coupleId = localStorage.getItem(LS.coupleId);
  state.role = localStorage.getItem(LS.role);
  const name = localStorage.getItem(LS.name);
  document.getElementById("brand-sub").textContent = name ? `Hola, ${name}` : "Mapa compartido";
  state.claimP = claimDevice(state.deviceId);
  initMap();
  const claim = await state.claimP;
  if (claim === "taken") {
    leaveLocally("session");
    return;
  }
  if (claim === "missing") {
    leaveLocally("partner");
    return;
  }
  loadPartner().then(syncTimezone);
  subscribeRealtime();
  subscribeExtras();
  registerServiceWorker();
  startPresence();
  if (claim === "skip") checkStillLinked();
  checkVersion();
}

async function checkStillLinked() {
  if (!state.deviceId || state.unlinking) return;
  try {
    const claim = await claimDevice(state.deviceId);
    if (claim === "missing") return leaveLocally("partner");
    if (claim === "taken") return leaveLocally("session");
    if (claim === "ok") return;
    if (supabase.auth && !auth.token) return;
    const { data, error } = await supabase.from("devices").select("id").eq("id", state.deviceId).maybeSingle();
    if (!error && !data) leaveLocally("partner");
  } catch (e) {}
}

async function leaveLocally(reason) {
  if (state.leaving) return;
  state.leaving = true;
  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) await sub.unsubscribe();
    }
  } catch (e) {}
  Object.keys(localStorage).filter((k) => k.startsWith("np_")).forEach((k) => localStorage.removeItem(k));
  try {
    const db = archiveDbP ? await archiveDbP.catch(() => null) : null;
    if (db) db.close();
    if (window.indexedDB) indexedDB.deleteDatabase(ARCHIVE_DB);
  } catch (e) {}
  if (reason === "session") {
    try {
      if (supabase.auth) await supabase.auth.signOut();
    } catch (e) {}
  }
  sessionStorage.setItem("np_unlinked", reason);
  location.replace(location.pathname);
}

async function unlinkCouple(btn) {
  state.unlinking = true;
  btn.disabled = true;
  btn.innerHTML = spinner();
  try {
    try {
      const bucket = supabase.storage.from("memories");
      const { data: files } = await bucket.list(state.coupleId, { limit: 1000 });
      if (files && files.length) await bucket.remove(files.map((f) => `${state.coupleId}/${f.name}`));
    } catch (e) {}
    const { error: rpcErr } = await rpc("unlink_couple", {});
    if (!rpcErr) {
      leaveLocally("self");
      return;
    }
    if (!rpcMissing(rpcErr)) throw rpcErr;
    await supabase.from("dates").delete().eq("couple_id", state.coupleId);
    await supabase.from("snaps").delete().eq("couple_id", state.coupleId);
    await supabase.from("streak_days").delete().eq("couple_id", state.coupleId);
    await supabase.from("wishes").delete().eq("couple_id", state.coupleId);
    await supabase.from("locations").delete().eq("couple_id", state.coupleId);
    for (const table of ["missions", "memories", "devices"]) {
      const { error: delErr } = await supabase.from(table).delete().eq("couple_id", state.coupleId);
      if (delErr) throw delErr;
    }
    await supabase.from("couples").delete().eq("id", state.coupleId);
    leaveLocally("self");
  } catch (e) {
    state.unlinking = false;
    toast("No se pudo desvincular. Intenta de nuevo.", "alert");
    btn.disabled = false;
    setBtn(btn, "unlink", "Sí, desvincular");
  }
}

function openUnlinkConfirm() {
  const backdrop = openSheet(`
    <div class="unlink-hero">${icon("heartCrack")}</div>
    <h2 class="center">¿Desvincular sus cuentas?</h2>
    <div class="sub center">Se cerrará el mapa compartido en los dos teléfonos y se borrarán para siempre todos sus recuerdos, fotos y misiones.</div>
    <button class="big-btn btn-danger-fill" id="btn-confirm-unlink">${icon("unlink")}<span>Sí, desvincular</span></button>
    <button class="big-btn btn-ghost" id="btn-cancel-unlink">${icon("heart")}<span>Mejor no</span></button>
  `);
  backdrop.querySelector("#btn-confirm-unlink").addEventListener("click", (e) => unlinkCouple(e.currentTarget));
  backdrop.querySelector("#btn-cancel-unlink").addEventListener("click", () => closeSheet());
}

async function loadPartner() {
  const { data, error } = await supabase.from("devices").select("*").eq("couple_id", state.coupleId);
  if (error || !data) return;
  const first = !loadPartner.done;
  const prevMe = state.me ? { ...state.me } : null;
  const prevPartner = state.partnerRow ? { ...state.partnerRow } : null;
  data.forEach((d) => {
    if (d.id === state.deviceId) {
      state.me = d;
    } else {
      state.partnerRow = d;
      state.partnerId = d.id;
      state.partnerName = d.name ? String(d.name).replace(/[<>&"'`]/g, "").trim().slice(0, 40) || null : null;
    }
  });
  loadPartner.done = true;
  if (first) {
    pendingAskOnLoad();
  } else {
    dlNotify(prevMe, state.me, true);
    dlNotify(prevPartner, state.partnerRow, false);
  }
  applyMediaGuard();
  refreshDownloadCard();
}

const NAME = ["coalesce", ["get", "name:es"], ["get", "name:latin"], ["get", "name"]];
const EMPTY = { type: "FeatureCollection", features: [] };
const OUTING_CUTOFF_MS = 5 * 3600 * 1000;
const outing = { active: null, idx: 0, markers: [], anim: null, play: null };
const OFFLINE_DB = "np-offline";
const SNAPSHOT_KEY = "np_snapshot_";
const offline = { dbP: null, flushing: false, snapTimer: null };
const LOCK_KEY = "np_lock";
const LOCK_FAIL_KEY = "np_lock_fail";
const PIN_LEN = 4;
const lockState = { open: false, hiddenAt: 0, pickerAt: 0 };

function mapStyle() {
  const fadeIn = (from, to, max = 1) => ["interpolate", ["linear"], ["zoom"], from, 0, to, max];
  const road = (cls, color, stops, minzoom) => ({
    id: "road-" + cls,
    type: "line",
    source: "omt",
    "source-layer": "transportation",
    minzoom,
    filter: ["all", ["==", ["get", "class"], cls], ["!=", ["get", "brunnel"], "tunnel"]],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": color, "line-width": ["interpolate", ["exponential", 1.5], ["zoom"], ...stops] }
  });
  const labelHalo = { "text-halo-color": "rgba(20, 24, 40, 0.85)", "text-halo-width": 1.4, "text-halo-blur": 0.5 };

  return {
    version: 8,
    projection: { type: "globe" },
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sky: {
      "sky-color": "#0b1230",
      "horizon-color": "#2b3f7a",
      "fog-color": "#11183a",
      "sky-horizon-blend": 0.6,
      "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 5, 1, 7, 0]
    },
    sources: {
      omt: {
        type: "vector",
        url: "https://tiles.openfreemap.org/planet",
        attribution: '<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank">OpenMapTiles</a> © <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>'
      },
      earth: {
        type: "raster",
        tiles: ["https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg"],
        tileSize: 256,
        maxzoom: 8,
        attribution: "NASA Blue Marble"
      },
      dem: {
        type: "raster-dem",
        tiles: ["https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png"],
        encoding: "terrarium",
        tileSize: 256,
        maxzoom: 13,
        attribution: "Mapzen Terrain"
      },
      route: { type: "geojson", data: EMPTY },
      outing: { type: "geojson", data: EMPTY }
    },
    layers: [
      { id: "background", type: "background", paint: { "background-color": "#3b765f" } },
      {
        id: "earth",
        type: "raster",
        source: "earth",
        paint: {
          "raster-opacity": ["interpolate", ["linear"], ["zoom"], 4.5, 1, 6.5, 0],
          "raster-saturation": -0.05,
          "raster-brightness-max": 0.92,
          "raster-fade-duration": 300
        }
      },
      {
        id: "landcover",
        type: "fill",
        source: "omt",
        "source-layer": "landcover",
        paint: {
          "fill-color": ["match", ["get", "class"],
            "wood", "#2d6a52",
            "grass", "#3f8061",
            "farmland", "#45815c",
            "wetland", "#356f63",
            "sand", "#8d7d58",
            "rock", "#566760",
            "ice", "#b8c6d4",
            "#3b765f"],
          "fill-opacity": fadeIn(4.5, 6.5)
        }
      },
      {
        id: "landuse-urban",
        type: "fill",
        source: "omt",
        "source-layer": "landuse",
        filter: ["match", ["get", "class"], ["residential", "suburb", "neighbourhood", "commercial", "retail", "industrial", "railway", "garages", "military", "quarry", "dam", "bus_station"], true, false],
        paint: { "fill-color": "#394057", "fill-opacity": fadeIn(4.5, 7) }
      },
      {
        id: "landuse-civic",
        type: "fill",
        source: "omt",
        "source-layer": "landuse",
        filter: ["match", ["get", "class"], ["hospital", "school", "university", "college", "kindergarten", "library"], true, false],
        paint: { "fill-color": "#444c66", "fill-opacity": fadeIn(10, 12) }
      },
      {
        id: "landuse-green",
        type: "fill",
        source: "omt",
        "source-layer": "landuse",
        filter: ["match", ["get", "class"], ["cemetery", "pitch", "stadium", "track", "zoo", "playground", "theme_park"], true, false],
        paint: { "fill-color": "#3f8061", "fill-opacity": fadeIn(10, 12) }
      },
      {
        id: "park",
        type: "fill",
        source: "omt",
        "source-layer": "park",
        paint: { "fill-color": "#3d8862", "fill-opacity": fadeIn(5, 8, 0.9) }
      },
      {
        id: "hillshade",
        type: "hillshade",
        source: "dem",
        paint: {
          "hillshade-exaggeration": ["interpolate", ["linear"], ["zoom"], 3, 0.25, 9, 0.5, 14, 0.3],
          "hillshade-shadow-color": "#0f2620",
          "hillshade-highlight-color": "rgba(160, 210, 185, 0.35)",
          "hillshade-accent-color": "#173a30"
        }
      },
      {
        id: "aeroway-area",
        type: "fill",
        source: "omt",
        "source-layer": "aeroway",
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: { "fill-color": "#34488a", "fill-opacity": fadeIn(9, 11, 0.85) }
      },
      {
        id: "water",
        type: "fill",
        source: "omt",
        "source-layer": "water",
        paint: { "fill-color": "#1e2c52", "fill-opacity": fadeIn(4.5, 6.5) }
      },
      {
        id: "waterway",
        type: "line",
        source: "omt",
        "source-layer": "waterway",
        minzoom: 8,
        paint: { "line-color": "#2a4a86", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.6, 14, 2, 18, 5] }
      },
      {
        id: "boundary-state",
        type: "line",
        source: "omt",
        "source-layer": "boundary",
        minzoom: 3,
        filter: ["all", ["==", ["get", "admin_level"], 4], ["!=", ["get", "maritime"], 1]],
        paint: { "line-color": "rgba(190, 170, 220, 0.45)", "line-width": 1, "line-dasharray": [2, 2] }
      },
      {
        id: "boundary-country",
        type: "line",
        source: "omt",
        "source-layer": "boundary",
        filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]],
        paint: { "line-color": "#c95fa3", "line-width": ["interpolate", ["linear"], ["zoom"], 2, 0.8, 10, 2.2], "line-dasharray": [4, 2] }
      },
      road("path", "#59607c", [14, 0.6, 18, 2.2], 14),
      road("service", "#5e6582", [13, 0.4, 18, 7], 13),
      road("minor", "#666d89", [11, 0.3, 14, 1.4, 18, 10], 11),
      road("tertiary", "#727995", [9, 0.3, 12, 0.9, 14, 2.4, 18, 13], 9),
      road("secondary", "#7f86a3", [8, 0.3, 12, 1.2, 14, 2.8, 18, 15], 8),
      road("primary", "#8e95b2", [6, 0.3, 10, 1, 14, 3.6, 18, 18], 6),
      road("trunk", "#9ea4c2", [5, 0.4, 10, 1.4, 14, 4.2, 18, 20], 5),
      road("motorway", "#aeb3d0", [4, 0.5, 10, 1.8, 14, 5, 18, 22], 4),
      {
        id: "rail",
        type: "line",
        source: "omt",
        "source-layer": "transportation",
        minzoom: 11,
        filter: ["==", ["get", "class"], "rail"],
        paint: { "line-color": "#86659a", "line-width": ["interpolate", ["linear"], ["zoom"], 11, 0.6, 18, 2], "line-dasharray": [3, 2] }
      },
      {
        id: "building",
        type: "fill-extrusion",
        source: "omt",
        "source-layer": "building",
        minzoom: 14,
        paint: {
          "fill-extrusion-color": "#4a5270",
          "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 14, 0, 15.5, ["coalesce", ["get", "render_height"], 6]],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
          "fill-extrusion-opacity": 0.85
        }
      },
      {
        id: "route-glow",
        type: "line",
        source: "route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#C9349B", "line-width": ["interpolate", ["linear"], ["zoom"], 10, 10, 16, 20], "line-opacity": 0.35, "line-blur": 4 }
      },
      {
        id: "route-base",
        type: "line",
        source: "route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#FF9B55", "line-width": ["interpolate", ["linear"], ["zoom"], 10, 4, 16, 9] }
      },
      {
        id: "route-dash",
        type: "line",
        source: "route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#FFE2B8", "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1.6, 16, 3.5], "line-dasharray": [0, 4, 3] }
      },
      {
        id: "outing-glow",
        type: "line",
        source: "outing",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#F36A78", "line-width": ["interpolate", ["linear"], ["zoom"], 10, 8, 16, 18], "line-opacity": 0.4, "line-blur": 5 }
      },
      {
        id: "outing-line",
        type: "line",
        source: "outing",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#FFE2B8", "line-width": ["interpolate", ["linear"], ["zoom"], 10, 2.5, 16, 5], "line-dasharray": [1.2, 1.6] }
      },
      {
        id: "water-name",
        type: "symbol",
        source: "omt",
        "source-layer": "water_name",
        filter: ["==", ["geometry-type"], "Point"],
        layout: {
          "text-field": NAME,
          "text-font": ["Noto Sans Italic"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 1, 11, 6, 13],
          "text-letter-spacing": 0.08,
          "text-max-width": 7
        },
        paint: { "text-color": "#7fa3e3", ...labelHalo }
      },
      {
        id: "water-name-line",
        type: "symbol",
        source: "omt",
        "source-layer": "water_name",
        filter: ["==", ["geometry-type"], "LineString"],
        layout: {
          "text-field": NAME,
          "text-font": ["Noto Sans Italic"],
          "text-size": 12,
          "text-letter-spacing": 0.08,
          "symbol-placement": "line"
        },
        paint: { "text-color": "#7fa3e3", ...labelHalo }
      },
      {
        id: "road-name",
        type: "symbol",
        source: "omt",
        "source-layer": "transportation_name",
        minzoom: 13,
        layout: {
          "text-field": NAME,
          "text-font": ["Noto Sans Regular"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 13, 10, 17, 13],
          "symbol-placement": "line",
          "text-rotation-alignment": "map"
        },
        paint: { "text-color": "#cdd1e6", ...labelHalo }
      },
      {
        id: "airport-label",
        type: "symbol",
        source: "omt",
        "source-layer": "aerodrome_label",
        minzoom: 9,
        layout: { "text-field": NAME, "text-font": ["Noto Sans Bold"], "text-size": 12, "text-max-width": 9 },
        paint: { "text-color": "#8db0ff", ...labelHalo }
      },
      {
        id: "place-minor",
        type: "symbol",
        source: "omt",
        "source-layer": "place",
        minzoom: 11,
        filter: ["match", ["get", "class"], ["suburb", "neighbourhood", "quarter", "village", "hamlet"], true, false],
        layout: { "text-field": NAME, "text-font": ["Noto Sans Regular"], "text-size": ["interpolate", ["linear"], ["zoom"], 11, 11, 16, 14], "text-max-width": 8 },
        paint: { "text-color": "#c9cce0", ...labelHalo }
      },
      {
        id: "place-town",
        type: "symbol",
        source: "omt",
        "source-layer": "place",
        minzoom: 8,
        filter: ["==", ["get", "class"], "town"],
        layout: { "text-field": NAME, "text-font": ["Noto Sans Bold"], "text-size": ["interpolate", ["linear"], ["zoom"], 8, 12, 14, 17] },
        paint: { "text-color": "#eef0fa", ...labelHalo }
      },
      {
        id: "place-city",
        type: "symbol",
        source: "omt",
        "source-layer": "place",
        minzoom: 4,
        filter: ["==", ["get", "class"], "city"],
        layout: { "text-field": NAME, "text-font": ["Noto Sans Bold"], "text-size": ["interpolate", ["linear"], ["zoom"], 4, 11, 8, 16, 12, 22] },
        paint: { "text-color": "#ffffff", ...labelHalo }
      },
      {
        id: "place-state",
        type: "symbol",
        source: "omt",
        "source-layer": "place",
        minzoom: 4,
        maxzoom: 8,
        filter: ["==", ["get", "class"], "state"],
        layout: { "text-field": NAME, "text-font": ["Noto Sans Regular"], "text-size": 11, "text-transform": "uppercase", "text-letter-spacing": 0.15 },
        paint: { "text-color": "#b9b3d2", ...labelHalo }
      },
      {
        id: "place-country",
        type: "symbol",
        source: "omt",
        "source-layer": "place",
        minzoom: 2,
        maxzoom: 7,
        filter: ["==", ["get", "class"], "country"],
        layout: { "text-field": NAME, "text-font": ["Noto Sans Bold"], "text-size": ["interpolate", ["linear"], ["zoom"], 2, 10, 6, 15], "text-transform": "uppercase", "text-letter-spacing": 0.12, "text-max-width": 8 },
        paint: { "text-color": "#eceaf5", ...labelHalo }
      },
      {
        id: "place-continent",
        type: "symbol",
        source: "omt",
        "source-layer": "place",
        maxzoom: 2.5,
        filter: ["==", ["get", "class"], "continent"],
        layout: { "text-field": NAME, "text-font": ["Noto Sans Bold"], "text-size": 14, "text-transform": "uppercase", "text-letter-spacing": 0.35, "text-max-width": 8 },
        paint: { "text-color": "#e4e2f0", "text-halo-color": "rgba(10, 18, 40, 0.7)", "text-halo-width": 1.2 }
      }
    ]
  };
}

function initMap() {
  state.map = new maplibregl.Map({
    container: "map",
    style: mapStyle(),
    center: [-102, 23],
    zoom: 1.6,
    attributionControl: false,
    maxPitch: 65
  });
  state.map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-left");
  state.map.touchZoomRotate.disableRotation();
  initFog();

  state.map.on("load", () => {
    const attrib = document.querySelector(".maplibregl-ctrl-attrib");
    if (attrib) attrib.classList.remove("maplibregl-compact-show");
    loadAll();
    addPoiLayers();
  });

  if (navigator.geolocation) {
    navigator.geolocation.watchPosition(
      (pos) => {
        const ll = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy };
        state.myLatLng = ll;
        if (!state.playerMarker) {
          const el = document.createElement("div");
          el.className = "player-dot" + (loc.sharing ? " sharing" : "");
          state.playerMarker = new maplibregl.Marker({ element: el }).setLngLat([ll.lng, ll.lat]).addTo(state.map);
        } else {
          state.playerMarker.setLngLat([ll.lng, ll.lat]);
        }
        if (state.loaded) shareLoc();
        if (!state.centeredOnce) {
          state.centeredOnce = true;
          state.map.flyTo({ center: [ll.lng, ll.lat], zoom: 14.5, duration: 3200, curve: 1.6, essential: true });
        }
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 15000 }
    );
  }

  state.map.on("click", (e) => {
    const t = e.originalEvent && e.originalEvent.target;
    if (t && t.closest && t.closest(".mk-host")) return;
    const poi = poiAt(e.point);
    if (state.dropGift) {
      const key = state.dropGift;
      cancelGiftDrop();
      const props = poi ? poi.properties || {} : {};
      const name = poi ? props["name:es"] || props["name:latin"] || props.name || null : null;
      const at = poi ? { lat: poi.geometry.coordinates[1], lng: poi.geometry.coordinates[0], name } : { lat: e.lngLat.lat, lng: e.lngLat.lng };
      openGiftDrop(at, key);
      return;
    }
    if (poi) {
      openPoiSheet(poi);
      return;
    }
    openPlaceSheet({ lat: e.lngLat.lat, lng: e.lngLat.lng });
  });

  state.map.on("zoomend", () => {
    document.getElementById("btn-globe").classList.toggle("active", state.map.getZoom() < 4);
  });
}

const POI_CATS = [
  { key: "food", label: "Restaurante", icon: "utensils", color: "#F87572", classes: ["restaurant", "fast_food"], prio: 2 },
  { key: "cafe", label: "Cafetería", icon: "coffee", color: "#E8833A", classes: ["cafe"], prio: 2 },
  { key: "sweet", label: "Postres y panadería", icon: "iceCream", color: "#F36A78", classes: ["ice_cream", "bakery"], prio: 3 },
  { key: "bar", label: "Bar", icon: "drink", color: "#C9349B", classes: ["bar", "beer"], prio: 3 },
  { key: "mall", label: "Plaza comercial", icon: "store", color: "#A447C9", classes: [], prio: 0 },
  { key: "market", label: "Supermercado", icon: "cart", color: "#8A3FB0", classes: ["grocery"], prio: 4 },
  { key: "shop", label: "Tienda", icon: "bag", color: "#7B208F", classes: ["shop", "clothing_store"], prio: 5 },
  { key: "fun", label: "Cine y teatro", icon: "film", color: "#E0962E", classes: ["cinema", "theatre"], prio: 1 },
  { key: "park", label: "Parque y plaza", icon: "tree", color: "#3E9B6C", classes: ["park", "garden"], prio: 3 },
  { key: "culture", label: "Museo y monumento", icon: "landmark", color: "#B9752F", classes: ["museum", "attraction", "monument"], prio: 1 },
  { key: "hotel", label: "Hotel", icon: "bed", color: "#5E4BC4", classes: ["lodging"], prio: 4 },
  { key: "sport", label: "Estadio", icon: "trophy", color: "#C98A2B", classes: ["stadium"], prio: 1 }
];

function poiCatExpr() {
  const pairs = [];
  POI_CATS.forEach((c) => {
    if (c.classes.length) pairs.push(c.classes, c.key);
  });
  return ["case", ["==", ["get", "subclass"], "mall"], "mall", ["match", ["get", "class"], ...pairs, ""]];
}

function tint(hex, amount) {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c) => Math.round(c + (255 - c) * amount);
  return `rgb(${mix(n >> 16)}, ${mix((n >> 8) & 255)}, ${mix(n & 255)})`;
}

function poiCatLookup(expr, field) {
  const pairs = [];
  POI_CATS.forEach((c) => pairs.push(c.key, field === "text" ? tint(c.color, 0.45) : c[field]));
  return ["match", expr, ...pairs, field === "prio" ? 9 : "#e7c8f0"];
}

function poiImage(cat) {
  return new Promise((resolve) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 32 32"><circle cx="16" cy="17" r="13" fill="#000" opacity=".28"/><circle cx="16" cy="16" r="13" fill="${cat.color}" stroke="#fff" stroke-opacity=".92" stroke-width="1.7"/><g transform="translate(8.8 8.8) scale(0.6)" fill="none" stroke="#fff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">${ICONS[cat.icon]}</g></svg>`;
    const img = new Image(64, 64);
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  });
}

async function addPoiLayers() {
  const map = state.map;
  const images = await Promise.all(POI_CATS.map(poiImage));
  images.forEach((img, i) => {
    const id = "poi-" + POI_CATS[i].key;
    if (img && !map.hasImage(id)) map.addImage(id, img, { pixelRatio: 2 });
  });
  const cat = poiCatExpr();
  const base = (id, minzoom, filter, textZoom) => ({
    id,
    type: "symbol",
    source: "omt",
    "source-layer": "poi",
    minzoom,
    filter,
    layout: {
      "icon-image": ["concat", "poi-", cat],
      "icon-size": ["interpolate", ["linear"], ["zoom"], minzoom, 0.78, 17, 1.05],
      "icon-padding": 3,
      "symbol-sort-key": ["+", ["*", poiCatLookup(cat, "prio"), 100], ["coalesce", ["get", "rank"], 60]],
      "text-field": ["step", ["zoom"], "", textZoom, NAME],
      "text-font": ["Noto Sans Bold"],
      "text-size": 11,
      "text-offset": [0, 1.3],
      "text-anchor": "top",
      "text-max-width": 8,
      "text-optional": true
    },
    paint: {
      "icon-opacity": ["interpolate", ["linear"], ["zoom"], minzoom, 0, minzoom + 0.6, 1],
      "text-color": poiCatLookup(cat, "text"),
      "text-halo-color": "rgba(14, 18, 34, 0.92)",
      "text-halo-width": 1.4
    }
  });
  const named = ["has", "name"];
  const major = ["in", cat, ["literal", ["mall", "fun", "sport", "culture"]]];
  map.addLayer(base("poi-major", 12.5, ["all", named, major], 14), "airport-label");
  map.addLayer(base("poi-icons", 14.5, ["all", named, ["!=", cat, ""], ["!", major]], 15.8), "poi-major");
  ["poi-major", "poi-icons"].forEach((id) => {
    map.on("mouseenter", id, () => { map.getCanvas().style.cursor = "pointer"; });
    map.on("mouseleave", id, () => { map.getCanvas().style.cursor = ""; });
  });
}

function poiAt(point) {
  const layers = ["poi-major", "poi-icons"].filter((id) => state.map.getLayer(id));
  if (!layers.length) return null;
  const pad = 14;
  const found = state.map.queryRenderedFeatures([[point.x - pad, point.y - pad], [point.x + pad, point.y + pad]], { layers });
  return found[0] || null;
}

function poiCategory(props) {
  if (props.subclass === "mall") return POI_CATS.find((c) => c.key === "mall");
  return POI_CATS.find((c) => c.classes.includes(props.class)) || null;
}

function openPoiSheet(feature) {
  const props = feature.properties || {};
  const [lng, lat] = feature.geometry.coordinates;
  const name = props["name:es"] || props["name:latin"] || props.name;
  const cat = poiCategory(props);
  const dist = state.myLatLng ? " · a " + formatDistance(distanceMeters(state.myLatLng, { lat, lng })) : "";
  openPlaceSheet({ lat, lng, name, catKey: cat ? cat.key : null }, `
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <div class="poi-head">
      <div class="ico-box poi" style="background:${cat ? cat.color : "var(--purple)"};">${icon(cat ? cat.icon : "pin")}</div>
      <div>
        <h2>${escapeHtml(name)}</h2>
        <div class="cat">${escapeHtml(cat ? cat.label : "Lugar")}${dist}</div>
      </div>
    </div>
  `);
}

function screenPoint(lat, lng) {
  const p = state.map.project([lng, lat]);
  return { x: p.x, y: p.y };
}

function createMarker(lat, lng, cls, iconName, onClick) {
  const host = document.createElement("div");
  host.className = "mk-host";
  host.innerHTML = `<div class="mk-wrap"><div class="np-marker ${cls}"><span>${icon(iconName)}</span></div></div>`;
  host.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return new maplibregl.Marker({ element: host, anchor: "bottom" }).setLngLat([lng, lat]).addTo(state.map);
}

async function loadAll() {
  if (state.claimP) await state.claimP;
  if (state.leaving) return;
  let [{ data: memories, error: memErr }, { data: missions }, { data: dates }, { data: wishes }, { data: couple }] = await Promise.all([
    supabase.from("memories").select("*").eq("couple_id", state.coupleId),
    supabase.from("missions").select("*").eq("couple_id", state.coupleId),
    supabase.from("dates").select("*").eq("couple_id", state.coupleId),
    supabase.from("wishes").select("*").eq("couple_id", state.coupleId),
    supabase.from("couples").select("*").eq("id", state.coupleId).maybeSingle()
  ]);
  let snap = null;
  if (memErr && isNetworkError(memErr)) {
    state.offlineBoot = true;
    snap = readSnapshot();
    if (snap) ({ memories, missions, dates, wishes, couple } = snap);
  }
  state.couple = couple || null;
  applyExploreMode();
  const extrasP = loadExtras();
  loadQuota();
  await loadStreak();
  const petP = loadPet();
  subscribePet();
  const giftsP = loadGifts();
  subscribeGifts();
  if (snap && Array.isArray(snap.days)) {
    state.streakDays = new Map(snap.days.map(([d, list]) => [d, new Set(list)]));
    state.streak = computeStreak();
    state.lastTodayDone = state.streak.todayDone;
    refreshStreakUi();
  }
  (memories || []).forEach(addMemoryMarker);
  (missions || []).forEach((m) => addMissionMarker(m));
  (dates || []).forEach((d) => addDateMarker(d));
  (wishes || []).forEach((w) => addWishMarker(w));
  updateBadge();
  state.loaded = true;
  refreshVisited();
  checkAchievements();
  loadLocations();
  saveSnapshot();
  restorePending();
  const params = new URLSearchParams(location.search);
  const deepMission = params.get("mission");
  const deepDate = params.get("date");
  const deepStreak = params.get("streak");
  const deepMemory = params.get("memory");
  const deepGreet = params.get("greet");
  const deepOtd = params.get("otd");
  const deepDays = params.get("days");
  const deepCapsule = params.get("capsule");
  const deepDownloads = params.get("downloads");
  const deepPet = params.get("pet");
  const deepGifts = params.get("gifts");
  const deepCode = params.get("regalo");
  const deepGift = params.get("gift");
  const pendingCode = localStorage.getItem(GIFT_CODE_KEY);
  const hadDeep = !!(deepMission || deepDate || deepStreak || deepMemory || deepGreet || deepDays || deepCapsule || deepDownloads || deepPet || deepGifts || deepGift || deepCode || pendingCode);
  if (pendingCode && GIFT_CODE_RE.test(pendingCode)) {
    giftsP.then(() => openRedeem(pendingCode, true));
  } else if (deepGift) {
    giftsP.then(() => focusPlacedGift(deepGift));
  } else if (deepGifts) {
    giftsP.then(() => openGifts());
  } else if (deepPet) {
    petP.then(() => openPetSheet());
  } else if (deepDownloads) {
    loadPartner().then(() => {
      const p = state.partnerRow;
      if (p && p.dl_request_at) {
        localStorage.setItem("np_dl_seen", p.dl_request_at);
        openDownloadAsk();
      } else {
        openSettings();
      }
    });
  } else if (deepCapsule) {
    extras.capsGreeted = true;
    extrasP.then(() => (extras.caps[deepCapsule] ? openCapsule(extras.caps[deepCapsule]) : openCapsules()));
  } else if (deepDays) {
    extrasP.then(() => openSpecialDays());
  } else if (deepGreet === "morning" || deepGreet === "night") {
    openGreetSheet(deepGreet);
  } else if (deepMemory && state.memoriesById[deepMemory]) {
    const m = state.memoriesById[deepMemory];
    const a = deepOtd ? anniversaryLabel(m.created_at) : null;
    if (a) {
      localStorage.setItem("np_otd_day", localDay());
      openOtd(m, a);
    } else {
      flyToMemory(m);
    }
  } else if (deepStreak) {
    openStreakSheet();
    if (unseenInstants().length) openInstantViewer();
  } else if (deepMission && state.missionsById[deepMission]) {
    const m = state.missionsById[deepMission];
    state.map.flyTo({ center: [m.lng, m.lat], zoom: 16, duration: 1600 });
    openMissionDetail(m);
  } else if (deepDate && state.datesById[deepDate]) {
    const d = state.datesById[deepDate];
    state.map.flyTo({ center: [d.lng, d.lat], zoom: 16, duration: 1600 });
    openDateDetail(d);
  }
  if (hadDeep) history.replaceState(null, "", location.pathname);
  if (!hadDeep) giftsP.then(giftNotice);
  if (!deepStreak && !deepGreet && state.streak && state.streak.atRisk && !state.streak.todayMine) {
    setTimeout(() => toast(`Su racha de ${state.streak.count} ${state.streak.count === 1 ? "día" : "días"} está en riesgo. Envía una chispa`, "flame", 4200), 3500);
  }
  if (!hadDeep) setTimeout(introFlow, 2600);
}

function introFlow() {
  if (document.getElementById("active-sheet") || document.querySelector(".ach-pop, .lightbox, .snap-viewer")) return;
  const needMode = state.couple && "explore_mode" in state.couple && state.couple.explore_mode == null && localStorage.getItem("np_mode_asked") !== localDay();
  if (needMode) {
    localStorage.setItem("np_mode_asked", localDay());
    openModeChooser(true);
    return;
  }
  const otd = todaysMemories();
  if (otd.length && localStorage.getItem("np_otd_day") !== localDay()) {
    localStorage.setItem("np_otd_day", localDay());
    openOtd(otd[0].m, otd[0].a);
  }
}

function addMemoryMarker(row) {
  if (state.memoriesById[row.id]) return;
  state.memoriesById[row.id] = row;
  state.markers["m_" + row.id] = pinMarker(row, "memory", "mk-memory", "heart", () => openMemoryDetail(state.memoriesById[row.id] || row));
  scheduleRefresh();
}

function missionCls(row) {
  if (row.status === "completed") return "mk-mission-done";
  if (row.status === "review") return row.requested_by === state.deviceId ? "mk-mission-review" : "mk-mission-review-wait";
  if (row.assigned_to === state.deviceId) return "mk-mission-mine";
  return "mk-mission-waiting";
}

const MISSION_PRESETS = [
  { key: "coffee", icon: "coffee", label: "Un café" },
  { key: "drink", icon: "drink", label: "Algo de tomar" },
  { key: "shop", icon: "bag", label: "Algo de la tienda" },
  { key: "errand", icon: "box", label: "Un mandado" },
  { key: "custom", icon: "sparkles", label: "Personalizado" }
];

function missionIcon(row) {
  if (row.status === "completed") return "check";
  if (row.status === "review") return "checkCircle";
  const preset = MISSION_PRESETS.find((p) => p.key === row.icon);
  return preset ? preset.icon : "star";
}

const MISSION_DONE_MS = 5000;
const missionFade = {};

function fadeMissionMarker(id) {
  clearTimeout(missionFade[id]);
  const key = "s_" + id;
  const marker = state.markers[key];
  missionFade[id] = setTimeout(() => {
    if (state.markers[key] !== marker) return;
    const el = marker.getElement();
    el.classList.add("mk-fade");
    missionFade[id] = setTimeout(() => {
      delete missionFade[id];
      if (state.markers[key] !== marker) return;
      marker.remove();
      delete state.markers[key];
    }, 650);
  }, MISSION_DONE_MS);
}

function addMissionMarker(row, skipExisting = true) {
  const key = "s_" + row.id;
  if (skipExisting && state.markers[key]) return;
  state.missionsById[row.id] = row;
  const marker = state.markers[key];
  const shown = marker ? marker.npStatus : null;
  if (row.status !== "completed" || shown !== "completed") {
    clearTimeout(missionFade[row.id]);
    delete missionFade[row.id];
    if (marker) marker.remove();
    delete state.markers[key];
    const justDone = row.status === "completed" && !!shown && state.loaded;
    if (row.status !== "completed" || justDone) {
      const m = createMarker(row.lat, row.lng, missionCls(row), missionIcon(row), () => openMissionDetail(state.missionsById[row.id]));
      m.npStatus = row.status;
      state.markers[key] = m;
      if (justDone) fadeMissionMarker(row.id);
    }
  }
  updateBadge();
  scheduleRefresh();
}

function updateBadge() {
  const missionCount = Object.values(state.missionsById).filter(
    (m) => (m.assigned_to === state.deviceId && m.status === "pending") || (m.requested_by === state.deviceId && m.assigned_to !== state.deviceId && m.status === "review")
  ).length;
  const dateCount = Object.values(state.datesById).filter(
    (d) => d.created_by !== state.deviceId && d.status === "pending" && new Date(d.starts_at).getTime() > Date.now()
  ).length;
  setBadge(document.getElementById("badge-missions"), missionCount);
  setBadge(document.getElementById("badge-dates"), dateCount);
}

function setBadge(badge, count) {
  if (count > 0) {
    if (badge.textContent !== String(count) || badge.classList.contains("hidden")) {
      badge.classList.remove("bump");
      void badge.offsetWidth;
      badge.classList.add("bump");
    }
    badge.textContent = count;
    badge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
  }
}

const DASH_SEQ = [
  [0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1], [2.5, 4, 0.5], [3, 4, 0],
  [0, 0.5, 3, 3.5], [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1], [0, 3.5, 3, 0.5]
];

function stopRouteAnim() {
  if (state.routeAnim) cancelAnimationFrame(state.routeAnim);
  state.routeAnim = null;
}

function setRouteLine(coords) {
  const src = state.map.getSource("route");
  if (src) src.setData(coords.length > 1 ? { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } } : EMPTY);
}

function animateRoute(coords) {
  stopRouteAnim();
  const start = performance.now();
  const drawMs = 1100;
  let lastStep = -1;
  const frame = (now) => {
    const t = Math.min(1, (now - start) / drawMs);
    if (t < 1) {
      const n = Math.max(2, Math.ceil(coords.length * (1 - Math.pow(1 - t, 3))));
      setRouteLine(coords.slice(0, n));
    } else if (lastStep === -1) {
      setRouteLine(coords);
    }
    if (t >= 1) {
      const step = Math.floor(now / 55) % DASH_SEQ.length;
      if (step !== lastStep) {
        state.map.setPaintProperty("route-dash", "line-dasharray", DASH_SEQ[step]);
        lastStep = step;
      }
    }
    state.routeAnim = requestAnimationFrame(frame);
  };
  state.routeAnim = requestAnimationFrame(frame);
}

function clearRoute() {
  stopRouteAnim();
  state.routeTarget = null;
  state.routeToken++;
  if (state.map) setRouteLine([]);
  document.getElementById("route-pill").classList.add("hidden");
}

async function fetchRoute(from, to, mode) {
  const path = `${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`;
  const urls = mode === "foot"
    ? [`https://routing.openstreetmap.de/routed-foot/route/v1/foot/${path}`]
    : [`https://routing.openstreetmap.de/routed-car/route/v1/driving/${path}`, `https://router.project-osrm.org/route/v1/driving/${path}`];
  for (const url of urls) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 9000);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) continue;
      const data = await res.json();
      if (data.routes && data.routes[0]) return data.routes[0];
    } catch (e) {}
  }
  return null;
}

async function drawRoute(row) {
  if (outing.active) clearOuting();
  if (!state.myLatLng) {
    toast("Activa tu ubicación para ver la ruta", "locate");
    return;
  }
  state.routeTarget = row;
  const token = ++state.routeToken;
  const from = state.myLatLng;
  const to = { lat: row.lat, lng: row.lng };
  const pill = document.getElementById("route-pill");
  document.getElementById("route-label").textContent = row.title;
  document.getElementById("route-dist").innerHTML = spinner();
  document.getElementById("mode-car").classList.toggle("active", state.routeMode === "car");
  document.getElementById("mode-foot").classList.toggle("active", state.routeMode === "foot");
  pill.classList.remove("hidden");

  const route = await fetchRoute(from, to, state.routeMode);
  if (token !== state.routeToken) return;

  let coords;
  let label;
  if (route) {
    coords = route.geometry.coordinates;
    label = `${formatDistance(route.distance)} · ${formatDuration(route.duration)}`;
  } else {
    coords = [[from.lng, from.lat], [to.lng, to.lat]];
    label = `${formatDistance(distanceMeters(from, to))} · aprox.`;
    toast("No se pudo calcular la ruta por calles, se muestra en línea recta", "alert");
  }
  document.getElementById("route-dist").textContent = label;

  const bounds = new maplibregl.LngLatBounds();
  coords.forEach((c) => bounds.extend(c));
  state.map.fitBounds(bounds, { padding: { top: 160, bottom: 140, left: 50, right: 90 }, duration: 1300, maxZoom: 16.5 });
  animateRoute(coords);
}

document.getElementById("route-close").addEventListener("click", clearRoute);

["car", "foot"].forEach((mode) => {
  document.getElementById("mode-" + mode).addEventListener("click", () => {
    if (state.routeMode === mode || !state.routeTarget) return;
    state.routeMode = mode;
    drawRoute(state.routeTarget);
  });
});


function initialOf(name, fallback) {
  const n = String(name || "").trim();
  return n ? n[0].toUpperCase() : fallback;
}

function agoLabel(ts) {
  const s = Math.max(0, (Date.now() - new Date(ts).getTime()) / 1000);
  if (s < 60) return "ahora";
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
  const d = Math.floor(s / 86400);
  return `hace ${d} ${d === 1 ? "día" : "días"}`;
}

function partnerLocVisible() {
  const p = loc.partner;
  if (!p || !p.sharing || p.lat == null || p.lng == null || !p.updated_at) return false;
  return Date.now() - new Date(p.updated_at).getTime() < LOC_HIDE_MS;
}

function partnerLocLive() {
  return partnerLocVisible() && Date.now() - new Date(loc.partner.updated_at).getTime() < LOC_LIVE_MS;
}

function paintLocUi() {
  const btn = document.getElementById("btn-share-loc");
  if (btn) {
    btn.classList.toggle("active", loc.sharing);
    btn.querySelector(".live-dot").classList.toggle("hidden", !partnerLocVisible());
    btn.querySelector(".live-dot").classList.toggle("off", !partnerLocLive());
  }
  if (state.playerMarker) state.playerMarker.getElement().classList.toggle("sharing", loc.sharing);
}

async function shareLoc(force = false) {
  if (!loc.sharing || !state.myLatLng || !state.coupleId || !state.deviceId || loc.sending) return;
  const now = Date.now();
  const moved = loc.lastLL ? distanceMeters(loc.lastLL, state.myLatLng) : Infinity;
  if (!force && !(now - loc.lastSent > 55000 || (moved > 25 && now - loc.lastSent > 8000))) return;
  loc.sending = true;
  const ll = { ...state.myLatLng };
  const { error } = await supabase.from("locations").upsert({
    device_id: state.deviceId,
    couple_id: state.coupleId,
    lat: ll.lat,
    lng: ll.lng,
    accuracy: ll.accuracy == null ? null : Math.round(ll.accuracy),
    sharing: true,
    updated_at: new Date().toISOString()
  }, { onConflict: "device_id" });
  loc.sending = false;
  if (error) {
    if (!loc.warned) {
      loc.warned = true;
      toast("No se pudo compartir tu ubicación. Revisa que la base de datos esté actualizada", "alert", 4200);
    }
    return;
  }
  loc.lastSent = now;
  loc.lastLL = ll;
}

function currentPosition() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 }
    );
  });
}

async function setSharing(on) {
  if (on && !state.myLatLng) {
    const ll = await currentPosition();
    if (!ll) {
      toast("Activa el permiso de ubicación para compartirla", "locate", 3600);
      return false;
    }
    state.myLatLng = ll;
  }
  loc.sharing = on;
  loc.warned = false;
  localStorage.setItem(LOC_KEY, on ? "1" : "0");
  paintLocUi();
  if (on) {
    await shareLoc(true);
    toast(`Compartiendo tu ubicación con ${partnerLabel()}`, "people", 3200);
    vibrate(30);
  } else {
    await supabase.from("locations").upsert({ device_id: state.deviceId, couple_id: state.coupleId, lat: null, lng: null, accuracy: null, sharing: false, updated_at: new Date().toISOString() }, { onConflict: "device_id" });
    loc.lastSent = 0;
    loc.lastLL = null;
    toast("Dejaste de compartir tu ubicación", "people", 2800);
  }
  return true;
}

function partnerTagText() {
  const p = loc.partner;
  return `${escapeHtml(partnerLabel(true))} · ${agoLabel(p.updated_at)}`;
}

function moveMarker(marker, to) {
  const from = marker.getLngLat();
  const start = performance.now();
  const id = ++loc.anim;
  const step = (t) => {
    if (id !== loc.anim) return;
    const k = Math.min(1, (t - start) / 900);
    const e = 1 - Math.pow(1 - k, 3);
    marker.setLngLat([from.lng + (to.lng - from.lng) * e, from.lat + (to.lat - from.lat) * e]);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function paintPartnerMarker() {
  if (!state.map) return;
  if (!partnerLocVisible()) {
    if (loc.marker) {
      const el = loc.marker.getElement();
      el.classList.add("leaving");
      const m = loc.marker;
      loc.marker = null;
      setTimeout(() => m.remove(), 400);
    }
    paintLocUi();
    return;
  }
  const p = loc.partner;
  const to = { lat: Number(p.lat), lng: Number(p.lng) };
  if (!loc.marker) {
    const el = document.createElement("div");
    el.className = "partner-dot mk-host";
    el.innerHTML = `<span class="pd-wrap"><span class="pd-ava"><span class="pd-in"></span><span class="pd-heart">${icon("heart", true)}</span></span><span class="pd-tag"></span></span>`;
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      openLiveSheet();
    });
    loc.marker = new maplibregl.Marker({ element: el, anchor: "top", offset: [0, -22] }).setLngLat([to.lng, to.lat]).addTo(state.map);
  } else {
    moveMarker(loc.marker, to);
  }
  const el = loc.marker.getElement();
  el.querySelector(".pd-in").textContent = initialOf(state.partnerName, "P");
  el.querySelector(".pd-tag").innerHTML = partnerTagText();
  el.classList.toggle("stale", !partnerLocLive());
  paintLocUi();
}

function applyPartnerLoc(row, announce = true) {
  const wasVisible = loc.wasVisible;
  loc.partner = row ? { ...row } : null;
  loc.wasVisible = partnerLocVisible();
  paintPartnerMarker();
  if (announce && !wasVisible && partnerLocVisible() && partnerLocLive()) {
    toast(loc.sharing ? `${partnerLabel(true)} está compartiendo su ubicación. Toca para verla` : `${partnerLabel(true)} te comparte su ubicación. Toca para verla`, "people", 4600);
    vibrate([40, 30, 40]);
    const t = document.getElementById("toast");
    t.onclick = () => {
      t.onclick = null;
      focusPartner();
    };
  }
  const live = document.getElementById("live-partner-status");
  if (live) refreshLiveSheet();
}

async function loadLocations() {
  if (!state.coupleId) return;
  const { data, error } = await supabase.from("locations").select("*").eq("couple_id", state.coupleId);
  if (error) return;
  const mine = (data || []).find((r) => r.device_id === state.deviceId);
  if (mine && mine.sharing && localStorage.getItem(LOC_KEY) === null) {
    loc.sharing = true;
    localStorage.setItem(LOC_KEY, "1");
  }
  const theirs = (data || []).find((r) => r.device_id !== state.deviceId);
  applyPartnerLoc(theirs || null, false);
  paintLocUi();
  shareLoc(true);
}

function focusPartner() {
  if (!partnerLocVisible() || !state.map) return;
  const p = { lat: Number(loc.partner.lat), lng: Number(loc.partner.lng) };
  if (state.myLatLng && distanceMeters(state.myLatLng, p) > 60) {
    const b = new maplibregl.LngLatBounds([p.lng, p.lat], [p.lng, p.lat]).extend([state.myLatLng.lng, state.myLatLng.lat]);
    state.map.fitBounds(b, { padding: { top: 170, bottom: 230, left: 70, right: 70 }, maxZoom: 16, duration: 1800 });
  } else {
    state.map.flyTo({ center: [p.lng, p.lat], zoom: 15.8, duration: 1800, essential: true });
  }
  setTimeout(() => {
    if (!loc.marker) return;
    const el = loc.marker.getElement();
    el.classList.remove("ping");
    void el.offsetWidth;
    el.classList.add("ping");
  }, 1700);
}

function liveSheetBody() {
  const name = localStorage.getItem(LS.name) || "";
  const vis = partnerLocVisible();
  let partnerStatus;
  if (!state.partnerId) partnerStatus = "Aún no se une";
  else if (!vis) partnerStatus = "No está compartiendo su ubicación";
  else {
    const p = { lat: Number(loc.partner.lat), lng: Number(loc.partner.lng) };
    const dist = state.myLatLng ? ` · a ${formatDistance(distanceMeters(state.myLatLng, p))} de ti` : "";
    partnerStatus = `${partnerLocLive() ? "En vivo" : "Última vez"} ${agoLabel(loc.partner.updated_at)}${dist}`;
  }
  return `
    <div class="live-card${loc.sharing ? " on" : ""}">
      <span class="lc-ava me">${escapeHtml(initialOf(name, "T"))}</span>
      <div class="lc-txt"><div class="t">Tú</div><div class="d">${loc.sharing ? `${escapeHtml(partnerLabel(true))} te ve en el mapa` : "No estás compartiendo"}</div></div>
      <div class="toggle ${loc.sharing ? "on" : ""}" id="toggle-share-loc" role="switch" aria-checked="${loc.sharing}" aria-label="Compartir mi ubicación"><div class="knob"></div></div>
    </div>
    <div class="live-card${vis ? " on partner" : ""}">
      <span class="lc-ava">${escapeHtml(initialOf(state.partnerName, "P"))}</span>
      <div class="lc-txt"><div class="t">${escapeHtml(partnerLabel(true))}</div><div class="d" id="live-partner-status">${partnerStatus}</div></div>
      ${vis ? `<span class="lc-live${partnerLocLive() ? "" : " off"}"></span>` : ""}
    </div>
    ${vis ? `<div class="btn-row">
      <button class="big-btn btn-ghost" id="btn-live-route">${icon("route")}<span>Cómo llegar</span></button>
      <button class="big-btn btn-primary" id="btn-live-see">${icon("people")}<span>${state.myLatLng ? "Ver a los dos" : "Ver en el mapa"}</span></button>
    </div>` : `<div class="live-hint">${loc.sharing ? `Cuando ${escapeHtml(partnerLabel())} comparta la suya, aparecerá aquí y en el mapa.` : `Compártela para que ${escapeHtml(partnerLabel())} te vea. Solo se actualiza mientras tienes la app abierta y puedes apagarla cuando quieras.`}</div>`}
  `;
}

function bindLiveSheet(root) {
  const tg = root.querySelector("#toggle-share-loc");
  tg.addEventListener("click", async () => {
    if (tg.dataset.busy) return;
    tg.dataset.busy = "1";
    const on = !loc.sharing;
    tg.classList.toggle("on", on);
    const ok = await setSharing(on);
    delete tg.dataset.busy;
    if (!ok) tg.classList.toggle("on", !on);
    refreshLiveSheet();
  });
  const route = root.querySelector("#btn-live-route");
  if (route) route.addEventListener("click", () => {
    closeSheet();
    drawRoute({ lat: Number(loc.partner.lat), lng: Number(loc.partner.lng), title: `Con ${partnerLabel()}` });
  });
  const see = root.querySelector("#btn-live-see");
  if (see) see.addEventListener("click", () => {
    closeSheet();
    focusPartner();
  });
}

function refreshLiveSheet() {
  const body = document.getElementById("live-body");
  if (!body) return;
  body.innerHTML = liveSheetBody();
  bindLiveSheet(body);
}

function openLiveSheet() {
  const backdrop = openSheet(`
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <h2>${icon("people")} Ubicación en vivo</h2>
    <div class="sub">Véanse en el mapa cuando los dos la compartan</div>
    <div id="live-body">${liveSheetBody()}</div>
  `);
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  bindLiveSheet(backdrop.querySelector("#live-body"));
}

document.getElementById("btn-share-loc").addEventListener("click", () => openLiveSheet());

loc.timer = setInterval(() => {
  if (document.hidden) return;
  shareLoc();
  if (loc.partner) paintPartnerMarker();
  const st = document.getElementById("live-partner-status");
  if (st) refreshLiveSheet();
}, 30000);

document.addEventListener("visibilitychange", () => {
  if (document.hidden || !state.loaded) return;
  shareLoc(true);
  loadLocations();
});

document.getElementById("btn-locate").addEventListener("click", () => {
  if (state.myLatLng) state.map.flyTo({ center: [state.myLatLng.lng, state.myLatLng.lat], zoom: 15.5, duration: 1600, essential: true });
  else toast("Activa el permiso de ubicación en tu navegador", "locate");
});

document.getElementById("btn-map-stk").addEventListener("click", toggleMapStickers);
applyMapStickers();

document.getElementById("btn-globe").addEventListener("click", () => {
  if (state.map.getZoom() > 4) {
    state.map.flyTo({ center: state.map.getCenter(), zoom: 1.6, pitch: 0, duration: 2600, essential: true });
  } else {
    const target = state.myLatLng ? [state.myLatLng.lng, state.myLatLng.lat] : state.map.getCenter();
    state.map.flyTo({ center: target, zoom: 14.5, duration: 3000, curve: 1.6, essential: true });
  }
});

function subscribeRealtime() {
  const ch = supabase.channel(`couple-${state.coupleId}`);
  const on = ch.on.bind(ch);
  state.rt = {};
  ch.on = (type, opts, fn) => {
    state.rt[`${opts.table}:${opts.event}`] = fn;
    return on(type, opts, fn);
  };
  state.channel = ch;
  ch
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "memories", filter: `couple_id=eq.${state.coupleId}` }, (payload) => {
      addMemoryMarker(payload.new);
      if (payload.new.author_device !== state.deviceId) {
        toast("Tu pareja dejó un recuerdo nuevo en el mapa", "heart");
        heartBurst();
        vibrate([40, 60, 40]);
      }
    })
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "memories", filter: `couple_id=eq.${state.coupleId}` }, (payload) => {
      if (payload.new && payload.new.id) applyMemoryRow(payload.new);
    })
    .on("postgres_changes", { event: "DELETE", schema: "public", table: "memories" }, (payload) => {
      const id = payload.old && payload.old.id;
      if (id && state.memoriesById[id]) removeMemoryLocal(id);
    })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "missions", filter: `couple_id=eq.${state.coupleId}` }, (payload) => {
      addMissionMarker(payload.new, false);
      if (payload.new.assigned_to === state.deviceId) {
        toast(`Nueva misión: ${payload.new.title}`, "target");
        edgeFlash();
        vibrate([80, 50, 80, 50, 120]);
      }
    })
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "missions", filter: `couple_id=eq.${state.coupleId}` }, (payload) => {
      const m = payload.new;
      const prev = state.missionsById[m.id];
      const before = prev ? prev.status : null;
      addMissionMarker(m, false);
      if (before === m.status) return;
      if (m.status === "review" && m.requested_by === state.deviceId) {
        toast(`${partnerLabel(true)} completó: ${m.title}. Toca para confirmar`, "checkCircle", 4200);
        edgeFlash();
        vibrate([50, 40, 50, 40, 90]);
        const t = document.getElementById("toast");
        t.onclick = () => {
          t.onclick = null;
          if (state.missionsById[m.id]) openMissionDetail(state.missionsById[m.id]);
        };
      } else if (m.status === "completed" && before === "review" && m.assigned_to === state.deviceId) {
        toast(`¡${partnerLabel(true)} confirmó tu misión! +${LEVEL_XP.mission} de amor`, "heart", 3800);
        confetti();
        vibrate([50, 40, 50]);
      } else if (m.status === "completed" && m.requested_by === state.deviceId && before !== "review") {
        toast(`¡Tu pareja completó: ${m.title}!`, "checkCircle");
        confetti();
        vibrate([50, 40, 50]);
      } else if (m.status === "pending" && before === "review" && m.assigned_to === state.deviceId) {
        toast(`${partnerLabel(true)} dice que todavía falta: ${m.title}`, "clock", 4000);
        vibrate([40, 50, 40]);
      }
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "devices", filter: `couple_id=eq.${state.coupleId}` }, () => {
      loadPartner();
    })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "dates", filter: `couple_id=eq.${state.coupleId}` }, (payload) => {
      addDateMarker(payload.new);
      if (payload.new.created_by !== state.deviceId) {
        toast(`Tu pareja te invitó a una cita: ${payload.new.title}`, "calendarHeart", 4000);
        heartBurst();
        vibrate([60, 40, 60, 40, 90]);
      }
    })
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "dates", filter: `couple_id=eq.${state.coupleId}` }, (payload) => {
      const before = state.datesById[payload.new.id];
      addDateMarker(payload.new);
      if (payload.new.created_by === state.deviceId && before && before.status !== payload.new.status) {
        if (payload.new.status === "accepted") {
          toast(`¡Tu pareja aceptó la cita: ${payload.new.title}!`, "calendarHeart", 4000);
          confetti();
          vibrate([50, 40, 50]);
        } else if (payload.new.status === "declined") {
          toast(`Tu pareja no puede ir a: ${payload.new.title}`, "calendar", 4000);
        }
      }
    })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "snaps", filter: `couple_id=eq.${state.coupleId}` }, (payload) => {
      const row = payload.new;
      const isNew = !state.snapsById[row.id];
      state.snapsById[row.id] = row;
      if (isNew && row.sender !== state.deviceId && document.getElementById("snap-feed")) vibrate(30);
      else if (isNew && row.sender !== state.deviceId) {
        if (row.kind === "photo") toast(`${partnerLabel(true)} te envió una instantánea`, "camera", 3500);
        else if (row.kind === "voice") toast(`${partnerLabel(true)} te mandó una nota de voz`, "mic", 3500);
        else if (row.kind === "sticker") toast(`${partnerLabel(true)} te mandó ${stickerInfo(row.body) ? stickerInfo(row.body).a : "un regalo"}`, "gift", 3500);
        else toast(`${partnerLabel(true)}: ${row.body.length > 50 ? row.body.slice(0, 50) + "…" : row.body}`, "messageHeart", 3500);
        vibrate([40, 50, 40]);
      }
      refreshStreakUi();
    })
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "snaps", filter: `couple_id=eq.${state.coupleId}` }, (payload) => {
      const row = payload.new;
      const prev = state.snapsById[row.id];
      state.snapsById[row.id] = row;
      if (row.sender === state.deviceId && row.kind === "photo" && prev) {
        if (row.reaction && prev.reaction !== row.reaction) {
          const r = REACTIONS.find((x) => x.key === row.reaction);
          toast(`${partnerLabel(true)} reaccionó a tu instantánea`, r ? r.icon : "heart", 3400);
          vibrate([30, 40, 30]);
        } else if (row.viewed_at && !prev.viewed_at) {
          toast(`${partnerLabel(true)} vio tu instantánea`, "eye", 2800);
        }
      }
      refreshStreakUi();
    })
    .on("postgres_changes", { event: "DELETE", schema: "public", table: "snaps" }, (payload) => {
      const id = payload.old && payload.old.id;
      if (id && state.snapsById[id]) {
        delete state.snapsById[id];
        refreshStreakUi();
      }
    })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "streak_days", filter: `couple_id=eq.${state.coupleId}` }, (payload) => {
      addStreakDay(payload.new.day, payload.new.device_id);
    })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "wishes", filter: `couple_id=eq.${state.coupleId}` }, (payload) => {
      const isNew = !state.wishesById[payload.new.id];
      addWishMarker(payload.new);
      if (isNew && payload.new.created_by !== state.deviceId) {
        toast(`${partnerLabel(true)} agregó ${payload.new.place_name || "un lugar"} a su wishlist`, "star", 3600);
        vibrate([40, 50, 40]);
      }
    })
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "wishes", filter: `couple_id=eq.${state.coupleId}` }, (payload) => {
      const before = state.wishesById[payload.new.id];
      addWishMarker(payload.new);
      if (before && !before.done_at && payload.new.done_at) {
        toast(`¡Cumplieron un lugar de su wishlist: ${payload.new.place_name || "un lugar"}!`, "star", 3600);
        confetti(60);
      }
    })
    .on("postgres_changes", { event: "DELETE", schema: "public", table: "wishes" }, (payload) => {
      const old = payload.old || {};
      if (old.id && state.wishesById[old.id]) removeWish(old.id);
    })
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "couples", filter: `id=eq.${state.coupleId}` }, (payload) => {
      const before = state.couple ? state.couple.explore_mode : null;
      state.couple = { ...(state.couple || {}), ...payload.new };
      if (before !== state.couple.explore_mode) {
        applyExploreMode();
        checkAchievements();
        toast(state.couple.explore_mode ? "Su mapa ahora es por descubrir" : "Su mapa ahora es completo", state.couple.explore_mode ? "compass" : "map", 3400);
      }
    })
    .on("postgres_changes", { event: "DELETE", schema: "public", table: "dates" }, (payload) => {
      const old = payload.old || {};
      if (old.id && state.datesById[old.id]) removeDateMarker(old.id);
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "locations", filter: `couple_id=eq.${state.coupleId}` }, (payload) => {
      const row = payload.new || {};
      if (!row.device_id || row.device_id === state.deviceId) return;
      applyPartnerLoc(row);
    })
    .on("postgres_changes", { event: "DELETE", schema: "public", table: "devices" }, (payload) => {
      const old = payload.old || {};
      if (state.unlinking || !old.id) return;
      if (old.id === state.deviceId) leaveLocally("partner");
      else if (old.id === state.partnerId) checkStillLinked();
    })
    .subscribe((status) => {
      if (status === "SUBSCRIBED") {
        if (sync.joinedOnce) resync();
        sync.joinedOnce = true;
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        sync.broken = true;
      }
    });
}

const sync = { busy: false, last: 0, joinedOnce: false, broken: false, etag: null, notified: false, checking: false };

function rtFire(key, payload) {
  const fn = state.rt && state.rt[key];
  if (!fn) return;
  try {
    fn(payload);
  } catch (e) {}
}

function rowChanged(row, prev) {
  return Object.keys(row).some((k) => JSON.stringify(row[k]) !== JSON.stringify(prev[k]));
}

function diffTable(table, rows, byId, onGone) {
  const seen = new Set();
  rows.forEach((row) => {
    seen.add(row.id);
    const prev = byId[row.id];
    if (!prev) rtFire(`${table}:INSERT`, { new: row, old: {} });
    else if (rowChanged(row, prev)) rtFire(`${table}:UPDATE`, { new: row, old: prev });
  });
  Object.keys(byId).forEach((id) => {
    if (!seen.has(id)) onGone(id);
  });
}

function removeMissionLocal(id) {
  const marker = state.markers["s_" + id];
  if (marker) marker.remove();
  delete state.markers["s_" + id];
  delete state.missionsById[id];
  updateBadge();
}

function reconnectRealtime() {
  const ch = state.channel;
  const st = ch && ch.state;
  if (!sync.broken && (!st || st === "joined" || st === "joining")) return;
  sync.broken = false;
  sync.joinedOnce = false;
  try {
    if (ch) supabase.removeChannel(ch);
  } catch (e) {}
  subscribeRealtime();
  subscribeExtras();
}

async function resync() {
  if (!state.loaded || sync.busy || state.leaving || state.unlinking || !state.coupleId) return;
  if (Date.now() - sync.last < 3000) return;
  sync.busy = true;
  sync.last = Date.now();
  try {
    const byCouple = (t) => supabase.from(t).select("*").eq("couple_id", state.coupleId);
    const res = await Promise.all([
      byCouple("memories"),
      byCouple("missions"),
      byCouple("dates"),
      byCouple("wishes"),
      supabase.from("couples").select("*").eq("id", state.coupleId).maybeSingle(),
      supabase.from("streak_days").select("day, device_id").eq("couple_id", state.coupleId).order("day", { ascending: false }).limit(1000),
      supabase.from("snaps").select("*").eq("couple_id", state.coupleId).order("created_at", { ascending: false }).limit(60)
    ]);
    if (res.some((r) => r.error)) return;
    const [memories, missions, dates, wishes, couple, days, snaps] = res.map((r) => r.data);
    if (!couple) {
      checkStillLinked();
      return;
    }
    if (state.couple && rowChanged(couple, state.couple)) rtFire("couples:UPDATE", { new: couple, old: state.couple });
    diffTable("memories", memories || [], state.memoriesById, (id) => removeMemoryLocal(id));
    diffTable("missions", missions || [], state.missionsById, removeMissionLocal);
    diffTable("dates", dates || [], state.datesById, (id) => removeDateMarker(id));
    diffTable("wishes", wishes || [], state.wishesById, (id) => removeWish(id));
    (days || []).forEach((r) => {
      const set = state.streakDays && state.streakDays.get(r.day);
      if (!set || !set.has(r.device_id)) rtFire("streak_days:INSERT", { new: r, old: {} });
    });
    const snapRows = snaps || [];
    const oldest = snapRows.length ? snapRows[snapRows.length - 1].created_at : null;
    diffTable("snaps", snapRows, state.snapsById, (id) => {
      const prev = state.snapsById[id];
      if (snapRows.length >= 60 && prev && oldest && prev.created_at < oldest) return;
      rtFire("snaps:DELETE", { new: {}, old: { id } });
    });
    loadPartner();
    loadLocations();
    loadPet();
    loadGifts();
    loadExtras().then(() => { refreshDaysSheet(); refreshCapsSheet(); });
    loadQuota();
    checkAchievements();
    saveSnapshot();
  } catch (e) {
  } finally {
    sync.busy = false;
  }
}

async function readVersion() {
  const tag = async (url) => {
    const r = await fetch(url, { method: "HEAD", cache: "no-store" });
    if (!r.ok) return null;
    return r.headers.get("etag") || r.headers.get("last-modified");
  };
  try {
    const base = location.pathname.replace(/[^/]*$/, "");
    const [page, js] = await Promise.all([tag(location.pathname), tag(base + "app.js")]);
    if (!page && !js) return null;
    return `${page}|${js}`;
  } catch (e) {
    return null;
  }
}

async function checkVersion() {
  if (sync.notified || sync.checking) return;
  sync.checking = true;
  const v = await readVersion();
  sync.checking = false;
  if (!v) return;
  if (!sync.etag) {
    sync.etag = v;
    return;
  }
  if (v === sync.etag) return;
  sync.notified = true;
  toast("Hay una versión nueva de la app. Toca para actualizar", "sparkles", 8000);
  const t = document.getElementById("toast");
  t.onclick = () => location.reload();
}

function onResume() {
  if (document.visibilityState !== "visible" || !state.coupleId) return;
  reconnectRealtime();
  resync();
  checkVersion();
  flushQueue();
}

document.addEventListener("visibilitychange", onResume);
window.addEventListener("online", onResume);
window.addEventListener("pageshow", (e) => {
  if (e.persisted) onResume();
});
window.addEventListener("focus", onResume);

function openPlaceSheet(latlng, headHtml = null) {
  const backdrop = openSheet(`
    ${headHtml || `<h2>¿Qué quieres dejar aquí?</h2>
    <div class="sub">Elige qué hacer en este lugar del mapa</div>`}
    <div class="choice-row">
      <button class="choice-card" id="choice-memory">
        <div class="ico-box">${icon("letter")}</div>
        <div>
          <div class="label">Dejar un recuerdo</div>
          <div class="desc">Foto, nota o canción que marque este momento</div>
        </div>
      </button>
      <button class="choice-card" id="choice-mission">
        <div class="ico-box alt">${icon("target")}</div>
        <div>
          <div class="label">Pedir una misión</div>
          <div class="desc">Mándale un encargo a tu pareja en este lugar</div>
        </div>
      </button>
      <button class="choice-card" id="choice-date">
        <div class="ico-box date">${icon("calendarHeart")}</div>
        <div>
          <div class="label">Agendar una cita</div>
          <div class="desc">Elige día y hora para verse aquí</div>
        </div>
      </button>
      <button class="choice-card" id="choice-wish">
        <div class="ico-box wish">${icon("star", true)}</div>
        <div>
          <div class="label">Guardar en wishlist</div>
          <div class="desc">Un lugar al que quieren ir algún día</div>
        </div>
      </button>
      <button class="choice-card" id="choice-gift">
        <div class="ico-box gift">${icon("gift")}</div>
        <div>
          <div class="label">Dejar un regalo</div>
          <div class="desc">Una sorpresa que tu pareja abre en este lugar</div>
        </div>
      </button>
    </div>
  `);
  const closeBtn = backdrop.querySelector("#close-detail");
  if (closeBtn) closeBtn.addEventListener("click", closeSheet);
  backdrop.querySelector("#choice-memory").addEventListener("click", () => openMemoryForm(latlng));
  backdrop.querySelector("#choice-mission").addEventListener("click", () => openMissionForm(latlng));
  backdrop.querySelector("#choice-date").addEventListener("click", () => openDateForm(latlng));
  backdrop.querySelector("#choice-wish").addEventListener("click", () => openWishForm(latlng));
  backdrop.querySelector("#choice-gift").addEventListener("click", () => openGiftDrop(latlng));
}

function placeNameFor(latlng) {
  return latlng.name ? Promise.resolve(latlng.name) : reverseGeocode(latlng.lat, latlng.lng);
}

function placeSub(latlng, fallback) {
  return latlng.name
    ? `${icon("pin")}<span>${escapeHtml(latlng.name)}</span>`
    : `${icon("pin")}<span>${escapeHtml(fallback)}</span>`;
}

function openMemoryForm(latlng) {
  let photoFile = null;
  let video = null;
  let posterUrl = null;
  const backdrop = openSheet(`
    <h2>${icon("letter")} Dejar un recuerdo</h2>
    <div class="sub">${latlng.name ? placeSub(latlng) : "Se guardará justo en este punto del mapa"}</div>
    <div class="field">
      <div class="photo-pick" id="photo-pick"></div>
      <input type="file" accept="image/*,video/*" id="input-photo" style="display:none;">
      <div class="vid-trim hidden" id="vid-trim"></div>
    </div>
    <div class="field">
      <label>Nota</label>
      <textarea id="input-note" placeholder="¿Qué pasó aquí?"></textarea>
    </div>
    <div class="field">
      <label>Nota de voz (opcional)</label>
      <div class="rec-box" id="mem-rec"></div>
    </div>
    <div class="field">
      <label>Canción (nombre o link)</label>
      <input id="input-song" placeholder="Ej: Perfect - Ed Sheeran">
    </div>
    ${pinGiftFieldHtml()}
    <button class="big-btn btn-pink" id="btn-save-memory">${icon("heart")}<span>Guardar recuerdo</span></button>
  `);
  const recorder = createRecorder(backdrop.querySelector("#mem-rec"));
  state.recorder = recorder;
  const pinGift = bindPinGift(backdrop);

  const pick = backdrop.querySelector("#photo-pick");
  const fileInput = backdrop.querySelector("#input-photo");
  const trim = backdrop.querySelector("#vid-trim");
  const emptyPick = () => {
    pick.style.backgroundImage = "";
    pick.classList.remove("has-photo", "has-video", "busy");
    pick.innerHTML = `<span class="big-ico">${icon("camera")}</span><div>Toca para agregar una foto o un video</div><div class="pick-hint">Videos de hasta ${VIDEO_MAX_S} segundos</div>`;
  };
  const dropVideo = () => {
    if (video) URL.revokeObjectURL(video.meta.url);
    if (posterUrl) URL.revokeObjectURL(posterUrl);
    video = null;
    posterUrl = null;
    trim.classList.add("hidden");
    trim.innerHTML = "";
  };
  const clipLen = () => (video ? Math.min(VIDEO_MAX_S, video.meta.duration - video.start) : 0);
  const showPoster = async () => {
    if (!video) return;
    const cur = video;
    const blob = await videoFrame(cur.meta, Math.min(cur.start + 0.4, cur.meta.duration / 2 + cur.start));
    if (video !== cur) return;
    cur.poster = blob;
    if (posterUrl) URL.revokeObjectURL(posterUrl);
    posterUrl = blob ? URL.createObjectURL(blob) : null;
    pick.style.backgroundImage = posterUrl ? `url(${posterUrl})` : "";
    pick.classList.remove("busy");
    pick.classList.add("has-photo", "has-video");
    pick.innerHTML = `<span class="vid-badge">${icon("play")}<span>${videoClock(clipLen())}</span></span><span class="vid-change">Cambiar</span>`;
  };
  emptyPick();
  pick.addEventListener("click", () => fileInput.click());

  const handleVideo = async (f) => {
    dropVideo();
    photoFile = null;
    pick.style.backgroundImage = "";
    pick.classList.remove("has-photo", "has-video");
    pick.classList.add("busy");
    pick.innerHTML = `${spinner()}<div>Abriendo video…</div>`;
    let meta;
    try {
      meta = await loadVideoMeta(f);
    } catch (e) {
      emptyPick();
      toast("No se pudo abrir ese video. Prueba con otro", "alert", 4200);
      return;
    }
    const tooLong = meta.duration > VIDEO_MAX_S + 0.5;
    const canCut = !!pickVideoMime();
    if (tooLong && !canCut) {
      URL.revokeObjectURL(meta.url);
      emptyPick();
      toast(`Tu video dura ${videoClock(meta.duration)}. Recórtalo a ${VIDEO_MAX_S} segundos en tu galería e inténtalo otra vez`, "alert", 5600);
      return;
    }
    if (!tooLong && !canCut && f.size > VIDEO_HARD_MAX) {
      URL.revokeObjectURL(meta.url);
      emptyPick();
      toast("Ese video pesa demasiado. Prueba con uno más corto", "alert", 4600);
      return;
    }
    video = { meta, start: 0, poster: null };
    if (tooLong) {
      const max = Math.max(0, meta.duration - VIDEO_MAX_S);
      trim.innerHTML = `
        <div class="vt-top"><span>${icon("film")}Elige qué ${VIDEO_MAX_S} segundos guardar</span><strong id="vt-range">0:00 – ${videoClock(VIDEO_MAX_S)}</strong></div>
        <input type="range" id="vt-start" min="0" max="${max.toFixed(1)}" step="0.1" value="0" aria-label="Inicio del video">
        <div class="vt-hint">Tu video dura ${videoClock(meta.duration)}. Solo se guarda la parte que elijas.</div>`;
      trim.classList.remove("hidden");
      const range = trim.querySelector("#vt-start");
      const label = trim.querySelector("#vt-range");
      let t = 0;
      range.addEventListener("input", () => {
        if (!video) return;
        video.start = Number(range.value) || 0;
        label.textContent = `${videoClock(video.start)} – ${videoClock(video.start + clipLen())}`;
        clearTimeout(t);
        t = setTimeout(showPoster, 220);
      });
    }
    await showPoster();
  };

  fileInput.addEventListener("change", () => {
    const f = fileInput.files[0];
    fileInput.value = "";
    if (!f) return;
    if (/^video\//.test(f.type) || /\.(mov|mp4|m4v|webm|3gp|mkv)$/i.test(f.name || "")) {
      handleVideo(f);
      return;
    }
    dropVideo();
    photoFile = f;
    const reader = new FileReader();
    reader.onload = () => {
      pick.style.backgroundImage = `url(${reader.result})`;
      pick.classList.remove("has-video", "busy");
      pick.innerHTML = `<span class="vid-change">Cambiar</span>`;
      pick.classList.add("has-photo");
    };
    reader.readAsDataURL(f);
  });

  const gone = new MutationObserver(() => {
    if (!backdrop.isConnected) {
      gone.disconnect();
      dropVideo();
    }
  });
  gone.observe(document.body, { childList: true });

  backdrop.querySelector("#btn-save-memory").addEventListener("click", async (e) => {
    const note = backdrop.querySelector("#input-note").value.trim();
    const song = backdrop.querySelector("#input-song").value.trim();
    const voiceBlob = recorder.blob;
    if (!note && !song && !photoFile && !video && !voiceBlob) {
      toast("Agrega al menos una foto, video, nota, audio o canción", "alert");
      return;
    }
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.innerHTML = spinner();
    const clip = video;
    const videoJob = clip ? prepareVideo(clip.meta, clip.start, (p) => {
      btn.innerHTML = `${spinner()}<span>Preparando video ${Math.round(p * 100)}%</span>`;
    }) : null;
    if (videoJob) videoJob.catch(() => {});
    let item = null;
    let videoNote = null;
    const keepOffline = async () => {
      await queueMemory(item);
      closeSheet();
      toast("Sin señal: tu recuerdo quedó guardado y se sube solo cuando vuelva la conexión", "cloudOff", 4800);
      const pt = screenPoint(item.lat, item.lng);
      heartBurst(pt.x, pt.y - 20, 12);
      vibrate(40);
    };
    try {
      const prepared = videoJob ? await videoJob : null;
      const videoBlob = prepared ? prepared.blob : null;
      videoNote = prepared ? prepared.note : null;
      if (videoBlob) btn.innerHTML = `${spinner()}<span>Subiendo video…</span>`;
      item = {
        id: newMemoryId(),
        couple: state.coupleId,
        author: state.deviceId,
        lat: latlng.lat,
        lng: latlng.lng,
        place_name: latlng.name || null,
        note: note || null,
        song: song || null,
        cat: latlng.catKey || null,
        gift: pinGift(),
        photo: photoFile ? await compressImage(photoFile) : null,
        video: videoBlob,
        poster: videoBlob && clip.poster ? clip.poster : null,
        voice: voiceBlob || null,
        created_at: new Date().toISOString()
      };
      if (isOffline()) {
        await keepOffline();
        return;
      }
      const saved = await uploadMemory(item);
      addMemoryMarker(saved);
      closeSheet();
      toast("Recuerdo guardado en el mapa", "heart");
      if (videoNote) setTimeout(() => toast(videoNote, "film", 7000), 3400);
      const pt = screenPoint(saved.lat, saved.lng);
      heartBurst(pt.x, pt.y - 20, 18);
      vibrate(40);
    } catch (err) {
      if (item && isNetworkError(err)) {
        try {
          await keepOffline();
          return;
        } catch (e2) {}
      }
      toast(saveErrorText(err, "No se pudo guardar. Intenta de nuevo."), "alert", 5600);
      if (err && err.code === "quota") document.getElementById("toast").onclick = () => openSpaceManager();
      btn.disabled = false;
      btn.innerHTML = `${icon("heart")}<span>Guardar recuerdo</span>`;
    }
  });
}

function openMemoryDetail(row) {
  const author = row.author_device === state.deviceId ? "ti" : (state.partnerName || "tu pareja");
  const anniv = anniversaryLabel(row.created_at);
  const trip = outing.active && outing.active.stops.some((st) => st.mems.some((m) => m.id === row.id)) ? null : outingFor(row.id);
  const backdrop = openSheet(`
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <h2>${icon("heart", true)} Un recuerdo de ustedes</h2>
    <div class="meta-line">${row.place_name ? escapeHtml(row.place_name) + " · " : ""}${formatDate(row.created_at)} · dejado por ${escapeHtml(author)}</div>
    ${anniv ? `<div class="place-pill">${icon("history")}${escapeHtml(anniv.label)} · un día como hoy</div>` : ""}
    ${pinGiftBadgeHtml(row)}
    ${row.photo_url && safeUrl(row.photo_url) ? `<button class="detail-photo-wrap" id="btn-photo" aria-label="Ver foto completa"><img class="detail-photo" data-media="${escapeHtml(row.photo_url)}" alt=""><span class="zoom-hint">${icon("expand")}Ver foto</span></button>` : ""}
    ${row.video_url && safeUrl(row.video_url) ? `<div class="detail-video"><video controls playsinline preload="metadata" data-media="${escapeHtml(row.video_url)}"${row.video_poster && safeUrl(row.video_poster) ? ` data-poster="${escapeHtml(row.video_poster)}"` : ""}></video></div>${canDownload() ? `<button class="link-btn dl-video" id="btn-dl-video">${icon("download")}<span>Descargar video</span></button>` : ""}` : ""}
    ${row.note ? `<p class="love-note">“${escapeHtml(row.note)}”</p>` : ""}
    ${row.voice_url && safeUrl(row.voice_url) ? voicePlayerHtml(row.voice_url) : ""}
    ${row.song ? songHtml(row.song) : ""}
    ${trip ? `<button class="big-btn btn-pink" id="btn-outing-memory">${icon("route")}<span>Ver el recorrido de ese día · ${trip.stops.length} lugares</span></button>` : ""}
    <button class="big-btn btn-ghost" id="btn-directions-memory">${icon("navigate")}<span>Cómo llegar</span></button>
    <button class="link-btn mem-manage" id="btn-manage-memory">${icon("trash")}<span>${memoryMedia(row).length ? "Borrar o quitar archivos" : "Borrar recuerdo"}</span></button>
  `);
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  backdrop.querySelector("#btn-manage-memory").addEventListener("click", () => openMemoryManage(row));
  bindPinGiftBadge(backdrop, "memory", row, (r) => openMemoryDetail(state.memoriesById[r.id] || r));
  const dlVid = backdrop.querySelector("#btn-dl-video");
  if (dlVid) dlVid.addEventListener("click", () => downloadMedia(row.video_url, "video"));
  const tripBtn = backdrop.querySelector("#btn-outing-memory");
  if (tripBtn) {
    tripBtn.addEventListener("click", () => {
      const idx = trip.stops.findIndex((st) => st.mems.some((m) => m.id === row.id));
      showOuting(trip, idx > 0 ? idx : null);
    });
  }
  backdrop.querySelector("#btn-directions-memory").addEventListener("click", () => {
    window.open(mapsUrl(row.lat, row.lng), "_blank");
  });
  const photoBtn = backdrop.querySelector("#btn-photo");
  if (photoBtn) {
    photoBtn.addEventListener("click", () => {
      const caption = `${row.note ? `<p class="love-note">“${escapeHtml(row.note)}”</p>` : ""}<div class="meta">${row.place_name ? escapeHtml(row.place_name) + " · " : ""}${formatDate(row.created_at)}</div>`;
      openLightbox(row.photo_url, photoBtn.querySelector("img"), caption);
    });
  }
}

const MEDIA_KINDS = {
  photo: { fields: ["photo_url"], icon: "image", noun: "la foto", label: "Foto" },
  video: { fields: ["video_url", "video_poster"], icon: "film", noun: "el video", label: "Video" },
  voice: { fields: ["voice_url"], icon: "mic", noun: "la nota de voz", label: "Nota de voz" }
};

function memoryMedia(row) {
  return Object.keys(MEDIA_KINDS).filter((k) => row && row[MEDIA_KINDS[k].fields[0]]);
}

function memCover(m) {
  if (!m) return "";
  if (m.photo_url && safeUrl(m.photo_url)) return m.photo_url;
  if (m.video_url && m.video_poster && safeUrl(m.video_poster)) return m.video_poster;
  return "";
}

function memoryIsEmpty(m) {
  return !m.note && !m.song && !m.photo_url && !m.video_url && !m.voice_url;
}

function memoryFiles(row, kinds) {
  const out = [];
  kinds.forEach((k) => MEDIA_KINDS[k].fields.forEach((f) => {
    const p = row[f] ? storagePath(row[f]) : null;
    if (p) out.push(p);
  }));
  return out;
}

async function removeFiles(paths) {
  const list = [...new Set(paths.filter(Boolean))];
  if (!list.length) return;
  const bucket = supabase.storage.from("memories");
  for (let i = 0; i < list.length; i += 100) {
    try {
      await bucket.remove(list.slice(i, i + 100));
    } catch (e) {}
  }
  loadQuota();
}

function applyMemoryRow(row) {
  const prev = state.memoriesById[row.id];
  if (!prev) {
    addMemoryMarker(row);
    return;
  }
  state.memoriesById[row.id] = row;
  if ((prev.gift || null) !== (row.gift || null)) {
    const marker = state.markers["m_" + row.id];
    if (marker) marker.remove();
    state.markers["m_" + row.id] = pinMarker(row, "memory", "mk-memory", "heart", () => openMemoryDetail(state.memoriesById[row.id] || row));
  }
  scheduleRefresh();
}

function removeMemoryLocal(id) {
  const marker = state.markers["m_" + id];
  if (marker) marker.remove();
  delete state.markers["m_" + id];
  if (!state.memoriesById[id]) return;
  delete state.memoriesById[id];
  if (outing.active && outing.active.stops.some((st) => st.mems.some((m) => m.id === id))) clearOuting();
  scheduleRefresh();
}

async function deleteMemory(row) {
  const files = memoryFiles(row, Object.keys(MEDIA_KINDS));
  const { error } = await supabase.from("memories").delete().eq("id", row.id);
  if (error) throw error;
  removeMemoryLocal(row.id);
  await removeFiles(files);
  return { deleted: true };
}

async function stripMemoryMedia(row, kinds) {
  const patch = {};
  kinds.forEach((k) => MEDIA_KINDS[k].fields.forEach((f) => {
    if (row[f]) patch[f] = null;
  }));
  if (!Object.keys(patch).length) return { deleted: false };
  const next = { ...row, ...patch };
  if (memoryIsEmpty(next)) return deleteMemory(row);
  const files = memoryFiles(row, kinds);
  const { error } = await supabase.from("memories").update(patch).eq("id", row.id);
  if (error) throw error;
  applyMemoryRow(next);
  await removeFiles(files);
  return { deleted: false, row: next };
}

function armButton(btn, confirmText, run) {
  const idle = btn.innerHTML;
  let armed = 0;
  btn.addEventListener("click", async () => {
    if (btn.disabled) return;
    if (!armed) {
      armed = setTimeout(() => {
        armed = 0;
        btn.classList.remove("armed");
        btn.innerHTML = idle;
      }, 4000);
      btn.classList.add("armed");
      btn.innerHTML = `${icon("alert")}<span>${confirmText}</span>`;
      vibrate(20);
      return;
    }
    clearTimeout(armed);
    armed = 0;
    btn.disabled = true;
    btn.innerHTML = spinner();
    try {
      await run();
    } catch (e) {
      btn.disabled = false;
      btn.classList.remove("armed");
      btn.innerHTML = idle;
      toast(isNetworkError(e) ? "Necesitas conexión para borrar" : "No se pudo borrar. Intenta de nuevo", "alert", 4000);
    }
  });
}

function openMemoryManage(row) {
  const cur = state.memoriesById[row.id] || row;
  const kinds = memoryMedia(cur);
  const opts = kinds.map((k) => {
    const left = memoryIsEmpty({ ...cur, ...Object.fromEntries(MEDIA_KINDS[k].fields.map((f) => [f, null])) });
    return `<button class="mm-opt" data-kind="${k}">
      <span class="mm-ico">${icon(MEDIA_KINDS[k].icon)}</span>
      <span class="mm-txt"><strong>Quitar ${MEDIA_KINDS[k].noun}</strong><small>${left ? "Es lo único que tiene, así que se borra el recuerdo" : "El recuerdo se queda en el mapa con lo demás"}</small></span>
    </button>`;
  }).join("");
  const backdrop = openSheet(`
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <h2>${icon("trash")} Borrar del recuerdo</h2>
    <div class="sub">Lo que borren desaparece para siempre en los dos teléfonos y libera espacio.</div>
    ${opts ? `<div class="mm-list">${opts}</div>` : ""}
    <button class="big-btn btn-danger-fill" id="mm-all">${icon("trash")}<span>Borrar el recuerdo completo</span></button>
    <button class="big-btn btn-ghost" id="mm-back">${icon("chevronLeft")}<span>Volver</span></button>
  `);
  const back = () => {
    const now = state.memoriesById[cur.id];
    if (now) openMemoryDetail(now);
    else closeSheet();
  };
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  backdrop.querySelector("#mm-back").addEventListener("click", back);
  backdrop.querySelectorAll(".mm-opt").forEach((b) => {
    armButton(b, `Toca otra vez para quitar ${MEDIA_KINDS[b.dataset.kind].noun}`, async () => {
      const res = await stripMemoryMedia(state.memoriesById[cur.id] || cur, [b.dataset.kind]);
      if (res.deleted) {
        closeSheet();
        toast("Recuerdo borrado", "trash");
      } else {
        toast(`Listo, quitaron ${MEDIA_KINDS[b.dataset.kind].noun}`, "trash");
        openMemoryDetail(res.row);
      }
    });
  });
  armButton(backdrop.querySelector("#mm-all"), "Toca otra vez para borrarlo", async () => {
    await deleteMemory(state.memoriesById[cur.id] || cur);
    closeSheet();
    toast("Recuerdo borrado", "trash");
  });
}

function openVideoLightbox(m, onMap = null) {
  const lb = document.createElement("div");
  lb.className = "lightbox lb-video";
  const caption = photoCaption(m);
  lb.innerHTML = `
    <div class="lb-top">
      <div class="lb-group">${canDownload() ? `<button class="lb-btn" id="lb-dl" aria-label="Descargar">${icon("download")}</button>` : ""}${onMap ? `<button class="lb-btn" id="lb-map" aria-label="Ver en el mapa">${icon("pin")}</button>` : ""}</div>
      <button class="lb-btn" id="lb-close" aria-label="Cerrar">${icon("x")}</button>
    </div>
    <div class="lb-stage"><video controls autoplay playsinline data-media="${escapeHtml(m.video_url)}"${m.video_poster ? ` data-poster="${escapeHtml(m.video_poster)}"` : ""}></video></div>
    ${caption ? `<div class="lb-caption">${caption}</div>` : ""}
  `;
  document.body.appendChild(lb);
  const close = () => {
    document.removeEventListener("keydown", onKey);
    const v = lb.querySelector("video");
    if (v) v.pause();
    lb.classList.add("closing");
    setTimeout(() => lb.remove(), 280);
  };
  const onKey = (e) => {
    if (e.key === "Escape") close();
  };
  document.addEventListener("keydown", onKey);
  lb.querySelector("#lb-close").addEventListener("click", close);
  const dlBtn = lb.querySelector("#lb-dl");
  if (dlBtn) dlBtn.addEventListener("click", () => downloadMedia(m.video_url, "video"));
  const mapBtn = lb.querySelector("#lb-map");
  if (mapBtn) mapBtn.addEventListener("click", () => {
    close();
    onMap();
  });
}

function openLightbox(src, thumb, captionHtml, onMap = null) {
  const lb = document.createElement("div");
  lb.className = "lightbox";
  lb.innerHTML = `
    <div class="lb-top">
      <div class="lb-group">
        ${canDownload() ? `<button class="lb-btn" id="lb-dl" aria-label="Descargar">${icon("download")}</button>` : ""}
        ${onMap ? `<button class="lb-btn" id="lb-map" aria-label="Ver en el mapa">${icon("pin")}</button>` : ""}
      </div>
      <button class="lb-btn" id="lb-close" aria-label="Cerrar">${icon("x")}</button>
    </div>
    <div class="lb-stage"><img data-media="${escapeHtml(src)}" alt=""></div>
    ${captionHtml ? `<div class="lb-caption">${captionHtml}</div>` : ""}
  `;
  document.body.appendChild(lb);
  const stage = lb.querySelector(".lb-stage");
  const img = lb.querySelector("img");
  let scale = 1;
  let tx = 0;
  let ty = 0;
  let closing = false;
  const pts = new Map();
  let start = null;
  let lastTap = 0;
  let moved = false;

  const apply = (animate) => {
    img.style.transition = animate ? "" : "none";
    img.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
  };

  const thumbTransform = () => {
    if (!thumb || !thumb.isConnected) return null;
    const a = thumb.getBoundingClientRect();
    const b = img.getBoundingClientRect();
    if (!b.width || !a.width) return null;
    const k = Math.max(a.width / b.width, a.height / b.height);
    return `translate(${a.left + a.width / 2 - (b.left + b.width / 2)}px, ${a.top + a.height / 2 - (b.top + b.height / 2)}px) scale(${k})`;
  };

  const intro = () => {
    const from = thumbTransform();
    if (!from) return;
    img.style.transition = "none";
    img.style.transform = from;
    void img.offsetWidth;
    img.style.transition = "";
    img.style.transform = "";
  };
  if (img.complete && img.naturalWidth) intro();
  else img.addEventListener("load", intro, { once: true });

  const close = () => {
    if (closing) return;
    closing = true;
    document.removeEventListener("keydown", onKey);
    const to = scale === 1 && Math.abs(ty) < 40 ? thumbTransform() : null;
    if (to) {
      img.style.transition = "transform .3s cubic-bezier(.4, 0, .2, 1)";
      img.style.transform = to;
    }
    lb.classList.add("closing");
    setTimeout(() => lb.remove(), 280);
  };

  const onKey = (e) => {
    if (e.key === "Escape") close();
  };
  document.addEventListener("keydown", onKey);
  lb.querySelector("#lb-close").addEventListener("click", close);
  const dlBtn = lb.querySelector("#lb-dl");
  if (dlBtn) dlBtn.addEventListener("click", () => downloadMedia(src, "foto"));
  const mapBtn = lb.querySelector("#lb-map");
  if (mapBtn) {
    mapBtn.addEventListener("click", () => {
      close();
      onMap();
    });
  }

  const snapshot = () => {
    const arr = [...pts.values()].map((p) => ({ ...p }));
    return {
      scale, tx, ty, arr,
      dist: arr.length > 1 ? Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y) : 0
    };
  };

  const toggleZoom = (x, y) => {
    if (scale > 1) {
      scale = 1; tx = 0; ty = 0;
    } else {
      const r = img.getBoundingClientRect();
      scale = 2.5;
      tx = (r.left + r.width / 2 - x) * (scale - 1);
      ty = (r.top + r.height / 2 - y) * (scale - 1);
    }
    apply(true);
  };

  stage.addEventListener("pointerdown", (e) => {
    stage.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    start = snapshot();
    if (pts.size === 1) moved = false;
  });

  stage.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId) || !start) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const arr = [...pts.values()];
    if (arr.length > 1 && start.dist) {
      moved = true;
      const d = Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y);
      scale = Math.min(4, Math.max(1, start.scale * (d / start.dist)));
      apply(false);
    } else if (arr.length === 1 && start.arr.length === 1) {
      const dx = arr[0].x - start.arr[0].x;
      const dy = arr[0].y - start.arr[0].y;
      if (Math.abs(dx) + Math.abs(dy) > 6) moved = true;
      if (scale > 1) {
        tx = start.tx + dx;
        ty = start.ty + dy;
      } else {
        tx = 0;
        ty = dy;
        lb.style.backgroundColor = `rgba(12, 4, 26, ${Math.max(0.35, 0.94 - Math.abs(dy) / 500)})`;
      }
      apply(false);
    }
  });

  const end = (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pts.size) {
      start = snapshot();
      return;
    }
    if (scale <= 1.02) {
      if (Math.abs(ty) > 110) {
        close();
        return;
      }
      scale = 1; tx = 0; ty = 0;
      lb.style.backgroundColor = "";
      apply(true);
    }
    if (!moved && e.type === "pointerup") {
      const now = Date.now();
      if (now - lastTap < 300) {
        lastTap = 0;
        toggleZoom(e.clientX, e.clientY);
      } else {
        lastTap = now;
        const onImg = e.target === img;
        if (!onImg && scale === 1) setTimeout(() => { if (lastTap === now) close(); }, 300);
      }
    }
  };
  stage.addEventListener("pointerup", end);
  stage.addEventListener("pointercancel", end);

  lb.addEventListener("wheel", (e) => {
    e.preventDefault();
    scale = Math.min(4, Math.max(1, scale * (e.deltaY < 0 ? 1.15 : 0.87)));
    if (scale === 1) { tx = 0; ty = 0; }
    apply(true);
  }, { passive: false });
}

function openMissionForm(latlng) {
  if (!state.partnerId) {
    closeSheet();
    toast("Tu pareja todavía no se une con el código. Compártelo primero.", "link");
    return;
  }
  const catPreset = { cafe: "coffee", sweet: "coffee", bar: "drink", shop: "shop", market: "shop", mall: "shop" };
  let selected = catPreset[latlng.catKey] || "coffee";
  const backdrop = openSheet(`
    <h2>${icon("target")} Pedir una misión</h2>
    <div class="sub" id="mission-place">${placeSub(latlng, "Ubicando el lugar...")}</div>
    <div class="chip-row" id="chip-row">
      ${MISSION_PRESETS.map((p) => `<button class="chip ${p.key === selected ? "active" : ""}" data-key="${p.key}">${icon(p.icon)}${p.label}</button>`).join("")}
    </div>
    <div class="field" id="custom-title-field" style="display:none;">
      <label>¿Qué necesitas?</label>
      <input id="input-custom-title" placeholder="Ej: Recoge mi ropa de la tintorería">
    </div>
    <div class="field">
      <label>Nota para tu pareja (opcional)</label>
      <textarea id="input-mission-note" placeholder="Ej: Un americano con hielo, por favor"></textarea>
    </div>
    <button class="big-btn btn-primary" id="btn-send-mission">${icon("navigate")}<span>Enviar misión a mi pareja</span></button>
  `);

  const placePromise = placeNameFor(latlng);
  placePromise.then((name) => {
    const el = backdrop.querySelector("#mission-place span");
    if (el) el.textContent = name || "Ubicación elegida en el mapa";
  });

  backdrop.querySelectorAll("#chip-row .chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      selected = chip.dataset.key;
      backdrop.querySelectorAll(".chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      backdrop.querySelector("#custom-title-field").style.display = selected === "custom" ? "block" : "none";
    });
  });

  backdrop.querySelector("#btn-send-mission").addEventListener("click", async (e) => {
    let title;
    if (selected === "custom") {
      title = backdrop.querySelector("#input-custom-title").value.trim();
      if (!title) {
        toast("Escribe qué necesitas", "alert");
        return;
      }
    } else {
      title = MISSION_PRESETS.find((p) => p.key === selected).label;
    }
    const note = backdrop.querySelector("#input-mission-note").value.trim();
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.innerHTML = spinner();
    try {
      const placeName = await placePromise;
      const { data: saved, error } = await supabase.from("missions").insert({
        couple_id: state.coupleId,
        requested_by: state.deviceId,
        assigned_to: state.partnerId,
        lat: latlng.lat,
        lng: latlng.lng,
        place_name: placeName,
        title,
        note: note || null,
        icon: selected,
        status: "pending"
      }).select().single();
      if (error) throw error;
      addMissionMarker(saved, false);
      closeSheet();
      toast("Misión enviada", "target");
      const pt = screenPoint(saved.lat, saved.lng);
      heartBurst(pt.x, pt.y - 20, 10);
      vibrate(40);
    } catch (err) {
      toast("No se pudo enviar la misión.", "alert");
      btn.disabled = false;
      btn.innerHTML = `${icon("navigate")}<span>Enviar misión a mi pareja</span>`;
    }
  });
}

function openMissionDetail(row) {
  const isMine = row.assigned_to === state.deviceId;
  const isCreator = row.requested_by === state.deviceId;
  const dist = state.myLatLng ? " · a " + formatDistance(distanceMeters(state.myLatLng, row)) : "";
  let bodyHtml = `
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <div class="meta-line">${row.place_name ? escapeHtml(row.place_name) + " · " : ""}${formatDate(row.created_at)}${dist}</div>
    <h2>${icon(missionIcon(row))} ${escapeHtml(row.title)}</h2>
    ${row.note ? `<p class="love-note">“${escapeHtml(row.note)}”</p>` : '<div style="height:10px;"></div>'}
  `;

  if (row.status === "completed") {
    bodyHtml += `<div class="place-pill">${icon("checkCircle")}Misión completada y confirmada</div>`;
    bodyHtml += `<button class="big-btn btn-ghost" id="btn-directions">${icon("pin")}<span>Ver lugar</span></button>`;
  } else if (row.status === "review" && isCreator && !isMine) {
    bodyHtml += `<div class="place-pill">${icon("checkCircle")}${escapeHtml(partnerLabel(true))} dice que ya la completó</div>`;
    bodyHtml += `
      <div class="sub">Confírmalo para que cuente en su nivel de pareja</div>
      <div class="btn-row">
        <button class="big-btn btn-ghost" id="btn-reject">${icon("x")}<span>Todavía no</span></button>
        <button class="big-btn btn-primary" id="btn-confirm">${icon("heart")}<span>Confirmar</span></button>
      </div>
    `;
  } else if (row.status === "review") {
    bodyHtml += `<div class="place-pill">${icon("clock")}Esperando que ${escapeHtml(partnerLabel())} lo confirme</div>`;
    bodyHtml += `<button class="big-btn btn-ghost" id="btn-directions">${icon("pin")}<span>Ver lugar</span></button>`;
  } else if (isMine) {
    bodyHtml += `
      <button class="big-btn btn-pink" id="btn-route" style="margin-top:0; margin-bottom:10px;">${icon("route")}<span>Ver ruta en el mapa</span></button>
      <div class="btn-row">
        <button class="big-btn btn-ghost" id="btn-directions">${icon("navigate")}<span>Navegar</span></button>
        <button class="big-btn btn-primary" id="btn-complete">${icon("check")}<span>Completar</span></button>
      </div>
    `;
  } else if (isCreator) {
    bodyHtml += `<div class="place-pill">${icon("clock")}Esperando a que tu pareja la complete</div>`;
    bodyHtml += `
      <div class="btn-row">
        <button class="big-btn btn-ghost" id="btn-directions">${icon("pin")}<span>Ver lugar</span></button>
        <button class="big-btn btn-ghost btn-danger" id="btn-cancel">${icon("trash")}<span>Cancelar</span></button>
      </div>
    `;
  }

  const backdrop = openSheet(bodyHtml);
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);

  const dirBtn = backdrop.querySelector("#btn-directions");
  if (dirBtn) dirBtn.addEventListener("click", () => window.open(mapsUrl(row.lat, row.lng), "_blank"));

  const routeBtn = backdrop.querySelector("#btn-route");
  if (routeBtn) {
    routeBtn.addEventListener("click", () => {
      closeSheet();
      drawRoute(row);
    });
  }

  const completeBtn = backdrop.querySelector("#btn-complete");
  if (completeBtn) {
    completeBtn.addEventListener("click", async () => {
      completeBtn.disabled = true;
      completeBtn.innerHTML = spinner();
      const completedAt = new Date().toISOString();
      const selfMission = row.requested_by === state.deviceId;
      let status = selfMission ? "completed" : "review";
      let { error } = await supabase.from("missions").update({ status, completed_at: completedAt }).eq("id", row.id);
      if (error && status === "review") {
        status = "completed";
        ({ error } = await supabase.from("missions").update({ status, completed_at: completedAt }).eq("id", row.id));
      }
      if (error) {
        toast("No se pudo completar la misión", "alert");
        completeBtn.disabled = false;
        completeBtn.innerHTML = `${icon("check")}<span>Completar</span>`;
        return;
      }
      addMissionMarker({ ...row, status, completed_at: completedAt }, false);
      clearRoute();
      closeSheet();
      if (status === "review") {
        toast(`¡Listo! Falta que ${partnerLabel()} lo confirme`, "checkCircle", 3600);
        heartBurst();
      } else {
        toast("¡Misión completada!", "checkCircle");
        confetti();
      }
      vibrate([50, 40, 50]);
    });
  }

  const confirmBtn = backdrop.querySelector("#btn-confirm");
  if (confirmBtn) {
    confirmBtn.addEventListener("click", async () => {
      confirmBtn.disabled = true;
      confirmBtn.innerHTML = spinner();
      const { error } = await supabase.from("missions").update({ status: "completed" }).eq("id", row.id);
      if (error) {
        toast("No se pudo confirmar", "alert");
        confirmBtn.disabled = false;
        confirmBtn.innerHTML = `${icon("heart")}<span>Confirmar</span>`;
        return;
      }
      addMissionMarker({ ...row, status: "completed" }, false);
      closeSheet();
      toast(`Misión confirmada · +${LEVEL_XP.mission} de amor`, "heart", 3200);
      confetti();
      vibrate([50, 40, 50]);
    });
  }

  const rejectBtn = backdrop.querySelector("#btn-reject");
  if (rejectBtn) {
    rejectBtn.addEventListener("click", async () => {
      rejectBtn.disabled = true;
      rejectBtn.innerHTML = spinner();
      const { error } = await supabase.from("missions").update({ status: "pending", completed_at: null }).eq("id", row.id);
      if (error) {
        toast("No se pudo actualizar", "alert");
        rejectBtn.disabled = false;
        rejectBtn.innerHTML = `${icon("x")}<span>Todavía no</span>`;
        return;
      }
      addMissionMarker({ ...row, status: "pending", completed_at: null }, false);
      closeSheet();
      toast(`Le avisamos a ${partnerLabel()} que todavía falta`, "clock", 3200);
    });
  }

  const cancelBtn = backdrop.querySelector("#btn-cancel");
  if (cancelBtn) {
    cancelBtn.addEventListener("click", () => {
      openSheet(`
        <h2>¿Cancelar esta misión?</h2>
        <div class="sub">Se eliminará del mapa para los dos.</div>
        <div class="btn-row">
          <button class="big-btn btn-ghost" id="btn-keep">No, mantener</button>
          <button class="big-btn btn-primary" id="btn-confirm-cancel">Sí, cancelar</button>
        </div>
      `);
      document.getElementById("btn-keep").addEventListener("click", () => openMissionDetail(row));
      document.getElementById("btn-confirm-cancel").addEventListener("click", async () => {
        await supabase.from("missions").delete().eq("id", row.id);
        const marker = state.markers["s_" + row.id];
        if (marker) marker.remove();
        delete state.markers["s_" + row.id];
        delete state.missionsById[row.id];
        closeSheet();
        toast("Misión cancelada", "trash");
        updateBadge();
      });
    });
  }
}

function localDay(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function shiftDay(day, delta) {
  const [y, m, d] = day.split("-").map(Number);
  return localDay(new Date(y, m - 1, d + delta, 12));
}

const PET_COLORS = {
  coral: { name: "Coral", body: "#FF7A6B", light: "#FFC9A8", dark: "#D9534F", tuft: ["#FF4F5E", "#FFC15E"] },
  rosa: { name: "Rosa", body: "#F36A9B", light: "#FFC8DC", dark: "#C9417A", tuft: ["#EE3F86", "#FFB8CF"] },
  lila: { name: "Lila", body: "#9B6BF2", light: "#DCCBFF", dark: "#6F45C9", tuft: ["#8A4FF0", "#F4ABFF"] },
  menta: { name: "Menta", body: "#3FC9A0", light: "#BDF3DF", dark: "#22997A", tuft: ["#1FB287", "#D2FF9E"] },
  cielo: { name: "Cielo", body: "#4DA8F0", light: "#C6E5FF", dark: "#2B7DC2", tuft: ["#2E8CF0", "#AEF3FF"] },
  sol: { name: "Sol", body: "#FFB020", light: "#FFE7A8", dark: "#D58800", tuft: ["#FF8400", "#FFEC70"] }
};

const PET_STAGES = [
  { at: 0, key: "egg", name: "Huevo" },
  { at: 1, key: "baby", name: "Bebé" },
  { at: 7, key: "kid", name: "Pequeño" },
  { at: 30, key: "big", name: "Grande" },
  { at: 100, key: "legend", name: "Leyenda" }
];

const PET_ACCESSORIES = [
  { key: "mono", name: "Moño", at: 3 },
  { key: "lentes", name: "Lentes", at: 7 },
  { key: "bufanda", name: "Bufanda", at: 14 },
  { key: "flor", name: "Flor", at: 21 },
  { key: "gorro", name: "Gorrito", at: 30 },
  { key: "corona", name: "Corona", at: 60 }
];

const PET_CUSTOM_MAX = 3;
const PET_ITEMS_MAX = 24;
const PET_IMAGE_MAX = 170000;
const PET_CACHE = "np_pet_cache";
const PET_SEEN = "np_pet_cd";
const petState = { row: null, care: new Map(), items: new Map(), itemsMissing: false, loaded: false, missing: false, uid: 0, busy: false, sig: "", lastFull: null, channel: null, celebrated: false };

function dayDiff(a, b) {
  const p = (s) => {
    const [y, m, d] = s.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((p(b) - p(a)) / 86400000);
}

function petName() {
  return (petState.row && petState.row.name) || "Su mascota";
}

function petCareDay(day) {
  if (!petState.care.has(day)) petState.care.set(day, { feed: new Set(), play: new Set() });
  return petState.care.get(day);
}

function petStats() {
  const today = localDay();
  const feed = (day) => (petState.care.get(day) || {}).feed || new Set();
  const full = (day) => feed(day).size >= 2;
  const fullDays = [...petState.care.keys()].filter(full).sort();
  const careDays = fullDays.length;
  let stageIdx = 0;
  PET_STAGES.forEach((s, i) => { if (careDays >= s.at) stageIdx = i; });
  const stage = PET_STAGES[stageIdx];
  const next = PET_STAGES[stageIdx + 1] || null;
  const prevAt = stage.at;
  const t = petState.care.get(today) || { feed: new Set(), play: new Set() };
  const fedMe = t.feed.has(state.deviceId);
  const fedPartner = [...t.feed].some((id) => id !== state.deviceId);
  const playMe = t.play.has(state.deviceId);
  const playPartner = [...t.play].some((id) => id !== state.deviceId);
  const before = fullDays.filter((d) => d < today);
  const last = before.length ? before[before.length - 1] : null;
  const missed = last ? Math.max(0, dayDiff(last, today) - 1) : 0;
  let streak = 0;
  let c = full(today) ? today : shiftDay(today, -1);
  while (full(c)) {
    streak++;
    c = shiftDay(c, -1);
  }
  const hour = new Date().getHours();
  const night = hour >= 22 || hour < 6;
  let mood;
  if (stage.key === "egg") mood = "egg";
  else if (fedMe && fedPartner) mood = hour >= 23 || hour < 6 ? "dormido" : "feliz";
  else if (missed >= 2) mood = "enfermo";
  else if (missed === 1) mood = "triste";
  else if (fedMe || fedPartner) mood = "contento";
  else mood = "hambre";
  const unlocked = PET_ACCESSORIES.filter((a) => careDays >= a.at);
  return {
    today, careDays, stage, stageIdx, next, prevAt, fedMe, fedPartner, playMe, playPartner,
    missed, streak, mood, night, todayFull: fedMe && fedPartner, unlocked
  };
}

function petFlame(cx, base, w, h, lean) {
  const tx = cx + lean, ty = base - h;
  return `M${cx - w} ${base} C${cx - w * 1.05} ${base - h * 0.42} ${cx - w * 0.35 + lean * 0.4} ${base - h * 0.68} ${tx} ${ty} C${cx + w * 0.55 + lean * 0.3} ${base - h * 0.62} ${cx + w * 1.08} ${base - h * 0.4} ${cx + w} ${base} Z`;
}

function petEggSvg(colorKey, cracked = false, extraCls = "") {
  const id = "pe" + (++petState.uid);
  const c = PET_COLORS[colorKey] || PET_COLORS.coral;
  const egg = "M100 44 C136 44 158 100 158 133 C158 166 133 186 100 186 C67 186 42 166 42 133 C42 100 64 44 100 44Z";
  return `<svg class="pet-svg m-egg ${cracked ? "cracked" : ""} ${extraCls}" viewBox="0 0 200 200" aria-hidden="true">
    <defs>
      <radialGradient id="${id}g" cx="36%" cy="28%" r="82%"><stop offset="0" stop-color="#FFFFFF"/><stop offset=".45" stop-color="#FFF3E2"/><stop offset=".85" stop-color="#F2D3B0"/><stop offset="1" stop-color="#DDB089"/></radialGradient>
      <radialGradient id="${id}w" cx="50%" cy="62%" r="55%"><stop offset="0" stop-color="${c.tuft[1]}" stop-opacity=".9"/><stop offset=".6" stop-color="${c.tuft[0]}" stop-opacity=".35"/><stop offset="1" stop-color="${c.tuft[0]}" stop-opacity="0"/></radialGradient>
      <radialGradient id="${id}s" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
      <linearGradient id="${id}n" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#E8B46A"/><stop offset="1" stop-color="#9C6430"/></linearGradient>
      <clipPath id="${id}c"><path d="${egg}"/></clipPath>
    </defs>
    <ellipse class="pet-shadow" cx="100" cy="189" rx="50" ry="7"/>
    <g class="pet-egg">
      <ellipse class="pet-egg-glow" cx="100" cy="128" rx="78" ry="74" fill="url(#${id}w)"/>
      <path d="${egg}" fill="url(#${id}g)"/>
      <g clip-path="url(#${id}c)">
        <ellipse class="pet-egg-warm" cx="100" cy="150" rx="70" ry="56" fill="url(#${id}w)"/>
        <g fill="${c.body}" opacity=".55">
          <ellipse cx="78" cy="92" rx="10" ry="8" transform="rotate(-20 78 92)"/><ellipse cx="128" cy="114" rx="13" ry="10" transform="rotate(25 128 114)"/><ellipse cx="86" cy="156" rx="11" ry="8"/><circle cx="136" cy="158" r="6"/><circle cx="62" cy="128" r="6.5"/><circle cx="112" cy="72" r="5"/><circle cx="104" cy="132" r="4"/>
        </g>
        <g fill="${c.light}" opacity=".9"><circle cx="80" cy="90" r="3.2"/><circle cx="125" cy="111" r="4"/><circle cx="84" cy="153" r="3.4"/></g>
        <ellipse cx="100" cy="192" rx="74" ry="26" fill="#8A5A3A" opacity=".18"/>
        <path d="M150 100 C160 130 156 168 128 184" stroke="#fff" stroke-opacity=".35" stroke-width="6" fill="none" stroke-linecap="round"/>
      </g>
      <ellipse cx="78" cy="80" rx="11" ry="20" fill="url(#${id}s)" transform="rotate(22 78 80)"/>
      <circle cx="70" cy="104" r="3.4" fill="#fff" opacity=".85"/>
      <g class="pet-crack">
        <path d="M56 118 L70 112 L80 124 L93 109 L105 123 L118 110 L131 121 L145 114" fill="none" stroke="#7A4A2A" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M80 124 L93 109 L105 123" fill="none" stroke="${c.tuft[1]}" stroke-width="1.6" stroke-linecap="round" opacity=".9"/>
      </g>
    </g>
    <g class="pet-nest">
      <path d="M44 176 Q100 200 156 176 Q160 190 140 196 Q100 204 60 196 Q40 190 44 176Z" fill="url(#${id}n)"/>
      <g stroke="#7A4E24" stroke-width="2.2" stroke-linecap="round" fill="none" opacity=".75"><path d="M52 182 Q72 190 92 186"/><path d="M104 190 Q128 192 148 182"/><path d="M60 192 Q84 196 106 194"/><path d="M118 196 Q132 194 144 190"/></g>
      <g stroke="#F3C987" stroke-width="1.8" stroke-linecap="round" fill="none"><path d="M48 179 Q66 186 82 183"/><path d="M114 186 Q134 186 152 178"/></g>
    </g>
  </svg>`;
}

const PET_SLOTS = { mono: "cabeza", flor: "cabeza", gorro: "cabeza", corona: "cabeza", lentes: "cara", bufanda: "cuello" };

function petAccList(v) {
  return String(v || "").split(",").map((x) => x.trim()).filter(Boolean);
}

function petAccessorySvg(key, items) {
  if (key && key.startsWith("c:")) {
    const it = items && items.get(key.slice(2));
    return it ? `<image class="pet-custom" href="${it.image}" x="0" y="0" width="200" height="200"/>` : "";
  }
  if (key === "mono") return `<g class="pet-acc-g" transform="translate(134 72) rotate(18)"><path d="M0 0 C-8 -14 -26 -18 -27 -4 C-28 9 -10 8 0 0Z" fill="#FF4F8B"/><path d="M0 0 C8 -14 26 -18 27 -4 C28 9 10 8 0 0Z" fill="#FF4F8B"/><path d="M-3 -1 C-10 -9 -20 -11 -22 -5" stroke="#FFB3CF" stroke-width="2.4" fill="none" stroke-linecap="round"/><path d="M3 -1 C10 -9 20 -11 22 -5" stroke="#FFB3CF" stroke-width="2.4" fill="none" stroke-linecap="round"/><path d="M-4 2 L-12 18 L-4 15 Z M4 2 L12 18 L4 15Z" fill="#E23D78"/><ellipse rx="6" ry="6.5" fill="#FF7AA8"/><ellipse cx="-1.5" cy="-2" rx="2" ry="1.6" fill="#fff" opacity=".7"/></g>`;
  if (key === "lentes") return `<g class="pet-acc-g"><g stroke="#2A0F3D" stroke-width="3.4" stroke-linejoin="round"><path d="M76 136 C58 125 52 108 62 101 C68 97 74 100 76 105 C78 100 84 97 90 101 C100 108 94 125 76 136Z" fill="rgba(255,90,140,.38)"/><path d="M124 136 C106 125 100 108 110 101 C116 97 122 100 124 105 C126 100 132 97 138 101 C148 108 142 125 124 136Z" fill="rgba(255,90,140,.38)"/></g><path d="M92 109 Q100 103 108 109" fill="none" stroke="#2A0F3D" stroke-width="3.4" stroke-linecap="round"/><path d="M63 106 Q66 102 70 103 M111 106 Q114 102 118 103" stroke="#fff" stroke-width="2.4" stroke-linecap="round" fill="none" opacity=".85"/></g>`;
  if (key === "bufanda") return `<g class="pet-acc-g"><path d="M36 150 Q100 176 164 150 L166 166 Q100 194 34 166Z" fill="#FFC93D"/><path d="M36 150 Q100 176 164 150" stroke="#FFE38A" stroke-width="3" fill="none"/><g stroke="#F08A2C" stroke-width="4" stroke-linecap="round"><path d="M56 160 L57 172"/><path d="M76 165 L77 178"/><path d="M96 167 L96 181"/><path d="M116 166 L115 180"/><path d="M136 162 L135 175"/><path d="M154 156 L153 168"/></g><path d="M118 168 L132 198 L114 200 L106 170Z" fill="#FFB320"/><path d="M114 200 L132 198" stroke="#F08A2C" stroke-width="4" stroke-linecap="round"/><path d="M112 176 L126 174 M115 186 L129 184" stroke="#F08A2C" stroke-width="3" stroke-linecap="round"/></g>`;
  if (key === "flor") return `<g class="pet-acc-g" transform="translate(64 76) rotate(-14)"><path d="M2 8 Q10 16 20 14 Q12 6 2 8Z" fill="#3FC9A0"/><g fill="#FFFFFF" stroke="#FFD1E0" stroke-width="1.2"><ellipse cx="0" cy="-10" rx="7" ry="9"/><ellipse cx="9.5" cy="-3" rx="7" ry="9" transform="rotate(72 9.5 -3)"/><ellipse cx="6" cy="8" rx="7" ry="9" transform="rotate(144 6 8)"/><ellipse cx="-6" cy="8" rx="7" ry="9" transform="rotate(216 -6 8)"/><ellipse cx="-9.5" cy="-3" rx="7" ry="9" transform="rotate(288 -9.5 -3)"/></g><circle r="6" fill="#FFC23D"/><circle cx="-1.6" cy="-1.8" r="2" fill="#FFE69A"/></g>`;
  if (key === "gorro") return `<g class="pet-acc-g" transform="translate(128 70) rotate(24)"><path d="M-19 4 L0 -48 L19 4Z" fill="#7B5CFF"/><path d="M-19 4 L0 -48 L-4 4Z" fill="#9B83FF"/><path d="M-13 -12 L13 -12 M-8 -28 L8 -28" stroke="#FFD35A" stroke-width="4.4" stroke-linecap="round"/><circle cx="-6" cy="-20" r="2.2" fill="#FF8FB5"/><circle cx="7" cy="-4" r="2.2" fill="#3FC9A0"/><path d="M-21 4 Q0 12 21 4" stroke="#FF8FB5" stroke-width="6" fill="none" stroke-linecap="round"/><circle cy="-50" r="7" fill="#FFD35A"/><circle cx="-2" cy="-52" r="2.4" fill="#FFF2B8"/></g>`;
  if (key === "corona") return `<g class="pet-acc-g"><path d="M70 72 L73 44 L87 58 L100 36 L113 58 L127 44 L130 72 Q100 80 70 72Z" fill="#FFD35A" stroke="#D99A00" stroke-width="2.4" stroke-linejoin="round"/><path d="M73 66 Q100 73 127 66" stroke="#E0A100" stroke-width="2.4" fill="none"/><path d="M77 50 L80 62 M100 44 L100 58" stroke="#FFF2B8" stroke-width="2.6" stroke-linecap="round"/><circle cx="100" cy="64" r="5" fill="#F36A78"/><circle cx="85" cy="66" r="3.4" fill="#9B6BF2"/><circle cx="115" cy="66" r="3.4" fill="#3FC9A0"/><circle cx="73" cy="44" r="3" fill="#FFD35A"/><circle cx="127" cy="44" r="3" fill="#FFD35A"/><circle cx="100" cy="36" r="3.4" fill="#FFD35A"/></g>`;
  return "";
}

function petFace(mood, id) {
  const ink = "#2A0F3D";
  const eye = (x, y, up = 0) => `<ellipse cx="${x}" cy="${y - up}" rx="12.5" ry="15" fill="url(#${id}i)"/><ellipse cx="${x}" cy="${y - up + 7}" rx="8" ry="4.4" fill="#9B6BFF" opacity=".4"/><circle cx="${x + 4.4}" cy="${y - up - 5.6}" r="5" fill="#fff"/><circle cx="${x - 4.6}" cy="${y - up + 5.6}" r="2.2" fill="#fff" opacity=".85"/>`;
  const eyesOpen = (up = 0) => `<g class="pet-eyes">${eye(74, 115, up)}${eye(126, 115, up)}</g>`;
  const stroke = (d, w = 4.6) => `<path d="${d}" fill="none" stroke="${ink}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const happyEyes = stroke("M64 119 Q76 103 88 119 M112 119 Q124 103 136 119", 5.4);
  const closedEyes = stroke("M65 115 Q76 124 87 115 M113 115 Q124 124 135 115", 5);
  const openMouth = `<path d="M88 132 Q100 156 112 132 Q100 136 88 132Z" fill="#5A1430"/><path d="M93 144 Q100 151 107 144 Q100 139 93 144Z" fill="#FF7A90"/>`;
  let eyes = eyesOpen();
  let mouth = stroke("M90 133 Q95 139 100 134 Q105 139 110 133", 4.2);
  let extra = "";
  if (mood === "feliz") mouth = openMouth;
  else if (mood === "hambre") {
    eyes = eyesOpen(3);
    mouth = `<ellipse cx="100" cy="138" rx="7" ry="8.5" fill="#5A1430"/><ellipse cx="100" cy="142" rx="4.4" ry="3" fill="#FF7A90"/>`;
    extra = `<path class="pet-drool" d="M106 144 Q103 152 106 156 Q109 152 106 144Z" fill="#BDE7FF"/>`;
  } else if (mood === "triste") {
    eyes = `${eyesOpen()}${stroke("M62 99 L86 93 M138 99 L114 93", 4.2)}`;
    mouth = stroke("M89 142 Q100 132 111 142");
    extra = `<path class="pet-tear" d="M68 128 Q63 137 68 141 Q73 137 68 128Z" fill="#8FD3FF"/>`;
  } else if (mood === "enfermo") {
    eyes = `${stroke("M65 117 Q76 110 87 117 M113 117 Q124 110 135 117", 4.6)}<g fill="#7C5AA8" opacity=".35"><ellipse cx="76" cy="125" rx="9" ry="3.4"/><ellipse cx="124" cy="125" rx="9" ry="3.4"/></g>`;
    mouth = stroke("M88 139 q6 -5 12 0 t12 0", 4.2);
    extra = `<path class="pet-sweat" d="M146 92 Q141 101 146 105 Q151 101 146 92Z" fill="#8FD3FF"/><g transform="translate(70 78) rotate(-24)"><rect x="-14" y="-6" width="28" height="12" rx="5" fill="#FFE3C4"/><rect x="-5" y="-6" width="10" height="12" fill="#F7CFA4"/><g fill="#E5B07E"><circle cx="-9" cy="-2" r="1"/><circle cx="-9" cy="2" r="1"/><circle cx="9" cy="-2" r="1"/><circle cx="9" cy="2" r="1"/></g></g>`;
  } else if (mood === "dormido") {
    eyes = closedEyes;
    mouth = `<ellipse cx="100" cy="136" rx="4.4" ry="3.6" fill="#5A1430"/>`;
    extra = `<circle class="pet-bubble" cx="112" cy="130" r="6" fill="#CFF0FF" fill-opacity=".55" stroke="#fff" stroke-opacity=".8" stroke-width="1.2"/>`;
  }
  const blush = mood === "enfermo" ? ".25" : "1";
  return `
    <g class="f-def">${eyes}<g class="mouth-def">${mouth}</g>${extra}</g>
    <g class="f-love">${happyEyes}${openMouth}</g>
    <g class="f-eat"><ellipse cx="100" cy="137" rx="10" ry="9" fill="#5A1430"/></g>
    <ellipse cx="55" cy="134" rx="12" ry="7.5" fill="url(#${id}k)" opacity="${blush}"/>
    <ellipse cx="145" cy="134" rx="12" ry="7.5" fill="url(#${id}k)" opacity="${blush}"/>`;
}

const PET_FLAMES = {
  baby: [[100, 74, 14, 36, 3]],
  kid: [[100, 72, 18, 52, 4], [80, 76, 11, 30, -7]],
  big: [[100, 70, 21, 64, 4], [77, 78, 13, 38, -9], [123, 78, 13, 38, 9]],
  legend: [[100, 70, 23, 74, 4], [76, 78, 14, 44, -10], [124, 78, 14, 44, 10]]
};

function petSvg(o) {
  const stage = o.stage || "baby";
  if (stage === "egg") return petEggSvg(o.color, o.cracked, o.cls || "");
  const id = "pt" + (++petState.uid);
  const c = PET_COLORS[o.color] || PET_COLORS.coral;
  const mood = o.mood || "contento";
  const legend = stage === "legend";
  const scale = { baby: 0.72, kid: 0.86, big: 1, legend: 1 }[stage] || 1;
  const B = "M100 60 C146 60 168 98 168 136 C168 168 140 186 100 186 C60 186 32 168 32 136 C32 98 54 60 100 60Z";
  const core = legend ? "#FFE680" : "#FFF6CC";
  const flames = (PET_FLAMES[stage] || PET_FLAMES.big).map(([x, b, w, h, l], i) => `<g class="pet-fl" style="animation-delay:-${(i * 0.37).toFixed(2)}s"><path d="${petFlame(x, b, w, h, l)}" fill="url(#${id}f0)"/><path d="${petFlame(x, b, w * 0.66, h * 0.72, l * 0.8)}" fill="url(#${id}f1)"/><path d="${petFlame(x, b, w * 0.36, h * 0.44, l * 0.6)}" fill="${core}"/></g>`).join("");
  const embers = stage === "baby" ? "" : `<g class="pet-extra pet-embers" fill="${c.tuft[1]}"><circle cx="92" cy="30" r="2.6"/><circle cx="110" cy="22" r="2"/><circle cx="101" cy="14" r="1.6"/></g>`;
  const arms = stage === "baby" ? "" : `<g class="pet-arm l"><ellipse cx="38" cy="142" rx="12" ry="17" fill="url(#${id}b)" transform="rotate(30 38 142)"/><ellipse cx="34" cy="136" rx="4" ry="6" fill="#fff" opacity=".25" transform="rotate(30 34 136)"/></g><g class="pet-arm r"><ellipse cx="162" cy="142" rx="12" ry="17" fill="url(#${id}b)" transform="rotate(-30 162 142)"/></g>`;
  const tail = stage === "big" || legend ? `<g class="pet-tail"><path d="M152 160 C176 160 192 138 184 110 C178 130 166 140 148 142Z" fill="url(#${id}f0)"/><path d="M154 154 C170 152 180 138 178 122 C172 136 164 142 150 145Z" fill="url(#${id}f1)"/></g>` : "";
  const aura = legend ? `<g class="pet-aura"><circle cx="100" cy="118" r="94" fill="url(#${id}a)"/><circle cx="100" cy="118" r="84" fill="none" stroke="#FFE27A" stroke-opacity=".35" stroke-width="1.6" stroke-dasharray="3 9"/></g>` : "";
  const sparkles = legend ? `<g class="pet-sparkles" fill="#FFE27A"><path d="M28 62 l3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 8 -3Z"/><path d="M172 54 l2.4 6 6 2.4 -6 2.4 -2.4 6 -2.4 -6 -6 -2.4 6 -2.4Z"/><path d="M178 172 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2Z"/><path d="M20 158 l1.6 4 4 1.6 -4 1.6 -1.6 4 -1.6 -4 -4 -1.6 4 -1.6Z"/></g>` : "";
  const thought = mood === "hambre" ? `<g class="pet-extra pet-thought"><circle cx="150" cy="64" r="4" fill="#fff" opacity=".85"/><circle cx="160" cy="50" r="6" fill="#fff" opacity=".92"/><ellipse cx="176" cy="28" rx="21" ry="17" fill="#fff"/><path d="M176 18 C170 18 166 22 166 28 C166 36 176 42 176 42 C176 42 186 36 186 28 C186 22 182 18 176 18Z" fill="#FF5E7A"/><path d="M172 17 L176 21 L181 16" stroke="#3FC9A0" stroke-width="3" fill="none" stroke-linecap="round"/><circle cx="171" cy="25" r="2" fill="#fff" opacity=".7"/></g>` : "";
  const zzz = mood === "dormido" || mood === "enfermo" ? `<g class="pet-extra pet-zzz" fill="#fff" font-family="Bebas Neue, sans-serif"><text x="150" y="66" font-size="22">Z</text><text x="166" y="46" font-size="16">z</text><text x="178" y="30" font-size="12">z</text></g>` : "";
  const cloud = mood === "triste" ? `<g class="pet-extra pet-cloud"><g fill="#B9B3D9"><circle cx="150" cy="40" r="11"/><circle cx="163" cy="34" r="13"/><circle cx="177" cy="41" r="10"/><rect x="146" y="40" width="34" height="10" rx="5"/></g><g stroke="#8FD3FF" stroke-width="2.4" stroke-linecap="round"><path class="pet-drop" d="M154 56 l-2 6"/><path class="pet-drop d2" d="M164 56 l-2 6"/><path class="pet-drop d3" d="M174 56 l-2 6"/></g></g>` : "";
  const hearts = mood === "feliz" ? `<g class="pet-extra pet-hearts" fill="#FF6B8E"><path d="M30 94 c-4 -6 -14 -3 -12 5 c1 5 12 11 12 11 s11 -6 12 -11 c2 -8 -8 -11 -12 -5Z"/><path d="M170 84 c-3 -4.5 -10.5 -2.2 -9 3.8 c.8 3.8 9 8.2 9 8.2 s8.2 -4.4 9 -8.2 c1.5 -6 -6 -8.3 -9 -3.8Z"/></g>` : "";
  const acc = petAccList(o.accessory);
  const accSvg = acc.filter((k) => !k.startsWith("c:")).map((k) => petAccessorySvg(k)).join("") + acc.filter((k) => k.startsWith("c:")).map((k) => petAccessorySvg(k, o.items || petState.items)).join("");
  return `<svg class="pet-svg m-${mood} s-${stage} ${o.cls || ""}" viewBox="0 0 200 200" aria-hidden="true">
    <defs>
      <radialGradient id="${id}b" cx="38%" cy="30%" r="78%"><stop offset="0" stop-color="${c.light}"/><stop offset=".5" stop-color="${c.body}"/><stop offset="1" stop-color="${c.dark}"/></radialGradient>
      <radialGradient id="${id}y" cx="50%" cy="40%" r="60%"><stop offset="0" stop-color="#FFFFFF" stop-opacity=".62"/><stop offset=".7" stop-color="${c.light}" stop-opacity=".28"/><stop offset="1" stop-color="${c.light}" stop-opacity="0"/></radialGradient>
      <radialGradient id="${id}h" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#fff" stop-opacity=".85"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
      <radialGradient id="${id}o" cx="50%" cy="100%" r="70%"><stop offset="0" stop-color="${c.dark}" stop-opacity=".75"/><stop offset="1" stop-color="${c.dark}" stop-opacity="0"/></radialGradient>
      <radialGradient id="${id}g" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="${c.tuft[1]}" stop-opacity=".55"/><stop offset=".6" stop-color="${c.tuft[0]}" stop-opacity=".16"/><stop offset="1" stop-color="${c.tuft[0]}" stop-opacity="0"/></radialGradient>
      <radialGradient id="${id}k" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#FF5F8A" stop-opacity=".75"/><stop offset="1" stop-color="#FF5F8A" stop-opacity="0"/></radialGradient>
      <radialGradient id="${id}i" cx="42%" cy="32%" r="70%"><stop offset="0" stop-color="#5B2A86"/><stop offset=".55" stop-color="#2A0F3D"/><stop offset="1" stop-color="#14061F"/></radialGradient>
      <radialGradient id="${id}a"><stop offset=".4" stop-color="#FFE27A" stop-opacity=".42"/><stop offset="1" stop-color="#FFE27A" stop-opacity="0"/></radialGradient>
      <linearGradient id="${id}f0" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="${c.tuft[0]}"/><stop offset="1" stop-color="${legend ? "#FFD35A" : c.tuft[1]}"/></linearGradient>
      <linearGradient id="${id}f1" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="${c.tuft[1]}"/><stop offset="1" stop-color="#FFF2B0"/></linearGradient>
      <linearGradient id="${id}r" x1="0" y1="0" x2="1" y2="0"><stop offset=".72" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity=".32"/></linearGradient>
      <clipPath id="${id}c"><path d="${B}"/></clipPath>
    </defs>
    ${aura}
    <ellipse class="pet-shadow" cx="100" cy="189" rx="${Math.round(56 * scale)}" ry="7"/>
    <g transform="translate(100 188) scale(${scale}) translate(-100 -188)">
      <g class="pet-bob">
        <ellipse class="pet-glow" cx="100" cy="112" rx="88" ry="84" fill="url(#${id}g)"/>
        ${tail}
        <g class="pet-tuft">${flames}</g>
        ${embers}
        ${arms}
        <g fill="${c.dark}"><ellipse cx="74" cy="183" rx="18" ry="9"/><ellipse cx="126" cy="183" rx="18" ry="9"/></g>
        <g fill="${c.light}" opacity=".7"><circle cx="66" cy="182" r="2.6"/><circle cx="74" cy="179" r="2.6"/><circle cx="82" cy="182" r="2.6"/><circle cx="118" cy="182" r="2.6"/><circle cx="126" cy="179" r="2.6"/><circle cx="134" cy="182" r="2.6"/></g>
        <path class="pet-body" d="${B}" fill="url(#${id}b)"/>
        <g clip-path="url(#${id}c)">
          <ellipse cx="100" cy="160" rx="50" ry="34" fill="url(#${id}y)"/>
          <ellipse cx="100" cy="198" rx="80" ry="26" fill="url(#${id}o)"/>
          <rect x="30" y="56" width="140" height="132" fill="url(#${id}r)"/>
          <ellipse cx="70" cy="84" rx="26" ry="13" fill="url(#${id}h)" transform="rotate(-28 70 84)"/>
        </g>
        <circle cx="56" cy="104" r="3.2" fill="#fff" opacity=".75"/>
        <g class="pet-face">${petFace(mood, id)}</g>
        ${accSvg}
        ${thought}${zzz}${cloud}
      </g>
    </g>
    ${hearts}${sparkles}
  </svg>`;
}

function petSvgFor(stats, cls = "") {
  const row = petState.row || {};
  return petSvg({ stage: stats.stage.key, color: row.color, accessory: row.accessory, items: petState.items, mood: stats.mood, cracked: stats.fedMe || stats.fedPartner, cls });
}

function savePetCache() {
  try {
    const since = shiftDay(localDay(), -400);
    const care = [...petState.care.entries()].filter(([d]) => d >= since).map(([d, v]) => [d, [...v.feed], [...v.play]]);
    let items = [...petState.items.values()];
    if (JSON.stringify(items).length > 1200000) items = [];
    localStorage.setItem(PET_CACHE, JSON.stringify({ couple: state.coupleId, row: petState.row, care, items }));
  } catch (e) {}
}

function readPetCache() {
  try {
    const c = JSON.parse(localStorage.getItem(PET_CACHE) || "null");
    if (!c || c.couple !== state.coupleId) return false;
    petState.row = c.row || null;
    petState.care = new Map((c.care || []).map(([d, f, p]) => [d, { feed: new Set(f), play: new Set(p) }]));
    if (Array.isArray(c.items) && c.items.length) petState.items = new Map(c.items.map((it) => [it.id, it]));
    return true;
  } catch (e) {
    return false;
  }
}

function petTableMissing(err) {
  if (!err) return false;
  const msg = String(err.message || "");
  return err.code === "42P01" || err.code === "PGRST205" || err.code === "PGRST200" || /could not find the table|does not exist/i.test(msg);
}

async function loadPet() {
  if (!state.coupleId) return;
  if (!petState.loaded && readPetCache()) refreshPetUi(true);
  const [{ data: row, error }, { data: care, error: careErr }, { data: items, error: itemsErr }] = await Promise.all([
    supabase.from("pets").select("*").eq("couple_id", state.coupleId).maybeSingle(),
    supabase.from("pet_care").select("day, device_id, kind").eq("couple_id", state.coupleId).gte("day", shiftDay(localDay(), -800)).limit(4000),
    supabase.from("pet_items").select("id, name, image, created_by, created_at").eq("couple_id", state.coupleId).order("created_at", { ascending: true }).limit(60)
  ]);
  if (error || careErr) {
    if (petTableMissing(error || careErr)) {
      petState.missing = true;
      petState.loaded = true;
      refreshPetUi();
    }
    return;
  }
  const firstLoad = !petState.loaded;
  const prev = petState.loaded ? petStats() : null;
  petState.missing = false;
  petState.row = row || null;
  petState.care = new Map();
  (care || []).forEach((r) => {
    const d = petCareDay(r.day);
    (r.kind === "play" ? d.play : d.feed).add(r.device_id);
  });
  if (itemsErr) petState.itemsMissing = petTableMissing(itemsErr);
  else {
    petState.itemsMissing = false;
    petState.items = new Map((items || []).map((it) => [it.id, it]));
  }
  petState.loaded = true;
  savePetCache();
  refreshPetUi(firstLoad);
  if (prev) petCelebrate(prev, petStats());
  else petCatchUp();
}

function addPetCare(r) {
  if (!r || !r.day || !r.device_id) return;
  const prev = petStats();
  const d = petCareDay(r.day);
  const set = r.kind === "play" ? d.play : d.feed;
  if (set.has(r.device_id)) return;
  set.add(r.device_id);
  savePetCache();
  const now = petStats();
  if (r.device_id !== state.deviceId && petState.row) {
    if (r.kind === "feed" && !(now.todayFull && !prev.todayFull)) {
      toast(`${partnerLabel(true)} le dio de comer a ${petName()}${now.fedMe ? "" : ". Falta tu parte"}`, "utensils", 3800);
      const t = document.getElementById("toast");
      t.onclick = () => openPetSheet();
    } else if (r.kind === "play" && document.querySelector("#active-sheet .pet-sheet")) {
      toast(`${partnerLabel(true)} le hizo mimos a ${petName()}`, "heart", 2600);
    }
  }
  refreshPetUi();
  petCelebrate(prev, now);
}

function petVibrate(pattern) {
  if (!navigator.userActivation || navigator.userActivation.hasBeenActive) vibrate(pattern);
}

function petCelebrate(prev, now) {
  if (!petState.row || !prev) return;
  const name = petName();
  localStorage.setItem(PET_SEEN, String(now.careDays));
  if (prev.stage.key === "egg" && now.stage.key !== "egg") {
    petHatchFx();
    confetti(140);
    petVibrate([60, 40, 60, 40, 160]);
    toast(`¡${name} nació! Cuídenlo juntos todos los días`, "sparkles", 5200);
    return;
  }
  if (now.stageIdx > prev.stageIdx) {
    confetti(120);
    petVibrate([60, 40, 120]);
    toast(`¡${name} creció! Ahora es ${now.stage.name.toLowerCase()}`, "sparkles", 5000);
    petBumpFx();
    return;
  }
  const newAcc = now.unlocked.find((a) => !prev.unlocked.some((p) => p.key === a.key));
  if (newAcc) {
    toast(`Desbloquearon un accesorio para ${name}: ${newAcc.name.toLowerCase()}`, "sparkles", 4600);
    confetti(60);
    return;
  }
  if (now.todayFull && !prev.todayFull) {
    const r = document.getElementById("btn-pet");
    if (r) {
      const b = r.getBoundingClientRect();
      heartBurst(b.left + b.width / 2, b.top, 14);
    }
    toast(`¡${name} está feliz! Hoy lo cuidaron los dos`, "heart", 4200);
    petBumpFx();
  }
}

function petCatchUp() {
  if (!petState.row) return;
  const s = petStats();
  const seenRaw = localStorage.getItem(PET_SEEN);
  localStorage.setItem(PET_SEEN, String(s.careDays));
  if (seenRaw === null) return;
  const seen = Number(seenRaw) || 0;
  if (seen >= s.careDays) return;
  const fake = { careDays: seen, unlocked: PET_ACCESSORIES.filter((a) => seen >= a.at), todayFull: true };
  let idx = 0;
  PET_STAGES.forEach((st, i) => { if (seen >= st.at) idx = i; });
  fake.stage = PET_STAGES[idx];
  fake.stageIdx = idx;
  setTimeout(() => petCelebrate(fake, petStats()), 1800);
}

function petPlaceButton() {
  const btn = document.getElementById("btn-pet");
  const streak = document.getElementById("btn-streak");
  if (!btn || !streak) return;
  btn.style.left = `${streak.offsetLeft + streak.offsetWidth + 10}px`;
}

function refreshPetUi(quiet = false) {
  let btn = document.getElementById("btn-pet");
  if (!btn) {
    const streak = document.getElementById("btn-streak");
    if (!streak) return;
    btn = document.createElement("button");
    btn.className = "pet-btn hidden";
    btn.id = "btn-pet";
    btn.setAttribute("aria-label", "Mascota");
    btn.innerHTML = `<span class="pet-mini"></span><span class="pet-dot hidden"></span>`;
    streak.after(btn);
    btn.addEventListener("click", () => openPetSheet());
    if (window.ResizeObserver) new ResizeObserver(petPlaceButton).observe(streak);
  }
  if (petState.missing || (!petState.loaded && !petState.row)) {
    btn.classList.add("hidden");
    return;
  }
  btn.classList.remove("hidden");
  petPlaceButton();
  const s = petStats();
  const row = petState.row;
  const sig = row ? [s.stage.key, s.mood, row.color, row.accessory, s.fedMe || s.fedPartner, petState.items.size].join("|") : "none";
  if (sig !== petState.sig) {
    petState.sig = sig;
    btn.querySelector(".pet-mini").innerHTML = row ? petSvgFor(s, "mini") : petEggSvg("coral", false, "mini");
  }
  const needs = !row ? !localStorage.getItem("np_pet_intro") : !s.fedMe;
  btn.querySelector(".pet-dot").classList.toggle("hidden", !needs);
  btn.classList.toggle("hungry", !!row && !s.fedMe && s.stage.key !== "egg");
  btn.setAttribute("aria-label", row ? `${row.name}: ${petStatusText(s)}` : "Adoptar mascota");
  const open = document.querySelector("#active-sheet .pet-sheet");
  if (open && !quiet && !open.querySelector(".pet-form")) renderPetSheet(open);
}

function petStatusText(s) {
  const name = petName();
  const who = partnerLabel(true);
  if (!state.partnerId) return `Cuando ${partnerLabel()} se una con el código, podrán cuidar a ${name} juntos.`;
  if (s.stage.key === "egg") {
    if (s.fedMe && s.fedPartner) return `¡Está por nacer!`;
    if (s.fedMe) return `Ya le diste calor. Falta que ${who} lo cuide hoy para que nazca.`;
    if (s.fedPartner) return `${who} ya lo cuidó. Te toca a ti para que nazca.`;
    return "Es un huevo. Denle de comer los dos hoy para que nazca.";
  }
  if (s.mood === "dormido") return `Está dormido y feliz: hoy lo cuidaron los dos.`;
  if (s.mood === "feliz") return `Está feliz: hoy lo cuidaron los dos.`;
  if (s.mood === "enfermo") {
    if (s.fedMe) return `Se enfermó de tristeza. Ya le diste de comer; falta ${partnerLabel()} para que se recupere.`;
    if (s.fedPartner) return `Se enfermó de tristeza. ${who} ya lo cuidó; te toca a ti para que se recupere.`;
    return `Se enfermó de tristeza: lleva ${s.missed} días sin que lo cuiden los dos. Denle de comer hoy para que se recupere.`;
  }
  if (s.mood === "triste") {
    if (s.fedMe) return `Está triste porque ayer no lo cuidaron los dos. Falta ${partnerLabel()} para animarlo.`;
    if (s.fedPartner) return `Está triste porque ayer no lo cuidaron los dos. ${who} ya le dio de comer, te toca a ti.`;
    return "Está triste porque ayer no lo cuidaron los dos. Denle de comer hoy para que se anime.";
  }
  if (s.fedMe) return `Ya comió de tu parte. Falta que ${partnerLabel()} le dé de comer.`;
  if (s.fedPartner) return `${who} ya le dio de comer. Te toca a ti.`;
  return "Tiene hambre. Denle de comer hoy los dos.";
}

function petSwatches(selected) {
  return Object.entries(PET_COLORS).map(([k, c]) => `<button class="pet-swatch ${k === selected ? "on" : ""}" data-color="${k}" aria-label="${c.name}" style="--sw:${c.body};--sw2:${c.light}"></button>`).join("");
}

function petAdoptHtml() {
  return `
    <div class="pet-form">
      <div class="pet-scene"><div class="pet-stage" id="pet-stage">${petEggSvg("coral")}</div></div>
      <h2 class="center">Su mascota de racha</h2>
      <div class="sub center">Un huevo que nace y crece mientras lo cuidan juntos. Cada uno le da de comer una vez al día: si los dos lo hacen, crece y está feliz. Si lo olvidan, se pone triste.</div>
      <div class="field"><input id="pet-name-input" maxlength="20" placeholder="Ponle nombre" autocomplete="off"></div>
      <div class="pet-label">Color</div>
      <div class="pet-colors" id="pet-colors">${petSwatches("coral")}</div>
      <button class="big-btn btn-pink" id="pet-adopt">${icon("heart", true)}<span>Adoptar</span></button>
    </div>`;
}

function petScenePeriod() {
  const h = new Date().getHours();
  if (h >= 20 || h < 6) return "noche";
  if (h >= 17) return "tarde";
  return "dia";
}

function petSceneHtml(s, inner) {
  const period = petScenePeriod();
  const gloomy = s.mood === "triste" || s.mood === "enfermo";
  const drops = gloomy ? `<div class="ps-rain">${Array.from({ length: 14 }, (_, i) => `<i style="left:${(i * 7.3 + 3) % 100}%;animation-delay:-${((i * 0.37) % 1).toFixed(2)}s"></i>`).join("")}</div>` : "";
  const flies = period === "noche" && !gloomy ? `<div class="ps-flies">${[[18, 52], [78, 38], [64, 66], [30, 30], [88, 60]].map(([x, y], i) => `<i style="left:${x}%;top:${y}%;animation-delay:-${i * 0.9}s"></i>`).join("")}</div>` : "";
  return `<div class="pet-scene p-${period} mood-${s.mood}" id="pet-scene">
      <div class="pet-stars"></div>
      <div class="ps-orb"></div>
      <div class="ps-cloud c1"></div><div class="ps-cloud c2"></div>
      <svg class="ps-land" viewBox="0 0 360 120" preserveAspectRatio="none" aria-hidden="true">
        <path class="ps-h1" d="M0 70 C60 40 110 44 160 62 C210 80 260 40 360 56 L360 120 L0 120Z"/>
        <path class="ps-h2" d="M0 92 C70 74 130 78 190 88 C250 98 300 80 360 86 L360 120 L0 120Z"/>
        <g class="ps-grass"><path d="M40 96 l3 -9 2 9 3 -7 2 7"/><path d="M300 92 l3 -9 2 9 3 -7 2 7"/><path d="M250 100 l2 -7 2 7 2 -5 2 5"/><path d="M92 102 l2 -7 2 7 2 -5 2 5"/></g>
        <g class="ps-flowers"><circle cx="66" cy="98" r="3.2"/><circle cx="282" cy="96" r="3.2"/><circle cx="318" cy="102" r="2.6"/><circle cx="24" cy="104" r="2.6"/></g>
      </svg>
      ${drops}${flies}
      ${inner}
    </div>`;
}

function petJourneyHtml(s, row) {
  return `<div class="pet-journey">${PET_STAGES.map((st, i) => {
    const reached = s.stageIdx >= i;
    const pic = st.key === "egg" ? petEggSvg(row.color, false, "thumb") : petSvg({ stage: st.key, color: row.color, mood: "contento", cls: "thumb" });
    return `<div class="pj-step ${reached ? "on" : ""} ${s.stageIdx === i ? "now" : ""}"><span class="pj-pic">${pic}</span><b>${escapeHtml(st.name)}</b><small>${st.at ? `${st.at} ${st.at === 1 ? "día" : "días"}` : "Inicio"}</small></div>`;
  }).join("")}</div>`;
}

function petSheetHtml() {
  const s = petStats();
  const row = petState.row;
  const name = escapeHtml(row.name);
  const partner = escapeHtml(partnerLabel(true));
  const pct = s.next ? Math.min(100, Math.round(((s.careDays - s.prevAt) / (s.next.at - s.prevAt)) * 100)) : 100;
  const left = s.next ? s.next.at - s.careDays : 0;
  const worn = petAccList(row.accessory);
  const thumbStage = s.stage.key === "egg" ? "baby" : s.stage.key;
  const who = (label, fed, play, me) => `
    <div class="pt-who ${fed ? "done" : ""}">
      <span class="pt-ico">${icon(fed ? "check" : "utensils")}</span>
      <div><strong>${label}</strong><span>${fed ? (me ? "Ya le diste de comer" : "Ya le dio de comer") : "Falta darle de comer"}</span></div>
      ${play ? `<span class="pt-love" aria-label="Le hizo mimos">${icon("heart", true)}</span>` : ""}
    </div>`;
  const acc = PET_ACCESSORIES.map((a) => {
    const open = s.careDays >= a.at;
    const on = worn.includes(a.key);
    return `<button class="pet-acc ${open ? "" : "locked"} ${on ? "on" : ""}" data-acc="${a.key}"${open ? "" : " disabled"}>
      <span class="pa-pic">${open ? petSvg({ stage: thumbStage, color: row.color, accessory: a.key, mood: "contento", cls: "thumb" }) : icon("lock")}</span>
      <span class="pa-name">${a.name}</span>
      <span class="pa-req">${open ? (on ? "Puesto" : PET_SLOTS[a.key] === "cara" ? "En la cara" : PET_SLOTS[a.key] === "cuello" ? "En el cuello" : "En la cabeza") : `${a.at} días`}</span>
    </button>`;
  }).join("");
  const mine = [...petState.items.values()].reverse().map((it) => {
    const key = "c:" + it.id;
    const on = worn.includes(key);
    const by = it.created_by === state.deviceId ? "Tú" : partner;
    return `<div class="pet-acc custom ${on ? "on" : ""}">
      <button class="pa-main" data-acc="${key}" aria-label="${on ? "Quitar" : "Ponerle"} ${escapeHtml(it.name)}">
        <span class="pa-pic">${petSvg({ stage: thumbStage, color: row.color, accessory: key, mood: "contento", cls: "thumb" })}</span>
        <span class="pa-name">${escapeHtml(it.name)}</span>
        <span class="pa-req">${on ? "Puesto" : `Por ${by}`}</span>
      </button>
      <button class="pa-del" data-del="${it.id}" aria-label="Borrar ${escapeHtml(it.name)}">${icon("trash")}</button>
    </div>`;
  }).join("");
  return `
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    ${petSceneHtml(s, `<div class="pet-stage" id="pet-stage" role="button" aria-label="Hacerle mimos">${petSvgFor(s)}</div>`)}
    <div class="pet-head">
      <h2 class="pet-name">${name}</h2>
      <div class="pet-chips">
        <span class="pet-chip">${icon("sparkles", true)}${escapeHtml(s.stage.name)}</span>
        <span class="pet-chip">${icon("heart", true)}${s.careDays} ${s.careDays === 1 ? "día" : "días"} cuidado</span>
        ${s.streak >= 2 ? `<span class="pet-chip hot">${icon("flame", true)}${s.streak} seguidos</span>` : ""}
      </div>
    </div>
    <div class="pet-status mood-${s.mood}">${escapeHtml(petStatusText(s))}</div>
    <div class="pet-today">
      ${who("Tú", s.fedMe, s.playMe, true)}
      ${state.partnerId ? who(partner, s.fedPartner, s.playPartner) : ""}
    </div>
    <button class="big-btn btn-pink pet-feed-btn" id="pet-feed"${s.fedMe ? " disabled" : ""}>${icon(s.fedMe ? "check" : "utensils")}<span>${s.fedMe ? "Ya le diste de comer hoy" : `Darle de comer a ${name}`}</span></button>
    <div class="pet-hint">${s.stage.key === "egg" ? "Toca el huevo para darle calor" : `Toca a ${name} para hacerle mimos`}</div>
    <div class="pet-grow">
      ${petJourneyHtml(s, row)}
      <div class="pg-top"><span>${s.next ? `Para ser ${escapeHtml(s.next.name.toLowerCase())}` : "Llegó a la etapa máxima"}</span><b>${s.next ? `faltan ${left} ${left === 1 ? "día" : "días"}` : escapeHtml(s.stage.name)}</b></div>
      <div class="pg-bar"><i style="width:${pct}%"></i></div>
      <div class="pg-note">Crece un día cada vez que los dos le dan de comer. Darle de comer también cuenta para su racha.</div>
    </div>
    <div class="pet-label">Accesorios</div>
    <div class="pet-note">Pueden ponerle uno en la cabeza, uno en la cara y uno en el cuello al mismo tiempo.</div>
    <div class="pet-accs">${acc}</div>
    <div class="pet-label">Pintados por ustedes</div>
    <div class="pet-note">Dibujen encima de ${name} y el accesorio queda justo donde lo pintaron. Pueden ponerle hasta ${PET_CUSTOM_MAX} a la vez.</div>
    <div class="pet-accs">
      <button class="pet-acc pet-paint" id="pet-paint"><span class="pa-pic">${icon("brush")}</span><span class="pa-name">Pintar uno</span><span class="pa-req">Nuevo</span></button>
      ${mine}
    </div>
    <div class="pet-label">Color</div>
    <div class="pet-colors" id="pet-colors">${petSwatches(row.color)}</div>
    <button class="link-btn pet-rename" id="pet-rename">${icon("pencil")}<span>Cambiar nombre</span></button>
  `;
}

function renderPetSheet(sheet) {
  if (!petState.row) {
    sheet.innerHTML = `<button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>${petAdoptHtml()}`;
    bindPetAdopt(sheet);
  } else {
    sheet.innerHTML = petSheetHtml();
    bindPetSheet(sheet);
  }
  sheet.querySelector("#close-detail").addEventListener("click", closeSheet);
}

function openPetSheet() {
  if (petState.missing) {
    toast("Falta actualizar la base de datos: corre de nuevo schema.sql en Supabase", "alert", 4600);
    return;
  }
  localStorage.setItem("np_pet_intro", "1");
  const backdrop = openSheet(`<div class="pet-sheet"></div>`);
  renderPetSheet(backdrop.querySelector(".pet-sheet"));
  refreshPetUi(true);
}

function bindPetAdopt(sheet) {
  let color = "coral";
  sheet.querySelectorAll("[data-color]").forEach((b) => b.addEventListener("click", () => {
    color = b.dataset.color;
    sheet.querySelectorAll("[data-color]").forEach((x) => x.classList.toggle("on", x === b));
    sheet.querySelector("#pet-stage").innerHTML = petEggSvg(color, false, "pop");
    vibrate(10);
  }));
  sheet.querySelector("#pet-adopt").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const name = sheet.querySelector("#pet-name-input").value.replace(/[<>&"'`]/g, "").trim().slice(0, 20) || "Brasita";
    btn.disabled = true;
    btn.innerHTML = spinner();
    const { data, error } = await supabase.from("pets").insert({ couple_id: state.coupleId, name, color, created_by: state.deviceId }).select().maybeSingle();
    if (error && error.code !== "23505") {
      btn.disabled = false;
      setBtn(btn, "heart", "Adoptar");
      toast(petTableMissing(error) ? "Falta actualizar la base de datos: corre de nuevo schema.sql en Supabase" : isNetworkError(error) ? "Necesitas conexión para adoptarlo" : "No se pudo. Intenta de nuevo", "alert", 4200);
      return;
    }
    if (data) petState.row = data;
    else await loadPet();
    localStorage.setItem(PET_SEEN, "0");
    savePetCache();
    petState.sig = "";
    refreshPetUi(true);
    renderPetSheet(sheet);
    confetti(70);
    toast(`¡Adoptaron a ${petName()}! Denle de comer los dos para que nazca`, "heart", 4600);
  });
}

function bindPetSheet(sheet) {
  sheet.querySelector("#pet-feed").addEventListener("click", (e) => feedPet(e.currentTarget));
  const stage = sheet.querySelector("#pet-stage");
  stage.addEventListener("click", (e) => petLove(e));
  sheet.querySelectorAll("[data-acc]").forEach((b) => b.addEventListener("click", () => petToggleAcc(b.dataset.acc)));
  sheet.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => petAskDelete(b.dataset.del)));
  sheet.querySelector("#pet-paint").addEventListener("click", openPetPainter);
  sheet.querySelectorAll("[data-color]").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.color !== petState.row.color) updatePet({ color: b.dataset.color });
  }));
  sheet.querySelector("#pet-rename").addEventListener("click", openPetRename);
}

function petToggleAcc(key) {
  if (!petState.row) return;
  let list = petAccList(petState.row.accessory).filter((k) => !k.startsWith("c:") || petState.items.has(k.slice(2)));
  if (list.includes(key)) list = list.filter((k) => k !== key);
  else if (key.startsWith("c:")) {
    const customs = list.filter((k) => k.startsWith("c:"));
    if (customs.length >= PET_CUSTOM_MAX) list = list.filter((k) => k !== customs[0]);
    list.push(key);
  } else {
    const slot = PET_SLOTS[key];
    list = list.filter((k) => k.startsWith("c:") || PET_SLOTS[k] !== slot);
    list.push(key);
  }
  updatePet({ accessory: list.length ? list.join(",") : null });
}

function petAskDelete(id) {
  const it = petState.items.get(id);
  if (!it) return;
  const backdrop = openSheet(`
    <h2>${icon("trash")} Borrar accesorio</h2>
    <div class="sub">Se borra para los dos y ${escapeHtml(petName())} deja de usarlo.</div>
    <div class="pd-pic">${petSvg({ stage: "big", color: petState.row.color, accessory: "c:" + id, mood: "contento", cls: "thumb" })}<b>${escapeHtml(it.name)}</b></div>
    <div class="btn-row">
      <button class="big-btn btn-ghost" id="pd-cancel">${icon("x")}<span>Cancelar</span></button>
      <button class="big-btn btn-danger-fill" id="pd-ok">${icon("trash")}<span>Borrar</span></button>
    </div>
  `);
  backdrop.querySelector("#pd-cancel").addEventListener("click", openPetSheet);
  backdrop.querySelector("#pd-ok").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.innerHTML = spinner();
    const { error } = await supabase.from("pet_items").delete().eq("id", id).eq("couple_id", state.coupleId);
    if (error) {
      btn.disabled = false;
      setBtn(btn, "trash", "Borrar");
      toast(isNetworkError(error) ? "Necesitas conexión para borrarlo" : "No se pudo borrar", "alert");
      return;
    }
    petRemoveItem(id);
    const list = petAccList(petState.row.accessory);
    if (list.includes("c:" + id)) {
      const next = list.filter((k) => k !== "c:" + id);
      await updatePet({ accessory: next.length ? next.join(",") : null });
    }
    toast("Accesorio borrado", "check", 2200);
    openPetSheet();
  });
}

function petRemoveItem(id) {
  if (!petState.items.delete(id)) return;
  savePetCache();
  petState.sig = "";
  refreshPetUi();
}

function petAddItem(it, fromPartner) {
  if (!it || !it.id || petState.items.has(it.id)) return;
  petState.items.set(it.id, it);
  savePetCache();
  petState.sig = "";
  refreshPetUi();
  if (fromPartner) {
    toast(`${partnerLabel(true)} pintó un accesorio para ${petName()}: ${it.name}`, "sparkles", 4200);
    document.getElementById("toast").onclick = () => openPetSheet();
  }
}

const PET_PAINT_ZOOM = 5;

function petFloodFill(ctx, x, y, color) {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  if (x < 0 || y < 0 || x >= W || y >= H) return null;
  const d = ctx.getImageData(0, 0, W, H).data;
  const i0 = (y * W + x) * 4;
  const open = d[i0 + 3] < 128;
  const sr = d[i0];
  const sg = d[i0 + 1];
  const sb = d[i0 + 2];
  const match = open
    ? (p) => d[p * 4 + 3] < 128
    : (p) => {
      const k = p * 4;
      return d[k + 3] >= 128 && Math.abs(d[k] - sr) + Math.abs(d[k + 1] - sg) + Math.abs(d[k + 2] - sb) < 96;
    };
  const mask = new Uint8Array(W * H);
  const stack = [x, y];
  let count = 0;
  let edge = false;
  while (stack.length) {
    const sy = stack.pop();
    const sx = stack.pop();
    const row = sy * W;
    if (mask[row + sx] || !match(row + sx)) continue;
    let lx = sx;
    let rx = sx;
    while (lx > 0 && !mask[row + lx - 1] && match(row + lx - 1)) lx--;
    while (rx < W - 1 && !mask[row + rx + 1] && match(row + rx + 1)) rx++;
    for (let i = lx; i <= rx; i++) mask[row + i] = 1;
    count += rx - lx + 1;
    if (lx === 0 || rx === W - 1 || sy === 0 || sy === H - 1) edge = true;
    for (const ny of [sy - 1, sy + 1]) {
      if (ny < 0 || ny >= H) continue;
      let run = false;
      for (let i = lx; i <= rx; i++) {
        const ok = !mask[ny * W + i] && match(ny * W + i);
        if (ok && !run) stack.push(i, ny);
        run = ok;
      }
    }
  }
  if (!count) return null;
  if (open && edge && count > W * H * 0.35) return "open";
  let grown = mask;
  for (let pass = 0; pass < 2; pass++) {
    const next = grown.slice();
    for (let yy = 0; yy < H; yy++) {
      for (let xx = 0; xx < W; xx++) {
        const p = yy * W + xx;
        if (grown[p]) continue;
        if ((xx > 0 && grown[p - 1]) || (xx < W - 1 && grown[p + 1]) || (yy > 0 && grown[p - W]) || (yy < H - 1 && grown[p + W])) next[p] = 1;
      }
    }
    grown = next;
  }
  const out = document.createElement("canvas");
  out.width = W;
  out.height = H;
  const octx = out.getContext("2d");
  const img = octx.createImageData(W, H);
  const n = parseInt(color.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  for (let p = 0; p < grown.length; p++) {
    if (!grown[p]) continue;
    const k = p * 4;
    img.data[k] = r;
    img.data[k + 1] = g;
    img.data[k + 2] = b;
    img.data[k + 3] = 255;
  }
  octx.putImageData(img, 0, 0);
  return { fill: out, under: open };
}

const PET_PAINT_COLORS = ["#FF4F8B", "#F23C3C", "#FF9B2F", "#FFD35A", "#7ED957", "#3FC9A0", "#4DA8F0", "#3B5BDB", "#9B6BF2", "#C77DFF", "#8A5A3A", "#FFFFFF", "#9AA0A6", "#2A0F3D"];

function openPetPainter() {
  if (!petState.row) return;
  if (petState.itemsMissing) {
    toast("Falta actualizar la base de datos: corre de nuevo schema.sql en Supabase", "alert", 4600);
    return;
  }
  if (petState.items.size >= PET_ITEMS_MAX) {
    toast(`Ya tienen ${PET_ITEMS_MAX} accesorios pintados. Borren uno para pintar otro`, "alert", 4200);
    return;
  }
  const s = petStats();
  const guideStage = s.stage.key === "egg" ? "big" : s.stage.key === "baby" || s.stage.key === "kid" ? "big" : s.stage.key;
  const backdrop = openSheet(`
    <div class="pet-painter">
      <h2>${icon("brush")} Pinta un accesorio</h2>
      <div class="sub">Dibuja encima de ${escapeHtml(petName())}: el accesorio se le pone justo donde lo pintes.</div>
      <div class="pp-board" id="pp-board">
        <div class="pp-view" id="pp-view">
          <div class="pp-guide">${petSvg({ stage: guideStage, color: petState.row.color, accessory: "", mood: "contento", cls: "thumb" })}</div>
          <canvas id="pp-canvas" width="600" height="600" aria-label="Lienzo para pintar"></canvas>
        </div>
        <div class="pp-zoomui">
          <button class="pp-zbtn" id="pp-zout" aria-label="Alejar" disabled>${icon("minus")}</button>
          <button class="pp-zval" id="pp-zval" aria-label="Volver al tamaño normal">1×</button>
          <button class="pp-zbtn" id="pp-zin" aria-label="Acercar">${icon("plus")}</button>
        </div>
        <div class="pp-empty" id="pp-empty">${icon("brush")}<span>Pinta con un dedo, acerca con dos</span></div>
      </div>
      <div class="pp-colors" id="pp-colors">${PET_PAINT_COLORS.map((c, i) => `<button class="pp-color ${i === 0 ? "on" : ""}" data-pc="${c}" style="--pc:${c}" aria-label="Color ${i + 1}"></button>`).join("")}<label class="pp-color pp-custom" aria-label="Otro color"><input type="color" id="pp-picker" value="#FF4F8B"></label></div>
      <div class="pp-tools">
        <div class="pp-group pp-modes">
          <button class="pp-mode on" data-tool="brush" aria-label="Pincel">${icon("brush")}</button>
          <button class="pp-mode" data-tool="fill" aria-label="Rellenar">${icon("bucket")}</button>
          <button class="pp-mode" data-tool="erase" aria-label="Borrador">${icon("eraser")}</button>
        </div>
        <div class="pp-group pp-sizes">${[[6, "Fino"], [14, "Mediano"], [28, "Grueso"]].map(([w, t], i) => `<button class="pp-size ${i === 1 ? "on" : ""}" data-ps="${w}" aria-label="${t}"><i style="--ps:${Math.round(w / 2 + 3)}px"></i></button>`).join("")}</div>
        <div class="pp-group pp-acts">
          <button class="pp-act" id="pp-undo" aria-label="Deshacer" disabled>${icon("undo")}</button>
          <button class="pp-act" id="pp-clear" aria-label="Limpiar" disabled>${icon("trash")}</button>
          <button class="pp-act" id="pp-ghost" aria-label="Ocultar a la mascota">${icon("eye")}</button>
        </div>
      </div>
      <div class="field"><input id="pp-name" maxlength="24" placeholder="Ponle nombre (por ejemplo: Moño de rayas)" autocomplete="off"></div>
      <div class="btn-row">
        <button class="big-btn btn-ghost" id="pp-cancel">${icon("x")}<span>Cancelar</span></button>
        <button class="big-btn btn-pink" id="pp-save">${icon("check")}<span>Guardar</span></button>
      </div>
    </div>
  `);
  const sheet = backdrop.querySelector(".pet-painter");
  const board = sheet.querySelector("#pp-board");
  const view = sheet.querySelector("#pp-view");
  const canvas = sheet.querySelector("#pp-canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const strokes = [];
  let color = PET_PAINT_COLORS[0];
  let size = 14;
  let tool = "brush";
  let cur = null;
  let tap = null;
  let pinch = null;
  let blocked = false;
  const fingers = new Map();
  const cam = { z: 1, x: 0, y: 0 };
  const undoBtn = sheet.querySelector("#pp-undo");
  const clearBtn = sheet.querySelector("#pp-clear");
  const empty = sheet.querySelector("#pp-empty");
  const zIn = sheet.querySelector("#pp-zin");
  const zOut = sheet.querySelector("#pp-zout");
  const zVal = sheet.querySelector("#pp-zval");
  const sync = () => {
    undoBtn.disabled = !strokes.length;
    clearBtn.disabled = !strokes.length;
    empty.classList.toggle("hidden", strokes.length > 0 || cam.z > 1);
  };
  const setView = (z, x, y) => {
    const w = board.clientWidth;
    const h = board.clientHeight;
    cam.z = Math.min(PET_PAINT_ZOOM, Math.max(1, z));
    cam.x = Math.min(0, Math.max(w - w * cam.z, x));
    cam.y = Math.min(0, Math.max(h - h * cam.z, y));
    view.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})`;
    zVal.textContent = `${cam.z < 1.05 ? 1 : cam.z.toFixed(1).replace(/\.0$/, "")}×`;
    zOut.disabled = cam.z <= 1.01;
    zIn.disabled = cam.z >= PET_PAINT_ZOOM - 0.01;
    board.classList.toggle("zoomed", cam.z > 1.01);
    sync();
  };
  const zoomAt = (z, px, py) => {
    const nz = Math.min(PET_PAINT_ZOOM, Math.max(1, z));
    const cx = (px - cam.x) / cam.z;
    const cy = (py - cam.y) / cam.z;
    setView(nz, px - cx * nz, py - cy * nz);
  };
  const animateTo = (z, px, py) => {
    view.classList.add("easing");
    zoomAt(z, px, py);
    setTimeout(() => view.classList.remove("easing"), 260);
  };
  zIn.addEventListener("click", () => animateTo(cam.z * 1.6, board.clientWidth / 2, board.clientHeight / 2));
  zOut.addEventListener("click", () => animateTo(cam.z / 1.6, board.clientWidth / 2, board.clientHeight / 2));
  zVal.addEventListener("click", () => animateTo(1, 0, 0));
  board.addEventListener("gesturestart", (e) => e.preventDefault());
  board.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = board.getBoundingClientRect();
    zoomAt(cam.z * Math.exp(-e.deltaY * 0.0022), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  const drawStroke = (st) => {
    if (st.fill) {
      ctx.save();
      ctx.globalCompositeOperation = st.under ? "destination-over" : "source-over";
      ctx.drawImage(st.fill, 0, 0);
      ctx.restore();
      return;
    }
    const pts = st.points;
    ctx.save();
    ctx.globalCompositeOperation = st.erase ? "destination-out" : "source-over";
    ctx.strokeStyle = st.color;
    ctx.fillStyle = st.color;
    ctx.lineWidth = st.size;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0][0], pts[0][1], st.size / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2;
        const my = (pts[i][1] + pts[i + 1][1]) / 2;
        ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last[0], last[1]);
      ctx.stroke();
    }
    ctx.restore();
  };
  const redraw = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    strokes.forEach(drawStroke);
    if (cur) drawStroke(cur);
  };
  const pos = (e) => {
    const r = canvas.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * canvas.width, ((e.clientY - r.top) / r.height) * canvas.height];
  };
  const local = (e) => {
    const r = board.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const fillAt = ([fx, fy]) => {
    const op = petFloodFill(ctx, Math.floor(fx), Math.floor(fy), color);
    if (op === "open") {
      toast("Toca dentro de una figura cerrada para rellenarla", "bucket", 3000);
      return;
    }
    if (!op) return;
    strokes.push(op);
    redraw();
    sync();
    vibrate(10);
  };
  const startPinch = () => {
    const [a, b] = [...fingers.values()];
    pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], z: cam.z, x: cam.x, y: cam.y };
  };
  canvas.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    fingers.set(e.pointerId, local(e));
    if (fingers.size >= 2) {
      if (cur) {
        cur = null;
        redraw();
      }
      tap = null;
      blocked = true;
      if (fingers.size === 2) startPinch();
      return;
    }
    if (blocked) return;
    if (tool === "fill") {
      tap = { id: e.pointerId, at: pos(e), from: local(e) };
      return;
    }
    cur = { color, size: tool === "erase" ? size * 1.6 : size, erase: tool === "erase", points: [pos(e)], id: e.pointerId };
    redraw();
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!fingers.has(e.pointerId)) return;
    e.preventDefault();
    fingers.set(e.pointerId, local(e));
    if (pinch && fingers.size >= 2) {
      const [a, b] = [...fingers.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const nz = Math.min(PET_PAINT_ZOOM, Math.max(1, pinch.z * (d / pinch.d)));
      const cx = (pinch.m[0] - pinch.x) / pinch.z;
      const cy = (pinch.m[1] - pinch.y) / pinch.z;
      setView(nz, m[0] - cx * nz, m[1] - cy * nz);
      return;
    }
    if (tap && tap.id === e.pointerId) {
      const p = local(e);
      if (Math.hypot(p[0] - tap.from[0], p[1] - tap.from[1]) > 14) tap = null;
      return;
    }
    if (!cur || e.pointerId !== cur.id) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    evs.forEach((ev) => cur.points.push(pos(ev)));
    redraw();
  });
  const end = (e) => {
    if (!fingers.has(e.pointerId)) return;
    fingers.delete(e.pointerId);
    if (fingers.size < 2) pinch = null;
    if (!fingers.size) blocked = false;
    if (tap && tap.id === e.pointerId) {
      const at = tap.at;
      tap = null;
      if (e.type === "pointerup") fillAt(at);
      return;
    }
    if (!cur || e.pointerId !== cur.id) return;
    strokes.push(cur);
    cur = null;
    redraw();
    sync();
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  const setTool = (t) => {
    tool = t;
    sheet.querySelectorAll("[data-tool]").forEach((b) => b.classList.toggle("on", b.dataset.tool === t));
    board.dataset.tool = t;
  };
  sheet.querySelectorAll("[data-tool]").forEach((b) => b.addEventListener("click", () => {
    setTool(b.dataset.tool);
    vibrate(8);
    if (b.dataset.tool === "fill" && !localStorage.getItem("np_pp_fill")) {
      localStorage.setItem("np_pp_fill", "1");
      toast("Toca dentro de una figura cerrada para rellenarla", "bucket", 3200);
    }
  }));
  const pick = (c) => {
    color = c;
    if (tool === "erase") setTool("brush");
    sheet.querySelectorAll(".pp-color").forEach((b) => b.classList.toggle("on", b.dataset.pc === c));
  };
  sheet.querySelectorAll("[data-pc]").forEach((b) => b.addEventListener("click", () => {
    pick(b.dataset.pc);
    vibrate(8);
  }));
  const picker = sheet.querySelector("#pp-picker");
  picker.addEventListener("input", () => {
    pick(picker.value);
    const lab = sheet.querySelector(".pp-custom");
    lab.style.setProperty("--pc", picker.value);
    lab.classList.add("on", "set");
  });
  sheet.querySelectorAll("[data-ps]").forEach((b) => b.addEventListener("click", () => {
    size = Number(b.dataset.ps);
    if (tool === "fill") setTool("brush");
    sheet.querySelectorAll("[data-ps]").forEach((x) => x.classList.toggle("on", x === b));
  }));
  undoBtn.addEventListener("click", () => {
    strokes.pop();
    redraw();
    sync();
  });
  clearBtn.addEventListener("click", () => {
    strokes.length = 0;
    redraw();
    sync();
  });
  sheet.querySelector("#pp-ghost").addEventListener("click", (e) => {
    const hide = sheet.querySelector("#pp-board").classList.toggle("no-guide");
    e.currentTarget.classList.toggle("on", hide);
    e.currentTarget.setAttribute("aria-label", hide ? "Mostrar a la mascota" : "Ocultar a la mascota");
  });
  sheet.querySelector("#pp-cancel").addEventListener("click", openPetSheet);
  sheet.querySelector("#pp-save").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    if (!strokes.some((st) => st.fill || !st.erase)) {
      toast("Pinta algo primero", "brush", 2400);
      return;
    }
    const image = petExportPaint(canvas);
    if (!image) {
      toast("No se pudo guardar el dibujo. Intenta con menos detalles", "alert", 3600);
      return;
    }
    const name = sheet.querySelector("#pp-name").value.replace(/[<>&"'`]/g, "").trim().slice(0, 24) || "Mi accesorio";
    btn.disabled = true;
    btn.innerHTML = spinner();
    const row = { id: uid(), couple_id: state.coupleId, name, image, created_by: state.deviceId };
    const { error } = await supabase.from("pet_items").insert(row);
    if (error) {
      btn.disabled = false;
      setBtn(btn, "check", "Guardar");
      if (petTableMissing(error)) petState.itemsMissing = true;
      toast(petTableMissing(error) ? "Falta actualizar la base de datos: corre de nuevo schema.sql en Supabase" : isNetworkError(error) ? "Necesitas conexión para guardarlo" : "No se pudo guardar. Intenta de nuevo", "alert", 4200);
      return;
    }
    petAddItem({ ...row, created_at: new Date().toISOString() });
    if (!petAccList(petState.row.accessory).includes("c:" + row.id)) petToggleAcc("c:" + row.id);
    confetti(50);
    toast(`¡Listo! ${petName()} ya trae ${name}`, "sparkles", 3600);
    openPetSheet();
  });
}

function petExportPaint(src) {
  const ctx = src.getContext("2d");
  const data = ctx.getImageData(0, 0, src.width, src.height).data;
  let any = false;
  for (let i = 3; i < data.length; i += 16) {
    if (data[i] > 8) {
      any = true;
      break;
    }
  }
  if (!any) return null;
  for (const px of [400, 300, 220]) {
    const out = document.createElement("canvas");
    out.width = px;
    out.height = px;
    out.getContext("2d").drawImage(src, 0, 0, px, px);
    for (const q of [0.9, 0.75]) {
      let url = out.toDataURL("image/webp", q);
      if (!url.startsWith("data:image/webp")) url = out.toDataURL("image/png");
      if (url.length <= PET_IMAGE_MAX) return url;
    }
  }
  return null;
}

async function updatePet(patch) {
  const prev = { ...petState.row };
  petState.row = { ...petState.row, ...patch };
  savePetCache();
  refreshPetUi();
  vibrate(12);
  const { error } = await supabase.from("pets").update(patch).eq("couple_id", state.coupleId);
  if (error) {
    petState.row = prev;
    savePetCache();
    refreshPetUi();
    toast(isNetworkError(error) ? "Necesitas conexión para cambiarlo" : error.code === "23514" ? "Falta actualizar la base de datos: corre de nuevo schema.sql en Supabase" : "No se pudo guardar", "alert", 4200);
  }
}

function openPetRename() {
  const backdrop = openSheet(`
    <h2>${icon("letter")} Nombre</h2>
    <div class="sub">Los dos verán el nombre nuevo</div>
    <div class="field"><input id="pet-rename-input" maxlength="20" value="${escapeHtml(petName())}" autocomplete="off"></div>
    <div class="btn-row">
      <button class="big-btn btn-ghost" id="pet-rename-cancel">${icon("x")}<span>Cancelar</span></button>
      <button class="big-btn btn-pink" id="pet-rename-save">${icon("check")}<span>Guardar</span></button>
    </div>
  `);
  const input = backdrop.querySelector("#pet-rename-input");
  setTimeout(() => input.focus(), 250);
  backdrop.querySelector("#pet-rename-cancel").addEventListener("click", openPetSheet);
  backdrop.querySelector("#pet-rename-save").addEventListener("click", async () => {
    const name = input.value.replace(/[<>&"'`]/g, "").trim().slice(0, 20);
    if (!name) {
      input.focus();
      return;
    }
    await updatePet({ name });
    openPetSheet();
  });
}

function petLove(e) {
  const svg = document.querySelector("#pet-stage .pet-svg");
  if (!svg) return;
  vibrate(14);
  heartBurst(e.clientX, e.clientY, 7);
  svg.classList.remove("loved", "wiggle");
  void svg.getBoundingClientRect();
  svg.classList.add(svg.classList.contains("m-egg") ? "wiggle" : "loved");
  clearTimeout(petLove._t);
  petLove._t = setTimeout(() => svg.classList.remove("loved", "wiggle"), 1300);
  const s = petStats();
  if (s.playMe || !petState.row || petLove.busy) return;
  petLove.busy = true;
  const day = localDay();
  supabase.from("pet_care").insert({ couple_id: state.coupleId, day, device_id: state.deviceId, kind: "play" }).then(({ error }) => {
    petLove.busy = false;
    if (!error || error.code === "23505") addPetCare({ day, device_id: state.deviceId, kind: "play" });
  });
}

function petHatchFx() {
  const stage = document.querySelector("#pet-stage");
  if (!stage) return;
  stage.classList.remove("hatch");
  void stage.offsetWidth;
  stage.classList.add("hatch");
  setTimeout(() => stage.classList.remove("hatch"), 1400);
}

function petBumpFx() {
  const svg = document.querySelector("#pet-stage .pet-svg");
  if (!svg) return;
  svg.classList.remove("loved");
  void svg.getBoundingClientRect();
  svg.classList.add("loved");
  setTimeout(() => svg.classList.remove("loved"), 1400);
}

function pingPet() {
  try {
    fetch(`${cfg.SUPABASE_URL}/functions/v1/send-push`, { method: "POST", mode: "no-cors", keepalive: true, body: JSON.stringify({ type: "pet", device: state.deviceId }) }).catch(() => {});
  } catch (e) {}
}

async function feedPet(btn) {
  if (petState.busy || !petState.row) return;
  const s = petStats();
  if (s.fedMe) return;
  petState.busy = true;
  btn.disabled = true;
  btn.innerHTML = spinner();
  const day = localDay();
  const { error } = await supabase.from("pet_care").insert({ couple_id: state.coupleId, day, device_id: state.deviceId, kind: "feed" });
  petState.busy = false;
  if (error && error.code !== "23505") {
    btn.disabled = false;
    setBtn(btn, "utensils", `Darle de comer a ${escapeHtml(petName())}`);
    toast(petTableMissing(error) ? "Falta actualizar la base de datos: corre de nuevo schema.sql en Supabase" : isNetworkError(error) ? "Necesitas conexión para darle de comer" : "No se pudo. Intenta de nuevo", "alert", 4200);
    return;
  }
  await petEatFx();
  addPetCare({ day, device_id: state.deviceId, kind: "feed" });
  vibrate([30, 40, 30]);
  const now = petStats();
  if (!now.todayFull) toast(state.partnerId ? `${petName()} comió. Falta que ${partnerLabel()} le dé de comer` : `${petName()} comió`, "utensils", 3600);
  if (!error) pingPet();
  supabase.from("streak_days").upsert(
    { couple_id: state.coupleId, day, device_id: state.deviceId },
    { onConflict: "couple_id,day,device_id", ignoreDuplicates: true }
  ).then(() => addStreakDay(day, state.deviceId));
}

function petEatFx() {
  return new Promise((resolve) => {
    const stage = document.querySelector("#pet-stage");
    const svg = stage && stage.querySelector(".pet-svg");
    if (!stage || !svg) {
      resolve();
      return;
    }
    const food = document.createElement("span");
    food.className = "pet-food";
    food.innerHTML = `<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M20 9 C11 9 6 15 6 22 C6 32 20 38 20 38 C20 38 34 32 34 22 C34 15 29 9 20 9Z" fill="#FF5E7A"/><path d="M14 8 L20 12 L27 6" stroke="#3FC9A0" stroke-width="4" fill="none" stroke-linecap="round"/><g fill="#FFE08A"><circle cx="15" cy="20" r="1.5"/><circle cx="24" cy="18" r="1.5"/><circle cx="20" cy="27" r="1.5"/><circle cx="27" cy="26" r="1.5"/><circle cx="13" cy="28" r="1.5"/></g></svg>`;
    stage.appendChild(food);
    setTimeout(() => svg.classList.add("eating"), 520);
    setTimeout(() => {
      food.remove();
      const r = stage.getBoundingClientRect();
      heartBurst(r.left + r.width / 2, r.top + r.height * 0.45, 10);
    }, 760);
    setTimeout(() => {
      svg.classList.remove("eating");
      resolve();
    }, 1500);
  });
}

function subscribePet() {
  if (petState.channel) {
    try { supabase.removeChannel(petState.channel); } catch (e) {}
  }
  const ch = supabase.channel(`pet-${state.coupleId}`);
  petState.channel = ch;
  ch
    .on("postgres_changes", { event: "*", schema: "public", table: "pets", filter: `couple_id=eq.${state.coupleId}` }, (payload) => {
      if (payload.eventType === "DELETE" || !payload.new || !payload.new.couple_id) return;
      const isNew = !petState.row;
      const prev = petState.row;
      petState.row = payload.new;
      savePetCache();
      if (isNew && payload.new.created_by !== state.deviceId) {
        localStorage.setItem(PET_SEEN, "0");
        toast(`${partnerLabel(true)} adoptó a ${petName()}. Denle de comer los dos para que nazca`, "heart", 4600);
        document.getElementById("toast").onclick = () => openPetSheet();
      } else if (prev && prev.name !== payload.new.name) {
        toast(`Ahora su mascota se llama ${petName()}`, "heart", 3000);
      }
      refreshPetUi();
    })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "pet_care", filter: `couple_id=eq.${state.coupleId}` }, (payload) => {
      addPetCare(payload.new);
    })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "pet_items", filter: `couple_id=eq.${state.coupleId}` }, (payload) => {
      const it = payload.new;
      if (it && it.id) petAddItem(it, it.created_by !== state.deviceId);
    })
    .on("postgres_changes", { event: "DELETE", schema: "public", table: "pet_items" }, (payload) => {
      if (payload.old && payload.old.id) petRemoveItem(payload.old.id);
    })
    .subscribe();
}

setInterval(() => {
  if (!petState.row || document.visibilityState !== "visible") return;
  const s = petStats();
  const key = `${s.today}|${s.mood}`;
  if (petState.lastFull !== key) {
    petState.lastFull = key;
    refreshPetUi();
  }
}, 60000);

const STICKERS = [
  { key: "corazon", name: "Corazón con listón", a: "un corazón con listón", streak: 3, color: "#F23CA6", cat: "amor" },
  { key: "helado", name: "Helado", a: "un helado", streak: 5, color: "#FF8FB1", cat: "comida" },
  { key: "rosa", name: "Rosa", a: "una rosa", streak: 7, color: "#E8192E", cat: "amor" },
  { key: "carta", name: "Carta de amor", a: "una carta de amor", streak: 10, color: "#F08CB0", cat: "amor" },
  { key: "palomitas", name: "Palomitas", a: "unas palomitas", streak: 12, color: "#F25C54", cat: "comida" },
  { key: "regalo", name: "Caja de regalo", a: "una caja de regalo", streak: 14, color: "#FFB020", cat: "amor" },
  { key: "taza", name: "Café", a: "un café", streak: 17, color: "#B5651D", cat: "comida" },
  { key: "pastel", name: "Pastel", a: "un pastel", streak: 21, color: "#FF6F7E", cat: "comida" },
  { key: "ramo", name: "Ramo de flores", a: "un ramo de flores", streak: 30, color: "#EE4D8F", cat: "amor" },
  { key: "tacos", name: "Tacos", a: "unos tacos", streak: 35, color: "#8BC34A", cat: "comida" },
  { key: "globos", name: "Globos", a: "unos globos", streak: 40, color: "#FF4D6D", cat: "ocasion" },
  { key: "champana", name: "Champaña", a: "una champaña", streak: 45, color: "#E0A92E", cat: "ocasion" },
  { key: "sushi", name: "Sushi", a: "un sushi", streak: 50, color: "#FF7F50", cat: "comida" },
  { key: "boleto", name: "Boleto de cine", a: "un boleto de cine", streak: 55, color: "#C0143C", cat: "ocasion" },
  { key: "anillo", name: "Anillo", a: "un anillo", streak: 60, color: "#4FB2F2", cat: "amor" },
  { key: "lunita", name: "Luna", a: "una luna", streak: 75, color: "#FFD166", cat: "ocasion" },
  { key: "fuegos", name: "Fuegos artificiales", a: "unos fuegos artificiales", streak: 90, color: "#B565F7", cat: "ocasion" },
  { key: "diamante", name: "Diamante", a: "un diamante", streak: 100, color: "#3AA6F0", cat: "amor" },
  { key: "avion", name: "Avión", a: "un avión", streak: 120, color: "#4FB2F2", cat: "ocasion" },
  { key: "osito", name: "Osito de peluche", a: "un osito de peluche", streak: 150, color: "#C88A52", plush: true, cat: "peluche" },
  { key: "estrella", name: "Estrella fugaz", a: "una estrella fugaz", streak: 180, color: "#FFC83D", cat: "ocasion" },
  { key: "pato", name: "Patito de peluche", a: "un patito de peluche", streak: 200, color: "#FFD52E", plush: true, cat: "peluche" },
  { key: "gatito", name: "Gatito de peluche", a: "un gatito de peluche", streak: 250, color: "#F0A04B", plush: true, cat: "peluche" },
  { key: "perrito", name: "Perrito de peluche", a: "un perrito de peluche", streak: 300, color: "#D9A066", plush: true, cat: "peluche" },
  { key: "conejo", name: "Conejita de peluche", a: "una conejita de peluche", streak: 365, color: "#FF8AB4", plush: true, cat: "peluche" },
  { key: "panda", name: "Osito panda de peluche", a: "un osito panda de peluche", streak: 450, color: "#9AA0A6", plush: true, cat: "peluche" },
  { key: "zorrito", name: "Zorrito de peluche", a: "un zorrito de peluche", streak: 500, color: "#F26B21", plush: true, cat: "peluche" }
];

const STICKER_BY_KEY = Object.fromEntries(STICKERS.map((s) => [s.key, s]));
const STICKER_ALIAS = { globo: "corazon", cafe: "pastel", cupcake: "pastel", luna: "diamante", pizza: "tacos" };
let stickerUid = 0;

function stickerKey(key) {
  const k = STICKER_ALIAS[key] || key;
  return STICKER_BY_KEY[k] ? k : null;
}

function gStops(stops) {
  return stops.map(([o, c, a]) => `<stop offset="${o}" stop-color="${c}"${a !== undefined ? ` stop-opacity="${a}"` : ""}/>`).join("");
}

function gLin(id, x1, y1, x2, y2, stops) {
  return `<linearGradient id="${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${gStops(stops)}</linearGradient>`;
}

function gRad(id, cx, cy, r, stops) {
  return `<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="${r}">${gStops(stops)}</radialGradient>`;
}

function gSpark(x, y, s = 1, color = "#FFFFFF", cls = "sk-twinkle") {
  return `<path class="${cls}" d="M${x} ${y - 10 * s} Q${x + 1.5 * s} ${y - 1.5 * s} ${x + 10 * s} ${y} Q${x + 1.5 * s} ${y + 1.5 * s} ${x} ${y + 10 * s} Q${x - 1.5 * s} ${y + 1.5 * s} ${x - 10 * s} ${y} Q${x - 1.5 * s} ${y - 1.5 * s} ${x} ${y - 10 * s}Z" fill="${color}"/>`;
}

function gPhoto(id, key, anim, rx, inner = "", outer = "", defs = "") {
  return `<defs>${gBlurs(id)}${defs}</defs>${gShadow(id, 100, 182, rx, 7, 0.45)}<g class="${anim}"><image href="./icons/gifts/real/${key}.webp" x="0" y="0" width="200" height="200"/>${inner}</g>${outer}`;
}

function gGlint(id, clip, h = 220) {
  return `<g clip-path="url(#${id})"><rect class="sk-glint" x="-60" y="-10" width="26" height="${h}" fill="#fff" opacity=".55" transform="skewX(-22)"/></g>`;
}

function gBlurs(id) {
  return [1, 2, 4, 8].map((b) => `<filter id="${id}b${b}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${b === 1 ? 1.2 : b}"/></filter>`).join("");
}

function gFur(id, freq = 0.32, scale = 4.5, seed = 4, tex = 0.42) {
  return `<filter id="${id}fur" x="-12%" y="-12%" width="124%" height="124%" color-interpolation-filters="sRGB">
    <feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="1" seed="${seed}" result="n"/>
    <feDisplacementMap in="SourceGraphic" in2="n" scale="${scale}" xChannelSelector="R" yChannelSelector="G" result="d"/>
    <feTurbulence type="fractalNoise" baseFrequency="${freq * 1.7}" numOctaves="2" seed="${seed + 5}" result="m"/>
    <feColorMatrix in="m" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -0.8 ${tex}" result="a"/>
    <feComposite in="a" in2="d" operator="in" result="t"/>
    <feMerge><feMergeNode in="d"/><feMergeNode in="t"/></feMerge>
  </filter>`;
}

function gShadow(id, cx, cy, rx, ry, op = 0.5) {
  return `<ellipse class="sk-shadow" cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="#000" opacity="${op}" filter="url(#${id}b4)"/>`;
}

function gBow(id, x, y, s, g, dark, light) {
  const t = (px, py) => `${(x + px * s).toFixed(1)} ${(y + py * s).toFixed(1)}`;
  return `<g class="sk-bow">
    <path d="M${t(0, 4)} C${t(-6, 14)} ${t(-14, 34)} ${t(-18, 44)} L${t(-11, 40)} L${t(-8, 49)} C${t(-4, 36)} ${t(0, 18)} ${t(3, 6)}Z" fill="${g}"/>
    <path d="M${t(0, 4)} C${t(7, 14)} ${t(15, 32)} ${t(20, 42)} L${t(12, 39)} L${t(10, 48)} C${t(6, 34)} ${t(2, 18)} ${t(-3, 6)}Z" fill="${g}"/>
    <path d="M${t(0, 4)} C${t(-6, 14)} ${t(-14, 34)} ${t(-18, 44)}" fill="none" stroke="${dark}" stroke-width="${1.4 * s}" opacity=".5"/>
    <path d="M${t(0, 0)} C${t(-6, -26)} ${t(-42, -34)} ${t(-44, -10)} C${t(-45, 8)} ${t(-20, 10)} ${t(0, 0)}Z" fill="${g}"/>
    <path d="M${t(0, 0)} C${t(6, -26)} ${t(42, -34)} ${t(44, -10)} C${t(45, 8)} ${t(20, 10)} ${t(0, 0)}Z" fill="${g}"/>
    <path d="M${t(-4, -2)} C${t(-10, -16)} ${t(-30, -20)} ${t(-34, -8)} C${t(-26, -2)} ${t(-14, 0)} ${t(-4, -2)}Z" fill="${dark}" opacity=".6" filter="url(#${id}b2)"/>
    <path d="M${t(4, -2)} C${t(10, -16)} ${t(30, -20)} ${t(34, -8)} C${t(26, -2)} ${t(14, 0)} ${t(4, -2)}Z" fill="${dark}" opacity=".6" filter="url(#${id}b2)"/>
    <path d="M${t(-40, -4)} C${t(-36, 6)} ${t(-18, 6)} ${t(-6, 2)}" fill="none" stroke="${dark}" stroke-width="${3 * s}" opacity=".45" filter="url(#${id}b1)"/>
    <path d="M${t(40, -4)} C${t(36, 6)} ${t(18, 6)} ${t(6, 2)}" fill="none" stroke="${dark}" stroke-width="${3 * s}" opacity=".45" filter="url(#${id}b1)"/>
    <path d="M${t(-5, -12)} C${t(-12, -26)} ${t(-34, -28)} ${t(-40, -14)}" fill="none" stroke="${light}" stroke-width="${2.8 * s}" stroke-linecap="round" opacity=".9" filter="url(#${id}b1)"/>
    <path d="M${t(5, -12)} C${t(12, -26)} ${t(34, -28)} ${t(40, -14)}" fill="none" stroke="${light}" stroke-width="${2.2 * s}" stroke-linecap="round" opacity=".6" filter="url(#${id}b1)"/>
    <ellipse cx="${x}" cy="${y}" rx="${8 * s}" ry="${7 * s}" fill="${g}"/>
    <ellipse cx="${x + 2 * s}" cy="${y + 2 * s}" rx="${7 * s}" ry="${6 * s}" fill="${dark}" opacity=".35" filter="url(#${id}b1)"/>
    <ellipse cx="${x - 2.5 * s}" cy="${y - 2.5 * s}" rx="${3 * s}" ry="${1.8 * s}" fill="${light}" opacity=".9"/>
  </g>`;
}

function g3View(yaw, pitch) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  return ([x, y, z]) => {
    const x1 = x * cy + z * sy;
    const z1 = -x * sy + z * cy;
    return [x1, y * cp - z1 * sp, y * sp + z1 * cp];
  };
}

function g3Norm(a, b, c) {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}

function g3Mix(pal, t) {
  t = Math.max(0, Math.min(0.999, t)) * (pal.length - 1);
  const i = Math.floor(t);
  const f = t - i;
  const a = pal[i], b = pal[i + 1];
  const h = (c, k) => parseInt(c.slice(1 + k * 2, 3 + k * 2), 16);
  const ch = (k) => Math.round(h(a, k) + (h(b, k) - h(a, k)) * f).toString(16).padStart(2, "0");
  return `#${ch(0)}${ch(1)}${ch(2)}`;
}

function g3Hash(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function g3Refl(n) {
  return [2 * n[2] * n[0], 2 * n[2] * n[1], 2 * n[2] * n[2] - 1];
}

function g3Smooth(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function g3Pts(pts, S, ox, oy) {
  return pts.map((p) => `${(ox + p[0] * S).toFixed(1)} ${(oy - p[1] * S).toFixed(1)}`).join(" L");
}

function g3Hull(pts) {
  const p = pts.map((q) => [q[0], q[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.slice().reverse()) { while (up.length > 1 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

function g3Brilliant(cx, cy, cz, r, yawSpin = 0) {
  const P = (rad, ang, h) => [cx + rad * r * Math.cos(ang + yawSpin), cy + h * r, cz + rad * r * Math.sin(ang + yawSpin)];
  const A = (k, off = 0) => (Math.PI / 4) * k + off;
  const T = [], S = [], G = [], L = [];
  for (let k = 0; k < 8; k++) {
    T.push(P(0.56, A(k), 0.34));
    S.push(P(0.8, A(k, Math.PI / 8), 0.19));
    L.push(P(0.24, A(k, Math.PI / 8), -0.66));
  }
  for (let j = 0; j < 16; j++) G.push(P(1, (Math.PI / 8) * j, 0));
  const C = P(0, 0, -0.86);
  const f = [];
  f.push({ v: T.slice(), part: "table" });
  for (let k = 0; k < 8; k++) {
    const k1 = (k + 1) % 8, km = (k + 7) % 8;
    f.push({ v: [T[k], S[k], T[k1]], part: "star" });
    f.push({ v: [T[k], S[km], G[2 * k], S[k]], part: "bezel" });
    f.push({ v: [S[k], G[2 * k], G[2 * k + 1]], part: "ug" });
    f.push({ v: [S[k], G[2 * k + 1], G[(2 * k + 2) % 16]], part: "ug" });
    f.push({ v: [G[2 * k], L[km], C, L[k]], part: "main" });
    f.push({ v: [G[2 * k], L[k], G[2 * k + 1]], part: "lg" });
    f.push({ v: [G[2 * k + 1], L[k], G[(2 * k + 2) % 16]], part: "lg" });
  }
  return f;
}

function g3Gem(faces, view, S, ox, oy, seed, opt = {}) {
  const ice = ["#050B1C", "#16274A", "#3D5C8C", "#8DAFD8", "#D6E7FA", "#FFFFFF"];
  const fire = ["#FF5FA8", "#FFC23D", "#3FE0FF", "#9C7BFF", "#6CFFB0", "#FF7A45"];
  const all = faces.flatMap((fc) => fc.v.map(view));
  const mc = [0, 1, 2].map((k) => all.reduce((s, p) => s + p[k], 0) / all.length);
  const pf = faces.map((fc, i) => {
    const v = fc.v.map(view);
    const c = [0, 1, 2].map((k) => v.reduce((s, p) => s + p[k], 0) / v.length);
    let n = g3Norm(v[0], v[1], v[2]);
    if (n[0] * (c[0] - mc[0]) + n[1] * (c[1] - mc[1]) + n[2] * (c[2] - mc[2]) < 0) n = n.map((x) => -x);
    return { v, n, part: fc.part, z: c[2], i };
  });
  const back = pf.filter((p) => p.n[2] <= 0);
  const front = pf.filter((p) => p.n[2] > 0);
  const shade = (p, inner) => {
    const n = p.n[2] >= 0 ? p.n : p.n.map((c) => -c);
    const R = g3Refl(n);
    const h = g3Hash(p.i * 3.1 + seed);
    if (inner) return h > 0.55 ? 0.62 + h * 0.38 : 0.05 + h * 0.3;
    let b = 0.06 + 0.94 * g3Smooth(0.35, 0.8, R[1]);
    b = Math.max(b, 0.95 * g3Smooth(0.6, 0.9, Math.abs(R[0])) * g3Smooth(-0.4, 0.1, R[1]));
    b += 0.6 * Math.pow(Math.max(0, -R[0] * 0.55 + R[1] * 0.55 + R[2] * 0.62), 8);
    b = b * 0.7 + (h - 0.35) * 0.55;
    if (p.part === "table") b = 0.5 + b * 0.4;
    if ((p.part === "main" || p.part === "lg") && h > 0.5) b = Math.max(b, 0.35 + (h - 0.5) * 1.3);
    return Math.max(0, Math.min(1, b));
  };
  const path = (p) => `M${g3Pts(p.v, S, ox, oy)}Z`;
  const out = [];
  back.sort((a, b) => a.z - b.z).forEach((p) => {
    out.push(`<path d="${path(p)}" fill="${g3Mix(ice, shade(p, true))}"/>`);
  });
  front.sort((a, b) => a.z - b.z).forEach((p) => {
    const b = shade(p, false);
    const op = p.part === "table" ? 0.42 : p.part === "main" || p.part === "lg" ? 0.9 : 0.86;
    const h = g3Hash(p.i * 7.7 + seed * 1.3);
    const cls = opt.flicker ? (h > 0.78 ? ` class="sk-f1"` : h < 0.2 ? ` class="sk-f2"` : "") : "";
    out.push(`<path${cls} d="${path(p)}" fill="${g3Mix(ice, b)}" opacity="${op}"/>`);
    if (h > 0.8 && p.part !== "table") out.push(`<path d="${path(p)}" fill="${fire[Math.floor(h * 97) % fire.length]}" opacity="${(0.4 + (h - 0.8) * 2).toFixed(2)}" style="mix-blend-mode:screen"/>`);
  });
  const edges = front.map(path).join("");
  out.push(`<path d="${edges}" fill="none" stroke="#fff" stroke-width="${opt.edge || 0.6}" stroke-linejoin="round" opacity=".55"/>`);
  const hull = g3Hull(pf.flatMap((p) => p.v.map((q) => [ox + q[0] * S, oy - q[1] * S])));
  return { svg: out.join(""), hull: `M${hull.map((q) => `${q[0].toFixed(1)} ${q[1].toFixed(1)}`).join(" L")}Z` };
}

function g3Band(view, S, ox, oy, o) {
  const gold = ["#241300", "#5E3A03", "#A66C0C", "#E0A526", "#FFD45E", "#FFF0B5", "#FFFFFF"];
  const N = o.n || 96, M = 10;
  const prof = [];
  for (let m = 0; m < M; m++) {
    const a = (2 * Math.PI * m) / M;
    const c = Math.cos(a), s = Math.sin(a);
    prof.push([o.R + (o.t / 2) * Math.sign(c) * Math.pow(Math.abs(c), 0.55), (o.w / 2) * Math.sign(s) * Math.pow(Math.abs(s), 0.7)]);
  }
  const pt = (j, m) => {
    const th = (2 * Math.PI * j) / N + Math.PI / 2;
    const [rr, ss] = prof[m % M];
    return view([rr * Math.cos(th), rr * Math.sin(th), ss]);
  };
  const quads = [];
  for (let j = 0; j < N; j++) for (let m = 0; m < M; m++) {
    const v = [pt(j, m), pt(j + 1, m), pt(j + 1, m + 1), pt(j, m + 1)];
    const n = g3Norm(v[0], v[1], v[2]);
    if (n[2] <= 0) continue;
    quads.push({ v, n, z: (v[0][2] + v[2][2]) / 2, j, m });
  }
  quads.sort((a, b) => a.z - b.z);
  const L = [-0.45, 0.62, 0.64];
  const ll = Math.hypot(...L);
  const groups = [];
  let last = null;
  for (const q of quads) {
    const R = g3Refl(q.n);
    let b = 0.1 + 0.58 * g3Smooth(-0.4, 0.95, R[1]) + 0.12 * g3Smooth(0.2, 1, -R[0]);
    const band = Math.abs(R[1] + 0.05);
    b *= 0.3 + 0.7 * g3Smooth(0.02, 0.22, band);
    b += 0.75 * Math.pow(Math.max(0, (R[0] * L[0] + R[1] * L[1] + R[2] * L[2]) / ll), 18);
    b += 0.35 * Math.pow(Math.max(0, R[0] * 0.7 + R[1] * 0.1 + R[2] * 0.7), 10);
    const c = g3Mix(gold, Math.round(b * 40) / 40);
    const d = g3D(q.v, S, ox, oy);
    if (last && last[0] === c) last[1].push(d);
    else { last = [c, [d]]; groups.push(last); }
  }
  return groups.map(([c, ds]) => `<path d="${ds.join("")}" fill="${c}"/>`).join("");
}

const G3_CACHE = {};

function g3Cached(key, build, id) {
  if (!G3_CACHE[key]) G3_CACHE[key] = build("@@");
  return G3_CACHE[key].split("@@").join(id);
}

function g3Rgb(h) {
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
}

function g3Hex(c) {
  return "#" + c.map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, "0")).join("");
}

function g3Unit(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

const G3L = g3Unit([-0.55, 0.7, 0.6]);

function g3Mat(hex, o = {}) {
  return Object.assign({ rgb: g3Rgb(hex), amb: 0.34, dif: 0.78, spec: 0, sh: 30, env: 0, wrap: 0, rim: 0 }, o, o.back ? { back: g3Mat(o.back, Object.assign({}, o, { back: null })) } : {});
}

function g3Lit(n, m, q = 1, c = null) {
  const L = m.pl && c ? g3Unit([m.pl[0] - c[0], m.pl[1] - c[1], m.pl[2] - c[2]]) : G3L;
  const nl = n[0] * L[0] + n[1] * L[1] + n[2] * L[2];
  const d = Math.max(0, (nl + m.wrap) / (1 + m.wrap));
  const R = g3Refl(n);
  const rl = Math.max(0, R[0] * L[0] + R[1] * L[1] + R[2] * L[2]);
  const sp = m.spec * Math.pow(rl, m.sh);
  const sky = m.env * g3Smooth(-0.1, 1, R[1]);
  const ao = 0.72 + 0.28 * (n[1] + 1) / 2;
  const rim = m.rim * Math.pow(1 - Math.max(0, n[2]), 2.2);
  const tint = m.metal ? m.rgb : [1, 1, 1];
  return g3Hex(m.rgb.map((c, i) => Math.round((c * (m.amb + m.dif * d) * ao + (sp + sky) * tint[i] + rim) * 255 / q) * q / 255));
}

function g3Rot(ax, ay, az) {
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(ax || 0), Math.sin(ax || 0), Math.cos(ay || 0), Math.sin(ay || 0), Math.cos(az || 0), Math.sin(az || 0)];
  return ([x, y, z]) => {
    let p = [x * cz - y * sz, x * sz + y * cz, z];
    p = [p[0], p[1] * cx - p[2] * sx, p[1] * sx + p[2] * cx];
    return [p[0] * cy + p[2] * sy, p[1], -p[0] * sy + p[2] * cy];
  };
}

function g3Grid(fn, nu, nv, mat, o = {}) {
  const P = [];
  for (let i = 0; i <= nu; i++) {
    P.push([]);
    for (let j = 0; j <= nv; j++) P[i].push(fn(i / nu, j / nv));
  }
  const f = [];
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const v = [P[i][j], P[i + 1][j], P[i + 1][j + 1], P[i][j + 1]];
    const c = [0, 1, 2].map((k) => (v[0][k] + v[1][k] + v[2][k] + v[3][k]) / 4);
    f.push({ v, mat: typeof mat === "function" ? mat(c, i / nu, j / nv) : mat, ref: o.ref ? o.ref(c) : null, two: o.two, bias: o.bias || 0 });
  }
  return f;
}

function g3Ell(c, r, mat, o = {}) {
  const rot = o.rot ? g3Rot(...o.rot) : (p) => p;
  const def = o.def || ((p) => p);
  return g3Grid((u, v) => {
    const th = u * 2 * Math.PI, ph = v * Math.PI;
    const p = def([r[0] * Math.sin(ph) * Math.cos(th), r[1] * Math.cos(ph), r[2] * Math.sin(ph) * Math.sin(th)]);
    const q = rot(p);
    return [c[0] + q[0], c[1] + q[1], c[2] + q[2]];
  }, o.nu || 28, o.nv || 16, mat, { ref: () => c, bias: o.bias });
}

function g3N(x) {
  const s = (Math.round(x * 10) / 10).toString();
  return s.replace(/^(-?)0\./, "$1.");
}

function g3D(pts, S, ox, oy) {
  let px = Math.round((ox + pts[0][0] * S) * 10), py = Math.round((oy - pts[0][1] * S) * 10);
  let d = `M${g3N(px / 10)} ${g3N(py / 10)}`;
  for (let i = 1; i < pts.length; i++) {
    const x = Math.round((ox + pts[i][0] * S) * 10), y = Math.round((oy - pts[i][1] * S) * 10);
    const dy = g3N((y - py) / 10);
    d += `l${g3N((x - px) / 10)}${dy[0] === "-" ? "" : " "}${dy}`;
    px = x;
    py = y;
  }
  return d + "z";
}

function g3Draw(faces, view, S, ox, oy, o = {}) {
  const list = [];
  for (const f of faces) {
    const v = f.v.map(view);
    const a = [v[2][0] - v[0][0], v[2][1] - v[0][1], v[2][2] - v[0][2]];
    const b = [v[3][0] - v[1][0], v[3][1] - v[1][1], v[3][2] - v[1][2]];
    let n = g3Unit([a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]);
    const c = [0, 1, 2].map((k) => (v[0][k] + v[1][k] + v[2][k] + v[3][k]) / 4);
    if (f.ref) {
      const r = view(f.ref);
      if (n[0] * (c[0] - r[0]) + n[1] * (c[1] - r[1]) + n[2] * (c[2] - r[2]) < 0) n = n.map((x) => -x);
    }
    let mat = f.mat;
    if (n[2] <= 0) {
      if (!f.two) continue;
      n = n.map((x) => -x);
      mat = mat.back || mat;
    }
    list.push({ v, n, mat, c, z: c[2] + f.bias });
  }
  if (o.sort !== false) list.sort((p, q) => p.z - q.z);
  const q = o.q || 6;
  const groups = [];
  const byCol = {};
  let last = null;
  for (const p of list) {
    const col = g3Lit(p.n, p.mat, q, p.c);
    const d = g3D(p.v, S, ox, oy);
    if (o.sort === false) {
      if (!byCol[col]) { byCol[col] = []; groups.push([col, byCol[col]]); }
      byCol[col].push(d);
    } else if (last && last[0] === col) last[1].push(d);
    else { last = [col, [d]]; groups.push(last); }
  }
  return groups.map(([c, ds]) => `<path d="${ds.join("")}" fill="${c}"/>`).join("");
}

function g3Seq(parts, view, S, ox, oy, auto = false, q = 10) {
  let ps = parts.map((f) => ({ f, z: f.reduce((a, x) => a + view(x.v[0])[2], 0) / (f.length || 1) }));
  if (auto) ps = ps.sort((a, b) => a.z - b.z);
  return ps.map((p) => g3Draw(p.f, view, S, ox, oy, { sort: !!p.f.sorted, q })).join("");
}

function g3Heart2(x, y) {
  const px = Math.abs(x), py = y;
  if (py + px > 1) return Math.hypot(px - 0.25, py - 0.75) - Math.SQRT2 / 4;
  const m = 0.5 * Math.max(px + py, 0);
  return Math.sqrt(Math.min((px) * (px) + (py - 1) * (py - 1), (px - m) * (px - m) + (py - m) * (py - m))) * Math.sign(px - py);
}

function g3HeartSdf(p) {
  const x = p[0] * 0.62, y = (p[1] + 0.95) * 0.58, e = 0.07;
  const d = (g3Heart2(x, y) * 2 + g3Heart2(x + e, y) + g3Heart2(x - e, y) + g3Heart2(x, y + e) + g3Heart2(x, y - e)) / 6;
  const t = 0.6 * Math.pow(Math.max(0, Math.min(1, -d / 0.3)), 0.6);
  return Math.abs(p[2]) - t;
}

function g3Implicit(f, c, sz, mat, o = {}) {
  const rot = o.rot ? g3Rot(...o.rot) : (p) => p;
  return g3Grid((u, v) => {
    const th = u * 2 * Math.PI, ph = v * Math.PI;
    const d = [Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th)];
    const o0 = o.origin || [0, 0, 0];
    let lo = 0, hi = 2.2;
    for (let i = 0; i < 26; i++) {
      const m = (lo + hi) / 2;
      if (f([o0[0] + d[0] * m, o0[1] + d[1] * m, o0[2] + d[2] * m]) < 0) lo = m; else hi = m;
    }
    const r = (lo + hi) / 2;
    const q = rot([(o0[0] + d[0] * r) * sz, (o0[1] + d[1] * r) * sz, (o0[2] + d[2] * r) * sz]);
    return [c[0] + q[0], c[1] + q[1], c[2] + q[2]];
  }, o.nu || 40, o.nv || 20, mat, { ref: () => c });
}

function g3HeartP(c, sz, mat, o = {}) {
  const rot = o.rot ? g3Rot(...o.rot) : (p) => p;
  const D = o.depth || 0.42;
  return g3Grid((u, v) => {
    const th = u * 2 * Math.PI, ph = v * Math.PI;
    const hx = (16 * Math.pow(Math.sin(th), 3)) / 17;
    const hy = (13 * Math.cos(th) - 5 * Math.cos(2 * th) - 2 * Math.cos(3 * th) - Math.cos(4 * th)) / 17 + 0.12;
    const k = Math.sin(ph);
    const q = rot([hx * k * sz, hy * k * sz, D * Math.cos(ph) * sz * (0.55 + 0.45 * k)]);
    return [c[0] + q[0], c[1] + q[1], c[2] + q[2]];
  }, o.nu || 40, o.nv || 16, mat, { ref: () => c });
}

function g3Heart(c, sz, mat, o = {}) {
  return g3Implicit(g3HeartSdf, c, sz, mat, Object.assign({ origin: [0, 0.12, 0] }, o));
}

function g3At(view, S, ox, oy, p) {
  const q = view(p);
  return [+(ox + q[0] * S).toFixed(1), +(oy - q[1] * S).toFixed(1), q[2]];
}

function g3Smoothing(k, sd = 1.5, name = "sm") {
  return `<filter id="${k}${name}" x="-5%" y="-5%" width="110%" height="110%" color-interpolation-filters="sRGB"><feMorphology in="SourceGraphic" operator="dilate" radius=".6" result="g"/><feGaussianBlur in="g" stdDeviation="${sd}" result="b"/><feMorphology in="SourceAlpha" operator="dilate" radius=".6" result="a"/><feComposite in="b" in2="a" operator="in" result="c"/><feMerge><feMergeNode in="g"/><feMergeNode in="c"/></feMerge></filter>`;
}


function g3Plush(hex, o = {}) {
  return g3Mat(hex, Object.assign({ amb: 0.4, dif: 0.72, wrap: 0.45, rim: 0.1, spec: 0.05, sh: 6 }, o));
}

function g3Box(a, b, mat, o = {}) {
  const [x0, y0, z0] = a, [x1, y1, z1] = b;
  const c = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
  const n = o.n || 1;
  const face = (fn) => g3Grid(fn, n, n, mat, { ref: () => c });
  const L = (t, p, q) => p + (q - p) * t;
  const only = o.only || "ZzXxYy";
  const fs = { Z: (u, v) => [L(u, x0, x1), L(v, y0, y1), z1], z: (u, v) => [L(u, x0, x1), L(v, y0, y1), z0], X: (u, v) => [x1, L(v, y0, y1), L(u, z0, z1)], x: (u, v) => [x0, L(v, y0, y1), L(u, z0, z1)], Y: (u, v) => [L(u, x0, x1), y1, L(v, z0, z1)], y: (u, v) => [L(u, x0, x1), y0, L(v, z0, z1)] };
  return only.split("").map((f) => face(fs[f])).flat();
}

function g3Loop(c, ang, mat, o = {}) {
  const Rm = o.R || 0.3, rm = o.r || 0.05, w = o.w || 2.6;
  const rot = g3Rot(o.tilt || 0, ang, o.roll || 0);
  return g3Grid((u, v) => {
    const U = u * 2 * Math.PI, V = v * 2 * Math.PI;
    const pin = Math.sqrt((1 - Math.cos(U)) / 2);
    const rr = Rm + rm * Math.cos(V);
    const p = [Rm - rr * Math.cos(U), rr * Math.sin(U) * (o.sy || 0.72) * (0.25 + 0.75 * pin), rm * w * Math.sin(V) * (0.45 + 0.55 * pin)];
    const q = rot(p);
    return [c[0] + q[0], c[1] + q[1], c[2] + q[2]];
  }, o.nu || 30, o.nv || 8, mat, { two: true });
}

function g3Tri(A, B, C, mat, o = {}) {
  const bz = o.bulge || 0;
  const nrm = o.nrm || [0, 0, 1];
  return g3Grid((s, t) => {
    const e = [B[0] + (C[0] - B[0]) * t, B[1] + (C[1] - B[1]) * t, B[2] + (C[2] - B[2]) * t];
    const p = [A[0] + (e[0] - A[0]) * s, A[1] + (e[1] - A[1]) * s, A[2] + (e[2] - A[2]) * s];
    const h = bz * 4 * s * (1 - s) * Math.sin(Math.PI * t) * (0.6 + 0.4 * s);
    return [p[0] + nrm[0] * h, p[1] + nrm[1] * h, p[2] + nrm[2] * h];
  }, o.n || 8, o.n || 8, mat, { ref: () => [0, 0, -5], two: true });
}

const STICKER_ART = {
  corazon: (id) => g3Cached("corazonP", (k) => {
    const view = g3View(0.32, 0.08);
    const S = 78, ox = 100, oy = 96;
    const R = g3Mat("#E3122E", { spec: 1.1, sh: 55, env: 0.22, amb: 0.36, dif: 0.8, rim: 0.1 });
    const G = g3Mat("#E8A71E", { spec: 1, sh: 26, env: 0.5, amb: 0.3, dif: 0.7, metal: true });
    const rib = (p) => Math.abs(p[1] - 0.02 + 0.32 * p[0]) < 0.1;
    const heart = g3HeartP([0, 0, 0], 0.95, (c) => (rib(c) ? G : R), { nu: 64, nv: 24, depth: 0.44 });
    const P = (p) => g3At(view, S, ox, oy, p);
    const bw = P([-0.06, 0.04, 0.44]);
    const h1 = P([-0.48, 0.5, 0.3]), h2 = P([0.48, 0.48, 0.22]);
    return `
      <defs>
        ${gBlurs(k)}
        ${g3Smoothing(k, 1.1)}
        ${gRad(k + "g", "38%", "30%", "75%", [[0, "#FFF2B8"], [0.45, "#F2B731"], [1, "#9C6406"]])}
      </defs>
      ${gShadow(k, 100, 184, 56, 8, 0.55)}
      <g class="sk-beat">
        <g filter="url(#${k}sm)">${g3Seq([heart], view, S, ox, oy)}</g>
        <ellipse cx="${h1[0]}" cy="${h1[1]}" rx="15" ry="7" transform="rotate(-38 ${h1[0]} ${h1[1]})" fill="#fff" opacity=".75" filter="url(#${k}b2)"/>
        <circle cx="${h1[0] + 16}" cy="${h1[1] - 10}" r="3" fill="#fff" opacity=".85"/>
        <ellipse cx="${h2[0]}" cy="${h2[1]}" rx="8" ry="4" transform="rotate(30 ${h2[0]} ${h2[1]})" fill="#fff" opacity=".4" filter="url(#${k}b1)"/>
        ${gBow(k, bw[0], bw[1], 0.95, `url(#${k}g)`, "#8E5A04", "#FFF4C4")}
      </g>
      ${gSpark(162, 140, 0.8, "#FFE7A8", "sk-twinkle d2")}${gSpark(36, 36, 0.7, "#FFFFFF")}`;
  }, id),

  rosa: (id) => gPhoto(id, "rosa", "sk-sway", 35, "", `${gSpark(158, 40, 0.8, "#FFE3EC")}${gSpark(40, 76, 0.6, "#FFFFFF", "sk-twinkle d2")}`),
  carta: (id) => g3Cached("carta", (k) => {
    const view = g3View(0.22, -0.42);
    const S = 78, ox = 100, oy = 116;
    const pl = [-2, 3, 3];
    const Pa = (hex, o = {}) => g3Mat(hex, Object.assign({ amb: 0.56, dif: 0.5, spec: 0.12, sh: 10, pl }, o));
    const W = 0.82, H = 0.52;
    const back = [g3Grid((u, v) => [-W + 2 * W * u, -H + 2 * H * v, -0.03], 1, 1, Pa("#E9CFD3"), { ref: () => [0, 0, -5] })];
    const bflap = [g3Tri([0, H + 0.56, -0.03], [-W, H, -0.03], [W, H, -0.03], Pa("#E3AEBB"), { n: 4 })];
    const letter = [g3Grid((u, v) => [-0.7 + 1.4 * u, -0.44 + 0.88 * v, -0.015], 2, 2, Pa("#FFFFFF", { amb: 0.62 }), { ref: () => [0, 0, -5] })];
    const sideL = [g3Tri([0.02, 0.0, 0.0], [-W, H, 0], [-W, -H, 0], Pa("#F3E6D6"), { bulge: 0.03 })];
    const sideR = [g3Tri([-0.02, 0.0, 0.0], [W, -H, 0], [W, H, 0], Pa("#F1E2D0"), { bulge: 0.03 })];
    const bot = [g3Tri([0, 0.08, 0.01], [-W, -H, 0.01], [W, -H, 0.01], Pa("#FAF2E8"), { bulge: 0.06 })];
    const top = [g3Tri([0, -0.16, 0.03], [W, H, 0.02], [-W, H, 0.02], Pa("#FFFBF4"), { bulge: 0.05 })];
    const P = (p) => g3At(view, S, ox, oy, p);
    const pts = (a) => a.map((p) => P(p).slice(0, 2).join(" ")).join(" L");
    const tip = P([0, -0.16, 0.05]);
    const l1 = P([-0.55, 0.32, -0.01]), l2 = P([0.3, 0.32, -0.01]), l3 = P([-0.55, 0.2, -0.01]), l4 = P([0.45, 0.2, -0.01]), l5 = P([-0.55, 0.08, -0.01]), l6 = P([0.15, 0.08, -0.01]);
    const hrt = P([0.5, 0.32, -0.01]);
    return `
      <defs>
        ${gBlurs(k)}
        ${g3Smoothing(k, 1.2)}
        ${gRad(k + "w", "36%", "30%", "75%", [[0, "#F0485A"], [0.55, "#B30F24"], [1, "#6A0512"]])}
      </defs>
      ${gShadow(k, 104, 172, 72, 9, 0.55)}
      <g class="sk-float">
        <g transform="rotate(-5 100 110)">
          <g filter="url(#${k}sm)">${g3Seq(back, view, S, ox, oy)}</g>
          <g class="sk-back-flap"><g filter="url(#${k}sm)">${g3Seq(bflap, view, S, ox, oy)}</g></g>
          <g class="sk-letter">
            <g filter="url(#${k}sm)">${g3Seq(letter, view, S, ox, oy)}</g>
            <path d="M${l1[0]} ${l1[1]} L${l2[0]} ${l2[1]} M${l3[0]} ${l3[1]} L${l4[0]} ${l4[1]} M${l5[0]} ${l5[1]} L${l6[0]} ${l6[1]}" stroke="#C9A6AE" stroke-width="2.6" stroke-linecap="round"/>
            <path transform="translate(${hrt[0] - 132} ${hrt[1] - 62})" d="M132 60 C128 56 124 58 126 62 C127 65 132 68 132 68 C132 68 137 65 138 62 C140 58 136 56 132 60Z" fill="#E23B57"/>
          </g>
          <g filter="url(#${k}sm)">${g3Seq([sideL[0], sideR[0]], view, S, ox, oy)}</g>
          <path d="M${pts([[-W, -H, 0.012], [0, 0.08, 0.04], [W, -H, 0.012]])}" fill="none" stroke="#000" stroke-width="5" opacity=".1" filter="url(#${k}b2)"/>
          <g filter="url(#${k}sm)">${g3Seq(bot, view, S, ox, oy)}</g>
          <path d="M${pts([[-W, -H, 0.012], [0, 0.08, 0.02], [W, -H, 0.012]])}" fill="none" stroke="#D8C2A6" stroke-width="1.2" stroke-linejoin="round"/>
          <g class="sk-flap">
            <path d="M${pts([[-W, H, 0.02], [0, -0.16, 0.05], [W, H, 0.02]])}" fill="none" stroke="#000" stroke-width="7" opacity=".14" filter="url(#${k}b4)" transform="translate(0 4)"/>
            <g filter="url(#${k}sm)">${g3Seq(top, view, S, ox, oy)}</g>
            <path d="M${pts([[-W, H, 0.022], [0, -0.16, 0.05], [W, H, 0.022]])}" fill="none" stroke="#E2CDB2" stroke-width="1.2" stroke-linejoin="round"/>
            <path d="M${pts([[-W + 0.08, H - 0.02, 0.03], [-0.05, -0.1, 0.06]])}" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".9"/>
          </g>
          <g class="sk-seal" transform="translate(${tip[0] - 100} ${tip[1] - 126})">
            <circle cx="100" cy="128" r="19" fill="#000" opacity=".35" filter="url(#${k}b2)" transform="translate(2 3)"/>
            <path d="M100 108 C106 108 108 111 112 112 C117 114 118 118 119 122 C121 127 119 131 117 135 C115 140 110 142 105 145 C101 147 96 146 92 144 C86 142 83 138 81 133 C79 128 80 123 82 119 C84 113 89 110 94 109 C96 108 98 108 100 108Z" fill="url(#${k}w)"/>
            <circle cx="100" cy="127" r="12" fill="none" stroke="#6A0512" stroke-width="2" opacity=".55"/>
            <path d="M100 135 C92 130 90 125 92 121 C94 117 99 118 100 122 C101 118 106 117 108 121 C110 125 108 130 100 135Z" fill="#7E0716"/>
            <path d="M100 136 C92 131 90 126 92 122" fill="none" stroke="#F06A7A" stroke-width="1.4" opacity=".8" transform="translate(0.8 0.8)"/>
            <ellipse cx="92" cy="115" rx="5" ry="2.6" transform="rotate(-30 92 115)" fill="#fff" opacity=".55" filter="url(#${k}b1)"/>
          </g>
        </g>
      </g>
      <g class="sk-rise">
        <path d="M100 50 C93 45 91 40 93 37 C95 34 99 35 100 38 C101 35 105 34 107 37 C109 40 107 45 100 50Z" fill="#FF5C7A"/>
      </g>
      ${gSpark(162, 52, 0.75, "#FFFFFF")}${gSpark(38, 58, 0.6, "#FFD1E0", "sk-twinkle d2")}`;
  }, id),

  regalo: (id) => g3Cached("regalo", (k) => {
    const view = g3View(0.62, 0.36);
    const S = 58, ox = 100, oy = 112;
    const R = g3Mat("#D8142C", { spec: 0.45, sh: 14, env: 0.08, amb: 0.5, dif: 0.7, pl: [-2.2, 2.4, 2.6] });
    const G = g3Mat("#F4B62E", { spec: 0.7, sh: 16, env: 0.18, amb: 0.5, dif: 0.62, pl: [-2.2, 2.4, 2.6] });
    G.back = g3Mat("#E3A62A", { spec: 0.3, sh: 12, env: 0.05, amb: 0.5, dif: 0.5 });
    const e = 0.012;
    const body = [g3Box([-0.78, -0.95, -0.78], [0.78, 0.32, 0.78], R, { n: 7 })];
    const bodyR = [g3Box([-0.12, -0.95, -0.78 - e], [0.12, 0.32, 0.78 + e], G, { only: "Zz", n: 5 }).concat(g3Box([-0.78 - e, -0.95, -0.12], [0.78 + e, 0.32, 0.12], G, { only: "Xx", n: 5 }))];
    const lid = [g3Box([-0.86, 0.26, -0.86], [0.86, 0.6, 0.86], R, { n: 7 })];
    const lidR = [g3Box([-0.13, 0.26, -0.86 - e], [0.13, 0.6 + e, 0.86 + e], G, { only: "ZzY", n: 5 }).concat(g3Box([-0.86 - e, 0.26, -0.13], [0.86 + e, 0.6 + e, 0.13], G, { only: "XxY", n: 5 }))];
    const smB = g3Smoothing(k, 1.4, "sx");
    const bow = [
      g3Loop([0.03, 0.66, 0], 0.2, G, { tilt: 0.45, roll: 0.42, R: 0.36, r: 0.022, w: 6.5, sy: 0.9, nu: 40, nv: 6 }),
      g3Loop([-0.03, 0.66, 0], Math.PI - 0.2, G, { tilt: -0.45, roll: 0.42, R: 0.36, r: 0.022, w: 6.5, sy: 0.9, nu: 40, nv: 6 }),
      g3Ell([0, 0.68, 0], [0.13, 0.11, 0.14], G, { nu: 14, nv: 8 }),
    ];
    const P = (p) => g3At(view, S, ox, oy, p);
    const sh = P([0, 0.26, 0]);
    return `
      <defs>
        ${gBlurs(k)}
        ${g3Smoothing(k, 0.6)}
        ${smB}
      </defs>
      ${gShadow(k, 100, 180, 66, 10, 0.55)}
      <g class="sk-hop">
        <g filter="url(#${k}sx)">${g3Seq(body, view, S, ox, oy)}</g>
        <g filter="url(#${k}sm)">${g3Seq(bodyR, view, S, ox, oy)}</g>
        <g class="sk-lid">
          <ellipse cx="${sh[0]}" cy="${sh[1] + 4}" rx="52" ry="12" fill="#000" opacity=".35" filter="url(#${k}b4)"/>
          <g filter="url(#${k}sx)">${g3Seq(lid, view, S, ox, oy)}</g>
          <g filter="url(#${k}sm)">${g3Seq(lidR, view, S, ox, oy)}</g>
          <path d="M${P([-0.86, 0.6, 0.86]).slice(0, 2).join(" ")} L${P([0.86, 0.6, 0.86]).slice(0, 2).join(" ")} L${P([0.86, 0.6, -0.86]).slice(0, 2).join(" ")}" fill="none" stroke="#FF8A96" stroke-width="1.4" stroke-linejoin="round" opacity=".7"/>
          <g class="sk-bow" filter="url(#${k}sx)">${g3Draw(bow.flat(), view, S, ox, oy)}</g>
        </g>
      </g>
      ${gSpark(166, 56, 0.8, "#FFF2B8")}${gSpark(32, 140, 0.6, "#FFFFFF", "sk-twinkle d2")}`;
  }, id),

  pastel: (id) => gPhoto(id, "pastel", "sk-cake", 59, [[66.8, 27.9], [100, 24.7], [133.2, 27.9]].map(([x, y], i) => `<circle class="sk-glow" cx="${x}" cy="${y}" r="15" fill="url(#${id}fg)" style="animation-delay:${i * 0.4}s"/>`).join(""), `${gSpark(172, 70, 0.7, "#FFE7A8")}${gSpark(26, 96, 0.55, "#FFFFFF", "sk-twinkle d2")}`, gRad(id + "fg", "50%", "50%", "50%", [[0, "#FFD678", 0.75], [0.45, "#FFAA3C", 0.28], [1, "#FF9628", 0]])),
  ramo: (id) => gPhoto(id, "ramo", "sk-sway", 50, "", `${gSpark(170, 44, 0.75, "#FFE3EC")}${gSpark(30, 60, 0.6, "#FFFFFF", "sk-twinkle d2")}${gSpark(166, 136, 0.5, "#FFFFFF", "sk-twinkle d3")}`),
  champana: (id) => gPhoto(id, "champana", "sk-float", 43, [[138, 50, 1.5, 0], [146, 52, 1.1, 0.8], [142, 48, 1.3, 1.6]].map(([x, y, r, d]) => `<circle class="sk-fizz" cx="${x}" cy="${y}" r="${r}" fill="#FFF6D8" style="animation-delay:${d}s"/>`).join(""), `${gSpark(40, 40, 0.75, "#FFE7A8")}${gSpark(120, 26, 0.55, "#FFFFFF", "sk-twinkle d2")}`),
  helado: (id) => gPhoto(id, "helado", "sk-bob", 57, "", `${gSpark(158, 40, 0.7, "#FFE3EC")}${gSpark(40, 70, 0.55, "#FFFFFF", "sk-twinkle d2")}`),
  tacos: (id) => gPhoto(id, "tacos", "sk-bob", 60, "", `${gSpark(166, 40, 0.65, "#FFF3C4")}${gSpark(34, 60, 0.5, "#FFFFFF", "sk-twinkle d2")}`),
  sushi: (id) => gPhoto(id, "sushi", "sk-bob", 62, "", `${gSpark(166, 82, 0.6, "#FFFFFF")}${gSpark(36, 96, 0.5, "#FFE7A8", "sk-twinkle d2")}`),
  palomitas: (id) => gPhoto(id, "palomitas", "sk-bob", 60, [[84, 30, -8, ""], [114, 26, 7, " d2"], [98, 34, 3, " d3"]].map(([x, y, px, d]) => `<circle class="sk-kernel${d}" style="--px:${px}px" cx="${x}" cy="${y}" r="5" fill="#FFF6D8" stroke="#F0D9A0" stroke-width="1"/>`).join(""), `${gSpark(166, 60, 0.6, "#FFE7A8")}${gSpark(34, 84, 0.5, "#FFFFFF", "sk-twinkle d2")}`),
  taza: (id) => gPhoto(id, "taza", "sk-bob", 60, "", [[88, 70, ""], [102, 74, " d2"], [116, 70, " d3"]].map(([x, y, d]) => `<path class="sk-steam${d}" d="M${x} ${y} q-6 -8 0 -16 q6 -8 0 -16" fill="none" stroke="#FFFFFF" stroke-width="4" stroke-linecap="round" opacity=".7" filter="url(#${id}b2)"/>`).join("")),
  globos: (id) => gPhoto(id, "globos", "sk-sway", 60, "", `${gSpark(166, 36, 0.7, "#FFE3EC")}${gSpark(34, 56, 0.55, "#FFFFFF", "sk-twinkle d2")}`),
  boleto: (id) => gPhoto(id, "boleto", "sk-float", 60, "", `${gSpark(168, 48, 0.7, "#FFE7A8", "sk-spark")}${gSpark(30, 140, 0.55, "#FFFFFF", "sk-spark d2")}${gSpark(150, 150, 0.45, "#FFE7A8", "sk-spark d3")}`),
  lunita: (id) => gPhoto(id, "lunita", "sk-float", 60, "", `${gSpark(158, 46, 0.7, "#FFE7A8", "sk-spark")}${gSpark(170, 120, 0.5, "#FFFFFF", "sk-spark d2")}${gSpark(40, 40, 0.5, "#FFFFFF", "sk-spark d3")}`),
  fuegos: (id) => {
    const bursts = [["a", 99.3, 118.6, 0], ["b", 159.7, 143.1, 1.4], ["c", 40.1, 140.5, 2.8]];
    const defs = `${gBlurs(id)}${gLin(id + "fwt", 0, 0, 0, 1, [[0, "#FFE7A8", 0.95], [1, "#FF9A3C", 0]])}${gRad(id + "fwf", "50%", "50%", "50%", [[0, "#FFFFFF", 1], [0.4, "#FFE3A0", 0.55], [1, "#FFB347", 0]])}`;
    const parts = bursts.map(([k, cx, cy, d]) => {
      const dl = d ? `animation-delay:-${(4.2 - d).toFixed(1)}s;` : "";
      const rise = Math.round(cy - 176);
      return `<g transform="translate(${cx} 176)"><g class="fw-rocket" style="--rise:${rise}px;${dl}"><rect x="-1.4" y="2" width="2.8" height="30" rx="1.4" fill="url(#${id}fwt)"/><circle r="6" fill="#FFD27A" opacity=".35"/><circle r="3" fill="#FFF1C2"/></g></g><circle class="fw-flash" cx="${cx}" cy="${cy}" r="30" fill="url(#${id}fwf)" style="transform-origin:${cx}px ${cy}px;${dl}"/><g class="fw-burst" style="transform-origin:${cx}px ${cy}px;${dl}"><image href="./icons/gifts/real/fuegos${k}.webp" x="0" y="0" width="200" height="200"/></g>`;
    }).join("");
    return `<defs>${defs}</defs>${parts}`;
  },
  avion: (id) => gPhoto(id, "avion", "sk-fly", 62, "", `${gSpark(40, 120, 0.5, "#FFFFFF", "sk-spark")}${gSpark(166, 100, 0.5, "#FFFFFF", "sk-spark d2")}`),
  estrella: (id) => {
    const hx = 143.7, hy = 110, ang = 157.5;
    const defs = `${gBlurs(id)}${gLin(id + "mfa", 0, 0, 1, 0, [[0, "#FFFFFF", 1], [0.2, "#FFE08A", 0.95], [0.55, "#FF8A1E", 0.7], [1, "#E8350E", 0]])}${gLin(id + "mfb", 0, 0, 1, 0, [[0, "#FFD27A", 0.9], [0.5, "#FF4B14", 0.6], [1, "#9E1208", 0]])}${gRad(id + "mfh", "50%", "50%", "50%", [[0, "#FFFFFF", 0.9], [0.3, "#FFE08A", 0.65], [0.65, "#FF7A1A", 0.32], [1, "#FF3D00", 0]])}`;
    const embers = [[44, -10, 0], [56, 8, 0.5], [38, 14, 1.0], [66, -4, 1.4], [50, -16, 1.9], [60, 16, 2.3]].map(([ex, ey, dl]) => `<circle class="mt-ember" cx="14" cy="0" r="1.7" fill="#FFC46B" style="--ex:${ex}px;--ey:${ey}px;animation-delay:${dl}s"/>`).join("");
    return `<defs>${defs}</defs><g class="mt-fly"><g class="mt-fire"><circle cx="${hx}" cy="${hy}" r="34" fill="url(#${id}mfh)" class="mt-heat"/></g><image href="./icons/gifts/real/estrella.webp" x="0" y="0" width="200" height="200"/><g class="mt-fire" transform="translate(${hx} ${hy})"><circle r="24" fill="url(#${id}mfh)" opacity=".55" class="mt-heat"/><g transform="rotate(${ang})"><path class="mt-flame" d="M8 -14 Q40 -24 88 0 Q40 24 8 14 Z" fill="url(#${id}mfb)" filter="url(#${id}b2)"/><path class="mt-flame f2" d="M8 -10 Q32 -15 66 0 Q32 15 8 10 Z" fill="url(#${id}mfa)" filter="url(#${id}b1)"/><path class="mt-flame f3" d="M8 -5 Q22 -7 40 0 Q22 7 8 5 Z" fill="#FFFFFF" opacity=".9" filter="url(#${id}b1)"/>${embers}</g></g></g>`;
  },
  gatito: (id) => gPhoto(id, "gatito", "sk-bob", 60, "", `${gSpark(168, 40, 0.65, "#FFE3EC")}${gSpark(32, 70, 0.5, "#FFFFFF", "sk-twinkle d2")}`),
  perrito: (id) => gPhoto(id, "perrito", "sk-bob", 60, "", `${gSpark(168, 40, 0.65, "#FFE3EC")}${gSpark(32, 70, 0.5, "#FFFFFF", "sk-twinkle d2")}`),
  panda: (id) => gPhoto(id, "panda", "sk-bob", 60, "", `${gSpark(168, 40, 0.65, "#FFE3EC")}${gSpark(32, 70, 0.5, "#FFFFFF", "sk-twinkle d2")}`),
  zorrito: (id) => gPhoto(id, "zorrito", "sk-bob", 60, "", `${gSpark(168, 40, 0.65, "#FFE3EC")}${gSpark(32, 70, 0.5, "#FFFFFF", "sk-twinkle d2")}`),
  anillo: (id) => g3Cached("anillo", (k) => {
    const view = g3View(0.78, 0.24);
    const S = 52, ox = 100, oy = 124;
    const band = g3Band(view, S, ox, oy, { R: 1, t: 0.15, w: 0.3 });
    const gy = 1.48, gr = 0.5;
    const gem = g3Gem(g3Brilliant(0, gy, 0, gr, 0.2), view, S, ox, oy, 11, { edge: 0.5 });
    const prongs = [];
    for (let i = 0; i < 4; i++) {
      const a = (Math.PI / 2) * i + Math.PI / 4 + 0.2;
      const pts = [];
      for (let s = 0; s <= 6; s++) {
        const t = s / 6;
        const rad = gr * (1.04 - 0.7 * t * t);
        const y = gy + gr * 0.12 - t * (gy + gr * 0.12 - 1.03);
        pts.push(view([rad * Math.cos(a), y, rad * Math.sin(a)]));
      }
      const z = pts[1][2];
      prongs.push({ z, d: `M${g3Pts(pts, S, ox, oy)}`, tip: pts[0] });
    }
    const basket = [];
    for (let s = 0; s <= 24; s++) {
      const a = (2 * Math.PI * s) / 24;
      basket.push(view([gr * 0.55 * Math.cos(a), 1.12, gr * 0.55 * Math.sin(a)]));
    }
    const prongSvg = (p) => `<path d="${p.d}" fill="none" stroke="#5A3803" stroke-width="3.4" stroke-linecap="round"/>
        <path d="${p.d}" fill="none" stroke="#E9B53C" stroke-width="2.2" stroke-linecap="round"/>
        <path d="${p.d}" fill="none" stroke="#FFF4C8" stroke-width=".8" stroke-linecap="round" transform="translate(-.5 -.3)"/>
        <ellipse cx="${(ox + p.tip[0] * S).toFixed(1)}" cy="${(oy - p.tip[1] * S + 0.6).toFixed(1)}" rx="2.2" ry="2.6" fill="#F7CF5A" stroke="#6B4205" stroke-width=".6"/>`;
    const sp = view([gr * 0.56 * Math.cos(Math.PI * 0.75 + 0.2), gy + gr * 0.34, gr * 0.56 * Math.sin(Math.PI * 0.75 + 0.2)]);
    const sx = (ox + sp[0] * S).toFixed(1), sy = (oy - sp[1] * S).toFixed(1);
    const behind = prongs.filter((p) => p.z < 0);
    const front = prongs.filter((p) => p.z >= 0);
    return `
      <defs>
        ${gBlurs(k)}
        ${g3Smoothing(k, 0.8)}
        <clipPath id="${k}gc"><path d="${gem.hull}"/></clipPath>
        ${gRad(k + "hl", "50%", "50%", "50%", [[0, "#FFFFFF", 0.95], [1, "#FFFFFF", 0]])}
      </defs>
      ${gShadow(k, 100, 182, 46, 7, 0.55)}
      <g class="sk-float">
        <g filter="url(#${k}sm)">${band}</g>
        <path d="M${g3Pts(basket, S, ox, oy)}Z" fill="none" stroke="#B07A14" stroke-width="3"/>
        <g class="sk-gem">
          ${behind.map(prongSvg).join("")}
          <path d="${gem.hull}" fill="#0B1838"/>
          ${gem.svg}
          <g clip-path="url(#${k}gc)">${gGlint(k + "gc")}</g>
          ${front.map(prongSvg).join("")}
          <circle cx="${sx}" cy="${sy}" r="5" fill="url(#${k}hl)"/>
          ${gSpark(+sx, +sy, 1, "#FFFFFF")}
        </g>
      </g>
      ${gSpark(132, 58, 0.6, "#E4F6FF", "sk-twinkle d2")}${gSpark(150, 150, 0.6, "#FFF2B8", "sk-twinkle d3")}`;
  }, id),

  diamante: (id) => g3Cached("diamante", (k) => {
    const view = g3View(0.18, 0.27);
    const g = g3Gem(g3Brilliant(0, 0, 0, 1), view, 72, 100, 92, 5, { flicker: true, edge: 0.7 });
    return `
      <defs>
        ${gBlurs(k)}
        <clipPath id="${k}dc"><path d="${g.hull}"/></clipPath>
        ${gRad(k + "cau", "50%", "50%", "50%", [[0, "#FFFFFF", 0.55], [0.35, "#7FD3FF", 0.35], [0.7, "#C07AFF", 0.18], [1, "#C07AFF", 0]])}
        ${gRad(k + "hl", "50%", "50%", "50%", [[0, "#FFFFFF", 0.9], [1, "#FFFFFF", 0]])}
      </defs>
      <ellipse class="sk-shadow" cx="102" cy="184" rx="50" ry="9" fill="url(#${k}cau)" filter="url(#${k}b4)"/>
      ${gShadow(k, 102, 184, 30, 4.5, 0.45)}
      <g class="sk-float">
        <path d="${g.hull}" fill="#0B1838"/>
        ${g.svg}
        <g clip-path="url(#${k}dc)">
          <ellipse cx="74" cy="62" rx="26" ry="9" transform="rotate(-12 74 62)" fill="#fff" opacity=".35" filter="url(#${k}b4)"/>
          <path d="M128 112 L100 166 L150 110Z" fill="#030818" opacity=".35" filter="url(#${k}b4)"/>
          ${gGlint(k + "dc")}
        </g>
        <path d="${g.hull}" fill="none" stroke="#fff" stroke-width="1" stroke-linejoin="round" opacity=".5"/>
        <circle cx="66" cy="78" r="6" fill="url(#${k}hl)"/>
      </g>
      ${gSpark(66, 78, 1.25, "#FFFFFF")}${gSpark(144, 70, 0.7, "#E4F6FF", "sk-twinkle d2")}${gSpark(118, 140, 0.55, "#FFFFFF", "sk-twinkle d3")}`;
  }, id),

  osito: (id) => `
    <defs>
      ${gBlurs(id)}
      ${gFur(id, 0.28, 4, 4)}
      ${gRad(id + "f", "36%", "28%", "80%", [[0, "#D9A26C"], [0.55, "#A86A34"], [1, "#5E3414"]])}
      ${gRad(id + "m", "42%", "32%", "72%", [[0, "#FBE6C8"], [1, "#D3A272"]])}
      ${gRad(id + "e", "50%", "40%", "65%", [[0, "#5E3414"], [1, "#9A6232"]])}
      ${gRad(id + "ey", "35%", "30%", "70%", [[0, "#5A4436"], [0.5, "#1A0E08"], [1, "#000"]])}
      ${gRad(id + "bt", "35%", "30%", "75%", [[0, "#FF6F7E"], [0.55, "#D41A36"], [1, "#7E0618"]])}
    </defs>
    ${gShadow(id, 100, 186, 62, 8, 0.55)}
    <g class="sk-bob">
      <g filter="url(#${id}fur)">
        <ellipse cx="100" cy="140" rx="46" ry="40" fill="url(#${id}f)"/>
        <ellipse cx="100" cy="146" rx="27" ry="24" fill="url(#${id}m)" opacity=".8"/>
        <ellipse cx="60" cy="170" rx="25" ry="16" transform="rotate(-14 60 170)" fill="url(#${id}f)"/>
        <ellipse cx="140" cy="170" rx="25" ry="16" transform="rotate(14 140 170)" fill="url(#${id}f)"/>
        <ellipse cx="56" cy="134" rx="13" ry="23" transform="rotate(30 56 134)" fill="url(#${id}f)"/>
        <g class="sk-wave"><ellipse cx="146" cy="132" rx="13" ry="23" transform="rotate(-30 146 132)" fill="url(#${id}f)"/></g>
      </g>
      <ellipse cx="54" cy="173" rx="13" ry="11" fill="url(#${id}m)"/>
      <ellipse cx="146" cy="173" rx="13" ry="11" fill="url(#${id}m)"/>
      <path d="M100 120 C88 132 86 156 100 172" fill="none" stroke="#5E3414" stroke-width="10" opacity=".35" filter="url(#${id}b4)"/>
      <path d="M72 116 C64 130 62 150 72 168" fill="none" stroke="#3A1E08" stroke-width="10" opacity=".35" filter="url(#${id}b4)"/>
      <path d="M100 124 V166" stroke="#6E4320" stroke-width="1.4" stroke-dasharray="3 3" opacity=".7"/>
      <g class="sk-head">
        <g filter="url(#${id}fur)">
          <circle cx="62" cy="48" r="19" fill="url(#${id}f)"/>
          <circle cx="138" cy="48" r="19" fill="url(#${id}f)"/>
          <circle cx="100" cy="82" r="44" fill="url(#${id}f)"/>
        </g>
        <circle cx="63" cy="49" r="10" fill="url(#${id}e)"/>
        <circle cx="137" cy="49" r="10" fill="url(#${id}e)"/>
        <path d="M60 104 C70 124 130 124 140 104" fill="none" stroke="#3A1E08" stroke-width="10" opacity=".35" filter="url(#${id}b4)"/>
        <ellipse cx="100" cy="99" rx="23" ry="17" fill="url(#${id}m)" filter="url(#${id}fur)"/>
        <path d="M90 90 Q100 83 110 90 Q108 99 100 100 Q92 99 90 90Z" fill="#2A1408"/>
        <path d="M92 90 L95 96 M96 88 L98 97 M100 87 L100 98 M104 88 L102 97 M108 90 L105 96" stroke="#4A2A18" stroke-width="1" opacity=".8"/>
        <ellipse cx="96" cy="89" rx="3.4" ry="1.6" fill="#fff" opacity=".5"/>
        <path d="M100 100 V105 M100 105 Q94 111 89 108 M100 105 Q106 111 111 108" fill="none" stroke="#2A1408" stroke-width="2" stroke-linecap="round"/>
        <g class="sk-blink">
          <circle cx="82" cy="74" r="6.4" fill="url(#${id}ey)"/>
          <circle cx="118" cy="74" r="6.4" fill="url(#${id}ey)"/>
          <circle cx="84" cy="71.5" r="2" fill="#fff"/>
          <circle cx="120" cy="71.5" r="2" fill="#fff"/>
        </g>
        <ellipse cx="80" cy="56" rx="16" ry="7" transform="rotate(-22 80 56)" fill="#FFE2BE" opacity=".25" filter="url(#${id}b4)"/>
      </g>
      <g>
        <path d="M100 122 L80 112 C76 120 76 128 80 134 Z" fill="url(#${id}bt)"/>
        <path d="M100 122 L120 112 C124 120 124 128 120 134 Z" fill="url(#${id}bt)"/>
        <ellipse cx="100" cy="123" rx="6" ry="5.5" fill="url(#${id}bt)"/>
        <path d="M82 116 C80 120 80 126 82 130" stroke="#FF9AA6" stroke-width="1.6" fill="none" opacity=".8"/>
      </g>
    </g>
    ${gSpark(172, 64, 0.7, "#FFF2B8")}${gSpark(28, 96, 0.55, "#FFFFFF", "sk-twinkle d2")}`,

  pato: (id) => g3Cached("pato", (k) => {
    const view = g3View(-0.5, 0.22);
    const S = 50, ox = 96, oy = 124;
    const Y = g3Mat("#FFCF1A", { spec: 0.75, sh: 40, env: 0.16, amb: 0.42, dif: 0.7, rim: 0.12 });
    const O = g3Mat("#FF7A12", { spec: 0.7, sh: 40, env: 0.12, amb: 0.4 });
    const Od = g3Mat("#E2560A", { spec: 0.5, sh: 30, env: 0.08, amb: 0.4 });
    const body = g3Ell([0, 0, 0], [1.05, 0.66, 0.8], Y, {
      nu: 42, nv: 22,
      def: ([x, y, z]) => {
        const back = Math.max(0, -x - 0.3);
        const up = Math.max(0, y / 0.66);
        y += 2.7 * back * back * up;
        x -= 0.15 * back * up;
        z *= 1 - 0.5 * back * up;
        if (y < -0.42) y = -0.42 - (y + 0.42) * 0.25;
        return [x, y, z];
      },
    });
    body.sorted = true;
    const wing = g3Ell([-0.12, 0.1, 0.62], [0.5, 0.3, 0.16], Y, { rot: [0.25, -0.2, 0.3], nu: 22, nv: 12, def: ([x, y, z]) => [x, y + 0.35 * Math.max(0, -x) * Math.max(0, -x), z] });
    const head = g3Ell([0.42, 0.98, 0], [0.55, 0.54, 0.52], Y, { nu: 36, nv: 20 });
    const tuft = g3Ell([0.36, 1.55, 0], [0.08, 0.16, 0.06], Y, { rot: [0, 0, 0.5], nu: 10, nv: 6 });
    const beakU = g3Ell([0.98, 0.92, 0], [0.34, 0.11, 0.25], O, { def: ([x, y, z]) => [x, y + 0.12 * x * x, z * (1 - 0.3 * Math.max(0, x / 0.34))], nu: 20, nv: 10 });
    const beakL = g3Ell([0.92, 0.82, 0], [0.26, 0.07, 0.2], Od, { nu: 16, nv: 8 });
    const eyeDir = g3Unit([0.55, 0.38, 0.74]);
    const eye = g3At(view, S, ox, oy, [0.42 + 0.53 * eyeDir[0], 0.98 + 0.52 * eyeDir[1], 0.5 * eyeDir[2]]);
    const hl = g3At(view, S, ox, oy, [0.2, 1.36, 0.25]);
    const bk = g3At(view, S, ox, oy, [0.95, 1.0, 0.12]);
    const bh = g3At(view, S, ox, oy, [-0.4, 0.5, 0.45]);
    return `
      <defs>
        ${gBlurs(k)}
        ${g3Smoothing(k)}
        ${g3Smoothing(k, 0.7, "sb")}
      </defs>
      ${gShadow(k, 100, 178, 60, 8, 0.55)}
      <g class="sk-bob">
        <g filter="url(#${k}sm)">${g3Draw(body, view, S, ox, oy)}</g>
        <ellipse cx="${bh[0]}" cy="${bh[1]}" rx="16" ry="6" transform="rotate(-12 ${bh[0]} ${bh[1]})" fill="#fff" opacity=".45" filter="url(#${k}b4)"/>
        <g class="sk-wing" filter="url(#${k}sm)">${g3Draw(wing, view, S, ox, oy)}</g>
        <g class="sk-head">
          <g filter="url(#${k}sm)">${g3Seq([tuft, head], view, S, ox, oy)}</g>
          <g filter="url(#${k}sb)">${g3Seq([beakL, beakU], view, S, ox, oy)}</g>
          <ellipse cx="${hl[0]}" cy="${hl[1]}" rx="9" ry="5" transform="rotate(-35 ${hl[0]} ${hl[1]})" fill="#fff" opacity=".75" filter="url(#${k}b2)"/>
          <ellipse cx="${bk[0]}" cy="${bk[1]}" rx="6" ry="1.8" fill="#fff" opacity=".6" filter="url(#${k}b1)"/>
          <g class="sk-blink">
            <ellipse cx="${eye[0]}" cy="${eye[1]}" rx="5.4" ry="6.8" fill="#140A02"/>
            <circle cx="${eye[0] + 1.8}" cy="${eye[1] - 2.6}" r="2.1" fill="#fff"/>
            <circle cx="${eye[0] - 1.4}" cy="${eye[1] + 2.8}" r=".9" fill="#fff" opacity=".6"/>
          </g>
        </g>
      </g>
      ${gSpark(40, 50, 0.75, "#FFFFFF")}${gSpark(172, 142, 0.6, "#FFF2B8", "sk-twinkle d2")}`;
  }, id),

  conejo: (id) => g3Cached("conejo", (k) => {
    const view = g3View(-0.22, 0.12);
    const S = 50, ox = 100, oy = 118;
    const W = g3Plush("#F7F1F5", { amb: 0.46, dif: 0.62 });
    const Pk = g3Plush("#F5A3C0");
    const N = g3Mat("#F06C98", { spec: 0.6, sh: 40, amb: 0.45 });
    const H = g3Mat("#F0306F", { spec: 0.95, sh: 45, env: 0.2, amb: 0.4, dif: 0.75, rim: 0.08 });
    const lo = { nu: 18, nv: 10 };
    const flat = ([x, y, z]) => [x, y < -0.55 ? -0.55 - (y + 0.55) * 0.3 : y, z];
    const ear = (sgn) => [g3Ell([0.25 * sgn, 1.52, -0.04], [0.16, 0.56, 0.09], W, Object.assign({ rot: [0, 0, -0.16 * sgn] }, lo)), g3Ell([0.25 * sgn + 0.01 * sgn, 1.52, 0.03], [0.085, 0.44, 0.05], Pk, Object.assign({ rot: [0, 0, -0.16 * sgn] }, lo))];
    const body = [g3Ell([0, -0.12, 0], [0.56, 0.64, 0.48], W, { def: flat, nu: 26, nv: 14 })]
      .concat([-1, 1].flatMap((s) => [g3Ell([0.32 * s, -0.66, 0.4], [0.19, 0.15, 0.42], W, lo), g3Ell([0.32 * s, -0.64, 0.8], [0.12, 0.1, 0.05], Pk, { nu: 14, nv: 8 })]))
      .concat([-1, 1].map((s) => g3Ell([0.42 * s, 0.05, 0.32], [0.15, 0.3, 0.16], W, Object.assign({ rot: [0.7, 0, 0.75 * s] }, lo))));
    const head = [g3Ell([0, 0.82, 0.04], [0.58, 0.52, 0.5], W, { nu: 28, nv: 16 })];
    const face = [-1, 1].map((s) => g3Ell([0.12 * s, 0.66, 0.46], [0.15, 0.12, 0.12], W, lo)).concat([g3Ell([0, 0.76, 0.58], [0.065, 0.048, 0.04], N, { nu: 12, nv: 6 })]);
    const heart = [g3Heart([0, -0.02, 0.66], 0.4, H, { rot: [0.15, 0, 0.12], nu: 36, nv: 18 })];
    const paws = [-1, 1].map((s) => g3Ell([0.34 * s, 0.0, 0.66], [0.13, 0.13, 0.12], W, lo));
    const P = (p) => g3At(view, S, ox, oy, p);
    const eL = P([-0.22, 0.9, 0.46]), eR = P([0.22, 0.9, 0.46]);
    const cL = P([-0.34, 0.68, 0.38]), cR = P([0.34, 0.68, 0.38]);
    const m0 = P([0, 0.62, 0.58]);
    const hh = P([-0.14, 0.12, 0.98]);
    const eye = (e) => `<ellipse cx="${e[0]}" cy="${e[1]}" rx="5" ry="6" fill="url(#${k}ey)"/><circle cx="${e[0] + 1.6}" cy="${e[1] - 2.2}" r="1.8" fill="#fff"/><circle cx="${e[0] - 1.3}" cy="${e[1] + 2.2}" r=".8" fill="#fff" opacity=".6"/>`;
    const fur = (x) => `<g filter="url(#${k}fur)"><g filter="url(#${k}sm)">${x}</g></g>`;
    const earSvg = (sgn) => fur(g3Seq([ear(sgn)[0]], view, S, ox, oy)) + `<g filter="url(#${k}sb)">${g3Seq([ear(sgn)[1]], view, S, ox, oy)}</g>`;
    return `
      <defs>
        ${gBlurs(k)}
        ${gFur(k, 0.3, 3, 9, 0.2)}
        ${g3Smoothing(k, 1.5)}
        ${g3Smoothing(k, 0.8, "sb")}
        ${gRad(k + "ey", "35%", "30%", "70%", [[0, "#4A3A44"], [0.5, "#140A10"], [1, "#000"]])}
      </defs>
      ${gShadow(k, 100, 182, 58, 8, 0.5)}
      <g class="sk-bob">
        <g class="sk-ear-l">${earSvg(-1)}</g>
        <g class="sk-ear-r">${earSvg(1)}</g>
        ${fur(g3Seq(body, view, S, ox, oy, false, 16))}
        ${fur(g3Seq(head, view, S, ox, oy, false, 16))}
        <g filter="url(#${k}sb)">${g3Seq(face, view, S, ox, oy, false, 16)}</g>
        <ellipse cx="${cL[0]}" cy="${cL[1]}" rx="7" ry="4" fill="#FF8DB3" opacity=".45" filter="url(#${k}b2)"/>
        <ellipse cx="${cR[0]}" cy="${cR[1]}" rx="7" ry="4" fill="#FF8DB3" opacity=".45" filter="url(#${k}b2)"/>
        <path d="M${m0[0] - 4} ${m0[1] + 1} Q${m0[0] - 2} ${m0[1] + 4} ${m0[0]} ${m0[1] + 1} Q${m0[0] + 2} ${m0[1] + 4} ${m0[0] + 4} ${m0[1] + 1}" fill="none" stroke="#7A3A52" stroke-width="1.3" stroke-linecap="round"/>
        <g class="sk-blink">${eye(eL)}${eye(eR)}</g>
        <g class="sk-heart">
          <g filter="url(#${k}sb)">${g3Seq(heart, view, S, ox, oy, false, 16)}</g>
          <ellipse cx="${hh[0]}" cy="${hh[1]}" rx="6" ry="3.4" transform="rotate(-30 ${hh[0]} ${hh[1]})" fill="#fff" opacity=".8" filter="url(#${k}b1)"/>
        </g>
        ${fur(g3Seq(paws, view, S, ox, oy, false, 16))}
      </g>
      ${gSpark(166, 70, 0.7, "#FFFFFF")}${gSpark(34, 120, 0.55, "#FFD1E3", "sk-twinkle d2")}`;
  }, id),
};

function stickerInfo(key) {
  const k = stickerKey(key);
  return k ? STICKER_BY_KEY[k] : null;
}

function stickerSvg(key, o = {}) {
  const k = stickerKey(key) || "regalo";
  const id = "gk" + (++stickerUid);
  return `<svg class="stk stk-${k}${o.still ? " still" : ""}${o.cls ? " " + o.cls : ""}" viewBox="0 0 200 200" aria-hidden="true">${STICKER_ART[k](id)}</svg>`;
}

function warmStickers() {
  const keys = Object.keys(STICKER_ART);
  const idle = window.requestIdleCallback ? (f) => window.requestIdleCallback(f, { timeout: 2000 }) : (f) => setTimeout(f, 120);
  const step = () => {
    const k = keys.shift();
    if (!k) return;
    STICKER_ART[k]("gw");
    idle(step);
  };
  setTimeout(() => idle(step), 2500);
}

warmStickers();

const GIFT_CODE_KEY = "np_gift_code";
const GIFT_CODE_RE = /^[A-HJ-NP-Z2-9]{10}$/;
const giftState = { rows: {}, loaded: false, missing: false, best: 0, statusLoaded: false, statusMissing: false, channel: null, revealing: false, nfc: null, noticed: false, tab: "all", lastCount: null };

function normGiftCode(v) {
  return String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function giftCodeFrom(text) {
  const t = String(text || "").trim();
  const m = t.match(/[?&]regalo=([A-Za-z0-9-]+)/);
  const c = normGiftCode(m ? m[1] : t);
  return GIFT_CODE_RE.test(c) ? c : null;
}

function fmtGiftCode(c) {
  const n = normGiftCode(c).slice(0, 10);
  return n.length > 5 ? `${n.slice(0, 5)}-${n.slice(5)}` : n;
}

function giftRows() {
  return Object.values(giftState.rows);
}

function giftBest() {
  return Math.max(giftState.best || 0, state.streak ? state.streak.best : 0);
}

function giftCurrent() {
  return state.streak ? state.streak.count : 0;
}

function giftPlushKeys(exceptId = null, sources = ["nfc", "box"]) {
  const set = new Set();
  giftRows().forEach((g) => {
    if (g.id === exceptId || !sources.includes(g.source)) return;
    if (g.source === "admin" && !g.opened_at) return;
    const k = stickerKey(g.sticker);
    if (k) set.add(k);
  });
  return set;
}

function giftUnlockKeys(exceptId = null) {
  return giftPlushKeys(exceptId, ["nfc", "box", "admin"]);
}

function giftOwned(key, exceptId = null) {
  const s = STICKER_BY_KEY[key];
  if (!s) return false;
  return s.streak <= giftBest() || giftUnlockKeys(exceptId).has(key);
}

function giftOwnedList() {
  const extra = giftUnlockKeys();
  const best = giftBest();
  return STICKERS.filter((s) => s.streak <= best || extra.has(s.key));
}

function giftHow(key) {
  const s = STICKER_BY_KEY[key];
  if (s.streak <= giftBest()) return `Desbloqueado con su racha de ${s.streak} días`;
  if (giftPlushKeys().has(key)) return "Desbloqueado con su peluche";
  if (giftPlushKeys(null, ["admin"]).has(key)) return "Regalo especial de Nuestro Mapa";
  return `Desbloqueado con su racha de ${s.streak} días`;
}

function giftNext() {
  const best = giftBest();
  const extra = giftUnlockKeys();
  return STICKERS.find((s) => s.streak > best && !extra.has(s.key)) || null;
}

function giftKind(g) {
  return g && g.source === "nfc" ? "nfc" : g && g.source === "admin" ? "admin" : "send";
}

function giftFromLabel(g) {
  const k = giftKind(g);
  if (k === "nfc") return "Regalo de peluche";
  if (k === "admin") return "Regalo de Nuestro Mapa";
  return `Regalo de ${partnerLabel()}`;
}

function giftsToOpen() {
  return giftRows()
    .filter((g) => g.to_device === state.deviceId && !g.opened_at)
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
}

function giftsWaiting() {
  return giftRows().filter((g) => g.from_device === state.deviceId && g.to_device !== state.deviceId && !g.opened_at);
}

function giftHistory() {
  return giftRows()
    .filter((g) => stickerKey(g.sticker) && (g.opened_at || g.from_device === state.deviceId) && (g.source !== "admin" || g.to_device === state.deviceId))
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    .slice(0, 12);
}

async function loadGifts() {
  const { data, error } = await supabase.from("gifts").select("*").eq("couple_id", state.coupleId);
  if (error) {
    if (petTableMissing(error)) giftState.missing = true;
    giftState.loaded = true;
    refreshGiftUi();
    return;
  }
  giftState.missing = false;
  giftState.rows = {};
  (data || []).forEach((g) => {
    giftState.rows[g.id] = g;
  });
  giftState.loaded = true;
  await loadGiftStatus();
  refreshGiftUi();
}

async function loadGiftStatus() {
  const { data, error } = await rpc("gift_status", {});
  if (error) {
    if (rpcMissing(error)) giftState.statusMissing = true;
    return giftState.best;
  }
  if (data && typeof data.best === "number") {
    giftState.best = data.best;
    giftState.statusMissing = false;
    giftState.statusLoaded = true;
    giftCheckUnlocks();
  } else if (data) {
    giftState.statusMissing = true;
  }
  return giftState.best;
}

function refreshGiftUi() {
  if (typeof updateHubBadge === "function" && state.loaded) updateHubBadge();
  const tile = document.querySelector("#hub-gifts .m");
  if (tile) tile.textContent = giftHubMeta();
  if (document.querySelector("#active-sheet .gifts-sheet")) renderGiftsSheet();
  syncGiftMarkers();
}

function giftCheckUnlocks() {
  if (!state.coupleId || !state.streak) return;
  const count = giftCurrent();
  if (giftState.lastCount !== null && giftState.lastCount !== count && document.querySelector("#active-sheet .gifts-sheet")) renderGiftsSheet();
  giftState.lastCount = count;
  if (!giftState.statusLoaded) return;
  const k = `np_gift_best_${state.coupleId}`;
  const best = giftBest();
  const raw = localStorage.getItem(k);
  if (raw === null) {
    localStorage.setItem(k, String(best));
    return;
  }
  const prev = Number(raw) || 0;
  if (best <= prev) return;
  localStorage.setItem(k, String(best));
  const fresh = STICKERS.filter((s) => s.streak > prev && s.streak <= best);
  refreshGiftUi();
  if (!fresh.length) return;
  const s = fresh[fresh.length - 1];
  setTimeout(() => {
    toast(`¡Desbloquearon ${s.name}! Ya pueden regalarlo`, "gift", 5200);
    document.getElementById("toast").onclick = () => openStickerDetail(s.key);
    vibrate([30, 40, 30, 40, 80]);
  }, 4300);
}

function giftNotice() {
  if (giftState.noticed) return;
  const inbox = giftsToOpen();
  if (!inbox.length) return;
  giftState.noticed = true;
  setTimeout(() => {
    if (document.getElementById("active-sheet") || giftState.revealing) return;
    const g = inbox[0];
    toast(inbox.length > 1 ? `Tienes ${inbox.length} regalos sin abrir` : g.source === "nfc" ? "Tienes un regalo de peluche sin abrir" : g.source === "admin" ? "Nuestro Mapa te mandó un regalo sin abrir" : `Tienes un regalo de ${partnerLabel()} sin abrir`, "gift", 5200);
    document.getElementById("toast").onclick = () => openGiftReveal(giftState.rows[g.id] || g);
  }, 2600);
}

function pingGift(id) {
  try {
    fetch(`${cfg.SUPABASE_URL}/functions/v1/send-push`, { method: "POST", mode: "no-cors", keepalive: true, body: JSON.stringify({ type: "gift", gift: id }) }).catch(() => {});
  } catch (e) {}
}

function stickerImg(key) {
  return `./icons/gifts/${stickerKey(key) || "regalo"}.webp`;
}

function giftBoxImg() {
  return "./icons/gifts/box.webp";
}

function stickerPic(key, cls = "") {
  const k = stickerKey(key) || "regalo";
  return `<img class="stk stk-img stk-${k}${cls ? " " + cls : ""}" src="${stickerImg(k)}" alt="" draggable="false" decoding="async">`;
}

function createArtMarker(lat, lng, cls, src, onClick, pinCls = "mk-giftpin", iconName = "gift") {
  const host = document.createElement("div");
  host.className = "mk-host";
  host.innerHTML = `<div class="mk-wrap"><div class="mk-art ${cls}"><b><img src="${src}" alt="" draggable="false" decoding="sync"></b><i></i></div><div class="np-marker mk-plain ${pinCls}"><span>${icon(iconName)}</span></div></div>`;
  const img = host.querySelector("img");
  let tries = 0;
  img.addEventListener("error", () => {
    if (tries++ > 2) return;
    setTimeout(() => {
      img.src = src + (src.includes("?") ? "&" : "?") + "r=" + Date.now();
    }, 900 * tries);
  });
  host.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return new maplibregl.Marker({ element: host, anchor: "bottom" }).setLngLat([lng, lat]).addTo(state.map);
}

function pinMarker(row, kind, cls, iconName, onClick) {
  const k = row.gift && stickerKey(row.gift);
  if (k) return createArtMarker(row.lat, row.lng, `mka-${kind}${/past/.test(cls) ? " mka-past" : ""}`, stickerImg(k), onClick, cls, iconName);
  return createMarker(row.lat, row.lng, cls, iconName, onClick);
}

function applyMapStickers() {
  const off = localStorage.getItem("np_map_stickers_off") === "1";
  document.body.classList.toggle("stk-off", off);
  const b = document.getElementById("btn-map-stk");
  if (b) {
    b.classList.toggle("off", off);
    b.setAttribute("aria-pressed", off ? "true" : "false");
    b.setAttribute("aria-label", off ? "Mostrar stickers en el mapa" : "Ocultar stickers en el mapa");
  }
}

function toggleMapStickers() {
  const off = localStorage.getItem("np_map_stickers_off") !== "1";
  try {
    localStorage.setItem("np_map_stickers_off", off ? "1" : "0");
  } catch (e) {}
  applyMapStickers();
  toast(off ? "Stickers ocultos en el mapa" : "Stickers visibles en el mapa", "sticker");
}

function placedGiftState(g) {
  if (!g.opened_at) return g.to_device === state.deviceId ? "closed" : "wait";
  return "open";
}

function syncGiftMarkers() {
  if (!state.map || !state.markers) return;
  const live = new Set();
  giftRows().forEach((g) => {
    if (g.lat == null || g.lng == null) return;
    const key = "g_" + g.id;
    live.add(key);
    const st = placedGiftState(g) + ":" + (g.sticker || "");
    const old = state.markers[key];
    if (old && old.npState === st) return;
    if (old) old.remove();
    const closed = st.startsWith("closed");
    const src = closed ? giftBoxImg() : stickerImg(g.sticker);
    const m = createArtMarker(g.lat, g.lng, `mka-gift${closed ? " mka-closed" : st.startsWith("wait") ? " mka-wait" : ""}`, src, () => openPlacedGift(giftState.rows[g.id] || g));
    m.npState = st;
    state.markers[key] = m;
  });
  Object.keys(state.markers).forEach((key) => {
    if (key.startsWith("g_") && !live.has(key)) {
      state.markers[key].remove();
      delete state.markers[key];
    }
  });
}

function openPlacedGift(g) {
  if (!g) return;
  if (g.to_device === state.deviceId && !g.opened_at) {
    openGiftReveal(g);
    return;
  }
  const s = stickerInfo(g.sticker) || STICKER_BY_KEY.regalo;
  const mine = g.from_device === state.deviceId;
  const dist = state.myLatLng ? " · a " + formatDistance(distanceMeters(state.myLatLng, g)) : "";
  const title = mine ? `Le dejaste ${s.a}` : `${partnerLabel(true)} te dejó ${s.a}`;
  const backdrop = openSheet(`
    <div class="gd" style="--gc:${s.color}">
      <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
      <div class="gd-stage"><span class="gd-halo"></span>${stickerSvg(s.key)}</div>
      <div class="gd-name">${escapeHtml(title)}</div>
      <div class="meta-line pg-meta">${icon("pin")}${escapeHtml(g.place_name || "Un lugar del mapa")}${escapeHtml(dist)} · ${escapeHtml(giftDate(g.created_at))}</div>
      ${g.note ? `<p class="love-note">“${escapeHtml(g.note)}”</p>` : ""}
      ${mine && !g.opened_at ? `<div class="gd-how">${icon("clock")}Aún no lo abre</div>` : ""}
      <div class="btn-row">
        <button class="big-btn btn-ghost" id="pg-route">${icon("route")}<span>Ver ruta</span></button>
        <button class="big-btn btn-ghost" id="pg-nav">${icon("navigate")}<span>Navegar</span></button>
      </div>
    </div>`);
  backdrop.querySelector(".sheet").classList.add("gifts");
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  backdrop.querySelector("#pg-nav").addEventListener("click", () => window.open(mapsUrl(g.lat, g.lng), "_blank"));
  backdrop.querySelector("#pg-route").addEventListener("click", () => {
    closeSheet();
    drawRoute({ ...g, title: s.name });
  });
}

function focusPlacedGift(id) {
  const g = giftState.rows[id];
  if (!g) {
    openGifts();
    return;
  }
  if (g.lat != null && state.map) state.map.flyTo({ center: [g.lng, g.lat], zoom: 16, duration: 1600 });
  setTimeout(() => openPlacedGift(giftState.rows[id] || g), g.lat != null ? 1200 : 0);
}

function giftPickGridHtml(owned, sel) {
  return `<div class="stk-pick-grid gdrop-grid">${owned.map((s) => `<button class="stk-pick${s.key === sel ? " on" : ""}" type="button" data-pick="${s.key}" aria-label="${escapeHtml(s.name)}" aria-pressed="${s.key === sel}"><img src="${stickerImg(s.key)}" alt=""></button>`).join("")}</div>`;
}

function openGiftDrop(latlng, preKey = null) {
  if (needsPartner()) return;
  const owned = giftOwnedList();
  let sel = owned.some((s) => s.key === preKey) ? preKey : owned.length ? owned[0].key : null;
  const backdrop = openSheet(`
    <h2>${icon("gift")} Dejar un regalo aquí</h2>
    <div class="sub" id="gdrop-place">${placeSub(latlng, "Ubicando el lugar...")}</div>
    ${owned.length ? `
      <div class="field">
        <label>Elige el regalo</label>
        ${giftPickGridHtml(owned, sel)}
      </div>
      <div class="field">
        <label for="gdrop-note">Nota para ${escapeHtml(partnerLabel())} (opcional)</label>
        <input id="gdrop-note" maxlength="80" placeholder="Aquí nos conocimos" autocomplete="off">
      </div>
      <p class="gdrop-hint">${icon("pin")}Le aparece una caja en este lugar del mapa. La abre cuando quiera.</p>
      <button class="big-btn btn-pink" id="gdrop-send">${icon("gift")}<span>Dejar regalo para ${escapeHtml(partnerLabel())}</span></button>`
    : `<div class="stk-empty gdrop-empty"><span class="stk-empty-pic">${stickerPic(STICKERS[0].key)}</span><span><b>Aún no tienen regalos</b>Lleven ${STICKERS[0].streak} días de racha para desbloquear el primero.</span></div>
      <button class="big-btn btn-ghost" id="gdrop-gifts">${icon("gift")}<span>Ver regalos</span></button>`}
  `);
  const placePromise = placeNameFor(latlng).catch(() => null);
  placePromise.then((name) => {
    const el = backdrop.querySelector("#gdrop-place span");
    if (el) el.textContent = name || "Ubicación elegida en el mapa";
  });
  const goGifts = backdrop.querySelector("#gdrop-gifts");
  if (goGifts) goGifts.addEventListener("click", openGifts);
  const send = backdrop.querySelector("#gdrop-send");
  if (!send) return;
  backdrop.querySelectorAll(".gdrop-grid [data-pick]").forEach((b) => b.addEventListener("click", () => {
    sel = b.dataset.pick;
    vibrate(8);
    backdrop.querySelectorAll(".gdrop-grid [data-pick]").forEach((x) => {
      x.classList.toggle("on", x === b);
      x.setAttribute("aria-pressed", String(x === b));
    });
  }));
  const note = backdrop.querySelector("#gdrop-note");
  note.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      send.click();
    }
  });
  send.addEventListener("click", async () => {
    if (send.disabled || !sel || needsPartner()) return;
    const s = STICKER_BY_KEY[sel];
    send.disabled = true;
    send.innerHTML = spinner();
    const text = note.value.trim();
    const place = (await placePromise) || latlng.name || null;
    const { data, error } = await rpc("send_gift", { p_sticker: s.key, p_note: text || null, p_lat: latlng.lat, p_lng: latlng.lng, p_place: place });
    if (error || !data || data.error) {
      send.disabled = false;
      setBtn(send, "gift", `Dejar regalo para ${partnerLabel()}`);
      toast(giftSendError(data && data.error, error), "alert", 4200);
      if (data && data.error === "locked") loadGiftStatus().then(refreshGiftUi);
      return;
    }
    const id = data.gift;
    pingGift(id);
    giftState.rows[id] = { id, couple_id: state.coupleId, from_device: state.deviceId, to_device: state.partnerId || null, source: "send", sticker: s.key, note: text || null, lat: latlng.lat, lng: latlng.lng, place_name: place, created_at: new Date().toISOString(), opened_at: null };
    supabase.from("gifts").select("*").eq("id", id).maybeSingle().then(({ data: row }) => {
      if (row) {
        giftState.rows[row.id] = row;
        syncGiftMarkers();
      }
    });
    closeSheet();
    refreshGiftUi();
    const pt = screenPoint(latlng.lat, latlng.lng);
    heartBurst(pt.x, pt.y - 30, 18);
    vibrate([30, 40, 60]);
    toast(`Le dejaste ${s.a} a ${partnerLabel()} en este lugar`, "gift", 3800);
  });
}

function startGiftDrop(key) {
  const s = STICKER_BY_KEY[stickerKey(key)];
  if (!s || needsPartner()) return;
  closeSheet();
  cancelGiftDrop();
  state.dropGift = s.key;
  const bar = document.createElement("div");
  bar.className = "drop-bar";
  bar.id = "drop-bar";
  bar.innerHTML = `<img src="${stickerImg(s.key)}" alt=""><span><b>Toca dónde dejar ${escapeHtml(s.a)}</b>Puede ser cualquier punto del mapa</span><button class="drop-x" aria-label="Cancelar">${icon("x")}</button>`;
  bar.querySelector(".drop-x").addEventListener("click", cancelGiftDrop);
  document.body.appendChild(bar);
  requestAnimationFrame(() => bar.classList.add("in"));
}

function cancelGiftDrop() {
  state.dropGift = null;
  const bar = document.getElementById("drop-bar");
  if (bar) {
    bar.classList.remove("in");
    setTimeout(() => bar.remove(), 260);
  }
}

const PIN_TABLES = {
  memory: { table: "memories", noun: "este recuerdo" },
  wish: { table: "wishes", noun: "este lugar" },
  date: { table: "dates", noun: "esta cita" }
};

function pinGiftFieldHtml(sel = null, label = "Marcar con un regalo (opcional)") {
  const owned = giftOwnedList();
  if (!owned.length) return "";
  return `
    <div class="field">
      <label>${label}</label>
      <div class="pg-row">
        <button type="button" class="pg-opt pg-none${sel ? "" : " on"}" data-pg="" aria-pressed="${!sel}">${icon("pin")}<span>Normal</span></button>
        ${owned.map((s) => `<button type="button" class="pg-opt${s.key === sel ? " on" : ""}" data-pg="${s.key}" aria-label="${escapeHtml(s.name)}" aria-pressed="${s.key === sel}"><img src="${stickerImg(s.key)}" alt=""></button>`).join("")}
      </div>
    </div>`;
}

function bindPinGift(root, sel = null) {
  let cur = sel;
  root.querySelectorAll(".pg-opt").forEach((b) => b.addEventListener("click", () => {
    cur = b.dataset.pg || null;
    vibrate(8);
    root.querySelectorAll(".pg-opt").forEach((x) => {
      x.classList.toggle("on", x === b);
      x.setAttribute("aria-pressed", String(x === b));
    });
  }));
  return () => cur;
}

function pinGiftBadgeHtml(row) {
  const s = row.gift && stickerInfo(row.gift);
  if (s) return `<button class="pg-badge" id="btn-pin-gift" style="--gc:${s.color}"><img src="${stickerImg(s.key)}" alt=""><span><b>Marcado con ${escapeHtml(s.a)}</b>Toca para cambiarlo</span></button>`;
  if (!giftOwnedList().length) return "";
  return `<button class="link-btn pg-link" id="btn-pin-gift">${icon("gift")}<span>Marcar con un regalo</span></button>`;
}

function bindPinGiftBadge(backdrop, kind, row, reopen) {
  const b = backdrop.querySelector("#btn-pin-gift");
  if (b) b.addEventListener("click", () => openPinGiftPicker(kind, row, reopen));
}

function pinGiftError(err) {
  const msg = String((err && (err.message || err.details)) || "");
  if (/gift_locked/.test(msg)) return "Aún no desbloquean ese regalo";
  if (/column .*gift|gift.*column|schema cache/i.test(msg) || (err && /^(42703|PGRST204)$/.test(String(err.code)))) return "Falta actualizar la base de datos: corre de nuevo schema.sql en Supabase";
  if (err && isNetworkError(err)) return "Necesitas conexión para cambiarlo";
  return "No se pudo guardar. Intenta de nuevo";
}

async function insertPinned(table, row) {
  const res = await supabase.from(table).insert(row).select().single();
  if (!res.error || !row.gift) return res;
  const msg = String(res.error.message || "");
  const noColumn = /^(42703|PGRST204)$/.test(String(res.error.code)) || /gift/.test(msg) && /column|schema cache/i.test(msg);
  if (!noColumn && !/gift_locked/.test(msg)) return res;
  const { gift, ...rest } = row;
  return supabase.from(table).insert(rest).select().single();
}

function applyPinRow(kind, row) {
  if (kind === "memory") applyMemoryRow(row);
  else if (kind === "wish") addWishMarker(row);
  else addDateMarker(row);
}

function openPinGiftPicker(kind, row, reopen) {
  const meta = PIN_TABLES[kind];
  const backdrop = openSheet(`
    <h2>${icon("gift")} Marcar con un regalo</h2>
    <div class="sub">Así se verá ${meta.noun} en el mapa de los dos</div>
    ${pinGiftFieldHtml(row.gift && stickerKey(row.gift), "Elige su marcador")}
    <button class="big-btn btn-pink" id="pg-save">${icon("check")}<span>Guardar</span></button>
    <button class="big-btn btn-ghost" id="pg-back">${icon("chevronLeft")}<span>Volver</span></button>
  `);
  const get = bindPinGift(backdrop, row.gift && stickerKey(row.gift));
  backdrop.querySelector("#pg-back").addEventListener("click", () => reopen(row));
  const save = backdrop.querySelector("#pg-save");
  save.addEventListener("click", async () => {
    const gift = get();
    if ((gift || null) === (row.gift || null)) {
      reopen(row);
      return;
    }
    save.disabled = true;
    save.innerHTML = spinner();
    const { error } = await supabase.from(meta.table).update({ gift }).eq("id", row.id);
    if (error) {
      save.disabled = false;
      setBtn(save, "check", "Guardar");
      toast(pinGiftError(error), "alert", 4200);
      return;
    }
    const next = { ...row, gift };
    applyPinRow(kind, next);
    vibrate(20);
    reopen(next);
    toast(gift ? `Listo: ${STICKER_BY_KEY[gift].name} marca ${meta.noun}` : "Volvió a su marcador normal", "gift", 3000);
  });
}

function giftBoxSvg(kind = "send", cls = "") {
  const id = "gb" + (++stickerUid);
  const p = kind === "admin"
    ? { bf: ["#4FB2F5", "#1460B8"], bs: ["#0F4E9C", "#062C66"], lt: ["#B4E0FF", "#4FA8F0"], lf: ["#3E9CEB", "#155DB0"], ls: ["#0C4A94", "#052A60"], edge: "#D2ECFF", seam: "#021A40", r: ["#C9870A", "#FFE08A", "#D99A16"], rd: ["#9C6406", "#D9A32A", "#8E5804"], bw: ["#FFF2B8", "#F2B731", "#9C6406"], dark: "#8E5804", light: "#FFF6CC" }
    : kind === "nfc"
    ? { bf: ["#A584FF", "#5E33CC"], bs: ["#4F2BB8", "#2A1270"], lt: ["#DCCBFF", "#9A72F6"], lf: ["#9A74FA", "#5A30C8"], ls: ["#4A26AE", "#2C1070"], edge: "#E6DAFF", seam: "#1E0A55", r: ["#1E9C74", "#B8FFE9", "#2DB98A"], rd: ["#13755A", "#3FC79A", "#0F6A4E"], bw: ["#E8FFF7", "#5FE0B6", "#13755A"], dark: "#0F6A4E", light: "#F0FFF9" }
    : { bf: ["#FF5C9A", "#B8145A"], bs: ["#A8104A", "#640428"], lt: ["#FF9CC0", "#F0397E"], lf: ["#F24A8A", "#B0145A"], ls: ["#9E0E48", "#66052E"], edge: "#FFC2D8", seam: "#4A0220", r: ["#C9870A", "#FFE08A", "#D99A16"], rd: ["#9C6406", "#D9A32A", "#8E5804"], bw: ["#FFF2B8", "#F2B731", "#9C6406"], dark: "#8E5804", light: "#FFF6CC" };
  return `<svg class="gbox ${cls}" viewBox="0 0 200 200" aria-hidden="true">
    <defs>
      ${gBlurs(id)}
      ${gLin(id + "bf", 0, 0, 0, 1, [[0, p.bf[0]], [1, p.bf[1]]])}
      ${gLin(id + "bs", 0, 0, 0, 1, [[0, p.bs[0]], [1, p.bs[1]]])}
      ${gLin(id + "lt", 0, 0, 1, 1, [[0, p.lt[0]], [1, p.lt[1]]])}
      ${gLin(id + "lf", 0, 0, 0, 1, [[0, p.lf[0]], [1, p.lf[1]]])}
      ${gLin(id + "ls", 0, 0, 0, 1, [[0, p.ls[0]], [1, p.ls[1]]])}
      ${gLin(id + "r", 0, 0, 1, 0, [[0, p.r[0]], [0.45, p.r[1]], [1, p.r[2]]])}
      ${gLin(id + "rd", 0, 0, 1, 0, [[0, p.rd[0]], [0.5, p.rd[1]], [1, p.rd[2]]])}
      ${gRad(id + "bw", "38%", "30%", "75%", [[0, p.bw[0]], [0.45, p.bw[1]], [1, p.bw[2]]])}
    </defs>
    <ellipse class="gb-shadow" cx="104" cy="180" rx="64" ry="9" fill="#000" opacity=".55" filter="url(#${id}b4)"/>
    <g class="gb-body">
      <path d="M46 112 L108 124 L108 180 L50 168 Z" fill="url(#${id}bf)"/>
      <path d="M108 124 L158 108 L154 164 L108 180 Z" fill="url(#${id}bs)"/>
      <path d="M72 117 L84 119.4 L84 175 L73 172.8 Z" fill="url(#${id}r)"/>
      <path d="M128 117.6 L138 114.4 L136 169.6 L128 173 Z" fill="url(#${id}rd)"/>
      <path d="M46 112 L108 124 L158 108 L158 118 L108 134 L46 122Z" fill="#000" opacity=".35" filter="url(#${id}b4)"/>
      <path d="M108 124 L108 180" stroke="${p.edge}" stroke-width="1.5" opacity=".5"/>
      <path d="M54 126 L56 160" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".2" filter="url(#${id}b2)"/>
    </g>
    <g class="gb-lid">
      <path d="M38 92 L106 106 L106 124 L40 110 Z" fill="url(#${id}lf)"/>
      <path d="M106 106 L166 88 L166 104 L106 124 Z" fill="url(#${id}ls)"/>
      <path d="M38 92 L106 106 L166 88 L100 76 Z" fill="url(#${id}lt)"/>
      <path d="M70 98.6 L82 101 L82 118.9 L70 116.4 Z" fill="url(#${id}r)"/>
      <path d="M128 99.4 L140 95.8 L140 112.7 L128 116.7 Z" fill="url(#${id}rd)"/>
      <path d="M70 98.6 L82 101 L142.7 83.8 L131 81.6 Z" fill="url(#${id}r)"/>
      <path d="M128 99.4 L140 95.8 L73.2 82.9 L60.7 86.1 Z" fill="url(#${id}r)"/>
      <path d="M40 92.5 L105 106" stroke="${p.edge}" stroke-width="2" stroke-linecap="round" opacity=".8"/>
      <path d="M106 106 L106 124" stroke="${p.seam}" stroke-width="1.2" opacity=".5"/>
      <ellipse cx="102" cy="96" rx="26" ry="10" fill="#000" opacity=".3" filter="url(#${id}b4)"/>
      ${gBow(id, 102, 88, 1.05, `url(#${id}bw)`, p.dark, p.light)}
    </g>
  </svg>`;
}

function giftHubMeta() {
  if (giftState.missing) return "Actualiza la base de datos";
  const inbox = giftsToOpen().length;
  if (inbox) return inbox === 1 ? "Tienes un regalo sin abrir" : `Tienes ${inbox} regalos sin abrir`;
  return `${giftOwnedList().length} de ${STICKERS.length} desbloqueados`;
}

function giftHubTile(tile) {
  if (!giftState.loaded) return "";
  return tile("hub-gifts", "gift", "alt", "Regalos", escapeHtml(giftHubMeta()), giftsToOpen().length, true);
}

function giftDate(iso) {
  return new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
}

function giftWarnHtml() {
  if (!giftState.missing && !giftState.statusMissing) return "";
  return `<div class="gf-warn">${icon("alert")}<span>Corre de nuevo schema.sql en Supabase para activar los regalos.</span></div>`;
}

function giftInboxHtml() {
  const inbox = giftsToOpen();
  const waiting = giftsWaiting().length;
  const rows = inbox.map((g) => `
    <button class="gf-inbox${g.source === "nfc" ? " nfc" : g.source === "admin" ? " admin" : ""}" data-open="${g.id}">
      <span class="gf-inbox-pic">${giftBoxSvg(giftKind(g), "bob")}</span>
      <span class="gf-inbox-txt"><b>${escapeHtml(giftFromLabel(g))}</b><span>${g.note ? `“${escapeHtml(g.note)}”` : g.lat != null ? `Te lo dejó en ${escapeHtml(g.place_name || "un lugar del mapa")}` : "Toca para abrirlo"}</span></span>
      <span class="gf-inbox-go">Abrir</span>
    </button>`).join("");
  const wait = waiting
    ? `<div class="gf-wait">${icon("clock")}<span>${waiting === 1 ? `${escapeHtml(partnerLabel(true))} aún no abre tu regalo` : `${escapeHtml(partnerLabel(true))} tiene ${waiting} regalos tuyos sin abrir`}</span></div>`
    : "";
  return rows || wait ? `<div class="gf-in">${rows}${wait}</div>` : "";
}

function giftStreakHtml() {
  const next = giftNext();
  const cur = giftCurrent();
  if (!next) {
    return `<div class="gf-streak done">
      <span class="gf-streak-ico">${icon("trophy")}</span>
      <span class="gf-streak-txt"><b>Tienen todos los regalos</b><span>Su mejor racha: ${giftBest()} días</span></span>
    </div>`;
  }
  const pct = Math.min(100, Math.round((cur / next.streak) * 100));
  const left = Math.max(1, next.streak - cur);
  return `<button class="gf-streak" data-gift="${next.key}" style="--gc:${next.color}">
    <span class="gf-streak-pic">${stickerPic(next.key)}</span>
    <span class="gf-streak-txt">
      <b>Siguiente: ${escapeHtml(next.name)}</b>
      <span>${icon("flame")}Racha de ${cur} de ${next.streak} días · ${left === 1 ? "falta 1" : `faltan ${left}`}</span>
      <span class="gf-streak-bar"><i style="width:${pct}%"></i></span>
    </span>
  </button>`;
}

function giftCardsHtml() {
  const tab = giftState.tab;
  const list = STICKERS.filter((s) => (tab === "mine" ? giftOwned(s.key) : tab === "all" ? true : tab === "plush" ? s.plush : s.cat === tab));
  if (!list.length) {
    return `<div class="gf-empty">${tab === "mine" ? "Aún no desbloquean ninguno. Lleven 3 días de racha para el primero." : "No hay regalos aquí todavía."}</div>`;
  }
  return list.map((s, i) => {
    const own = giftOwned(s.key);
    return `<button class="gf-card${own ? " own" : " locked"}" data-gift="${s.key}" style="--gc:${s.color};animation-delay:${0.04 + i * 0.03}s" aria-label="${escapeHtml(s.name)}${own ? "" : ", bloqueado"}">
      ${s.plush ? `<span class="gf-ribbon">Peluche</span>` : ""}
      <span class="gf-art">${own ? stickerSvg(s.key) : stickerPic(s.key)}</span>
      <span class="gf-chip">${own ? `${icon("gift")}Regalar` : `${icon("flame")}${s.streak} días`}</span>
    </button>`;
  }).join("");
}

function giftHistoryHtml() {
  const rows = giftHistory();
  if (!rows.length) return "";
  const items = rows.map((g) => {
    const s = stickerInfo(g.sticker);
    const mine = g.from_device === state.deviceId;
    const title = g.source === "nfc"
      ? `Peluche: ${s.name}`
      : g.source === "admin" ? `Nuestro Mapa te regaló ${s.a}`
      : mine ? `Le regalaste ${s.a}` : `${partnerLabel(true)} te regaló ${s.a}`;
    const sub = g.note ? `“${g.note}”` : mine && !g.opened_at ? "Aún no lo abre" : giftDate(g.created_at);
    return `<button class="gf-hrow" data-gift="${s.key}">
      <span class="gf-hpic">${stickerPic(s.key)}</span>
      <span class="gf-htxt"><b>${escapeHtml(title)}</b><span>${escapeHtml(sub)}</span></span>
      ${g.note ? `<span class="gf-hdate">${escapeHtml(giftDate(g.created_at))}</span>` : ""}
    </button>`;
  }).join("");
  return `<div class="gf-head"><h3>Historial</h3></div><div class="gf-hist">${items}</div>`;
}

function giftsSheetHtml() {
  const owned = giftOwnedList().length;
  const plushCount = STICKERS.filter((s) => s.plush).length;
  const tab = giftState.tab;
  return `
    <div class="gifts-sheet">
      <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
      <div class="gf-top">
        <div class="gf-top-pic">${stickerSvg("regalo")}</div>
        <h2 class="gf-title">Regalos</h2>
        <p class="gf-lead">Regálale a ${escapeHtml(partnerLabel())} algo animado. Se desbloquean con su racha o con un peluche de verdad.</p>
      </div>
      ${giftWarnHtml()}
      ${giftInboxHtml()}
      ${giftStreakHtml()}
      <div class="gf-tabs" role="tablist">
        <button role="tab" data-tab="all" class="${tab === "all" ? "on" : ""}">Todos</button>
        <button role="tab" data-tab="mine" class="${tab === "mine" ? "on" : ""}">Míos <span>${owned}</span></button>
        <button role="tab" data-tab="comida" class="${tab === "comida" ? "on" : ""}">Comida</button>
        <button role="tab" data-tab="ocasion" class="${tab === "ocasion" ? "on" : ""}">Ocasiones</button>
        <button role="tab" data-tab="plush" class="${tab === "plush" ? "on" : ""}">Peluches <span>${plushCount}</span></button>
      </div>
      <div class="gf-grid">${giftCardsHtml()}</div>
      <button class="gf-redeem" id="gf-redeem">
        <span class="gf-redeem-ico">${icon("scan")}</span>
        <span class="gf-redeem-txt"><b>Canjear peluche</b><span>Acerca su etiqueta o escribe el código de su tarjeta</span></span>
        ${icon("chevronRight")}
      </button>
      ${giftHistoryHtml()}
    </div>`;
}

function bindGiftsSheet(backdrop) {
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  backdrop.querySelector("#gf-redeem").addEventListener("click", () => openRedeem());
  backdrop.querySelectorAll("[data-open]").forEach((b) => b.addEventListener("click", () => {
    const g = giftState.rows[b.dataset.open];
    if (g) openGiftReveal(g);
  }));
  backdrop.querySelectorAll("[data-gift]").forEach((b) => b.addEventListener("click", () => openStickerDetail(b.dataset.gift)));
  backdrop.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => {
    if (giftState.tab === b.dataset.tab) return;
    giftState.tab = b.dataset.tab;
    vibrate(8);
    backdrop.querySelectorAll("[data-tab]").forEach((t) => t.classList.toggle("on", t === b));
    const grid = backdrop.querySelector(".gf-grid");
    grid.innerHTML = giftCardsHtml();
    grid.querySelectorAll("[data-gift]").forEach((c) => c.addEventListener("click", () => openStickerDetail(c.dataset.gift)));
  }));
}

function renderGiftsSheet() {
  const body = document.querySelector("#active-sheet .sheet-body");
  if (!body || !body.querySelector(".gifts-sheet")) return;
  const scroll = body.scrollTop;
  body.innerHTML = giftsSheetHtml();
  bindGiftsSheet(document.getElementById("active-sheet"));
  body.scrollTop = scroll;
}

function openGifts() {
  const backdrop = openSheet(giftsSheetHtml());
  backdrop.querySelector(".sheet").classList.add("gifts");
  bindGiftsSheet(backdrop);
  if (!giftState.loaded || giftState.missing) loadGifts();
  else loadGiftStatus().then(refreshGiftUi);
}

function giftSendError(code, err) {
  if (err && rpcMissing(err)) return "Falta actualizar la base de datos: corre de nuevo schema.sql en Supabase";
  if (err && isNetworkError(err)) return "Necesitas conexión para enviar el regalo";
  return {
    locked: "Aún no desbloquean este regalo",
    too_many: "Ya enviaste muchos regalos hoy. Intenta mañana",
    no_partner: "Tu pareja todavía no se une con el código",
    no_couple: "Primero vincúlate con tu pareja"
  }[code] || "No se pudo enviar. Intenta de nuevo";
}

function openStickerDetail(key) {
  const s = STICKER_BY_KEY[stickerKey(key)];
  if (!s) return;
  const own = giftOwned(s.key);
  const cur = giftCurrent();
  const pct = Math.min(100, Math.round((cur / s.streak) * 100));
  const left = Math.max(1, s.streak - cur);
  const body = own
    ? `<div class="gd-how">${icon("checkCircle")}${escapeHtml(giftHow(s.key))}</div>
      <div class="field gd-field">
        <label for="gd-note">Nota para ${escapeHtml(partnerLabel())} (opcional)</label>
        <input id="gd-note" maxlength="80" placeholder="Para que sonrías hoy" autocomplete="off">
      </div>
      <button class="big-btn btn-pink" id="gd-send">${icon("gift")}<span>Regalar a ${escapeHtml(partnerLabel())}</span></button>
      <div class="btn-row">
        <button class="big-btn btn-ghost" id="gd-chat">${icon("send")}<span>Al chat</span></button>
        <button class="big-btn btn-ghost" id="gd-map">${icon("pin")}<span>En el mapa</span></button>
      </div>`
    : `<div class="gd-lock">
        <div class="gd-lock-top"><span>${icon("flame")}Racha de ${s.streak} días</span><b>${cur}/${s.streak}</b></div>
        <div class="pg-bar"><i style="width:${pct}%"></i></div>
        <p>${cur ? `Llevan ${cur} ${cur === 1 ? "día" : "días"} seguidos: ${left === 1 ? "falta 1 día" : `faltan ${left} días`} para desbloquearlo.` : `Envíense algo los dos cada día durante ${s.streak} días seguidos para desbloquearlo.`}</p>
      </div>
      ${s.plush ? `<div class="gd-or"><span>o</span></div><button class="big-btn btn-pink" id="gd-redeem">${icon("scan")}<span>Tengo el peluche</span></button>` : `<button class="big-btn btn-ghost" id="gd-streak">${icon("flame")}<span>Ir a la racha</span></button>`}`;
  const backdrop = openSheet(`
    <div class="gd" style="--gc:${s.color}">
      <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
      <button class="gf-back" id="gf-back">${icon("chevronLeft")}Regalos</button>
      <div class="gd-stage${own ? "" : " locked"}"><span class="gd-halo"></span>${stickerSvg(s.key)}</div>
      <div class="gd-name">${escapeHtml(s.name)}</div>
      ${s.plush ? `<div class="gd-tag">${icon("heart")}Edición peluche</div>` : ""}
      ${body}
    </div>`);
  backdrop.querySelector(".sheet").classList.add("gifts");
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  backdrop.querySelector("#gf-back").addEventListener("click", openGifts);
  const stage = backdrop.querySelector(".gd-stage");
  stage.addEventListener("click", () => {
    stage.classList.remove("boop");
    void stage.offsetWidth;
    stage.classList.add("boop");
    vibrate(12);
    const b = stage.getBoundingClientRect();
    heartBurst(b.left + b.width / 2, b.top + b.height / 2, 8);
  });
  const redeem = backdrop.querySelector("#gd-redeem");
  if (redeem) redeem.addEventListener("click", () => openRedeem());
  const streak = backdrop.querySelector("#gd-streak");
  if (streak) streak.addEventListener("click", () => openStreakSheet());
  const onMap = backdrop.querySelector("#gd-map");
  if (onMap) onMap.addEventListener("click", () => startGiftDrop(s.key));
  const chat = backdrop.querySelector("#gd-chat");
  if (chat) chat.addEventListener("click", () => {
    if (needsPartner()) return;
    openStreakSheet();
    sendChatSticker(s.key);
  });
  const send = backdrop.querySelector("#gd-send");
  if (!send) return;
  const note = backdrop.querySelector("#gd-note");
  note.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      send.click();
    }
  });
  send.addEventListener("click", async () => {
    if (send.disabled || needsPartner()) return;
    send.disabled = true;
    send.innerHTML = spinner();
    const text = note.value.trim();
    const { data, error } = await rpc("send_gift", { p_sticker: s.key, p_note: text || null });
    if (error || !data || data.error) {
      send.disabled = false;
      setBtn(send, "gift", `Regalar a ${partnerLabel()}`);
      toast(giftSendError(data && data.error, error), "alert", 4200);
      if (data && data.error === "locked") loadGiftStatus().then(refreshGiftUi);
      return;
    }
    const id = data.gift;
    pingGift(id);
    giftState.rows[id] = { id, couple_id: state.coupleId, from_device: state.deviceId, to_device: state.partnerId || null, source: "send", sticker: s.key, note: text || null, created_at: new Date().toISOString(), opened_at: null };
    supabase.from("gifts").select("*").eq("id", id).maybeSingle().then(({ data: row }) => {
      if (row) giftState.rows[row.id] = row;
    });
    stage.classList.add("fly");
    const r = stage.getBoundingClientRect();
    heartBurst(r.left + r.width / 2, r.top + r.height / 2, 16);
    vibrate([30, 40, 60]);
    setTimeout(() => {
      openGifts();
      toast(`Le regalaste ${s.a} a ${partnerLabel()}`, "gift", 3400);
    }, 950);
  });
}

function giftErrorText(code, err) {
  if (err && rpcMissing(err)) return "Falta actualizar la base de datos: corre de nuevo schema.sql en Supabase";
  if (err && isNetworkError(err)) return "Necesitas conexión para abrirlo";
  if (code === "not_found") return "Este regalo ya no existe";
  return "No se pudo abrir. Intenta de nuevo";
}

function openGiftReveal(gift, onClose) {
  if (!gift || giftState.revealing) return;
  const fresh = giftState.rows[gift.id] || gift;
  giftState.revealing = true;
  const kind = giftKind(fresh);
  const from = kind === "nfc" ? "Regalo de peluche" : kind === "admin" ? "De Nuestro Mapa" : `De ${partnerLabel()}`;
  const ov = document.createElement("div");
  ov.className = "gift-reveal";
  ov.innerHTML = `
    <div class="gr-bg"></div>
    <button class="close-x gr-x" aria-label="Cerrar">${icon("x")}</button>
    <div class="gr-top">
      <div class="gr-from">${escapeHtml(from)}</div>
      ${fresh.note ? `<div class="gr-note">“${escapeHtml(fresh.note)}”</div>` : ""}
    </div>
    <div class="gr-stage">
      <div class="gr-rays"></div>
      <div class="gr-glow"></div>
      <button class="gr-box" aria-label="Abrir regalo">${giftBoxSvg(kind)}</button>
      <div class="gr-stk"></div>
    </div>
    <div class="gr-bottom">
      <div class="gr-hint">Toca el regalo para abrirlo</div>
      <div class="gr-taps"><i></i><i></i><i></i></div>
    </div>`;
  document.body.appendChild(ov);
  requestAnimationFrame(() => ov.classList.add("in"));
  const box = ov.querySelector(".gr-box");
  const hint = ov.querySelector(".gr-hint");
  const bottom = ov.querySelector(".gr-bottom");
  const stk = ov.querySelector(".gr-stk");
  let taps = 0;
  let req = null;
  let busy = false;
  let opened = false;
  const close = () => {
    if (ov.classList.contains("out")) return;
    ov.classList.add("out");
    setTimeout(() => ov.remove(), 320);
    giftState.revealing = false;
    refreshGiftUi();
    if (onClose) onClose();
  };
  ov.querySelector(".gr-x").addEventListener("click", close);
  const call = () => {
    if (!req) {
      req = rpc("open_gift", { p_gift: fresh.id }).then(({ data, error }) => {
        if (error || !data || data.error) return { error: (data && data.error) || "x", err: error };
        return data;
      });
    }
    return req;
  };
  const burst = (r) => {
    opened = true;
    const s = stickerInfo(r.sticker) || STICKER_BY_KEY.regalo;
    const had = kind === "admin"
      ? s.streak <= giftBest() || giftPlushKeys().has(s.key) || giftRows().some((o) => o.id !== fresh.id && o.source === "admin" && o.opened_at && stickerKey(o.sticker) === s.key && Math.abs(new Date(o.created_at) - new Date(fresh.created_at)) > 60000)
      : giftOwned(s.key, fresh.id);
    giftState.rows[fresh.id] = { ...fresh, sticker: r.sticker || s.key, opened_at: r.opened_at || new Date().toISOString() };
    ov.style.setProperty("--rc", s.color);
    ov.classList.add("open");
    box.classList.remove("charging", "shake");
    box.classList.add("pop");
    stk.innerHTML = stickerSvg(s.key);
    setTimeout(() => stk.classList.add("show"), 240);
    setTimeout(() => {
      confetti(s.plush ? 120 : 80);
      const b = stk.getBoundingClientRect();
      heartBurst(b.left + b.width / 2, b.top + b.height / 2, 16);
    }, 320);
    vibrate([60, 50, 60, 50, 140]);
    const special = kind === "nfc" || kind === "admin";
    const tag = kind === "nfc"
      ? had ? "Ya lo tenían: ahora también es de peluche" : "¡Desbloqueado para siempre!"
      : kind === "admin"
      ? had ? "Ya lo tenían: guárdenlo como recuerdo" : "¡Desbloqueado! Úsenlo en el chat y en el mapa"
      : "Se guardó en su historial";
    bottom.innerHTML = `
      <div class="gr-rar"><i></i>${kind === "nfc" ? "Edición peluche" : kind === "admin" ? "Edición especial" : "Para ti"}</div>
      <div class="gr-name">${escapeHtml(s.name)}</div>
      <div class="gr-tag${special && !had ? " new" : ""}">${escapeHtml(tag)}</div>
      <div class="gr-acts">
        <button class="big-btn btn-ghost" id="gr-chat">${icon("send")}<span>Mandar al chat</span></button>
        <button class="big-btn btn-primary" id="gr-done"><span>Listo</span></button>
      </div>`;
    bottom.classList.add("done");
    bottom.querySelector("#gr-done").addEventListener("click", close);
    bottom.querySelector("#gr-chat").addEventListener("click", () => {
      if (needsPartner()) return;
      onClose = null;
      close();
      openStreakSheet();
      sendChatSticker(s.key);
    });
    stk.addEventListener("click", () => {
      stk.classList.remove("boop");
      void stk.offsetWidth;
      stk.classList.add("boop");
      vibrate(12);
    });
  };
  box.addEventListener("click", async () => {
    if (busy || opened) return;
    taps += 1;
    call();
    ov.style.setProperty("--charge", taps);
    ov.querySelectorAll(".gr-taps i").forEach((d, i) => d.classList.toggle("on", i < taps));
    box.classList.remove("shake");
    void box.offsetWidth;
    box.classList.add("shake");
    const b = box.getBoundingClientRect();
    heartBurst(b.left + b.width / 2, b.top + b.height * 0.3, 3 + taps * 2);
    vibrate(taps < 3 ? 20 + taps * 10 : 60);
    if (taps < 3) {
      hint.textContent = taps === 1 ? "Otra vez…" : "¡Una más!";
      return;
    }
    busy = true;
    hint.textContent = "Abriendo…";
    box.classList.add("charging");
    const [r] = await Promise.all([call(), new Promise((res) => setTimeout(res, 650))]);
    busy = false;
    if (r.error) {
      box.classList.remove("charging");
      hint.textContent = giftErrorText(r.error, r.err);
      taps = 0;
      req = null;
      ov.querySelectorAll(".gr-taps i").forEach((d) => d.classList.remove("on"));
      if (r.error === "not_found") {
        delete giftState.rows[fresh.id];
        setTimeout(close, 1600);
      }
      return;
    }
    burst(r);
  });
}

function stopGiftNfc() {
  if (giftState.nfc) {
    try { giftState.nfc.abort(); } catch (e) {}
    giftState.nfc = null;
  }
}

function openRedeem(prefill = "", auto = false) {
  stopGiftNfc();
  const nfc = "NDEFReader" in window;
  const canPaste = !!(navigator.clipboard && navigator.clipboard.readText);
  const backdrop = openSheet(`
    <div class="rd-sheet">
      <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
      <button class="gf-back" id="gf-back">${icon("chevronLeft")}Regalos</button>
      <div class="rd-pic"><span class="rd-wave"></span><span class="rd-wave d2"></span>${stickerSvg("osito")}</div>
      <h2 class="rd-t">Canjear peluche</h2>
      <div class="rd-sub">${nfc ? "Escanea la etiqueta del peluche o escribe el código de su tarjeta." : "Acerca tu teléfono a la etiqueta del peluche o escribe el código de su tarjeta."} Cada peluche desbloquea su regalo animado una sola vez.</div>
      ${nfc ? `<button class="big-btn btn-ghost" id="rd-nfc">${icon("scan")}<span>Escanear peluche</span></button>` : ""}
      <div class="field rd-field">
        <label for="rd-code">Código</label>
        <div class="rd-row">
          <input id="rd-code" maxlength="11" placeholder="XXXXX-XXXXX" autocomplete="off" autocapitalize="characters" spellcheck="false">
          ${canPaste ? `<button class="rd-paste" id="rd-paste" type="button">Pegar</button>` : ""}
        </div>
      </div>
      <div class="rd-err" id="rd-err" role="status"></div>
      <button class="big-btn btn-pink" id="rd-go" disabled>${icon("gift")}<span>Desbloquear regalo</span></button>
    </div>`);
  backdrop.querySelector(".sheet").classList.add("gifts");
  backdrop.querySelector("#close-detail").addEventListener("click", () => {
    stopGiftNfc();
    closeSheet();
  });
  backdrop.querySelector("#gf-back").addEventListener("click", () => {
    stopGiftNfc();
    openGifts();
  });
  const input = backdrop.querySelector("#rd-code");
  const go = backdrop.querySelector("#rd-go");
  const err = backdrop.querySelector("#rd-err");
  const pic = backdrop.querySelector(".rd-pic");
  const setErr = (msg, ok = false) => {
    err.textContent = msg;
    err.classList.toggle("ok", ok);
    if (msg && !ok) {
      input.parentElement.classList.remove("bad");
      void input.offsetWidth;
      input.parentElement.classList.add("bad");
    }
  };
  const sync = () => {
    const n = normGiftCode(input.value).slice(0, 10);
    const f = fmtGiftCode(n);
    if (input.value !== f) input.value = f;
    go.disabled = !GIFT_CODE_RE.test(n);
  };
  input.addEventListener("input", () => {
    sync();
    if (err.textContent) setErr("");
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !go.disabled) go.click();
  });
  const paste = backdrop.querySelector("#rd-paste");
  if (paste) paste.addEventListener("click", async () => {
    try {
      const text = await navigator.clipboard.readText();
      const c = giftCodeFrom(text);
      if (!c) {
        setErr("Lo que copiaste no es un código de peluche");
        return;
      }
      input.value = fmtGiftCode(c);
      sync();
      setErr("");
    } catch (e) {
      setErr("Tu navegador no dejó pegar. Escribe el código");
    }
  });
  const submit = async () => {
    const code = normGiftCode(input.value);
    if (!GIFT_CODE_RE.test(code) || go.disabled) return;
    stopGiftNfc();
    go.disabled = true;
    go.innerHTML = spinner();
    setErr("");
    const { data, error } = await rpc("redeem_code", { p_code: code });
    const fail = (msg, keep = false) => {
      go.disabled = false;
      setBtn(go, "gift", "Desbloquear regalo");
      setErr(msg);
      if (!keep) localStorage.removeItem(GIFT_CODE_KEY);
    };
    if (error) {
      if (rpcMissing(error)) return fail("Falta actualizar la base de datos: corre de nuevo schema.sql en Supabase", true);
      return fail(isNetworkError(error) ? "Necesitas conexión para canjearlo" : "No se pudo canjear. Intenta de nuevo", true);
    }
    if (!data) return fail("No se pudo canjear. Intenta de nuevo", true);
    if (data.error === "yours") {
      localStorage.removeItem(GIFT_CODE_KEY);
      const mine = data.gift && giftState.rows[data.gift];
      if (mine && !mine.opened_at && mine.to_device === state.deviceId) {
        openGiftReveal(mine, openGifts);
        return;
      }
      return fail("Este peluche ya está en sus regalos");
    }
    if (data.error) {
      return fail({
        not_found: "Ese código no existe. Revísalo bien",
        used: "Este peluche ya se canjeó en otra cuenta",
        too_many: "Demasiados intentos. Espera una hora e intenta de nuevo",
        no_couple: "Primero vincúlate con tu pareja"
      }[data.error] || "No se pudo canjear. Intenta de nuevo", data.error === "too_many");
    }
    localStorage.removeItem(GIFT_CODE_KEY);
    const { data: got } = await supabase.from("gifts").select("*").eq("id", data.gift).maybeSingle();
    const row = got || { id: data.gift, couple_id: state.coupleId, to_device: state.deviceId, source: "nfc", sticker: data.sticker || null, holo: true, created_at: new Date().toISOString() };
    giftState.rows[row.id] = row;
    openGiftReveal(row, openGifts);
  };
  go.addEventListener("click", submit);
  const scanBtn = backdrop.querySelector("#rd-nfc");
  if (scanBtn) scanBtn.addEventListener("click", async () => {
    if (giftState.nfc) {
      stopGiftNfc();
      pic.classList.remove("scanning");
      setBtn(scanBtn, "scan", "Escanear peluche");
      return;
    }
    const ctrl = new AbortController();
    giftState.nfc = ctrl;
    try {
      const reader = new NDEFReader();
      reader.onreading = (ev) => {
        let found = null;
        for (const rec of ev.message.records) {
          if (rec.recordType !== "url" && rec.recordType !== "absolute-url" && rec.recordType !== "text") continue;
          try {
            found = giftCodeFrom(new TextDecoder(rec.encoding || "utf-8").decode(rec.data));
          } catch (e) {}
          if (found) break;
        }
        if (!found) {
          setErr("Esta etiqueta no es de un peluche de regalo");
          vibrate([30, 40, 30]);
          return;
        }
        vibrate(40);
        stopGiftNfc();
        pic.classList.remove("scanning");
        setBtn(scanBtn, "scan", "Escanear peluche");
        input.value = fmtGiftCode(found);
        sync();
        submit();
      };
      reader.onreadingerror = () => setErr("No se pudo leer la etiqueta. Acércala otra vez");
      await reader.scan({ signal: ctrl.signal });
      pic.classList.add("scanning");
      setBtn(scanBtn, "x", "Dejar de escanear");
      setErr("Acerca el peluche a la parte trasera de tu teléfono", true);
      setTimeout(() => {
        if (giftState.nfc === ctrl) {
          stopGiftNfc();
          pic.classList.remove("scanning");
          setBtn(scanBtn, "scan", "Escanear peluche");
          setErr("");
        }
      }, 45000);
    } catch (e) {
      giftState.nfc = null;
      setErr(e && e.name === "NotAllowedError" ? "Permite el acceso a NFC para escanear el peluche" : "Tu teléfono no pudo activar NFC. Escribe el código");
    }
  });
  if (prefill) {
    input.value = fmtGiftCode(prefill);
    sync();
    if (auto && !go.disabled) setTimeout(submit, 450);
  }
}

function showGiftLanding(code) {
  const el = document.createElement("div");
  el.className = "gift-landing";
  el.innerHTML = `
    <div class="gl-card">
      <div class="gl-pic">${giftBoxSvg("nfc", "bob")}</div>
      <h2>Tienes un regalo esperando</h2>
      <p>Este peluche trae un regalo animado para ustedes dos en Nuestro Mapa.</p>
      <div class="gl-code">${fmtGiftCode(code)}</div>
      <button class="big-btn btn-pink" id="gl-copy">${icon("check")}<span>Copiar código</span></button>
      <p class="gl-small">¿Ya usan la app? Ábrela desde tu pantalla de inicio y ve a Nosotros, Regalos, Canjear peluche. ¿Son nuevos? Vincúlense aquí y el regalo se desbloquea solo.</p>
      <button class="big-btn btn-ghost" id="gl-go"><span>Vincularnos aquí</span></button>
    </div>`;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add("in"));
  el.querySelector("#gl-copy").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    try {
      await navigator.clipboard.writeText(fmtGiftCode(code));
      setBtn(btn, "check", "Código copiado");
      vibrate(20);
    } catch (err) {
      const range = document.createRange();
      range.selectNodeContents(el.querySelector(".gl-code"));
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      setBtn(btn, "check", "Mantén presionado para copiar");
    }
  });
  el.querySelector("#gl-go").addEventListener("click", () => {
    el.classList.remove("in");
    setTimeout(() => el.remove(), 320);
  });
}

function subscribeGifts() {
  if (giftState.channel) {
    try { supabase.removeChannel(giftState.channel); } catch (e) {}
  }
  const ch = supabase.channel(`gifts-${state.coupleId}`);
  giftState.channel = ch;
  ch
    .on("postgres_changes", { event: "*", schema: "public", table: "gifts", filter: `couple_id=eq.${state.coupleId}` }, (payload) => {
      if (payload.eventType === "DELETE") {
        if (payload.old && payload.old.id) delete giftState.rows[payload.old.id];
        refreshGiftUi();
        return;
      }
      const g = payload.new;
      if (!g || !g.id) return;
      const prev = giftState.rows[g.id];
      giftState.rows[g.id] = g;
      giftState.loaded = true;
      if (!prev && g.to_device === state.deviceId && g.source !== "nfc" && !g.opened_at) {
        toast(g.source === "admin" ? "Nuestro Mapa te mandó un regalo" : g.lat != null ? `${partnerLabel(true)} te dejó un regalo en el mapa` : `${partnerLabel(true)} te envió un regalo`, "gift", 5200);
        document.getElementById("toast").onclick = () => openGiftReveal(giftState.rows[g.id]);
        vibrate([40, 60, 40, 60, 90]);
      } else if (prev && !prev.opened_at && g.opened_at && g.from_device === state.deviceId && g.to_device !== state.deviceId) {
        const s = stickerInfo(g.sticker);
        toast(`${partnerLabel(true)} abrió tu regalo${s ? `: ${s.a}` : ""}`, "gift", 4800);
        vibrate([30, 40, 30]);
      }
      refreshGiftUi();
    })
    .subscribe();
}

function sendChatSticker(key) {
  const k = stickerKey(key);
  if (!k || needsPartner()) return;
  if (!giftOwned(k)) {
    toast("Aún no desbloquean este regalo", "lock", 3000);
    return;
  }
  vibrate(20);
  sendChatSnap("sticker", { text: k }, stickerPic(k));
}

function stickerPickerHtml() {
  const owned = giftOwnedList();
  if (!owned.length) {
    const first = STICKERS[0];
    return `<div class="stk-empty">
      <span class="stk-empty-pic">${stickerPic(first.key)}</span>
      <span><b>Aún no tienen regalos</b>Lleven ${first.streak} días de racha para desbloquear el primero.</span>
      <button class="stk-more" id="stk-more" type="button">Ver regalos</button>
    </div>`;
  }
  return `<div class="stk-pick-head"><span>Sus regalos</span><button class="stk-more" id="stk-more" type="button">${icon("gift")}Ver todos</button></div>
    <div class="stk-pick-grid">${owned.map((s) => `<button class="stk-pick" type="button" data-pick="${s.key}" aria-label="Enviar ${escapeHtml(s.name)}">${stickerPic(s.key)}</button>`).join("")}</div>`;
}

function toggleStickerPicker(backdrop, force) {
  const wrap = backdrop.querySelector(".chat-compose");
  if (!wrap) return;
  const old = wrap.querySelector("#stk-picker");
  const btn = backdrop.querySelector("#cmp-sticker");
  if (old && force !== true) {
    old.remove();
    if (btn) btn.classList.remove("on");
    return;
  }
  if (old) return;
  if (!giftState.loaded) loadGifts();
  const el = document.createElement("div");
  el.className = "stk-picker";
  el.id = "stk-picker";
  el.innerHTML = stickerPickerHtml();
  wrap.insertBefore(el, wrap.querySelector("#composer"));
  if (btn) btn.classList.add("on");
  el.querySelector("#stk-more").addEventListener("click", openGifts);
  el.querySelectorAll("[data-pick]").forEach((b) => b.addEventListener("click", () => {
    const key = b.dataset.pick;
    const r = b.getBoundingClientRect();
    heartBurst(r.left + r.width / 2, r.top + r.height / 2, 6);
    el.remove();
    if (btn) btn.classList.remove("on");
    sendChatSticker(key);
  }));
}

function partnerLabel(capital = false) {
  if (state.partnerName) return state.partnerName;
  return capital ? "Tu pareja" : "tu pareja";
}

async function loadStreak() {
  const [{ data: days }, { data: snaps }] = await Promise.all([
    supabase.from("streak_days").select("day, device_id").eq("couple_id", state.coupleId).order("day", { ascending: false }).limit(1000),
    supabase.from("snaps").select("*").eq("couple_id", state.coupleId).order("created_at", { ascending: false }).limit(60)
  ]);
  state.streakDays = new Map();
  (days || []).forEach((r) => {
    if (!state.streakDays.has(r.day)) state.streakDays.set(r.day, new Set());
    state.streakDays.get(r.day).add(r.device_id);
  });
  state.snapsById = {};
  (snaps || []).forEach((r) => { state.snapsById[r.id] = r; });
  purgeExpiredInstants();
  state.streak = computeStreak();
  state.lastTodayDone = state.streak.todayDone;
  refreshStreakUi();
}

function computeStreak() {
  const full = (day) => {
    const set = state.streakDays.get(day);
    return !!set && set.size >= 2;
  };
  const today = localDay();
  const yesterday = shiftDay(today, -1);
  const todaySet = state.streakDays.get(today) || new Set();
  let cursor = full(today) ? today : yesterday;
  let count = 0;
  while (full(cursor)) {
    count++;
    cursor = shiftDay(cursor, -1);
  }
  let lost = 0;
  if (count === 0) {
    let c = shiftDay(yesterday, -1);
    while (full(c)) {
      lost++;
      c = shiftDay(c, -1);
    }
  }
  const sorted = [...state.streakDays.keys()].filter(full).sort();
  let best = 0;
  let run = 0;
  let prev = null;
  sorted.forEach((day) => {
    run = prev && shiftDay(prev, 1) === day ? run + 1 : 1;
    best = Math.max(best, run);
    prev = day;
  });
  const todayMine = todaySet.has(state.deviceId);
  const todayPartner = [...todaySet].some((id) => id !== state.deviceId);
  return {
    count,
    best,
    lost,
    todayMine,
    todayPartner,
    todayDone: full(today),
    atRisk: count > 0 && !full(today),
    full
  };
}

function unreadSnaps() {
  const seen = Number(localStorage.getItem("np_snaps_seen") || 0);
  return Object.values(state.snapsById).filter((r) => r.sender !== state.deviceId && (
    (r.kind === "photo" && !r.viewed_at && r.photo_url && !instantExpired(r)) ||
    ((r.kind === "text" || r.kind === "voice" || r.kind === "sticker") && new Date(r.created_at).getTime() > seen)
  )).length;
}

function refreshStreakUi() {
  state.streak = computeStreak();
  giftCheckUnlocks();
  const s = state.streak;
  const btn = document.getElementById("btn-streak");
  btn.classList.toggle("lit", s.todayDone);
  btn.classList.toggle("risk", !s.todayDone && (s.atRisk || s.todayMine || s.todayPartner));
  document.getElementById("streak-count").textContent = s.count;
  setBadge(document.getElementById("badge-streak"), unreadSnaps());
  if (s.todayDone && state.lastTodayDone === false) celebrateStreak(s.count);
  state.lastTodayDone = s.todayDone;
  const live = document.getElementById("streak-live");
  if (live) live.innerHTML = streakLiveHtml();
  const feed = document.getElementById("snap-feed");
  updateInstantStack();
  if (feed) {
    localStorage.setItem("np_snaps_seen", String(Date.now()));
    setBadge(document.getElementById("badge-streak"), unreadSnaps());
    renderSnapFeed(feed);
  }
  scheduleRefresh();
}

function addStreakDay(day, deviceId) {
  if (!state.streakDays.has(day)) state.streakDays.set(day, new Set());
  state.streakDays.get(day).add(deviceId);
  refreshStreakUi();
}

function celebrateStreak(count) {
  const btn = document.getElementById("btn-streak");
  btn.classList.remove("pop");
  void btn.offsetWidth;
  btn.classList.add("pop");
  const r = btn.getBoundingClientRect();
  heartBurst(r.left + r.width / 2, r.top, 18);
  confetti(count >= 7 ? 130 : 70);
  vibrate([60, 40, 60, 40, 120]);
  const milestone = [7, 30, 50, 100, 200, 365].includes(count) ? " ¡Nuevo logro!" : "";
  toast(`¡Racha de ${count} ${count === 1 ? "día" : "días"}!${milestone}`, "flame", 4000);
}

function timeLeftToday() {
  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const mins = Math.max(1, Math.round((end - now) / 60000));
  return mins >= 60 ? `quedan ${Math.floor(mins / 60)} h` : `quedan ${mins} min`;
}

function streakStatusText(s) {
  if (!state.partnerId) return "Cuando tu pareja se una con el código podrán empezar su racha";
  if (s.todayDone) return "¡Hoy ya cumplieron! Vuelvan mañana para que siga creciendo";
  if (s.todayMine) return `Ya enviaste tu chispa. Falta ${partnerLabel()} · ${timeLeftToday()}`;
  if (s.todayPartner) return `${partnerLabel(true)} ya envió su chispa. ¡Te toca! · ${timeLeftToday()}`;
  if (s.count > 0) return `Envíense algo los dos hoy o pierden la racha · ${timeLeftToday()}`;
  if (s.lost >= 2) return `Perdieron su racha de ${s.lost} días. ¡Empiecen otra hoy!`;
  return "Envíense una instantánea o un mensaje los dos cada día para encender su racha";
}

function streakLiveHtml() {
  const s = state.streak;
  const flameCls = s.todayDone ? "lit" : (s.count > 0 ? "risk" : "");
  const today = localDay();
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const day = shiftDay(today, -i);
    const [y, m, d] = day.split("-").map(Number);
    const label = new Date(y, m - 1, d, 12).toLocaleDateString("es-MX", { weekday: "narrow" });
    days.push(`<div class="wd ${s.full(day) ? "lit" : ""} ${i === 0 ? "today" : ""}"><span class="f">${icon("flame", true)}</span>${escapeHtml(label)}</div>`);
  }
  return `
    <div class="ch-row">
      <div class="ch-flame ${flameCls}">${icon("flame", true)}<b>${s.count}</b></div>
      <div class="ch-info">
        <div class="ch-title">${s.count === 1 ? "día" : "días"} de racha<small>${icon("trophyMini")}Récord ${s.best}</small></div>
        <div class="ch-status">${escapeHtml(streakStatusText(s))}</div>
      </div>
    </div>
    <div class="chat-week">${days.join("")}</div>
  `;
}

function snapTime(iso) {
  const d = new Date(iso);
  const sameDay = localDay(d) === localDay();
  return sameDay
    ? d.toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString("es-MX", { day: "numeric", month: "short" }) + " · " + d.toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });
}

const chat = { seen: new Set(), pending: [] };

function chatDayLabel(day) {
  const today = localDay();
  if (day === today) return "Hoy";
  if (day === shiftDay(today, -1)) return "Ayer";
  const [y, m, d] = day.split("-").map(Number);
  const opts = { weekday: "short", day: "numeric", month: "short" };
  if (y !== new Date().getFullYear()) opts.year = "numeric";
  return new Date(y, m - 1, d, 12).toLocaleDateString("es-MX", opts);
}

function chatTime(iso) {
  return new Date(iso).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });
}

function snapBubbleHtml(r, extra) {
  const mine = r.sender === state.deviceId;
  const side = mine ? "mine" : "theirs";
  const t = `<span class="t">${escapeHtml(chatTime(r.created_at))}</span>`;
  if (r.kind === "sticker") {
    const key = stickerKey(r.body);
    if (!key) return `<div class="bubble snap ${side} ${extra}">${icon("gift")}<span>Regalo${t}</span></div>`;
    return `<div class="bubble sticker ${side} ${extra}" data-stk="${key}">${stickerSvg(key, { still: !/\bplay\b/.test(extra) })}${t}</div>`;
  }
  if (r.kind === "text") {
    const rp = r.reply_to ? `<span class="rp">${icon("camera")}${mine ? "Respondiste a su instantánea" : "Respondió a tu instantánea"}</span>` : "";
    return `<div class="bubble ${side} ${extra}">${rp}${escapeHtml(r.body)}${t}</div>`;
  }
  if (r.kind === "voice") {
    return r.voice_url && safeUrl(r.voice_url)
      ? `<div class="bubble voice ${side} ${extra}">${voicePlayerHtml(r.voice_url)}${t}</div>`
      : `<div class="bubble snap ${side} ${extra}">${icon("mic")}<span>Nota de voz${t}</span></div>`;
  }
  const rx = r.reaction ? `<span class="rx">${reactionIcon(r.reaction)}</span>` : "";
  const expired = instantExpired(r);
  if (mine) {
    if (r.viewed_at) return `<div class="bubble snap ${side} ${extra}">${icon("eye")}<span>Instantánea vista${rx}${t}</span></div>`;
    if (expired) return `<div class="bubble snap viewed ${side} ${extra}">${icon("clock")}<span>Instantánea expirada${t}</span></div>`;
    return `<div class="bubble snap ${side} ${extra}">${icon("send")}<span>Instantánea enviada${t}</span></div>`;
  }
  if (!r.viewed_at && r.photo_url && !expired) {
    return `<button class="bubble snap unseen ${extra}" data-snap="${r.id}">${icon("camera")}<span>Instantánea nueva · Toca para ver${t}</span></button>`;
  }
  if (!r.viewed_at) return `<div class="bubble snap viewed ${side} ${extra}">${icon("clock")}<span>Instantánea expirada${t}</span></div>`;
  return `<div class="bubble snap viewed ${side} ${extra}">${icon("eye")}<span>Instantánea vista${rx}${t}</span></div>`;
}

function renderSnapFeed(feed, initial = false) {
  const near = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 90;
  const rows = Object.values(state.snapsById).sort((a, b) => new Date(a.created_at) - new Date(b.created_at)).slice(-150);
  const today = localDay();
  const parts = [];
  let prevDay = null;
  let prevSender = null;
  let freshTheirs = false;
  let freshMine = false;
  const lastStk = [...rows].reverse().find((r) => r.kind === "sticker");
  rows.forEach((r) => {
    const day = localDay(new Date(r.created_at));
    if (day !== prevDay) {
      parts.push(`<div class="chat-day">${escapeHtml(chatDayLabel(day))}</div>`);
      prevDay = day;
      prevSender = null;
    }
    const fresh = !initial && !chat.seen.has(r.id);
    if (fresh && r.sender === state.deviceId) freshMine = true;
    if (fresh && r.sender !== state.deviceId) freshTheirs = true;
    parts.push(snapBubbleHtml(r, `${r.sender === prevSender ? "" : "gap"} ${fresh ? "fresh" : ""} ${r === lastStk ? "play" : ""}`));
    prevSender = r.sender;
    chat.seen.add(r.id);
  });
  if (chat.pending.length && prevDay !== today) {
    parts.push(`<div class="chat-day">Hoy</div>`);
    prevSender = null;
  }
  chat.pending.forEach((p) => {
    const cls = `${prevSender === state.deviceId ? "" : "gap"} ${p.shown ? "" : "fresh"}`;
    if (!p.shown) freshMine = true;
    p.shown = true;
    parts.push(`<div class="bubble mine pending ${p.voice ? "snap" : ""} ${p.sticker ? "sticker" : ""} ${cls}">${p.html}<span class="t">${icon("clock")}Enviando</span></div>`);
    prevSender = state.deviceId;
  });
  if (!parts.length) {
    feed.innerHTML = `<div class="chat-empty">${icon("messageHeart")}<strong>Aún no hay chispas</strong>Escríbanse, mándense una nota de voz o una instantánea. Si los dos envían algo hoy, se enciende su racha.</div>`;
    return;
  }
  feed.innerHTML = parts.join("");
  const jump = document.getElementById("chat-jump");
  if (initial || near || freshMine) {
    feed.scrollTop = feed.scrollHeight;
    if (jump) jump.classList.add("hidden");
  } else if (freshTheirs && jump) {
    jump.classList.remove("hidden");
  }
  feed.dataset.stick = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 90 ? "1" : "0";
}

function refreshChatFeed() {
  const feed = document.getElementById("snap-feed");
  if (feed) renderSnapFeed(feed);
}

function needsPartner() {
  if (state.partnerId) return false;
  toast("Tu pareja todavía no se une con el código", "link");
  return true;
}

async function sendChatSnap(kind, payload, pendingHtml) {
  const p = { html: pendingHtml, voice: kind === "voice", sticker: kind === "sticker", shown: false };
  chat.pending.push(p);
  refreshChatFeed();
  const drop = () => {
    chat.pending = chat.pending.filter((x) => x !== p);
  };
  try {
    await sendSnap(kind, { ...payload, onSaved: drop });
    return true;
  } catch (err) {
    drop();
    refreshChatFeed();
    toast(saveErrorText(err, "No se pudo enviar. Intenta de nuevo."), "alert", 5000);
    return false;
  }
}

function composerHtml() {
  return `
    <button class="cmp-btn" type="button" id="cmp-photo" aria-label="Tomar foto">${icon("camera")}</button>
    <button class="cmp-btn" type="button" id="cmp-gallery" aria-label="Enviar foto de la galería">${icon("image")}</button>
    <div class="cmp-field"><textarea id="cmp-text" rows="1" maxlength="280" placeholder="Mensaje para ${escapeHtml(partnerLabel())}"></textarea><button class="cmp-stk" type="button" id="cmp-sticker" aria-label="Stickers">${icon("sticker")}</button></div>
    <button class="cmp-btn primary" type="button" id="cmp-action" data-mode="mic" aria-label="Grabar nota de voz">${icon("mic")}</button>
  `;
}

function bindComposer(backdrop, prefill = "") {
  const wrap = backdrop.querySelector(".chat-compose");
  const box = backdrop.querySelector("#composer");
  wrap.classList.remove("recording");
  box.classList.remove("recording", "typing");
  box.innerHTML = composerHtml();
  const ta = box.querySelector("#cmp-text");
  const action = box.querySelector("#cmp-action");
  const desktop = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  if (desktop) ta.setAttribute("enterkeyhint", "send");
  const grow = () => {
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight + 2, 132) + "px";
  };
  const sync = () => {
    const mode = ta.value.trim() ? "send" : "mic";
    box.classList.toggle("typing", mode === "send");
    if (action.dataset.mode === mode) return;
    action.dataset.mode = mode;
    action.innerHTML = icon(mode);
    action.setAttribute("aria-label", mode === "send" ? "Enviar mensaje" : "Grabar nota de voz");
    action.classList.remove("swap");
    void action.offsetWidth;
    action.classList.add("swap");
  };
  const submit = () => {
    const text = ta.value.trim();
    if (!text || needsPartner()) return;
    ta.value = "";
    grow();
    sync();
    sendChatSnap("text", { text }, escapeHtml(text)).then((ok) => {
      if (!ok && !ta.value && document.body.contains(ta)) {
        ta.value = text;
        grow();
        sync();
      }
    });
  };
  ta.addEventListener("input", () => {
    grow();
    sync();
  });
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && desktop) {
      e.preventDefault();
      submit();
    }
  });
  action.addEventListener("pointerdown", (e) => {
    if (action.dataset.mode === "send") e.preventDefault();
  });
  action.addEventListener("click", () => {
    if (action.dataset.mode === "send") submit();
    else startChatRecording(backdrop);
  });
  box.querySelector("#cmp-photo").addEventListener("click", () => openInstantCamera());
  box.querySelector("#cmp-sticker").addEventListener("click", () => {
    vibrate(10);
    toggleStickerPicker(backdrop);
  });
  ta.addEventListener("focus", () => {
    const pk = backdrop.querySelector("#stk-picker");
    if (pk) toggleStickerPicker(backdrop);
  });
  box.querySelector("#cmp-gallery").addEventListener("click", () => {
    if (!needsPartner()) pickSnapPhoto("gallery");
  });
  if (prefill) {
    ta.value = prefill;
    grow();
    sync();
    setTimeout(() => {
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    }, 380);
  }
}

function startChatRecording(backdrop) {
  if (needsPartner()) return;
  const wrap = backdrop.querySelector(".chat-compose");
  const box = backdrop.querySelector("#composer");
  wrap.classList.add("recording");
  box.classList.add("recording");
  box.innerHTML = `
    <button class="cmp-btn" type="button" id="cmp-cancel" aria-label="Descartar nota de voz">${icon("trash")}</button>
    <div class="rec-box" id="cmp-rec"></div>
    <button class="cmp-btn primary" type="button" id="cmp-rec-send" aria-label="Enviar nota de voz">${icon("send")}</button>
  `;
  const exit = () => {
    stopRecorder();
    if (document.body.contains(box)) bindComposer(backdrop);
  };
  const rec = createRecorder(box.querySelector("#cmp-rec"), 60, { onIdle: exit });
  state.recorder = rec;
  rec.start().then((ok) => {
    if (!ok) exit();
  });
  box.querySelector("#cmp-cancel").addEventListener("click", exit);
  box.querySelector("#cmp-rec-send").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    const blob = await rec.finish();
    if (!blob) return;
    state.recorder = null;
    rec.destroy();
    bindComposer(backdrop);
    vibrate(20);
    sendChatSnap("voice", { blob }, `${icon("mic")}<span>Nota de voz</span>`);
  });
}

function openStreakSheet(opts = {}) {
  localStorage.setItem("np_snaps_seen", String(Date.now()));
  chat.seen = new Set();
  const backdrop = openSheet(`
    <div class="chat-top">
      <div id="streak-live">${streakLiveHtml()}</div>
      <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    </div>
    <div class="chat-body">
      <div class="chat-feed" id="snap-feed"></div>
      <button class="chat-jump hidden" id="chat-jump">${icon("arrowDown")}Mensajes nuevos</button>
    </div>
    <div class="chat-compose">
      <div class="quick-row" id="quick-row">${quickChipsHtml(greetKind())}</div>
      <div class="composer" id="composer"></div>
    </div>
  `);
  backdrop.querySelector(".sheet").classList.add("chat");
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  const feed = backdrop.querySelector("#snap-feed");
  const jump = backdrop.querySelector("#chat-jump");
  renderSnapFeed(feed, true);
  requestAnimationFrame(() => {
    feed.scrollTop = feed.scrollHeight;
  });
  feed.addEventListener("click", (e) => {
    const sb = e.target.closest(".bubble.sticker");
    const svg = sb && sb.querySelector(".stk");
    if (svg) {
      svg.classList.remove("still");
      sb.classList.remove("boop");
      void sb.offsetWidth;
      sb.classList.add("boop");
      vibrate(10);
      clearTimeout(svg._t);
      if (!sb.classList.contains("play")) svg._t = setTimeout(() => svg.classList.add("still"), 6000);
      return;
    }
    const b = e.target.closest("[data-snap]");
    if (b && state.snapsById[b.dataset.snap]) openInstantViewer(b.dataset.snap);
  });
  feed.addEventListener("scroll", () => {
    const stick = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 90;
    feed.dataset.stick = stick ? "1" : "0";
    if (stick) jump.classList.add("hidden");
  }, { passive: true });
  jump.addEventListener("click", () => {
    feed.scrollTo({ top: feed.scrollHeight, behavior: "smooth" });
    jump.classList.add("hidden");
  });
  backdrop.querySelectorAll("#quick-row [data-quick]").forEach((chip) => {
    chip.addEventListener("click", () => {
      if (needsPartner()) return;
      const text = chip.dataset.quick;
      const r = chip.getBoundingClientRect();
      heartBurst(r.left + r.width / 2, r.top, 8);
      sendChatSnap("text", { text }, escapeHtml(text));
    });
  });
  bindComposer(backdrop, opts.prefill || "");
  fitSheetToViewport(backdrop);
  setBadge(document.getElementById("badge-streak"), unreadSnaps());
  if (opts.record) startChatRecording(backdrop);
}

function pickSnapPhoto(source = "camera") {
  if (!state.partnerId) {
    toast("Tu pareja todavía no se une con el código", "link");
    return;
  }
  const old = document.getElementById("input-snap");
  if (old) old.remove();
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  if (source === "camera") input.setAttribute("capture", "environment");
  input.style.display = "none";
  input.id = "input-snap";
  document.body.appendChild(input);
  input.addEventListener("change", () => {
    const f = input.files[0];
    input.remove();
    if (!f) return;
    if (f.type && !f.type.startsWith("image/")) {
      toast("Elige una foto", "alert");
      return;
    }
    openSnapPreview(f, source);
  });
  input.addEventListener("cancel", () => input.remove());
  input.click();
}

function openSnapPreview(file, source = "camera") {
  const url = URL.createObjectURL(file);
  const backdrop = openSheet(`
    <h2>${icon(source === "gallery" ? "image" : "camera")} ${source === "gallery" ? "Foto" : "Instantánea"}</h2>
    <div class="sub">${escapeHtml(partnerLabel(true))} solo podrá verla una vez</div>
    <img class="snap-preview" src="${url}" alt="">
    <div class="field">
      <input id="input-snap-caption" maxlength="120" placeholder="Agrega un texto (opcional)">
    </div>
    <div class="btn-row">
      <button class="big-btn btn-ghost" id="btn-snap-retake">${icon(source === "gallery" ? "image" : "camera")}<span>Otra</span></button>
      <button class="big-btn btn-pink" id="btn-snap-send">${icon("send")}<span>Enviar</span></button>
    </div>
  `);
  backdrop.querySelector("#btn-snap-retake").addEventListener("click", () => {
    URL.revokeObjectURL(url);
    pickSnapPhoto(source);
  });
  backdrop.querySelector("#btn-snap-send").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.innerHTML = spinner();
    try {
      const blob = await compressImage(file, 1280, 0.8);
      const caption = backdrop.querySelector("#input-snap-caption").value.trim();
      const saved = await sendSnap("photo", { blob, text: caption });
      archivePut({ id: saved.id, couple: state.coupleId, blob, caption, created_at: saved.created_at }).catch(() => {});
      URL.revokeObjectURL(url);
      openStreakSheet();
      toast("Instantánea enviada", "send");
    } catch (err) {
      toast(saveErrorText(err, "No se pudo enviar. Intenta de nuevo."), "alert", 5000);
      btn.disabled = false;
      btn.innerHTML = `${icon("send")}<span>Enviar</span>`;
    }
  });
}

async function sendSnap(kind, { blob, text, onSaved, replyTo }) {
  let photoUrl = null;
  let voiceUrl = null;
  if (kind === "voice") voiceUrl = await uploadVoice(blob);
  if (kind === "photo") {
    const path = `${state.coupleId}/snap-${uid()}.jpg`;
    photoUrl = await putFile(path, blob, "image/jpeg");
  }
  const day = localDay();
  const row = {
    couple_id: state.coupleId,
    sender: state.deviceId,
    kind,
    photo_url: photoUrl,
    voice_url: voiceUrl,
    body: text || null,
    day
  };
  if (replyTo) row.reply_to = replyTo;
  let { data: saved, error } = await supabase.from("snaps").insert(row).select().single();
  if (error && replyTo) {
    delete row.reply_to;
    ({ data: saved, error } = await supabase.from("snaps").insert(row).select().single());
  }
  if (error) throw error;
  if (onSaved) onSaved(saved);
  state.snapsById[saved.id] = saved;
  await supabase.from("streak_days").upsert(
    { couple_id: state.coupleId, day, device_id: state.deviceId },
    { onConflict: "couple_id,day,device_id", ignoreDuplicates: true }
  );
  vibrate(30);
  addStreakDay(day, state.deviceId);
  return saved;
}

const INSTANT_TTL = 86400000;
const INSTANT_SECONDS = 7000;
const REACTIONS = [
  { key: "heart", icon: "heart", label: "Me encanta" },
  { key: "flame", icon: "flame", label: "Fuego" },
  { key: "sparkles", icon: "sparkles", label: "Wow" }
];

function reactionIcon(key) {
  const r = REACTIONS.find((x) => x.key === key);
  return r ? icon(r.icon, true) : "";
}

function instantExpired(r) {
  return r.kind === "photo" && !r.viewed_at && Date.now() - new Date(r.created_at).getTime() > INSTANT_TTL;
}

function unseenInstants() {
  return Object.values(state.snapsById)
    .filter((r) => r.kind === "photo" && r.sender !== state.deviceId && !r.viewed_at && r.photo_url && safeUrl(r.photo_url) && !instantExpired(r))
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
}

const SIGN_TTL = 3600;
const signCache = new Map();
let signQueue = null;

function storagePath(url) {
  const idx = url ? url.indexOf("/memories/") : -1;
  if (idx < 0) return null;
  try {
    return decodeURIComponent(url.slice(idx + 10).split("?")[0]);
  } catch (e) {
    return null;
  }
}

function signedNow(url) {
  if (!url || /^(blob|data):/.test(url)) return url || null;
  const path = storagePath(url);
  if (!path) return url;
  const hit = signCache.get(path);
  return hit && hit.exp > Date.now() + 120000 ? hit.url : null;
}

async function flushSign() {
  const q = signQueue;
  signQueue = null;
  const paths = [...q.keys()];
  const found = {};
  try {
    const bucket = supabase.storage.from("memories");
    if (typeof bucket.createSignedUrls === "function") {
      for (let i = 0; i < paths.length; i += 100) {
        const { data } = await bucket.createSignedUrls(paths.slice(i, i + 100), SIGN_TTL);
        (data || []).forEach((d) => {
          const u = d && !d.error && (d.signedUrl || d.signedURL);
          if (u && d.path) found[d.path] = u;
        });
      }
    }
  } catch (e) {}
  q.forEach((entry, path) => {
    const u = found[path];
    if (u) signCache.set(path, { url: u, exp: Date.now() + SIGN_TTL * 1000 });
    entry.resolvers.forEach((r) => r(u || entry.original));
  });
}

function signMedia(url) {
  const now = signedNow(url);
  if (now) return Promise.resolve(now);
  const path = storagePath(url);
  return new Promise((resolve) => {
    if (!signQueue) {
      signQueue = new Map();
      setTimeout(flushSign, 0);
    }
    const entry = signQueue.get(path) || { original: url, resolvers: [] };
    entry.resolvers.push(resolve);
    signQueue.set(path, entry);
  });
}

function hydrateMedia(root) {
  if (!root || root.nodeType !== 1) return;
  const els = root.matches("[data-media]") ? [root] : [];
  root.querySelectorAll("[data-media]").forEach((el) => els.push(el));
  els.forEach((el) => {
    const url = el.getAttribute("data-media");
    el.removeAttribute("data-media");
    if (el.tagName === "VIDEO") guardVideo(el);
    signMedia(url).then((u) => {
      if (el.tagName === "A") el.href = u;
      else el.src = u;
    });
  });
  const posters = root.matches("[data-poster]") ? [root] : [];
  root.querySelectorAll("[data-poster]").forEach((el) => posters.push(el));
  posters.forEach((el) => {
    const url = el.getAttribute("data-poster");
    el.removeAttribute("data-poster");
    signMedia(url).then((u) => { el.poster = u; });
  });
  const voices = root.matches("[data-voice]") ? [root] : [];
  root.querySelectorAll("[data-voice]").forEach((el) => voices.push(el));
  voices.forEach((el) => signMedia(el.dataset.voice));
}

const dlState = { timer: 0, busy: false };

function dlUntil(d) {
  const t = d && d.dl_until ? new Date(d.dl_until).getTime() : 0;
  return t > Date.now() ? t : 0;
}

function canDownload() {
  return !!dlUntil(state.me);
}

function dlForever(t) {
  return t && new Date(t).getFullYear() > 2900;
}

function dlLabel(t) {
  if (!t) return "";
  if (dlForever(t)) return "sin límite de tiempo";
  const d = new Date(t);
  const today = new Date();
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  const hour = d.toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return `hasta hoy a las ${hour}`;
  if (d.toDateString() === tomorrow.toDateString()) return `hasta mañana a las ${hour}`;
  return `hasta el ${d.toLocaleDateString("es-MX", { day: "numeric", month: "long" })} a las ${hour}`;
}

function guardVideo(v, ok = canDownload()) {
  if (ok) {
    v.removeAttribute("controlslist");
    v.removeAttribute("disablepictureinpicture");
  } else {
    v.setAttribute("controlslist", "nodownload noremoteplayback");
    v.setAttribute("disablepictureinpicture", "");
  }
}

function applyMediaGuard() {
  const ok = canDownload();
  document.body.classList.toggle("dl-ok", ok);
  document.querySelectorAll("video").forEach((v) => guardVideo(v, ok));
  clearTimeout(dlState.timer);
  const left = dlUntil(state.me) - Date.now();
  if (left > 0 && left < 2147000000) {
    dlState.timer = setTimeout(() => {
      applyMediaGuard();
      refreshDownloadCard();
    }, left + 500);
  }
}

function pingDownloadPush(deviceId) {
  if (!deviceId) return;
  try {
    fetch(`${cfg.SUPABASE_URL}/functions/v1/send-push`, { method: "POST", mode: "no-cors", keepalive: true, body: JSON.stringify({ type: "download", device: deviceId }) }).catch(() => {});
  } catch (e) {}
}

function dlNotify(prev, row, mine) {
  if (!row) return;
  const who = partnerLabel(true);
  if (!mine) {
    if (row.dl_request_at && (!prev || prev.dl_request_at !== row.dl_request_at)) {
      localStorage.setItem("np_dl_seen", row.dl_request_at);
      toast(`${who} quiere descargar fotos y videos. Toca para responder`, "download", 6000);
      document.getElementById("toast").onclick = () => openDownloadAsk();
      vibrate([40, 60, 40]);
    }
    return;
  }
  if (!prev) return;
  if (dlUntil(row) && !dlUntil(prev)) {
    toast(`${who} aceptó: ya puedes descargar fotos y videos ${dlLabel(row.dl_until)}`, "download", 5200);
    vibrate([40, 60, 40]);
  } else if (row.dl_answer === "no" && prev.dl_answer !== "no") {
    toast(`${who} prefirió no permitir la descarga`, "lock", 4200);
  } else if (row.dl_answer === "revoked" && prev.dl_answer !== "revoked" && dlUntil(prev)) {
    toast(`${who} quitó el permiso de descarga`, "lock", 4200);
  }
}

function pendingAskOnLoad() {
  const p = state.partnerRow;
  if (!p || !p.dl_request_at || localStorage.getItem("np_dl_seen") === p.dl_request_at) return;
  localStorage.setItem("np_dl_seen", p.dl_request_at);
  setTimeout(() => {
    if (document.querySelector(".dl-hero") || !state.partnerRow || !state.partnerRow.dl_request_at) return;
    toast(`${partnerLabel(true)} quiere descargar fotos y videos. Toca para responder`, "download", 6500);
    document.getElementById("toast").onclick = () => openDownloadAsk();
  }, 3800);
}

async function dlAction(name, args, done) {
  if (dlState.busy) return;
  dlState.busy = true;
  const { data, error } = await rpc(name, args || {});
  dlState.busy = false;
  if (error) {
    toast(rpcMissing(error) || String(error.code) === "42703" ? "Falta actualizar la base de datos: corre de nuevo schema.sql en Supabase" : isNetworkError(error) ? "Necesitas conexión para hacer esto" : "No se pudo. Intenta de nuevo", "alert", 4600);
    return false;
  }
  await loadPartner();
  if (done) done(data);
  return true;
}

function answerDownload(allow, hours) {
  return dlAction("answer_download", { p_allow: allow, p_hours: hours }, () => {
    pingDownloadPush(state.partnerId);
    const who = partnerLabel();
    toast(allow ? `Listo: ${who} puede descargar ${hours ? "durante 24 horas" : "sin límite de tiempo"}` : `No le diste permiso a ${who}`, allow ? "download" : "lock", 3800);
  });
}

function openDownloadAsk() {
  const p = state.partnerRow;
  if (!p || !p.dl_request_at) {
    toast("No hay solicitudes de descarga pendientes", "download");
    return;
  }
  const who = partnerLabel(true);
  const backdrop = openSheet(`
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <div class="dl-hero">${icon("download")}</div>
    <h2 class="center">Permiso para descargar</h2>
    <div class="sub center">${escapeHtml(who)} quiere guardar en su teléfono fotos y videos de su mapa. Mientras no aceptes, nadie puede descargarlos desde la app.</div>
    <button class="big-btn btn-pink" id="dl-yes-24">${icon("clock")}<span>Permitir por 24 horas</span></button>
    <button class="big-btn btn-ghost" id="dl-yes-all">${icon("checkCircle")}<span>Permitir siempre</span></button>
    <button class="big-btn btn-ghost btn-danger" id="dl-no">${icon("x")}<span>No permitir</span></button>
    <div class="dl-foot">Puedes quitar el permiso cuando quieras en Ajustes, sección Privacidad.</div>
  `);
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  const go = (allow, hours) => async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    b.innerHTML = spinner();
    const ok = await answerDownload(allow, hours);
    if (ok) closeSheet();
    else {
      b.disabled = false;
      openDownloadAsk();
    }
  };
  backdrop.querySelector("#dl-yes-24").addEventListener("click", go(true, 24));
  backdrop.querySelector("#dl-yes-all").addEventListener("click", go(true, 0));
  backdrop.querySelector("#dl-no").addEventListener("click", go(false, 0));
}

function downloadCardHtml() {
  const me = state.me || {};
  const p = state.partnerRow;
  const who = partnerLabel();
  const Who = partnerLabel(true);
  const parts = [];
  if (p && p.dl_request_at) {
    parts.push(`<div class="dl-card ask">
      <div class="dl-top">${icon("download")}<div><strong>${escapeHtml(Who)} quiere descargar fotos y videos</strong><span>Decide si le das permiso</span></div></div>
      <button class="big-btn btn-pink" data-dl="ask">${icon("checkCircle")}<span>Responder</span></button>
    </div>`);
  } else if (p && dlUntil(p)) {
    parts.push(`<div class="dl-card">
      <div class="dl-top">${icon("checkCircle")}<div><strong>${escapeHtml(Who)} puede descargar</strong><span>Permiso ${escapeHtml(dlLabel(p.dl_until))}</span></div></div>
      <button class="big-btn btn-ghost btn-danger" data-dl="revoke">${icon("lock")}<span>Quitar permiso</span></button>
    </div>`);
  }
  if (dlUntil(me)) {
    parts.push(`<div class="dl-card ok">
      <div class="dl-top">${icon("download")}<div><strong>Puedes descargar fotos y videos</strong><span>Permiso ${escapeHtml(dlLabel(me.dl_until))}</span><span>Abre una foto o un video y toca el botón de descarga</span></div></div>
      <button class="big-btn btn-ghost" data-dl="stop">${icon("lock")}<span>Dejar de descargar</span></button>
    </div>`);
  } else if (me.dl_request_at) {
    parts.push(`<div class="dl-card wait">
      <div class="dl-top">${icon("clock")}<div><strong>Esperando a que ${escapeHtml(who)} acepte</strong><span>Le llegó un aviso para que te dé permiso</span></div></div>
      <button class="big-btn btn-ghost" data-dl="cancel">${icon("x")}<span>Cancelar solicitud</span></button>
    </div>`);
  } else {
    const denied = me.dl_answer === "no" && me.dl_answer_at && Date.now() - new Date(me.dl_answer_at).getTime() < 86400000;
    parts.push(`<div class="dl-card">
      <div class="dl-top">${icon("lock")}<div><strong>Fotos y videos protegidos</strong><span>Nadie puede guardarlos ni descargarlos desde la app. Para descargar, ${escapeHtml(who)} tiene que estar de acuerdo.${denied ? ` La última vez prefirió no permitirlo.` : ""}</span></div></div>
      <button class="big-btn btn-ghost" data-dl="request"${state.partnerId ? "" : " disabled"}>${icon("download")}<span>${state.partnerId ? "Pedir permiso para descargar" : "Primero se tiene que unir tu pareja"}</span></button>
    </div>`);
  }
  return `<div class="dl-wrap" id="dl-wrap">${parts.join("")}</div>`;
}

function bindDownloadCard(root) {
  root.querySelectorAll("[data-dl]").forEach((b) => b.addEventListener("click", async () => {
    const k = b.dataset.dl;
    if (k === "ask") {
      openDownloadAsk();
      return;
    }
    b.disabled = true;
    b.innerHTML = spinner();
    if (k === "request") {
      await dlAction("request_download", {}, () => {
        pingDownloadPush(state.deviceId);
        toast(`Listo: le avisamos a ${partnerLabel()} para que te dé permiso`, "download", 3800);
      });
    } else if (k === "cancel" || k === "stop") {
      await dlAction("cancel_download", {}, () => toast(k === "stop" ? "Listo, las fotos vuelven a estar protegidas" : "Solicitud cancelada", "lock"));
    } else if (k === "revoke") {
      await dlAction("revoke_download", {}, () => toast(`Listo: ${partnerLabel()} ya no puede descargar`, "lock"));
    }
    refreshDownloadCard();
  }));
}

function refreshDownloadCard() {
  const wrap = document.getElementById("dl-wrap");
  if (!wrap) return;
  const tmp = document.createElement("div");
  tmp.innerHTML = downloadCardHtml();
  const next = tmp.firstElementChild;
  wrap.replaceWith(next);
  bindDownloadCard(next);
}

async function downloadMedia(url, base = "nuestro-mapa") {
  if (!canDownload()) {
    toast(`Para descargar necesitas permiso de ${partnerLabel()}. Pídelo en Ajustes, sección Privacidad`, "lock", 4600);
    return;
  }
  try {
    const signed = await signMedia(url);
    const res = await fetch(signed);
    if (!res.ok) throw new Error("http");
    const blob = await res.blob();
    const sub = (blob.type.split("/")[1] || "jpg").split(";")[0];
    const ext = sub === "jpeg" ? "jpg" : sub === "quicktime" ? "mov" : sub;
    const file = new File([blob], `${base}-${new Date().toISOString().slice(0, 10)}-${Math.random().toString(36).slice(2, 6)}.${ext}`, { type: blob.type || "application/octet-stream" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return;
      } catch (e) {
        if (e && e.name === "AbortError") return;
      }
    }
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 5000);
    toast("Guardado en tus descargas", "download");
  } catch (e) {
    toast("No se pudo descargar. Revisa tu conexión", "alert");
  }
}

document.addEventListener("contextmenu", (e) => {
  if (canDownload()) return;
  const t = e.target;
  if (t && t.closest && t.closest("img, video, .photo-pick, .detail-photo-wrap, .g-item, .alb-photo, .lb-stage")) e.preventDefault();
});

document.addEventListener("dragstart", (e) => {
  if (canDownload()) return;
  const t = e.target;
  if (t && (t.tagName === "IMG" || t.tagName === "VIDEO")) e.preventDefault();
});

document.addEventListener("visibilitychange", () => {
  const hide = document.visibilityState === "hidden" && !canDownload();
  document.body.classList.toggle("media-veil", hide);
  if (hide) document.querySelectorAll("video").forEach((v) => { try { v.pause(); } catch (e) {} });
});

window.addEventListener("pagehide", () => {
  if (!canDownload()) document.body.classList.add("media-veil");
});

window.addEventListener("pageshow", () => {
  if (document.visibilityState === "visible") document.body.classList.remove("media-veil");
});

document.addEventListener("click", (e) => {
  if (e.target.closest && e.target.closest("#btn-free-space")) openSpaceManager();
});

new MutationObserver((muts) => {
  muts.forEach((m) => m.addedNodes.forEach(hydrateMedia));
}).observe(document.body, { childList: true, subtree: true });

async function removeStoredPhoto(url) {
  const idx = url ? url.indexOf("/memories/") : -1;
  if (idx < 0) return;
  try {
    await supabase.storage.from("memories").remove([decodeURIComponent(url.slice(idx + 10).split("?")[0])]);
    scheduleQuota();
  } catch (e) {}
}

async function purgeExpiredInstants() {
  const expired = Object.values(state.snapsById).filter((r) => instantExpired(r) && r.photo_url);
  for (const r of expired) {
    const url = r.photo_url;
    state.snapsById[r.id] = { ...r, photo_url: null };
    await supabase.from("snaps").update({ photo_url: null }).eq("id", r.id);
    removeStoredPhoto(url);
  }
  if (expired.length) refreshStreakUi();
}

function updateInstantStack() {
  const btn = document.getElementById("instant-stack");
  if (!btn) return;
  const list = unseenInstants();
  btn.classList.toggle("hidden", !state.coupleId);
  btn.classList.toggle("has", list.length > 0);
  setBadge(btn.querySelector(".badge"), list.length);
  const thumb = btn.querySelector(".thumb");
  const url = list.length ? list[list.length - 1].photo_url : "";
  if (thumb.dataset.url !== url) {
    thumb.dataset.url = url;
    thumb.style.backgroundImage = "";
    if (url) {
      signMedia(url).then((u) => {
        if (thumb.dataset.url === url) thumb.style.backgroundImage = `url("${u.replace(/"/g, "%22")}")`;
      });
    }
  }
  btn.setAttribute("aria-label", list.length ? `Ver ${list.length} ${list.length === 1 ? "instantánea" : "instantáneas"}` : "Tomar instantánea");
}

const cam = { stream: null, facing: "user", el: null };

function stopCamera() {
  if (cam.stream) cam.stream.getTracks().forEach((t) => t.stop());
  cam.stream = null;
}

function closeInstantCamera() {
  stopCamera();
  if (!cam.el) return;
  const el = cam.el;
  cam.el = null;
  el.classList.add("closing");
  setTimeout(() => el.remove(), 250);
}

async function startCameraStream(el) {
  const video = el.querySelector("video");
  const msg = el.querySelector("#ic-msg");
  stopCamera();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: cam.facing, width: { ideal: 1920 }, height: { ideal: 1920 } }, audio: false });
    if (cam.el !== el) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    cam.stream = stream;
    video.srcObject = stream;
    el.classList.toggle("front", cam.facing === "user");
    msg.classList.add("hidden");
    await video.play().catch(() => {});
  } catch (e) {
    if (cam.el !== el) return;
    msg.classList.remove("hidden");
    msg.innerHTML = `<div>${icon("camera")}Permite el acceso a la cámara para tomar instantáneas.<button class="big-btn btn-pink" type="button" id="ic-system">${icon("camera")}<span>Usar la cámara del celular</span></button></div>`;
    msg.querySelector("#ic-system").addEventListener("click", () => {
      closeInstantCamera();
      pickSnapPhoto("camera");
    });
  }
}

function captureFrame(video, mirror) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const target = video.clientWidth / Math.max(1, video.clientHeight);
  let sw = vw;
  let sh = vh;
  if (vw / vh > target) sw = vh * target;
  else sh = vw / target;
  const sx = (vw - sw) / 2;
  const sy = (vh - sh) / 2;
  const scale = Math.min(1, 1440 / Math.max(sw, sh));
  const c = document.createElement("canvas");
  c.width = Math.round(sw * scale);
  c.height = Math.round(sh * scale);
  const ctx = c.getContext("2d");
  if (mirror) {
    ctx.translate(c.width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return new Promise((resolve) => c.toBlob(resolve, "image/jpeg", 0.82));
}

function openInstantCamera(opts = {}) {
  if (needsPartner()) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    pickSnapPhoto("camera");
    return;
  }
  closeInstantCamera();
  const el = document.createElement("div");
  el.className = "ic-cam front";
  el.innerHTML = `
    <video playsinline muted autoplay></video>
    <div class="ic-msg hidden" id="ic-msg"></div>
    <div class="ic-top">
      <button class="ic-round" type="button" id="ic-close" aria-label="Cerrar">${icon("x")}</button>
      <div class="ic-title">Instantánea<small>${opts.replyTo ? "Respuesta para" : "Para"} ${escapeHtml(partnerLabel())}</small></div>
      <button class="ic-round" type="button" id="ic-archive" aria-label="Tus instantáneas">${icon("history")}</button>
    </div>
    <div class="ic-bottom">
      <input class="ic-caption" id="ic-caption" maxlength="120" placeholder="Escribe algo antes de tomarla" enterkeyhint="done" autocomplete="off">
      <div class="ic-controls">
        <span></span>
        <button class="ic-shutter" type="button" id="ic-shot" aria-label="Tomar y enviar"></button>
        <button class="ic-round" type="button" id="ic-flip" aria-label="Cambiar cámara">${icon("rotate")}</button>
      </div>
      <div class="ic-hint">Se envía al tomarla y desaparece cuando la ve</div>
    </div>
  `;
  document.body.appendChild(el);
  cam.el = el;
  const video = el.querySelector("video");
  const caption = el.querySelector("#ic-caption");
  startCameraStream(el);
  el.querySelector("#ic-close").addEventListener("click", closeInstantCamera);
  el.querySelector("#ic-archive").addEventListener("click", () => {
    closeInstantCamera();
    openInstantArchive();
  });
  el.querySelector("#ic-flip").addEventListener("click", () => {
    cam.facing = cam.facing === "user" ? "environment" : "user";
    startCameraStream(el);
  });
  caption.addEventListener("keydown", (e) => {
    if (e.key === "Enter") caption.blur();
  });
  el.querySelector("#ic-shot").addEventListener("click", async (e) => {
    if (!cam.stream || !video.videoWidth) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    const flash = document.createElement("div");
    flash.className = "ic-flash";
    el.appendChild(flash);
    vibrate(25);
    const blob = await captureFrame(video, cam.facing === "user");
    if (!blob) {
      btn.disabled = false;
      toast("No se pudo tomar la foto", "alert");
      return;
    }
    const text = caption.value.trim();
    closeInstantCamera();
    queueInstant(blob, text, opts.replyTo);
  });
}

function flyToStack(url) {
  const target = document.getElementById("instant-stack");
  const r = target && !target.classList.contains("hidden") ? target.getBoundingClientRect() : { left: innerWidth / 2 - 27, top: innerHeight - 140, width: 54, height: 62 };
  const img = document.createElement("img");
  img.className = "ic-fly";
  img.src = url;
  document.body.appendChild(img);
  const sc = r.height / innerHeight;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    img.style.transform = `translate(${r.left + r.width / 2 - (innerWidth * sc) / 2}px, ${r.top}px) scale(${sc})`;
    img.style.opacity = "0.15";
    img.style.borderRadius = "60px";
  }));
  setTimeout(() => img.remove(), 820);
}

function queueInstant(blob, caption, replyTo) {
  const url = URL.createObjectURL(blob);
  flyToStack(url);
  document.querySelectorAll(".ic-undo").forEach((b) => b.remove());
  const bar = document.createElement("div");
  bar.className = "ic-undo";
  bar.innerHTML = `<img src="${url}" alt=""><div class="txt">Instantánea enviada<small>Para ${escapeHtml(partnerLabel())}</small></div><button type="button">Deshacer</button><i class="bar"></i>`;
  document.body.appendChild(bar);
  const hide = () => {
    bar.classList.add("closing");
    setTimeout(() => bar.remove(), 250);
  };
  const timer = setTimeout(async () => {
    hide();
    try {
      const saved = await sendSnap("photo", { blob, text: caption, replyTo });
      archivePut({ id: saved.id, couple: state.coupleId, blob, caption, created_at: saved.created_at }).catch(() => {});
    } catch (e) {
      toast(saveErrorText(e, "No se pudo enviar tu instantánea"), "alert", 5000);
    }
    URL.revokeObjectURL(url);
  }, 4000);
  bar.querySelector("button").addEventListener("click", () => {
    clearTimeout(timer);
    hide();
    URL.revokeObjectURL(url);
    toast("Instantánea cancelada", "x");
  });
}

async function markInstantViewed(id) {
  const cur = state.snapsById[id];
  if (!cur || cur.viewed_at) return;
  const viewedAt = new Date().toISOString();
  const url = cur.photo_url;
  state.snapsById[id] = { ...cur, viewed_at: viewedAt, photo_url: null };
  refreshStreakUi();
  await supabase.from("snaps").update({ viewed_at: viewedAt, photo_url: null }).eq("id", id);
  removeStoredPhoto(url);
}

async function reactToInstant(id, key) {
  const cur = state.snapsById[id];
  if (cur) state.snapsById[id] = { ...cur, reaction: key };
  vibrate([20, 30, 20]);
  const { error } = await supabase.from("snaps").update({ reaction: key }).eq("id", id);
  if (error) toast("No se pudo enviar tu reacción", "alert");
  else refreshStreakUi();
}

function openInstantViewer(startId) {
  let list = unseenInstants();
  if (startId) {
    const i = list.findIndex((r) => r.id === startId);
    if (i > 0) list = list.slice(i);
  }
  if (!list.length) {
    toast("No hay instantáneas por ver", "camera");
    return;
  }
  document.querySelectorAll(".snap-viewer").forEach((x) => x.remove());
  const v = document.createElement("div");
  v.className = "snap-viewer";
  v.innerHTML = `
    <div class="sv-bars">${list.map(() => "<span><i></i></span>").join("")}</div>
    <div class="sv-head"><div class="av">${icon("heart", true)}</div><div class="who">${escapeHtml(partnerLabel(true))}<small></small></div><button class="ic-round sv-close" type="button" aria-label="Cerrar">${icon("x")}</button></div>
    <img alt="">
    <div class="sv-caption hidden"></div>
    <div class="sv-reply">
      <input maxlength="280" placeholder="Responder..." enterkeyhint="send" autocomplete="off">
      ${REACTIONS.map((r) => `<button class="sv-react" type="button" data-react="${r.key}" aria-label="${r.label}">${icon(r.icon, true)}</button>`).join("")}
      <button class="sv-react cam" type="button" aria-label="Responder con instantánea">${icon("camera")}</button>
      <button class="sv-react send" type="button" aria-label="Enviar respuesta">${icon("send")}</button>
    </div>
  `;
  document.body.appendChild(v);
  const img = v.querySelector("img");
  const bars = [...v.querySelectorAll(".sv-bars span")];
  const cap = v.querySelector(".sv-caption");
  const when = v.querySelector(".who small");
  const reply = v.querySelector(".sv-reply");
  const input = reply.querySelector("input");
  let idx = -1;
  let shown = -1;
  let timer = null;
  let startedAt = 0;
  let remaining = INSTANT_SECONDS;
  let paused = false;
  let done = false;
  let pressAt = 0;
  const close = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    document.removeEventListener("keydown", onKey);
    v.classList.add("closing");
    setTimeout(() => v.remove(), 250);
  };
  const schedule = (ms) => {
    clearTimeout(timer);
    startedAt = Date.now();
    remaining = ms;
    timer = setTimeout(next, ms);
  };
  const pause = () => {
    if (paused || done || shown !== idx) return;
    paused = true;
    v.classList.add("paused");
    clearTimeout(timer);
    remaining -= Date.now() - startedAt;
  };
  const resume = () => {
    if (!paused || done) return;
    paused = false;
    v.classList.remove("paused");
    schedule(Math.max(800, remaining));
  };
  const paintReactions = () => {
    const cur = state.snapsById[list[idx].id];
    reply.querySelectorAll("[data-react]").forEach((b) => b.classList.toggle("on", !!cur && cur.reaction === b.dataset.react));
  };
  function show(i) {
    idx = i;
    const row = list[i];
    bars.forEach((b, j) => {
      b.classList.toggle("done", j < i);
      b.classList.remove("on");
    });
    when.textContent = relativeTime(row.created_at);
    cap.textContent = row.body || "";
    cap.classList.toggle("hidden", !row.body);
    paintReactions();
    const go = () => {
      if (done || idx !== i || shown === i) return;
      shown = i;
      void bars[i].offsetWidth;
      bars[i].classList.add("on");
      paused = false;
      v.classList.remove("paused");
      schedule(INSTANT_SECONDS);
      markInstantViewed(row.id);
      if (list[i + 1]) signMedia(list[i + 1].photo_url).then((u) => { new Image().src = u; });
      if (document.activeElement === input) pause();
    };
    img.onload = go;
    img.onerror = () => {
      if (idx !== i) return;
      markInstantViewed(row.id);
      next();
    };
    signMedia(row.photo_url).then((u) => {
      if (done || idx !== i) return;
      img.src = u;
      if (img.complete && img.naturalWidth) go();
    });
  }
  function next() {
    if (done) return;
    if (idx + 1 < list.length) show(idx + 1);
    else close();
  }
  const sendReply = async () => {
    const text = input.value.trim();
    if (!text) return;
    const row = list[idx];
    input.value = "";
    reply.classList.remove("typing");
    input.blur();
    try {
      await sendSnap("text", { text, replyTo: row.id });
      toast("Respuesta enviada", "send");
    } catch (e) {
      toast("No se pudo enviar tu respuesta", "alert");
    }
  };
  function onKey(e) {
    if (e.key === "Escape") close();
    else if (e.key === "ArrowRight" && document.activeElement !== input) next();
  }
  document.addEventListener("keydown", onKey);
  v.querySelector(".sv-close").addEventListener("click", close);
  v.addEventListener("pointerdown", (e) => {
    if (e.target.closest(".sv-reply, .sv-head")) return;
    pressAt = Date.now();
    pause();
  });
  v.addEventListener("pointerup", (e) => {
    if (e.target.closest(".sv-reply, .sv-head")) return;
    if (document.activeElement !== input) resume();
  });
  v.addEventListener("click", (e) => {
    if (e.target.closest(".sv-reply, .sv-head")) return;
    if (document.activeElement === input) {
      input.blur();
      return;
    }
    if (Date.now() - pressAt > 350) return;
    next();
  });
  input.addEventListener("focus", pause);
  input.addEventListener("blur", () => setTimeout(() => {
    if (document.activeElement !== input && !reply.classList.contains("typing")) resume();
  }, 50));
  input.addEventListener("input", () => reply.classList.toggle("typing", !!input.value.trim()));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      sendReply();
    }
  });
  reply.querySelector(".send").addEventListener("pointerdown", (e) => e.preventDefault());
  reply.querySelector(".send").addEventListener("click", () => {
    sendReply().then(resume);
  });
  reply.querySelectorAll("[data-react]").forEach((b) => {
    b.addEventListener("click", () => {
      const key = b.dataset.react;
      const burst = document.createElement("div");
      burst.className = "sv-burst";
      burst.innerHTML = reactionIcon(key);
      v.appendChild(burst);
      setTimeout(() => burst.remove(), 950);
      reactToInstant(list[idx].id, key).then(paintReactions);
      reply.querySelectorAll("[data-react]").forEach((x) => x.classList.toggle("on", x === b));
    });
  });
  reply.querySelector(".cam").addEventListener("click", () => {
    const id = list[idx].id;
    close();
    openInstantCamera({ replyTo: id });
  });
  show(0);
}

const ARCHIVE_DB = "np-instants";
let archiveDbP = null;

function archiveDb() {
  if (!window.indexedDB) return Promise.reject(new Error("indexedDB"));
  if (!archiveDbP) {
    archiveDbP = new Promise((resolve, reject) => {
      const req = indexedDB.open(ARCHIVE_DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore("items", { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    archiveDbP.catch(() => { archiveDbP = null; });
  }
  return archiveDbP;
}

function archiveTx(mode, fn) {
  return archiveDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction("items", mode);
    const req = fn(tx.objectStore("items"));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error);
  }));
}

function archivePut(item) {
  return archiveTx("readwrite", (st) => st.put(item));
}

function archiveDelete(id) {
  return archiveTx("readwrite", (st) => st.delete(id));
}

async function archiveList() {
  const all = (await archiveTx("readonly", (st) => st.getAll())) || [];
  const cutoff = Date.now() - 365 * 86400000;
  const keep = [];
  all.forEach((it) => {
    if (new Date(it.created_at).getTime() < cutoff) archiveDelete(it.id).catch(() => {});
    else if (it.couple === state.coupleId) keep.push(it);
  });
  return keep.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

function archiveUrl(it) {
  const u = URL.createObjectURL(it.blob);
  state.archiveUrls.push(u);
  return u;
}

function releaseArchiveUrls() {
  (state.archiveUrls || []).forEach((u) => URL.revokeObjectURL(u));
  state.archiveUrls = [];
}

function archiveBadge(it) {
  const row = state.snapsById[it.id];
  if (!row) return "";
  if (row.viewed_at) return row.reaction ? `<span class="st rx">${reactionIcon(row.reaction)}Vista</span>` : `<span class="st">${icon("eye")}Vista</span>`;
  if (instantExpired(row)) return `<span class="st">${icon("clock")}Expiró</span>`;
  return `<span class="st">${icon("send")}Sin abrir</span>`;
}

async function openInstantArchive() {
  let items = [];
  try {
    items = await archiveList();
  } catch (e) {}
  releaseArchiveUrls();
  const urls = new Map(items.map((it) => [it.id, archiveUrl(it)]));
  const groups = [];
  items.forEach((it) => {
    const label = new Date(it.created_at).toLocaleDateString("es-MX", { month: "long", year: "numeric" });
    const g = groups[groups.length - 1];
    if (g && g.label === label) g.items.push(it);
    else groups.push({ label, items: [it] });
  });
  const recap = items.length >= 2 ? `
    <button class="recap-card" id="btn-recap" type="button">
      <div class="stk">${items.slice(0, 2).map((it) => `<img src="${urls.get(it.id)}" alt="">`).join("")}</div>
      <div><div class="ttl">Ver recap</div><div class="txt">${Math.min(items.length, 30)} instantáneas en un mini video</div></div>
      <span class="go">${icon("play")}</span>
    </button>` : "";
  const body = items.length
    ? groups.map((g) => `<div class="gallery-month">${escapeHtml(g.label)}</div><div class="arch-grid">${g.items.map((it, i) => `<button class="arch-item" type="button" data-arch="${it.id}" style="animation-delay:${Math.min(i, 12) * 0.04}s"><img src="${urls.get(it.id)}" alt="" loading="lazy">${archiveBadge(it)}</button>`).join("")}</div>`).join("")
    : `<div class="chat-empty">${icon("camera")}<strong>Aún no tomas instantáneas</strong>Las que envíes se guardan aquí, solo para ti, durante un año.</div><button class="big-btn btn-pink" id="btn-arch-new" type="button">${icon("camera")}<span>Tomar una</span></button>`;
  const backdrop = openSheet(`
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <h2>${icon("camera")} Instantáneas</h2>
    <div class="sub">${icon("lock")} Solo tú ves este archivo · se guarda un año en este celular</div>
    ${recap}
    ${body}
  `);
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  const newBtn = backdrop.querySelector("#btn-arch-new");
  if (newBtn) newBtn.addEventListener("click", () => {
    closeSheet();
    openInstantCamera();
  });
  const recapBtn = backdrop.querySelector("#btn-recap");
  if (recapBtn) recapBtn.addEventListener("click", () => openRecap(items.slice(0, 30).reverse()));
  backdrop.querySelectorAll("[data-arch]").forEach((b) => {
    b.addEventListener("click", () => {
      const it = items.find((x) => x.id === b.dataset.arch);
      if (it) openArchiveItem(it, urls.get(it.id));
    });
  });
}

function openArchiveItem(it, src) {
  const row = state.snapsById[it.id];
  const canUndo = !!row && !row.viewed_at && !instantExpired(row);
  let status = "Enviada";
  let statusIcon = "send";
  if (row && row.viewed_at) {
    status = `${partnerLabel(true)} la vio`;
    statusIcon = "eye";
  } else if (row && instantExpired(row)) {
    status = "Expiró sin que la abriera";
    statusIcon = "clock";
  } else if (row) {
    status = `${partnerLabel(true)} todavía no la abre`;
  }
  const backdrop = openSheet(`
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <h2>${icon("camera")} Instantánea</h2>
    <div class="sub">${escapeHtml(formatLongDate(it.created_at))}</div>
    <img class="snap-preview contain" src="${src}" alt="">
    ${it.caption ? `<div class="arch-caption">${escapeHtml(it.caption)}</div>` : ""}
    <div class="arch-status">${icon(statusIcon)}<span>${escapeHtml(status)}</span>${row && row.reaction ? `<span class="rx" style="color:var(--coral-pink);display:inline-flex;">${reactionIcon(row.reaction)}</span>` : ""}</div>
    <div class="btn-row">
      <button class="big-btn btn-ghost" id="btn-arch-back" type="button">${icon("history")}<span>Archivo</span></button>
      ${canUndo
        ? `<button class="big-btn btn-pink" id="btn-arch-undo" type="button">${icon("x")}<span>Deshacer envío</span></button>`
        : `<button class="big-btn btn-ghost" id="btn-arch-del" type="button">${icon("trash")}<span>Borrar</span></button>`}
    </div>
  `);
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  backdrop.querySelector("#btn-arch-back").addEventListener("click", openInstantArchive);
  const undo = backdrop.querySelector("#btn-arch-undo");
  if (undo) undo.addEventListener("click", async () => {
    undo.disabled = true;
    undo.innerHTML = spinner();
    const cur = state.snapsById[it.id];
    const { error } = await supabase.from("snaps").delete().eq("id", it.id);
    if (error) {
      toast("No se pudo deshacer el envío", "alert");
      undo.disabled = false;
      undo.innerHTML = `${icon("x")}<span>Deshacer envío</span>`;
      return;
    }
    if (cur && cur.photo_url) removeStoredPhoto(cur.photo_url);
    delete state.snapsById[it.id];
    await archiveDelete(it.id).catch(() => {});
    refreshStreakUi();
    toast("Envío deshecho", "x");
    openInstantArchive();
  });
  const del = backdrop.querySelector("#btn-arch-del");
  if (del) del.addEventListener("click", async () => {
    await archiveDelete(it.id).catch(() => {});
    toast("Borrada de tu archivo", "trash");
    openInstantArchive();
  });
}

function openRecap(items) {
  if (!items.length) return;
  closeSheet();
  const el = document.createElement("div");
  el.className = "recap";
  const urls = items.map((it) => URL.createObjectURL(it.blob));
  const fmt = (iso) => new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
  const first = fmt(items[0].created_at);
  const last = fmt(items[items.length - 1].created_at);
  el.innerHTML = `
    <div class="sv-bars">${items.map(() => "<span><i></i></span>").join("")}</div>
    <button class="ic-round rc-close" type="button" aria-label="Cerrar">${icon("x")}</button>
    ${items.map((it, i) => `<div class="rc-slide${i % 2 ? " alt" : ""}"><img src="${urls[i]}" alt=""><div class="when">${escapeHtml(fmt(it.created_at))}</div>${it.caption ? `<div class="cap">${escapeHtml(it.caption)}</div>` : ""}</div>`).join("")}
    <div class="rc-title"><small>Recap</small><strong>${escapeHtml(first === last ? first : `${first} – ${last}`)}</strong><span>${items.length} instantáneas para ${escapeHtml(partnerLabel())}</span></div>
  `;
  document.body.appendChild(el);
  const slides = [...el.querySelectorAll(".rc-slide")];
  const bars = [...el.querySelectorAll(".sv-bars span")];
  let i = -1;
  let timer = null;
  let done = false;
  const close = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    el.classList.add("closing");
    setTimeout(() => {
      el.remove();
      urls.forEach((u) => URL.revokeObjectURL(u));
    }, 300);
  };
  const step = () => {
    if (done) return;
    i += 1;
    if (i >= slides.length) {
      close();
      return;
    }
    slides.forEach((s, j) => s.classList.toggle("on", j === i));
    bars.forEach((b, j) => {
      b.classList.toggle("done", j < i);
      b.classList.toggle("on", j === i);
    });
    timer = setTimeout(step, 3000);
  };
  el.querySelector(".rc-close").addEventListener("click", (e) => {
    e.stopPropagation();
    close();
  });
  el.addEventListener("click", () => {
    if (i < 0) return;
    clearTimeout(timer);
    step();
  });
  setTimeout(() => {
    el.querySelector(".rc-title").classList.add("out");
    step();
  }, 1900);
}

document.getElementById("instant-stack").addEventListener("click", () => {
  if (needsPartner()) return;
  if (unseenInstants().length) openInstantViewer();
  else openInstantCamera();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && cam.el) closeInstantCamera();
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden && cam.el) closeInstantCamera();
});

document.getElementById("btn-streak").addEventListener("click", () => openStreakSheet());

const DATE_PRESETS = [
  { key: "dinner", icon: "utensils", label: "Cena" },
  { key: "coffee", icon: "coffee", label: "Café" },
  { key: "movie", icon: "film", label: "Cine" },
  { key: "walk", icon: "tree", label: "Paseo" },
  { key: "shopping", icon: "bag", label: "De compras" },
  { key: "custom", icon: "sparkles", label: "Otra" }
];

function dateIcon(row) {
  const preset = DATE_PRESETS.find((p) => p.key === row.icon);
  return preset ? preset.icon : "calendarHeart";
}

function isPast(row) {
  return new Date(row.starts_at).getTime() < Date.now();
}

function addDateMarker(row) {
  state.datesById[row.id] = row;
  const key = "d_" + row.id;
  if (state.markers[key]) state.markers[key].remove();
  state.markers[key] = pinMarker(row, "date", isPast(row) ? "mk-date mk-date-past" : "mk-date", "calendarHeart", () => openDateDetail(state.datesById[row.id]));
  updateBadge();
  scheduleRefresh();
}

function removeDateMarker(id) {
  const marker = state.markers["d_" + id];
  if (marker) marker.remove();
  delete state.markers["d_" + id];
  delete state.datesById[id];
  updateBadge();
  scheduleRefresh();
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function localDateValue(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function openDateForm(latlng) {
  const catPreset = { food: "dinner", cafe: "coffee", sweet: "coffee", bar: "dinner", fun: "movie", park: "walk", culture: "walk", mall: "shopping", shop: "shopping", market: "shopping" };
  let selected = catPreset[latlng.catKey] || "dinner";
  const now = new Date();
  const defaultDay = new Date(now.getTime() + (now.getHours() >= 18 ? 86400000 : 0));
  const backdrop = openSheet(`
    <h2>${icon("calendarHeart")} Agendar una cita</h2>
    <div class="sub" id="date-place">${placeSub(latlng, "Ubicando el lugar...")}</div>
    <div class="chip-row" id="date-chips">
      ${DATE_PRESETS.map((p) => `<button class="chip ${p.key === selected ? "active" : ""}" data-key="${p.key}">${icon(p.icon)}${p.label}</button>`).join("")}
    </div>
    <div class="field" id="date-custom-field" style="display:none;">
      <label>¿Qué van a hacer?</label>
      <input id="input-date-title" placeholder="Ej: Ver el atardecer">
    </div>
    <div class="field-row">
      <div class="field">
        <label>Día</label>
        <input type="date" id="input-date-day" value="${localDateValue(defaultDay)}" min="${localDateValue(now)}">
      </div>
      <div class="field">
        <label>Hora</label>
        <input type="time" id="input-date-time" value="20:00">
      </div>
    </div>
    <div class="field">
      <label>Mensaje (opcional)</label>
      <textarea id="input-date-note" placeholder="Ej: Ponte guapo, yo invito"></textarea>
    </div>
    ${pinGiftFieldHtml()}
    <button class="big-btn btn-primary" id="btn-save-date">${icon("calendarHeart")}<span>Agendar cita</span></button>
  `);

  const pinGift = bindPinGift(backdrop);
  const placePromise = placeNameFor(latlng);
  placePromise.then((name) => {
    const el = backdrop.querySelector("#date-place span");
    if (el) el.textContent = name || "Ubicación elegida en el mapa";
  });

  backdrop.querySelectorAll("#date-chips .chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      selected = chip.dataset.key;
      backdrop.querySelectorAll("#date-chips .chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      backdrop.querySelector("#date-custom-field").style.display = selected === "custom" ? "block" : "none";
    });
  });

  backdrop.querySelector("#btn-save-date").addEventListener("click", async (e) => {
    let title;
    if (selected === "custom") {
      title = backdrop.querySelector("#input-date-title").value.trim();
      if (!title) {
        toast("Escribe qué van a hacer", "alert");
        return;
      }
    } else {
      title = DATE_PRESETS.find((p) => p.key === selected).label;
    }
    const day = backdrop.querySelector("#input-date-day").value;
    const time = backdrop.querySelector("#input-date-time").value;
    if (!day || !time) {
      toast("Elige el día y la hora", "alert");
      return;
    }
    const startsAt = new Date(`${day}T${time}`);
    if (isNaN(startsAt.getTime()) || startsAt.getTime() < Date.now() - 60000) {
      toast("Elige una fecha que todavía no pase", "alert");
      return;
    }
    const note = backdrop.querySelector("#input-date-note").value.trim();
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.innerHTML = spinner();
    try {
      const placeName = await placePromise;
      const { data: saved, error } = await insertPinned("dates", {
        couple_id: state.coupleId,
        created_by: state.deviceId,
        lat: latlng.lat,
        lng: latlng.lng,
        place_name: placeName,
        title,
        icon: selected,
        cat: latlng.catKey || null,
        note: note || null,
        starts_at: startsAt.toISOString(),
        status: "pending",
        ...(pinGift() ? { gift: pinGift() } : {})
      });
      if (error) throw error;
      addDateMarker(saved);
      closeSheet();
      toast(state.partnerId ? "Cita agendada, le avisamos a tu pareja" : "Cita agendada", "calendarHeart");
      const pt = screenPoint(saved.lat, saved.lng);
      heartBurst(pt.x, pt.y - 20, 16);
      vibrate(40);
    } catch (err) {
      toast("No se pudo agendar la cita.", "alert");
      btn.disabled = false;
      btn.innerHTML = `${icon("calendarHeart")}<span>Agendar cita</span>`;
    }
  });
}

function icsStamp(d) {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function icsEscape(str) {
  return String(str || "").replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
}

function calendarDetails(row) {
  const start = new Date(row.starts_at);
  const end = new Date(start.getTime() + 2 * 3600000);
  const summary = `${row.title} · Nuestro Mapa`;
  const description = (row.note ? row.note + "\n" : "") + mapsUrl(row.lat, row.lng);
  return { start, end, summary, description, location: row.place_name || `${row.lat}, ${row.lng}` };
}

function googleCalendarUrl(row) {
  const c = calendarDetails(row);
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: c.summary,
    dates: `${icsStamp(c.start)}/${icsStamp(c.end)}`,
    details: c.description,
    location: c.location
  });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

function downloadIcs(row) {
  const c = calendarDetails(row);
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Nuestro Mapa//ES",
    "BEGIN:VEVENT",
    `UID:${row.id}@nuestro-mapa`,
    `DTSTAMP:${icsStamp(new Date())}`,
    `DTSTART:${icsStamp(c.start)}`,
    `DTEND:${icsStamp(c.end)}`,
    `SUMMARY:${icsEscape(c.summary)}`,
    `DESCRIPTION:${icsEscape(c.description)}`,
    `LOCATION:${icsEscape(c.location)}`,
    `GEO:${row.lat};${row.lng}`,
    "BEGIN:VALARM",
    "TRIGGER:-PT1H",
    "ACTION:DISPLAY",
    `DESCRIPTION:${icsEscape(row.title)}`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR"
  ].join("\r\n");
  const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "cita.ics";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function dateStatusPill(row) {
  const mine = row.created_by === state.deviceId;
  if (isPast(row)) return `<div class="place-pill">${icon("heart")}Esta cita ya pasó</div>`;
  if (row.status === "accepted") return `<div class="place-pill ok">${icon("checkCircle")}Confirmada por los dos</div>`;
  if (row.status === "declined") return `<div class="place-pill no">${icon("xCircle")}${mine ? "Tu pareja no puede ir" : "Dijiste que no puedes"}</div>`;
  return `<div class="place-pill">${icon("clock")}${mine ? "Esperando respuesta de tu pareja" : "Tu pareja te invitó"}</div>`;
}

function dateStatusLabel(row) {
  const mine = row.created_by === state.deviceId;
  if (isPast(row)) return "Ya pasó";
  if (row.status === "accepted") return "Confirmada";
  if (row.status === "declined") return "No se puede";
  return mine ? "Esperando respuesta" : "Te invitó";
}

function openDateDetail(row) {
  const mine = row.created_by === state.deviceId;
  const past = isPast(row);
  const dist = state.myLatLng ? " · a " + formatDistance(distanceMeters(state.myLatLng, row)) : "";
  let html = `
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <div class="meta-line">${row.place_name ? escapeHtml(row.place_name) : "Lugar en el mapa"}${dist}</div>
    <h2>${icon(dateIcon(row))} ${escapeHtml(row.title)}</h2>
    <div class="date-hero">
      ${dateBlock(row.starts_at)}
      <div>
        <div class="when">${escapeHtml(formatLongDate(row.starts_at))}</div>
        <div class="countdown">${icon("clock")}${escapeHtml(relativeTime(row.starts_at))}</div>
      </div>
    </div>
    ${row.note ? `<p class="love-note">“${escapeHtml(row.note)}”</p>` : ""}
    ${dateStatusPill(row)}
    ${pinGiftBadgeHtml(row)}
  `;
  if (!mine && !past && row.status === "pending") {
    html += `
      <div class="btn-row" style="margin-bottom:10px;">
        <button class="big-btn btn-ghost" id="btn-decline-date">${icon("xCircle")}<span>No puedo</span></button>
        <button class="big-btn btn-primary" id="btn-accept-date">${icon("heart")}<span>Acepto</span></button>
      </div>
    `;
  }
  if (past) {
    html += `<button class="big-btn btn-pink" id="btn-date-memory" style="margin-top:0; margin-bottom:10px;">${icon("camera")}<span>Dejar un recuerdo de esta cita</span></button>`;
  } else {
    html += `
      <div class="btn-row" style="margin-bottom:10px;">
        <button class="big-btn btn-ghost" id="btn-gcal">${icon("calendar")}<span>Google</span></button>
        <button class="big-btn btn-ghost" id="btn-ics">${icon("download")}<span>Calendario</span></button>
      </div>
    `;
  }
  html += `
    <div class="btn-row">
      <button class="big-btn btn-ghost" id="btn-date-route">${icon("route")}<span>Ver ruta</span></button>
      <button class="big-btn btn-ghost" id="btn-date-nav">${icon("navigate")}<span>Navegar</span></button>
    </div>
  `;
  if (mine || past) {
    html += `<button class="big-btn btn-ghost btn-danger" id="btn-delete-date">${icon("trash")}<span>${past ? "Quitar del mapa" : "Cancelar cita"}</span></button>`;
  }

  const backdrop = openSheet(html);
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  bindPinGiftBadge(backdrop, "date", row, (r) => openDateDetail(state.datesById[r.id] || r));
  backdrop.querySelector("#btn-date-nav").addEventListener("click", () => window.open(mapsUrl(row.lat, row.lng), "_blank"));
  backdrop.querySelector("#btn-date-route").addEventListener("click", () => {
    closeSheet();
    drawRoute(row);
  });

  const gcal = backdrop.querySelector("#btn-gcal");
  if (gcal) gcal.addEventListener("click", () => window.open(googleCalendarUrl(row), "_blank"));
  const ics = backdrop.querySelector("#btn-ics");
  if (ics) ics.addEventListener("click", () => downloadIcs(row));

  const memBtn = backdrop.querySelector("#btn-date-memory");
  if (memBtn) memBtn.addEventListener("click", () => openMemoryForm({ lat: row.lat, lng: row.lng, name: row.place_name }));

  const respond = async (status, btn) => {
    btn.disabled = true;
    btn.innerHTML = spinner();
    const { error } = await supabase.from("dates").update({ status }).eq("id", row.id);
    if (error) {
      toast("No se pudo responder", "alert");
      openDateDetail(row);
      return;
    }
    const updated = { ...row, status };
    addDateMarker(updated);
    if (status === "accepted") {
      toast("¡Cita confirmada!", "calendarHeart");
      confetti();
      vibrate([50, 40, 50]);
    } else {
      toast("Le avisamos a tu pareja", "calendar");
    }
    openDateDetail(updated);
  };
  const accept = backdrop.querySelector("#btn-accept-date");
  if (accept) accept.addEventListener("click", () => respond("accepted", accept));
  const decline = backdrop.querySelector("#btn-decline-date");
  if (decline) decline.addEventListener("click", () => respond("declined", decline));

  const del = backdrop.querySelector("#btn-delete-date");
  if (del) {
    del.addEventListener("click", () => {
      openSheet(`
        <h2>${past ? "¿Quitar esta cita del mapa?" : "¿Cancelar esta cita?"}</h2>
        <div class="sub">Se eliminará para los dos.</div>
        <div class="btn-row">
          <button class="big-btn btn-ghost" id="btn-keep-date">No, mantener</button>
          <button class="big-btn btn-primary" id="btn-confirm-delete-date">Sí, quitar</button>
        </div>
      `);
      document.getElementById("btn-keep-date").addEventListener("click", () => openDateDetail(row));
      document.getElementById("btn-confirm-delete-date").addEventListener("click", async () => {
        await supabase.from("dates").delete().eq("id", row.id);
        removeDateMarker(row.id);
        closeSheet();
        toast(past ? "Cita quitada del mapa" : "Cita cancelada", "trash");
      });
    });
  }
}

document.getElementById("btn-dates").addEventListener("click", () => {
  const all = Object.values(state.datesById);
  const upcoming = all.filter((d) => !isPast(d)).sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
  const past = all.filter(isPast).sort((a, b) => new Date(b.starts_at) - new Date(a.starts_at));
  const row = (d) => `
    <button class="choice-card date-row" data-id="${d.id}">
      ${dateBlock(d.starts_at, true)}
      <div>
        <div class="label">${escapeHtml(d.title)}</div>
        <div class="desc">${escapeHtml(new Date(d.starts_at).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" }))} · ${dateStatusLabel(d)}${d.place_name ? " · " + escapeHtml(d.place_name) : ""}</div>
      </div>
    </button>
  `;
  const body = all.length
    ? `${upcoming.length ? `<div class="list-title">Próximas</div><div class="choice-row">${upcoming.map(row).join("")}</div>` : ""}
       ${past.length ? `<div class="list-title${upcoming.length ? " spaced" : ""}">Pasadas</div><div class="choice-row">${past.map(row).join("")}</div>` : ""}`
    : `<div class="sub">Todavía no tienen citas. Toca un lugar del mapa y elige Agendar una cita.</div>`;
  const backdrop = openSheet(`
    <h2>${icon("calendarHeart")} Citas</h2>
    <div class="sub">Sus planes juntos</div>
    <button class="choice-card" id="btn-open-roulette" style="width:100%; margin-bottom:18px;">
      <div class="ico-box alt">${icon("dice")}</div>
      <div>
        <div class="label">Ruleta de cita</div>
        <div class="desc">¿No saben a dónde ir? Que decida la suerte</div>
      </div>
    </button>
    ${body}
  `);
  backdrop.querySelector("#btn-open-roulette").addEventListener("click", openRoulette);
  backdrop.querySelectorAll(".date-row").forEach((el) => {
    el.addEventListener("click", () => {
      const d = state.datesById[el.dataset.id];
      state.map.flyTo({ center: [d.lng, d.lat], zoom: 16, duration: 1400, essential: true });
      openDateDetail(d);
    });
  });
});

document.getElementById("btn-missions").addEventListener("click", () => {
  const list = Object.values(state.missionsById).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  const rows = list.length
    ? list.map((m) => {
        const mine = m.assigned_to === state.deviceId;
        const done = m.status === "completed";
        const review = m.status === "review";
        const toConfirm = review && m.requested_by === state.deviceId && !mine;
        const statusLabel = done ? "Completada" : toConfirm ? "Confírmala" : review ? "Esperando confirmación" : mine ? "Para ti" : "Esperando";
        const boxCls = done ? "done" : toConfirm || (mine && !review) ? "alt" : "dim";
        return `
          <button class="choice-card mission-row" data-id="${m.id}">
            <div class="ico-box ${boxCls}">${icon(missionIcon(m))}</div>
            <div>
              <div class="label">${escapeHtml(m.title)}</div>
              <div class="desc">${statusLabel}${m.place_name ? " · " + escapeHtml(m.place_name) : ""}</div>
            </div>
          </button>
        `;
      }).join("")
    : `<div class="sub">Todavía no hay misiones. Toca el mapa y crea una.</div>`;

  const backdrop = openSheet(`
    <h2>${icon("target")} Misiones</h2>
    <div class="sub">Todo lo que se han pedido</div>
    <div class="choice-row">${rows}</div>
  `);
  backdrop.querySelectorAll(".mission-row").forEach((el) => {
    el.addEventListener("click", () => {
      const m = state.missionsById[el.dataset.id];
      state.map.flyTo({ center: [m.lng, m.lat], zoom: 16, duration: 1400, essential: true });
      openMissionDetail(m);
    });
  });
});

document.getElementById("btn-hub").addEventListener("click", () => openHub());
document.getElementById("explore-pill").addEventListener("click", () => openHub());

function reminderRow(field, iconName, title, hint, fallback) {
  const value = state.me && state.me[field];
  return `
    <div class="settings-row">
      <div class="label">${icon(iconName)}<div>${title}<span class="hint">${hint}</span></div></div>
      <div class="right">
        <input type="time" id="time-${field}" value="${escapeHtml(value || fallback)}" ${value ? "" : "disabled"}>
        <div class="toggle ${value ? "on" : ""}" id="toggle-${field}"><div class="knob"></div></div>
      </div>
    </div>
  `;
}

function openSettings() {
  const code = localStorage.getItem(LS.code) || "—";
  const name = localStorage.getItem(LS.name) || "";
  const pushEnabled = "Notification" in window && Notification.permission === "granted";
  const backdrop = openSheet(`
    <h2>${icon("sliders")} Ajustes</h2>
    <div class="settings-row">
      <div class="label">${icon("hash")}Código de pareja</div>
      <div class="value" style="font-family:'Bebas Neue',sans-serif; font-size:22px; letter-spacing:0.15em; color:var(--yellow);">${escapeHtml(code)}</div>
    </div>
    <div class="settings-row">
      <div class="label">${icon("heart")}Tu pareja</div>
      <div class="value">${state.partnerName ? escapeHtml(state.partnerName) : (state.partnerId ? "Vinculada" : "Aún no se une")}</div>
    </div>
    <div class="settings-row">
      <div class="label">${icon("bell")}Notificaciones push</div>
      <div class="toggle ${pushEnabled ? "on" : ""}" id="toggle-push"><div class="knob"></div></div>
    </div>
    <div class="settings-group">Mapa</div>
    <div class="settings-row">
      <div class="label">${icon("compass")}<div>Mapa por descubrir<span class="hint">Juárez a oscuras hasta que lo exploren · para los dos</span></div></div>
      <div class="toggle ${state.couple && state.couple.explore_mode ? "on" : ""}" id="toggle-explore"><div class="knob"></div></div>
    </div>
    <div class="settings-row">
      <div class="label">${icon("people")}<div>Compartir mi ubicación<span class="hint">${escapeHtml(partnerLabel(true))} te ve en el mapa mientras tienes la app abierta</span></div></div>
      <div class="toggle ${loc.sharing ? "on" : ""}" id="toggle-loc"><div class="knob"></div></div>
    </div>
    <div class="settings-group">Recordatorios</div>
    ${reminderRow("morning_at", "sun", "Buenos días", "Para mandarle algo al despertar", "08:00")}
    ${reminderRow("night_at", "moon", "Buenas noches", "Y para no perder la racha", "22:30")}
    <div id="privacy-slot"></div>
    ${spaceCardHtml() || '<div id="space-slot"></div>'}
    <div class="field" style="margin-top:18px;">
      <label>Tu nombre</label>
      <input id="settings-name" value="${escapeHtml(name)}" placeholder="Tu nombre">
    </div>
    <button class="big-btn btn-primary" id="btn-save-name">${icon("user")}<span>Guardar nombre</span></button>
    <div class="danger-zone">
      <button class="big-btn btn-unlink" id="btn-unlink">${icon("unlink")}<span>Desvincular pareja</span></button>
      <div class="hint">Cierra el mapa compartido en los dos teléfonos</div>
    </div>
  `);

  backdrop.querySelector("#btn-unlink").addEventListener("click", () => openUnlinkConfirm());
  loadQuota();
  mountPrivacy(backdrop);

  const locToggle = backdrop.querySelector("#toggle-loc");
  locToggle.addEventListener("click", async () => {
    if (locToggle.dataset.busy) return;
    locToggle.dataset.busy = "1";
    const on = !loc.sharing;
    locToggle.classList.toggle("on", on);
    const ok = await setSharing(on);
    delete locToggle.dataset.busy;
    if (!ok) locToggle.classList.toggle("on", !on);
  });

  const exToggle = backdrop.querySelector("#toggle-explore");
  exToggle.addEventListener("click", async () => {
    if (!state.couple || !("explore_mode" in state.couple)) {
      toast("Falta actualizar la base de datos para usar este modo", "alert", 3600);
      return;
    }
    const on = !exToggle.classList.contains("on");
    exToggle.classList.toggle("on", on);
    const ok = await setExploreMode(on);
    if (!ok) exToggle.classList.toggle("on", !on);
  });

  ["morning_at", "night_at"].forEach((field) => {
    const toggle = backdrop.querySelector("#toggle-" + field);
    const input = backdrop.querySelector("#time-" + field);
    toggle.addEventListener("click", async () => {
      const on = !toggle.classList.contains("on");
      if (on && !("Notification" in window && Notification.permission === "granted")) {
        await enablePush();
        if (!("Notification" in window && Notification.permission === "granted")) return;
        backdrop.querySelector("#toggle-push").classList.add("on");
      }
      toggle.classList.toggle("on", on);
      input.disabled = !on;
      const ok = await saveReminder(field, on ? input.value || (field === "morning_at" ? "08:00" : "22:30") : null);
      if (!ok) {
        toggle.classList.toggle("on", !on);
        input.disabled = on;
        return;
      }
      if (on) toast(field === "morning_at" ? `Te recordaremos a las ${formatHour(input.value)} dar los buenos días` : `Te recordaremos a las ${formatHour(input.value)} dar las buenas noches`, field === "morning_at" ? "sun" : "moon", 3600);
    });
    input.addEventListener("change", async () => {
      if (!toggle.classList.contains("on") || !input.value) return;
      if (await saveReminder(field, input.value)) toast(`Recordatorio a las ${formatHour(input.value)}`, field === "morning_at" ? "sun" : "moon");
    });
  });

  backdrop.querySelector("#toggle-push").addEventListener("click", async () => {
    await enablePush();
    if ("Notification" in window && Notification.permission === "granted") {
      backdrop.querySelector("#toggle-push").classList.add("on");
    }
  });

  backdrop.querySelector("#btn-save-name").addEventListener("click", async () => {
    const newName = backdrop.querySelector("#settings-name").value.trim();
    localStorage.setItem(LS.name, newName);
    await supabase.from("devices").update({ name: newName || null }).eq("id", state.deviceId);
    document.getElementById("brand-sub").textContent = newName ? `Hola, ${newName}` : "Mapa compartido";
    toast("Nombre guardado", "user");
  });
}

function formatHour(hhmm) {
  const [h, m] = String(hhmm || "00:00").split(":").map(Number);
  return new Date(2000, 0, 1, h, m || 0).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });
}

document.getElementById("fab-add").addEventListener("click", () => {
  const c = state.map.getCenter();
  openPlaceSheet(state.myLatLng || { lat: c.lat, lng: c.lng });
});

const JUAREZ_GRID = {"w": -106.64, "s": 31.48, "dlat": 0.0036, "dlng": 0.0042, "cols": 105, "rows": 95, "count": 2556, "b64": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAHAAAAAAAAQAMAAAAADAAAAAAAAAADAAAAAAAAAAAAAAAAAgAAAAAAAAAAAAAAAAMAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAfAAAAAAAAAAAAAAAAfAAAAAAAEAAAAAAAAHgAAAAAAHAAAAAAAABwAAAAAACACAAANAAAQAAAAAAAABAAAHwAAMAAAAAAAAAwAADgAACAAwAAAABBQQAA7A8A4gIAAAAABoMAAPgfAPgFAAAAAASfAQDz/wDwBwAAAAAAJAQAdf8B4AMAAAAAACAIAED/B8ADAAAAAAAAJAAA/A+AHwAAAAAAAHAAIJ0/AB4AAAAAAABgAIAffgAGAAAAAAAAwACAf/wABgAAAACIAOABAP/+AwwAAAAAgIHBB4D//w8MAAAAAACA+w8AP/8fHAAAAAAAAOEfAD/+fzwAAAAAADDA/wD///89AAAAAGBCkP8B////fwAAAADAzAD/D/////8AAAAAAA4D/x//////AAAAAEAeBvwf/////wMAAACAOR7AP/////8HAAAwHnk+AH/+////AwAAcD7//xj//////wcAADDL//8P//////8PAAAABv//H/7/////HwAAAAR+/j/+/////z8AAAAA+JwV+P////8/AAAAAPABIOD/////fwAAAADgAwDg//////8AAAAA4A8AoP/H//9/AAAAAIAfAGD8j///PwAAAABAPwAAxH////8AAAAAwH4AAIj/////AQAAAAAQAACQ/////wEAAAAAAAAA+P////8CAAAAAAAAAPn/////AwAAAAAAAADj/////wcAAAAAAAAA4P////8HAAAAAAAAAOD/////DwAAAAAAAADg/////w8AAAAAAAAAwP////8fAAAAAAAAAML/////HwAAAAAAAACI/////z8AAAAAAAAAgP////9/AAAAAAAAAAD8////fwAAAAAAAAAA+P////8AAAAAAAAAAMj/////AAAAAAAAAACc/////wAAAAAAAAAAqP////8AAAAAAAAAAIj/////AAAAAAAAAAD4/////wAAAAAAAAAC/f////8AAAAAAAAAAP//////AAAAAAAAAAD+/////wEAAAAAAAAA/P////8DAAAAAAAAAP7/////BwAAAAAAABD4/////wcAAAAAAAAS/v////8HAAAAAAAAAPz/////AwAAAAAAAADw/////wMAAAAAAAAA4P////8BAAAAAAAAAED8v///AQAAAAAAAAAA8T/4/wAAAAAAAAAAAOIf4B8AAAAAAAAAAAD8H8APAAAAAAAAAAA4+B8ADgAAAAAAAAAA8P8/AAAAAAAAAAAAAOD/PwAAAAAAAAAAAADA/z0AAAAAAAAAAAAAwP8gAAAAAAAAAAAAAMB5AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="};
const JUAREZ_CENTER = { lat: 31.69, lng: -106.44 };
const FOG_R = 600;
const fog = { canvas: null, ctx: null, on: false, points: [], known: null, anim: new Map(), cleared: true };
let gridBits = null;

function initFog() {
  const c = document.createElement("canvas");
  c.id = "fog-canvas";
  state.map.getCanvas().after(c);
  fog.canvas = c;
  fog.ctx = c.getContext("2d");
  state.map.on("render", drawFog);
  state.map.on("resize", drawFog);
}

function drawFog() {
  const map = state.map;
  const c = fog.canvas;
  if (!c || !map) return;
  const ctx = fog.ctx;
  if (!fog.on) {
    if (!fog.cleared) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      fog.cleared = true;
    }
    return;
  }
  const w = map.getCanvas().clientWidth;
  const h = map.getCanvas().clientHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    c.style.width = w + "px";
    c.style.height = h + "px";
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, c.width, c.height);
  fog.cleared = false;
  const k = Math.max(0, Math.min(1, (map.getZoom() - 8.5) / 2));
  if (k <= 0) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  const veil = ctx.createLinearGradient(0, 0, 0, h);
  veil.addColorStop(0, `rgba(10, 4, 24, ${0.88 * k})`);
  veil.addColorStop(1, `rgba(24, 8, 44, ${0.84 * k})`);
  ctx.fillStyle = veil;
  ctx.fillRect(0, 0, w, h);
  const now = performance.now();
  const rings = [];
  let animating = false;
  ctx.globalCompositeOperation = "destination-out";
  for (const p of fog.points) {
    let grow = 1;
    const started = fog.anim.get(p.id);
    if (started !== undefined) {
      const t = Math.min(1, (now - started) / 1800);
      grow = 1 - Math.pow(1 - t, 3);
      if (t < 1) {
        animating = true;
        rings.push({ p, t });
      } else {
        fog.anim.delete(p.id);
      }
    }
    const a = map.project([p.lng, p.lat]);
    const dLng = FOG_R / (111320 * Math.cos((p.lat * Math.PI) / 180));
    const b = map.project([p.lng + dLng, p.lat]);
    const r = Math.hypot(b.x - a.x, b.y - a.y) * grow;
    if (r < 1 || a.x < -r || a.y < -r || a.x > w + r || a.y > h + r) continue;
    const g = ctx.createRadialGradient(a.x, a.y, r * 0.3, a.x, a.y, r);
    g.addColorStop(0, "rgba(0, 0, 0, 1)");
    g.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(a.x, a.y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = "source-over";
  rings.forEach(({ p, t }) => {
    const a = map.project([p.lng, p.lat]);
    const dLng = FOG_R / (111320 * Math.cos((p.lat * Math.PI) / 180));
    const b = map.project([p.lng + dLng, p.lat]);
    const r = Math.hypot(b.x - a.x, b.y - a.y) * (0.4 + t * 0.75);
    ctx.strokeStyle = `rgba(255, 180, 88, ${0.85 * (1 - t)})`;
    ctx.lineWidth = 3 + 6 * (1 - t);
    ctx.beginPath();
    ctx.arc(a.x, a.y, r, 0, Math.PI * 2);
    ctx.stroke();
  });
  if (animating) map.triggerRepaint();
}

function decodeGrid() {
  if (gridBits) return gridBits;
  const bin = atob(JUAREZ_GRID.b64);
  gridBits = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) gridBits[i] = bin.charCodeAt(i);
  return gridBits;
}

function visitedPoints() {
  const pts = [];
  Object.values(state.memoriesById).forEach((m) => pts.push({ id: "m_" + m.id, lat: m.lat, lng: m.lng }));
  Object.values(state.datesById).forEach((d) => {
    if (isPast(d) && d.status !== "declined") pts.push({ id: "d_" + d.id, lat: d.lat, lng: d.lng });
  });
  Object.values(state.wishesById).forEach((w) => {
    if (w.done_at) pts.push({ id: "w_" + w.id, lat: w.lat, lng: w.lng });
  });
  return pts;
}

function explorePercent(points) {
  const g = JUAREZ_GRID;
  const bits = decodeGrid();
  const found = new Set();
  const reach = FOG_R * 0.85;
  const rLat = reach / 111320;
  points.forEach((p) => {
    const rLng = reach / (111320 * Math.cos((p.lat * Math.PI) / 180));
    const c0 = Math.max(0, Math.floor((p.lng - rLng - g.w) / g.dlng));
    const c1 = Math.min(g.cols - 1, Math.floor((p.lng + rLng - g.w) / g.dlng));
    const r0 = Math.max(0, Math.floor((p.lat - rLat - g.s) / g.dlat));
    const r1 = Math.min(g.rows - 1, Math.floor((p.lat + rLat - g.s) / g.dlat));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const i = r * g.cols + c;
        if (!(bits[i >> 3] & (1 << (i & 7)))) continue;
        const center = { lat: g.s + (r + 0.5) * g.dlat, lng: g.w + (c + 0.5) * g.dlng };
        if (distanceMeters(p, center) <= reach) found.add(i);
      }
    }
  });
  return { cells: found.size, pct: (found.size / g.count) * 100, km2: found.size * (g.dlat * 111.32) * (g.dlng * 111.32 * Math.cos((31.7 * Math.PI) / 180)) };
}

function formatPct(pct) {
  if (pct <= 0) return "0%";
  if (pct < 10) return (Math.round(pct * 10) / 10).toFixed(1) + "%";
  return Math.round(pct) + "%";
}

function ringOffset(pct, length) {
  const shown = pct > 0 ? Math.max(3, Math.min(100, pct)) : 0;
  return length * (1 - shown / 100);
}

function updateExplorePill(prevPct) {
  const pill = document.getElementById("explore-pill");
  pill.classList.toggle("hidden", !fog.on);
  if (!state.explore) return;
  const pct = state.explore.pct;
  document.getElementById("explore-pill-pct").textContent = formatPct(pct);
  document.getElementById("explore-pill-ring").style.strokeDashoffset = ringOffset(pct, 94.25);
  if (fog.on && prevPct !== null && prevPct !== undefined && formatPct(pct) !== formatPct(prevPct) && pct > prevPct) {
    pill.classList.remove("grow");
    void pill.offsetWidth;
    pill.classList.add("grow");
    setTimeout(() => toast(`Iluminaron un lugar nuevo · Juárez ${formatPct(pct)} explorado`, "compass", 3800), 900);
  }
}

function refreshVisited() {
  const pts = visitedPoints();
  if (state.loaded && fog.known) {
    const now = performance.now();
    pts.forEach((p) => {
      if (!fog.known.has(p.id)) fog.anim.set(p.id, now);
    });
  }
  fog.known = new Set(pts.map((p) => p.id));
  fog.points = pts;
  const prev = state.explore ? state.explore.pct : null;
  state.explore = explorePercent(pts);
  updateExplorePill(state.loaded ? prev : null);
  if (state.map) state.map.triggerRepaint();
}

const LEVEL_XP = { place: 25, day: 10, week: 30, mission: 15 };
const LEVEL_MISSIONS_PER_DAY = 3;
const LEVEL_PLACE_RADIUS = 150;
const HEART_COST = [20, 30, 45, 70, 100, 140, 190, 260, 350, 450];
const LEVEL_TITLES = ["Recién conocidos", "Primeras citas", "Inseparables", "Cómplices", "Aventureros", "Almas gemelas", "Exploradores de Juárez", "Equipo imparable", "Amor de película", "Leyendas del amor"];
const LEVEL_KEY = "np_level_v2";

function levelTitle(level) {
  return LEVEL_TITLES[Math.min(level, LEVEL_TITLES.length) - 1];
}

function heartSize(level) {
  if (level <= HEART_COST.length) return HEART_COST[level - 1];
  return HEART_COST[HEART_COST.length - 1] + 100 * (level - HEART_COST.length);
}

function levelStats() {
  const centers = [];
  visitedPoints().forEach((p) => {
    const pt = { lat: Number(p.lat), lng: Number(p.lng) };
    if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) return;
    if (!centers.some((c) => distanceMeters(c, pt) < LEVEL_PLACE_RADIUS)) centers.push(pt);
  });
  const fullDays = [];
  if (state.streak && state.streakDays) state.streakDays.forEach((_, day) => { if (state.streak.full(day)) fullDays.push(day); });
  fullDays.sort();
  let weeks = 0;
  let run = 0;
  fullDays.forEach((day, i) => {
    run = i > 0 && shiftDay(fullDays[i - 1], 1) === day ? run + 1 : 1;
    if (run % 7 === 0) weeks += 1;
  });
  const perDay = new Map();
  let missionsRaw = 0;
  Object.values(state.missionsById).forEach((m) => {
    if (m.status !== "completed") return;
    missionsRaw += 1;
    const key = localDay(new Date(m.completed_at || m.created_at || Date.now()));
    perDay.set(key, (perDay.get(key) || 0) + 1);
  });
  let missions = 0;
  perDay.forEach((n) => { missions += Math.min(LEVEL_MISSIONS_PER_DAY, n); });
  return { places: centers.length, days: fullDays.length, weeks, missions, missionsRaw };
}

function coupleLevel() {
  const stats = levelStats();
  const xp = stats.places * LEVEL_XP.place + stats.days * LEVEL_XP.day + stats.weeks * LEVEL_XP.week + stats.missions * LEVEL_XP.mission;
  let level = 1;
  let rest = xp;
  while (rest >= heartSize(level) * 5) {
    rest -= heartSize(level) * 5;
    level += 1;
  }
  const size = heartSize(level);
  const hearts = rest / size;
  return { xp, level, rest, size, hearts, full: Math.floor(hearts), need: size * 5 - rest, title: levelTitle(level), stats };
}

const HEART_PATH = "M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z";

function star4(x, y, r) {
  const k = r * 0.2;
  return `M${x} ${y - r}Q${x + k} ${y - k} ${x + r} ${y}Q${x + k} ${y + k} ${x} ${y + r}Q${x - k} ${y + k} ${x - r} ${y}Q${x - k} ${y - k} ${x} ${y - r}Z`;
}

function raysPath(n, r, w) {
  const pt = (a) => `${(12 + Math.cos(a) * r).toFixed(2)} ${(12 + Math.sin(a) * r).toFixed(2)}`;
  return Array.from({ length: n }, (_, i) => {
    const a = (i * 2 * Math.PI) / n;
    return `M12 12L${pt(a - w)}L${pt(a + w)}Z`;
  }).join("");
}

const HX_GLOSS = '<ellipse cx="7.4" cy="7.3" rx="2.7" ry="1.6" transform="rotate(-32 7.4 7.3)" fill="#fff" opacity=".42"/>';
const HX_SHINE = '<g clip-path="url(#lvClip)"><g transform="skewX(-22)"><rect class="hx-shine" x="-8" y="0" width="3.6" height="26" fill="#fff" opacity=".5"/></g></g>';
const HX_HALO = '<circle cx="12" cy="12" r="18" fill="none"/>';
const WING = '<path d="M3.4 10.2C.6 6.8-4.6 6.4-8.6 3.6c.4 3.4 2.6 5.8 5.2 6.8-2.3.3-3.9 1.5-4.8 3 2.7.8 5.6.4 7.8-1.1-1.1 1.5-1.5 3.2-1.3 4.6 2.6-1.1 4.4-3.3 5.1-6.7Z" fill="#fff8ec"/><path d="M1.8 11.2c-1.7-.4-4-.2-5.8.7M1.2 9.3C-.9 8.3-3.6 7.9-6 8.2" stroke="#ffc07a" stroke-width=".55" fill="none" stroke-linecap="round"/>';

const HEART_TYPES = [
  {
    name: "Corazón brote",
    glow: "#ff8fab",
    stops: ["#ffd6e2", "#ff8fab"],
    core: HX_GLOSS,
    back: '<g class="hx-sway"><path d="M12 5.4V.6" stroke="#7ed957" stroke-width="1.2" stroke-linecap="round" fill="none"/><path d="M12 2.6C10.6.2 8.1-.3 6.5.5c.9 2.3 3.4 3.1 5.5 2.1Z" fill="#7ed957"/><path d="M12 1.4c1-2.5 3.6-3.2 5.3-2.4-.8 2.2-3.3 3.2-5.3 2.4Z" fill="#a8ee6e"/></g>',
    front: ""
  },
  {
    name: "Corazón chispa",
    glow: "#f36a78",
    stops: ["#ffb27a", "#f3506e"],
    core: HX_GLOSS,
    back: "",
    front: `${HX_SHINE}<path class="hx-tw" d="${star4(21, 2.6, 2.4)}" fill="#fff"/><path class="hx-tw d2" d="${star4(2.6, 17.4, 1.7)}" fill="#ffe08a"/><path class="hx-tw d3" d="${star4(23.6, 15, 1.2)}" fill="#fff"/>`
  },
  {
    name: "Corazón doble",
    glow: "#b56cff",
    stops: ["#ebb8ff", "#9b4dff"],
    core: `<path d="${HEART_PATH}" transform="translate(12 12.4) scale(.52) translate(-12 -12)" fill="none" stroke="#fff" stroke-opacity=".75" stroke-width="2.6"/>${HX_GLOSS}`,
    back: "",
    front: `<g transform="translate(16.6 -5.4) scale(.42)"><path class="hx-bob" d="${HEART_PATH}" fill="#ffc2e4" stroke="#fff" stroke-width="1.6"/></g>`
  },
  {
    name: "Corazón candado",
    glow: "#ff5fb7",
    stops: ["#ff8fd0", "#c2188f"],
    core: `<path d="M12 8.5a2.1 2.1 0 0 0-1.15 3.86l-.6 3.24h3.5l-.6-3.24A2.1 2.1 0 0 0 12 8.5Z" fill="#4a0b3f" opacity=".55"/>${HX_GLOSS}`,
    back: '<path d="M8.2 5V2.6a3.8 3.8 0 0 1 7.6 0V5" fill="none" stroke="#ffd36b" stroke-width="1.9" stroke-linecap="round"/>',
    front: `<path class="hx-tw" d="${star4(20.6, 3.4, 1.8)}" fill="#fff"/>`
  },
  {
    name: "Corazón alado",
    glow: "#ffa94d",
    stops: ["#ffe38f", "#ff8a3d"],
    core: HX_GLOSS,
    back: `<g class="hx-wing">${WING}</g><g transform="translate(24 0) scale(-1 1)"><g class="hx-wing">${WING}</g></g>`,
    front: ""
  },
  {
    name: "Corazón de cristal",
    glow: "#9c8bff",
    stops: ["#9af5ff", "#8a7dff", "#e07bff"],
    core: '<path d="M2.1 8.3h19.8M7.2 8.3 12 21.2M16.8 8.3 12 21.2M12 5.1v3.2M7.5 3l-.3 5.3M16.5 3l.3 5.3M7.5 3 12 8.3l4.5-5.3M2.1 8.3 12 21.2l9.9-12.9" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width=".55" stroke-linejoin="round"/><path d="M7.5 3 2.1 8.3h5.1Z" fill="#fff" opacity=".28"/>',
    back: `<g class="hx-spin">${HX_HALO}<circle cx="12" cy="12" r="15" fill="none" stroke="#a8f4ff" stroke-opacity=".55" stroke-width=".6" stroke-dasharray="1 2.6"/></g>`,
    front: `${HX_SHINE}<path class="hx-tw" d="${star4(22, 4, 2)}" fill="#e6fbff"/><path class="hx-tw d2" d="${star4(1.6, 4.6, 1.4)}" fill="#fff"/>`
  },
  {
    name: "Corazón brújula",
    glow: "#2fd6a8",
    stops: ["#8af7d4", "#159a80"],
    core: `<path d="${star4(12, 11.6, 4.6)}" fill="#fff" opacity=".92"/><path d="M12 7v4.6h-1.2Z" fill="#ff7a6b"/><circle cx="12" cy="11.6" r=".9" fill="#159a80"/>${HX_GLOSS}`,
    back: `<g class="hx-spin slow">${HX_HALO}<circle cx="12" cy="12" r="15.2" fill="none" stroke="#8af7d4" stroke-opacity=".6" stroke-width=".7"/><circle cx="12" cy="12" r="13.6" fill="none" stroke="#8af7d4" stroke-opacity=".45" stroke-width="1.4" stroke-dasharray=".5 2.35"/><path d="M12-4.6l1.6 3.2h-3.2Z" fill="#ffb458"/></g>`,
    front: ""
  },
  {
    name: "Corazón de fuego",
    glow: "#ff6a2a",
    stops: ["#ffd23f", "#ff7a1a", "#ff2e4d"],
    vertical: true,
    core: '<path d="M12 19.2c-3-1.8-4.4-4.1-3.5-6.7.5 1.2 1.3 1.8 2.1 1.9-.6-2.5.6-4.7 2.7-6.1-.2 2 1 3.1 1.9 4.3 1 1.3 1 3.1-.2 4.5-.6.8-1.7 1.5-3 2.1Z" fill="#ffe98a" opacity=".9"/>',
    back: '<path class="hx-fl d2" d="M6.4 4.4c-1.7-1.6-1.8-4-.3-6 .3 1.5 1.2 2.2 2.1 2.9 1 .8 1.2 2 .6 3.1Z" fill="#ff9a2e"/><path class="hx-fl" d="M12 5.4c-2.3-2-2.5-5.2-.4-7.9.4 2 1.6 2.9 2.7 3.8 1.3 1.1 1.5 2.7.8 4.1Z" fill="#ffb02e"/><path class="hx-fl d3" d="M17.6 4.4c1.7-1.6 1.8-4 .3-6-.3 1.5-1.2 2.2-2.1 2.9-1 .8-1.2 2-.6 3.1Z" fill="#ff9a2e"/>',
    front: `<path class="hx-tw" d="${star4(3, 3, 1.1)}" fill="#ffd23f"/><path class="hx-tw d2" d="${star4(21.6, 1, 1)}" fill="#ffd23f"/>`
  },
  {
    name: "Corazón de oro",
    glow: "#ffc93c",
    stops: ["#fff4b8", "#ffc93c", "#d98e04"],
    core: `<path d="m12 7.2 1.35 2.8 3.05.42-2.22 2.13.55 3.03L12 14.13l-2.73 1.45.55-3.03L7.6 10.42l3.05-.42Z" fill="#fff" opacity=".92"/>${HX_GLOSS}`,
    back: `<g class="hx-spin">${HX_HALO}<path d="${raysPath(14, 19, 0.08)}" fill="#ffd76a" opacity=".3"/></g>`,
    front: `${HX_SHINE}<path class="hx-tw" d="${star4(21.4, 3, 2)}" fill="#fff"/><path class="hx-tw d2" d="${star4(2.4, 3.4, 1.5)}" fill="#fff4b8"/><path class="hx-tw d3" d="${star4(22.6, 16.6, 1.2)}" fill="#fff"/>`
  },
  {
    name: "Corazón legendario",
    glow: "#d58bff",
    stops: ["#ff7ad9", "#b98bff", "#7fd3ff", "#8cffc1", "#ffe27a"],
    holo: true,
    core: `${HX_GLOSS}<path d="${star4(12, 12, 3.2)}" fill="#fff" opacity=".85"/>`,
    back: `<g class="hx-spin">${HX_HALO}<path d="${raysPath(18, 20, 0.05)}" fill="#fff" opacity=".16"/></g>`,
    front: `<path d="M7.6 5.1 8.1-.2l2.4 2.5L12-1.9l1.5 4.2 2.4-2.5.5 5.3Z" fill="#ffd34d" stroke="#fff3b0" stroke-width=".45" stroke-linejoin="round"/><circle cx="12" cy="3.2" r=".8" fill="#ff5fb7"/><circle cx="9.2" cy="3.6" r=".55" fill="#7fd3ff"/><circle cx="14.8" cy="3.6" r=".55" fill="#8cffc1"/><g class="hx-orbit">${HX_HALO}<path d="${star4(12, -4.4, 1.7)}" fill="#fff"/><circle cx="12" cy="28.4" r=".9" fill="#ffe27a"/></g><g class="hx-orbit rev">${HX_HALO}<path d="${star4(-4.4, 12, 1.2)}" fill="#7fd3ff"/></g>`
  }
];

function heartType(level) {
  return Math.min(Math.max(1, level), HEART_TYPES.length);
}

(function installHeartDefs() {
  const defs = document.getElementById("lvGrad");
  if (!defs) return;
  const grads = HEART_TYPES.map((t, i) => {
    const coords = t.vertical ? 'x1="0" y1="1" x2="0" y2="0"' : 'x1="0" y1="0" x2="1" y2="1"';
    const stops = t.stops.map((c, k) => `<stop offset="${(k / (t.stops.length - 1)).toFixed(2)}" stop-color="${c}"/>`).join("");
    return `<linearGradient id="lvg-${i + 1}" ${coords}>${stops}</linearGradient>`;
  }).join("");
  defs.insertAdjacentHTML("afterend", `${grads}<clipPath id="lvClip"><path d="${HEART_PATH}"/></clipPath>`);
})();

function heartCore(t) {
  const def = HEART_TYPES[t - 1];
  return `<path${def.holo ? ' class="hx-holo"' : ""} d="${HEART_PATH}" fill="url(#lvg-${t})"/>${def.core}`;
}

function heartArt(level, num = null, anim = true, extra = "") {
  const t = heartType(level);
  const def = HEART_TYPES[t - 1];
  return `<span class="hart t${t}${anim ? " anim" : ""}${extra ? " " + extra : ""}" style="--lvc:${def.glow}"><svg viewBox="-12 -12 48 48" aria-hidden="true"><g class="hx-back">${def.back}</g><g class="hx-core">${heartCore(t)}</g><g class="hx-front">${def.front}</g></svg>${num !== null ? `<b>${num}</b>` : ""}</span>`;
}

function heartsHtml(hearts, level = 1, stagger = false) {
  const t = heartType(level);
  const glow = HEART_TYPES[t - 1].glow;
  const next = Math.floor(hearts);
  let out = "";
  for (let i = 0; i < 5; i++) {
    const f = Math.max(0, Math.min(1, hearts - i));
    const h = f >= 1 ? 100 : f > 0 ? 18 + f * 64 : 0;
    const cls = `lh${f >= 1 ? " on" : ""}${i === next && hearts < 5 ? " next" : ""}`;
    const delay = stagger ? `transition-delay:${(0.1 + i * 0.22).toFixed(2)}s;` : "";
    out += `<span class="${cls}" style="--lvc:${glow}; animation-delay:${0.15 + i * 0.07}s"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${HEART_PATH}" fill="rgba(255,255,255,.16)"/></svg><span class="lf" style="height:${h}%;${delay}"><svg viewBox="0 0 24 24" aria-hidden="true">${heartCore(t)}</svg></span></span>`;
  }
  return out;
}

function paintLevelChip(lv = coupleLevel()) {
  const chip = document.getElementById("level-chip");
  if (!chip) return;
  chip.classList.remove("hidden");
  chip.style.setProperty("--lvc", HEART_TYPES[heartType(lv.level) - 1].glow);
  document.getElementById("lv-num").textContent = `NV ${lv.level}`;
  document.getElementById("lv-hearts").innerHTML = heartsHtml(lv.hearts, lv.level);
  chip.setAttribute("aria-label", `Nivel de pareja ${lv.level}: ${lv.title}`);
}

function reducedMotion() {
  return window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function flyHeartToChip(lv) {
  const chip = document.getElementById("level-chip");
  const slot = chip && chip.querySelectorAll(".lh")[lv.full - 1];
  if (!slot || reducedMotion() || !chip.getClientRects().length || !slot.animate) return false;
  slot.classList.add("await");
  const size = 96;
  const fly = document.createElement("div");
  fly.className = "fly-heart";
  fly.innerHTML = heartArt(lv.level);
  document.body.appendChild(fly);
  const r = slot.getBoundingClientRect();
  const sx = innerWidth / 2 - size / 2;
  const sy = innerHeight * 0.42 - size / 2;
  const tx = r.left + r.width / 2 - size / 2;
  const ty = r.top + r.height / 2 - size / 2;
  const s = Math.max(0.05, r.width / size);
  const at = (x, y, k) => `translate(${x}px, ${y}px) scale(${k})`;
  const anim = fly.animate([
    { transform: at(sx, sy, 0), opacity: 0, easing: "cubic-bezier(.3,1.6,.5,1)" },
    { transform: at(sx, sy, 1.15), opacity: 1, offset: 0.24 },
    { transform: at(sx, sy, 1), opacity: 1, offset: 0.34 },
    { transform: at(sx, sy - 6, 1), opacity: 1, offset: 0.58, easing: "cubic-bezier(.55,0,.35,1)" },
    { transform: at(tx, ty, s), opacity: 0.9 }
  ], { duration: 2000, fill: "forwards" });
  vibrate(30);
  anim.onfinish = () => {
    fly.remove();
    slot.classList.remove("await");
    slot.classList.add("gain");
    chip.classList.remove("pop");
    void chip.offsetWidth;
    chip.classList.add("pop");
    const sr = slot.getBoundingClientRect();
    heartBurst(sr.left + sr.width / 2, sr.top + sr.height / 2, 10);
    vibrate([40, 30, 80]);
    setTimeout(() => slot.classList.remove("gain"), 900);
  };
  return true;
}

function checkLevel() {
  if (!state.loaded) return;
  const lv = coupleLevel();
  paintLevelChip(lv);
  let prev = null;
  try {
    prev = JSON.parse(localStorage.getItem(LEVEL_KEY) || "null");
  } catch (e) {}
  const score = lv.level * 10 + lv.full;
  const prevScore = prev ? prev.level * 10 + prev.full : -1;
  if (score > prevScore) localStorage.setItem(LEVEL_KEY, JSON.stringify({ level: lv.level, full: lv.full }));
  localStorage.removeItem("np_level");
  if (!prev || score <= prevScore) return;
  if (lv.level > prev.level) {
    const def = HEART_TYPES[heartType(lv.level) - 1];
    const changed = heartType(prev.level) !== heartType(lv.level);
    queueAchievementPop({
      kicker: "Subieron de nivel",
      medal: `<div class="lv-evo">${heartArt(prev.level, prev.level, false, "old")}${heartArt(lv.level, lv.level, true, "new")}</div>`,
      medalCls: "lvl",
      name: `Nivel ${lv.level} · ${lv.title}`,
      desc: changed ? `Desbloquearon el ${def.name.toLowerCase()}. Ahora cada corazón vale ${lv.size} puntos de amor.` : `Llenaron sus 5 corazones. Ahora cada corazón vale ${lv.size} puntos de amor.`,
      btn: "¡Vamos por más!",
      onShow: (el) => setTimeout(() => {
        const m = el.querySelector(".medal");
        if (!m || !el.isConnected) return;
        const r = m.getBoundingClientRect();
        heartBurst(r.left + r.width / 2, r.top + r.height / 2, 22);
        vibrate([30, 40, 160]);
      }, 1650)
    });
  } else {
    if (!flyHeartToChip(lv)) {
      const chip = document.getElementById("level-chip");
      chip.classList.remove("pop");
      void chip.offsetWidth;
      chip.classList.add("pop");
      const r = chip.getBoundingClientRect();
      heartBurst(r.left + r.width / 2, r.top + r.height, 12);
    }
    toast(`¡Ganaron un corazón! ${lv.full} de 5 para el nivel ${lv.level + 1}`, "heart", 3400);
  }
}

function heartInfoHtml(l, lv) {
  const def = HEART_TYPES[l - 1];
  if (l === heartType(lv.level)) return `<strong>${def.name}</strong> · su corazón actual<br>Nivel ${lv.level} · ${escapeHtml(lv.title)}`;
  if (l < lv.level) return `<strong>${def.name}</strong> · desbloqueado<br>Nivel ${l} · ${escapeHtml(levelTitle(l))}`;
  return `<strong>${def.name}</strong> · se desbloquea en el nivel ${l}<br>${escapeHtml(levelTitle(l))}`;
}

function openLevel() {
  const lv = coupleLevel();
  const st = lv.stats;
  const cur = heartType(lv.level);
  const def = HEART_TYPES[cur - 1];
  const row = (ico, cls, t, d, n, pts) => `
    <div class="lvl-row">
      <div class="ico-box ${cls}">${icon(ico)}</div>
      <div><div class="t">${t}</div><div class="d">${d}</div></div>
      <div class="v">${n}<small>+${pts}</small></div>
    </div>`;
  const cells = HEART_TYPES.map((h, i) => {
    const l = i + 1;
    const locked = l > lv.level;
    return `<button class="hc-cell${l === cur ? " cur sel" : ""}${locked ? " locked" : ""}" data-l="${l}" type="button" style="--lvc:${h.glow}; animation-delay:${(0.25 + i * 0.04).toFixed(2)}s" aria-label="${h.name}">${heartArt(l, null, !locked)}<span>NV ${l}</span>${locked ? `<span class="lk">${icon("lock")}</span>` : ""}</button>`;
  }).join("");
  const backdrop = openSheet(`
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <div class="lvl-hero" style="--lvc:${def.glow}">
      <div class="lvl-badge">${heartArt(lv.level, lv.level)}</div>
      <div class="lvl-kicker">Nivel de pareja</div>
      <div class="lvl-title">${escapeHtml(lv.title)}</div>
      <div class="lvl-type">${def.name}</div>
      <div class="lvl-hearts-big">${heartsHtml(0, lv.level, true)}</div>
      <div class="lvl-next">Les faltan <strong>${lv.need} puntos de amor</strong> para el nivel ${lv.level + 1}<br>Cada corazón vale ${lv.size} puntos</div>
    </div>
    <div class="list-title spaced">Cómo suben de nivel</div>
    <div class="lvl-rows">
      ${row("pin", "", "Lugares descubiertos", `+${LEVEL_XP.place} por cada lugar nuevo juntos`, st.places, st.places * LEVEL_XP.place)}
      ${row("flame", "alt", "Días de racha", `+${LEVEL_XP.day} por día y +${LEVEL_XP.week} extra cada 7 seguidos`, st.days, st.days * LEVEL_XP.day + st.weeks * LEVEL_XP.week)}
      ${row("target", "done", "Misiones confirmadas", `+${LEVEL_XP.mission} cada una · cuentan hasta ${LEVEL_MISSIONS_PER_DAY} por día`, st.missionsRaw, st.missions * LEVEL_XP.mission)}
    </div>
    <div class="list-title spaced">Colección de corazones</div>
    <div class="hc-grid">${cells}</div>
    <div class="hc-info" id="hc-info">${heartInfoHtml(cur, lv)}</div>
  `);
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  backdrop.querySelectorAll(".hc-cell").forEach((cell) => {
    cell.addEventListener("click", () => {
      backdrop.querySelectorAll(".hc-cell.sel").forEach((c) => c.classList.remove("sel"));
      cell.classList.add("sel");
      backdrop.querySelector("#hc-info").innerHTML = heartInfoHtml(Number(cell.dataset.l), lv);
      vibrate(12);
    });
  });
  setTimeout(() => {
    const big = backdrop.querySelector(".lvl-hearts-big");
    if (!big) return;
    big.querySelectorAll(".lh").forEach((el, i) => {
      const f = Math.max(0, Math.min(1, lv.hearts - i));
      const lf = el.querySelector(".lf");
      lf.style.height = (f >= 1 ? 100 : f > 0 ? 18 + f * 64 : 0) + "%";
      if (f >= 1) setTimeout(() => el.classList.add("on"), 400 + i * 220);
    });
  }, 420);
}

function levelCardHtml() {
  const lv = coupleLevel();
  const def = HEART_TYPES[heartType(lv.level) - 1];
  return `
    <button class="lvl-card" id="hub-level" type="button" style="--lvc:${def.glow}">
      <div class="mini">${heartArt(lv.level, lv.level)}</div>
      <div>
        <div class="ttl">${escapeHtml(lv.title)}</div>
        <div class="nm">${def.name}</div>
        <div class="lv-hearts">${heartsHtml(lv.hearts, lv.level)}</div>
      </div>
    </button>`;
}

document.getElementById("level-chip").addEventListener("click", () => openLevel());

function scheduleRefresh() {
  clearTimeout(scheduleRefresh._t);
  scheduleRefresh._t = setTimeout(() => {
    if (!state.map) return;
    refreshVisited();
    checkAchievements();
    checkLevel();
    saveSnapshot();
  }, 250);
}

function applyExploreMode() {
  fog.on = !!(state.couple && state.couple.explore_mode);
  updateExplorePill(null);
  if (state.map) state.map.triggerRepaint();
}

async function setExploreMode(on) {
  const before = state.couple ? state.couple.explore_mode : null;
  if (state.couple) state.couple.explore_mode = on;
  applyExploreMode();
  const { error } = await supabase.from("couples").update({ explore_mode: on }).eq("id", state.coupleId);
  if (error) {
    if (state.couple) state.couple.explore_mode = before;
    applyExploreMode();
    toast("No se pudo cambiar el modo del mapa", "alert");
    return false;
  }
  if (on) {
    toast(`Mapa por descubrir activado · Juárez ${formatPct(state.explore ? state.explore.pct : 0)} explorado`, "compass", 3800);
    const target = state.myLatLng || JUAREZ_CENTER;
    if (state.map.getZoom() < 11) state.map.flyTo({ center: [target.lng, target.lat], zoom: 13, duration: 2400, essential: true });
  } else {
    toast("Mapa completo activado", "map");
  }
  checkAchievements();
  return true;
}

function openModeChooser(first = false) {
  const current = state.couple ? state.couple.explore_mode : null;
  const backdrop = openSheet(`
    ${first ? "" : `<button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>`}
    <h2 class="center">¿Cómo quieren su mapa?</h2>
    <div class="sub center">Lo eligen para los dos y lo pueden cambiar cuando quieran en Ajustes.</div>
    <button class="mode-card ${current === true ? "active" : ""}" data-mode="fog">
      <div class="art fog"><div class="veil"></div></div>
      <div>
        <div class="t">Mapa por descubrir</div>
        <div class="d">Juárez empieza a oscuras. Cada lugar que visiten juntos se ilumina y sube su porcentaje de ciudad explorada.</div>
        <span class="tag">Modo aventura</span>
      </div>
    </button>
    <button class="mode-card ${current === false ? "active" : ""}" data-mode="full">
      <div class="art"></div>
      <div>
        <div class="t">Mapa completo</div>
        <div class="d">Todo el mapa visible desde el inicio, con todos los lugares a la vista.</div>
      </div>
    </button>
  `);
  const closeBtn = backdrop.querySelector("#close-detail");
  if (closeBtn) closeBtn.addEventListener("click", closeSheet);
  backdrop.querySelectorAll(".mode-card").forEach((card) => {
    card.addEventListener("click", async () => {
      const on = card.dataset.mode === "fog";
      backdrop.querySelectorAll(".mode-card").forEach((c) => c.classList.toggle("active", c === card));
      if (state.couple && state.couple.explore_mode === on) {
        closeSheet();
        return;
      }
      const ok = await setExploreMode(on);
      if (ok) closeSheet();
    });
  });
}

const ACHIEVEMENTS = [
  { id: "first-memory", icon: "heart", name: "Primer recuerdo", desc: "Guarden su primer recuerdo en el mapa", goal: 1, stat: "memories" },
  { id: "first-date", icon: "calendarHeart", name: "Primera cita", desc: "Vayan a su primera cita agendada", goal: 1, stat: "datesDone" },
  { id: "mission-1", icon: "target", name: "Misión cumplida", desc: "Completen su primera misión", goal: 1, stat: "missionsDone" },
  { id: "voice-1", icon: "mic", name: "Con su voz", desc: "Manden su primera nota de voz", goal: 1, stat: "voices" },
  { id: "streak-7", icon: "flame", name: "Una semana encendida", desc: "Racha de 7 días", goal: 7, stat: "best" },
  { id: "memories-10", icon: "letter", name: "Coleccionistas", desc: "10 recuerdos guardados", goal: 10, stat: "memories" },
  { id: "photos-10", icon: "camera", name: "Fotógrafos", desc: "10 recuerdos con foto", goal: 10, stat: "photos" },
  { id: "food-10", icon: "utensils", name: "Foodies", desc: "10 restaurantes distintos", goal: 10, stat: "food" },
  { id: "cafe-5", icon: "coffee", name: "Cafeteros", desc: "5 cafeterías distintas", goal: 5, stat: "cafe" },
  { id: "cine-5", icon: "film", name: "Cinéfilos", desc: "5 cines o teatros distintos", goal: 5, stat: "fun" },
  { id: "sweet-3", icon: "iceCream", name: "Antojo dulce", desc: "3 lugares de postres", goal: 3, stat: "sweet" },
  { id: "park-5", icon: "tree", name: "Al aire libre", desc: "5 parques o plazas", goal: 5, stat: "park" },
  { id: "cats-6", icon: "compass", name: "Todoterreno", desc: "Recuerdos en 6 tipos de lugar", goal: 6, stat: "cats" },
  { id: "songs-5", icon: "music", name: "Melómanos", desc: "5 recuerdos con canción", goal: 5, stat: "songs" },
  { id: "wish-3", icon: "star", name: "Sueños cumplidos", desc: "Cumplan 3 lugares de su wishlist", goal: 3, stat: "wishesDone" },
  { id: "dates-10", icon: "calendar", name: "Citas de diez", desc: "10 citas juntos", goal: 10, stat: "datesDone" },
  { id: "mission-10", icon: "checkCircle", name: "Equipo perfecto", desc: "10 misiones completadas", goal: 10, stat: "missionsDone" },
  { id: "streak-30", icon: "flame", name: "Un mes sin fallar", desc: "Racha de 30 días", goal: 30, stat: "best" },
  { id: "memories-50", icon: "sparkles", name: "Nuestra historia", desc: "50 recuerdos juntos", goal: 50, stat: "memories" },
  { id: "streak-100", icon: "trophy", name: "Fuego eterno", desc: "Racha de 100 días", goal: 100, stat: "best" },
  { id: "explore-1", icon: "compass", name: "Primeros pasos", desc: "1% de Juárez explorado", goal: 1, stat: "explore", explore: true },
  { id: "explore-5", icon: "map", name: "Exploradores", desc: "5% de Juárez explorado", goal: 5, stat: "explore", explore: true },
  { id: "explore-15", icon: "landmark", name: "Dueños de Juárez", desc: "15% de Juárez explorado", goal: 15, stat: "explore", explore: true }
];

function visibleAchievements() {
  return ACHIEVEMENTS.filter((a) => !a.explore || fog.on);
}

function collectStats() {
  const mems = Object.values(state.memoriesById);
  const dates = Object.values(state.datesById).filter((d) => isPast(d) && d.status !== "declined");
  const visits = mems.concat(dates);
  const distinct = (cat) => new Set(visits.filter((v) => v.cat === cat).map((v) => `${Number(v.lat).toFixed(4)},${Number(v.lng).toFixed(4)}`)).size;
  return {
    memories: mems.length,
    photos: mems.filter((m) => m.photo_url).length,
    songs: mems.filter((m) => m.song).length,
    voices: mems.filter((m) => m.voice_url).length + Object.values(state.snapsById).filter((s) => s.kind === "voice").length,
    datesDone: dates.length,
    missionsDone: Object.values(state.missionsById).filter((m) => m.status === "completed").length,
    best: state.streak ? Math.max(state.streak.best, state.streak.count) : 0,
    food: distinct("food"),
    cafe: distinct("cafe"),
    sweet: distinct("sweet"),
    fun: distinct("fun"),
    park: distinct("park"),
    cats: new Set(visits.map((v) => v.cat).filter(Boolean)).size,
    wishesDone: Object.values(state.wishesById).filter((w) => w.done_at).length,
    explore: state.explore ? state.explore.pct : 0
  };
}

function readIds(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? null : new Set(JSON.parse(raw));
  } catch (e) {
    return null;
  }
}

function unlockedIds(stats = collectStats()) {
  return visibleAchievements().filter((a) => stats[a.stat] >= a.goal).map((a) => a.id);
}

function checkAchievements() {
  if (!state.loaded) return;
  const unlocked = unlockedIds();
  const seen = readIds("np_ach_seen");
  if (!seen) {
    localStorage.setItem("np_ach_seen", JSON.stringify(unlocked));
    localStorage.setItem("np_ach_viewed", JSON.stringify(unlocked));
  } else {
    const fresh = unlocked.filter((id) => !seen.has(id));
    if (fresh.length) {
      fresh.forEach((id) => seen.add(id));
      localStorage.setItem("np_ach_seen", JSON.stringify([...seen]));
      fresh.forEach((id) => queueAchievementPop(ACHIEVEMENTS.find((a) => a.id === id)));
    }
  }
  updateHubBadge(unlocked);
  checkChallenges();
}

function updateHubBadge(unlocked = unlockedIds()) {
  const viewed = readIds("np_ach_viewed") || new Set();
  setBadge(document.getElementById("badge-hub"), unlocked.filter((id) => !viewed.has(id)).length + giftsToOpen().length);
}

const achQueue = [];

function queueAchievementPop(a) {
  if (!a) return;
  achQueue.push(a);
  if (!document.querySelector(".ach-pop")) setTimeout(showNextAchievement, fog.anim.size ? 2600 : 600);
}

function showNextAchievement() {
  if (document.querySelector(".ach-pop")) return;
  const a = achQueue.shift();
  if (!a) return;
  const el = document.createElement("div");
  el.className = "ach-pop";
  el.innerHTML = `
    <div class="rays"></div>
    <div class="medal${a.medalCls ? " " + a.medalCls : ""}">${a.medal || icon(a.icon)}</div>
    <div class="kicker">${escapeHtml(a.kicker || "Logro desbloqueado")}</div>
    <h3>${escapeHtml(a.name)}</h3>
    <p>${escapeHtml(a.desc)}</p>
    <button class="big-btn btn-primary" id="btn-ach-ok">${icon("heart")}<span>${escapeHtml(a.btn || "¡Lo logramos!")}</span></button>
  `;
  document.body.appendChild(el);
  if (a.onShow) a.onShow(el);
  setTimeout(() => confetti(110), 350);
  vibrate([60, 40, 60, 40, 140]);
  const close = () => {
    if (el.classList.contains("closing")) return;
    el.classList.add("closing");
    setTimeout(() => {
      el.remove();
      setTimeout(showNextAchievement, 250);
    }, 300);
  };
  el.querySelector("#btn-ach-ok").addEventListener("click", close);
}

function openAchievements() {
  const stats = collectStats();
  const list = visibleAchievements();
  const unlocked = unlockedIds(stats);
  localStorage.setItem("np_ach_viewed", JSON.stringify(unlocked));
  updateHubBadge(unlocked);
  const sorted = list.slice().sort((a, b) => {
    const ua = stats[a.stat] >= a.goal ? 0 : 1;
    const ub = stats[b.stat] >= b.goal ? 0 : 1;
    if (ua !== ub) return ua - ub;
    return Math.min(1, stats[b.stat] / b.goal) - Math.min(1, stats[a.stat] / a.goal);
  });
  const cards = sorted.map((a, i) => {
    const value = stats[a.stat];
    const on = value >= a.goal;
    const ratio = Math.min(1, value / a.goal);
    const shown = a.stat === "explore" ? `${formatPct(Math.min(value, a.goal))} / ${a.goal}%` : `${Math.min(value, a.goal)} / ${a.goal}`;
    return `
      <div class="ach ${on ? "on" : ""}" style="--i:${i}">
        <div class="medal">${icon(a.icon)}${on ? "" : `<span class="lock">${icon("lock")}</span>`}</div>
        <div class="n">${escapeHtml(a.name)}</div>
        <div class="d">${escapeHtml(a.desc)}</div>
        <div class="p"><i style="width:${ratio * 100}%"></i></div>
        <div class="pv">${on ? "Desbloqueado" : shown}</div>
      </div>
    `;
  }).join("");
  const backdrop = openSheet(`
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <h2>${icon("award")} Logros</h2>
    <div class="sub">Lo que han logrado juntos</div>
    <div class="ach-summary"><strong>${unlocked.length}/${list.length}</strong><div class="bar"><i style="width:0%"></i></div></div>
    <div class="ach-grid">${cards}</div>
  `);
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const bar = backdrop.querySelector(".ach-summary .bar i");
    if (bar) bar.style.width = (unlocked.length / list.length) * 100 + "%";
  }));
}

function anniversaryLabel(iso, today = new Date()) {
  const c = new Date(iso);
  const months = (today.getFullYear() - c.getFullYear()) * 12 + (today.getMonth() - c.getMonth());
  if (months < 1) return null;
  const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
  const same = c.getDate() === today.getDate() || (c.getDate() > daysInMonth && today.getDate() === daysInMonth);
  if (!same) return null;
  if (months % 12 === 0) return { months, label: months === 12 ? "Hace 1 año" : `Hace ${months / 12} años` };
  if (months < 12) return { months, label: months === 1 ? "Hace 1 mes" : `Hace ${months} meses` };
  return null;
}

function todaysMemories() {
  return Object.values(state.memoriesById)
    .map((m) => ({ m, a: anniversaryLabel(m.created_at) }))
    .filter((x) => x.a)
    .sort((x, y) => y.a.months - x.a.months);
}

function flyToMemory(m, open = true) {
  closeSheet();
  state.map.flyTo({ center: [m.lng, m.lat], zoom: 16.6, pitch: 55, duration: 3000, curve: 1.5, essential: true });
  if (open) state.map.once("moveend", () => openMemoryDetail(m));
}

function openOtd(m, a) {
  const photo = memCover(m);
  const more = todaysMemories().length - 1;
  const backdrop = openSheet(`
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <h2>${icon("history")} Un día como hoy</h2>
    <div class="sub">${more > 0 ? `Y ${more} ${more === 1 ? "recuerdo más" : "recuerdos más"} de este mismo día` : "Un recuerdo de ustedes cumple hoy"}</div>
    <div class="otd-card">
      ${photo ? `<img data-media="${escapeHtml(photo)}" alt="">` : ""}
      <div class="body">
        <span class="when">${icon("history")}${escapeHtml(a.label)}</span>
        ${m.note ? `<p class="love-note">“${escapeHtml(m.note)}”</p>` : ""}
        <div class="place">${m.place_name ? escapeHtml(m.place_name) + " · " : ""}${escapeHtml(new Date(m.created_at).toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric" }))}</div>
      </div>
    </div>
    ${m.voice_url && safeUrl(m.voice_url) ? voicePlayerHtml(m.voice_url) : ""}
    <button class="big-btn btn-pink" id="btn-otd-go">${icon("pin")}<span>Volver a ese lugar</span></button>
  `);
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  backdrop.querySelector("#btn-otd-go").addEventListener("click", () => flyToMemory(m));
}

function voiceBars(seed) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  const bars = [];
  for (let i = 0; i < 26; i++) {
    h = (h * 1103515245 + 12345) >>> 0;
    const base = 0.35 + 0.65 * Math.abs(Math.sin(i * 0.55 + (h % 100) / 40));
    bars.push(`<i style="height:${Math.round(Math.max(18, Math.min(100, base * 100)))}%"></i>`);
  }
  return bars.join("");
}

function voicePlayerHtml(url) {
  return `<div class="vplayer" data-voice="${escapeHtml(url)}"><button class="vp-btn" type="button" aria-label="Reproducir nota de voz">${icon("play")}</button><div class="vp-track">${voiceBars(url.slice(-24))}</div><span class="vp-time">0:00</span></div>`;
}

function formatClock(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const voice = { audio: null, url: null };

function voiceEls(url) {
  return [...document.querySelectorAll(".vplayer")].filter((el) => el.dataset.voice === url);
}

function paintVoice(url, playing) {
  const a = voice.audio;
  voiceEls(url).forEach((el) => {
    el.classList.toggle("playing", playing);
    el.querySelector(".vp-btn").innerHTML = icon(playing ? "pause" : "play");
    const dur = a && isFinite(a.duration) ? a.duration : 0;
    const ratio = a && dur ? a.currentTime / dur : 0;
    const bars = el.querySelectorAll(".vp-track i");
    bars.forEach((b, i) => b.classList.toggle("on", playing || ratio > 0 ? i / bars.length < ratio : false));
    el.querySelector(".vp-time").textContent = formatClock(a && (playing || a.currentTime) ? a.currentTime : dur);
  });
}

function stopVoice() {
  if (!voice.audio) return;
  const url = voice.url;
  voice.audio.pause();
  voice.audio = null;
  voice.url = null;
  paintVoice(url, false);
}

function toggleVoice(url) {
  if (voice.url === url && voice.audio) {
    if (voice.audio.paused) voice.audio.play().catch(() => {});
    else voice.audio.pause();
    return;
  }
  stopVoice();
  const ready = signedNow(url);
  const a = new Audio(ready || undefined);
  a.preload = "auto";
  voice.audio = a;
  voice.url = url;
  a.addEventListener("play", () => paintVoice(url, true));
  a.addEventListener("pause", () => paintVoice(url, false));
  a.addEventListener("timeupdate", () => paintVoice(url, !a.paused));
  a.addEventListener("ended", () => {
    a.currentTime = 0;
    paintVoice(url, false);
  });
  a.addEventListener("error", () => {
    if (!a.src) return;
    toast("No se pudo reproducir la nota de voz", "alert");
    stopVoice();
  });
  if (ready) {
    a.play().catch(() => {});
  } else {
    signMedia(url).then((u) => {
      if (voice.audio !== a) return;
      a.src = u;
      a.play().catch(() => {});
    });
  }
}

document.addEventListener("click", (e) => {
  const btn = e.target.closest(".vp-btn");
  if (btn) {
    e.stopPropagation();
    toggleVoice(btn.closest(".vplayer").dataset.voice);
    return;
  }
  const track = e.target.closest(".vp-track");
  if (track) {
    const url = track.closest(".vplayer").dataset.voice;
    if (voice.url !== url || !voice.audio || !isFinite(voice.audio.duration)) return;
    const r = track.getBoundingClientRect();
    voice.audio.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * voice.audio.duration;
  }
});

function pickAudioMime() {
  if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return "";
  return ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"].find((t) => MediaRecorder.isTypeSupported(t)) || "";
}

function audioExt(type) {
  if (type.includes("mp4") || type.includes("aac")) return "m4a";
  if (type.includes("ogg")) return "ogg";
  return "webm";
}

function stopRecorder() {
  if (state.recorder) {
    state.recorder.destroy();
    state.recorder = null;
  }
}

function createRecorder(box, maxSec = 60, opts = {}) {
  let stream = null;
  let rec = null;
  let chunks = [];
  let started = 0;
  let timer = null;
  let raf = null;
  let ctx = null;
  let blob = null;
  let blobUrl = null;
  let cancelled = false;
  let booted = false;
  let waiter = null;

  const settle = (value) => {
    if (waiter) {
      waiter(value);
      waiter = null;
    }
  };

  const idle = () => {
    if (booted && opts.onIdle) {
      opts.onIdle();
      return;
    }
    booted = true;
    box.classList.remove("recording");
    box.innerHTML = `<button class="rec-btn" type="button" aria-label="Grabar">${icon("mic")}</button><div class="rec-info"><strong>Nota de voz</strong><br>Toca para grabar (máx. 1 min)</div>`;
    box.querySelector(".rec-btn").addEventListener("click", start);
  };

  const cleanup = () => {
    clearInterval(timer);
    cancelAnimationFrame(raf);
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    if (ctx) ctx.close().catch(() => {});
    ctx = null;
  };

  async function start() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
      toast("Tu navegador no permite grabar audio", "alert");
      return false;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      toast("Permite el micrófono para grabar tu nota de voz", "mic");
      return false;
    }
    if (cancelled) {
      cleanup();
      return false;
    }
    const mime = pickAudioMime();
    try {
      rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    } catch (e) {
      rec = new MediaRecorder(stream);
    }
    chunks = [];
    rec.addEventListener("dataavailable", (ev) => {
      if (ev.data && ev.data.size) chunks.push(ev.data);
    });
    rec.addEventListener("stop", finish);
    rec.start(250);
    started = Date.now();
    vibrate(20);
    box.classList.add("recording");
    box.innerHTML = `<button class="rec-btn" type="button" aria-label="Detener">${icon("stop", true)}</button><div class="rec-wave">${"<i></i>".repeat(24)}</div><span class="rec-time">0:00</span>`;
    box.querySelector(".rec-btn").addEventListener("click", stop);
    const timeEl = box.querySelector(".rec-time");
    timer = setInterval(() => {
      const sec = (Date.now() - started) / 1000;
      timeEl.textContent = formatClock(sec);
      if (sec >= maxSec) stop();
    }, 200);
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const bars = [...box.querySelectorAll(".rec-wave i")];
      const loop = () => {
        analyser.getByteFrequencyData(data);
        bars.forEach((b, i) => {
          const v = data[(i + 2) % data.length] / 255;
          b.style.height = Math.max(10, v * 100) + "%";
        });
        raf = requestAnimationFrame(loop);
      };
      loop();
    } catch (e) {}
    return true;
  }

  function stop() {
    if (rec && rec.state !== "inactive") rec.stop();
    cleanup();
  }

  function finish() {
    if (cancelled) return;
    const type = (rec && rec.mimeType) || pickAudioMime() || "audio/webm";
    const secs = (Date.now() - started) / 1000;
    if (secs < 0.8 || !chunks.length) {
      toast("Graba un poco más para enviar tu nota", "mic");
      settle(null);
      idle();
      return;
    }
    blob = new Blob(chunks, { type });
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    blobUrl = URL.createObjectURL(blob);
    box.classList.remove("recording");
    box.innerHTML = `${voicePlayerHtml(blobUrl)}<button class="rec-del" type="button" aria-label="Borrar grabación">${icon("trash")}</button>`;
    box.querySelector(".vp-time").textContent = formatClock(secs);
    box.querySelector(".rec-del").addEventListener("click", () => {
      if (voice.url === blobUrl) stopVoice();
      blob = null;
      idle();
    });
    settle(blob);
  }

  idle();
  return {
    start,
    get blob() {
      return blob;
    },
    finish() {
      if (rec && rec.state !== "inactive") {
        return new Promise((resolve) => {
          waiter = resolve;
          stop();
        });
      }
      return Promise.resolve(blob);
    },
    destroy() {
      cancelled = true;
      if (rec && rec.state !== "inactive") {
        try { rec.stop(); } catch (e) {}
      }
      cleanup();
      if (voice.url && voice.url === blobUrl) stopVoice();
    }
  };
}

const quota = { used: 0, limit: null, known: false, timer: null };

async function loadQuota() {
  if (!state.coupleId) return;
  const { data, error } = await rpc("my_storage", {});
  if (error || !data || typeof data !== "object") {
    quota.known = false;
    return;
  }
  quota.used = Math.max(0, Number(data.used) || 0);
  quota.limit = data.limit == null ? null : Number(data.limit) || null;
  quota.known = true;
  warnQuota();
  refreshSpaceCard();
}

function scheduleQuota(ms = 1500) {
  clearTimeout(quota.timer);
  quota.timer = setTimeout(loadQuota, ms);
}

function storageFull() {
  return quota.known && quota.limit != null && quota.used >= quota.limit;
}

function quotaError() {
  return { code: "quota", message: "quota" };
}

function formatBytes(b) {
  const mb = b / 1048576;
  if (mb < 1) return `${Math.max(1, Math.round(b / 1024))} KB`;
  if (mb >= 1024) return `${(mb / 1024).toFixed(mb >= 10240 ? 0 : 1)} GB`;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

function warnQuota() {
  if (!quota.known || quota.limit == null) return;
  const pct = quota.used / quota.limit;
  const level = pct >= 1 ? "full" : pct >= 0.9 ? "90" : "";
  if (!level) return;
  const key = `np_quota_warn_${level}_${localDay()}`;
  if (localStorage.getItem(key)) return;
  localStorage.setItem(key, "1");
  setTimeout(() => {
    if (level === "full") {
      toast("Se llenó el espacio de su mapa. Toca aquí para liberar espacio", "alert", 5600);
      document.getElementById("toast").onclick = () => openSpaceManager();
    }
    else {
      toast(`Ya usaron el ${Math.floor(pct * 100)}% de su espacio. Toca para ver qué ocupa más`, "alert", 4600);
      document.getElementById("toast").onclick = () => openSpaceManager();
    }
  }, 2500);
}

async function putFile(path, blob, contentType) {
  if (storageFull()) throw quotaError();
  const { error } = await supabase.storage.from("memories").upload(path, blob, { contentType });
  if (error) {
    const msg = String(error.message || error.error || "").toLowerCase();
    if (msg.includes("row-level security") || msg.includes("policy") || String(error.statusCode || "") === "403") {
      await loadQuota();
      if (storageFull()) throw quotaError();
    }
    throw error;
  }
  if (quota.known) quota.used += blob.size || 0;
  scheduleQuota(4000);
  return supabase.storage.from("memories").getPublicUrl(path).data.publicUrl;
}

function spaceCardHtml() {
  if (!quota.known) return "";
  const lim = quota.limit;
  const pct = lim ? Math.min(1, quota.used / lim) : 0;
  const level = !lim ? "" : pct >= 1 ? " full" : pct >= 0.9 ? " warn" : "";
  return `
    <div class="settings-group">Espacio</div>
    <div class="space-card${level}" id="space-card">
      <div class="sc-top">
        <span>${icon("image")}${lim ? `${formatBytes(quota.used)} de ${formatBytes(lim)}` : `${formatBytes(quota.used)} usados`}</span>
        <strong>${lim ? `${Math.floor(pct * 100)}%` : "Sin límite"}</strong>
      </div>
      ${lim ? `<div class="sc-bar"><i style="width:${(pct * 100).toFixed(1)}%"></i></div>` : ""}
      <div class="hint">${level === " full" ? "Ya no caben más fotos, videos ni notas de voz. Borren lo que ya no quieran para seguir subiendo." : "Fotos, videos y notas de voz de los dos. Si se llena, borren lo que ya no quieran."}</div>
      <button type="button" class="sc-free" id="btn-free-space">${icon("trash")}<span>Liberar espacio</span>${icon("chevronRight")}</button>
    </div>`;
}

function refreshSpaceCard() {
  const card = document.getElementById("space-card");
  if (card) {
    const prev = card.previousElementSibling;
    if (prev && prev.classList.contains("settings-group")) prev.remove();
    card.outerHTML = spaceCardHtml();
    return;
  }
  const slot = document.getElementById("space-slot");
  if (slot && quota.known) slot.outerHTML = spaceCardHtml();
}

const spaceMgr = { items: [], locked: 0, filter: "all", sel: new Set(), busy: false };

function fileKindFromName(name) {
  if (/^(video|poster)-/.test(name)) return "video";
  if (/^voice-/.test(name)) return "voice";
  return "photo";
}

async function collectSpaceItems() {
  const bucket = supabase.storage.from("memories");
  const files = [];
  for (let offset = 0; offset < 20000; offset += 1000) {
    const { data, error } = await bucket.list(state.coupleId, { limit: 1000, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw error;
    (data || []).forEach((f) => {
      if (f && f.name && f.id !== null) files.push(f);
    });
    if (!data || data.length < 1000) break;
  }
  const { data: snaps } = await supabase.from("snaps").select("id, kind, sender, photo_url, voice_url, created_at").eq("couple_id", state.coupleId).order("created_at", { ascending: false }).limit(1000);
  const owners = new Map();
  Object.values(state.memoriesById).forEach((m) => {
    Object.keys(MEDIA_KINDS).forEach((k) => MEDIA_KINDS[k].fields.forEach((f) => {
      const p = m[f] ? storagePath(m[f]) : null;
      if (p) owners.set(p, { src: "memory", kind: k, ref: m });
    }));
  });
  (snaps || []).forEach((r) => {
    const v = r.voice_url ? storagePath(r.voice_url) : null;
    if (v) owners.set(v, { src: "snap", kind: "voice", ref: r });
    const ph = r.photo_url ? storagePath(r.photo_url) : null;
    if (ph) owners.set(ph, { src: "instant" });
  });
  const groups = new Map();
  let locked = 0;
  files.forEach((f) => {
    const path = `${state.coupleId}/${f.name}`;
    const size = Number((f.metadata && f.metadata.size) || 0);
    const own = owners.get(path);
    let key;
    let base;
    if (own && own.src === "memory") {
      key = `m:${own.ref.id}:${own.kind}`;
      const m = own.ref;
      base = { src: "memory", kind: own.kind, ref: m, at: m.created_at, title: m.place_name || "Recuerdo sin lugar", thumb: own.kind === "photo" ? m.photo_url : own.kind === "video" ? m.video_poster : null, sub: MEDIA_KINDS[own.kind].label };
    } else if (own && own.src === "snap") {
      key = `s:${own.ref.id}`;
      const r = own.ref;
      base = { src: "snap", kind: "voice", ref: r, at: r.created_at, title: "Nota de voz del chat", thumb: null, sub: r.sender === state.deviceId ? "La mandaste tú" : `La mandó ${partnerLabel()}` };
    } else if ((own && own.src === "instant") || /^cap-/.test(f.name)) {
      locked += size;
      return;
    } else {
      const made = new Date(f.created_at || 0).getTime();
      if (made && Date.now() - made < 3600000) {
        locked += size;
        return;
      }
      key = `o:${path}`;
      base = { src: "orphan", kind: fileKindFromName(f.name), ref: null, at: f.created_at || null, title: "Archivo que no se terminó de guardar", thumb: null, sub: "No aparece en ningún recuerdo" };
    }
    const g = groups.get(key) || { key, ...base, paths: [], size: 0 };
    g.paths.push(path);
    g.size += size;
    groups.set(key, g);
  });
  spaceMgr.items = [...groups.values()].sort((a, b) => b.size - a.size || String(b.at).localeCompare(String(a.at)));
  spaceMgr.locked = locked;
  spaceMgr.sel = new Set([...spaceMgr.sel].filter((k) => groups.has(k)));
}

function spaceUsageHtml() {
  if (!quota.known) return "";
  const lim = quota.limit;
  const pct = lim ? Math.min(1, quota.used / lim) : 0;
  const level = !lim ? "" : pct >= 1 ? " full" : pct >= 0.9 ? " warn" : "";
  return `<div class="space-card fs-usage${level}">
    <div class="sc-top"><span>${icon("image")}${lim ? `${formatBytes(quota.used)} de ${formatBytes(lim)}` : `${formatBytes(quota.used)} usados`}</span><strong>${lim ? `${Math.floor(pct * 100)}%` : "Sin límite"}</strong></div>
    ${lim ? `<div class="sc-bar"><i style="width:${(pct * 100).toFixed(1)}%"></i></div>` : ""}
  </div>`;
}

function spaceRowHtml(it) {
  const on = spaceMgr.sel.has(it.key);
  const when = it.at ? new Date(it.at).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" }) : "";
  const thumb = it.thumb && safeUrl(it.thumb)
    ? `<img data-media="${escapeHtml(it.thumb)}" alt="" loading="lazy">${it.kind === "video" ? `<i class="fs-play">${icon("play")}</i>` : ""}`
    : icon(it.kind === "video" ? "film" : it.kind === "voice" ? "mic" : "image");
  return `<button type="button" class="fs-row${on ? " on" : ""}" data-key="${escapeHtml(it.key)}" aria-pressed="${on}">
    <span class="fs-thumb">${thumb}</span>
    <span class="fs-txt"><strong>${escapeHtml(it.title)}</strong><small>${escapeHtml([it.sub, when].filter(Boolean).join(" · "))}</small></span>
    <span class="fs-size">${formatBytes(it.size)}</span>
    <span class="fs-check">${icon("check")}</span>
  </button>`;
}

async function freeSpaceItems(items) {
  const mems = new Map();
  const paths = [];
  const snaps = [];
  items.forEach((it) => {
    if (it.src === "memory") {
      const set = mems.get(it.ref.id) || new Set();
      set.add(it.kind);
      mems.set(it.ref.id, set);
    } else if (it.src === "snap") snaps.push(it);
    else paths.push(...it.paths);
  });
  let freed = 0;
  let failed = 0;
  const sizeOf = (pred) => items.filter(pred).reduce((n, it) => n + it.size, 0);
  for (const [id, kinds] of mems) {
    const row = state.memoriesById[id];
    if (!row) continue;
    try {
      await stripMemoryMedia(row, [...kinds]);
      freed += sizeOf((it) => it.src === "memory" && it.ref.id === id);
    } catch (e) {
      failed++;
    }
  }
  for (const it of snaps) {
    const { error } = await supabase.from("snaps").update({ voice_url: null }).eq("id", it.ref.id);
    if (error) {
      failed++;
      continue;
    }
    if (state.snapsById[it.ref.id]) state.snapsById[it.ref.id] = { ...state.snapsById[it.ref.id], voice_url: null };
    paths.push(...it.paths);
    freed += it.size;
  }
  if (paths.length) {
    await removeFiles(paths);
    freed += sizeOf((it) => it.src === "orphan");
  }
  if (snaps.length) refreshStreakUi();
  return { freed, failed };
}

async function openSpaceManager() {
  spaceMgr.sel = new Set();
  spaceMgr.filter = "all";
  const backdrop = openSheet(`
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <h2>${icon("trash")} Liberar espacio</h2>
    <div class="sub">Elijan qué borrar. Se borra para siempre en los dos teléfonos. Si quitan la foto o el video de un recuerdo, el recuerdo se queda en el mapa con su nota.</div>
    <div id="fs-usage">${spaceUsageHtml()}</div>
    <div class="fs-chips" id="fs-chips"></div>
    <div class="fs-list" id="fs-list"><div class="fs-loading">${spinner()}<span>Buscando sus archivos…</span></div></div>
    <div class="fs-foot"><button class="big-btn btn-danger-fill" id="fs-go" disabled>${icon("trash")}<span>Elijan qué borrar</span></button></div>
  `);
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  const listEl = backdrop.querySelector("#fs-list");
  const chipsEl = backdrop.querySelector("#fs-chips");
  const go = backdrop.querySelector("#fs-go");
  let armed = 0;
  const disarm = () => {
    clearTimeout(armed);
    armed = 0;
    go.classList.remove("armed");
  };
  const paintFoot = () => {
    disarm();
    const chosen = spaceMgr.items.filter((it) => spaceMgr.sel.has(it.key));
    const total = chosen.reduce((n, it) => n + it.size, 0);
    go.disabled = !chosen.length || spaceMgr.busy;
    go.innerHTML = chosen.length
      ? `${icon("trash")}<span>Borrar ${chosen.length} · liberar ${formatBytes(total)}</span>`
      : `${icon("trash")}<span>Elijan qué borrar</span>`;
  };
  const paint = () => {
    const counts = { all: spaceMgr.items.length, video: 0, photo: 0, voice: 0 };
    spaceMgr.items.forEach((it) => { counts[it.kind] = (counts[it.kind] || 0) + 1; });
    const chips = [["all", "Todo"], ["video", "Videos"], ["photo", "Fotos"], ["voice", "Audios"]].filter(([k]) => k === "all" || counts[k]);
    chipsEl.innerHTML = spaceMgr.items.length ? chips.map(([k, label]) => `<button type="button" class="chip${spaceMgr.filter === k ? " active" : ""}" data-f="${k}">${label} · ${counts[k]}</button>`).join("") : "";
    chipsEl.querySelectorAll("[data-f]").forEach((b) => b.addEventListener("click", () => {
      spaceMgr.filter = b.dataset.f;
      paint();
    }));
    const shown = spaceMgr.items.filter((it) => spaceMgr.filter === "all" || it.kind === spaceMgr.filter);
    const lockedNote = spaceMgr.locked ? `<div class="fs-note">${icon("lock")}<span>${formatBytes(spaceMgr.locked)} son de cápsulas del tiempo selladas o instantáneas sin abrir y no se pueden borrar desde aquí.</span></div>` : "";
    listEl.innerHTML = shown.length
      ? shown.map(spaceRowHtml).join("") + lockedNote
      : `<div class="fs-empty">${icon("checkCircle")}<p>No tienen fotos, videos ni audios guardados${spaceMgr.filter === "all" ? "" : " de este tipo"}.</p></div>${lockedNote}`;
    listEl.querySelectorAll(".fs-row").forEach((b) => b.addEventListener("click", () => {
      const k = b.dataset.key;
      if (spaceMgr.sel.has(k)) spaceMgr.sel.delete(k);
      else spaceMgr.sel.add(k);
      const on = spaceMgr.sel.has(k);
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
      paintFoot();
    }));
    paintFoot();
  };
  const load = async () => {
    try {
      await collectSpaceItems();
      if (!backdrop.isConnected) return;
      paint();
    } catch (e) {
      if (!backdrop.isConnected) return;
      listEl.innerHTML = `<div class="fs-empty">${icon("cloudOff")}<p>${isNetworkError(e) ? "Necesitas conexión para ver sus archivos." : "No se pudieron cargar sus archivos. Intenta de nuevo."}</p></div>`;
    }
  };
  go.addEventListener("click", async () => {
    if (go.disabled) return;
    const chosen = spaceMgr.items.filter((it) => spaceMgr.sel.has(it.key));
    if (!chosen.length) return;
    if (!armed) {
      go.classList.add("armed");
      go.innerHTML = `${icon("alert")}<span>Toca otra vez para borrar ${chosen.length === 1 ? "1 archivo" : `${chosen.length} archivos`}</span>`;
      armed = setTimeout(paintFoot, 4000);
      vibrate(20);
      return;
    }
    disarm();
    spaceMgr.busy = true;
    go.disabled = true;
    go.innerHTML = spinner();
    const { freed, failed } = await freeSpaceItems(chosen);
    spaceMgr.busy = false;
    spaceMgr.sel = new Set();
    await loadQuota();
    if (!backdrop.isConnected) return;
    const usage = backdrop.querySelector("#fs-usage");
    if (usage) usage.innerHTML = spaceUsageHtml();
    if (failed && !freed) toast("No se pudo borrar. Revisen su conexión e intenten de nuevo", "alert", 4200);
    else if (failed) toast(`Liberaron ${formatBytes(freed)}, pero algunos archivos no se pudieron borrar`, "alert", 4600);
    else toast(`Listo, liberaron ${formatBytes(freed)}`, "trash", 3400);
    listEl.innerHTML = `<div class="fs-loading">${spinner()}<span>Actualizando…</span></div>`;
    await load();
  });
  load();
}

function saveErrorText(err, fallback) {
  if (err && err.code === "video_long") return `Este teléfono no pudo recortar el video. Recórtalo a ${VIDEO_MAX_S} segundos en tu galería e inténtalo otra vez${err.reason ? `. Código: ${err.reason}` : ""}`;
  if (err && err.code === "video_heavy") return `El video pesa demasiado. Prueba con uno más corto o grabado en menor calidad${err.reason ? `. Código: ${err.reason}` : ""}`;
  if (err && err.code === "quota") return "Se llenó el espacio de su mapa. Liberen espacio en Ajustes, sección Espacio";
  const msg = String((err && (err.message || err.error || err.details)) || "").toLowerCase();
  const code = String((err && (err.code || err.statusCode)) || "");
  if (msg.includes("mime")) return "Supabase no acepta ese tipo de archivo en el bucket memories. Corre de nuevo schema.sql o quita la restricción de tipos";
  if (msg.includes("maximum allowed size") || msg.includes("too large") || code === "413") return "El archivo es muy pesado para subirlo";
  if (code === "PGRST204" || code === "42703" || (msg.includes("column") && (msg.includes("could not find") || msg.includes("does not exist")))) return "Falta actualizar la base de datos: corre de nuevo schema.sql en Supabase";
  if (msg.includes("bucket not found")) return "No existe el bucket memories en Supabase";
  if (msg.includes("row-level security") || msg.includes("policy")) return "Supabase bloqueó la subida por permisos: corre de nuevo schema.sql";
  if (msg.includes("failed to fetch") || msg.includes("network")) return "Sin conexión. Intenta de nuevo";
  return fallback;
}

async function uploadVoice(blob) {
  const type = (blob.type || "audio/webm").split(";")[0];
  const path = `${state.coupleId}/voice-${uid()}.${audioExt(type)}`;
  return putFile(path, blob, type);
}

const QUICK = {
  morning: ["Buenos días, amor", "Que tengas un día bonito", "Desperté pensando en ti", "Ya quiero verte"],
  night: ["Buenas noches, amor", "Que descanses, te quiero", "Sueña bonito", "Gracias por lo de hoy"],
  day: ["Te extraño", "Pienso en ti", "Te quiero mucho", "¿Cómo va tu día?"]
};

function greetKind(d = new Date()) {
  const h = d.getHours();
  if (h >= 5 && h < 12) return "morning";
  if (h >= 20 || h < 5) return "night";
  return "day";
}

function quickChipsHtml(kind) {
  return QUICK[kind].map((t) => `<button class="chip" data-quick="${escapeHtml(t)}">${icon(kind === "morning" ? "sun" : kind === "night" ? "moon" : "heart")}${escapeHtml(t)}</button>`).join("");
}

function bindQuickChips(root, after) {
  root.querySelectorAll("[data-quick]").forEach((chip) => {
    chip.addEventListener("click", async () => {
      if (!state.partnerId) {
        toast("Tu pareja todavía no se une con el código", "link");
        return;
      }
      if (chip.disabled) return;
      chip.disabled = true;
      const text = chip.dataset.quick;
      chip.innerHTML = spinner();
      try {
        await sendSnap("text", { text });
        toast("Enviado", "send");
        const r = chip.getBoundingClientRect();
        heartBurst(r.left + r.width / 2, r.top, 10);
        after();
      } catch (err) {
        toast("No se pudo enviar. Intenta de nuevo.", "alert");
        chip.disabled = false;
        chip.textContent = text;
      }
    });
  });
}

function openGreetSheet(kind) {
  const morning = kind === "morning";
  const backdrop = openSheet(`
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <div class="greet-hero">
      <div class="greet-sky ${morning ? "morning" : "night"}">${icon(morning ? "sun" : "moon")}</div>
      <h2>${morning ? "Buenos días" : "Buenas noches"}</h2>
      <div class="sub center">Mándale algo bonito a ${escapeHtml(partnerLabel())}</div>
    </div>
    <div class="list-title">Con un toque</div>
    <div class="chip-row">${quickChipsHtml(morning ? "morning" : "night")}</div>
    <div class="btn-row three">
      <button class="big-btn btn-pink" id="btn-greet-photo">${icon("camera")}<span>Foto</span></button>
      <button class="big-btn btn-pink" id="btn-greet-voice">${icon("mic")}<span>Voz</span></button>
      <button class="big-btn btn-primary" id="btn-greet-text">${icon("messageHeart")}<span>Escribir</span></button>
    </div>
  `);
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  bindQuickChips(backdrop, () => openStreakSheet());
  backdrop.querySelector("#btn-greet-photo").addEventListener("click", () => openInstantCamera());
  backdrop.querySelector("#btn-greet-voice").addEventListener("click", () => {
    if (!needsPartner()) openStreakSheet({ record: true });
  });
  backdrop.querySelector("#btn-greet-text").addEventListener("click", () => openStreakSheet({ prefill: morning ? "Buenos días, " : "Buenas noches, " }));
}

function addWishMarker(row) {
  state.wishesById[row.id] = row;
  const key = "w_" + row.id;
  if (state.markers[key]) {
    state.markers[key].remove();
    delete state.markers[key];
  }
  if (!row.done_at) state.markers[key] = pinMarker(row, "wish", "mk-wish", "star", () => openWishDetail(state.wishesById[row.id]));
  scheduleRefresh();
}

function removeWish(id) {
  const key = "w_" + id;
  if (state.markers[key]) state.markers[key].remove();
  delete state.markers[key];
  delete state.wishesById[id];
  scheduleRefresh();
}

function catByKey(key) {
  return POI_CATS.find((c) => c.key === key) || null;
}

function openWishForm(latlng) {
  const backdrop = openSheet(`
    <h2>${icon("star", true)} Guardar en wishlist</h2>
    <div class="sub" id="wish-place">${placeSub(latlng, "Ubicando el lugar...")}</div>
    <div class="field">
      <label>¿Por qué quieren ir? (opcional)</label>
      <textarea id="input-wish-note" placeholder="Ej: Dicen que tienen los mejores postres"></textarea>
    </div>
    ${pinGiftFieldHtml()}
    <button class="big-btn btn-primary" id="btn-save-wish">${icon("star")}<span>Guardar en la wishlist</span></button>
  `);
  const pinGift = bindPinGift(backdrop);
  const placePromise = placeNameFor(latlng);
  placePromise.then((name) => {
    const el = backdrop.querySelector("#wish-place span");
    if (el) el.textContent = name || "Ubicación elegida en el mapa";
  });
  backdrop.querySelector("#btn-save-wish").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.innerHTML = spinner();
    try {
      const placeName = await placePromise;
      const note = backdrop.querySelector("#input-wish-note").value.trim();
      const { data: saved, error } = await insertPinned("wishes", {
        couple_id: state.coupleId,
        created_by: state.deviceId,
        lat: latlng.lat,
        lng: latlng.lng,
        place_name: placeName,
        cat: latlng.catKey || null,
        note: note || null,
        ...(pinGift() ? { gift: pinGift() } : {})
      });
      if (error) throw error;
      addWishMarker(saved);
      closeSheet();
      toast("Guardado en su wishlist", "star");
      const pt = screenPoint(saved.lat, saved.lng);
      heartBurst(pt.x, pt.y - 20, 12);
      vibrate(40);
    } catch (err) {
      toast("No se pudo guardar. Intenta de nuevo.", "alert");
      btn.disabled = false;
      btn.innerHTML = `${icon("star")}<span>Guardar en la wishlist</span>`;
    }
  });
}

function openWishDetail(row) {
  const cat = catByKey(row.cat);
  const by = row.created_by === state.deviceId ? "ti" : partnerLabel();
  const dist = state.myLatLng ? " · a " + formatDistance(distanceMeters(state.myLatLng, row)) : "";
  const done = !!row.done_at;
  const backdrop = openSheet(`
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <div class="poi-head">
      <div class="ico-box wish">${icon("star")}</div>
      <div>
        <h2>${escapeHtml(row.place_name || "Lugar de la wishlist")}</h2>
        <div class="cat">${escapeHtml(cat ? cat.label : "Wishlist")}${dist}</div>
      </div>
    </div>
    <div class="meta-line">Lo agregó ${escapeHtml(by)} · ${escapeHtml(formatDate(row.created_at))}</div>
    ${row.note ? `<p class="love-note">“${escapeHtml(row.note)}”</p>` : ""}
    ${done ? `<div class="place-pill ok">${icon("checkCircle")}Ya fueron · ${escapeHtml(formatDate(row.done_at))}</div>` : pinGiftBadgeHtml(row)}
    ${done ? "" : `<button class="big-btn btn-primary" id="btn-wish-date">${icon("calendarHeart")}<span>Agendar cita aquí</span></button>`}
    <div class="btn-row">
      ${done ? "" : `<button class="big-btn btn-pink" id="btn-wish-done">${icon("checkCircle")}<span>Ya fuimos</span></button>`}
      <button class="big-btn btn-ghost" id="btn-wish-route">${icon("route")}<span>Ruta</span></button>
    </div>
    <button class="big-btn btn-ghost btn-danger" id="btn-wish-del">${icon("trash")}<span>Quitar de la wishlist</span></button>
  `);
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  bindPinGiftBadge(backdrop, "wish", row, (r) => openWishDetail(state.wishesById[r.id] || r));
  const latlng = { lat: row.lat, lng: row.lng, name: row.place_name, catKey: row.cat };
  const dateBtn = backdrop.querySelector("#btn-wish-date");
  if (dateBtn) dateBtn.addEventListener("click", () => openDateForm(latlng));
  backdrop.querySelector("#btn-wish-route").addEventListener("click", () => {
    closeSheet();
    drawRoute({ ...row, title: row.place_name || "Wishlist" });
  });
  const doneBtn = backdrop.querySelector("#btn-wish-done");
  if (doneBtn) {
    doneBtn.addEventListener("click", async () => {
      doneBtn.disabled = true;
      doneBtn.innerHTML = spinner();
      const doneAt = new Date().toISOString();
      const { error } = await supabase.from("wishes").update({ done_at: doneAt }).eq("id", row.id);
      if (error) {
        toast("No se pudo actualizar", "alert");
        doneBtn.disabled = false;
        doneBtn.innerHTML = `${icon("checkCircle")}<span>Ya fuimos</span>`;
        return;
      }
      addWishMarker({ ...row, done_at: doneAt });
      confetti();
      vibrate([50, 40, 50]);
      toast("¡Un sueño cumplido! Dejen un recuerdo", "star", 3200);
      openMemoryForm(latlng);
    });
  }
  backdrop.querySelector("#btn-wish-del").addEventListener("click", () => {
    openSheet(`
      <h2>¿Quitar de la wishlist?</h2>
      <div class="sub">Se quitará para los dos.</div>
      <div class="btn-row">
        <button class="big-btn btn-ghost" id="btn-keep-wish">No, mantener</button>
        <button class="big-btn btn-primary" id="btn-confirm-del-wish">Sí, quitar</button>
      </div>
    `);
    document.getElementById("btn-keep-wish").addEventListener("click", () => openWishDetail(row));
    document.getElementById("btn-confirm-del-wish").addEventListener("click", async () => {
      await supabase.from("wishes").delete().eq("id", row.id);
      removeWish(row.id);
      closeSheet();
      toast("Quitado de la wishlist", "trash");
    });
  });
}

function openWishList() {
  const all = Object.values(state.wishesById);
  const origin = state.myLatLng;
  const pending = all.filter((w) => !w.done_at).sort((a, b) => origin ? distanceMeters(origin, a) - distanceMeters(origin, b) : new Date(b.created_at) - new Date(a.created_at));
  const done = all.filter((w) => w.done_at).sort((a, b) => new Date(b.done_at) - new Date(a.done_at));
  const row = (w) => {
    const cat = catByKey(w.cat);
    const dist = origin ? " · " + formatDistance(distanceMeters(origin, w)) : "";
    return `
      <button class="choice-card wish-row" data-id="${w.id}">
        <div class="ico-box ${w.done_at ? "done" : "wish"}">${icon(w.done_at ? "check" : "star")}</div>
        <div>
          <div class="label">${escapeHtml(w.place_name || "Lugar de la wishlist")}</div>
          <div class="desc">${escapeHtml(cat ? cat.label : "Lugar")}${dist}${w.note ? " · " + escapeHtml(w.note.slice(0, 40)) : ""}</div>
        </div>
      </button>
    `;
  };
  const body = all.length
    ? `${pending.length ? `<div class="list-title">Queremos ir</div><div class="choice-row">${pending.map(row).join("")}</div>` : ""}
       ${done.length ? `<div class="list-title${pending.length ? " spaced" : ""}">Cumplidos</div><div class="choice-row">${done.map(row).join("")}</div>` : ""}`
    : `<div class="sub">Todavía no hay lugares. Toca un restaurante, café o cualquier punto del mapa y elige Guardar en wishlist.</div>`;
  const backdrop = openSheet(`
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <h2>${icon("star", true)} Wishlist</h2>
    <div class="sub">Lugares a los que quieren ir juntos</div>
    ${body}
  `);
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  backdrop.querySelectorAll(".wish-row").forEach((el) => {
    el.addEventListener("click", () => {
      const w = state.wishesById[el.dataset.id];
      state.map.flyTo({ center: [w.lng, w.lat], zoom: 16, duration: 1400, essential: true });
      openWishDetail(w);
    });
  });
}

function memoriesWithPhotos() {
  return Object.values(state.memoriesById)
    .filter((m) => memCover(m))
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

function playBadge(m) {
  return !m.photo_url && m.video_url ? `<span class="g-play">${icon("play")}</span>` : "";
}

const CITY_CACHE_KEY = "np_city_cache_v1";
const cityCache = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(CITY_CACHE_KEY) || "{}");
    return v && typeof v === "object" ? v : {};
  } catch (e) {
    return {};
  }
})();
const cityPending = new Map();
let cityChain = Promise.resolve();
let cityLast = 0;

function cityKeyOf(m) {
  return `${Number(m.lat).toFixed(2)},${Number(m.lng).toFixed(2)}`;
}

function cleanPlace(s) {
  return String(s || "").replace(/[<>&"'`]/g, "").trim().slice(0, 60);
}

function saveCityCache() {
  try {
    localStorage.setItem(CITY_CACHE_KEY, JSON.stringify(cityCache));
  } catch (e) {}
}

function resolveCity(m) {
  const key = cityKeyOf(m);
  if (Object.prototype.hasOwnProperty.call(cityCache, key)) return Promise.resolve(cityCache[key]);
  if (cityPending.has(key)) return cityPending.get(key);
  const p = cityChain = cityChain.then(async () => {
    const wait = cityLast + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    cityLast = Date.now();
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${Number(m.lat)}&lon=${Number(m.lng)}&zoom=10&addressdetails=1&accept-language=es`);
      if (!res.ok) return undefined;
      const d = await res.json();
      const a = (d && d.address) || {};
      const name = cleanPlace(a.city || a.town || a.village || a.municipality || a.county || a.state_district || a.state || "");
      const region = cleanPlace(a.state || "");
      const entry = name ? { c: name, r: region && region !== name ? region : "", k: cleanPlace(a.country || "") } : null;
      cityCache[key] = entry;
      saveCityCache();
      return entry;
    } catch (e) {
      return undefined;
    } finally {
      cityPending.delete(key);
    }
  });
  cityPending.set(key, p);
  return p;
}

function albumGroups(items) {
  const map = new Map();
  let pending = 0;
  items.forEach((m) => {
    const key = cityKeyOf(m);
    const known = Object.prototype.hasOwnProperty.call(cityCache, key);
    if (!known) {
      pending++;
      return;
    }
    const e = cityCache[key];
    const id = e ? `${e.c}|${e.r}|${e.k}`.toLowerCase() : "~otros";
    if (!map.has(id)) map.set(id, { id, city: e ? e.c : "Otros lugares", region: e ? [e.r, e.k].filter(Boolean).join(" · ") : "Sin ciudad identificada", items: [] });
    map.get(id).items.push(m);
  });
  const groups = [...map.values()].sort((a, b) => {
    if (a.id === "~otros") return 1;
    if (b.id === "~otros") return -1;
    return new Date(b.items[0].created_at) - new Date(a.items[0].created_at);
  });
  return { groups, pending };
}

function monthSpan(items) {
  const fmt = (d) => new Date(d).toLocaleDateString("es-MX", { month: "short", year: "numeric" }).replace(".", "");
  const first = fmt(items[items.length - 1].created_at);
  const last = fmt(items[0].created_at);
  return first === last ? first : `${first} – ${last}`;
}

function photoCaption(m) {
  return `${m.note ? `<p class="love-note">“${escapeHtml(m.note)}”</p>` : ""}<div class="meta">${m.place_name ? escapeHtml(m.place_name) + " · " : ""}${formatDate(m.created_at)}</div>`;
}

function fitMemories(list) {
  closeSheet();
  if (list.length === 1) {
    state.map.flyTo({ center: [list[0].lng, list[0].lat], zoom: 15, pitch: 45, duration: 2400, essential: true });
    return;
  }
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  list.forEach((m) => {
    minLng = Math.min(minLng, m.lng);
    maxLng = Math.max(maxLng, m.lng);
    minLat = Math.min(minLat, m.lat);
    maxLat = Math.max(maxLat, m.lat);
  });
  state.map.fitBounds([[minLng, minLat], [maxLng, maxLat]], { padding: 90, maxZoom: 15.5, pitch: 40, duration: 2400, essential: true });
}

function openGallery() {
  const items = memoriesWithPhotos();
  let view = localStorage.getItem("np_gallery_view") === "album" ? "album" : "photos";
  let page = null;
  let alive = true;
  const backdrop = openSheet(`
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <h2>${icon("image")} Galería</h2>
    <div class="sub">${items.length} ${items.length === 1 ? "foto" : "fotos"} de sus recuerdos</div>
    ${items.length ? `<div class="gal-seg" role="tablist">
      <button type="button" role="tab" data-view="photos">${icon("layoutGrid")}<span>Fotos</span></button>
      <button type="button" role="tab" data-view="album">${icon("book")}<span>Álbum por ciudad</span></button>
      <i class="gal-seg-pill"></i>
    </div>` : ""}
    <div id="gal-body"></div>
  `);
  const sheet = backdrop.querySelector(".sheet");
  const bodyEl = backdrop.querySelector("#gal-body");
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  const seg = backdrop.querySelector(".gal-seg");
  if (seg) {
    seg.querySelectorAll("button").forEach((b) => {
      b.addEventListener("click", () => {
        if (b.dataset.view === view && !page) return;
        view = b.dataset.view;
        page = null;
        localStorage.setItem("np_gallery_view", view);
        render();
      });
    });
  }
  const gone = new MutationObserver(() => {
    if (!backdrop.isConnected || !backdrop.id) {
      alive = false;
      gone.disconnect();
    }
  });
  gone.observe(document.body, { childList: true });
  gone.observe(backdrop, { attributes: true, attributeFilter: ["id"] });

  function bindPhotos(root) {
    root.querySelectorAll("[data-photo]").forEach((el) => {
      el.addEventListener("click", () => {
        const m = state.memoriesById[el.dataset.photo];
        if (!m) return;
        if (!m.photo_url && m.video_url) openVideoLightbox(m, () => flyToMemory(m));
        else openLightbox(m.photo_url, el.querySelector("img"), photoCaption(m), () => flyToMemory(m));
      });
    });
  }

  function renderPhotos() {
    const groups = [];
    items.forEach((m) => {
      const label = new Date(m.created_at).toLocaleDateString("es-MX", { month: "long", year: "numeric" });
      const last = groups[groups.length - 1];
      if (last && last.label === label) last.items.push(m);
      else groups.push({ label, items: [m] });
    });
    let i = 0;
    bodyEl.innerHTML = groups.map((g) => `
      <div class="gallery-month">${escapeHtml(g.label)}</div>
      <div class="gallery-grid">${g.items.map((m) => `<button class="g-item" data-photo="${m.id}" style="--i:${Math.min(i++, 24)}"><img data-media="${escapeHtml(memCover(m))}" alt="" loading="lazy">${playBadge(m)}</button>`).join("")}</div>
    `).join("");
    bindPhotos(bodyEl);
  }

  function renderIndex() {
    const { groups, pending } = albumGroups(items);
    const cities = groups.filter((g) => g.id !== "~otros").length;
    const intro = groups.length
      ? `<div class="alb-intro"><strong>${cities}</strong> ${cities === 1 ? "ciudad" : "ciudades"} con recuerdos${pending ? "" : ". Toca una para abrir su página."}</div>`
      : "";
    const cards = groups.map((g, i) => {
      const cover = g.items[0];
      return `<button type="button" class="alb-card${g.id === "~otros" ? " other" : ""}" data-city="${escapeHtml(g.id)}" style="--i:${Math.min(i, 12)}">
        <img data-media="${escapeHtml(memCover(cover))}" alt="" loading="lazy">
        <span class="alb-shade"></span>
        <span class="alb-count">${icon("image")}${g.items.length}</span>
        <span class="alb-name">${escapeHtml(g.city)}</span>
        <span class="alb-region">${escapeHtml(g.region)}</span>
      </button>`;
    }).join("");
    const loading = !pending
      ? ""
      : resolving
        ? `<div class="alb-loading"><span class="alb-spin"></span>Ordenando sus fotos por ciudad… faltan ${pending} ${pending === 1 ? "foto" : "fotos"}</div>`
        : `<div class="alb-loading err">${icon("alert")}<span>No se pudieron ubicar ${pending} ${pending === 1 ? "foto" : "fotos"}. Revisen su conexión y vuelvan a abrir el álbum.</span></div>`;
    bodyEl.innerHTML = `${intro}${loading}<div class="alb-grid">${cards}</div>`;
    bodyEl.querySelectorAll("[data-city]").forEach((el) => {
      el.addEventListener("click", () => {
        page = el.dataset.city;
        render();
        sheet.scrollTo({ top: 0, behavior: "smooth" });
      });
    });
  }

  function renderPage() {
    const { groups } = albumGroups(items);
    const idx = groups.findIndex((g) => g.id === page);
    if (idx < 0) {
      page = null;
      renderIndex();
      return;
    }
    const g = groups[idx];
    const prev = groups[idx - 1];
    const next = groups[idx + 1];
    const tilt = [-2.2, 1.6, -1.1, 2.4, -1.8, 1.2];
    bodyEl.innerHTML = `
      <div class="alb-page" style="--dir:${state.albDir || 0}">
        <button type="button" class="alb-back" id="alb-back">${icon("chevronLeft")}<span>Todas las ciudades</span></button>
        <div class="alb-head">
          <div class="alb-kicker">Página ${idx + 1} de ${groups.length}</div>
          <div class="alb-title">${escapeHtml(g.city)}</div>
          <div class="alb-meta">${escapeHtml(g.region)}</div>
          <div class="alb-stats"><span>${icon("image")}${g.items.length} ${g.items.length === 1 ? "foto" : "fotos"}</span><span>${icon("calendar")}${escapeHtml(monthSpan(g.items))}</span></div>
        </div>
        <div class="alb-photos">${g.items.map((m, i) => `
          <button type="button" class="alb-photo" data-photo="${m.id}" style="--r:${tilt[i % tilt.length]}deg;--i:${Math.min(i, 14)}">
            <img data-media="${escapeHtml(memCover(m))}" alt="" loading="lazy">${playBadge(m)}
            <span class="alb-cap">${m.note ? escapeHtml(m.note.length > 60 ? m.note.slice(0, 58) + "…" : m.note) : escapeHtml(new Date(m.created_at).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" }))}</span>
          </button>`).join("")}
        </div>
        <button type="button" class="big-btn btn-ghost alb-map" id="alb-map">${icon("map")}<span>Ver ${escapeHtml(g.city)} en el mapa</span></button>
        <div class="alb-nav">
          ${prev ? `<button type="button" class="alb-turn" data-go="${escapeHtml(prev.id)}" data-dir="-1">${icon("chevronLeft")}<span>${escapeHtml(prev.city)}</span></button>` : "<span></span>"}
          ${next ? `<button type="button" class="alb-turn next" data-go="${escapeHtml(next.id)}" data-dir="1"><span>${escapeHtml(next.city)}</span>${icon("chevronRight")}</button>` : "<span></span>"}
        </div>
      </div>
    `;
    state.albDir = 0;
    bodyEl.querySelector("#alb-back").addEventListener("click", () => {
      page = null;
      render();
    });
    bodyEl.querySelector("#alb-map").addEventListener("click", () => fitMemories(g.items));
    const go = (id, dir) => {
      page = id;
      state.albDir = dir;
      render();
      sheet.scrollTo({ top: 0, behavior: "smooth" });
    };
    bodyEl.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => go(b.dataset.go, Number(b.dataset.dir))));
    bindPhotos(bodyEl);
    const pageEl = bodyEl.querySelector(".alb-page");
    let sx = 0, sy = 0, tracking = false;
    pageEl.addEventListener("touchstart", (e) => {
      if (e.touches.length !== 1) return;
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
      tracking = true;
    }, { passive: true });
    pageEl.addEventListener("touchend", (e) => {
      if (!tracking) return;
      tracking = false;
      const t = e.changedTouches[0];
      const dx = t.clientX - sx;
      const dy = t.clientY - sy;
      if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      if (dx < 0 && next) go(next.id, 1);
      else if (dx > 0 && prev) go(prev.id, -1);
    }, { passive: true });
  }

  function render() {
    if (seg) {
      seg.dataset.active = view;
      seg.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
    }
    if (!items.length) {
      bodyEl.innerHTML = `<div class="sub">Aún no hay fotos. Dejen un recuerdo con foto y aparecerá aquí.</div>`;
      return;
    }
    if (view === "album") {
      resolveAll();
      if (page) renderPage();
      else renderIndex();
    } else {
      renderPhotos();
    }
  }

  let resolving = false;
  let tried = false;
  function resolveAll() {
    if (resolving || tried) return;
    const todo = [];
    const seen = new Set();
    items.forEach((m) => {
      const key = cityKeyOf(m);
      if (Object.prototype.hasOwnProperty.call(cityCache, key) || seen.has(key)) return;
      seen.add(key);
      todo.push(m);
    });
    if (!todo.length) return;
    resolving = true;
    tried = true;
    let timer = null;
    const refresh = () => {
      clearTimeout(timer);
      timer = null;
      if (alive && view === "album" && !page) renderIndex();
    };
    Promise.all(todo.map((m) => resolveCity(m).then(() => {
      if (!timer) timer = setTimeout(refresh, 250);
    }))).then(() => {
      resolving = false;
      refresh();
    });
  }

  render();
}

const ROULETTE_CATS = ["food", "cafe", "sweet", "fun", "bar", "park", "culture", "mall"];
const ROULETTE_FILTERS = [
  { key: "any", label: "Sorpresa", icon: "sparkles", cats: ROULETTE_CATS },
  { key: "food", label: "Comer", icon: "utensils", cats: ["food"] },
  { key: "cafe", label: "Café", icon: "coffee", cats: ["cafe"] },
  { key: "sweet", label: "Postre", icon: "iceCream", cats: ["sweet"] },
  { key: "fun", label: "Cine", icon: "film", cats: ["fun"] },
  { key: "bar", label: "Bar", icon: "drink", cats: ["bar"] },
  { key: "walk", label: "Paseo", icon: "tree", cats: ["park", "culture", "mall"] },
  { key: "wish", label: "Wishlist", icon: "star", cats: [] }
];
const ROULETTE_RADII = [{ km: 3, label: "3 km" }, { km: 8, label: "8 km" }, { km: 30, label: "Toda la ciudad" }];
let placesCache = null;

async function loadPlaces() {
  if (placesCache) return placesCache;
  try {
    const res = await fetch("./data/juarez-lugares.json");
    const j = await res.json();
    placesCache = j.p.map(([x, y, c, name]) => ({ lng: x / 1e5, lat: y / 1e5, cat: j.cats[c], name }));
  } catch (e) {
    placesCache = [];
  }
  return placesCache;
}

function mapPlaces() {
  const seen = new Set();
  return state.map.querySourceFeatures("omt", { sourceLayer: "poi" }).map((f) => {
    const props = f.properties || {};
    const cat = poiCategory(props);
    const name = props["name:es"] || props["name:latin"] || props.name;
    if (!cat || !name || f.geometry.type !== "Point") return null;
    const [lng, lat] = f.geometry.coordinates;
    const key = name + lng.toFixed(3) + lat.toFixed(3);
    if (seen.has(key)) return null;
    seen.add(key);
    return { lng, lat, cat: cat.key, name };
  }).filter(Boolean);
}

async function rouletteCandidates(filter, km) {
  const c = state.map.getCenter();
  const origin = state.myLatLng || { lat: c.lat, lng: c.lng };
  if (filter.key === "wish") {
    return Object.values(state.wishesById).filter((w) => !w.done_at).map((w) => ({ lat: w.lat, lng: w.lng, name: w.place_name || "Lugar de la wishlist", cat: w.cat, wishId: w.id }));
  }
  let list = await loadPlaces();
  if (!list.some((p) => distanceMeters(origin, p) < 30000)) list = mapPlaces();
  return list.filter((p) => filter.cats.includes(p.cat) && distanceMeters(origin, p) <= km * 1000);
}

function wheelSvg() {
  const n = ROULETTE_CATS.length;
  const r = 100;
  const pt = (deg, rad) => {
    const a = ((deg - 90) * Math.PI) / 180;
    return [r + rad * Math.cos(a), r + rad * Math.sin(a)];
  };
  let segs = "";
  ROULETTE_CATS.forEach((key, i) => {
    const cat = catByKey(key);
    const a0 = i * (360 / n) - 180 / n;
    const a1 = a0 + 360 / n;
    const [x0, y0] = pt(a0, 98);
    const [x1, y1] = pt(a1, 98);
    const [cx, cy] = pt(i * (360 / n), 64);
    segs += `<path d="M100 100 L${x0.toFixed(2)} ${y0.toFixed(2)} A98 98 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)} Z" fill="${cat.color}" stroke="rgba(255,255,255,.55)" stroke-width="1"/>`;
    segs += `<g transform="translate(${(cx - 10).toFixed(2)} ${(cy - 10).toFixed(2)}) rotate(${i * (360 / n)} 10 10) scale(0.8333)" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${ICONS[cat.icon]}</g>`;
  });
  let bulbs = "";
  for (let i = 0; i < 24; i++) {
    const [bx, by] = pt(i * 15 + 7.5, 93);
    bulbs += `<circle class="bulb ${i % 2 ? "b2" : ""}" cx="${bx.toFixed(2)}" cy="${by.toFixed(2)}" r="2.2"/>`;
  }
  return `<svg class="wheel" viewBox="0 0 200 200"><circle cx="100" cy="100" r="99" fill="#240b44"/>${segs}<circle cx="100" cy="100" r="98" fill="none" stroke="#fff" stroke-width="3"/>${bulbs}</svg>`;
}

function openRoulette() {
  const hasWishes = Object.values(state.wishesById).some((w) => !w.done_at);
  const filters = ROULETTE_FILTERS.filter((f) => f.key !== "wish" || hasWishes);
  let filter = filters[0];
  let radius = ROULETTE_RADII[1];
  let rotation = 0;
  let spinning = false;
  const recent = [];
  const backdrop = openSheet(`
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <h2>${icon("dice")} Ruleta de cita</h2>
    <div class="sub">¿No saben a dónde ir? Que decida la suerte</div>
    <div class="chip-row compact" id="rl-cats">${filters.map((f, i) => `<button class="chip ${i === 0 ? "active" : ""}" data-key="${f.key}">${icon(f.icon)}${f.label}</button>`).join("")}</div>
    <div class="chip-row compact" id="rl-radius">${ROULETTE_RADII.map((r, i) => `<button class="chip ${i === 1 ? "active" : ""}" data-km="${r.km}">${icon("pin")}${r.label}</button>`).join("")}</div>
    <div class="wheel-wrap" id="rl-wheel">
      <svg class="wheel-pointer" viewBox="0 0 30 38"><path d="M15 37 2 9a13 13 0 1 1 26 0Z" fill="#FFB458" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/><circle cx="15" cy="12" r="4.5" fill="#fff"/></svg>
      ${wheelSvg()}
      <button class="wheel-hub" id="rl-spin">GIRAR</button>
    </div>
    <div id="rl-result"></div>
  `);
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  const wrap = backdrop.querySelector("#rl-wheel");
  const wheel = wrap.querySelector(".wheel");
  const spinBtn = backdrop.querySelector("#rl-spin");
  const result = backdrop.querySelector("#rl-result");
  backdrop.querySelectorAll("#rl-cats .chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      if (spinning) return;
      filter = filters.find((f) => f.key === chip.dataset.key);
      backdrop.querySelectorAll("#rl-cats .chip").forEach((c) => c.classList.toggle("active", c === chip));
    });
  });
  backdrop.querySelectorAll("#rl-radius .chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      if (spinning) return;
      radius = ROULETTE_RADII.find((r) => String(r.km) === chip.dataset.km);
      backdrop.querySelectorAll("#rl-radius .chip").forEach((c) => c.classList.toggle("active", c === chip));
    });
  });

  const spin = async () => {
    if (spinning) return;
    spinning = true;
    spinBtn.disabled = true;
    spinBtn.innerHTML = spinner();
    const candidates = await rouletteCandidates(filter, radius.km);
    if (!candidates.length) {
      spinning = false;
      spinBtn.disabled = false;
      spinBtn.textContent = "GIRAR";
      toast(filter.key === "wish" ? "Su wishlist está vacía" : "No encontramos lugares así cerca. Prueben otra distancia.", "alert", 3400);
      return;
    }
    const fresh = candidates.filter((p) => !recent.includes(p.name));
    const pool = fresh.length ? fresh : candidates;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    recent.push(pick.name);
    if (recent.length > 6) recent.shift();
    const idx = Math.max(0, ROULETTE_CATS.indexOf(pick.cat));
    const seg = 360 / ROULETTE_CATS.length;
    const target = ((360 - idx * seg) % 360) + (Math.random() * 0.6 - 0.3) * seg;
    const current = ((rotation % 360) + 360) % 360;
    rotation += 360 * 6 + ((target - current + 360) % 360);
    result.innerHTML = "";
    spinBtn.textContent = "";
    wrap.classList.add("spinning");
    wheel.style.transform = `rotate(${rotation}deg)`;
    vibrate([15, 60, 15, 60, 15, 90, 15, 120, 15, 160]);
    setTimeout(() => {
      wrap.classList.remove("spinning");
      spinning = false;
      spinBtn.disabled = false;
      spinBtn.textContent = "GIRAR";
      showResult(pick);
    }, 4300);
  };

  const showResult = (p) => {
    const cat = catByKey(p.cat);
    const origin = state.myLatLng;
    const dist = origin ? " · a " + formatDistance(distanceMeters(origin, p)) : "";
    result.innerHTML = `
      <div class="roulette-result">
        <div class="kicker">Su próxima cita</div>
        <div class="poi-head">
          <div class="ico-box poi" style="background:${cat ? cat.color : "var(--purple)"};">${icon(cat ? cat.icon : "star")}</div>
          <div>
            <h2>${escapeHtml(p.name)}</h2>
            <div class="cat">${escapeHtml(cat ? cat.label : "Wishlist")}${dist}</div>
          </div>
        </div>
        <button class="big-btn btn-primary" id="rl-date" style="margin-top:0;">${icon("calendarHeart")}<span>Agendar cita aquí</span></button>
        <div class="btn-row" style="margin-top:10px;">
          <button class="big-btn btn-ghost" id="rl-map">${icon("pin")}<span>Ver mapa</span></button>
          <button class="big-btn btn-ghost" id="rl-again">${icon("rotate")}<span>Otra vez</span></button>
        </div>
      </div>
    `;
    const r = wrap.getBoundingClientRect();
    heartBurst(r.left + r.width / 2, r.top + r.height / 2, 16);
    confetti(50);
    vibrate([40, 30, 80]);
    result.querySelector("#rl-date").addEventListener("click", () => openDateForm({ lat: p.lat, lng: p.lng, name: p.name, catKey: p.cat }));
    result.querySelector("#rl-again").addEventListener("click", spin);
    result.querySelector("#rl-map").addEventListener("click", () => {
      closeSheet();
      state.map.flyTo({ center: [p.lng, p.lat], zoom: 17, duration: 2200, essential: true });
      state.map.once("moveend", () => {
        const pt = screenPoint(p.lat, p.lng);
        heartBurst(pt.x, pt.y, 14);
      });
    });
    setTimeout(() => result.scrollIntoView({ behavior: "smooth", block: "nearest" }), 120);
  };

  spinBtn.addEventListener("click", spin);
}

const extras = { days: {}, caps: {}, missing: new Set(), channel: null, capsGreeted: false };

function myName() {
  const n = (state.me && state.me.name) || localStorage.getItem(LS.name) || "";
  return String(n).replace(/[<>&"'`]/g, "").trim().slice(0, 40);
}

function ymdParts(str) {
  const [y, m, d] = String(str || "").slice(0, 10).split("-").map(Number);
  return y && m && d ? { y, m, d } : null;
}

function todayYmd() {
  const n = new Date();
  return { y: n.getFullYear(), m: n.getMonth() + 1, d: n.getDate() };
}

function utcDays(p) {
  return Math.round(Date.UTC(p.y, p.m - 1, p.d) / 86400000);
}

function clampDay(y, m, d) {
  return Math.min(d, new Date(Date.UTC(y, m, 0)).getUTCDate());
}

function nextOccurrence(dateStr, today = todayYmd()) {
  const o = ymdParts(dateStr);
  if (!o) return null;
  let y = today.y;
  let occ = { y, m: o.m, d: clampDay(y, o.m, o.d) };
  if (utcDays(occ) < utcDays(today)) {
    y += 1;
    occ = { y, m: o.m, d: clampDay(y, o.m, o.d) };
  }
  return { date: occ, until: utcDays(occ) - utcDays(today), years: occ.y - o.y };
}

function togetherSpan(dateStr, today = todayYmd()) {
  const s = ymdParts(dateStr);
  if (!s) return null;
  const days = utcDays(today) - utcDays(s);
  let months = (today.y - s.y) * 12 + (today.m - s.m);
  if (today.d < s.d && today.d !== new Date(Date.UTC(today.y, today.m, 0)).getUTCDate()) months -= 1;
  months = Math.max(0, months);
  const anchorY = s.y + Math.floor((s.m - 1 + months) / 12);
  const anchorM = ((s.m - 1 + months) % 12) + 1;
  const anchor = { y: anchorY, m: anchorM, d: clampDay(anchorY, anchorM, s.d) };
  return { days, years: Math.floor(months / 12), months: months % 12, rest: Math.max(0, utcDays(today) - utcDays(anchor)), totalMonths: months };
}

function spanText(sp) {
  const parts = [];
  if (sp.years) parts.push(`${sp.years} ${sp.years === 1 ? "año" : "años"}`);
  if (sp.months) parts.push(`${sp.months} ${sp.months === 1 ? "mes" : "meses"}`);
  if (sp.rest || !parts.length) parts.push(`${sp.rest} ${sp.rest === 1 ? "día" : "días"}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} y ${parts[parts.length - 1]}` : parts[0];
}

function longDate(p, withYear = true) {
  return new Date(p.y, p.m - 1, p.d).toLocaleDateString("es-MX", withYear ? { day: "numeric", month: "long", year: "numeric" } : { day: "numeric", month: "long" });
}

function untilText(n) {
  if (n === 0) return "Hoy";
  if (n === 1) return "Mañana";
  if (n < 7) return `En ${n} días`;
  if (n < 14) return "En 1 semana";
  if (n < 60) return `En ${Math.round(n / 7)} semanas`;
  return `En ${Math.round(n / 30)} meses`;
}

function togetherDay() {
  return Object.values(extras.days).find((d) => d.kind === "together") || null;
}

function dayTitle(d) {
  if (d.kind === "together") return "Su aniversario";
  if (d.kind === "birthday") {
    if (d.person && d.person === state.deviceId) return "Tu cumpleaños";
    if (d.person && d.person === state.partnerId) return `Cumpleaños de ${partnerLabel()}`;
    return `Cumpleaños de ${d.title || "alguien especial"}`;
  }
  return d.title || "Fecha especial";
}

function dayIcon(d) {
  return d.kind === "together" ? "heart" : d.kind === "birthday" ? "cake" : "calendarHeart";
}

function upcomingDays() {
  return Object.values(extras.days)
    .map((d) => ({ d, n: nextOccurrence(d.day) }))
    .filter((x) => x.n)
    .sort((a, b) => a.n.until - b.n.until || dayTitle(a.d).localeCompare(dayTitle(b.d)));
}

function daySubtitle(x) {
  const { d, n } = x;
  const when = longDate(n.date, false);
  if (d.kind === "together") return n.years > 0 ? `${when} · cumplen ${n.years} ${n.years === 1 ? "año" : "años"}` : when;
  if (d.kind === "birthday") return n.years > 0 && n.years < 120 ? `${when} · cumple ${n.years}` : when;
  return n.years > 0 ? `${when} · ${n.years} ${n.years === 1 ? "año" : "años"}` : when;
}

function daysToday() {
  return upcomingDays().filter((x) => x.n.until === 0);
}

function hubDaysMeta() {
  const t = togetherDay();
  const sp = t && togetherSpan(t.day);
  const today = daysToday();
  if (today.length) return { meta: `Hoy: ${dayTitle(today[0].d)}`, dot: today.length };
  if (sp && sp.days >= 0) return { meta: `${sp.days.toLocaleString("es-MX")} ${sp.days === 1 ? "día" : "días"} juntos`, dot: 0 };
  return { meta: "Aniversario y cumpleaños", dot: 0 };
}

async function loadExtras() {
  if (!state.coupleId) return;
  const [days, caps] = await Promise.all([
    supabase.from("special_days").select("*").eq("couple_id", state.coupleId),
    supabase.from("capsules").select("*").eq("couple_id", state.coupleId)
  ]);
  if (days.error) {
    extras.missing.add("special_days");
  } else {
    extras.missing.delete("special_days");
    extras.days = {};
    (days.data || []).forEach((r) => { extras.days[r.id] = r; });
    greetSpecialDay();
  }
  if (caps.error) {
    extras.missing.add("capsules");
  } else {
    extras.missing.delete("capsules");
    extras.caps = {};
    (caps.data || []).forEach((r) => { extras.caps[r.id] = r; });
    greetCapsules();
  }
}

function greetCapsules() {
  if (extras.capsGreeted) return;
  const unread = capsulesUnread();
  if (!unread.length) return;
  extras.capsGreeted = true;
  setTimeout(() => {
    if (document.querySelector("#active-sheet .caps-sheet, #active-sheet .cap-open")) return;
    toast(unread.length === 1 ? `Su cápsula “${unread[0].title}” ya se puede abrir. Toca aquí` : `${unread.length} cápsulas del tiempo ya se pueden abrir. Toca aquí`, "sparkles", 6000);
    const el = document.getElementById("toast");
    if (el) el.onclick = () => openCapsules();
  }, 3200);
}

function subscribeExtras() {
  if (extras.channel) {
    try { supabase.removeChannel(extras.channel); } catch (e) {}
  }
  const ch = supabase.channel(`extras-${state.coupleId}`);
  extras.channel = ch;
  ch
    .on("postgres_changes", { event: "*", schema: "public", table: "special_days", filter: `couple_id=eq.${state.coupleId}` }, (payload) => {
      const row = payload.new && payload.new.id ? payload.new : null;
      if (payload.eventType === "DELETE") return;
      if (row) {
        const isNew = !extras.days[row.id];
        extras.days[row.id] = row;
        if (isNew && row.created_by !== state.deviceId) toast(`${partnerLabel(true)} agregó una fecha: ${dayTitle(row)}`, "calendarHeart", 3400);
      }
      refreshDaysSheet();
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "capsules", filter: `couple_id=eq.${state.coupleId}` }, (payload) => {
      if (payload.eventType === "DELETE") return;
      const row = payload.new && payload.new.id ? payload.new : null;
      if (!row) return;
      const isNew = !extras.caps[row.id];
      extras.caps[row.id] = row;
      if (isNew && row.created_by !== state.deviceId) toast(`${partnerLabel(true)} selló una cápsula del tiempo. Se abre el ${capsuleWhen(row)}`, "lock", 4200);
      refreshCapsSheet();
    })
    .on("postgres_changes", { event: "DELETE", schema: "public", table: "capsules" }, (payload) => {
      const id = payload.old && payload.old.id;
      if (id && extras.caps[id]) {
        delete extras.caps[id];
        refreshCapsSheet();
      }
    })
    .on("postgres_changes", { event: "DELETE", schema: "public", table: "special_days" }, (payload) => {
      const id = payload.old && payload.old.id;
      if (id && extras.days[id]) {
        delete extras.days[id];
        refreshDaysSheet();
      }
    })
    .subscribe();
}

function refreshDaysSheet() {
  const open = document.querySelector("#active-sheet .days-sheet");
  if (open && !document.querySelector("#active-sheet .days-form")) openSpecialDays(true);
}

function greetSpecialDay() {
  const today = daysToday();
  if (!today.length) return;
  const key = `np_days_greet_${localDateValue(new Date())}`;
  if (localStorage.getItem(key)) return;
  localStorage.setItem(key, "1");
  const x = today[0];
  const msg = x.d.kind === "together"
    ? `¡Feliz aniversario! Hoy cumplen ${x.n.years} ${x.n.years === 1 ? "año" : "años"} juntos`
    : x.d.kind === "birthday" && x.d.person === state.deviceId
      ? "¡Feliz cumpleaños! Que tengas un día precioso"
      : `Hoy: ${dayTitle(x.d)}`;
  setTimeout(() => {
    toast(msg, x.d.kind === "birthday" ? "cake" : "heart", 5000);
    confetti(70);
  }, 1800);
}

function openSpecialDays(quiet = false) {
  if (extras.missing.has("special_days")) {
    openSheet(`
      <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
      <h2>${icon("calendarHeart")} Fechas importantes</h2>
      <div class="sub">Esta función necesita una actualización de la base de datos. Pídele a quien administra la app que vuelva a correr schema.sql en Supabase.</div>
    `).querySelector("#close-detail").addEventListener("click", closeSheet);
    return;
  }
  const t = togetherDay();
  const sp = t && togetherSpan(t.day);
  const list = upcomingDays();
  const nextAnniv = t ? nextOccurrence(t.day) : null;
  const hero = t && sp && sp.days >= 0
    ? `<div class="days-hero">
        <div class="dh-k">Llevan juntos</div>
        <div class="dh-n" data-count="${sp.days}">${quiet ? sp.days.toLocaleString("es-MX") : "0"}</div>
        <div class="dh-u">${sp.days === 1 ? "día" : "días"}</div>
        <div class="dh-s">${escapeHtml(spanText(sp))}</div>
        <div class="dh-f">Desde el ${escapeHtml(longDate(ymdParts(t.day)))}</div>
        ${nextAnniv && nextAnniv.years > 0 ? `<div class="dh-next">${icon("heart", true)}${nextAnniv.until === 0 ? `Hoy cumplen ${nextAnniv.years} ${nextAnniv.years === 1 ? "año" : "años"}` : `${nextAnniv.years}° aniversario ${untilText(nextAnniv.until).toLowerCase()}`}</div>` : ""}
        <button type="button" class="dh-edit" id="days-edit-together" aria-label="Cambiar fecha">${icon("sliders")}</button>
      </div>`
    : `<div class="days-hero empty">
        <div class="dh-k">¿Desde cuándo están juntos?</div>
        <div class="dh-s">Pongan la fecha en que empezaron y verán cuántos días llevan, con aviso antes de cada aniversario.</div>
        <button type="button" class="big-btn btn-primary" id="days-set-together">${icon("heart")}<span>Poner nuestra fecha</span></button>
      </div>`;
  const rows = list.filter((x) => x.d.kind !== "together" || (x.n.years > 0)).map((x, i) => `
    <button type="button" class="day-row${x.n.until === 0 ? " today" : ""}" data-day="${x.d.id}" style="animation-delay:${0.06 + Math.min(i, 10) * 0.04}s">
      <div class="ico-box ${x.d.kind === "birthday" ? "instant" : x.d.kind === "together" ? "" : "date"}">${icon(dayIcon(x.d), x.d.kind === "together")}</div>
      <div class="dr-main">
        <div class="label">${escapeHtml(dayTitle(x.d))}</div>
        <div class="desc">${escapeHtml(daySubtitle(x))}</div>
      </div>
      <span class="dr-pill${x.n.until <= 7 ? " soon" : ""}">${escapeHtml(untilText(x.n.until))}</span>
    </button>`).join("");
  const backdrop = openSheet(`
    <div class="days-sheet">
      <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
      <h2>${icon("calendarHeart")} Fechas importantes</h2>
      <div class="sub">Les avisamos una semana antes, un día antes y el mismo día</div>
      ${hero}
      ${rows ? `<div class="list-title">Próximas fechas</div><div class="day-list">${rows}</div>` : ""}
      <button type="button" class="big-btn btn-ghost" id="days-add">${icon("plus")}<span>Agregar cumpleaños o fecha</span></button>
    </div>
  `);
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  const setT = backdrop.querySelector("#days-set-together") || backdrop.querySelector("#days-edit-together");
  if (setT) setT.addEventListener("click", () => openDayForm(t || { kind: "together" }));
  backdrop.querySelector("#days-add").addEventListener("click", () => openDayForm({ kind: "birthday" }));
  backdrop.querySelectorAll("[data-day]").forEach((el) => el.addEventListener("click", () => openDayForm(extras.days[el.dataset.day])));
  const num = backdrop.querySelector(".dh-n");
  if (num && !quiet) {
    const target = Number(num.dataset.count) || 0;
    const t0 = performance.now();
    const dur = Math.min(1600, 500 + target / 4);
    const step = (now) => {
      const k = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      num.textContent = Math.round(target * e).toLocaleString("es-MX");
      if (k < 1 && num.isConnected) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
}

function openDayForm(row) {
  const editing = !!row.id;
  let kind = row.kind || "birthday";
  let person = row.person === state.deviceId ? "me" : row.person && row.person === state.partnerId ? "partner" : row.kind === "birthday" && editing ? "other" : "me";
  const partner = partnerLabel();
  const todayStr = localDateValue(new Date());
  const backdrop = openSheet(`
    <div class="days-form">
      <h2>${icon(kind === "together" ? "heart" : "calendarHeart", kind === "together")} ${kind === "together" ? "Nuestra fecha" : editing ? "Editar fecha" : "Nueva fecha"}</h2>
      <div class="sub">${kind === "together" ? "El día en que empezó su historia" : "Les avisaremos a los dos antes de que llegue"}</div>
      ${kind === "together" ? "" : `
      <div class="chip-row" id="day-kind">
        <button type="button" class="chip" data-kind="birthday">${icon("cake")}Cumpleaños</button>
        <button type="button" class="chip" data-kind="custom">${icon("calendarHeart")}Otra fecha</button>
      </div>
      <div id="day-person-box">
        <div class="field"><label>¿De quién?</label>
          <div class="chip-row" id="day-person">
            <button type="button" class="chip" data-person="me">Mío</button>
            <button type="button" class="chip" data-person="partner">De ${escapeHtml(partner)}</button>
            <button type="button" class="chip" data-person="other">Otra persona</button>
          </div>
        </div>
      </div>
      <div class="field" id="day-title-box">
        <label id="day-title-label">Nombre</label>
        <input type="text" id="day-title" maxlength="50" value="${escapeHtml(row.kind !== "together" && !(row.person) ? row.title || "" : "")}" autocomplete="off">
      </div>`}
      <div class="field">
        <label>${kind === "together" ? "¿Desde cuándo están juntos?" : "Fecha"}</label>
        <input type="date" id="day-date" value="${escapeHtml(String(row.day || "").slice(0, 10))}" max="${kind === "together" ? todayStr : ""}">
      </div>
      <div class="form-err" id="day-err"></div>
      <button type="button" class="big-btn btn-primary" id="day-save">${icon("check")}<span>Guardar</span></button>
      ${editing ? `<button type="button" class="big-btn btn-ghost btn-danger" id="day-del">${icon("trash")}<span>Quitar fecha</span></button>` : ""}
      <button type="button" class="big-btn btn-ghost" id="day-back">Volver</button>
    </div>
  `);
  const $b = (sel) => backdrop.querySelector(sel);
  const paint = () => {
    if (kind === "together") return;
    backdrop.querySelectorAll("[data-kind]").forEach((b) => b.classList.toggle("active", b.dataset.kind === kind));
    backdrop.querySelectorAll("[data-person]").forEach((b) => b.classList.toggle("active", b.dataset.person === person));
    $b("#day-person-box").style.display = kind === "birthday" ? "" : "none";
    const showTitle = kind === "custom" || person === "other";
    $b("#day-title-box").style.display = showTitle ? "" : "none";
    $b("#day-title-label").textContent = kind === "custom" ? "¿Qué celebran?" : "Nombre";
    $b("#day-title").placeholder = kind === "custom" ? "Ej. Nuestra primera cita, el día que nos mudamos" : "Ej. Mamá, Sofi";
  };
  backdrop.querySelectorAll("input").forEach((el) => el.addEventListener("input", () => { $b("#day-err").textContent = ""; }));
  backdrop.querySelectorAll("[data-kind]").forEach((b) => b.addEventListener("click", () => { kind = b.dataset.kind; paint(); }));
  backdrop.querySelectorAll("[data-person]").forEach((b) => b.addEventListener("click", () => { person = b.dataset.person; paint(); }));
  paint();
  $b("#day-back").addEventListener("click", () => openSpecialDays(true));
  $b("#day-save").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const err = $b("#day-err");
    err.textContent = "";
    const day = $b("#day-date").value;
    if (!ymdParts(day)) {
      err.textContent = "Elige la fecha";
      return;
    }
    if (kind === "together" && day > todayStr) {
      err.textContent = "La fecha no puede ser en el futuro";
      return;
    }
    const titleEl = $b("#day-title");
    const title = titleEl ? titleEl.value.replace(/[<>]/g, "").trim().slice(0, 50) : "";
    const payload = { kind, day, title: null, person: null };
    if (kind === "birthday") {
      if (person === "me") payload.person = state.deviceId;
      else if (person === "partner") {
        if (!state.partnerId) {
          err.textContent = "Tu pareja todavía no se une al mapa";
          return;
        }
        payload.person = state.partnerId;
      } else {
        if (!title) {
          err.textContent = "Escribe de quién es el cumpleaños";
          return;
        }
        payload.title = title;
      }
    } else if (kind === "custom") {
      if (!title) {
        err.textContent = "Escribe qué celebran";
        return;
      }
      payload.title = title;
    }
    btn.disabled = true;
    btn.innerHTML = spinner();
    const q = editing
      ? supabase.from("special_days").update(payload).eq("id", row.id).select().single()
      : supabase.from("special_days").insert({ ...payload, couple_id: state.coupleId, created_by: state.deviceId }).select().single();
    const { data, error } = await q;
    if (error || !data) {
      btn.disabled = false;
      btn.innerHTML = `${icon("check")}<span>Guardar</span>`;
      err.textContent = error && String(error.code) === "23505" ? "Ya tienen su fecha de inicio, edítala desde arriba" : saveErrorText(error, "No se pudo guardar. Intenta de nuevo");
      return;
    }
    extras.days[data.id] = data;
    vibrate(30);
    if (kind === "together" && !editing) {
      confetti(80);
      toast("¡Listo! Ahora cuentan sus días juntos", "heart", 3200);
    } else {
      toast("Fecha guardada", "calendarHeart");
    }
    openSpecialDays(kind !== "together");
  });
  const del = $b("#day-del");
  if (del) del.addEventListener("click", async () => {
    del.disabled = true;
    del.innerHTML = spinner();
    const { error } = await supabase.from("special_days").delete().eq("id", row.id);
    if (error) {
      del.disabled = false;
      del.innerHTML = `${icon("trash")}<span>Quitar fecha</span>`;
      toast("No se pudo quitar", "alert");
      return;
    }
    delete extras.days[row.id];
    toast("Fecha quitada", "trash");
    openSpecialDays(true);
  });
}

function capsuleList() {
  return Object.values(extras.caps).sort((a, b) => new Date(a.open_at) - new Date(b.open_at));
}

function capsuleReady(c) {
  return new Date(c.open_at).getTime() <= Date.now();
}

function capsulesUnread() {
  return capsuleList().filter((c) => capsuleReady(c) && !c.opened_at);
}

function capsuleWhen(c) {
  return new Date(c.open_at).toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric" });
}

function capsuleCountdown(c) {
  const ms = new Date(c.open_at).getTime() - Date.now();
  if (ms <= 0) return "Lista para abrir";
  const days = Math.ceil(ms / 86400000);
  if (days <= 1) {
    const h = Math.max(1, Math.ceil(ms / 3600000));
    return `Se abre en ${h} ${h === 1 ? "hora" : "horas"}`;
  }
  if (days < 60) return `Faltan ${days} días`;
  const months = Math.round(days / 30.4);
  if (months < 24) return `Faltan ${months} meses`;
  return `Faltan ${Math.round(days / 365)} años`;
}

function hubCapsMeta() {
  const unread = capsulesUnread();
  if (unread.length) return { meta: unread.length === 1 ? "Una está lista para abrir" : `${unread.length} listas para abrir`, dot: unread.length };
  const sealed = capsuleList().filter((c) => !capsuleReady(c));
  if (sealed.length) return { meta: `${sealed.length} ${sealed.length === 1 ? "sellada" : "selladas"} · ${capsuleCountdown(sealed[0]).toLowerCase()}`, dot: 0 };
  return { meta: "Cartas para el futuro", dot: 0 };
}

function byWho(deviceId) {
  return deviceId === state.deviceId ? "ti" : partnerLabel();
}

function openCapsules() {
  if (extras.missing.has("capsules")) {
    openSheet(`
      <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
      <h2>${icon("lock")} Cápsulas del tiempo</h2>
      <div class="sub">Esta función necesita una actualización de la base de datos. Pídele a quien administra la app que vuelva a correr schema.sql en Supabase.</div>
    `).querySelector("#close-detail").addEventListener("click", closeSheet);
    return;
  }
  const all = capsuleList();
  const ready = all.filter((c) => capsuleReady(c) && !c.opened_at);
  const sealed = all.filter((c) => !capsuleReady(c));
  const opened = all.filter((c) => capsuleReady(c) && c.opened_at).sort((a, b) => new Date(b.open_at) - new Date(a.open_at));
  const card = (c, i, kind) => `
    <button type="button" class="cap-card ${kind}" data-cap="${c.id}" style="animation-delay:${0.06 + Math.min(i, 10) * 0.05}s">
      <span class="cap-seal">${icon(kind === "sealed" ? "lock" : kind === "ready" ? "sparkles" : "letter")}</span>
      <span class="cap-main">
        <span class="cap-t">${escapeHtml(c.title)}</span>
        <span class="cap-d">${kind === "opened" ? `Se abrió el ${escapeHtml(capsuleWhen(c))}` : `Se abre el ${escapeHtml(capsuleWhen(c))}`} · de ${escapeHtml(byWho(c.created_by))}</span>
      </span>
      <span class="cap-pill">${kind === "opened" ? "Leer" : escapeHtml(capsuleCountdown(c))}</span>
    </button>`;
  let i = 0;
  const section = (title, list, kind) => list.length ? `<div class="list-title">${title}</div><div class="cap-list">${list.map((c) => card(c, i++, kind)).join("")}</div>` : "";
  const body = all.length
    ? `${section("Listas para abrir", ready, "ready")}${section("Selladas", sealed, "sealed")}${section("Abiertas", opened, "opened")}`
    : `<div class="cap-empty">
        <div class="cap-env">${icon("letter")}</div>
        <p>Escríbanse una carta, guarden una foto y elijan cuándo se abre. Hasta ese día nadie puede verla, ni quien la escribió.</p>
      </div>`;
  const backdrop = openSheet(`
    <div class="caps-sheet">
      <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
      <h2>${icon("lock")} Cápsulas del tiempo</h2>
      <div class="sub">Mensajes que se abren en una fecha futura</div>
      ${body}
      <button type="button" class="big-btn btn-primary" id="cap-new">${icon("plus")}<span>Sellar una cápsula</span></button>
    </div>
  `);
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  backdrop.querySelector("#cap-new").addEventListener("click", () => openCapsuleForm());
  backdrop.querySelectorAll("[data-cap]").forEach((el) => el.addEventListener("click", () => openCapsule(extras.caps[el.dataset.cap])));
}

function refreshCapsSheet() {
  if (document.querySelector("#active-sheet .caps-sheet")) openCapsules();
}

function capsuleQuickDates() {
  const now = new Date();
  const add = (months) => {
    const d = new Date(now.getFullYear(), now.getMonth() + months, now.getDate());
    return localDateValue(d);
  };
  const out = [
    { label: "En 1 mes", value: add(1) },
    { label: "En 6 meses", value: add(6) },
    { label: "En 1 año", value: add(12) }
  ];
  const t = togetherDay();
  const n = t && nextOccurrence(t.day);
  if (n && n.until > 0) out.push({ label: "Próximo aniversario", value: `${n.date.y}-${pad2(n.date.m)}-${pad2(n.date.d)}` });
  let v = new Date(now.getFullYear(), 1, 14);
  if (v <= now) v = new Date(now.getFullYear() + 1, 1, 14);
  out.push({ label: "14 de febrero", value: localDateValue(v) });
  return out;
}

function openCapsuleForm() {
  let photoFile = null;
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const quick = capsuleQuickDates();
  const backdrop = openSheet(`
    <h2>${icon("lock")} Nueva cápsula</h2>
    <div class="sub">Nadie podrá verla hasta el día que elijan</div>
    <div class="field">
      <label>¿Para cuándo es?</label>
      <input type="text" id="cap-title" maxlength="80" placeholder="Ej. Para nuestro aniversario" autocomplete="off">
    </div>
    <div class="field">
      <label>Tu carta</label>
      <textarea id="cap-body" class="cap-letter" maxlength="4000" placeholder="Querido yo del futuro…"></textarea>
    </div>
    <div class="field">
      <div class="photo-pick" id="cap-photo">
        <span class="big-ico">${icon("camera")}</span>
        <div>Agregar una foto (opcional)</div>
      </div>
      <input type="file" accept="image/*" id="cap-file" style="display:none;">
    </div>
    <div class="field">
      <label>Se abre el</label>
      <div class="chip-row cap-quick">${quick.map((q) => `<button type="button" class="chip" data-q="${q.value}">${escapeHtml(q.label)}</button>`).join("")}</div>
      <input type="date" id="cap-date" min="${localDateValue(tomorrow)}" value="${quick[2].value}">
    </div>
    <div class="form-err" id="cap-err"></div>
    <button type="button" class="big-btn btn-primary" id="cap-save">${icon("lock")}<span>Sellar cápsula</span></button>
    <button type="button" class="big-btn btn-ghost" id="cap-back">Volver</button>
  `);
  const $b = (sel) => backdrop.querySelector(sel);
  const dateEl = $b("#cap-date");
  const paintQuick = () => backdrop.querySelectorAll("[data-q]").forEach((b) => b.classList.toggle("active", b.dataset.q === dateEl.value));
  backdrop.querySelectorAll("[data-q]").forEach((b) => b.addEventListener("click", () => { dateEl.value = b.dataset.q; paintQuick(); }));
  dateEl.addEventListener("input", paintQuick);
  paintQuick();
  backdrop.querySelectorAll("input, textarea").forEach((el) => el.addEventListener("input", () => { $b("#cap-err").textContent = ""; }));
  const pick = $b("#cap-photo");
  const fileInput = $b("#cap-file");
  pick.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    const f = fileInput.files[0];
    if (!f) return;
    photoFile = f;
    const reader = new FileReader();
    reader.onload = () => {
      pick.style.backgroundImage = `url(${reader.result})`;
      pick.innerHTML = "";
      pick.classList.add("has-photo");
    };
    reader.readAsDataURL(f);
  });
  $b("#cap-back").addEventListener("click", openCapsules);
  $b("#cap-save").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const err = $b("#cap-err");
    const title = $b("#cap-title").value.replace(/[<>]/g, "").trim().slice(0, 80);
    const body = $b("#cap-body").value.trim().slice(0, 4000);
    const day = dateEl.value;
    const p = ymdParts(day);
    if (!title) {
      err.textContent = "Ponle un nombre a la cápsula";
      return;
    }
    if (!body && !photoFile) {
      err.textContent = "Escribe una carta o agrega una foto";
      return;
    }
    if (!p) {
      err.textContent = "Elige cuándo se abre";
      return;
    }
    const openAt = new Date(p.y, p.m - 1, p.d, 0, 0, 0);
    if (openAt.getTime() <= Date.now() + 3600000) {
      err.textContent = "La fecha tiene que ser a partir de mañana";
      return;
    }
    btn.disabled = true;
    btn.innerHTML = spinner();
    let capId = null;
    try {
      const { data: cap, error } = await supabase.from("capsules").insert({
        couple_id: state.coupleId,
        created_by: state.deviceId,
        title,
        open_at: openAt.toISOString(),
        has_photo: !!photoFile
      }).select().single();
      if (error || !cap) throw error || new Error("insert");
      capId = cap.id;
      let photoUrl = null;
      if (photoFile) {
        const path = `${state.coupleId}/cap-${cap.id}-${uid()}.jpg`;
        const blob = await compressImage(photoFile);
        photoUrl = await putFile(path, blob, "image/jpeg");
      }
      const { error: cErr } = await supabase.from("capsule_contents").insert({ capsule_id: cap.id, body: body || null, photo_url: photoUrl });
      if (cErr) throw cErr;
      extras.caps[cap.id] = cap;
      vibrate([30, 40, 60]);
      sealAnimation(title, capsuleWhen(cap));
    } catch (ex) {
      if (capId) {
        try { await supabase.from("capsules").delete().eq("id", capId); } catch (e2) {}
      }
      btn.disabled = false;
      btn.innerHTML = `${icon("lock")}<span>Sellar cápsula</span>`;
      err.textContent = saveErrorText(ex, "No se pudo sellar. Intenta de nuevo");
    }
  });
}

function sealAnimation(title, when) {
  const backdrop = openSheet(`
    <div class="cap-sealing">
      <div class="cap-env big">${icon("letter")}<span class="wax">${icon("heart", true)}</span></div>
      <h2 class="center">Cápsula sellada</h2>
      <div class="sub center">“${escapeHtml(title)}” se abrirá el ${escapeHtml(when)}. Les avisaremos ese día.</div>
      <button type="button" class="big-btn btn-primary" id="cap-done">${icon("check")}<span>Listo</span></button>
    </div>
  `);
  backdrop.querySelector("#cap-done").addEventListener("click", openCapsules);
}

async function openCapsule(c) {
  if (!c) return;
  if (!capsuleReady(c)) {
    const mine = c.created_by === state.deviceId;
    const backdrop = openSheet(`
      <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
      <div class="cap-locked">
        <div class="cap-env big locked">${icon("letter")}<span class="wax">${icon("lock")}</span></div>
        <h2 class="center">${escapeHtml(c.title)}</h2>
        <div class="sub center">${c.created_by === state.deviceId ? "La sellaste" : `La selló ${escapeHtml(partnerLabel())}`} el ${escapeHtml(capsuleWhen({ open_at: c.created_at }))}. Se abre el ${escapeHtml(capsuleWhen(c))}.</div>
        <div class="cap-count">${escapeHtml(capsuleCountdown(c))}</div>
      </div>
      ${mine ? `<button type="button" class="big-btn btn-ghost btn-danger" id="cap-del">${icon("trash")}<span>Romper cápsula</span></button>` : ""}
      <button type="button" class="big-btn btn-ghost" id="cap-back">Volver</button>
    `);
    backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
    backdrop.querySelector("#cap-back").addEventListener("click", openCapsules);
    const del = backdrop.querySelector("#cap-del");
    if (del) del.addEventListener("click", () => confirmBreakCapsule(c));
    return;
  }
  const first = !c.opened_at;
  const backdrop = openSheet(`
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <div class="cap-open${first ? " first" : ""}" id="cap-open">
      <div class="cap-env big">${icon("letter")}<span class="wax">${icon("heart", true)}</span></div>
      <div class="loading-line">${spinner()}</div>
    </div>
  `);
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  const { data, error } = await supabase.from("capsule_contents").select("*").eq("capsule_id", c.id).maybeSingle();
  const box = backdrop.querySelector("#cap-open");
  if (!box || !box.isConnected) return;
  if (error || !data) {
    box.innerHTML = `<h2 class="center">${escapeHtml(c.title)}</h2><div class="sub center">${error ? "No se pudo abrir. Revisa tu conexión e intenta de nuevo." : "Todavía no se puede abrir. Intenta en unos minutos."}</div>`;
    return;
  }
  const reveal = () => {
    box.innerHTML = `
      <div class="cap-paper">
        <div class="cap-k">${icon("lock")}Sellada el ${escapeHtml(capsuleWhen({ open_at: c.created_at }))} por ${escapeHtml(byWho(c.created_by))}</div>
        <h2 class="cap-title">${escapeHtml(c.title)}</h2>
        ${data.photo_url && safeUrl(data.photo_url) ? `<button type="button" class="cap-photo" id="cap-photo-open"><img data-media="${escapeHtml(data.photo_url)}" alt=""></button>` : ""}
        ${data.body ? `<div class="cap-text">${escapeHtml(data.body)}</div>` : ""}
        <div class="cap-sign">— ${escapeHtml(c.created_by === state.deviceId ? myName() || "Tú" : partnerLabel(true))}</div>
      </div>
      <button type="button" class="big-btn btn-ghost" id="cap-back">Volver a las cápsulas</button>
    `;
    box.querySelector("#cap-back").addEventListener("click", openCapsules);
    const ph = box.querySelector("#cap-photo-open");
    if (ph) ph.addEventListener("click", () => openLightbox(data.photo_url, ph.querySelector("img"), `<div class="meta">${escapeHtml(c.title)}</div>`));
  };
  if (first) {
    box.classList.add("breaking");
    vibrate([40, 60, 40, 60, 120]);
    setTimeout(() => {
      reveal();
      confetti(90);
      heartBurst();
    }, 1300);
    const at = new Date().toISOString();
    extras.caps[c.id] = { ...c, opened_at: at };
    supabase.from("capsules").update({ opened_at: at }).eq("id", c.id).then(() => {});
  } else {
    reveal();
  }
}

function confirmBreakCapsule(c) {
  const backdrop = openSheet(`
    <h2>¿Romper la cápsula?</h2>
    <div class="sub">Se borrará “${escapeHtml(c.title)}” sin abrirse. No se puede deshacer.</div>
    <div class="btn-row">
      <button class="big-btn btn-ghost" id="cap-keep">No, dejarla</button>
      <button class="big-btn btn-primary" id="cap-break">Sí, romper</button>
    </div>
  `);
  backdrop.querySelector("#cap-keep").addEventListener("click", () => openCapsule(c));
  backdrop.querySelector("#cap-break").addEventListener("click", async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    b.innerHTML = spinner();
    const { error } = await supabase.from("capsules").delete().eq("id", c.id);
    if (error) {
      toast("No se pudo borrar", "alert");
      b.disabled = false;
      b.textContent = "Sí, romper";
      return;
    }
    delete extras.caps[c.id];
    toast("Cápsula borrada", "trash");
    openCapsules();
  });
}

const WRAP_MS = 6500;
const MONTHS_LONG = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

function wrappedDefaultYear() {
  const now = new Date();
  return now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
}

function wrappedYears() {
  const now = new Date().getFullYear();
  const created = state.couple && state.couple.created_at ? new Date(state.couple.created_at).getFullYear() : now;
  const out = [];
  for (let y = now; y >= Math.min(created, now); y--) out.push(y);
  return out.slice(0, 6);
}

function inYear(iso, y) {
  return !!iso && new Date(iso).getFullYear() === y;
}

function placeKey(m) {
  const n = String(m.place_name || "").trim().toLowerCase();
  return n ? `n:${n}` : `c:${Number(m.lat).toFixed(3)},${Number(m.lng).toFixed(3)}`;
}

async function wrappedStats(y) {
  const mems = Object.values(state.memoriesById).filter((m) => inYear(m.created_at, y)).sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  const photos = mems.filter((m) => m.photo_url && safeUrl(m.photo_url));
  const months = new Array(12).fill(0);
  mems.forEach((m) => { months[new Date(m.created_at).getMonth()] += 1; });
  const maxMonth = Math.max(...months);
  const topMonthIdx = maxMonth > 1 && months.filter((n) => n === maxMonth).length === 1 ? months.indexOf(maxMonth) : -1;
  const places = new Map();
  mems.forEach((m) => {
    const k = placeKey(m);
    if (!places.has(k)) places.set(k, { name: m.place_name || null, count: 0, m });
    places.get(k).count += 1;
  });
  const fav = [...places.values()].sort((a, b) => b.count - a.count)[0] || null;
  const cities = new Map();
  mems.forEach((m) => {
    const e = cityCache[cityKeyOf(m)];
    if (!e) return;
    const id = `${e.c}|${e.r}|${e.k}`.toLowerCase();
    if (!cities.has(id)) cities.set(id, { name: e.c, count: 0 });
    cities.get(id).count += 1;
  });
  const missions = Object.values(state.missionsById).filter((m) => m.status === "completed" && inYear(m.completed_at || m.created_at, y));
  const mineDone = missions.filter((m) => m.assigned_to === state.deviceId).length;
  const dates = Object.values(state.datesById).filter((d) => d.status === "accepted" && inYear(d.starts_at, y));
  const wishes = Object.values(state.wishesById).filter((w) => w.done_at && inYear(w.done_at, y));
  const fullDays = [...state.streakDays.keys()].filter((d) => d.startsWith(`${y}-`) && state.streakDays.get(d).size >= 2).sort();
  let best = 0;
  let run = 0;
  let prev = null;
  fullDays.forEach((d) => {
    run = prev && shiftDay(prev, 1) === d ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  });
  let messages = null;
  try {
    const { count, error } = await supabase.from("snaps").select("id", { count: "exact", head: true }).eq("couple_id", state.coupleId).gte("created_at", new Date(y, 0, 1).toISOString()).lt("created_at", new Date(y + 1, 0, 1).toISOString());
    if (!error && typeof count === "number") messages = count;
  } catch (e) {}
  const capsOpened = Object.values(extras.caps || {}).filter((c) => c.opened_at && inYear(c.open_at, y)).length;
  return {
    y, mems, photos, months, topMonthIdx, fav, cities: [...cities.values()].sort((a, b) => b.count - a.count),
    missions: missions.length, mineDone, dates: dates.length, wishes: wishes.length, streakBest: best, streakDays: fullDays.length, messages, capsOpened,
    first: photos[0] || mems[0] || null
  };
}

function wrappedSlides(st) {
  const p = partnerLabel();
  const slides = [];
  slides.push({ cls: "w-intro", kicker: "Nuestro Mapa", big: String(st.y), unit: "Su año juntos", sub: st.mems.length ? "Toca para ver lo que vivieron" : "Todavía no hay recuerdos de este año, pero esto apenas empieza" });
  if (st.mems.length) {
    slides.push({ cls: "w-a", kicker: "Este año guardaron", big: st.mems.length, unit: st.mems.length === 1 ? "recuerdo" : "recuerdos", sub: [st.photos.length ? `${st.photos.length} con foto` : "", st.topMonthIdx >= 0 ? `${MONTHS_LONG[st.topMonthIdx]} fue su mes más intenso` : ""].filter(Boolean).join(" · ") });
  }
  if (st.first && st.first.photo_url && safeUrl(st.first.photo_url)) {
    slides.push({ cls: "w-photo", photo: st.first.photo_url, kicker: "Su primer recuerdo del año", big: new Date(st.first.created_at).toLocaleDateString("es-MX", { day: "numeric", month: "long" }), unit: st.first.place_name || "", sub: st.first.note ? `“${st.first.note.slice(0, 90)}”` : "", noShare: true });
  }
  if (st.cities.length) {
    slides.push({ cls: "w-b", kicker: "Dejaron recuerdos en", big: st.cities.length, unit: st.cities.length === 1 ? "ciudad" : "ciudades", sub: st.cities.slice(0, 4).map((c) => c.name).join(" · ") });
  }
  if (st.fav && st.fav.count >= 2) {
    slides.push({ cls: "w-c", kicker: "El lugar al que más volvieron", big: `${st.fav.count} veces`, unit: st.fav.name || "Su lugar favorito", sub: "Ya es oficialmente suyo" });
  }
  if (st.missions) {
    const who = st.mineDone * 2 > st.missions ? "Tú cumpliste la mayoría" : st.mineDone * 2 < st.missions ? `${p} cumplió la mayoría` : "Empate perfecto entre los dos";
    slides.push({ cls: "w-d", kicker: "Misiones cumplidas", big: st.missions, unit: st.missions === 1 ? "misión" : "misiones", sub: who });
  }
  if (st.streakBest) {
    slides.push({ cls: "w-e", kicker: "Su racha más larga", big: st.streakBest, unit: st.streakBest === 1 ? "día seguido" : "días seguidos", sub: `${st.streakDays} ${st.streakDays === 1 ? "día" : "días"} con chispa de los dos este año` });
  }
  if (st.dates || st.wishes) {
    slides.push({ cls: "w-f", kicker: "Salieron juntos", big: st.dates, unit: st.dates === 1 ? "cita" : "citas", sub: st.wishes ? `y cumplieron ${st.wishes} ${st.wishes === 1 ? "lugar" : "lugares"} de su wishlist` : "" });
  }
  if (st.messages) {
    slides.push({ cls: "w-g", kicker: "Se mandaron", big: st.messages.toLocaleString("es-MX"), unit: st.messages === 1 ? "mensaje" : "mensajes", sub: "entre chispas, fotos y notas de voz" });
  }
  const stats = [
    [st.mems.length, "recuerdos"], [st.cities.length, st.cities.length === 1 ? "ciudad" : "ciudades"], [st.missions, "misiones"],
    [st.streakBest, "días de racha"], [st.dates, "citas"], [st.messages || 0, "mensajes"]
  ].filter(([n], k) => k === 0 || Number(n) > 0);
  slides.push({ cls: "w-end", kicker: `Su ${st.y} en Nuestro Mapa`, summary: stats, sub: `${myName() || "Tú"} & ${p}` });
  return slides;
}

function wrappedSlideHtml(s, i) {
  const inner = s.summary
    ? `<div class="w-k">${escapeHtml(s.kicker)}</div>
       <div class="w-grid">${s.summary.map(([n, l]) => `<div><b>${escapeHtml(String(Number(n) ? Number(n).toLocaleString("es-MX") : n))}</b><span>${escapeHtml(l)}</span></div>`).join("")}</div>
       <div class="w-sign">${escapeHtml(s.sub)}</div>`
    : `${s.photo ? `<div class="w-ph"><img data-media="${escapeHtml(s.photo)}" alt=""></div>` : ""}
       <div class="w-k">${escapeHtml(s.kicker)}</div>
       <div class="w-big">${escapeHtml(String(s.big))}</div>
       ${s.unit ? `<div class="w-unit">${escapeHtml(s.unit)}</div>` : ""}
       ${s.sub ? `<div class="w-sub">${escapeHtml(s.sub)}</div>` : ""}`;
  return `<section class="w-slide ${s.cls}" data-i="${i}"><div class="w-body">${inner}</div></section>`;
}

async function openWrapped(year = wrappedDefaultYear()) {
  const el = document.createElement("div");
  el.className = "wrapped";
  el.innerHTML = `<div class="w-loading"><span class="alb-spin"></span><span id="w-load-t">Preparando su ${year}…</span><button type="button" class="w-skip" id="w-skip">Saltar</button></div><button class="ic-round w-close" type="button" aria-label="Cerrar">${icon("x")}</button>`;
  document.body.appendChild(el);
  let closed = false;
  let skip = false;
  const close = () => {
    if (closed) return;
    closed = true;
    el.classList.add("closing");
    setTimeout(() => el.remove(), 300);
  };
  el.querySelector(".w-close").addEventListener("click", (e) => { e.stopPropagation(); close(); });
  el.querySelector("#w-skip").addEventListener("click", (e) => { e.stopPropagation(); skip = true; });
  const todo = [];
  const seen = new Set();
  Object.values(state.memoriesById).filter((m) => inYear(m.created_at, year)).forEach((m) => {
    const k = cityKeyOf(m);
    if (Object.prototype.hasOwnProperty.call(cityCache, k) || seen.has(k)) return;
    seen.add(k);
    todo.push(m);
  });
  if (todo.length) {
    el.querySelector("#w-skip").classList.add("show");
    let done = 0;
    for (const m of todo) {
      if (closed || skip) break;
      await resolveCity(m);
      done += 1;
      const t = el.querySelector("#w-load-t");
      if (t) t.textContent = `Ubicando sus lugares… ${done} de ${todo.length}`;
    }
  }
  if (closed) return;
  const st = await wrappedStats(year);
  if (closed) return;
  const slides = wrappedSlides(st);
  const years = wrappedYears();
  el.innerHTML = `
    <div class="sv-bars">${slides.map(() => "<span><i></i></span>").join("")}</div>
    <button class="ic-round w-close" type="button" aria-label="Cerrar">${icon("x")}</button>
    ${slides.map(wrappedSlideHtml).join("")}
    <div class="w-foot">
      ${years.length > 1 ? `<div class="w-years">${years.map((y) => `<button type="button" data-y="${y}" class="${y === year ? "on" : ""}">${y}</button>`).join("")}</div>` : ""}
      <button type="button" class="w-share" id="w-share">${icon("send")}<span>Compartir</span></button>
    </div>
  `;
  el.querySelector(".w-close").addEventListener("click", (e) => { e.stopPropagation(); close(); });
  const secs = [...el.querySelectorAll(".w-slide")];
  const bars = [...el.querySelectorAll(".sv-bars span")];
  const shareBtn = el.querySelector("#w-share");
  let i = -1;
  let timer = null;
  const go = (n) => {
    if (closed) return;
    if (n >= secs.length) {
      clearTimeout(timer);
      return;
    }
    i = Math.max(0, n);
    secs.forEach((s, j) => s.classList.toggle("on", j === i));
    bars.forEach((b, j) => {
      b.classList.toggle("done", j < i);
      b.classList.toggle("on", j === i);
      const bar = b.querySelector("i");
      if (j === i) {
        bar.style.animation = "none";
        void bar.offsetWidth;
        bar.style.animation = "";
        bar.style.animationDuration = `${WRAP_MS}ms`;
      }
    });
    shareBtn.style.visibility = slides[i].noShare ? "hidden" : "";
    el.querySelector(".w-years") && el.querySelector(".w-years").classList.toggle("show", i === 0);
    clearTimeout(timer);
    if (i < secs.length - 1) timer = setTimeout(() => go(i + 1), WRAP_MS);
    vibrate(12);
  };
  el.addEventListener("click", (e) => {
    if (e.target.closest(".w-foot, .w-close")) return;
    if (e.clientX < innerWidth * 0.3) go(i - 1);
    else go(i + 1);
  });
  el.querySelectorAll("[data-y]").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();
    const y = Number(b.dataset.y);
    if (y === year) return;
    closed = true;
    clearTimeout(timer);
    el.remove();
    openWrapped(y);
  }));
  shareBtn.addEventListener("click", async (e) => {
    e.stopPropagation();
    clearTimeout(timer);
    shareBtn.disabled = true;
    try {
      await shareWrappedCard(slides[i], st.y);
    } finally {
      shareBtn.disabled = false;
    }
  });
  go(0);
}

function wrapText(ctx, text, maxW) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = "";
  words.forEach((w) => {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxW && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  });
  if (line) lines.push(line);
  return lines;
}

async function wrappedCardBlob(s, y) {
  try {
    await Promise.all([document.fonts.load("120px 'Bebas Neue'"), document.fonts.load("600 40px 'Outfit'"), document.fonts.load("48px 'Caveat'")]);
  } catch (e) {}
  const W = 1080;
  const H = 1350;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d");
  const g = ctx.createLinearGradient(0, 0, W * 0.4, H);
  g.addColorStop(0, "#3B146B");
  g.addColorStop(0.45, "#7B208F");
  g.addColorStop(0.75, "#C9349B");
  g.addColorStop(1, "#F36A78");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W * 0.8, H * 0.15, 0, W * 0.8, H * 0.15, 620);
  glow.addColorStop(0, "rgba(255,180,88,0.55)");
  glow.addColorStop(1, "rgba(255,180,88,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = "center";
  ctx.fillStyle = "rgba(255,244,236,0.82)";
  ctx.font = "700 34px 'Outfit', sans-serif";
  ctx.fillText(String(s.kicker || "").toUpperCase(), W / 2, 250);
  if (s.summary) {
    const cells = s.summary;
    const colW = W / 2;
    cells.forEach(([n, l], k) => {
      const cx = colW * (k % 2) + colW / 2;
      const cy = 420 + Math.floor(k / 2) * 230;
      ctx.fillStyle = "#FFB458";
      ctx.font = "150px 'Bebas Neue', sans-serif";
      ctx.fillText(Number(n).toLocaleString("es-MX"), cx, cy + 90);
      ctx.fillStyle = "#fff4ec";
      ctx.font = "600 36px 'Outfit', sans-serif";
      ctx.fillText(l, cx, cy + 140);
    });
    ctx.font = "56px 'Caveat', cursive";
    ctx.fillStyle = "#ffe3d2";
    ctx.fillText(s.sub || "", W / 2, 1150);
  } else {
    ctx.fillStyle = "#fff4ec";
    let size = 300;
    ctx.font = `${size}px 'Bebas Neue', sans-serif`;
    while (ctx.measureText(String(s.big)).width > W - 140 && size > 120) {
      size -= 10;
      ctx.font = `${size}px 'Bebas Neue', sans-serif`;
    }
    const bg = ctx.createLinearGradient(200, 0, W - 200, 0);
    bg.addColorStop(0, "#FFB458");
    bg.addColorStop(1, "#ffe3d2");
    ctx.fillStyle = bg;
    ctx.fillText(String(s.big), W / 2, 640);
    if (s.unit) {
      ctx.fillStyle = "#fff4ec";
      ctx.font = "84px 'Bebas Neue', sans-serif";
      wrapText(ctx, String(s.unit).toUpperCase(), W - 160).slice(0, 2).forEach((ln, k) => ctx.fillText(ln, W / 2, 760 + k * 90));
    }
    if (s.sub) {
      ctx.fillStyle = "rgba(255,244,236,0.9)";
      ctx.font = "500 40px 'Outfit', sans-serif";
      wrapText(ctx, s.sub, W - 200).slice(0, 3).forEach((ln, k) => ctx.fillText(ln, W / 2, 960 + k * 56));
    }
  }
  ctx.fillStyle = "rgba(255,244,236,0.7)";
  ctx.font = "700 30px 'Outfit', sans-serif";
  ctx.fillText(`NUESTRO MAPA · ${y}`, W / 2, H - 90);
  return new Promise((resolve) => c.toBlob((b) => resolve(b), "image/png"));
}

async function shareWrappedCard(s, y) {
  const blob = await wrappedCardBlob(s, y);
  if (!blob) {
    toast("No se pudo crear la imagen", "alert");
    return;
  }
  const file = new File([blob], `nuestro-mapa-${y}.png`, { type: "image/png" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: `Nuestro ${y}` });
      return;
    } catch (e) {
      if (e && e.name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  toast("Imagen guardada en tus descargas", "download");
}

const SEASONS = [
  { name: "Año nuevo", icon: "sparkles" }, { name: "Mes del amor", icon: "heart" }, { name: "Primavera", icon: "tree" },
  { name: "Días de sol", icon: "sun" }, { name: "Mayo bonito", icon: "star" }, { name: "Verano", icon: "iceCream" },
  { name: "Vacaciones", icon: "compass" }, { name: "Fin de verano", icon: "sun" }, { name: "Mes patrio", icon: "flame" },
  { name: "Otoño", icon: "coffee" }, { name: "Noches largas", icon: "moon" }, { name: "Fin de año", icon: "sparkles" }
];

const CHALLENGE_POOL = [
  { id: "cafe-new", group: "cafe", icon: "coffee", goal: 3, title: "Visiten 3 cafés nuevos", desc: "Cafeterías donde nunca habían dejado un recuerdo", calc: (w) => w.newPlaces("cafe") },
  { id: "food-new", group: "food", icon: "utensils", goal: 3, title: "Prueben 3 restaurantes nuevos", desc: "Lugares para comer que todavía no conocían", calc: (w) => w.newPlaces("food") },
  { id: "sweet", group: "sweet", icon: "iceCream", goal: 2, title: "Algo dulce", desc: "Recuerdos en 2 lugares de postres", calc: (w) => w.placesCat("sweet") },
  { id: "park", group: "park", icon: "tree", goal: 2, title: "Al aire libre", desc: "Recuerdos en 2 parques o plazas", calc: (w) => w.placesCat("park") },
  { id: "fun", group: "fun", icon: "film", goal: 1, title: "Noche de película", desc: "Un recuerdo en el cine o el teatro", calc: (w) => w.placesCat("fun") },
  { id: "photos", group: "memories", icon: "camera", goal: 5, title: "5 recuerdos con foto", desc: "Llenen su galería de este mes", calc: (w) => w.mems.filter((m) => m.photo_url).length },
  { id: "places", group: "memories", icon: "pin", goal: 5, title: "5 lugares distintos", desc: "Dejen recuerdos en 5 sitios diferentes", calc: (w) => new Set(w.mems.map(placeKey)).size },
  { id: "missions", group: "missions", icon: "target", goal: 3, title: "Cumplan 3 misiones", desc: "Pídanse cosas y cúmplanlas", calc: (w) => w.missions },
  { id: "dates", group: "dates", icon: "calendarHeart", goal: 2, title: "2 citas este mes", desc: "Agenden y vayan a 2 citas", calc: (w) => w.dates },
  { id: "streak", group: "streak", icon: "flame", goal: 7, title: "Una semana encendida", desc: "7 días seguidos con chispa de los dos", calc: (w) => w.streak },
  { id: "wish", group: "wish", icon: "star", goal: 1, title: "Cumplan un sueño", desc: "Visiten un lugar de su wishlist", calc: (w) => w.wishes },
  { id: "voice", group: "voice", icon: "mic", goal: 3, title: "Con su voz", desc: "3 recuerdos o mensajes con nota de voz", calc: (w) => w.voices },
  { id: "songs", group: "songs", icon: "music", goal: 2, title: "Banda sonora", desc: "2 recuerdos con canción", calc: (w) => w.mems.filter((m) => m.song).length }
];

function seededRandom(seedStr) {
  let h = 1779033703 ^ seedStr.length;
  for (let i = 0; i < seedStr.length; i++) {
    h = Math.imul(h ^ seedStr.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function monthKey(y, m) {
  return `${y}-${pad2(m + 1)}`;
}

function challengesFor(y, m) {
  const rnd = seededRandom(`${state.coupleId}|${monthKey(y, m)}`);
  const pool = CHALLENGE_POOL.slice();
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const out = [];
  const groups = new Set();
  for (const c of pool) {
    if (groups.has(c.group)) continue;
    groups.add(c.group);
    out.push(c);
    if (out.length === 3) break;
  }
  return out;
}

function challengeWindow(y, m) {
  const start = new Date(y, m, 1).getTime();
  const end = new Date(y, m + 1, 1).getTime();
  const within = (iso) => {
    if (!iso) return false;
    const t = new Date(iso).getTime();
    return t >= start && t < end;
  };
  const mems = Object.values(state.memoriesById).filter((r) => within(r.created_at));
  const pastDates = Object.values(state.datesById).filter((d) => d.status !== "declined" && isPast(d));
  const visits = Object.values(state.memoriesById).map((r) => ({ cat: r.cat, at: r.created_at, lat: r.lat, lng: r.lng }))
    .concat(pastDates.map((d) => ({ cat: d.cat, at: d.starts_at, lat: d.lat, lng: d.lng })));
  const firstSeen = new Map();
  visits.forEach((v) => {
    if (!v.cat) return;
    const k = `${v.cat}|${Number(v.lat).toFixed(4)},${Number(v.lng).toFixed(4)}`;
    const t = new Date(v.at).getTime();
    if (!firstSeen.has(k) || t < firstSeen.get(k)) firstSeen.set(k, t);
  });
  const newPlaces = (cat) => [...firstSeen.entries()].filter(([k, t]) => k.startsWith(cat + "|") && t >= start && t < end).length;
  const placesCat = (cat) => new Set(visits.filter((v) => v.cat === cat && within(v.at)).map((v) => `${Number(v.lat).toFixed(4)},${Number(v.lng).toFixed(4)}`)).size;
  const days = [...state.streakDays.keys()].filter((d) => d.startsWith(monthKey(y, m) + "-") && state.streakDays.get(d).size >= 2).sort();
  let streak = 0;
  let run = 0;
  let prev = null;
  days.forEach((d) => {
    run = prev && shiftDay(prev, 1) === d ? run + 1 : 1;
    streak = Math.max(streak, run);
    prev = d;
  });
  return {
    mems,
    newPlaces,
    placesCat,
    missions: Object.values(state.missionsById).filter((x) => x.status === "completed" && within(x.completed_at || x.created_at)).length,
    dates: Object.values(state.datesById).filter((d) => d.status === "accepted" && isPast(d) && within(d.starts_at)).length,
    wishes: Object.values(state.wishesById).filter((w) => within(w.done_at)).length,
    voices: mems.filter((r) => r.voice_url).length + Object.values(state.snapsById).filter((s) => s.kind === "voice" && within(s.created_at)).length,
    streak
  };
}

function monthChallenges(y, m) {
  const w = challengeWindow(y, m);
  const list = challengesFor(y, m).map((c) => {
    const value = Math.max(0, Number(c.calc(w)) || 0);
    return { ...c, value, done: value >= c.goal };
  });
  return { y, m, key: monthKey(y, m), season: SEASONS[m], list, done: list.filter((c) => c.done).length, complete: list.every((c) => c.done) };
}

function challengeMonths() {
  const now = new Date();
  const created = state.couple && state.couple.created_at ? new Date(state.couple.created_at) : now;
  const out = [];
  let y = now.getFullYear();
  let m = now.getMonth();
  for (let k = 0; k < 24; k++) {
    if (new Date(y, m + 1, 1) <= new Date(created.getFullYear(), created.getMonth(), 1)) break;
    out.push([y, m]);
    m -= 1;
    if (m < 0) { m = 11; y -= 1; }
  }
  return out;
}

function monthName(m) {
  return MONTHS_LONG[m];
}

function daysLeftInMonth() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate() + 1;
}

function checkChallenges() {
  if (!state.loaded || !state.coupleId) return;
  const now = new Date();
  const cur = monthChallenges(now.getFullYear(), now.getMonth());
  const seen = readIds("np_ch_seen");
  const ids = cur.list.filter((c) => c.done).map((c) => `${cur.key}:${c.id}`).concat(cur.complete ? [`${cur.key}:all`] : []);
  if (!seen) {
    localStorage.setItem("np_ch_seen", JSON.stringify(ids));
    return;
  }
  const fresh = ids.filter((id) => !seen.has(id));
  if (!fresh.length) return;
  fresh.forEach((id) => seen.add(id));
  localStorage.setItem("np_ch_seen", JSON.stringify([...seen].slice(-200)));
  const freshCount = fresh.filter((id) => !id.endsWith(":all")).length;
  let step = cur.done - freshCount;
  fresh.forEach((id) => {
    const cid = id.split(":")[1];
    if (cid === "all") {
      queueAchievementPop({ icon: cur.season.icon, kicker: "Insignia del mes", name: `${cur.season.name} ${cur.y}`, desc: `Cumplieron los 3 retos de ${monthName(cur.m)}. La insignia ya es suya.`, btn: "¡Somos imparables!" });
      return;
    }
    const c = cur.list.find((x) => x.id === cid);
    if (!c) return;
    step += 1;
    queueAchievementPop({ icon: c.icon, kicker: "Reto del mes cumplido", name: c.title, desc: step >= 3 ? `Con este completan los 3 retos de ${monthName(cur.m)}.` : step === 2 ? "Llevan 2 de 3. Solo falta uno para ganar la insignia del mes." : `Llevan 1 de 3 retos de ${monthName(cur.m)}.`, btn: "¡Vamos por más!" });
  });
}

function challengeDoneIds(cur) {
  return cur.list.filter((c) => c.done).map((c) => `${cur.key}:${c.id}`);
}

function hubChallengeMeta() {
  const now = new Date();
  const cur = monthChallenges(now.getFullYear(), now.getMonth());
  const left = daysLeftInMonth();
  const viewed = readIds("np_ch_viewed") || new Set();
  return {
    title: `Retos de ${monthName(cur.m)}`,
    meta: cur.complete ? `Insignia de ${monthName(cur.m)} ganada` : `${cur.done} de 3 cumplidos · ${left === 1 ? "último día" : `quedan ${left} días`}`,
    dot: challengeDoneIds(cur).filter((id) => !viewed.has(id)).length
  };
}

function badgeHtml(mc, big = false) {
  return `<div class="rt-badge${mc.complete ? " on" : ""}${big ? " big" : ""}">
    <span class="rt-badge-ico">${icon(mc.season.icon, mc.season.icon === "heart" || mc.season.icon === "star")}</span>
    <span class="rt-badge-m">${escapeHtml(monthName(mc.m).slice(0, 3))}</span>
    ${mc.complete ? "" : `<span class="rt-badge-lock">${icon("lock")}</span>`}
  </div>`;
}

function openChallenges() {
  const now = new Date();
  const cur = monthChallenges(now.getFullYear(), now.getMonth());
  const left = daysLeftInMonth();
  const past = challengeMonths().slice(1).map(([y, m]) => monthChallenges(y, m));
  const earned = past.filter((p) => p.complete).length + (cur.complete ? 1 : 0);
  localStorage.setItem("np_ch_viewed", JSON.stringify(challengeDoneIds(cur)));
  const cards = cur.list.map((c, i) => `
    <div class="rt-card${c.done ? " done" : ""}" style="animation-delay:${0.1 + i * 0.07}s">
      <div class="ico-box ${c.done ? "done" : "dim"}">${icon(c.done ? "check" : c.icon)}</div>
      <div class="rt-main">
        <div class="label">${escapeHtml(c.title)}</div>
        <div class="desc">${escapeHtml(c.desc)}</div>
        <div class="rt-bar"><i data-w="${Math.min(1, c.value / c.goal) * 100}"></i></div>
      </div>
      <div class="rt-v">${Math.min(c.value, c.goal)}<small>/${c.goal}</small></div>
    </div>`).join("");
  const backdrop = openSheet(`
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <h2>${icon("trophy")} Retos del mes</h2>
    <div class="sub">Cumplan los 3 antes de que termine el mes y ganen la insignia</div>
    <div class="rt-hero">
      ${badgeHtml(cur, true)}
      <div>
        <div class="rt-season">${escapeHtml(cur.season.name)}</div>
        <div class="rt-month">${escapeHtml(monthName(cur.m))} ${cur.y}</div>
        <div class="rt-left">${cur.complete ? "¡Insignia ganada!" : `${cur.done} de 3 cumplidos · ${left === 1 ? "último día" : `quedan ${left} días`}`}</div>
      </div>
    </div>
    <div class="rt-list">${cards}</div>
    ${past.length ? `<div class="list-title spaced">Sus insignias · ${earned}</div><div class="rt-badges">${past.map((p) => `<div class="rt-past">${badgeHtml(p)}<span>${escapeHtml(monthName(p.m).slice(0, 3))} ${String(p.y).slice(2)}</span></div>`).join("")}</div>` : ""}
  `);
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    backdrop.querySelectorAll(".rt-bar i").forEach((b) => { b.style.width = b.dataset.w + "%"; });
  }));
}

function outingDayOf(iso) {
  return localDay(new Date(new Date(iso).getTime() - OUTING_CUTOFF_MS));
}

function outingList() {
  const groups = new Map();
  Object.values(state.memoriesById).forEach((m) => {
    if (!m.created_at || !isFinite(Number(m.lat)) || !isFinite(Number(m.lng))) return;
    const k = outingDayOf(m.created_at);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(m);
  });
  const out = [];
  groups.forEach((mems, day) => {
    mems.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    const stops = [];
    mems.forEach((m) => {
      const p = { lat: Number(m.lat), lng: Number(m.lng) };
      const same = stops.find((s) => distanceMeters(s, p) < 80);
      if (same) {
        same.mems.push(m);
        if (!same.name && m.place_name) same.name = m.place_name;
        return;
      }
      stops.push({ ...p, mems: [m], at: m.created_at, name: m.place_name || "" });
    });
    if (stops.length < 2) return;
    let dist = 0;
    for (let i = 1; i < stops.length; i++) dist += distanceMeters(stops[i - 1], stops[i]);
    out.push({ day, stops, dist, start: stops[0].at, end: mems[mems.length - 1].created_at, count: mems.length });
  });
  return out.sort((a, b) => (a.day < b.day ? 1 : -1));
}

function outingFor(memoryId) {
  return outingList().find((o) => o.stops.some((s) => s.mems.some((m) => m.id === memoryId))) || null;
}

function outingTitle(o, withYear = true) {
  const [y, m, d] = o.day.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const wd = date.toLocaleDateString("es-MX", { weekday: "long" });
  const rest = date.toLocaleDateString("es-MX", withYear && y !== new Date().getFullYear() ? { day: "numeric", month: "long", year: "numeric" } : { day: "numeric", month: "long" });
  return `${wd.charAt(0).toUpperCase() + wd.slice(1)} ${rest}`;
}

function outingHours(o) {
  const a = chatTime(o.start);
  const b = chatTime(o.end);
  return a === b ? a : `de ${a} a ${b}`;
}

function stopName(s, i) {
  return s.name || `Parada ${i + 1}`;
}

function outingSummary(o) {
  return `${o.stops.length} lugares · ${formatDistance(o.dist)} · ${outingHours(o)}`;
}

function arcCoords(stops) {
  const coords = [];
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1];
    const b = stops[i];
    const dx = b.lng - a.lng;
    const dy = b.lat - a.lat;
    const cx = (a.lng + b.lng) / 2 - dy * 0.18;
    const cy = (a.lat + b.lat) / 2 + dx * 0.18;
    for (let k = i === 1 ? 0 : 1; k <= 24; k++) {
      const t = k / 24;
      const u = 1 - t;
      coords.push([u * u * a.lng + 2 * u * t * cx + t * t * b.lng, u * u * a.lat + 2 * u * t * cy + t * t * b.lat]);
    }
  }
  return coords;
}

function setOutingLine(coords) {
  const src = state.map && state.map.getSource("outing");
  if (src) src.setData(coords.length > 1 ? { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } } : EMPTY);
}

function stopOutingPlay() {
  if (outing.play) clearTimeout(outing.play);
  outing.play = null;
  const btn = document.getElementById("out-play");
  if (btn) {
    btn.innerHTML = icon("play", true);
    btn.setAttribute("aria-label", "Reproducir recorrido");
  }
}

function clearOuting() {
  stopOutingPlay();
  if (outing.anim) cancelAnimationFrame(outing.anim);
  outing.anim = null;
  outing.markers.forEach((mk) => mk.remove());
  outing.markers = [];
  outing.active = null;
  setOutingLine([]);
  document.body.classList.remove("outing-on");
  const card = document.getElementById("outing-card");
  if (card) {
    card.classList.add("closing");
    setTimeout(() => card.remove(), 280);
  }
}

function outingStopHtml(o, i) {
  const s = o.stops[i];
  const m = s.mems.find((x) => memCover(x)) || null;
  const note = s.mems.map((x) => x.note).find(Boolean) || "";
  const extra = s.mems.length > 1 ? ` · ${s.mems.length} recuerdos` : "";
  return `
    <div class="oc-num">${i + 1}</div>
    ${m ? `<img class="oc-thumb" data-media="${escapeHtml(memCover(m))}" alt="">` : `<div class="oc-thumb ph">${icon("heart", true)}</div>`}
    <div class="oc-txt">
      <strong>${escapeHtml(stopName(s, i))}</strong>
      <span>${escapeHtml(chatTime(s.at))}${extra}${i > 0 ? ` · a ${escapeHtml(formatDistance(distanceMeters(o.stops[i - 1], s)))}` : ""}</span>
      ${note ? `<em>“${escapeHtml(note)}”</em>` : ""}
    </div>`;
}

function focusOutingStop(i, fly = true) {
  const o = outing.active;
  if (!o) return;
  outing.idx = Math.max(0, Math.min(o.stops.length - 1, i));
  const card = document.getElementById("outing-card");
  if (!card) return;
  const stop = card.querySelector(".oc-stop");
  stop.innerHTML = outingStopHtml(o, outing.idx);
  stop.classList.remove("swap");
  void stop.offsetWidth;
  stop.classList.add("swap");
  hydrateMedia(stop);
  card.querySelector("#out-prev").disabled = outing.idx === 0;
  card.querySelector("#out-next").disabled = outing.idx === o.stops.length - 1;
  card.querySelectorAll(".oc-dots i").forEach((d, k) => d.classList.toggle("on", k === outing.idx));
  outing.markers.forEach((mk, k) => mk.getElement().firstElementChild.classList.toggle("on", k === outing.idx));
  if (fly) {
    const s = o.stops[outing.idx];
    state.map.easeTo({ center: [s.lng, s.lat], zoom: Math.max(state.map.getZoom(), 15.4), offset: [0, -Math.round(card.offsetHeight / 2)], duration: 1100, essential: true });
  }
}

function fitOuting(o) {
  const bounds = new maplibregl.LngLatBounds();
  o.stops.forEach((s) => bounds.extend([s.lng, s.lat]));
  const card = document.getElementById("outing-card");
  const bottom = (card ? card.offsetHeight : 200) + 60;
  state.map.fitBounds(bounds, { padding: { top: 130, bottom, left: 60, right: 60 }, duration: 1400, maxZoom: 16, essential: true });
}

function playOuting() {
  const o = outing.active;
  if (!o) return;
  if (outing.play) {
    stopOutingPlay();
    return;
  }
  const btn = document.getElementById("out-play");
  btn.innerHTML = icon("pause", true);
  btn.setAttribute("aria-label", "Pausar recorrido");
  let i = outing.idx >= o.stops.length - 1 ? 0 : outing.idx;
  const step = () => {
    if (outing.active !== o) return;
    focusOutingStop(i);
    i += 1;
    if (i >= o.stops.length) {
      outing.play = setTimeout(() => {
        stopOutingPlay();
        if (outing.active === o) fitOuting(o);
      }, 2600);
      return;
    }
    outing.play = setTimeout(step, 2600);
  };
  step();
}

function showOuting(o, startIdx = null) {
  if (!state.map || !o) return;
  clearRoute();
  const prevCard = document.getElementById("outing-card");
  if (prevCard) prevCard.remove();
  stopOutingPlay();
  if (outing.anim) cancelAnimationFrame(outing.anim);
  outing.markers.forEach((mk) => mk.remove());
  outing.markers = [];
  outing.active = o;
  outing.idx = 0;
  closeSheet();
  document.body.classList.add("outing-on");
  const card = document.createElement("div");
  card.className = "outing-card";
  card.id = "outing-card";
  card.innerHTML = `
    <div class="oc-head">
      <div class="oc-ico">${icon("route")}</div>
      <div class="oc-title">
        <strong>${escapeHtml(outingTitle(o))}</strong>
        <span>${escapeHtml(outingSummary(o))}</span>
      </div>
      <button class="oc-close" id="out-close" aria-label="Cerrar recorrido">${icon("x")}</button>
    </div>
    <button class="oc-stop" id="out-open" aria-label="Ver recuerdo"></button>
    <div class="oc-nav">
      <button class="oc-btn" id="out-prev" aria-label="Lugar anterior">${icon("chevronLeft")}</button>
      <div class="oc-dots">${o.stops.map(() => "<i></i>").join("")}</div>
      <button class="oc-btn play" id="out-play" aria-label="Reproducir recorrido">${icon("play", true)}</button>
      <button class="oc-btn" id="out-next" aria-label="Lugar siguiente">${icon("chevronRight")}</button>
    </div>`;
  document.getElementById("screen-app").appendChild(card);
  card.querySelector("#out-close").addEventListener("click", clearOuting);
  card.querySelector("#out-prev").addEventListener("click", () => { stopOutingPlay(); focusOutingStop(outing.idx - 1); });
  card.querySelector("#out-next").addEventListener("click", () => { stopOutingPlay(); focusOutingStop(outing.idx + 1); });
  card.querySelector("#out-play").addEventListener("click", playOuting);
  card.querySelector("#out-open").addEventListener("click", () => {
    stopOutingPlay();
    const s = o.stops[outing.idx];
    const m = s.mems[0];
    if (m && state.memoriesById[m.id]) openMemoryDetail(state.memoriesById[m.id]);
  });
  let sx = null;
  card.addEventListener("touchstart", (e) => { sx = e.touches[0].clientX; }, { passive: true });
  card.addEventListener("touchend", (e) => {
    if (sx === null) return;
    const dx = e.changedTouches[0].clientX - sx;
    sx = null;
    if (Math.abs(dx) < 50) return;
    stopOutingPlay();
    focusOutingStop(outing.idx + (dx < 0 ? 1 : -1));
  });
  o.stops.forEach((s, i) => {
    const el = document.createElement("div");
    el.className = "out-stop-host";
    el.innerHTML = `<div class="out-stop"><span>${i + 1}</span></div>`;
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      stopOutingPlay();
      focusOutingStop(i);
    });
    outing.markers.push(new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([s.lng, s.lat]).addTo(state.map));
  });
  focusOutingStop(0, false);
  fitOuting(o);
  const coords = arcCoords(o.stops);
  const start = performance.now();
  const drawMs = 1300 + o.stops.length * 250;
  const legs = o.stops.length - 1;
  const frame = (now) => {
    if (outing.active !== o) return;
    const t = Math.min(1, (now - start) / drawMs);
    const e = 1 - Math.pow(1 - t, 2);
    setOutingLine(coords.slice(0, Math.max(2, Math.ceil(coords.length * e))));
    const reached = Math.floor(e * legs + 0.001);
    outing.markers.forEach((mk, k) => { if (k <= reached) mk.getElement().firstElementChild.classList.add("show"); });
    if (t < 1) outing.anim = requestAnimationFrame(frame);
    else outing.anim = null;
  };
  outing.anim = requestAnimationFrame(frame);
  if (startIdx !== null) setTimeout(() => { if (outing.active === o) focusOutingStop(startIdx); }, 1700);
}

function hubOutingsMeta() {
  const list = outingList();
  return list.length ? `${list.length} ${list.length === 1 ? "recorrido" : "recorridos"} en el mapa` : "Sus salidas en el mapa";
}

function openOutings() {
  const list = outingList();
  const rows = list.slice(0, 60).map((o, i) => `
    <button class="out-row" data-i="${i}" style="animation-delay:${0.06 + Math.min(i, 10) * 0.04}s">
      <div class="ico-box date">${icon("route")}</div>
      <div class="out-main">
        <div class="label">${escapeHtml(outingTitle(o))}</div>
        <div class="desc">${escapeHtml(outingSummary(o))}</div>
        <div class="out-path">${o.stops.map((s, k) => `<span>${escapeHtml(stopName(s, k))}</span>`).join(icon("chevronRight"))}</div>
      </div>
    </button>`).join("");
  const backdrop = openSheet(`
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <h2>${icon("route")} Sus salidas</h2>
    <div class="sub">Cuando guardan recuerdos en varios lugares el mismo día, aquí aparece el recorrido completo</div>
    ${list.length ? `<div class="out-list">${rows}</div>` : `<div class="out-empty"><div class="oe-ico">${icon("route")}</div><p>Todavía no hay recorridos. En su próxima cita guarden un recuerdo en cada lugar al que vayan y aquí verán su ruta completa.</p></div>`}
  `);
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  backdrop.querySelectorAll(".out-row").forEach((b) => b.addEventListener("click", () => showOuting(list[Number(b.dataset.i)])));
}

function offlineDb() {
  if (!window.indexedDB) return Promise.reject(new Error("indexedDB"));
  if (!offline.dbP) {
    offline.dbP = new Promise((resolve, reject) => {
      const req = indexedDB.open(OFFLINE_DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore("queue", { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    offline.dbP.catch(() => { offline.dbP = null; });
  }
  return offline.dbP;
}

function offlineTx(mode, fn) {
  return offlineDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction("queue", mode);
    const req = fn(tx.objectStore("queue"));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error);
  }));
}

async function queueList() {
  try {
    const all = (await offlineTx("readonly", (st) => st.getAll())) || [];
    return all.filter((it) => it.couple === state.coupleId).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  } catch (e) {
    return [];
  }
}

function isOffline() {
  return navigator.onLine === false;
}

function isNetworkError(err) {
  if (!err) return false;
  if (err.code === "quota") return false;
  const msg = String(err.message || err.error || err.details || err || "").toLowerCase();
  return isOffline() || msg.includes("failed to fetch") || msg.includes("network") || msg.includes("load failed") || msg.includes("fetch") || String(err.status || err.statusCode || "") === "0";
}

function newMemoryId() {
  if (window.crypto && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function alreadyExists(err) {
  const msg = String((err && (err.message || err.error)) || "").toLowerCase();
  return msg.includes("already exists") || msg.includes("duplicate") || String((err && (err.statusCode || err.status)) || "") === "409";
}

async function uploadMemory(item) {
  let photoUrl = item.photo_url || null;
  let voiceUrl = item.voice_url || null;
  if (item.photo && !photoUrl) {
    const path = `${item.couple}/${item.id}.jpg`;
    try {
      photoUrl = await putFile(path, item.photo, "image/jpeg");
    } catch (e) {
      if (!alreadyExists(e)) throw e;
      photoUrl = supabase.storage.from("memories").getPublicUrl(path).data.publicUrl;
    }
  }
  let videoUrl = item.video_url || null;
  let posterUrl = item.video_poster || null;
  if (item.video && !videoUrl) {
    const type = (item.video.type || "video/mp4").split(";")[0] || "video/mp4";
    const path = `${item.couple}/video-${item.id}.${videoExt(type)}`;
    try {
      videoUrl = await putFile(path, item.video, type);
    } catch (e) {
      if (!alreadyExists(e)) throw e;
      videoUrl = supabase.storage.from("memories").getPublicUrl(path).data.publicUrl;
    }
  }
  if (item.poster && !posterUrl) {
    const path = `${item.couple}/poster-${item.id}.jpg`;
    try {
      posterUrl = await putFile(path, item.poster, "image/jpeg");
    } catch (e) {
      if (!alreadyExists(e)) throw e;
      posterUrl = supabase.storage.from("memories").getPublicUrl(path).data.publicUrl;
    }
  }
  if (item.voice && !voiceUrl) {
    const type = (item.voice.type || "audio/webm").split(";")[0];
    const path = `${item.couple}/voice-${item.id}.${audioExt(type)}`;
    try {
      voiceUrl = await putFile(path, item.voice, type);
    } catch (e) {
      if (!alreadyExists(e)) throw e;
      voiceUrl = supabase.storage.from("memories").getPublicUrl(path).data.publicUrl;
    }
  }
  const placeName = item.place_name || (await placeNameFor({ lat: item.lat, lng: item.lng }).catch(() => null));
  const row = {
    id: item.id,
    couple_id: item.couple,
    author_device: item.author,
    lat: item.lat,
    lng: item.lng,
    place_name: placeName || null,
    note: item.note || null,
    song: item.song || null,
    photo_url: photoUrl,
    voice_url: voiceUrl,
    cat: item.cat || null
  };
  if (videoUrl) row.video_url = videoUrl;
  if (videoUrl && posterUrl) row.video_poster = posterUrl;
  if (item.gift) row.gift = item.gift;
  if (item.queued) row.created_at = item.created_at;
  const { data, error } = await insertPinned("memories", row);
  if (error) {
    if (String(error.code) === "23505") {
      const { data: existing } = await supabase.from("memories").select("*").eq("id", item.id).maybeSingle();
      if (existing) return existing;
    }
    throw error;
  }
  return data;
}

async function queueMemory(item) {
  const rec = { ...item, queued: true };
  await offlineTx("readwrite", (st) => st.put(rec));
  addPendingMarker(rec);
  await refreshNetPill();
  return rec;
}

function addPendingMarker(item) {
  const key = "q_" + item.id;
  if (state.markers[key]) state.markers[key].remove();
  state.markers[key] = createMarker(item.lat, item.lng, "mk-pending", "clock", () => openPendingDetail(item));
}

function removePendingMarker(id) {
  const key = "q_" + id;
  if (state.markers[key]) {
    state.markers[key].remove();
    delete state.markers[key];
  }
}

function openPendingDetail(item) {
  const url = item.photo ? URL.createObjectURL(item.photo) : item.poster ? URL.createObjectURL(item.poster) : null;
  const backdrop = openSheet(`
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <h2>${icon("clock")} Recuerdo por subir</h2>
    <div class="meta-line">${item.place_name ? escapeHtml(item.place_name) + " · " : ""}${formatDate(item.created_at)}</div>
    <div class="pending-note">${icon("cloudOff")}<span>${item.error ? escapeHtml(item.error) : "Lo guardaste sin señal. Se sube solo en cuanto vuelva la conexión y entonces tu pareja también lo verá."}</span></div>
    ${url ? `<img class="detail-photo pending-photo" src="${url}" alt="">` : ""}
    ${item.note ? `<p class="love-note">“${escapeHtml(item.note)}”</p>` : ""}
    ${item.video ? `<div class="pending-chip">${icon("film")}Video guardado</div>` : ""}
    ${item.voice ? `<div class="pending-chip">${icon("mic")}Nota de voz guardada</div>` : ""}
    ${item.song ? `<div class="pending-chip">${icon("music")}${escapeHtml(item.song)}</div>` : ""}
    <button class="big-btn btn-pink" id="btn-pending-retry">${icon("rotate")}<span>Intentar subir ahora</span></button>
    <button class="big-btn btn-ghost" id="btn-pending-drop">${icon("trash")}<span>Descartar</span></button>
  `);
  const done = () => { if (url) URL.revokeObjectURL(url); };
  backdrop.querySelector("#close-detail").addEventListener("click", () => { done(); closeSheet(); });
  backdrop.querySelector("#btn-pending-retry").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    if (isOffline()) {
      toast("Todavía no hay señal. Se subirá solo cuando vuelva", "cloudOff", 3600);
      return;
    }
    btn.disabled = true;
    btn.innerHTML = spinner();
    await flushQueue(true);
    done();
    closeSheet();
  });
  backdrop.querySelector("#btn-pending-drop").addEventListener("click", async () => {
    await offlineTx("readwrite", (st) => st.delete(item.id)).catch(() => {});
    removePendingMarker(item.id);
    refreshNetPill();
    done();
    closeSheet();
    toast("Recuerdo descartado", "trash");
  });
}

async function flushQueue(manual = false) {
  if (offline.flushing || isOffline() || !state.coupleId) return;
  const items = await queueList();
  if (!items.length) {
    refreshNetPill();
    return;
  }
  offline.flushing = true;
  refreshNetPill();
  let sent = 0;
  let failed = null;
  try {
    if (supabase.auth && !(await ensureSession())) throw new Error("network");
    for (const item of items) {
      try {
        const saved = await uploadMemory(item);
        await offlineTx("readwrite", (st) => st.delete(item.id)).catch(() => {});
        removePendingMarker(item.id);
        addMemoryMarker(saved);
        sent += 1;
      } catch (err) {
        if (isNetworkError(err)) break;
        failed = saveErrorText(err, "No se pudo subir este recuerdo");
        await offlineTx("readwrite", (st) => st.put({ ...item, error: failed })).catch(() => {});
      }
    }
  } catch (e) {}
  offline.flushing = false;
  await refreshNetPill();
  if (sent) {
    toast(sent === 1 ? "Se subió el recuerdo que guardaste sin conexión" : `Se subieron ${sent} recuerdos que guardaste sin conexión`, "heart", 4200);
    vibrate(40);
    saveSnapshot();
  }
  if (failed && (manual || !sent)) toast(failed, "alert", 5000);
}

async function restorePending() {
  const items = await queueList();
  items.forEach(addPendingMarker);
  refreshNetPill();
  if (items.length && !isOffline()) setTimeout(() => flushQueue(), 1500);
}

async function refreshNetPill() {
  const n = (await queueList()).length;
  let pill = document.getElementById("net-pill");
  const off = isOffline();
  if (!off && !n) {
    if (pill) {
      pill.classList.add("closing");
      setTimeout(() => pill.remove(), 260);
    }
    return;
  }
  const label = off
    ? (n ? `Sin conexión · ${n} por subir` : "Sin conexión · lo que guardes se sube después")
    : offline.flushing ? `Subiendo ${n === 1 ? "1 recuerdo" : `${n} recuerdos`}…` : `${n === 1 ? "1 recuerdo" : `${n} recuerdos`} por subir`;
  if (!pill) {
    pill = document.createElement("button");
    pill.className = "net-pill";
    pill.id = "net-pill";
    pill.addEventListener("click", () => {
      if (isOffline()) toast("Sin señal. Puedes seguir guardando recuerdos y se suben solos al volver", "cloudOff", 4200);
      else flushQueue(true);
    });
    document.getElementById("screen-app").appendChild(pill);
  }
  pill.classList.remove("closing");
  pill.classList.toggle("off", off);
  pill.classList.toggle("busy", !off && offline.flushing);
  pill.innerHTML = `${!off && offline.flushing ? spinner() : icon(off ? "cloudOff" : "clock")}<span>${escapeHtml(label)}</span>`;
}

function saveSnapshot() {
  if (!state.coupleId || !state.loaded || state.offlineBoot) return;
  clearTimeout(offline.snapTimer);
  offline.snapTimer = setTimeout(() => {
    try {
      const snap = {
        at: new Date().toISOString(),
        couple: state.couple,
        memories: Object.values(state.memoriesById),
        missions: Object.values(state.missionsById),
        dates: Object.values(state.datesById),
        wishes: Object.values(state.wishesById),
        days: [...(state.streakDays || new Map()).entries()].slice(0, 400).map(([day, set]) => [day, [...set]])
      };
      localStorage.setItem(SNAPSHOT_KEY + state.coupleId, JSON.stringify(snap));
    } catch (e) {}
  }, 800);
}

function readSnapshot() {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY + state.coupleId);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

window.addEventListener("online", () => {
  refreshNetPill();
  if (state.offlineBoot && state.loaded) {
    state.offlineBoot = false;
    sync.last = 0;
    resync();
  }
  setTimeout(() => flushQueue(), 1200);
});
window.addEventListener("offline", () => refreshNetPill());
setInterval(() => {
  if (!isOffline() && state.coupleId && !offline.flushing && document.querySelector(".mk-pending")) flushQueue();
}, 30000);

function lockCfg() {
  try {
    const c = JSON.parse(localStorage.getItem(LOCK_KEY) || "null");
    return c && c.hash && c.salt ? c : null;
  } catch (e) {
    return null;
  }
}

function saveLockCfg(c) {
  if (c) localStorage.setItem(LOCK_KEY, JSON.stringify(c));
  else localStorage.removeItem(LOCK_KEY);
}

function b64(buf) {
  return btoa(String.fromCharCode(...new Uint8Array(buf)));
}

function unb64(s) {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

async function pinHash(pin, saltB64, iters) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: unb64(saltB64), iterations: iters }, key, 256);
  return b64(bits);
}

async function makeLock(pin, prev = null) {
  const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  const iters = 150000;
  return { salt, iters, hash: await pinHash(pin, salt, iters), bio: prev ? prev.bio : null, after: prev ? prev.after : 0 };
}

async function pinMatches(pin) {
  const c = lockCfg();
  if (!c) return true;
  const h = await pinHash(pin, c.salt, c.iters || 150000);
  let diff = h.length ^ c.hash.length;
  for (let i = 0; i < Math.max(h.length, c.hash.length); i++) diff |= (h.charCodeAt(i) || 0) ^ (c.hash.charCodeAt(i) || 0);
  return diff === 0;
}

async function bioAvailable() {
  try {
    return !!(window.PublicKeyCredential && navigator.credentials && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch (e) {
    return false;
  }
}

function bioName() {
  return /iPhone|iPad|Macintosh/.test(navigator.userAgent) ? "Face ID o Touch ID" : "huella o rostro";
}

async function bioRegister() {
  const cred = await navigator.credentials.create({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { name: "Nuestro Mapa" },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: "nuestro-mapa", displayName: "Nuestro Mapa" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" },
      timeout: 60000,
      attestation: "none"
    }
  });
  return cred ? b64(cred.rawId) : null;
}

async function bioVerify() {
  const c = lockCfg();
  if (!c || !c.bio) return false;
  try {
    const res = await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: "public-key", id: unb64(c.bio), transports: ["internal"] }],
        userVerification: "required",
        timeout: 60000
      }
    });
    return !!res;
  } catch (e) {
    return false;
  }
}

function lockFails() {
  try {
    return JSON.parse(localStorage.getItem(LOCK_FAIL_KEY) || "null") || { n: 0, until: 0 };
  } catch (e) {
    return { n: 0, until: 0 };
  }
}

function pinPad({ mode, title, sub, onPin, onCancel, onBio, onForgot }) {
  const el = document.createElement("div");
  el.className = `lock-screen ${mode}`;
  el.innerHTML = `
    <div class="ls-inner">
      <div class="ls-logo">${icon(mode === "unlock" ? "lock" : "key")}</div>
      <h2 class="ls-title">${escapeHtml(title)}</h2>
      <div class="ls-sub">${escapeHtml(sub || "")}</div>
      <div class="ls-dots">${"<i></i>".repeat(PIN_LEN)}</div>
      <div class="ls-msg" role="status"></div>
      <div class="ls-pad">
        ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button class="ls-key" data-k="${n}">${n}</button>`).join("")}
        ${onBio ? `<button class="ls-key fn" data-k="bio" aria-label="Usar ${escapeHtml(bioName())}">${icon("scan")}</button>` : `<span></span>`}
        <button class="ls-key" data-k="0">0</button>
        <button class="ls-key fn" data-k="del" aria-label="Borrar">${icon("backspace")}</button>
      </div>
      <div class="ls-foot">
        ${onCancel ? `<button class="ls-link" data-k="cancel">Cancelar</button>` : ""}
        ${onForgot ? `<button class="ls-link" data-k="forgot">Olvidé mi PIN</button>` : ""}
      </div>
    </div>`;
  document.body.appendChild(el);
  let val = "";
  let busy = false;
  const dots = [...el.querySelectorAll(".ls-dots i")];
  const msg = el.querySelector(".ls-msg");
  const paint = () => dots.forEach((d, i) => d.classList.toggle("on", i < val.length));
  const api = {
    el,
    setTitle(t, s) {
      el.querySelector(".ls-title").textContent = t;
      el.querySelector(".ls-sub").textContent = s || "";
    },
    error(text) {
      val = "";
      paint();
      msg.textContent = text || "";
      el.querySelector(".ls-dots").classList.remove("shake");
      void el.offsetWidth;
      el.querySelector(".ls-dots").classList.add("shake");
      vibrate([40, 40, 40]);
    },
    message(text) {
      msg.textContent = text || "";
    },
    reset() {
      val = "";
      paint();
    },
    close() {
      document.removeEventListener("keydown", onKey);
      el.classList.add("closing");
      setTimeout(() => el.remove(), 320);
    }
  };
  const press = async (k) => {
    if (busy) return;
    if (k === "cancel") return onCancel && onCancel(api);
    if (k === "forgot") return onForgot && onForgot(api);
    if (k === "bio") return onBio && onBio(api);
    if (k === "del") {
      val = val.slice(0, -1);
      paint();
      return;
    }
    if (val.length >= PIN_LEN) return;
    val += k;
    msg.textContent = "";
    paint();
    vibrate(8);
    if (val.length === PIN_LEN) {
      busy = true;
      el.classList.add("busy");
      const pin = val;
      await new Promise((r) => setTimeout(r, 120));
      try {
        await onPin(pin, api);
      } finally {
        busy = false;
        el.classList.remove("busy");
      }
    }
  };
  el.querySelectorAll("[data-k]").forEach((b) => b.addEventListener("click", () => press(b.dataset.k)));
  const onKey = (e) => {
    if (/^[0-9]$/.test(e.key)) press(e.key);
    else if (e.key === "Backspace") press("del");
    else if (e.key === "Escape" && onCancel) press("cancel");
  };
  document.addEventListener("keydown", onKey);
  return api;
}

function showLock() {
  const cfg = lockCfg();
  if (!cfg || lockState.open) return;
  lockState.open = true;
  document.documentElement.classList.add("locked");
  let pad = null;
  const finish = () => {
    localStorage.removeItem(LOCK_FAIL_KEY);
    lockState.open = false;
    lockState.hiddenAt = 0;
    document.documentElement.classList.remove("locked");
    pad.close();
  };
  const tryBio = async (api, auto = false) => {
    api.message("");
    if (await bioVerify()) finish();
    else if (!auto) api.message(`No se pudo verificar con ${bioName()}. Usa tu PIN`);
  };
  pad = pinPad({
    mode: "unlock",
    title: "Nuestro Mapa",
    sub: "Escribe tu PIN para entrar",
    onBio: cfg.bio ? tryBio : null,
    onForgot: (api) => forgotPin(api, finish),
    onPin: async (pin, api) => {
      const f = lockFails();
      if (f.until > Date.now()) {
        api.error(`Demasiados intentos. Espera ${Math.ceil((f.until - Date.now()) / 1000)} s`);
        return;
      }
      if (await pinMatches(pin)) {
        finish();
        return;
      }
      const n = f.n + 1;
      const wait = n >= 5 && n % 5 === 0 ? Math.min(3600, 30 * 2 ** (n / 5 - 1)) * 1000 : 0;
      localStorage.setItem(LOCK_FAIL_KEY, JSON.stringify({ n, until: wait ? Date.now() + wait : 0 }));
      api.error(wait ? `PIN incorrecto. Espera ${Math.round(wait / 1000)} s para intentar de nuevo` : "PIN incorrecto");
    }
  });
  if (cfg.bio && document.visibilityState === "visible") setTimeout(() => { if (lockState.open) tryBio(pad, true); }, 350);
}

function forgotPin(api, finish) {
  const code = (localStorage.getItem(LS.code) || "").toUpperCase();
  const box = document.createElement("div");
  box.className = "ls-forgot";
  box.innerHTML = `
    <div class="lf-card">
      <h3>¿Olvidaste tu PIN?</h3>
      <p>Escribe el código de pareja (el que usaron para vincularse) y se quitará el bloqueo de este teléfono.</p>
      <input id="lf-code" maxlength="8" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="CÓDIGO">
      <div class="lf-err"></div>
      <div class="lf-acts">
        <button class="big-btn btn-ghost" id="lf-cancel">Cancelar</button>
        <button class="big-btn btn-primary" id="lf-go">Quitar bloqueo</button>
      </div>
    </div>`;
  api.el.appendChild(box);
  const input = box.querySelector("#lf-code");
  setTimeout(() => input.focus(), 80);
  box.querySelector("#lf-cancel").addEventListener("click", () => box.remove());
  const go = () => {
    const v = input.value.trim().toUpperCase();
    if (code && v === code) {
      saveLockCfg(null);
      box.remove();
      finish();
      toast("Bloqueo quitado. Puedes poner un PIN nuevo en Ajustes", "lock", 4200);
    } else {
      box.querySelector(".lf-err").textContent = "Ese no es su código de pareja";
      vibrate([40, 40, 40]);
    }
  };
  box.querySelector("#lf-go").addEventListener("click", go);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
}

function setupPin(onDone, prev = null) {
  let first = null;
  const pad = pinPad({
    mode: "setup",
    title: prev ? "Nuevo PIN" : "Elige un PIN",
    sub: "4 números que solo tú sepas",
    onCancel: (api) => {
      api.close();
      onDone(false);
    },
    onPin: async (pin, api) => {
      if (!first) {
        if (/^(\d)\1{3}$/.test(pin) || "0123456789".includes(pin) || "9876543210".includes(pin)) {
          api.error("Muy fácil de adivinar. Elige otro");
          return;
        }
        first = pin;
        api.reset();
        api.setTitle("Confírmalo", "Escríbelo otra vez");
        return;
      }
      if (pin !== first) {
        first = null;
        api.setTitle(prev ? "Nuevo PIN" : "Elige un PIN", "4 números que solo tú sepas");
        api.error("No coinciden. Empecemos de nuevo");
        return;
      }
      saveLockCfg(await makeLock(pin, prev));
      api.close();
      onDone(true);
    }
  });
  return pad;
}

function verifyPinThen(title, onOk) {
  pinPad({
    mode: "setup",
    title,
    sub: "Escribe tu PIN actual",
    onCancel: (api) => api.close(),
    onPin: async (pin, api) => {
      if (await pinMatches(pin)) {
        api.close();
        onOk();
      } else {
        api.error("PIN incorrecto");
      }
    }
  });
}

async function privacySectionHtml() {
  const cfg = lockCfg();
  const bio = cfg ? await bioAvailable() : false;
  const after = cfg ? cfg.after || 0 : 0;
  return `
    <div class="settings-group">Privacidad</div>
    <div class="settings-row">
      <div class="label">${icon("lock")}<div>Bloquear con PIN<span class="hint">Pide un PIN al abrir la app en este teléfono</span></div></div>
      <div class="toggle ${cfg ? "on" : ""}" id="toggle-lock"><div class="knob"></div></div>
    </div>
    ${cfg && bio ? `
    <div class="settings-row">
      <div class="label">${icon("scan")}<div>Usar ${escapeHtml(bioName())}<span class="hint">Para entrar sin escribir el PIN</span></div></div>
      <div class="toggle ${cfg.bio ? "on" : ""}" id="toggle-bio"><div class="knob"></div></div>
    </div>` : ""}
    ${cfg ? `
    <div class="settings-row">
      <div class="label">${icon("clock")}<div>Pedirlo<span class="hint">Cuando vuelves a la app</span></div></div>
      <div class="lock-after" id="lock-after">
        ${[[0, "Siempre"], [60, "1 min"], [300, "5 min"]].map(([v, t]) => `<button data-after="${v}" class="${after === v ? "on" : ""}">${t}</button>`).join("")}
      </div>
    </div>
    <button class="big-btn btn-ghost" id="btn-change-pin" style="margin-top:10px;">${icon("key")}<span>Cambiar PIN</span></button>` : ""}`;
}

async function mountPrivacy(backdrop) {
  const slot = backdrop.querySelector("#privacy-slot");
  if (!slot) return;
  slot.innerHTML = (await privacySectionHtml()) + downloadCardHtml();
  bindDownloadCard(slot);
  const rerender = () => mountPrivacy(backdrop);
  const lockT = slot.querySelector("#toggle-lock");
  lockT.addEventListener("click", () => {
    if (lockCfg()) {
      verifyPinThen("Quitar el bloqueo", () => {
        saveLockCfg(null);
        toast("Bloqueo con PIN desactivado", "lock");
        rerender();
      });
      return;
    }
    setupPin((ok) => {
      if (ok) toast("Listo: la app pedirá tu PIN al abrirse", "lock", 3600);
      rerender();
    });
  });
  const bioT = slot.querySelector("#toggle-bio");
  if (bioT) {
    bioT.addEventListener("click", async () => {
      const cfg = lockCfg();
      if (!cfg) return;
      if (cfg.bio) {
        saveLockCfg({ ...cfg, bio: null });
        rerender();
        return;
      }
      try {
        const id = await bioRegister();
        if (!id) throw new Error("none");
        saveLockCfg({ ...lockCfg(), bio: id });
        toast(`Listo: puedes entrar con ${bioName()}`, "scan", 3600);
      } catch (e) {
        toast(`No se pudo activar ${bioName()}`, "alert", 3600);
      }
      rerender();
    });
  }
  slot.querySelectorAll("[data-after]").forEach((b) => b.addEventListener("click", () => {
    const cfg = lockCfg();
    if (!cfg) return;
    saveLockCfg({ ...cfg, after: Number(b.dataset.after) });
    slot.querySelectorAll("[data-after]").forEach((x) => x.classList.toggle("on", x === b));
  }));
  const ch = slot.querySelector("#btn-change-pin");
  if (ch) {
    ch.addEventListener("click", () => verifyPinThen("Cambiar PIN", () => setupPin((ok) => {
      if (ok) toast("PIN actualizado", "key");
    }, lockCfg())));
  }
}

document.addEventListener("visibilitychange", () => {
  if (!lockCfg() || !state.coupleId) return;
  if (document.visibilityState === "hidden") {
    if (!lockState.open) lockState.hiddenAt = Date.now();
    return;
  }
  const cfg = lockCfg();
  const away = Date.now() - lockState.hiddenAt;
  const picking = lockState.pickerAt && lockState.hiddenAt - lockState.pickerAt < 3000;
  if (lockState.hiddenAt && !picking && away >= Math.max(5, cfg.after || 0) * 1000) showLock();
  lockState.pickerAt = 0;
});

document.addEventListener("click", (e) => {
  if (e.target && e.target.matches && e.target.matches('input[type="file"]')) lockState.pickerAt = Date.now();
}, true);

function petHubTile(tile) {
  if (petState.missing || !petState.loaded) return "";
  if (!petState.row) return tile("hub-pet", "heart", "date", "Mascota de racha", "Adopten un huevo y cuídenlo juntos", 0, true);
  const s = petStats();
  return tile("hub-pet", "heart", "date", escapeHtml(petName()), escapeHtml(s.fedMe ? (s.todayFull ? "Feliz: hoy lo cuidaron los dos" : `Falta ${partnerLabel()}`) : "Tiene hambre: dale de comer"), s.fedMe ? 0 : 1, true);
}

function openHub() {
  const photos = memoriesWithPhotos().length;
  const unlocked = unlockedIds();
  const viewed = readIds("np_ach_viewed") || new Set();
  const newAch = unlocked.filter((id) => !viewed.has(id)).length;
  const pendingWishes = Object.values(state.wishesById).filter((w) => !w.done_at).length;
  const otd = todaysMemories();
  const daysMeta = hubDaysMeta();
  const capsMeta = hubCapsMeta();
  const chMeta = hubChallengeMeta();
  const ex = state.explore || { pct: 0, cells: 0, km2: 0 };
  const exploreHtml = fog.on ? `
    <button class="explore-card" id="hub-explore" style="width:100%; text-align:left; color:var(--text);">
      <div class="big-ring">
        <svg viewBox="0 0 100 100"><circle class="ring-track" cx="50" cy="50" r="42" stroke-width="9"/><circle class="ring-fill" id="hub-ring" cx="50" cy="50" r="42" stroke-width="9" stroke-dasharray="263.9" stroke-dashoffset="263.9"/></svg>
        <div class="pct">${formatPct(ex.pct).replace("%", "")}<small>%</small></div>
      </div>
      <div>
        <div class="ttl">Juárez explorado</div>
        <div class="txt">${fog.points.length} ${fog.points.length === 1 ? "lugar iluminado" : "lugares iluminados"} · ${ex.km2.toFixed(1)} km² descubiertos. Toca para ver su mapa.</div>
      </div>
    </button>` : "";
  const tile = (id, ico, cls, title, meta, dot = 0, wide = false) => `
    <button class="hub-tile${wide ? " wide" : ""}" id="${id}">
      <div class="ico-box ${cls}">${icon(ico, ico === "star")}</div>
      <div><div class="t">${title}</div><div class="m">${meta}</div></div>
      ${dot ? `<span class="dot">${dot}</span>` : ""}
    </button>`;
  const backdrop = openSheet(`
    <button class="close-x" id="close-detail" aria-label="Cerrar">${icon("x")}</button>
    <h2>${icon("heart", true)} Nosotros</h2>
    <div class="sub">Todo lo suyo en un solo lugar</div>
    ${levelCardHtml()}
    ${exploreHtml}
    <div class="hub-grid">
      ${petHubTile(tile)}
      ${giftHubTile(tile)}
      ${tile("hub-gallery", "image", "", "Galería", `${photos} ${photos === 1 ? "foto" : "fotos"}`)}
      ${tile("hub-instants", "camera", "instant", "Instantáneas", "Tu archivo y recap", unseenInstants().length)}
      ${tile("hub-ach", "award", "alt", "Logros", `${unlocked.length} de ${visibleAchievements().length}`, newAch)}
      ${tile("hub-wish", "star", "wish", "Wishlist", pendingWishes ? `${pendingWishes} por visitar` : "Lugares soñados")}
      ${tile("hub-days", "calendarHeart", "date", "Fechas importantes", escapeHtml(daysMeta.meta), daysMeta.dot)}
      ${tile("hub-caps", "lock", "dim", "Cápsulas del tiempo", escapeHtml(capsMeta.meta), capsMeta.dot)}
      ${tile("hub-challenges", "trophy", "alt", escapeHtml(chMeta.title), escapeHtml(chMeta.meta), chMeta.dot, true)}
      ${tile("hub-wrapped", "sparkles", "alt", `Su ${wrappedDefaultYear()} juntos`, "Su año en tarjetas para compartir", 0, true)}
      ${tile("hub-outings", "route", "date", "Sus salidas", escapeHtml(hubOutingsMeta()), 0, true)}
      ${tile("hub-roulette", "dice", "date", "Ruleta de cita", "Que decida la suerte", 0, true)}
      ${otd.length ? tile("hub-otd", "history", "done", "Un día como hoy", otd[0].a.label, 0, true) : ""}
      ${tile("hub-settings", "sliders", "dim", "Ajustes", "Mapa, recordatorios y más", 0, true)}
    </div>
  `);
  backdrop.querySelector("#close-detail").addEventListener("click", closeSheet);
  backdrop.querySelectorAll(".hub-tile").forEach((el, i) => { el.style.animationDelay = 0.08 + i * 0.05 + "s"; });
  const petTile = backdrop.querySelector("#hub-pet");
  if (petTile) petTile.addEventListener("click", openPetSheet);
  const giftTile = backdrop.querySelector("#hub-gifts");
  if (giftTile) giftTile.addEventListener("click", openGifts);
  backdrop.querySelector("#hub-gallery").addEventListener("click", () => openGallery());
  backdrop.querySelector("#hub-level").addEventListener("click", openLevel);
  backdrop.querySelector("#hub-instants").addEventListener("click", () => {
    if (unseenInstants().length) {
      closeSheet();
      openInstantViewer();
    } else {
      openInstantArchive();
    }
  });
  backdrop.querySelector("#hub-ach").addEventListener("click", openAchievements);
  backdrop.querySelector("#hub-wish").addEventListener("click", openWishList);
  backdrop.querySelector("#hub-days").addEventListener("click", () => openSpecialDays());
  backdrop.querySelector("#hub-caps").addEventListener("click", () => openCapsules());
  backdrop.querySelector("#hub-challenges").addEventListener("click", openChallenges);
  backdrop.querySelector("#hub-wrapped").addEventListener("click", () => {
    closeSheet();
    openWrapped();
  });
  backdrop.querySelector("#hub-outings").addEventListener("click", openOutings);
  backdrop.querySelector("#hub-roulette").addEventListener("click", openRoulette);
  backdrop.querySelector("#hub-settings").addEventListener("click", openSettings);
  const otdBtn = backdrop.querySelector("#hub-otd");
  if (otdBtn) otdBtn.addEventListener("click", () => openOtd(otd[0].m, otd[0].a));
  const exBtn = backdrop.querySelector("#hub-explore");
  if (exBtn) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const ring = backdrop.querySelector("#hub-ring");
      if (ring) ring.style.strokeDashoffset = ringOffset(ex.pct, 263.9);
    }));
    exBtn.addEventListener("click", () => {
      closeSheet();
      state.map.flyTo({ center: [JUAREZ_CENTER.lng, JUAREZ_CENTER.lat], zoom: 11.4, pitch: 0, duration: 2600, essential: true });
    });
  }
}

async function syncTimezone() {
  let tz = null;
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch (e) {}
  if (!tz || !state.me || state.me.tz === tz || !("tz" in state.me)) return;
  state.me.tz = tz;
  await supabase.from("devices").update({ tz }).eq("id", state.deviceId);
}

async function saveReminder(field, value) {
  let tz = null;
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch (e) {}
  const patch = { [field]: value };
  if (tz) patch.tz = tz;
  const { error } = await supabase.from("devices").update(patch).eq("id", state.deviceId);
  if (error) {
    toast("No se pudo guardar el recordatorio", "alert");
    return false;
  }
  state.me = { ...(state.me || {}), ...patch };
  return true;
}

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}

const PRESENCE_MS = 15000;
const presence = { timer: null };

function presenceUrl() {
  return `${cfg.SUPABASE_URL}/rest/v1/presence?on_conflict=device_id`;
}

function presenceHeaders() {
  return {
    apikey: cfg.SUPABASE_ANON_KEY,
    ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
    "Content-Type": "application/json",
    Prefer: "resolution=merge-duplicates,return=minimal"
  };
}

function setPresence(on) {
  if (!state.deviceId || state.leaving) return;
  try {
    fetch(presenceUrl(), {
      method: "POST",
      headers: presenceHeaders(),
      body: JSON.stringify({ device_id: state.deviceId, active_at: on ? new Date().toISOString() : null }),
      keepalive: !on
    }).catch(() => {});
  } catch (e) {}
}

function startPresence() {
  const beat = () => {
    if (document.visibilityState === "visible") setPresence(true);
  };
  beat();
  clearInterval(presence.timer);
  presence.timer = setInterval(beat, PRESENCE_MS);
  document.addEventListener("visibilitychange", () => {
    setPresence(document.visibilityState === "visible");
  });
  window.addEventListener("pagehide", () => setPresence(false));
  window.addEventListener("pageshow", beat);
}

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  try {
    await navigator.serviceWorker.register("./sw.js");
    const reg = await navigator.serviceWorker.ready;
    const send = () => {
      const urls = performance.getEntriesByType("resource").map((e) => e.name)
        .filter((u) => /^https:\/\/(unpkg\.com|esm\.sh|fonts\.googleapis\.com|fonts\.gstatic\.com|tiles\.openfreemap\.org)\//.test(u) || (u.startsWith(location.origin) && !/\/(rest|auth|storage|functions)\/v1\//.test(u)));
      urls.push(new URL("./index.html", location.href).href, new URL("./app.js", location.href).href);
      if (reg.active) reg.active.postMessage({ type: "precache", urls: [...new Set(urls)] });
    };
    send();
    setTimeout(send, 12000);
  } catch (e) {}
}

async function enablePush() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    toast("En iPhone, primero agrega la app a tu pantalla de inicio", "bell");
    return;
  }
  try {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      toast("No se activaron las notificaciones", "bell");
      return;
    }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(cfg.VAPID_PUBLIC_KEY)
      });
    }
    await supabase.from("devices").update({ push_subscription: sub.toJSON() }).eq("id", state.deviceId);
    toast("Notificaciones activadas", "bell");
  } catch (e) {
    toast("No se pudieron activar las notificaciones", "bell");
  }
}

(function init() {
  hydrateIcons();
  setBtn(document.getElementById("btn-create-couple"), "heart", "Crear nuestro código");
  setBtn(document.getElementById("btn-show-join"), "key", "Ingresar código");
  setBtn(document.getElementById("btn-join-couple"), "link", "Unirme");
  splitLetters(document.querySelector("#screen-pairing h1"));
  spawnFloatingHearts();
  const unlinked = sessionStorage.getItem("np_unlinked");
  if (unlinked) {
    sessionStorage.removeItem("np_unlinked");
    const msg = {
      partner: "Tu pareja desvinculó sus cuentas",
      session: "Tu sesión en este teléfono ya no es válida. Vuelvan a vincularse"
    }[unlinked] || "Cuentas desvinculadas";
    setTimeout(() => toast(msg, "unlink", 4500), 700);
  }
  const giftParam = new URLSearchParams(location.search).get("regalo");
  const giftCode = giftParam ? giftCodeFrom(giftParam) : null;
  if (giftCode) localStorage.setItem(GIFT_CODE_KEY, giftCode);
  if (localStorage.getItem(LS.coupleId) && localStorage.getItem(LS.deviceId)) {
    bootApp();
  } else {
    ensureSession();
    if (giftParam) history.replaceState(null, "", location.pathname);
    if (giftCode) showGiftLanding(giftCode);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    checkStillLinked();
    if (state.coupleId && state.streak) refreshStreakUi();
  });
})();
