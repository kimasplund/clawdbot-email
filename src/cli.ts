#!/usr/bin/env node
/**
 * CLI entry point for @clawdbot/email
 *
 * Usage:
 *   email inbox [--limit 20]
 *   email read <uid>
 *   email search "query"
 *   email folders
 *   email archive <uid>
 *   email delete <uid>
 *   email move <uid> <folder>
 *   email star <uid>
 *   email mark-read <uid>
 *   email accounts
 *   email settings [--autonomy L0|L1|L2|L3]
 */

import { EmailSkill } from './index.js';
import { AccountStorage } from './storage/accounts.js';
import { CredentialStorage } from './storage/credentials.js';
import type { AccountConfig, AutonomyLevel } from './types/index.js';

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
