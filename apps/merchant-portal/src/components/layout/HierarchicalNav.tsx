import { ChevronDown, ChevronRight, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

export interface NavLeafItem {
  id: string;
  label: string;
  to?: string;
  icon?: LucideIcon;
  badge?: string;
  disabled?: boolean;
}

export interface NavGroupDefinition {
  id: string;
  label: string;
  icon: LucideIcon;
  to?: string;
  children?: NavLeafItem[];
}

interface HierarchicalNavProps {
  groups: NavGroupDefinition[];
  activeId: string;
  onSelect?: (item: NavLeafItem) => void;
  ariaLabel?: string;
  defaultExpandedIds?: string[];
}

export function findActivePathLabel(groups: NavGroupDefinition[], activeId: string): {
  groupLabel: string;
  itemLabel: string;
} {
  for (const group of groups) {
    if (!group.children && group.id === activeId) {
      return { groupLabel: "", itemLabel: group.label };
    }
    const child = group.children?.find((c) => c.id === activeId);
    if (child) {
      return { groupLabel: group.label, itemLabel: child.label };
    }
  }
  return { groupLabel: "", itemLabel: groups[0]?.label ?? "Overview" };
}

export function HierarchicalNav({
  groups,
  activeId,
  onSelect,
  ariaLabel = "Main navigation",
  defaultExpandedIds,
}: HierarchicalNavProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const group of groups) {
      if (!group.children?.length) continue;
      const hasActiveChild = group.children.some((child) => child.id === activeId);
      const isDefault = defaultExpandedIds?.includes(group.id) ?? false;
      initial[group.id] = hasActiveChild || isDefault;
    }
    return initial;
  });

  useEffect(() => {
    const ownerGroup = groups.find((group) =>
      group.children?.some((child) => child.id === activeId)
    );
    if (ownerGroup) {
      setExpanded((prev) => (prev[ownerGroup.id] ? prev : { ...prev, [ownerGroup.id]: true }));
    }
  }, [activeId, groups]);

  function toggleGroup(groupId: string) {
    setExpanded((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  }

  return (
    <nav className="flex-1 space-y-0.5 overflow-y-auto pr-0.5" aria-label={ariaLabel}>
      {groups.map((group) => {
        const GroupIcon = group.icon;
        const hasChildren = Boolean(group.children && group.children.length > 0);
        const isGroupActive =
          (!hasChildren && group.id === activeId) ||
          Boolean(group.children?.some((child) => child.id === activeId));
        const isOpen = Boolean(expanded[group.id]);

        if (!hasChildren) {
          const baseClass = `group flex h-9 w-full items-center gap-2.5 rounded-[6px] px-2.5 text-[13px] font-medium transition ${
            isGroupActive
              ? "bg-white/[0.11] text-white"
              : "text-slate-300/85 hover:bg-white/[0.06] hover:text-white"
          }`;

          if (group.to && !onSelect) {
            return (
              <Link
                key={group.id}
                to={group.to}
                className={baseClass}
                aria-current={isGroupActive ? "page" : undefined}
              >
                <GroupIcon
                  size={15}
                  strokeWidth={1.8}
                  className={isGroupActive ? "shrink-0 text-emerald-400" : "shrink-0 text-slate-400 group-hover:text-slate-200"}
                  aria-hidden="true"
                />
                <span className="truncate">{group.label}</span>
              </Link>
            );
          }

          return (
            <button
              key={group.id}
              type="button"
              className={baseClass}
              aria-current={isGroupActive ? "page" : undefined}
              onClick={() => onSelect?.({ id: group.id, label: group.label, to: group.to })}
            >
              <GroupIcon
                size={15}
                strokeWidth={1.8}
                className={isGroupActive ? "shrink-0 text-emerald-400" : "shrink-0 text-slate-400 group-hover:text-slate-200"}
                aria-hidden="true"
              />
              <span className="truncate">{group.label}</span>
            </button>
          );
        }

        return (
          <div key={group.id} className="pt-0.5">
            <button
              type="button"
              onClick={() => toggleGroup(group.id)}
              aria-expanded={isOpen}
              className={`group flex h-9 w-full items-center justify-between gap-2 rounded-[6px] px-2.5 text-[13px] font-medium transition ${
                isGroupActive
                  ? "text-white"
                  : "text-slate-300/85 hover:bg-white/[0.06] hover:text-white"
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <GroupIcon
                  size={15}
                  strokeWidth={1.8}
                  className={isGroupActive ? "shrink-0 text-emerald-400" : "shrink-0 text-slate-400 group-hover:text-slate-200"}
                  aria-hidden="true"
                />
                <span className="truncate">{group.label}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5 text-slate-500">
                {!isOpen && (
                  <span className="font-mono text-[10px] tabular-nums text-slate-500">
                    {group.children!.length}
                  </span>
                )}
                {isOpen ? (
                  <ChevronDown size={13} strokeWidth={2} aria-hidden="true" />
                ) : (
                  <ChevronRight size={13} strokeWidth={2} aria-hidden="true" />
                )}
              </span>
            </button>

            {isOpen && (
              <div className="mt-0.5 ml-[18px] space-y-0.5 border-l border-slate-700/70 pl-2.5 pb-1">
                {group.children!.map((child) => {
                  const isChildActive = child.id === activeId;
                  const childClass = `flex min-h-[32px] w-full items-center justify-between gap-2 rounded-[5px] px-2.5 py-1.5 text-left text-[12.5px] transition ${
                    isChildActive
                      ? "bg-emerald-500/[0.14] font-semibold text-emerald-300"
                      : "font-normal text-slate-400 hover:bg-white/[0.05] hover:text-slate-100"
                  }`;

                  if (child.to && !onSelect) {
                    return (
                      <Link
                        key={child.id}
                        to={child.to}
                        className={childClass}
                        aria-current={isChildActive ? "page" : undefined}
                      >
                        <span className="truncate">{child.label}</span>
                        {child.badge ? (
                          <span className="font-mono text-[10px] text-slate-500">{child.badge}</span>
                        ) : null}
                      </Link>
                    );
                  }

                  return (
                    <button
                      key={child.id}
                      type="button"
                      disabled={child.disabled}
                      className={childClass}
                      aria-current={isChildActive ? "page" : undefined}
                      onClick={() => onSelect?.(child)}
                    >
                      <span className="truncate">{child.label}</span>
                      {child.badge ? (
                        <span className="font-mono text-[10px] text-slate-500">{child.badge}</span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}
