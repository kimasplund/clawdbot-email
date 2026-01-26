import type { Message, Address } from '../types/index.js';

/**
 * Draft with account context for composition
 */
export interface ComposerDraft {
  accountId: string;
  to: Address[];
  cc: Address[];
  bcc: Address[];
  subject: string;
  bodyText?: string;
  bodyHtml?: string;
  attachments: Array<{
    filename: string;
    contentType: string;
    content: Buffer | string;
  }>;
  inReplyTo?: string;
  references: string[];
}

/**
 * AI-assisted email composition service
 *
 * Provides intelligent drafting, reply suggestions,
 * tone adjustment, and template management.
 */
export class EmailComposer {
  private templates: Map<string, EmailTemplate> = new Map();
  private signaturesByAccount: Map<string, string> = new Map();

  /**
   * Create a reply draft for a message
   */
  async createReply(
    originalMessage: Message,
    options: ReplyOptions = {}
  ): Promise<ComposerDraft> {
    const { replyAll = false, includeQuote = true } = options;

    // Build recipient list
    const to: Address[] = options.replyTo || originalMessage.replyTo.length > 0
      ? originalMessage.replyTo
      : originalMessage.from;

    let cc: Address[] = [];
    if (replyAll) {
      // Include all original recipients except self
      const originalTo = originalMessage.to.filter(
        (a) => a.address !== originalMessage.accountId
      );
      const originalCc = originalMessage.cc.filter(
        (a) => a.address !== originalMessage.accountId
      );
      cc = [...originalTo, ...originalCc];
    }

    // Build subject
    const subject = originalMessage.subject.toLowerCase().startsWith('re:')
      ? originalMessage.subject
      : `Re: ${originalMessage.subject}`;

    // Build body with quote
    let bodyText = '';
    if (includeQuote && originalMessage.bodyText) {
      const quotedText = this.quoteText(originalMessage.bodyText);
      const attribution = this.buildAttribution(originalMessage);
      bodyText = `\n\n${attribution}\n${quotedText}`;
    }

    return {
      accountId: originalMessage.accountId,
      to,
      cc,
      bcc: [],
      subject,
      bodyText,
      bodyHtml: undefined,
      attachments: [],
      inReplyTo: originalMessage.messageId,
      references: this.buildReferences(originalMessage),
    };
  }

  /**
   * Create a forward draft for a message
   */
  async createForward(
    originalMessage: Message,
    to: Address[]
  ): Promise<ComposerDraft> {
    const subject = originalMessage.subject.toLowerCase().startsWith('fwd:')
      ? originalMessage.subject
      : `Fwd: ${originalMessage.subject}`;

    // Build forwarded body
    const header = this.buildForwardHeader(originalMessage);
    const bodyText = `${header}\n\n${originalMessage.bodyText || ''}`;

    // Filter attachments to ensure content exists
    const attachments = originalMessage.attachments
      .filter((a) => a.content !== undefined)
      .map((a) => ({
        filename: a.filename,
        contentType: a.contentType,
        content: a.content!,
      }));

    return {
      accountId: originalMessage.accountId,
      to,
      cc: [],
      bcc: [],
      subject,
      bodyText,
      bodyHtml: undefined,
      attachments,
      inReplyTo: undefined,
      references: [],
    };
  }

  /**
   * Generate a suggested reply based on message content
   */
  async suggestReply(
    message: Message,
    intent: ReplyIntent
  ): Promise<string> {
    // Simple rule-based suggestions
    // In production, this would call an LLM
    switch (intent) {
      case 'acknowledge':
        return this.generateAcknowledgement(message);
      case 'accept':
        return this.generateAcceptance(message);
      case 'decline':
        return this.generateDecline(message);
      case 'request-info':
        return this.generateInfoRequest(message);
      case 'schedule':
        return this.generateScheduleResponse(message);
      default:
        return '';
    }
  }

