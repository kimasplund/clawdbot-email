import { describe, it, expect, beforeEach } from 'vitest';
import { EmailSummarizer } from '../src/services/summarizer.js';
import { EmailTriager } from '../src/services/triager.js';
import { EmailComposer } from '../src/services/composer.js';
import type { Message, MessageHeaders } from '../src/types/index.js';

// ============================================================================
// Test Data Factories
// ============================================================================

function createMockMessage(overrides: Partial<Message> = {}): Message {
  return {
    uid: 1,
    messageId: '<test@example.com>',
    date: new Date('2024-01-15T10:00:00Z'),
    from: [{ name: 'John Doe', address: 'john@example.com' }],
    to: [{ name: 'Jane Smith', address: 'jane@example.com' }],
    cc: [],
    bcc: [],
    replyTo: [],
    subject: 'Test Subject',
    flags: { seen: false, flagged: false, answered: false, deleted: false, draft: false },
    accountId: 'test-account',
    folder: 'INBOX',
    bodyText: 'This is a test email body.',
    attachments: [],
    labels: [],
    references: [],
    ...overrides,
  };
}

function createMockHeaders(overrides: Partial<MessageHeaders> = {}): MessageHeaders {
  return {
    uid: 1,
    messageId: '<test@example.com>',
    date: new Date('2024-01-15T10:00:00Z'),
    from: [{ name: 'John Doe', address: 'john@example.com' }],
    to: [{ name: 'Jane Smith', address: 'jane@example.com' }],
    cc: [],
    bcc: [],
    replyTo: [],
    subject: 'Test Subject',
    flags: { seen: false, flagged: false, answered: false, deleted: false, draft: false },
    references: [],
    ...overrides,
  };
}

// ============================================================================
// EmailSummarizer Tests
// ============================================================================

describe('EmailSummarizer', () => {
  let summarizer: EmailSummarizer;

  beforeEach(() => {
    summarizer = new EmailSummarizer();
  });

  describe('summarizeEmail', () => {
    it('should generate a summary with key information', async () => {
      const message = createMockMessage({
        bodyText: 'Please review the attached document by Friday. This is important.',
      });

      const summary = await summarizer.summarizeEmail(message);

      expect(summary.messageUid).toBe(1);
      expect(summary.summary).toContain('John Doe');
      expect(summary.summary).toContain('Test Subject');
      expect(summary.keyPoints.length).toBeGreaterThan(0);
    });

    it('should extract action items', async () => {
      const message = createMockMessage({
        bodyText: 'Please send me the report. Could you review this? Need to finish by Monday.',
      });

      const summary = await summarizer.summarizeEmail(message);

      expect(summary.actionItems.length).toBeGreaterThan(0);
    });

    it('should detect urgent sentiment', async () => {
      const message = createMockMessage({
        bodyText: 'This is urgent! Please respond ASAP.',
      });

      const summary = await summarizer.summarizeEmail(message);

      expect(summary.sentiment).toBe('urgent');
    });

    it('should detect positive sentiment', async () => {
      const message = createMockMessage({
        bodyText: 'Great work! Thank you so much for your help.',
      });

      const summary = await summarizer.summarizeEmail(message);

      expect(summary.sentiment).toBe('positive');
    });
  });

  describe('summarizeThread', () => {
    it('should summarize multiple messages', async () => {
      const messages = [
        createMockMessage({ uid: 1, date: new Date('2024-01-15') }),
        createMockMessage({ uid: 2, date: new Date('2024-01-16'), from: [{ address: 'jane@example.com' }] }),
        createMockMessage({ uid: 3, date: new Date('2024-01-17') }),
      ];

      const summary = await summarizer.summarizeThread(messages);

      expect(summary.messageCount).toBe(3);
      expect(summary.participants.length).toBeGreaterThan(0);
      expect(summary.dateRange.start).toEqual(new Date('2024-01-15'));
      expect(summary.dateRange.end).toEqual(new Date('2024-01-17'));
    });
  });

  describe('generateBrief', () => {
    it('should generate a brief summary for inbox display', async () => {
      const message = createMockMessage({
        bodyText: 'This is the first paragraph.\n\nThis is the second paragraph.',
      });

      const brief = await summarizer.generateBrief(message);

      expect(brief.length).toBeLessThanOrEqual(153); // 150 + '...'
    });
  });
});

// ============================================================================
// EmailTriager Tests
// ============================================================================

