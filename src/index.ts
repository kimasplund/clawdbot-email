/**
 * @clawdbot/email - AI-powered IMAP email client skill
 *
 * Manages email through natural conversation with semantic search,
 * intelligent triage, and graduated autonomy.
 */

// Types
export * from './types/index.js';

// Providers
export { BaseProvider, createProvider } from './providers/base.js';
export type { EmailProvider } from './providers/base.js';
export { ImapProvider } from './providers/imap.js';

// Services
export {
  EmailIndexer,
  type SearchResult,
  type IndexStats,
} from './services/indexer.js';
export {
  EmailSummarizer,
  type ThreadSummary,
} from './services/summarizer.js';
export {
  EmailTriager,
  type TriageRule,
} from './services/triager.js';
export {
  EmailComposer,
  type ComposerDraft,
  type ReplyOptions,
  type ReplyIntent,
  type EmailTone,
  type EmailTemplate,
  type DraftValidation,
  type DraftIssue,
} from './services/composer.js';
export {
  SyncManager,
  type SyncOptions,
  type SyncResult,
  type SyncStatus,
} from './services/sync.js';

// Storage
export { AccountStorage } from './storage/accounts.js';
export { CredentialStorage, type OAuthTokens } from './storage/credentials.js';

// Skill Commands
export {
  EmailCommandHandler,
  type CommandResult,
  type InboxItem,
  type InboxResult,
  type ReadResult,
  type SearchResultData,
  type FoldersResult,
  type ThreadResult,
  type TriageResultData,
  type PriorityResult,
  type ComposeResult,
  type ReplyResult,
  type ForwardResult,
  type SuggestReplyResult,
  type SendResult as CommandSendResult,
  type SettingsResult,
} from './skill/commands.js';

import type {
  AccountConfig,
  Settings,
  FetchOptions,
  Draft,
  Message,
  MessageHeaders,
  Folder,
  AutonomyLevel,
  CommandContext,
} from './types/index.js';
import { createProvider, type EmailProvider } from './providers/base.js';
import { EmailIndexer, type SearchResult } from './services/indexer.js';

/**
 * Main Email Skill class
 *
 * Coordinates providers, indexing, and AI features
 */
export class EmailSkill {
  private providers: Map<string, EmailProvider> = new Map();
  private indexers: Map<string, EmailIndexer> = new Map();
  private settings: Settings;
  private context: CommandContext;

  constructor(settings?: Partial<Settings>) {
    this.settings = {
      autonomyLevel: 'L0',
      syncMode: 'balanced',
      sendDelay: 5,
      indexOnStartup: true,
      notifyUrgentOnly: false,
      ...settings,
    };
    this.context = {
      folder: 'INBOX',
      conversationHistory: [],
    };
  }

  // ============================================================================
  // Account Management
  // ============================================================================

  /**
   * Add and connect an email account
   */
  async addAccount(config: AccountConfig): Promise<void> {
    const provider = await createProvider(config);
    await provider.connect();
    this.providers.set(config.id, provider);

    // Initialize indexer
    const indexer = new EmailIndexer(config.id);
    this.indexers.set(config.id, indexer);

    // Set as default if first account
    if (!this.context.accountId) {
      this.context.accountId = config.id;
    }
  }

  /**
   * Remove an email account
   */
  async removeAccount(accountId: string): Promise<void> {
    const provider = this.providers.get(accountId);
    if (provider) {
      await provider.disconnect();
      this.providers.delete(accountId);
    }
    this.indexers.delete(accountId);

    // Switch default if needed
    if (this.context.accountId === accountId) {
      this.context.accountId = this.providers.keys().next().value;
    }
  }

  /**
   * Switch active account
   */
  switchAccount(accountId: string): void {
    if (!this.providers.has(accountId)) {
      throw new Error(`Account not found: ${accountId}`);
    }
    this.context.accountId = accountId;
  }

  /**
   * List configured accounts
   */
  listAccounts(): string[] {
    return Array.from(this.providers.keys());
  }

  // ============================================================================
  // Reading
  // ============================================================================

  /**
   * List messages in folder
   */
  async inbox(options: Partial<FetchOptions> = {}): Promise<MessageHeaders[]> {
    const provider = this.getActiveProvider();
    return provider.fetchMessages({
      folder: this.context.folder,
      limit: 20,
      offset: 0,
      includeBody: false,
      ...options,
    });
  }

  /**
   * Get full message content
   */
  async read(uid: number): Promise<Message> {
    const provider = this.getActiveProvider();
    const message = await provider.getMessage(this.context.folder, uid);

    // Mark as read (L0+ autonomy)
    await provider.setFlags(this.context.folder, uid, { seen: true });

    // Update context for potential reply
    this.context.lastMessageUid = uid;

    return message;
  }

  /**
   * List folders
   */
  async folders(): Promise<Folder[]> {
    const provider = this.getActiveProvider();
    return provider.listFolders();
  }

  /**
   * Switch current folder
   */
  setFolder(folder: string): void {
    this.context.folder = folder;
  }

  // ============================================================================
  // Search
  // ============================================================================

  /**
   * Semantic search across emails
   */
  async search(query: string, options: { limit?: number } = {}): Promise<SearchResult[]> {
    const indexer = this.getActiveIndexer();
    return indexer.search(query, {
      limit: options.limit || 10,
      folder: this.context.folder !== 'INBOX' ? this.context.folder : undefined,
    });
  }

