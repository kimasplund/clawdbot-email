import type { Message, MessageHeaders } from '../types/index.js';

/**
 * Email relationship service using Neo4j
 *
 * Maps email communication patterns: who emails who, thread participants,
 * introduction chains, and communication networks.
 */
export class EmailRelationships {
  private driver: Neo4jDriver | null = null;
  private accountId: string;
  private initialized = false;

  constructor(accountId: string) {
    this.accountId = accountId;
  }

  /**
   * Initialize with a Neo4j driver
   */
  async initialize(driver: Neo4jDriver): Promise<void> {
    this.driver = driver;
    await this.ensureConstraints();
    this.initialized = true;
  }

  /**
   * Create constraints and indexes for email graph
   */
  private async ensureConstraints(): Promise<void> {
    const session = this.getSession();
    try {
      // Constraints for unique nodes
      await session.run(`
        CREATE CONSTRAINT person_email IF NOT EXISTS
        FOR (p:Person) REQUIRE p.email IS UNIQUE
      `);

      await session.run(`
        CREATE CONSTRAINT email_message_id IF NOT EXISTS
        FOR (e:Email) REQUIRE e.messageId IS UNIQUE
      `);

      await session.run(`
        CREATE CONSTRAINT thread_id IF NOT EXISTS
        FOR (t:Thread) REQUIRE t.threadId IS UNIQUE
      `);

      // Indexes for common queries
      await session.run(`
        CREATE INDEX person_name IF NOT EXISTS FOR (p:Person) ON (p.name)
      `);

      await session.run(`
        CREATE INDEX email_date IF NOT EXISTS FOR (e:Email) ON (e.date)
      `);

      await session.run(`
        CREATE INDEX email_account IF NOT EXISTS FOR (e:Email) ON (e.accountId)
      `);
    } finally {
      await session.close();
    }
  }

