import type { Message, MessageHeaders, TriageAction, TriageSuggestion } from '../types/index.js';

/**
 * AI-powered email triage service
 *
 * Analyzes incoming emails and suggests actions based on:
 * - Sender importance and history
 * - Content urgency and sentiment
 * - User-defined rules and patterns
 * - Learning from past triage decisions
 */
export class EmailTriager {
  private rules: TriageRule[] = [];
  private senderScores: Map<string, number> = new Map();
  private learnedPatterns: LearnedPattern[] = [];

  /**
   * Triage a single message
   */
  async triageMessage(message: Message | MessageHeaders): Promise<TriageSuggestion> {
    const scores = this.calculateScores(message);
    const suggestedAction = this.determineBestAction(scores);
    const suggestedLabels = this.suggestLabels(message);

    return {
      messageUid: message.uid,
      priority: scores.priority,
      suggestedAction,
      suggestedLabels,
      reasoning: this.buildReasoning(scores),
      confidence: scores.confidence,
    };
  }

  /**
   * Batch triage multiple messages
   */
  async triageBatch(messages: (Message | MessageHeaders)[]): Promise<TriageSuggestion[]> {
    return Promise.all(messages.map((msg) => this.triageMessage(msg)));
  }

  /**
   * Learn from user's triage decision
   */
  async learnFromDecision(
    message: Message | MessageHeaders,
    actualAction: TriageAction,
    actualLabels: string[]
  ): Promise<void> {
    const senderAddress = message.from[0]?.address;
    if (senderAddress) {
      // Update sender score based on action
      const currentScore = this.senderScores.get(senderAddress) || 50;
      const adjustment = this.getScoreAdjustment(actualAction);
      this.senderScores.set(senderAddress, Math.max(0, Math.min(100, currentScore + adjustment)));
    }

    // Store learned pattern
    this.learnedPatterns.push({
      subjectPattern: this.extractPattern(message.subject),
      senderPattern: senderAddress || '',
      action: actualAction,
      labels: actualLabels,
      timestamp: new Date(),
    });

    // Trim old patterns (keep last 1000)
    if (this.learnedPatterns.length > 1000) {
      this.learnedPatterns = this.learnedPatterns.slice(-1000);
    }
  }

  /**
   * Add a triage rule
   */
  addRule(rule: TriageRule): void {
    this.rules.push(rule);
    this.rules.sort((a, b) => b.priority - a.priority);
  }

  /**
   * Remove a triage rule by ID
   */
  removeRule(ruleId: string): boolean {
    const index = this.rules.findIndex((r) => r.id === ruleId);
    if (index !== -1) {
      this.rules.splice(index, 1);
      return true;
    }
    return false;
  }

  /**
   * Get all triage rules
   */
  getRules(): TriageRule[] {
    return [...this.rules];
  }

  // ============================================================================
  // Private Helpers
  // ============================================================================

  private calculateScores(message: Message | MessageHeaders): TriageScores {
    const senderScore = this.calculateSenderScore(message);
    const urgencyScore = this.calculateUrgencyScore(message);
    const contentScore = this.calculateContentScore(message);
    const ruleScore = this.calculateRuleScore(message);

    // Weighted combination
    const priority = Math.round(
      senderScore * 0.3 +
      urgencyScore * 0.3 +
      contentScore * 0.2 +
      ruleScore * 0.2
    );

    // Confidence based on data quality
    const confidence = this.calculateConfidence(message, {
      senderScore,
      urgencyScore,
      contentScore,
      ruleScore,
    });

    return {
      senderScore,
      urgencyScore,
      contentScore,
      ruleScore,
      priority: Math.max(1, Math.min(100, priority)),
      confidence,
    };
  }

