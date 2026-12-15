import { SlashCommandBuilder, MessageFlags, PermissionFlagsBits, AttachmentBuilder } from 'discord.js';
import { GuildConfig } from '../../models/GuildConfig.js';
import { isGuildAdmin } from '../../utils/permissionChecker.js';

export function portable(settings) {
  const { ticketLimit, mentionStaff, panelSettings } = settings;
  return { ticketLimit, mentionStaff, panelSettings };
}

export default {
  data: new SlashCommandBuilder()
    .setName('settings')
    .setDescription('Manage portable support settings')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) =>
      s
        .setName('import')
        .setDescription('Apply portable settings')
        .addStringOption((o) =>
          o.setName('json').setDescription('Paste settings.json').setMaxLength(4000).setRequired(true)
        )
    )
    .addSubcommand((s) => s.setName('check').setDescription('Check bot permissions here'))
    .addSubcommand((s) => s.setName('export').setDescription('Export panel preferences and ticket limits')),
  async execute(i) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    if (!(await isGuildAdmin(i.member))) return i.editReply('Administrators only.');
    if (i.options.getSubcommand() === 'check') {
      const permissions = i.channel.permissionsFor(i.guild.members.me);
      const missing = [
        'ViewChannel',
        'SendMessages',
        'ManageChannels',
        'ManageRoles',
        'AttachFiles',
        'EmbedLinks',
        'ReadMessageHistory'
      ].filter((name) => !permissions.has(PermissionFlagsBits[name]));
      return i.editReply(
        missing.length
          ? 'Missing here • ' + missing.join(', ')
          : 'Channel permissions present. Check role hierarchy separately.'
      );
    }
    const settings = await GuildConfig.findOne({ guildId: i.guildId });
    if (!settings) return i.editReply('Run /setup first.');
    if (i.options.getSubcommand() === 'import') {
      try {
        const { ticketLimit, mentionStaff, panelSettings } = JSON.parse(i.options.getString('json'));
        const { title, description, mode, color } = panelSettings;
        if (
          !Number.isInteger(ticketLimit) ||
          ticketLimit < 1 ||
          ticketLimit > 20 ||
          typeof mentionStaff !== 'boolean' ||
          !['BUTTONS', 'DROPDOWN'].includes(mode) ||
          typeof color !== 'string' ||
          !/^#[a-f0-9]{6}$/i.test(color) ||
          typeof title !== 'string' ||
          !title.trim() ||
          title.length > 100 ||
          typeof description !== 'string' ||
          !description.trim() ||
          description.length > 1000
        )
          throw Error();
        settings.set({ ticketLimit, mentionStaff, panelSettings: { title, description, mode, color } });
      } catch {
        return i.editReply('Invalid settings. Start with a fresh export.');
      }
      await settings.save();
      return i.editReply('Preferences applied. Use /panel preview before refreshing.');
    }
    const json = JSON.stringify(portable(settings.toObject()), null, 2);
    return i.editReply({ files: [new AttachmentBuilder(Buffer.from(json), { name: 'settings.json' })] });
  }
};
