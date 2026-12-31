
require("dotenv").config();

const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  EmbedBuilder
} = require("discord.js");

const express = require("express");
const crypto = require("crypto");
const db = require("./database");

const client = new Client({
  intents: [GatewayIntentBits.Guilds]
});

const app = express();
app.use(express.json());

const {
  DISCORD_TOKEN,
  CLIENT_ID,
  GUILD_ID,
  MANAGER_ROLE_ID,
  BUYER_ROLE_ID,
  API_SECRET,
  SCRIPT_URL,
  PORT
} = process.env;

if (!DISCORD_TOKEN || !CLIENT_ID || !GUILD_ID || !API_SECRET) {
  throw new Error("Missing environment variables");
}

function isManager(member) {
  return member.roles.cache.has(MANAGER_ROLE_ID);
}

function getKey(key) {
  return db.prepare(
    "SELECT * FROM keys WHERE key = ?"
  ).get(key.trim().toUpperCase());
}

function generateKey() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  function group() {
    return Array.from(
      crypto.randomBytes(4),
      b => chars[b % chars.length]
    ).join("");
  }

  return `SANTA-${group()}-${group()}-${group()}`;
}

function createKey(discordId = null) {
  let key;

  do {
    key = generateKey();
  } while (getKey(key));

  db.prepare(
    "INSERT INTO keys (key, discord_id) VALUES (?, ?)"
  ).run(key, discordId);

  return key;
}

