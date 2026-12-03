import nacl from "npm:tweetnacl@1.0.3";

const API = "https://discord.com/api/v10";
const env = (k: string) => {
  const v = Deno.env.get(k);
  if (!v) throw new Error(`Missing secret ${k}`);
  return v;
};

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Verify Discord's Ed25519 request signature. Discord rejects the endpoint if this is missing. */
export function verifySignature(body: string, signature: string | null, timestamp: string | null): boolean {
  if (!signature || !timestamp) return false;
  try {
    return nacl.sign.detached.verify(
      new TextEncoder().encode(timestamp + body),
      hexToBytes(signature),
      hexToBytes(env("DISCORD_PUBLIC_KEY")),
    );
  } catch {
    return false;
  }
}

export async function discordApi(method: string, path: string, body?: unknown) {
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: `Bot ${env("DISCORD_BOT_TOKEN")}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Discord ${method} ${path} failed: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

export const registerCommands = (commands: unknown[]) =>
  discordApi("PUT", `/applications/${env("DISCORD_APP_ID")}/commands`, commands);

export const sendMessage = (channelId: string, payload: unknown) =>
  discordApi("POST", `/channels/${channelId}/messages`, payload);

/** Replace the "thinking..." placeholder of a deferred interaction. */
export const editOriginal = (token: string, payload: unknown) =>
  fetch(`${API}/webhooks/${env("DISCORD_APP_ID")}/${token}/messages/@original`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

export type Person = { id: string; name: string };

// deno-lint-ignore no-explicit-any
export function displayName(member: any, user: any): string {
  return member?.nick ?? user?.global_name ?? user?.username ?? "Unknown";
}

/** Everyone in the server with a role. Needs the Server Members Intent turned on in the Developer Portal. */
export async function membersWithRole(guildId: string, roleId: string): Promise<Person[]> {
  const people: Person[] = [];
  let after = "0";
  while (true) {
    // deno-lint-ignore no-explicit-any
    const page: any[] = await discordApi("GET", `/guilds/${guildId}/members?limit=1000&after=${after}`);
    for (const m of page) {
      // @everyone's role id equals the guild id and isn't listed on members
      if (!m.user.bot && (roleId === guildId || m.roles.includes(roleId))) {
        people.push({ id: m.user.id, name: displayName(m, m.user) });
      }
    }
    if (page.length < 1000) break;
    after = page[page.length - 1].user.id;
  }
  return people;
}
