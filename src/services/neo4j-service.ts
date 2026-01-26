/**
 * Neo4j Graph Service
 *
 * Provides graph storage and querying for contact relationships.
 * Enables queries like "who knows who", "degrees of separation",
 * and network analysis features.
 */

import neo4j, { Driver, Session, type Record as Neo4jRecord, Integer } from 'neo4j-driver';
import type {
  Contact,
  Relationship,
  RelationshipType,
  StrengthDimensions,
} from '../types/index.js';

// ============================================================================
// Configuration
// ============================================================================

export interface Neo4jConfig {
  /** Neo4j bolt URL */
  uri: string;
  /** Username */
  username: string;
  /** Password */
  password: string;
  /** Database name (neo4j 4.0+) */
  database?: string;
}

const DEFAULT_CONFIG: Neo4jConfig = {
  uri: 'bolt://localhost:7687',
  username: 'neo4j',
  password: 'password',
  database: 'neo4j',
};

// ============================================================================
// Types
// ============================================================================

export interface GraphPath {
  contacts: Contact[];
  relationships: Relationship[];
  length: number;
}

export interface GraphStats {
  totalNodes: number;
  totalEdges: number;
  avgDegree: number;
  maxDegree: number;
  components: number;
}

export interface ContactNode {
  id: string;
  displayName: string;
  organization?: string;
  tier?: string;
  degree: number;
  pageRank?: number;
}

// ============================================================================
// Neo4j Service
// ============================================================================

export class Neo4jService {
  private driver: Driver | null = null;
  private config: Neo4jConfig;
  private initialized = false;