const commands = [
  new SlashCommandBuilder()
    .setName("panel")
    .setDescription("Create SANTA BOT panel")
    .addStringOption(o =>
      o.setName("title").setDescription("Panel title").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("description").setDescription("Panel description").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("generatekeyuser")
    .setDescription("Generate a user key")
    .addUserOption(o =>
      o.setName("user").setDescription("User").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("keydrop")
    .setDescription("Generate a key drop")
    .addIntegerOption(o =>
      o.setName("count").setDescription("Key count").setMinValue(1).setMaxValue(50).setRequired(true)
    )
    .addIntegerOption(o =>
      o.setName("delay").setDescription("Delay seconds").setMinValue(1).setMaxValue(840).setRequired(true)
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
    )
];

async function registerCommands() {
  const rest = new REST({ version: "10" })
    .setToken(DISCORD_TOKEN);

  await rest.put(
    Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID),
    { body: commands.map(c => c.toJSON()) }
  );

  console.log("SANTA BOT commands registered.");
}

client.on("interactionCreate", async interaction => {
  try {
    if (interaction.isChatInputCommand()) {
      const command = interaction.commandName;

      if (command === "panel") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: "Manager role required.",
            ephemeral: true
          });
        }

        const embed = new EmbedBuilder()
          .setTitle(interaction.options.getString("title"))
          .setDescription(interaction.options.getString("description"))
          .setColor(0x7C3AED)
          .setFooter({ text: "SANTA BOT" });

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

        return interaction.reply({
          embeds: [embed],
          components: [row]
        });
      }

      if (command === "generatekeyuser") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: "Manager role required.",
            ephemeral: true
          });
        }

        const user = interaction.options.getUser("user");
        const key = createKey(user.id);

        return interaction.reply({
          content: `Key for <@${user.id}>:\n\`${key}\``,
          ephemeral: true
        });
      }

      if (command === "keydrop") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: "Manager role required.",
            ephemeral: true
          });
        }

        const count = interaction.options.getInteger("count");
        const delay = interaction.options.getInteger("delay");

        const keys = Array.from(
          { length: count },
          () => createKey()
        );

        await interaction.reply({
          content: `SANTA BOT: ${count} keys generated. Reveal in ${delay}s.`,
          ephemeral: true
        });

        setTimeout(async () => {
          try {
            await interaction.editReply({
              content: keys.map(k => `\`${k}\``).join("\n")
            });
          } catch (error) {
            console.error(error);
          }
        }, delay * 1000);

        return;
      }

      if (command === "freeze" || command === "unfreeze") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: "Manager role required.",
            ephemeral: true
          });
        }

        const key = interaction.options.getString("key")
          .trim().toUpperCase();

        if (!getKey(key)) {
          return interaction.reply({
            content: "Key not found.",
            ephemeral: true
          });
        }

        const status = command === "freeze"
          ? "frozen"
          : "active";

        db.prepare(`
          UPDATE keys
          SET status = ?, frozen_at = ?
          WHERE key = ?
        `).run(
          status,
          status === "frozen" ? new Date().toISOString() : null,
          key
        );

        return interaction.reply({
          content: `Key ${key}: ${status}.`,
          ephemeral: true
        });
      }
    }

    if (interaction.isButton()) {
      if (interaction.customId === "redeem_key") {
        const modal = new ModalBuilder()
          .setCustomId("redeem_modal")
          .setTitle("Redeem SANTA Key");

        const input = new TextInputBuilder()
          .setCustomId("key")
          .setLabel("Enter your SANTA key")
          .setPlaceholder("SANTA-XXXX-XXXX-XXXX")
          .setStyle(TextInputStyle.Short)
          .setRequired(true);

        modal.addComponents(
          new ActionRowBuilder().addComponents(input)
        );

        return interaction.showModal(modal);
      }

      if (interaction.customId === "my_info") {
        const key = db.prepare(
          "SELECT * FROM keys WHERE discord_id = ?"
        ).get(interaction.user.id);

        return interaction.reply({
          content: key
            ? `Discord ID: ${interaction.user.id}\nStatus: ${key.status}`
            : "No linked key.",
          ephemeral: true
        });
      }

      if (interaction.customId === "get_script") {
        const key = db.prepare(
          "SELECT * FROM keys WHERE discord_id = ? AND status = 'active'"
        ).get(interaction.user.id);

        return interaction.reply({
          content: key
            ? (SCRIPT_URL || "Script URL not configured.")
            : "No active SANTA key.",
          ephemeral: true
        });
      }

      if (interaction.customId === "reset_hwid") {
        return interaction.reply({
          content: "Device registration is not configured yet. Contact a Manager.",
          ephemeral: true
        });
      }
    }

    if (interaction.isModalSubmit() &&
        interaction.customId === "redeem_modal") {
      const keyValue = interaction.fields
        .getTextInputValue("key")
        .trim()
        .toUpperCase();

      const key = getKey(keyValue);

      if (!key || key.status !== "active" || key.discord_id) {
        return interaction.reply({
          content: "Invalid, frozen or already redeemed key.",
          ephemeral: true
        });
      }

      db.prepare(`
        UPDATE keys
        SET discord_id = ?, redeemed_at = CURRENT_TIMESTAMP
        WHERE key = ? AND discord_id IS NULL AND status = 'active'
      `).run(interaction.user.id, keyValue);

      const buyerRole = interaction.guild.roles.cache.get(BUYER_ROLE_ID);

      if (buyerRole) {
        await interaction.member.roles.add(buyerRole);
      }

      return interaction.reply({
        content: "SANTA key successfully redeemed!",
        ephemeral: true
      });
    }
  } catch (error) {
    console.error("Interaction error:", error);

    if (interaction.isRepliable() &&
        !interaction.replied &&
        !interaction.deferred) {
      await interaction.reply({
        content: "An error occurred.",
        ephemeral: true
      }).catch(console.error);
    }
  }
});

app.post("/api/license/check", (req, res) => {
  if (req.headers.authorization !== `Bearer ${API_SECRET}`) {
    return res.status(401).json({ valid: false });
  }

  const { key: keyValue, discordId } = req.body || {};

  if (typeof keyValue !== "string" ||
      typeof discordId !== "string") {
    return res.status(400).json({ valid: false });
  }

  const key = getKey(keyValue);

  const valid = Boolean(
    key &&
    key.status === "active" &&
    key.discord_id === discordId
  );

  return res.json({
    valid,
    status: key ? key.status : "not_found"
  });
});

app.get("/health", (req, res) => {
  res.json({
    ok: true,
    service: "SANTA BOT"
  });
});

app.listen(Number(PORT) || 3000, () => {
  console.log("SANTA BOT API online.");
});

client.once("ready", () => {
  console.log(`SANTA BOT online as ${client.user.tag}`);
});

async function start() {
  await registerCommands();
  await client.login(DISCORD_TOKEN);
}

start().catch(console.error);

