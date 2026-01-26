import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Neo4jService, type ContactNode } from '../src/services/neo4j-service.js';
import { TimescaleService, type ContactActivity } from '../src/services/timescale-service.js';
import { v4 as uuidv4 } from 'uuid';
import type { Contact, Relationship, StrengthDimensions } from '../src/types/index.js';

// Load from environment variables with defaults for testing
const NEO4J_URI = process.env.NEO4J_URI || 'bolt://localhost:7687';
const NEO4J_USER = process.env.NEO4J_USER || 'neo4j';
const NEO4J_PASSWORD = process.env.NEO4J_PASSWORD || 'password';
const TIMESCALE_HOST = process.env.TIMESCALE_HOST || 'localhost';
const TIMESCALE_PORT = parseInt(process.env.TIMESCALE_PORT || '5432', 10);
const TIMESCALE_DATABASE = process.env.TIMESCALE_DATABASE || 'clawdbot';
const TIMESCALE_USER = process.env.TIMESCALE_USER || 'clawdbot';
const TIMESCALE_PASSWORD = process.env.TIMESCALE_PASSWORD || 'password';

// ============================================================================
// Neo4j Service Tests
// ============================================================================

describe('Neo4jService', () => {
  let neo4j: Neo4jService;
  let testContactId1: string;
  let testContactId2: string;
  let testContactId3: string;

  // Helper to create a mock contact
  function createMockContact(overrides: Partial<Contact> = {}): Contact {
    const id = uuidv4();
    return {
      id,
      kind: 'individual',
      displayName: `Test Contact ${id.slice(0, 8)}`,
      identifiers: [],
      addresses: [],
      tags: [],
      categories: [],
      customFields: {},
      source: 'test',
      sources: ['test'],
      interactionCount: 0,
      mergedFrom: [],
      confidence: 1,
      isStarred: false,
      isArchived: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    } as Contact;
  }

  // Helper to create a mock relationship
  function createMockRelationship(
    sourceId: string,
    targetId: string,
    type: string = 'colleague'
  ): Relationship {
    const id = uuidv4();
    const strength: StrengthDimensions = {
      overall: 0.5,
      recency: 0.5,
      frequency: 0.5,
      intimacy: 0.5,
      reciprocity: 0.5,
    };
    return {
      id,
      sourceId,
      targetId,
      type: type as Relationship['type'],
      strength,
      context: [],
      validFrom: new Date(),
      source: 'test',
      confidence: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  }

  beforeAll(async () => {
    neo4j = new Neo4jService({
      uri: NEO4J_URI,
      username: NEO4J_USER,
      password: NEO4J_PASSWORD,
    });

    try {
      await neo4j.initialize();
    } catch (error) {
      console.warn('Neo4j not available, skipping tests:', error);
    }
  });

  afterAll(async () => {
    // Clean up test data
    if (neo4j.isConnected()) {
      if (testContactId1) await neo4j.removeContact(testContactId1);
      if (testContactId2) await neo4j.removeContact(testContactId2);
      if (testContactId3) await neo4j.removeContact(testContactId3);
      await neo4j.close();
    }
  });

  beforeEach(() => {
    testContactId1 = uuidv4();
    testContactId2 = uuidv4();
    testContactId3 = uuidv4();
  });

  describe('when Neo4j is available', () => {
    it('should connect and initialize', () => {
      if (!neo4j.isConnected()) {
        console.warn('Skipping: Neo4j not available');
        return;
      }
      expect(neo4j.isConnected()).toBe(true);
    });

    it('should upsert and retrieve contacts', async () => {
      if (!neo4j.isConnected()) {
        console.warn('Skipping: Neo4j not available');
        return;
      }

      const contact = createMockContact({
        id: testContactId1,
        displayName: 'Alice Test',
        organization: 'TestCorp',
        tier: 'active',
      });

      await neo4j.upsertContact(contact);

      // Verify by checking graph stats
      const stats = await neo4j.getGraphStats();
      expect(stats.totalNodes).toBeGreaterThanOrEqual(1);
    });

    it('should create relationships between contacts', async () => {
      if (!neo4j.isConnected()) {
        console.warn('Skipping: Neo4j not available');
        return;
      }

      const contact1 = createMockContact({
        id: testContactId1,
        displayName: 'Alice',
      });
      const contact2 = createMockContact({
        id: testContactId2,
        displayName: 'Bob',
      });

      await neo4j.upsertContact(contact1);
      await neo4j.upsertContact(contact2);

      const relationship = createMockRelationship(testContactId1, testContactId2, 'colleague');
      await neo4j.upsertRelationship(relationship);

      const relationships = await neo4j.getRelationships(testContactId1);
      expect(relationships.length).toBeGreaterThanOrEqual(1);
    });

    it('should find shortest path between contacts', async () => {
      if (!neo4j.isConnected()) {
        console.warn('Skipping: Neo4j not available');
        return;
      }

      // Create chain: A -> B -> C
      const contactA = createMockContact({ id: testContactId1, displayName: 'Alice' });
      const contactB = createMockContact({ id: testContactId2, displayName: 'Bob' });
      const contactC = createMockContact({ id: testContactId3, displayName: 'Charlie' });

      await neo4j.upsertContact(contactA);
      await neo4j.upsertContact(contactB);
      await neo4j.upsertContact(contactC);

      await neo4j.upsertRelationship(createMockRelationship(testContactId1, testContactId2));
      await neo4j.upsertRelationship(createMockRelationship(testContactId2, testContactId3));

      const path = await neo4j.findShortestPath(testContactId1, testContactId3);

      expect(path).not.toBeNull();
      expect(path!.length).toBe(2); // A -> B -> C is 2 hops
    });

    it('should find mutual connections', async () => {
      if (!neo4j.isConnected()) {
        console.warn('Skipping: Neo4j not available');
        return;
      }

      // A knows B, C knows B -> B is mutual
      const contactA = createMockContact({ id: testContactId1, displayName: 'Alice' });
      const contactB = createMockContact({ id: testContactId2, displayName: 'Bob' });
      const contactC = createMockContact({ id: testContactId3, displayName: 'Charlie' });

      await neo4j.upsertContact(contactA);
      await neo4j.upsertContact(contactB);
      await neo4j.upsertContact(contactC);

      await neo4j.upsertRelationship(createMockRelationship(testContactId1, testContactId2));
      await neo4j.upsertRelationship(createMockRelationship(testContactId3, testContactId2));

      const mutual = await neo4j.getMutualConnections(testContactId1, testContactId3);
      expect(mutual.some((c: ContactNode) => c.id === testContactId2)).toBe(true);
    });
  });
});

// ============================================================================
// TimescaleDB Service Tests
// ============================================================================

describe('TimescaleService', () => {
  let timescale: TimescaleService;
  let testContactId: string;

  beforeAll(async () => {
    timescale = new TimescaleService({
      host: TIMESCALE_HOST,
      port: TIMESCALE_PORT,
      database: TIMESCALE_DATABASE,
      user: TIMESCALE_USER,
      password: TIMESCALE_PASSWORD,
    });

    try {
      await timescale.initialize();
    } catch (error) {
      console.warn('TimescaleDB not available, skipping tests:', error);
    }
  });

  afterAll(async () => {
    if (timescale.isConnected()) {
      // Clean up test data
      if (testContactId) {
        await timescale.deleteContactInteractions(testContactId);
      }
      await timescale.close();
    }
  });

  beforeEach(() => {
    testContactId = uuidv4();
  });

  describe('when TimescaleDB is available', () => {
    it('should connect and initialize', () => {
      if (!timescale.isConnected()) {
        console.warn('Skipping: TimescaleDB not available');
        return;
      }
      expect(timescale.isConnected()).toBe(true);
    });

    it('should record a view interaction', async () => {
      if (!timescale.isConnected()) {
        console.warn('Skipping: TimescaleDB not available');
        return;
      }

      const id = await timescale.recordView(testContactId);
      expect(id).toBeDefined();
      expect(typeof id).toBe('string');
    });

    it('should record different interaction types', async () => {
      if (!timescale.isConnected()) {
        console.warn('Skipping: TimescaleDB not available');
        return;
      }

      await timescale.recordView(testContactId);
      await timescale.recordMessage(testContactId, 'outbound', 'whatsapp');
      await timescale.recordCall(testContactId, 'inbound');
      await timescale.recordEmail(testContactId, 'outbound', 'Test Subject');
      await timescale.recordMeeting(testContactId, 'Weekly Sync');

      const stats = await timescale.getInteractionStats(testContactId);
      expect(stats).not.toBeNull();
      expect(stats!.totalInteractions).toBe(5);
      expect(stats!.viewCount).toBe(1);
      expect(stats!.messageCount).toBe(1);
      expect(stats!.callCount).toBe(1);
      expect(stats!.emailCount).toBe(1);
      expect(stats!.meetingCount).toBe(1);
    });

    it('should get interaction history', async () => {
      if (!timescale.isConnected()) {
        console.warn('Skipping: TimescaleDB not available');
        return;
      }

      // Record some interactions
      await timescale.recordView(testContactId);
      await timescale.recordMessage(testContactId, 'outbound', 'slack');

      const history = await timescale.getInteractionHistory(testContactId);
      expect(history.length).toBeGreaterThanOrEqual(2);
      expect(history[0]!.contactId).toBe(testContactId);
    });

    it('should get recently contacted contacts', async () => {
      if (!timescale.isConnected()) {
        console.warn('Skipping: TimescaleDB not available');
        return;
      }

      await timescale.recordView(testContactId);

      const recent = await timescale.getRecentContacts(7);
      expect(recent.some((c: ContactActivity) => c.contactId === testContactId)).toBe(true);
    });

    it('should get stale contacts', async () => {
      if (!timescale.isConnected()) {
        console.warn('Skipping: TimescaleDB not available');
        return;
      }

      // Record an old interaction (by directly inserting with old date)
      await timescale.recordInteraction({
        contactId: testContactId,
        eventType: 'view',
        occurredAt: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000), // 60 days ago
      });

      const stale = await timescale.getStaleContacts(30);
      expect(stale.some((c: ContactActivity) => c.contactId === testContactId)).toBe(true);
    });

    it('should get overall statistics', async () => {
      if (!timescale.isConnected()) {
        console.warn('Skipping: TimescaleDB not available');
        return;
      }

      const stats = await timescale.getOverallStats();
      expect(stats.totalInteractions).toBeGreaterThanOrEqual(0);
      expect(stats.uniqueContacts).toBeGreaterThanOrEqual(0);
      expect(typeof stats.interactionsByType).toBe('object');
    });
  });
});
