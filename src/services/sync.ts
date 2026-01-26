import type { MessageHeaders, Message } from '../types/index.js';
import type { EmailProvider } from '../providers/base.js';
import { AccountStorage } from '../storage/accounts.js';

/**
 * Email synchronization manager
 *
 * Handles incremental sync, IDLE monitoring, and sync state tracking.
 */
export class SyncManager {
  private provider: EmailProvider;
  private storage: AccountStorage;
  private accountId: string;
  private syncInProgress: boolean = false;
  private idleFolder: string | null = null;
  private newMessageCallbacks: Array<(message: MessageHeaders) => void> = [];

  constructor(
    provider: EmailProvider,
    storage: AccountStorage,
    accountId: string
  ) {
    this.provider = provider;
    this.storage = storage;
    this.accountId = accountId;
  }

  /**
   * Perform incremental sync for a folder
   */
  async syncFolder(folder: string, options: SyncOptions = {}): Promise<SyncResult> {
    if (this.syncInProgress) {
      return { success: false, newMessages: 0, error: 'Sync already in progress' };
    }

    this.syncInProgress = true;
    const startTime = Date.now();

    try {
      const lastUid = this.storage.getHighestUid(this.accountId, folder);
      const lastSync = this.storage.getLastSync(this.accountId, folder);

      // Build fetch options for incremental sync
      const fetchOptions = {
        folder,
        limit: options.limit || 500,
        offset: 0,
        includeBody: false,
        ...(lastSync && { since: lastSync }),
      };

      // Fetch new messages
      const messages = await this.provider.fetchMessages(fetchOptions);

      // Filter to truly new messages (UID > last known)
      const newMessages = messages.filter((m) => m.uid > lastUid);

      // Update sync state
      if (newMessages.length > 0) {
        const maxUid = Math.max(...newMessages.map((m) => m.uid));
        this.storage.setHighestUid(this.accountId, folder, maxUid);
      }
      this.storage.setLastSync(this.accountId, folder);

      // Notify callbacks
      for (const msg of newMessages) {
        for (const callback of this.newMessageCallbacks) {
          try {
            callback(msg);
          } catch (err) {
            console.error('Error in new message callback:', err);
          }
        }
      }

      const duration = Date.now() - startTime;
      return {
        success: true,
        newMessages: newMessages.length,
        totalFetched: messages.length,
        duration,
      };
    } catch (error) {
      return {
        success: false,
        newMessages: 0,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    } finally {
      this.syncInProgress = false;
    }
  }

  /**
   * Sync all folders
   */
  async syncAll(options: SyncOptions = {}): Promise<Record<string, SyncResult>> {
    const folders = await this.provider.listFolders();
    const results: Record<string, SyncResult> = {};

    for (const folder of folders) {
      // Skip special folders that don't need sync
      if (folder.specialUse === '\\Trash' || folder.specialUse === '\\Spam') {
        continue;
      }

      results[folder.path] = await this.syncFolder(folder.path, options);
    }

    return results;
  }

  /**
   * Start IDLE monitoring for real-time updates
   */
  async startIdle(folder: string = 'INBOX'): Promise<void> {
    if (!this.provider.startIdle) {
      throw new Error('Provider does not support IDLE');
    }

    if (this.idleFolder) {
      await this.stopIdle();
    }

    // Set up new message handler
    if (this.provider.onNewMessage) {
      this.provider.onNewMessage((message) => {
        // Update state
        this.storage.setHighestUid(this.accountId, folder, message.uid);
        this.storage.setLastSync(this.accountId, folder);

        // Notify callbacks
        for (const callback of this.newMessageCallbacks) {
          try {
            callback(message);
          } catch (err) {
            console.error('Error in new message callback:', err);
          }
        }
      });
    }

    await this.provider.startIdle(folder);
    this.idleFolder = folder;
  }

  /**
   * Stop IDLE monitoring
   */
  async stopIdle(): Promise<void> {
    if (this.provider.stopIdle && this.idleFolder) {
      await this.provider.stopIdle();
      this.idleFolder = null;
    }
  }

  /**
   * Register callback for new messages
   */
  onNewMessage(callback: (message: MessageHeaders) => void): void {
    this.newMessageCallbacks.push(callback);
  }

  /**
   * Remove callback for new messages
   */
  offNewMessage(callback: (message: MessageHeaders) => void): void {
    const index = this.newMessageCallbacks.indexOf(callback);
    if (index >= 0) {
      this.newMessageCallbacks.splice(index, 1);
    }
  }

  /**
   * Get sync status
   */
  getStatus(): SyncStatus {
    return {
      syncInProgress: this.syncInProgress,
      idleFolder: this.idleFolder,
      callbackCount: this.newMessageCallbacks.length,
    };
  }

  /**
   * Force full resync of a folder (clear state and sync from scratch)
   */
  async forceResync(folder: string, options: SyncOptions = {}): Promise<SyncResult> {
    // Clear sync state for this folder
    this.storage.setHighestUid(this.accountId, folder, 0);

    // Perform sync
    return this.syncFolder(folder, options);
  }

  /**
   * Get message count for folder
   */
  async getFolderCount(folder: string): Promise<{ total: number; unseen: number }> {
    const folderInfo = await this.provider.getFolder(folder);
    return {
      total: folderInfo.exists || 0,
      unseen: folderInfo.unseen || 0,
    };
  }

  /**
   * Fetch full message by UID
   */
  async fetchMessage(folder: string, uid: number): Promise<Message> {
    return this.provider.getMessage(folder, uid);
  }
}

// ============================================================================
// Types
// ============================================================================

export interface SyncOptions {
  limit?: number;
  force?: boolean;
}

export interface SyncResult {
  success: boolean;
  newMessages: number;
  totalFetched?: number;
  duration?: number;
  error?: string;
}

export interface SyncStatus {
  syncInProgress: boolean;
  idleFolder: string | null;
  callbackCount: number;
}
