/**
 * For tests that guard against a runaway computation: the processor time `run` used, in milliseconds. A clock on the
 * wall also counts the time other programs had the processor, so on a busy machine it fails without a fault.
 */
export function cpuTime(run: () => void): number {
  const before = process.cpuUsage();
  run();
  const { user, system } = process.cpuUsage(before);
  return (user + system) / 1000;
}

export async function cpuTimeAsync(run: () => Promise<void>): Promise<number> {
  const before = process.cpuUsage();
  await run();
  const { user, system } = process.cpuUsage(before);
  return (user + system) / 1000;
}
