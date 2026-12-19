# Phase 4 Synthetic Evaluation Dataset

This dataset supports repeatable evaluation of Member 2 DocVerify AI stories:

- US-04 extract supplier details
- US-05 check packets against onboarding requirements
- US-06 review evidence-linked findings
- US-08 onboarding rules and sources
- US-09 AI review history
- US-10 supplier packet Q&A

Every supplier, registration number, bank identifier, policy number, insurer, and contact is **fictional**. Files are evaluation fixtures only.

This dataset does **not** contain real personal or financial information. Controlled mutations in category E are synthetic test cases. They must not be used to claim that DocVerify AI detects real-world forgery or proves document authenticity.

## Dataset structure

```text
datasets/phase4-synthetic/
  README.md
  generate.py
  requirements.txt
  generated/
    index.json
    manifest.json
    inputs/                  # AI / application input files only
      A-valid/SCN-A01/
      B-invalid/SCN-B01/
      ...
    ground-truth/            # labels stored separately from inputs
      A-valid/SCN-A01.json
      B-invalid/SCN-B01.json
      ...
```

`inputs/` contains only PDF, PNG, and JPEG documents. Ground-truth JSON, expected answers, and mutation notes live under `ground-truth/`.

## Generate the dataset

```bash
python3 -m pip install -r datasets/phase4-synthetic/requirements.txt
python3 datasets/phase4-synthetic/generate.py
```

Default seed: `20261219`  
Default output: `datasets/phase4-synthetic/generated/`

Custom run:

```bash
python3 datasets/phase4-synthetic/generate.py --seed 20261219 --out datasets/phase4-synthetic/generated
```

Reproducibility check:

```bash
python3 datasets/phase4-synthetic/generate.py --verify
```

`--verify` generates the dataset twice and compares SHA-256 hashes. The same seed must produce identical files.

## Synthetic document generation

The generator creates documents in the formats already accepted by DocVerify AI:

| Format | MIME type | Typical use in this dataset |
| --- | --- | --- |
| PDF | `application/pdf` | Multi-page digital business registration certificates |
| PNG | `image/png` | Bank confirmation letters for OCR evaluation |
| JPEG | `image/jpeg` | Insurance certificates for OCR evaluation |

Digital PDFs contain extractable text streams. PNG and JPEG files render the same labelled lines onto a white page so OCR can be evaluated.

Each document is marked `SYNTHETIC TEST DOCUMENT`. Bank identifiers use values such as `SYN-ACCT-ABC-1001`, not real account numbers or IBANs.

Evaluation reference date: `2026-12-19`.

## Ground-truth labels

Each `ground-truth/<category>/<scenario>.json` file includes:

- fictional supplier profile
- expected document classification
- expected extracted fields and statuses (`EXTRACTED`, `MISSING`, `UNREADABLE`, `AMBIGUOUS`)
- expected verification results keyed to current deterministic rule IDs
- expected checklist references and statuses
- expected source citations with document ID, page, and excerpt
- expected Q&A answers or acceptable answer criteria
- mutation metadata for category E

`generated/index.json` lists every scenario. `generated/manifest.json` stores file hashes for reuse checks.

Ground truth is the intended evaluation label. Current application behaviour may differ, especially when:

- `LLM_PROVIDER=disabled`
- OCR confidence is low
- checklist evaluation falls back to `NEEDS_REVIEW` for uploaded documents

Phase 4 scoring should compare system output with these labels and record the differences. Do not rewrite labels to match a failing run.

## Test scenarios

### A. Valid documents

| Scenario | Coverage |
| --- | --- |
| `SCN-A01` | Valid registration PDF, valid bank PNG, valid insurance JPEG |

### B. Invalid documents

| Scenario | Coverage |
| --- | --- |
| `SCN-B01` | Missing company name |
| `SCN-B02` | Missing registration number |
| `SCN-B03` | Invalid date format (`2026-99-99`) |
| `SCN-B04` | Missing required information and missing insurance certificate |

### C. Expired documents

