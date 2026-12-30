import {sql} from 'drizzle-orm';
import {foreignKey, index, integer, primaryKey, sqliteTable, text, uniqueIndex} from 'drizzle-orm/sqlite-core';

export const itemViewTotals = sqliteTable('item_view_totals', {
  packSlug: text('pack_slug').notNull(),
  itemKey: text('item_key').notNull(),
  views: integer('views').notNull().default(0),
}, table => [
  primaryKey({columns: [table.packSlug, table.itemKey]}),
  index('item_view_ranking').on(table.packSlug, sql`${table.views} DESC`, table.itemKey),
]);

export const modpacks = sqliteTable('modpacks', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  minecraftVersion: text('minecraft_version').notNull(),
  snapshotJson: text('snapshot_json').notNull(),
  revision: integer('revision').notNull().default(1),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const datasetPublications = sqliteTable('dataset_publications', {
  publicationId: text('publication_id').primaryKey(),
  manifestSha256: text('manifest_sha256').notNull(),
  objectCount: integer('object_count').notNull(),
  storedBytes: integer('stored_bytes').notNull(),
  committedAt: integer('committed_at').notNull(),
});

export const datasetChannels = sqliteTable(
  'dataset_channels',
  {
    slug: text('slug').primaryKey(),
    displayName: text('display_name').notNull(),
    minecraftVersion: text('minecraft_version').notNull(),
    packVersion: text('pack_version').notNull(),
    publicationId: text('publication_id')
      .notNull()
      .references(() => datasetPublications.publicationId),
    previewAssetSetId: text('preview_asset_set_id').notNull(),
    isDefault: integer('is_default').notNull().default(0),
    revision: integer('revision').notNull().default(1),
    activatedAt: integer('activated_at').notNull(),
  },
  table => [
    uniqueIndex('dataset_channels_one_default_idx')
      .on(table.isDefault)
      .where(sql`${table.isDefault} = 1`),
    uniqueIndex('dataset_channels_publication_idx').on(table.publicationId),
    uniqueIndex('dataset_channels_preview_asset_set_idx').on(table.previewAssetSetId),
  ],
);

export const feedbackReports = sqliteTable(
  'feedback_reports',
  {
    id: text('id').primaryKey(),
    kind: text('kind', {enum: ['bug', 'feature']}).notNull(),
    title: text('title').notNull().default(''),
    message: text('message').notNull(),
    contact: text('contact'),
    packSlug: text('pack_slug'),
    packName: text('pack_name'),
    pageUrl: text('page_url'),
    userAgent: text('user_agent'),
    fingerprintHash: text('fingerprint_hash').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  table => [
    index('feedback_reports_rate_limit_idx').on(table.fingerprintHash, table.createdAt),
    index('feedback_reports_created_at_idx').on(table.createdAt),
  ],
);

export const exportFailureReports = sqliteTable(
  'export_failure_reports',
  {
    fingerprint: text('fingerprint').primaryKey(),
    issueNumber: integer('issue_number'),
    issueUrl: text('issue_url'),
    status: text('status', {enum: ['pending', 'reported']}).notNull(),
    clientHash: text('client_hash').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  table => [
    index('export_failure_reports_rate_limit_idx').on(table.clientHash, table.createdAt),
    index('export_failure_reports_created_at_idx').on(table.createdAt),
  ],
);

export const recipeFavorites = sqliteTable(
  'recipe_favorites',
  {
    packSlug: text('pack_slug').notNull(),
    publicationId: text('publication_id').notNull(),
    itemKey: text('item_key').notNull(),
    clientHash: text('client_hash').notNull(),
    recipeCategory: integer('recipe_category').notNull(),
    recipeIndex: integer('recipe_index').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  table => [
    uniqueIndex('recipe_favorites_user_item_idx').on(
      table.packSlug,
      table.publicationId,
      table.itemKey,
      table.clientHash,
    ),
    index('recipe_favorites_ranking_idx').on(
      table.packSlug,
      table.publicationId,
      table.itemKey,
      table.recipeCategory,
      table.recipeIndex,
    ),
    index('recipe_favorites_client_hash_idx').on(table.clientHash),
  ],
);

export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    provider: text('provider').notNull(),
    providerUserId: text('provider_user_id').notNull(),
    displayName: text('display_name').notNull(),
    avatarUrl: text('avatar_url'),
    avatarKey: text('avatar_key'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  table => [
    uniqueIndex('users_provider_identity_idx').on(table.provider, table.providerUserId),
    uniqueIndex('users_avatar_key_idx').on(table.avatarKey),
  ],
);

export const accountRecipeFavorites = sqliteTable(
  'account_recipe_favorites',
  {
    userId: text('user_id').notNull().references(() => users.id, {onDelete: 'cascade'}),
    packSlug: text('pack_slug').notNull(),
    publicationId: text('publication_id').notNull(),
    itemKey: text('item_key').notNull(),
    recipeCategory: integer('recipe_category').notNull(),
    recipeIndex: integer('recipe_index').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  table => [
    uniqueIndex('account_recipe_favorites_user_item_idx').on(
      table.userId,
      table.packSlug,
      table.publicationId,
      table.itemKey,
    ),
    index('account_recipe_favorites_ranking_idx').on(
      table.packSlug,
      table.publicationId,
      table.itemKey,
      table.recipeCategory,
      table.recipeIndex,
    ),
    index('account_recipe_favorites_user_leaderboard_idx').on(
      table.packSlug,
      table.publicationId,
      table.userId,
    ),
  ],
);

export const donationContributions = sqliteTable(
  'donation_contributions',
  {
    contributionId: text('contribution_id').primaryKey(),
    donorKey: text('donor_key').notNull(),
    publicName: text('public_name'),
    cadence: text('cadence', {enum: ['one_time', 'monthly']}).notNull(),
    stripePaymentIntentId: text('stripe_payment_intent_id'),
    grossCents: integer('gross_cents').notNull(),
    currency: text('currency').notNull(),
    paidAt: integer('paid_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  table => [
    index('donation_contributions_week_idx').on(table.currency, table.paidAt),
    index('donation_contributions_donor_idx').on(table.donorKey, table.paidAt),
    index('donation_contributions_payment_intent_idx').on(table.stripePaymentIntentId),
  ],
);

export const donationRefunds = sqliteTable(
  'donation_refunds',
  {
    stripeChargeId: text('stripe_charge_id').primaryKey(),
    stripePaymentIntentId: text('stripe_payment_intent_id').notNull(),
    refundedCents: integer('refunded_cents').notNull(),
    currency: text('currency').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  table => [
    index('donation_refunds_payment_intent_idx').on(table.stripePaymentIntentId),
  ],
);

export const donationWebhookEvents = sqliteTable(
  'donation_webhook_events',
  {
    eventId: text('event_id').primaryKey(),
    eventType: text('event_type').notNull(),
    processedAt: integer('processed_at').notNull(),
  },
  table => [index('donation_webhook_events_processed_idx').on(table.processedAt)],
);

/** One monotonically increasing revision counter per account; every synced write takes the next value. */
export const accountSyncState = sqliteTable('account_sync_state', {
  userId: text('user_id').primaryKey().references(() => users.id, {onDelete: 'cascade'}),
  revision: integer('revision').notNull().default(0),
});

/** Portable `.mrtree.json` documents saved to an account. `document` is null once deleted. */
export const accountTrees = sqliteTable(
  'account_trees',
  {
    userId: text('user_id').notNull().references(() => users.id, {onDelete: 'cascade'}),
    treeId: text('tree_id').notNull(),
    revision: integer('revision').notNull(),
    deleted: integer('deleted').notNull().default(0),
    minecraftVersion: text('minecraft_version').notNull(),
    packName: text('pack_name'),
    rootKey: text('root_key').notNull(),
    source: text('source').notNull(),
    document: text('document'),
    byteLength: integer('byte_length').notNull().default(0),
    updatedAt: integer('updated_at').notNull(),
  },
  table => [
    primaryKey({columns: [table.userId, table.treeId]}),
    index('account_trees_user_revision_idx').on(table.userId, table.revision),
  ],
);

/** The Minecraft world a tree was made in. The first world to upload a tree names it. */
export const accountTreeWorlds = sqliteTable(
  'account_tree_worlds',
  {
    userId: text('user_id').notNull(),
    treeId: text('tree_id').notNull(),
    worldName: text('world_name').notNull(),
  },
  table => [
    primaryKey({columns: [table.userId, table.treeId]}),
    foreignKey({
      columns: [table.userId, table.treeId],
      foreignColumns: [accountTrees.userId, accountTrees.treeId],
    }).onDelete('cascade'),
  ],
);

/** Trees anyone can open by their link. The same tree always has the same link. */
export const sharedTrees = sqliteTable(
  'shared_trees',
  {
    code: text('code').primaryKey(),
    contentHash: text('content_hash').notNull(),
    document: text('document').notNull(),
    createdAt: integer('created_at').notNull(),
    openedAt: integer('opened_at').notNull(),
  },
  table => [
    uniqueIndex('shared_trees_content_idx').on(table.contentHash),
    index('shared_trees_opened_idx').on(table.openedAt),
  ],
);

/**
 * Per-key account records: recipe choices (`kind = 'choice'`, keyed by Minecraft version, pack name
 * and item) and viewer settings (`kind = 'setting'`). The last write wins; `value` is null once
 * deleted.
 */
export const accountRecords = sqliteTable(
  'account_records',
  {
    userId: text('user_id').notNull().references(() => users.id, {onDelete: 'cascade'}),
    kind: text('kind').notNull(),
    recordKey: text('record_key').notNull(),
    revision: integer('revision').notNull(),
    deleted: integer('deleted').notNull().default(0),
    value: text('value'),
    source: text('source').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  table => [
    primaryKey({columns: [table.userId, table.kind, table.recordKey]}),
    index('account_records_user_revision_idx').on(table.userId, table.revision),
  ],
);

/** Minecraft installs linked to an account. Only a hash of each device token is stored. */
export const accountDevices = sqliteTable(
  'account_devices',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id, {onDelete: 'cascade'}),
    tokenHash: text('token_hash').notNull(),
    name: text('name').notNull(),
    createdAt: integer('created_at').notNull(),
    lastUsedAt: integer('last_used_at').notNull(),
  },
  table => [
    uniqueIndex('account_devices_token_hash_idx').on(table.tokenHash),
    index('account_devices_user_idx').on(table.userId, table.createdAt),
  ],
);

/** Short-lived link-code requests; `user_id` is set when the account approves the code. */
export const accountDeviceLinks = sqliteTable(
  'account_device_links',
  {
    deviceCodeHash: text('device_code_hash').primaryKey(),
    userCode: text('user_code').notNull(),
    deviceName: text('device_name').notNull(),
    clientHash: text('client_hash').notNull(),
    userId: text('user_id'),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  table => [
    uniqueIndex('account_device_links_user_code_idx').on(table.userCode),
    index('account_device_links_rate_limit_idx').on(table.clientHash, table.createdAt),
  ],
);

/**
 * A set of trees shared by its code instead of an account. Its trees, choices and devices use the
 * account tables under a `users` row of their own (provider 'world').
 */
export const syncWorlds = sqliteTable(
  'sync_worlds',
  {
    id: text('id').primaryKey().references(() => users.id, {onDelete: 'cascade'}),
    code: text('code').notNull(),
    minecraftVersion: text('minecraft_version').notNull(),
    packName: text('pack_name').notNull(),
    /** Set only on codes made for a single world, which Minecraft no longer offers. */
    worldName: text('world_name'),
    createdAt: integer('created_at').notNull(),
  },
  table => [uniqueIndex('sync_worlds_code_idx').on(table.code)],
);

/** Worlds an account remembers, so their codes reach every device signed in to it. */
export const accountWorlds = sqliteTable(
  'account_worlds',
  {
    userId: text('user_id').notNull().references(() => users.id, {onDelete: 'cascade'}),
    worldId: text('world_id').notNull().references(() => users.id, {onDelete: 'cascade'}),
    addedAt: integer('added_at').notNull(),
  },
  table => [
    primaryKey({columns: [table.userId, table.worldId]}),
    index('account_worlds_world_idx').on(table.worldId),
  ],
);

/** Recent new codes and wrong guesses per hashed client address, kept for the rate-limit window. */
export const syncCodeAttempts = sqliteTable(
  'sync_code_attempts',
  {
    id: text('id').primaryKey(),
    clientHash: text('client_hash').notNull(),
    kind: text('kind').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  table => [index('sync_code_attempts_client_idx').on(table.clientHash, table.kind, table.createdAt)],
);
