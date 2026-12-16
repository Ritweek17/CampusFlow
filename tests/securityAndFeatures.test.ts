import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { LocalSqliteD1Adapter } from '../src/server/sqliteAdapter.ts';
import { LocalQueueHub } from '../src/server/localQueueHub.ts';
import {
  createDocumentRecord,
  getDisplaySnapshot,
  lookupTokensByQuery,
  markTokenPrecheckReady,
  revokeDocumentByCertId,
  signDocumentByCertId,
  verifyDocumentByCertId,
} from '../src/worker/lib/db.ts';
import {
  createTokenOwnershipSecret,
  verifyTokenOwnershipSecret,
} from '../src/worker/lib/crypto.ts';

function createTestEnv() {
  const db = new LocalSqliteD1Adapter(':memory:');
  db.applyMigrationFile(fileURLToPath(new URL('../migrations/0001_init.sql', import.meta.url)));

  db.prepare(
    `INSERT INTO services (id, name, code_prefix, default_service_sec, rolling_avg_sec)
     VALUES (?, ?, ?, ?, ?)`
  )
    .bind('svc_test', 'Test Desk', 'TST', 180, 180)
    .run();

  db.prepare(
    `INSERT INTO counters (id, name, service_id, status)
     VALUES (?, ?, ?, ?)`
  )
    .bind('cnt_test', 'Counter 1', 'svc_test', 'OPEN')
    .run();

  return {
    db,
    queueHub: new LocalQueueHub(db),
    docsSecret: 'test-docs-hmac-secret-0123456789abcdef',
    jwtSecret: 'test-jwt-ownership-secret-0123456789ab',
  };
}

test('HMAC-SHA256 certificate signing, tamper rejection, and revocation', async () => {
  const { db, docsSecret } = createTestEnv();

  const pending = await createDocumentRecord(
    db,
    {
      templateType: 'BONAFIDE',
      studentName: 'Aarav Sharma',
      guardianName: 'Rajesh Sharma',
      rollNumber: 'CS24B011',
      course: 'B.Tech Computer Science',
      semester: 'Semester 4',
      session: '2025-26',
      purpose: 'Education Loan Verification',
      instantDemoSign: false,
    },
    docsSecret
  );

  assert.equal(pending.status, 'PENDING');
  const beforeSign = await verifyDocumentByCertId(db, pending.certId, docsSecret);
  assert.equal(beforeSign.status, 'INVALID');

  const signedRes = await signDocumentByCertId(
    db,
    pending.certId,
    'Dr. Meera Deshmukh',
    'Registrar',
    docsSecret
  );
  assert.equal(signedRes.ok, true);
  if (!signedRes.ok) return;

  const validRes = await verifyDocumentByCertId(db, pending.certId, docsSecret);
  assert.equal(validRes.status, 'VALID');
  assert.ok(validRes.signatureShortHash?.startsWith('HMAC-SHA256:'));

  // Simulate database tampering on student_name without valid re-signing
  await db
    .prepare(`UPDATE documents SET student_name = ? WHERE cert_id = ?`)
    .bind('Tampered Name', pending.certId)
    .run();
  const tamperedRes = await verifyDocumentByCertId(db, pending.certId, docsSecret);
  assert.equal(tamperedRes.status, 'INVALID');
  assert.match(tamperedRes.reason ?? '', /tampered/i);

  // Restore original name, verify valid again, then revoke
  await db
    .prepare(`UPDATE documents SET student_name = ? WHERE cert_id = ?`)
    .bind('Aarav Sharma', pending.certId)
    .run();
  const revokeRes = await revokeDocumentByCertId(db, pending.certId, 'Duplicate request');
  assert.equal(revokeRes.ok, true);

  const revokedCheck = await verifyDocumentByCertId(db, pending.certId, docsSecret);
  assert.equal(revokedCheck.status, 'REVOKED');
  assert.equal(revokedCheck.certificate?.revokeReason, 'Duplicate request');
});

test('student token ownership secret blocks cross-token IDOR', async () => {
  const { jwtSecret } = createTestEnv();
  const secretA = await createTokenOwnershipSecret('tok_alpha', jwtSecret);

  assert.equal(await verifyTokenOwnershipSecret('tok_alpha', secretA, jwtSecret), true);
  assert.equal(await verifyTokenOwnershipSecret('tok_beta', secretA, jwtSecret), false);
  assert.equal(await verifyTokenOwnershipSecret('tok_alpha', 'forged-secret', jwtSecret), false);
});

test('proactive delay shifts token +3 slots once and pre-check marks READY', async () => {
  const { db, queueHub } = createTestEnv();

  const joins = [];
  for (let i = 1; i <= 5; i++) {
    const res = await queueHub.joinQueueToken('svc_test', `CS24B00${i}`, `Student ${i}`);
    assert.equal(res.ok, true);
    if (res.ok) joins.push(res.token);
  }

  const firstToken = joins[0];
  assert.equal(firstToken.positionAhead, 0);

  const delayed = await queueHub.delayToken(firstToken.id);
  assert.equal(delayed.ok, true);
  if (!delayed.ok) return;
  assert.equal(delayed.shiftedSlots, 3);
  assert.equal(delayed.token.delayCount, 1);
  assert.equal(delayed.token.positionAhead, 3);

  // Second delay should be rejected (one-time allowance)
  const secondDelay = await queueHub.delayToken(firstToken.id);
  assert.equal(secondDelay.ok, false);

  const readyRes = await markTokenPrecheckReady(db, firstToken.id);
  assert.equal(readyRes.ok, true);
  if (readyRes.ok) {
    assert.equal(readyRes.token.precheckReady, true);
  }
});

test('public lookup masks PII and display snapshot contains zero PII', async () => {
  const { db, queueHub } = createTestEnv();

  const joined = await queueHub.joinQueueToken('svc_test', '9876543210', 'Rohan Kulkarni');
  assert.equal(joined.ok, true);
  if (!joined.ok) return;

  const lookup = await lookupTokensByQuery(db, '9876543210');
  assert.equal(lookup.length, 1);
  assert.equal(lookup[0].studentIdentifier, '****3210');
  assert.equal(lookup[0].studentName, 'Rohan K.');

  const called = await queueHub.callNext('cnt_test', 'usr_staff1');
  assert.equal(called.ok, true);

  const snapshot = await getDisplaySnapshot(db);
  assert.equal(snapshot.nowServing.length, 1);
  assert.equal(snapshot.nowServing[0].token?.tokenCode, joined.token.tokenCode);
  assert.equal(snapshot.nowServing[0].token?.studentName, null);
});
