#!/usr/bin/env node
/**
 * CLI entry point for @clawdbot/email
 *
 * Usage:
 *   email inbox [--limit 20]
 *   email read <uid>
 *   email search "query"
 *   email folders
 *   email attachments <uid>
 *   email download <uid> [index] [--output path]
 *   email archive <uid>
 *   email delete <uid>
 *   email move <uid> <folder>
 *   email star <uid>
 *   email mark-read <uid>
 *   email send --to <recipients> --subject <subject> --body <body> [--cc <cc>] [--bcc <bcc>]
 *   email accounts
 *   email settings [--autonomy L0|L1|L2|L3]
 */

import { writeFile, mkdir } from 'fs/promises';
import { dirname, join } from 'path';
import { EmailSkill } from './index.js';
import { AccountStorage } from './storage/accounts.js';
import { CredentialStorage } from './storage/credentials.js';
import type { AccountConfig, AutonomyLevel, Draft, Address } from './types/index.js';

const args = process.argv.slice(2);
const command = args[0];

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

// Format message for display
function formatMessage(msg: {
  uid: number;
  date?: Date;
  from?: Array<{ address: string; name?: string }>;
  subject?: string;
  flags?: { seen?: boolean; flagged?: boolean };
}) {
  const date = msg.date ? new Date(msg.date).toLocaleDateString() : '';
  const read = msg.flags?.seen ? ' ' : '•';
  const star = msg.flags?.flagged ? '★' : ' ';
  const fromAddr = msg.from?.[0]?.name || msg.from?.[0]?.address || 'Unknown';
  return `${read}${star} [${msg.uid}] ${date} | ${fromAddr} | ${msg.subject || '(no subject)'}`;
}

