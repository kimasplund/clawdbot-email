import type { Message, MessageHeaders } from '../types/index.js';

/**
 * Email metrics service using TimescaleDB
 *
 * Tracks email volume, response times, and correspondent activity over time.
 * Uses TimescaleDB hypertables for efficient time-series queries.
 */
export class EmailMetrics {
  private pool: PgPool | null = null;
  private accountId: string;
  private initialized = false;

  constructor(accountId: string) {
    this.accountId = accountId;
  }

  /**
   * Initialize with a PostgreSQL/TimescaleDB connection pool
   */
  async initialize(pool: PgPool): Promise<void> {
    this.pool = pool;
    await this.ensureSchema();
    this.initialized = true;
  }

  /**
   * Create required tables and hypertables if they don't exist
   */
  private async ensureSchema(): Promise<void> {
    if (!this.pool) throw new Error('Pool not initialized');

    // Email events hypertable - main time-series data
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS email_events (
        time TIMESTAMPTZ NOT NULL,
        account_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        message_id TEXT,
        folder TEXT,
        from_address TEXT,
        to_addresses TEXT[],
        subject TEXT,
        thread_id TEXT,
        response_time_seconds INTEGER,
        word_count INTEGER,
        has_attachments BOOLEAN DEFAULT FALSE,
        is_read BOOLEAN DEFAULT FALSE,
        is_flagged BOOLEAN DEFAULT FALSE
      );
    `);

    // Try to convert to hypertable (will fail gracefully if already done or not TimescaleDB)
    try {
      await this.pool.query(`
        SELECT create_hypertable('email_events', 'time', if_not_exists => TRUE);
      `);
    } catch {
      // Not TimescaleDB or already a hypertable - that's fine
    }

    // Correspondent stats table for aggregated metrics
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS correspondent_stats (
        account_id TEXT NOT NULL,
        email_address TEXT NOT NULL,
        display_name TEXT,
        messages_sent INTEGER DEFAULT 0,
        messages_received INTEGER DEFAULT 0,
        avg_response_time_seconds INTEGER,
        last_sent TIMESTAMPTZ,
        last_received TIMESTAMPTZ,
        first_contact TIMESTAMPTZ,
        PRIMARY KEY (account_id, email_address)
      );
    `);

