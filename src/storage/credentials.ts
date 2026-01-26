/**
 * Credential storage manager
 *
 * Uses the system keychain (via keytar) for secure credential storage.
 * Falls back to environment variables if keychain is unavailable.
 */
export class CredentialStorage {
  private serviceName: string;
  private keytar: typeof import('keytar') | null = null;
  private useKeytar: boolean = false;

  constructor(serviceName: string = 'clawdbot-email') {
    this.serviceName = serviceName;
    this.initKeytar();
  }

  /**
   * Store a password securely
   */
  async setPassword(accountId: string, password: string): Promise<void> {
    if (this.useKeytar && this.keytar) {
      await this.keytar.setPassword(this.serviceName, accountId, password);
    } else {
      // Fallback: store in environment (not persistent, but works for session)
      console.warn('Keytar not available. Password will only be available for this session.');
      process.env[`EMAIL_PASSWORD_${accountId.toUpperCase().replace(/-/g, '_')}`] = password;
    }
  }

  /**
   * Get a stored password
   */
  async getPassword(accountId: string): Promise<string | null> {
    if (this.useKeytar && this.keytar) {
      return this.keytar.getPassword(this.serviceName, accountId);
    }

    // Fallback: check environment variable
    return process.env[`EMAIL_PASSWORD_${accountId.toUpperCase().replace(/-/g, '_')}`] || null;
  }

  /**
   * Delete a stored password
   */
  async deletePassword(accountId: string): Promise<boolean> {
    if (this.useKeytar && this.keytar) {
      return this.keytar.deletePassword(this.serviceName, accountId);
    }

    // Fallback: delete from environment
    const key = `EMAIL_PASSWORD_${accountId.toUpperCase().replace(/-/g, '_')}`;
    if (process.env[key]) {
      delete process.env[key];
      return true;
    }
    return false;
  }

  /**
   * Store OAuth tokens
   */
  async setOAuthTokens(accountId: string, tokens: OAuthTokens): Promise<void> {
    const key = `oauth_${accountId}`;
    const value = JSON.stringify(tokens);

    if (this.useKeytar && this.keytar) {
      await this.keytar.setPassword(this.serviceName, key, value);
    } else {
      process.env[`EMAIL_OAUTH_${accountId.toUpperCase()}`] = value;
    }
  }

  /**
   * Get stored OAuth tokens
   */
  async getOAuthTokens(accountId: string): Promise<OAuthTokens | null> {
    const key = `oauth_${accountId}`;

    let value: string | null = null;
    if (this.useKeytar && this.keytar) {
      value = await this.keytar.getPassword(this.serviceName, key);
    } else {
      value = process.env[`EMAIL_OAUTH_${accountId.toUpperCase()}`] || null;
    }

    if (value) {
      try {
        return JSON.parse(value);
      } catch {
        return null;
      }
    }
    return null;
  }

  /**
   * Delete OAuth tokens
   */
  async deleteOAuthTokens(accountId: string): Promise<boolean> {
    const key = `oauth_${accountId}`;

    if (this.useKeytar && this.keytar) {
      return this.keytar.deletePassword(this.serviceName, key);
    }

    const envKey = `EMAIL_OAUTH_${accountId.toUpperCase()}`;
    if (process.env[envKey]) {
      delete process.env[envKey];
      return true;
    }
    return false;
  }

  /**
   * Check if keytar is available
   */
  isKeytarAvailable(): boolean {
    return this.useKeytar;
  }

  // ============================================================================
  // Private Helpers
  // ============================================================================

  private async initKeytar(): Promise<void> {
    try {
      // Dynamic import to handle cases where keytar isn't available
      this.keytar = await import('keytar');
      this.useKeytar = true;
    } catch {
      console.warn(
        'Keytar not available. Credentials will be stored in environment variables.'
      );
      this.useKeytar = false;
    }
  }
}

// ============================================================================
// Types
// ============================================================================

export interface OAuthTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number; // Unix timestamp
  tokenType?: string;
  scope?: string;
}
