#!/usr/bin/env node
/**
 * CLI entry point for @clawdbot/email
 * 
 * Optimized for agent (non-human) usage:
 * - JSON output by default
 * - No interactive prompts
 * - Structured error responses
 * - Machine-readable exit codes
 *
 * Exit codes:
 *   0 - Success
 *   1 - General error
 *   2 - Not found
 *   3 - Invalid input
 *   4 - Authentication error
 *   5 - Connection error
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
 *   email delete-many <uid1,uid2,uid3>
 *   email move <uid> <folder>
 *   email move-many <uid1,uid2,uid3> <folder>
 *   email star <uid>
 *   email mark-read <uid>
 *   email mark-read-many <uid1,uid2,uid3>
 *   email send --to <recipients> --subject <subject> [--body <body>] [--stdin]
 *   email reply <uid> --body <body>
 *   email forward <uid> --to <recipient> [--body <note>]
 *   email accounts
 *   email settings [--autonomy L0|L1|L2|L3]
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { EmailSkill } from './index.js';
import { AccountStorage } from './storage/accounts.js';
import { CredentialStorage } from './storage/credentials.js';
import type { AccountConfig, AutonomyLevel, Draft, Address } from './types/index.js';

// Exit codes
const EXIT_SUCCESS = 0;
const EXIT_ERROR = 1;
const EXIT_NOT_FOUND = 2;
const EXIT_INVALID_INPUT = 3;
const EXIT_AUTH_ERROR = 4;
const EXIT_CONNECTION_ERROR = 5;

// Error codes for structured responses
type ErrorCode =
  | 'GENERAL_ERROR'
  | 'NOT_FOUND'
  | 'INVALID_INPUT'
  | 'AUTH_ERROR'
  | 'CONNECTION_ERROR'
  | 'NO_ACCOUNTS'
  | 'NO_CREDENTIALS'
  | 'MISSING_ARGUMENT'
  | 'INVALID_UID'
  | 'SEND_FAILED'
  | 'UNKNOWN_COMMAND';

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

// Output JSON response and exit
function output<T>(response: Response<T>, exitCode: number = EXIT_SUCCESS): never {
  console.log(JSON.stringify(response));
  process.exit(exitCode);
}

function success<T>(data: T): never {
  output({ success: true, data }, EXIT_SUCCESS);
}

function error(message: string, code: ErrorCode, exitCode: number = EXIT_ERROR): never {
  output({ success: false, error: message, code }, exitCode);
}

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

// Read stdin if available
async function readStdin(): Promise<string | null> {
  if (process.stdin.isTTY) {
    return null;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8').trim() || null;
}

// Parse comma-separated UIDs
function parseUids(input: string): number[] {
  return input.split(',').map((s) => {
    const uid = parseInt(s.trim(), 10);
    if (isNaN(uid) || uid <= 0) {
      error(`Invalid UID: ${s}`, 'INVALID_UID', EXIT_INVALID_INPUT);
    }
    return uid;
  });
}

// Parse recipients (comma-separated)
function parseRecipients(str: string | undefined): Address[] {
  if (!str) return [];
  return str
    .split(',')
    .map((addr) => addr.trim())
    .filter(Boolean)
    .map((address) => ({ address }));
}

// Initialize skill with first account
async function initSkill(
  skill: EmailSkill,
  accountStorage: AccountStorage,
  credStorage: CredentialStorage
): Promise<void> {
  const accounts = accountStorage.getAccounts();
  if (accounts.length === 0) {
    error('No email accounts configured. Use: email accounts add', 'NO_ACCOUNTS', EXIT_ERROR);
  }

  const config = accounts[0]!;
  const password = await credStorage.getPassword(config.id);
  if (!password) {
    error(`No credentials found for account: ${config.id}`, 'NO_CREDENTIALS', EXIT_AUTH_ERROR);
  }

  try {
    await skill.addAccount({ ...config, password } as AccountConfig & { password: string });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Connection failed';
    if (message.includes('auth') || message.includes('credential') || message.includes('password')) {
      error(message, 'AUTH_ERROR', EXIT_AUTH_ERROR);
    }
    error(message, 'CONNECTION_ERROR', EXIT_CONNECTION_ERROR);
  }
}

async function main() {
  const configPath = process.env.EMAIL_CONFIG_PATH || '~/.clawdbot/email';
  const basePath = configPath.replace('~', process.env.HOME || '');

  const accountStorage = new AccountStorage(`${basePath}/storage.json`);
  const credStorage = new CredentialStorage();

  const skill = new EmailSkill();
  const flags = parseFlags(args);
  const positional = getPositional(args);

  try {
    switch (command) {
      case 'inbox': {
        await initSkill(skill, accountStorage, credStorage);
        const limit = parseInt(flags.limit as string) || 20;
        const folder = (flags.folder as string) || 'INBOX';
        const messages = await skill.inbox({ limit, folder });

        success({
          folder,
          count: messages.length,
          messages: messages.map((msg) => ({
            uid: msg.uid,
            date: msg.date,
            from: msg.from,
            subject: msg.subject,
            flags: msg.flags,
          })),
        });
        break;
      }

      case 'read': {
        const uid = parseInt(positional[0] || '');
        if (!uid) {
          error('Usage: email read <uid>', 'MISSING_ARGUMENT', EXIT_INVALID_INPUT);
        }

        await initSkill(skill, accountStorage, credStorage);
        const message = await skill.read(uid);

        success({
          uid: message.uid,
          messageId: message.messageId,
          date: message.date,
          from: message.from,
          to: message.to,
          cc: message.cc,
          subject: message.subject,
          flags: message.flags,
          bodyText: message.bodyText,
          bodyHtml: message.bodyHtml,
          attachments: message.attachments.map((a) => ({
            filename: a.filename,
            contentType: a.contentType,
            size: a.size,
          })),
        });
        break;
      }

      case 'search': {
        const query = positional[0] || (flags.query as string);
        if (!query) {
          error('Usage: email search <query>', 'MISSING_ARGUMENT', EXIT_INVALID_INPUT);
        }

        await initSkill(skill, accountStorage, credStorage);
        const limit = parseInt(flags.limit as string) || 10;
        const results = await skill.search(query, { limit });

        success({
          query,
          count: results.length,
          results: results.map((r) => ({
            uid: r.uid,
            subject: r.subject,
            score: r.score,
          })),
        });
        break;
      }

      case 'folders': {
        await initSkill(skill, accountStorage, credStorage);
        const folders = await skill.folders();

        success({
          count: folders.length,
          folders: folders.map((f) => ({
            name: f.name,
            path: f.path,
            specialUse: f.specialUse,
            exists: f.exists,
            unseen: f.unseen,
          })),
        });
        break;
      }

      case 'archive': {
        const uid = parseInt(positional[0] || '');
        if (!uid) {
          error('Usage: email archive <uid>', 'MISSING_ARGUMENT', EXIT_INVALID_INPUT);
        }

        await initSkill(skill, accountStorage, credStorage);
        await skill.archive(uid);

        success({ uid, action: 'archived' });
        break;
      }

      case 'delete': {
        const uid = parseInt(positional[0] || '');
        if (!uid) {
          error('Usage: email delete <uid>', 'MISSING_ARGUMENT', EXIT_INVALID_INPUT);
        }

        await initSkill(skill, accountStorage, credStorage);
        await skill.delete(uid);

        success({ uid, action: 'deleted' });
        break;
      }

      case 'delete-many': {
        const uidArg = positional[0];
        if (!uidArg) {
          error('Usage: email delete-many <uid1,uid2,uid3>', 'MISSING_ARGUMENT', EXIT_INVALID_INPUT);
        }

        const uids = parseUids(uidArg);
        await initSkill(skill, accountStorage, credStorage);

        const results: { uid: number; success: boolean; error?: string }[] = [];
        for (const uid of uids) {
          try {
            await skill.delete(uid);
            results.push({ uid, success: true });
          } catch (err) {
            results.push({ uid, success: false, error: err instanceof Error ? err.message : 'Unknown error' });
          }
        }

        success({ action: 'delete-many', results, total: uids.length, succeeded: results.filter((r) => r.success).length });
        break;
      }

      case 'move': {
        const uid = parseInt(positional[0] || '');
        const targetFolder = positional[1];
        if (!uid || !targetFolder) {
          error('Usage: email move <uid> <folder>', 'MISSING_ARGUMENT', EXIT_INVALID_INPUT);
        }

        await initSkill(skill, accountStorage, credStorage);
        await skill.move(uid, targetFolder);

        success({ uid, action: 'moved', folder: targetFolder });
        break;
      }

      case 'move-many': {
        const uidArg = positional[0];
        const targetFolder = positional[1];
        if (!uidArg || !targetFolder) {
          error('Usage: email move-many <uid1,uid2,uid3> <folder>', 'MISSING_ARGUMENT', EXIT_INVALID_INPUT);
        }

        const uids = parseUids(uidArg);
        await initSkill(skill, accountStorage, credStorage);

        const results: { uid: number; success: boolean; error?: string }[] = [];
        for (const uid of uids) {
          try {
            await skill.move(uid, targetFolder);
            results.push({ uid, success: true });
          } catch (err) {
            results.push({ uid, success: false, error: err instanceof Error ? err.message : 'Unknown error' });
          }
        }

        success({ action: 'move-many', folder: targetFolder, results, total: uids.length, succeeded: results.filter((r) => r.success).length });
        break;
      }

      case 'star': {
        const uid = parseInt(positional[0] || '');
        if (!uid) {
          error('Usage: email star <uid>', 'MISSING_ARGUMENT', EXIT_INVALID_INPUT);
        }

        await initSkill(skill, accountStorage, credStorage);
        const unstar = flags.unstar === true;
        await skill.star(uid, !unstar);

        success({ uid, action: unstar ? 'unstarred' : 'starred' });
        break;
      }

      case 'mark-read': {
        const uid = parseInt(positional[0] || '');
        if (!uid) {
          error('Usage: email mark-read <uid>', 'MISSING_ARGUMENT', EXIT_INVALID_INPUT);
        }

        await initSkill(skill, accountStorage, credStorage);
        const unread = flags.unread === true;
        await skill.markRead(uid, !unread);

        success({ uid, action: unread ? 'marked-unread' : 'marked-read' });
        break;
      }

      case 'mark-read-many': {
        const uidArg = positional[0];
        if (!uidArg) {
          error('Usage: email mark-read-many <uid1,uid2,uid3>', 'MISSING_ARGUMENT', EXIT_INVALID_INPUT);
        }

        const uids = parseUids(uidArg);
        const unread = flags.unread === true;
        await initSkill(skill, accountStorage, credStorage);

        const results: { uid: number; success: boolean; error?: string }[] = [];
        for (const uid of uids) {
          try {
            await skill.markRead(uid, !unread);
            results.push({ uid, success: true });
          } catch (err) {
            results.push({ uid, success: false, error: err instanceof Error ? err.message : 'Unknown error' });
          }
        }

        success({ action: unread ? 'mark-unread-many' : 'mark-read-many', results, total: uids.length, succeeded: results.filter((r) => r.success).length });
        break;
      }

      case 'attachments': {
        const uid = parseInt(positional[0] || '');
        if (!uid) {
          error('Usage: email attachments <uid>', 'MISSING_ARGUMENT', EXIT_INVALID_INPUT);
        }

        await initSkill(skill, accountStorage, credStorage);
        const attachments = await skill.listAttachments(uid);

        success({
          uid,
          count: attachments.length,
          attachments: attachments.map((att, index) => ({
            index,
            partId: att.partId,
            filename: att.filename,
            contentType: att.contentType,
            size: att.size,
          })),
        });
        break;
      }

      case 'download': {
        const uid = parseInt(positional[0] || '');
        const indexArg = positional[1];
        const outputPath = flags.output as string;

        if (!uid) {
          error('Usage: email download <uid> [index] [--output path]', 'MISSING_ARGUMENT', EXIT_INVALID_INPUT);
        }

        await initSkill(skill, accountStorage, credStorage);

        const attachments = await skill.listAttachments(uid);
        if (attachments.length === 0) {
          error('No attachments found for this message', 'NOT_FOUND', EXIT_NOT_FOUND);
        }

        let indicesToDownload: number[];
        if (indexArg === 'all') {
          indicesToDownload = attachments.map((_, i) => i);
        } else {
          const index = indexArg !== undefined ? parseInt(indexArg) : 0;
          if (isNaN(index) || index < 0 || index >= attachments.length) {
            error(`Invalid index. Available indices: 0-${attachments.length - 1}`, 'INVALID_INPUT', EXIT_INVALID_INPUT);
          }
          indicesToDownload = [index];
        }

        const downloaded: { index: number; filename: string; path: string; size: number }[] = [];

        for (const index of indicesToDownload) {
          const att = attachments[index]!;
          const { filename, content } = await skill.downloadAttachment(uid, att.partId);

          let destPath: string;
          if (outputPath) {
            if (indicesToDownload.length === 1 && !outputPath.endsWith('/')) {
              destPath = outputPath;
            } else {
              destPath = path.join(outputPath, filename);
            }
          } else {
            destPath = filename;
          }

          const dir = path.dirname(destPath);
          if (dir !== '.') {
            await fs.mkdir(dir, { recursive: true });
          }

          await fs.writeFile(destPath, content);
          downloaded.push({ index, filename, path: destPath, size: content.length });
        }

        success({ uid, downloaded });
        break;
      }

      case 'reply': {
        const uid = parseInt(positional[0] || '');
        if (!uid) {
          error('Usage: email reply <uid> --body "message" [--all]', 'MISSING_ARGUMENT', EXIT_INVALID_INPUT);
        }

        let body = flags.body as string;
        if (!body && flags.stdin) {
          body = (await readStdin()) || '';
        }
        if (!body) {
          error('Reply body is required. Use --body or --stdin', 'MISSING_ARGUMENT', EXIT_INVALID_INPUT);
        }

        await initSkill(skill, accountStorage, credStorage);

        const { EmailCommandHandler } = await import('./skill/commands.js');
        const handler = new EmailCommandHandler(skill);

        // Force L3 autonomy for agent usage (no confirmation)
        skill.setAutonomyLevel('L3');

        const replyAll = !!flags.all;
        const result = await handler.reply(uid, { body, replyAll, send: true });

        if (result.success) {
          success({
            uid,
            action: replyAll ? 'reply-all' : 'reply',
            messageId: (result.data as { messageId?: string })?.messageId,
          });
        } else {
          error(result.error || 'Failed to send reply', 'SEND_FAILED', EXIT_ERROR);
        }
        break;
      }

      case 'forward': {
        const uid = parseInt(positional[0] || '');
        const to = flags.to as string;

        if (!uid || !to) {
          error('Usage: email forward <uid> --to "recipient@example.com" [--body "note"]', 'MISSING_ARGUMENT', EXIT_INVALID_INPUT);
        }

        let body = flags.body as string;
        if (!body && flags.stdin) {
          body = (await readStdin()) || '';
        }

        await initSkill(skill, accountStorage, credStorage);

        const { EmailCommandHandler } = await import('./skill/commands.js');
        const handler = new EmailCommandHandler(skill);

        skill.setAutonomyLevel('L3');

        const result = await handler.forward(uid, to, { body, send: true });

        if (result.success) {
          success({
            uid,
            action: 'forward',
            to,
            messageId: (result.data as { messageId?: string })?.messageId,
          });
        } else {
          error(result.error || 'Failed to forward email', 'SEND_FAILED', EXIT_ERROR);
        }
        break;
      }

      case 'send': {
        const to = parseRecipients(flags.to as string);
        const cc = parseRecipients(flags.cc as string);
        const bcc = parseRecipients(flags.bcc as string);
        const subject = (flags.subject as string) || '';

        if (to.length === 0) {
          error('Usage: email send --to <recipients> --subject <subject> [--body <body>] [--stdin]', 'MISSING_ARGUMENT', EXIT_INVALID_INPUT);
        }

        let body = flags.body as string;
        if (!body && flags.stdin) {
          body = (await readStdin()) || '';
        }
        body = body || '';

        await initSkill(skill, accountStorage, credStorage);

        // Force L3 autonomy for agent usage
        skill.setAutonomyLevel('L3');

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

        const result = await skill.send(draft);

        if (result.success) {
          success({
            action: 'send',
            to: to.map((a) => a.address),
            subject,
            messageId: result.messageId,
          });
        } else {
          error(result.error || 'Failed to send email', 'SEND_FAILED', EXIT_ERROR);
        }
        break;
      }

      case 'accounts': {
        const subcommand = positional[0];
        const accounts = accountStorage.getAccounts();

        if (subcommand === 'add') {
          const imapHost = flags['imap-host'] as string;
          const imapPort = parseInt(flags['imap-port'] as string) || 993;
          const smtpHost = (flags['smtp-host'] as string) || imapHost;
          const smtpPort = parseInt(flags['smtp-port'] as string) || 587;
          const email = flags.email as string;
          const password = flags.password as string;
          const name = (flags.name as string) || email;
          const provider = (flags.provider as string) || 'imap';

          if (!imapHost || !email || !password) {
            error(
              'Usage: email accounts add --imap-host <host> --email <email> --password <password>',
              'MISSING_ARGUMENT',
              EXIT_INVALID_INPUT
            );
          }

          const config: AccountConfig = {
            id: name.toLowerCase().replace(/[^a-z0-9]/g, '-'),
            name,
            email,
            provider: provider as 'gmail' | 'outlook' | 'icloud' | 'yahoo' | 'fastmail' | 'protonmail' | 'imap',
            authMethod: 'password',
            imap: { host: imapHost, port: imapPort, secure: true },
            smtp: { host: smtpHost, port: smtpPort, secure: false },
          };

          accountStorage.saveAccount(config);
          await credStorage.setPassword(config.id, password);

          success({ action: 'add', account: { id: config.id, name: config.name, email: config.email } });
        } else if (subcommand === 'remove') {
          const id = positional[1];
          if (!id) {
            error('Usage: email accounts remove <account-id>', 'MISSING_ARGUMENT', EXIT_INVALID_INPUT);
          }
          accountStorage.removeAccount(id);
          await credStorage.deletePassword(id);

          success({ action: 'remove', accountId: id });
        } else {
          success({
            count: accounts.length,
            accounts: accounts.map((acc) => ({
              id: acc.id,
              name: acc.name,
              email: acc.email,
              provider: acc.provider,
            })),
          });
        }
        break;
      }

      case 'settings': {
        if (flags.autonomy) {
          const level = flags.autonomy as AutonomyLevel;
          if (!['L0', 'L1', 'L2', 'L3'].includes(level)) {
            error('Invalid autonomy level. Use: L0, L1, L2, or L3', 'INVALID_INPUT', EXIT_INVALID_INPUT);
          }
          skill.setAutonomyLevel(level);
          success({ action: 'set-autonomy', level });
        } else {
          const settings = skill.getSettings();
          success({ settings });
        }
        break;
      }

      case 'help':
        success({
          version: '0.1.0',
          commands: [
            { name: 'inbox', args: '[--limit N] [--folder NAME]', description: 'List inbox messages' },
            { name: 'read', args: '<uid>', description: 'Read a specific message' },
            { name: 'search', args: '<query> [--limit N]', description: 'Semantic search' },
            { name: 'folders', args: '', description: 'List all folders' },
            { name: 'attachments', args: '<uid>', description: 'List attachments' },
            { name: 'download', args: '<uid> [index|all] [--output path]', description: 'Download attachment(s)' },
            { name: 'archive', args: '<uid>', description: 'Archive message' },
            { name: 'delete', args: '<uid>', description: 'Delete message' },
            { name: 'delete-many', args: '<uid1,uid2,...>', description: 'Delete multiple messages' },
            { name: 'move', args: '<uid> <folder>', description: 'Move message to folder' },
            { name: 'move-many', args: '<uid1,uid2,...> <folder>', description: 'Move multiple messages' },
            { name: 'star', args: '<uid> [--unstar]', description: 'Star/unstar message' },
            { name: 'mark-read', args: '<uid> [--unread]', description: 'Mark message read/unread' },
            { name: 'mark-read-many', args: '<uid1,uid2,...> [--unread]', description: 'Mark multiple messages read/unread' },
            { name: 'send', args: '--to <addr> --subject <subj> [--body <body>] [--stdin] [--cc <cc>] [--bcc <bcc>]', description: 'Send email' },
            { name: 'reply', args: '<uid> --body <body> [--all] [--stdin]', description: 'Reply to message' },
            { name: 'forward', args: '<uid> --to <addr> [--body <note>] [--stdin]', description: 'Forward message' },
            { name: 'accounts', args: '[add|remove]', description: 'Manage accounts' },
            { name: 'settings', args: '[--autonomy L0|L1|L2|L3]', description: 'View/update settings' },
          ],
          exitCodes: {
            0: 'Success',
            1: 'General error',
            2: 'Not found',
            3: 'Invalid input',
            4: 'Authentication error',
            5: 'Connection error',
          },
        });
        break;

      default:
        if (!command) {
          error('No command specified. Use: email help', 'MISSING_ARGUMENT', EXIT_INVALID_INPUT);
        }
        error(`Unknown command: ${command}. Use: email help`, 'UNKNOWN_COMMAND', EXIT_INVALID_INPUT);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';

    // Try to categorize the error
    if (message.includes('not found') || message.includes('No such') || message.includes('does not exist')) {
      error(message, 'NOT_FOUND', EXIT_NOT_FOUND);
    } else if (message.includes('auth') || message.includes('credential') || message.includes('password') || message.includes('login')) {
      error(message, 'AUTH_ERROR', EXIT_AUTH_ERROR);
    } else if (message.includes('connect') || message.includes('ECONNREFUSED') || message.includes('timeout') || message.includes('network')) {
      error(message, 'CONNECTION_ERROR', EXIT_CONNECTION_ERROR);
    } else {
      error(message, 'GENERAL_ERROR', EXIT_ERROR);
    }
  }
}

main();
