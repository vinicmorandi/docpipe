import { z } from 'zod';

/** Currículo — ver receipt.schema.ts para a convenção LlmSchema × ExtractionSchema. */
export const resumeLlmSchema = z.object({
  fullName: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  location: z.string().nullable(),
  /** Resumo/objetivo profissional, quando presente. */
  summary: z.string().nullable(),
  skills: z.array(z.string()),
  experience: z.array(
    z.object({
      company: z.string().nullable(),
      title: z.string().nullable(),
      /** Início no formato YYYY-MM (ou YYYY se só o ano constar). */
      startDate: z.string().nullable(),
      /** Fim no mesmo formato; null quando é o emprego atual. */
      endDate: z.string().nullable(),
    }),
  ),
  education: z.array(
    z.object({
      institution: z.string().nullable(),
      degree: z.string().nullable(),
      year: z.number().nullable(),
    }),
  ),
});

export const resumeExtractionSchema = resumeLlmSchema.extend({
  email: z.string().email('email inválido').nullable(),
});

export const resumeConfidencesSchema = z.object({
  fullName: z.number(),
  email: z.number(),
  phone: z.number(),
  location: z.number(),
  summary: z.number(),
  skills: z.number(),
  experience: z.number(),
  education: z.number(),
});

export type ResumeExtraction = z.infer<typeof resumeExtractionSchema>;
