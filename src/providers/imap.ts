import { ImapFlow, type FetchMessageObject } from 'imapflow';
import { simpleParser, type ParsedMail, type Attachment as ParsedAttachment } from 'mailparser';
import { createTransport, type Transporter } from 'nodemailer';
import { BaseProvider } from './base.js';
import type {
  AccountConfig,
  Folder,
  FetchOptions,
  MessageHeaders,
  Message,
  Draft,
  SendResult,
  MessageFlags,
  Address,
  Attachment,
  AttachmentInfo,
} from '../types/index.js';

interface MailboxInfo {
  name: string;
  path: string;
  delimiter?: string;
  specialUse?: string;
  flags?: Set<string>;
}

interface MailboxStatus {
  name: string;
  path: string;
  exists?: number;
  unseen?: number;
}

/**
 * Generic IMAP provider using imapflow
 */
export class ImapProvider extends BaseProvider {
  private client: ImapFlow | null = null;
  private smtp: Transporter | null = null;
  private newMessageCallback?: (message: MessageHeaders) => void;

  constructor(config: AccountConfig) {
    super(config);
  }

  async connect(): Promise<void> {
    if (this._connected && this.client) {
      return;
    }

    const credentials = await this.getCredentials();

    this.client = new ImapFlow({
      host: this.config.imap.host,
      port: this.config.imap.port,
      secure: this.config.imap.secure,
      auth: {
        user: this.config.email,
        pass: credentials.password,
      },
      logger: false,
    });

    await this.client.connect();
    this._connected = true;

    this.smtp = createTransport({
      host: this.config.smtp.host,
      port: this.config.smtp.port,
      secure: this.config.smtp.secure,
      auth: {
        user: this.config.email,
        pass: credentials.password,
      },
    });
  }

  async disconnect(): Promise<void> {
    if (this.client) {
      await this.client.logout();
      this.client = null;
    }
    if (this.smtp) {
      this.smtp.close();
      this.smtp = null;
    }
    this._connected = false;
  }

  async listFolders(): Promise<Folder[]> {
    this.ensureConnected();
    const mailboxes = await this.client!.list();
    return mailboxes.map((mb: MailboxInfo) => ({
      name: mb.name,
      path: mb.path,
      delimiter: mb.delimiter || '/',
      specialUse: mb.specialUse,
      flags: mb.flags ? Array.from(mb.flags) : [],
    }));
  }

  async getFolder(path: string): Promise<Folder> {
    this.ensureConnected();
    const mailbox = await this.client!.mailboxOpen(path, { readOnly: true }) as unknown as MailboxStatus;
    return {
      name: mailbox.name || path,
      path: mailbox.path || path,
      delimiter: '/',
      flags: [],
      exists: mailbox.exists,
      unseen: mailbox.unseen,
    };
  }

  async fetchMessages(options: FetchOptions): Promise<MessageHeaders[]> {
    this.ensureConnected();

    const lock = await this.client!.getMailboxLock(options.folder);
    try {
      const messages: MessageHeaders[] = [];
      const searchQuery = this.buildSearchQuery(options);
      const searchResult = await this.client!.search(searchQuery, { uid: true });
      const uids = searchResult as number[];

      if (!uids || uids.length === 0) {
        return [];
      }

      const sortedUids = [...uids].sort((a: number, b: number) => b - a);
      const paginatedUids = sortedUids.slice(options.offset, options.offset + options.limit);

      if (paginatedUids.length === 0) {
        return [];
      }

      for await (const msg of this.client!.fetch(paginatedUids, {
        uid: true,
        envelope: true,
        flags: true,
        bodyStructure: true,
      }, { uid: true })) {
        messages.push(this.mapToMessageHeaders(msg, options.folder));
      }

      return messages;
    } finally {
      lock.release();
    }
  }

