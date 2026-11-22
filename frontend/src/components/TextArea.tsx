import { forwardRef, useCallback, useLayoutEffect, useRef, type TextareaHTMLAttributes } from "react";

interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string;
  /**
   * Grows the box to fit its content (up to its CSS max-height, then it
   * scrolls). Long text, like an AI draft, shows in full instead of hiding
   * behind a small scrolling window.
   */
  autoGrow?: boolean;
  /** Extra classes for the textarea itself (size, text size, min/max height). Appended after the defaults. */
  textareaClassName?: string;
}

const BASE_CLASSES =
  "rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-slate-900 outline-none transition focus:border-deskly-500 focus:ring-2 focus:ring-deskly-500/40";

const TEXT_SIZE = /(^|\s)text-(xs|sm|base|lg|xl|2xl)(\s|$)/;

/**
 * Two font-size classes on one element are resolved by stylesheet order, not
 * class order, so a caller's size must REPLACE the default text-sm rather than
 * sit beside it.
 */
export function textAreaClasses(textareaClassName?: string, className?: string): string {
  const extra = [textareaClassName, className].filter(Boolean).join(" ");
  const defaultSize = TEXT_SIZE.test(extra) ? "" : "text-sm";
  return [BASE_CLASSES, defaultSize, extra].filter(Boolean).join(" ");
}

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextArea(
  { label, id, autoGrow = false, textareaClassName, className, ...textareaProps },
  ref
) {
  const areaId = id ?? label.toLowerCase().replace(/\s+/g, "-");
  const innerRef = useRef<HTMLTextAreaElement | null>(null);

  // Keep both our own ref (for measuring) and the caller's.
  const setRefs = useCallback(
    (el: HTMLTextAreaElement | null) => {
      innerRef.current = el;
      if (typeof ref === "function") ref(el);
      else if (ref) ref.current = el;
    },
    [ref]
  );

  useLayoutEffect(() => {
    if (!autoGrow) return;
    const el = innerRef.current;
    if (!el) return;
    // Reset first so the box can also SHRINK when text is deleted.
    el.style.height = "auto";
    if (el.scrollHeight > 0) el.style.height = `${el.scrollHeight}px`;
  }, [autoGrow, textareaProps.value]);

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={areaId} className="text-sm font-medium text-slate-700">
        {label}
      </label>
      <textarea
        ref={setRefs}
        id={areaId}
        className={textAreaClasses(textareaClassName, className)}
        {...textareaProps}
      />
    </div>
  );
});
