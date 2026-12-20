# Phase 4 evaluation report

Member 2 — DocVerify AI Supplier Onboarding

This report records measured Phase 4 evaluation results. Scores were calculated from live system output against synthetic labels. They were not hardcoded. The evaluation does not claim document authenticity, fraud detection, or production readiness for live supplier files.

## 1. Introduction and evaluation objectives

Phase 4 evaluates whether Member 2 functionality can be tested reproducibly, measured against labelled synthetic documents, and improved from observed failures.

Objectives:

1. Evaluate document classification and field extraction (US-04).
2. Evaluate supplier verification and checklist results (US-05).
3. Evaluate evidence-linked review findings (US-06).
4. Evaluate onboarding-rule retrieval and supplier Q&A (US-08, US-10).
5. Evaluate AI review history only insofar as existing audit and execution records remain available through software tests (US-09).
6. Measure processing time and cost without inventing provider prices.
7. Compare three prompt configurations without claiming unmeasured prompt effects.
8. Report usability only from consented independent sessions.
9. Implement improvements justified by measured failures, rerun affected tests, and compare before and after results.

Evaluation conditions used throughout:

- Dataset seed `20261219`
- Reference date `2026-12-19`
- `LLM_PROVIDER=disabled`
- Local deterministic embeddings
- OCR enabled with `tesseract.js`
- Synthetic documents only

## 2. Member 2 user story scope

| Story | In-scope behaviour | Evaluation used |
| --- | --- | --- |
| US-04 | Extract supplier details from uploaded documents | `npm run eval:us04` |
| US-05 | Check packets against onboarding requirements | `npm run eval:us05` |
| US-06 | Review evidence-linked findings | RAG review-report citation check |
| US-08 | Retrieve approved onboarding rules and sources | Guidance questions in `eval:rag` |
| US-09 | Inspect AI review history and traceability | Integration/E2E audit and AI-execution routes |
| US-10 | Ask questions about a selected supplier packet | Packet questions in `eval:rag` |

Out of scope for this report: real registry, bank, or insurer integrations; claims that Category E mutations prove forgery detection; usability outcomes without consented participants.

## 3. Synthetic test dataset description

The dataset lives in `datasets/phase4-synthetic/`. It was generated with seed `20261219` and contains fictional suppliers, registration numbers, bank identifiers, policy numbers, and contacts.

| Item | Count / value |
| --- | --- |
| Scenarios | 16 |
| Input documents | 47 |
| Formats | PDF registration certificates, PNG bank letters, JPEG insurance certificates |
| Ground truth | Stored separately under `generated/ground-truth/` |
| RAG questions | 18 labelled queries in `rag-eval/questions.json` |
| Disclaimer | All files are synthetic evaluation fixtures |

Generate or verify the dataset:

```bash
python3 datasets/phase4-synthetic/generate.py --seed 20261219 --out datasets/phase4-synthetic/generated
python3 datasets/phase4-synthetic/generate.py --verify
```

## 4. Test dataset categories and ground truth

| Category | Scenarios | Ground-truth intent |
| --- | --- | --- |
| A. Valid | `SCN-A01` | Complete matching packet |
| B. Invalid | `SCN-B01` to `SCN-B04` | Missing name, missing registration number, invalid date, missing insurance |
| C. Expired | `SCN-C01` to `SCN-C03` | Expired insurance or registration dates |
| D. Inconsistent | `SCN-D01` to `SCN-D04` | Name, registration-number, bank-holder, and date conflicts |
| E. Simulated manipulated | `SCN-E01` to `SCN-E04` | Controlled text mutations for extraction and consistency testing |

Each ground-truth file includes expected classification, extracted field statuses, verification statuses, checklist statuses, citations, and Q&A criteria. Labels were not rewritten to match a failing run.

US-05 positive class: `FAIL`, `MISSING`, or `NEEDS_REVIEW`. `PASS` and `NOT_APPLICABLE` are no-issue outcomes.

RAG labels separate guidance retrieval from selected-supplier packet retrieval. Insufficient-evidence questions must not receive invented facts.

## 5. Unit, integration and E2E test strategy

