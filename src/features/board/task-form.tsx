"use client";

import { useState } from "react";
import { Button } from "@/components/button";
import { FormError, SelectField, TextField } from "@/components/field";
import { Modal } from "@/components/modal";
import { useAction } from "@/components/use-action";
import { formatHours, parseDuration } from "@/domain/duration";
import type { TaskCard } from "@/server/services/tasks";
import { createTask, deleteTask, updateTask } from "./actions";

export type ScopeOption = { id: string; title: string; budgetMinutes: number; loggedMinutes: number };
export type MemberOption = { id: string; name: string };

type Props = { slug: string; projectId: string; task: TaskCard | null; items: ScopeOption[]; members: MemberOption[]; onClose: () => void };

export function TaskForm({ slug, projectId, task, items, members, onClose }: Props) {
  const { run, isPending, error } = useAction(onClose);
  const [estimateProblem, setEstimateProblem] = useState<string>();
  const submit = (form: FormData) => {
    const estimateMinutes = parseDuration(String(form.get("estimate")));
    setEstimateProblem(estimateMinutes ? undefined : "Enter hours, for example 6 or 1h 30m");
    if (!estimateMinutes) return;
    const fields = { title: String(form.get("title")), scopeItemId: String(form.get("scopeItemId")), assigneeId: String(form.get("assigneeId")) || null, estimateMinutes };
    run(async () => {
      const result = task ? await updateTask(slug, { taskId: task.id, ...fields }) : await createTask(slug, { projectId, ...fields });
      return result.ok ? { ok: true, data: undefined } : result;
    });
  };
  return (
    <Modal title={task ? "Edit task" : "New task"} onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit(new FormData(event.currentTarget));
        }}
      >
        <FormError message={error?.message ?? null} />
        <TextField name="title" label="Task" required maxLength={140} defaultValue={task?.title} data-autofocus error={error?.fields.title} />
        <SelectField name="scopeItemId" label="Scope item" required defaultValue={task?.scopeItemId ?? items[0]?.id} hint="Its hours count against this item. Not on the list? Then it is a change order." error={error?.fields.scopeItemId}>
          {items.map((item) => (
            <option key={item.id} value={item.id}>
              {item.title}
            </option>
          ))}
        </SelectField>
        <div className="grid grid-cols-2 gap-3">
          <TextField name="estimate" label="Estimate" required placeholder="4h" defaultValue={task ? formatHours(task.estimateMinutes) : ""} error={estimateProblem} />
          <SelectField name="assigneeId" label="Assigned to" defaultValue={task?.assignee?.id ?? ""}>
            <option value="">Nobody yet</option>
            {members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </SelectField>
        </div>
        <div className="flex items-center justify-between gap-3">
          <Button type="submit" variant="primary" className="flex-1" aria-busy={isPending}>
            {task ? "Save changes" : "Add task"}
          </Button>
          {task && (
            <Button variant="danger" aria-busy={isPending} onClick={() => run(() => deleteTask(slug, { taskId: task.id }))}>
              Delete task
            </Button>
          )}
        </div>
      </form>
    </Modal>
  );
}
