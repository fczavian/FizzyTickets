import mongoose from 'mongoose';

const TicketSchema = new mongoose.Schema(
  {
    guildId: {
      type: String,
      required: true,
      index: true
    },
    channelId: {
      type: String,
      required: true,
      unique: true,
      index: true
    },
    ticketNumber: {
      type: Number,
      required: true
    },
    categoryId: {
      type: String,
      required: true
    },
    userId: {
      type: String,
      required: true,
      index: true
    },
    timeline: [{ action: String, at: Date, actor: String }],
    firstStaffAt: Date,
    lastStaffAt: Date,
    lastCustomerAt: Date,
    remindAt: Date,
    remindBy: String,
    feedback: String,
    rating: Number,
    ratedAt: Date,
    unclaimedReminderAt: Date,
    staffReminderAt: Date,
    slaAlertAt: Date,
    related: [String],
    workflow: { type: String, default: 'Open' },
    notes: [{ author: String, text: String, at: Date }],
    addedUsers: {
      type: [String],
      default: []
    },
    claimedBy: {
      type: String,
      default: null
    },
    status: {
      type: String,
      enum: ['OPEN', 'CLAIMED', 'CLOSING', 'CLOSED', 'REOPENED'],
      default: 'OPEN',
      index: true
    },
    priority: {
      type: String,
      enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'],
      default: 'MEDIUM'
    },
    subject: {
      type: String,
      default: 'No subject provided'
    },
    description: {
      type: String,
      default: 'No description provided'
    },
    answers: {
      type: [
        {
          question: { type: String, required: true },
          answer: { type: String, default: '' }
        }
      ],
      default: []
    },
    welcomeMessageId: {
      type: String,
      default: null
    },
    lastActivityAt: {
      type: Date,
      default: Date.now,
      index: true
    },
    inactivityWarningSent: {
      type: Boolean,
      default: false
    },
    closeRequestedAt: {
      type: Date,
      default: null,
      index: true
    },
    closeRequestedBy: {
      type: String,
      default: null
    },
    closeRequestReason: {
      type: String,
      default: null
    },
    closeRequestMessageId: {
      type: String,
      default: null
    },
    closeRequestAutoCloseAt: {
      type: Date,
      default: null,
      index: true
    },
    closureMessageId: String,
    deletedAt: Date,
    closedAt: {
      type: Date,
      default: null
    },
    closedBy: {
      type: String,
      default: null
    },
    closeReason: {
      type: String,
      default: null
    },
    reopenedAt: {
      type: Date,
      default: null
    },
    reopenedBy: {
      type: String,
      default: null
    },
    transcriptUrl: {
      type: String,
      default: null
    },
    aiIntakeActive: {
      type: Boolean,
      default: false
    },
    aiEscalated: {
      type: Boolean,
      default: false,
      index: true
    },
    aiEscalatedAt: {
      type: Date,
      default: null
    },
    aiEscalatedBy: {
      type: String,
      default: null
    },
    aiEscalationSummary: {
      type: String,
      default: null
    },
    aiTurnCount: {
      type: Number,
      default: 0
    },
    aiLastPromptMessageId: {
      type: String,
      default: null
    }
  },
  {
    timestamps: true
  }
);

TicketSchema.index({ guildId: 1, userId: 1, status: 1 });

TicketSchema.index({ status: 1, workflow: 1, lastActivityAt: 1 });
TicketSchema.index({ remindAt: 1 }, { sparse: true });
TicketSchema.index({ guildId: 1, createdAt: -1 });
TicketSchema.index({ status: 1, priority: 1, firstStaffAt: 1, createdAt: 1 });

TicketSchema.pre('save', function () {
  const fields = ['status', 'categoryId', 'priority', 'claimedBy', 'addedUsers', 'workflow', 'aiEscalated'];
  const changes = fields.filter((key) => this.isModified(key));
  if (this.isNew || changes.length) {
    this.timeline.push({
      action: this.isNew
        ? 'Created'
        : changes
            .map((k) => k + '=' + this.get(k))
            .join(', ')
            .slice(0, 200),
      at: new Date()
    });
    if (this.timeline.length > 100) this.timeline.splice(0, this.timeline.length - 100);
  }
});
TicketSchema.pre(['findOneAndUpdate', 'updateOne'], function () {
  const update = this.getUpdate();
  const fields = update.$set || {};
  const action = ['status', 'workflow', 'claimedBy']
    .filter((key) => key in fields || key in update)
    .map((key) => key + '=' + (fields[key] ?? update[key] ?? 'none'))
    .join(', ');
  if (action) {
    update.$push ||= {};
    update.$push.timeline = { $each: [{ action, at: new Date() }], $slice: -100 };
  }
});

export const Ticket = mongoose.model('Ticket', TicketSchema);