describe('EmailTriager', () => {
  let triager: EmailTriager;

  beforeEach(() => {
    triager = new EmailTriager();
  });

  describe('triageMessage', () => {
    it('should return a triage suggestion', async () => {
      const message = createMockHeaders();

      const suggestion = await triager.triageMessage(message);

      expect(suggestion.messageUid).toBe(1);
      expect(suggestion.priority).toBeGreaterThanOrEqual(1);
      expect(suggestion.priority).toBeLessThanOrEqual(100);
      expect(suggestion.confidence).toBeGreaterThanOrEqual(0);
      expect(suggestion.confidence).toBeLessThanOrEqual(100);
      expect(['reply', 'archive', 'delete', 'read', 'snooze', 'none']).toContain(suggestion.suggestedAction);
    });

    it('should detect urgent messages', async () => {
      const message = createMockHeaders({
        subject: 'URGENT: Please respond immediately',
      });

      const suggestion = await triager.triageMessage(message);

      // Urgent keyword bumps urgency score by 20, which contributes to priority
      expect(suggestion.priority).toBeGreaterThan(50);
    });

    it('should detect low priority newsletters', async () => {
      const message = createMockHeaders({
        subject: 'Weekly Newsletter - January 2024',
        from: [{ address: 'newsletter@example.com' }],
      });

      const suggestion = await triager.triageMessage(message);

      expect(suggestion.priority).toBeLessThan(50);
    });

    it('should respect triage rules', async () => {
      triager.addRule({
        id: 'test-rule',
        name: 'VIP Rule',
        conditions: { from: 'vip@company.com' },
        action: 'reply',
        labels: ['vip'],
        priority: 95,
      });

      const message = createMockHeaders({
        from: [{ address: 'vip@company.com' }],
      });

      const suggestion = await triager.triageMessage(message);

      // Rule score of 95 contributes 20% to priority (0.2 * 95 = 19)
      // Combined with other factors, should be well above default 50
      expect(suggestion.priority).toBeGreaterThan(55);
    });
  });

  describe('triageBatch', () => {
    it('should triage multiple messages', async () => {
      const messages = [
        createMockHeaders({ uid: 1 }),
        createMockHeaders({ uid: 2 }),
        createMockHeaders({ uid: 3 }),
      ];

      const suggestions = await triager.triageBatch(messages);

      expect(suggestions.length).toBe(3);
      expect(suggestions[0].messageUid).toBe(1);
      expect(suggestions[1].messageUid).toBe(2);
      expect(suggestions[2].messageUid).toBe(3);
    });
  });

  describe('rules', () => {
    it('should add and remove rules', () => {
      triager.addRule({
        id: 'test',
        name: 'Test Rule',
        conditions: { from: 'test@example.com' },
        action: 'read',
        labels: [],
        priority: 50,
      });

      expect(triager.getRules().length).toBe(1);

      const removed = triager.removeRule('test');
      expect(removed).toBe(true);
      expect(triager.getRules().length).toBe(0);
    });
  });

  describe('learning', () => {
    it('should learn from decisions', async () => {
      const message = createMockHeaders({
        from: [{ address: 'important@company.com' }],
      });

      // First triage
      const before = await triager.triageMessage(message);

      // Learn that this sender is important
      await triager.learnFromDecision(message, 'reply', ['important']);

      // Second triage should have higher score
      const after = await triager.triageMessage(message);

      expect(after.priority).toBeGreaterThanOrEqual(before.priority);
    });
  });
});

// ============================================================================
// EmailComposer Tests
// ============================================================================

