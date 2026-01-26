/**
 * Relationship Engine
 *
 * Calculates relationship strength using Granovetter's tie strength dimensions
 * and assigns Dunbar-number-based tiers.
 */

import { v4 as uuidv4 } from 'uuid';
import type Database from 'better-sqlite3';
import { ContactDatabase, getDatabase } from '../storage/database.js';
import { ContactStorage } from '../storage/contacts.js';
import type {
  Contact,
  Relationship,
  Interaction,
  InteractionType,
  RelationshipType,
  Tier,
  StrengthDimensions,
} from '../types/index.js';

// ============================================================================
// Configuration
// ============================================================================

export interface StrengthConfig {
  /** Weights for each Granovetter dimension */
  weights: {
    recency: number;
    frequency: number;
    intimacy: number;
    reciprocity: number;
  };
  /** Daily decay factor for recency (e.g., 0.995 = ~50% after 140 days) */
  decayFactor: number;
  /** Weights for different interaction types */
  interactionWeights: Record<InteractionType, number>;
  /** Dunbar tier thresholds */
  tierThresholds: Array<{
    name: Tier;
    minStrength: number;
    maxCount: number | null;
  }>;
}

const DEFAULT_CONFIG: StrengthConfig = {
  weights: {
    recency: 0.25,
    frequency: 0.25,
    intimacy: 0.25,
    reciprocity: 0.25,
  },
  decayFactor: 0.995, // ~50% decay after 140 days
  interactionWeights: {
    meeting: 1.0,
    call: 0.8,
    email_sent: 0.5,
    email_received: 0.4,
    message_sent: 0.4,
    message_received: 0.3,
    social_mention: 0.2,
    social_reaction: 0.1,
    introduction: 0.6,
    note_added: 0.1,
    file_shared: 0.3,
    calendar_event: 0.7,
    custom: 0.3,
  },
  tierThresholds: [
    { name: 'inner_circle', minStrength: 0.8, maxCount: 5 },
    { name: 'close', minStrength: 0.6, maxCount: 15 },
    { name: 'active', minStrength: 0.4, maxCount: 50 },
    { name: 'familiar', minStrength: 0.2, maxCount: 150 },
    { name: 'acquaintance', minStrength: 0, maxCount: null },
  ],
};

// ============================================================================
// Row Types
// ============================================================================

interface RelationshipRow {
  id: string;
  source_id: string;
  target_id: string;
  type: string;
  label: string | null;
  strength_overall: number | null;
  strength_recency: number | null;
  strength_frequency: number | null;
  strength_intimacy: number | null;
  strength_reciprocity: number | null;
  context: string;
  since: string | null;
  notes: string | null;
  valid_from: string;
  valid_to: string | null;
  source: string;
  confidence: number;
  metadata: string | null;
  created_at: string;
  updated_at: string;
}

interface InteractionRow {
  id: string;
  contact_id: string;
  type: string;
  platform: string;
  direction: string;
  subject: string | null;
  snippet: string | null;
  sentiment: string | null;
  weight: number;
  source_ref: string | null;
  participants: string | null;
  metadata: string | null;
  occurred_at: string;
  recorded_at: string;
}

// ============================================================================
// Relationship Engine
// ============================================================================

export class RelationshipEngine {
  private db: Database.Database;
  private database: ContactDatabase;
  private contactStorage: ContactStorage;
  private config: StrengthConfig;

  // Prepared statements
  private stmts: {
    insertRelationship: Database.Statement;
    updateRelationship: Database.Statement;
    deleteRelationship: Database.Statement;
    getRelationship: Database.Statement;
    getRelationshipsByContact: Database.Statement;
    insertInteraction: Database.Statement;
    getInteractionsByContact: Database.Statement;
    getRecentInteractions: Database.Statement;
    countOutbound: Database.Statement;
    countInbound: Database.Statement;
  };

