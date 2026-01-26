/**
 * @clawdbot/contacts - Type Definitions
 *
 * Core data models using Zod for runtime validation.
 * Based on vCard 4.0 standards with extensions for
 * relationship tracking and AI features.
 */

import { z } from 'zod';

// ============================================================================
// Enums and Constants
// ============================================================================

export const IdentifierTypeSchema = z.enum([
  'email',
  'phone',
  'whatsapp',
  'telegram',
  'discord',
  'slack',
  'github',
  'linkedin',
  'twitter',
  'mastodon',
  'matrix',
  'website',
  'custom',
]);
export type IdentifierType = z.infer<typeof IdentifierTypeSchema>;

export const ContactKindSchema = z.enum([
  'individual',
  'organization',
  'group',
  'location',
]);
export type ContactKind = z.infer<typeof ContactKindSchema>;

export const RelationshipTypeSchema = z.enum([
  'colleague',
  'friend',
  'family',
  'acquaintance',
  'mentor',
  'mentee',
  'manager',
  'report',
  'client',
  'vendor',
  'partner',
  'collaborator',
  'introduced_by',
  'introduced_to',
  'custom',
]);
export type RelationshipType = z.infer<typeof RelationshipTypeSchema>;

export const InteractionTypeSchema = z.enum([
  'email_sent',
  'email_received',
  'call',
  'meeting',
  'message_sent',
  'message_received',
  'social_mention',
  'social_reaction',
  'introduction',
  'note_added',
  'file_shared',
  'calendar_event',
  'custom',
]);
export type InteractionType = z.infer<typeof InteractionTypeSchema>;

export const TierSchema = z.enum([
  'inner_circle', // Top 5 (Dunbar's intimate group)
  'close',        // Top 15 (sympathy group)
  'active',       // Top 50 (close friends)
  'familiar',     // Top 150 (Dunbar's number)
  'acquaintance', // Beyond 150
]);
export type Tier = z.infer<typeof TierSchema>;

export const AutonomyLevelSchema = z.enum(['L0', 'L1', 'L2', 'L3']);
export type AutonomyLevel = z.infer<typeof AutonomyLevelSchema>;

// ============================================================================
// Address Schema (vCard 4.0 compatible)
// ============================================================================

export const AddressSchema = z.object({
  id: z.string().uuid(),
  type: z.enum(['home', 'work', 'other']).default('other'),
  streetAddress: z.string().optional(),
  locality: z.string().optional(),      // City
  region: z.string().optional(),        // State/Province
  postalCode: z.string().optional(),
  country: z.string().optional(),
  countryCode: z.string().length(2).optional(), // ISO 3166-1 alpha-2
  label: z.string().optional(),
  isPrimary: z.boolean().default(false),
  geo: z.object({
    latitude: z.number(),
    longitude: z.number(),
  }).optional(),
});
export type Address = z.infer<typeof AddressSchema>;

// ============================================================================
// Identifier Schema
// ============================================================================

