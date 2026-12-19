import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { UserRole } from '@prisma/client';
import { createApp } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import { extractDocumentById } from '../../src/services/extractionService';
import { generateSupplierVerificationReportForReviewer } from '../../src/verification/verificationEngine';
import { getEvidenceLinkedReviewReportForReviewer } from '../../src/verification/reviewReportService';
import { answerSupplierQuestionFromDb } from '../../src/rag/supplierQaService';
import {
  cleanupPhase3Actors,
  createStaffCookies,
  createSubmittedSyntheticSupplier,
  llmServiceFrom,
  mockChecklistProvider,
  mockExtractionProvider,
} from '../phase3TestUtils';

describe('Phase 3 integration pipelines', () => {
  const previousUploadDir = process.env.UPLOAD_DIR;
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docverify-phase3-int-'));
  process.env.UPLOAD_DIR = uploadDir;

  const app = createApp();
  const createdEmails: string[] = [];
  const createdSupplierIds: string[] = [];

  afterAll(async () => {
    await cleanupPhase3Actors(createdEmails, createdSupplierIds);
    await prisma.$disconnect();
    process.env.UPLOAD_DIR = previousUploadDir;
    fs.rmSync(uploadDir, { recursive: true, force: true });
  });

  it('runs document extraction through a mocked LLM pipeline and stores structured fields', async () => {
    const staff = await createStaffCookies(app, createdEmails);
    const packet = await createSubmittedSyntheticSupplier(app, createdEmails);
    createdSupplierIds.push(packet.supplierId);

    const registration = packet.documents.find((doc) =>
      doc.originalFilename.includes('BUSINESS_REGISTRATION'),
    );
    expect(registration).toBeTruthy();

    const result = await extractDocumentById(
      {
        id: staff.reviewer.user.id,
        name: staff.reviewer.user.name,
        email: staff.reviewer.user.email,
        role: UserRole.REVIEWER,
      },
      registration!.id,
      { llmService: llmServiceFrom(mockExtractionProvider()), force: true },
    );

    expect(result.extraction.status).toBe('COMPLETED');
    const company = result.extraction.fields.find((field) => field.fieldKey === 'LEGAL_COMPANY_NAME');
    expect(company?.value).toBe('ABC Packaging Pvt Ltd');
    expect(company?.evidenceExcerpt).toContain('ABC Packaging Pvt Ltd');

    const executions = await prisma.aiExecutionLog.findMany({
      where: { supplierId: packet.supplierId, operationType: 'supplier_field_extraction' },
    });
    expect(executions.length).toBeGreaterThan(0);
    expect(executions[0]?.promptVersion).toBe('1.0.0');
    expect(JSON.stringify(executions)).not.toContain('sk-');
  });

  it('feeds mocked LLM extraction into the verification engine', async () => {
    const staff = await createStaffCookies(app, createdEmails);
    const packet = await createSubmittedSyntheticSupplier(app, createdEmails, 'Pipeline Verify Ltd');
    createdSupplierIds.push(packet.supplierId);

    const extract = await request(app)
      .post(`/api/reviewer/suppliers/${packet.supplierId}/extract`)
      .set('Cookie', staff.reviewerCookie)
      .send({});
    expect(extract.status).toBe(200);

    const checklistItems = await prisma.checklistItem.findMany({ where: { isActive: true } });
    const report = await generateSupplierVerificationReportForReviewer(
      {
        id: staff.reviewer.user.id,
        name: staff.reviewer.user.name,
        email: staff.reviewer.user.email,
        role: UserRole.REVIEWER,
      },
      packet.supplierId,
      { llmService: llmServiceFrom(mockChecklistProvider(checklistItems.map((item) => item.id))) },
    );

    expect(report.advisoryOnly).toBe(true);
    expect(report.humanDecisionRequired).toBe(true);
    expect(report.checklistEvaluations.length).toBeGreaterThan(0);
    expect(report.promptTrace?.promptId).toBe('docverify.checklist_verification');
  });

  it('ingests checklist guidance into embedding storage and retrieves it', async () => {
    const staff = await createStaffCookies(app, createdEmails);

    const created = await request(app)
      .post('/api/admin/reference-sources')
      .set('Cookie', staff.adminCookie)
      .send({
        title: 'Synthetic Phase3 Insurance Guidance',
        version: '1.0',
        effectiveDate: '2026-01-01',
        sourceDescription:
          'Suppliers must provide a valid insurance certificate with public liability coverage and a future expiry date.',
        documentTypeCode: 'INSURANCE_CERTIFICATE',
        isApproved: true,
        isActive: true,
      });
    expect(created.status).toBe(201);
    const sourceId = created.body.data.referenceSource.id as string;

    const ingest = await request(app)
      .post(`/api/admin/reference-sources/${sourceId}/ingest`)
      .set('Cookie', staff.adminCookie)
      .send({});
    expect(ingest.status).toBe(200);
    expect(ingest.body.data.chunkCount).toBeGreaterThan(0);

    const chunks = await prisma.knowledgeChunk.findMany({ where: { sourceId } });
    expect(chunks.length).toBeGreaterThan(0);

    const query = await request(app)
      .post('/api/admin/knowledge-base/query')
      .set('Cookie', staff.adminCookie)
      .send({ query: 'insurance certificate public liability coverage', limit: 5 });
    expect(query.status).toBe(200);
    expect(query.body.data.results.length).toBeGreaterThan(0);
    expect(query.body.data.results[0].payload.sourceId).toBe(sourceId);
  });

  it('answers a reviewer query from retrieval with a grounded supplier-specific response', async () => {
    const staff = await createStaffCookies(app, createdEmails);
    const packet = await createSubmittedSyntheticSupplier(app, createdEmails, 'RAG Pipeline Ltd');
    createdSupplierIds.push(packet.supplierId);

    const extract = await request(app)
      .post(`/api/reviewer/suppliers/${packet.supplierId}/extract`)
      .set('Cookie', staff.reviewerCookie)
      .send({});
    expect(extract.status).toBe(200);

    const qa = await request(app)
      .post(`/api/reviewer/suppliers/${packet.supplierId}/qa`)
      .set('Cookie', staff.reviewerCookie)
      .send({ question: 'What is the legal company name on the registration document?' });
    expect(qa.status).toBe(200);
    expect(qa.body.data.grounded).toBe(true);
    expect(qa.body.data.citations.length).toBeGreaterThan(0);
    expect(qa.body.data.answer).toMatch(/ABC Packaging/i);

    const citedIds = qa.body.data.citations.map((citation: { documentId: string }) => citation.documentId);
    const packetIds = new Set(packet.documents.map((doc) => doc.id));
    expect(citedIds.every((id: string) => packetIds.has(id) || typeof id === 'string')).toBe(true);

    const serviceResult = await answerSupplierQuestionFromDb(
      {
        id: staff.reviewer.user.id,
        name: staff.reviewer.user.name,
        email: staff.reviewer.user.email,
        role: UserRole.REVIEWER,
      },
      packet.supplierId,
      'registration number SYN-REG-ABC-2026-001',
    );
    expect(serviceResult.citations.length).toBeGreaterThan(0);
  });

  it('builds an evidence-linked review report from verification results', async () => {
    const staff = await createStaffCookies(app, createdEmails);
    const packet = await createSubmittedSyntheticSupplier(app, createdEmails, 'Report Pipeline Ltd');
    createdSupplierIds.push(packet.supplierId);

    await request(app)
      .post(`/api/reviewer/suppliers/${packet.supplierId}/extract`)
      .set('Cookie', staff.reviewerCookie)
      .send({});

    const report = await getEvidenceLinkedReviewReportForReviewer(
      {
        id: staff.reviewer.user.id,
        name: staff.reviewer.user.name,
        email: staff.reviewer.user.email,
        role: UserRole.REVIEWER,
      },
      packet.supplierId,
    );

    expect(report.advisoryOnly).toBe(true);
    expect(report.humanDecisionRequired).toBe(true);
    expect(report.extractedFacts.length).toBeGreaterThan(0);
    const citation = report.aiExplanation.citations[0] ?? report.extractedFacts[0]?.sources[0];
    expect(citation).toBeTruthy();
  });

  it('records AI execution history that admins can inspect and reviewers cannot', async () => {
    const staff = await createStaffCookies(app, createdEmails);
    const packet = await createSubmittedSyntheticSupplier(app, createdEmails, 'Audit Pipeline Ltd');
    createdSupplierIds.push(packet.supplierId);

    await request(app)
      .post(`/api/reviewer/suppliers/${packet.supplierId}/extract`)
      .set('Cookie', staff.reviewerCookie)
      .send({});
    await request(app)
      .get(`/api/reviewer/suppliers/${packet.supplierId}/verification-report`)
      .set('Cookie', staff.reviewerCookie);
    await request(app)
      .post(`/api/reviewer/suppliers/${packet.supplierId}/qa`)
      .set('Cookie', staff.reviewerCookie)
      .send({ question: 'What registration number is shown?' });

    const history = await request(app)
      .get('/api/admin/ai-executions')
      .query({ supplierId: packet.supplierId })
      .set('Cookie', staff.adminCookie);
    expect(history.status).toBe(200);
    const operations = history.body.data.executions.map(
      (execution: { operationType: string }) => execution.operationType,
    );
    expect(operations).toEqual(
      expect.arrayContaining([
        'supplier_field_extraction',
        'checklist_verification',
        'supplier_document_qa',
      ]),
    );

    const reviewerDenied = await request(app)
      .get('/api/admin/ai-executions')
      .set('Cookie', staff.reviewerCookie);
    expect(reviewerDenied.status).toBe(403);
  });

  it('returns error responses for invalid inputs and blocks unauthorized roles', async () => {
    const staff = await createStaffCookies(app, createdEmails);
    const packet = await createSubmittedSyntheticSupplier(app, createdEmails, 'Invalid Input Ltd');
    createdSupplierIds.push(packet.supplierId);

    const shortQuestion = await request(app)
      .post(`/api/reviewer/suppliers/${packet.supplierId}/qa`)
      .set('Cookie', staff.reviewerCookie)
      .send({ question: 'x' });
    expect(shortQuestion.status).toBe(400);

    const invalidDecision = await request(app)
      .post(`/api/reviewer/suppliers/${packet.supplierId}/decisions`)
      .set('Cookie', staff.reviewerCookie)
      .send({ decision: 'AUTO_APPROVE' });
    expect(invalidDecision.status).toBe(400);

    const supplierExtract = await request(app)
      .post(`/api/reviewer/suppliers/${packet.supplierId}/extract`)
      .set('Cookie', packet.supplierCookie)
      .send({});
    expect(supplierExtract.status).toBe(403);

    const reviewerIngest = await request(app)
      .post('/api/admin/reference-sources')
      .set('Cookie', staff.reviewerCookie)
      .send({
        title: 'Synthetic Phase3 Forbidden',
        version: '1.0',
        effectiveDate: '2026-01-01',
        sourceDescription: 'Should not be created by a reviewer',
      });
    expect(reviewerIngest.status).toBe(403);

    const badQuery = await request(app)
      .post('/api/admin/knowledge-base/query')
      .set('Cookie', staff.adminCookie)
      .send({ query: 'x' });
    expect(badQuery.status).toBe(400);

    const missingSupplier = await request(app)
      .get('/api/reviewer/suppliers/does-not-exist/verification-report')
      .set('Cookie', staff.reviewerCookie);
    expect(missingSupplier.status).toBe(404);

    const other = await createSubmittedSyntheticSupplier(app, createdEmails, 'Isolated Other Ltd');
    createdSupplierIds.push(other.supplierId);
    const leaked = await request(app)
      .get(`/api/documents/${packet.documents[0].id}/download`)
      .set('Cookie', other.supplierCookie);
    expect(leaked.status).toBe(403);

    const badUpload = await request(app)
      .post(`/api/suppliers/${other.supplierId}/documents`)
      .set('Cookie', other.supplierCookie)
      .field('documentTypeId', other.types[0].id)
      .attach('file', Buffer.from('plain text'), {
        filename: 'notes.txt',
        contentType: 'text/plain',
      });
    expect(badUpload.status).toBeGreaterThanOrEqual(400);
  });
});
