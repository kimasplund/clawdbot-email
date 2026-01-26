import { EmailSkill } from '../index.js';
import { EmailSummarizer, type ThreadSummary } from '../services/summarizer.js';
import { EmailTriager } from '../services/triager.js';
import { EmailComposer, type ComposerDraft } from '../services/composer.js';
import type {
  Message,
  Folder,
  Draft,
  TriageSuggestion,
  Summary,
  SearchResult,
} from '../index.js';

/**
 * Clawdbot Email Skill Command Handler
 *
 * Maps natural language commands to email operations.
 * Supports graduated autonomy levels (L0-L3).
 */
export class EmailCommandHandler {
  private skill: EmailSkill;
  private summarizer: EmailSummarizer;
  private triager: EmailTriager;
  private composer: EmailComposer;

  constructor(skill: EmailSkill) {
    this.skill = skill;
    this.summarizer = new EmailSummarizer();
    this.triager = new EmailTriager();
    this.composer = new EmailComposer();
  }

  // ============================================================================
  // Reading Commands
  // ============================================================================

  /**
   * /email inbox - Show recent messages
   */
  async inbox(options: {
    limit?: number;
    unreadOnly?: boolean;
    folder?: string;
  } = {}): Promise<CommandResult<InboxResult>> {
    const messages = await this.skill.inbox({
      folder: options.folder || 'INBOX',
      limit: options.limit || 10,
      seen: options.unreadOnly === true ? false : undefined,
    });

    // Generate brief summaries for each message
    const items: InboxItem[] = [];
    for (const msg of messages) {
      items.push({
        uid: msg.uid,
        from: this.formatSender(msg.from),
        subject: msg.subject,
        date: msg.date,
        isRead: msg.flags.seen,
        isStarred: msg.flags.flagged,
        preview: '', // Would need full message for preview
      });
    }

    return {
      success: true,
      data: {
        messages: items,
        folder: options.folder || 'INBOX',
        totalCount: messages.length,
      },
      message: `Found ${messages.length} messages in ${options.folder || 'INBOX'}`,
    };
  }

  /**
   * /email read <uid> - Read a specific message
   */
  async read(uid: number): Promise<CommandResult<ReadResult>> {
    const message = await this.skill.read(uid);
    const summary = await this.summarizer.summarizeEmail(message);

    return {
      success: true,
      data: {
        message,
        summary,
      },
      message: `Message from ${this.formatSender(message.from)}: "${message.subject}"`,
    };
  }

  /**
   * /email search <query> - Semantic search
   */
  async search(
    query: string,
    options: { limit?: number } = {}
  ): Promise<CommandResult<SearchResultData>> {
    const results = await this.skill.search(query, { limit: options.limit || 10 });

    return {
      success: true,
      data: {
        query,
        results,
        count: results.length,
      },
      message: `Found ${results.length} messages matching "${query}"`,
    };
  }

  /**
   * /email folders - List all folders
   */
  async folders(): Promise<CommandResult<FoldersResult>> {
    const folders = await this.skill.folders();

    return {
      success: true,
      data: { folders },
      message: `Found ${folders.length} folders`,
    };
  }

  /**
   * /email thread <uid> - Get thread conversation
   */
  async thread(uid: number): Promise<CommandResult<ThreadResult>> {
    // For now, just get the single message
    // A full implementation would trace the thread via References header
    const message = await this.skill.read(uid);
    const summary = await this.summarizer.summarizeThread([message]);

    return {
      success: true,
      data: {
        messages: [message],
        summary,
      },
      message: `Thread with ${1} message(s)`,
    };
  }

  // ============================================================================
  // Triage Commands
  // ============================================================================

