// Admin API for the hidden admin page. Every request must carry the ADMIN_PASSWORD
// (an Edge Function secret) in the x-admin-password header. Changes are quiet: nothing posts to Discord.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { discordApi } from "./discord.ts";
import { isValidTimeZone } from "./schedule.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-admin-password",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

class AdminError extends Error {}

async function sha256(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
}

/** Constant-time comparison of the given password with the ADMIN_PASSWORD secret. */
async function passwordOk(given: string | null): Promise<boolean> {
  const expected = Deno.env.get("ADMIN_PASSWORD");
  if (!expected || !given) return false;
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function handleAdmin(req: Request, db: SupabaseClient): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!Deno.env.get("ADMIN_PASSWORD")) return json({ error: "ADMIN_PASSWORD isn't set in Supabase yet." }, 503);
  if (!(await passwordOk(req.headers.get("x-admin-password")))) {
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    return json({ error: "Wrong password." }, 401);
  }
  let body: Any;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Bad request." }, 400);
  }
  try {
    return json(await run(db, body));
  } catch (err) {
    if (err instanceof AdminError) return json({ error: err.message }, 400);
    console.error("admin error", err);
    return json({ error: "Something went wrong. Check the function logs." }, 500);
  }
}

async function board(db: SupabaseClient, id: unknown) {
  const { data, error } = await db.from("sb_boards").select("*").eq("id", Number(id)).maybeSingle();
  if (error) throw error;
  if (!data) throw new AdminError("That board doesn't exist anymore.");
  return data;
}

function cleanName(name: unknown): string {
  const n = String(name ?? "").trim();
  if (!n || n.length > 50) throw new AdminError("Board names need 1 to 50 characters.");
  return n;
}

function num(v: unknown, what = "Points"): number {
  const n = Number(v);
  if (v === "" || v === null || !Number.isFinite(n)) throw new AdminError(`${what} must be a number.`);
  return n;
}

async function run(db: SupabaseClient, b: Any): Promise<Any> {
  switch (b.action) {
    case "check":
      return { ok: true };

    case "data": {
      const [boards, scores, quotes, guilds] = await Promise.all([
        db.from("sb_boards").select("*").order("name").throwOnError(),
        db.from("sb_scores").select("board_id, user_id, display_name, points").throwOnError(),
        db.from("sb_quotes").select("id, guild_id, text, added_by_name, created_at").order("created_at", { ascending: false }).throwOnError(),
        discordApi("GET", "/users/@me/guilds"),
      ]);
      const servers = await Promise.all((guilds as Any[]).map(async (g) => {
        const [members, channels] = await Promise.all([
          discordApi("GET", `/guilds/${g.id}/members?limit=1000`),
          discordApi("GET", `/guilds/${g.id}/channels`),
        ]);
        return {
          id: g.id, name: g.name,
          members: (members as Any[]).filter((m) => !m.user.bot).map((m) => ({
            id: m.user.id, name: m.nick ?? m.user.global_name ?? m.user.username, username: m.user.username,
          })).sort((x, y) => x.name.localeCompare(y.name)),
          channels: (channels as Any[]).filter((c) => c.type === 0 || c.type === 5)
            .sort((x, y) => x.position - y.position).map((c) => ({ id: c.id, name: c.name })),
        };
      }));
      return { boards: boards.data, scores: scores.data, quotes: quotes.data, servers };
    }

    case "create_board": {
      const name = cleanName(b.name);
      const { data, error } = await db.from("sb_boards").insert({ guild_id: String(b.guild_id), name }).select().single();
      if (error?.code === "23505") throw new AdminError(`A board called ${name} already exists.`);
      if (error) throw error;
      return { board: data };
    }

    case "rename_board": {
      await board(db, b.id);
      const name = cleanName(b.name);
      const { error } = await db.from("sb_boards").update({ name }).eq("id", Number(b.id));
      if (error?.code === "23505") throw new AdminError(`A board called ${name} already exists.`);
      if (error) throw error;
      return { ok: true };
    }

    case "delete_board":
      await board(db, b.id);
      await db.from("sb_boards").delete().eq("id", Number(b.id)).throwOnError();
      return { ok: true };

    case "set_score": {
      await board(db, b.board_id);
      if (!b.user_id) throw new AdminError("Pick a person.");
      await db.from("sb_scores").upsert({
        board_id: Number(b.board_id), user_id: String(b.user_id), display_name: String(b.display_name ?? "") || null,
        points: num(b.points), updated_at: new Date().toISOString(),
      }, { onConflict: "board_id,user_id" }).throwOnError();
      return { ok: true };
    }

    case "remove_member":
      await db.from("sb_scores").delete().eq("board_id", Number(b.board_id)).eq("user_id", String(b.user_id)).throwOnError();
      return { ok: true };

    case "set_schedule": {
      const current = await board(db, b.id);
      const on = b.enabled === true;
      const tz = String(b.reset_tz || "America/New_York");
      if (on && !isValidTimeZone(tz)) throw new AdminError(`${tz} isn't a time zone I know.`);
      const day = on ? Math.trunc(num(b.reset_weekday, "Day")) : null;
      const hour = on ? Math.trunc(num(b.reset_hour, "Hour")) : null;
      if (on && (day! < 0 || day! > 6 || hour! < 0 || hour! > 23)) throw new AdminError("Pick a valid day and hour.");
      const award = b.award_board_id ? Number(b.award_board_id) : null;
      if (award === current.id) throw new AdminError("A board can't award points to itself.");
      if (award) await board(db, award);
      await db.from("sb_boards").update({
        reset_weekday: day, reset_hour: hour, reset_tz: tz,
        award_board_id: award, announce_channel_id: b.announce_channel_id ? String(b.announce_channel_id) : null,
      }).eq("id", current.id).throwOnError();
      return { ok: true };
    }

    case "delete_quote": {
      const { data, error } = await db.from("sb_quotes").delete().eq("id", Number(b.id)).select("id");
      if (error) throw error;
      if (!data.length) throw new AdminError("That quote doesn't exist anymore.");
      return { ok: true };
    }

    case "reset_now": {
      await board(db, b.id);
      const { data, error } = await db.rpc("sb_reset_board", { p_board: Number(b.id), p_award: b.award === true, p_automatic: false });
      if (error) throw error;
      return { result: data };
    }
  }
  throw new AdminError("Unknown action.");
}