  constructor(
    contactStorage: ContactStorage,
    database?: ContactDatabase,
    config?: Partial<StrengthConfig>
  ) {
    this.database = database || getDatabase();
    this.db = this.database.getDb();
    this.contactStorage = contactStorage;
    this.config = { ...DEFAULT_CONFIG, ...config };

    // Prepare statements
    this.stmts = {
      insertRelationship: this.db.prepare(`
        INSERT INTO relationships (
          id, source_id, target_id, type, label,
          strength_overall, strength_recency, strength_frequency,
          strength_intimacy, strength_reciprocity,
          context, since, notes, valid_from, valid_to,
          source, confidence, metadata, created_at, updated_at
        ) VALUES (
          @id, @source_id, @target_id, @type, @label,
          @strength_overall, @strength_recency, @strength_frequency,
          @strength_intimacy, @strength_reciprocity,
          @context, @since, @notes, @valid_from, @valid_to,
          @source, @confidence, @metadata, @created_at, @updated_at
        )
      `),

      updateRelationship: this.db.prepare(`
        UPDATE relationships SET
          type = @type,
          label = @label,
          strength_overall = @strength_overall,
          strength_recency = @strength_recency,
          strength_frequency = @strength_frequency,
          strength_intimacy = @strength_intimacy,
          strength_reciprocity = @strength_reciprocity,
          context = @context,
          notes = @notes,
          valid_to = @valid_to,
          confidence = @confidence,
          metadata = @metadata,
          updated_at = @updated_at
        WHERE id = @id
      `),

      deleteRelationship: this.db.prepare('DELETE FROM relationships WHERE id = ?'),

      getRelationship: this.db.prepare('SELECT * FROM relationships WHERE id = ?'),

      getRelationshipsByContact: this.db.prepare(`
        SELECT * FROM relationships
        WHERE (source_id = ? OR target_id = ?)
          AND valid_to IS NULL
        ORDER BY strength_overall DESC
      `),

      insertInteraction: this.db.prepare(`
        INSERT INTO interactions (
          id, contact_id, type, platform, direction,
          subject, snippet, sentiment, weight, source_ref,
          participants, metadata, occurred_at, recorded_at
        ) VALUES (
          @id, @contact_id, @type, @platform, @direction,
          @subject, @snippet, @sentiment, @weight, @source_ref,
          @participants, @metadata, @occurred_at, @recorded_at
        )
      `),

      getInteractionsByContact: this.db.prepare(`
        SELECT * FROM interactions
        WHERE contact_id = ?
        ORDER BY occurred_at DESC
        LIMIT ?
      `),

      getRecentInteractions: this.db.prepare(`
        SELECT * FROM interactions
        WHERE contact_id = ?
          AND occurred_at > ?
        ORDER BY occurred_at DESC
      `),

      countOutbound: this.db.prepare(`
        SELECT COUNT(*) as count FROM interactions
        WHERE contact_id = ? AND direction = 'outbound'
      `),

      countInbound: this.db.prepare(`
        SELECT COUNT(*) as count FROM interactions
        WHERE contact_id = ? AND direction = 'inbound'
      `),
    };
  }

  // ============================================================================
  // Relationship CRUD
  // ============================================================================

  /**
   * Create a relationship between two contacts
   */
  createRelationship(options: {
    sourceId: string;
    targetId: string;
    type: RelationshipType;
    label?: string;
    context?: string[];
    since?: Date;
    notes?: string;
    source: string;
    confidence?: number;
  }): Relationship {
    const now = new Date();
    const id = uuidv4();

    // Calculate initial strength (will be 0 with no interactions)
    const strength: StrengthDimensions = {
      overall: 0,
      recency: 0,
      frequency: 0,
      intimacy: 0,
      reciprocity: 0.5, // Neutral starting point
    };

    const relationship: Relationship = {
      id,
      sourceId: options.sourceId,
      targetId: options.targetId,
      type: options.type,
      label: options.label,
      strength,
      context: options.context || [],
      since: options.since,
      notes: options.notes,
      validFrom: now,
      validTo: undefined,
      source: options.source,
      confidence: options.confidence ?? 1,
      metadata: undefined,
      createdAt: now,
      updatedAt: now,
    };

    this.stmts.insertRelationship.run(this.relationshipToRow(relationship));

    return relationship;
  }

