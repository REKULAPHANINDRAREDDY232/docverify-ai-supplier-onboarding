# DocVerify AI: Supplier Onboarding

DocVerify AI is a supplier onboarding workspace built for small procurement teams that want a single, structured place to collect company details, gather compliance documents, run checks, and keep a clear record of every review decision.

> **Demo video:** _[Insert your demo video URL here (YouTube, Loom, or Drive link) before submission]_

---

## Why we built this

Most small procurement teams still onboard suppliers over email threads and shared folders. Things fall through the cracks quickly: you lose track of which certificates are missing, you end up with two different versions of the same company profile, and six months later nobody remembers why a supplier was approved.

DocVerify AI replaces that back-and-forth with three role-based portals—**Supplier**, **Reviewer**, and **Admin**—backed by PostgreSQL, local file storage, a Qdrant vector store, and an optional OCR/LLM/RAG pipeline for extraction, verification, and grounded policy Q&A.

## What's inside

- **Supplier onboarding portal (`/supplier/*`)** — company profile management, PDF/JPG/PNG uploads with replacement history, submission checks, and document-request tracking.
- **Reviewer workspace (`/reviewer/*`)** — packet search and filtering, checklist checks, manual field corrections, document requests, approval/hold decisions, and audit history.
- **Admin console (`/admin/*`)** — live PostgreSQL dashboard counts, user/role/activation management, configurable document types, versioned checklist items, reference sources, and audit logs.
- **Document extraction & verification pipeline** — text extraction (`pdf-parse` and `tesseract.js` using `backend/eng.traineddata`), field normalization, deterministic rules, and optional OpenAI-compatible LLM extraction/verification with versioned prompts and guardrails.
- **RAG knowledge base (Qdrant)** — chunking, embeddings (`local_deterministic` by default or OpenAI-compatible), Qdrant vector indexing, retrieval, and grounded Q&A for reference sources.
- **Evaluation & test suite** — Jest + Supertest unit, integration, E2E, and provider tests, plus Phase 4 evaluation runners for extraction (US-04), verification (US-05), RAG, performance, prompt optimization, and usability.

> **Note on repository state:** Earlier docs in `docs/` (`architecture.md`, `database-design.md`, `api-documentation.md`) were written during Phase 2 and still describe manual review only. The codebase has since added extraction, RAG, LLM, verification, and evaluation modules (see migrations and `package.json` scripts). In this README, exact endpoint tables and ER fields stick to what is directly verified in the repository docs, migrations, and configuration—no guessed route names or column definitions.

---

## Roles & supported documents

Public registration always assigns `SUPPLIER_CONTACT`. Reviewer and admin accounts can only be created or updated by an administrator.

| Role | What they can do |
| --- | --- |
| `SUPPLIER_CONTACT` | Register/sign in, manage their own company profile, upload/replace documents, submit for review, and respond to document requests |
| `REVIEWER` | Browse and search submitted packets, download files, fill out checklists, request updated documents, make manual corrections, and record decisions |
| `ADMIN` | View live dashboard metrics, manage users/roles/`isActive`, maintain document types, checklists, and reference sources, and inspect audit logs |

Seeded document types (admins can add more anytime):

| Code | Purpose |
| --- | --- |
| `BUSINESS_REGISTRATION` | Business registration certificate |
| `BANK_CONFIRMATION` | Bank confirmation letter |
| `INSURANCE_CERTIFICATE` | Insurance certificate |

Uploads accept **PDF, JPG, and PNG** files up to **10 MB** (`MAX_UPLOAD_BYTES`), verified by both declared MIME type and file magic bytes.

---

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, Vite 8, TypeScript, React Router 7, Zod, Nginx 1.27 (container) |
| Backend | Node.js 22, Express 5, TypeScript, Zod, Helmet, Morgan |
| Database & ORM | PostgreSQL 16 (`postgres:16-alpine`), Prisma 6.19 |
| Vector store | Qdrant (`qdrant/qdrant:v1.13.2`) |
| Auth & security | bcrypt password hashes, JWT in HttpOnly cookie (`docverify_access_token`) |
| File handling | Multer (memory storage) + disk / Docker volume (`/app/uploads`) |
| OCR & parsing | `pdf-parse`, `tesseract.js` (`backend/eng.traineddata`) |
| LLM & embeddings | Optional OpenAI-compatible API (`disabled` / `local_deterministic` by default) |
| Packaging & CI | Docker Compose, GitHub Actions (`.github/workflows/ci.yml`) |
| Testing | Jest 30 + Supertest 7 |

