export const ROBOT_IDS = ["turtlebot3", "turtlebot4", "wave-rover", "picar-x", "ugv-rover"] as const;

export type RobotId = (typeof ROBOT_IDS)[number];
export type DriveModel = "differential" | "ackermann";
export type RobotRenderStyle = "disc" | "car" | "compact-rover" | "heavy-rover";

export type RobotVisualComposition = {
  bodyShape: RobotRenderStyle;
  bodyLengthRatio: number;
  bodyWidthRatio: number;
  wheelAxisPositions: readonly number[];
  wheelLengthRatio: number;
  wheelWidthRatio: number;
  wheelOuterInsetRatio: number;
  sensorMountRatio: number;
};

export const ROBOT_RENDER_STYLES = {
  disc: { bodyShape: "disc", bodyLengthRatio: 0.76, bodyWidthRatio: 0.76, wheelAxisPositions: [0], wheelLengthRatio: 0.38, wheelWidthRatio: 0.13, wheelOuterInsetRatio: 0.05, sensorMountRatio: 0.085 },
  car: { bodyShape: "car", bodyLengthRatio: 0.84, bodyWidthRatio: 0.64, wheelAxisPositions: [-0.29, 0.29], wheelLengthRatio: 0.2, wheelWidthRatio: 0.18, wheelOuterInsetRatio: 0, sensorMountRatio: 0.1 },
  "compact-rover": { bodyShape: "compact-rover", bodyLengthRatio: 0.82, bodyWidthRatio: 0.68, wheelAxisPositions: [-0.27, 0.27], wheelLengthRatio: 0.22, wheelWidthRatio: 0.2, wheelOuterInsetRatio: 0, sensorMountRatio: 0.16 },
  "heavy-rover": { bodyShape: "heavy-rover", bodyLengthRatio: 0.84, bodyWidthRatio: 0.7, wheelAxisPositions: [-0.33, 0, 0.33], wheelLengthRatio: 0.17, wheelWidthRatio: 0.22, wheelOuterInsetRatio: 0, sensorMountRatio: 0.15 },
} as const satisfies Record<RobotRenderStyle, RobotVisualComposition>;

export const LIDAR_RAY_OPTIONS = [24, 60, 120, 360] as const;
export const POLICY_OBSERVATION_ORDER = ["lidar", "goalDistance", "goalBearingSin", "goalBearingCos", "linearVelocity", "angularVelocity", "timeRemaining"] as const;
export const POLICY_ACTION_ORDER = ["linearCommand", "turnCommand"] as const;
export const POLICY_CONTROL_HZ = 12.5 as const;

type RobotFootprint =
  | { shape: "circle"; diameter: number }
  | { shape: "rectangle"; length: number; width: number };

type RobotRenderConfig = {
  style: RobotRenderStyle;
  bodyColor: string;
  panelColor: string;
  accentColor: string;
  wheelColor: string;
};

type SimulationDrive =
  | {
    model: "differential";
    maximumLinearSpeedMetersPerSecond: number;
    maximumAngularSpeedRadiansPerSecond: number;
    limitBasis: "manufacturer" | "official-runtime" | "conservative-simulation";
  }
  | {
    model: "ackermann";
    maximumLinearSpeedMetersPerSecond: number;
    wheelbaseMeters: number;
    maximumSteeringAngleRadians: number;
    limitBasis: "manufacturer" | "official-runtime" | "conservative-simulation";
  };

export type RobotSimulationSpec = {
  schemaVersion: 3;
  modelVersion: string;
  arena: "physical-meter-floor";
  drive: SimulationDrive;
  collisionFootprint: RobotFootprint;
  render: RobotRenderConfig;
};

export type RobotLidarRaycast = {
  fieldOfViewRadians: number;
  maximumRangeMeters: number;
};

export type RobotSensorRig = {
  id: string;
  name: string;
  installation: "stock" | "optional-hardware" | "simulation-only";
  policyCompatibility: "compatible" | "incompatible";
  description: string;
  lidarRaycast: RobotLidarRaycast | null;
  policyClippingRangeMeters: number | null;
  sourceIds: readonly string[];
};

export type RobotPolicyPreprocessing = {
  schemaVersion: 1;
  observationOrder: typeof POLICY_OBSERVATION_ORDER;
  actionOrder: typeof POLICY_ACTION_ORDER;
  controlHz: typeof POLICY_CONTROL_HZ;
  lidar: {
    rayOptions: typeof LIDAR_RAY_OPTIONS;
    defaultRayCount: number;
    clippingRangeMeters: number;
    angularBinReduction: "minimum-distance";
    normalization: "divide-by-clipping-range";
  };
};

type PhysicalUnit = "m" | "m/s" | "rad/s" | "degree" | "Hz" | "kHz" | "rpm";

export type ManufacturerSource = {
  id: string;
  publisher: string;
  title: string;
  url: string;
  revision: string;
  revisionDate: string;
  accessedDate: string;
  packageVersion?: string;
};

export type SourcedMeasurement<Unit extends PhysicalUnit = PhysicalUnit> = {
  value: number;
  unit: Unit;
  sourceId: string;
  sourceField: string;
};

export type PhysicalLidarVariant = {
  id: string;
  name: string;
  availability: "legacy" | "current";
  minimumRange: SourcedMeasurement<"m">;
  maximumRange: SourcedMeasurement<"m">;
  angularRange: SourcedMeasurement<"degree">;
  nominalAngularResolution: SourcedMeasurement<"degree">;
  samplingRate: SourcedMeasurement<"kHz">;
  scanRate:
    | { kind: "nominal-with-tolerance"; nominal: SourcedMeasurement<"rpm">; tolerance: SourcedMeasurement<"rpm"> }
    | { kind: "minimum"; minimum: SourcedMeasurement<"Hz">; note: string };
};

type ManufacturerPhysicalDrive =
  | {
    model: "differential";
    wheelRadius: SourcedMeasurement<"m"> | null;
    wheelSeparation: SourcedMeasurement<"m"> | null;
    wheelbase: SourcedMeasurement<"m"> | null;
    turningRadius: SourcedMeasurement<"m"> | null;
    maximumTranslationalVelocity: SourcedMeasurement<"m/s"> | null;
    maximumRotationalVelocity: SourcedMeasurement<"rad/s"> | null;
  }
  | {
    model: "ackermann";
    wheelRadius: SourcedMeasurement<"m"> | null;
    wheelbase: SourcedMeasurement<"m"> | null;
    maximumSteeringAngle: SourcedMeasurement<"degree"> | null;
    maximumTranslationalVelocity: SourcedMeasurement<"m/s"> | null;
    maximumRotationalVelocity: SourcedMeasurement<"rad/s"> | null;
  };

type ManufacturerOperationalFootprint =
  | { shape: "circle"; radius: SourcedMeasurement<"m">; note: string }
  | { shape: "rectangle"; length: SourcedMeasurement<"m">; width: SourcedMeasurement<"m">; note: string };

export type ManufacturerBackedPhysicalSpec = {
  schemaVersion: 1;
  profileVersion: string;
  verifiedDate: string;
  model: string;
  sources: readonly ManufacturerSource[];
  officialDescriptionPackage: { name: string; version: string; sourceId: string } | null;
  bodyEnvelope: { length: SourcedMeasurement<"m">; width: SourcedMeasurement<"m">; height: SourcedMeasurement<"m"> };
  operationalFootprint: ManufacturerOperationalFootprint;
  drive: ManufacturerPhysicalDrive;
  lidar: {
    variants: readonly PhysicalLidarVariant[];
    currentProductionDefault: {
      variantId: string;
      sourceId: string;
      sourceField: string;
    } | null;
    installedVariantMustBeConfirmed: boolean;
    note: string;
  } | null;
};

