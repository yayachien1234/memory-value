// Memory & Value: the guest door.
// A guest has no account, so the library's rules (each person sees only their own memories) keep
// everything from them. This function opens exactly one memory: the one whose 12-digit code the
// guest has just scanned off a label. It cannot list memories, and it only hands out links that
// expire after an hour.
//
// Deploy: Supabase dashboard -> Edge Functions -> Deploy a new function -> Via Editor,
// name it guest-memory, paste this file, Deploy. Then turn off "Verify JWT" for this function
// (guests have no sign-in token). The server's own key is read from the function's environment;
// it never appears in the web page.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

function serverKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  try {                                                   // projects that use the newer secret keys
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    return keys.default || Object.values(keys)[0] || "";
  } catch { return ""; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);
  let code = "";
  try { code = String((await req.json()).code || ""); } catch { /* answered below */ }
  if (!/^[0-9]{12}$/.test(code)) return json({ error: "A code is 12 digits." }, 400);

  const sb = createClient(Deno.env.get("SUPABASE_URL")!, serverKey(), { auth: { persistSession: false } });
  const { data: row, error } = await sb.from("memories")
    .select("id, recorded_at, place, souvenir, envelope, photo_path, video_path, video_type, label_path")
    .eq("id", code).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) return json({ error: "The library could not be read." }, 500);
  if (!row) return json({ found: false });

  const sign = async (path: string | null) => {
    if (!path) return null;
    const { data } = await sb.storage.from("memories").createSignedUrl(path, 3600);
    return data ? data.signedUrl : null;
  };
  const [video, photo, label] = await Promise.all([sign(row.video_path), sign(row.photo_path), sign(row.label_path)]);
  // the guest gets the words and the links, not where the files are kept
  return json({
    found: true,
    memory: { id: row.id, recorded_at: row.recorded_at, place: row.place, souvenir: row.souvenir, envelope: row.envelope, video_type: row.video_type },
    urls: { video, photo, label },
  });
});
