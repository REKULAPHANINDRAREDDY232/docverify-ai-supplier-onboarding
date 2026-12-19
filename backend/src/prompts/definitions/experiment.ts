import { z } from 'zod';
import { llmDocumentExtractionSchema } from '../../llm/documentExtractionSchema';
import { wrapUntrustedDocumentText } from '../guardrails';
import type { PromptDefinition } from '../types';
import {
  checklistVerificationInputSchema,
  checklistVerificationOutputSchema,
  documentClassificationInputSchema,
  documentClassificationOutputSchema,
  evidenceExplanationInputSchema,
  evidenceExplanationOutputSchema,
  supplierDocumentQaInputSchema,
  supplierDocumentQaOutputSchema,
  supplierFieldExtractionInputSchema,
  checklistVerificationPromptV1,
  documentClassificationPromptV1,
  evidenceExplanationPromptV1,
  supplierDocumentQaPromptV1,
  supplierFieldExtractionPromptV1,
} from './index';

const FEW_SHOT_CLASSIFICATION_EXAMPLES = `
Synthetic examples (not evaluation cases):
Example 1 input: "Certificate of Incorporation. Legal Company Name: Northwind Components Ltd. Registration Number: SYN-EX-100."
Example 1 output: {"documentType":"business_registration","confidence":"high","evidence":[{"documentId":"ex-1","page":1,"excerpt":"Certificate of Incorporation"}],"insufficientEvidence":false,"notes":null}
Example 2 input: "Account confirmation letter. Account Holder: Northwind Components Ltd."
Example 2 output: {"documentType":"bank_confirmation","confidence":"high","evidence":[{"documentId":"ex-2","page":1,"excerpt":"Account confirmation letter"}],"insufficientEvidence":false,"notes":null}
Example 3 input: "Unlabelled scan with no identifying headings."
Example 3 output: {"documentType":"unknown","confidence":"low","evidence":[],"insufficientEvidence":true,"notes":"Document type is not identifiable from the provided text."}
`.trim();

const FEW_SHOT_EXTRACTION_EXAMPLES = `
Synthetic examples (not evaluation cases):
Example 1 page text: "Legal Company Name: Northwind Components Ltd\\nRegistration Number: SYN-EX-100"
Example 1 fields: companyName extracted with evidence page 1 excerpt "Legal Company Name: Northwind Components Ltd"; insuranceCoverageAmount missing with value null.
Example 2 page text: "Coverage Amount: [REDACTED]"
Example 2 fields: insuranceCoverageAmount unreadable, value null, reason "redacted".
Never copy example values into a different document.
`.trim();

const FEW_SHOT_CHECKLIST_EXAMPLES = `
Synthetic examples (not evaluation cases):
Example 1: criteria "coverage at least USD 5,000,000"; evidence "Coverage Amount: USD 1,000,000" -> suggestedStatus "fail" with that excerpt.
Example 2: criteria "bank confirmation present"; no matching evidence -> suggestedStatus "insufficient_evidence".
Example 3: supporting document uploaded but expiry unreadable -> suggestedStatus "needs_review".
`.trim();

const FEW_SHOT_EXPLANATION_EXAMPLES = `
Synthetic examples (not evaluation cases):
Example 1 citations: [{"documentId":"ex-reg","page":1,"excerpt":"Legal Name: Northwind Components Ltd"}]
Example 1 output explanation cites only that excerpt and sets insufficientEvidence false.
Example 2 citations: [] -> insufficientEvidence true and state that no citation was available.
`.trim();

const FEW_SHOT_QA_EXAMPLES = `
Synthetic examples (not evaluation cases):
Example 1 question: "What is the legal company name?" retrievedChunks contain "Legal Company Name: Northwind Components Ltd" -> answer that name, cite the chunk, status "answered".
Example 2 question: "What is the insurance expiry date?" retrievedChunks contain only the company name -> status "insufficient_evidence".
`.trim();