export type DeploymentCompatibility = {
  schemaVersion: 1;
  status: "not-ready";
  hardwareAdapterId: null;
  commandOrder: readonly ["linearVelocity", "angularVelocity" | "steeringAngle"];
  runtimeSelection: { lidarVariantId: null; goalPoseSourceId: null };
  blockers: readonly string[];
};

type RobotProfileBase = {
  schemaVersion: 3;
  id: RobotId;
  name: string;
  subtitle: string;
  hardwareIdentity: { manufacturer: string; model: string; modelId: RobotId };
  physicalSpec: ManufacturerBackedPhysicalSpec;
  simulationSpec: RobotSimulationSpec;
  sensorRigs: readonly RobotSensorRig[];
  trainingCompatibility: {
    requiredSensorCapability: "2d-lidar";
    defaultSensorRigId: string;
  };
  policyPreprocessing: RobotPolicyPreprocessing;
  deploymentCompatibility: DeploymentCompatibility;
};

export type RobotProfile = RobotProfileBase;

export const DEFAULT_ROBOT_ID: RobotId = "turtlebot3";
export const MAX_SUPPORTED_COLLISION_RADIUS = 0.2;

const SHARED_POLICY_PREPROCESSING = {
  schemaVersion: 1,
  observationOrder: POLICY_OBSERVATION_ORDER,
  actionOrder: POLICY_ACTION_ORDER,
  controlHz: POLICY_CONTROL_HZ,
  lidar: {
    rayOptions: LIDAR_RAY_OPTIONS,
    defaultRayCount: 60,
    clippingRangeMeters: 8,
    angularBinReduction: "minimum-distance",
    normalization: "divide-by-clipping-range",
  },
} as const satisfies RobotPolicyPreprocessing;

const TURTLEBOT3_SOURCE_REVISION = "0807b1b5f7472bbbbb2c9751f1d3406678e86d37";
const OPENCR_SOURCE_REVISION = "68ec75d8a400949580ecf263e0105ea9743b878e";
const TURTLEBOT3_DESCRIPTION_REVISION = "fc817ce3073af1d6032397c64504134882af5e9a";

const TURTLEBOT3_PHYSICAL_SPEC = {
  schemaVersion: 1,
  profileVersion: "1.0.0",
  verifiedDate: "2026-08-27",
  model: "TurtleBot 3 Burger",
  sources: [
    {
      id: "robotis-tb3-features", publisher: "ROBOTIS", title: "TurtleBot3 e-Manual — Features and specifications",
      url: `https://github.com/ROBOTIS-GIT/emanual/blob/${TURTLEBOT3_SOURCE_REVISION}/docs/en/platform/turtlebot3/features/features.md`,
      revision: TURTLEBOT3_SOURCE_REVISION, revisionDate: "2026-08-10", accessedDate: "2026-08-27",
    },
    {
      id: "robotis-opencr-model-info", publisher: "ROBOTIS", title: "OpenCR TurtleBot3 model constants",
      url: `https://github.com/ROBOTIS-GIT/OpenCR/blob/${OPENCR_SOURCE_REVISION}/arduino/opencr_arduino/opencr/libraries/turtlebot3_ros2/src/turtlebot3/turtlebot3.cpp`,
      revision: OPENCR_SOURCE_REVISION, revisionDate: "2023-08-01", accessedDate: "2026-08-27",
    },
    {
      id: "robotis-lds-01", publisher: "ROBOTIS", title: "TurtleBot3 e-Manual — LDS-01",
      url: `https://github.com/ROBOTIS-GIT/emanual/blob/${TURTLEBOT3_SOURCE_REVISION}/docs/en/platform/turtlebot3/more_info/appendix_lds_01.md`,
      revision: TURTLEBOT3_SOURCE_REVISION, revisionDate: "2026-08-10", accessedDate: "2026-08-27",
    },
    {
      id: "robotis-lds-02", publisher: "ROBOTIS", title: "TurtleBot3 e-Manual — LDS-02",
      url: `https://github.com/ROBOTIS-GIT/emanual/blob/${TURTLEBOT3_SOURCE_REVISION}/docs/en/platform/turtlebot3/more_info/appendix_lds_02.md`,
      revision: TURTLEBOT3_SOURCE_REVISION, revisionDate: "2026-08-10", accessedDate: "2026-08-27",
    },
    {
      id: "robotis-tb3-description", publisher: "ROBOTIS", title: "turtlebot3_description package manifest",
      url: `https://github.com/ROBOTIS-GIT/turtlebot3/blob/${TURTLEBOT3_DESCRIPTION_REVISION}/turtlebot3_description/package.xml`,
      revision: TURTLEBOT3_DESCRIPTION_REVISION, revisionDate: "2026-06-15", accessedDate: "2026-08-27", packageVersion: "2.3.7",
    },
  ],
  officialDescriptionPackage: { name: "turtlebot3_description", version: "2.3.7", sourceId: "robotis-tb3-description" },
  bodyEnvelope: {
    length: { value: 0.138, unit: "m", sourceId: "robotis-tb3-features", sourceField: "Size (L x W x H) — length" },
    width: { value: 0.178, unit: "m", sourceId: "robotis-tb3-features", sourceField: "Size (L x W x H) — width" },
    height: { value: 0.192, unit: "m", sourceId: "robotis-tb3-features", sourceField: "Size (L x W x H) — height" },
  },
  operationalFootprint: {
    shape: "circle",
    radius: { value: 0.105, unit: "m", sourceId: "robotis-opencr-model-info", sourceField: "burger_info.robot_radius" },
    note: "OpenCR control geometry; this is not the rectangular chassis envelope.",
  },
  drive: {
    model: "differential",
    wheelRadius: { value: 0.033, unit: "m", sourceId: "robotis-opencr-model-info", sourceField: "burger_info.wheel_radius" },
    wheelSeparation: { value: 0.16, unit: "m", sourceId: "robotis-opencr-model-info", sourceField: "burger_info.wheel_separation" },
    wheelbase: null,
    turningRadius: { value: 0.08, unit: "m", sourceId: "robotis-opencr-model-info", sourceField: "burger_info.turning_radius" },
    maximumTranslationalVelocity: { value: 0.22, unit: "m/s", sourceId: "robotis-tb3-features", sourceField: "Maximum translational velocity — Burger" },
    maximumRotationalVelocity: { value: 2.84, unit: "rad/s", sourceId: "robotis-tb3-features", sourceField: "Maximum rotational velocity — Burger" },
  },
  lidar: {
    variants: [
      {
        id: "lds-01", name: "LDS-01", availability: "legacy",
        minimumRange: { value: 0.12, unit: "m", sourceId: "robotis-lds-01", sourceField: "Distance Range — minimum" },
        maximumRange: { value: 3.5, unit: "m", sourceId: "robotis-lds-01", sourceField: "Distance Range — maximum" },
        angularRange: { value: 360, unit: "degree", sourceId: "robotis-lds-01", sourceField: "Angular Range" },
        nominalAngularResolution: { value: 1, unit: "degree", sourceId: "robotis-lds-01", sourceField: "Angular Resolution" },
        samplingRate: { value: 1.8, unit: "kHz", sourceId: "robotis-lds-01", sourceField: "Sampling Rate" },
        scanRate: {
          kind: "nominal-with-tolerance",
          nominal: { value: 300, unit: "rpm", sourceId: "robotis-lds-01", sourceField: "Scan Rate — nominal" },
          tolerance: { value: 10, unit: "rpm", sourceId: "robotis-lds-01", sourceField: "Scan Rate — tolerance" },
        },
      },
      {
        id: "lds-02", name: "LDS-02", availability: "current",
        minimumRange: { value: 0.16, unit: "m", sourceId: "robotis-lds-02", sourceField: "Distance Range — minimum" },
        maximumRange: { value: 8, unit: "m", sourceId: "robotis-lds-02", sourceField: "Distance Range — maximum" },
        angularRange: { value: 360, unit: "degree", sourceId: "robotis-lds-02", sourceField: "Angular Range" },
        nominalAngularResolution: { value: 1, unit: "degree", sourceId: "robotis-lds-02", sourceField: "Angular Resolution (nominal)" },
        samplingRate: { value: 2.3, unit: "kHz", sourceId: "robotis-lds-02", sourceField: "Sampling Rate" },
        scanRate: {
          kind: "minimum",
          minimum: { value: 5, unit: "Hz", sourceId: "robotis-lds-02", sourceField: "Scan Frequency — minimum" },
          note: "ROBOTIS states that scan frequency varies by product and angular resolution varies with it.",
        },
      },
    ],
    currentProductionDefault: {
      variantId: "lds-02",
      sourceId: "robotis-tb3-features",
      sourceField: "LDS-02 has replaced the previous generation LDS-01 since 2022",
    },
    installedVariantMustBeConfirmed: true,
    note: "LDS-02 replaced LDS-01 in 2022. A borrowed or older Burger may still have LDS-01.",
  },
} as const satisfies ManufacturerBackedPhysicalSpec;

