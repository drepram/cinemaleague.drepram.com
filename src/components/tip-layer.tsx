"use client";

import { useEffect, useRef, useState } from "react";

const GAP = 8;
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

type Tip = { text: string; target: Element; anchor: Element; follow: boolean };

/**
 * One floating slip for every `data-tip` on the page; "\n" starts a new line. With a mouse it floats after the
 * cursor. From the keyboard or a tap it sits under what was focused or tapped. Mount once.
 */
export default function TipLayer() {
  const [tip, setTip] = useState<Tip | null>(null);
  const cursor = useRef({ x: 0, y: 0 });
  const bubble = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const show = (from: EventTarget | null, follow: boolean) => {
      const target = from instanceof Element ? from.closest("[data-tip]") : null;
      const text = target?.getAttribute("data-tip");
      if (!target || !text) return setTip(null);
      // From the keyboard or a tap, sit by the control itself rather than by a wide wrapper.
      const anchor = !follow && from instanceof Element ? from.closest("[data-tip], button") ?? target : target;
      setTip((current) => (current && current.target === target && current.text === text && current.follow === follow ? current : { text, target, anchor, follow }));
    };
    const onPointer = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      cursor.current = { x: event.clientX, y: event.clientY };
      show(event.target, true);
    };
    const onPointerDown = (event: PointerEvent) => { if (event.pointerType !== "mouse") show(event.target, false); };
    const onFocus = (event: FocusEvent) => { if (event.target instanceof Element && event.target.matches(":focus-visible")) show(event.target, false); };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") setTip(null); };
    // A finger "leaves" the page as soon as it lifts, so only a mouse leaving closes the slip.
    const onLeave = (event: PointerEvent) => { if (event.pointerType === "mouse") setTip(null); };
    // Only the control the slip belongs to closes it: a tap elsewhere blurs the last one after the new slip opens.
    const onBlur = (event: FocusEvent) => setTip((current) => (current && event.target instanceof Node && current.target.contains(event.target) ? null : current));
    document.addEventListener("pointerover", onPointer);
    document.addEventListener("pointermove", onPointer);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("focusin", onFocus);
    document.addEventListener("focusout", onBlur);
    document.addEventListener("keydown", onKeyDown);
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      document.removeEventListener("pointerover", onPointer);
      document.removeEventListener("pointermove", onPointer);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusout", onBlur);
      document.removeEventListener("keydown", onKeyDown);
      document.documentElement.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  // Each frame the slip closes part of the distance to where it belongs, and leans into the movement.
  useEffect(() => {
    if (!tip) return;
    tip.target.classList.add("tip-on");
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let position: { x: number; y: number } | null = null;
    let frame = 0;
    const step = () => {
      const element = bubble.current;
      if (!tip.anchor.isConnected) return setTip(null);
      if (element) {
        const { offsetWidth: width, offsetHeight: height } = element;
        const box = tip.anchor.getBoundingClientRect();
        const from = tip.follow ? { x: cursor.current.x + 14, above: cursor.current.y - 14, below: cursor.current.y + 20 } : { x: box.left - 8, above: box.top - GAP, below: box.bottom + GAP };
        const x = clamp(from.x, GAP, document.documentElement.clientWidth - width - GAP);
        const y = from.below + height + GAP > window.innerHeight ? from.above - height : from.below;
        position = position && !still ? { x: position.x + (x - position.x) * 0.18, y: position.y + (y - position.y) * 0.18 } : { x, y };
        const tilt = still ? 0 : clamp((x - position.x) * 0.12, -7, 7);
        element.style.transform = `translate3d(${position.x}px, ${position.y}px, 0) rotate(${tilt}deg)`;
        element.style.visibility = "visible";
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      tip.target.classList.remove("tip-on");
    };
  }, [tip]);

  // Keyed by target, so moving to another mark pops a new slip.
  return tip && <div className="info-bubble" ref={bubble} aria-hidden="true" key={tip.text}><div>{tip.text}</div></div>;
}
