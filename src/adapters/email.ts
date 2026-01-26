/**
 * Email Platform Adapter
 *
 * Extracts contacts from email messages via @clawdbot/email module.
 */

import { v4 as uuidv4 } from 'uuid';
import {
  BaseAdapter,
  parseEmailAddress,
  parseFullName,
  type ExtractOptions,
  type InteractionOptions,
} from './base.js';
import type {
  ContactInput,
  PlatformContact,
  Interaction,
  InteractionType,
} from '../types/index.js';

// ============================================================================
// Types for @clawdbot/email integration
// ============================================================================

// These mirror types from @clawdbot/email but don't require the dependency
interface EmailAddress {
  name?: string;
  address: string;
}

interface MessageHeaders {
  uid: number;
  messageId: string;
  date: Date;
  from: EmailAddress[];
  to: EmailAddress[];
  cc: EmailAddress[];
  bcc: EmailAddress[];
  replyTo: EmailAddress[];
  subject: string;
  flags: {
    seen: boolean;
    flagged: boolean;
    answered: boolean;
    deleted: boolean;
    draft: boolean;
  };
  references: string[];
}

interface Message extends MessageHeaders {
  bodyText?: string;
  bodyHtml?: string;
  attachments: Array<{
    filename: string;
    contentType: string;
    size: number;
  }>;
  labels: string[];
  accountId: string;
  folder: string;
}

// Email skill interface (optional integration)
interface EmailSkillLike {
  inbox(options?: { folder?: string; limit?: number }): Promise<MessageHeaders[]>;
  read(uid: number): Promise<Message>;
  getContext(): { accountId?: string; folder: string };
}

// ============================================================================
// Email Adapter
// ============================================================================

export class EmailAdapter extends BaseAdapter {
  readonly platform = 'email';
  readonly name = 'Email (IMAP)';

  private emailSkill: EmailSkillLike | null = null;
  private seenAddresses = new Map<string, Set<number>>(); // email -> message UIDs

  constructor() {
    super();
  }

  /**
   * Set the email skill instance for integration
   */
  setEmailSkill(skill: EmailSkillLike): void {
    this.emailSkill = skill;
  }

  async connect(): Promise<void> {
    if (!this.emailSkill) {
      throw new Error('EmailAdapter requires EmailSkill instance. Call setEmailSkill() first.');
    }
    this.connected = true;
    this.updateSyncStatus({ status: 'idle' });
  }

  async disconnect(): Promise<void> {
    this.connected = false;
    this.updateSyncStatus({ status: 'disabled' });
  }

