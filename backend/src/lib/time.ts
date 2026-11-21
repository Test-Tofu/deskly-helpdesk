/** First instant of the current calendar month, in server-local time. Used to scope "usage this month" queries (admin panel usage, billing plan usage). */
export function startOfCurrentMonth(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
}
