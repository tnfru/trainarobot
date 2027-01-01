// The robots: sizes with a source for each, sensors, and how they are drawn.
import { RobotEnvironment } from "../lib/environment.ts";
import { robotCanvasTransform, transformRobotPoint } from "../lib/geometry.ts";
import {
  DEFAULT_ROBOT_ID,
  defaultRobotSensorRigId,
  getRobotProfile,
  getRobotSensorRig,
  normalizeRobotId,
  POLICY_ACTION_ORDER,
  POLICY_CONTROL_HZ,
  POLICY_OBSERVATION_ORDER,
  ROBOT_IDS,
  ROBOT_PROFILE_LIST,
  ROBOT_RENDER_STYLES,
  robotCollisionRadius,
  robotFootprintDimensions,
  robotProfileProblems,
  robotRenderFitsFootprint,
  robotSelectionProblems,
} from "../lib/robots.ts";

const driveLevel = { robot: { x: 0.5, y: 0.5 }, goal: { x: 0.9, y: 0.5 }, obstacles: [] };

const wideCanvasTransform = robotCanvasTransform(800, 400, Math.PI / 2);
const forwardOnWideCanvas = transformRobotPoint(wideCanvasTransform, 0.1, 0);
const lateralOnWideCanvas = transformRobotPoint(wideCanvasTransform, 0, 0.05);
const wideCanvasScale = Math.sqrt(800 * 400);
if (Math.abs(forwardOnWideCanvas.x) > 1e-9
  || Math.abs(forwardOnWideCanvas.y - wideCanvasScale * 0.1) > 1e-9
  || Math.abs(lateralOnWideCanvas.x + wideCanvasScale * 0.05) > 1e-9
  || Math.abs(lateralOnWideCanvas.y) > 1e-9) {
  throw new Error("Robot footprint transform assumed a square canvas");
}
const transformedAspectLength = Math.hypot(forwardOnWideCanvas.x, forwardOnWideCanvas.y);
const transformedAspectWidth = Math.hypot(lateralOnWideCanvas.x, lateralOnWideCanvas.y);
if (Math.abs(transformedAspectLength / transformedAspectWidth - 2) > 1e-12) {
  throw new Error("Robot footprint transform distorted its local aspect ratio");
}

for (const profile of ROBOT_PROFILE_LIST) {
  const footprint = robotFootprintDimensions(profile);
  const transform = robotCanvasTransform(920, 510, 0.73);
  const renderedLength = transformRobotPoint(transform, footprint.length, 0);
  const renderedWidth = transformRobotPoint(transform, 0, footprint.width);
  const lengthPixels = Math.hypot(renderedLength.x, renderedLength.y);
  const widthPixels = Math.hypot(renderedWidth.x, renderedWidth.y);
  const dotProduct = renderedLength.x * renderedWidth.x + renderedLength.y * renderedWidth.y;
  if (Math.abs(lengthPixels / widthPixels - footprint.length / footprint.width) > 1e-12 || Math.abs(dotProduct) > 1e-9) {
    throw new Error(`${profile.name} render geometry was deformed on a non-square arena`);
  }
}
const piCarProfile = getRobotProfile("picar-x");
const piCarFootprint = robotFootprintDimensions(piCarProfile);
if (piCarProfile.simulationSpec.render.style !== "car" || piCarFootprint.length / piCarFootprint.width < 1.45) {
  throw new Error("PiCar-X no longer renders as a clearly elongated car");
}
const expectedRenderStyles = {
  turtlebot3: ["disc", 2],
  turtlebot4: ["disc", 2],
  "wave-rover": ["compact-rover", 4],
  "picar-x": ["car", 4],
  "ugv-rover": ["heavy-rover", 6],
} as const;
for (const profile of ROBOT_PROFILE_LIST) {
  const [expectedStyle, expectedWheelCount] = expectedRenderStyles[profile.id];
  const visual = ROBOT_RENDER_STYLES[profile.simulationSpec.render.style];
  if (profile.simulationSpec.render.style !== expectedStyle || visual.wheelAxisPositions.length * 2 !== expectedWheelCount) {
    throw new Error(`${profile.name} no longer has its distinct wheel and body composition`);
  }
  if (!robotRenderFitsFootprint(profile)) {
    throw new Error(`${profile.name} render layers exceed the simulation collision footprint`);
  }
}

if (ROBOT_PROFILE_LIST.length !== 5 || ROBOT_PROFILE_LIST.map(({ id }) => id).join(",") !== ROBOT_IDS.join(",")) {
  throw new Error("Robot catalog is incomplete or out of order");
}

function sourcedMeasurements(value: unknown, found: { sourceId: string; sourceField: string }[] = []) {
  if (!value || typeof value !== "object") return found;
  const record = value as Record<string, unknown>;
  if (typeof record.sourceId === "string" && typeof record.sourceField === "string" && typeof record.unit === "string") {
    found.push({ sourceId: record.sourceId, sourceField: record.sourceField });
  }
  for (const nested of Object.values(record)) sourcedMeasurements(nested, found);
  return found;
}

const expectedRobotGeometry = {
  turtlebot3: { drive: "differential", length: 0.21, width: 0.21 },
  turtlebot4: { drive: "differential", length: 0.378, width: 0.378 },
  "wave-rover": { drive: "differential", length: 0.194, width: 0.168 },
  "picar-x": { drive: "ackermann", length: 0.21637, width: 0.14265 },
  "ugv-rover": { drive: "differential", length: 0.23042, width: 0.2524 },
} as const;

