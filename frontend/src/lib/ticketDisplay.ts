import type { TicketPriority, TicketStatus } from "./tickets.js";

export const STATUS_COLUMNS: { status: TicketStatus; label: string }[] = [
  { status: "OPEN", label: "Open" },
  { status: "PENDING", label: "Pending" },
  { status: "RESOLVED", label: "Resolved" },
  { status: "CLOSED", label: "Closed" }
];

export const PRIORITY_ORDER: TicketPriority[] = ["URGENT", "HIGH", "MEDIUM", "LOW"];

export const PRIORITY_LABEL: Record<TicketPriority, string> = {
  URGENT: "Urgent",
  HIGH: "High",
  MEDIUM: "Medium",
  LOW: "Low"
};

export const PRIORITY_BADGE_VARIANT: Record<TicketPriority, "success" | "warning" | "danger" | "neutral"> = {
  URGENT: "danger",
  HIGH: "warning",
  MEDIUM: "neutral",
  LOW: "success"
};

export const STATUS_LABEL: Record<TicketStatus, string> = {
  OPEN: "Open",
  PENDING: "Pending",
  RESOLVED: "Resolved",
  CLOSED: "Closed"
};
