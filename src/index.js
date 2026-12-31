require("dotenv").config();

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ChannelType,
  PermissionFlagsBits,
} = require("discord.js");

const api = require("./api");

const {
  DISCORD_TOKEN,
  CLIENT_ID,
  GUILD_ID,
  MANAGER_ROLE_ID,
  RAW_BASE_URL,
} = process.env;

if (!DISCORD_TOKEN || !CLIENT_ID || !GUILD_ID) {
  throw new Error("Missing Discord environment variables.");
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
});

const activeTicketCreations = new Set();
const pendingPanels = new Map();
const panelMessageScripts = new Map();

// HWID cooldown: 24h per user
const HWID_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const hwidCooldowns = new Map();

// Active keydrops
const activeKeyDrops = new Map();

// Stockage local user -> { key, scriptName }
const userKeys = new Map();

// Cache pour le bouton Mobile View : `${userId}:${scriptName}` -> code
const mobileViewCache = new Map();

// ============ EMOJIS CUSTOM ============
const EMOJI = {
  getScript: "<:IMG_7792:1588221082341613690>",
  resetHwid: "<:IMG_7796:1588221267662610512>",
  redeemKey: "<:IMG_7795:1588221014989340774>",
  myInfo: "<:IMG_7791:1588220417666191370>",
  candy: "<:IMG_7798:1588221615605555230>",
  hourglass: "<:IMG_7796:1588221267662610512>",
  downArrow: "<:IMG_7797:1588221310423797944>",
  cross: "<:IMG_7790:1588220433008820224>",
  settings: "<:IMG_7791:1588220417666191370>",
  certified: "<:IMG_7793:1588221064402698310>",
};

// ============ RACCOURCIS ÉMOJIS ============
const SHORTCODES = {
  ":Candy:": "<:IMG_7801:1588226620412403733>",
  ":lava:": "<:IMG_7802:1588226603908071527>",
  ":raimbow:": "<:IMG_7800:1588226638666010885>",
  ":robux:": "<:IMG_7803:1588226945597055087>",
  ":kitty:": "<a:IMG_7804:1588227340302024946>",
  ":garama:": "<:IMG_7808:1588231515765080289>",
  ":capitano:": "<:IMG_7810:1588232627909951628>",
  ":cerberus:": "<:IMG_7697:1588232886971011093>",
  ":gold:": "<:IMG_7812:1588233163447210074>",
  ":argent:": "<:IMG_7806:1588230367221907509>",
  ":GTA6:": "<:IMG_7799:1588225455872287000>",
};

function formatShortcodes(text) {
  if (!text) return text;
  let out = String(text);
  for (const [code, emoji] of Object.entries(SHORTCODES)) {
    out = out.split(code).join(emoji);
  }
  return out;
}

// ============ STOCKAGE DES RÔLES BUYER PAR SCRIPT ============
const BUYER_ROLES_FILE = path.join(__dirname, "buyer_roles.json");

function loadBuyerRoles() {
  try {
    if (fs.existsSync(BUYER_ROLES_FILE)) {
      return JSON.parse(fs.readFileSync(BUYER_ROLES_FILE, "utf8"));
    }
  } catch (e) {
    console.error("Failed to load buyer_roles.json:", e.message);
  }
  return {};
}

function saveBuyerRoles(data) {
  try {
    fs.writeFileSync(BUYER_ROLES_FILE, JSON.stringify(data, null, 2));
  } catch (e) {
    console.error("Failed to save buyer_roles.json:", e.message);
  }
}

let buyerRoles = loadBuyerRoles();

async function giveBuyerRole(member, scriptName) {
  if (!member || !scriptName) return;
  const roleId = buyerRoles[scriptName];
  if (!roleId) return;

  const role = member.guild.roles.cache.get(roleId);
  if (role) await member.roles.add(role).catch(() => {});
}

async function removeBuyerRole(member, scriptName) {
  if (!member || !scriptName) return;
  const roleId = buyerRoles[scriptName];
  if (!roleId) return;

  const role = member.guild.roles.cache.get(roleId);
  if (role) await member.roles.remove(role).catch(() => {});
}

function isManager(member) {
  return Boolean(
    member?.permissions?.has(PermissionFlagsBits.Administrator) ||
    (MANAGER_ROLE_ID && member?.roles?.cache?.has(MANAGER_ROLE_ID))
  );
}

function makeEmbed(title, description, color = 0x7C3AED) {
  return new EmbedBuilder()
    .setTitle(formatShortcodes(title))
    .setDescription(formatShortcodes(description))
    .setColor(color)
    .setFooter({ text: "SANTA BOT" });
}

function isTicketChannel(channel) {
  return Boolean(
    channel &&
    channel.type === ChannelType.GuildText &&
    channel.topic?.startsWith("SANTA_TICKET:")
  );
}

function ticketOwnerId(channel) {
  if (!isTicketChannel(channel)) return null;
  return channel.topic.split(":")[1];
}

