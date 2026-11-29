import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, CheckSquare, Clock, ListChecks } from 'lucide-react';
import { Api, ApiError, type Task } from '../lib/api';
import { withInlineErrors } from '../lib/report';
import { Badge, Card, Empty, Notice, PageHeader, Spinner, Tabs } from '../components/ui';
import { dateShort, relative, titleCase } from '../lib/format';

type Bucket = 'open' | 'overdue' | 'done';

export default function Tasks() {
  const navigate = useNavigate();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [bucket, setBucket] = useState<Bucket>('open');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await withInlineErrors(() => Api.tasks('all'));
      setTasks(res.data);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load tasks');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const complete = async (task: Task) => {
    setBusyId(task.id);
    try {
      await withInlineErrors(() => Api.updateTask(task.id, 'DONE'));
      setTasks((rows) => rows.map((row) => (row.id === task.id ? { ...row, status: 'DONE' } : row)));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not close the task');
    } finally {
      setBusyId(null);
    }
  };

  const grouped = useMemo(() => {
    const open = tasks.filter((task) => task.status === 'OPEN');
    return {
      open,
      overdue: open.filter((task) => task.overdue),
      done: tasks.filter((task) => task.status === 'DONE'),
    };
  }, [tasks]);

  const rows = grouped[bucket];

  return (
    <>
      <PageHeader
        eyebrow="Work management"
        title="Tasks"
        subtitle="Tasks created by workflow transitions, owned by a person or a role queue, with blocking flags and due dates."
        actions={<span className="chip">{grouped.open.length} open · {grouped.overdue.length} overdue</span>}
      />

      {error && <Notice tone="rose">{error}</Notice>}

      <Tabs
        items={[
          { key: 'open', label: 'Open', count: grouped.open.length },
          { key: 'overdue', label: 'Overdue', count: grouped.overdue.length },
          { key: 'done', label: 'Completed', count: grouped.done.length },
        ]}
        value={bucket}
        onChange={(key) => setBucket(key as Bucket)}
        className="mb-3"
      />

      <Card className="overflow-hidden">
        {loading ? (
          <Spinner label="Loading tasks" />
        ) : rows.length === 0 ? (
          <Empty icon={CheckCircle2} title={bucket === 'overdue' ? 'Nothing overdue' : 'No tasks here'} hint="Unclaimed queue tasks escalate after the segment's escalation window." />
        ) : (
          <div className="table-wrap">
            <table className="w-full min-w-[820px]">
              <thead className="bg-canvas/60">
                <tr>
                  <th className="th">Task</th>
                  <th className="th">Claim</th>
                  <th className="th">Queue</th>
                  <th className="th">Due</th>
                  <th className="th">Blocking</th>
                  <th className="th text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((task) => (
                  <tr key={task.id} className="group">
                    <td className="td">
                      <div className="font-medium">{task.title}</div>
                      <div className="text-[11px] text-muted">Stage {titleCase(task.stage)} · created {relative(task.createdAt)}</div>
                    </td>
                    <td className="td">
                      <button type="button" onClick={() => navigate(`/claims/${task.claimId}`)} className="font-semibold text-brand hover:underline">
                        {task.claimNumber}
                      </button>
                      <div className="text-[11px] text-muted">{task.claim?.clientName}</div>
                    </td>
                    <td className="td text-[12.5px] text-muted">{titleCase(task.ownerRole)}</td>
                    <td className="td">
                      <span className={`flex items-center gap-1.5 text-[12px] font-medium ${task.overdue ? 'text-rose-600' : 'text-muted'}`}>
                        {task.overdue ? <Clock size={13} /> : <ListChecks size={13} />}
                        {dateShort(task.dueAt)}
                      </span>
                    </td>
                    <td className="td">{task.blocking ? <Badge tone="amber">Blocking</Badge> : <span className="text-[11.5px] text-muted">No</span>}</td>
                    <td className="td text-right">
                      {task.status === 'OPEN' ? (
                        <button type="button" className="btn-ghost btn-xs" disabled={busyId === task.id} onClick={() => void complete(task)}>
                          <CheckSquare size={13} /> {busyId === task.id ? 'Closing…' : 'Mark done'}
                        </button>
                      ) : (
                        <Badge tone="green">Done</Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