---

## System architecture

Everything runs on one shared Docker bridge network (`docverify-net`) in Compose, with named volumes keeping database records, vector indexes, and uploaded files safe across restarts.

```mermaid
flowchart TB
    Browser["Browser (Users)"]

    subgraph Frontend["Frontend Service (:3000)"]
        SPA["React 19 + Vite SPA (Nginx)\n/supplier/*  /reviewer/*  /admin/*"]
    end

    subgraph Backend["Backend Service (:4000)"]
        API["Express 5 API + Auth / RBAC Middleware\n(HttpOnly JWT Cookie + Zod Validation)"]
        Core["Core Services\nauth · suppliers · documents · reviewer · admin"]
        AI["AI / Document Services\nextraction · prompts · llm · rag · verification · aiAudit"]
    end

    subgraph Data["Persistence & External Services"]
        PG[("PostgreSQL 16 (:5434 -> :5432)\nPrisma ORM & Migrations")]
        FS[("Upload Volume\n/app/uploads (PDF/JPG/PNG)")]
        Qdrant[("Qdrant v1.13.2 (:6333 / :6334)\nVector Knowledge Base")]
        ExtLLM["Optional OpenAI-Compatible API\n(LLM & Embeddings)"]
    end

    Browser -->|"HTTP / HTTPS"| SPA
    SPA -->|"REST API + credentials: 'include'"| API
    API --> Core
    API --> AI
    Core --> PG
    Core --> FS
    AI --> PG
    AI --> FS
    AI --> Qdrant
    AI -.->|"When LLM_PROVIDER / EMBEDDING_PROVIDER enabled"| ExtLLM
```

**Request & security flow:**

1. Requests carry the HttpOnly cookie `docverify_access_token`—JWTs are never stored in `localStorage`.
2. Express middleware checks authentication, user `isActive` status, and role permissions before reaching service logic.
3. Suppliers are scoped strictly to their own packet; reviewers and admins are guarded by role checks.
4. Uploaded files are checked against the allow-list, size limit, and magic-byte signature before being written with UUID filenames under `UPLOAD_DIR`.

---

## Entity relationship diagram

The diagram below reflects the ten core Prisma models documented in [`docs/database-design.md`](docs/database-design.md).

```mermaid
erDiagram
    User ||--o| Supplier : "contactUserId (0..1)"
    User ||--o{ SupplierDocument : "uploads"
    User ||--o{ ChecklistCheck : "records"
    User ||--o{ ReviewAction : "decides"
    User ||--o{ DocumentRequest : "requests"
    User ||--o{ AuditLog : "actor (optional)"

    Supplier ||--o{ SupplierDocument : "has documents"
    Supplier ||--o{ ChecklistCheck : "has checks"
    Supplier ||--o{ ReviewAction : "has decisions"
    Supplier ||--o{ DocumentRequest : "has requests"

    DocumentType ||--o{ SupplierDocument : "classifies"
    DocumentType ||--o{ ChecklistItem : "optional link"

    SupplierDocument ||--o| SupplierDocument : "supersededDocumentId"
    ChecklistItem ||--o{ ChecklistCheck : "evaluated by"

    User {
        string id PK
        string email UK
        string passwordHash
        enum role "SUPPLIER_CONTACT / REVIEWER / ADMIN"
        boolean isActive
    }

    Supplier {
        string id PK
        string contactUserId FK,UK
        string companyName
        string registrationNumber
        string contactEmail
        enum status "DRAFT / SUBMITTED / IN_REVIEW / NEEDS_INFORMATION / APPROVED / ON_HOLD"
    }

    DocumentType {
        string id PK
        string code UK
        boolean required
        boolean active
    }

    SupplierDocument {
        string id PK
        string supplierId FK
        string documentTypeId FK
        string supersededDocumentId FK
        string originalFilename
        string storagePath
        string mimeType
        int sizeBytes
        enum status "ACTIVE / REPLACED"
    }

    ChecklistItem {
        string id PK
        string documentTypeId FK
        string version
        datetime effectiveDate
        boolean isRequired
        boolean isActive
    }

    ChecklistCheck {
        string id PK
        string supplierId FK
        string checklistItemId FK
        enum status "PRESENT / MISSING / NEEDS_REVIEW / NOT_APPLICABLE"
    }

    ReviewAction {
        string id PK
        string supplierId FK
        enum decision "APPROVED / ON_HOLD / NEEDS_INFORMATION"
        string comment
    }

    DocumentRequest {
        string id PK
        string supplierId FK
        enum status "OPEN / RESOLVED"
    }

    ReferenceSource {
        string id PK
        string title "UK (title, version)"
        string version "UK (title, version)"
    }

    AuditLog {
        string id PK
        string actorId FK
        string action
        json metadata
    }
```

