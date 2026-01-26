/**
 * SQLite Database Initialization and Management
 *
 * Local-first storage with FTS5 for full-text search.
 */

import Database from 'better-sqlite3';
import { join } from 'path';
import { homedir } from 'os';
import { mkdirSync, existsSync } from 'fs';

const DEFAULT_DB_PATH = join(homedir(), '.clawdbot', 'contacts.db');

export interface DatabaseOptions {
  path?: string;
  inMemory?: boolean;
  verbose?: boolean;
}

export class ContactDatabase {
  private db: Database.Database;
  private path: string;

  constructor(options: DatabaseOptions = {}) {
    this.path = options.inMemory ? ':memory:' : (options.path || DEFAULT_DB_PATH);

    // Ensure directory exists
    if (!options.inMemory && this.path !== ':memory:') {
      const dir = this.path.substring(0, this.path.lastIndexOf('/'));
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
      }
    }

    this.db = new Database(this.path, {
      verbose: options.verbose ? console.log : undefined,
    });

    // Enable WAL mode for better concurrent access
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');

    this.initializeSchema();
  }

  private initializeSchema(): void {
    // Run schema creation in a transaction
    this.db.transaction(() => {
      // ========================================================================
      // Contacts Table
      // ========================================================================
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS contacts (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL DEFAULT 'individual',
          display_name TEXT NOT NULL,
          prefix TEXT,
          given_name TEXT,
          additional_names TEXT,
          family_name TEXT,
          suffix TEXT,
          nickname TEXT,
          avatar_url TEXT,
          avatar_data TEXT,
          organization TEXT,
          job_title TEXT,
          department TEXT,
          role TEXT,
          birthday TEXT,
          anniversary TEXT,
          notes TEXT,
          bio TEXT,
          tags TEXT DEFAULT '[]',
          categories TEXT DEFAULT '[]',
          custom_fields TEXT DEFAULT '{}',
          tier TEXT,
          last_interaction TEXT,
          interaction_count INTEGER DEFAULT 0,
          relationship_strength REAL,
          merged_from TEXT DEFAULT '[]',
          canonical_id TEXT,
          source TEXT NOT NULL,
          sources TEXT DEFAULT '[]',
          confidence REAL DEFAULT 1.0,
          is_starred INTEGER DEFAULT 0,
          is_archived INTEGER DEFAULT 0,
          suggested_tags TEXT,
          last_analyzed TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `);

      // ========================================================================
      // Identifiers Table
      // ========================================================================
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS identifiers (
          id TEXT PRIMARY KEY,
          contact_id TEXT NOT NULL,
          type TEXT NOT NULL,
          value TEXT NOT NULL,
          normalized TEXT NOT NULL,
          label TEXT,
          is_primary INTEGER DEFAULT 0,
          verified INTEGER DEFAULT 0,
          source TEXT NOT NULL,
          confidence REAL DEFAULT 1.0,
          metadata TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE
        )
      `);

      // ========================================================================
      // Addresses Table
      // ========================================================================
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS addresses (
          id TEXT PRIMARY KEY,
          contact_id TEXT NOT NULL,
          type TEXT DEFAULT 'other',
          street_address TEXT,
          locality TEXT,
          region TEXT,
          postal_code TEXT,
          country TEXT,
          country_code TEXT,
          label TEXT,
          is_primary INTEGER DEFAULT 0,
          geo_latitude REAL,
          geo_longitude REAL,
          FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE
        )
      `);

      // ========================================================================
      // Relationships Table
      // ========================================================================
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS relationships (
          id TEXT PRIMARY KEY,
          source_id TEXT NOT NULL,
          target_id TEXT NOT NULL,
          type TEXT NOT NULL,
          label TEXT,
          strength_overall REAL,
          strength_recency REAL,
          strength_frequency REAL,
          strength_intimacy REAL,
          strength_reciprocity REAL,
          context TEXT DEFAULT '[]',
          since TEXT,
          notes TEXT,
          valid_from TEXT NOT NULL,
          valid_to TEXT,
          source TEXT NOT NULL,
          confidence REAL DEFAULT 1.0,
          metadata TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (source_id) REFERENCES contacts(id) ON DELETE CASCADE,
          FOREIGN KEY (target_id) REFERENCES contacts(id) ON DELETE CASCADE,
          UNIQUE(source_id, target_id, type)
        )
      `);

      // Add label column if it doesn't exist (migration for existing databases)
      try {
        this.db.exec(`ALTER TABLE relationships ADD COLUMN label TEXT`);
      } catch {
        // Column already exists, ignore
      }

      // ========================================================================
      // Interactions Table
      // ========================================================================
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS interactions (
          id TEXT PRIMARY KEY,
          contact_id TEXT NOT NULL,
          type TEXT NOT NULL,
          platform TEXT NOT NULL,
          direction TEXT NOT NULL,
          subject TEXT,
          snippet TEXT,
          sentiment TEXT,
          weight REAL DEFAULT 0.5,
          source_ref TEXT,
          participants TEXT,
          metadata TEXT,
          occurred_at TEXT NOT NULL,
          recorded_at TEXT NOT NULL,
          FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE
        )
      `);

      // ========================================================================
      // Suggestions Table
      // ========================================================================
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS suggestions (
          id TEXT PRIMARY KEY,
          type TEXT NOT NULL,
          priority INTEGER NOT NULL,
          confidence REAL NOT NULL,
          contact_id TEXT NOT NULL,
          related_contact_id TEXT,
          title TEXT NOT NULL,
          description TEXT NOT NULL,
          action_label TEXT NOT NULL,
          dismissible INTEGER DEFAULT 1,
          dismissed INTEGER DEFAULT 0,
          expires_at TEXT,
          metadata TEXT,
          created_at TEXT NOT NULL,
          FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE,
          FOREIGN KEY (related_contact_id) REFERENCES contacts(id) ON DELETE SET NULL
        )
      `);

      // ========================================================================
      // Sync Status Table
      // ========================================================================
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS sync_status (
          platform TEXT PRIMARY KEY,
          last_sync TEXT,
          status TEXT DEFAULT 'idle',
          contacts_imported INTEGER DEFAULT 0,
          contacts_updated INTEGER DEFAULT 0,
          errors TEXT DEFAULT '[]'
        )
      `);

      // ========================================================================
      // Settings Table
      // ========================================================================
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        )
      `);

      // ========================================================================
      // Indexes
      // ========================================================================
      this.db.exec(`
        CREATE INDEX IF NOT EXISTS idx_contacts_display_name ON contacts(display_name);
        CREATE INDEX IF NOT EXISTS idx_contacts_organization ON contacts(organization);
        CREATE INDEX IF NOT EXISTS idx_contacts_tier ON contacts(tier);
        CREATE INDEX IF NOT EXISTS idx_contacts_source ON contacts(source);
        CREATE INDEX IF NOT EXISTS idx_contacts_is_archived ON contacts(is_archived);
        CREATE INDEX IF NOT EXISTS idx_contacts_is_starred ON contacts(is_starred);
        CREATE INDEX IF NOT EXISTS idx_contacts_last_interaction ON contacts(last_interaction);
        CREATE INDEX IF NOT EXISTS idx_contacts_relationship_strength ON contacts(relationship_strength);

        CREATE INDEX IF NOT EXISTS idx_identifiers_contact_id ON identifiers(contact_id);
        CREATE INDEX IF NOT EXISTS idx_identifiers_type ON identifiers(type);
        CREATE INDEX IF NOT EXISTS idx_identifiers_normalized ON identifiers(normalized);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_identifiers_type_normalized ON identifiers(type, normalized);

        CREATE INDEX IF NOT EXISTS idx_addresses_contact_id ON addresses(contact_id);

        CREATE INDEX IF NOT EXISTS idx_relationships_source_id ON relationships(source_id);
        CREATE INDEX IF NOT EXISTS idx_relationships_target_id ON relationships(target_id);
        CREATE INDEX IF NOT EXISTS idx_relationships_type ON relationships(type);

        CREATE INDEX IF NOT EXISTS idx_interactions_contact_id ON interactions(contact_id);
        CREATE INDEX IF NOT EXISTS idx_interactions_occurred_at ON interactions(occurred_at);
        CREATE INDEX IF NOT EXISTS idx_interactions_type ON interactions(type);
        CREATE INDEX IF NOT EXISTS idx_interactions_platform ON interactions(platform);

        CREATE INDEX IF NOT EXISTS idx_suggestions_contact_id ON suggestions(contact_id);
        CREATE INDEX IF NOT EXISTS idx_suggestions_type ON suggestions(type);
        CREATE INDEX IF NOT EXISTS idx_suggestions_dismissed ON suggestions(dismissed);
      `);

      // ========================================================================
      // Full-Text Search (FTS5)
      // ========================================================================
      this.db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS contacts_fts USING fts5(
          display_name,
          organization,
          job_title,
          department,
          notes,
          bio,
          tags,
          content='contacts',
          content_rowid='rowid'
        )
      `);

      // FTS triggers for automatic sync
      this.db.exec(`
        CREATE TRIGGER IF NOT EXISTS contacts_ai AFTER INSERT ON contacts BEGIN
          INSERT INTO contacts_fts(rowid, display_name, organization, job_title, department, notes, bio, tags)
          VALUES (NEW.rowid, NEW.display_name, NEW.organization, NEW.job_title, NEW.department, NEW.notes, NEW.bio, NEW.tags);
        END;

        CREATE TRIGGER IF NOT EXISTS contacts_ad AFTER DELETE ON contacts BEGIN
          INSERT INTO contacts_fts(contacts_fts, rowid, display_name, organization, job_title, department, notes, bio, tags)
          VALUES ('delete', OLD.rowid, OLD.display_name, OLD.organization, OLD.job_title, OLD.department, OLD.notes, OLD.bio, OLD.tags);
        END;

        CREATE TRIGGER IF NOT EXISTS contacts_au AFTER UPDATE ON contacts BEGIN
          INSERT INTO contacts_fts(contacts_fts, rowid, display_name, organization, job_title, department, notes, bio, tags)
          VALUES ('delete', OLD.rowid, OLD.display_name, OLD.organization, OLD.job_title, OLD.department, OLD.notes, OLD.bio, OLD.tags);
          INSERT INTO contacts_fts(rowid, display_name, organization, job_title, department, notes, bio, tags)
          VALUES (NEW.rowid, NEW.display_name, NEW.organization, NEW.job_title, NEW.department, NEW.notes, NEW.bio, NEW.tags);
        END;
      `);
    })();
  }

  /**
   * Get the underlying database instance for direct queries
   */
  getDb(): Database.Database {
    return this.db;
  }

  /**
   * Run a transaction with automatic rollback on error
   */
  transaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }

  /**
   * Prepare a statement for reuse
   */
  prepare(sql: string): Database.Statement {
    return this.db.prepare(sql);
  }

  /**
   * Execute raw SQL
   */
  exec(sql: string): void {
    this.db.exec(sql);
  }

  /**
   * Get database path
   */
  getPath(): string {
    return this.path;
  }

  /**
   * Close the database connection
   */
  close(): void {
    this.db.close();
  }

  /**
   * Vacuum the database to reclaim space
   */
  vacuum(): void {
    this.db.exec('VACUUM');
  }

  /**
   * Checkpoint WAL file
   */
  checkpoint(): void {
    this.db.pragma('wal_checkpoint(TRUNCATE)');
  }

  /**
   * Get database statistics
   */
  getStats(): {
    contacts: number;
    identifiers: number;
    relationships: number;
    interactions: number;
    suggestions: number;
    sizeBytes: number;
  } {
    const contactCount = this.db.prepare('SELECT COUNT(*) as count FROM contacts').get() as { count: number };
    const identifierCount = this.db.prepare('SELECT COUNT(*) as count FROM identifiers').get() as { count: number };
    const relationshipCount = this.db.prepare('SELECT COUNT(*) as count FROM relationships').get() as { count: number };
    const interactionCount = this.db.prepare('SELECT COUNT(*) as count FROM interactions').get() as { count: number };
    const suggestionCount = this.db.prepare('SELECT COUNT(*) as count FROM suggestions').get() as { count: number };

    // Get page count and size
    const pageCountResult = this.db.pragma('page_count') as Array<{ page_count: number }>;
    const pageSizeResult = this.db.pragma('page_size') as Array<{ page_size: number }>;
    const pageCount = pageCountResult[0]?.page_count ?? 0;
    const pageSize = pageSizeResult[0]?.page_size ?? 4096;

    return {
      contacts: contactCount.count,
      identifiers: identifierCount.count,
      relationships: relationshipCount.count,
      interactions: interactionCount.count,
      suggestions: suggestionCount.count,
      sizeBytes: pageCount * pageSize,
    };
  }
}

// Singleton instance for global access
let defaultInstance: ContactDatabase | null = null;

export function getDatabase(options?: DatabaseOptions): ContactDatabase {
  if (!defaultInstance) {
    defaultInstance = new ContactDatabase(options);
  }
  return defaultInstance;
}

export function closeDatabase(): void {
  if (defaultInstance) {
    defaultInstance.close();
    defaultInstance = null;
  }
}
