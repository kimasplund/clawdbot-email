# @clawdbot/email

AI-powered IMAP email client skill for Clawdbot with semantic search, intelligent triage, and graduated autonomy.

## Features

- **Semantic Search** - Find emails by meaning, not just keywords
- **AI Summarization** - Thread and email summaries with citations
- **Smart Triage** - AI-powered inbox organization
- **Graduated Autonomy** - You control how much AI can do (L0-L3)
- **Privacy-First** - Local processing by default, cloud opt-in
- **Multi-Provider** - Gmail, Outlook, iCloud, FastMail, any IMAP

## Quick Start

```bash
# Install dependencies
npm install

# Build
npm run build

# Run tests
npm test
```

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                     EmailSkill                               │
├─────────────────────────────────────────────────────────────┤
│  Providers          │  Services           │  Storage         │
│  ├── ImapProvider   │  ├── Indexer        │  └── (ChromaDB)  │
│  ├── GmailProvider  │  ├── Summarizer     │                  │
│  └── OutlookProvider│  └── Triager        │                  │
└─────────────────────────────────────────────────────────────┘
```

## Usage

### As Clawdbot Skill

```
/email inbox              - Show recent messages
/email read 42            - Read message #42
/email search "invoices"  - Semantic search
/email reply 42           - Draft reply to #42
/email triage             - AI organization suggestions
```

### Programmatic

```typescript
import { EmailSkill } from '@clawdbot/email';

const email = new EmailSkill({ autonomyLevel: 'L1' });

await email.addAccount({
  id: 'personal',
  name: 'Personal Gmail',
  email: 'me@gmail.com',
  provider: 'gmail',
  authMethod: 'app_password',
  imap: { host: 'imap.gmail.com', port: 993, secure: true },
  smtp: { host: 'smtp.gmail.com', port: 587, secure: false },
});

// Read inbox
const messages = await email.inbox({ limit: 10 });

// Semantic search
const results = await email.search('project deadlines');

// Send (requires L1+ autonomy)
await email.send({
  to: [{ address: 'alice@example.com' }],
  subject: 'Hello',
  bodyText: 'Hi Alice!',
});
```

## Autonomy Levels

| Level | Name | AI Can... | User Approves... |
|-------|------|-----------|------------------|
| L0 | Read-only | Read, search, summarize | Everything else |
| L1 | Suggest | Draft replies, suggest actions | Each action |
| L2 | Batch | Group similar actions | Batches of actions |
| L3 | Auto | Execute user-defined rules | Nothing (pre-approved) |

## Privacy

- **Default**: All email data stays local
- **Credentials**: Encrypted in OS keychain
- **Embeddings**: Local ChromaDB
- **Cloud AI**: Explicit opt-in per feature

## Development

```bash
# Watch mode
npm run dev

# Type check
npm run typecheck

# Lint
npm run lint
```

## Project Structure

```
src/
├── index.ts           # Main EmailSkill class
├── types/
│   └── index.ts       # Type definitions (Zod schemas)
├── providers/
│   ├── base.ts        # Provider interface
│   ├── imap.ts        # Generic IMAP (imapflow)
│   ├── gmail.ts       # Gmail API optimizations
│   └── outlook.ts     # MS Graph integration
├── services/
│   ├── indexer.ts     # ChromaDB semantic indexing
│   ├── summarizer.ts  # AI summarization
│   └── triager.ts     # Smart triage
└── storage/
    ├── accounts.ts    # Account management
    └── cache.ts       # Local caching
```

## Dependencies

- **imapflow** - Modern IMAP client
- **nodemailer** - SMTP sending
- **mailparser** - Email parsing
- **zod** - Schema validation
- **keytar** - Secure credential storage
- **chromadb** - Vector search (peer dependency)

## License

MIT
