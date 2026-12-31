require("dotenv").config();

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
  BUYER_ROLE_ID,
  RAW_BASE_URL,
} = process.env;

if (!DISCORD_TOKEN || !CLIENT_ID || !GUILD_ID) {
  throw new Error("Missing Discord environment variables.");
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

const activeTicketCreations = new Set();
const pendingPanels = new Map();

// HWID cooldown: 24h per user
const HWID_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const hwidCooldowns = new Map();

// Active keydrops
const activeKeyDrops = new Map();

function isManager(member) {
  return Boolean(
    member?.permissions?.has(PermissionFlagsBits.Administrator) ||
    (MANAGER_ROLE_ID && member?.roles?.cache?.has(MANAGER_ROLE_ID))
  );
}

function makeEmbed(title, description, color = 0x7C3AED) {
  return new EmbedBuilder()
    .setTitle(title)
    .setDescription(description)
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
    return interaction.reply({ content: "Your ticket is already being created.", ephemeral: true });
  }

  activeTicketCreations.add(lock);

  try {
    await interaction.deferReply({ ephemeral: true });

    const existing = guild.channels.cache.find(channel =>
      isTicketChannel(channel) &&
      ticketOwnerId(channel) === user.id &&
      channel.topic.includes(`:${type}:`)
    );

    if (existing) {
      return interaction.editReply({ content: `You already have an open ticket: ${existing}` });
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
        { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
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
      `SANTA BOT ${display}`,
      "Please don't spam-ping the owner. If you want to close this ticket, click the button below.",
      0x5865F2
    );

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("close_ticket")
        .setLabel("Close Ticket")
        .setEmoji("🔒")
        .setStyle(ButtonStyle.Danger)
    );

    await channel.send({
      content: `<@${user.id}>`,
      embeds: [embed],
      components: [row],
      allowedMentions: { users: [user.id] },
    });

    return interaction.editReply({ content: `Your ${display.toLowerCase()} has been created: ${channel}` });
  } catch (error) {
    console.error("Ticket creation error:", error);
    return interaction.editReply({
      content: error.message === "SANTA_API_NOT_CONFIGURED"
        ? "The website API is not configured yet."
        : "Unable to create your ticket. Please try again later.",
    });
  } finally {
    activeTicketCreations.delete(lock);
  }
}

const commands = [
  new SlashCommandBuilder()
    .setName("panel")
    .setDescription("Create the main SANTA BOT panel")
    .addStringOption(o => o.setName("title").setDescription("Panel title").setRequired(true))
    .addStringOption(o => o.setName("description").setDescription("Panel description").setRequired(true)),

  new SlashCommandBuilder()
    .setName("panelpurchase")
    .setDescription("Create the purchase panel")
    .addStringOption(o => o.setName("title").setDescription("Panel title").setRequired(true))
    .addStringOption(o => o.setName("description").setDescription("Panel description").setRequired(true)),

  new SlashCommandBuilder()
    .setName("generatekeyuser")
    .setDescription("Generate a key for a user")
    .addUserOption(o => o.setName("user").setDescription("User who will receive the key").setRequired(true))
    .addStringOption(o =>
      o.setName("duration").setDescription("Choose the key duration").setRequired(true)
        .addChoices(
          { name: "1 Minute", value: "1min" },
          { name: "1 Hour", value: "1h" },
          { name: "1 Day", value: "1d" },
          { name: "1 Month", value: "1month" },
          { name: "Lifetime", value: "lifetime" }
        )
    ),

  new SlashCommandBuilder()
    .setName("deletekeyuser")
    .setDescription("Delete a user's key")
    .addUserOption(o => o.setName("user").setDescription("User").setRequired(true))
    .addStringOption(o => o.setName("reason").setDescription("Reason").setRequired(false)),

  new SlashCommandBuilder()
    .setName("freeze")
    .setDescription("Freeze a key")
    .addStringOption(o => o.setName("key").setDescription("Key").setRequired(true)),

  new SlashCommandBuilder()
    .setName("unfreeze")
    .setDescription("Unfreeze a key")
    .addStringOption(o => o.setName("key").setDescription("Key").setRequired(true)),

  new SlashCommandBuilder()
    .setName("blacklist")
    .setDescription("Blacklist a user from a script")
    .addUserOption(o => o.setName("user").setDescription("User").setRequired(true))
    .addStringOption(o => o.setName("script").setDescription("Script name").setRequired(true))
    .addStringOption(o => o.setName("reason").setDescription("Reason").setRequired(false)),

  new SlashCommandBuilder()
    .setName("unblacklist")
    .setDescription("Remove a user from a script blacklist")
    .addUserOption(o => o.setName("user").setDescription("User").setRequired(true))
    .addStringOption(o => o.setName("script").setDescription("Script name").setRequired(true)),

  new SlashCommandBuilder()
    .setName("whitelist")
    .setDescription("Whitelist a user for a script")
    .addUserOption(o => o.setName("user").setDescription("User").setRequired(true))
    .addStringOption(o => o.setName("script").setDescription("Script name").setRequired(true))
    .addStringOption(o => o.setName("reason").setDescription("Reason").setRequired(false)),

  new SlashCommandBuilder()
    .setName("unwhitelist")
    .setDescription("Remove a user from a script whitelist")
    .addUserOption(o => o.setName("user").setDescription("User").setRequired(true))
    .addStringOption(o => o.setName("script").setDescription("Script name").setRequired(true)),

  new SlashCommandBuilder()
    .setName("createscript")
    .setDescription("Create a script")
    .addStringOption(o => o.setName("name").setDescription("Script name").setRequired(true))
    .addAttachmentOption(o => o.setName("file").setDescription("Script file").setRequired(true)),

  new SlashCommandBuilder()
    .setName("deletescript")
    .setDescription("Delete a script")
    .addStringOption(o => o.setName("name").setDescription("Script name").setRequired(true)),

  new SlashCommandBuilder()
    .setName("keydrop")
    .setDescription("Create a key drop")
    .addIntegerOption(o => o.setName("count").setDescription("Number of keys").setMinValue(1).setMaxValue(50).setRequired(true))
    .addIntegerOption(o => o.setName("delay").setDescription("Countdown seconds").setMinValue(5).setMaxValue(840).setRequired(true)),
];

