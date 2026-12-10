import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const VAPID_PUBLIC_KEY = Deno.env.get("VAPID_PUBLIC_KEY")!;
const VAPID_PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY")!;
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") || "mailto:hola@example.com";

webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

async function sendTo(deviceId, title, body, url = "./") {
  if (!deviceId) return;
  const { data: device } = await supabase
    .from("devices")
    .select("push_subscription")
    .eq("id", deviceId)
    .single();
  if (!device || !device.push_subscription) return;
  try {
    await webpush.sendNotification(
      device.push_subscription,
      JSON.stringify({ title, body, url, tag: "np-notify" })
    );
  } catch (err) {
    console.error("push error", deviceId, err);
  }
}

Deno.serve(async (req) => {
  const payload = await req.json();
  const table = payload.table;
  const type = payload.type;
  const record = payload.record;
  const old = payload.old_record;

  try {
    if (table === "missions" && type === "INSERT") {
      const body = record.note ? `${record.title} — ${record.note}` : record.title;
      await sendTo(record.assigned_to, "Nueva misión", body, `./?mission=${record.id}`);
    } else if (table === "missions" && type === "UPDATE") {
      if (record.status === "completed" && old?.status !== "completed") {
        await sendTo(record.requested_by, "Misión completada", record.title, `./?mission=${record.id}`);
      }
    } else if (table === "memories" && type === "INSERT") {
      const { data: devices } = await supabase
        .from("devices")
        .select("id")
        .eq("couple_id", record.couple_id)
        .neq("id", record.author_device);
      for (const d of devices || []) {
        await sendTo(
          d.id,
          "Nuevo recuerdo",
          record.note ? record.note.slice(0, 80) : "Se guardó un recuerdo en el mapa"
        );
      }
    } else if (table === "dates" && type === "INSERT") {
      const { data: devices } = await supabase
        .from("devices")
        .select("id")
        .eq("couple_id", record.couple_id)
        .neq("id", record.created_by);
      const body = record.place_name ? `${record.title} en ${record.place_name}` : record.title;
      for (const d of devices || []) {
        await sendTo(d.id, "Te invitaron a una cita", body, `./?date=${record.id}`);
      }
    } else if (table === "dates" && type === "UPDATE" && old?.status !== record.status) {
      if (record.status === "accepted") {
        await sendTo(record.created_by, "Tu pareja aceptó la cita", record.title, `./?date=${record.id}`);
      } else if (record.status === "declined") {
        await sendTo(record.created_by, "Tu pareja no puede ir a la cita", record.title, `./?date=${record.id}`);
      }
    } else if (table === "snaps" && type === "INSERT") {
      const { data: devices } = await supabase
        .from("devices")
        .select("id")
        .eq("couple_id", record.couple_id)
        .neq("id", record.sender);
      const title = record.kind === "photo" ? "Nueva instantánea" : "Nuevo mensaje";
      const body = record.kind === "photo"
        ? "Tu pareja te envió una instantánea. Ábrela antes de que desaparezca."
        : String(record.body || "").slice(0, 120);
      for (const d of devices || []) {
        await sendTo(d.id, title, body, "./?streak=1");
      }
    }
    return new Response("ok");
  } catch (err) {
    console.error(err);
    return new Response("error", { status: 500 });
  }
});
