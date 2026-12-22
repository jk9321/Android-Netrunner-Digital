/**
 * Every smallest mix that brings an ice to the strength an ice trasher needs (RunFacts.trashIce, Arruaceiras Crew):
 * `lowers` trashers' own lowerings (a tag each), the rest lowering counters (Leech). `over`: how far the ice stands above
 * that strength; `lower`: what one own lowering takes; `fresh`: how many are unused this turn; `counters`: the lowering
 * counters held; `charm`: what Devil Charm takes off first (0: not used), and then only mixes that need it.
 * One list for the walk (traversal.ts trashMixes) and the credit readers (iceTrash.ts iceTrashOn).
 */
export function smallestMixes(over: number, lower: number, fresh: number, counters: number, charm: number): { lowers: number; counters: number }[] {
  const out: { lowers: number; counters: number }[] = [];
  for (let lowers = 0; lowers <= fresh; lowers++) {
    const left = over - lowers * lower;
    if (charm && left <= 0) break;
    const spend = Math.max(0, left - charm);
    if (spend <= counters) out.push({ lowers, counters: spend });
    if (!spend) break;
  }
  return out;
}
