/**
 * WhatsApp Platform Adapter (Stub)
 *
 * Future implementation for extracting contacts from WhatsApp.
 * Requires WhatsApp Business API or unofficial libraries.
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
// WhatsApp Types (placeholder)
// ============================================================================

interface WhatsAppContact {
  id: string;
  name: string;
  number: string;
  isGroup: boolean;
  profilePicUrl?: string;
}

interface WhatsAppMessage {
  id: string;
  from: string;
  to: string;
  body: string;
  timestamp: Date;
  type: 'text' | 'image' | 'video' | 'audio' | 'document';
}

// Placeholder for WhatsApp client interface
interface WhatsAppClientLike {
  getContacts(): Promise<WhatsAppContact[]>;
  getMessages(contactId: string, limit?: number): Promise<WhatsAppMessage[]>;
  isReady(): boolean;
}

// ============================================================================
// WhatsApp Adapter
// ============================================================================

export class WhatsAppAdapter extends BaseAdapter {
  readonly platform = 'whatsapp';
  readonly name = 'WhatsApp';

  private client: WhatsAppClientLike | null = null;

  constructor() {
    super();
  }

  /**
   * Set the WhatsApp client instance
   */
  setClient(client: WhatsAppClientLike): void {
    this.client = client;
  }

  async connect(): Promise<void> {
    if (!this.client) {
      throw new Error('WhatsAppAdapter requires client instance. Call setClient() first.');
    }

    if (!this.client.isReady()) {
      throw new Error('WhatsApp client is not ready. Ensure QR code authentication is complete.');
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
   * Extract contacts from WhatsApp
   */
  async extractContacts(_options?: ExtractOptions): Promise<PlatformContact[]> {
    if (!this.client) {
      throw new Error('WhatsAppAdapter not connected');
    }

    this.updateSyncStatus({ status: 'syncing' });

    try {
      const waContacts = await this.client.getContacts();
      const contacts: PlatformContact[] = [];

      for (const waContact of waContacts) {
        // Skip group chats
        if (waContact.isGroup) continue;

        contacts.push(this.convertContact(waContact));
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
   * Extract interactions (messages) for a contact
   */
  async extractInteractions(contactId: string, options?: InteractionOptions): Promise<Interaction[]> {
    if (!this.client) {
      throw new Error('WhatsAppAdapter not connected');
    }

    const limit = options?.limit ?? 100;
    const messages = await this.client.getMessages(contactId, limit);

    return messages.map(msg => this.convertMessage(contactId, msg));
  }

  /**
   * Incremental sync
   */
  async syncIncremental(): Promise<number> {
    const contacts = await this.extractContacts({ limit: 100 });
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
   * Convert WhatsApp contact to platform contact
   */
  private convertContact(waContact: WhatsAppContact): PlatformContact {
    // Parse name (WhatsApp often has full name or phone as name)
    const nameParts = waContact.name.split(' ');
    const givenName = nameParts[0];
    const familyName = nameParts.slice(1).join(' ') || undefined;

    return {
      platformId: waContact.id,
      platform: 'whatsapp',
      rawData: waContact as unknown as Record<string, unknown>,
      extractedContact: {
        kind: 'individual',
        displayName: waContact.name,
        givenName,
        familyName,
        avatarUrl: waContact.profilePicUrl,
        identifiers: [{
          type: 'whatsapp',
          value: waContact.number,
          normalized: this.normalizePhoneNumber(waContact.number),
          isPrimary: true,
          verified: true, // WhatsApp numbers are verified
          source: 'whatsapp',
          confidence: 1.0,
        }],
        source: 'whatsapp',
        confidence: 0.9,
      },
      extractedAt: new Date(),
    };
  }

  /**
   * Convert WhatsApp message to interaction
   */
  private convertMessage(contactId: string, msg: WhatsAppMessage): Interaction {
    const isOutbound = msg.from !== contactId;

    return {
      id: msg.id,
      contactId,
      type: isOutbound ? 'message_sent' : 'message_received',
      platform: 'whatsapp',
      direction: isOutbound ? 'outbound' : 'inbound',
      snippet: msg.body.substring(0, 200),
      weight: isOutbound ? 0.4 : 0.3,
      sourceRef: msg.id,
      occurredAt: msg.timestamp,
      recordedAt: new Date(),
    };
  }

  /**
   * Normalize phone number to E.164 format
   */
  private normalizePhoneNumber(phone: string): string {
    // Remove all non-digit characters except leading +
    const cleaned = phone.replace(/[^\d+]/g, '');

    // Ensure it starts with +
    if (!cleaned.startsWith('+')) {
      // Assume US number if no country code
      return `+1${cleaned}`;
    }

    return cleaned;
  }
}

// ============================================================================
// Factory Function
// ============================================================================

/**
 * Create a WhatsApp adapter (requires client setup)
 */
export function createWhatsAppAdapter(): WhatsAppAdapter {
  return new WhatsAppAdapter();
}
