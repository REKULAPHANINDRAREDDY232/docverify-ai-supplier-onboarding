# Performance and cost evaluation summary

Durations are live measurements from the synthetic dataset. Cost is recorded only when a provider response includes an explicit cost field. Catalogue prices are never applied.

## Run metadata

- Generated at: 2026-12-19T17:30:24.854Z
- Dataset version: 1.0.0
- Seed: 20261219
- Documents: 47
- Supplier packets: 16
- Q&A requests: 14
- Hash verification: passed
- OCR enabled: true
- OCR warmup completed: true
- LLM provider: disabled
- Embedding provider: local_deterministic
- Vector store: in_memory
- Timeout: 60000 ms
- P95 minimum sample size: 20

## Latency by operation

| Operation | Samples | Failures | Timeouts | Skipped | Average ms | Median ms | P95 ms | Local avg ms | External avg ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| PDF text extraction | 16 | 0 | 0 | 31 | 5.93 | 0.63 | n/a (n=16) | 5.93 | 0.00 |
| OCR processing | 31 | 0 | 0 | 16 | 418.72 | 408.34 | 445.40 | 418.72 | 0.00 |
| Document classification | 47 | 0 | 0 | 0 | 0.03 | 0.02 | 0.06 | 0.03 | 0.00 |
| Structured field extraction | 47 | 0 | 0 | 0 | 0.08 | 0.04 | 0.15 | 0.08 | 0.00 |
| Embedding generation | 47 | 0 | 0 | 0 | 0.03 | 0.02 | 0.06 | 0.03 | 0.00 |
| RAG retrieval | 14 | 0 | 0 | 0 | 0.06 | 0.05 | n/a (n=14) | 0.06 | 0.00 |
| Verification processing | 16 | 0 | 0 | 0 | 0.25 | 0.17 | n/a (n=16) | 0.25 | 0.00 |
| Q&A response | 14 | 0 | 0 | 0 | 0.16 | 0.12 | n/a (n=14) | 0.16 | 0.00 |
| Total document processing | 47 | 0 | 0 | 0 | 278.43 | 400.70 | 443.28 | 278.43 | 0.00 |
| Total supplier packet processing | 16 | 0 | 0 | 0 | 818.22 | 842.64 | n/a (n=16) | 818.22 | 0.00 |

## Token usage and cost

- Input tokens: unavailable
- Output tokens: unavailable
- Embedding tokens: unavailable
- Token usage note: No provider token usage was returned. Local deterministic processing does not emit provider tokens.
- Provider-reported cost: unavailable (Provider pricing or cost fields were unavailable. Token usage is reported separately when a provider returned it.)
- Cost per document: unavailable (Provider pricing or cost fields were unavailable. Token usage is reported separately when a provider returned it.)
- Cost per supplier packet: unavailable (Provider pricing or cost fields were unavailable. Token usage is reported separately when a provider returned it.)
- Cost per Q&A request: unavailable (Provider pricing or cost fields were unavailable. Token usage is reported separately when a provider returned it.)

## Failures and timeouts

None.

## Metric definitions

- **averageMs**: Arithmetic mean of successful operation durations.
- **medianMs**: Median of successful operation durations. For an even sample count, the mean of the two central values.
- **p95Ms**: Nearest-rank 95th percentile of successful durations. Reported only when at least 20 successful samples are available.
- **localProcessingTime**: Duration spent in in-process work such as PDF parsing, Tesseract OCR, deterministic extraction, local embeddings, in-memory retrieval, and deterministic verification or Q&A.
- **externalApiTime**: Duration spent waiting on an external provider such as an OpenAI-compatible LLM, remote embeddings, or Qdrant.
- **providerReportedCost**: Cost taken only from an explicit provider response field. Pricing is never inferred from token counts.
- **costUnavailable**: If the provider does not report cost, token usage is retained when available and cost is marked unavailable.
- **failuresAndTimeouts**: Failed and timed-out operations are counted separately and excluded from latency averages, medians, and P95.

## Reproducibility

Re-run `npm run eval:performance` from `backend/` against the same generated dataset and pipeline settings. Latency varies with machine load and OCR runtime. Cost remains unavailable unless a provider response includes an explicit cost field.

