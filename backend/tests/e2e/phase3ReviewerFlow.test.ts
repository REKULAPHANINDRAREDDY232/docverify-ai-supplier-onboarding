import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import {
  cookieHeader,
  ensureCoreChecklistItems,
  ensureCoreDocumentTypes,
  registerSupplier,
  uniqueEmail,
} from '../helpers';
import {
  cleanupPhase3Actors,
  createStaffCookies,
  uploadDatasetPacket,
} from '../phase3TestUtils';

jest.setTimeout(180_000);

describe('Phase 3 reviewer end-to-end flow', () => {
  const previousUploadDir = process.env.UPLOAD_DIR;
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docverify-phase3-e2e-'));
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

  it('uploads a synthetic packet, extracts details, reviews evidence, asks RAG, inspects AI history, and records a human decision', async () => {
    const types = await ensureCoreDocumentTypes();
    await ensureCoreChecklistItems(types);
    const staff = await createStaffCookies(app, createdEmails);

    const email = uniqueEmail('phase3-e2e');
    createdEmails.push(email);
    const registered = await registerSupplier(app, {
      email,
      companyName: 'ABC Packaging Pvt Ltd',
    });
    const supplierCookie = cookieHeader(registered.response.headers['set-cookie']);
    const supplierId = (await request(app).get('/api/suppliers').set('Cookie', supplierCookie)).body
      .data.suppliers[0].id as string;
    createdSupplierIds.push(supplierId);

    await request(app)
      .patch(`/api/suppliers/${supplierId}`)
      .set('Cookie', supplierCookie)
      .send({
        legalName: 'ABC Packaging Pvt Ltd',
        tradingName: 'ABC Packaging',
        registrationNumber: 'SYN-REG-ABC-2026-001',
        contactPerson: 'Synthetic Contact A',
      });

    await uploadDatasetPacket(app, supplierCookie, supplierId, types);

    const submit = await request(app)
      .post(`/api/suppliers/${supplierId}/submit`)
      .set('Cookie', supplierCookie);
    expect(submit.status).toBe(200);

    const extract = await request(app)
      .post(`/api/reviewer/suppliers/${supplierId}/extract`)
      .set('Cookie', staff.reviewerCookie)
      .send({});
    expect(extract.status).toBe(200);

    const extractions = await request(app)
      .get(`/api/reviewer/suppliers/${supplierId}/extractions`)
      .set('Cookie', staff.reviewerCookie);
    expect(extractions.status).toBe(200);
    const extractedValues = JSON.stringify(extractions.body.data);
    expect(extractedValues).toMatch(/ABC Packaging/i);

    const verification = await request(app)
      .get(`/api/reviewer/suppliers/${supplierId}/verification-report`)
      .set('Cookie', staff.reviewerCookie);
    expect(verification.status).toBe(200);
    expect(verification.body.data.report.advisoryOnly).toBe(true);
    expect(verification.body.data.report.humanDecisionRequired).toBe(true);
    expect(verification.body.data.report.deterministicFindings.length).toBeGreaterThan(0);

    const reviewReport = await request(app)
      .get(`/api/reviewer/suppliers/${supplierId}/review-report`)
      .set('Cookie', staff.reviewerCookie);
    expect(reviewReport.status).toBe(200);
    expect(reviewReport.body.data.report.humanDecisionRequired).toBe(true);

    const citationSource =
      reviewReport.body.data.report.aiExplanation.citations[0] ??
      reviewReport.body.data.report.extractedFacts.find(
        (fact: { sources: Array<{ documentId: string }> }) => fact.sources.length > 0,
      )?.sources[0];
    expect(citationSource).toBeTruthy();
    const documentId = citationSource.sourceId ?? citationSource.documentId;
    const download = await request(app)
      .get(`/api/documents/${documentId}/download`)
      .set('Cookie', staff.reviewerCookie);
    expect(download.status).toBe(200);
    expect(download.body.length ?? download.text.length).toBeGreaterThan(0);

    const qa = await request(app)
      .post(`/api/reviewer/suppliers/${supplierId}/qa`)
      .set('Cookie', staff.reviewerCookie)
      .send({ question: 'What legal company name appears in the supplier registration packet?' });
    expect(qa.status).toBe(200);
    expect(qa.body.data.citations.length).toBeGreaterThan(0);
    expect(qa.body.data.answer.length).toBeGreaterThan(0);

    const history = await request(app)
      .get('/api/admin/ai-executions')
      .query({ supplierId })
      .set('Cookie', staff.adminCookie);
    expect(history.status).toBe(200);
    expect(history.body.data.executions.length).toBeGreaterThan(0);
    const firstExecutionId = history.body.data.executions[0].id as string;
    const detail = await request(app)
      .get(`/api/admin/ai-executions/${firstExecutionId}`)
      .set('Cookie', staff.adminCookie);
    expect(detail.status).toBe(200);
    expect(detail.body.data.execution.supplierId).toBe(supplierId);

    const decision = await request(app)
      .post(`/api/reviewer/suppliers/${supplierId}/decisions`)
      .set('Cookie', staff.reviewerCookie)
      .send({
        decision: 'NEEDS_INFORMATION',
        comment: 'Human reviewer requested additional synthetic clarification.',
      });
    expect(decision.status).toBe(201);
    expect(decision.body.data.supplier.status).toBe('NEEDS_INFORMATION');

    const afterAi = await request(app)
      .get(`/api/reviewer/suppliers/${supplierId}/verification-report`)
      .set('Cookie', staff.reviewerCookie);
    expect(afterAi.status).toBe(200);

    const reviewerDetail = await request(app)
      .get(`/api/reviewer/suppliers/${supplierId}`)
      .set('Cookie', staff.reviewerCookie);
    expect(reviewerDetail.status).toBe(200);
    expect(reviewerDetail.body.data.supplier.status).toBe('NEEDS_INFORMATION');
    const decisions = reviewerDetail.body.data.supplier.reviewActions ?? reviewerDetail.body.data.reviewActions;
    if (Array.isArray(decisions)) {
      expect(decisions.some((action: { decision: string }) => action.decision === 'NEEDS_INFORMATION')).toBe(
        true,
      );
    }

    const historyAfterDecision = await request(app)
      .get('/api/admin/ai-executions')
      .query({ supplierId })
      .set('Cookie', staff.adminCookie);
    expect(
      historyAfterDecision.body.data.executions.some(
        (execution: { humanDecisions: Array<{ decision: string }> }) =>
          execution.humanDecisions.some((item) => item.decision === 'NEEDS_INFORMATION'),
      ),
    ).toBe(true);
  });
});
