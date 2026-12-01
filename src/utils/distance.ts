import { MILES_PER_UNIT, Point2D } from '../types/world';

export interface TravelEstimates {
  miles: number;
  leagues: number;
  footDays: number;
  horseDays: number;
  eagleHours: number;
}

export function distanceWorldUnits(a: Point2D, b: Point2D): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  return Math.hypot(dx, dy);
}

export function distanceMiles(a: Point2D, b: Point2D): number {
  return distanceWorldUnits(a, b) * MILES_PER_UNIT;
}

export function polylineMiles(points: readonly Point2D[]): number {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    total += distanceMiles(points[i], points[i + 1]);
  }
  return total;
}

export function estimateTravel(miles: number): TravelEstimates {
  return {
    miles: Math.round(miles),
    leagues: Math.round(miles / 3),
    footDays: Math.max(1, Math.round(miles / 20)),
    horseDays: Math.max(1, Math.round(miles / 48)),
    eagleHours: Math.max(1, Math.round(miles / 95)),
  };
}

export function formatDistanceSummary(miles: number): string {
  const est = estimateTravel(miles);
  return `${est.miles.toLocaleString()} mi (${est.leagues.toLocaleString()} leagues)`;
}
