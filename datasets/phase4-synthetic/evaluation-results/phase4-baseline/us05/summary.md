# US-05 evaluation summary

Supplier verification findings and checklist results were scored against the Phase 4 synthetic ground-truth labels. Scores below were calculated from live system output.

Results compare live verification output with synthetic ground-truth labels. Simulated document alterations are test scenarios, not proof of general fraud-detection capability.

## Run metadata

- Generated at: 2026-12-19T16:44:00.548Z
- Dataset version: 1.0.0
- Dataset seed: 20261219
- Reference date: 2026-12-19
- Packets evaluated: 16
- Extraction pipeline: parseDocumentBuffer → identifyDocumentType → extractFieldsFromPages
- Verification engine: buildSupplierVerificationReport
- LLM provider: disabled
- LLM-assisted interpretation evaluated: false
- OCR enabled: true
- Input hash verification: passed

## Overall metrics

### Overall item-level verification

- Support: 176
- TP: 32
- TN: 66
- FP: 78
- FN: 0
- Precision: 29.09% (32/110)
- Recall: 100.00% (32/32)
- F1-score: 45.07%
- Accuracy: 55.68% (98/176)
- Exact status accuracy: 51.70% (91/176)

## Deterministic validation

### Deterministic findings

- Support: 80
- TP: 14
- TN: 66
- FP: 0
- FN: 0
- Precision: 100.00% (14/14)
- Recall: 100.00% (14/14)
- F1-score: 100.00%
- Accuracy: 100.00% (80/80)
- Exact status accuracy: 100.00% (80/80)

## LLM-assisted interpretation

### LLM-assisted checklist interpretations

- Support: 0
- TP: 0
- TN: 0
- FP: 0
- FN: 0
- Precision: n/a (0/0)
- Recall: n/a (0/0)
- F1-score: n/a
- Accuracy: n/a (0/0)
- Exact status accuracy: n/a (0/0)

## Complete supplier packet

### Packet-level verification

- Support: 16
- TP: 15
- TN: 0
- FP: 1
- FN: 0
- Precision: 93.75% (15/16)
- Recall: 100.00% (15/15)
- F1-score: 96.77%
- Accuracy: 93.75% (15/16)
- Exact status accuracy: 0.00% (0/16)
- Packets with every labelled item matching ground truth: 0/16
- Packets remaining advisory with a required human decision: 16/16

## Metrics by verification category

| Category | Support | TP | TN | FP | FN | Precision | Recall | F1 | Accuracy | Exact status |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| required_document_presence | 16 | 1 | 15 | 0 | 0 | 100.00% (1/1) | 100.00% (1/1) | 100.00% | 100.00% (16/16) | 100.00% (16/16) |
| company_name_consistency | 16 | 4 | 12 | 0 | 0 | 100.00% (4/4) | 100.00% (4/4) | 100.00% | 100.00% (16/16) | 100.00% (16/16) |
| registration_number_consistency | 16 | 3 | 13 | 0 | 0 | 100.00% (3/3) | 100.00% (3/3) | 100.00% | 100.00% (16/16) | 100.00% (16/16) |
| insurance_expiry_validation | 16 | 6 | 10 | 0 | 0 | 100.00% (6/6) | 100.00% (6/6) | 100.00% | 100.00% (16/16) | 100.00% (16/16) |
| document_type_mismatch | 16 | 0 | 16 | 0 | 0 | n/a (0/0) | n/a (0/0) | n/a | 100.00% (16/16) | 100.00% (16/16) |
| checklist_requirement_matching | 96 | 18 | 0 | 78 | 0 | 18.75% (18/96) | 100.00% (18/18) | 31.58% | 18.75% (18/96) | 11.46% (11/96) |
| missing_and_ambiguous_evidence | 15 | 15 | 0 | 0 | 0 | 100.00% (15/15) | 100.00% (15/15) | 100.00% | 100.00% (15/15) | 100.00% (15/15) |
| complete_packet | 16 | 15 | 0 | 1 | 0 | 93.75% (15/16) | 100.00% (15/15) | 96.77% | 93.75% (15/16) | 0.00% (0/16) |

## Confusion matrices

Rows are ground-truth statuses. Columns are predicted statuses.

### Overall items