  /**
   * /email triage - Smart triage of inbox
   */
  async triage(options: {
    limit?: number;
    autoApply?: boolean;
  } = {}): Promise<CommandResult<TriageResultData>> {
    const messages = await this.skill.inbox({ limit: options.limit || 20 });
    const suggestions = await this.triager.triageBatch(messages);

    // Sort by priority (highest first)
    suggestions.sort((a, b) => b.priority - a.priority);

    // Group by suggested action
    const grouped: Record<string, TriageSuggestion[]> = {
      reply: [],
      read: [],
      archive: [],
      snooze: [],
      delete: [],
    };

    for (const suggestion of suggestions) {
      if (grouped[suggestion.suggestedAction]) {
        grouped[suggestion.suggestedAction].push(suggestion);
      }
    }

    return {
      success: true,
      data: {
        suggestions,
        grouped,
        total: suggestions.length,
      },
      message: `Triaged ${suggestions.length} messages. ${grouped.reply.length} need reply, ${grouped.read.length} to read, ${grouped.archive.length} to archive.`,
    };
  }

  /**
   * /email priority - Show priority inbox
   */
  async priority(options: { limit?: number } = {}): Promise<CommandResult<PriorityResult>> {
    const messages = await this.skill.inbox({ limit: options.limit || 50 });
    const suggestions = await this.triager.triageBatch(messages);

    // Filter to high priority only
    const highPriority = suggestions
      .filter((s) => s.priority >= 70)
      .sort((a, b) => b.priority - a.priority);

    return {
      success: true,
      data: {
        suggestions: highPriority,
        count: highPriority.length,
      },
      message: `${highPriority.length} high-priority messages need attention`,
    };
  }

  // ============================================================================
  // Composition Commands
  // ============================================================================

  /**
   * /email compose - Start composing a new email
   */
  async compose(options: {
    to?: string;
    subject?: string;
    body?: string;
  } = {}): Promise<CommandResult<ComposeResult>> {
    const accountId = this.skill.getContext().accountId || '';

    const draft: ComposerDraft = {
      accountId,
      to: options.to ? [{ address: options.to }] : [],
      cc: [],
      bcc: [],
      subject: options.subject || '',
      bodyText: options.body || '',
      attachments: [],
      references: [],
    };

    return {
      success: true,
      data: { draft, status: 'editing' },
      message: 'Composing new email. Provide recipients, subject, and body.',
    };
  }

  /**
   * /email reply <uid> - Reply to a message
   *
   * If body is provided and send is true, sends immediately.
   * Otherwise creates a draft for editing.
   */
  async reply(
    uid: number,
    options: { replyAll?: boolean; body?: string; send?: boolean } = {}
  ): Promise<CommandResult<ReplyResult | SendResult>> {
    const original = await this.skill.read(uid);
    const draft = await this.composer.createReply(original, {
      replyAll: options.replyAll,
      includeQuote: true,
    });

    if (options.body) {
      draft.bodyText = options.body + '\n' + (draft.bodyText || '');
    }

    // If send flag is set and body provided, send immediately
    if (options.send && options.body) {
      const validation = await this.composer.validateDraft(draft);
      if (!validation.valid) {
        return {
          success: false,
          error: `Draft has issues: ${validation.issues.map((i) => i.message).join(', ')}`,
          data: { validation },
        };
      }

      // Convert ComposerDraft to Draft for sending
      const sendDraft = {
        to: draft.to,
        cc: draft.cc,
        bcc: draft.bcc,
        subject: draft.subject,
        bodyText: draft.bodyText,
        bodyHtml: draft.bodyHtml,
        attachments: draft.attachments,
        inReplyTo: draft.inReplyTo,
        references: draft.references,
      };

      const result = await this.skill.send(sendDraft);
      const replyType = options.replyAll ? 'Reply-all' : 'Reply';

      return {
        success: result.success,
        data: result,
        message: result.success
          ? `${replyType} sent to ${this.formatSender(original.from)} (ID: ${result.messageId})`
          : `Failed to send: ${result.error}`,
      };
    }

    return {
      success: true,
      data: {
        draft,
        originalMessage: original,
        status: 'editing',
      },
      message: `Replying to ${this.formatSender(original.from)}: "${original.subject}"`,
    };
  }

