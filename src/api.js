require("dotenv").config();

const API_BASE_URL = process.env.API_BASE_URL;
const API_SECRET = process.env.API_SECRET;
const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL;

async function sendLog(title, description, fields = []) {
  if (!DISCORD_WEBHOOK_URL) return;

  try {
    const response = await fetch(DISCORD_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "SANTA BOT",
        embeds: [{
          title,
          description,
          color: 15158332,
          fields,
          footer: { text: "SANTA BOT • System Logs" },
          timestamp: new Date().toISOString()
        }]
      })
    });

    if (!response.ok) {
      console.error("SANTA_WEBHOOK_ERROR:", response.status);
    }
  } catch (error) {
    console.error("SANTA_WEBHOOK_ERROR:", error.message);
  }
}

async function request(route, method = "POST", body = {}) {
  if (!API_BASE_URL) {
    throw new Error("SANTA_API_NOT_CONFIGURED");
  }

  if (!API_SECRET) {
    throw new Error("SANTA_API_SECRET_MISSING");
  }

  const response = await fetch(
    `${API_BASE_URL.replace(/\/$/, "")}${route}`,
    {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${API_SECRET}`,
      },
      body: method === "GET" ? undefined : JSON.stringify(body),
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.message || `API_ERROR_${response.status}`);
  }

  return data;
}

async function loggedRequest(
  route,
  body,
  title,
  description,
  fields = []
) {
  const result = await request(route, "POST", body);
  await sendLog(title, description, fields);
  return result;
}

module.exports = {
  request,

  // ============ KEYS ============

  createKey(discordId, duration = "lifetime") {
    return loggedRequest(
      "/api/keys",
      { discordId, duration },
      "🔑 Key Created",
      "A new key has been created.",
      [
        { name: "Discord User ID", value: String(discordId) },
        { name: "Duration", value: String(duration) }
      ]
    );
  },

  deleteUserKey(discordId, reason) {
    return loggedRequest(
      "/api/keys/revoke-user",
      { discordId },
      "🗑️ Key Revoked",
      "A user's key has been revoked.",
      [
        { name: "Discord User ID", value: String(discordId) },
        { name: "Reason", value: String(reason || "Not specified") }
      ]
    );
  },

  freezeKey(key, reason = "MANUAL") {
    return loggedRequest(
      "/api/keys/freeze",
      { key, reason },
      "❄️ Key Frozen",
      "An access key has been frozen.",
      [
        { name: "Key", value: String(key) },
        { name: "Reason", value: String(reason) }
      ]
    );
  },

  unfreezeKey(key) {
    return loggedRequest(
      "/api/keys/unfreeze",
      { key },
      "🔥 Key Unfrozen",
      "An access key has been unfrozen."
    );
  },

  redeemKey(key, discordId) {
    return loggedRequest(
      "/api/keys/redeem",
      { key, discordId },
      "🔓 Key Redeemed",
      "An access key has been redeemed.",
      [{ name: "Discord User ID", value: String(discordId) }]
    );
  },

  // ============ HWID ============

  resetHwid(discordId) {
    return loggedRequest(
      "/api/keys/reset-hwid",
      { discordId },
      "🔄 HWID Reset",
      "A user reset their HWID (device + autosaves cleared).",
      [{ name: "Discord User ID", value: String(discordId) }]
    );
  },

  resetDevice(discordId) {
    return this.resetHwid(discordId);
  },

  approveHwidReset(key) {
    return loggedRequest(
      "/api/keys/approve-hwid-reset",
      { key },
      "✅ HWID Reset Approved",
      "An administrator approved an HWID reset.",
      [{ name: "Key", value: String(key) }]
    );
  },

  verifyDevice(key, discordId, hwid) {
    return request("/api/keys/verify-device", "POST", {
      key,
      discordId,
      hwid
    });
  },

  // ============ BLACKLIST / WHITELIST (par script) ============

  blacklist(discordId, scriptName, reason) {
    return loggedRequest(
      "/api/users/blacklist",
      { discordId, scriptName, reason },
      "🚫 User Blacklisted",
      "A user has been added to a script's blacklist.",
      [
        { name: "Discord User ID", value: String(discordId) },
        { name: "Script", value: String(scriptName || "ALL") },
        { name: "Reason", value: String(reason || "Not specified") }
      ]
    );
  },

  unblacklist(discordId, scriptName) {
    return loggedRequest(
      "/api/users/blacklist/remove",
      { discordId, scriptName },
      "✅ User Removed From Blacklist",
      "A user has been removed from a script's blacklist.",
      [
        { name: "Discord User ID", value: String(discordId) },
        { name: "Script", value: String(scriptName || "ALL") }
      ]
    );
  },

  whitelist(discordId, scriptName, reason) {
    return loggedRequest(
      "/api/users/whitelist",
      { discordId, scriptName, reason },
      "✅ User Whitelisted",
      "A user has been added to a script's whitelist.",
      [
        { name: "Discord User ID", value: String(discordId) },
        { name: "Script", value: String(scriptName || "ALL") },
        { name: "Reason", value: String(reason || "Not specified") }
      ]
    );
  },

  unwhitelist(discordId, scriptName) {
    return loggedRequest(
      "/api/users/whitelist/remove",
      { discordId, scriptName },
      "❌ User Removed From Whitelist",
      "A user has been removed from a script's whitelist.",
      [
        { name: "Discord User ID", value: String(discordId) },
        { name: "Script", value: String(scriptName || "ALL") }
      ]
    );
  },

  // ============ SCRIPTS ============

  createScript(name, code) {
    return loggedRequest(
      "/api/scripts",
      { name, code },
      "📜 Script Created",
      "A new script has been registered.",
      [{ name: "Script", value: String(name) }]
    );
  },

  deleteScript(name) {
    return loggedRequest(
      "/api/scripts/delete",
      { name },
      "🗑️ Script Deleted",
      "A script has been deleted.",
      [{ name: "Script", value: String(name) }]
    );
  },

  getScripts() {
    return request("/api/scripts", "GET");
  },

  getScript(discordId, scriptName) {
    return request("/api/scripts/access", "POST", {
      discordId,
      scriptName
    });
  },

  // ============ RAW PRIVATE LINKS ============

  /**
   * Génère un lien raw PRIVÉ unique par utilisateur + script.
   * Retourne { url: "https://..." }
   */
  getPrivateRawLink(discordId, scriptName) {
    return request("/api/scripts/raw-link", "POST", {
      discordId,
      scriptName
    });
  },

  createPrivateRaw(discordId, scriptName) {
    return this.getPrivateRawLink(discordId, scriptName);
  },

  // ============ USER INFO ============

  /**
   * Retourne { key, whitelisted, blacklisted, script, scriptName, status }
   * - key : la clé redeem de l'utilisateur (ou null)
   * - whitelisted : true si whitelist sur au moins un script
   * - script / scriptName : script associé à la clé ou à la whitelist
   */
  getMyInfo(discordId) {
    return request("/api/users/info", "POST", { discordId });
  },

  // ============ TICKETS ============

  nextTicketNumber(type, discordId) {
    return request("/api/tickets/next-number", "POST", {
      type,
      discordId
    });
  },

  // ============ KEYDROP ============

  /**
   * Génère `count` clés pour un keydrop.
   * Retourne { keys: [ { key: "SANTA-..." }, ... ] }
   */
  createKeyDrop(count) {
    return request("/api/keys/keydrop", "POST", { count });
  },

  generateDropKeys(count) {
    return this.createKeyDrop(count);
  },
};
