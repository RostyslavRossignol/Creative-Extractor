"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search } from "lucide-react";

// The room a list may always open to, however narrow its field: a long naming reads in two lines at most.
const PANEL_ROOM = 420;

// body is zoomed on wide screens (globals.css): a fixed layer's px are the zoomed page's, not the screen's.
function layerScale() {
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;left:100px;top:0;width:1px;height:1px;visibility:hidden;pointer-events:none";
  document.body.appendChild(probe);
  const scale = probe.getBoundingClientRect().left / 100;
  probe.remove();
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

/**
 * A dropdown drawn by the page, not by the operating system: opens as wide as its longest option, at most
 * twice the field (never under PANEL_ROOM), and a longer naming wraps. `searchable` puts a search field
 * above a long list (pixels): typed letters or digits narrow it, Enter takes the first option left. An
 * option's `hint` is a second, smaller line under its label.
 */
export type StyledOption = { value: string; label: string; hint?: string };

export default function StyledSelect({ value, options, onChange, disabled, label, placeholder, searchable, searchPlaceholder, emptyText }: {
  value: string;
  options: StyledOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  label: string;
  placeholder?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyText?: string;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!searchable || !needle) return options;
    return options.filter((option) => `${option.label} ${option.hint ?? ""}`.toLocaleLowerCase().includes(needle));
  }, [options, query, searchable]);
  const [position, setPosition] = useState<{ left: number; top?: number; bottom?: number; minWidth: number; maxWidth: number; maxHeight: number } | null>(null);
  const place = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const scale = layerScale();
    const screenWidth = window.innerWidth / scale - 24;
    const screenHeight = window.innerHeight / scale;
    const box = { left: rect.left / scale, top: rect.top / scale, bottom: rect.bottom / scale, width: rect.width / scale };
    const minWidth = Math.min(Math.max(box.width, 220), screenWidth);
    const maxWidth = Math.min(Math.max(minWidth * 2, PANEL_ROOM), screenWidth);
    const left = Math.max(12, box.left);
    const roomBelow = screenHeight - box.bottom;
    const roomAbove = box.top;
    setPosition(roomBelow >= 220 || roomBelow >= roomAbove
      ? { left, top: box.bottom + 6, minWidth, maxWidth, maxHeight: Math.max(120, Math.min(320, roomBelow - 18)) }
      : { left, bottom: screenHeight - box.top + 6, minWidth, maxWidth, maxHeight: Math.max(120, Math.min(320, roomAbove - 18)) });
  }, []);
  // The list's width is known only once drawn: keep it inside the screen's right edge.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!open || !menu || !position) return;
    const scale = layerScale();
    const width = menu.getBoundingClientRect().width / scale;
    menu.style.left = `${Math.max(12, Math.min(position.left, window.innerWidth / scale - width - 12))}px`;
  }, [open, position]);
  useEffect(() => {
    if (!open) return;
    const reposition = () => place();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (triggerRef.current?.contains(target as Node)) return;
      if (menuRef.current?.contains(target as Node)) return;
      setOpen(false);
    };
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open, place]);
  const selected = options.find((option) => option.value === value);
  return <>
    <button ref={triggerRef} type="button" className={`styled-select${open ? " is-open" : ""}`} role="combobox"
      aria-expanded={open} aria-controls={listId} aria-haspopup="listbox" aria-label={label} disabled={disabled} title={selected?.label}
      onClick={() => { if (open) setOpen(false); else { place(); setQuery(""); setOpen(true); } }}>
      <span>{selected?.label ?? placeholder ?? ""}</span><ChevronDown size={16} />
    </button>
    {open && position && createPortal(
      <div ref={menuRef} id={listId} className="styled-select-menu" role="listbox" aria-label={label} style={position}>
        {searchable && <div className="styled-select-search"><Search size={14} />
          <input autoFocus value={query} placeholder={searchPlaceholder} aria-label={searchPlaceholder || label}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter" && shown[0]) { event.preventDefault(); onChange(shown[0].value); setOpen(false); } }} /></div>}
        {searchable && !shown.length && <div className="styled-select-empty">{emptyText}</div>}
        {shown.map((option) => {
          const isSelected = option.value === value;
          return <button key={option.value} type="button" role="option" aria-selected={isSelected}
            className={isSelected ? "is-selected" : undefined}
            onClick={() => { onChange(option.value); setOpen(false); }}>
            <span>{option.label}{option.hint && <small>{option.hint}</small>}</span>{isSelected && <Check size={15} />}
          </button>;
        })}
      </div>, document.body)}
  </>;
}
