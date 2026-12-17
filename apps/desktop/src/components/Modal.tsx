import { useEffect, useId, type ReactNode } from "react";

/** Open modals, innermost last: only it reacts to Escape. */
const stack: string[] = [];

export function Modal({
  title,
  onClose,
  children,
  wide = false,
  className,
  bare = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  className?: string;
  /** No title heading: the content draws its own (named for screen readers by `title`). */
  bare?: boolean;
}) {
  const id = useId();
  useEffect(() => {
    stack.push(id);
    return () => {
      stack.splice(stack.indexOf(id), 1);
    };
  }, [id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && stack[stack.length - 1] === id) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [id, onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? " wide" : ""}${className ? ` ${className}` : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        {!bare && <h2>{title}</h2>}
        {children}
      </div>
    </div>
  );
}
