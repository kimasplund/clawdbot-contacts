/**
 * Platform Adapters Exports
 */

export {
  BaseAdapter,
  AdapterRegistry,
  parseEmailAddress,
  parseFullName,
  normalizePhone,
  type PlatformAdapter,
  type ExtractOptions,
  type InteractionOptions,
} from './base.js';

export {
  EmailAdapter,
  extractContactFromEmail,
  extractContactsFromEmails,
} from './email.js';

// Future platform adapters (stubs)
export {
  WhatsAppAdapter,
  createWhatsAppAdapter,
} from './whatsapp.js';

export {
  DiscordAdapter,
  createDiscordAdapter,
} from './discord.js';

export {
  SlackAdapter,
  createSlackAdapter,
} from './slack.js';
