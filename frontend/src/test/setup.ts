import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

// RTL's automatic afterEach cleanup only self-registers when Vitest's
// `globals: true` is set; this project deliberately keeps globals off
// (explicit imports everywhere else), so cleanup is wired up by hand here
// instead — without it, every test's rendered DOM piles up across tests in
// the same file and later queries fail with "multiple elements found."
afterEach(() => {
  cleanup();
});