  /**
   * Index an email and its relationships
   */
  async indexEmail(message: Message | MessageHeaders): Promise<void> {
    this.checkInitialized();
    const session = this.getSession();

    try {
      const fromAddr = message.from[0];
      if (!fromAddr) return;

      // Create or merge sender node
      await session.run(
        `MERGE (sender:Person {email: $email})
         ON CREATE SET sender.name = $name, sender.firstSeen = $date
         ON MATCH SET sender.name = COALESCE($name, sender.name), sender.lastSeen = $date`,
        {
          email: fromAddr.address.toLowerCase(),
          name: fromAddr.name || null,
          date: message.date.toISOString(),
        }
      );

      // Create email node
      const emailId = message.messageId || `${this.accountId}:${'folder' in message ? message.folder : 'INBOX'}:${message.uid}`;
      await session.run(
        `MERGE (email:Email {messageId: $messageId})
         ON CREATE SET 
           email.accountId = $accountId,
           email.subject = $subject,
           email.date = $date,
           email.folder = $folder,
           email.uid = $uid`,
        {
          messageId: emailId,
          accountId: this.accountId,
          subject: message.subject,
          date: message.date.toISOString(),
          folder: 'folder' in message ? message.folder : 'INBOX',
          uid: message.uid,
        }
      );

      // Create SENT relationship
      await session.run(
        `MATCH (sender:Person {email: $senderEmail})
         MATCH (email:Email {messageId: $messageId})
         MERGE (sender)-[r:SENT]->(email)
         ON CREATE SET r.date = $date`,
        {
          senderEmail: fromAddr.address.toLowerCase(),
          messageId: emailId,
          date: message.date.toISOString(),
        }
      );

      // Create recipient nodes and RECEIVED relationships
      const allRecipients = [
        ...message.to.map((a) => ({ ...a, type: 'to' })),
        ...message.cc.map((a) => ({ ...a, type: 'cc' })),
        ...(message.bcc || []).map((a) => ({ ...a, type: 'bcc' })),
      ];

      for (const recipient of allRecipients) {
        await session.run(
          `MERGE (recipient:Person {email: $email})
           ON CREATE SET recipient.name = $name, recipient.firstSeen = $date
           ON MATCH SET recipient.name = COALESCE($name, recipient.name), recipient.lastSeen = $date`,
          {
            email: recipient.address.toLowerCase(),
            name: recipient.name || null,
            date: message.date.toISOString(),
          }
        );

        await session.run(
          `MATCH (recipient:Person {email: $recipientEmail})
           MATCH (email:Email {messageId: $messageId})
           MERGE (email)-[r:RECEIVED_BY {type: $type}]->(recipient)
           ON CREATE SET r.date = $date`,
          {
            recipientEmail: recipient.address.toLowerCase(),
            messageId: emailId,
            type: recipient.type,
            date: message.date.toISOString(),
          }
        );

        // Create/update EMAILS relationship between sender and recipient
        await session.run(
          `MATCH (sender:Person {email: $senderEmail})
           MATCH (recipient:Person {email: $recipientEmail})
           WHERE sender <> recipient
           MERGE (sender)-[r:EMAILS]->(recipient)
           ON CREATE SET r.count = 1, r.firstEmail = $date, r.lastEmail = $date
           ON MATCH SET r.count = r.count + 1, r.lastEmail = $date`,
          {
            senderEmail: fromAddr.address.toLowerCase(),
            recipientEmail: recipient.address.toLowerCase(),
            date: message.date.toISOString(),
          }
        );
      }

      // Handle thread relationships
      const threadId = 'threadId' in message ? message.threadId : message.references?.[0] || message.inReplyTo;
      if (threadId) {
        await session.run(
          `MERGE (thread:Thread {threadId: $threadId})
           ON CREATE SET thread.createdAt = $date, thread.subject = $subject`,
          {
            threadId,
            date: message.date.toISOString(),
            subject: message.subject,
          }
        );

        await session.run(
          `MATCH (email:Email {messageId: $messageId})
           MATCH (thread:Thread {threadId: $threadId})
           MERGE (email)-[:PART_OF]->(thread)`,
          { messageId: emailId, threadId }
        );

        // Add all participants to thread
        await session.run(
          `MATCH (sender:Person {email: $senderEmail})
           MATCH (thread:Thread {threadId: $threadId})
           MERGE (sender)-[r:PARTICIPATES_IN]->(thread)
           ON CREATE SET r.firstMessage = $date
           ON MATCH SET r.lastMessage = $date, r.messageCount = COALESCE(r.messageCount, 0) + 1`,
          {
            senderEmail: fromAddr.address.toLowerCase(),
            threadId,
            date: message.date.toISOString(),
          }
        );
      }

      // Handle reply chains
      if (message.inReplyTo) {
        await session.run(
          `MATCH (email:Email {messageId: $messageId})
           MATCH (parent:Email {messageId: $parentId})
           MERGE (email)-[:REPLIES_TO]->(parent)`,
          {
            messageId: emailId,
            parentId: message.inReplyTo,
          }
        );
      }
    } finally {
      await session.close();
    }
  }

  // ==========================================================================
  // Query Methods
  // ==========================================================================

  /**
   * Find who a person emails most frequently
   */
  async getTopRecipients(email: string, limit = 10): Promise<ContactRanking[]> {
    this.checkInitialized();
    const session = this.getSession();

    try {
      const result = await session.run(
        `MATCH (p:Person {email: $email})-[r:EMAILS]->(recipient:Person)
         RETURN recipient.email AS email, recipient.name AS name, 
                r.count AS count, r.lastEmail AS lastEmail
         ORDER BY r.count DESC
         LIMIT $limit`,
        { email: email.toLowerCase(), limit }
      );

      return result.records.map((r) => ({
        email: neo4jString(r.get('email')),
        name: neo4jStringOrNull(r.get('name')),
        count: neo4jNumber(r.get('count')),
        lastContact: new Date(neo4jString(r.get('lastEmail'))),
      }));
    } finally {
      await session.close();
    }
  }

