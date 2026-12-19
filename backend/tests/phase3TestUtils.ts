import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import type { Express } from 'express';
import { UserRole } from '@prisma/client';
import { prisma } from '../src/lib/prisma';
import type { LlmProvider } from '../src/llm/types';
import { LlmService } from '../src/llm/llmClient';
import {
  buildDigitalPdf,
  cleanupAiExecutionLogs,
  cleanupUserByEmail,
  cookieHeader,
  createStaffUser,
  ensureCoreChecklistItems,
  ensureCoreDocumentTypes,
  loginAs,
  registerSupplier,
  uniqueEmail,
} from './helpers';

export const DATASET_ROOT = path.resolve(
  __dirname,
  '../../datasets/phase4-synthetic/generated',
);

export const SYNTHETIC_REGISTRATION_PDF = buildDigitalPdf([
  [
    'Certificate of Incorporation',
    'Legal Company Name: ABC Packaging Pvt Ltd',
    'Trading Name: ABC Packaging',
    'Registration Number: SYN-REG-ABC-2026-001',
    'Issue Date: 1 March 2024',
    'Expiry Date: 1 March 2029',
  ],
]);

export const SYNTHETIC_BANK_PDF = buildDigitalPdf([
  [
    'Bank Confirmation Letter',
    'Account Holder: ABC Packaging Pvt Ltd',
    'Account Number: 000111222',
  ],
]);

export const SYNTHETIC_INSURANCE_PDF = buildDigitalPdf([
  [
    'Certificate of Insurance',
    'Insured: ABC Packaging Pvt Ltd',
    'Public liability coverage amount: USD 5,000,000',
    'Expiry Date: 1 March 2028',
  ],
]);

export function mockExtractionProvider(): LlmProvider {
  return {
    name: 'mock-llm',
    complete: jest.fn().mockResolvedValue({
      content: JSON.stringify({
        documentType: 'business_registration',
        fields: {
          companyName: {
            value: 'ABC Packaging Pvt Ltd',
            status: 'extracted',
            evidence: { page: 1, text: 'Legal Company Name: ABC Packaging Pvt Ltd' },
          },
          tradingName: {
            value: 'ABC Packaging',
            status: 'extracted',
            evidence: { page: 1, text: 'Trading Name: ABC Packaging' },
          },
          registrationNumber: {
            value: 'SYN-REG-ABC-2026-001',
            status: 'extracted',
            evidence: { page: 1, text: 'Registration Number: SYN-REG-ABC-2026-001' },
          },
          issueDate: {
            value: '1 March 2024',
            status: 'extracted',
            evidence: { page: 1, text: 'Issue Date: 1 March 2024' },
          },
          expiryDate: {
            value: '1 March 2029',
            status: 'extracted',
            evidence: { page: 1, text: 'Expiry Date: 1 March 2029' },
          },
          bankAccountHolder: { value: null, status: 'missing', evidence: null },
          insuranceCoverageAmount: { value: null, status: 'missing', evidence: null },
        },
      }),
      model: 'gpt-4o-mini',
      provider: 'mock-llm',
    }),
  };
}

export function mockChecklistProvider(itemIds: string[]): LlmProvider {
  return {
    name: 'mock-llm',
    complete: jest.fn().mockResolvedValue({
      content: JSON.stringify({
        items: itemIds.map((itemId) => ({
          itemId,
          suggestedStatus: 'needs_review',
          rationale: 'Synthetic evidence is present and requires human review.',
          evidence: [
            {
              documentId: 'placeholder',
              page: 1,
              excerpt: 'Legal Company Name: ABC Packaging Pvt Ltd',
            },
          ],
        })),
        advisoryOnly: true,
      }),
      model: 'gpt-4o-mini',
      provider: 'mock-llm',
    }),
  };
}

export function llmServiceFrom(provider: LlmProvider): LlmService {
  return new LlmService(provider, { maxRetries: 0, sleepFn: async () => {} });
}

export async function createStaffCookies(app: Express, createdEmails: string[]) {
  const reviewer = await createStaffUser(UserRole.REVIEWER);
  const admin = await createStaffUser(UserRole.ADMIN);
  createdEmails.push(reviewer.email, admin.email);
  return {
    reviewer,
    admin,
    reviewerCookie: await loginAs(app, reviewer.email),
    adminCookie: await loginAs(app, admin.email),
  };
}

