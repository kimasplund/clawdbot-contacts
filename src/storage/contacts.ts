/**
 * Contact Storage Layer
 *
 * CRUD operations for contacts with identifier and address management.
 */

import { v4 as uuidv4 } from 'uuid';
import type Database from 'better-sqlite3';
import { ContactDatabase, getDatabase } from './database.js';
import type {
  Contact,
  ContactInput,
  Identifier,
  Address,
  Tier,
} from '../types/index.js';

// ============================================================================
// Row Types (database representation)
// ============================================================================

interface ContactRow {
  id: string;
  kind: string;
  display_name: string;
  prefix: string | null;
  given_name: string | null;
  additional_names: string | null;
  family_name: string | null;
  suffix: string | null;
  nickname: string | null;
  avatar_url: string | null;
  avatar_data: string | null;
  organization: string | null;
  job_title: string | null;
  department: string | null;
  role: string | null;
  birthday: string | null;
  anniversary: string | null;
  notes: string | null;
  bio: string | null;
  tags: string;
  categories: string;
  custom_fields: string;
  tier: string | null;
  last_interaction: string | null;
  interaction_count: number;
  relationship_strength: number | null;
  merged_from: string;
  canonical_id: string | null;
  source: string;
  sources: string;
  confidence: number;
  is_starred: number;
  is_archived: number;
  suggested_tags: string | null;
  last_analyzed: string | null;
  created_at: string;
  updated_at: string;
}

interface IdentifierRow {
  id: string;
  contact_id: string;
  type: string;
  value: string;
  normalized: string;
  label: string | null;
  is_primary: number;
  verified: number;
  source: string;
  confidence: number;
  metadata: string | null;
  created_at: string;
  updated_at: string;
}

interface AddressRow {
  id: string;
  contact_id: string;
  type: string;
  street_address: string | null;
  locality: string | null;
  region: string | null;
  postal_code: string | null;
  country: string | null;
  country_code: string | null;
  label: string | null;
  is_primary: number;
  geo_latitude: number | null;
  geo_longitude: number | null;
}

// ============================================================================
// Storage Class
// ============================================================================

export class ContactStorage {
  private db: Database.Database;
  private database: ContactDatabase;

  // Prepared statements
  private stmts: {
    insertContact: Database.Statement;
    updateContact: Database.Statement;
    deleteContact: Database.Statement;
    getContact: Database.Statement;
    listContacts: Database.Statement;
    insertIdentifier: Database.Statement;
    deleteIdentifiers: Database.Statement;
    getIdentifiers: Database.Statement;
    findByIdentifier: Database.Statement;
    insertAddress: Database.Statement;
    deleteAddresses: Database.Statement;
    getAddresses: Database.Statement;
    searchFts: Database.Statement;
    countContacts: Database.Statement;
  };