const TURTLEBOT4_SOURCE_REVISION = "7fd29fb420e906f3aca4a904adb54b69b11c7c00";
const CREATE3_SIM_SOURCE_REVISION = "1fccb769708860267a5c90a10110308fa3faa785";
const TURTLEBOT4_PHYSICAL_SPEC = {
  schemaVersion: 1,
  profileVersion: "1.0.0",
  verifiedDate: "2026-08-28",
  model: "TurtleBot 4",
  sources: [
    {
      id: "tb4-features", publisher: "TurtleBot", title: "TurtleBot 4 User Manual — Features",
      url: "https://turtlebot.github.io/turtlebot4-user-manual/overview/features.html",
      revision: "manual-v2.0.1", revisionDate: "2026-01-01", accessedDate: "2026-08-28",
    },
    {
      id: "create3-description", publisher: "iRobot Education", title: "Create 3 official ROS description",
      url: `https://github.com/iRobotEducation/create3_sim/blob/${CREATE3_SIM_SOURCE_REVISION}/irobot_create_common/irobot_create_description/urdf/create3.urdf.xacro`,
      revision: CREATE3_SIM_SOURCE_REVISION, revisionDate: "2026-08-24", accessedDate: "2026-08-28",
    },
    {
      id: "create3-wheel-description", publisher: "iRobot Education", title: "Create 3 wheel description",
      url: `https://github.com/iRobotEducation/create3_sim/blob/${CREATE3_SIM_SOURCE_REVISION}/irobot_create_common/irobot_create_description/urdf/wheel.urdf.xacro`,
      revision: CREATE3_SIM_SOURCE_REVISION, revisionDate: "2026-08-24", accessedDate: "2026-08-28",
    },
    {
      id: "slamtec-a1m8", publisher: "SLAMTEC", title: "RPLIDAR A1M8 datasheet v3.0",
      url: "https://wiki.slamtec.com/download/attachments/83066883/LD108_SLAMTEC_rplidar_datasheet_A1M8_v3.0_en.pdf?api=v2",
      revision: "v3.0", revisionDate: "2020-11-01", accessedDate: "2026-08-28",
    },
    {
      id: "turtlebot4-description", publisher: "TurtleBot", title: "turtlebot4_description package manifest",
      url: `https://github.com/turtlebot/turtlebot4/blob/${TURTLEBOT4_SOURCE_REVISION}/turtlebot4_description/package.xml`,
      revision: TURTLEBOT4_SOURCE_REVISION, revisionDate: "2026-08-25", accessedDate: "2026-08-28", packageVersion: "2.1.1",
    },
    {
      id: "turtlebot4-navigation", publisher: "TurtleBot", title: "TurtleBot 4 official Nav2 footprint",
      url: `https://github.com/turtlebot/turtlebot4/blob/${TURTLEBOT4_SOURCE_REVISION}/turtlebot4_navigation/config/nav2.yaml`,
      revision: TURTLEBOT4_SOURCE_REVISION, revisionDate: "2026-08-25", accessedDate: "2026-08-28",
    },
  ],
  officialDescriptionPackage: { name: "turtlebot4_description", version: "2.1.1", sourceId: "turtlebot4-description" },
  bodyEnvelope: {
    length: { value: 0.342, unit: "m", sourceId: "tb4-features", sourceField: "Hardware Specifications — Size L" },
    width: { value: 0.339, unit: "m", sourceId: "tb4-features", sourceField: "Hardware Specifications — Size W" },
    height: { value: 0.351, unit: "m", sourceId: "tb4-features", sourceField: "Hardware Specifications — Size H, standard model" },
  },
  operationalFootprint: {
    shape: "circle",
    radius: { value: 0.189, unit: "m", sourceId: "turtlebot4-navigation", sourceField: "nav2.yaml local/global costmap octagonal footprint — maximum axis radius" },
    note: "Official Nav2 uses an eight-point footprint. The current circle collider conservatively encloses that 0.189 m polygon.",
  },
  drive: {
    model: "differential",
    wheelRadius: { value: 0.03575, unit: "m", sourceId: "create3-wheel-description", sourceField: "wheel.urdf.xacro radius" },
    wheelSeparation: { value: 0.233, unit: "m", sourceId: "create3-description", sourceField: "create3.urdf.xacro distance_between_wheels" },
    wheelbase: null,
    turningRadius: null,
    maximumTranslationalVelocity: { value: 0.306, unit: "m/s", sourceId: "tb4-features", sourceField: "Maximum linear velocity in safe mode, rounded by manual to 0.31 m/s" },
    maximumRotationalVelocity: { value: 1.9, unit: "rad/s", sourceId: "tb4-features", sourceField: "Maximum angular velocity" },
  },
  lidar: {
    variants: [{
      id: "rplidar-a1m8", name: "RPLIDAR A1M8", availability: "current",
      minimumRange: { value: 0.15, unit: "m", sourceId: "slamtec-a1m8", sourceField: "Distance Range — minimum" },
      maximumRange: { value: 12, unit: "m", sourceId: "slamtec-a1m8", sourceField: "Distance Range — A1M8-R5 maximum" },
      angularRange: { value: 360, unit: "degree", sourceId: "slamtec-a1m8", sourceField: "Angular Range" },
      nominalAngularResolution: { value: 1, unit: "degree", sourceId: "slamtec-a1m8", sourceField: "Angular Resolution — less than 1 degree at 5.5 Hz" },
      samplingRate: { value: 8, unit: "kHz", sourceId: "slamtec-a1m8", sourceField: "Sample Frequency — greater than 8000 Hz" },
      scanRate: { kind: "minimum", minimum: { value: 2, unit: "Hz", sourceId: "slamtec-a1m8", sourceField: "Configurable scan rate 2–10 Hz" }, note: "Typical scan rate is 5.5 Hz; 2 Hz is the configurable minimum." },
    }],
    currentProductionDefault: { variantId: "rplidar-a1m8", sourceId: "tb4-features", sourceField: "Lidar — RPLIDAR A1M8" },
    installedVariantMustBeConfirmed: false,
    note: "RPLIDAR A1M8 is stock on TurtleBot 4 and TurtleBot 4 Lite.",
  },
} as const satisfies ManufacturerBackedPhysicalSpec;