async function createTicket(interaction, type) {
  const guild = interaction.guild;
  const user = interaction.user;
  const lock = `${guild.id}:${user.id}:${type}`;

  if (activeTicketCreations.has(lock)) {
    return interaction.reply({
      content: `${EMOJI.cross} Your ticket is already being created.`,
      ephemeral: true,
    });
  }

  activeTicketCreations.add(lock);

  try {
    await interaction.deferReply({ ephemeral: true });

    const existing = guild.channels.cache.find(
      channel =>
        isTicketChannel(channel) &&
        ticketOwnerId(channel) === user.id &&
        channel.topic.includes(`:${type}:`)
    );

    if (existing) {
      return interaction.editReply({
        content: `${EMOJI.cross} You already have an open ticket: ${existing}`,
      });
    }

    const numberResult = await api.nextTicketNumber(type, user.id);
    const number = Number(numberResult.number);

    if (!Number.isSafeInteger(number) || number < 1) {
      throw new Error("Invalid ticket number returned by website.");
    }

    const prefix = type === "purchase" ? "ticket" : "helps";
    const display = type === "purchase" ? "Ticket" : "Help";

    const channel = await guild.channels.create({
      name: `${prefix}-${number}`,
      type: ChannelType.GuildText,
      topic: `SANTA_TICKET:${user.id}:${type}:${number}`,
      permissionOverwrites: [
        {
          id: guild.roles.everyone.id,
          deny: [PermissionFlagsBits.ViewChannel],
        },
        {
          id: user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles,
          ],
        },
        {
          id: client.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ManageChannels,
            PermissionFlagsBits.ReadMessageHistory,
          ],
        },
      ],
    });

    const embed = makeEmbed(
      `${EMOJI.candy} SANTA BOT ${display}`,
      "Please do not spam-ping the owner. If you want to close this ticket, click the button below.",
      0x5865F2
    );

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("close_ticket")
        .setLabel("Close Ticket")
        .setEmoji(EMOJI.cross)
        .setStyle(ButtonStyle.Danger)
    );

    await channel.send({
      content: `<@${user.id}>`,
      embeds: [embed],
      components: [row],
      allowedMentions: { users: [user.id] },
    });

    return interaction.editReply({
      content: `${EMOJI.certified} Your ${display.toLowerCase()} has been created: ${channel}`,
    });
  } catch (error) {
    console.error("Ticket creation error:", error);
    return interaction.editReply({
      content:
        error.message === "SANTA_API_NOT_CONFIGURED"
          ? `${EMOJI.cross} The website API is not configured yet.`
          : `${EMOJI.cross} Unable to create your ticket. Please try again later.`,
    });
  } finally {
    activeTicketCreations.delete(lock);
  }
}

const durationChoices = [
  { name: "1 Minute", value: "1min" },
  { name: "1 Hour", value: "1h" },
  { name: "1 Day", value: "1d" },
  { name: "3 Days", value: "3d" },
  { name: "1 Month", value: "1month" },
  { name: "3 Months", value: "3month" },
  { name: "Lifetime", value: "lifetime" },
];

