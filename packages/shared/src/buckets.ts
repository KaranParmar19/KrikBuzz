import type { PredictionBucket } from './types.js';

export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'] as const satisfies readonly PredictionBucket[];

export function bucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function bucketIndex(bucket: PredictionBucket): number {
  switch (bucket) {
    case '0-5':
      return 0;
    case '6-10':
      return 1;
    case '11+':
      return 2;
  }
}

/**
 * Exact bucket match = 10 points.
 * Adjacent bucket = 3 points.
 * Otherwise = 0 points.
 */
export function scorePrediction(predicted: PredictionBucket, actualRuns: number): number {
  const actual = bucketForRuns(actualRuns);
  const diff = Math.abs(bucketIndex(predicted) - bucketIndex(actual));
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}