  constructor(database?: ContactDatabase) {
    this.database = database || getDatabase();
    this.db = this.database.getDb();

    // Prepare all statements
    this.stmts = {
      insertContact: this.db.prepare(`
        INSERT INTO contacts (
          id, kind, display_name, prefix, given_name, additional_names, family_name,
          suffix, nickname, avatar_url, avatar_data, organization, job_title,
          department, role, birthday, anniversary, notes, bio, tags, categories,
          custom_fields, tier, last_interaction, interaction_count, relationship_strength,
          merged_from, canonical_id, source, sources, confidence, is_starred, is_archived,
          suggested_tags, last_analyzed, created_at, updated_at
        ) VALUES (
          @id, @kind, @display_name, @prefix, @given_name, @additional_names, @family_name,
          @suffix, @nickname, @avatar_url, @avatar_data, @organization, @job_title,
          @department, @role, @birthday, @anniversary, @notes, @bio, @tags, @categories,
          @custom_fields, @tier, @last_interaction, @interaction_count, @relationship_strength,
          @merged_from, @canonical_id, @source, @sources, @confidence, @is_starred, @is_archived,
          @suggested_tags, @last_analyzed, @created_at, @updated_at
        )
      `),

      updateContact: this.db.prepare(`
        UPDATE contacts SET
          kind = @kind,
          display_name = @display_name,
          prefix = @prefix,
          given_name = @given_name,
          additional_names = @additional_names,
          family_name = @family_name,
          suffix = @suffix,
          nickname = @nickname,
          avatar_url = @avatar_url,
          avatar_data = @avatar_data,
          organization = @organization,
          job_title = @job_title,
          department = @department,
          role = @role,
          birthday = @birthday,
          anniversary = @anniversary,
          notes = @notes,
          bio = @bio,
          tags = @tags,
          categories = @categories,
          custom_fields = @custom_fields,
          tier = @tier,
          last_interaction = @last_interaction,
          interaction_count = @interaction_count,
          relationship_strength = @relationship_strength,
          merged_from = @merged_from,
          canonical_id = @canonical_id,
          source = @source,
          sources = @sources,
          confidence = @confidence,
          is_starred = @is_starred,
          is_archived = @is_archived,
          suggested_tags = @suggested_tags,
          last_analyzed = @last_analyzed,
          updated_at = @updated_at
        WHERE id = @id
      `),

      deleteContact: this.db.prepare('DELETE FROM contacts WHERE id = ?'),

      getContact: this.db.prepare('SELECT * FROM contacts WHERE id = ?'),

      listContacts: this.db.prepare(`
        SELECT * FROM contacts
        WHERE is_archived = ?
        ORDER BY display_name ASC
        LIMIT ? OFFSET ?
      `),

      insertIdentifier: this.db.prepare(`
        INSERT INTO identifiers (
          id, contact_id, type, value, normalized, label, is_primary,
          verified, source, confidence, metadata, created_at, updated_at
        ) VALUES (
          @id, @contact_id, @type, @value, @normalized, @label, @is_primary,
          @verified, @source, @confidence, @metadata, @created_at, @updated_at
        )
      `),

      deleteIdentifiers: this.db.prepare('DELETE FROM identifiers WHERE contact_id = ?'),

      getIdentifiers: this.db.prepare('SELECT * FROM identifiers WHERE contact_id = ?'),

      findByIdentifier: this.db.prepare(`
        SELECT c.* FROM contacts c
        JOIN identifiers i ON c.id = i.contact_id
        WHERE i.type = ? AND i.normalized = ?
      `),

      insertAddress: this.db.prepare(`
        INSERT INTO addresses (
          id, contact_id, type, street_address, locality, region,
          postal_code, country, country_code, label, is_primary,
          geo_latitude, geo_longitude
        ) VALUES (
          @id, @contact_id, @type, @street_address, @locality, @region,
          @postal_code, @country, @country_code, @label, @is_primary,
          @geo_latitude, @geo_longitude
        )
      `),

      deleteAddresses: this.db.prepare('DELETE FROM addresses WHERE contact_id = ?'),

      getAddresses: this.db.prepare('SELECT * FROM addresses WHERE contact_id = ?'),

      searchFts: this.db.prepare(`
        SELECT c.*, bm25(contacts_fts) as score
        FROM contacts_fts fts
        JOIN contacts c ON c.rowid = fts.rowid
        WHERE contacts_fts MATCH ?
        ORDER BY score
        LIMIT ? OFFSET ?
      `),

      countContacts: this.db.prepare('SELECT COUNT(*) as count FROM contacts WHERE is_archived = ?'),
    };
  }

  // ============================================================================
  // Contact CRUD
  // ============================================================================