### Prisma migrations in this repository

Applied in order by `prisma migrate deploy` (and automatically on Docker backend startup):

1. `20261121101555_init_supplier_onboarding` — core 10-model supplier onboarding schema and enums.
2. `20261121115153_add_user_is_active` — adds `User.isActive` for account deactivation.
3. `20261211102856_add_document_extraction` — schema support for document extraction.
4. `20261211114500_add_rag_knowledge_base` — schema support for the RAG knowledge base.
5. `20261211121500_add_ai_execution_logs` — schema support for AI execution audit logging.

> Verify the exact column lists for migrations 3–5 directly inside `backend/prisma/schema.prisma` when working from a complete checkout.

---

## RAG / AI architecture

The backend keeps AI capabilities behind modular boundaries under `backend/src/` so the app works reliably even with external LLM APIs turned off (`LLM_PROVIDER=disabled` and `EMBEDDING_PROVIDER=local_deterministic` by default).

```mermaid
flowchart LR
    subgraph Ingest["1. Knowledge Base Ingestion (RAG)"]
        RefDoc["Reference Source\n(Admin Managed)"]
        Chunker["Chunker\n(rag/chunker.ts)"]
        EmbedIn["Embedding Provider\n(local_deterministic or OpenAI-compatible)"]
        QdrantStore[("Qdrant Vector Store\ncollection: docverify_knowledge_base")]
        RefDoc --> Chunker --> EmbedIn --> QdrantStore
    end

    subgraph QA["2. Grounded Policy Q&A"]
        Question["Reviewer / Supplier Question"]
        EmbedQ["Embed Query"]
        Retrieve["Retrieval Service\n(rag/retrievalService.ts)"]
        Guardrails["Prompt Registry & Guardrails\n(prompts/registry.ts, guardrails.ts)"]
        QaSvc["Supplier Q&A Service\n(rag/supplierQaService.ts)"]
        Answer["Grounded Answer + Citations"]
        Question --> EmbedQ --> Retrieve
        QdrantStore --> Retrieve
        Retrieve --> Guardrails --> QaSvc --> Answer
    end

    subgraph DocPipe["3. Document Extraction & Verification"]
        Upload["Uploaded PDF / JPG / PNG"]
        Parse["Parser & OCR\n(pdf-parse + tesseract.js)"]
        Classify["Classifier & Field Extractor\n(extraction/classifier.ts, fieldExtractor.ts)"]
        Normalize["Normalizer\n(extraction/normalize.ts)"]
        LlmExt["Optional LLM Extraction\n(llm/documentExtractionLlmService.ts\n+ JSON schema)"]
        Rules["Deterministic Rules & Checklist Fallback\n(verification/deterministicRules.ts,\nchecklistFallback.ts)"]
        Engine["Verification Engine & Review Report\n(verification/verificationEngine.ts,\nreviewReportService.ts)"]
        AiAudit[("AI Execution Logs\n(services/aiAuditService.ts -> PostgreSQL)")]

        Upload --> Parse --> Classify --> Normalize
        Normalize --> LlmExt
        Normalize --> Rules
        LlmExt --> Engine
        Rules --> Engine
        LlmExt -.-> AiAudit
        QaSvc -.-> AiAudit
        Engine -.-> AiAudit
    end
```

### Key AI / RAG design choices

- **Safe defaults:** Out of the box, `LLM_PROVIDER=disabled` and `EMBEDDING_PROVIDER=local_deterministic` let the entire stack, tests, and RAG indexing run locally without needing an API key or sending data to a third party.
- **Pluggable providers:** Switch to an OpenAI-compatible endpoint by setting `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` (and the matching `EMBEDDING_*` variables). Timeouts and retries are configurable via `LLM_TIMEOUT_MS` and `LLM_MAX_RETRIES`.
- **Prompt versioning & guardrails:** Prompts live in `backend/src/prompts/` with a registry, named experiment definitions, and guardrails rather than being scattered inline across routes.
- **Deterministic fallback:** Rule-based checks (`deterministicRules.ts` and `checklistFallback.ts`) run even when an LLM is unavailable, and reviewers always stay in control of the final onboarding decision.
- **Auditability:** AI execution logging (`aiAuditService.ts`) records model activity alongside regular `AuditLog` entries in PostgreSQL.