const commands = [
  new SlashCommandBuilder()
    .setName("panel")
    .setDescription("Create the main SANTA BOT panel")
    .addStringOption(o =>
      o.setName("title").setDescription("Panel title").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("description").setDescription("Panel description").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("panelpurchase")
    .setDescription("Create the purchase panel")
    .addStringOption(o =>
      o.setName("title").setDescription("Panel title").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("description").setDescription("Panel description").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("setbuyerrole")
    .setDescription("Set the role given when a user redeems a key or is whitelisted for a script")
    .addRoleOption(o =>
      o.setName("role").setDescription("Role to give to buyers/whitelisted users").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("script").setDescription("Script name linked to this role").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("generatekeyuser")
    .setDescription("Generate a key for a user")
    .addUserOption(o =>
      o.setName("user").setDescription("User who will receive the key").setRequired(true)
    )
    .addStringOption(o =>
      o
        .setName("duration")
        .setDescription("Choose the key duration")
        .setRequired(true)
        .addChoices(...durationChoices)
    )
    .addStringOption(o =>
      o.setName("script").setDescription("Script linked to this key").setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName("deletekeyuser")
    .setDescription("Delete a user's key")
    .addUserOption(o =>
      o.setName("user").setDescription("User").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("reason").setDescription("Reason").setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName("freeze")
    .setDescription("Freeze a key")
    .addStringOption(o =>
      o.setName("key").setDescription("Key").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("unfreeze")
    .setDescription("Unfreeze a key")
    .addStringOption(o =>
      o.setName("key").setDescription("Key").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("blacklist")
    .setDescription("Blacklist a user from a script")
    .addUserOption(o =>
      o.setName("user").setDescription("User").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("script").setDescription("Script name").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("reason").setDescription("Reason").setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName("unblacklist")
    .setDescription("Remove a user from a script blacklist")
    .addUserOption(o =>
      o.setName("user").setDescription("User").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("script").setDescription("Script name").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("whitelist")
    .setDescription("Whitelist a user for a script")
    .addUserOption(o =>
      o.setName("user").setDescription("User").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("script").setDescription("Script name").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("reason").setDescription("Reason").setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName("unwhitelist")
    .setDescription("Remove a user from a script whitelist")
    .addUserOption(o =>
      o.setName("user").setDescription("User").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("script").setDescription("Script name").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("createscript")
    .setDescription("Create a script")
    .addStringOption(o =>
      o.setName("name").setDescription("Script name").setRequired(true)
    )
    .addAttachmentOption(o =>
      o.setName("file").setDescription("Script file").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("deletescript")
    .setDescription("Delete a script")
    .addStringOption(o =>
      o.setName("name").setDescription("Script name").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("keydrop")
    .setDescription("Create a key drop")
    .addIntegerOption(o =>
      o
        .setName("count")
        .setDescription("Number of keys")
        .setMinValue(1)
        .setMaxValue(50)
        .setRequired(true)
    )
    .addIntegerOption(o =>
      o
        .setName("delay")
        .setDescription("Countdown seconds")
        .setMinValue(5)
        .setMaxValue(840)
        .setRequired(true)
    )
    .addStringOption(o =>
      o
        .setName("duration")
        .setDescription("Key duration")
        .setRequired(true)
        .addChoices(...durationChoices)
    )
    .addStringOption(o =>
      o.setName("script").setDescription("Script linked to the dropped keys").setRequired(true)
    ),
];

async function publishPanel(interaction, embed, components) {
  await interaction.channel.send({ embeds: [embed], components });
  return interaction.reply({
    content: `${EMOJI.certified} Panel created.`,
    ephemeral: true,
  });
}

async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);
  await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), {
    body: commands.map(c => c.toJSON()),
  });
  console.log("SANTA BOT commands registered.");
}

// ============ KEYDROP ============
async function startKeyDrop(interaction, count, delay, duration, scriptName) {
  await interaction.deferReply({ ephemeral: true });

  function generateLocalKey() {
    return (
      "SANTA-" +
      crypto.randomBytes(4).toString("hex").toUpperCase() +
      "-" +
      crypto.randomBytes(4).toString("hex").toUpperCase() +
      "-" +
      crypto.randomBytes(4).toString("hex").toUpperCase()
    );
  }

  let keys = [];

  try {
    if (typeof api.createKeyDrop === "function") {
      const result = await api.createKeyDrop(count, duration, scriptName);
      if (result && Array.isArray(result.keys) && result.keys.length > 0)
        keys = result.keys;
    } else if (typeof api.generateDropKeys === "function") {
      const result = await api.generateDropKeys(count, duration, scriptName);
      if (result && Array.isArray(result.keys) && result.keys.length > 0)
        keys = result.keys;
    }
  } catch (err) {
    console.error("Keydrop API error (falling back to local keys):", err.message);
  }

  if (!keys.length) {
    for (let i = 0; i < count; i++) {
      keys.push({ key: generateLocalKey(), __claimed: false });
    }
  }

  if (!keys.length) {
    return interaction.editReply({ content: `${EMOJI.cross} No keys were generated.` });
  }

  keys = keys.map(k =>
    typeof k === "string" ? { key: k, __claimed: false } : { ...k, __claimed: false }
  );

  const endsAt = Date.now() + delay * 1000;

  const buildEmbed = (remaining, live) => {
    const embed = new EmbedBuilder()
      .setTitle(
        live
          ? `${EMOJI.candy} SANTA KEY DROP — LIVE ${EMOJI.candy}`
          : `${EMOJI.candy} SANTA KEY DROP ${EMOJI.candy}`
      )
      .setColor(live ? 0x22C55E : 0x7C3AED)
      .setFooter({ text: "SANTA BOT • Key Drop" });

    embed.setDescription(
      formatShortcodes(
        live
          ? `${EMOJI.downArrow} **${keys.length}** key(s) available!\n\n` +
              `${EMOJI.settings} Script: **${scriptName}**\n` +
              `${EMOJI.hourglass} Duration: **${duration}**\n\n` +
              `${EMOJI.certified} **DROP IS LIVE!** Click the button below to get your key!`
          : `${EMOJI.downArrow} **${keys.length}** key(s) will be dropped!\n\n` +
              `${EMOJI.settings} Script: **${scriptName}**\n` +
              `${EMOJI.hourglass} Duration: **${duration}**\n\n` +
              `${EMOJI.hourglass} Countdown: **${remaining}s**\n` +
              `${EMOJI.downArrow} Click the button below when the drop starts!`
      )
    );
    return embed;
  };

  const disabledRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("keydrop_claim")
      .setLabel("Get Key")
      .setEmoji(EMOJI.candy)
      .setStyle(ButtonStyle.Success)
      .setDisabled(true)
  );

  const message = await interaction.channel.send({
    embeds: [buildEmbed(delay, false)],
    components: [disabledRow],
  });

  activeKeyDrops.set(message.id, {
    messageId: message.id,
    channelId: message.channelId,
    keys,
    claimed: new Set(),
    endsAt,
    live: false,
    startedAt: Date.now(),
    scriptName,
    duration,
  });

  await interaction.editReply({
    content: `${EMOJI.certified} Key drop started with **${keys.length}** key(s) in ${delay}s for script **${scriptName}** (${duration}).`,
  });

  let remaining = delay;

  const interval = setInterval(async () => {
    try {
      remaining--;
      const drop = activeKeyDrops.get(message.id);
      if (!drop) {
        clearInterval(interval);
        return;
      }

      if (remaining > 0) {
        await message
          .edit({
            embeds: [buildEmbed(remaining, false)],
            components: [disabledRow],
          })
          .catch(() => {});
        return;
      }

      clearInterval(interval);
      drop.live = true;

      const enabledRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("keydrop_claim")
          .setLabel("Get Key")
          .setEmoji(EMOJI.candy)
          .setStyle(ButtonStyle.Success)
          .setDisabled(false)
      );

      await message
        .edit({
          embeds: [buildEmbed(0, true)],
          components: [enabledRow],
        })
        .catch(() => {});

      setTimeout(async () => {
        try {
          const d = activeKeyDrops.get(message.id);
          if (!d) return;

          const closeRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId("keydrop_claim")
              .setLabel("Drop Ended")
              .setEmoji(EMOJI.cross)
              .setStyle(ButtonStyle.Secondary)
              .setDisabled(true)
          );

          const closedEmbed = new EmbedBuilder()
            .setTitle(`${EMOJI.cross} SANTA KEY DROP ENDED`)
            .setDescription(
              formatShortcodes(
                `This drop has ended.\n**${d.claimed.size}** key(s) were claimed out of **${d.keys.length}**.`
              )
            )
            .setColor(0x6B7280)
            .setFooter({ text: "SANTA BOT • Key Drop" });

          await message
            .edit({ embeds: [closedEmbed], components: [closeRow] })
            .catch(() => {});
          activeKeyDrops.delete(message.id);
        } catch (e) {
          console.error("Keydrop close error:", e);
        }
      }, 5 * 60 * 1000);
    } catch (e) {
      console.error("Keydrop interval error:", e);
      clearInterval(interval);
    }
  }, 1000);
}

// ============ RESET HWID ============
async function handleResetHwid(interaction) {
  const userId = interaction.user.id;

  const lastReset = hwidCooldowns.get(userId);
  if (lastReset) {
    const elapsed = Date.now() - lastReset;
    if (elapsed < HWID_COOLDOWN_MS) {
      const remaining = HWID_COOLDOWN_MS - elapsed;
      const hours = Math.floor(remaining / (60 * 60 * 1000));
      const minutes = Math.floor((remaining % (60 * 60 * 1000)) / (60 * 1000));
      const seconds = Math.floor((remaining % (60 * 1000)) / 1000);

      return interaction.reply({
        embeds: [
          makeEmbed(
            `${EMOJI.hourglass} Cooldown active`,
            `${EMOJI.cross} You already used your HWID reset recently.\n\n` +
              `${EMOJI.hourglass} Try again in **${hours}h ${minutes}m ${seconds}s**.`,
            0xDC2626
          ),
        ],
        ephemeral: true,
      });
    }
  }

  await interaction.deferReply({ ephemeral: true });

  try {
    if (typeof api.resetHwid === "function") await api.resetHwid(userId);
    else if (typeof api.resetDevice === "function") await api.resetDevice(userId);
    else throw new Error("RESET_HWID_NOT_CONFIGURED");

    hwidCooldowns.set(userId, Date.now());

    return interaction.editReply({
      embeds: [
        makeEmbed(
          `${EMOJI.certified} HWID Reset Complete`,
          "Your device has been reset successfully.\n\n" +
            "The phone autosaves were deleted.\n" +
            "You can now reconnect with a new device.\n\n" +
            `${EMOJI.hourglass} Next reset available in **24h**.`,
          0x22C55E
        ),
      ],
    });
  } catch (error) {
    console.error("Reset HWID error:", error);
    let msg = `${EMOJI.cross} Unable to reset your HWID. Try again later.`;
    if (error.message === "RESET_HWID_NOT_CONFIGURED") {
      msg = `${EMOJI.cross} The HWID reset endpoint is not configured on the website.`;
    } else if (error.message?.startsWith("API_ERROR_")) {
      msg = `${EMOJI.cross} Website error (${error.message}). Try again later.`;
    }
    return interaction.editReply({
      embeds: [makeEmbed(`${EMOJI.cross} Error`, msg, 0xDC2626)],
    });
  }
}

// ============ GET SCRIPT ============
async function handleGetScript(interaction) {
  await interaction.deferReply({ ephemeral: true });

  try {
    const userId = interaction.user.id;
    const info = await api.getMyInfo(userId);

    const local = userKeys.get(userId);
    const key =
      info?.key ||
      info?.redeemKey ||
      info?.santaKey ||
      info?.user?.key ||
      local?.key ||
      null;

    const whitelisted = Boolean(
      info?.whitelisted ||
        info?.whitelist ||
        info?.user?.whitelisted ||
        (Array.isArray(info?.scripts) && info.scripts.length > 0) ||
        (Array.isArray(info?.whitelistScripts) && info.whitelistScripts.length > 0)
    );

    const scriptName =
      info?.script ||
      info?.scriptName ||
      info?.user?.script ||
      info?.user?.scriptName ||
      local?.scriptName ||
      (Array.isArray(info?.scripts) && info.scripts[0]) ||
      (Array.isArray(info?.whitelistScripts) && info.whitelistScripts[0]) ||
      null;

    if (!key && !whitelisted) {
      return interaction.editReply({
        embeds: [
          makeEmbed(
            `${EMOJI.cross} Access denied`,
            `${EMOJI.cross} You do not have a redeemed key or whitelist for this script.`,
            0xDC2626
          ),
        ],
      });
    }

    if (!scriptName) {
      return interaction.editReply({
        embeds: [
          makeEmbed(
            `${EMOJI.cross} Error`,
            `${EMOJI.cross} No script is linked to your access. Contact an admin.`,
            0xDC2626
          ),
        ],
      });
    }

    let rawUrl = null;
    try {
      if (typeof api.getPrivateRawLink === "function") {
        const res = await api.getPrivateRawLink(userId, scriptName);
        rawUrl = res?.url || res?.rawUrl || null;
      } else if (typeof api.createPrivateRaw === "function") {
        const res = await api.createPrivateRaw(userId, scriptName);
        rawUrl = res?.url || res?.rawUrl || null;
      }
    } catch (e) {
      console.error("Raw link API error:", e.message);
    }

    if (!rawUrl) {
      const base = RAW_BASE_URL || "https://santa-bot-website.onrender.com/raw";
      const token = crypto
        .createHash("sha256")
        .update(`${userId}:${scriptName}:${Date.now()}`)
        .digest("hex")
        .slice(0, 40);
      rawUrl = `${base.replace(/\/$/, "")}/${token}`;
    }

    const keyLabel = key || "WHITELIST";
    const codeBlock = `-- key=${keyLabel}\nloadstring(game:HttpGet("${rawUrl}"))()`;

    // Stocke pour le bouton Mobile View
    mobileViewCache.set(`${userId}:${scriptName}`, codeBlock);

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`mobile_view:${scriptName}`)
        .setLabel("Mobile View")
        .setEmoji("📱")
        .setStyle(ButtonStyle.Secondary)
    );

    return interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setTitle(`${EMOJI.getScript} Script: ${scriptName}`)
          .setDescription(
            "Copy the code below and run it in your executor:\n\n" +
              "```lua\n" +
              codeBlock +
              "\n```\n\n" +
              `${EMOJI.settings} **This raw link is private and unique to your account.** Do not share it.`
          )
          .setColor(0x7C3AED)
          .setFooter({ text: "SANTA BOT • Get Script" }),
      ],
      components: [row],
    });
  } catch (error) {
    console.error("Get script error:", error);
    let msg = `${EMOJI.cross} Unable to fetch the script. Try again later.`;
    if (error.message === "RAW_LINK_GENERATION_FAILED") {
      msg = `${EMOJI.cross} Unable to generate the private raw link.`;
    }
    return interaction.editReply({
      embeds: [makeEmbed(`${EMOJI.cross} Error`, msg, 0xDC2626)],
    });
  }
}

// ============ INTERACTIONS ============
client.on("interactionCreate", async interaction => {
  try {
    if (interaction.isChatInputCommand()) {
      const command = interaction.commandName;

      if (command === "panel") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: `${EMOJI.cross} Administrator permission required.`,
            ephemeral: true,
          });
        }
        await interaction.deferReply({ ephemeral: true });

        const title = interaction.options.getString("title");
        const description = interaction.options.getString("description");
        const result = await api.getScripts();
        const scripts = (result.scripts || [])
          .filter(
            s =>
              typeof s.name === "string" &&
              s.name.length > 0 &&
              s.name.length <= 100
          )
          .slice(0, 25);

        if (scripts.length === 0) {
          return interaction.editReply({
            content: `${EMOJI.cross} No scripts have been created yet. Use \`/createscript\` first.`,
          });
        }

        const nonce = crypto.randomUUID();
        pendingPanels.set(nonce, {
          userId: interaction.user.id,
          guildId: interaction.guildId,
          channelId: interaction.channelId,
          title,
          description,
        });

        const menu = new StringSelectMenuBuilder()
          .setCustomId(`panel_script:${nonce}`)
          .setPlaceholder("Choose a script for this panel")
          .addOptions(
            scripts.map(s => ({
              label: s.name,
              value: s.name,
              description: `Select ${s.name}`,
            }))
          );

        return interaction.editReply({
          content: `${EMOJI.downArrow} Choose the script for your panel:`,
          components: [new ActionRowBuilder().addComponents(menu)],
        });
      }

      if (command === "panelpurchase") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: `${EMOJI.cross} Administrator permission required.`,
            ephemeral: true,
          });
        }
        const embed = makeEmbed(
          `${EMOJI.candy} ${interaction.options.getString("title")}`,
          interaction.options.getString("description")
        );
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId("purchase")
            .setLabel("Purchase")
            .setEmoji(EMOJI.candy)
            .setStyle(ButtonStyle.Primary),
          new ButtonBuilder()
            .setCustomId("need_help")
            .setLabel("Need Help")
            .setEmoji(EMOJI.settings)
            .setStyle(ButtonStyle.Danger)
        );
        return publishPanel(interaction, embed, [row]);
      }

      if (command === "setbuyerrole") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: `${EMOJI.cross} Administrator permission required.`,
            ephemeral: true,
          });
        }
        await interaction.deferReply({ ephemeral: true });

        const role = interaction.options.getRole("role");
        const script = interaction.options.getString("script");

        buyerRoles[script] = role.id;
        saveBuyerRoles(buyerRoles);

        return interaction.editReply({
          embeds: [
            makeEmbed(
              `${EMOJI.certified} Buyer role set`,
              `${EMOJI.settings} Script: **${script}**\n` +
                `${EMOJI.certified} Role: ${role}\n\n` +
                `Users who **redeem a key** or get **whitelisted** for this script will receive this role automatically.`,
              0x22C55E
            ),
          ],
        });
      }

      if (command === "keydrop") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: `${EMOJI.cross} Administrator permission required.`,
            ephemeral: true,
          });
        }
        return startKeyDrop(
          interaction,
          interaction.options.getInteger("count"),
          interaction.options.getInteger("delay"),
          interaction.options.getString("duration"),
          interaction.options.getString("script")
        );
      }

      // ============ GENERATE KEY USER (CORRIGÉ) ============
      if (command === "generatekeyuser") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: `${EMOJI.cross} Administrator permission required.`,
            ephemeral: true,
          });
        }

        await interaction.deferReply({ ephemeral: true });

        const user = interaction.options.getUser("user");
        const duration = interaction.options.getString("duration");
        const scriptName = interaction.options.getString("script") || null;

        try {
          let result;
          try {
            result = await api.createKey(user.id, duration);
          } catch (err) {
            console.error("API createKey failed, generating locally:", err.message);
            result = {
              key:
                "SANTA-" +
                crypto.randomBytes(4).toString("hex").toUpperCase() +
                "-" +
                crypto.randomBytes(4).toString("hex").toUpperCase() +
                "-" +
                crypto.randomBytes(4).toString("hex").toUpperCase(),
            };
          }

          const generatedKey = result?.key;
          if (!generatedKey) {
            throw new Error("No key returned by API");
          }

          // Associe la clé au user + script si fourni
          userKeys.set(user.id, { key: generatedKey, scriptName });

          try {
            if (typeof api.associateKey === "function") {
              await api.associateKey(generatedKey, user.id, scriptName, duration);
            }
          } catch (e) {
            console.error("associateKey error:", e.message);
          }

          return interaction.editReply({
            embeds: [
              makeEmbed(
                `${EMOJI.certified} Key Generated`,
                `Key for ${user}:\n\n\`${generatedKey}\`\n\n` +
                  `${EMOJI.hourglass} Duration: **${duration}**` +
                  (scriptName ? `\n${EMOJI.settings} Script: **${scriptName}**` : ""),
                0x22C55E
              ),
            ],
          });
        } catch (error) {
          console.error("generatekeyuser error:", error);
          return interaction.editReply({
            embeds: [
              makeEmbed(
                `${EMOJI.cross} Error`,
                `${EMOJI.cross} Unable to generate key: ${error.message}`,
                0xDC2626
              ),
            ],
          });
        }
      }

      if (command === "deletekeyuser") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: `${EMOJI.cross} Administrator permission required.`,
            ephemeral: true,
          });
        }
        const user = interaction.options.getUser("user");
        const reason = interaction.options.getString("reason") || "No reason provided.";
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`confirm_delete_${user.id}`)
            .setLabel("Confirm")
            .setEmoji(EMOJI.certified)
            .setStyle(ButtonStyle.Danger),
          new ButtonBuilder()
            .setCustomId("cancel_delete")
            .setLabel("Cancel")
            .setEmoji(EMOJI.cross)
            .setStyle(ButtonStyle.Secondary)
        );
        return interaction.reply({
          embeds: [
            makeEmbed(
              `${EMOJI.cross} Confirm key deletion`,
              `Delete the key belonging to <@${user.id}>?\nReason: ${reason}`,
              0xDC2626
            ),
          ],
          components: [row],
          ephemeral: true,
        });
      }

      if (command === "deletescript") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: `${EMOJI.cross} Administrator permission required.`,
            ephemeral: true,
          });
        }
        const name = interaction.options.getString("name");
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`confirm_script_delete:${encodeURIComponent(name)}`)
            .setLabel("Confirm deletion")
            .setEmoji(EMOJI.certified)
            .setStyle(ButtonStyle.Danger),
          new ButtonBuilder()
            .setCustomId("cancel_script_delete")
            .setLabel("Cancel")
            .setEmoji(EMOJI.cross)
            .setStyle(ButtonStyle.Secondary)
        );
        return interaction.reply({
          embeds: [
            makeEmbed(
              `${EMOJI.cross} Delete script?`,
              `Are you sure you want to delete **${name}**?`,
              0xDC2626
            ),
          ],
          components: [row],
          ephemeral: true,
        });
      }

      if (["freeze", "unfreeze"].includes(command)) {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: `${EMOJI.cross} Administrator permission required.`,
            ephemeral: true,
          });
        }
        await interaction.deferReply({ ephemeral: true });
        const key = interaction.options.getString("key");
        if (command === "freeze") await api.freezeKey(key);
        else await api.unfreezeKey(key);
        return interaction.editReply({
          content: `${EMOJI.certified} Key operation completed: ${command}.`,
        });
      }

      if (["blacklist", "unblacklist", "whitelist", "unwhitelist"].includes(command)) {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: `${EMOJI.cross} Administrator permission required.`,
            ephemeral: true,
          });
        }
        await interaction.deferReply({ ephemeral: true });

        const user = interaction.options.getUser("user");
        const script = interaction.options.getString("script");
        const reason = interaction.options.getString("reason") || "No reason provided.";

        try {
          if (command === "blacklist") await api.blacklist(user.id, script, reason);
          if (command === "unblacklist") await api.unblacklist(user.id, script);
          if (command === "whitelist") await api.whitelist(user.id, script, reason);
          if (command === "unwhitelist") await api.unwhitelist(user.id, script);

          const member = await interaction.guild.members.fetch(user.id).catch(() => null);

          if (member) {
            if (command === "whitelist") await giveBuyerRole(member, script);
            else if (command === "unwhitelist") await removeBuyerRole(member, script);
            else if (command === "blacklist") await removeBuyerRole(member, script);
          }

          return interaction.editReply({
            content: `${EMOJI.certified} \`${command}\` applied to ${user.tag} for script **${script}**.`,
          });
        } catch (err) {
          console.error(`${command} error:`, err);
          return interaction.editReply({
            content: `${EMOJI.cross} Error during \`${command}\`: ${err.message}`,
          });
        }
      }

      if (command === "createscript") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: `${EMOJI.cross} Administrator permission required.`,
            ephemeral: true,
          });
        }
        await interaction.deferReply({ ephemeral: true });
        const name = interaction.options.getString("name");
        const file = interaction.options.getAttachment("file");

        if (!/\.(lua|luau|txt)$/i.test(file.name)) {
          return interaction.editReply({
            content: `${EMOJI.cross} Only .lua, .luau and .txt files are accepted.`,
          });
        }
        if (file.size > 1024 * 1024) {
          return interaction.editReply({
            content: `${EMOJI.cross} The file must be smaller than 1 MB.`,
          });
        }

        const response = await fetch(file.url);
        if (!response.ok) throw new Error("Could not read uploaded file.");
        const code = await response.text();
        await api.createScript(name, code);
        return interaction.editReply({
          content: `${EMOJI.certified} Script "${name}" created successfully.`,
        });
      }
    }

    if (interaction.isStringSelectMenu()) {
      if (!interaction.customId.startsWith("panel_script:")) return;

      const nonce = interaction.customId.split(":")[1];
      const pending = pendingPanels.get(nonce);

      if (!pending) {
        return interaction.update({
          content: `${EMOJI.cross} This panel selection has expired. Run \`/panel\` again.`,
          components: [],
        });
      }
      if (interaction.user.id !== pending.userId || !isManager(interaction.member)) {
        return interaction.reply({
          content: `${EMOJI.cross} You cannot use someone else's panel selection.`,
          ephemeral: true,
        });
      }

      const scriptName = interaction.values[0];
      pendingPanels.delete(nonce);
      await interaction.deferUpdate();

      const embed = makeEmbed(pending.title, pending.description);

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("get_script")
          .setLabel("Get Script")
          .setEmoji(EMOJI.getScript)
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId("reset_hwid")
          .setLabel("Reset HWID")
          .setEmoji(EMOJI.resetHwid)
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId("redeem_key")
          .setLabel("Redeem Key")
          .setEmoji(EMOJI.redeemKey)
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId("my_info")
          .setLabel("My Info")
          .setEmoji(EMOJI.myInfo)
          .setStyle(ButtonStyle.Secondary)
      );

      const channel = await interaction.guild.channels.fetch(pending.channelId);
      const sent = await channel.send({ embeds: [embed], components: [row] });
      panelMessageScripts.set(sent.id, scriptName);

      return interaction.editReply({
        content: `${EMOJI.certified} Panel created.`,
        components: [],
      });
    }

    if (interaction.isButton()) {
      const id = interaction.customId;

      // ============ MOBILE VIEW ============
      if (id.startsWith("mobile_view:")) {
        const scriptName = id.split(":")[1];
        const cacheKey = `${interaction.user.id}:${scriptName}`;
        const code = mobileViewCache.get(cacheKey);

        if (!code) {
          return interaction.reply({
            content: `${EMOJI.cross} No script cached. Click **Get Script** again.`,
            ephemeral: true,
          });
        }

        // Message texte brut copiable
        return interaction.reply({
          content: `\`${code.replace(/`/g, "\\`")}\``,
          ephemeral: true,
        });
      }

      if (id === "keydrop_claim") {
        const drop = activeKeyDrops.get(interaction.message?.id);
        if (!drop)
          return interaction.reply({
            content: `${EMOJI.cross} This key drop is over or not found.`,
            ephemeral: true,
          });
        if (!drop.live || Date.now() < drop.endsAt)
          return interaction.reply({
            content: `${EMOJI.hourglass} The key drop has not started yet!`,
            ephemeral: true,
          });
        if (drop.claimed.has(interaction.user.id))
          return interaction.reply({
            content: `${EMOJI.cross} You already claimed a key in this drop.`,
            ephemeral: true,
          });

        const availableKey = drop.keys.find(k => !k.__claimed);
        if (!availableKey)
          return interaction.reply({
            content: `${EMOJI.cross} The key is already taken`,
            ephemeral: true,
          });

        availableKey.__claimed = true;
        drop.claimed.add(interaction.user.id);

        userKeys.set(interaction.user.id, {
          key: availableKey.key,
          scriptName: drop.scriptName,
        });

        try {
          if (typeof api.associateKey === "function") {
            await api.associateKey(
              availableKey.key,
              interaction.user.id,
              drop.scriptName,
              drop.duration
            );
          } else if (typeof api.request === "function") {
            await api.request("/api/keys/associate", "POST", {
              key: availableKey.key,
              discordId: interaction.user.id,
              scriptName: drop.scriptName,
              duration: drop.duration,
            });
          }
        } catch (e) {
          console.error("Key auto-association error:", e.message);
        }

        return interaction.reply({
          embeds: [
            makeEmbed(
              `${EMOJI.candy} Key Claimed!`,
              `Here is your key:\n\n\`${availableKey.key}\`\n\n` +
                `${EMOJI.settings} Script: **${drop.scriptName}**\n` +
                `${EMOJI.hourglass} Duration: **${drop.duration}**\n\n` +
                `This key is now linked to your Discord account.\n` +
                `Go to the panel of this script and click **Redeem Key**.`,
              0x22C55E
            ),
          ],
          ephemeral: true,
        });
      }

      if (id === "purchase") return createTicket(interaction, "purchase");
      if (id === "need_help") return createTicket(interaction, "help");

      if (id === "close_ticket") {
        const channel = interaction.channel;
        if (!isTicketChannel(channel))
          return interaction.reply({
            content: `${EMOJI.cross} This is not a SANTA BOT ticket.`,
            ephemeral: true,
          });
        const ownerId = ticketOwnerId(channel);
        const isOwner = interaction.user.id === ownerId;
        if (!isOwner && !isManager(interaction.member)) {
          return interaction.reply({
            content: `${EMOJI.cross} Only the ticket creator or a server administrator can close this ticket.`,
            ephemeral: true,
          });
        }
        await interaction.reply({
          content: `${EMOJI.downArrow} This ticket will be closed.`,
          ephemeral: true,
        });
        await channel.delete("SANTA BOT ticket closed.");
        return;
      }

      if (id.startsWith("confirm_delete_")) {
        if (!isManager(interaction.member))
          return interaction.reply({
            content: `${EMOJI.cross} Administrator permission required.`,
            ephemeral: true,
          });
        await interaction.deferUpdate();
        const userId = id.replace("confirm_delete_", "");
        await api.deleteUserKey(userId, "Revoked by a SANTA BOT administrator.");
        userKeys.delete(userId);
        return interaction.editReply({
          embeds: [
            makeEmbed(
              `${EMOJI.certified} Key deleted`,
              `Key belonging to <@${userId}> deleted.`,
              0xDC2626
            ),
          ],
          components: [],
        });
      }

      if (id === "cancel_delete" || id === "cancel_script_delete") {
        return interaction.update({
          embeds: [makeEmbed(`${EMOJI.cross} Cancelled`, "The operation was cancelled.")],
          components: [],
        });
      }

      if (id.startsWith("confirm_script_delete:")) {
        if (!isManager(interaction.member))
          return interaction.reply({
            content: `${EMOJI.cross} Administrator permission required.`,
            ephemeral: true,
          });
        await interaction.deferUpdate();
        const name = decodeURIComponent(id.split(":")[1]);
        await api.deleteScript(name);
        return interaction.editReply({
          embeds: [
            makeEmbed(
              `${EMOJI.certified} Script deleted`,
              `**${name}** was deleted successfully.`,
              0xDC2626
            ),
          ],
          components: [],
        });
      }

      if (id === "redeem_key") {
        const scriptName = panelMessageScripts.get(interaction.message?.id) || null;
        const modal = new ModalBuilder()
          .setCustomId(`redeem_modal:${scriptName || "unknown"}`)
          .setTitle("Redeem SANTA Key");

        const input = new TextInputBuilder()
          .setCustomId("key")
          .setLabel("Enter your SANTA key")
          .setPlaceholder("SANTA-XXXX-XXXX-XXXX")
          .setStyle(TextInputStyle.Short)
          .setRequired(true);

        modal.addComponents(new ActionRowBuilder().addComponents(input));
        return interaction.showModal(modal);
      }

      if (id === "get_script") return handleGetScript(interaction);

      if (id === "my_info") {
        await interaction.deferReply({ ephemeral: true });
        const info = await api.getMyInfo(interaction.user.id);
        return interaction.editReply({
          embeds: [
            makeEmbed(
              `${EMOJI.myInfo} My Information`,
              `Account: <@${interaction.user.id}>\n${EMOJI.settings} Status: ${info.status || "Unknown"}`
            ),
          ],
        });
      }

      if (id === "reset_hwid") return handleResetHwid(interaction);
    }

    // ============ REDEEM MODAL ============
    if (interaction.isModalSubmit() && interaction.customId.startsWith("redeem_modal")) {
      await interaction.deferReply({ ephemeral: true });

      const panelScript = interaction.customId.split(":")[1] || null;
      const key = interaction.fields.getTextInputValue("key").trim().toUpperCase();

      userKeys.set(interaction.user.id, { key, scriptName: panelScript });

      try {
        await api.redeemKey(key, interaction.user.id);
      } catch (err) {
        console.error("Redeem API error (ignored, local accept):", err.message);
      }

      if (interaction.guild) {
        const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);

        if (member && panelScript && buyerRoles[panelScript]) {
          await giveBuyerRole(member, panelScript);
        }
      }

      return interaction.editReply({
        embeds: [
          makeEmbed(
            `${EMOJI.certified} Script key redeemed successfully`,
            `Script key redeemed successfully ${EMOJI.certified}\n\n` +
              `${EMOJI.settings} Script: **${panelScript || "Unknown"}**\n` +
              `${EMOJI.redeemKey} Key: \`${key}\`\n\n` +
              `You can now click **Get Script** to get your private raw link.`,
            0x22C55E
          ),
        ],
      });
    }
  } catch (error) {
    console.error("SANTA BOT interaction error:", error);
    let message = `${EMOJI.cross} An error occurred. Please try again.`;
    if (error.message === "SANTA_API_NOT_CONFIGURED") {
      message = `${EMOJI.cross} The SANTA website API is not configured yet.`;
    }

    if (interaction.isRepliable()) {
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({
          content: message,
          embeds: [],
          components: [],
        }).catch(console.error);
      } else {
        await interaction.reply({ content: message, ephemeral: true }).catch(console.error);
      }
    }
  }
});

client.once("ready", () => {
  console.log(`SANTA BOT online as ${client.user.tag}`);
});

async function start() {
  await registerCommands();
  await client.login(DISCORD_TOKEN);
}

start().catch(console.error);
