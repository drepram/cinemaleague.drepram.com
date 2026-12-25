"use client";

import { QuestionIcon } from "@phosphor-icons/react";
import { useId } from "react";

/** A heading with a question mark. The explanation shows over either of them, through the page's `TipLayer`. */
export default function InfoTip({ heading, label, children }: { heading: React.ReactNode; label: string; children: string }) {
  const id = useId();
  return (
    <div className="info-tip" data-tip={children}>
      {heading}
      <button type="button" aria-label={label} aria-describedby={id}>
        <QuestionIcon className="icon" weight="bold" aria-hidden="true" />
      </button>
      <span className="visually-hidden" id={id}>{children}</span>
    </div>
  );
}
