
require("dotenv").config();

const API_BASE_URL = process.env.API_BASE_URL;
const API_SECRET = process.env.API_SECRET;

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

module.exports = {
  request,

  createKey(discordId) {
    return request("/api/keys", "POST", { discordId });
  },

  deleteUserKey(discordId, reason) {
    return request("/api/keys/revoke-user", "POST", {
      discordId,
      reason,
    });
  },

  freezeKey(key) {
    return request("/api/keys/freeze", "POST", { key });
  },

  unfreezeKey(key) {
    return request("/api/keys/unfreeze", "POST", { key });
  },

  blacklist(discordId, reason) {
    return request("/api/blacklist", "POST", {
      discordId,
      reason,
    });
  },

  unblacklist(discordId) {
    return request("/api/blacklist/remove", "POST", { discordId });
  },

  whitelist(discordId, reason) {
    return request("/api/whitelist", "POST", {
      discordId,
      reason,
    });
  },

  unwhitelist(discordId) {
    return request("/api/whitelist/remove", "POST", { discordId });
  },

  createScript(name, code) {
    return request("/api/scripts", "POST", { name, code });
  },

  deleteScript(name) {
    return request("/api/scripts/delete", "POST", { name });
  },

  redeemKey(key, discordId) {
    return request("/api/keys/redeem", "POST", {
      key,
      discordId,
    });
  },

  getMyInfo(discordId) {
    return request("/api/users/info", "POST", { discordId });
  },

  getScript(discordId, scriptName) {
    return request("/api/scripts/access", "POST", {
      discordId,
      scriptName,
    });
  },

  nextTicketNumber(type, discordId) {
    return request("/api/tickets/next-number", "POST", {
      type,
      discordId,
    });
  },
};