const LD19_VARIANT = {
  id: "ld19", name: "LD19", availability: "current",
  minimumRange: { value: 0.02, unit: "m", sourceId: "waveshare-ld19", sourceField: "Typical measuring range — minimum" },
  maximumRange: { value: 12, unit: "m", sourceId: "waveshare-ld19", sourceField: "Typical measuring range — maximum" },
  angularRange: { value: 360, unit: "degree", sourceId: "waveshare-ld19", sourceField: "Scanning range" },
  nominalAngularResolution: { value: 1, unit: "degree", sourceId: "waveshare-ld19", sourceField: "Angular resolution — at most 1 degree" },
  samplingRate: { value: 4.5, unit: "kHz", sourceId: "waveshare-ld19", sourceField: "Sampling frequency" },
  scanRate: { kind: "minimum", minimum: { value: 10, unit: "Hz", sourceId: "waveshare-ld19", sourceField: "Sweep frequency" }, note: "Published sweep frequency is 10 Hz." },
} as const satisfies PhysicalLidarVariant;

const STL27L_VARIANT = {
  id: "stl27l", name: "STL27L", availability: "current",
  minimumRange: { value: 0.03, unit: "m", sourceId: "waveshare-stl27l", sourceField: "Ranging Distance — minimum" },
  maximumRange: { value: 25, unit: "m", sourceId: "waveshare-stl27l", sourceField: "Ranging Distance — maximum at 80.6% reflectivity" },
  angularRange: { value: 360, unit: "degree", sourceId: "waveshare-stl27l", sourceField: "Scanning Angle" },
  nominalAngularResolution: { value: 0.167, unit: "degree", sourceId: "waveshare-stl27l", sourceField: "Angular Resolution" },
  samplingRate: { value: 21.6, unit: "kHz", sourceId: "waveshare-stl27l", sourceField: "Ranging Frequency" },
  scanRate: { kind: "minimum", minimum: { value: 10, unit: "Hz", sourceId: "waveshare-stl27l", sourceField: "Scanning Frequency — default" }, note: "The product page publishes a 10 Hz default; the device supports 6–13 Hz." },
} as const satisfies PhysicalLidarVariant;

const WAVESHARE_SENSOR_SOURCES = [
  {
    id: "waveshare-ld19", publisher: "Waveshare", title: "DTOF LIDAR LD19",
    url: "https://www.waveshare.com/wiki/DTOF_LIDAR_LD19", revision: "live-wiki", revisionDate: "2026-08-01", accessedDate: "2026-08-28",
  },
  {
    id: "waveshare-stl27l", publisher: "Waveshare", title: "DTOF LIDAR STL27L",
    url: "https://www.waveshare.com/DTOF-LIDAR-STL27L.htm", revision: "live-product-page", revisionDate: "2026-08-01", accessedDate: "2026-08-28",
  },
] as const satisfies readonly ManufacturerSource[];

const WAVE_ROVER_PHYSICAL_SPEC = {
  schemaVersion: 1,
  profileVersion: "1.0.0",
  verifiedDate: "2026-08-28",
  model: "WAVE ROVER",
  sources: [
    {
      id: "waveshare-wave-product", publisher: "Waveshare", title: "WAVE ROVER product specifications",
      url: "https://www.waveshare.com/product/robotics/mobile-robots/wave-rover.htm", revision: "live-product-page", revisionDate: "2026-08-01", accessedDate: "2026-08-28",
    },
    {
      id: "waveshare-wave-control", publisher: "Waveshare", title: "WAVE ROVER command reference",
      url: "https://www.waveshare.com/wiki/WAVE_ROVER", revision: "live-wiki", revisionDate: "2026-08-01", accessedDate: "2026-08-28",
    },
    ...WAVESHARE_SENSOR_SOURCES,
  ],
  officialDescriptionPackage: null,
  bodyEnvelope: {
    length: { value: 0.194, unit: "m", sourceId: "waveshare-wave-product", sourceField: "Outline dimensions — length" },
    width: { value: 0.168, unit: "m", sourceId: "waveshare-wave-product", sourceField: "Outline dimensions — width" },
    height: { value: 0.1, unit: "m", sourceId: "waveshare-wave-product", sourceField: "Outline dimensions — height" },
  },
  operationalFootprint: {
    shape: "rectangle",
    length: { value: 0.194, unit: "m", sourceId: "waveshare-wave-product", sourceField: "Outline dimensions — length" },
    width: { value: 0.168, unit: "m", sourceId: "waveshare-wave-product", sourceField: "Outline dimensions — width" },
    note: "Full published outline, including tires.",
  },
  drive: {
    model: "differential",
    wheelRadius: { value: 0.04, unit: "m", sourceId: "waveshare-wave-product", sourceField: "Tire diameter 80 mm" },
    wheelSeparation: { value: 0.1255, unit: "m", sourceId: "waveshare-wave-product", sourceField: "Derived from 168 mm outline width minus one 42.5 mm tire width" },
    wheelbase: { value: 0.114, unit: "m", sourceId: "waveshare-wave-product", sourceField: "Derived from 194 mm outline length minus one 80 mm tire diameter" },
    turningRadius: { value: 0, unit: "m", sourceId: "waveshare-wave-control", sourceField: "CMD_SPEED_CTRL supports opposite left/right wheel commands" },
    maximumTranslationalVelocity: { value: 1.25, unit: "m/s", sourceId: "waveshare-wave-product", sourceField: "Running speed" },
    maximumRotationalVelocity: null,
  },
  lidar: {
    variants: [LD19_VARIANT, STL27L_VARIANT],
    currentProductionDefault: null,
    installedVariantMustBeConfirmed: true,
    note: "The base platform has mounting support for LD19 or STL27L; neither sensor is stock on every package.",
  },
} as const satisfies ManufacturerBackedPhysicalSpec;

