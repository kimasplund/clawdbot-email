import { describe, it, expect, beforeEach, vi } from 'vitest';
import { EmailMetrics } from '../src/services/metrics.js';
import { EmailRelationships } from '../src/services/relationships.js';
import { EmailDatabaseService } from '../src/services/database.js';
import type { Message } from '../src/types/index.js';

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
    bodyText: 'This is a test email body with some words.',
    attachments: [],
    labels: [],
    references: [],
    ...overrides,
  };
}

// ============================================================================
// Mock Database Clients
// ============================================================================

function createMockPgPool() {
  const queries: Array<{ text: string; values?: unknown[] }> = [];
  return {
    query: vi.fn(async (text: string, values?: unknown[]) => {
      queries.push({ text, values });
      // Return mock data based on query
      if (text.includes('time_bucket')) {
        return { rows: [{ bucket: new Date(), received: '5', sent: '3' }] };
      }
      if (text.includes('correspondent_stats')) {
        return {
          rows: [{
            email_address: 'test@example.com',
            display_name: 'Test User',
            messages_sent: 10,
            messages_received: 15,
            avg_response_time_seconds: 3600,
            last_sent: new Date(),
            last_received: new Date(),
            first_contact: new Date(),
          }],
        };
      }
      if (text.includes('AVG(response_time_seconds)')) {
        return {
          rows: [{
            avg_seconds: '3600',
            min_seconds: 60,
            max_seconds: 7200,
            median_seconds: '1800',
            total_responses: 25,
          }],
        };
      }
      if (text.includes('EXTRACT(HOUR')) {
        return { rows: [{ hour: '9', received: '10', sent: '5' }] };
      }
      if (text.includes('thread_id = $2')) {
        return {
          rows: [{
            time: new Date(),
            event_type: 'received',
            from_address: 'test@example.com',
            subject: 'Test',
            word_count: 50,
          }],
        };
      }
      return { rows: [] };
    }),
    queries,
  };
}

function createMockNeo4jDriver() {
  const runCalls: Array<{ query: string; params?: Record<string, unknown> }> = [];
  const closeCalls: number[] = [];

  // Create shared mock functions to track all calls
  const mockRun = vi.fn(async (query: string, params?: Record<string, unknown>) => {
    runCalls.push({ query, params });
    // Return mock data based on query type
    if (query.includes('EMAILS]->(recipient')) {
      return {
        records: [{
          get: (key: string) => {
            if (key === 'email') return 'recipient@example.com';
            if (key === 'name') return 'Recipient';
            if (key === 'count') return { toNumber: () => 5 };
            if (key === 'lastEmail') return '2024-01-15T10:00:00Z';
            return null;
          },
        }],
      };
    }
    if (query.includes('sender:Person)-[r:EMAILS]->(p:Person')) {
      return {
        records: [{
          get: (key: string) => {
            if (key === 'email') return 'sender@example.com';
            if (key === 'name') return 'Sender';
            if (key === 'count') return { toNumber: () => 8 };
            if (key === 'lastEmail') return '2024-01-15T10:00:00Z';
            return null;
          },
        }],
      };
    }
    if (query.includes('sentToCount')) {
      return {
        records: [{
          get: (key: string) => {
            if (key === 'sentToCount') return { toNumber: () => 10 };
            if (key === 'receivedFromCount') return { toNumber: () => 15 };
            if (key === 'totalSent') return { toNumber: () => 100 };
            if (key === 'totalReceived') return { toNumber: () => 150 };
            if (key === 'threadCount') return { toNumber: () => 25 };
            return { toNumber: () => 0 };
          },
        }],
      };
    }
    return { records: [] };
  });

  const mockClose = vi.fn(async () => {
    closeCalls.push(Date.now());
  });

  return {
    session: () => ({
      run: mockRun,
      close: mockClose,
    }),
    runCalls,
    closeCalls,
    mockRun,
    mockClose,
  };
}

// ============================================================================
// EmailMetrics Tests
// ============================================================================

