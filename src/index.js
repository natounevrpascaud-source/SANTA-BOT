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

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

const activeTicketCreations = new Set();
const pendingPanels = new Map();

// Cooldown HWID : 24h par utilisateur
const HWID_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const hwidCooldowns = new Map();

// Stockage des keydrops actifs
const activeKeyDrops = new Map();

function isManager(member) {
  return Boolean(
    member?.permissions?.has(PermissionFlagsBits.Administrator) ||
    (
      MANAGER_ROLE_ID &&
      member?.roles?.cache?.has(MANAGER_ROLE_ID)
    )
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
    return interaction.reply({
      content: "Your ticket is already being created.",
      ephemeral: true,
    });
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
      return interaction.editReply({
        content: `You already have an open ticket: ${existing}`,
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

    return interaction.editReply({
      content: `Your ${display.toLowerCase()} has been created: ${channel}`,
    });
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
    .setName("generatekeyuser")
    .setDescription("Generate a key for a user")
    .addUserOption(o =>
      o.setName("user")
        .setDescription("User who will receive the key")
        .setRequired(true)
    )
    .addStringOption(o =>
      o.setName("duration")
        .setDescription("Choose the key duration")
        .setRequired(true)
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
      o.setName("count").setDescription("Number of keys")
        .setMinValue(1).setMaxValue(50).setRequired(true)
    )
    .addIntegerOption(o =>
      o.setName("delay").setDescription("Countdown seconds")
        .setMinValue(1).setMaxValue(840).setRequired(true)
    ),
];

async function publishPanel(interaction, embed, components) {
  await interaction.channel.send({
    embeds: [embed],
    components,
  });

  return interaction.reply({
    content: "Panel created.",
    ephemeral: true,
  });
}

async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);

  await rest.put(
    Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID),
    { body: commands.map(command => command.toJSON()) }
  );

  console.log("SANTA BOT commands registered.");
}

