# RAG evaluation dataset

This labelled set supports DocVerify AI retrieval and answer-grounding evaluation for:

- US-08 approved onboarding rules and sources
- US-10 supplier packet questions
- US-06 evidence-linked review findings

It uses the Phase 4 synthetic supplier packets in `../generated/` plus approved checklist guidance fixtures. All suppliers and identifiers are fictional.

Question types:

1. Company names
2. Registration numbers
3. Document expiry
4. Missing documents
5. Checklist requirements
6. Conflicting supplier details
7. Insufficient supporting evidence
8. Misleading assumptions

The dataset also includes supplier-isolation, missing-context, unapproved/inactive/other-workspace guidance distractors, and prompt-injection cases. Prompt-injection text is an evaluation fixture. It is not evidence of general attack resistance beyond the recorded checks.

Retrieval is scored in two separate contexts:

- A. Approved onboarding checklist and guidance sources only
- B. Selected supplier packet documents only

Answer grounding is scored against retrieved chunks and cited excerpts. Model self-reported confidence is not used.

Run:

```bash
cd backend
npm run eval:rag
```

Re-run the same command to reproduce the default LLM-disabled, in-memory, local-deterministic evaluation.
