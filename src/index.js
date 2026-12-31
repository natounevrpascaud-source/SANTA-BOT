
require("dotenv").config();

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
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require("discord.js");

const api = require("./api");

const {
  DISCORD_TOKEN,
  CLIENT_ID,
  GUILD_ID,
  MANAGER_ROLE_ID,
  BUYER_ROLE_ID,
  PORT,
} = process.env;

if (!DISCORD_TOKEN || !CLIENT_ID || !GUILD_ID) {
  throw new Error("Missing Discord environment variables.");
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

function isManager(member) {
  return Boolean(
    MANAGER_ROLE_ID &&
    member?.roles?.cache?.has(MANAGER_ROLE_ID)
  );
}

function errorMessage(error) {
  if (error.message === "SANTA_API_NOT_CONFIGURED") {
    return "SANTA BOT website API is not configured yet.";
  }

  return "The operation failed. Please try again later.";
}

function panelEmbed(title, description, color = 0x7C3AED) {
  return new EmbedBuilder()
    .setTitle(title)
    .setDescription(description)
    .setColor(color)
    .setFooter({ text: "SANTA BOT" });
}

const commands = [
  new SlashCommandBuilder()
    .setName("panel")
    .setDescription("Create the SANTA BOT main panel")
    .addStringOption(o =>
      o.setName("title")
        .setDescription("Panel title")
        .setRequired(true)
    )
    .addStringOption(o =>
      o.setName("description")
        .setDescription("Panel description")
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("panelpurchase")
    .setDescription("Create a purchase panel")
    .addStringOption(o =>
      o.setName("title")
        .setDescription("Panel title")
        .setRequired(true)
    )
    .addStringOption(o =>
      o.setName("description")
        .setDescription("Panel description")
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("generatekeyuser")
    .setDescription("Generate a key for a user")
    .addUserOption(o =>
      o.setName("user")
        .setDescription("User")
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("deletekeyuser")
    .setDescription("Revoke a user's key")
    .addUserOption(o =>
      o.setName("user")
        .setDescription("User")
        .setRequired(true)
    )
    .addStringOption(o =>
      o.setName("reason")
        .setDescription("Reason")
        .setRequired(false)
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
    .setDescription("Blacklist a user")
    .addUserOption(o =>
      o.setName("user").setDescription("User").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("reason").setDescription("Reason").setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName("unblacklist")
    .setDescription("Remove a user from the blacklist")
    .addUserOption(o =>
      o.setName("user").setDescription("User").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("whitelist")
    .setDescription("Whitelist a user")
    .addUserOption(o =>
      o.setName("user").setDescription("User").setRequired(true)
    )
    .addStringOption(o =>
      o.setName("reason").setDescription("Reason").setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName("unwhitelist")
    .setDescription("Remove a user from the whitelist")
    .addUserOption(o =>
      o.setName("user").setDescription("User").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("createscript")
    .setDescription("Register a script on the SANTA website")
    .addStringOption(o =>
      o.setName("name").setDescription("Script name").setRequired(true)
    )
    .addAttachmentOption(o =>
      o.setName("file").setDescription("Code file").setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("keydrop")
    .setDescription("Create a key drop")
    .addIntegerOption(o =>
      o.setName("count")
        .setDescription("Number of keys")
        .setMinValue(1)
        .setMaxValue(50)
        .setRequired(true)
    )
    .addIntegerOption(o =>
      o.setName("delay")
        .setDescription("Countdown in seconds")
        .setMinValue(1)
        .setMaxValue(840)
        .setRequired(true)
    ),
];

async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);

  await rest.put(
    Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID),
    { body: commands.map(command => command.toJSON()) }
  );

  console.log("SANTA BOT commands registered.");
}

async function publishPanel(interaction, embed, components) {
  await interaction.channel.send({
    embeds: [embed],
    components,
  });

  await interaction.reply({
    content: "Panel created.",
    ephemeral: true,
  });
}

client.on("interactionCreate", async interaction => {
  try {
    if (interaction.isChatInputCommand()) {
      const command = interaction.commandName;

      if (command === "panel") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: "Manager role required.",
            ephemeral: true,
          });
        }

        const embed = panelEmbed(
          interaction.options.getString("title"),
          interaction.options.getString("description")
        );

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

        return publishPanel(interaction, embed, [row]);
      }

      if (command === "panelpurchase") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: "Manager role required.",
            ephemeral: true,
          });
        }

        const embed = panelEmbed(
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

      if (command === "generatekeyuser") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: "Manager role required.",
            ephemeral: true,
          });
        }

        await interaction.deferReply({ ephemeral: true });

        const user = interaction.options.getUser("user");

        const result = await api.createKey(user.id);

        return interaction.editReply({
          content: `Key for ${user.tag}:\n\`${result.key}\``,
        });
      }

      if (command === "deletekeyuser") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: "Manager role required.",
            ephemeral: true,
          });
        }

        const user = interaction.options.getUser("user");
        const reason =
          interaction.options.getString("reason") || "No reason provided.";

        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`confirm_delete_${user.id}`)
            .setLabel("Confirm revocation")
            .setStyle(ButtonStyle.Danger),

          new ButtonBuilder()
            .setCustomId("cancel_delete")
            .setLabel("Cancel")
            .setStyle(ButtonStyle.Secondary)
        );

        return interaction.reply({
          embeds: [
            panelEmbed(
              "Confirm key revocation",
              `Are you sure you want to revoke the key belonging to <@${user.id}>?\nReason: ${reason}`,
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
            content: "Manager role required.",
            ephemeral: true,
          });
        }

        await interaction.deferReply({ ephemeral: true });

        const key = interaction.options.getString("key");

        if (command === "freeze") {
          await api.freezeKey(key);
        } else {
          await api.unfreezeKey(key);
        }

        return interaction.editReply({
          content: `Key operation completed: ${command}.`,
        });
      }

      if (["blacklist", "unblacklist", "whitelist", "unwhitelist"].includes(command)) {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: "Manager role required.",
            ephemeral: true,
          });
        }

        await interaction.deferReply({ ephemeral: true });

        const user = interaction.options.getUser("user");
        const reason =
          interaction.options.getString("reason") || "No reason provided.";

        if (command === "blacklist") {
          await api.blacklist(user.id, reason);
        }

        if (command === "unblacklist") {
          await api.unblacklist(user.id);
        }

        if (command === "whitelist") {
          await api.whitelist(user.id, reason);
        }

        if (command === "unwhitelist") {
          await api.unwhitelist(user.id);
        }

        return interaction.editReply({
          content: `${command} completed for ${user.tag}.`,
        });
      }

      if (command === "createscript") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: "Manager role required.",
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

        if (!response.ok) {
          throw new Error("Could not read uploaded file.");
        }

        const code = await response.text();

        await api.createScript(name, code);

        return interaction.editReply({
          content: `Script "${name}" registered successfully.`,
        });
      }

      if (command === "keydrop") {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: "Manager role required.",
            ephemeral: true,
          });
        }

        return interaction.reply({
          embeds: [
            panelEmbed(
              "SANTA BOT Key Drop",
              "The key drop feature will activate once the website API supports key-drop sessions.",
              0x2563EB
            ),
          ],
          ephemeral: true,
        });
      }
    }

    if (interaction.isButton()) {
      const id = interaction.customId;

      if (id.startsWith("confirm_delete_")) {
        if (!isManager(interaction.member)) {
          return interaction.reply({
            content: "Manager role required.",
            ephemeral: true,
          });
        }

        await interaction.deferUpdate();

        const userId = id.replace("confirm_delete_", "");

        await api.deleteUserKey(userId, "Revoked by a SANTA BOT manager.");

        return interaction.editReply({
          embeds: [
            panelEmbed(
              "Key revoked",
              `The key belonging to <@${userId}> has been revoked.`,
              0xDC2626
            ),
          ],
          components: [],
        });
      }

      if (id === "cancel_delete") {
        return interaction.update({
          embeds: [panelEmbed("Cancelled", "Key revocation cancelled.")],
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

        modal.addComponents(
          new ActionRowBuilder().addComponents(input)
        );

        return interaction.showModal(modal);
      }

      if (id === "get_script") {
        return interaction.reply({
          embeds: [
            panelEmbed(
              "Access denied",
              "YOU DO NOT HAVE A KEY LINKED TO THIS SCRIPT.",
              0xDC2626
            ),
          ],
          ephemeral: true,
        });
      }

      if (id === "my_info") {
        return interaction.reply({
          embeds: [
            panelEmbed(
              "My Information",
              "Account information will be loaded from the SANTA website API."
            ),
          ],
          ephemeral: true,
        });
      }

      if (id === "reset_hwid") {
        return interaction.reply({
          embeds: [
            panelEmbed(
              "Reset HWID",
              "Device reset will be available when the website API is ready."
            ),
          ],
          ephemeral: true,
        });
      }

      if (id === "purchase") {
        return interaction.reply({
          embeds: [
            panelEmbed(
              "Purchase",
              "Purchase information will be connected to the SANTA website."
            ),
          ],
          ephemeral: true,
        });
      }

      if (id === "need_help") {
        return interaction.reply({
          embeds: [
            panelEmbed(
              "Need Help?",
              "Please contact a SANTA BOT Manager."
            ),
          ],
          ephemeral: true,
        });
      }
    }

    if (
      interaction.isModalSubmit() &&
      interaction.customId === "redeem_modal"
    ) {
      return interaction.reply({
        embeds: [
          panelEmbed(
            "Website API required",
            "Key redemption will be enabled once the SANTA website API is connected.",
            0xDC2626
          ),
        ],
        ephemeral: true,
      });
    }
  } catch (error) {
    console.error("SANTA BOT error:", error);

    const message = errorMessage(error);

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

start().catch(error => {
  console.error("Startup error:", error);
});