describe('EmailComposer', () => {
  let composer: EmailComposer;

  beforeEach(() => {
    composer = new EmailComposer();
  });

  describe('createReply', () => {
    it('should create a reply draft', async () => {
      const original = createMockMessage();

      const reply = await composer.createReply(original);

      expect(reply.to[0].address).toBe('john@example.com');
      expect(reply.subject).toBe('Re: Test Subject');
      expect(reply.inReplyTo).toBe('<test@example.com>');
    });

    it('should create reply-all draft', async () => {
      const original = createMockMessage({
        to: [{ address: 'jane@example.com' }],
        cc: [{ address: 'bob@example.com' }],
      });

      const reply = await composer.createReply(original, { replyAll: true });

      expect(reply.cc.length).toBeGreaterThan(0);
    });

    it('should include quoted text', async () => {
      const original = createMockMessage({
        bodyText: 'Original message content',
      });

      const reply = await composer.createReply(original, { includeQuote: true });

      expect(reply.bodyText).toContain('> Original message content');
    });
  });

  describe('createForward', () => {
    it('should create a forward draft', async () => {
      const original = createMockMessage();
      const to = [{ address: 'recipient@example.com' }];

      const forward = await composer.createForward(original, to);

      expect(forward.to[0].address).toBe('recipient@example.com');
      expect(forward.subject).toBe('Fwd: Test Subject');
      expect(forward.bodyText).toContain('Forwarded message');
    });
  });

  describe('suggestReply', () => {
    it('should suggest acknowledgement', async () => {
      const message = createMockMessage();

      const suggestion = await composer.suggestReply(message, 'acknowledge');

      expect(suggestion).toContain('Thank you');
      expect(suggestion).toContain('received');
    });

    it('should suggest acceptance', async () => {
      const message = createMockMessage();

      const suggestion = await composer.suggestReply(message, 'accept');

      expect(suggestion).toContain('happy to proceed');
    });

    it('should suggest decline', async () => {
      const message = createMockMessage();

      const suggestion = await composer.suggestReply(message, 'decline');

      expect(suggestion).toContain('Unfortunately');
    });
  });

  describe('adjustTone', () => {
    it('should make text formal', async () => {
      const draft = {
        accountId: 'test',
        to: [{ address: 'test@example.com' }],
        cc: [],
        bcc: [],
        subject: 'Test',
        bodyText: 'Hi! Thanks for your help!',
        attachments: [],
        references: [],
      };

      const formal = await composer.adjustTone(draft, 'formal');

      expect(formal.bodyText).toContain('Dear');
      expect(formal.bodyText).toContain('Thank you');
    });

    it('should make text concise', async () => {
      const draft = {
        accountId: 'test',
        to: [{ address: 'test@example.com' }],
        cc: [],
        bcc: [],
        subject: 'Test',
        bodyText: 'I just wanted to say hello. Please feel free to respond.',
        attachments: [],
        references: [],
      };

      const concise = await composer.adjustTone(draft, 'concise');

      expect(concise.bodyText!.length).toBeLessThan(draft.bodyText.length);
    });
  });

  describe('templates', () => {
    it('should register and apply templates', async () => {
      composer.registerTemplate({
        id: 'meeting',
        name: 'Meeting Request',
        description: 'Request a meeting',
        subject: 'Meeting Request: {{topic}}',
        body: 'Hi {{name}}, I would like to schedule a meeting about {{topic}}.',
        category: 'work',
      });

      const draft = await composer.applyTemplate('meeting', {
        name: 'John',
        topic: 'Project Review',
      }, 'test-account');

      expect(draft).not.toBeNull();
      expect(draft!.subject).toBe('Meeting Request: Project Review');
      expect(draft!.bodyText).toContain('Hi John');
    });
  });

  describe('validateDraft', () => {
    it('should detect missing recipients', async () => {
      const draft = {
        accountId: 'test',
        to: [],
        cc: [],
        bcc: [],
        subject: 'Test',
        bodyText: 'Test body',
        attachments: [],
        references: [],
      };

      const validation = await composer.validateDraft(draft);

      expect(validation.valid).toBe(false);
      expect(validation.issues.some((i) => i.field === 'to')).toBe(true);
    });

    it('should detect empty subject', async () => {
      const draft = {
        accountId: 'test',
        to: [{ address: 'test@example.com' }],
        cc: [],
        bcc: [],
        subject: '',
        bodyText: 'Test body',
        attachments: [],
        references: [],
      };

      const validation = await composer.validateDraft(draft);

      expect(validation.issues.some((i) => i.field === 'subject')).toBe(true);
    });

    it('should detect missing attachment', async () => {
      const draft = {
        accountId: 'test',
        to: [{ address: 'test@example.com' }],
        cc: [],
        bcc: [],
        subject: 'Test',
        bodyText: 'Please see the attached document.',
        attachments: [],
        references: [],
      };

      const validation = await composer.validateDraft(draft);

      expect(validation.issues.some((i) => i.field === 'attachments')).toBe(true);
    });
  });

  describe('signatures', () => {
    it('should add signature to draft', async () => {
      composer.setSignature('test-account', '-- \nJohn Doe\nCompany Inc.');

      const draft = {
        accountId: 'test-account',
        to: [{ address: 'test@example.com' }],
        cc: [],
        bcc: [],
        subject: 'Test',
        bodyText: 'Hello!',
        attachments: [],
        references: [],
      };

      const withSignature = await composer.addSignature(draft);

      expect(withSignature.bodyText).toContain('John Doe');
      expect(withSignature.bodyText).toContain('Company Inc.');
    });
  });
});
