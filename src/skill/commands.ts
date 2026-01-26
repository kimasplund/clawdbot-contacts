/**
 * Contact Skill Command Handler
 *
 * Maps natural language commands to contact operations.
 * Supports graduated autonomy levels (L0-L3).
 */

import { ContactStorage } from '../storage/contacts.js';
import { EntityResolutionService } from '../services/entity-resolution.js';
import { RelationshipEngine } from '../services/relationship-engine.js';
import { AIService } from '../services/ai-service.js';
import { Neo4jService, type GraphPath, type ContactNode } from '../services/neo4j-service.js';
import { TimescaleService, type ContactActivity, type InteractionStats, type InteractionEvent } from '../services/timescale-service.js';
import { AdapterRegistry, type PlatformAdapter } from '../adapters/base.js';
import type {
  Contact,
  ContactInput,
  Relationship,
  Interaction,
  Suggestion,
  SearchResult,
  SearchOptions,
  Tier,
  RelationshipType,
  AutonomyLevel,
  Settings,
  CommandContext,
  MatchCandidate,
  NetworkGraph,
  NetworkNode,
  NetworkEdge,
} from '../types/index.js';

// ============================================================================
// Command Result Types
// ============================================================================

export interface CommandResult<T = void> {
  success: boolean;
  data?: T;
  message?: string;
  error?: string;
}

export interface AddResult {
  contact: Contact;
  duplicates?: MatchCandidate[];
  merged?: boolean;
}

