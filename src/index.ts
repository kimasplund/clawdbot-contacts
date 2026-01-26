/**
 * @clawdbot/contacts - AI-powered Unified Contact Hub
 *
 * Manages contacts across multiple platforms with semantic search,
 * relationship tracking, entity resolution, and graduated autonomy.
 */

// Types
export * from './types/index.js';

// Storage
export {
  ContactDatabase,
  getDatabase,
  closeDatabase,
  type DatabaseOptions,
} from './storage/database.js';
export { ContactStorage } from './storage/contacts.js';

// Services
export {
  EntityResolutionService,
  type EntityResolutionConfig,
} from './services/entity-resolution.js';
export {
  RelationshipEngine,
  type StrengthConfig,
} from './services/relationship-engine.js';
export {
  AIService,
  type AIServiceConfig,
} from './services/ai-service.js';
export {
  Neo4jService,
  type Neo4jConfig,
  type GraphPath,
  type GraphStats,
  type ContactNode,
} from './services/neo4j-service.js';
export {
  TimescaleService,
  type TimescaleConfig,
  type InteractionEvent,
  type ContactActivity,
  type InteractionStats,
  type TimeRange,
} from './services/timescale-service.js';

// Adapters
export {
  BaseAdapter,
  AdapterRegistry,
  parseEmailAddress,
  parseFullName,
  normalizePhone,
  type PlatformAdapter,
  type ExtractOptions,
  type InteractionOptions,
} from './adapters/base.js';
export {
  EmailAdapter,
  extractContactFromEmail,
  extractContactsFromEmails,
} from './adapters/email.js';

// Future platform adapters (stubs)
export {
  WhatsAppAdapter,
  createWhatsAppAdapter,
} from './adapters/whatsapp.js';
export {
  DiscordAdapter,
  createDiscordAdapter,
} from './adapters/discord.js';
export {
  SlackAdapter,
  createSlackAdapter,
} from './adapters/slack.js';

// Skill Commands
export {
  ContactCommandHandler,
  type CommandResult,
  type AddResult,
  type ListResult,
  type ViewResult,
  type SearchResultData,
  type NetworkResult,
  type TriageResult,
  type SyncResult,
  type MergeResult,
  type SettingsResult,
} from './skill/commands.js';

// ============================================================================
// Main Contact Skill Class
// ============================================================================

import { ContactDatabase } from './storage/database.js';
import { ContactStorage } from './storage/contacts.js';
import { EntityResolutionService } from './services/entity-resolution.js';
import { RelationshipEngine } from './services/relationship-engine.js';
import { AIService } from './services/ai-service.js';
import { Neo4jService, type Neo4jConfig } from './services/neo4j-service.js';
import { TimescaleService, type TimescaleConfig } from './services/timescale-service.js';
import { AdapterRegistry } from './adapters/base.js';
import { EmailAdapter } from './adapters/email.js';
import { ContactCommandHandler } from './skill/commands.js';
import type { Settings, ContactInput, SearchOptions } from './types/index.js';

export interface ContactSkillOptions {
  /** Database path (null for in-memory) */
  dbPath?: string;
  /** Use in-memory database */
  inMemory?: boolean;
  /** ChromaDB server URL */
  chromaUrl?: string;
  /** Neo4j configuration */
  neo4j?: Partial<Neo4jConfig>;
  /** TimescaleDB configuration */
  timescale?: Partial<TimescaleConfig>;
  /** Enable Neo4j graph storage */
  enableNeo4j?: boolean;
  /** Enable TimescaleDB interaction tracking */
  enableTimescale?: boolean;
  /** Initial settings */
  settings?: Partial<Settings>;
}

/**
 * Main ContactSkill class
 *
 * Coordinates storage, services, and AI features for contact management.
 */
export class ContactSkill {
  private database: ContactDatabase;
  private storage: ContactStorage;
  private entityResolution: EntityResolutionService;
  private relationshipEngine: RelationshipEngine;
  private aiService: AIService;
  private neo4jService: Neo4jService | null = null;
  private timescaleService: TimescaleService | null = null;
  private adapterRegistry: AdapterRegistry;
  private commands: ContactCommandHandler;
  private initialized = false;

  constructor(options: ContactSkillOptions = {}) {

    // Initialize database
    this.database = new ContactDatabase({
      path: options.dbPath,
      inMemory: options.inMemory,
    });

    // Initialize storage
    this.storage = new ContactStorage(this.database);

    // Initialize services
    this.entityResolution = new EntityResolutionService(this.storage);
    this.relationshipEngine = new RelationshipEngine(this.storage, this.database);
    this.aiService = new AIService(
      this.storage,
      this.relationshipEngine,
      { chromaUrl: options.chromaUrl }
    );

    // Initialize optional services
    if (options.enableNeo4j !== false) {
      this.neo4jService = new Neo4jService(options.neo4j);
    }
    if (options.enableTimescale !== false) {
      this.timescaleService = new TimescaleService(options.timescale);
    }

    // Initialize adapter registry
    this.adapterRegistry = new AdapterRegistry();
    this.adapterRegistry.register(new EmailAdapter());

    // Initialize command handler
    this.commands = new ContactCommandHandler(
      this.storage,
      this.entityResolution,
      this.relationshipEngine,
      this.aiService,
      this.adapterRegistry,
      options.settings,
      this.neo4jService ?? undefined,
      this.timescaleService ?? undefined
    );
  }

