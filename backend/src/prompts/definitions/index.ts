import { z } from 'zod';
import {
  llmDocumentExtractionSchema,
  llmDocumentTypeSchema,
} from '../../llm/documentExtractionSchema';
import { wrapUntrustedDocumentText } from '../guardrails';
import type { PromptDefinition } from '../types';

const pageInputSchema = z.object({
  pageNumber: z.number().int().positive(),
  normalizedText: z.string(),
  isUnreadable: z.boolean(),
});

const evidenceCitationSchema = z.object({
  documentId: z.string().min(1),
  page: z.number().int().positive().nullable(),
  excerpt: z.string().min(1),
});

// 1. Document Classification v1.0.0
export const documentClassificationInputSchema = z.object({
  documentId: z.string().min(1),
  originalFilename: z.string().min(1),
  text: z.string(),
});

export const documentClassificationOutputSchema = z.object({
  documentType: llmDocumentTypeSchema,
  confidence: z.enum(['high', 'medium', 'low']),
  evidence: z.array(evidenceCitationSchema),
  insufficientEvidence: z.boolean(),
  notes: z.string().nullable().optional(),
});

export const documentClassificationPromptV1: PromptDefinition<
  z.infer<typeof documentClassificationInputSchema>,
  z.infer<typeof documentClassificationOutputSchema>
> = {
  promptId: 'docverify.document_classification',
  version: '1.0.0',
  operation: 'document_classification',
  description: 'Classifies a supplier onboarding document into one of the core onboarding types.',
  systemPrompt:
    'You are the DocVerify AI document classification assistant for procurement onboarding.',
  taskInstructions: `Classify the document strictly from its text into one of: "business_registration", "bank_confirmation", "insurance_certificate", or "unknown".
Return ONLY valid JSON with keys: documentType, confidence ("high"|"medium"|"low"), evidence ([{documentId, page, excerpt}]), insufficientEvidence (boolean), notes (string|null).
If the text does not clearly identify the document type, return documentType "unknown" and insufficientEvidence true.`,
  inputSchema: documentClassificationInputSchema,
  outputSchema: documentClassificationOutputSchema,
  modelConfig: {
    model: 'gpt-4o-mini',
    temperature: 0,
    maxTokens: 600,
    responseFormat: 'json_object',
  },
  renderUserPrompt: (input) =>
    [
      `Document ID: ${input.documentId}`,
      `Filename: ${input.originalFilename}`,
      wrapUntrustedDocumentText(input.text, input.documentId),
    ].join('\n'),
};

// 2. Supplier Field Extraction v1.0.0
export const supplierFieldExtractionInputSchema = z.object({
  documentId: z.string().min(1),
  originalFilename: z.string().min(1),
  pages: z.array(pageInputSchema).min(1),
});

export const supplierFieldExtractionPromptV1: PromptDefinition<
  z.infer<typeof supplierFieldExtractionInputSchema>,
  z.infer<typeof llmDocumentExtractionSchema>
> = {
  promptId: 'docverify.supplier_field_extraction',
  version: '1.0.0',
  operation: 'supplier_field_extraction',
  description: 'Extracts structured supplier onboarding fields with page-level evidence.',
  systemPrompt:
    'You are the DocVerify AI structured supplier field extraction engine for procurement reviewers.',
  taskInstructions: `Extract documentType and fields (companyName, tradingName, registrationNumber, issueDate, expiryDate, bankAccountHolder, insuranceCoverageAmount).
For each field return { "value": string|null, "status": "extracted"|"uncertain"|"missing"|"unreadable", "evidence": { "page": number|null, "text": string|null }|null, "reason": string|null }.
Return ONLY valid JSON matching the schema.`,
  inputSchema: supplierFieldExtractionInputSchema,
  outputSchema: llmDocumentExtractionSchema,
  modelConfig: {
    model: 'gpt-4o-mini',
    temperature: 0,
    maxTokens: 1500,
    responseFormat: 'json_object',
  },
  renderUserPrompt: (input) => {
    const blocks = input.pages.map((p) => {
      const content = p.isUnreadable
        ? '[UNREADABLE PAGE — NO RELIABLE TEXT EXTRACTED]'
        : p.normalizedText || '[EMPTY PAGE]';
      return `--- PAGE ${p.pageNumber} ---\n${content}`;
    });
    return [
      `Document ID: ${input.documentId}`,
      `Filename: ${input.originalFilename}`,
      `Total Pages: ${input.pages.length}`,
      wrapUntrustedDocumentText(blocks.join('\n\n'), input.documentId),
    ].join('\n');
  },
};

