# US-04 evaluation summary

Document classification and structured supplier field extraction were scored against the Phase 4 synthetic labelled dataset. Scores below were calculated from live system output. They were not hardcoded.

Results compare live system output with synthetic ground-truth labels. They are not hardcoded and do not claim document authenticity or fraud detection.

## Run metadata

- Generated at: 2026-12-19T16:39:34.374Z
- Dataset version: 1.0.0
- Dataset seed: 20261219
- Reference date: 2026-12-19
- Documents evaluated: 47
- Fields evaluated: 329
- Pipeline: parseDocumentBuffer → identifyDocumentType → extractFieldsFromPages
- LLM provider: disabled
- OCR enabled: true
- OCR provider: tesseract.js
- Input hash verification: passed

## Overall metrics

- Classification accuracy: 100.00% (47/47)
- Field-level exact-match accuracy: 100.00% (183/183)
- Field-level precision: 100.00% (183/183)
- Field-level recall: 100.00% (183/183)
- Overall extraction accuracy: 100.00% (329/329)
- Missing-field detection rate: 100.00% (145/145)
- Uncertainty identification rate: 100.00% (1/1)
- Uncertainty exact-status rate: 100.00% (1/1)

## Classification by document type

| Document type | Support | Correct | Accuracy |
| --- | ---: | ---: | ---: |
| BUSINESS_REGISTRATION | 16 | 16 | 100.00% (16/16) |
| BANK_CONFIRMATION | 16 | 16 | 100.00% (16/16) |
| INSURANCE_CERTIFICATE | 15 | 15 | 100.00% (15/15) |

## Field-level breakdown

| Field | Gold extracted | Exact match | Precision | Recall | Missing detection | Uncertainty ID | Correct | Partial | Incorrect |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| LEGAL_COMPANY_NAME | 44 | 100.00% (44/44) | 100.00% (44/44) | 100.00% (44/44) | 100.00% (2/2) | 100.00% (1/1) | 47 | 0 | 0 |
| TRADING_NAME | 16 | 100.00% (16/16) | 100.00% (16/16) | 100.00% (16/16) | 100.00% (31/31) | n/a (0/0) | 47 | 0 | 0 |
| REGISTRATION_NUMBER | 15 | 100.00% (15/15) | 100.00% (15/15) | 100.00% (15/15) | 100.00% (32/32) | n/a (0/0) | 47 | 0 | 0 |
| ISSUE_DATE | 47 | 100.00% (47/47) | 100.00% (47/47) | 100.00% (47/47) | n/a (0/0) | n/a (0/0) | 47 | 0 | 0 |
| EXPIRY_DATE | 31 | 100.00% (31/31) | 100.00% (31/31) | 100.00% (31/31) | 100.00% (16/16) | n/a (0/0) | 47 | 0 | 0 |
| BANK_ACCOUNT_HOLDER | 15 | 100.00% (15/15) | 100.00% (15/15) | 100.00% (15/15) | 100.00% (32/32) | n/a (0/0) | 47 | 0 | 0 |
| INSURANCE_COVERAGE_AMOUNT | 15 | 100.00% (15/15) | 100.00% (15/15) | 100.00% (15/15) | 100.00% (32/32) | n/a (0/0) | 47 | 0 | 0 |

## Outcome counts

- Correct field results: 329
- Partially correct field results: 0
- Incorrect field results: 0
- Missing values counted as correct extractions: 0

## Metric definitions

- **classificationAccuracy**: Share of documents whose predicted type equals the ground-truth classification. UNKNOWN or a different type is incorrect.
- **fieldExactMatchAccuracy**: Among fields labelled EXTRACTED in ground truth, share where the system also returned EXTRACTED and the values match after justified field-specific normalization. Missing predicted values are never counted as correct extractions.
- **fieldPrecision**: Among system EXTRACTED values, share that match a ground-truth EXTRACTED value after justified normalization. A mismatched extracted value is a false positive.
- **fieldRecall**: Among ground-truth EXTRACTED fields, share recovered as an EXTRACTED value that matches after justified normalization.
- **overallExtractionAccuracy**: Share of all evaluated fields whose status and value/candidate handling fully match ground truth. Correct missing-field detections count here as field handling, not as successful value extractions.
- **missingFieldDetectionRate**: Among fields labelled MISSING in ground truth, share predicted MISSING. Extracting a value for a missing field is a miss and is not a correct extraction.
- **uncertaintyIdentificationRate**: Among fields labelled UNREADABLE or AMBIGUOUS in ground truth, share predicted as UNREADABLE or AMBIGUOUS.
- **uncertaintyExactStatusRate**: Among fields labelled UNREADABLE or AMBIGUOUS in ground truth, share predicted with the same uncertainty status.
- **partialExtraction**: Partial matches include substring-only value overlap, collapsing an ambiguous gold field to one gold candidate, or flagging the wrong uncertainty status.

## Normalization policy

- Dates are compared after ISO normalization when the value is a valid calendar date. Invalid dates such as `2026-99-99` keep the raw label.
- Insurance coverage amounts are compared after currency normalization, for example `USD 2,000,000` and `USD 2000000.00`.
- Registration numbers ignore separators and letter case.
- Legal names, trading names, and bank account holder names use the same company-name normalization as verification.
- Unrelated free text is not fuzzy-matched into a correct extraction.

## Incorrect classifications (0)

None.

## Partially correct extractions (0)

None.

## Incorrect or missed extractions (0)

None.

## Reproducibility

Re-run `npm run eval:us04` from `backend/` against the same generated dataset and pipeline settings. Digital PDF results should be stable. OCR-backed PNG/JPEG results can vary with Tesseract language data and image rendering.

