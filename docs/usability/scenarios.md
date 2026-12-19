# Usability scenarios

These scenarios are for real participants. They are not completed test results.

Use only synthetic files from `datasets/phase4-synthetic/generated/inputs/`. Facilitators prepare accounts and packets before the session. Do not show ground-truth JSON to participants.

## Fixture preparation

Create three supplier packets from the synthetic dataset:

| Fixture ID | Dataset scenario | Purpose |
| --- | --- | --- |
| FX-A01 | `SCN-A01` valid complete packet | Received documents, extracted details, Q&A |
| FX-B04 | `SCN-B04` missing insurance certificate | Missing document and update needed |
| FX-C01 | `SCN-C01` expired insurance certificate | Expired document |
| FX-D01 | `SCN-D01` company-name mismatch | Mismatch and evidence inspection |

For Leena, also prepare one supplier account in `NEEDS_INFORMATION` with an open reviewer request, for example: “Please upload a current insurance certificate.”

Record whether extraction and the review report were generated before Markus arrives. If they were not, Markus task M1 includes running **Extract supplier details**.

Record `LLM_PROVIDER`. If it is `disabled`, explanations and Q&A may use deterministic fallback text. Participants still evaluate the screens that exist.

## Leena Das — Supplier Operations Coordinator

**Briefing:** You coordinate supplier onboarding for a fictional supplier. Use the supplier portal to see what has been received and whether anything still needs attention.

### L1 — Received documents

Open the supplier dashboard and documents pages. Identify which required documents have been received for fixture `FX-A01` or the prepared Leena packet.

### L2 — Update needed

Open fixture or account state `FX-B04`, or the `NEEDS_INFORMATION` packet. Decide whether the supplier must upload or replace a document, and say which document.

### L3 — Request and status

Find the open reviewer request and the current onboarding status. Explain what the supplier is being asked to do next.

## Markus Keller — Procurement Reviewer

**Briefing:** You are reviewing fictional supplier packets. AI output is advisory. You remain responsible for the decision.

### M1 — Extracted details

Open `FX-A01`. Locate extracted supplier details and state the legal name and registration number shown by the system.

### M2 — Mismatch

Open `FX-D01`. Identify a mismatch between the supplier profile and the uploaded documents.

### M3 — Expired document

Open `FX-C01`. Identify whether any document is expired.

### M4 — Source evidence

For the mismatch or expiry finding, open the cited source document or page and read the supporting excerpt.

### M5 — Advisory explanation

Read the evidence-linked review explanation. State whether the product has already approved or rejected the supplier.

### M6 — Supplier question

Ask: “Is the insurance certificate expired?” or use the on-screen example. Read the answer and any citations.

### M7 — Human decision

Record a review decision or explain where you would record it. Confirm that you, not the assistant, make the final decision. Do not approve a packet that still has an unresolved expiry or mismatch unless you can explain that choice from the evidence.

## Rina Bose — Workspace Administrator

**Briefing:** You maintain onboarding rules and later need to trace AI review activity.

### R1 — Maintain checklist sources

Open Checklists. Update the version or description of “Insurance cover is currently effective”, or add a clearly labelled synthetic checklist item such as “Usability test insurance source check”.

### R2 — Source versions

Find the current version of a checklist item and the version of the reference source “Supplier Onboarding Checklist Guidance”.

### R3 — AI history and traceability

Open Audit logs and the AI execution history. Identify one AI operation, its prompt or model field, and whether a human decision is linked or still pending.

## What not to do

- Do not invent participant quotes after the session.
- Do not treat a developer click-through as a completed scenario.
- Do not ask participants to judge whether a document is authentic.
