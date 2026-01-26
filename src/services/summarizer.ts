import type { Message, Summary } from '../types/index.js';

/**
 * AI-powered email summarization service
 */
export class EmailSummarizer {
  /**
   * Summarize a single email
   */
  async summarizeEmail(message: Message): Promise<Summary> {
    const content = message.bodyText || this.stripHtml(message.bodyHtml || '');

    // Extract key information using simple heuristics
    // In production, this would call an LLM
    const keyPoints = this.extractKeyPoints(content);
    const actionItems = this.extractActionItems(content);
    const sentiment = this.detectSentiment(content);

    return {
      messageUid: message.uid,
      summary: this.generateSummary(message, content),
      keyPoints,
      actionItems,
      sentiment,
      citations: [{
        text: content.slice(0, 100) + '...',
        source: `email from ${message.from[0]?.address || 'unknown'} on ${message.date.toLocaleDateString()}`,
      }],
    };
  }

  /**
   * Summarize an email thread (multiple messages)
   */
  async summarizeThread(messages: Message[]): Promise<ThreadSummary> {
    // Sort by date
    const sorted = [...messages].sort((a, b) => a.date.getTime() - b.date.getTime());

    const participants = new Set<string>();
    const allKeyPoints: string[] = [];
    const allActionItems: string[] = [];

    for (const msg of sorted) {
      msg.from.forEach((a) => participants.add(a.address));
      msg.to.forEach((a) => participants.add(a.address));

      const content = msg.bodyText || this.stripHtml(msg.bodyHtml || '');
      allKeyPoints.push(...this.extractKeyPoints(content));
      allActionItems.push(...this.extractActionItems(content));
    }

    return {
      messageCount: messages.length,
      participants: Array.from(participants),
      dateRange: {
        start: sorted[0].date,
        end: sorted[sorted.length - 1].date,
      },
      summary: this.generateThreadSummary(sorted),
      keyPoints: [...new Set(allKeyPoints)].slice(0, 5),
      actionItems: [...new Set(allActionItems)],
      latestUpdate: sorted[sorted.length - 1].snippet || '',
    };
  }

  /**
   * Generate a brief (1-2 sentence) summary for inbox display
   */
  async generateBrief(message: Message): Promise<string> {
    const content = message.bodyText || this.stripHtml(message.bodyHtml || '');
    const firstParagraph = content.split('\n\n')[0] || content;

    // Simple extraction - first meaningful sentence
    const sentences = firstParagraph.split(/[.!?]+/).filter((s) => s.trim().length > 20);
    if (sentences.length > 0) {
      return sentences[0].trim().slice(0, 150) + (sentences[0].length > 150 ? '...' : '');
    }

    return content.slice(0, 150) + (content.length > 150 ? '...' : '');
  }

  // ============================================================================
  // Private Helpers
  // ============================================================================

  private stripHtml(html: string): string {
    return html
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private extractKeyPoints(content: string): string[] {
    const points: string[] = [];

    // Look for bullet points or numbered lists
    const listItems = content.match(/^[\s]*[-•*]\s+(.+)$/gm);
    if (listItems) {
      points.push(...listItems.map((item) => item.replace(/^[\s]*[-•*]\s+/, '').trim()));
    }

    // Look for sentences with key indicators
    const keyIndicators = ['important', 'deadline', 'please', 'need', 'must', 'required', 'urgent'];
    const sentences = content.split(/[.!?]+/);
    for (const sentence of sentences) {
      const lower = sentence.toLowerCase();
      if (keyIndicators.some((indicator) => lower.includes(indicator))) {
        const trimmed = sentence.trim();
        if (trimmed.length > 20 && trimmed.length < 200) {
          points.push(trimmed);
        }
      }
    }

    return [...new Set(points)].slice(0, 5);
  }

  private extractActionItems(content: string): string[] {
    const actions: string[] = [];

    // Common action patterns
    const actionPatterns = [
      /please\s+(\w+\s+){1,5}/gi,
      /could you\s+(\w+\s+){1,5}/gi,
      /can you\s+(\w+\s+){1,5}/gi,
      /need to\s+(\w+\s+){1,5}/gi,
      /by\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}\/\d{1,2})/gi,
    ];

    for (const pattern of actionPatterns) {
      const matches = content.match(pattern);
      if (matches) {
        actions.push(...matches.map((m) => m.trim()));
      }
    }

    return [...new Set(actions)].slice(0, 5);
  }

  private detectSentiment(content: string): 'positive' | 'neutral' | 'negative' | 'urgent' {
    const lower = content.toLowerCase();

    // Urgent indicators
    if (lower.includes('urgent') || lower.includes('asap') || lower.includes('immediately')) {
      return 'urgent';
    }

    // Positive indicators
    const positiveWords = ['thank', 'great', 'excellent', 'happy', 'pleased', 'congratulations'];
    const positiveCount = positiveWords.filter((w) => lower.includes(w)).length;

    // Negative indicators
    const negativeWords = ['sorry', 'unfortunately', 'issue', 'problem', 'concern', 'disappointed'];
    const negativeCount = negativeWords.filter((w) => lower.includes(w)).length;

    if (positiveCount > negativeCount) return 'positive';
    if (negativeCount > positiveCount) return 'negative';
    return 'neutral';
  }

  private generateSummary(message: Message, content: string): string {
    const from = message.from[0]?.name || message.from[0]?.address || 'Someone';
    const subject = message.subject;
    const brief = content.slice(0, 200).replace(/\s+/g, ' ').trim();

    return `${from} sent an email about "${subject}". ${brief}...`;
  }

  private generateThreadSummary(messages: Message[]): string {
    const first = messages[0];
    const last = messages[messages.length - 1];
    const participants = new Set<string>();
    messages.forEach((m) => m.from.forEach((a) => participants.add(a.name || a.address)));

    return `Thread "${first.subject}" with ${messages.length} messages between ${Array.from(participants).slice(0, 3).join(', ')}${participants.size > 3 ? ' and others' : ''}. Most recent message from ${last.from[0]?.name || last.from[0]?.address}.`;
  }
}

// ============================================================================
// Types
// ============================================================================

export interface ThreadSummary {
  messageCount: number;
  participants: string[];
  dateRange: {
    start: Date;
    end: Date;
  };
  summary: string;
  keyPoints: string[];
  actionItems: string[];
  latestUpdate: string;
}