  /**
   * Get a relationship by ID
   */
  getRelationship(id: string): Relationship | null {
    const row = this.stmts.getRelationship.get(id) as RelationshipRow | undefined;
    return row ? this.rowToRelationship(row) : null;
  }

  /**
   * Get all relationships for a contact
   */
  getRelationships(contactId: string): Relationship[] {
    const rows = this.stmts.getRelationshipsByContact.all(
      contactId,
      contactId
    ) as RelationshipRow[];

    return rows.map(row => this.rowToRelationship(row));
  }

  /**
   * Update a relationship
   */
  updateRelationship(
    id: string,
    updates: Partial<{
      type: RelationshipType;
      label: string;
      context: string[];
      notes: string;
      validTo: Date;
      confidence: number;
    }>
  ): Relationship | null {
    const existing = this.getRelationship(id);
    if (!existing) return null;

    const updated: Relationship = {
      ...existing,
      type: updates.type ?? existing.type,
      label: updates.label ?? existing.label,
      context: updates.context ?? existing.context,
      notes: updates.notes ?? existing.notes,
      validTo: updates.validTo ?? existing.validTo,
      confidence: updates.confidence ?? existing.confidence,
      updatedAt: new Date(),
    };

    this.stmts.updateRelationship.run(this.relationshipToRow(updated));

    return updated;
  }

  /**
   * End a relationship (set validTo)
   */
  endRelationship(id: string): boolean {
    const result = this.updateRelationship(id, { validTo: new Date() });
    return result !== null;
  }

  /**
   * Delete a relationship
   */
  deleteRelationship(id: string): boolean {
    const result = this.stmts.deleteRelationship.run(id);
    return result.changes > 0;
  }

  // ============================================================================
  // Interaction Tracking
  // ============================================================================

  /**
   * Record an interaction with a contact
   */
  recordInteraction(interaction: {
    contactId: string;
    type: InteractionType;
    platform: string;
    direction: 'inbound' | 'outbound' | 'bidirectional';
    subject?: string;
    snippet?: string;
    sentiment?: 'positive' | 'neutral' | 'negative';
    weight?: number;
    sourceRef?: string;
    participants?: string[];
    occurredAt?: Date;
  }): Interaction {
    const now = new Date();
    const id = uuidv4();

    const fullInteraction: Interaction = {
      id,
      contactId: interaction.contactId,
      type: interaction.type,
      platform: interaction.platform,
      direction: interaction.direction,
      subject: interaction.subject,
      snippet: interaction.snippet,
      sentiment: interaction.sentiment,
      weight: interaction.weight ?? this.config.interactionWeights[interaction.type] ?? 0.5,
      sourceRef: interaction.sourceRef,
      participants: interaction.participants,
      metadata: undefined,
      occurredAt: interaction.occurredAt ?? now,
      recordedAt: now,
    };

    this.stmts.insertInteraction.run(this.interactionToRow(fullInteraction));

    // Update contact's last interaction and count
    this.contactStorage.recordInteraction(
      interaction.contactId,
      fullInteraction.occurredAt
    );

    // Trigger strength recalculation (async in real impl)
    this.recalculateStrength(interaction.contactId);

    return fullInteraction;
  }

  /**
   * Get interactions for a contact
   */
  getInteractions(contactId: string, limit: number = 50): Interaction[] {
    const rows = this.stmts.getInteractionsByContact.all(contactId, limit) as InteractionRow[];
    return rows.map(row => this.rowToInteraction(row));
  }

  // ============================================================================
  // Strength Calculation (Granovetter Dimensions)
  // ============================================================================