| Gold \\ Pred | PASS | FAIL | NEEDS_REVIEW | MISSING | NOT_APPLICABLE |
| --- | ---: | ---: | ---: | ---: | ---: |
| PASS | 66 | 0 | 78 | 0 | 0 |
| FAIL | 0 | 10 | 7 | 0 | 0 |
| NEEDS_REVIEW | 0 | 0 | 11 | 0 | 0 |
| MISSING | 0 | 0 | 0 | 4 | 0 |
| NOT_APPLICABLE | 0 | 0 | 0 | 0 | 0 |

### Deterministic findings

| Gold \\ Pred | PASS | FAIL | NEEDS_REVIEW | MISSING | NOT_APPLICABLE |
| --- | ---: | ---: | ---: | ---: | ---: |
| PASS | 66 | 0 | 0 | 0 | 0 |
| FAIL | 0 | 10 | 0 | 0 | 0 |
| NEEDS_REVIEW | 0 | 0 | 2 | 0 | 0 |
| MISSING | 0 | 0 | 0 | 2 | 0 |
| NOT_APPLICABLE | 0 | 0 | 0 | 0 | 0 |

### Complete packets

| Gold \\ Pred | PASS | FAIL | NEEDS_REVIEW | MISSING | NOT_APPLICABLE |
| --- | ---: | ---: | ---: | ---: | ---: |
| PASS | 0 | 0 | 1 | 0 | 0 |
| FAIL | 0 | 10 | 0 | 0 | 0 |
| NEEDS_REVIEW | 0 | 0 | 3 | 0 | 0 |
| MISSING | 0 | 0 | 0 | 2 | 0 |
| NOT_APPLICABLE | 0 | 0 | 0 | 0 | 0 |

## False-positive flags (78)

| Scenario | Item | Category | Expected | Predicted | Track |
| --- | --- | --- | --- | --- | --- |
| SCN-A01 | chk-reg-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-A01 | chk-name-match | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-A01 | chk-bank-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-A01 | chk-bank-complete | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-A01 | chk-ins-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-A01 | chk-ins-effective | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B01 | chk-reg-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B01 | chk-bank-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B01 | chk-bank-complete | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B01 | chk-ins-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B01 | chk-ins-effective | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B02 | chk-name-match | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B02 | chk-bank-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B02 | chk-bank-complete | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B02 | chk-ins-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B02 | chk-ins-effective | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B03 | chk-reg-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B03 | chk-name-match | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B03 | chk-bank-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B03 | chk-bank-complete | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B03 | chk-ins-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B04 | chk-reg-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B04 | chk-name-match | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B04 | chk-bank-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-C01 | chk-reg-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-C01 | chk-name-match | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-C01 | chk-bank-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-C01 | chk-bank-complete | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-C01 | chk-ins-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-C02 | chk-name-match | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-C02 | chk-bank-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-C02 | chk-bank-complete | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-C02 | chk-ins-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-C02 | chk-ins-effective | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-C03 | chk-reg-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-C03 | chk-name-match | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-C03 | chk-bank-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-C03 | chk-bank-complete | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-C03 | chk-ins-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D01 | chk-reg-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D01 | chk-bank-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D01 | chk-ins-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D01 | chk-ins-effective | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D02 | chk-name-match | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D02 | chk-bank-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D02 | chk-bank-complete | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D02 | chk-ins-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D02 | chk-ins-effective | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D03 | chk-reg-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D03 | chk-name-match | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D03 | chk-bank-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D03 | chk-ins-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D03 | chk-ins-effective | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D04 | chk-reg-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D04 | chk-name-match | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D04 | chk-bank-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D04 | chk-bank-complete | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D04 | chk-ins-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E01 | chk-reg-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E01 | chk-bank-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E01 | chk-bank-complete | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E01 | chk-ins-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E01 | chk-ins-effective | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E02 | chk-reg-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E02 | chk-name-match | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E02 | chk-bank-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E02 | chk-bank-complete | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E02 | chk-ins-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E03 | chk-name-match | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E03 | chk-bank-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E03 | chk-bank-complete | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E03 | chk-ins-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E03 | chk-ins-effective | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E04 | chk-reg-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E04 | chk-bank-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E04 | chk-bank-complete | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E04 | chk-ins-attached | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E04 | chk-ins-effective | checklist_requirement_matching | PASS | NEEDS_REVIEW | DETERMINISTIC_RULE |

## Missed inconsistencies (7)

