/**
 * ROK-2420 AC17 (review MINOR-1) — walks every response root that carries a member DTO, so an
 * inline member shape or a newly added member schema that still requires a legacy Discord field
 * fails here, not in an open tab after S5. Inventory 16-18 stay required until S3b (Lead option b).
 */
import { describe, it, expect } from 'vitest';
import type { z } from 'zod';
import * as contract from '@raid-ledger/contract';
import * as viewer from './viewer-event-schemas';

const LEGACY = ['discordId', 'discordUserId', 'discordAvatarHash'] as const;

const DEFERRED_TO_S3B: ReadonlySet<unknown> = new Set([
    contract.MatchDetailResponseSchema.shape.members.element,
    contract.SchedulePollResponseSchema.shape.slots.element.shape.votes.element,
    contract.ScheduleVoteVoterSchema,
]);

type Def = Record<string, unknown> & { type?: string; shape?: Record<string, z.ZodType>; getter?: () => unknown };
const isZod = (v: unknown): v is z.ZodType => typeof v === 'object' && v !== null && '_zod' in v;
const defOf = (s: z.ZodType): Def => (s as unknown as { _zod: { def: Def } })._zod.def;

function childrenOf(def: Def): Array<[string, unknown]> {
    const out: Array<[string, unknown]> = [];
    for (const [k, v] of Object.entries(def)) {
        if (isZod(v)) out.push([k, v]);
        else if (Array.isArray(v)) v.forEach((x, i) => isZod(x) && out.push([`${k}[${i}]`, x]));
    }
    if (def.type === 'object' && def.shape) out.push(...Object.entries(def.shape));
    if (def.type === 'lazy' && def.getter) out.push(['lazy', def.getter()]);
    return out;
}

/** Every object node under `root`: whether it is member-shaped, and which legacy keys it still requires. */
function walk(root: z.ZodType): { members: number; required: string[] } {
    const seen = new Set<unknown>();
    const result = { members: 0, required: [] as string[] };
    const visit = (node: unknown, path: string): void => {
        if (!isZod(node) || seen.has(node)) return;
        seen.add(node);
        if (DEFERRED_TO_S3B.has(node)) {
            result.members += 1;
            return;
        }
        const def = defOf(node);
        const shape = def.type === 'object' ? def.shape : undefined;
        if (shape && 'discordAvatarUrl' in shape) result.members += 1;
        for (const key of LEGACY) {
            if (shape?.[key] && !shape[key].safeParse(undefined).success) result.required.push(`${path}.${key}`);
        }
        for (const [k, child] of childrenOf(def)) visit(child, `${path}.${k}`);
    };
    visit(root, '$');
    return result;
}

const candidates: Array<[string, z.ZodType]> = Object.entries({ ...contract, ...viewer }).flatMap(
    ([name, value]: [string, unknown]): Array<[string, z.ZodType]> =>
        name.endsWith('Schema') && isZod(value) ? [[name, value]] : [],
);
const ROOTS = candidates.filter(([, schema]) => walk(schema).members > 0);

describe('member-carrying response roots tolerate absent legacy Discord fields (ROK-2420 AC17)', () => {
    it('finds the roots the web parses (the walk is not vacuous)', () => {
        const names = ROOTS.map(([name]) => name);
        expect(names).toEqual(expect.arrayContaining([
            'ViewerEventRosterSchema', 'ViewerEventDetailResponseSchema', 'EventDetailResponseSchema',
            'SignupResponseSchema', 'MatchDetailResponseSchema', 'SchedulePollResponseSchema', 'UserProfileSchema',
        ]));
    });

    it.each(ROOTS)('%s requires no legacy Discord key anywhere below it', (_name, schema) => {
        expect(walk(schema).required).toEqual([]);
    });
});
