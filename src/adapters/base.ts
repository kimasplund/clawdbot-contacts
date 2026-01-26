/**
 * Platform Adapter Base
 *
 * Abstract interface for extracting contacts from different platforms.
 */

import type {
  PlatformContact,
  SyncStatus,
  Interaction,
} from '../types/index.js';

// ============================================================================
// Adapter Interface
// ============================================================================

export interface PlatformAdapter {
  /** Unique platform identifier */
  readonly platform: string;

  /** Human-readable name */
  readonly name: string;

  /** Whether this adapter is currently connected */
  isConnected(): boolean;

  /** Connect to the platform */
  connect(): Promise<void>;

  /** Disconnect from the platform */
  disconnect(): Promise<void>;

  /** Get current sync status */
  getSyncStatus(): SyncStatus;

  /**
   * Extract contacts from the platform
   * @param options - Extraction options
   * @returns Array of extracted platform contacts
   */
  extractContacts(options?: ExtractOptions): Promise<PlatformContact[]>;

  /**
   * Extract interactions from the platform
   * @param contactId - The contact to get interactions for
   * @param options - Extraction options
   * @returns Array of interactions
   */
  extractInteractions(contactId: string, options?: InteractionOptions): Promise<Interaction[]>;

  /**
   * Sync contacts incrementally (only changes since last sync)
   * @returns Number of contacts synced
   */
  syncIncremental(): Promise<number>;

  /**
   * Full sync of all contacts
   * @returns Number of contacts synced
   */
  syncFull(): Promise<number>;
}

// ============================================================================
// Options Types
// ============================================================================

export interface ExtractOptions {
  /** Maximum number of contacts to extract */
  limit?: number;
  /** Only extract contacts modified since this date */
  since?: Date;
  /** Filter by specific criteria */
  filter?: {
    hasEmail?: boolean;
    hasPhone?: boolean;
    hasInteraction?: boolean;
  };
}

export interface InteractionOptions {
  /** Maximum number of interactions to extract */
  limit?: number;
  /** Only extract interactions since this date */
  since?: Date;
  /** Filter by interaction type */
  types?: string[];
}

// ============================================================================
// Base Adapter Implementation
// ============================================================================

export abstract class BaseAdapter implements PlatformAdapter {
  abstract readonly platform: string;
  abstract readonly name: string;

  protected connected = false;
  protected syncStatus!: SyncStatus;

  protected initSyncStatus(): void {
    this.syncStatus = {
      platform: this.platform,
      lastSync: undefined,
      status: 'idle',
      contactsImported: 0,
      contactsUpdated: 0,
      errors: [],
    };
  }

  isConnected(): boolean {
    return this.connected;
  }

  getSyncStatus(): SyncStatus {
    return { ...this.syncStatus };
  }

  protected updateSyncStatus(updates: Partial<SyncStatus>): void {
    this.syncStatus = { ...this.syncStatus, ...updates };
  }

  protected addSyncError(code: string, message: string): void {
    this.syncStatus.errors.push({
      code,
      message,
      timestamp: new Date(),
    });
  }

  abstract connect(): Promise<void>;
  abstract disconnect(): Promise<void>;
  abstract extractContacts(options?: ExtractOptions): Promise<PlatformContact[]>;
  abstract extractInteractions(contactId: string, options?: InteractionOptions): Promise<Interaction[]>;
  abstract syncIncremental(): Promise<number>;
  abstract syncFull(): Promise<number>;
}

// ============================================================================
// Adapter Registry
// ============================================================================

export class AdapterRegistry {
  private adapters: Map<string, PlatformAdapter> = new Map();

  /**
   * Register an adapter
   */
  register(adapter: PlatformAdapter): void {
    this.adapters.set(adapter.platform, adapter);
  }

  /**
   * Unregister an adapter
   */
  unregister(platform: string): boolean {
    return this.adapters.delete(platform);
  }

  /**
   * Get an adapter by platform
   */
  get(platform: string): PlatformAdapter | undefined {
    return this.adapters.get(platform);
  }

  /**
   * Get all registered adapters
   */
  getAll(): PlatformAdapter[] {
    return Array.from(this.adapters.values());
  }

  /**
   * Get all connected adapters
   */
  getConnected(): PlatformAdapter[] {
    return this.getAll().filter(a => a.isConnected());
  }

  /**
   * List all platform names
   */
  listPlatforms(): string[] {
    return Array.from(this.adapters.keys());
  }
}

// ============================================================================
// Utility Functions
// ============================================================================

/**
 * Extract email address parts
 */
export function parseEmailAddress(email: string): { name?: string; address: string } {
  // Handle "Name <email@example.com>" format
  const match = email.match(/^(.+?)\s*<(.+?)>$/);
  if (match) {
    return {
      name: match[1]?.trim(),
      address: match[2]!.toLowerCase().trim(),
    };
  }
  return { address: email.toLowerCase().trim() };
}

/**
 * Extract name parts from a full name
 */
export function parseFullName(fullName: string): {
  givenName?: string;
  familyName?: string;
  prefix?: string;
  suffix?: string;
} {
  const parts = fullName.trim().split(/\s+/);

  if (parts.length === 0) return {};
  if (parts.length === 1) return { givenName: parts[0] };

  // Check for common prefixes
  const prefixes = ['Dr.', 'Dr', 'Mr.', 'Mr', 'Mrs.', 'Mrs', 'Ms.', 'Ms', 'Prof.', 'Prof'];
  let prefix: string | undefined;
  if (prefixes.includes(parts[0]!)) {
    prefix = parts.shift();
  }

  // Check for common suffixes
  const suffixes = ['Jr.', 'Jr', 'Sr.', 'Sr', 'II', 'III', 'IV', 'PhD', 'MD', 'Esq.', 'Esq'];
  let suffix: string | undefined;
  if (parts.length > 1 && suffixes.includes(parts[parts.length - 1]!)) {
    suffix = parts.pop();
  }

  if (parts.length === 0) return { prefix, suffix };
  if (parts.length === 1) return { givenName: parts[0], prefix, suffix };

  return {
    givenName: parts[0],
    familyName: parts.slice(1).join(' '),
    prefix,
    suffix,
  };
}

/**
 * Normalize phone number
 */
export function normalizePhone(phone: string): string {
  // Remove all non-digits except leading +
  return phone.replace(/[^\d+]/g, '').replace(/^\+/, '+');
}
