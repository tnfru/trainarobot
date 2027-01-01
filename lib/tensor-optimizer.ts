import * as tf from "@tensorflow/tfjs-core";

import type { OptimizerId } from "./types.ts";

const OPTIMIZER_EPSILON = 1e-8;

/** lib/optimizer.ts on the GPU. */
export type StatefulTensorOptimizer = {
  readonly id: OptimizerId;
  apply(
    gradients: tf.NamedTensorMap,
    parameters: readonly tf.Variable[],
    learningRate: number,
    maxGradientNorm: number,
  ): void;
  dispose(): void;
};
abstract class BaseTensorOptimizer implements StatefulTensorOptimizer {
  abstract readonly id: OptimizerId;
  protected optimizationStep = 0;
  protected firstMoments: tf.Variable[] = [];
  protected secondMoments: tf.Variable[] = [];
  private disposed = false;

  abstract apply(
    gradients: tf.NamedTensorMap,
    parameters: readonly tf.Variable[],
    learningRate: number,
    maxGradientNorm: number,
  ): void;

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.firstMoments.forEach((moment) => moment.dispose());
    this.secondMoments.forEach((moment) => moment.dispose());
    this.firstMoments = [];
    this.secondMoments = [];
  }

  protected assertActive() {
    if (this.disposed) throw new Error("Cannot use a disposed tensor optimizer");
  }

  protected ensureStates(parameters: readonly tf.Variable[], first: boolean, second: boolean) {
    this.assertActive();
    if (first && this.firstMoments.length === 0) {
      this.firstMoments = parameters.map((parameter) => (
        tf.tidy(() => tf.variable(tf.zerosLike(parameter), false))
      ));
    }
    if (second && this.secondMoments.length === 0) {
      this.secondMoments = parameters.map((parameter) => (
        tf.tidy(() => tf.variable(tf.zerosLike(parameter), false))
      ));
    }
    if (
      (first && this.firstMoments.length !== parameters.length)
      || (second && this.secondMoments.length !== parameters.length)
    ) {
      throw new Error("Optimizer state does not match the network parameter set");
    }
  }

  protected clippedGradients(
    gradients: tf.NamedTensorMap,
    parameters: readonly tf.Variable[],
    maxGradientNorm: number,
  ) {
    const ordered = parameters.map((parameter) => {
      const gradient = gradients[parameter.name];
      if (!gradient) throw new Error(`Missing gradient for ${parameter.name}`);
      return gradient;
    });
    const squaredNorm = tf.addN(ordered.map((gradient) => tf.sum(tf.square(gradient))));
    const scale = tf.minimum(
      tf.scalar(1),
      tf.div(
        tf.scalar(Math.max(0, maxGradientNorm)),
        tf.add(tf.sqrt(squaredNorm), OPTIMIZER_EPSILON),
      ),
    );
    return ordered.map((gradient) => tf.mul(gradient, scale));
  }
}

class AdamTensorOptimizer extends BaseTensorOptimizer {
  readonly id = "adam" as const;

  apply(
    gradients: tf.NamedTensorMap,
    parameters: readonly tf.Variable[],
    learningRate: number,
    maxGradientNorm: number,
  ) {
    this.ensureStates(parameters, true, true);
    this.optimizationStep += 1;
    const betaOne = 0.9;
    const betaTwo = 0.999;
    const firstCorrection = 1 - betaOne ** this.optimizationStep;
    const secondCorrection = 1 - betaTwo ** this.optimizationStep;

    tf.tidy(() => {
      const clipped = this.clippedGradients(gradients, parameters, maxGradientNorm);
      parameters.forEach((parameter, index) => {
        const firstMoment = this.firstMoments[index];
        const secondMoment = this.secondMoments[index];
        const nextFirstMoment = tf.add(
          tf.mul(firstMoment, betaOne),
          tf.mul(clipped[index], 1 - betaOne),
        );
        const nextSecondMoment = tf.add(
          tf.mul(secondMoment, betaTwo),
          tf.mul(tf.square(clipped[index]), 1 - betaTwo),
        );
        firstMoment.assign(nextFirstMoment);
        secondMoment.assign(nextSecondMoment);
        const update = tf.mul(
          tf.div(
            tf.div(nextFirstMoment, firstCorrection),
            tf.add(tf.sqrt(tf.div(nextSecondMoment, secondCorrection)), OPTIMIZER_EPSILON),
          ),
          learningRate,
        );
        parameter.assign(tf.sub(parameter, update));
      });
    });
  }
}

class RmsPropTensorOptimizer extends BaseTensorOptimizer {
  readonly id = "rmsprop" as const;

  apply(
    gradients: tf.NamedTensorMap,
    parameters: readonly tf.Variable[],
    learningRate: number,
    maxGradientNorm: number,
  ) {
    this.ensureStates(parameters, false, true);
    this.optimizationStep += 1;
    const decay = 0.99;

    tf.tidy(() => {
      const clipped = this.clippedGradients(gradients, parameters, maxGradientNorm);
      parameters.forEach((parameter, index) => {
        const meanSquare = this.secondMoments[index];
        const nextMeanSquare = tf.add(
          tf.mul(meanSquare, decay),
          tf.mul(tf.square(clipped[index]), 1 - decay),
        );
        meanSquare.assign(nextMeanSquare);
        const update = tf.mul(
          tf.div(clipped[index], tf.add(tf.sqrt(nextMeanSquare), OPTIMIZER_EPSILON)),
          learningRate,
        );
        parameter.assign(tf.sub(parameter, update));
      });
    });
  }
}

export function createTensorOptimizer(optimizerId: OptimizerId): StatefulTensorOptimizer {
  return optimizerId === "rmsprop" ? new RmsPropTensorOptimizer() : new AdamTensorOptimizer();
}
