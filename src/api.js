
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

  resetHwid(key) {
    return loggedRequest(
      "/api/keys/reset-hwid",
      { key },
      "🔄 HWID Reset Requested",
      "An HWID reset has been requested.",
      [{ name: "Key", value: String(key) }]
    );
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

  blacklist(discordId, reason) {
    return loggedRequest(
      "/api/users/blacklist",
      { discordId, reason },
      "🚫 User Blacklisted",
      "A user has been added to the blacklist.",
      [
        { name: "Discord User ID", value: String(discordId) },
        { name: "Reason", value: String(reason || "Not specified") }
      ]
    );
  },

  unblacklist(discordId) {
    return loggedRequest(
      "/api/users/blacklist/remove",
      { discordId },
      "✅ User Removed From Blacklist",
      "A user has been removed from the blacklist.",
      [{ name: "Discord User ID", value: String(discordId) }]
    );
  },

  whitelist(discordId, reason) {
    return loggedRequest(
      "/api/users/whitelist",
      { discordId, reason },
      "✅ User Whitelisted",
      "A user has been added to the whitelist.",
      [
        { name: "Discord User ID", value: String(discordId) },
        { name: "Reason", value: String(reason || "Not specified") }
      ]
    );
  },

  unwhitelist(discordId) {
    return loggedRequest(
      "/api/users/whitelist/remove",
      { discordId },
      "❌ User Removed From Whitelist",
      "A user has been removed from the whitelist.",
      [{ name: "Discord User ID", value: String(discordId) }]
    );
  },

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

  redeemKey(key, discordId) {
    return loggedRequest(
      "/api/keys/redeem",
      { key, discordId },
      "🔓 Key Redeemed",
      "An access key has been redeemed.",
      [{ name: "Discord User ID", value: String(discordId) }]
    );
  },

  getScripts() {
    return request("/api/scripts", "GET");
  },

  getMyInfo(discordId) {
    return request("/api/users/info", "POST", { discordId });
  },

  getScript(discordId, scriptName) {
    return request("/api/scripts/access", "POST", {
      discordId,
      scriptName
    });
  },

  nextTicketNumber(type, discordId) {
    return request("/api/tickets/next-number", "POST", {
      type,
      discordId
    });
  }
};
