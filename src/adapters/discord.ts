/**
 * Discord Platform Adapter (Stub)
 *
 * Future implementation for extracting contacts from Discord.
 * Requires Discord.js or similar client library.
 */

import {
  BaseAdapter,
  type ExtractOptions,
  type InteractionOptions,
} from './base.js';
import type {
  PlatformContact,
  Interaction,
} from '../types/index.js';

// ============================================================================
// Discord Types (placeholder)
// ============================================================================

interface DiscordUser {
  id: string;
  username: string;
  discriminator: string;
  globalName?: string;
  avatar?: string;
  bot?: boolean;
}

// DiscordMessage interface for future message history implementation
// interface DiscordMessage {
//   id: string;
//   author: DiscordUser;
//   content: string;
//   timestamp: string;
//   channelId: string;
//   guildId?: string;
// }

interface DiscordGuildMember {
  user: DiscordUser;
  nick?: string;
  roles: string[];
  joinedAt: string;
}

// Placeholder for Discord client interface
interface DiscordClientLike {
  user: DiscordUser | null;
  users: {
    fetch(id: string): Promise<DiscordUser>;
    cache: Map<string, DiscordUser>;
  };
  guilds: {
    cache: Map<string, { members: { fetch(): Promise<Map<string, DiscordGuildMember>> } }>;
  };
  isReady(): boolean;
}

// ============================================================================
// Discord Adapter
// ============================================================================

export class DiscordAdapter extends BaseAdapter {
  readonly platform = 'discord';
  readonly name = 'Discord';

  private client: DiscordClientLike | null = null;
  private guildIds: string[] = [];

  constructor() {
    super();
  }

  /**
   * Set the Discord client instance
   */
  setClient(client: DiscordClientLike, guildIds?: string[]): void {
    this.client = client;
    this.guildIds = guildIds ?? [];
  }

  async connect(): Promise<void> {
    if (!this.client) {
      throw new Error('DiscordAdapter requires client instance. Call setClient() first.');
    }

    if (!this.client.isReady()) {
      throw new Error('Discord client is not ready. Ensure bot is logged in.');
    }

    this.connected = true;
    this.initSyncStatus();
    this.updateSyncStatus({ status: 'idle' });
  }

  async disconnect(): Promise<void> {
    this.connected = false;
    this.updateSyncStatus({ status: 'disabled' });
  }

  /**
   * Extract contacts from Discord guilds
   */
  async extractContacts(_options?: ExtractOptions): Promise<PlatformContact[]> {
    if (!this.client) {
      throw new Error('DiscordAdapter not connected');
    }

    this.updateSyncStatus({ status: 'syncing' });

    try {
      const contacts: PlatformContact[] = [];
      const seenUserIds = new Set<string>();

      // Extract from specified guilds or all cached guilds
      const guildIds = this.guildIds.length > 0
        ? this.guildIds
        : Array.from(this.client.guilds.cache.keys());

      for (const guildId of guildIds) {
        const guild = this.client.guilds.cache.get(guildId);
        if (!guild) continue;

        const members = await guild.members.fetch();

        for (const [, member] of members) {
          // Skip bots and already seen users
          if (member.user.bot) continue;
          if (seenUserIds.has(member.user.id)) continue;

          seenUserIds.add(member.user.id);
          contacts.push(this.convertMember(member, guildId));
        }
      }

      this.updateSyncStatus({
        status: 'idle',
        lastSync: new Date(),
        contactsImported: contacts.length,
      });

      return contacts;
    } catch (error) {
      this.addSyncError('EXTRACT_FAILED', error instanceof Error ? error.message : 'Unknown error');
      this.updateSyncStatus({ status: 'error' });
      throw error;
    }
  }

  /**
   * Extract interactions (not implemented - requires message history access)
   */
  async extractInteractions(_contactId: string, _options?: InteractionOptions): Promise<Interaction[]> {
    // Discord message history requires specific permissions and is complex
    // This would need channel-by-channel fetching with rate limiting
    return [];
  }

  /**
   * Incremental sync
   */
  async syncIncremental(): Promise<number> {
    const contacts = await this.extractContacts();
    return contacts.length;
  }

  /**
   * Full sync
   */
  async syncFull(): Promise<number> {
    const contacts = await this.extractContacts();
    return contacts.length;
  }

  /**
   * Convert Discord guild member to platform contact
   */
  private convertMember(member: DiscordGuildMember, guildId: string): PlatformContact {
    const user = member.user;

    // Use global name, nick, or username as display name
    const displayName = user.globalName ?? member.nick ?? user.username;

    // Discord username format: username#discriminator (legacy) or just username
    const fullUsername = user.discriminator !== '0'
      ? `${user.username}#${user.discriminator}`
      : user.username;

    return {
      platformId: user.id,
      platform: 'discord',
      rawData: { user, member, guildId },
      extractedContact: {
        kind: 'individual',
        displayName,
        nickname: member.nick ?? user.globalName,
        avatarUrl: user.avatar
          ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png`
          : undefined,
        identifiers: [{
          type: 'discord',
          value: fullUsername,
          normalized: user.id, // Use snowflake ID as normalized value
          isPrimary: true,
          verified: true, // Discord accounts are verified
          source: 'discord',
          confidence: 1.0,
          metadata: {
            guildId,
            roles: member.roles,
            joinedAt: member.joinedAt,
          },
        }],
        tags: this.extractTagsFromRoles(member.roles),
        source: 'discord',
        confidence: 0.85,
      },
      extractedAt: new Date(),
    };
  }

  /**
   * Convert Discord role names to tags
   */
  private extractTagsFromRoles(roleIds: string[]): string[] {
    // In a real implementation, we'd resolve role IDs to names
    // For now, just return role IDs as tags
    return roleIds.map(id => `discord:role:${id}`);
  }
}

// ============================================================================
// Factory Function
// ============================================================================

/**
 * Create a Discord adapter (requires client setup)
 */
export function createDiscordAdapter(): DiscordAdapter {
  return new DiscordAdapter();
}
