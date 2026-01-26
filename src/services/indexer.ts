import type { Message } from '../types/index.js';

/**
 * Email indexing service using ChromaDB for semantic search
 *
 * Integrates with Clawdbot's existing ChromaDB MCP server
 */
export class EmailIndexer {
  private collectionName: string;
  private chromaClient: ChromaClient | null = null;

  constructor(accountId: string) {
    this.collectionName = `email_${accountId}`;
  }

  /**
   * Initialize connection to ChromaDB
   */
  async initialize(chromaClient: ChromaClient): Promise<void> {
    this.chromaClient = chromaClient;

    await this.chromaClient.getOrCreateCollection({
      name: this.collectionName,
      metadata: {
        description: 'Email embeddings for semantic search',
        account: this.collectionName.replace('email_', ''),
      },
    });
  }

  /**
   * Index a batch of messages
   */
  async indexMessages(messages: Message[]): Promise<number> {
    if (!this.chromaClient) {
      throw new Error('Indexer not initialized');
    }

    const documents: string[] = [];
    const metadatas: Record<string, unknown>[] = [];
    const ids: string[] = [];

    for (const msg of messages) {
      const id = this.buildMessageId(msg.accountId, msg.folder, msg.uid);
      const document = this.buildSearchableText(msg);

      ids.push(id);
      documents.push(document);
      metadatas.push({
        accountId: msg.accountId,
        folder: msg.folder,
        uid: msg.uid,
        messageId: msg.messageId || '',
        date: msg.date.toISOString(),
        from: msg.from.map((a) => a.address).join(', '),
        to: msg.to.map((a) => a.address).join(', '),
        subject: msg.subject,
        hasAttachments: msg.attachments.length > 0,
        isRead: msg.flags.seen,
        isFlagged: msg.flags.flagged,
      });
    }

    await this.chromaClient.addDocuments({
      collectionName: this.collectionName,
      documents,
      metadatas,
      ids,
    });

    return messages.length;
  }

  /**
   * Semantic search across indexed emails
   */
  async search(
    query: string,
    options: {
      limit?: number;
      folder?: string;
      from?: string;
    } = {}
  ): Promise<SearchResult[]> {
    if (!this.chromaClient) {
      throw new Error('Indexer not initialized');
    }

    const { limit = 10, folder, from } = options;

    const where: Record<string, unknown> = {};
    if (folder) {
      where.folder = folder;
    }
    if (from) {
      where.from = { $contains: from };
    }

    const results = await this.chromaClient.queryDocuments({
      collectionName: this.collectionName,
      queryTexts: [query],
      nResults: limit,
      where: Object.keys(where).length > 0 ? where : undefined,
    });

    return this.mapSearchResults(results);
  }

  /**
   * Delete message from index
   */
  async deleteMessage(accountId: string, folder: string, uid: number): Promise<void> {
    if (!this.chromaClient) {
      throw new Error('Indexer not initialized');
    }

    const id = this.buildMessageId(accountId, folder, uid);
    await this.chromaClient.deleteDocuments({
      collectionName: this.collectionName,
      ids: [id],
    });
  }

  /**
   * Get indexing statistics
   */
  async getStats(): Promise<IndexStats> {
    if (!this.chromaClient) {
      throw new Error('Indexer not initialized');
    }

    const count = await this.chromaClient.getCollectionCount({
      collectionName: this.collectionName,
    });

    return {
      totalIndexed: count,
      collectionName: this.collectionName,
    };
  }

  // ============================================================================
  // Private Helpers
  // ============================================================================

  private buildMessageId(accountId: string, folder: string, uid: number): string {
    return `${accountId}:${folder}:${uid}`;
  }

  private buildSearchableText(msg: Message): string {
    const parts: string[] = [];

    for (const addr of msg.from) {
      if (addr.name) parts.push(addr.name);
      parts.push(addr.address);
    }

    for (const addr of msg.to) {
      if (addr.name) parts.push(addr.name);
      parts.push(addr.address);
    }

    parts.push(msg.subject);

    if (msg.bodyText) {
      parts.push(msg.bodyText.slice(0, 5000));
    } else if (msg.bodyHtml) {
      const text = msg.bodyHtml
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      parts.push(text.slice(0, 5000));
    }

    return parts.join(' ');
  }

  private mapSearchResults(results: ChromaQueryResult): SearchResult[] {
    if (!results.ids || results.ids.length === 0 || results.ids[0].length === 0) {
      return [];
    }

    const searchResults: SearchResult[] = [];

    for (let i = 0; i < results.ids[0].length; i++) {
      const id = results.ids[0][i];
      const metadata = results.metadatas?.[0]?.[i] || {};
      const distance = results.distances?.[0]?.[i] || 0;

      searchResults.push({
        id,
        accountId: metadata.accountId as string,
        folder: metadata.folder as string,
        uid: metadata.uid as number,
        subject: metadata.subject as string,
        from: metadata.from as string,
        date: new Date(metadata.date as string),
        score: 1 - distance,
      });
    }

    return searchResults;
  }
}

// ============================================================================
// Types
// ============================================================================

export interface SearchResult {
  id: string;
  accountId: string;
  folder: string;
  uid: number;
  subject: string;
  from: string;
  date: Date;
  score: number;
}

export interface IndexStats {
  totalIndexed: number;
  collectionName: string;
}

// ChromaDB client interface (matches MCP chroma tools)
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
  }): Promise<ChromaQueryResult>;

  deleteDocuments(params: {
    collectionName: string;
    ids: string[];
  }): Promise<void>;

  getCollectionCount(params: {
    collectionName: string;
  }): Promise<number>;
}

interface ChromaQueryResult {
  ids: string[][];
  embeddings?: number[][][];
  documents?: string[][];
  metadatas?: Record<string, unknown>[][];
  distances?: number[][];
}
