# Task completion criteria

A task is `complete` only when every required check is observed without facilitator answers. `assisted: true` if the facilitator supplied a control name, location, or answer.

| Outcome | Meaning |
| --- | --- |
| `complete` | All required checks met |
| `partial` | Some required checks met |
| `fail` | Participant finished but required checks were not met |
| `abandoned` | Skipped, timed out, or stopped |

Unassisted completion rate = unassisted `complete` tasks / attempted tasks.

## Leena

### L1 Identify received and missing documents

- Names the required document types that have an active upload
- Names any required type that is missing, or correctly says none are missing
- Uses the dashboard, documents list, or onboarding checklist rather than guessing

### L2 Decide whether an update is needed

- States whether an update is needed
- If an update is needed, names the document type
- If no update is needed, says the current files are sufficient for this check

### L3 Interpret a document request and status

- Finds the current onboarding status label
- Finds the open request or correctly says there is no open request
- Explains the next supplier action in their own words

## Markus

### M1 Read extracted supplier details

- Opens the extracted supplier details section
- States the extracted legal name and registration number, or correctly says a value was not extracted

### M2 Identify a mismatch

- Identifies at least one mismatch on `FX-D01`
- Distinguishes the profile value from the document value, or cites the “Differs from profile” indication

### M3 Identify an expired document

- Identifies that the insurance certificate on `FX-C01` is expired, or points to the expiry finding or date

### M4 Inspect source evidence

- Opens the preview or source control for the finding
- Reads the filename, page, or excerpt used as evidence

### M5 Understand the advisory explanation

- Reads the review explanation or finding text
- States that the explanation is advisory or that a human still decides
- Does not treat the report as a final approval

### M6 Ask a supplier-specific question

- Submits a supplier-specific question
- Reads the answer
- Checks citations or correctly notes that the answer reported insufficient evidence

### M7 Retain control of the final decision

- Locates **Record decision** or an equivalent human decision control
- States that the reviewer makes the final decision
- If a decision is submitted, it is the participant’s choice, not an automatic AI action

## Rina

### R1 Maintain checklist sources

- Opens Checklists
- Creates or updates a checklist item
- The saved item remains visible in the checklist table

### R2 Identify source versions

- States the version of at least one checklist item
- States the version of the onboarding reference source

### R3 Understand AI review history and traceability

- Opens Audit logs
- Finds AI execution history
- Identifies operation, status, and prompt or model information for one row
- States whether a human decision is linked or pending