describe('EmailMetrics', () => {
  let metrics: EmailMetrics;
  let mockPool: ReturnType<typeof createMockPgPool>;

  beforeEach(async () => {
    metrics = new EmailMetrics('test-account');
    mockPool = createMockPgPool();
    await metrics.initialize(mockPool);
  });

  describe('initialization', () => {
    it('should create required tables on init', async () => {
      expect(mockPool.query).toHaveBeenCalled();
      const createTableCalls = mockPool.queries.filter((q) =>
        q.text.includes('CREATE TABLE IF NOT EXISTS')
      );
      expect(createTableCalls.length).toBeGreaterThan(0);
    });

    it('should throw if not initialized', async () => {
      const uninitialized = new EmailMetrics('new-account');
      await expect(uninitialized.recordReceived(createMockMessage()))
        .rejects.toThrow('not initialized');
    });
  });

  describe('recordReceived', () => {
    it('should insert email event for received message', async () => {
      const message = createMockMessage();
      await metrics.recordReceived(message);

      const insertCalls = mockPool.queries.filter((q) =>
        q.text.includes('INSERT INTO email_events')
      );
      expect(insertCalls.length).toBeGreaterThan(0);
    });

    it('should update correspondent stats', async () => {
      const message = createMockMessage();
      await metrics.recordReceived(message);

      const statsCalls = mockPool.queries.filter((q) =>
        q.text.includes('INSERT INTO correspondent_stats')
      );
      expect(statsCalls.length).toBeGreaterThan(0);
    });
  });

  describe('recordSent', () => {
    it('should insert email event for sent message', async () => {
      const message = createMockMessage({
        folder: 'Sent',
      });
      await metrics.recordSent(message);

      const insertCalls = mockPool.queries.filter((q) =>
        q.text.includes('INSERT INTO email_events') &&
        q.values?.includes('sent')
      );
      expect(insertCalls.length).toBeGreaterThan(0);
    });

    it('should calculate response time when in reply to', async () => {
      const message = createMockMessage({
        date: new Date('2024-01-15T11:00:00Z'),
      });
      await metrics.recordSent(message, {
        messageId: '<original@example.com>',
        sentAt: new Date('2024-01-15T10:00:00Z'),
      });

      // Response time should be 1 hour = 3600 seconds
      const insertCall = mockPool.queries.find((q) =>
        q.text.includes('INSERT INTO email_events') && q.text.includes('response_time_seconds')
      );
      expect(insertCall).toBeDefined();
    });
  });

  describe('query methods', () => {
    it('should get volume over time', async () => {
      const result = await metrics.getVolumeOverTime({
        since: new Date('2024-01-01'),
        until: new Date('2024-01-31'),
      });

      expect(result.length).toBeGreaterThan(0);
      expect(result[0]).toHaveProperty('time');
      expect(result[0]).toHaveProperty('received');
      expect(result[0]).toHaveProperty('sent');
    });

    it('should get busiest correspondents', async () => {
      const result = await metrics.getBusiestCorrespondents({ limit: 5 });

      expect(result.length).toBeGreaterThan(0);
      expect(result[0]).toHaveProperty('email');
      expect(result[0]).toHaveProperty('messagesSent');
      expect(result[0]).toHaveProperty('messagesReceived');
    });

    it('should get response time stats', async () => {
      const result = await metrics.getResponseTimeStats();

      expect(result).toHaveProperty('avgSeconds');
      expect(result).toHaveProperty('totalResponses');
    });

    it('should get hourly pattern', async () => {
      const result = await metrics.getHourlyPattern();

      expect(result.length).toBeGreaterThan(0);
      expect(result[0]).toHaveProperty('hour');
      expect(result[0]).toHaveProperty('received');
      expect(result[0]).toHaveProperty('sent');
    });

    it('should get thread activity', async () => {
      const result = await metrics.getThreadActivity('thread-123');

      expect(result.length).toBeGreaterThan(0);
      expect(result[0]).toHaveProperty('time');
      expect(result[0]).toHaveProperty('type');
      expect(result[0]).toHaveProperty('from');
    });
  });
});

// ============================================================================
// EmailRelationships Tests
// ============================================================================

