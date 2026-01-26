/**
 * AI Service Layer
 *
 * Provides:
 * - ChromaDB semantic search indexing
 * - AI-powered suggestions
 * - Auto-tagging and categorization
 * - Contact analysis
 */

import { ChromaClient, Collection, IncludeEnum } from 'chromadb';
import { v4 as uuidv4 } from 'uuid';
import { ContactStorage } from '../storage/contacts.js';
import { RelationshipEngine } from './relationship-engine.js';
import type {
  Contact,
  Suggestion,
  SearchResult,
  SearchOptions,
} from '../types/index.js';

// ============================================================================
// Configuration
// ============================================================================

export interface AIServiceConfig {
  /** ChromaDB server URL (null for in-process) */
  chromaUrl?: string;
  /** Collection name for contact embeddings */
  collectionName: string;
  /** Embedding model (default uses ChromaDB's default) */
  embeddingModel?: string;
  /** Auto-tagging confidence threshold */
  autoTagThreshold: number;
  /** Days without interaction to trigger reconnect suggestion */
  reconnectDays: number;
  /** Minimum relationship strength for reconnect suggestions */
  reconnectMinStrength: number;
}

const DEFAULT_CONFIG: AIServiceConfig = {
  chromaUrl: undefined,
  collectionName: 'clawdbot_contacts',
  embeddingModel: undefined,
  autoTagThreshold: 0.75,
  reconnectDays: 30,
  reconnectMinStrength: 0.3,
};

// ============================================================================
// AI Service
// ============================================================================

export class AIService {
  private chroma: ChromaClient;
  private collection: Collection | null = null;
  private contactStorage: ContactStorage;
  private relationshipEngine: RelationshipEngine;
  private config: AIServiceConfig;
  private initialized = false;

  constructor(
    contactStorage: ContactStorage,
    relationshipEngine: RelationshipEngine,
    config?: Partial<AIServiceConfig>
  ) {
    this.contactStorage = contactStorage;
    this.relationshipEngine = relationshipEngine;
    this.config = { ...DEFAULT_CONFIG, ...config };

    // Initialize ChromaDB client
    this.chroma = new ChromaClient({
      path: this.config.chromaUrl,
    });
  }

  /**
   * Initialize the AI service (must be called before use)
   */
  async initialize(): Promise<void> {
    if (this.initialized) return;

    // Get or create collection
    this.collection = await this.chroma.getOrCreateCollection({
      name: this.config.collectionName,
      metadata: {
        description: 'Clawdbot contact embeddings for semantic search',
        hnsw_space: 'cosine',
      },
    });

    this.initialized = true;
  }

  private ensureInitialized(): void {
    if (!this.initialized || !this.collection) {
      throw new Error('AIService not initialized. Call initialize() first.');
    }
  }

  // ============================================================================
  // Indexing
  // ============================================================================

  /**
   * Index a contact for semantic search
   */
  async indexContact(contact: Contact): Promise<void> {
    this.ensureInitialized();

    // Build document text from contact data
    const document = this.buildContactDocument(contact);

    // Build metadata for filtering
    const metadata: Record<string, string | number | boolean> = {
      tier: contact.tier || 'acquaintance',
      organization: contact.organization || '',
      source: contact.source,
      isStarred: contact.isStarred,
      isArchived: contact.isArchived,
      interactionCount: contact.interactionCount,
      relationshipStrength: contact.relationshipStrength || 0,
    };

    // Add tags as metadata
    if (contact.tags.length > 0) {
      metadata['tags'] = contact.tags.join(',');
    }

    // Upsert to ChromaDB (it will generate embeddings)
    await this.collection!.upsert({
      ids: [contact.id],
      documents: [document],
      metadatas: [metadata],
    });

    // Update contact's lastAnalyzed timestamp
    this.contactStorage.update(contact.id, {
      // @ts-expect-error - lastAnalyzed is internal field
      lastAnalyzed: new Date(),
    });
  }