| Scenario | Coverage |
| --- | --- |
| `SCN-C01` | Expired insurance certificate |
| `SCN-C02` | Expired registration-related document |
| `SCN-C03` | Otherwise valid insurance certificate with an expired validity date |

### D. Inconsistent documents

| Scenario | Coverage |
| --- | --- |
| `SCN-D01` | Different company names across documents |
| `SCN-D02` | Different registration numbers |
| `SCN-D03` | Bank account holder name mismatch |
| `SCN-D04` | Conflicting dates |

### E. Simulated manipulated documents

These are controlled mutations of the valid packet:

| Scenario | Coverage |
| --- | --- |
| `SCN-E01` | Altered synthetic company name |
| `SCN-E02` | Changed synthetic date |
| `SCN-E03` | Modified synthetic registration number |
| `SCN-E04` | Conflicting synthetic text |

## US-04 evaluation

Run the classification and field-extraction evaluation from the backend:

```bash
cd backend
npm run eval:us04
```

The runner reads `generated/inputs` and `generated/ground-truth`, executes the live parse/classify/extract pipeline, and writes machine-readable JSON/CSV plus a readable summary under `evaluation-results/us04/`. Scores are calculated from system output and ground-truth labels. They are not hardcoded.

Metric unit tests:

```bash
cd backend
npm run test:unit -- --testPathPatterns=us04EvaluationMetrics
```

## US-05 evaluation

Run the supplier verification evaluation from the backend:

```bash
cd backend
npm run eval:us05
```

The runner extracts each synthetic packet, executes the live verification engine, and compares deterministic findings and checklist results with `expectedVerificationResults` and `expectedChecklistReferences`. Results are written under `evaluation-results/us05/`. LLM-assisted checklist interpretation is evaluated only when `--llm` is passed and an LLM provider is configured. Simulated alterations remain test scenarios and are not treated as proof of general fraud detection.

```bash
cd backend
npm run test:unit -- --testPathPatterns=us05EvaluationMetrics
```

## RAG evaluation

```bash
cd backend
npm run eval:rag
```

This scores approved guidance retrieval and supplier-packet retrieval separately, then checks whether answers are supported by retrieved chunks and cited excerpts. Labels live in `rag-eval/`. Results are written to `evaluation-results/rag/`. Re-run `npm run eval:rag` to reproduce the default evaluation.

## Performance and cost evaluation

```bash
cd backend
npm run eval:performance
```

This times PDF extraction, OCR, classification, field extraction, embeddings, retrieval, verification, and Q&A on the same synthetic dataset. Average, median, and P95 latency are reported from live measurements. Cost is recorded only when a provider response includes an explicit cost field; otherwise token usage is reported when available and cost is marked unavailable. Results are written to `evaluation-results/performance/`.

## How to use the dataset

1. Create or select a fictional supplier matching `fictionalSupplierProfile`.
2. Upload only the files from `generated/inputs/<category>/<scenario>/`.
3. Run extraction, verification, review report, and Q&A.
4. Compare results with the matching ground-truth JSON.
5. Keep human reviewer decisions separate from AI suggestions.

Q&A labels use:

- `expectedStatus`: `answered` or `insufficient_evidence`
- `acceptableAnswerContains`: strings or criteria a grounded answer should include
- `expectedCitations`: document/page evidence

Insufficient-evidence questions must not receive invented facts.

## Known limitations

- Documents are clean synthetic layouts, not scans of real certificates.
- OCR results for PNG/JPEG depend on image rendering and Tesseract quality.
- The current deterministic date rule checks whether an expiry date is before the reference date. It does not independently fail a packet solely because the effective date is after the expiry date; `SCN-D04` still labels that conflict for evaluation.
- Checklist gold statuses describe intended review outcomes. With the LLM disabled, checklist items are scored from deterministic extracted evidence and still require a human reviewer decision.
- Category E mutations are visible text edits for extraction and consistency testing. They are not a forgery-detection benchmark.
- The dataset does not include real registry, bank, or insurer integrations.
- Font rendering can differ across machines if Arial/DejaVu is unavailable; hashes should be compared on the same generator environment used to create the baseline.
