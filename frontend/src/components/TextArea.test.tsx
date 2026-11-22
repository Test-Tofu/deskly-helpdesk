import { createRef, useState } from "react";
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TextArea, textAreaClasses } from "./TextArea.js";

/** jsdom has no layout, so scrollHeight is faked from the text length. */
function fakeScrollHeight(el: HTMLTextAreaElement) {
  Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => 20 + el.value.length });
}

function Controlled({ autoGrow }: { autoGrow?: boolean }) {
  const [value, setValue] = useState("");
  return <TextArea label="Notes" autoGrow={autoGrow} value={value} onChange={(e) => setValue(e.target.value)} />;
}

describe("<TextArea />", () => {
  it("renders a labelled textarea with the default small text", () => {
    render(<TextArea label="Notes" />);
    const area = screen.getByLabelText("Notes");
    expect(area).toHaveClass("text-sm");
  });

  it("forwards its ref", () => {
    const ref = createRef<HTMLTextAreaElement>();
    render(<TextArea label="Notes" ref={ref} />);
    expect(ref.current).toBe(screen.getByLabelText("Notes"));
  });

  it("does not set an inline height unless autoGrow is on", async () => {
    render(<Controlled />);
    const area = screen.getByLabelText("Notes") as HTMLTextAreaElement;
    fakeScrollHeight(area);
    await userEvent.setup().type(area, "hello world");
    expect(area.style.height).toBe("");
  });

  it("autoGrow sizes the box to its content as text is typed, and shrinks it when text is deleted", async () => {
    render(<Controlled autoGrow />);
    const area = screen.getByLabelText("Notes") as HTMLTextAreaElement;
    fakeScrollHeight(area);
    const user = userEvent.setup();

    await user.type(area, "x".repeat(50));
    expect(area.style.height).toBe("70px");

    await user.clear(area);
    await user.type(area, "x".repeat(10));
    expect(area.style.height).toBe("30px");
  });
});

describe("textAreaClasses()", () => {
  it("keeps text-sm by default", () => {
    expect(textAreaClasses()).toContain("text-sm");
  });

  it("replaces (never doubles up) the default size when the caller passes one", () => {
    const classes = textAreaClasses("min-h-[16rem] text-base leading-relaxed");
    expect(classes).toContain("text-base");
    expect(classes).not.toMatch(/(^|\s)text-sm(\s|$)/);
  });

  it("does not mistake text color classes for a size", () => {
    expect(textAreaClasses("text-slate-700")).toContain("text-sm");
  });
});