  /**
   * Adjust the tone of a draft
   */
  async adjustTone(
    draft: ComposerDraft,
    targetTone: EmailTone
  ): Promise<ComposerDraft> {
    // Simple tone adjustment
    // In production, this would call an LLM
    let bodyText = draft.bodyText || '';

    switch (targetTone) {
      case 'formal':
        bodyText = this.makeFormal(bodyText);
        break;
      case 'casual':
        bodyText = this.makeCasual(bodyText);
        break;
      case 'concise':
        bodyText = this.makeConcise(bodyText);
        break;
      case 'friendly':
        bodyText = this.makeFriendly(bodyText);
        break;
    }

    return {
      ...draft,
      bodyText,
    };
  }

  /**
   * Add a signature to a draft
   */
  async addSignature(draft: ComposerDraft): Promise<ComposerDraft> {
    const signature = this.signaturesByAccount.get(draft.accountId);
    if (!signature) {
      return draft;
    }

    return {
      ...draft,
      bodyText: `${draft.bodyText || ''}\n\n${signature}`,
    };
  }

  /**
   * Set signature for an account
   */
  setSignature(accountId: string, signature: string): void {
    this.signaturesByAccount.set(accountId, signature);
  }

  /**
   * Register an email template
   */
  registerTemplate(template: EmailTemplate): void {
    this.templates.set(template.id, template);
  }

  /**
   * Get available templates
   */
  getTemplates(): EmailTemplate[] {
    return Array.from(this.templates.values());
  }

  /**
   * Apply a template to create a draft
   */
  async applyTemplate(
    templateId: string,
    variables: Record<string, string>,
    accountId: string
  ): Promise<ComposerDraft | null> {
    const template = this.templates.get(templateId);
    if (!template) {
      return null;
    }

    let subject = template.subject;
    let bodyText = template.body;

    // Replace variables
    for (const [key, value] of Object.entries(variables)) {
      const placeholder = `{{${key}}}`;
      subject = subject.replace(new RegExp(placeholder, 'g'), value);
      bodyText = bodyText.replace(new RegExp(placeholder, 'g'), value);
    }

    return {
      accountId,
      to: [],
      cc: [],
      bcc: [],
      subject,
      bodyText,
      bodyHtml: undefined,
      attachments: [],
      inReplyTo: undefined,
      references: [],
    };
  }

  /**
   * Check draft for common issues
   */
  async validateDraft(draft: ComposerDraft): Promise<DraftValidation> {
    const issues: DraftIssue[] = [];

    // Check for missing recipients
    if (draft.to.length === 0) {
      issues.push({
        type: 'error',
        message: 'No recipients specified',
        field: 'to',
      });
    }

    // Check for empty subject
    if (!draft.subject.trim()) {
      issues.push({
        type: 'warning',
        message: 'Subject is empty',
        field: 'subject',
      });
    }

    // Check for empty body
    if (!draft.bodyText?.trim() && !draft.bodyHtml?.trim()) {
      issues.push({
        type: 'warning',
        message: 'Message body is empty',
        field: 'body',
      });
    }

    // Check for attachment keywords without attachments
    const bodyLower = (draft.bodyText || '').toLowerCase();
    const attachmentKeywords = ['attached', 'attachment', 'attaching', 'enclosed', 'see attached'];
    if (draft.attachments.length === 0 && attachmentKeywords.some((k) => bodyLower.includes(k))) {
      issues.push({
        type: 'warning',
        message: 'Message mentions attachments but none are attached',
        field: 'attachments',
      });
    }

    // Check for potential sensitive content
    const sensitivePatterns = [
      /\b\d{3}-\d{2}-\d{4}\b/, // SSN
      /\b\d{16}\b/, // Credit card
      /password\s*[:=]\s*\S+/i,
    ];
    for (const pattern of sensitivePatterns) {
      if (pattern.test(draft.bodyText || '')) {
        issues.push({
          type: 'warning',
          message: 'Message may contain sensitive information',
          field: 'body',
        });
        break;
      }
    }

    return {
      valid: !issues.some((i) => i.type === 'error'),
      issues,
    };
  }

  // ============================================================================
  // Private Helpers
  // ============================================================================

  private quoteText(text: string): string {
    return text
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');
  }

  private buildAttribution(message: Message): string {
    const sender = message.from[0]?.name || message.from[0]?.address || 'Someone';
    const date = message.date.toLocaleString();
    return `On ${date}, ${sender} wrote:`;
  }

