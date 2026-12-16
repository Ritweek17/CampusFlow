import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { getRequestListener } from '@hono/node-server';
import { createApiApp } from './src/worker/app.ts';
import { seedCampusDatabase } from './src/worker/lib/db.ts';
import { getAuthenticatedUserFromRequest } from './src/worker/middleware/auth.ts';
import type { AppBindings } from './src/worker/lib/types.ts';
import { LocalSqliteD1Adapter } from './src/server/sqliteAdapter.ts';
import { LocalQueueHub } from './src/server/localQueueHub.ts';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

async function prepareDatabase(db: LocalSqliteD1Adapter, migrationPath: string) {
  db.applyMigrationFile(migrationPath);
  const safeAlters = [
    `ALTER TABLE services ADD COLUMN opening_hours TEXT NOT NULL DEFAULT '09:30 AM – 04:30 PM';`,
    `ALTER TABLE services ADD COLUMN next_open_label TEXT NOT NULL DEFAULT 'Tomorrow 09:30 AM IST';`,
    `ALTER TABLE services ADD COLUMN max_queue_capacity INTEGER NOT NULL DEFAULT 999;`,
    `ALTER TABLE services ADD COLUMN next_service_id TEXT;`,
    `ALTER TABLE tokens ADD COLUMN is_reserved INTEGER NOT NULL DEFAULT 0;`,
    `ALTER TABLE tokens ADD COLUMN delay_count INTEGER NOT NULL DEFAULT 0;`,
    `ALTER TABLE tokens ADD COLUMN precheck_ready INTEGER NOT NULL DEFAULT 0;`,
  ];
  for (const sql of safeAlters) {
    try {
      await db.exec(sql);
    } catch {
      // column already exists
    }
  }
  await db.exec(`
    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      cert_id TEXT UNIQUE NOT NULL,
      template_type TEXT NOT NULL CHECK(template_type IN ('BONAFIDE', 'NOC', 'CHARACTER')),
      student_name TEXT NOT NULL,
      guardian_name TEXT NOT NULL,
      roll_number TEXT NOT NULL,
      course TEXT NOT NULL,
      semester TEXT NOT NULL,
      session TEXT NOT NULL,
      purpose TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'SIGNED', 'REVOKED')),
      signer_name TEXT,
      signer_designation TEXT,
      signature_hash TEXT,
      issued_at TEXT,
      revoked_at TEXT,
      revoke_reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_documents_cert_id ON documents(cert_id);
    CREATE INDEX IF NOT EXISTS idx_documents_status_created ON documents(status, created_at DESC);
  `);
}

async function startServer() {
  const rootDir = process.cwd();
  const dbPath = path.resolve(rootDir, '.data', 'campusflow.db');
  const demoDbPath = path.resolve(rootDir, '.data', 'campusflow-demo.db');
  const migrationPath = path.resolve(rootDir, 'migrations', '0001_init.sql');

  const sqliteDb = new LocalSqliteD1Adapter(dbPath);
  await prepareDatabase(sqliteDb, migrationPath);
  const seedInfo = await seedCampusDatabase(sqliteDb, false, {
    demoData: true,
    docsSigningSecret: process.env.DOCS_SIGNING_SECRET,
  });

  const demoSqliteDb = new LocalSqliteD1Adapter(demoDbPath);
  await prepareDatabase(demoSqliteDb, migrationPath);
  await seedCampusDatabase(demoSqliteDb, false, {
    demoData: true,
    docsSigningSecret: process.env.DOCS_SIGNING_SECRET,
  });

  const queueHub = new LocalQueueHub(sqliteDb);
  const demoQueueHub = new LocalQueueHub(demoSqliteDb);
  const apiApp = createApiApp();

  const demoAccessEnabled = process.env.DEMO_ACCESS_ENABLED || 'true';
  const sharedConfig = {
    JWT_SECRET: process.env.JWT_SECRET,
    DOCS_SIGNING_SECRET: process.env.DOCS_SIGNING_SECRET,
    CAMPUS_TIMEZONE: process.env.CAMPUS_TIMEZONE || 'Asia/Kolkata',
    DEMO_SEED_ENABLED: process.env.DEMO_SEED_ENABLED || (IS_PROD ? 'false' : 'true'),
    DEMO_ACCESS_ENABLED: demoAccessEnabled,
  };

  const liveBindings: AppBindings = {
    DB: sqliteDb,
    DEMO_DB: demoSqliteDb,
    QUEUE_HUB_CLIENT: queueHub,
    ...sharedConfig,
  };

  const demoBindings: AppBindings = {
    DB: demoSqliteDb,
    DEMO_DB: demoSqliteDb,
    QUEUE_HUB_CLIENT: demoQueueHub,
    ...sharedConfig,
  };

  const honoListener = getRequestListener(async (req) => {
    const reqUser = await getAuthenticatedUserFromRequest(req, process.env.JWT_SECRET);
    const useDemo = reqUser?.demo === true && demoAccessEnabled === 'true';
    return apiApp.fetch(req, useDemo ? demoBindings : liveBindings);
  });

  const app = express();
  app.set('trust proxy', 1);

  // Mount all /api/* routes directly into our shared Hono application
  app.use('/api', (req, res) => {
    // Restore original /api prefix since Express strips mount path from req.url
    req.url = req.originalUrl;
    honoListener(req, res);
  });

  // Serve rendered launch reel assets with byte-range streaming in both dev and prod
  app.use(
    '/brag',
    express.static(path.resolve(rootDir, 'public', 'brag'), {
      acceptRanges: true,
      maxAge: '5m',
    })
  );

  const server = http.createServer(app);

  // Attach WebSocket upgrade handler strictly for /ws
  server.on('upgrade', (req, socket, head) => {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;
    if (pathname === '/ws') {
      queueHub.handleUpgrade(req, socket, head);
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(rootDir, 'dist');
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '1y',
        immutable: true,
      })
    );
    app.use(express.static(distDir, { maxAge: '5m' }));
    app.use((_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[CampusFlow] Live server listening on http://0.0.0.0:${PORT} (IST date: ${seedInfo.queueDate}, seeded: ${seedInfo.seeded})`
    );
  });
}

startServer().catch((err) => {
  console.error('[CampusFlow] Failed to boot server:', err);
  process.exit(1);
});