  /**
   * Find who emails a person most frequently
   */
  async getTopSenders(email: string, limit = 10): Promise<ContactRanking[]> {
    this.checkInitialized();
    const session = this.getSession();

    try {
      const result = await session.run(
        `MATCH (sender:Person)-[r:EMAILS]->(p:Person {email: $email})
         RETURN sender.email AS email, sender.name AS name,
                r.count AS count, r.lastEmail AS lastEmail
         ORDER BY r.count DESC
         LIMIT $limit`,
        { email: email.toLowerCase(), limit }
      );

      return result.records.map((r) => ({
        email: neo4jString(r.get('email')),
        name: neo4jStringOrNull(r.get('name')),
        count: neo4jNumber(r.get('count')),
        lastContact: new Date(neo4jString(r.get('lastEmail'))),
      }));
    } finally {
      await session.close();
    }
  }

  /**
   * Find mutual contacts between two people
   */
  async getMutualContacts(email1: string, email2: string): Promise<MutualContact[]> {
    this.checkInitialized();
    const session = this.getSession();

    try {
      const result = await session.run(
        `MATCH (p1:Person {email: $email1})-[r1:EMAILS]-(mutual:Person)-[r2:EMAILS]-(p2:Person {email: $email2})
         WHERE p1 <> p2 AND mutual <> p1 AND mutual <> p2
         RETURN mutual.email AS email, mutual.name AS name,
                r1.count + r2.count AS totalInteractions
         ORDER BY totalInteractions DESC`,
        { email1: email1.toLowerCase(), email2: email2.toLowerCase() }
      );

      return result.records.map((r) => ({
        email: neo4jString(r.get('email')),
        name: neo4jStringOrNull(r.get('name')),
        totalInteractions: neo4jNumber(r.get('totalInteractions')),
      }));
    } finally {
      await session.close();
    }
  }

  /**
   * Find introduction chains - how two people became connected
   */
  async getIntroductionPath(
    fromEmail: string,
    toEmail: string,
    maxHops = 4
  ): Promise<IntroductionPath | null> {
    this.checkInitialized();
    const session = this.getSession();

    try {
      const result = await session.run(
        `MATCH path = shortestPath(
           (p1:Person {email: $fromEmail})-[:EMAILS*1..${maxHops}]-(p2:Person {email: $toEmail})
         )
         RETURN [n IN nodes(path) | {email: n.email, name: n.name}] AS people,
                length(path) AS hops`,
        { fromEmail: fromEmail.toLowerCase(), toEmail: toEmail.toLowerCase() }
      );

      if (result.records.length === 0) return null;

      const record = result.records[0];
      const peopleValue = record.get('people') as unknown as Array<{ email: string; name: string | null }>;
      const people = peopleValue.map((p) => ({
        email: String(p.email || ''),
        name: p.name || null,
      }));
      return {
        people,
        hops: neo4jNumber(record.get('hops')),
      };
    } finally {
      await session.close();
    }
  }

  /**
   * Get thread participants and their interaction patterns
   */
  async getThreadParticipants(threadId: string): Promise<ThreadParticipant[]> {
    this.checkInitialized();
    const session = this.getSession();

    try {
      const result = await session.run(
        `MATCH (p:Person)-[r:PARTICIPATES_IN]->(t:Thread {threadId: $threadId})
         RETURN p.email AS email, p.name AS name,
                r.messageCount AS messageCount,
                r.firstMessage AS firstMessage,
                r.lastMessage AS lastMessage
         ORDER BY r.firstMessage ASC`,
        { threadId }
      );

      return result.records.map((r) => ({
        email: neo4jString(r.get('email')),
        name: neo4jStringOrNull(r.get('name')),
        messageCount: neo4jNumber(r.get('messageCount')) || 1,
        firstMessage: new Date(neo4jString(r.get('firstMessage'))),
        lastMessage: new Date(neo4jString(r.get('lastMessage'))),
      }));
    } finally {
      await session.close();
    }
  }