  private buildForwardHeader(message: Message): string {
    const from = message.from.map((a) => this.formatAddress(a)).join(', ');
    const to = message.to.map((a) => this.formatAddress(a)).join(', ');
    const date = message.date.toLocaleString();

    return `---------- Forwarded message ---------
From: ${from}
Date: ${date}
Subject: ${message.subject}
To: ${to}`;
  }

  private formatAddress(addr: Address): string {
    if (addr.name) {
      return `${addr.name} <${addr.address}>`;
    }
    return addr.address;
  }

  private buildReferences(message: Message): string[] {
    const refs: string[] = [];
    if (message.messageId) {
      refs.push(message.messageId);
    }
    // Include original references if available
    if ('references' in message && Array.isArray(message.references)) {
      refs.push(...message.references);
    }
    return refs;
  }

  private generateAcknowledgement(message: Message): string {
    const sender = message.from[0]?.name || 'there';
    return `Hi ${sender},

Thank you for your email. I've received it and will review it shortly.

Best regards`;
  }

  private generateAcceptance(message: Message): string {
    const sender = message.from[0]?.name || 'there';
    return `Hi ${sender},

Thank you for reaching out. I would be happy to proceed with this.

Please let me know if you need any additional information from my side.

Best regards`;
  }

  private generateDecline(message: Message): string {
    const sender = message.from[0]?.name || 'there';
    return `Hi ${sender},

Thank you for your email. Unfortunately, I won't be able to accommodate this request at this time.

I appreciate your understanding.

Best regards`;
  }

  private generateInfoRequest(message: Message): string {
    const sender = message.from[0]?.name || 'there';
    return `Hi ${sender},

Thank you for your email. Before I can proceed, could you please provide some additional details?

Looking forward to hearing from you.

Best regards`;
  }

  private generateScheduleResponse(message: Message): string {
    const sender = message.from[0]?.name || 'there';
    return `Hi ${sender},

Thank you for reaching out about scheduling a meeting.

I am available at the following times:
- [Please add your availability]

Please let me know what works best for you.

Best regards`;
  }

  private makeFormal(text: string): string {
    return text
      .replace(/\bhi\b/gi, 'Dear')
      .replace(/\bthanks\b/gi, 'Thank you')
      .replace(/\basap\b/gi, 'at your earliest convenience')
      .replace(/\bfyi\b/gi, 'for your information')
      .replace(/!\s/g, '. ');
  }

  private makeCasual(text: string): string {
    return text
      .replace(/\bDear\s+/gi, 'Hi ')
      .replace(/\bThank you\b/gi, 'Thanks')
      .replace(/\bat your earliest convenience\b/gi, 'when you can')
      .replace(/\bKind regards\b/gi, 'Cheers')
      .replace(/\bBest regards\b/gi, 'Best');
  }

  private makeConcise(text: string): string {
    return text
      .replace(/\bI just wanted to\b/gi, '')
      .replace(/\bI was wondering if\b/gi, '')
      .replace(/\bPlease feel free to\b/gi, '')
      .replace(/\bAs per our conversation\b/gi, 'Per our call')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private makeFriendly(text: string): string {
    return text
      .replace(/\./g, '!')
      .replace(/!!/g, '!')
      .replace(/\bregards\b/gi, 'best')
      .replace(/^/gm, (match, offset) => (offset === 0 ? "Hope you're doing well!\n\n" : match));
  }
}

// ============================================================================
// Types
// ============================================================================

export interface ReplyOptions {
  replyAll?: boolean;
  includeQuote?: boolean;
  replyTo?: Address[];
}

export type ReplyIntent =
  | 'acknowledge'
  | 'accept'
  | 'decline'
  | 'request-info'
  | 'schedule'
  | 'custom';

export type EmailTone =
  | 'formal'
  | 'casual'
  | 'concise'
  | 'friendly';

export interface EmailTemplate {
  id: string;
  name: string;
  description: string;
  subject: string;
  body: string;
  category: string;
}

export interface DraftValidation {
  valid: boolean;
  issues: DraftIssue[];
}

export interface DraftIssue {
  type: 'error' | 'warning';
  message: string;
  field: string;
}