for (const profile of ROBOT_PROFILE_LIST) {
  const defaultRigId = defaultRobotSensorRigId(profile.id);
  const defaultRig = getRobotSensorRig(profile.id, defaultRigId);
  const footprint = robotFootprintDimensions(profile);
  const expected = expectedRobotGeometry[profile.id];
  const sourceIds = new Set(profile.physicalSpec.sources.map(({ id }) => id));
  const measurements = sourcedMeasurements(profile.physicalSpec);
  if (profile.schemaVersion !== 3
    || profile.simulationSpec.schemaVersion !== 3
    || !profile.simulationSpec.modelVersion
    || profile.hardwareIdentity.modelId !== profile.id
    || !defaultRig
    || defaultRig.policyCompatibility !== "compatible"
    || defaultRig.lidarRaycast?.fieldOfViewRadians !== Math.PI * 2
    || robotSelectionProblems(profile.id, defaultRigId).length > 0
    || robotSelectionProblems(profile.id, null).length === 0
    || robotSelectionProblems(profile.id, "unknown-rig").length === 0
    || !profile.policyPreprocessing.lidar.rayOptions.includes(profile.policyPreprocessing.lidar.defaultRayCount as 24 | 60 | 120 | 360)
    || profile.policyPreprocessing.observationOrder !== POLICY_OBSERVATION_ORDER
    || profile.policyPreprocessing.actionOrder !== POLICY_ACTION_ORDER
    || profile.policyPreprocessing.controlHz !== POLICY_CONTROL_HZ
    || profile.deploymentCompatibility.hardwareAdapterId !== null
    || profile.deploymentCompatibility.status !== "not-ready"
    || profile.deploymentCompatibility.blockers.length === 0) {
    throw new Error(`Robot profile ${profile.id} has an invalid simulation, sensor, policy, or deployment contract`);
  }
  if (profile.simulationSpec.drive.model !== expected.drive
    || Math.abs(footprint.length - expected.length) > 1e-9
    || Math.abs(footprint.width - expected.width) > 1e-9
    || profile.simulationSpec.drive.maximumLinearSpeedMetersPerSecond <= 0
    || robotCollisionRadius(profile) <= 0
    || measurements.some((measurement) => !sourceIds.has(measurement.sourceId) || !measurement.sourceField)) {
    throw new Error(`Robot profile ${profile.id} lost its sourced geometry, drive model, or provenance`);
  }
  const normalizedMotion = new RobotEnvironment("custom", () => 0.5, {
    level: driveLevel,
    robotId: profile.id,
    sensorRigId: defaultRigId,
  }).step([20, 20]).observation.slice(-2);
  if (normalizedMotion.some((value) => !Number.isFinite(value) || Math.abs(value) > 1 + 1e-12)) {
    throw new Error(`Robot profile ${profile.id} emitted invalid normalized motion observations`);
  }
  const problems = robotProfileProblems(profile);
  if (problems.length > 0) throw new Error(`Robot profile ${profile.id} violates catalog invariants: ${problems.join(" ")}`);
}

if (robotSelectionProblems("picar-x", "picar-stock-sensors").length === 0
  || getRobotSensorRig("picar-x", defaultRobotSensorRigId("picar-x"))?.installation !== "simulation-only"
  || getRobotSensorRig("wave-rover", defaultRobotSensorRigId("wave-rover"))?.installation !== "optional-hardware"
  || getRobotSensorRig("ugv-rover", defaultRobotSensorRigId("ugv-rover"))?.installation !== "optional-hardware") {
  throw new Error("Optional, simulation-only, and incompatible sensor rigs are not gated honestly");
}

const turtlePhysicalSpec = getRobotProfile("turtlebot3").physicalSpec;
const turtlePhysicalLidar = turtlePhysicalSpec.lidar;
if (!turtlePhysicalLidar || turtlePhysicalSpec.operationalFootprint.shape !== "circle" || turtlePhysicalSpec.drive.model !== "differential") {
  throw new Error("TurtleBot 3 physical spec has the wrong drive, footprint or sensor shape");
}
const lds01 = turtlePhysicalLidar.variants.find(({ id }) => id === "lds-01");
const lds02 = turtlePhysicalLidar.variants.find(({ id }) => id === "lds-02");
if (!lds01 || !lds02
  || lds01.minimumRange.value !== 0.12 || lds01.maximumRange.value !== 3.5
  || lds02.minimumRange.value !== 0.16 || lds02.maximumRange.value !== 8
  || turtlePhysicalLidar.currentProductionDefault?.variantId !== "lds-02"
  || turtlePhysicalSpec.officialDescriptionPackage?.version !== "2.3.7"
  || robotCollisionRadius(getRobotProfile("turtlebot3")) !== turtlePhysicalSpec.operationalFootprint.radius.value) {
  throw new Error("TurtleBot 3 sourced footprint or LDS variants changed");
}
const turtle4Spec = getRobotProfile("turtlebot4").physicalSpec;
if (turtle4Spec.bodyEnvelope.length.value !== 0.342
  || turtle4Spec.bodyEnvelope.width.value !== 0.339
  || turtle4Spec.drive.model !== "differential"
  || turtle4Spec.drive.wheelSeparation?.value !== 0.233
  || turtle4Spec.officialDescriptionPackage?.version !== "2.1.1") {
  throw new Error("TurtleBot 4 lost its sourced Create 3 geometry");
}
if (normalizeRobotId("unknown-robot") !== DEFAULT_ROBOT_ID || normalizeRobotId("picar-x") !== "picar-x") {
  throw new Error("Robot selection was not normalized at the worker boundary");
}

console.log("Robot profiles passed");
