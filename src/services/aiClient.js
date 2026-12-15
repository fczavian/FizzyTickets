import { logger } from '../utils/logger.js';
import { Ticket } from '../models/Ticket.js';
import { GuildConfig } from '../models/GuildConfig.js';
import { config } from '../config/config.js';
import { consume } from '../models/AiUsage.js';

export async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  return fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
}

export const aiClient = {
  isConfigured() {
    return Boolean(
      config.features.ai.enabled &&
      config.ai.baseUrl &&
      config.ai.apiKey &&
      !config.ai.apiKey.startsWith('YOUR_')
    );
  },

  async checkHealth() {
    if (!config.ai.baseUrl) {
      return { ok: false, error: 'AI baseUrl is not configured.' };
    }

    const rootUrl = config.ai.baseUrl.replace(/\/v1$/, '');
    const start = Date.now();

    try {
      const healthRes = await fetchWithTimeout(`${rootUrl}/health`, {}, 5000);
      const modelsRes = await fetchWithTimeout(
        `${config.ai.baseUrl}/models`,
        {
          headers: config.ai.apiKey ? { Authorization: `Bearer ${config.ai.apiKey}` } : {}
        },
        5000
      );

      const latencyMs = Date.now() - start;
      let models = [];
      if (modelsRes.ok) {
        const json = await modelsRes.json().catch(() => null);
        models = Array.isArray(json?.data) ? json.data.map((m) => m.id) : [];
      }

      return {
        ok: healthRes.ok && modelsRes.ok,
        healthStatus: healthRes.status,
        modelsStatus: modelsRes.status,
        latencyMs,
        models
      };
    } catch (error) {
      return {
        ok: false,
        error: error.name === 'AbortError' ? 'Connection timed out after 5s' : error.message
      };
    }
  },

  async requestChatCompletion(ticket, messages, timeoutMs = config.features.ai.timeoutMs || 25000) {
    if (!this.isConfigured()) {
      throw new Error('FizzyAI is not configured.');
    }

    const endpoint = `${config.ai.baseUrl}/chat/completions`;
    const callApi = async (payloadMessages) => {
      const permitted = await GuildConfig.exists({
        guildId: ticket.guildId,
        'aiSettings.consent': true,
        categories: { $elemMatch: { id: ticket.categoryId, ai: { $ne: false } } }
      });
      if (
        !permitted ||
        !(await Ticket.exists({
          _id: ticket._id,
          categoryId: ticket.categoryId,
          status: { $in: ['OPEN', 'CLAIMED', 'REOPENED'] }
        }))
      )
        throw Error('Ticket changed or AI disabled for this category');
      await consume(ticket.guildId, config.features.ai.dailyLimit);
      const res = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.ai.apiKey}`
          },
          body: JSON.stringify({
            model: config.ai.model || 'fizzy-ai',
            messages: payloadMessages,
            temperature: 0.3
          })
        },
        timeoutMs
      );

      if (!res.ok) {
        await res.body?.cancel();
        const error = new Error(`FizzyAI HTTP ${res.status}`);
        error.status = res.status;
        throw error;
      }

      const data = await res.json();
      const content = data?.choices?.[0]?.message?.content;
      if (!content) {
        throw new Error('FizzyAI returned an empty completion.');
      }
      return content;
    };

    try {
      return await callApi(messages);
    } catch (error) {
      // If multimodal image_url caused a 4xx, retry once with text-only fallback
      const hasMultimodal = messages.some((m) => Array.isArray(m.content));
      if (hasMultimodal && [400, 415, 422].includes(error.status)) {
        logger.warn(`FizzyAI rejected multimodal payload (${error.message}); retrying text-only.`);
        const textOnlyMessages = messages.map((m) => {
          if (!Array.isArray(m.content)) return m;
          const textPart = m.content
            .filter((p) => p.type === 'text')
            .map((p) => p.text)
            .join('\n');
          return {
            ...m,
            content: `${textPart}\n[Note: User uploaded an image attachment that could not be processed directly]`
          };
        });
        return await callApi(textOnlyMessages);
      }
      throw error;
    }
  }
};
