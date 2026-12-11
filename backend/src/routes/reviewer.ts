import { Router } from 'express';
import { paramId } from '../lib/params';
import { authenticate } from '../middleware/authenticate';
import { validateBody } from '../middleware/validate';
import { AppError } from '../middleware/errorHandler';
import {
  extractDocumentById,
  extractSupplierDocuments,
  getSupplierExtractions,
} from '../services/extractionService';
import { generateSupplierVerificationReportForReviewer } from '../verification/verificationEngine';
import { getEvidenceLinkedReviewReportForReviewer } from '../verification/reviewReportService';
import { answerSupplierQuestionFromDb } from '../rag/supplierQaService';
import {
  correctSupplierDetails,
  createDocumentRequest,
  getReviewerDashboard,
  getReviewerSupplierDetail,
  listActiveChecklistItems,
  listReviewerSuppliers,
  recordReviewDecision,
  upsertChecklistCheck,
} from '../services/reviewerService';
import {
  checklistCheckSchema,
  documentRequestSchema,
  extractionTriggerSchema,
  reviewDecisionSchema,
  reviewerSupplierQuerySchema,
  supplierCorrectionSchema,
  supplierQaSchema,
} from '../validators/reviewer';

export const reviewerRouter = Router();

reviewerRouter.use(authenticate);

reviewerRouter.get('/dashboard', async (req, res, next) => {
  try {
    const data = await getReviewerDashboard(req.user!);
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

reviewerRouter.get('/checklist-items', async (req, res, next) => {
  try {
    const checklistItems = await listActiveChecklistItems(req.user!);
    res.status(200).json({ success: true, data: { checklistItems } });
  } catch (error) {
    next(error);
  }
});

reviewerRouter.get('/suppliers', async (req, res, next) => {
  try {
    const parsed = reviewerSupplierQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues.map((issue) => issue.message).join('; '),
      );
    }

    const suppliers = await listReviewerSuppliers(req.user!, parsed.data);
    res.status(200).json({ success: true, data: { suppliers } });
  } catch (error) {
    next(error);
  }
});

reviewerRouter.get('/suppliers/:id', async (req, res, next) => {
  try {
    const data = await getReviewerSupplierDetail(req.user!, paramId(req.params.id));
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

reviewerRouter.put(
  '/suppliers/:id/checklist/:itemId',
  validateBody(checklistCheckSchema),
  async (req, res, next) => {
    try {
      const check = await upsertChecklistCheck(
        req.user!,
        paramId(req.params.id),
        paramId(req.params.itemId, 'itemId'),
        req.body,
      );
      res.status(200).json({ success: true, data: { check } });
    } catch (error) {
      next(error);
    }
  },
);

reviewerRouter.post(
  '/suppliers/:id/decisions',
  validateBody(reviewDecisionSchema),
  async (req, res, next) => {
    try {
      const result = await recordReviewDecision(req.user!, paramId(req.params.id), req.body);
      res.status(201).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  },
);

reviewerRouter.post(
  '/suppliers/:id/document-requests',
  validateBody(documentRequestSchema),
  async (req, res, next) => {
    try {
      const result = await createDocumentRequest(req.user!, paramId(req.params.id), req.body);
      res.status(201).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  },
);

reviewerRouter.patch(
  '/suppliers/:id/corrections',
  validateBody(supplierCorrectionSchema),
  async (req, res, next) => {
    try {
      const supplier = await correctSupplierDetails(req.user!, paramId(req.params.id), req.body);
      res.status(200).json({ success: true, data: { supplier } });
    } catch (error) {
      next(error);
    }
  },
);

reviewerRouter.get('/suppliers/:id/extractions', async (req, res, next) => {
  try {
    const data = await getSupplierExtractions(req.user!, paramId(req.params.id));
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

reviewerRouter.get('/suppliers/:id/verification-report', async (req, res, next) => {
  try {
    const report = await generateSupplierVerificationReportForReviewer(
      req.user!,
      paramId(req.params.id),
    );
    res.status(200).json({ success: true, data: { report } });
  } catch (error) {
    next(error);
  }
});

reviewerRouter.get('/suppliers/:id/review-report', async (req, res, next) => {
  try {
    const report = await getEvidenceLinkedReviewReportForReviewer(
      req.user!,
      paramId(req.params.id),
    );
    res.status(200).json({ success: true, data: { report } });
  } catch (error) {
    next(error);
  }
});

reviewerRouter.post('/suppliers/:id/qa', async (req, res, next) => {
  try {
    const input = supplierQaSchema.parse(req.body ?? {});
    const result = await answerSupplierQuestionFromDb(
      req.user!,
      paramId(req.params.id),
      input.question,
      input.conversationHistory,
    );
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
});

reviewerRouter.post('/suppliers/:id/extract', async (req, res, next) => {
  try {
    const parsed = extractionTriggerSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues.map((issue) => issue.message).join('; '),
      );
    }

    const data = await extractSupplierDocuments(req.user!, paramId(req.params.id), {
      force: parsed.data.force,
    });
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

reviewerRouter.post('/documents/:documentId/extract', async (req, res, next) => {
  try {
    const parsed = extractionTriggerSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new AppError(
        400,
        parsed.error.issues.map((issue) => issue.message).join('; '),
      );
    }

    const data = await extractDocumentById(
      req.user!,
      paramId(req.params.documentId, 'documentId'),
      { force: parsed.data.force },
    );
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
});
