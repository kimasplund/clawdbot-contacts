/**
 * Entity Resolution Service
 *
 * Identifies and merges duplicate contacts using:
 * 1. Deterministic matching (exact identifier matches)
 * 2. Probabilistic matching (name similarity, context signals)
 */

import { ContactStorage } from '../storage/contacts.js';
import type {
  Contact,
  ContactInput,
  MatchCandidate,
  MergeDecision,
  Identifier,
} from '../types/index.js';

// ============================================================================
// Configuration
// ============================================================================

export interface EntityResolutionConfig {
  /** Minimum confidence for automatic merge (0-1) */
  autoMergeThreshold: number;
  /** Minimum confidence to suggest merge (0-1) */
  suggestMergeThreshold: number;
  /** Weights for different match types */
  weights: {
    email: number;
    phone: number;
    name: number;
    organization: number;
    socialHandle: number;
  };
  /** Enable fuzzy name matching */
  fuzzyNameMatching: boolean;
  /** Minimum name similarity for fuzzy match (0-1) */
  minNameSimilarity: number;
}

const DEFAULT_CONFIG: EntityResolutionConfig = {
  autoMergeThreshold: 0.95,
  suggestMergeThreshold: 0.70,
  weights: {
    email: 0.50,      // Email is strong signal
    phone: 0.45,      // Phone is strong signal
    name: 0.30,       // Name alone is weaker
    organization: 0.15, // Context signal
    socialHandle: 0.35, // Social handles are moderately strong
  },
  fuzzyNameMatching: true,
  minNameSimilarity: 0.85,
};

// ============================================================================
// Entity Resolution Service
// ============================================================================

export class EntityResolutionService {
  private storage: ContactStorage;
  private config: EntityResolutionConfig;

