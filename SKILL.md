---
name: contacts
description: AI-powered unified contact management with semantic search, relationship tracking, entity resolution, and multi-platform integration. Use for managing contacts across email, WhatsApp, Discord, Slack with smart suggestions and Dunbar-tier categorization.
license: MIT
---

# @clawdbot/contacts - AI-Powered Unified Contact Hub

**Purpose**: Manage contacts across multiple platforms with AI-powered semantic search, relationship strength tracking, entity resolution, and smart suggestions.

**Key Features**:
- Semantic search via ChromaDB embeddings
- Granovetter relationship strength (recency, frequency, intimacy, reciprocity)
- Dunbar tier auto-categorization (inner_circle/close/active/casual/distant)
- Entity resolution with confidence scoring
- Platform adapters (email, WhatsApp, Discord, Slack)
- vCard 4.0 export compatibility

---

## Quick Start

```typescript
import { ContactSkill } from '@clawdbot/contacts';

const contacts = new ContactSkill({
  dbPath: './contacts.db',
  chromaUrl: 'http://localhost:8000', // Optional
});

await contacts.initialize();
```

---

## Commands Reference

### Basic Operations

```typescript
// Add a contact
await contacts.add({
  givenName: 'Jane',
  familyName: 'Smith',
  organization: 'Acme Corp',
  identifiers: [{
    type: 'email',
    value: 'jane@acme.com',
    source: 'manual',
    confidence: 1.0,
  }],
  source: 'manual',
});

// List contacts with pagination
const list = await contacts.list({ limit: 20, offset: 0 });

// View contact details
const view = await contacts.view(contactId);

// Edit contact
await contacts.edit(contactId, { jobTitle: 'Senior Engineer' });

// Delete contact
await contacts.delete(contactId);
```

### Search & Discovery

```typescript
// Semantic search (natural language)
const results = await contacts.search('engineers in San Francisco');

// Find by identifier
const found = await contacts.find('email', 'jane@acme.com');

// Find duplicates
const duplicates = await contacts.duplicates();
```

### Relationships

```typescript
// Create relationship
await contacts.relate(contact1Id, contact2Id, 'colleague', {
  notes: 'Work on same project',
});

// Get contact's network
const network = await contacts.network(contactId);
```

### AI Features

```typescript
// Get AI suggestions (reconnect, introductions, birthdays)
const suggestions = await contacts.suggest();

// Triage contacts (prioritize attention)
const triage = await contacts.triage();

// Analyze a contact
const analysis = await contacts.analyze(contactId);
```

### Platform Sync

```typescript
// Sync from all platforms
await contacts.sync();

// Sync from specific platform
await contacts.sync('email');

// Merge duplicate contacts
await contacts.merge(sourceId, targetId, {
  strategy: 'merge_fields',
  fieldResolutions: { jobTitle: 'source' },
});
```

### Export & Stats

```typescript
// Export to vCard
const vcard = await contacts.exportVCard([contactId]);

// Get statistics
const stats = await contacts.getStats();

// Get tier statistics
const tierStats = contacts.getTierStats();
```

---

## Relationship Strength Model

Based on Granovetter's tie strength theory:

| Dimension | Description | Weight |
|-----------|-------------|--------|
| **Recency** | How recently you interacted | 25% |
| **Frequency** | How often you interact | 25% |
| **Intimacy** | Depth of interactions | 25% |
| **Reciprocity** | Two-way communication balance | 25% |

### Dunbar Tiers

| Tier | Max Count | Min Strength | Description |
|------|-----------|--------------|-------------|
| inner_circle | 5 | 0.80 | Closest relationships |
| close | 15 | 0.60 | Close friends/colleagues |
| active | 50 | 0.40 | Regular contacts |
| casual | 150 | 0.20 | Acquaintances |
| distant | ∞ | 0.00 | Rarely contacted |

---

## Entity Resolution

Automatic duplicate detection with confidence scoring:

### Match Types

| Match Type | Confidence | Description |
|------------|------------|-------------|
| **Exact Email** | 95% | Same normalized email |
| **Exact Phone** | 90% | Same normalized phone |
| **Fuzzy Name** | 70-85% | Jaro-Winkler similarity > 0.85 |
| **Organization Match** | 60% | Same org + similar name |

### Merge Strategies

```typescript
// Keep source contact, merge fields from target
{ strategy: 'keep_source' }

// Keep target contact, merge fields from source
{ strategy: 'keep_target' }

// Merge fields intelligently
{
  strategy: 'merge_fields',
  fieldResolutions: {
    jobTitle: 'source',  // Use source's value
    organization: 'target',  // Use target's value
    notes: 'custom',  // Use custom value
  },
  customValues: {
    notes: 'Merged contact notes...',
  },
}
```

---

## Platform Adapters

### Email Adapter (Built-in)

```typescript
import { EmailAdapter } from '@clawdbot/contacts';

const emailAdapter = new EmailAdapter();
emailAdapter.setEmailSkill(emailSkillInstance);
await emailAdapter.connect();

// Extract contacts from inbox
const contacts = await emailAdapter.extractContacts({ limit: 500 });
```

### Creating Custom Adapters