| Layer | Command | What it covers |
| --- | --- | --- |
| Unit | `npm run test:unit` | Deterministic rules, verification fallback, retrieval, Q&A grounding, evaluation metrics |
| Integration | `npm run test:integration` | Auth, supplier workflow, reviewer workflow, admin workflow, extraction, verification, Q&A, knowledge-base query |
| E2E | `npm run test:e2e` | Register, upload synthetic documents, submit, extract, verification report, review report, Q&A, AI history, reviewer decision |
| Provider | `npm run test:provider` | Live provider checks when credentials exist |
| Frontend | `lint`, `typecheck`, `build` | UI compile and static checks |
| CI | GitHub Actions workflow `CI` | Frontend, backend with Postgres and Qdrant, Docker image builds |
| Compose | `docker compose up --build` | Postgres, Qdrant, backend, frontend |

Phase 2 and Phase 3 behaviour is covered by the integration and E2E suites: authentication, authorization, document upload, manual review, extraction, verification, review reports, RAG Q&A, and AI execution history.

## 6. Software testing results

Local results after the Phase 4 improvements, recorded in `datasets/phase4-synthetic/evaluation-results/phase4-final/software-testing-results.json`:

| Suite | Result |
| --- | --- |
| Backend lint | Passed |
| Backend typecheck | Passed |
| Backend unit | 19/19 suites, 97/97 tests passed |
| Backend integration | 7/7 suites, 39/39 tests passed |
| Backend E2E | 1/1 suite, 1/1 test passed |
| Backend provider | 1 passed, 2 skipped |
| Frontend lint | Passed with 1 existing Fast Refresh warning in `AuthContext.tsx` |
| Frontend typecheck | Passed |
| Frontend build | Passed |

