import { SlashCommandBuilder, MessageFlags, PermissionFlagsBits, AttachmentBuilder } from 'discord.js';
import { GuildConfig } from '../../models/GuildConfig.js';
import { isGuildAdmin } from '../../utils/permissionChecker.js';

export function portable(settings) {
  const { ticketLimit, mentionStaff, panelSettings } = settings;
  return { ticketLimit, mentionStaff, panelSettings };
}

export default {
  data: new SlashCommandBuilder().setName('settings').setDescription('Manage portable support settings')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(s => s.setName('export').setDescription('Export panel preferences and ticket limits')),
  async execute(i) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    if (!await isGuildAdmin(i.member)) return i.editReply('Administrators only.');
    const settings = await GuildConfig.findOne({guildId:i.guildId});
    if (!settings) return i.editReply('Run /setup first.');
    const json = JSON.stringify(portable(settings.toObject()), null, 2);
    return i.editReply({ files: [new AttachmentBuilder(Buffer.from(json), { name: 'settings.json' })] });
  }
};
