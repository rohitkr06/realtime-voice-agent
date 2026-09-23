#!/usr/bin/env node
/**
 * Migration: make agent slugs per-owner instead of global.
 *
 * WHY
 *   `agents.agentId` used to be globally unique. Slugs derive from the display
 *   name, so the first tenant to create "Support" owned `support` platform-wide
 *   and every later tenant's create failed with a duplicate-key 500.
 *
 *   The fix is a compound unique index on (ownerId, agentId). But tool
 *   assignments in `agent_tools` were keyed by agentId ALONE — safe only while
 *   agentId was globally unique. Relaxing the agent index without also scoping
 *   agent_tools would turn every tool query cross-tenant. Both must change
 *   together, which is what this script and the matching code change do.
 *
 * WHAT IT DOES
 *   1. Backfills `agent_tools.ownerId` from the owning agent.
 *   2. Drops the old unique index on `agents.agentId`.
 *   3. Drops the old unique index on `agent_tools.{agentId, toolName}`.
 *   The new compound indexes are created by Mongoose on boot.
 *
 * WHEN TO RUN
 *   BEFORE deploying the code change. The backfill is correct only while
 *   agentId is still globally unique — that is what makes agentId -> ownerId
 *   an unambiguous mapping. Running it first is safe for the old code, which
 *   ignores the new field.
 *
 * Idempotent: re-running it is a no-op.
 *
 *   node scripts/migrate-agent-scoping.mjs            # apply
 *   node scripts/migrate-agent-scoping.mjs --dry-run  # report only
 */
import 'dotenv/config';
import { MongoClient } from 'mongodb';

const DRY_RUN = process.argv.includes('--dry-run');
const uri = process.env.MONGODB_URI;
const dbName = process.env.MONGODB_DB_NAME ?? 'livekit_voice_agent';

if (!uri) {
  console.error('MONGODB_URI is not set. Nothing to migrate.');
  process.exit(1);
}

const log = (...args) => console.log(DRY_RUN ? '[dry-run]' : '[migrate]', ...args);

const client = new MongoClient(uri);

try {
  await client.connect();
  const db = client.db(dbName);
  const agents = db.collection('agents');
  const agentTools = db.collection('agent_tools');

  // ── 1. Backfill agent_tools.ownerId ──────────────────────────────────────
  const owned = await agents.find({}, { projection: { agentId: 1, ownerId: 1 } }).toArray();
  const ownerByAgentId = new Map(owned.map((a) => [a.agentId, a.ownerId]));
  log(`found ${owned.length} agent(s)`);

  const needsOwner = await agentTools
    .find({ ownerId: { $exists: false } }, { projection: { _id: 1, agentId: 1 } })
    .toArray();
  log(`${needsOwner.length} tool assignment(s) missing ownerId`);

  let backfilled = 0;
  const orphans = [];
  for (const row of needsOwner) {
    const ownerId = ownerByAgentId.get(row.agentId);
    if (!ownerId) {
      // A tool row whose agent no longer exists. Leaving it is harmless once
      // queries are owner-scoped (nothing will ever match it), but report it
      // so it can be cleaned up deliberately rather than silently.
      orphans.push(row.agentId);
      continue;
    }
    if (!DRY_RUN) {
      await agentTools.updateOne({ _id: row._id }, { $set: { ownerId } });
    }
    backfilled += 1;
  }
  log(`backfilled ${backfilled} tool assignment(s)`);
  if (orphans.length > 0) {
    log(
      `WARNING: ${orphans.length} orphaned tool row(s) reference missing agents:`,
      [...new Set(orphans)].join(', '),
    );
  }

  // ── 2 & 3. Drop superseded unique indexes ────────────────────────────────
  // Mongoose creates the new compound indexes on boot but never removes the
  // old ones, and a leftover unique index on agentId would keep rejecting
  // per-owner slugs that are now legal.
  for (const [collection, indexName] of [
    [agents, 'agentId_1'],
    [agentTools, 'agentId_1_toolName_1'],
  ]) {
    const existing = await collection.indexes();
    const match = existing.find((i) => i.name === indexName && i.unique);
    if (!match) {
      log(`index ${collection.collectionName}.${indexName} already gone`);
      continue;
    }
    if (!DRY_RUN) {
      await collection.dropIndex(indexName);
    }
    log(`dropped unique index ${collection.collectionName}.${indexName}`);
  }

  // ── Safety check: would the new unique index be violated? ────────────────
  const dupes = await agents
    .aggregate([
      { $group: { _id: { ownerId: '$ownerId', agentId: '$agentId' }, n: { $sum: 1 } } },
      { $match: { n: { $gt: 1 } } },
    ])
    .toArray();
  if (dupes.length > 0) {
    log(
      `ERROR: ${dupes.length} (ownerId, agentId) pair(s) are duplicated — the new ` +
        'unique index will fail to build. Resolve these before deploying:',
      JSON.stringify(dupes),
    );
    process.exitCode = 1;
  } else {
    log('no (ownerId, agentId) duplicates — safe to deploy');
  }

  log(DRY_RUN ? 'dry run complete, nothing written' : 'migration complete');
} finally {
  await client.close();
}
