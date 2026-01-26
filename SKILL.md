---
name: email
description: AI-powered IMAP email client with semantic search, intelligent triage, and graduated autonomy. Manages email through natural conversation.
version: 0.1.0
metadata:
  clawdbot:
    requires:
      env:
        - EMAIL_ACCOUNTS (JSON array of account configs)
      mcp:
        - chroma (for semantic search)
      runtime:
        - node >= 20.0.0
    channel: email
    permissions:
      - network:imap
      - network:smtp
      - storage:chromadb
user-invocable: true
---

# Email Skill

Manage your email through natural conversation with AI-powered intelligence.

## Quick Start

```bash
# Add your first email account
/email accounts add

# Check your inbox
/email inbox

# Search semantically
/email search "invoices from last month"

# Get AI to help triage
/email triage
```

## Commands

### Reading

| Command | Description | Example |
|---------|-------------|---------|
| `/email inbox` | Show recent inbox messages | `/email inbox` |
| `/email inbox <count>` | Show N recent messages | `/email inbox 20` |
| `/email read <id>` | Read specific message | `/email read 42` |
| `/email search <query>` | Semantic search across emails | `/email search "project deadlines"` |
| `/email folder <name>` | List messages in folder | `/email folder Sent` |
| `/email folders` | List all folders | `/email folders` |

### Writing

| Command | Description | Example |
|---------|-------------|---------|
| `/email compose` | Start new email with AI assistance | `/email compose` |
| `/email compose to:<email>` | Compose to specific recipient | `/email compose to:alice@example.com` |
| `/email reply <id>` | Reply to message | `/email reply 42` |
| `/email reply <id> --all` | Reply all | `/email reply 42 --all` |
| `/email forward <id> to:<email>` | Forward message | `/email forward 42 to:bob@example.com` |

### Organization

| Command | Description | Example |
|---------|-------------|---------|
| `/email archive <id>` | Archive message | `/email archive 42` |
| `/email delete <id>` | Delete message (move to trash) | `/email delete 42` |
| `/email move <id> <folder>` | Move to folder | `/email move 42 Projects` |
| `/email star <id>` | Star/flag message | `/email star 42` |
| `/email mark-read <id>` | Mark as read | `/email mark-read 42` |

### AI Intelligence

| Command | Description | Example |
|---------|-------------|---------|
| `/email summarize <id>` | Summarize email or thread | `/email summarize 42` |
| `/email triage` | AI suggests inbox organization | `/email triage` |
| `/email priority` | Show AI-ranked priority inbox | `/email priority` |
| `/email draft <id>` | AI drafts reply for review | `/email draft 42` |
| `/email brief` | Daily email briefing | `/email brief` |

### Account Management

| Command | Description | Example |
|---------|-------------|---------|
| `/email accounts` | List configured accounts | `/email accounts` |
| `/email accounts add` | Add new email account | `/email accounts add` |
| `/email accounts remove <id>` | Remove account | `/email accounts remove work` |
| `/email accounts switch <id>` | Switch active account | `/email accounts switch personal` |

### Settings

| Command | Description | Example |
|---------|-------------|---------|
| `/email settings` | Show current settings | `/email settings` |
| `/email settings autonomy <level>` | Set autonomy level (L0-L3) | `/email settings autonomy L1` |
| `/email settings sync <mode>` | Set sync mode | `/email settings sync balanced` |
| `/email index` | Trigger background indexing | `/email index` |
| `/email index status` | Check indexing progress | `/email index status` |

## Autonomy Levels

The email skill supports graduated autonomy - you control how much the AI can do:

| Level | Name | What AI Does | What Requires Approval |
|-------|------|--------------|----------------------|
| **L0** | Read-only | Reads, summarizes, searches | Everything else |
| **L1** | Suggest | Drafts replies, suggests actions | Sending, moving, deleting |
| **L2** | Batch | Groups similar actions together | Batch approval for groups |
| **L3** | Auto | Executes user-defined rules | Nothing (rules pre-approved) |

**Default**: L0 (Read-only)

Set with: `/email settings autonomy L1`

### Autonomy Examples

**L0 (Read-only)**:
```
User: Reply to the email from Alice
Bot: Here's a draft reply to Alice's message about the project update:

> Hi Alice,
> Thanks for the update. The timeline looks good...

Would you like me to send this? [Send / Edit / Cancel]
```

**L2 (Batch)**:
```
Bot: I've identified 15 newsletter emails from the past week.
Suggested action: Archive all

[Approve All] [Review Each] [Skip]
```

**L3 (Auto)** - With pre-defined rule:
```
Rule: "Archive newsletters older than 7 days"
Bot: Auto-archived 8 newsletter emails (rule: archive-old-newsletters)
[View] [Undo]
```

## Privacy Model

Your email privacy is paramount:

| Aspect | Default | Opt-in |
|--------|---------|--------|
| **Storage** | Local only | Cloud sync |
| **Processing** | Local embeddings | Cloud AI |
| **Credentials** | Encrypted locally | Never sent to cloud |
| **Email content** | Never leaves device | Per-conversation opt-in |

### Privacy Commands

