// Navigation and sidebar for the nene2-node user manual (https://ayane.co.jp/en/docs/nene2-node/).
// The ayane.co.jp docs build reads this file; VitePress itself is not used.
// Pages listed in srcExclude (field trials, ADRs, contributor rules) stay in the repository only.
const defineConfig = <T,>(config: T): T => config;

export default defineConfig({
  title: 'nene2-node',
  description:
    'NENE2-compatible API framework for Node.js — clean architecture, OpenAPI-aligned, AI-readable.',
  srcDir: './docs',
  srcExclude: [
    'adr/**',
    'field-trials/**',
    'milestones/**',
    'reports/**',
    'review/**',
    'templates/**',
    'todo/**',
    'CONTRIBUTING.md',
    'development/README.md',
    'development/ci-mysql-service.md',
    'development/ci-postgres-service.md',
    'development/coding-standards.md',
    'development/commercial-readiness.md',
    'development/commit-conventions.md',
    'development/contributor-onboarding.md',
    'development/database-layer.md',
    'development/deploy-checklist-real-db.md',
    'development/domain-layer.md',
    'development/engineering-policy.md',
    'development/field-trial-culture.md',
    'development/local-development.md',
    'development/middleware-combinations.md',
    'development/middleware-security.md',
    'development/mysql-read-replica-e2e.md',
    'development/openapi-contract-testing.md',
    'development/package-exports.md',
    'development/quality-tools.md',
    'development/redis-compose-e2e.md',
    'development/release-process.md',
    'development/request-validation.md',
    'development/security-policy.md',
    'development/self-review.md',
    'integrations/ai-tools.md',
    'integrations/cross-repo-parity.md',
    'integrations/relationship-to-nene2.md',
    'publish-checklist.md',
    'roadmap.md',
    'scope.md',
    'workflow.md',
  ],
  themeConfig: {
    nav: [
      {
        text: 'Tutorial',
        link: '/tutorial/getting-started',
        activeMatch: '/tutorial/',
      },
      {
        text: 'Guides',
        link: '/development/composition-root',
        activeMatch: '/development/',
      },
      {
        text: 'How-to',
        link: '/how-to/',
        activeMatch: '/how-to/',
      },
      {
        text: 'Reference',
        link: '/reference/',
        activeMatch: '/reference/',
      },
    ],
    sidebar: [
      {
        text: 'Getting Started',
        items: [
          {
            text: 'Getting started',
            link: '/tutorial/getting-started',
          },
          {
            text: 'Your first resource',
            link: '/tutorial/first-resource',
          },
          {
            text: 'Database',
            link: '/tutorial/database',
          },
          {
            text: 'Authentication',
            link: '/tutorial/authentication',
          },
          {
            text: 'OpenAPI and tests',
            link: '/tutorial/openapi-and-tests',
          },
        ],
      },
      {
        text: 'Guides: Architecture',
        collapsed: true,
        items: [
          {
            text: 'Composition root (createApp)',
            link: '/development/composition-root',
          },
          {
            text: 'Error handling (resolveHttpError)',
            link: '/development/error-handling',
          },
          {
            text: 'API Error Response Policy',
            link: '/development/api-error-responses',
          },
          {
            text: 'HTTP status patterns (framework defaults)',
            link: '/development/http-status-patterns',
          },
          {
            text: 'Database transactions',
            link: '/development/transactions',
          },
          {
            text: 'Optimistic concurrency',
            link: '/development/optimistic-concurrency',
          },
          {
            text: 'Resource ownership (BOLA mitigation)',
            link: '/development/resource-ownership',
          },
          {
            text: 'Timestamps (UTC)',
            link: '/development/timestamps',
          },
        ],
      },
      {
        text: 'Guides: HTTP and authentication',
        collapsed: true,
        items: [
          {
            text: 'Middleware pipeline (Hono)',
            link: '/development/middleware-pipeline',
          },
          {
            text: 'Composite authentication patterns',
            link: '/development/composite-auth',
          },
          {
            text: 'Webhook signature verification',
            link: '/development/webhook-signatures',
          },
          {
            text: 'Throttle storage adapters',
            link: '/development/throttle-storage-adapters',
          },
          {
            text: 'Observability (request id + logging)',
            link: '/development/observability',
          },
        ],
      },
      {
        text: 'Guides: Database',
        collapsed: true,
        items: [
          {
            text: 'Database migrations — app-owned vs framework',
            link: '/development/database-migrations',
          },
          {
            text: 'Database connection pools (MySQL / PostgreSQL)',
            link: '/development/database-connection-pool',
          },
          {
            text: 'Read replica URL',
            link: '/development/database-read-replica',
          },
          {
            text: 'Database constraint errors → HTTP',
            link: '/development/database-constraint-errors',
          },
        ],
      },
      {
        text: 'Guides: Production',
        collapsed: true,
        items: [
          {
            text: 'Environment variables',
            link: '/development/environment-variables',
          },
          {
            text: 'Production deployment checklist',
            link: '/development/production-deployment',
          },
          {
            text: 'Production error disclosure',
            link: '/development/production-errors',
          },
          {
            text: 'Node security practices (framework application developers)',
            link: '/development/node-security-practices',
          },
        ],
      },
      {
        text: 'How-to Guides',
        collapsed: true,
        items: [
          {
            text: 'All how-to guides',
            link: '/how-to/',
          },
          {
            text: 'A/B Testing (Deterministic Variant Assignment)',
            link: '/how-to/ab-testing',
          },
          {
            text: 'Activity Feed',
            link: '/how-to/activity-feed',
          },
          {
            text: 'Admin Report Aggregation',
            link: '/how-to/admin-report-aggregation',
          },
          {
            text: 'API Usage Metering',
            link: '/how-to/api-usage-metering',
          },
          {
            text: 'Application Caching (Cache-Aside)',
            link: '/how-to/application-caching',
          },
          {
            text: 'How-to: circuit breaker',
            link: '/how-to/circuit-breaker',
          },
          {
            text: 'Quickstart — new Node API project',
            link: '/how-to/consumer-quickstart',
          },
          {
            text: 'Content Collection',
            link: '/how-to/content-collection',
          },
          {
            text: 'Content Relations (Typed M:N Self-Referential Links)',
            link: '/how-to/content-relations',
          },
          {
            text: 'Content Scheduling (publish_at + State Machine)',
            link: '/how-to/content-scheduling',
          },
          {
            text: 'Content Versioning (Append-Only History)',
            link: '/how-to/content-versioning',
          },
          {
            text: 'Coupon / Promo Code System',
            link: '/how-to/coupon-promo-code',
          },
          {
            text: 'CSV Bulk Import',
            link: '/how-to/csv-bulk-import',
          },
          {
            text: 'Cursor Pagination',
            link: '/how-to/cursor-pagination',
          },
          {
            text: 'Data Masking',
            link: '/how-to/data-masking',
          },
          {
            text: 'Delegated Access Grants',
            link: '/how-to/delegated-access-grants',
          },
          {
            text: 'How-to: distributed lock',
            link: '/how-to/distributed-lock',
          },
          {
            text: 'How-to: dynamic sort/filter with ORDER BY injection prevention',
            link: '/how-to/dynamic-sort-injection',
          },
          {
            text: 'How-to: ETag & conditional requests',
            link: '/how-to/etag-conditional-requests',
          },
          {
            text: 'File Metadata & Sharing',
            link: '/how-to/file-metadata-sharing',
          },
          {
            text: 'Full-Text Search & Autocomplete',
            link: '/how-to/full-text-search-autocomplete',
          },
          {
            text: 'Geolocation (Haversine + Bounding Box)',
            link: '/how-to/geolocation',
          },
          {
            text: 'Hierarchical Data (Self-Referential FK + Materialized Path)',
            link: '/how-to/hierarchical-data',
          },
          {
            text: 'Inbound Webhook Receiver',
            link: '/how-to/inbound-webhook-receiver',
          },
          {
            text: 'Multi-Step Workflow',
            link: '/how-to/multi-step-workflow',
          },
          {
            text: 'How-to: nested JSON validation with error paths',
            link: '/how-to/nested-json-validation',
          },
          {
            text: 'OAuth2 Social Login (Authorization Code Flow)',
            link: '/how-to/oauth2-social-login',
          },
          {
            text: 'Pagination Boundary Attack Prevention',
            link: '/how-to/pagination-boundary-attack',
          },
          {
            text: 'How-to: PATCH partial update (JSON Merge Patch)',
            link: '/how-to/patch-partial-update',
          },
          {
            text: 'Payment Webhook',
            link: '/how-to/payment-webhook',
          },
          {
            text: 'Points / Loyalty System',
            link: '/how-to/point-loyalty-system',
          },
          {
            text: 'Product Review & Rating System',
            link: '/how-to/product-review-rating',
          },
          {
            text: 'Request Deduplication',
            link: '/how-to/request-deduplication',
          },
          {
            text: 'Shopping Cart',
            link: '/how-to/shopping-cart',
          },
          {
            text: 'Slug Management',
            link: '/how-to/slug-management',
          },
          {
            text: 'How-to: SQL injection defense',
            link: '/how-to/sql-injection-defence',
          },
          {
            text: 'How-to: SSRF-safe URL validation',
            link: '/how-to/ssrf-safe-url',
          },
          {
            text: 'How-to: multi-tenant isolation',
            link: '/how-to/tenant-isolation',
          },
          {
            text: 'TOTP Two-Factor Authentication (RFC 6238)',
            link: '/how-to/totp-2fa',
          },
          {
            text: 'How-to: Unicode-safe text validation',
            link: '/how-to/unicode-text-validation',
          },
          {
            text: 'Wishlist Management',
            link: '/how-to/wishlist-management',
          },
        ],
      },
      {
        text: 'Reference',
        collapsed: true,
        items: [
          {
            text: 'API reference',
            link: '/reference/',
          },
          {
            text: 'Application and runtime',
            link: '/reference/app',
          },
          {
            text: 'Database',
            link: '/reference/database',
          },
          {
            text: 'Errors and domain guards',
            link: '/reference/errors',
          },
          {
            text: 'HTTP helpers',
            link: '/reference/http',
          },
          {
            text: 'Middleware and storage adapters',
            link: '/reference/middleware',
          },
          {
            text: 'Resilience and concurrency',
            link: '/reference/resilience',
          },
          {
            text: 'Authentication and security',
            link: '/reference/security',
          },
          {
            text: 'Validation',
            link: '/reference/validation',
          },
        ],
      },
      {
        text: 'Background',
        collapsed: true,
        items: [
          {
            text: 'Migration notes — PHP NENE2 → nene2-node',
            link: '/migration-from-php-nene2',
          },
          {
            text: 'Relationship to nene2-js',
            link: '/integrations/relationship-to-nene2-js',
          },
          {
            text: 'MCP boundary (nene2-node)',
            link: '/integrations/mcp-boundary',
          },
          {
            text: 'API stability',
            link: '/STABILITY',
          },
        ],
      },
    ],
    socialLinks: [
      {
        icon: 'github',
        link: 'https://github.com/hideyukiMORI/nene2-node',
      },
    ],
    editLink: {
      pattern: 'https://github.com/hideyukiMORI/nene2-node/edit/main/docs/:path',
      text: 'Edit this page on GitHub',
    },
    footer: {
      message: 'Released under the MIT License.',
      copyright: 'Copyright © 2026 hideyuki MORI',
    },
  },
});