  constructor(storage: ContactStorage, config?: Partial<EntityResolutionConfig>) {
    this.storage = storage;
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  // ============================================================================
  // Find Matches
  // ============================================================================

  /**
   * Find potential matches for a new or existing contact
   */
  async findMatches(input: ContactInput | Contact): Promise<MatchCandidate[]> {
    const candidates: MatchCandidate[] = [];
    const seenIds = new Set<string>();

    // Skip self if it's an existing contact
    const selfId = 'id' in input ? input.id : undefined;

    // Phase 1: Deterministic matches (exact identifier matches)
    const deterministicMatches = await this.findDeterministicMatches(input, selfId);
    for (const match of deterministicMatches) {
      if (!seenIds.has(match.contactId)) {
        seenIds.add(match.contactId);
        candidates.push(match);
      }
    }

    // Phase 2: Probabilistic matches (name similarity)
    if (this.config.fuzzyNameMatching) {
      const probabilisticMatches = await this.findProbabilisticMatches(input, selfId, seenIds);
      for (const match of probabilisticMatches) {
        if (!seenIds.has(match.contactId)) {
          seenIds.add(match.contactId);
          candidates.push(match);
        }
      }
    }

    // Sort by confidence (highest first)
    candidates.sort((a, b) => b.confidence - a.confidence);

    // Assign suggested actions based on confidence
    for (const candidate of candidates) {
      candidate.suggestedAction = this.getSuggestedAction(candidate.confidence);
    }

    return candidates;
  }

  /**
   * Find exact identifier matches
   */
  private async findDeterministicMatches(
    input: ContactInput | Contact,
    selfId?: string
  ): Promise<MatchCandidate[]> {
    const candidates: MatchCandidate[] = [];

    const identifiers = 'identifiers' in input && input.identifiers
      ? input.identifiers
      : [];

    for (const ident of identifiers) {
      const type = ident.type;
      const value = ident.value;
      const normalized = ident.normalized || this.storage.normalizeIdentifier(type, value);

      const existing = this.storage.findByIdentifier(type, normalized);

      if (existing && existing.id !== selfId) {
        // Check if already a candidate
        const existingCandidate = candidates.find(c => c.contactId === existing.id);

        if (existingCandidate) {
          // Add this match to existing candidate
          existingCandidate.matchedOn.push({
            field: type,
            sourceValue: value,
            matchedValue: value,
            score: 1.0, // Exact match
          });
          // Recalculate confidence
          existingCandidate.confidence = this.calculateConfidence(existingCandidate.matchedOn);
        } else {
          // New candidate
          candidates.push({
            contactId: existing.id,
            confidence: this.getIdentifierWeight(type),
            matchedOn: [{
              field: type,
              sourceValue: value,
              matchedValue: value,
              score: 1.0,
            }],
            suggestedAction: 'review',
          });
        }
      }
    }

    return candidates;
  }

  /**
   * Find fuzzy name matches
   */
  private async findProbabilisticMatches(
    input: ContactInput | Contact,
    selfId?: string,
    excludeIds?: Set<string>
  ): Promise<MatchCandidate[]> {
    const candidates: MatchCandidate[] = [];

    // Build name for matching
    const inputName = this.buildMatchName(input);
    if (!inputName) return candidates;

    // Search for contacts with similar names using FTS
    const nameTerms = inputName.split(/\s+/);
    const searchQuery = nameTerms.join(' ');
    const ftsResults = this.storage.searchFts(searchQuery, { limit: 50 });

    for (const contact of ftsResults) {
      // Skip self and already matched
      if (contact.id === selfId) continue;
      if (excludeIds?.has(contact.id)) continue;

      const contactName = this.buildMatchName(contact);
      if (!contactName) continue;

      // Calculate name similarity
      const nameSimilarity = this.calculateNameSimilarity(inputName, contactName);

      if (nameSimilarity >= this.config.minNameSimilarity) {
        const matchedOn: MatchCandidate['matchedOn'] = [{
          field: 'name',
          sourceValue: inputName,
          matchedValue: contactName,
          score: nameSimilarity,
        }];

        // Check for organization match (boost confidence)
        const inputOrg = ('organization' in input ? input.organization : undefined)?.toLowerCase();
        const contactOrg = contact.organization?.toLowerCase();

        if (inputOrg && contactOrg && inputOrg === contactOrg) {
          matchedOn.push({
            field: 'organization',
            sourceValue: inputOrg,
            matchedValue: contactOrg,
            score: 1.0,
          });
        }

        candidates.push({
          contactId: contact.id,
          confidence: this.calculateConfidence(matchedOn),
          matchedOn,
          suggestedAction: 'review',
        });
      }
    }

    return candidates;
  }

  // ============================================================================
  // Merge Operations
  // ============================================================================

  /**
   * Merge two contacts based on a decision
   */
  async mergeContacts(decision: MergeDecision): Promise<Contact> {
    const source = this.storage.get(decision.sourceId);
    const target = this.storage.get(decision.targetId);

    if (!source || !target) {
      throw new Error(`Contact not found: ${!source ? decision.sourceId : decision.targetId}`);
    }

    // Determine which contact to keep
    const keepContact = decision.strategy === 'keep_source' ? source : target;
    const mergeContact = decision.strategy === 'keep_source' ? target : source;

    // Build merged contact
    const merged = this.buildMergedContact(keepContact, mergeContact, decision);

    // First, clear the merged contact's identifiers to avoid unique constraint violation
    // (since identifiers are unique globally, not per-contact)
    this.storage.update(mergeContact.id, {
      identifiers: [],
      isArchived: true,
    });

    // Update the kept contact with merged data
    const updated = this.storage.update(keepContact.id, merged);

    return updated!;
  }

  /**
   * Build a merged contact from two contacts
   */
  private buildMergedContact(
    keep: Contact,
    merge: Contact,
    decision: MergeDecision
  ): Partial<ContactInput> {
    const resolveField = <T>(field: string, keepVal: T, mergeVal: T): T => {
      const resolution = decision.fieldResolutions[field];
      if (resolution === 'source') return decision.strategy === 'keep_source' ? keepVal : mergeVal;
      if (resolution === 'target') return decision.strategy === 'keep_source' ? mergeVal : keepVal;
      if (resolution === 'custom' && decision.customValues?.[field]) {
        return decision.customValues[field] as T;
      }
      // Default: prefer non-empty value from keep, fallback to merge
      return keepVal ?? mergeVal;
    };

    // Merge identifiers (combine unique)
    const allIdentifiers = [...keep.identifiers, ...merge.identifiers];
    const uniqueIdentifiers = this.deduplicateIdentifiers(allIdentifiers);

    // Merge addresses (combine unique)
    const allAddresses = [...keep.addresses, ...merge.addresses];
    const uniqueAddresses = this.deduplicateAddresses(allAddresses);

    // Merge tags (union)
    const allTags = [...new Set([...keep.tags, ...merge.tags])];

    return {
      kind: resolveField('kind', keep.kind, merge.kind),
      displayName: resolveField('displayName', keep.displayName, merge.displayName),
      prefix: resolveField('prefix', keep.prefix, merge.prefix),
      givenName: resolveField('givenName', keep.givenName, merge.givenName),
      familyName: resolveField('familyName', keep.familyName, merge.familyName),
      nickname: resolveField('nickname', keep.nickname, merge.nickname),
      avatarUrl: resolveField('avatarUrl', keep.avatarUrl, merge.avatarUrl),
      organization: resolveField('organization', keep.organization, merge.organization),
      jobTitle: resolveField('jobTitle', keep.jobTitle, merge.jobTitle),
      department: resolveField('department', keep.department, merge.department),
      notes: this.mergeNotes(keep.notes, merge.notes),
      bio: resolveField('bio', keep.bio, merge.bio),
      tags: allTags,
      identifiers: uniqueIdentifiers,
      addresses: uniqueAddresses,
      source: keep.source,
      confidence: Math.max(keep.confidence, merge.confidence),
    };
  }

  /**
   * Deduplicate identifiers by normalized value
   */
  private deduplicateIdentifiers(identifiers: Identifier[]): Identifier[] {
    const seen = new Map<string, Identifier>();

    for (const ident of identifiers) {
      const key = `${ident.type}:${ident.normalized}`;
      const existing = seen.get(key);

      if (!existing || ident.confidence > existing.confidence) {
        seen.set(key, ident);
      }
    }

    return Array.from(seen.values());
  }

  /**
   * Deduplicate addresses by content hash
   */
  private deduplicateAddresses(addresses: { streetAddress?: string; locality?: string; postalCode?: string }[]): typeof addresses {
    const seen = new Map<string, typeof addresses[0]>();

    for (const addr of addresses) {
      const key = [addr.streetAddress, addr.locality, addr.postalCode]
        .filter(Boolean)
        .join('|')
        .toLowerCase();

      if (key && !seen.has(key)) {
        seen.set(key, addr);
      }
    }

    return Array.from(seen.values());
  }

  /**
   * Merge notes from two contacts
   */
  private mergeNotes(notes1?: string, notes2?: string): string | undefined {
    if (!notes1 && !notes2) return undefined;
    if (!notes1) return notes2;
    if (!notes2) return notes1;
    if (notes1 === notes2) return notes1;

    return `${notes1}\n\n---\n\n${notes2}`;
  }

  // ============================================================================
  // Similarity & Scoring
  // ============================================================================

  /**
   * Calculate overall confidence from matched fields
   */
  private calculateConfidence(matches: MatchCandidate['matchedOn']): number {
    if (matches.length === 0) return 0;

    let totalWeight = 0;
    let weightedScore = 0;

    for (const match of matches) {
      const weight = this.getFieldWeight(match.field);
      totalWeight += weight;
      weightedScore += weight * match.score;
    }

    // Normalize to 0-1
    const baseScore = totalWeight > 0 ? weightedScore / totalWeight : 0;

    // Boost for multiple matches (more signals = higher confidence)
    const matchBoost = Math.min(matches.length * 0.05, 0.15);

    return Math.min(baseScore + matchBoost, 1.0);
  }

  /**
   * Get weight for a field type
   */
  private getFieldWeight(field: string): number {
    switch (field) {
      case 'email': return this.config.weights.email;
      case 'phone':
      case 'whatsapp': return this.config.weights.phone;
      case 'name': return this.config.weights.name;
      case 'organization': return this.config.weights.organization;
      case 'discord':
      case 'slack':
      case 'github':
      case 'twitter':
      case 'linkedin': return this.config.weights.socialHandle;
      default: return 0.2;
    }
  }

  /**
   * Get weight for identifier type
   */
  private getIdentifierWeight(type: string): number {
    return this.getFieldWeight(type);
  }

  /**
   * Get suggested action based on confidence
   */
  private getSuggestedAction(confidence: number): MatchCandidate['suggestedAction'] {
    if (confidence >= this.config.autoMergeThreshold) return 'merge';
    if (confidence >= this.config.suggestMergeThreshold) return 'review';
    if (confidence >= 0.5) return 'link';
    return 'ignore';
  }

  /**
   * Build a normalized name for matching
   */
  private buildMatchName(contact: ContactInput | Contact): string | null {
    const parts: string[] = [];

    const givenName = 'givenName' in contact ? contact.givenName : undefined;
    const familyName = 'familyName' in contact ? contact.familyName : undefined;
    const displayName = 'displayName' in contact ? contact.displayName : undefined;

    if (givenName) parts.push(givenName);
    if (familyName) parts.push(familyName);

    if (parts.length === 0 && displayName) {
      return displayName.toLowerCase().trim();
    }

    return parts.length > 0 ? parts.join(' ').toLowerCase().trim() : null;
  }

  /**
   * Calculate name similarity using Jaro-Winkler distance
   */
  private calculateNameSimilarity(name1: string, name2: string): number {
    // Normalize names
    const n1 = name1.toLowerCase().trim();
    const n2 = name2.toLowerCase().trim();

    if (n1 === n2) return 1.0;

    // Use Jaro-Winkler similarity
    return this.jaroWinkler(n1, n2);
  }

  /**
   * Jaro-Winkler similarity algorithm
   */
  private jaroWinkler(s1: string, s2: string): number {
    const m = this.jaroSimilarity(s1, s2);

    // Calculate common prefix (up to 4 characters)
    let prefix = 0;
    for (let i = 0; i < Math.min(s1.length, s2.length, 4); i++) {
      if (s1[i] === s2[i]) prefix++;
      else break;
    }

    // Jaro-Winkler formula
    const p = 0.1; // Scaling factor
    return m + (prefix * p * (1 - m));
  }

  /**
   * Jaro similarity algorithm
   */
  private jaroSimilarity(s1: string, s2: string): number {
    if (s1.length === 0 || s2.length === 0) return 0;
    if (s1 === s2) return 1;

    const matchWindow = Math.floor(Math.max(s1.length, s2.length) / 2) - 1;
    const s1Matches = new Array(s1.length).fill(false);
    const s2Matches = new Array(s2.length).fill(false);

    let matches = 0;
    let transpositions = 0;

    // Find matches
    for (let i = 0; i < s1.length; i++) {
      const start = Math.max(0, i - matchWindow);
      const end = Math.min(i + matchWindow + 1, s2.length);

      for (let j = start; j < end; j++) {
        if (s2Matches[j] || s1[i] !== s2[j]) continue;
        s1Matches[i] = true;
        s2Matches[j] = true;
        matches++;
        break;
      }
    }

    if (matches === 0) return 0;

    // Count transpositions
    let k = 0;
    for (let i = 0; i < s1.length; i++) {
      if (!s1Matches[i]) continue;
      while (!s2Matches[k]) k++;
      if (s1[i] !== s2[k]) transpositions++;
      k++;
    }

    return (
      (matches / s1.length +
        matches / s2.length +
        (matches - transpositions / 2) / matches) /
      3
    );
  }

  // ============================================================================
  // Batch Operations
  // ============================================================================

  /**
   * Find all potential duplicates in the database
   */
  async findAllDuplicates(options: {
    minConfidence?: number;
    limit?: number;
  } = {}): Promise<Array<{ contact: Contact; candidates: MatchCandidate[] }>> {
    const minConfidence = options.minConfidence ?? this.config.suggestMergeThreshold;
    const limit = options.limit ?? 100;

    const results: Array<{ contact: Contact; candidates: MatchCandidate[] }> = [];
    const processedPairs = new Set<string>();

    // Get all contacts
    const contacts = this.storage.list({ limit: 1000 });

    for (const contact of contacts) {
      const candidates = await this.findMatches(contact);

      // Filter by confidence and avoid duplicate pairs
      const validCandidates = candidates.filter(c => {
        if (c.confidence < minConfidence) return false;

        // Create sorted pair key to avoid A-B and B-A duplicates
        const pairKey = [contact.id, c.contactId].sort().join(':');
        if (processedPairs.has(pairKey)) return false;

        processedPairs.add(pairKey);
        return true;
      });

      if (validCandidates.length > 0) {
        results.push({ contact, candidates: validCandidates });

        if (results.length >= limit) break;
      }
    }

    return results;
  }

  /**
   * Auto-merge contacts above the auto-merge threshold
   */
  async autoMerge(options: {
    dryRun?: boolean;
    limit?: number;
  } = {}): Promise<Array<{ source: string; target: string; confidence: number }>> {
    const dryRun = options.dryRun ?? true;
    const limit = options.limit ?? 50;

    const merges: Array<{ source: string; target: string; confidence: number }> = [];
    const duplicates = await this.findAllDuplicates({
      minConfidence: this.config.autoMergeThreshold,
      limit,
    });

    for (const { contact, candidates } of duplicates) {
      for (const candidate of candidates) {
        if (candidate.confidence >= this.config.autoMergeThreshold) {
          if (!dryRun) {
            await this.mergeContacts({
              sourceId: candidate.contactId,
              targetId: contact.id,
              strategy: 'merge_fields',
              fieldResolutions: {},
              confirmedBy: 'auto',
              confidence: candidate.confidence,
            });
          }

          merges.push({
            source: candidate.contactId,
            target: contact.id,
            confidence: candidate.confidence,
          });
        }
      }
    }

    return merges;
  }

  // ============================================================================
  // Configuration
  // ============================================================================

  /**
   * Update configuration
   */
  updateConfig(config: Partial<EntityResolutionConfig>): void {
    this.config = { ...this.config, ...config };
  }

  /**
   * Get current configuration
   */
  getConfig(): EntityResolutionConfig {
    return { ...this.config };
  }
}