  /**
   * Create a new contact
   */
  create(input: ContactInput): Contact {
    const now = new Date();
    const id = uuidv4();

    // Compute display name if not provided
    const displayName = input.displayName ||
      this.computeDisplayName(input.givenName, input.familyName, input.organization);

    const contact: Contact = {
      id,
      kind: input.kind || 'individual',
      displayName,
      prefix: input.prefix,
      givenName: input.givenName,
      additionalNames: input.additionalNames,
      familyName: input.familyName,
      suffix: input.suffix,
      nickname: input.nickname,
      avatarUrl: input.avatarUrl,
      avatarData: input.avatarData,
      identifiers: [],
      organization: input.organization,
      jobTitle: input.jobTitle,
      department: input.department,
      role: input.role,
      addresses: [],
      birthday: input.birthday,
      anniversary: input.anniversary,
      notes: input.notes,
      bio: input.bio,
      tags: input.tags || [],
      categories: input.categories || [],
      customFields: input.customFields || {},
      tier: undefined,
      lastInteraction: undefined,
      interactionCount: 0,
      relationshipStrength: undefined,
      mergedFrom: [],
      canonicalId: undefined,
      source: input.source,
      sources: [input.source],
      confidence: input.confidence ?? 1,
      isStarred: input.isStarred ?? false,
      isArchived: input.isArchived ?? false,
      embedding: undefined,
      suggestedTags: undefined,
      lastAnalyzed: undefined,
      createdAt: now,
      updatedAt: now,
    };

    // Insert in transaction
    this.database.transaction(() => {
      // Insert contact
      this.stmts.insertContact.run(this.contactToRow(contact));

      // Insert identifiers
      if (input.identifiers) {
        for (const ident of input.identifiers) {
          const identifier: Identifier = {
            id: uuidv4(),
            type: ident.type,
            value: ident.value,
            normalized: ident.normalized || this.normalizeIdentifier(ident.type, ident.value),
            label: ident.label,
            isPrimary: ident.isPrimary ?? false,
            verified: ident.verified ?? false,
            source: ident.source,
            confidence: ident.confidence ?? 1,
            metadata: ident.metadata,
            createdAt: now,
            updatedAt: now,
          };
          contact.identifiers.push(identifier);
          this.stmts.insertIdentifier.run(this.identifierToRow(id, identifier));
        }
      }

      // Insert addresses
      if (input.addresses) {
        for (const addr of input.addresses) {
          const address: Address = {
            id: uuidv4(),
            type: addr.type ?? 'other',
            isPrimary: addr.isPrimary ?? false,
            ...addr,
          };
          contact.addresses.push(address);
          this.stmts.insertAddress.run(this.addressToRow(id, address));
        }
      }
    });

    return contact;
  }

  /**
   * Get a contact by ID with all related data
   */
  get(id: string): Contact | null {
    const row = this.stmts.getContact.get(id) as ContactRow | undefined;
    if (!row) return null;

    const identifierRows = this.stmts.getIdentifiers.all(id) as IdentifierRow[];
    const addressRows = this.stmts.getAddresses.all(id) as AddressRow[];

    return this.rowToContact(row, identifierRows, addressRows);
  }

  /**
   * Update a contact
   */
  update(id: string, updates: Partial<ContactInput>): Contact | null {
    const existing = this.get(id);
    if (!existing) return null;

    const now = new Date();

    // Merge updates
    const updated: Contact = {
      ...existing,
      kind: updates.kind ?? existing.kind,
      displayName: updates.displayName ?? existing.displayName,
      prefix: updates.prefix ?? existing.prefix,
      givenName: updates.givenName ?? existing.givenName,
      additionalNames: updates.additionalNames ?? existing.additionalNames,
      familyName: updates.familyName ?? existing.familyName,
      suffix: updates.suffix ?? existing.suffix,
      nickname: updates.nickname ?? existing.nickname,
      avatarUrl: updates.avatarUrl ?? existing.avatarUrl,
      avatarData: updates.avatarData ?? existing.avatarData,
      organization: updates.organization ?? existing.organization,
      jobTitle: updates.jobTitle ?? existing.jobTitle,
      department: updates.department ?? existing.department,
      role: updates.role ?? existing.role,
      birthday: updates.birthday ?? existing.birthday,
      anniversary: updates.anniversary ?? existing.anniversary,
      notes: updates.notes ?? existing.notes,
      bio: updates.bio ?? existing.bio,
      tags: updates.tags ?? existing.tags,
      categories: updates.categories ?? existing.categories,
      customFields: updates.customFields ?? existing.customFields,
      isStarred: updates.isStarred ?? existing.isStarred,
      isArchived: updates.isArchived ?? existing.isArchived,
      confidence: updates.confidence ?? existing.confidence,
      updatedAt: now,
    };

    // Recompute display name if name fields changed
    if (updates.givenName !== undefined || updates.familyName !== undefined) {
      updated.displayName = updates.displayName ||
        this.computeDisplayName(updated.givenName, updated.familyName, updated.organization);
    }

    this.database.transaction(() => {
      this.stmts.updateContact.run(this.contactToRow(updated));

      // Update identifiers if provided
      if (updates.identifiers) {
        this.stmts.deleteIdentifiers.run(id);
        updated.identifiers = [];

        // Deduplicate identifiers by (type, normalized) to avoid unique constraint violation
        const seenIdentifiers = new Set<string>();

        for (const ident of updates.identifiers) {
          const normalized = ident.normalized || this.normalizeIdentifier(ident.type, ident.value);
          const key = `${ident.type}:${normalized}`;

          // Skip duplicates
          if (seenIdentifiers.has(key)) continue;
          seenIdentifiers.add(key);

          const identifier: Identifier = {
            id: uuidv4(),
            type: ident.type,
            value: ident.value,
            normalized,
            label: ident.label,
            isPrimary: ident.isPrimary ?? false,
            verified: ident.verified ?? false,
            source: ident.source,
            confidence: ident.confidence ?? 1,
            metadata: ident.metadata,
            createdAt: now,
            updatedAt: now,
          };
          updated.identifiers.push(identifier);
          this.stmts.insertIdentifier.run(this.identifierToRow(id, identifier));
        }
      }

      // Update addresses if provided
      if (updates.addresses) {
        this.stmts.deleteAddresses.run(id);
        updated.addresses = [];

        for (const addr of updates.addresses) {
          const address: Address = {
            id: uuidv4(),
            type: addr.type ?? 'other',
            isPrimary: addr.isPrimary ?? false,
            ...addr,
          };
          updated.addresses.push(address);
          this.stmts.insertAddress.run(this.addressToRow(id, address));
        }
      }
    });

    return updated;
  }