  /**
   * Initialize the skill (must be called before use)
   */
  async initialize(): Promise<void> {
    if (this.initialized) return;

    // Initialize AI service (connects to ChromaDB)
    await this.aiService.initialize();

    // Initialize Neo4j if enabled
    if (this.neo4jService) {
      try {
        await this.neo4jService.initialize();
      } catch (error) {
        console.warn('Neo4j initialization failed (graph features disabled):', error);
        this.neo4jService = null;
      }
    }

    // Initialize TimescaleDB if enabled
    if (this.timescaleService) {
      try {
        await this.timescaleService.initialize();
      } catch (error) {
        console.warn('TimescaleDB initialization failed (interaction tracking disabled):', error);
        this.timescaleService = null;
      }
    }

    this.initialized = true;
  }

  /**
   * Ensure skill is initialized
   */
  private ensureInitialized(): void {
    if (!this.initialized) {
      throw new Error('ContactSkill not initialized. Call initialize() first.');
    }
  }

  // ============================================================================
  // Quick Access Methods (delegate to command handler)
  // ============================================================================

  /**
   * Add a new contact
   */
  async add(input: ContactInput) {
    this.ensureInitialized();
    return this.commands.add(input);
  }

  /**
   * List contacts
   */
  async list(options?: Parameters<typeof this.commands.list>[0]) {
    return this.commands.list(options);
  }

  /**
   * View a contact with details
   */
  async view(contactId: string) {
    this.ensureInitialized();
    return this.commands.view(contactId);
  }

  /**
   * Edit a contact
   */
  async edit(contactId: string, updates: Partial<ContactInput>) {
    this.ensureInitialized();
    return this.commands.edit(contactId, updates);
  }

  /**
   * Delete a contact
   */
  async delete(contactId: string) {
    this.ensureInitialized();
    return this.commands.delete(contactId);
  }

  /**
   * Semantic search
   */
  async search(query: string, options?: Partial<SearchOptions>) {
    this.ensureInitialized();
    return this.commands.search(query, options);
  }

  /**
   * Find by identifier
   */
  async find(type: string, value: string) {
    return this.commands.find(type, value);
  }

  /**
   * Add an email to a contact
   */
  addEmail(contactId: string, email: string, options?: { label?: string; isPrimary?: boolean }) {
    const contact = this.storage.get(contactId);
    if (!contact) return null;

    return this.storage.addIdentifier(contactId, {
      type: 'email',
      value: email,
      normalized: email.toLowerCase().trim(),
      source: 'cli',
      confidence: 1.0,
      isPrimary: options?.isPrimary ?? false,
      verified: false,
      label: options?.label,
    });
  }

  /**
   * Add a phone to a contact
   */
  addPhone(contactId: string, phone: string, options?: { label?: string; isPrimary?: boolean }) {
    const contact = this.storage.get(contactId);
    if (!contact) return null;

    return this.storage.addIdentifier(contactId, {
      type: 'phone',
      value: phone,
      normalized: phone.replace(/[^+\d]/g, ''),
      source: 'cli',
      confidence: 1.0,
      isPrimary: options?.isPrimary ?? false,
      verified: false,
      label: options?.label,
    });
  }

  /**
   * Remove an email from a contact
   */
  removeEmail(contactId: string, email: string): boolean {
    const contact = this.storage.get(contactId);
    if (!contact) return false;

    return this.storage.removeIdentifier(contactId, 'email', email);
  }

  /**
   * Remove a phone from a contact
   */
  removePhone(contactId: string, phone: string): boolean {
    const contact = this.storage.get(contactId);
    if (!contact) return false;

    return this.storage.removeIdentifier(contactId, 'phone', phone);
  }

  /**
   * Create relationship
   */
  async relate(
    sourceId: string,
    targetId: string,
    type: Parameters<typeof this.commands.relate>[2],
    options?: Parameters<typeof this.commands.relate>[3]
  ) {
    return this.commands.relate(sourceId, targetId, type, options);
  }

  /**
   * Get contact network
   */
  async network(contactId: string) {
    return this.commands.network(contactId);
  }

  /**
   * Get AI suggestions
   */
  async suggest() {
    this.ensureInitialized();
    return this.commands.suggest();
  }

  /**
   * Triage contacts
   */
  async triage() {
    this.ensureInitialized();
    return this.commands.triage();
  }

  /**
   * Analyze a contact
   */
  async analyze(contactId: string) {
    this.ensureInitialized();
    return this.commands.analyze(contactId);
  }

  /**
   * Sync from platform(s)
   */
  async sync(platform?: string) {
    this.ensureInitialized();
    return this.commands.sync(platform);
  }

