# Robot profiles

A robot card answers three different questions. They must not be collapsed into
one “supported” flag:

1. `physicalSpec` and `simulationSpec` define a selectable browser model. The
   collision footprint, renderer proportions, drive model and limits are tied
   to a named physical robot and cited primary sources.
2. `sensorRigs` and `trainingCompatibility` define whether the current policy
   can receive its required 2-D lidar observation. A rig can be stock, an
   optional hardware add-on, or simulation-only.
3. `deploymentCompatibility` defines whether an exported policy can run on the
   real robot. Every current profile is explicitly `not-ready`: a validated
   command/observation adapter and real-world goal-pose source are still needed.

The UI therefore keeps every robot card selectable. It gates **Start Training**
only when the selected sensor rig cannot provide the current policy input.

## Current catalog

| Robot | Browser kinematics and footprint | Default training sensor | Honest hardware status |
| --- | --- | --- | --- |
| TurtleBot 3 Burger | Differential; 0.210 m circular control footprint; 0.22 m/s and 2.84 rad/s | LDS-02 stock, with legacy LDS-01 selectable | Sensor is real and stock, but installed LDS variant, ROS 2 adapter and goal source must be confirmed |
| TurtleBot 4 | Differential Create 3 base; conservative 0.378 m circle around the official Nav2 octagon; 0.306 m/s and 1.90 rad/s | RPLIDAR A1M8 stock | Sensor is real and stock; command/scan adapter and goal source remain unimplemented |
| WAVE ROVER | Differential/skid 4WD; 0.194 × 0.168 m; conservative browser limits of 0.50 m/s and 4 rad/s | LD19 add-on; STL27L add-on selectable | Lidar is optional hardware, not part of every base package |
| PiCar-X | Ackermann; 0.21637 × 0.14265 m; 0.093 m derived wheelbase and documented ±30° steering | Virtual 2-D lidar | The virtual lidar is not stock. Stock camera, ultrasonic and grayscale sensors are shown but cannot train the current lidar policy |
| UGV Rover ROS2 Kit | Differential/skid; 0.23042 × 0.25240 m; official ROS navigation limits of 0.26 m/s and 1.0 rad/s | LD19 kit; STL27L kit selectable | The physical kit variant must match the selected lidar before deployment |

WAVE ROVER’s product page publishes a 1.25 m/s running speed but no matching
angular limit. The training profile deliberately uses lower, explicitly
`conservative-simulation` limits. PiCar-X likewise has no official m/s maximum
in the cited driver or drawing, so its browser speed is not presented as a
manufacturer limit.

## Sensor contract

The current policy receives `N` angular lidar bins plus goal distance, goal
bearing sine/cosine and normalized linear/angular motion. Each angular bin is
the minimum distance in its sector. The selected sensor rig supplies the
physical field of view and range; policy values are clipped to the rig’s stated
clipping range before normalization.

| Sensor | Published range | Angular range | Profile use |
| --- | --- | --- | --- |
| LDS-01 | 0.12 to 3.5 m | 360° | Legacy TurtleBot 3 stock rig |
| LDS-02 | 0.16 to 8 m | 360° | Current TurtleBot 3 stock default |
| RPLIDAR A1M8 | 0.15 to 12 m | 360° | TurtleBot 4 stock rig, policy clipped at 8 m |
| LD19 | 0.02 to 12 m | 360° | Optional WAVE/UGV rig, policy clipped at 8 m |
| STL27L | 0.03 to 25 m | 360° | Optional WAVE/UGV rig, policy clipped at 8 m |

## Adding a first-party profile

Most additions belong in the registry data in `lib/robots.ts`:

- cite every physical measurement with a source ID and exact source field;
- define a collision footprint that matches the sourced operational footprint;
- choose differential/skid or Ackermann kinematics and state whether each
  runtime limit is manufacturer, official-runtime or conservative-simulation;
- list every sensor rig explicitly, including whether it is stock, optional or
  simulation-only;
- keep deployment `not-ready` until the hardware adapter and goal-pose source
  have been implemented and validated.

`robotProfileProblems` checks footprint, render, drive, source and sensor-policy
invariants. New registry entries are then consumed by the picker, physics,
renderer, PPO and DQN paths without a robot-specific UI branch.

## Primary sources

Source revisions and source-field annotations are stored alongside the data in
`lib/robots.ts`.

### TurtleBot 3