// ============ KEYDROP ============
async function startKeyDrop(interaction, count, delay) {
  await interaction.deferReply({ ephemeral: true });

  let keys = [];
  try {
    if (typeof api.createKeyDrop === "function") {
      const result = await api.createKeyDrop(count);
      keys = result.keys || [];
    } else if (typeof api.generateDropKeys === "function") {
      const result = await api.generateDropKeys(count);
      keys = result.keys || [];
    } else {
      for (let i = 0; i < count; i++) {
        keys.push({
          key:
            "SANTA-" +
            crypto.randomBytes(4).toString("hex").toUpperCase() +
            "-" +
            crypto.randomBytes(4).toString("hex").toUpperCase() +
            "-" +
            crypto.randomBytes(4).toString("hex").toUpperCase(),
          __claimed: false,
        });
      }
    }
  } catch (err) {
    console.error("Keydrop generation error:", err);
    return interaction.editReply({
      content: "❌ Unable to generate keys for the drop.",
    });
  }

  if (!keys.length) {
    return interaction.editReply({ content: "❌ No keys were generated." });
  }

  // Normalize les clés en objets
  keys = keys.map(k =>
    typeof k === "string" ? { key: k, __claimed: false } : { ...k, __claimed: false }
  );

  const endsAt = Date.now() + delay * 1000;

  const embed = new EmbedBuilder()
    .setTitle("🎉 SANTA KEY DROP 🎉")
    .setDescription(
      `**${keys.length}** key(s) will be dropped!\n\n` +
      `⏳ Countdown: **${delay}s**\n` +
      `👆 Click the button below to claim a key when the drop starts!`
    )
    .setColor(0x7C3AED)
    .setFooter({ text: "SANTA BOT • Key Drop" });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("keydrop_claim")
      .setLabel("Claim Key")
      .setEmoji("🎁")
      .setStyle(ButtonStyle.Success)
      .setDisabled(true)
  );

  const message = await interaction.channel.send({
    embeds: [embed],
    components: [row],
  });

  activeKeyDrops.set(message.id, {
    messageId: message.id,
    channelId: message.channelId,
    keys,
    claimed: new Set(),
    endsAt,
    startedAt: Date.now(),
  });

  await interaction.editReply({
    content: `✅ Key drop started with **${keys.length}** key(s) in ${delay}s.`,
  });

  setTimeout(async () => {
    try {
      const drop = activeKeyDrops.get(message.id);
      if (!drop) return;

      const enabledRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("keydrop_claim")
          .setLabel("Claim Key")
          .setEmoji("🎁")
          .setStyle(ButtonStyle.Success)
          .setDisabled(false)
      );

      const updatedEmbed = new EmbedBuilder()
        .setTitle("🎉 SANTA KEY DROP 🎉")
        .setDescription(
          `**${drop.keys.length}** key(s) available!\n\n` +
          `🔥 **DROP IS LIVE!** Click the button below to claim your key!`
        )
        .setColor(0x22C55E)
        .setFooter({ text: "SANTA BOT • Key Drop" });

      await message.edit({
        embeds: [updatedEmbed],
        components: [enabledRow],
      });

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
            .setDescription(
              `This drop has ended.\n` +
              `**${d.claimed.size}** key(s) were claimed out of **${d.keys.length}**.`
            )
            .setColor(0x6B7280)
            .setFooter({ text: "SANTA BOT • Key Drop" });

          await message.edit({
            embeds: [closedEmbed],
            components: [closeRow],
          });

          activeKeyDrops.delete(message.id);
        } catch (e) {
          console.error("Keydrop close error:", e);
        }
      }, 5 * 60 * 1000);
    } catch (e) {
      console.error("Keydrop enable error:", e);
    }
  }, delay * 1000);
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
            "⏳ Cooldown actif",
            `Tu as déjà utilisé ton reset HWID récemment.\n\n` +
            `Réessaie dans **${hours}h ${minutes}m ${seconds}s**.`,
            0xDC2626
          ),
        ],
        ephemeral: true,
      });
    }
  }

  await interaction.deferReply({ ephemeral: true });

  try {
    if (typeof api.resetHwid === "function") {
      await api.resetHwid(userId);
    } else if (typeof api.resetDevice === "function") {
      await api.resetDevice(userId);
    } else {
      throw new Error("RESET_HWID_NOT_CONFIGURED");
    }

    hwidCooldowns.set(userId, Date.now());

    return interaction.editReply({
      embeds: [
        makeEmbed(
          "✅ Reset HWID effectué",
          "Ton appareil a été réinitialisé avec succès.\n\n" +
          "Les autosaves de ton téléphone ont été supprimées.\n" +
          "Tu peux te reconnecter avec un nouvel appareil.\n\n" +
          "⚠️ Prochain reset disponible dans **24h**.",
          0x22C55E
        ),
      ],
    });
  } catch (error) {
    console.error("Reset HWID error:", error);

    let msg = "❌ Impossible de reset ton HWID. Réessaie plus tard.";
    if (error.message === "RESET_HWID_NOT_CONFIGURED") {
      msg = "❌ La fonction de reset HWID n'est pas encore configurée sur le site.";
    }

    return interaction.editReply({
      embeds: [makeEmbed("Erreur", msg, 0xDC2626)],
    });
  }
}

