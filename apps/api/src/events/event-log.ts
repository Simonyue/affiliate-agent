import type { TaskEventBody } from "@affiliate/shared";
import type { AppDatabase, StoredEventRow } from "../db/database";

type Listener = (event: StoredEventRow) => void;

export class EventLog {
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(private readonly database: AppDatabase) {}

  emit(taskId: string, body: TaskEventBody): StoredEventRow {
    const event = this.database.insertEvent(taskId, body);
    for (const listener of this.listeners.get(taskId) ?? []) listener(event);
    return event;
  }

  list(taskId: string, after = 0): StoredEventRow[] {
    return this.database.listEvents(taskId, after);
  }

  subscribe(taskId: string, listener: Listener): () => void {
    const set = this.listeners.get(taskId) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(taskId, set);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(taskId);
    };
  }
}