async function main() {
  const configPath = process.env.EMAIL_CONFIG_PATH || '~/.clawdbot/email';
  const basePath = configPath.replace('~', process.env.HOME || '');

  const accountStorage = new AccountStorage(`${basePath}/storage.json`);
  const credStorage = new CredentialStorage();

  const skill = new EmailSkill();
  const flags = parseFlags(args);
  const positional = getPositional(args);

  // Load saved accounts
  const accounts = accountStorage.getAccounts();

  try {
    switch (command) {
      case 'inbox': {
        // Check for accounts
        if (accounts.length === 0) {
          console.log('No email accounts configured. Use: email accounts add');
          process.exit(0);
        }

        // Connect first account
        const config = accounts[0]!;
        const password = await credStorage.getPassword(config.id);
        if (password) {
          await skill.addAccount({ ...config, password } as AccountConfig & { password: string });
        } else {
          console.error('No credentials found for account:', config.id);
          process.exit(1);
        }

        const limit = parseInt(flags.limit as string) || 20;
        const messages = await skill.inbox({ limit });

        console.log(`\nInbox (${messages.length} messages):\n`);
        for (const msg of messages) {
          console.log(formatMessage(msg));
        }
        break;
      }

      case 'read': {
        const uid = parseInt(positional[0] || '');
        if (!uid) {
          console.error('Usage: email read <uid>');
          process.exit(1);
        }

        if (accounts.length === 0) {
          console.error('No email accounts configured.');
          process.exit(1);
        }

        const config = accounts[0]!;
        const password = await credStorage.getPassword(config.id);
        if (password) {
          await skill.addAccount({ ...config, password } as AccountConfig & { password: string });
        }

        const message = await skill.read(uid);
        const fromAddr = message.from?.[0]?.name || message.from?.[0]?.address || 'Unknown';
        const toAddrs = message.to?.map((a) => a.name || a.address).join(', ') || '';

        console.log('\n-------------------------------------------');
        console.log(`From: ${fromAddr}`);
        console.log(`To: ${toAddrs}`);
        console.log(`Date: ${message.date}`);
        console.log(`Subject: ${message.subject}`);
        console.log('-------------------------------------------\n');
        console.log(message.bodyText || message.bodyHtml || '(no content)');
        break;
      }

      case 'search': {
        const query = positional[0] || (flags.query as string);
        if (!query) {
          console.error('Usage: email search <query>');
          process.exit(1);
        }

        if (accounts.length === 0) {
          console.error('No email accounts configured.');
          process.exit(1);
        }

        const config = accounts[0]!;
        const password = await credStorage.getPassword(config.id);
        if (password) {
          await skill.addAccount({ ...config, password } as AccountConfig & { password: string });
        }

        const results = await skill.search(query);
        console.log(`\nSearch results for "${query}":\n`);
        for (const result of results) {
          console.log(`[${result.uid}] ${result.subject} (score: ${result.score.toFixed(2)})`);
        }
        break;
      }

      case 'folders': {
        if (accounts.length === 0) {
          console.error('No email accounts configured.');
          process.exit(1);
        }

        const config = accounts[0]!;
        const password = await credStorage.getPassword(config.id);
        if (password) {
          await skill.addAccount({ ...config, password } as AccountConfig & { password: string });
        }

        const folders = await skill.folders();
        console.log('\nFolders:\n');
        for (const folder of folders) {
          const count = folder.exists ? ` (${folder.exists})` : '';
          console.log(`  ${folder.name}${count}`);
        }
        break;
      }

      case 'archive': {
        const uid = parseInt(positional[0] || '');
        if (!uid) {
          console.error('Usage: email archive <uid>');
          process.exit(1);
        }

        if (accounts.length === 0) {
          console.error('No email accounts configured.');
          process.exit(1);
        }

        const config = accounts[0]!;
        const password = await credStorage.getPassword(config.id);
        if (password) {
          await skill.addAccount({ ...config, password } as AccountConfig & { password: string });
        }

        await skill.archive(uid);
        console.log(`Archived message ${uid}`);
        break;
      }

      case 'delete': {
        const uid = parseInt(positional[0] || '');
        if (!uid) {
          console.error('Usage: email delete <uid>');
          process.exit(1);
        }

        if (accounts.length === 0) {
          console.error('No email accounts configured.');
          process.exit(1);
        }

        const config = accounts[0]!;
        const password = await credStorage.getPassword(config.id);
        if (password) {
          await skill.addAccount({ ...config, password } as AccountConfig & { password: string });
        }

        await skill.delete(uid);
        console.log(`Deleted message ${uid}`);
        break;
      }

      case 'move': {
        const uid = parseInt(positional[0] || '');
        const targetFolder = positional[1];
        if (!uid || !targetFolder) {
          console.error('Usage: email move <uid> <folder>');
          process.exit(1);
        }

        if (accounts.length === 0) {
          console.error('No email accounts configured.');
          process.exit(1);
        }

        const config = accounts[0]!;
        const password = await credStorage.getPassword(config.id);
        if (password) {
          await skill.addAccount({ ...config, password } as AccountConfig & { password: string });
        }

        await skill.move(uid, targetFolder);
        console.log(`Moved message ${uid} to ${targetFolder}`);
        break;
      }

      case 'star': {
        const uid = parseInt(positional[0] || '');
        if (!uid) {
          console.error('Usage: email star <uid>');
          process.exit(1);
        }

        if (accounts.length === 0) {
          console.error('No email accounts configured.');
          process.exit(1);
        }

        const config = accounts[0]!;
        const password = await credStorage.getPassword(config.id);
        if (password) {
          await skill.addAccount({ ...config, password } as AccountConfig & { password: string });
        }

        await skill.star(uid, true);
        console.log(`Starred message ${uid}`);
        break;
      }

      case 'mark-read': {
        const uid = parseInt(positional[0] || '');
        if (!uid) {
          console.error('Usage: email mark-read <uid>');
          process.exit(1);
        }

        if (accounts.length === 0) {
          console.error('No email accounts configured.');
          process.exit(1);
        }

        const config = accounts[0]!;
        const password = await credStorage.getPassword(config.id);
        if (password) {
          await skill.addAccount({ ...config, password } as AccountConfig & { password: string });
        }

        await skill.markRead(uid, true);
        console.log(`Marked message ${uid} as read`);
        break;
      }

      case 'attachments': {
        const uid = parseInt(positional[0] || '');
        if (!uid) {
          console.error('Usage: email attachments <uid>');
          process.exit(1);
        }

        if (accounts.length === 0) {
          console.error('No email accounts configured.');
          process.exit(1);
        }

        const config = accounts[0]!;
        const password = await credStorage.getPassword(config.id);
        if (password) {
          await skill.addAccount({ ...config, password } as AccountConfig & { password: string });
        }

        const attachments = await skill.listAttachments(uid);
        if (attachments.length === 0) {
          console.log('\nNo attachments found.');
        } else {
          console.log(`\nAttachments for message ${uid}:\n`);
          attachments.forEach((att, index) => {
            const sizeStr = att.size >= 1024 * 1024
              ? `${(att.size / (1024 * 1024)).toFixed(1)} MB`
              : att.size >= 1024
                ? `${(att.size / 1024).toFixed(1)} KB`
                : `${att.size} bytes`;
            console.log(`  [${index}] ${att.filename}`);
            console.log(`      Type: ${att.contentType}`);
            console.log(`      Size: ${sizeStr}`);
            console.log(`      Part: ${att.partId}`);
          });
        }
        break;
      }

      case 'download': {
        const uid = parseInt(positional[0] || '');
        const indexArg = positional[1];
        const outputPath = flags.output as string;

        if (!uid) {
          console.error('Usage: email download <uid> [index] [--output path]');
          console.error('  index: 0-based attachment index (default: 0, or "all" for all attachments)');
          console.error('  --output: directory or file path for the download');
          process.exit(1);
        }

        if (accounts.length === 0) {
          console.error('No email accounts configured.');
          process.exit(1);
        }

        const config = accounts[0]!;
        const password = await credStorage.getPassword(config.id);
        if (password) {
          await skill.addAccount({ ...config, password } as AccountConfig & { password: string });
        }

        // Get attachment list first
        const attachments = await skill.listAttachments(uid);
        if (attachments.length === 0) {
          console.error('No attachments found for this message.');
          process.exit(1);
        }

        // Determine which attachments to download
        let indicesToDownload: number[];
        if (indexArg === 'all') {
          indicesToDownload = attachments.map((_, i) => i);
        } else {
          const index = indexArg !== undefined ? parseInt(indexArg) : 0;
          if (isNaN(index) || index < 0 || index >= attachments.length) {
            console.error(`Invalid index. Available indices: 0-${attachments.length - 1}`);
            process.exit(1);
          }
          indicesToDownload = [index];
        }

        // Download each attachment
        for (const index of indicesToDownload) {
          const att = attachments[index]!;
          const { filename, content } = await skill.downloadAttachment(uid, att.partId);

          // Determine output path
          let destPath: string;
          if (outputPath) {
            if (indicesToDownload.length === 1 && !outputPath.endsWith('/')) {
              // Single file: use outputPath as the file path
              destPath = outputPath;
            } else {
              // Multiple files or directory: use outputPath as directory
              destPath = path.join(outputPath, filename);
            }
          } else {
            destPath = filename;
          }

          // Create directory if needed
          const dir = path.dirname(destPath);
          if (dir !== '.') {
            await fs.mkdir(dir, { recursive: true });
          }

          await fs.writeFile(destPath, content);
          console.log(`Downloaded: ${destPath} (${content.length} bytes)`);
        }
        break;
      }

      case 'reply': {
        const uid = parseInt(positional[0] || '');
        const body = flags.body as string;
        const replyAll = !!flags.all;

        if (!uid) {
          console.error('Usage: email reply <uid> --body "message" [--all]');
          process.exit(1);
        }

        if (!body) {
          console.error('Reply body is required. Use: --body "your message"');
          process.exit(1);
        }

        if (accounts.length === 0) {
          console.error('No email accounts configured.');
          process.exit(1);
        }

        const config = accounts[0]!;
        const password = await credStorage.getPassword(config.id);
        if (!password) {
          console.error('No credentials found for account:', config.id);
          process.exit(1);
        }
        await skill.addAccount({ ...config, password } as AccountConfig & { password: string });

        // Import command handler for reply
        const { EmailCommandHandler } = await import('./skill/commands.js');
        const handler = new EmailCommandHandler(skill);

        // First, show what we're replying to
        const original = await skill.read(uid);
        const fromAddr = original.from?.[0]?.name || original.from?.[0]?.address || 'Unknown';
        const replyType = replyAll ? 'Reply-all' : 'Reply';

        console.log(`\n📧 ${replyType} to message:`);
        console.log(`   From: ${fromAddr}`);
        console.log(`   Subject: ${original.subject}`);
        console.log(`   Your reply: ${body.slice(0, 100)}${body.length > 100 ? '...' : ''}`);
        console.log(`   From: ${config.email}`);

        // Check autonomy level for confirmation
        const settings = skill.getSettings();
        if (settings.autonomyLevel !== 'L3') {
          console.log('\n⚠️  Confirmation required (autonomy level: ' + settings.autonomyLevel + ')');
          
          const readline = await import('readline');
          const rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout,
          });

          const answer = await new Promise<string>((resolve) => {
            rl.question(`   Send this ${replyType.toLowerCase()}? (yes/no): `, resolve);
          });
          rl.close();

          if (answer.toLowerCase() !== 'yes' && answer.toLowerCase() !== 'y') {
            console.log('   Cancelled.');
            process.exit(0);
          }
        }

        // Set autonomy to L3 temporarily to allow sending
        skill.setAutonomyLevel('L3');

        const result = await handler.reply(uid, { body, replyAll, send: true });
        if (result.success) {
          console.log(`\n✅ ${result.message}`);
        } else {
          console.error('\n❌ Failed:', result.error);
          process.exit(1);
        }
        break;
      }

      case 'forward': {
        const uid = parseInt(positional[0] || '');
        const to = flags.to as string;
        const body = flags.body as string;

        if (!uid || !to) {
          console.error('Usage: email forward <uid> --to "recipient@example.com" [--body "optional note"]');
          process.exit(1);
        }

        if (accounts.length === 0) {
          console.error('No email accounts configured.');
          process.exit(1);
        }

        const config = accounts[0]!;
        const password = await credStorage.getPassword(config.id);
        if (!password) {
          console.error('No credentials found for account:', config.id);
          process.exit(1);
        }
        await skill.addAccount({ ...config, password } as AccountConfig & { password: string });

        // Import command handler for forward
        const { EmailCommandHandler } = await import('./skill/commands.js');
        const handler = new EmailCommandHandler(skill);

        // First, show what we're forwarding
        const original = await skill.read(uid);

        console.log(`\n📧 Forward message:`);
        console.log(`   Subject: ${original.subject}`);
        console.log(`   To: ${to}`);
        if (body) {
          console.log(`   Note: ${body.slice(0, 100)}${body.length > 100 ? '...' : ''}`);
        }
        console.log(`   From: ${config.email}`);

        // Check autonomy level for confirmation
        const settings = skill.getSettings();
        if (settings.autonomyLevel !== 'L3') {
          console.log('\n⚠️  Confirmation required (autonomy level: ' + settings.autonomyLevel + ')');
          
          const readline = await import('readline');
          const rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout,
          });

          const answer = await new Promise<string>((resolve) => {
            rl.question('   Forward this email? (yes/no): ', resolve);
          });
          rl.close();

          if (answer.toLowerCase() !== 'yes' && answer.toLowerCase() !== 'y') {
            console.log('   Cancelled.');
            process.exit(0);
          }
        }

        // Set autonomy to L3 temporarily to allow sending
        skill.setAutonomyLevel('L3');

        const result = await handler.forward(uid, to, { body, send: true });
        if (result.success) {
          console.log(`\n✅ ${result.message}`);
        } else {
          console.error('\n❌ Failed:', result.error);
          process.exit(1);
        }
        break;
      }

      case 'send': {
        // Parse recipients (comma-separated)
        const parseRecipients = (str: string | undefined): Address[] => {
          if (!str) return [];
          return str.split(',').map((addr) => addr.trim()).filter(Boolean).map((address) => ({ address }));
        };

        const to = parseRecipients(flags.to as string);
        const cc = parseRecipients(flags.cc as string);
        const bcc = parseRecipients(flags.bcc as string);
        const subject = (flags.subject as string) || '';
        const body = (flags.body as string) || '';

        if (to.length === 0) {
          console.error('Usage: email send --to <recipients> --subject <subject> --body <body> [--cc <cc>] [--bcc <bcc>]');
          console.error('  Recipients can be comma-separated: --to "a@b.com,c@d.com"');
          process.exit(1);
        }

        if (accounts.length === 0) {
          console.error('No email accounts configured.');
          process.exit(1);
        }

        const config = accounts[0]!;
        const password = await credStorage.getPassword(config.id);
        if (!password) {
          console.error('No credentials found for account:', config.id);
          process.exit(1);
        }
        await skill.addAccount({ ...config, password } as AccountConfig & { password: string });

        // Get current settings (includes autonomy level)
        const settings = skill.getSettings();
        const autonomyLevel = settings.autonomyLevel;

        // Build draft
        const draft: Draft = {
          to,
          cc,
          bcc,
          subject,
          bodyText: body,
          bodyHtml: undefined,
          attachments: [],
          inReplyTo: undefined,
          references: [],
        };

        // Log the email details
        console.log('\n📧 Email to send:');
        console.log(`   To: ${to.map((a) => a.address).join(', ')}`);
        if (cc.length > 0) console.log(`   Cc: ${cc.map((a) => a.address).join(', ')}`);
        if (bcc.length > 0) console.log(`   Bcc: ${bcc.map((a) => a.address).join(', ')}`);
        console.log(`   Subject: ${subject}`);
        console.log(`   Body: ${body.slice(0, 100)}${body.length > 100 ? '...' : ''}`);
        console.log(`   From: ${config.email}`);
        console.log(`   Autonomy: ${autonomyLevel}`);

        // L0, L1, L2 require confirmation; L3 is autonomous
        if (autonomyLevel !== 'L3') {
          console.log('\n⚠️  Confirmation required (autonomy level: ' + autonomyLevel + ')');
          console.log('   To auto-send, set autonomy to L3: email settings --autonomy L3');
          
          // For non-L3, we need stdin confirmation
          const readline = await import('readline');
          const rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout,
          });

          const answer = await new Promise<string>((resolve) => {
            rl.question('   Send this email? (yes/no): ', resolve);
          });
          rl.close();

          if (answer.toLowerCase() !== 'yes' && answer.toLowerCase() !== 'y') {
            console.log('   Cancelled.');
            process.exit(0);
          }
        }

        // Override skill autonomy temporarily for the send
        skill.setAutonomyLevel('L3');
        
        const result = await skill.send(draft);

        if (result.success) {
          console.log(`\n✅ Email sent successfully!`);
          if (result.messageId) {
            console.log(`   Message-ID: ${result.messageId}`);
          }
        } else {
          console.error(`\n❌ Failed to send email: ${result.error}`);
          process.exit(1);
        }
        break;
      }

      case 'accounts': {
        const subcommand = positional[0];

        if (subcommand === 'add') {
          const imapHost = flags['imap-host'] as string;
          const imapPort = parseInt(flags['imap-port'] as string) || 993;
          const smtpHost = flags['smtp-host'] as string || imapHost;
          const smtpPort = parseInt(flags['smtp-port'] as string) || 587;
          const email = flags.email as string;
          const password = flags.password as string;
          const name = (flags.name as string) || email;
          const provider = (flags.provider as string) || 'imap';

          if (!imapHost || !email || !password) {
            console.error(
              'Usage: email accounts add --imap-host <host> --email <email> --password <password> [--smtp-host <host>] [--name <name>] [--provider gmail|outlook|imap]'
            );
            process.exit(1);
          }

          const config: AccountConfig = {
            id: name.toLowerCase().replace(/[^a-z0-9]/g, '-'),
            name,
            email,
            provider: provider as 'gmail' | 'outlook' | 'icloud' | 'yahoo' | 'fastmail' | 'protonmail' | 'imap',
            authMethod: 'password',
            imap: {
              host: imapHost,
              port: imapPort,
              secure: true,
            },
            smtp: {
              host: smtpHost,
              port: smtpPort,
              secure: false,
            },
          };

          accountStorage.saveAccount(config);
          await credStorage.setPassword(config.id, password);
          console.log(`Added account: ${config.id}`);
        } else if (subcommand === 'remove') {
          const id = positional[1];
          if (!id) {
            console.error('Usage: email accounts remove <account-id>');
            process.exit(1);
          }
          accountStorage.removeAccount(id);
          await credStorage.deletePassword(id);
          console.log(`Removed account: ${id}`);
        } else {
          console.log('\nConfigured accounts:\n');
          if (accounts.length === 0) {
            console.log('  (none)');
          } else {
            for (const acc of accounts) {
              console.log(`  ${acc.id}: ${acc.name} (${acc.email})`);
            }
          }
        }
        break;
      }

      case 'settings': {
        if (flags.autonomy) {
          const level = flags.autonomy as AutonomyLevel;
          skill.setAutonomyLevel(level);
          console.log(`Autonomy level set to ${level}`);
        } else {
          const settings = skill.getSettings();
          console.log('\nCurrent settings:\n');
          console.log(JSON.stringify(settings, null, 2));
        }
        break;
      }

      case 'help':
      default:
        console.log(`
@clawdbot/email CLI

Commands:
  inbox       List inbox messages
              --limit 20

  read        Read a specific message
              email read <uid>

  search      Semantic search across emails
              email search "project deadlines"

  folders     List all email folders

  attachments List attachments for a message
              email attachments <uid>
              Shows filename, type, size, and part ID for each attachment.

  download    Download attachment(s) from a message
              email download <uid> [index] [--output path]
              Arguments:
                index     0-based attachment index (default: 0)
                          Use "all" to download all attachments
              Options:
                --output  File path or directory for download
                          If omitted, saves to current directory
              Examples:
                email download 123                  - Download first attachment
                email download 123 2                - Download third attachment
                email download 123 all              - Download all attachments
                email download 123 0 --output /tmp  - Save to specific directory

  archive     Archive a message
              email archive <uid>

  delete      Delete a message (move to trash)
              email delete <uid>

  move        Move message to folder
              email move <uid> <folder>

  star        Star/flag a message
              email star <uid>

  mark-read   Mark message as read
              email mark-read <uid>

  reply       Reply to a message
              email reply <uid> --body "your reply" [--all]
              Options:
                --body    Your reply message (required)
                --all     Reply to all recipients
              The original message is quoted below your reply.
              Sets In-Reply-To and References headers for proper threading.

  forward     Forward a message
              email forward <uid> --to "recipient@example.com" [--body "note"]
              Options:
                --to      Forward recipient (required)
                --body    Optional note to include above forwarded message
              Original message is quoted with sender/date/subject header.

  send        Send an email
              email send --to <recipients> --subject <subject> --body <body>
              Options:
                --to      Recipient(s), comma-separated for multiple
                --subject Email subject line
                --body    Email body text
                --cc      CC recipient(s), comma-separated (optional)
                --bcc     BCC recipient(s), comma-separated (optional)
              Example:
                email send --to "user@example.com" --subject "Hello" --body "Hi there!"
                email send --to "a@b.com,c@d.com" --cc "e@f.com" --subject "Team" --body "Meeting at 3"

  accounts    Manage email accounts
              email accounts                        - List accounts
              email accounts add --imap-host <host> --email <email> --password <pass>
                [--smtp-host <host>] [--name <name>] [--provider gmail|outlook|imap]
              email accounts remove <id>            - Remove account

  settings    View/update settings
              email settings                        - Show settings
              email settings --autonomy L1          - Set autonomy level

Autonomy Levels:
  L0 - Manual: All actions require confirmation
  L1 - Assisted: Read actions auto, writes need confirmation
  L2 - Supervised: Most actions auto, sends need confirmation
  L3 - Autonomous: Full automation (use with caution)

Environment:
  EMAIL_CONFIG_PATH  Path to config directory (default: ~/.clawdbot/email)
`);
        break;
    }
  } catch (err) {
    console.error('Error:', (err as Error).message);
    process.exit(1);
  }
}

main();