  /**
   * Index multiple contacts
   */
  async indexContacts(contacts: Contact[]): Promise<number> {
    this.ensureInitialized();

    if (contacts.length === 0) return 0;

    const ids: string[] = [];
    const documents: string[] = [];
    const metadatas: Record<string, string | number | boolean>[] = [];

    for (const contact of contacts) {
      ids.push(contact.id);
      documents.push(this.buildContactDocument(contact));
      metadatas.push({
        tier: contact.tier || 'acquaintance',
        organization: contact.organization || '',
        source: contact.source,
        isStarred: contact.isStarred,
        isArchived: contact.isArchived,
        interactionCount: contact.interactionCount,
        relationshipStrength: contact.relationshipStrength || 0,
        tags: contact.tags.join(','),
      });
    }

    // Batch upsert
    await this.collection!.upsert({
      ids,
      documents,
      metadatas,
    });

    return contacts.length;
  }

  /**
   * Remove a contact from the index
   */
  async removeFromIndex(contactId: string): Promise<void> {
    this.ensureInitialized();

    await this.collection!.delete({
      ids: [contactId],
    });
  }

  /**
   * Build searchable document from contact
   */
  private buildContactDocument(contact: Contact): string {
    const parts: string[] = [];

    // Name
    parts.push(contact.displayName);
    if (contact.nickname) parts.push(`aka ${contact.nickname}`);

    // Organization info
    if (contact.organization) {
      parts.push(`works at ${contact.organization}`);
    }
    if (contact.jobTitle) {
      parts.push(`as ${contact.jobTitle}`);
    }
    if (contact.department) {
      parts.push(`in ${contact.department}`);
    }

    // Identifiers
    for (const ident of contact.identifiers) {
      if (ident.type === 'email') {
        parts.push(`email: ${ident.value}`);
      } else if (ident.type === 'phone') {
        parts.push(`phone: ${ident.value}`);
      } else {
        parts.push(`${ident.type}: ${ident.value}`);
      }
    }

    // Location
    for (const addr of contact.addresses) {
      if (addr.locality) {
        parts.push(`located in ${addr.locality}`);
      }
    }

    // Tags and categories
    if (contact.tags.length > 0) {
      parts.push(`tags: ${contact.tags.join(', ')}`);
    }

    // Notes and bio
    if (contact.notes) {
      parts.push(contact.notes);
    }
    if (contact.bio) {
      parts.push(contact.bio);
    }

    return parts.join('. ');
  }

  // ============================================================================
  // Semantic Search
  // ============================================================================

  /**
   * Semantic search for contacts
   */
  async search(options: SearchOptions): Promise<SearchResult[]> {
    this.ensureInitialized();

    // Build where filter from options
    const whereFilter: Record<string, unknown> = {};

    if (options.filters) {
      if (options.filters.tiers && options.filters.tiers.length > 0) {
        whereFilter['tier'] = { $in: options.filters.tiers };
      }
      if (options.filters.organizations && options.filters.organizations.length > 0) {
        whereFilter['organization'] = { $in: options.filters.organizations };
      }
      if (options.filters.isStarred !== undefined) {
        whereFilter['isStarred'] = options.filters.isStarred;
      }
      if (!options.includeArchived) {
        whereFilter['isArchived'] = false;
      }
    }

    // Query ChromaDB
    const results = await this.collection!.query({
      queryTexts: [options.query],
      nResults: options.limit,
      where: Object.keys(whereFilter).length > 0 ? whereFilter : undefined,
      include: [IncludeEnum.Documents, IncludeEnum.Metadatas, IncludeEnum.Distances],
    });

    // Convert results
    const searchResults: SearchResult[] = [];

    if (results.ids[0]) {
      for (let i = 0; i < results.ids[0].length; i++) {
        const id = results.ids[0][i]!;
        const distance = results.distances?.[0]?.[i] ?? 1;
        const document = results.documents?.[0]?.[i] ?? '';

        // Get full contact from storage
        const contact = this.contactStorage.get(id);
        if (!contact) continue;

        // Convert distance to similarity score (ChromaDB uses cosine distance)
        const score = 1 - distance;

        searchResults.push({
          contact,
          score,
          matchedFields: this.extractMatchedFields(document, options.query),
          highlights: undefined,
        });
      }
    }

    // Sort by relevance (if not already)
    if (options.sort === 'relevance') {
      searchResults.sort((a, b) => b.score - a.score);
    } else if (options.sort === 'recent_interaction') {
      searchResults.sort((a, b) => {
        const aTime = a.contact.lastInteraction?.getTime() ?? 0;
        const bTime = b.contact.lastInteraction?.getTime() ?? 0;
        return bTime - aTime;
      });
    } else if (options.sort === 'relationship_strength') {
      searchResults.sort((a, b) =>
        (b.contact.relationshipStrength ?? 0) - (a.contact.relationshipStrength ?? 0)
      );
    }

    return searchResults;
  }

