import { z } from "zod";

export const draftParamsSchema = z.object({
  id: z.string().uuid()
});
