/* Library edits that must outlive a reload. Real parts are saved in orca2d; sample parts only change in memory. */
import type { Orca2dClient } from '../../api/client';
import type { Part } from '../../data/types';

/** Star or unstar a part (PATCH favorite). Reverts and calls `failed` when orca2d refuses. */
export function setFavorite(client: Orca2dClient | null, p: Part, on: boolean, refresh: () => void, failed?: () => void) {
  p.favorite = on; refresh();
  if (!p.real || !client) return;
  client.updatePart(p.id, { favorite: on }).catch(() => { p.favorite = !on; refresh(); failed?.(); });
}

/** Move parts into a collection: add to the new one, take out of the one each part showed under. */
export async function moveToCollection(client: Orca2dClient | null, parts: Part[], collectionId: string, refresh: () => void): Promise<number> {
  const moves = parts.filter((p) => p.collection !== collectionId);
  const before = new Map(moves.map((p) => [p, p.collection]));
  moves.forEach((p) => { p.collection = collectionId; p.inbox = false; });
  refresh();
  if (!client || !/^\d+$/.test(collectionId)) return moves.length;
  let failed = 0;
  await Promise.all(moves.filter((p) => p.real).map(async (p) => {
    try {
      await client.post(`/api/v1/collections/${collectionId}/parts/${p.id}`);
      const old = before.get(p);
      if (old && /^\d+$/.test(old)) await client.request('DELETE', `/api/v1/collections/${old}/parts/${p.id}`).catch(() => {});
    } catch { p.collection = before.get(p) ?? null; failed++; }
  }));
  if (failed) refresh();
  return moves.length - failed;
}
