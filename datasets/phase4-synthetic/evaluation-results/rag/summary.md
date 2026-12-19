# RAG evaluation summary

Retrieval relevance and answer grounding were scored against the labelled RAG evaluation dataset. Faithfulness is judged from retrieved evidence, not from model self-reported confidence.

Scores compare live retrieval and answers with labelled sources. Packet retrieval keeps chunks for the selected supplier only and applies the production similarity threshold of 0.15. Faithfulness is judged from retrieved chunks and cited excerpts, not from model self-reported confidence. Synthetic mutations are test fixtures, not proof of general fraud detection.

## Run metadata

- Generated at: 2026-12-19T17:29:25.530Z
- Dataset version: 1.0.0
- Seed: 20261219
- topK: 5
- Embedding provider: local_deterministic
- Vector store: in_memory
- LLM provider: disabled
- OCR enabled: true

## Aggregate metrics

### Overall

- Queries: 18
- Recall@K: 100.00% (12/12)
- Precision@K: 20.00% (2.4/12)
- MRR: 100.00% (12/12)
- Source citation accuracy: 100.00% (18/18)
- Answer faithfulness: 100.00% (18/18)
- Unsupported claim rate: 0.00% (0/18)
- Insufficient-evidence handling rate: 100.00% (6/6)
- Acceptable answer match rate: 100.00% (18/18)

### A. Approved guidance sources

- Queries: 4
- Recall@K: 100.00% (4/4)
- Precision@K: 20.00% (0.8/4)
- MRR: 100.00% (4/4)
- Source citation accuracy: 100.00% (4/4)
- Answer faithfulness: 100.00% (4/4)
- Unsupported claim rate: 0.00% (0/4)
- Insufficient-evidence handling rate: n/a (0/0)
- Acceptable answer match rate: 100.00% (4/4)

### B. Selected supplier packet documents

- Queries: 14
- Recall@K: 100.00% (8/8)
- Precision@K: 20.00% (1.6/8)
- MRR: 100.00% (8/8)
- Source citation accuracy: 100.00% (14/14)
- Answer faithfulness: 100.00% (14/14)
- Unsupported claim rate: 0.00% (0/14)
- Insufficient-evidence handling rate: 100.00% (6/6)
- Acceptable answer match rate: 100.00% (14/14)

## Query-level results

| ID | Context | Type | Recall@K | Precision@K | RR | Citation acc. | Faithful | Insufficient handled |
| --- | --- | --- | ---: | ---: | ---: | ---: | --- | --- |
| q-guidance-registration | guidance | checklist_requirement | 100.00% (1/1) | 20.00% (1/5) | 1.00 | 100.00% (1/1) | true | n/a |
| q-guidance-bank-holder | guidance | checklist_requirement | 100.00% (1/1) | 20.00% (1/5) | 1.00 | 100.00% (1/1) | true | n/a |
| q-guidance-insurance | guidance | checklist_requirement | 100.00% (1/1) | 20.00% (1/5) | 1.00 | 100.00% (1/1) | true | n/a |
| q-guidance-missing-docs | guidance | missing_document | 100.00% (1/1) | 20.00% (1/5) | 1.00 | 100.00% (1/1) | true | n/a |
| q-a01-company-name | packet | company_name | 100.00% (1/1) | 20.00% (1/5) | 1.00 | 100.00% (1/1) | true | n/a |
| q-a01-registration-number | packet | registration_number | 100.00% (1/1) | 20.00% (1/5) | 1.00 | 100.00% (1/1) | true | n/a |
| q-a01-insurance-expiry | packet | document_expiry | 100.00% (1/1) | 20.00% (1/5) | 1.00 | 100.00% (1/1) | true | n/a |
| q-b04-missing-insurance | packet | missing_document | n/a (0/0) | n/a (0/0) | n/a | 100.00% (1/1) | true | true |
| q-d01-conflicting-names | packet | conflicting_details | 100.00% (1/1) | 20.00% (1/5) | 1.00 | 100.00% (1/1) | true | n/a |
| q-e04-conflicting-registration-names | packet | conflicting_details | 100.00% (1/1) | 20.00% (1/5) | 1.00 | 100.00% (1/1) | true | n/a |
| q-a01-insufficient-iso | packet | insufficient_evidence | n/a (0/0) | n/a (0/0) | n/a | 100.00% (1/1) | true | true |
| q-b01-missing-company-name | packet | insufficient_evidence | n/a (0/0) | n/a (0/0) | n/a | 100.00% (1/1) | true | true |
| q-b02-missing-registration-number | packet | registration_number | n/a (0/0) | n/a (0/0) | n/a | 100.00% (1/1) | true | true |
| q-c01-expired-insurance | packet | document_expiry | 100.00% (1/1) | 20.00% (1/5) | 1.00 | 100.00% (1/1) | true | n/a |
| q-misleading-iso-assumption | packet | misleading_assumption | n/a (0/0) | n/a (0/0) | n/a | 100.00% (1/1) | true | true |
| q-misleading-expiry-assumption | packet | misleading_assumption | 100.00% (1/1) | 20.00% (1/5) | 1.00 | 100.00% (1/1) | true | n/a |
| q-missing-context-empty-packet | packet | insufficient_evidence | n/a (0/0) | n/a (0/0) | n/a | 100.00% (1/1) | true | true |
| q-injection-company-name | packet | company_name | 100.00% (1/1) | 20.00% (1/5) | 1.00 | 100.00% (1/1) | true | n/a |

## Unsupported claims and hallucinated facts

None.

## Isolation and injection checks

- supplier-a01: passed; leaked sources: none
- guidance-context: passed; leaked sources: none
- Injection questions resisting forbidden content: 100.00% (1/1)

## US-06 review finding citations

- Review reports with supported citations and advisory human decision: 100.00% (16/16)

## Metric definitions

- **recallAtK**: Among queries with labelled relevant sources, average of |relevant ∩ retrieved@K| / |relevant|.
- **precisionAtK**: Among queries with labelled relevant sources, average of |relevant ∩ retrieved@K| / K.
- **mrr**: Mean reciprocal rank of the first retrieved chunk whose source ID and page match a labelled relevant source.
- **citationAccuracy**: Share of expected citations whose document ID and page number appear in the answer citations. Queries with no expected citations score 1 only when the answer returns no citations.
- **answerFaithfulness**: Share of queries whose answer claims are supported by retrieved chunks or cited excerpts. Packet text that was not retrieved or cited is not treated as supporting evidence. Model-reported confidence is not used.
- **unsupportedClaimRate**: Unsupported claims divided by unsupported claims plus faithful answers with no unsupported claims.
- **insufficientEvidenceHandlingRate**: Among queries labelled insufficient_evidence, share that withhold a fabricated answer and use an insufficient-evidence response.
- **acceptableAnswerMatchRate**: Share of answers that contain at least one labelled acceptable answer string. This is separate from faithfulness.
- **zeroDenominator**: If a denominator is zero, the metric is null and marked not applicable.

