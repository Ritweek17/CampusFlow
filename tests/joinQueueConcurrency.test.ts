import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { LocalSqliteD1Adapter } from '../src/server/sqliteAdapter.ts';
import { LocalQueueHub } from '../src/server/localQueueHub.ts';

function createQueueHub() {
  const db = new LocalSqliteD1Adapter(':memory:');
  db.applyMigrationFile(fileURLToPath(new URL('../migrations/0001_init.sql', import.meta.url)));
  db.prepare(
    `INSERT INTO services (id, name, code_prefix, default_service_sec, rolling_avg_sec)
     VALUES (?, ?, ?, ?, ?)`
  )
    .bind('svc_test', 'Test Service', 'TST', 180, 180)
    .run();
  return { db, queueHub: new LocalQueueHub(db) };
}

test('concurrent retries for one student return one active token', async () => {
  const { db, queueHub } = createQueueHub();
  const attempts = await Promise.all(
    Array.from({ length: 8 }, () => queueHub.joinQueueToken('svc_test', 'cs23b014', 'Student'))
  );

  assert.ok(attempts.every((result) => result.ok));
  const successful = attempts.filter((result) => result.ok);
  assert.equal(successful.filter((result) => !result.alreadyActive).length, 1);
  assert.equal(new Set(successful.map((result) => result.token.id)).size, 1);

  const count = await db
    .prepare(
      `SELECT COUNT(*) as count FROM tokens
       WHERE service_id = ? AND student_identifier = ? AND status IN ('WAITING', 'CALLED', 'SERVING')`
    )
    .bind('svc_test', 'CS23B014')
    .first<{ count: number }>();
  assert.equal(Number(count?.count), 1);
});

test('concurrent joins allocate unique token slots and sequence numbers', async () => {
  const { db, queueHub } = createQueueHub();
  const attempts = await Promise.all(
    Array.from({ length: 8 }, (_, index) =>
      queueHub.joinQueueToken('svc_test', `student-${index}`, `Student ${index}`)
    )
  );

  assert.ok(attempts.every((result) => result.ok));
  const successful = attempts.filter((result) => result.ok);
  assert.equal(successful.length, 8);
  assert.equal(new Set(successful.map((result) => result.token.tokenCode)).size, 8);
  assert.equal(new Set(successful.map((result) => result.token.sequenceNumber)).size, 8);
});
