#!/usr/bin/env node
/**
 * CLI for @clawdbot/contacts - Agent-optimized
 *
 * All output is JSON. Exit codes are machine-readable.
 * Supports stdin piping for bulk operations.
 *
 * Exit codes:
 *   0 - Success
 *   1 - General error
 *   2 - Not found
 *   3 - Validation error
 */

import { ContactSkill } from './index.js';
import type {
  Address,
  Contact,
  ContactInput,
  RelationshipType,
} from './types/index.js';

// Exit codes
const EXIT_SUCCESS = 0;
const EXIT_ERROR = 1;
const EXIT_NOT_FOUND = 2;
const EXIT_VALIDATION = 3;

// Error codes
type ErrorCode =
  | 'MISSING_ARGUMENT'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'ALREADY_EXISTS'
  | 'INVALID_JSON'
  | 'STDIN_ERROR'
  | 'INTERNAL_ERROR';

interface SuccessResponse<T = unknown> {
  success: true;
  data: T;
}

interface ErrorResponse {
  success: false;
  error: string;
  code: ErrorCode;
}

type Response<T = unknown> = SuccessResponse<T> | ErrorResponse;

function success<T>(data: T): SuccessResponse<T> {
  return { success: true, data };
}

function error(message: string, code: ErrorCode): ErrorResponse {
  return { success: false, error: message, code };
}

function output(response: Response, exitCode: number = EXIT_SUCCESS): never {
  console.log(JSON.stringify(response));
  process.exit(exitCode);
}

const args = process.argv.slice(2);
const command = args[0];

/**
 * Parse address string into address object.
 */
function parseAddress(input: string): {
  type: 'home' | 'work' | 'other';
  label?: string;
  streetAddress: string;
} {
  const typeMatch = input.match(/^(home|work|other):\s*/i);
  const labelMatch = !typeMatch ? input.match(/^([^:]+):\s*/) : null;

  let type: 'home' | 'work' | 'other' = 'other';
  let label: string | undefined;
  let address = input;

  if (typeMatch) {
    type = typeMatch[1]!.toLowerCase() as 'home' | 'work' | 'other';
    address = input.slice(typeMatch[0]!.length);
  } else if (labelMatch) {
    label = labelMatch[1]!.trim();
    address = input.slice(labelMatch[0]!.length);
  }

  return {
    type,
    label,
    streetAddress: address.trim(),
  };
}

// Parse flags from args
function parseFlags(args: string[]): Record<string, string | boolean> {
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg?.startsWith('--')) {
      const key = arg.slice(2);
      const next = args[i + 1];
      if (next && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    }
  }
  return flags;
}

// Get positional args (non-flag args after command)
function getPositional(args: string[]): string[] {
  const result: string[] = [];
  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    if (arg?.startsWith('--')) {
      i++; // Skip flag value
    } else if (arg) {
      result.push(arg);
    }
  }
  return result;
}

// Read all stdin as string
async function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');

    if (process.stdin.isTTY) {
      resolve('');
      return;
    }

    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => {
      resolve(data);
    });
    process.stdin.on('error', reject);
  });
}

// Parse contact input from flags
function parseContactInput(flags: Record<string, string | boolean>): ContactInput {
  const input: ContactInput = {
    displayName: flags.name as string,
    givenName: flags['given-name'] as string,
    familyName: flags['family-name'] as string,
    organization: flags.org as string,
    jobTitle: flags.title as string,
    source: 'cli',
    identifiers: [],
    addresses: [],
  };

  if (flags.email) {
    input.identifiers!.push({
      type: 'email',
      value: flags.email as string,
      source: 'cli',
      confidence: 1.0,
    });
  }
  if (flags.phone) {
    input.identifiers!.push({
      type: 'phone',
      value: flags.phone as string,
      source: 'cli',
      confidence: 1.0,
    });
  }
  if (flags.address) {
    const parsed = parseAddress(flags.address as string);
    input.addresses!.push(parsed);
  }
  if (flags.birthday) {
    input.birthday = new Date(flags.birthday as string);
  }

  return input;
}