export async function createSubmittedSyntheticSupplier(
  app: Express,
  createdEmails: string[],
  companyName = 'ABC Packaging Pvt Ltd',
) {
  const types = await ensureCoreDocumentTypes();
  await ensureCoreChecklistItems(types);

  const email = uniqueEmail('phase3-supplier');
  createdEmails.push(email);
  const registered = await registerSupplier(app, { email, companyName });
  const supplierCookie = cookieHeader(registered.response.headers['set-cookie']);
  const supplierId = (await request(app).get('/api/suppliers').set('Cookie', supplierCookie)).body
    .data.suppliers[0].id as string;

  await request(app)
    .patch(`/api/suppliers/${supplierId}`)
    .set('Cookie', supplierCookie)
    .send({
      legalName: companyName,
      tradingName: 'ABC Packaging',
      registrationNumber: 'SYN-REG-ABC-2026-001',
      contactPerson: 'Synthetic Contact A',
    });

  const files: Record<string, Buffer> = {
    BUSINESS_REGISTRATION: SYNTHETIC_REGISTRATION_PDF,
    BANK_CONFIRMATION: SYNTHETIC_BANK_PDF,
    INSURANCE_CERTIFICATE: SYNTHETIC_INSURANCE_PDF,
  };

  for (const type of types) {
    const upload = await request(app)
      .post(`/api/suppliers/${supplierId}/documents`)
      .set('Cookie', supplierCookie)
      .field('documentTypeId', type.id)
      .attach('file', files[type.code] ?? SYNTHETIC_REGISTRATION_PDF, {
        filename: `${type.code}.pdf`,
        contentType: 'application/pdf',
      });
    if (upload.status !== 201) {
      throw new Error(`Upload failed for ${type.code}: ${upload.status} ${JSON.stringify(upload.body)}`);
    }
  }

  const submit = await request(app)
    .post(`/api/suppliers/${supplierId}/submit`)
    .set('Cookie', supplierCookie);
  if (submit.status !== 200) {
    throw new Error(`Submit failed: ${submit.status} ${JSON.stringify(submit.body)}`);
  }

  const documents = (
    await request(app).get(`/api/suppliers/${supplierId}/documents`).set('Cookie', supplierCookie)
  ).body.data.documents as Array<{ id: string; originalFilename: string }>;

  return { supplierId, supplierCookie, types, documents, email };
}

export async function uploadDatasetPacket(
  app: Express,
  supplierCookie: string[],
  supplierId: string,
  types: Array<{ id: string; code: string }>,
) {
  const files = [
    {
      code: 'BUSINESS_REGISTRATION',
      filename: 'business-registration.pdf',
      mimeType: 'application/pdf',
      path: path.join(DATASET_ROOT, 'inputs/A-valid/SCN-A01/business-registration.pdf'),
    },
    {
      code: 'BANK_CONFIRMATION',
      filename: 'bank-confirmation.png',
      mimeType: 'image/png',
      path: path.join(DATASET_ROOT, 'inputs/A-valid/SCN-A01/bank-confirmation.png'),
    },
    {
      code: 'INSURANCE_CERTIFICATE',
      filename: 'insurance-certificate.jpg',
      mimeType: 'image/jpeg',
      path: path.join(DATASET_ROOT, 'inputs/A-valid/SCN-A01/insurance-certificate.jpg'),
    },
  ];

  for (const file of files) {
    const type = types.find((item) => item.code === file.code);
    if (!type) {
      throw new Error(`Missing document type ${file.code}`);
    }
    const upload = await request(app)
      .post(`/api/suppliers/${supplierId}/documents`)
      .set('Cookie', supplierCookie)
      .field('documentTypeId', type.id)
      .attach('file', fs.readFileSync(file.path), {
        filename: file.filename,
        contentType: file.mimeType,
      });
    if (upload.status !== 201) {
      throw new Error(`Dataset upload failed for ${file.filename}: ${upload.status}`);
    }
  }
}

export async function cleanupPhase3Actors(emails: string[], supplierIds: string[]) {
  await cleanupAiExecutionLogs(supplierIds);
  for (const email of emails) {
    await cleanupUserByEmail(email);
  }
  await prisma.referenceSource.deleteMany({
    where: { title: { startsWith: 'Synthetic Phase3' } },
  });
  await prisma.aiExecutionLog.deleteMany({
    where: { operationType: { in: ['knowledge_ingestion', 'knowledge_retrieval'] } },
  });
}