  /**
   * Extract which fields matched the query
   */
  private extractMatchedFields(document: string, query: string): string[] {
    const matched: string[] = [];
    const queryTerms = query.toLowerCase().split(/\s+/);
    const docLower = document.toLowerCase();

    // Check for common field patterns
    if (queryTerms.some(t => docLower.includes(t))) {
      if (docLower.includes('email:')) matched.push('email');
      if (docLower.includes('phone:')) matched.push('phone');
      if (docLower.includes('works at')) matched.push('organization');
      if (docLower.includes('tags:')) matched.push('tags');
      if (docLower.includes('located in')) matched.push('location');

      // Name is always checked
      matched.push('name');
    }

    return matched;
  }

  // ============================================================================
  // Suggestions
  // ============================================================================

  /**
   * Generate all suggestions for a user
   */
  async generateSuggestions(): Promise<Suggestion[]> {
    const suggestions: Suggestion[] = [];

    // Reconnect suggestions
    const reconnectSuggestions = await this.generateReconnectSuggestions();
    suggestions.push(...reconnectSuggestions);

    // Introduction suggestions
    const introSuggestions = await this.generateIntroductionSuggestions();
    suggestions.push(...introSuggestions);

    // Birthday suggestions
    const birthdaySuggestions = await this.generateBirthdaySuggestions();
    suggestions.push(...birthdaySuggestions);

    // Tag suggestions
    const tagSuggestions = await this.generateTagSuggestions();
    suggestions.push(...tagSuggestions);

    // Sort by priority
    suggestions.sort((a, b) => b.priority - a.priority);

    return suggestions;
  }

  /**
   * Generate reconnect suggestions for contacts we haven't talked to
   */
  private async generateReconnectSuggestions(): Promise<Suggestion[]> {
    const suggestions: Suggestion[] = [];
    const staleContacts = this.contactStorage.getStale(this.config.reconnectDays);

    for (const contact of staleContacts) {
      if ((contact.relationshipStrength ?? 0) < this.config.reconnectMinStrength) continue;

      const daysSince = contact.lastInteraction
        ? Math.floor((Date.now() - contact.lastInteraction.getTime()) / (1000 * 60 * 60 * 24))
        : 999;

      suggestions.push({
        id: uuidv4(),
        type: 'reconnect',
        priority: Math.min(80, 50 + (contact.relationshipStrength ?? 0) * 30),
        confidence: 0.8,
        contactId: contact.id,
        title: `Reconnect with ${contact.displayName}`,
        description: daysSince === 999
          ? `You haven't interacted with ${contact.displayName} yet`
          : `It's been ${daysSince} days since you last connected with ${contact.displayName}`,
        actionLabel: 'Send message',
        dismissible: true,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        createdAt: new Date(),
      });
    }

    return suggestions;
  }

