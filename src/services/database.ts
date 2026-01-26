import type { Message } from '../types/index.js';
import { EmailIndexer, type SearchResult } from './indexer.js';
import { EmailMetrics, type DashboardStats, type CorrespondentStats } from './metrics.js';
import {
  EmailRelationships,
  type ContactRanking,
  type IntroductionPath,
  type NetworkStats,
} from './relationships.js';

/**
 * Unified database service for email analytics
 *
 * Coordinates ChromaDB (semantic search), TimescaleDB (metrics),
 * and Neo4j (relationships) for comprehensive email intelligence.
 */
export class EmailDatabaseService {
  private indexer: EmailIndexer;
  private metrics: EmailMetrics;
  private relationships: EmailRelationships;
  private initialized = false;

  constructor(accountId: string) {
    this.indexer = new EmailIndexer(accountId);
    this.metrics = new EmailMetrics(accountId);
    this.relationships = new EmailRelationships(accountId);
  }

  /**
   * Initialize all database connections
   */
  async initialize(config: DatabaseConfig): Promise<void> {
    const errors: string[] = [];

    // Initialize ChromaDB (semantic search)
    if (config.chromaClient) {
      try {
        await this.indexer.initialize(config.chromaClient);
      } catch (err) {
        errors.push(`ChromaDB: ${err instanceof Error ? err.message : 'unknown error'}`);
      }
    }

    // Initialize TimescaleDB (metrics)
    if (config.pgPool) {
      try {
        await this.metrics.initialize(config.pgPool);
      } catch (err) {
        errors.push(`TimescaleDB: ${err instanceof Error ? err.message : 'unknown error'}`);
      }
    }

    // Initialize Neo4j (relationships)
    if (config.neo4jDriver) {
      try {
        await this.relationships.initialize(config.neo4jDriver);
      } catch (err) {
        errors.push(`Neo4j: ${err instanceof Error ? err.message : 'unknown error'}`);
      }
    }

    if (errors.length > 0) {
      throw new Error(`Database initialization errors: ${errors.join('; ')}`);
    }

    this.initialized = true;
  }

  /**
   * Index a message across all databases
   *
   * This is the main entry point for processing emails.
   * Call this when a new email is received or synced.
   */
  async processEmail(
    message: Message,
    options: ProcessOptions = {}
  ): Promise<ProcessResult> {
    const result: ProcessResult = {
      indexed: false,
      metricsRecorded: false,
      relationshipsUpdated: false,
      errors: [],
    };

    // Index for semantic search
    try {
      await this.indexer.indexMessages([message]);
      result.indexed = true;
    } catch (err) {
      result.errors.push(`indexer: ${err instanceof Error ? err.message : 'unknown'}`);
    }

    // Record metrics
    try {
      if (options.direction === 'sent') {
        await this.metrics.recordSent(message, options.inReplyTo);
      } else {
        await this.metrics.recordReceived(message);
      }
      result.metricsRecorded = true;
    } catch (err) {
      result.errors.push(`metrics: ${err instanceof Error ? err.message : 'unknown'}`);
    }

    // Update relationship graph
    try {
      await this.relationships.indexEmail(message);
      result.relationshipsUpdated = true;
    } catch (err) {
      result.errors.push(`relationships: ${err instanceof Error ? err.message : 'unknown'}`);
    }

    return result;
  }

  /**
   * Batch process multiple emails
   */
  async processBatch(
    messages: Message[],
    options: BatchProcessOptions = {}
  ): Promise<BatchResult> {
    const startTime = Date.now();
    const results: ProcessResult[] = [];

    // Index all at once for efficiency
    try {
      await this.indexer.indexMessages(messages);
    } catch (err) {
      // Fall back to individual indexing
      for (const msg of messages) {
        try {
          await this.indexer.indexMessages([msg]);
        } catch {
          // Continue
        }
      }
    }

    // Process each message for metrics and relationships
    for (const message of messages) {
      const direction = options.getDirection?.(message) || 'received';
      const result = await this.processEmail(message, { direction, skipIndex: true });
      results.push(result);

      // Rate limiting for Neo4j
      if (options.delayMs) {
        await new Promise((resolve) => setTimeout(resolve, options.delayMs));
      }
    }

    return {
      totalProcessed: messages.length,
      successful: results.filter((r) => r.errors.length === 0).length,
      failed: results.filter((r) => r.errors.length > 0).length,
      durationMs: Date.now() - startTime,
      errors: results.flatMap((r) => r.errors),
    };
  }

