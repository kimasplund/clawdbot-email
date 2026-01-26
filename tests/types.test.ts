import { describe, it, expect } from 'vitest';
import {
  AccountConfigSchema,
  MessageSchema,
  DraftSchema,
  SettingsSchema,
  AutonomyLevelSchema,
  AddressSchema,
} from '../src/types/index.js';

describe('Type Schemas', () => {
  describe('AddressSchema', () => {
    it('should validate email address', () => {
      const result = AddressSchema.safeParse({
        address: 'test@example.com',
      });
      expect(result.success).toBe(true);
    });

    it('should validate address with name', () => {
      const result = AddressSchema.safeParse({
        name: 'Test User',
        address: 'test@example.com',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.name).toBe('Test User');
      }
    });

    it('should reject invalid email', () => {
      const result = AddressSchema.safeParse({
        address: 'not-an-email',
      });
      expect(result.success).toBe(false);
    });
  });

  describe('AccountConfigSchema', () => {
    it('should validate complete account config', () => {
      const config = {
        id: 'personal',
        name: 'Personal Gmail',
        email: 'user@gmail.com',
        provider: 'gmail',
        authMethod: 'app_password',
        imap: { host: 'imap.gmail.com', port: 993, secure: true },
        smtp: { host: 'smtp.gmail.com', port: 587, secure: false },
      };

      const result = AccountConfigSchema.safeParse(config);
      expect(result.success).toBe(true);
    });

    it('should apply default ports', () => {
      const config = {
        id: 'test',
        name: 'Test',
        email: 'test@example.com',
        provider: 'imap',
        authMethod: 'password',
        imap: { host: 'imap.example.com' },
        smtp: { host: 'smtp.example.com' },
      };

      const result = AccountConfigSchema.safeParse(config);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.imap.port).toBe(993);
        expect(result.data.smtp.port).toBe(587);
      }
    });

    it('should reject invalid provider', () => {
      const config = {
        id: 'test',
        name: 'Test',
        email: 'test@example.com',
        provider: 'invalid_provider',
        authMethod: 'password',
        imap: { host: 'imap.example.com' },
        smtp: { host: 'smtp.example.com' },
      };

      const result = AccountConfigSchema.safeParse(config);
      expect(result.success).toBe(false);
    });
  });

  describe('DraftSchema', () => {
    it('should validate minimal draft', () => {
      const draft = {
        to: [{ address: 'recipient@example.com' }],
        subject: 'Test Subject',
        bodyText: 'Hello!',
      };

      const result = DraftSchema.safeParse(draft);
      expect(result.success).toBe(true);
    });

    it('should require at least one recipient', () => {
      const draft = {
        to: [],
        subject: 'Test',
        bodyText: 'Hello',
      };

      const result = DraftSchema.safeParse(draft);
      expect(result.success).toBe(false);
    });

    it('should apply default empty arrays', () => {
      const draft = {
        to: [{ address: 'test@example.com' }],
        subject: 'Test',
      };

      const result = DraftSchema.safeParse(draft);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.cc).toEqual([]);
        expect(result.data.bcc).toEqual([]);
        expect(result.data.attachments).toEqual([]);
      }
    });
  });

  describe('SettingsSchema', () => {
    it('should apply all defaults', () => {
      const result = SettingsSchema.safeParse({});
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.autonomyLevel).toBe('L0');
        expect(result.data.syncMode).toBe('balanced');
        expect(result.data.sendDelay).toBe(5);
      }
    });

    it('should allow overriding defaults', () => {
      const result = SettingsSchema.safeParse({
        autonomyLevel: 'L2',
        syncMode: 'instant',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.autonomyLevel).toBe('L2');
        expect(result.data.syncMode).toBe('instant');
      }
    });
  });

  describe('AutonomyLevelSchema', () => {
    it('should accept valid levels', () => {
      expect(AutonomyLevelSchema.safeParse('L0').success).toBe(true);
      expect(AutonomyLevelSchema.safeParse('L1').success).toBe(true);
      expect(AutonomyLevelSchema.safeParse('L2').success).toBe(true);
      expect(AutonomyLevelSchema.safeParse('L3').success).toBe(true);
    });

    it('should reject invalid levels', () => {
      expect(AutonomyLevelSchema.safeParse('L4').success).toBe(false);
      expect(AutonomyLevelSchema.safeParse('invalid').success).toBe(false);
    });
  });
});