  private calculateSenderScore(message: Message | MessageHeaders): number {
    const senderAddress = message.from[0]?.address;
    if (!senderAddress) return 50;

    // Check learned sender scores
    const learnedScore = this.senderScores.get(senderAddress);
    if (learnedScore !== undefined) {
      return learnedScore;
    }

    // Default heuristics
    let score = 50;

    // Known domains get slight boost
    const domain = senderAddress.split('@')[1]?.toLowerCase();
    if (domain) {
      if (domain.endsWith('.gov') || domain.endsWith('.edu')) {
        score += 10;
      }
      // Penalize suspicious domains
      if (domain.includes('noreply') || domain.includes('donotreply')) {
        score -= 10;
      }
    }

    return score;
  }

  private calculateUrgencyScore(message: Message | MessageHeaders): number {
    let score = 50;
    const subject = message.subject.toLowerCase();

    // Urgent keywords
    const urgentKeywords = ['urgent', 'asap', 'immediately', 'critical', 'emergency'];
    for (const keyword of urgentKeywords) {
      if (subject.includes(keyword)) {
        score += 20;
        break;
      }
    }

    // Time-sensitive keywords
    const timeSensitive = ['deadline', 'due', 'expires', 'today', 'tomorrow', 'eod', 'eow'];
    for (const keyword of timeSensitive) {
      if (subject.includes(keyword)) {
        score += 10;
        break;
      }
    }

    // Low priority indicators
    const lowPriority = ['newsletter', 'digest', 'weekly', 'monthly', 'unsubscribe'];
    for (const keyword of lowPriority) {
      if (subject.includes(keyword)) {
        score -= 20;
        break;
      }
    }

    return Math.max(0, Math.min(100, score));
  }

  private calculateContentScore(message: Message | MessageHeaders): number {
    let score = 50;

    // Check for action indicators in subject
    const subject = message.subject.toLowerCase();
    const actionIndicators = ['action required', 'please review', 'approval needed', 'response needed'];
    for (const indicator of actionIndicators) {
      if (subject.includes(indicator)) {
        score += 15;
        break;
      }
    }

    // Check for FYI/informational
    const fyi = ['fyi', 'for your information', 'no action', 'auto-generated'];
    for (const indicator of fyi) {
      if (subject.includes(indicator)) {
        score -= 15;
        break;
      }
    }

    // Flagged messages get a boost
    if (message.flags.flagged) {
      score += 20;
    }

    return Math.max(0, Math.min(100, score));
  }

  private calculateRuleScore(message: Message | MessageHeaders): number {
    for (const rule of this.rules) {
      if (this.matchesRule(message, rule)) {
        return rule.priority;
      }
    }
    return 50; // Default neutral
  }

  private matchesRule(message: Message | MessageHeaders, rule: TriageRule): boolean {
    // Check sender match
    if (rule.conditions.from) {
      const senderAddress = message.from[0]?.address?.toLowerCase() || '';
      if (!senderAddress.includes(rule.conditions.from.toLowerCase())) {
        return false;
      }
    }

    // Check subject match
    if (rule.conditions.subject) {
      if (!message.subject.toLowerCase().includes(rule.conditions.subject.toLowerCase())) {
        return false;
      }
    }

    // Check regex patterns
    if (rule.conditions.subjectPattern) {
      try {
        const regex = new RegExp(rule.conditions.subjectPattern, 'i');
        if (!regex.test(message.subject)) {
          return false;
        }
      } catch {
        // Invalid regex, skip
        return false;
      }
    }

    return true;
  }

  private calculateConfidence(
    message: Message | MessageHeaders,
    scores: Omit<TriageScores, 'priority' | 'confidence'>
  ): number {
    let confidence = 70; // Base confidence

    // More data = higher confidence
    const senderAddress = message.from[0]?.address;
    if (senderAddress && this.senderScores.has(senderAddress)) {
      confidence += 10; // Known sender
    }

    // Rule match = higher confidence
    if (scores.ruleScore !== 50) {
      confidence += 10; // Rule matched
    }

    // Strong signals = higher confidence
    const signalStrength = Math.abs(scores.urgencyScore - 50) + Math.abs(scores.contentScore - 50);
    confidence += Math.min(10, signalStrength / 5);

    return Math.min(95, confidence);
  }