  // ==========================================================================
  // Unified Query Methods
  // ==========================================================================

  /**
   * Semantic search across emails
   */
  async search(query: string, options: SearchOptions = {}): Promise<SearchResult[]> {
    return this.indexer.search(query, options);
  }

  /**
   * Get comprehensive contact profile
   */
  async getContactProfile(email: string): Promise<ContactProfile> {
    const [
      networkStats,
      topRecipients,
      topSenders,
      correspondentStats,
    ] = await Promise.all([
      this.relationships.getNetworkStats(email),
      this.relationships.getTopRecipients(email, 5),
      this.relationships.getTopSenders(email, 5),
      this.metrics.getBusiestCorrespondents({ limit: 1, direction: 'both' })
        .then((stats) => stats.find((s) => s.email.toLowerCase() === email.toLowerCase())),
    ]);

    return {
      email,
      network: networkStats,
      topRecipients,
      topSenders,
      metrics: correspondentStats || null,
    };
  }

  /**
   * Get email analytics dashboard data
   */
  async getDashboard(options: DashboardOptions = {}): Promise<DashboardData> {
    const since = options.since || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const until = options.until || new Date();

    const [stats, volume, busiest, responseTime] = await Promise.all([
      this.metrics.getDashboardStats({ since, until }),
      this.metrics.getVolumeOverTime({ since, until, interval: options.interval || '1 day' }),
      this.metrics.getBusiestCorrespondents({ limit: 10 }),
      this.metrics.getResponseTimeStats({ since, until }),
    ]);

    return {
      period: { since, until },
      stats,
      volumeOverTime: volume,
      busiestCorrespondents: busiest,
      responseTime,
    };
  }

  /**
   * Find connection between two people
   */
  async findConnection(
    email1: string,
    email2: string
  ): Promise<ConnectionInfo | null> {
    const [path, mutual] = await Promise.all([
      this.relationships.getIntroductionPath(email1, email2),
      this.relationships.getMutualContacts(email1, email2),
    ]);

    if (!path && mutual.length === 0) return null;

    return {
      directPath: path,
      mutualContacts: mutual,
    };
  }

  /**
   * Smart email search - combines semantic search with relationship context
   */
  async smartSearch(query: string, options: SmartSearchOptions = {}): Promise<SmartSearchResult[]> {
    // Get semantic search results
    const searchResults = await this.search(query, { limit: options.limit || 20 });

    // Enrich with relationship data if requested
    if (options.includeRelationships) {
      const enriched: SmartSearchResult[] = [];

      for (const result of searchResults) {
        const senderRanking = await this.relationships
          .getTopRecipients(result.from, 1)
          .catch(() => []);

        enriched.push({
          ...result,
          senderNetworkSize: senderRanking.length > 0
            ? await this.relationships.getNetworkStats(result.from).then((s) => s.uniqueRecipients).catch(() => 0)
            : undefined,
        });
      }

      return enriched;
    }

    return searchResults.map((r) => ({ ...r }));
  }

  /**
   * Get thread analysis
   */
  async analyzeThread(threadId: string): Promise<ThreadAnalysis> {
    const [participants, activity] = await Promise.all([
      this.relationships.getThreadParticipants(threadId),
      this.metrics.getThreadActivity(threadId),
    ]);

    const totalMessages = activity.length;
    const duration = activity.length >= 2
      ? activity[activity.length - 1].time.getTime() - activity[0].time.getTime()
      : 0;

    return {
      threadId,
      participants,
      activity,
      stats: {
        totalMessages,
        participantCount: participants.length,
        durationMs: duration,
        avgResponseTimeMs: duration / Math.max(1, totalMessages - 1),
      },
    };
  }

