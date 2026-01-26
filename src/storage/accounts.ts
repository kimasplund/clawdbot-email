import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import type { AccountConfig, Settings } from '../types/index.js';

/**
 * Account storage manager
 *
 * Persists account configurations and settings to disk.
 * Credentials are NOT stored here - they go in the system keychain.
 */
export class AccountStorage {
  private storagePath: string;
  private data: StorageData;

  constructor(storagePath?: string) {
    this.storagePath = storagePath || this.getDefaultPath();
    this.data = this.load();
  }

  // ============================================================================
  // Account Management
  // ============================================================================

  /**
   * Get all stored accounts
   */
  getAccounts(): AccountConfig[] {
    return [...this.data.accounts];
  }

  /**
   * Get account by ID
   */
  getAccount(accountId: string): AccountConfig | undefined {
    return this.data.accounts.find((a) => a.id === accountId);
  }

  /**
   * Save an account configuration
   */
  saveAccount(account: AccountConfig): void {
    const index = this.data.accounts.findIndex((a) => a.id === account.id);
    if (index >= 0) {
      this.data.accounts[index] = account;
    } else {
      this.data.accounts.push(account);
    }
    this.persist();
  }

  /**
   * Remove an account
   */
  removeAccount(accountId: string): boolean {
    const index = this.data.accounts.findIndex((a) => a.id === accountId);
    if (index >= 0) {
      this.data.accounts.splice(index, 1);
      this.persist();
      return true;
    }
    return false;
  }

  // ============================================================================
  // Settings Management
  // ============================================================================

  /**
   * Get current settings
   */
  getSettings(): Settings {
    return { ...this.data.settings };
  }

  /**
   * Update settings
   */
  updateSettings(settings: Partial<Settings>): void {
    this.data.settings = { ...this.data.settings, ...settings };
    this.persist();
  }

  // ============================================================================
  // Sync State
  // ============================================================================

  /**
   * Get last sync time for a folder
   */
  getLastSync(accountId: string, folder: string): Date | undefined {
    const key = `${accountId}:${folder}`;
    const timestamp = this.data.syncState[key];
    return timestamp ? new Date(timestamp) : undefined;
  }

  /**
   * Update last sync time for a folder
   */
  setLastSync(accountId: string, folder: string, time: Date = new Date()): void {
    const key = `${accountId}:${folder}`;
    this.data.syncState[key] = time.toISOString();
    this.persist();
  }

  /**
   * Get highest UID seen for a folder (for incremental sync)
   */
  getHighestUid(accountId: string, folder: string): number {
    const key = `${accountId}:${folder}`;
    return this.data.uidState[key] || 0;
  }

  /**
   * Update highest UID for a folder
   */
  setHighestUid(accountId: string, folder: string, uid: number): void {
    const key = `${accountId}:${folder}`;
    const current = this.data.uidState[key] || 0;
    if (uid > current) {
      this.data.uidState[key] = uid;
      this.persist();
    }
  }

  // ============================================================================
  // Cache Management
  // ============================================================================

  /**
   * Store a cached value
   */
  setCache(key: string, value: unknown, ttlSeconds: number = 3600): void {
    this.data.cache[key] = {
      value,
      expires: Date.now() + ttlSeconds * 1000,
    };
    this.persist();
  }

  /**
   * Get a cached value
   */
  getCache<T>(key: string): T | undefined {
    const entry = this.data.cache[key];
    if (!entry) return undefined;

    if (Date.now() > entry.expires) {
      delete this.data.cache[key];
      this.persist();
      return undefined;
    }

    return entry.value as T;
  }

  /**
   * Clear expired cache entries
   */
  cleanCache(): number {
    const now = Date.now();
    let cleaned = 0;

    for (const key of Object.keys(this.data.cache)) {
      if (this.data.cache[key].expires < now) {
        delete this.data.cache[key];
        cleaned++;
      }
    }

    if (cleaned > 0) {
      this.persist();
    }

    return cleaned;
  }

  /**
   * Clear all cache
   */
  clearCache(): void {
    this.data.cache = {};
    this.persist();
  }

  // ============================================================================
  // Private Helpers
  // ============================================================================

  private getDefaultPath(): string {
    const home = process.env.HOME || process.env.USERPROFILE || '/tmp';
    return join(home, '.clawdbot', 'email', 'storage.json');
  }

  private load(): StorageData {
    try {
      if (existsSync(this.storagePath)) {
        const content = readFileSync(this.storagePath, 'utf-8');
        return JSON.parse(content);
      }
    } catch (error) {
      console.error('Failed to load storage:', error);
    }

    // Return default structure
    return {
      version: 1,
      accounts: [],
      settings: {
        autonomyLevel: 'L0',
        syncMode: 'balanced',
        sendDelay: 5,
        indexOnStartup: true,
        notifyUrgentOnly: false,
      },
      syncState: {},
      uidState: {},
      cache: {},
    };
  }

  private persist(): void {
    try {
      const dir = dirname(this.storagePath);
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
      }
      writeFileSync(this.storagePath, JSON.stringify(this.data, null, 2), 'utf-8');
    } catch (error) {
      console.error('Failed to persist storage:', error);
    }
  }
}

// ============================================================================
// Types
// ============================================================================

interface StorageData {
  version: number;
  accounts: AccountConfig[];
  settings: Settings;
  syncState: Record<string, string>; // accountId:folder -> ISO date
  uidState: Record<string, number>; // accountId:folder -> highest UID
  cache: Record<string, CacheEntry>;
}

interface CacheEntry {
  value: unknown;
  expires: number;
}