```bash
# Check what's stored locally
/email privacy status

# Clear all cached data
/email privacy clear-cache

# Export your data
/email privacy export

# See what would be sent to cloud AI (if enabled)
/email privacy preview-cloud
```

## Sync Modes

| Mode | Behavior | Best For |
|------|----------|----------|
| **instant** | Push notifications, always connected | Power users, time-sensitive |
| **balanced** | Important: push, Routine: 15min poll | Most users (default) |
| **digest** | Batch sync every hour, daily summary | Focus mode, low bandwidth |
| **manual** | Only sync on `/email sync` | Maximum control |

Set with: `/email settings sync balanced`

## Example Conversations

### Morning Email Check
```
User: What's important in my email today?

Bot: Good morning! Here's your email brief:

**Urgent (2)**:
- [!] boss@company.com: "Q4 Budget - Need by EOD"
- [!] client@bigcorp.com: "Contract signature required"

**Needs Reply (3)**:
- colleague@company.com: "Team lunch Friday?" (2 days old)
- recruiter@tech.com: "Interview follow-up"
- mom@family.com: "Thanksgiving plans"

**FYI (12)**:
- 8 newsletters
- 3 notifications
- 1 receipt

Would you like me to summarize any of these, or help compose responses?
```

### Composing with AI Assistance
```
User: /email compose to:alice@example.com

Bot: What would you like to email Alice about?

User: Tell her I reviewed the proposal and have some feedback about the timeline

Bot: Here's a draft:

**To**: alice@example.com
**Subject**: Feedback on Proposal - Timeline Concerns

> Hi Alice,
>
> Thanks for sending over the proposal. I've had a chance to review it
> and overall it looks solid. I do have some thoughts on the timeline
> that I'd like to discuss:
>
> [Your specific feedback here]
>
> Would you have time for a quick call this week to go over these points?
>
> Best,
> [Your name]

Would you like me to:
1. Send as-is
2. Add specific timeline concerns (tell me what they are)
3. Make it more formal/casual
4. Start over
```

### Semantic Search
```
User: /email search "that PDF John sent about the merger"

Bot: Found 3 relevant emails:

1. **John Smith** (Dec 15, 2025)
   "M&A Documents - Confidential"
   📎 merger_proposal_v3.pdf (2.4MB)

2. **John Smith** (Dec 10, 2025)
   "Re: Merger Timeline"
   Mentions: "I'll send the PDF once legal approves"

3. **John Davis** (Nov 28, 2025)
   "Company Acquisition Analysis"
   📎 acquisition_analysis.pdf (1.1MB)

Which one were you looking for? [1/2/3]
```

## Integration with Other Skills

The email skill works with other Clawdbot capabilities:

| Integration | Example |
|-------------|---------|
| **Calendar** | "Schedule a meeting based on this email thread" |
| **Tasks** | "Create a task from this email" |
| **Contacts** | Auto-enriches sender information |
| **Research** | "Research this sender's company" |
| **Memory** | Remembers your communication patterns |

## Supported Providers

| Provider | Connection | Features |
|----------|------------|----------|
| **Gmail** | OAuth 2.0 or App Password | Full (push, labels, search) |
| **Outlook/365** | OAuth 2.0 | Full (push, categories) |
| **iCloud** | App Password | Standard IMAP |
| **Yahoo** | App Password | Standard IMAP |
| **FastMail** | App Password or OAuth | Full (JMAP coming) |
| **ProtonMail** | Bridge + App Password | Standard IMAP |
| **Custom IMAP** | Username/Password or OAuth | Varies by server |

## Troubleshooting

### Common Issues

**"Connection failed"**
- Check credentials (app password, not regular password)
- Verify IMAP is enabled in email settings
- Check firewall/network allows IMAP ports (993)

**"Authentication failed" with Gmail**
- Enable 2FA and create App Password
- Or use OAuth: `/email accounts add --oauth`

**"Slow search"**
- Run `/email index` to build semantic index
- First indexing may take time for large mailboxes

**"Missing emails"**
- Check folder: `/email folders`
- Some providers use different names (Archive vs All Mail)

### Debug Commands

```bash
/email debug connection    # Test IMAP connection
/email debug folders       # List all server folders
/email debug capabilities  # Show server capabilities
```

## Files

```
~/.clawdbot/skills/email/
├── SKILL.md              # This file
├── package.json
├── src/
│   ├── index.ts          # Skill entry point
│   ├── types/
│   │   └── index.ts      # Type definitions
│   ├── providers/
│   │   ├── base.ts       # Provider interface
│   │   ├── imap.ts       # Generic IMAP
│   │   ├── gmail.ts      # Gmail optimizations
│   │   └── outlook.ts    # MS Graph API
│   ├── services/
│   │   ├── indexer.ts    # ChromaDB indexing
│   │   ├── composer.ts   # AI composition
│   │   ├── triager.ts    # Smart triage
│   │   └── summarizer.ts # Thread summarization
│   └── storage/
│       ├── accounts.ts   # Account management
│       └── cache.ts      # Local caching
└── tests/
    └── *.test.ts
```

## Changelog

### v0.1.0 (Initial Release)
- Basic IMAP connectivity
- Read, compose, reply commands
- Semantic search via ChromaDB
- Thread summarization
- L0-L1 autonomy levels