  /**
   * Delete a contact
   */
  delete(id: string): boolean {
    const result = this.stmts.deleteContact.run(id);
    return result.changes > 0;
  }

  /**
   * List contacts with pagination
   */
  list(options: {
    limit?: number;
    offset?: number;
    includeArchived?: boolean;
  } = {}): Contact[] {
    const limit = options.limit ?? 50;
    const offset = options.offset ?? 0;
    const includeArchived = options.includeArchived ?? false;

    const rows = this.stmts.listContacts.all(
      includeArchived ? 1 : 0,
      limit,
      offset
    ) as ContactRow[];

    return rows.map(row => {
      const identifierRows = this.stmts.getIdentifiers.all(row.id) as IdentifierRow[];
      const addressRows = this.stmts.getAddresses.all(row.id) as AddressRow[];
      return this.rowToContact(row, identifierRows, addressRows);
    });
  }

  /**
   * Count contacts
   */
  count(includeArchived: boolean = false): number {
    const result = this.stmts.countContacts.get(includeArchived ? 1 : 0) as { count: number };
    return result.count;
  }

  /**
   * Find contact by identifier (email, phone, etc.)
   */
  findByIdentifier(type: string, value: string): Contact | null {
    const normalized = this.normalizeIdentifier(type, value);
    const row = this.stmts.findByIdentifier.get(type, normalized) as ContactRow | undefined;
    if (!row) return null;

    const identifierRows = this.stmts.getIdentifiers.all(row.id) as IdentifierRow[];
    const addressRows = this.stmts.getAddresses.all(row.id) as AddressRow[];

    return this.rowToContact(row, identifierRows, addressRows);
  }

  /**
   * Full-text search
   */
  searchFts(query: string, options: { limit?: number; offset?: number } = {}): Contact[] {
    const limit = options.limit ?? 20;
    const offset = options.offset ?? 0;

    // Escape special FTS5 characters and format query
    const ftsQuery = query.split(/\s+/).map(term => `"${term}"*`).join(' OR ');

    try {
      const rows = this.stmts.searchFts.all(ftsQuery, limit, offset) as (ContactRow & { score: number })[];

      return rows.map(row => {
        const identifierRows = this.stmts.getIdentifiers.all(row.id) as IdentifierRow[];
        const addressRows = this.stmts.getAddresses.all(row.id) as AddressRow[];
        return this.rowToContact(row, identifierRows, addressRows);
      });
    } catch {
      // FTS query failed, return empty results
      return [];
    }
  }

