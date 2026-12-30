import { units } from '../database/schema/index.js';
import type { Unit } from './index.js';

export const unitColumns = {
  id: units.id,
  name: units.name,
  abbreviation: units.abbreviation,
  isActive: units.isActive,
  createdAt: units.createdAt,
  updatedAt: units.updatedAt,
};

export interface UnitRow extends Omit<Unit, 'createdAt' | 'updatedAt'> {
  createdAt: Date;
  updatedAt: Date;
}

export function toUnit({ createdAt, updatedAt, ...unit }: UnitRow): Unit {
  return { ...unit, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() };
}