// 3. Cross-Document Comparison v1.0.0
export const crossDocumentComparisonInputSchema = z.object({
  supplierId: z.string().min(1),
  profile: z.object({
    legalName: z.string(),
    tradingName: z.string().nullable().optional(),
    registrationNumber: z.string().nullable().optional(),
  }),
  extractedRecords: z.array(
    z.object({
      documentId: z.string().min(1),
      documentType: z.string(),
      fieldKey: z.string(),
      value: z.string().nullable(),
      page: z.number().int().positive().nullable(),
      excerpt: z.string().nullable(),
    }),
  ),
});

export const crossDocumentComparisonOutputSchema = z.object({
  findings: z.array(
    z.object({
      fieldKey: z.string(),
      status: z.enum(['consistent', 'mismatch', 'insufficient_evidence']),
      summary: z.string(),
      evidence: z.array(evidenceCitationSchema),
    }),
  ),
  requiresHumanReview: z.literal(true),
});

export const crossDocumentComparisonPromptV1: PromptDefinition<
  z.infer<typeof crossDocumentComparisonInputSchema>,
  z.infer<typeof crossDocumentComparisonOutputSchema>
> = {
  promptId: 'docverify.cross_document_comparison',
  version: '1.0.0',
  operation: 'cross_document_comparison',
  description: 'Compares extracted supplier fields across multiple uploaded documents and profile.',
  systemPrompt:
    'You are the DocVerify AI cross-document consistency analyst supporting human procurement reviewers.',
  taskInstructions: `Compare the supplier profile against extracted document records.
Flag exact matches as "consistent", conflicting values as "mismatch", and missing/unreadable comparisons as "insufficient_evidence".
Every finding must include verbatim evidence citations and set requiresHumanReview to true.`,
  inputSchema: crossDocumentComparisonInputSchema,
  outputSchema: crossDocumentComparisonOutputSchema,
  modelConfig: {
    model: 'gpt-4o-mini',
    temperature: 0,
    maxTokens: 1500,
    responseFormat: 'json_object',
  },
  renderUserPrompt: (input) =>
    [
      `Supplier ID: ${input.supplierId}`,
      `Profile: ${JSON.stringify(input.profile)}`,
      wrapUntrustedDocumentText(JSON.stringify(input.extractedRecords, null, 2), 'extracted_records'),
    ].join('\n'),
};

// 4. Checklist-Based Verification v1.0.0
export const checklistVerificationInputSchema = z.object({
  supplierId: z.string().min(1),
  checklistItems: z.array(
    z.object({
      itemId: z.string().min(1),
      title: z.string().min(1),
      criteria: z.string().min(1),
    }),
  ),
  evidenceChunks: z.array(
    z.object({
      documentId: z.string().min(1),
      page: z.number().int().positive().nullable(),
      text: z.string(),
    }),
  ),
});

export const checklistVerificationOutputSchema = z.object({
  items: z.array(
    z.object({
      itemId: z.string().min(1),
      suggestedStatus: z.enum(['pass', 'fail', 'needs_review', 'insufficient_evidence']),
      rationale: z.string(),
      evidence: z.array(evidenceCitationSchema),
    }),
  ),
  advisoryOnly: z.literal(true),
});

export const checklistVerificationPromptV1: PromptDefinition<
  z.infer<typeof checklistVerificationInputSchema>,
  z.infer<typeof checklistVerificationOutputSchema>
> = {
  promptId: 'docverify.checklist_verification',
  version: '1.0.0',
  operation: 'checklist_verification',
  description: 'Evaluates onboarding checklist items against retrieved document evidence chunks.',
  systemPrompt:
    'You are the DocVerify AI checklist verification assistant. Your output is advisory only for a human reviewer.',
  taskInstructions: `Evaluate each checklist item strictly against the provided evidenceChunks.
Return suggestedStatus ("pass"|"fail"|"needs_review"|"insufficient_evidence"), rationale, and supporting evidence.
Always set advisoryOnly to true. Never claim authenticity or fraud.`,
  inputSchema: checklistVerificationInputSchema,
  outputSchema: checklistVerificationOutputSchema,
  modelConfig: {
    model: 'gpt-4o-mini',
    temperature: 0,
    maxTokens: 1800,
    responseFormat: 'json_object',
  },
  renderUserPrompt: (input) =>
    [
      `Supplier ID: ${input.supplierId}`,
      `Checklist Items: ${JSON.stringify(input.checklistItems, null, 2)}`,
      wrapUntrustedDocumentText(JSON.stringify(input.evidenceChunks, null, 2), 'evidence_chunks'),
    ].join('\n'),
};

