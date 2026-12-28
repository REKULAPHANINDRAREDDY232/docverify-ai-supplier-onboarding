# Prompt optimization experiment

This experiment compares three versioned prompt configurations on the same synthetic cases. Scores are measured from live outputs. Hidden chain-of-thought is not requested. Model confidence is not used as faithfulness evidence. Results do not claim document authenticity or fraud detection.

- Generated at: 2026-12-19T17:30:07.981Z
- Dataset version: 1.0.0
- Seed: 20261219
- LLM provider: disabled
- Model: deterministic fallback (LLM disabled)
- Model configuration held constant: yes
- Same synthetic test cases: yes
- Limitation: LLM provider was disabled, so prompt text differences were not executed. Retrieval settings still followed each configuration. Scores below are measured live pipeline outputs, not invented prompt effects.

## Comparison table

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

## Configuration differences

| Setting | A | B | C |
| --- | --- | --- | --- |
| Prompt version | 1.0.0 | 1.1.0 | 1.2.0 |
| Few-shot examples | none | synthetic examples | none |
| Output validation | baseline_schema | unchanged_schema | strict_evidence_schema |
| Chunk size / overlap | 800/120 | 800/120 | 500/80 |
| Retrieval top-K | 5 | 5 | 8 |
| Checklist top-K | 3 | 3 | 5 |
| Executed model | deterministic fallback (LLM disabled) | deterministic fallback (LLM disabled) | deterministic fallback (LLM disabled) |
| Intended model configuration | gpt-4o-mini; temperature 0 except evidence explanation 0.1 | gpt-4o-mini; temperature 0 except evidence explanation 0.1 | gpt-4o-mini; temperature 0 except evidence explanation 0.1 |
| Same synthetic test cases | yes | yes | yes |

## Strengths and weaknesses

### Configuration A

Strengths:
- extractionAccuracy matched the other configurations at 100.00%, so this metric did not distinguish the configuration.
- classificationAccuracy matched the other configurations at 100.00%, so this metric did not distinguish the configuration.
- verificationF1 matched the other configurations at 100.00%, so this metric did not distinguish the configuration.
- retrievalRecallAtK matched the other configurations at 100.00%, so this metric did not distinguish the configuration.
- faithfulness matched the other configurations at 100.00%, so this metric did not distinguish the configuration.
- Baseline remains the live default prompt set: zero-shot instructions, the existing structured schema, and current retrieval settings.

Weaknesses:
- Provider cost was unavailable for this configuration.
- LLM prompt text was not invoked because the provider was disabled; extraction and classification used the live deterministic pipeline.

### Configuration B

Strengths:
- extractionAccuracy matched the other configurations at 100.00%, so this metric did not distinguish the configuration.
- classificationAccuracy matched the other configurations at 100.00%, so this metric did not distinguish the configuration.
- verificationF1 matched the other configurations at 100.00%, so this metric did not distinguish the configuration.
- retrievalRecallAtK matched the other configurations at 100.00%, so this metric did not distinguish the configuration.
- faithfulness matched the other configurations at 100.00%, so this metric did not distinguish the configuration.
- Processing time was lowest at 13064 ms.
- Few-shot examples are preserved as separately versioned prompts and keep the baseline output schema and retrieval settings.

Weaknesses:
- Provider cost was unavailable for this configuration.
- LLM prompt text was not invoked because the provider was disabled; extraction and classification used the live deterministic pipeline.
- Few-shot examples increase prompt length and can only change extraction, classification, verification, or Q&A outputs when the LLM is invoked.

### Configuration C

Strengths:
- extractionAccuracy matched the other configurations at 100.00%, so this metric did not distinguish the configuration.
- classificationAccuracy matched the other configurations at 100.00%, so this metric did not distinguish the configuration.
- verificationF1 matched the other configurations at 100.00%, so this metric did not distinguish the configuration.
- retrievalRecallAtK matched the other configurations at 100.00%, so this metric did not distinguish the configuration.
- faithfulness matched the other configurations at 100.00%, so this metric did not distinguish the configuration.
- Optimized prompts add explicit evidence requirements, missing-information handling, and stricter output validation.

Weaknesses:
- Processing time was highest at 13182 ms.
- Provider cost was unavailable for this configuration.
- LLM prompt text was not invoked because the provider was disabled; extraction and classification used the live deterministic pipeline.
- Tuned retrieval (chunk size 500, top-K 8) did not change measured Recall@K on this dataset.

## Selected configuration

Selected: A (Baseline). Baseline scored 100.00% on the measured primary metrics.
Primary metric scores tied. A processing-time difference was used only when it was at least 5%; otherwise the earlier baseline configuration was retained.

Re-run `npm run eval:prompt-optimization` from `backend/` against the same synthetic dataset. Scores are measured from live outputs and are not hardcoded.
