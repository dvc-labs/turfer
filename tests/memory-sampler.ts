// Loaded into the server of tests/memory.test.ts (--import), in its
// container: every 20 ms it notes the most heap the server used so far and
// the limit of that heap, as V8 counts them, in /tmp, where the test reads
// them with docker exec. It stands alone, as the test mounts only this file.
import { writeFileSync } from "node:fs";
import { getHeapStatistics } from "node:v8";

let most = 0;
setInterval(() => {
  const { used_heap_size: used, heap_size_limit: limit } = getHeapStatistics();
  if (used <= most) return;
  most = used;
  writeFileSync("/tmp/heap", `${String(most)} ${String(limit)}`);
}, 20).unref();