const PICAR_X_PHYSICAL_SPEC = {
  schemaVersion: 1,
  profileVersion: "1.0.0",
  verifiedDate: "2026-08-28",
  model: "PiCar-X",
  sources: [
    {
      id: "sunfounder-picar-drawing", publisher: "SunFounder", title: "PiCar-X dimensional drawing",
      url: "https://forum.sunfounder.com/t/actual-physical-dimensions-of-picar-x-robot/2446/2", revision: "manufacturer-upload-2025-01-20", revisionDate: "2025-01-20", accessedDate: "2026-08-28",
    },
    {
      id: "sunfounder-picar-code", publisher: "SunFounder", title: "PiCar-X official Python driver",
      url: "https://github.com/sunfounder/picar-x/blob/897698daf2719d830a5fb0b83951704bfee07d0c/picarx/picarx.py", revision: "897698daf2719d830a5fb0b83951704bfee07d0c", revisionDate: "2026-07-24", accessedDate: "2026-08-28",
    },
    {
      id: "sunfounder-ultrasonic", publisher: "SunFounder", title: "PiCar-X ultrasonic module",
      url: "https://docs.sunfounder.com/projects/picar-x-v20/en/latest/hardware/cpn_ultrasonic.html", revision: "live-manual", revisionDate: "2026-08-01", accessedDate: "2026-08-28",
    },
  ],
  officialDescriptionPackage: null,
  bodyEnvelope: {
    length: { value: 0.21637, unit: "m", sourceId: "sunfounder-picar-drawing", sourceField: "Manufacturer dimensional drawing — overall length 216.37 mm" },
    width: { value: 0.14265, unit: "m", sourceId: "sunfounder-picar-drawing", sourceField: "Manufacturer dimensional drawing — overall width 142.65 mm" },
    height: { value: 0.11331, unit: "m", sourceId: "sunfounder-picar-drawing", sourceField: "Manufacturer dimensional drawing — overall height 113.31 mm" },
  },
  operationalFootprint: {
    shape: "rectangle",
    length: { value: 0.21637, unit: "m", sourceId: "sunfounder-picar-drawing", sourceField: "Manufacturer dimensional drawing — overall length" },
    width: { value: 0.14265, unit: "m", sourceId: "sunfounder-picar-drawing", sourceField: "Manufacturer dimensional drawing — overall width" },
    note: "Full published outline; no official URDF collision primitive is available.",
  },
  drive: {
    model: "ackermann",
    wheelRadius: null,
    wheelbase: { value: 0.093, unit: "m", sourceId: "sunfounder-picar-drawing", sourceField: "Derived to 1 mm from axle centers in the scaled manufacturer drawing" },
    maximumSteeringAngle: { value: 30, unit: "degree", sourceId: "sunfounder-picar-code", sourceField: "Picarx.DIR_MIN / DIR_MAX" },
    maximumTranslationalVelocity: null,
    maximumRotationalVelocity: null,
  },
  lidar: null,
} as const satisfies ManufacturerBackedPhysicalSpec;

const UGV_ROVER_SOURCE_REVISION = "f0b3ad9c16e7acb6d6145f261116d71bf6338f4a";
const UGV_ROVER_PHYSICAL_SPEC = {
  schemaVersion: 1,
  profileVersion: "1.0.0",
  verifiedDate: "2026-08-28",
  model: "UGV Rover ROS2 Kit",
  sources: [
    {
      id: "waveshare-ugv-product", publisher: "Waveshare", title: "UGV Rover ROS2 Kit specifications",
      url: "https://www.waveshare.com/product/ugv-rover-ros2-kit.htm", revision: "live-product-page", revisionDate: "2026-08-01", accessedDate: "2026-08-28",
    },
    {
      id: "waveshare-ugv-description", publisher: "Waveshare", title: "UGV Rover official ROS description",
      url: `https://github.com/waveshareteam/ugv_ws/blob/${UGV_ROVER_SOURCE_REVISION}/src/ugv_main/ugv_description/urdf/ugv_rover.urdf`, revision: UGV_ROVER_SOURCE_REVISION, revisionDate: "2026-04-07", accessedDate: "2026-08-28",
    },
    {
      id: "waveshare-ugv-odometry", publisher: "Waveshare", title: "UGV Rover official ROS odometry",
      url: `https://github.com/waveshareteam/ugv_ws/blob/${UGV_ROVER_SOURCE_REVISION}/src/ugv_main/ugv_base_node/src/base_node.cpp`, revision: UGV_ROVER_SOURCE_REVISION, revisionDate: "2026-04-07", accessedDate: "2026-08-28",
    },
    {
      id: "waveshare-ugv-nav", publisher: "Waveshare", title: "UGV Rover official ROS navigation limits",
      url: `https://github.com/waveshareteam/ugv_ws/blob/${UGV_ROVER_SOURCE_REVISION}/src/ugv_main/ugv_nav/param/amcl_dwa.yaml`, revision: UGV_ROVER_SOURCE_REVISION, revisionDate: "2026-04-07", accessedDate: "2026-08-28",
    },
    ...WAVESHARE_SENSOR_SOURCES,
  ],
  officialDescriptionPackage: { name: "ugv_description", version: "source", sourceId: "waveshare-ugv-description" },
  bodyEnvelope: {
    length: { value: 0.23042, unit: "m", sourceId: "waveshare-ugv-product", sourceField: "Dimension — length" },
    width: { value: 0.2524, unit: "m", sourceId: "waveshare-ugv-product", sourceField: "Dimension — width" },
    height: { value: 0.15355, unit: "m", sourceId: "waveshare-ugv-product", sourceField: "Dimension — non-PT ROS2 Kit height" },
  },
  operationalFootprint: {
    shape: "rectangle",
    length: { value: 0.23042, unit: "m", sourceId: "waveshare-ugv-product", sourceField: "Dimension — length" },
    width: { value: 0.2524, unit: "m", sourceId: "waveshare-ugv-product", sourceField: "Dimension — width" },
    note: "Full published ROS2 Kit outline, including tires.",
  },
  drive: {
    model: "differential",
    wheelRadius: { value: 0.04, unit: "m", sourceId: "waveshare-ugv-product", sourceField: "Tire diameter 80 mm" },
    wheelSeparation: { value: 0.175, unit: "m", sourceId: "waveshare-ugv-odometry", sourceField: "base_node.cpp differential odometry denominator" },
    wheelbase: { value: 0.171, unit: "m", sourceId: "waveshare-ugv-description", sourceField: "URDF front/rear wheel joint x positions ±0.0855 m" },
    turningRadius: { value: 0, unit: "m", sourceId: "waveshare-ugv-product", sourceField: "Minimum turning radius — 0 m" },
    maximumTranslationalVelocity: { value: 0.26, unit: "m/s", sourceId: "waveshare-ugv-nav", sourceField: "DWB max_vel_x / max_speed_xy" },
    maximumRotationalVelocity: { value: 1, unit: "rad/s", sourceId: "waveshare-ugv-nav", sourceField: "Velocity smoother maximum angular velocity" },
  },
  lidar: {
    variants: [LD19_VARIANT, STL27L_VARIANT],
    currentProductionDefault: null,
    installedVariantMustBeConfirmed: true,
    note: "Waveshare offers multiple ROS2 lidar variants; the installed kit must be selected explicitly for deployment.",
  },
} as const satisfies ManufacturerBackedPhysicalSpec;

function notReadyDeployment(turnCommand: "angularVelocity" | "steeringAngle", blockers: readonly string[]): DeploymentCompatibility {
  return {
    schemaVersion: 1,
    status: "not-ready",
    hardwareAdapterId: null,
    commandOrder: ["linearVelocity", turnCommand],
    runtimeSelection: { lidarVariantId: null, goalPoseSourceId: null },
    blockers,
  };
}

const fullCircleLidar = (maximumRangeMeters: number): RobotLidarRaycast => ({
  fieldOfViewRadians: Math.PI * 2,
  maximumRangeMeters,
});

