"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { DEFAULT_CUSTOM_LEVEL } from "../../lib/config";
import { DEFAULT_ARENA } from "../../lib/arena";
import { defaultRobotSensorRigId, getRobotProfile } from "../../lib/robots";
import { checkpointArtifact, loadBundledPolicy, type BundledPolicy } from "../../lib/course/checkpoints";
import { discreteActionsForDrive } from "../../lib/discrete-actions";
import type { PolicySnapshot } from "../../lib/policy-snapshot";
import type { ReplayFrame } from "../../lib/types";
import { horizonRadiusMeters } from "../../lib/course/horizon";
import { lessonRunConfig, lessonRunScenario } from "../../lib/course/lesson-runs";
import { firstPrediction, fixedControlValue, lessonRun, lessonSummaryNumbers, runControlValue, sameControlValue, type LessonControlValue, type LessonCopyContext, type LessonDefinition, type LessonRunDefinition, type LessonRunId, type LessonStep } from "../../lib/course/lesson";
import { lessonResults, withRun, type RunHistoryEntry } from "../../lib/course/run-history";
import { gradeMedal, medalChallengeById } from "../../lib/course/medals";
import { COURSE_LESSONS, lessonBySlug } from "../../lib/course/registry";
import { predictionFrame, trainLabel, verdictPick } from "../../lib/course/step-guide";
import { ArenaCanvas } from "../arena-canvas";
import { ArenaStage, StageLayout } from "../stage-layout";
import { ActionPanel } from "./action-panel";
import { CourseFooter } from "./course-footer";
import { CourseHeader } from "./course-header";
import { CourseRail, CourseStrip } from "./course-rail";
import { courseProgress, DEFAULT_ROBOT_NAME } from "./course-progress";
import { DoneCard } from "./done-card";
import { DriveCanvas } from "./drive-canvas";
import { DriveCard } from "./drive-card";
import { FrozenTestCard } from "./frozen-test-card";
import { PracticeTestBars } from "./practice-test-bars";
import { LessonControlInput } from "./lesson-control";
import { NameCard } from "./name-card";
import { PredictionCard } from "./prediction-card";
import { VerdictCard } from "./verdict-card";
import { QuestionCard } from "./question-card";
import { ReplayCaption } from "./replay-caption";
import { RunChart } from "./run-chart";
import { SeedBandChart } from "./seed-band-chart";
import { SpeedGuardCard } from "./speed-guard-card";
import { SuccessCue, successCue } from "./success-cue";
import { SuccessRewardChart } from "./success-reward-chart";
import { TrailFan } from "./trail-fan";
import { UpdateMeter } from "./update-meter";
import { useCheckpointDemo } from "./use-checkpoint-demo";
import { useDrive } from "./use-drive";
import { useFrozenTest } from "./use-frozen-test";
import { useLessonTrainer, type FinishedLessonRun } from "./use-lesson-trainer";
import { useValueMap } from "./use-value-map";
import { ValueMapStage, type ValueMapView } from "./value-map-stage";
import styles from "./course.module.css";

/** An optional run moves through its invitation, the run and the text after it. */
type OptionalPhase = "invite" | "running" | "after";

/** The policy a finished run left for the frozen test: trained here, or bundled when the learner took the speed guard's robot. */
type RunPolicy = { run: LessonRunDefinition; controlValue: LessonControlValue | null; trained: PolicySnapshot | null; bundled: BundledPolicy | null };

export function LessonPlayer({ slug }: { slug: string }) {
  const lesson = lessonBySlug(slug);
  if (!lesson) return null;
  return <Player lesson={lesson} />;
}

/** A robot in the test: its run and, with an algorithm control, the algorithm. */
function robotLabel(lesson: LessonDefinition, run: LessonRunDefinition, value: LessonControlValue | null) {
  return lesson.control?.parameter === "algorithmId" && value !== null ? `${run.label} · ${String(value).toUpperCase()}` : run.label;
}

/** The first run step after `index`, the run a change or a prediction leads to. */
function upcomingRun(lesson: LessonDefinition, index: number) {
  const step = lesson.steps.slice(index + 1).find((entry) => entry.kind === "run");
  return step?.kind === "run" ? lessonRun(lesson, step.run) : null;
}

