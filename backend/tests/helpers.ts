import request from 'supertest';
import type { Express } from 'express';
import { UserRole } from '@prisma/client';
import { hashPassword } from '../src/lib/password';
import { prisma } from '../src/lib/prisma';

export const SYNTHETIC_PASSWORD = 'secure-password-1';

export const PDF_BUFFER = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n',
);

/**
 * Generates a valid multi-page PDF 1.4 buffer with real text streams that pdf-parse extracts cleanly.
 */
export function buildDigitalPdf(pagesLines: string[][]): Buffer {
  const objects: string[] = [];
  const pageObjectIds: number[] = [];

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj');
  objects.push('');
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj');

  let nextId = 4;
  for (const lines of pagesLines) {
    const pageId = nextId++;
    const contentId = nextId++;
    pageObjectIds.push(pageId);

    const escapedCommands = lines
      .map((line, index) => {
        const safe = line.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)');
        const y = 740 - index * 18;
        return `1 0 0 1 50 ${y} Tm (${safe}) Tj`;
      })
      .join('\n');
    const stream = `BT\n/F1 12 Tf\n${escapedCommands}\nET\n`;

    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>\nendobj`,
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}endstream\nendobj`,
    );
  }

  const kids = pageObjectIds.map((id) => `${id} 0 R`).join(' ');
  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${pageObjectIds.length} >>\nendobj`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += `${obj}\n`;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, 'utf8');
}

export const PNG_BUFFER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x00, 0x02, 0x00, 0x01, 0xe2, 0x21, 0xbc, 0x33, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

export function uniqueEmail(prefix: string): string {
  return `${prefix}.${Date.now()}.${Math.floor(Math.random() * 10_000)}@example.test`;
}

export function cookieHeader(setCookie: string | string[] | undefined): string[] {
  if (!setCookie) {
    return [];
  }
  return Array.isArray(setCookie) ? setCookie : [setCookie];
}

export async function registerSupplier(
  app: Express,
  overrides: Partial<{
    name: string;
    email: string;
    password: string;
    companyName: string;
  }> = {},
) {
  const payload = {
    name: overrides.name ?? 'Supplier Contact',
    email: overrides.email ?? uniqueEmail('supplier'),
    password: overrides.password ?? SYNTHETIC_PASSWORD,
    companyName: overrides.companyName ?? 'Acme Components Ltd',
  };

  const response = await request(app).post('/api/auth/register').send(payload);
  return { response, payload };
}

export async function loginAs(
  app: Express,
  email: string,
  password = SYNTHETIC_PASSWORD,
): Promise<string[]> {
  const response = await request(app).post('/api/auth/login').send({ email, password });
  if (response.status !== 200) {
    throw new Error(`Login failed for ${email}: ${response.status} ${JSON.stringify(response.body)}`);
  }
  return cookieHeader(response.headers['set-cookie']);
}

export async function createStaffUser(role: typeof UserRole.REVIEWER | typeof UserRole.ADMIN) {
  const email = uniqueEmail(role.toLowerCase());
  const user = await prisma.user.create({
    data: {
      name: `${role} Synthetic`,
      email,
      passwordHash: await hashPassword(SYNTHETIC_PASSWORD),
      role,
      isActive: true,
    },
  });
  return { user, email };
}

export async function ensureCoreDocumentTypes() {
  const codes = ['BUSINESS_REGISTRATION', 'BANK_CONFIRMATION', 'INSURANCE_CERTIFICATE'] as const;
  const types = [];
  for (const code of codes) {
    types.push(
      await prisma.documentType.upsert({
        where: { code },
        update: { active: true, required: true },
        create: {
          code,
          name: code.replaceAll('_', ' '),
          description: `${code} synthetic type`,
          required: true,
          active: true,
        },
      }),
    );
  }
  return types;
}

export async function ensureCoreChecklistItems(
  types: Array<{ id: string; code: string; name: string }>,
) {
  for (const type of types) {
    const existing = await prisma.checklistItem.findFirst({
      where: { title: `${type.code} present`, version: '1.0' },
    });
    if (!existing) {
      await prisma.checklistItem.create({
        data: {
          title: `${type.code} present`,
          description: `Confirm ${type.name} is present`,
          documentTypeId: type.id,
          isRequired: true,
          isActive: true,
          version: '1.0',
          effectiveDate: new Date('2026-01-01T00:00:00.000Z'),
        },
      });
    }
  }
}

export async function uploadRequiredDocuments(
  app: Express,
  cookie: string[],
  supplierId: string,
  types: Array<{ id: string; code: string }>,
) {
  for (const type of types) {
    const upload = await request(app)
      .post(`/api/suppliers/${supplierId}/documents`)
      .set('Cookie', cookie)
      .field('documentTypeId', type.id)
      .attach('file', PDF_BUFFER, {
        filename: `${type.code}.pdf`,
        contentType: 'application/pdf',
      });
    if (upload.status !== 201) {
      throw new Error(`Upload failed for ${type.code}: ${upload.status}`);
    }
  }
}

export async function cleanupUserByEmail(email: string): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
    include: { supplierAsContact: true },
  });
  if (!user) {
    return;
  }

  if (user.supplierAsContact) {
    await prisma.supplier.delete({ where: { id: user.supplierAsContact.id } });
  }

  await prisma.checklistCheck.deleteMany({ where: { checkedById: user.id } });
  await prisma.reviewAction.deleteMany({ where: { reviewerId: user.id } });
  await prisma.documentRequest.deleteMany({ where: { reviewerId: user.id } });
  await prisma.supplierDocument.deleteMany({ where: { uploadedById: user.id } });

  await prisma.auditLog.deleteMany({
    where: {
      OR: [{ actorId: user.id }, { entityId: user.id }, { entityId: email.toLowerCase() }],
    },
  });
  await prisma.user.delete({ where: { id: user.id } });
}

export async function cleanupAiExecutionLogs(supplierIds: string[]): Promise<void> {
  if (supplierIds.length === 0) {
    return;
  }
  await prisma.aiExecutionLog.deleteMany({
    where: { supplierId: { in: supplierIds } },
  });
}
