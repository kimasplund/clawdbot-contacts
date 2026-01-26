#!/usr/bin/env node
/**
 * CLI entry point for @clawdbot/contacts
 *
 * Usage:
 *   contacts add --name "John Doe" --email "john@example.com"
 *   contacts search "engineers in SF"
 *   contacts list --limit 20
 *   contacts view <id>
 *   contacts edit <id> --field value
 *   contacts delete <id>
 *   contacts find email john@example.com
 *   contacts add-email <id> <email>
 *   contacts add-phone <id> <phone>
 *   contacts remove-email <id> <email>
 *   contacts remove-phone <id> <phone>
 *   contacts duplicates
 *   contacts merge <id1> <id2>
 *   contacts relate <id1> <id2> --type colleague
 *   contacts suggest <id>
 *   contacts sync --platform email
 *   contacts export --format vcard
 */

import { ContactSkill } from './index.js';
import type {
  Address,
  Contact,
  ContactInput,
  RelationshipType,
} from './types/index.js';

const args = process.argv.slice(2);
const command = args[0];

/**
 * Parse address string into address object.
 *
 * Supported formats:
 * - "Home: 123 Main St, City 12345" → type: 'home', streetAddress: '123 Main St, City 12345'
 * - "Work: Office Blvd" → type: 'work', streetAddress: 'Office Blvd'
 * - "Other: Address" → type: 'other', streetAddress: 'Address'
 * - "Custom Label: Address" → type: 'other', label: 'Custom Label', streetAddress: 'Address'
 * - "Plain address" → type: 'other', streetAddress: 'Plain address'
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

        const contact = await skill.add(input);
        console.log(JSON.stringify(contact, null, 2));
        break;
      }

      case 'search': {
        const query = positional[0] || flags.query as string;
        if (!query) {
          console.error('Usage: contacts search <query>');
          process.exit(1);
        }
        const results = await skill.search(query);
        console.log(JSON.stringify(results, null, 2));
        break;
      }

      case 'list': {
        const pageSize = parseInt(flags.limit as string) || 20;
        const page = parseInt(flags.page as string) || 1;
        const tier = flags.tier as string;
        const results = await skill.list({
          pageSize,
          page,
          tier: tier as Contact['tier'],
        });
        console.log(JSON.stringify(results, null, 2));
        break;
      }

      case 'view': {
        const id = positional[0];
        if (!id) {
          console.error('Usage: contacts view <id>');
          process.exit(1);
        }
        const contact = await skill.view(id);
        if (contact) {
          console.log(JSON.stringify(contact, null, 2));
        } else {
          console.error('Contact not found');
          process.exit(1);
        }
        break;
      }

      case 'edit': {
        const id = positional[0];
        if (!id) {
          console.error('Usage: contacts edit <id> --field value');
          process.exit(1);
        }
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

        const contact = await skill.edit(id, updates);
        if (contact) {
          console.log(JSON.stringify(contact, null, 2));
        } else {
          console.error('Contact not found');
          process.exit(1);
        }
        break;
      }

      case 'delete': {
        const id = positional[0];
        if (!id) {
          console.error('Usage: contacts delete <id>');
          process.exit(1);
        }
        const success = await skill.delete(id);
        console.log(success ? 'Deleted' : 'Not found');
        break;
      }

      case 'find': {
        const type = positional[0];
        const value = positional[1];
        if (!type || !value) {
          console.error('Usage: contacts find <type> <value>');
          console.error('Types: email, phone, twitter, linkedin, github, discord, slack, whatsapp');
          process.exit(1);
        }
        const contact = await skill.find(type as 'email' | 'phone', value);
        if (contact) {
          console.log(JSON.stringify(contact, null, 2));
        } else {
          console.log('Not found');
        }
        break;
      }

      case 'duplicates': {
        const dupes = await skill.duplicates();
        console.log(JSON.stringify(dupes, null, 2));
        break;
      }

      case 'merge': {
        const [keepId, mergeId] = positional;
        if (!keepId || !mergeId) {
          console.error('Usage: contacts merge <keep-id> <merge-id>');
          process.exit(1);
        }
        const merged = await skill.merge(keepId, mergeId);
        console.log(JSON.stringify(merged, null, 2));
        break;
      }

      case 'relate': {
        const [id1, id2] = positional;
        const type = flags.type as RelationshipType || 'contact';
        const label = flags.label as string | undefined;
        if (!id1 || !id2) {
          console.error('Usage: contacts relate <id1> <id2> --type <type> [--label <label>]');
          console.error('Types: family, friend, colleague, acquaintance, contact');
          console.error('Labels: daughter, wife, mother, son, husband, father, etc.');
          process.exit(1);
        }
        const rel = await skill.relate(id1, id2, type, { label });
        console.log(JSON.stringify(rel, null, 2));
        break;
      }

      case 'suggest': {
        const suggestions = await skill.suggest();
        console.log(JSON.stringify(suggestions, null, 2));
        break;
      }

      case 'add-email': {
        const id = positional[0];
        const email = positional[1];
        if (!id || !email) {
          console.error('Usage: contacts add-email <id> <email>');
          process.exit(1);
        }
        const identifier = skill.addEmail(id, email, {
          label: flags.label as string,
          isPrimary: flags.primary === true,
        });
        if (identifier) {
          console.log(JSON.stringify(identifier, null, 2));
        } else {
          console.error('Contact not found');
          process.exit(1);
        }
        break;
      }

      case 'add-phone': {
        const id = positional[0];
        const phone = positional[1];
        if (!id || !phone) {
          console.error('Usage: contacts add-phone <id> <phone>');
          process.exit(1);
        }
        const identifier = skill.addPhone(id, phone, {
          label: flags.label as string,
          isPrimary: flags.primary === true,
        });
        if (identifier) {
          console.log(JSON.stringify(identifier, null, 2));
        } else {
          console.error('Contact not found');
          process.exit(1);
        }
        break;
      }

      case 'remove-email': {
        const id = positional[0];
        const email = positional[1];
        if (!id || !email) {
          console.error('Usage: contacts remove-email <id> <email>');
          process.exit(1);
        }
        const removed = skill.removeEmail(id, email);
        if (removed) {
          console.log('Email removed');
        } else {
          console.error('Contact or email not found');
          process.exit(1);
        }
        break;
      }

      case 'remove-phone': {
        const id = positional[0];
        const phone = positional[1];
        if (!id || !phone) {
          console.error('Usage: contacts remove-phone <id> <phone>');
          process.exit(1);
        }
        const removed = skill.removePhone(id, phone);
        if (removed) {
          console.log('Phone removed');
        } else {
          console.error('Contact or phone not found');
          process.exit(1);
        }
        break;
      }

      case 'help':
      default:
        console.log(`
@clawdbot/contacts CLI

Commands:
  add       Add a new contact
            --name "Full Name" --email "email@example.com" --phone "+1234567890"
            --given-name "First" --family-name "Last" --org "Company" --title "Job"
            --birthday "YYYY-MM-DD" --address "Home: 123 Main St, City 12345"

  search    Semantic search for contacts
            contacts search "engineers in San Francisco"

  list      List contacts with pagination
            --limit 20 --page 1 --tier inner_circle|close|active|familiar|acquaintance

  view      View contact details
            contacts view <contact-id>

  edit      Edit contact fields
            contacts edit <id> --name "New Name" --tier close --birthday "YYYY-MM-DD"
            --address "Work: 456 Office Blvd, Town 67890"

  delete    Delete a contact
            contacts delete <contact-id>

  find      Find contact by identifier
            contacts find email john@example.com
            contacts find phone +1234567890

  add-email   Add an email to an existing contact
            contacts add-email <id> <email> [--label "Work"] [--primary]

  add-phone   Add a phone to an existing contact
            contacts add-phone <id> <phone> [--label "Mobile"] [--primary]

  remove-email  Remove an email from a contact
            contacts remove-email <id> <email>

  remove-phone  Remove a phone from a contact
            contacts remove-phone <id> <phone>

  duplicates  Find potential duplicate contacts

  merge     Merge two contacts (keeps first, merges second into it)
            contacts merge <keep-id> <merge-id>

  relate    Create/update relationship between contacts
            contacts relate <id1> <id2> --type colleague
            contacts relate <id1> <id2> --type family --label daughter

  suggest   Get AI-powered relationship suggestions

Environment:
  CONTACTS_DB_PATH  Path to SQLite database (default: ~/.clawdbot/contacts.db)
  CHROMA_URL        ChromaDB URL for semantic search (optional)
`);
        break;
    }
  } finally {
    skill.close();
  }
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