  /**
   * Get contacts by tier
   */
  getByTier(tier: Tier): Contact[] {
    const stmt = this.db.prepare('SELECT * FROM contacts WHERE tier = ? AND is_archived = 0 ORDER BY relationship_strength DESC');
    const rows = stmt.all(tier) as ContactRow[];

    return rows.map(row => {
      const identifierRows = this.stmts.getIdentifiers.all(row.id) as IdentifierRow[];
      const addressRows = this.stmts.getAddresses.all(row.id) as AddressRow[];
      return this.rowToContact(row, identifierRows, addressRows);
    });
  }

  /**
   * Get contacts by tag
   */
  getByTag(tag: string): Contact[] {
    const stmt = this.db.prepare(`
      SELECT * FROM contacts
      WHERE tags LIKE ? AND is_archived = 0
      ORDER BY display_name ASC
    `);
    const rows = stmt.all(`%"${tag}"%`) as ContactRow[];

    return rows.map(row => {
      const identifierRows = this.stmts.getIdentifiers.all(row.id) as IdentifierRow[];
      const addressRows = this.stmts.getAddresses.all(row.id) as AddressRow[];
      return this.rowToContact(row, identifierRows, addressRows);
    });
  }

  /**
   * Get contacts needing reconnection (no interaction in N days)
   */
  getStale(daysSinceInteraction: number): Contact[] {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - daysSinceInteraction);

    const stmt = this.db.prepare(`
      SELECT * FROM contacts
      WHERE (last_interaction < ? OR last_interaction IS NULL)
        AND tier IN ('inner_circle', 'close', 'active')
        AND is_archived = 0
      ORDER BY relationship_strength DESC
      LIMIT 20
    `);

    const rows = stmt.all(cutoff.toISOString()) as ContactRow[];