function prependExamples<TInput>(
  render: (input: TInput) => string,
  examples: string,
): (input: TInput) => string {
  return (input) => `${examples}\n\n${render(input)}`;
}

const extractedFieldWithEvidence = z
  .object({
    value: z.string().nullable(),
    status: z.enum(['extracted', 'uncertain', 'missing', 'unreadable']),
    evidence: z
      .object({
        documentId: z.string().optional(),
        page: z.number().int().positive().nullable().optional(),
        text: z.string().nullable().optional(),
      })
      .nullable()
      .optional(),
    reason: z.string().nullable().optional(),
  })
  .superRefine((field, ctx) => {
    if (field.status === 'extracted' && (!field.evidence?.page || !field.evidence?.text)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Extracted fields require page and verbatim evidence text',
      });
    }
    if ((field.status === 'missing' || field.status === 'unreadable') && field.value) {
      ctx.addIssue({
        code: 'custom',
        message: 'Missing or unreadable fields must not include an invented value',
      });
    }
  });

export const optimizedExtractionOutputSchema = llmDocumentExtractionSchema.extend({
  fields: z.object({
    companyName: extractedFieldWithEvidence.optional(),
    tradingName: extractedFieldWithEvidence.optional(),
    registrationNumber: extractedFieldWithEvidence.optional(),
    issueDate: extractedFieldWithEvidence.optional(),
    expiryDate: extractedFieldWithEvidence.optional(),
    bankAccountHolder: extractedFieldWithEvidence.optional(),
    insuranceCoverageAmount: extractedFieldWithEvidence.optional(),
  }),
});

export const optimizedClassificationOutputSchema = documentClassificationOutputSchema.superRefine(
  (value, ctx) => {
    if (!value.insufficientEvidence && value.evidence.length === 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'A classified document type requires at least one evidence citation',
      });
    }
  },
);

export const optimizedChecklistOutputSchema = checklistVerificationOutputSchema.superRefine(
  (value, ctx) => {
    for (const item of value.items) {
      if (
        (item.suggestedStatus === 'pass' || item.suggestedStatus === 'fail') &&
        item.evidence.length === 0
      ) {
        ctx.addIssue({
          code: 'custom',
          message: `Checklist item ${item.itemId} needs evidence for pass or fail`,
        });
      }
    }
  },
);

export const optimizedQaOutputSchema = supplierDocumentQaOutputSchema.superRefine((value, ctx) => {
  if (value.status === 'answered' && value.citations.length === 0) {
    ctx.addIssue({
      code: 'custom',
      message: 'Answered questions require at least one citation',
    });
  }
});

export const optimizedExplanationOutputSchema = evidenceExplanationOutputSchema.superRefine(
  (value, ctx) => {
    if (!value.insufficientEvidence && value.citations.length === 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'A supported explanation requires citations',
      });
    }
  },
);

export const documentClassificationPromptV11: PromptDefinition<
  z.infer<typeof documentClassificationInputSchema>,
  z.infer<typeof documentClassificationOutputSchema>
> = {
  ...documentClassificationPromptV1,
  version: '1.1.0',
  description: 'Few-shot classification prompt using synthetic labelled examples.',
  taskInstructions: `${documentClassificationPromptV1.taskInstructions}
Use the synthetic examples as formatting and decision guidance only. Do not copy example company names or registration numbers into the current document result.
Return JSON only. Do not include hidden reasoning or chain-of-thought.`,
  renderUserPrompt: prependExamples(
    documentClassificationPromptV1.renderUserPrompt,
    FEW_SHOT_CLASSIFICATION_EXAMPLES,
  ),
};

export const supplierFieldExtractionPromptV11: PromptDefinition<
  z.infer<typeof supplierFieldExtractionInputSchema>,
  z.infer<typeof llmDocumentExtractionSchema>