const TURTLEBOT3_SENSOR_RIGS = [
  {
    id: "tb3-lds-02", name: "LDS-02", installation: "stock", policyCompatibility: "compatible",
    description: "Current TurtleBot 3 stock 360° lidar. Confirm this variant before deploying to an older borrowed robot.",
    lidarRaycast: fullCircleLidar(8), policyClippingRangeMeters: 8, sourceIds: ["robotis-lds-02", "robotis-tb3-features"],
  },
  {
    id: "tb3-lds-01", name: "LDS-01 (legacy)", installation: "stock", policyCompatibility: "compatible",
    description: "Legacy TurtleBot 3 stock 360° lidar used on pre-2022 units.",
    lidarRaycast: fullCircleLidar(3.5), policyClippingRangeMeters: 3.5, sourceIds: ["robotis-lds-01"],
  },
] as const satisfies readonly RobotSensorRig[];

const TURTLEBOT4_SENSOR_RIGS = [
  {
    id: "tb4-rplidar-a1m8", name: "RPLIDAR A1M8", installation: "stock", policyCompatibility: "compatible",
    description: "Documented stock 360° lidar on TurtleBot 4 and TurtleBot 4 Lite.",
    lidarRaycast: fullCircleLidar(12), policyClippingRangeMeters: 8, sourceIds: ["tb4-features", "slamtec-a1m8"],
  },
] as const satisfies readonly RobotSensorRig[];

const WAVE_ROVER_SENSOR_RIGS = [
  {
    id: "wave-ld19", name: "LD19 add-on", installation: "optional-hardware", policyCompatibility: "compatible",
    description: "Optional Waveshare 360° lidar. It is simulated here, but it is not included with every WAVE ROVER base.",
    lidarRaycast: fullCircleLidar(12), policyClippingRangeMeters: 8, sourceIds: ["waveshare-wave-product", "waveshare-ld19"],
  },
  {
    id: "wave-stl27l", name: "STL27L add-on", installation: "optional-hardware", policyCompatibility: "compatible",
    description: "Optional long-range Waveshare 360° lidar. The same hardware must be fitted for later deployment.",
    lidarRaycast: fullCircleLidar(25), policyClippingRangeMeters: 8, sourceIds: ["waveshare-wave-product", "waveshare-stl27l"],
  },
] as const satisfies readonly RobotSensorRig[];

const PICAR_X_SENSOR_RIGS = [
  {
    id: "picar-virtual-lidar", name: "Virtual 2-D lidar", installation: "simulation-only", policyCompatibility: "compatible",
    description: "A virtual 360° scan for browser training. PiCar-X does not include this sensor; a real 2-D lidar and adapter would be required later.",
    lidarRaycast: fullCircleLidar(8), policyClippingRangeMeters: 8, sourceIds: [],
  },
  {
    id: "picar-stock-sensors", name: "Stock camera + ultrasonic", installation: "stock", policyCompatibility: "incompatible",
    description: "The stock camera, ultrasonic and grayscale sensors do not provide the 2-D scan required by the current policy.",
    lidarRaycast: null, policyClippingRangeMeters: null, sourceIds: ["sunfounder-picar-code", "sunfounder-ultrasonic"],
  },
] as const satisfies readonly RobotSensorRig[];

const UGV_ROVER_SENSOR_RIGS = [
  {
    id: "ugv-ld19", name: "LD19 kit", installation: "optional-hardware", policyCompatibility: "compatible",
    description: "The LD19 ROS2 kit variant. Select it only if the real rover will use the same 360° lidar.",
    lidarRaycast: fullCircleLidar(12), policyClippingRangeMeters: 8, sourceIds: ["waveshare-ugv-product", "waveshare-ld19"],
  },
  {
    id: "ugv-stl27l", name: "STL27L kit", installation: "optional-hardware", policyCompatibility: "compatible",
    description: "The STL27L ROS2 kit variant with a longer physical range; policy inputs remain clipped to 8 m.",
    lidarRaycast: fullCircleLidar(25), policyClippingRangeMeters: 8, sourceIds: ["waveshare-ugv-product", "waveshare-stl27l"],
  },
] as const satisfies readonly RobotSensorRig[];

