// The lab's steps per second after a change of floor. The policy and its step count stay, the
// clock starts again, so the rate must count only the steps since the change.
import assert from "node:assert/strict";
import { startTrainerWorker } from "./trainer-worker-harness.ts";

const EPISODES = 20;

const trainer = await startTrainerWorker();
try {
  const ready = await trainer.load();
  await trainer.resume(ready.config, ready.stats);
  await trainer.nextEpisode(ready.stats.sessionId);
  const before = await trainer.pause();
  assert.equal(before.type, "paused");
  assert.ok(before.stats.samples > 0 && before.stats.samplesPerSecond > 0, "the first floor must train");

  const changed = await trainer.request({ type: "lesson", lesson: 3 });
  assert.equal(changed.type, "reset");
  assert.equal(changed.stats.samples, before.stats.samples, "a new floor keeps the policy's step count");
  assert.equal(changed.stats.samplesPerSecond, 0, "no step has run on the new floor yet");

  const started = performance.now();
  await trainer.resume(changed.config, changed.stats);
  // Long enough that starting and pausing hardly count.
  for (let episode = 0; episode < EPISODES; episode += 1) await trainer.nextEpisode(changed.stats.sessionId);
  const after = await trainer.pause();
  assert.equal(after.type, "paused");
  const newSamples = after.stats.samples - before.stats.samples;
  const slowestRate = newSamples / ((performance.now() - started) / 1_000);
  // The worker's clock runs for a little less than the time measured here, never for half of it.
  assert.ok(newSamples > 0 && after.stats.samplesPerSecond >= Math.floor(slowestRate) && after.stats.samplesPerSecond < 2 * slowestRate,
    `${after.stats.samplesPerSecond} steps/s reported, ${newSamples} steps ran at ${slowestRate.toFixed(0)} steps/s or a little faster`);
  console.log(`Training speed passed: ${after.stats.samplesPerSecond} steps/s on the new floor, ${newSamples} of ${after.stats.samples} steps`);
} finally {
  await trainer.close();
}