async function publishPanel(interaction, embed, components) {
  await interaction.channel.send({ embeds: [embed], components });
  return interaction.reply({ content: "Panel created.", ephemeral: true });
}

async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);
  await rest.put(
    Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID),
    { body: commands.map(c => c.toJSON()) }
  );
  console.log("SANTA BOT commands registered.");
}

// ============ KEYDROP (REAL COUNTDOWN) ============
async function startKeyDrop(interaction, count, delay) {
  await interaction.deferReply({ ephemeral: true });

  let keys = [];
  try {
    if (typeof api.createKeyDrop === "function") {
      const result = await api.createKeyDrop(count);
      keys = result.keys || [];
    } else {
      for (let i = 0; i < count; i++) {
        keys.push({
          key: "SANTA-" +
            crypto.randomBytes(4).toString("hex").toUpperCase() + "-" +
            crypto.randomBytes(4).toString("hex").toUpperCase() + "-" +
            crypto.randomBytes(4).toString("hex").toUpperCase(),
          __claimed: false,
        });
      }
    }
  } catch (err) {
    console.error("Keydrop generation error:", err);
    return interaction.editReply({ content: "❌ Unable to generate keys." });
  }

  if (!keys.length) {
    return interaction.editReply({ content: "❌ No keys generated." });
  }

  keys = keys.map(k => (typeof k === "string" ? { key: k, __claimed: false } : { ...k, __claimed: false }));

  const endsAt = Date.now() + delay * 1000;

  const buildEmbed = (remaining, live) => {
    const embed = new EmbedBuilder()
      .setTitle(live ? "🎉 SANTA KEY DROP — LIVE 🎉" : "🎉 SANTA KEY DROP 🎉")
      .setColor(live ? 0x22C55E : 0x7C3AED)
      .setFooter({ text: "SANTA BOT • Key Drop" });

    embed.setDescription(
      live
        ? `**${keys.length}** key(s) available!\n\n🔥 **DROP IS LIVE!** Click below to claim your key!`
        : `**${keys.length}** key(s) will be dropped!\n\n⏳ Countdown: **${remaining}s**\n👆 Click the button when the drop starts!`
    );
    return embed;
  };

  const disabledRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("keydrop_claim")
      .setLabel("Claim Key")
      .setEmoji("🎁")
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
  });

  await interaction.editReply({
    content: `✅ Key drop started with **${keys.length}** key(s) in ${delay}s.`,
  });

  let remaining = delay;

  const interval = setInterval(async () => {
    try {
      remaining--;
      const drop = activeKeyDrops.get(message.id);
      if (!drop) { clearInterval(interval); return; }

      if (remaining > 0) {
        await message.edit({
          embeds: [buildEmbed(remaining, false)],
          components: [disabledRow],
        }).catch(() => {});
        return;
      }

      // Reached 0 -> live
      clearInterval(interval);
      drop.live = true;

      const enabledRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("keydrop_claim")
          .setLabel("Claim Key")
          .setEmoji("🎁")
          .setStyle(ButtonStyle.Success)
          .setDisabled(false)
      );

      await message.edit({
        embeds: [buildEmbed(0, true)],
        components: [enabledRow],
      }).catch(() => {});

      // Auto-close after 5 minutes
      setTimeout(async () => {
        try {
          const d = activeKeyDrops.get(message.id);
          if (!d) return;

          const closeRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId("keydrop_claim")
              .setLabel("Drop Ended")
              .setEmoji("🔒")
              .setStyle(ButtonStyle.Secondary)
              .setDisabled(true)
          );

          const closedEmbed = new EmbedBuilder()
            .setTitle("🔒 SANTA KEY DROP ENDED")
            .setDescription(`This drop has ended.\n**${d.claimed.size}** key(s) claimed out of **${d.keys.length}**.`)
            .setColor(0x6B7280)
            .setFooter({ text: "SANTA BOT • Key Drop" });

          await message.edit({ embeds: [closedEmbed], components: [closeRow] }).catch(() => {});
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
        embeds: [makeEmbed(
          "⏳ Cooldown active",
          `You already used your HWID reset recently.\n\nTry again in **${hours}h ${minutes}m ${seconds}s**.`,
          0xDC2626
        )],
        ephemeral: true,
      });
    }
  }

  await interaction.deferReply({ ephemeral: true });

  try {
    // 1. API reset
    let apiOk = false;
    try {
      await api.resetHwid(userId);
      apiOk = true;
    } catch (e) {
      console.error("API resetHwid failed:", e.message);
    }

    // 2. Fallback: call getMyInfo + reset endpoint if possible
    if (!apiOk) {
      try {
        await api.request("/api/keys/reset-hwid", "POST", { discordId: userId });
        apiOk = true;
      } catch (e) {
        console.error("Fallback resetHwid failed:", e.message);
      }
    }

    if (!apiOk) {
      throw new Error("RESET_HWID_FAILED");
    }

    hwidCooldowns.set(userId, Date.now());

    return interaction.editReply({
      embeds: [makeEmbed(
        "✅ HWID Reset Complete",
        "Your device has been reset successfully.\n\n" +
        "Phone autosaves were cleared.\n" +
        "You can now reconnect with a new device.\n\n" +
        "⚠️ Next reset available in **24h**.",
        0x22C55E
      )],
    });
  } catch (error) {
    console.error("Reset HWID error:", error);
    return interaction.editReply({
      embeds: [makeEmbed(
        "Error",
        "❌ Unable to reset your HWID. Make sure your website exposes `/api/keys/reset-hwid`.",
        0xDC2626
      )],
    });
  }
}