  /**
   * IMAP text search (fallback)
   */
  async searchImap(query: string): Promise<number[]> {
    const provider = this.getActiveProvider();
    return provider.searchMessages(query, this.context.folder);
  }

  // ============================================================================
  // Writing
  // ============================================================================

  /**
   * Send an email (requires confirmation at L0-L1)
   */
  async send(draft: Draft): Promise<{ success: boolean; messageId?: string; error?: string }> {
    if (this.settings.autonomyLevel === 'L0') {
      throw new Error('Sending requires L1+ autonomy. Please confirm the draft first.');
    }

    const provider = this.getActiveProvider();
    return provider.sendMessage(draft);
  }

  /**
   * Save draft without sending
   */
  async saveDraft(draft: Draft): Promise<number> {
    const provider = this.getActiveProvider();
    return provider.saveDraft(draft);
  }

  // ============================================================================
  // Organization
  // ============================================================================

  /**
   * Archive a message
   */
  async archive(uid: number): Promise<void> {
    const provider = this.getActiveProvider();
    const archiveFolder = '[Gmail]/All Mail'; // TODO: Provider-specific
    await provider.moveMessage(this.context.folder, uid, archiveFolder);
  }

  /**
   * Delete a message (move to trash)
   */
  async delete(uid: number): Promise<void> {
    const provider = this.getActiveProvider();
    await provider.deleteMessage(this.context.folder, uid);
  }

  /**
   * Move message to folder
   */
  async move(uid: number, targetFolder: string): Promise<void> {
    const provider = this.getActiveProvider();
    await provider.moveMessage(this.context.folder, uid, targetFolder);
  }

  /**
   * Star/flag a message
   */
  async star(uid: number, starred: boolean = true): Promise<void> {
    const provider = this.getActiveProvider();
    await provider.setFlags(this.context.folder, uid, { flagged: starred });
  }

  /**
   * Mark as read/unread
   */
  async markRead(uid: number, read: boolean = true): Promise<void> {
    const provider = this.getActiveProvider();
    await provider.setFlags(this.context.folder, uid, { seen: read });
  }

  // ============================================================================
  // Attachments
  // ============================================================================

  /**
   * List attachments for a message
   */
  async listAttachments(uid: number): Promise<import('./types/index.js').AttachmentInfo[]> {
    const provider = this.getActiveProvider();
    return provider.listAttachments(this.context.folder, uid);
  }

  /**
   * Download a specific attachment
   */
  async downloadAttachment(uid: number, partId: string): Promise<{ filename: string; contentType: string; content: Buffer }> {
    const provider = this.getActiveProvider();
    return provider.downloadAttachment(this.context.folder, uid, partId);
  }

  // ============================================================================
  // Indexing
  // ============================================================================

  /**
   * Index messages for semantic search
   */
  async index(options: { folder?: string; limit?: number } = {}): Promise<number> {
    const provider = this.getActiveProvider();
    const indexer = this.getActiveIndexer();

    const folder = options.folder || 'INBOX';
    const limit = options.limit || 1000;

    // Fetch messages
    const headers = await provider.fetchMessages({
      folder,
      limit,
      offset: 0,
      includeBody: false,
    });

    // Fetch full content for each
    const messages: Message[] = [];
    for (const header of headers) {
      const msg = await provider.getMessage(folder, header.uid);
      messages.push(msg);
    }

    // Index to ChromaDB
    return indexer.indexMessages(messages);
  }

  /**
   * Get indexing stats
   */
  async indexStats(): Promise<{ totalIndexed: number }> {
    const indexer = this.getActiveIndexer();
    return indexer.getStats();
  }

  // ============================================================================
  // Settings
  // ============================================================================

  /**
   * Update settings
   */
  updateSettings(settings: Partial<Settings>): void {
    this.settings = { ...this.settings, ...settings };
  }

  /**
   * Get current settings
   */
  getSettings(): Settings {
    return { ...this.settings };
  }

  /**
   * Set autonomy level
   */
  setAutonomyLevel(level: AutonomyLevel): void {
    this.settings.autonomyLevel = level;
  }

  // ============================================================================
  // Context
  // ============================================================================

  /**
   * Get current context (for conversation continuity)
   */
  getContext(): CommandContext {
    return { ...this.context };
  }

  /**
   * Add to conversation history
   */
  addToHistory(role: 'user' | 'assistant', content: string): void {
    this.context.conversationHistory.push({ role, content });

    // Keep last 10 turns
    if (this.context.conversationHistory.length > 20) {
      this.context.conversationHistory = this.context.conversationHistory.slice(-20);
    }
  }

  // ============================================================================
  // Private Helpers
  // ============================================================================

  private getActiveProvider(): EmailProvider {
    if (!this.context.accountId) {
      throw new Error('No active account. Add an account first.');
    }
    const provider = this.providers.get(this.context.accountId);
    if (!provider) {
      throw new Error(`Account not connected: ${this.context.accountId}`);
    }
    return provider;
  }

  private getActiveIndexer(): EmailIndexer {
    if (!this.context.accountId) {
      throw new Error('No active account.');
    }
    const indexer = this.indexers.get(this.context.accountId);
    if (!indexer) {
      throw new Error(`Indexer not initialized: ${this.context.accountId}`);
    }
    return indexer;
  }
}

// Default export
export default EmailSkill;
