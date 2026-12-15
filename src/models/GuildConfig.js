import mongoose from 'mongoose';

const QuestionSchema = new mongoose.Schema(
  {
    label: {
      type: String,
      required: true,
      trim: true,
      maxlength: 45
    },
    placeholder: {
      type: String,
      default: '',
      trim: true,
      maxlength: 100
    },
    style: {
      type: String,
      enum: ['SHORT', 'PARAGRAPH'],
      default: 'SHORT'
    },
    required: {
      type: Boolean,
      default: true
    }
  },
  { _id: false }
);

const CategorySchema = new mongoose.Schema(
  {
    ai: Boolean,
    greeting: String,
    cooldown: Number,
    limit: Number,
    id: {
      type: String,
      required: true,
      trim: true,
      lowercase: true
    },
    label: {
      type: String,
      required: true,
      trim: true,
      maxlength: 45
    },
    description: {
      type: String,
      default: '',
      trim: true,
      maxlength: 100
    },
    emoji: {
      type: String,
      default: '🎫',
      trim: true
    },
    channelCategoryId: {
      type: String,
      default: null
    },
    supportRoleIds: {
      type: [String],
      default: []
    },
    namingFormat: {
      type: String,
      default: 'ticket-{counter}'
    },
    defaultPriority: {
      type: String,
      enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'],
      default: 'MEDIUM'
    },
    modalTitle: {
      type: String,
      default: 'Open Ticket'
    },
    questions: {
      type: [QuestionSchema],
      default: []
    },
    modalSubjectLabel: {
      type: String,
      default: 'Brief Subject'
    },
    modalDescriptionLabel: {
      type: String,
      default: 'Detailed Description'
    }
  },
  { _id: false }
);

const SnippetSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 32
    },
    title: {
      type: String,
      default: '',
      trim: true,
      maxlength: 100
    },
    content: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1900
    },
    asEmbed: {
      type: Boolean,
      default: false
    },
    createdBy: {
      type: String,
      default: null
    },
    updatedAt: {
      type: Date,
      default: Date.now
    }
  },
  { _id: false }
);

const GuildConfigSchema = new mongoose.Schema(
  {
    guildId: {
      type: String,
      required: true,
      unique: true,
      index: true
    },
    ticketCounter: {
      type: Number,
      default: 0
    },
    logChannelId: {
      type: String,
      default: null
    },
    transcriptsChannelId: {
      type: String,
      default: null
    },
    supportRoleIds: {
      type: [String],
      default: []
    },
    adminRoleIds: {
      type: [String],
      default: []
    },
    ticketLimit: {
      type: Number,
      default: 3
    },
    mentionStaff: {
      type: Boolean,
      default: true
    },
    panelSettings: {
      title: {
        type: String,
        default: 'Support Ticket Center'
      },
      description: {
        type: String,
        default: 'Need assistance? Select an option or click a button below to create a support ticket.'
      },
      color: {
        type: String,
        default: '#5865F2'
      },
      mode: {
        type: String,
        enum: ['BUTTONS', 'DROPDOWN'],
        default: 'BUTTONS'
      }
    },
    categories: {
      type: [CategorySchema],
      default: []
    },
    snippets: {
      type: [SnippetSchema],
      default: []
    },
    escalationRole: String,
    knowledge: [{ text: String }],
    aiSettings: {
      consent: { type: Boolean, default: false },
      enabled: {
        type: Boolean,
        default: true
      },
      systemPrompt: {
        type: String,
        default: '',
        trim: true,
        maxlength: 6000
      },
      updatedBy: {
        type: String,
        default: null
      },
      updatedAt: {
        type: Date,
        default: null
      }
    }
  },
  {
    timestamps: true
  }
);

export const GuildConfig = mongoose.model('GuildConfig', GuildConfigSchema);
