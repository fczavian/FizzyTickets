import { SlashCommandBuilder, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { GuildConfig } from '../../models/GuildConfig.js';
import { isGuildAdmin } from '../../utils/permissionChecker.js';

export default {
  data: new SlashCommandBuilder()
    .setName('category')
    .setDescription('Adjust a support category')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addIntegerOption((o) =>
      o
        .setName('limit')
        .setDescription('Maximum simultaneous tickets per user, 0 disables')
        .setMinValue(0)
        .setMaxValue(20)
    )
    .addIntegerOption((o) =>
      o.setName('cooldown').setDescription('Additional cooldown in seconds').setMinValue(0).setMaxValue(3600)
    )
    .addStringOption((o) => o.setName('greeting').setDescription('Welcome message').setMaxLength(250))
    .addStringOption((o) =>
      o
        .setName('priority')
        .setDescription('Initial priority')
        .addChoices(...['LOW', 'MEDIUM', 'HIGH', 'URGENT'].map((name) => ({ name, value: name })))
    )
    .addStringOption((o) =>
      o
        .setName('format')
        .setDescription('Channel format with {counter}, {username} or {category}')
        .setMaxLength(60)
    )
    .addBooleanOption((o) => o.setName('ai').setDescription('Permit intake when this server has opted in'))
    .addIntegerOption((o) =>
      o.setName('position').setDescription('Move this category to a position').setMinValue(1).setMaxValue(25)
    )
    .addStringOption((o) => o.setName('id').setDescription('Category ID, omit to list').setMaxLength(60)),
  async execute(i) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    if (!(await isGuildAdmin(i.member))) return i.editReply('Administrator access required.');
    const guild = await GuildConfig.findOne({ guildId: i.guildId });
    if (!guild?.categories.length) return i.editReply('Create categories with /setup first.');
    const id = i.options.getString('id');
    if (!id)
      return i.editReply(
        guild.categories
          .map((c) => c.id)
          .join('\n')
          .slice(0, 1900)
      );
    const category = guild.categories.find((c) => c.id === id);
    if (!category) return i.editReply('Unknown category.');
    const position = i.options.getInteger('position');
    if (position) {
      if (i.options.data.length > 2) return i.editReply('Reorder separately from edits.');
      const sorted = guild.categories.filter((c) => c.id !== id);
      sorted.splice(position - 1, 0, category);
      guild.categories = sorted;
      await guild.save();
      return i.editReply('Order saved. Refresh the panel.');
    }
    const values = {};
    for (const option of i.options.data) {
      if (option.name === 'id') continue;
      const value = typeof option.value === 'string' ? option.value.trim() : option.value;
      if (value === '') return i.editReply('Enter a nonempty value.');
      if (option.name === 'format' && !value.includes('{counter}')) return i.editReply('Include {counter}.');
      const field = { priority: 'defaultPriority', format: 'namingFormat' }[option.name] || option.name;
      values['categories.$.' + field] = value;
    }
    if (!Object.keys(values).length) return i.editReply('Choose at least one setting.');
    const result = await GuildConfig.updateOne(
      { _id: guild._id, 'categories.id': id },
      { $set: values },
      { runValidators: true }
    );
    return i.editReply(
      result.matchedCount ? 'Category saved. Refresh deployed panels if needed.' : 'Category removed.'
    );
  }
};