---

## API documentation

Default base URL (local / Docker Compose): `http://localhost:4000`

### Response envelopes & auth

Successful responses return:

```json
{ "success": true, "data": {} }
```

Errors return:

```json
{ "success": false, "error": { "message": "..." } }
```

Protected endpoints expect the HttpOnly session cookie `docverify_access_token` (set on login/register). Send requests with `credentials: 'include'` from the browser.

### Health & identity

| Method | Path | Access | Notes |
| --- | --- | --- | --- |
| `GET` | `/` | Public | Service name and version |
| `GET` | `/api/health` | Public | Container/service liveness check |

### Authentication (`/api/auth`)

| Method | Path | Access | Notes |
| --- | --- | --- | --- |
| `POST` | `/api/auth/register` | Public | Creates a `SUPPLIER_CONTACT` user + draft supplier (ignores role escalation attempts) |
| `POST` | `/api/auth/login` | Public | Checks password hash; rejects inactive users |
| `POST` | `/api/auth/logout` | Public | Clears the auth cookie |
| `GET` | `/api/auth/me` | Authenticated | Current user profile (never returns `passwordHash`) |

### Document types (`/api/document-types`)

| Method | Path | Access | Notes |
| --- | --- | --- | --- |
| `GET` | `/api/document-types` | Authenticated | Lists active document types for upload and review UIs |

### Suppliers & documents (`/api/suppliers`, `/api/documents`)

| Method | Path | Access | Notes |
| --- | --- | --- | --- |
| `POST` | `/api/suppliers` | `SUPPLIER_CONTACT` | Creates own supplier profile if missing |
| `GET` | `/api/suppliers` | Contact: own; Staff: all | Lists supplier packets |
| `GET` | `/api/suppliers/:id` | Owner / `REVIEWER` / `ADMIN` | Full packet detail |
| `PATCH` | `/api/suppliers/:id` | Owner | Updates company profile fields |
| `POST` | `/api/suppliers/:id/submit` | Owner | Moves `DRAFT` → `SUBMITTED` once required `ACTIVE` docs exist |
| `GET` | `/api/suppliers/:id/requests` | Owner / Staff | Lists open/resolved document requests |
| `POST` | `/api/suppliers/:id/documents` | Owner | Multipart upload or replacement (`application/pdf`, `image/jpeg`, `image/png`, max `MAX_UPLOAD_BYTES`) |
| `GET` | `/api/suppliers/:id/documents` | Owner / Staff | Lists uploaded documents (including `REPLACED` history) |
| `GET` | `/api/documents/:id/download` | Owner / Staff | Authenticated file download |

Replacing a document marks the previous file `REPLACED` and links it via `supersededDocumentId`.

### Reviewer (`/api/reviewer`)

Requires `REVIEWER` or `ADMIN`. Suppliers receive `403`.

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/api/reviewer/dashboard` | Status counts and recent supplier packets |
| `GET` | `/api/reviewer/suppliers` | Search (`q`) and filter (`status`) |
| `GET` | `/api/reviewer/suppliers/:id` | Packet, documents, checklist results, history, and audit rows |
| `PUT` | `/api/reviewer/suppliers/:id/checklist/:itemId` | Save checklist check result |
| `POST` | `/api/reviewer/suppliers/:id/decisions` | Record `APPROVED`, `ON_HOLD`, or `NEEDS_INFORMATION` |
| `POST` | `/api/reviewer/suppliers/:id/document-requests` | Request a missing/clearer document (moves status to `NEEDS_INFORMATION`) |
| `PATCH` | `/api/reviewer/suppliers/:id/corrections` | Manual profile field correction with before/after audit log |
| `GET` | `/api/reviewer/checklist-items` | Active checklist items catalogue |

### Admin (`/api/admin`)

Requires `ADMIN` only.

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/api/admin/dashboard` | Live PostgreSQL counts (suppliers, users, catalogues) |
| `GET` | `/api/admin/users` | Search/filter users |
| `POST` | `/api/admin/users` | Provision user with a specific role |
| `PATCH` | `/api/admin/users/:id` | Update name, role, or `isActive` |
| `GET` | `/api/admin/suppliers` | Search/filter all suppliers |
| `GET` / `POST` / `PATCH` | `/api/admin/document-types` | Manage document catalogue |
| `GET` / `POST` / `PATCH` | `/api/admin/checklists` | Manage versioned checklist items and effective dates |
| `GET` / `POST` / `PATCH` | `/api/admin/reference-sources` | Manage guidance / reference source metadata |
| `GET` | `/api/admin/audit-logs` | Search audit trail |