    return rows.map(row => {
      const identifierRows = this.stmts.getIdentifiers.all(row.id) as IdentifierRow[];
      const addressRows = this.stmts.getAddresses.all(row.id) as AddressRow[];
      return this.rowToContact(row, identifierRows, addressRows);
    });
  }

  /**
   * Update relationship strength for a contact
   */
  updateStrength(id: string, strength: number, tier: Tier): void {
    const stmt = this.db.prepare(`
      UPDATE contacts
      SET relationship_strength = ?, tier = ?, updated_at = ?
      WHERE id = ?
    `);
    stmt.run(strength, tier, new Date().toISOString(), id);
  }

  /**
   * Record an interaction (updates last_interaction and count)
   */
  recordInteraction(id: string, occurredAt: Date): void {
    const stmt = this.db.prepare(`
      UPDATE contacts
      SET last_interaction = ?,
          interaction_count = interaction_count + 1,
          updated_at = ?
      WHERE id = ?
    `);
    stmt.run(occurredAt.toISOString(), new Date().toISOString(), id);
  }

  /**
   * Add identifier to existing contact
   */
  addIdentifier(contactId: string, identifier: Omit<Identifier, 'id' | 'createdAt' | 'updatedAt' | 'normalized'> & { normalized?: string }): Identifier {
    const now = new Date();
    const id = uuidv4();

    const fullIdentifier: Identifier = {
      id,
      ...identifier,
      normalized: identifier.normalized || this.normalizeIdentifier(identifier.type, identifier.value),
      createdAt: now,
      updatedAt: now,
    };

    this.stmts.insertIdentifier.run(this.identifierToRow(contactId, fullIdentifier));

    // Update contact's updated_at
    const stmt = this.db.prepare('UPDATE contacts SET updated_at = ? WHERE id = ?');
    stmt.run(now.toISOString(), contactId);

    return fullIdentifier;
  }

  /**
   * Remove identifier from existing contact
   */
  removeIdentifier(contactId: string, type: string, value: string): boolean {
    const normalized = this.normalizeIdentifier(type, value);

    const stmt = this.db.prepare(
      'DELETE FROM identifiers WHERE contact_id = ? AND type = ? AND normalized = ?'
    );
    const result = stmt.run(contactId, type, normalized);

    if (result.changes > 0) {
      // Update contact's updated_at
      const updateStmt = this.db.prepare('UPDATE contacts SET updated_at = ? WHERE id = ?');
      updateStmt.run(new Date().toISOString(), contactId);
      return true;
    }

    return false;
  }

  // ============================================================================
  // Conversion Helpers
  // ============================================================================

  private contactToRow(contact: Contact): Record<string, unknown> {
    return {
      id: contact.id,
      kind: contact.kind,
      display_name: contact.displayName,
      prefix: contact.prefix ?? null,
      given_name: contact.givenName ?? null,
      additional_names: contact.additionalNames ? JSON.stringify(contact.additionalNames) : null,
      family_name: contact.familyName ?? null,
      suffix: contact.suffix ?? null,
      nickname: contact.nickname ?? null,
      avatar_url: contact.avatarUrl ?? null,
      avatar_data: contact.avatarData ?? null,
      organization: contact.organization ?? null,
      job_title: contact.jobTitle ?? null,
      department: contact.department ?? null,
      role: contact.role ?? null,
      birthday: contact.birthday?.toISOString() ?? null,
      anniversary: contact.anniversary?.toISOString() ?? null,
      notes: contact.notes ?? null,
      bio: contact.bio ?? null,
      tags: JSON.stringify(contact.tags),
      categories: JSON.stringify(contact.categories),
      custom_fields: JSON.stringify(contact.customFields),
      tier: contact.tier ?? null,
      last_interaction: contact.lastInteraction?.toISOString() ?? null,
      interaction_count: contact.interactionCount,
      relationship_strength: contact.relationshipStrength ?? null,
      merged_from: JSON.stringify(contact.mergedFrom),
      canonical_id: contact.canonicalId ?? null,
      source: contact.source,
      sources: JSON.stringify(contact.sources),
      confidence: contact.confidence,
      is_starred: contact.isStarred ? 1 : 0,
      is_archived: contact.isArchived ? 1 : 0,
      suggested_tags: contact.suggestedTags ? JSON.stringify(contact.suggestedTags) : null,
      last_analyzed: contact.lastAnalyzed?.toISOString() ?? null,
      created_at: contact.createdAt.toISOString(),
      updated_at: contact.updatedAt.toISOString(),
    };
  }

  private rowToContact(row: ContactRow, identifiers: IdentifierRow[], addresses: AddressRow[]): Contact {
    return {
      id: row.id,
      kind: row.kind as Contact['kind'],
      displayName: row.display_name,
      prefix: row.prefix ?? undefined,
      givenName: row.given_name ?? undefined,
      additionalNames: row.additional_names ? JSON.parse(row.additional_names) : undefined,
      familyName: row.family_name ?? undefined,
      suffix: row.suffix ?? undefined,
      nickname: row.nickname ?? undefined,
      avatarUrl: row.avatar_url ?? undefined,
      avatarData: row.avatar_data ?? undefined,
      identifiers: identifiers.map(i => this.rowToIdentifier(i)),
      organization: row.organization ?? undefined,
      jobTitle: row.job_title ?? undefined,
      department: row.department ?? undefined,
      role: row.role ?? undefined,
      addresses: addresses.map(a => this.rowToAddress(a)),
      birthday: row.birthday ? new Date(row.birthday) : undefined,
      anniversary: row.anniversary ? new Date(row.anniversary) : undefined,
      notes: row.notes ?? undefined,
      bio: row.bio ?? undefined,
      tags: JSON.parse(row.tags),
      categories: JSON.parse(row.categories),
      customFields: JSON.parse(row.custom_fields),
      tier: row.tier as Tier | undefined,
      lastInteraction: row.last_interaction ? new Date(row.last_interaction) : undefined,
      interactionCount: row.interaction_count,
      relationshipStrength: row.relationship_strength ?? undefined,
      mergedFrom: JSON.parse(row.merged_from),
      canonicalId: row.canonical_id ?? undefined,
      source: row.source,
      sources: JSON.parse(row.sources),
      confidence: row.confidence,
      isStarred: row.is_starred === 1,
      isArchived: row.is_archived === 1,
      embedding: undefined, // Not stored in SQLite
      suggestedTags: row.suggested_tags ? JSON.parse(row.suggested_tags) : undefined,
      lastAnalyzed: row.last_analyzed ? new Date(row.last_analyzed) : undefined,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
  }

  private identifierToRow(contactId: string, identifier: Identifier): Record<string, unknown> {
    return {
      id: identifier.id,
      contact_id: contactId,
      type: identifier.type,
      value: identifier.value,
      normalized: identifier.normalized,
      label: identifier.label ?? null,
      is_primary: identifier.isPrimary ? 1 : 0,
      verified: identifier.verified ? 1 : 0,
      source: identifier.source,
      confidence: identifier.confidence,
      metadata: identifier.metadata ? JSON.stringify(identifier.metadata) : null,
      created_at: identifier.createdAt.toISOString(),
      updated_at: identifier.updatedAt.toISOString(),
    };
  }

  private rowToIdentifier(row: IdentifierRow): Identifier {
    return {
      id: row.id,
      type: row.type as Identifier['type'],
      value: row.value,
      normalized: row.normalized,
      label: row.label ?? undefined,
      isPrimary: row.is_primary === 1,
      verified: row.verified === 1,
      source: row.source,
      confidence: row.confidence,
      metadata: row.metadata ? JSON.parse(row.metadata) : undefined,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
  }

  private addressToRow(contactId: string, address: Address): Record<string, unknown> {
    return {
      id: address.id,
      contact_id: contactId,
      type: address.type,
      street_address: address.streetAddress ?? null,
      locality: address.locality ?? null,
      region: address.region ?? null,
      postal_code: address.postalCode ?? null,
      country: address.country ?? null,
      country_code: address.countryCode ?? null,
      label: address.label ?? null,
      is_primary: address.isPrimary ? 1 : 0,
      geo_latitude: address.geo?.latitude ?? null,
      geo_longitude: address.geo?.longitude ?? null,
    };
  }

  private rowToAddress(row: AddressRow): Address {
    return {
      id: row.id,
      type: row.type as Address['type'],
      streetAddress: row.street_address ?? undefined,
      locality: row.locality ?? undefined,
      region: row.region ?? undefined,
      postalCode: row.postal_code ?? undefined,
      country: row.country ?? undefined,
      countryCode: row.country_code ?? undefined,
      label: row.label ?? undefined,
      isPrimary: row.is_primary === 1,
      geo: row.geo_latitude !== null && row.geo_longitude !== null
        ? { latitude: row.geo_latitude, longitude: row.geo_longitude }
        : undefined,
    };
  }

  // ============================================================================
  // Utility Methods
  // ============================================================================

  private computeDisplayName(givenName?: string, familyName?: string, organization?: string): string {
    if (givenName && familyName) {
      return `${givenName} ${familyName}`;
    }
    if (givenName) return givenName;
    if (familyName) return familyName;
    if (organization) return organization;
    return 'Unknown Contact';
  }

  /**
   * Normalize identifier for consistent matching
   */
  normalizeIdentifier(type: string, value: string): string {
    switch (type) {
      case 'email':
        // Lowercase and trim
        return value.toLowerCase().trim();

      case 'phone':
      case 'whatsapp':
        // Remove all non-digits except leading +
        return value.replace(/[^\d+]/g, '').replace(/^\+/, '+');

      case 'discord':
      case 'slack':
      case 'github':
      case 'twitter':
        // Lowercase, remove @ prefix
        return value.toLowerCase().trim().replace(/^@/, '');

      case 'linkedin': {
        // Extract profile ID from URL or use as-is
        const linkedinMatch = value.match(/linkedin\.com\/in\/([^/?]+)/);
        return linkedinMatch ? linkedinMatch[1]!.toLowerCase() : value.toLowerCase().trim();
      }

      case 'website':
        // Normalize URL (remove trailing slash, lowercase domain)
        try {
          const url = new URL(value.startsWith('http') ? value : `https://${value}`);
          return `${url.protocol}//${url.host.toLowerCase()}${url.pathname.replace(/\/$/, '')}`;
        } catch {
          return value.toLowerCase().trim();
        }

      default:
        return value.trim();
    }
  }
}
