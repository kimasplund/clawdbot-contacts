/**
 * Services Layer Exports
 */

export {
  EntityResolutionService,
  type EntityResolutionConfig,
} from './entity-resolution.js';

export {
  RelationshipEngine,
  type StrengthConfig,
} from './relationship-engine.js';

export {
  AIService,
  type AIServiceConfig,
} from './ai-service.js';

export {
  Neo4jService,
  type Neo4jConfig,
  type GraphPath,
  type GraphStats,
  type ContactNode,
} from './neo4j-service.js';

export {
  TimescaleService,
  type TimescaleConfig,
  type InteractionEvent,
  type ContactActivity,
  type InteractionStats,
  type TimeRange,
} from './timescale-service.js';