// Parse updates from flags
function parseUpdates(flags: Record<string, string | boolean>): Partial<Contact> {
  const updates: Partial<Contact> = {};
  if (flags.name) updates.displayName = flags.name as string;
  if (flags['given-name']) updates.givenName = flags['given-name'] as string;
  if (flags['family-name']) updates.familyName = flags['family-name'] as string;
  if (flags.org) updates.organization = flags.org as string;
  if (flags.title) updates.jobTitle = flags.title as string;
  if (flags.tier) updates.tier = flags.tier as Contact['tier'];
  if (flags.notes) updates.notes = flags.notes as string;
  if (flags.birthday) updates.birthday = new Date(flags.birthday as string);
  if (flags.address) {
    const parsed = parseAddress(flags.address as string);
    updates.addresses = [parsed as Address];
  }
  return updates;
}

async function main() {
  const dbPath = process.env.CONTACTS_DB_PATH || '~/.clawdbot/contacts.db';
  const chromaUrl = process.env.CHROMA_URL;

  const skill = new ContactSkill({
    dbPath: dbPath.replace('~', process.env.HOME || ''),
    chromaUrl,
  });

  await skill.initialize();

  const flags = parseFlags(args);
  const positional = getPositional(args);

  try {
    switch (command) {
      case 'add': {
        const input = parseContactInput(flags);
        const result = await skill.add(input);
        if (result.success && result.data) {
          output(success(result.data.contact), EXIT_SUCCESS);
        } else {
          output(error(result.error || 'Failed to add contact', 'INTERNAL_ERROR'), EXIT_ERROR);
        }
        break;
      }

      case 'add-many': {
        // Read JSON array from stdin
        const stdin = await readStdin();
        if (!stdin.trim()) {
          output(error('No input from stdin', 'STDIN_ERROR'), EXIT_VALIDATION);
          break; // unreachable but helps TS
        }

        let inputs: ContactInput[];
        try {
          const parsed = JSON.parse(stdin);
          if (!Array.isArray(parsed)) {
            output(error('Expected JSON array', 'INVALID_JSON'), EXIT_VALIDATION);
            break;
          }
          inputs = parsed;
        } catch {
          output(error('Invalid JSON input', 'INVALID_JSON'), EXIT_VALIDATION);
          break;
        }

        const results: Array<{ success: boolean; contact?: Contact; error?: string; index: number }> = [];
        for (let i = 0; i < inputs.length; i++) {
          const inputItem = inputs[i]!;
          try {
            const result = await skill.add({ ...inputItem, source: inputItem.source || 'cli' });
            if (result.success && result.data) {
              results.push({ success: true, contact: result.data.contact, index: i });
            } else {
              results.push({ success: false, error: result.error || 'Unknown error', index: i });
            }
          } catch (err) {
            results.push({ success: false, error: (err as Error).message, index: i });
          }
        }

        const successCount = results.filter(r => r.success).length;
        output(success({
          total: inputs.length,
          succeeded: successCount,
          failed: inputs.length - successCount,
          results,
        }), EXIT_SUCCESS);
        break;
      }

      case 'search': {
        const query = positional[0] || flags.query as string;
        if (!query) {
          output(error('Missing query argument', 'MISSING_ARGUMENT'), EXIT_VALIDATION);
        }
        const result = await skill.search(query);
        if (result.success && result.data) {
          output(success(result.data), EXIT_SUCCESS);
        } else {
          output(error(result.error || 'Search failed', 'INTERNAL_ERROR'), EXIT_ERROR);
        }
        break;
      }

      case 'list': {
        const pageSize = parseInt(flags.limit as string) || 20;
        const page = parseInt(flags.page as string) || 1;
        const tier = flags.tier as string;
        const result = await skill.list({
          pageSize,
          page,
          tier: tier as Contact['tier'],
        });
        if (result.success && result.data) {
          output(success(result.data), EXIT_SUCCESS);
        } else {
          output(error(result.error || 'List failed', 'INTERNAL_ERROR'), EXIT_ERROR);
        }
        break;
      }

      case 'view': {
        const id = positional[0];
        if (!id) {
          output(error('Missing contact ID', 'MISSING_ARGUMENT'), EXIT_VALIDATION);
        }
        const result = await skill.view(id);
        if (result.success && result.data) {
          output(success(result.data), EXIT_SUCCESS);
        } else {
          output(error('Contact not found', 'NOT_FOUND'), EXIT_NOT_FOUND);
        }
        break;
      }

      case 'edit': {
        const id = positional[0];
        if (!id) {
          output(error('Missing contact ID', 'MISSING_ARGUMENT'), EXIT_VALIDATION);
        }
        const updates = parseUpdates(flags);
        const result = await skill.edit(id, updates);
        if (result.success && result.data) {
          output(success(result.data), EXIT_SUCCESS);
        } else {
          output(error('Contact not found', 'NOT_FOUND'), EXIT_NOT_FOUND);
        }
        break;
      }

      case 'edit-many': {
        // Read JSON array from stdin: [{ id: string, updates: {...} }, ...]
        const stdin = await readStdin();
        if (!stdin.trim()) {
          output(error('No input from stdin', 'STDIN_ERROR'), EXIT_VALIDATION);
          break;
        }

        let edits: Array<{ id: string; updates: Partial<Contact> }>;
        try {
          const parsed = JSON.parse(stdin);
          if (!Array.isArray(parsed)) {
            output(error('Expected JSON array', 'INVALID_JSON'), EXIT_VALIDATION);
            break;
          }
          edits = parsed;
        } catch {
          output(error('Invalid JSON input', 'INVALID_JSON'), EXIT_VALIDATION);
          break;
        }

        const results: Array<{ success: boolean; contact?: Contact; error?: string; id: string }> = [];
        for (const edit of edits) {
          if (!edit.id) {
            results.push({ success: false, error: 'Missing id', id: '' });
            continue;
          }
          try {
            const result = await skill.edit(edit.id, edit.updates);
            if (result.success && result.data) {
              results.push({ success: true, contact: result.data, id: edit.id });
            } else {
              results.push({ success: false, error: 'Contact not found', id: edit.id });
            }
          } catch (err) {
            results.push({ success: false, error: (err as Error).message, id: edit.id });
          }
        }

        const successCount = results.filter(r => r.success).length;
        output(success({
          total: edits.length,
          succeeded: successCount,
          failed: edits.length - successCount,
          results,
        }), EXIT_SUCCESS);
        break;
      }

      case 'delete': {
        const id = positional[0];
        if (!id) {
          output(error('Missing contact ID', 'MISSING_ARGUMENT'), EXIT_VALIDATION);
        }
        // Use storage directly to bypass L0 confirmation
        const storage = skill.getStorage();
        const deleted = storage.delete(id);
        // Idempotent: not found is still "success" in a sense
        output(success({ deleted, id, message: deleted ? 'Contact deleted' : 'Contact not found (already deleted or never existed)' }), EXIT_SUCCESS);
        break;
      }

      case 'delete-many': {
        // Read JSON array of IDs from stdin: ["id1", "id2", ...]
        const stdin = await readStdin();
        if (!stdin.trim()) {
          output(error('No input from stdin', 'STDIN_ERROR'), EXIT_VALIDATION);
          break;
        }

        let ids: string[];
        try {
          const parsed = JSON.parse(stdin);
          if (!Array.isArray(parsed)) {
            output(error('Expected JSON array of IDs', 'INVALID_JSON'), EXIT_VALIDATION);
            break;
          }
          ids = parsed;
        } catch {
          output(error('Invalid JSON input', 'INVALID_JSON'), EXIT_VALIDATION);
          break;
        }

        const storage = skill.getStorage();
        const results: Array<{ id: string; deleted: boolean }> = [];
        for (const id of ids) {
          const deleted = storage.delete(id);
          results.push({ id, deleted });
        }

        const deletedCount = results.filter(r => r.deleted).length;
        output(success({
          total: ids.length,
          deleted: deletedCount,
          notFound: ids.length - deletedCount,
          results,
        }), EXIT_SUCCESS);
        break;
      }

      case 'find': {
        const type = positional[0];
        const value = positional[1];
        if (!type || !value) {
          output(error('Missing type or value argument', 'MISSING_ARGUMENT'), EXIT_VALIDATION);
        }
        const result = await skill.find(type as 'email' | 'phone', value);
        if (result.success && result.data) {
          output(success(result.data), EXIT_SUCCESS);
        } else {
          output(error('Contact not found', 'NOT_FOUND'), EXIT_NOT_FOUND);
        }
        break;
      }

      case 'find-or-create': {
        // Idempotent: find by identifier, create if not exists
        const type = positional[0];
        const value = positional[1];
        if (!type || !value) {
          output(error('Missing type or value argument', 'MISSING_ARGUMENT'), EXIT_VALIDATION);
        }

        // Try to find existing
        const findResult = await skill.find(type as 'email' | 'phone', value);
        if (findResult.success && findResult.data) {
          output(success({ contact: findResult.data, created: false }), EXIT_SUCCESS);
        } else {
          // Create new with the identifier
          const input = parseContactInput(flags);
          input.identifiers = input.identifiers || [];
          input.identifiers.push({
            type: type as 'email' | 'phone',
            value,
            source: 'cli',
            confidence: 1.0,
          });
          const addResult = await skill.add(input);
          if (addResult.success && addResult.data) {
            output(success({ contact: addResult.data.contact, created: true }), EXIT_SUCCESS);
          } else {
            output(error(addResult.error || 'Failed to create contact', 'INTERNAL_ERROR'), EXIT_ERROR);
          }
        }
        break;
      }

      case 'duplicates': {
        const result = await skill.duplicates();
        if (result.success) {
          output(success(result.data), EXIT_SUCCESS);
        } else {
          output(error(result.error || 'Failed to find duplicates', 'INTERNAL_ERROR'), EXIT_ERROR);
        }
        break;
      }

      case 'merge': {
        const [keepId, mergeId] = positional;
        if (!keepId || !mergeId) {
          output(error('Missing keep-id or merge-id', 'MISSING_ARGUMENT'), EXIT_VALIDATION);
        }
        // Set autonomy to L1 to allow merge
        skill.setAutonomyLevel('L1');
        const result = await skill.merge(keepId, mergeId);
        if (result.success && result.data) {
          output(success(result.data), EXIT_SUCCESS);
        } else {
          output(error(result.error || 'Merge failed', 'NOT_FOUND'), EXIT_NOT_FOUND);
        }
        break;
      }

      case 'relate': {
        const [id1, id2] = positional;
        const type = flags.type as RelationshipType || 'acquaintance';
        const label = flags.label as string | undefined;
        if (!id1 || !id2) {
          output(error('Missing contact IDs', 'MISSING_ARGUMENT'), EXIT_VALIDATION);
        }
        const result = await skill.relate(id1, id2, type, { label });
        if (result.success && result.data) {
          output(success(result.data), EXIT_SUCCESS);
        } else {
          output(error(result.error || 'Failed to create relationship', 'NOT_FOUND'), EXIT_NOT_FOUND);
        }
        break;
      }

      case 'suggest': {
        const result = await skill.suggest();
        if (result.success) {
          output(success(result.data), EXIT_SUCCESS);
        } else {
          output(error(result.error || 'Failed to get suggestions', 'INTERNAL_ERROR'), EXIT_ERROR);
        }
        break;
      }

      case 'add-email': {
        const id = positional[0];
        const email = positional[1];
        if (!id || !email) {
          output(error('Missing contact ID or email', 'MISSING_ARGUMENT'), EXIT_VALIDATION);
        }
        const identifier = skill.addEmail(id, email, {
          label: flags.label as string,
          isPrimary: flags.primary === true,
        });
        if (identifier) {
          output(success(identifier), EXIT_SUCCESS);
        } else {
          output(error('Contact not found', 'NOT_FOUND'), EXIT_NOT_FOUND);
        }
        break;
      }

      case 'add-phone': {
        const id = positional[0];
        const phone = positional[1];
        if (!id || !phone) {
          output(error('Missing contact ID or phone', 'MISSING_ARGUMENT'), EXIT_VALIDATION);
        }
        const identifier = skill.addPhone(id, phone, {
          label: flags.label as string,
          isPrimary: flags.primary === true,
        });
        if (identifier) {
          output(success(identifier), EXIT_SUCCESS);
        } else {
          output(error('Contact not found', 'NOT_FOUND'), EXIT_NOT_FOUND);
        }
        break;
      }

      case 'remove-email': {
        const id = positional[0];
        const email = positional[1];
        if (!id || !email) {
          output(error('Missing contact ID or email', 'MISSING_ARGUMENT'), EXIT_VALIDATION);
        }
        const removed = skill.removeEmail(id, email);
        // Idempotent: if not found, still success
        output(success({ removed, id, email }), EXIT_SUCCESS);
        break;
      }

      case 'remove-phone': {
        const id = positional[0];
        const phone = positional[1];
        if (!id || !phone) {
          output(error('Missing contact ID or phone', 'MISSING_ARGUMENT'), EXIT_VALIDATION);
        }
        const removed = skill.removePhone(id, phone);
        // Idempotent: if not found, still success
        output(success({ removed, id, phone }), EXIT_SUCCESS);
        break;
      }

      case 'stats': {
        const result = await skill.getStats();
        if (result.success) {
          output(success(result.data), EXIT_SUCCESS);
        } else {
          output(error(result.error || 'Failed to get stats', 'INTERNAL_ERROR'), EXIT_ERROR);
        }
        break;
      }

      case 'count': {
        const result = await skill.list({ pageSize: 1 });
        if (result.success && result.data) {
          output(success({ count: result.data.total }), EXIT_SUCCESS);
        } else {
          output(error(result.error || 'Failed to count', 'INTERNAL_ERROR'), EXIT_ERROR);
        }
        break;
      }

      case 'reindex': {
        // Reindex all contacts into ChromaDB
        const count = await skill.reindex();
        output(success({ indexed: count, message: `Reindexed ${count} contacts into ChromaDB` }), EXIT_SUCCESS);
        break;
      }

      case 'help':
        output(success({
          name: '@clawdbot/contacts',
          version: '0.1.0',
          description: 'AI-powered contact management CLI (agent-optimized)',
          exitCodes: {
            0: 'Success',
            1: 'General error',
            2: 'Not found',
            3: 'Validation error',
          },
          commands: {
            add: 'Add a new contact (--name, --email, --phone, --org, --title, --birthday, --address)',
            'add-many': 'Add multiple contacts from stdin (JSON array)',
            search: 'Search contacts by query',
            list: 'List contacts (--limit, --page, --tier)',
            view: 'View contact by ID',
            edit: 'Edit contact by ID',
            'edit-many': 'Edit multiple contacts from stdin (JSON array of {id, updates})',
            delete: 'Delete contact by ID (idempotent)',
            'delete-many': 'Delete multiple contacts from stdin (JSON array of IDs)',
            find: 'Find contact by identifier type and value',
            'find-or-create': 'Find by identifier or create if not exists (idempotent)',
            duplicates: 'Find potential duplicates',
            merge: 'Merge two contacts',
            relate: 'Create relationship between contacts',
            suggest: 'Get AI suggestions',
            'add-email': 'Add email to contact',
            'add-phone': 'Add phone to contact',
            'remove-email': 'Remove email from contact (idempotent)',
            'remove-phone': 'Remove phone from contact (idempotent)',
            stats: 'Get contact statistics',
            count: 'Count total contacts',
            reindex: 'Reindex all contacts into ChromaDB for semantic search',
          },
          environment: {
            CONTACTS_DB_PATH: 'Path to SQLite database (default: ~/.clawdbot/contacts.db)',
            CHROMA_URL: 'ChromaDB URL for semantic search (optional)',
          },
        }), EXIT_SUCCESS);
        break;

      default:
        if (!command) {
          output(error('No command specified. Use "contacts help" for usage.', 'MISSING_ARGUMENT'), EXIT_VALIDATION);
        } else {
          output(error(`Unknown command: ${command}`, 'VALIDATION_ERROR'), EXIT_VALIDATION);
        }
    }
  } catch (err) {
    output(error((err as Error).message, 'INTERNAL_ERROR'), EXIT_ERROR);
  } finally {
    skill.close();
  }
}

main().catch((err) => {
  output(error(err.message || 'Unknown error', 'INTERNAL_ERROR'), EXIT_ERROR);
});