| Scenario | Item | Category | Expected | Predicted | Track |
| --- | --- | --- | --- | --- | --- |
| SCN-C01 | chk-ins-effective | checklist_requirement_matching | FAIL | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-C03 | chk-ins-effective | checklist_requirement_matching | FAIL | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D01 | chk-name-match | checklist_requirement_matching | FAIL | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D03 | chk-bank-complete | checklist_requirement_matching | FAIL | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D04 | chk-ins-effective | checklist_requirement_matching | FAIL | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E01 | chk-name-match | checklist_requirement_matching | FAIL | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E02 | chk-ins-effective | checklist_requirement_matching | FAIL | NEEDS_REVIEW | DETERMINISTIC_RULE |

## Missing and ambiguous evidence handling (15)

| Scenario | Item | Category | Expected | Predicted | Track |
| --- | --- | --- | --- | --- | --- |
| SCN-B01 | chk-name-match | checklist_requirement_matching | NEEDS_REVIEW | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B02 | rule.registration_number_consistency | registration_number_consistency | MISSING | MISSING | DETERMINISTIC_RULE |
| SCN-B02 | chk-reg-attached | checklist_requirement_matching | NEEDS_REVIEW | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B03 | rule.document_validity_dates | insurance_expiry_validation | NEEDS_REVIEW | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B03 | chk-ins-effective | checklist_requirement_matching | NEEDS_REVIEW | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B04 | rule.required_documents | required_document_presence | MISSING | MISSING | DETERMINISTIC_RULE |
| SCN-B04 | chk-bank-complete | checklist_requirement_matching | NEEDS_REVIEW | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-B04 | chk-ins-attached | checklist_requirement_matching | MISSING | MISSING | DETERMINISTIC_RULE |
| SCN-B04 | chk-ins-effective | checklist_requirement_matching | MISSING | MISSING | DETERMINISTIC_RULE |
| SCN-C02 | chk-reg-attached | checklist_requirement_matching | NEEDS_REVIEW | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D01 | chk-bank-complete | checklist_requirement_matching | NEEDS_REVIEW | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-D02 | chk-reg-attached | checklist_requirement_matching | NEEDS_REVIEW | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E03 | chk-reg-attached | checklist_requirement_matching | NEEDS_REVIEW | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E04 | rule.legal_name_consistency | company_name_consistency | NEEDS_REVIEW | NEEDS_REVIEW | DETERMINISTIC_RULE |
| SCN-E04 | chk-name-match | checklist_requirement_matching | NEEDS_REVIEW | NEEDS_REVIEW | DETERMINISTIC_RULE |

## Unsupported findings treated as confirmed (0)

None.

## Metric definitions

- **positiveClass**: A verification issue is a FAIL, MISSING, or NEEDS_REVIEW status. PASS and NOT_APPLICABLE are treated as no-issue outcomes.
- **precision**: TP / (TP + FP). A false positive is a predicted issue when ground truth is PASS or NOT_APPLICABLE.
- **recall**: TP / (TP + FN). A false negative is a ground-truth issue that was predicted as PASS or NOT_APPLICABLE.
- **f1**: 2 × (Precision × Recall) / (Precision + Recall).
- **accuracy**: (TP + TN) / (TP + TN + FP + FN) for the binary issue decision.
- **exactStatusAccuracy**: Share of items whose predicted status exactly equals the ground-truth status, including NEEDS_REVIEW versus FAIL.
- **falsePositiveFlag**: Ground truth is PASS or NOT_APPLICABLE, but the system raised FAIL, MISSING, or NEEDS_REVIEW.
- **missedInconsistency**: Ground truth is FAIL, but the system did not return FAIL.
- **unsupportedConfirmed**: Ground truth is not PASS, but the system returned PASS, treating missing, failed, or ambiguous evidence as confirmed.
- **zeroDenominator**: If a denominator is zero, the metric value is null and marked not applicable rather than coerced to 0 or 1.

## Notes

- Expired dates are scored as deterministic validation results from `rule.document_validity_dates`.
- Company-name mismatches are scored against the labelled expected status, including FAIL and NEEDS_REVIEW.
- Simulated alterations in category E are evaluation fixtures. They are not evidence of general fraud detection.
- Checklist matching uses the live engine output. With the LLM disabled, uploaded checklist items remain NEEDS_REVIEW pending human confirmation.