  async getMessage(folder: string, uid: number): Promise<Message> {
    this.ensureConnected();

    const lock = await this.client!.getMailboxLock(folder);
    try {
      let message: Message | null = null;

      for await (const msg of this.client!.fetch([uid], {
        uid: true,
        envelope: true,
        flags: true,
        bodyStructure: true,
        source: true,
      }, { uid: true })) {
        if (msg.source) {
          const parsed = await simpleParser(msg.source);
          message = this.mapToMessage(msg, parsed, folder);
        }
      }

      if (!message) {
        throw new Error(`Message not found: ${folder}/${uid}`);
      }

      return message;
    } finally {
      lock.release();
    }
  }

  async searchMessages(query: string, folder: string = 'INBOX'): Promise<number[]> {
    this.ensureConnected();

    const lock = await this.client!.getMailboxLock(folder);
    try {
      const result = await this.client!.search({ text: query }, { uid: true });
      return (result as number[]) || [];
    } finally {
      lock.release();
    }
  }

  async sendMessage(draft: Draft): Promise<SendResult> {
    this.ensureConnected();

    if (!this.smtp) {
      return { success: false, error: 'SMTP not configured' };
    }

    try {
      const result = await this.smtp.sendMail({
        from: this.config.email,
        to: draft.to.map((a) => this.formatAddress(a)).join(', '),
        cc: draft.cc.length > 0 ? draft.cc.map((a) => this.formatAddress(a)).join(', ') : undefined,
        bcc: draft.bcc.length > 0 ? draft.bcc.map((a) => this.formatAddress(a)).join(', ') : undefined,
        subject: draft.subject,
        text: draft.bodyText,
        html: draft.bodyHtml,
        inReplyTo: draft.inReplyTo,
        references: draft.references.join(' '),
        attachments: draft.attachments.map((a) => ({
          filename: a.filename,
          contentType: a.contentType,
          content: a.content,
        })),
      });

      return {
        success: true,
        messageId: result.messageId,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  async saveDraft(draft: Draft): Promise<number> {
    this.ensureConnected();

    const draftsFolder = this.getSpecialFolderPath('\\Drafts');
    const raw = this.buildRawMessage(draft);
    const result = await this.client!.append(draftsFolder, raw, ['\\Draft', '\\Seen']);
    if (result && typeof result === 'object' && 'uid' in result) {
      return (result as { uid: number }).uid || 0;
    }
    return 0;
  }

  async moveMessage(folder: string, uid: number, targetFolder: string): Promise<void> {
    this.ensureConnected();

    const lock = await this.client!.getMailboxLock(folder);
    try {
      await this.client!.messageMove([uid], targetFolder, { uid: true });
    } finally {
      lock.release();
    }
  }

  async copyMessage(folder: string, uid: number, targetFolder: string): Promise<void> {
    this.ensureConnected();

    const lock = await this.client!.getMailboxLock(folder);
    try {
      await this.client!.messageCopy([uid], targetFolder, { uid: true });
    } finally {
      lock.release();
    }
  }

  async deleteMessage(folder: string, uid: number): Promise<void> {
    this.ensureConnected();

    const trashFolder = this.getSpecialFolderPath('\\Trash');
    await this.moveMessage(folder, uid, trashFolder);
  }

  async setFlags(folder: string, uid: number, flags: Partial<MessageFlags>): Promise<void> {
    this.ensureConnected();

    const lock = await this.client!.getMailboxLock(folder);
    try {
      const addFlags: string[] = [];
      const removeFlags: string[] = [];

      if (flags.seen === true) addFlags.push('\\Seen');
      if (flags.seen === false) removeFlags.push('\\Seen');
      if (flags.flagged === true) addFlags.push('\\Flagged');
      if (flags.flagged === false) removeFlags.push('\\Flagged');
      if (flags.answered === true) addFlags.push('\\Answered');
      if (flags.answered === false) removeFlags.push('\\Answered');
      if (flags.deleted === true) addFlags.push('\\Deleted');
      if (flags.deleted === false) removeFlags.push('\\Deleted');
      if (flags.draft === true) addFlags.push('\\Draft');
      if (flags.draft === false) removeFlags.push('\\Draft');

      if (addFlags.length > 0) {
        await this.client!.messageFlagsAdd([uid], addFlags, { uid: true });
      }
      if (removeFlags.length > 0) {
        await this.client!.messageFlagsRemove([uid], removeFlags, { uid: true });
      }
    } finally {
      lock.release();
    }
  }

  async startIdle(folder: string): Promise<void> {
    this.ensureConnected();

    await this.client!.mailboxOpen(folder);

    this.client!.on('exists', async (data: { path: string; count: number; prevCount: number }) => {
      if (this.newMessageCallback && data.count > data.prevCount) {
        const newCount = data.count - data.prevCount;
        const lock = await this.client!.getMailboxLock(data.path);
        try {
          for await (const msg of this.client!.fetch(`${data.count - newCount + 1}:*`, {
            uid: true,
            envelope: true,
            flags: true,
          })) {
            this.newMessageCallback(this.mapToMessageHeaders(msg, data.path));
          }
        } finally {
          lock.release();
        }
      }
    });
  }

  async stopIdle(): Promise<void> {
    this.newMessageCallback = undefined;
  }

  onNewMessage(callback: (message: MessageHeaders) => void): void {
    this.newMessageCallback = callback;
  }

  // ============================================================================
  // Attachment Handling
  // ============================================================================

  async listAttachments(folder: string, uid: number): Promise<AttachmentInfo[]> {
    this.ensureConnected();

    const lock = await this.client!.getMailboxLock(folder);
    try {
      const attachments: AttachmentInfo[] = [];

      for await (const msg of this.client!.fetch([uid], {
        uid: true,
        bodyStructure: true,
      }, { uid: true })) {
        if (msg.bodyStructure) {
          this.extractAttachments(msg.bodyStructure, attachments);
        }
      }

      return attachments;
    } finally {
      lock.release();
    }
  }

  async downloadAttachment(
    folder: string,
    uid: number,
    partId: string
  ): Promise<{ filename: string; contentType: string; content: Buffer }> {
    this.ensureConnected();

    const lock = await this.client!.getMailboxLock(folder);
    try {
      // Use imapflow's download method which handles decoding automatically
      const download = await this.client!.download(uid.toString(), partId, { uid: true });

      // Read the stream into a buffer
      const chunks: Buffer[] = [];
      for await (const chunk of download.content) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const content = Buffer.concat(chunks);

      return {
        filename: download.meta.filename || `attachment-${partId}`,
        contentType: download.meta.contentType || 'application/octet-stream',
        content,
      };
    } finally {
      lock.release();
    }
  }

  /**
   * Recursively extract attachments from BODYSTRUCTURE
   */
  private extractAttachments(
    structure: {
      part?: string;
      type: string;
      parameters?: Record<string, string>;
      disposition?: string;
      dispositionParameters?: Record<string, string>;
      size?: number;
      encoding?: string;
      id?: string;
      childNodes?: Array<{
        part?: string;
        type: string;
        parameters?: Record<string, string>;
        disposition?: string;
        dispositionParameters?: Record<string, string>;
        size?: number;
        encoding?: string;
        id?: string;
        childNodes?: unknown[];
      }>;
    },
    attachments: AttachmentInfo[],
    parentPart: string = ''
  ): void {
    // Check if this node is an attachment
    const isAttachment =
      structure.disposition?.toLowerCase() === 'attachment' ||
      (structure.disposition?.toLowerCase() === 'inline' && structure.id) ||
      // Also consider non-text parts without inline disposition as potential attachments
      (!structure.childNodes &&
        structure.type &&
        !structure.type.startsWith('text/') &&
        !structure.type.startsWith('multipart/'));

    if (isAttachment && structure.part) {
      const filename =
        structure.dispositionParameters?.filename ||
        structure.parameters?.name ||
        `attachment-${structure.part}`;

      attachments.push({
        partId: structure.part,
        filename: filename,
        contentType: structure.type || 'application/octet-stream',
        size: structure.size || 0,
        encoding: structure.encoding,
        contentId: structure.id,
      });
    }

    // Recursively process child nodes
    if (structure.childNodes) {
      for (const child of structure.childNodes) {
        this.extractAttachments(
          child as Parameters<typeof this.extractAttachments>[0],
          attachments,
          structure.part || parentPart
        );
      }
    }
  }

  // ============================================================================
  // Private Helpers
  // ============================================================================

  private ensureConnected(): void {
    if (!this._connected || !this.client) {
      throw new Error('Not connected to IMAP server');
    }
  }

  private async getCredentials(): Promise<{ password: string }> {
    // TODO: Implement keytar integration for secure credential storage
    const password = process.env[`EMAIL_PASSWORD_${this.config.id.toUpperCase().replace(/-/g, '_')}`] || '';
    return { password };
  }

  private buildSearchQuery(options: FetchOptions): Record<string, unknown> {
    const query: Record<string, unknown> = {};

    if (options.since) query.since = options.since;
    if (options.before) query.before = options.before;
    if (options.seen !== undefined) query.seen = options.seen;
    if (options.flagged !== undefined) query.flagged = options.flagged;
    if (options.from) query.from = options.from;
    if (options.subject) query.subject = options.subject;

    if (Object.keys(query).length === 0) {
      query.all = true;
    }

    return query;
  }

  private mapToMessageHeaders(msg: FetchMessageObject, _folder: string): MessageHeaders {
    const env = msg.envelope;
    return {
      uid: msg.uid,
      messageId: env?.messageId,
      inReplyTo: env?.inReplyTo,
      references: [],
      date: env?.date || new Date(),
      from: this.mapAddresses(env?.from),
      to: this.mapAddresses(env?.to),
      cc: this.mapAddresses(env?.cc),
      bcc: this.mapAddresses(env?.bcc),
      replyTo: this.mapAddresses(env?.replyTo),
      subject: env?.subject || '(no subject)',
      flags: this.mapFlags(msg.flags),
    };
  }

  private mapToMessage(msg: FetchMessageObject, parsed: ParsedMail, folder: string): Message {
    const headers = this.mapToMessageHeaders(msg, folder);

    return {
      ...headers,
      accountId: this.config.id,
      folder,
      snippet: parsed.text?.slice(0, 200),
      bodyText: parsed.text,
      bodyHtml: parsed.html || undefined,
      attachments: this.mapAttachments(parsed),
      threadId: undefined,
      labels: [],
    };
  }

  private mapAddresses(addrs?: Array<{ name?: string; address?: string }>): Address[] {
    if (!addrs) return [];
    return addrs
      .filter((a): a is { name?: string; address: string } => !!a.address)
      .map((a) => ({
        name: a.name,
        address: a.address,
      }));
  }

  private mapFlags(flags?: Set<string>): MessageFlags {
    const flagSet = flags || new Set<string>();
    return {
      seen: flagSet.has('\\Seen'),
      flagged: flagSet.has('\\Flagged'),
      answered: flagSet.has('\\Answered'),
      deleted: flagSet.has('\\Deleted'),
      draft: flagSet.has('\\Draft'),
    };
  }

  private mapAttachments(parsed: ParsedMail): Attachment[] {
    if (!parsed.attachments) return [];
    return parsed.attachments.map((att: ParsedAttachment) => ({
      filename: att.filename || 'attachment',
      contentType: att.contentType,
      size: att.size,
      contentId: att.cid,
      content: att.content,
    }));
  }

  private buildRawMessage(draft: Draft): string {
    const lines: string[] = [];

    lines.push(`From: ${this.config.email}`);
    lines.push(`To: ${draft.to.map((a) => this.formatAddress(a)).join(', ')}`);
    if (draft.cc.length > 0) {
      lines.push(`Cc: ${draft.cc.map((a) => this.formatAddress(a)).join(', ')}`);
    }
    lines.push(`Subject: ${draft.subject}`);
    lines.push(`Date: ${new Date().toUTCString()}`);
    lines.push('MIME-Version: 1.0');
    lines.push('Content-Type: text/plain; charset=utf-8');
    lines.push('');
    lines.push(draft.bodyText || '');

    return lines.join('\r\n');
  }
}