export interface ListResult {
  contacts: Contact[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ViewResult {
  contact: Contact;
  relationships: Relationship[];
  recentInteractions: Interaction[];
  suggestions: Suggestion[];
}

export interface SearchResultData {
  query: string;
  results: SearchResult[];
  count: number;
}

export interface NetworkResult {
  graph: NetworkGraph;
  centralContact: Contact;
}

export interface TriageResult {
  suggestions: Suggestion[];
  byType: Record<string, Suggestion[]>;
  total: number;
}

export interface SyncResult {
  platform: string;
  contactsImported: number;
  contactsUpdated: number;
  errors: string[];
}

export interface MergeResult {
  mergedContact: Contact;
  sourceId: string;
  targetId: string;
}

export interface SettingsResult {
  settings: Settings;
  adapters: Array<{
    platform: string;
    name: string;
    connected: boolean;
  }>;
}

// ============================================================================
// Command Handler
// ============================================================================

export class ContactCommandHandler {
  private storage: ContactStorage;
  private entityResolution: EntityResolutionService;
  private relationshipEngine: RelationshipEngine;
  private aiService: AIService;
  private neo4jService: Neo4jService | undefined;
  private timescaleService: TimescaleService | undefined;
  private adapterRegistry: AdapterRegistry;
  private settings: Settings;
  private context: CommandContext;

  constructor(
    storage: ContactStorage,
    entityResolution: EntityResolutionService,
    relationshipEngine: RelationshipEngine,
    aiService: AIService,
    adapterRegistry: AdapterRegistry,
    settings?: Partial<Settings>,
    neo4jService?: Neo4jService,
    timescaleService?: TimescaleService
  ) {
    this.storage = storage;
    this.entityResolution = entityResolution;
    this.relationshipEngine = relationshipEngine;
    this.aiService = aiService;
    this.neo4jService = neo4jService;
    this.timescaleService = timescaleService;
    this.adapterRegistry = adapterRegistry;

    this.settings = {
      autonomyLevel: 'L0',
      autoMergeThreshold: 0.95,
      autoTagEnabled: true,
      relationshipDecayEnabled: true,
      syncOnStartup: false,
      enabledPlatforms: ['email'],
      defaultTier: 'acquaintance',
      privacyMode: 'full',
      ...settings,
    };

    this.context = {
      activeContactId: undefined,
      lastSearchQuery: undefined,
      lastSearchResults: undefined,
      conversationHistory: [],
    };
  }

  // ============================================================================
  // CRUD Commands
  // ============================================================================

  /**
   * /contacts add - Create a new contact
   */
  async add(input: ContactInput): Promise<CommandResult<AddResult>> {
    try {
      // Check for duplicates
      const matches = await this.entityResolution.findMatches(input);
      const highConfidence = matches.filter(m => m.confidence >= this.settings.autoMergeThreshold);

      // Auto-merge if autonomy level allows
      if (highConfidence.length > 0 && this.settings.autonomyLevel !== 'L0') {
        const existing = this.storage.get(highConfidence[0]!.contactId);
        if (existing) {
          // Merge into existing contact
          const merged = await this.entityResolution.mergeContacts({
            sourceId: 'temp',
            targetId: existing.id,
            strategy: 'merge_fields',
            fieldResolutions: {},
            confirmedBy: 'auto',
            confidence: highConfidence[0]!.confidence,
          });

          return {
            success: true,
            data: { contact: merged, duplicates: matches, merged: true },
            message: `Contact merged with existing: ${existing.displayName}`,
          };
        }
      }

      // Create new contact
      const contact = this.storage.create(input);

      // Index for semantic search
      await this.aiService.indexContact(contact);

      // Auto-tag if enabled
      if (this.settings.autoTagEnabled) {
        const suggestedTags = await this.aiService.suggestTags(contact);
        if (suggestedTags.length > 0) {
          this.storage.update(contact.id, {
            // @ts-expect-error - suggestedTags
            suggestedTags,
          });
        }
      }

      // Set context
      this.context.activeContactId = contact.id;

      return {
        success: true,
        data: {
          contact,
          duplicates: matches.length > 0 ? matches : undefined,
        },
        message: `Contact created: ${contact.displayName}`,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to create contact',
      };
    }
  }

  /**
   * /contacts list - List contacts with filtering
   */
  async list(options: {
    page?: number;
    pageSize?: number;
    tier?: Tier;
    tag?: string;
    organization?: string;
    isStarred?: boolean;
    isArchived?: boolean;
  } = {}): Promise<CommandResult<ListResult>> {
    const page = options.page ?? 1;
    const pageSize = options.pageSize ?? 20;
    const offset = (page - 1) * pageSize;

    let contacts: Contact[];

    if (options.tier) {
      contacts = this.storage.getByTier(options.tier);
    } else if (options.tag) {
      contacts = this.storage.getByTag(options.tag);
    } else {
      contacts = this.storage.list({
        limit: pageSize,
        offset,
        includeArchived: options.isArchived === true,
      });
    }

    // Apply additional filters
    if (options.organization) {
      contacts = contacts.filter(c =>
        c.organization?.toLowerCase().includes(options.organization!.toLowerCase())
      );
    }
    // Apply starred/archived filters
    if (options.isStarred !== undefined) {
      contacts = contacts.filter(c => c.isStarred === options.isStarred);
    }
    if (options.isArchived !== undefined) {
      contacts = contacts.filter(c => c.isArchived === options.isArchived);
    }

    const total = this.storage.count(options.isArchived === true);

    return {
      success: true,
      data: {
        contacts: contacts.slice(0, pageSize),
        total,
        page,
        pageSize,
      },
      message: `Found ${contacts.length} contacts`,
    };
  }

  /**
   * /contacts view <id> - View a specific contact with details
   */
  async view(contactId: string): Promise<CommandResult<ViewResult>> {
    const contact = this.storage.get(contactId);
    if (!contact) {
      return {
        success: false,
        error: `Contact not found: ${contactId}`,
      };
    }

    const relationships = this.relationshipEngine.getRelationships(contactId);
    const recentInteractions = this.relationshipEngine.getInteractions(contactId, 10);
    const suggestions = (await this.aiService.generateSuggestions())
      .filter(s => s.contactId === contactId)
      .slice(0, 5);

    // Record view in TimescaleDB for interaction tracking
    if (this.timescaleService?.isConnected()) {
      try {
        await this.timescaleService.recordView(contactId);
      } catch (error) {
        console.warn('Failed to record view in TimescaleDB:', error);
      }
    }

    // Set context
    this.context.activeContactId = contactId;

    return {
      success: true,
      data: {
        contact,
        relationships,
        recentInteractions,
        suggestions,
      },
      message: `Viewing: ${contact.displayName}`,
    };
  }

  /**
   * /contacts edit <id> - Update a contact
   */
  async edit(
    contactId: string,
    updates: Partial<ContactInput>
  ): Promise<CommandResult<Contact>> {
    const updated = this.storage.update(contactId, updates);
    if (!updated) {
      return {
        success: false,
        error: `Contact not found: ${contactId}`,
      };
    }

    // Re-index for semantic search
    await this.aiService.indexContact(updated);

    return {
      success: true,
      data: updated,
      message: `Contact updated: ${updated.displayName}`,
    };
  }

  /**
   * /contacts delete <id> - Delete a contact
   */
  async delete(contactId: string): Promise<CommandResult<void>> {
    const contact = this.storage.get(contactId);
    if (!contact) {
      return {
        success: false,
        error: `Contact not found: ${contactId}`,
      };
    }

    // Require confirmation at L0
    if (this.settings.autonomyLevel === 'L0') {
      return {
        success: false,
        error: `Delete requires confirmation. Set autonomy to L1+ or explicitly confirm deletion of ${contact.displayName}`,
      };
    }

    const deleted = this.storage.delete(contactId);
    if (!deleted) {
      return { success: false, error: 'Failed to delete contact' };
    }

    // Remove from index
    await this.aiService.removeFromIndex(contactId);

    // Clear context if this was active contact
    if (this.context.activeContactId === contactId) {
      this.context.activeContactId = undefined;
    }

    return {
      success: true,
      message: `Contact deleted: ${contact.displayName}`,
    };
  }

  // ============================================================================
  // Search Commands
  // ============================================================================

  /**
   * /contacts search <query> - Semantic search
   */
  async search(
    query: string,
    options?: Partial<SearchOptions>
  ): Promise<CommandResult<SearchResultData>> {
    const searchOptions: SearchOptions = {
      query,
      limit: 20,
      offset: 0,
      sort: 'relevance',
      includeArchived: false,
      ...options,
    };

    const results = await this.aiService.search(searchOptions);

    // Update context
    this.context.lastSearchQuery = query;
    this.context.lastSearchResults = results.map(r => r.contact.id);

    return {
      success: true,
      data: {
        query,
        results,
        count: results.length,
      },
      message: `Found ${results.length} contacts matching "${query}"`,
    };
  }

  /**
   * /contacts find <identifier> - Find by exact identifier
   */
  async find(
    type: string,
    value: string
  ): Promise<CommandResult<Contact | null>> {
    const contact = this.storage.findByIdentifier(type, value);

    if (contact) {
      this.context.activeContactId = contact.id;
    }

    return {
      success: true,
      data: contact,
      message: contact
        ? `Found: ${contact.displayName}`
        : `No contact found with ${type}: ${value}`,
    };
  }

  // ============================================================================
  // Relationship Commands
  // ============================================================================

  /**
   * /contacts relate <id1> <id2> - Create relationship
   */
  async relate(
    sourceId: string,
    targetId: string,
    type: RelationshipType,
    options: {
      label?: string;
      context?: string[];
      since?: Date;
      notes?: string;
    } = {}
  ): Promise<CommandResult<Relationship>> {
    const source = this.storage.get(sourceId);
    const target = this.storage.get(targetId);

    if (!source || !target) {
      return {
        success: false,
        error: `Contact not found: ${!source ? sourceId : targetId}`,
      };
    }

    // Create relationship in SQLite
    const relationship = this.relationshipEngine.createRelationship({
      sourceId,
      targetId,
      type,
      label: options.label,
      context: options.context,
      since: options.since,
      notes: options.notes,
      source: 'user',
    });

    // Also store in Neo4j for graph queries
    if (this.neo4jService?.isConnected()) {
      try {
        // Ensure both contacts are in the graph
        await this.neo4jService.upsertContact(source);
        await this.neo4jService.upsertContact(target);
        // Create the relationship
        await this.neo4jService.upsertRelationship(relationship);
      } catch (error) {
        console.warn('Failed to store relationship in Neo4j:', error);
      }
    }

    const labelSuffix = options.label ? ` [${options.label}]` : '';
    return {
      success: true,
      data: relationship,
      message: `Relationship created: ${source.displayName} → ${target.displayName} (${type}${labelSuffix})`,
    };
  }

  /**
   * /contacts network <id> - Get contact's network
   */
  async network(contactId: string): Promise<CommandResult<NetworkResult>> {
    const contact = this.storage.get(contactId);
    if (!contact) {
      return {
        success: false,
        error: `Contact not found: ${contactId}`,
      };
    }

    const relationships = this.relationshipEngine.getRelationships(contactId);

    // Build graph
    const nodes: NetworkNode[] = [{ contact, degree: relationships.length }];
    const edges: NetworkEdge[] = [];
    const seenIds = new Set<string>([contactId]);

    for (const rel of relationships) {
      const otherId = rel.sourceId === contactId ? rel.targetId : rel.sourceId;
      const other = this.storage.get(otherId);

      if (other && !seenIds.has(otherId)) {
        seenIds.add(otherId);
        const otherRels = this.relationshipEngine.getRelationships(otherId);
        nodes.push({ contact: other, degree: otherRels.length });
      }

      edges.push({
        source: rel.sourceId,
        target: rel.targetId,
        relationship: rel,
        weight: rel.strength.overall,
      });
    }

    const graph: NetworkGraph = {
      nodes,
      edges,
      stats: {
        totalNodes: nodes.length,
        totalEdges: edges.length,
        avgDegree: edges.length * 2 / nodes.length,
        density: (2 * edges.length) / (nodes.length * (nodes.length - 1)) || 0,
        clusters: 1, // Simple implementation
      },
    };

    return {
      success: true,
      data: { graph, centralContact: contact },
      message: `Network for ${contact.displayName}: ${nodes.length} contacts, ${edges.length} relationships`,
    };
  }

  // ============================================================================
  // AI Commands
  // ============================================================================

  /**
   * /contacts suggest - Get AI suggestions
   */
  async suggest(): Promise<CommandResult<Suggestion[]>> {
    const suggestions = await this.aiService.generateSuggestions();

    return {
      success: true,
      data: suggestions,
      message: `${suggestions.length} suggestions generated`,
    };
  }

  /**
   * /contacts triage - Smart triage of contacts
   */
  async triage(): Promise<CommandResult<TriageResult>> {
    const suggestions = await this.aiService.generateSuggestions();

    // Group by type
    const byType: Record<string, Suggestion[]> = {};
    for (const suggestion of suggestions) {
      if (!byType[suggestion.type]) {
        byType[suggestion.type] = [];
      }
      byType[suggestion.type]!.push(suggestion);
    }

    return {
      success: true,
      data: {
        suggestions,
        byType,
        total: suggestions.length,
      },
      message: `Triage complete: ${suggestions.length} items need attention`,
    };
  }

  /**
   * /contacts analyze <id> - Analyze a contact
   */
  async analyze(contactId: string): Promise<CommandResult<{
    contact: Contact;
    suggestedTags: string[];
    strengthAnalysis: {
      overall: number;
      trend: 'increasing' | 'stable' | 'decreasing';
      dimensions: {
        recency: number;
        frequency: number;
        intimacy: number;
        reciprocity: number;
      };
    };
  }>> {
    const contact = this.storage.get(contactId);
    if (!contact) {
      return {
        success: false,
        error: `Contact not found: ${contactId}`,
      };
    }

    const suggestedTags = await this.aiService.suggestTags(contact);
    const strength = this.relationshipEngine.recalculateStrength(contactId);

    // Determine trend (would need historical data for real implementation)
    const trend = 'stable' as const;

    return {
      success: true,
      data: {
        contact,
        suggestedTags,
        strengthAnalysis: {
          overall: strength.overall,
          trend,
          dimensions: {
            recency: strength.recency,
            frequency: strength.frequency,
            intimacy: strength.intimacy,
            reciprocity: strength.reciprocity,
          },
        },
      },
      message: `Analysis for ${contact.displayName}: strength ${(strength.overall * 100).toFixed(0)}%`,
    };
  }

  // ============================================================================
  // Sync Commands
  // ============================================================================

  /**
   * /contacts sync <platform> - Sync from a platform
   */
  async sync(platform?: string): Promise<CommandResult<SyncResult[]>> {
    const results: SyncResult[] = [];

    const adapters = platform
      ? [this.adapterRegistry.get(platform)].filter((a): a is PlatformAdapter => a !== undefined)
      : this.adapterRegistry.getConnected();

    if (adapters.length === 0) {
      return {
        success: false,
        error: platform
          ? `Platform not found or not connected: ${platform}`
          : 'No connected adapters',
      };
    }

    for (const adapter of adapters) {
      try {
        await adapter.syncIncremental();
        const status = adapter.getSyncStatus();

        results.push({
          platform: adapter.platform,
          contactsImported: status.contactsImported,
          contactsUpdated: status.contactsUpdated,
          errors: status.errors.map(e => e.message),
        });
      } catch (error) {
        results.push({
          platform: adapter.platform,
          contactsImported: 0,
          contactsUpdated: 0,
          errors: [error instanceof Error ? error.message : 'Sync failed'],
        });
      }
    }

    const totalImported = results.reduce((sum, r) => sum + r.contactsImported, 0);

    return {
      success: true,
      data: results,
      message: `Synced ${totalImported} contacts from ${results.length} platform(s)`,
    };
  }

  // ============================================================================
  // Merge Commands
  // ============================================================================

  /**
   * /contacts merge <id1> <id2> - Merge two contacts
   */
  async merge(
    sourceId: string,
    targetId: string,
    options: {
      strategy?: 'keep_source' | 'keep_target' | 'merge_fields';
    } = {}
  ): Promise<CommandResult<MergeResult>> {
    const source = this.storage.get(sourceId);
    const target = this.storage.get(targetId);

    if (!source || !target) {
      return {
        success: false,
        error: `Contact not found: ${!source ? sourceId : targetId}`,
      };
    }

    // Require confirmation at L0
    if (this.settings.autonomyLevel === 'L0') {
      return {
        success: false,
        error: `Merge requires confirmation. Merging ${source.displayName} into ${target.displayName}. Set autonomy to L1+ or explicitly confirm.`,
      };
    }

    const merged = await this.entityResolution.mergeContacts({
      sourceId,
      targetId,
      strategy: options.strategy ?? 'merge_fields',
      fieldResolutions: {},
      confirmedBy: 'user',
      confidence: 1.0,
    });

    // Re-index merged contact
    await this.aiService.indexContact(merged);

    return {
      success: true,
      data: {
        mergedContact: merged,
        sourceId,
        targetId,
      },
      message: `Merged ${source.displayName} into ${target.displayName}`,
    };
  }

  /**
   * /contacts duplicates - Find potential duplicates
   */
  async duplicates(): Promise<CommandResult<Array<{
    contact: Contact;
    candidates: MatchCandidate[];
  }>>> {
    const duplicates = await this.entityResolution.findAllDuplicates({
      limit: 20,
    });

    return {
      success: true,
      data: duplicates,
      message: `Found ${duplicates.length} potential duplicates`,
    };
  }

  // ============================================================================
  // Settings Commands
  // ============================================================================

  /**
   * /contacts settings - Get current settings
   */
  getSettings(): CommandResult<SettingsResult> {
    const adapters = this.adapterRegistry.getAll().map(a => ({
      platform: a.platform,
      name: a.name,
      connected: a.isConnected(),
    }));

    return {
      success: true,
      data: {
        settings: { ...this.settings },
        adapters,
      },
    };
  }

  /**
   * /contacts autonomy <level> - Set autonomy level
   */
  setAutonomy(level: AutonomyLevel): CommandResult<void> {
    this.settings.autonomyLevel = level;
    return {
      success: true,
      message: `Autonomy level set to ${level}`,
    };
  }

  /**
   * Update settings
   */
  updateSettings(updates: Partial<Settings>): CommandResult<Settings> {
    this.settings = { ...this.settings, ...updates };
    return {
      success: true,
      data: { ...this.settings },
      message: 'Settings updated',
    };
  }

  // ============================================================================
  // Context Management
  // ============================================================================

  /**
   * Get current context
   */
  getContext(): CommandContext {
    return { ...this.context };
  }

  /**
   * Add to conversation history
   */
  addToHistory(role: 'user' | 'assistant', content: string): void {
    this.context.conversationHistory.push({ role, content });

    // Keep last 10 turns
    if (this.context.conversationHistory.length > 20) {
      this.context.conversationHistory = this.context.conversationHistory.slice(-20);
    }
  }

  /**
   * Set active contact
   */
  setActiveContact(contactId: string): void {
    this.context.activeContactId = contactId;
  }

  /**
   * Clear context
   */
  clearContext(): void {
    this.context = {
      activeContactId: undefined,
      lastSearchQuery: undefined,
      lastSearchResults: undefined,
      conversationHistory: [],
    };
  }

  // ============================================================================
  // Tier Commands
  // ============================================================================

  /**
   * /contacts tiers - Get tier statistics
   */
  getTierStats(): CommandResult<Record<Tier, {
    count: number;
    limit: number | null;
    contacts: Contact[];
  }>> {
    const stats = this.relationshipEngine.getTierStats();

    return {
      success: true,
      data: stats,
      message: `Tier breakdown: ${Object.entries(stats).map(([t, s]) => `${t}: ${s.count}`).join(', ')}`,
    };
  }

  /**
   * /contacts recalculate-tiers - Recalculate all tiers
   */
  recalculateTiers(): CommandResult<Map<string, Tier>> {
    const assignments = this.relationshipEngine.recalculateTiers();

    return {
      success: true,
      data: assignments,
      message: `Recalculated tiers for ${assignments.size} contacts`,
    };
  }

  // ============================================================================
  // Import/Export
  // ============================================================================

  /**
   * /contacts export - Export contacts (vCard format)
   */
  async exportVCard(contactIds?: string[]): Promise<CommandResult<string>> {
    const contacts = contactIds
      ? contactIds.map(id => this.storage.get(id)).filter((c): c is Contact => c !== null)
      : this.storage.list({ limit: 10000 });

    const vcards: string[] = [];

    for (const contact of contacts) {
      const vcard = this.contactToVCard(contact);
      vcards.push(vcard);
    }

    return {
      success: true,
      data: vcards.join('\n'),
      message: `Exported ${contacts.length} contacts`,
    };
  }

  /**
   * Convert contact to vCard format
   */
  private contactToVCard(contact: Contact): string {
    const lines: string[] = [
      'BEGIN:VCARD',
      'VERSION:4.0',
      `UID:${contact.id}`,
      `FN:${contact.displayName}`,
    ];

    // Name
    const nameParts = [
      contact.familyName || '',
      contact.givenName || '',
      (contact.additionalNames || []).join(','),
      contact.prefix || '',
      contact.suffix || '',
    ];
    lines.push(`N:${nameParts.join(';')}`);

    if (contact.nickname) {
      lines.push(`NICKNAME:${contact.nickname}`);
    }

    // Organization
    if (contact.organization) {
      const orgParts = [contact.organization, contact.department || ''].filter(Boolean);
      lines.push(`ORG:${orgParts.join(';')}`);
    }
    if (contact.jobTitle) {
      lines.push(`TITLE:${contact.jobTitle}`);
    }

    // Identifiers
    for (const ident of contact.identifiers) {
      if (ident.type === 'email') {
        const type = ident.label?.toUpperCase() || 'WORK';
        lines.push(`EMAIL;TYPE=${type}:${ident.value}`);
      } else if (ident.type === 'phone') {
        const type = ident.label?.toUpperCase() || 'CELL';
        lines.push(`TEL;TYPE=${type}:${ident.value}`);
      }
    }

    // Addresses
    for (const addr of contact.addresses) {
      const type = addr.type?.toUpperCase() || 'WORK';
      const adrParts = [
        '', // PO Box
        '', // Extended Address
        addr.streetAddress || '',
        addr.locality || '',
        addr.region || '',
        addr.postalCode || '',
        addr.country || '',
      ];
      lines.push(`ADR;TYPE=${type}:${adrParts.join(';')}`);
    }

    // Birthday
    if (contact.birthday) {
      lines.push(`BDAY:${contact.birthday.toISOString().split('T')[0]}`);
    }

    // Notes
    if (contact.notes) {
      lines.push(`NOTE:${contact.notes.replace(/\n/g, '\\n')}`);
    }

    // Categories/Tags
    if (contact.tags.length > 0) {
      lines.push(`CATEGORIES:${contact.tags.join(',')}`);
    }

    // Timestamps
    lines.push(`REV:${contact.updatedAt.toISOString()}`);

    lines.push('END:VCARD');

    return lines.join('\r\n');
  }

  // ============================================================================
  // Stats
  // ============================================================================

  /**
   * /contacts stats - Get overall statistics
   */
  async getStats(): Promise<CommandResult<{
    totalContacts: number;
    byTier: Record<Tier, number>;
    bySource: Record<string, number>;
    totalRelationships: number;
    totalInteractions: number;
    indexedContacts: number;
  }>> {
    const total = this.storage.count();
    const tierStats = this.relationshipEngine.getTierStats();
    const indexStats = await this.aiService.getIndexStats();

    const byTier: Record<Tier, number> = {
      inner_circle: tierStats.inner_circle.count,
      close: tierStats.close.count,
      active: tierStats.active.count,
      familiar: tierStats.familiar.count,
      acquaintance: tierStats.acquaintance.count,
    };

    // Count by source
    const contacts = this.storage.list({ limit: 10000 });
    const bySource: Record<string, number> = {};
    for (const contact of contacts) {
      bySource[contact.source] = (bySource[contact.source] || 0) + 1;
    }

    // Get TimescaleDB stats if available
    let timescaleStats: { totalInteractions: number } | null = null;
    if (this.timescaleService?.isConnected()) {
      try {
        timescaleStats = await this.timescaleService.getOverallStats();
      } catch {
        // Ignore
      }
    }

    // Get Neo4j stats if available
    let graphStats: { totalEdges: number } | null = null;
    if (this.neo4jService?.isConnected()) {
      try {
        graphStats = await this.neo4jService.getGraphStats();
      } catch {
        // Ignore
      }
    }

    return {
      success: true,
      data: {
        totalContacts: total,
        byTier,
        bySource,
        totalRelationships: graphStats?.totalEdges ?? 0,
        totalInteractions: timescaleStats?.totalInteractions ?? 0,
        indexedContacts: indexStats.totalIndexed,
      },
    };
  }

  // ============================================================================
  // Neo4j Graph Queries
  // ============================================================================

  /**
   * Find degrees of separation between two contacts
   */
  async findDegreesOfSeparation(
    contact1Id: string,
    contact2Id: string
  ): Promise<CommandResult<{
    path: GraphPath | null;
    degrees: number;
  }>> {
    if (!this.neo4jService?.isConnected()) {
      return {
        success: false,
        error: 'Neo4j graph database is not available',
      };
    }

    const contact1 = this.storage.get(contact1Id);
    const contact2 = this.storage.get(contact2Id);

    if (!contact1 || !contact2) {
      return {
        success: false,
        error: `Contact not found: ${!contact1 ? contact1Id : contact2Id}`,
      };
    }

    try {
      const path = await this.neo4jService.findShortestPath(contact1Id, contact2Id);

      if (!path) {
        return {
          success: true,
          data: { path: null, degrees: -1 },
          message: `No connection found between ${contact1.displayName} and ${contact2.displayName}`,
        };
      }

      return {
        success: true,
        data: { path, degrees: path.length },
        message: `${contact1.displayName} is ${path.length} degree(s) from ${contact2.displayName}`,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to find path',
      };
    }
  }

  /**
   * Find who knows a contact (directly or through connections)
   */
  async whoKnows(
    contactId: string,
    depth: number = 1
  ): Promise<CommandResult<ContactNode[]>> {
    if (!this.neo4jService?.isConnected()) {
      return {
        success: false,
        error: 'Neo4j graph database is not available',
      };
    }

    const contact = this.storage.get(contactId);
    if (!contact) {
      return {
        success: false,
        error: `Contact not found: ${contactId}`,
      };
    }

    try {
      const knowers = await this.neo4jService.whoKnows(contactId, depth);

      return {
        success: true,
        data: knowers,
        message: `Found ${knowers.length} contact(s) who know ${contact.displayName}`,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to query graph',
      };
    }
  }

  /**
   * Get mutual connections between two contacts
   */
  async getMutualConnections(
    contact1Id: string,
    contact2Id: string
  ): Promise<CommandResult<ContactNode[]>> {
    if (!this.neo4jService?.isConnected()) {
      return {
        success: false,
        error: 'Neo4j graph database is not available',
      };
    }

    const contact1 = this.storage.get(contact1Id);
    const contact2 = this.storage.get(contact2Id);

    if (!contact1 || !contact2) {
      return {
        success: false,
        error: `Contact not found: ${!contact1 ? contact1Id : contact2Id}`,
      };
    }

    try {
      const mutual = await this.neo4jService.getMutualConnections(contact1Id, contact2Id);

      return {
        success: true,
        data: mutual,
        message: `Found ${mutual.length} mutual connection(s) between ${contact1.displayName} and ${contact2.displayName}`,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to query graph',
      };
    }
  }

  /**
   * Find who could introduce two contacts
   */
  async findIntroducers(
    contact1Id: string,
    contact2Id: string
  ): Promise<CommandResult<Array<{ introducer: ContactNode; path: GraphPath }>>> {
    if (!this.neo4jService?.isConnected()) {
      return {
        success: false,
        error: 'Neo4j graph database is not available',
      };
    }

    try {
      const introducers = await this.neo4jService.findIntroductionPaths(contact1Id, contact2Id);

      return {
        success: true,
        data: introducers,
        message: `Found ${introducers.length} potential introducer(s)`,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to find introducers',
      };
    }
  }

  /**
   * Get most connected contacts in the network
   */
  async getMostConnected(limit: number = 10): Promise<CommandResult<ContactNode[]>> {
    if (!this.neo4jService?.isConnected()) {
      return {
        success: false,
        error: 'Neo4j graph database is not available',
      };
    }

    try {
      const contacts = await this.neo4jService.getMostConnected(limit);

      return {
        success: true,
        data: contacts,
        message: `Top ${contacts.length} most connected contacts`,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to query graph',
      };
    }
  }

  // ============================================================================
  // TimescaleDB Interaction Tracking
  // ============================================================================

  /**
   * Record a contact view (for interaction tracking)
   */
  async recordView(contactId: string): Promise<CommandResult<string>> {
    if (!this.timescaleService?.isConnected()) {
      return {
        success: false,
        error: 'TimescaleDB is not available',
      };
    }

    try {
      const id = await this.timescaleService.recordView(contactId);
      return {
        success: true,
        data: id,
        message: 'View recorded',
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to record view',
      };
    }
  }

  /**
   * Record an interaction with a contact
   */
  async recordInteractionEvent(
    contactId: string,
    eventType: 'view' | 'message' | 'call' | 'email' | 'meeting',
    options: {
      direction?: 'inbound' | 'outbound' | 'bidirectional';
      platform?: string;
      subject?: string;
    } = {}
  ): Promise<CommandResult<string>> {
    if (!this.timescaleService?.isConnected()) {
      return {
        success: false,
        error: 'TimescaleDB is not available',
      };
    }

    const contact = this.storage.get(contactId);
    if (!contact) {
      return {
        success: false,
        error: `Contact not found: ${contactId}`,
      };
    }

    try {
      const id = await this.timescaleService.recordInteraction({
        contactId,
        eventType,
        direction: options.direction,
        platform: options.platform,
        subject: options.subject,
      });

      return {
        success: true,
        data: id,
        message: `Recorded ${eventType} interaction with ${contact.displayName}`,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to record interaction',
      };
    }
  }

  /**
   * Get contacts not interacted with in N days
   */
  async getStaleContacts(days: number): Promise<CommandResult<ContactActivity[]>> {
    if (!this.timescaleService?.isConnected()) {
      return {
        success: false,
        error: 'TimescaleDB is not available',
      };
    }

    try {
      const stale = await this.timescaleService.getStaleContacts(days);

      // Enrich with contact names
      const enriched = stale.map((activity) => {
        const contact = this.storage.get(activity.contactId);
        return {
          ...activity,
          displayName: contact?.displayName,
        };
      });

      return {
        success: true,
        data: enriched,
        message: `Found ${stale.length} contacts not interacted with in ${days} days`,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to get stale contacts',
      };
    }
  }

  /**
   * Get recently contacted contacts
   */
  async getRecentContacts(days: number = 7, limit: number = 20): Promise<CommandResult<ContactActivity[]>> {
    if (!this.timescaleService?.isConnected()) {
      return {
        success: false,
        error: 'TimescaleDB is not available',
      };
    }

    try {
      const recent = await this.timescaleService.getRecentContacts(days, limit);

      // Enrich with contact names
      const enriched = recent.map((activity) => {
        const contact = this.storage.get(activity.contactId);
        return {
          ...activity,
          displayName: contact?.displayName,
        };
      });

      return {
        success: true,
        data: enriched,
        message: `Found ${recent.length} contacts interacted with in the last ${days} days`,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to get recent contacts',
      };
    }
  }

  /**
   * Get interaction history for a contact
   */
  async getInteractionHistory(
    contactId: string,
    options: { limit?: number; eventTypes?: string[] } = {}
  ): Promise<CommandResult<InteractionEvent[]>> {
    if (!this.timescaleService?.isConnected()) {
      return {
        success: false,
        error: 'TimescaleDB is not available',
      };
    }

    const contact = this.storage.get(contactId);
    if (!contact) {
      return {
        success: false,
        error: `Contact not found: ${contactId}`,
      };
    }

    try {
      const history = await this.timescaleService.getInteractionHistory(contactId, {
        limit: options.limit ?? 50,
        eventTypes: options.eventTypes,
      });

      return {
        success: true,
        data: history,
        message: `Found ${history.length} interactions with ${contact.displayName}`,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to get interaction history',
      };
    }
  }

  /**
   * Get interaction statistics for a contact
   */
  async getInteractionStats(contactId: string): Promise<CommandResult<InteractionStats | null>> {
    if (!this.timescaleService?.isConnected()) {
      return {
        success: false,
        error: 'TimescaleDB is not available',
      };
    }

    const contact = this.storage.get(contactId);
    if (!contact) {
      return {
        success: false,
        error: `Contact not found: ${contactId}`,
      };
    }

    try {
      const stats = await this.timescaleService.getInteractionStats(contactId);

      if (!stats) {
        return {
          success: true,
          data: null,
          message: `No interactions recorded for ${contact.displayName}`,
        };
      }

      return {
        success: true,
        data: stats,
        message: `Interaction stats for ${contact.displayName}: ${stats.totalInteractions} total interactions`,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to get interaction stats',
      };
    }
  }
}
