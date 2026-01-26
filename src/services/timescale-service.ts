/**
 * TimescaleDB Interaction Tracking Service
 *
 * Tracks all interactions with contacts over time.
 * Enables time-series queries like "contacts I haven't talked to in 30 days".
 */

import { Pool } from 'pg';
// Types are available but not used - keep for documentation
// import type { Contact, Interaction, InteractionType } from '../types/index.js';

// ============================================================================
// Configuration
// ============================================================================

export interface TimescaleConfig {
  /** PostgreSQL connection string */
  connectionString?: string;
  /** Host */
  host: string;
  /** Port */
  port: number;
  /** Database name */
  database: string;
  /** Username */
  user: string;
  /** Password */
  password: string;
  /** Max connections in pool */
  maxConnections: number;
}

const DEFAULT_CONFIG: TimescaleConfig = {
  host: 'localhost',
  port: 5432,
  database: 'clawdbot',
  user: 'clawdbot',
  password: 'password',
  maxConnections: 10,
};

// ============================================================================
// Types
// ============================================================================

export interface InteractionEvent {
  id?: string;
  contactId: string;
  eventType: 'view' | 'message' | 'call' | 'email' | 'meeting' | 'note' | 'custom';
  direction?: 'inbound' | 'outbound' | 'bidirectional';
  platform?: string;
  subject?: string;
  metadata?: Record<string, unknown>;
  occurredAt?: Date;
}

export interface ContactActivity {
  contactId: string;
  displayName?: string;
  lastInteraction: Date;
  interactionCount: number;
  daysSinceLastInteraction: number;
}

export interface InteractionStats {
  contactId: string;
  totalInteractions: number;
  viewCount: number;
  messageCount: number;
  callCount: number;
  emailCount: number;
  meetingCount: number;
  firstInteraction: Date;
  lastInteraction: Date;
  avgInteractionsPerWeek: number;
}

export interface TimeRange {
  start: Date;
  end: Date;
}

// ============================================================================
// TimescaleDB Service
// ============================================================================

export class TimescaleService {
  private pool: Pool | null = null;
  private config: TimescaleConfig;
  private initialized = false;

