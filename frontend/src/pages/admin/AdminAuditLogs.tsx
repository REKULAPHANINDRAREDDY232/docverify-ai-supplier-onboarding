import { useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import {
  fetchAdminAiExecutions,
  fetchAdminAuditLogs,
  type AdminAiExecutionDto,
  type AdminAuditLogDto,
} from '../../api/admin';
import { DataTable, type Column } from '../../components/ui/DataTable';
import { TextField } from '../../components/ui/FormField';

const columns: Column<AdminAuditLogDto>[] = [
  {
    key: 'when',
    header: 'When',
    render: (row) => new Date(row.createdAt).toLocaleString(),
  },
  {
    key: 'actor',
    header: 'Actor',
    render: (row) => row.actor?.email ?? 'System',
  },
  {
    key: 'action',
    header: 'Action',
    render: (row) => <code>{row.action}</code>,
  },
  {
    key: 'entity',
    header: 'Entity',
    render: (row) => (
      <span>
        {row.entityType}
        <span className="muted"> · {row.entityId}</span>
      </span>
    ),
  },
];

const aiColumns: Column<AdminAiExecutionDto>[] = [
  {
    key: 'when',
    header: 'When',
    render: (row) => new Date(row.executedAt).toLocaleString(),
  },
  {
    key: 'operation',
    header: 'Operation',
    render: (row) => <code>{row.operationType}</code>,
  },
  {
    key: 'model',
    header: 'Model & Prompt',
    render: (row) => (
      <span>
        {row.modelName ?? 'Deterministic'}
        {row.promptId ? (
          <span className="muted">
            {' '}
            · {row.promptId}@{row.promptVersion}
          </span>
        ) : null}
      </span>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    render: (row) => (
      <span>
        <code>{row.status}</code>
        <span className="muted"> · {row.durationMs}ms</span>
      </span>
    ),
  },
  {
    key: 'decisions',
    header: 'Human decisions',
    render: (row) =>
      row.humanDecisions.length > 0
        ? row.humanDecisions.map((d) => d.decision).join(', ')
        : 'Pending',
  },
];

export function AdminAuditLogs() {
  const [logs, setLogs] = useState<AdminAuditLogDto[]>([]);
  const [aiLogs, setAiLogs] = useState<AdminAiExecutionDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const [data, aiData] = await Promise.all([
        fetchAdminAuditLogs({
          q: q || undefined,
          action: action || undefined,
          entityType: entityType || undefined,
        }),
        fetchAdminAiExecutions(),
      ]);
      setLogs(data.auditLogs);
      setAiLogs(aiData.executions);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load audit logs.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    // Initial audit log fetch.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- remote list load on mount
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initial load
  }, []);

  function handleSearch(event: FormEvent) {
    event.preventDefault();
    void load();
  }

  return (
    <section className="stack">
      <div className="page-header">
        <div>
          <h2>Audit logs</h2>
          <p className="muted">
            Review important authentication, role, catalogue, and onboarding change records.
          </p>
        </div>
      </div>

      {error ? <p className="form-error">{error}</p> : null}

      <form className="panel form-grid form-grid--two" onSubmit={handleSearch}>
        <TextField
          label="Search"
          htmlFor="auditQ"
          name="q"
          value={q}
          onChange={(event) => setQ(event.target.value)}
          placeholder="Action, entity type, or id"
        />
        <TextField
          label="Action contains"
          htmlFor="auditAction"
          name="action"
          value={action}
          onChange={(event) => setAction(event.target.value)}
          placeholder="ADMIN_USER"
        />
        <TextField
          label="Entity type"
          htmlFor="auditEntity"
          name="entityType"
          value={entityType}
          onChange={(event) => setEntityType(event.target.value)}
          placeholder="User"
        />
        <div className="form-actions">
          <button type="submit" className="button button--secondary">
            Search
          </button>
        </div>
      </form>

      <div className="panel">
        {loading ? (
          <p className="muted">Loading audit logs…</p>
        ) : (
          <DataTable
            columns={columns}
            rows={logs}
            emptyMessage="No audit records found."
            getRowKey={(row) => row.id}
          />
        )}
      </div>

      <div className="panel">
        <h3>AI execution history</h3>
        <p className="muted">
          Immutable trace of AI model, prompt version, execution status, and linked human review
          decisions.
        </p>
        {loading ? (
          <p className="muted">Loading AI execution history…</p>
        ) : (
          <DataTable
            columns={aiColumns}
            rows={aiLogs}
            emptyMessage="No AI executions recorded yet."
            getRowKey={(row) => row.id}
          />
        )}
      </div>
    </section>
  );
}
