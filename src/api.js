
require("dotenv").config();

const API_BASE_URL = process.env.API_BASE_URL;
const API_SECRET = process.env.API_SECRET;

async function apiRequest(route, options = {}) {
  if (!API_BASE_URL) {
    throw new Error("SANTA_API_NOT_CONFIGURED");
  }

  const response = await fetch(
    `${API_BASE_URL.replace(/\/$/, "")}${route}`,
    {
      method: options.method || "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${API_SECRET}`,
      },
      body: options.body
        ? JSON.stringify(options.body)
        : undefined,
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.message || `API_ERROR_${response.status}`);
  }

  return data;
}

module.exports = {
  request: apiRequest,

  checkLicense(key, discordId) {
    return apiRequest("/api/license/check", {
      method: "POST",
      body: { key, discordId },
    });
  },

  createKey(discordId) {
    return apiRequest("/api/keys", {
      method: "POST",
      body: { discordId },
    });
  },

  deleteUserKey(discordId, reason) {
    return apiRequest("/api/keys/revoke-user", {
      method: "POST",
      body: { discordId, reason },
    });
  },

  freezeKey(key) {
    return apiRequest("/api/keys/freeze", {
      method: "POST",
      body: { key },
    });
  },

  unfreezeKey(key) {
    return apiRequest("/api/keys/unfreeze", {
      method: "POST",
      body: { key },
    });
  },

  blacklist(discordId, reason) {
    return apiRequest("/api/blacklist", {
      method: "POST",
      body: { discordId, reason },
    });
  },

  unblacklist(discordId) {
    return apiRequest("/api/blacklist/remove", {
      method: "POST",
      body: { discordId },
    });
  },

  whitelist(discordId, reason) {
    return apiRequest("/api/whitelist", {
      method: "POST",
      body: { discordId, reason },
    });
  },

  unwhitelist(discordId) {
    return apiRequest("/api/whitelist/remove", {
      method: "POST",
      body: { discordId },
    });
  },

  createScript(name, code) {
    return apiRequest("/api/scripts", {
      method: "POST",
      body: { name, code },
    });
  },
};