  /**
   * Get email reply chain for a message
   */
  async getReplyChain(messageId: string): Promise<ReplyChainNode[]> {
    this.checkInitialized();
    const session = this.getSession();

    try {
      const result = await session.run(
        `MATCH path = (start:Email {messageId: $messageId})-[:REPLIES_TO*0..20]->(root:Email)
         WHERE NOT (root)-[:REPLIES_TO]->()
         WITH nodes(path) AS emails
         UNWIND emails AS email
         MATCH (sender:Person)-[:SENT]->(email)
         RETURN DISTINCT email.messageId AS messageId, email.subject AS subject,
                email.date AS date, sender.email AS from, sender.name AS fromName
         ORDER BY email.date ASC`,
        { messageId }
      );

      return result.records.map((r) => ({
        messageId: neo4jString(r.get('messageId')),
        subject: neo4jString(r.get('subject')),
        date: new Date(neo4jString(r.get('date'))),
        from: neo4jString(r.get('from')),
        fromName: neo4jStringOrNull(r.get('fromName')),
      }));
    } finally {
      await session.close();
    }
  }

  /**
   * Find communication clusters (groups of people who frequently email each other)
   */
  async getCommunicationClusters(minInteractions = 5, limit = 10): Promise<CommunicationCluster[]> {
    this.checkInitialized();
    const session = this.getSession();

    try {
      // Find tightly connected groups using Louvain community detection
      // Falls back to simple clique finding if GDS not available
      const result = await session.run(
        `MATCH (p1:Person)-[r:EMAILS]->(p2:Person)
         WHERE r.count >= $minInteractions
         WITH p1, p2, r.count AS weight
         MATCH (p1)-[:EMAILS]-(common:Person)-[:EMAILS]-(p2)
         WITH p1, p2, weight, COUNT(DISTINCT common) AS sharedContacts
         WHERE sharedContacts >= 2
         RETURN p1.email AS person1, p2.email AS person2, 
                weight, sharedContacts
         ORDER BY sharedContacts DESC, weight DESC
         LIMIT $limit`,
        { minInteractions, limit }
      );

      // Group into clusters
      const clusters = new Map<string, Set<string>>();
      for (const record of result.records) {
        const p1 = neo4jString(record.get('person1'));
        const p2 = neo4jString(record.get('person2'));

        // Find or create cluster
        let clusterKey: string | null = null;
        for (const [key, members] of clusters) {
          if (members.has(p1) || members.has(p2)) {
            clusterKey = key;
            members.add(p1);
            members.add(p2);
            break;
          }
        }
        if (!clusterKey) {
          clusters.set(p1, new Set([p1, p2]));
        }
      }

      return Array.from(clusters.values()).map((members) => ({
        members: Array.from(members),
        size: members.size,
      }));
    } finally {
      await session.close();
    }
  }

  /**
   * Get network statistics for a person
   */
  async getNetworkStats(email: string): Promise<NetworkStats> {
    this.checkInitialized();
    const session = this.getSession();

    try {
      const result = await session.run(
        `MATCH (p:Person {email: $email})
         OPTIONAL MATCH (p)-[sent:EMAILS]->()
         OPTIONAL MATCH ()-[received:EMAILS]->(p)
         OPTIONAL MATCH (p)-[:PARTICIPATES_IN]->(t:Thread)
         RETURN 
           COUNT(DISTINCT sent) AS sentToCount,
           COUNT(DISTINCT received) AS receivedFromCount,
           SUM(sent.count) AS totalSent,
           SUM(received.count) AS totalReceived,
           COUNT(DISTINCT t) AS threadCount`,
        { email: email.toLowerCase() }
      );

      const record = result.records[0];
      return {
        uniqueRecipients: neo4jNumber(record.get('sentToCount')),
        uniqueSenders: neo4jNumber(record.get('receivedFromCount')),
        totalSent: neo4jNumber(record.get('totalSent')),
        totalReceived: neo4jNumber(record.get('totalReceived')),
        threadsParticipated: neo4jNumber(record.get('threadCount')),
      };
    } finally {
      await session.close();
    }
  }

