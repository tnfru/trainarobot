import type { OptimizerId } from "./types.ts";

export type OptimizerParameterGroup = {
  parameters: Float64Array;
  gradient: Float64Array;
};

export type OptimizerStepOptions = {
  learningRate: number;
  samples: number;
  maxGradientNorm: number;
};

export type OptimizerSnapshot = {
  optimizerId: OptimizerId;
  step: number;
  firstMoments: Float64Array[];
  secondMoments: Float64Array[];
};

export type Optimizer = {
  readonly id: OptimizerId;
  step(groups: readonly OptimizerParameterGroup[], options: OptimizerStepOptions): void;
  resetState(): void;
  snapshot(): OptimizerSnapshot;
  restore(snapshot: OptimizerSnapshot): void;
};

function normalizedGradientScale(groups: readonly OptimizerParameterGroup[], samples: number, maxGradientNorm: number) {
  const sampleScale = 1 / Math.max(samples, 1);
  let squaredNorm = 0;
  for (const group of groups) {
    if (group.parameters.length !== group.gradient.length) throw new Error("Optimizer parameter and gradient widths must match");
    for (const value of group.gradient) squaredNorm += (value * sampleScale) ** 2;
  }
  return sampleScale * Math.min(1, maxGradientNorm / (Math.sqrt(squaredNorm) + 1e-8));
}

abstract class StatefulOptimizer implements Optimizer {
  abstract readonly id: OptimizerId;
  protected optimizationStep = 0;
  protected firstMoments: Float64Array[] = [];
  protected secondMoments: Float64Array[] = [];

  abstract step(groups: readonly OptimizerParameterGroup[], options: OptimizerStepOptions): void;

  resetState() {
    this.optimizationStep = 0;
    this.firstMoments = [];
    this.secondMoments = [];
  }

  snapshot(): OptimizerSnapshot {
    return {
      optimizerId: this.id,
      step: this.optimizationStep,
      firstMoments: this.firstMoments.map((values) => values.slice()),
      secondMoments: this.secondMoments.map((values) => values.slice()),
    };
  }

  restore(snapshot: OptimizerSnapshot) {
    if (snapshot.optimizerId !== this.id) throw new Error(`Cannot restore ${snapshot.optimizerId} state into ${this.id}`);
    if (!Number.isInteger(snapshot.step) || snapshot.step < 0) throw new Error("Optimizer snapshot has an invalid step");
    this.optimizationStep = snapshot.step;
    this.firstMoments = snapshot.firstMoments.map((values) => values.slice());
    this.secondMoments = snapshot.secondMoments.map((values) => values.slice());
  }

  protected ensureState(groups: readonly OptimizerParameterGroup[], first: boolean, second: boolean) {
    if (first && (this.firstMoments.length !== groups.length || groups.some((group, index) => this.firstMoments[index]?.length !== group.parameters.length))) {
      this.firstMoments = groups.map(({ parameters }) => new Float64Array(parameters.length));
    }
    if (second && (this.secondMoments.length !== groups.length || groups.some((group, index) => this.secondMoments[index]?.length !== group.parameters.length))) {
      this.secondMoments = groups.map(({ parameters }) => new Float64Array(parameters.length));
    }
  }
}

class AdamOptimizer extends StatefulOptimizer {
  readonly id = "adam" as const;

  step(groups: readonly OptimizerParameterGroup[], options: OptimizerStepOptions) {
    this.ensureState(groups, true, true);
    this.optimizationStep += 1;
    const scale = normalizedGradientScale(groups, options.samples, options.maxGradientNorm);
    const betaOne = 0.9;
    const betaTwo = 0.999;
    const momentCorrection = 1 - betaOne ** this.optimizationStep;
    const varianceCorrection = 1 - betaTwo ** this.optimizationStep;

    groups.forEach(({ parameters, gradient }, groupIndex) => {
      const moments = this.firstMoments[groupIndex];
      const variances = this.secondMoments[groupIndex];
      for (let index = 0; index < parameters.length; index += 1) {
        const value = gradient[index] * scale;
        moments[index] = betaOne * moments[index] + (1 - betaOne) * value;
        variances[index] = betaTwo * variances[index] + (1 - betaTwo) * value * value;
        const normalizedMoment = moments[index] / momentCorrection;
        const normalizedVariance = variances[index] / varianceCorrection;
        parameters[index] -= options.learningRate * normalizedMoment / (Math.sqrt(normalizedVariance) + 1e-8);
      }
    });
  }
}

class RmspropOptimizer extends StatefulOptimizer {
  readonly id = "rmsprop" as const;

  step(groups: readonly OptimizerParameterGroup[], options: OptimizerStepOptions) {
    this.ensureState(groups, false, true);
    this.optimizationStep += 1;
    const scale = normalizedGradientScale(groups, options.samples, options.maxGradientNorm);
    const decay = 0.99;

    groups.forEach(({ parameters, gradient }, groupIndex) => {
      const averages = this.secondMoments[groupIndex];
      for (let index = 0; index < parameters.length; index += 1) {
        const value = gradient[index] * scale;
        averages[index] = decay * averages[index] + (1 - decay) * value * value;
        parameters[index] -= options.learningRate * value / (Math.sqrt(averages[index]) + 1e-8);
      }
    });
  }
}

export function createOptimizer(optimizerId: OptimizerId): Optimizer {
  if (optimizerId === "rmsprop") return new RmspropOptimizer();
  return new AdamOptimizer();
}

export function optimizerStateMagnitude(snapshot: OptimizerSnapshot) {
  let magnitude = 0;
  for (const group of [...snapshot.firstMoments, ...snapshot.secondMoments]) {
    for (const value of group) magnitude += Math.abs(value);
  }
  return magnitude;
}
