/**
 * Slack Platform Adapter (Stub)
 *
 * Future implementation for extracting contacts from Slack workspaces.
 * Requires Slack Web API client (@slack/web-api).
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
// Slack Types (placeholder)
// ============================================================================

interface SlackUser {
  id: string;
  team_id: string;
  name: string;
  real_name?: string;
  profile: {
    display_name?: string;
    email?: string;
    phone?: string;
    title?: string;
    image_72?: string;
    image_192?: string;
    first_name?: string;
    last_name?: string;
  };
  is_bot: boolean;
  is_app_user: boolean;
  deleted: boolean;
  tz?: string;
  tz_label?: string;
}

interface SlackMessage {
  type: string;
  user: string;
  text: string;
  ts: string;
  channel: string;
  thread_ts?: string;
}

// Placeholder for Slack Web API client interface
interface SlackWebClientLike {
  users: {
    list(options?: { limit?: number; cursor?: string }): Promise<{
      members: SlackUser[];
      response_metadata?: { next_cursor?: string };
    }>;
    info(options: { user: string }): Promise<{ user: SlackUser }>;
  };
  conversations: {
    history(options: { channel: string; limit?: number }): Promise<{
      messages: SlackMessage[];
    }>;
  };
  team: {
    info(): Promise<{ team: { id: string; name: string; domain: string } }>;
  };
}

// ============================================================================
// Slack Adapter
// ============================================================================

export class SlackAdapter extends BaseAdapter {
  readonly platform = 'slack';
  readonly name = 'Slack';

  private client: SlackWebClientLike | null = null;
  private workspaceName: string | null = null;

  constructor() {
    super();
  }

  /**
   * Set the Slack Web API client instance
   */
  setClient(client: SlackWebClientLike): void {
    this.client = client;
  }

  async connect(): Promise<void> {
    if (!this.client) {
      throw new Error('SlackAdapter requires client instance. Call setClient() first.');
    }

    try {
      // Fetch workspace info to verify connection
      const teamInfo = await this.client.team.info();
      this.workspaceName = teamInfo.team.name;

      this.connected = true;
      this.initSyncStatus();
      this.updateSyncStatus({ status: 'idle' });
    } catch (error) {
      throw new Error(`Failed to connect to Slack: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  async disconnect(): Promise<void> {
    this.connected = false;
    this.workspaceName = null;
    this.updateSyncStatus({ status: 'disabled' });
  }

  /**
   * Extract contacts from Slack workspace
   */
  async extractContacts(options?: ExtractOptions): Promise<PlatformContact[]> {
    if (!this.client) {
      throw new Error('SlackAdapter not connected');
    }

    this.updateSyncStatus({ status: 'syncing' });

    try {
      const contacts: PlatformContact[] = [];
      let cursor: string | undefined;
      const limit = options?.limit ?? 1000;
      let fetched = 0;

      // Paginate through all users
      do {
        const response = await this.client.users.list({
          limit: Math.min(200, limit - fetched),
          cursor,
        });

        for (const user of response.members) {
          // Skip bots, app users, and deleted users
          if (user.is_bot || user.is_app_user || user.deleted) continue;

          contacts.push(this.convertUser(user));
          fetched++;

          if (fetched >= limit) break;
        }

        cursor = response.response_metadata?.next_cursor;
      } while (cursor && fetched < limit);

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
   * Extract interactions from DM channel
   */
  async extractInteractions(_contactId: string, _options?: InteractionOptions): Promise<Interaction[]> {
    if (!this.client) {
      throw new Error('SlackAdapter not connected');
    }

    // In a real implementation, we'd need to:
    // 1. Find or open a DM channel with the user
    // 2. Fetch message history from that channel
    // This requires conversations:history and im:history scopes

    // Placeholder - would need channel ID mapping
    return [];
  }

  /**
   * Incremental sync
   */
  async syncIncremental(): Promise<number> {
    const contacts = await this.extractContacts({ limit: 200 });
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
   * Convert Slack user to platform contact
   */
  private convertUser(user: SlackUser): PlatformContact {
    const profile = user.profile;

    // Build display name from available fields
    const displayName = profile.display_name
      || user.real_name
      || `${profile.first_name ?? ''} ${profile.last_name ?? ''}`.trim()
      || user.name;

    // Build identifiers
    const identifiers: PlatformContact['extractedContact']['identifiers'] = [
      {
        type: 'slack',
        value: user.name, // Slack handle
        normalized: user.id, // Use Slack user ID as normalized
        isPrimary: true,
        verified: true,
        source: 'slack',
        confidence: 1.0,
        metadata: {
          teamId: user.team_id,
          workspaceName: this.workspaceName,
        },
      },
    ];

    // Add email if available
    if (profile.email) {
      identifiers.push({
        type: 'email',
        value: profile.email,
        normalized: profile.email.toLowerCase(),
        isPrimary: false,
        verified: true, // Slack verifies emails
        source: 'slack',
        confidence: 1.0,
      });
    }

    // Add phone if available
    if (profile.phone) {
      identifiers.push({
        type: 'phone',
        value: profile.phone,
        normalized: this.normalizePhone(profile.phone),
        isPrimary: false,
        verified: false,
        source: 'slack',
        confidence: 0.8,
      });
    }

    return {
      platformId: user.id,
      platform: 'slack',
      rawData: user as unknown as Record<string, unknown>,
      extractedContact: {
        kind: 'individual',
        displayName,
        givenName: profile.first_name,
        familyName: profile.last_name,
        avatarUrl: profile.image_192 ?? profile.image_72,
        jobTitle: profile.title,
        organization: this.workspaceName ?? undefined,
        identifiers,
        source: 'slack',
        confidence: 0.9,
      },
      extractedAt: new Date(),
    };
  }

  /**
   * Normalize phone number
   */
  private normalizePhone(phone: string): string {
    return phone.replace(/[^\d+]/g, '');
  }
}

// ============================================================================
// Factory Function
// ============================================================================

/**
 * Create a Slack adapter (requires client setup)
 */
export function createSlackAdapter(): SlackAdapter {
  return new SlackAdapter();
}