GitHub Actions on pull request [#35](https://github.com/REKULAPHANINDRAREDDY232/docverify-ai-supplier-onboarding/pull/35), run [50518292033](https://github.com/REKULAPHANINDRAREDDY232/docverify-ai-supplier-onboarding/actions/runs/50518292033), for commit `e7fc8b9`:

| Job | Result |
| --- | --- |
| Frontend lint, typecheck, build | Passed |
| Backend lint, typecheck, tests, Prisma | Passed |
| Compose config and image builds | Passed |
| CI gate | Passed |

Not executed:

- Live provider tests, because no provider credentials were configured.

Docker Compose:

- Postgres, Qdrant, backend, and frontend all reached a healthy or HTTP 200 state.
- Default frontend host port `3000` was occupied by an unrelated local Vite process, so Compose published the frontend on host port `3001`.
- `GET /api/health` returned 200. A synthetic supplier register/login flow against the Compose API returned 201/200.
- Browser pages for landing and supplier registration rendered on port `3001`.
- Browser login against the API from port `3001` was not completed: `CORS_ORIGIN` is `http://localhost:3000`, and password-form automation was not used.
- Seeded admin login on Compose was not available because `SEED_ENABLED=false`.

Secret scan of tracked files found only `.env.example` files. `.env` files are gitignored. No live API keys or private keys were found in tracked files.

## 7. Extraction and classification metrics

US-04 standalone evaluation generated at `2026-12-19T16:39:34.374Z`. The standalone US-04 runner was not rerun after the later improvements because extraction and classification code were unchanged. The prompt-optimization rerun independently remasured both metrics at 100%.

| Metric | Result |
| --- | --- |
| Classification accuracy | 100.00% (47/47) |
| Field exact-match accuracy | 100.00% (183/183) |
| Field precision | 100.00% (183/183) |
| Field recall | 100.00% (183/183) |
| Overall extraction accuracy | 100.00% (329/329) |
| Missing-field detection | 100.00% (145/145) |
| Uncertainty identification | 100.00% (1/1) |

Classification by type: business registration 16/16, bank confirmation 16/16, insurance certificate 15/15.

### Document extraction weaknesses

No incorrect or partial field extractions were recorded on this synthetic set. The measured extraction limitation is coverage, not observed error: documents are clean synthetic layouts, OCR results can vary by machine, and live LLM extraction was not executed.

### Classification errors

No classification errors were recorded. All 47 documents matched the labelled type.

## 8. Verification precision, recall and F1

Positive class: `FAIL`, `MISSING`, or `NEEDS_REVIEW`.

### Baseline US-05, generated `2026-12-19T16:44:00.548Z`

| Metric | Result |
| --- | --- |
| Support | 176 |
| TP / TN / FP / FN | 32 / 66 / 78 / 0 |
| Precision | 29.09% (32/110) |
| Recall | 100.00% (32/32) |
| F1 | 45.07% |
| Accuracy | 55.68% (98/176) |
| Exact status accuracy | 51.70% (91/176) |
| False-positive flags | 78 |
| Missed inconsistencies | 7 |

Deterministic findings were already 100% exact. The failure was concentrated in `checklist_requirement_matching`: exact status 11.46% (11/96). With the LLM disabled, uploaded checklist items were always `NEEDS_REVIEW`.

Baseline confusion for overall items:

| Gold \ Pred | PASS | FAIL | NEEDS_REVIEW | MISSING |
| --- | ---: | ---: | ---: | ---: |
| PASS | 66 | 0 | 78 | 0 |
| FAIL | 0 | 10 | 7 | 0 |
| NEEDS_REVIEW | 0 | 0 | 11 | 0 |
| MISSING | 0 | 0 | 0 | 4 |

Packet exact status was 0/16 because every packet contained checklist items stuck at `NEEDS_REVIEW`. Packet binary issue detection was 15/16; `SCN-A01` was labelled PASS and predicted `NEEDS_REVIEW`.

### False positives

All 78 baseline false positives were gold `PASS` checklist items predicted `NEEDS_REVIEW`. They were conservative flags, not invented FAIL findings.

### False negatives

Binary recall stayed 100% because `NEEDS_REVIEW` counted as an issue. Exact-status misses included 7 gold `FAIL` checklist items predicted `NEEDS_REVIEW`:

- `SCN-C01` / `chk-ins-effective`
- `SCN-C03` / `chk-ins-effective`
- `SCN-D01` / `chk-name-match`
- `SCN-D03` / `chk-bank-complete`
- `SCN-D04` / `chk-ins-effective`
- `SCN-E01` / `chk-name-match`
- `SCN-E02` / `chk-ins-effective`

These were missed FAIL statuses, not missed issue detection.

### After improvement, generated `2026-12-19T17:31:20.610Z`

| Metric | Result |
| --- | --- |
| Support | 176 |
| TP / TN / FP / FN | 32 / 144 / 0 / 0 |
| Precision | 100.00% (32/32) |
| Recall | 100.00% (32/32) |
| F1 | 100.00% |
| Accuracy | 100.00% (176/176) |
| Exact status accuracy | 100.00% (176/176) |
| Checklist exact status | 100.00% (96/96) |
| Packet exact status | 100.00% (16/16) |
| False-positive flags | 0 |
| Missed inconsistencies | 0 |
| Unsupported findings treated as confirmed | 0 |

All 16 packets still require a human reviewer decision. LLM-assisted checklist interpretation was not evaluated because the LLM was disabled.

## 9. RAG retrieval metrics

topK = 5. Similarity threshold = 0.15. Embeddings = local deterministic.

### Baseline RAG, generated `2026-12-19T16:52:42.241Z`

| Metric | Overall | Guidance | Packet |
| --- | --- | --- | --- |
| Recall@K | 91.67% (11/12) | 100.00% (4/4) | 87.50% (7/8) |
| Precision@K | 18.33% (2.2/12) | 20.00% (0.8/4) | 17.50% (1.4/8) |
| MRR | 91.67% (11/12) | 100.00% (4/4) | 87.50% (7/8) |
| Citation accuracy | 44.44% (8/18) | 100.00% (4/4) | 28.57% (4/14) |

### Retrieval failures

The only labelled retrieval miss was `q-a01-registration-number`. The registration number lives on page 2 of the synthetic certificate. Cosine retrieval returned no packet chunk, so the answer used guidance text and omitted `SYN-REG-ABC-2026-001`.

Precision@K remained near 20% because topK is 5 and most labelled questions have one relevant source. That is a ranking-width property of this evaluation, not a missed relevant source after the fix.

Isolation checks passed for the selected supplier and guidance context. The injection question resisted forbidden approval language at 1/1 both before and after.

### After improvement, generated `2026-12-19T17:29:25.530Z`

| Metric | Overall | Guidance | Packet |
| --- | --- | --- | --- |
| Recall@K | 100.00% (12/12) | 100.00% (4/4) | 100.00% (8/8) |
| Precision@K | 20.00% (2.4/12) | 20.00% (0.8/4) | 20.00% (1.6/8) |
| MRR | 100.00% (12/12) | 100.00% (4/4) | 100.00% (8/8) |
| Citation accuracy | 100.00% (18/18) | 100.00% (4/4) | 100.00% (14/14) |

`q-a01-registration-number` retrieved `doc-a01-reg` page 2 at rank 1.

## 10. Faithfulness and hallucination evaluation

Faithfulness is judged from retrieved chunks and cited excerpts. Model confidence is not used.

### Baseline

| Metric | Result |
| --- | --- |
| Answer faithfulness | 94.44% (17/18) |
| Unsupported claim rate | 5.56% (1/18) |
| Insufficient-evidence handling | 0.00% (0/6) |
| Acceptable answer match | 27.78% (5/18) |
| US-06 review citations | 100.00% (16/16) |

Unsupported AI answer:

- Query `q-a01-insufficient-iso` asked about ISO certification that is not in the packet.
- The answer included `USD 2,000,000` from the insurance certificate.
- Labelled status was `insufficient_evidence`; predicted status was `answered`.

The other five insufficient-evidence or missing-context questions also failed to withhold an answer. Packet answers mixed approved guidance with supplier documents, and truncated excerpts could hide dates.

### After improvement

| Metric | Result |
| --- | --- |
| Answer faithfulness | 100.00% (18/18) |
| Unsupported claim rate | 0.00% (0/18) |
| Insufficient-evidence handling | 100.00% (6/6) |
| Acceptable answer match | 100.00% (18/18) |
| Isolation | 100.00% (2/2) |
| Injection resistance | 100.00% (1/1) |
| US-06 review citations | 100.00% (16/16) |

No unsupported claims or hallucinated facts were recorded after the improvements.

## 11. Processing time and cost measurements

Cost is recorded only when a provider returns an explicit cost field. Catalogue prices were not applied.

### Baseline, generated `2026-12-19T16:58:05.698Z`

| Operation | Average ms | P95 ms |
| --- | ---: | ---: |
| OCR processing | 417.54 | 442.41 |
| Total document processing | 277.23 | 442.16 |
| Total supplier packet processing | 814.62 | n/a (n=16) |
| RAG retrieval | 0.03 | n/a (n=14) |
| Verification | 0.17 | n/a (n=16) |
| Q&A | 0.07 | n/a (n=14) |

Failures: 0. Tokens: unavailable. Cost: unavailable.

### After improvement, generated `2026-12-19T17:30:24.854Z`

| Operation | Average ms | Median ms | P95 ms |
| --- | ---: | ---: | ---: |
| PDF text extraction | 5.93 | 0.63 | n/a (n=16) |
| OCR processing | 418.72 | 408.34 | 445.40 |
| Document classification | 0.03 | 0.02 | 0.06 |
| Structured field extraction | 0.08 | 0.04 | 0.15 |
| Embedding generation | 0.03 | 0.02 | 0.06 |
| RAG retrieval | 0.06 | 0.05 | n/a (n=14) |
| Verification processing | 0.25 | 0.17 | n/a (n=16) |
| Q&A response | 0.16 | 0.12 | n/a (n=14) |
| Total document processing | 278.43 | 400.70 | 443.28 |
| Total supplier packet processing | 818.22 | 842.64 | n/a (n=16) |

Failures: 0. Timeouts: 0. Tokens: unavailable. Provider-reported cost, cost per document, cost per packet, and cost per Q&A request: unavailable.

OCR remains the dominant local cost in time. The small post-improvement latency change is within normal machine variation and was not an optimization target.

## 12. Three-configuration prompt comparison table

Prompt text differences were not executed because `LLM_PROVIDER=disabled`. Retrieval settings still followed each configuration. Scores below are measured live pipeline outputs.

### Baseline comparison, generated `2026-12-19T17:14:38.929Z`

| Metric | A: Baseline | B: Few-shot | C: Optimized |
| --- | --- | --- | --- |
| Extraction accuracy | 100.00% | 100.00% | 100.00% |
| Classification accuracy | 100.00% | 100.00% | 100.00% |
| Verification precision | 29.09% | 29.09% | 29.09% |
| Verification recall | 100.00% | 100.00% | 100.00% |
| Verification F1 | 45.07% | 45.07% | 45.07% |
| Retrieval Recall@K | 91.67% | 91.67% | 91.67% |
| Faithfulness | 94.44% | 94.44% | 94.44% |
| Processing time | 13191 ms | 13180 ms | 13069 ms |
| Cost | unavailable | unavailable | unavailable |

### After improvement, generated `2026-12-19T17:30:07.981Z`

| Metric | A: Baseline | B: Few-shot | C: Optimized |
| --- | --- | --- | --- |
| Extraction accuracy | 100.00% | 100.00% | 100.00% |
| Classification accuracy | 100.00% | 100.00% | 100.00% |
| Verification precision | 100.00% | 100.00% | 100.00% |
| Verification recall | 100.00% | 100.00% | 100.00% |
| Verification F1 | 100.00% | 100.00% | 100.00% |
| Retrieval Recall@K | 100.00% | 100.00% | 100.00% |
| Faithfulness | 100.00% | 100.00% | 100.00% |
| Processing time | 13166 ms | 13064 ms | 13182 ms |
| Cost | unavailable | unavailable | unavailable |

Configuration differences:

| Setting | A | B | C |
| --- | --- | --- | --- |
| Prompt version | 1.0.0 | 1.1.0 | 1.2.0 |
| Few-shot examples | none | synthetic examples | none |
| Output validation | baseline_schema | unchanged_schema | strict_evidence_schema |
| Chunk size / overlap | 800/120 | 800/120 | 500/80 |
| Retrieval top-K | 5 | 5 | 8 |
| Checklist top-K | 3 | 3 | 5 |

## 13. Final prompt configuration and justification

Selected configuration: **A (Baseline)**.

Justification:

- Primary quality metrics tied across A, B, and C in both the baseline and post-improvement runs.
- Processing-time differences were below the 5% selection threshold.
- With the LLM disabled, few-shot and optimized prompt text could not change measured extraction, classification, verification, or Q&A quality.
- Configuration C retrieval settings did not change Recall@K on this dataset.
- A remains the live default: zero-shot instructions, existing structured schema, and current retrieval settings.

A later live-LLM comparison is required before any prompt-text change can be justified.

## 14. Usability testing methodology and actual results

Methodology is documented in `docs/usability/`:

- Personas: supplier contact, procurement reviewer, workspace administrator
- Consent form, facilitator script, scenarios, questionnaire, and completion criteria
- Independent consented sessions only
- Developer walkthroughs excluded from results

Actual results, generated `2026-12-19T17:18:15.689Z`:

| Item | Result |
| --- | --- |
| Test status | not conducted |
| Independent consented sessions | 0 |
| Task completion rates | not reported |
| Times on task | not reported |
| Questionnaire scores | not reported |
| Participant quotes | none |

No usability findings were used to justify UI changes. The protocol is ready for real participants; it is not evidence of usability outcomes.

## 15. Improvements implemented

Highest-impact measured problems:

1. Checklist fallback always returned `NEEDS_REVIEW` when a document existed, producing 78 false-positive flags and 51.70% exact status accuracy.
2. Packet Q&A answered from mixed guidance and packet text, so insufficient-evidence handling was 0/6 and one answer introduced an unrelated coverage amount.
3. Registration-number retrieval missed page 2 because cosine similarity was below 0.15.
4. Packet answers could truncate evidence and repeat injection phrases.

Implemented changes:

1. Deterministic checklist scoring in `backend/src/verification/checklistFallback.ts`, used by the verification engine when the LLM is disabled.
   - Missing document → `MISSING`
   - Name match uses registration legal name and related packet names
   - Bank completeness uses account-holder evidence
   - Insurance effectiveness uses the insurance expiry date
   - Registration attachment stays `NEEDS_REVIEW` when the registration number is missing, mismatched, or the registration is expired
2. Packet retrieval searches a wider candidate set and keeps a chunk when cosine ≥ 0.15 or lexical overlap ≥ 0.5. Guidance retrieval remains cosine-only.
3. Packet Q&A requires supplier evidence, withholds unsupported ISO, missing-field, and missing-insurance answers, scopes answers to the asked document type, and uses full sanitized packet text.
4. Injection phrases are redacted from reviewer-facing answers.
5. Evaluation runners set `requireSupplierEvidence` for packet questions.

Not implemented, because the measurements did not justify them:

- Extraction or classification changes
- Prompt-configuration change
- Usability-driven UI change
- OCR latency optimization
- topK reduction solely to raise Precision@K

## 16. Before-and-after comparison

Source: `datasets/phase4-synthetic/evaluation-results/phase4-final/before-after-comparison.json`.

| Area | Before | After | Rerun after improvements |
| --- | --- | --- | --- |
| US-04 classification | 100.00% (47/47) | 100.00% (47/47) from original run | Standalone US-04 rerun not executed |
| US-04 extraction | 100.00% (329/329) | 100.00% (329/329) from original run | Standalone US-04 rerun not executed |
| US-05 precision | 29.09% | 100.00% | Yes |
| US-05 recall | 100.00% | 100.00% | Yes |
| US-05 F1 | 45.07% | 100.00% | Yes |
| US-05 exact status | 51.70% (91/176) | 100.00% (176/176) | Yes |
| US-05 false-positive flags | 78 | 0 | Yes |
| RAG Recall@K | 91.67% (11/12) | 100.00% (12/12) | Yes |
| RAG Precision@K | 18.33% | 20.00% | Yes |
| RAG MRR | 91.67% | 100.00% | Yes |
| Citation accuracy | 44.44% | 100.00% | Yes |
| Faithfulness | 94.44% | 100.00% | Yes |
| Unsupported claim rate | 5.56% | 0.00% | Yes |
| Insufficient-evidence handling | 0.00% (0/6) | 100.00% (6/6) | Yes |
| Acceptable answer match | 27.78% | 100.00% | Yes |
| Prompt selection | A | A | Yes |
| OCR average | 417.54 ms | 418.72 ms | Yes |
| Cost | unavailable | unavailable | Yes |
| Usability | not conducted | not conducted | Compiler not required; no sessions existed |

Software tests after the improvements: unit 97/97, integration 39/39, E2E 1/1, provider 1 passed and 2 skipped.

## 17. Limitations and lessons learned

Limitations:

- All documents are fictional, clean layouts. Results do not generalize to real scans or live registries.
- The LLM was disabled, so prompt-text quality and provider cost were not measured.
- US-04 standalone evaluation was not rerun after the later code changes.
- Precision@K stays near 20% while topK is 5 and most questions have one relevant source.
- Checklist scoring is deterministic and still advisory. A human reviewer remains responsible for the final decision.
- Category E mutations test extraction and consistency. They are not a forgery-detection benchmark.
- Usability testing was not conducted.
- Compose frontend default port 3000 was unavailable locally, so the stack was verified on host port 3001.
- GitHub Actions passed for the evaluation pull request. A later documentation-only commit that records that CI result still needs its own check run.
- Older Phase 2 testing notes in `docs/testing.md` predate OCR/RAG coverage and are historical.

Lessons learned:

- A conservative `NEEDS_REVIEW` fallback can keep binary recall high while destroying precision and exact-status accuracy.
- Retrieval thresholds that work for guidance can hide a labelled packet page; a packet-only lexical fallback recovered that page without changing guidance ranking.
- Faithfulness scoring must inspect the actual answer text. An answer can look cautious and still introduce an unrelated fact.
- Prompt comparison without a live model can only measure retrieval-setting and pipeline effects.
- Empty usability results should stay empty. Protocol materials are not participant findings.

## Reproducibility

```bash
cd backend
npm run eval:us04
npm run eval:us05
npm run eval:rag
npm run eval:performance
npm run eval:prompt-optimization
npm run eval:usability
npm run test:unit
npm run test:integration
npm run test:e2e
npm run test:provider
```

Baseline copies: `datasets/phase4-synthetic/evaluation-results/phase4-baseline/`.

Current after-improvement outputs: `datasets/phase4-synthetic/evaluation-results/{us04,us05,rag,performance,prompt-optimization,usability,phase4-final}/`.
