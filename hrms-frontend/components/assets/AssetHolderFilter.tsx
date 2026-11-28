"use client";
import { useMemo, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { cn } from "@/lib/utils";

export interface HolderOption { value: string; label: string; sub?: string; count: number }

/** A picked holder: "p:<employee id>" or "d:<department id>". */
export type HolderKey = `p:${string}` | `d:${string}`;

/**
 * "Assigned to" on All Assets (2026-11-28: "filter assigned to … select and search and multiple select"): the people
 * and departments that hold something now, from the asset facets — so it works for anyone who can open All Assets,
 * with or without the Employees directory. Searched here, by name or code; several can be ticked; any of them matches.
 */
export function AssetHolderFilter({ value, onChange, people, departments, className }: {
  value: HolderKey[];
  onChange: (value: HolderKey[]) => void;
  people: HolderOption[];
  departments: HolderOption[];
  className?: string;
}) {
  const [search, setSearch] = useState("");
  const q = search.trim().toLowerCase();
  const match = (o: HolderOption) => !q || o.label.toLowerCase().includes(q) || (o.sub ?? "").toLowerCase().includes(q);
  const groups = useMemo(() => [
    { heading: "People", prefix: "p" as const, items: people.filter(match) },
    { heading: "Departments", prefix: "d" as const, items: departments.filter(match) },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [people, departments, q]);

  const names = new Map<string, string>([
    ...people.map((o) => [`p:${o.value}`, o.label] as [string, string]),
    ...departments.map((o) => [`d:${o.value}`, o.label] as [string, string]),
  ]);
  const label = value.length === 0 ? "Anyone" : value.length === 1 ? (names.get(value[0]) ?? "1 selected") : `${value.length} selected`;
  const toggle = (key: HolderKey) => onChange(value.includes(key) ? value.filter((k) => k !== key) : [...value, key]);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" className={cn("h-9 justify-between font-normal", value.length > 0 && "border-primary/50", className)}>
          <span className="truncate">{label}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput value={search} onValueChange={setSearch} placeholder="Search name or code…" />
          <CommandList className="max-h-72">
            <CommandEmpty>Nobody by that name holds anything.</CommandEmpty>
            {groups.map((g) => g.items.length > 0 && (
              <CommandGroup key={g.heading} heading={g.heading}>
                {g.items.map((o) => {
                  const key = `${g.prefix}:${o.value}` as HolderKey;
                  const on = value.includes(key);
                  return (
                    <CommandItem key={key} value={key} onSelect={() => toggle(key)} className="gap-2">
                      <span className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded border", on ? "border-primary bg-primary text-primary-foreground" : "border-input")}>
                        {on && <Check className="h-3 w-3" />}
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        {o.label}
                        {o.sub ? <span className="ml-1 text-xs text-muted-foreground">{o.sub}</span> : null}
                      </span>
                      <span className="text-xs tabular-nums text-muted-foreground">{o.count}</span>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            ))}
          </CommandList>
          {value.length > 0 && (
            <div className="border-t border-border p-2">
              <Button type="button" size="sm" variant="ghost" className="h-7 w-full" onClick={() => onChange([])}>Clear ({value.length})</Button>
            </div>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  );
}