// 5. Evidence-Linked Explanation Generation v1.0.0
export const evidenceExplanationInputSchema = z.object({
  supplierId: z.string().min(1),
  findingSummary: z.string().min(1),
  citations: z.array(evidenceCitationSchema),
});

export const evidenceExplanationOutputSchema = z.object({
  explanation: z.string().min(1),
  citations: z.array(evidenceCitationSchema),
  insufficientEvidence: z.boolean(),
  reviewerActionRequired: z.literal(true),
});

export const evidenceExplanationPromptV1: PromptDefinition<
  z.infer<typeof evidenceExplanationInputSchema>,
  z.infer<typeof evidenceExplanationOutputSchema>
> = {
  promptId: 'docverify.evidence_explanation',
  version: '1.0.0',
  operation: 'evidence_explanation',
  description: 'Generates concise, evidence-linked explanations for reviewer findings.',
  systemPrompt:
    'You are the DocVerify AI explanation generator producing neutral, audit-ready explanations for procurement reviewers.',
  taskInstructions: `Write a concise explanation grounded exclusively in the provided citations.
If citations are empty or insufficient, set insufficientEvidence to true and state what is missing.
Always set reviewerActionRequired to true.`,
  inputSchema: evidenceExplanationInputSchema,
  outputSchema: evidenceExplanationOutputSchema,
  modelConfig: {
    model: 'gpt-4o-mini',
    temperature: 0.1,
    maxTokens: 800,
    responseFormat: 'json_object',
  },
  renderUserPrompt: (input) =>
    [
      `Supplier ID: ${input.supplierId}`,
      `Finding: ${input.findingSummary}`,
      wrapUntrustedDocumentText(JSON.stringify(input.citations, null, 2), 'citations'),
    ].join('\n'),
};

// 6. Supplier Document Question Answering v1.0.0
export const supplierDocumentQaInputSchema = z.object({
  supplierId: z.string().min(1),
  question: z.string().min(3),
  retrievedChunks: z.array(
    z.object({
      documentId: z.string().min(1),
      page: z.number().int().positive().nullable(),
      text: z.string(),
    }),
  ),
});

export const supplierDocumentQaOutputSchema = z.object({
  answer: z.string().min(1),
  status: z.enum(['answered', 'insufficient_evidence']),
  citations: z.array(evidenceCitationSchema),
  reviewerDecisionRequired: z.literal(true),
});

export const supplierDocumentQaPromptV1: PromptDefinition<
  z.infer<typeof supplierDocumentQaInputSchema>,
  z.infer<typeof supplierDocumentQaOutputSchema>
> = {
  promptId: 'docverify.supplier_document_qa',
  version: '1.0.0',
  operation: 'supplier_document_qa',
  description: 'Answers reviewer questions strictly from retrieved supplier document chunks.',
  systemPrompt:
    'You are the DocVerify AI grounded Q&A assistant for procurement reviewers.',
  taskInstructions: `Answer the reviewer's question using ONLY the retrievedChunks.
If the chunks do not contain enough evidence, set status to "insufficient_evidence" and explain what is not found.
Cite documentId, page, and verbatim excerpt for every factual statement. Always set reviewerDecisionRequired to true.`,
  inputSchema: supplierDocumentQaInputSchema,
  outputSchema: supplierDocumentQaOutputSchema,
  modelConfig: {
    model: 'gpt-4o-mini',
    temperature: 0,
    maxTokens: 1000,
    responseFormat: 'json_object',
  },
  renderUserPrompt: (input) =>
    [
      `Supplier ID: ${input.supplierId}`,
      `Reviewer Question: ${input.question}`,
      wrapUntrustedDocumentText(JSON.stringify(input.retrievedChunks, null, 2), 'retrieved_chunks'),
    ].join('\n'),
};

export const ALL_DEFAULT_PROMPTS = [
  documentClassificationPromptV1,
  supplierFieldExtractionPromptV1,
  crossDocumentComparisonPromptV1,
  checklistVerificationPromptV1,
  evidenceExplanationPromptV1,
  supplierDocumentQaPromptV1,
] as const;