  /**
   * Generate introduction suggestions
   */
  private async generateIntroductionSuggestions(): Promise<Suggestion[]> {
    const suggestions: Suggestion[] = [];

    // Get inner circle contacts
    const innerCircle = this.contactStorage.getByTier('inner_circle');

    for (const contact of innerCircle) {
      const introSuggestions = this.relationshipEngine.suggestIntroductions(contact.id);

      for (const intro of introSuggestions.slice(0, 3)) {
        suggestions.push({
          id: uuidv4(),
          type: 'introduce',
          priority: Math.min(70, 40 + intro.confidence * 30),
          confidence: intro.confidence,
          contactId: intro.contact.id,
          relatedContactId: intro.suggestedTo.id,
          title: `Introduce ${intro.contact.displayName} to ${intro.suggestedTo.displayName}`,
          description: intro.reason,
          actionLabel: 'Make introduction',
          dismissible: true,
          createdAt: new Date(),
        });
      }
    }

    return suggestions;
  }

  /**
   * Generate birthday suggestions
   */
  private async generateBirthdaySuggestions(): Promise<Suggestion[]> {
    const suggestions: Suggestion[] = [];
    const today = new Date();
    const nextWeek = new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000);

    // Get all contacts and filter by birthday
    const contacts = this.contactStorage.list({ limit: 1000 });