    // Create indexes for common queries
    await this.pool.query(`
      CREATE INDEX IF NOT EXISTS idx_email_events_account 
      ON email_events (account_id, time DESC);
    `);
    await this.pool.query(`
      CREATE INDEX IF NOT EXISTS idx_email_events_from 
      ON email_events (from_address, time DESC);
    `);
    await this.pool.query(`
      CREATE INDEX IF NOT EXISTS idx_email_events_thread 
      ON email_events (thread_id, time DESC) WHERE thread_id IS NOT NULL;
    `);
  }

  /**
   * Record an incoming email event
   */
  async recordReceived(message: Message | MessageHeaders): Promise<void> {
    this.checkInitialized();

    const fromAddress = message.from[0]?.address || 'unknown';
    const toAddresses = message.to.map((a) => a.address);
    const wordCount = 'bodyText' in message && message.bodyText
      ? message.bodyText.split(/\s+/).length
      : 0;
    const hasAttachments = 'attachments' in message && message.attachments.length > 0;

    await this.pool!.query(
      `INSERT INTO email_events 
       (time, account_id, event_type, message_id, folder, from_address, to_addresses, 
        subject, thread_id, word_count, has_attachments, is_read, is_flagged)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        message.date,
        this.accountId,
        'received',
        message.messageId || null,
        'folder' in message ? message.folder : 'INBOX',
        fromAddress,
        toAddresses,
        message.subject,
        'threadId' in message ? message.threadId : null,
        wordCount,
        hasAttachments,
        message.flags.seen,
        message.flags.flagged,
      ]
    );

    // Update correspondent stats
    await this.updateCorrespondentStats(fromAddress, message.from[0]?.name, 'received', message.date);
  }

  /**
   * Record an outgoing email event
   */
  async recordSent(
    message: Message | MessageHeaders,
    inReplyTo?: { messageId: string; sentAt: Date }
  ): Promise<void> {
    this.checkInitialized();

    const toAddresses = message.to.map((a) => a.address);
    const wordCount = 'bodyText' in message && message.bodyText
      ? message.bodyText.split(/\s+/).length
      : 0;

    // Calculate response time if this is a reply
    let responseTimeSeconds: number | null = null;
    if (inReplyTo?.sentAt) {
      responseTimeSeconds = Math.floor((message.date.getTime() - inReplyTo.sentAt.getTime()) / 1000);
    }

    await this.pool!.query(
      `INSERT INTO email_events 
       (time, account_id, event_type, message_id, folder, from_address, to_addresses, 
        subject, thread_id, response_time_seconds, word_count, has_attachments)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        message.date,
        this.accountId,
        'sent',
        message.messageId || null,
        'folder' in message ? message.folder : 'Sent',
        message.from[0]?.address || this.accountId,
        toAddresses,
        message.subject,
        'threadId' in message ? message.threadId : null,
        responseTimeSeconds,
        wordCount,
        'attachments' in message && message.attachments.length > 0,
      ]
    );

    // Update correspondent stats for each recipient
    for (const addr of message.to) {
      await this.updateCorrespondentStats(addr.address, addr.name, 'sent', message.date);
    }
  }

  /**
   * Update aggregated correspondent statistics
   */
  private async updateCorrespondentStats(
    email: string,
    displayName: string | undefined,
    direction: 'sent' | 'received',
    timestamp: Date
  ): Promise<void> {
    const sentCol = direction === 'sent' ? 'messages_sent' : 'messages_received';
    const timeCol = direction === 'sent' ? 'last_sent' : 'last_received';

    await this.pool!.query(
      `INSERT INTO correspondent_stats (account_id, email_address, display_name, ${sentCol}, ${timeCol}, first_contact)
       VALUES ($1, $2, $3, 1, $4, $4)
       ON CONFLICT (account_id, email_address) DO UPDATE SET
         display_name = COALESCE(EXCLUDED.display_name, correspondent_stats.display_name),
         ${sentCol} = correspondent_stats.${sentCol} + 1,
         ${timeCol} = GREATEST(correspondent_stats.${timeCol}, EXCLUDED.${timeCol})`,
      [this.accountId, email.toLowerCase(), displayName || null, timestamp]
    );
  }

  // ==========================================================================
  // Query Methods
  // ==========================================================================

  /**
   * Get email volume over time
   */
  async getVolumeOverTime(options: TimeRangeOptions = {}): Promise<VolumeData[]> {
    this.checkInitialized();

    const { since, until, interval = '1 day' } = options;
    const params: unknown[] = [this.accountId];
    let whereClause = 'WHERE account_id = $1';

    if (since) {
      params.push(since);
      whereClause += ` AND time >= $${params.length}`;
    }
    if (until) {
      params.push(until);
      whereClause += ` AND time <= $${params.length}`;
    }

    const result = await this.pool!.query<VolumeRow>(
      `SELECT 
         time_bucket($${params.length + 1}, time) AS bucket,
         COUNT(*) FILTER (WHERE event_type = 'received') AS received,
         COUNT(*) FILTER (WHERE event_type = 'sent') AS sent
       FROM email_events
       ${whereClause}
       GROUP BY bucket
       ORDER BY bucket DESC`,
      [...params, interval]
    );

    return result.rows.map((row) => ({
      time: row.bucket,
      received: parseInt(row.received, 10),
      sent: parseInt(row.sent, 10),
    }));
  }

  /**
   * Get busiest correspondents
   */
  async getBusiestCorrespondents(options: {
    limit?: number;
    direction?: 'sent' | 'received' | 'both';
  } = {}): Promise<CorrespondentStats[]> {
    this.checkInitialized();

    const { limit = 10, direction = 'both' } = options;

    let orderBy: string;
    switch (direction) {
      case 'sent':
        orderBy = 'messages_sent DESC';
        break;
      case 'received':
        orderBy = 'messages_received DESC';
        break;
      default:
        orderBy = '(messages_sent + messages_received) DESC';
    }

    const result = await this.pool!.query<CorrespondentRow>(
      `SELECT 
         email_address,
         display_name,
         messages_sent,
         messages_received,
         avg_response_time_seconds,
         last_sent,
         last_received,
         first_contact
       FROM correspondent_stats
       WHERE account_id = $1
       ORDER BY ${orderBy}
       LIMIT $2`,
      [this.accountId, limit]
    );

    return result.rows.map((row) => ({
      email: row.email_address,
      name: row.display_name,
      messagesSent: row.messages_sent,
      messagesReceived: row.messages_received,
      avgResponseTimeSeconds: row.avg_response_time_seconds,
      lastSent: row.last_sent,
      lastReceived: row.last_received,
      firstContact: row.first_contact,
    }));
  }

  /**
   * Get average response times
   */
  async getResponseTimeStats(options: TimeRangeOptions = {}): Promise<ResponseTimeStats> {
    this.checkInitialized();

    const { since, until } = options;
    const params: unknown[] = [this.accountId];
    let whereClause = 'WHERE account_id = $1 AND response_time_seconds IS NOT NULL';

    if (since) {
      params.push(since);
      whereClause += ` AND time >= $${params.length}`;
    }
    if (until) {
      params.push(until);
      whereClause += ` AND time <= $${params.length}`;
    }

    const result = await this.pool!.query<ResponseTimeRow>(
      `SELECT 
         AVG(response_time_seconds) AS avg_seconds,
         MIN(response_time_seconds) AS min_seconds,
         MAX(response_time_seconds) AS max_seconds,
         PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY response_time_seconds) AS median_seconds,
         COUNT(*) AS total_responses
       FROM email_events
       ${whereClause}`,
      params
    );

    const row = result.rows[0];
    return {
      avgSeconds: row?.avg_seconds ? parseFloat(row.avg_seconds) : null,
      minSeconds: row?.min_seconds,
      maxSeconds: row?.max_seconds,
      medianSeconds: row?.median_seconds ? parseFloat(row.median_seconds) : null,
      totalResponses: row?.total_responses || 0,
    };
  }

  /**
   * Get hourly activity pattern (which hours are busiest)
   */
  async getHourlyPattern(options: TimeRangeOptions = {}): Promise<HourlyPattern[]> {
    this.checkInitialized();

    const { since, until } = options;
    const params: unknown[] = [this.accountId];
    let whereClause = 'WHERE account_id = $1';

    if (since) {
      params.push(since);
      whereClause += ` AND time >= $${params.length}`;
    }
    if (until) {
      params.push(until);
      whereClause += ` AND time <= $${params.length}`;
    }

    const result = await this.pool!.query<HourlyRow>(
      `SELECT 
         EXTRACT(HOUR FROM time) AS hour,
         COUNT(*) FILTER (WHERE event_type = 'received') AS received,
         COUNT(*) FILTER (WHERE event_type = 'sent') AS sent
       FROM email_events
       ${whereClause}
       GROUP BY hour
       ORDER BY hour`,
      params
    );

    return result.rows.map((row) => ({
      hour: parseInt(row.hour, 10),
      received: parseInt(row.received, 10),
      sent: parseInt(row.sent, 10),
    }));
  }

  /**
   * Get summary statistics for dashboard
   */
  async getDashboardStats(options: TimeRangeOptions = {}): Promise<DashboardStats> {
    this.checkInitialized();

    const { since, until } = options;
    const params: unknown[] = [this.accountId];
    let whereClause = 'WHERE account_id = $1';

    if (since) {
      params.push(since);
      whereClause += ` AND time >= $${params.length}`;
    }
    if (until) {
      params.push(until);
      whereClause += ` AND time <= $${params.length}`;
    }

    const result = await this.pool!.query<DashboardRow>(
      `SELECT 
         COUNT(*) FILTER (WHERE event_type = 'received') AS total_received,
         COUNT(*) FILTER (WHERE event_type = 'sent') AS total_sent,
         COUNT(DISTINCT from_address) FILTER (WHERE event_type = 'received') AS unique_senders,
         COUNT(DISTINCT UNNEST(to_addresses)) FILTER (WHERE event_type = 'sent') AS unique_recipients,
         AVG(word_count) AS avg_word_count,
         COUNT(*) FILTER (WHERE has_attachments) AS with_attachments
       FROM email_events
       ${whereClause}`,
      params
    );

    const row = result.rows[0];
    return {
      totalReceived: parseInt(row?.total_received || '0', 10),
      totalSent: parseInt(row?.total_sent || '0', 10),
      uniqueSenders: parseInt(row?.unique_senders || '0', 10),
      uniqueRecipients: parseInt(row?.unique_recipients || '0', 10),
      avgWordCount: row?.avg_word_count ? parseFloat(row.avg_word_count) : null,
      withAttachments: parseInt(row?.with_attachments || '0', 10),
    };
  }

  /**
   * Get thread activity (messages per thread over time)
   */
  async getThreadActivity(threadId: string): Promise<ThreadActivity[]> {
    this.checkInitialized();

    const result = await this.pool!.query<ThreadActivityRow>(
      `SELECT 
         time,
         event_type,
         from_address,
         subject,
         word_count
       FROM email_events
       WHERE account_id = $1 AND thread_id = $2
       ORDER BY time ASC`,
      [this.accountId, threadId]
    );

    return result.rows.map((row) => ({
      time: row.time,
      type: row.event_type as 'sent' | 'received',
      from: row.from_address,
      subject: row.subject,
      wordCount: row.word_count,
    }));
  }

  private checkInitialized(): void {
    if (!this.initialized || !this.pool) {
      throw new Error('EmailMetrics not initialized. Call initialize() first.');
    }
  }
}

