export { EmailIndexer, type SearchResult, type IndexStats } from './indexer.js';
export { EmailSummarizer, type ThreadSummary } from './summarizer.js';
export { EmailTriager, type TriageRule } from './triager.js';
export {
  EmailComposer,
  type ComposerDraft,
  type ReplyOptions,
  type ReplyIntent,
  type EmailTone,
  type EmailTemplate,
  type DraftValidation,
  type DraftIssue,
} from './composer.js';
export {
  SyncManager,
  type SyncOptions,
  type SyncResult,
  type SyncStatus,
} from './sync.js';
export {
  EmailMetrics,
  type TimeRangeOptions,
  type VolumeData,
  type CorrespondentStats,
  type ResponseTimeStats,
  type HourlyPattern,
  type DashboardStats,
  type ThreadActivity,
} from './metrics.js';
export {
  EmailRelationships,
  type ContactRanking,
  type MutualContact,
  type IntroductionPath,
  type ThreadParticipant,
  type ReplyChainNode,
  type CommunicationCluster,
  type NetworkStats,
  type ContactInfo,
} from './relationships.js';
export {
  EmailDatabaseService,
  type DatabaseConfig,
  type ProcessOptions,
  type ProcessResult,
  type BatchProcessOptions,
  type BatchResult,
  type SearchOptions,
  type ContactProfile,
  type DashboardOptions,
  type DashboardData,
  type ConnectionInfo,
  type SmartSearchOptions,
  type SmartSearchResult,
  type ThreadAnalysis,
} from './database.js';
