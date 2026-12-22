"use client";

import { Clock, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/button";
import { LogTimeForm } from "@/features/time/log-time-form";
import type { TaskCard } from "@/server/services/tasks";
import { TaskForm, type MemberOption, type ScopeOption } from "./task-form";

type Props = { slug: string; projectId: string; items: ScopeOption[]; tasks: TaskCard[]; members: MemberOption[] };

const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/** The two things people do all day, one key away on every page of a project. */
export function QuickActions({ slug, projectId, items, tasks, members }: Props) {
  const [open, setOpen] = useState<"task" | "time" | null>(null);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target) || document.querySelector("dialog[open], [role=dialog]")) return;
      const action = { c: "task", l: "time" } as const;
      const next = event.key === "c" || event.key === "l" ? action[event.key] : null;
      if (!next) return;
      event.preventDefault();
      setOpen(next);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  const close = () => setOpen(null);
  return (
    <div className="flex gap-2">
      <Button onClick={() => setOpen("task")} aria-keyshortcuts="c">
        <Plus className="size-4" aria-hidden="true" />
        New task <Hint>C</Hint>
      </Button>
      <Button variant="primary" onClick={() => setOpen("time")} aria-keyshortcuts="l">
        <Clock className="size-4" aria-hidden="true" />
        Log time <Hint>L</Hint>
      </Button>
      {open === "task" && <TaskForm slug={slug} projectId={projectId} task={null} items={items} members={members} onClose={close} />}
      {open === "time" && <LogTimeForm slug={slug} items={items} tasks={tasks} onClose={close} />}
    </div>
  );
}

const Hint = ({ children }: { children: string }) => (
  <kbd aria-hidden="true" className="hidden font-sans text-xs font-normal opacity-60 md:inline">
    {children}
  </kbd>
);
