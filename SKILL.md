---
name: contacts
description: AI-powered unified contact management with semantic search, relationship tracking, entity resolution, and multi-platform integration.
metadata: {"clawdbot":{"emoji":"👥","requires":{"bins":["node"]}}}
---

# Contacts Skill

Manage contacts across multiple platforms with AI-powered semantic search, relationship strength tracking, entity resolution, and smart suggestions.

## CLI Usage

Run commands via node:
```bash
node ~/projects/clawdbot-contacts/dist/cli.js <command> [options]
```

## Commands

### Add a contact
```bash
node ~/projects/clawdbot-contacts/dist/cli.js add --name "Jane Smith" --email "jane@acme.com" --org "Acme Corp"
```

### Search contacts (semantic)
```bash
node ~/projects/clawdbot-contacts/dist/cli.js search "engineers in San Francisco"
```

### List contacts
```bash
node ~/projects/clawdbot-contacts/dist/cli.js list --limit 20 --page 1
node ~/projects/clawdbot-contacts/dist/cli.js list --tier close
```

### View contact details
```bash
node ~/projects/clawdbot-contacts/dist/cli.js view <contact-id>
```

### Edit contact
```bash
node ~/projects/clawdbot-contacts/dist/cli.js edit <id> --name "New Name" --tier close
```

### Delete contact
```bash
node ~/projects/clawdbot-contacts/dist/cli.js delete <contact-id>
```

### Find by identifier
```bash
node ~/projects/clawdbot-contacts/dist/cli.js find email jane@example.com
node ~/projects/clawdbot-contacts/dist/cli.js find phone +1234567890
```

### Find duplicates
```bash
node ~/projects/clawdbot-contacts/dist/cli.js duplicates
```

### Merge contacts
```bash
node ~/projects/clawdbot-contacts/dist/cli.js merge <keep-id> <merge-id>
```

### Create relationship
```bash
node ~/projects/clawdbot-contacts/dist/cli.js relate <id1> <id2> --type colleague
```
Relationship types: family, friend, colleague, acquaintance, contact

### Get AI suggestions
```bash
node ~/projects/clawdbot-contacts/dist/cli.js suggest
```

## Relationship Tiers (Dunbar)

| Tier | Description | Typical Count |
|------|-------------|---------------|
| inner_circle | Closest relationships | ~5 |
| close | Close friends/family | ~15 |
| active | Regular contact | ~50 |
| familiar | Acquaintances | ~150 |
| acquaintance | Known contacts | ~500+ |

## Environment Variables

- `CONTACTS_DB_PATH` - SQLite database path (default: ~/.clawdbot/contacts.db)
- `CHROMA_URL` - ChromaDB URL for semantic search (optional)
