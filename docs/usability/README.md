# Usability evaluation — Member 2

This folder contains the reproducible usability protocol for DocVerify AI supplier onboarding.

| File | Purpose |
| --- | --- |
| [`protocol.md`](./protocol.md) | Method, participants, environment, consent, metrics |
| [`consent-form.md`](./consent-form.md) | Consent script and form |
| [`scenarios.md`](./scenarios.md) | Persona scenarios and facilitator setup |
| [`facilitator-script.md`](./facilitator-script.md) | Session script for real participants |
| [`completion-criteria.md`](./completion-criteria.md) | Observable task success rules |
| [`questionnaire.md`](./questionnaire.md) | Structured questionnaire |
| [`session-record.template.json`](./session-record.template.json) | Blank session record |
| [`findings-report.md`](./findings-report.md) | Honest results report |

Personas:

1. Leena Das — Supplier Operations Coordinator
2. Markus Keller — Procurement Reviewer
3. Rina Bose — Workspace Administrator

The protocol evaluates only existing Member 2 screens. It does not invent interview results.

## Run the results compiler

```bash
cd backend
npm run eval:usability
```

If `datasets/phase4-synthetic/usability/sessions/` contains no consented independent sessions, the compiler reports the test as **not conducted**.