  // ==========================================================================
  // Accessors
  // ==========================================================================

  getIndexer(): EmailIndexer {
    return this.indexer;
  }

  getMetrics(): EmailMetrics {
    return this.metrics;
  }

  getRelationships(): EmailRelationships {
    return this.relationships;
  }

  isInitialized(): boolean {
    return this.initialized;
  }
}

// ==========================================================================
// Types
// ==========================================================================

export interface DatabaseConfig {
  chromaClient?: ChromaClient;
  pgPool?: PgPool;
  neo4jDriver?: Neo4jDriver;
}

export interface ProcessOptions {
  direction?: 'sent' | 'received';
  inReplyTo?: { messageId: string; sentAt: Date };
  skipIndex?: boolean;
}

export interface ProcessResult {
  indexed: boolean;
  metricsRecorded: boolean;
  relationshipsUpdated: boolean;
  errors: string[];
}

export interface BatchProcessOptions {
  getDirection?: (message: Message) => 'sent' | 'received';
  delayMs?: number;
}

export interface BatchResult {
  totalProcessed: number;
  successful: number;
  failed: number;
  durationMs: number;
  errors: string[];
}

export interface SearchOptions {
  limit?: number;
  folder?: string;
  from?: string;
}

export interface ContactProfile {
  email: string;
  network: NetworkStats;
  topRecipients: ContactRanking[];
  topSenders: ContactRanking[];
  metrics: CorrespondentStats | null;
}

export interface DashboardOptions {
  since?: Date;
  until?: Date;
  interval?: string;
}

export interface DashboardData {
  period: { since: Date; until: Date };
  stats: DashboardStats;
  volumeOverTime: Array<{ time: Date; received: number; sent: number }>;
  busiestCorrespondents: CorrespondentStats[];
  responseTime: {
    avgSeconds: number | null;
    minSeconds: number | null;
    maxSeconds: number | null;
    medianSeconds: number | null;
    totalResponses: number;
  };
}

export interface ConnectionInfo {
  directPath: IntroductionPath | null;
  mutualContacts: Array<{ email: string; name: string | null; totalInteractions: number }>;
}

export interface SmartSearchOptions {
  limit?: number;
  includeRelationships?: boolean;
}

export interface SmartSearchResult extends SearchResult {
  senderNetworkSize?: number;
}

export interface ThreadAnalysis {
  threadId: string;
  participants: Array<{
    email: string;
    name: string | null;
    messageCount: number;
    firstMessage: Date;
    lastMessage: Date;
  }>;
  activity: Array<{
    time: Date;
    type: 'sent' | 'received';
    from: string;
    subject: string;
    wordCount: number;
  }>;
  stats: {
    totalMessages: number;
    participantCount: number;
    durationMs: number;
    avgResponseTimeMs: number;
  };
}

// Database client interfaces
interface ChromaClient {
  getOrCreateCollection(params: {
    name: string;
    metadata?: Record<string, unknown>;
  }): Promise<void>;
  addDocuments(params: {
    collectionName: string;
    documents: string[];
    metadatas?: Record<string, unknown>[];
    ids: string[];
  }): Promise<void>;
  queryDocuments(params: {
    collectionName: string;
    queryTexts: string[];
    nResults?: number;
    where?: Record<string, unknown>;
  }): Promise<{
    ids: string[][];
    metadatas?: Record<string, unknown>[][];
    distances?: number[][];
  }>;
  deleteDocuments(params: {
    collectionName: string;
    ids: string[];
  }): Promise<void>;
  getCollectionCount(params: { collectionName: string }): Promise<number>;
}

interface PgPool {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: unknown[]
  ): Promise<{ rows: T[] }>;
}

interface Neo4jDriver {
  session(): {
    run(query: string, parameters?: Record<string, unknown>): Promise<{
      records: Array<{ get(key: string): { toNumber(): number } & unknown }>;
    }>;
    close(): Promise<void>;
  };
}