  constructor(config?: Partial<TimescaleConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Initialize the TimescaleDB connection
   */
  async initialize(): Promise<void> {
    if (this.initialized) return;

    try {
      this.pool = new Pool({
        host: this.config.host,
        port: this.config.port,
        database: this.config.database,
        user: this.config.user,
        password: this.config.password,
        max: this.config.maxConnections,
        connectionString: this.config.connectionString,
      });

      // Test connection
      const client = await this.pool.connect();
      try {
        await client.query('SELECT 1');
      } finally {
        client.release();
      }

      // Initialize schema
      await this.initializeSchema();

      this.initialized = true;
    } catch (error) {
      console.error('Failed to initialize TimescaleDB:', error);
      throw error;
    }
  }

  /**
   * Initialize the schema and hypertables
   */
  private async initializeSchema(): Promise<void> {
    const client = await this.pool!.connect();
    try {
      // Create the interactions table
      await client.query(`
        CREATE TABLE IF NOT EXISTS contact_interactions (
          id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
          contact_id UUID NOT NULL,
          event_type TEXT NOT NULL,
          direction TEXT,
          platform TEXT,
          subject TEXT,
          metadata JSONB,
          occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);

      // Check if it's already a hypertable
      const result = await client.query(`
        SELECT * FROM timescaledb_information.hypertables
        WHERE hypertable_name = 'contact_interactions'
      `);

      if (result.rows.length === 0) {
        // Convert to hypertable for time-series optimization
        try {
          await client.query(`
            SELECT create_hypertable('contact_interactions', 'occurred_at', 
              if_not_exists => TRUE,
              migrate_data => TRUE
            )
          `);
        } catch (e) {
          // Might fail if TimescaleDB extension not installed or already a hypertable
          console.warn('Could not create hypertable (TimescaleDB extension may not be installed):', e);
        }
      }

      // Create indexes for efficient queries
      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_interactions_contact_id 
        ON contact_interactions(contact_id)
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_interactions_event_type 
        ON contact_interactions(event_type)
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_interactions_occurred_at 
        ON contact_interactions(occurred_at DESC)
      `);

      // Create a view for contact activity summary
      await client.query(`
        CREATE OR REPLACE VIEW contact_activity_summary AS
        SELECT 
          contact_id,
          COUNT(*) as interaction_count,
          MAX(occurred_at) as last_interaction,
          MIN(occurred_at) as first_interaction,
          COUNT(DISTINCT DATE(occurred_at)) as active_days
        FROM contact_interactions
        GROUP BY contact_id
      `);

    } finally {
      client.release();
    }
  }

  private ensureInitialized(): void {
    if (!this.initialized || !this.pool) {
      throw new Error('TimescaleService not initialized. Call initialize() first.');
    }
  }

  // ============================================================================
  // Interaction Recording
  // ============================================================================

  /**
   * Record an interaction event
   */
  async recordInteraction(event: InteractionEvent): Promise<string> {
    this.ensureInitialized();

    const client = await this.pool!.connect();
    try {
      const result = await client.query(
        `
        INSERT INTO contact_interactions 
          (contact_id, event_type, direction, platform, subject, metadata, occurred_at)
        VALUES 
          ($1, $2, $3, $4, $5, $6, $7)
        RETURNING id
        `,
        [
          event.contactId,
          event.eventType,
          event.direction || null,
          event.platform || null,
          event.subject || null,
          event.metadata ? JSON.stringify(event.metadata) : null,
          event.occurredAt || new Date(),
        ]
      );

      return result.rows[0].id;
    } finally {
      client.release();
    }
  }

  /**
   * Record a contact view
   */
  async recordView(contactId: string, metadata?: Record<string, unknown>): Promise<string> {
    return this.recordInteraction({
      contactId,
      eventType: 'view',
      metadata,
    });
  }

  /**
   * Record a message (sent or received)
   */
  async recordMessage(
    contactId: string,
    direction: 'inbound' | 'outbound',
    platform: string,
    subject?: string
  ): Promise<string> {
    return this.recordInteraction({
      contactId,
      eventType: 'message',
      direction,
      platform,
      subject,
    });
  }

  /**
   * Record a call
   */
  async recordCall(
    contactId: string,
    direction: 'inbound' | 'outbound',
    platform: string = 'phone'
  ): Promise<string> {
    return this.recordInteraction({
      contactId,
      eventType: 'call',
      direction,
      platform,
    });
  }

  /**
   * Record an email
   */
  async recordEmail(
    contactId: string,
    direction: 'inbound' | 'outbound',
    subject?: string
  ): Promise<string> {
    return this.recordInteraction({
      contactId,
      eventType: 'email',
      direction,
      platform: 'email',
      subject,
    });
  }

  /**
   * Record a meeting
   */
  async recordMeeting(contactId: string, subject?: string): Promise<string> {
    return this.recordInteraction({
      contactId,
      eventType: 'meeting',
      direction: 'bidirectional',
      subject,
    });
  }

  // ============================================================================
  // Time-Based Queries
  // ============================================================================

  /**
   * Get contacts not interacted with in N days
   */
  async getStaleContacts(days: number): Promise<ContactActivity[]> {
    this.ensureInitialized();

    const client = await this.pool!.connect();
    try {
      const result = await client.query(
        `
        SELECT 
          contact_id,
          MAX(occurred_at) as last_interaction,
          COUNT(*) as interaction_count,
          EXTRACT(DAY FROM NOW() - MAX(occurred_at)) as days_since
        FROM contact_interactions
        GROUP BY contact_id
        HAVING MAX(occurred_at) < NOW() - INTERVAL '${days} days'
        ORDER BY last_interaction ASC
        `
      );

      return result.rows.map((row) => ({
        contactId: row.contact_id,
        lastInteraction: row.last_interaction,
        interactionCount: parseInt(row.interaction_count, 10),
        daysSinceLastInteraction: Math.floor(row.days_since || 0),
      }));
    } finally {
      client.release();
    }
  }

  /**
   * Get contacts interacted with recently (within N days)
   */
  async getRecentContacts(days: number, limit: number = 50): Promise<ContactActivity[]> {
    this.ensureInitialized();

    const client = await this.pool!.connect();
    try {
      const result = await client.query(
        `
        SELECT 
          contact_id,
          MAX(occurred_at) as last_interaction,
          COUNT(*) as interaction_count,
          EXTRACT(DAY FROM NOW() - MAX(occurred_at)) as days_since
        FROM contact_interactions
        WHERE occurred_at > NOW() - INTERVAL '${days} days'
        GROUP BY contact_id
        ORDER BY last_interaction DESC
        LIMIT $1
        `,
        [limit]
      );

      return result.rows.map((row) => ({
        contactId: row.contact_id,
        lastInteraction: row.last_interaction,
        interactionCount: parseInt(row.interaction_count, 10),
        daysSinceLastInteraction: Math.floor(row.days_since || 0),
      }));
    } finally {
      client.release();
    }
  }

  /**
   * Get interaction history for a contact
   */
  async getInteractionHistory(
    contactId: string,
    options: {
      limit?: number;
      offset?: number;
      eventTypes?: string[];
      timeRange?: TimeRange;
    } = {}
  ): Promise<InteractionEvent[]> {
    this.ensureInitialized();

    const client = await this.pool!.connect();
    try {
      const params: unknown[] = [contactId];
      let whereClause = 'WHERE contact_id = $1';
      let paramIndex = 2;

      if (options.eventTypes && options.eventTypes.length > 0) {
        whereClause += ` AND event_type = ANY($${paramIndex})`;
        params.push(options.eventTypes);
        paramIndex++;
      }

      if (options.timeRange) {
        whereClause += ` AND occurred_at >= $${paramIndex} AND occurred_at <= $${paramIndex + 1}`;
        params.push(options.timeRange.start, options.timeRange.end);
        paramIndex += 2;
      }

      params.push(options.limit || 100);
      params.push(options.offset || 0);

      const result = await client.query(
        `
        SELECT 
          id, contact_id, event_type, direction, platform, subject, metadata, occurred_at
        FROM contact_interactions
        ${whereClause}
        ORDER BY occurred_at DESC
        LIMIT $${paramIndex} OFFSET $${paramIndex + 1}
        `,
        params
      );

      return result.rows.map((row) => ({
        id: row.id,
        contactId: row.contact_id,
        eventType: row.event_type,
        direction: row.direction,
        platform: row.platform,
        subject: row.subject,
        metadata: row.metadata,
        occurredAt: row.occurred_at,
      }));
    } finally {
      client.release();
    }
  }

  /**
   * Get interaction statistics for a contact
   */
  async getInteractionStats(contactId: string): Promise<InteractionStats | null> {
    this.ensureInitialized();

    const client = await this.pool!.connect();
    try {
      const result = await client.query(
        `
        SELECT 
          contact_id,
          COUNT(*) as total_interactions,
          COUNT(*) FILTER (WHERE event_type = 'view') as view_count,
          COUNT(*) FILTER (WHERE event_type = 'message') as message_count,
          COUNT(*) FILTER (WHERE event_type = 'call') as call_count,
          COUNT(*) FILTER (WHERE event_type = 'email') as email_count,
          COUNT(*) FILTER (WHERE event_type = 'meeting') as meeting_count,
          MIN(occurred_at) as first_interaction,
          MAX(occurred_at) as last_interaction,
          CASE 
            WHEN EXTRACT(DAY FROM MAX(occurred_at) - MIN(occurred_at)) > 0 
            THEN COUNT(*)::float / (EXTRACT(DAY FROM MAX(occurred_at) - MIN(occurred_at)) / 7.0)
            ELSE COUNT(*)::float
          END as avg_per_week
        FROM contact_interactions
        WHERE contact_id = $1
        GROUP BY contact_id
        `,
        [contactId]
      );

      if (result.rows.length === 0) {
        return null;
      }

      const row = result.rows[0];
      return {
        contactId: row.contact_id,
        totalInteractions: parseInt(row.total_interactions, 10),
        viewCount: parseInt(row.view_count, 10),
        messageCount: parseInt(row.message_count, 10),
        callCount: parseInt(row.call_count, 10),
        emailCount: parseInt(row.email_count, 10),
        meetingCount: parseInt(row.meeting_count, 10),
        firstInteraction: row.first_interaction,
        lastInteraction: row.last_interaction,
        avgInteractionsPerWeek: parseFloat(row.avg_per_week) || 0,
      };
    } finally {
      client.release();
    }
  }

  /**
   * Get interaction count by time bucket (for charting)
   */
  async getInteractionTimeSeries(
    contactId: string,
    bucket: '1 hour' | '1 day' | '1 week' | '1 month' = '1 day',
    timeRange?: TimeRange
  ): Promise<Array<{ bucket: Date; count: number; eventType: string }>> {
    this.ensureInitialized();

    const client = await this.pool!.connect();
    try {
      const params: unknown[] = [contactId];
      let whereClause = 'WHERE contact_id = $1';

      if (timeRange) {
        whereClause += ' AND occurred_at >= $2 AND occurred_at <= $3';
        params.push(timeRange.start, timeRange.end);
      }

      // Try TimescaleDB time_bucket first, fall back to date_trunc
      let query: string;
      try {
        query = `
          SELECT 
            time_bucket('${bucket}', occurred_at) as bucket,
            event_type,
            COUNT(*) as count
          FROM contact_interactions
          ${whereClause}
          GROUP BY bucket, event_type
          ORDER BY bucket
        `;
        const result = await client.query(query, params);
        return result.rows.map((row) => ({
          bucket: row.bucket,
          count: parseInt(row.count, 10),
          eventType: row.event_type,
        }));
      } catch {
        // Fallback for non-TimescaleDB
        const intervalMap: Record<string, string> = {
          '1 hour': 'hour',
          '1 day': 'day',
          '1 week': 'week',
          '1 month': 'month',
        };
        query = `
          SELECT 
            date_trunc('${intervalMap[bucket]}', occurred_at) as bucket,
            event_type,
            COUNT(*) as count
          FROM contact_interactions
          ${whereClause}
          GROUP BY bucket, event_type
          ORDER BY bucket
        `;
        const result = await client.query(query, params);
        return result.rows.map((row) => ({
          bucket: row.bucket,
          count: parseInt(row.count, 10),
          eventType: row.event_type,
        }));
      }
    } finally {
      client.release();
    }
  }

  /**
   * Get most active contacts in a time period
   */
  async getMostActiveContacts(
    timeRange: TimeRange,
    limit: number = 10
  ): Promise<ContactActivity[]> {
    this.ensureInitialized();

    const client = await this.pool!.connect();
    try {
      const result = await client.query(
        `
        SELECT 
          contact_id,
          MAX(occurred_at) as last_interaction,
          COUNT(*) as interaction_count,
          0 as days_since
        FROM contact_interactions
        WHERE occurred_at >= $1 AND occurred_at <= $2
        GROUP BY contact_id
        ORDER BY interaction_count DESC
        LIMIT $3
        `,
        [timeRange.start, timeRange.end, limit]
      );

      return result.rows.map((row) => ({
        contactId: row.contact_id,
        lastInteraction: row.last_interaction,
        interactionCount: parseInt(row.interaction_count, 10),
        daysSinceLastInteraction: 0,
      }));
    } finally {
      client.release();
    }
  }

  /**
   * Get contacts with no recorded interactions
   */
  async getContactsWithoutInteractions(contactIds: string[]): Promise<string[]> {
    this.ensureInitialized();

    if (contactIds.length === 0) return [];

    const client = await this.pool!.connect();
    try {
      const result = await client.query(
        `
        SELECT DISTINCT contact_id
        FROM contact_interactions
        WHERE contact_id = ANY($1)
        `,
        [contactIds]
      );

      const hasInteractions = new Set(result.rows.map((r) => r.contact_id));
      return contactIds.filter((id) => !hasInteractions.has(id));
    } finally {
      client.release();
    }
  }

  /**
   * Get overall interaction statistics
   */
  async getOverallStats(): Promise<{
    totalInteractions: number;
    uniqueContacts: number;
    interactionsByType: Record<string, number>;
    interactionsLast7Days: number;
    interactionsLast30Days: number;
  }> {
    this.ensureInitialized();

    const client = await this.pool!.connect();
    try {
      const result = await client.query(`
        SELECT 
          COUNT(*) as total_interactions,
          COUNT(DISTINCT contact_id) as unique_contacts,
          COUNT(*) FILTER (WHERE occurred_at > NOW() - INTERVAL '7 days') as last_7_days,
          COUNT(*) FILTER (WHERE occurred_at > NOW() - INTERVAL '30 days') as last_30_days
        FROM contact_interactions
      `);

      const typeResult = await client.query(`
        SELECT event_type, COUNT(*) as count
        FROM contact_interactions
        GROUP BY event_type
      `);

      const interactionsByType: Record<string, number> = {};
      for (const row of typeResult.rows) {
        interactionsByType[row.event_type] = parseInt(row.count, 10);
      }

      const row = result.rows[0];
      return {
        totalInteractions: parseInt(row.total_interactions, 10),
        uniqueContacts: parseInt(row.unique_contacts, 10),
        interactionsByType,
        interactionsLast7Days: parseInt(row.last_7_days, 10),
        interactionsLast30Days: parseInt(row.last_30_days, 10),
      };
    } finally {
      client.release();
    }
  }

  // ============================================================================
  // Cleanup & Maintenance
  // ============================================================================

  /**
   * Delete old interactions (data retention)
   */
  async deleteOldInteractions(olderThanDays: number): Promise<number> {
    this.ensureInitialized();

    const client = await this.pool!.connect();
    try {
      const result = await client.query(
        `
        DELETE FROM contact_interactions
        WHERE occurred_at < NOW() - INTERVAL '${olderThanDays} days'
        `,
      );

      return result.rowCount || 0;
    } finally {
      client.release();
    }
  }

  /**
   * Delete all interactions for a contact
   */
  async deleteContactInteractions(contactId: string): Promise<number> {
    this.ensureInitialized();

    const client = await this.pool!.connect();
    try {
      const result = await client.query(
        `DELETE FROM contact_interactions WHERE contact_id = $1`,
        [contactId]
      );

      return result.rowCount || 0;
    } finally {
      client.release();
    }
  }

  // ============================================================================
  // Lifecycle
  // ============================================================================

  /**
   * Close the connection pool
   */
  async close(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
      this.initialized = false;
    }
  }

  /**
   * Check if service is connected
   */
  isConnected(): boolean {
    return this.initialized && this.pool !== null;
  }

  /**
   * Get configuration (without password)
   */
  getConfig(): Omit<TimescaleConfig, 'password'> {
    const { password: _, ...config } = this.config;
    return config;
  }
}
