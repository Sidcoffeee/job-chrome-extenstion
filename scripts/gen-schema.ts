// Regenerates docs/profile.schema.json from the Zod schema (the single source of truth).
import { writeFileSync } from 'node:fs';
import { z } from 'zod';
import { ProfileSchema } from '../src/profile/schema';

const schema = { ...z.toJSONSchema(ProfileSchema, { io: 'input' }), $id: 'jobhunter/profile.schema.json', title: 'JobHunter profile' };
writeFileSync(new URL('../docs/profile.schema.json', import.meta.url), JSON.stringify(schema, null, 2) + '\n');
console.log('wrote docs/profile.schema.json');
