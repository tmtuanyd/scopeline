"use client";

import { useState } from "react";
import { Avatar } from "@/components/avatar";
import { Button } from "@/components/button";
import { FormError, TextField } from "@/components/field";
import { Modal } from "@/components/modal";
import { useToast } from "@/components/toast";
import { useAction } from "@/components/use-action";
import { formatDay } from "@/domain/dates";
import { ROLE_LABEL } from "@/domain/labels";
import { formatMoney, parseMoney, toMoneyInput } from "@/domain/money";
import type { Member, PendingInvite } from "@/server/services/team";
import { cancelInvite, setCostRate, setMemberActive } from "./actions";

type Props = { slug: string; currency: string; ownMembershipId: string; members: Member[]; invites: PendingInvite[]; canManage: boolean };

export function TeamList({ slug, currency, ownMembershipId, members, invites, canManage }: Props) {
  const staff = members.filter((member) => member.role !== "client");
  const contacts = members.filter((member) => member.role === "client");
  const row = (member: Member) => <MemberRow key={member.id} slug={slug} currency={currency} member={member} canManage={canManage} isSelf={member.id === ownMembershipId} />;
  return (
    <div className="grid gap-8">
      <List title="Your team">{staff.map(row)}</List>
      {contacts.length > 0 && <List title="Client contacts">{contacts.map(row)}</List>}
      {invites.length > 0 && (
        <List title="Open invites">
          {invites.map((invite) => (
            <InviteRow key={invite.id} slug={slug} invite={invite} />
          ))}
        </List>
      )}
    </div>
  );
}

function List({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 text-lg">{title}</h2>
      <ul className="overflow-hidden rounded-xl bg-surface ring-1 ring-line">{children}</ul>
    </section>
  );
}

const ROW = "flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-2.5 last:border-b-0 sm:px-5";

function MemberRow({ slug, currency, member, canManage, isSelf }: { slug: string; currency: string; member: Member; canManage: boolean; isSelf: boolean }) {
  const toast = useToast();
  const [isEditing, setIsEditing] = useState(false);
  const access = useAction(() => toast({ tone: "info", message: member.isActive ? `${member.name} can no longer sign in here` : `${member.name} has access again` }));
  return (
    <li className={ROW}>
      <Avatar name={member.name} size="md" />
      <div className="min-w-0 flex-1 basis-40">
        <p className={`font-medium ${member.isActive ? "" : "text-ink-3 line-through"}`}>{member.name}</p>
        <p className="truncate text-sm text-ink-3">{[member.title, member.clientName ?? ROLE_LABEL[member.role]].filter(Boolean).join(", ")}</p>
      </div>
      {member.hourlyMinor !== undefined && member.role !== "client" && (
        <button type="button" onClick={() => setIsEditing(true)} className="rounded-md px-2 py-1 text-right hover:bg-hover">
          {member.hourlyMinor === null ? <span className="text-over-text">Set cost rate</span> : <>{formatMoney(member.hourlyMinor, currency)}<span className="text-ink-3"> an hour</span></>}
          <span className="sr-only">, change the cost rate of {member.name}</span>
        </button>
      )}
      {canManage && !isSelf && (
        <Button size="sm" variant="quiet" className="max-sm:ml-9.5" aria-busy={access.isPending} onClick={() => access.run(() => setMemberActive(slug, { membershipId: member.id, isActive: !member.isActive }))}>
          {member.isActive ? "Remove access" : "Restore access"}
        </Button>
      )}
      {access.error && <p role="alert" className="basis-full text-sm text-over-text">{access.error.message}</p>}
      {isEditing && <RateForm slug={slug} currency={currency} member={member} onClose={() => setIsEditing(false)} />}
    </li>
  );
}

function RateForm({ slug, currency, member, onClose }: { slug: string; currency: string; member: Member; onClose: () => void }) {
  const { run, isPending, error } = useAction(onClose);
  const [problem, setProblem] = useState<string>();
  return (
    <Modal title={`Cost rate of ${member.name}`} onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const hourlyMinor = parseMoney(String(new FormData(event.currentTarget).get("rate")), currency);
          setProblem(hourlyMinor === null ? "Enter an amount, for example 62.50" : undefined);
          if (hourlyMinor !== null) run(() => setCostRate(slug, { membershipId: member.id, hourlyMinor }));
        }}
      >
        <p className="text-ink-2">What an hour of their work costs you. It applies from today: the margin of earlier hours stays as it was. Only owners see it.</p>
        <FormError message={error?.message ?? null} />
        <TextField name="rate" label={`Cost per hour (${currency})`} required inputMode="decimal" data-autofocus defaultValue={member.hourlyMinor ? toMoneyInput(member.hourlyMinor, currency) : ""} error={problem} />
        <Button type="submit" variant="primary" aria-busy={isPending}>Save cost rate</Button>
      </form>
    </Modal>
  );
}

function InviteRow({ slug, invite }: { slug: string; invite: PendingInvite }) {
  const { run, isPending, error } = useAction();
  return (
    <li className={ROW}>
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{invite.email}</p>
        <p className="text-sm text-ink-3">
          {invite.clientName ?? ROLE_LABEL[invite.role]}, link works until {formatDay(invite.expiresAt)}
        </p>
      </div>
      <Button size="sm" variant="quiet" aria-busy={isPending} onClick={() => run(() => cancelInvite(slug, { inviteId: invite.id }))}>Cancel invite</Button>
      {error && <p role="alert" className="basis-full text-sm text-over-text">{error.message}</p>}
    </li>
  );
}