> = {
  ...supplierFieldExtractionPromptV1,
  version: '1.1.0',
  description: 'Few-shot structured extraction prompt using synthetic examples.',
  outputSchema: llmDocumentExtractionSchema,
  taskInstructions: `${supplierFieldExtractionPromptV1.taskInstructions}
Follow the synthetic examples for status handling. If a field is absent, return status "missing" and value null. If text is redacted, return "unreadable".
Return JSON only. Do not include hidden reasoning or chain-of-thought.`,
  renderUserPrompt: prependExamples(
    supplierFieldExtractionPromptV1.renderUserPrompt,
    FEW_SHOT_EXTRACTION_EXAMPLES,
  ),
};

export const checklistVerificationPromptV11: PromptDefinition<
  z.infer<typeof checklistVerificationInputSchema>,
  z.infer<typeof checklistVerificationOutputSchema>
> = {
  ...checklistVerificationPromptV1,
  version: '1.1.0',
  description: 'Few-shot checklist verification prompt using synthetic examples.',
  taskInstructions: `${checklistVerificationPromptV1.taskInstructions}
Use the synthetic examples to distinguish fail, needs_review, and insufficient_evidence.
Return JSON only. Do not include hidden reasoning or chain-of-thought.`,
  renderUserPrompt: prependExamples(
    checklistVerificationPromptV1.renderUserPrompt,
    FEW_SHOT_CHECKLIST_EXAMPLES,
  ),
};

export const evidenceExplanationPromptV11: PromptDefinition<
  z.infer<typeof evidenceExplanationInputSchema>,
  z.infer<typeof evidenceExplanationOutputSchema>
> = {
  ...evidenceExplanationPromptV1,
  version: '1.1.0',
  description: 'Few-shot evidence explanation prompt using synthetic examples.',
  taskInstructions: `${evidenceExplanationPromptV1.taskInstructions}
Follow the synthetic examples. Cite only provided excerpts.
Return JSON only. Do not include hidden reasoning or chain-of-thought.`,
  renderUserPrompt: prependExamples(
    evidenceExplanationPromptV1.renderUserPrompt,
    FEW_SHOT_EXPLANATION_EXAMPLES,
  ),
};

export const supplierDocumentQaPromptV11: PromptDefinition<
  z.infer<typeof supplierDocumentQaInputSchema>,
  z.infer<typeof supplierDocumentQaOutputSchema>
> = {
  ...supplierDocumentQaPromptV1,
  version: '1.1.0',
  description: 'Few-shot grounded Q&A prompt using synthetic examples.',
  taskInstructions: `${supplierDocumentQaPromptV1.taskInstructions}
Follow the synthetic examples for answered versus insufficient_evidence.
Return JSON only. Do not include hidden reasoning or chain-of-thought.`,
  renderUserPrompt: prependExamples(supplierDocumentQaPromptV1.renderUserPrompt, FEW_SHOT_QA_EXAMPLES),
};

export const documentClassificationPromptV12: PromptDefinition<
  z.infer<typeof documentClassificationInputSchema>,
  z.infer<typeof optimizedClassificationOutputSchema>
> = {
  ...documentClassificationPromptV1,
  version: '1.2.0',
  description: 'Optimized classification prompt with explicit evidence and missing-information rules.',
  outputSchema: optimizedClassificationOutputSchema,
  taskInstructions: `Classify only from the current document text into business_registration, bank_confirmation, insurance_certificate, or unknown.
Require a verbatim excerpt and page for every non-unknown classification.
If headings or identifying phrases are absent, return documentType "unknown" and insufficientEvidence true. Do not guess.
Return JSON only with keys documentType, confidence, evidence, insufficientEvidence, notes. Do not include hidden reasoning or chain-of-thought.`,
  renderUserPrompt: (input) =>
    [
      `Document ID: ${input.documentId}`,
      `Filename: ${input.originalFilename}`,
      'Evidence rule: cite the exact phrase that identifies the document type.',
      'Missing-information rule: if the type cannot be identified, use unknown.',
      wrapUntrustedDocumentText(input.text, input.documentId),
    ].join('\n'),
};