  /**
   * Recalculate relationship strength for a contact
   */
  recalculateStrength(contactId: string): StrengthDimensions {
    const now = new Date();
    const interactions = this.getInteractions(contactId, 1000);

    // Calculate each dimension
    const recency = this.calculateRecency(interactions, now);
    const frequency = this.calculateFrequency(interactions, now);
    const intimacy = this.calculateIntimacy(interactions);
    const reciprocity = this.calculateReciprocity(contactId);

    // Weighted average for overall strength
    const overall =
      this.config.weights.recency * recency +
      this.config.weights.frequency * frequency +
      this.config.weights.intimacy * intimacy +
      this.config.weights.reciprocity * reciprocity;

    const strength: StrengthDimensions = {
      overall,
      recency,
      frequency,
      intimacy,
      reciprocity,
    };

    // Determine tier
    const tier = this.calculateTier(overall);

    // Update contact
    this.contactStorage.updateStrength(contactId, overall, tier);

    // Update all relationships involving this contact
    const relationships = this.getRelationships(contactId);
    for (const rel of relationships) {
      const updatedRel = { ...rel, strength, updatedAt: now };
      this.stmts.updateRelationship.run(this.relationshipToRow(updatedRel));
    }

    return strength;
  }

  /**
   * Calculate recency score (exponential decay from last interaction)
   */
  private calculateRecency(interactions: Interaction[], now: Date): number {
    if (interactions.length === 0) return 0;

    // Find most recent interaction
    const mostRecent = interactions[0]!;
    const daysSince = (now.getTime() - mostRecent.occurredAt.getTime()) / (1000 * 60 * 60 * 24);

    // Exponential decay
    return Math.pow(this.config.decayFactor, daysSince);
  }

  /**
   * Calculate frequency score (interactions per time period)
   */
  private calculateFrequency(interactions: Interaction[], now: Date): number {
    if (interactions.length === 0) return 0;

    // Count interactions in last 90 days
    const cutoff = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
    const recentCount = interactions.filter(i => i.occurredAt >= cutoff).length;

    // Normalize: ~weekly contact (12 in 90 days) = 1.0
    const normalized = Math.min(recentCount / 12, 1.0);

    return normalized;
  }

  /**
   * Calculate intimacy score (depth of interactions)
   */
  private calculateIntimacy(interactions: Interaction[]): number {
    if (interactions.length === 0) return 0;

    // Weight interactions by their intimacy weight
    let totalWeight = 0;
    let count = 0;

    for (const interaction of interactions.slice(0, 100)) { // Last 100 interactions
      totalWeight += interaction.weight;
      count++;
    }

    // Average weight normalized
    return count > 0 ? totalWeight / count : 0;
  }

  /**
   * Calculate reciprocity score (balance of give/take)
   */
  private calculateReciprocity(contactId: string): number {
    const outbound = (this.stmts.countOutbound.get(contactId) as { count: number }).count;
    const inbound = (this.stmts.countInbound.get(contactId) as { count: number }).count;

    const total = outbound + inbound;
    if (total === 0) return 0.5; // Neutral

    // Perfect reciprocity = 0.5 ratio
    const ratio = outbound / total;

    // Score: 1.0 at 50/50, decreasing as imbalance grows
    return 1 - Math.abs(0.5 - ratio) * 2;
  }

  // ============================================================================
  // Tier Assignment (Dunbar Numbers)
  // ============================================================================

  /**
   * Calculate tier based on strength score
   */
  private calculateTier(strength: number): Tier {
    for (const threshold of this.config.tierThresholds) {
      if (strength >= threshold.minStrength) {
        return threshold.name;
      }
    }
    return 'acquaintance';
  }

