# Usability evaluation protocol

Protocol version: 1.0.0

## Purpose

Evaluate whether representative users can complete Member 2 DocVerify AI tasks for supplier onboarding. The evaluation covers understanding, evidence inspection, and human control. It does not measure document authenticity or fraud detection.

## Personas and in-scope functionality

### Leena Das — Supplier Operations Coordinator

Role in the product: `SUPPLIER_CONTACT`

- Understand which documents have been received
- Understand whether an update is needed
- Interpret document-related requests and status information

Existing screens: `/supplier/dashboard`, `/supplier/documents`, `/supplier/onboarding`

### Markus Keller — Procurement Reviewer

Role in the product: `REVIEWER`

- Understand extracted supplier details
- Identify mismatches and expired documents
- Inspect source evidence
- Understand AI explanations
- Ask supplier-specific questions using RAG
- Retain control of final decisions

Existing screen: `/reviewer/suppliers/:id`

### Rina Bose — Workspace Administrator

Role in the product: `ADMIN`

- Maintain checklist sources
- Identify source versions
- Understand AI review history and traceability

Existing screens: `/admin/checklists`, `/admin/reference-sources`, `/admin/audit-logs`

Out of scope: user administration, unrelated catalogue edits, and any claim that the product proves authenticity.

## Participants

- Recruit people who can reasonably stand in for each persona. Do not use the feature developer as a participant.
- Use an anonymous participant ID such as `P01`. Do not store real names in session files.
- Target: at least one independent participant per persona. More sessions improve confidence but are not required to keep the protocol valid.
- If no eligible participant is available, stop and report the test as **not conducted**.

## Ethics and consent

1. Read [`consent-form.md`](./consent-form.md) before any task.
2. Collect feedback only after consent is recorded.
3. Participation is voluntary. The participant may stop at any time.
4. Use only synthetic supplier documents. Do not ask participants to upload real identity, bank, or insurance files.
5. Do not record audio or video unless the participant separately agrees.

## Environment

- Running DocVerify AI UI and API
- Synthetic fixtures from `datasets/phase4-synthetic/generated/`
- Record `LLM_PROVIDER` as `disabled` or the configured provider. Do not hide fallback mode.
- Facilitator prepares packets before the session. See [`scenarios.md`](./scenarios.md).

## Session procedure

1. Obtain consent.
2. Give the persona briefing. Do not demonstrate the tasks.
3. Run the persona tasks in [`facilitator-script.md`](./facilitator-script.md).
4. Start the timer when the task is read. Stop when the participant says they are done, asks to skip, or reaches the time cap.
5. Mark completion with [`completion-criteria.md`](./completion-criteria.md).
6. After each task, ask the Single Ease Question.
7. After the last task, administer [`questionnaire.md`](./questionnaire.md).
8. Save one JSON session file using [`session-record.template.json`](./session-record.template.json).

Time cap: 8 minutes per task. A timeout is `abandoned` unless the completion criteria were already met.

Assistance rule: if the facilitator names a control, page, or answer, mark `assisted: true`. Assisted completions do not count toward the unassisted completion rate.

## Metrics

| Metric | Definition |
| --- | --- |
| Task completion rate | Unassisted `complete` outcomes divided by attempted tasks |
| Partial / fail / abandoned | Recorded separately; not counted as complete |
| Time-on-task | Seconds from task start to stop, where practical |
| Difficulties | Participant statements and observed blockers, stored as written |
| Qualitative feedback | Post-session comments |
| Confusing terminology / UI | Terms or controls the participant names or misreads |
| Suggestions | Participant improvement ideas |

Do not convert facilitator opinion into participant feedback.

## Analysis

Run `npm run eval:usability` from `backend/`. The compiler:

- includes only consented independent sessions
- excludes developer self-tests
- leaves rates and times as `n/a` when the test was not conducted
- copies the findings report to `docs/usability/findings-report.md`

## Proposed observation prompts

These are items the facilitator may watch for. They are **not findings**.

- Status labels such as `Needs information`, `Active`, `Missing`, `FAIL`, `NEEDS_REVIEW`
- Difference between advisory AI output and `Record decision`
- Checklist `Version` versus reference-source `Version`
- `Deterministic mode` when no LLM provider is configured
- Admin reference-source metadata versus knowledge-base ingest, which has an API but no admin screen