```typescript
import { BaseAdapter, type PlatformAdapter } from '@clawdbot/contacts';

class MyPlatformAdapter extends BaseAdapter implements PlatformAdapter {
  readonly platform = 'my-platform';
  readonly name = 'My Platform';

  async connect(): Promise<void> {
    // Connect to platform
    this.connected = true;
    this.initSyncStatus();
  }

  async disconnect(): Promise<void> {
    this.connected = false;
  }

  async extractContacts(options?: ExtractOptions): Promise<PlatformContact[]> {
    // Extract contacts from platform
    return [];
  }

  async extractInteractions(contactId: string): Promise<Interaction[]> {
    // Extract interaction history
    return [];
  }
}
```

---

## AI Service Integration

### Semantic Search

ChromaDB powers natural language contact search:

```typescript
// Finds contacts matching semantic meaning
await contacts.search('people who work in fintech');
await contacts.search('contacts I haven\'t talked to in months');
await contacts.search('engineers interested in AI');
```

### Suggestion Types

| Type | Description |
|------|-------------|
| `reconnect` | Contacts you haven't reached out to recently |
| `introduce` | Potential introductions between contacts |
| `birthday` | Upcoming birthdays |
| `tags` | Suggested tags based on patterns |

---

## Settings & Autonomy

### Autonomy Levels

| Level | Description | Permissions |
|-------|-------------|-------------|
| L0 | Manual only | No auto-actions |
| L1 | Suggest | Show suggestions, user confirms |
| L2 | Assist | Auto-categorize, auto-tag |
| L3 | Autonomous | Auto-merge high-confidence duplicates |

```typescript
// Set autonomy level
contacts.setAutonomyLevel('L2');

// Get current settings
const settings = contacts.getSettings();

// Update settings
contacts.updateSettings({
  autoMergeThreshold: 0.95,
  syncIntervalMinutes: 30,
});
```

---

## Data Types

### Contact

```typescript
interface Contact {
  id: string;
  kind: 'individual' | 'organization' | 'group' | 'location';
  displayName: string;
  prefix?: string;
  givenName?: string;
  familyName?: string;
  nickname?: string;
  avatarUrl?: string;
  organization?: string;
  jobTitle?: string;
  department?: string;
  birthday?: Date;
  anniversary?: Date;
  notes?: string;
  bio?: string;
  categories: string[];
  tags: string[];
  tier: Tier;
  strength: number;
  strengthDimensions: StrengthDimensions;
  identifiers: Identifier[];
  addresses: Address[];
  sources: string[];
  mergedFrom: string[];
  isStarred: boolean;
  isArchived: boolean;
  confidence: number;
  createdAt: Date;
  updatedAt: Date;
  lastContactedAt?: Date;
}
```

### Identifier

```typescript
interface Identifier {
  id: string;
  type: 'email' | 'phone' | 'twitter' | 'linkedin' | 'github' | 'discord' | 'slack' | 'whatsapp' | 'telegram' | 'website' | 'other';
  value: string;
  normalized: string;
  label?: string;
  isPrimary: boolean;
  verified: boolean;
  source: string;
  confidence: number;
  metadata?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}
```

---

## Integration with @clawdbot/email

```typescript
import { EmailSkill } from '@clawdbot/email';
import { ContactSkill, EmailAdapter } from '@clawdbot/contacts';

// Initialize both skills
const email = new EmailSkill({ /* config */ });
const contacts = new ContactSkill({ /* config */ });

await email.initialize();
await contacts.initialize();

// Connect email adapter
const emailAdapter = contacts.getAdapterRegistry().get('email') as EmailAdapter;
emailAdapter.setEmailSkill(email);
await emailAdapter.connect();

// Sync contacts from email
await contacts.sync('email');
```

---

## Best Practices

### Performance

1. **Batch operations**: Use `list()` with pagination instead of individual `get()` calls
2. **Lazy loading**: Initialize ChromaDB only when AI features are needed
3. **Index maintenance**: Call `reindex()` periodically for large contact databases

### Data Quality

1. **Verify identifiers**: Set `verified: true` only for confirmed identifiers
2. **Confidence scores**: Use appropriate confidence (0.7-1.0) based on data source
3. **Regular deduplication**: Run `duplicates()` weekly to maintain clean data

### Privacy

1. **Local-first**: SQLite stores data locally by default
2. **Selective sync**: Only sync platforms user explicitly enables
3. **Encryption**: Use encrypted database path for sensitive contacts

---

## Troubleshooting

### ChromaDB Connection Issues

```typescript
// Check if ChromaDB is available
const aiService = contacts.getAIService();
// If ChromaDB fails, semantic search falls back to FTS5
```

### Duplicate Detection Too Aggressive

```typescript
// Increase merge threshold
contacts.updateSettings({
  autoMergeThreshold: 0.98, // Higher = more conservative
});
```

### Slow Searches

```typescript
// Reindex for better performance
await contacts.reindex();

// Use FTS for simple searches
const ftsResults = contacts.getStorage().searchFts('John');
```

---

**Version**: 0.1.0
**Dependencies**: better-sqlite3, chromadb, uuid, zod
**Peer Dependencies**: @clawdbot/email (optional)
**Quality Score**: 85/100
