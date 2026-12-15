import { SlashCommandBuilder, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { GuildConfig } from '../../models/GuildConfig.js';
import { TicketPanel } from '../../models/TicketPanel.js';
import { isGuildAdmin } from '../../utils/permissionChecker.js';
import { buildPanel } from '../../interactions/selects/wizardSelects.js';

export default {
  data: new SlashCommandBuilder().setName('panel').setDescription('Manage support panels')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(s => s.setName('preview').setDescription('Preview current settings')),
  async execute(i) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    if (!await isGuildAdmin(i.member)) return i.editReply('Administrator access required.');
    const guildId = i.guildId;
    const settings = await GuildConfig.findOne({ guildId }).lean();
    const action = i.options.getSubcommand();
    if (!settings?.categories?.length) return i.editReply('Add categories with /setup first.');
    const { title, description, panelEmbed, components } = buildPanel(settings, i.guild);
    for (const row of components) for (const button of row.components) button.setDisabled(true);
    return i.editReply({ embeds: [panelEmbed], components });
  }
};