export const ROBOT_PROFILES = {
  turtlebot3: {
    schemaVersion: 3,
    id: "turtlebot3",
    name: "TurtleBot 3",
    subtitle: "Burger · ROBOTIS",
    hardwareIdentity: { manufacturer: "ROBOTIS", model: "TurtleBot 3 Burger", modelId: "turtlebot3" },
    physicalSpec: TURTLEBOT3_PHYSICAL_SPEC,
    simulationSpec: {
      schemaVersion: 3, modelVersion: "3.0.0", arena: "physical-meter-floor",
      drive: { model: "differential", maximumLinearSpeedMetersPerSecond: 0.22, maximumAngularSpeedRadiansPerSecond: 2.84, limitBasis: "manufacturer" },
      collisionFootprint: { shape: "circle", diameter: 0.21 },
      render: { style: "disc", bodyColor: "#b7bdab", panelColor: "#184c3a", accentColor: "#b9f246", wheelColor: "#101a16" },
    },
    sensorRigs: TURTLEBOT3_SENSOR_RIGS,
    trainingCompatibility: { requiredSensorCapability: "2d-lidar", defaultSensorRigId: "tb3-lds-02" },
    policyPreprocessing: SHARED_POLICY_PREPROCESSING,
    deploymentCompatibility: notReadyDeployment("angularVelocity", [
      "Implement and validate a TurtleBot 3 ROS 2 command/scan adapter.",
      "Confirm the installed LDS-01 or LDS-02 sensor variant.",
      "Configure a real-world goal pose source.",
    ]),
  },
  turtlebot4: {
    schemaVersion: 3,
    id: "turtlebot4",
    name: "TurtleBot 4",
    subtitle: "Standard · Create 3 base",
    hardwareIdentity: { manufacturer: "Clearpath Robotics / iRobot", model: "TurtleBot 4", modelId: "turtlebot4" },
    physicalSpec: TURTLEBOT4_PHYSICAL_SPEC,
    simulationSpec: {
      schemaVersion: 3, modelVersion: "3.0.0", arena: "physical-meter-floor",
      drive: { model: "differential", maximumLinearSpeedMetersPerSecond: 0.306, maximumAngularSpeedRadiansPerSecond: 1.9, limitBasis: "manufacturer" },
      collisionFootprint: { shape: "circle", diameter: 0.378 },
      render: { style: "disc", bodyColor: "#d5d8cf", panelColor: "#294e63", accentColor: "#49a6cf", wheelColor: "#12191c" },
    },
    sensorRigs: TURTLEBOT4_SENSOR_RIGS,
    trainingCompatibility: { requiredSensorCapability: "2d-lidar", defaultSensorRigId: "tb4-rplidar-a1m8" },
    policyPreprocessing: SHARED_POLICY_PREPROCESSING,
    deploymentCompatibility: notReadyDeployment("angularVelocity", [
      "Implement and validate a TurtleBot 4 ROS 2 command/scan adapter.",
      "Configure a real-world goal pose source.",
    ]),
  },
  "wave-rover": {
    schemaVersion: 3,
    id: "wave-rover",
    name: "WAVE ROVER",
    subtitle: "Waveshare · 4WD base",
    hardwareIdentity: { manufacturer: "Waveshare", model: "WAVE ROVER", modelId: "wave-rover" },
    physicalSpec: WAVE_ROVER_PHYSICAL_SPEC,
    simulationSpec: {
      schemaVersion: 3, modelVersion: "3.0.0", arena: "physical-meter-floor",
      drive: { model: "differential", maximumLinearSpeedMetersPerSecond: 0.5, maximumAngularSpeedRadiansPerSecond: 4, limitBasis: "conservative-simulation" },
      collisionFootprint: { shape: "rectangle", length: 0.194, width: 0.168 },
      render: { style: "compact-rover", bodyColor: "#d6a93c", panelColor: "#25312c", accentColor: "#b9f246", wheelColor: "#101a16" },
    },
    sensorRigs: WAVE_ROVER_SENSOR_RIGS,
    trainingCompatibility: { requiredSensorCapability: "2d-lidar", defaultSensorRigId: "wave-ld19" },
    policyPreprocessing: SHARED_POLICY_PREPROCESSING,
    deploymentCompatibility: notReadyDeployment("angularVelocity", [
      "Fit and confirm the selected LD19 or STL27L lidar add-on.",
      "Implement and validate the WAVE ROVER command/scan adapter.",
      "Configure a real-world goal pose source.",
    ]),
  },
  "picar-x": {
    schemaVersion: 3,
    id: "picar-x",
    name: "PiCar-X",
    subtitle: "SunFounder · Ackermann steering",
    hardwareIdentity: { manufacturer: "SunFounder", model: "PiCar-X", modelId: "picar-x" },
    physicalSpec: PICAR_X_PHYSICAL_SPEC,
    simulationSpec: {
      schemaVersion: 3, modelVersion: "3.0.0", arena: "physical-meter-floor",
      drive: { model: "ackermann", maximumLinearSpeedMetersPerSecond: 0.34, wheelbaseMeters: 0.093, maximumSteeringAngleRadians: Math.PI / 6, limitBasis: "conservative-simulation" },
      collisionFootprint: { shape: "rectangle", length: 0.21637, width: 0.14265 },
      render: { style: "car", bodyColor: "#e35b3d", panelColor: "#29342f", accentColor: "#f3f0e7", wheelColor: "#101a16" },
    },
    sensorRigs: PICAR_X_SENSOR_RIGS,
    trainingCompatibility: { requiredSensorCapability: "2d-lidar", defaultSensorRigId: "picar-virtual-lidar" },
    policyPreprocessing: SHARED_POLICY_PREPROCESSING,
    deploymentCompatibility: notReadyDeployment("steeringAngle", [
      "The selected virtual 2-D lidar is not stock hardware; fit and calibrate a real sensor or train a stock-sensor policy.",
      "Implement and validate a PiCar-X steering/throttle and observation adapter.",
      "Configure a real-world goal pose source.",
    ]),
  },
  "ugv-rover": {
    schemaVersion: 3,
    id: "ugv-rover",
    name: "UGV Rover",
    subtitle: "Waveshare · ROS2 kit",
    hardwareIdentity: { manufacturer: "Waveshare", model: "UGV Rover ROS2 Kit", modelId: "ugv-rover" },
    physicalSpec: UGV_ROVER_PHYSICAL_SPEC,
    simulationSpec: {
      schemaVersion: 3, modelVersion: "3.0.0", arena: "physical-meter-floor",
      drive: { model: "differential", maximumLinearSpeedMetersPerSecond: 0.26, maximumAngularSpeedRadiansPerSecond: 1, limitBasis: "official-runtime" },
      collisionFootprint: { shape: "rectangle", length: 0.23042, width: 0.2524 },
      render: { style: "heavy-rover", bodyColor: "#53615a", panelColor: "#141d19", accentColor: "#f0b84b", wheelColor: "#090e0c" },
    },
    sensorRigs: UGV_ROVER_SENSOR_RIGS,
    trainingCompatibility: { requiredSensorCapability: "2d-lidar", defaultSensorRigId: "ugv-ld19" },
    policyPreprocessing: SHARED_POLICY_PREPROCESSING,
    deploymentCompatibility: notReadyDeployment("angularVelocity", [
      "Confirm whether the physical ROS2 kit uses LD19 or STL27L.",
      "Implement and validate the UGV Rover command/scan adapter.",
      "Configure a real-world goal pose source.",
    ]),
  },
} as const satisfies Record<RobotId, RobotProfile>;

export const ROBOT_PROFILE_LIST: RobotProfile[] = ROBOT_IDS.map((id) => ROBOT_PROFILES[id]);

export function normalizeRobotId(robotId: unknown): RobotId {
  return typeof robotId === "string" && ROBOT_IDS.includes(robotId as RobotId) ? robotId as RobotId : DEFAULT_ROBOT_ID;
}

export function getRobotProfile(robotId: unknown): RobotProfile {
  return ROBOT_PROFILES[normalizeRobotId(robotId)];
}

function isRobotProfileSelection(robot: unknown): robot is RobotProfile {
  return Boolean(robot && typeof robot === "object" && "simulationSpec" in robot && "sensorRigs" in robot);
}

function selectedRobotProfile(robot: unknown): RobotProfile {
  return isRobotProfileSelection(robot)
    ? robot
    : getRobotProfile(robot);
}

export function getRobotSensorRig(robotId: unknown, sensorRigId: unknown): RobotSensorRig | null {
  if (typeof sensorRigId !== "string") return null;
  return selectedRobotProfile(robotId).sensorRigs.find((rig) => rig.id === sensorRigId) ?? null;
}

export function defaultRobotSensorRigId(robotId: unknown): string {
  return selectedRobotProfile(robotId).trainingCompatibility.defaultSensorRigId;
}

export function robotSelectionProblems(robotId: unknown, sensorRigId: unknown): string[] {
  if (!isRobotProfileSelection(robotId)
    && (typeof robotId !== "string" || !ROBOT_IDS.includes(robotId as RobotId))) {
    return ["Choose a valid robot profile."];
  }
  const profile = selectedRobotProfile(robotId);
  const rig = getRobotSensorRig(profile, sensorRigId);
  if (!rig) return [`Choose a sensor rig for ${profile.name}.`];
  if (rig.policyCompatibility !== "compatible" || !rig.lidarRaycast || !rig.policyClippingRangeMeters) {
    return [`${rig.name} does not provide the 2-D lidar observation this policy needs. Choose a compatible sensor rig.`];
  }
  return [];
}

export function resolveRobotRuntime(robotId: unknown, sensorRigId: unknown) {
  const profile = selectedRobotProfile(robotId);
  const problems = robotSelectionProblems(profile, sensorRigId);
  if (problems.length > 0) throw new Error(problems.join(" "));
  const sensorRig = getRobotSensorRig(profile, sensorRigId) as RobotSensorRig & {
    lidarRaycast: RobotLidarRaycast;
    policyClippingRangeMeters: number;
  };
  return { profile, sensorRig };
}

export function simulationDrive(profile: RobotProfile) {
  return profile.simulationSpec.drive;
}

export function angularSpeedLimit(profile: RobotProfile) {
  const drive = simulationDrive(profile);
  if (drive.model === "differential") return drive.maximumAngularSpeedRadiansPerSecond;
  return drive.maximumLinearSpeedMetersPerSecond / drive.wheelbaseMeters * Math.tan(drive.maximumSteeringAngleRadians);
}

export function robotFootprintDimensions(profile: RobotProfile) {
  const footprint = profile.simulationSpec.collisionFootprint;
  if (footprint.shape === "circle") return { length: footprint.diameter, width: footprint.diameter };
  return { length: footprint.length, width: footprint.width };
}

export function robotCollisionRadius(profile: RobotProfile) {
  const { length, width } = robotFootprintDimensions(profile);
  return profile.simulationSpec.collisionFootprint.shape === "circle" ? length / 2 : Math.hypot(length, width) / 2;
}

