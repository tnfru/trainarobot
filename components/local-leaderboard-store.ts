import { createLocalLeaderboard } from "../lib/local-leaderboard";

/** The lab's store. With blocked storage, runs last for the page. */
export const localLeaderboard = createLocalLeaderboard(() => window.localStorage);