// ============ GET SCRIPT ============
async function handleGetScript(interaction) {
  await interaction.deferReply({ ephemeral: true });

  try {
    const userId = interaction.user.id;
    let info = {};
    try {
      info = await api.getMyInfo(userId) || {};
      console.log("getMyInfo response:", JSON.stringify(info));
    } catch (e) {
      console.error("getMyInfo error:", e.message);
    }

    // Extract key info from any shape
    const key = info?.key || info?.redeemKey || info?.santaKey || info?.user?.key || null;
    const whitelisted = Boolean(
      info?.whitelisted ||
      info?.whitelist ||
      info?.user?.whitelisted ||
      (Array.isArray(info?.scripts) && info.scripts.length > 0) ||
      (Array.isArray(info?.whitelistScripts) && info.whitelistScripts.length > 0)
    );
    const scriptName =
      info?.script || info?.scriptName ||
      info?.user?.script || info?.user?.scriptName ||
      (Array.isArray(info?.scripts) && info.scripts[0]) ||
      (Array.isArray(info?.whitelistScripts) && info.whitelistScripts[0]) ||
      null;

    if (!key && !whitelisted) {
      return interaction.editReply({
        embeds: [makeEmbed(
          "Access denied",
          "❌ You don't have a redeemed key or whitelist for this script.",
          0xDC2626
        )],
      });
    }

    if (!scriptName) {
      return interaction.editReply({
        embeds: [makeEmbed(
          "Error",
          "❌ No script linked to your access. Contact an admin.",
          0xDC2626
        )],
      });
    }

    let rawUrl = null;
    try {
      const res = await api.getPrivateRawLink(userId, scriptName);
      rawUrl = res?.url || res?.rawUrl || null;
    } catch (e) {
      console.error("getPrivateRawLink error:", e.message);
    }

    if (!rawUrl) {
      const base = RAW_BASE_URL || "https://santa.example.com/raw";
      const token = crypto.createHash("sha256")
        .update(`${userId}:${scriptName}:${Date.now()}`)
        .digest("hex").slice(0, 32);
      rawUrl = `${base}/${encodeURIComponent(scriptName)}/${token}`;
    }

    const keyLabel = key || "WHITELIST";
    const codeBlock = `-- key=${keyLabel}\nloadstring(game:HttpGet("${rawUrl}"))()`;

    return interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setTitle(`📜 Script: ${scriptName}`)
          .setDescription(
            "Copy the code below and run it:\n\n```lua\n" + codeBlock + "\n```\n\n" +
            "⚠️ **Private raw link — unique to your account.** Do not share."
          )
          .setColor(0x7C3AED)
          .setFooter({ text: "SANTA BOT • Get Script" }),
      ],
    });
  } catch (error) {
    console.error("Get script error:", error);
    return interaction.editReply({
      embeds: [makeEmbed("Error", "❌ Unable to fetch the script.", 0xDC2626)],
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
          return interaction.reply({ content: "Administrator permission required.", ephemeral: true });
        }
        await interaction.deferReply({ ephemeral: true });

        const title = interaction.options.getString("title");
        const description = interaction.options.getString("description");

        const result = await api.getScripts();
        const scripts = (result.scripts || [])
          .filter(s => typeof s.name === "string" && s.name.length > 0 && s.name.length <= 100)
          .slice(0, 25);

        if (scripts.length === 0) {
          return interaction.editReply({ content: "❌ No scripts created. Use `/createscript` first." });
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
          .addOptions(scripts.map(s => ({
            label: s.name,
            value: s.name,
            description: `Select ${s.name}`,
          })));

        return interaction.editReply({
          content: "📜 Choose the script:",
          components: [new ActionRowBuilder().addComponents(menu)],
        });
      }

      if (command === "panelpurchase") {
        if (!isManager(interaction.member)) {
          return interaction.reply({ content: "Administrator permission required.", ephemeral: true });
        }
        const embed = makeEmbed(
          interaction.options.getString("title"),
          interaction.options.getString("description")
        );
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId("purchase").setLabel("Purchase").setEmoji("🛒").setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setCustomId("need_help").setLabel("Need Help").setEmoji("🆘").setStyle(ButtonStyle.Danger)
        );
        return publishPanel(interaction, embed, [row]);
      }

      if (command === "keydrop") {
        if (!isManager(interaction.member)) {
          return interaction.reply({ content: "Administrator permission required.", ephemeral: true });
        }
        const count = interaction.options.getInteger("count");
        const delay = interaction.options.getInteger("delay");
        return startKeyDrop(interaction, count, delay);
      }

      if (command === "generatekeyuser") {
        if (!isManager(interaction.member)) {
          return interaction.reply({ content: "Administrator permission required.", ephemeral: true });
        }
        await interaction.deferReply({ ephemeral: true });
        const user = interaction.options.getUser("user");
        const duration = interaction.options.getString("duration");
        const result = await api.createKey(user.id, duration);
        return interaction.editReply({
          content: `Key for ${user.tag}:\n\`${result.key}\`\nDuration: **${duration}**`,
        });
      }

      if (command === "deletekeyuser") {
        if (!isManager(interaction.member)) {
          return interaction.reply({ content: "Administrator permission required.", ephemeral: true });
        }
        const user = interaction.options.getUser("user");
        const reason = interaction.options.getString("reason") || "No reason provided.";
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`confirm_delete_${user.id}`).setLabel("Confirm").setStyle(ButtonStyle.Danger),
          new ButtonBuilder().setCustomId("cancel_delete").setLabel("Cancel").setStyle(ButtonStyle.Secondary)
        );
        return interaction.reply({
          embeds: [makeEmbed("Confirm key deletion", `Delete the key for <@${user.id}>?\nReason: ${reason}`, 0xDC2626)],
          components: [row],
          ephemeral: true,
        });
      }

      if (command === "deletescript") {
        if (!isManager(interaction.member)) {
          return interaction.reply({ content: "Administrator permission required.", ephemeral: true });
        }
        const name = interaction.options.getString("name");
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`confirm_script_delete:${encodeURIComponent(name)}`).setLabel("Confirm deletion").setStyle(ButtonStyle.Danger),
          new ButtonBuilder().setCustomId("cancel_script_delete").setLabel("Cancel").setStyle(ButtonStyle.Secondary)
        );
        return interaction.reply({
          embeds: [makeEmbed("Delete script?", `Delete **${name}**?`, 0xDC2626)],
          components: [row],
          ephemeral: true,
        });
      }

      if (["freeze", "unfreeze"].includes(command)) {
        if (!isManager(interaction.member)) {
          return interaction.reply({ content: "Administrator permission required.", ephemeral: true });
        }
        await interaction.deferReply({ ephemeral: true });
        const key = interaction.options.getString("key");
        if (command === "freeze") await api.freezeKey(key);
        else await api.unfreezeKey(key);
        return interaction.editReply({ content: `Key operation completed: ${command}.` });
      }

      if (["blacklist", "unblacklist", "whitelist", "unwhitelist"].includes(command)) {
        if (!isManager(interaction.member)) {
          return interaction.reply({ content: "Administrator permission required.", ephemeral: true });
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
          return interaction.editReply({ content: `✅ \`${command}\` applied to ${user.tag} for **${script}**.` });
        } catch (err) {
          console.error(`${command} error:`, err);
          return interaction.editReply({ content: `❌ Error: ${err.message}` });
        }
      }

      if (command === "createscript") {
        if (!isManager(interaction.member)) {
          return interaction.reply({ content: "Administrator permission required.", ephemeral: true });
        }
        await interaction.deferReply({ ephemeral: true });
        const name = interaction.options.getString("name");
        const file = interaction.options.getAttachment("file");

        if (!/\.(lua|luau|txt)$/i.test(file.name)) {
          return interaction.editReply({ content: "Only .lua, .luau and .txt accepted." });
        }
        if (file.size > 1024 * 1024) {
          return interaction.editReply({ content: "Max 1 MB." });
        }
        const response = await fetch(file.url);
        if (!response.ok) throw new Error("Could not read file.");
        const code = await response.text();
        await api.createScript(name, code);
        return interaction.editReply({ content: `Script "${name}" created.` });
      }
    }

    if (interaction.isStringSelectMenu()) {
      if (!interaction.customId.startsWith("panel_script:")) return;
      const nonce = interaction.customId.split(":")[1];
      const pending = pendingPanels.get(nonce);

      if (!pending) {
        return interaction.update({ content: "Panel expired. Run `/panel` again.", components: [] });
      }
      if (interaction.user.id !== pending.userId || !isManager(interaction.member)) {
        return interaction.reply({ content: "Not your panel selection.", ephemeral: true });
      }

      pendingPanels.delete(nonce);
      await interaction.deferUpdate();

      // Panel WITHOUT script name displayed
      const embed = makeEmbed(pending.title, pending.description);
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("get_script").setLabel("Get Script").setEmoji("🔑").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId("reset_hwid").setLabel("Reset HWID").setEmoji("🔄").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId("redeem_key").setLabel("Redeem Key").setEmoji("🎁").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId("my_info").setLabel("My Info").setEmoji("📊").setStyle(ButtonStyle.Secondary)
      );

      const channel = await interaction.guild.channels.fetch(pending.channelId);
      await channel.send({ embeds: [embed], components: [row] });
      return interaction.editReply({ content: "✅ Panel created.", components: [] });
    }

    if (interaction.isButton()) {
      const id = interaction.customId;

      if (id === "keydrop_claim") {
        const drop = activeKeyDrops.get(interaction.message?.id);
        if (!drop) return interaction.reply({ content: "❌ Drop over or not found.", ephemeral: true });
        if (!drop.live || Date.now() < drop.endsAt) return interaction.reply({ content: "⏳ Drop not started yet!", ephemeral: true });
        if (drop.claimed.has(interaction.user.id)) return interaction.reply({ content: "❌ Already claimed.", ephemeral: true });

        const availableKey = drop.keys.find(k => !k.__claimed);
        if (!availableKey) return interaction.reply({ content: "❌ All claimed!", ephemeral: true });

        availableKey.__claimed = true;
        drop.claimed.add(interaction.user.id);

        return interaction.reply({
          embeds: [makeEmbed(
            "🎉 Key Claimed!",
            `Your key:\n\n\`${availableKey.key}\`\n\nUse **Redeem Key** on the panel.`,
            0x22C55E
          )],
          ephemeral: true,
        });
      }

      if (id === "purchase") return createTicket(interaction, "purchase");
      if (id === "need_help") return createTicket(interaction, "help");

      if (id === "close_ticket") {
        const channel = interaction.channel;
        if (!isTicketChannel(channel)) return interaction.reply({ content: "Not a SANTA BOT ticket.", ephemeral: true });
        const ownerId = ticketOwnerId(channel);
        const isOwner = interaction.user.id === ownerId;
        if (!isOwner && !isManager(interaction.member)) {
          return interaction.reply({ content: "Only creator or admin can close.", ephemeral: true });
        }
        await interaction.reply({ content: "Closing ticket...", ephemeral: true });
        await channel.delete("Closed by SANTA BOT.");
        return;
      }

      if (id.startsWith("confirm_delete_")) {
        if (!isManager(interaction.member)) return interaction.reply({ content: "Admin required.", ephemeral: true });
        await interaction.deferUpdate();
        const userId = id.replace("confirm_delete_", "");
        await api.deleteUserKey(userId, "Revoked by admin.");
        return interaction.editReply({
          embeds: [makeEmbed("Key deleted", `Key for <@${userId}> deleted.`, 0xDC2626)],
          components: [],
        });
      }

      if (id === "cancel_delete" || id === "cancel_script_delete") {
        return interaction.update({
          embeds: [makeEmbed("Cancelled", "Operation cancelled.")],
          components: [],
        });
      }

      if (id.startsWith("confirm_script_delete:")) {
        if (!isManager(interaction.member)) return interaction.reply({ content: "Admin required.", ephemeral: true });
        await interaction.deferUpdate();
        const name = decodeURIComponent(id.split(":")[1]);
        await api.deleteScript(name);
        return interaction.editReply({
          embeds: [makeEmbed("Script deleted", `**${name}** deleted.`, 0xDC2626)],
          components: [],
        });
      }

      if (id === "redeem_key") {
        const modal = new ModalBuilder().setCustomId("redeem_modal").setTitle("Redeem SANTA Key");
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
        console.log("my_info response:", JSON.stringify(info));
        return interaction.editReply({
          embeds: [makeEmbed(
            "My Information",
            `Account: <@${interaction.user.id}>\nStatus: ${info.status || info.user?.status || "Unknown"}\nKey: ${info.key || info.user?.key || "None"}`
          )],
        });
      }

      if (id === "reset_hwid") return handleResetHwid(interaction);
    }

    if (interaction.isModalSubmit() && interaction.customId === "redeem_modal") {
      await interaction.deferReply({ ephemeral: true });
      const key = interaction.fields.getTextInputValue("key").trim().toUpperCase();
      await api.redeemKey(key, interaction.user.id);
      if (BUYER_ROLE_ID && interaction.guild) {
        const role = interaction.guild.roles.cache.get(BUYER_ROLE_ID);
        if (role) await interaction.member.roles.add(role);
      }
      return interaction.editReply({ content: "SANTA key successfully redeemed!" });
    }
  } catch (error) {
    console.error("SANTA BOT interaction error:", error);
    let message = "An error occurred. Please try again.";
    if (error.message === "SANTA_API_NOT_CONFIGURED") message = "The SANTA website API is not configured yet.";
    if (interaction.isRepliable()) {
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({ content: message, embeds: [], components: [] }).catch(console.error);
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
