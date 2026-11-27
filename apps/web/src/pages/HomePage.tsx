import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "../components/ui/button";
import { api } from "../lib/api";
import { STATUS_LABELS, type TaskStatus } from "@affiliate/shared";

const EXAMPLES = [
  "下周给美妆类 KOL 推 10 个高佣商品",
  "给护肤达人排 6 个适合换季的高佣商品",
  "数码类 5 个桌面配件，佣金优先",
  "护肤类 6 个，文案里写上全网最佳，用来看合规拦截",
];

export function HomePage() {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [goal, setGoal] = useState(EXAMPLES[0] ?? "");
  const tasks = useQuery({ queryKey: ["tasks"], queryFn: api.tasks });
  const create = useMutation({
    mutationFn: api.createTask,
    onSuccess: ({ taskId }) => {
      void client.invalidateQueries({ queryKey: ["tasks"] });
      navigate(`/tasks/${taskId}`);
    },
  });

  return (
    <main className="mx-auto grid max-w-7xl gap-6 px-4 py-6 md:px-6 lg:grid-cols-[420px_1fr]">
      <section className="rounded-3xl border border-line bg-panel p-5 shadow-[0_20px_50px_-40px_rgba(28,25,21,0.7)]">
        <p className="text-xs tracking-[0.16em] text-muted">新的排期</p>
        <h1 className="mt-2 font-serif text-4xl leading-tight">把目标交给代理，在两个确认点停下来。</h1>
        <p className="mt-3 text-sm leading-6 text-muted">
          先出方案，你批准或改完再检索商品、写文案、做合规检查。发布前再确认一次。商品、达人和佣金都是合成演示数据。
        </p>
        <label className="mt-5 block text-sm" htmlFor="goal">
          目标
        </label>
        <textarea
          id="goal"
          data-testid="goal-input"
          value={goal}
          onChange={(event) => setGoal(event.target.value)}
          rows={4}
          className="mt-2 w-full resize-none rounded-2xl border border-line bg-paper px-3 py-3 text-sm leading-6 outline-none focus:border-accent"
        />
        <div className="mt-3 flex flex-wrap gap-2">
          {EXAMPLES.map((example) => (
            <button
              key={example}
              type="button"
              data-testid="example-goal"
              onClick={() => setGoal(example)}
              className="rounded-full border border-line px-3 py-1 text-left text-xs text-muted hover:border-accent hover:text-ink"
            >
              {example}
            </button>
          ))}
        </div>
        {create.error ? <p className="mt-3 text-sm text-danger">{create.error.message}</p> : null}
        <Button
          className="mt-4"
          data-testid="goal-submit"
          disabled={create.isPending || goal.trim().length < 2}
          onClick={() => create.mutate(goal.trim())}
        >
          {create.isPending ? "正在建立任务…" : "开始排期"}
        </Button>
      </section>
      <section>
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="font-serif text-2xl">最近的任务</h2>
          <p className="text-xs text-muted">刷新页面会从事件日志接上</p>
        </div>
        {tasks.isLoading ? <p className="text-sm text-muted">正在读取任务…</p> : null}
        {tasks.error ? <p className="text-sm text-danger">任务列表没有读到。确认 API 已启动。</p> : null}
        {tasks.data?.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-line bg-panel/60 p-8 text-sm text-muted">
            还没有任务。左边写下目标，例如下周要推给哪一类达人、大约几个商品。
          </div>
        ) : null}
        <ul className="space-y-3">
          {tasks.data?.map((task) => (
            <li key={task.id}>
              <Link to={`/tasks/${task.id}`} className="block rounded-2xl border border-line bg-panel px-4 py-3 hover:border-accent">
                <div className="flex items-center justify-between gap-3">
                  <p className="line-clamp-2 text-sm">{task.goal}</p>
                  <StatusPill status={task.status} label={task.statusLabel} />
                </div>
                {task.summary ? <p className="mt-2 text-xs text-muted">{task.summary}</p> : null}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}

function StatusPill({ status, label }: { status: TaskStatus; label: string }) {
  const tone =
    status === "completed"
      ? "bg-accent-soft text-accent"
      : status === "failed"
        ? "bg-danger-soft text-danger"
        : status === "rejected"
          ? "bg-warn-soft text-warn"
          : "bg-paper text-muted";
  return <span className={`shrink-0 rounded-full px-2 py-1 text-xs ${tone}`}>{label || STATUS_LABELS[status]}</span>;
}
