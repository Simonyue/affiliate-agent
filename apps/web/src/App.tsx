import { useQuery } from "@tanstack/react-query";
import { Link, Route, Routes } from "react-router-dom";
import { api } from "./lib/api";
import { HomePage } from "./pages/HomePage";
import { TaskPage } from "./pages/TaskPage";

export function App() {
  const health = useQuery({ queryKey: ["health"], queryFn: api.health });
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-line/80 bg-paper/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 md:px-6">
          <Link to="/" className="flex items-baseline gap-3">
            <span className="font-serif text-2xl tracking-tight">澄光</span>
            <span className="text-xs uppercase tracking-[0.18em] text-muted">affiliate-agent</span>
          </Link>
          <div className="flex items-center gap-2 text-xs text-muted">
            <span className="rounded-full border border-line bg-panel px-2.5 py-1">
              {health.data ? `${health.data.provider} · ${health.data.model}` : "连接中"}
            </span>
            <span className="hidden rounded-full border border-line bg-panel px-2.5 py-1 sm:inline">
              {health.data ? `检查点 ${health.data.checkpoint}` : "…"}
            </span>
            <span className="hidden rounded-full border border-line bg-panel px-2.5 py-1 md:inline">
              {health.data ? `演示库 ${health.data.catalog.products} 商品 / ${health.data.catalog.kols} 达人` : "…"}
            </span>
          </div>
        </div>
      </header>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/tasks/:id" element={<TaskPage />} />
      </Routes>
    </div>
  );
}