function Player({ lesson }: { lesson: LessonDefinition }) {
  const firstRun = upcomingRun(lesson, -1)!;
  const firstValue = runControlValue(lesson, firstRun, lesson.control?.suggested ?? null);
  // Lesson 7's runs share the rollout and replay sizes; only the algorithm changes.
  const firstConfig = lessonRunConfig(lesson, firstRun, firstValue);
  const prediction = firstPrediction(lesson);
  const [index, setIndex] = useState(0);
  const [optionalPhase, setOptionalPhase] = useState<OptionalPhase>("invite");
  const [name, setName] = useState(DEFAULT_ROBOT_NAME);
  const [predictions, setPredictions] = useState<Record<string, string>>({});
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [controlValue, setControlValue] = useState<LessonControlValue | null>(firstValue);
  const [history, setHistory] = useState<RunHistoryEntry[]>([]);
  const [nameDraft, setNameDraft] = useState("");
  const [driveAttempt, setDriveAttempt] = useState(0);
  // The bundled checkpoint the arena shows after the learner chose it over a slow run.
  const [trainedFor, setTrainedFor] = useState<BundledPolicy | null>(null);
  // Lesson 7: each run's policy for the frozen test, and whether the test of this visit is done.
  const [runPolicies, setRunPolicies] = useState<Partial<Record<LessonRunId, RunPolicy>>>({});
  const [tested, setTested] = useState(false);
  // Lesson 6: which view the map shows, and whether the map screens' task is done.
  const [mapView, setMapView] = useState<ValueMapView>("values");
  const [mapDone, setMapDone] = useState<Record<number, boolean>>({});
  const trainedRobot = useCheckpointDemo(trainedFor);
  const done = index >= lesson.steps.length;
  const step: LessonStep | null = done ? null : lesson.steps[index];
  // The drive scores with the reward of the run the robot trains first.
  const drive = useDrive(lesson, firstRun, step?.kind === "drive", driveAttempt);

  useEffect(() => {
    // Stored progress is read after hydration so server and first client markup match; reading never writes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setName(courseProgress.read().robotName ?? DEFAULT_ROBOT_NAME);
  }, []);

  const context: LessonCopyContext = useMemo(() => ({ name, predictions, results: lessonResults(history) }), [history, name, predictions]);
  const verdict = step?.kind === "verdict" ? step.verdict(context) : null;

  // Screens the learner skipped or was never offered: the rail marks them skipped, not done.
  const [skipped, setSkipped] = useState<ReadonlySet<number>>(() => new Set());
  /** Moves past `from` (`skip`: without doing it), skipping an optional run that would only repeat a run already made. */
  const advance = useCallback((from: number, skip = false) => {
    let next = from + 1;
    const passedOver = skip ? [from] : [];
    while (next < lesson.steps.length) {
      const candidate = lesson.steps[next];
      if (candidate.kind !== "optional" || candidate.available({ name, predictions, results: lessonResults(history) })) break;
      passedOver.push(next);
      next += 1;
    }
    if (passedOver.length > 0) setSkipped((all) => new Set([...all, ...passedOver]));
    setOptionalPhase("invite");
    setIndex(next);
  }, [history, lesson.steps, name, predictions]);

  const onRunComplete = useCallback((finished: FinishedLessonRun) => {
    setTrainedFor(finished.source?.policy ?? null);
    setRunPolicies((all) => ({ ...all, [finished.run.id]: { run: finished.run, controlValue: finished.controlValue, trained: finished.policy ?? null, bundled: finished.source?.policy ?? null } }));
    setTested(false);
    setHistory((current) => withRun(current, {
      id: finished.run.id,
      label: finished.run.label,
      controlValue: finished.controlValue,
      successRate: finished.progress.successRate,
      meanApproximateKl: finished.progress.meanApproximateKl,
      meanReward: finished.progress.meanReward,
      firstReward: finished.progress.firstReward,
      timeoutShare: finished.progress.timeoutShare,
      sigmaStart: finished.progress.sigmaStart,
      sigmaEnd: finished.progress.sigmaEnd,
      firstGoalTry: finished.progress.firstGoalTry,
      ...(finished.values ? { values: finished.values } : {}),
      points: finished.progress.points,
      sampleBudget: finished.progress.sampleBudget,
      seconds: finished.seconds,
    }));
    setOptionalPhase((phase) => phase === "running" ? "after" : phase);
    setIndex((current) => lesson.steps[current]?.kind === "run" ? current + 1 : current);
  }, [lesson.steps]);
  const valueMapState = useValueMap(lesson);
  const medalChallenge = lesson.medal ? medalChallengeById(lesson.medal) : null;
  const frozenTest = useFrozenTest(lesson.frozenTest, (rates) => {
    setHistory((current) => current.map((entry) => rates[entry.id] === undefined ? entry : { ...entry, frozenTest: rates[entry.id] }));
    setTested(true);
    // Lesson 10's test is the challenge's medal test; a bundled robot earns no medal.
    for (const [id, rate] of Object.entries(rates)) {
      if (medalChallenge && rate !== undefined && runPolicies[id as LessonRunId]?.trained) courseProgress.awardMedal(medalChallenge.id, gradeMedal(medalChallenge, rate));
    }
  });
  const startTest = useCallback(() => {
    const robots = Object.values(runPolicies).flatMap((entry) => {
      if (!entry) return [];
      const { run, controlValue: value, trained, bundled } = entry;
      if (trained) return [{ id: run.id, label: robotLabel(lesson, run, value), artifact: async () => checkpointArtifact(lesson.scenario, lessonRunConfig(lesson, run, value), trained, run.floors) }];
      if (bundled) return [{ id: run.id, label: robotLabel(lesson, run, value), artifact: () => loadBundledPolicy(bundled) }];
      return [];
    });
    frozenTest.start(robots);
  }, [frozenTest, lesson, runPolicies]);
  // The action panel follows the replay frame on screen without re-rendering the lesson.
  const [frameListeners] = useState(() => new Set<(frame: ReplayFrame | null) => void>());
  const onReplayFrame = useCallback((frame: ReplayFrame | null) => frameListeners.forEach((listener) => listener(frame)), [frameListeners]);
  const trainer = useLessonTrainer(lesson, onRunComplete, lesson.valueMap ? valueMapState.summarize : undefined);

  const startLesson = useCallback(() => {
    courseProgress.startLesson(lesson.slug);
  }, [lesson.slug]);

  useEffect(() => {
    if (!done) return;
    const numbers = lessonSummaryNumbers(lesson, lessonResults(history));
    if (numbers) courseProgress.finishLesson(lesson.slug, numbers);
  }, [done, history, lesson]);

  const [lastStart, setLastStart] = useState<{ run: LessonRunDefinition; value: LessonControlValue | null } | null>(null);
  const start = (run: LessonRunDefinition) => {
    const value = runControlValue(lesson, run, controlValue);
    setLastStart({ run, value });
    setTrainedFor(null);
    trainer.startRun(run, value);
  };

  const running = step?.kind === "run" || (step?.kind === "optional" && optionalPhase === "running");
  const meterMarkers = [
    ...history.flatMap((entry) => entry.meanApproximateKl === null || (running && entry.label === trainer.activeRun?.label) ? [] : [{ label: entry.label, approximateKl: entry.meanApproximateKl }]),
    ...(running && trainer.progress?.meanApproximateKl != null ? [{ label: trainer.activeRun?.label ?? "Run", approximateKl: trainer.progress.meanApproximateKl, live: true }] : []),
  ];
  const current = running && trainer.activeRun && trainer.progress
    ? { label: trainer.activeRun.label, points: trainer.progress.points, sampleBudget: trainer.progress.sampleBudget }
    : null;

  /** The primary button of a screen: train the run it leads to, or go on. */
  const nextButton = (enabled: boolean, onLeave?: () => void, label?: string) => {
    const following = lesson.steps[index + 1];
    if (following?.kind === "run") {
      const run = lessonRun(lesson, following.run);
      return <button type="button" className={styles.primary} disabled={!enabled || !trainer.ready} onClick={() => { onLeave?.(); start(run); setIndex(index + 1); }}>{label ?? trainLabel(lesson, run)}</button>;
    }
    return <button type="button" className={styles.primary} disabled={!enabled} onClick={() => { onLeave?.(); advance(index); }}>{label ?? "Next"}</button>;
  };

  const runStatus = (text: string | null, firstGoal?: (tryNumber: number) => string) => {
    const firstGoalTry = trainer.progress?.firstGoalTry ?? null;
    const steps = trainer.progress?.samples ?? 0;
    const budget = trainer.activeRun?.sampleBudget ?? firstRun.sampleBudget;
    return (
      <>
        {text && <p className={styles.runText}>{text}</p>}
        <p className={styles.runStatus} aria-live="polite">
          <strong>{trainer.activeRun?.label}</strong> · {steps.toLocaleString("en-US")} / {budget.toLocaleString("en-US")} steps · {Math.round((trainer.progress?.successRate ?? 0) * 100)} % success
        </p>
        {firstGoal && firstGoalTry !== null && <p className={styles.event} role="status" data-testid="first-goal">{firstGoal(firstGoalTry)}</p>}
        <progress className={styles.runProgress} max={budget} value={steps} aria-label="Training run progress" />
        {trainer.speedGuard && (
          <SpeedGuardCard
            projection={trainer.speedGuard}
            canUseTrainedRobot={trainer.fallbackAvailable}
            onKeepTraining={trainer.keepTraining}
            onUseTrainedRobot={trainer.takeTrainedRobot}
          />
        )}
      </>
    );
  };
  // A run the worker could not finish starts again from scratch; the lesson stays where it is.
  const retry = trainer.error && lastStart
    ? <button type="button" className={styles.primary} disabled={!trainer.ready} onClick={() => { setTrainedFor(null); trainer.startRun(lastStart.run, lastStart.value); }}>Train again</button>
    : null;

  let card: ReactNode = null;
  let primary: ReactNode = null;
  let dataStep: string = step?.kind ?? "done";
  if (step?.kind === "goal") {
    card = <p>{step.text(context)}</p>;
    // A goal followed by a run trains it right away (Lesson 9 predicts on its first result).
    // Only the first goal starts the lesson; a later one (Lesson 5's part 2) sets up the next step.
    primary = index === lesson.steps.findIndex((entry) => entry.kind === "goal") ? nextButton(true, startLesson, "Start the lesson") : nextButton(true);
  } else if (step?.kind === "drive") {
    card = <DriveCard after={step.after} state={drive.state} onStick={drive.setStick} />;
    const toName = (skip: boolean) => { setNameDraft(courseProgress.read().robotName ?? ""); advance(index, skip); };
    primary = drive.state?.done
      ? (
        <>
          <button type="button" className={styles.secondary} onClick={() => setDriveAttempt((attempt) => attempt + 1)}>Drive again</button>
          <button type="button" className={styles.primary} onClick={() => toName(false)}>Next</button>
        </>
      )
      // Without keys or a pointer (a screen reader takes the arrow keys) the try would never end.
      : <button type="button" className={styles.secondary} onClick={() => toName(true)}>Skip the drive</button>;
  } else if (step?.kind === "name") {
    card = <NameCard prompt={step.prompt} value={nameDraft} placeholder={DEFAULT_ROBOT_NAME} onChange={setNameDraft} />;
    primary = (
      <button type="button" className={styles.primary} onClick={() => {
        setName(courseProgress.setRobotName(nameDraft).robotName ?? DEFAULT_ROBOT_NAME);
        advance(index);
      }}>Continue</button>
    );
  } else if (step?.kind === "recall" || step?.kind === "check") {
    const answer = answers[index] ?? null;
    card = <QuestionCard name={`lesson-${step.kind}-${index}`} question={step.question(context)} choices={step.choices} correct={step.answer} feedback={step.feedback(context)} answer={answer} onAnswer={(choice) => setAnswers((all) => ({ ...all, [index]: choice }))} />;
    primary = step.kind === "check"
      ? <button type="button" className={styles.primary} disabled={!answer} onClick={() => advance(index)}>Finish</button>
      : nextButton(answer !== null);
  } else if (step?.kind === "predict") {
    const choice = predictions[step.id] ?? null;
    card = <PredictionCard name={`lesson-prediction-${step.id}`} frame={predictionFrame(lesson, index)} text={step.text(context)} choices={step.choices} choice={choice} onChoose={(id) => setPredictions((all) => ({ ...all, [step.id]: id }))} />;
    primary = nextButton(choice !== null, () => {
      if (choice && step.id === prediction?.id) courseProgress.recordPrediction(lesson.slug, choice);
    });
  } else if (step?.kind === "run") {
    card = runStatus(step.text, step.firstGoal);
    primary = retry;
  } else if (step?.kind === "change" && lesson.control && controlValue !== null) {
    const run = upcomingRun(lesson, index);
    const fixed = run ? fixedControlValue(lesson, run) : null;
    const previous = history.at(-1)?.controlValue ?? firstValue;
    const changed = fixed !== null ? sameControlValue(controlValue, fixed) : !sameControlValue(controlValue, previous);
    card = (
      <>
        <p>{step.text(context)}</p>
        <LessonControlInput control={lesson.control} value={controlValue} required={fixed} onChange={setControlValue} />
      </>
    );
    primary = nextButton(changed);
  } else if (step?.kind === "test") {
    card = (
      <>
        <FrozenTestCard text={step.text(context)} rows={frozenTest.rows} />
        {frozenTest.error && <p className={styles.error} role="alert">{frozenTest.error}</p>}
      </>
    );
    primary = tested
      ? nextButton(true)
      : <button type="button" className={styles.primary} disabled={frozenTest.running} onClick={startTest}>{frozenTest.running ? "Testing…" : frozenTest.error ? "Test again" : "Start the test"}</button>;
  } else if (step?.kind === "band" || step?.kind === "explain") {
    card = <p>{step.text(context)}</p>;
    primary = nextButton(true);
  } else if (step?.kind === "map") {
    card = (
      <>
        <p>{step.text(context)}</p>
        {step.interaction === "routes" && (
          <div className={styles.viewToggle} role="group" aria-label="Map view">
            {(["values", "routes"] as const).map((view) => (
              <button key={view} type="button" aria-pressed={mapView === view} onClick={() => { setMapView(view); if (view === "routes") setMapDone((all) => ({ ...all, [index]: true })); }}>
                {view === "values" ? "Values" : "Routes"}
              </button>
            ))}
          </div>
        )}
      </>
    );
    primary = nextButton(mapDone[index] === true, () => setMapView("values"));
  } else if (step?.kind === "verdict" && verdict) {
    card = <VerdictCard verdict={verdict} pick={verdictPick(lesson, step, verdict, predictions)} />;
    primary = nextButton(true);
  } else if (step?.kind === "optional") {
    const run = lessonRun(lesson, step.run);
    if (optionalPhase === "invite") {
      const value = runControlValue(lesson, run, controlValue);
      card = <p>{step.invitation}</p>;
      primary = (
        <>
          <button type="button" className={styles.secondary} onClick={() => advance(index, true)}>Skip</button>
          <button type="button" className={styles.primary} disabled={!trainer.ready} onClick={() => { start(run); setOptionalPhase("running"); }}>Train {run.label}{value === null ? "" : ` (${String(value)})`}</button>
        </>
      );
    } else if (optionalPhase === "running") {
      dataStep = "run";
      card = runStatus(null);
      primary = retry;
    } else {
      dataStep = "optional-after";
      card = <p>{step.after(context)}</p>;
      primary = <button type="button" className={styles.primary} onClick={() => advance(index)}>Next</button>;
    }
  }

  // The ring follows the run on screen: the one training, the one a verdict or an explain
  // screen talks about, else the next one with the slider's value (Lesson 5's explain and
  // verdict 1 still show run B, not run C).
  const following = step?.kind === "verdict" || step?.kind === "explain" ? null : upcomingRun(lesson, index - 1);
  const ringRun = running && lastStart ? lastStart : following ? { run: following, value: runControlValue(lesson, following, controlValue) } : lastStart;
  const horizon = lesson.horizonRing && ringRun ? horizonRadiusMeters(lessonRunConfig(lesson, ringRun.run, ringRun.value).discountFactor, lesson.robot) : null;
  // The floor follows the same run. A replay is drawn only on the floor it was recorded on:
  // Lesson 5's run B leaves the arena once the detour floor is on show, also while run C starts.
  const floorLevel = ringRun?.run.level ?? null;
  const floorScenario = ringRun ? lessonRunScenario(lesson, ringRun.run) : lesson.scenario;
  const trainerReplay = trainer.replay?.lesson === floorScenario ? trainer.replay : null;

  // While the learner drives or a run plays, a phone keeps the arena and the controls in view.
  const driving = step?.kind === "drive" && !drive.state?.done;
  const bandStep = lesson.steps.findIndex((entry) => entry.kind === "band");
  const bandShown = bandStep >= 0 && (done || index >= bandStep);
  const showMeter = lesson.meter === "update-size" && history.length + (running ? 1 : 0) > 0 && !done;
  // A test on new floors (Lesson 9) puts each tested robot's practice next to its test.
  const firstGoalShown = step?.kind === "run" && step.firstGoal !== undefined && trainer.progress?.firstGoalTry != null;
  const cue = successCue(lesson.number, index, driveAttempt, { done, firstGoalShown, driveReachedGoal: drive.state?.reason === "goal" });
  const nextLesson = COURSE_LESSONS[COURSE_LESSONS.indexOf(lesson) + 1] ?? null;
  const bars = lesson.frozenTest?.floors === "randomized"
    ? history.flatMap((entry) => entry.frozenTest === undefined ? [] : [{ id: entry.id, label: entry.label, practice: entry.successRate, test: entry.frozenTest }])
    : [];
  return (
    <main className={styles.page}>
      <CourseHeader />
      <StageLayout rail="left" className={styles.lesson}>
        <CourseStrip lesson={lesson} index={index} done={done} />
        <ArenaStage
          arena={DEFAULT_ARENA}
          className={styles.arena}
          role="region"
          aria-label="Robot training arena"
          floor={(
            <>
              {step?.kind === "drive" ? <DriveCanvas viewRef={drive.viewRef} /> : <ArenaCanvas
                scenario={floorScenario}
                customLevel={floorLevel ?? DEFAULT_CUSTOM_LEVEL}
                arena={DEFAULT_ARENA}
                robotId={lesson.robot}
                sensorRigId={defaultRobotSensorRigId(lesson.robot)}
                lidarRays={firstConfig.lidarRays}
                replay={trainedFor ? trainedRobot.replay : trainerReplay}
                replayDescription={trainedFor ? "A robot trained for you, driving without learning" : undefined}
                onReplayEnd={trainedFor ? trainedRobot.next : trainer.nextReplay}
                horizonRadiusMeters={horizon}
                onReplayFrame={lesson.actionDisplay ? onReplayFrame : undefined}
              />}
              {lesson.trailFan && trainer.trails.length > 0 && <TrailFan arena={DEFAULT_ARENA} trails={trainer.trails} />}
              {lesson.valueMap && (
                <ValueMapStage
                  arena={DEFAULT_ARENA}
                  state={valueMapState}
                  snapshots={trainer.valueSnapshots}
                  running={running}
                  view={step?.kind === "map" && step.interaction === "routes" ? mapView : "values"}
                  draggable={step?.kind === "map"}
                  onGoalMoved={() => { if (step?.kind === "map" && step.interaction === "drag-goal") setMapDone((all) => ({ ...all, [index]: true })); }}
                />
              )}
            </>
          )}
        >
          {running && trainer.state === "running" && trainer.replay && <ReplayCaption replay={trainer.replay} tries={trainer.progress?.tries ?? 0} />}
          {cue && <SuccessCue key={cue.id} text={cue.text} />}
        </ArenaStage>
        <CourseRail lesson={lesson} index={index} done={done} compact={running ? "run" : driving ? "drive" : null} screen={dataStep} skipped={skipped}>
          {done
            ? <DoneCard title={lesson.title} text={lesson.done} shareText={lesson.shareText(context)} slug={lesson.slug} next={nextLesson} />
            : <div className={styles.screen} data-step={dataStep}>{card}</div>}
          {showMeter && <UpdateMeter markers={meterMarkers} />}
          {bars.length > 0 && lesson.frozenTest && <PracticeTestBars robots={bars} floors={lesson.frozenTest.seeds.length * lesson.frozenTest.tries} />}
          {trainer.error && <p className={styles.error} role="alert">{trainer.error}</p>}
          {lesson.actionDisplay && !trainedFor && <ActionPanel listeners={frameListeners} commands={discreteActionsForDrive(getRobotProfile(lesson.robot).simulationSpec.drive.model)} rolloutSteps={firstConfig.ppoRolloutSteps} replayCapacity={firstConfig.dqnReplayCapacity} />}
          {trainedFor && <p className={styles.trainedFor} role={trainedRobot.error ? "alert" : undefined}>{trainedRobot.error ?? "A robot trained for you ahead of time with the same settings, saved with the site · its numbers were measured then"}</p>}
          {primary && <div className={styles.primaryBar}>{step?.kind === "predict" && !done && !predictions[step.id] && <p className={styles.barHint}>Pick an answer first</p>}{primary}</div>}
        </CourseRail>
        <div className={history.length > 0 || current ? styles.chartStrip : `${styles.chartStrip} ${styles.chartEmpty}`}>
          {lesson.chart === "success-reward"
            ? <SuccessRewardChart history={history} current={current} />
            : lesson.seedBand
              ? <SeedBandChart history={history} current={current} curves={lesson.seedBand} sampleBudget={firstRun.sampleBudget} showBand={bandShown} />
              : <RunChart history={history} current={current} />}
        </div>
      </StageLayout>
      <CourseFooter />
    </main>
  );
}
