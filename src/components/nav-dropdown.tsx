"use client";

import { useEffect, useId, useRef, useState } from "react";
import { CaretDownIcon } from "@phosphor-icons/react";

/** A header entry that opens a short list of links. In the narrow screen's menu the list is simply shown. */
export default function NavDropdown({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useId();

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div className="nav-dropdown" ref={root} onBlur={(event) => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
      <button ref={button} type="button" aria-expanded={open} aria-controls={panel} onClick={() => setOpen((value) => !value)}>
        {label}<CaretDownIcon className="icon" weight="bold" aria-hidden="true" />
      </button>
      <div id={panel} className="nav-dropdown-panel" data-open={open || undefined} onClick={() => setOpen(false)}>{children}</div>
    </div>
  );
}