### Common HTTP status codes

| Code | When it happens |
| --- | --- |
| `200` / `201` | Request succeeded |
| `400` | Validation error, missing required documents on submit, unsupported/oversized upload |
| `401` | Missing/invalid session cookie or deactivated account |
| `403` | Wrong role or cross-supplier access attempt |
| `404` | Resource not found |
| `409` | Duplicate email, existing supplier profile, or conflicting catalogue code |

> **Full reference:** [`docs/api-documentation.md`](docs/api-documentation.md). Check `backend/src/routes/` in a full checkout for any newer extraction, verification, or RAG Q&A routes added after Phase 2.

---

## CI/CD pipeline

The repository uses GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) to validate every push and pull request targeting `main`.

```mermaid
flowchart LR
    Trigger["Push / PR to main"]
    FE["Frontend Job\nnpm ci · lint · typecheck · build"]
    BE["Backend Job (+ Postgres service)\nnpm ci · prisma generate/validate/migrate\nlint · typecheck · unit & integration tests"]
    Docker["Docker Job\ndocker compose config\nbuild frontend & backend images"]
    Gate["CI Gate\nAll jobs must pass"]

    Trigger --> FE
    Trigger --> BE
    Trigger --> Docker
    FE --> Gate
    BE --> Gate
    Docker --> Gate
```

### What CI covers

- **Frontend:** clean lockfile install (`npm ci`), ESLint, TypeScript check (`tsc -b`), and Vite production build.
- **Backend:** clean install, Prisma client generation, schema validation, migrations against a dedicated `docverify_ai_test` PostgreSQL service container (synthetic credentials only), lint, typecheck, unit tests, and integration tests.
- **Docker:** `docker compose config` check plus full builds of both `frontend/Dockerfile` and `backend/Dockerfile`.
- **CI gate:** fails closed if any required script is missing or any job fails.

### Continuous deployment (CD) note

There is **no automated cloud CD job** (Render/AWS/GCP/etc.) committed to this repository. The deployment artifact is the Docker Compose stack defined in `docker-compose.yml`, which builds multi-stage production images (Nginx for the frontend, non-root `node:22-alpine` for the backend with automatic `prisma migrate deploy` on boot).

### Inspecting runs

In GitHub, open **Actions → CI** (or the **Checks** tab on a PR). With GitHub CLI:

```bash
gh run list --workflow=ci.yml
gh run watch
gh run view --web
gh run view <run-id> --log-failed
```

More details: [`docs/ci.md`](docs/ci.md).

---

## Setup & deployment guide

### Prerequisites

- **Docker Desktop** (or Docker Engine + Compose v2 plugin) — recommended
- **Node.js 22+** and **npm 10+** (needed for local host development, linting, and tests)

### 1. Clone and configure environment files

