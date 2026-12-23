import "server-only";
import { z } from "zod";
import { MARK_KINDS, MARK_LEVELS, MAX_POINTS, SAMPLE_TYPES, SURFACES } from "../plans";

const share = z.number().min(0).max(1).transform((n) => Math.round(n * 1e5) / 1e5);
const points = z.array(z.tuple([share, share])).min(2).max(MAX_POINTS);
const fields = {
  surface: z.enum(SURFACES),
  level: z.enum(MARK_LEVELS),
  sampleType: z.enum(SAMPLE_TYPES).nullable(),
  points,
  value: z.number().min(0).max(100).transform((n) => Math.round(n * 10) / 10).nullable(),
  room: z.string().trim().max(80),
  note: z.string().trim().max(500),
};

export const NewMarkBody = z.object({
  /** Made by the browser, so a mark sent twice on a bad connection is stored once. */
  id: z.string().regex(/^[\w-]{16}$/),
  kind: z.enum(MARK_KINDS),
  surface: fields.surface.default("floor"),
  level: fields.level.default("none"),
  sampleType: fields.sampleType.default(null),
  points,
  value: fields.value.default(null),
  room: fields.room.default(""),
  note: fields.note.default(""),
});
export const MarkPatchBody = z.object(fields).partial();
