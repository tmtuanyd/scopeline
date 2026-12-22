"use client";

import { Command } from "cmdk";
import { useRouter } from "next/navigation";
import type { Theme } from "@/domain/theme";
import { applyTheme, useSignOut } from "./preferences";

export type CommandLink = { group: string; label: string; href: string; keywords?: string; shortcut?: string };

type Props = { links: CommandLink[]; onClose: () => void };

const THEME_LABELS: [Theme, string][] = [["light", "Use the light theme"], ["dark", "Use the dark theme"], ["system", "Match the system theme"]];
const ITEM = "flex h-9 items-center justify-between gap-3 rounded-md px-2.5 text-base data-[selected=true]:bg-hover data-[selected=true]:text-ink text-ink-2";
const GROUP = "[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-ink-3";

export default function CommandMenu({ links, onClose }: Props) {
  const router = useRouter();
  const signOut = useSignOut();
  const pick = (run: () => void) => () => {
    onClose();
    run();
  };
  const groups = [...Map.groupBy(links, (link) => link.group)];
  return (
    <Command.Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      label="Command menu"
      overlayClassName="fixed inset-0 z-40 bg-[rgb(6_20_23/0.45)]"
      contentClassName="fixed inset-x-3 top-[12vh] z-50 mx-auto max-w-xl overflow-hidden rounded-xl bg-raised text-ink shadow-pop ring-1 ring-line"
    >
      <Command.Input autoFocus placeholder="Go to a project or do something" className="h-12 w-full border-b border-line bg-transparent px-4 text-lg outline-none placeholder:text-ink-3" />
      <Command.List className="max-h-[55vh] overflow-y-auto px-2 pb-2">
        <Command.Empty className="px-2.5 py-6 text-center text-ink-3">Nothing matches. Try a project name.</Command.Empty>
        {groups.map(([group, entries]) => (
          <Command.Group key={group} heading={group} className={GROUP}>
            {entries.map((link) => (
              <Command.Item key={link.href + link.label} value={`${group} ${link.label}`} keywords={link.keywords ? [link.keywords] : []} onSelect={pick(() => router.push(link.href))} className={ITEM}>
                {link.label}
                {link.shortcut && <kbd className="font-sans text-xs text-ink-3">{link.shortcut}</kbd>}
              </Command.Item>
            ))}
          </Command.Group>
        ))}
        <Command.Group heading="Preferences" className={GROUP}>
          {THEME_LABELS.map(([theme, label]) => (
            <Command.Item key={theme} onSelect={pick(() => applyTheme(theme))} className={ITEM}>
              {label}
            </Command.Item>
          ))}
          <Command.Item onSelect={pick(() => void signOut())} className={ITEM}>
            Sign out
          </Command.Item>
        </Command.Group>
      </Command.List>
    </Command.Dialog>
  );
}