describe('EmailRelationships', () => {
  let relationships: EmailRelationships;
  let mockDriver: ReturnType<typeof createMockNeo4jDriver>;

  beforeEach(async () => {
    relationships = new EmailRelationships('test-account');
    mockDriver = createMockNeo4jDriver();
    await relationships.initialize(mockDriver);
  });

  describe('initialization', () => {
    it('should create constraints on init', async () => {
      // Check that run was called during initialization
      expect(mockDriver.mockRun).toHaveBeenCalled();
      // Should have created constraints
      expect(mockDriver.runCalls.some((c) => c.query.includes('CREATE CONSTRAINT'))).toBe(true);
    });

    it('should throw if not initialized', async () => {
      const uninitialized = new EmailRelationships('new-account');
      await expect(uninitialized.indexEmail(createMockMessage()))
        .rejects.toThrow('not initialized');
    });
  });

  describe('indexEmail', () => {
    it('should create person and email nodes', async () => {
      const message = createMockMessage();
      const callCountBefore = mockDriver.runCalls.length;
      await relationships.indexEmail(message);

      // Should have called run multiple times for nodes and relationships
      expect(mockDriver.runCalls.length).toBeGreaterThan(callCountBefore);
      expect(mockDriver.runCalls.some((c) => c.query.includes('MERGE (sender:Person'))).toBe(true);
    });

    it('should create EMAILS relationships', async () => {
      const message = createMockMessage();
      await relationships.indexEmail(message);

      // Verify session.close was called
      expect(mockDriver.mockClose).toHaveBeenCalled();
      // Verify EMAILS relationship was created
      expect(mockDriver.runCalls.some((c) => c.query.includes('EMAILS'))).toBe(true);
    });
  });

  describe('query methods', () => {
    it('should get top recipients', async () => {
      const result = await relationships.getTopRecipients('john@example.com', 5);

      expect(result.length).toBeGreaterThan(0);
      expect(result[0]).toHaveProperty('email');
      expect(result[0]).toHaveProperty('count');
    });

    it('should get top senders', async () => {
      const result = await relationships.getTopSenders('jane@example.com', 5);

      expect(result.length).toBeGreaterThan(0);
      expect(result[0]).toHaveProperty('email');
      expect(result[0]).toHaveProperty('count');
    });

    it('should get network stats', async () => {
      const result = await relationships.getNetworkStats('john@example.com');

      expect(result).toHaveProperty('uniqueRecipients');
      expect(result).toHaveProperty('uniqueSenders');
      expect(result).toHaveProperty('totalSent');
      expect(result).toHaveProperty('totalReceived');
    });
  });
});

// ============================================================================
// EmailDatabaseService Tests
// ============================================================================