  constructor(config?: Partial<Neo4jConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Initialize the Neo4j connection
   */
  async initialize(): Promise<void> {
    if (this.initialized) return;

    try {
      this.driver = neo4j.driver(
        this.config.uri,
        neo4j.auth.basic(this.config.username, this.config.password),
        {
          maxConnectionPoolSize: 50,
          connectionAcquisitionTimeout: 30000,
        }
      );

      // Verify connectivity
      await this.driver.verifyConnectivity();

      // Create indexes and constraints
      await this.initializeSchema();

      this.initialized = true;
    } catch (error) {
      console.error('Failed to initialize Neo4j:', error);
      throw error;
    }
  }

  /**
   * Initialize schema (indexes and constraints)
   */
  private async initializeSchema(): Promise<void> {
    const session = this.getSession();
    try {
      // Create constraint for Contact id uniqueness
      await session.run(`
        CREATE CONSTRAINT contact_id IF NOT EXISTS
        FOR (c:Contact) REQUIRE c.id IS UNIQUE
      `);

      // Create index for faster lookups
      await session.run(`
        CREATE INDEX contact_name IF NOT EXISTS
        FOR (c:Contact) ON (c.displayName)
      `);

      await session.run(`
        CREATE INDEX contact_org IF NOT EXISTS
        FOR (c:Contact) ON (c.organization)
      `);

      await session.run(`
        CREATE INDEX contact_tier IF NOT EXISTS
        FOR (c:Contact) ON (c.tier)
      `);
    } finally {
      await session.close();
    }
  }

  private ensureInitialized(): void {
    if (!this.initialized || !this.driver) {
      throw new Error('Neo4jService not initialized. Call initialize() first.');
    }
  }

  private getSession(): Session {
    this.ensureInitialized();
    return this.driver!.session({
      database: this.config.database,
    });
  }

  // ============================================================================
  // Contact Node Operations
  // ============================================================================

  /**
   * Create or update a contact node in the graph
   */
  async upsertContact(contact: Contact): Promise<void> {
    const session = this.getSession();
    try {
      await session.run(
        `
        MERGE (c:Contact {id: $id})
        SET c.displayName = $displayName,
            c.organization = $organization,
            c.jobTitle = $jobTitle,
            c.tier = $tier,
            c.relationshipStrength = $relationshipStrength,
            c.tags = $tags,
            c.updatedAt = datetime()
        `,
        {
          id: contact.id,
          displayName: contact.displayName,
          organization: contact.organization || null,
          jobTitle: contact.jobTitle || null,
          tier: contact.tier || 'acquaintance',
          relationshipStrength: contact.relationshipStrength || 0,
          tags: contact.tags,
        }
      );
    } finally {
      await session.close();
    }
  }

  /**
   * Remove a contact node (and all relationships)
   */
  async removeContact(contactId: string): Promise<void> {
    const session = this.getSession();
    try {
      await session.run(
        `
        MATCH (c:Contact {id: $id})
        DETACH DELETE c
        `,
        { id: contactId }
      );
    } finally {
      await session.close();
    }
  }

  // ============================================================================
  // Relationship Operations
  // ============================================================================

  /**
   * Create or update a relationship in the graph
   */
  async upsertRelationship(relationship: Relationship): Promise<void> {
    const session = this.getSession();
    try {
      // Neo4j relationship types can't have dashes, so we'll store type as property
      // and use KNOWS as the generic relationship type
      await session.run(
        `
        MATCH (source:Contact {id: $sourceId})
        MATCH (target:Contact {id: $targetId})
        MERGE (source)-[r:KNOWS {id: $id}]->(target)
        SET r.type = $type,
            r.label = $label,
            r.strengthOverall = $strengthOverall,
            r.strengthRecency = $strengthRecency,
            r.strengthFrequency = $strengthFrequency,
            r.strengthIntimacy = $strengthIntimacy,
            r.strengthReciprocity = $strengthReciprocity,
            r.context = $context,
            r.since = $since,
            r.notes = $notes,
            r.source = $source,
            r.confidence = $confidence,
            r.updatedAt = datetime()
        `,
        {
          id: relationship.id,
          sourceId: relationship.sourceId,
          targetId: relationship.targetId,
          type: relationship.type,
          label: relationship.label || null,
          strengthOverall: relationship.strength.overall,
          strengthRecency: relationship.strength.recency,
          strengthFrequency: relationship.strength.frequency,
          strengthIntimacy: relationship.strength.intimacy,
          strengthReciprocity: relationship.strength.reciprocity,
          context: relationship.context,
          since: relationship.since?.toISOString() || null,
          notes: relationship.notes || null,
          source: relationship.source,
          confidence: relationship.confidence,
        }
      );
    } finally {
      await session.close();
    }
  }

  /**
   * Remove a relationship from the graph
   */
  async removeRelationship(relationshipId: string): Promise<void> {
    const session = this.getSession();
    try {
      await session.run(
        `
        MATCH ()-[r:KNOWS {id: $id}]->()
        DELETE r
        `,
        { id: relationshipId }
      );
    } finally {
      await session.close();
    }
  }

  /**
   * Get all relationships for a contact from the graph
   */
  async getRelationships(contactId: string): Promise<Array<{
    sourceId: string;
    targetId: string;
    type: RelationshipType;
    label?: string;
    strength: StrengthDimensions;
  }>> {
    const session = this.getSession();
    try {
      const result = await session.run(
        `
        MATCH (c:Contact {id: $id})-[r:KNOWS]-(other:Contact)
        RETURN c.id as sourceId, other.id as targetId, 
               r.type as type, r.label as label,
               r.strengthOverall as overall, r.strengthRecency as recency,
               r.strengthFrequency as frequency, r.strengthIntimacy as intimacy,
               r.strengthReciprocity as reciprocity,
               startNode(r).id = $id as isOutgoing
        `,
        { id: contactId }
      );

      return result.records.map((record: Neo4jRecord) => ({
        sourceId: record.get('isOutgoing') ? contactId : record.get('targetId'),
        targetId: record.get('isOutgoing') ? record.get('targetId') : contactId,
        type: record.get('type') as RelationshipType,
        label: record.get('label') || undefined,
        strength: {
          overall: record.get('overall') || 0,
          recency: record.get('recency') || 0,
          frequency: record.get('frequency') || 0,
          intimacy: record.get('intimacy') || 0,
          reciprocity: record.get('reciprocity') || 0.5,
        },
      }));
    } finally {
      await session.close();
    }
  }

  // ============================================================================
  // Graph Queries
  // ============================================================================

  /**
   * Find the shortest path between two contacts (degrees of separation)
   */
  async findShortestPath(
    contact1Id: string,
    contact2Id: string,
    maxDepth: number = 6
  ): Promise<GraphPath | null> {
    const session = this.getSession();
    try {
      const result = await session.run(
        `
        MATCH path = shortestPath(
          (a:Contact {id: $id1})-[:KNOWS*1..${maxDepth}]-(b:Contact {id: $id2})
        )
        RETURN [n IN nodes(path) | n {.id, .displayName, .organization, .tier}] as contacts,
               [r IN relationships(path) | r {.id, .type, .label, .strengthOverall}] as relationships,
               length(path) as pathLength
        `,
        { id1: contact1Id, id2: contact2Id }
      );

      if (result.records.length === 0) {
        return null;
      }

      const record = result.records[0]!;
      const pathLength = record.get('pathLength');

      return {
        contacts: record.get('contacts').map((c: Record<string, unknown>) => ({
          id: c.id,
          displayName: c.displayName,
          organization: c.organization,
          tier: c.tier,
        })) as Contact[],
        relationships: record.get('relationships').map((r: Record<string, unknown>) => ({
          id: r.id,
          type: r.type,
          label: r.label,
          strength: { overall: r.strengthOverall || 0 },
        })) as Relationship[],
        length: typeof pathLength === 'object' && 'toNumber' in pathLength 
          ? (pathLength as Integer).toNumber() 
          : pathLength as number,
      };
    } finally {
      await session.close();
    }
  }

  /**
   * Find all paths between two contacts (within max depth)
   */
  async findAllPaths(
    contact1Id: string,
    contact2Id: string,
    maxDepth: number = 4
  ): Promise<GraphPath[]> {
    const session = this.getSession();
    try {
      const result = await session.run(
        `
        MATCH path = (a:Contact {id: $id1})-[:KNOWS*1..${maxDepth}]-(b:Contact {id: $id2})
        WHERE ALL(n IN nodes(path) WHERE single(x IN nodes(path) WHERE x = n))
        RETURN [n IN nodes(path) | n {.id, .displayName, .organization}] as contacts,
               [r IN relationships(path) | r {.id, .type, .label}] as relationships,
               length(path) as pathLength
        ORDER BY length(path)
        LIMIT 10
        `,
        { id1: contact1Id, id2: contact2Id }
      );

      return result.records.map((record: Neo4jRecord) => {
        const pathLength = record.get('pathLength');
        return {
          contacts: record.get('contacts').map((c: Record<string, unknown>) => ({
            id: c.id,
            displayName: c.displayName,
            organization: c.organization,
          })) as Contact[],
          relationships: record.get('relationships').map((r: Record<string, unknown>) => ({
            id: r.id,
            type: r.type,
            label: r.label,
          })) as Relationship[],
          length: typeof pathLength === 'object' && 'toNumber' in pathLength
            ? (pathLength as Integer).toNumber()
            : pathLength as number,
        };
      });
    } finally {
      await session.close();
    }
  }

  /**
   * Get mutual connections between two contacts
   */
  async getMutualConnections(contact1Id: string, contact2Id: string): Promise<ContactNode[]> {
    const session = this.getSession();
    try {
      const result = await session.run(
        `
        MATCH (a:Contact {id: $id1})-[:KNOWS]-(mutual:Contact)-[:KNOWS]-(b:Contact {id: $id2})
        WHERE a <> b AND mutual <> a AND mutual <> b
        WITH DISTINCT mutual
        RETURN mutual.id as id, mutual.displayName as displayName, 
               mutual.organization as organization, mutual.tier as tier,
               size((mutual)-[:KNOWS]-()) as degree
        ORDER BY degree DESC
        `,
        { id1: contact1Id, id2: contact2Id }
      );

      return result.records.map((record: Neo4jRecord) => {
        const degree = record.get('degree');
        return {
          id: record.get('id'),
          displayName: record.get('displayName'),
          organization: record.get('organization') || undefined,
          tier: record.get('tier') || undefined,
          degree: typeof degree === 'object' && 'toNumber' in degree
            ? (degree as Integer).toNumber()
            : degree as number,
        };
      });
    } finally {
      await session.close();
    }
  }

  /**
   * Find contacts who know a specific person
   */
  async whoKnows(contactId: string, depth: number = 1): Promise<ContactNode[]> {
    const session = this.getSession();
    try {
      const result = await session.run(
        `
        MATCH (target:Contact {id: $id})<-[:KNOWS*1..${depth}]-(knower:Contact)
        WHERE knower.id <> $id
        WITH DISTINCT knower
        RETURN knower.id as id, knower.displayName as displayName,
               knower.organization as organization, knower.tier as tier,
               size((knower)-[:KNOWS]-()) as degree
        ORDER BY degree DESC
        `,
        { id: contactId }
      );

      return result.records.map((record: Neo4jRecord) => {
        const degree = record.get('degree');
        return {
          id: record.get('id'),
          displayName: record.get('displayName'),
          organization: record.get('organization') || undefined,
          tier: record.get('tier') || undefined,
          degree: typeof degree === 'object' && 'toNumber' in degree
            ? (degree as Integer).toNumber()
            : degree as number,
        };
      });
    } finally {
      await session.close();
    }
  }

  /**
   * Find all contacts a person knows (direct and indirect)
   */
  async knowsWho(contactId: string, depth: number = 1): Promise<ContactNode[]> {
    const session = this.getSession();
    try {
      const result = await session.run(
        `
        MATCH (source:Contact {id: $id})-[:KNOWS*1..${depth}]->(known:Contact)
        WHERE known.id <> $id
        WITH DISTINCT known
        RETURN known.id as id, known.displayName as displayName,
               known.organization as organization, known.tier as tier,
               size((known)-[:KNOWS]-()) as degree
        ORDER BY degree DESC
        `,
        { id: contactId }
      );

      return result.records.map((record: Neo4jRecord) => {
        const degree = record.get('degree');
        return {
          id: record.get('id'),
          displayName: record.get('displayName'),
          organization: record.get('organization') || undefined,
          tier: record.get('tier') || undefined,
          degree: typeof degree === 'object' && 'toNumber' in degree
            ? (degree as Integer).toNumber()
            : degree as number,
        };
      });
    } finally {
      await session.close();
    }
  }

  /**
   * Get network statistics
   */
  async getGraphStats(): Promise<GraphStats> {
    const session = this.getSession();
    try {
      const result = await session.run(`
        MATCH (c:Contact)
        WITH count(c) as nodeCount
        MATCH ()-[r:KNOWS]->()
        WITH nodeCount, count(r) as edgeCount
        MATCH (c:Contact)
        WITH nodeCount, edgeCount, c, size((c)-[:KNOWS]-()) as degree
        RETURN nodeCount, edgeCount, 
               avg(degree) as avgDegree, 
               max(degree) as maxDegree
      `);

      if (result.records.length === 0) {
        return {
          totalNodes: 0,
          totalEdges: 0,
          avgDegree: 0,
          maxDegree: 0,
          components: 0,
        };
      }

      const record = result.records[0]!;
      const nodeCount = record.get('nodeCount');
      const edgeCount = record.get('edgeCount');
      const maxDegree = record.get('maxDegree');

      return {
        totalNodes: typeof nodeCount === 'object' && 'toNumber' in nodeCount
          ? (nodeCount as Integer).toNumber()
          : nodeCount as number,
        totalEdges: typeof edgeCount === 'object' && 'toNumber' in edgeCount
          ? (edgeCount as Integer).toNumber()
          : edgeCount as number,
        avgDegree: record.get('avgDegree') || 0,
        maxDegree: typeof maxDegree === 'object' && 'toNumber' in maxDegree
          ? (maxDegree as Integer).toNumber()
          : maxDegree as number,
        components: 1, // Would need additional query for connected components
      };
    } finally {
      await session.close();
    }
  }

  /**
   * Find most connected contacts (by degree)
   */
  async getMostConnected(limit: number = 10): Promise<ContactNode[]> {
    const session = this.getSession();
    try {
      const result = await session.run(
        `
        MATCH (c:Contact)
        WITH c, size((c)-[:KNOWS]-()) as degree
        ORDER BY degree DESC
        LIMIT $limit
        RETURN c.id as id, c.displayName as displayName,
               c.organization as organization, c.tier as tier,
               degree
        `,
        { limit: neo4j.int(limit) }
      );

      return result.records.map((record: Neo4jRecord) => {
        const degree = record.get('degree');
        return {
          id: record.get('id'),
          displayName: record.get('displayName'),
          organization: record.get('organization') || undefined,
          tier: record.get('tier') || undefined,
          degree: typeof degree === 'object' && 'toNumber' in degree
            ? (degree as Integer).toNumber()
            : degree as number,
        };
      });
    } finally {
      await session.close();
    }
  }

  /**
   * Find contacts by organization in the graph
   */
  async getByOrganization(organization: string): Promise<ContactNode[]> {
    const session = this.getSession();
    try {
      const result = await session.run(
        `
        MATCH (c:Contact)
        WHERE toLower(c.organization) CONTAINS toLower($org)
        WITH c, size((c)-[:KNOWS]-()) as degree
        RETURN c.id as id, c.displayName as displayName,
               c.organization as organization, c.tier as tier,
               degree
        ORDER BY displayName
        `,
        { org: organization }
      );

      return result.records.map((record: Neo4jRecord) => {
        const degree = record.get('degree');
        return {
          id: record.get('id'),
          displayName: record.get('displayName'),
          organization: record.get('organization') || undefined,
          tier: record.get('tier') || undefined,
          degree: typeof degree === 'object' && 'toNumber' in degree
            ? (degree as Integer).toNumber()
            : degree as number,
        };
      });
    } finally {
      await session.close();
    }
  }

  /**
   * Find introduction paths - people who could introduce contact1 to contact2
   */
  async findIntroductionPaths(
    contact1Id: string,
    contact2Id: string
  ): Promise<Array<{
    introducer: ContactNode;
    path: GraphPath;
  }>> {
    const session = this.getSession();
    try {
      const result = await session.run(
        `
        MATCH (a:Contact {id: $id1})-[:KNOWS]-(introducer:Contact)-[:KNOWS]-(b:Contact {id: $id2})
        WHERE a <> b AND introducer <> a AND introducer <> b
        RETURN introducer.id as id, introducer.displayName as displayName,
               introducer.organization as organization, introducer.tier as tier,
               size((introducer)-[:KNOWS]-()) as degree
        ORDER BY degree DESC
        `,
        { id1: contact1Id, id2: contact2Id }
      );

      return result.records.map((record: Neo4jRecord) => {
        const degree = record.get('degree');
        return {
          introducer: {
            id: record.get('id'),
            displayName: record.get('displayName'),
            organization: record.get('organization') || undefined,
            tier: record.get('tier') || undefined,
            degree: typeof degree === 'object' && 'toNumber' in degree
              ? (degree as Integer).toNumber()
              : degree as number,
          },
          path: {
            contacts: [],
            relationships: [],
            length: 2,
          },
        };
      });
    } finally {
      await session.close();
    }
  }

  // ============================================================================
  // Bulk Operations
  // ============================================================================

  /**
   * Sync all contacts to Neo4j
   */
  async syncContacts(contacts: Contact[]): Promise<number> {
    const session = this.getSession();
    try {
      // Batch insert using UNWIND for efficiency
      await session.run(
        `
        UNWIND $contacts as contact
        MERGE (c:Contact {id: contact.id})
        SET c.displayName = contact.displayName,
            c.organization = contact.organization,
            c.jobTitle = contact.jobTitle,
            c.tier = contact.tier,
            c.relationshipStrength = contact.relationshipStrength,
            c.tags = contact.tags,
            c.updatedAt = datetime()
        `,
        {
          contacts: contacts.map((c) => ({
            id: c.id,
            displayName: c.displayName,
            organization: c.organization || null,
            jobTitle: c.jobTitle || null,
            tier: c.tier || 'acquaintance',
            relationshipStrength: c.relationshipStrength || 0,
            tags: c.tags,
          })),
        }
      );

      return contacts.length;
    } finally {
      await session.close();
    }
  }

  /**
   * Sync all relationships to Neo4j
   */
  async syncRelationships(relationships: Relationship[]): Promise<number> {
    const session = this.getSession();
    try {
      // Batch insert relationships
      for (const rel of relationships) {
        await this.upsertRelationship(rel);
      }
      return relationships.length;
    } finally {
      await session.close();
    }
  }

  // ============================================================================
  // Lifecycle
  // ============================================================================

  /**
   * Close the Neo4j connection
   */
  async close(): Promise<void> {
    if (this.driver) {
      await this.driver.close();
      this.driver = null;
      this.initialized = false;
    }
  }

  /**
   * Check if service is connected
   */
  isConnected(): boolean {
    return this.initialized && this.driver !== null;
  }

  /**
   * Get configuration (without password)
   */
  getConfig(): Omit<Neo4jConfig, 'password'> {
    const { password: _, ...config } = this.config;
    return config;
  }
}
