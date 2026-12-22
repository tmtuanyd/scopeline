"use client";

import { useState } from "react";
import { Button } from "@/components/button";
import { FormError, SelectField, TextField } from "@/components/field";
import { Modal } from "@/components/modal";
import { useToast } from "@/components/toast";
import { useAction } from "@/components/use-action";
import type { ScopeOption } from "@/features/board/task-form";
import { localToday } from "@/domain/dates";
import { formatHours, formatHoursRounded, parseDuration } from "@/domain/duration";
import type { TaskCard } from "@/server/services/tasks";
import { logTime } from "./actions";

type Props = { slug: string; items: ScopeOption[]; tasks: TaskCard[]; onClose: () => void };

export function LogTimeForm({ slug, items, tasks, onClose }: Props) {
  const toast = useToast();
  // One id per opened form. If the answer is lost and the person presses the button again, the server
  // recognises the entry instead of adding the hours twice.
  const [entryId] = useState(() => crypto.randomUUID());
  const [taskId, setTaskId] = useState(tasks.find((task) => task.status === "doing")?.id ?? tasks[0]?.id ?? "");
  const [duration, setDuration] = useState("");
  const [isDurationChecked, setIsDurationChecked] = useState(false);
  const minutes = parseDuration(duration);
  const { run, isPending, error } = useAction(() => {
    toast({ tone: "info", message: `${formatHours(minutes ?? 0)} logged` });
    onClose();
  });
  const item = items.find((candidate) => candidate.id === tasks.find((task) => task.id === taskId)?.scopeItemId);

  if (tasks.length === 0) {
    return (
      <Modal title="Log time" onClose={onClose}>
        <p className="text-ink-2">Time is logged on a task. Add the first task on the board, then log your hours on it.</p>
      </Modal>
    );
  }
  return (
    <Modal title="Log time" onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          setIsDurationChecked(true);
          if (!minutes) return;
          const form = new FormData(event.currentTarget);
          run(() => logTime(slug, { id: entryId, taskId, minutes, spentOn: String(form.get("spentOn")), note: String(form.get("note")) }));
        }}
      >
        <FormError message={error?.message ?? null} />
        <SelectField label="Task" value={taskId} onChange={(event) => setTaskId(event.target.value)} error={error?.fields.taskId}>
          {items.map((option) => {
            const own = tasks.filter((task) => task.scopeItemId === option.id);
            return (
              own.length > 0 && (
                <optgroup key={option.id} label={option.title}>
                  {own.map((task) => (
                    <option key={task.id} value={task.id}>
                      {task.title}
                    </option>
                  ))}
                </optgroup>
              )
            );
          })}
        </SelectField>
        <div className="grid grid-cols-2 gap-3">
          <TextField
            label="Time spent" required data-autofocus placeholder="1h 30m" value={duration}
            onChange={(event) => setDuration(event.target.value)} onBlur={() => setIsDurationChecked(duration !== "")}
            error={isDurationChecked && !minutes ? "Enter hours, for example 1.5 or 1h 30m" : error?.fields.minutes}
          />
          <TextField name="spentOn" label="Day" type="date" required defaultValue={localToday()} max={localToday()} error={error?.fields.spentOn} />
        </div>
        <TextField name="note" label="Note" maxLength={300} />
        {item && <BudgetEffect item={item} minutes={minutes ?? 0} />}
        <Button type="submit" variant="primary" aria-busy={isPending}>
          Log time
        </Button>
      </form>
    </Modal>
  );
}

function BudgetEffect({ item, minutes }: { item: ScopeOption; minutes: number }) {
  const after = item.loggedMinutes + minutes;
  const share = (value: number) => `${Math.min((value / item.budgetMinutes) * 100, 100)}%`;
  const isOver = after > item.budgetMinutes;
  return (
    <div aria-live="polite" className="grid gap-1.5 text-sm">
      <div className="flex h-2 overflow-hidden rounded-[3px] bg-sunken" aria-hidden="true">
        <span className="bg-logged" style={{ width: share(item.loggedMinutes) }} />
        <span className={isOver ? "hatch-over" : "hatch-logged"} style={{ width: share(minutes) }} />
      </div>
      <p className={isOver ? "text-over-text" : "text-ink-2"}>
        {item.title}: {formatHoursRounded(after)} of {formatHoursRounded(item.budgetMinutes)} used{isOver && ", past the agreed budget"}
      </p>
    </div>
  );
}
