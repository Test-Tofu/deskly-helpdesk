import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StatCard } from "./StatCard";

// jsdom has no layout engine, so this cannot measure overflow. It pins the two
// classes that stop a long unbroken value (an email) from bleeding out of the
// card: min-w-0 on the card (a grid item will not shrink below its content
// otherwise) and break-words on the value.
describe("StatCard long values", () => {
  const email = "a.very.long.customer.name.with.many.parts@a-company-with-a-long-domain-name.example.com";

  it("lets the card shrink and the value wrap", () => {
    render(<StatCard label="Signed in as" value={email} />);
    const value = screen.getByText(email);
    expect(value.className).toContain("break-words");
    expect(value.parentElement?.className).toContain("min-w-0");
  });

  it("still renders the label and a short value", () => {
    render(<StatCard label="Open tickets" value={7} />);
    expect(screen.getByText("Open tickets")).toBeInTheDocument();
    expect(screen.getByText("7")).toBeInTheDocument();
  });
});