  /**
   * Extract contacts from email messages
   */
  async extractContacts(options?: ExtractOptions): Promise<PlatformContact[]> {
    if (!this.emailSkill) {
      throw new Error('EmailAdapter not connected');
    }

    this.updateSyncStatus({ status: 'syncing' });

    try {
      const limit = options?.limit ?? 500;
      const messages = await this.emailSkill.inbox({ limit });

      const contactMap = new Map<string, PlatformContact>();

      for (const msg of messages) {
        // Extract from From, To, CC
        const allAddresses = [
          ...msg.from.map(a => ({ ...a, role: 'from' as const })),
          ...msg.to.map(a => ({ ...a, role: 'to' as const })),
          ...msg.cc.map(a => ({ ...a, role: 'cc' as const })),
        ];

        for (const addr of allAddresses) {
          if (!addr.address) continue;

          const normalized = addr.address.toLowerCase().trim();

          // Skip if already extracted from this message
          if (!this.seenAddresses.has(normalized)) {
            this.seenAddresses.set(normalized, new Set());
          }
          const seenMsgs = this.seenAddresses.get(normalized)!;
          if (seenMsgs.has(msg.uid)) continue;
          seenMsgs.add(msg.uid);

          // Get or create contact
          if (!contactMap.has(normalized)) {
            const contact = this.addressToContact(addr);
            contactMap.set(normalized, contact);
          }
        }
      }

      const contacts = Array.from(contactMap.values());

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
   * Extract interactions for a contact from emails
   */
  async extractInteractions(_contactId: string, _options?: InteractionOptions): Promise<Interaction[]> {
    if (!this.emailSkill) {
      throw new Error('EmailAdapter not connected');
    }

    // We would need to search emails involving this contact
    // For now, return empty (full implementation would use EmailSkill.search())
    return [];
  }

  /**
   * Incremental sync (only new messages)
   */
  async syncIncremental(): Promise<number> {
    const contacts = await this.extractContacts({ limit: 100 });
    return contacts.length;
  }

  /**
   * Full sync of all email contacts
   */
  async syncFull(): Promise<number> {
    // Clear seen cache
    this.seenAddresses.clear();

    const contacts = await this.extractContacts({ limit: 5000 });
    return contacts.length;
  }

  /**
   * Convert email address to contact input
   */
  private addressToContact(addr: EmailAddress & { role?: string }): PlatformContact {
    const { address, name } = addr;
    const normalized = address.toLowerCase().trim();

    // Parse name if available
    const nameParts = name ? parseFullName(name) : {};

    const extractedContact: ContactInput = {
      kind: 'individual',
      displayName: name || address,
      givenName: nameParts.givenName,
      familyName: nameParts.familyName,
      prefix: nameParts.prefix,
      suffix: nameParts.suffix,
      identifiers: [{
        type: 'email',
        value: address,
        normalized,
        isPrimary: true,
        verified: false, // We can't verify email addresses
        source: 'email',
        confidence: 1.0,
      }],
      source: 'email',
      confidence: name ? 0.9 : 0.7, // Higher confidence if we have a name
    };

    return {
      platformId: normalized,
      platform: 'email',
      rawData: { address, name },
      extractedContact,
      extractedAt: new Date(),
    };
  }

  /**
   * Create interaction from email message
   */
  createInteractionFromEmail(
    contactId: string,
    message: MessageHeaders,
    direction: 'inbound' | 'outbound'
  ): Interaction {
    const type: InteractionType = direction === 'outbound' ? 'email_sent' : 'email_received';

    return {
      id: uuidv4(),
      contactId,
      type,
      platform: 'email',
      direction,
      subject: message.subject,
      snippet: undefined, // Would need full message for this
      sentiment: undefined,
      weight: direction === 'outbound' ? 0.5 : 0.4,
      sourceRef: message.messageId,
      participants: [
        ...message.to.map(a => a.address),
        ...message.cc.map(a => a.address),
      ],
      occurredAt: message.date,
      recordedAt: new Date(),
    };
  }
}

// ============================================================================
// Standalone Email Contact Extractor
// ============================================================================

/**
 * Extract contact from a raw email address string
 */
export function extractContactFromEmail(emailStr: string): ContactInput {
  const { name, address } = parseEmailAddress(emailStr);
  const nameParts = name ? parseFullName(name) : {};

  return {
    kind: 'individual',
    displayName: name || address,
    givenName: nameParts.givenName,
    familyName: nameParts.familyName,
    prefix: nameParts.prefix,
    suffix: nameParts.suffix,
    identifiers: [{
      type: 'email',
      value: address,
      normalized: address.toLowerCase(),
      isPrimary: true,
      verified: false,
      source: 'email',
      confidence: 1.0,
    }],
    source: 'email',
    confidence: name ? 0.9 : 0.7,
  };
}

/**
 * Extract contacts from multiple email addresses
 */
export function extractContactsFromEmails(emails: string[]): ContactInput[] {
  const seen = new Set<string>();
  const contacts: ContactInput[] = [];

  for (const email of emails) {
    const { address } = parseEmailAddress(email);
    const normalized = address.toLowerCase();

    if (!seen.has(normalized)) {
      seen.add(normalized);
      contacts.push(extractContactFromEmail(email));
    }
  }

  return contacts;
}