describe('EmailDatabaseService', () => {
  let service: EmailDatabaseService;
  let mockPool: ReturnType<typeof createMockPgPool>;
  let mockDriver: ReturnType<typeof createMockNeo4jDriver>;

  beforeEach(async () => {
    service = new EmailDatabaseService('test-account');
    mockPool = createMockPgPool();
    mockDriver = createMockNeo4jDriver();

    // Mock ChromaDB client
    const mockChroma = {
      getOrCreateCollection: vi.fn(),
      addDocuments: vi.fn(),
      queryDocuments: vi.fn().mockResolvedValue({ ids: [[]], metadatas: [[]], distances: [[]] }),
      deleteDocuments: vi.fn(),
      getCollectionCount: vi.fn().mockResolvedValue(100),
    };

    await service.initialize({
      chromaClient: mockChroma,
      pgPool: mockPool,
      neo4jDriver: mockDriver,
    });
  });

  describe('initialization', () => {
    it('should mark as initialized', () => {
      expect(service.isInitialized()).toBe(true);
    });

    it('should throw on partial init errors', async () => {
      const newService = new EmailDatabaseService('another-account');

      // Create a mock pool that throws
      const badPool = {
        query: vi.fn().mockRejectedValue(new Error('Connection failed')),
      };

      await expect(newService.initialize({ pgPool: badPool }))
        .rejects.toThrow('Database initialization errors');
    });
  });

  describe('processEmail', () => {
    it('should process email across all databases', async () => {
      const message = createMockMessage();
      const result = await service.processEmail(message);

      expect(result.indexed).toBe(true);
      expect(result.metricsRecorded).toBe(true);
      expect(result.relationshipsUpdated).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should handle partial failures gracefully', async () => {
      const message = createMockMessage();

      // Force a failure in metrics by clearing the pool
      mockPool.query.mockRejectedValueOnce(new Error('DB error'));

      const result = await service.processEmail(message);

      // Should still complete other operations
      expect(result.errors.length).toBeGreaterThan(0);
      expect(result.errors.some((e) => e.includes('metrics'))).toBe(true);
    });
  });

  describe('unified queries', () => {
    it('should provide search functionality', async () => {
      const results = await service.search('project deadline');
      expect(Array.isArray(results)).toBe(true);
    });

    it('should get contact profile', async () => {
      const profile = await service.getContactProfile('john@example.com');

      expect(profile).toHaveProperty('email');
      expect(profile).toHaveProperty('network');
      expect(profile).toHaveProperty('topRecipients');
      expect(profile).toHaveProperty('topSenders');
    });

    it('should get dashboard data', async () => {
      const dashboard = await service.getDashboard({
        since: new Date('2024-01-01'),
        until: new Date('2024-01-31'),
      });

      expect(dashboard).toHaveProperty('period');
      expect(dashboard).toHaveProperty('stats');
      expect(dashboard).toHaveProperty('volumeOverTime');
      expect(dashboard).toHaveProperty('busiestCorrespondents');
      expect(dashboard).toHaveProperty('responseTime');
    });

    it('should analyze thread', async () => {
      const analysis = await service.analyzeThread('thread-123');

      expect(analysis).toHaveProperty('threadId');
      expect(analysis).toHaveProperty('participants');
      expect(analysis).toHaveProperty('activity');
      expect(analysis).toHaveProperty('stats');
    });
  });

  describe('accessors', () => {
    it('should provide access to individual services', () => {
      expect(service.getIndexer()).toBeDefined();
      expect(service.getMetrics()).toBeDefined();
      expect(service.getRelationships()).toBeDefined();
    });
  });
});

// ============================================================================
// Integration-style Tests
// ============================================================================

describe('Email Database Integration', () => {
  it('should track email conversation metrics correctly', async () => {
    const metrics = new EmailMetrics('test-account');
    const mockPool = createMockPgPool();
    await metrics.initialize(mockPool);

    // Simulate a conversation
    const received = createMockMessage({
      uid: 1,
      from: [{ address: 'client@company.com', name: 'Client' }],
      date: new Date('2024-01-15T09:00:00Z'),
    });
    await metrics.recordReceived(received);

    const reply = createMockMessage({
      uid: 2,
      to: [{ address: 'client@company.com' }],
      date: new Date('2024-01-15T10:00:00Z'),
    });
    await metrics.recordSent(reply, {
      messageId: received.messageId!,
      sentAt: received.date,
    });

    // Verify both events were recorded
    const insertCalls = mockPool.queries.filter((q) =>
      q.text.includes('INSERT INTO email_events')
    );
    expect(insertCalls.length).toBe(2);
  });

  it('should build relationship graph from emails', async () => {
    const relationships = new EmailRelationships('test-account');
    const mockDriver = createMockNeo4jDriver();
    await relationships.initialize(mockDriver);

    const callCountAfterInit = mockDriver.runCalls.length;

    // Index multiple emails in a conversation
    const messages = [
      createMockMessage({
        uid: 1,
        from: [{ address: 'alice@example.com', name: 'Alice' }],
        to: [{ address: 'bob@example.com', name: 'Bob' }],
        cc: [{ address: 'carol@example.com', name: 'Carol' }],
      }),
      createMockMessage({
        uid: 2,
        from: [{ address: 'bob@example.com', name: 'Bob' }],
        to: [{ address: 'alice@example.com' }, { address: 'carol@example.com' }],
        inReplyTo: '<test@example.com>',
      }),
    ];

    for (const msg of messages) {
      await relationships.indexEmail(msg);
    }

    // Both should have been processed - check that more queries were run
    expect(mockDriver.runCalls.length).toBeGreaterThan(callCountAfterInit);
    // Check for Person nodes
    expect(mockDriver.runCalls.some((c) => c.query.includes('Person'))).toBe(true);
    // Check for EMAILS relationships
    expect(mockDriver.runCalls.some((c) => c.query.includes('EMAILS'))).toBe(true);
  });
});