```bash
git clone https://github.com/REKULAPHANINDRAREDDY232/docverify-ai-supplier-onboarding.git
cd docverify-ai-supplier-onboarding

cp .env.example .env
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

Before starting anything, replace placeholder values in `.env`:

- `POSTGRES_PASSWORD` and the matching password inside `DATABASE_URL`
- `JWT_SECRET` (at least 16 random characters)
- `SEED_*` passwords if you want seeded example accounts

Never commit `.env` files—they are gitignored.

#### Key environment variables

| Variable | Default (`.env.example`) | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | `postgresql://...@postgres:5432/docverify_ai?schema=public` | Main DB (`127.0.0.1:5434` when running backend on host) |
| `JWT_SECRET` | _replace me_ | Signing secret for HttpOnly JWT cookie |
| `CORS_ORIGIN` | `http://localhost:3000,...` | Comma-separated allowed browser origins |
| `COOKIE_SECURE` | `false` | Keep `false` on local HTTP; set `true` behind HTTPS |
| `UPLOAD_DIR` | `/app/uploads` | Directory where uploaded files are persisted |
| `MAX_UPLOAD_BYTES` | `10485760` | 10 MB upload limit |
| `OCR_ENABLED` | `true` | Toggle Tesseract OCR extraction |
| `LLM_PROVIDER` | `disabled` | Set to enable an OpenAI-compatible provider |
| `LLM_API_KEY` / `LLM_BASE_URL` / `LLM_MODEL` | empty / OpenAI URL / `gpt-4o-mini` | LLM provider configuration |
| `LLM_TIMEOUT_MS` / `LLM_MAX_RETRIES` | `20000` / `2` | LLM request timeout and retry count |
| `EMBEDDING_PROVIDER` | `local_deterministic` | Local deterministic vectors or OpenAI-compatible API |
| `EMBEDDING_MODEL` / `EMBEDDING_DIMENSIONS` | `text-embedding-3-small` / `256` | Embedding config |
| `QDRANT_URL` / `QDRANT_COLLECTION` | `http://qdrant:6333` / `docverify_knowledge_base` | Qdrant endpoint and collection name |
| `SEED_ENABLED` | `false` | Run `prisma db seed` automatically on backend start |
| `ALLOW_PRODUCTION_SEED` | `false` | Also required to seed when `NODE_ENV=production` (Compose default) |
| `VITE_API_BASE_URL` | `http://localhost:4000` | API base URL baked into the Vite bundle at build time |

### 2. Run the full stack with Docker Compose (recommended)

```bash
# Optional: validate compose file first
docker compose config --quiet

# Build and start all 4 services
docker compose up --build

# Or run in the background
docker compose up --build -d
docker compose ps
```

| Service | Host URL / port | Health check |
| --- | --- | --- |
| Frontend (Nginx) | http://localhost:3000 | `GET /` |
| Backend (Express) | http://localhost:4000/api/health | `GET /api/health` |
| Qdrant | http://localhost:6333/readyz (gRPC `:6334`) | TCP check on `:6333` |
| PostgreSQL 16 | `localhost:5434` (`docverify_ai` + `docverify_ai_test`) | `pg_isready` |

**Startup sequence:** `backend/docker-entrypoint.sh` waits for PostgreSQL, retries `prisma migrate deploy` (up to 30 attempts), optionally runs `prisma db seed` when `SEED_ENABLED=true`, and then starts `node dist/index.js` as the non-root `docverify` user. Because Compose runs with `NODE_ENV=production`, seeding sample accounts requires both `SEED_ENABLED=true` and `ALLOW_PRODUCTION_SEED=true`.

**Persistent volumes:**

- `postgres_data` → `/var/lib/postgresql/data`
- `qdrant_data` → `/qdrant/storage`
- `uploads_data` → `/app/uploads`

> Tip: Changing `POSTGRES_PASSWORD` after `postgres_data` has already been initialized won't update the existing password inside Postgres. Either match `.env` to the original password or reset volumes (`docker compose down -v`).

### 3. Local host development (hot reload)

Run only Postgres and Qdrant in Docker, then run the backend and frontend directly on your machine:

```bash
docker compose up -d postgres qdrant

# Backend (reads backend/.env — DATABASE_URL should point to 127.0.0.1:5434)
cd backend
npm ci
npx prisma generate
npx prisma migrate deploy
npm run prisma:seed          # optional synthetic accounts
npm run dev                  # http://localhost:4000

# Frontend (in a second terminal)
cd frontend
npm ci
npm run dev                  # http://localhost:5173
```

### 4. Testing & evaluation commands

Run tests against the dedicated `docverify_ai_test` database (never point `TEST_DATABASE_URL` at production):

```bash
export TEST_DATABASE_URL='postgresql://postgres:YOUR_PASS@127.0.0.1:5434/docverify_ai_test?schema=public'
export DATABASE_URL="$TEST_DATABASE_URL"

cd backend
npm run prisma:migrate:deploy
npm run test:unit
npm run test:integration
npm run test:e2e             # Phase 3 reviewer flow E2E
npm run test:provider        # Live provider test (only when LLM credentials are set)
# Or run the standard Jest suite:
npm test
```

Frontend checks (same commands run in CI):

```bash
cd frontend
npm run lint
npm run typecheck
npm run build
```

