import { SlashCommandBuilder, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { GuildConfig } from '../../models/GuildConfig.js';
import { TicketPanel } from '../../models/TicketPanel.js';
import { isGuildAdmin } from '../../utils/permissionChecker.js';
import { buildPanel } from '../../interactions/selects/wizardSelects.js';

export default {
  data: new SlashCommandBuilder()
    .setName('panel')
    .setDescription('Manage support panels')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) =>
      s
        .setName('edit')
        .setDescription('Customize a deployed panel')
        .addStringOption((o) => o.setName('message').setDescription('Panel message ID').setRequired(true))
        .addStringOption((o) => o.setName('title').setDescription('Panel title').setMaxLength(100))
        .addStringOption((o) =>
          o.setName('description').setDescription('Panel description').setMaxLength(1000)
        )
        .addStringOption((o) =>
          o
            .setName('categories')
            .setDescription('Comma separated category IDs or * for all')
            .setMaxLength(1500)
        )
    )
    .addSubcommand((s) =>
      s
        .setName('refresh')
        .setDescription('refresh a deployed panel')
        .addStringOption((o) => o.setName('message').setDescription('Panel message ID').setRequired(true))
    )
    .addSubcommand((s) =>
      s
        .setName('remove')
        .setDescription('remove a deployed panel')
        .addStringOption((o) => o.setName('message').setDescription('Panel message ID').setRequired(true))
    )
    .addSubcommand((s) => s.setName('preview').setDescription('Preview current settings')),
  async execute(i) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    if (!(await isGuildAdmin(i.member))) return i.editReply('Administrator access required.');
    const guildId = i.guildId;
    const settings = await GuildConfig.findOne({ guildId }).lean();
    const action = i.options.getSubcommand();
    let record, channel;
    if (action !== 'preview') {
      record = await TicketPanel.findOne({ guildId, messageId: i.options.getString('message') });
      if (!record) return i.editReply('Unknown panel. Copy the panel message ID.');
      channel = await i.guild.channels.fetch(record.channelId);
    }
    if (action === 'remove') {
      try {
        await channel.messages.delete(record.messageId);
      } catch (error) {
        if (error.code !== 10008) throw error;
      }
      await record.deleteOne();
      return i.editReply('Panel removed.');
    }
    if (!settings?.categories?.length) return i.editReply('Add categories with /setup first.');
    if (record) {
      const overrides = record.overrides;
      if (action === 'edit') {
        const ids = i.options.getString('categories');
        if (ids)
          overrides.ids = ids.trim() === '*' ? undefined : [...new Set(ids.split(',').map((s) => s.trim()))];
        for (const field of ['title', 'description']) {
          const text = i.options.getString(field)?.trim();
          if (text) overrides[field] = text === '*' ? undefined : text;
        }
      }
      for (const field of ['title', 'description'])
        if (overrides[field]) settings.panelSettings[field] = overrides[field];
      if (overrides.ids?.length) {
        settings.categories = overrides.ids.map((id) => settings.categories.find((c) => c.id === id));
        if (settings.categories.some((c) => !c))
          return i.editReply('Unknown category. Check /category or use * to reset.');
      }
    }
    const { title, description, panelEmbed, components } = buildPanel(settings, i.guild);
    if (record) {
      await channel.messages.edit(record.messageId, { embeds: [panelEmbed], components });
      record.set({ title, description, categoryIds: settings.categories.map((c) => c.id) });
      await record.save();
      return i.editReply('Panel refreshed.');
    }
    for (const row of components) for (const button of row.components) button.setDisabled(true);
    return i.editReply({ embeds: [panelEmbed], components });
  }
};
