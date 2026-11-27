"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

export type Choice = { value: string; label: string };
type Props = {
  label: string;
  searchable?: boolean;
  choices: Choice[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  name?: string;
  required?: boolean;
};

export default function Dropdown({
  label,
  searchable = true,
  choices,
  value,
  defaultValue,
  onChange,
  name,
  required,
  placeholder = "Choose an option",
}: Props) {
  const [local, setLocal] = useState(defaultValue ?? choices[0]?.value ?? "");
  const selected = value ?? local;
  const current = choices.find((option) => option.value === selected);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeValue, setActive] = useState<string | null>(null);
  const [position, setPosition] = useState({
    left: 0,
    top: 0,
    width: 0,
    maxHeight: 240,
  });
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const matches = choices.filter((o) =>
    o.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  const active = Math.max(
    0,
    matches.findIndex((o) => o.value === activeValue),
  );
  const target =
    input.current?.closest("dialog") ?? (open ? document.body : null);

  function expand() {
    setQuery("");
    setActive(selected);
    setOpen(true);
  }
  function choose(option: Choice) {
    setLocal(option.value);
    if (selected !== option.value) onChange?.(option.value);
    setOpen(false);
  }

  useEffect(() => {
    input.current?.setCustomValidity(
      required && !current?.value ? "Choose an available option." : "",
    );
  }, [required, current?.value]);

  useLayoutEffect(() => {
    if (!open) return;
    function place() {
      if (!input.current) return;
      const box = input.current.getBoundingClientRect();
      const width = Math.min(Math.max(box.width, 160), window.innerWidth - 16);
      const below = window.innerHeight - box.bottom - 12;
      const above = box.top - 12;
      const up = below < 180 && above > below;
      const maxHeight = Math.min(250, Math.max(40, up ? above : below));
      const height = Math.min(
        list.current?.scrollHeight ?? maxHeight,
        maxHeight,
      );
      setPosition({
        left: Math.min(Math.max(8, box.left), window.innerWidth - width - 8),
        top: up ? box.top - height - 5 : box.bottom + 5,
        width,
        maxHeight,
      });
    }
    place();
    const moved = (e: Event) => {
      if (e.target !== list.current) place();
    };
    const outside = (e: PointerEvent) => {
      if (
        e.target !== input.current &&
        !list.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    window.addEventListener("scroll", moved, true);
    window.addEventListener("resize", place);
    document.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("scroll", moved, true);
      window.removeEventListener("resize", place);
      document.removeEventListener("pointerdown", outside);
    };
  }, [open, matches.length]);

  useLayoutEffect(() => {
    const menu = list.current;
    const option = menu?.children[active] as HTMLElement | undefined;
    if (!menu || !option) return;
    if (option.offsetTop < menu.scrollTop) menu.scrollTop = option.offsetTop;
    else if (
      option.offsetTop + option.offsetHeight >
      menu.scrollTop + menu.clientHeight
    )
      menu.scrollTop =
        option.offsetTop + option.offsetHeight - menu.clientHeight;
  }, [active, open, query]);

  return (
    <span className="dropdown">
      {name && <input type="hidden" name={name} value={current?.value ?? ""} />}
      <input
        ref={input}
        role="combobox"
        readOnly={!searchable}
        inputMode={searchable ? undefined : "none"}
        type="text"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-autocomplete={searchable ? "list" : "none"}
        aria-required={required}
        aria-activedescendant={
          open && matches.length ? id + "-" + active : undefined
        }
        value={open && searchable ? query : (current?.label ?? "")}
        placeholder={open ? "Type to filter…" : placeholder}
        onFocus={(e) => {
          if (searchable) e.currentTarget.select();
        }}
        onClick={() => {
          if (!open) expand();
          else if (!searchable) setOpen(false);
        }}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          if (!searchable) return;
          setQuery(e.target.value);
          setActive(null);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape" && open) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
            if (searchable) input.current?.select();
          } else if (e.key === "Tab" && open) {
            if (!e.shiftKey && matches[active]) choose(matches[active]);
            else setOpen(false);
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (!open) expand();
            else if (matches[active]) choose(matches[active]);
          } else if (["ArrowDown", "ArrowUp"].includes(e.key)) {
            e.preventDefault();
            if (!open) expand();
            else if (matches.length) {
              const next =
                (active + (e.key === "ArrowDown" ? 1 : -1) + matches.length) %
                matches.length;
              setActive(matches[next].value);
            }
          } else if (
            open &&
            matches.length &&
            (e.key === "Home" || e.key === "End")
          ) {
            e.preventDefault();
            setActive(matches[e.key === "Home" ? 0 : matches.length - 1].value);
          } else if (
            !open &&
            e.key.length === 1 &&
            !e.metaKey &&
            !e.ctrlKey &&
            !e.altKey
          ) {
            if (e.key === " ") {
              e.preventDefault();
              expand();
            } else if (searchable) input.current?.select();
          }
        }}
      />
      <ChevronDown aria-hidden="true" size={14} />
      {open &&
        target &&
        createPortal(
          <div
            ref={list}
            role="listbox"
            id={id}
            aria-label={label}
            className="dropdown-list"
            style={position}
          >
            {matches.map((o, i) => (
              <div
                className={
                  "dropdown-option" + (i === active ? " highlighted" : "")
                }
                key={o.value}
                role="option"
                aria-selected={o.value === selected}
                id={id + "-" + i}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(o)}
              >
                <span>{o.label}</span>
                {o.value === selected && <Check size={15} aria-hidden="true" />}
              </div>
            ))}
            {!matches.length && (
              <div className="dropdown-empty" role="presentation">
                No matches
              </div>
            )}
          </div>,
          target,
        )}
    </span>
  );
}
export function choices(labels: string[]): Choice[] {
  return labels.map((label) => ({ value: label, label }));
}
export function namedChoices(rows: { id: string; name: string }[]): Choice[] {
  return rows.map((row) => ({ value: row.id, label: row.name }));
}