  /**
   * /email forward <uid> <to> - Forward a message
   *
   * If send flag is set, sends immediately with optional note.
   * Otherwise creates a draft for editing.
   */
  async forward(
    uid: number,
    to: string,
    options: { body?: string; send?: boolean } = {}
  ): Promise<CommandResult<ForwardResult | SendResult>> {
    const original = await this.skill.read(uid);
    const draft = await this.composer.createForward(original, [{ address: to }]);

    if (options.body) {
      draft.bodyText = options.body + '\n\n' + (draft.bodyText || '');
    }

    // If send flag is set, send immediately
    if (options.send) {
      const validation = await this.composer.validateDraft(draft);
      if (!validation.valid) {
        return {
          success: false,
          error: `Draft has issues: ${validation.issues.map((i) => i.message).join(', ')}`,
          data: { validation },
        };
      }

      // Convert ComposerDraft to Draft for sending
      const sendDraft = {
        to: draft.to,
        cc: draft.cc,
        bcc: draft.bcc,
        subject: draft.subject,
        bodyText: draft.bodyText,
        bodyHtml: draft.bodyHtml,
        attachments: draft.attachments,
        inReplyTo: draft.inReplyTo,
        references: draft.references,
      };

      const result = await this.skill.send(sendDraft);

      return {
        success: result.success,
        data: result,
        message: result.success
          ? `Forwarded "${original.subject}" to ${to} (ID: ${result.messageId})`
          : `Failed to forward: ${result.error}`,
      };
    }

    return {
      success: true,
      data: {
        draft,
        originalMessage: original,
        status: 'editing',
      },
      message: `Forwarding "${original.subject}" to ${to}`,
    };
  }

  /**
   * /email suggest-reply <uid> <intent> - Get AI-suggested reply
   */
  async suggestReply(
    uid: number,
    intent: 'acknowledge' | 'accept' | 'decline' | 'request-info' | 'schedule'
  ): Promise<CommandResult<SuggestReplyResult>> {
    const original = await this.skill.read(uid);
    const suggestion = await this.composer.suggestReply(original, intent);
    const draft = await this.composer.createReply(original);
    draft.bodyText = suggestion + (draft.bodyText || '');

    return {
      success: true,
      data: {
        draft,
        suggestion,
        intent,
      },
      message: `Generated ${intent} reply suggestion`,
    };
  }

  /**
   * /email send - Send the current draft (requires confirmation at L0-L1)
   */
  async send(draft: Draft): Promise<CommandResult<SendResult>> {
    const settings = this.skill.getSettings();

    if (settings.autonomyLevel === 'L0') {
      return {
        success: false,
        error: 'Sending requires confirmation. Set autonomy level to L1+ or explicitly confirm.',
        data: { requiresConfirmation: true, draft },
      };
    }

    const validation = await this.composer.validateDraft({
      accountId: this.skill.getContext().accountId || '',
      ...draft,
    });

    if (!validation.valid) {
      return {
        success: false,
        error: `Draft has issues: ${validation.issues.map((i) => i.message).join(', ')}`,
        data: { validation },
      };
    }

    const result = await this.skill.send(draft);

    return {
      success: result.success,
      data: result,
      message: result.success
        ? `Email sent successfully (ID: ${result.messageId})`
        : `Failed to send: ${result.error}`,
    };
  }

  // ============================================================================
  // Organization Commands
  // ============================================================================

  /**
   * /email archive <uid> - Archive a message
   */
  async archive(uid: number): Promise<CommandResult<void>> {
    await this.skill.archive(uid);
    return {
      success: true,
      message: `Message ${uid} archived`,
    };
  }

  /**
   * /email delete <uid> - Delete a message
   */
  async delete(uid: number): Promise<CommandResult<void>> {
    await this.skill.delete(uid);
    return {
      success: true,
      message: `Message ${uid} moved to trash`,
    };
  }

  /**
   * /email move <uid> <folder> - Move message to folder
   */
  async move(uid: number, folder: string): Promise<CommandResult<void>> {
    await this.skill.move(uid, folder);
    return {
      success: true,
      message: `Message ${uid} moved to ${folder}`,
    };
  }

