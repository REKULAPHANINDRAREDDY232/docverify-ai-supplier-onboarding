import request from 'supertest';
import { DetectedDocumentType, ExtractedFieldKey, ExtractedFieldStatus, UserRole } from '@prisma/client';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import {
  cleanupUserByEmail,
  cookieHeader,
  createStaffUser,
  ensureCoreDocumentTypes,
  loginAs,
  registerSupplier,
} from './helpers';

const app = createApp();

function buildDigitalPdf(pagesLines: string[][]): Buffer {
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

describe('US-04 Document extraction & preprocessing workflow', () => {
  const createdEmails: string[] = [];

  afterAll(async () => {
    for (const email of createdEmails) {
      await cleanupUserByEmail(email);
    }
    await prisma.$disconnect();
  });

  it('extracts multi-page PDF fields with document & page traceability, enforces RBAC, and is idempotent across versions', async () => {
    const docTypes = await ensureCoreDocumentTypes();
    const businessRegType = docTypes.find((t) => t.code === 'BUSINESS_REGISTRATION')!;
    const insuranceType = docTypes.find((t) => t.code === 'INSURANCE_CERTIFICATE')!;

    const { response: regRes, payload } = await registerSupplier(app, {
      companyName: 'Vertex Precision Ltd',
    });
    expect(regRes.status).toBe(201);
    createdEmails.push(payload.email);

    const supplierCookies = cookieHeader(regRes.headers['set-cookie']);
    const suppliersRes = await request(app).get('/api/suppliers').set('Cookie', supplierCookies);
    expect(suppliersRes.status).toBe(200);
    const supplierId = suppliersRes.body.data.suppliers[0].id as string;

    const { email: reviewerEmail } = await createStaffUser(UserRole.REVIEWER);
    createdEmails.push(reviewerEmail);
    const reviewerCookies = await loginAs(app, reviewerEmail);

    const businessRegPdf = buildDigitalPdf([
      [
        'Certificate of Incorporation',
        'Business Registration Certificate',
        'Legal Company Name: Vertex Precision Ltd',
        'Trading Name: Vertex Components',
      ],
      [
        'Registration Number: REG-2026-7788',
        'Issue Date: 10 February 2026',
        'Expiry Date: 10 February 2029',
      ],
    ]);

    const insurancePdf = buildDigitalPdf([
      [
        'Certificate of Insurance',
        'Public Liability Policy',
        'Insured Legal Name: Vertex Precision Ltd',
        'Coverage Amount: USD 5,000,000',
        'Valid Until: 2027-12-31',
      ],
    ]);

    // Upload both documents as supplier
    const upload1 = await request(app)
      .post(`/api/suppliers/${supplierId}/documents`)
      .set('Cookie', supplierCookies)
      .field('documentTypeId', businessRegType.id)
      .attach('file', businessRegPdf, {
        filename: 'vertex-registration.pdf',
        contentType: 'application/pdf',
      });
    expect(upload1.status).toBe(201);
    const regDocId = upload1.body.data.document.id as string;

    const upload2 = await request(app)
      .post(`/api/suppliers/${supplierId}/documents`)
      .set('Cookie', supplierCookies)
      .field('documentTypeId', insuranceType.id)
      .attach('file', insurancePdf, {
        filename: 'vertex-insurance.pdf',
        contentType: 'application/pdf',
      });
    expect(upload2.status).toBe(201);

    // Supplier contact cannot call reviewer extraction endpoints
    const forbiddenExtract = await request(app)
      .post(`/api/reviewer/suppliers/${supplierId}/extract`)
      .set('Cookie', supplierCookies)
      .send({});
    expect(forbiddenExtract.status).toBe(403);

    const forbiddenRead = await request(app)
      .get(`/api/reviewer/suppliers/${supplierId}/extractions`)
      .set('Cookie', supplierCookies);
    expect(forbiddenRead.status).toBe(403);

    // Reviewer triggers extraction for supplier
    const extractRes = await request(app)
      .post(`/api/reviewer/suppliers/${supplierId}/extract`)
      .set('Cookie', reviewerCookies)
      .send({});
    expect(extractRes.status).toBe(200);
    expect(extractRes.body.data).toMatchObject({
      supplierId,
      totalActiveDocuments: 2,
      processedCount: 2,
      skippedCount: 0,
      failedCount: 0,
    });

    // Reviewer fetches extractions + profile comparison
    const getRes = await request(app)
      .get(`/api/reviewer/suppliers/${supplierId}/extractions`)
      .set('Cookie', reviewerCookies);
    expect(getRes.status).toBe(200);
    expect(getRes.body.data.extractions).toHaveLength(2);

    const regExtraction = getRes.body.data.extractions.find(
      (e: { documentId: string }) => e.documentId === regDocId,
    );
    expect(regExtraction).toBeDefined();
    expect(regExtraction.detectedDocumentType).toBe(DetectedDocumentType.BUSINESS_REGISTRATION);
    expect(regExtraction.pageCount).toBe(2);
    expect(regExtraction.pages).toHaveLength(2);
    expect(regExtraction.pages[0].pageNumber).toBe(1);
    expect(regExtraction.pages[1].pageNumber).toBe(2);
    expect(regExtraction.rawText).toContain('Vertex Precision Ltd');
    expect(regExtraction.normalizedText).toContain('REG-2026-7788');

    const comparison = getRes.body.data.comparison as Array<{
      fieldKey: ExtractedFieldKey;
      status: ExtractedFieldStatus;
      extractedValue: string | null;
      normalizedValue: string | null;
      sources: Array<{ documentId: string; pageNumber: number | null; originalFilename: string }>;
    }>;

    const regNumRow = comparison.find((r) => r.fieldKey === ExtractedFieldKey.REGISTRATION_NUMBER);
    expect(regNumRow?.status).toBe(ExtractedFieldStatus.EXTRACTED);
    expect(regNumRow?.extractedValue).toBe('REG-2026-7788');
    expect(regNumRow?.sources[0]).toMatchObject({
      documentId: regDocId,
      originalFilename: 'vertex-registration.pdf',
      pageNumber: 2,
    });

    const coverageRow = comparison.find(
      (r) => r.fieldKey === ExtractedFieldKey.INSURANCE_COVERAGE_AMOUNT,
    );
    expect(coverageRow?.status).toBe(ExtractedFieldStatus.EXTRACTED);
    expect(coverageRow?.normalizedValue).toBe('USD 5000000.00');
    expect(coverageRow?.sources[0].pageNumber).toBe(1);

    // Bank account holder was never uploaded -> must be MISSING, not invented
    const bankRow = comparison.find((r) => r.fieldKey === ExtractedFieldKey.BANK_ACCOUNT_HOLDER);
    expect(bankRow?.status).toBe(ExtractedFieldStatus.MISSING);
    expect(bankRow?.extractedValue).toBeNull();

    // Idempotency check: re-running extraction skips both already-processed document versions
    const secondRun = await request(app)
      .post(`/api/reviewer/suppliers/${supplierId}/extract`)
      .set('Cookie', reviewerCookies)
      .send({});
    expect(secondRun.status).toBe(200);
    expect(secondRun.body.data).toMatchObject({
      processedCount: 0,
      skippedCount: 2,
      failedCount: 0,
    });

    const countInDb = await prisma.documentExtraction.count({ where: { supplierId } });
    expect(countInDb).toBe(2);

    // Single-document endpoint is also idempotent unless force=true
    const repeatDoc = await request(app)
      .post(`/api/reviewer/documents/${regDocId}/extract`)
      .set('Cookie', reviewerCookies)
      .send({});
    expect(repeatDoc.status).toBe(200);
    expect(repeatDoc.body.data.alreadyProcessed).toBe(true);

    // Uploading a replacement document version triggers extraction only for the new version
    const replacementPdf = buildDigitalPdf([
      [
        'Certificate of Incorporation',
        'Legal Company Name: Vertex Precision Ltd',
        'Registration Number: REG-2026-9999',
      ],
    ]);
    const replaceRes = await request(app)
      .post(`/api/suppliers/${supplierId}/documents`)
      .set('Cookie', supplierCookies)
      .field('documentTypeId', businessRegType.id)
      .attach('file', replacementPdf, {
        filename: 'vertex-registration-v2.pdf',
        contentType: 'application/pdf',
      });
    expect(replaceRes.status).toBe(201);

    const thirdRun = await request(app)
      .post(`/api/reviewer/suppliers/${supplierId}/extract`)
      .set('Cookie', reviewerCookies)
      .send({});
    expect(thirdRun.status).toBe(200);
    expect(thirdRun.body.data).toMatchObject({
      totalActiveDocuments: 2,
      processedCount: 1,
      skippedCount: 1,
      failedCount: 0,
    });

    // Old extraction is preserved for audit alongside the new version's extraction
    const totalExtractions = await prisma.documentExtraction.count({ where: { supplierId } });
    expect(totalExtractions).toBe(3);
  });
});