- [ROBOTIS TurtleBot3 features](https://github.com/ROBOTIS-GIT/emanual/blob/0807b1b5f7472bbbbb2c9751f1d3406678e86d37/docs/en/platform/turtlebot3/features/features.md)
- [ROBOTIS OpenCR model constants](https://github.com/ROBOTIS-GIT/OpenCR/blob/68ec75d8a400949580ecf263e0105ea9743b878e/arduino/opencr_arduino/opencr/libraries/turtlebot3_ros2/src/turtlebot3/turtlebot3.cpp)
- [ROBOTIS LDS-01](https://github.com/ROBOTIS-GIT/emanual/blob/0807b1b5f7472bbbbb2c9751f1d3406678e86d37/docs/en/platform/turtlebot3/more_info/appendix_lds_01.md)
- [ROBOTIS LDS-02](https://github.com/ROBOTIS-GIT/emanual/blob/0807b1b5f7472bbbbb2c9751f1d3406678e86d37/docs/en/platform/turtlebot3/more_info/appendix_lds_02.md)
- [turtlebot3_description 2.3.7](https://github.com/ROBOTIS-GIT/turtlebot3/blob/fc817ce3073af1d6032397c64504134882af5e9a/turtlebot3_description/package.xml)

### TurtleBot 4

- [TurtleBot 4 manual: features](https://turtlebot.github.io/turtlebot4-user-manual/overview/features.html)
- [iRobot Create 3 body description](https://github.com/iRobotEducation/create3_sim/blob/1fccb769708860267a5c90a10110308fa3faa785/irobot_create_common/irobot_create_description/urdf/create3.urdf.xacro)
- [iRobot Create 3 wheel description](https://github.com/iRobotEducation/create3_sim/blob/1fccb769708860267a5c90a10110308fa3faa785/irobot_create_common/irobot_create_description/urdf/wheel.urdf.xacro)
- [turtlebot4_description 2.1.1](https://github.com/turtlebot/turtlebot4/blob/7fd29fb420e906f3aca4a904adb54b69b11c7c00/turtlebot4_description/package.xml)
- [TurtleBot 4 official Nav2 footprint](https://github.com/turtlebot/turtlebot4/blob/7fd29fb420e906f3aca4a904adb54b69b11c7c00/turtlebot4_navigation/config/nav2.yaml)
- [SLAMTEC RPLIDAR A1M8 datasheet](https://wiki.slamtec.com/download/attachments/83066883/LD108_SLAMTEC_rplidar_datasheet_A1M8_v3.0_en.pdf?api=v2)

### WAVE ROVER and lidar add-ons

- [Waveshare WAVE ROVER specifications](https://www.waveshare.com/product/robotics/mobile-robots/wave-rover.htm)
- [Waveshare WAVE ROVER control reference](https://www.waveshare.com/wiki/WAVE_ROVER)
- [Waveshare LD19](https://www.waveshare.com/wiki/DTOF_LIDAR_LD19)
- [Waveshare STL27L](https://www.waveshare.com/wiki/STL27L_LIDAR)

### PiCar-X

- [SunFounder dimensional drawing](https://forum.sunfounder.com/t/actual-physical-dimensions-of-picar-x-robot/2446/2)
- [SunFounder official PiCar-X driver](https://github.com/sunfounder/picar-x/blob/897698daf2719d830a5fb0b83951704bfee07d0c/picarx/picarx.py)
- [SunFounder ultrasonic documentation](https://docs.sunfounder.com/projects/picar-x-v20/en/latest/hardware/cpn_ultrasonic.html)

### UGV Rover

- [Waveshare UGV Rover ROS2 Kit specifications](https://www.waveshare.com/product/ugv-rover-ros2-kit.htm)
- [Official UGV Rover URDF](https://github.com/waveshareteam/ugv_ws/blob/f0b3ad9c16e7acb6d6145f261116d71bf6338f4a/src/ugv_main/ugv_description/urdf/ugv_rover.urdf)
- [Official UGV odometry geometry](https://github.com/waveshareteam/ugv_ws/blob/f0b3ad9c16e7acb6d6145f261116d71bf6338f4a/src/ugv_main/ugv_base_node/src/base_node.cpp)
- [Official UGV navigation limits](https://github.com/waveshareteam/ugv_ws/blob/f0b3ad9c16e7acb6d6145f261116d71bf6338f4a/src/ugv_main/ugv_nav/param/amcl_dwa.yaml)