  /**
   * Recalculate all tiers (enforces Dunbar limits)
   */
  recalculateTiers(): Map<string, Tier> {
    const contacts = this.contactStorage.list({ limit: 10000 });
    const tierAssignments = new Map<string, Tier>();

    // Sort by relationship strength
    contacts.sort((a, b) =>
      (b.relationshipStrength ?? 0) - (a.relationshipStrength ?? 0)
    );

    const tierCounts: Record<Tier, number> = {
      inner_circle: 0,
      close: 0,
      active: 0,
      familiar: 0,
      acquaintance: 0,
    };

    for (const contact of contacts) {
      const strength = contact.relationshipStrength ?? 0;
      let assignedTier: Tier = 'acquaintance';

      // Find highest tier that contact qualifies for AND has capacity
      for (const threshold of this.config.tierThresholds) {
        if (strength >= threshold.minStrength) {
          if (threshold.maxCount === null || tierCounts[threshold.name]! < threshold.maxCount) {
            assignedTier = threshold.name;
            break;
          }
        }
      }

      tierCounts[assignedTier]!++;
      tierAssignments.set(contact.id, assignedTier);

      // Update contact if tier changed
      if (contact.tier !== assignedTier) {
        this.contactStorage.updateStrength(contact.id, strength, assignedTier);
      }
    }

    return tierAssignments;
  }

  /**
   * Get tier statistics
   */
  getTierStats(): Record<Tier, { count: number; limit: number | null; contacts: Contact[] }> {
    const stats: Record<Tier, { count: number; limit: number | null; contacts: Contact[] }> = {
      inner_circle: { count: 0, limit: 5, contacts: [] },
      close: { count: 0, limit: 15, contacts: [] },
      active: { count: 0, limit: 50, contacts: [] },
      familiar: { count: 0, limit: 150, contacts: [] },
      acquaintance: { count: 0, limit: null, contacts: [] },
    };

    for (const tier of Object.keys(stats) as Tier[]) {
      const contacts = this.contactStorage.getByTier(tier);
      stats[tier].count = contacts.length;
      stats[tier].contacts = contacts;
    }

    return stats;
  }

  // ============================================================================
  // Network Analysis
  // ============================================================================

  /**
   * Get mutual connections between two contacts
   */
  getMutualConnections(contactId1: string, contactId2: string): Contact[] {
    const rel1 = this.getRelationships(contactId1);
    const rel2 = this.getRelationships(contactId2);

    const connections1 = new Set(rel1.map(r =>
      r.sourceId === contactId1 ? r.targetId : r.sourceId
    ));

    const mutualIds: string[] = [];
    for (const r of rel2) {
      const otherId = r.sourceId === contactId2 ? r.targetId : r.sourceId;
      if (connections1.has(otherId)) {
        mutualIds.push(otherId);
      }
    }

    return mutualIds
      .map(id => this.contactStorage.get(id))
      .filter((c): c is Contact => c !== null);
  }

  /**
   * Suggest introductions between contacts
   */
  suggestIntroductions(contactId: string): Array<{
    contact: Contact;
    suggestedTo: Contact;
    reason: string;
    confidence: number;
  }> {
    const suggestions: Array<{
      contact: Contact;
      suggestedTo: Contact;
      reason: string;
      confidence: number;
    }> = [];

    const contact = this.contactStorage.get(contactId);
    if (!contact) return suggestions;

    const relationships = this.getRelationships(contactId);

    // Find contacts who might benefit from knowing each other
    for (let i = 0; i < relationships.length; i++) {
      for (let j = i + 1; j < relationships.length; j++) {
        const rel1 = relationships[i]!;
        const rel2 = relationships[j]!;

        const id1 = rel1.sourceId === contactId ? rel1.targetId : rel1.sourceId;
        const id2 = rel2.sourceId === contactId ? rel2.targetId : rel2.sourceId;

        const contact1 = this.contactStorage.get(id1);
        const contact2 = this.contactStorage.get(id2);

        if (!contact1 || !contact2) continue;

        // Check if they're already connected
        const mutual = this.getMutualConnections(id1, id2);
        if (mutual.some(m => m.id === contactId)) continue; // Already know each other through this contact

        // Check for commonalities
        const sharedOrg = contact1.organization && contact1.organization === contact2.organization;
        const sharedTags = contact1.tags.filter(t => contact2.tags.includes(t));

        if (sharedOrg || sharedTags.length > 0) {
          suggestions.push({
            contact: contact1,
            suggestedTo: contact2,
            reason: sharedOrg
              ? `Both work at ${contact1.organization}`
              : `Shared interests: ${sharedTags.join(', ')}`,
            confidence: sharedOrg ? 0.8 : 0.6 + sharedTags.length * 0.1,
          });
        }
      }
    }

    // Sort by confidence
    suggestions.sort((a, b) => b.confidence - a.confidence);

    return suggestions.slice(0, 10);
  }