// ============ GET SCRIPT (source avec lien raw privé) ============
async function handleGetScript(interaction) {
  await interaction.deferReply({ ephemeral: true });

  try {
    const userId = interaction.user.id;

    // Récupère les infos utilisateur (key + whitelist + script lié)
    const info = await api.getMyInfo(userId);

    const hasKey = Boolean(info?.key);
    const hasWhitelist = Boolean(info?.whitelisted);
    const scriptName = info?.script || info?.scriptName || null;

    if (!hasKey && !hasWhitelist) {
      return interaction.editReply({
        embeds: [
          makeEmbed(
            "Access denied",
            "❌ Tu n'as aucune key redeem ni whitelist pour ce script.",
            0xDC2626
          ),
        ],
      });
    }

    if (!scriptName) {
      return interaction.editReply({
        embeds: [
          makeEmbed(
            "Erreur",
            "❌ Aucun script n'est associé à ton accès. Contacte un admin.",
            0xDC2626
          ),
        ],
      });
    }

    // Génère un lien raw privé UNIQUE par personne + script
    // L'API doit retourner un token/URL raw privé
    let rawUrl = null;

    if (typeof api.getPrivateRawLink === "function") {
      const res = await api.getPrivateRawLink(userId, scriptName);
      rawUrl = res?.url || res?.rawUrl || null;
    } else if (typeof api.createPrivateRaw === "function") {
      const res = await api.createPrivateRaw(userId, scriptName);
      rawUrl = res?.url || res?.rawUrl || null;
    } else {
      // Fallback : construit l'URL depuis RAW_BASE_URL
      const base = RAW_BASE_URL || "https://santa.example.com/raw";
      const token = crypto
        .createHash("sha256")
        .update(`${userId}:${scriptName}:${Date.now()}`)
        .digest("hex")
        .slice(0, 32);
      rawUrl = `${base}/${encodeURIComponent(scriptName)}/${token}`;
    }

    if (!rawUrl) {
      throw new Error("RAW_LINK_GENERATION_FAILED");
    }

    // Label de la key : la key redeem sinon "WHITELIST"
    const keyLabel = hasKey ? info.key : "WHITELIST";

    const codeBlock =
      `-- key=${keyLabel}\n` +
      `loadstring(game:HttpGet("${rawUrl}"))()`;

    return interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setTitle(`📜 Script: ${scriptName}`)
          .setDescription(
            "Copie le code ci-dessous et exécute-le dans ton executor :\n\n" +
            "```lua\n" + codeBlock + "\n```\n\n" +
            "⚠️ **Ce lien raw est privé et unique à ton compte.** Ne le partage pas."
          )
          .setColor(0x7C3AED)
          .setFooter({ text: "SANTA BOT • Get Script" }),
      ],
    });
  } catch (error) {
    console.error("Get script error:", error);

    let msg = "❌ Impossible de récupérer le script. Réessaie plus tard.";
    if (error.message === "RAW_LINK_GENERATION_FAILED") {
      msg = "❌ Impossible de générer le lien raw privé.";
    }

    return interaction.editReply({
      embeds: [makeEmbed("Erreur", msg, 0xDC2626)],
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
            content: "Administrator permission required.",
            ephemeral: true,
          });
        }

        await interaction.deferReply({ ephemeral: true });

        const title = interaction.options.getString("title");
        const description = interaction.options.getString("description");

        const result = await api.getScripts();
        const scripts = (result.scripts || [])
          .filter(script =>
            typeof script.name === "string" &&
            script.name.length > 0 &&
            script.name.length <= 100
          )
          .slice(0, 25);

        if (scripts.length === 0) {
          return interaction.editReply({
            content: "❌ No scripts have been created yet. Use `/createscript` first.",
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
            scripts.map(script => ({
              label: script.name,
              value: script.name,
              description: `Select ${script.name}`,
            }))
          );

        const row = new ActionRowBuilder().addComponents(menu);

        return interaction.editReply({
          content: "📜 Choose the script for your panel:",
          components: [row],
        });
      }

      if (command === "panelpurchase") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: "Administrator permission required.",
            ephemeral: true,
          });
        }

        const embed = makeEmbed(
          interaction.options.getString("title"),
          interaction.options.getString("description")
        );

        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId("purchase")
            .setLabel("Purchase")
            .setEmoji("🛒")
            .setStyle(ButtonStyle.Primary),

          new ButtonBuilder()
            .setCustomId("need_help")
            .setLabel("Need Help")
            .setEmoji("🆘")
            .setStyle(ButtonStyle.Danger)
        );

        return publishPanel(interaction, embed, [row]);
      }

      if (command === "keydrop") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: "Administrator permission required.",
            ephemeral: true,
          });
        }

        const count = interaction.options.getInteger("count");
        const delay = interaction.options.getInteger("delay");

        return startKeyDrop(interaction, count, delay);
      }

      if (command === "generatekeyuser") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: "Administrator permission required.",
            ephemeral: true,
          });
        }

        await interaction.deferReply({ ephemeral: true });

        const user = interaction.options.getUser("user");
        const duration = interaction.options.getString("duration");

        const result = await api.createKey(user.id, duration);

        return interaction.editReply({
          content:
            `Key for ${user.tag}:\n` +
            `\`${result.key}\`\n` +
            `Duration: **${duration}**`,
        });
      }

      if (command === "deletekeyuser") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: "Administrator permission required.",
            ephemeral: true,
          });
        }

        const user = interaction.options.getUser("user");
        const reason = interaction.options.getString("reason") || "No reason provided.";

        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`confirm_delete_${user.id}`)
            .setLabel("Confirm")
            .setStyle(ButtonStyle.Danger),

          new ButtonBuilder()
            .setCustomId("cancel_delete")
            .setLabel("Cancel")
            .setStyle(ButtonStyle.Secondary)
        );

        return interaction.reply({
          embeds: [
            makeEmbed(
              "Confirm key deletion",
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
            content: "Administrator permission required.",
            ephemeral: true,
          });
        }

        const name = interaction.options.getString("name");

        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`confirm_script_delete:${encodeURIComponent(name)}`)
            .setLabel("Confirm deletion")
            .setStyle(ButtonStyle.Danger),

          new ButtonBuilder()
            .setCustomId("cancel_script_delete")
            .setLabel("Cancel")
            .setStyle(ButtonStyle.Secondary)
        );

        return interaction.reply({
          embeds: [
            makeEmbed(
              "Delete script?",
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
            content: "Administrator permission required.",
            ephemeral: true,
          });
        }

        await interaction.deferReply({ ephemeral: true });

        const key = interaction.options.getString("key");

        if (command === "freeze") await api.freezeKey(key);
        else await api.unfreezeKey(key);

        return interaction.editReply({
          content: `Key operation completed: ${command}.`,
        });
      }

      // ✅ Whitelist / Blacklist par script
      if (["blacklist", "unblacklist", "whitelist", "unwhitelist"].includes(command)) {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: "Administrator permission required.",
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

          return interaction.editReply({
            content: `✅ \`${command}\` appliqué à ${user.tag} pour le script **${script}**.`,
          });
        } catch (err) {
          console.error(`${command} error:`, err);
          return interaction.editReply({
            content: `❌ Erreur lors de l'opération \`${command}\` : ${err.message}`,
          });
        }
      }

      if (command === "createscript") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: "Administrator permission required.",
            ephemeral: true,
          });
        }

        await interaction.deferReply({ ephemeral: true });

        const name = interaction.options.getString("name");
        const file = interaction.options.getAttachment("file");

        if (!/\.(lua|luau|txt)$/i.test(file.name)) {
          return interaction.editReply({
            content: "Only .lua, .luau and .txt files are accepted.",
          });
        }

        if (file.size > 1024 * 1024) {
          return interaction.editReply({
            content: "The file must be smaller than 1 MB.",
          });
        }

        const response = await fetch(file.url);

        if (!response.ok) throw new Error("Could not read uploaded file.");

        const code = await response.text();

        await api.createScript(name, code);

        return interaction.editReply({
          content: `Script "${name}" created successfully.`,
        });
      }
    }

    // ============ SELECT MENU : /panel ============
    if (interaction.isStringSelectMenu()) {
      if (!interaction.customId.startsWith("panel_script:")) return;

      const nonce = interaction.customId.split(":")[1];
      const pending = pendingPanels.get(nonce);

      if (!pending) {
        return interaction.update({
          content: "This panel selection has expired. Run `/panel` again.",
          components: [],
        });
      }

      if (
        interaction.user.id !== pending.userId ||
        !isManager(interaction.member)
      ) {
        return interaction.reply({
          content: "You cannot use someone else's panel selection.",
          ephemeral: true,
        });
      }

      const scriptName = interaction.values[0];
      pendingPanels.delete(nonce);

      await interaction.deferUpdate();

      // ✅ Panel SANS affichage du script sélectionné
      const embed = makeEmbed(pending.title, pending.description);

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("get_script")
          .setLabel("Get Script")
          .setEmoji("🔑")
          .setStyle(ButtonStyle.Success),

        new ButtonBuilder()
          .setCustomId("reset_hwid")
          .setLabel("Reset HWID")
          .setEmoji("🔄")
          .setStyle(ButtonStyle.Secondary),

        new ButtonBuilder()
          .setCustomId("redeem_key")
          .setLabel("Redeem Key")
          .setEmoji("🎁")
          .setStyle(ButtonStyle.Primary),

        new ButtonBuilder()
          .setCustomId("my_info")
          .setLabel("My Info")
          .setEmoji("📊")
          .setStyle(ButtonStyle.Secondary)
      );

      const channel = await interaction.guild.channels.fetch(pending.channelId);

      await channel.send({
        embeds: [embed],
        components: [row],
      });

      return interaction.editReply({
        content: `✅ Panel created.`,
        components: [],
      });
    }

    // ============ BOUTONS ============
    if (interaction.isButton()) {
      const id = interaction.customId;

      if (id === "keydrop_claim") {
        const drop = activeKeyDrops.get(interaction.message?.id);

        if (!drop) {
          return interaction.reply({
            content: "❌ Ce key drop est terminé ou introuvable.",
            ephemeral: true,
          });
        }

        if (Date.now() < drop.endsAt) {
          return interaction.reply({
            content: "⏳ Le key drop n'a pas encore commencé !",
            ephemeral: true,
          });
        }

        if (drop.claimed.has(interaction.user.id)) {
          return interaction.reply({
            content: "❌ Tu as déjà réclamé une clé dans ce drop.",
            ephemeral: true,
          });
        }

        const availableKey = drop.keys.find(k => !k.__claimed);
        if (!availableKey) {
          return interaction.reply({
            content: "❌ Toutes les clés ont déjà été réclamées !",
            ephemeral: true,
          });
        }

        availableKey.__claimed = true;
        drop.claimed.add(interaction.user.id);

        return interaction.reply({
          embeds: [
            makeEmbed(
              "🎉 Clé réclamée !",
              `Voici ta clé :\n\n\`${availableKey.key}\`\n\n` +
              `Utilise-la avec le bouton **Redeem Key** du panel.\n\n` +
              `⚠️ Les clés restantes sont limitées — premier arrivé, premier servi !`,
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

        if (!isTicketChannel(channel)) {
          return interaction.reply({
            content: "This is not a SANTA BOT ticket.",
            ephemeral: true,
          });
        }

        const ownerId = ticketOwnerId(channel);
        const isOwner = interaction.user.id === ownerId;

        if (!isOwner && !isManager(interaction.member)) {
          return interaction.reply({
            content: "Only the ticket creator or a server administrator can close this ticket.",
            ephemeral: true,
          });
        }

        await interaction.reply({
          content: "This ticket will be closed.",
          ephemeral: true,
        });

        await channel.delete("SANTA BOT ticket closed.");
        return;
      }

      if (id.startsWith("confirm_delete_")) {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: "Administrator permission required.",
            ephemeral: true,
          });
        }

        await interaction.deferUpdate();

        const userId = id.replace("confirm_delete_", "");
        await api.deleteUserKey(userId, "Revoked by a SANTA BOT administrator.");

        return interaction.editReply({
          embeds: [
            makeEmbed("Key deleted", `Key belonging to <@${userId}> deleted.`, 0xDC2626),
          ],
          components: [],
        });
      }

      if (id === "cancel_delete" || id === "cancel_script_delete") {
        return interaction.update({
          embeds: [makeEmbed("Cancelled", "The operation was cancelled.")],
          components: [],
        });
      }

      if (id.startsWith("confirm_script_delete:")) {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: "Administrator permission required.",
            ephemeral: true,
          });
        }

        await interaction.deferUpdate();

        const name = decodeURIComponent(id.split(":")[1]);
        await api.deleteScript(name);

        return interaction.editReply({
          embeds: [
            makeEmbed("Script deleted", `**${name}** was deleted successfully.`, 0xDC2626),
          ],
          components: [],
        });
      }

      if (id === "redeem_key") {
        const modal = new ModalBuilder()
          .setCustomId("redeem_modal")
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

      // ✅ Get Script avec génération de lien raw privé
      if (id === "get_script") {
        return handleGetScript(interaction);
      }

      if (id === "my_info") {
        await interaction.deferReply({ ephemeral: true });

        const info = await api.getMyInfo(interaction.user.id);

        return interaction.editReply({
          embeds: [
            makeEmbed(
              "My Information",
              `Account: <@${interaction.user.id}>\nStatus: ${info.status || "Unknown"}`
            ),
          ],
        });
      }

      if (id === "reset_hwid") {
        return handleResetHwid(interaction);
      }
    }

    // ============ MODAL REDEEM ============
    if (interaction.isModalSubmit() && interaction.customId === "redeem_modal") {
      await interaction.deferReply({ ephemeral: true });

      const key = interaction.fields
        .getTextInputValue("key")
        .trim()
        .toUpperCase();

      await api.redeemKey(key, interaction.user.id);

      if (BUYER_ROLE_ID && interaction.guild) {
        const role = interaction.guild.roles.cache.get(BUYER_ROLE_ID);
        if (role) await interaction.member.roles.add(role);
      }

      return interaction.editReply({
        content: "SANTA key successfully redeemed!",
      });
    }
  } catch (error) {
    console.error("SANTA BOT interaction error:", error);

    let message = "An error occurred. Please try again.";
    if (error.message === "SANTA_API_NOT_CONFIGURED") {
      message = "The SANTA website API is not configured yet.";
    }

    if (interaction.isRepliable()) {
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({
          content: message,
          embeds: [],
          components: [],
        }).catch(console.error);
      } else {
        await interaction.reply({
          content: message,
          ephemeral: true,
        }).catch(console.error);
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