    for (const contact of contacts) {
      if (!contact.birthday) continue;

      // Check if birthday is within next week
      const bday = new Date(contact.birthday);
      const thisYearBday = new Date(today.getFullYear(), bday.getMonth(), bday.getDate());

      if (thisYearBday < today) {
        // Already passed this year, check next year
        thisYearBday.setFullYear(thisYearBday.getFullYear() + 1);
      }

      if (thisYearBday <= nextWeek) {
        const daysUntil = Math.ceil((thisYearBday.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

        suggestions.push({
          id: uuidv4(),
          type: 'birthday',
          priority: daysUntil === 0 ? 95 : 85 - daysUntil,
          confidence: 1.0,
          contactId: contact.id,
          title: daysUntil === 0
            ? `${contact.displayName}'s birthday is today!`
            : `${contact.displayName}'s birthday is in ${daysUntil} days`,
          description: `Send them birthday wishes`,
          actionLabel: 'Send wishes',
          dismissible: true,
          expiresAt: new Date(thisYearBday.getTime() + 24 * 60 * 60 * 1000),
          createdAt: new Date(),
        });
      }
    }

    return suggestions;
  }

  /**
   * Generate tag suggestions for contacts
   */
  private async generateTagSuggestions(): Promise<Suggestion[]> {
    const suggestions: Suggestion[] = [];

    // Find contacts with suggested tags that aren't applied yet
    const contacts = this.contactStorage.list({ limit: 500 });

    for (const contact of contacts) {
      if (!contact.suggestedTags || contact.suggestedTags.length === 0) continue;

      // Find tags not yet applied
      const newTags = contact.suggestedTags.filter(t => !contact.tags.includes(t));

      if (newTags.length > 0) {
        suggestions.push({
          id: uuidv4(),
          type: 'add_tag',
          priority: 30,
          confidence: 0.7,
          contactId: contact.id,
          title: `Add tags to ${contact.displayName}`,
          description: `Suggested tags: ${newTags.join(', ')}`,
          actionLabel: 'Add tags',
          dismissible: true,
          metadata: { suggestedTags: newTags },
          createdAt: new Date(),
        });
      }
    }

    return suggestions;
  }

  // ============================================================================
  // Auto-Tagging
  // ============================================================================

  /**
   * Suggest tags for a contact based on their data
   */
  async suggestTags(contact: Contact): Promise<string[]> {
    const suggestions: string[] = [];

    // Organization-based tags
    if (contact.organization) {
      const orgLower = contact.organization.toLowerCase();

      // Tech companies
      const techKeywords = ['tech', 'software', 'digital', 'ai', 'data', 'cloud', 'cyber'];
      if (techKeywords.some(k => orgLower.includes(k))) {
        suggestions.push('tech');
      }

      // Consulting
      if (orgLower.includes('consult') || orgLower.includes('advisory')) {
        suggestions.push('consultant');
      }

      // Startups
      if (orgLower.includes('startup') || orgLower.includes('ventures')) {
        suggestions.push('startup');
      }
    }

    // Role-based tags
    if (contact.jobTitle) {
      const titleLower = contact.jobTitle.toLowerCase();

      if (titleLower.includes('ceo') || titleLower.includes('founder') || titleLower.includes('chief')) {
        suggestions.push('executive');
      }
      if (titleLower.includes('engineer') || titleLower.includes('developer')) {
        suggestions.push('engineer');
      }
      if (titleLower.includes('design')) {
        suggestions.push('designer');
      }
      if (titleLower.includes('product')) {
        suggestions.push('product');
      }
      if (titleLower.includes('sales') || titleLower.includes('business dev')) {
        suggestions.push('sales');
      }
      if (titleLower.includes('marketing')) {
        suggestions.push('marketing');
      }
    }

    // Context from notes
    if (contact.notes) {
      const notesLower = contact.notes.toLowerCase();

      if (notesLower.includes('met at') || notesLower.includes('conference')) {
        suggestions.push('conference-contact');
      }
      if (notesLower.includes('investor') || notesLower.includes('funding')) {
        suggestions.push('investor');
      }
      if (notesLower.includes('mentor') || notesLower.includes('advisor')) {
        suggestions.push('mentor');
      }
    }

    // Platform-based tags
    const platforms = contact.identifiers.map(i => i.type);
    if (platforms.includes('github')) {
      suggestions.push('developer');
    }
    if (platforms.includes('linkedin')) {
      suggestions.push('professional');
    }
    if (platforms.includes('discord')) {
      suggestions.push('community');
    }

    // Remove duplicates and existing tags
    const uniqueSuggestions = [...new Set(suggestions)]
      .filter(tag => !contact.tags.includes(tag));

    return uniqueSuggestions;
  }

  /**
   * Auto-tag multiple contacts
   */
  async autoTagContacts(contacts: Contact[]): Promise<Map<string, string[]>> {
    const results = new Map<string, string[]>();

    for (const contact of contacts) {
      const suggestions = await this.suggestTags(contact);

      if (suggestions.length > 0) {
        // Update contact with suggested tags
        this.contactStorage.update(contact.id, {
          // @ts-expect-error - suggestedTags is internal
          suggestedTags: suggestions,
        });

        results.set(contact.id, suggestions);
      }
    }

    return results;
  }

  // ============================================================================
  // Index Management
  // ============================================================================

  /**
   * Reindex all contacts
   */
  async reindexAll(): Promise<number> {
    this.ensureInitialized();

    const contacts = this.contactStorage.list({ limit: 10000, includeArchived: false });
    return this.indexContacts(contacts);
  }

  /**
   * Get index statistics
   */
  async getIndexStats(): Promise<{
    totalIndexed: number;
    collectionName: string;
  }> {
    this.ensureInitialized();

    const count = await this.collection!.count();

    return {
      totalIndexed: count,
      collectionName: this.config.collectionName,
    };
  }

  /**
   * Clear the entire index
   */
  async clearIndex(): Promise<void> {
    this.ensureInitialized();

    // Delete and recreate collection
    await this.chroma.deleteCollection({ name: this.config.collectionName });
    this.collection = await this.chroma.getOrCreateCollection({
      name: this.config.collectionName,
      metadata: {
        description: 'Clawdbot contact embeddings for semantic search',
        hnsw_space: 'cosine',
      },
    });
  }

  // ============================================================================
  // Configuration
  // ============================================================================

  updateConfig(config: Partial<AIServiceConfig>): void {
    this.config = { ...this.config, ...config };
  }

  getConfig(): AIServiceConfig {
    return { ...this.config };
  }
}
