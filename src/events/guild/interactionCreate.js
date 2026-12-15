import { handleTicketDropdown } from '../../interactions/selects/ticketDropdown.js';
import { handleTicketCreateModal } from '../../interactions/modals/ticketCreateModal.js';
import { handleTicketCloseModal } from '../../interactions/modals/ticketCloseModal.js';
import {
  handleTicketCloseButton,
  handleTicketCloseConfirm,
  handleTicketCloseCancel,
  handleTicketCloseReasonPrompt
} from '../../interactions/buttons/ticketClose.js';
import {
  handleCloseRequestAccept,
  handleCloseRequestDecline
} from '../../interactions/buttons/ticketCloseRequest.js';
import {
  handleTicketClaimButton,
  handleTicketUnclaimButton
} from '../../interactions/buttons/ticketClaim.js';
import {
  handleTicketPriorityButton,
  handleTicketSetPriority
} from '../../interactions/buttons/ticketPriority.js';
import {
  handleTicketManageUsersButton,
  handleTicketAddUserSelect,
  handleTicketRemoveUserSelect
} from '../../interactions/buttons/ticketManageUsers.js';
import { handleTicketReopenButton } from '../../interactions/buttons/ticketReopen.js';
import { handleTicketDeleteButton } from '../../interactions/buttons/ticketDelete.js';
import { handleTicketTranscriptButton } from '../../interactions/buttons/ticketTranscript.js';
import { handleWizardButton } from '../../interactions/buttons/wizardButtons.js';
import { handleWizardModal } from '../../interactions/modals/wizardModals.js';
import { handleSnippetModal } from '../../interactions/modals/snippetModals.js';
import { handleAiModal } from '../../interactions/modals/aiModals.js';
import { aiService } from '../../services/aiService.js';
import { handleWizardSelect } from '../../interactions/selects/wizardSelects.js';
import { Events, MessageFlags } from 'discord.js';
import { embeds } from '../../utils/embedBuilder.js';
import { logger } from '../../utils/logger.js';
import { rateLimiter } from '../../utils/rateLimiter.js';

import { config } from '../../config/config.js';
import { Audit } from '../../models/Audit.js';
import { Ticket } from '../../models/Ticket.js';
import { canManageTicket, isGuildAdmin } from '../../utils/permissionChecker.js';

