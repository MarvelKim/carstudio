const credentialVersion = 1;
const readyDatabases = new WeakSet();

const json = (ok, status) => Response.json({ ok }, {
  status,
  headers: { "Cache-Control": "no-store" }
});

const toHex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const hash = async (password) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(password));
  return toHex(new Uint8Array(digest));
};

const getVerifier = async (db) => {
  if (!readyDatabases.has(db)) {
    await db.prepare(`CREATE TABLE IF NOT EXISTS test_access_credentials (
      version INTEGER PRIMARY KEY,
      verifier TEXT NOT NULL
    )`).run();
    readyDatabases.add(db);
  }

  const read = () => db.prepare("SELECT verifier FROM test_access_credentials WHERE version = ?")
    .bind(credentialVersion).first("verifier");
  const existing = await read();
  if (existing) return existing;

  const password = toHex(crypto.getRandomValues(new Uint8Array(32)));
  await db.prepare("INSERT OR IGNORE INTO test_access_credentials (version, verifier) VALUES (?, ?)")
    .bind(credentialVersion, await hash(password)).run();
  return read();
};

const hashesMatch = (expected, candidate) => {
  if (typeof expected !== "string" || expected.length !== candidate.length) return false;
  let difference = 0;
  for (let i = 0; i < candidate.length; i++) {
    difference |= expected.charCodeAt(i) ^ candidate.charCodeAt(i);
  }
  return difference === 0;
};

export async function onRequestPost({ request, env }) {
  if (request.headers.get("Origin") !== new URL(request.url).origin) return json(false, 403);

  const body = await request.json().catch(() => null);
  const password = body?.password;
  if (typeof password !== "string" || !password || password.length > 128) return json(false, 400);
  if (!env.GAME_RANKING_DB) return json(false, 503);

  try {
    const verifier = await getVerifier(env.GAME_RANKING_DB);
    return hashesMatch(verifier, await hash(password)) ? json(true, 200) : json(false, 401);
  } catch {
    return json(false, 503);
  }
}
