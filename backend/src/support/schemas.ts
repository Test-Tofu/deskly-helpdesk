import { z } from "zod";

export const createSupportMessageSchema = z.object({
  subject: z.string().trim().min(3).max(150),
  body: z.string().trim().min(10).max(4000)
});

export type CreateSupportMessageInput = z.infer<typeof createSupportMessageSchema>;