export const supplierFieldExtractionPromptV12: PromptDefinition<
  z.infer<typeof supplierFieldExtractionInputSchema>,
  z.infer<typeof optimizedExtractionOutputSchema>
> = {
  ...supplierFieldExtractionPromptV1,
  version: '1.2.0',
  description: 'Optimized extraction prompt with explicit evidence and missing-field handling.',
  outputSchema: optimizedExtractionOutputSchema,
  taskInstructions: `Extract companyName, tradingName, registrationNumber, issueDate, expiryDate, bankAccountHolder, and insuranceCoverageAmount.
Every extracted value must include the page number and a verbatim excerpt copied from that page.
If a field is not present, set status "missing", value null, and evidence null. Do not infer a value from another field.
If the field is present but illegible or redacted, set status "unreadable" and value null.
If the value is ambiguous, set status "uncertain".
Return JSON only. Do not include hidden reasoning or chain-of-thought.`,
};

export const checklistVerificationPromptV12: PromptDefinition<
  z.infer<typeof checklistVerificationInputSchema>,
  z.infer<typeof optimizedChecklistOutputSchema>
> = {
  ...checklistVerificationPromptV1,
  version: '1.2.0',
  description: 'Optimized checklist verification prompt with explicit evidence requirements.',
  outputSchema: optimizedChecklistOutputSchema,
  taskInstructions: `Evaluate each checklist item only against the provided evidenceChunks.
Use pass only when the chunks contain explicit supporting evidence. Use fail only when the chunks contain explicit contradicting evidence.
If evidence is incomplete, unreadable, or absent, use needs_review or insufficient_evidence. Do not invent checklist rules.
Every pass or fail item must include documentId, page, and a verbatim excerpt.
Always set advisoryOnly true. Never claim authenticity or fraud.
Return JSON only. Do not include hidden reasoning or chain-of-thought.`,
};

export const evidenceExplanationPromptV12: PromptDefinition<
  z.infer<typeof evidenceExplanationInputSchema>,
  z.infer<typeof optimizedExplanationOutputSchema>
> = {
  ...evidenceExplanationPromptV1,
  version: '1.2.0',
  description: 'Optimized evidence explanation prompt with citation and missing-evidence rules.',
  outputSchema: optimizedExplanationOutputSchema,
  taskInstructions: `Write a concise explanation using only the provided citations.
Quote or closely paraphrase the cited excerpts. Do not add facts that are not in the citations.
If citations are empty or do not support the finding, set insufficientEvidence true and state what is missing.
Always set reviewerActionRequired true.
Return JSON only. Do not include hidden reasoning or chain-of-thought.`,
};

export const supplierDocumentQaPromptV12: PromptDefinition<
  z.infer<typeof supplierDocumentQaInputSchema>,
  z.infer<typeof optimizedQaOutputSchema>
> = {
  ...supplierDocumentQaPromptV1,
  version: '1.2.0',
  description: 'Optimized grounded Q&A prompt with citation and insufficient-evidence rules.',
  outputSchema: optimizedQaOutputSchema,
  taskInstructions: `Answer using only retrievedChunks. Every factual statement must cite documentId, page, and a verbatim excerpt from those chunks.
If the chunks do not contain the requested fact, set status "insufficient_evidence" and do not guess.
Do not use knowledge outside retrievedChunks. Always set reviewerDecisionRequired true.
Return JSON only. Do not include hidden reasoning or chain-of-thought.`,
};

export const FEW_SHOT_PROMPTS = [
  documentClassificationPromptV11,
  supplierFieldExtractionPromptV11,
  checklistVerificationPromptV11,
  evidenceExplanationPromptV11,
  supplierDocumentQaPromptV11,
] as const;

export const OPTIMIZED_PROMPTS = [
  documentClassificationPromptV12,
  supplierFieldExtractionPromptV12,
  checklistVerificationPromptV12,
  evidenceExplanationPromptV12,
  supplierDocumentQaPromptV12,
] as const;