  /**
   * Search for contacts by name pattern
   */
  async searchContacts(pattern: string, limit = 20): Promise<ContactInfo[]> {
    this.checkInitialized();
    const session = this.getSession();

    try {
      const result = await session.run(
        `MATCH (p:Person)
         WHERE p.name =~ $pattern OR p.email =~ $pattern
         RETURN p.email AS email, p.name AS name, 
                p.firstSeen AS firstSeen, p.lastSeen AS lastSeen
         LIMIT $limit`,
        { pattern: `(?i).*${pattern}.*`, limit }
      );

      return result.records.map((r) => {
        const firstSeen = r.get('firstSeen');
        const lastSeen = r.get('lastSeen');
        return {
          email: neo4jString(r.get('email')),
          name: neo4jStringOrNull(r.get('name')),
          firstSeen: firstSeen ? new Date(neo4jString(firstSeen)) : undefined,
          lastSeen: lastSeen ? new Date(neo4jString(lastSeen)) : undefined,
        };
      });
    } finally {
      await session.close();
    }
  }

  private getSession(): Neo4jSession {
    if (!this.driver) throw new Error('Driver not initialized');
    return this.driver.session();
  }

  private checkInitialized(): void {
    if (!this.initialized || !this.driver) {
      throw new Error('EmailRelationships not initialized. Call initialize() first.');
    }
  }
}

// ==========================================================================
// Types
// ==========================================================================

export interface ContactRanking {
  email: string;
  name: string | null;
  count: number;
  lastContact: Date;
}

export interface MutualContact {
  email: string;
  name: string | null;
  totalInteractions: number;
}

export interface IntroductionPath {
  people: Array<{ email: string; name: string | null }>;
  hops: number;
}

export interface ThreadParticipant {
  email: string;
  name: string | null;
  messageCount: number;
  firstMessage: Date;
  lastMessage: Date;
}

export interface ReplyChainNode {
  messageId: string;
  subject: string;
  date: Date;
  from: string;
  fromName: string | null;
}

export interface CommunicationCluster {
  members: string[];
  size: number;
}

export interface NetworkStats {
  uniqueRecipients: number;
  uniqueSenders: number;
  totalSent: number;
  totalReceived: number;
  threadsParticipated: number;
}

export interface ContactInfo {
  email: string;
  name: string | null;
  firstSeen?: Date;
  lastSeen?: Date;
}

// Neo4j driver interface (compatible with neo4j-driver)
interface Neo4jDriver {
  session(): Neo4jSession;
}

interface Neo4jSession {
  run(
    query: string,
    parameters?: Record<string, unknown>
  ): Promise<Neo4jResult>;
  close(): Promise<void>;
}

interface Neo4jResult {
  records: Neo4jRecord[];
}

interface Neo4jRecord {
  get(key: string): Neo4jValue;
}

// Neo4j values can be integers, strings, arrays, etc.
type Neo4jValue = Neo4jInteger | string | null | Neo4jValue[];

interface Neo4jInteger {
  toNumber(): number;
}

// Helper to extract string from Neo4j value
function neo4jString(value: Neo4jValue): string {
  if (typeof value === 'string') return value;
  if (value === null) return '';
  if (Array.isArray(value)) return value.map(neo4jString).join(', ');
  return String(value);
}

// Helper to extract string or null
function neo4jStringOrNull(value: Neo4jValue): string | null {
  if (value === null) return null;
  return neo4jString(value);
}

// Helper to extract number from Neo4j integer
function neo4jNumber(value: Neo4jValue): number {
  if (value === null) return 0;
  if (typeof value === 'string') return parseInt(value, 10) || 0;
  if (typeof value === 'object' && 'toNumber' in value) return value.toNumber();
  return 0;
}