export default {
  name: Events.InteractionCreate,
  async execute(interaction) {
    try {
      if (!interaction.inGuild()) {
        if (interaction.isAutocomplete()) return interaction.respond([]);
        if (interaction.isRepliable())
          return interaction.reply({ content: 'Use this in a server.', flags: MessageFlags.Ephemeral });
        return;
      }
      const id = interaction.customId || '';
      if (interaction.isButton() && /^rate_[1-5]$/.test(id) && config.features.ratings.enabled) {
        const result = await Ticket.updateOne(
          {
            guildId: interaction.guildId,
            channelId: interaction.channelId,
            status: 'CLOSED',
            userId: interaction.user.id,
            closureMessageId: interaction.message.id,
            rating: null,
            closedAt: { $gt: new Date(Date.now() - config.features.ratings.hours * 3600000) }
          },
          { rating: Number(id.at(-1)), ratedAt: new Date() }
        );
        return interaction.reply({
          content: result.modifiedCount
            ? 'Thank you for rating your support!'
            : 'Only the owner can rate a recent closure once.',
          flags: MessageFlags.Ephemeral
        });
      }
      const deny = () =>
        interaction.reply({
          content: 'Action unavailable. Check your access and use current controls.',
          flags: MessageFlags.Ephemeral
        });
      if (id.startsWith('wizard_') && !(await isGuildAdmin(interaction.member))) return deny();
      if (/^ticket_(?!panel_|open_btn_|modal_)/.test(id)) {
        if (!id.endsWith('_' + interaction.channelId)) return deny();
        const ticket = await Ticket.findOne({
          channelId: interaction.channelId,
          guildId: interaction.guildId
        }).lean();
        if (!ticket) return deny();
        if (ticket.status === 'CLOSED' && !/^ticket_(delete|reopen|transcript_btn)_/.test(id)) return deny();
        if (
          /^ticket_(close_|members_|add_user_|remove_user_|transcript_btn_)/.test(id) &&
          ticket.userId !== interaction.user.id &&
          !(await canManageTicket(interaction.member, ticket))
        )
          return deny();
      }
      if (!interaction.isAutocomplete() && config.features.audit.enabled) {
        const command = interaction.commandName;
        const action = command
          ? [
              command,
              interaction.options.getSubcommandGroup?.(false),
              interaction.options.getSubcommand?.(false)
            ]
              .filter(Boolean)
              .join(' ')
          : id.replace(/_[0-9]{10,}$/, '');
        void Audit.create({
          guildId: interaction.guildId,
          channelId: interaction.channelId,
          actor: interaction.user.id,
          action
        }).catch((error) => logger.error('Audit write failed', error));
      }
      // 0. Autocomplete (bypass button/select spam debounce)
      if (interaction.isAutocomplete()) {
        const command = interaction.client.commands.get(interaction.commandName);
        if (!command || typeof command.autocomplete !== 'function') {
          return await interaction.respond([]).catch(() => {});
        }

        try {
          await command.autocomplete(interaction);
        } catch (error) {
          logger.error(`Error handling autocomplete for /${interaction.commandName}:`, error);
          if (!interaction.responded) {
            await interaction.respond([]).catch(() => {});
          }
        }
        return;
      }

      // Anti-spam debounce protection for buttons and select menus
      if (interaction.isButton() && ['erase', 'keep'].includes(interaction.customId)) return;
      if (
        (interaction.isButton() || interaction.isStringSelectMenu()) &&
        !interaction.customId.startsWith('wizard_')
      ) {
        if (rateLimiter.isSpamming(interaction.guildId + ':' + interaction.user.id, 800)) {
          return await interaction
            .reply({
              embeds: [embeds.error('Slow Down', 'You are clicking buttons too fast. Please wait a moment.')],
              flags: [MessageFlags.Ephemeral]
            })
            .catch(() => {});
        }
      }

      // 1. Slash Commands
      if (interaction.isChatInputCommand()) {
        if (rateLimiter.isSpamming('slash:' + interaction.guildId + ':' + interaction.user.id, 600))
          return deny();
        const command = interaction.client.commands.get(interaction.commandName);
        if (!command) {
          logger.warn(`No command matching ${interaction.commandName} was found.`);
          return;
        }

        try {
          await command.execute(interaction);
        } catch (error) {
          logger.error(`Error executing slash command /${interaction.commandName}:`, error);
          const errorEmbed = embeds.error('Command Error', 'An error occurred while executing this command.');
          if (interaction.replied || interaction.deferred) {
            await interaction
              .followUp({ embeds: [errorEmbed], flags: [MessageFlags.Ephemeral] })
              .catch(() => {});
          } else {
            await interaction
              .reply({ embeds: [errorEmbed], flags: [MessageFlags.Ephemeral] })
              .catch(() => {});
          }
        }
        return;
      }

      // 2. Select Menus
      if (
        interaction.isStringSelectMenu() ||
        interaction.isRoleSelectMenu() ||
        interaction.isChannelSelectMenu() ||
        interaction.isUserSelectMenu()
      ) {
        const customId = interaction.customId;

        // Setup Wizard Select Menus
        if (customId.startsWith('wizard_')) {
          return await handleWizardSelect(interaction);
        }

        if (customId === 'ticket_panel_dropdown') {
          return await handleTicketDropdown(interaction);
        }

        if (customId.startsWith('ticket_set_priority_')) {
          return await handleTicketSetPriority(interaction);
        }

        if (customId.startsWith('ticket_add_user_')) {
          return await handleTicketAddUserSelect(interaction);
        }

        if (customId.startsWith('ticket_remove_user_')) {
          return await handleTicketRemoveUserSelect(interaction);
        }
      }

      // 3. Modals
      if (interaction.isModalSubmit()) {
        const customId = interaction.customId;

        // Setup Wizard Modals
        if (customId.startsWith('wizard_')) {
          return await handleWizardModal(interaction);
        }

        if (customId.startsWith('snippet_modal_')) {
          return await handleSnippetModal(interaction);
        }

        if (customId === 'ai_system_prompt_modal') {
          return await handleAiModal(interaction);
        }

        if (customId.startsWith('ticket_modal_')) {
          return await handleTicketCreateModal(interaction);
        }

        if (customId.startsWith('ticket_close_modal_')) {
          return await handleTicketCloseModal(interaction);
        }
      }

      // 4. Buttons
      if (interaction.isButton()) {
        const customId = interaction.customId;

        // Setup Wizard Buttons
        if (customId.startsWith('wizard_')) {
          return await handleWizardButton(interaction);
        }

        // Panel Ticket Open Button (Buttons mode)
        if (customId.startsWith('ticket_open_btn_')) {
          return await handleTicketDropdown(interaction, customId.slice('ticket_open_btn_'.length));
        }

        // Close Request flow
        if (customId.startsWith('ticket_closereq_accept_')) {
          return await handleCloseRequestAccept(interaction);
        }
        if (customId.startsWith('ticket_closereq_decline_')) {
          return await handleCloseRequestDecline(interaction);
        }

        // FizzyAI manual escalate button
        if (customId.startsWith('ticket_ai_escalate_')) {
          return await aiService.handleManualEscalateButton(interaction);
        }

        // Close flow
        if (customId.startsWith('ticket_close_confirm_')) {
          return await handleTicketCloseConfirm(interaction);
        }
        if (customId.startsWith('ticket_close_cancel_')) {
          return await handleTicketCloseCancel(interaction);
        }
        if (customId.startsWith('ticket_close_reason_')) {
          return await handleTicketCloseReasonPrompt(interaction);
        }
        if (customId.startsWith('ticket_close_')) {
          return await handleTicketCloseButton(interaction);
        }

        // Claim flow
        if (customId.startsWith('ticket_claim_')) {
          return await handleTicketClaimButton(interaction);
        }
        if (customId.startsWith('ticket_unclaim_')) {
          return await handleTicketUnclaimButton(interaction);
        }

        // Priority flow
        if (customId.startsWith('ticket_priority_btn_')) {
          return await handleTicketPriorityButton(interaction);
        }

        // Member management flow
        if (customId.startsWith('ticket_members_btn_')) {
          return await handleTicketManageUsersButton(interaction);
        }

        // Reopen flow
        if (customId.startsWith('ticket_reopen_')) {
          return await handleTicketReopenButton(interaction);
        }

        // Delete flow
        if (customId.startsWith('ticket_delete_')) {
          return await handleTicketDeleteButton(interaction);
        }

        // Transcript flow
        if (customId.startsWith('ticket_transcript_btn_')) {
          return await handleTicketTranscriptButton(interaction);
        }
      }
    } catch (err) {
      logger.error('Unhandled interaction error:', err);
      if (interaction.isRepliable()) {
        const reply = interaction.deferred || interaction.replied ? 'followUp' : 'reply';
        await interaction[reply]({
          content: 'This action failed. Check ticket state before retrying.',
          flags: MessageFlags.Ephemeral
        }).catch(() => {});
      }
    }
  }
};
