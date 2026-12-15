import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  _id: String,
  count: Number,
  expires: { type: Date, expires: 0 }
});
const Usage = mongoose.model('AiUsage', schema);

export function usageKey(guildId) {
  return guildId + ':' + new Date().toISOString().slice(0, 10);
}

export async function consume(guildId, limit) {
  if (!guildId) throw Error('Server required');
  const _id = usageKey(guildId);
  const usage = await Usage.findOneAndUpdate(
    { _id },
    {
      $inc: { count: 1 },
      $setOnInsert: { expires: new Date(Date.now() + 172800000) }
    },
    { new: true, upsert: true }
  );
  if (usage.count > limit) throw Error('Daily AI budget exhausted');
}
export async function countToday(guildId) {
  return (await Usage.findById(usageKey(guildId)))?.count || 0;
}
