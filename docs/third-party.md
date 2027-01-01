# Third-party material

The repository contains no third-party source code, 3D models, photographs or
training data. This page lists what the project refers to or loads at build time.

## Software

The npm packages in `package.json` are installed from the registry and keep their
own licences. The website ships code from these packages to the browser:

| Package | Licence |
| --- | --- |
| React, React DOM, scheduler and react-server-dom-webpack | MIT |
| vinext, including parts adapted from Next.js | MIT |
| @vitejs/plugin-rsc, Vite and Rolldown | MIT |
| Tailwind CSS | MIT |
| TensorFlow.js core, CPU and WebGPU backend | Apache-2.0, one shader function MIT |
| long | Apache-2.0 |

Their copyright notices and licence texts are in
[`public/third-party-licenses.txt`](../public/third-party-licenses.txt), which the website
serves as `/third-party-licenses.txt`. A new package or font in the browser code needs an
entry there. The JavaScript packages that end up in the browser are the `node_modules`
paths in the source maps of a build with `build.sourcemap` turned on. Packages that only
add CSS, such as Tailwind, and code that Vite, Rolldown or vinext insert themselves do not show up
there.

The Python packages of the PyTorch comparison are pinned in
`experiments/pytorch/uv.lock` and are not part of the website.

## Fonts

Geist and Geist Mono by Vercel, in collaboration with basement.studio, under the
SIL Open Font License 1.1. The font files are not in this repository. The build
downloads them from Google Fonts and serves them with the website. The font licence is
part of the same file, `/third-party-licenses.txt`, and has to stay with every copy of a
build.

## Robot data

`lib/robots.ts` holds measurements such as wheel distance, speed limits and laser
range. Each value names its source, the revision and the field it was read from.
The sources are manuals, product pages and robot description files of the
manufacturers, listed in [Robot profiles](robot-profiles.md#primary-sources). Only
the measurements were taken. No manufacturer code, drawing or model file is
included. The robots on screen are drawn by the project's own canvas code.

TurtleBot, iRobot Create, RPLIDAR, WAVE ROVER, UGV Rover and PiCar-X are names of
their respective owners. The project is not affiliated with or endorsed by them.

## Policies and measurements

The trained policies in `public/` and the results in `experiments/` and
`benchmarks/` were produced by the code in this repository. No external data set
was used.
