import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../lib/types.ts';
import type { AppVariables } from '../middleware/auth.ts';
import {
  createDocumentRecord,
  listPendingDocuments,
  revokeDocumentByCertId,
  signDocumentByCertId,
  verifyDocumentByCertId,
} from '../lib/db.ts';
import { sanitizeText } from '../lib/sanitize.ts';
import { getAuthenticatedUser, getDocsSecret, requireAuth } from '../middleware/auth.ts';
import { rateLimit } from '../middleware/rateLimit.ts';

const generateSchema = z.object({
  templateType: z.enum(['BONAFIDE', 'NOC', 'CHARACTER']),
  studentName: z.string().trim().min(2, 'Student name is required.').max(80),
  guardianName: z.string().trim().min(2, 'Father / Guardian name is required.').max(80),
  rollNumber: z
    .string()
    .trim()
    .min(3, 'Enter a valid Roll Number.')
    .max(32)
    .regex(/^[A-Za-z0-9\-/]+$/, 'Roll number may only contain letters, numbers, and hyphens.'),
  course: z.string().trim().min(2, 'Course / Department is required.').max(80),
  semester: z.string().trim().min(1, 'Semester / Year is required.').max(32),
  session: z.string().trim().min(4, 'Academic session is required.').max(32),
  purpose: z.string().trim().min(4, 'Specify purpose of certificate.').max(200),
  instantDemoSign: z.boolean().optional().default(false),
});

const revokeSchema = z.object({
  reason: z.string().trim().min(3, 'Provide a brief revocation reason.').max(200),
});

export const docsRoutes = new Hono<{ Bindings: AppBindings; Variables: AppVariables }>();

// Public: Generate a digital certificate request (or instant-sign in Demo Sandbox mode)
docsRoutes.post(
  '/generate',
  rateLimit({
    bucketName: 'docs-generate',
    limit: 20,
    windowMs: 60_000,
    message: 'Too many certificate requests from this session. Please wait a minute.',
  }),
  async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = generateSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid certificate input.' }, 400);
    }

    const user = await getAuthenticatedUser(c);
    const canInstantSign =
      parsed.data.instantDemoSign &&
      (c.env.DEMO_ACCESS_ENABLED === 'true' || user?.role === 'STAFF' || user?.role === 'ADMIN');

    const certificate = await createDocumentRecord(
      c.env.DB,
      {
        templateType: parsed.data.templateType,
        studentName: sanitizeText(parsed.data.studentName, 80),
        guardianName: sanitizeText(parsed.data.guardianName, 80),
        rollNumber: sanitizeText(parsed.data.rollNumber, 32),
        course: sanitizeText(parsed.data.course, 80),
        semester: sanitizeText(parsed.data.semester, 32),
        session: sanitizeText(parsed.data.session, 32),
        purpose: sanitizeText(parsed.data.purpose, 200),
        instantDemoSign: canInstantSign,
      },
      getDocsSecret(c)
    );

    if (!canInstantSign) {
      await c.env.QUEUE_HUB_CLIENT.broadcast(['display:campus'], { type: 'display:refresh' });
    }

    return c.json({ certificate }, 201);
  }
);

// Public: Cryptographic HMAC-SHA256 verification for QR & reference ID checks
docsRoutes.get(
  '/verify/:certId',
  rateLimit({
    bucketName: 'docs-verify',
    limit: 60,
    windowMs: 60_000,
  }),
  async (c) => {
    const certId = sanitizeText(c.req.param('certId') || '', 40);
    if (!certId) {
      return c.json({ error: 'Certificate Reference ID is required.' }, 400);
    }
    const result = await verifyDocumentByCertId(c.env.DB, certId, getDocsSecret(c));
    return c.json(result);
  }
);

// Staff/Admin: List pending signature requests
docsRoutes.get('/pending', requireAuth(['STAFF', 'ADMIN']), async (c) => {
  const documents = await listPendingDocuments(c.env.DB);
  return c.json({ documents });
});

// Staff/Admin: Approve & cryptographically sign a pending certificate
docsRoutes.patch('/:certId/sign', requireAuth(['STAFF', 'ADMIN']), async (c) => {
  const certId = sanitizeText(c.req.param('certId') || '', 40);
  const user = c.get('user')!;
  const designation = user.role === 'ADMIN' ? 'Registrar' : 'Authorized Desk Officer';

  const result = await signDocumentByCertId(
    c.env.DB,
    certId,
    user.name,
    designation,
    getDocsSecret(c)
  );

  if (!result.ok) {
    return c.json({ error: result.error }, result.status as 404 | 409 | 500);
  }
  return c.json({ certificate: result.certificate });
});

// Staff/Admin: Revoke an issued or pending certificate
docsRoutes.patch('/:certId/revoke', requireAuth(['STAFF', 'ADMIN']), async (c) => {
  const certId = sanitizeText(c.req.param('certId') || '', 40);
  const body = await c.req.json().catch(() => null);
  const parsed = revokeSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? 'Revocation reason is required.' }, 400);
  }

  const result = await revokeDocumentByCertId(
    c.env.DB,
    certId,
    sanitizeText(parsed.data.reason, 200)
  );
  if (!result.ok) {
    return c.json({ error: result.error }, result.status as 404 | 409 | 500);
  }
  return c.json({ certificate: result.certificate });
});