  private determineBestAction(scores: TriageScores): TriageAction {
    if (scores.priority >= 80) {
      return 'reply';
    } else if (scores.priority >= 60) {
      return 'read';
    } else if (scores.priority >= 40) {
      return 'archive';
    } else if (scores.priority >= 20) {
      return 'snooze';
    } else {
      return 'delete';
    }
  }

  private suggestLabels(message: Message | MessageHeaders): string[] {
    const labels: string[] = [];
    const subject = message.subject.toLowerCase();

    // Category detection
    if (subject.includes('invoice') || subject.includes('receipt') || subject.includes('payment')) {
      labels.push('finance');
    }
    if (subject.includes('meeting') || subject.includes('calendar') || subject.includes('invite')) {
      labels.push('meetings');
    }
    if (subject.includes('project') || subject.includes('task') || subject.includes('todo')) {
      labels.push('work');
    }
    if (subject.includes('newsletter') || subject.includes('update') || subject.includes('digest')) {
      labels.push('newsletters');
    }

    // Check learned patterns
    for (const pattern of this.learnedPatterns) {
      if (this.matchesPattern(message, pattern)) {
        labels.push(...pattern.labels);
      }
    }

    // Deduplicate
    return [...new Set(labels)];
  }

  private matchesPattern(message: Message | MessageHeaders, pattern: LearnedPattern): boolean {
    if (pattern.senderPattern) {
      const senderAddress = message.from[0]?.address || '';
      if (!senderAddress.includes(pattern.senderPattern)) {
        return false;
      }
    }
    if (pattern.subjectPattern) {
      if (!message.subject.toLowerCase().includes(pattern.subjectPattern.toLowerCase())) {
        return false;
      }
    }
    return true;
  }

  private buildReasoning(scores: TriageScores): string {
    const reasons: string[] = [];

    if (scores.senderScore >= 70) {
      reasons.push('Important sender');
    } else if (scores.senderScore <= 30) {
      reasons.push('Low-priority sender');
    }

    if (scores.urgencyScore >= 70) {
      reasons.push('Urgent content');
    } else if (scores.urgencyScore <= 30) {
      reasons.push('Non-urgent');
    }

    if (scores.contentScore >= 70) {
      reasons.push('Action required');
    } else if (scores.contentScore <= 30) {
      reasons.push('Informational only');
    }

    if (scores.ruleScore !== 50) {
      reasons.push('Matches triage rule');
    }

    return reasons.length > 0 ? reasons.join('; ') : 'Standard priority';
  }

  private getScoreAdjustment(action: TriageAction): number {
    switch (action) {
      case 'reply':
        return 10;
      case 'read':
        return 5;
      case 'archive':
        return 0;
      case 'snooze':
        return -5;
      case 'delete':
        return -10;
      default:
        return 0;
    }
  }

  private extractPattern(subject: string): string {
    // Extract a simple pattern from subject
    // Remove specific numbers, dates, names
    return subject
      .toLowerCase()
      .replace(/\d+/g, '#')
      .replace(/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/gi, 'DAY')
      .replace(/\b(january|february|march|april|may|june|july|august|september|october|november|december)\b/gi, 'MONTH')
      .slice(0, 50);
  }
}

// ============================================================================
// Types
// ============================================================================

export interface TriageRule {
  id: string;
  name: string;
  conditions: {
    from?: string;
    to?: string;
    subject?: string;
    subjectPattern?: string;
  };
  action: TriageAction;
  labels: string[];
  priority: number;
}

interface TriageScores {
  senderScore: number;
  urgencyScore: number;
  contentScore: number;
  ruleScore: number;
  priority: number;
  confidence: number;
}

interface LearnedPattern {
  subjectPattern: string;
  senderPattern: string;
  action: TriageAction;
  labels: string[];
  timestamp: Date;
}
