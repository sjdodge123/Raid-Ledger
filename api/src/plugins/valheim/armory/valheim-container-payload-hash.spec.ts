/**
 * ROK-2335 — the containers payload hash: stable over what the importer
 * writes (containers + stacks), blind to per-scan header fields and to the
 * order the mod happens to send containers or stacks in.
 */
import {
  ValheimContainersMessageSchema,
  type ValheimContainersMessage,
} from '@raid-ledger/contract';
import { nonEmpty } from '../../../common/testing/narrow';
import { loadValheimFixture } from '../link/ingest/valheim-link-ingest.testing';
import {
  toContainerRows,
  toStackRows,
} from './valheim-armory-containers.import';
import { containersPayloadHash } from './valheim-container-payload-hash';

const fixture = (): ValheimContainersMessage =>
  ValheimContainersMessageSchema.parse(loadValheimFixture('containers-basic'));

/** A copy of `msg` with the first container's stacks edited by `edit`. */
function withFirstItems(
  msg: ValheimContainersMessage,
  edit: (
    items: ValheimContainersMessage['containers'][number]['items'],
  ) => ValheimContainersMessage['containers'][number]['items'],
): ValheimContainersMessage {
  const [first, ...rest] = msg.containers;
  if (!first) throw new Error('fixture has no containers');
  return {
    ...msg,
    containers: [{ ...first, items: edit(first.items) }, ...rest],
  };
}

type Container = ValheimContainersMessage['containers'][number];
type Stack = Container['items'][number];

/**
 * One single-field edit per column `toContainerRows` writes from the message
 * (key = row column = message field). The coverage test below pins these keys
 * to the mapper's output, so a new mapped column must get an edit here, and
 * that edit only passes once `containerLine` hashes it (then bump HASH_VERSION).
 */
const CONTAINER_EDITS: Record<string, (c: Container) => Container> = {
  prefab: (c) => ({ ...c, prefab: `${c.prefab}_moved` }),
  x: (c) => ({ ...c, x: c.x + 1 }),
  y: (c) => ({ ...c, y: c.y + 1 }),
  z: (c) => ({ ...c, z: c.z + 1 }),
  creatorPlayerId: (c) => ({ ...c, creatorPlayerId: `${c.creatorPlayerId}7` }),
  privacy: (c) => ({
    ...c,
    privacy: c.privacy === 'private' ? 'public' : 'private',
  }),
  vehicle: (c) => ({ ...c, vehicle: !c.vehicle }),
  slots: (c) => ({ ...c, slots: c.slots + 1 }),
  usedSlots: (c) => ({ ...c, usedSlots: c.usedSlots + 1 }),
  unreadable: (c) => ({ ...c, unreadable: !c.unreadable }),
  omittedEntries: (c) => ({ ...c, omittedEntries: c.omittedEntries + 1 }),
};
/** Same, per column `toStackRows` writes. */
const STACK_EDITS: Record<string, (s: Stack) => Stack> = {
  prefab: (s) => ({ ...s, prefab: `${s.prefab}_other` }),
  quality: (s) => ({ ...s, quality: s.quality + 1 }),
  stack: (s) => ({ ...s, stack: s.stack + 1 }),
};
/**
 * Mapped columns the hash deliberately leaves out: the scan/server/container
 * ids are constant for (or assigned by) the scan row, and `publicKey` derives
 * from `worldUid` + the identity columns, all of which are hashed.
 */
const CONTAINER_UNHASHED = ['scanId', 'pelicanServerId', 'publicKey'];
const STACK_UNHASHED = ['containerId'];

/** A copy of `msg` with its first container replaced by `edit(first)`. */
function withFirstContainer(
  msg: ValheimContainersMessage,
  edit: (c: Container) => Container,
): ValheimContainersMessage {
  const [first, ...rest] = nonEmpty(msg.containers, 'containers');
  return { ...msg, containers: [edit(first), ...rest] };
}

/** The first container row / first stack row the mappers build for `msg`. */
function firstRows(msg: ValheimContainersMessage): {
  container: object;
  stack: object;
} {
  const rows = toContainerRows(msg, 1, 1);
  const inserted = rows.map((r, i) => ({ id: i + 1, publicKey: r.publicKey }));
  return {
    container: nonEmpty(rows, 'container rows')[0],
    stack: nonEmpty(toStackRows(msg, inserted), 'stack rows')[0],
  };
}