Phase 4 evaluation CLIs (in `backend/package.json`):

```bash
npm run eval:us04
npm run eval:us05
npm run eval:rag
npm run eval:performance
npm run eval:prompt-optimization
npm run eval:usability
```

### 5. Production deployment checklist

When deploying this Compose stack to a server or VM:

1. Put a TLS-terminating reverse proxy (Nginx, Caddy, Traefik, or a cloud load balancer) in front of `:3000` and `:4000`.
2. Build the frontend with your public API URL (`VITE_API_BASE_URL=https://api.yourdomain.com`).
3. Set `NODE_ENV=production`, `COOKIE_SECURE=true`, and restrict `CORS_ORIGIN` to your exact HTTPS frontend origin(s).
4. Generate strong, unique values for `POSTGRES_PASSWORD` and `JWT_SECRET`.
5. Keep `SEED_ENABLED=false` and `ALLOW_PRODUCTION_SEED=false` in real environments.
6. Back up the three named volumes (`postgres_data`, `qdrant_data`, `uploads_data`) on a regular schedule.
7. Run `docker compose up --build -d` and verify `/api/health` and `/readyz` return healthy.

### 6. Stopping & cleaning up

```bash
docker compose down          # stop containers, keep data volumes
docker compose down -v       # stop containers AND wipe DB, Qdrant, and uploads
```

---

## Project structure

```text
.
├── backend/
│   ├── prisma/                  # schema, 5 migrations, seed, schema validation
│   ├── src/
│   │   ├── config/              # env & CORS origin handling
│   │   ├── evaluation/          # us04, us05, rag, performance, prompt-opt, usability CLIs
│   │   ├── extraction/          # OCR, PDF parsing, classifier, field extractor, normalizer
│   │   ├── lib/                 # audit, cookies, fileValidation, jwt, password, prisma, storage
│   │   ├── llm/                 # OpenAI-compatible provider & extraction schema
│   │   ├── middleware/          # auth, RBAC, error handler, upload, zod validator
│   │   ├── prompts/             # prompt registry, experiment definitions, guardrails
│   │   ├── rag/                 # chunker, embeddings, vector store, retrieval, Q&A
│   │   ├── routes/              # Express route modules
│   │   ├── services/            # core & AI audit services
│   │   ├── validators/          # Zod schemas
│   │   └── verification/        # deterministic rules, checklist fallback, report service
│   ├── tests/                   # unit, integration, e2e, and provider tests
│   ├── eng.traineddata          # Tesseract English language model
│   ├── Dockerfile
│   └── docker-entrypoint.sh
├── frontend/
│   ├── src/
│   │   ├── api/                 # typed API clients
│   │   ├── auth/                # AuthContext, ProtectedRoute
│   │   ├── components/          # layout shell, sidebar, UI primitives
│   │   ├── hooks/               # supplier & reviewer portal hooks
│   │   └── pages/               # auth, supplier, reviewer, admin views
│   ├── Dockerfile
│   └── nginx.conf
├── datasets/phase4-synthetic/   # synthetic test packs, RAG eval & usability data
├── docker/postgres/             # init-test-db.sql for docverify_ai_test
├── docs/                        # architecture, DB, API, docker, testing, CI, sprint notes
├── .github/workflows/ci.yml     # GitHub Actions CI pipeline
├── docker-compose.yml
└── .env.example
```

---

## Additional documentation

| Document | Contents |
| --- | --- |
| [`docs/architecture.md`](docs/architecture.md) | System architecture (Phase 2 baseline) |
| [`docs/database-design.md`](docs/database-design.md) | Core database design & ER notes |
| [`docs/api-documentation.md`](docs/api-documentation.md) | Detailed Phase 2 API reference |
| [`docs/docker-setup.md`](docs/docker-setup.md) | Docker Compose setup & troubleshooting |
| [`docs/testing.md`](docs/testing.md) | Test strategy and verified results |
| [`docs/ci.md`](docs/ci.md) | Inspecting GitHub Actions runs |
| [`docs/sprint-documentation.md`](docs/sprint-documentation.md) | Sprint record, PRs, and retrospective |
| [`docs/setup.md`](docs/setup.md) | Short local setup cheatsheet |


## phase 5 
 video link 
( https://drive.google.com/file/d/1oEm3j6R3dVMuIyRD-03QALPWh2RhxTvE/view?usp=sharing )