  // ============================================================================
  // Row Conversion
  // ============================================================================

  private relationshipToRow(rel: Relationship): Record<string, unknown> {
    return {
      id: rel.id,
      source_id: rel.sourceId,
      target_id: rel.targetId,
      type: rel.type,
      label: rel.label ?? null,
      strength_overall: rel.strength.overall,
      strength_recency: rel.strength.recency,
      strength_frequency: rel.strength.frequency,
      strength_intimacy: rel.strength.intimacy,
      strength_reciprocity: rel.strength.reciprocity,
      context: JSON.stringify(rel.context),
      since: rel.since?.toISOString() ?? null,
      notes: rel.notes ?? null,
      valid_from: rel.validFrom.toISOString(),
      valid_to: rel.validTo?.toISOString() ?? null,
      source: rel.source,
      confidence: rel.confidence,
      metadata: rel.metadata ? JSON.stringify(rel.metadata) : null,
      created_at: rel.createdAt.toISOString(),
      updated_at: rel.updatedAt.toISOString(),
    };
  }

  private rowToRelationship(row: RelationshipRow): Relationship {
    return {
      id: row.id,
      sourceId: row.source_id,
      targetId: row.target_id,
      type: row.type as RelationshipType,
      label: row.label ?? undefined,
      strength: {
        overall: row.strength_overall ?? 0,
        recency: row.strength_recency ?? 0,
        frequency: row.strength_frequency ?? 0,
        intimacy: row.strength_intimacy ?? 0,
        reciprocity: row.strength_reciprocity ?? 0.5,
      },
      context: JSON.parse(row.context),
      since: row.since ? new Date(row.since) : undefined,
      notes: row.notes ?? undefined,
      validFrom: new Date(row.valid_from),
      validTo: row.valid_to ? new Date(row.valid_to) : undefined,
      source: row.source,
      confidence: row.confidence,
      metadata: row.metadata ? JSON.parse(row.metadata) : undefined,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
  }

  private interactionToRow(interaction: Interaction): Record<string, unknown> {
    return {
      id: interaction.id,
      contact_id: interaction.contactId,
      type: interaction.type,
      platform: interaction.platform,
      direction: interaction.direction,
      subject: interaction.subject ?? null,
      snippet: interaction.snippet ?? null,
      sentiment: interaction.sentiment ?? null,
      weight: interaction.weight,
      source_ref: interaction.sourceRef ?? null,
      participants: interaction.participants ? JSON.stringify(interaction.participants) : null,
      metadata: interaction.metadata ? JSON.stringify(interaction.metadata) : null,
      occurred_at: interaction.occurredAt.toISOString(),
      recorded_at: interaction.recordedAt.toISOString(),
    };
  }

  private rowToInteraction(row: InteractionRow): Interaction {
    return {
      id: row.id,
      contactId: row.contact_id,
      type: row.type as InteractionType,
      platform: row.platform,
      direction: row.direction as Interaction['direction'],
      subject: row.subject ?? undefined,
      snippet: row.snippet ?? undefined,
      sentiment: row.sentiment as Interaction['sentiment'],
      weight: row.weight,
      sourceRef: row.source_ref ?? undefined,
      participants: row.participants ? JSON.parse(row.participants) : undefined,
      metadata: row.metadata ? JSON.parse(row.metadata) : undefined,
      occurredAt: new Date(row.occurred_at),
      recordedAt: new Date(row.recorded_at),
    };
  }

  // ============================================================================
  // Configuration
  // ============================================================================

  updateConfig(config: Partial<StrengthConfig>): void {
    this.config = { ...this.config, ...config };
  }

  getConfig(): StrengthConfig {
    return { ...this.config };
  }
}