/** A mapped row's column value, read without widening the row type. */
const columnOf = (row: object, key: string): unknown =>
  new Map(Object.entries(row)).get(key);

describe('containersPayloadHash (ROK-2335)', () => {
  it('is a 64-character lowercase sha256 hex digest', () => {
    expect(containersPayloadHash(fixture())).toMatch(/^[0-9a-f]{64}$/);
  });

  it('ignores the per-scan header: capturedAt, gameVersion, omitted counts', () => {
    const msg = fixture();
    expect(
      containersPayloadHash({
        ...msg,
        capturedAt: '2026-12-01T00:00:00Z',
        gameVersion: '9.9.9',
        omittedShared: 4,
        omittedPrivate: 7,
      }),
    ).toBe(containersPayloadHash(msg));
  });

  it('ignores the order of containers and of stacks inside a container', () => {
    const msg = fixture();
    const reordered = withFirstItems(
      { ...msg, containers: [...msg.containers].reverse() },
      (items) => [...items].reverse(),
    );
    expect(containersPayloadHash(reordered)).toBe(containersPayloadHash(msg));
  });

  it('changes when a stack size changes', () => {
    const msg = fixture();
    const edited = withFirstItems(msg, (items) =>
      items.map((s, i) => (i === 0 ? { ...s, stack: s.stack + 1 } : s)),
    );
    expect(containersPayloadHash(edited)).not.toBe(containersPayloadHash(msg));
  });

  it('changes when a container field the importer stores changes', () => {
    const msg = fixture();
    const [first, ...rest] = msg.containers;
    if (!first) throw new Error('fixture has no containers');
    const moved = {
      ...msg,
      containers: [{ ...first, usedSlots: 0, items: [] }, ...rest],
    };
    expect(containersPayloadHash(moved)).not.toBe(containersPayloadHash(msg));
    const empty = { ...msg, containers: [] };
    expect(containersPayloadHash(empty)).not.toBe(containersPayloadHash(msg));
  });

  it.each(Object.keys(CONTAINER_EDITS))(
    'changes when only the container column %s changes',
    (field) => {
      const msg = fixture();
      const edit = CONTAINER_EDITS[field] ?? ((c: Container) => c);
      const edited = withFirstContainer(msg, edit);
      const base = firstRows(msg).container;
      // the edit really lands on the mapped column, not somewhere unstored
      expect(columnOf(firstRows(edited).container, field)).not.toEqual(
        columnOf(base, field),
      );
      expect(containersPayloadHash(edited)).not.toBe(
        containersPayloadHash(msg),
      );
    },
  );

  it.each(Object.keys(STACK_EDITS))(
    'changes when only the stack column %s changes',
    (field) => {
      const msg = fixture();
      const edit = STACK_EDITS[field] ?? ((s: Stack) => s);
      const edited = withFirstItems(msg, (items) =>
        items.map((s, i) => (i === 0 ? edit(s) : s)),
      );
      expect(columnOf(firstRows(edited).stack, field)).not.toEqual(
        columnOf(firstRows(msg).stack, field),
      );
      expect(containersPayloadHash(edited)).not.toBe(
        containersPayloadHash(msg),
      );
    },
  );

  it('covers every column the row mappers write (or excludes it on purpose)', () => {
    const { container, stack } = firstRows(fixture());
    const hint =
      'new mapped column: add an edit above, hash it, bump HASH_VERSION';
    expect({ hint, keys: Object.keys(container).sort() }).toEqual({
      hint,
      keys: [...CONTAINER_UNHASHED, ...Object.keys(CONTAINER_EDITS)].sort(),
    });
    expect({ hint, keys: Object.keys(stack).sort() }).toEqual({
      hint,
      keys: [...STACK_UNHASHED, ...Object.keys(STACK_EDITS)].sort(),
    });
  });

  it('changes per world', () => {
    const msg = fixture();
    expect(containersPayloadHash({ ...msg, worldUid: '42' })).not.toBe(
      containersPayloadHash(msg),
    );
  });
});
