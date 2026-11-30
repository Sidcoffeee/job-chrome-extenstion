import { z } from 'zod';

// Extension pages run under a CSP without 'unsafe-eval'; keep Zod off its JIT path.
z.config({ jitless: true });

const nullableNumber = (desc: string) => z.number().nonnegative().nullable().optional().describe(desc);
const nullableBool = (desc: string) => z.boolean().nullable().optional().describe(desc);

export const SkillSchema = z.object({
  name: z.string().min(1).describe('Skill or tool, e.g. "SQL", "Figma", "A/B testing"'),
  years: z.number().nonnegative().max(50).describe('Years of hands-on use; answers "years of experience with X" questions'),
});

export const AchievementSchema = z.object({
  title: z.string().min(1).describe('Short name, e.g. "UPI autopay checkout revamp"'),
  context: z.string().optional().describe('Situation / problem'),
  action: z.string().min(1).describe('What you did'),
  result: z.string().min(1).describe('Outcome'),
  metrics: z.array(z.string()).default([]).describe('Quantified results, e.g. "+18% conversion"'),
  tags: z.array(z.string()).default([]).describe('Themes used to pick a story, e.g. "ai", "growth", "ownership"'),
});

export const EducationSchema = z.object({
  degree: z.string().min(1),
  institution: z.string().min(1),
  year: z.number().int().min(1950).max(2100).optional(),
});

export const ProfileSchema = z
  .object({
    name: z.string().min(1).describe('Full name as it should appear on forms'),
    phone: z
      .string()
      .regex(/^\+?[0-9 ()-]{7,20}$/, 'should look like a phone number, e.g. "+91 98765 43210"')
      .describe('Phone with country code'),
    email: z.email('should be a valid email address'),
    location: z.object({
      city: z.string().min(1).describe('Current city, e.g. "Bengaluru"'),
      state: z.string().optional(),
      country: z.string().default('India'),
    }),
    currentCompany: z.string().min(1),
    currentRole: z.string().min(1),
    yearsOfExperience: z.number().nonnegative().max(50).describe('Total professional experience in years, e.g. 2.5'),
    currentCtcLpa: nullableNumber('Current CTC in lakhs per annum. null = leave blank on forms'),
    expectedCtcLpa: nullableNumber('Expected CTC in lakhs per annum. null = leave blank on forms'),
    noticePeriodDays: z
      .number()
      .int()
      .nonnegative()
      .nullable()
      .optional()
      .describe('Notice period in days. null = leave blank on forms'),
    gender: z.string().nullable().optional().describe('Exactly as you want it filled. null = leave blank on forms'),
    linkedinUrl: z.url('should be a full URL, e.g. "https://www.linkedin.com/in/you"').optional(),
    portfolioUrl: z.url('should be a full URL').optional(),
    sectors: z.array(z.string()).default([]).describe('Sectors you have worked in, e.g. "Fintech", "B2B SaaS"'),
    skills: z.array(SkillSchema).default([]),
    achievements: z
      .array(AchievementSchema)
      .min(3, 'add at least 3 achievement stories')
      .max(6, 'keep it to at most 6 achievement stories'),
    education: z.array(EducationSchema).default([]),
    relocation: z
      .object({
        willingToRelocate: nullableBool('null = leave blank on forms'),
        preferredCities: z.array(z.string()).default([]),
        hybridOk: nullableBool('Okay with hybrid work. null = leave blank'),
        remoteOk: nullableBool('Okay with remote work. null = leave blank'),
      })
      .default({ preferredCities: [] }),
  })
  .describe('JobHunter profile. The only facts the extension (and its local LLM) may use about you.');

export type Profile = z.infer<typeof ProfileSchema>;