export const IdentifierSchema = z.object({
  id: z.string().uuid(),
  type: IdentifierTypeSchema,
  value: z.string(),
  normalized: z.string(),               // Canonical form for matching
  label: z.string().optional(),         // "Work Email", "Personal"
  isPrimary: z.boolean().default(false),
  verified: z.boolean().default(false),
  source: z.string(),                   // Platform that provided this
  confidence: z.number().min(0).max(1).default(1),
  metadata: z.record(z.unknown()).optional(), // Platform-specific data
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type Identifier = z.infer<typeof IdentifierSchema>;

// ============================================================================
// Relationship Strength Schema (Granovetter dimensions)
// ============================================================================

export const StrengthDimensionsSchema = z.object({
  overall: z.number().min(0).max(1),
  recency: z.number().min(0).max(1),    // Time since last interaction
  frequency: z.number().min(0).max(1),  // How often we interact
  intimacy: z.number().min(0).max(1),   // Depth of interactions
  reciprocity: z.number().min(0).max(1), // Balance of give/take
});
export type StrengthDimensions = z.infer<typeof StrengthDimensionsSchema>;

// ============================================================================
// Relationship Schema
// ============================================================================

export const RelationshipSchema = z.object({
  id: z.string().uuid(),
  sourceId: z.string().uuid(),          // Contact A
  targetId: z.string().uuid(),          // Contact B
  type: RelationshipTypeSchema,
  label: z.string().optional(),         // "daughter", "wife", "mother", etc.
  strength: StrengthDimensionsSchema,
  context: z.array(z.string()).default([]), // "met at conference", "through work"
  since: z.date().optional(),           // When relationship started
  notes: z.string().optional(),
  validFrom: z.date(),
  validTo: z.date().optional(),         // If relationship ended
  source: z.string(),                   // How we learned about this
  confidence: z.number().min(0).max(1).default(1),
  metadata: z.record(z.unknown()).optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type Relationship = z.infer<typeof RelationshipSchema>;

// ============================================================================
// Interaction Schema
// ============================================================================

export const InteractionSchema = z.object({
  id: z.string().uuid(),
  contactId: z.string().uuid(),
  type: InteractionTypeSchema,
  platform: z.string(),                 // "email", "slack", "whatsapp"
  direction: z.enum(['inbound', 'outbound', 'bidirectional']),
  subject: z.string().optional(),       // Email subject, meeting title
  snippet: z.string().optional(),       // Brief content preview
  sentiment: z.enum(['positive', 'neutral', 'negative']).optional(),
  weight: z.number().min(0).max(1).default(0.5), // Interaction importance
  sourceRef: z.string().optional(),     // Reference to original (email UID, etc)
  participants: z.array(z.string().uuid()).optional(), // Other contacts involved
  metadata: z.record(z.unknown()).optional(),
  occurredAt: z.date(),                 // When it happened
  recordedAt: z.date(),                 // When we recorded it
});
export type Interaction = z.infer<typeof InteractionSchema>;

// ============================================================================
// Contact Schema (Main entity)
// ============================================================================

export const ContactSchema = z.object({
  id: z.string().uuid(),
  kind: ContactKindSchema.default('individual'),

  // Name fields (vCard 4.0 N property)
  displayName: z.string(),              // Full computed display name
  prefix: z.string().optional(),        // Dr., Mr., etc.
  givenName: z.string().optional(),     // First name
  additionalNames: z.array(z.string()).optional(), // Middle names
  familyName: z.string().optional(),    // Last name
  suffix: z.string().optional(),        // Jr., III, PhD
  nickname: z.string().optional(),

  // Avatar
  avatarUrl: z.string().url().optional(),
  avatarData: z.string().optional(),    // Base64 encoded

  // Identifiers (emails, phones, social handles)
  identifiers: z.array(IdentifierSchema).default([]),

  // Organization
  organization: z.string().optional(),
  jobTitle: z.string().optional(),
  department: z.string().optional(),
  role: z.string().optional(),

  // Addresses
  addresses: z.array(AddressSchema).default([]),

  // Dates
  birthday: z.date().optional(),
  anniversary: z.date().optional(),

  // Free-form
  notes: z.string().optional(),
  bio: z.string().optional(),

  // Categorization
  tags: z.array(z.string()).default([]),
  categories: z.array(z.string()).default([]),
  customFields: z.record(z.string()).default({}),

  // Relationship tracking (computed/cached)
  tier: TierSchema.optional(),
  lastInteraction: z.date().optional(),
  interactionCount: z.number().int().default(0),
  relationshipStrength: z.number().min(0).max(1).optional(),

  // Entity resolution
  mergedFrom: z.array(z.string().uuid()).default([]), // IDs of merged contacts
  canonicalId: z.string().uuid().optional(), // If this merged into another

  // Metadata
  source: z.string(),                   // Primary source of this contact
  sources: z.array(z.string()).default([]), // All platforms we've seen them
  confidence: z.number().min(0).max(1).default(1),
  isStarred: z.boolean().default(false),
  isArchived: z.boolean().default(false),

  // AI features
  embedding: z.array(z.number()).optional(), // Vector for semantic search
  suggestedTags: z.array(z.string()).optional(),
  lastAnalyzed: z.date().optional(),

  // Timestamps
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type Contact = z.infer<typeof ContactSchema>;

// ============================================================================
// Contact Creation Input (subset of Contact)
// ============================================================================

export const ContactInputSchema = z.object({
  kind: ContactKindSchema.optional(),
  displayName: z.string().optional(), // Will be computed if not provided
  prefix: z.string().optional(),
  givenName: z.string().optional(),
  additionalNames: z.array(z.string()).optional(),
  familyName: z.string().optional(),
  suffix: z.string().optional(),
  nickname: z.string().optional(),
  avatarUrl: z.string().url().optional(),
  avatarData: z.string().optional(),
  identifiers: z.array(z.object({
    type: IdentifierTypeSchema,
    value: z.string(),
    normalized: z.string().optional(),
    label: z.string().optional(),
    isPrimary: z.boolean().optional(),
    verified: z.boolean().optional(),
    source: z.string(),
    confidence: z.number().min(0).max(1).optional(),
    metadata: z.record(z.unknown()).optional(),
  })).optional(),
  organization: z.string().optional(),
  jobTitle: z.string().optional(),
  department: z.string().optional(),
  role: z.string().optional(),
  addresses: z.array(z.object({
    type: z.enum(['home', 'work', 'other']).optional(),
    streetAddress: z.string().optional(),
    locality: z.string().optional(),
    region: z.string().optional(),
    postalCode: z.string().optional(),
    country: z.string().optional(),
    countryCode: z.string().length(2).optional(),
    label: z.string().optional(),
    isPrimary: z.boolean().optional(),
    geo: z.object({
      latitude: z.number(),
      longitude: z.number(),
    }).optional(),
  })).optional(),
  birthday: z.date().optional(),
  anniversary: z.date().optional(),
  notes: z.string().optional(),
  bio: z.string().optional(),
  tags: z.array(z.string()).optional(),
  categories: z.array(z.string()).optional(),
  customFields: z.record(z.string()).optional(),
  source: z.string(),
  confidence: z.number().min(0).max(1).optional(),
  isStarred: z.boolean().optional(),
  isArchived: z.boolean().optional(),
});
export type ContactInput = z.infer<typeof ContactInputSchema>;

// ============================================================================
// Entity Resolution Types
// ============================================================================

export const MatchCandidateSchema = z.object({
  contactId: z.string().uuid(),
  confidence: z.number().min(0).max(1),
  matchedOn: z.array(z.object({
    field: z.string(),
    sourceValue: z.string(),
    matchedValue: z.string(),
    score: z.number().min(0).max(1),
  })),
  suggestedAction: z.enum(['merge', 'link', 'ignore', 'review']),
});
export type MatchCandidate = z.infer<typeof MatchCandidateSchema>;

export const MergeDecisionSchema = z.object({
  sourceId: z.string().uuid(),
  targetId: z.string().uuid(),
  strategy: z.enum(['keep_target', 'keep_source', 'merge_fields']),
  fieldResolutions: z.record(z.enum(['source', 'target', 'both', 'custom'])),
  customValues: z.record(z.string()).optional(),
  confirmedBy: z.enum(['user', 'auto', 'rule']),
  confidence: z.number().min(0).max(1),
});
export type MergeDecision = z.infer<typeof MergeDecisionSchema>;

// ============================================================================
// Search Types
// ============================================================================

export const SearchResultSchema = z.object({
  contact: ContactSchema,
  score: z.number(),
  matchedFields: z.array(z.string()),
  highlights: z.record(z.string()).optional(),
});
export type SearchResult = z.infer<typeof SearchResultSchema>;

export const SearchOptionsSchema = z.object({
  query: z.string(),
  limit: z.number().int().positive().default(20),
  offset: z.number().int().nonnegative().default(0),
  filters: z.object({
    tags: z.array(z.string()).optional(),
    tiers: z.array(TierSchema).optional(),
    organizations: z.array(z.string()).optional(),
    sources: z.array(z.string()).optional(),
    hasEmail: z.boolean().optional(),
    hasPhone: z.boolean().optional(),
    isStarred: z.boolean().optional(),
    isArchived: z.boolean().optional(),
  }).optional(),
  sort: z.enum([
    'relevance',
    'name',
    'recent_interaction',
    'relationship_strength',
    'created',
    'updated',
  ]).default('relevance'),
  includeArchived: z.boolean().default(false),
});
export type SearchOptions = z.infer<typeof SearchOptionsSchema>;

// ============================================================================
// Suggestion Types
// ============================================================================

export const SuggestionSchema = z.object({
  id: z.string().uuid(),
  type: z.enum([
    'reconnect',        // Haven't talked in a while
    'introduce',        // Two contacts might benefit from knowing each other
    'merge',            // Potential duplicate
    'add_tag',          // Suggested tag
    'add_context',      // Missing information we could add
    'follow_up',        // Pending action with this contact
    'birthday',         // Upcoming birthday
    'anniversary',      // Upcoming work anniversary
  ]),
  priority: z.number().min(0).max(100),
  confidence: z.number().min(0).max(1),
  contactId: z.string().uuid(),
  relatedContactId: z.string().uuid().optional(),
  title: z.string(),
  description: z.string(),
  actionLabel: z.string(),
  dismissible: z.boolean().default(true),
  expiresAt: z.date().optional(),
  metadata: z.record(z.unknown()).optional(),
  createdAt: z.date(),
});
export type Suggestion = z.infer<typeof SuggestionSchema>;

// ============================================================================
// Platform Adapter Types
// ============================================================================

export const PlatformContactSchema = z.object({
  platformId: z.string(),
  platform: z.string(),
  rawData: z.record(z.unknown()),
  extractedContact: ContactInputSchema,
  extractedAt: z.date(),
});
export type PlatformContact = z.infer<typeof PlatformContactSchema>;

export const SyncStatusSchema = z.object({
  platform: z.string(),
  lastSync: z.date().optional(),
  status: z.enum(['idle', 'syncing', 'error', 'disabled']),
  contactsImported: z.number().int().default(0),
  contactsUpdated: z.number().int().default(0),
  errors: z.array(z.object({
    code: z.string(),
    message: z.string(),
    timestamp: z.date(),
  })).default([]),
});
export type SyncStatus = z.infer<typeof SyncStatusSchema>;

// ============================================================================
// Settings Types
// ============================================================================

export const SettingsSchema = z.object({
  autonomyLevel: AutonomyLevelSchema.default('L0'),
  autoMergeThreshold: z.number().min(0).max(1).default(0.95),
  autoTagEnabled: z.boolean().default(true),
  relationshipDecayEnabled: z.boolean().default(true),
  syncOnStartup: z.boolean().default(false),
  enabledPlatforms: z.array(z.string()).default(['email']),
  defaultTier: TierSchema.default('acquaintance'),
  privacyMode: z.enum(['full', 'minimal', 'off']).default('full'),
});
export type Settings = z.infer<typeof SettingsSchema>;

// ============================================================================
// Command Context
// ============================================================================

export const CommandContextSchema = z.object({
  activeContactId: z.string().uuid().optional(),
  lastSearchQuery: z.string().optional(),
  lastSearchResults: z.array(z.string().uuid()).optional(),
  conversationHistory: z.array(z.object({
    role: z.enum(['user', 'assistant']),
    content: z.string(),
  })).default([]),
});
export type CommandContext = z.infer<typeof CommandContextSchema>;

// ============================================================================
// Network/Graph Types
// ============================================================================

export const NetworkNodeSchema = z.object({
  contact: ContactSchema,
  degree: z.number().int(),              // Number of connections
  betweenness: z.number().optional(),    // Centrality score
  cluster: z.string().optional(),        // Community detection
});
export type NetworkNode = z.infer<typeof NetworkNodeSchema>;

export const NetworkEdgeSchema = z.object({
  source: z.string().uuid(),
  target: z.string().uuid(),
  relationship: RelationshipSchema,
  weight: z.number(),
});
export type NetworkEdge = z.infer<typeof NetworkEdgeSchema>;

export const NetworkGraphSchema = z.object({
  nodes: z.array(NetworkNodeSchema),
  edges: z.array(NetworkEdgeSchema),
  stats: z.object({
    totalNodes: z.number().int(),
    totalEdges: z.number().int(),
    avgDegree: z.number(),
    density: z.number(),
    clusters: z.number().int(),
  }),
});
export type NetworkGraph = z.infer<typeof NetworkGraphSchema>;

// ============================================================================
// Export all schemas for runtime validation
// ============================================================================

export const schemas = {
  IdentifierType: IdentifierTypeSchema,
  ContactKind: ContactKindSchema,
  RelationshipType: RelationshipTypeSchema,
  InteractionType: InteractionTypeSchema,
  Tier: TierSchema,
  AutonomyLevel: AutonomyLevelSchema,
  Address: AddressSchema,
  Identifier: IdentifierSchema,
  StrengthDimensions: StrengthDimensionsSchema,
  Relationship: RelationshipSchema,
  Interaction: InteractionSchema,
  Contact: ContactSchema,
  ContactInput: ContactInputSchema,
  MatchCandidate: MatchCandidateSchema,
  MergeDecision: MergeDecisionSchema,
  SearchResult: SearchResultSchema,
  SearchOptions: SearchOptionsSchema,
  Suggestion: SuggestionSchema,
  PlatformContact: PlatformContactSchema,
  SyncStatus: SyncStatusSchema,
  Settings: SettingsSchema,
  CommandContext: CommandContextSchema,
  NetworkNode: NetworkNodeSchema,
  NetworkEdge: NetworkEdgeSchema,
  NetworkGraph: NetworkGraphSchema,
};
