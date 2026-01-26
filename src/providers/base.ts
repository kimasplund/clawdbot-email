import type {
  AccountConfig,
  Folder,
  FetchOptions,
  MessageHeaders,
  Message,
  Draft,
  SendResult,
  MessageFlags,
  AttachmentInfo,
} from '../types/index.js';

/**
 * Email provider interface
 */
export interface EmailProvider {
  // Connection lifecycle
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  isConnected(): boolean;

  // Folders
  listFolders(): Promise<Folder[]>;
  getFolder(path: string): Promise<Folder>;

  // Reading
  fetchMessages(options: FetchOptions): Promise<MessageHeaders[]>;
  getMessage(folder: string, uid: number): Promise<Message>;
  searchMessages(query: string, folder?: string): Promise<number[]>;

  // Writing
  sendMessage(draft: Draft): Promise<SendResult>;
  saveDraft(draft: Draft): Promise<number>;

  // Organization
  moveMessage(folder: string, uid: number, targetFolder: string): Promise<void>;
  copyMessage(folder: string, uid: number, targetFolder: string): Promise<void>;
  deleteMessage(folder: string, uid: number): Promise<void>;

  // Flags
  setFlags(folder: string, uid: number, flags: Partial<MessageFlags>): Promise<void>;
  addLabels?(folder: string, uid: number, labels: string[]): Promise<void>;
  removeLabels?(folder: string, uid: number, labels: string[]): Promise<void>;

  // Attachments
  listAttachments(folder: string, uid: number): Promise<AttachmentInfo[]>;
  downloadAttachment(folder: string, uid: number, partId: string): Promise<{ filename: string; contentType: string; content: Buffer }>;

  // Real-time (optional)
  onNewMessage?(callback: (message: MessageHeaders) => void): void;
  startIdle?(folder: string): Promise<void>;
  stopIdle?(): Promise<void>;
}

/**
 * Base class for email providers with common functionality
 */
export abstract class BaseProvider implements EmailProvider {
  protected config: AccountConfig;
  protected _connected: boolean = false;

  constructor(config: AccountConfig) {
    this.config = config;
  }

  abstract connect(): Promise<void>;
  abstract disconnect(): Promise<void>;

  isConnected(): boolean {
    return this._connected;
  }

  abstract listFolders(): Promise<Folder[]>;
  abstract getFolder(path: string): Promise<Folder>;
  abstract fetchMessages(options: FetchOptions): Promise<MessageHeaders[]>;
  abstract getMessage(folder: string, uid: number): Promise<Message>;
  abstract searchMessages(query: string, folder?: string): Promise<number[]>;
  abstract sendMessage(draft: Draft): Promise<SendResult>;
  abstract saveDraft(draft: Draft): Promise<number>;
  abstract moveMessage(folder: string, uid: number, targetFolder: string): Promise<void>;
  abstract copyMessage(folder: string, uid: number, targetFolder: string): Promise<void>;
  abstract deleteMessage(folder: string, uid: number): Promise<void>;
  abstract setFlags(folder: string, uid: number, flags: Partial<MessageFlags>): Promise<void>;
  abstract listAttachments(folder: string, uid: number): Promise<AttachmentInfo[]>;
  abstract downloadAttachment(folder: string, uid: number, partId: string): Promise<{ filename: string; contentType: string; content: Buffer }>;

  /**
   * Get standard folder path for special folders (handles provider differences)
   */
  protected getSpecialFolderPath(specialUse: string): string {
    const mappings: Record<string, Record<string, string>> = {
      gmail: {
        '\\Sent': '[Gmail]/Sent Mail',
        '\\Drafts': '[Gmail]/Drafts',
        '\\Trash': '[Gmail]/Trash',
        '\\Archive': '[Gmail]/All Mail',
        '\\Spam': '[Gmail]/Spam',
      },
      outlook: {
        '\\Sent': 'Sent Items',
        '\\Drafts': 'Drafts',
        '\\Trash': 'Deleted Items',
        '\\Archive': 'Archive',
        '\\Spam': 'Junk Email',
      },
      imap: {
        '\\Sent': 'Sent',
        '\\Drafts': 'Drafts',
        '\\Trash': 'Trash',
        '\\Archive': 'Archive',
        '\\Spam': 'Spam',
      },
    };

    const providerMappings = mappings[this.config.provider] || mappings.imap;
    return providerMappings[specialUse] || specialUse.replace('\\', '');
  }

  /**
   * Format Address object for display
   */
  protected formatAddress(addr: { name?: string; address: string }): string {
    if (addr.name) {
      return `"${addr.name}" <${addr.address}>`;
    }
    return addr.address;
  }
}

/**
 * Factory function to create provider based on account config
 */
export async function createProvider(config: AccountConfig): Promise<EmailProvider> {
  // All providers currently use IMAP
  const { ImapProvider } = await import('./imap.js');
  return new ImapProvider(config);
}
