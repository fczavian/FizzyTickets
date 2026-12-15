import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  guildId: String,
  channelId: String,
  actor: String,
  action: String,
  at: { type: Date, default: Date.now, expires: 30 * 86400 }
});
schema.index({ guildId: 1, at: -1 });
export const Audit = mongoose.model('Audit', schema);