  /**
   * Merge contacts
   */
  async merge(sourceId: string, targetId: string, options?: Parameters<typeof this.commands.merge>[2]) {
    this.ensureInitialized();
    return this.commands.merge(sourceId, targetId, options);
  }

  /**
   * Find duplicates
   */
  async duplicates() {
    return this.commands.duplicates();
  }

  /**
   * Get tier statistics
   */
  getTierStats() {
    return this.commands.getTierStats();
  }

  /**
   * Get overall statistics
   */
  async getStats() {
    this.ensureInitialized();
    return this.commands.getStats();
  }

  /**
   * Export contacts to vCard
   */
  async exportVCard(contactIds?: string[]) {
    return this.commands.exportVCard(contactIds);
  }

  // ============================================================================
  // Settings & Configuration
  // ============================================================================

  /**
   * Get current settings
   */
  getSettings() {
    return this.commands.getSettings();
  }

  /**
   * Update settings
   */
  updateSettings(updates: Partial<Settings>) {
    return this.commands.updateSettings(updates);
  }

  /**
   * Set autonomy level
   */
  setAutonomyLevel(level: Parameters<typeof this.commands.setAutonomy>[0]) {
    return this.commands.setAutonomy(level);
  }

  // ============================================================================
  // Context Management
  // ============================================================================

  /**
   * Get current context
   */
  getContext() {
    return this.commands.getContext();
  }

  /**
   * Set active contact
   */
  setActiveContact(contactId: string) {
    this.commands.setActiveContact(contactId);
  }

  /**
   * Add to conversation history
   */
  addToHistory(role: 'user' | 'assistant', content: string) {
    this.commands.addToHistory(role, content);
  }

  // ============================================================================
  // Direct Access (for advanced usage)
  // ============================================================================

  /**
   * Get storage layer
   */
  getStorage(): ContactStorage {
    return this.storage;
  }

  /**
   * Get entity resolution service
   */
  getEntityResolution(): EntityResolutionService {
    return this.entityResolution;
  }

  /**
   * Get relationship engine
   */
  getRelationshipEngine(): RelationshipEngine {
    return this.relationshipEngine;
  }

  /**
   * Get AI service
   */
  getAIService(): AIService {
    this.ensureInitialized();
    return this.aiService;
  }

  /**
   * Get Neo4j service (if enabled)
   */
  getNeo4jService(): Neo4jService | null {
    return this.neo4jService;
  }

  /**
   * Get TimescaleDB service (if enabled)
   */
  getTimescaleService(): TimescaleService | null {
    return this.timescaleService;
  }

  /**
   * Get adapter registry
   */
  getAdapterRegistry(): AdapterRegistry {
    return this.adapterRegistry;
  }

  /**
   * Get command handler
   */
  getCommands(): ContactCommandHandler {
    return this.commands;
  }

  // ============================================================================
  // Graph Queries (Neo4j)
  // ============================================================================

  /**
   * Find degrees of separation between two contacts
   */
  async findDegreesOfSeparation(contact1Id: string, contact2Id: string) {
    this.ensureInitialized();
    return this.commands.findDegreesOfSeparation(contact1Id, contact2Id);
  }

  /**
   * Find who knows a contact
   */
  async whoKnows(contactId: string, depth?: number) {
    this.ensureInitialized();
    return this.commands.whoKnows(contactId, depth);
  }

  /**
   * Get mutual connections between two contacts
   */
  async getMutualConnections(contact1Id: string, contact2Id: string) {
    this.ensureInitialized();
    return this.commands.getMutualConnections(contact1Id, contact2Id);
  }

  // ============================================================================
  // Interaction Tracking (TimescaleDB)
  // ============================================================================

  /**
   * Record that a contact was viewed
   */
  async recordView(contactId: string) {
    this.ensureInitialized();
    return this.commands.recordView(contactId);
  }

  /**
   * Get contacts not interacted with in N days
   */
  async getStaleContacts(days: number) {
    this.ensureInitialized();
    return this.commands.getStaleContacts(days);
  }

  /**
   * Get interaction history for a contact
   */
  async getInteractionHistory(contactId: string, options?: { limit?: number }) {
    this.ensureInitialized();
    return this.commands.getInteractionHistory(contactId, options);
  }

  // ============================================================================
  // Lifecycle
  // ============================================================================

  /**
   * Close the skill and release resources
   */
  async close(): Promise<void> {
    // Close Neo4j connection
    if (this.neo4jService) {
      await this.neo4jService.close();
    }

    // Close TimescaleDB connection
    if (this.timescaleService) {
      await this.timescaleService.close();
    }

    this.database.close();
    this.initialized = false;
  }

  /**
   * Reindex all contacts
   */
  async reindex(): Promise<number> {
    this.ensureInitialized();
    return this.aiService.reindexAll();
  }

  /**
   * Sync all contacts to Neo4j graph
   */
  async syncToGraph(): Promise<number> {
    this.ensureInitialized();
    if (!this.neo4jService) {
      throw new Error('Neo4j is not enabled');
    }
    const contacts = this.storage.list({ limit: 10000 });
    return this.neo4jService.syncContacts(contacts);
  }
}

// Default export
export default ContactSkill;
