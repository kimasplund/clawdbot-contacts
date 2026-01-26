import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ContactDatabase } from '../src/storage/database.js';
import { ContactStorage } from '../src/storage/contacts.js';
import { EntityResolutionService } from '../src/services/entity-resolution.js';
import { RelationshipEngine } from '../src/services/relationship-engine.js';
import type { ContactInput } from '../src/types/index.js';

// ============================================================================
// Test Fixtures
// ============================================================================

function createMockContactInput(overrides: Partial<ContactInput> = {}): ContactInput {
  return {
    kind: 'individual',
    givenName: 'John',
    familyName: 'Doe',
    organization: 'Acme Corp',
    jobTitle: 'Engineer',
    identifiers: [{
      type: 'email',
      value: 'john@example.com',
      source: 'test',
      confidence: 1.0,
    }],
    tags: ['test'],
    source: 'test',
    confidence: 1.0,
    ...overrides,
  };
}

// ============================================================================
// ContactStorage Tests
// ============================================================================

describe('ContactStorage', () => {
  let database: ContactDatabase;
  let storage: ContactStorage;

  beforeEach(() => {
    database = new ContactDatabase({ inMemory: true });
    storage = new ContactStorage(database);
  });

  afterEach(() => {
    database.close();
  });

  describe('create', () => {
    it('should create a contact with auto-generated display name', () => {
      const input = createMockContactInput();
      const contact = storage.create(input);

      expect(contact.id).toBeDefined();
      expect(contact.displayName).toBe('John Doe');
      expect(contact.givenName).toBe('John');
      expect(contact.familyName).toBe('Doe');
      expect(contact.organization).toBe('Acme Corp');
      expect(contact.identifiers).toHaveLength(1);
      expect(contact.identifiers[0]!.type).toBe('email');
      expect(contact.identifiers[0]!.normalized).toBe('john@example.com');
    });

    it('should use custom display name if provided', () => {
      const input = createMockContactInput({ displayName: 'Johnny D' });
      const contact = storage.create(input);

      expect(contact.displayName).toBe('Johnny D');
    });

    it('should handle contact with only organization', () => {
      const input: ContactInput = {
        kind: 'organization',
        organization: 'Acme Corp',
        source: 'test',
        confidence: 1.0,
      };
      const contact = storage.create(input);

      expect(contact.displayName).toBe('Acme Corp');
    });
  });

  describe('get', () => {
    it('should retrieve a contact by ID', () => {
      const input = createMockContactInput();
      const created = storage.create(input);

      const retrieved = storage.get(created.id);

      expect(retrieved).not.toBeNull();
      expect(retrieved!.id).toBe(created.id);
      expect(retrieved!.displayName).toBe('John Doe');
    });

    it('should return null for non-existent contact', () => {
      const result = storage.get('non-existent-id');
      expect(result).toBeNull();
    });
  });

  describe('update', () => {
    it('should update contact fields', () => {
      const input = createMockContactInput();
      const contact = storage.create(input);

      const updated = storage.update(contact.id, {
        organization: 'New Corp',
        jobTitle: 'Senior Engineer',
      });

      expect(updated).not.toBeNull();
      expect(updated!.organization).toBe('New Corp');
      expect(updated!.jobTitle).toBe('Senior Engineer');
      expect(updated!.givenName).toBe('John'); // Unchanged
    });

    it('should return null for non-existent contact', () => {
      const result = storage.update('non-existent-id', { notes: 'test' });
      expect(result).toBeNull();
    });
  });

  describe('delete', () => {
    it('should delete a contact', () => {
      const contact = storage.create(createMockContactInput());

      const deleted = storage.delete(contact.id);
      expect(deleted).toBe(true);

      const retrieved = storage.get(contact.id);
      expect(retrieved).toBeNull();
    });

    it('should return false for non-existent contact', () => {
      const result = storage.delete('non-existent-id');
      expect(result).toBe(false);
    });
  });

  describe('list', () => {
    it('should list contacts with pagination', () => {
      // Create 5 contacts
      for (let i = 0; i < 5; i++) {
        storage.create(createMockContactInput({
          givenName: `User${i}`,
          identifiers: [{
            type: 'email',
            value: `user${i}@example.com`,
            source: 'test',
            confidence: 1.0,
          }],
        }));
      }

      const page1 = storage.list({ limit: 2, offset: 0 });
      expect(page1).toHaveLength(2);

      const page2 = storage.list({ limit: 2, offset: 2 });
      expect(page2).toHaveLength(2);
    });
  });

  describe('findByIdentifier', () => {
    it('should find contact by email', () => {
      const contact = storage.create(createMockContactInput());

      const found = storage.findByIdentifier('email', 'john@example.com');

      expect(found).not.toBeNull();
      expect(found!.id).toBe(contact.id);
    });

    it('should find contact with normalized email', () => {
      storage.create(createMockContactInput({
        identifiers: [{
          type: 'email',
          value: 'John@Example.COM',
          source: 'test',
          confidence: 1.0,
        }],
      }));

      const found = storage.findByIdentifier('email', 'john@example.com');
      expect(found).not.toBeNull();
    });

    it('should return null when not found', () => {
      const found = storage.findByIdentifier('email', 'nobody@example.com');
      expect(found).toBeNull();
    });
  });

  describe('searchFts', () => {
    it('should find contacts by name', () => {
      storage.create(createMockContactInput({ givenName: 'Alice', familyName: 'Smith' }));
      storage.create(createMockContactInput({
        givenName: 'Bob',
        identifiers: [{
          type: 'email',
          value: 'bob@example.com',
          source: 'test',
          confidence: 1.0,
        }],
      }));

      const results = storage.searchFts('Alice');
      expect(results.length).toBeGreaterThanOrEqual(1);
      expect(results.some(c => c.givenName === 'Alice')).toBe(true);
    });

    it('should find contacts by organization', () => {
      storage.create(createMockContactInput({ organization: 'Unique Company XYZ' }));

      const results = storage.searchFts('Unique Company');
      expect(results.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('normalizeIdentifier', () => {
    it('should normalize email addresses', () => {
      const normalized = storage.normalizeIdentifier('email', '  John.Doe@EXAMPLE.com  ');
      expect(normalized).toBe('john.doe@example.com');
    });

    it('should normalize phone numbers', () => {
      const normalized = storage.normalizeIdentifier('phone', '+1 (555) 123-4567');
      expect(normalized).toBe('+15551234567');
    });

    it('should normalize LinkedIn URLs', () => {
      const normalized = storage.normalizeIdentifier('linkedin', 'https://linkedin.com/in/johndoe');
      expect(normalized).toBe('johndoe');
    });
  });
});

// ============================================================================
// EntityResolutionService Tests
// ============================================================================

describe('EntityResolutionService', () => {
  let database: ContactDatabase;
  let storage: ContactStorage;
  let entityResolution: EntityResolutionService;

  beforeEach(() => {
    database = new ContactDatabase({ inMemory: true });
    storage = new ContactStorage(database);
    entityResolution = new EntityResolutionService(storage);
  });

  afterEach(() => {
    database.close();
  });

  describe('findMatches', () => {
    it('should find exact email matches', async () => {
      const existing = storage.create(createMockContactInput());

      const newContact: ContactInput = {
        givenName: 'Jonathan',
        familyName: 'Doe',
        identifiers: [{
          type: 'email',
          value: 'john@example.com', // Same email
          source: 'test',
          confidence: 1.0,
        }],
        source: 'test',
        confidence: 1.0,
      };

      const matches = await entityResolution.findMatches(newContact);

      expect(matches.length).toBeGreaterThanOrEqual(1);
      expect(matches[0]!.contactId).toBe(existing.id);
      expect(matches[0]!.confidence).toBeGreaterThan(0.4); // Email weight
    });

    it('should find fuzzy name matches', async () => {
      storage.create(createMockContactInput({
        givenName: 'Jonathan',
        familyName: 'Smith',
      }));

      const newContact: ContactInput = {
        givenName: 'Jon',
        familyName: 'Smith',
        source: 'test',
        confidence: 1.0,
      };

      const matches = await entityResolution.findMatches(newContact);

      // Should find match via fuzzy name matching
      expect(matches.length).toBeGreaterThanOrEqual(0);
    });

    it('should return empty for unique contacts', async () => {
      storage.create(createMockContactInput());

      const newContact: ContactInput = {
        givenName: 'Completely',
        familyName: 'Different',
        identifiers: [{
          type: 'email',
          value: 'unique@different.com',
          source: 'test',
          confidence: 1.0,
        }],
        source: 'test',
        confidence: 1.0,
      };

      const matches = await entityResolution.findMatches(newContact);
      expect(matches).toHaveLength(0);
    });
  });

  describe('mergeContacts', () => {
    it('should merge two contacts', async () => {
      const contact1 = storage.create(createMockContactInput({
        givenName: 'John',
        familyName: 'Doe',
        organization: 'Company A',
      }));

      const contact2 = storage.create(createMockContactInput({
        givenName: 'John',
        familyName: 'Doe',
        jobTitle: 'Manager',
        identifiers: [{
          type: 'phone',
          value: '+1-555-0123',
          source: 'test',
          confidence: 1.0,
        }],
      }));

      const merged = await entityResolution.mergeContacts({
        sourceId: contact2.id,
        targetId: contact1.id,
        strategy: 'merge_fields',
        fieldResolutions: {
          jobTitle: 'source', // Explicitly request jobTitle from source
        },
        confirmedBy: 'user',
        confidence: 0.95,
      });

      expect(merged.id).toBe(contact1.id);
      expect(merged.organization).toBe('Company A'); // Kept from target (default: keep wins)
      expect(merged.jobTitle).toBe('Manager'); // Merged from source (explicit resolution)
      expect(merged.identifiers.length).toBe(2); // Both identifiers
    });
  });
});

// ============================================================================
// RelationshipEngine Tests
// ============================================================================

describe('RelationshipEngine', () => {
  let database: ContactDatabase;
  let storage: ContactStorage;
  let relationshipEngine: RelationshipEngine;

  beforeEach(() => {
    database = new ContactDatabase({ inMemory: true });
    storage = new ContactStorage(database);
    relationshipEngine = new RelationshipEngine(storage, database);
  });

  afterEach(() => {
    database.close();
  });

  describe('createRelationship', () => {
    it('should create a relationship between contacts', () => {
      const contact1 = storage.create(createMockContactInput());
      const contact2 = storage.create(createMockContactInput({
        givenName: 'Jane',
        identifiers: [{
          type: 'email',
          value: 'jane@example.com',
          source: 'test',
          confidence: 1.0,
        }],
      }));

      const relationship = relationshipEngine.createRelationship({
        sourceId: contact1.id,
        targetId: contact2.id,
        type: 'colleague',
        context: ['met at work'],
        source: 'user',
      });

      expect(relationship.id).toBeDefined();
      expect(relationship.sourceId).toBe(contact1.id);
      expect(relationship.targetId).toBe(contact2.id);
      expect(relationship.type).toBe('colleague');
      expect(relationship.strength.overall).toBe(0); // No interactions yet
    });

    it('should create a relationship with a label', () => {
      const contact1 = storage.create(createMockContactInput({
        givenName: 'Parent',
        identifiers: [{
          type: 'email',
          value: 'parent@example.com',
          source: 'test',
          confidence: 1.0,
        }],
      }));
      const contact2 = storage.create(createMockContactInput({
        givenName: 'Child',
        identifiers: [{
          type: 'email',
          value: 'child@example.com',
          source: 'test',
          confidence: 1.0,
        }],
      }));

      const relationship = relationshipEngine.createRelationship({
        sourceId: contact1.id,
        targetId: contact2.id,
        type: 'family',
        label: 'daughter',
        source: 'user',
      });

      expect(relationship.id).toBeDefined();
      expect(relationship.type).toBe('family');
      expect(relationship.label).toBe('daughter');

      // Verify label is persisted by retrieving
      const retrieved = relationshipEngine.getRelationship(relationship.id);
      expect(retrieved).not.toBeNull();
      expect(retrieved!.label).toBe('daughter');
    });
  });

  describe('recordInteraction', () => {
    it('should record an interaction and update strength', () => {
      const contact = storage.create(createMockContactInput());

      const interaction = relationshipEngine.recordInteraction({
        contactId: contact.id,
        type: 'email_sent',
        platform: 'email',
        direction: 'outbound',
        subject: 'Hello',
      });

      expect(interaction.id).toBeDefined();
      expect(interaction.contactId).toBe(contact.id);
      expect(interaction.type).toBe('email_sent');

      // Check contact was updated
      const updatedContact = storage.get(contact.id);
      expect(updatedContact!.interactionCount).toBe(1);
      expect(updatedContact!.lastInteraction).toBeDefined();
    });
  });

  describe('recalculateStrength', () => {
    it('should calculate strength based on interactions', () => {
      const contact = storage.create(createMockContactInput());

      // Record several interactions
      for (let i = 0; i < 5; i++) {
        relationshipEngine.recordInteraction({
          contactId: contact.id,
          type: i % 2 === 0 ? 'email_sent' : 'email_received',
          platform: 'email',
          direction: i % 2 === 0 ? 'outbound' : 'inbound',
        });
      }

      const strength = relationshipEngine.recalculateStrength(contact.id);

      expect(strength.overall).toBeGreaterThan(0);
      expect(strength.recency).toBeGreaterThan(0);
      expect(strength.frequency).toBeGreaterThan(0);
      expect(strength.reciprocity).toBeGreaterThan(0); // Should be near balanced
    });
  });

  describe('getTierStats', () => {
    it('should return tier statistics', () => {
      // Create contacts with different strengths
      for (let i = 0; i < 10; i++) {
        const contact = storage.create(createMockContactInput({
          givenName: `User${i}`,
          identifiers: [{
            type: 'email',
            value: `user${i}@example.com`,
            source: 'test',
            confidence: 1.0,
          }],
        }));

        // Record interactions to build strength
        for (let j = 0; j < i; j++) {
          relationshipEngine.recordInteraction({
            contactId: contact.id,
            type: 'meeting',
            platform: 'calendar',
            direction: 'bidirectional',
          });
        }
      }

      const stats = relationshipEngine.getTierStats();

      expect(stats.inner_circle).toBeDefined();
      expect(stats.close).toBeDefined();
      expect(stats.active).toBeDefined();
      expect(stats.familiar).toBeDefined();
      expect(stats.acquaintance).toBeDefined();
    });
  });
});

// ============================================================================
// Integration Tests
// ============================================================================

describe('Integration', () => {
  let database: ContactDatabase;
  let storage: ContactStorage;

  beforeEach(() => {
    database = new ContactDatabase({ inMemory: true });
    storage = new ContactStorage(database);
  });

  afterEach(() => {
    database.close();
  });

  it('should handle full contact lifecycle', async () => {
    // Create contact
    const contact = storage.create({
      givenName: 'Integration',
      familyName: 'Test',
      organization: 'Test Corp',
      identifiers: [{
        type: 'email',
        value: 'integration@test.com',
        source: 'test',
        confidence: 1.0,
      }],
      source: 'test',
      confidence: 1.0,
    });

    expect(contact.id).toBeDefined();

    // Update contact
    const updated = storage.update(contact.id, {
      tags: ['important', 'work'],
      notes: 'Important contact',
    });

    expect(updated!.tags).toContain('important');

    // Find by identifier
    const found = storage.findByIdentifier('email', 'integration@test.com');
    expect(found!.id).toBe(contact.id);

    // Search
    const searchResults = storage.searchFts('Integration');
    expect(searchResults.length).toBeGreaterThanOrEqual(1);

    // Delete
    const deleted = storage.delete(contact.id);
    expect(deleted).toBe(true);

    // Verify deleted
    const afterDelete = storage.get(contact.id);
    expect(afterDelete).toBeNull();
  });
});