export function robotRenderFitsFootprint(profile: RobotProfile) {
  const { length, width } = robotFootprintDimensions(profile);
  const render = profile.simulationSpec.render;
  const visual = ROBOT_RENDER_STYLES[render.style];
  const bodyLength = length * visual.bodyLengthRatio;
  const bodyWidth = width * visual.bodyWidthRatio;
  const wheelLength = length * visual.wheelLengthRatio;
  const sensorRadius = Math.min(length, width) * visual.sensorMountRatio;
  const primitives = [
    ...visual.wheelAxisPositions.map((axisPosition) => ({ halfLength: Math.abs(length * axisPosition) + wheelLength / 2, halfWidth: width * (.5 - visual.wheelOuterInsetRatio) })),
    { halfLength: sensorRadius, halfWidth: sensorRadius },
  ];

  if (profile.simulationSpec.collisionFootprint.shape === "circle") {
    const radius = profile.simulationSpec.collisionFootprint.diameter / 2;
    const bodyFits = visual.bodyShape === "disc" ? Math.max(bodyLength, bodyWidth) / 2 <= radius : Math.hypot(bodyLength, bodyWidth) / 2 <= radius;
    return bodyFits && primitives.every((primitive) => Math.hypot(primitive.halfLength, primitive.halfWidth) <= radius);
  }

  return bodyLength <= length
    && bodyWidth <= width
    && primitives.every((primitive) => primitive.halfLength <= length / 2 && primitive.halfWidth <= width / 2);
}

export function customLevelRobotMargin(profile: RobotProfile) {
  return Math.max(0.055, robotCollisionRadius(profile) + 0.002);
}

function sourceReferences(value: unknown, references: { sourceId: string; sourceField?: string }[] = []) {
  if (!value || typeof value !== "object") return references;
  const record = value as Record<string, unknown>;
  if (typeof record.sourceId === "string") {
    references.push({
      sourceId: record.sourceId,
      sourceField: typeof record.sourceField === "string" ? record.sourceField : undefined,
    });
  }
  for (const nested of Object.values(record)) sourceReferences(nested, references);
  return references;
}

export function robotProfileProblems(profile: RobotProfile) {
  const problems: string[] = [];
  const radius = robotCollisionRadius(profile);
  const preprocessing = profile.policyPreprocessing;
  const drive = simulationDrive(profile);
  if (profile.schemaVersion !== 3 || profile.simulationSpec.schemaVersion !== 3 || profile.hardwareIdentity.modelId !== profile.id) {
    problems.push("Profile schema or hardware identity is invalid.");
  }
  if (!Number.isFinite(radius) || radius <= 0 || radius > MAX_SUPPORTED_COLLISION_RADIUS) problems.push("Footprint exceeds the supported training-floor geometry.");
  const sensorIds = new Set(profile.sensorRigs.map((rig) => rig.id));
  if (sensorIds.size !== profile.sensorRigs.length) problems.push("Sensor rig IDs must be unique within a robot profile.");
  if (!sensorIds.has(profile.trainingCompatibility.defaultSensorRigId)) problems.push("The default sensor rig does not exist.");
  for (const rig of profile.sensorRigs) {
    if (rig.installation !== "simulation-only" && rig.sourceIds.length === 0) problems.push(`${rig.name} has no manufacturer source.`);
    if (rig.policyCompatibility === "compatible") {
      if (!rig.lidarRaycast
        || rig.lidarRaycast.fieldOfViewRadians <= 0
        || rig.lidarRaycast.fieldOfViewRadians > Math.PI * 2
        || rig.lidarRaycast.maximumRangeMeters <= 0
        || !rig.policyClippingRangeMeters
        || rig.policyClippingRangeMeters > rig.lidarRaycast.maximumRangeMeters) {
        problems.push(`${rig.name} has invalid 2-D lidar policy geometry.`);
      }
    } else if (rig.lidarRaycast !== null || rig.policyClippingRangeMeters !== null) {
      problems.push(`${rig.name} is incompatible but still claims a 2-D lidar policy stream.`);
    }
  }
  if (robotSelectionProblems(profile, profile.trainingCompatibility.defaultSensorRigId).length > 0) problems.push("The default sensor rig cannot train the current policy.");
  if (preprocessing.lidar.clippingRangeMeters <= 0
    || !preprocessing.lidar.rayOptions.includes(preprocessing.lidar.defaultRayCount as (typeof LIDAR_RAY_OPTIONS)[number])) {
    problems.push("Policy Lidar preprocessing is invalid.");
  }
  if (preprocessing.observationOrder[0] !== "lidar" || preprocessing.actionOrder.length !== 2 || preprocessing.controlHz !== POLICY_CONTROL_HZ) {
    problems.push("Policy interface is incompatible with the browser trainer.");
  }
  const expectedTurnCommand = drive.model === "differential" ? "angularVelocity" : "steeringAngle";
  const driveLimitsValid = drive.maximumLinearSpeedMetersPerSecond > 0
    && (drive.model === "differential"
      ? drive.maximumAngularSpeedRadiansPerSecond > 0
      : drive.wheelbaseMeters > 0 && drive.maximumSteeringAngleRadians > 0 && drive.maximumSteeringAngleRadians < Math.PI / 2);
  if (!driveLimitsValid) problems.push("Simulation drive limits are invalid.");
  if (profile.deploymentCompatibility.commandOrder[0] !== "linearVelocity" || profile.deploymentCompatibility.commandOrder[1] !== expectedTurnCommand) {
    problems.push("Deployment command contract does not match the simulation drive model.");
  }
  if (profile.physicalSpec.drive.model !== drive.model) problems.push("Physical and simulation drive models differ.");
  const sourceIds = new Set(profile.physicalSpec.sources.map((source) => source.id));
  if (sourceIds.size !== profile.physicalSpec.sources.length) problems.push("Manufacturer source IDs must be unique.");
  for (const reference of sourceReferences(profile.physicalSpec)) {
    if (!sourceIds.has(reference.sourceId) || reference.sourceField === "") problems.push(`Physical profile references unknown or incomplete source ${reference.sourceId}.`);
  }
  for (const rig of profile.sensorRigs) {
    if (rig.sourceIds.some((sourceId) => !sourceIds.has(sourceId))) problems.push(`${rig.name} references an unknown manufacturer source.`);
  }
  const physicalLidar = profile.physicalSpec.lidar;
  if (physicalLidar?.currentProductionDefault
    && !physicalLidar.variants.some((variant) => variant.id === physicalLidar.currentProductionDefault?.variantId)) {
    problems.push("The current physical lidar default is not a documented variant.");
  }
  const physicalFootprint = profile.physicalSpec.operationalFootprint;
  const simulationFootprint = profile.simulationSpec.collisionFootprint;
  const footprintMatches = physicalFootprint.shape === "circle" && simulationFootprint.shape === "circle"
    ? Math.abs(physicalFootprint.radius.value * 2 - simulationFootprint.diameter) < 1e-9
    : physicalFootprint.shape === "rectangle" && simulationFootprint.shape === "rectangle"
      ? Math.abs(physicalFootprint.length.value - simulationFootprint.length) < 1e-9
        && Math.abs(physicalFootprint.width.value - simulationFootprint.width) < 1e-9
      : false;
  if (!footprintMatches) problems.push("Simulation collision geometry does not match the sourced operational footprint.");
  if (!robotRenderFitsFootprint(profile)) problems.push("Render composition exceeds the simulation collision footprint.");
  return problems;
}