  /**
   * /email star <uid> - Star/flag a message
   */
  async star(uid: number, starred: boolean = true): Promise<CommandResult<void>> {
    await this.skill.star(uid, starred);
    return {
      success: true,
      message: starred ? `Message ${uid} starred` : `Message ${uid} unstarred`,
    };
  }

  /**
   * /email mark-read <uid> - Mark as read
   */
  async markRead(uid: number, read: boolean = true): Promise<CommandResult<void>> {
    await this.skill.markRead(uid, read);
    return {
      success: true,
      message: read ? `Message ${uid} marked as read` : `Message ${uid} marked as unread`,
    };
  }

  // ============================================================================
  // Settings Commands
  // ============================================================================

  /**
   * /email settings - Get current settings
   */
  getSettings(): CommandResult<SettingsResult> {
    const settings = this.skill.getSettings();
    const context = this.skill.getContext();
    const accounts = this.skill.listAccounts();

    return {
      success: true,
      data: {
        settings,
        activeAccount: context.accountId,
        activeFolder: context.folder,
        accounts,
      },
    };
  }

  /**
   * /email autonomy <level> - Set autonomy level
   */
  setAutonomy(level: 'L0' | 'L1' | 'L2' | 'L3'): CommandResult<void> {
    this.skill.setAutonomyLevel(level);
    return {
      success: true,
      message: `Autonomy level set to ${level}`,
    };
  }

  /**
   * /email switch <account> - Switch active account
   */
  switchAccount(accountId: string): CommandResult<void> {
    try {
      this.skill.switchAccount(accountId);
      return {
        success: true,
        message: `Switched to account ${accountId}`,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  /**
   * /email folder <path> - Switch active folder
   */
  switchFolder(folder: string): CommandResult<void> {
    this.skill.setFolder(folder);
    return {
      success: true,
      message: `Switched to folder ${folder}`,
    };
  }

  // ============================================================================
  // Private Helpers
  // ============================================================================

  private formatSender(from: Array<{ name?: string; address: string }>): string {
    const sender = from[0];
    if (!sender) return 'Unknown';
    return sender.name || sender.address;
  }
}

// ============================================================================
// Result Types
// ============================================================================

export interface CommandResult<T = void> {
  success: boolean;
  data?: T;
  message?: string;
  error?: string;
}

export interface InboxItem {
  uid: number;
  from: string;
  subject: string;
  date: Date;
  isRead: boolean;
  isStarred: boolean;
  preview: string;
}

export interface InboxResult {
  messages: InboxItem[];
  folder: string;
  totalCount: number;
}

export interface ReadResult {
  message: Message;
  summary: Summary;
}

export interface SearchResultData {
  query: string;
  results: SearchResult[];
  count: number;
}

export interface FoldersResult {
  folders: Folder[];
}

export interface ThreadResult {
  messages: Message[];
  summary: ThreadSummary;
}

export interface TriageResultData {
  suggestions: TriageSuggestion[];
  grouped: Record<string, TriageSuggestion[]>;
  total: number;
}

export interface PriorityResult {
  suggestions: TriageSuggestion[];
  count: number;
}

export interface ComposeResult {
  draft: ComposerDraft;
  status: 'editing' | 'ready';
}

export interface ReplyResult {
  draft: ComposerDraft;
  originalMessage: Message;
  status: 'editing' | 'ready';
}

export interface ForwardResult {
  draft: ComposerDraft;
  originalMessage: Message;
  status: 'editing' | 'ready';
}

export interface SuggestReplyResult {
  draft: ComposerDraft;
  suggestion: string;
  intent: string;
}

export interface SendResult {
  success?: boolean;
  messageId?: string;
  error?: string;
  requiresConfirmation?: boolean;
  draft?: Draft;
  validation?: { valid: boolean; issues: Array<{ message: string }> };
}

export interface SettingsResult {
  settings: ReturnType<EmailSkill['getSettings']>;
  activeAccount: string | undefined;
  activeFolder: string;
  accounts: string[];
}