// ==========================================================================
// Types
// ==========================================================================

export interface TimeRangeOptions {
  since?: Date;
  until?: Date;
  interval?: string;
}

export interface VolumeData {
  time: Date;
  received: number;
  sent: number;
}

export interface CorrespondentStats {
  email: string;
  name: string | null;
  messagesSent: number;
  messagesReceived: number;
  avgResponseTimeSeconds: number | null;
  lastSent: Date | null;
  lastReceived: Date | null;
  firstContact: Date;
}

export interface ResponseTimeStats {
  avgSeconds: number | null;
  minSeconds: number | null;
  maxSeconds: number | null;
  medianSeconds: number | null;
  totalResponses: number;
}

export interface HourlyPattern {
  hour: number;
  received: number;
  sent: number;
}

export interface DashboardStats {
  totalReceived: number;
  totalSent: number;
  uniqueSenders: number;
  uniqueRecipients: number;
  avgWordCount: number | null;
  withAttachments: number;
}

export interface ThreadActivity {
  time: Date;
  type: 'sent' | 'received';
  from: string;
  subject: string;
  wordCount: number;
}

// PostgreSQL pool interface (compatible with node-postgres)
interface PgPool {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: unknown[]
  ): Promise<{ rows: T[] }>;
}

// Row types for query results - use index signature for pg compatibility
interface VolumeRow extends Record<string, unknown> {
  bucket: Date;
  received: string;
  sent: string;
}

interface CorrespondentRow extends Record<string, unknown> {
  email_address: string;
  display_name: string | null;
  messages_sent: number;
  messages_received: number;
  avg_response_time_seconds: number | null;
  last_sent: Date | null;
  last_received: Date | null;
  first_contact: Date;
}

interface ResponseTimeRow extends Record<string, unknown> {
  avg_seconds: string | null;
  min_seconds: number | null;
  max_seconds: number | null;
  median_seconds: string | null;
  total_responses: number;
}

interface HourlyRow extends Record<string, unknown> {
  hour: string;
  received: string;
  sent: string;
}

interface DashboardRow extends Record<string, unknown> {
  total_received: string;
  total_sent: string;
  unique_senders: string;
  unique_recipients: string;
  avg_word_count: string | null;
  with_attachments: string;
}

interface ThreadActivityRow extends Record<string, unknown> {
  time: Date;
  event_type: string;
  from_address: string;
  subject: string;
  word_count: number;
}
